// Replay file helpers. Replay = saved action sequence that can be re-executed
// on a fresh page without invoking the LLM. Each step carries a locator
// (role + name + optional type/href/nth) strong enough to re-find the target
// element on a fresh content-script lifetime where ref IDs no longer match.

import type {
  AgentState,
  ElementLocator,
  ObservationItem,
  ReplayFile,
  ReplayStep,
  Step,
} from './types';

/** Compute a replayable locator for the element referenced by step.action.
 *  Returns undefined if the action isn't ref-based or the ref can't be
 *  found in the observation. */
export function buildLocator(
  items: ObservationItem[],
  ref: string
): ElementLocator | undefined {
  const target = items.find((it) => it.ref === ref);
  if (!target) return undefined;
  const matchingRoleName = items.filter(
    (it) => it.role === target.role && it.name === target.name
  );
  const idx = matchingRoleName.indexOf(target);
  const loc: ElementLocator = {
    role: target.role,
    name: target.name,
  };
  if (target.type) loc.type = target.type;
  if (target.href) loc.href = target.href;
  if (idx > 0) loc.nthMatch = idx;
  return loc;
}

/**
 * Resolve a locator against a fresh observation. Returns the matched item's
 * ref, or null if no plausible match exists.
 *
 * Strategy:
 *   1. Strict — same role, exact name, matching type/href.
 *   2. Relaxed — same role, fuzzy (case-insensitive substring) name match.
 *   3. nthMatch picks among remaining ties; defaults to 0.
 */
export function resolveLocator(
  items: ObservationItem[],
  loc: ElementLocator
): string | null {
  let cands = items.filter((it) => {
    if (it.role !== loc.role) return false;
    if (it.name !== loc.name) return false;
    if (loc.type !== undefined && it.type !== loc.type) return false;
    if (loc.href !== undefined && it.href !== loc.href) return false;
    return true;
  });
  if (cands.length === 0) {
    cands = items.filter((it) => {
      if (it.role !== loc.role) return false;
      const a = (it.name ?? '').toLowerCase().trim();
      const b = loc.name.toLowerCase().trim();
      if (!a || !b) return false;
      return a.includes(b) || b.includes(a);
    });
  }
  if (cands.length === 0) return null;
  const idx = loc.nthMatch ?? 0;
  const picked = cands[Math.min(idx, cands.length - 1)] ?? cands[0];
  return picked?.ref ?? null;
}

/** Build a portable replay file from a recorded AgentState. */
export function stateToReplayFile(state: AgentState): ReplayFile {
  const steps: ReplayStep[] = [];
  for (const s of state.trace) {
    if (!s.action) continue;
    // Skip pure terminal markers — they signal end-of-run, not an action
    // to replay against the page.
    if (s.action.name === 'done' || s.action.name === 'give_up') continue;
    const rs: ReplayStep = {
      n: s.n,
      action: s.action.name,
      args: stripRef(s.action.args),
    };
    if (s.locator) rs.locator = s.locator;
    if (s.observation?.url) rs.recordedUrl = s.observation.url;
    steps.push(rs);
  }
  return {
    version: 1,
    schema: 'human-browser-agent.replay',
    recordedAt: state.startedAt,
    source: {
      ...(state.persona.label || state.persona.profileId
        ? {
            persona: {
              ...(state.persona.label ? { label: state.persona.label } : {}),
              ...(state.persona.profileId
                ? { profileId: state.persona.profileId }
                : {}),
            },
          }
        : {}),
      ...(state.task ? { task: state.task } : {}),
    },
    steps,
  };
}

/** Drop `ref` from action args (rebuilt from locator at replay time). */
function stripRef(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (k === 'ref') continue;
    out[k] = v;
  }
  return out;
}

/** Validate a parsed replay-file JSON. Throws with a clear message on bad shape. */
export function validateReplayFile(input: unknown): ReplayFile {
  if (!input || typeof input !== 'object') {
    throw new Error('Replay file must be a JSON object.');
  }
  const r = input as Partial<ReplayFile>;
  if (r.schema !== 'human-browser-agent.replay') {
    throw new Error(
      `Replay file has wrong schema (expected "human-browser-agent.replay"), got "${
        r.schema ?? ''
      }".`
    );
  }
  if (r.version !== 1) {
    throw new Error(`Replay file version ${r.version} is unsupported.`);
  }
  if (!Array.isArray(r.steps)) {
    throw new Error('Replay file has no steps array.');
  }
  for (const [i, s] of r.steps.entries()) {
    if (!s || typeof s !== 'object') {
      throw new Error(`Step ${i} is not an object.`);
    }
    if (typeof s.action !== 'string') {
      throw new Error(`Step ${i} has no action name.`);
    }
    if (s.locator !== undefined) {
      if (!s.locator || typeof s.locator !== 'object') {
        throw new Error(`Step ${i} has malformed locator.`);
      }
      if (typeof s.locator.role !== 'string' || typeof s.locator.name !== 'string') {
        throw new Error(`Step ${i} locator missing role / name.`);
      }
    }
  }
  return input as ReplayFile;
}
