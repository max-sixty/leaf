"""Focus rings and element contours: one ring for every control, under reduced motion
and forced colors, and the ring and focus-stop readings that check them."""

import io
import re
from html import escape

import pytest
from interact_support import append_carried_log_record, element_declaration
from journeys.test_render_controls import seen_stop
from PIL import Image
from playwright.sync_api import expect
from render_cases_layout import MARK, mark_edges, token_colour
from render_harness import (
    LONG_PAGE,
    REPLAYED_PAGE,
    any_suggestion_control,
    leaf_page,
    open_page,
    open_threads,
    page_comment,
    panel_settled,
    resized,
    rgb_pixel,
    scroll_settled,
)

from browser.margin import LONG_THREAD_PAGE, LONG_THREAD_ROOT
from browser.threads import open_panel_thread
from leaf.records import page_data as page_data_model
from leaf.source.render_probes import rendered
from leaf_dev.example_data import named_source
from leaf_dev.in_page import control_name, focus_rings
from leaf_dev.rings import (
    current_location_ring,
    ring_faults,
    ring_rule,
    rings_drawn,
)

pytestmark = pytest.mark.shifts_unsurveyed


def test_the_ring_rule_reading_uses_browser_serialization(browser):
    """Formatting cannot hide a matched ring rule or credit an unmatched selector."""
    page = browser.new_page()
    page.set_content("""
      <style>
        @scope (.surface) {
          .absent, .carrier:has(
            > :is(button,input)
          )[data-note="x,  y"] { outline: var(--lf-focus-ring); }
        }
      </style>
      <div class="surface"><div class="carrier" data-note="x,  y">
        <button>Read</button>
      </div></div>
    """)
    assert ring_rule(page.locator(".carrier")) == (
        '@scope (.surface) { .carrier:has(> :is(button, input))[data-note="x,  y"]'
    )


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_diff_focus_distinguishes_pointer_and_keyboard_and_survives_shaded_rows(
    request, serve, engine
):
    """A diff click can draw a ring below its positioned addition rows.

    Real Tab arrival must paint all four viewport edges before and after sideways
    scrolling; pointer arrival must preserve focus without painting a keyboard cue.
    """
    patch = (
        "diff --git a/example.py b/example.py\n--- a/example.py\n+++ b/example.py\n"
        "@@ -1,3 +1,3 @@\n context\n-"
        + "old_value " * 100
        + "\n+"
        + "new_value " * 100
        + "\n context\n"
    )
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "Read a diff",
                '<h1>Read a diff</h1><lf-diff id="patch"><pre>'
                + escape(patch)
                + "</pre></lf-diff>",
            ),
            packages=("diff",),
        ),
    )
    code = page.locator("#patch code[data-code]")
    # Give the generated scrollport an address for the shared pixel-edge reader.
    code.evaluate("node => node.id = 'diff-viewport'")
    code.click(position={"x": 150, "y": 25})
    expect(code).to_be_focused()
    rendered(page)
    assert not rings_drawn(page)
    # A command can enter a reading row before Tab establishes native keyboard
    # visibility. The first arrival also lends the row its temporary focus stop.
    row = page.locator("#patch .lf-diff-line > [data-line]").first
    expect(row).not_to_have_attribute("tabindex")
    page.keyboard.press("]")
    expect(row).to_be_focused()
    rendered(page)
    assert row.evaluate("node => getComputedStyle(node).outlineStyle") == "solid"
    page.keyboard.press("c")
    expect(page.locator("leaf-text:focus")).to_be_focused()
    page.keyboard.press("Escape")
    expect(row).to_be_focused()
    rendered(page)
    assert row.evaluate("node => getComputedStyle(node).outlineStyle") == "solid"
    code.click(position={"x": 150, "y": 25})
    expect(code).to_be_focused()
    page.keyboard.press("Tab")
    page.keyboard.press("Shift+Tab")
    expect(code).to_be_focused()
    rendered(page)
    ring_ink = tuple(int(n) for n in re.findall(r"\d+", token_colour(page, "--lf-ok")))
    for scrolled in (False, True):
        if scrolled:
            page.keyboard.press("ArrowRight")
            page.wait_for_function(
                "document.getElementById('diff-viewport').scrollLeft > 0"
            )
        edges = mark_edges(page, "diff-viewport", ring_ink)
        assert all(min(widths) >= 1 for widths in edges.values()), edges
    # Entering a hunk transfers the ring from the whole viewport to its first row.
    # The parent still contains visible focus, so its frame must also respond to
    # the code losing focus. Side samples below that row must lose their blue edge.
    page.keyboard.press("]")
    expect(row).to_be_focused()
    rendered(page)
    assert row.evaluate("node => getComputedStyle(node).outlineStyle") == "solid"
    edges = mark_edges(page, "diff-viewport", ring_ink)
    assert min(edges["left"]) == min(edges["right"]) == 0, edges


@pytest.mark.parametrize("reading", ["markdown", "boxed-tab", "page-tab"])
def test_a_scrolled_tab_keeps_its_focus_ring_at_the_viewport(browser, serve, reading):
    """Code cannot cover the ring or carry it away with the scrolling content."""
    code = "".join(f"const result_{i} = await compute({i});\n" for i in range(100))
    if reading == "markdown":
        content = (
            '<lf-text-document id="document" source="draft" preview="markdown" '
            'label="Draft"></lf-text-document>'
        )
        ident = "document--preview"
    else:
        content = (
            '<lf-tabs id="readings"><lf-tab id="log" label="Log" data-bound="start">'
            f"<pre>{code}</pre></lf-tab>"
            '<lf-tab id="notes" label="Notes"><p>Notes.</p></lf-tab></lf-tabs>'
        )
        if reading == "page-tab":
            content = content.replace(
                '<lf-tabs id="readings">', '<lf-tabs id="readings" flow="page">'
            )
        if reading == "boxed-tab":
            content = f"<section>{content}</section>"
        ident = "log"
    url = serve(leaf_page("Read the code", "<h1>Read the code</h1>" + content))
    if reading == "markdown":
        page_data_model.cmd_data_set(serve.page_dir, "draft", f"```js\n{code}```\n")
    page = open_page(browser, url)
    page.get_by_role("tab").first.click()
    page.keyboard.press("Tab")
    panel = page.locator(f"#{ident}")
    expect(panel).to_be_focused()
    # Scrolled by a wheel rather than a key: Chromium drops a key's smooth scroll when
    # the frame that starts it runs longer than the scroll's animation, as a loaded
    # machine's can, and the compositor times a wheel's scroll itself.
    box = panel.bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.wheel(0, box["height"])
    page.wait_for_function(
        "id => document.getElementById(id).scrollTop > 100", arg=ident
    )
    scroll_settled(page, f"#{ident}")
    ring_ink = tuple(int(n) for n in re.findall(r"\d+", token_colour(page, "--lf-ok")))
    # A page's tabs hang their panel's ring from the strip's rule and stand it a region's
    # room out on its other three sides (tabs.css), clear of the text's first letter; a
    # boxed set's panel is padded inside its frame, and its ring stays inside.
    room = page.evaluate(
        """() => ['--lf-focus-region-gap', '--lf-focus-ring-w'].reduce((sum, name) =>
          sum + parseFloat(getComputedStyle(document.documentElement)
            .getPropertyValue(name)), 0)"""
    )
    outset = (
        dict.fromkeys(("left", "right", "bottom"), room)
        if reading == "page-tab"
        else {}
    )
    edges = mark_edges(page, ident, ring_ink, outset)
    assert all(min(widths) >= 1 for widths in edges.values()), edges


