"""Integration test verifying `page check` runs canonical package linting via Bun."""

from __future__ import annotations

import json
from pathlib import Path


def test_page_check_lints_local_packages_and_page_widgets(tmp_path: Path, monkeypatch):
    """`page check` runs canonical CSS/JS lint on local packages copied into the page
    and on `page/widgets/*.js`, without policing ordinary page scripts outside `widgets/`."""
    from leaf.pages.validation.command import cmd_check
    from leaf.pages.vendoring import cmd_init

    pkg = tmp_path / "demo-kit"
    (pkg / "widgets").mkdir(parents=True)
    (pkg / "registry.json").write_text(
        json.dumps(
            {
                "lf-chip": {
                    "description": "A demo chip.",
                    "example": '<lf-chip id="c1"></lf-chip>',
                }
            }
        )
    )
    (pkg / "defaults.css").write_text(
        "@media (max-width: 600px) { lf-chip { display: block; } }\n"
    )
    (pkg / "widgets" / "lf-chip.js").write_text(
        "export const x = h.div.children(...items);\n"
    )

    monkeypatch.chdir(tmp_path)
    page = tmp_path / "demo-page"
    assert cmd_init(page, ("reading", "./demo-kit"))["packages"] == [
        "reading",
        "./package-copies/demo-kit",
    ]
    (page / "index.html").write_text(
        "<!doctype html><html><head><title>Demo</title></head><body><main>"
        '<h1 id="t">Demo</h1><lf-chip id="c1"></lf-chip>'
        "</main></body></html>"
    )
    # Page-local widget module is linted; ordinary page helper script is not.
    (page / "page" / "widgets").mkdir(parents=True)
    (page / "page" / "registry.json").write_text(
        json.dumps(
            {
                "lf-local": {
                    "description": "A page-local widget.",
                    "example": '<lf-local id="l1"></lf-local>',
                }
            }
        )
    )
    (page / "page" / "widgets" / "lf-local.js").write_text(
        'window.addEventListener("keydown", () => {});\n'
    )
    (page / "page" / "helper.js").write_text(
        "export const saved = localStorage.getItem('demo');\n"
    )

    codes = {f["code"] for f in cmd_check(page, render=False)["findings"]}
    assert {"css-responsive-query", "js-children-spread", "js-widget-keyboard"} <= codes
    assert "js-widget-state" not in codes
