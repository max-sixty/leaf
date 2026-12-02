"""Measure a served workspace's regions for a live judge, before it explores.

A judge exploring a workspace by screenshots sees each pane's first screen, and
can't tell from one how far a pane scrolls or whether the keyboard reaches it.
At each judged viewport, the runtime's reading-region inventory
(`readings/reading-regions.js`) supplies the regions Leaf scrolls inside a
`layout-workspace` shown on arrival. Each reading gives the region's box, whether
it owns its scroll container, roughly how many of its own screens it holds and the first Tab press
that puts focus in it. A page with no workspace shown on arrival, such as one whose
workspace is a later part, reads as `workspace: false` and adds nothing, and so
does a screen an author built from its own grid CSS, whose scroll boxes are no
reading regions. `judge_pages` reads them only when every page it judges is a Leaf
page, so a Leaf/HTML pair judge never sees measurements of one side alone.

The render check's `readViewChecks` (`render-checks/view.js`) also reads a
full-height workspace's overflowing regions, but only the panes the page wrote and
the Layout's body. A widget's own regions, such as a queue's list and its selected
ticket, are outside it, and they are most of what a workspace's reader scrolls.

`judge_pages` writes the readings to the judgment's evidence and its metadata, so
a run's pane readings tabulate from `results.json`.
An observation timeout leaves that viewport unavailable without preventing the
judge's own exploration. If any reading is unavailable, the judge receives no
measurement values, so partial collection cannot favor one compared page.
"""

import json

from playwright.sync_api import TimeoutError as PlaywrightTimeout

from leaf_dev.browser import WINDOWS, Window, headless_shell, load, tab

READINGS = """async () => {
  const { readingRegions, readingRegionFor, shownRegionBounds, regionScrollBehavior } =
    await import("/runtime/check-api.js");
  const workspaces = [...document.querySelectorAll(".layout-workspace")].filter(
    (box) => box.checkVisibility(),
  );
  if (!workspaces.length) return { workspace: false, regions: [] };
  const label = (host) =>
    host.getAttribute("label") ||
    host.getAttribute("aria-label") ||
    host.querySelector("h1, h2, h3, h4, summary")?.textContent.trim().slice(0, 60) ||
    host.id ||
    host.localName;
  const regions = readingRegions()
    .filter((region) => workspaces.some((box) => box.contains(region.host)))
    .flatMap((region) => {
      const bounds = shownRegionBounds(region);
      if (!bounds || bounds.right - bounds.left < 1 || bounds.bottom - bounds.top < 1)
        return [];
      const { body } = region;
      const bounded = regionScrollBehavior(region) === "bounded";
      return [{
        id: region.id,
        label: label(region.host),
        inside: readingRegionFor(region.host.parentNode)?.id ?? null,
        box: [
          bounds.left,
          bounds.top,
          bounds.right - bounds.left,
          bounds.bottom - bounds.top,
        ].map(Math.round),
        scroll: bounded ? "own" : "carried",
        screens: bounded
          ? Math.round((body.scrollHeight / body.clientHeight) * 10) / 10
          : null,
      }];
    });
  return {
    workspace: true,
    window: [innerWidth, innerHeight],
    page_scrolls: document.scrollingElement.scrollHeight > innerHeight + 1,
    regions,
  };
}"""
# Enough presses to cross the chrome and every pane of a dense workspace; a walk
# that returns to its first stop has seen every stop.
TABS = 150
FOCUSED = """async () => {
  const { readingRegionFor } = await import("/runtime/check-api.js");
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  if (!el || el === document.body) return { region: null, wrapped: false };
  const stops = (globalThis.__lfTabStops ??= []);
  const wrapped = stops.length > 1 && stops[0] === el;
  stops.push(el);
  return { region: readingRegionFor(el)?.id ?? null, wrapped };
}"""


def tab_reach(view, regions: list[dict]) -> None:
    """Press Tab from the top of the page, and give each region the press that
    first put focus inside it, or none: a region holds its own descendants'
    stops, so reaching a nested region reaches the regions around it."""
    within = {region["id"]: region["inside"] for region in regions}
    reached: dict[str, int] = {}
    for press in range(1, TABS + 1):
        view.keyboard.press("Tab")
        focused = view.evaluate(FOCUSED)
        if focused["wrapped"]:
            break
        region = focused["region"]
        while region is not None:
            reached.setdefault(region, press)
            region = within.get(region)
    for region in regions:
        region["first_tab"] = reached.get(region["id"])


def read(url: str, widths: dict) -> dict:
    """Each viewport's readings of the page at `url`, at `widths` as either judge
    names them: a size, or a size under `viewport`, each under its window's pointer
    (`WINDOWS`)."""
    readings = {}
    with headless_shell() as browser:
        for name, size in widths.items():
            viewport = tuple(size["viewport"] if isinstance(size, dict) else size)
            with tab(browser, Window(viewport, WINDOWS[name].touch)) as view:
                try:
                    load(view, url)
                    reading = view.evaluate(READINGS)
                    if reading["workspace"]:
                        tab_reach(view, reading["regions"])
                    readings[name] = reading
                except PlaywrightTimeout as error:
                    readings[name] = {"error": str(error)}
    return readings


def judge_note(readings: dict) -> str:
    """The readings as the judge's instructions carry them, or nothing for pages
    without a workspace."""
    unavailable = {
        page: {
            size: reading["error"]
            for size, reading in sizes.items()
            if "error" in reading
        }
        for page, sizes in readings.items()
        if any("error" in reading for reading in sizes.values())
    }
    if unavailable:
        return f"""Auxiliary workspace measurements timed out. No measurement values
are supplied for any page; assess the live pages through your own browser exploration.
These collection failures establish no page defect. Required scope you cannot inspect
still leaves insufficient evidence, as above.
{json.dumps(unavailable, indent=1)}
"""
    if not any(
        reading["workspace"] for page in readings.values() for reading in page.values()
    ):
        return ""
    return f"""
Measured workspace regions: a script's reading of each page on arrival at each
viewport, before your exploration. Each region has a box [left, top, width, height]
in CSS pixels. A region with `scroll` "own" has its own scroll container. Its
`screens` is the content-to-client height ratio rounded to one decimal. A region
marked "carried" travels with its enclosing scroller. `inside` names the enclosing
region. `first_tab` is the first Tab press that reached the region, or null if it
wasn't reached before focus cycled or the walk hit {TABS} presses. It may have another key
route, or need none when it neither scrolls nor holds a control.
{json.dumps(readings, indent=1)}
"""
