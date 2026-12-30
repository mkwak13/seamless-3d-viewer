/** Interface text that depends on state. Fixed text is in index.html. */
export const text = {
  relit: 'Relit',
  input: 'Photo',
  albedo: 'Albedo',
  depth: 'Depth',
  mask: 'Specular',
  mesh: 'Mesh',
  points: 'Points',
  lx: 'Left / right',
  ly: 'Up / down',
  lz: 'Forward / back',
  intensity: 'Intensity',
  roughness: 'Roughness',
  exaggeration: 'Depth exaggeration',
  jump: 'Edge cut threshold',
  stride: 'Mesh spacing',
  noteInput: 'The photo as captured. The scope light and its reflections are baked into the color.',
  noteAlbedo: 'Surface color (albedo) separated by SEAMLESS, with the original light and highlights reduced.',
  noteDepth: 'Brighter is nearer. Lines join points of equal depth.',
  noteMask: 'Areas SEAMLESS marks as specular reflection. Some sharp edges are included too.',
  noteRelit: 'The light in the photo is reduced and a virtual lamp shines instead.',
} as const;
export type Key = keyof typeof text;
