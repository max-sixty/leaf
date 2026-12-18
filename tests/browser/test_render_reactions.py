"""Reactions: one-press emoji on a passage, an item, or a reply."""

import json
import re

import pytest
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import (
    PANEL_PAGE,
    PROPOSED_PAGE,
    SUGGESTION_PAGE,
    live_url,
    panel_comment,
)
from render_cases_layout import (
    assert_drawn_in,
    button_radius,
    token_colour,
)
from render_cases_navigation import (
    patch_value,
    pending_text,
)
from render_cases_widgets import (
    GENERIC_VISUAL_LAYER,
    GENERIC_VISUAL_PAGE,
    GENERIC_VISUAL_WIDGETS,
    PART_DIAGRAM_PAGE,
)
from render_harness import (
    PANEL,
    PREVIEW,
    RELEASE_FOCUS,
    ROOT,
    accessible_details,
    available_commands,
    expect_on_me,
    expect_open_threads,
    expect_panel_says,
    expect_preview_words,
    held_frames,
    holding,
    leaf_page,
    long_press,
    margins_laid_out,
    open_page,
    open_threads,
    page_comment,
    panel_settled,
    preview_parts,
    resized,
    round_trip,
    scroll_settled,
    select,
    selection_field,
    sending,
    suggestion_control,
    told,
    wait_for_revision,
    write,
)

from browser.margin.test_pins import FOLDING_PAGE
from browser.startup.test_changes_in_place import revise
from browser.test_render_outbox import undo_offered
from browser.threads import open_panel_thread
from leaf.agents import thread as thread_model
from leaf.log import event_log as events_model
from leaf.log import events as event_folds_model
from leaf.records import page_data as page_data_model
from leaf.source.render_probes import rendered, wait_until_ready
from leaf_dev.browser import PANEL_THREAD

# The keys of the bar's other responses, in each engine.
ENGINES = pytest.mark.parametrize(
    "engine", ["browser", "firefox_browser", "webkit_browser"]
)

pytestmark = pytest.mark.shifts_unsurveyed

MARGIN_RESPONSES = '[data-lf-margin-entry-owner="responses"]'
# A thread's marker in its target's margin item, which a reaction's thread wears as a
# comment's does.
THREAD_MARKER = '.lf-margin-marker[data-lf-kinds~="comment"]'

# What the threads on the page paint, read off it: the ranges in the comment highlight
# (their words, whitespace dropped, the way the corpus reads a comment's mark) and the
# target of every thread marker in the margin.
PAINTED = """() => ({
  washed: [...(CSS.highlights.get('lf-mark') ?? [])].map(r => r.toString().replace(/\\s/g, '')).join(''),
  threads: [...document.querySelectorAll('.lf-margin-cluster .lf-margin-marker[data-lf-kinds~="comment"]')]
    .map(m => m.closest('[data-lf-margin-for]').dataset.lfMarginFor),
  projected: [...document.querySelectorAll('[data-lf-mark]')].length,
})"""

# Interaction state never adds a second mark to a margin entry; durable agent workflow
# paints the whole control instead.
PAINTS_STATE_MARK = """el => {
  const mark = getComputedStyle(el, '::after');
  return mark.content === '\"\"' && parseFloat(mark.width) > 0
    && parseFloat(mark.height) > 0 && mark.backgroundColor !== 'rgba(0, 0, 0, 0)';
}"""


def select_paragraph(page, selector):
    """Drag across most of one paragraph, the way the anchor tests do."""
    box = page.locator(selector).bounding_box()
    select(
        page,
        (box["x"] + 4, box["y"] + 6),
        (box["x"] + box["width"] - 8, box["y"] + box["height"] - 6),
        steps=16,
    )


NEAREST_HINT = """(selector) => {
  const target = document.querySelector(selector).getBoundingClientRect();
  return [...document.querySelectorAll('.lf-select-mode-hint')]
    .sort((a, b) => {
      const ar = a.getBoundingClientRect(), br = b.getBoundingClientRect();
      return Math.hypot(ar.left - target.left, ar.top - target.top)
           - Math.hypot(br.left - target.left, br.top - target.top);
    })[0].dataset.lfHintCode;
}"""


def hint_code(page, selector, hints):
    """Press `s` and hand back the code the hint nearest one target carries.

    The codes are the layer's to hand out, so a test naming one names whichever target
    the run gave it to. `hints` is the count the page offers, asserted before the codes
    are read: the overlay paints on a frame of its own, and a read before it lands finds
    no hint to be nearest to.
    """
    page.keyboard.press("s")
    expect(page.locator(".lf-select-mode-hint")).to_have_count(hints)
    return page.evaluate(NEAREST_HINT, selector)


def focus_item(page, selector):
    """Stand on an item without opening its margin disclosure. A second stand on one
    item leaves the stop the first lent it, which a restated value would rewrite."""
    item = page.locator(selector)
    item.evaluate(
        "node => { if (node.getAttribute('tabindex') !== '-1') node.tabIndex = -1;"
        " node.focus({preventScroll: true}); }"
    )
    expect(item).to_be_focused()


def painted(page, targets):
    """Wait for the margin to show a thread marker at exactly these targets, then
    return the whole reading. `data-lf-applied` counts replayed actions and covers no
    comment, so the paint itself is the fact a reaction's arrival states."""
    page.wait_for_function(
        "(want) => JSON.stringify((" + PAINTED + ")().threads) === want",
        arg=json.dumps(targets, separators=(",", ":")),
    )
    return page.evaluate(PAINTED)


def test_a_late_reaction_in_force_does_not_move_the_readable_column(browser, serve):
    """Passive information may join the RHS after presentation without claiming space."""
    page = open_page(browser, serve(PANEL_PAGE))
    resized(page, 1440, 900)
    column = page.locator("main").evaluate(
        "el => { const box = el.getBoundingClientRect(); return [box.left, box.right]; }"
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "emoji": "👍",
            "anchor": {"element": "how-store"},
        },
    )
    told(page)
    painted(page, ["how-store"])
    assert (
        page.locator("main").evaluate(
            "el => { const box = el.getBoundingClientRect(); return [box.left, box.right]; }"
        )
        == column
    )


def test_a_reaction_press_opens_a_thread_and_a_second_press_takes_it_back(
    browser, serve
):
    """The cheapest legal answer to a passage: select, press one emoji. What the log
    gets is a comment carrying the emoji in place of words, on the anchor a comment
    from the same bar would carry — the same capture — so the file meets it the way it
    meets a comment. What the page gets is what a comment gets: the words marked as a
    comment's, a thread marker in the margin level with the paragraph, a row in Threads
    and its count, and a card that opens on the emoji. Pressing the emoji again on the
    same passage sends the ordinary undo naming the event, and the thread goes with
    the gesture."""
    page = open_page(browser, serve(PANEL_PAGE))
    select_paragraph(page, "#how-store")
    bar = page.locator(".lf-anchored-comment-box")
    expect(bar).to_be_visible()
    expect(bar.locator(".lf-response-control")).to_be_visible()
    expect(bar.locator(".lf-response-control")).not_to_be_focused()
    page.keyboard.press("c")
    expect(bar.locator(".lf-response-control")).to_have_attribute(
        "placeholder", re.compile(r"^Comment… .*⏎$")
    )
    expect(bar.locator(".lf-response-control")).to_have_attribute(
        "aria-label", re.compile(r"^Comment")
    )
    expect(
        bar.get_by_role("button", name="Other responses", exact=True)
    ).to_be_visible()
    expect(bar.locator(".lf-react:visible")).to_have_count(0)
    expect(bar.locator(".lf-response-control")).to_be_focused()
    page.keyboard.press("Tab")
    surface = bar
    expect(bar).to_be_visible()
    expect(bar.locator(".lf-response-control")).to_be_visible()
    expect(surface.locator(".lf-response-options")).to_be_visible()
    expect(surface.locator(".lf-react:visible")).to_have_count(6)
    assert surface.locator(
        ".lf-react:visible > .lf-response-action-glyph"
    ).evaluate_all("glyphs => glyphs.map(glyph => glyph.textContent)") == [
        "👍",
        "❌",
        "🤔",
        "✂️",
        "🔎",
        "🎯",
    ]
    expect(surface.get_by_role("button", name="Suggest", exact=True)).to_be_focused()

    held = []
    page.route("**/api/event", lambda route: held.append(route))
    surface.locator('.lf-react[data-lf-emoji="✂️"]').click()
    holding(page, held, 1, "the reaction the press marks with")
    expect(bar).to_be_hidden()
    shown = painted(page, ["how-store"])
    assert "holdseveryedit" in shown["washed"], shown

    held[0].continue_()
    page.unroute("**/api/event")
    round_trip(page)
    sent = events_model.read_events(serve.page_dir)[-1]
    assert sent["kind"] == "comment" and sent["emoji"] == "✂️" and "text" not in sent
    assert sent["anchor"]["element"] == "how-store"
    assert "holds every edit" in sent["anchor"]["quote"]
    expect(bar).to_be_hidden()  # the thread is the receipt
    assert shown["projected"] == 0
    # The thread's marker joins the target's one complete RHS item, which stands level
    # with the block's first line in the margin.
    level = page.evaluate(
        """() => {
          const p = document.querySelector('#how-store').getBoundingClientRect();
          const marker = document.querySelector('.lf-margin-cluster .lf-margin-marker[data-lf-kinds~="comment"]');
          const item = marker.closest('.lf-margin-cluster');
          const g = item.getBoundingClientRect();
          return { dy: g.top - p.top, right: g.left - p.right,
                   target: item.dataset.lfMarginFor,
                   clusters: document.querySelectorAll(
                     '.lf-margin-cluster[data-lf-margin-for="how-store"]').length };
        }"""
    )
    assert (
        -2 <= level["dy"] <= 6
        and level["right"] > 0
        and level["target"] == "how-store"
        and level["clusters"] == 1
    ), level
    # A thread like any other: Threads lists it and counts it, and its card opens on
    # the emoji.
    expect_open_threads(page, 1)
    open_threads(page)
    expect(page.locator(".lf-fp-thread")).to_have_count(1)
    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)
    item = page.locator('.lf-margin-cluster[data-lf-margin-for="how-store"]')
    expect(item).to_have_attribute("data-lf-place", "rail")
    item.locator(THREAD_MARKER).click()
    root = page.locator(f'.lf-margin-preview .lf-msg[data-lf-event="{sent["id"]}"]')
    expect(root.locator(".lf-react-said")).to_have_text("✂️")
    # The card opens in its reply, as any thread's does: Escape leaves the reply for the
    # thread, and a second takes the card down.
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    expect(page.locator(".lf-margin-preview")).to_be_hidden()
    # The bar raised on the same passage again says the reaction stands, and pressing
    # its emoji again takes it back.
    select_paragraph(page, "#how-store")
    expect(bar).to_be_visible()
    page.evaluate(RELEASE_FOCUS)
    page.keyboard.press("e")
    surface = bar
    expect(item).to_have_count(1)
    expect(item.locator(MARGIN_RESPONSES)).to_have_count(0)
    expect(surface.locator(".lf-react:visible")).to_have_count(6)
    expect(surface.locator('.lf-react[data-lf-emoji="✂️"]')).to_have_attribute(
        "aria-pressed", "true"
    )
    expect(surface.locator('.lf-react[data-lf-emoji="👍"]')).to_have_attribute(
        "aria-pressed", "false"
    )
    with sending(page, "the take-back the second press makes"):
        surface.locator('.lf-react[data-lf-emoji="✂️"]').click()
    withdrawn = events_model.read_events(serve.page_dir)[-1]
    assert withdrawn["kind"] == "undo" and withdrawn["undoes"] == sent["id"]
    round_trip(page)
    assert painted(page, []) == {"washed": "", "threads": [], "projected": 0}
    expect_open_threads(page, 0)


def test_a_reaction_stays_pressed_on_its_words_after_an_edit_beside_them(
    browser, serve
):
    """A revision that rewrites the words beside a reacted passage changes the context
    the reaction's anchor recorded, but not where its words stand. The bar raised on
    them again shows the emoji pressed, and pressing it takes the reaction back rather
    than putting on a second."""
    page = open_page(browser, live_url(serve(PANEL_PAGE)))
    bar = page.locator(".lf-anchored-comment-box")
    thumb = bar.locator('.lf-react[data-lf-emoji="👍"]')
    select_paragraph(page, "#how-store")
    expect(bar).to_be_visible()
    page.evaluate(RELEASE_FOCUS)
    page.keyboard.press("e")
    with sending(page, "the reaction"):
        thumb.click()
    sent = events_model.read_events(serve.page_dir)[-1]
    assert sent["kind"] == "comment" and "works" in sent["anchor"]["prefix"], sent

    revise(serve.page_dir, ("How it works", "How it runs"))
    wait_for_revision(page, 2)
    painted(page, ["how-store"])
    select_paragraph(page, "#how-store")
    expect(bar).to_be_visible()
    page.evaluate(RELEASE_FOCUS)
    page.keyboard.press("e")
    expect(thumb).to_have_attribute("aria-pressed", "true")
    with sending(page, "the take-back"):
        thumb.click()
    withdrawn = events_model.read_events(serve.page_dir)[-1]
    assert withdrawn["kind"] == "undo" and withdrawn["undoes"] == sent["id"], withdrawn


def test_an_open_picker_shows_a_reaction_another_tab_puts_on(browser, serve):
    """The picker's chips say what a press does while it stays open. A reaction another
    tab puts on the same words shows pressed as it arrives, so a press here takes it
    back, as the chip says."""
    url = serve(PANEL_PAGE)
    here, there = open_page(browser, url), open_page(browser, url)
    thumbs = []
    for page in (here, there):
        select_paragraph(page, "#how-store")
        bar = page.locator(".lf-anchored-comment-box")
        expect(bar).to_be_visible()
        page.evaluate(RELEASE_FOCUS)
        page.keyboard.press("e")
        thumb = bar.locator('.lf-react[data-lf-emoji="👍"]')
        expect(thumb).to_have_attribute("aria-pressed", "false")
        thumbs.append(thumb)
    with sending(there, "the other tab's reaction"):
        thumbs[1].click()
    sent = events_model.read_events(serve.page_dir)[-1]
    assert sent["kind"] == "comment" and sent["emoji"] == "👍", sent
    told(here)
    expect(thumbs[0]).to_have_attribute("aria-pressed", "true")


def test_e_immediately_opens_the_selection_s_reactions_and_digit_chooses(
    browser, serve
):
    """The shortcut unfolds the comment's reactions before digits become live."""
    page = open_page(browser, serve(PANEL_PAGE))
    select_paragraph(page, "#how-cap")
    page.evaluate(RELEASE_FOCUS)
    page.keyboard.press("e")

    surface = page.locator(".lf-anchored-comment-box")
    expect(surface.locator(".lf-response-options")).to_be_visible()
    expect(surface.locator(".lf-react:visible")).to_have_count(6)

    with sending(page, "the reaction 2 chose"):
        page.keyboard.press("2")
    sent = events_model.read_events(serve.page_dir)[-1]
    assert sent["kind"] == "comment" and sent["emoji"] == "❌"
    assert sent["anchor"]["element"] == "how-cap"


def test_comment_reaction_digits_stop_at_nine_for_a_larger_vocabulary(browser, serve):
    """Every declared reaction remains visible, but only real single-digit keys bind."""
    registry = json.loads((ROOT / "packages/default/registry.json").read_text())
    extra = [*registry["$reactions"]["emoji"], "🍎", "🍐", "🍊", "🍋", "🍌"]
    page = open_page(
        browser,
        serve(PANEL_PAGE, layer_registry={"$reactions": {"emoji": extra}}),
    )
    select_paragraph(page, "#how-cap")
    page.keyboard.press("c")
    page.keyboard.press("Tab")

    bar = page.locator(".lf-anchored-comment-box")
    expect(bar.locator(".lf-react:visible")).to_have_count(11)
    # The options take focus on the frame after they open.
    expect(bar.locator(".lf-response-options :focus")).to_have_count(1)
    with sending(page, "the ninth reaction shortcut"):
        page.keyboard.press("9")
    sent = events_model.read_events(serve.page_dir)[-1]
    assert sent["kind"] == "comment" and sent["emoji"] == "🍊"


