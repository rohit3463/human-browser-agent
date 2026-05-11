export type ProviderId =
  | 'openai'
  | 'openrouter'
  | 'ollama'
  | 'anthropic-compat'
  | 'gemini-compat'
  | 'groq'
  | 'together'
  | 'custom';

export interface LlmConfig {
  provider: ProviderId;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface PersonaTraits {
  ageBand?: string;
  /** 1 = novice, 5 = power user. */
  digitalLiteracy: 1 | 2 | 3 | 4 | 5;
  /** 1 = gives up fast, 5 = persistent. */
  patience: 1 | 2 | 3 | 4 | 5;
  /** 1 = skims, 5 = reads every word. */
  attentionToDetail?: 1 | 2 | 3 | 4 | 5;
  /** 1 = wary of every click, 5 = clicks anything that looks like a button. */
  techTrust?: 1 | 2 | 3 | 4 | 5;
  accessibilityNeeds?: string;
}

/**
 * How a persona uses each tool. Keys are action names (a subset of the
 * action vocabulary — only the tools where behaviour meaningfully varies
 * by persona need habits defined). Values are short prose descriptions
 * the LLM reads to calibrate execution of that tool.
 */
export type PersonaToolHabits = Partial<Record<ActionName, string>>;

export interface Persona {
  /** Identifier of the predefined profile this came from, or 'custom'. */
  profileId?: string;
  /** Short label shown in UI. */
  label?: string;
  /** Long-form prose description sent to the LLM verbatim. */
  prompt: string;
  /** Structured trait scores. */
  traits?: PersonaTraits;
  /** Per-tool habit descriptions. */
  toolHabits?: PersonaToolHabits;
}

export interface ObservationItem {
  ref: string;
  role: string;
  name: string;
  value?: string;
  type?: string;
  disabled?: boolean;
  href?: string; // for anchor/link elements
  /** aria-expanded as a boolean — present only when the attribute is set.
   *  Tells the LLM whether a disclosure / combobox is currently open. */
  expanded?: boolean;
  /** aria-haspopup raw token: "menu" | "listbox" | "tree" | "grid" |
   *  "dialog" | "true". Tells the LLM clicking opens an overlay of that
   *  kind — the missing signal for date pickers, autocompletes, etc. */
  hasPopup?: string;
  /** aria-selected, surfaced for tabs / options / treeitems where the
   *  selected state changes interpretation. */
  selected?: boolean;
  /** Placeholder text on inputs/textareas, when distinct from `name`. */
  placeholder?: string;
  inViewport: boolean;
  bbox: [number, number, number, number]; // x, y, w, h in viewport coords
}

export interface PageMeta {
  url: string;
  title: string;
  viewport: {
    w: number;
    h: number;
    scrollX: number;
    scrollY: number;
    scrollHeight: number;
  };
  iframeCount: number;
  mainText: string;
}

export interface Observation {
  takenAt: number;
  meta: PageMeta;
  items: ObservationItem[];
  truncated?: { totalCandidates: number; kept: number };
}

export type ActionName =
  | 'click'
  | 'type'
  | 'clear'
  | 'press_key'
  | 'select'
  | 'set_checkbox'
  | 'scroll'
  | 'hover'
  | 'focus'
  | 'navigate'
  | 'back'
  | 'reload'
  | 'wait'
  | 'read'
  | 'done'
  | 'give_up';

export interface Action {
  name: ActionName;
  args: Record<string, unknown>;
}

export interface ActionResult {
  ok: boolean;
  error?: string;
  mutated: boolean;
  data?: unknown;
  terminal?: { kind: 'done' | 'give_up'; reason: string };
  settle?: SettleInfo;
}

export interface SettleInfo {
  settled: boolean;
  durationMs: number;
  mutations: number;
  networkRequests: number;
}

export type AgentStatus =
  | 'idle'
  | 'running'
  | 'paused'
  | 'done'
  | 'gave_up'
  | 'guardrail_stopped'
  | 'aborted'
  | 'failed';

export type AgentOutcomeKind =
  | 'done'
  | 'give_up'
  | 'guardrail'
  | 'aborted'
  | 'failed';

export interface AgentOutcome {
  kind: AgentOutcomeKind;
  reason: string;
}

export interface StepObservation {
  url: string;
  title: string;
  itemCount: number;
  truncated: boolean;
  iframeCount: number;
  scrollY: number;
  scrollHeight: number;
  /** When vision mode is on, the JPEG data URL of the viewport that was
   *  sent to the LLM this turn. Stripped from saved-history entries to
   *  keep storage quotas manageable. */
  screenshotDataUrl?: string;
}

export interface Step {
  n: number;
  startedAt: number;
  observation?: StepObservation;
  thought?: string;
  action?: Action;
  result?: ActionResult;
  llmLatencyMs?: number;
  error?: string;
  metrics?: StepMetrics;
  /** Tokens reported by the LLM provider for this step's call. Not every
   *  provider returns usage data — fields may be missing. */
  tokenUsage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  /** Recorded at action time so this step can be replayed on a fresh page
   *  where the original ref IDs are gone. Set only for ref-targeted actions. */
  locator?: ElementLocator;
}

/**
 * Best-effort identity of a target element, independent of any single
 * snapshot's ref IDs. Used by the replay engine to re-locate the element
 * on a fresh page load.
 */
export interface ElementLocator {
  role: string;
  name: string;
  type?: string;
  href?: string;
  /** If multiple items match {role, name}, picks the N-th (0-indexed) in
   *  reading order. Defaults to 0. */
  nthMatch?: number;
}

export interface ReplayStep {
  n: number;
  action: ActionName;
  args: Record<string, unknown>;
  locator?: ElementLocator;
  recordedUrl?: string;
}

export interface ReplayFile {
  version: 1;
  schema: 'human-browser-agent.replay';
  recordedAt: number;
  source?: {
    persona?: { label?: string; profileId?: string };
    task?: string;
  };
  steps: ReplayStep[];
}

export type ReplayStatus =
  | 'idle'
  | 'running'
  | 'completed'
  | 'failed'
  | 'aborted';

export interface ReplayState {
  status: ReplayStatus;
  startedAt: number;
  endedAt?: number;
  tabId?: number;
  total: number;
  cursor: number; // index of next step to run (or current if running)
  results: Array<{
    n: number;
    resolvedRef?: string;
    ok: boolean;
    error?: string;
    action?: ActionName;
  }>;
  failureReason?: string;
  rev: number;
}

/**
 * Per-step quality / UX metrics. Two flavours mixed in one shape:
 *
 * Computable (always present once the step finishes):
 *   • info load — what the persona had to process this turn
 *   • latencies — how long thinking / settling took
 *   • behaviour flags — revisit, backtrack, error
 *
 * Self-reported (only present when the LLM rates the step in its Decision):
 *   • difficulty 1–5  (1 trivial, 5 very frustrating)
 *   • confidence 1–5  (1 guessing, 5 certain)
 *   • frictionNote    free-form 1-line cause-of-friction note
 */
export interface StepMetrics {
  itemsInViewport: number;
  itemsAbove: number;
  itemsBelow: number;
  mainTextChars: number;
  llmLatencyMs?: number;
  settleMs?: number;
  isRevisit?: boolean;
  isBacktrack?: boolean;
  hadError?: boolean;
  errorKind?: 'page_changed' | 'stale_ref' | 'other';
  difficulty?: 1 | 2 | 3 | 4 | 5;
  confidence?: 1 | 2 | 3 | 4 | 5;
  frictionNote?: string;
}

export type ImprovementPriority = 'low' | 'medium' | 'high';

export interface Improvement {
  category: string;
  observation: string;
  suggestion: string;
  priority: ImprovementPriority;
}

export interface SavedRun {
  id: string;
  endedAt: number;
  status: AgentStatus;
  persona: Persona;
  task: string;
  tabUrl?: string;
  state: AgentState;
  metrics: RunMetrics;
  experienceRating: number;
  improvements?: Improvement[];
}

/**
 * Aggregated run-level metrics, computed from the trace. Consumed by the
 * report viewer and exports (Phase 8).
 */
export interface RunMetrics {
  stepsTaken: number;
  stepsOk: number;
  stepsErrored: number;
  stepsPageChanged: number;
  totalWallTimeMs: number;
  totalLlmTimeMs: number;
  totalSettleTimeMs: number;
  uniqueUrlsVisited: number;
  revisits: number;
  backtracks: number;
  avgViewportItems: number;
  avgDifficulty: number | null;
  avgConfidence: number | null;
  frictionNotes: string[];
  /** Cumulative tokens reported by the provider across all turns. Null
   *  when no step returned usage. */
  totalPromptTokens: number | null;
  totalCompletionTokens: number | null;
  totalTokens: number | null;
  stepsWithVision: number;
  /** 0 (impossible) … 100 (trivial). See computeRunMetrics for formula. */
  taskEaseScore: number;
}

export interface AgentState {
  status: AgentStatus;
  persona: Persona;
  task: string;
  startedAt: number;
  endedAt?: number;
  trace: Step[];
  outcome?: AgentOutcome;
  maxSteps: number;
  /** The tab the run is pinned to. */
  tabId?: number;
  /**
   * When true, the agent loop captures a downscaled JPEG of the active tab
   * each turn and sends it to the LLM alongside the text observation. Costs
   * extra tokens and requires a vision-capable model.
   */
  visionEnabled?: boolean;
  /** Bumped any time state is mutated — clients can detect liveness. */
  rev: number;
}
