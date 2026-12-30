import {
  AdditiveBlending, AmbientLight, BufferAttribute, BufferGeometry, CanvasTexture, Color, DataTexture, LinearFilter, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  NeutralToneMapping, PCFShadowMap, Plane, PointLight, Points, Raycaster, Scene, ShaderChunk, SphereGeometry, Sprite, SpriteMaterial, Vector2, Vector3, WebGLRenderer, DoubleSide,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PinholeCamera } from './camera';
import { backproject, buildCutMap, buildSurface } from './geometry';
import type { Sample } from './data';
import { createInspectMaterial, MODES, type Mode } from './shader';

/** Almost no fill light, so areas the lamp does not reach stay dark. */
const AMBIENT = 0.045;
/** Brightness = intensity / (distance^2 + LAMP_SIZE^2): inverse-square, but a lamp with some size does not blow out nearby walls. */
const LAMP_SIZE = 0.3;

/** Soft round glow, so the lamp is easy to find. */
function glowTexture() {
  const c = Object.assign(document.createElement('canvas'), { width: 128, height: 128 });
  const x = c.getContext('2d')!;
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,236,190,.95)');
  g.addColorStop(0.18, 'rgba(255,214,140,.5)');
  g.addColorStop(1, 'rgba(255,200,120,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 128);
  return new CanvasTexture(c);
}

/** Average normals along each fold (separable box blur, twice), so depth noise does not turn into blotches of light. */
function smoothNormals(g: BufferGeometry, w: number, passes: number) {
  const n = g.getAttribute('normal').array as Float32Array;
  const count = n.length / 3;
  for (let p = 0; p < passes; p++) for (const step of [1, w]) {
    const src = n.slice();
    for (let i = step; i < count - step; i++) {
      if (step === 1 && (i % w === 0 || i % w === w - 1)) continue;
      const a = i * 3, b = (i - step) * 3, c = (i + step) * 3;
      // skip neighbours that point elsewhere: that is a real edge, not noise
      const wb = src[a] * src[b] + src[a + 1] * src[b + 1] + src[a + 2] * src[b + 2] > 0.5 ? 1 : 0;
      const wc = src[a] * src[c] + src[a + 1] * src[c + 1] + src[a + 2] * src[c + 2] > 0.5 ? 1 : 0;
      for (let k = 0; k < 3; k++) n[a + k] = src[a + k] + wb * src[b + k] + wc * src[c + k];
      const l = Math.hypot(n[a], n[a + 1], n[a + 2]) || 1;
      n[a] /= l; n[a + 1] /= l; n[a + 2] /= l;
    }
  }
}

/** Where the lamp is on screen, in CSS pixels. `inside` is false when it is out of view. */
export interface LampMarker { x: number; y: number; inside: boolean; angle: number }

export class Viewer {
  readonly renderer: WebGLRenderer;
  readonly camera = new PinholeCamera(50, 1, 0.01, 100);
  readonly controls: OrbitControls;
  readonly light = new PointLight(0xfff4e6, 1, 0, 2);
  onLightMove?: () => void;

  mode: Mode = 'relit';
  points = false;
  compare = false;
  /** The lamp circles by itself until someone moves it. */
  sweep = false;
  stride = 1;
  maxJump = 0.13;
  exaggeration = 1;
  intensity = 0.6;
  lastBuildMs = 0;
  cut = 0;
  private validPoints = 0;

