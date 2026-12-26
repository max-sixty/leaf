"""Python Playwright runner for `leaf-dev words` (`dev/ts/commands/words.ts`).

Reads one JSON request from stdin, builds arms and runs each page's survey through
Leaf's canonical Python helpers (`arms`, `browser`, `example_data`, `in_page`,
`visits`), streaming one JSON line per completed page to the original stdout while
sending any other output to stderr.
"""

from __future__ import annotations

import json
import sys
import traceback
from pathlib import Path
from typing import Any

import click
from playwright.sync_api import Page

from leaf_dev.arms import Arm, choose_arms
from leaf_dev.browser import WINDOWS, launch, settle
from leaf_dev.example_data import named_source
from leaf_dev.in_page import key_routes, words_survey
from leaf_dev.states import State
from leaf_dev.visits import said, visits

OPENERS = {
    "comment.create",
    "page.search.open",
    "navigation.go-to.open",
    "command.reference.open",
    "select.mode.open",
}
SCROLLS = {"page.down", "page.up", "scroll.down", "scroll.up"}
LAST = {"history.undo"}
JOURNEYS = (
    ("comment.create", ("c",)),
    ("page.search.open", ("/", "type:the", "Enter", "n", "n", "Shift+n")),
    ("command.reference.open", ("?", "ArrowDown", "ArrowDown", "End")),
    ("select.mode.open", ("s", "ArrowDown", "ArrowDown")),
    (
        "navigation.go-to.open",
        ("g", "Shift+v", "v", "h", "h", "Shift+h", "g", "Shift+v", "v"),
    ),
    ("question.next", ("q", "ArrowDown", "ArrowDown")),
    ("thread.next", ("t", "Escape", "t")),
)
WALK_KEYS = ("ArrowDown", "ArrowRight", "End")
TAB_STOPS = 150
SETTLE_MS = 300
LATER_MS = 4500


def _signature(reading: dict[str, Any]) -> tuple[Any, ...]:
    return tuple(
        reading[key]
        for key in ("seat", "says", "walk", "focus", "view", "scroll", "press")
    )


