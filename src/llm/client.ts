import type { LlmConfig } from '@/shared/types';

export type ChatContentPart =
  | { type: 'text'; text: string }
  | {
      type: 'image_url';
      image_url: { url: string; detail?: 'auto' | 'low' | 'high' };
    };

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ChatContentPart[];
}

export interface ChatCompletionRequest {
  messages: ChatMessage[];
  temperature?: number;
  max_tokens?: number;
  response_format?:
    | { type: 'json_object' }
    | { type: 'json_schema'; json_schema: { name: string; schema: unknown; strict?: boolean } };
}

export interface ChatCompletionResult {
  text: string;
  raw: unknown;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

export class LlmError extends Error {
  status?: number;
  bodyExcerpt?: string;

  constructor(message: string, opts: { status?: number; bodyExcerpt?: string } = {}) {
    super(message);
    this.name = 'LlmError';
    this.status = opts.status;
    this.bodyExcerpt = opts.bodyExcerpt;
  }
}

const DEFAULT_TIMEOUT_MS = 60_000;

export async function chatCompletion(
  config: LlmConfig,
  req: ChatCompletionRequest,
  opts: { timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<ChatCompletionResult> {
  const url = `${stripTrailingSlash(config.baseUrl)}/chat/completions`;
  const body: Record<string, unknown> = {
    model: config.model,
    messages: req.messages,
  };
  if (req.temperature !== undefined) body.temperature = req.temperature;
  if (req.max_tokens !== undefined) body.max_tokens = req.max_tokens;
  if (req.response_format !== undefined) body.response_format = req.response_format;

  const ctrl = new AbortController();
  const timer = setTimeout(
    () => ctrl.abort(new DOMException('timeout', 'TimeoutError')),
    opts.timeoutMs ?? DEFAULT_TIMEOUT_MS
  );
  if (opts.signal) {
    if (opts.signal.aborted) ctrl.abort(opts.signal.reason);
    else opts.signal.addEventListener('abort', () => ctrl.abort(opts.signal!.reason), { once: true });
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    const e = err as Error;
    if (e.name === 'AbortError' || e.name === 'TimeoutError') {
      throw new LlmError(`Request timed out after ${opts.timeoutMs ?? DEFAULT_TIMEOUT_MS}ms`);
    }
    throw new LlmError(`Network error: ${e.message}`);
  }
  clearTimeout(timer);

  const text = await res.text();
  if (!res.ok) {
    throw new LlmError(`HTTP ${res.status} ${res.statusText}`, {
      status: res.status,
      bodyExcerpt: text.slice(0, 600),
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new LlmError('Provider returned non-JSON response', { bodyExcerpt: text.slice(0, 600) });
  }

  const content = extractContent(parsed);
  if (content === null) {
    throw new LlmError('Provider response missing choices[0].message.content', {
      bodyExcerpt: text.slice(0, 600),
    });
  }
  const usage = extractUsage(parsed);
  return { text: content, raw: parsed, ...(usage ? { usage } : {}) };
}

function stripTrailingSlash(s: string): string {
  return s.replace(/\/+$/, '');
}

function extractContent(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const choices = (raw as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const msg = (choices[0] as { message?: unknown }).message;
  if (!msg || typeof msg !== 'object') return null;
  const content = (msg as { content?: unknown }).content;
  if (typeof content === 'string') return content;
  // Some providers return content as an array of parts.
  if (Array.isArray(content)) {
    const joined = content
      .map((p) => {
        if (typeof p === 'string') return p;
        if (p && typeof p === 'object' && typeof (p as { text?: unknown }).text === 'string') {
          return (p as { text: string }).text;
        }
        return '';
      })
      .join('');
    return joined || null;
  }
  return null;
}

function extractUsage(raw: unknown): ChatCompletionResult['usage'] | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const u = (raw as { usage?: unknown }).usage;
  if (!u || typeof u !== 'object') return undefined;
  const o = u as Record<string, unknown>;
  const out: NonNullable<ChatCompletionResult['usage']> = {};
  if (typeof o.prompt_tokens === 'number') out.prompt_tokens = o.prompt_tokens;
  if (typeof o.completion_tokens === 'number') out.completion_tokens = o.completion_tokens;
  if (typeof o.total_tokens === 'number') out.total_tokens = o.total_tokens;
  return Object.keys(out).length ? out : undefined;
}
