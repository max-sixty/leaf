"""What the change costs a page's start and a prompt hook: two bare copies of Leaf, main's
and the branch's, taken in turn. Then what hoisting the imports the hooks share would add."""

import io
import statistics
import subprocess
import sys
import tarfile
import time
from pathlib import Path

from lab import REPO, Lab

arms = {}
for name, ref in (("main", sys.argv[1]), ("branch", "HEAD")):
    lab = Lab(f"cost-{name}")
    lab.direct = True
    tree = lab.root / "tree"
    tree.mkdir()
    data = subprocess.run(
        ["git", "archive", ref], cwd=REPO, capture_output=True, check=True
    ).stdout
    with tarfile.open(fileobj=io.BytesIO(data)) as archive:
        archive.extractall(tree, filter="tar")
    lab.env["PYTHONPATH"] = str(tree / "src")
    arms[name] = lab
try:
    pages = {}
    for name, lab in arms.items():
        lab.session("s1")
        pages[name] = lab.page(None, "alpha")
        started = lab.serve(None, pages[name], sid="s1")
        assert started["runtime"]["path"].startswith(str(lab.root)), started["runtime"]
        lab.leaf(None, "server", "stop", pages[name], sid="s1")
    taken = {
        (name, what): [] for name in arms for what in ("server start", "prompt hook")
    }
    for number in range(15):
        for name in sorted(arms, reverse=number % 2 == 1):
            lab = arms[name]
            t = time.perf_counter()
            lab.serve(None, pages[name], sid="s1")
            taken[name, "server start"].append(time.perf_counter() - t)
            for _ in range(2):
                t = time.perf_counter()
                lab.hook(
                    None,
                    "s1",
                    "UserPromptSubmit",
                    prompt="hi",
                    prompt_id=f"p{number}{_}",
                )
                taken[name, "prompt hook"].append(time.perf_counter() - t)
            lab.leaf(None, "server", "stop", pages[name], sid="s1")
    for what in ("server start", "prompt hook"):
        for name in arms:
            times = sorted(taken[name, what])
            print(
                f"{what:14} {name:7} median {statistics.median(times) * 1000:6.0f} ms   "
                f"quartiles {times[len(times) // 4] * 1000:.0f}-{times[3 * len(times) // 4] * 1000:.0f}   n={len(times)}"
            )
finally:
    for lab in arms.values():
        lab.close()

BASE = (
    "import leaf.commands.hooks, leaf.commands.hook_transport, leaf.agents.delivery, "
    "leaf.source.passages, leaf.source.resource_urls, leaf.base.machine, time\n"
)
for names in (
    "markdown_it, mdit_py_plugins.tasklists",
    "tree_sitter, tree_sitter_javascript",
    "psutil",
    "markdown_it, mdit_py_plugins.tasklists, tree_sitter, tree_sitter_javascript, psutil",
):
    code = f"{BASE}t=time.process_time()\nimport {names}\nprint((time.process_time()-t)*1000)"
    times = [
        float(
            subprocess.run(
                [sys.executable, "-P", "-c", code], capture_output=True, text=True
            ).stdout
        )
        for _ in range(9)
    ]
    print(f"hoisting for every hook: {names:84} +{statistics.median(times):.1f} ms CPU")
