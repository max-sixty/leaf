"""Main-thread CPU clocks for `leaf-dev bench`: Chromium's CDP task-duration counter
in thread ticks, and for Firefox the OS's count of a thread's CPU time (`ContentClock`),
libproc's on macOS and the scheduler's on Linux.
"""

import ctypes
import sys
import time
from collections.abc import Callable, Generator
from contextlib import contextmanager, suppress
from pathlib import Path

import psutil
from playwright.sync_api import Page

from leaf_dev.browser import chromium_metrics

# How long `page_process` spins a page's main thread to find its process, how many
# times it tries, and the spin, which ends by the page's own clock and is named so a
# profile of the page shows it.
SPIN_MS = 30
SPIN_TRIES = 10
SPIN = """function benchSpin(ms) {
  const end = performance.now() + ms;
  while (performance.now() < end);
}"""
# `proc_pidinfo`'s flavors for a process's threads and one thread's times, in
# `sys/proc_info.h`.
PROC_PIDLISTTHREADS = 6
PROC_PIDTHREADINFO = 5


@contextmanager
def main_thread_clock(engine: str, page: Page) -> Generator[Callable[[], float]]:
    """Yield what reads the blank `page`'s main-thread CPU so far, in ms, when called:
    in Chromium the renderer's own count of its tasks, in thread ticks
    (`chromium_metrics`), and in Firefox the OS's count (`ContentClock`)."""
    if engine == "chromium":
        with chromium_metrics(page, ticks=True) as metrics:
            yield lambda: metrics()["TaskDuration"] * 1000
    else:
        yield ContentClock(page)


class ThreadTimes(ctypes.Structure):
    """libproc's `proc_threadinfo`, whose first two fields are a thread's CPU in ns."""

    _fields_ = [
        ("user", ctypes.c_uint64),
        ("system", ctypes.c_uint64),
        ("rest", ctypes.c_char * 96),
    ]


def main_thread_ms(pid: int) -> float:
    """The main thread's CPU so far in process `pid`, in ms, as the OS counts it, or 0
    where the process has gone. On Linux the main thread's id is the process's, and
    the first field of its `schedstat` is its time on a CPU in ns; on macOS a process
    lists its main thread first."""
    if sys.platform == "linux":
        try:
            schedstat = Path(f"/proc/{pid}/task/{pid}/schedstat").read_text()
        except OSError:
            return 0
        return int(schedstat.split()[0]) / 1e6
    info = ctypes.CDLL("/usr/lib/libproc.dylib").proc_pidinfo
    thread, times = ctypes.c_uint64(), ThreadTimes()
    listed = info(pid, PROC_PIDLISTTHREADS, ctypes.c_uint64(0), ctypes.byref(thread), 8)
    read = listed > 0 and info(
        pid, PROC_PIDTHREADINFO, thread, ctypes.byref(times), ctypes.sizeof(times)
    )
    return (times.user + times.system) / 1e6 if read else 0


def content_main_threads() -> dict[int, float]:
    """Each Firefox content process's main-thread CPU so far, in ms, by pid."""
    times = {}
    for child in psutil.Process().children(recursive=True):
        # A process a closed page leaves behind may have gone by now.
        with suppress(psutil.Error):
            if child.cmdline()[-1:] == ["tab"]:
                times[child.pid] = main_thread_ms(child.pid)
    return times


def page_process(page: Page) -> int:
    """The Firefox content process `page`'s main thread runs in.

    Nothing says which content process holds a page, and Firefox runs others beside
    it, such as its built-in extensions', so the page identifies its own. Each try
    spins the page's main thread for SPIN_MS, then leaves it for as long. The page's
    process gains CPU while the page spins and stops when it stops, where a process
    busy throughout gains alike in both, so each process's contrast is its rise during
    the spin less its rise after. The page's must be at least half the spin, and at
    least twice any other's; a try on a host too busy to give it that is tried again,
    up to SPIN_TRIES."""
    contrasts = {}
    for _ in range(SPIN_TRIES):
        ahead = content_main_threads()
        page.evaluate(SPIN, SPIN_MS)
        spun = content_main_threads()
        time.sleep(SPIN_MS / 1000)
        after = content_main_threads()
        contrasts = {
            pid: 2 * spun[pid] - ms - after.get(pid, spun[pid])
            for pid, ms in ahead.items()
            if pid in spun
        }
        first, *rest = sorted(contrasts.values(), reverse=True)
        if first >= SPIN_MS / 2 and first >= 2 * max(rest, default=0):
            return max(contrasts, key=contrasts.__getitem__)
    raise RuntimeError(
        f"No content process followed the page's spins in {SPIN_TRIES} tries (the "
        f"last's contrasts, in ms by process: {contrasts}), so the clock can't tell "
        "which holds the page. Run it again on a quieter host."
    )


class ContentClock:
    """What reads `page`'s main-thread CPU so far, in ms, when called, in Firefox, which
    offers no count of its own: the thread's CPU as the OS counts it (`bench.py`'s
    header), in the content process the page names (`page_process`) as the clock is
    made, while the page is still blank. While it is blank, each read returns 0 and
    takes the process's reading again, so the load counts from the read that starts
    it. The reading never falls, and holds its last value once the process has gone.

    The spins cost the page CPU, so `cpu_pass` confirms the process (`confirm`) between
    the load's last reading and the first input's first, outside every window it
    reads."""

    def __init__(self, page: Page):
        self.page = page
        self.holder = page_process(page)
        self.start = 0.0
        self.last = 0.0

    def __call__(self) -> float:
        if self.page.url == "about:blank":
            self.start = main_thread_ms(self.holder)
            return 0
        self.last = max(self.last, main_thread_ms(self.holder) - self.start)
        return self.last

    def confirm(self) -> None:
        """Raise unless the loaded page still names the process this clock reads."""
        now = page_process(self.page)
        if now != self.holder:
            raise RuntimeError(
                f"The page's spins pointed to content process {self.holder} while it "
                f"was blank and to {now} once it loaded. Either the page moved or a "
                "busy process misled one of them, so the clock can't tell which "
                "process holds the page. Run it again."
            )
