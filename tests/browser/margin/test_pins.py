"""Where a margin pin stands over the content, how it folds and unfolds its actions,
keeps clear of the page's controls, and hides with the annotation layer."""

import re
from math import hypot

import pytest
from interact_support import append_carried_log_record, element_declaration
from playwright.sync_api import expect
from render_cases_interaction import PANEL_PAGE
from render_harness import (
    CHROME_ROOT,
    PANEL,
    leaf_page,
    margins_laid_out,
    open_page,
    painted_words,
    pane_scroll_behavior,
    panel_control,
    press_visible,
    regions_side_by_side,
    resized,
    write,
)

from browser.margin import (
    _comment_on,
)
from leaf.source.render_probes import rendered
from leaf_dev.browser import WINDOWS, text_field
from leaf_dev.commands.placement import _pin_cases as pin_cases
from leaf_dev.example_data import named_source

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_pin_on_one_shape_of_a_drawing_stands_on_that_shape(browser, serve):
    """A shape inside an SVG drawing has no CSS box, so its row anchors through the
    drawing; as a pin it still stands at the shape's own top-right corner, not at the
    drawing's edge beside another shape."""
    shapes = "".join(
        f'<g id="{name}"><text x="{x}" y="20">{name}</text>'
        f'<rect x="{x}" y="30" width="240" height="160"/></g>'
        for name, x in [("left", 20), ("middle", 380), ("right", 740)]
    )
    source = leaf_page(
        "a drawing's parts",
        '<div><h1 id="t">Parts</h1><figure id="fig" data-width="wide">'
        '<svg class="lf-drawing" viewBox="0 0 1000 200" role="img">'
        f"<title>Three shapes</title>{shapes}</svg></figure></div>",
        layout=None,
    )
    page = open_page(
        browser, serve(source, events=[_comment_on("left"), _comment_on("right")])
    )
    resized(page, 1440, 900)
    margins_laid_out(page)
    for name in ("left", "right"):
        row = page.locator(f'.lf-margin-cluster[data-lf-margin-for="{name}"]')
        expect(row).to_have_attribute("data-lf-place", "pin")
        row_box = row.bounding_box()
        shape = page.locator(f"#{name}").bounding_box()
        # Beside the left shape's corner; inside the right one's, since the drawing
        # clips what stands past its edge and the shape's label fills the room above.
        right = shape["x"] + shape["width"]
        assert shape["x"] < row_box["x"] <= right + 8, (name, row_box, shape)
        assert row_box["x"] + row_box["width"] > right - 40, (name, row_box, shape)
        assert row_box["y"] == pytest.approx(shape["y"], abs=8), (name, row_box, shape)


def test_a_pin_stands_by_its_run_of_text_rather_than_over_it(browser, serve):
    """A pin is an overlay, so it finds room rather than making it: a suggestion's
    Accept and Reject standing inside the corner of its run would cover the words being
    decided. With room by the run, they stand there, touching it, over none of the
    paragraph's words."""
    source = leaf_page(
        "a suggestion's pin",
        '<div><h1 id="t">Notes</h1><p id="p">The status column is the '
        '<lf-suggestion id="s"><lf-old>release\'s only visual change</lf-old>'
        "<lf-new>only change to the run list</lf-new></lf-suggestion>.</p>"
        "<p>The next paragraph starts a new subject.</p></div>",
        layout=None,
    )
    page = open_page(browser, serve(source))
    resized(page, 1440, 900)
    margins_laid_out(page)
    row = page.locator('.lf-margin-cluster[data-lf-margin-for="s"]')
    expect(row).to_have_attribute("data-lf-place", "pin")
    reading = page.evaluate(
        """() => {
          const edges = ({left, top, right, bottom}) => ({left, top, right, bottom});
          const entries = [...document.querySelectorAll(
            '[data-lf-margin-for="s"] .lf-margin-entry')]
            .filter((entry) => entry.checkVisibility())
            .map((entry) => edges(entry.getBoundingClientRect()));
          return {entries,
            parts: [...document.getElementById('s').getClientRects()].map(edges)};
        }"""
    )
    reading["words"] = painted_words(page, "#p")
    # Accept and Reject.
    assert len(reading["entries"]) == 2, reading["entries"]
    for entry in reading["entries"]:
        covered = [
            word
            for word in reading["words"]
            if word["left"] < entry["right"]
            and entry["left"] < word["right"]
            and word["top"] < entry["bottom"]
            and entry["top"] < word["bottom"]
        ]
        assert not covered, (entry, covered)
    pair = {
        "left": min(entry["left"] for entry in reading["entries"]),
        "top": min(entry["top"] for entry in reading["entries"]),
        "right": max(entry["right"] for entry in reading["entries"]),
        "bottom": max(entry["bottom"] for entry in reading["entries"]),
    }
    assert pin_distance(pair, reading["parts"]) <= 12, (pair, reading["parts"])


PIN_READING = """async (id) => {
  const {shownParts} = await window.__lfCheckApi();
  const edges = ({left, top, right, bottom}) => ({left, top, right, bottom});
  const parts = shownParts(document.getElementById(id))
    .flatMap((el) => [...el.getClientRects()])
    .filter((box) => box.width && box.height).map(edges);
  const row = document.querySelector(`[data-lf-margin-for="${id}"]`);
  const entries = [...row.querySelectorAll('.lf-margin-entry')]
    .filter((entry) => entry.checkVisibility())
    .map((entry) => edges(entry.getBoundingClientRect()));
  return {parts, entries, carrier: edges(row.getBoundingClientRect())};
}"""


def pin_reading(page, target):
    """Read target parts, allocated carrier and buttons, and the words `main` paints."""
    return {**page.evaluate(PIN_READING, target), "words": painted_words(page, "main")}


def pin_distance(carrier, parts):
    """Measure the allocated pin's distance from its nearest target part."""
    return min(
        hypot(
            max(0, part["left"] - carrier["right"], carrier["left"] - part["right"]),
            max(0, part["top"] - carrier["bottom"], carrier["top"] - part["bottom"]),
        )
        for part in parts
    )


def _meets(a, b):
    return (
        a["left"] < b["right"]
        and b["left"] < a["right"]
        and a["top"] < b["bottom"]
        and b["top"] < a["bottom"]
    )


def test_release_notes_pins_under_a_finger_stand_by_the_words_they_decide(
    browser, serve
):
    """At 390px under a finger, each of release-notes' three suggestions has a pin, and
    each stands touching its run, over none of the words it decides: beside the run,
    folded to its one control where only that fits, or above it, over at most the end
    of the line there, where the run's own corner holds more of its words."""
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(
        browser,
        serve(named_source("release-notes")),
        context=context,
    )
    margins_laid_out(page)
    for target in ("rn-sug-only", "rn-sug-dry", "rn-sug-window"):
        row = page.locator(f'.lf-margin-cluster[data-lf-margin-for="{target}"]')
        expect(row).to_have_attribute("data-lf-place", "pin")
        reading = pin_reading(page, target)
        assert reading["entries"], (target, reading)
        assert pin_distance(reading["carrier"], reading["parts"]) <= 8, (
            target,
            reading,
        )
        decided = [
            word
            for word in reading["words"]
            if any(_meets(word, part) for part in reading["parts"])
        ]
        for entry in reading["entries"]:
            covered = [word for word in decided if _meets(word, entry)]
            assert not covered, (target, entry, covered)


