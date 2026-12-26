"""The release-review starting page shared by Python live evals (`delivery_eval` and
`website_eval`)."""

import shutil
from pathlib import Path

from leaf_dev import ROOT
from leaf_dev.arms import run_leaf
from leaf_dev.serving import PageClient


def prepare(arm: Path, state: Path, page: Path) -> None:
    """Prepare the release-review starting state using the harness's Leaf arm."""
    run_leaf(arm, state, "page", "init", "--package", "reading", str(page), check=True)
    shutil.copy(ROOT / "examples" / "triage-board.html", page / "index.html")
    run_leaf(
        arm,
        state,
        "page",
        "stamp",
        str(page),
        "--text",
        "Release triage for review.",
        check=True,
    )


def post(url: str, step: str, text: str) -> str:
    """Post a page-level comment to the page served at `url`, returning its event id."""
    return PageClient(url).post(
        {
            "kind": "comment",
            "attempt": f"journey-step-{step}",
            "text": text,
        }
    )["id"]
