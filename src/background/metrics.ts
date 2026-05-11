// Quality / UX metrics for a run.
//
// computeStepMetrics — called at the end of each step in the agent loop.
//   Produces a StepMetrics record from the observation, history, and the
//   LLM's self-rating (difficulty / confidence / friction_note from the
//   Decision payload).
//
// computeRunMetrics — called when generating reports / displaying summary.
//   Aggregates the per-step metrics into a RunMetrics record, including a
//   single composite taskEaseScore (0–100).

import type {
  AgentState,
  Observation,
  RunMetrics,
  Step,
  StepMetrics,
} from '@/shared/types';
import type { Decision } from '@/llm/schema';

const BACKTRACK_ACTIONS = new Set(['back']);

interface ComputeStepMetricsArgs {
  step: Step;
  observation: Observation;
  /** History up to but NOT including this step. */
  history: Step[];
  /** What the LLM returned this turn — for difficulty / confidence / friction. */
  decision: Decision;
  /** Settle info available on step.result if any. */
}

export function computeStepMetrics({
  step,
  observation,
  history,
  decision,
}: ComputeStepMetricsArgs): StepMetrics {
  const inViewport = observation.items.filter((it) => it.inViewport).length;
  const above = observation.items.filter(
    (it) => !it.inViewport && it.bbox[1] < 0
  ).length;
  const below = observation.items.filter(
    (it) => !it.inViewport && it.bbox[1] >= observation.meta.viewport.h
  ).length;
  const mainTextChars = observation.meta.mainText?.length ?? 0;

  const here = stripQuery(observation.meta.url);
  const isRevisit = history.some(
    (s) => s.observation && stripQuery(s.observation.url) === here
  );
  const isBacktrack = step.action
    ? BACKTRACK_ACTIONS.has(step.action.name)
    : false;

  const hadError = !!step.error || step.result?.ok === false;
  const errorKind = classifyError(step);

  const metrics: StepMetrics = {
    itemsInViewport: inViewport,
    itemsAbove: above,
    itemsBelow: below,
    mainTextChars,
  };
  if (typeof step.llmLatencyMs === 'number') {
    metrics.llmLatencyMs = step.llmLatencyMs;
  }
  if (typeof step.result?.settle?.durationMs === 'number') {
    metrics.settleMs = step.result.settle.durationMs;
  }
  if (isRevisit) metrics.isRevisit = true;
  if (isBacktrack) metrics.isBacktrack = true;
  if (hadError) metrics.hadError = true;
  if (errorKind) metrics.errorKind = errorKind;
  if (decision.difficulty !== undefined) {
    metrics.difficulty = decision.difficulty;
  }
  if (decision.confidence !== undefined) {
    metrics.confidence = decision.confidence;
  }
  if (decision.friction_note && decision.friction_note.trim()) {
    metrics.frictionNote = decision.friction_note.trim();
  }
  return metrics;
}

function stripQuery(url: string): string {
  const i = url.indexOf('?');
  const j = url.indexOf('#');
  let cut = url.length;
  if (i !== -1) cut = Math.min(cut, i);
  if (j !== -1) cut = Math.min(cut, j);
  return url.slice(0, cut);
}

function classifyError(step: Step): StepMetrics['errorKind'] {
  const msg = step.error ?? step.result?.error ?? '';
  if (!msg && step.result?.ok !== false) return undefined;
  if (/PAGE_CHANGED/i.test(msg)) return 'page_changed';
  if (/STALE_REF/i.test(msg)) return 'stale_ref';
  if (msg) return 'other';
  return undefined;
}

