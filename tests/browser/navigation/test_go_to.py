"""Go-to addresses: the `g` sequence's generated hints, the Page Map's destinations, and
the links and new tabs they open."""

import re

import pytest
from in_page import (
    focus,
    navigation_go_to,
    notices,
    revealing,
    thread_reading,
)
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import PANEL_PAGE, live_url, panel_comment
from render_cases_navigation import (
    ADDRESSED_PAGE,
    BINDING_BADGE_PAGE,
    CHIPS,
    CONTROL_LABEL_PAGE,
    CROWDED_PAGE,
    FOOTED_PAGE,
    ROUTE_CHIPS,
    address_code,
    address_codes,
    go_to_address,
    line_key,
)
from render_harness import (
    BOARD_PAGE,
    LONG_PAGE,
    allow_clipboard,
    copied_text,
    held_frames,
    leaf_page,
    open_page,
    resized,
    scroll_settled,
    shown,
    tab_onto,
    told,
    with_deck_keys,
)

from browser.navigation import expect_walk_position
from browser.threads import LANDING_WORDS, open_panel_thread
from leaf.source.render_probes import one_frame, rendered

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_render_of_an_external_links_words_keeps_its_mark(browser, serve):
    """The mark after a link that leaves the page survives a render of its words and a
    revision that leaves the link as written."""
    source = leaf_page(
        "kept link",
        '<h1 id="t">Links</h1><p id="holder">Read <a id="ext" '
        'href="https://example.com/source">the source</a> first.</p>'
        '<p id="other">Other words.</p>',
    )
    page = open_page(browser, live_url(serve(source)))
    link = page.locator("#ext")
    expect(link).to_have_attribute("data-lf-external", "")
    expect(page.locator("#ext ~ *")).to_have_count(0)
    # A widget drawing the link's words anew replaces the text it holds.
    link.evaluate(
        "link => link.replaceChildren(document.createTextNode('the cited source'))"
    )
    rendered(page)
    expect(link).to_have_attribute("data-lf-external", "")

    # A source revision compares authored hrefs, not the mark the runtime put on
    # the link. An unrelated edit leaves the same link and its mark.
    page.evaluate("window.keptLink = document.getElementById('ext')")
    (serve.page_dir / "index.html").write_text(
        source.replace("Other words.", "Revised other words.")
    )
    told(page)
    expect(page.locator("#other")).to_have_text("Revised other words.")
    assert page.evaluate("window.keptLink === document.getElementById('ext')")
    expect(link).to_have_attribute("data-lf-external", "")


def test_a_stage_built_before_its_host_arrives_marks_its_links(browser, serve):
    """A widget may fill its shadow stage while its host is still detached. What stands
    in the stage arrives with the host: its external link is marked."""
    page = open_page(
        browser, serve(leaf_page("staged", '<h1 id="t">Staged</h1><p>Before.</p>'))
    )
    navigation_go_to.stage_link_before_host(
        page, "https://example.com/staged", "staged source"
    )
    expect(page.get_by_role("link", name="staged source")).to_have_attribute(
        "data-lf-external", ""
    )


def test_a_link_hint_leaves_a_newer_gesture_where_it_is(browser, serve):
    """A link hint's navigation step may wait on what holds its destination. A press made
    meanwhile is the user's newer word: neither the landing nor the hint's focus
    takes them back from it."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "held link",
                """
<h1>Held link</h1>
<p><a id="internal" href="#arrival">Read the conclusion</a>.</p>
<p><button id="elsewhere" type="button">Elsewhere</button></p>
<div style="height: 1600px"></div>
<section id="holder"><h2 id="arrival">Conclusion</h2></section>
""",
            )
        ),
    )
    # Revealing the holder waits for its update, which the test holds.
    revealing.hold_reveal_of(page.locator("#holder"))
    go_to_address(page, "Link", "internal")
    page.wait_for_url(re.compile(r"#arrival$"))
    revealing.reveal_started.wait(page)
    expect(page.locator("#arrival")).not_to_be_in_viewport()
    page.locator("#elsewhere").click()
    revealing.release_reveal(page)
    one_frame(page)
    one_frame(page)
    expect(page.locator("#elsewhere")).to_be_focused()
    expect(page.locator("#arrival")).not_to_be_in_viewport()


def test_generated_hints_include_links_revealed_by_a_page_widget(browser, serve):
    """A visible page route stays addressable when its widget generated the anchors.

    A contents spine is page navigation even though its links are generated chrome.
    Arming the sequence reveals those labels, gives every visible row a hint, and
    following one presses the link, which lands at the heading. The fixture's sections
    carry no ids, so the row's own press scrolls to its section (lf-toc.js,
    `ScrollToSection`) rather than following a fragment.
    """
    page = open_page(
        browser,
        serve(
            leaf_page(
                "generated page links",
                """
<h1>Migration plan</h1>
<lf-toc id="contents"></lf-toc>
<section><h2>Prepare</h2><p>Take a snapshot.</p></section>
<div style="height: 700px"></div>
<section><h2 id="move">Move</h2><p>Shift one cohort at a time.</p></section>
<div style="height: 700px"></div>
<section><h2 id="verify">Verify</h2><p>Compare the totals.</p></section>
""",
                layout="column",
            )
        ),
    )
    resized(page, 1400, 900)
    nav = page.get_by_role("navigation", name="On this page")
    links = nav.get_by_role("link")
    expect(links).to_have_count(4)
    expect(links.first).to_have_css("opacity", "0")

    page.keyboard.press("g")
    chips = page.locator(f'{CHIPS}[data-lf-go-to-kind="Link"]')
    expect(chips).to_have_count(4)
    first_code = chips.first.get_attribute("data-lf-hint-code")
    assert first_code
    page.keyboard.press("Tab")
    expect(page.locator(".lf-live")).to_have_text(
        f"Hint {first_code}: Link, Migration plan. Enter go to target"
    )
    code = chips.nth(1).get_attribute("data-lf-hint-code")
    assert code
    page.keyboard.type(code)
    prepare = page.get_by_role("heading", name="Prepare", exact=True)
    expect(prepare).to_be_focused()
    expect(prepare).to_be_in_viewport()


def test_go_to_skips_targets_whose_chip_corner_is_covered(browser, serve):
    """A wide control or field whose start corner sits beneath a covering surface wears
    no Go-to chip on top of that surface, even while its centre stays uncovered; a round
    control with no inner words over non-ancestor content keeps its chip, and widening
    the window clear of the cover restores the wide targets' chips."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "covered chip corners",
                """
<h1>Covered chip corners</h1>
<lf-toc id="contents"></lf-toc>
<section>
  <h2>First</h2>
  <details><summary id="wide-fold">Settled</summary><p>Detail.</p></details>
  <input id="wide-field" type="text" placeholder="Add another option..." />
  <div class="stage">
    <p class="under">Underlying prose beneath the round control's corner.</p>
    <button id="round-btn" type="button" aria-label="Choose"></button>
  </div>
</section>
<div style="height: 700px"></div>
<section><h2>Second</h2><p>More prose.</p></section>
""",
                head="""<style>
  #wide-fold { display: block; width: 100%; }
  #wide-field { display: block; width: 100%; box-sizing: border-box; }
  .stage { position: relative; margin-top: 12px; }
  .under { margin: 0; padding: 12px; }
  #round-btn {
    position: absolute; top: 4px; right: 12px;
    width: 24px; height: 24px; padding: 0; border-radius: 50%;
  }
</style>""",
                layout="column",
            )
        ),
    )
    resized(page, 960, 760)
    page.keyboard.press("g")
    expect(page.locator(f'{CHIPS}[data-lf-go-to-kind="Link"]')).to_have_count(3)
    expect(page.locator(f'{CHIPS}[data-lf-go-to-target="round-btn"]')).to_have_count(1)
    expect(page.locator(f'{CHIPS}[data-lf-go-to-target="wide-fold"]')).to_have_count(0)
    expect(page.locator(f'{CHIPS}[data-lf-go-to-target="wide-field"]')).to_have_count(0)

    page.keyboard.press("Escape")
    # Go-to shows the reading map's labels over the page (toc.css), so the window
    # must be wide enough for the column to start past their paper.
    resized(page, 1920, 900)
    page.keyboard.press("g")
    expect(page.locator(f'{CHIPS}[data-lf-go-to-target="wide-fold"]')).to_have_count(1)
    expect(page.locator(f'{CHIPS}[data-lf-go-to-target="wide-field"]')).to_have_count(1)
    assert page.evaluate(
        """() => document.querySelector('#contents li a')
          .getBoundingClientRect().right
          < document.getElementById('wide-fold').getBoundingClientRect().left"""
    )


def test_generated_hints_fit_the_visible_screen(browser, serve):
    """Every opaque route's chip fits at viewport edges, including one cut by the
    window's top. A link showing one pixel at the foot, where the panel's band leaves
    its chip no seat beside it, has its chip withheld rather than stood above the
    panel, and its code still takes it (readings/key-badges/hints.js, `seatHints`)."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "addresses at the edges",
                """
<h1 id="top">Addresses at the edges</h1>
<nav id="edges" aria-label="Edge links">
  <a id="left" href="#top">Left</a>
  <a id="right" href="#top">Right</a>
  <a id="bottom" href="#top">Bottom</a>
  <a id="at-top" href="#top">At the top</a>
  <a id="over-top" href="#top">Over the top</a>
  <a id="crowded-left" href="#top">Crowded left</a>
  <a id="crowded-neighbor" href="#top">Crowded neighbor</a>
</nav>
""",
                head="""<style>
  #edges a { position: fixed; display: block; width: 1px; height: 20px;
    overflow: hidden; white-space: nowrap; }
  #left { left: 1px; top: 200px; }
  #right { left: calc(100vw - 1px); top: 280px; }
  #bottom { top: calc(100vh - 1px); }
  #at-top { left: 45vw; top: 1px; }
  #over-top { left: 60vw; top: -8px; }
  #crowded-left { left: 1px; top: 400px; }
  #crowded-neighbor { left: 80px; top: 400px; }
