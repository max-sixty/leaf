"""Open one page as four people do, and say what each can't read or tell apart.

    uv run --frozen --with numpy --with pillow python dev/trial/both-schemes/look.py URL OUT

A desk (1440 by 900) and a phone (390 by 844), each preferring dark and then light, each in
a fresh context. OUT gets a picture of the whole page for each and `found.json`:

- `ground`: the commonest colour of the picture, and of its outer 8 pixels.
- `faint`: every run of text under 4.5 to 1. The ground is read from a second picture of
  the page with its letters made clear, so it is what's really behind them; the contrast
  is that of the worst sixth of the pixels there. `shows` is false where the two pictures
  don't differ: the letters are covered or, where `gone` counts them, their ground's colour.
- `marks`: colours of SVG shapes whose fill and stroke are both under 1.5 to 1 against the
  commonest colour of the drawing. Tints meant to be quiet land here too: look at them.
- `glaring`: in a dark browser, the share of the picture lighter than 0.7 in luminance.
- `schemes`: what `color-scheme` the root and each of Leaf's own elements computes to.

Disclosures are opened first, so what they hold is judged as well.
"""

import io
import json
import re
import sys
from collections import Counter
from pathlib import Path

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

VIEWS = {"desk": ((1440, 900), False), "phone": ((390, 844), True)}

READ = r"""() => {
  const canvas = document.createElement("canvas"); canvas.width = canvas.height = 1;
  const pen = canvas.getContext("2d", {willReadFrequently: true});
  const rgba = (colour) => {
    pen.clearRect(0, 0, 1, 1); pen.fillStyle = "#000"; pen.fillStyle = colour;
    pen.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255];
  };
  const up = (node) => node.assignedSlot ?? node.parentElement ?? node.getRootNode().host;
  const faded = (node) => { let o = 1; for (let n = node; n; n = up(n)) o *= +getComputedStyle(n).opacity; return o; };
  const name = (node) => { const names = []; for (let n = node; n && names.length < 4; n = up(n))
    names.unshift(n.localName + (n.id ? "#" + n.id : "") + [...n.classList].slice(0, 2).map((c) => "." + c).join("")); return names.join(" > "); };
  const texts = [], shapes = [], schemes = {};
  const visit = (root) => {
    for (const node of root.querySelectorAll("*")) {
      if (node.shadowRoot) visit(node.shadowRoot);
      if (["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT"].includes(node.nodeName)) continue;
      if (!node.checkVisibility({visibilityProperty: true, opacityProperty: true})) continue;
      const style = getComputedStyle(node), svg = node instanceof SVGElement;
      if (node.localName.startsWith("lf-") || /(^| )(lf|leaf)-/.test(node.getAttribute("class") ?? ""))
        (schemes[style.colorScheme] ??= new Set()).add(node.localName);
      const drawing = svg && node.ownerSVGElement;
      if (drawing && node instanceof SVGGeometryElement && !node.closest("defs,clipPath,mask,pattern,marker")) {
        const box = node.getBoundingClientRect(), whole = drawing.getBoundingClientRect();
        if (whole.width > 60 && box.width + box.height > 4) {
          const o = faded(node), paint = (v, w) => v === "none" || v.startsWith("url") ? null
            : (([r, g, b, a]) => [r, g, b, a * o * w])(rgba(v));
          shapes.push({who: name(node), fill: paint(style.fill, +style.fillOpacity),
            stroke: parseFloat(style.strokeWidth) ? paint(style.stroke, +style.strokeOpacity) : null,
            box: [box.x + scrollX, box.y + scrollY, box.width, box.height],
            drawing: [whole.x + scrollX, whole.y + scrollY, whole.width, whole.height]});
        }
      }
      for (const text of node.childNodes) {
        if (text.nodeType !== 3 || !text.data.trim()) continue;
        const range = document.createRange(); range.selectNodeContents(text);
        const rects = [...range.getClientRects()].filter((r) => r.width > 2 && r.height > 4)
          .map((r) => [r.x + scrollX, r.y + scrollY, r.width, r.height]);
        if (!rects.length) continue;
        const [r, g, b, a] = rgba(svg ? style.fill : style.webkitTextFillColor);
        texts.push({text: text.data.trim().replace(/\s+/g, " ").slice(0, 70), who: name(node), colour: [r, g, b, a * faded(node)],
          size: parseFloat(style.fontSize), weight: style.fontWeight, rects: rects.slice(0, 12)});
      }
    }
  };
  visit(document);
  return {texts, shapes, root: getComputedStyle(document.documentElement).colorScheme,
    schemes: Object.fromEntries(Object.entries(schemes).map(([k, v]) => [k, [...v]])),
    wide: document.documentElement.scrollWidth};
}"""

CLEAR = """() => {
  const css = `*, *::before, *::after { -webkit-text-fill-color: transparent !important; text-shadow: none !important; text-decoration-color: transparent !important; transition: none !important }
    text, tspan, textPath { fill: transparent !important; stroke: transparent !important }`;
  const visit = (root) => {
    const sheet = new CSSStyleSheet(); sheet.replaceSync(css);
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    for (const node of root.querySelectorAll("*")) if (node.shadowRoot) visit(node.shadowRoot);
  };
  visit(document);
}"""


def luminance(rgb: np.ndarray) -> np.ndarray:
    part = np.asarray(rgb, float) / 255
    part = np.where(part <= 0.04045, part / 12.92, ((part + 0.055) / 1.055) ** 2.4)
    return part @ [0.2126, 0.7152, 0.0722]


def contrast(one, two) -> np.ndarray:
    a, b = luminance(one), luminance(two)
    return (np.maximum(a, b) + 0.05) / (np.minimum(a, b) + 0.05)


