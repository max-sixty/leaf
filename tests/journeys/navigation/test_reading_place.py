"""Fast keys reach the same controls as keys separated by a paint."""

import pytest
from render_harness import LONG_PAGE, held_frames, open_page, scroll_settled

from leaf.source.render_probes import rendered

pytestmark = pytest.mark.shifts_unsurveyed

# Top and middle links to stand on and Tab between, a thread for `t` and an ask for
# `m`, both below the middle, so each move carries the middle link away.
PLACES_PAGE = (
    LONG_PAGE.replace(
        "<p id='p1'>Paragraph 1.", "<p id='p1'>Paragraph 1. <a href='#p1'>Top</a>"
    )
    .replace(
        "<p id='p20'>Paragraph 20.", "<p id='p20'>Paragraph 20. <a href='#p20'>Mid</a>"
    )
    .replace(
        "<p id='p50'>",
        '<lf-group id="ask" label="Which route?"><h2 id="ask-h">Which route?</h2><lf-options id="routes">'
        '<lf-option id="left">Take the left route</lf-option>'
        '<lf-option id="right">Take the right route</lf-option>'
        "</lf-options></lf-group><p id='p50'>",
    )
)

MOVES = ("t", "m", "g g", "d")
# Each key reads where the user is: `c` and Tab the focus they stand on, a walk where it
# starts, a step where the reading is, PageDown the browser's own step, and `g` the
# scene its Go-to map labels. Shift+Tab steps back, by Leaf's own command at a thread
# card's edge and by the browser elsewhere.
FOLLOWS = ("c", "Tab", "Shift+Tab", "t", "m", "d", "PageDown", "g")
# Each key in Chromium, and in Firefox the keys the browser acts on, whose outcome is
# each engine's own. Leaf's commands read the place through `focusPlace` in either
# engine.
PRESSES = [
    *(("browser", follow) for follow in FOLLOWS),
    *(("firefox_browser", follow) for follow in ("Tab", "Shift+Tab", "PageDown")),
]

# Where focus stands, named by the Leaf surfaces down to it from the nearest authored
# id, whether the user sees it, and the page's scroll.
OUTCOME = """() => {
  let node = document.activeElement;
  while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
  const path = [];
  for (let at = node; at && at !== document.body; at = at.parentElement ?? at.getRootNode().host) {
    if (at.id && document.getElementById(at.id) === at && !at.closest("[class*=lf-]")) {
      path.push("#" + at.id);
      break;
    }
    const marks = [...at.classList].filter((name) => name.startsWith("lf-"));
    path.push(at.localName + marks.map((name) => "." + name).join(""));
  }
  const box = node?.getBoundingClientRect();
  return {
    focus: path.reverse().join(" "),
    seen: Boolean(box && box.bottom > 0 && box.top < innerHeight),
    top: Math.round(scrollY),
  };
}"""

# The page's scroll as each key arrives, recorded before any of the page's own listeners
# hear it. `__lfLog` keeps each key, scroll, scroll end and focus with its time and the
# page's scroll, and each but a scroll with the focused node's box, so a failure that only
# the macOS nightly shows carries its own sequence in the assertion's message.
AT_EACH_KEY = """globalThis.__lfLog = [];
{
const focused = () => {
  let node = document.activeElement;
  while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
  const box = node?.getBoundingClientRect();
  return `${node?.id || node?.localName}@${Math.round(box?.top)}..${Math.round(box?.bottom)}`;
};
const note = (...entry) =>
  __lfLog.push([...entry, Math.round(performance.now()), Math.round(scrollY)]);
addEventListener("keydown", (event) => {
  globalThis.__lfAtKey = scrollY;
  note("key", event.key, focused());
}, {capture: true});
addEventListener("keydown", (event) =>
  note("handled", event.key, event.defaultPrevented, focused()));
addEventListener("scroll", () => note("scroll"), {capture: true});
for (const kind of ["scrollend", "focusin"]) {
  addEventListener(kind, () => note(kind, focused()), {capture: true});
}
}"""


# Daily, by the user's choice: each case fits the browser tier's budget,
# but together they take minutes of CPU, which each push to main would pay.
@pytest.mark.parametrize("move", MOVES)
@pytest.mark.parametrize(("engine", "follow"), PRESSES)
def test_a_key_after_a_move_acts_from_the_landing(engine, move, follow, request, serve):
    browser = request.getfixturevalue(engine)

    def run(when):
        page = open_page(
            browser,
            serve(PLACES_PAGE, anchored=[("p41", "Paragraph 41.")]),
            init_script=AT_EACH_KEY,
        )
        page.locator("#p20 a").focus()
        scroll_settled(page)
        rendered(page)
        with held_frames(page):
            for key in move.split():
                page.keyboard.press(key)
            if when != "after":
                page.keyboard.press(follow)
        if when == "after":
            scroll_settled(page)
            rendered(page)
            page.keyboard.press(follow)
        scroll_settled(page)
        rendered(page)
        return (
            page.evaluate("__lfAtKey"),
            page.evaluate(OUTCOME),
            page.evaluate("__lfLog"),
        )

    landing, settled, after = run("after")
    pressed_at, quick, sequence = run("at once")
    log = f"\nafter painting: {after}\nbefore painting: {sequence}"
    # An instant move has already landed when the next key reaches the window.
    if move == "g g":
        assert pressed_at == pytest.approx(landing, abs=2), log
    assert quick["focus"] == settled["focus"], log
    # PageDown pressed while a walk still glides can be lost to the walk's landing,
    # a cost Leaf accepts for gliding walks; focus still lands where it would.
    walk_ends_page_down = move in ("t", "m") and follow == "PageDown"
    if not walk_ends_page_down:
        assert quick["seen"] == settled["seen"], log
    # The browser can still be scrolling a walk when the next key arrives.
    # Tab may reveal the same control at a different height as its card moves.
    if move not in ("t", "m"):
        assert quick["top"] == pytest.approx(settled["top"], abs=2), log