FOLDING_PAGE = leaf_page(
    "a folded pin",
    '<h1 id="t">Notes</h1>'
    # Justified to 300px, every line but the last ends 324px into a 390px window, which
    # leaves room right of the column for one 44px control but not for a pair.
    '<p id="p" style="width: 300px; text-align: justify">The survey covered the north '
    "field, the south field and the orchard, and found the same two dead zones in "
    "each of them over the three weeks it ran. The status column is the "
    '<lf-suggestion id="s"><lf-old>release\'s only visual change</lf-old>'
    "<lf-new>only change anyone will notice in the run list</lf-new></lf-suggestion>"
    ", and the rest of the release is internal work that nobody should see at all, "
    "so the notes say nothing about it beyond the one line in the changelog that "
    "links the pull request for anyone who wants to read the diff.</p>",
)


def test_a_pin_with_no_room_for_its_actions_stands_folded_and_unfolds_in_place(
    browser, serve
):
    """Under a finger a suggestion's Accept and Reject form a pair. Where no room
    for the pair lies within reach of its run, the pin folds to one 44px control, the
    toggle to its actions, seated as any pin is, so it takes the room right of the
    paragraph and covers none of its words. A tap unfolds the actions leftward with the
    toggle staying where it was pressed, and Accept decides; the keyboard reaches the
    same actions by arriving on the toggle."""
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(browser, serve(FOLDING_PAGE), context=context)
    margins_laid_out(page)
    row = page.locator('.lf-margin-cluster[data-lf-margin-for="s"]')
    expect(row).to_have_attribute("data-lf-place", "pin")
    expect(row).to_have_attribute("data-lf-folded", "")
    toggle = row.locator(".lf-margin-more")
    expect(toggle).to_have_attribute("aria-expanded", "false")
    expect(toggle.locator("[data-lf-icon]")).to_have_attribute("data-lf-icon", "change")
    expect(toggle).to_have_attribute("aria-label", re.compile(r"^Change, rewrite"))
    reading = pin_reading(page, "s")
    # The toggle alone, over no word of the page.
    assert len(reading["entries"]) == 1, reading["entries"]
    (entry,) = reading["entries"]
    covered = [word for word in reading["words"] if _meets(word, entry)]
    assert not covered, (entry, covered)
    assert pin_distance(reading["carrier"], reading["parts"]) <= 12, reading

    pressed = toggle.bounding_box()
    toggle.tap()
    accept = row.locator("[data-lf-margin-entry-key=accept]")
    expect(accept).to_be_visible()
    expect(row.locator("[data-lf-margin-entry-key=reject]")).to_be_visible()
    expect(toggle).to_have_attribute("aria-expanded", "true")
    margins_laid_out(page)
    assert toggle.bounding_box() == pressed, (toggle.bounding_box(), pressed)
    assert accept.bounding_box()["x"] < pressed["x"]
    # Touch focus can remain on the toggle; keyboard arrival is checked below.
    opened = row.locator(".lf-margin-entry:visible").evaluate_all(
        "els => els.map(el => { const b = el.getBoundingClientRect();"
        " return [el.getAttribute('aria-label'), b.left, b.right]; })"
    )
    assert len(opened) == 3, opened
    for label, left, right in opened:
        assert 0 <= left < right <= 390, (label, opened)
    assert accept.evaluate(
        "el => { const b = el.getBoundingClientRect();"
        " return document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)"
        "?.closest('.lf-margin-entry') === el; }"
    )
    accept.tap()
    expect(page.locator("#s")).to_have_attribute("data-lf-state", "accept")
    page.close()

    keyboard = open_page(browser, serve(FOLDING_PAGE), context=context)
    margins_laid_out(keyboard)
    row = keyboard.locator('.lf-margin-cluster[data-lf-margin-for="s"]')
    expect(row).to_have_attribute("data-lf-folded", "")
    # Tab through the page until focus arrives in the pin, which it does on the toggle,
    # the one control it shows; arriving unfolds it onto Accept.
    for _ in range(40):
        keyboard.keyboard.press("Tab")
        if row.evaluate("row => row.contains(document.activeElement)"):
            break
    accept = row.locator("[data-lf-margin-entry-key=accept]")
    expect(accept).to_be_focused()
    keyboard.keyboard.press("Enter")
    expect(keyboard.locator("#s")).to_have_attribute("data-lf-state", "accept")


def test_a_pin_unfolded_then_widened_stays_put_away_once_the_user_presses_away(
    browser, serve
):
    """Options a user opened and then left stay put away: a press away from a pin
    whose actions a wider window showed inline lets go of its unfolding, so narrowing
    the window again shows the pin folded."""
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(browser, serve(FOLDING_PAGE), context=context)
    margins_laid_out(page)
    row = page.locator('.lf-margin-cluster[data-lf-margin-for="s"]')
    toggle = row.locator(".lf-margin-more")
    toggle.tap()
    expect(toggle).to_have_attribute("aria-expanded", "true")
    resized(page, 900, 844)
    margins_laid_out(page)
    expect(row).not_to_have_attribute("data-lf-folded", "")
    page.locator("#t").tap()
    resized(page, 390, 844)
    margins_laid_out(page)
    expect(row).to_have_attribute("data-lf-folded", "")
    expect(toggle).to_have_attribute("aria-expanded", "false")
    expect(row.locator("[data-lf-margin-entry-key=accept]")).not_to_be_visible()


@pytest.mark.parametrize(
    "options",
    [
        (
            '<lf-option id="o-close" label="Close"><strong>Close</strong> Point at the decline.'
            "</lf-option>"
            '<lf-option id="o-leave" label="Leave open"><strong>Leave open</strong> Resurfaces.</lf-option>'
        ),
        # Fourteen one-word options, drawn as a column of cells that all but fill the
        # group: a guess at whether a target is drawn by its parts would take them for
        # the group's own face and stand the pin in the first cell.
        '<lf-option id="o-close">Close</lf-option>'
        '<lf-option id="o-leave">Leave open</lf-option>'
        + "".join(f'<lf-option id="o-{n}">Option {n}</lf-option>' for n in range(12)),
    ],
    ids=["two", "fourteen"],
)
def test_a_choice_s_pin_stands_on_none_of_its_option_cards(browser, serve, options):
    """A comment pin on an `lf-options` stands beside the options as a whole rather than
    on its first option card, however many cards it holds: a card reads as one thing, so
    a pin on it would read as that option's."""
    body = (
        '<lf-group id="a" label="Close #1176 as won\'t-fix?"><h2 id="a-h">Close #1176 as won\'t-fix?</h2>'
        f'<lf-options id="o">{options}</lf-options>'
        '<lf-options id="other"><lf-option id="other-y">Notify</lf-option>'
        '<lf-option id="other-n">Silent</lf-option></lf-options></lf-group>'
    )
    page = open_page(
        browser,
        serve(
            leaf_page("a choice", f"<div>{body}</div>", layout=None),
            events=[_comment_on("o")],
        ),
    )
    row = page.locator('.lf-margin-cluster[data-lf-margin-for="o"]')
    expect(row).to_have_attribute("data-lf-place", "pin")
    margins_laid_out(page)
    reading = pin_reading(page, "o")
    cards = page.locator("lf-option").evaluate_all(
        """(cards) => {
          const edges = ({left, top, right, bottom}) => ({left, top, right, bottom});
          return cards.map((card) => edges(card.getBoundingClientRect()));
        }"""
    )
    assert reading["entries"], reading
    for entry in reading["entries"]:
        assert not any(_meets(entry, card) for card in cards), (reading, cards)
    assert pin_distance(reading["carrier"], reading["parts"]) <= 12, reading


