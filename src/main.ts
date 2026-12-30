import './style.css';
import { loadIndex, loadSample, type Sample } from './data';
import { text, type Key } from './text';
import { Viewer } from './viewer';
import type { Mode } from './shader';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const viewer = new Viewer($<HTMLCanvasElement>('view'));
const samples: Sample[] = [];
let current = -1;

// ---- buttons -------------------------------------------------------------------------------------
function group(box: HTMLElement, items: { label: Key; on: () => boolean; pick: () => void }[]) {
  for (const it of items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text[it.label];
    b.onclick = () => { it.pick(); refresh(); };
    refreshers.push(() => b.setAttribute('aria-pressed', String(it.on())));
    box.append(b);
  }
}
const refreshers: (() => void)[] = [];
const refresh = () => refreshers.forEach((f) => f());

const modes: Mode[] = ['relit', 'input', 'albedo', 'depth', 'mask'];
group($('modes'), modes.map((m) => ({ label: m, on: () => viewer.mode === m, pick: () => { viewer.mode = m; } })));
group($('shape'), [
  { label: 'mesh', on: () => !viewer.points, pick: () => { viewer.points = false; } },
  { label: 'points', on: () => viewer.points, pick: () => { viewer.points = true; } },
]);
refreshers.push(() => {
  $('modeNote').textContent = text[`note${viewer.mode[0].toUpperCase()}${viewer.mode.slice(1)}` as Key];
  $('lightBox').hidden = viewer.mode !== 'relit';
  $('tags').hidden = !viewer.compare;
});
$<HTMLInputElement>('sweep').onchange = (e) => { viewer.sweep = (e.target as HTMLInputElement).checked; };
refreshers.push(() => {
  $<HTMLInputElement>('sweep').checked = viewer.sweep;
  $<HTMLInputElement>('compare').checked = viewer.compare;
});
$('lampOut').onclick = () => viewer.lampTo(0);
$('lampIn').onclick = () => viewer.lampTo(1);
$('home').onclick = () => viewer.home();
$<HTMLInputElement>('compare').onchange = (e) => { viewer.compare = (e.target as HTMLInputElement).checked; refresh(); };

// ---- sliders -------------------------------------------------------------------------------------
interface Slider { group: string; key: Key; min: number; max: number; step: number; get: () => number; set: (v: number) => void; show?: (v: number) => string }
const rebuild = () => viewer.rebuild();
const p = viewer.light.position;
const sliders: Slider[] = [
  { group: 'light', key: 'lx', min: -1.5, max: 1.5, step: 0.01, get: () => p.x, set: (v) => { viewer.sweep = false; p.x = v; } },
  { group: 'light', key: 'ly', min: -1.5, max: 1.5, step: 0.01, get: () => p.y, set: (v) => { viewer.sweep = false; p.y = v; } },
  { group: 'light', key: 'lz', min: -4, max: 1, step: 0.01, get: () => p.z, set: (v) => { viewer.sweep = false; p.z = v; } },
  { group: 'light', key: 'intensity', min: 0, max: 3, step: 0.05, get: () => viewer.intensity, set: (v) => { viewer.intensity = v; } },
  { group: 'light', key: 'roughness', min: 0.1, max: 1, step: 0.01, get: () => viewer.roughness, set: (v) => { viewer.roughness = v; } },
  { group: 'geometry', key: 'exaggeration', min: 0, max: 2.5, step: 0.05, get: () => viewer.exaggeration, set: (v) => { viewer.exaggeration = v; rebuild(); }, show: (v) => `x${v.toFixed(2)}` },
  { group: 'geometry', key: 'jump', min: 1, max: 30, step: 0.5, get: () => viewer.maxJump * 100, set: (v) => { viewer.maxJump = v / 100; rebuild(); }, show: (v) => `${v.toFixed(1)}%` },
  { group: 'geometry', key: 'stride', min: 0, max: 3, step: 1, get: () => Math.log2(viewer.stride), set: (v) => { viewer.stride = 2 ** v; rebuild(); }, show: (v) => `${2 ** v} px` },
];
for (const s of sliders) {
  const label = document.createElement('label');
  label.className = 'slider';
  label.innerHTML = `<span>${text[s.key]}</span><output></output><input type="range" min="${s.min}" max="${s.max}" step="${s.step}" id="s-${s.key}" />`;
  const input = label.querySelector('input')!;
  input.oninput = () => { s.set(Number(input.value)); refresh(); };
  refreshers.push(() => {
    input.value = String(s.get());
    label.querySelector('output')!.textContent = (s.show ?? ((v) => v.toFixed(2)))(s.get());
    if (s.key === 'roughness') { input.disabled = viewer.points; label.style.opacity = viewer.points ? '0.45' : ''; }
  });
  document.querySelector(`[data-group="${s.group}"]`)!.append(label);
}
viewer.onLightMove = refresh;

// ---- samples -------------------------------------------------------------------------------------
function pick(i: number) {
  current = i;
  viewer.setSample(samples[i]);
  viewer.angled();
  refresh();
}

viewer.sweep = !matchMedia('(prefers-reduced-motion: reduce)').matches;
viewer.compare = innerWidth > 1100;
async function start() {
  for (const id of await loadIndex()) samples.push(await loadSample(id));
  samples.forEach((s, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', `Frame ${i + 1}`);
    b.append(Object.assign(new Image(), { src: (s.input.image as HTMLImageElement).src, alt: '' }));
    b.onclick = () => pick(i);
    refreshers.push(() => b.setAttribute('aria-pressed', String(i === current)));
    $('samples').append(b);
  });
  pick(0);
  document.body.dataset.ready = 'true';
}
start().catch((e) => {
  $('error').hidden = false;
  $('error').textContent = `Could not load: ${e.message}`;
});

// ---- frame loop ----------------------------------------------------------------------------------
let frames = 0;
let since = performance.now();
viewer.renderer.setAnimationLoop((now) => {
  viewer.render();
  const on = viewer.mode === 'relit' && current >= 0;
  $('lamp').hidden = !on;
  if (on) {
    const m = viewer.lamp();
    $('lamp').style.transform = `translate(${m.x}px, ${m.y}px)`;
    $('lamp').classList.toggle('away', !m.inside);
    $('lampArrow').style.transform = `rotate(${m.angle}rad)`;
  }
  frames++;
  if (now - since >= 500) {
    $('fps').textContent = String(Math.round((frames * 1000) / (now - since)));
    const s = viewer.stats;
    $('stats').textContent = `${s.count.toLocaleString('en-US')} ${s.triangles ? 'triangles' : 'points'}`;
    frames = 0;
    since = now;
  }
});

Object.assign(window, { viewer, pick }); // used by tests/reprojection.mjs
