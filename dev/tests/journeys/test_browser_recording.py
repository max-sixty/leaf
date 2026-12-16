"""The probe records real Leaf and ordinary web journeys, including failures."""

import io
import json
import os
import subprocess
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from zipfile import ZipFile

import pytest
from interact_support import running_http_server
from PIL import Image
from PIL.GifImagePlugin import GifImageFile

from leaf_dev.arms import environment


@pytest.fixture(name="trace_launch_guard")
def trace_launch_guard_fixture(tmp_path):
    """Intercept Node's process-launch boundary instead of opening the desktop.

    The real viewer still runs. A launch records its attempted command and fails
    before affecting the user's machine; the legacy CLI is the positive control.
    The environment is the one eval agents receive, without harness detection.
    """
    attempted = tmp_path / "launches.jsonl"
    guard = tmp_path / "launch-guard.cjs"
    guard.write_text(
        'const fs = require("node:fs");\n'
        'const child = require("node:child_process");\n'
        'for (const name of ["spawn", "spawnSync", "exec", "execSync", '
        '"execFile", "execFileSync", "fork"]) {\n'
        "  child[name] = (...args) => {\n"
        f"    fs.appendFileSync({json.dumps(str(attempted))}, "
        'JSON.stringify({name, args}) + "\\n");\n'
        '    throw new Error("desktop launch intercepted");\n'
        "  };\n"
        "}\n"
    )
    env = environment()
    for key in ("CLAUDECODE", "COPILOT_CLI"):
        env.pop(key, None)
    env["NODE_OPTIONS"] = (
        f"{os.environ.get('NODE_OPTIONS', '')} --require {json.dumps(str(guard))}"
    ).strip()
    return env, attempted


@pytest.mark.parametrize(
    "outcome", ["success", "checkpoints", "assertion", "closed-page"]
)
def test_recorded_web_journey_keeps_evidence_on_success_and_failure(tmp_path, outcome):
    fails = outcome in {"assertion", "closed-page"}
    (tmp_path / "index.html").write_text(
        "<button onclick=\"this.textContent='Done'\">Start</button><input>"
    )
    journey = tmp_path / "journey.py"
    journey.write_text(
        "from playwright.sync_api import expect\n"
        "def run(page):\n"
        "    page.get_by_role('button', name='Start').click()\n"
        "    page.locator('input').fill('A saved journey')\n"
        "    page.keyboard.press('ArrowLeft')\n"
        "    expect(page.locator('input')).to_have_value('A saved journey')\n"
        + ("    page.close()\n" if outcome == "closed-page" else "")
        + (
            "    assert False\n"
            if fails
            else "    return page.locator('input').input_value()\n"
        )
    )
    output = tmp_path / "capture"
    if outcome == "closed-page":
        previous = output / "head"
        previous.mkdir(parents=True)
        (previous / "video.webm").write_bytes(b"a video from the previous run")
    handler = partial(SimpleHTTPRequestHandler, directory=str(tmp_path))
    with running_http_server(ThreadingHTTPServer(("127.0.0.1", 0), handler)) as httpd:
        result = subprocess.run(
            [
                sys.executable,
                "-m",
                "leaf_dev",
                "probe",
                f"http://127.0.0.1:{httpd.server_port}/",
                "--journey",
                str(journey),
                "--record",
                str(output),
                "--gif",
                "--actions",
                "--viewport",
                "640x480",
                *(["--checkpoint-images"] if outcome == "checkpoints" else []),
            ],
            capture_output=True,
            text=True,
            check=False,
        )
    assert result.returncode == int(fails), result.stdout + result.stderr
    reading = json.loads(result.stdout.splitlines()[0])
    if fails:
        assert reading["failed"] == "journey: AssertionError"
    else:
        assert reading["result"] == "A saved journey"
    recorded = output / "head"
    assert reading["recording"] == str(recorded)
    with ZipFile(recorded / "trace.zip") as trace:
        assert trace.testzip() is None
        assert trace.namelist()
        records = [
            json.loads(line)
            for name in trace.namelist()
            if name.endswith(".trace")
            for line in trace.read(name).splitlines()
        ]
        assert "aria-snapshot" in {row["type"] for row in records}
        screenshots = [row for row in records if row["type"] == "screenshot"]
        if outcome == "checkpoints":
            expectation = next(
                row
                for row in records
                if row["type"] == "before" and row.get("method") == "expect"
            )
            image = next(
                row
                for row in screenshots
                if row["callId"] == expectation["callId"] and row["phase"] == "after"
            )
            with Image.open(io.BytesIO(trace.read(image["file"]))) as png:
                assert png.format == "PNG"
                assert png.size == (640, 480)
        else:
            assert not screenshots
    if outcome == "closed-page":
        assert not (recorded / "video.webm").exists()
    else:
        assert (recorded / "video.webm").stat().st_size > 1000
    with Image.open(recorded / "recording.gif") as gif:
        assert gif.size == (640, 480)
        assert isinstance(gif, GifImageFile)
        assert gif.n_frames > 1


