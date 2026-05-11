// Capture-and-downscale of the currently-active tab's visible viewport.
//
// chrome.tabs.captureVisibleTab(windowId) captures the active tab of the
// given window — NOT a specific tabId. So if the user has switched to a
// different tab in the same window during an agent run, the screenshot we
// get back is from the wrong page. We guard against that by checking
// tab.active and returning null when the agent-pinned tab isn't current.

const DEFAULT_MAX_WIDTH = 1280;
const DEFAULT_QUALITY = 0.7;

export async function captureViewportForTab(
  tabId: number,
  opts: { maxWidth?: number; quality?: number } = {}
): Promise<string | null> {
  let tab: chrome.tabs.Tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    return null;
  }
  if (!tab.active) {
    // captureVisibleTab grabs the active tab of the window — if our pinned
    // tab isn't in front, we'd capture the wrong page. Skip rather than lie.
    return null;
  }
  if (typeof tab.windowId !== 'number') return null;
  const quality = opts.quality ?? DEFAULT_QUALITY;
  let raw: string;
  try {
    raw = await chrome.tabs.captureVisibleTab(tab.windowId, {
      format: 'jpeg',
      quality: Math.round(quality * 100),
    });
  } catch (err) {
    console.warn('[hba] captureVisibleTab failed', err);
    return null;
  }
  try {
    return await downscaleDataUrl(raw, opts.maxWidth ?? DEFAULT_MAX_WIDTH, quality);
  } catch (err) {
    console.warn('[hba] downscale failed; returning raw capture', err);
    return raw;
  }
}

async function downscaleDataUrl(
  dataUrl: string,
  maxWidth: number,
  quality: number
): Promise<string> {
  const resp = await fetch(dataUrl);
  const blob = await resp.blob();
  const bitmap = await createImageBitmap(blob);
  try {
    if (bitmap.width <= maxWidth) {
      return dataUrl;
    }
    const scale = maxWidth / bitmap.width;
    const w = Math.round(bitmap.width * scale);
    const h = Math.round(bitmap.height * scale);
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d');
    if (!ctx) return dataUrl;
    ctx.drawImage(bitmap, 0, 0, w, h);
    const newBlob = await canvas.convertToBlob({
      type: 'image/jpeg',
      quality,
    });
    return await blobToDataUrl(newBlob);
  } finally {
    bitmap.close();
  }
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  // Chunked String.fromCharCode to avoid the call-stack limit on big arrays.
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const chunk = bytes.subarray(i, i + CHUNK);
    binary += String.fromCharCode.apply(null, Array.from(chunk));
  }
  return `data:${blob.type};base64,${btoa(binary)}`;
}
