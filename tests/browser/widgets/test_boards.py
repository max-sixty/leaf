"""Boards: the column each card announces, keyboard moves that keep the card in view,
grips, narrow and phone layouts, releasing a detached board, and cards that show a
section's answer."""

import io
import re
from itertools import pairwise

import pytest
from in_page import gestures
from interact_support import append_command, stamp
from PIL import Image
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_cases_navigation import actions
from render_cases_widgets import SQUEEZED_BOARD_PAGE
from render_harness import (
    BOARD_PAGE,
    PREVIEW,
    consume_browser_errors,
    http_error_console,
    leaf_page,
    open_page,
    put_preview_away,
    resized,
    rgb_pixels,
    scroll_settled,
    sending,
    stamp_page,
    tab_onto,
    told,
    undo,
    wait_for_revision,
)

from leaf.log import event_log as events_model
from leaf.source.render_probes import rendered

pytestmark = pytest.mark.shifts_unsurveyed


TALL_BOARD_PAGE = leaf_page(
    "tall board",
    """
<h1 id="t">Sprint</h1>
<lf-board id="crowd">
  <lf-column id="sq-col-0" label="Lane 0">
"""
    + "".join(
        f"""    <lf-card id="sq-card-{i}" label="Perch {i}">    <strong>Perch {i}</strong> The warden has documented every reading she takes at dawn.</lf-card>
"""
        for i in range(8)
    )
    + """  </lf-column>
</lf-board>
""",
)


@pytest.mark.parametrize("hand", ["pointer", "keyboard"])
def test_a_revision_waits_for_a_held_card(browser, hand, serve):
    """A revision that rewords a card replaces the board. One that arrives while the user
    holds a card, by the pointer or by the keyboard, waits until the card is put down:
    the board under the hand stays, the move is recorded, and the revision then arrives
    with the card where the user put it."""
    page = open_page(browser, live_url(serve(BOARD_PAGE)))
    page.locator("#sprint").evaluate("board => { window.heldBoard = board; }")
    grip = page.locator("#card-heater .lf-grip")
    if hand == "pointer":
        box = grip.bounding_box()
        page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        page.mouse.down()
        done = page.locator("#col-done").bounding_box()
        page.mouse.move(
            done["x"] + done["width"] / 2, done["y"] + done["height"] / 2, steps=8
        )
    else:
        grip.focus()
        page.keyboard.press("Enter")
        page.keyboard.press("ArrowRight")
    gestures.drag_is_held.wait(page)

    stamp_page(
        serve.page_dir,
        BOARD_PAGE.replace(
            "<strong>Squirrel baffle</strong>",
            "<strong>Squirrel baffle, reworded</strong>",
        ),
        "reword a card",
    )
    told(page)
    assert page.evaluate(
        "() => window.heldBoard.isConnected"
        " && document.querySelector('meta[name=lf-revision][data-lf-runtime]')"
        ".content === '1'"
    ), "the revision replaced the board under the user's hand"

    if hand == "pointer":
        page.mouse.up()
    else:
        page.keyboard.press("Enter")
    wait_for_revision(page, 2)
    expect(page.locator("#col-done #card-heater")).to_have_count(1)
    expect(page.locator("#card-baffle")).to_contain_text("reworded")
    moves = [e for e in actions(serve.page_dir) if e["verb"] == "move"]
    assert [(m["detail"]["unit"], m["detail"]["value"]) for m in moves] == [
        ("card-heater", "col-done")
    ]


def test_a_board_a_script_moves_lets_go_of_a_held_card_and_drags_again(browser, serve):
    """The page's tree keeps a board's seat while a page's script takes the board out
    and puts it back. Back in the page, the card the user held lets go with Escape,
    which ends the hold that keeps every revision and undo waiting, stands where it
    was, and drags by pointer again."""
    page = open_page(browser, serve(BOARD_PAGE))
    page.locator("#card-heater .lf-grip").focus()
    page.keyboard.press("Enter")
    page.keyboard.press("ArrowRight")
    gestures.drag_is_held.wait(page)
    page.evaluate(
        """() => {
          window.__lfMovedBoard = document.querySelector('lf-board');
          window.__lfMovedBoard.remove();
        }"""
    )
    page.evaluate("() => document.querySelector('main').append(window.__lfMovedBoard)")
    page.locator("#card-heater .lf-grip").focus()
    page.keyboard.press("Escape")
    gestures.drag_is_released.wait(page)
    expect(page.locator("#col-todo > #card-heater")).to_have_count(1)
    expect(page.locator(".lf-lift")).to_have_count(0)

    page.locator("#card-heater .lf-grip").hover()
    dest = page.locator("#col-done").bounding_box()
    page.mouse.down()
    page.mouse.move(
        dest["x"] + dest["width"] / 2,
        dest["y"] + dest["height"] / 2,
        steps=15,
    )
    page.mouse.up()
    page.wait_for_selector("#col-done #card-heater")


def test_a_board_says_which_column_each_card_is_in(browser, serve):
    """Which column a card sits in is the one fact about it that isn't in its own
    text, and columns are three boxes side by side — geometry, which the
    accessibility tree doesn't carry. Flat, this board would be its text runs and its
    Move buttons in a row: no boundary between the columns, and no button saying where
    its card was.

    Both halves are asserted from the tree itself rather than from the attributes
    behind it, because that is where they can be wrong: the column heading is CSS
    generated content, so the name reaching the tree once (as the list's) rather
    than twice depends on its alt text. Then a card moves, and the assertion is
    the second snapshot — a name set where the move happens goes stale on
    whichever path forgets to restate its location. The runtime's one quiet origin word
    remains on the card rather than being repeated in the Move control's name."""
    page = open_page(browser, serve(BOARD_PAGE))
    board = page.locator("#sprint")

    assert board.aria_snapshot() == (
        '- list "Todo":\n'
        "  - listitem:\n"
        "    - 'button \"Move: Heated perch — Todo\"'\n"
        "    - strong: Heated perch\n"
        "  - listitem:\n"
        "    - 'button \"Move: Squirrel baffle — Todo\"'\n"
        "    - strong: Squirrel baffle\n"
        '- list "Done"'  # empty, and still announced: it is a drop target
    )

    # Grab the second card and push it into the next column, the keyboard's path. The
    # grip's own Enter and Space grab it, which its tooltip names, and the grab tells a
    # listener where the card starts and which keys act on it now.
    tab_onto(board.get_by_role("button", name="Move: Squirrel baffle — Todo"))
    expect(page.locator(f"{PREVIEW} .lf-preview-detail")).to_have_text(
        "Drag to move, or press Enter"
    )
    page.keyboard.press("Enter")
    # Each move is a command of its own, said with its arrow.
    expect(page.locator(".lf-live")).to_have_text(
        "Squirrel baffle grabbed — Todo, position 2 of 2 — "
        "ArrowUp Move it up, ArrowDown Move it down, "
        "ArrowLeft Move it to the previous column, "
        "ArrowRight Move it to the next column, "
        "Enter or Space drop, Escape cancel the move"
    )
    page.keyboard.press("ArrowRight")
    page.keyboard.press("Enter")
    page.wait_for_selector("#col-done #card-baffle")
    expect(
        board.get_by_role(
            "button",
            name="Move: Squirrel baffle — Done",
            exact=True,
        )
    ).to_be_visible()
    expect(page.locator("#card-baffle .lf-quiet")).to_have_text("my change")
    # Dropped, the grip the keyboard is on says itself again.
    put_preview_away(page)

    assert board.aria_snapshot() == (
        '- list "Todo":\n'
        "  - listitem:\n"
        "    - 'button \"Move: Heated perch — Todo\"'\n"
        "    - strong: Heated perch\n"
        '- list "Done":\n'
        "  - listitem:\n"
        "    - text: my change\n"
        "    - 'button \"Move: Squirrel baffle — Done\"'\n"
        "    - strong: Squirrel baffle"
    )


# The width at which the eight-column board stands wider than 640px, so it scrolls
# sideways rather than stacking, and narrower than its columns' floor.
SIDEWAYS = 720


