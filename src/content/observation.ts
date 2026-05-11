// PRODUCT PRINCIPLE — the agent must see what a real user sees, and NOTHING
// else. Every visibility decision below is in service of that. We filter:
//   • Zero-dimension or off-screen elements (display:none, visibility:hidden,
//     transform off-screen, etc.)
//   • Elements hidden from a11y trees (aria-hidden, inert) — invisible to
//     real users / assistive tech.
//   • Elements covered by an overlay / modal / sticky header — a user can't
//     click through paint, and neither should we.
// What survives the filter is, as closely as we can reasonably approximate,
// what a real user could perceive and act on at this instant.

import type {
  Observation,
  ObservationItem,
  PageMeta,
} from '@/shared/types';
import { refFor, pruneRefs, markSnapshotTaken } from './refs';

const MAX_ITEMS = 200;

const INTERACTIVE_TAGS = new Set([
  'A',
  'BUTTON',
  'INPUT',
  'SELECT',
  'TEXTAREA',
  'SUMMARY',
  'LABEL',
]);

const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'checkbox',
  'radio',
  'switch',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'tab',
  'option',
  'combobox',
  'textbox',
  'searchbox',
  'slider',
  'spinbutton',
  'listbox',
  'treeitem',
  'gridcell',
]);

export function buildObservation(): Observation {
  pruneRefs();
  const all = document.querySelectorAll<HTMLElement>('*');
  const candidates: { el: Element; bbox: DOMRect }[] = [];
  for (const el of all) {
    if (!isInteractive(el)) continue;
    const vis = visibility(el);
    if (!vis.visible) continue;
    candidates.push({ el, bbox: vis.bbox });
  }

  // Drop redundant <label> entries when the control they label (either a
  // wrapped child or the target of `for=`) is itself in the candidate list.
  // The control is the real action target; the label is noise that the LLM
  // tends to mis-click and then loop on. Same idea for wrappers whose only
  // interactive descendant is also captured: keep the inner element.
  filterRedundantWrappers(candidates);

  // Reading order: top-to-bottom, left-to-right (4 px row tolerance).
  candidates.sort((a, b) => {
    if (Math.abs(a.bbox.top - b.bbox.top) > 4) {
      return a.bbox.top - b.bbox.top;
    }
    return a.bbox.left - b.bbox.left;
  });

  const total = candidates.length;
  const kept = candidates.slice(0, MAX_ITEMS);
  const items: ObservationItem[] = kept.map(({ el, bbox }) => buildItem(el, bbox));

  const meta: PageMeta = {
    url: location.href,
    title: document.title,
    viewport: {
      w: window.innerWidth,
      h: window.innerHeight,
      scrollX: Math.round(window.scrollX),
      scrollY: Math.round(window.scrollY),
      scrollHeight: Math.round(document.documentElement.scrollHeight),
    },
    iframeCount: document.querySelectorAll('iframe').length,
    mainText: extractMainText(),
  };

  const observation: Observation = {
    takenAt: Date.now(),
    meta,
    items,
  };
  if (total > items.length) {
    observation.truncated = { totalCandidates: total, kept: items.length };
  }
  markSnapshotTaken();
  return observation;
}

function buildItem(el: Element, bbox: DOMRect): ObservationItem {
  const role = computeRole(el);
  const name = accessibleName(el);
  const value = currentValue(el);
  const type = controlType(el);
  const disabled = isDisabled(el);
  const href = linkHref(el);

  const item: ObservationItem = {
    ref: refFor(el),
    role,
    name,
    inViewport: bbox.top >= 0 && bbox.bottom <= window.innerHeight,
    bbox: [
      Math.round(bbox.left),
      Math.round(bbox.top),
      Math.round(bbox.width),
      Math.round(bbox.height),
    ],
  };
  if (value !== undefined) item.value = value;
  if (type !== undefined) item.type = type;
  if (disabled) item.disabled = true;
  if (href !== undefined) item.href = href;

  const expanded = el.getAttribute('aria-expanded');
  if (expanded === 'true' || expanded === 'false') {
    item.expanded = expanded === 'true';
  }
  const hasPopup = el.getAttribute('aria-haspopup');
  if (hasPopup && hasPopup !== 'false') item.hasPopup = hasPopup;
  const selected = el.getAttribute('aria-selected');
  if (selected === 'true') item.selected = true;
  const placeholder = el.getAttribute('placeholder');
  if (placeholder && placeholder.trim() && clean(placeholder) !== name) {
    item.placeholder = clean(placeholder);
  }

  return item;
}

