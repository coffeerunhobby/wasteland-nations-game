// Key the magenta background out of a source image -> proper straight-alpha RGBA.
// Magenta = green well below BOTH red and blue (a signature dirt/texture never has).
// Also despills the pink fringe from kept edge pixels. Operates on raw RGBA (use ffmpeg to
// decode/encode PNG around it — see README). Args: inRaw outRaw W H
import fs from 'fs';
const [inRaw, outRaw, Ws, Hs] = process.argv.slice(2);
const W = +Ws, H = +Hs;
const b = fs.readFileSync(inRaw);
const A = new Uint8Array(W * H);
const isMag = (i) => b[i * 4 + 1] < b[i * 4] - 35 && b[i * 4 + 1] < b[i * 4 + 2] - 35;

// 1) alpha = 0 on magenta, 255 elsewhere
for (let i = 0; i < W * H; i++) A[i] = isMag(i) ? 0 : 255;

// 2) 1px alpha feather: a kept pixel touching transparency gets partial alpha (clean AA edge)
const out = Buffer.alloc(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const i = y * W + x;
  if (!A[i]) { out[i * 4] = 0; out[i * 4 + 1] = 0; out[i * 4 + 2] = 0; out[i * 4 + 3] = 0; continue; }
  let r = b[i * 4], g = b[i * 4 + 1], bl = b[i * 4 + 2];
  // despill: pink fringe has blue above green; pull blue (and excess red) back to green
  if (bl > g) bl = g;
  if (r > g + 25) r = g + (r - g) * 0.35;
  // edge alpha from neighbour transparency
  let trans = 0, tot = 0;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; tot++; if (!A[ny * W + nx]) trans++; }
  const alpha = trans > 0 ? Math.round(255 * (1 - 0.6 * (trans / tot))) : 255;
  out[i * 4] = r; out[i * 4 + 1] = g; out[i * 4 + 2] = bl; out[i * 4 + 3] = alpha;
}
fs.writeFileSync(outRaw, out);
let opaque = 0; for (let i = 0; i < W * H; i++) if (out[i * 4 + 3] > 200) opaque++;
console.log(`${outRaw}: ${(100 * opaque / (W * H)).toFixed(1)}% opaque`);