def test_a_ring_frame_rings_its_scroller_and_copy_beside_it_rings_itself(
    browser, serve
):
    """A text document's listing wears its scroller's ring, which the lines would paint
    over. Copy stands in the same frame and takes the next Tab, so its ring stands on
    Copy: one round the listing would say the keyboard is still on the code."""
    lines = "\n".join(f"line {n}" for n in range(60))
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Read a capture",
                '<h1>Read a capture</h1><p><a id="before" href="#doc">Capture</a></p>'
                f'<lf-text-document id="doc" label="capture.log"><pre>{lines}</pre></lf-text-document>',
            )
        ),
    )
    page.locator("#before").focus()
    page.keyboard.press("Tab")
    expect(page.locator("#doc .lf-text-document-listing > pre")).to_be_focused()
    framed = rings_drawn(page)
    assert [
        ring["pseudo"] == "after" and '[data-lf-focus-face="over"]' in ring["rule"]
        for ring in framed
    ] == [True], framed
    assert not ring_faults(framed, "on the listing")

    page.keyboard.press("Tab")
    expect(page.get_by_role("button", name="Copy code")).to_be_focused()
    own = rings_drawn(page)
    assert [ring["pseudo"] is None for ring in own] == [True], own
    assert not ring_faults(own, "on Copy")


def test_a_side_lists_open_panel_rings_its_whole_cell(browser, serve):
    """A list taller than the open panel leaves the panel its whole cell, so the ring
    the set draws round the panel meets the frame on every side, where it stopped under
    the panel's last line. The closed panels in that cell stay flat, so the open
    panel's words still take the pointer."""
    tabs = "".join(
        f'<lf-tab id="item-{i}" label="Item {i}"><p id="words-{i}">Item {i}.</p></lf-tab>'
        for i in range(6)
    )
    url = serve(
        leaf_page(
            "Queue", f'<h1>Queue</h1><lf-tabs id="queue" list="side">{tabs}</lf-tabs>'
        )
    )
    page = open_page(browser, url)
    page.get_by_role("tab").first.click()
    page.keyboard.press("Tab")
    expect(page.locator("#item-0")).to_be_focused()
    rendered(page)
    reach = page.evaluate(
        """() => {
          const strip = document.querySelector('#queue > .lf-tabstrip');
          const words = document.getElementById('words-0').getBoundingClientRect();
          return {
            panel: document.getElementById('item-0').getBoundingClientRect().bottom,
            list: strip.getBoundingClientRect().bottom,
            hit: document.elementFromPoint(words.left + 2, words.top + 2)?.id,
          };
        }"""
    )
    assert reach["hit"] == "words-0", reach
    assert reach["panel"] == pytest.approx(reach["list"], abs=1), reach
    ring_ink = tuple(int(n) for n in re.findall(r"\d+", token_colour(page, "--lf-ok")))
    edges = mark_edges(page, "item-0", ring_ink)
    assert all(min(widths) >= 1 for widths in edges.values()), edges


def test_a_page_view_wears_a_tab_panels_ring_on_its_own_edge(browser, serve):
    """A page view in a side-list `<lf-tabs>` is ringed on its own panel border box,
    inset from the rule between the list and the view, and a cover over the run is
    reported."""
    para = "<p>" + "Words that fill the view's measure. " * 30 + "</p>"
    url = serve(
        leaf_page(
            "Views",
            '<header><h1>Views</h1></header><lf-tabs id="views" list="side">'
            f'<lf-tab id="first" label="First"><div class="layout-column">{para}'
            "</div></lf-tab>"
            '<lf-tab id="second" label="Second"><div class="layout-column">'
            "<p>Second.</p></div></lf-tab></lf-tabs>",
            layout=None,
        )
    )
    page = open_page(browser, url)
    page.get_by_role("tab", name="First").click()
    page.keyboard.press("Tab")
    expect(page.locator("#first")).to_be_focused()
    rendered(page)
    drawn = rings_drawn(page)
    ring = next((seen for seen in drawn if seen["sample"] and seen["here"]), None)
    assert ring, drawn
    assert ring["cuts"] == ring["covers"] == [], ring

    box = page.locator("#first").bounding_box()
    clip = {"x": round(box["x"]), "y": round(box["y"] + 40), "width": 4, "height": 1}
    shot = Image.open(io.BytesIO(page.screenshot(clip=clip))).convert("RGB")
    ring_ink = tuple(int(n) for n in re.findall(r"\d+", token_colour(page, "--lf-ok")))
    assert rgb_pixel(shot, (0, 0)) == ring_ink, [
        rgb_pixel(shot, (x, 0)) for x in range(4)
    ]

    page.evaluate(
        """(x) => {
      const band = document.body.appendChild(document.createElement('div'));
      band.style.cssText = `position: absolute; z-index: 99999; background: red;
        left: ${x}px; top: 0; width: 2px; height: 100vh;`;
    }""",
        box["x"],
    )
    covered = next(seen for seen in rings_drawn(page) if seen["who"] == ring["who"])
    assert any("left edge is under" in cover for cover in covered["covers"]), covered


def _button_pairs(serve):
    """A page holding two symbols, two worded buttons and a two-mode toggle."""
    return serve(
        leaf_page(
            "Button pairs",
            '<h1 id="pairs-heading">Button pairs</h1>\n<lf-button-pairs id="pairs"></lf-button-pairs>',
        ),
        layer_registry={
            "lf-button-pairs": element_declaration("lf-button-pairs", upgrade=True)
        },
        layer_widgets={
            "lf-button-pairs.js": """
import { Component, Effect, Html, Mount, Schema } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps, drawRoot } from '/runtime/effect-widget.js';
import { offerAction } from '/runtime/lib/controls.js';

const MountPairs = Mount.make(
  'test/ButtonPairsMount',
  { args: {} },
  (node) =>
    Effect.sync(() => {
      for (const [id, role, icon] of [
        ['quiet-back', 'symbol', 'previous'],
        ['quiet-next', 'symbol', 'next'],
        ['plain-back', 'word'],
        ['plain-next', 'word'],
        ['mode-on', 'word'],
        ['mode-off', 'word'],
      ]) {
        const button = offerAction(role, '', id, { action: icon });
        button.id = id;
        if (id.startsWith('mode-')) button.setAttribute('aria-pressed', String(id === 'mode-on'));
        node.append(button);
      }
      return Component.noop;
    }),
);

const ButtonPairs = Html.component({
  name: 'ButtonPairs',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => drawRoot(h, (root) => root.children(h.div.style({ display: 'contents' }).onMount(MountPairs({})))),
});

export default defineWidget('lf-button-pairs', ButtonPairs);
"""
        },
    )


FACE = "el => { const s = getComputedStyle(el); return [s.backgroundColor, s.outlineStyle]; }"


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_quiet_action_keeps_its_face_and_a_toggle_shows_its_mode(
    request, serve, subtests, engine
):
    """What quiet words and symbols wear under a press and at rest, on one page."""
    page = open_page(request.getfixturevalue(engine), _button_pairs(serve))

    with subtests.test("a pressed quiet action looks like its neighbour"):
        # A press leaves focus on a quiet action, as on any button, and leaves its face
        # alone: once the pointer goes, it matches the action beside it until a key
        # moves focus there, which wears the band.
        back, forward = page.locator("#quiet-back"), page.locator("#quiet-next")
        forward.click()
        page.mouse.move(0, 0)
        expect(forward).to_be_focused()
        rendered(page)
        assert forward.evaluate(FACE) == back.evaluate(FACE)
        page.keyboard.press("Shift+Tab")
        expect(back).to_be_focused()
        rendered(page)
        assert back.evaluate(FACE) != forward.evaluate(FACE)

    with subtests.test("a quiet toggle still shows its chosen mode"):
        # Words are quiet, with no frame at rest, so a mode toggle's chosen mode draws
        # its own selected face: a frame and ground the unchosen word beside it lacks.
        page.mouse.move(0, 0)
        rendered(page)
        face = "el => [getComputedStyle(el).borderTopColor, getComputedStyle(el).backgroundColor]"
        chosen = page.locator("#mode-on").evaluate(face)
        other = page.locator("#mode-off").evaluate(face)
        assert other == page.locator("#plain-back").evaluate(face)
        assert chosen[0] != other[0] and chosen[1] != other[1], (chosen, other)


def test_a_tapped_button_looks_like_its_neighbour(browser, serve):
    """A finger leaves the button it tapped matching :hover, so a tapped button of
    either face keeps the face of the untapped one beside it."""
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(browser, _button_pairs(serve), context=context)
    for tapped, beside in (("quiet-next", "quiet-back"), ("plain-next", "plain-back")):
        page.locator(f"#{tapped}").tap()
        rendered(page)
        assert page.locator(f"#{tapped}").evaluate(FACE) == page.locator(
            f"#{beside}"
        ).evaluate(FACE), tapped


