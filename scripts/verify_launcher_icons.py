#!/usr/bin/env python3
"""
Proprietary and Confidential
Copyright (c) 2026-2027 Farouk Benkhelifa. All rights reserved.

Guards the generated launcher assets against the failure that shipped in
v0.1.0-mvp: the adaptive foreground was built with a colour filter that kept
only the white and blue cards, so the dark navy "VOCAB DECK" wordmark painted
on the white card was discarded. The adaptive icon - the variant every modern
Android launcher renders - then showed two blank cards, which users reported
as a missing launcher icon.

The checks below run against the *source* assets and, when a built APK is
available, against the icons extracted from that APK, so a regression cannot
hide behind a stale build.

Usage:
    python scripts/verify_launcher_icons.py [--apk path/to/app.apk]
"""

import os
import sys
import zipfile

from PIL import Image, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
RES = os.path.join(ROOT, "android", "app", "src", "main", "res")

DENSITIES = ["ldpi", "mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"]
ADAPTIVE_PX = {
    "ldpi": 81,
    "mdpi": 108,
    "hdpi": 162,
    "xhdpi": 216,
    "xxhdpi": 324,
    "xxxhdpi": 432,
}
LEGACY_PX = {
    "ldpi": 36,
    "mdpi": 48,
    "hdpi": 72,
    "xhdpi": 96,
    "xxhdpi": 144,
    "xxxhdpi": 192,
}

NAVY = (22, 34, 74)


class Checker:
    def __init__(self):
        self.failures = []
        self.checks = 0

    def check(self, ok, label, detail=""):
        self.checks += 1
        if ok:
            print(f"  PASS  {label}")
        else:
            print(f"  FAIL  {label}" + (f"  ({detail})" if detail else ""))
            self.failures.append(label)
        return ok


def is_navy(r, g, b):
    return abs(r - NAVY[0]) < 26 and abs(g - NAVY[1]) < 26 and abs(b - NAVY[2]) < 30


def count_wordmark(img):
    """Count visible dark-navy wordmark pixels on the artwork.

    A pixel only counts when it is both dark navy *and* meaningfully opaque.
    The v0.1.0 bug shipped wordmark pixels with an alpha of 0-60, so they were
    invisible on the device even though the RGB still looked correct.
    """
    rgba = img.convert("RGBA")
    px = rgba.load()
    w, h = rgba.size
    solid = 0
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a > 200 and r < 90 and g < 90 and b < 130:
                solid += 1
    return solid


def count_gold(img):
    rgba = img.convert("RGBA")
    px = rgba.load()
    w, h = rgba.size
    gold = 0
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a > 200 and r > 180 and 120 < g < 225 and b < 120:
                gold += 1
    return gold


def wordmark_contrast(img):
    """How strongly the wordmark stands out from the white card behind it.

    The raw pixel count is a poor metric at small densities: at ldpi the
    "VOCAB DECK" letters are only a few pixels each, so a correct icon still
    yields a small count. What actually matters is that the ink is *solid* -
    the v0.1.0 bug shipped wordmark pixels with an alpha of 0-60, so the
    lettering blended into the card and was invisible on the device.

    Two numbers describe that:

    * ``solid`` - how many ink pixels are fully opaque navy. A real wordmark
      always produces some.
    * ``opaque_share`` - of all the ink pixels, how many are opaque. The
      card's outer drop shadow is legitimately translucent, so this share
      never reaches 100%, but a wordmark that has been washed out drops
      sharply.
    """
    rgba = img.convert("RGBA")
    px = rgba.load()
    w, h = rgba.size
    ink = 0
    solid = 0
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if r < 110 and g < 120 and b < 150 and b > r:
                ink += 1
                if a > 200:
                    solid += 1
    if ink == 0:
        return 0.0, 0
    return solid / ink, solid


def verify_layer(checker, img, label, want_wordmark, want_gold, min_wordmark=120, min_opaque=0.5):
    ratio, visible = wordmark_contrast(img)
    gold = count_gold(img)
    if want_wordmark:
        checker.check(
            visible >= min_wordmark,
            f"{label}: wordmark visible ({visible} opaque ink px)",
            f"only {visible} opaque px, expected >= {min_wordmark}",
        )
        # The ink must be genuinely opaque, not a faint wash. The threshold
        # differs per layer: the legacy icons are flat artwork (almost all
        # ink is solid), while the adaptive foreground also carries the
        # translucent drop shadow and the blue card's dark rim.
        checker.check(
            ratio >= min_opaque,
            f"{label}: wordmark ink is opaque ({ratio * 100:.0f}% of ink pixels)",
            f"only {ratio * 100:.0f}% of ink pixels are opaque, expected >= {min_opaque * 100:.0f}%",
        )
    if want_gold:
        checker.check(gold > 0, f"{label}: gold star present ({gold} px)", "no gold pixels")


