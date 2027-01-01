#!/usr/bin/env python3
"""
Proprietary and Confidential
Copyright (c) 2026-2027 Farouk Benkhelifa. All rights reserved.

Generates every launcher asset for Vocab Deck from one master image in a
single pass.

Outputs (under android/app/src/main/res):
  - mipmap-{ldpi,mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/ic_launcher.png
                                                              legacy icon
  - mipmap-{ldpi,mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/ic_launcher_round.png
                                                              legacy round icon
  - mipmap-{ldpi,mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/ic_launcher_foreground.png
                                                              adaptive foreground
  - mipmap-{ldpi,mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/ic_launcher_background.png
                                                              adaptive background
  - mipmap-{ldpi,mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/ic_launcher_monochrome.png
                                                              themed-icon layer
  - mipmap-anydpi-v26/ic_launcher.xml, ic_launcher_round.xml,
    ic_launcher_monochrome.xml
  - values/ic_launcher_background.xml

Strategy (direct injection, no alpha filtering)
----------------------------------------------
The master image already *is* the finished app icon: a dark navy rounded
square holding a cyan/blue card, a white "VOCAB DECK" card with a gold star
and a blue bookmark.  It is used verbatim.

  1. The white page margin around the artwork is cropped away, so the navy
     artwork bleeds to the very edge of every icon - no white rim.
  2. The four rounded corners of the artwork leave white page pixels behind.
     Those are the *only* white pixels inside the crop and they are replaced
     with the app's navy, so every generated icon is fully opaque and never
     contains a white outline.
  3. The result is resized with LANCZOS to each density.  The resize happens
     once, straight from the 1638px master, so the wordmark strokes are never
     averaged down to invisibility in an intermediate layer.

The adaptive foreground carries the *complete* artwork (navy frame included),
so a launcher that renders the foreground on its own still shows the full
"VOCAB DECK" branding.  The background layer is a flat navy field matching
the artwork, so the icon also looks correct when the launcher scales it.
"""

import os
import sys
from PIL import Image, ImageDraw

ROOT = sys.argv[1] if len(sys.argv) > 1 else os.getcwd()
MASTER = (
    sys.argv[2]
    if len(sys.argv) > 2
    else os.path.join(
        os.environ.get("USERPROFILE", ""),
        "Downloads",
        "Gemini_Generated_Image_00550c82688226ae.jpeg",
    )
)
RES = os.path.join(ROOT, "android", "app", "src", "main", "res")

# The navy of the artwork (sampled from the master) and the colour resource.
NAVY = (21, 29, 66)

DENSITIES = [
    ("ldpi", 36),
    ("mdpi", 48),
    ("hdpi", 72),
    ("xhdpi", 96),
    ("xxhdpi", 144),
    ("xxxhdpi", 192),
]
# Adaptive icons are 108dp; the artwork is drawn to fill that whole canvas
# because it is a complete, self-contained icon.
ADAPTIVE_PX = {
    "ldpi": 81,
    "mdpi": 108,
    "hdpi": 162,
    "xhdpi": 216,
    "xxhdpi": 324,
    "xxxhdpi": 432,
}


def find_artwork_square(img):
    """Locate the artwork square, i.e. the rounded navy icon body.

    The scan starts at the outer edge and walks inwards: the centre of the
    artwork is the white card, so a centre-outward scan would stop too early.
    The white page is detected as "every channel above 245".
    """
    rgb = img.convert("RGB")
    w, h = rgb.size
    px = rgb.load()
    mid_y, mid_x = h // 2, w // 2

    def is_page(x, y):
        r, g, b = px[x, y]
        return r > 245 and g > 245 and b > 245

    left = 0
    while left < mid_x and is_page(left, mid_y):
        left += 1
    right = w - 1
    while right > mid_x and is_page(right, mid_y):
        right -= 1
    top = 0
    while top < mid_y and is_page(mid_x, top):
        top += 1
    bottom = h - 1
    while bottom > mid_y and is_page(mid_x, bottom):
        bottom -= 1

    side = min(right - left + 1, bottom - top + 1)
    return left, top, side


