"""Persistent Python Playwright worker for `leaf-dev stills` (`dev/ts/commands/stills.ts`).

Reads one init JSON line, validates states and `--viewport`, builds arms through
`leaf_dev.arms.choose_arms`, replies with arm commits and resolved states, and then
serves newline-delimited `visit`, `declarations`, and `close` commands over stdin/stdout
while redirecting any other prints to stderr.
"""

from __future__ import annotations

import json
import sys
import traceback
from collections.abc import Callable
from contextlib import ExitStack
from pathlib import Path
from typing import Any

import click
from playwright.sync_api import Page, expect

from leaf_dev.arms import choose_arms
from leaf_dev.browser import Window, chosen_window, launch, parse_window, screenshot
from leaf_dev.example_data import named_source
from leaf_dev.in_page import frame_edges
from leaf_dev.page_io import authored_classes
from leaf_dev.rings import rings_drawn
from leaf_dev.states import STATES, State
from leaf_dev.visits import Visit, said, visits


def _read_geometry(
    page: Any, upgraded: bool, idioms: list[str]
) -> list[dict[str, Any]]:
    if not isinstance(page, Page):
        return []
    findings: list[dict[str, Any]] = frame_edges.findings(page, idioms)
    browser = page.context.browser
    if upgraded and browser is not None and browser.browser_type.name == "chromium":
        for seen in rings_drawn(page):
            faults = [*seen["cuts"], *seen["covers"]]
            if faults:
                findings.append(
                    {
                        "kind": "ring",
                        "side": "",
                        "box": seen["who"],
                        "frame": seen["rule"],
                        "said": "; ".join(faults),
                    }
                )
    return findings


def _declaration_reader(page: Page) -> Callable[[str], list[str]]:
    cdp = page.context.new_cdp_session(page)
    sheets: dict[str, dict[str, Any]] = {}
    cdp.on(
        "CSS.styleSheetAdded",
        lambda ev: sheets.update({ev["header"]["styleSheetId"]: ev["header"]}),
    )
    cdp.send("DOM.enable")
    cdp.send("CSS.enable")
    cdp.send("DOM.getDocument")

    def label(rule: dict[str, Any]) -> str:
        header = sheets.get(rule.get("styleSheetId", ""), {})
        origin = rule["origin"]
        if origin != "regular":
            sheet = origin
        elif header.get("isConstructed"):
            sheet = "constructed"
        elif header.get("isInline") or not header.get("sourceURL"):
            sheet = "<style>"
        else:
            sheet = header["sourceURL"].rsplit("/", 1)[-1]
        layers = ".".join(layer["text"] or "anonymous" for layer in rule["layers"])
        return " ".join(
            [
                sheet,
                *([f"@layer {layers}"] if layers else []),
                *(f"@scope {scope['text']}" for scope in rule["scopes"]),
                rule["selectorList"]["text"],
            ]
        )

    def read(key: str) -> list[str]:
        el = cdp.send(
            "Runtime.evaluate", {"expression": f"stillsRead.get({json.dumps(key)})"}
        )
        node = cdp.send("DOM.requestNode", {"objectId": el["result"]["objectId"]})
        matched = cdp.send("CSS.getMatchedStylesForNode", node)
        rules: list[tuple[str, dict[str, Any]]] = [
            (label(entry["rule"]), entry["rule"]["style"])
            for entry in matched["matchedCSSRules"]
        ]
        if matched.get("inlineStyle"):
            rules.append(("style attribute", matched["inlineStyle"]))
        return [
            f"{rule} {{ {' '.join(decl['text'].split())} }}"
            for rule, style in rules
            for decl in style["cssProperties"]
            if "text" in decl
        ]

    return read


def resolve_states(
    names: list[str], viewport: str | None, touch: bool | None
) -> tuple[list[State], dict[str, Path], list[dict[str, Any]]]:
    by_name = {s.name: s for s in STATES}
    vp = parse_window(viewport) if viewport else None
    for name in names:
        if name not in by_name:
            raise ValueError(f"unknown state {name!r}")
    selected = [s for s in STATES if s.name in names] if names else list(STATES)
    sources = {s.name: named_source(s.source) for s in selected}
    resolved = [
        {
            "name": s.name,
            "source": str(sources[s.name]),
            "window": {
                "width": (w := chosen_window(s.window, vp, touch)).size[0],
                "height": w.size[1],
                "touch": w.touch,
            },
        }
        for s in selected
    ]
    return selected, sources, resolved


