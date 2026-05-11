// Stable element handles. The LLM only ever sees `ref-N` strings — never CSS
// selectors — so it can't hallucinate something we can't resolve back to a
// real Element. Refs are content-script-lifetime scoped; reset on navigation.

const elToRef = new WeakMap<Element, string>();
const refToEl = new Map<string, WeakRef<Element>>();
let counter = 0;
let snapshotTaken = false;
const urlAtFirstSnapshot: { value: string | null } = { value: null };

export function markSnapshotTaken(): void {
  if (!snapshotTaken) {
    snapshotTaken = true;
    urlAtFirstSnapshot.value = location.href;
  }
}

export function isSnapshotTaken(): boolean {
  return snapshotTaken;
}

export function snapshotUrl(): string | null {
  return urlAtFirstSnapshot.value;
}

export function refFor(el: Element): string {
  const existing = elToRef.get(el);
  if (existing) return existing;
  counter += 1;
  const ref = `ref-${counter}`;
  elToRef.set(el, ref);
  refToEl.set(ref, new WeakRef(el));
  return ref;
}

export function resolveRef(ref: string): Element | null {
  const wr = refToEl.get(ref);
  if (!wr) return null;
  const el = wr.deref();
  if (!el || !el.isConnected) {
    refToEl.delete(ref);
    return null;
  }
  return el;
}

export function pruneRefs(): void {
  for (const [ref, wr] of refToEl) {
    const el = wr.deref();
    if (!el || !el.isConnected) refToEl.delete(ref);
  }
}

export function refStats(): { live: number; nextId: number } {
  return { live: refToEl.size, nextId: counter + 1 };
}