@pytest.mark.parametrize("scheme", ["light", "dark"])
def test_selected_reactions_wear_the_user_green_face(browser, serve, scheme):
    """A reaction in force in the margin wears the user's green wash and contour,
    matching reactions in message strips and picked options, without painting a
    second witness on top of itself.
    """
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Reaction selection",
                '<p><lf-suggestion id="reaction-target"><lf-old>A passage to react to.'
                "</lf-old><lf-new>A revised passage to react to.</lf-new>"
                "</lf-suggestion></p>",
            )
        ),
    )
    page.emulate_media(color_scheme=scheme)
    resized(page, 1440, 900)
    read = """button => {
      const face = getComputedStyle(button);
      return {ink: face.color, ring: face.borderTopColor, fill: face.backgroundColor};
    }"""

    # The press applied, and not merely delivered, before the reopen below asks for the row
    # again. `round_trip` ends on what the page has heard back, and the margin renders that
    # state after it. A reopen placed in that gap presses `e` at a cluster the arriving
    # state is about to rebuild, so the row either never opens or is closed under the
    # press. The wait on the wire comes first because a post the browser has not reported
    # yet is not pending, and a trip that ends before the press is in the wire leaves
    # nothing for `told` to wait on either.
    def stands(press):
        with sending(page, "the reaction"):
            press()
        told(page)

    def assert_selected_face(reaction, reopen):
        expect(reaction).to_be_visible()
        expect(reaction).to_have_attribute("aria-pressed", "false")
        page.mouse.move(0, 0)
        resting = reaction.evaluate(read)
        assert reaction.evaluate(PAINTS_STATE_MARK) is False
        reaction.hover()
        neutral_hover = reaction.evaluate(read)
        assert neutral_hover["ink"] == resting["ink"]
        assert neutral_hover["ring"] == resting["ring"]
        assert neutral_hover["fill"] != resting["fill"]
        assert reaction.evaluate(PAINTS_STATE_MARK) is False
        stands(reaction.click)
        reopen()
        expect(reaction).to_be_visible()
        expect(reaction).to_have_attribute("aria-pressed", "true")
        page.mouse.move(0, 0)
        selected = {
            "ink": resting["ink"],
            "ring": token_colour(page, "--lf-ok"),
            "fill": token_colour(page, "--lf-ok-wash"),
        }
        assert reaction.evaluate(read) == selected
        assert reaction.evaluate(PAINTS_STATE_MARK) is False
        reaction.hover()
        assert reaction.evaluate(read) == selected
        assert reaction.evaluate(PAINTS_STATE_MARK) is False
        page.mouse.move(0, 0)
        page.keyboard.press("Tab")
        reaction.focus()
        expect(reaction).to_be_focused()
        assert reaction.evaluate("node => node.matches(':focus-visible')")
        assert reaction.evaluate(read) == selected
        stands(reaction.click)
        reopen()
        expect(reaction).to_be_visible()
        expect(reaction).to_have_attribute("aria-pressed", "false")
        page.mouse.move(0, 0)
        assert reaction.evaluate(read) == resting
        assert reaction.evaluate(PAINTS_STATE_MARK) is False

    item = page.locator('.lf-margin-cluster[data-lf-margin-for="reaction-target"]')

    def open_margin_reactions():
        item.locator("[data-lf-margin-entry-key=accept]").focus()
        page.keyboard.press("e")
        expect(item.locator(f"{MARGIN_RESPONSES}:visible")).to_have_count(6)

    open_margin_reactions()
    assert_selected_face(
        item.get_by_role("button", name="👍", exact=True), open_margin_reactions
    )


def test_tab_opens_the_comment_picker_with_individual_emoji_buttons(browser, serve):
    """Tab opens reaction choices without moving or replacing the compact field.

    Each declared emoji is its own margin entry, and its accessible name.
    Digits remain optional accelerators in declaration order. Once the surface has been
    dismissed, `e` is no longer a live page command. Opening Threads does not add an
    unanchored page-wide reaction target.
    """
    page = open_page(browser, serve(PANEL_PAGE))
    select_paragraph(page, "#how-cap")
    bar = page.locator(".lf-anchored-comment-box")
    expect(bar).to_be_visible()
    expect(bar.locator(".lf-response-control")).not_to_be_focused()
    page.keyboard.press("c")
    page.keyboard.press("Tab")
    surface = bar.locator(".lf-response-options")
    expect(surface).to_be_visible()
    expect(surface.locator(".lf-react:visible")).to_have_count(6)
    expect(surface.locator(".lf-react.lf-response-action:visible")).to_have_count(6)
    expect(surface.get_by_role("button", name="Suggest", exact=True)).to_be_visible()
    expect(bar.locator(".lf-response-control")).to_be_visible()
    labels = surface.locator(".lf-react:visible").evaluate_all(
        "els => els.map(el => el.getAttribute('aria-label'))"
    )
    assert labels == ["👍", "❌", "🤔", "✂️", "🔎", "🎯"]
    expect(surface.get_by_role("button", name="Suggest", exact=True)).to_be_focused()
    reaction = surface.locator('[data-lf-emoji="👍"]')
    face = """node => {
      const style = getComputedStyle(node);
      return {fill: style.backgroundColor, border: style.borderTopColor,
              outline: style.outlineStyle, ring: style.outlineColor};
    }"""
    page.mouse.move(0, 0)
    resting_face = reaction.evaluate(face)
    reaction.hover()
    assert reaction.evaluate(face) != resting_face
    page.mouse.move(0, 0)
    for emoji in ["👍", "❌", "🤔", "✂️", "🔎", "🎯"]:
        page.keyboard.press("ArrowRight")
        focused = surface.locator(f'[data-lf-emoji="{emoji}"]')
        expect(focused).to_be_focused()
        assert focused.evaluate(face)["outline"] == "solid"
        assert focused.evaluate(face)["ring"] != resting_face["ring"]
    page.keyboard.press("ArrowRight")
    expect(surface.get_by_role("button", name="Suggest", exact=True)).to_be_focused()
    # The options stand whole around the ring, so a step says no position.
    assert (
        page.evaluate("async () => (await window.__lfCheckApi()).walkPosition()")
        is None
    )
    assert (
        surface.locator(".lf-response-control:visible, .lf-react:visible").evaluate_all(
            """els => new Set(els.map(el => {
              const box = el.getBoundingClientRect();
              return Math.round(box.y + box.height / 2);
            })).size"""
        )
        == 1
    )
    expect(surface.locator(".lf-key-badge")).to_have_count(0)
    with sending(page, "the ✂️ reaction"):
        page.keyboard.press("4")
    sent = events_model.read_events(serve.page_dir)[-1]
    assert (sent["kind"], sent["emoji"], sent["anchor"]["element"]) == (
        "comment",
        "✂️",
        "how-cap",
    )
    painted(page, ["how-cap"])
    expect(page.locator(".lf-anchored-comment-box")).to_be_hidden()
    # The sentence behind the row, off the register: the reference's z row names the
    # reaction and the passage it stands on, where it promised a generic take-back before.
    # The row asks the dispatcher's predicate, and it is dead for as long as the send
    # this sentence would name is a gesture no log read has accounted for. The paint
    # above arrives a turn before that reading does, so the reference is opened from the
    # moment the dispatcher offers the press, which is the fact `render_harness.undo`
    # waits on for the press itself.
    undo_offered(page)
    page.keyboard.press("?")
    expect(page.locator(".lf-command-reference")).to_be_visible()
    said = preview_parts(
        page.locator('.lf-command-reference-command[data-lf-command="history.undo"]')
    )
    assert any(
        re.match("^Undo: ✂️ reaction on “The store is capped.*” \\S", line)
        for line in said
    ), said
    page.keyboard.press("Escape")
    expect(page.locator(".lf-command-reference")).to_be_hidden()

    # Nothing selected: React is not a command, so the key opens no surface or notice.
    page.keyboard.press("Escape")
    page.evaluate("() => getSelection().removeAllRanges()")
    page.mouse.move(0, 0)
    page.evaluate(RELEASE_FOCUS)
    assert "reaction.open" not in available_commands(page)
    page.keyboard.press("e")
    rendered(page)
    expect_panel_says(page, "Select something to react to", says=False)
    expect(page.locator(PANEL)).not_to_have_attribute("data-lf-open", re.compile("."))
    expect(page.locator(".lf-anchored-comment-box")).to_be_hidden()

    # Neither Threads nor the page comment adds an unanchored reaction target.
    open_threads(page)
    expect(page.locator(".lf-floating-panel .lf-react-strip")).to_have_count(0)
    page_comment(page)
    expect(page.locator(".lf-floating-panel .lf-react-strip")).to_have_count(0)


def test_e_with_the_other_responses_open_moves_to_their_first_reaction(browser, serve):
    """`e` asks for the comment's reactions, so with Other responses already open it
    moves the user to their first reaction, each time it is pressed, and Enter there
    reacts."""
    page = open_page(browser, serve(PANEL_PAGE))
    select_paragraph(page, "#how-cap")
    bar = page.locator(".lf-anchored-comment-box")
    options = bar.locator(".lf-response-options")
    suggest = options.get_by_role("button", name="Suggest", exact=True)
    first = options.locator('.lf-react[data-lf-emoji="👍"]')
    page.keyboard.press("c")
    page.keyboard.press("Tab")
    expect(suggest).to_be_focused()
    page.keyboard.press("e")
    expect(first).to_be_focused()
    page.keyboard.press("ArrowLeft")
    expect(suggest).to_be_focused()
    page.keyboard.press("e")
    expect(first).to_be_focused()
    with sending(page, "the 👍 Enter pressed"):
        page.keyboard.press("Enter")
    sent = events_model.read_events(serve.page_dir)[-1]
    assert (sent["kind"], sent["emoji"], sent["anchor"]["element"]) == (
        "comment",
        "👍",
        "how-cap",
    )


@ENGINES
def test_the_other_responses_leave_the_box_its_keys_and_close_from_anywhere_in_the_box(
    request, serve, engine
):
    """The other responses stand over the bar that opened them. Their keys work on a
    choice, so in the box Enter still sends what it holds; and Escape, from anywhere in
    the bar, puts them away before it closes the box, handing the user back to it."""
    page = open_page(request.getfixturevalue(engine), serve(PANEL_PAGE))
    select_paragraph(page, "#how-cap")
    bar = page.locator(".lf-anchored-comment-box")
    field = bar.locator(".lf-response-control")
    options = bar.locator(".lf-response-options")
    more = bar.get_by_role("button", name="Other responses", exact=True)
    page.keyboard.press("c")
    expect(field).to_be_focused()
    page.keyboard.press("Tab")
    expect(options.get_by_role("button", name="Suggest", exact=True)).to_be_focused()
    # On the ⋯ that opened them, as Shift+Tab leaves the user where Tab reaches buttons.
    more.focus()
    expect(options).to_be_visible()
    page.keyboard.press("Escape")
    expect(options).to_be_hidden()
    expect(field).to_be_focused()

    page.keyboard.press("Tab")
    expect(options.get_by_role("button", name="Suggest", exact=True)).to_be_focused()
    field.focus()
    expect(options).to_be_visible()
    page.keyboard.type("Why cap it?")
    with sending(page, "the comment"):
        page.keyboard.press("Enter")
    sent = events_model.read_events(serve.page_dir)[-1]
    assert (sent["kind"], sent["text"], sent["anchor"]["element"]) == (
        "comment",
        "Why cap it?",
        "how-cap",
    )


def test_tab_walks_through_the_other_responses_and_out_of_the_box(browser, serve):
    """Tab walks the open choices and on out of the bar, which closes them and leaves
    the user where Tab went rather than back in the field, which would open them again
    and hold the keyboard in the bar."""
    page = open_page(browser, serve(PANEL_PAGE))
    select_paragraph(page, "#how-cap")
    bar = page.locator(".lf-anchored-comment-box")
    options = bar.locator(".lf-response-options")
    page.keyboard.press("c")
    page.keyboard.press("Tab")
    expect(options.get_by_role("button", name="Suggest", exact=True)).to_be_focused()
    inside = (
        "() => document.activeElement.closest('.lf-anchored-comment-box, .lf-response-options')"
        " !== null"
    )
    for _ in range(12):
        page.keyboard.press("Tab")
        if not page.evaluate(inside):
            break
    rendered(page)
    expect(options).to_be_hidden()
    assert not page.evaluate(inside)


@pytest.mark.parametrize(("width", "opener"), [(1440, "click"), (390, "keyboard")])
def test_reactions_keep_all_six_buttons_on_an_occupied_target(
    browser, serve, width, opener
):
    """Explicit reaction mode spends every margin entry on feedback, at either posture.

    Existing suggestion actions stay in the complete Page Map inventory instead of
    displacing reactions or adding an overflow detour. Pointer and keyboard activation
    still invoke the declared reaction with its target intact, and hand the user back to
    the action the reactions stood in place of, as Escape does.
    """
    page = open_page(browser, serve(SUGGESTION_PAGE))
    resized(page, width, 900)
    item = page.locator('[data-lf-margin-for="sug-refill"]')
    accept = item.locator('[data-lf-margin-entry-key="accept"]')
    # At 390px the pin stands whole or folds to its toggle for want of room, as the
    # host's serif face ends the target's last line (macOS folds it, Linux's DejaVu
    # doesn't). Tab reaches Accept either way: arriving on a folded toggle unfolds it
    # onto Accept, where a programmatic focus on the hidden Accept would do nothing.
    for _ in range(12):
        page.keyboard.press("Tab")
        if accept.evaluate("node => node === document.activeElement"):
            break
    expect(accept).to_be_focused()
    page.keyboard.press("e")
    choices = item.locator(f"{MARGIN_RESPONSES}:visible")
    expect(choices).to_have_count(6)
    expect(item.locator(".lf-margin-spill:visible")).to_have_count(0)
    expect(item.locator('[data-lf-margin-entry-key="accept"]:visible')).to_have_count(0)
    reaction = choices.nth(1)
    choices.first.focus()
    page.keyboard.press("ArrowRight")
    expect(reaction).to_be_focused()
    if opener == "click":
        with sending(page, "the direct reaction"):
            reaction.click()
    else:
        reaction.focus()
        expect(reaction).to_be_focused()
        with sending(page, "the direct reaction"):
            page.keyboard.press("Enter")
    sent = events_model.read_events(serve.page_dir)[-1]
    assert (sent["kind"], sent["emoji"], sent["anchor"]) == (
        "comment",
        "❌",
        {"element": "sug-refill"},
    )
    expect(item.locator(MARGIN_RESPONSES)).to_have_count(0)
    expect(accept).to_be_focused()


def test_the_reactions_hand_the_user_back_to_the_option_they_stood_in_place_of(
    browser, serve
):
    """Reactions raised from an option other than the cluster's primary hand the user
    back to that option as they go, by Escape or by a reaction pressed. A press whose
    reaction opens a thread there, which folds the option behind More, lands on More."""
    page = open_page(browser, serve(SUGGESTION_PAGE))
    resized(page, 1440, 900)
    item = page.locator('[data-lf-margin-for="sug-refill"]')
    reject = item.locator('[data-lf-margin-entry-key="reject"]')
    item.locator('[data-lf-margin-entry-key="accept"]').focus()
    page.keyboard.press("ArrowRight")
    expect(reject).to_be_focused()
    page.keyboard.press("e")
    expect(item.locator(f"{MARGIN_RESPONSES}:visible")).to_have_count(6)
    page.keyboard.press("Escape")
    expect(reject).to_be_focused()
    page.keyboard.press("e")
    expect(item.locator(f"{MARGIN_RESPONSES}:visible")).to_have_count(6)
    with sending(page, "the reaction 2 chose"):
        page.keyboard.press("2")
    expect(item.locator(":scope > .lf-margin-more")).to_be_focused()


