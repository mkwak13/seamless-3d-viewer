"""Run SEAMLESS on HyperKvasir frames and write the files the viewer loads.

    python tools/prepare_assets.py --seamless <SEAMLESS repo> --weights <weights_19 folder> \
        --out public/samples polyp-fold=path/to/frame.jpg [more id=path ...]

Per sample: input.jpg, albedo.jpg, mask.png (grey), depth.bin, meta.json.
depth.bin is little-endian float32, row by row, divided by its median. Negative values mark pixels
outside the endoscope's field of view (the magnitude is still the predicted depth).

Two steps are display processing, not SEAMLESS output:
- depth: an edge-preserving (bilateral) filter on log depth removes ripples that relighting exaggerates.
- albedo: the network works at 288 px. Fine detail is taken from the full-size photo, and highlights are
  filled in from their surroundings. A 16-bit PNG was not used because a browser canvas decodes PNG to 8 bits.
"""
import argparse, json, os, sys
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

p = argparse.ArgumentParser()
p.add_argument("--seamless", required=True)
p.add_argument("--weights", required=True)
p.add_argument("--out", required=True)
p.add_argument("samples", nargs="+", help="id=image")
a = p.parse_args()
sys.path.insert(0, a.seamless)
from inference import load_model, preprocess_image, infer_depth  # noqa: E402

# mean C3VD intrinsics normalised by image size, copied from datasets/HK_dataset.py
K = dict(fx=0.6423119966210151, fy=0.6401273085242651, cx=0.4824200466376491, cy=0.5298353978680292)


def field_of_view(img, size):
    """True inside the endoscope image: dark areas connected to a corner are removed."""
    dark = Image.fromarray(((np.asarray(img).max(2) < 28) * 255).astype(np.uint8)).filter(ImageFilter.MedianFilter(5))
    w, h = dark.size
    for c in ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)):
        if dark.getpixel(c) == 255:
            ImageDraw.floodfill(dark, c, 128)
    outside = Image.fromarray(((np.asarray(dark) == 128) * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(2 * (w // 90) + 1))
    return np.asarray(outside.resize(size, Image.NEAREST)) == 0


def smooth_depth(z):
    """Bilateral filter on log depth: averages small ripples, keeps steps between folds."""
    l = np.log(z).astype(np.float32)
    for _ in range(4):
        l = cv2.bilateralFilter(l, 0, sigmaColor=0.06, sigmaSpace=4.5, borderType=cv2.BORDER_REPLICATE)
    return np.exp(l)


def full_size_albedo(photo, albedo, mask):
    """Low frequencies from the predicted albedo, detail from the photo, highlights inpainted."""
    n = photo.shape[0]
    up = lambda t: cv2.resize(t, (n, n), interpolation=cv2.INTER_CUBIC)
    lum = photo.mean(2)
    # highlights: brighter than their surroundings and either flagged by the network or nearly white
    local = lum - cv2.GaussianBlur(lum, (0, 0), n * 0.02)
    flagged = cv2.resize(mask, (n, n)) > 0.3
    spec = ((local > 0.05) & (flagged | (photo.min(2) > 0.75)) | (local > 0.16)).astype(np.uint8)
    spec = cv2.dilate(spec, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (n // 90 | 1,) * 2))
    fill = lambda t: cv2.inpaint((np.clip(t, 0, 1) * 255).astype(np.uint8), spec, n // 100, cv2.INPAINT_TELEA).astype(np.float32) / 255
    clean = fill(photo)
    s = n / albedo.shape[0] * 1.6
    base = cv2.GaussianBlur(fill(up(albedo)), (0, 0), s)
    grey = cv2.bilateralFilter(clean.mean(2), 0, 0.03, 1.5)  # brightness only: colour noise in dark areas would be amplified
    detail = (grey + 0.06) / (cv2.GaussianBlur(grey, (0, 0), s) + 0.06)
    return np.clip(base * np.clip(detail, 0.6, 1.4)[..., None], 0, 1)


model = load_model(a.weights)
ids = []
for item in a.samples:
    sid, path = item.split("=", 1)
    img = Image.open(path).convert("RGB")
    w, h = img.size
    s = min(w, h)
    img = img.crop(((w - s) // 2, (h - s) // 2, (w - s) // 2 + s, (h - s) // 2 + s))
    x, _ = preprocess_image(img, model.feed_height, model.feed_width)
    r = infer_depth(model, x)
    depth = r["pred_depth"].astype(np.float32)
    ok = field_of_view(img, depth.shape[::-1])
    depth = smooth_depth(depth)
    depth = (depth / np.median(depth[ok]) * np.where(ok, 1, -1)).astype("<f4")
    albedo = full_size_albedo(np.asarray(img, np.float32) / 255, r["albedo"], r["spec_mask"])
    out = os.path.join(a.out, sid)
    os.makedirs(out, exist_ok=True)
    depth.tofile(os.path.join(out, "depth.bin"))
    img.save(os.path.join(out, "input.jpg"), quality=93, subsampling=0)
    to8 = lambda t: (np.clip(t, 0, 1) * 255).round().astype(np.uint8)
    Image.fromarray(to8(albedo)).save(os.path.join(out, "albedo.jpg"), quality=93, subsampling=0)
    Image.fromarray(to8(r["spec_mask"])).save(os.path.join(out, "mask.png"), optimize=True)
    json.dump({
        "id": sid,
        "sourceFile": os.path.basename(path),
        "preprocess": "centre crop to a square; not undistorted; depth smoothed (bilateral), albedo detail from the photo",
        "depth": {"width": depth.shape[1], "height": depth.shape[0]},
        "intrinsics": K,
    }, open(os.path.join(out, "meta.json"), "w"), ensure_ascii=False, indent=2)
    ids.append(sid)
    v = depth[ok]
    print(sid, img.size, "valid %.3f" % ok.mean(), "depth p0/p2/p50/p98/p100", np.percentile(v, [0, 2, 50, 98, 100]).round(3))
json.dump(ids, open(os.path.join(a.out, "index.json"), "w"))
