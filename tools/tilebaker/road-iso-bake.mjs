// road-iso-bake — bake the cobblestone iso road autotile set from 4 top-down source tiles.
//
// Pipeline (top-down art → seamless 2:1 iso autotiles):
//   0. take 4 authored top-down pieces (straight, tee, cross, corner), each one square cell with a
//      consistent road width and transparent background;
//   1. for each connection type, rotate the source 0/90/180/270 in TOP-DOWN space to make every
//      orientation (no mirror flips → textured cobble never looks reversed);
//   2. map each square cell → a 2:1 iso diamond with one affine (rotate 45° + squash Y to half);
//   3. key each tile by the directions it connects (NE=1,SE=2,SW=4,NW=8) so the engine renders a
//      road cell with a direct set[neighbourMask] lookup (see RoadLayer.buildRoadLayerMasked).
// Produces the 11 connected pieces (2 straight, 4 corner, 4 tee, 1 cross); end-caps/isolated fall
// back to a straight stub in the engine.
//
//   in : assets/art-reference/road-{1,2,3,4}.png   (road-1 straight, 2 tee, 3 cross, 4 corner; local)
//   out: client/public/sprites/terrain/road-iso/m{mask}.png
//   run: node tools/tilebaker/road-iso-bake.mjs   (self-contained; no deps)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { inflateSync, deflateSync } from 'node:zlib';

function decode(path) {
  const d = readFileSync(path); let i = 8, W, H, ct, idat = [];
  while (i < d.length) { const ln = d.readUInt32BE(i), typ = d.toString('latin1', i + 4, i + 8); if (typ === 'IHDR') { W = d.readUInt32BE(i + 8); H = d.readUInt32BE(i + 12); ct = d[i + 8 + 9]; } else if (typ === 'IDAT') idat.push(d.subarray(i + 8, i + 8 + ln)); i += 12 + ln; if (typ === 'IEND') break; }
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct]; const raw = inflateSync(Buffer.concat(idat)); const stride = W * ch, out = Buffer.alloc(H * stride), prev = Buffer.alloc(stride); let p = 0;
  for (let y = 0; y < H; y++) { const f = raw[p++]; const line = Buffer.from(raw.subarray(p, p + stride)); p += stride;
    for (let x = 0; x < stride; x++) { const a = x >= ch ? line[x - ch] : 0, b = prev[x], c = x >= ch ? prev[x - ch] : 0; if (f === 1) line[x] = (line[x] + a) & 255; else if (f === 2) line[x] = (line[x] + b) & 255; else if (f === 3) line[x] = (line[x] + ((a + b) >> 1)) & 255; else if (f === 4) { const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c); const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; line[x] = (line[x] + pr) & 255; } }
    line.copy(out, y * stride); line.copy(prev); }
  const rgba = Buffer.alloc(W * H * 4); for (let k = 0; k < W * H; k++) { rgba[k * 4] = out[k * ch]; rgba[k * 4 + 1] = out[k * ch + 1]; rgba[k * 4 + 2] = out[k * ch + 2]; rgba[k * 4 + 3] = ch === 4 ? out[k * ch + 3] : 255; }
  return { W, H, px: rgba };
}
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0); const ty = Buffer.from(t, 'latin1'); const cr = Buffer.alloc(4); cr.writeUInt32BE(crc32(Buffer.concat([ty, data])), 0); return Buffer.concat([len, ty, data, cr]); };
function enc(t) { const W = t.W, H = t.H, stride = W * 4, raw = Buffer.alloc(H * (stride + 1)); for (let y = 0; y < H; y++) { raw[y * (stride + 1)] = 0; Buffer.from(t.px).copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride); } const ih = Buffer.alloc(13); ih.writeUInt32BE(W, 0); ih.writeUInt32BE(H, 4); ih[8] = 8; ih[9] = 6; return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]); }