def test_reactions_raised_from_a_folded_pin_s_toggle_take_the_focus(browser, serve):
    """The reactions unfold a folded pin, whose face then hides the toggle the user
    pressed `e` on. They land on the first choice and the choices stay up, rather than
    the hidden toggle reading as the user leaving the pin, which would put the choices
    away in the same frame and drop focus to the page."""
    page = open_page(browser, serve(FOLDING_PAGE))
    resized(page, 390, 844)
    margins_laid_out(page)
    row = page.locator('.lf-margin-cluster[data-lf-margin-for="s"]')
    expect(row).to_have_attribute("data-lf-folded", "")
    toggle = row.locator(".lf-margin-more")
    # Tab arrives on the toggle and unfolds it onto Accept; Escape folds it back and
    # hands the user to the toggle.
    for _ in range(12):
        page.keyboard.press("Tab")
        if row.evaluate("row => row.contains(document.activeElement)"):
            break
    expect(row.locator("[data-lf-margin-entry-key=accept]")).to_be_focused()
    page.keyboard.press("Escape")
    expect(toggle).to_be_focused()
    page.keyboard.press("e")
    choices = row.locator(f"{MARGIN_RESPONSES}:visible")
    expect(choices.first).to_be_focused()
    expect(choices).to_have_count(6)
    expect(toggle).to_be_hidden()


def test_a_printed_key_the_margin_s_reactions_leave_puts_them_away(browser, serve):
    """With a pin's reactions open, a printed key no row of theirs binds puts them away
    and runs nothing else, as it does in Go-to and a reply's reactions: `c` opens no
    comment box."""
    page = open_page(browser, serve(FOLDING_PAGE))
    resized(page, 390, 844)
    margins_laid_out(page)
    row = page.locator('.lf-margin-cluster[data-lf-margin-for="s"]')
    for _ in range(12):
        page.keyboard.press("Tab")
        if row.evaluate("row => row.contains(document.activeElement)"):
            break
    page.keyboard.press("Escape")
    page.keyboard.press("e")
    choices = row.locator(f"{MARGIN_RESPONSES}:visible")
    expect(choices.first).to_be_focused()
    page.keyboard.press("c")
    expect(choices).to_have_count(0)
    expect(page.locator("leaf-text")).not_to_be_focused()


def test_deciding_a_reaction_target_releases_its_temporary_choices(browser, serve):
    """A target whose reactions were raised can be decided from Page Map, and the
    decision leaves none of the reactions' temporary choices behind."""
    target, action = "sug-delete", "accept"
    page = open_page(browser, serve(PROPOSED_PAGE))
    item = page.locator(f'[data-lf-margin-for="{target}"]')
    item.locator('[data-lf-margin-entry-key="accept"]').focus()
    page.keyboard.press("e")
    expect(item.locator(f"{MARGIN_RESPONSES}:visible")).to_have_count(6)
    # A printed key the reactions leave puts them away, and Page Map holds the full
    # inventory, the decision the rail showed beside the reactions included.
    page.keyboard.press("g")
    expect(item.locator(f"{MARGIN_RESPONSES}:visible")).to_have_count(0)
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    sheet = page.get_by_role("dialog", name="Page Map", exact=True)
    decision = suggestion_control(sheet, target, action, visible=False)
    decision.focus()
    expect(decision).to_be_focused()
    with sending(page, "the map decision"):
        page.keyboard.press("Enter")
    sent = events_model.read_events(serve.page_dir)[-1]
    assert (sent["kind"], sent["widget"], sent["detail"]["outcome"]) == (
        "action",
        target,
        action,
    )
    expect(page.locator(MARGIN_RESPONSES)).to_have_count(0)
    # The empty box may rest beside the target focus stays on, where the margin has
    # room for it; no comment field stays open.
    expect(page.locator(".lf-anchored-comment-box:not([data-lf-rest])")).to_be_hidden()


def test_putting_a_reaction_down_folds_back_only_the_cluster_it_unfolded(
    browser, serve
):
    """A raise stands the choices in the target's own fold, so putting them down folds
    that cluster back rather than leaving an empty fold for the user to close. Only the
    cluster this raise unfolded: a raise that finds the user's own `…` already open
    borrows it, and putting the choices down leaves it open."""
    url = serve(SUGGESTION_PAGE)
    # A thread on the target gives its cluster more entries than it shows, so a fold.
    panel_comment(serve.page_dir, "Why refill?", {"element": "sug-refill"})
    page = open_page(browser, url)
    resized(page, 1920, 900)
    item = page.locator('[data-lf-margin-for="sug-refill"]')
    more = item.locator(":scope > .lf-margin-more")
    more.click()
    expect(item).to_have_attribute("data-lf-options-open", "")

    # Nor does the raise that finds the fold already open: the choices stand in a cluster
    # the user unfolded for themselves without changing its fold, so putting them down
    # leaves the fold where the press found it.
    item.locator('[data-lf-margin-entry-key="accept"]').focus()
    page.keyboard.press("e")
    expect(item.locator(f"{MARGIN_RESPONSES}:visible")).to_have_count(6)
    expect(item).to_have_attribute("data-lf-options-open", "")
    page.keyboard.press("Escape")
    expect(page.locator(MARGIN_RESPONSES)).to_have_count(0)
    expect(item).to_have_attribute("data-lf-options-open", "")

    # The raise that does unfold a cluster to stand its choices in still folds it back.
    option = item.locator(".lf-margin-options .lf-margin-entry:visible").first
    option.focus()
    expect(option).to_be_focused()
    page.keyboard.press("Escape")
    expect(more).to_be_visible()
    focus_item(page, "#sug-refill")
    # Explicit reaction mode borrows the target's margin cluster and remains
    # responsible for folding that cluster back.
    page.keyboard.press("e")
    surface = item.locator(f"{MARGIN_RESPONSES}:visible")
    expect(surface).to_have_count(6)
    page.keyboard.press("Escape")
    expect(surface).to_have_count(0)
    expect(more).to_be_visible()


def test_the_fold_a_put_down_takes_back_does_not_take_the_users_focus(browser, serve):
    """Disarming a response does not redirect focus or a press to its former target."""
    url = serve(SUGGESTION_PAGE)
    panel_comment(serve.page_dir, "Why refill?", {"element": "sug-refill"})
    page = open_page(browser, url)
    refill = page.locator('[data-lf-margin-for="sug-refill"]')
    thistle = page.locator('[data-lf-margin-for="sug-thistle"]')
    thistle_accept = thistle.locator('[data-lf-margin-entry-key="accept"]')

    def raise_choices_on_refill():
        focus_item(page, "#sug-refill")
        page.keyboard.press("e")
        expect(refill.locator(f"{MARGIN_RESPONSES}:visible")).to_have_count(6)
        expect(refill).to_have_attribute("data-lf-options-open", "")

    # The choices go when the user leaves for another target, without pulling focus
    # back to the cluster whose temporary responses are being removed.
    raise_choices_on_refill()
    thistle_accept.focus()
    page.keyboard.press("Escape")
    expect(page.locator(MARGIN_RESPONSES)).to_have_count(0)
    expect(refill.locator(".lf-margin-more")).to_be_visible()
    expect(thistle_accept).to_be_focused()

    # A subsequent activation reaches the newly focused target, never the target whose
    # reaction surface has just disappeared.
    raise_choices_on_refill()
    thistle_accept.focus()
    with sending(page, "the accept"):
        page.keyboard.press("Enter")
    sent = events_model.read_events(serve.page_dir)[-1]
    assert (sent["kind"], sent["widget"], sent["detail"]["outcome"]) == (
        "action",
        "sug-thistle",
        "accept",
    )


def test_a_focused_response_choice_wears_the_layer_s_band(browser, serve):
    """The response choice shares the comment field's solid focus ring. Read in the dark
    scheme, where a ring stated as a literal value rather than the token would show: the
    ring's ink (`--lf-ok`) states both schemes in one `light-dark()`."""
    page = open_page(browser, serve(PANEL_PAGE), color_scheme="dark")
    select_paragraph(page, "#how-cap")
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()
    page.keyboard.press("c")
    page.keyboard.press("Tab")
    suggest = (
        page.locator(".lf-anchored-comment-box")
        .get_by_role("button", name="Suggest", exact=True)
        .last
    )
    expect(suggest).to_be_focused()
    ring = suggest.evaluate("""node => {
      const ink = document.createElement('span');
      ink.style.color = 'var(--lf-ok)';
      node.append(ink);
      const here = getComputedStyle(ink).color;
      ink.remove();
      const band = getComputedStyle(document.documentElement)
        .getPropertyValue('--lf-focus-ring-w').trim();
      const style = getComputedStyle(node);
      return {outline: style.outlineStyle, color: style.outlineColor,
              width: style.outlineWidth, here, band};
    }""")
    assert (ring["outline"], ring["color"], ring["width"]) == (
        "solid",
        ring["here"],
        ring["band"],
    ), ring


@pytest.mark.parametrize("width", [390, 1280])
def test_suggestion_picker_preserves_the_comment_draft(browser, serve, width):
    """Changing response mode closes the picker and keeps the same native editor."""
    page = open_page(browser, serve(PANEL_PAGE))
    resized(page, width, 900)
    select_paragraph(page, "#how-cap")
    bar = page.locator(".lf-anchored-comment-box")
    field = bar.locator(".lf-response-control")
    write(field, "Keep this draft")
    original = field.element_handle()
    for label in ["Suggest", "Comment"]:
        field.press("Tab")
        # The picker's choice, not the field's submit: the submit takes the mode's
        # name in the frame after the switch, so until then both may say "Comment".
        choice = bar.locator(".lf-response-options").get_by_role(
            "button", name=label, exact=True
        )
        expect(choice).to_be_focused()
        choice.click()
        expect(bar.locator(".lf-response-options")).to_be_hidden()
        expect(field).to_be_focused()
        expect(field).to_have_js_property("value", "Keep this draft")
        assert field.evaluate("(field, original) => field === original", original)
    page.keyboard.press("Escape")
    expect(bar).to_be_hidden()


def test_comment_more_keeps_the_field_when_suggest_is_the_only_secondary_response(
    browser, serve
):
    """The action group has one disclosure contract independent of reactions."""
    page = open_page(
        browser,
        serve(PANEL_PAGE, layer_registry={"$reactions": {"emoji": []}}),
    )
    select_paragraph(page, "#how-cap")
    page.keyboard.press("c")
    field = page.locator(".lf-response-control")
    write(field, "Keep this draft")
    page.keyboard.press("Tab")
    bar = page.locator(".lf-anchored-comment-box")
    expect(bar.locator(".lf-response-options")).to_be_visible()
    expect(field).to_be_visible()
    expect(field).to_have_js_property("value", "Keep this draft")
    expect(bar.get_by_role("button", name="Suggest", exact=True)).to_be_focused()
    expect(bar.locator(".lf-react:visible")).to_have_count(0)
    page.keyboard.press("Escape")
    expect(field).to_be_focused()


# The field's box, with its corner as the platform draws it. `over` is
# how far that corner's arc reaches over the first line's opening: at the line's top edge
# the arc is `r - sqrt(r² - (r - y)²)` in from the side, and the first glyph starts at the
# border plus the padding, so a positive number says the arc is over the letter.
FIELD_BOX = """(t) => {
  const cs = getComputedStyle(t);
  const w = t.offsetWidth, h = t.offsetHeight;
  const r = Math.min(parseFloat(cs.borderRadius), h / 2, w / 2);
  const y = parseFloat(cs.borderTopWidth) + parseFloat(cs.paddingTop);
  const inset = parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
  const intrusion = y < r ? r - Math.sqrt(r * r - (r - y) * (r - y)) : 0;
  return {w, h, r, over: intrusion - inset, scrolls: t.scrollHeight > t.clientHeight + 1};
}"""

# The band a float may stand in, in viewport terms: the window the page shows over the
# columns it stands across, from its head to any chrome over those columns, such as the
# panel's row under the page column (dom/geometry.js, `shownWindow`), inside the gutters.
FLOAT_ROOM = """async (selector) => {
  const {left, right} = document.querySelector(selector).getBoundingClientRect();
  const shown = (await window.__lfWidgetApi()).shownWindow({across: {left, right}});
  return {top: shown.top, bottom: shown.bottom,
          right: Math.min(innerWidth, document.body.getBoundingClientRect().right) - 8};
}"""


def test_the_response_field_grows_across_its_box(browser, serve):
    """A one-line note uses the shared action corner. A longer one uses the width of
    its chosen rail and then wraps, growing through the room placement states — a dozen
    lines shows them all, and only one taller than the window the page shows scrolls,
    standing inside that band — and the corner stays fixed through all of that. On a
    narrow screen the same room caps the bar and the field spans it, since words take
    the picker trigger out of its corner. The sent message spans the card's padding,
    which its reply box runs over to the card's sides."""
    page = open_page(browser, serve(PANEL_PAGE))
    select_paragraph(page, "#how-store")
    bar = page.locator(".lf-anchored-comment-box")
    field = bar.locator(".lf-response-control")
    expect(field).to_be_visible()
    shared_radius = button_radius(page)
    field.click()
    rest = field.evaluate(FIELD_BOX)
    assert rest["r"] == float(shared_radius.removesuffix("px")) and rest["over"] < 0, (
        rest
    )

    write(field, "one\ntwo\nthree\nfour\nfive")
    tall = field.evaluate(FIELD_BOX)
    assert tall["h"] > rest["h"] and tall["w"] == rest["w"], (rest, tall)
    assert tall["over"] < 0, (rest, tall)  # the corner is not over the first line
    assert tall["r"] == rest["r"], (rest, tall)

    write(field, "\n".join(f"line {n}" for n in range(1, 15)))
    shown = field.evaluate(FIELD_BOX)
    assert shown["h"] > tall["h"] and not shown["scrolls"], (tall, shown)

    write(field, "\n".join(f"line {n}" for n in range(1, 80)))
    rendered(page)  # placeBox answers the input a frame later
    room = page.evaluate(FLOAT_ROOM, ".lf-anchored-comment-box")
    bounds = bar.bounding_box()
    assert field.evaluate(FIELD_BOX)["scrolls"], bounds
    assert bounds and room["top"] <= bounds["y"], (room, bounds)
    assert bounds["y"] + bounds["height"] <= room["bottom"], (room, bounds)

    write(
        field,
        "This paragraph reads well, but the second sentence assumes the user already "
        "knows what the earlier decision was. Could we link it, or restate it in a clause?",
    )
    rendered(page)
    wide = field.evaluate(FIELD_BOX)
    assert wide["w"] >= rest["w"] and wide["h"] > rest["h"], (
        rest,
        wide,
    )  # a rail already at its compact minimum wraps without moving or widening
    assert wide["over"] < 0 and wide["r"] == rest["r"], (rest, wide)
    bounds = bar.bounding_box()
    assert bounds and bounds["x"] + bounds["width"] <= room["right"], (room, bounds)
    page.keyboard.press("Escape")

    resized(page, 390, 900)
    select_paragraph(page, "#how-cap")
    expect(field).to_be_visible()
    field.click()
    write(
        field,
        "This paragraph reads well, but the second sentence assumes the user already "
        "knows what the earlier decision was.",
    )
    rendered(page)  # placeBox answers the input a frame later
    bounds = bar.bounding_box()
    narrow_field = field.bounding_box()
    assert bounds and 8 <= bounds["x"] and bounds["x"] + bounds["width"] <= 382, bounds
    content_right = bar.evaluate(
        "bar => bar.getBoundingClientRect().right"
        " - parseFloat(getComputedStyle(bar).paddingRight)"
    )
    expect(bar.get_by_role("button", name="Other responses", exact=True)).to_be_hidden()
    assert narrow_field["x"] + narrow_field["width"] == pytest.approx(
        content_right, abs=1
    ), narrow_field
    # A phone has no room for a card, so the draft is sent on a window that has.
    resized(page, 1200, 900)
    rendered(page)
    expect(field).to_be_focused()
    page.keyboard.press("Enter")
    card = page.locator(".lf-margin-preview")
    expect(card).to_have_css("opacity", "1")
    message = card.locator(".lf-msg-body").first.bounding_box()
    reply = card.locator(".lf-compose-field").bounding_box()
    padding = card.evaluate(
        "card => parseFloat(getComputedStyle(card).getPropertyValue('--lf-thread-pad'))"
    )
    assert message["x"] + message["width"] + padding == pytest.approx(
        reply["x"] + reply["width"], abs=1
    ), (message, reply, padding)


