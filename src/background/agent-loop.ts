import { chatCompletion, LlmError } from '@/llm/client';
import { buildMessages } from '@/llm/prompt';
import { parseDecision } from '@/llm/schema';
import {
  clearAgentState,
  getAgentState,
  getLlmConfig,
  setAgentState,
} from '@/shared/storage';
import type {
  Action,
  ActionResult,
  AgentOutcome,
  AgentState,
  AgentStatus,
  Observation,
  Persona,
  Step,
  StepObservation,
} from '@/shared/types';
import { preflight } from './guardrails';
import { computeStepMetrics } from './metrics';
import { buildLocator } from '@/shared/replay';

export interface AgentDeps {
  snapshot: () => Promise<Observation>;
  execute: (action: Action) => Promise<ActionResult>;
  /** Optional. When vision mode is enabled, called after each snapshot to
   *  capture a downscaled JPEG of the viewport. Returning null is acceptable
   *  (e.g. when the pinned tab isn't currently active). */
  captureScreenshot?: () => Promise<string | null>;
}

interface RunController {
  abort: AbortController;
  paused: boolean;
  stepOnce: boolean;
  waiters: Array<() => void>;
  notify: () => void;
  waitWhilePaused: () => Promise<void>;
}

function makeController(): RunController {
  const c: RunController = {
    abort: new AbortController(),
    paused: false,
    stepOnce: false,
    waiters: [],
    notify() {
      const ws = c.waiters;
      c.waiters = [];
      for (const w of ws) w();
    },
    async waitWhilePaused() {
      while (c.paused && !c.abort.signal.aborted) {
        await new Promise<void>((resolve) => c.waiters.push(resolve));
      }
    },
  };
  c.abort.signal.addEventListener('abort', () => c.notify(), { once: true });
  return c;
}

let currentRun:
  | { controller: RunController; promise: Promise<void> }
  | null = null;
let runRev = 0;

export function isRunning(): boolean {
  return currentRun !== null;
}

export function isPaused(): boolean {
  return currentRun?.controller.paused ?? false;
}

export interface StartArgs {
  persona: Persona;
  task: string;
  maxSteps?: number;
  tabId?: number;
  visionEnabled?: boolean;
  deps: AgentDeps;
}

export async function startAgent(args: StartArgs): Promise<void> {
  if (currentRun) {
    throw new Error('An agent run is already in progress. Abort it first.');
  }
  const state: AgentState = {
    status: 'running',
    persona: args.persona,
    task: args.task,
    startedAt: Date.now(),
    trace: [],
    maxSteps: args.maxSteps ?? 30,
    ...(args.tabId !== undefined ? { tabId: args.tabId } : {}),
    ...(args.visionEnabled ? { visionEnabled: true } : {}),
    rev: bumpRev(),
  };
  await setAgentState(state);
  await launchLoop(state, args.deps);
}

export interface ResumeArgs {
  /** Extra steps to allow on top of what's already in trace. */
  additionalSteps?: number;
  deps: AgentDeps;
}

/**
 * Re-enter the run loop with the current persisted state. Intended for
 * guardrail-stopped / aborted / failed runs the user explicitly wants to keep
 * going. Trace is preserved; status is flipped back to 'running'.
 */
export async function resumeAgent(args: ResumeArgs): Promise<void> {
  if (currentRun) {
    throw new Error('An agent run is already in progress. Abort it first.');
  }
  const cur = await getAgentState();
  if (!cur) throw new Error('No previous run to resume.');
  if (cur.status === 'running' || cur.status === 'paused') {
    throw new Error('Run is already in progress.');
  }
  if (cur.status === 'idle' || cur.status === 'done') {
    throw new Error(`Cannot resume a run in status "${cur.status}".`);
  }
  const extra = Math.max(1, args.additionalSteps ?? 15);
  cur.maxSteps = Math.max(cur.maxSteps, cur.trace.length) + extra;
  cur.status = 'running';
  delete cur.outcome;
  delete cur.endedAt;
  cur.rev = bumpRev();
  await setAgentState(cur);
  await launchLoop(cur, args.deps);
}

async function launchLoop(state: AgentState, deps: AgentDeps): Promise<void> {
  const controller = makeController();
  const promise = runLoop(state, deps, controller)
    .catch(async (err) => {
      state.status = 'failed';
      state.outcome = {
        kind: 'failed',
        reason: `Unexpected loop error: ${String((err as Error)?.message ?? err)}`,
      };
      state.endedAt = Date.now();
      state.rev = bumpRev();
      await setAgentState(state);
    })
    .finally(() => {
      currentRun = null;
    });
  currentRun = { controller, promise };
}

