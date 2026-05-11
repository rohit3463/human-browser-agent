import { useEffect, useMemo, useState } from 'react';
import type {
  AgentState,
  Improvement,
  RunMetrics,
} from '@/shared/types';
import { computeRunMetrics } from '@/background/metrics';
import {
  computeExperienceRating,
  downloadBlob,
  reportToJson,
  reportToMarkdown,
  statusToOutcomeLabel,
  suggestedFilename,
} from '../lib/report';
import { stateToReplayFile } from '@/shared/replay';
import { MSG, sendToServiceWorker } from '@/shared/messages';
import { saveRunToHistory } from '@/shared/storage';

interface Props {
  state: AgentState;
}

type SuggestionState =
  | { kind: 'idle' }
  | { kind: 'fetching' }
  | { kind: 'ok'; improvements: Improvement[]; at: number }
  | { kind: 'error'; error: string };

export function Report({ state }: Props) {
  const metrics = useMemo<RunMetrics>(
    () => computeRunMetrics(state),
    [state]
  );
  const rating = useMemo(
    () => computeExperienceRating(state, metrics),
    [state, metrics]
  );
  const outcome = statusToOutcomeLabel(state);
  const [withSuggestions, setWithSuggestions] = useState(false);
  const [suggestions, setSuggestions] = useState<SuggestionState>({
    kind: 'idle',
  });

  // Persist to run history once the run hits a terminal state.
  useEffect(() => {
    if (
      state.status !== 'done' &&
      state.status !== 'gave_up' &&
      state.status !== 'guardrail_stopped' &&
      state.status !== 'aborted' &&
      state.status !== 'failed'
    )
      return;
    const id = `${state.startedAt}-${state.task.slice(0, 24)}`;
    saveRunToHistory({
      id,
      endedAt: state.endedAt ?? Date.now(),
      status: state.status,
      persona: state.persona,
      task: state.task,
      ...(state.trace[state.trace.length - 1]?.observation?.url
        ? { tabUrl: state.trace[state.trace.length - 1]!.observation!.url }
        : {}),
      state,
      metrics,
      experienceRating: rating,
      ...(suggestions.kind === 'ok'
        ? { improvements: suggestions.improvements }
        : {}),
    }).catch((err) => console.error('saveRunToHistory failed', err));
    // We re-save when suggestions land so the history copy includes them.
  }, [state.status, state.endedAt, suggestions.kind]);

  const onExportMarkdown = async () => {
    let improvements: Improvement[] | undefined;
    if (withSuggestions) {
      improvements = await ensureSuggestions();
      if (!improvements) return; // error already in state
    }
    const md = reportToMarkdown({ state, metrics, rating, improvements });
    downloadBlob(md, 'text/markdown;charset=utf-8', suggestedFilename(state, 'md'));
  };

  const onExportJson = async () => {
    let improvements: Improvement[] | undefined;
    if (withSuggestions) {
      improvements = await ensureSuggestions();
      if (!improvements) return;
    }
    const json = reportToJson({ state, metrics, rating, improvements });
    downloadBlob(
      json,
      'application/json;charset=utf-8',
      suggestedFilename(state, 'json')
    );
  };

  const onCopyMarkdown = async () => {
    let improvements: Improvement[] | undefined;
    if (withSuggestions) {
      improvements = await ensureSuggestions();
      if (!improvements) return;
    }
    const md = reportToMarkdown({ state, metrics, rating, improvements });
    try {
      await navigator.clipboard.writeText(md);
    } catch (err) {
      console.error('clipboard write failed', err);
    }
  };

  const ensureSuggestions = async (): Promise<Improvement[] | undefined> => {
    if (suggestions.kind === 'ok') return suggestions.improvements;
    setSuggestions({ kind: 'fetching' });
    const r = await sendToServiceWorker<{ improvements: Improvement[] }>(
      MSG.IMPROVEMENT_SUGGESTIONS,
      { state, metrics }
    );
    if (!r.ok) {
      setSuggestions({ kind: 'error', error: r.error });
      return undefined;
    }
    setSuggestions({
      kind: 'ok',
      improvements: r.data.improvements,
      at: Date.now(),
    });
    return r.data.improvements;
  };

  return (
    <div className="space-y-3">
      <RatingBanner
        rating={rating}
        completed={outcome.completed}
        outcomeText={outcome.text}
        emoji={outcome.emoji}
        reason={state.outcome?.reason}
      />

      {/* Friction list, separately surfaced */}
      {metrics.frictionNotes.length > 0 && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3">
          <p className="text-xs font-medium text-amber-900">
            Friction points ({metrics.frictionNotes.length})
          </p>
          <ul className="mt-2 space-y-1 text-xs text-amber-900">
            {metrics.frictionNotes.map((note, i) => (
              <li key={i} className="italic">
                • {note}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Improvement suggestions */}
      <SuggestionsBlock
        state={suggestions}
        onRequest={ensureSuggestions}
      />

      {/* Export controls */}
      <div className="rounded-md border border-neutral-200 bg-white p-3 space-y-2">
        <p className="text-xs font-medium text-neutral-700">Export</p>
        <label className="flex items-center gap-2 text-xs text-neutral-700">
          <input
            type="checkbox"
            checked={withSuggestions}
            onChange={(e) => setWithSuggestions(e.target.checked)}
          />
          Include improvement suggestions (extra LLM call)
        </label>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-primary"
            onClick={onExportMarkdown}
            disabled={suggestions.kind === 'fetching'}
          >
            {suggestions.kind === 'fetching'
              ? 'Generating…'
              : 'Download Markdown'}
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={onExportJson}
            disabled={suggestions.kind === 'fetching'}
          >
            Download JSON
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={onCopyMarkdown}
            disabled={suggestions.kind === 'fetching'}
          >
            Copy Markdown
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              const replay = stateToReplayFile(state);
              const filename = suggestedFilename(state, 'json').replace(
                /\.json$/,
                '.replay.json'
              );
              downloadBlob(
                JSON.stringify(replay, null, 2),
                'application/json;charset=utf-8',
                filename
              );
            }}
            title="Action sequence + locators, replayable with no LLM calls."
          >
            Download replay
          </button>
        </div>
      </div>
    </div>
  );
}

function RatingBanner({
  rating,
  completed,
  outcomeText,
  emoji,
  reason,
}: {
  rating: number;
  completed: boolean;
  outcomeText: string;
  emoji: string;
  reason?: string;
}) {
  const tone = completed
    ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
    : 'border-amber-300 bg-amber-50 text-amber-900';
  return (
    <div className={`rounded-md border ${tone} p-3`}>
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">
          <span className="mr-1">{emoji}</span>
          {outcomeText}
        </p>
        <RatingPill rating={rating} />
      </div>
      <div className="mt-1 flex items-center justify-between">
        <span className="text-[11px]">
          Completed: <strong>{completed ? 'yes' : 'no'}</strong>
        </span>
      </div>
      {reason && (
        <p className="mt-2 whitespace-pre-wrap rounded bg-white px-2 py-1.5 text-xs border border-current/20">
          {reason}
        </p>
      )}
    </div>
  );
}

function RatingPill({ rating }: { rating: number }) {
  const cls =
    rating >= 8
      ? 'bg-emerald-100 text-emerald-900'
      : rating >= 5
        ? 'bg-amber-100 text-amber-900'
        : 'bg-red-100 text-red-900';
  return (
    <span className={`pill ${cls}`} title="Persona experience rating (1–10)">
      experience {rating}/10
    </span>
  );
}

function SuggestionsBlock({
  state,
  onRequest,
}: {
  state: SuggestionState;
  onRequest: () => Promise<Improvement[] | undefined>;
}) {
  if (state.kind === 'idle') {
    return (
      <div className="rounded-md border border-neutral-200 bg-white p-3">
        <div className="flex items-center justify-between">
          <p className="text-xs font-medium text-neutral-700">
            Improvement suggestions
          </p>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => onRequest()}
          >
            Get suggestions
          </button>
        </div>
        <p className="mt-1 text-[11px] text-neutral-500">
          Optional. Sends one LLM call with the run trace and asks for
          actionable UX improvements.
        </p>
      </div>
    );
  }
  if (state.kind === 'fetching') {
    return (
      <div className="rounded-md border border-neutral-200 bg-white p-3 text-xs text-neutral-600">
        Generating improvement suggestions…
      </div>
    );
  }
  if (state.kind === 'error') {
    return (
      <div className="rounded-md border border-red-300 bg-red-50 p-3">
        <p className="text-sm font-medium text-red-900">
          Couldn't fetch suggestions
        </p>
        <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-white px-2 py-1.5 text-[11px] text-red-900 border border-red-200">
          {state.error}
        </pre>
        <button
          type="button"
          className="btn-secondary mt-2"
          onClick={() => onRequest()}
        >
          Retry
        </button>
      </div>
    );
  }
  return (
    <div className="rounded-md border border-neutral-200 bg-white">
      <p className="border-b border-neutral-200 px-3 py-2 text-xs font-medium text-neutral-700">
        Improvement suggestions ({state.improvements.length})
      </p>
      {state.improvements.length === 0 ? (
        <p className="px-3 py-3 text-xs text-neutral-500">
          No actionable improvements identified for this run.
        </p>
      ) : (
        <ul className="divide-y divide-neutral-100">
          {state.improvements.map((imp, i) => (
            <SuggestionRow key={i} imp={imp} />
          ))}
        </ul>
      )}
    </div>
  );
}

function SuggestionRow({ imp }: { imp: Improvement }) {
  const cls =
    imp.priority === 'high'
      ? 'bg-red-100 text-red-900'
      : imp.priority === 'medium'
        ? 'bg-amber-100 text-amber-900'
        : 'bg-neutral-100 text-neutral-700';
  return (
    <li className="px-3 py-2 text-xs">
      <div className="flex items-center gap-2">
        <span className={`pill ${cls}`}>{imp.priority.toUpperCase()}</span>
        <span className="font-medium text-neutral-900">{imp.category}</span>
      </div>
      <p className="mt-1 text-neutral-700">
        <span className="font-medium">Observation:</span> {imp.observation}
      </p>
      <p className="mt-1 text-neutral-700">
        <span className="font-medium">Suggestion:</span> {imp.suggestion}
      </p>
    </li>
  );
}
