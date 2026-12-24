"""Stills report failed catalogue states and compare the captures that complete."""

import io
import tempfile
from contextlib import contextmanager, nullcontext
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace

import pytest
from click.testing import CliRunner
from PIL import Image
from selenium.webdriver.remote.webdriver import WebDriver

from leaf_dev import visits
from leaf_dev.arms import Arm
from leaf_dev.browser import WINDOWS, Window
from leaf_dev.commands import stills
from leaf_dev.states import State


@pytest.fixture
def stills_catalogue(tmp_path, monkeypatch):
    """Replace build/server/browser boundaries, retaining the command, the loop
    through the arms, drivers, screenshots, crops and style comparison. Image
    comparison stands in for its browser module, and each arm's page computes and
    declares its name as the root's colour, so this tests catalogue orchestration
    without launching a browser.
    """
    visited = []

    def assertions(page):
        visited.append(("assertions", page.url))
        if page.url == "base":
            raise AssertionError("Missing pasted image\nCall log: waiting for image")
        raise AssertionError

    def partial(page):
        visited.append(("partial", page.url))
        if page.url == "head":
            raise RuntimeError("Driver lost its target")

    def healthy(page):
        visited.append(("healthy", page.url))

    states = (
        State("assertions", "fixture", assertions),
        State("partial", "fixture", partial),
        State("healthy", "fixture", healthy),
    )
    out = tmp_path / "stills"
    out.mkdir()
    arms = {
        arm: Arm(tmp_path / arm, commit)
        for arm, commit in (("base", "b" * 40), ("head", "a" * 40))
    }

    served = []

    @contextmanager
    def serving_source(arm_dir, source, destination, log):
        served.append(destination.parent.name)
        yield arm_dir.name

    windows = []
    white = io.BytesIO()
    Image.new("RGB", (4, 4), "white").save(white, "PNG")

    @contextmanager
    def tab(browser, window, scheme, *, motion, scale, person):
        windows.append((window, scheme))
        page = SimpleNamespace(
            url="",
            screenshot=white.getvalue,
            on=lambda event, listener: None,
            add_init_script=lambda *, path: None,
            is_closed=lambda: False,
        )

        def evaluate(script, argument=None):
            if script == stills.STYLES:
                return {
                    "faces": [[page.url, *[""] * (len(stills.STYLED) - 1)]],
                    "elements": {"html": 0},
                }
            # Probe's own readings, which stills doesn't read.
            return {"supported": False}

        page.evaluate = evaluate
        yield page

    compared = []
    catalogue = SimpleNamespace(
        out=out,
        states=states,
        visited=visited,
        served=served,
        windows=windows,
        compared=compared,
        compare=lambda name: {"changed": 1, "regions": []},
    )

    @contextmanager
    def differences(destination, browser):
        def compare(name):
            compared.append(name)
            return catalogue.compare(name)

        yield compare

    monkeypatch.setattr(stills, "STATES", states)
    monkeypatch.setattr(stills, "run_directory", lambda path: out)
    monkeypatch.setattr(stills, "choose_arms", lambda base, scratch: arms)
    monkeypatch.setattr(stills, "named_source", lambda name: tmp_path / name)
    monkeypatch.setattr(stills, "launch", lambda engine, scheme: nullcontext("browser"))
    monkeypatch.setattr(visits, "serving_source", serving_source)
    monkeypatch.setattr(visits, "tab", tab)
    monkeypatch.setattr(
        visits, "load", lambda page, address: setattr(page, "url", address)
    )
    monkeypatch.setattr(visits, "settle", lambda page: None)
    monkeypatch.setattr(
        stills,
        "declarations",
        lambda page: lambda key: [f"{key} {{ color: {page.url}; }}"],
    )
    monkeypatch.setattr(stills, "differences", differences)
    return catalogue


def test_a_failed_driver_preserves_other_states_and_both_arm_diagnostics(
    stills_catalogue, monkeypatch
):
    out = stills_catalogue.out
    states = stills_catalogue.states
    visited = stills_catalogue.visited
    compared = stills_catalogue.compared

    result = CliRunner().invoke(stills.stills)

    assert result.exit_code == 1, result.output
    assert visited == [
        (state.name, arm) for state in states for arm in ("base", "head")
    ]
    assert compared == ["healthy"]
    base_error = (out / "assertions" / "base-error.txt").read_text()
    assert "Traceback (most recent call last):" in base_error
    assert (
        "AssertionError: Missing pasted image\nCall log: waiting for image"
        in base_error
    )
    assert (
        (out / "assertions" / "head-error.txt").read_text().endswith("AssertionError\n")
    )
    assert (
        (out / "partial" / "head-error.txt")
        .read_text()
        .endswith("RuntimeError: Driver lost its target\n")
    )
    assert not (out / "partial" / "base-error.txt").exists()
    assert not list((out / "healthy").glob("*-error.txt"))
    assert (out / "partial" / "base.png").is_file()
    assert not (out / "partial" / "head.png").exists()
    assert all(
        (out / "healthy" / name).is_file()
        for name in (
            "base.png",
            "head.png",
            "base-crop.png",
            "head-crop.png",
            "diff.png",
        )
    )
    assert (out / "healthy" / "styles.txt").read_text() == (
        "color: base -> head  x1\n"
        "    html\n"
        "declarations that differ, on each group's first element\n"
        "    html\n"
        "        - html { color: base; }\n"
        "        + html { color: head; }\n"
    )
    assert result.output.replace(str(out), "<stills>") == (
        "base bbbbbbbbbb vs head aaaaaaaaaa\n"
        "  failed  assertions on base: Missing pasted image; on head: AssertionError\n"
        "  failed  partial on head: Driver lost its target\n"
        "  changed healthy: 1 px, 1 styles -> <stills>/healthy\n"
        "0 of 3 states unchanged\n"
        "files in <stills>\n"
    )

    monkeypatch.setattr(stills, "STATES", (State("clean", "fixture"),))
    result = CliRunner().invoke(stills.stills)
    assert result.exit_code == 0, result.output

    def interrupted(page):
        raise KeyboardInterrupt

    monkeypatch.setattr(stills, "STATES", (State("interrupt", "fixture", interrupted),))
    compared.clear()
    result = CliRunner().invoke(stills.stills)
    assert result.exit_code != 0
    assert "Aborted!" in result.output
    assert not compared
    assert not list((out / "interrupt").glob("*-error.txt"))