function filterRedundantWrappers(
  candidates: { el: Element; bbox: DOMRect }[]
): void {
  const set = new Set(candidates.map((c) => c.el));
  const drop = new Set<Element>();

  // Index by id for label[for=] resolution.
  const byId = new Map<string, Element>();
  for (const c of candidates) {
    const id = (c.el as HTMLElement).id;
    if (id) byId.set(id, c.el);
  }

  for (const { el } of candidates) {
    // 1) <label> whose target control is already a candidate → drop the label.
    if (el.tagName === 'LABEL') {
      const forId = el.getAttribute('for');
      const target = forId
        ? byId.get(forId) ?? document.getElementById(forId)
        : el.querySelector('input,select,textarea,button');
      if (target && set.has(target)) {
        drop.add(el);
        continue;
      }
    }
    // 2) Pure wrapper: this is a non-semantic clickable (div/span/li/td) whose
    //    only candidate descendant is one specific child. The inner element
    //    is the actual click target — drop the wrapper.
    if (
      (el.tagName === 'DIV' ||
        el.tagName === 'SPAN' ||
        el.tagName === 'LI' ||
        el.tagName === 'TD') &&
      !el.hasAttribute('role') &&
      !el.hasAttribute('aria-haspopup')
    ) {
      let descendantCount = 0;
      for (const other of candidates) {
        if (other.el !== el && el.contains(other.el)) {
          descendantCount++;
          if (descendantCount > 1) break;
        }
      }
      if (descendantCount === 1) drop.add(el);
    }
  }

  if (drop.size === 0) return;
  for (let i = candidates.length - 1; i >= 0; i--) {
    if (drop.has(candidates[i]!.el)) candidates.splice(i, 1);
  }
}

function linkHref(el: Element): string | undefined {
  if (!(el instanceof HTMLAnchorElement)) return undefined;
  const raw = el.getAttribute('href');
  if (!raw || raw === '#') return undefined;
  // Use the resolved href so relative URLs become absolute; trim same-origin
  // URLs to just the path so the prompt stays compact and URL patterns pop.
  try {
    const u = new URL(el.href);
    if (u.origin === location.origin) {
      return u.pathname + u.search + u.hash;
    }
    return el.href;
  } catch {
    return el.href || raw;
  }
}

function isInteractive(el: Element): boolean {
  if (INTERACTIVE_TAGS.has(el.tagName)) {
    // <a> without href and <label> without controls aren't really actionable.
    if (el.tagName === 'A' && !(el as HTMLAnchorElement).hasAttribute('href')) {
      return el.hasAttribute('role') || hasNonNegativeTabindex(el);
    }
    return true;
  }
  const role = el.getAttribute('role');
  if (role && INTERACTIVE_ROLES.has(role)) return true;
  if (hasNonNegativeTabindex(el)) return true;
  if (el.hasAttribute('contenteditable')) return true;
  if (hasClickAffordance(el)) return true;
  return false;
}

// Tags commonly used by frameworks to render clickable widgets WITHOUT any
// ARIA role or tabindex — e.g. calendar day cells, autocomplete dropdown
// rows, custom buttons. Restricting to these tags keeps the per-element
// getComputedStyle cost bounded (we don't probe every <p> on a news page).
const CLICKABLE_PROXY_TAGS = new Set(['DIV', 'SPAN', 'LI', 'TD', 'IMG']);