def test_a_reaction_on_a_visual_part_names_that_part(browser, serve):
    """A declared visual part is the same anchor for a reaction and a comment. The
    send announcement names the part's declared label, and replay seats its thread's
    marker beside the diagram that owns its stable id without drawing on either."""
    page = open_page(browser, serve(PART_DIAGRAM_PAGE))
    diagram = page.locator("#flow")
    start = diagram.locator('g[data-id="S"]')
    start.click(modifiers=["Alt"])
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()

    page.keyboard.press("Tab")
    surface = page.locator(".lf-anchored-comment-box")
    expect(surface).to_be_visible()
    reaction = surface.locator('.lf-react[data-lf-emoji="🎯"]')
    reaction.focus()
    expect(reaction).to_be_focused()
    # A focused button keeps its native Space activation, which clicks on keyup.
    with sending(page, "the 🎯 reaction"):
        page.keyboard.press("Space")
    expect(page.locator(".lf-live")).to_contain_text("🎯 on Start request")

    sent = events_model.read_events(serve.page_dir)[-1]
    assert sent["emoji"] == "🎯" and sent["anchor"] == {
        "element": "flow",
        "part": "node:S",
    }
    shown = painted(page, ["flow"])
    assert shown["washed"] == "", shown
    # Keyboard return may project focus; the reaction itself adds no contour.
    rendered(page)
    assert page.locator('[data-lf-mark]:not([data-lf-mark~="focus"])').count() == 0


def test_a_whole_visual_reaction_does_not_stand_on_one_of_its_parts(browser, serve):
    """Whole and part anchors differ in both directions: a reaction on the diagram
    must not read pressed when the anchored comment box moves to one declared node."""
    url = serve(PART_DIAGRAM_PAGE)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "emoji": "🎯",
            "anchor": {"element": "flow"},
        },
    )
    page = open_page(browser, url)
    page.locator('#flow g[data-id="S"]').click(modifiers=["Alt"])
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()
    page.keyboard.press("Tab")
    expect(
        page.locator('.lf-anchored-comment-box .lf-react[data-lf-emoji="🎯"]')
    ).to_have_attribute("aria-pressed", "false")


def test_a_visual_target_places_the_box_from_the_target_and_keeps_it_through_reflow(
    browser, serve
):
    """The target, not the point inside it, places the anchored comment box. A layout change
    resolves that same target again, and the quiet outline stays on it until an
    outside press dismisses both."""
    page = open_page(
        browser, serve(PART_DIAGRAM_PAGE.replace("graph LR", "graph TD", 1))
    )
    start = page.locator('#flow g[data-id="S"]')
    bar = page.locator(".lf-anchored-comment-box")

    box = start.bounding_box()
    start.click(position={"x": 4, "y": box["height"] / 2}, modifiers=["Alt"])
    expect(bar).to_be_visible()
    expect(start.locator('[data-lf-mark~="pending"]')).to_have_count(1)
    first = bar.bounding_box()

    start.click(
        position={"x": box["width"] - 4, "y": box["height"] / 2},
        modifiers=["Alt"],
    )
    second = bar.bounding_box()
    assert abs(second["x"] - first["x"]) <= 1, (first, second)
    assert abs(second["y"] - first["y"]) <= 1, (first, second)

    resized(page, 860, 720)
    after_resize = bar.bounding_box()
    box = start.bounding_box()
    start.click(
        position={"x": box["width"] / 2, "y": box["height"] - 4},
        modifiers=["Alt"],
    )
    after_reactivation = bar.bounding_box()
    assert abs(after_resize["x"] - after_reactivation["x"]) <= 1, (
        after_resize,
        after_reactivation,
    )
    assert abs(after_resize["y"] - after_reactivation["y"]) <= 1, (
        after_resize,
        after_reactivation,
    )

    result = page.locator('#flow g[data-id="U"]')
    result.click(modifiers=["Alt"])
    expect(result.locator('[data-lf-mark~="pending"]')).to_have_count(1)
    expect(start.locator('[data-lf-mark~="pending"]')).to_have_count(0)
    moved = bar.bounding_box()
    assert (
        abs(moved["x"] - after_reactivation["x"]) > 1
        or abs(moved["y"] - after_reactivation["y"]) > 1
    ), (after_reactivation, moved)

    start.click(modifiers=["Alt"])
    expect(start.locator('[data-lf-mark~="pending"]')).to_have_count(1)
    expect(page.locator("#flow")).not_to_have_attribute(
        "data-lf-mark", re.compile(r"\bpending\b")
    )

    page.locator("h1").click()
    expect(bar).to_be_hidden()
    expect(start.locator('[data-lf-mark~="pending"]')).to_have_count(0)


def test_a_declared_visual_and_its_figure_keep_their_own_targets(browser, serve):
    """A provider owns hits inside it without swallowing its authored figure wrapper.

    The frame, caption, whole drawing, and declared parts remain separate targets for
    explicit pointer and keyboard aim. The figure frames the drawing rather than being a
    picture itself, so the response proxies are the drawing's and its parts'.
    """
    wrapped = PART_DIAGRAM_PAGE.replace(
        '<lf-diagram id="flow"', '<figure id="frame"><lf-diagram id="flow"', 1
    ).replace(
        "</lf-diagram>",
        '</lf-diagram><figcaption id="caption">Request path caption</figcaption></figure>',
        1,
    )
    page = open_page(browser, serve(wrapped))
    start = page.locator('#flow g[data-id="S"]')

    page.locator("#caption").click(modifiers=["Alt"])
    expect(page.locator("#caption")).to_have_attribute(
        "data-lf-mark", re.compile(r"\bpending\b")
    )
    expect(page.locator("#flow")).not_to_have_attribute(
        "data-lf-mark", re.compile(r"\bpending\b")
    )
    expect(page.locator("#frame")).not_to_have_attribute(
        "data-lf-mark", re.compile(r"\bpending\b")
    )
    anchors = page.locator(".lf-visual-action").evaluate_all(
        "controls => controls.map(control => control.lfAnchor)"
    )
    assert sorted(anchors, key=json.dumps) == sorted(
        [
            {"element": "flow"},
            {"element": "flow", "part": "node:S"},
            {"element": "flow", "part": "node:H"},
            {"element": "flow", "part": "node:U"},
        ],
        key=json.dumps,
    )
    page.keyboard.press("Escape")
    page.keyboard.type(hint_code(page, "#caption", 7))
    expect(page.locator("#caption")).to_have_attribute(
        "data-lf-mark", re.compile(r"\bpending\b")
    )
    page.keyboard.press("Escape")
    expect(page.locator("#caption")).not_to_have_attribute(
        "data-lf-mark", re.compile(r"\bpending\b")
    )

    start.click(modifiers=["Alt"])
    expect(start.locator('[data-lf-mark~="pending"]')).to_have_count(1)
    expect(page.locator(".lf-anchored-comment-box")).to_have_attribute(
        "aria-label", re.compile("Start request")
    )
    expect(page.get_by_role("button", name="Respond to Start request")).to_have_count(1)


def test_plain_clicks_stay_native_and_explicit_gestures_comment_on_visuals(
    browser, serve
):
    """Unadorned content does not become a control because it renders as a picture.

    A generic picture and a declared visual part keep the same explicit Comment routes
    as prose, while a linked picture keeps the authored action its visible control owns.
    """
    page_markup = leaf_page(
        "visual target gestures",
        """
<h1 id="top">Visual target gestures</h1>
<p id="prose">Plain prose remains ordinary page content.</p>
<figure id="figure"><svg viewBox="0 0 80 40" width="160" height="80"
  role="img" aria-label="Plain picture"><rect x="2" y="2" width="76" height="36" /></svg>
  <figcaption>Plain picture</figcaption></figure>
<lf-diagram id="flow"><pre>
graph LR
  S[Start request] --&gt; H[Handle request]
</pre></lf-diagram>
<a id="visit" href="#destination"><svg id="linked-picture" viewBox="0 0 20 20"
  width="40" height="40"><circle cx="10" cy="10" r="8" /></svg></a>
<p id="destination">Destination</p>
""",
    )
    page = open_page(browser, serve(page_markup))
    field = page.locator(".lf-response-control")
    start = page.locator('#flow g[data-id="S"]')

    for selector in ("#prose", "#figure svg", '#flow g[data-id="S"]'):
        page.locator(selector).click()
        expect(field).to_be_hidden()
    page.locator("#linked-picture").click()
    expect(page).to_have_url(re.compile(r"#destination$"))
    expect(field).to_be_hidden()

    page.locator("#figure svg").click(modifiers=["Alt"])
    expect(field).to_be_focused()
    expect(field).to_have_attribute("aria-label", re.compile(r"figure"))
    write(field, "Words about the figure.")
    page.evaluate("document.activeElement.blur()")

    control = page.get_by_role("button", name="Respond to Start request")
    control.focus()
    page.keyboard.press("Enter")
    expect(field).to_be_focused()
    expect(field).to_have_attribute("aria-label", re.compile(r"Start request"))
    # The part's own draft opens; the figure's words stay with the figure.
    expect(field).to_have_js_property("value", "")
    expect(start.locator('[data-lf-mark~="pending"]')).to_have_count(1)
    expect(page.locator("#flow")).not_to_have_attribute(
        "data-lf-mark", re.compile(r"\bpending\b")
    )
    page.keyboard.press("Escape")
    expect(start).to_be_focused()


def test_a_visual_fallback_yields_to_stable_targets_inside_the_picture(browser, serve):
    """A generic picture supplies its box only when nothing more precise names the hit.

    Authored items remain independently aimable, and a projected datum keeps the
    coordinate that follows its record across data replacements.
    """
    page_markup = leaf_page(
        "nested visual targets",
        """
<h1 id="top">Nested visual targets</h1>
<figure id="figure"><svg viewBox="0 0 80 40" width="160" height="80"
  role="img" aria-label="Plain picture"><rect x="2" y="2" width="76" height="36" /></svg>
  <figcaption id="caption">Plain picture</figcaption></figure>
<section id="outer"><p>Context above an unadorned picture.</p><figure><svg
  viewBox="0 0 80 40" width="160" height="80" role="img" aria-label="Nested picture">
  <rect x="2" y="2" width="76" height="36" /></svg></figure></section>
<lf-projecting id="source"><figure id="projected-source"><pre>Current instructions.</pre></figure></lf-projecting>
""",
    )
    # `<lf-projecting>`'s tag declares bound data, so the datum the test marks in it is
    # its own.
    page = open_page(
        browser,
        serve(
            page_markup,
            layer_registry={
                "lf-projecting": {
                    "description": "An element whose tag declares bound data.",
                    "attributes": {"properties": {"source": {"type": "string"}}},
                    "inputs": {
                        "text": {"contract": "text-document", "source": "source"}
                    },
                    "example": '<lf-projecting id="example"></lf-projecting>',
                }
            },
        ),
    )
    field = page.locator(".lf-response-control")
    page.locator("#projected-source").evaluate(
        """figure => Object.assign(figure.dataset, {
          lfProjection: '', lfDatum: 'document',
          lfDatumLabel: 'Captured document',
        })"""
    )

    nested_picture = page.locator('#outer svg[aria-label="Nested picture"]')
    nested_picture.hover()
    page.keyboard.down("Alt")
    expect(
        page.locator("[data-lf-aimed]"),
        "the aim promised the picture box while its anchor resolved to the section",
    ).to_have_id("outer")
    page.keyboard.up("Alt")
    nested_picture.click(modifiers=["Alt"])
    expect(page.locator("#outer")).to_have_attribute(
        "data-lf-mark", re.compile(r"\bpending\b")
    )
    expect(nested_picture.locator("xpath=..")).not_to_have_attribute(
        "data-lf-mark", re.compile(r"\bpending\b")
    )
    page.keyboard.press("Escape")

    page.locator("#caption").click(modifiers=["Alt"])
    expect(page.locator("#caption")).to_have_attribute(
        "data-lf-mark", re.compile(r"\bpending\b")
    )
    expect(page.locator("#figure")).not_to_have_attribute(
        "data-lf-mark", re.compile(r"\bpending\b")
    )
    page.keyboard.press("Escape")

    page.locator('[data-lf-datum="document"] pre').click(modifiers=["Alt"])
    expect(field).to_be_focused()
    with sending(page, "the comment on the projected document"):
        write(field, "Keep the captured source coordinate.")
        page.keyboard.press("ControlOrMeta+Enter")
    assert events_model.read_events(serve.page_dir)[-1]["anchor"] == {
        "element": "source",
        "datum": "document",
    }


def test_a_picture_in_a_control_stays_the_controls_and_any_other_takes_a_comment(
    browser, serve, subtests
):
    """A linked picture, a button icon and a picture in an ARIA widget retain their own
    activation: the shared interaction boundary adds no nested proxy, no second
    activation target, and a press does not raise the anchored comment box. Only an actual
    link owns picture activation, so an anchor without a destination is content, and its
    picture takes a proxy and a comment."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Pictures and controls",
                """
<h1 id="top">Pictures and controls</h1>
<a id="visit" href="#after"><svg id="linked" viewBox="0 0 20 20" width="40" height="40"><circle cx="10" cy="10" r="8" /></svg></a>
<button id="native-button" type="button"><svg id="button-picture" viewBox="0 0 20 20" width="20" height="20"><circle cx="10" cy="10" r="8" /></svg>Run</button>
<div id="gain" role="slider" tabindex="0" aria-label="Gain" aria-valuemin="0" aria-valuemax="10" aria-valuenow="5">
  <svg id="gain-picture" viewBox="0 0 100 20" width="200" height="40"><rect x="0" y="8" width="100" height="4" /></svg>
</div>
<a id="historical"><svg id="unlinked" viewBox="0 0 20 20" width="40" height="40" role="img" aria-label="Historical illustration"><circle cx="10" cy="10" r="8" /></svg></a>
<p id="after">Destination</p>
""",
            )
        ),
    )
    proxies = page.locator(".lf-visual-action")
    expect(proxies).to_have_count(1)
    assert proxies.evaluate("node => node.lfAnchor") == {"element": "unlinked"}
    # Each press moves focus to an element beside which the empty box may rest where
    # the margin has room, as it does beside the slider at this width; a raised bar is
    # one that is not resting.
    raised = page.locator(".lf-anchored-comment-box:not([data-lf-rest])")
    field = page.locator(".lf-response-control")

    with subtests.test(picture="linked"):
        page.locator("#linked").click()
        expect(page).to_have_url(re.compile(r"#after$"))
        # The link hands focus to its destination paragraph; the press opens no bar.
        expect(raised).to_be_hidden()

    with subtests.test(picture="button icon"):
        page.locator("#button-picture").click()
        expect(raised).to_be_hidden()

    with subtests.test(picture="in an ARIA widget"):
        page.locator("#gain-picture").click()
        expect(raised).to_be_hidden()

    with subtests.test(picture="in an anchor without a destination"):
        page.locator("#unlinked").click()
        expect(page).to_have_url(re.compile(r"#after$"))
        expect(field).to_be_hidden()
        page.locator("#unlinked").click(modifiers=["Alt"])
        expect(field).to_be_focused()
        with sending(page, "the comment on a historical illustration"):
            write(field, "Keep this historical illustration.")
            page.keyboard.press("ControlOrMeta+Enter")
        assert events_model.read_events(serve.page_dir)[-1]["anchor"] == {
            "element": "unlinked"
        }


def test_a_focus_stop_leaves_the_pictures_it_holds_commentable(browser, serve):
    """A region that holds content is not a press. A tab panel's pictures and a diagram
    inside an application stage that takes keys each keep their keyboard comment
    routes."""
    page_markup = leaf_page(
        "focusable holders",
        """
