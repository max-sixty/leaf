"""Shared setup for the reproductions: a temporary HOME, state home and working
directory, no harness identity, and a `leaf` runner. `run.sh` runs them; LEAF_TREE names
the checkout they read, or else the one they stand in."""

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
TREE = Path(os.environ.get("LEAF_TREE", HERE.parents[1]))
BASE = Path(tempfile.mkdtemp(prefix=f"{Path(sys.argv[0]).stem}-")).resolve()

for name in list(os.environ):
    if name.startswith(("CLAUDE", "CODEX", "ANTIGRAVITY", "LEAF_")):
        del os.environ[name]
os.environ.update(
    HOME=str(BASE),
    XDG_STATE_HOME=str(BASE / "state"),
    XDG_CONFIG_HOME=str(BASE / "config"),
    PYTHONPATH=str(TREE / "src"),
    PYTHONDONTWRITEBYTECODE="1",
)
sys.path.insert(0, str(TREE / "src"))
os.chdir(BASE)


def leaf(*args, session=None, stdin=None, check=False):
    """Run the CLI in a new process and print its exit status and last words."""
    env = dict(os.environ)
    if session:
        env["CLAUDE_CODE_SESSION_ID"] = session
    done = subprocess.run(
        [sys.executable, "-m", "leaf", *map(str, args)],
        capture_output=True,
        text=True,
        env=env,
        input=stdin,
        cwd=BASE,
    )
    words = (done.stderr.strip() or done.stdout.strip()).splitlines()
    print(
        f"$ leaf {' '.join(map(str, args))}\n  exit {done.returncode}: {(words or [''])[-1][:300]}"
    )
    if check and done.returncode:
        raise SystemExit(done.stderr)
    return done


def package(root, registry=None, css=None, **files):
    """Write a package directory."""
    root = Path(root)
    root.mkdir(parents=True, exist_ok=True)
    if registry is not None:
        (root / "registry.json").write_text(json.dumps(registry))
    if css is not None:
        (root / "defaults.css").write_text(css)
    for name, text in files.items():
        path = root / name.replace("__", "/")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    return root


NOTE = {
    "lf-note-x": {
        "description": "A note.",
        "example": '<lf-note-x id="a">hi</lf-note-x>',
    }
}

PAGE = (
    '<!doctype html><html lang="en"><head><title>T</title></head><body><main>'
    '<h1 id="t">T</h1>{}</main></body></html>'
)
