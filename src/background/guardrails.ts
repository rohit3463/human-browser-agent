import type { AgentOutcome, AgentState, Action, Step } from '@/shared/types';

const REPEAT_THRESHOLD = 3;
const ERROR_WINDOW = 6;
const ERROR_THRESHOLD = 4;

export function preflight(state: AgentState): AgentOutcome | null {
  if (state.trace.length >= state.maxSteps) {
    return {
      kind: 'guardrail',
      reason: `Hit max step limit (${state.maxSteps}). The agent ran without converging.`,
    };
  }
  const recent = state.trace.slice(-REPEAT_THRESHOLD);
  if (recent.length === REPEAT_THRESHOLD) {
    const sig = recent.map(stepSignature);
    if (sig.every((s) => s && s === sig[0])) {
      return {
        kind: 'guardrail',
        reason: `Repeated action "${sig[0]}" ${REPEAT_THRESHOLD} times in a row — the agent appears to be stuck.`,
      };
    }
  }
  // Scroll-without-progress: if the last N steps were all scrolls and the
  // viewport visited only a small set of distinct scrollY positions, the agent
  // is pacing back and forth without exploring new content.
  const SCROLL_WINDOW = 5;
  const scrolls = state.trace.slice(-SCROLL_WINDOW);
  if (
    scrolls.length === SCROLL_WINDOW &&
    scrolls.every((s) => s.action?.name === 'scroll')
  ) {
    const positions = new Set(
      scrolls
        .map((s) => s.observation?.scrollY)
        .filter((y): y is number => typeof y === 'number')
    );
    if (positions.size <= 2) {
      return {
        kind: 'guardrail',
        reason: `Last ${SCROLL_WINDOW} steps were all scrolls covering only ${positions.size} distinct scroll position(s) — the agent is pacing back and forth without discovering new content. Change tactic (pagination, navigate, give_up).`,
      };
    }
  }

  // Error-rate guardrail: too many real failures in the recent window.
  // We do NOT count PAGE_CHANGED / STALE_REF responses or synthesized
  // navigation-loss results — those are informational and the next step's
  // snapshot already corrects the agent's view.
  const window = state.trace.slice(-ERROR_WINDOW);
  if (window.length >= ERROR_WINDOW) {
    const failures = window.filter((s) => {
      if (s.error) return !/^PAGE_CHANGED|^STALE_REF/.test(s.error);
      if (s.result?.ok === false) {
        const e = s.result.error ?? '';
        return !/^PAGE_CHANGED|^STALE_REF/.test(e);
      }
      return false;
    }).length;
    if (failures >= ERROR_THRESHOLD) {
      return {
        kind: 'guardrail',
        reason: `${failures} of the last ${ERROR_WINDOW} steps had real failures — the agent appears stuck.`,
      };
    }
  }
  return null;
}

function stepSignature(s: Step): string | undefined {
  const base = actionSignature(s.action);
  if (!base) return undefined;
  // Refs are page-scoped — same ref ID means different things on different
  // pages. Including the URL (without query/fragment) keeps "click ref-29 on
  // page A" and "click ref-29 on page B" from collapsing to the same signature.
  const rawUrl = s.observation?.url ?? '';
  const urlKey = rawUrl.split('?')[0]?.split('#')[0] ?? '';
  // For scroll specifically, include the post-snapshot scrollY in the key.
  // Successive scrolls that actually move the viewport produce different
  // signatures — only stalled scrolls (e.g. at page top/bottom) collapse to
  // the same signature and trip the repeat detector.
  if (s.action?.name === 'scroll') {
    const sy = s.observation?.scrollY ?? -1;
    return `${base}@${urlKey}#sy=${sy}`;
  }
  return urlKey ? `${base}@${urlKey}` : base;
}

function actionSignature(action: Action | undefined): string | undefined {
  if (!action) return undefined;
  const a = action.args;
  switch (action.name) {
    case 'scroll': {
      // Different scroll variants are different actions — don't lump them.
      const parts: string[] = ['scroll'];
      if (typeof a.direction === 'string') parts.push(`dir=${a.direction}`);
      if (typeof a.position === 'string') parts.push(`pos=${a.position}`);
      if (typeof a.to_ref === 'string') parts.push(`to=${a.to_ref}`);
      if (typeof a.amount === 'number') parts.push(`amt=${a.amount}`);
      return parts.join(':');
    }
    case 'wait': {
      const parts: string[] = ['wait'];
      if (typeof a.seconds === 'number') parts.push(`s=${a.seconds}`);
      if (typeof a.for_selector === 'string') parts.push(`sel=${a.for_selector}`);
      if (typeof a.for_text === 'string') parts.push(`txt=${a.for_text}`);
      return parts.join(':');
    }
    case 'navigate': {
      const url = typeof a.url === 'string' ? a.url : '';
      return `navigate:${url}`;
    }
    case 'press_key': {
      const key = typeof a.key === 'string' ? a.key : '';
      return `press_key:${key}`;
    }
    default: {
      const ref = typeof a.ref === 'string' ? a.ref : '';
      return `${action.name}:${ref}`;
    }
  }
}
