// Runs in the PAGE's MAIN world (declared in manifest with `world: 'MAIN'`).
// Patches fetch and XHR so the content script (in ISOLATED world) can read
// in-flight network state via window.postMessage. Worlds share the DOM but
// not the JS environment — postMessage is the cross-world bridge.

(() => {
  const W = window as unknown as Record<string, unknown>;
  if (W.__hba_net_patched__) return;
  W.__hba_net_patched__ = true;

  let inFlight = 0;
  let total = 0;

  const notify = (): void => {
    window.postMessage({ source: 'hba-net', inFlight, total }, '*');
  };

  window.addEventListener('message', (ev: MessageEvent) => {
    if (ev.source !== window) return;
    const data = ev.data;
    if (!data || typeof data !== 'object') return;
    if ((data as { source?: unknown }).source !== 'hba-net-request') return;
    notify();
  });

  const origFetch = window.fetch.bind(window);
  window.fetch = function patchedFetch(
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> {
    inFlight++;
    total++;
    notify();
    return origFetch(input, init).finally(() => {
      inFlight = Math.max(0, inFlight - 1);
      notify();
    });
  };

  const XHR = XMLHttpRequest.prototype;
  const origSend = XHR.send;
  XHR.send = function patchedSend(
    this: XMLHttpRequest,
    body?: Document | XMLHttpRequestBodyInit | null
  ): void {
    inFlight++;
    total++;
    notify();
    const onEnd = (): void => {
      inFlight = Math.max(0, inFlight - 1);
      notify();
      this.removeEventListener('loadend', onEnd);
    };
    this.addEventListener('loadend', onEnd);
    return origSend.call(this, body ?? null);
  };
})();