export function computeRunMetrics(state: AgentState): RunMetrics {
  const trace = state.trace;
  const stepsTaken = trace.length;
  const stepsOk = trace.filter(
    (s) => s.result?.ok && !s.result.terminal && !s.error
  ).length;
  const stepsErrored = trace.filter(
    (s) => s.error || s.result?.ok === false
  ).length;
  const stepsPageChanged = trace.filter(
    (s) => s.metrics?.errorKind === 'page_changed'
  ).length;

  const totalWallTimeMs =
    (state.endedAt ?? Date.now()) - state.startedAt;
  const totalLlmTimeMs = trace.reduce(
    (sum, s) => sum + (s.metrics?.llmLatencyMs ?? s.llmLatencyMs ?? 0),
    0
  );
  const totalSettleTimeMs = trace.reduce(
    (sum, s) => sum + (s.metrics?.settleMs ?? 0),
    0
  );

  const urls = new Set<string>();
  for (const s of trace) {
    if (s.observation?.url) urls.add(stripQuery(s.observation.url));
  }
  const uniqueUrlsVisited = urls.size;
  const revisits = trace.filter((s) => s.metrics?.isRevisit).length;
  const backtracks = trace.filter((s) => s.metrics?.isBacktrack).length;

  const viewportSamples = trace
    .map((s) => s.metrics?.itemsInViewport)
    .filter((n): n is number => typeof n === 'number');
  const avgViewportItems =
    viewportSamples.length > 0
      ? viewportSamples.reduce((a, b) => a + b, 0) / viewportSamples.length
      : 0;

  const difficultySamples: number[] = [];
  for (const s of trace) {
    if (typeof s.metrics?.difficulty === 'number') {
      difficultySamples.push(s.metrics.difficulty);
    }
  }
  const avgDifficulty =
    difficultySamples.length > 0
      ? difficultySamples.reduce((a, b) => a + b, 0) / difficultySamples.length
      : null;

  const confidenceSamples: number[] = [];
  for (const s of trace) {
    if (typeof s.metrics?.confidence === 'number') {
      confidenceSamples.push(s.metrics.confidence);
    }
  }
  const avgConfidence =
    confidenceSamples.length > 0
      ? confidenceSamples.reduce((a, b) => a + b, 0) / confidenceSamples.length
      : null;

  const frictionNotes = trace
    .map((s) => s.metrics?.frictionNote)
    .filter((n): n is string => typeof n === 'string' && n.trim().length > 0);

  let promptSum = 0;
  let completionSum = 0;
  let totalSum = 0;
  let promptCount = 0;
  let completionCount = 0;
  let totalCount = 0;
  for (const s of trace) {
    const u = s.tokenUsage;
    if (!u) continue;
    if (typeof u.prompt_tokens === 'number') {
      promptSum += u.prompt_tokens;
      promptCount += 1;
    }
    if (typeof u.completion_tokens === 'number') {
      completionSum += u.completion_tokens;
      completionCount += 1;
    }
    if (typeof u.total_tokens === 'number') {
      totalSum += u.total_tokens;
      totalCount += 1;
    }
  }
  const totalPromptTokens = promptCount > 0 ? promptSum : null;
  const totalCompletionTokens = completionCount > 0 ? completionSum : null;
  const totalTokens =
    totalCount > 0
      ? totalSum
      : promptCount > 0 || completionCount > 0
        ? promptSum + completionSum
        : null;

  const stepsWithVision = trace.filter(
    (s) => s.observation?.screenshotDataUrl
  ).length;

  return {
    stepsTaken,
    stepsOk,
    stepsErrored,
    stepsPageChanged,
    totalWallTimeMs,
    totalLlmTimeMs,
    totalSettleTimeMs,
    uniqueUrlsVisited,
    revisits,
    backtracks,
    avgViewportItems,
    avgDifficulty,
    avgConfidence,
    frictionNotes,
    totalPromptTokens,
    totalCompletionTokens,
    totalTokens,
    stepsWithVision,
    taskEaseScore: scoreTaskEase({
      stepsTaken,
      stepsErrored,
      avgDifficulty,
      revisits,
      backtracks,
    }),
  };
}

/**
 * Composite 0–100 task-ease score. Higher = easier task for this persona.
 *
 * Components (each subtracts from a base of 100):
 *   • Step count beyond 5 — modest penalty per extra step.
 *   • Error rate — strong penalty.
 *   • Self-rated difficulty — strong penalty (only counts if model rated).
 *   • Revisit rate — moderate penalty (indicates confusion / loops).
 *   • Backtracks — small penalty each.
 *
 * Clamped to [0, 100]. Conservative numbers: a 12-step run with no errors
 * and avg difficulty 2 lands around 70; a 25-step run with 5 errors and
 * avg difficulty 4 lands around 15.
 */
function scoreTaskEase(args: {
  stepsTaken: number;
  stepsErrored: number;
  avgDifficulty: number | null;
  revisits: number;
  backtracks: number;
}): number {
  let score = 100;
  // Step efficiency: free for the first 5 steps, then 2 points per extra.
  score -= Math.max(0, args.stepsTaken - 5) * 2;
  // Error rate (up to 40 points).
  if (args.stepsTaken > 0) {
    const errRate = args.stepsErrored / args.stepsTaken;
    score -= errRate * 40;
  }
  // Self-rated friction (up to 30 points) — only if reported.
  if (args.avgDifficulty !== null) {
    score -= ((args.avgDifficulty - 1) / 4) * 30;
  }
  // Revisits & backtracks.
  if (args.stepsTaken > 0) {
    const revisitRate = args.revisits / args.stepsTaken;
    score -= revisitRate * 20;
  }
  score -= args.backtracks * 3;
  return Math.max(0, Math.min(100, Math.round(score)));
}
