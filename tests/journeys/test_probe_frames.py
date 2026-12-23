import os

import pytest

from journeys import test_page_holds_still as still

pytestmark = pytest.mark.shifts_unsurveyed

WATCH = """() => {
  const frames = window.__frames = [];
  const page = document.scrollingElement;
  const at = () => {
    const top = (s) => document.querySelector(s)?.getBoundingClientRect().top;
    return [top('.lf-margin-preview:not([hidden])'), top('#p-22'), page.scrollTop,
            page.scrollHeight].map(v => v === undefined ? null : Math.round(v));
  };
  const next = () => requestAnimationFrame(() => {
    const before = at();
    const {port1, port2} = new MessageChannel();
    port1.onmessage = () => { frames.push([before, at()]); next(); };
    port2.postMessage(null);
  });
  next();
}"""


@pytest.mark.parametrize("n", range(10))
@pytest.mark.parametrize("place", ["words", "pointer"])
def test_probe(browser, serve, place, n):
    built = still.floating_page(serve)
    page = still.open_page(browser, built.url)
    still.resized(page, 1440, 900)
    put = (
        still.put_card("asked", words=True)
        if place == "words"
        else still.put_card("asked", on=still.CARD_RESOLVE)
    )
    put(page, built)
    still.settle(page)
    still.rendered(page)
    page.evaluate(WATCH)
    added = "".join(still.ADDED.format(n=i) for i in range(4))
    html = built.source.replace('<p id="p-3">', added + '<p id="p-3">')
    still.stamp_page(built.page_dir, html, "Revision 2")
    still.wait_for_revision(page, 2)
    still.expect(page.locator("#added-3")).to_have_count(1)
    still.settle(page)
    still.rendered(page)
    frames = page.evaluate("window.__frames")
    runs = []
    for frame in frames:
        if not runs or runs[-1][0] != frame:
            runs.append([frame, 0])
        runs[-1][1] += 1
    with open(f"/tmp/lf-frames-{os.environ['LF_TREE']}-{place}-{n}.txt", "w") as out:
        out.write(f"{place} {n} {runs}\n")
