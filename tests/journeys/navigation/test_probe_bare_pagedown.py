"""Probe for #6744, not for main: does Chromium drop its own PageDown step after a
keydown handler scrolls the page with instant writes, on a bare page without Leaf?

The page glides the window by instant writes in frame callbacks, as Leaf's `t` glide
does. PageDown is pressed two frames into the glide. The handler then does what
Leaf's `landForKey` did in the failing copies: `probe` makes three write-and-restore
pairs and lands the glide, `land` only lands it, `none` only stops it, and `idle`
presses PageDown with no glide at all. The `anchor-` variants also hold
`overflow-anchor: none` on the scroller with an infinite animation from the glide's
start, cancelled in the handler after the landing write, as Leaf's `holdBox` does.
The `focus-` variants do that too, and `t` first moves focus without scrolling, as
Leaf's `t` focuses its destination thread card: to a `tabindex=-1` div in flow, or to
one inside a `position: fixed` carrier anchored to the destination paragraph, as the
margin's carrier is. The key is never prevented, so the browser's
page step should carry the window on past where the handler left it."""

import pytest
from render_harness import held_frames, scroll_settled

PAGE = (
    "<!doctype html><meta charset=utf-8><style>p{height:60px;margin:0}"
    "#p63{anchor-name:--dest}"
    "#carrier{position:fixed;position-anchor:--dest;top:anchor(top);left:700px;width:200px}"
    "</style>"
    + "".join(f"<p id=p{i}><a href='#p{i}'>Paragraph {i}.</a></p>" for i in range(200))
    + "<div id=carrier><div id=card tabindex=-1>A card.</div></div>"
)

SCRIPT = """mode => {
  globalThis.__log = [];
  const note = (...e) => __log.push([...e, Math.round(performance.now()), Math.round(scrollY)]);
  addEventListener("scroll", () => note("scroll"), {capture: true});
  addEventListener("scrollend", () => note("scrollend"), {capture: true});
  let glide = null;
  addEventListener("keydown", (event) => {
    note("key", event.key);
    if (event.key === "t") {
      event.preventDefault();
      if (mode.startsWith("focus-flow")) {
        const own = document.createElement("div");
        own.tabIndex = -1;
        own.textContent = "In flow.";
        document.getElementById("p63").append(own);
        own.focus({preventScroll: true});
      }
      if (mode.startsWith("focus-anchored")) document.getElementById("card").focus({preventScroll: true});
      const from = scrollY, goal = from + 1400, t0 = performance.now();
      const tick = (now) => {
        const k = Math.min(1, (now - t0) / 140);
        scrollTo({top: from + (goal - from) * k, behavior: "instant"});
        if (k < 1) glide.raf = requestAnimationFrame(tick);
        else { glide.anchoring?.cancel(); glide = null; }
      };
      const anchoring = mode.startsWith("anchor") || mode.startsWith("focus")
        ? document.scrollingElement.animate(
            [{overflowAnchor: "none"}, {overflowAnchor: "none"}],
            {duration: 140, iterations: Infinity})
        : null;
      anchoring?.finished.catch(() => {});
      glide = {goal, raf: requestAnimationFrame(tick), anchoring};
      return;
    }
    if (event.key !== "PageDown") return;
    globalThis.__goal = scrollY;
    if (!glide) return;
    cancelAnimationFrame(glide.raf);
    const {goal, anchoring} = glide;
    glide = null;
    if (mode.endsWith("probe")) {
      for (const top of [goal, goal - 1457, goal]) {
        const stood = scrollY;
        scrollTo({top, behavior: "instant"});
        scrollTo({top: stood, behavior: "instant"});
      }
    }
    if (mode !== "none") scrollTo({top: goal, behavior: "instant"});
    anchoring?.cancel();
    globalThis.__goal = scrollY;
  }, {capture: true});
}"""


@pytest.mark.parametrize("mode", ["probe", "land", "none", "idle", "anchor-probe", "anchor-land", "focus-flow-probe", "focus-anchored-probe"])
def test_bare_pagedown_steps_after_a_handler_scrolls(mode, browser):
    page = browser.new_page(viewport={"width": 1000, "height": 900})
    page.set_content(PAGE)
    page.evaluate(SCRIPT, mode)
    page.locator("#p40 a").focus()
    page.evaluate("document.getElementById('p30').scrollIntoView({behavior: 'instant'})")
    scroll_settled(page)
    start = page.evaluate("scrollY")
    with held_frames(page) as step:
        if mode != "idle":
            page.keyboard.press("t")
            for _ in range(30):
                if page.evaluate("scrollY") != start:
                    break
                step()
            else:
                raise AssertionError("the glide never set off")
            step()
            step()
        page.keyboard.press("PageDown")
    scroll_settled(page)
    goal, end, log = page.evaluate("[__goal, scrollY, __log]")
    page.close()
    assert end > goal + 300, f"PageDown never stepped past {goal}: ended at {end}\n{log}"
