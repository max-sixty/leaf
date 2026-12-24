"""Smoke tests for the `package_lint_check` eval grader."""

import json

from leaf_dev import package_lint_check
from leaf_dev.page_io import run_leaf_cli


def _grade(work, plain_output: str | None = None) -> dict:
    metadata: dict = {"work": str(work)}
    if plain_output is not None:
        metadata["check_output"] = {"plain": plain_output}
    return package_lint_check.get_assert(
        "", {"providerResponse": {"metadata": metadata}}
    )


def _make_sample(tmp_path, monkeypatch, *, css: str, js: str):
    work = tmp_path / "sample"
    pkg = work / "demo-kit"
    (pkg / "widgets").mkdir(parents=True)
    (pkg / "registry.json").write_text(
        json.dumps(
            {
                "lf-chip": {
                    "description": "Demo chip.",
                    "example": '<lf-chip id="c1"></lf-chip>',
                }
            }
        )
    )
    (pkg / "defaults.css").write_text(css)
    (pkg / "widgets" / "lf-chip.js").write_text(js)
    monkeypatch.chdir(work)
    page = work / "page"
    run_leaf_cli(
        "page",
        "init",
        "--package",
        "reading",
        "--package",
        "./demo-kit",
        str(page),
        cwd=work,
    )
    return work


def test_clean_local_package_passes(tmp_path, monkeypatch):
    work = _make_sample(
        tmp_path,
        monkeypatch,
        css="@container (inline-size < 30rem) { lf-chip { display: block; } }\n",
        js="export const ok = (h, items) => h.div.children(items);\n",
    )
    graded = _grade(work, plain_output=json.dumps({"status": 0, "findings": []}))
    assert graded["pass"], graded


def test_lint_violation_in_local_package_fails(tmp_path, monkeypatch):
    work = _make_sample(
        tmp_path,
        monkeypatch,
        css="@media (max-width: 600px) { lf-chip { display: block; } }\n",
        js="export const bad = (h, items) => h.div.children(...items);\n",
    )
    graded = _grade(work)
    assert not graded["pass"], graded
    assert "css-responsive-query" in graded["reason"]
    assert "js-children-spread" in graded["reason"]


def test_plain_check_error_and_missing_local_package_fail(tmp_path, monkeypatch):
    work = _make_sample(
        tmp_path,
        monkeypatch,
        css="lf-chip { display: block; }\n",
        js="export {};\n",
    )
    bad_plain = json.dumps(
        {
            "status": 1,
            "findings": [
                {
                    "code": "attribute-content",
                    "severity": "error",
                    "text": "invalid record kind",
                }
            ],
        }
    )
    failed = _grade(work, plain_output=bad_plain)
    assert not failed["pass"], failed
    assert "attribute-content" in failed["reason"]

    no_pkg_work = tmp_path / "no-pkg"
    run_leaf_cli("page", "init", "--package", "reading", str(no_pkg_work / "page"))
    missing = _grade(no_pkg_work)
    assert not missing["pass"], missing
    assert "no local package" in missing["reason"]