def test_recorded_leaf_source_still_uses_its_readiness_contract(tmp_path):
    output = tmp_path / "capture"
    previous = output / "head"
    previous.mkdir(parents=True)
    (previous / "recording.gif").write_bytes(b"a GIF from the previous run")
    (previous / "notes.txt").write_text("Keep notes beside the capture")
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "leaf_dev",
            "probe",
            "review-a-plan",
            "--do",
            "press:Tab",
            "--record",
            str(output),
            "--js",
            "matchMedia('(prefers-reduced-motion: reduce)').matches",
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    reading = json.loads(result.stdout)
    assert "startup" in reading
    assert reading["console"] == []
    assert reading["result"] is False
    assert (output / "head" / "trace.zip").is_file()
    assert (output / "head" / "video.webm").stat().st_size > 1000
    assert not (previous / "recording.gif").exists()
    assert (previous / "notes.txt").read_text() == "Keep notes beside the capture"

    def trace_methods(path):
        with ZipFile(path) as trace:
            return {
                record.get("method")
                for name in trace.namelist()
                if name.endswith(".trace")
                for line in trace.read(name).splitlines()
                if (record := json.loads(line))["type"] == "before"
            }

    assert "goto" not in trace_methods(output / "head" / "trace.zip")

    startup_output = tmp_path / "startup"
    startup = subprocess.run(
        [
            sys.executable,
            "-m",
            "leaf_dev",
            "probe",
            "review-a-plan",
            "--record",
            str(startup_output),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert startup.returncode == 0, startup.stdout + startup.stderr
    assert "goto" in trace_methods(startup_output / "head" / "trace.zip")


def test_probe_animations_records_shadow_transitions_and_web_animations():
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "leaf_dev",
            "probe",
            "worktree-diffs",
            "--animations",
            "--do",
            "click:.lf-diff-fold > summary",
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    reading = json.loads(result.stdout)
    assert reading["console"] == []
    transitions = [
        item
        for item in reading["animations"]
        if item["kind"] == "transition"
        and item.get("pseudo") == "::before"
        and item["properties"] == ["rotate"]
    ]
    assert transitions, reading["animations"]
    assert transitions[0]["step"] == "click:.lf-diff-fold > summary"
    assert transitions[0]["inputs"] > 0
    assert transitions[0]["duration"] > 0

    # An in-page link's arrival tints its destination through Web Animations
    # (browser/runtime/dom/motion.ts, `backgroundFlash`).
    arrival_step = "click:a[href='#dc-editor:values-production:8']"
    arrival = subprocess.run(
        [
            sys.executable,
            "-m",
            "leaf_dev",
            "probe",
            "deploy-config",
            "--animations",
            "--do",
            arrival_step,
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert arrival.returncode == 0, arrival.stdout + arrival.stderr
    arrival_reading = json.loads(arrival.stdout)
    web = [
        item
        for item in arrival_reading["animations"]
        if item["kind"] == "web" and item["step"] == arrival_step
    ]
    assert web, arrival_reading["animations"]
    assert all(item["duration"] > 0 and item["inputs"] > 0 for item in web), web