<h1 id="top">Focusable holders</h1>
<lf-tabs id="tabs"><lf-tab id="first" label="First">
<figure id="tabbed"><svg viewBox="0 0 20 20" width="40" height="40"><circle cx="10" cy="10" r="8" /></svg></figure>
</lf-tab><lf-tab id="second" label="Second"><p>More.</p></lf-tab></lf-tabs>
<div id="stage" role="application" tabindex="0" aria-label="Stage">
<lf-diagram id="flow"><pre>
graph LR
  S[Start request] --> H[Handle request]
</pre></lf-diagram>
</div>
""",
    )
    page = open_page(browser, serve(page_markup))

    # The figure has no name of its own, so the tab holding it names it.
    for name in ("figure · First", "Start request", "Handle request"):
        expect(page.get_by_role("button", name=f"Respond to {name}")).to_have_count(1)


def test_a_declared_visual_part_can_raise_the_same_box_from_the_keyboard(
    browser, serve
):
    """A declared visual part is a keyboard target as well as a pointer target.
    Enter uses the click path and wins over an older text selection, just as a fresh
    pointer activation does."""
    page = open_page(browser, serve(PART_DIAGRAM_PAGE))
    title = page.locator("h1")
    box = title.bounding_box()
    select(
        page,
        (box["x"] + 2, box["y"] + box["height"] / 2),
        (box["x"] + box["width"] - 2, box["y"] + box["height"] / 2),
    )
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()

    start = page.locator('#flow g[data-id="S"]')
    expect(start).not_to_have_attribute("role", "button")
    expect(start).not_to_have_attribute("tabindex", re.compile(".+"))
    expect(page.get_by_role("button", name="Respond to Handle request")).to_have_count(
        1
    )

    whole_control = page.locator(".lf-visual-action").first
    page.locator("#flow").evaluate("flow => { flow.style.marginTop = '1100px'; }")
    whole_control.focus()
    expect(page.locator("#flow")).to_be_in_viewport()
    page.keyboard.press("Enter")
    expect(page.locator("#flow")).to_have_attribute(
        "data-lf-mark", re.compile(r"\bpending\b")
    )
    assert page.evaluate("() => getSelection().toString().trim()") == ""
    whole_bar = page.locator(".lf-anchored-comment-box").bounding_box()
    row = page.locator(".lf-fp-row").bounding_box()
    assert (
        whole_bar["x"] + whole_bar["width"] <= row["x"]
        or row["x"] + row["width"] <= whole_bar["x"]
        or whole_bar["y"] + whole_bar["height"] <= row["y"] - 6
    ), (whole_bar, row)

    control = page.locator(".lf-visual-action").filter(
        has_text=re.compile(r"^Respond to Start request$")
    )
    control.focus()
    page.keyboard.press("Enter")
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()
    expect(start.locator('[data-lf-mark~="pending"]')).to_have_count(1)
    assert page.evaluate("() => getSelection().toString().trim()") == ""
    expect(page.locator(".lf-response-control")).to_be_focused()

    # Escape hands the user back to the part itself, not the proxy they pressed, which
    # shows nothing of its own.
    page.keyboard.press("Escape")
    expect(page.locator(".lf-anchored-comment-box")).to_be_hidden()
    expect(start.locator('[data-lf-mark~="pending"]')).to_have_count(0)
    expect(start).to_be_focused()


def test_one_semantic_visual_target_takes_one_proxy_and_hands_back_its_subject(
    browser, serve, subtests
):
    """Sibling anonymous pictures under one authored item are one durable target, with
    one keyboard proxy, and proxy and pointer entry share that item as their Escape
    parent. Opening the bar's other responses re-places it on the anchor already in
    place. That is the same gesture continuing, not a fresh one that would stand the
    user nowhere, so the way out still ends on the bar's subject, as it does for a user
    who goes straight back out."""
    page_markup = leaf_page(
        "picture gallery",
        """
<h1 id="top">Picture gallery</h1>
<section id="gallery">
  <h2>Gallery</h2>
  <svg viewBox="0 0 20 20" width="40" height="40"><circle cx="10" cy="10" r="8" /></svg>
  <svg viewBox="0 0 20 20" width="40" height="40"><rect x="2" y="2" width="16" height="16" /></svg>
</section>
""",
    )
    page = open_page(browser, serve(page_markup))
    controls = page.locator(".lf-visual-action")
    bar = page.locator(".lf-anchored-comment-box")
    gallery = page.locator("#gallery")
    expect(controls).to_have_count(1)

    # Each entry starts away from the subject its Escape must hand back: the first from
    # the page, the others from the proxy they press.
    with subtests.test(entry="aim"):
        page.locator("#gallery svg").first.click(modifiers=["Alt"])
        expect(bar).to_be_visible()
        page.keyboard.press("Escape")
        expect(gallery).to_be_focused()

    with subtests.test(entry="keyboard"):
        controls.first.focus()
        page.keyboard.press("Enter")
        expect(bar).to_be_visible()
        page.keyboard.press("Escape")
        expect(gallery).to_be_focused()

    with subtests.test(entry="keyboard, through the other responses"):
        controls.first.focus()
        page.keyboard.press("Enter")
        expect(bar).to_be_visible()
        page.keyboard.press("Tab")
        expect(page.locator(".lf-response-options :focus")).to_have_count(1)
        page.keyboard.press("Escape")
        expect(page.locator(".lf-response-options")).to_be_hidden()
        expect(bar.locator(".lf-response-control")).to_be_focused()
        page.keyboard.press("Escape")
        # The empty box may rest beside the gallery where the margin has room; no
        # field stays open.
        expect(
            page.locator(".lf-anchored-comment-box:not([data-lf-rest])")
        ).to_be_hidden()
        expect(gallery).to_be_focused()


def test_a_drawing_names_its_proxies_and_keeps_its_place_among_the_page(browser, serve):
    """A drawing's response proxies stand on the chrome's details shelf, which the
    drawing names as its details, so a screen reader reaches them from it. Nothing
    stands beside the drawing: the page's `svg + p` rule still finds its paragraph and
    moves nothing. The proxies are no Tab stops, since from the chrome they would come
    after the whole page; Select mode reaches the drawing from the keyboard."""
    page_markup = leaf_page(
        "picture gallery",
        """
<style>svg + p { margin-top: 40px; }</style>
<h1 id="top">Picture gallery</h1>
<section id="gallery">
  <h2>Gallery</h2>
  <svg id="pic" viewBox="0 0 20 20" width="40" height="40"><circle cx="10" cy="10" r="8" /></svg>
  <p id="caption">The drawing's caption.</p>
</section>
""",
    )
    page = open_page(browser, serve(page_markup))
    control = page.locator(".lf-visual-action")
    expect(control).to_have_count(1)
    expect(page.locator("#pic + p")).to_have_count(1)
    assert (
        page.locator("#caption").evaluate("p => getComputedStyle(p).marginTop")
        == "40px"
    )
    # An unnamed drawing takes the name of the section holding it (addressableLabel).
    assert accessible_details(page, "#pic") == ["Responses to figure · Gallery"]
    assert control.evaluate(
        "button => button.closest('.lf-chrome') !== null && button.tabIndex === -1"
    )


def test_a_visual_proxy_resolves_a_rebuilt_part_and_reveals_it_on_focus(browser, serve):
    """A retained proxy resolves its stable anchor when focused. It does not keep a
    renderer node that has been replaced, it opens the container before scrolling, and
    the part it stands for wears its focus ring."""
    folded = PART_DIAGRAM_PAGE.replace(
        '<lf-diagram id="flow"',
        '<details id="folded" open><summary>Flow</summary>'
        '<div style="height: 200vh"></div><lf-diagram id="flow"',
        1,
    ).replace("</lf-diagram>", "</lf-diagram></details>", 1)
    page = open_page(browser, serve(folded))
    control = page.locator(".lf-visual-action").filter(
        has_text=re.compile(r"^Respond to Start request$")
    )
    expect(control).to_have_count(1)
    page.locator("#flow").evaluate(
        """flow => {
          window.oldPart = flow.querySelector('g[data-id="S"]');
          flow.style.width = '200px';
        }"""
    )
    part = page.locator('#flow g[data-id="S"]')
    page.wait_for_function(
        """() => document.querySelector('#flow g[data-id="S"]') !== window.oldPart"""
    )
    expect(part).not_to_be_in_viewport()
    page.locator("#folded").evaluate("fold => { fold.open = false; }")

    page.keyboard.press("Tab")
    control.evaluate("control => control.focus({ preventScroll: true })")
    expect(control).to_be_focused()
    expect(page.locator("#folded")).to_have_attribute("open", "")
    expect(part).to_be_in_viewport()
    # It shows nothing of its own: the part wears the focus ring, whole, along the edge
    # of what it draws.
    assert control.evaluate("control => getComputedStyle(control).opacity") == "0"
    expect(page.locator("[data-lf-proxied]")).to_have_count(1)
    ring = part.locator("[data-lf-proxied]")
    expect(ring).to_have_count(1)
    assert_drawn_in(ring, token_colour(page, "--lf-ok"), 2)


def test_a_focused_proxy_s_ring_follows_its_part_as_the_drawing_redraws(browser, serve):
    """A drawing that redraws while the user stands on one of its parts' proxies draws
    the part anew; the ring goes with the user to the part as drawn now, rather than
    staying on the one the drawing replaced."""
    page = open_page(browser, serve(PART_DIAGRAM_PAGE))
    control = page.locator(".lf-visual-action").filter(
        has_text=re.compile(r"^Respond to Start request$")
    )
    control.evaluate("control => control.focus({ preventScroll: true })")
    part = page.locator('#flow g[data-id="S"]')
    expect(part.locator("[data-lf-proxied]")).to_have_count(1)
    page.locator("#flow").evaluate(
        """flow => {
          window.oldPart = flow.querySelector('g[data-id="S"]');
          flow.style.width = '200px';
        }"""
    )
    page.wait_for_function(
        """() => document.querySelector('#flow g[data-id="S"]') !== window.oldPart"""
    )
    expect(control).to_be_focused()
    expect(part.locator("[data-lf-proxied]")).to_have_count(1)
    expect(page.locator("[data-lf-proxied]")).to_have_count(1)


def test_a_visual_proxy_keeps_user_current_location_across_provider_updates(
    browser, serve
):
    """A keyed proxy retains focus while its label and order change. It takes no
    pointer (control-faces.js, `proxy`), so the press that follows is its keys'."""
    page = open_page(
        browser,
        serve(
            GENERIC_VISUAL_PAGE.replace('id="visual"', 'id="flow"'),
            layer_registry=GENERIC_VISUAL_LAYER,
            layer_widgets=GENERIC_VISUAL_WIDGETS,
        ),
    )
    control = page.locator(".lf-visual-action").filter(
        has_text=re.compile(r"^Respond to Outer store$")
    )
    control.focus()
    control.evaluate("control => { window.lfRetainedVisualControl = control; }")
    page.evaluate(
        """async () => {
          const visual = document.querySelector('#flow');
          visual.parts.find(part => part.id === 'outer').label = 'Outer revised';
          visual.dispatchEvent(new CustomEvent('lf-layout', { bubbles: true, composed: true }));
        }"""
    )

    page.wait_for_function(
        "() => window.lfRetainedVisualControl.textContent.endsWith('Outer revised')"
    )
    assert page.evaluate(
        """() => window.lfRetainedVisualControl.isConnected &&
          document.activeElement === window.lfRetainedVisualControl"""
    )
    page.keyboard.press("Enter")
    expect(page.locator(".lf-response-control")).to_be_focused()
    page.keyboard.press("Escape")
    expect(page.locator("#flow #outer")).to_be_focused()
    page.evaluate("() => window.lfRetainedVisualControl.focus()")

    page.evaluate(
        """async () => {
          const visual = document.querySelector('#flow');
          visual.parts.reverse();
          visual.dispatchEvent(new CustomEvent('lf-layout', { bubbles: true, composed: true }));
        }"""
    )
    page.wait_for_function(
        """() => JSON.stringify(
          [...document.querySelectorAll('.lf-visual-action')]
            .filter(node => node.lfAnchor.element === 'flow')
            .map(node => node.lfAnchor.part ?? null)
        ) === JSON.stringify([null, 'html', 'inner', 'outer'])"""
    )
    order = page.evaluate(
        """() => [...document.querySelectorAll('.lf-visual-action')]
                .filter(node => node.lfAnchor.element === 'flow')
                .map(node => node.lfAnchor.part ?? null)"""
    )
    assert order == [None, "html", "inner", "outer"]
    assert page.evaluate(
        """() => window.lfRetainedVisualControl.isConnected &&
          document.activeElement === window.lfRetainedVisualControl &&
          [...document.querySelectorAll('.lf-visual-action')]
            .filter(node => node.lfAnchor.element === 'flow').at(-1) ===
              window.lfRetainedVisualControl"""
    )


def test_a_commented_picture_a_script_replaces_keeps_its_note_and_responses(
    browser, serve
):
    """A script that draws a commented picture anew, saying nothing of it, leaves the
    new picture naming both its comment note and its responses, as the old one did."""
    url = serve(
        leaf_page(
            "replaced picture",
            '<h1 id="rp-h">Pictures</h1>'
            '<svg id="pic" viewBox="0 0 20 20" role="img" aria-label="Square">'
            '<rect width="20" height="20"/></svg>',
        )
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "id": "c-pic",
            "author": "user",
            "revision": 1,
            "text": "Why square?",
            "anchor": {"element": "pic"},
        },
    )
    page = open_page(browser, url)
    named = """() => (document.querySelector('#pic').ariaDetailsElements ?? [])
      .map(node => node.className).sort()"""
    page.wait_for_function(f"({named})().length === 2")
    before = page.evaluate(named)
    page.evaluate(
        """() => {
          const old = document.querySelector('#pic');
          window.__lfOldPicture = old;
          const drawn = old.cloneNode(true);
          drawn.querySelector('rect').setAttribute('width', '18');
          old.replaceWith(drawn);
        }"""
    )
    page.wait_for_function(
        f"""() => document.querySelector('#pic') !== window.__lfOldPicture
          && ({named})().length === 2"""
    )
    assert page.evaluate(named) == before
    expect(
        page.locator(".lf-visual-action").filter(has_text=re.compile("^Respond to"))
    ).to_have_count(1)


def test_pictures_sharing_a_section_give_it_one_response_at_the_first(browser, serve):
    """Two drawings without ids of their own are both addressed by their section, so
    the section takes one "Respond to…", which the first drawing's disclosure names;
    the second disclosure stands no group of its own."""
    picture = (
        '<details open><summary>{name}</summary><svg viewBox="0 0 20 20" '
        'width="40" height="40"><circle cx="10" cy="10" r="{r}"/></svg></details>'
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "shared section",
                '<h1 id="top">Shared section</h1><section id="figs"><h2 id="figs-h">'
                "Figures</h2>"
                + picture.format(name="First", r=8)
                + picture.format(name="Second", r=6)
                + "</section>",
            )
        ),
    )
    expect(page.locator(".lf-visual-action")).to_have_count(1)
    expect(page.locator(".lf-visual-actions")).to_have_count(1)
    assert page.evaluate(
        """() => [...document.querySelectorAll('#figs details')].map(
          d => (d.ariaDetailsElements ?? []).filter(
            n => n.matches('.lf-visual-actions')).length)"""
    ) == [1, 0]


