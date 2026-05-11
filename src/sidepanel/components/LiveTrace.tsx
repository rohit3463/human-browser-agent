import type { AgentState, Step } from '@/shared/types';
import { useEffect, useRef } from 'react';

interface Props {
  state: AgentState;
}

export function LiveTrace({ state }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const stepCount = state.trace.length;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    if (state.status !== 'running') return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [stepCount, state.status]);

  return (
    <div className="rounded-md border border-neutral-200 bg-white">
      <div className="flex items-center justify-between border-b border-neutral-200 px-3 py-2">
        <p className="text-xs font-medium text-neutral-700">Live trace</p>
        <p className="text-[11px] text-neutral-500">
          {stepCount} step{stepCount === 1 ? '' : 's'}
        </p>
      </div>
      <div
        ref={containerRef}
        className="max-h-[480px] overflow-y-auto divide-y divide-neutral-100"
      >
        {stepCount === 0 ? (
          <p className="px-3 py-3 text-xs text-neutral-500">
            Waiting for the first step…
          </p>
        ) : (
          state.trace.map((s) => <StepRow key={s.n} s={s} />)
        )}
      </div>
    </div>
  );
}

function StepRow({ s }: { s: Step }) {
  const r = s.result;
  const statusColor = s.error
    ? 'bg-red-100 text-red-900'
    : r?.terminal
      ? r.terminal.kind === 'done'
        ? 'bg-emerald-100 text-emerald-900'
        : 'bg-amber-100 text-amber-900'
      : r?.ok === false
        ? 'bg-amber-100 text-amber-900'
        : 'bg-neutral-100 text-neutral-700';

  return (
    <div className="px-3 py-2 text-[12px]">
      <div className="flex items-center justify-between">
        <span className="font-mono font-medium text-neutral-900">
          #{s.n}
        </span>
        <span className={`pill ${statusColor}`}>
          {s.error
            ? 'error'
            : r?.terminal
              ? r.terminal.kind
              : r?.ok === false
                ? 'not-ok'
                : s.action
                  ? s.action.name
                  : '…'}
        </span>
      </div>

      {s.observation && (
        <p className="mt-1 truncate font-mono text-[10px] text-neutral-400">
          {s.observation.url}
          {s.observation.iframeCount > 0 &&
            ` · ${s.observation.iframeCount} iframe(s) skipped`}
          {' · '}
          {s.observation.itemCount} item(s)
          {s.observation.truncated && ' (truncated)'}
        </p>
      )}

      {s.thought && (
        <p className="mt-1 italic text-neutral-700">
          “{s.thought}”
        </p>
      )}

      {s.action && (
        <p className="mt-1 font-mono text-[11px] text-neutral-700">
          → {s.action.name}
          {' '}
          <span className="text-neutral-500">
            {JSON.stringify(s.action.args)}
          </span>
        </p>
      )}

      {r && (
        <p className="mt-1 text-[11px] text-neutral-600">
          {r.ok ? 'ok' : 'NOT ok'}
          {r.error ? ` · ${r.error}` : ''}
          {r.settle &&
            ` · settle ${r.settle.settled ? 'quiet' : 'timeout'} ${r.settle.durationMs}ms`}
          {typeof s.llmLatencyMs === 'number' && ` · llm ${s.llmLatencyMs}ms`}
          {s.tokenUsage?.total_tokens !== undefined &&
            ` · ${s.tokenUsage.total_tokens} tok`}
          {r.terminal && (
            <span className="font-medium">
              {' '}
              · {r.terminal.kind}: {r.terminal.reason || '(no reason)'}
            </span>
          )}
        </p>
      )}

      {s.error && (
        <p className="mt-1 text-[11px] text-red-700">{s.error}</p>
      )}

      {s.metrics && <StepMetricsRow m={s.metrics} />}

      {s.observation?.screenshotDataUrl && (
        <ScreenshotPreview src={s.observation.screenshotDataUrl} stepN={s.n} />
      )}
    </div>
  );
}

function ScreenshotPreview({ src, stepN }: { src: string; stepN: number }) {
  return (
    <details className="mt-2">
      <summary className="cursor-pointer text-[10px] text-violet-700">
        Screenshot sent to LLM (step {stepN})
      </summary>
      <a href={src} target="_blank" rel="noreferrer">
        <img
          src={src}
          alt={`Step ${stepN} viewport sent to LLM`}
          className="mt-1 max-w-full rounded border border-neutral-200"
          style={{ maxHeight: 320 }}
        />
      </a>
    </details>
  );
}

function StepMetricsRow({ m }: { m: NonNullable<Step['metrics']> }) {
  const bits: string[] = [];
  bits.push(`info=${m.itemsInViewport}↕${m.itemsAbove}/${m.itemsBelow}`);
  if (m.mainTextChars > 0) bits.push(`text=${m.mainTextChars}c`);
  if (m.isRevisit) bits.push('revisit');
  if (m.isBacktrack) bits.push('back');
  if (m.errorKind) bits.push(`err=${m.errorKind}`);
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px]">
      {m.difficulty !== undefined && (
        <span
          className={`pill ${difficultyClass(m.difficulty)}`}
          title="Difficulty 1 (trivial) – 5 (frustrating)"
        >
          d{m.difficulty}/5
        </span>
      )}
      {m.confidence !== undefined && (
        <span
          className="pill bg-neutral-100 text-neutral-700"
          title="Confidence 1 (guessing) – 5 (certain)"
        >
          c{m.confidence}/5
        </span>
      )}
      <span className="font-mono text-neutral-400">{bits.join(' · ')}</span>
      {m.frictionNote && (
        <span className="block w-full italic text-amber-800">
          friction: {m.frictionNote}
        </span>
      )}
    </p>
  );
}

function difficultyClass(d: number): string {
  if (d <= 2) return 'bg-emerald-100 text-emerald-900';
  if (d === 3) return 'bg-amber-100 text-amber-900';
  return 'bg-red-100 text-red-900';
}
