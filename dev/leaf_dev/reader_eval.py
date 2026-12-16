"""Calibrate the screenshot judge on the authored triage-board example.

The shipped triage board shows seven defect cards and a status tile counting open
defects. The `seeded` scenario's status tile claims eight; the `clean` control claims
seven. Each sample shows the screenshot judge one page, and
the YAML case asks the same question of both: whether the displayed total equals the
cards. Seeded passes only when the judge says no, so a judge that agrees with
the rubric's wording fails one of them. This calibrates count reading, not
general page acceptance or the live authoring judge's reliability.
"""

import json
from pathlib import Path

import turbohtml

from leaf_dev import ROOT
from leaf_dev.browser import WINDOWS
from leaf_dev.eval_cases import definition
from leaf_dev.eval_pages import Run, capture_phase
from leaf_dev.serving import build_source

DEFINITION = definition("reader_eval")
REQUEST = DEFINITION["request"]
# Judge calibration on a fixed fixture; runs once per judge rather than per author harness.
AUTHORLESS = True

# The open count each scenario's status tile claims.
CASES = {name: case["inputs"]["total"] for name, case in DEFINITION["cases"].items()}


def fixture(total: int) -> str:
    """The actual authored triage example with one controlled open count."""
    document = turbohtml.parse((ROOT / "examples/triage-board.html").read_text())
    counts = document.select("#count-open dd strong")
    if len(counts) != 1:
        raise ValueError(
            "Triage reader calibration needs its native open-count reading"
        )
    counts[0].set_text(str(total))
    return document.serialize()


def listing(captures: dict[str, list[str]]) -> list[str]:
    """Report screenshot paths by viewport for static reader evals."""
    lines = []
    for name, paths in captures.items():
        label = WINDOWS[name].description
        lines.append(f"  On {label}, top to bottom:")
        lines += [f"    {path}" for path in paths]
    return lines


def expected_checks(case: str, *, condition: str = "leaf") -> list[str]:
    return ["completed"]


def execute_scenario(
    case: str,
    payload: Path,
    work: Path,
    *,
    shots: Path,
    condition: str = "leaf",
) -> dict:
    """Render the scenario's page; no author is invoked to construct it."""
    work.mkdir(parents=True, exist_ok=True)
    source = work / "source.html"
    source.write_text(fixture(CASES[case]))
    run = Run("dashboard", payload, work, shots)
    build_source(payload, work / "state", source, work / "page")
    captured = capture_phase(run, 1, work / "page")
    captures = captured["captures"]
    return {
        "output": "\n".join(
            [
                f"<request>\n{REQUEST}\n</request>",
                "",
                "Screenshots:",
                *listing(captures),
            ]
        ),
        "metadata": {"checks": {"completed": all(captures.values())}, **captured},
        **(
            {
                "error": f"Screenshot capture unavailable: {json.dumps(captured['capture_errors'])}"
            }
            if captured["capture_errors"]
            else {}
        ),
    }