</style>""",
            )
        ),
    )
    over_top = page.locator("#over-top")
    over_top.evaluate(
        """link => {
          link.style.top = '-18px';
          link.addEventListener('click', () => { link.dataset.activated = 'true'; });
        }"""
    )
    # The panel stands under the reading column (floating-panel.css), so the foot
    # link stands under the panel's middle wherever the column puts it.
    page.locator("#bottom").evaluate(
        """link => {
          const panel = document.querySelector('.lf-floating-panel')
            .getBoundingClientRect();
          link.style.left = `${(panel.left + panel.right) / 2}px`;
        }"""
    )
    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()
    reading = page.evaluate(
        """() => ({
          width: document.documentElement.clientWidth,
          height: document.documentElement.clientHeight,
          chips: [...document.querySelectorAll(
            '.lf-go-to-hints .lf-go-to-hint[data-lf-hint-code][data-lf-go-to-kind="Link"]')]
            .map(chip => ({
            route: chip.textContent,
            code: chip.dataset.lfHintCode,
            target: chip.dataset.lfGoToTarget,
            shown: chip.checkVisibility({visibilityProperty: true}),
            ...chip.getBoundingClientRect().toJSON(),
          })),
        })"""
    )
    assert len(reading["chips"]) == 7, reading
    assert [chip["target"] for chip in reading["chips"] if not chip["shown"]] == [
        "bottom"
    ], reading
    for chip in reading["chips"]:
        if not chip["shown"]:
            continue
        assert 0 <= chip["left"] < chip["right"] <= reading["width"], reading
        assert 0 <= chip["top"] < chip["bottom"] <= reading["height"], reading
        assert chip["route"] == chip["code"], chip
    under_code = address_code(page, "Link", "over-top")
    under_index = page.locator(CHIPS).evaluate_all(
        """(chips, code) => chips.findIndex(chip => chip.dataset.lfHintCode === code)""",
        under_code,
    )
    for _ in range(under_index + 1):
        page.keyboard.press("Tab")
    expect(page.locator(".lf-live")).to_have_text(
        f"Hint {under_code}: Link, Over the top. Enter go to target"
    )
    page.keyboard.press("Enter")
    expect(over_top).to_have_attribute("data-activated", "true")
    expect(page.locator("#top")).to_be_focused()

    page.keyboard.press("g")
    code = address_code(page, "Link", "crowded-neighbor")
    page.keyboard.type(code)
    expect(page.locator(CHIPS)).to_have_count(0)
    expect(page.locator("#top")).to_be_focused()

    bottom = page.locator("#bottom")
    bottom.evaluate(
        "link => link.addEventListener('click', () => { link.dataset.activated = 'true'; })"
    )
    page.keyboard.press("g")
    page.keyboard.type(address_code(page, "Link", "bottom"))
    expect(bottom).to_have_attribute("data-activated", "true")


def test_a_transient_notice_does_not_move_generated_address_hints(browser, serve):
    """Generated hints reserve stable status, not a transient notice's footprint."""
    page = open_page(browser, serve(ADDRESSED_PAGE))
    # Wide enough that the panel, centred at the window's foot, ends short of the corner
    # the link is fixed in.
    resized(page, 1920, 800)
    page.evaluate("() => document.scrollingElement.scrollTo(0, 0)")
    page.locator("#lk2").evaluate(
        "node => Object.assign(node.style, {position: 'fixed', right: '18px', bottom: '18px'})"
    )

    page.keyboard.press("g")
    fixed_link_selector = (
        f'{CHIPS}[data-lf-go-to-kind="Link"][data-lf-go-to-target="lk2"]'
    )
    fixed_link_hint = page.locator(fixed_link_selector)
    expect(fixed_link_hint).to_be_visible()
    quiet_top = page.evaluate(
        "selector => document.querySelector(selector).getBoundingClientRect().top",
        fixed_link_selector,
    )
    page.keyboard.press("Escape")
    expect(fixed_link_hint).to_have_count(0)

    # The paint that can read a notice is the one taken while it shows, and only a
    # notice wide enough to reach under the hint could move it.
    notices.say(page, "Moved to Done.")
    expect(page.locator(".lf-fp-field leaf-text")).to_have_attribute(
        "data-lf-says", "notice"
    )
    page.keyboard.press("g")
    expect(fixed_link_hint).to_be_visible()
    assert (
        page.evaluate(
            "selector => document.querySelector(selector).getBoundingClientRect().top",
            fixed_link_selector,
        )
        == quiet_top
    )
    expect(page.locator(".lf-fp-field leaf-text")).to_have_attribute(
        "data-lf-says", "notice"
    )


def test_adjacent_footnote_markers_keep_their_codes_without_chips(browser, serve):
    """Adjacent footnote markers are narrower than a key, so no chip beside one could say
    which it names: each is withheld, while the page's other links keep theirs. The walk
    shows the chip of the marker it stands on, and each marker's code still takes it."""
    page = open_page(browser, serve(CROWDED_PAGE))
    resized(page, 1280, 800)
    page.keyboard.press("g")
    expect(page.locator(ROUTE_CHIPS)).to_have_count(5)

    shown = address_codes(page, ROUTE_CHIPS)
    markers = {address_code(page, "Link", f"fn{n}") for n in (1, 2, 3)}
    assert len(shown) == 2, shown
    assert not markers & set(shown), (markers, shown)
    for _ in range(5):
        page.keyboard.press("Tab")
        walked = page.locator(f"{ROUTE_CHIPS}.lf-current")
        if walked.count() and walked.get_attribute("data-lf-hint-code") in markers:
            break
    expect(walked).to_be_visible()
    assert len(address_codes(page, ROUTE_CHIPS)) == 3
    page.keyboard.type(address_code(page, "Link", "fn1"))
    page.wait_for_url(re.compile(r"#s1$"))


def test_the_walk_s_chip_is_drawn_over_the_chips_beside_it(browser, serve):
    """Rows shorter than a chip leave some without one, and the walk shows such a row's
    chip where another already stands."""
    rows = "".join(f'<a href="#top">row {at}</a>' for at in range(12))
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Short rows",
                "<style>#rows { position: absolute; left: 0 } #rows a { display: block; "
                f'font-size: 10px; line-height: 12px }}</style><h1 id="top">Short rows</h1>'
                f'<div id="rows">{rows}</div>',
            )
        ),
    )
    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()
    shown = set(address_codes(page, ROUTE_CHIPS))
    walked = page.locator(f"{ROUTE_CHIPS}.lf-current")
    for _ in range(12):
        page.keyboard.press("Tab")
        if walked.get_attribute("data-lf-hint-code") not in shown:
            break
    assert walked.get_attribute("data-lf-hint-code") not in shown, shown
    rendered(page)
    # The keycap, inside the chip's translucent edge.
    x, y, width, height = walked.bounding_box().values()
    box = {"x": x + 3, "y": y + 3, "width": width - 6, "height": height - 6}
    drawn = page.screenshot(clip=box)
    page.add_style_tag(
        content=".lf-key-hint:not(.lf-current) { visibility: hidden !important }"
    )
    assert page.screenshot(clip=box) == drawn


@pytest.mark.parametrize(
    "drawing",
    [
        '<svg id="drawing" width="400" height="120"><foreignObject x="80" y="40" '
        'width="200" height="40"><div xmlns="http://www.w3.org/1999/xhtml">'
        '<a id="run" href="#top">$ wt merge</a></div></foreignObject></svg>',
        # Drawn at twice its viewBox, the link in the far half of its foreignObject.
        '<svg id="drawing" width="400" height="120" viewBox="0 0 200 60">'
        '<foreignObject x="40" y="20" width="100" height="20"><div '
        'xmlns="http://www.w3.org/1999/xhtml" style="padding-left: 60px; font-size: 8px">'
        '<a id="run" href="#top">merge</a></div></foreignObject></svg>',
    ],
    ids=["drawn", "scaled"],
)
def test_a_chip_stands_beside_a_link_in_an_svg_drawing_s_html(browser, serve, drawing):
    """Chromium resolves no anchor to an element inside a foreignObject, so the chip
    anchored to a link there stood off the window while its code still followed it. A
    drawing scaled by its viewBox draws its HTML at that scale, and the foreignObject
    shows all of it there (dom/geometry.js, `drawnViewport`), so a link in the far half of
    one still has its chip."""
    page = open_page(
        browser,
        serve(
            leaf_page("Drawn terminal", f'<h1 id="top">Drawn terminal</h1>{drawing}')
        ),
    )
    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()
    rendered(page)
    chips = page.evaluate(
        """(selector) => {
          const run = document.getElementById('run').getBoundingClientRect();
          return [...document.querySelectorAll(selector)].map((chip) => {
            const r = chip.getBoundingClientRect();
            const gap = Math.hypot(
              Math.max(run.left - r.right, r.left - run.right, 0),
              Math.max(run.top - r.bottom, r.top - run.bottom, 0));
            return [chip.dataset.lfGoToKind, chip.dataset.lfGoToTarget, Math.round(gap)];
          });
        }""",
        CHIPS,
    )
    assert any(gap == 0 for *_, gap in chips), chips


def test_narrowing_the_map_leaves_every_kept_chip_where_it_stood(browser, serve):
    """A kind filter and a typed letter only hide the chips they rule out. Reseated
    alone, a filtered column of folds stood on its rows' corners, half over the links
    between them, and a typed letter swapped its rows' chips between columns."""
    rows = "".join(
        f'<li><a href="#top">link {at}</a></li>'
        if at % 2 == 0
        else f"<li><details><summary>fold {at}</summary>more</details></li>"
        for at in range(24)
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Dense rows",
                '<h1 id="top">Dense rows</h1><ul id="rows">' + rows + "</ul>",
                head="<style>#rows{list-style:none;padding:0;margin:0}"
                "#rows li,#rows a,#rows details,#rows summary{all:unset;display:block;"
                "font:12px/14px monospace}</style>",
            )
        ),
    )
    resized(page, 1280, 800)
    page.keyboard.press("g")
    expect(page.locator(ROUTE_CHIPS)).to_have_count(24)
    rendered(page)
    seats = """(selector) => Object.fromEntries([...document.querySelectorAll(selector)]
      .filter((chip) => chip.checkVisibility({visibilityProperty: true}))
      .map((chip) => {
        const r = chip.getBoundingClientRect();
        return [chip.dataset.lfHintCode, [r.left, r.top]];
      }))"""
    whole = page.evaluate(seats, ROUTE_CHIPS)
    assert len(whole) == 24, whole

    letter = next(code for code in whole if len(code) == 2)[0]
    page.keyboard.press(letter)
    rendered(page)
    typed = page.evaluate(seats, ROUTE_CHIPS)
    assert typed and all(code.startswith(letter) for code in typed), typed
    assert {code: whole[code] for code in typed} == typed

    page.keyboard.press("Escape")
    page.keyboard.press("f")
    rendered(page)
    folds = page.evaluate(seats, ROUTE_CHIPS)
    assert len(folds) == 12, folds
    assert {code: whole[code] for code in folds} == folds


