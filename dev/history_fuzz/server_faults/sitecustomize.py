"""Loaded by a page server the driver starts, through PYTHONPATH."""

import os
import sys

if os.environ.get("HISTORY_FUZZ_COVERAGE"):
    import coverage  # ty: ignore[import-not-found]

    coverage.process_startup()
if (_trigger := os.environ.get("HISTORY_FUZZ_ARM")) and "_serve" in sys.argv + getattr(
    sys, "orig_argv", []
):
    sys.path.insert(0, os.environ["HISTORY_FUZZ_HERE"])
    import faults

    faults.install(_trigger)
