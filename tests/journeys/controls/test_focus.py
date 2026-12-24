"""Tests scheduled by the measured cost of their boundary."""

import pytest
from in_page import controls_focus, focus
from playwright.sync_api import expect
from render_cases_layout import WIDE_DIFF_PAGE
from render_cases_navigation import DIFF_PAGE
from render_harness import LONG_PAGE, leaf_page, open_page, resized, scroll_settled

from leaf.source.render_probes import rendered

pytestmark = pytest.mark.shifts_unsurveyed

EDGE_CONTROLS = {
    "radio": '<p><label><input id="at" type="radio" name="r" checked> Pick</label></p>',
    "playground": (
        '<lf-group id="pg-ask" label="Which tone?">'
        '<lf-playground id="pg" controls="top"><form><fieldset id="tone"><legend>Tone</legend>'
        '<label id="tone-quiet"><input type="radio" name="tone" value="quiet" checked> Quiet</label>'
        '<label id="tone-bold"><input type="radio" name="tone" value="bold"> Bold</label>'
        "</fieldset><button>Use these settings</button></form>"
        "<p>Preview</p><lf-playground-output>Use"
        ' <output for="tone"></output></lf-playground-output>'
        "</lf-playground></lf-group>"
    ),
    "options": (
        '<lf-group id="op-ask" label="Which one?">'
        '<lf-options id="op"><lf-option id="op-a">Alpha</lf-option>'
        '<lf-option id="op-b">Beta, the second choice</lf-option></lf-options>'
        "</lf-group>"
    ),
    "filter": (
        '<lf-diff id="patch"><pre>'
        + "".join(
            f"diff --git a/{name} b/{name}\n--- a/{name}\n+++ b/{name}\n"
            "@@ -1,1 +1,1 @@\n-old\n+new\n"
            for name in ("one.py", "two.py")
        )
        + "</pre></lf-diff>"
    ),
}
EDGE_TARGETS = {
    "radio": "#at",
    "playground": "#pg input:checked",
    "options": "#op-b .lf-pick",
    "filter": "#patch .lf-diff-search input",
    "table": "#wide td:nth-child(11) a",
}


def edges_page(control):
    entries = [f'<p><a href="#log-{i}">Entry {i}</a></p>' for i in range(60)]
    return leaf_page(
        "controls at scrollers' edges",
        '<h1 id="t">Edges</h1>\n<div id="log" data-bound="start">'
        + "".join(entries[:30])
        + EDGE_CONTROLS.get(control, "")
        + "".join(entries[30:])
        + '</div>\n<table id="wide"><tbody><tr>'
        + "".join(
            f'<td><a href="#cell-{i}">Cell&nbsp;link&nbsp;{i}</a></td>'
            for i in range(30)
        )
        + "</tr></tbody></table>",
    )


GROUPED_SIDE_LIST = leaf_page(
    "a grouped queue",
    '<header><h1>Queue</h1></header><lf-tabs id="queue" list="side">'
    + "".join(
        f'<lf-tab id="t-{n}" label="Ticket {n}" group="Group {n // 10}">'
        f"<p>Ticket {n}.</p></lf-tab>"
        for n in range(30)
    )
    + "</lf-tabs>",
    layout="workspace",
)

PLACE_PAST_EDGE = """(el, [port, edge, past]) => {
  const box = el.closest(port);
  const top = box.getBoundingClientRect().top + box.clientTop;
  const at = el.getBoundingClientRect();
  box.scrollTop += edge === 'foot'
    ? at.bottom - (top + box.clientHeight) - past
    : at.top - top + past;
}"""

RUN_SHORTFALL = """(el) => {
  const strip = el.closest('[role=tablist]');
  const run = document.createRange();
  run.setStartBefore(el.parentElement.querySelector(':scope > .lf-tab-group'));
  run.setEndAfter(el);
  const style = getComputedStyle(strip);
  const band = strip.clientHeight - (parseFloat(style.scrollPaddingTop) || 0)
    - (parseFloat(style.scrollPaddingBottom) || 0);
  return band - run.getBoundingClientRect().height - 7;
}"""

ROOM_AT_EDGE = """(el, [port, edge]) => {
  const box = el.closest(port);
  const top = box.getBoundingClientRect().top + box.clientTop;
  const at = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  return {
    room: edge === 'foot' ? top + box.clientHeight - at.bottom : at.top - top,
    ring: parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset),
  };
}"""


