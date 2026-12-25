"""Grade local packages and page-local widgets through Leaf's canonical linter.

A Promptfoo `python` assertion. Verifies that the saved page selects at least one local
package copy (`local_package_roots`), that `page check` exited cleanly when recorded,
and that `bin/leaf page _lint-packages` reports zero canonical `css-*` or `js-*`
findings across local packages and `page/widgets/*.js`.
"""

import json
from pathlib import Path

from leaf_dev import ROOT
from leaf_dev.arms import run_leaf
from leaf_dev.draw_failures import reading
from leaf_dev.page_io import local_package_roots


def lint_page_packages(page: Path) -> list[dict]:
    """Run Leaf's canonical package linter (`bin/leaf page _lint-packages`) and return
    its finding dicts."""
    if not local_package_roots(page) and not (page / "page" / "widgets").is_dir():
        return []
    result = run_leaf(ROOT, None, "page", "_lint-packages", str(page), check=True)
    return list(json.loads(result.stdout).get("findings", []))


def get_assert(output: str, context: dict) -> dict:
    metadata = context["providerResponse"]["metadata"]
    page = Path(metadata["work"]) / "page"
    packages = local_package_roots(page)
    if not packages:
        return {
            "pass": False,
            "score": 0.0,
            "reason": "no local package was selected by the page",
            "metadata": {"package_lint": {"packages": [], "problems": []}},
        }

    problems: list[str] = []
    plain_text = (metadata.get("check_output") or {}).get("plain")
    if isinstance(plain_text, str):
        plain = reading(plain_text)
        if plain is not None and plain.get("status", 0) != 0:
            errors = [
                f"[{f['code']}]: {f.get('text', '')}"
                for f in plain.get("findings", [])
                if isinstance(f, dict) and f.get("severity") == "error"
            ]
            problems.extend(errors or [f"page check failed (status {plain['status']})"])

    lint_findings = lint_page_packages(page)
    for finding in lint_findings:
        problems.append(f"[{finding['code']}]: {finding['text']}")

    passed = not problems
    return {
        "pass": passed,
        "score": float(passed),
        "reason": "; ".join(problems)
        or f"all {len(packages)} local package(s) passed canonical lint checks cleanly",
        "metadata": {
            "package_lint": {
                "packages": [pkg.name for pkg in packages],
                "findings": lint_findings,
                "problems": problems,
            }
        },
    }
