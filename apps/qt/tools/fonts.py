#!/usr/bin/env python3
"""The desktop app's faces, made from the web app's (`@fontsource-variable/*`), written to `qml/fonts`.

    python -m venv venv && venv/bin/pip install fonttools brotli
    venv/bin/python tools/fonts.py <a node_modules holding @fontsource-variable>

The web's faces are variable fonts in one file per script. Qt keeps one file per family, weight and slant: loaded as
they are, the latin-ext file took the latin one's place, every plain letter came out in the system's own face, and no
weight but bold showed at all. So each face is one file per weight here, with both scripts in it.
"""

import sys
from pathlib import Path

from fontTools.merge import Merger, Options
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

OUT = Path(__file__).resolve().parent.parent / "qml" / "fonts"
FACES = {
    "geist": "Geist",
    "geist-mono": "Geist Mono",
    "inter": "Inter",
    "jetbrains-mono": "JetBrains Mono",
    "source-serif-4": "Source Serif 4",
}
WEIGHTS = {400: "Regular", 500: "Medium", 600: "SemiBold", 700: "Bold"}
SLANTS = {"normal": "", "italic": "Italic"}


def still(path: Path, weight: int, to: Path) -> Path:
    """One weight of a variable file."""
    font = TTFont(path)
    axes = {axis.axisTag: axis.defaultValue for axis in font["fvar"].axes}
    instantiateVariableFont(font, {**axes, "wght": weight}, inplace=True)
    font.flavor = None
    font.save(to)
    return to


def name(font: TTFont, family: str, weight: int, italic: bool) -> None:
    """The family, weight and slant Qt sorts the file by."""
    style = " ".join(word for word in (WEIGHTS[weight], "Italic" if italic else "") if word)
    table = font["name"]
    table.names = [record for record in table.names if record.nameID in (0, 13, 14)]
    for at, text in {
        1: f"{family} {WEIGHTS[weight]}" if weight not in (400, 700) else family,
        2: {(False, False): "Regular", (False, True): "Italic", (True, False): "Bold", (True, True): "Bold Italic"}[
            (weight == 700, italic)
        ],
        4: f"{family} {style}",
        6: f"{family}-{style}".replace(" ", ""),
        16: family,
        17: style,
    }.items():
        table.setName(text, at, 3, 1, 0x409)
    os2 = font["OS/2"]
    os2.usWeightClass = weight
    os2.fsSelection = os2.fsSelection & ~0b1100001 | (1 if italic else 0) | (1 << 5 if weight == 700 else 0) | (
        1 << 6 if weight == 400 and not italic else 0
    )
    font["head"].macStyle = (1 if weight == 700 else 0) | (2 if italic else 0)


def main(modules: Path) -> None:
    for old in OUT.glob("*.woff2"):
        old.unlink()
    work = OUT / ".making"
    work.mkdir(exist_ok=True)
    for face, family in FACES.items():
        files = modules / "@fontsource-variable" / face / "files"
        for slant, italic in SLANTS.items():
            for weight in WEIGHTS:
                parts = [
                    still(files / f"{face}-{script}-wght-{slant}.woff2", weight, work / f"{script}.ttf")
                    for script in ("latin", "latin-ext")
                ]
                options = Options()
                options.drop_tables += ["STAT", "DSIG", "meta"]
                font = Merger(options).merge([str(part) for part in parts])
                name(font, family, weight, bool(italic))
                font.flavor = "woff2"
                font.save(OUT / f"{face}-{weight}{'-italic' if italic else ''}.woff2")
    for part in work.iterdir():
        part.unlink()
    work.rmdir()


main(Path(sys.argv[1]))
