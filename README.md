# SEAMLESS 3D Viewer

A web viewer that rebuilds one endoscopy photo as a 3D surface and shines a virtual lamp on it. The lamp lights the tissue's own color (albedo), with the original lighting and highlights reduced.

**[Open the viewer](https://mkwak13.github.io/seamless-3d-viewer/)**

![The virtual lamp placed deep inside](docs/screenshot-inside.png)

Depth, albedo and the specular mask come from the inference code and trained weights of [SEAMLESS](https://github.com/mkwak13/SEAMLESS), my research project (under review).

## Features

- Mesh and point cloud, back-projected from the depth map with `fx, fy, cx, cy`
- Switch between photo, albedo, depth and specular mask (hand-written GLSL)
- A virtual lamp you can drag, with intensity, roughness and shadows, side by side with the photo
- Controls for depth exaggeration, edge cutting and mesh spacing, plus an FPS counter

## Run

```bash
npm install
npm run dev
npm test                          # unit tests for coordinates and mesh
npm run build && npm run verify   # pixel comparison with the photo (needs Chrome)
```

## Code

| File | Role |
|---|---|
| `src/camera.ts` | Camera with an off-center projection matrix built from `fx, fy, cx, cy` |
| `src/geometry.ts` | Back-projection, triangles, cutting at depth edges |
| `src/shader.ts` | Shader for textures, depth colors and specular highlighting |
| `src/viewer.ts` | Scene, lighting, rendering, lamp dragging |
| `tools/prepare_assets.py` | Runs SEAMLESS and writes the files the viewer loads |

Depth is loaded as a Float32 binary, because a browser canvas reduces a 16-bit PNG to 8 bits.

## Processing for display

The viewer does not show raw SEAMLESS output. These steps are for display and are not research results.

- **Depth**: a bilateral filter on log depth removes small ripples that lighting would exaggerate, while keeping large edges. The normals used for lighting are also averaged with their neighbors.
- **Albedo**: the network output is 288x288. Fine detail is taken from the brightness of the photo, and leftover highlights are filled with nearby color. The albedo therefore looks sharper here than the network output.

## Performance

- Vertex buffers are rebuilt only when the shape changes. Each frame updates only uniforms.
- A point light needs six passes for its shadow, so the shadow is redrawn only when the lamp or the shape changes.
- The device pixel ratio is capped at 2.

Measured on an NVIDIA GeForce RTX 2070 (Windows) in a Chromium-based browser, with a 664x768 canvas and a moving lamp, so the shadow is redrawn every frame. FPS is limited by the 60 Hz display.

| Mesh spacing | Triangles | FPS | Render time per frame | Mesh rebuild |
|---|---|---|---|---|
| 1 px | 160,604 | 60 | 2.3 ms | 126 ms |
| 2 px | 40,452 | 59 | 2.0 ms | 31 ms |
| 4 px | 10,140 | 59 | 1.9 ms | 25 ms |

## Checking the back-projection

The surface is rendered at 528x528 from the original camera position and compared with the input photo. "Best shift" is the offset, searched up to 3 pixels in each direction, that gives the smallest error. Run `npm run verify` to reproduce the table.

| Frame | Setting | Mean absolute error (0-255) | PSNR (dB) | Screen covered | Best shift (px) |
|---|---|---|---|---|---|
| 1 | Default | 1.33 | 42.6 | 96.6% | 0, 0 |
| 2 | Default | 0.96 | 42.6 | 95.5% | 0, 0 |
| 3 | Default | 1.66 | 39.8 | 95.6% | 0, 0 |
| 1 | Control: cx moved by 2 px | 5.53 | 26.6 | 96.4% | -2, 0 |
| 2 | Control: cx moved by 2 px | 4.53 | 30.5 | 95.4% | -2, 0 |
| 3 | Control: cx moved by 2 px | 6.90 | 27.0 | 95.5% | -2, 0 |

![Input, render, and difference (8x)](docs/reprojection-1.png)

- Errors are computed only where the surface is drawn. The rest is outside the endoscope's field of view or was cut at a depth edge. The comparison uses the photo without the display processing above.
- This checks the coordinate conversion and the projection matrix. **It does not show that the depth is accurate**: a point that slides along its viewing ray stays on the same pixel. Doubling the depth exaggeration changes PSNR by no more than 0.1 dB.

## Limitations

- Depth is relative, with the median set to 1. It is not a real distance.
- HyperKvasir provides no camera parameters. The viewer uses the mean C3VD values used to train SEAMLESS, and these frames are not undistorted, so the 3D shape is approximate.
- Only direct light is computed. Without light bouncing between the walls, contrast is stronger than in reality. The falloff, `1 / (d² + 0.3²)`, includes a lamp size so that nearby walls do not blow out.
- Some of the original lighting remains in the albedo, and the mask also picks up some sharp edges.
- FPS has not been measured on a phone. The mobile layout was checked only in a 390x844 emulated viewport.
- Not for medical use.

## Use of AI tools

The code, the tests and the first draft of this document were written with an AI coding tool (Claude). The underlying SEAMLESS research is my own. The numbers in the back-projection table come from running `npm run verify`.

## Data and license

Images: HyperKvasir (Borgli et al., *Scientific Data* 7, 283, 2020, [doi:10.1038/s41597-020-00622-y](https://doi.org/10.1038/s41597-020-00622-y)), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). They were cropped to a square, depth, albedo and mask were estimated with SEAMLESS, and the display processing above was applied. Original file names are in each `meta.json`.

SEAMLESS code is not included here. It has its own license, which allows non-commercial use only.