# Minimum number of opaque wordmark pixels per layer size, and the minimum
# share of the ink that must be opaque. The lettering is tiny at the low
# densities, so a correct icon legitimately yields fewer ink pixels there.
# The opaque share is the real regression guard: v0.1.0 shipped the wordmark
# with an alpha of 0-60, which left it invisible on the device.
MIN_WORDMARK = {
    "ic_launcher": {36: 400, 48: 800, 72: 1600, 96: 2800, 144: 6000, 192: 10000},
    "ic_launcher_round": {36: 250, 48: 500, 72: 1100, 96: 2000, 144: 4200, 192: 7000},
    "ic_launcher_foreground": {81: 40, 108: 90, 162: 240, 216: 480, 324: 1200, 432: 2200},
}
MIN_OPAQUE = {
    "ic_launcher": 0.90,
    "ic_launcher_round": 0.60,
    "ic_launcher_foreground": 0.25,
}


def verify_source(checker):
    print("Source assets (android/app/src/main/res):")

    for density in DENSITIES:
        d = os.path.join(RES, f"mipmap-{density}")
        if not os.path.isdir(d):
            checker.check(False, f"mipmap-{density} exists")
            continue

        expected = {
            "ic_launcher.png": LEGACY_PX[density],
            "ic_launcher_round.png": LEGACY_PX[density],
            "ic_launcher_foreground.png": ADAPTIVE_PX[density],
            "ic_launcher_background.png": ADAPTIVE_PX[density],
            "ic_launcher_monochrome.png": ADAPTIVE_PX[density],
        }
        for name, size in expected.items():
            path = os.path.join(d, name)
            if not os.path.isfile(path):
                checker.check(False, f"mipmap-{density}/{name} exists")
                continue
            img = Image.open(path)
            checker.check(
                img.size == (size, size),
                f"mipmap-{density}/{name} is {size}x{size}",
                f"got {img.size}",
            )

        legacy = Image.open(os.path.join(d, "ic_launcher.png"))
        verify_layer(checker, legacy, f"mipmap-{density}/ic_launcher", True, True,
                     MIN_WORDMARK["ic_launcher"][LEGACY_PX[density]],
                     MIN_OPAQUE["ic_launcher"])
        verify_layer(checker, Image.open(os.path.join(d, "ic_launcher_round.png")),
                     f"mipmap-{density}/ic_launcher_round", True, True,
                     MIN_WORDMARK["ic_launcher_round"][LEGACY_PX[density]],
                     MIN_OPAQUE["ic_launcher_round"])

        # The adaptive foreground must carry the branding.
        fg = Image.open(os.path.join(d, "ic_launcher_foreground.png"))
        verify_layer(checker, fg, f"mipmap-{density}/ic_launcher_foreground", True, True,
                     MIN_WORDMARK["ic_launcher_foreground"][ADAPTIVE_PX[density]],
                     MIN_OPAQUE["ic_launcher_foreground"])

        # The background layer must be a solid, fully opaque navy field.
        bg = Image.open(os.path.join(d, "ic_launcher_background.png")).convert("RGBA")
        px = bg.load()
        w, h = bg.size
        navy = sum(1 for y in range(h) for x in range(w) if is_navy(*px[x, y][:3]))
        opaque = sum(1 for y in range(h) for x in range(w) if px[x, y][3] > 250)
        checker.check(
            opaque == w * h,
            f"mipmap-{density}/ic_launcher_background fully opaque",
            f"{opaque}/{w * h}",
        )
        checker.check(
            navy > 0.9 * w * h,
            f"mipmap-{density}/ic_launcher_background is solid navy",
            f"{navy}/{w * h} navy px",
        )

        # The monochrome layer must be a single solid silhouette, not empty.
        mono = Image.open(os.path.join(d, "ic_launcher_monochrome.png")).convert("RGBA")
        a = mono.getchannel("A")
        filled = sum(1 for v in a.getdata() if v > 128)
        checker.check(
            filled > 0.05 * w * h,
            f"mipmap-{density}/ic_launcher_monochrome not empty",
            f"{filled} px",
        )
        bbox = a.getbbox()
        checker.check(bbox is not None, f"mipmap-{density}/ic_launcher_monochrome has content")


