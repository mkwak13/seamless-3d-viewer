import { PerspectiveCamera } from 'three';

/** Pinhole intrinsics, normalized by image width/height (same convention as K in SEAMLESS). */
export interface Intrinsics { fx: number; fy: number; cx: number; cy: number }

/**
 * A three.js camera whose frustum is built from fx, fy, cx, cy instead of a field of view.
 *
 * PerspectiveCamera assumes the optical axis passes through the middle of the screen. A real camera
 * has a principal point (cx, cy) that is slightly off-center, so the frustum must be asymmetric.
 * With this camera at the origin, the back-projected surface lands exactly on the input photo.
 */
export class PinholeCamera extends PerspectiveCamera {
  intrinsics?: Intrinsics;

  setIntrinsics(k: Intrinsics) {
    this.intrinsics = k;
    this.fov = (2 * Math.atan(0.5 / k.fy) * 180) / Math.PI; // OrbitControls uses fov for panning speed
    this.updateProjectionMatrix();
  }

  override updateProjectionMatrix() {
    const k = this.intrinsics;
    if (!k) return super.updateProjectionMatrix();
    // The square photo is fitted inside the viewport; the longer side sees a bit more than the photo.
    const halfU = Math.max(1, this.aspect) / 2;
    const halfV = Math.max(1, 1 / this.aspect) / 2;
    const n = this.near / this.zoom;
    this.projectionMatrix.makePerspective(
      ((0.5 - halfU - k.cx) / k.fx) * n,
      ((0.5 + halfU - k.cx) / k.fx) * n,
      ((k.cy - 0.5 + halfV) / k.fy) * n, // image v points down, camera y points up
      ((k.cy - 0.5 - halfV) / k.fy) * n,
      this.near, this.far, this.coordinateSystem, this.reversedDepth,
    );
    this.projectionMatrixInverse.copy(this.projectionMatrix).invert();
  }
}