# A column move on a stacked board travels the document too, down to the column below.
@pytest.mark.parametrize(
    ("axis", "source", "key", "steps", "width"),
    [
        ("column", SQUEEZED_BOARD_PAGE, "ArrowRight", 4, SIDEWAYS),
        ("row", TALL_BOARD_PAGE, "ArrowDown", 7, 390),
        ("stacked", SQUEEZED_BOARD_PAGE, "ArrowRight", 4, 390),
    ],
    ids=["columns", "rows", "stacked"],
)
def test_a_keyboard_move_keeps_the_card_in_view(
    browser, serve, axis, source, key, steps, width
):
    """A move and its Escape return keep the focused card on screen."""
    page = open_page(browser, serve(source))
    resized(page, width, 500)
    board = page.locator("#crowd")
    card = page.locator("#sq-card-0")
    grip = card.locator(".lf-grip")

    if axis == "column":
        assert board.evaluate("el => el.scrollWidth > el.clientWidth"), (
            "the board fits, so the keyboard move has no hidden column to reveal"
        )
    elif axis == "row":
        assert page.locator("#sq-card-7").evaluate(
            "el => el.getBoundingClientRect().bottom > innerHeight"
        ), "the lane fits, so the row move has no hidden destination to reveal"
    else:
        assert board.evaluate(
            """el => {
              const [first, second] = [...el.querySelectorAll('lf-column')]
                .map(column => column.getBoundingClientRect());
              return second.top >= first.bottom
                && el.querySelector('#sq-col-4').getBoundingClientRect().top > innerHeight;
            }"""
        ), "the board is not stacked past the window, so the move reveals nothing"

    def wait_for_placement(column, row):
        placement = """([column, row, axis]) => {
          const board = document.querySelector('#crowd');
          const card = board.querySelector('#sq-card-0');
          const cards = [...card.parentElement.querySelectorAll(':scope > lf-card')];
          const outer = board.getBoundingClientRect();
          const inner = card.getBoundingClientRect();
          const visible = axis === 'column'
            ? inner.left >= outer.left - 1 && inner.right <= outer.right + 1
            : inner.top >= -1 && inner.bottom <= innerHeight + 1;
          return card.parentElement.id === `sq-col-${column}`
            && cards.indexOf(card) === row && visible;
        }"""
        where = [column, row, axis]
        page.wait_for_function(placement, arg=where)
        # A move along side-by-side columns travels the board's own scrollport; a move
        # down a column, or along stacked columns, travels the document.
        if axis == "column":
            scroll_settled(page, scroller="#crowd", axis="x")
        else:
            scroll_settled(page)
        page.wait_for_function(placement, arg=where)

    grip.focus()
    page.keyboard.press("Enter")
    for step in range(1, steps + 1):
        page.keyboard.press(key)
        # Each key gets its own settled scroll, so none is exercised only as a part of the
        # next.
        wait_for_placement(step if axis != "row" else 0, step if axis == "row" else 0)

    page.keyboard.press("Escape")
    wait_for_placement(0, 0)
    expect(page.locator("#sq-col-0 > #sq-card-0")).to_have_count(1)
    expect(grip).to_be_focused()


def test_a_sideways_board_keeps_a_card_s_words_whole(browser, serve, subtests, request):
    """A board that runs past its width keeps each card's words whole: at its floor it
    scrolls rather than breaking them across lines, and Tab onto a grip brings the
    whole card in, where the browser's own scroll would stop at the grip."""
    # Firefox warns of a scroll-linked effect while the page scrolls under an open
    # preview popup, which Effect UI places from its scroll listener (#10213). The
    # mark is strict, so this fails again once an Effect release ends the warning.
    if browser.browser_type.name == "firefox":
        request.applymarker(
            pytest.mark.xfail(
                strict=True,
                reason="Effect-TS/effect#12041: Effect UI places its popup during scroll",
            )
        )
    page = open_page(browser, serve(SQUEEZED_BOARD_PAGE))

    with subtests.test("at its floor it scrolls rather than breaking a word"):
        # A board lays its columns into whatever width it is given and scrolls once they
        # are as narrow as they go, which is the right order, but the floor has to know
        # what a column costs before it can say where narrow enough stops. Stated as the
        # column's own box, the floor would spend much of it on the column's inset and
        # border, the card's inset and border, and the column the drag grip hangs in,
        # leaving the card's prose narrower than an ordinary word of the page's own
        # serif, so the board would break ordinary words across lines the moment the
        # thread strip took its margin.
        #
        # The reading is the visible failure and not the number behind it. A word set
        # across two lines with no hyphen is what the user sees, and it is what the
        # page-wide `overflow-wrap` does with a box narrower than the word it has to
        # show. The premise is asserted first: the board must be at its floor and
        # scrolling for the rest, or a board that simply fitted would pass this while
        # proving nothing.
        measured = page.evaluate(
            """() => {
            const board = document.getElementById('crowd');
            const columns = [...board.querySelectorAll('lf-column')];
            // A word broken to fit lands on two lines with no break opportunity in it, so
            // the rects a range over it returns sit at two different tops. Ordinary words
            // only: a path or a sha has nowhere to break and breaking one is the page's
            // own bargain, not this floor's business.
            const range = document.createRange(), broken = [];
            for (const card of board.querySelectorAll('lf-card')) {
                const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
                for (let node = walker.nextNode(); node; node = walker.nextNode())
                    for (const m of node.textContent.matchAll(/[^\\s]+/g)) {
                        if (!/^[A-Za-z]+[.,;:]?$/.test(m[0])) continue;
                        range.setStart(node, m.index);
                        range.setEnd(node, m.index + m[0].length);
                        const rects = [...range.getClientRects()];
                        if (new Set(rects.map((r) => Math.round(r.top))).size > 1)
                            broken.push(m[0]);
                    }
            }
            const card = board.querySelector('lf-card');
            const style = getComputedStyle(card), box = card.getBoundingClientRect();
            const measure = box.width - parseFloat(style.paddingLeft)
                - parseFloat(style.paddingRight) - parseFloat(style.borderLeftWidth)
                - parseFloat(style.borderRightWidth);
            return { broken,
                     scrolls: board.scrollWidth - board.clientWidth,
                     widths: columns.map((c) => c.getBoundingClientRect().width),
                     measure,
                     titleMeasure: measure - parseFloat(getComputedStyle(card, '::before').width) };
        }"""
        )
        # The premise, read off the layout rather than off the property behind it: a grid
        # of `1fr` tracks that scrolls has every track at its minimum, so a board that
        # scrolls is a board at its floor whatever the floor is written as. A board with
        # room to spare would pass the reading below while asking it nothing.
        assert measured["scrolls"] > 1 and len(set(measured["widths"])) == 1, (
            f"this board is not at its floor, so its words prove nothing: {measured}"
        )
        # The default board promises 136px for title words beside the grip. Check that
        # available line measure directly: a particular long word may exceed it in
        # another platform's font even when the allocation is correct.
        assert measured["titleMeasure"] >= 136 - 1, measured
        assert measured["broken"] == [], (
            f"a board at its floor gave each card {measured['measure']:.0f}px of measure "
            f"and broke {', '.join(sorted(set(measured['broken'])))} across two lines"
        )

    with subtests.test("Tab onto a grip reveals its whole card"):
        # The browser scrolls a sideways board only far enough to show the focused 30px
        # grip, which at a narrow width left the card's words cut off at the board's edge.
        resized(page, SIDEWAYS, 500)
        assert page.locator("#crowd").evaluate(
            "el => el.scrollWidth > el.clientWidth"
        ), "the board fits, so Tab has no hidden card to reveal"
        # A restored focus is not an arrival: it leaves the board where the user put it.
        assert page.evaluate(
            """() => {
              const board = document.querySelector('#crowd');
              const before = board.scrollLeft;
              document.querySelector('#sq-card-5 .lf-grip').focus({preventScroll: true});
              return board.scrollLeft === before;
            }"""
        )
        page.locator("#sq-card-0 .lf-grip").focus()
        whole = """() => {
          const card = document.activeElement.closest('lf-card');
          const outer = card.closest('lf-board').getBoundingClientRect();
          const inner = card.getBoundingClientRect();
          return inner.left >= outer.left - 1 && inner.right <= outer.right + 1;
        }"""
        for i in range(1, 4):
            page.keyboard.press("Tab")
            expect(page.locator(f"#sq-card-{i} .lf-grip")).to_be_focused()
            page.wait_for_function(whole)
        # Grabbing it says so with the card's contour, not a shadow the dark paper hides.
        page.keyboard.press("Enter")
        card = page.locator("#sq-card-3")
        expect(card).to_have_class(re.compile(r"\blf-lift\b"))
        accent, border = card.evaluate(
            """el => [getComputedStyle(document.documentElement).getPropertyValue('--lf-accent'),
                      getComputedStyle(el).borderTopColor]"""
        )
        rest = page.locator("#sq-card-2").evaluate(
            "el => getComputedStyle(el).borderTopColor"
        )
        assert border != rest, (border, rest, accent)
        page.keyboard.press("Escape")

    with subtests.test("dragging a card to the edge auto-scrolls the sideways board"):
        board = page.locator("#crowd")
        board.evaluate("el => { el.scrollLeft = 0; }")
        box = board.bounding_box()
        grip = page.locator("#sq-card-0 .lf-grip").bounding_box()
        page.mouse.move(grip["x"] + grip["width"] / 2, grip["y"] + grip["height"] / 2)
        page.mouse.down()
        page.mouse.move(
            box["x"] + box["width"] - 8, grip["y"] + grip["height"] / 2, steps=5
        )
        page.wait_for_function("() => document.querySelector('#crowd').scrollLeft > 0")
        page.keyboard.press("Escape")
        page.mouse.up()


def test_on_a_stacked_board_a_vertical_step_past_a_column_s_end_enters_the_next(
    browser, serve
):
    """Where the columns stack, the column below is the next slot the user sees, so Down
    past a column's last card enters it at its top and Up past a first card enters the
    column above at its end; side by side, the step past an end still does nothing."""
    page = open_page(browser, serve(SQUEEZED_BOARD_PAGE))
    page.emulate_media(reduced_motion="reduce")
    resized(page, 390, 500)
    card = page.locator("#sq-card-0")
    grip = card.locator(".lf-grip")

    def placed(column, row):
        expect(page.locator(f"#sq-col-{column} > #sq-card-0")).to_have_count(1)
        assert (
            card.evaluate(
                "el => [...el.parentElement.querySelectorAll(':scope > lf-card')].indexOf(el)"
            )
            == row
        )

    grip.focus()
    page.keyboard.press("Enter")
    page.keyboard.press("ArrowDown")
    placed(1, 0)
    page.keyboard.press("ArrowDown")
    placed(1, 1)
    page.keyboard.press("ArrowDown")
    placed(2, 0)
    page.keyboard.press("ArrowUp")
    placed(1, 1)
    page.keyboard.press("ArrowUp")
    placed(1, 0)
    page.keyboard.press("ArrowUp")
    placed(0, 0)
    page.keyboard.press("ArrowUp")
    placed(0, 0)
    page.keyboard.press("Escape")
    placed(0, 0)
    expect(grip).to_be_focused()

    resized(page, SIDEWAYS, 500)
    page.keyboard.press("Enter")
    page.keyboard.press("ArrowDown")
    placed(0, 0)
    page.keyboard.press("Escape")
    placed(0, 0)


