#!/usr/bin/env python3
"""
Proprietary and Confidential
Copyright (c) 2026-2027 Farouk Benkhelifa. All rights reserved.

Generates every launcher asset for Vocab Deck from one master image in a
single pass.

Outputs (under android/app/src/main/res):
  - mipmap-{m,h,xh,xxh,xxxh}dpi/ic_launcher.png             legacy icon
  - mipmap-{m,h,xh,xxh,xxxh}dpi/ic_launcher_round.png       legacy round icon
  - mipmap-{m,h,xh,xxh,xxxh}dpi/ic_launcher_foreground.png  adaptive foreground
  - mipmap-{m,h,xh,xxh,xxxh}dpi/ic_launcher_background.png  adaptive background
  - mipmap-{m,h,xh,xxh,xxxh}dpi/ic_launcher_monochrome.png  themed-icon layer
  - mipmap-anydpi-v26/ic_launcher.xml, ic_launcher_round.xml, ic_launcher_monochrome.xml
  - values/ic_launcher_background.xml

The master artwork is a rounded-square app icon: a dark navy rounded square
holding a blue card behind a white "VOCAB DECK" card with a gold star.

Adaptive icons use a 108dp canvas with a 72dp safe zone, so the artwork is
scaled to 72/108 and centred. The background layer is a flat navy field; the
foreground layer holds the card artwork; the monochrome layer is a solid
silhouette for Android 13+ themed icons.
"""

import os
import sys
from PIL import Image, ImageDraw, ImageFilter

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

NAVY = (22, 34, 74, 255)

DENSITIES = [
    ("ldpi", 36),
    ("mdpi", 48),
    ("hdpi", 72),
    ("xhdpi", 96),
    ("xxhdpi", 144),
    ("xxxhdpi", 192),
]
# Adaptive icons are 108dp; the safe zone is the middle 72dp.
ADAPTIVE_PX = {
    "ldpi": 81,
    "mdpi": 108,
    "hdpi": 162,
    "xhdpi": 216,
    "xxhdpi": 324,
    "xxxhdpi": 432,
}

WORK = 1024  # working resolution for the extracted artwork


def find_dark_square(img):
    """Locate the dark rounded square that forms the app icon body.

    The scan starts at the outer edge and walks inwards: the centre of the
    artwork is the white card, so a centre-outward scan would stop too early.
    """
    rgb = img.convert("RGB")
    w, h = rgb.size
    px = rgb.load()
    mid_y, mid_x = h // 2, w // 2

    def dark(x, y):
        r, g, b = px[x, y]
        return r + g + b < 400

    # The white page surrounds the artwork, so the first dark pixel found
    # while walking in from each edge is the icon's outer boundary.
    left = 0
    while left < mid_x and not dark(left, mid_y):
        left += 1
    right = w - 1
    while right > mid_x and not dark(right, mid_y):
        right -= 1
    top = 0
    while top < mid_y and not dark(mid_x, top):
        top += 1
    bottom = h - 1
    while bottom > mid_y and not dark(mid_x, bottom):
        bottom -= 1

    side = min(right - left, bottom - top)
    return (left, top, side)


