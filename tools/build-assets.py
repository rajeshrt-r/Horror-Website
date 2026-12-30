"""
RKS Mystery World — asset pipeline.

Turns the 2.6 MB source logo (_backup/original-logo.png) into small,
web-ready files, grouped by purpose:

    assets/brand/   logo.png, logo.webp, favicon.png
    assets/icons/   icon-180.png, icon-192.png, icon-512.png   (PWA / Apple)
    assets/social/  og-cover.png, og-cover.webp               (link previews)

Run:  python tools/build-assets.py
"""
from pathlib import Path
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "_backup" / "original-logo.png"
ASSETS = ROOT / "assets"
BRAND = ASSETS / "brand"
ICONS = ASSETS / "icons"
SOCIAL = ASSETS / "social"

for folder in (BRAND, ICONS, SOCIAL):
    folder.mkdir(parents=True, exist_ok=True)


def report(path: Path) -> None:
    print(f"  {path.relative_to(ROOT)!s:<28} {path.stat().st_size / 1024:7.1f} KB")


def to_webp(im: Image.Image, path: Path, quality: int = 82) -> None:
    im.save(path, "WEBP", quality=quality, method=6)
    report(path)


def to_png(im: Image.Image, path: Path) -> None:
    # Keep the palette small: the logo is flat art, PNG8 is plenty.
    if im.mode == "RGBA":
        alpha = im.getchannel("A").point(lambda a: 255 if a > 120 else 0)
        rgb = Image.new("RGB", im.size, (0, 0, 0))
        rgb.paste(im.convert("RGB"), mask=alpha)
        im = rgb.convert("P", palette=Image.Palette.ADAPTIVE, colors=128)
    im.save(path, "PNG", optimize=True)
    report(path)


def main() -> None:
    if not SRC.exists():
        raise SystemExit(f"source logo not found: {SRC}")

    print("source:", SRC.name)
    base = Image.open(SRC).convert("RGBA")

    # ---- brand mark ---------------------------------------------------------
    logo = ImageOps.contain(base, (512, 512), Image.LANCZOS)
    to_png(logo, BRAND / "logo.png")
    to_webp(logo, BRAND / "logo.webp")

    fav = ImageOps.fit(base, (64, 64), Image.LANCZOS, centering=(0.5, 0.5))
    to_png(fav, BRAND / "favicon.png")

    # ---- app icons ----------------------------------------------------------
    for size in (180, 192, 512):
        icon = ImageOps.fit(base, (size, size), Image.LANCZOS, centering=(0.5, 0.5))
        to_png(icon, ICONS / f"icon-{size}.png")

    # ---- Open Graph cover (1200x630) ---------------------------------------
    cover = Image.new("RGBA", (1200, 630), (6, 6, 10, 255))
    mark = ImageOps.contain(base, (380, 380), Image.LANCZOS)
    mark.putalpha(mark.getchannel("A").point(lambda a: int(a * 0.95)))
    cover.alpha_composite(mark, ((1200 - mark.width) // 2, 90))
    to_png(cover.convert("RGB"), SOCIAL / "og-cover.png")
    to_webp(cover.convert("RGB"), SOCIAL / "og-cover.webp", quality=80)

    print("done ->", ASSETS)


if __name__ == "__main__":
    main()