def test_cancelling_a_keyboard_move_stops_its_scroll(browser, serve):
    """Escape supersedes a reveal still travelling toward the abandoned placement."""
    page = open_page(browser, serve(TALL_BOARD_PAGE))
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 390, 500)
    card = page.locator("#sq-card-0")
    grip = card.locator(".lf-grip")

    grip.focus()
    page.keyboard.press("Enter")
    for _ in range(7):
        page.keyboard.press("ArrowDown")
    expect(page.locator("#sq-col-0 > #sq-card-0")).to_have_count(1)
    assert (
        card.evaluate(
            "el => [...el.parentElement.querySelectorAll(':scope > lf-card')].indexOf(el)"
        )
        == 7
    )
    # Cancel once native reveal has started; the old origin can already be offscreen.
    page.wait_for_function("scrollY > 0")
    page.keyboard.press("Escape")

    # Read only once the document has held one position. Without cancellation, the
    # abandoned smooth reveal continues past Escape and settles with the restored,
    # focused card above the viewport.
    scroll_settled(page)
    reading = card.evaluate(
        """el => {
          const cards = [...el.parentElement.querySelectorAll(':scope > lf-card')];
          const box = el.getBoundingClientRect();
          return {index: cards.indexOf(el), top: box.top, bottom: box.bottom,
                  viewport: innerHeight};
        }"""
    )
    assert reading["index"] == 0, reading
    assert reading["top"] >= -1 and reading["bottom"] <= reading["viewport"] + 1, (
        reading
    )
    expect(grip).to_be_focused()


@pytest.mark.parametrize("cancel", ["Escape", "pointercancel"])
def test_cancelling_a_pointer_drag_restores_the_card_without_a_move(
    browser, serve, cancel
):
    """Cancelling ends the drag, whether the user presses Escape or the browser takes
    the press for something else; a later release cannot record its old placement. A
    drag that rests long enough for a pointer to raise the grip's tooltip still cancels
    on the first Escape, since a held grip offers no tooltip to close first."""
    page = open_page(browser, serve(BOARD_PAGE))
    # The page keeps the browser's time; the test moves it past the tooltip's delay.
    page.clock.install()
    posts = []
    page.on(
        "request",
        lambda request: posts.append(request) if "/api/event" in request.url else None,
    )
    page.evaluate(
        "() => addEventListener('pointerdown', e => { window.__lfPointer = e.pointerId; })"
    )
    grip = page.locator("#card-heater .lf-grip").bounding_box()
    dest = page.locator("#col-done").bounding_box()
    page.mouse.move(grip["x"] + grip["width"] / 2, grip["y"] + grip["height"] / 2)
    page.mouse.down()
    page.mouse.move(
        dest["x"] + dest["width"] / 2, dest["y"] + dest["height"] / 2, steps=15
    )
    expect(page.locator("#col-done.lf-lands-in")).to_have_count(1)
    # The pointer rests on the board, past the time a tooltip takes to open.
    page.clock.run_for(3000)
    expect(page.locator(PREVIEW)).to_have_count(0)
    if cancel == "Escape":
        page.keyboard.press("Escape")
    else:
        # The browser cancels a captured press at the element holding it, the grip.
        page.evaluate(
            """() => document.querySelector('#card-heater .lf-grip').dispatchEvent(
              new PointerEvent('pointercancel',
                {pointerId: window.__lfPointer, isPrimary: true, bubbles: true}))"""
        )
    expect(page.locator(".lf-lift, .lf-inhand, .lf-lands-in")).to_have_count(0)
    page.mouse.up()
    expect(page.locator("#col-todo #card-heater")).to_have_count(1)
    page.reload()
    expect(page.locator("#col-todo #card-heater")).to_have_count(1)
    assert not posts


def test_focus_leaving_a_grabbed_grip_puts_the_card_back(browser, serve):
    """A keyboard grab lasts while the user stays on the card's grip. Tabbing away lets
    the card go where it was picked up, says so, and records nothing."""
    page = open_page(browser, serve(BOARD_PAGE))
    posts = []
    page.on(
        "request",
        lambda request: posts.append(request) if "/api/event" in request.url else None,
    )
    page.locator("#card-heater .lf-grip").focus()
    page.keyboard.press("Enter")
    page.keyboard.press("ArrowRight")
    expect(page.locator("#col-done > #card-heater")).to_have_count(1)

    page.keyboard.press("Tab")
    expect(page.locator("#col-todo > #card-heater")).to_have_count(1)
    expect(page.locator(".lf-live")).to_have_text("Heated perch — move cancelled")
    gestures.drag_is_released.wait(page)
    expect(page.locator(".lf-lift")).to_have_count(0)
    assert not posts


# The slot the line marks, the one the words name, and the one under a pointer at `y`,
# each counted among the column's other cards.
SLOTS = """(column, y) => {
  const cards = [...column.querySelectorAll(":scope > lf-card:not(.lf-inhand)")];
  const before = cards.findIndex((card) => card.matches(".lf-lands-before"));
  const { lfHand } = column.querySelector(".lf-inhand").dataset;
  return {
    line: cards.at(-1).matches(".lf-lands-after") ? cards.length : before,
    words: Number(/, (\\d+) of/.exec(lfHand)?.[1]) - 1,
    pointer: cards.filter((card) => {
      const { top, height } = card.getBoundingClientRect();
      return top + height / 2 < y;
    }).length,
  };
}"""


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_card_lands_where_the_line_says_whatever_moved_under_the_pointer(
    engine, request, serve, subtests
):
    """A user scrolls with a card in hand, and the line and the words at the pointer say
    the slot now under it. Where the page grows above the board instead, they stay."""
    source = TALL_BOARD_PAGE.replace("<lf-board", '<p id="above">Above</p><lf-board', 1)
    page = open_page(request.getfixturevalue(engine), serve(source))
    resized(page, 390, 500)
    column = page.locator("#sq-col-0")

    def page_scrolls():
        # macOS WebKit holds a lone wheel's page scroll while the button is down, until
        # the next wheel arrives; the board reacts to the scroll, however it came.
        page.evaluate("scrollBy(0, 260)")
        scroll_settled(page)

    def column_scrolls():
        page.mouse.wheel(0, 160)
        page.wait_for_function("document.querySelector('#sq-col-0').scrollTop > 0")
        scroll_settled(page, scroller="#sq-col-0")

    def grows():
        page.locator("#above").evaluate("p => { p.style.blockSize = '140px'; }")

    # Clear of the edges that scroll by themselves.
    y = 420
    for what, style, moves in (
        ("the page scrolls", "", page_scrolls),
        (
            "the column scrolls",
            "max-block-size: 380px; overflow-y: auto",
            column_scrolls,
        ),
        ("the page grows above the board", "", grows),
    ):
        with subtests.test(what):
            page.evaluate("scrollTo(0, 0)")
            column.evaluate("(el, style) => { el.style.cssText = style; }", style)
            card = column.locator("lf-card").first.get_attribute("id")
            x, start = centre(page.locator(f"#{card} .lf-grip"))
            page.mouse.move(x, start)
            page.mouse.down()
            page.mouse.move(x, y, steps=8)
            expect(page.locator(".lf-lands-before, .lf-lands-after")).to_have_count(1)
            before = column.evaluate(SLOTS, y)
            moves()
            rendered(page)
            now = column.evaluate(SLOTS, y)
            with sending(page, "the drop"):
                page.mouse.up()
            assert now["pointer"] != before["pointer"], (before, now)
            under = before if moves is grows else now
            assert now["line"] == now["words"] == under["pointer"], (before, now)
            expect(column.locator("lf-card").nth(now["line"])).to_have_id(card)


def test_a_drag_past_an_edge_keeps_scrolling(browser, serve, subtests):
    """A user pushes a card to the window's side, into the page's margin, or up over the
    browser's own toolbar. What they push toward scrolls into reach, as it does while the
    pointer is still just inside the edge."""

    def hold(page, card, x, y, read):
        page.mouse.move(*centre(page.locator(f"#{card} .lf-grip")))
        page.mouse.down()
        page.mouse.move(x, y, steps=8)
        page.wait_for_function(read)
        page.keyboard.press("Escape")
        page.mouse.up()

    left = "document.querySelector('#crowd').scrollLeft"
    page = open_page(browser, serve(SQUEEZED_BOARD_PAGE))
    board = page.locator("#crowd").bounding_box()
    width = page.viewport_size["width"]
    assert board["x"] + board["width"] < width - 1
    y = centre(page.locator("#sq-card-0 .lf-grip"))[1]
    with subtests.test("beside the board"):
        hold(page, "sq-card-0", width - 1, y, f"{left} > 40")
    # Playwright's Firefox lets go of the button once the pointer leaves the window.
    if browser.browser_type.name == "firefox":
        return
    page = open_page(browser, serve(TALL_BOARD_PAGE))
    resized(page, 900, 400)
    with subtests.test("above the window"):
        page.locator("#sq-card-7").scroll_into_view_if_needed()
        scroll_settled(page)
        before = page.evaluate("scrollY")
        assert before > 60
        hold(page, "sq-card-7", 300, -30, f"scrollY < {before - 40}")


