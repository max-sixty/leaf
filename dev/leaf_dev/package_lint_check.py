"""Grade local packages and page-local widgets through Leaf's canonical linter.

A Promptfoo `python` assertion. Verifies that the saved page selects at least one local
package copy (`local_package_dirs`), that `page check` exited cleanly when recorded, and
that `lint_page_packages` reports zero canonical `css-*` or `js-*` findings across local
packages and `page/widgets/*.js`.
"""

from pathlib import Path

from leaf.source.package_lint import lint_page_packages, local_package_dirs
from leaf_dev.draw_failures import reading


def get_assert(output: str, context: dict) -> dict:
    response = context["providerResponse"]
    if response.get("error"):
        return {"pass": False, "score": 0.0, "reason": f"unscored: {response['error']}"}
    metadata = response["metadata"]
    page = Path(metadata["work"]) / "page"
    packages = local_package_dirs(page)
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

    lint_findings = [f.json() for f in lint_page_packages(page)]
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
