import { z } from 'zod';
import type {
  AgentState,
  Improvement,
  LlmConfig,
  RunMetrics,
} from '@/shared/types';
import { chatCompletion } from './client';
import { ACTION_NAMES } from './schema';

export const improvementsSchema = z.object({
  improvements: z
    .array(
      z.object({
        category: z.string().max(40),
        observation: z.string().max(400),
        suggestion: z.string().max(400),
        priority: z.enum(['low', 'medium', 'high']),
      })
    )
    .max(10),
});

const SYSTEM = `You are a senior UX researcher reviewing the recorded transcript of a persona-driven web task. Your goal is to identify SPECIFIC, ACTIONABLE UX improvements to the WEBSITE that would help users like the simulated persona complete this task more easily.

Rules:
  • Output STRICT JSON ONLY in this shape:
      {"improvements": [{"category": "...", "observation": "...", "suggestion": "...", "priority": "low"|"medium"|"high"}, ...]}
  • 3–8 improvements. Skip if there is genuinely nothing to recommend (return an empty array).
  • Each item must be ACTIONABLE — name the change a designer/PM could implement, not generic advice.
  • Tie observations to specific friction points from the trace and the persona's traits. Vague "improve UX" suggestions are useless.
  • Cite the persona's traits and accessibility needs when relevant (e.g. "this persona has digital_literacy=2 — icon-only controls without text labels are invisible to them").
  • Priorities: HIGH = blocks the task / accessibility violation. MEDIUM = significant friction. LOW = polish.
  • Categories should be short — "Navigation", "Labels", "Feedback", "Accessibility", "Forms", "Visual hierarchy", "Pagination", "Search", "Performance", etc.
`;

export async function getImprovementSuggestions(
  cfg: LlmConfig,
  state: AgentState,
  metrics: RunMetrics,
  opts: { signal?: AbortSignal } = {}
): Promise<Improvement[]> {
  const userMessage = buildUserMessage(state, metrics);
  const req = {
    messages: [
      { role: 'system' as const, content: SYSTEM },
      { role: 'user' as const, content: userMessage },
    ],
    temperature: 0.4,
    max_tokens: 1500,
    response_format: { type: 'json_object' as const },
  };
  let result;
  try {
    result = await chatCompletion(cfg, req, {
      ...(opts.signal ? { signal: opts.signal } : {}),
      timeoutMs: 90_000,
    });
  } catch (e) {
    // Retry without response_format for providers that reject it.
    const { response_format: _, ...withoutFormat } = req;
    result = await chatCompletion(cfg, withoutFormat, {
      ...(opts.signal ? { signal: opts.signal } : {}),
      timeoutMs: 90_000,
    });
  }
  const raw = extractJson(result.text);
  const parsed = improvementsSchema.parse(raw);
  return parsed.improvements;
}

function extractJson(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    /* fall through */
  }
  const fence = trimmed.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/);
  if (fence?.[1]) {
    try {
      return JSON.parse(fence[1]);
    } catch {
      /* fall through */
    }
  }
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first !== -1 && last > first) {
    try {
      return JSON.parse(trimmed.slice(first, last + 1));
    } catch {
      /* fall through */
    }
  }
  throw new Error(`improvements LLM returned unparseable JSON: ${trimmed.slice(0, 300)}`);
}

function buildUserMessage(state: AgentState, m: RunMetrics): string {
  const lines: string[] = [];
  lines.push('=== PERSONA ===');
  if (state.persona.label) lines.push(`Identity: ${state.persona.label}`);
  lines.push(state.persona.prompt.trim());
  if (state.persona.traits) {
    const t = state.persona.traits;
    const tags: string[] = [];
    if (t.ageBand) tags.push(`age=${t.ageBand}`);
    if (t.digitalLiteracy) tags.push(`digital_literacy=${t.digitalLiteracy}/5`);
    if (t.patience) tags.push(`patience=${t.patience}/5`);
    if (t.attentionToDetail) tags.push(`attention=${t.attentionToDetail}/5`);
    if (t.techTrust) tags.push(`tech_trust=${t.techTrust}/5`);
    if (t.accessibilityNeeds) tags.push(`a11y=${t.accessibilityNeeds}`);
    if (tags.length) lines.push(`Traits: ${tags.join(', ')}`);
  }
  lines.push('');
  lines.push('=== TASK ===');
  lines.push(state.task);
  lines.push('');
  lines.push('=== OUTCOME ===');
  lines.push(`Status: ${state.status}`);
  lines.push(`Reason: ${state.outcome?.reason ?? '(no reason recorded)'}`);
  lines.push('');
  lines.push('=== METRICS ===');
  lines.push(
    `Steps taken: ${m.stepsTaken} (${m.stepsOk} ok, ${m.stepsErrored} errored)`
  );
  lines.push(
    `Task ease: ${m.taskEaseScore}/100  ·  unique URLs: ${m.uniqueUrlsVisited}  ·  revisits: ${m.revisits}  ·  backtracks: ${m.backtracks}`
  );
  if (m.avgDifficulty != null) {
    lines.push(`Average self-rated difficulty: ${m.avgDifficulty.toFixed(2)}/5`);
  }
  if (m.avgConfidence != null) {
    lines.push(`Average self-rated confidence: ${m.avgConfidence.toFixed(2)}/5`);
  }
  if (m.frictionNotes.length) {
    lines.push('');
    lines.push('=== FRICTION POINTS RECORDED BY THE PERSONA ===');
    for (const note of m.frictionNotes) lines.push(`- ${note}`);
  }
  lines.push('');
  lines.push('=== TRACE SUMMARY (steps in order) ===');
  for (const s of state.trace) {
    const url = s.observation?.url ?? '';
    const action = s.action
      ? `${s.action.name}${s.action.args.ref ? ` ${s.action.args.ref}` : ''}`
      : '(no action)';
    const result = s.result?.terminal
      ? `terminal=${s.result.terminal.kind} (${s.result.terminal.reason ?? ''})`
      : s.result?.ok
        ? 'ok'
        : s.error
          ? `err: ${truncate(s.error, 120)}`
          : '?';
    const diff =
      s.metrics?.difficulty !== undefined
        ? ` d${s.metrics.difficulty}/5`
        : '';
    lines.push(
      `  ${s.n}. [${truncate(url, 80)}] ${action} → ${result}${diff}` +
        (s.metrics?.frictionNote ? `  ⚠ ${s.metrics.frictionNote}` : '')
    );
  }
  lines.push('');
  lines.push(
    `Available agent tools (for context only — do NOT propose tool changes, only WEBSITE UX changes): ${ACTION_NAMES.join(', ')}`
  );
  lines.push('');
  lines.push(
    'Output up to 8 SPECIFIC, ACTIONABLE UX improvements for the WEBSITE that would help users with this persona\'s traits. Strict JSON only.'
  );
  return lines.join('\n');
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}