def test_generated_hints_follow_the_page_while_it_moves(browser, serve):
    """A map that blanked while the page moved would take the codes off the screen the
    user is reading them from, though every one of them still works: membership is
    frozen for the length of the scroll either way, so nothing is gained by hiding it.
    The chips ride with the things they name instead, in both maps, dropping out one by
    one as their members leave the screen."""
    links = "".join(
        f'<p><a id="lk{i}" href="#top">Link number {i} on a dense page</a></p>'
        for i in range(120)
    )
    page = open_page(
        browser,
        serve(leaf_page("dense links", f'<h1 id="top">Dense</h1>{links}')),
    )
    resized(page, 1280, 900)
    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()
    # The chips show only once the map is drawn at rest, and `rendered` waits for every
    # repaint that arming it queued, so the map stands still before the page moves. A
    # map armed into a page already moving is a different case, held by
    # tests/runtime/hint-session.test.mjs.
    rendered(page)

    # A smooth scroll is the case that holds the session in motion: a programmatic step
    # ends in its own frame, and Chrome sends `scrollend` for each one.
    travel = page.evaluate(
        """async () => {
          const sel = '.lf-go-to-hints .lf-go-to-hint[data-lf-hint-code]';
          // A chip whose target sits well inside the room, so neither reading is held
          // against the window's head at one end or the panel at the other.
          const code = [...document.querySelectorAll(sel)]
            .map(chip => chip.dataset.lfGoToTarget)
            .find(id => {
              const top = document.querySelector('#' + id).getBoundingClientRect().top;
              return top > 300 && top < 500;
            });
          const chipTop = () => {
            const chip = document.querySelector(
              `.lf-go-to-hint[data-lf-go-to-target="${code}"]`);
            return chip ? chip.getBoundingClientRect().top : null;
          };
          const targetTop = () =>
            document.querySelector('#' + code).getBoundingClientRect().top;
          const before = {chip: chipTop(), target: targetTop()};
          const moving = [];
          // Keep this target above the viewport's top clamp throughout the sweep.
          document.scrollingElement.scrollTo({top: 180, behavior: 'smooth'});
          for (let frame = 0; frame < 8; frame++) {
            // After the frame's own callbacks, not inside one: a reading taken from a
            // callback registered a frame earlier is queued ahead of the runtime's
            // repaint, and reads the chip where the last frame put it against a target
            // already at this frame's offset — one frame's travel of pure measurement.
            await new Promise(painted =>
              requestAnimationFrame(() => setTimeout(painted, 0)));
            if (frame >= 3)
              moving.push({
                chips: document.querySelectorAll(sel).length,
                gap: chipTop() === null ? null : targetTop() - chipTop(),
                scroll: document.scrollingElement.scrollTop,
              });
          }
          return {before, moving};
        }"""
    )

    assert travel["before"]["chip"] is not None, travel
    blank = [seen for seen in travel["moving"] if not seen["chips"]]
    assert not blank, f"the map blanked while the page was still moving: {travel}"
    # The chip keeps the offset it had at rest, to the pixel, every frame of the way.
    resting = travel["before"]["target"] - travel["before"]["chip"]
    assert all(abs(seen["gap"] - resting) < 2 for seen in travel["moving"]), (
        f"a chip came off the target it names while the page moved: {travel}"
    )


DENSE_LINKS = leaf_page(
    "dense links",
    '<h1 id="top">Dense</h1>'
    + "".join(
        f'<p><a id="lk{i}" href="#top">Link number {i} on a dense page</a></p>'
        for i in range(120)
    ),
)
# For each chip that shows, how far its box stands from its target's: a chip reads as its
# target's only within a chip's own height of it (readings/key-badges/hints.js, `readsAs`).
CHIPS_ON_TARGETS = """() => [...document.querySelectorAll(
    '.lf-go-to-hints .lf-go-to-hint[data-lf-hint-code][data-lf-go-to-target]')]
  .filter((chip) => chip.checkVisibility({ visibilityProperty: true }))
  .map((chip) => {
    const c = chip.getBoundingClientRect();
    const t = document.getElementById(chip.dataset.lfGoToTarget).getBoundingClientRect();
    const off = Math.max(t.top - c.bottom, c.top - t.bottom, t.left - c.right,
      c.left - t.right, 0);
    return off <= c.height;
  })"""


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_key_go_to_has_no_use_for_takes_it_down(engine, request, serve):
    """Every key is Go-to's while it stands. One it has no use for that the browser
    answers takes Go-to down quietly and keeps that answer: F2 leaves the page where it
    is, and ↓ scrolls it. A printed key no chip or row answers puts Go-to away, runs
    nothing, and says so."""
    page = open_page(request.getfixturevalue(engine), serve(DENSE_LINKS))
    resized(page, 1280, 900)
    body = page.locator("body")
    chips = page.locator(CHIPS)
    field = page.locator(".lf-fp-field leaf-text")

    def go_to():
        page.keyboard.press("g")
        expect(chips.first).to_be_visible()
        rendered(page)
        return page.evaluate("scrollY")

    at = go_to()
    page.keyboard.press("F2")
    expect(body).not_to_have_attribute("data-lf-go-to-active", "")
    expect(chips).to_have_count(0)
    rendered(page)
    assert page.evaluate("scrollY") == at
    expect(field).not_to_have_attribute("placeholder", re.compile(r"No g"))

    at = go_to()
    page.keyboard.press("ArrowDown")
    expect(body).not_to_have_attribute("data-lf-go-to-active", "")
    page.wait_for_function("(at) => scrollY > at", arg=at)
    scroll_settled(page)

    go_to()
    page.keyboard.press(";")
    expect(body).not_to_have_attribute("data-lf-go-to-active", "")
    expect(chips).to_have_count(0)
    expect(field).to_have_attribute("placeholder", re.compile(r"No g ; shortcut here"))


def test_go_to_s_keys_reach_no_listener_of_the_page_s(browser, serve):
    """Go-to stands over the page and claims every key while focus stays on the page, so
    its keys are Leaf's before any listener of the page's: a code typed under it takes
    its link past a listener on `body` that prevents every letter but `g`, and a miss
    puts it away, and neither reaches that listener. The `g` that opens it does, and
    Leaf takes it after, so a slide deck's listener on the document hears nothing."""
    page = open_page(browser, serve(with_deck_keys(DENSE_LINKS)))
    resized(page, 1280, 900)
    page.evaluate(
        """() => {
          window.bodyHeard = [];
          document.body.addEventListener('keydown', (event) => {
            window.bodyHeard.push(event.key);
            if (event.key !== 'g') event.preventDefault();
          });
        }"""
    )
    chips = page.locator(CHIPS)
    page.keyboard.press("g")
    expect(chips.first).to_be_visible()
    rendered(page)
    page.keyboard.type(address_code(page, "Link", "lk8"))
    page.wait_for_url(re.compile(r"#top$"))
    page.keyboard.press("g")
    expect(chips.first).to_be_visible()
    rendered(page)
    page.keyboard.press(";")
    expect(page.locator("body")).not_to_have_attribute("data-lf-go-to-active", "")
    assert page.evaluate("() => [window.bodyHeard, window.deckHeard]") == [
        ["g", "g"],
        [],
    ]


def test_a_window_resize_seats_go_to_s_chips_in_the_frame_it_draws(browser, serve):
    """A window that changes size moves the targets Go-to's chips name, and the first
    frame drawn at the new size shows each chip beside its own target."""
    page = open_page(browser, serve(DENSE_LINKS))
    resized(page, 1280, 900)
    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()
    rendered(page)
    assert all(page.evaluate(CHIPS_ON_TARGETS))
    # Read in the first frame the resize draws, after the frame's own callbacks and
    # before it paints.
    page.evaluate(
        f"""() => {{
          window.lfSeated = undefined;
          addEventListener('resize', () => requestAnimationFrame(() => {{
            window.lfSeated = ({CHIPS_ON_TARGETS})();
          }}), {{ once: true }});
        }}"""
    )
    page.set_viewport_size({"width": 420, "height": 900})
    page.wait_for_function("() => window.lfSeated !== undefined")
    seated = page.evaluate("() => window.lfSeated")
    assert seated and all(seated), seated


def test_go_to_s_chips_stand_only_near_the_window(browser, serve):
    """On a page far taller than the window, Go-to names only what the window shows: a
    distant link has no chip, and once a scroll brings it in and settles, it has one and
    a link left far behind has none."""
    page = open_page(browser, serve(DENSE_LINKS))
    resized(page, 1280, 600)
    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()
    near = page.locator('.lf-go-to-hint[data-lf-go-to-target="lk0"]')
    far = page.locator('.lf-go-to-hint[data-lf-go-to-target="lk110"]')
    expect(near).to_have_count(1)
    expect(far).to_have_count(0)
    page.mouse.move(640, 300)
    page.evaluate("() => document.getElementById('lk110').scrollIntoView()")
    scroll_settled(page)
    expect(far).to_have_count(1)
    expect(near).to_have_count(0)


def test_a_map_armed_as_a_walk_lands_names_what_the_landed_page_shows(browser, serve):
    """An immediate Go-to map omits the margin entry the arriving card covers."""
    source = LONG_PAGE.replace(
        "<p id='p20'>Paragraph 20.", "<p id='p20'>Paragraph 20. <a href='#p20'>Mid</a>"
    ).replace(
        "<p id='p42'>Paragraph 42.",
        "<p id='p42'>Paragraph 42. <a id='near' href='#p42'>Near</a>",
    )
    url = serve(source, anchored=[("p41", "Paragraph 41.")])

    def hints(during):
        page = open_page(browser, url)
        resized(page, 1440, 900)
        page.locator("#p20 a").focus()
        scroll_settled(page)
        rendered(page)
        if during:
            with held_frames(page):
                page.keyboard.press("t")
                page.keyboard.press("g")
        else:
            page.keyboard.press("t")
            scroll_settled(page)
            rendered(page)
            page.keyboard.press("g")
        scroll_settled(page)
        rendered(page)
        expect(page.locator(CHIPS).first).to_be_visible()
        return page.evaluate(
            """sel => [...document.querySelectorAll(sel)]
              .map(chip => `${chip.dataset.lfGoToKind} ${chip.dataset.lfGoToTarget}`)
              .sort()""",
            CHIPS,
        )

    after = hints(during=False)
    assert "Link near" in after, after
    assert hints(during=True) == after


# A page's own component whose open shadow root scrolls what is slotted into it, as a
# carousel or a list a page's script builds does: a paragraph of prose that fills its
# box, then ten links.
SLOTTED_STRIP = leaf_page(
    "slotted links",
    '<h1 id="t">Slotted</h1><div id="strip">'
    '<p style="margin: 0; block-size: 120px">Prose before the links.</p>'
    + "".join(
        f'<p style="margin: 0; line-height: 40px"><a id="link{n}" href="#t">'
        f"Link {n}</a></p>"
        for n in range(10)
    )
    + "</div>",
)


