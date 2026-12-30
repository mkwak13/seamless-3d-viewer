import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { PinholeCamera } from '../src/camera';
import { backproject, buildSurface } from '../src/geometry';

const K = { fx: 0.6423, fy: 0.6401, cx: 0.4824, cy: 0.5298 };

/** 3D point -> normalized image coordinates, through the three.js camera (square viewport). */
function project(cam: PinholeCamera, p: [number, number, number]) {
  const v = new Vector3(...p).project(cam);
  return [(v.x + 1) / 2, (1 - v.y) / 2];
}

describe('back-projection', () => {
  const cam = new PinholeCamera(50, 1, 0.01, 100);
  cam.setIntrinsics(K);

  it('returns to the same pixel through the original camera', () => {
    for (const z of [0.5, 1, 5]) for (let u = 0; u <= 1; u += 0.125) for (let v = 0; v <= 1; v += 0.125) {
      const [u2, v2] = project(cam, backproject(u, v, z, K));
      expect(u2).toBeCloseTo(u, 5);
      expect(v2).toBeCloseTo(v, 5);
    }
  });

  it('keeps the photo centered and square in a wide viewport', () => {
    const wide = new PinholeCamera(50, 2, 0.01, 100);
    wide.setIntrinsics(K);
    expect(project(wide, backproject(0, 0.5, 1, K))[0]).toBeCloseTo(0.25, 5);
    expect(project(wide, backproject(1, 0.5, 1, K))[0]).toBeCloseTo(0.75, 5);
  });

  it('fails when the principal point is ignored (negative control)', () => {
    const plain = new PinholeCamera(50, 1, 0.01, 100);
    plain.setIntrinsics({ ...K, cx: 0.5, cy: 0.5 });
    expect(Math.abs(project(plain, backproject(0.5, 0.5, 1, K))[0] - 0.5)).toBeGreaterThan(0.01);
  });
});

describe('surface', () => {
  const opt = { stride: 1, maxJump: 0.05, exaggeration: 1 };
  const plane = (w: number, h: number, f: (x: number) => number) => ({ width: w, height: h, data: Float32Array.from({ length: w * h }, (_, i) => f(i % w)) });

  it('makes two triangles per cell, facing the camera', () => {
    const s = buildSurface(plane(4, 3, () => 1), K, opt);
    expect(s.indices.length / 3).toBe(3 * 2 * 2);
    const p = (i: number) => new Vector3().fromArray(s.positions, s.indices[i] * 3);
    const n = p(1).sub(p(0)).cross(p(2).sub(p(0)));
    expect(n.z).toBeGreaterThan(0);
  });

  it('cuts only the triangles that cross a depth jump', () => {
    const s = buildSurface(plane(6, 3, (x) => (x < 3 ? 1 : 2)), K, opt);
    expect(s.cut).toBe(4); // one column of 2 cells
    expect(s.indices.length / 3).toBe(5 * 2 * 2 - 4);
  });

  it('leaves out cells entirely outside the field of view', () => {
    const s = buildSurface(plane(4, 2, (x) => (x < 2 ? -1 : 1)), K, opt);
    expect(s.indices.length / 3).toBe(4);
  });

  it('exaggeration slides points along their viewing ray', () => {
    const d = plane(4, 2, (x) => 1 + x * 0.01);
    const a = buildSurface(d, K, opt).positions, b = buildSurface(d, K, { ...opt, exaggeration: 2 }).positions;
    for (let i = 0; i < a.length; i += 3) expect(a[i] / a[i + 2]).toBeCloseTo(b[i] / b[i + 2], 5);
  });
});
