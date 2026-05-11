import { useEffect, useState } from 'react';
import {
  clearRunHistory,
  getRunHistory,
  onRunHistoryChanged,
} from '@/shared/storage';
import type { SavedRun } from '@/shared/types';
import {
  downloadBlob,
  reportToJson,
  reportToMarkdown,
  statusToOutcomeLabel,
  suggestedFilename,
} from '../lib/report';
import { stateToReplayFile } from '@/shared/replay';

export function RunHistory() {
  const [history, setHistory] = useState<SavedRun[] | null>(null);

  useEffect(() => {
    getRunHistory().then(setHistory);
    const off = onRunHistoryChanged(setHistory);
    return off;
  }, []);

  if (history === null) return null;
  if (history.length === 0) {
    return (
      <details className="rounded-md border border-neutral-200 bg-white">
        <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-neutral-700">
          Run history (0)
        </summary>
        <p className="px-3 py-2 text-[11px] text-neutral-500">
          Completed runs are saved here automatically (up to 20).
        </p>
      </details>
    );
  }

  return (
    <details className="rounded-md border border-neutral-200 bg-white">
      <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-neutral-700">
        Run history ({history.length})
      </summary>
      <ul className="divide-y divide-neutral-100">
        {history.map((r) => (
          <Row key={r.id} run={r} />
        ))}
      </ul>
      <div className="border-t border-neutral-100 px-3 py-2">
        <button
          type="button"
          className="btn-secondary text-[11px]"
          onClick={() => {
            if (confirm('Clear all saved runs?')) clearRunHistory();
          }}
        >
          Clear history
        </button>
      </div>
    </details>
  );
}

function Row({ run }: { run: SavedRun }) {
  const outcome = statusToOutcomeLabel(run.state);
  const date = new Date(run.endedAt).toLocaleString();
  const onMd = () => {
    const md = reportToMarkdown({
      state: run.state,
      metrics: run.metrics,
      rating: run.experienceRating,
      ...(run.improvements ? { improvements: run.improvements } : {}),
    });
    downloadBlob(
      md,
      'text/markdown;charset=utf-8',
      suggestedFilename(run.state, 'md')
    );
  };
  const onJson = () => {
    const json = reportToJson({
      state: run.state,
      metrics: run.metrics,
      rating: run.experienceRating,
      ...(run.improvements ? { improvements: run.improvements } : {}),
    });
    downloadBlob(
      json,
      'application/json;charset=utf-8',
      suggestedFilename(run.state, 'json')
    );
  };
  return (
    <li className="px-3 py-2 text-[11px]">
      <div className="flex items-center justify-between">
        <span>
          <span className="mr-1">{outcome.emoji}</span>
          <span className="font-medium text-neutral-900">
            {run.persona.label ?? 'custom'}
          </span>
          <span className="text-neutral-500"> · {outcome.text}</span>
        </span>
        <span className="pill bg-neutral-100 text-neutral-700">
          {run.experienceRating}/10
        </span>
      </div>
      <p className="mt-0.5 truncate text-neutral-700">{run.task}</p>
      <p className="mt-0.5 font-mono text-neutral-400">{date}</p>
      <div className="mt-1 flex gap-2">
        <button type="button" className="btn-secondary text-[10px]" onClick={onMd}>
          .md
        </button>
        <button type="button" className="btn-secondary text-[10px]" onClick={onJson}>
          .json
        </button>
        <button
          type="button"
          className="btn-secondary text-[10px]"
          onClick={() => {
            const replay = stateToReplayFile(run.state);
            const filename = suggestedFilename(run.state, 'json').replace(
              /\.json$/,
              '.replay.json'
            );
            downloadBlob(
              JSON.stringify(replay, null, 2),
              'application/json;charset=utf-8',
              filename
            );
          }}
        >
          .replay
        </button>
      </div>
    </li>
  );
}
