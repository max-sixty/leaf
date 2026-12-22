"""First look: both arms, desktop and phone, stills and the card's drawn tree."""

import json
import os
import sys
import tempfile
from pathlib import Path

from leaf_dev.arms import choose_arms
from leaf_dev.browser import WINDOWS, launch, load, screenshot, tab
from leaf_dev.serving import serving_source

HERE = Path(__file__).parent
OUT = Path(os.environ.get("OFFLOAD_OUT", HERE / "out"))
OUT.mkdir(parents=True, exist_ok=True)

TREE = """() => {
  const show = (node, depth = 0) => {
    if (node.nodeType === 3) return node.data.trim() ? "  ".repeat(depth) + JSON.stringify(node.data.trim().slice(0, 60)) + "\\n" : "";
    if (node.nodeType !== 1 || node.localName === "style") return "";
    const attrs = [...node.attributes].map((a) => `${a.name}="${a.value.slice(0, 70)}"`).join(" ");
    let out = "  ".repeat(depth) + `<${node.localName} ${attrs}>\\n`;
    if (node.shadowRoot) out += "  ".repeat(depth + 1) + "#shadow\\n" + [...node.shadowRoot.childNodes].map((n) => show(n, depth + 2)).join("");
    return out + [...node.childNodes].map((n) => show(n, depth + 1)).join("");
  };
  return show(document.querySelector("lf-card"));
}"""

base = sys.argv[1]
with tempfile.TemporaryDirectory() as scratch_name:
    scratch = Path(scratch_name)
    arms = choose_arms(base, scratch)
    for arm, version in arms.items():
        for source in ("sort", "answers"):
            with serving_source(
                version.directory, HERE / f"{source}.html", scratch / f"{arm}-{source}"
            ) as address:
                for window in ("macbook", "phone"):
                    with launch("chromium") as browser, tab(browser, WINDOWS[window]) as page:
                        load(page, address)
                        page.evaluate(
                            "() => document.querySelector('lf-board').scrollIntoView()"
                        )
                        page.wait_for_timeout(400)
                        (OUT / f"look-{arm}-{source}-{window}.png").write_bytes(
                            screenshot(page)
                        )
                        if source == "sort" and window == "macbook":
                            print(arm, page.evaluate(TREE))
                        print(
                            arm,
                            source,
                            window,
                            json.dumps(
                                page.evaluate(
                                    """() => ({height: document.documentElement.scrollHeight,
                                    board: document.querySelector('lf-board').getBoundingClientRect().toJSON()})"""
                                )
                            ),
                        )
