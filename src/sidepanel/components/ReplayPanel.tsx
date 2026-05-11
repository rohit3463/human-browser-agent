import { useEffect, useRef, useState } from 'react';
import {
  clearReplayState,
  getReplayState,
  onReplayStateChanged,
} from '@/shared/storage';
import { MSG, sendToServiceWorker } from '@/shared/messages';
import type { ReplayFile, ReplayState } from '@/shared/types';
import { validateReplayFile } from '@/shared/replay';

type LoadedFile =
  | { kind: 'none' }
  | { kind: 'ok'; file: ReplayFile; name: string }
  | { kind: 'error'; message: string };

export function ReplayPanel() {
  const [loaded, setLoaded] = useState<LoadedFile>({ kind: 'none' });
  const [replayState, setReplayState] = useState<ReplayState | null>(null);
  const [busy, setBusy] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    getReplayState().then(setReplayState);
    const off = onReplayStateChanged(setReplayState);
    return off;
  }, []);

  const isReplayRunning = replayState?.status === 'running';

  const onPick = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const validated = validateReplayFile(parsed);
      setLoaded({ kind: 'ok', file: validated, name: file.name });
    } catch (e) {
      setLoaded({
        kind: 'error',
        message: String((e as Error)?.message ?? e),
      });
    }
  };

  const onPlay = async () => {
    if (loaded.kind !== 'ok') return;
    setStartError(null);
    setBusy(true);
    const r = await sendToServiceWorker(MSG.REPLAY_START, {
      replay: loaded.file,
    });
    setBusy(false);
    if (!r.ok) setStartError(r.error);
  };

  const onAbort = async () => {
    await sendToServiceWorker(MSG.REPLAY_ABORT);
  };

  const onClear = async () => {
    await clearReplayState();
    setLoaded({ kind: 'none' });
    setStartError(null);
  };

  return (
    <details className="rounded-md border border-neutral-200 bg-white">
      <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-neutral-700">
        Replay a saved run
      </summary>
      <div className="border-t border-neutral-200 px-3 py-3 space-y-3">
        <p className="text-[11px] text-neutral-500">
          Replay re-executes a recorded action sequence on the currently
          active tab — no LLM calls. Locators are best-effort: if the page
          structure changed too much, the replay will stop on the first
          unfindable element.
        </p>

        <div>
          <label className="label">Replay file (.json)</label>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            disabled={isReplayRunning}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onPick(f);
            }}
            className="block w-full text-xs"
          />
          {loaded.kind === 'ok' && (
            <p className="mt-1 text-[11px] text-neutral-600">
              Loaded <span className="font-mono">{loaded.name}</span> —{' '}
              {loaded.file.steps.length} step(s)
              {loaded.file.source?.persona?.label
                ? ` · persona: ${loaded.file.source.persona.label}`
                : ''}
              {loaded.file.source?.task
                ? ` · task: ${truncate(loaded.file.source.task, 80)}`
                : ''}
            </p>
          )}
          {loaded.kind === 'error' && (
            <p className="mt-1 text-[11px] text-red-700">{loaded.message}</p>
          )}
        </div>

        {loaded.kind === 'ok' && (
          <details>
            <summary className="cursor-pointer text-[11px] text-neutral-600">
              Preview steps ({loaded.file.steps.length})
            </summary>
            <ul className="mt-1 max-h-60 overflow-y-auto rounded border border-neutral-100 text-[10px] divide-y divide-neutral-100">
              {loaded.file.steps.map((s) => (
                <li key={s.n} className="px-2 py-1 font-mono text-neutral-700">
                  <span className="text-neutral-400">{s.n}.</span>{' '}
                  {s.action}
                  {s.locator
                    ? ` [${s.locator.role}] "${truncate(s.locator.name, 50)}"`
                    : ''}
                  {s.recordedUrl
                    ? `  ← ${truncate(shorten(s.recordedUrl), 60)}`
                    : ''}
                </li>
              ))}
            </ul>
          </details>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {!isReplayRunning && loaded.kind === 'ok' && (
            <button
              type="button"
              className="btn-primary"
              onClick={onPlay}
              disabled={busy}
            >
              {busy ? 'Starting…' : 'Play on active tab'}
            </button>
          )}
          {isReplayRunning && (
            <button type="button" className="btn-secondary" onClick={onAbort}>
              Abort replay
            </button>
          )}
          {replayState && (
            <button type="button" className="btn-secondary" onClick={onClear}>
              Clear
            </button>
          )}
        </div>

        {startError && (
          <p className="text-xs text-red-700">{startError}</p>
        )}

        {replayState && <ReplayProgress state={replayState} />}
      </div>
    </details>
  );
}

function ReplayProgress({ state }: { state: ReplayState }) {
  const cls =
    state.status === 'completed'
      ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
      : state.status === 'failed'
        ? 'border-red-300 bg-red-50 text-red-900'
        : state.status === 'aborted'
          ? 'border-neutral-300 bg-neutral-100 text-neutral-700'
          : 'border-neutral-300 bg-white text-neutral-900';
  return (
    <div className={`rounded-md border ${cls} p-3 space-y-2`}>
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">{labelFor(state.status)}</p>
        <span className="pill bg-white/70 text-neutral-700">
          {state.cursor} / {state.total}
        </span>
      </div>
      {state.failureReason && (
        <p className="text-xs">{state.failureReason}</p>
      )}
      {state.results.length > 0 && (
        <ul className="max-h-60 overflow-y-auto rounded border border-current/20 bg-white text-[11px] divide-y divide-neutral-100">
          {state.results.map((r, i) => (
            <li key={i} className="px-2 py-1 flex items-center gap-2">
              <span className="font-mono text-neutral-400">{r.n}.</span>
              <span
                className={`pill ${
                  r.ok
                    ? 'bg-emerald-100 text-emerald-900'
                    : 'bg-red-100 text-red-900'
                }`}
              >
                {r.ok ? 'ok' : 'err'}
              </span>
              <span className="font-mono text-neutral-700">
                {r.action ?? '?'}
              </span>
              {r.resolvedRef && (
                <span className="font-mono text-neutral-400">
                  → {r.resolvedRef}
                </span>
              )}
              {r.error && (
                <span className="text-red-700">{truncate(r.error, 80)}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function labelFor(s: ReplayState['status']): string {
  switch (s) {
    case 'running':
      return 'Replaying…';
    case 'completed':
      return 'Replay completed ✓';
    case 'failed':
      return 'Replay failed';
    case 'aborted':
      return 'Replay aborted';
    default:
      return 'Idle';
  }
}

function shorten(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname + u.search + u.hash;
  } catch {
    return url;
  }
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}
