import type { SettleInfo } from '@/shared/types';

// State synced from the MAIN-world network tracker via postMessage.
let netState: { inFlight: number; total: number } = { inFlight: 0, total: 0 };
let listenerInstalled = false;

function installListener(): void {
  if (listenerInstalled) return;
  listenerInstalled = true;
  window.addEventListener('message', (ev: MessageEvent) => {
    if (ev.source !== window) return;
    const d = ev.data;
    if (!d || typeof d !== 'object') return;
    if ((d as { source?: unknown }).source !== 'hba-net') return;
    const inFlight = (d as { inFlight?: unknown }).inFlight;
    const total = (d as { total?: unknown }).total;
    if (typeof inFlight === 'number' && typeof total === 'number') {
      netState = { inFlight, total };
    }
  });
}

function pingForBaseline(): void {
  window.postMessage({ source: 'hba-net-request' }, '*');
}

export interface SettleOptions {
  quietMs?: number;
  hardCapMs?: number;
  pollMs?: number;
}

export async function waitForSettle(opts: SettleOptions = {}): Promise<SettleInfo> {
  installListener();
  pingForBaseline();
  // Yield once so the MAIN-world reply can be processed.
  await new Promise<void>((r) => setTimeout(r, 0));

  const quietMs = opts.quietMs ?? 250;
  const hardCapMs = opts.hardCapMs ?? 8000;
  const pollMs = opts.pollMs ?? 50;

  const start = performance.now();
  const baselineTotal = netState.total;

  let mutationCount = 0;
  let lastChange = performance.now();

  const observer = new MutationObserver((records) => {
    mutationCount += records.length;
    lastChange = performance.now();
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
  });

  try {
    while (true) {
      const now = performance.now();
      if (now - start > hardCapMs) {
        return {
          settled: false,
          durationMs: Math.round(now - start),
          mutations: mutationCount,
          networkRequests: Math.max(0, netState.total - baselineTotal),
        };
      }
      if (netState.inFlight > 0) lastChange = now;
      if (now - lastChange >= quietMs) {
        return {
          settled: true,
          durationMs: Math.round(now - start),
          mutations: mutationCount,
          networkRequests: Math.max(0, netState.total - baselineTotal),
        };
      }
      await new Promise<void>((r) => setTimeout(r, pollMs));
    }
  } finally {
    observer.disconnect();
  }
}