def test_go_to_follows_the_shadow_scroller_its_slotted_links_scroll_in(browser, serve):
    """With Go-to armed over a component whose shadow tree shows only prose, the page's
    own script scrolls the component's box to three of the links slotted into it, and
    later to three others. Once each scroll settles, the map names the links the box
    then shows and none it carried out of view, as it does after a scroll of the page.
    The box's scroll events stay inside the shadow tree, so a map that heard only the
    document's scrolls kept the codes it had read, and one that heard only the trees of
    the links it had found in view heard nothing here."""
    page = open_page(browser, serve(SLOTTED_STRIP))
    page.evaluate(
        """() => { document.getElementById('strip').attachShadow({mode: 'open'})
          .innerHTML = '<div id="box" style="block-size: 120px; overflow: auto">'
            + '<slot></slot></div>'; }"""
    )
    rendered(page)
    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()

    def named_links():
        return sorted(
            target
            for target in page.locator(CHIPS).evaluate_all(
                "chips => chips.map(chip => chip.dataset.lfGoToTarget)"
            )
            if target and target.startswith("link")
        )

    rendered(page)
    assert named_links() == []
    for top, in_view in [
        (120, ["link0", "link1", "link2"]),
        (360, ["link6", "link7", "link8"]),
    ]:
        page.evaluate(
            """top => document.getElementById('strip').shadowRoot
              .getElementById('box').scrollTop = top""",
            top,
        )
        expect(
            page.locator(f'{CHIPS}[data-lf-go-to-target="{in_view[0]}"]')
        ).to_have_count(1)
        rendered(page)
        assert named_links() == in_view


def test_a_page_target_s_hint_is_never_drawn_on_the_panel(browser, serve):
    """The panel stays clear of the chips naming the page's links while they follow a
    scroll; only the panel's own controls wear chips on it."""
    page = open_page(browser, serve(FOOTED_PAGE))
    resized(page, 900, 700)
    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()

    # Swept rather than asked once: what puts a member under the panel is a scroll
    # position with a link resting on the bottom edge. Each step waits for the runtime's
    # own paint frame, since the chips follow a scroll on a frame of their own and boxes
    # read in the same turn are the positions it just left.
    room = page.evaluate(
        "() => document.scrollingElement.scrollHeight"
        " - document.scrollingElement.clientHeight"
    )
    fouled = []
    for i in range(21):
        page.evaluate(
            "top => document.scrollingElement.scrollTo(0, top)", round(room * i / 20)
        )
        rendered(page)
        fouled += page.evaluate(
            """() => {
                 const bar = document.querySelector('.lf-floating-panel')
                   .getBoundingClientRect();
                 const hit = (a, b) => a.left < b.right && b.left < a.right
                                    && a.top < b.bottom && b.top < a.bottom;
                 return [...document.querySelectorAll(
                   '.lf-go-to-hints .lf-go-to-hint[data-lf-hint-code][data-lf-go-to-kind="Link"]')]
                   .filter(chip => hit(chip.getBoundingClientRect(), bar))
                   .map(chip => chip.textContent + ' at '
                     + Math.round(document.scrollingElement.scrollTop));
               }"""
        )
    assert fouled == [], f"hints are drawn over the panel: {fouled}"


def test_the_g_chord_opens_an_empty_page_map(browser, serve):
    """A destination with no locations still shows that the command worked."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Empty Page Map", "<h1>Empty Page Map</h1><p>No activity yet.</p>"
            )
        ),
    )

    expect(page.locator(".lf-page-map-action")).to_have_count(0)
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")

    sheet = page.locator(".lf-page-map-dialog")
    expect(sheet).to_be_visible()
    expect(
        sheet.get_by_role(
            "searchbox", name="Find an action, status or location in Page Map"
        )
    ).to_be_focused()
    # The one close control every surface wears: the cross, named for what it closes,
    # its drawn ✕ ending where the header does, on the edge the sheet's words share.
    header = sheet.locator(".lf-dialog-head")
    close = header.get_by_role("button", name="Close Page Map", exact=True)
    cross = close.locator('svg[data-lf-icon="cross"]')
    expect(cross).to_have_count(1)
    header_box = header.bounding_box()
    assert header_box
    ink_end = cross.evaluate("""svg => {
      const box = svg.getBBox(), at = svg.getScreenCTM();
      return at.a * (box.x + box.width + parseFloat(getComputedStyle(svg).strokeWidth) / 2) + at.e;
    }""")
    assert ink_end == pytest.approx(header_box["x"] + header_box["width"], abs=1), (
        header_box,
        ink_end,
    )
    expect(sheet).to_contain_text("Nothing here yet")
    expect(sheet.locator(".lf-page-map-action")).to_have_count(0)


def test_an_armed_go_to_is_named_beside_the_way_out_that_closes_it_from_any_step(
    browser, serve
):
    """While Go-to waits for a key, the panel's row names it beside its ✕, chips or
    none, where the field says what Go-to found, and the ✕ takes the map off from any
    step, a filter typed or none. The field's end says Close and esc while Escape would
    take the map off, and nothing while it would take back a typed letter first."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Links", '<h1>Links</h1><p><a id="one" href="#one">One link</a></p>'
            )
        ),
    )
    field = page.locator(".lf-fp-field leaf-text")
    name = page.locator(".lf-fp-mode")
    leave = page.locator('.lf-fp-row > .lf-fp-exit[aria-label="Close Go to"]')
    page.locator("body").focus()
    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()
    expect(name).to_have_text("Go to")
    expect(leave).to_be_visible()
    expect(field).to_have_attribute("placeholder", re.compile(r" · Close esc$"))
    expect(field).not_to_have_attribute("placeholder", re.compile("Go-to"))
    # A filter that keeps the link's chip names itself in the mode chip.
    page.keyboard.press("h")
    expect(page.locator(f"{CHIPS}:visible")).to_have_count(1)
    expect(name).to_have_text("Go to · hyperlinks")
    expect(field).not_to_have_attribute("placeholder", re.compile("Close"))
    page.keyboard.press("Escape")
    expect(name).to_have_text("Go to")
    expect(field).to_have_attribute("placeholder", re.compile(r" · Close esc$"))
    page.keyboard.press("t")
    expect(name).to_have_text("Go to · threads")
    expect(field).to_have_attribute("placeholder", "No visible threads")
    leave.click()
    expect(page.locator("body")).not_to_have_attribute("data-lf-go-to-active", "")
    expect(page.locator(".lf-live")).to_have_text("Go to cancelled")
    expect(name).to_be_hidden()
    expect(leave).to_have_count(0)


def test_g_on_a_control_that_holds_escape_arms_go_to_over_it(browser, serve):
    """A control holding Escape for a step of its own, as a grabbed card does, still lets
    `g` arm Go-to, which stands over it: Escape closes Go-to first, and the next one is
    the control's, which cancels the grab."""
    page = open_page(browser, serve(BOARD_PAGE))
    tab_onto(page.get_by_role("button", name="Move: Squirrel baffle — Todo"))
    page.keyboard.press("Enter")
    expect(page.locator(".lf-live")).to_contain_text("Squirrel baffle grabbed")
    page.keyboard.press("g")
    expect(page.locator("body")).to_have_attribute("data-lf-go-to-active", "")
    page.keyboard.press("Escape")
    expect(page.locator("body")).not_to_have_attribute("data-lf-go-to-active", "")
    expect(page.locator(".lf-lift")).not_to_have_count(0)
    page.keyboard.press("Escape")
    expect(page.locator(".lf-lift")).to_have_count(0)


def test_go_to_stands_a_jump_wearing_its_key_at_each_edge_the_page_can_reach(
    browser, serve
):
    """Go-to stands a jump at each edge of the page that `g g` or `g G` would take it
    to, with its key beside it: only the bottom's at the top of the page, both in its
    middle, and only the top's at its foot. The key takes its step, and so does a press
    on the jump, each putting Go-to and its jumps away. The press is said as a press on
    any command's button is, as its command under no key, and leaves none of the
    afterimage that confirms the key. The walk heard aloud reaches a jump too, and
    Enter takes its step."""
    page = open_page(browser, serve(LONG_PAGE))
    jumps = page.locator(".lf-page-jump")
    keys = page.locator(f'{CHIPS}[data-lf-go-to-kind="Page edge"]')
    foot = "() => scrollY >= document.scrollingElement.scrollHeight - innerHeight - 2"

    def armed(*shown):
        page.keyboard.press("g")
        expect(keys).to_have_text(list(shown))
        expect(jumps.locator("visible=true")).to_have_count(len(shown))
        for key in shown:
            chip = keys.filter(has_text=re.compile(f"^{key}$")).bounding_box()
            jump = jumps.locator("visible=true").nth(shown.index(key)).bounding_box()
            assert chip and jump
            assert chip["x"] + chip["width"] <= jump["x"], (key, chip, jump)
            assert (
                abs(chip["y"] + chip["height"] / 2 - (jump["y"] + jump["height"] / 2))
                <= 1
            ), (key, chip, jump)

    armed("G")
    page.keyboard.press("Escape")
    page.keyboard.press("d")
    scroll_settled(page)
    armed("g", "G")
    navigation_go_to.record_said_and_confirmed(page)
    with held_frames(page):
        page.keyboard.press("Shift+g")
        assert page.evaluate(foot)
    expect(jumps.locator("visible=true")).to_have_count(0)
    assert navigation_go_to.said_and_confirmed(page) == [
        [["navigation.page.bottom", "Shift+g"]],
        1,
    ]
    scroll_settled(page)
    armed("g")
    navigation_go_to.record_said_and_confirmed(page)
    jumps.locator("visible=true").click()
    assert page.evaluate("scrollY") == 0
    expect(page.locator("body")).not_to_have_attribute("data-lf-go-to-active", "")
    expect(jumps.locator("visible=true")).to_have_count(0)
    assert navigation_go_to.said_and_confirmed(page) == [
        [["navigation.page.top", None]],
        0,
    ]

    scroll_settled(page)
    page.keyboard.press("g")
    expect(keys).to_have_text(["G"])
    live = page.locator(".lf-live")
    heard = []
    for _ in range(page.locator(CHIPS).count()):
        page.keyboard.press("Tab")
        expect(live).to_have_text(re.compile(r"^Hint \S+: "))
        if heard:
            expect(live).not_to_have_text(heard[-1])
        heard.append(live.text_content())
        if "Page edge" in heard[-1]:
            break
    else:
        raise AssertionError(f"the walk never reached the page's jump: {heard}")
    page.keyboard.press("Enter")
    page.wait_for_function(foot)
    expect(jumps.locator("visible=true")).to_have_count(0)


