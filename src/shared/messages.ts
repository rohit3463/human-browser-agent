export const MSG = {
  PING: 'PING',
  TEST_CONNECTION: 'TEST_CONNECTION',
  SNAPSHOT: 'SNAPSHOT',
  EXECUTE_ACTION: 'EXECUTE_ACTION',
  AGENT_START: 'AGENT_START',
  AGENT_PAUSE: 'AGENT_PAUSE',
  AGENT_RESUME: 'AGENT_RESUME',
  AGENT_STEP: 'AGENT_STEP',
  AGENT_ABORT: 'AGENT_ABORT',
  AGENT_EVENT: 'AGENT_EVENT',
  IMPROVEMENT_SUGGESTIONS: 'IMPROVEMENT_SUGGESTIONS',
  REPLAY_START: 'REPLAY_START',
  REPLAY_ABORT: 'REPLAY_ABORT',
} as const;

export type MsgType = (typeof MSG)[keyof typeof MSG];

export interface Envelope<T = unknown> {
  type: MsgType;
  payload?: T;
}

export type Result<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

export function sendToServiceWorker<T = unknown>(
  type: MsgType,
  payload?: unknown
): Promise<Result<T>> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(
        { type, payload } satisfies Envelope,
        (response: Result<T> | undefined) => {
          const err = chrome.runtime.lastError;
          if (err) {
            resolve({ ok: false, error: err.message ?? 'runtime.lastError' });
            return;
          }
          if (!response) {
            resolve({ ok: false, error: 'No response from service worker' });
            return;
          }
          resolve(response);
        }
      );
    } catch (e) {
      resolve({ ok: false, error: String((e as Error)?.message ?? e) });
    }
  });
}
