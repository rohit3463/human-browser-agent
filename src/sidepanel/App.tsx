import { useEffect, useState } from 'react';
import {
  getLlmConfig,
  onLlmConfigChanged,
} from '@/shared/storage';
import { presetById } from '@/llm/presets';
import type { LlmConfig } from '@/shared/types';
import { MSG, sendToServiceWorker } from '@/shared/messages';
import { SnapshotPanel } from './components/SnapshotPanel';
import { ManualActionPanel } from './components/ManualActionPanel';
import { AgentPanel } from './components/AgentPanel';
import { RunHistory } from './components/RunHistory';
import { ReplayPanel } from './components/ReplayPanel';

interface TestConnectionData {
  text: string;
  latencyMs: number;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
}

type TestState =
  | { kind: 'idle' }
  | { kind: 'running' }
  | { kind: 'ok'; data: TestConnectionData; at: number }
  | { kind: 'error'; error: string; at: number };

export function App() {
  const [config, setConfig] = useState<LlmConfig | null | undefined>(undefined);

  useEffect(() => {
    let mounted = true;
    getLlmConfig().then((c) => {
      if (mounted) setConfig(c);
    });
    const off = onLlmConfigChanged(setConfig);
    return () => {
      mounted = false;
      off();
    };
  }, []);

  const openOptions = () => chrome.runtime.openOptionsPage();

  return (
    <div className="flex h-full flex-col bg-neutral-50 text-neutral-900">
      <Header />
      <main className="flex-1 overflow-y-auto px-4 py-4 space-y-6">
        {config === undefined ? (
          <p className="text-sm text-neutral-500">Loading…</p>
        ) : config === null ? (
          <NotConfigured onOpenOptions={openOptions} />
        ) : (
          <>
            <Configured config={config} onOpenOptions={openOptions} />
            <AgentPanel />
            <ReplayPanel />
            <RunHistory />
            <details className="rounded-md border border-neutral-200 bg-white">
              <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-neutral-700">
                Debug · Snapshot + Manual action
              </summary>
              <div className="border-t border-neutral-200 px-3 py-3">
                <SnapshotPanel />
                <ManualActionPanel />
              </div>
            </details>
          </>
        )}
      </main>
      <Footer />
    </div>
  );
}

function Header() {
  return (
    <header className="border-b border-neutral-200 bg-white px-4 py-3">
      <h1 className="text-base font-semibold tracking-tight">
        Human Browser Agent
      </h1>
      <p className="text-xs text-neutral-500">
        Persona-driven, LLM-in-the-loop browser agent
      </p>
    </header>
  );
}

function Footer() {
  return (
    <footer className="border-t border-neutral-200 bg-white px-4 py-2 text-[11px] text-neutral-400">
      v0.1.0 · Phase 10
    </footer>
  );
}

function NotConfigured({ onOpenOptions }: { onOpenOptions: () => void }) {
  return (
    <div className="rounded-md border border-amber-300 bg-amber-50 p-3">
      <p className="text-sm font-medium text-amber-900">Not configured</p>
      <p className="mt-1 text-xs text-amber-800">
        Set an OpenAI-compatible base URL, API key, and model in Options
        before running anything.
      </p>
      <button
        type="button"
        className="btn-primary mt-3"
        onClick={onOpenOptions}
      >
        Open Options
      </button>
    </div>
  );
}

function Configured({
  config,
  onOpenOptions,
}: {
  config: LlmConfig;
  onOpenOptions: () => void;
}) {
  const preset = presetById(config.provider);
  const [test, setTest] = useState<TestState>({ kind: 'idle' });

  const runTest = async () => {
    setTest({ kind: 'running' });
    const r = await sendToServiceWorker<TestConnectionData>(MSG.TEST_CONNECTION);
    if (r.ok) setTest({ kind: 'ok', data: r.data, at: Date.now() });
    else setTest({ kind: 'error', error: r.error, at: Date.now() });
  };

  return (
    <details className="rounded-md border border-emerald-300 bg-emerald-50">
      <summary className="cursor-pointer px-3 py-2">
        <span className="text-sm font-medium text-emerald-900">
          Configured ✓
        </span>
        <span className="ml-2 pill bg-emerald-100 text-emerald-900">
          {preset.label}
        </span>
        <span className="ml-2 font-mono text-[11px] text-emerald-900">
          {config.model}
        </span>
      </summary>
      <div className="border-t border-emerald-200 px-3 py-3 space-y-2">
        <dl className="grid grid-cols-[6rem_1fr] gap-x-2 gap-y-0.5 text-xs">
          <dt className="text-emerald-800">Base URL</dt>
          <dd className="font-mono text-emerald-950 truncate">
            {config.baseUrl}
          </dd>
          <dt className="text-emerald-800">Key</dt>
          <dd className="font-mono text-emerald-950">{maskKey(config.apiKey)}</dd>
        </dl>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn-primary"
            onClick={runTest}
            disabled={test.kind === 'running'}
          >
            {test.kind === 'running' ? 'Testing…' : 'Test connection'}
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={onOpenOptions}
          >
            Change config
          </button>
          {test.kind === 'ok' && (
            <span className="pill bg-emerald-100 text-emerald-900">
              ok · {test.data.latencyMs} ms
            </span>
          )}
          {test.kind === 'error' && (
            <span className="pill bg-red-100 text-red-900">error</span>
          )}
        </div>
        {test.kind === 'ok' && (
          <p className="rounded bg-white px-2 py-1.5 text-xs text-neutral-800 border border-emerald-100 whitespace-pre-wrap">
            {test.data.text}
          </p>
        )}
        {test.kind === 'error' && (
          <pre className="rounded bg-white px-2 py-1.5 text-[11px] text-red-900 border border-red-200 max-h-32 overflow-auto whitespace-pre-wrap">
            {test.error}
          </pre>
        )}
      </div>
    </details>
  );
}

function maskKey(k: string): string {
  if (k.length <= 8) return '•'.repeat(k.length);
  return k.slice(0, 4) + '…' + k.slice(-4);
}