def test_a_thread_s_jump_wears_the_key_that_moves_its_messages_while_go_to_stands(
    browser, serve
):
    """From inside a thread whose messages scroll, `g g` moves those messages, so the
    thread's jump to their start wears `g` beside it in place of a generated letter,
    and the page's jump to its top stands down. Back on the page, `g g` moves the page,
    so the same jump wears a generated letter, still beside it."""
    url = serve(PANEL_PAGE)
    root = panel_comment(
        serve.page_dir, "Opening turn. " + LANDING_WORDS, {"element": "how-store"}
    )
    for turn in range(1, 12):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "agent" if turn % 2 else "user",
                "parent": root,
                "text": f"Turn {turn}. " + LANDING_WORDS,
            },
        )
    page = open_page(browser, url)
    resized(page, 1200, 880)
    page.locator('[data-lf-margin-for="how-store"] .lf-margin-marker').click()
    thread = page.locator(
        f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]'
    )
    jump = thread.locator('> .lf-thread-view > .lf-thread-jump[data-lf-jump="start"]')
    expect(jump).to_be_visible()
    rendered(page)
    page.keyboard.press("Escape")

    def armed_chip():
        page.keyboard.press("g")
        expect(page.locator(CHIPS).first).to_be_visible()
        box = jump.bounding_box()
        assert box
        middle = box["y"] + box["height"] / 2
        for chip in page.locator(f"{CHIPS}:visible").all():
            seat = chip.bounding_box()
            if (
                seat
                and abs(seat["y"] + seat["height"] / 2 - middle) <= 1
                and box["x"] - 8 <= seat["x"] + seat["width"] <= box["x"]
            ):
                return chip.inner_text().strip()
        raise AssertionError("no chip beside the thread's jump")

    assert armed_chip() == "g"
    expect(page.locator('.lf-page-jump[data-lf-jump="start"]:visible')).to_have_count(0)
    page.keyboard.press("p")
    expect(page.locator("body")).not_to_have_attribute("data-lf-go-to-active", "")
    expect(jump).to_be_visible()
    assert re.fullmatch(r"[a-z]+", code := armed_chip()) and code != "g", code


def test_a_control_a_page_key_presses_wears_that_key_while_go_to_stands(browser, serve):
    """A target a page key presses from where the user stands wears that key, so Go-to
    teaches the key that needs no `g`: in a thread, its Resolve wears `r`, as the
    Leaf icon wears `o`. No generated code uses either letter, and the map answers `r`
    as Resolve's code, so `g` and then `r` resolves the thread, while behind a filter
    that hides Resolve `r` resolves nothing: it misses, and Go-to ends with the keys'
    notice. From the page, `r` presses no Resolve, so the same Resolve wears a generated
    letter."""
    url = serve(PANEL_PAGE)
    root = panel_comment(serve.page_dir, "Why forty?", {"element": "how-cap"})
    page = open_page(browser, url)
    view = open_panel_thread(page, root)
    view.focus()

    def armed_routes():
        page.keyboard.press("g")
        expect(page.locator(CHIPS).first).to_be_visible()
        routes = heard_routes(page)
        page.keyboard.press("Escape")
        expect(page.locator("body")).not_to_have_attribute("data-lf-go-to-active", "")
        return routes

    routes = armed_routes()
    assert routes["Control, Resolve thread"] == "r", routes
    assert "o" in routes.values(), routes
    generated = [code for code in routes.values() if re.fullmatch(r"[a-z]+", code)]
    assert all(
        code in ("r", "o") or not {"r", "o"} & set(code) for code in generated
    ), routes

    page.keyboard.press("g")
    page.keyboard.press("p")
    on_page = armed_routes()
    assert re.fullmatch(r"[a-z]+", code := on_page["Control, Resolve thread"]), on_page
    assert code != "r", on_page

    view.focus()
    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()
    page.keyboard.press("h")
    page.keyboard.press("r")
    expect(page.locator("body")).not_to_have_attribute("data-lf-go-to-active", "")
    expect(
        page.locator(
            ".lf-fp-field .lf-compose-placeholder-words .lf-binding-sequence kbd"
        )
    ).to_have_text(["g", "h", "r"])
    assert not thread_reading.thread_resolved(page, root)

    view.focus()
    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()
    page.keyboard.press("r")
    expect(page.locator("body")).not_to_have_attribute("data-lf-go-to-active", "")
    thread_reading.thread_resolved.wait(page, root)


def test_the_g_chord_selects_a_visible_tab_hint(browser, serve):
    """A tab can be selected from elsewhere on the page through its generated hint.

    Arrow keys serve a user already focused in the tab strip. The page-level route
    names every visible tab, then selects and focuses the requested one so its
    local keyboard pattern is immediately available."""
    page = open_page(browser, serve(CONTROL_LABEL_PAGE))
    tabs = page.locator("#projects .lf-tab-btn")
    expect(tabs).to_have_count(2)
    expect(tabs.first).to_have_attribute("aria-selected", "true")

    # Tabs need no separate kind mnemonic to remain directly reachable: the complete
    # generated map keeps their activation and focus behavior.
    page.keyboard.press("g")
    expect(page.locator(f'{CHIPS}[data-lf-go-to-kind="Tab"]')).to_have_count(2)
    page.keyboard.type(address_code(page, "Tab", "lf-tab-tab-bath"))

    expect(tabs.nth(1)).to_have_attribute("aria-selected", "true")
    expect(tabs.nth(1)).to_be_focused()
    expect(page.locator("#tab-bath")).not_to_have_attribute("hidden", re.compile(".*"))
    expect(page.locator("#tab-feeders")).to_have_attribute("hidden", re.compile(".*"))
    page.keyboard.press("ArrowLeft")
    expect(tabs.first).to_be_focused()
    # Both tabs stand in view around the ring, so the step declares no position.
    expect_walk_position(page, None)


def test_go_to_names_leaf_s_own_controls_but_not_its_own_way_out(browser, serve):
    """Go-to's map holds the controls Leaf draws over the page as it holds the page's
    own: with Threads open, the floating panel's tabs and the Leaf icon wear chips,
    though Go-to arms as the Threads view fades in. A tab a Go-to key already opens
    wears that key, as Questions wears Q, and a tab no key opens, as Menu, wears a code
    that presses it. Each tab's chip stands on the tab's words rather than on its box's
    corner, in the padding it shares with the tab before it. The ✕ and the field's Close
    that end Go-to wear none, since each would only do what Escape does (panel/panel.js,
    `heldByMode`)."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Own controls",
                '<h1 id="top">Own controls</h1><p><a id="one" href="#top">One</a></p>',
            )
        ),
    )
    panel = page.locator(".lf-floating-panel")
    page.keyboard.press("g")
    page.keyboard.press("Shift+t")
    expect(panel).to_have_attribute("data-lf-open", "threads")
    page.keyboard.press("g")
    chips = page.locator(CHIPS)
    expect(chips.first).to_be_visible()
    expect(page.locator(".lf-fp-row > .lf-fp-exit")).to_have_accessible_name(
        "Close Go to"
    )
    routes = heard_routes(page)
    # A tab is named by the words it shows, its list and its count.
    assert {
        "Link, One",
        "Control, Menu",
        "Control, Questions 0",
        "Control, Threads 0",
        "Field, Comment on the page",
    } <= set(routes), routes
    assert routes["Field, Comment on the page"] == "C", routes
    assert any(route.startswith("Control, Menu") for route in routes), routes
    assert not [route for route in routes if "Go to" in route or "esc" in route], routes
    for name, heard in (
        ("Menu", "Menu"),
        ("Questions", "Questions 0"),
        ("Threads", "Threads 0"),
    ):
        tab = page.locator(".lf-fp-tab", has_text=name).bounding_box()
        chip = page.locator(
            f'{CHIPS}[data-lf-hint-code="{routes[f"Control, {heard}"]}"]'
        ).bounding_box()
        assert tab and chip, name
        middle = (chip["x"] + chip["width"] / 2, chip["y"] + chip["height"] / 2)
        assert middle[0] > tab["x"] + 2 and middle[1] > tab["y"] + 2, (name, chip, tab)

    assert routes["Control, Questions 0"] == "Q", routes
    assert routes["Control, Find a thread or message"] == "/", routes

    page.keyboard.press("Escape")
    expect(page.locator("body")).not_to_have_attribute("data-lf-go-to-active", "")
    page.keyboard.press("g")
    expect(chips.first).to_be_visible()
    page.keyboard.type(routes["Control, Menu"])
    expect(panel).to_have_attribute("data-lf-open", "menu")
    expect(page.locator(".lf-fp-tab", has_text="Menu")).to_be_focused()
    page.keyboard.press("g")
    page.keyboard.press("Shift+q")
    expect(panel).to_have_attribute("data-lf-open", "work-list")


def test_a_menu_row_a_go_to_key_runs_wears_that_key(browser, serve):
    """A row of the Leaf menu whose command a Go-to key already runs, as `g H` hides
    the annotations, says that key at its end and wears it as its Go-to chip, and the
    key does what the row does."""
    page = open_page(
        browser,
        serve(leaf_page("Menu keys", '<h1 id="top">Menu keys</h1><p>Words.</p>')),
    )
    page.keyboard.press("g")
    page.keyboard.press("Shift+q")
    page.locator(".lf-fp-tab", has_text="Menu").click()
    page.locator(".lf-fp-item", has_text="Annotations").click()
    row = page.locator(".lf-fp-item", has_text="Hide annotations")
    expect(row.locator(".lf-fp-end")).to_have_text(re.compile(r"^\s*g\s*H\s*$"))
    page.keyboard.press("g")
    chip = page.locator(f'{CHIPS}[data-lf-hint-code="H"]')
    expect(chip).to_be_visible()
    box, at = row.bounding_box(), chip.bounding_box()
    assert (
        box
        and at
        and box["y"] <= at["y"] + at["height"] / 2 <= box["y"] + box["height"]
    )
    page.keyboard.press("Shift+h")
    expect(page.locator("body")).not_to_have_attribute("data-lf-go-to-active", "")
    page.keyboard.press("g")
    page.keyboard.press("Shift+q")
    page.locator(".lf-fp-tab", has_text="Menu").click()
    page.locator(".lf-fp-item", has_text="Annotations").click()
    expect(page.locator(".lf-fp-item", has_text="Show annotations")).to_be_visible()


def test_go_to_armed_as_a_panel_view_replaces_another_names_the_arriving_view(
    browser, serve
):
    """A panel view replaces another in one paint, and fades in. Go-to armed as it
    arrives shows its chips on the arriving view, so the view's own controls wear
    chips and no code changes after the first chips show."""
    url = serve(PANEL_PAGE)
    panel_comment(serve.page_dir, "Why forty?", {"element": "how-cap"})
    page = open_page(browser, url)
    panel = page.locator(".lf-floating-panel")
    page.keyboard.press("g")
    page.keyboard.press("Shift+q")
    expect(panel).to_have_attribute("data-lf-open", "work-list")
    rendered(page)
    page.keyboard.press("g")
    page.keyboard.press("Shift+t")
    page.evaluate(
        """() => { window.seenCodes = [];
          const tick = () => {
            const codes = [...document.querySelectorAll('.lf-go-to-hint[data-lf-hint-code]')]
              .filter((chip) => chip.checkVisibility({ visibilityProperty: true }))
              .map((chip) => chip.dataset.lfHintCode).sort().join(' ');
            if (codes && window.seenCodes.at(-1) !== codes) window.seenCodes.push(codes);
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick); }"""
    )
    page.keyboard.press("g")
    expect(panel).to_have_attribute("data-lf-open", "threads")
    expect(page.locator(CHIPS).first).to_be_visible()
    rendered(page)
    # Read before `heard_routes` walks the map, whose Tabs can show further chips.
    seen = page.evaluate("window.seenCodes")
    assert len(seen) == 1, seen
    routes = heard_routes(page)
    view = page.locator(".lf-fp-view").bounding_box()
    in_view = [
        box
        for box in page.locator(CHIPS).evaluate_all(
            "chips => chips.map((chip) => chip.getBoundingClientRect().toJSON())"
        )
        if view
        and view["y"] <= box["y"] + box["height"] / 2 <= view["y"] + view["height"]
    ]
    assert in_view, routes


def test_a_message_s_controls_wear_chips_only_while_they_show(browser, serve):
    """A message's controls stay transparent until the pointer or focus is on the
    message, and take a press meanwhile. Go-to names what the user sees, so a reply's
    Add reaction wears no chip at rest and wears one once the pointer shows it."""
    url = serve(PANEL_PAGE)
    root = panel_comment(serve.page_dir, "Why forty?", {"element": "how-cap"})
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": root,
            "revision": 1,
            "text": "Forty is what the slowest device we ship on can hold.",
        },
    )
    page = open_page(browser, url)
    view = open_panel_thread(page, root)
    focus.release_focus(page)
    page.mouse.move(4, 4)
    react = view.locator(".lf-react-trigger")
    expect(react).to_have_css("opacity", "0")
    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()
    routes = heard_routes(page)
    assert "Control, Resolve thread" in routes, routes
    assert "Control, Add reaction" not in routes, routes

    page.keyboard.press("Escape")
    view.locator(".lf-msg").last.hover()
    expect(react).to_have_css("opacity", "1")
    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()
    assert "Control, Add reaction" in heard_routes(page)


def test_a_decision_s_picks_keep_their_chips_when_go_to_arms_on_it(browser, serve):
    """On a decision, each option's pick stands transparent under its digit until Go-to,
    arming, takes the digits away in the frame it paints. The map is read from that
    scene, so every pick wears a chip."""
    page = open_page(browser, serve(BINDING_BADGE_PAGE))
    page.keyboard.press("q")
    page.keyboard.press("Tab")
    expect(page.locator("#c-heater .lf-key-badge")).to_be_visible()
    page.keyboard.press("g")
    routes = heard_routes(page)
    for name in ("Immersion heater", "Heated cable", "Break the ice"):
        assert [route for route in routes if name in route], (name, routes)


def test_go_to_gives_no_target_a_list_s_letter(browser, serve):
    """`g Q` opens Questions and `g A` Tasks. A user who lets go of Shift early types `q`
    or `a`, which name no target, so the slip answers no question."""
    page = open_page(browser, serve(BINDING_BADGE_PAGE))
    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()
    codes = address_codes(page, CHIPS)
    assert codes
    assert not {code[0] for code in codes} & {"q", "a"}, codes


def test_a_copy_control_s_code_copies(browser, serve):
    """A code block's Copy button wears a Go-to chip, and typing its code copies the
    block's source."""
    context = allow_clipboard(browser.new_context())
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Copy by code",
                '<h1 id="top">Copy by code</h1><pre id="run"><code>echo hello</code></pre>',
            )
        ),
        context=context,
    )
    page.evaluate("navigator.clipboard.writeText('kept')")
    page.locator("#run").hover()
    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()
    routes = heard_routes(page)
    copy = next((code for route, code in routes.items() if "Copy" in route), None)
    assert copy, routes
    page.keyboard.press("Escape")

    def press():
        page.keyboard.press("g")
        page.keyboard.type(copy)

    control = page.get_by_role("button", name="Copy code", exact=True)
    assert copied_text(control, press).strip() == "echo hello"


