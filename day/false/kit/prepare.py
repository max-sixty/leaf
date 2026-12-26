"""Leaf pages as pushed hold no log, so each is initialized again with its own packages: prepare.py FROM TO."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from leaf_dev import ROOT
from leaf_dev.arms import environment

source, target = map(Path, sys.argv[1:3])


def one(page):
    out = target / page.name
    if (out / "events.jsonl").exists():
        return
    shutil.copytree(page, out, dirs_exist_ok=True)
    packages = json.loads((page / "layer.json").read_text())["packages"]
    with tempfile.TemporaryDirectory() as state:
        env = environment(XDG_STATE_HOME=state)
        choose = [a for p in packages for a in ("--package", p)] or ["--no-packages"]
        for args in (["page", "init", *choose, str(out)], ["page", "stamp", str(out), "--text", "First version"]):
            said = subprocess.run([str(ROOT / "bin/leaf"), *args], env=env, capture_output=True, text=True)
            if said.returncode:
                print(page.name, args[:2], (said.stdout + said.stderr)[-300:])
    same = (page / "index.html").read_bytes() == (out / "index.html").read_bytes()
    print(page.name, "ok" if same else "CHANGED")


with ThreadPoolExecutor(3) as pool:
    list(pool.map(one, sorted(p for p in source.iterdir() if p.is_dir())))
