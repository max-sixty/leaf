"""Pytest plugin recording where each test's time and CPU go into junit XML.

Loaded via `-p leaf_dev.suite_profile` (`pyproject.toml`, `addopts`), it gives every
test one junit property, `profile`: JSON holding the seconds each phase took (`setup`,
`call`, `teardown`), under `cpu` the CPU seconds the worker and every process it
started used meanwhile, under `cases` the subtests it ran, if any, and, under
`playwright`, the seconds and calls the test spent in Playwright's sync API, keyed
`"<method> from <caller>"`, the caller being the first frame outside Playwright and
outside any helper that hides itself from pytest's tracebacks (`__tracebackhide__`),
such as the suite's wrapper that refuses async predicates, so a wait is filed under
the reader that made it, such as `wait_until_ready`. That sync API runs its event loop
in a second greenlet and switches to it for every call, so a sampling profiler, which
reads only the running stack, sees a wait on the browser as an idle event loop with
the waiting test off the stack. Timing each call where the test makes it keeps that
attribution. A call made from a handler's greenlet overlaps the main greenlet's wait
and is not counted.

`cpu` is what a test costs every run of the suite: the CPU seconds the kernel charged
the worker's cgroup during the test. CI's `test` job delegates a cgroup to the suite
in `SUITE_PROFILE_CGROUP`, and each worker moves into one of its own there before its
first test, so the browsers, driver, servers and commands it starts are charged to it,
including a process that outlives its parent, as a server `leaf server start` detaches
or a closed browser's renderers do. A process serving several tests, such as a pooled
browser, charges each for what it does during it. Without `SUITE_PROFILE_CGROUP`, as
on macOS, which has no cgroups, tests carry no `cpu` and `leaf-dev suite profile`
(`dev/ts/commands/_suite/profile.ts`) ranks by worker time. Summing a worker's process
tree instead lost or recounted a process's CPU whenever it exited, since only a parent
that reaps a child takes over its CPU.
"""

import json
import os
import sys
import time
from pathlib import Path

import pytest

from leaf_dev import ROOT

PLAYWRIGHT_DIR = f"{os.sep}playwright{os.sep}"

# The running test's Playwright tally, (method from caller) -> [seconds, calls], or
# None outside a test.
_calls: dict[str, list] | None = None
# The subtests the running test has reported: the cases a test folded onto one page
# (`tests/AGENTS.md`, "One page for the cases that can share it").
_cases = 0
_phases = pytest.StashKey[dict[str, float]]()


def pytest_configure(config):
    import greenlet
    import playwright
    from playwright._impl._sync_base import SyncBase

    sync = SyncBase._sync

    def timed(self, awaitable):
        __tracebackhide__ = True
        if _calls is None or greenlet.getcurrent().parent is not None:
            return sync(self, awaitable)
        start = time.perf_counter()
        try:
            return sync(self, awaitable)
        finally:
            tally = _calls.setdefault(
                f"{_method(awaitable)} from {_caller()}", [0.0, 0]
            )
            tally[0] += time.perf_counter() - start
            tally[1] += 1

    # Playwright attributes each call, in its traces and protocol metadata, to the
    # first frame outside its own package. Filing the wrapper's code under that
    # package keeps the attribution on the caller rather than on this module.
    timed.__code__ = timed.__code__.replace(
        co_filename=str(Path(playwright.__file__).parent / "_suite_profile.py")
    )
    SyncBase._sync = timed


def _method(coro):
    return getattr(coro, "__qualname__", type(coro).__name__)


def _caller():
    frame = sys._getframe(2)
    while frame is not None and (
        PLAYWRIGHT_DIR in frame.f_code.co_filename
        or frame.f_locals.get("__tracebackhide__")
    ):
        frame = frame.f_back
    if frame is None:
        return "?"
    path = Path(frame.f_code.co_filename)
    place = path.relative_to(ROOT) if path.is_relative_to(ROOT) else path.name
    return f"{place}:{frame.f_code.co_qualname}"


# This worker's cgroup, made on its first test under the one CI delegates in
# `SUITE_PROFILE_CGROUP`.
_cgroup: Path | None = None
_cpu = pytest.StashKey[float | None]()


def worker_cpu() -> float | None:
    """CPU seconds this worker's cgroup has used, or None without
    `SUITE_PROFILE_CGROUP`. The first call makes the cgroup and moves the worker into
    it, so every process the worker starts after that is charged to it."""
    global _cgroup
    if (parent := os.environ.get("SUITE_PROFILE_CGROUP")) is None:
        return None
    if _cgroup is None:
        _cgroup = Path(parent) / str(os.getpid())
        _cgroup.mkdir()
        (_cgroup / "cgroup.procs").write_text(str(os.getpid()))
        # A suite a test runs makes its cgroups inside this one, which still counts them.
        os.environ["SUITE_PROFILE_CGROUP"] = str(_cgroup)
    stat = dict(
        line.split() for line in (_cgroup / "cpu.stat").read_text().splitlines()
    )
    return int(stat["usage_usec"]) / 1e6


@pytest.hookimpl(wrapper=True)
def pytest_runtest_protocol(item):
    global _calls, _cases
    _calls = {}
    _cases = 0
    item.stash[_cpu] = worker_cpu()
    try:
        return (yield)
    finally:
        _calls = None


def pytest_runtest_logreport(report):
    global _cases
    if isinstance(report, pytest.SubtestReport):
        _cases += 1


@pytest.hookimpl(wrapper=True)
def pytest_runtest_makereport(item, call):
    report = yield
    phases = item.stash.setdefault(_phases, {})
    phases[call.when] = round(report.duration, 3)
    if call.when == "teardown":
        playwright = {
            key: [round(seconds, 3), calls]
            for key, (seconds, calls) in sorted((_calls or {}).items())
        }
        profile = {**phases, "playwright": playwright}
        if _cases:
            profile["cases"] = _cases
        if (start := item.stash[_cpu]) is not None:
            profile["cpu"] = round(worker_cpu() - start, 3)
        report.user_properties.append(("profile", json.dumps(profile)))
    return report