def _tab_stops_on_diff_code(page, diff):
    """Whether Tab, pressed from the top of the page until it leaves the page's last
    stop, lands on the code box `diff` draws: the reach the browser gives an
    overflowing scroller natively. The pass ends where focus leaves the document's
    stops, rather than where it comes round to the first again, since a browser with
    no toolbar to Tab through, as Playwright's Firefox, starts the next pass from the
    page's selection, which the comment box leaves at its own edge."""
    focus.release_focus(page)
    landed, stepped = False, False
    for _ in range(200):
        page.keyboard.press("Tab")
        stop = page.evaluate(
            """(diff) => {
            const at = document.activeElement;
            if (!at || at === document.body) return null;
            return at.matches(`#${diff} code[data-code]`);
        }""",
            diff,
        )
        if stop is None and stepped:
            return landed
        stepped = stepped or stop is not None
        landed = landed or bool(stop)
    raise AssertionError("Tab never left the page's last stop")


def test_a_scroll_box_a_diff_draws_takes_the_keyboard(browser, serve):
    """Anything a mouse can scroll, a keyboard can reach — including the code box a
    diff draws, which has no tab stop of its own, and unlike a board no control inside
    to borrow one from. The browser makes an overflowing scroller a Tab stop natively,
    so this asks that Tab arrive there, and that a diff that fits takes no stop."""
    page = open_page(browser, serve(WIDE_DIFF_PAGE))
    resized(page, 420, 900)
    scrolls = page.locator("#wide-diff code[data-code]").evaluate(
        "(viewport) => Math.round(viewport.scrollWidth - viewport.clientWidth)"
    )
    # The reach, then that there was anything to reach: a diff narrow enough to fit
    # takes no tab stop and is right not to, which would pass the first assertion
    # while saying nothing about the rule.
    assert scrolls > 0, "this diff fits, so it proves nothing"
    assert _tab_stops_on_diff_code(page, "wide-diff"), (
        "a diff that scrolls is unreachable from the keyboard"
    )
    page.close()

    page = open_page(browser, serve(DIFF_PAGE))
    resized(page, 1200, 900)
    fitted = page.locator("#patch").evaluate(
        """(d) => [...d.querySelectorAll('code[data-code]')].map(viewport =>
          Math.round(viewport.scrollWidth - viewport.clientWidth))"""
    )
    assert fitted and all(item == 0 for item in fitted), fitted
    assert not _tab_stops_on_diff_code(page, "patch"), (
        "a diff that fits added a keyboard stop with nowhere to scroll"
    )