def test_the_words_at_the_pointer_show_past_a_scrolling_board_s_side(browser, serve):
    """The words by the pointer stand beside it, so at a board's side they run past the
    board. A board that scrolls sideways fades at that side, and shows them whole."""
    page = open_page(browser, serve(SQUEEZED_BOARD_PAGE))
    board = page.locator("#crowd")
    expect(board).not_to_have_css("mask-image", "none")
    page.mouse.move(*centre(page.locator("#sq-card-0 .lf-grip")))
    page.mouse.down()
    page.mouse.move(*centre(page.locator("#sq-card-1")), steps=4)
    expect(page.locator("#sq-card-0.lf-inhand")).to_have_count(1)
    expect(board).to_have_css("mask-image", "none")
    page.keyboard.press("Escape")
    page.mouse.up()


# The box the words by the pointer paint, which a pseudo-element can't be asked for, and
# whether they run to a second line.
HAND = """card => {
  const drawn = getComputedStyle(card, "::after");
  const box = document.createElement("div");
  for (const name of ["position", "inset", "translate", "width", "height", "box-sizing"])
    box.style.setProperty(name, drawn.getPropertyValue(name));
  card.append(box);
  const { right, bottom, height } = box.getBoundingClientRect();
  box.remove();
  const inset = parseFloat(drawn.paddingInlineEnd);
  return { right: right - inset, bottom, wraps: height > 2 * parseFloat(drawn.lineHeight) };
}"""


def test_a_narrow_column_s_place_reads_on_one_line(browser, serve):
    """The words by the pointer stand over the cards the user aims among, and a narrow
    column doesn't break its own name in them."""
    page = open_page(
        browser,
        serve(SQUEEZED_BOARD_PAGE.replace('label="Lane', 'label="Reading lane')),
    )
    held = page.locator("#sq-card-0")
    page.mouse.move(*centre(held.locator(".lf-grip")))
    page.mouse.down()
    page.mouse.move(*centre(page.locator("#sq-card-2")), steps=4)
    expect(held).to_have_attribute("data-lf-hand", re.compile("Reading lane 2, . of 2"))
    assert not held.evaluate(HAND)["wraps"]
    page.keyboard.press("Escape")
    page.mouse.up()


def test_the_leaf_icon_leaves_a_held_card_s_place_readable(browser, serve):
    """A phone's user holds a card at the window's foot, under its grip, to scroll down.
    The Leaf icon stands in that corner."""
    context = browser.new_context(
        viewport={"width": 390, "height": 500}, has_touch=True
    )
    page = open_page(browser, serve(TALL_BOARD_PAGE), context=context)
    held = page.locator("#sq-card-0")
    x, y = centre(held.locator(".lf-grip"))
    page.mouse.move(x, y)
    page.mouse.down()
    # A thumb coming down the window strays outward.
    page.mouse.move(x + 24, 490, steps=8)
    expect(held).to_have_attribute("data-lf-hand", re.compile("Lane 0, "))
    words, leaf = held.evaluate(HAND), page.locator(".lf-fp-leaf").bounding_box()
    assert words["bottom"] > leaf["y"]
    assert words["right"] <= leaf["x"]
    page.keyboard.press("Escape")
    page.mouse.up()


def test_a_mouse_on_a_card_s_words_selects_them(browser, serve):
    """A user points at the words of a card to comment on them. A mouse dragged across them
    selects them and leaves the card where it is, and its grip still drags it after."""
    page = open_page(browser, serve(BOARD_PAGE))
    words = page.locator("#card-heater strong").bounding_box()
    page.mouse.move(words["x"] + 1, words["y"] + words["height"] / 2)
    page.mouse.down()
    page.mouse.move(words["x"] + 60, words["y"] + words["height"] / 2, steps=6)
    assert page.evaluate("getSelection().toString().length") > 3
    expect(page.locator(".lf-lift")).to_have_count(0)
    expect(page.locator("#sprint")).not_to_have_attribute("style", re.compile("hand"))
    page.mouse.up()
    page.mouse.move(*centre(page.locator("#card-heater .lf-grip")))
    page.mouse.down()
    page.mouse.move(*centre(page.locator("#col-done")), steps=5)
    with sending(page, "the drop"):
        page.mouse.up()
    expect(page.locator("#col-done > #card-heater")).to_have_count(1)


# A finger on a grip that moves 60px down at once, or once it has rested. Playwright's
# touchscreen only taps. The page's clock is the browser's, so the rest is a real one.
FINGER = """async (grip, rests) => {
  const { x, y, width, height } = grip.getBoundingClientRect();
  const at = { clientX: x + width / 2, clientY: y + height / 2 };
  const send = (type, dy = 0) => grip.dispatchEvent(new PointerEvent(type, {
    bubbles: true, composed: true, cancelable: true, pointerId: 7, pointerType: "touch",
    isPrimary: true, button: type === "pointermove" ? -1 : 0,
    buttons: type === "pointerup" ? 0 : 1, clientX: at.clientX, clientY: at.clientY + dy,
  }));
  const start = send("pointerdown") && performance.now();
  while (rests && performance.now() - start < 200) await new Promise(requestAnimationFrame);
  for (let dy = 10; dy <= 60; dy += 10) send("pointermove", dy);
}"""


def test_a_swipe_that_starts_on_a_grip_moves_nothing(browser, serve):
    """A phone's user scrolls with a thumb that often comes down on a grip. A finger drags
    a card only once it has rested on its grip, and a second finger leaves it in hand."""
    page = open_page(browser, serve(TALL_BOARD_PAGE))
    grip = page.locator("#sq-card-0 .lf-grip")
    grip.evaluate(FINGER, False)
    rendered(page)
    expect(page.locator(".lf-lift")).to_have_count(0)
    expect(grip).not_to_be_focused()
    grip.dispatch_event(
        "pointerup", {"pointerId": 7, "pointerType": "touch", "isPrimary": True}
    )
    grip.evaluate(FINGER, True)
    held = page.locator("#sq-card-0.lf-inhand")
    expect(held).to_have_count(1)
    words = held.evaluate(HAND)
    second = {"pointerId": 8, "pointerType": "touch", "buttons": 1, "clientX": 5}
    page.locator("#sq-card-3").dispatch_event("pointerdown", second)
    page.locator("#sq-card-3").dispatch_event("pointermove", second)
    rendered(page)
    expect(held).to_have_count(1)
    assert held.evaluate(HAND) == words
    page.keyboard.press("Escape")
    expect(page.locator(".lf-lift")).to_have_count(0)


GRIPPED_CARD_PAGE = leaf_page(
    "Gripped card",
    """
<h1 id="t">Release triage</h1>
<lf-board id="gripped">
  <lf-column id="col-a" label="Fix in 2.4.1">
    <lf-card id="card-a" label="Webhook retries ignore the Retry-After header">      <strong>Webhook retries ignore the Retry-After header</strong> Three partners rate limit us during their own deploys, and we back off on a fixed
      schedule that ignores what they asked for.</lf-card>
  </lf-column>
  <lf-column id="col-b" label="Defer">
    <lf-card id="plain" label="Plain"><strong>Plain</strong> The importer is wired.</lf-card>
    <lf-card id="element" label="Element"><strong>Element</strong> The <em>importer</em> is wired.</lf-card>
    <lf-card id="paragraph" label="Paragraph"><strong>Paragraph</strong> <p>The importer is wired.</p></lf-card>
  </lf-column>
  <lf-column id="col-c" label="Repro"></lf-column>
</lf-board>
""",
    # Justified, so each full line ends where the card lets it rather than at a word.
    head="<style>#card-a { text-align: justify; }</style>",
)


def test_a_card_s_title_clears_its_grip_and_its_prose_starts_under_it(
    browser, serve, subtests
):
    """Below the title a card's prose reads alike, however the author wrote it, and runs
    the card's whole width."""
    page = open_page(browser, serve(GRIPPED_CARD_PAGE))

    with subtests.test("only the title clears the grip"):
        # The grip stands at the card's top corner and the lines beside it, the title's,
        # stop short of it; the prose below runs the card's whole width, rather than in a
        # column that keeps clear of the grip down the card's full height. No
        # line stands under the grip's box, so a press there is always the grip's.
        measured = page.locator("#card-a").evaluate(
            """(card) => {
            const grip = card.querySelector('.lf-grip').getBoundingClientRect();
            const range = document.createRange(), lines = [];
            const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                if (node.parentElement.closest('.lf-grip') || !node.textContent.trim()) continue;
                range.selectNodeContents(node);
                for (const r of range.getClientRects())
                    lines.push({title: node.parentElement.matches('strong'),
                                top: r.top, bottom: r.bottom, right: r.right});
            }
            const beside = (l) => l.top < grip.bottom && l.bottom > grip.top;
            return {
                under: lines.filter((l) => beside(l) && l.right > grip.left).length,
                titleBeside: lines.some((l) => l.title && beside(l)),
                // Past the grip's left edge is the room the column held back.
                prose: lines.filter((l) => !l.title && !beside(l)).slice(0, -1)
                    .map((l) => Math.round(l.right - grip.left)),
            };
        }"""
        )
        assert measured["titleBeside"], measured
        assert measured["under"] == 0, measured
        # Every full line of prose below the grip runs into the room beneath it.
        assert measured["prose"] and all(d > 0 for d in measured["prose"]), measured

    with subtests.test("the prose starts under its title in every shape"):
        # Authors follow a card's title with a plain sentence, one holding an inline
        # element, or a paragraph, and each card reads alike: the title's margin set a
        # sentence holding an element 2px lower than a plain one, and a paragraph's
        # margin set it 13px lower.
        gaps = page.evaluate(
            """() => Object.fromEntries(['plain', 'element', 'paragraph'].map((id) => {
              const card = document.getElementById(id);
              const title = card.querySelector('strong');
              const walk = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
              walk.currentNode = title.lastChild;
              let text = walk.nextNode();
              while (!text.data.trim()) text = walk.nextNode();
              const range = document.createRange();
              range.selectNodeContents(text);
              return [id, range.getClientRects()[0].top - title.getBoundingClientRect().bottom];
            }))"""
        )
        for shape in ("element", "paragraph"):
            assert gaps[shape] == pytest.approx(gaps["plain"], abs=1), gaps


