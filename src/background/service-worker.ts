import { MSG, type Envelope, type Result } from '@/shared/messages';
import { chatCompletion, LlmError } from '@/llm/client';
import { getLlmConfig } from '@/shared/storage';
import type {
  Action,
  ActionResult,
  AgentState,
  Improvement,
  Observation,
  Persona,
  RunMetrics,
} from '@/shared/types';
import { getImprovementSuggestions } from '@/llm/improvements';
import { captureViewportForTab } from './screenshot';
import {
  abortReplay,
  isReplayRunning,
  resetReplay,
  startReplay,
} from './replay-loop';
import { validateReplayFile } from '@/shared/replay';
import type { ReplayFile } from '@/shared/types';
import {
  abortAgent,
  isPaused,
  isRunning,
  pauseLiveAgent,
  resetAgent,
  resumeAgent,
  resumeLiveAgent,
  startAgent,
  stepLiveAgent,
} from './agent-loop';
import { getAgentState } from '@/shared/storage';

chrome.runtime.onInstalled.addListener((details) => {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((err) => console.error('[hba] setPanelBehavior failed', err));
  if (details.reason === 'install') {
    chrome.tabs
      .create({ url: chrome.runtime.getURL('welcome.html') })
      .catch((err) => console.error('[hba] open welcome failed', err));
  }
});

interface TestConnectionResponse {
  text: string;
  latencyMs: number;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

async function handleTestConnection(): Promise<Result<TestConnectionResponse>> {
  const cfg = await getLlmConfig();
  if (!cfg) {
    return {
      ok: false,
      error: 'No LLM config saved. Open Options and configure first.',
    };
  }
  const started = performance.now();
  try {
    const out = await chatCompletion(
      cfg,
      {
        messages: [
          {
            role: 'system',
            content:
              'You are a connectivity smoke-test endpoint. Reply with exactly one short sentence confirming you are reachable.',
          },
          { role: 'user', content: 'Are you there?' },
        ],
        temperature: 0,
        max_tokens: 40,
      },
      { timeoutMs: 30_000 }
    );
    const latencyMs = Math.round(performance.now() - started);
    return {
      ok: true,
      data: {
        text: out.text.trim(),
        latencyMs,
        ...(out.usage ? { usage: out.usage } : {}),
      },
    };
  } catch (err) {
    const msg =
      err instanceof LlmError
        ? formatLlmError(err)
        : `Unexpected error: ${String((err as Error)?.message ?? err)}`;
    return { ok: false, error: msg };
  }
}

function formatLlmError(err: LlmError): string {
  const parts: string[] = [err.message];
  if (err.bodyExcerpt) parts.push(`Body: ${err.bodyExcerpt}`);
  return parts.join('\n');
}

async function activeTab(): Promise<chrome.tabs.Tab | null> {
  const [tab] = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true,
  });
  return tab ?? null;
}

function isPrivileged(url: string | undefined): boolean {
  if (!url) return true;
  return /^(chrome|edge|about|chrome-extension|view-source|devtools):/i.test(url);
}

async function ensureContentScript(tabId: number): Promise<Result<true>> {
  const manifest = chrome.runtime.getManifest();
  const scripts = manifest.content_scripts ?? [];
  if (scripts.length === 0) {
    return { ok: false, error: 'No content scripts registered in manifest' };
  }
  let injectedAny = false;
  const errors: string[] = [];
  for (const cs of scripts) {
    const files = cs.js ?? [];
    if (files.length === 0) continue;
    const world = (cs as { world?: chrome.scripting.ExecutionWorld }).world;
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files,
        ...(world ? { world } : {}),
      });
      injectedAny = true;
    } catch (err) {
      errors.push(String((err as Error)?.message ?? err));
    }
  }
  if (!injectedAny) {
    return {
      ok: false,
      error: `Could not inject any content script: ${errors.join('; ')}`,
    };
  }
  return { ok: true, data: true };
}

async function sendToTab<T>(
  tabId: number,
  msg: Envelope
): Promise<Result<T>> {
  try {
    const r = (await chrome.tabs.sendMessage(tabId, msg)) as Result<T> | undefined;
    if (r === undefined) {
      return { ok: false, error: 'No response from content script' };
    }
    return r;
  } catch (err) {
    return {
      ok: false,
      error: String((err as Error)?.message ?? err),
    };
  }
}

async function pingContentScript(
  tabId: number,
  timeoutMs = 800
): Promise<boolean> {
  try {
    const r = (await Promise.race([
      chrome.tabs.sendMessage(tabId, { type: MSG.PING } satisfies Envelope),
      new Promise<undefined>((resolve) =>
        setTimeout(() => resolve(undefined), timeoutMs)
      ),
    ])) as { ok?: boolean } | undefined;
    return !!r && r.ok === true;
  } catch {
    return false;
  }
}

