import { z } from 'zod';

export const ACTION_NAMES = [
  'click',
  'type',
  'clear',
  'press_key',
  'select',
  'set_checkbox',
  'scroll',
  'hover',
  'focus',
  'navigate',
  'back',
  'reload',
  'wait',
  'read',
  'done',
  'give_up',
] as const;

export const decisionSchema = z
  .object({
    thought: z.string().min(1).max(2000),
    action: z.enum(ACTION_NAMES),
    args: z.record(z.string(), z.unknown()).default({}),
    /** How hard the decision was FOR THE PERSONA, 1 (trivial) to 5 (very frustrating). */
    difficulty: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]).optional(),
    /** How confident the persona is that the action will work, 1 (guessing) to 5 (certain). */
    confidence: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]).optional(),
    /** Optional one-line cause-of-friction note from the persona's POV. */
    friction_note: z.string().max(300).optional(),
  })
  .strict();

export type Decision = z.infer<typeof decisionSchema>;

/**
 * Parse the LLM response text into a Decision.
 * Tolerates surrounding prose and fenced code blocks (some providers wrap JSON
 * in ```json … ``` even when asked for raw JSON).
 */
export function parseDecision(text: string): Decision {
  const raw = extractJsonObject(text);
  return decisionSchema.parse(raw);
}

function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  // 1. Direct parse.
  try {
    return JSON.parse(trimmed);
  } catch {
    /* fall through */
  }
  // 2. ```json … ``` fenced block.
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (fence?.[1]) {
    try {
      return JSON.parse(fence[1]);
    } catch {
      /* fall through */
    }
  }
  // 3. First {...} block.
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first !== -1 && last > first) {
    try {
      return JSON.parse(trimmed.slice(first, last + 1));
    } catch {
      /* fall through */
    }
  }
  throw new Error(`could not parse JSON from LLM response: ${trimmed.slice(0, 300)}`);
}