GRIPPED_BLOCK_CARD_PAGE = leaf_page(
    "Gripped block card",
    """
<h1 id="t">Release triage</h1>
<lf-board id="gripped">
  <lf-column id="col-a" label="Fix in 2.4.1">
    <lf-card id="card-a" label="Retries ignore Retry-After">      <strong>Retries ignore Retry-After</strong> <pre id="card-a-code">retry(after=fixed(30))</pre>
      <p id="card-a-note">Three partners rate limit us during their own deploys.</p>
    </lf-card>
  </lf-column>
</lf-board>
""",
)


def test_a_grip_taller_than_its_title_leaves_the_blocks_under_it_their_width(
    browser, serve
):
    """The grip, a symbol's face tall, reaches past a one-line title. A block after the
    title that lays itself out on its own (a pre), set beside the grip's room for its
    whole height, would be narrower than the card; a block after the title clears the
    grip and takes the card's width, and nothing stands under the grip's box."""
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(browser, serve(GRIPPED_BLOCK_CARD_PAGE), context=context)
    measured = page.locator("#card-a").evaluate(
        """(card) => {
        const grip = card.querySelector('.lf-grip').getBoundingClientRect();
        const s = getComputedStyle(card), box = card.getBoundingClientRect();
        const content = box.width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)
            - parseFloat(s.borderLeftWidth) - parseFloat(s.borderRightWidth);
        const title = card.querySelector('strong')
            .getBoundingClientRect();
        const blocks = ['#card-a-code', '#card-a-note'].map((id) =>
            card.querySelector(id).getBoundingClientRect());
        const under = (b) => b.top < grip.bottom && b.bottom > grip.top
            && b.right > grip.left;
        return {grip: Math.round(grip.height), title: Math.round(title.height),
                widths: blocks.map((b) => Math.round(content - b.width)),
                under: blocks.filter(under).length};
    }"""
    )
    # The premise: the grip reaches past the title's one line.
    assert measured["grip"] > measured["title"], measured
    assert measured["widths"] == [0, 0], measured
    assert measured["under"] == 0, measured


def test_a_phone_board_stacks_its_columns_and_moves_a_card_by_its_destination_buttons(
    browser, serve
):
    """A phone stacks the board's columns, each the board's width and its own height,
    and moves a card without a distant drop target.

    The board paged sideways here, one column wide with a sliver of the next as the
    cue, which left one column on screen, every other behind a sideways swipe nothing
    else on the page asks for, and each column stretched to the tallest one's height.
    Stacked, every column is a scroll down away, and a card still cannot be dragged to a
    distant column under a finger, so the phone offers every other column on the card.
    """
    context = browser.new_context(
        viewport={"width": 390, "height": 900}, has_touch=True
    )
    page = open_page(browser, serve(SQUEEZED_BOARD_PAGE), context=context)
    columns_of = """board => {
        const box = board.getBoundingClientRect();
        const columns = [...board.querySelectorAll('lf-column')]
          .map(column => column.getBoundingClientRect());
        return {board: box, columns,
                scrolls: board.scrollWidth > board.clientWidth};
    }"""
    measured = page.locator("#crowd").evaluate(columns_of)
    board = measured["board"]
    columns = measured["columns"]
    assert len(columns) == 8, measured
    for column in columns:
        assert abs(column["left"] - board["left"]) <= 1, measured
        assert abs(column["right"] - board["right"]) <= 1, measured
    for above, below in pairwise(columns):
        assert above["bottom"] <= below["top"], measured
    assert not measured["scrolls"], measured

    card = page.locator("#sq-card-0")
    expect(card.locator(".lf-grip")).to_be_visible()
    to_lane_1 = card.get_by_role("button", name="Move Perch 0 to Lane 1")
    expect(to_lane_1).to_be_visible()
    with sending(page, "the phone category move"):
        to_lane_1.tap()
    expect(page.locator("#sq-col-1 > #sq-card-0")).to_have_count(1)
    # Each column is its own height: the emptied lane stands at its floor above the lane
    # now holding two cards.
    after = page.locator("#crowd").evaluate(columns_of)
    emptied, filled = after["columns"][:2]
    assert emptied["height"] < filled["height"], after
    assert emptied["bottom"] <= filled["top"], after

    to_lane_0 = card.get_by_role("button", name="Move Perch 0 to Lane 0")
    expect(to_lane_0).to_be_visible()
    with sending(page, "the phone return move"):
        to_lane_0.tap()
    expect(page.locator("#sq-col-0 > #sq-card-0")).to_have_count(1)


INBOX_PAGE = leaf_page(
    "inbox",
    """
<h1 id="t">Reports</h1>
<lf-board id="triage">
  <lf-column id="inbox" label="Inbox">
"""
    + "".join(
        f"""    <lf-card id="report-{i}" label="Report {i}"{' for="answer"' if i == 22 else ""}><strong>Report {i}</strong> The warden heard it at dawn, and again before the rain.</lf-card>
"""
        for i in range(30)
    )
    + """  </lf-column>
  <lf-column id="later" label="Later" value="later"></lf-column>
</lf-board>
<lf-group id="asked" label="Report 22">
  <h2 id="asked-h">Report 22</h2>
  <lf-options id="answer">
    <lf-option id="answer-now" value="now">Now</lf-option>
    <lf-option id="answer-later" value="later">Later</lf-option>
  </lf-options>
</lf-group>
""",
)


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_a_tapped_move_leaves_the_user_at_the_next_card(engine, request, serve):
    """A tapped card can land many windows below, so the view stays where it was. A key on
    the same button takes the view along, since the next key acts on the card it moved."""
    browser = request.getfixturevalue(engine)
    context = browser.new_context(
        viewport={"width": 390, "height": 900}, has_touch=True
    )
    page = open_page(browser, serve(INBOX_PAGE), context=context)
    page.locator("#report-1 .lf-grip").tap()
    expect(page.locator("#report-1 .lf-grip")).to_be_focused()
    page.locator("#report-10").evaluate("card => card.scrollIntoView()")
    for i in (10, 11):
        # Report 10 moves with another card's grip focused, and report 11 with its own.
        if i == 11:
            page.locator("#report-11 .lf-grip").tap()
        button = page.get_by_role("button", name=f"Move Report {i} to Later")
        with sending(page, "the tapped move"):
            button.tap()
        expect(page.locator(f"#later > #report-{i}")).to_have_count(1)
        scroll_settled(page)
        expect(page.locator(f"#report-{i + 1}")).to_be_in_viewport(ratio=0.99)
    page.get_by_role("button", name="Move Report 12 to Later").focus()
    with sending(page, "the pressed move"):
        page.keyboard.press("Enter")
    expect(page.locator("#later > #report-12")).to_be_in_viewport(ratio=0.99)
    expect(page.locator("#report-12 .lf-grip")).to_be_focused()


def test_keys_after_a_press_on_a_grip_take_the_view_along(browser, serve):
    page = open_page(browser, serve(INBOX_PAGE))
    for i in (1, 2):
        page.locator(f"#report-{i} .lf-grip").click()
    page.keyboard.press("Enter")
    for _ in range(14):
        page.keyboard.press("ArrowDown")
    scroll_settled(page)
    expect(page.locator("#report-2")).to_be_in_viewport(ratio=0.99)
    with sending(page, "the drop"):
        page.keyboard.press("Enter")
    expect(page.locator("#inbox > lf-card").nth(16)).to_have_id("report-2")


def test_the_keys_act_on_the_card_a_drag_moved(browser, serve):
    """The user was on another control when they took the card by its grip."""
    source = BOARD_PAGE.replace(
        "<lf-board", "<button id='other'>Other</button><lf-board"
    )
    page = open_page(browser, serve(source))
    page.locator("#other").click()
    page.mouse.move(*centre(page.locator("#card-heater .lf-grip")))
    page.mouse.down()
    page.mouse.move(*centre(page.locator("#col-done")), steps=5)
    with sending(page, "the drop"):
        page.mouse.up()
    expect(page.locator("#col-done > #card-heater .lf-grip")).to_be_focused()
    page.keyboard.press("Enter")
    page.keyboard.press("ArrowLeft")
    expect(page.locator("#col-todo > #card-heater")).to_have_count(1)


