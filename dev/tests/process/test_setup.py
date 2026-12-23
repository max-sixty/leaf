"""Development setup coordinates real callers around external installer commands."""

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
from interact_support import STATED_TIMEOUT, wait_for

INSTALLERS = {"browsers", "pnpm"}
if sys.platform == "linux":
    INSTALLERS |= {"libraries", "fonts"}


@pytest.fixture
def setup_process(tmp_path, spawn):
    """Replace network/package installers, retaining CLI, processes and native locks.

    Each checkout pins assets the machine's cache already holds, so setup fetches none
    unless a caller names another `revision`, whose download enters the `git` stand-in.

    Installers acknowledge entry before reading the worker-owned stdin pipe, which
    `completed` or worker death closes to let a held one finish. The CLI wrapper
    observes actual lock contention before the native wait, using the same nonblocking
    acquisition as `lock_contention` does in-process.
    """
    tools = tmp_path / "tools"
    tools.mkdir()
    installer = (
        f"#!{sys.executable}\n"
        + """
import os
import sys
from pathlib import Path

tool = Path(sys.argv[0]).name
args = sys.argv[1:]
if "install-deps" in args:
    key = "libraries"
elif tool == "uv":
    key = "browsers"
elif "fonts-dejavu" in args:
    key = "fonts"
else:
    key = tool
events = Path(os.environ["SETUP_EVENTS"])
(events / (key + ".started")).touch()
if args[3:5] == ["install", "--dry-run"]:
    print("Install location:    " + str(events / "browsers" / "chromium-1"))
if os.environ["SETUP_HOLD"] == key:
    os.read(0, 1)
(events / (key + ".finished")).touch()
sys.exit(17 if os.environ["SETUP_FAIL"] in (key, args[-1]) else 0)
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
                # Port 9 answers nothing, so no download reaches the network.
                "https_proxy": "http://127.0.0.1:9",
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


def waits_for_turn(process, events: Path) -> None:
    wait_for(
        lambda: (events / "contended").exists(),
        bool,
        failure="the second setup never waited on the first's lock",
    )
    assert process.poll() is None


def test_foreground_setup_waits_for_the_background_install_of_its_checkout(
    setup_process,
):
    background, first = setup_process("background", hold="pnpm")
    entered(first, "pnpm")
    foreground, second = setup_process("foreground")
    waits_for_turn(foreground, second)
    assert not (second / "pnpm.started").exists()

    completed(background)
    completed(foreground)
    assert {path.stem for path in second.glob("*.finished")} == INSTALLERS


@pytest.mark.parametrize("held", ["pnpm", "git"])
def test_an_install_holds_no_other_checkouts_setup(tmp_path, setup_process, held):
    installing, first = setup_process("installing", revision="absent", hold=held)
    entered(first, held)
    ready, _ = setup_process("ready", checkout=tmp_path / "other")
    completed(ready)
    assert installing.poll() is None


def test_a_setup_waits_out_another_checkouts_browser_install(tmp_path, setup_process):
    installing, first = setup_process("installing", hold="browsers")
    entered(first, "browsers")
    waiting, second = setup_process("waiting", checkout=tmp_path / "other")
    waits_for_turn(waiting, second)
    started = {path.stem for path in second.glob("*.started")}
    assert not started - {"pnpm"}

    completed(installing)
    completed(waiting)
    assert {path.stem for path in second.glob("*.finished")} == INSTALLERS


def test_setup_finishes_without_a_browser_it_cannot_install_then_names_it(
    setup_process,
):
    process, events = setup_process("refused", fail="chromium")
    output = completed(process, success=False)
    if sys.platform == "linux":
        assert "container image didn't serve" in output
    assert "could not install chromium." in output
    assert "--no-remove firefox" in output
    assert {path.stem for path in events.glob("*.finished")} == INSTALLERS


@pytest.mark.parametrize("installer", sorted(INSTALLERS - {"browsers"}))
def test_setup_reports_installer_failure_and_releases_lock_for_retry(
    setup_process, installer
):
    failed, _ = setup_process("failed", fail=installer)
    assert "exited with status 17" in completed(failed, success=False)
    retry, events = setup_process("retry")
    completed(retry)
    assert {path.stem for path in events.glob("*.finished")} == INSTALLERS
