import type { ProviderId } from '@/shared/types';

export interface ProviderPreset {
  id: ProviderId;
  label: string;
  baseUrl: string;
  modelHint: string;
  keyHint: string;
  notes: string;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    modelHint: 'gpt-4o-mini',
    keyHint: 'sk-...',
    notes: 'Native OpenAI Chat Completions endpoint.',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    modelHint: 'anthropic/claude-3.5-sonnet',
    keyHint: 'sk-or-...',
    notes:
      'Single key, dozens of models (Claude, Gemini, Llama, Mixtral, …). Use this if you want one config to cover every major model.',
  },
  {
    id: 'anthropic-compat',
    label: 'Anthropic (OpenAI-compat)',
    baseUrl: 'https://api.anthropic.com/v1',
    modelHint: 'claude-3-5-sonnet-latest',
    keyHint: 'sk-ant-...',
    notes:
      "Anthropic's OpenAI-compatibility endpoint. Not all parameters are supported — use OpenRouter if you hit issues.",
  },
  {
    id: 'gemini-compat',
    label: 'Google Gemini (OpenAI-compat)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    modelHint: 'gemini-2.0-flash',
    keyHint: 'AIza...',
    notes: "Google's OpenAI-compatibility endpoint for Gemini models.",
  },
  {
    id: 'groq',
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    modelHint: 'llama-3.3-70b-versatile',
    keyHint: 'gsk_...',
    notes: 'Fast inference, free tier available.',
  },
  {
    id: 'together',
    label: 'Together AI',
    baseUrl: 'https://api.together.xyz/v1',
    modelHint: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    keyHint: 'tgp_...',
    notes: 'Open-model hosting.',
  },
  {
    id: 'ollama',
    label: 'Ollama (local)',
    baseUrl: 'http://localhost:11434/v1',
    modelHint: 'llama3.2',
    keyHint: 'ollama',
    notes:
      'Local models via Ollama. Key can be any non-empty string. Make sure `ollama serve` is running.',
  },
  {
    id: 'custom',
    label: 'Custom (OpenAI-compatible)',
    baseUrl: '',
    modelHint: '',
    keyHint: '',
    notes:
      'Any OpenAI Chat Completions–compatible endpoint. Provide the full base URL including `/v1`.',
  },
];

export function presetById(id: ProviderId): ProviderPreset {
  const p = PROVIDER_PRESETS.find((p) => p.id === id);
  if (!p) throw new Error(`Unknown provider preset: ${id}`);
  return p;
}