def load_artwork(master_path):
    """Return the full-bleed, fully opaque artwork square.

    The white page margin is cropped away and the white pixels that survive in
    the rounded corners are replaced with navy.  Nothing else is touched: no
    colour masks, no alpha filtering, no transparency anywhere in the result.
    """
    img = Image.open(master_path).convert("RGB")
    left, top, side = find_artwork_square(img)
    print(f"  artwork square at ({left},{top}) size {side}")

    art = img.crop((left, top, left + side, top + side))

    # Replace the white page pixels that survive in the rounded corners with
    # the app navy.
    #
    # The white *card* inside the artwork has bright highlights of its own
    # (247,250,255), so a naive "is this pixel white?" test would chew into
    # the card.  Instead the page is identified *topologically*: flood-fill the
    # white starting from the border of the image.  Only white that is
    # connected to the outside is page; the white card is fully enclosed by
    # the artwork and therefore untouched.
    px = art.load()
    w, h = art.size

    # Binary mask of the white page.
    page_mask = Image.new("L", (w, h), 0)
    page_px = page_mask.load()
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            if r > 238 and g > 238 and b > 238:
                page_px[x, y] = 255

    # Flood-fill from every border corner; anything reached is page.
    # A single seed is not enough: the page survives in all four rounded
    # corners, and floodfill does not wrap around to the other corners.
    filled = page_mask.copy()
    for seed in ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)):
        if filled.getpixel(seed) == 255:
            ImageDraw.floodfill(filled, seed, 128)
    # The filled region is 128; the card's white stayed 255 (it was never
    # connected to the outside).  Keep only the reached page.
    reached = filled.point(lambda v: 255 if v == 128 else 0)

    replaced = 0
    for y in range(h):
        for x in range(w):
            if reached.getpixel((x, y)):
                px[x, y] = NAVY
                replaced += 1
    print(f"  replaced {replaced} page pixels with navy")

    return art


def circle_mask(size):
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size - 1, size - 1), fill=255)
    return mask


def build_monochrome(art, canvas):
    """Silhouette of the complete artwork for Android 13 themed icons.

    The themed icon needs one solid shape.  The artwork's rounded-square
    outline is exactly that shape, so it is traced from the master itself.
    """
    mask = Image.new("L", (canvas, canvas), 0)
    # The master's artwork is a rounded square; reproduce that silhouette.
    radius = int(canvas * 0.20)
    ImageDraw.Draw(mask).rounded_rectangle(
        (0, 0, canvas - 1, canvas - 1), radius=radius, fill=255
    )

    mono = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
    mono.putalpha(mask)
    return mono


def main():
    print(f"master: {MASTER}")
    art = load_artwork(MASTER)

    for density, size in DENSITIES:
        out_dir = os.path.join(RES, f"mipmap-{density}")
        os.makedirs(out_dir, exist_ok=True)

        # Legacy square icon: the artwork is opaque and bleeds to the edge.
        art.resize((size, size), Image.LANCZOS).save(
            os.path.join(out_dir, "ic_launcher.png")
        )

        # Legacy round icon: same artwork, clipped to a circle.
        legacy = art.resize((size, size), Image.LANCZOS).convert("RGBA")
        legacy.putalpha(circle_mask(size))
        legacy.save(os.path.join(out_dir, "ic_launcher_round.png"))

        # Adaptive foreground: the *complete* artwork, scaled to fill the
        # 108dp canvas.  It is never an empty or transparent mask.
        apx = ADAPTIVE_PX[density]
        art.resize((apx, apx), Image.LANCZOS).save(
            os.path.join(out_dir, "ic_launcher_foreground.png")
        )

        # Adaptive background: flat navy, matching the artwork.
        Image.new("RGBA", (apx, apx), NAVY + (255,)).save(
            os.path.join(out_dir, "ic_launcher_background.png")
        )

        # Themed (monochrome) layer.
        build_monochrome(art, apx).save(
            os.path.join(out_dir, "ic_launcher_monochrome.png")
        )
        print(f"  wrote mipmap-{density}: legacy {size}px, adaptive {apx}px")

    # Adaptive icon descriptors.  The foreground is the full artwork and the
    # background is the flat navy colour.
    anydpi = os.path.join(RES, "mipmap-anydpi-v26")
    os.makedirs(anydpi, exist_ok=True)
    adaptive = """<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome" />
</adaptive-icon>
"""
    for name in ("ic_launcher.xml", "ic_launcher_round.xml", "ic_launcher_monochrome.xml"):
        with open(os.path.join(anydpi, name), "w", encoding="utf-8", newline="\n") as fh:
            fh.write(adaptive)
    print("  wrote mipmap-anydpi-v26 descriptors")

    # Background colour resource.
    values = os.path.join(RES, "values")
    os.makedirs(values, exist_ok=True)
    with open(
        os.path.join(values, "ic_launcher_background.xml"),
        "w",
        encoding="utf-8",
        newline="\n",
    ) as fh:
        fh.write(
            '<?xml version="1.0" encoding="utf-8"?>\n'
            "<resources>\n"
            '    <color name="ic_launcher_background">#151D42</color>\n'
            "</resources>\n"
        )
    print("  wrote values/ic_launcher_background.xml")

    # PWA icons reuse the same artwork.
    public_icons = os.path.join(ROOT, "public", "icons")
    os.makedirs(public_icons, exist_ok=True)
    art.resize((512, 512), Image.LANCZOS).save(
        os.path.join(public_icons, "icon-512.png")
    )
    art.resize((192, 192), Image.LANCZOS).save(
        os.path.join(public_icons, "icon-192.png")
    )
    art.resize((180, 180), Image.LANCZOS).save(
        os.path.join(public_icons, "apple-touch-icon.png")
    )
    print("  wrote PWA icons")
    print("done.")


if __name__ == "__main__":
    main()
