import { SRGBColorSpace, NoColorSpace, Texture, TextureLoader } from 'three';
import type { Intrinsics } from './camera';
import type { DepthMap } from './geometry';

export interface SampleMeta {
  id: string;
  sourceFile: string;
  depth: { width: number; height: number };
  intrinsics: Intrinsics;
}
export interface Sample { meta: SampleMeta; depth: DepthMap; input: Texture; albedo: Texture; mask: Texture }

declare global { interface Window { __INLINE__?: Record<string, string> } }

/** The single-file preview build embeds the files as data URLs. */
const url = (p: string) => window.__INLINE__?.[p] ?? `${import.meta.env.BASE_URL}samples/${p}`;

async function get(p: string) {
  // Sandboxed previews block fetch(), even for data URLs, so embedded files are decoded directly.
  const inline = window.__INLINE__?.[p];
  if (inline) return new Response(Uint8Array.from(atob(inline.slice(inline.indexOf(',') + 1)), (c) => c.charCodeAt(0)));
  const r = await fetch(url(p));
  if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`);
  return r;
}

export const loadIndex = async (): Promise<string[]> => (await get('index.json')).json();

export async function loadSample(id: string): Promise<Sample> {
  const meta: SampleMeta = await (await get(`${id}/meta.json`)).json();
  const tex = async (name: string, color: boolean) => {
    const t = await new TextureLoader().loadAsync(url(`${id}/${name}`));
    t.colorSpace = color ? SRGBColorSpace : NoColorSpace; // the mask is data, not a colour
    t.anisotropy = 4;
    return t;
  };
  const [buf, input, albedo, mask] = await Promise.all([
    get(`${id}/depth.bin`).then((r) => r.arrayBuffer()),
    tex('input.jpg', true), tex('albedo.jpg', true), tex('mask.png', false),
  ]);
  const data = new Float32Array(buf);
  const { width, height } = meta.depth;
  if (data.length !== width * height) throw new Error(`${id}: depth.bin has ${data.length} values, expected ${width * height}`);
  return { meta, depth: { data, width, height }, input, albedo, mask };
}