def test_an_option_s_key_moves_no_pin_and_stands_under_none(browser, serve):
    """An option card draws its key in the seat of its own mark (options-drawn.css),
    which a pin keeps clear of as a control, so the keys showing as focus enters the
    options leave every pin where it stood and under none of them. Read as cover, a
    shown key would move each pin beside the options a few pixels whenever focus
    entered or left them."""
    options = "".join(
        f'<lf-option id="c-{n}" label="Option {n}"><strong>Option {n}</strong> what choosing it does.</lf-option>'
        for n in range(1, 5)
    )
    body = f'<lf-group id="q" label="Which way?"><h2 id="q-h">Which way?</h2><lf-options id="c">{options}</lf-options></lf-group>'
    comments = [_comment_on(f"c-{n}") for n in range(1, 5)]
    page = open_page(
        browser,
        serve(
            leaf_page("keys beside pins", f"<div>{body}</div>", layout=None),
            events=comments,
        ),
    )
    resized(page, 1440, 900)
    margins_laid_out(page)
    targets = [f"c-{n}" for n in range(1, 5)]
    for target in targets:
        row = page.locator(f'.lf-margin-cluster[data-lf-margin-for="{target}"]')
        expect(row).to_have_attribute("data-lf-place", "pin")
    before = [pin_reading(page, target)["entries"] for target in targets]
    page.locator("#c-1 .lf-pick").focus()
    keys = page.locator("#c .lf-key-badge:not(:empty)")
    expect(keys.first).to_be_visible()
    margins_laid_out(page)
    after = [pin_reading(page, target)["entries"] for target in targets]
    assert after == before
    shown = keys.evaluate_all(
        """(keys) => keys.map((key) => {
          const {left, top, right, bottom} = key.getBoundingClientRect();
          return {left, top, right, bottom};
        })"""
    )
    assert shown
    for entry in (entry for entries in after for entry in entries):
        assert not any(_meets(entry, key) for key in shown), (entry, shown)


def test_a_control_an_authored_anchor_name_moves_into_a_pin_s_seat_moves_the_pin(
    browser, serve
):
    """A page script can hand an anchor name from one box to another of the same size,
    which carries a button positioned by that name onto the pin by a paragraph and
    resizes nothing. The margin hears the author's write, as it hears any other restyle,
    and seats the pin clear of the button; only the runtime's own anchor names are paint
    it does not hear."""
    body = (
        '<div id="here" style="width: 32rem"><p id="t">A paragraph with a comment '
        "on it, which the pin stands beside at its top right corner.</p></div>"
        '<div id="there" style="width: 32rem; height: 3rem; margin-top: 30rem; '
        'anchor-name: --spot"></div>'
        '<button id="act" style="position: absolute; position-anchor: --spot; '
        'top: anchor(top); left: anchor(right); width: 8rem; height: 2.5rem">Act</button>'
    )
    page = open_page(
        browser,
        serve(
            leaf_page("a moved anchor", f"<div>{body}</div>", layout=None),
            events=[_comment_on("t")],
        ),
    )
    resized(page, 1440, 900)
    margins_laid_out(page)
    expect(
        page.locator('.lf-margin-cluster[data-lf-margin-for="t"]')
    ).to_have_attribute("data-lf-place", "pin")
    page.evaluate(
        """() => {
          document.getElementById('there').style.anchorName = 'none';
          document.getElementById('here').style.anchorName = '--spot';
        }"""
    )
    page.wait_for_function(
        """() => {
          const act = document.getElementById('act').getBoundingClientRect();
          const here = document.getElementById('here').getBoundingClientRect();
          if (Math.abs(act.top - here.top) > 1) return false;
          const row = document.querySelector('[data-lf-margin-for="t"]');
          return [...row.querySelectorAll('.lf-margin-entry')]
            .filter((entry) => entry.checkVisibility())
            .every((entry) => {
              const b = entry.getBoundingClientRect();
              return b.right <= act.left || act.right <= b.left
                || b.bottom <= act.top || act.bottom <= b.top;
            });
        }""",
    )


# Ways a page's own code can move a button onto the pin by `#t` in reaction to the trace
# a margin entry draws on `#a`, each changing no box's size: a restyle, a class whose
# words a no-break space runs together so a rule stops matching, and an anchor name
# handed to a box standing on the pin.
REACTIONS = {
    "style": "act.style.translate = 'none';",
    "class": "act.className = 'off\\u00a0away';",
    "anchor-name": (
        "document.getElementById('there').style.anchorName = 'none';"
        "document.getElementById('spot').style.anchorName = '--spot';"
    ),
}