async function ensureTabReady(
  tabId: number,
  overallTimeoutMs = 15_000
): Promise<Result<true>> {
  // Source of truth: does the content script respond to PING?
  // We intentionally do NOT gate on tab.status === 'complete' — many real
  // sites (Amazon, social, news) keep firing 'loading' for ads/analytics
  // long after the page is interactive, which would block us forever.
  const deadline = Date.now() + overallTimeoutMs;
  let triedInject = false;
  while (Date.now() < deadline) {
    let tab: chrome.tabs.Tab;
    try {
      tab = await chrome.tabs.get(tabId);
    } catch {
      return { ok: false, error: `Tab ${tabId} no longer exists.` };
    }
    if (isPrivileged(tab.url)) {
      return {
        ok: false,
        error: `Tab is on a privileged URL (${tab.url}).`,
      };
    }
    if (await pingContentScript(tabId, 800)) {
      return { ok: true, data: true };
    }
    if (!triedInject) {
      triedInject = true;
      await ensureContentScript(tabId); // best-effort
      await new Promise((r) => setTimeout(r, 300));
      if (await pingContentScript(tabId, 800)) return { ok: true, data: true };
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return {
    ok: false,
    error: `Tab ${tabId} did not respond to PING within ${overallTimeoutMs}ms.`,
  };
}

async function withTab<T>(
  tabId: number,
  send: (id: number) => Promise<Result<T>>,
  opts: { retryable?: boolean } = {}
): Promise<Result<T>> {
  // Only safe-to-retry messages (snapshot, ping) loop. Writes don't.
  const maxAttempts = opts.retryable === false ? 1 : 3;
  let lastError = 'unknown';
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const ready = await ensureTabReady(tabId);
    if (!ready.ok) return ready;
    const r = await send(tabId);
    if (r.ok) return r;
    lastError = r.error;
    if (attempt < maxAttempts - 1) {
      await new Promise((res) => setTimeout(res, 300));
    }
  }
  return {
    ok: false,
    error:
      maxAttempts === 1
        ? lastError
        : `Tab message failed after ${maxAttempts} attempts: ${lastError}`,
  };
}

async function withActiveTabPinned<T>(
  send: (tabId: number) => Promise<Result<T>>
): Promise<Result<T>> {
  const tab = await activeTab();
  if (!tab?.id) return { ok: false, error: 'No active tab' };
  return withTab(tab.id, send);
}

async function handleSnapshot(): Promise<Result<Observation>> {
  return withActiveTabPinned<Observation>((tabId) =>
    sendToTab<Observation>(tabId, { type: MSG.SNAPSHOT })
  );
}

async function handleExecuteAction(
  action: Action | undefined
): Promise<Result<ActionResult>> {
  if (!action || typeof action !== 'object' || !action.name) {
    return { ok: false, error: 'EXECUTE_ACTION requires { name, args }' };
  }
  return withActiveTabPinned<ActionResult>((tabId) =>
    sendToTab<ActionResult>(tabId, {
      type: MSG.EXECUTE_ACTION,
      payload: action,
    })
  );
}

async function snapshotOnTab(tabId: number): Promise<Result<Observation>> {
  return withTab<Observation>(tabId, (id) =>
    sendToTab<Observation>(id, { type: MSG.SNAPSHOT })
  );
}

async function executeOnTab(
  tabId: number,
  action: Action
): Promise<Result<ActionResult>> {
  const r = await withTab<ActionResult>(
    tabId,
    (id) =>
      sendToTab<ActionResult>(id, {
        type: MSG.EXECUTE_ACTION,
        payload: action,
      }),
    { retryable: false }
  );
  if (r.ok) return r;
  // Most common case during a real run: the action triggered a navigation
  // that tore down the content script before its sendResponse could flush.
  // Treat as a probable success — the next snapshot is the source of truth.
  // We also match Chrome's bfcache phrasing, which fires when the previous
  // page is frozen into back/forward cache instead of fully unloaded.
  if (isNavigationTeardownError(r.error)) {
    return {
      ok: true,
      data: {
        ok: true,
        mutated: true,
        data: {
          note:
            'Action probably succeeded — content script was torn down (page is navigating or was parked in bfcache). Next snapshot is source of truth.',
          synthesized: true,
        },
      },
    };
  }
  return r;
}

function isNavigationTeardownError(msg: string): boolean {
  return /message port closed|message channel (is )?closed|Receiving end does not exist|Could not establish connection|back\/forward cache|extension port/i.test(
    msg
  );
}

interface StartPayload {
  persona: Persona;
  task: string;
  maxSteps?: number;
  visionEnabled?: boolean;
}

async function handleAgentStart(
  payload: StartPayload | undefined
): Promise<Result<{ started: true; tabId: number }>> {
  if (!payload || !payload.persona || !payload.task) {
    return { ok: false, error: 'AGENT_START requires { persona, task }' };
  }
  if (isRunning()) {
    return { ok: false, error: 'An agent run is already in progress.' };
  }
  const cfg = await getLlmConfig();
  if (!cfg) {
    return { ok: false, error: 'No LLM config saved. Open Options first.' };
  }
  const tab = await activeTab();
  if (!tab?.id) return { ok: false, error: 'No active tab' };
  if (isPrivileged(tab.url)) {
    return {
      ok: false,
      error: `Cannot run on privileged URL (${tab.url}). Switch to a real http(s) page first.`,
    };
  }
  const tabId = tab.id;

  await resetAgent();
  try {
    await startAgent({
      persona: payload.persona,
      task: payload.task,
      maxSteps: payload.maxSteps,
      tabId,
      ...(payload.visionEnabled ? { visionEnabled: true } : {}),
      deps: buildAgentDeps(tabId),
    });
    return { ok: true, data: { started: true, tabId } };
  } catch (err) {
    return {
      ok: false,
      error: String((err as Error)?.message ?? err),
    };
  }
}

async function handleAgentAbort(): Promise<Result<{ aborted: boolean }>> {
  const aborted = abortAgent();
  return { ok: true, data: { aborted } };
}

function buildAgentDeps(tabId: number) {
  return {
    snapshot: async () => {
      const r = await snapshotOnTab(tabId);
      if (!r.ok) throw new Error(r.error);
      return r.data;
    },
    execute: async (action: Action) => {
      const r = await executeOnTab(tabId, action);
      if (!r.ok) throw new Error(r.error);
      await new Promise((res) => setTimeout(res, 250));
      return r.data;
    },
    captureScreenshot: () => captureViewportForTab(tabId),
  };
}

async function handleAgentResume(
  payload: { additionalSteps?: number } | undefined
): Promise<Result<{ resumed: 'from-pause' | 'from-terminal' }>> {
  // Case 1: live run is currently paused → just un-pause.
  if (isRunning() && isPaused()) {
    const ok = resumeLiveAgent();
    return ok
      ? { ok: true, data: { resumed: 'from-pause' } }
      : { ok: false, error: 'Could not resume — controller state changed.' };
  }

  // Case 2: no live run, state is in a recoverable terminal status.
  if (isRunning()) {
    return { ok: false, error: 'A run is already in progress.' };
  }
  const state = await getAgentState();
  if (!state) {
    return { ok: false, error: 'No prior run to resume.' };
  }
  if (state.tabId === undefined) {
    return {
      ok: false,
      error: 'Saved run has no tab pinned (older state) — start a new run.',
    };
  }
  try {
    await chrome.tabs.get(state.tabId);
  } catch {
    return {
      ok: false,
      error: `Original tab ${state.tabId} no longer exists. Start a new run.`,
    };
  }
  try {
    await resumeAgent({
      additionalSteps: payload?.additionalSteps,
      deps: buildAgentDeps(state.tabId),
    });
    return { ok: true, data: { resumed: 'from-terminal' } };
  } catch (err) {
    return {
      ok: false,
      error: String((err as Error)?.message ?? err),
    };
  }
}

async function handleAgentPause(): Promise<Result<{ paused: boolean }>> {
  if (!isRunning()) {
    return { ok: false, error: 'No active run to pause.' };
  }
  const paused = pauseLiveAgent();
  return paused
    ? { ok: true, data: { paused: true } }
    : { ok: false, error: 'Run is already paused.' };
}

async function handleReplayStart(
  payload: { replay: unknown } | undefined
): Promise<Result<{ started: true; tabId: number }>> {
  if (!payload || !payload.replay) {
    return { ok: false, error: 'REPLAY_START requires { replay }' };
  }
  let replay: ReplayFile;
  try {
    replay = validateReplayFile(payload.replay);
  } catch (e) {
    return { ok: false, error: `Invalid replay file: ${msgStr(e)}` };
  }
  if (isRunning() || isReplayRunning()) {
    return {
      ok: false,
      error: 'Another run (agent or replay) is already in progress.',
    };
  }
  const tab = await activeTab();
  if (!tab?.id) return { ok: false, error: 'No active tab' };
  if (isPrivileged(tab.url)) {
    return {
      ok: false,
      error: `Cannot run on privileged URL (${tab.url}).`,
    };
  }
  const tabId = tab.id;
  await resetReplay();
  try {
    await startReplay({
      replay,
      tabId,
      deps: {
        snapshot: async () => {
          const r = await snapshotOnTab(tabId);
          if (!r.ok) throw new Error(r.error);
          return r.data;
        },
        execute: async (action) => {
          const r = await executeOnTab(tabId, action);
          if (!r.ok) throw new Error(r.error);
          await new Promise((res) => setTimeout(res, 250));
          return r.data;
        },
      },
    });
    return { ok: true, data: { started: true, tabId } };
  } catch (err) {
    return { ok: false, error: msgStr(err) };
  }
}

async function handleReplayAbort(): Promise<Result<{ aborted: boolean }>> {
  return { ok: true, data: { aborted: abortReplay() } };
}

function msgStr(e: unknown): string {
  return String((e as Error)?.message ?? e);
}

async function handleImprovementSuggestions(
  payload: { state: AgentState; metrics: RunMetrics } | undefined
): Promise<Result<{ improvements: Improvement[] }>> {
  if (!payload || !payload.state || !payload.metrics) {
    return {
      ok: false,
      error: 'IMPROVEMENT_SUGGESTIONS requires { state, metrics }',
    };
  }
  const cfg = await getLlmConfig();
  if (!cfg) {
    return {
      ok: false,
      error: 'No LLM config saved. Open Options first.',
    };
  }
  try {
    const improvements = await getImprovementSuggestions(
      cfg,
      payload.state,
      payload.metrics
    );
    return { ok: true, data: { improvements } };
  } catch (err) {
    const msg =
      err instanceof LlmError
        ? err.bodyExcerpt
          ? `${err.message} | ${err.bodyExcerpt}`
          : err.message
        : String((err as Error)?.message ?? err);
    return { ok: false, error: msg };
  }
}

async function handleAgentStep(): Promise<Result<{ stepped: boolean }>> {
  if (!isRunning()) {
    return { ok: false, error: 'No active run.' };
  }
  if (!isPaused()) {
    return {
      ok: false,
      error: 'Step is only valid while the run is paused.',
    };
  }
  const stepped = stepLiveAgent();
  return stepped
    ? { ok: true, data: { stepped: true } }
    : { ok: false, error: 'Could not step.' };
}

chrome.runtime.onMessage.addListener(
  (msg: Envelope, _sender, sendResponse: (r: Result<unknown>) => void) => {
    (async () => {
      switch (msg.type) {
        case MSG.PING:
          sendResponse({ ok: true, data: { pong: true, ts: Date.now() } });
          return;
        case MSG.TEST_CONNECTION: {
          const r = await handleTestConnection();
          sendResponse(r);
          return;
        }
        case MSG.SNAPSHOT: {
          const r = await handleSnapshot();
          sendResponse(r);
          return;
        }
        case MSG.EXECUTE_ACTION: {
          const r = await handleExecuteAction(msg.payload as Action);
          sendResponse(r);
          return;
        }
        case MSG.AGENT_START: {
          const r = await handleAgentStart(msg.payload as StartPayload);
          sendResponse(r);
          return;
        }
        case MSG.AGENT_ABORT: {
          const r = await handleAgentAbort();
          sendResponse(r);
          return;
        }
        case MSG.AGENT_RESUME: {
          const r = await handleAgentResume(
            msg.payload as { additionalSteps?: number } | undefined
          );
          sendResponse(r);
          return;
        }
        case MSG.AGENT_PAUSE: {
          const r = await handleAgentPause();
          sendResponse(r);
          return;
        }
        case MSG.AGENT_STEP: {
          const r = await handleAgentStep();
          sendResponse(r);
          return;
        }
        case MSG.IMPROVEMENT_SUGGESTIONS: {
          const r = await handleImprovementSuggestions(
            msg.payload as { state: AgentState; metrics: RunMetrics }
          );
          sendResponse(r);
          return;
        }
        case MSG.REPLAY_START: {
          const r = await handleReplayStart(
            msg.payload as { replay: unknown } | undefined
          );
          sendResponse(r);
          return;
        }
        case MSG.REPLAY_ABORT: {
          const r = await handleReplayAbort();
          sendResponse(r);
          return;
        }
        default:
          sendResponse({
            ok: false,
            error: `[sw] unsupported message type in current phase: ${msg.type}`,
          });
      }
    })().catch((err) => {
      sendResponse({ ok: false, error: String(err?.message ?? err) });
    });
    return true;
  }
);

console.log('[hba] service worker ready');
