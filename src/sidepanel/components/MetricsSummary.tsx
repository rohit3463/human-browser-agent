import { useMemo } from 'react';
import type { AgentState } from '@/shared/types';
import { computeRunMetrics } from '@/background/metrics';

interface Props {
  state: AgentState;
}

export function MetricsSummary({ state }: Props) {
  const m = useMemo(() => computeRunMetrics(state), [state]);
  return (
    <div className="rounded-md border border-neutral-200 bg-white p-3 space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-neutral-700">Run metrics</p>
        <EaseBadge score={m.taskEaseScore} />
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
        <Metric
          label="Steps"
          value={`${m.stepsTaken}`}
          sub={`${m.stepsOk} ok · ${m.stepsErrored} err`}
        />
        <Metric
          label="Wall time"
          value={fmtMs(m.totalWallTimeMs)}
          sub={`llm ${fmtMs(m.totalLlmTimeMs)} · settle ${fmtMs(m.totalSettleTimeMs)}`}
        />
        <Metric
          label="URLs visited"
          value={`${m.uniqueUrlsVisited}`}
          sub={`${m.revisits} revisit(s) · ${m.backtracks} backtrack(s)`}
        />
        <Metric
          label="Avg viewport items"
          value={m.avgViewportItems > 0 ? m.avgViewportItems.toFixed(1) : '—'}
          sub={
            m.stepsPageChanged > 0
              ? `${m.stepsPageChanged} page-change(s)`
              : 'page stable'
          }
        />
        <Metric
          label="Avg difficulty"
          value={m.avgDifficulty != null ? `${m.avgDifficulty.toFixed(1)}/5` : '—'}
          sub={
            m.avgDifficulty != null
              ? labelDifficulty(m.avgDifficulty)
              : 'model didn’t rate'
          }
        />
        <Metric
          label="Avg confidence"
          value={m.avgConfidence != null ? `${m.avgConfidence.toFixed(1)}/5` : '—'}
          sub={
            m.avgConfidence != null
              ? labelConfidence(m.avgConfidence)
              : 'model didn’t rate'
          }
        />
        <Metric
          label="Tokens (cumulative)"
          value={m.totalTokens != null ? formatInt(m.totalTokens) : '—'}
          sub={
            m.totalTokens != null
              ? `prompt ${formatInt(m.totalPromptTokens ?? 0)} · completion ${formatInt(m.totalCompletionTokens ?? 0)}`
              : 'provider didn’t report usage'
          }
        />
        <Metric
          label="Vision steps"
          value={`${m.stepsWithVision}`}
          sub={
            m.stepsWithVision > 0
              ? 'image attached this many turns'
              : 'text-only run'
          }
        />
      </div>
      {m.frictionNotes.length > 0 && (
        <details>
          <summary className="cursor-pointer text-[11px] text-neutral-600">
            Friction notes ({m.frictionNotes.length})
          </summary>
          <ul className="mt-1 space-y-0.5 text-[11px] text-neutral-800">
            {m.frictionNotes.map((note, i) => (
              <li key={i} className="italic">
                • {note}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Metric({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wide text-neutral-500">
        {label}
      </p>
      <p className="font-mono text-neutral-900">{value}</p>
      {sub && <p className="text-[10px] text-neutral-500">{sub}</p>}
    </div>
  );
}

function EaseBadge({ score }: { score: number }) {
  const cls =
    score >= 70
      ? 'bg-emerald-100 text-emerald-900'
      : score >= 40
        ? 'bg-amber-100 text-amber-900'
        : 'bg-red-100 text-red-900';
  return (
    <span
      className={`pill ${cls}`}
      title="Composite task-ease score (0–100). Higher = easier for this persona."
    >
      ease {score}/100
    </span>
  );
}

function formatInt(n: number): string {
  return n.toLocaleString();
}

function fmtMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return `${m}m ${s}s`;
}

function labelDifficulty(d: number): string {
  if (d <= 1.5) return 'trivial';
  if (d <= 2.5) return 'easy';
  if (d <= 3.5) return 'moderate';
  if (d <= 4.5) return 'hard';
  return 'very frustrating';
}

function labelConfidence(c: number): string {
  if (c <= 1.5) return 'guessing';
  if (c <= 2.5) return 'unsure';
  if (c <= 3.5) return 'moderate';
  if (c <= 4.5) return 'confident';
  return 'certain';
}