class _Survey:
    def __init__(self, page: Page, shots: Path, out: Path):
        self.page = page
        self.shots = shots
        self.out = out
        self.rows: list[dict[str, Any]] = []
        self.rest: tuple[Any, ...] = ()

    def press(self, key: str) -> None:
        if key.startswith("type:"):
            self.page.keyboard.type(key.removeprefix("type:"))
        else:
            self.page.keyboard.press(key.replace("Mod+", "ControlOrMeta+"))

    def observe(self, step: str) -> dict[str, Any]:
        page = self.page
        page.wait_for_timeout(SETTLE_MS)
        now = words_survey.read(page)
        shot = self.shots / f"{len(self.rows):03d}.jpg"
        shot.write_bytes(page.screenshot(type="jpeg", quality=60))
        page.clock.run_for(LATER_MS)
        page.wait_for_timeout(50)
        later = words_survey.read(page)
        row = {
            "step": step,
            **now,
            "later": later["seat"],
            "later_says": later["says"],
            "heard_later": later["heard"],
            "shot": str(shot.relative_to(self.out)),
        }
        self.rows.append(row)
        return row

    def settle_rest(self) -> None:
        page = self.page
        page.keyboard.press("Escape")
        page.keyboard.press("Escape")
        page.wait_for_timeout(150)
        page.clock.run_for(LATER_MS)
        if _signature(words_survey.read(page)) == self.rest:
            return
        page.reload()
        settle(page)
        words_survey.listen(page)
        words_survey.read(page)

    def sequence(self, route: str, keys: tuple[str, ...], first: int = 0) -> None:
        for at, key in enumerate(keys):
            self.press(key)
            self.observe(f"{key} ({route})" if at == first else key)
        self.settle_rest()

    def run(self) -> list[dict[str, Any]]:
        words_survey.listen(self.page)
        self.rest = _signature(self.observe("at rest"))
        routes = key_routes.routes_at_rest(self.page)
        available = {route for route, _ in routes}
        for route, key in routes:
            if route not in OPENERS | SCROLLS | LAST:
                self.sequence(route, (key, key))
        for route, keys in JOURNEYS:
            if route in available:
                self.sequence(route, keys)
        if "navigation.go-to.open" in available:
            self.go_to()
        self.tab_through(available)
        for route, key in routes:
            if route in LAST:
                self.sequence(route, (key, key))
        return self.rows

    def go_to(self) -> None:
        self.press("g")
        seconds = [
            (route, key)
            for route, key in key_routes.routes_at_rest(self.page)
            if route
            not in {"navigation.go-to.back", "command.reference.open"} | SCROLLS
            and not key.startswith("Tab")
            and not key.startswith("Shift+Tab")
        ]
        self.settle_rest()
        for route, key in seconds:
            self.sequence(route, ("g", key), first=1)
        if any(route == "navigation.target" for route, _ in seconds):
            self.sequence("navigation.target", ("g", "a", "Tab", "Tab"), first=1)

    def tab_through(self, page_routes: set[str]) -> None:
        seen: set[str] = set()
        for _ in range(TAB_STOPS):
            self.page.keyboard.press("Tab")
            self.page.wait_for_timeout(60)
            focus = words_survey.focus(self.page)
            if focus["panel"] or focus["kind"] in seen:
                continue
            seen.add(focus["kind"])
            walks = key_routes.walks_here(self.page, sorted(page_routes)) or [
                (None, key) for key in WALK_KEYS
            ]
            for route, key in walks:
                self.page.keyboard.press(key)
                self.observe(
                    f"Tab to {focus['name']}, {key}" + (f" ({route})" if route else "")
                )
                self.page.keyboard.press("Shift+Tab")
                self.page.keyboard.press("Tab")


def _survey_page(
    browser: Any,
    arms: dict[str, Arm],
    name: str,
    source: Path,
    out: Path,
    scratch: Path,
) -> dict[str, dict[str, Any]]:
    lines: dict[str, dict[str, Any]] = {}
    for arm, version in arms.items():
        shots = out / "shots" / name / arm
        shots.mkdir(parents=True, exist_ok=True)

        def drive(page: Page, *, _shots=shots) -> list[dict[str, Any]]:
            page.clock.install()
            return _Survey(page, _shots, out).run()

        with visits(
            browser,
            {arm: version},
            State(name, str(source)),
            source,
            scratch / name,
            window=WINDOWS["macbook"],
            scheme="light",
            read=lambda _arm, _visit: None,
            run=drive,
        ) as each:
            _, visit = next(each)
            line: dict[str, Any] = {
                "page": name,
                "arm": arm,
                "commit": visit.commit,
                "rows": visit.reading.get("result", []),
            }
            if visit.error is not None:
                (out / f"{name}-{arm}-error.txt").write_text(
                    "".join(traceback.format_exception(visit.error))
                )
                line["failed"] = f"{visit.doing}: {said(visit.error)}"
            lines[arm] = line
    return lines


def main() -> None:
    proto = sys.stdout
    sys.stdout = sys.stderr
    cfg: dict[str, Any] = json.load(sys.stdin)
    out = Path(cfg["out"])
    scratch = Path(cfg["scratch"])

    try:
        pages = [(name, named_source(name)) for name in cfg["pages"]]
        arms = choose_arms(cfg["base"], scratch)
    except click.ClickException as error:
        sys.exit(error.format_message())
    except ValueError as error:
        sys.exit(str(error))

    with launch(cfg["engine"]) as browser:
        for name, source in pages:
            lines = _survey_page(browser, arms, name, source, out, scratch)
            print(json.dumps({"page": name, "lines": lines}), file=proto, flush=True)


if __name__ == "__main__":
    main()
