import type { Action, ActionResult } from '@/shared/types';
import { resolveRef, isSnapshotTaken, snapshotUrl } from './refs';

export async function execute(action: Action): Promise<ActionResult> {
  try {
    switch (action.name) {
      case 'click':
        return await actClick(action.args);
      case 'type':
        return await actType(action.args);
      case 'clear':
        return actClear(action.args);
      case 'press_key':
        return actPressKey(action.args);
      case 'select':
        return actSelect(action.args);
      case 'set_checkbox':
        return actSetCheckbox(action.args);
      case 'scroll':
        return actScroll(action.args);
      case 'hover':
        return actHover(action.args);
      case 'focus':
        return actFocus(action.args);
      case 'navigate':
        return actNavigate(action.args);
      case 'back':
        return actBack();
      case 'reload':
        return actReload();
      case 'wait':
        return await actWait(action.args);
      case 'read':
        return actRead(action.args);
      case 'done':
        return actTerminal('done', action.args);
      case 'give_up':
        return actTerminal('give_up', action.args);
      default:
        return err(`unknown action: ${(action as Action).name}`);
    }
  } catch (e) {
    return err(String((e as Error)?.message ?? e));
  }
}

function ok(extras: Partial<ActionResult> = {}): ActionResult {
  return { ok: true, mutated: false, ...extras };
}
function err(message: string): ActionResult {
  return { ok: false, mutated: false, error: message };
}

function getRef(args: Record<string, unknown>, key = 'ref'): Element | string {
  const raw = args[key];
  if (typeof raw !== 'string' || !raw) {
    return `arg "${key}" must be a non-empty ref string`;
  }
  // Accept "ref-12" or bare "12" or "ref:12" — be lenient on formatting,
  // models occasionally drop the prefix.
  const m = raw.match(/^(?:ref[-:_ ]?)?(\d+)$/i);
  const ref = m ? `ref-${m[1]}` : raw;
  if (!isSnapshotTaken()) {
    return `PAGE_CHANGED: the page navigated to ${location.href} since your last snapshot. The refs you have are stale. Re-observe before acting — pick a ref from the next snapshot.`;
  }
  const el = resolveRef(ref);
  if (!el) {
    const snap = snapshotUrl();
    const here = location.href;
    if (snap && snap !== here) {
      return `PAGE_CHANGED: snapshot was taken on ${snap} but the page is now ${here}. The ref "${ref}" no longer exists. Re-observe.`;
    }
    return `STALE_REF: ref "${ref}" not in the current registry, or its element was removed from the DOM (the page may have re-rendered).`;
  }
  return el;
}

function getString(args: Record<string, unknown>, key: string): string | undefined {
  const v = args[key];
  return typeof v === 'string' ? v : undefined;
}

function getNumber(args: Record<string, unknown>, key: string): number | undefined {
  const v = args[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function getBool(args: Record<string, unknown>, key: string): boolean | undefined {
  const v = args[key];
  return typeof v === 'boolean' ? v : undefined;
}

// --- value setter that survives React's value tracker ----------------------

function setNativeValue(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string
): void {
  const proto =
    el instanceof HTMLInputElement
      ? HTMLInputElement.prototype
      : el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLSelectElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, value);
  else (el as { value: string }).value = value;
}

const NON_TYPABLE_INPUT_TYPES = new Set([
  'checkbox', 'radio', 'button', 'submit', 'reset', 'file',
]);

async function ensureVisible(el: Element): Promise<DOMRect> {
  let rect = el.getBoundingClientRect();
  const out = rect.top < 0 || rect.bottom > window.innerHeight ||
    rect.left < 0 || rect.right > window.innerWidth;
  if (out) {
    el.scrollIntoView({ block: 'center', inline: 'center' });
    await new Promise((r) => setTimeout(r, 50));
    rect = el.getBoundingClientRect();
  }
  return rect;
}

// --- actions ---------------------------------------------------------------

async function actClick(args: Record<string, unknown>): Promise<ActionResult> {
  const got = getRef(args);
  if (typeof got === 'string') return err(got);
  const el = got;
  const rect = await ensureVisible(el);
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const init: PointerEventInit = {
    bubbles: true,
    cancelable: true,
    view: window,
    clientX: cx,
    clientY: cy,
    button: 0,
    pointerType: 'mouse',
    isPrimary: true,
  };
  try {
    el.dispatchEvent(new PointerEvent('pointerover', init));
    el.dispatchEvent(new MouseEvent('mouseover', init));
    el.dispatchEvent(new PointerEvent('pointerdown', init));
    el.dispatchEvent(new MouseEvent('mousedown', init));
    if (el instanceof HTMLElement) el.focus();
    el.dispatchEvent(new PointerEvent('pointerup', init));
    el.dispatchEvent(new MouseEvent('mouseup', init));
    el.dispatchEvent(new MouseEvent('click', init));
  } catch {
    if (el instanceof HTMLElement) el.click();
    else return err('element is not clickable and dispatch failed');
  }
  return ok({ mutated: true });
}

async function actType(args: Record<string, unknown>): Promise<ActionResult> {
  const got = getRef(args);
  if (typeof got === 'string') return err(got);
  const el = got;
  const text = getString(args, 'text');
  if (text === undefined) return err('arg "text" must be a string');

  await ensureVisible(el);
  if (el instanceof HTMLElement) el.focus();

  if (el instanceof HTMLInputElement && NON_TYPABLE_INPUT_TYPES.has(el.type)) {
    return err(`input type "${el.type}" is not typable`);
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    for (const ch of text) {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }));
      setNativeValue(el, (el.value ?? '') + ch);
      el.dispatchEvent(
        new InputEvent('input', { data: ch, inputType: 'insertText', bubbles: true })
      );
      el.dispatchEvent(new KeyboardEvent('keyup', { key: ch, bubbles: true }));
    }
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return ok({ mutated: true });
  }
  if ((el as HTMLElement).isContentEditable) {
    const target = el as HTMLElement;
    for (const ch of text) {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }));
      target.dispatchEvent(
        new InputEvent('beforeinput', { data: ch, inputType: 'insertText', bubbles: true })
      );
      document.execCommand('insertText', false, ch);
      target.dispatchEvent(
        new InputEvent('input', { data: ch, inputType: 'insertText', bubbles: true })
      );
      target.dispatchEvent(new KeyboardEvent('keyup', { key: ch, bubbles: true }));
    }
    return ok({ mutated: true });
  }
  return err('element is not a typable input/textarea/contenteditable');
}