const sq = (t) => { const S = Math.min(t.W, t.H), ox = ((t.W - S) / 2) | 0, oy = ((t.H - S) / 2) | 0, out = Buffer.alloc(S * S * 4); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const s = ((oy + y) * t.W + (ox + x)) * 4, d = (y * S + x) * 4; out[d] = t.px[s]; out[d + 1] = t.px[s + 1]; out[d + 2] = t.px[s + 2]; out[d + 3] = t.px[s + 3]; } return { W: S, H: S, px: out }; };
function rot90(t, k) { k = ((k % 4) + 4) % 4; let r = t; for (let n = 0; n < k; n++) { const s = r.W, o = Buffer.alloc(s * s * 4); for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) { const sx = y, sy = s - 1 - x, a = (sy * s + sx) * 4, d = (y * s + x) * 4; o[d] = r.px[a]; o[d + 1] = r.px[a + 1]; o[d + 2] = r.px[a + 2]; o[d + 3] = r.px[a + 3]; } r = { W: s, H: s, px: o }; } return r; }
function iso(t) { // square cell → 2:1 iso diamond (rotate 45° + squash Y) via inverse-affine bilinear
  const n = t.W, OW = Math.round(n * Math.SQRT2), OH = Math.round(OW / 2);
  const a = OW / (2 * n), b = OH / (2 * n), c = -OW / (2 * n), dd = OH / (2 * n), e = OW / 2, det = a * dd - c * b; const out = Buffer.alloc(OW * OH * 4);
  for (let Y = 0; Y < OH; Y++) for (let X = 0; X < OW; X++) { const xe = X - e, yf = Y, u = (dd * xe - c * yf) / det, v = (-b * xe + a * yf) / det, d = (Y * OW + X) * 4;
    if (u < 0 || v < 0 || u > n - 1 || v > n - 1) { out[d + 3] = 0; continue; }
    const x0 = Math.floor(u), y0 = Math.floor(v), x1 = Math.min(n - 1, x0 + 1), y1 = Math.min(n - 1, y0 + 1), fx = u - x0, fy = v - y0;
    for (let cc = 0; cc < 4; cc++) { const g = (xx, yy) => t.px[(yy * n + xx) * 4 + cc]; const A = g(x0, y0) * (1 - fx) + g(x1, y0) * fx, B = g(x0, y1) * (1 - fx) + g(x1, y1) * fx; out[d + cc] = Math.round(A * (1 - fy) + B * fy); } }
  return { W: OW, H: OH, px: out };
}
const brighten = (t, f) => { const o = Buffer.from(t.px); for (let i = 0; i < o.length; i += 4) if (o[i + 3] > 0) { o[i] = Math.min(255, Math.round(o[i] * f)); o[i + 1] = Math.min(255, Math.round(o[i + 1] * f)); o[i + 2] = Math.min(255, Math.round(o[i + 2] * f)); } return { W: t.W, H: t.H, px: o }; };

const IN = 'assets/art-reference';
const S = { straight: sq(decode(IN + '/road-1.png')), tee: sq(decode(IN + '/road-2.png')), cross: sq(decode(IN + '/road-3.png')), corner: sq(decode(IN + '/road-4.png')) };
// (source, top-down CW rotation k) → iso connection mask. top→NE,right→SE,bottom→SW,left→NW, rotated CW.
const JOBS = [
  ['straight', 0, 10], ['straight', 1, 5],
  ['corner', 0, 12], ['corner', 1, 9], ['corner', 2, 3], ['corner', 3, 6],
  ['tee', 0, 11], ['tee', 1, 7], ['tee', 2, 14], ['tee', 3, 13],
  ['cross', 0, 15],
];
const OUT = 'client/public/sprites/terrain/road-iso'; mkdirSync(OUT, { recursive: true });
for (const [src, k, bm] of JOBS) { let t = iso(rot90(S[src], k)); if (src === 'corner') t = brighten(t, 1.10); writeFileSync(`${OUT}/m${bm}.png`, enc(t)); }
console.log('baked road-iso masks:', JOBS.map(j => j[2]).sort((a, b) => a - b).join(','), '→', OUT);