@pytest.mark.parametrize("reaction", REACTIONS)
def test_a_page_s_reaction_to_a_runtime_mark_moves_a_pin_clear(
    browser, serve, reaction
):
    """The runtime draws its marks in attributes of its own, which the margin does not
    hear, but a page's code can react to one at once, in the same task, with a change
    of its own that moves a button onto a pin. The margin hears that change as any other
    and seats the pin clear of the button."""
    body = (
        '<lf-test-reactor id="a"><p>A paragraph whose margin entry the pointer rests '
        "on.</p></lf-test-reactor>"
        '<p id="t">Another paragraph, with a pin at its top right corner.</p>'
        '<div id="there" style="height: 2rem; margin-top: 40rem; anchor-name: --spot"></div>'
        '<div id="spot" style="position: absolute; width: 1px; height: 1px"></div>'
        "<style>lf-test-reactor { display: block; } .away { translate: 0 60rem; }"
        "#act { position: absolute; width: 8rem; height: 2.5rem; }"
        "#act.anchored { position-anchor: --spot; top: anchor(top); left: anchor(left); }"
        "</style>"
    )
    button = (
        '<button id="act" class="anchored">Act</button>'
        if reaction == "anchor-name"
        else '<button id="act" class="off away"'
        + (' style="translate: 0 60rem"' if reaction == "style" else "")
        + ">Act</button>"
    )
    reactor = (
        "import { Component, Effect, Html, Mount, Schema } from '/vendor/effect-ui.js';\n"
        "import { defineWidget, drawAuthored, drawRoot, widgetProps } from '/runtime/effect-widget.js';\n"
        "const WatchPointed = Mount.make('test/ReactorWatch', { args: {} }, (host) =>\n"
        "  Effect.acquireRelease(\n"
        "    Effect.sync(() => {\n"
        "      const observer = new MutationObserver(() => {\n"
        "        if (!(host.getAttribute('data-lf-mark') ?? '').split(' ').includes('hover')) return;\n"
        "        const act = document.getElementById('act');\n"
        f"        {REACTIONS[reaction]}\n"
        "      });\n"
        "      observer.observe(host, { attributes: true, attributeFilter: ['data-lf-mark'] });\n"
        "      return observer;\n"
        "    }),\n"
        "    (observer) => Effect.sync(() => observer.disconnect()),\n"
        "  ).pipe(Effect.as(Component.noop)),\n"
        ");\n"
        "const Reactor = Html.component({\n"
        "  name: 'TestReactor',\n"
        "  props: Schema.Struct(widgetProps),\n"
        "  model: Schema.Null,\n"
        "  message: Schema.Never,\n"
        "}).make({\n"
        "  init: () => null,\n"
        "  update: {},\n"
        "  view: (h) => drawRoot(h, (root) => root.onMount(WatchPointed({})).children(drawAuthored(h, h.props.children ?? []))),\n"
        "});\n"
        "export default defineWidget('lf-test-reactor', Reactor);\n"
    )
    page = open_page(
        browser,
        serve(
            leaf_page("a reaction", f"<div>{body}{button}</div>", layout=None),
            events=[_comment_on("a"), _comment_on("t")],
            layer_registry={
                "lf-test-reactor": element_declaration("lf-test-reactor", upgrade=True)
            },
            layer_widgets={"lf-test-reactor.js": reactor},
        ),
    )
    resized(page, 1440, 900)
    margins_laid_out(page)
    for target in ("a", "t"):
        expect(
            page.locator(f'.lf-margin-cluster[data-lf-margin-for="{target}"]')
        ).to_have_attribute("data-lf-place", "pin")
    # The button, and the box an anchor name can carry it to, wait over the pin by `#t`,
    # kept off it by the translation, the class or the anchor name the reaction changes.
    # Both boxes are absolute under a static body, so they sit in the initial containing
    # block at the document's origin; `offsetParent` names the body, whose collapsed
    # margin would lift the button onto `#a`'s pin too and move it from the pointer.
    page.evaluate(
        """(id) => {
          const pin = document.querySelector('[data-lf-margin-for="t"] .lf-margin-entry')
            .getBoundingClientRect();
          const box = document.getElementById(id);
          box.style.left = `${pin.left + scrollX - 8}px`;
          box.style.top = `${pin.top + scrollY - 4}px`;
        }""",
        "spot" if reaction == "anchor-name" else "act",
    )
    margins_laid_out(page)
    page.locator('[data-lf-margin-for="a"] .lf-margin-marker').hover()
    expect(page.locator("#a")).to_have_attribute(
        "data-lf-mark", re.compile(r"\bhover\b")
    )
    page.wait_for_function(
        """() => {
          const act = document.getElementById('act').getBoundingClientRect();
          const pin = document.querySelector('[data-lf-margin-for="t"] .lf-margin-entry');
          const here = document.getElementById('t').getBoundingClientRect();
          if (act.top > here.bottom + 40) return false;
          const b = pin.getBoundingClientRect();
          return b.right <= act.left || act.right <= b.left
            || b.bottom <= act.top || act.bottom <= b.top;
        }""",
    )


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_distant_pin_keeps_a_new_control_reachable_on_arrival(
    request, serve, engine, subtests
):
    """A style change can leave a distant pin over a new control. Its seat is read
    before the first paint at a jump, while the wheel brings it near from above,
    and once the script that returns offscreen focus ends, when the margin hears the
    arrival (dom/focus.js, `onCurrentLocation`). A pointer at the jump's landing point
    holds no stale seat."""
    arrivals = ("focus", "jump", "wheel")
    body = (
        "<h1>Distant pins</h1>"
        + "".join(
            '<div style="height: 3600px"></div><section style="position: relative">'
            '<div style="position: absolute; inset: 0">'
            '<button hidden style="position: absolute; margin: 0">New control</button>'
            f'</div><p id="{arrival}">Words the comment is about.</p></section>'
            for arrival in arrivals
        )
        + '<div style="height: 2400px"></div>'
    )
    browser = request.getfixturevalue(engine)
    page = open_page(
        browser,
        serve(
            leaf_page("Distant pins", body),
            events=[_comment_on(at) for at in arrivals],
        ),
        context=browser.new_context(viewport={"width": 390, "height": 850}),
    )
    margins_laid_out(page)
    read_seat = """(marker, id) => {
        const target = document.getElementById(id);
        const control = target.parentElement.querySelector('button');
        const box = control.getBoundingClientRect();
        return {
          seat: marker.getBoundingClientRect().toJSON(),
          control: box.toJSON(),
          target: target.getBoundingClientRect().toJSON(),
          focused: marker.matches(':focus'), scroll: scrollY,
          shown: marker.checkVisibility() && control.checkVisibility(),
          pressable: control === document.elementFromPoint(
            box.left + box.width / 2, box.top + box.height / 2),
        };
    }"""
    for arrival in arrivals:
        with subtests.test(arrival=arrival):
            row = page.locator(f'[data-lf-margin-for="{arrival}"]')
            assert row.count() == 1
            assert row.get_attribute("data-lf-place") == "pin"
            marker = row.locator(".lf-margin-marker")
            if arrival == "wheel":
                marker.evaluate("""marker => scrollTo({
                  top: marker.getBoundingClientRect().bottom + scrollY + innerHeight + 140,
                  behavior: 'instant',
                })""")
                rendered(page)
            old = marker.evaluate(
                """(marker, id) => {
                  const button = document.getElementById(id).parentElement
                    .querySelector('button');
                  const box = marker.getBoundingClientRect();
                  const holder = button.parentElement.getBoundingClientRect();
                  Object.assign(button.style, {
                    left: `${box.left - holder.left - 8}px`,
                    top: `${box.top - holder.top - 4}px`,
                    width: `${box.width + 16}px`, height: `${box.height + 8}px`,
                  });
                  button.hidden = false;
                  return {seat: box.toJSON(), control: button.getBoundingClientRect().toJSON(),
                    scroll: scrollY, window: innerHeight};
                }""",
                arrival,
            )
            if arrival == "wheel":
                assert old["seat"]["bottom"] < -old["window"], old
            else:
                assert old["seat"]["top"] > 2 * old["window"], old
            assert _meets(old["seat"], old["control"]), old
            rendered(page)
            if arrival == "wheel":
                page.mouse.move(40, 300)
                # One step brings both controls into reach while they are still
                # offscreen. Take a new reading after each wheel step.
                approached = False
                for _ in range(6):
                    page.evaluate("""() => {
                      window.pinWheelMoved = false;
                      document.addEventListener('scroll', () => {
                        window.pinWheelMoved = true;
                      }, {once: true});
                    }""")
                    page.mouse.wheel(0, -260)
                    page.wait_for_function("() => window.pinWheelMoved")
                    rendered(page)
                    read = marker.evaluate(read_seat, arrival)
                    if -old["window"] < read["control"]["bottom"] < 0:
                        assert read["seat"]["bottom"] < 0, read
                        assert not _meets(read["seat"], read["control"]), read
                        approached = True
                    if read["pressable"]:
                        break
                assert approached, read
            else:
                if arrival == "jump":
                    page.mouse.move(old["seat"]["left"] + old["seat"]["width"] / 2, 220)
                # The page hears a script's jump in the next rendering update's scroll
                # step and schedules layout for that same frame's callbacks, before paint.
                read = marker.evaluate(
                    f"""async (marker, {{id, top}}) => {{
                      let sameFrame;
                      if (id === 'focus') {{
                        marker.focus({{preventScroll: true}});
                        await Promise.resolve();
                      }} else {{
                        let frame;
                        requestAnimationFrame((time) => {{ frame = time; }});
                        scrollTo({{top, behavior: 'instant'}});
                        const afterLayout = await new Promise((done) =>
                          document.addEventListener(
                            'scroll',
                            () => requestAnimationFrame(done),
                            {{once: true}},
                          ),
                        );
                        sameFrame = afterLayout === frame;
                      }}
                      return {{...({read_seat})(marker, id), sameFrame}};
                    }}""",
                    {
                        "id": arrival,
                        "top": old["seat"]["top"]
                        + old["scroll"]
                        + old["seat"]["height"] / 2
                        - 220,
                    },
                )
            assert read["shown"] and not _meets(read["seat"], read["control"]), read
            assert pin_distance(read["seat"], [read["target"]]) <= 12, read
            if arrival == "focus":
                assert read["focused"] and read["scroll"] == old["scroll"], read
            else:
                assert read["pressable"], read
                if arrival == "jump":
                    assert read["sameFrame"], read