def test_a_picture_a_control_comes_to_hold_loses_its_proxy_and_regains_it(
    browser, serve
):
    """An element round a picture that becomes a control takes the picture as its own
    rendering, so its proxy goes; once the element is a control no longer, the proxy
    comes back. The widget says it moved, as one does after changing what it holds."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "control round a picture",
                '<h1 id="top">Control round a picture</h1><div id="wrap">'
                '<svg id="pic" viewBox="0 0 20 20" width="40" height="40" role="img" '
                'aria-label="Dot"><circle cx="10" cy="10" r="8"/></svg></div>',
            )
        ),
    )
    proxies = page.locator(".lf-visual-action")
    expect(proxies).to_have_count(1)
    moved = """role => {
      const wrap = document.querySelector('#wrap');
      if (role) wrap.setAttribute('role', role); else wrap.removeAttribute('role');
      wrap.dispatchEvent(new CustomEvent('lf-layout', { bubbles: true, composed: true }));
    }"""
    page.evaluate(moved, "button")
    expect(proxies).to_have_count(0)
    page.evaluate(moved, None)
    expect(proxies).to_have_count(1)


def test_visual_proxies_keep_focus_when_one_shadow_host_is_repainted(browser, serve):
    """Several visuals staged in one declared shadow root share a stable proxy holder.
    Repainting anchors must not detach and blur the control the user is located on."""
    page_markup = leaf_page(
        "shadow pictures",
        """
<h1 id="top">Shadow pictures</h1>
<lf-staged id="patch"><p>The pictures follow.</p></lf-staged>
""",
    )
    page = open_page(
        browser,
        serve(
            page_markup,
            layer_registry={
                "lf-staged": {
                    "description": "A widget that stages its children as it connects.",
                    "attributes": {"required": ["id"]},
                    "content": "markup",
                    "shadow": True,
                    "example": '<lf-staged id="example"><p>Words.</p></lf-staged>',
                }
            },
            layer_widgets={
                "lf-staged.js": """
import { Component, Effect, Html, Mount, Schema } from '/vendor/effect-ui.js';
import { defineWidget, drawAuthored, widgetProps, drawRoot } from '/runtime/effect-widget.js';
import { shadowStage } from '/runtime/widget-api.js';

const Stage = Mount.make(
  'test/ReactionStaged',
  { args: {} },
  (node) =>
    Effect.sync(() => {
      const host = node.closest('lf-staged');
      if (!host) return Component.noop;
      const authored = node.querySelector('[data-lf-authored]') ?? node;
      shadowStage(host, [...authored.childNodes]);
      return Component.noop;
    }),
);

const Staged = Html.component({
  name: 'ReactionStaged',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) => root.children(h.div
      .style({ display: 'contents' })
      .onMount(Stage({}))
      .children(drawAuthored(h, h.props.children ?? [])))),
});

export default defineWidget('lf-staged', Staged);
"""
            },
        ),
    )
    page.evaluate(
        """async () => {
          const root = document.querySelector('#patch').shadowRoot;
          for (const id of ['shadow-first', 'shadow-second']) {
            const picture = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            picture.id = id;
            picture.setAttribute('viewBox', '0 0 20 20');
            root.append(picture);
          }
          document.querySelector('#patch').dispatchEvent(new CustomEvent('lf-layout', { bubbles: true, composed: true }));
        }"""
    )
    controls = page.locator(".lf-visual-action")
    expect(controls).to_have_count(2)
    expect(page.locator(".lf-visual-actions")).to_have_count(1)
    second = controls.nth(1)
    second.focus()
    expect(second).to_be_focused()

    page.evaluate(
        """async () => {
          document.querySelector('#patch').dispatchEvent(new CustomEvent('lf-layout', { bubbles: true, composed: true }));
        }"""
    )
    expect(second).to_be_focused()


def test_a_visual_action_follows_its_own_scroller_even_when_the_target_is_gone(
    browser, serve
):
    """An editing field keeps the native attachment through its visual's scroller,
    including beyond the visible part of the diagram, and returns with its target. It
    follows its part when the part moves, and keeps its draft when a new width draws
    the diagram anew."""
    page = open_page(browser, serve(PART_DIAGRAM_PAGE))
    diagram = page.locator("#flow")
    scroller = diagram.locator(".lf-diagram-drawing")
    start = diagram.locator('g[data-id="S"]')
    bar = page.locator(".lf-anchored-comment-box")
    # Narrower than any layout of the flow, so the drawing laid out for it still
    # scrolls in its box. That drawing wraps the boxes' labels, and their controls keep
    # the words' spaces.
    page.evaluate("() => { window.lfDrawn = document.querySelector('#flow svg'); }")
    diagram.evaluate("element => { element.style.width = '100px'; }")
    page.wait_for_function(
        "() => document.querySelector('#flow svg') !== window.lfDrawn"
    )
    expect(start.locator("tspan")).to_have_count(2)

    control = page.get_by_role("button", name="Respond to Start request")
    control.focus()
    page.keyboard.press("Enter")
    expect(page.locator(".lf-response-control")).to_be_focused()
    rendered(page)
    before_target = start.bounding_box()
    before_bar = bar.bounding_box()
    moved = scroller.evaluate(
        """element => {
          element.scrollLeft = Math.min(24, element.scrollWidth - element.clientWidth);
          return element.scrollLeft;
        }"""
    )
    assert moved > 0
    page.wait_for_function(
        """([was, beforeTarget]) => {
          const now = document.querySelector('.lf-anchored-comment-box').getBoundingClientRect();
          const box = document.querySelector('#flow g[data-id="S"]')
            .getBoundingClientRect();
          return Math.abs(now.left - was) > 1 && box.left < beforeTarget;
        }""",
        arg=[before_bar["x"], before_target["x"]],
    )
    after_target = start.bounding_box()
    after_bar = bar.bounding_box()
    assert (
        abs(
            (after_bar["x"] - before_bar["x"])
            - (after_target["x"] - before_target["x"])
        )
        <= 2
    ), (before_target, before_bar, after_target, after_bar)

    scroller.evaluate("element => { element.scrollLeft = element.scrollWidth; }")
    expect(bar).to_have_attribute("data-lf-plane", "page")
    scroll_settled(page, "#flow .lf-diagram-drawing")
    away_target, away_bar = start.bounding_box(), bar.bounding_box()
    assert (
        abs((away_bar["x"] - before_bar["x"]) - (away_target["x"] - before_target["x"]))
        <= 2
    ), (before_target, before_bar, away_target, away_bar)
    expect(page.locator(".lf-response-control")).to_be_focused()
    scroller.evaluate("element => { element.scrollLeft = 0; }")
    expect(bar).to_be_visible()
    expect(bar).to_have_attribute("data-lf-plane", "page")
    expect(page.locator(".lf-response-control")).to_be_focused()

    # The registered provider declares geometry changes inside the same SVG host.
    # That publication invalidates the native attachment without a scroll callback.
    before_part, before_field = start.bounding_box(), bar.bounding_box()
    page.evaluate("""async () => {
      const diagram = document.querySelector('#flow');
      const part = diagram.lfParts.read().find(part => part.id === 'node:S').element;
      part.setAttribute('transform', (part.getAttribute('transform') ?? '') + ' translate(0 60)');
      diagram.dispatchEvent(new CustomEvent('lf-layout', { bubbles: true, composed: true }));
    }""")
    rendered(page)
    after_part, after_field = start.bounding_box(), bar.bounding_box()
    assert (
        abs(
            (after_field["y"] - before_field["y"])
            - (after_part["y"] - before_part["y"])
        )
        <= 2
    ), (before_part, before_field, after_part, after_field)

    # Given the column's room, the diagram draws the flow anew, left to right, which
    # replaces the part the field is about; the field keeps its draft and the user's
    # place in it (floating-response.js says where it stands).
    page.keyboard.type("Why here?")
    page.evaluate("() => { window.lfDrawn = document.querySelector('#flow svg'); }")
    diagram.evaluate("element => { element.style.removeProperty('width'); }")
    rendered(page)
    assert page.evaluate("() => document.querySelector('#flow svg') !== window.lfDrawn")
    expect(bar).to_be_visible()
    expect(page.locator(".lf-response-control")).to_be_focused()
    expect(page.locator(".lf-response-control")).to_have_js_property(
        "value", "Why here?"
    )


def test_dragging_a_diagram_label_keeps_the_passage_and_plain_click_dismisses_it(
    browser, serve
):
    """The compatibility click after a drag keeps the selected words as the target.

    A later plain click collapses that native selection without turning the diagram node
    into a Comment control.
    """
    page = open_page(browser, serve(PART_DIAGRAM_PAGE))
    start = page.locator('#flow g[data-id="S"]')
    label = start.get_by_text("Start request", exact=True)
    box = label.bounding_box()
    select(
        page,
        (box["x"] + 2, box["y"] + box["height"] / 2),
        (box["x"] + box["width"] - 2, box["y"] + box["height"] / 2),
        steps=12,
    )

    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()
    # The renderer may wrap the label across lines. The drag targets one visual line,
    # so the browser's native selection is the passage this gesture must keep.
    selected = " ".join(page.evaluate("() => getSelection().toString()").split())
    assert selected
    assert selected in pending_text(page)
    expect(start.locator('[data-lf-mark~="pending"]')).to_have_count(0)
    expect(page.locator(".lf-anchored-comment-box")).to_have_attribute(
        "aria-label", re.compile(re.escape(selected))
    )

    # Repeating the same drag still counts as a selection gesture even though the final
    # semantic passage equals the selection that existed before the press.
    select(
        page,
        (box["x"] + 2, box["y"] + box["height"] / 2),
        (box["x"] + box["width"] - 2, box["y"] + box["height"] / 2),
        steps=12,
    )
    # The repeated drag remains a native selection and restores its response surface.
    page.wait_for_function(
        "text => [...(CSS.highlights.get('lf-pending') ?? [])].some(r => r.toString().includes(text))",
        arg=selected,
    )
    assert selected in pending_text(page)
    expect(start.locator('[data-lf-mark~="pending"]')).to_have_count(0)

    # Plain click keeps its native meaning: it collapses the selection and the response
    # surface stands down instead of retargeting to the visual.
    start.click()
    assert page.evaluate("() => getSelection().toString()") == ""
    expect(page.locator(".lf-anchored-comment-box")).to_be_hidden()
    expect(start.locator('[data-lf-mark~="pending"]')).to_have_count(0)


def test_the_response_surface_preserves_a_backward_drag(browser, serve):
    """Painting the response surface must not reverse the browser selection.

    Its direction decides which end a subsequent Shift-click extends.
    """
    page = open_page(
        browser,
        serve(
            leaf_page(
                "backward passage",
                '<h1 id="top">Backward passage</h1>'
                '<p id="para">Sentence with plenty of words to select.</p>',
            )
        ),
    )
    box = page.locator("#para").evaluate(
        """element => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return range.getBoundingClientRect().toJSON();
        }"""
    )
    select(
        page,
        (box["right"] - 2, box["top"] + box["height"] / 2),
        (box["left"] + 2, box["top"] + box["height"] / 2),
        steps=12,
    )
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()
    assert page.evaluate(
        """() => {
          const selection = getSelection();
          const range = selection.getRangeAt(0);
          return selection.anchorNode === range.endContainer
            && selection.anchorOffset === range.endOffset;
        }"""
    ), "the response pass reversed a backward drag before its next extension"


@pytest.mark.parametrize("entry", ["keyboard", "aim"])
def test_a_reaction_returns_focus_to_the_visual_target(browser, serve, entry):
    """A completed action returns to its target, regardless of keyboard or pointer
    entry, instead of remaining in a hidden anchored comment box."""
    page = open_page(browser, serve(PART_DIAGRAM_PAGE))
    control = page.get_by_role("button", name="Respond to Start request")
    part = page.locator('#flow g[data-id="S"]')
    if entry == "keyboard":
        control.focus()
        page.keyboard.press("Enter")
    else:
        part.click(modifiers=["Alt"])
    expect(page.locator(".lf-response-control")).to_be_focused()
    page.keyboard.press("Tab")
    # The options take focus on the frame after they open.
    expect(page.locator(".lf-response-options :focus")).to_have_count(1)
    page.keyboard.press("1")
    round_trip(page)
    expect(page.locator(".lf-anchored-comment-box")).to_be_hidden()
    expect(part).to_be_focused()
    part.evaluate("node => { window.lfReturnedVisualTarget = node; }")
    page.evaluate(
        """() => new Promise(resolve => {
          document.dispatchEvent(new CustomEvent('lf-layout'));
          queueMicrotask(() => queueMicrotask(resolve));
        })"""
    )
    assert page.evaluate(
        """() => window.lfReturnedVisualTarget.isConnected &&
          window.lfReturnedVisualTarget.matches(':focus')"""
    )


def test_a_selection_change_offers_a_visual_target_without_replacing_an_open_anchored_comment_box(
    browser, serve
):
    """Selection changes can come from touch handles and browser commands without a
    mouseup or keyup in the page. They offer the new passage without silently moving
    an open anchored comment box; an explicit Comment press moves it to that passage.

    The user takes the page back while the anchored comment box's focus handoff is still in
    flight, which is the state the press leaves behind: opening Comment marks the
    handoff at once and lands the focus on a later frame. Holding the page's frames
    keeps that gap open for the whole of the selection rather than leaving its width to
    the machine — the handoff can land about as long after the press returns as the
    driver spends making the next call. The passage is offered whether or not the
    handoff has landed.
    """
    page = open_page(browser, serve(PART_DIAGRAM_PAGE))
    control = page.get_by_role("button", name="Respond to Start request")
    start = page.locator('#flow g[data-id="S"]')
    with held_frames(page):
        control.focus()
        page.keyboard.press("Enter")
        page.evaluate(
            """() => {
              document.activeElement.blur();
              const text = document.querySelector('h1').firstChild;
              const range = document.createRange();
              range.selectNodeContents(text);
              const selection = getSelection();
              selection.removeAllRanges();
              selection.addRange(range);
            }"""
        )
    bar = page.locator(".lf-anchored-comment-box")
    expect(selection_field(page)).to_be_visible()
    expect(bar).to_have_attribute("aria-label", re.compile("Start request"))
    expect(bar).to_be_visible()

    page.evaluate(
        "() => { document.activeElement.blur(); getSelection().removeAllRanges(); }"
    )
    expect(selection_field(page)).to_be_hidden()
    expect(bar).to_be_visible()

    page.locator("h1").select_text()
    selection_field(page).click()
    expect(bar).to_have_attribute("aria-label", re.compile("Request path"))
    expect(start.locator('[data-lf-mark~="pending"]')).to_have_count(0)


def test_a_thread_at_rest_shows_only_the_marks_that_stand_in_it(browser, serve):
    """A thread at rest gives reactions no row of their own: only marks already left
    stand below a reply. Hover or keyboard focus reveals an overlaid add control on that
    message, while e opens the latest agent reply. Taking back the last mark closes the
    list and returns focus to the overlaid control."""
    url = serve(PANEL_PAGE)
    root, first = _thread(serve.page_dir)
    append_carried_log_record(
        serve.page_dir,
        {"kind": "reply", "author": "user", "parent": first, "emoji": "🤔"},
    )
    append_carried_log_record(
        serve.page_dir,
        {"kind": "reply", "author": "user", "parent": root, "text": "Which device?"},
    )
    latest = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": root,
            "text": "The one we ship to schools.",
        },
    )["id"]
    quiet_root, quiet_first = _thread(serve.page_dir)
    quiet_latest = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": quiet_root,
            "text": "And nothing stands on the earlier answer here.",
        },
    )["id"]
    page = open_page(browser, url)

    def strip(mid):
        return page.locator(
            f'{PANEL_THREAD} .lf-msg[data-lf-message="{mid}"] .lf-react-strip'
        )

    def message(mid):
        return page.locator(f'{PANEL_THREAD} .lf-msg[data-lf-message="{mid}"]')

    # At rest: no empty reply spends height, including the latest reply in each thread.
    # Open each thread before measuring its message nodes, and leave the message the
    # view stands on, whose focus would offer its control.
    open_panel_thread(page, root)
    page.evaluate(RELEASE_FOCUS)
    page.mouse.move(4, 4)
    assert strip(latest).evaluate("s => s.getBoundingClientRect().height") == 0
    assert (
        message(latest)
        .locator(".lf-react-trigger")
        .evaluate("b => getComputedStyle(b).opacity")
        == "0"
    )
    expect(strip(latest).locator(".lf-react:visible")).to_have_count(0)
    expect(strip(first).locator(".lf-react:visible")).to_have_count(1)
    expect(strip(first).locator(".lf-react:visible")).to_have_attribute(
        "data-lf-emoji", "🤔"
    )
    open_panel_thread(page, quiet_root)
    page.evaluate(RELEASE_FOCUS)
    page.mouse.move(4, 4)
    for mid in (quiet_latest, quiet_first):
        assert strip(mid).evaluate("s => s.getBoundingClientRect().height") == 0
        assert (
            message(mid)
            .locator(".lf-react-trigger")
            .evaluate("b => getComputedStyle(b).opacity")
            == "0"
        )
    expect(strip(quiet_latest).locator(".lf-react:visible")).to_have_count(0)
    # A strip with no mark in force holds no reaction until its list opens.
    expect(strip(quiet_first).locator(".lf-react")).to_have_count(0)

    # The pointer offers the control only on the message it is over, without opening it.
    # The offered control fades in, so its full opacity is the state it settles at.
    message(quiet_first).hover()
    expect(message(quiet_first).locator(".lf-react-trigger")).to_have_css(
        "opacity", "1"
    )
    assert (
        message(quiet_latest)
        .locator(".lf-react-trigger")
        .evaluate("b => getComputedStyle(b).opacity")
        == "0"
    )
    expect(strip(quiet_first).locator(".lf-react:visible")).to_have_count(0)
    page.mouse.move(4, 4)
    assert (
        message(quiet_first)
        .locator(".lf-react-trigger")
        .evaluate("b => getComputedStyle(b).opacity")
        == "0"
    )

    # The keyboard's route in is the focus opening a thread puts on its view; e opens
    # the latest agent reply in that thread without disturbing the current-location mark on an
    # older reply.
    open_panel_thread(page, root).focus()
    page.keyboard.press("e")
    expect(strip(latest).locator(".lf-react-palette")).to_have_count(1)
    expect(strip(latest).locator(".lf-react:visible")).to_have_count(6)
    assert strip(latest).evaluate(
        """s => { const row = s.getBoundingClientRect();
          const trigger = s.closest('.lf-msg').querySelector('.lf-react-trigger')
            .getBoundingClientRect();
          const palette = s.querySelector('.lf-react-palette').getBoundingClientRect();
          return row.height === 0 && palette.top >= trigger.bottom; }"""
    ), "the picker did not float below its trigger"
    expect(strip(first).locator(".lf-react:visible")).to_have_count(1)
    page.keyboard.press("Escape")

    # An older reply remains available through its message-local trigger.
    message(first).hover()
    message(first).locator(".lf-react-trigger").click()
    expect(strip(first).locator(".lf-react:visible")).to_have_count(6)

    # Taking the last mark off a reply closes the list and returns focus to its ellipsis.
    # Reopening offers the same action again without leaving the reaction wall out.
    mark = strip(first).locator('.lf-react[data-lf-emoji="🤔"]')
    with sending(page, "the withdrawal"):
        mark.press("Enter")
    withdrawn = events_model.read_events(serve.page_dir)[-1]
    assert withdrawn["kind"] == "undo", withdrawn
    expect(mark).to_have_count(0)
    expect(message(first).locator(".lf-react-trigger")).to_be_focused()
    message(first).locator(".lf-react-trigger").click()
    with sending(page, "the reaction again"):
        mark.press("Enter")
    again = events_model.read_events(serve.page_dir)[-1]
    assert (again["kind"], again["emoji"], again["parent"]) == (
        "reply",
        "🤔",
        first,
    )


@pytest.mark.parametrize(("width", "touch"), [(360, True), (1440, False)])
def test_a_message_reaction_trigger_meets_its_header_and_covers_no_words(
    browser, serve, width, touch
):
    """Reaction belongs to its own header, including an agent-authored root, and
    stands clear of the view's Resolve. It stands on the head's line, and a control
    that ends the line may hang into the room the transcript keeps at its end
    (floating-panel.css, `.lf-fp-messages .lf-msg-head`) but no further. Both actions
    stay reachable, and a touch trigger reaches its floor without its face covering the
    message's first line."""
    url = serve(PANEL_PAGE)
    text = (
        "Step three now requires the supervisor to reap every process "
        "under the sandbox user and verify none remain before export."
    )
    root = panel_comment(serve.page_dir, text, author="agent")
    reply = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex reviewing the presentation and interaction of the shared thread controls",
            "parent": root,
            "text": text,
        },
    )["id"]
    context = browser.new_context(
        viewport={"width": width, "height": 740}, has_touch=touch, is_mobile=touch
    )
    page = open_page(browser, url, context=context)

    def activate(control):
        control.tap() if touch else control.click()

    card = open_panel_thread(page, root, touch=touch)
    for message_id in (reply, root):
        message = card.locator(f'.lf-msg[data-lf-message="{message_id}"]')
        if not touch:
            message.hover()
        trigger = message.get_by_role("button", name="Add reaction", exact=True)
        expect(trigger).to_be_visible()
        # An offered control fades in; read it once it stands whole.
        expect(trigger).to_have_css("opacity", "1")
        reading = trigger.evaluate("""trigger => {
          const box = trigger.getBoundingClientRect();
          const message = trigger.closest('.lf-msg');
          const head = message.querySelector('.lf-msg-head').getBoundingClientRect();
          const transcript = message.closest('.lf-thread-transcript');
          const transcriptEnd = transcript.getBoundingClientRect().left +
            transcript.clientLeft + transcript.clientWidth;
          const metadata = [
            ...message.querySelectorAll('.lf-msg-head > :not(.lf-msg-control-room)'),
          ].map(node => node.getBoundingClientRect());
          const resolve = document.querySelector('.lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)');
          const action = resolve.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(message.querySelector('.lf-msg-text'));
          const covered = [...range.getClientRects()].filter((line) =>
            line.right > box.left && line.left < box.right &&
            line.bottom > box.top && line.top < box.bottom);
          const hit = control => {
            const rect = control.getBoundingClientRect();
            return control.contains(document.elementFromPoint(
              rect.left + rect.width / 2, rect.top + rect.height / 2));
          };
          // The face is the head's control; a finger's floor is its reach (surfaces.css).
          const reach = getComputedStyle(trigger, '::after');
          return {width: box.width, aim: Math.max(box.height, parseFloat(reach.height) || 0),
            covered: covered.length,
            opacity: getComputedStyle(trigger).opacity,
            metadataClear: metadata.every(words => words.right <= box.left ||
              words.left >= box.right || words.bottom <= box.top || words.top >= box.bottom),
            onHeadLine: box.left >= head.left && box.right <= transcriptEnd &&
              box.top < head.bottom && box.bottom > head.top,
            disjoint: box.right <= action.left || box.left >= action.right ||
              box.bottom <= action.top || box.top >= action.bottom,
            triggerHit: hit(trigger), resolveHit: hit(resolve)};
        }""")
        floor = 44 if touch else 28
        assert reading == {
            "width": floor,
            "aim": floor,
            "covered": 0,
            "opacity": "1",
            "metadataClear": True,
            "onHeadLine": True,
            "disjoint": True,
            "triggerHit": True,
            "resolveHit": True,
        }
        activate(trigger)
        expect(message.locator(".lf-react-palette")).to_be_visible()
        page.keyboard.press("Escape")
        expect(message.locator(".lf-react-palette")).to_have_count(0)

    with sending(page, "resolve beside the agent-root reaction"):
        activate(page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)"))
    expect(card).to_have_count(0)


