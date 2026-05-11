import type {
  AgentState,
  Improvement,
  RunMetrics,
  Step,
} from '@/shared/types';

/**
 * 1–10 persona experience rating.
 *  • Base = taskEaseScore (0–100) / 10, rounded.
 *  • If the run did NOT terminate as 'done', cap at 5 (it's not "great" if
 *    the task wasn't completed, regardless of how smooth the steps felt).
 *  • Clamped to [1, 10].
 */
export function computeExperienceRating(
  state: AgentState,
  metrics: RunMetrics
): number {
  const base = Math.round(metrics.taskEaseScore / 10);
  const capped = state.status === 'done' ? base : Math.min(base, 5);
  return Math.max(1, Math.min(10, capped));
}

export function statusToOutcomeLabel(state: AgentState): {
  emoji: string;
  text: string;
  completed: boolean;
} {
  switch (state.status) {
    case 'done':
      return { emoji: '✅', text: 'Task completed', completed: true };
    case 'gave_up':
      return { emoji: '🛑', text: 'Persona gave up', completed: false };
    case 'guardrail_stopped':
      return {
        emoji: '⚠️',
        text: 'Stopped by guardrail',
        completed: false,
      };
    case 'aborted':
      return { emoji: '⏹️', text: 'Aborted', completed: false };
    case 'failed':
      return { emoji: '❌', text: 'Run failed', completed: false };
    case 'paused':
      return { emoji: '⏸', text: 'Paused', completed: false };
    case 'running':
      return { emoji: '▶︎', text: 'Running', completed: false };
    default:
      return { emoji: '•', text: state.status, completed: false };
  }
}

export function reportToMarkdown(args: {
  state: AgentState;
  metrics: RunMetrics;
  rating: number;
  improvements?: Improvement[];
}): string {
  const { state, metrics: m, rating, improvements } = args;
  const out: string[] = [];
  const outcome = statusToOutcomeLabel(state);
  const persona = state.persona;
  const date = new Date(state.startedAt).toISOString();

  out.push(`# Human Browser Agent — Run Report`);
  out.push('');
  out.push(`- **Persona:** ${persona.label ?? '(custom)'}`);
  out.push(`- **Task:** ${state.task.trim()}`);
  out.push(`- **Started:** ${date}`);
  out.push(`- **Duration:** ${fmtMs(m.totalWallTimeMs)}`);
  out.push(`- **Vision mode:** ${state.visionEnabled ? 'on' : 'off'}`);
  out.push('');
  out.push(`## Outcome`);
  out.push(`${outcome.emoji} **${outcome.text}**`);
  if (state.outcome?.reason) {
    out.push('');
    out.push(`> ${state.outcome.reason}`);
  }
  out.push('');
  out.push(
    `**Experience: ${rating}/10**  ·  **Task ease: ${m.taskEaseScore}/100**  ·  **Completed: ${
      outcome.completed ? 'yes' : 'no'
    }**`
  );
  out.push('');

  out.push(`## Metrics`);
  out.push('');
  out.push(`| Metric | Value |`);
  out.push(`|---|---|`);
  out.push(`| Steps taken | ${m.stepsTaken} (${m.stepsOk} ok, ${m.stepsErrored} errored) |`);
  out.push(`| Wall time | ${fmtMs(m.totalWallTimeMs)} |`);
  out.push(`| LLM time (cumulative) | ${fmtMs(m.totalLlmTimeMs)} |`);
  out.push(`| Settle time (cumulative) | ${fmtMs(m.totalSettleTimeMs)} |`);
  out.push(`| Unique URLs visited | ${m.uniqueUrlsVisited} |`);
  out.push(`| Revisits | ${m.revisits} |`);
  out.push(`| Backtracks | ${m.backtracks} |`);
  out.push(`| Avg viewport items / step | ${m.avgViewportItems.toFixed(1)} |`);
  out.push(
    `| Avg self-rated difficulty | ${
      m.avgDifficulty != null ? `${m.avgDifficulty.toFixed(2)}/5` : 'not rated'
    } |`
  );
  out.push(
    `| Avg self-rated confidence | ${
      m.avgConfidence != null ? `${m.avgConfidence.toFixed(2)}/5` : 'not rated'
    } |`
  );
  if (m.totalTokens != null) {
    out.push(
      `| Tokens (cumulative) | ${m.totalTokens.toLocaleString()} (prompt ${(
        m.totalPromptTokens ?? 0
      ).toLocaleString()}, completion ${(
        m.totalCompletionTokens ?? 0
      ).toLocaleString()}) |`
    );
  }
  if (m.stepsWithVision > 0) {
    out.push(`| Vision steps (image attached) | ${m.stepsWithVision} |`);
  }
  if (m.stepsPageChanged > 0)
    out.push(`| Page-change events | ${m.stepsPageChanged} |`);
  out.push('');

  out.push(`## Persona`);
  if (persona.label) out.push(`**${persona.label}**`);
  out.push('');
  out.push(`> ${persona.prompt.trim().replace(/\n/g, '\n> ')}`);
  if (persona.traits) {
    const t = persona.traits;
    const tags: string[] = [];
    if (t.ageBand) tags.push(`age=${t.ageBand}`);
    if (t.digitalLiteracy) tags.push(`digital_literacy=${t.digitalLiteracy}/5`);
    if (t.patience) tags.push(`patience=${t.patience}/5`);
    if (t.attentionToDetail) tags.push(`attention=${t.attentionToDetail}/5`);
    if (t.techTrust) tags.push(`tech_trust=${t.techTrust}/5`);
    if (t.accessibilityNeeds) tags.push(`a11y=${t.accessibilityNeeds}`);
    if (tags.length) {
      out.push('');
      out.push(`Traits: ${tags.join(', ')}`);
    }
  }
  out.push('');

  if (m.frictionNotes.length > 0) {
    out.push(`## Friction points (${m.frictionNotes.length})`);
    out.push('');
    for (const note of m.frictionNotes) out.push(`- ${note}`);
    out.push('');
  }

  if (improvements && improvements.length > 0) {
    out.push(`## Improvement suggestions`);
    out.push('');
    for (const imp of improvements) {
      out.push(
        `### \`${imp.priority.toUpperCase()}\` · ${imp.category}`
      );
      out.push(`**Observation:** ${imp.observation}`);
      out.push('');
      out.push(`**Suggestion:** ${imp.suggestion}`);
      out.push('');
    }
  }

  out.push(`## Action trace`);
  out.push('');
  for (const s of state.trace) {
    out.push(`### Step ${s.n}`);
    out.push('');
    out.push(stepLine(s));
    if (s.thought) {
      out.push('');
      out.push(`> ${truncate(s.thought, 280)}`);
    }
    if (s.metrics?.frictionNote) {
      out.push('');
      out.push(`⚠ friction: ${s.metrics.frictionNote}`);
    }
    if (s.observation?.screenshotDataUrl) {
      out.push('');
      out.push(
        `![Step ${s.n} viewport sent to LLM](${s.observation.screenshotDataUrl})`
      );
    }
    out.push('');
  }
  out.push('');

  return out.join('\n');
}