# A widget that draws in a shadow root of its own, its words shown through the root's slot.
SHADOWED = """
import { Component, Effect, Html, Mount, Schema } from '/vendor/effect-ui.js';
import { defineWidget, drawAuthored, widgetProps, drawRoot } from '/runtime/effect-widget.js';

const AttachSlot = Mount.make(
  'test/ShadowedSlot',
  { args: {} },
  (host) =>
    Effect.sync(() => {
      if (!host.shadowRoot)
        host.attachShadow({ mode: 'open' }).append(document.createElement('slot'));
      return Component.noop;
    }),
);

const Shadowed = Html.component({
  name: 'TestShadowed',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.onMount(AttachSlot({})).children(drawAuthored(h, h.props.children ?? []))),
});

export default defineWidget('lf-test-shadowed', Shadowed);
"""


def test_a_pin_keeps_off_a_control_its_targets_own_shadow_tree_gains(browser, serve):
    """A widget that draws in a shadow root of its own can add a control under its pin
    without changing its size, so no resize tells the margin. The pin still moves off
    the control, which a press must reach."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "a shadow tree",
                '<div><lf-test-shadowed id="w" style="display: block; position: relative">'
                "<p>Words beside the controls its root draws.</p></lf-test-shadowed></div>",
                layout=None,
            ),
            events=[_comment_on("w")],
            layer_registry={
                "lf-test-shadowed": {
                    **element_declaration("lf-test-shadowed", upgrade=True),
                    "shadow": True,
                }
            },
            layer_widgets={"lf-test-shadowed.js": SHADOWED},
        ),
    )
    resized(page, 1440, 900)
    margins_laid_out(page)
    row = page.locator('.lf-margin-cluster[data-lf-margin-for="w"]')
    expect(row).to_have_attribute("data-lf-place", "pin")
    pin = row.bounding_box()
    page.locator("#w").evaluate(
        """(host, pin) => {
          const box = host.getBoundingClientRect();
          const button = document.createElement('button');
          button.id = 'gained';
          button.textContent = 'Gained';
          Object.assign(button.style, {
            position: 'absolute', margin: '0', left: `${pin.x - box.left}px`,
            top: `${pin.y - box.top}px`, width: `${pin.width}px`,
            height: `${pin.height}px`,
          });
          host.shadowRoot.append(button);
        }""",
        pin,
    )
    page.wait_for_function(
        """() => {
          const pin = document.querySelector(
            '.lf-margin-cluster[data-lf-margin-for="w"]',
          ).getBoundingClientRect();
          const button = document.getElementById('w').shadowRoot
            .getElementById('gained').getBoundingClientRect();
          return pin.right <= button.left || button.right <= pin.left
            || pin.bottom <= button.top || button.bottom <= pin.top;
        }"""
    )


def test_a_pin_on_a_contents_target_stands_at_its_last_part(browser, serve):
    """A `display: contents` target anchors through its first shown part, but its pin
    stands at the top-right corner of every part together, and shows while they do. The
    card it opens follows descendant visibility alone, without a resize or render
    request to wake it, and keeps the reply being written."""
    source = leaf_page(
        "a contents target",
        '<div><h1 id="t">Pair</h1>'
        '<div style="display: flex; gap: 24px; max-inline-size: 48rem">'
        '<div id="pair" style="display: contents">'
        '<p style="flex: 1">The first half.</p><p style="flex: 1">The second half.</p>'
        "</div></div></div>",
        layout=None,
    )
    page = open_page(browser, serve(source, events=[_comment_on("pair")]))
    resized(page, 1440, 900)
    margins_laid_out(page)
    row = page.locator('.lf-margin-cluster[data-lf-margin-for="pair"]')
    expect(row).to_have_attribute("data-lf-place", "pin")
    expect(row).to_be_visible()
    row_box = row.bounding_box()
    second = page.locator("#pair > p").nth(1).bounding_box()
    right = second["x"] + second["width"]
    assert right <= row_box["x"] <= right + 8, (row_box, second)
    marker = row.get_by_role("button", name=re.compile(r"^Thread,"))
    marker.click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    expect(preview.locator(".lf-margin-thread leaf-text")).to_be_focused()

    reply = text_field(preview, name="Reply", exact=True)
    reply.click()
    expect(reply).to_be_focused()
    words = "A reply stays while its display contents subject returns."
    write(reply, words)
    expect(reply).to_have_js_property("value", words)

    page.locator("#pair").evaluate("el => el.style.visibility='hidden'")
    expect(preview).to_be_hidden()
    page.locator("#pair").evaluate("el => el.style.visibility='visible'")
    expect(preview).to_be_visible()
    expect(reply).to_be_focused()
    expect(reply).to_have_js_property("value", words)


# A canvas of fixed size on a root that does not scroll: a window shortened to cut
# through the target's pin resizes no box the margin watches.
FIXED_CANVAS = """<!doctype html>
<html lang="en"><head><title>Canvas</title>
<style>html { overflow: hidden } main { position: relative; width: 600px; height: 1000px }</style>
</head><body data-rail="none"><main>
<p id="target" style="position: absolute; top: 700px; left: 40px; width: 300px; margin: 0">
A label on the canvas.</p>
</main></body></html>
"""


def test_a_pin_stays_inside_a_window_that_shrinks_around_a_fixed_canvas(browser, serve):
    """Where the root does not scroll, the window bounds a pin's seat. Shortening the
    window resizes no box the margin watches, so the margin seats its pins again for
    the window's own resize, keeping the pin inside what the window shows."""
    page = open_page(browser, serve(FIXED_CANVAS, events=[_comment_on("target")]))
    resized(page, 900, 900)
    margins_laid_out(page)
    pin = page.locator('[data-lf-margin-for="target"]')
    expect(pin).to_be_visible()
    assert pin.evaluate("pin => pin.getBoundingClientRect().bottom") > 720
    resized(page, 900, 720)
    rendered(page)
    assert pin.evaluate("pin => pin.getBoundingClientRect().bottom") <= 720


