"""Leaf in the oldest Safari it supports on a Mac, beside the newest WebKit.

The test fails when a part of Leaf is missing from the old build, has another size there
or stands somewhere else. Both builds draw the same states on the same machine in one
run, so a change to Leaf's look needs no edit here.

`OLD` is Playwright 1.59, whose WebKit calls itself 26.4. It stands for Safari 26.2, the
oldest Leaf supports on a Mac, to 26.5: it has the style faults seen in 26.5
(`browser/browser-support.md`, "Style rules Safari 26 loses"), and Playwright
1.60's doesn't. Delete this module and `tests/drawn_parts.py` once the floors for Safari
and iOS in that file pass 26.5."""

import json
import os
import shutil
import subprocess
import sys

import pytest

from leaf_dev import ROOT
from leaf_dev.states import STATES

OLD = ("uv", "run", "--no-sync", "--with", "playwright==1.59.0", "python")
SCREENS = ROOT / ".tmp/test-results/screens"
# How far apart, in CSS pixels, two boxes may be before someone would see it.
SEEN = 2
# The few presses that open the most of what Leaf draws, by their names in
# `leaf_dev.states`.
PRESSED = (
    "triage-anchored-comment-box-long",  # a long comment on selected words
    "drawing-comment",  # a comment on a drawing, in the gallery of widgets
    "walkthrough-diff-comment",  # a comment on a diff's line
    "plan-card-reply-long",  # a long reply in a thread
    "thread-choice-hints-card",  # a choice asked in a thread
    "plan-more",  # the menu
    "ship-threads",  # Threads
    "hub-choice-answered",  # a choice answered
    "explorer-answer-held",  # a playground's form sent
)


def differences(old: dict, new: dict) -> list[str]:
    """Each part that is missing from one build, has another size, or stands elsewhere
    in the part around it. A part that only grew with one inside it goes unsaid, and
    those that only moved come last, since a resized one pushes what follows it. In each
    group the largest difference comes first."""

    def off(key: str) -> list[float]:
        pair = zip(old[key]["box"], new[key]["box"], strict=True)
        return [a - b for a, b in pair]

    def said(part: dict) -> str:
        x, y, width, height = map(round, part["box"])
        return f"{width}x{height} at ({x}, {y})"

    found = []
    # How the parts directly inside each part changed size.
    resizes: dict[str, set[tuple[int, int]]] = {}
    shows = {
        key
        for build in (old, new)
        for key, part in build.items()
        if part["showing"] > SEEN
    }
    for key in sorted(shows, key=lambda key: -key.count(" > ")):
        # The nearest part around it that shows in either build. One that shows in only
        # one of them is told as missing, with everything in it.
        around = key.rpartition(" > ")[0]
        while around and around not in old and around not in new:
            around = around.rpartition(" > ")[0]
        if around and not (around in old and around in new):
            continue
        if not (key in old and key in new):
            part = old.get(key) or new[key]
            where = "the newest build" if key in old else "the old Safari"
            words = f"missing from {where}, and {said(part)} in the other"
            found.append((0, -max(part["box"][2:]), f"{key}\n    {words}"))
            continue
        x, y, width, height = off(key)
        around_x, around_y = off(around)[:2] if around else (0, 0)
        moved = min(max(abs(x), abs(y)), max(abs(x - around_x), abs(y - around_y)))
        resized = max(abs(width), abs(height))
        size = (round(width), round(height))
        if resized > SEEN:
            resizes.setdefault(around, set()).add(size)
            if size in resizes.get(key, ()):
                resized = 0
        if max(resized, moved) > SEEN:
            words = (
                f"{said(old[key])} in the old Safari, {said(new[key])} in the newest"
            )
            only_moved = resized <= SEEN
            amount = moved if only_moved else resized
            found.append((only_moved, -amount, f"{key}\n    {words}"))
    return [words for *_, words in sorted(found)]


@pytest.mark.skipif(
    sys.platform == "darwin", reason="Linux shows the faults, and has more runners"
)
@pytest.mark.network
def test_the_oldest_safari_draws_what_the_newest_webkit_draws(
    spawn, tmp_path, subtests
):
    subprocess.run(
        [*OLD, "-m", "playwright", "install", "webkit"],
        check=True,
        cwd=ROOT,
        # Without this, Playwright removes browsers it thinks no checkout uses.
        env={**os.environ, "PLAYWRIGHT_SKIP_BROWSER_GC": "1"},
    )
    engines = {"old": OLD, "new": (sys.executable,)}
    reading = {}
    for engine, python in engines.items():
        (tmp_path / engine).mkdir()
        with (tmp_path / f"{engine}.log").open("w") as log:
            reading[engine] = spawn(
                [*python, ROOT / "tests/drawn_parts.py", tmp_path / engine, *PRESSED],
                cwd=ROOT,
                stdin=subprocess.PIPE,
                stdout=log,
                stderr=subprocess.STDOUT,
            )
    for engine, process in reading.items():
        assert process.wait() == 0, (tmp_path / f"{engine}.log").read_text()
    sources = {state.name: state.source for state in STATES}
    for name in PRESSED:
        with subtests.test(name):
            old, new = (
                json.loads((tmp_path / engine / f"{name}.json").read_text())
                for engine in engines
            )
            broken = [
                f"the {build} build failed on the way:\n{found['error']}"
                for build, found in (("old", old), ("newest", new))
                if "error" in found
            ]
            wrong = broken or differences(old["parts"], new["parts"])
            if wrong:
                SCREENS.mkdir(parents=True, exist_ok=True)
                pictures = []
                for engine in engines:
                    for taken in sorted((tmp_path / engine).glob(f"{name}.*.png")):
                        kept = SCREENS / f"old-safari-{engine}-{taken.name}"
                        shutil.copy(taken, kept)
                        pictures.append(str(kept.relative_to(ROOT)))
                count = (
                    "" if broken else f" {len(wrong)} parts differ in the old Safari"
                )
                pytest.fail(
                    f"{sources[name]}, at {name} (dev/leaf_dev/states.py):{count}\n"
                    + "\n".join(wrong[:6])
                    + "\npictures: "
                    + ", ".join(pictures),
                    pytrace=False,
                )
