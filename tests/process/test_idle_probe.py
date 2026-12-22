"""Throwaway: what an idle Leaf costs on macOS. Fails always, to print its report."""

import os
import platform
import subprocess
import sys
from pathlib import Path

import pytest


@pytest.mark.parametrize("tree", ["base", "head"])
def test_probe(tree, tmp_path):
    here = Path(__file__).parent / "_idle_probe"
    head = Path(__file__).resolve().parents[2]
    env = {k: v for k, v in os.environ.items() if not k.startswith("CLAUDE")}
    env |= {"XDG_STATE_HOME": str(tmp_path / "s"), "CLAUDE_CONFIG_DIR": str(tmp_path / "cc")}
    env.pop("LEAF_RENDER_PASS", None)
    root = head
    if tree == "base":
        root = tmp_path / "base"
        subprocess.run(["git", "clone", "-q", "--depth", "1", "https://github.com/max-sixty/leaf", str(root)], check=True)
    env["PYTHONPATH"] = f"{root}/src:{root}/dev"
    bench = tmp_path / "bench"
    bench.mkdir()
    for f in here.glob("*.py"):
        (bench / f.name).write_text(f.read_text())
    a = subprocess.run([sys.executable, str(bench / "fixture.py")], env=env, capture_output=True, text=True)
    b = subprocess.run([sys.executable, str(bench / "run2.py"), str(root), "60", tree], env=env, capture_output=True, text=True)
    pytest.fail(f"{tree} {platform.platform()}\n{a.stdout}{a.stderr[-1500:]}\n{b.stdout}\n{b.stderr[-2500:]}")
