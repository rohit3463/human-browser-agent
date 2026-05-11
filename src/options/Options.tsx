import { useEffect, useMemo, useState } from 'react';
import {
  PROVIDER_PRESETS,
  presetById,
} from '@/llm/presets';
import {
  clearLlmConfig,
  getLlmConfig,
  setLlmConfig,
} from '@/shared/storage';
import type { LlmConfig, ProviderId } from '@/shared/types';

type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved'; at: number }
  | { kind: 'error'; message: string };

export function Options() {
  const [provider, setProvider] = useState<ProviderId>('openrouter');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [status, setStatus] = useState<SaveState>({ kind: 'idle' });
  const [loaded, setLoaded] = useState(false);

  const preset = useMemo(() => presetById(provider), [provider]);

  useEffect(() => {
    getLlmConfig().then((c) => {
      if (c) {
        setProvider(c.provider);
        setBaseUrl(c.baseUrl);
        setApiKey(c.apiKey);
        setModel(c.model);
      } else {
        // Prefill from default preset
        const p = presetById('openrouter');
        setBaseUrl(p.baseUrl);
      }
      setLoaded(true);
    });
  }, []);

  const onPresetChange = (id: ProviderId) => {
    setProvider(id);
    const p = presetById(id);
    // Only autofill base URL if the user hasn't customised it for this preset.
    setBaseUrl((prev) =>
      prev === '' || prev === presetById(provider).baseUrl ? p.baseUrl : prev
    );
  };

  const canSave =
    baseUrl.trim().length > 0 &&
    apiKey.trim().length > 0 &&
    model.trim().length > 0 &&
    isLikelyUrl(baseUrl.trim());

  const onSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    setStatus({ kind: 'saving' });
    const cfg: LlmConfig = {
      provider,
      baseUrl: baseUrl.trim().replace(/\/$/, ''),
      apiKey: apiKey.trim(),
      model: model.trim(),
    };
    try {
      await setLlmConfig(cfg);
      setStatus({ kind: 'saved', at: Date.now() });
    } catch (err) {
      setStatus({
        kind: 'error',
        message: String((err as Error)?.message ?? err),
      });
    }
  };

  const onClear = async () => {
    await clearLlmConfig();
    setBaseUrl('');
    setApiKey('');
    setModel('');
    setStatus({ kind: 'idle' });
  };

  if (!loaded) {
    return <div className="p-8 text-sm text-neutral-500">Loading…</div>;
  }

  return (
    <div className="mx-auto max-w-2xl p-6">
      <header className="mb-6">
        <h1 className="text-xl font-semibold tracking-tight">
          Human Browser Agent — Options
        </h1>
        <p className="mt-1 text-sm text-neutral-600">
          Configure any OpenAI-compatible LLM endpoint. One config covers
          OpenAI, Anthropic (via OpenRouter or compat endpoint), Gemini, local
          Ollama, Groq, Together, and more.
        </p>
      </header>

      <form className="space-y-4" onSubmit={onSave}>
        <div>
          <label className="label" htmlFor="provider">
            Provider preset
          </label>
          <select
            id="provider"
            className="input"
            value={provider}
            onChange={(e) => onPresetChange(e.target.value as ProviderId)}
          >
            {PROVIDER_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-neutral-500">{preset.notes}</p>
        </div>

        <div>
          <label className="label" htmlFor="baseUrl">
            Base URL
          </label>
          <input
            id="baseUrl"
            className="input font-mono"
            type="url"
            placeholder="https://api.openai.com/v1"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            spellCheck={false}
            autoComplete="off"
          />
          <p className="mt-1 text-xs text-neutral-500">
            Must include the path prefix (usually <code>/v1</code>).
          </p>
        </div>

        <div>
          <label className="label" htmlFor="apiKey">
            API key
          </label>
          <div className="flex gap-2">
            <input
              id="apiKey"
              className="input font-mono"
              type={showKey ? 'text' : 'password'}
              placeholder={preset.keyHint || 'sk-...'}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              spellCheck={false}
              autoComplete="off"
            />
            <button
              type="button"
              className="btn-secondary whitespace-nowrap"
              onClick={() => setShowKey((s) => !s)}
            >
              {showKey ? 'Hide' : 'Show'}
            </button>
          </div>
          <p className="mt-1 text-xs text-neutral-500">
            Stored in <code>chrome.storage.local</code> on this device. Never
            leaves your machine except to the base URL you configured.
          </p>
        </div>

        <div>
          <label className="label" htmlFor="model">
            Model
          </label>
          <input
            id="model"
            className="input font-mono"
            placeholder={preset.modelHint}
            value={model}
            onChange={(e) => setModel(e.target.value)}
            spellCheck={false}
            autoComplete="off"
          />
        </div>

        <div className="flex items-center gap-2 pt-2">
          <button type="submit" className="btn-primary" disabled={!canSave}>
            Save
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={onClear}
          >
            Clear
          </button>
          <SaveStatus status={status} />
        </div>
      </form>
    </div>
  );
}

function SaveStatus({ status }: { status: SaveState }) {
  if (status.kind === 'saving')
    return <span className="text-xs text-neutral-500">Saving…</span>;
  if (status.kind === 'saved')
    return <span className="text-xs text-emerald-700">Saved ✓</span>;
  if (status.kind === 'error')
    return <span className="text-xs text-red-700">Error: {status.message}</span>;
  return null;
}

function isLikelyUrl(s: string): boolean {
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}