def test_a_finger_hides_the_annotations_and_opens_a_pin_by_its_reach(browser, serve):
    """A phone has no `g H` to press, so the leaf's menu holds the same toggle under
    Annotate: the pin goes, no box of the page moves, and the row's word turns to the way
    back."""
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(
        browser, serve(PANEL_PAGE, events=[_comment_on("lede")]), context=context
    )
    margins_laid_out(page)
    pin = page.locator('.lf-margin-cluster[data-lf-margin-for="lede"]')
    expect(pin).to_have_attribute("data-lf-place", "pin")
    expect(pin).to_be_visible()
    boxes = """() => [...document.querySelectorAll('main, main *')].map(el => {
      const b = el.getBoundingClientRect();
      return [b.left, b.top, b.width, b.height].map(Math.round).join(',');
    })"""
    before = page.evaluate(boxes)

    toggle = panel_control(page, "command:annotations.toggle", at="annotate")
    expect(toggle).to_contain_text("Hide annotations")
    press_visible(page, toggle, touch=True)
    expect(page.locator(PANEL)).not_to_have_attribute("data-lf-open", re.compile("."))
    expect(page.locator(CHROME_ROOT)).to_have_attribute(
        "data-lf-annotations-hidden", ""
    )
    expect(pin).to_be_hidden()
    margins_laid_out(page)
    assert page.evaluate(boxes) == before, "hiding the annotations moved the page"

    toggle = panel_control(page, "command:annotations.toggle", at="annotate")
    expect(toggle).to_contain_text("Show annotations")
    press_visible(page, toggle, touch=True)
    expect(page.locator(CHROME_ROOT)).not_to_have_attribute(
        "data-lf-annotations-hidden", re.compile(".*")
    )
    expect(pin).to_be_visible()

    marker = pin.get_by_role("button", name=re.compile(r"^Thread,"))
    marker.scroll_into_view_if_needed()
    box = marker.bounding_box()
    assert box["width"] == box["height"] == 26
    # The 44px target surrounds the small paper face, including its outer corners.
    assert marker.evaluate("""el => {
      const {left, top} = el.getBoundingClientRect();
      return [-8, 34].every(x => [-8, 34].every(y =>
        el.contains(document.elementFromPoint(left + x, top + y))));
    }""")
    page.touchscreen.tap(box["x"] - 8, box["y"] + 13)
    expect(page.get_by_text("A comment on this.", exact=True).first).to_be_visible()


def test_status_only_markers_draw_in_the_rail_and_stay_omitted_off_rail(browser, serve):
    """Status-only rows (`On Me`, `Queued`, `Delivered`, `Stale`, `Working`) draw in the
    open desktop right rail and are withheld whenever a row would fall back to pinning
    off-rail (phone, narrow viewports, workspaces), while comment pins keep drawing with
    a 26px face inside a 44px touch reach clear of copy."""
    source = leaf_page(
        "Incident decision",
        '<section style="border:1.5px solid var(--lf-warn);border-radius:10px;padding:12px 16px">'
        '<lf-group id="eu-west-ask">'
        '<h2 style="margin:0;font-size:1.1rem;line-height:1.25">Handle eu-west?</h2>'
        '<div style="border:1px solid var(--lf-rule);border-radius:6px;padding:8px 12px;margin-bottom:10px">'
        '<p id="rc" style="margin:0;font-size:0.875rem;line-height:1.4">'
        "<strong>Root cause:</strong> Only <code>eu-west</code> is affected — 92% of its errors "
        "are HTTP 504 timeouts from cart-service talking to Adyen EU.</p></div>"
        '<lf-options id="eu-west-choice">'
        '<lf-option id="opt-rollback" recommended>Roll back to 4.11</lf-option>'
        '<lf-option id="opt-drain">Drain eu-west traffic</lf-option>'
        "</lf-options></lf-group></section>"
        '<p id="note" style="margin:8px 0 0">Following section with latency percentiles.</p>',
    )
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(
        browser,
        serve(source, events=[_comment_on("note")], reading=False),
        context=context,
    )
    margins_laid_out(page)
    ask_row = page.locator('.lf-margin-cluster[data-lf-margin-for="eu-west-ask"]')
    note_row = page.locator('.lf-margin-cluster[data-lf-margin-for="note"]')
    # Off-rail on a phone: status-only On Me is withheld; comment pin stays visible.
    expect(ask_row).to_be_hidden()
    expect(note_row).to_have_attribute("data-lf-place", "pin")
    expect(note_row).to_be_visible()
    reading = pin_reading(page, "note")
    (entry,) = reading["entries"]
    assert entry["bottom"] - entry["top"] <= 28, entry
    assert reading["carrier"]["bottom"] - reading["carrier"]["top"] >= 44, reading
    assert not [word for word in reading["words"] if _meets(word, entry)], reading
    # Answering on a phone keeps the Queued status omitted off-rail too.
    page.locator("#opt-rollback .lf-pick").click()
    margins_laid_out(page)
    expect(ask_row).to_be_hidden()
    # Widening to desktop with an open right rail reveals the status marker in the rail.
    resized(page, 1440, 900)
    margins_laid_out(page)
    expect(ask_row).to_have_attribute("data-lf-place", "rail")
    expect(ask_row).to_be_visible()
    expect(ask_row.locator('.lf-margin-marker[data-lf-kinds="sent"]')).to_be_visible()


FOOTER_QUESTION_PAGE = leaf_page(
    "an Ask in a pane's footer",
    """
  <div id="ask-split">
    <lf-pane id="ask-pane" label="Summary">
      <div id="ask-body">
        <p>The change, summarised in a paragraph long enough to read as one.</p>
        <div style="height: 1200px"></div>
        <lf-group id="body-ask" label="Which follow-up comes first?">
          <h3 id="body-ask-h">Which follow-up comes first?</h3>
          <lf-options id="body-choice">
            <lf-option id="body-bench">Benchmark selected-row demand</lf-option>
            <lf-option id="body-dryrun">Close the dry-run gap</lf-option>
          </lf-options>
        </lf-group>
        <div style="height: 1200px"></div>
      </div>
      <footer>
        <lf-group id="foot-ask" label="Merge this revision?">
          <h3 id="foot-ask-h">Merge this revision?</h3>
          <lf-options id="foot-choice">
            <lf-option id="foot-approve">Approve and merge</lf-option>
            <lf-option id="foot-hold">Hold for the benchmark</lf-option>
          </lf-options>
        </lf-group>
      </footer>
    </lf-pane>
    <lf-pane id="ask-other" label="Notes"><div><p>Notes.</p></div></lf-pane>
  </div>
""",
    head=regions_side_by_side("ask-split"),
    layout="workspace",
)


def test_a_pin_keeps_clear_only_of_controls_the_user_can_see(browser, serve):
    """A pin goes below a control of the page level with it rather than take its
    presses. Were the controls read at their whole boxes, a body question's controls
    scrolled behind the pane's footer, where nobody can see or press them, would push
    the footer heading's comment pin below the heading it stands beside."""
    page = open_page(
        browser,
        serve(
            FOOTER_QUESTION_PAGE,
            events=[_comment_on("body-ask-h"), _comment_on("foot-ask-h")],
        ),
    )
    resized(page, 1440, 900)
    pane_scroll_behavior(page, page.locator("#ask-pane"), "bounded")
    # Scroll the body until its question's last control, Add's submit at the question's right
    # edge where a pin stands, is behind the footer question's heading, with the body question's heading in
    # view.
    page.evaluate(
        """() => {
          const body = document.getElementById('ask-body');
          const control = document.querySelector('#body-choice .lf-compose-submit').getBoundingClientRect();
          const heading = document.querySelector('#foot-ask > h3').getBoundingClientRect();
          body.scrollTop += control.top - heading.top - 2;
        }"""
    )
    margins_laid_out(page)
    expect(
        page.locator('[data-lf-margin-for="body-ask-h"] .lf-margin-marker')
    ).to_be_visible()
    marker = page.locator('[data-lf-margin-for="foot-ask-h"] .lf-margin-marker')
    expect(marker).to_be_visible()
    tops = page.evaluate(
        """() => {
          const hidden = document.querySelector('#body-choice .lf-compose-submit').getBoundingClientRect();
          const foot = document.querySelector('#ask-pane > footer').getBoundingClientRect();
          return {
            hiddenTop: hidden.top, footTop: foot.top,
            heading: document.querySelector('#foot-ask > h3').getBoundingClientRect().top,
            marker: document.querySelector('[data-lf-margin-for="foot-ask-h"] .lf-margin-marker')
              .getBoundingClientRect().top,
          };
        }"""
    )
    assert tops["hiddenTop"] > tops["footTop"], tops
    assert tops["marker"] == pytest.approx(tops["heading"], abs=2), tops


