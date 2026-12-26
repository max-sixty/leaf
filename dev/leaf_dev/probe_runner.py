"""Python Playwright runner for `leaf-dev probe` (`dev/ts/commands/probe.ts`).

Reads one JSON request from stdin, resolves arms, source, and window through Leaf's
canonical Python helpers (`arms`, `browser`, `example_data`, `visits`), and prints the
arm readings as JSON to the original stdout while sending journey `print()` output
straight to stderr.
"""

from __future__ import annotations

import json
import runpy
import sys
import traceback
from collections.abc import Callable
from pathlib import Path
from typing import Any

import click
from playwright.sync_api import Page

from leaf_dev import ROOT
from leaf_dev.arms import Arm, arm_commit, choose_arms
from leaf_dev.browser import (
    WINDOWS,
    chosen_window,
    launch,
    parse_window,
    screenshot,
)
from leaf_dev.example_data import named_source
from leaf_dev.frames import SCRIPT as FRAMES_SCRIPT
from leaf_dev.recording import recording
from leaf_dev.states import STATES, State
from leaf_dev.visits import Visit, said, visits

ANIMATIONS_SCRIPT = ROOT / "dev" / "leaf_dev" / "animations.js"

BEGIN_FRAMES = """(expression) => {
  let read = null;
  try { const v = (0, eval)(`(${expression})`); if (typeof v === "function") read = v; }
  catch (e) { if (e instanceof SyntaxError) throw e; }
  read ??= () => (0, eval)(`(${expression})`);
  lfFrames.begin(() => { try { return read(); } catch (e) { return { error: String(e) }; } });
}"""

STEP_VERBS: dict[str, Callable[[Page, str], object]] = {
    "press": lambda page, arg: page.keyboard.press(arg),
    "type": lambda page, arg: page.keyboard.type(arg),
    "click": lambda page, arg: page.locator(arg).first.click(),
    "focus": lambda page, arg: page.locator(arg).first.focus(),
}


def _make_step(verb: str, arg: str) -> Callable[[Page], object]:
    action = STEP_VERBS[verb]
    return lambda page: action(page, arg)


def _wrap_animation_step(
    label: str, action: Callable[[Page], object]
) -> Callable[[Page], object]:
    def run(page: Page) -> object:
        page.evaluate("name => globalThis.lfAnimations?.step(name)", label)
        return action(page)

    return run


def main() -> None:
    proto = sys.stdout
    sys.stdout = sys.stderr
    cfg: dict[str, Any] = json.load(sys.stdin)

    try:
        viewport = parse_window(cfg["viewport"]) if cfg["viewport"] else None
        if cfg["stateName"]:
            state = next((s for s in STATES if s.name == cfg["stateName"]), None)
            if state is None:
                sys.exit(f"unknown state {cfg['stateName']!r}")
            source: Path | str = named_source(state.source)
        else:
            raw: str = cfg["source"]
            source = (
                raw
                if cfg["isUrl"]
                else (
                    Path(raw).expanduser().resolve()
                    if raw.endswith(".html")
                    else named_source(raw)
                )
            )
            state = State(str(source), str(source))
        window = chosen_window(
            state.window if cfg["stateName"] else WINDOWS["macbook"],
            viewport,
            cfg["touch"],
        )
        run: Callable[[Page], object] | None = None
        if cfg["journey"]:
            candidate = runpy.run_path(cfg["journey"]).get("run")
            if not callable(candidate):
                sys.exit("the journey must define run(page)")
            run = candidate
        arms = (
            {"head": Arm(ROOT, arm_commit(None))}
            if cfg["isUrl"]
            else choose_arms(cfg["base"], Path(cfg["built"]))
        )
    except click.ClickException as error:
        sys.exit(error.format_message())
    except ValueError as error:
        sys.exit(str(error))

    steps: list[tuple[str, Callable[[Page], object]]] = [
        (s["raw"], _make_step(s["verb"], s["arg"])) for s in cfg["steps"]
    ]
    if cfg["animations"]:
        anim_js = ANIMATIONS_SCRIPT.read_text()

        def begin_animations(page: Page) -> None:
            page.evaluate(anim_js)
            page.evaluate("() => lfAnimations.begin()")

        steps = [
            ("animations", begin_animations),
            *[(label, _wrap_animation_step(label, act)) for label, act in steps],
        ]
        if run is not None:
            steps.append(
                (
                    "animations:journey",
                    lambda page: page.evaluate(
                        "() => globalThis.lfAnimations?.step('journey')"
                    ),
                )
            )

    if cfg["frames"]:
        frames_js = FRAMES_SCRIPT.read_text()
        frame_expr: str = cfg["frames"]

        def begin_frames(page: Page) -> None:
            page.evaluate(frames_js)
            page.evaluate(BEGIN_FRAMES, frame_expr)

        steps = [("frames", begin_frames), *steps]

    shots = Path(cfg["shots"]) if cfg["shots"] else None
    rec_dir = Path(cfg["recordDir"]) if cfg["recordDir"] else None
    recorded: set[str] = set()

    def read(arm: str, visit: Visit) -> None:
        if cfg["frames"]:
            visit.doing = "frames"
            visit.reading["frames"] = visit.page.evaluate(
                "() => globalThis.lfFrames?.end() ?? []"
            )
        if cfg["animations"]:
            visit.doing = "animations"
            visit.reading["animations"] = visit.page.evaluate(
                "() => globalThis.lfAnimations?.end() ?? []"
            )
        if cfg["js"]:
            visit.doing = "js"
            visit.reading["result"] = visit.page.evaluate(cfg["js"])
        if shots is not None:
            visit.doing = "shot"
            shot_path = shots / f"{arm}.png"
            visit.reading["shot"] = str(shot_path)
            shot_path.write_bytes(screenshot(visit.page))

    def record(page: Page, arm: str):
        assert rec_dir is not None
        recorded.add(arm)
        return recording(page, rec_dir / arm)

    out: list[dict[str, Any]] = []
    with (
        launch(cfg["engine"], cfg["scheme"]) as browser,
        visits(
            browser,
            arms,
            state,
            source,
            Path(cfg["built"]),
            window=window,
            scheme=cfg["scheme"],
            read=read,
            motion=cfg["motion"],
            log=Path(cfg["log"]) if cfg["log"] else None,
            authored=bool(cfg["authored"]),
            steps=steps,
            run=run,
            record=record if rec_dir is not None else None,
            throttle=cfg["throttle"],
        ) as each,
    ):
        for arm, visit in each:
            reading = dict(visit.reading)
            if rec_dir is not None and arm in recorded:
                reading["recording"] = str(rec_dir / arm)
            if "console" in reading:
                reading["console"] = [str(item) for item in reading["console"]]
            tb: str | None = None
            if visit.error is not None:
                reading["failed"] = f"{visit.doing}: {said(visit.error)}"
                tb = "".join(traceback.format_exception(visit.error))
            out.append(
                {
                    "arm": arm,
                    "commit": visit.commit,
                    "reading": reading,
                    "traceback": tb,
                }
            )
    print(json.dumps(out), file=proto, flush=True)


if __name__ == "__main__":
    main()
