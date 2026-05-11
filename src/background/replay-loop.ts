import type {
  Action,
  ActionResult,
  Observation,
  ReplayFile,
  ReplayState,
} from '@/shared/types';
import { resolveLocator } from '@/shared/replay';
import { setReplayState, clearReplayState } from '@/shared/storage';

export interface ReplayDeps {
  snapshot: () => Promise<Observation>;
  execute: (action: Action) => Promise<ActionResult>;
}

let currentReplay: { abort: AbortController; promise: Promise<void> } | null =
  null;
let replayRev = 0;

export function isReplayRunning(): boolean {
  return currentReplay !== null;
}

export interface StartReplayArgs {
  replay: ReplayFile;
  tabId: number;
  deps: ReplayDeps;
}

export async function startReplay(args: StartReplayArgs): Promise<void> {
  if (currentReplay) {
    throw new Error('A replay is already in progress. Abort it first.');
  }
  const state: ReplayState = {
    status: 'running',
    startedAt: Date.now(),
    tabId: args.tabId,
    total: args.replay.steps.length,
    cursor: 0,
    results: [],
    rev: bumpRev(),
  };
  await setReplayState(state);
  const abort = new AbortController();
  const promise = runReplay(state, args.replay, args.deps, abort.signal)
    .catch(async (err) => {
      state.status = 'failed';
      state.failureReason = `Replay loop error: ${String(
        (err as Error)?.message ?? err
      )}`;
      state.endedAt = Date.now();
      state.rev = bumpRev();
      await setReplayState(state);
    })
    .finally(() => {
      currentReplay = null;
    });
  currentReplay = { abort, promise };
}

export function abortReplay(): boolean {
  if (!currentReplay) return false;
  currentReplay.abort.abort();
  return true;
}

export async function resetReplay(): Promise<void> {
  await clearReplayState();
}

async function runReplay(
  state: ReplayState,
  replay: ReplayFile,
  deps: ReplayDeps,
  signal: AbortSignal
): Promise<void> {
  for (let i = 0; i < replay.steps.length; i++) {
    if (signal.aborted) {
      state.status = 'aborted';
      state.failureReason = 'Aborted by user.';
      state.endedAt = Date.now();
      state.rev = bumpRev();
      await setReplayState(state);
      return;
    }
    state.cursor = i;
    state.rev = bumpRev();
    await setReplayState(state);
    const rstep = replay.steps[i]!;

    // 1) Resolve the locator (if any) against a fresh snapshot.
    let resolvedRef: string | undefined;
    if (rstep.locator) {
      let obs: Observation;
      try {
        obs = await deps.snapshot();
      } catch (e) {
        await failHere(state, i, rstep.action, `snapshot failed: ${msg(e)}`);
        return;
      }
      const ref = resolveLocator(obs.items, rstep.locator);
      if (!ref) {
        await failHere(
          state,
          i,
          rstep.action,
          `locator not found on current page: ${rstep.locator.role} "${rstep.locator.name}"`
        );
        return;
      }
      resolvedRef = ref;
    }

    // 2) Compose action and execute.
    const action: Action = {
      name: rstep.action,
      args: { ...rstep.args, ...(resolvedRef ? { ref: resolvedRef } : {}) },
    };
    let result: ActionResult;
    try {
      result = await deps.execute(action);
    } catch (e) {
      await failHere(state, i, rstep.action, `execute failed: ${msg(e)}`);
      return;
    }
    state.results.push({
      n: rstep.n,
      ok: result.ok,
      ...(resolvedRef ? { resolvedRef } : {}),
      ...(result.error ? { error: result.error } : {}),
      action: rstep.action,
    });
    state.rev = bumpRev();
    await setReplayState(state);

    if (!result.ok) {
      state.status = 'failed';
      state.failureReason = `Step ${rstep.n} (${rstep.action}) failed: ${
        result.error ?? 'no error message'
      }`;
      state.endedAt = Date.now();
      state.rev = bumpRev();
      await setReplayState(state);
      return;
    }

    // Brief breath between steps. Snapshot for the next step will block on
    // ensureTabReady until a navigation settles.
    await sleep(200, signal);
  }

  state.cursor = replay.steps.length;
  state.status = 'completed';
  state.endedAt = Date.now();
  state.rev = bumpRev();
  await setReplayState(state);
}

async function failHere(
  state: ReplayState,
  i: number,
  action: ReplayState['results'][number]['action'],
  reason: string
): Promise<void> {
  state.results.push({
    n: state.cursor + 1,
    ok: false,
    error: reason,
    ...(action ? { action } : {}),
  });
  state.status = 'failed';
  state.failureReason = `Step ${i + 1}: ${reason}`;
  state.endedAt = Date.now();
  state.rev = bumpRev();
  await setReplayState(state);
}

function msg(e: unknown): string {
  return String((e as Error)?.message ?? e);
}

function bumpRev(): number {
  replayRev += 1;
  return replayRev;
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