def test_choice_rings_fit_clipped_edges_and_follow_native_visibility(browser, serve):
    """A whole-label cue survives clipping without turning every click into a cue."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Choices",
                """
<h1>Choices</h1>
<div style="overflow:clip;display:flex;gap:16px">
<label><input id="check" type="checkbox">Outline changes</label>
<label><input id="radio" type="radio" name="view">Full frame</label>
</div>
<p><button>Next</button></p>
""",
            )
        ),
    )
    for ident in ("check", "radio"):
        page.get_by_role("button", name="Next", exact=True).click()
        control = page.locator(f"#{ident}")
        label = control.locator("..")
        control.click()
        expect(control).to_be_focused()
        rendered(page)
        assert label.evaluate("n => getComputedStyle(n).outlineStyle") == "none"
        # A key changes visibility even when focus stays on the same control, where the
        # browser's own `:focus-visible` does, as Chromium's does and Firefox's doesn't.
        page.keyboard.press("Space")
        rendered(page)
        shown = control.evaluate("n => n.matches(':focus-visible')")
        assert label.evaluate("n => getComputedStyle(n).outlineStyle") == (
            "solid" if shown else "none"
        )
        assert not ring_faults(rings_drawn(page), "choice inside a clipped toolbar")
        if shown:
            # The ring drawn stands inside the label, clear of the clip around it.
            geometry = label.evaluate("""n => {
              const r=n.getBoundingClientRect(), c=n.querySelector('input').getBoundingClientRect();
              const s=getComputedStyle(n);
              return {offset:parseFloat(s.outlineOffset), width:parseFloat(s.outlineWidth),
                      room:c.left-r.left};
            }""")
            assert geometry["offset"] + geometry["width"] <= 0, geometry
            assert geometry["room"] > geometry["width"], geometry
        page.keyboard.press("Tab")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_choice_rings_for_its_radios_keyboard_focus_and_not_for_a_click(
    request, serve, engine
):
    """A page's radio and its words form one choice: Tab onto the radio rings the whole
    choice, and a click on it, which focuses it too, rings nothing. Read off the screen,
    so the test holds whichever box draws the ring."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "Choices",
                """
<h1>Choices</h1>
<p><button id="before">Before</button></p>
<label id="first"><input type="radio" name="view">Outline changes</label>
<label id="second"><input type="radio" name="view">Full frame</label>
""",
            )
        ),
    )
    ink = tuple(int(n) for n in re.findall(r"\d+", token_colour(page, "--lf-ok")))
    radio = page.locator("#second input")
    radio.click()
    expect(radio).to_be_focused()
    rendered(page)
    edges = mark_edges(page, "second", ink)
    assert all(max(widths) == 0 for widths in edges.values()), edges
    # Tab into the group lands on its checked radio.
    page.locator("#before").focus()
    page.keyboard.press("Tab")
    expect(radio).to_be_focused()
    rendered(page)
    edges = mark_edges(page, "second", ink)
    assert all(min(widths) >= 1 for widths in edges.values()), edges


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_face_keeps_its_keyboard_ring_under_a_gesture_s_mark(request, serve, engine):
    """A choice whose radio holds keyboard focus wears its closed 2px Tier 1 ring while the
    Alt aim stands on it: Tier 1 focus clears the 1.5px Tier 2 aim brackets."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "Choices",
                """
<h1>Choices</h1>
<p><button id="before">Before</button></p>
<label id="first"><input type="radio" name="view">Outline changes</label>
""",
            )
        ),
    )
    ink = tuple(int(n) for n in re.findall(r"\d+", token_colour(page, "--lf-ok")))
    page.locator("#before").focus()
    page.keyboard.press("Tab")
    expect(page.locator("#first input")).to_be_focused()
    box = page.locator("#first").bounding_box()
    page.mouse.move(box["x"] + box["width"] - 4, box["y"] + box["height"] / 2)
    page.keyboard.down("Alt")
    expect(page.locator("#first")).to_have_attribute("data-lf-aimed", "")
    rendered(page)
    edges = mark_edges(page, "first", ink)
    page.keyboard.up("Alt")
    assert all(min(widths) >= 1 for widths in edges.values()), edges


def test_a_key_after_a_press_shows_the_press_s_focus_at_once(chromium_browser, serve):
    """Clicking an option inside a decision keeps focus visually quiet while recording
    the decision (`data-lf-question`). The first key after it, Shift alone, makes
    Chromium show the delegated row's focus ring with no move of focus. Firefox doesn't
    start matching `:focus-visible` for a modifier key alone, so the test runs in Chromium."""
    page = open_page(
        chromium_browser,
        serve(
            leaf_page(
                "Decision",
                """
<h1>Decision</h1>
<lf-group id="decision" label="Which way">
  <lf-options id="ways" multiple>
    <lf-option id="left">Left</lf-option>
    <lf-option id="right">Right</lf-option>
  </lf-options>
</lf-group>
""",
            )
        ),
    )
    page.locator("#left .lf-pick").click()
    expect(page.locator("#decision")).to_have_attribute("data-lf-question", "1")
    rendered(page)
    assert (
        page.locator("#decision").evaluate("el => getComputedStyle(el).outlineStyle")
        == "none"
    )
    assert (
        page.locator("#left").evaluate("el => getComputedStyle(el).outlineStyle")
        == "none"
    )
    page.keyboard.press("Shift")
    rendered(page)
    assert (
        page.locator("#left").evaluate("el => getComputedStyle(el).outlineStyle")
        == "solid"
    )
    assert (
        page.locator("#decision").evaluate("el => getComputedStyle(el).outlineStyle")
        == "none"
    )


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_the_anchored_comment_box_rings_when_tabbed_into(request, serve, engine):
    """Tab onto a card's reply field rings the field's box, whose words the caret is
    in. Read off the screen, so the test holds whichever box draws the ring."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT]),
    )
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 900)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    reply = page.locator(".lf-margin-preview .lf-thread-reply leaf-text")
    reply.focus()
    page.keyboard.press("Shift+Tab")
    expect(reply).not_to_be_focused()
    page.keyboard.press("Tab")
    expect(reply).to_be_focused()
    rendered(page)
    field = page.locator(".lf-margin-preview .lf-thread-reply .lf-compose-field")
    field.evaluate("node => node.id = 'reply-field'")
    ink = tuple(int(n) for n in re.findall(r"\d+", token_colour(page, "--lf-ok")))
    edges = mark_edges(page, "reply-field", ink)
    assert all(min(widths) >= 1 for widths in edges.values()), edges


def test_forced_colors_restore_a_real_outline_to_shadow_focused_fields(browser, serve):
    """High-contrast mode keeps a real outline on the focused comment frame, the box
    the field names as its face (dom/focus-box.js, `ringBox`), which draws it on
    its `::after` over what the frame holds (surfaces.css)."""
    context = browser.new_context(
        viewport={"width": 420, "height": 800}, forced_colors="active"
    )
    page = open_page(browser, serve(LONG_PAGE), context=context)
    box = page_comment(page)
    focus = box.evaluate(
        """async el => {
          const s = getComputedStyle(
            (await window.__lfCheckApi()).ringBox(el), '::after');
          return {style: s.outlineStyle, width: s.outlineWidth};
        }"""
    )
    assert focus["style"] != "none" and focus["width"] != "0px", focus


