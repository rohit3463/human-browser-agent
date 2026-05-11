// Procedural icon generator for Human Browser Agent.
// Renders an anti-aliased rounded-rectangle badge with a violet→indigo
// gradient and a stylized "browser cursor" glyph, into PNG files at the
// sizes Chrome's MV3 manifest expects.
//
// Pure Node — uses only built-in `zlib` + `fs`. Run with:
//   node scripts/gen-icons.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(__dirname, '..', 'public', 'icons');
mkdirSync(OUT_DIR, { recursive: true });

// --- shape helpers ---------------------------------------------------------

function smoothstep(edge0, edge1, x) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// Signed distance to a rounded rectangle centered at (cx, cy) with half-size
// (hw, hh) and corner radius r. Negative inside, positive outside.
function sdRoundedBox(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  const ax = Math.max(dx, 0);
  const ay = Math.max(dy, 0);
  return (
    Math.min(Math.max(dx, dy), 0) + Math.hypot(ax, ay) - r
  );
}

// SDF of a line segment a→b with thickness t.
function sdSegment(px, py, ax, ay, bx, by, t) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = Math.min(1, Math.max(0, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  return Math.hypot(dx, dy) - t;
}

// SDF of an arrow-cursor pointing down-right. Built from a triangle.
function sdArrowCursor(px, py, ox, oy, size) {
  // Triangle vertices, hand-tuned to look like a classic OS pointer.
  const x = px - ox;
  const y = py - oy;
  const s = size;
  // Three half-plane tests for triangle (counter-clockwise):
  //   v0 = (0,0), v1 = (0,1.0s), v2 = (0.7s, 0.7s)
  const v0x = 0, v0y = 0;
  const v1x = 0, v1y = 1.0 * s;
  const v2x = 0.7 * s, v2y = 0.7 * s;
  // Distance to each edge (positive outside, negative inside).
  const d01 = sdSegment(x, y, v0x, v0y, v1x, v1y, 0);
  const d12 = sdSegment(x, y, v1x, v1y, v2x, v2y, 0);
  const d20 = sdSegment(x, y, v2x, v2y, v0x, v0y, 0);
  // Inside if all signs agree (point-in-triangle via cross products).
  const c1 = (v1x - v0x) * (y - v0y) - (v1y - v0y) * (x - v0x);
  const c2 = (v2x - v1x) * (y - v1y) - (v2y - v1y) * (x - v1x);
  const c3 = (v0x - v2x) * (y - v2y) - (v0y - v2y) * (x - v2x);
  const inside = (c1 >= 0 && c2 >= 0 && c3 >= 0) || (c1 <= 0 && c2 <= 0 && c3 <= 0);
  const d = Math.min(d01, d12, d20);
  return inside ? -d : d;
}

// --- color helpers ---------------------------------------------------------

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mix(c1, c2, t) {
  return [
    Math.round(c1[0] + (c2[0] - c1[0]) * t),
    Math.round(c1[1] + (c2[1] - c1[1]) * t),
    Math.round(c1[2] + (c2[2] - c1[2]) * t),
  ];
}

// --- PNG encoder (truecolor + alpha, no interlace) -------------------------

function crc32() {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
}
const crc = crc32();

function chunk(type, data) {
  const len = data.length;
  const out = Buffer.alloc(8 + len + 4);
  out.writeUInt32BE(len, 0);
  out.write(type, 4, 4, 'ascii');
  data.copy(out, 8);
  const checksum = crc(out.subarray(4, 8 + len));
  out.writeUInt32BE(checksum, 8 + len);
  return out;
}

function encodePNG(width, height, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;     // bit depth
  ihdr[9] = 6;     // color type: RGBA
  ihdr[10] = 0;    // compression
  ihdr[11] = 0;    // filter
  ihdr[12] = 0;    // interlace
  const ihdrChunk = chunk('IHDR', ihdr);
  // Filtered scanlines: prepend 0 (None filter) to each row.
  const rowBytes = width * 4;
  const raw = Buffer.alloc((rowBytes + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (rowBytes + 1)] = 0;
    rgba.copy(raw, y * (rowBytes + 1) + 1, y * rowBytes, (y + 1) * rowBytes);
  }
  const idatChunk = chunk('IDAT', deflateSync(raw));
  const iendChunk = chunk('IEND', Buffer.alloc(0));
  return Buffer.concat([sig, ihdrChunk, idatChunk, iendChunk]);
}

// --- the icon itself -------------------------------------------------------

const GRAD_TOP_LEFT = hexToRgb('#7c3aed');     // violet-600
const GRAD_BOTTOM_RIGHT = hexToRgb('#3b82f6'); // blue-500
const GLYPH = [255, 255, 255];
const ACCENT = hexToRgb('#fde047');            // yellow-300 (cursor tip)

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  // Geometry scaled to 1.0 unit space.
  const u = size; // 1 unit == size pixels
  const cx = u / 2;
  const cy = u / 2;
  // Rounded square fills ~96% of canvas, leaves a hair of padding so the
  // badge doesn't bleed into the toolbar background.
  const pad = size * 0.04;
  const hw = u / 2 - pad;
  const hh = u / 2 - pad;
  const r = size * 0.24; // pronounced rounded corners

  // "H" letterform — two vertical strokes + horizontal crossbar.
  const hThick = size * 0.085;
  const hHalfH = size * 0.28;     // half height of stroke
  const hHalfW = size * 0.22;     // half distance between strokes
  const leftX = cx - hHalfW;
  const rightX = cx + hHalfW;
  const topY = cy - hHalfH;
  const botY = cy + hHalfH;
  // crossbar slightly above center so optical balance feels right.
  const crossY = cy - size * 0.015;

  // Cursor arrow in the bottom-right quadrant.
  const arrowSize = size * 0.30;
  const arrowOx = cx + size * 0.08;
  const arrowOy = cy + size * 0.08;

  // Anti-aliasing window in pixels (≈ 1 px).
  const aa = 1.0;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Sample at pixel center.
      const px = x + 0.5;
      const py = y + 0.5;

      // 1) Rounded background.
      const dBg = sdRoundedBox(px, py, cx, cy, hw, hh, r);
      const bgCov = 1 - smoothstep(-aa, 0, dBg);
      if (bgCov <= 0) continue;

      // Diagonal gradient (top-left → bottom-right).
      const t = (x + y) / (2 * (size - 1));
      const bg = mix(GRAD_TOP_LEFT, GRAD_BOTTOM_RIGHT, t);

      // Subtle vignette: darken edges very slightly so the badge has form.
      const edge = Math.min(
        smoothstep(-aa * 2, size * 0.18, -dBg),
        1
      );
      const shaded = [
        Math.round(bg[0] * (0.86 + 0.14 * edge)),
        Math.round(bg[1] * (0.86 + 0.14 * edge)),
        Math.round(bg[2] * (0.86 + 0.14 * edge)),
      ];

      // 2) "H" glyph.
      const dLeft = sdSegment(px, py, leftX, topY, leftX, botY, hThick / 2);
      const dRight = sdSegment(px, py, rightX, topY, rightX, botY, hThick / 2);
      const dCross = sdSegment(px, py, leftX, crossY, rightX, crossY, hThick / 2);
      const dH = Math.min(dLeft, dRight, dCross);
      const hCov = 1 - smoothstep(-aa, 0, dH);

      // 3) Cursor arrow accent — overlaid on top-right.
      const dArrow = sdArrowCursor(px, py, arrowOx, arrowOy, arrowSize);
      // Outline ring so the arrow reads against the glyph too.
      const dRing = Math.max(dArrow, -(dArrow + size * 0.014));
      const arrowFill = 1 - smoothstep(-aa, 0, dArrow);
      const arrowEdge = 1 - smoothstep(-aa, 0, dRing);

      // Composite glyph onto background.
      let r1 = shaded[0], g1 = shaded[1], b1 = shaded[2];
      if (hCov > 0) {
        r1 = Math.round(r1 * (1 - hCov) + GLYPH[0] * hCov);
        g1 = Math.round(g1 * (1 - hCov) + GLYPH[1] * hCov);
        b1 = Math.round(b1 * (1 - hCov) + GLYPH[2] * hCov);
      }
      // Cursor outline (white) then yellow fill — so the arrow tip pops
      // even at 16 px where AA usually mushes detail away.
      if (arrowEdge > 0) {
        r1 = Math.round(r1 * (1 - arrowEdge) + 255 * arrowEdge);
        g1 = Math.round(g1 * (1 - arrowEdge) + 255 * arrowEdge);
        b1 = Math.round(b1 * (1 - arrowEdge) + 255 * arrowEdge);
      }
      if (arrowFill > 0) {
        r1 = Math.round(r1 * (1 - arrowFill) + ACCENT[0] * arrowFill);
        g1 = Math.round(g1 * (1 - arrowFill) + ACCENT[1] * arrowFill);
        b1 = Math.round(b1 * (1 - arrowFill) + ACCENT[2] * arrowFill);
      }

      const off = (y * size + x) * 4;
      buf[off + 0] = r1;
      buf[off + 1] = g1;
      buf[off + 2] = b1;
      buf[off + 3] = Math.round(255 * bgCov);
    }
  }

  return encodePNG(size, size, buf);
}

const SIZES = [16, 32, 48, 128, 256];
for (const s of SIZES) {
  const png = renderIcon(s);
  const path = resolve(OUT_DIR, `icon-${s}.png`);
  writeFileSync(path, png);
  console.log(`wrote ${path} (${png.length} bytes)`);
}
