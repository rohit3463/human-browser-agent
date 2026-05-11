import { useState } from 'react';
import { MSG, sendToServiceWorker } from '@/shared/messages';
import type {
  Action,
  ActionName,
  ActionResult,
} from '@/shared/types';

const ACTIONS: { name: ActionName; description: string }[] = [
  { name: 'click', description: 'Click an element (ref).' },
  { name: 'type', description: 'Type text into a focused input (ref + text).' },
  { name: 'clear', description: 'Clear an input/textarea (ref).' },
  { name: 'press_key', description: 'Press a key on the active element (key).' },
  { name: 'select', description: 'Set a <select> value (ref + value).' },
  { name: 'set_checkbox', description: 'Set checkbox/radio (ref + checked).' },
  { name: 'scroll', description: 'Scroll (direction/position/to_ref + amount).' },
  { name: 'hover', description: 'Hover an element (ref).' },
  { name: 'focus', description: 'Focus an element (ref).' },
  { name: 'navigate', description: 'Navigate to a URL.' },
  { name: 'back', description: 'history.back()' },
  { name: 'reload', description: 'Reload the page.' },
  { name: 'wait', description: 'Wait (seconds | for_selector | for_text).' },
  { name: 'read', description: 'Read an element’s text (ref).' },
  { name: 'done', description: 'Terminate run as success (reason).' },
  { name: 'give_up', description: 'Terminate run as give-up (reason).' },
];

type ExecState =
  | { kind: 'idle' }
  | { kind: 'running' }
  | { kind: 'ok'; result: ActionResult; elapsedMs: number }
  | { kind: 'error'; error: string };

const REF_ACTIONS: ReadonlySet<ActionName> = new Set<ActionName>([
  'click', 'type', 'clear', 'select', 'set_checkbox',
  'hover', 'focus', 'read',
]);

