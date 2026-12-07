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
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from leaf.source.layer import package_files
from leaf.source.package_lint import local_package_dirs
from leaf.source.registry.contract import read_registry_declarations
from leaf.source.render_checks import rendered
from leaf_dev import ROOT
from leaf_dev.browser import headless_shell, load, settle, tab
from leaf_dev.serving import ServedPage, live_copies

_CONTAINER_QUERY = re.compile(r"@container\b", re.IGNORECASE)

_INSPECT_FEED_JS = """(el) => {
  const roots = el.shadowRoot ? [el.shadowRoot, el] : [el];
  const ages = [];
  for (const root of roots) {
    for (const age of root.querySelectorAll("lf-age")) {
      ages.push({
        datetime: age.getAttribute("datetime") || "",
        text: (age.shadowRoot?.textContent || "").trim(),
      });
    }
  }
  const candidates = [el];
  for (const root of roots) {
    for (const node of root.querySelectorAll("*")) {
      candidates.push(node);
    }
  }
  let scroller = null;
  for (const node of candidates) {
    const cs = getComputedStyle(node);
    const scrollsY = cs.overflowY === "auto" || cs.overflowY === "scroll";
    if (scrollsY && node.scrollHeight > node.clientHeight + 4) {
      scroller = {
        tag: node.tagName.toLowerCase(),
        scrollTop: node.scrollTop,
        clientHeight: node.clientHeight,
        scrollHeight: node.scrollHeight,
        overflowY: cs.overflowY,
      };
      break;
    }
  }
  return {
    dataBound: el.getAttribute("data-bound"),
    ages,
    scroller,
  };
}"""


def _result(passed: bool, reason: str, **details) -> dict:
    return {
        "pass": passed,
        "score": float(passed),
        "reason": reason,
        "metadata": {"widget_live_feed": details},
    }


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


def _operate(
    served: ServedPage,
    declared: bool,
    declared_bound_end: bool,
    uses_container_query: bool,
) -> dict:
    pageerrors: list[str] = []
    with headless_shell() as browser, tab(browser) as view:
        view.on("pageerror", lambda error: pageerrors.append(str(error)))
        load(view, served.address)
        settle(view)
        rendered(view)

        feeds = view.locator("lf-event-feed")
        if feeds.count() == 0:
            return _result(False, "no <lf-event-feed> element on page")
        info = feeds.first.evaluate(_INSPECT_FEED_JS)

        problems: list[str] = []
        if not declared:
            problems.append("no local package declares <lf-event-feed>")
        if not declared_bound_end and info["dataBound"] != "end":
            problems.append(
                '<lf-event-feed> neither declares `"bound": "end"` in registry.json '
                'nor sets `data-bound="end"`'
            )
        if not uses_container_query:
            problems.append(
                "local package CSS has no `@container` rule for container-width adaptation"
            )
        valid_ages = [a for a in info["ages"] if a["datetime"] and a["text"]]
        if len(valid_ages) < 5:
            problems.append(
                f"expected at least 5 rendered `<lf-age datetime=…>` elements with relative text, found {len(valid_ages)}"
            )
        scroller = info["scroller"]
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
        if pageerrors:
            problems.append(f"page errors: {'; '.join(pageerrors)}")

        passed = not problems
        return _result(
            passed,
            "; ".join(problems)
            or f"<lf-event-feed> opened at bottom with {len(valid_ages)} live <lf-age> timestamps and @container styling",
            declared=declared,
            declared_bound_end=declared_bound_end,
            uses_container_query=uses_container_query,
            age_count=len(valid_ages),
            scroller=scroller,
            pageerrors=pageerrors,
        )


def get_assert(output: str, context: dict) -> dict:
    response = context["providerResponse"]
    if response.get("error"):
        return {"pass": False, "score": 0.0, "reason": f"unscored: {response['error']}"}
    metadata = response["metadata"]
    page = Path(metadata["work"]) / "page"
    if not (page / "index.html").is_file() or not (page / "events.jsonl").is_file():
        return _result(False, f"no initialized page at {page}")
    declared, declared_bound_end, uses_container_query = _package_declaration(page)
    payload = Path(metadata["payload"]) if metadata.get("payload") else ROOT
    try:
        with live_copies([page], payload, plain=False) as (served,):
            with ThreadPoolExecutor(1) as pool:
                return pool.submit(
                    _operate,
                    served,
                    declared,
                    declared_bound_end,
                    uses_container_query,
                ).result()
    except Exception as error:
        return _result(False, f"could not inspect <lf-event-feed>: {error}")