function actClear(args: Record<string, unknown>): ActionResult {
  const got = getRef(args);
  if (typeof got === 'string') return err(got);
  const el = got;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    if (el instanceof HTMLElement) el.focus();
    setNativeValue(el, '');
    el.dispatchEvent(new InputEvent('input', { inputType: 'deleteContentBackward', bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return ok({ mutated: true });
  }
  if ((el as HTMLElement).isContentEditable) {
    (el as HTMLElement).textContent = '';
    el.dispatchEvent(new InputEvent('input', { inputType: 'deleteContentBackward', bubbles: true }));
    return ok({ mutated: true });
  }
  return err('element is not clearable');
}

function actPressKey(args: Record<string, unknown>): ActionResult {
  const key = getString(args, 'key');
  if (!key) return err('arg "key" must be a string (e.g. "Enter", "Tab", "Escape", "ArrowDown")');

  const target = (document.activeElement && document.activeElement !== document.body
    ? document.activeElement
    : document.body) as Element;

  const init: KeyboardEventInit = {
    key,
    code: keyToCode(key),
    bubbles: true,
    cancelable: true,
  };
  const kd = new KeyboardEvent('keydown', init);
  const delivered = target.dispatchEvent(kd);
  // Some sites use keypress for Enter — include it but only for printable / Enter.
  if (key.length === 1 || key === 'Enter') {
    target.dispatchEvent(new KeyboardEvent('keypress', init));
  }
  target.dispatchEvent(new KeyboardEvent('keyup', init));

  // Enter inside a form input → also try form submission as a fallback if the
  // page didn't preventDefault on keydown.
  if (key === 'Enter' && delivered && target instanceof HTMLInputElement) {
    const form = target.form;
    if (form && !kd.defaultPrevented) {
      try {
        form.requestSubmit();
      } catch {
        /* requestSubmit unsupported / no submit button — ignore */
      }
    }
  }
  return ok({ mutated: true });
}

function keyToCode(key: string): string {
  if (key.length === 1) {
    const u = key.toUpperCase();
    if (/[A-Z]/.test(u)) return `Key${u}`;
    if (/[0-9]/.test(u)) return `Digit${u}`;
  }
  return key;
}

function actSelect(args: Record<string, unknown>): ActionResult {
  const got = getRef(args);
  if (typeof got === 'string') return err(got);
  const el = got;
  const value = getString(args, 'value');
  if (value === undefined) return err('arg "value" must be a string');
  if (!(el instanceof HTMLSelectElement)) return err('element is not a <select>');
  setNativeValue(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return ok({ mutated: true });
}

function actSetCheckbox(args: Record<string, unknown>): ActionResult {
  const got = getRef(args);
  if (typeof got === 'string') return err(got);
  const el = got;
  const checked = getBool(args, 'checked');
  if (checked === undefined) return err('arg "checked" must be true|false');
  if (!(el instanceof HTMLInputElement) || (el.type !== 'checkbox' && el.type !== 'radio')) {
    return err('element is not a checkbox/radio');
  }
  if (el.checked === checked) return ok({ mutated: false });
  // .click() is the cleanest way to flip checked + dispatch change in a way React notices.
  el.click();
  return ok({ mutated: el.checked === checked });
}

function actScroll(args: Record<string, unknown>): ActionResult {
  const toRef = getString(args, 'to_ref');
  if (toRef) {
    const el = resolveRef(toRef);
    if (!el) return err(`ref not found: ${toRef}`);
    el.scrollIntoView({ block: 'center', inline: 'center' });
    return ok({ mutated: true });
  }
  const position = getString(args, 'position');
  if (position === 'top') {
    window.scrollTo({ top: 0 });
    return ok({ mutated: true });
  }
  if (position === 'bottom') {
    window.scrollTo({ top: document.documentElement.scrollHeight });
    return ok({ mutated: true });
  }
  const direction = getString(args, 'direction');
  const amount = getNumber(args, 'amount') ?? Math.round(window.innerHeight * 0.8);
  if (direction === 'up') {
    window.scrollBy({ top: -amount });
    return ok({ mutated: true });
  }
  if (direction === 'down') {
    window.scrollBy({ top: amount });
    return ok({ mutated: true });
  }
  return err('scroll requires direction (up|down), position (top|bottom), or to_ref');
}

function actHover(args: Record<string, unknown>): ActionResult {
  const got = getRef(args);
  if (typeof got === 'string') return err(got);
  const el = got;
  const rect = el.getBoundingClientRect();
  const init: PointerEventInit = {
    bubbles: true,
    cancelable: true,
    view: window,
    clientX: rect.left + rect.width / 2,
    clientY: rect.top + rect.height / 2,
    pointerType: 'mouse',
    isPrimary: true,
  };
  el.dispatchEvent(new PointerEvent('pointerover', init));
  el.dispatchEvent(new MouseEvent('mouseover', init));
  el.dispatchEvent(new PointerEvent('pointerenter', init));
  el.dispatchEvent(new MouseEvent('mouseenter', init));
  return ok({ mutated: true });
}

function actFocus(args: Record<string, unknown>): ActionResult {
  const got = getRef(args);
  if (typeof got === 'string') return err(got);
  if (got instanceof HTMLElement) {
    got.focus();
    return ok({ mutated: true });
  }
  return err('element is not focusable (not an HTMLElement)');
}

function actNavigate(args: Record<string, unknown>): ActionResult {
  const url = getString(args, 'url');
  if (!url) return err('arg "url" must be a string');
  try {
    new URL(url, location.href); // validates
  } catch {
    return err(`invalid URL: ${url}`);
  }
  setTimeout(() => {
    location.assign(url);
  }, 0);
  return ok({ mutated: true, data: { navigating_to: url } });
}

function actBack(): ActionResult {
  setTimeout(() => history.back(), 0);
  return ok({ mutated: true });
}

function actReload(): ActionResult {
  setTimeout(() => location.reload(), 0);
  return ok({ mutated: true });
}

async function actWait(args: Record<string, unknown>): Promise<ActionResult> {
  const seconds = getNumber(args, 'seconds');
  if (seconds !== undefined) {
    const ms = Math.max(0, Math.min(seconds * 1000, 60_000));
    await new Promise((r) => setTimeout(r, ms));
    return ok({ data: { waited_ms: ms } });
  }
  const forSelector = getString(args, 'for_selector');
  const forText = getString(args, 'for_text');
  const timeoutMs = (getNumber(args, 'timeout_ms') ?? 5000);
  if (forSelector) {
    const found = await pollUntil(() => !!document.querySelector(forSelector), timeoutMs);
    return found ? ok({ data: { matched: forSelector } }) : err(`selector not found within ${timeoutMs}ms`);
  }
  if (forText) {
    const found = await pollUntil(
      () => (document.body?.innerText ?? '').includes(forText),
      timeoutMs
    );
    return found ? ok({ data: { matched_text: forText } }) : err(`text not found within ${timeoutMs}ms`);
  }
  return err('wait requires "seconds", "for_selector", or "for_text"');
}

async function pollUntil(pred: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    if (pred()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return pred();
}

function actRead(args: Record<string, unknown>): ActionResult {
  const got = getRef(args);
  if (typeof got === 'string') return err(got);
  const el = got;
  const text =
    (el as HTMLElement).innerText?.trim() ??
    el.textContent?.trim() ??
    '';
  return ok({ data: { text: text.slice(0, 2000) } });
}

function actTerminal(
  kind: 'done' | 'give_up',
  args: Record<string, unknown>
): ActionResult {
  const reason = getString(args, 'reason') ?? '';
  return { ok: true, mutated: false, terminal: { kind, reason } };
}