export function ManualActionPanel() {
  const [name, setName] = useState<ActionName>('click');
  const [ref, setRef] = useState('');
  const [text, setText] = useState('');
  const [key, setKey] = useState('Enter');
  const [value, setValue] = useState('');
  const [checked, setChecked] = useState(true);
  const [scrollMode, setScrollMode] = useState<
    'direction' | 'position' | 'to_ref'
  >('direction');
  const [direction, setDirection] = useState<'up' | 'down'>('down');
  const [position, setPosition] = useState<'top' | 'bottom'>('bottom');
  const [amount, setAmount] = useState<string>('');
  const [scrollToRef, setScrollToRef] = useState('');
  const [url, setUrl] = useState('');
  const [seconds, setSeconds] = useState('1');
  const [waitMode, setWaitMode] = useState<'seconds' | 'for_selector' | 'for_text'>('seconds');
  const [forSelector, setForSelector] = useState('');
  const [forText, setForText] = useState('');
  const [reason, setReason] = useState('');
  const [state, setState] = useState<ExecState>({ kind: 'idle' });

  const needsRef = REF_ACTIONS.has(name);

  const buildArgs = (): Record<string, unknown> => {
    const a: Record<string, unknown> = {};
    if (needsRef) a.ref = ref.trim();
    switch (name) {
      case 'type':
        a.text = text;
        break;
      case 'press_key':
        a.key = key;
        break;
      case 'select':
        a.value = value;
        break;
      case 'set_checkbox':
        a.checked = checked;
        break;
      case 'scroll': {
        if (scrollMode === 'to_ref') {
          a.to_ref = scrollToRef.trim();
        } else if (scrollMode === 'position') {
          a.position = position;
        } else {
          a.direction = direction;
          const n = Number(amount);
          if (Number.isFinite(n) && n > 0) a.amount = n;
        }
        break;
      }
      case 'navigate':
        a.url = url;
        break;
      case 'wait': {
        if (waitMode === 'seconds') {
          const n = Number(seconds);
          a.seconds = Number.isFinite(n) ? n : 1;
        } else if (waitMode === 'for_selector') {
          a.for_selector = forSelector;
        } else {
          a.for_text = forText;
        }
        break;
      }
      case 'done':
      case 'give_up':
        a.reason = reason;
        break;
    }
    return a;
  };

  const onExecute = async () => {
    const action: Action = { name, args: buildArgs() };
    setState({ kind: 'running' });
    const t0 = performance.now();
    const r = await sendToServiceWorker<ActionResult>(MSG.EXECUTE_ACTION, action);
    const elapsedMs = Math.round(performance.now() - t0);
    if (r.ok) setState({ kind: 'ok', result: r.data, elapsedMs });
    else setState({ kind: 'error', error: r.error });
  };

  return (
    <section className="mt-6 space-y-3">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
        Manual action
      </h2>

      <div>
        <label className="label">Action</label>
        <select
          className="input"
          value={name}
          onChange={(e) => setName(e.target.value as ActionName)}
        >
          {ACTIONS.map((a) => (
            <option key={a.name} value={a.name}>
              {a.name}
            </option>
          ))}
        </select>
        <p className="mt-1 text-[11px] text-neutral-500">
          {ACTIONS.find((a) => a.name === name)?.description}
        </p>
      </div>

      {needsRef && (
        <div>
          <label className="label">Ref</label>
          <input
            className="input font-mono"
            placeholder="ref-12"
            value={ref}
            onChange={(e) => setRef(e.target.value)}
            spellCheck={false}
          />
        </div>
      )}

      {name === 'type' && (
        <div>
          <label className="label">Text</label>
          <input
            className="input"
            placeholder="hello world"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
      )}

      {name === 'press_key' && (
        <div>
          <label className="label">Key</label>
          <select
            className="input"
            value={key}
            onChange={(e) => setKey(e.target.value)}
          >
            {['Enter','Tab','Escape','ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Backspace','Delete'].map((k) => (
              <option key={k} value={k}>{k}</option>
            ))}
          </select>
        </div>
      )}

      {name === 'select' && (
        <div>
          <label className="label">Value</label>
          <input
            className="input"
            placeholder="option-value"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            spellCheck={false}
          />
        </div>
      )}

      {name === 'set_checkbox' && (
        <div className="flex items-center gap-2">
          <input
            id="checked"
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
          />
          <label htmlFor="checked" className="text-sm">checked</label>
        </div>
      )}

      {name === 'scroll' && (
        <div className="space-y-2">
          <div className="flex gap-2 text-xs">
            {(['direction', 'position', 'to_ref'] as const).map((m) => (
              <label key={m} className="inline-flex items-center gap-1">
                <input
                  type="radio"
                  checked={scrollMode === m}
                  onChange={() => setScrollMode(m)}
                />
                {m}
              </label>
            ))}
          </div>
          {scrollMode === 'direction' && (
            <div className="flex gap-2">
              <select className="input" value={direction} onChange={(e) => setDirection(e.target.value as 'up'|'down')}>
                <option value="down">down</option>
                <option value="up">up</option>
              </select>
              <input
                className="input"
                placeholder="amount (px, blank=viewport*0.8)"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
          )}
          {scrollMode === 'position' && (
            <select className="input" value={position} onChange={(e) => setPosition(e.target.value as 'top'|'bottom')}>
              <option value="bottom">bottom</option>
              <option value="top">top</option>
            </select>
          )}
          {scrollMode === 'to_ref' && (
            <input
              className="input font-mono"
              placeholder="ref-12"
              value={scrollToRef}
              onChange={(e) => setScrollToRef(e.target.value)}
              spellCheck={false}
            />
          )}
        </div>
      )}

      {name === 'navigate' && (
        <div>
          <label className="label">URL</label>
          <input
            className="input font-mono"
            type="url"
            placeholder="https://example.com"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            spellCheck={false}
          />
        </div>
      )}

      {name === 'wait' && (
        <div className="space-y-2">
          <div className="flex gap-2 text-xs">
            {(['seconds', 'for_selector', 'for_text'] as const).map((m) => (
              <label key={m} className="inline-flex items-center gap-1">
                <input
                  type="radio"
                  checked={waitMode === m}
                  onChange={() => setWaitMode(m)}
                />
                {m}
              </label>
            ))}
          </div>
          {waitMode === 'seconds' && (
            <input
              className="input"
              type="number"
              min="0"
              step="0.5"
              value={seconds}
              onChange={(e) => setSeconds(e.target.value)}
            />
          )}
          {waitMode === 'for_selector' && (
            <input
              className="input font-mono"
              placeholder=".checkout-button"
              value={forSelector}
              onChange={(e) => setForSelector(e.target.value)}
              spellCheck={false}
            />
          )}
          {waitMode === 'for_text' && (
            <input
              className="input"
              placeholder="Order placed"
              value={forText}
              onChange={(e) => setForText(e.target.value)}
            />
          )}
        </div>
      )}

      {(name === 'done' || name === 'give_up') && (
        <div>
          <label className="label">Reason</label>
          <input
            className="input"
            placeholder={name === 'done' ? 'Task complete because…' : 'Could not finish because…'}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
      )}

      <div>
        <button
          type="button"
          className="btn-primary"
          onClick={onExecute}
          disabled={state.kind === 'running'}
        >
          {state.kind === 'running' ? 'Executing…' : `Execute ${name}`}
        </button>
      </div>

      <ResultBlock state={state} />
    </section>
  );
}

