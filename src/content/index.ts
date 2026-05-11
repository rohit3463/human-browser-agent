import { MSG, type Envelope, type Result } from '@/shared/messages';
import type { Action, ActionResult, Observation } from '@/shared/types';
import { buildObservation } from './observation';
import { execute } from './executor';
import { waitForSettle } from './settle';

const SKIP_SETTLE: ReadonlySet<Action['name']> = new Set<Action['name']>([
  'read',
  'wait',
  'done',
  'give_up',
  'navigate',
  'back',
  'reload',
]);

async function executeWithSettle(action: Action): Promise<ActionResult> {
  const result = await execute(action);
  if (!result.ok) return result;
  if (!result.mutated) return result;
  if (SKIP_SETTLE.has(action.name)) return result;
  const settle = await waitForSettle();
  return { ...result, settle };
}

// Guard against double-init when the content script is also programmatically
// injected by the service worker as a fallback for older tabs.
const FLAG = '__hba_content_loaded__';
const w = window as unknown as Record<string, unknown>;

if (w[FLAG]) {
  console.debug('[hba] content already loaded, skipping init');
} else {
  w[FLAG] = true;

  chrome.runtime.onMessage.addListener(
    (msg: Envelope, _sender, sendResponse: (r: Result<unknown>) => void) => {
      (async () => {
        switch (msg.type) {
          case MSG.PING:
            sendResponse({ ok: true, data: { pong: true, at: Date.now() } });
            return;
          case MSG.SNAPSHOT: {
            const obs: Observation = buildObservation();
            sendResponse({ ok: true, data: obs });
            return;
          }
          case MSG.EXECUTE_ACTION: {
            const action = msg.payload as Action | undefined;
            if (!action || typeof action !== 'object' || !action.name) {
              sendResponse({
                ok: false,
                error: '[content] EXECUTE_ACTION payload must be {name, args}',
              });
              return;
            }
            const result: ActionResult = await executeWithSettle(action);
            sendResponse({ ok: true, data: result });
            return;
          }
          default:
            sendResponse({
              ok: false,
              error: `[content] unsupported message in current phase: ${msg.type}`,
            });
        }
      })().catch((err) => {
        sendResponse({
          ok: false,
          error: String((err as Error)?.message ?? err),
        });
      });
      return true;
    }
  );

  console.debug('[hba] content script ready on', location.href);
}