def test_a_marked_element_draws_nothing_under_the_pointer(browser, serve):
    """An element's comment draws no contour at rest, nor while the pointer rests inside
    the element, which is where a reader's mouse sits, and the pointer shows no hand
    there, since a press there leaves the thread alone (annotations/comment-marks.js,
    header)."""
    context = browser.new_context(
        viewport={"width": 1801, "height": 900},
        color_scheme="light",
        device_scale_factor=2,
    )
    url = serve(REPLAYED_PAGE)
    for ident in ("approach", "col-doing"):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": "Say more about this.",
                "anchor": {"element": ident},
            },
        )
    page = open_page(browser, url, context=context)
    ink = tuple(int(n) for n in re.findall(r"\d+", token_colour(page, "--lf-mark-ink")))
    for ident in ("approach", "col-doing"):
        target = page.locator(f"#{ident}")
        expect(page.locator(f'[data-lf-margin-for="{ident}"]')).to_have_count(1)
        target.evaluate(
            "node => node.scrollIntoView({block: 'center', inline: 'nearest', "
            "behavior: 'instant'})"
        )
        box = target.bounding_box()
        inside = (box["x"] + 6, box["y"] + box["height"] / 2)
        page.mouse.move(*inside)
        rendered(page)
        expect(page.locator("[data-lf-over-mark]")).to_have_count(0)
        expect(target).not_to_have_attribute("data-lf-mark", re.compile(".*"))
        rest = mark_edges(page, ident, ink)
        assert all(seen == {0} for seen in rest.values()), (
            f"the comment on #{ident} drew a contour under the pointer: {rest}"
        )


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_contour_stands_inside_a_target_its_clip_leaves_no_room_around(
    request, serve, engine
):
    """A joined option group clips its cells to its frame, so the brackets of the thread
    the user is in, drawn flush outside a cell, would lose their sides and clip across
    neighbouring cells. A cell states its marks one band inside its edge (options.css),
    and the 1.5px brackets stand there; a paragraph with room around it keeps them outside."""
    url = serve(
        leaf_page(
            "Contours",
            """
<h1>Contours</h1>
<p id="said">A paragraph with room around it.</p>
<lf-group id="pick-q" label="Where do the words go?"><lf-options id="pick">
  <lf-option id="keep">Keep the words alone</lf-option>
  <lf-option id="place" selected>Place them in the line</lf-option>
</lf-options></lf-group>
""",
        )
    )
    for ident in ("said", "place"):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "comment",
                "id": f"on-{ident}",
                "author": "user",
                "revision": 1,
                "text": "Say more about this.",
                "anchor": {"element": ident},
            },
        )
    page = open_page(request.getfixturevalue(engine), url)
    for ident, inside in (("said", False), ("place", True)):
        open_panel_thread(page, f"on-{ident}")
        page.locator(".lf-fp-aux").get_by_role(
            "button", name="Show on page", exact=True
        ).click()
        panel_settled(page, open=False)
        marked = page.locator(f"#{ident}")
        expect(marked).to_have_attribute("data-lf-mark", re.compile(r"\bhere\b"))
        mark = marked.evaluate(MARK)
        assert (
            mark
            and mark["style"] == "solid"
            and mark["width"] in (1, 1.5)
            and mark["brackets"]
        ), (ident, mark)
        room = mark["offset"] + mark["width"]
        assert (room <= 0) is inside, (ident, mark)


# A page holding a paragraph and one control, for the readings below that plant the
# shape they are about rather than finding it in the product: which of the layer's
# controls draws an inset ring, or names no z-index, moves with the product and is not
# what these readings are held to. A runtime control keeps its native carrier so
# the probe can move and cover that carrier independently of target projection.
RING_PROBE_PAGE = leaf_page(
    "ring",
    "<h1>Ring</h1><p>Words.</p>"
    '<div id="ring-holder"><button id="ring-control" type="button">Control</button></div>'
    "<p>After.</p>"
    '<script type="module">document.getElementById("ring-control").classList.add("lf-ui");</script>',
)


def test_the_ring_reading_names_every_way_a_box_can_draw_nothing_past_its_edge(
    browser, serve
):
    """Overflow is one of three, and the other two leave `overflow` computing `visible`.

    The gate below reports a cut ring by asking each box on the way up what band it
    shows. A reading that knows only `overflow` answers "nothing is wrong" for a box that
    clips by paint containment or by `content-visibility`, and answers it in the same
    words it uses when nothing is wrong — which is why the corpus staying green could not
    have told anyone. `shownBand` is the product's own reading and names all three; this
    holds the probe to it rather than to a copy free to drift from it again.

    One control, one ring pushed out past its box, three parents differing only in how
    they clip. The first case is the control: without it a reading that reported at every
    stop would pass the other three and prove nothing.
    """
    example = named_source("release-notes")
    url = serve(example, comments=2, seed_log=False)
    page = open_page(browser, url)
    any_suggestion_control(page, "accept").first.focus()
    # The probe's control must begin clear of the viewport edge. Its subject is each
    # ancestor's clipping behavior, not where the corpus happened to place this button.
    page.evaluate("document.activeElement.scrollIntoView({block: 'center'})")

    plant = """(how) => {
      const el = document.activeElement;
      // The box holding the control, past any that draws no box of its own.
      let p = el.parentElement;
      while (getComputedStyle(p).display === 'contents') p = p.parentElement;
      p.style.overflow = p.style.contain = p.style.contentVisibility = '';
      // The ring past the parent's edge with the control still inside it. Moving the
      // control out instead takes its own edge out of the box too, and a box is held to
      // a ring only on the sides where it is showing the control's own edge — so all
      // three cases below would be declined for the reason the control case is.
      el.style.outlineOffset = '8px';
      if (how === 'overflow') p.style.overflow = 'hidden';
      if (how === 'contain') p.style.contain = 'paint';
      if (how === 'content-visibility') p.style.contentVisibility = 'auto';
      const s = getComputedStyle(p);
      return `${s.overflowX}/${s.contain}/${s.contentVisibility}`;
    }"""

    clean = page.evaluate(plant, "none")
    assert current_location_ring(page)["cuts"] == [], (
        f"the displaced ring is reported cut with nothing clipping it ({clean}), so the "
        "cases below would only be repeating whatever this reading always says"
    )
    for how in ("overflow", "contain", "content-visibility"):
        style = page.evaluate(plant, how)
        cuts = current_location_ring(page)["cuts"]
        assert any("left edge" in c for c in cuts), (
            f"a parent clipping by {how} ({style}) drew the ring away and the reading "
            f"said {cuts}"
        )


