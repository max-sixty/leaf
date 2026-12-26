"""Ends a Leaf process with SIGKILL at its nth file operation.

`arm(path, n, how)` writes a trigger that the next process to count it down spends: a
command the driver forks, or a page server whose environment sets HISTORY_FUZZ_ARM
(`server_faults/sitecustomize.py`). `how` is `before` or `after` the operation, or
`half` or `short`, which count appends alone, and write the first half, or all but the
last byte, of what the nth was given. `pause` stops the process there until the driver
lets it go on."""

import builtins
import os
import signal
from pathlib import Path

_BUSY = False


def arm(path: Path, n: int, how: str) -> None:
    path.write_text(f"{n} {how}")


def disarm(path: Path) -> bool:
    """Take the trigger away; whether it was still there, so nothing spent it."""
    try:
        path.unlink()
        return True
    except FileNotFoundError:
        return False


def install(at: Path | str) -> None:
    trigger = str(at)
    real_open, real_unlink = builtins.open, os.unlink

    def tick(appends):
        """None to go on, or how to stop here. Only appends count towards a torn one."""
        global _BUSY
        if _BUSY:
            return None
        _BUSY = True
        try:
            try:
                with real_open(trigger) as f:
                    n, how = f.read().split()
            except (FileNotFoundError, ValueError):
                return None
            if how in ("half", "short") and not appends:
                return None
            if int(n) > 1:
                with real_open(trigger, "w") as f:
                    f.write(f"{int(n) - 1} {how}")
                return None
            real_unlink(trigger)
            # Say that the fault was really played (`World.played`).
            root = os.path.dirname(trigger)
            with real_open(f"{root}/arm.played", "a") as f:
                f.write(f"{how}\n")
            return how
        finally:
            _BUSY = False

    def die():
        os.kill(os.getpid(), signal.SIGKILL)

    def pause():
        os.kill(os.getpid(), signal.SIGSTOP)

    def wrapped(real, writes=lambda *a, **k: True):
        def call(*args, **kwargs):
            how = tick(real is os_pwrite) if writes(*args, **kwargs) else None
            if how == "pause":
                pause()
                return real(*args, **kwargs)
            if how == "before":
                die()
            if how in ("half", "short") and real is os_pwrite:
                fd, data, at = args
                real(fd, data[: len(data) // 2 if how == "half" else -1], at)
                die()
            try:
                return real(*args, **kwargs)
            finally:
                if how:
                    die()

        return call

    os_pwrite = os.pwrite
    for name in (
        "replace",
        "rename",
        "fsync",
        "pwrite",
        "unlink",
        "mkdir",
        "link",
        "ftruncate",
    ):
        setattr(os, name, wrapped(getattr(os, name)))
    os.open = wrapped(os.open, lambda path, flags, *a, **k: flags & os.O_CREAT)

    def for_writing(file, mode="r", *a, **k):
        return isinstance(mode, str) and any(c in mode for c in "wax+")

    builtins.open = wrapped(real_open, for_writing)
    import io

    io.open = builtins.open