def commonest(pixels: np.ndarray) -> list[int]:
    flat = pixels.reshape(-1, 3)
    values, counts = np.unique(flat, axis=0, return_counts=True)
    return values[counts.argmax()].tolist()


def cut(picture: np.ndarray, box) -> np.ndarray:
    x, y, w, h = box
    return picture[
        max(0, round(y)) : max(0, round(y + h)), max(0, round(x)) : max(0, round(x + w))
    ]


def judge(page, picture: Path | None) -> dict:
    facts = page.evaluate(READ)
    shot = page.screenshot(full_page=True, animations="disabled", caret="hide")
    full = np.asarray(Image.open(io.BytesIO(shot)).convert("RGB"))
    if picture:
        picture.write_bytes(shot)
    page.evaluate(CLEAR)
    bare_shot = page.screenshot(full_page=True, animations="disabled", caret="hide")
    bare = np.asarray(Image.open(io.BytesIO(bare_shot)).convert("RGB"))
    edge = np.concatenate([full[:, :8].reshape(-1, 3), full[:, -8:].reshape(-1, 3)])
    faint = []
    for text in facts["texts"]:
        worst, behind, shows = 99.0, None, False
        for rect in text["rects"]:
            ground, seen = cut(bare, rect), cut(full, rect)
            if not ground.size or ground.shape != seen.shape:
                continue
            shows |= bool((np.abs(ground.astype(int) - seen).max(axis=2) > 8).any())
            alpha = text["colour"][3]
            ink = np.asarray(text["colour"][:3]) * alpha + ground * (1 - alpha)
            here = float(np.percentile(contrast(ink, ground), 16))
            if here < worst:
                worst, behind = here, commonest(ground)
        if worst < 4.5:
            faint.append({**{k: text[k] for k in ("text", "who", "colour", "size", "weight")},
                          "contrast": round(worst, 2), "behind": behind, "shows": shows,
                          "at": [round(v) for v in text["rects"][0]]})  # fmt: skip
    marks: Counter = Counter()
    example = {}
    for shape in facts["shapes"]:
        ground = cut(bare, shape["drawing"])
        if not ground.size:
            continue
        ground = np.asarray(commonest(ground[::3, ::3]))
        told = 1.0
        for paint in (shape["fill"], shape["stroke"]):
            if paint:
                ink = np.asarray(paint[:3]) * paint[3] + ground * (1 - paint[3])
                told = max(told, float(contrast(ink, ground)))
        if told < 1.5:
            key = f"fill {shape['fill']} stroke {shape['stroke']} on {ground.tolist()}"
            marks[key] += 1
            example[key] = {
                "contrast": round(told, 2),
                "who": shape["who"],
                "at": [round(v) for v in shape["box"]],
            }
    ground = commonest(full[::2, ::2])
    light = luminance(full[::2, ::2])
    return {
        "ground": ground,
        "ground_luminance": round(float(luminance(np.asarray(ground))), 3),
        "edge": commonest(edge),
        "glaring": round(float((light > 0.7).mean()), 4),
        "dark_share": round(float((light < 0.1).mean()), 4),
        "texts": len(facts["texts"]),
        "under_3": sum(f["contrast"] < 3 and f["shows"] for f in faint),
        "under_4_5": sum(f["contrast"] < 4.5 and f["shows"] for f in faint),
        "gone": sum(f["contrast"] < 1.1 and not f["shows"] for f in faint),
        "faint": sorted(faint, key=lambda f: f["contrast"]),
        "marks": [{"colours": k, "count": n, **example[k]} for k, n in marks.most_common()],
        "root_scheme": facts["root"],
        "schemes": facts["schemes"],
        "wide": facts["wide"],
    }  # fmt: skip


def main(url: str, out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    found = {}
    with sync_playwright() as play:
        browser = play.chromium.launch()
        for view, ((width, height), touch) in VIEWS.items():
            for scheme in ("dark", "light"):
                context = browser.new_context(
                    viewport={"width": width, "height": height},
                    color_scheme=scheme,
                    has_touch=touch,
                    is_mobile=touch,
                )
                page = context.new_page()
                page.set_default_timeout(20_000)
                errors: list[str] = []
                page.on("pageerror", lambda e, errors=errors: errors.append(str(e)))
                page.goto(url, wait_until="load")
                page.wait_for_timeout(2500)
                page.screenshot(path=out / f"{view}-{scheme}-first.png")
                page.evaluate(
                    "document.querySelectorAll('details').forEach((d) => { d.open = true })"
                )
                page.wait_for_timeout(700)
                key = f"{view}-{scheme}"
                found[key] = judge(page, out / f"{key}.png")
                found[key]["errors"] = errors
                context.close()
        browser.close()
    words = json.dumps(found, indent=1, ensure_ascii=False)
    (out / "found.json").write_text(re.sub(r"https?://127[^\s\"]+", "ADDRESS", words))
    for key, seen in found.items():
        print(key, {k: v for k, v in seen.items() if k not in ("faint", "marks", "schemes")},
              "schemes", {k: len(v) for k, v in seen["schemes"].items()})  # fmt: skip
        for f in [f for f in seen["faint"] if f["shows"] or f["contrast"] < 1.6][:14]:
            print("   ", f["contrast"], f["shows"], f["text"][:50], "|", f["who"][-70:], f["colour"], f["behind"])  # fmt: skip
        for m in seen["marks"][:8]:
            print(
                "    mark", m["contrast"], m["count"], m["colours"], "|", m["who"][-60:]
            )


if __name__ == "__main__":
    main(sys.argv[1], Path(sys.argv[2]))