def test_a_drag_takes_over_a_card_the_keys_hold(browser, serve):
    page = open_page(browser, serve(BOARD_PAGE))
    page.locator("#card-heater .lf-grip").focus()
    page.keyboard.press("Enter")
    page.keyboard.press("ArrowRight")
    expect(page.locator("#col-done > #card-heater")).to_have_count(1)
    page.mouse.move(*centre(page.locator("#card-heater .lf-grip")))
    page.mouse.down()
    baffle = page.locator("#card-baffle").bounding_box()
    page.mouse.move(
        baffle["x"] + baffle["width"] / 2, baffle["y"] + baffle["height"] - 4, steps=6
    )
    expect(page.locator("#card-baffle.lf-lands-after")).to_have_count(1)
    expect(page.locator("#col-done > #card-heater.lf-inhand")).to_have_count(1)
    with sending(page, "the drop"):
        page.mouse.up()
    expect(page.locator("#col-todo > lf-card").last).to_have_id("card-heater")
    assert [e["verb"] for e in actions(serve.page_dir)] == ["move"]


def test_a_finger_that_lifts_as_its_card_crosses_drops_it_there(browser, serve):
    """The browser refuses to capture a pointer it no longer holds, as it refuses 77."""
    page = open_page(browser, serve(BOARD_PAGE))
    grip = page.locator("#card-heater .lf-grip")
    x, y = centre(grip)
    over = centre(page.locator("#col-done"))

    def hears(kind, x, y):
        grip.dispatch_event(
            kind,
            {
                "pointerId": 77,
                "isPrimary": True,
                "buttons": 1,
                "button": 0,
                "clientX": x,
                "clientY": y,
            },
        )

    hears("pointerdown", x, y)
    hears("pointermove", x + 8, y)
    expect(page.locator(".lf-inhand")).to_have_count(1)
    hears("pointermove", *over)
    expect(page.locator("#col-done.lf-lands-in")).to_have_count(1)
    with sending(page, "the drop"):
        hears("pointerup", *over)
    expect(page.locator(".lf-inhand")).to_have_count(0)
    expect(page.locator("#col-done > #card-heater")).to_have_count(1)


# The last move and the release in one task, as a busy page hears them, which the driver
# can't send.
RELEASED_AS_IT_CROSSES = """(grip, [clientX, clientY]) => {
  const { pointerId } = window.pressed;
  for (const type of ["pointermove", "pointerup"])
    grip.dispatchEvent(new PointerEvent(type, {
      bubbles: true, composed: true, clientX, clientY, pointerId, pointerType: "mouse",
      isPrimary: true, buttons: type === "pointerup" ? 0 : 1,
    }));
}"""


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_dragging_a_card_from_far_down_a_board_holds_the_page_still(
    engine, request, serve
):
    """The column a card goes to can end far above the window. The drop leaves focus on the
    card's grip, in view or not. Report 21's release arrives with the move that crosses,
    and report 22's owner moves it once more after the drop."""
    page = open_page(request.getfixturevalue(engine), serve(INBOX_PAGE))
    page.locator("#report-20").evaluate(
        "card => card.scrollIntoView({block: 'center'})"
    )
    scroll_settled(page)
    before = page.evaluate("scrollY")
    page.evaluate(
        "() => addEventListener('pointerdown', (event) => { window.pressed = event; })"
    )
    later = page.locator("#later").bounding_box()
    # The user has clicked the first card's grip, which holds focus until they drag it.
    page.locator("#report-20 .lf-grip").click()
    for i in (20, 21, 22):
        grip = page.locator(f"#report-{i} .lf-grip")
        x, y = centre(grip)
        over_later = later["x"] + later["width"] / 2, y + 20
        page.mouse.move(x, y)
        page.mouse.down()
        with sending(page, "the drop"):
            if i == 21:
                page.mouse.move(x + 8, y)
                expect(page.locator(".lf-inhand")).to_have_count(1)
                grip.evaluate(RELEASED_AS_IT_CROSSES, over_later)
            else:
                page.mouse.move(*over_later)
                expect(page.locator("#later.lf-lands-in")).to_have_count(1)
                # The line can be far above the window, so the words say the place.
                assert "Later, " in page.locator(f"#report-{i}").evaluate(
                    "card => getComputedStyle(card, '::after').content"
                )
                scroll_settled(page)
                assert page.evaluate("scrollY") == before, i
            page.mouse.up()
        expect(page.locator(f"#later > #report-{i}")).to_have_count(1)
        expect(page.locator(".lf-inhand")).to_have_count(0)
        expect(grip).to_be_focused()
        scroll_settled(page)
        assert page.evaluate("scrollY") == before, i


# Frames wait in `held` from here on, as behind a long task.
HOLD_FRAMES = """() => {
  const { requestAnimationFrame, cancelAnimationFrame } = window;
  const held = new Map();
  let last = 0;
  window.requestAnimationFrame = (run) => (held.set(--last, run), last);
  window.cancelAnimationFrame = (id) => held.delete(id) || cancelAnimationFrame(id);
  window.letFramesGo = () => {
    Object.assign(window, { requestAnimationFrame, cancelAnimationFrame });
    held.forEach((run) => requestAnimationFrame(run));
  };
}"""


def test_a_text_box_clicked_straight_after_a_drop_keeps_the_keys(browser, serve):
    """A drop leaves focus on the card's grip a frame later, which can come late."""
    source = BOARD_PAGE.replace("<lf-board", '<input id="note" /><lf-board', 1)
    page = open_page(browser, serve(source))
    x, y = centre(page.locator("#card-heater .lf-grip"))
    over = centre(page.locator("#col-done"))
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(*over, steps=4)
    expect(page.locator("#col-done.lf-lands-in")).to_have_count(1)
    page.evaluate(HOLD_FRAMES)
    with sending(page, "the drop"):
        page.mouse.up()
        page.locator("#note").click()
        page.keyboard.type("bring ")
        page.evaluate("letFramesGo()")
    rendered(page)
    page.keyboard.type("wellies")
    assert page.locator("#note").input_value() == "bring wellies"


def test_a_drag_straight_after_a_drop_leaves_the_user_on_its_own_card(browser, serve):
    page = open_page(browser, serve(BOARD_PAGE))
    done = centre(page.locator("#col-done"))
    page.mouse.move(*centre(page.locator("#card-heater .lf-grip")))
    page.mouse.down()
    page.mouse.move(*done, steps=4)
    expect(page.locator("#col-done.lf-lands-in")).to_have_count(1)
    page.evaluate(HOLD_FRAMES)
    with sending(page, "the first drop"):
        page.mouse.up()
        page.mouse.move(*centre(page.locator("#card-baffle .lf-grip")))
        page.mouse.down()
        page.mouse.move(*done, steps=4)
        expect(page.locator("#card-baffle.lf-inhand")).to_have_count(1)
        page.evaluate("letFramesGo()")
    rendered(page)
    with sending(page, "the second drop"):
        page.mouse.up()
    expect(page.locator("#col-done > #card-baffle .lf-grip")).to_be_focused()


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_a_grip_under_selected_words_drags_its_card(engine, request, serve):
    page = open_page(request.getfixturevalue(engine), serve(INBOX_PAGE))
    page.evaluate(
        """() => getSelection().setBaseAndExtent(
          document.querySelector("#report-1 strong"), 0,
          document.querySelector("#report-4 strong"), 1)"""
    )
    x, y = centre(page.locator("#report-2 .lf-grip"))
    later = page.locator("#later").bounding_box()
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(later["x"] + later["width"] / 2, y, steps=6)
    with sending(page, "the drop"):
        page.mouse.up()
    expect(page.locator("#later > #report-2")).to_have_count(1)


ANSWERS_BOARD_PAGE = leaf_page(
    "proposals",
    """
<h1 id="t">Proposals</h1>
<lf-group id="rail-section" label="Keep the rail beside the text">
  <h2 id="rail-section-h">Keep the rail beside the text</h2>
  <lf-options id="rail">
    <lf-option id="rail-next" value="next">Next</lf-option>
    <lf-option id="rail-later" value="later" selected>Later</lf-option>
  </lf-options>
</lf-group>
<lf-board id="plan">
  <lf-column id="col-open" label="Undecided"></lf-column>
  <lf-column id="col-next" label="Next" value="next"></lf-column>
  <lf-column id="col-later" label="Later" value="later">
    <lf-card id="card-rail" label="Keep the rail" for="rail"><strong>Keep the rail</strong></lf-card>
  </lf-column>
</lf-board>
""",
)


