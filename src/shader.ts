import { Color, ShaderMaterial, Vector2, Vector3 } from 'three';

export const MODES = { input: 0, albedo: 1, depth: 2, mask: 3, relit: 4 } as const;
export type Mode = keyof typeof MODES;

/** Hand-written GLSL for everything that is not physically lit, for both the mesh and the points. */
export function createInspectMaterial() {
  return new ShaderMaterial({
    uniforms: {
      uInput: { value: null }, uAlbedo: { value: null }, uMask: { value: null }, uCut: { value: null },
      uMode: { value: 0 },
      uRange: { value: new Vector2(0, 1) },      // near and far, as log depth
      uPointSize: { value: 1 },                  // size of one pixel's footprint, in screen pixels at depth 1
      uHighlight: { value: new Color('#4fd1dc') },
      uLight: { value: new Vector3() }, uIntensity: { value: 1 }, uAmbient: { value: 0.1 }, uLampSize: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute float aDepth;
      uniform float uPointSize;
      varying vec2 vUv;
      varying float vDepth;
      varying vec3 vWorld;
      varying vec3 vNormalW;
      void main() {
        vUv = uv;
        vDepth = aDepth;
        vWorld = position;             // the surface sits at the origin: local = world
        vNormalW = normal;
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * view;
        gl_PointSize = max(1.0, uPointSize * -position.z / -view.z);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uInput, uAlbedo, uMask, uCut;
      uniform int uMode;
      uniform vec2 uRange;
      uniform vec3 uHighlight, uLight;
      uniform float uIntensity, uAmbient, uLampSize;
      varying vec2 vUv;
      varying float vDepth;
      varying vec3 vWorld;
      varying vec3 vNormalW;

      // near = coral, far = deep blue; written in linear light
      vec3 ramp(float t) {
        vec3 a = vec3(0.98, 0.80, 0.55), b = vec3(0.70, 0.09, 0.03), c = vec3(0.10, 0.03, 0.18), d = vec3(0.005, 0.012, 0.05);
        t = clamp(t, 0.0, 1.0) * 3.0;
        return t < 1.0 ? mix(a, b, t) : t < 2.0 ? mix(b, c, t - 1.0) : mix(c, d, t - 2.0);
      }

      void main() {
        if (texture2D(uCut, vUv).r < 0.5) discard;                          // smooth edge, see buildCutMap
        vec3 color;
        if (uMode == 0) color = texture2D(uInput, vUv).rgb;
        else if (uMode == 1) color = texture2D(uAlbedo, vUv).rgb;
        else if (uMode == 2) {
          float t = (log(abs(vDepth)) - uRange.x) / (uRange.y - uRange.x);
          float band = abs(fract(t * 12.0) - 0.5) / fwidth(t * 12.0);      // iso-depth lines
          color = ramp(t) * mix(0.55, 1.0, smoothstep(0.4, 1.2, band));
        } else if (uMode == 3) {
          float gray = dot(texture2D(uInput, vUv).rgb, vec3(0.2126, 0.7152, 0.0722));
          color = mix(vec3(gray * 0.35), uHighlight, texture2D(uMask, vUv).r);
        } else {                                                            // Lambert, used by the points
          vec3 L = uLight - vWorld;
          float d = length(L);
          float diffuse = max(dot(normalize(vNormalW), L / d), 0.0) * uIntensity / (d * d + uLampSize * uLampSize);
          color = texture2D(uAlbedo, vUv).rgb * (uAmbient + diffuse);
        }
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}