def heard_routes(page):
    """Walk the armed map aloud, each hint once, once it has said what it holds, and
    answer each route it says with the code that takes it."""
    rendered(page)
    live = page.locator(".lf-live")
    expect(live).to_have_text(re.compile(r"^Go to — \d+ visible target"))
    heard = []
    for _ in range(page.locator(CHIPS).count()):
        page.keyboard.press("Tab")
        expect(live).to_have_text(re.compile(r"^Hint \S+: "))
        if heard:
            expect(live).not_to_have_text(heard[-1])
        heard.append(live.text_content())
    said = [re.fullmatch(r"Hint (\S+): (.+?)\.? Enter.*", one) for one in heard]
    assert all(said), heard
    return {match.group(2): match.group(1) for match in said if match}


def test_generated_hints_branch_after_the_single_letter_alphabet(browser, serve):
    """A dense visible scene gets one prefix-free namespace with two-letter tails."""
    links = "".join(
        f'<a id="link-{n}" href="#link-{n}">link {n}</a>' for n in range(1, 24)
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Dense links",
                f'<h1>Dense links</h1><nav id="links">{links}</nav>',
                head="""<style>
                  #links { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; }
                  #links a { display: block; padding: 6px; }
                </style>""",
            )
        ),
    )
    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()
    all_codes = address_codes(page)
    # The floating panel's comment field wears its named destination `C`; the 23 links
    # and the Leaf icon share the generated lowercase namespace.
    assert "C" in all_codes
    codes = [code for code in all_codes if code != "C"]
    assert len(codes) == len(set(codes)) == 24
    assert all(code.isalpha() and code.islower() for code in codes)
    assert all(
        not other.startswith(code) for code in codes for other in codes if code != other
    )
    # Named routes own their letters even when unavailable in this scene. Read the
    # declared grammar so a new destination cannot stale a copied alphabet or count.
    reserved = navigation_go_to.named_letters(page)
    assert reserved
    assert not set("".join(codes)) & set(reserved)
    single_letters = {code for code in codes if len(code) == 1}
    branched = [code for code in codes if len(code) == 2]
    assert len(single_letters) + len(branched) == len(codes)
    assert len(branched) > 1 and len({code[0] for code in branched}) == 1

    prefix = branched[0][0]
    assert single_letters | {prefix} == set("abcdefghijklmnopqrstuvwxyz") - set(
        reserved
    )
    continuing_hint = page.locator(
        f'{CHIPS}[data-lf-hint-code="{branched[0]}"] .lf-binding-sequence'
    )
    sequence_size = continuing_hint.evaluate(
        """sequence => {
          window.__lfContinuingHint = sequence;
          window.__lfContinuingKey = sequence.querySelector('kbd');
          const box = sequence.getBoundingClientRect();
          return {width: box.width, height: box.height};
        }"""
    )
    page.keyboard.press(prefix)
    assert address_codes(page) == branched, {
        "codes": address_codes(page),
        "errors": shown(page.lf_errors),
        "live": page.locator(".lf-live").text_content(),
    }
    continued_hint = page.locator(
        f'{CHIPS}[data-lf-hint-code="{branched[0]}"] .lf-binding-sequence'
    )
    assert continued_hint.evaluate(
        """sequence =>
          sequence === window.__lfContinuingHint &&
          sequence.querySelector('kbd') === window.__lfContinuingKey"""
    ), "progress repaint replaced an unchanged hint or its first keycap"
    continued_size = continued_hint.evaluate(
        """sequence => {
          const box = sequence.getBoundingClientRect();
          return {width: box.width, height: box.height};
        }"""
    )
    assert continued_size == pytest.approx(sequence_size, abs=0.1)
    assert continued_hint.locator("kbd").evaluate_all(
        "keys => keys.map(key => [key.textContent, key.dataset.lfSequenceStepState])"
    ) == [[prefix, "pressed"], [branched[0][1], "neutral"]]
    expect(continued_hint).to_have_css("gap", "1px")


def test_go_to_leaves_a_diffs_line_numbers_to_select_mode(browser, serve):
    """A diff's line numbers get no chip: commenting on a line is Select mode's,
    and a chip on every line buried the file's own routes. The file's fold and Comment
    keep theirs (control-faces.js, `gutter`)."""
    patch = (
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
        "@@ -1,2 +1,2 @@\n-old\n+new\n same\n"
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Diff routes",
                '<h1>Diff routes</h1><lf-diff id="patch"><pre>'
                + patch
                + "</pre></lf-diff>",
            )
        ),
    )
    expect(page.locator("lf-diff .lf-diff-line-comment")).to_have_count(3)
    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()
    live = page.locator(".lf-live")
    heard = []
    for _ in range(page.locator(CHIPS).count()):
        page.keyboard.press("Tab")
        expect(live).to_have_text(re.compile(r"^Hint \S+: "))
        if heard:
            expect(live).not_to_have_text(heard[-1])
        heard.append(live.text_content())
    assert [
        said.split(": ")[1].split(",")[0] for said in heard if "app.py" in said
    ] == ["Fold", "Control"], heard
    assert not [said for said in heard if " line " in said], heard


def test_go_to_reaches_a_thread_reply_field_directly(browser, serve):
    """Go-to hints editable fields, including a seated thread's Reply box, and taking
    that hint lands the caret in Reply so the user can type immediately."""
    patch = (
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
        "@@ -1,2 +1,2 @@\n-old\n+new\n same\n"
    )
    url = serve(
        leaf_page(
            "Diff reply",
            '<h1>Diff reply</h1><lf-diff id="patch"><pre>' + patch + "</pre></lf-diff>",
        )
    )
    panel_comment(
        serve.page_dir,
        "Check this line.",
        {"element": "patch", "datum": line_key("app.py", "new", "new")},
    )
    page = open_page(browser, url)
    reply = page.locator("#patch .lf-thread-reply leaf-text")
    expect(reply).to_be_visible()
    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()
    routes = heard_routes(page)
    code = routes.get("Field, Reply")
    assert code, routes
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.type(code)
    expect(page.locator("body")).not_to_have_attribute("data-lf-go-to-active", "")
    expect(reply).to_be_focused()
    page.keyboard.type("Looks good")
    expect(reply).to_have_js_property("value", "Looks good")