def main() -> None:
    proto = sys.stdout
    sys.stdout = sys.stderr
    cfg: dict[str, Any] = json.loads(sys.stdin.readline())
    by_name = {s.name: s for s in STATES}

    try:
        _, sources, resolved = resolve_states(
            cfg["names"], cfg["viewport"], cfg["touch"]
        )
        arms = choose_arms(cfg["base"], Path(cfg["scratch"]))
    except (click.ClickException, ValueError) as error:
        msg = (
            error.format_message()
            if isinstance(error, click.ClickException)
            else str(error)
        )
        print(json.dumps({"error": msg}), file=proto, flush=True)
        return

    print(
        json.dumps(
            {
                "arms": {k: v.commit for k, v in arms.items()},
                "states": resolved,
            }
        ),
        file=proto,
        flush=True,
    )

    scale: int = cfg["scale"]
    styled: list[str] = cfg["styled"]
    styles_js: str = cfg["stylesJs"]
    idioms = sorted(authored_classes())

    with launch(cfg["engine"], cfg["scheme"]) as browser:
        stack: ExitStack | None = None
        found: dict[str, Visit] | None = None
        for raw in sys.stdin:
            msg: dict[str, Any] = json.loads(raw)
            cmd = msg["cmd"]
            if cmd == "visit":
                state = by_name[msg["state"]]
                folder = Path(msg["folder"])
                win = msg["window"]

                def capture(
                    arm: str,
                    visit: Visit,
                    *,
                    _state=state,
                    _folder=folder,
                ) -> None:
                    page = visit.page
                    if _state.region:
                        target = page.locator(_state.region)
                        expect(target).to_be_visible()
                        box = target.bounding_box()
                        assert box is not None
                        vp = page.viewport_size
                        assert vp is not None
                        x = max(0, box["x"] - 8)
                        y = max(0, box["y"] - 8)
                        visit.reading["region"] = {
                            k: v * scale
                            for k, v in {
                                "x": x,
                                "y": y,
                                "width": min(vp["width"], box["x"] + box["width"] + 8)
                                - x,
                                "height": min(
                                    vp["height"], box["y"] + box["height"] + 8
                                )
                                - y,
                            }.items()
                        }
                    styles = page.evaluate(styles_js, styled)
                    visit.reading["styles"] = {
                        k: styles["faces"][face]
                        for k, face in styles["elements"].items()
                    }
                    visit.reading["geometry"] = _read_geometry(
                        page, _state.upgraded, idioms
                    )
                    (_folder / f"{arm}.png").write_bytes(screenshot(page))

                stack = ExitStack()
                found = dict(
                    stack.enter_context(
                        visits(
                            browser,
                            arms,
                            state,
                            sources[state.name],
                            Path(msg["scratch"]),
                            window=Window(
                                (win["width"], win["height"]),
                                touch=bool(win["touch"]),
                            ),
                            scheme=cfg["scheme"],
                            read=capture,
                            scale=scale,
                            authored=bool(cfg["authored"]),
                        )
                    )
                )
                payload = {
                    arm: {
                        "region": v.reading.get("region"),
                        "styles": v.reading.get("styles"),
                        "geometry": v.reading.get("geometry") or [],
                        "error": said(v.error) if v.error is not None else None,
                        "traceback": "".join(traceback.format_exception(v.error))
                        if v.error is not None
                        else None,
                    }
                    for arm, v in found.items()
                }
                print(json.dumps(payload), file=proto, flush=True)
            elif cmd == "declarations":
                assert found is not None
                readers = {arm: _declaration_reader(v.page) for arm, v in found.items()}
                decls = {
                    arm: {key: reader(key) for key in msg["keys"]}
                    for arm, reader in readers.items()
                }
                print(json.dumps(decls), file=proto, flush=True)
            elif cmd == "close":
                if stack is not None:
                    stack.close()
                    stack = found = None
                print("{}", file=proto, flush=True)


if __name__ == "__main__":
    main()
