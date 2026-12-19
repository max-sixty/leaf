"""Grade an authored `lf-event-feed` widget by inspecting it in a real browser.

A Promptfoo `python` assertion for `evals/widget-live-feed-package/case.yaml`.
Verifies on a disposable live copy in headless Chromium that:
1. `<lf-event-feed>` is declared in a local package with `"bound": "end"` (or `data-bound="end"`).
2. The package CSS adapts width with `@container` queries.
3. `<lf-age datetime="...">` elements render non-empty relative ages inside the feed.
4. The feed has a bounded scrolling container that overflows and opens scrolled near the bottom.
5. No uncaught page errors occur.
"""

import re
from pathlib import Path

from playwright.sync_api import Page

from leaf.source.layer import package_files
from leaf.source.package_lint import local_package_dirs
from leaf.source.registry.contract import read_registry_declarations
from leaf.source.render_probes import rendered
from leaf_dev.serving import ServedPage
from leaf_dev.widget_operate import Verdict, grade_widget

_CONTAINER_QUERY = re.compile(r"@container\b", re.IGNORECASE)

_SCROLLER_JS = """nodes => {
  for (const node of nodes) {
    const { overflowY } = getComputedStyle(node);
    if (["auto", "scroll"].includes(overflowY) && node.scrollHeight > node.clientHeight + 4)
      return {
        tag: node.tagName.toLowerCase(),
        scrollTop: node.scrollTop,
        clientHeight: node.clientHeight,
        scrollHeight: node.scrollHeight,
        overflowY,
      };
  }
  return null;
}"""


def _package_declaration(page: Path) -> tuple[bool, bool, bool]:
    """Return `(declared_in_local_package, declares_bound_end, uses_container_query)`."""
    declared = False
    bound_end = False
    container_query = False
    for pkg in local_package_dirs(page):
        reg = read_registry_declarations(pkg / "registry.json") or {}
        entry = reg.get("lf-event-feed")
        if isinstance(entry, dict):
            declared = True
            if entry.get("bound") == "end":
                bound_end = True
            for rel, data in package_files(pkg).items():
                if rel.endswith(".css") and "vendor" not in Path(rel).parts:
                    if _CONTAINER_QUERY.search(data.decode("utf-8", errors="replace")):
                        container_query = True
    return declared, bound_end, container_query


def _operate(view: Page, served: ServedPage) -> Verdict:
    rendered(view)

    feed = view.locator("lf-event-feed").first
    if not feed.count():
        return False, "no <lf-event-feed> element on page", {}

    declared, declared_bound_end, uses_container_query = _package_declaration(
        served.directory
    )
    problems: list[str] = []
    if not declared:
        problems.append("no local package declares <lf-event-feed>")
    if not declared_bound_end and feed.get_attribute("data-bound") != "end":
        problems.append(
            '<lf-event-feed> neither declares `"bound": "end"` in registry.json '
            'nor sets `data-bound="end"`'
        )
    if not uses_container_query:
        problems.append(
            "local package CSS has no `@container` rule for container-width adaptation"
        )
    age_count = feed.locator("lf-age").evaluate_all("""ages => ages.filter(
        age => age.getAttribute("datetime") && age.shadowRoot?.textContent.trim()
    ).length""")
    if age_count < 5:
        problems.append(
            f"expected at least 5 rendered `<lf-age datetime=…>` elements with relative text, found {age_count}"
        )
    scroller = feed.locator(":scope, *").evaluate_all(_SCROLLER_JS)
    if scroller is None:
        problems.append(
            "no overflowing scrolling container (`overflow-y: auto|scroll` with `scrollHeight > clientHeight`) found inside <lf-event-feed>"
        )
    else:
        gap = scroller["scrollHeight"] - (
            scroller["scrollTop"] + scroller["clientHeight"]
        )
        if scroller["scrollTop"] <= 0 or gap > 32:
            problems.append(
                f"feed did not open at the bottom (scrollTop={scroller['scrollTop']}, "
                f"clientHeight={scroller['clientHeight']}, scrollHeight={scroller['scrollHeight']})"
            )
    return (
        not problems,
        "; ".join(problems)
        or f"<lf-event-feed> opened at bottom with {age_count} live <lf-age> timestamps and @container styling",
        {
            "declared": declared,
            "declared_bound_end": declared_bound_end,
            "uses_container_query": uses_container_query,
            "age_count": age_count,
            "scroller": scroller,
        },
    )


def get_assert(output: str, context: dict) -> dict:
    return grade_widget(context, "widget_live_feed", _operate)
