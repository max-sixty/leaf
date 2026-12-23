"""How a screenshot comparison fits a box that scrolls, where scrollbars take room, as
they do on Windows and Linux."""

import hashlib

import pytest
from render_cases_interaction import panel_comment
from render_cases_layout import solid_png
from render_harness import leaf_page, open_page, open_threads, resized

from browser.threads import append_agent_reply

pytestmark = pytest.mark.shifts_unsurveyed

SCROLLBAR = """(() => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`* { scrollbar-width: auto !important; scrollbar-color: auto !important; }
    *::-webkit-scrollbar { width: 15px; height: 15px; }`);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
})()"""

CAPTURES = {
    f"/media/{hashlib.sha256(data).hexdigest()[:16]}.png": data
    for data in (
        solid_png(1200, 700, (210, 220, 235)),
        solid_png(1200, 700, (235, 215, 205)),
    )
}
SHOT = '<lf-shot id="pair" alt="the rail" before="{}" after="{}"></lf-shot>'.format(
    *CAPTURES
)

# Gives the box each height from the least its contents take beside a scrollbar, and
# returns how much a scrollbar narrows and shortens the shot, and each height at which the
# shot left the size it had in the layout that gave the box its height.
FITS = """async (box) => {
  const shot = box.querySelector('#pair');
  const size = () => { const { width, height } = shot.getBoundingClientRect(); return [width, height]; };
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  const [width, height] = size();
  box.style.maxBlockSize = '100px';
  for (let n = 0; n < 4; n++) await frame();
  const scrolled = size();
  const least = box.scrollHeight;
  const moved = [];
  for (let room = least; room <= least + 15; room++) {
    box.style.maxBlockSize = `${room}px`;
    const first = size();
    for (let n = 0; n < 4; n++) {
      await frame();
      if (`${size()}` === `${first}`) continue;
      moved.push([room, first, size()]);
      break;
    }
  }
  box.style.maxBlockSize = '';
  return { narrower: width - scrolled[0], shorter: height - scrolled[1], moved };
}"""


@pytest.mark.parametrize("holder", ["author's box", "workspace", "message"])
def test_a_shot_keeps_one_size_beside_a_scrollbar_that_comes_and_goes(
    scrollbar_browser, serve, holder
):
    """A scrollbar narrows a shot and so shortens it, so at some heights of the box around
    it the shot fits beside the scrollbar and not without one. It keeps the size it has
    there rather than taking the scrollbar's room and giving it back on every frame."""
    pages = {
        "author's box": leaf_page(
            "Box",
            f'<h1>Box</h1><div id="box" style="overflow:auto;width:480px">{SHOT}</div>',
        ),
        "workspace": leaf_page(
            "Workspace",
            f'<header><h1>Workspace</h1></header><section id="box"><h2>Rail</h2>{SHOT}</section>',
            layout="workspace",
        ),
        "message": leaf_page("Thread", '<h1>Thread</h1><p id="rail">The rail.</p>'),
    }
    url = serve(pages[holder], media=CAPTURES)
    if holder == "message":
        thread = panel_comment(
            serve.page_dir,
            "How does it look?",
            {"element": "rail", "quote": "The rail."},
        )
        append_agent_reply(serve.page_dir, thread, "Here it is.", SHOT)
    page = open_page(scrollbar_browser, url, init_script=SCROLLBAR)
    resized(page, 1000, 1500)
    if holder == "message":
        open_threads(page)
        page.locator(".lf-fp-thread").click()
    shot = page.locator("#pair")
    box = page.locator(
        ".lf-thread-transcript" if holder == "message" else "#box"
    ).filter(has=shot)
    for view in ("Pair", "Slider"):
        shot.get_by_role("radio", name=view, exact=True).click()
        fits = box.evaluate(FITS)
        assert fits["narrower"] == 15 and fits["shorter"] > 1, (view, fits)
        assert fits["moved"] == [], (view, fits)