def test_the_ring_reading_distinguishes_target_brackets_from_focus(browser, serve):
    """Subordinate 1.5px Tier 2 brackets are excluded; only the closed 2px Tier 1 focus state is a ring."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Target rings",
                '<h1>Target rings</h1><button id="target">Review</button>',
            )
        ),
    )
    target = page.locator("#target")
    target.hover()
    page.keyboard.down("Alt")
    expect(target).to_have_attribute("data-lf-aimed", "")
    aim = target.evaluate(MARK)
    assert (
        aim and aim["style"] == "solid" and aim["width"] in (1, 1.5) and aim["brackets"]
    ), aim
    aimed = control_name.named(target)
    assert not any(seen["who"] == aimed for seen in rings_drawn(page))
    page.keyboard.up("Alt")
    page.keyboard.press("Tab")
    expect(target).to_be_focused()
    rendered(page)
    ring = current_location_ring(page)
    assert ring and ring["here"] and ring["pseudo"] is None, ring
    assert ring["who"].startswith("button") and "[data-lf-mark]" in ring["rule"], ring
    expect(target).to_have_attribute("data-lf-mark", re.compile(r"\bfocus\b"))
    mark = target.evaluate(MARK)
    assert mark and mark["width"] == 2 and not mark["brackets"], mark
    assert ring["cuts"] == ring["covers"] == [], ring
    assert seen_stop(page) is None
    target.evaluate("node => node.style.setProperty('outline', 'none', 'important')")
    assert seen_stop(page), (
        "the focused target has no ring, but the stop reading accepts it"
    )


def test_the_ring_reading_sees_and_measures_a_ring_cast_as_a_shadow(browser, serve):
    """The band has two carriers, and a reading that knows one is blind to the other.

    Most of the layer's rules draw the ring as an outline. A target hint the keyboard
    is browsing casts it as a shadow, on a chip in a layer nothing can focus. To a user
    those are the same band, and a sweep asking only the outline misses the shadow's
    indication and geometry.

    Knowing one on sight is the first half, and the layer offers three shadows to mistake
    for it: the elevation lift every floating surface wears, the inset accent wash a
    search match and an open draft wear, and the accent band a milestone's active dot
    wears at a width of its own. Offsets, blur, `inset` and the ring's own width are what
    separate the four, and nothing else does.

    Measuring it is the second half, and the one the corpus floor rests on. A spread has
    no offset, so the band's width is the whole of what the box draws past its edge — and
    a reading that never finds the band measures nought, drops the box without a word,
    and reports what a clean page reports. So the plant is a box standing on the window's
    own foot, where the band is the only part of it that can be outside the window, with
    the same box and the same place as the control once the band is taken off.
    """
    page = open_page(browser, serve(RING_PROBE_PAGE))

    # On the window's foot, so the only thing that can be outside the window is the band.
    # Placed from `innerHeight` rather than from `100vh`, which is the viewport a
    # scrollbar is not taken out of and so is the same number only while there is none.
    plant = """(how) => {
      const box = document.querySelector('main p');
      box.classList.toggle('probe-target', true);
      box.style.cssText = `position: fixed; left: 40px; top: ${innerHeight - 30}px;
        width: 120px; height: 30px; box-sizing: border-box; margin: 0`;
      if (how === 'a lift') box.style.boxShadow = '0 2px 8px var(--lf-shade)';
      if (how === 'an inset wash')
        box.style.boxShadow = 'inset var(--lf-focus-shadow)';
      if (how === 'a wider band')
        box.style.boxShadow = '0 0 0 calc(var(--lf-focus-ring-w) + 1px) var(--lf-ok)';
      if (how === 'the band itself')
        box.style.boxShadow = 'var(--lf-focus-shadow)';
      const cs = getComputedStyle(box);
      return [cs.boxShadow, cs.outlineStyle, box.getBoundingClientRect().bottom,
              innerHeight];
    }"""

    def reading():
        """What the sweep says about this one box: whether it is a ring, and its cuts.

        Asked of the box and not of the page, because the runtime repaints the panel on
        its own schedule and two whole-page readings a moment apart differ for reasons
        that have nothing to do with what was planted here.
        """
        return next(
            (
                seen
                for seen in rings_drawn(page)
                if "probe-target" in seen["who"] and seen["here"]
            ),
            None,
        )

    for how in ("nothing", "a lift", "an inset wash", "a wider band"):
        shadow, outline, bottom, foot = page.evaluate(plant, how)
        assert outline == "none" and bottom == foot, (
            f"{how} left the box wearing {outline} at {bottom} of {foot}, so the reading "
            "was asked about a box other than the one this is written against"
        )
        assert reading() is None, (
            f"the reading counted {how} ({shadow}) as the focus ring: {reading()}"
        )

    shadow, outline, bottom, foot = page.evaluate(plant, "the band itself")
    seen = reading()
    assert seen, (
        f"a box casting the layer's own band ({shadow}) was not counted, so the four "
        "cases above prove only that this reading is silent"
    )
    # And the band is measured, not merely noticed: the box's own edge is on the window's
    # foot, so the width reported outside it is the whole of the band and nothing else.
    width = page.evaluate(
        "() => parseFloat(getComputedStyle(document.documentElement)"
        "  .getPropertyValue('--lf-focus-ring-w'))"
    )
    assert any(
        f"its bottom edge is {width:g}px outside the window" in cut
        for cut in seen["cuts"]
    ), (
        f"the band stood {width}px past the window's foot and the reading said "
        f"{seen['cuts']}, so nothing above measured it"
    )


def test_the_ring_reading_still_sees_what_is_painted_over_a_ring(browser, serve):
    """The half that answers by hit test, held to firing where it can and not where it

    cannot. It takes whatever the ring's own pixels hit as standing over them, and an
    outline is painted by its control at its control's level while an outline's pixels
    are not hit-testable — so a sample outside the control's box returns whatever is
    beneath. That is sound while the control's surface takes hits and unsound inside one
    that does not, where the answer comes back inverted.

    So the reading declines inside such a surface, and that is a way for it to go quiet
    everywhere by accident. The plant is the population assertion: thin enough to lie
    over the ring and not over the control, because a cover across the control's own body
    is excused on purpose — a control put where something stands over it is a fact about
    where it was put, not about its ring leaving its box.
    """
    page = open_page(browser, serve(RING_PROBE_PAGE))
    page.locator("body").click()
    # Reach the stop by keyboard before testing what can cover its ring.
    page.locator("#ring-control").focus()
    page.keyboard.press("Tab")
    page.keyboard.press("Shift+Tab")
    assert current_location_ring(page), "no ring is drawn, so nothing is covered"

    assert current_location_ring(page)["covers"] == [], (
        "the control is reported covered before anything is put over it"
    )
    page.evaluate(
        """() => {
          const b = document.activeElement.getBoundingClientRect();
          const d = document.createElement('div');
          // Over the ring's top run and clear of the control's own box.
          d.style.cssText = `position: fixed; z-index: 99999; background: red;
            left: ${b.left - 8}px; top: ${b.top - 5}px;
            width: ${b.width + 16}px; height: 4px;`;
          document.body.append(d);
        }"""
    )
    assert any(
        "top edge is under" in c for c in current_location_ring(page)["covers"]
    ), (
        "a band laid over the ring's top run was not reported, so this reading answers "
        "nothing and the pages it passes are not evidence"
    )


def test_the_ring_reading_passes_over_a_neighbour_the_control_paints_across(
    browser, serve
):
    """The same half held to the other order, which a reading can read backwards. An
    outline is painted by its control at its control's level, so a box the control
    stands in front of cannot stand over the ring around it — but the hit test that
    answers this half samples the band outside the control's box, where whatever is
    beneath comes back.

    A side panel's edge grip is the shape that makes that matter: floating over the
    threads at z-index 1, its band crosses their own lines at every width and scroll
    position, and a reading that trusted the hit test would name whichever line it
    happened to land on, taking a test down with nothing about the page wrong. The plant
    keeps that shape: a control at z-index 1 in a positioned holder.

    So: one neighbour under the grip's band and clear of its box, planted three times —
    where the grip paints across it, where a z-index of its own lifts it past the grip,
    and where it is `position: fixed` inside a static box that ranks behind the grip. The
    lifted half is the population assertion; a reading gone quiet would pass the others on
    its own. The third is the grip's `z-index: 1` again: a neighbour that names no z-index
    paints in the layer below it whatever holds it, so leaving its holder's flow does not
    put it over the ring, and the reading that reported it there would be inventing a
    cover the page does not paint.
    """
    page = open_page(browser, serve(RING_PROBE_PAGE))
    page.evaluate(
        """() => {
          document.getElementById('ring-holder').style.position = 'relative';
          const control = document.getElementById('ring-control');
          control.style.cssText = `position: relative; z-index: 1;
            outline: var(--lf-focus-ring); outline-offset: 2px;`;
          control.focus();
        }"""
    )
    current_location = current_location_ring(page)
    assert current_location and current_location["covers"] == [], (
        f"the control is reported covered before anything is put over it: {current_location}"
    )

    # A band under the grip's right ring run and clear of its own box, inside a holder
    # beside the grip. The holder is what the reading can rank, and putting the band
    # in the page leaves it with nothing to rank against. Neither paints anything the
    # grip does not already stand in front of, until the band names the z-index that
    # lifts it past.
    plant = """({z, wrap, isolate = false}) => {
      document.querySelector('.lf-under-plant')?.remove();
      const grip = document.getElementById('ring-control');
      const cs = getComputedStyle(grip);
      const grow = parseFloat(cs.outlineWidth) + parseFloat(cs.outlineOffset);
      const b = grip.getBoundingClientRect();
      const mid = (Math.max(b.top - grow, 0) + Math.min(b.bottom + grow, innerHeight)) / 2;
      const holder = document.getElementById('ring-holder')
        .appendChild(document.createElement('div'));
      holder.className = 'lf-under-plant';
      Object.assign(holder.style, {position: 'absolute', inset: '0'});
      // A static box filling that holder, when the plant wants one: it is what the walk
      // ranks then, and it stands in the flow where the grip is painted over it.
      const under = wrap ? holder.appendChild(document.createElement('div')) : holder;
      if (wrap) Object.assign(under.style, {height: '100%'});
      // A static stacking context around the band, which orders the band's z-index inside
      // it and paints in the positioned layer around it.
      if (isolate) under.style.opacity = '0.99';
      const band = under.appendChild(document.createElement('div'));
      Object.assign(band.style, {
        position: 'fixed', background: 'red',
        left: `${b.right}px`, top: `${mid - 20}px`,
        width: `${grow + 1}px`, height: '40px',
      });
      if (z) band.style.zIndex = String(z);
      return grow;
    }"""

    grow = page.evaluate(plant, {"z": 0, "wrap": False})
    assert grow > 0, (
        f"the grip draws its ring {grow}px outside its box, so there is no band outside "
        "it to lay anything under and this holds nothing"
    )
    assert current_location_ring(page)["covers"] == [], (
        "a neighbour the grip paints across was read as standing over its ring"
    )

    page.evaluate(plant, {"z": 2, "wrap": False})
    covers = current_location_ring(page)["covers"]
    assert any("right edge is under" in c for c in covers), (
        f"the same band lifted past the grip by a z-index of its own read as {covers}, "
        "so the half above passed on a reading that answers nothing"
    )

    # The same band inside a static box, which is the shape that leaves a holder's flow:
    # it paints in the positioned layer rather than the one its holder is ranked in. That
    # is still the layer under the grip's own, so the page paints the grip in front and
    # the reading has nothing to report.
    page.evaluate(plant, {"z": 0, "wrap": True})
    covers = current_location_ring(page)["covers"]
    assert covers == [], (
        f"a band the grip's own z-index stands over read as {covers}, so leaving a "
        "holder's flow was taken for standing over the control that names one"
    )

    # A band whose z-index orders it inside a static stacking context: the walk goes on
    # from that context, so the reading has to agree with the pixels the page paints on
    # the ring's run there, red where the band stands over it.
    for z in (1, 2):
        page.evaluate(plant, {"z": z, "wrap": True, "isolate": True})
        x, y = page.evaluate("""() => {
          const grip = document.getElementById('ring-control');
          const cs = getComputedStyle(grip);
          const b = grip.getBoundingClientRect();
          return [b.right + parseFloat(cs.outlineOffset) + parseFloat(cs.outlineWidth) / 2,
                  (b.top + b.bottom) / 2];
        }""")
        shot = page.screenshot(
            clip={"x": x - 0.5, "y": y - 0.5, "width": 1, "height": 1}
        )
        getpixel_result = rgb_pixel(Image.open(io.BytesIO(shot)).convert("RGB"), (0, 0))
        red, green, blue = getpixel_result
        painted = red > 200 and green < 80 and blue < 80
        covers = current_location_ring(page)["covers"]
        assert bool(covers) == painted, (
            f"a band inside a stacking context at z-index {z} read as {covers} while "
            f"the page {'paints' if painted else 'does not paint'} it over the ring"
        )

    page.evaluate("() => document.querySelector('.lf-under-plant').remove()")


def test_the_ring_reading_sees_a_neighbour_lifted_out_of_the_flow_it_was_ranked_in(
    browser, serve
):
    """The other side of the half above, against a control that names no z-index.

    The reading excuses a neighbour by ranking the box that holds it, and a box that
    ranks behind the control puts what stays in its flow behind the control too. A
    positioned neighbour does not stay: it leaves its holder's place in the flow to paint
    in the positioned layer of the nearest ancestor stacking context, which is the layer a
    control with `position: relative; z-index: auto` is in (a thread card's buttons). So
    a static holder's rank says nothing about it, and taken for an answer it drops a
    cover the page paints.

    The plant is that shape: a fixed band over the ring's top run, held by a static box
    beside the control. The band comes back topmost where the ring is sampled, and the
    reading has to say so. The clean reading first, because a reading that reports at
    every control would pass the planted one without seeing it.
    """
    page = open_page(browser, serve(RING_PROBE_PAGE))
    page.evaluate(
        """() => {
          const control = document.getElementById('ring-control');
          control.style.cssText = `position: relative; z-index: auto;
            outline: var(--lf-focus-ring); outline-offset: 2px;`;
          control.focus();
        }"""
    )
    current_location = current_location_ring(page)
    assert current_location and current_location["covers"] == [], (
        f"the control is reported covered before anything is put over it: {current_location}"
    )

    page.evaluate(
        """() => {
          const b = document.activeElement.getBoundingClientRect();
          // A static box, so the flow is what its own rank answers for, pulled back over
          // the control it is appended beside rather than adding height under it.
          const holder = document.createElement('div');
          holder.style.cssText = 'margin-top: -100vh; height: 100vh;';
          const band = document.createElement('div');
          // Over the ring's top run and clear of the control's own box, and positioned,
          // so it leaves the holder's flow for the layer the control is in.
          band.style.cssText = `position: fixed; background: red;
            left: ${b.left - 8}px; top: ${b.top - 5}px;
            width: ${b.width + 16}px; height: 4px;`;
          holder.append(band);
          document.getElementById('ring-holder').append(holder);
        }"""
    )
    covers = current_location_ring(page)["covers"]
    assert any("top edge is under" in c for c in covers), (
        f"a band standing over the ring read as {covers}, so a neighbour that left the "
        "flow its holder was ranked in goes unreported"
    )

    # The same band with a z-index of its own inside a static stacking context. The
    # z-index orders it only inside that context, which paints in the control's layer
    # after it, so the band still stands over the ring, and the walk that goes on from
    # the context has to say so rather than rank the static holder.
    page.evaluate(
        """() => {
          const band = document.querySelector('#ring-holder > div:last-child > div');
          const context = document.createElement('div');
          context.style.opacity = '0.99';
          band.style.zIndex = '1';
          band.replaceWith(context);
          context.append(band);
        }"""
    )
    covers = current_location_ring(page)["covers"]
    assert any("top edge is under" in c for c in covers), (
        f"a band lifted inside a stacking context read as {covers}, so a z-index that "
        "orders a box only inside its context hid a cover the page paints"
    )

    # The same context standing before the control in the tree and overlapping it: it
    # paints as one unit in the control's layer, before the control, so the ring stands
    # over the band, as the page's pixels say. The context's own rank answers for it.
    page.evaluate(
        """() => {
          const context = document.querySelector('#ring-holder > div:last-child > div');
          Object.assign(context.style, {height: '100vh', marginBottom: '-100vh'});
          const holder = document.getElementById('ring-holder');
          holder.prepend(context);
          document.querySelector('#ring-holder > div:last-child').remove();
        }"""
    )
    x, y = page.evaluate("""() => {
      const b = document.activeElement.getBoundingClientRect();
      return [b.left + b.width / 2, b.top - 3];
    }""")
    shot = page.screenshot(clip={"x": x - 0.5, "y": y - 0.5, "width": 1, "height": 1})
    getpixel_result_2 = rgb_pixel(Image.open(io.BytesIO(shot)).convert("RGB"), (0, 0))
    red, green, blue = getpixel_result_2
    assert not (red > 200 and green < 80 and blue < 80), (
        "the page paints the band over the ring here, so this case holds nothing"
    )
    covers = current_location_ring(page)["covers"]
    assert covers == [], (
        f"a band inside a context the control paints over read as {covers}, so the "
        "walk hoisted the context past the rank that answers for it"
    )


def test_a_user_who_asked_for_no_motion_gets_a_ring_that_does_not_arrive(
    browser, serve
):
    """A duration is a way of keeping an animation and no way at all of keeping a
    transition. An animation is declared and named, and the layer reads `animationend`
    to know one has run, so the guard's near-zero duration keeps that event and spends
    no time on it. A transition is declared by nobody — `transition-property` is `all`
    until something says otherwise — so the same duration over every element would make
    a transition out of every property that changed on any of them.

    None of which anybody wrote or listened for, and none of which is free: a ring is
    `outline-width`, `outline-offset` and `outline-color` all changing at once, so a
    user who asked for no motion would get a medium currentColor ring at offset nought
    animating into the real one, on every focus, on every page. It is also what a
    computed-style reading of a ring taken in those frames would be told, so
    `ringsDrawn` would invent one.

    So this asks the user's own question — is anything moving — of the control they
    just landed on, in the one setting where the answer has to be no."""
    url = serve(LONG_PAGE, comments=3)
    context = browser.new_context(reduced_motion="reduce")
    page = open_page(browser, url, context=context)
    assert page.evaluate(
        "() => matchMedia('(prefers-reduced-motion: reduce)').matches"
    ), "the context did not ask for reduced motion, so the guard under test is off"
    open_threads(page)
    control = page.locator(".lf-fp-thread").first
    control.focus()
    page.keyboard.press("Tab")
    page.keyboard.press("Shift+Tab")

    seen = page.evaluate(
        """() => {
          const el = document.activeElement;
          const cs = getComputedStyle(el);
          return {
            moving: el.getAnimations().map(
              (a) => a.transitionProperty || a.animationName || 'animation'),
            ring: [cs.outlineWidth, cs.outlineStyle, cs.outlineOffset],
            want: cs.getPropertyValue('--lf-focus-ring').trim(),
          };
        }"""
    )
    assert seen["moving"] == [], (
        f"the ring is still arriving under reduced motion: {seen['moving']} are "
        "running, so what the user sees and what any reading of this control gets "
        "is a value on its way rather than the one the rule states"
    )
    # Non-vacuity: a control with no ring has nothing that could have transitioned.
    assert seen["ring"][:2] == [seen["want"].split()[0], "solid"], (
        f"the control reads {seen['ring']} where its ring is {seen['want']}, so "
        "nothing here was ever going to move"
    )


def test_the_ring_reading_sees_a_neighbour_paint_over_a_ring_drawn_inside_its_box(
    browser, serve
):
    """The same half asked of the other shape of ring.
    A cover is excused where the control is under the same thing — a control put under a
    fixed bar is where it was put, not a ring leaving its box — and how far in the
    reading looks to ask that is the ring's own band.

    Which is inside the box when the ring is. The test above plants over a ring drawn
    outside its control, where the band is outside too and any step in clears it; asked
    one pixel in, the same question over an inset ring lands on the ring rather than
    past it, so every covered inset ring would answer that the control was under the
    same thing and the reading would return what it returns when nothing is wrong.

    So: a control drawing the layer's ring inside itself, as a thread title does, under a
    band exactly as deep as that ring. The control case first, because a reading that
    reports over any inset control would pass the planted one without seeing it.
    """
    page = open_page(browser, serve(RING_PROBE_PAGE))
    # The layer's band, widened past two pixels: a step in of one pixel from the middle of
    # a 2px band lands on its inner edge, which hit testing may or may not count as the
    # band, so only a wider ring makes a step that stops inside it a step that fails.
    inset = page.evaluate(
        """() => {
      const control = document.getElementById('ring-control');
      control.style.cssText = `--lf-focus-ring-w: 4px;
        outline: var(--lf-focus-ring-w) solid var(--lf-ok);
        outline-offset: calc(-1 * var(--lf-focus-ring-w)); padding: 12px 24px;`;
      control.focus();
      const s = getComputedStyle(control);
      return [parseFloat(s.outlineWidth), parseFloat(s.outlineOffset)];
    }"""
    )
    assert inset[0] > 0 and inset[1] <= -inset[0], (
        f"the control's ring is {inset[0]}px at offset {inset[1]}px, which is not drawn "
        "inside its box, so this holds nothing about a reading of one that is"
    )

    # A band of the page's own paper over the control's top run, and nothing else of it.
    # Fixed and outside the control, because the reading passes over an ancestor or a
    # descendant of the control by design — a widget painting its own edge is not a
    # neighbour.
    plant = """(depth) => {
      document.querySelector('.lf-ring-plant')?.remove();
      if (!depth) return null;
      const r = document.activeElement.getBoundingClientRect();
      const over = document.documentElement.appendChild(
        document.createElement('div'));
      over.className = 'lf-ring-plant';
      Object.assign(over.style, {
        position: 'fixed', zIndex: '9999',
        background: 'var(--lf-card)',
        left: `${r.left}px`, top: `${r.top}px`,
        width: `${r.width}px`, height: `${depth}px`,
      });
      return over.getBoundingClientRect().height;
    }"""

    page.evaluate(plant, 0)
    assert current_location_ring(page)["covers"] == [], (
        "the control is reported covered with nothing over it, so the planted case "
        "below would only be repeating whatever this reading always says"
    )

    laid = page.evaluate(plant, inset[0])
    covers = current_location_ring(page)["covers"]
    assert any("top edge" in c for c in covers), (
        f"a {laid}px band over the whole of the control's {inset[0]}px inset ring, "
        f"with the rest of the control in full view, and the reading said {covers}"
    )


def test_the_focus_sweep_distinguishes_stops_inside_a_live_frame(browser, serve):
    # A Leaf page, whose runtime the sweep's reading imports.
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Frame stops",
                '<h1>Frame stops</h1><iframe srcdoc="<button id=first>First</button>'
                '<button id=second>Second</button>"></iframe>',
            )
        ),
    )
    page.frame_locator("iframe").locator("#first").focus()
    assert focus_rings.new_stop(page) == "new"
    page.frame_locator("iframe").locator("#second").focus()
    assert focus_rings.new_stop(page) == "new"


def test_the_ring_reading_measures_a_displaced_pseudo_element(browser, serve):
    """A pseudo's ring is checked where it paints, even outside its originating box."""
    page = open_page(browser, serve(RING_PROBE_PAGE))
    page.evaluate("""() => {
      const sheet = document.createElement('style');
      document.head.append(sheet);
      sheet.textContent = `
        #ring-holder { position: relative; height: 200px; }
        #ring-control { outline: none; }
        #ring-control::after {
          content: ''; position: absolute; pointer-events: none;
          left: 80px; top: 80px; width: 120px; height: 30px;
          outline: var(--lf-focus-ring); outline-offset: -2px;
        }`;
      document.getElementById('ring-control').focus();
    }""")
    current_location = current_location_ring(page)
    assert current_location and current_location["pseudo"] == "after", current_location
    assert current_location["cuts"] == current_location["covers"] == [], (
        current_location
    )

    page.evaluate("""() => {
      const holder = document.getElementById('ring-holder').getBoundingClientRect();
      const band = document.body.appendChild(document.createElement('div'));
      band.style.cssText = `position: fixed; z-index: 99999; background: red;
        left: ${holder.left + 80}px; top: ${holder.top + 80}px;
        width: 120px; height: 2px;`;
    }""")
    assert any("top edge is under" in c for c in current_location_ring(page)["covers"])


def test_the_ring_reading_passes_over_a_reach_inside_the_control_that_paints_nothing(
    browser, serve
):
    """A box inside a control can take the hits over its ring and paint nothing there,
    as the reach an option's mark lays back over its row's inset ring does. Hit testing
    names a pseudo-element by its host, whose styles can't say what the pseudo-element
    paints, so the screenshot answers: the clear reach covers nothing, and the same
    reach painted is reported."""
    page = open_page(browser, serve(RING_PROBE_PAGE))
    page.evaluate("""() => {
      const sheet = document.createElement('style');
      document.head.append(sheet);
      sheet.textContent = `
        #ring-control {
          position: relative; padding: 12px 24px;
          outline: var(--lf-focus-ring);
          outline-offset: calc(-1 * var(--lf-focus-ring-w));
        }
        #ring-reach { position: absolute; left: 12px; top: 0; bottom: 0; width: 4px; }
        #ring-reach::after {
          content: ''; position: absolute; inset-block: 0; inset-inline: -12px 100%;
        }
        #ring-reach.lf-painted::after { background: red; }`;
      const control = document.getElementById('ring-control');
      control.append(Object.assign(document.createElement('span'), { id: 'ring-reach' }));
      control.focus();
    }""")
    clear = current_location_ring(page)
    assert clear and clear["covers"] == [], clear

    page.locator("#ring-reach").evaluate("reach => reach.classList.add('lf-painted')")
    assert any("left edge" in c for c in current_location_ring(page)["covers"])


def test_a_questions_margin_marker_keeps_its_location_ring_whole(browser, serve):
    """A marker's quiet target trace cannot paint over the current question's ring."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Decision",
                """
      <lf-group id="decision" label="Ready?"><h2 id="decision-h">Ready?</h2>
        <p>Review the evidence before choosing.</p>
        <lf-options id="answer">
          <lf-option id="yes">Approve</lf-option>
          <lf-option id="no">Hold</lf-option>
        </lf-options>
      </lf-group>
    """,
            )
        ),
    )
    marker = page.locator('.lf-margin-entry[data-lf-kinds="on-me"]')
    decision = page.locator("#decision")
    marker.hover()
    expect(decision).to_have_attribute("data-lf-traced", "")
    page.mouse.move(0, 0)
    for _ in range(40):
        page.keyboard.press("Tab")
        if marker.evaluate("node => node === document.activeElement"):
            break
    else:
        pytest.fail("Tab did not reach the question's margin marker")
    rendered(page)
    # The focused margin marker wears the single Tier 1 ring, while the decision wears
    # the subordinate 1.5px Tier 2 trace brackets.
    expect(decision).to_have_attribute("data-lf-traced", "")
    trace = decision.evaluate(MARK)
    assert trace and trace["width"] in (1, 1.5) and trace["brackets"], trace
    drawn = rings_drawn(page)
    assert any(ring["who"] == control_name.named(marker) for ring in drawn), drawn
    assert not ring_faults(drawn, "on the question's margin marker")


def test_a_scroller_s_continuation_fade_lifts_for_box_marks(browser, serve):
    """A scroller's edge fade uses `mask-image`, which clips outlines outside its
    border box. Aiming at or commenting on an overflowing scroller — where focus
    moves into the floating anchored comment box outside it — lifts its own fade so its
    contour paints whole without stripping a nested scroller's fade."""
    long_line = "x" * 240
    paragraphs = "".join(
        f"<p>Paragraph {i} carrying enough prose to overflow the deck.</p>"
        for i in range(30)
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Scrollable deck",
                f"<header><h1>Overflowing deck</h1></header>"
                f'<lf-deck id="deck"><lf-group id="card" label="Card">'
                f"<h2>Card</h2>"
                f'<div id="nested" class="lf-scroll" '
                f'style="max-width:240px;overflow-x:auto;white-space:nowrap">'
                f"{long_line}</div>"
                f"{paragraphs}"
                f"</lf-group></lf-deck>"
                f"<footer><p>Foot</p></footer>",
                layout="workspace",
            )
        ),
    )
    deck = page.locator("#deck")
    nested = page.locator("#nested")
    expect(deck).to_have_attribute("data-lf-more-below", "")
    expect(nested).to_have_attribute("data-lf-more-after", "")
    assert deck.evaluate("el => getComputedStyle(el).maskImage") != "none"
    assert nested.evaluate("el => getComputedStyle(el).maskImage") != "none"

    # The aim and the draft it becomes both wear the comment's violet.
    comment_ink = tuple(
        int(n) for n in re.findall(r"\d+", token_colour(page, "--lf-mark-ink"))
    )
    room = deck.evaluate(
        "el => parseFloat(getComputedStyle(el).getPropertyValue('--lf-band-room'))"
    )
    bar = page.locator("#deck .lf-deck-bar").bounding_box()
    at = (bar["x"] + bar["width"] / 2, bar["y"] + bar["height"] / 2)

    page.keyboard.down("Alt")
    page.mouse.move(*at)
    expect(deck).to_have_attribute("data-lf-aimed", "")
    assert deck.evaluate("el => getComputedStyle(el).maskImage") == "none"
    assert nested.evaluate("el => getComputedStyle(el).maskImage") != "none"
    aimed_edges = mark_edges(page, "deck", comment_ink, {"left": room, "right": room})
    assert min(aimed_edges["left"]) >= 1 and min(aimed_edges["right"]) >= 1, aimed_edges

    page.mouse.click(*at)
    page.keyboard.up("Alt")
    expect(deck).to_have_attribute("data-lf-mark", re.compile(r"\bpending\b"))
    expect(page.locator("#deck:focus-within")).to_have_count(0)
    assert deck.evaluate("el => getComputedStyle(el).maskImage") == "none"
    assert nested.evaluate("el => getComputedStyle(el).maskImage") != "none"
    pending_edges = mark_edges(page, "deck", comment_ink, {"left": room, "right": room})
    assert min(pending_edges["left"]) >= 1 and min(pending_edges["right"]) >= 1, (
        pending_edges
    )

    page.keyboard.press("Escape")
    page.mouse.click(5, 5)
    expect(deck).not_to_have_attribute("data-lf-mark", re.compile(".*"))
    expect(page.locator("#deck:focus-within")).to_have_count(0)
    assert deck.evaluate("el => getComputedStyle(el).maskImage") != "none"