def verify_adaptive_xml(checker):
    print("Adaptive icon descriptors (mipmap-anydpi-v26):")
    anydpi = os.path.join(RES, "mipmap-anydpi-v26")
    for name in ("ic_launcher.xml", "ic_launcher_round.xml", "ic_launcher_monochrome.xml"):
        path = os.path.join(anydpi, name)
        if not os.path.isfile(path):
            checker.check(False, f"mipmap-anydpi-v26/{name} exists")
            continue
        text = open(path, encoding="utf-8").read()
        # The background is a flat colour resource and the foreground is a real
        # mipmap PNG that holds the complete artwork - never an empty or
        # transparent mask.
        checker.check(
            "<background" in text and "@color/ic_launcher_background" in text,
            f"{name}: <background> -> @color/ic_launcher_background",
        )
        checker.check(
            "<foreground" in text and "@mipmap/ic_launcher_foreground" in text,
            f"{name}: <foreground> -> @mipmap/ic_launcher_foreground",
        )
        checker.check(
            "<monochrome" in text and "@mipmap/ic_launcher_monochrome" in text,
            f"{name}: <monochrome> -> @mipmap/ic_launcher_monochrome",
        )

    colors = os.path.join(RES, "values", "ic_launcher_background.xml")
    if os.path.isfile(colors):
        text = open(colors, encoding="utf-8").read()
        checker.check(
            "#151D42" in text.upper(), "values/ic_launcher_background.xml is navy"
        )
    else:
        checker.check(False, "values/ic_launcher_background.xml exists")

    manifest = os.path.join(ROOT, "android", "app", "src", "main", "AndroidManifest.xml")
    text = open(manifest, encoding="utf-8").read()
    checker.check('android:icon="@mipmap/ic_launcher"' in text, "Manifest: android:icon")
    checker.check(
        'android:roundIcon="@mipmap/ic_launcher_round"' in text, "Manifest: android:roundIcon"
    )


def verify_apk(checker, apk_path):
    print(f"Built APK ({os.path.basename(apk_path)}):")
    if not os.path.isfile(apk_path):
        checker.check(False, "APK exists", apk_path)
        return

    with zipfile.ZipFile(apk_path) as zf:
        names = set(zf.namelist())

        for density in DENSITIES:
            for res in (
                "ic_launcher",
                "ic_launcher_round",
                "ic_launcher_foreground",
                "ic_launcher_background",
                "ic_launcher_monochrome",
            ):
                entry = f"res/mipmap-{density}-v4/{res}.png"
                if not checker.check(entry in names, f"APK contains {entry}"):
                    continue
                with zf.open(entry) as fh:
                    import io

                    img = Image.open(io.BytesIO(fh.read()))
                if res in ("ic_launcher", "ic_launcher_round", "ic_launcher_foreground"):
                    size = LEGACY_PX[density] if res != "ic_launcher_foreground" else ADAPTIVE_PX[density]
                    verify_layer(checker, img, f"APK {density}/{res}", True, True,
                                 MIN_WORDMARK[res][size], MIN_OPAQUE[res])

        for entry in (
            "res/mipmap-anydpi-v26/ic_launcher.xml",
            "res/mipmap-anydpi-v26/ic_launcher_round.xml",
            "res/mipmap-anydpi-v26/ic_launcher_monochrome.xml",
        ):
            checker.check(entry in names, f"APK contains {entry}")


def main():
    args = sys.argv[1:]
    apk = None
    if "--apk" in args:
        apk = args[args.index("--apk") + 1]
    else:
        candidate = os.path.join(
            ROOT, "android", "app", "build", "outputs", "apk", "debug", "app-debug.apk"
        )
        if os.path.isfile(candidate):
            apk = candidate

    checker = Checker()
    verify_source(checker)
    verify_adaptive_xml(checker)
    if apk:
        verify_apk(checker, apk)
    else:
        print("Built APK: none found, skipping APK checks")

    print()
    if checker.failures:
        print(f"FAILED: {len(checker.failures)} of {checker.checks} checks failed")
        for f in checker.failures:
            print(f"  - {f}")
        return 1
    print(f"OK: all {checker.checks} launcher icon checks passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
