"""Development setup coordinates real callers around external installer commands."""

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
from interact_support import STATED_TIMEOUT, wait_for

INSTALLERS = {"browsers", "chrome", "pnpm-root"}
if sys.platform == "linux":
    INSTALLERS.add("fonts")


@pytest.fixture
def setup_process(tmp_path, spawn):
    """Replace network/package installers, retaining CLI, processes and native locks.

    Each checkout pins assets the machine's cache already holds, so setup fetches none
    unless a caller names another `revision`, whose download enters the `git` stand-in.

    Installers acknowledge entry before reading the worker-owned stdin pipe. A
    release byte lets one finish; worker death closes the pipe and frees all of
    them. The CLI wrapper observes actual lock contention before the native wait,
    using the same nonblocking acquisition as `lock_contention` does in-process.
    """
    tools = tmp_path / "tools"
    tools.mkdir()
    installer = (
        f"#!{sys.executable}\n"
        + """
import json
import os
import sys
from pathlib import Path

tool = Path(sys.argv[0]).name
args = sys.argv[1:]
if tool == "pnpm":
    key = "pnpm-root"
elif tool == "git":
    key = "git"
elif "fonts-dejavu" in args:
    key = "fonts"
else:
    key = "chrome" if args[-1] == "chrome" else "browsers"
events = Path(os.environ["SETUP_EVENTS"])
(events / (key + ".started")).write_text(json.dumps([tool, *args]))
hold = os.environ["SETUP_HOLD"]
if hold == key or hold == "pnpm" and tool == "pnpm":
    os.read(0, 1)
(events / (key + ".finished")).touch()
sys.exit(17 if os.environ["SETUP_FAIL"] == key else 0)
"""
    )
    for tool in ("uv", "pnpm", "sudo", "apt-get", "git"):
        path = tools / tool
        path.write_text(installer)
        path.chmod(0o755)
    caller = tmp_path / "caller.py"
    caller.write_text("""
import fcntl
import sys
from pathlib import Path

import leaf_dev

leaf_dev.ROOT = Path(sys.argv[1])
contended = Path(sys.argv[2])
native_flock = fcntl.flock

def observed_flock(fd, operation):
    if operation == fcntl.LOCK_EX:
        try:
            return native_flock(fd, operation | fcntl.LOCK_NB)
        except BlockingIOError:
            contended.touch()
    return native_flock(fd, operation)

fcntl.flock = observed_flock
from leaf_dev.cli import cli
cli(["setup"])
""")

    cache = tmp_path / "cache"
    (cache / "leaf-dev" / "leaf-assets" / "media").mkdir(parents=True)

    def start(name, *, checkout=None, revision="media", hold="", fail=""):
        events = tmp_path / name
        events.mkdir()
        checkout = checkout or tmp_path / "checkout"
        checkout.mkdir(exist_ok=True)
        (checkout / ".config").mkdir(exist_ok=True)
        (checkout / ".config" / "leaf-assets.json").write_text(
            json.dumps({"repository": "max-sixty/leaf-assets", "revision": revision})
        )
        contended = events / "contended"
        process = spawn(
            [sys.executable, str(caller), str(checkout), str(contended)],
            cwd=checkout,
            env={
                **os.environ,
                "PATH": str(tools) + os.pathsep + os.environ["PATH"],
                "XDG_CACHE_HOME": str(cache),
                "SETUP_EVENTS": str(events),
                "SETUP_HOLD": hold,
                "SETUP_FAIL": fail,
            },
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        return process, events

    return start


def entered(events: Path, *keys: str) -> None:
    wait_for(
        lambda: {path.stem for path in events.glob("*.started")},
        lambda started: started.issuperset(keys),
        failure=f"installers never entered {keys}",
    )


def completed(process, *, success=True):
    output, error = process.communicate(timeout=STATED_TIMEOUT)
    assert (process.returncode == 0) == success, output + error
    return output + error


def test_foreground_setup_waits_for_background_install_in_another_checkout(
    tmp_path, setup_process
):
    background, first = setup_process("background", hold="browsers")
    entered(first, "browsers")
    foreground, second = setup_process("foreground", checkout=tmp_path / "other")
    wait_for(
        lambda: (second / "contended").exists(),
        bool,
        failure="the foreground caller never waited on the background setup lock",
    )
    assert not list(second.glob("*.started"))
    assert background.poll() is None
    assert foreground.poll() is None

    background.stdin.write("x")
    background.stdin.flush()
    completed(background)
    completed(foreground)
    assert {path.stem for path in second.glob("*.finished")} == INSTALLERS


def test_an_asset_download_holds_no_other_checkouts_setup(tmp_path, setup_process):
    downloading, first = setup_process("downloading", revision="absent", hold="git")
    entered(first, "git")
    ready, _ = setup_process("ready", checkout=tmp_path / "other")
    completed(ready)
    assert downloading.poll() is None


def test_setup_waits_for_dependency_installation(setup_process):
    process, events = setup_process("pnpm", hold="pnpm")
    entered(events, "pnpm-root")
    assert not list(events.glob("pnpm-*.finished"))
    assert process.poll() is None
    process.stdin.write("x")
    process.stdin.flush()
    completed(process)
    assert len(list(events.glob("pnpm-*.finished"))) == 1
    commands = {
        tuple(json.loads(path.read_text())) for path in events.glob("pnpm-*.started")
    }
    assert commands == {
        ("pnpm", "install", "--frozen-lockfile"),
    }


@pytest.mark.parametrize("installer", ["pnpm-root", *({"fonts"} & INSTALLERS)])
def test_setup_reports_installer_failure_and_releases_lock_for_retry(
    setup_process, installer
):
    failed, _ = setup_process("failed", fail=installer)
    assert "exited with status 17" in completed(failed, success=False)
    retry, events = setup_process("retry")
    completed(retry)
    assert {path.stem for path in events.glob("*.finished")} == INSTALLERS