def test_a_pin_keeps_clear_of_controls_slotted_into_its_reading_region(browser, serve):
    """A native control in a slotted target takes presses before the target's overlay
    comment pin."""
    source = leaf_page(
        "A slotted Ask",
        '<div><h1>Reading region</h1><div id="reader-host">'
        '<section id="slotted-ask">'
        '<h3 id="slotted-ask-h">Which channel?</h3>'
        '<button id="ask-help" style="position:absolute; top:0; right:0; '
        'width:120px; height:44px">Explain channels</button>'
        '<lf-group id="slotted-group" label="Which channel?">'
        '<lf-options id="channel"><lf-option id="email">Email</lf-option>'
        '<lf-option id="chat">Chat</lf-option></lf-options></lf-group>'
        "</section></div></div>",
        head="<style>#slotted-ask { position:relative; height:180px; margin:0; }</style>",
        layout=None,
    )
    page = open_page(browser, serve(source, events=[_comment_on("slotted-ask")]))
    page.evaluate("""async () => {
      const [{Effect, Mount}, {ReadingRegion}] = await Promise.all([
        import('/vendor/effect-ui.js'), import('/runtime/readings/reading-regions.js')]);
      const host = document.getElementById('reader-host');
      const root = host.attachShadow({mode:'open'});
      root.innerHTML = '<section data-lf-scroll="reader" style="height:240px; overflow:auto">'
        + '<slot></slot><div style="height:400px"></div></section>';
      host.setAttribute('data-lf-scroll-host', 'reader');
      // Leaf hears a shadow root whose host has said `lf-connect`.
      host.dispatchEvent(
        new CustomEvent('lf-connect', {bubbles: true, composed: true, cancelable: true}));
      // The reader's region, as `asReadingRegion` marks the box it scrolls and mounts it.
      Effect.runFork(Mount.run(ReadingRegion, {
        node: root.firstElementChild, args: {name: 'reader'}, send: () => Effect.void,
      }).pipe(Effect.scoped));
      document.getElementById('ask-help').addEventListener('click', event => {
        event.currentTarget.textContent = 'Channel explanation';
      });
    }""")
    margins_laid_out(page)
    row = page.locator('[data-lf-margin-for="slotted-ask"]')
    expect(row).to_have_attribute("data-lf-place", "pin")
    expect(row).to_be_visible()
    reading = page.evaluate("""() => {
      const edges = ({left, top, right, bottom}) => ({left, top, right, bottom});
      const row = document.querySelector('[data-lf-margin-for="slotted-ask"]');
      return {
        controls: [...row.querySelectorAll('.lf-margin-entry')]
          .filter(node => node.checkVisibility()).map(node => edges(node.getBoundingClientRect())),
        help: edges(document.getElementById('ask-help').getBoundingClientRect()),
      };
    }""")
    assert reading["controls"], reading
    assert not any(
        _meets(control, reading["help"]) for control in reading["controls"]
    ), reading
    page.get_by_role("button", name="Explain channels", exact=True).click()
    expect(page.locator("#ask-help")).to_have_text("Channel explanation")


@pytest.mark.watch_shifts
def test_a_pin_by_a_card_full_of_controls_stands_on_it_clear_of_them(browser, serve):
    """Cards that run edge to edge, each a tinted header with Action at its right, leave
    a pin no clear seat by the second card: the window's edge, the first card's Action
    above, and the second's own Action in its corner. The pin stays on its card, slid
    left along the header past Action, so the comment still reads as the card's and
    every Action still takes a press."""
    cards = "".join(
        f'<section id="card{i}" style="border:1px solid var(--lf-rule);'
        'background:var(--lf-card);margin:0;height:44px">'
        '<div style="background:var(--lf-chip);height:44px">'
        f'<button id="action{i}" style="float:right" '
        "onclick=\"this.textContent='Opened'\">Action</button></div></section>"
        for i in range(12)
    )
    url = serve(
        leaf_page(
            "Pin controls",
            "<h1>Pin controls</h1>" + cards,
            head="<style>body { margin: 0 } main { padding-block: 28px 72px }</style>",
            layout=None,
        )
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Can we inspect the source here?",
            "anchor": {"element": "card1"},
        },
    )
    context = browser.new_context(
        viewport={"width": 360, "height": 800}, has_touch=True, is_mobile=True
    )
    page = open_page(browser, url, context=context)
    margins_laid_out(page)
    marker = page.locator('[data-lf-margin-for="card1"]')
    expect(marker).to_be_visible()
    pin = marker.bounding_box()
    card = page.locator("#card1").bounding_box()
    action = page.locator("#action1").bounding_box()
    assert card["x"] <= pin["x"] and pin["x"] + pin["width"] <= action["x"], (
        pin,
        action,
    )
    assert card["y"] <= pin["y"] < card["y"] + card["height"], (pin, card)
    for identity in ("#action0", "#action1", "#action11"):
        action = page.locator(identity)
        action.tap()
        expect(action).to_have_text("Opened")


@pytest.mark.parametrize("viewport", pin_cases.VIEWPORTS)
def test_each_pin_case_seats_its_pins_by_their_targets_clear_of_what_they_hide(
    browser, serve, viewport
):
    """Every case of `leaf-dev placement pins`, ordinary and pathological, seats each pin by its
    target over no words, control or drawing, inside the window and clear of the other
    pins, except where the case accepts a fault and says why. A placement the gallery
    shows wrong becomes a case there, and so a failure here."""
    window = WINDOWS[viewport]
    width, height = window.size
    context = browser.new_context(
        viewport={"width": width, "height": height},
        has_touch=window.touch,
        is_mobile=window.touch,
    )
    page = open_page(
        browser, serve(pin_cases.source(), events=pin_cases.events()), context=context
    )
    margins_laid_out(page)
    found = {
        case.name: pin_cases.unaccepted(case, pin_cases.read(page, case), viewport)
        for case in pin_cases.CASES
    }
    assert not {name: faults for name, faults in found.items() if faults}


