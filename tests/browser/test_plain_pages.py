"""A page written as an ordinary web page, with no theme and no Layout, gets the page
its author wrote (`skills/leaf/SOUL.md`, "Primitives, not a template").

`tests/fixtures/plain/` holds the pages, each showing a pattern the others don't. Each
is opened as a file and through Leaf in one window, where every element the author wrote
takes the same box, the page scrolls as far, and the window's edges show the same
colour."""

import io

import pytest
from PIL import Image
from render_cases_interaction import live_url
from render_harness import ROOT

from leaf.source.render_checks import wait_until_ready

PAGES = ROOT / "tests" / "fixtures" / "plain"
# `module.html` loads files beside it, which a page opened as a file can't import.
NAMES = sorted(p.stem for p in PAGES.glob("*.html") if not p.with_suffix(".page").exists())
WINDOW = {"width": 1100, "height": 700}

LAYOUT = """() => {
  const own = (el) => !el.matches('script, style, link, template, .lf-chrome, .lf-chrome *');
  const boxes = [...document.body.querySelectorAll('*')].filter(own).map((el) => {
    const r = el.getBoundingClientRect();
    return [el.localName, ...[r.x, r.y, r.width, r.height].map(Math.round)].join(' ');
  });
  const root = document.scrollingElement;
  return { boxes, scrolls: [root.scrollWidth, root.scrollHeight] };
}"""


def edges(page) -> list[tuple[int, ...]]:
    """The colours at the window's top left and, clear of Leaf's panel, its bottom left."""
    shot = Image.open(io.BytesIO(page.screenshot())).convert("RGB")
    return [shot.getpixel((2, 2)), shot.getpixel((2, shot.height - 3))]


@pytest.mark.parametrize(
    ("engine", "name"),
    [*(("browser", name) for name in NAMES), ("firefox_browser", "ground")],
)
def test_an_ordinary_page_draws_in_leaf_as_it_does_from_its_file(
    engine, name, request, serve
):
    source = PAGES / f"{name}.html"
    # The page's own scripts owe Leaf's write watch nothing.
    browser = request.getfixturevalue(engine).unwatched
    arms = {}
    for arm, url in {
        "file": source.as_uri(),
        "leaf": live_url(serve(source.read_text(), reading=False)),
    }.items():
        page = browser.new_page(viewport=WINDOW, reduced_motion="reduce")
        page.goto(url)
        if arm == "leaf":
            wait_until_ready(page)
        arms[arm] = {**page.evaluate(LAYOUT), "edges": edges(page)}
        page.close()
    assert arms["leaf"] == arms["file"]