def test_projected_focus_mark_suppresses_browser_ring_without_blocking_its_own(
    browser, serve
):
    """A focused element whose mark projects onto another node drops the browser's
    default focus ring, while an element carrying its own focus mark still paints it
    and a page's own `:focus-visible` rule keeps precedence."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Projected focus",
                """
      <style>
        #authored:focus-visible { outline: 3px dashed rgb(120, 40, 160); }
      </style>
      <h1>Projected focus</h1>
      <svg class="lf-drawing" width="320" viewBox="0 0 320 90">
        <g id="box">
          <rect x="10" y="10" width="300" height="70" rx="7"
            fill="var(--lf-card)" stroke="var(--lf-border)" />
          <text x="24" y="50" fill="var(--lf-ink)">Widget corner bars</text>
        </g>
      </svg>
      <p id="note">Plain paragraph whose focus mark stands on itself.</p>
      <p id="authored">Author-styled paragraph whose focus ring stays its own.</p>
    """,
            )
        ),
    )
    ok_ink = token_colour(page, "--lf-ok")
    draft_field = page.locator(".lf-anchored-comment-box-draft leaf-text")

    # 1. SVG group projected onto its frame rect: no leaking UA outline on `<g>`,
    #    crisp 2px `--lf-ok` contour on `<rect>`.
    box = page.locator("#box")
    frame = box.locator("rect")
    box.click(modifiers=["Alt"])
    expect(draft_field).to_be_focused()
    page.keyboard.press("Escape")
    expect(box).to_be_focused()
    expect(box).to_have_attribute("data-lf-projected-mark", "")
    expect(frame).to_have_attribute("data-lf-mark", "focus")
    rendered(page)
    assert box.evaluate("el => getComputedStyle(el).outlineStyle") == "none"
    assert not rings_drawn(page)
    assert frame.evaluate(
        "el => [getComputedStyle(el).stroke, getComputedStyle(el).strokeWidth]"
    ) == [ok_ink, "2px"]

    # 2. HTML element wearing both `data-lf-projected-mark` and `data-lf-mark="focus"`:
    #    `:where([data-lf-mark])` still paints the 2px solid `--lf-ok` ring.
    note = page.locator("#note")
    note.click(modifiers=["Alt"])
    expect(draft_field).to_be_focused()
    page.keyboard.press("Escape")
    expect(note).to_be_focused()
    expect(note).to_have_attribute("data-lf-projected-mark", "")
    expect(note).to_have_attribute("data-lf-mark", "focus")
    rendered(page)
    assert note.evaluate(
        "el => [getComputedStyle(el).outlineStyle, getComputedStyle(el).outlineColor]"
    ) == ["solid", ok_ink]
    drawn = rings_drawn(page)
    assert len(drawn) == 1 and drawn[0]["focused"], drawn
    assert not ring_faults(drawn, "on #note")

    # 3. Page's own `:focus-visible` rule keeps precedence over `element-marks.css`.
    authored = page.locator("#authored")
    authored.click(modifiers=["Alt"])
    expect(draft_field).to_be_focused()
    page.keyboard.press("Escape")
    expect(authored).to_be_focused()
    expect(authored).to_have_attribute("data-lf-projected-mark", "")
    expect(authored).to_have_attribute("data-lf-mark", "focus")
    rendered(page)
    assert authored.evaluate(
        "el => [getComputedStyle(el).outlineStyle, getComputedStyle(el).outlineWidth,"
        " getComputedStyle(el).outlineColor]"
    ) == ["dashed", "3px", "rgb(120, 40, 160)"]
