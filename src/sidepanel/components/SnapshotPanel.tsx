import { useMemo, useState } from 'react';
import type { Observation, ObservationItem } from '@/shared/types';
import { MSG, sendToServiceWorker } from '@/shared/messages';

type SnapState =
  | { kind: 'idle' }
  | { kind: 'running' }
  | { kind: 'ok'; obs: Observation; elapsedMs: number }
  | { kind: 'error'; error: string };

export function SnapshotPanel() {
  const [state, setState] = useState<SnapState>({ kind: 'idle' });
  const [filter, setFilter] = useState('');

  const snap = async () => {
    setState({ kind: 'running' });
    const started = performance.now();
    const r = await sendToServiceWorker<Observation>(MSG.SNAPSHOT);
    const elapsedMs = Math.round(performance.now() - started);
    if (r.ok) setState({ kind: 'ok', obs: r.data, elapsedMs });
    else setState({ kind: 'error', error: r.error });
  };

  const copyJson = async () => {
    if (state.kind !== 'ok') return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(state.obs, null, 2));
    } catch (err) {
      console.error('clipboard write failed', err);
    }
  };

  return (
    <section className="mt-6 space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
          Page observation
        </h2>
        <div className="flex items-center gap-2">
          {state.kind === 'ok' && (
            <button type="button" className="btn-secondary" onClick={copyJson}>
              Copy JSON
            </button>
          )}
          <button
            type="button"
            className="btn-primary"
            onClick={snap}
            disabled={state.kind === 'running'}
          >
            {state.kind === 'running' ? 'Snapshotting…' : 'Snapshot this page'}
          </button>
        </div>
      </div>

      {state.kind === 'idle' && (
        <p className="text-xs text-neutral-500">
          Click "Snapshot this page" to capture the interactable elements on the
          current tab. This is exactly what the LLM will see each turn in Phase
          6.
        </p>
      )}

      {state.kind === 'running' && (
        <p className="text-xs text-neutral-500">Walking the DOM…</p>
      )}

      {state.kind === 'error' && (
        <div className="rounded-md border border-red-300 bg-red-50 p-3">
          <p className="text-sm font-medium text-red-900">Snapshot failed</p>
          <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded bg-white px-2 py-1.5 text-[11px] text-red-900 border border-red-200">
            {state.error}
          </pre>
          <p className="mt-2 text-[11px] text-red-800">
            If the active tab was open before installing/reloading the
            extension, try reloading that tab once.
          </p>
        </div>
      )}

      {state.kind === 'ok' && (
        <SnapshotView
          obs={state.obs}
          elapsedMs={state.elapsedMs}
          filter={filter}
          onFilter={setFilter}
        />
      )}
    </section>
  );
}

function SnapshotView({
  obs,
  elapsedMs,
  filter,
  onFilter,
}: {
  obs: Observation;
  elapsedMs: number;
  filter: string;
  onFilter: (s: string) => void;
}) {
  const items = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return obs.items;
    return obs.items.filter((it) => {
      return (
        it.ref.toLowerCase().includes(q) ||
        it.role.toLowerCase().includes(q) ||
        it.name.toLowerCase().includes(q) ||
        (it.type?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [obs.items, filter]);

  return (
    <div className="space-y-2">
      <MetaBlock obs={obs} elapsedMs={elapsedMs} />
      <input
        type="search"
        className="input"
        placeholder="Filter by ref, role, name, or type…"
        value={filter}
        onChange={(e) => onFilter(e.target.value)}
      />
      <div className="rounded-md border border-neutral-200 bg-white overflow-hidden">
        {items.length === 0 ? (
          <p className="px-3 py-2 text-xs text-neutral-500">No items.</p>
        ) : (
          <ul className="divide-y divide-neutral-100 max-h-[460px] overflow-y-auto">
            {items.map((it) => (
              <ItemRow key={it.ref} it={it} />
            ))}
          </ul>
        )}
      </div>
      <p className="text-[11px] text-neutral-400">
        Showing {items.length} of {obs.items.length}
        {obs.truncated &&
          ` · truncated from ${obs.truncated.totalCandidates} candidates`}
        {obs.meta.iframeCount > 0 &&
          ` · ${obs.meta.iframeCount} iframe(s) not captured (known limit)`}
      </p>
    </div>
  );
}

function MetaBlock({
  obs,
  elapsedMs,
}: {
  obs: Observation;
  elapsedMs: number;
}) {
  const m = obs.meta;
  return (
    <div className="rounded-md border border-neutral-200 bg-white p-3 text-xs">
      <div className="flex items-center justify-between">
        <p className="font-medium text-neutral-900 truncate">{m.title}</p>
        <span className="pill bg-neutral-100 text-neutral-700">
          {elapsedMs} ms
        </span>
      </div>
      <p className="mt-1 font-mono text-[11px] text-neutral-500 truncate">
        {m.url}
      </p>
      <p className="mt-1 text-[11px] text-neutral-500">
        viewport {m.viewport.w}×{m.viewport.h} · scrollY {m.viewport.scrollY} /{' '}
        {m.viewport.scrollHeight}
      </p>
      {m.mainText && (
        <details className="mt-2">
          <summary className="cursor-pointer text-[11px] text-neutral-500">
            Main text excerpt
          </summary>
          <p className="mt-1 whitespace-pre-wrap text-[11px] text-neutral-700">
            {m.mainText}
          </p>
        </details>
      )}
    </div>
  );
}

function ItemRow({ it }: { it: ObservationItem }) {
  return (
    <li className="px-3 py-1.5 text-[12px] flex items-start gap-2">
      <code className="shrink-0 font-mono text-neutral-500">{it.ref}</code>
      <span className="pill shrink-0 bg-neutral-100 text-neutral-700">
        {it.role}
      </span>
      <div className="flex-1 min-w-0">
        <p className="truncate text-neutral-900">
          {it.name || <em className="text-neutral-400">(no name)</em>}
        </p>
        <p className="font-mono text-[10px] text-neutral-400">
          {it.href ? `href=${truncate(it.href, 60)} ` : ''}
          {it.type ? `type=${it.type} ` : ''}
          {it.value !== undefined ? `value="${truncate(it.value, 40)}" ` : ''}
          {it.disabled ? 'disabled ' : ''}
          {!it.inViewport ? 'offscreen ' : ''}
          [{it.bbox.join(', ')}]
        </p>
      </div>
    </li>
  );
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}