  private scene = new Scene();
  private inspect = createInspectMaterial();
  private standard = new MeshStandardMaterial({ side: DoubleSide, metalness: 0, roughness: 0.62, alphaTest: 0.5 });
  private geometry = new BufferGeometry();
  private mesh = new Mesh(this.geometry, this.standard as MeshStandardMaterial);
  private cloud = new Points(this.geometry, this.inspect);
  private bulb = new Mesh(new SphereGeometry(0.02, 24, 16), new MeshBasicMaterial({ color: '#fff3d6', toneMapped: false }));
  private glow = new Sprite(new SpriteMaterial({ map: glowTexture(), blending: AdditiveBlending, depthTest: false, depthWrite: false, toneMapped: false }));
  private cutMap?: DataTexture;
  private shadowKey = '';
  private phase = 0.7;
  private lastFrame = 0;
  private reach = 1; // how far the lamp travels inward
  private inward = new Vector3(0, 0, -1); // direction of the deepest area, at depth 1
  private hovering = false; // the lamp waits while the pointer is on it
  private sample?: Sample;
  private size = new Vector2();

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); // 3x phones would shade 2.25x more pixels
    this.renderer.setClearColor(new Color('#0b1317'));
    this.renderer.autoClear = false;
    this.renderer.toneMapping = NeutralToneMapping; // rolls off overexposed lighting instead of clipping it
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;     // a point light needs six passes, so only redraw on change
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.light.castShadow = true;
    this.light.shadow.mapSize.set(1024, 1024);
    this.light.shadow.camera.near = 0.02;
    this.light.shadow.camera.far = 12;
    this.light.shadow.bias = -0.002;
    this.light.shadow.normalBias = 0.012;
    this.light.shadow.radius = 4;
    this.glow.scale.setScalar(0.09); // only marks the lamp; it must not look like light on the surface
    this.bulb.add(this.glow);
    this.inspect.side = DoubleSide;
    this.inspect.uniforms.uAmbient.value = AMBIENT;
    this.inspect.uniforms.uLampSize.value = LAMP_SIZE;
    // Same falloff for MeshStandardMaterial: change one line of three.js's light code.
    const from = 'max( pow( lightDistance, decayExponent ), 0.01 )';
    if (!ShaderChunk.lights_pars_begin.includes(from)) throw new Error('three.js light code changed');
    this.standard.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <lights_pars_begin>',
        ShaderChunk.lights_pars_begin.replace(from, `( lightDistance * lightDistance + ${(LAMP_SIZE ** 2).toFixed(4)} )`));
    };
    this.mesh.frustumCulled = this.cloud.frustumCulled = false;
    this.scene.add(this.mesh, this.cloud, this.light, this.bulb, new AmbientLight(0xffffff, AMBIENT * Math.PI));
    this.light.position.set(0.18, 0.13, -0.4);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.minDistance = 0.1;
    this.controls.maxDistance = 12;
    this.setupLightDrag();
  }

  setSample(s: Sample) {
    this.sample = s;
    const u = this.inspect.uniforms;
    u.uInput.value = s.input;
    u.uAlbedo.value = s.albedo;
    u.uMask.value = s.mask;
    const logs = Array.from(s.depth.data).filter((z) => z > 0).map(Math.log).sort((a, b) => a - b);
    u.uRange.value.set(logs[Math.floor(logs.length * 0.02)], logs[Math.floor(logs.length * 0.98)]);
    const far = Math.exp(logs[Math.floor(logs.length * 0.97)]);
    const { width, height, data } = s.depth;
    let su = 0, sv = 0, n = 0;
    data.forEach((z, i) => { if (z >= far) { su += (i % width) + 0.5; sv += Math.floor(i / width) + 0.5; n++; } });
    this.inward.set(...backproject(su / n / width, sv / n / height, 1, s.meta.intrinsics));
    this.reach = far * 0.72;
    this.standard.map = s.albedo;
    this.camera.setIntrinsics(s.meta.intrinsics);
    this.rebuild();
    this.standard.needsUpdate = true;
    this.home();
  }

  /** Automatic path: in and out along the ray to the deepest area, with a small circle around it. */
  placeLamp(a: number) {
    const z = 0.2 + (this.reach - 0.2) * (0.5 - 0.5 * Math.cos(a));
    this.light.position.copy(this.inward).multiplyScalar(z);
    this.light.position.x += 0.1 * z * Math.cos(a * 3);
    this.light.position.y += 0.1 * z * Math.sin(a * 3);
  }

  /** Jump to the entrance (0) or deep inside (1). */
  lampTo(inside: number) {
    this.sweep = false;
    this.phase = inside * Math.PI;
    this.placeLamp(this.phase);
    this.onLightMove?.();
  }

  /** Opening view: slightly to the side, so the depth is visible at once. */
  angled() {
    this.controls.target.set(0, 0, -1.15);
    this.camera.position.set(0.4, 0.2, 0.1);
    this.controls.update();
  }

  /** Rebuild the vertex and index buffers. Called only when the shape changes, never per frame. */
  rebuild() {
    if (!this.sample) return;
    const t0 = performance.now();
    const s = buildSurface(this.sample.depth, this.sample.meta.intrinsics, this);
    this.geometry.dispose(); // free the old GPU buffers
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(s.positions, 3));
    g.setAttribute('uv', new BufferAttribute(s.uvs, 2));
    g.setAttribute('aDepth', new BufferAttribute(s.depths, 1));
    g.setIndex(new BufferAttribute(s.indices, 1));
    g.computeVertexNormals(); // area-weighted mean of the adjacent triangle normals
    smoothNormals(g, Math.ceil((this.sample.depth.width - 1) / this.stride) + 1, Math.round(6 / this.stride));
    this.geometry = this.mesh.geometry = g;
    // Points use every valid vertex once; reusing the triangle index would draw each about six times.
    const cloud = new BufferGeometry();
    for (const n of ['position', 'uv', 'aDepth', 'normal']) cloud.setAttribute(n, g.getAttribute(n));
    this.cloud.geometry = cloud;
    this.cut = s.cut;
    this.updateCutMap();
    this.shadowKey = '';
    this.validPoints = s.depths.reduce((n, z) => n + (z > 0 ? 1 : 0), 0);
    this.lastBuildMs = performance.now() - t0;
  }

  private updateCutMap() {
    const d = this.sample!.depth;
    const keep = buildCutMap(d, this.maxJump);
    const rgba = new Uint8Array(keep.length * 4);
    for (let y = 0; y < d.height; y++) for (let x = 0; x < d.width; x++) { // texture rows start at the bottom
      rgba.fill(keep[y * d.width + x], ((d.height - 1 - y) * d.width + x) * 4, ((d.height - 1 - y) * d.width + x) * 4 + 4);
    }
    this.cutMap?.dispose();
    this.cutMap = new DataTexture(rgba, d.width, d.height);
    this.cutMap.minFilter = this.cutMap.magFilter = LinearFilter;
    this.cutMap.needsUpdate = true;
    this.standard.alphaMap = this.inspect.uniforms.uCut.value = this.cutMap;
  }

  /** Put the camera back where the photo was taken: the origin, looking along -z. */
  home() {
    this.controls.target.set(0, 0, -1);
    this.camera.position.set(0, 0, 0);
    this.controls.update();
    // OrbitControls keeps a tiny leftover from damping, so set the pose again.
    this.camera.position.set(0, 0, 0);
    this.camera.quaternion.identity();
  }

  get stats() {
    const g = this.geometry;
    return this.points
      ? { count: this.validPoints, triangles: false }
      : { count: (g.index?.count ?? 0) / 3, triangles: true };
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h || (w === this.size.x && h === this.size.y)) return;
    this.size.set(w, h);
    this.renderer.setSize(w, h, false);
  }

  render() {
    this.resize();
    this.controls.update();
    const { x: w, y: h } = this.size;
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    if (this.sweep && !this.hovering && this.mode === 'relit') {
      const a = (this.phase += dt * 0.7);
      this.placeLamp(a);
      this.onLightMove?.();
    }
    const key = `${this.light.position.toArray()}`;
    if (key !== this.shadowKey && this.mode === 'relit' && !this.points) {
      this.shadowKey = key;
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.renderer.setScissorTest(false);
    this.renderer.clear();
    const u = this.inspect.uniforms;
    this.light.intensity = this.intensity * Math.PI; // Lambert divides by pi, so 1 means "albedo at distance 1"
    u.uLight.value.copy(this.light.position);
    u.uIntensity.value = this.intensity;
    this.bulb.position.copy(this.light.position);

    if (this.compare) {
      const half = Math.floor(w / 2);
      this.renderer.setScissorTest(true);
      this.draw(0, half, h, 'input');
      this.draw(half, w - half, h, this.mode);
    } else this.draw(0, w, h, this.mode);
  }

  private draw(x: number, w: number, h: number, mode: Mode) {
    this.renderer.setViewport(x, 0, w, h);
    if (this.compare) this.renderer.setScissor(x, 0, w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const u = this.inspect.uniforms;
    u.uMode.value = MODES[mode];
    const n = this.sample?.depth.width ?? 1;
    u.uPointSize.value = ((Math.min(w, h) * this.renderer.getPixelRatio()) / n) * this.stride * 0.9 * this.camera.zoom;
    this.mesh.visible = !this.points;
    this.cloud.visible = this.points;
    this.mesh.material = (mode === 'relit' ? this.standard : this.inspect) as MeshStandardMaterial;
    this.bulb.visible = mode === 'relit';
    this.renderer.render(this.scene, this.camera);
  }

  /** Screen position of the lamp in the lit view, clamped to the edge when it is out of sight. */
  lamp(): LampMarker {
    const x0 = this.compare ? Math.floor(this.size.x / 2) : 0;
    const w = this.size.x - x0, h = this.size.y;
    const local = this.light.position.clone().applyMatrix4(this.camera.matrixWorldInverse);
    const behind = local.z > -this.camera.near;
    const p = local.applyMatrix4(this.camera.projectionMatrix);
    let x = p.x, y = p.y;
    if (behind) { x = -x; y = -y; }
    const inside = !behind && Math.abs(x) < 0.96 && Math.abs(y) < 0.94;
    if (!inside) { const m = Math.max(Math.abs(x) / 0.86, Math.abs(y) / 0.82, 1e-6); x /= m; y /= m; }
    return { x: x0 + ((x + 1) / 2) * w, y: ((1 - y) / 2) * h, inside, angle: Math.atan2(-y, x) };
  }

  set roughness(v: number) { this.standard.roughness = v; }
  get roughness() { return this.standard.roughness; }

  /** Drag the bulb in the plane that faces the camera. */
  private setupLightDrag() {
    const ray = new Raycaster();
    const plane = new Plane();
    const offset = new Vector3();
    const hit = new Vector3();
    let dragging = false;

    const aim = (e: PointerEvent) => {
      const r = this.canvas.getBoundingClientRect();
      let x = e.clientX - r.left;
      let w = r.width;
      if (this.compare) { w /= 2; x -= w; } // the lit view is the right half
      this.camera.aspect = w / r.height;
      this.camera.updateProjectionMatrix();
      ray.setFromCamera(new Vector2((x / w) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.camera);
    };
    const over = () => this.mode === 'relit' && ray.ray.distanceToPoint(this.light.position) < Math.max(0.05, this.camera.position.distanceTo(this.light.position) * 0.06);

    // capture phase: runs before OrbitControls sees the event
    this.canvas.addEventListener('pointerdown', (e) => {
      aim(e);
      if (e.button !== 0 || !over()) return;
      plane.setFromNormalAndCoplanarPoint(this.camera.getWorldDirection(new Vector3()), this.light.position);
      if (!ray.ray.intersectPlane(plane, hit)) return;
      offset.copy(this.light.position).sub(hit);
      dragging = true;
      this.sweep = false;
      this.onLightMove?.();
      this.controls.enabled = false;
      this.canvas.setPointerCapture(e.pointerId);
    }, true);
    this.canvas.addEventListener('pointermove', (e) => {
      aim(e);
      if (!dragging) {
        this.hovering = e.pointerType === 'mouse' && over();
        this.canvas.classList.toggle('on-light', this.hovering);
        return;
      }
      if (ray.ray.intersectPlane(plane, hit)) {
        this.light.position.copy(hit.add(offset)).clamp(new Vector3(-1.5, -1.5, -4), new Vector3(1.5, 1.5, 1));
        this.onLightMove?.();
      }
    });
    const end = () => { dragging = false; this.controls.enabled = true; };
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);
  }
}