def extract_artwork(master_path):
    """Crop the rounded square out of the master and round its corners.

    Returns (full_artwork, card_artwork): the first keeps the navy frame (used
    for the legacy icons), the second holds only the light card artwork (used
    for the adaptive foreground, where the navy comes from the background
    layer instead).
    """
    img = Image.open(master_path).convert("RGB")
    left, top, side = find_dark_square(img)
    print(f"  artwork square at ({left},{top}) size {side}")

    square = img.crop((left, top, left + side, top + side)).resize(
        (WORK, WORK), Image.LANCZOS
    )

    # Round the corners to match the master's own radius (~22% of the side).
    radius = int(WORK * 0.222)
    mask = Image.new("L", (WORK, WORK), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        (0, 0, WORK - 1, WORK - 1), radius=radius, fill=255
    )
    # Convert the crop to RGBA *first* and set the alpha channel from the
    # rounded mask. Pasting an RGB image into an RGBA canvas would keep the
    # canvas' transparent-black RGB values and lose the artwork colours.
    square_rgba = square.convert("RGBA")
    square_rgba.putalpha(mask)
    rounded = square_rgba

    # The adaptive foreground holds the whole card artwork - both cards, the
    # gold star and the "VOCAB DECK" wordmark. The navy frame comes from the
    # background layer instead.
    #
    # Four colour families have to be told apart:
    #   - the white page around the artwork  -> (255,255,255)      sat   0
    #   - the navy rounded square            -> (22,34,74)         sat 180
    #   - the blue card                      -> (5,196,250)        sat 250
    #   - the white card + star              -> (240,245,250)      sat  12
    #
    # Rules, applied per pixel:
    #   * the navy frame is deep blue - blue far above red and green;
    #     the blue card is cyan - its green channel is nearly as high as blue
    #     and its blue channel is bright.
    #   * the white page is pure white; the white card is very slightly
    #     grey/blue. Pure-white pixels are only accepted inside the artwork
    #     square, never in the outer page band.
    #   * the blue card and the white card are both accepted.
    #   * the "VOCAB DECK" wordmark and the shadow under the cards are dark
    #     navy, but they sit *on top of* the white card, so they are accepted
    #     only where the white card already is. This is what keeps the
    #     lettering visible in the adaptive foreground - a plain
    #     "dark pixel" test would also swallow the navy frame.
    r, g, b, a = rounded.split()
    rgb = Image.merge("RGB", (r, g, b))
    sat = rgb.convert("HSV").getchannel("S")
    lum = rgb.convert("L")
    r_ch, g_ch, b_ch = rgb.split()

    sat_data = sat.getdata()
    lum_data = lum.getdata()
    r_data = r_ch.getdata()
    g_data = g_ch.getdata()
    b_data = b_ch.getdata()

    inner = int(WORK * 0.06)
    mask_data = []
    white_mask_data = []
    for idx in range(WORK * WORK):
        rr = r_data[idx]
        gg = g_data[idx]
        bb = b_data[idx]
        ss = sat_data[idx]
        ll = lum_data[idx]

        x = idx % WORK
        y = idx // WORK
        inside = inner <= x < WORK - inner and inner <= y < WORK - inner

        # Navy frame: deep blue, green far below blue, blue not bright.
        is_navy = bb > rr + 40 and gg < bb - 40 and gg < 150 and bb < 200
        # Blue card: cyan - blue clearly above red and green is near blue.
        is_blue_card = bb > rr + 60 and gg > bb - 90 and gg > 120 and bb > 180
        # White card / star: bright, and inside the artwork square. The page
        # reaches the rim of the crop but never the middle, so the "inside"
        # test alone separates the white card from the white page.
        is_white_card = ll > 140 and inside
        # Dark ink: the wordmark, the star's outline and the card shadows.
        is_dark_ink = ll < 110

        keep = is_blue_card or is_white_card
        mask_data.append(255 if keep else 0)
        # Remember where the white card is so the ink on top of it can be
        # rescued in a second pass.
        white_mask_data.append(255 if is_white_card else 0)

    card_mask = Image.new("L", (WORK, WORK))
    card_mask.putdata(mask_data)

    # Second pass: the wordmark and the star's dark outline are painted on the
    # white card, so they were rejected by the rules above. Dilate the white
    # card region and accept dark ink that falls inside it.
    white_mask = Image.new("L", (WORK, WORK))
    white_mask.putdata(white_mask_data)
    # Grow the white region so the ink is surrounded by card pixels.
    white_grown = white_mask.filter(ImageFilter.MaxFilter(9))
    # Ink is only "on the card" if the card is present in the neighbourhood.
    ink_mask = Image.new("L", (WORK, WORK))
    ink_data = []
    for idx in range(WORK * WORK):
        ll = lum_data[idx]
        if ll < 110 and white_grown.getpixel((idx % WORK, idx // WORK)) > 0:
            ink_data.append(255)
        else:
            ink_data.append(0)
    ink_mask.putdata(ink_data)

    card_mask = Image.composite(
        Image.new("L", (WORK, WORK), 255), card_mask, ink_mask
    )

    # Antialias only the *outer* edge of the artwork. A global blur would also
    # soften the wordmark, leaving its strokes semi-transparent - which is what
    # made the lettering disappear from the adaptive foreground in v0.1.0.
    # The blur is therefore restricted to the edge of the *card* artwork, and
    # the ink is restored at full opacity afterwards.
    edge = card_mask.filter(ImageFilter.GaussianBlur(0.8))
    # Restore the ink to full opacity. The dilation has to be wide enough to
    # cover every pixel the blur touched, otherwise the strokes keep a faint
    # halo and the wordmark washes out at small sizes.
    ink_solid = ink_mask.filter(ImageFilter.MaxFilter(7))
    edge = Image.composite(Image.new("L", (WORK, WORK), 255), edge, ink_solid)
    card_mask = edge

    # Keep the artwork's real colours and only *replace* the alpha channel with
    # the card mask. putalpha() alone would leave the RGB at transparent black.
    card = rounded.copy()
    card.putalpha(card_mask)

    return rounded, card


def _fit_to_safe_zone(card_artwork, canvas=432, fill=0.94):
    """Scale the card artwork so it fills the adaptive safe zone.

    The extracted artwork still carries a transparent margin around the cards,
    so naively scaling it to 72/108 leaves the visible artwork noticeably
    smaller than the safe zone allows. Cropping to the artwork's real alpha
    bounds first makes the cards use the space they are entitled to.

    ``fill`` is the fraction of the safe zone the artwork should occupy. It is
    kept just under 1.0 because launchers may mask or zoom the icon slightly.
    """
    bbox = card_artwork.getchannel("A").getbbox()
    if bbox:
        card_artwork = card_artwork.crop(bbox)

    safe = int(canvas * 72 / 108)
    target = int(safe * fill)
    side = max(card_artwork.size)
    # Scale on the longer side so nothing is clipped, then centre.
    scale = target / side
    new_size = (max(1, int(card_artwork.width * scale)), max(1, int(card_artwork.height * scale)))
    scaled = card_artwork.resize(new_size, Image.LANCZOS)

    out = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
    offset = ((canvas - new_size[0]) // 2, (canvas - new_size[1]) // 2)
    out.paste(scaled, offset, scaled)
    return out


def _strengthen_ink(card_artwork):
    """Make the wordmark survive being scaled down to small launcher sizes.

    The "VOCAB DECK" letters are only a couple of pixels wide in the source
    artwork. Downscaling the 1024px master straight to an 81px adaptive layer
    averages each stroke with the white card underneath, which turns the navy
    lettering into pale grey and makes it vanish on the device.

    Two things happen here:

    * every ink pixel is forced to fully opaque navy, so no stroke can be
      left semi-transparent by the antialiasing of the surrounding artwork;
    * the ink is unsharp-masked so the letterforms stay crisp when the image
      is later downsampled to the smaller densities.
    """
    rgba = card_artwork.convert("RGBA")
    px = rgba.load()
    w, h = rgba.size

    # Find the dark-navy ink that sits on the light card.
    ink = Image.new("L", (w, h), 0)
    ink_px = ink.load()
    for y in range(h):
        for x in range(w):
            rr, gg, bb, aa = px[x, y]
            if aa > 10 and rr < 110 and gg < 120 and bb < 150 and bb > rr:
                ink_px[x, y] = 255

    if ink.getbbox() is None:
        return card_artwork

    # Force the ink pixels to solid, saturated navy at full opacity.
    solid = Image.new("RGBA", (w, h), (22, 34, 74, 255))
    out = rgba.copy()
    out.paste(solid, (0, 0), ink)

    # Make the alpha of the ink fully opaque as well, so the strokes never
    # fade into the white card.
    a = out.getchannel("A")
    a = Image.composite(Image.new("L", (w, h), 255), a, ink)
    out.putalpha(a)

    # Unsharp-mask the ink region so the strokes keep their shape when the
    # image is later downsampled to the smaller densities.
    rgb = out.convert("RGB")
    blurred = rgb.filter(ImageFilter.GaussianBlur(1.2))
    sharp = Image.blend(rgb, Image.blend(rgb, blurred, 2.0), 0.85)
    out = Image.merge("RGBA", (*sharp.split(), out.getchannel("A")))
    return out


def build_foreground(card_artwork, canvas=432, fill=0.94):
    """Card artwork scaled into the 72/108 safe zone of a 432px canvas.

    The navy rounded square is *not* included: the adaptive background layer
    already provides that field, so keeping it out avoids a doubled frame and
    gives the artwork more room inside the safe zone.

    The artwork keeps its full branding - both cards, the gold star and the
    "VOCAB DECK" wordmark - so the icon stays recognisable on launchers that
    render the adaptive layers at small sizes.
    """
    return _fit_to_safe_zone(_strengthen_ink(card_artwork), canvas=canvas, fill=fill)


def build_monochrome(card_artwork, canvas=432):
    """Silhouette of the card artwork for Android 13 themed icons.

    The themed icon needs one solid shape, not the internal detail of the
    artwork. The foreground alpha is thickened, then every transparent pixel
    that is fully enclosed by opaque ones is filled, leaving a clean
    "stack of cards" silhouette.
    """
    scaled = _fit_to_safe_zone(card_artwork, canvas=canvas)
    alpha = scaled.getchannel("A")

    # Thicken the alpha so the thin outline of each card survives.
    alpha = alpha.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(1.2))

    # Binary opaque/transparent mask from the alpha.
    solid = alpha.point(lambda v: 255 if v > 96 else 0)

    # Flood-fill the transparent area starting from a border pixel. Whatever
    # stays transparent after the fill is reachable from the outside and must
    # stay transparent; everything else is an interior hole and gets filled.
    outside = solid.copy()
    ImageDraw.floodfill(outside, (0, 0), 128)
    # Pixels that are still 0 were never reached -> interior holes.
    interior = outside.point(lambda v: 255 if v == 0 else 0)

    # Silhouette = the opaque artwork plus the filled interior holes.
    final_alpha = Image.new("L", alpha.size, 0)
    final_alpha.paste(Image.new("L", alpha.size, 255), (0, 0), solid)
    final_alpha.paste(Image.new("L", alpha.size, 255), (0, 0), interior)

    mono = Image.new("RGBA", scaled.size, (0, 0, 0, 0))
    mono.putalpha(final_alpha)
    return mono


def circle_mask(size):
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size - 1, size - 1), fill=255)
    return mask


