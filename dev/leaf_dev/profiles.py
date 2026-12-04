"""V8 CPU profiles of a page, recorded and read the same way by every command that
says where a page's time went: `leaf-dev bench --profile`.

`cpu_profile` records one into a `.cpuprofile` file, which DevTools and Perfetto
read too, and `Profile` reads one back as samples, each with its time and the chain of
functions above it. A function is named by its name, its file and its line, so the
same function keeps its name across profiles, revisions and arms (`function_name`).
"""

import json
import math
import re
from collections import Counter
from contextlib import contextmanager
from itertools import pairwise
from pathlib import Path

from playwright.sync_api import Page

# How often V8 samples the stack, in microseconds. Sampling slows the page, so read
# proportions from a profile and durations from a run without one.
INTERVAL_US = 100
# Frames that say nothing about which runtime code ran: the sampler's own states.
OPAQUE = (
    "(root)",
    "(program)",
    "(idle)",
    "(garbage collector)",
)


def function_name(name: str, where: str, line: int | str) -> str:
    """A function's name as every command that names one gives it, from a CPU
    profile, a count of a page's script or of the server's Python: its own name, or
    `(anon)`, then its file's name, from the URL or path `where`, and the line it
    starts on."""
    return (
        f"{name or '(anon)'} {re.sub(r'[?#].*', '', where).rsplit('/', 1)[-1]}:{line}"
    )


@contextmanager
def cpu_profile(page: Page, path: Path):
    """Record a V8 CPU profile of `page`'s renderer for the life of the block, and
    write it to `path` as the block ends. Chromium only: Firefox has no V8, and
    `leaf_dev.commands.bench`'s header says how to profile it."""
    cdp = page.context.new_cdp_session(page)
    cdp.send("Profiler.enable")
    cdp.send("Profiler.setSamplingInterval", {"interval": INTERVAL_US})
    cdp.send("Profiler.start")
    try:
        yield
    finally:
        path.write_text(json.dumps(cdp.send("Profiler.stop")["profile"]))
        cdp.detach()


class Profile:
    """The CPU profiles `cpu_profile` wrote to `paths`, read as one: each sample's time
    and the chain of frames above it, so spans profiled apart read as their sum."""

    def __init__(self, *paths: Path):
        self.samples = []  # (timestamp µs, duration µs, frames leaf-first)
        for path in paths:
            self._read(json.loads(path.read_text()))

    def _read(self, profile: dict) -> None:
        nodes = {n["id"]: n for n in profile["nodes"]}
        parent = {c: n["id"] for n in profile["nodes"] for c in n.get("children", ())}

        def label(node_id):
            frame = nodes[node_id]["callFrame"]
            return function_name(
                frame["functionName"], frame["url"], frame["lineNumber"] + 1
            )

        at = profile["startTime"]
        deltas = profile["timeDeltas"]
        for sample, (delta, following) in zip(
            profile["samples"], pairwise([*deltas, 0]), strict=True
        ):
            at += delta
            chain, node_id = [], sample
            while node_id is not None:
                chain.append(label(node_id))
                node_id = parent.get(node_id)
            self.samples.append((at, following, chain))

    def dominant(self, lo: float, hi: float) -> list:
        """The two runtime call paths holding most samples between lo and hi."""
        paths = Counter()
        for at, _, chain in self.samples:
            if lo <= at < hi:
                named = [f for f in reversed(chain) if not f.startswith(OPAQUE)]
                paths[" > ".join(named[:3]) or chain[0]] += 1
        return [path for path, _ in paths.most_common(2)]

    def functions(
        self, lo: float = -math.inf, hi: float = math.inf
    ) -> tuple[Counter, Counter]:
        """Each function's own and inclusive µs between lo and hi, the whole profile
        by default. A sample counts once toward each function on its stack, so a
        recursive function's inclusive time is never counted twice."""
        own, inclusive = Counter(), Counter()
        for at, duration, chain in self.samples:
            if lo <= at < hi and not chain[0].startswith(OPAQUE[:3]):
                own[chain[0]] += duration
                for frame in set(chain) - {"(root) :0"}:
                    inclusive[frame] += duration
        return own, inclusive