def test_a_pending_drop_draws_other_choices_and_the_next_reading(browser, serve):
    """A drop keeps its card where it landed until the board gets a replacement
    reading. Other cards can still follow their own choices during the drop."""
    source = ANSWERS_BOARD_PAGE.replace(
        '<lf-column id="col-open" label="Undecided"></lf-column>',
        '<lf-column id="col-open" label="Undecided">'
        '<lf-card id="notes" label="Notes">Notes</lf-card></lf-column>',
    )
    page = open_page(browser, live_url(serve(source)))
    board = page.locator("#plan")
    held = []

    def hold_move(route):
        body = route.request.post_data_json
        if body.get("widget") == "plan" and body.get("verb") == "move":
            held.append((route, body["attempt"]))
            return
        route.continue_()

    page.route("**/api/event", hold_move)
    page.locator("#notes .lf-grip").focus()
    for key in ("Enter", "ArrowRight", "Enter"):
        page.keyboard.press(key)
    try:
        expect(board.locator("#col-next > #notes")).to_have_count(1)
        expect(board.locator("#col-later > #card-rail")).to_have_count(1)
        page.locator("#rail-next").click()
        expect(board.locator("#col-next > #card-rail")).to_have_count(1)
        expect(board.locator("#col-next > #notes")).to_have_count(1)

        # Refusing the board move restores the previous placement while keeping the
        # other card where its choice put it.
        assert held, "expected the board move request to be held"
        route, attempt = held.pop()
        route.fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": attempt,
                "error": "refused",
                "final": True,
            },
        )
        expect(board.locator("#col-open > #notes")).to_have_count(1)
        expect(board.locator("#col-next > #card-rail")).to_have_count(1)
    finally:
        for route, attempt in held:
            route.fulfill(
                status=400,
                json={
                    "ok": False,
                    "attempt": attempt,
                    "error": "refused",
                    "final": True,
                },
            )
        page.unroute("**/api/event")
    consume_browser_errors(page, http_error_console(400))


def test_a_section_and_a_board_answer_one_decision(browser, serve):
    """The card shows the section's answer and changes it through the section's own
    command, so a pick and a drop are one fact at one coordinate, and both views follow
    its undo, its refusal and a version that rewrites the picked option, which takes
    the pick back and leaves the card undecided."""
    page = open_page(browser, live_url(serve(ANSWERS_BOARD_PAGE)))
    grip = page.locator("#card-rail .lf-grip")

    def stands(column, option):
        expect(page.locator(f"#{column} > #card-rail")).to_have_count(1)
        chosen = page.locator("#rail lf-option[selected]")
        if option:
            expect(chosen).to_have_attribute("id", option)
        else:
            expect(chosen).to_have_count(0)

    def drop(key):
        grip.focus()
        for press in ("Enter", key, "Enter"):
            page.keyboard.press(press)

    def picks():
        return [
            (event["widget"], event["verb"], event["detail"])
            for event in events_model.read_events(serve.page_dir)
            if event["kind"] == "action"
        ]

    with sending(page, "the pick"):
        page.locator("#rail-next").click()
    stands("col-next", "rail-next")
    with sending(page, "the drop"):
        drop("ArrowLeft")
    stands("col-open", None)
    assert picks() == [
        ("rail", "choose", {"value": ["rail-next"]}),
        ("rail", "choose", {"value": []}),
    ]

    page.locator("#rail-section").scroll_into_view_if_needed()
    undo(page)
    stands("col-next", "rail-next")
    # The options record the drop under the card's words, so Undo names the move.
    expect(page.locator(".lf-live")).to_have_text(
        "Undone: Moved “Keep the rail” to Undecided just now"
    )

    (serve.page_dir / "index.html").write_text(
        ANSWERS_BOARD_PAGE.replace(
            '<lf-option id="rail-next" value="next">',
            '<lf-option id="rail-next" value="next" restated>',
        )
    )
    assert stamp(serve.page_dir, "Ask again").exit_code == 0
    told(page)
    stands("col-open", None)

    def refuse(route):
        attempt = route.request.post_data_json["attempt"]
        body = {"ok": False, "attempt": attempt, "error": "refused", "final": True}
        route.fulfill(status=400, json=body)

    page.route("**/api/event", refuse)
    with page.expect_response(lambda response: "/api/event" in response.url):
        drop("ArrowRight")
    stands("col-open", None)
    page.unroute("**/api/event")
    consume_browser_errors(page, http_error_console(400))
    assert len(picks()) == 2


def test_a_card_that_shows_an_answer_leads_to_its_question(browser, serve):
    source = ANSWERS_BOARD_PAGE.replace(
        '<lf-column id="col-next" label="Next" value="next"></lf-column>',
        '<lf-column id="col-next" label="Next" value="next">'
        '<lf-card id="card-own" label="Own link" for="rail">'
        '<strong><a href="#t">Own link</a></strong></lf-card></lf-column>',
    ).replace("<lf-board", '<div style="height: 200vh"></div><lf-board')
    page = open_page(browser, serve(source))
    link = page.get_by_role("link", name="Keep the rail")
    link.scroll_into_view_if_needed()
    expect(page.locator("#rail")).not_to_be_in_viewport()
    link.click()
    expect(page.locator("#rail")).to_be_in_viewport()
    expect(page.get_by_role("link", name="Own link")).to_have_attribute("href", "#t")


def test_a_card_offers_the_columns_its_choice_takes_once_the_choice_arrives(
    browser, serve
):
    """A board first draws before the question's choice reaches its card, which Leaf
    sets once the question has reported it. A card the markup already stands in its
    choice's column then still offers a button for each other column the choice
    takes, once the choice arrives."""
    page = open_page(browser, live_url(serve(ANSWERS_BOARD_PAGE)))
    expect(page.locator("#col-later > #card-rail")).to_have_count(1)
    for column, offered in (
        ("col-open", True),
        ("col-next", True),
        ("col-later", False),
    ):
        expect(
            page.locator(f'#card-rail [data-lf-board-target="{column}"]')
        ).to_have_js_property("hidden", not offered)


def test_a_drop_asks_the_widget_whose_choice_the_card_shows(browser, serve):
    """A card's authored `for` binds both the choice it displays and the widget its
    drop asks, including after a revision rebinds `for` to another question."""
    source = ANSWERS_BOARD_PAGE.replace(
        '<lf-board id="plan">',
        '<lf-group id="other-section" label="Keep the other rail?">'
        '<h2 id="other-section-h">Keep the other rail?</h2><lf-options id="other">'
        '<lf-option id="other-next" value="next">Next</lf-option>'
        '<lf-option id="other-later" value="later">Later</lf-option>'
        '</lf-options></lf-group><lf-board id="plan">',
    )
    page = open_page(browser, live_url(serve(source)))
    expect(page.locator("#col-later > #card-rail")).to_have_count(1)

    # A revision pointing `for` from `rail` to `other` moves the card to `other`'s
    # undecided column and routes a drop to `other`.
    stamp_page(
        serve.page_dir,
        source.replace('for="rail"', 'for="other"'),
        "rebind card shows",
    )
    told(page)
    expect(page.locator("#col-open > #card-rail")).to_have_count(1)

    with sending(page, "the drop"):
        page.locator("#card-rail .lf-grip").focus()
        for press in ("Enter", "ArrowRight", "Enter"):
            page.keyboard.press(press)
    expect(page.locator("#col-next > #card-rail")).to_have_count(1)
    assert [
        (event["widget"], event["verb"], event["detail"])
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "action"
    ] == [("other", "choose", {"value": ["other-next"]})]


def test_a_card_with_shows_never_stands_by_a_board_move(browser, serve):
    """The append door admits a board move of a card with `for`, which the board's
    module never sends. Such a move in the log leaves the card in the column its
    choice names."""
    page = open_page(browser, live_url(serve(ANSWERS_BOARD_PAGE)))
    expect(page.locator("#col-later > #card-rail")).to_have_count(1)

    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "plan",
            "verb": "move",
            "detail": {"unit": "card-rail", "value": "col-next", "rank": "i"},
        },
    )
    told(page)
    expect(page.locator("#col-later > #card-rail")).to_have_count(1)


def test_an_answer_naming_no_one_column_stands_with_the_undecided(browser, serve):
    """A card stands in the first column without a `value` while its answer names no
    one column: a pick whose value no column holds, or the picks of a `multiple`
    question that name different values."""
    source = (
        ANSWERS_BOARD_PAGE.replace(
            '<lf-option id="rail-later" value="later" selected>Later</lf-option>',
            '<lf-option id="rail-later" value="later" selected>Later</lf-option>'
            '<lf-option id="rail-someday" value="someday">Someday</lf-option>',
        )
        .replace(
            '<lf-board id="plan">',
            '<lf-group id="pager-section" label="Page the on-call">'
            '<h2 id="pager-section-h">Page the on-call</h2>'
            '<lf-options id="pager" multiple>'
            '<lf-option id="pager-next" value="next">Next</lf-option>'
            '<lf-option id="pager-later" value="later">Later</lf-option>'
            '</lf-options></lf-group><lf-board id="plan">',
        )
        .replace(
            '<lf-column id="col-open" label="Undecided"></lf-column>',
            '<lf-column id="col-open" label="Undecided">'
            '<lf-card id="card-pager" label="Page the on-call" for="pager">'
            "<strong>Page the on-call</strong></lf-card></lf-column>",
        )
    )
    page = open_page(browser, live_url(serve(source)))
    expect(page.locator("#col-later > #card-rail")).to_have_count(1)
    with sending(page, "the pick"):
        page.locator("#rail-someday").click()
    expect(page.locator("#col-open > #card-rail")).to_have_count(1)

    with sending(page, "the pick"):
        page.locator("#pager-next").click()
    expect(page.locator("#col-next > #card-pager")).to_have_count(1)
    with sending(page, "the pick"):
        page.locator("#pager-later").click()
    expect(page.locator("#col-open > #card-pager")).to_have_count(1)


