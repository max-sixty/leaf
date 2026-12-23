"""Bring states of `leaf_dev.states` up in the WebKit of the Playwright this process
imports, and write for each STATE pictures of its window and of its whole page,
`OUT/STATE.window.png` and `OUT/STATE.page.png`, and the box of every part it shows,
`OUT/STATE.json`, or the error that kept the browser from reaching it.

    python tests/drawn_parts.py OUT STATE...

A process of its own for each engine, since a Playwright drives only its own builds. It
ends once its stdin closes, as when the worker that started it dies.
"""

import json
import os
import signal
import sys
import threading
import traceback
from pathlib import Path

from leaf_dev import ROOT
from leaf_dev.browser import launch, load, screenshot, settle, tab
from leaf_dev.example_data import named_source
from leaf_dev.serving import serving_source
from leaf_dev.states import STATES

# Playwright's older WebKit calls itself a Mac on Linux too, and Leaf reads the platform
# to name and bind its keys, so both engines give one answer.
PLATFORM = "Linux x86_64"

# Each part that shows, by its path through the page and its open shadow trees, with the
# box it takes and the narrower side of what its clipping ancestors leave of it. An
# `svg` and a comment field, whose shadow root is closed, each count as one part. An id
# that starts with `lf-` can be a number that differs between two loads.
PARTS = """() => {
  const parts = {};
  const everywhere = [-Infinity, -Infinity, Infinity, Infinity];
  const walk = (parent, prefix, clip) => {
    const seen = {};
    for (const part of parent.children) {
      const style = getComputedStyle(part);
      const label = part.localName + (part.id && !part.id.startsWith("lf-")
        ? `#${part.id}`
        : [...part.classList].filter((name) => name.startsWith("lf-")).sort()
            .map((name) => `.${name}`).join(""));
      seen[label] = (seen[label] ?? 0) + 1;
      const key = prefix + label + (seen[label] > 1 ? `:${seen[label]}` : "");
      const box = part.getBoundingClientRect();
      const [left, top, right, bottom] =
        style.position === "fixed" ? everywhere : clip;
      // As much of the box as shows: left, top, right, bottom.
      const shown = [Math.max(left, box.left), Math.max(top, box.top),
        Math.min(right, box.right), Math.min(bottom, box.bottom)];
      const showing = Math.min(shown[2] - shown[0], shown[3] - shown[1]);
      if (showing > 0 && part.checkVisibility({
        opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true,
      })) parts[key] = { box: [box.x, box.y, box.width, box.height], showing };
      if (part.localName === "svg") continue;
      const clips = style.display !== "contents" && style.overflowX !== "visible";
      const inner = clips ? shown : [left, top, right, bottom];
      walk(part, `${key} > `, inner);
      if (part.shadowRoot) walk(part.shadowRoot, `${key} > `, inner);
    }
  };
  walk(document.body, "", everywhere);
  return parts;
}"""


def end_with_stdin() -> None:
    sys.stdin.read()
    os.kill(os.getpid(), signal.SIGTERM)


def visit(browser, state, out: Path) -> dict:
    """Bring `state` up, picture it, and return its parts."""
    source = named_source(state.source)
    with (
        serving_source(ROOT, source, out / "served" / state.name) as address,
        tab(browser, state.window) as page,
    ):
        page.add_init_script(
            "Object.defineProperty(Navigator.prototype, 'platform',"
            f" {{get: () => '{PLATFORM}'}})"
        )
        try:
            load(page, address)
            if state.drive:
                state.drive(page)
            settle(page)
            return page.evaluate(PARTS)
        finally:
            (out / f"{state.name}.window.png").write_bytes(screenshot(page))
            page.screenshot(path=out / f"{state.name}.page.png", full_page=True)


def main(out: Path, names: list[str]) -> None:
    threading.Thread(target=end_with_stdin, daemon=True).start()
    states = {state.name: state for state in STATES}
    with launch("webkit") as browser:
        for name in names:
            try:
                found = {"parts": visit(browser, states[name], out)}
            except Exception:
                found = {"error": traceback.format_exc()}
            (out / f"{name}.json").write_text(json.dumps(found))


if __name__ == "__main__":
    main(Path(sys.argv[1]), sys.argv[2:])