def test_pin_cover_leaves_hidden_panel_contents_unmeasured(browser, serve):
    """A full-width hidden panel in the pin's band must not cost descendant layout."""
    source = leaf_page(
        "Hidden cover",
        '<div id="subject" style="position:relative"><section hidden="until-found" style="position:absolute;inset:0">'
        "Hidden text.<div data-cover-probe><p>Hidden words beside the pin.</p></div>"
        "</section><h1>Shown title</h1></div>",
        layout=None,
    )
    page = open_page(
        browser,
        serve(source, events=[_comment_on("subject")]),
        init_script="""(() => {
          window.hiddenCoverReads = [];
          const ranges = Range.prototype.getClientRects;
          Range.prototype.getClientRects = function (...args) {
            if (this.startContainer.parentElement?.closest('[hidden="until-found"]') &&
                /(margin-layout|pin-seating)/.test(new Error().stack)) hiddenCoverReads.push('text');
            return ranges.apply(this, args);
          };
          const rect = Element.prototype.getBoundingClientRect;
          Element.prototype.getBoundingClientRect = function (...args) {
            if (this.hasAttribute('data-cover-probe') &&
                /(margin-layout|pin-seating)/.test(new Error().stack)) hiddenCoverReads.push('rect');
            return rect.apply(this, args);
          };
        })()""",
    )
    margins_laid_out(page)
    expect(
        page.locator('.lf-margin-cluster[data-lf-margin-for="subject"]')
    ).to_have_attribute("data-lf-place", "pin")
    assert page.evaluate("hiddenCoverReads") == []


def test_a_pin_keeps_clear_of_a_controls_focus_box_face(browser, serve):
    """A comment pin on an `lf-options` in a workspace pane keeps off every `lf-option`
    tile's full clickable face (`data-lf-focus-face`), rather than sliding past the tiny
    checkbox mark and landing inside an option tile."""
    source = leaf_page(
        "Workspace choice pin",
        '<div id="split">'
        '<lf-pane id="side" label="List"><div><p>Item 1</p></div></lf-pane>'
        '<lf-pane id="detail" label="Detail"><div id="detail-body">'
        "<h2>Ticket</h2><p>Summary of the ticket.</p>"
        '<lf-group id="ticket-ask" label="Record disposition">'
        '<h3 id="ticket-ask-h">Record disposition</h3>'
        '<lf-options id="ticket-choice" across closed>'
        '<lf-option id="opt-refund">Refund</lf-option>'
        '<lf-option id="opt-fix" recommended>Fix</lf-option>'
        '<lf-option id="opt-escalate">Escalate</lf-option>'
        '<lf-option id="opt-close">Close</lf-option>'
        '</lf-options><lf-options id="ticket-notify" across closed>'
        '<lf-option id="opt-notify-yes">Notify</lf-option>'
        '<lf-option id="opt-notify-no">Silent</lf-option></lf-options></lf-group></div></lf-pane></div>',
        head=regions_side_by_side("split"),
        layout="workspace",
    )
    page = open_page(browser, serve(source, events=[_comment_on("ticket-choice")]))
    resized(page, 1280, 800)
    pin = page.locator('.lf-margin-cluster[data-lf-margin-for="ticket-choice"]')
    expect(pin).to_have_attribute("data-lf-place", "pin")
    expect(pin).to_be_visible()
    margins_laid_out(page)
    reading = page.evaluate("""() => {
      const box = (el) => {
        const r = el.getBoundingClientRect();
        return {left: r.left, top: r.top, right: r.right, bottom: r.bottom};
      };
      return {
        pin: box(document.querySelector('.lf-margin-cluster[data-lf-margin-for="ticket-choice"]')),
        options: [...document.querySelectorAll('#ticket-choice lf-option')].map(o => ({id: o.id, box: box(o)})),
      };
    }""")
    for option in reading["options"]:
        assert not _meets(reading["pin"], option["box"]), (reading["pin"], option)


def test_a_group_question_keeps_its_queued_receipt_on_the_group_in_the_rail_and_omits_it_off_rail(
    browser, serve
):
    """When a single question lives in an `lf-group`, answering it replaces the group's
    On Me marker with the Queued receipt on that same `lf-group` (never jumping down onto
    `lf-options`) in the open desktop right rail, and omits the status-only pin off-rail
    in a workspace pane."""
    group = (
        '<lf-group id="ship-ask" label="Ship with both changes?">'
        '<h3 id="ship-ask-h">recommended: Ship with both changes.</h3>'
        '<lf-options id="ship-choice" across closed>'
        '<lf-option id="opt-ship" recommended>Ship both</lf-option>'
        '<lf-option id="opt-hold">Hold</lf-option>'
        "</lf-options></lf-group>"
    )
    # 1. Column page with an open desktop rail: receipt stays anchored on `#ship-ask`.
    column_page = open_page(browser, serve(leaf_page("Column group receipt", group)))
    resized(column_page, 1440, 900)
    row = column_page.locator('.lf-margin-cluster[data-lf-margin-for="ship-ask"]')
    expect(row).to_have_attribute("data-lf-place", "rail")
    expect(row.locator('.lf-margin-marker[data-lf-kinds="on-me"]')).to_be_visible()
    column_page.locator("#opt-ship").click()
    expect(row).to_have_attribute("data-lf-place", "rail")
    expect(row.locator('.lf-margin-marker[data-lf-kinds="sent"]')).to_be_visible()
    expect(
        column_page.locator('.lf-margin-cluster[data-lf-margin-for="ship-choice"]')
    ).to_have_count(0)

    # 2. Workspace pane (off-rail): status-only On Me and Queued stay omitted.
    workspace = leaf_page(
        "Workspace group receipt",
        '<div id="split">'
        '<lf-pane id="side" label="List"><div><p>Item 1</p></div></lf-pane>'
        f'<lf-pane id="detail" label="Detail"><div id="detail-body">{group}</div></lf-pane></div>',
        head=regions_side_by_side("split"),
        layout="workspace",
    )
    ws_page = open_page(browser, serve(workspace))
    resized(ws_page, 1280, 800)
    margins_laid_out(ws_page)
    ws_row = ws_page.locator('.lf-margin-cluster[data-lf-margin-for="ship-ask"]')
    expect(ws_row).to_be_hidden()
    ws_page.locator("#opt-ship").click()
    margins_laid_out(ws_page)
    expect(ws_row).to_be_hidden()
    expect(
        ws_page.locator('.lf-margin-cluster[data-lf-margin-for="ship-choice"]')
    ).to_have_count(0)


# Every margin row's place and box, in the margin's order.
SEATS = """() => [...document.querySelectorAll('[data-lf-margin-for]')].map((row) => {
  const box = row.getBoundingClientRect();
  return {
    for: row.dataset.lfMarginFor,
    place: row.dataset.lfPlace,
    withheld: row.classList.contains('lf-withheld'),
    left: Math.round(box.left),
    top: Math.round(box.top),
    width: Math.round(box.width),
  };
})"""
# Rows by contribution on the elements `keys` name, each with `entries` actions; a key
# already holding a row redraws it with that many.
ROWS = """async ({keys, entries}) => {
  const {registerContribution} = await window.__lfCheckApi();
  window.seatRows ??= new Map();
  for (const key of keys) {
    const held = window.seatRows.get(key);
    if (held) {
      held.entries = entries;
      held.registration.update();
      continue;
    }
    const row = {entries};
    row.registration = registerContribution({
      key: `seat-${key}`,
      target: document.getElementById(key),
      read: () => ({entries: Array.from({length: row.entries}, (_, i) =>
        ({key: `go${i}`, glyph: String.fromCharCode(65 + i), label: `Go ${key} ${i}`}))}),
      activate: () => {},
    });
    window.seatRows.set(key, row);
  }
}"""