function stepLine(s: Step): string {
  const url = s.observation?.url ? ` @ ${shortenUrl(s.observation.url)}` : '';
  const action = s.action
    ? `\`${s.action.name}${
        typeof s.action.args.ref === 'string' ? ' ' + s.action.args.ref : ''
      }\``
    : '(no action)';
  let outcome: string;
  if (s.result?.terminal)
    outcome = `**${s.result.terminal.kind}**: ${s.result.terminal.reason ?? ''}`;
  else if (s.result?.ok) outcome = 'ok';
  else if (s.error) outcome = `err — ${truncate(s.error, 120)}`;
  else if (s.result?.ok === false)
    outcome = `not-ok — ${truncate(s.result.error ?? '', 120)}`;
  else outcome = '(no result)';

  const diff =
    s.metrics?.difficulty !== undefined ? ` · d${s.metrics.difficulty}/5` : '';
  const llm =
    typeof s.llmLatencyMs === 'number' ? ` · llm ${s.llmLatencyMs}ms` : '';
  const settle = s.result?.settle
    ? ` · settle ${s.result.settle.settled ? 'quiet' : 'timeout'} ${s.result.settle.durationMs}ms`
    : '';
  return `${action}${url} → ${outcome}${diff}${llm}${settle}`;
}

function shortenUrl(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname + u.search + u.hash;
  } catch {
    return url;
  }
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

function fmtMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return `${m}m ${s}s`;
}

export function reportToJson(args: {
  state: AgentState;
  metrics: RunMetrics;
  rating: number;
  improvements?: Improvement[];
}): string {
  const { state, metrics, rating, improvements } = args;
  const payload = {
    version: 1,
    schema: 'human-browser-agent.run-report',
    rating,
    completed: state.status === 'done',
    state,
    metrics,
    ...(improvements ? { improvements } : {}),
  };
  return JSON.stringify(payload, null, 2);
}

export function downloadBlob(
  content: string,
  mime: string,
  filename: string
): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function suggestedFilename(
  state: AgentState,
  ext: 'md' | 'json'
): string {
  const ts = new Date(state.startedAt)
    .toISOString()
    .replace(/[:.]/g, '-')
    .slice(0, 19);
  const slug = (state.persona.label ?? 'custom')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `hba-${ts}-${slug}.${ext}`;
}