function hasClickAffordance(el: Element): boolean {
  if (!CLICKABLE_PROXY_TAGS.has(el.tagName)) return false;
  if (el.hasAttribute('onclick')) return true;
  // cursor:pointer is the strongest cross-framework signal that a non-semantic
  // element is wired up to a click handler. Note: cursor inherits, so wrapper
  // ancestors will also test true; we mitigate with the size/label/text gate
  // below so we surface actionable leaves, not giant clickable cards.
  const cs = getComputedStyle(el);
  if (cs.cursor !== 'pointer') return false;
  if (
    el.hasAttribute('aria-label') ||
    el.hasAttribute('data-testid') ||
    el.hasAttribute('title')
  ) {
    return true;
  }
  const text = (el.textContent ?? '').trim();
  // Short text → likely a button/cell/menuitem label.
  // Long text → likely a wrapper paragraph that just happens to inherit
  // pointer cursor; skip to avoid flooding the observation with noise.
  return text.length > 0 && text.length <= 80;
}

function hasNonNegativeTabindex(el: Element): boolean {
  const ti = el.getAttribute('tabindex');
  if (ti === null) return false;
  const n = parseInt(ti, 10);
  return Number.isFinite(n) && n >= 0;
}

function visibility(el: Element): { visible: boolean; bbox: DOMRect } {
  const bbox = el.getBoundingClientRect();
  if (bbox.width <= 0 || bbox.height <= 0) return { visible: false, bbox };

  // aria-hidden / inert on the element or any ancestor → invisible to a real
  // user (and to keyboard / screen-reader navigation).
  if (isAttributeHidden(el)) return { visible: false, bbox };

  // Prefer the native API when present: it handles display, visibility,
  // content-visibility, opacity, and ancestor inheritance correctly.
  const elH = el as HTMLElement & {
    checkVisibility?: (opts?: {
      checkOpacity?: boolean;
      checkVisibilityCSS?: boolean;
      contentVisibilityAuto?: boolean;
    }) => boolean;
  };
  if (typeof elH.checkVisibility === 'function') {
    if (
      !elH.checkVisibility({
        checkOpacity: true,
        checkVisibilityCSS: true,
        contentVisibilityAuto: true,
      })
    ) {
      return { visible: false, bbox };
    }
  } else {
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') {
      return { visible: false, bbox };
    }
    if (parseFloat(cs.opacity || '1') === 0) return { visible: false, bbox };
  }

  // Geometric off-screen tests — catches transform-based hidden drawers
  // (e.g. mobile hamburger menus with transform: translateX(-100%) when
  // closed). bbox values from getBoundingClientRect already factor in
  // transforms, so we can use them directly.
  if (bbox.right <= 0 || bbox.left >= window.innerWidth) {
    return { visible: false, bbox };
  }
  const docHeight = Math.max(
    document.documentElement.scrollHeight,
    document.body?.scrollHeight ?? 0
  );
  const docTop = bbox.top + window.scrollY;
  const docBottom = bbox.bottom + window.scrollY;
  if (docBottom <= 0 || docTop >= docHeight) {
    return { visible: false, bbox };
  }

  // Coverage test: if the topmost painted element at the candidate's center
  // is neither this element nor any of its descendants, an overlay is on
  // top of it (modal, sticky header, full-screen banner). A real user
  // couldn't click through paint — neither should we expose it.
  if (isCoveredByOverlay(el, bbox)) {
    return { visible: false, bbox };
  }

  return { visible: true, bbox };
}

function isCoveredByOverlay(el: Element, bbox: DOMRect): boolean {
  // Only meaningful when the candidate's centre is inside the current
  // viewport — elementFromPoint can't address points outside it.
  const cx = bbox.left + bbox.width / 2;
  const cy = bbox.top + bbox.height / 2;
  if (
    cx < 0 ||
    cy < 0 ||
    cx > window.innerWidth ||
    cy > window.innerHeight
  ) {
    return false;
  }
  const top = document.elementFromPoint(cx, cy);
  if (!top) return false;
  // The candidate is visible if the topmost painted element at its centre is
  // the candidate itself OR a descendant of it (children that paint on top).
  if (top === el) return false;
  if (el.contains(top)) return false;
  // If the candidate is INSIDE the topmost element (a clickable ancestor),
  // a click still reaches the candidate via event bubbling — count as
  // visible. Pure overlap by an unrelated element fails both checks and
  // is filtered.
  if (top.contains(el)) return false;
  return true;
}

