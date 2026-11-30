#!/usr/bin/env python3
"""Draw the app icons. Requires Pillow. The PNGs are committed, so daily updates skip this."""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "icons"
GREEN = "#176344"
CREAM = "#fffdf9"
FONT_CANDIDATES = [
    "/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf",
    "/usr/share/fonts/truetype/croscore/Tinos-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf",
]


def font(size: int) -> ImageFont.ImageFont:
    for path in FONT_CANDIDATES:
        if Path(path).is_file():
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def draw_icon(size: int) -> Image.Image:
    image = Image.new("RGB", (size, size), GREEN)
    draw = ImageDraw.Draw(image)
    margin = int(size * 0.18)
    top = int(size * 0.22)
    bottom = int(size * 0.66)
    radius = int(size * 0.12)
    draw.rounded_rectangle((margin, top, size - margin, bottom), radius=radius, fill=CREAM)
    tail_top = bottom - int(size * 0.02)
    draw.polygon(
        [
            (int(size * 0.32), tail_top),
            (int(size * 0.30), int(size * 0.78)),
            (int(size * 0.50), tail_top),
        ],
        fill=CREAM,
    )
    face = font(int(size * 0.28))
    text = "Hi"
    box = draw.textbbox((0, 0), text, font=face)
    text_width = box[2] - box[0]
    text_height = box[3] - box[1]
    x = (size - text_width) / 2 - box[0]
    y = (top + bottom) / 2 - text_height / 2 - box[1]
    draw.text((x, y), text, font=face, fill=GREEN)
    return image


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    master = draw_icon(512)
    master.save(OUT / "icon-512.png", "PNG")
    master.resize((192, 192), Image.Resampling.LANCZOS).save(OUT / "icon-192.png", "PNG")
    master.save(OUT / "icon-maskable-512.png", "PNG")
    print(f"wrote icons in {OUT}")


if __name__ == "__main__":
    main()