@pytest.mark.parametrize(
    ("control", "past", "key", "engine"),
    [
        *(
            pytest.param(
                control, past, key, engine, id=f"{control}-{name}-{key}-{engine}"
            )
            for control, past, name, key in [
                ("radio", 6, "past", "Tab"),
                ("radio", -2, "inside", "Tab"),
                ("options", 6, "past", "Tab"),
                ("options", 6, "past", "End"),
                ("filter", 3, "past", "Tab"),
                ("table", 6, "past", "Tab"),
            ]
            for engine in ["browser", "firefox_browser"]
        ),
        # Firefox logs a warning of its own on any playground page.
        pytest.param(
            "playground", 6, "Tab", "browser", id="playground-past-Tab-browser"
        ),
    ],
)
def test_a_key_onto_a_control_at_a_scrollers_edge_shows_its_ring(
    request, serve, control, past, key, engine
):
    """The browser reveals a Tab's arrival only when it counts it out of view, Firefox
    when less than about a line of it shows and Chromium across only when none of it
    does, and neither it nor Leaf's landing knew a box that wears the control's ring.
    So a radio 6px past a bounded log's foot stayed cut in Firefox, and one 2px inside
    it kept its ring cut; a link 6px past a wide table's end stayed cut in both
    engines; and an option and a playground choice's face, each
    wearing its control's ring, stayed cut in both, the face once its radio stood 7px
    inside, the option whether Tab or End reached it; and a diff's file filter, holding
    focus in its own shadow tree, stayed cut in both and under the log's fade. `past` is
    how far beyond the edge the box wearing the ring stood before the key; each now
    shows its ring, unfaded."""
    page = open_page(request.getfixturevalue(engine), serve(edges_page(control)))
    # Tall enough that the log's foot stands clear of the floating panel, so the stop the
    # key leaves is where the user is, rather than a stop the key would let go of.
    resized(page, 1280, 720)
    side = "right" if control == "table" else "bottom"
    target = page.locator(EDGE_TARGETS[control])
    # Which box wears the ring is the paint's answer: the nearest box out from the
    # control whose outline is the ring.
    target.focus()
    rendered(page)
    target.evaluate(
        """(el) => {
          const w = getComputedStyle(el).getPropertyValue('--lf-focus-ring-w').trim();
          for (let n = el; n; n = n.parentElement ?? n.getRootNode().host) {
            const cs = getComputedStyle(n);
            if (cs.outlineStyle === 'solid' && cs.outlineWidth === w)
              return void (window.ringed = n);
          }
        }"""
    )
    if key == "Tab":
        page.keyboard.press("Shift+Tab")
    else:
        page.locator("#op-a .lf-pick").focus()
    page.evaluate(
        """([side, past]) => {
          const box = document.querySelector(side === 'bottom' ? '#log' : '#wide');
          const port = box.getBoundingClientRect();
          const at = window.ringed.getBoundingClientRect();
          if (side === 'bottom')
            box.scrollTop += at.bottom - (port.top + box.clientTop + box.clientHeight)
              - past;
          else
            box.scrollLeft += at.right - (port.left + box.clientLeft + box.clientWidth)
              - past;
        }""",
        [side, past],
    )
    scroll_settled(page)
    page.keyboard.press(key)
    expect(target).to_be_focused()
    rendered(page)
    read = page.evaluate(
        """(side) => {
          const el = window.ringed;
          const box = document.querySelector(side === 'bottom' ? '#log' : '#wide');
          const port = box.getBoundingClientRect();
          const at = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return {
            room: side === 'bottom'
              ? port.top + box.clientTop + box.clientHeight - at.bottom
              : port.left + box.clientLeft + box.clientWidth - at.right,
            ring: parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset),
            fade: getComputedStyle(box).maskImage,
          };
        }""",
        side,
    )
    assert read["room"] >= read["ring"], read
    assert read["fade"] == "none", read


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
@pytest.mark.parametrize("walk", ["reference", "side list", "side list, long group"])
def test_a_walk_in_a_box_no_reading_region_moves_shows_the_ring(
    request, serve, walk, engine
):
    """A box no reading region moves can reveal a walk's next item by its bare box: the
    command reference's results, a fixed dialog's list, and a side list's tabs, which a
    walk reveals bounded `within` the list. So Up onto a command past the results' head
    would stand its button flush with the head, and Down onto a tab past the list's foot
    would stand it flush with the foot, each ring cut there. The tab comes in with its
    group's label, as one range, where that fits; a group whose run fits the list but
    not with the tab's ring room comes in by the tab alone, since landing the run
    would leave the tab past the foot. Each shows its ring."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(LONG_PAGE if walk == "reference" else GROUPED_SIDE_LIST),
    )
    resized(page, 1280, 560)
    if walk == "reference":
        page.keyboard.press("?")
        items = page.locator(".lf-command-reference-command:visible")
        port, key, edge = ".lf-command-reference-results", "ArrowUp", "head"
        start, target = items.nth(9), items.nth(8)
    else:
        items = page.get_by_role("tab")
        port, key, edge = "[role=tablist]", "ArrowDown", "foot"
        last = 19 if walk == "side list, long group" else 15
        start, target = items.nth(last - 1), items.nth(last)
        if walk == "side list, long group":
            resized(page, 1280, 560 - round(target.evaluate(RUN_SHORTFALL)))
    start.evaluate("el => el.focus({preventScroll: true})")
    rendered(page)
    scroll_settled(page)
    target.evaluate(PLACE_PAST_EDGE, [port, edge, 6])
    scroll_settled(page)
    page.keyboard.press(key)
    expect(target).to_be_focused()
    rendered(page)
    read = target.evaluate(ROOM_AT_EDGE, [port, edge])
    assert read["room"] >= read["ring"], read
    if walk == "side list":
        # The run fits, so the group's label came in with the tab.
        assert target.evaluate(
            """(el) => el.parentElement.querySelector(':scope > .lf-tab-group')
              .getBoundingClientRect().top
              >= el.closest('[role=tablist]').getBoundingClientRect().top"""
        )


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_press_away_from_the_command_reference_lands_on_its_opener_once(
    request, serve, engine
):
    """The command reference closes on a press away from it, as on Escape, and hands the
    user back to the control they opened it from once its draw has closed it
    (records/dialog-opening.js, `handOn`). The press itself lands on the dialog, as the
    platform's own focus for a press does; then the browser's return as the draw closes
    the dialog and the reference's landing name the same control, which the readers of
    where the user is hear once, as a return."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(leaf_page("Opener", '<p>Words.</p><button id="door">Door</button>')),
    )
    door = page.locator("#door")
    door.focus()
    page.keyboard.press("?")
    reference = page.get_by_role("dialog", name="Keyboard shortcuts")
    expect(reference).to_be_visible()
    rendered(page)
    controls_focus.listen_to_location(page)
    page.mouse.click(2, 2)
    expect(reference).to_be_hidden()
    expect(door).to_be_focused()
    rendered(page)
    assert controls_focus.locations_heard(page) == [
        ["reference", "press"],
        ["door", "return"],
    ]