function ResultBlock({ state }: { state: ExecState }) {
  if (state.kind === 'idle') return null;
  if (state.kind === 'running') {
    return <p className="text-xs text-neutral-500">Dispatching…</p>;
  }
  if (state.kind === 'error') {
    return (
      <div className="rounded-md border border-red-300 bg-red-50 p-3">
        <p className="text-sm font-medium text-red-900">Routing error</p>
        <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-white px-2 py-1.5 text-[11px] text-red-900 border border-red-200">
          {state.error}
        </pre>
      </div>
    );
  }
  const r = state.result;
  const cls = r.ok
    ? 'border-emerald-300 bg-emerald-50'
    : 'border-amber-300 bg-amber-50';
  const titleCls = r.ok ? 'text-emerald-900' : 'text-amber-900';
  return (
    <div className={`rounded-md border ${cls} p-3`}>
      <div className="flex items-center justify-between">
        <p className={`text-sm font-medium ${titleCls}`}>
          {r.ok ? 'Action ok ✓' : 'Action returned not-ok'}
        </p>
        <span className="pill bg-white/70 text-neutral-700">
          {state.elapsedMs} ms
        </span>
      </div>
      {r.error && (
        <p className="mt-1 text-xs text-amber-900">{r.error}</p>
      )}
      <p className="mt-1 text-[11px] text-neutral-700">
        mutated: {String(r.mutated)}
        {r.terminal && ` · terminal: ${r.terminal.kind} — ${r.terminal.reason || '(no reason)'}`}
      </p>
      {r.settle && (
        <p
          className={`mt-1 font-mono text-[11px] ${
            r.settle.settled ? 'text-emerald-900' : 'text-amber-900'
          }`}
        >
          settle: {r.settle.settled ? 'quiet' : 'timeout'} · {r.settle.durationMs}ms ·{' '}
          {r.settle.mutations} mutation(s) · {r.settle.networkRequests} request(s)
        </p>
      )}
      {r.data !== undefined && (
        <details className="mt-2">
          <summary className="cursor-pointer text-[11px] text-neutral-600">data</summary>
          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-white px-2 py-1.5 text-[11px] text-neutral-800 border border-neutral-200">
            {JSON.stringify(r.data, null, 2)}
          </pre>
        </details>
      )}
    </div>
  );
}