def main():
    print(f"master: {MASTER}")
    artwork, card_artwork = extract_artwork(MASTER)

    # The adaptive foreground is rendered *per density* straight from the
    # full-resolution master. Rendering once at 432px and downsampling would
    # average the thin wordmark strokes into the white card at the smaller
    # densities, which is what left the lettering unreadable on the device.
    # Rendering natively lets each size keep a properly antialiased result.
    for density, size in DENSITIES:
        out_dir = os.path.join(RES, f"mipmap-{density}")
        os.makedirs(out_dir, exist_ok=True)

        # Legacy square icon (the artwork already has rounded corners).
        artwork.resize((size, size), Image.LANCZOS).save(
            os.path.join(out_dir, "ic_launcher.png")
        )

        # Legacy round icon.
        legacy = artwork.resize((size, size), Image.LANCZOS)
        legacy.putalpha(
            Image.composite(
                legacy.getchannel("A"), Image.new("L", (size, size), 0), circle_mask(size)
            )
        )
        legacy.save(os.path.join(out_dir, "ic_launcher_round.png"))

        # Adaptive layers, rendered natively for this density.
        apx = ADAPTIVE_PX[density]
        build_foreground(card_artwork, canvas=apx).save(
            os.path.join(out_dir, "ic_launcher_foreground.png")
        )
        build_monochrome(card_artwork, canvas=apx).save(
            os.path.join(out_dir, "ic_launcher_monochrome.png")
        )
        Image.new("RGBA", (apx, apx), NAVY).save(
            os.path.join(out_dir, "ic_launcher_background.png")
        )
        print(f"  wrote mipmap-{density}: legacy {size}px, adaptive {apx}px")

    # Adaptive icon descriptors.
    anydpi = os.path.join(RES, "mipmap-anydpi-v26")
    os.makedirs(anydpi, exist_ok=True)
    adaptive = """<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background>
        <inset android:drawable="@mipmap/ic_launcher_background" android:inset="0%" />
    </background>
    <foreground>
        <inset android:drawable="@mipmap/ic_launcher_foreground" android:inset="0%" />
    </foreground>
    <monochrome>
        <inset android:drawable="@mipmap/ic_launcher_monochrome" android:inset="0%" />
    </monochrome>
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
            '    <color name="ic_launcher_background">#16224A</color>\n'
            "</resources>\n"
        )
    print("  wrote values/ic_launcher_background.xml")

    # PWA icons reuse the same artwork.
    public_icons = os.path.join(ROOT, "public", "icons")
    os.makedirs(public_icons, exist_ok=True)
    artwork.resize((512, 512), Image.LANCZOS).save(
        os.path.join(public_icons, "icon-512.png")
    )
    artwork.resize((192, 192), Image.LANCZOS).save(
        os.path.join(public_icons, "icon-192.png")
    )
    artwork.resize((180, 180), Image.LANCZOS).save(
        os.path.join(public_icons, "apple-touch-icon.png")
    )
    print("  wrote PWA icons")
    print("done.")


if __name__ == "__main__":
    main()