def test_an_option_without_a_value_answers_with_its_id(browser, serve):
    """An option that carries no `value` answers with its id, so a column whose `value`
    is that id holds the card while the option is picked, and a drop there picks it. A
    card whose `for` is empty shows no answer, and is the board's own to move."""
    source = (
        ANSWERS_BOARD_PAGE.replace(' value="next">Next<', ">Next<")
        .replace(' value="later" selected>Later<', " selected>Later<")
        .replace('label="Next" value="next"', 'label="Next" value="rail-next"')
        .replace('label="Later" value="later"', 'label="Later" value="rail-later"')
        .replace(
            '<lf-column id="col-open" label="Undecided"></lf-column>',
            '<lf-column id="col-open" label="Undecided">'
            '<lf-card id="card-own" label="Own" for="">'
            "<strong>Own</strong></lf-card></lf-column>",
        )
    )
    assert source.count(' value="rail-') == 2
    page = open_page(browser, live_url(serve(source)))
    expect(page.locator("#col-later > #card-rail")).to_have_count(1)

    with sending(page, "the drop"):
        page.locator("#card-rail .lf-grip").focus()
        for press in ("Enter", "ArrowLeft", "Enter"):
            page.keyboard.press(press)
    expect(page.locator("#col-next > #card-rail")).to_have_count(1)
    expect(page.locator("#rail-next")).to_have_attribute("selected", "")

    with sending(page, "the move"):
        page.locator("#card-own .lf-grip").focus()
        for press in ("Enter", "ArrowRight", "Enter"):
            page.keyboard.press(press)
    expect(page.locator("#col-next > #card-own")).to_have_count(1)
    assert [
        (event["widget"], event["verb"], event["detail"].get("unit"))
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "action"
    ] == [("rail", "choose", None), ("plan", "move", "card-own")]


def centre(locator):
    box = locator.bounding_box()
    return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2


def test_a_column_two_options_name_takes_no_drop(browser, serve, subtests):
    """Two options carrying one `value` land a card in the same column, and a pick of
    either stands it there. A drop names only the value, not which of the two the user
    picks, so the column takes no drop of that card: it offers no button, a pointer
    drag marks no slot in it, the grip's arrow passes over it, and no pick of both
    options reaches the log. A card that no other column takes has nothing to offer:
    its grip is disabled and it shows no destinations."""
    source = (
        ANSWERS_BOARD_PAGE.replace(
            '<lf-option id="rail-next" value="next">Next</lf-option>',
            '<lf-option id="rail-next" value="next">Next</lf-option>'
            '<lf-option id="rail-soon" value="next">Soon</lf-option>',
        )
        .replace(
            '<lf-board id="plan">',
            '<lf-group id="pager-section" label="Page the on-call">'
            '<h2 id="pager-section-h">Page the on-call</h2>'
            '<lf-options id="pager">'
            '<lf-option id="pager-now" value="next">Now</lf-option>'
            '<lf-option id="pager-soon" value="next">Soon</lf-option>'
            '<lf-option id="pager-q3" value="later">Third quarter</lf-option>'
            '<lf-option id="pager-q4" value="later">Fourth quarter</lf-option>'
            '</lf-options></lf-group><lf-board id="plan">',
        )
        .replace(
            '<lf-column id="col-open" label="Undecided"></lf-column>',
            '<lf-column id="col-open" label="Undecided">'
            '<lf-card id="card-pager" label="Page the on-call" for="pager">'
            "<strong>Page the on-call</strong></lf-card></lf-column>",
        )
    )
    assert source.count(' value="next"') == 5 and 'for="pager"' in source
    page = open_page(browser, live_url(serve(source)))
    resized(page, 1200, 1400)

    def picks():
        return [
            (event["widget"], event["verb"], event["detail"])
            for event in events_model.read_events(serve.page_dir)
            if event["kind"] == "action"
        ]

    with subtests.test(card="one no other column takes"):
        # Each column with a value is named by two of the question's options, and the
        # card stands with the undecided.
        pager = page.locator("#card-pager")
        expect(page.locator("#col-open > #card-pager")).to_have_count(1)
        expect(pager.locator(".lf-grip")).to_have_attribute("aria-disabled", "true")
        expect(pager.locator(".lf-board-destinations")).to_have_js_property(
            "hidden", True
        )
        # Once a pick stands it in a column, the undecided column takes it back.
        with sending(page, "the pick"):
            page.locator("#pager-now").click()
        expect(page.locator("#col-next > #card-pager")).to_have_count(1)
        expect(pager.locator(".lf-grip")).to_have_attribute("aria-disabled", "false")
        expect(pager.locator(".lf-board-destinations")).to_have_js_property(
            "hidden", False
        )
        expect(pager.locator('[data-lf-board-target="col-open"]')).to_have_js_property(
            "hidden", False
        )
        assert picks() == [("pager", "choose", {"value": ["pager-now"]})]

    with subtests.test(card="one a column two options name"):
        card = page.locator("#card-rail")
        expect(page.locator("#col-later > #card-rail")).to_have_count(1)
        expect(card.locator('[data-lf-board-target="col-open"]')).to_have_js_property(
            "hidden", False
        )
        expect(card.locator('[data-lf-board-target="col-next"]')).to_have_js_property(
            "hidden", True
        )

        # A pointer drag resting over the column marks no slot there.
        page.mouse.move(*centre(card.locator(".lf-grip")))
        page.mouse.down()
        over_next = centre(page.locator("#col-next"))
        page.mouse.move(*over_next, steps=5)
        expect(card).to_have_class(re.compile(r"\blf-inhand\b"))
        page.mouse.move(over_next[0] + 2, over_next[1])
        rendered(page)
        expect(page.locator(".lf-lands-in")).to_have_count(0)
        # The same drag still drops where a column takes the card.
        page.mouse.move(*centre(page.locator("#col-open")), steps=5)
        expect(page.locator("#col-open.lf-lands-in")).to_have_count(1)
        with sending(page, "the pointer drop"):
            page.mouse.up()
        expect(page.locator("#col-open > #card-rail")).to_have_count(1)
        expect(page.locator("#rail lf-option[selected]")).to_have_count(0)

        # The grip's arrow passes over the column on its way to the next that takes it.
        with sending(page, "the keyboard drop"):
            card.locator(".lf-grip").focus()
            for press in ("Enter", "ArrowRight", "Enter"):
                page.keyboard.press(press)
        expect(page.locator("#col-later > #card-rail")).to_have_count(1)
        with sending(page, "the pick"):
            page.locator("#rail-soon").click()
        expect(page.locator("#col-next > #card-rail")).to_have_count(1)
        assert picks()[1:] == [
            ("rail", "choose", {"value": []}),
            ("rail", "choose", {"value": ["rail-later"]}),
            ("rail", "choose", {"value": ["rail-soon"]}),
        ]


TWO_BOARDS_PAGE = leaf_page(
    "two boards",
    """
<h1 id="t">Two sprints</h1>
<lf-board id="a">
  <lf-column id="a-todo" label="Todo">
    <lf-card id="card-a" label="Heated perch"><strong>Heated perch</strong></lf-card>
  </lf-column>
  <lf-column id="a-done" label="Done"></lf-column>
</lf-board>
<lf-board id="b">
  <lf-column id="b-todo" label="Todo">
    <lf-card id="card-b" label="Squirrel baffle"><strong>Squirrel baffle</strong></lf-card>
  </lf-column>
  <lf-column id="b-done" label="Done"></lf-column>
</lf-board>
""",
)


def test_a_card_stays_in_its_own_board(browser, serve):
    """A pointer drag resting over another board's column marks no slot there, and the
    same drag still drops in a column of the card's own board."""
    page = open_page(browser, live_url(serve(TWO_BOARDS_PAGE)))
    card = page.locator("#card-a")

    page.mouse.move(*centre(card.locator(".lf-grip")))
    page.mouse.down()
    over_other = centre(page.locator("#b-todo"))
    page.mouse.move(*over_other, steps=5)
    expect(card).to_have_class(re.compile(r"\blf-inhand\b"))
    page.mouse.move(over_other[0] + 2, over_other[1])
    rendered(page)
    expect(page.locator(".lf-lands-in")).to_have_count(0)

    page.mouse.move(*centre(page.locator("#a-done")), steps=5)
    expect(page.locator("#a-done.lf-lands-in")).to_have_count(1)
    with sending(page, "the pointer drop"):
        page.mouse.up()
    expect(page.locator("#a-done > #card-a")).to_have_count(1)
    expect(page.locator("lf-board#b lf-card")).to_have_count(1)


def test_a_column_s_dot_leads_its_name_on_a_right_to_left_page(browser, serve):
    """A column's dot stands where its name starts, on the right in Arabic, rather than
    at the name's end beside the count."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Right to left",
                """<div dir="rtl"><h1>مراجعة</h1><lf-board id="work">
<lf-column id="next" label="التالي" tone="ok"><lf-card id="one">واحد</lf-card></lf-column>
</lf-board></div>""",
            )
        ),
        context=browser.new_context(viewport={"width": 390, "height": 844}),
    )
    name = page.locator("#next > .lf-column-name")
    words = name.evaluate("""name => {
      const range = document.createRange();
      range.selectNodeContents(name);
      const box = name.getBoundingClientRect(), text = range.getBoundingClientRect();
      return {left: text.left - box.left, right: box.right - text.right};
    }""")
    assert words["right"] >= 14
    heading = Image.open(io.BytesIO(name.screenshot())).convert("RGB")
    lead = heading.crop((heading.width - 12, 0, heading.width, heading.height))
    assert any(green > red + 40 for red, green, _blue in rgb_pixels(lead))
