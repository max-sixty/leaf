"""The load diagnostic must not manufacture failures, change its candidate or leave its
load running."""

import importlib
import os
import subprocess
import sys
from pathlib import Path
from threading import Thread

import pytest
from click.testing import CliRunner
from interact_support import STATED_TIMEOUT, wait_for


@pytest.mark.parametrize("scenario", ["output", "candidate"])
def test_flake_copies_share_a_snapshot_but_not_outputs(tmp_path, monkeypatch, scenario):
    flake = importlib.import_module("leaf_dev.commands.suite.flake")
    arms = importlib.import_module("leaf_dev.arms")
    suite = importlib.import_module("leaf_dev.commands.suite._runs")
    root = tmp_path / "candidate"
    root.mkdir()
    subprocess.run(["git", "init", "-q", root], check=True)
    subprocess.run(
        [
            "git",
            "-C",
            root,
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.com",
            "commit",
            "-q",
            "--allow-empty",
            "-m",
            "Empty baseline",
        ],
        check=True,
    )
    # Untracked files and edits, rather than HEAD, are the candidate.
    (root / "input.txt").write_text("candidate")
    started = tmp_path / "started"
    # Each copy records whether it runs in macOS's background band.
    bands = tmp_path / "bands"
    (root / "test_candidate.py").write_text(
        "from pathlib import Path\nimport os, time\n"
        "def test_candidate():\n"
        " root = Path(__file__).parent\n"
        f" Path({str(started)!r}).touch()\n"
        # A failing browser test's picture, which outlives its copy's checkout.
        " screens = root / '.tmp' / 'test-results' / 'screens'\n"
        " screens.mkdir(parents=True)\n"
        " (screens / 'page.png').touch()\n"
        + (
            f" open({str(bands)!r}, 'a').write("
            "str(os.getpriority(os.PRIO_DARWIN_PROCESS, 0)))\n"
            if sys.platform == "darwin"
            else ""
        )
        + (
            " output = root / '.tmp' / 'fixed-output'\n"
            " output.parent.mkdir(exist_ok=True)\n"
            " with output.open('x'):\n  time.sleep(0.3)\n"
            " output.unlink()\n"
            if scenario == "output"
            else " time.sleep(0.3)\n assert (root / 'input.txt').read_text() == 'candidate'\n"
        )
    )
    monkeypatch.setattr(flake, "ROOT", root)
    monkeypatch.setattr(arms, "ROOT", root)
    monkeypatch.setattr(suite, "ROOT", root)
    monkeypatch.setattr(flake, "OUT", root / ".tmp" / "flake")
    monkeypatch.setenv(
        "PATH", str(Path(sys.executable).parent) + os.pathsep + os.environ["PATH"]
    )
    editor = None
    if scenario == "candidate":

        def edit():
            wait_for(started.exists, bool, failure=lambda: "test never started")
            (root / "input.txt").write_text("later edit")

        editor = Thread(target=edit)
        editor.start()
    try:
        result = CliRunner().invoke(
            flake.flake,
            ["--copies", "4", "--workers", "2", "--load", "1", "test_candidate.py"],
        )
    finally:
        if editor:
            editor.join(timeout=STATED_TIMEOUT)
    assert result.exit_code == 0, result.output
    assert "| 4 | 0 | 0 | 0 | 0 |" in result.output
    assert (
        len(list((root / ".tmp" / "flake").glob("run-*/copy-*-screens/page.png"))) == 4
    )
    # The busy loop ended with the command that started it.
    spinning = ["pgrep", "-P", str(os.getpid()), "-f", "os.getppid"]
    assert subprocess.run(spinning, capture_output=True).stdout == b""
    if flake.BACKGROUND:
        assert bands.read_text() == "1111"


def test_flake_counts_each_repeat_of_a_playwright_spec(tmp_path, monkeypatch):
    flake = importlib.import_module("leaf_dev.commands.suite.flake")
    repo = Path(flake.__file__).parents[4]
    (tmp_path / "node_modules").symlink_to(repo / "node_modules")
    (tmp_path / "playwright.config.ts").write_text(
        'import { defineConfig } from "playwright/test";\n'
        'export default defineConfig({ testDir: "e2e",'
        ' projects: [{ name: "a" }, { name: "b" }] });\n'
    )
    (tmp_path / "e2e").mkdir()
    (tmp_path / "e2e" / "probe.spec.ts").write_text(
        'import { expect, test } from "playwright/test";\n'
        'test.describe("probe", () => {\n'
        '  test("fails on odd repeats", async ({}, info) => {\n'
        "    expect(info.repeatEachIndex % 2).toBe(0);\n"
        "  });\n"
        '  test("skips", async () => test.skip());\n'
        '  test("fails as expected", async () => { test.fail(); expect(0).toBe(1); });\n'
        '  test("passes when expected to fail", async () => { test.fail(); });\n'
        "});\n"
    )
    monkeypatch.setattr(flake, "ROOT", tmp_path)
    monkeypatch.setattr(flake, "OUT", tmp_path / ".tmp" / "flake")
    monkeypatch.setattr(flake, "PLAYWRIGHT_CONFIG", tmp_path / "playwright.config.ts")
    run = CliRunner().invoke
    result = run(
        flake.flake, ["--copies", "3", "--project", "a", "e2e/probe.spec.ts:3"]
    )
    assert result.exit_code == 1, result.output
    assert "| `e2e/probe.spec.ts:3 › probe › fails on odd repeats [a]` | 2 | 1 |" in (
        result.output
    )
    assert "e2e/probe.spec.ts:4: Error: expect(received).toBe" in result.output
    # A selection that names no test is refused rather than read as a green run.
    result = run(flake.flake, ["e2e/probe.spec.ts:3", "e2e/probe.spec.ts:5"])
    assert "Playwright ran no test e2e/probe.spec.ts:5 names." in result.output
    # A describe's line runs its tests, and Playwright's verdict decides each: a
    # `test.fail()` test passes when it fails.
    result = run(
        flake.flake, ["--copies", "1", "--project", "a", "e2e/probe.spec.ts:2"]
    )
    assert "| `e2e/probe.spec.ts:7 › probe › fails as expected [a]` | 1 | 0 |" in (
        result.output
    )
    assert "probe › passes when expected to fail [a]` | 0 | 1 |" in result.output
    assert "passed, but expected to be failed" in result.output
    result = run(flake.flake, ["--project", "a", "test_x.py"])
    assert result.exit_code == 2, result.output
