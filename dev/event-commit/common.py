"""Shared start for every probe here: a throwaway state home and a fresh page.

Set LEAF_ROOT to run a probe against another tree (its `src` goes first on the path).
Every page and state file lands in a fresh temporary directory."""

import os
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(os.environ.get("LEAF_ROOT", os.getcwd()))
for name in list(os.environ):
    if name.startswith(("CLAUDE", "CODEX", "LEAF_")) and name not in (
        "LEAF_ROOT",
        "LEAF_WORK",
    ):
        del os.environ[name]
WORK = Path(os.environ.get("LEAF_WORK") or tempfile.mkdtemp(prefix="leaf-probe-"))
os.environ["LEAF_WORK"] = str(WORK)
os.environ["XDG_STATE_HOME"] = str(WORK / "state")
os.environ["PYTHONPATH"] = str(ROOT / "src")
sys.path.insert(0, str(ROOT / "src"))


def html(body, head="", title="Probe"):
    return (
        f'<!doctype html>\n<html lang="en"><head><title>{title}</title>'
        f'<meta name="description" content="A probe page">{head}</head>\n'
        f'<body><main class="layout-column"><h1>Probe</h1>\n{body}</main></body></html>\n'
    )


def fresh(name, packages=("reading",)):
    page = WORK / f"{name}-{os.getpid()}"
    command = [sys.executable, "-m", "leaf", "page", "init", str(page)]
    for package in packages:
        command += ["--package", package]
    done = subprocess.run(
        command, capture_output=True, text=True, cwd=ROOT, env=os.environ
    )
    if done.returncode:
        raise SystemExit(done.stdout + done.stderr)
    return page


def cli(*words, **options):
    return subprocess.run(
        [sys.executable, "-m", "leaf", *map(str, words)],
        capture_output=True,
        text=True,
        cwd=ROOT,
        env=os.environ,
        **options,
    )


def tried(label, call):
    try:
        print(f"{label}: {call()}")
    except BaseException as error:
        print(f"{label}: raised {type(error).__name__}: {str(error)[:300]}")