def test_a_margin_card_offers_a_reply_s_reactions(browser, serve):
    """A margin card offers reactions on an agent's reply as the panel's view of the
    thread does: by the reply's own trigger and by `e` from the card, so a thread about
    a passage doesn't take them only in the panel. Removing the last reaction returns the
    card to its pre-reaction height without leaving empty space below the message."""
    url = serve(PANEL_PAGE)
    root = panel_comment(serve.page_dir, "Why this cap?", {"element": "how-cap"})
    reply = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": root,
            "text": "Forty megabytes holds a week of edits for the largest workspace.",
        },
    )["id"]
    page = open_page(browser, url)
    page.locator('[data-lf-margin-for="how-cap"] .lf-margin-marker').click()
    card = page.locator(f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]')
    message = card.locator(f'.lf-msg[data-lf-message="{reply}"]')
    strip = message.locator(":scope > .lf-react-strip")
    palette = strip.locator(".lf-react-palette")
    expect(card.locator("leaf-text")).to_be_focused()
    rendered(page)
    resting_height = card.bounding_box()["height"]
    page.keyboard.press("Escape")
    expect(card).to_be_focused()
    page.keyboard.press("e")
    expect(palette).to_have_count(1)
    page.keyboard.press("Escape")
    expect(palette).to_have_count(0)
    message.hover()
    message.locator(".lf-react-trigger").click()
    expect(palette).to_have_count(1)
    with sending(page, "the reaction"):
        strip.locator(".lf-react").first.click()
    reacted = events_model.read_events(serve.page_dir)[-1]
    assert (reacted["kind"], reacted["parent"]) == ("reply", reply), reacted
    expect(strip.locator('.lf-react[aria-pressed="true"]')).to_have_count(1)
    rendered(page)
    assert card.bounding_box()["height"] > resting_height + 10
    with sending(page, "removing the reaction"):
        strip.locator('.lf-react[aria-pressed="true"]').first.click()
    expect(strip.locator('.lf-react[aria-pressed="true"]')).to_have_count(0)
    rendered(page)
    assert card.bounding_box()["height"] == pytest.approx(resting_height, abs=0.5)


def test_a_held_reaction_reads_nothing_its_emoji_does_not_and_a_tap_reacts(
    browser, serve
):
    """A reaction is its emoji, so a finger holding one reads nothing the choice
    doesn't already show: no preview stands over it. A tap reacts; a press with a
    modifier is the platform's and reacts with nothing. The keyboard's focus on a
    choice reads nothing either, and its press reacts, once."""
    url = serve(PANEL_PAGE)
    root = panel_comment(serve.page_dir, "Why this change?", {"element": "how-cap"})
    reply = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": root,
            "text": "Step three now reaps every process under the sandbox user.",
        },
    )["id"]
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(browser, url, context=context)
    view = open_panel_thread(page, root)
    strip = view.locator(f'.lf-msg[data-lf-message="{reply}"] .lf-react-strip')
    trigger = view.locator(f'.lf-msg[data-lf-message="{reply}"] .lf-react-trigger')
    trigger.tap()
    expect(strip.locator(".lf-react-palette")).to_have_count(1)
    cdp = context.new_cdp_session(page)

    def centre(emoji):
        box = strip.locator(f'.lf-react[data-lf-emoji="{emoji}"]').bounding_box()
        return {
            "x": round(box["x"] + box["width"] / 2),
            "y": round(box["y"] + box["height"] / 2),
        }

    def touch(kind, point=None):
        cdp.send(
            "Input.dispatchTouchEvent",
            {"type": kind, "touchPoints": [point] if point else []},
        )

    preview = page.locator(PREVIEW)

    # What the log holds once everything the page has sent has come back, so a read that
    # expects no reaction is not merely early.
    def reacted():
        round_trip(page)
        return [
            e.get("emoji")
            for e in events_model.read_events(serve.page_dir)
            if e.get("emoji")
        ]

    touch("touchStart", centre("👍"))
    long_press(page, centre("👍"))
    rendered(page)
    expect(preview).to_be_hidden()
    touch("touchMove", centre("❌"))
    rendered(page)
    expect(preview).to_be_hidden()
    off = centre("❌")
    touch("touchMove", {"x": off["x"], "y": off["y"] - 120})
    touch("touchEnd")
    assert reacted() == [], "a hold that slid off the list reacted"

    # A press with a modifier held is the platform's (ctrl-click is the Mac's context
    # menu), and a release on another choice reacts with nothing.
    page.keyboard.down("Control")
    page.mouse.move(**centre("👍"))
    page.mouse.down()
    page.mouse.move(**centre("❌"))
    page.mouse.up()
    page.keyboard.up("Control")
    assert reacted() == [], "a modified press reacted on its release"

    # The page draws a reaction before its POST lands, so the log is read once the
    # gesture's own send has come back.
    with sending(page, "the 🤔 reaction"):
        touch("touchStart", centre("🤔"))
        touch("touchEnd")
    expect(strip.locator('.lf-react[data-lf-emoji="🤔"]')).to_have_attribute(
        "aria-pressed", "true"
    )
    rendered(page)
    expect(preview).to_be_hidden()
    assert reacted() == ["🤔"]

    # The list opened from its trigger by the keyboard stands on its first choice,
    # which reads nothing more, and Enter reacts, once.
    page.keyboard.press("Shift")  # keyboard modality, so the focus below is visible
    trigger.focus()
    page.keyboard.press("Enter")
    thumbs = strip.locator('.lf-react[data-lf-emoji="👍"]')
    expect(thumbs).to_be_focused()
    assert thumbs.evaluate("c => c.matches(':focus-visible')")
    rendered(page)
    expect(preview).to_be_hidden()
    with sending(page, "the 👍 reaction"):
        page.keyboard.press("Enter")
    expect(thumbs).to_have_attribute("aria-pressed", "true")
    assert reacted() == ["🤔", "👍"]


@pytest.mark.parametrize(
    ("scheme", "placement"), [("light", "panel"), ("dark", "inline")]
)
def test_a_reopened_message_picker_keeps_the_selected_reaction_visible(
    browser, serve, scheme, placement
):
    """Opening a picker changes its placement, not the paint saying a mark stands.

    A press that opens the list places focus on its first reaction without lighting it,
    even where a key last moved the user, so an idle first choice looks like its idle
    neighbours rather than one already given. A reaction the user added rests on its tint inside its contour, apart from
    an idle choice, in the closed strip and the reopened list alike. Under the pointer
    or keyboard focus its tint deepens, as an idle choice's chip rises, while the
    contour that says it stands stays.
    """
    url = serve(
        leaf_page(
            "Message reactions",
            '<h1>Review</h1><lf-diff id="patch" source="patch"></lf-diff>',
        )
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "patch",
        """diff --git a/app.py b/app.py
--- a/app.py
+++ b/app.py
@@ -1 +1 @@
-old
+new
""",
    )
    root = panel_comment(
        serve.page_dir,
        "Why this change?",
        {
            "element": "patch",
            "datum": '["app.py","new",1]',
            "source": "patch",
            "value": patch_value(serve.page_dir, "patch", '["app.py","new",1]'),
        },
    )
    reply = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": root,
            "text": "This covers the new case.",
        },
    )["id"]
    page = open_page(browser, url, color_scheme=scheme)
    if placement == "panel":
        view = open_panel_thread(page, root)
        message = view.locator(f'.lf-msg[data-lf-message="{reply}"]')
    else:
        message = page.locator(f'lf-diff [data-lf-event="{reply}"]')
    strip = message.locator(".lf-react-strip")
    trigger = message.get_by_role("button", name="Add reaction", exact=True)
    face = """node => {
      const style = getComputedStyle(node);
      return {fill: style.backgroundColor, ring: style.borderTopColor};
    }"""
    # The trigger stands ringed from the keyboard as it is pressed, a ring the platform
    # would otherwise carry onto the reaction the press puts the user on.
    page.keyboard.press("Shift")
    trigger.focus()
    assert trigger.evaluate("node => node.matches(':focus-visible')")
    trigger.click()
    selected = strip.locator('.lf-react[data-lf-emoji="👍"]')
    idle = strip.locator('.lf-react[data-lf-emoji="❌"]')
    expect(selected).to_be_focused()
    assert not selected.evaluate("node => node.matches(':focus-visible')")
    page.mouse.move(0, 0)
    assert selected.evaluate(face) == idle.evaluate(face)
    with sending(page, "the selected message reaction"):
        selected.click()
    told(page)
    expect(selected).to_have_attribute("aria-pressed", "true")
    page.mouse.move(0, 0)
    closed = selected.evaluate(face)
    trigger.click()
    expect(idle).to_be_visible()
    expect(idle).to_have_attribute("aria-pressed", "false")
    expect(selected).to_be_visible()
    expect(selected).to_be_focused()
    page.mouse.move(0, 0)
    assert selected.evaluate(face) == closed
    assert closed["fill"] != idle.evaluate(face)["fill"]
    assert closed["ring"] != idle.evaluate(face)["ring"]
    selected.hover()
    hovered = selected.evaluate(face)
    assert hovered["ring"] == closed["ring"]
    assert hovered["fill"] != closed["fill"]
    page.mouse.move(0, 0)
    page.keyboard.press("Tab")
    selected.focus()
    expect(selected).to_be_focused()
    assert selected.evaluate("node => node.matches(':focus-visible')")
    assert selected.evaluate(face) == hovered
    assert selected.evaluate("""node => {
      const style = getComputedStyle(node);
      return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0;
    }""")


