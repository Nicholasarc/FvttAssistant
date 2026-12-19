#!/usr/bin/env python
"""Draw a numbered grid over a scene background image for encounter placement.

Usage:
  python grid_preview.py SRC OUT [--grid 150] [--cols 26] [--rows 26] [--width 1400]
                         [--crop C0,C1,R0,R1] [--every 2]
  C0..C1-1 / R0..R1-1 are 1-based cell ranges (original pixel = (cell-1)*grid .. (cell-1)*grid).
  The preview is scaled to --width; cell indices drawn are from the ORIGINAL grid,
  so they line up with Foundry's grid if the scene has no offset.
Requires Pillow (use the python returned by load_workspace_dependencies).
"""
import argparse

from PIL import Image, ImageDraw, ImageFont


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("out")
    ap.add_argument("--grid", type=int, default=150)
    ap.add_argument("--cols", type=int, default=26)
    ap.add_argument("--rows", type=int, default=26)
    ap.add_argument("--width", type=int, default=1400)
    ap.add_argument("--crop", default="", help="C0,C1,R0,R1 (1-based, upper bounds exclusive)")
    ap.add_argument("--every", type=int, default=2, help="label every N rows")
    ap.add_argument("--font", default="C:/Windows/Fonts/arialbd.ttf")
    a = ap.parse_args()

    g = a.grid
    im = Image.open(a.src).convert("RGB")
    if a.crop:
        c0, c1, r0, r1 = [int(x) for x in a.crop.split(",")]
        x0, y0 = (c0 - 1) * g, (r0 - 1) * g
        x1, y1 = (c1 - 1) * g, (r1 - 1) * g
        im = im.crop((x0, y0, x1, y1))
    else:
        c0, c1, r0, r1 = 1, a.cols + 1, 1, a.rows + 1
        x0 = y0 = 0

    scale = a.width / im.width
    out = im.resize((a.width, round(im.height * scale)))
    d = ImageDraw.Draw(out, "RGBA")
    try:
        font = ImageFont.truetype(a.font, 18)
    except Exception:
        font = ImageFont.load_default()

    def sx(cell):
        return round(((cell - 1) * g - x0) * scale)

    def sy(cell):
        return round(((cell - 1) * g - y0) * scale)

    for c in range(c0, c1 + 1):
        x = sx(c)
        d.line([(x, 0), (x, out.height)], fill=(255, 80, 80, 115), width=2)
    for r in range(r0, r1 + 1):
        y = sy(r)
        d.line([(0, y), (out.width, y)], fill=(255, 80, 80, 115), width=2)

    for c in range(c0, c1):
        for r in range(r0, r1, max(1, a.every)):
            x, y = sx(c) + 4, sy(r) + 2
            d.text((x, y), f"{c},{r}", fill=(255, 255, 0, 235), font=font,
                   stroke_width=2, stroke_fill=(0, 0, 0, 230))
    out.save(a.out)
    print(f"saved {a.out} {out.size} (cells cols {c0}..{c1-1}, rows {r0}..{r1-1})")


if __name__ == "__main__":
    main()
