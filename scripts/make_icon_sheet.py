"""Build a contact sheet of the generated launcher assets for visual review."""
import sys
from PIL import Image

RES = "android/app/src/main/res"

panels = []


def add(im):
    im = im.convert("RGBA")
    im.thumbnail((432, 432), Image.LANCZOS)
    panels.append(im)


navy = Image.new("RGBA", (432, 432), (22, 34, 74, 255))
fg = Image.open(f"{RES}/mipmap-xxxhdpi/ic_launcher_foreground.png")
navy.alpha_composite(fg)
add(navy)
add(Image.open(f"{RES}/mipmap-xxxhdpi/ic_launcher.png"))
add(Image.open(f"{RES}/mipmap-xxxhdpi/ic_launcher_round.png"))
add(fg)
add(Image.open(f"{RES}/mipmap-xxxhdpi/ic_launcher_monochrome.png"))

sheet = Image.new("RGBA", (len(panels) * 440, 460), (230, 232, 238, 255))
for i, im in enumerate(panels):
    sheet.paste(im, (i * 440 + 4, 4), im)
sheet.convert("RGB").save(sys.argv[1] if len(sys.argv) > 1 else "icon-sheet.png")
print("wrote", len(panels), "panels")
