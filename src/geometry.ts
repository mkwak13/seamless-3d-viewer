import type { Intrinsics } from './camera';

export interface DepthMap { data: Float32Array; width: number; height: number } // negative = outside the field of view

export interface Surface {
  positions: Float32Array;
  uvs: Float32Array;
  depths: Float32Array;
  indices: Uint32Array;
  /** Triangles removed because they would bridge a depth jump. */
  cut: number;
}

/**
 * Back-projection: pixel (u, v) with depth z -> 3D point.
 *   X = (u - cx) / fx * z,  Y = (v - cy) / fy * z,  Z = z      (OpenCV: x right, y down, z forward)
 * three.js uses y up and looks along -z, so the result is (X, -Y, -Z).
 */
export function backproject(u: number, v: number, z: number, k: Intrinsics): [number, number, number] {
  return [((u - k.cx) / k.fx) * z, -((v - k.cy) / k.fy) * z, -z];
}

/** Stretch depth around its median (= 1). Points only slide along their viewing ray, so the
 *  view from the original camera does not change. */
export const exaggerate = (z: number, amount: number) => Math.pow(z, amount);

/** Pixel columns (or rows) used at a given stride; always keeps the last one. */
function samples(n: number, stride: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n - 1; i += stride) out.push(i);
  out.push(n - 1);
  return out;
}

/**
 * Turn a depth map into a triangle grid.
 * @param maxJump largest allowed depth ratio between neighbouring *pixels*, e.g. 0.05 = 5 %.
 *   A triangle whose corners differ by more is dropped instead of being stretched across the gap.
 *   A ratio (not a difference) is used because relative depth has no unit.
 */
export function buildSurface(d: DepthMap, k: Intrinsics, opt: { stride: number; maxJump: number; exaggeration: number }): Surface {
  const xs = samples(d.width, opt.stride);
  const ys = samples(d.height, opt.stride);
  const count = xs.length * ys.length;
  const positions = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const depths = new Float32Array(count);

  let i = 0;
  for (const y of ys) for (const x of xs) {
    const z = d.data[y * d.width + x];
    const u = (x + 0.5) / d.width; // pixel centre
    const v = (y + 0.5) / d.height;
    positions.set(backproject(u, v, exaggerate(Math.abs(z), opt.exaggeration), k), i * 3);
    uvs.set([u, 1 - v], i * 2); // texture v points up
    depths[i++] = z;
  }

  const limit = Math.log(1 + opt.maxJump) * opt.stride;
  const log = depths.map((z) => Math.log(Math.abs(z)));
  const indices = new Uint32Array((xs.length - 1) * (ys.length - 1) * 6);
  let n = 0;
  let cut = 0;
  const add = (a: number, b: number, c: number) => {
    if (depths[a] < 0 && depths[b] < 0 && depths[c] < 0) return; // outside the field of view
    const spread = Math.max(log[a], log[b], log[c]) - Math.min(log[a], log[b], log[c]);
    if (spread > limit) { cut++; return; }
    indices[n++] = a; indices[n++] = b; indices[n++] = c;
  };
  const w = xs.length;
  for (let y = 0; y < ys.length - 1; y++) for (let x = 0; x < w - 1; x++) {
    const a = y * w + x, b = a + 1, c = a + w, e = c + 1;
    add(a, c, b); // counter-clockwise seen from the camera, so normals face it
    add(b, c, e);
  }
  return { positions, uvs, depths, indices: indices.slice(0, n), cut };
}

/**
 * One value per depth pixel: 255 = keep, 0 = cut. Dropping whole triangles leaves saw-tooth edges, so the
 * fragment shader also trims the surface along the smooth 50 % contour of this (blurred) map.
 */
export function buildCutMap(d: DepthMap, maxJump: number): Uint8Array<ArrayBuffer> {
  const { width: w, height: h, data } = d;
  const limit = Math.log(1 + maxJump);
  let keep = new Float32Array(w * h).fill(1);
  const jump = (a: number, b: number) => Math.abs(Math.log(Math.abs(data[a] / data[b]))) > limit;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (data[i] < 0) keep[i] = 0;
    if (x + 1 < w && jump(i, i + 1)) keep[i] = keep[i + 1] = 0;
    if (y + 1 < h && jump(i, i + w)) keep[i] = keep[i + w] = 0;
  }
  for (let pass = 0; pass < 2; pass++) { // 3x3 box blur, twice
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        s += keep[Math.min(h - 1, Math.max(0, y + dy)) * w + Math.min(w - 1, Math.max(0, x + dx))];
      }
      out[y * w + x] = s / 9;
    }
    keep = out;
  }
  return Uint8Array.from(keep, (v) => Math.round(v * 255));
}
