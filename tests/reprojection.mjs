// Renders the surface from the original camera and compares it with the input photo, pixel by pixel.
//   npm run build && npm run verify        (needs Google Chrome; set CHROME=<path> if it is elsewhere)
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { mkdirSync, writeFileSync } from 'node:fs';

const SIZE = 528;
const server = await preview({ preview: { port: 4179 } });
const browser = await chromium.launch({
  ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ deviceScaleFactor: 1 });
await page.goto('http://localhost:4179/');
await page.waitForSelector('body[data-ready]');
await page.addStyleTag({ content: `aside{display:none!important} body{display:block!important} #stage{width:${SIZE}px;height:${SIZE}px}` });

const measure = (i, set) => page.evaluate(async ({ i, set, SIZE }) => {
  const { viewer, pick } = window;
  Object.assign(viewer, { mode: 'input', points: false, compare: false, exaggeration: 1, maxJump: 0.13, stride: 1, sweep: false }, set.viewer);
  pick(i);
  viewer.home();
  const k = viewer.camera.intrinsics;
  if (set.shift) viewer.camera.setIntrinsics({ ...k, cx: k.cx + set.shift });
  viewer.render();
  const grab = (src, alpha) => {
    const c = Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE });
    const x = c.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, SIZE, SIZE);
    return { c, d: x.getImageData(0, 0, SIZE, SIZE).data };
  };
  const r = grab(viewer.renderer.domElement);
  const o = grab(viewer.mesh.material.uniforms.uInput.value.image);
  const covered = (p) => !(r.d[p] === 11 && r.d[p + 1] === 19 && r.d[p + 2] === 23);
  // Mean absolute difference when the render is moved by (dx, dy) pixels
  const mae = (dx, dy) => {
    let s = 0, n = 0;
    for (let y = 8; y < SIZE - 8; y++) for (let x = 8; x < SIZE - 8; x++) {
      const p = (y * SIZE + x) * 4, q = ((y + dy) * SIZE + x + dx) * 4;
      if (!covered(p)) continue;
      for (let c = 0; c < 3; c++) s += Math.abs(r.d[p + c] - o.d[q + c]);
      n += 3;
    }
    return s / n;
  };
  let sq = 0, n = 0;
  const diff = new ImageData(SIZE, SIZE);
  for (let p = 0; p < r.d.length; p += 4) {
    const on = covered(p);
    for (let c = 0; c < 3; c++) {
      const e = on ? r.d[p + c] - o.d[p + c] : 0;
      sq += e * e; if (on) n++;
      diff.data[p + c] = Math.min(255, Math.abs(e) * 8);
    }
    diff.data[p + 3] = 255;
  }
  let best = [Infinity, 0, 0];
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const m = mae(dx, dy); if (m < best[0]) best = [m, dx, dy]; }
  const sheet = Object.assign(document.createElement('canvas'), { width: SIZE * 3, height: SIZE });
  const sx = sheet.getContext('2d');
  sx.drawImage(o.c, 0, 0); sx.drawImage(r.c, SIZE, 0); sx.putImageData(diff, SIZE * 2, 0);
  return { mae: mae(0, 0), psnr: 10 * Math.log10(255 * 255 / (sq / n)), coverage: n / 3 / SIZE / SIZE, best: best.slice(1), png: sheet.toDataURL('image/png') };
}, { i, set, SIZE });

const count = await page.locator('#samples button').count();
mkdirSync('docs', { recursive: true });
let ok = true;
console.log('| Frame | Setting | MAE (0-255) | PSNR (dB) | Covered | Best shift (px) |\n|---|---|---|---|---|---|');
for (let i = 0; i < count; i++) for (const [name, set, control] of [
  ['default', {}],
  ['depth exaggeration x2', { viewer: { exaggeration: 2 } }],
  ['control: cx moved by 2 px', { shift: 2 / SIZE }, true],
]) {
  const m = await measure(i, set);
  console.log(`| ${i + 1} | ${name} | ${m.mae.toFixed(2)} | ${m.psnr.toFixed(1)} | ${(m.coverage * 100).toFixed(1)}% | ${m.best.join(', ')} |`);
  const aligned = m.best[0] === 0 && m.best[1] === 0;
  if (control ? aligned : !aligned || m.mae > 3) ok = false;
  if (name === 'default') writeFileSync(`docs/reprojection-${i + 1}.png`, Buffer.from(m.png.split(',')[1], 'base64'));
}
await browser.close();
await server.close();
console.log(ok ? '\nPASS' : '\nFAIL');
process.exit(ok ? 0 : 1);