def _thread(page_dir):
    """A thread the agent spoke in last: the user's question and Claude's answer."""
    root = panel_comment(page_dir, "Why forty?", {"element": "how-cap"})
    reply = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": root,
            "revision": 1,
            "text": "Forty is what the slowest device we ship on can hold. Is forty enough?",
            "question": True,
        },
    )
    return root, reply["id"]


def test_a_reaction_on_the_agents_question_answers_it(browser, serve):
    """The reply strip offers the reactions under the agent's message. One press
    records a reply carrying the emoji, on that message, which answers the question the
    message asks as the user's words would, so the thread leaves "waiting on you"
    without a second event; taking the reaction back brings the wait back, the
    narrowing being a reading of the log."""
    url = serve(PANEL_PAGE)
    root, reply = _thread(serve.page_dir)
    page = open_page(browser, url)
    expect_on_me(page, 1)
    view = open_panel_thread(page, root)
    strip = view.locator(f'.lf-msg[data-lf-message="{reply}"] .lf-react-strip')
    trigger = view.locator(f'.lf-msg[data-lf-message="{reply}"] .lf-react-trigger')
    expect(trigger).to_have_count(1)
    assert strip.evaluate("s => s.getBoundingClientRect().height") == 0
    expect(strip.locator(".lf-react")).to_have_count(0)
    # The user's own message wears no strip: a reaction is on what the agent said.
    expect(
        view.locator(f'.lf-msg[data-lf-message="{root}"] .lf-react-strip')
    ).to_have_count(0)

    trigger.click()
    expect(strip.locator(".lf-react:visible")).to_have_count(6)
    with sending(page, "the reply the ❌ carries"):
        strip.locator('.lf-react[data-lf-emoji="❌"]').click()
    sent = events_model.read_events(serve.page_dir)[-1]
    assert (sent["kind"], sent["parent"], sent["emoji"]) == ("reply", reply, "❌")
    expect(strip.locator('.lf-react[data-lf-emoji="❌"]')).to_have_attribute(
        "aria-pressed", "true"
    )
    expect_on_me(page, 0)  # out of "waiting on me"
    # The mark, pressed again, is the eraser — and the wait comes back with the undo.
    with sending(page, "the take-back of the ❌"):
        strip.locator('.lf-react[data-lf-emoji="❌"]').click()
    withdrawn = events_model.read_events(serve.page_dir)[-1]
    assert withdrawn["kind"] == "undo" and withdrawn["undoes"] == sent["id"]
    expect_on_me(page, 1)
    expect(strip.locator('.lf-react[data-lf-emoji="❌"]')).to_have_count(0)


def test_space_and_enter_on_a_reply_s_reaction_press_it(browser, serve):
    """A reaction focused in a reply's open list is a button: Space and Enter press it,
    as a pointer would, while a printed key the list doesn't take puts the list away."""
    url = serve(PANEL_PAGE)
    root, reply = _thread(serve.page_dir)
    page = open_page(browser, url)
    view = open_panel_thread(page, root)
    strip = view.locator(f'.lf-msg[data-lf-message="{reply}"] .lf-react-strip')
    trigger = view.locator(f'.lf-msg[data-lf-message="{reply}"] .lf-react-trigger')
    trigger.click()
    choices = strip.locator(".lf-react-palette > .lf-react")
    expect(choices.nth(0)).to_be_focused()
    page.keyboard.press("ArrowRight")
    expect(choices.nth(1)).to_be_focused()
    with sending(page, "the reaction Space pressed"):
        page.keyboard.press(" ")
    sent = events_model.read_events(serve.page_dir)[-1]
    assert (sent["kind"], sent["parent"], sent["emoji"]) == ("reply", reply, "❌")
    expect(strip.locator(".lf-react-palette")).to_have_count(0)

    trigger.click()
    expect(choices.nth(0)).to_be_focused()
    with sending(page, "the reaction Enter pressed"):
        page.keyboard.press("Enter")
    sent = events_model.read_events(serve.page_dir)[-1]
    assert (sent["kind"], sent["parent"], sent["emoji"]) == ("reply", reply, "👍")
    expect(strip.locator(".lf-react-palette")).to_have_count(0)

    trigger.click()
    expect(choices.nth(0)).to_be_focused()
    page.keyboard.press("q")
    expect(strip.locator(".lf-react-palette")).to_have_count(0)


def test_a_reaction_in_a_remotely_resolved_thread_lands_and_shows_the_resolve(
    browser, serve
):
    """A remote resolve waits behind the open view's notice, so the strip whose list is
    open stays. Pressing a digit records that reaction, reveals the resolution, leaves
    the thread resolved, and closes the list so a second digit sends nothing more."""
    url = serve(PANEL_PAGE)
    root, reply = _thread(serve.page_dir)
    page = open_page(browser, url)
    view = open_panel_thread(page, root)
    strip = view.locator(f'.lf-msg[data-lf-message="{reply}"] .lf-react-strip')
    trigger = view.locator(f'.lf-msg[data-lf-message="{reply}"] .lf-react-trigger')
    trigger.click()
    expect(strip.locator(".lf-react-palette")).to_have_count(1)

    thread_model.cmd_resolve(serve.page_dir, root)
    told(page)
    news = page.locator(".lf-fp-head .lf-thread-news")
    expect(news).to_have_text("1 new")
    expect_preview_words(news, "Resolved")
    expect(strip.locator(".lf-react-palette")).to_have_count(1)
    count = len(
        [e for e in events_model.read_events(serve.page_dir) if e["kind"] != "read"]
    )
    with sending(page, "the reaction on the remotely resolved thread"):
        page.keyboard.press("1")
    expect(page.locator(".lf-react-strip .lf-react-palette")).to_have_count(0)
    expect(view).to_be_visible()
    expect(view.locator(".lf-page-thread")).to_have_attribute("data-lf-resolved", "")
    expect(strip.locator('.lf-react[aria-pressed="true"]')).to_have_count(1)
    page.keyboard.press("1")
    rendered(page)
    round_trip(page)
    events = events_model.read_events(serve.page_dir)
    non_read = [e for e in events if e["kind"] != "read"]
    assert len(non_read) == count + 1
    assert (non_read[-1]["kind"], non_read[-1]["parent"]) == ("reply", reply)
    assert non_read[-1].get("emoji")
    assert event_folds_model.build_threads(events, {})[root]["resolved"] is not None


def test_reacting_on_a_resolved_thread_keeps_it_resolved(browser, serve):
    """Reactions stay visible and actionable on a resolved thread, by pointer and by
    keyboard, and adding or withdrawing one leaves the thread resolved."""
    url = serve(PANEL_PAGE)
    root, reply = _thread(serve.page_dir)
    liked = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": reply,
            "revision": 1,
            "emoji": "👍",
        },
    )
    thread_model.cmd_resolve(serve.page_dir, root)
    page = open_page(browser, url)
    expect_open_threads(page, 0)
    view = open_panel_thread(page, root)
    thread = view.locator(".lf-page-thread")
    expect(thread).to_have_attribute("data-lf-resolved", "")
    strip = view.locator(f'.lf-msg[data-lf-message="{reply}"] .lf-react-strip')
    trigger = view.locator(f'.lf-msg[data-lf-message="{reply}"] .lf-react-trigger')
    expect(trigger).to_have_count(1)
    # A reaction added before resolving stays visible on the resolved message, and
    # pressing it takes it back without reopening the thread.
    thumb = strip.locator('.lf-react[data-lf-emoji="👍"]')
    expect(thumb).to_be_visible()
    expect(thumb).to_have_attribute("aria-pressed", "true")
    with sending(page, "taking back the pre-resolve reaction"):
        thumb.click()
    non_read = [
        e for e in events_model.read_events(serve.page_dir) if e["kind"] != "read"
    ]
    assert (non_read[-1]["kind"], non_read[-1]["undoes"]) == ("undo", liked["id"])
    expect(thumb).to_have_count(0)
    expect(thread).to_have_attribute("data-lf-resolved", "")

    # Adding a reaction through the header trigger keeps the thread resolved.
    trigger.click()
    expect(strip.locator(".lf-react-palette")).to_have_count(1)
    with sending(page, "adding a reaction on the resolved thread"):
        strip.locator('.lf-react[data-lf-emoji="👍"]').click()
    events = events_model.read_events(serve.page_dir)
    added = [e for e in events if e["kind"] != "read"][-1]
    assert (added["kind"], added["parent"], added["emoji"]) == ("reply", reply, "👍")
    expect(thumb).to_have_attribute("aria-pressed", "true")
    expect(thread).to_have_attribute("data-lf-resolved", "")
    expect_open_threads(page, 0)
    assert event_folds_model.build_threads(events, {})[root]["resolved"] is not None

    # The `e` keyboard shortcut opens the latest agent reply's strip on a resolved thread.
    view.focus()
    page.keyboard.press("e")
    expect(strip.locator(".lf-react-palette")).to_have_count(1)
    with sending(page, "taking back the reaction by keyboard"):
        page.keyboard.press("1")
    undone = [
        e for e in events_model.read_events(serve.page_dir) if e["kind"] != "read"
    ][-1]
    assert (undone["kind"], undone["undoes"]) == ("undo", added["id"])
    expect(thumb).to_have_count(0)
    expect(thread).to_have_attribute("data-lf-resolved", "")
    expect_open_threads(page, 0)


def test_a_reaction_is_a_thread_before_any_reply_and_resolve_is_its_floor(
    browser, serve
):
    """A reaction is a thread from the moment it is put on: the panel lists it and its
    passage wears a comment's mark before anyone answers, and the agent's answer to a
    puzzling `no` joins it under the emoji. Resolving it — the agent's, once it has
    acted — is the floor: the paint clears and nothing new is invented to absorb it."""
    url = serve(PANEL_PAGE)
    reaction = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "emoji": "❌",
            "anchor": {"element": "merge-both", "quote": "one document offline"},
        },
    )
    page = open_page(browser, url)
    shown = painted(page, ["merge-both"])
    assert "onedocumentoffline" in shown["washed"], shown
    expect_open_threads(page, 1)

    thread_model.post_reply(
        serve.page_dir,
        {"parent": reaction["id"]},
        "Which part — the case, or the answer?",
    )
    told(page)
    expect_open_threads(page, 1)
    thread = open_panel_thread(page, reaction["id"])
    expect(thread.locator(".lf-react-said")).to_have_text("❌")
    expect(thread).to_contain_text("Which part — the case, or the answer?")

    thread_model.cmd_resolve(serve.page_dir, reaction["id"])
    told(page)
    expect_open_threads(page, 0)
    assert page.evaluate("() => CSS.highlights.get('lf-mark').size") == 0


def test_undo_takes_back_a_reaction_the_agent_answered_into_its_place(browser, serve):
    """A reaction someone has answered is the user's to take back, as one nobody has
    answered is. The press dims it in its place before the log answers, and the log's
    answer leaves its place Deleted above the answer, which stays, as does the thread
    and its marker."""
    url = serve(PANEL_PAGE)
    reaction = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "emoji": "❌",
            "anchor": {"element": "merge-both", "quote": "one document offline"},
        },
    )
    thread_model.post_reply(
        serve.page_dir,
        {"parent": reaction["id"]},
        "Which part — the case, or the answer?",
    )
    page = open_page(browser, url)
    thread = open_panel_thread(page, reaction["id"])
    thread.focus()
    root = thread.locator(f'.lf-msg[data-lf-event="{reaction["id"]}"]')
    expect(root.locator(".lf-react-said")).to_have_text("❌")
    undo_offered(page)

    held = []
    page.route("**/api/event", lambda route: held.append(route))
    page.keyboard.press("ControlOrMeta+z")
    expect(root).to_have_attribute("data-lf-withdrawing", "")
    expect(root.locator(".lf-react-said")).to_have_text("❌")
    expect(thread).to_contain_text("Which part — the case, or the answer?")
    page.unroute("**/api/event")
    for route in held:
        route.continue_()
    round_trip(page)
    taken = events_model.read_events(serve.page_dir)[-1]
    assert (taken["kind"], taken["undoes"]) == ("undo", reaction["id"])
    expect(root.locator(".lf-msg-deleted")).to_have_text("Deleted")
    expect(root).not_to_have_attribute("data-lf-withdrawing", "")

    page.reload()
    wait_until_ready(page)
    expect_open_threads(page, 1)
    thread = open_panel_thread(page, reaction["id"])
    root = thread.locator(f'.lf-msg[data-lf-event="{reaction["id"]}"]')
    expect(root.locator(".lf-msg-deleted")).to_have_text("Deleted")
    expect(thread).to_contain_text("Which part — the case, or the answer?")
    painted(page, ["merge-both"])


def test_escape_clears_selection_and_keeps_actions_dismissed(browser, serve):
    """Escape gives back the selected target and its action layer together. The keyup
    half of the same press must not immediately raise the bar again."""
    page = open_page(browser, serve(PANEL_PAGE))
    select_paragraph(page, "#how-store")
    bar = page.locator(".lf-anchored-comment-box")
    expect(bar).to_be_visible()
    bar.locator("button[data-lf-offer], [data-lf-offer][tabindex]").first.focus()

    page.keyboard.press("Escape")
    page.evaluate("() => new Promise(resolve => setTimeout(resolve, 0))")
    assert not bar.is_visible()
    assert page.evaluate("() => getSelection().toString()") == ""


def test_a_reply_s_reactions_keep_their_keys_in_a_covering_thread_view(browser, serve):
    """At a phone's width the panel's thread view covers the page, and the keyboard
    answers only what stands inside it. A reaction mode standing nowhere would leave
    every one of its rows below the view's floor: an arrow would reach no row, read as a
    stray key, and close the thread the user was reading. The open thread is where the
    mode stands."""
    url = serve(PANEL_PAGE)
    root, reply = _thread(serve.page_dir)
    page = open_page(browser, url)
    resized(page, 390, 844)
    open_panel_thread(page, root)
    strip = page.locator(
        f'{PANEL_THREAD} .lf-msg[data-lf-message="{reply}"] .lf-react-strip'
    )
    trigger = page.locator(
        f'{PANEL_THREAD} .lf-msg[data-lf-message="{reply}"] .lf-react-trigger'
    )
    trigger.click()
    choices = strip.locator(".lf-react-palette > .lf-react")
    expect(choices.nth(0)).to_be_focused()
    page.keyboard.press("ArrowRight")
    expect(choices.nth(1)).to_be_focused()
    expect(strip.locator(".lf-react-palette")).to_have_count(1)
    page.keyboard.press("ArrowLeft")
    expect(choices.nth(0)).to_be_focused()
    page.keyboard.press("Escape")
    expect(strip.locator(".lf-react-palette")).to_have_count(0)
    expect(trigger).to_be_focused()