export function abortAgent(): boolean {
  if (!currentRun) return false;
  currentRun.controller.abort.abort();
  return true;
}

export function pauseLiveAgent(): boolean {
  if (!currentRun) return false;
  if (currentRun.controller.paused) return false;
  currentRun.controller.paused = true;
  return true;
}

export function resumeLiveAgent(): boolean {
  if (!currentRun) return false;
  if (!currentRun.controller.paused) return false;
  currentRun.controller.paused = false;
  currentRun.controller.stepOnce = false;
  currentRun.controller.notify();
  return true;
}

export function stepLiveAgent(): boolean {
  if (!currentRun) return false;
  // Step is meaningful only from a paused state.
  if (!currentRun.controller.paused) return false;
  currentRun.controller.stepOnce = true;
  currentRun.controller.paused = false;
  currentRun.controller.notify();
  return true;
}

async function runLoop(
  state: AgentState,
  deps: AgentDeps,
  controller: RunController
): Promise<void> {
  const signal = controller.abort.signal;

  while (true) {
    if (signal.aborted) {
      await finalize(state, { kind: 'aborted', reason: 'Run aborted by user.' });
      return;
    }

    // --- pause gate ---
    if (controller.paused) {
      state.status = 'paused';
      state.rev = bumpRev();
      await setAgentState(state);
      await controller.waitWhilePaused();
      if (signal.aborted) {
        await finalize(state, { kind: 'aborted', reason: 'Run aborted by user.' });
        return;
      }
      state.status = 'running';
      state.rev = bumpRev();
      await setAgentState(state);
    }

    // Re-load mutable fields from storage so persona / task / maxSteps
    // edits made by the panel while running (or just resumed from pause)
    // take effect on the next iteration without losing the trace.
    const fresh = await getAgentState();
    if (fresh) {
      state.persona = fresh.persona;
      state.task = fresh.task;
      state.maxSteps = fresh.maxSteps;
    }

    const guard = preflight(state);
    if (guard) {
      await finalize(state, guard);
      return;
    }

    const step: Step = { n: state.trace.length + 1, startedAt: Date.now() };
    state.trace.push(step);
    state.rev = bumpRev();
    await setAgentState(state);

    // 1) Observe.
    let obs: Observation;
    try {
      obs = await deps.snapshot();
    } catch (e) {
      step.error = String((e as Error)?.message ?? e);
      state.rev = bumpRev();
      await setAgentState(state);
      await finalize(state, {
        kind: 'failed',
        reason: `Could not snapshot page: ${step.error}`,
      });
      return;
    }
    const stepObs: StepObservation = {
      url: obs.meta.url,
      title: obs.meta.title,
      itemCount: obs.items.length,
      truncated: !!obs.truncated,
      iframeCount: obs.meta.iframeCount,
      scrollY: obs.meta.viewport.scrollY,
      scrollHeight: obs.meta.viewport.scrollHeight,
    };

    // 1a) Optional vision capture — done BEFORE we set step.observation so
    //     the screenshot lands on the same step record as the snapshot.
    let screenshotDataUrl: string | undefined;
    if (state.visionEnabled && deps.captureScreenshot) {
      try {
        const s = await deps.captureScreenshot();
        if (s) {
          screenshotDataUrl = s;
          stepObs.screenshotDataUrl = s;
        }
      } catch (e) {
        console.warn('[hba] screenshot capture failed', e);
      }
    }

    step.observation = stepObs;
    state.rev = bumpRev();
    await setAgentState(state);

    if (signal.aborted) {
      await finalize(state, { kind: 'aborted', reason: 'Run aborted by user.' });
      return;
    }

    // 2) Decide.
    const llmStart = performance.now();
    let decision;
    let tokenUsage:
      | { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
      | undefined;
    try {
      const resp = await callLlmForDecision(state, obs, signal, screenshotDataUrl);
      decision = resp.decision;
      tokenUsage = resp.usage;
    } catch (e) {
      if (signal.aborted) {
        await finalize(state, {
          kind: 'aborted',
          reason: 'Run aborted by user.',
        });
        return;
      }
      step.error = formatLlmError(e);
      step.llmLatencyMs = Math.round(performance.now() - llmStart);
      state.rev = bumpRev();
      await setAgentState(state);
      await finalize(state, {
        kind: 'failed',
        reason: `LLM error on step ${step.n}: ${step.error}`,
      });
      return;
    }
    step.llmLatencyMs = Math.round(performance.now() - llmStart);
    step.thought = decision.thought;
    step.action = { name: decision.action, args: decision.args ?? {} };
    if (tokenUsage) step.tokenUsage = tokenUsage;
    // Record a portable locator for ref-targeted actions so this step can
    // be replayed later on a fresh page where ref IDs no longer match.
    if (typeof step.action.args.ref === 'string') {
      const loc = buildLocator(obs.items, step.action.args.ref);
      if (loc) step.locator = loc;
    }
    state.rev = bumpRev();
    await setAgentState(state);

    if (signal.aborted) {
      await finalize(state, { kind: 'aborted', reason: 'Run aborted by user.' });
      return;
    }

    // 3) Terminal actions short-circuit the executor round-trip.
    if (decision.action === 'done' || decision.action === 'give_up') {
      const reason =
        typeof decision.args?.reason === 'string'
          ? decision.args.reason
          : '(no reason provided)';
      step.result = {
        ok: true,
        mutated: false,
        terminal: { kind: decision.action, reason },
      };
      step.metrics = computeStepMetrics({
        step,
        observation: obs,
        history: state.trace.slice(0, -1),
        decision,
      });
      state.rev = bumpRev();
      await setAgentState(state);
      await finalize(state, {
        kind: decision.action === 'done' ? 'done' : 'give_up',
        reason,
      });
      return;
    }

    // 4) Act.
    let result: ActionResult | undefined;
    try {
      result = await deps.execute(step.action);
    } catch (e) {
      step.error = String((e as Error)?.message ?? e);
      step.metrics = computeStepMetrics({
        step,
        observation: obs,
        history: state.trace.slice(0, -1),
        decision,
      });
      state.rev = bumpRev();
      await setAgentState(state);
      await sleep(250, signal);
      // Even on error, honour stepOnce: re-pause if requested.
      if (controller.stepOnce) {
        controller.stepOnce = false;
        controller.paused = true;
      }
      continue;
    }
    step.result = result;
    step.metrics = computeStepMetrics({
      step,
      observation: obs,
      history: state.trace.slice(0, -1),
      decision,
    });
    state.rev = bumpRev();
    await setAgentState(state);

    if (result.terminal) {
      await finalize(state, {
        kind: result.terminal.kind === 'done' ? 'done' : 'give_up',
        reason: result.terminal.reason,
      });
      return;
    }

    // After finishing a step, honour stepOnce → re-pause so the user can
    // inspect before the next iteration.
    if (controller.stepOnce) {
      controller.stepOnce = false;
      controller.paused = true;
    }

    await sleep(250, signal);
  }
}

async function callLlmForDecision(
  state: AgentState,
  obs: Observation,
  signal: AbortSignal,
  screenshotDataUrl?: string
) {
  const cfg = await getLlmConfig();
  if (!cfg) throw new Error('No LLM config saved. Open Options first.');

  const messages = buildMessages({
    persona: state.persona,
    task: state.task,
    history: state.trace.slice(0, -1),
    observation: obs,
    ...(screenshotDataUrl ? { screenshotDataUrl } : {}),
  });

  const tryCall = async (withJsonObject: boolean) => {
    const req = {
      messages,
      temperature: 0.5,
      max_tokens: 800,
      ...(withJsonObject
        ? { response_format: { type: 'json_object' as const } }
        : {}),
    };
    return chatCompletion(cfg, req, { signal, timeoutMs: 60_000 });
  };

  let raw;
  try {
    raw = await tryCall(true);
  } catch (e) {
    if (
      e instanceof LlmError &&
      e.bodyExcerpt &&
      /response_format|json_object|unsupported/i.test(e.bodyExcerpt)
    ) {
      raw = await tryCall(false);
    } else {
      throw e;
    }
  }
  return { decision: parseDecision(raw.text), usage: raw.usage };
}

function formatLlmError(e: unknown): string {
  if (e instanceof LlmError) {
    return e.bodyExcerpt ? `${e.message} | ${e.bodyExcerpt}` : e.message;
  }
  return String((e as Error)?.message ?? e);
}

async function finalize(state: AgentState, outcome: AgentOutcome): Promise<void> {
  state.outcome = outcome;
  state.status = outcomeToStatus(outcome.kind);
  state.endedAt = Date.now();
  state.rev = bumpRev();
  await setAgentState(state);
}

function outcomeToStatus(kind: AgentOutcome['kind']): AgentStatus {
  switch (kind) {
    case 'done':
      return 'done';
    case 'give_up':
      return 'gave_up';
    case 'guardrail':
      return 'guardrail_stopped';
    case 'aborted':
      return 'aborted';
    case 'failed':
      return 'failed';
  }
}

function bumpRev(): number {
  runRev += 1;
  return runRev;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true }
    );
  });
}

export async function resetAgent(): Promise<void> {
  await clearAgentState();
}
