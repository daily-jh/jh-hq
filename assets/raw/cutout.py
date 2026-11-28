"""White-background -> transparent PNG cutout for the Sylvanian-style avatars.

Flood-fill from the border over near-white pixels (so white fur / white shirts
inside the figure survive), keep the figure's interior fully opaque, soft-matte
only the silhouette band, then unpremultiply the white fringe.
Trims to the figure and saves a compact PNG.
"""
import numpy as np
from PIL import Image
from scipy import ndimage

BG = 254.0        # measured border background value (253-255 uniform)
T_NEAR = 9        # this close to BG counts as background for the flood fill
T_FULL = 16       # at/above this colour distance the pixel is fully opaque
T_ZERO = 3        # at/below this colour distance the pixel is fully transparent


def cutout(src, dst, max_h=420):
    a = np.asarray(Image.open(src).convert("RGB")).astype(np.float32)
    diff = np.abs(a - BG).max(axis=2)

    # background = near-white pixels connected to the image border
    near = diff <= T_NEAR
    lab, _ = ndimage.label(near)
    border = set(lab[0, :]) | set(lab[-1, :]) | set(lab[:, 0]) | set(lab[:, -1])
    border.discard(0)
    bg = np.isin(lab, list(border))
    figure = ~bg
    # fill enclosed holes (white shirt, gaps between arms and body) into the figure
    figure = ndimage.binary_fill_holes(figure)

    alpha = np.clip((diff - T_ZERO) / (T_FULL - T_ZERO), 0.0, 1.0)
    # the solid interior is opaque no matter how white it is
    interior = ndimage.binary_erosion(figure, iterations=3)
    interior = ndimage.binary_fill_holes(interior)
    alpha = np.where(interior, 1.0, alpha)
    # pure background stays fully transparent
    alpha[bg & (diff < 6)] = 0.0
    alpha = np.where(alpha < 0.04, 0.0, alpha)
    alpha = np.where(alpha > 0.97, 1.0, alpha)

    # soften the silhouette band a touch so the edge isn't stair-stepped
    blur = ndimage.gaussian_filter(alpha, 0.5)
    band = figure & ~interior & (diff < T_FULL + 8)
    alpha = np.where(band, np.maximum(alpha, blur * 0.9), alpha)
    alpha = np.clip(alpha, 0.0, 1.0)

    # unpremultiply the white fringe on semi-transparent edge pixels only
    al = alpha[..., None]
    soft = alpha < 0.95
    col = a.copy()
    with np.errstate(divide="ignore", invalid="ignore"):
        fix = (a - (1.0 - al) * BG) / np.maximum(al, 0.05)
    col[soft] = np.clip(fix, 0, 255)[soft]

    out = np.dstack([col, alpha * 255.0]).astype(np.uint8)
    img = Image.fromarray(out, "RGBA")

    bbox = img.getbbox()
    if bbox:
        pad = 6
        bbox = (max(0, bbox[0] - pad), max(0, bbox[1] - pad),
                min(img.width, bbox[2] + pad), min(img.height, bbox[3] + pad))
        img = img.crop(bbox)
    if img.height > max_h:
        w = round(img.width * max_h / img.height)
        img = img.resize((w, max_h), Image.LANCZOS)
    img.save(dst, optimize=True)
    return img.size


if __name__ == "__main__":
    for name in ["jihun", "pickle1", "pickle2", "claude", "gpt"]:
        print(name, cutout(f"{name}.png", f"../avatar-{name}.png"))