function isAttributeHidden(el: Element): boolean {
  let cur: Element | null = el;
  while (cur) {
    if (cur instanceof HTMLElement) {
      if (cur.inert) return true;
      const aria = cur.getAttribute('aria-hidden');
      if (aria === 'true') return true;
    }
    cur = cur.parentElement;
  }
  return false;
}

function computeRole(el: Element): string {
  const explicit = el.getAttribute('role');
  if (explicit) return explicit;
  const tag = el.tagName;
  switch (tag) {
    case 'A':
      return (el as HTMLAnchorElement).hasAttribute('href') ? 'link' : 'a';
    case 'BUTTON':
      return 'button';
    case 'SELECT':
      return 'combobox';
    case 'TEXTAREA':
      return 'textbox';
    case 'SUMMARY':
      return 'button';
    case 'LABEL':
      return 'label';
    case 'INPUT': {
      const t = (el as HTMLInputElement).type;
      if (t === 'checkbox') return 'checkbox';
      if (t === 'radio') return 'radio';
      if (t === 'button' || t === 'submit' || t === 'reset') return 'button';
      if (t === 'search') return 'searchbox';
      if (t === 'range') return 'slider';
      if (t === 'number') return 'spinbutton';
      if (t === 'file') return 'button';
      if (t === 'hidden') return 'hidden';
      return 'textbox';
    }
    default:
      return tag.toLowerCase();
  }
}

function accessibleName(el: Element): string {
  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel) return clean(ariaLabel);

  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const text = labelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .filter(Boolean)
      .join(' ');
    if (text) return clean(text);
  }

  if (el instanceof HTMLElement && el.id) {
    try {
      const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (lbl?.textContent) return clean(lbl.textContent);
    } catch {
      /* invalid selector — skip */
    }
  }

  const wrappingLabel = el.closest('label');
  if (wrappingLabel?.textContent) {
    const t = clean(wrappingLabel.textContent);
    if (t) return t;
  }

  const tc = el.textContent;
  if (tc && tc.trim().length) {
    const t = clean(tc);
    if (t) return t;
  }

  const placeholder = el.getAttribute('placeholder');
  if (placeholder) return clean(placeholder);

  const title = el.getAttribute('title');
  if (title) return clean(title);

  const alt = el.getAttribute('alt');
  if (alt) return clean(alt);

  return '';
}

function clean(s: string): string {
  return s.replace(/\s+/g, ' ').trim().slice(0, 140);
}

function currentValue(el: Element): string | undefined {
  if (el instanceof HTMLInputElement) {
    if (el.type === 'checkbox' || el.type === 'radio') {
      return el.checked ? 'true' : 'false';
    }
    if (el.type === 'password') return el.value ? '••••' : '';
    return el.value || undefined;
  }
  if (el instanceof HTMLTextAreaElement) return el.value || undefined;
  if (el instanceof HTMLSelectElement) return el.value || undefined;
  const ariaChecked = el.getAttribute('aria-checked');
  if (ariaChecked !== null) return ariaChecked;
  return undefined;
}

function controlType(el: Element): string | undefined {
  if (el instanceof HTMLInputElement) return el.type;
  if (el instanceof HTMLTextAreaElement) return 'textarea';
  if (el instanceof HTMLSelectElement) return 'select';
  return undefined;
}

function isDisabled(el: Element): boolean {
  if (el.hasAttribute('disabled')) return true;
  if (el.getAttribute('aria-disabled') === 'true') return true;
  return false;
}

function extractMainText(): string {
  const root =
    (document.querySelector('main, article, [role="main"]') as HTMLElement | null) ??
    document.body;
  if (!root) return '';
  const text = (root.innerText || root.textContent || '').trim();
  return clean(text).slice(0, 800);
}
