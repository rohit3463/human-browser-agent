import type { AgentState, LlmConfig, ReplayState, SavedRun } from './types';

const KEY_LLM_CONFIG = 'llmConfig';
const KEY_AGENT_STATE = 'agentState';
const KEY_RUN_HISTORY = 'runHistory';
const KEY_REPLAY_STATE = 'replayState';
const MAX_RUN_HISTORY = 20;

export async function getLlmConfig(): Promise<LlmConfig | null> {
  const out = await chrome.storage.local.get(KEY_LLM_CONFIG);
  const v = out[KEY_LLM_CONFIG];
  if (!v || typeof v !== 'object') return null;
  const c = v as Partial<LlmConfig>;
  if (!c.baseUrl || !c.apiKey || !c.model || !c.provider) return null;
  return c as LlmConfig;
}

export async function setLlmConfig(config: LlmConfig): Promise<void> {
  await chrome.storage.local.set({ [KEY_LLM_CONFIG]: config });
}

export async function clearLlmConfig(): Promise<void> {
  await chrome.storage.local.remove(KEY_LLM_CONFIG);
}

export function onLlmConfigChanged(
  cb: (config: LlmConfig | null) => void
): () => void {
  const handler = (
    changes: { [key: string]: chrome.storage.StorageChange },
    area: string
  ) => {
    if (area !== 'local' || !(KEY_LLM_CONFIG in changes)) return;
    const nv = changes[KEY_LLM_CONFIG]?.newValue;
    cb((nv ?? null) as LlmConfig | null);
  };
  chrome.storage.onChanged.addListener(handler);
  return () => chrome.storage.onChanged.removeListener(handler);
}

export async function getAgentState(): Promise<AgentState | null> {
  const out = await chrome.storage.session.get(KEY_AGENT_STATE);
  const v = out[KEY_AGENT_STATE];
  return (v ?? null) as AgentState | null;
}

export async function setAgentState(state: AgentState): Promise<void> {
  await chrome.storage.session.set({ [KEY_AGENT_STATE]: state });
}

export async function clearAgentState(): Promise<void> {
  await chrome.storage.session.remove(KEY_AGENT_STATE);
}

export async function getRunHistory(): Promise<SavedRun[]> {
  const out = await chrome.storage.local.get(KEY_RUN_HISTORY);
  const v = out[KEY_RUN_HISTORY];
  return Array.isArray(v) ? (v as SavedRun[]) : [];
}

export async function saveRunToHistory(run: SavedRun): Promise<void> {
  // Strip per-step screenshots before persisting — they'd blow chrome.storage
  // .local's default 10 MB quota fast (a 30-step vision run with 1280-px
  // JPEGs is ~5 MB per run). Live runs keep screenshots in session storage
  // for in-panel preview; history entries are text-only.
  const stripped: SavedRun = {
    ...run,
    state: stripScreenshots(run.state),
  };
  const cur = await getRunHistory();
  // Replace if id already exists (e.g. improvements were added after save).
  const idx = cur.findIndex((r) => r.id === stripped.id);
  if (idx >= 0) cur[idx] = stripped;
  else cur.unshift(stripped);
  await chrome.storage.local.set({
    [KEY_RUN_HISTORY]: cur.slice(0, MAX_RUN_HISTORY),
  });
}

function stripScreenshots(state: AgentState): AgentState {
  return {
    ...state,
    trace: state.trace.map((s) => {
      if (!s.observation?.screenshotDataUrl) return s;
      const obs = { ...s.observation };
      delete obs.screenshotDataUrl;
      return { ...s, observation: obs };
    }),
  };
}

export async function clearRunHistory(): Promise<void> {
  await chrome.storage.local.remove(KEY_RUN_HISTORY);
}

export function onRunHistoryChanged(
  cb: (history: SavedRun[]) => void
): () => void {
  const handler = (
    changes: { [key: string]: chrome.storage.StorageChange },
    area: string
  ) => {
    if (area !== 'local' || !(KEY_RUN_HISTORY in changes)) return;
    const nv = changes[KEY_RUN_HISTORY]?.newValue;
    cb(Array.isArray(nv) ? (nv as SavedRun[]) : []);
  };
  chrome.storage.onChanged.addListener(handler);
  return () => chrome.storage.onChanged.removeListener(handler);
}

/**
 * Merge-update a few mutable fields on the live agent state. Used while a
 * run is paused so the UI can edit persona / task / maxSteps without
 * clobbering the trace.
 */
export async function updateAgentMeta(patch: {
  persona?: AgentState['persona'];
  task?: AgentState['task'];
  maxSteps?: AgentState['maxSteps'];
}): Promise<boolean> {
  const cur = await getAgentState();
  if (!cur) return false;
  if (patch.persona !== undefined) cur.persona = patch.persona;
  if (patch.task !== undefined) cur.task = patch.task;
  if (patch.maxSteps !== undefined) cur.maxSteps = patch.maxSteps;
  cur.rev = (cur.rev ?? 0) + 1;
  await setAgentState(cur);
  return true;
}

export function onAgentStateChanged(
  cb: (state: AgentState | null) => void
): () => void {
  const handler = (
    changes: { [key: string]: chrome.storage.StorageChange },
    area: string
  ) => {
    if (area !== 'session' || !(KEY_AGENT_STATE in changes)) return;
    const nv = changes[KEY_AGENT_STATE]?.newValue;
    cb((nv ?? null) as AgentState | null);
  };
  chrome.storage.onChanged.addListener(handler);
  return () => chrome.storage.onChanged.removeListener(handler);
}

export async function getReplayState(): Promise<ReplayState | null> {
  const out = await chrome.storage.session.get(KEY_REPLAY_STATE);
  return (out[KEY_REPLAY_STATE] ?? null) as ReplayState | null;
}

export async function setReplayState(state: ReplayState): Promise<void> {
  await chrome.storage.session.set({ [KEY_REPLAY_STATE]: state });
}

export async function clearReplayState(): Promise<void> {
  await chrome.storage.session.remove(KEY_REPLAY_STATE);
}

export function onReplayStateChanged(
  cb: (state: ReplayState | null) => void
): () => void {
  const handler = (
    changes: { [key: string]: chrome.storage.StorageChange },
    area: string
  ) => {
    if (area !== 'session' || !(KEY_REPLAY_STATE in changes)) return;
    const nv = changes[KEY_REPLAY_STATE]?.newValue;
    cb((nv ?? null) as ReplayState | null);
  };
  chrome.storage.onChanged.addListener(handler);
  return () => chrome.storage.onChanged.removeListener(handler);
}