def test_go_to_hints_the_comment_field_and_panel_reply_field(browser, serve):
    """On `g`, the floating panel's comment field wears `C`, and a thread's reply field
    that `c` enters wears `c` through `comment.create`'s `target` (both in a focused
    margin card and in an open panel thread), so taking either unlocks the field and
    accepts typing immediately."""
    url = serve(PANEL_PAGE)
    root = panel_comment(serve.page_dir, "Why forty?", {"element": "how-cap"})
    page = open_page(browser, url)

    # On a focused margin card, `c` (the card's reply box, via `comment.create`'s
    # non-gating `target`) and `C` (the floating panel's page comment box) coexist on `g`.
    page.keyboard.press("t")
    card_reply = page.locator(".lf-margin-preview leaf-text")
    expect(card_reply).to_be_visible()
    page.keyboard.press("g")
    expect(
        page.locator(f'{CHIPS}[data-lf-go-to-kind="Field"][data-lf-hint-code="c"]')
    ).to_be_visible()
    expect(
        page.locator(f'{CHIPS}[data-lf-go-to-kind="Field"][data-lf-hint-code="C"]')
    ).to_be_visible()
    page.keyboard.press("c")
    expect(card_reply).to_be_focused()
    page.keyboard.type("Card note")
    expect(card_reply).to_have_js_property("value", "Card note")
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")

    # In an open panel thread, the panel row holds the thread's reply field rather than
    # the page comment field: it wears `c` (not `C`), and `g c` unlocks it and accepts
    # typing at once.
    open_panel_thread(page, root)
    panel_reply = page.locator(".lf-fp-reply-outlet leaf-text")
    expect(panel_reply).to_be_focused()
    page.keyboard.press("Escape")
    expect(panel_reply).not_to_be_focused()

    page.keyboard.press("g")
    expect(
        page.locator(f'{CHIPS}[data-lf-go-to-kind="Field"][data-lf-hint-code="c"]')
    ).to_be_visible()
    expect(page.locator(f'{CHIPS}[data-lf-hint-code="C"]')).to_have_count(0)
    page.keyboard.press("c")
    expect(page.locator("body")).not_to_have_attribute("data-lf-go-to-active", "")
    expect(panel_reply).to_be_focused()
    page.keyboard.type("Fits the cache")
    expect(panel_reply).to_have_js_property("value", "Card noteFits the cache")

    # Entering Draw mode still leaves `C` on the page comment field, and taking it
    # through Tab + Enter exits Draw mode and focuses it.
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    page.keyboard.press("w")
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    page.keyboard.press("g")
    comment_chip = page.locator(
        f'{CHIPS}[data-lf-go-to-kind="Field"][data-lf-hint-code="C"]'
    )
    expect(comment_chip).to_be_visible()
    for _ in range(page.locator(CHIPS).count()):
        page.keyboard.press("Tab")
        rendered(page)
        if comment_chip.evaluate("(el) => el.classList.contains('lf-current')"):
            break
    else:
        raise AssertionError("Comment on the page was not reached by Tab in Go to")
    page.keyboard.press("Enter")
    expect(page.locator("html")).not_to_have_attribute("data-lf-draw-mode", "")
    expect(page.locator('.lf-fp-field leaf-text[name="comment"]')).to_be_focused()


def test_a_segmented_choice_s_letter_leaves_its_words_clear(browser, serve):
    """`g` stands a letter by each choice of a radio group drawn as segments, whose own
    radio is hidden, and the user can still read the words they are choosing between."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Tone",
                '<h1 id="t">Tone</h1><fieldset id="tone" class="lf-radio-group">'
                "<legend>Button tone</legend>"
                + "".join(
                    f'<label><input type="radio" name="tone" value="{tone}">'
                    f"<span>{tone}</span></label>"
                    for tone in ("Quiet", "Soft", "Bold")
                )
                + "</fieldset>",
            )
        ),
    )
    page.keyboard.press("g")
    chips = page.locator(CHIPS)
    expect(chips.first).to_be_visible()
    rendered(page)
    letters = chips.evaluate_all(
        "nodes => nodes.map(n => n.getBoundingClientRect().toJSON())"
    )
    for words in page.locator("#tone label span").all():
        box = words.evaluate("node => node.getBoundingClientRect().toJSON()")
        near = [
            chip
            for chip in letters
            if chip["right"] > box["left"] - 40
            and chip["left"] < box["right"]
            and chip["bottom"] > box["top"] - 40
            and chip["top"] < box["bottom"]
        ]
        assert near, "the choice has no letter"
        assert not [
            chip
            for chip in near
            if min(chip["right"], box["right"]) - max(chip["left"], box["left"]) > 1
            and min(chip["bottom"], box["bottom"]) - max(chip["top"], box["top"]) > 1
        ], (box, near)


def test_go_to_hints_native_controls_and_questions_arrange_chooser(browser, serve):
    """Go-to reads native and ARIA controls from the canonical `DIRECT_PRESSES`
    selector beside `PRESSABLE` and respects `data-lf-focus-face` for transparent controls
    like Questions' Arrange `<select>`, without double-hinting `<label>` wrappers or
    admitting read-only text fields."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Native controls",
                """
<h1>Native controls</h1>
<lf-group id="pick-group" label="Pick a path">
  <lf-options id="pick">
    <lf-option id="opt-a" label="Alpha">Alpha</lf-option>
    <lf-option id="opt-b" label="Beta">Beta</lf-option>
  </lf-options>
</lf-group>
<div id="authored">
  <button id="plain-btn" type="button">Run check</button>
  <input id="submit-btn" type="submit" value="Save" />
  <label id="speed-wrap"><span>Speed
    <select id="speed-select">
      <option value="1">1×</option>
      <option value="2">2×</option>
    </select>
  </span></label>
  <label id="compact-wrap"><input id="compact-check" type="checkbox" /> Compact spacing</label>
  <label id="urgent-wrap"><input id="urgent-radio" type="radio" name="tone" value="urgent" /> Urgent</label>
  <span id="radius-label">Corner radius</span>
  <input id="radius-range" type="range" min="0" max="20" value="10" aria-labelledby="radius-label" />
  <span id="aria-switch" role="switch" aria-checked="false" tabindex="0">Notifications</span>
  <label id="ro-wrap">Read only <input id="ro-text" type="text" value="fixed" readonly /></label>
</div>
<script>
  window.__clicked = 0;
  document.getElementById("plain-btn").addEventListener("click", () => window.__clicked++);
  const sw = document.getElementById("aria-switch");
  sw.addEventListener("click", () => sw.setAttribute("aria-checked", "true"));
</script>
""",
            )
        ),
    )

    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()
    routes = heard_routes(page)
    assert "Control, Run check" in routes, routes
    assert "Control, Save" in routes, routes
    assert "Control, Speed" in routes, routes
    assert "Control, Compact spacing" in routes, routes
    assert "Control, Urgent" in routes, routes
    assert "Control, Corner radius" in routes, routes
    assert "Control, Notifications" in routes, routes
    assert not any("Read only" in label for label in routes), routes
    # Wrapping `<label>` elements must not produce a second hint beside their control.
    assert page.locator(f'{CHIPS}[data-lf-go-to-target="speed-wrap"]').count() == 0
    assert page.locator(f'{CHIPS}[data-lf-go-to-target="compact-wrap"]').count() == 0
    page.keyboard.press("Escape")

    # Button clicks via native press.
    go_to_address(page, "Control", "plain-btn")
    assert page.evaluate("() => window.__clicked") == 1

    # Checkbox toggles and radio selects.
    go_to_address(page, "Control", "compact-check")
    expect(page.locator("#compact-check")).to_be_checked()
    go_to_address(page, "Control", "urgent-radio")
    expect(page.locator("#urgent-radio")).to_be_checked()

    # Range focuses without mutating its value.
    go_to_address(page, "Control", "radius-range")
    expect(page.locator("#radius-range")).to_be_focused()
    expect(page.locator("#radius-range")).to_have_value("10")

    # Select focuses cleanly (and owns letters via typeahead until Escape leaves it).
    go_to_address(page, "Control", "speed-select")
    expect(page.locator("#speed-select")).to_be_focused()
    page.keyboard.press("Escape")
    if page.locator("#speed-select").evaluate("(el) => el === document.activeElement"):
        page.keyboard.press("Escape")
    expect(page.locator("#speed-select")).not_to_be_focused()

    # ARIA switch focuses and clicks.
    go_to_address(page, "Control", "aria-switch")
    expect(page.locator("#aria-switch")).to_have_attribute("aria-checked", "true")

    # Questions' Arrange `<select>` (opacity: 0 inside `data-lf-focus-face`
    # `.lf-fp-chooser`) gets a Go-to hint and focuses when taken.
    page.keyboard.press("g")
    page.keyboard.press("Shift+Q")
    arrange = page.locator(".lf-fp-chooser select")
    expect(arrange).to_be_attached()
    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()
    questions_routes = heard_routes(page)
    arrange_code = questions_routes.get("Control, Group questions")
    assert arrange_code, questions_routes
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.type(arrange_code)
    expect(arrange).to_be_focused()


def test_generated_hints_are_browsable_without_entering_the_paint_layer(browser, serve):
    """The map paints, Tab speaks it, and Enter activates the hint heard. The session's
    letters, walk and rereading are `tests/runtime/hint-session.test.mjs`'s."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Browsable hints",
                """