@pytest.mark.parametrize("phase", ("comparison", "crop"))
def test_a_failed_analysis_preserves_later_comparisons_and_crops(
    stills_catalogue, monkeypatch, phase
):
    out = stills_catalogue.out
    monkeypatch.setattr(
        stills,
        "STATES",
        (
            State("broken", "fixture"),
            stills_catalogue.states[-1],
        ),
    )
    original_compare = stills_catalogue.compare
    original_crop = stills.crop
    cropped = []

    def compare(name):
        if phase == "comparison" and name == "broken":
            raise RuntimeError("Image decoding failed")
        return original_compare(name)

    def crop(folder, regions, *, framing):
        cropped.append(folder.name)
        if phase == "crop" and folder.name == "broken":
            raise RuntimeError("Crop writing failed")
        return original_crop(folder, regions, framing=framing)

    monkeypatch.setattr(stills_catalogue, "compare", compare)
    monkeypatch.setattr(stills, "crop", crop)

    result = CliRunner().invoke(stills.stills)

    assert result.exit_code == 1, result.output
    assert stills_catalogue.compared == ["broken", "healthy"]
    assert cropped == (["healthy"] if phase == "comparison" else ["broken", "healthy"])
    assert (out / "healthy" / "head-crop.png").is_file()
    assert (out / "healthy" / "diff.png").is_file()
    assert not (out / "broken" / "diff.png").exists()
    message = (
        "Image decoding failed" if phase == "comparison" else "Crop writing failed"
    )
    assert (
        (out / "broken" / "comparison-error.txt")
        .read_text()
        .endswith(f"RuntimeError: {message}\n")
    )
    assert result.output.replace(str(out), "<stills>") == (
        "base bbbbbbbbbb vs head aaaaaaaaaa\n"
        f"  failed  broken on comparison: {message}\n"
        "  changed healthy: 1 px, 1 styles -> <stills>/healthy\n"
        "0 of 2 states unchanged\n"
        "files in <stills>\n"
    )


def test_the_run_opens_each_state_in_its_own_window_unless_told_another(
    stills_catalogue, monkeypatch, tmp_path
):
    short = Window((1440, 480))
    finger = Window((1440, 900), touch=True)
    monkeypatch.setattr(
        stills,
        "STATES",
        (
            State("anywhere", "fixture"),
            State("short", "fixture", window=short),
            State("finger", "fixture", window=finger),
        ),
    )

    def windows(*options):
        """The window and scheme of each tab a run with `options` opens."""
        out = Path(tempfile.mkdtemp(dir=tmp_path))
        monkeypatch.setattr(stills, "run_directory", lambda path: out)
        stills_catalogue.windows.clear()
        result = CliRunner().invoke(stills.stills, options)
        assert result.exit_code == 0, result.output
        return set(stills_catalogue.windows)

    assert windows() == {
        (WINDOWS["macbook"], "light"),
        (short, "light"),
        (finger, "light"),
    }
    # A size --viewport spells has a mouse, in place of the state's finger.
    assert windows("--viewport", "390x844", "--scheme", "dark") == {
        (Window((390, 844)), "dark")
    }
    # A named window brings its pointer.
    assert windows("--viewport", "phone") == {(WINDOWS["phone"], "light")}
    # --touch puts each state's own window under a finger.
    assert windows("--touch") == {
        (replace(WINDOWS["macbook"], touch=True), "light"),
        (Window(short.size, touch=True), "light"),
        (finger, "light"),
    }


def test_a_state_the_engine_cannot_reach_fails_before_its_page_is_built(
    stills_catalogue, monkeypatch
):
    """Safari on the iOS simulator takes no input and holds no request, so a state with
    an input, or one shown before its widgets upgrade, fails there unbuilt."""
    monkeypatch.setattr(
        stills,
        "STATES",
        (State("held", "fixture", upgraded=False), stills_catalogue.states[-1]),
    )
    simulator = WebDriver.__new__(WebDriver)
    monkeypatch.setattr(stills, "launch", lambda engine, scheme: nullcontext(simulator))

    result = CliRunner().invoke(stills.stills, ["--browser", "ios"])

    assert result.exit_code == 1, result.output
    assert "failed  held on base: Safari on the iOS simulator can't show" in (
        result.output
    )
    assert "failed  healthy on base: Safari on the iOS simulator takes no input" in (
        result.output
    )
    assert stills_catalogue.served == []
    assert stills_catalogue.compared == []