<h1 id="top">Browsable hints</h1>
<p><a id="first" href="#top">First destination</a></p>
<p><a id="second" href="#arrival">Second destination</a></p>
<h2 id="arrival">Arrival</h2>
""",
            )
        ),
    )
    page.keyboard.press("g")
    # The two links, the floating panel's comment field (`C`), and its Leaf icon (`o`).
    expect(page.locator(CHIPS)).to_have_count(4)
    for chip in page.locator(CHIPS).all():
        expect(chip).to_be_visible()
    expect(page.locator(".lf-go-to-hints")).to_have_attribute("aria-hidden", "true")
    expect(page.locator(".lf-live")).to_contain_text("4 visible targets")

    page.keyboard.press("Tab")
    first_code = address_code(page, "Link", "first")
    # Every hint stands on screen, the heard one marked, so the walk says no position.
    expect_walk_position(page, None)
    expect(page.locator(".lf-live")).to_have_text(
        f"Hint {first_code}: Link, First destination. Enter go to target"
    )
    expect(page.locator(f'{CHIPS}[data-lf-go-to-target="first"]')).to_have_class(
        re.compile(r"\blf-current\b")
    )

    page.keyboard.press("Tab")
    page.keyboard.press("Enter")
    page.wait_for_url(re.compile(r"#arrival$"))
    expect(page.locator("#arrival")).to_be_focused()
    expect(page.locator("#arrival")).to_be_in_viewport()
    page.evaluate(
        "() => document.scrollingElement.scrollTo({top: 0, behavior: 'instant'})"
    )
    expect(page.locator(CHIPS)).to_have_count(0)


def test_a_revision_under_an_armed_go_to_keeps_its_letters_and_walk(browser, serve):
    """A revision moves the page under an armed Go-to map with no scroll. Each chip rides
    its target, and every letter the user has read and the target the walk stands on
    stay, so the letter they just read takes what they read it on (readings/key-badges/hints.js)."""
    links = "".join(
        f'<p><a id="l{n}" href="#top">Destination {n}</a></p>' for n in range(1, 6)
    )
    heading = '<h1 id="top">Kept letters</h1>'
    source = leaf_page("Kept letters", heading + links)
    page = open_page(browser, live_url(serve(source)))
    page.keyboard.press("g")
    expect(page.locator(ROUTE_CHIPS)).to_have_count(5)
    codes = {n: address_code(page, "Link", f"l{n}") for n in range(1, 6)}
    for _ in range(3):
        page.keyboard.press("Tab")
    expect(page.locator(f'{CHIPS}[data-lf-go-to-target="l3"]')).to_have_class(
        re.compile(r"\blf-current\b")
    )

    added = '<p>New words with <a id="new" href="#top">a new link</a>.</p>'
    (serve.page_dir / "index.html").write_text(source.replace(heading, heading + added))
    told(page)
    expect(page.locator("#new")).to_be_visible()
    rendered(page)
    assert {n: address_code(page, "Link", f"l{n}") for n in range(1, 6)} == codes
    expect(page.locator(f'{CHIPS}[data-lf-go-to-target="l3"]')).to_have_class(
        re.compile(r"\blf-current\b")
    )
    page.keyboard.press("Tab")
    expect(page.locator(f'{CHIPS}[data-lf-go-to-target="l4"]')).to_have_class(
        re.compile(r"\blf-current\b")
    )
    expect(page.locator(".lf-live")).to_contain_text("Destination 4")


def test_taking_a_hint_leaves_a_pressed_chip_afterimage_without_delay(browser, serve):
    """Completing a Go-to hint, a named destination wearing a chip, or a Select mode
    hint runs the action at once while leaving a brief pressed-state afterimage where
    the chip stood; reduced motion skips the afterimage."""
    links = "".join(
        f'<p id="p{n}"><a id="l{n}" href="#p{n}">Destination {n}</a></p>'
        for n in range(1, 22)
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Hint confirm",
                f'<h1>Hint confirm</h1>{links}<div style="height: 1600px"></div>',
            )
        ),
    )

    # Observe `.lf-hint-confirm` synchronously as it mounts so the test never races the
    # brief fade on a slow runner.
    def watch_confirm(layer_selector):
        page.evaluate(
            """(sel) => {
              const layer = document.querySelector(sel);
              window.__lfConfirms = [];
              window.__lfConfirmObs?.disconnect();
              window.__lfConfirmObs = new MutationObserver((records) => {
                for (const record of records) {
                  for (const node of record.addedNodes) {
                    if (!(node instanceof HTMLElement) || !node.classList.contains('lf-hint-confirm'))
                      continue;
                    const rect = node.getBoundingClientRect();
                    const caps = [...node.querySelectorAll('kbd')].map((cap) => ({
                      text: cap.textContent,
                      state: cap.getAttribute('data-lf-sequence-step-state'),
                      bg: getComputedStyle(cap).backgroundColor,
                    }));
                    const anim = node.getAnimations()[0];
                    window.__lfConfirms.push({
                      code: node.dataset.lfHintConfirm,
                      cx: (rect.left + rect.right) / 2,
                      cy: (rect.top + rect.bottom) / 2,
                      bottom: rect.bottom,
                      caps,
                      duration: anim?.effect?.getTiming?.().duration ?? null,
                    });
                  }
                }
              });
              window.__lfConfirmObs.observe(layer, { childList: true });
            }""",
            layer_selector,
        )

    # Multi-letter Go-to hint: both keycaps confirm in pressed `--lf-ok` at the chip's
    # exact viewport seat, then clean up after fading.
    watch_confirm(".lf-go-to-hints")
    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()
    multi = page.locator(f"{CHIPS}:visible").evaluate_all(
        """(chips) => {
          const two = chips.find((chip) => chip.dataset.lfHintCode.length === 2);
          if (!two) return null;
          const rect = two.getBoundingClientRect();
          return {
            code: two.dataset.lfHintCode,
            cx: (rect.left + rect.right) / 2,
            cy: (rect.top + rect.bottom) / 2,
          };
        }"""
    )
    assert multi, "expected a two-letter Go-to code"
    ok_bg = page.evaluate(
        """() => {
          const probe = document.createElement('span');
          probe.style.backgroundColor = 'var(--lf-ok)';
          document.body.append(probe);
          const bg = getComputedStyle(probe).backgroundColor;
          probe.remove();
          return bg;
        }"""
    )
    page.keyboard.type(multi["code"])
    expect(page.locator("body")).not_to_have_attribute("data-lf-go-to-active", "")
    confirms = page.evaluate("() => window.__lfConfirms")
    assert len(confirms) == 1, confirms
    assert confirms[0]["code"] == multi["code"]
    assert abs(confirms[0]["cx"] - multi["cx"]) <= 1
    assert abs(confirms[0]["cy"] - multi["cy"]) <= 1
    assert confirms[0]["duration"] == 160
    assert [(c["text"], c["state"], c["bg"]) for c in confirms[0]["caps"]] == [
        (ch, "pressed", ok_bg) for ch in multi["code"]
    ]
    expect(page.locator(".lf-go-to-hints .lf-hint-confirm")).to_have_count(0)

    # A page-edge jump wearing its own chip (`G`) confirms through `hints.confirm`.
    watch_confirm(".lf-go-to-hints")
    page.keyboard.press("g")
    edge_chip = page.locator(
        f'{CHIPS}[data-lf-go-to-kind="Page edge"][data-lf-hint-code="G"]'
    )
    expect(edge_chip).to_be_visible()
    page.keyboard.press("Shift+G")
    expect(page.locator("body")).not_to_have_attribute("data-lf-go-to-active", "")
    edge_confirms = page.evaluate("() => window.__lfConfirms")
    assert len(edge_confirms) == 1 and edge_confirms[0]["code"] == "G"
    expect(page.locator(".lf-go-to-hints .lf-hint-confirm")).to_have_count(0)

    # The floating panel's comment field wears `C` on `g`, and `g C` confirms that chip
    # right at its seat in the box while focusing the field.
    watch_confirm(".lf-go-to-hints")
    page.keyboard.press("g")
    comment_chip = page.locator(
        f'{CHIPS}[data-lf-go-to-kind="Field"][data-lf-hint-code="C"]'
    )
    expect(comment_chip).to_be_visible()
    comment_seat = comment_chip.evaluate(
        """(chip) => {
          const rect = chip.getBoundingClientRect();
          return { cx: (rect.left + rect.right) / 2, cy: (rect.top + rect.bottom) / 2 };
        }"""
    )
    page.keyboard.press("Shift+C")
    expect(page.locator("body")).not_to_have_attribute("data-lf-go-to-active", "")
    expect(page.locator('.lf-fp-field leaf-text[name="comment"]')).to_be_focused()
    comment_confirms = page.evaluate("() => window.__lfConfirms")
    assert len(comment_confirms) == 1 and comment_confirms[0]["code"] == "C"
    assert abs(comment_confirms[0]["cx"] - comment_seat["cx"]) <= 1
    assert abs(comment_confirms[0]["cy"] - comment_seat["cy"]) <= 1
    assert [(c["text"], c["state"], c["bg"]) for c in comment_confirms[0]["caps"]] == [
        ("C", "pressed", ok_bg)
    ]
    expect(page.locator(".lf-go-to-hints .lf-hint-confirm")).to_have_count(0)
    page.keyboard.press("Escape")

    # Commands with no visible chip on screen (`g p`, or `g C` while the panel is folded)
    # leave no confirmation highlight; a miss still surfaces in the panel field until
    # recovery.
    watch_confirm(".lf-go-to-hints")
    page.keyboard.press("g")
    expect(page.locator(".lf-fp-mode")).to_have_text("Go to")
    page.keyboard.press("p")
    expect(page.locator("body")).not_to_have_attribute("data-lf-go-to-active", "")
    assert page.evaluate("() => window.__lfConfirms") == []

    page.keyboard.press(".")
    expect(page.locator(".lf-floating-panel")).to_have_attribute("data-lf-rest", "mark")
    watch_confirm(".lf-go-to-hints")
    page.keyboard.press("g")
    expect(page.locator(f'{CHIPS}[data-lf-hint-code="C"]')).to_have_count(0)
    page.keyboard.press("Shift+C")
    expect(page.locator('.lf-fp-field leaf-text[name="comment"]')).to_be_focused()
    assert page.evaluate("() => window.__lfConfirms") == []
    page.keyboard.press("Escape")

    # A Go-to miss bounces out and renders standard keycaps in the comment field (and in
    # the folded peek), retiring on the next `g`.
    page.keyboard.press("g")
    page.keyboard.press("h")
    expect(page.locator(".lf-fp-mode")).to_have_text("Go to · hyperlinks")
    page.keyboard.press("x")
    expect(page.locator("body")).not_to_have_attribute("data-lf-go-to-active", "")
    expect(page.locator(".lf-fp-field leaf-text")).to_have_attribute(
        "placeholder", re.compile(r"No g h x shortcut here")
    )
    expect(
        page.locator(
            ".lf-fp-field .lf-compose-placeholder-words .lf-binding-sequence kbd"
        )
    ).to_have_text(["g", "h", "x"])
    page.keyboard.press("g")
    expect(page.locator(".lf-fp-field leaf-text")).not_to_have_attribute(
        "placeholder", re.compile(r"No g h x shortcut here")
    )
    page.keyboard.press("Escape")

    page.keyboard.press(".")
    expect(page.locator(".lf-floating-panel")).to_have_attribute("data-lf-rest", "mark")
    page.keyboard.press("g")
    page.keyboard.press("Shift+Z")
    expect(page.locator("body")).not_to_have_attribute("data-lf-go-to-active", "")
    expect(page.locator(".lf-fp-peek")).to_have_attribute("data-lf-shown", "")
    expect(page.locator(".lf-fp-peek .lf-binding-sequence kbd")).to_have_text(
        ["g", "Z"]
    )
    page.keyboard.press(".")
    expect(page.locator(".lf-floating-panel")).not_to_have_attribute(
        "data-lf-rest", "mark"
    )

    # Select mode shares `createHintSession`, so taking a target confirms its chip too.
    page.evaluate(
        "() => document.scrollingElement.scrollTo({top: 0, behavior: 'instant'})"
    )
    scroll_settled(page)
    watch_confirm(".lf-select-mode-hints")
    page.keyboard.press("s")
    expect(page.locator(".lf-select-mode-hint").first).to_be_visible()
    first_pick = page.locator(".lf-select-mode-hint:visible").first.get_attribute(
        "data-lf-hint-code"
    )
    assert first_pick
    page.keyboard.type(first_pick)
    pick_confirms = page.evaluate("() => window.__lfConfirms")
    assert len(pick_confirms) == 1 and pick_confirms[0]["code"] == first_pick
    expect(page.locator(".lf-select-mode-hints .lf-hint-confirm")).to_have_count(0)
    page.keyboard.press("Escape")

    # Reduced motion skips the afterimage entirely.
    page.emulate_media(reduced_motion="reduce")
    watch_confirm(".lf-go-to-hints")
    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()
    code = address_code(page, "Link", "l1")
    page.keyboard.type(code)
    expect(page.locator("body")).not_to_have_attribute("data-lf-go-to-active", "")
    assert page.evaluate("() => window.__lfConfirms") == []
