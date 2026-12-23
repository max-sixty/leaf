"""Options, samples, and decision presentation tests."""

import itertools
import json
import re
from io import BytesIO

import pytest
from in_page import motion_timing, walk_words, widget_preparation
from interact_support import (
    append_carried_log_record,
    append_command,
    end_work_on,
    leaf,
    newest_move,
    record_claim,
    refused_on,
    working,
)
from PIL import Image
from playwright.sync_api import expect
from render_cases_interaction import (
    CHIP_PAGE,
    HOLD_MOTION,
    INLINE_CASE_PAGE,
    NESTED_QUESTION_PAGE,
    QUESTION_PAGE,
    QUESTION_SHAPES_PAGE,
    QUESTION_WITH_CONTEXT_PAGE,
    RING,
    SETTLED_QUESTION_PAGE,
    STACKED_OPTIONS_PAGE,
    TABLE_REPLY,
    live_url,
)
from render_cases_layout import mark_edges, token_colour
from render_cases_navigation import (
    TWICE_PAGE,
)
from render_cases_widgets import SHADOW_VISUAL_LAYER, SHADOW_VISUAL_WIDGETS
from render_harness import (
    CARRIED_PAGE,
    EXAMPLE_PACKAGES,
    REPLAYED_PAGE,
    REPLY_HOST_PAGE,
    SAMPLE_MARKUP,
    SAMPLE_PAGE,
    SAMPLE_TEXT,
    SETTLED_PAGE,
    _traffic,
    _until,
    compare_with,
    expect_key_faces,
    expect_panel_offers,
    expect_questions_answered,
    hold_routes,
    hold_selection,
    holding,
    leaf_page,
    margins_laid_out,
    open_page,
    panel_control,
    regions_side_by_side,
    resized,
    rgb_pixels,
    root_overflow,
    round_trip,
    scroll_settled,
    select,
    sending,
    stamp_page,
    suggestion_control,
    told,
    wait_for_revision,
    write,
)

from browser.threads import open_panel_thread
from leaf.agents import delivery as delivery_model
from leaf.log import event_log as events_model
from leaf.records import transaction as transaction_model
from leaf.source.render_probes import rendered, wait_until_ready
from leaf_dev.browser import text_field
from leaf_dev.example_data import named_source

pytestmark = pytest.mark.shifts_unsurveyed


def assert_selected_mark(mark):
    """The selected mark's square is ink around a check cut out of its centre.

    The square is `::before`, which no script can measure, and a card's mark also holds
    its digit's seat, so the square is where the ink stands in the mark's box."""
    # A canvas resolves the computed colour, which may be `oklab(…)`, to sRGB.
    ink = mark.evaluate(
        """el => {
          const context = document.createElement('canvas')
            .getContext('2d', {willReadFrequently: true});
          context.fillStyle = getComputedStyle(el, '::before').backgroundColor;
          context.fillRect(0, 0, 1, 1);
          return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
        }"""
    )
    shot = Image.open(BytesIO(mark.screenshot(animations="disabled"))).convert("RGB")
    painted = Image.new("1", shot.size)
    painted.putdata(
        [
            sum(abs(a - b) for a, b in zip(pixel, ink, strict=True)) < 40
            for pixel in rgb_pixels(shot)
        ]
    )
    square = painted.getbbox()
    assert square, "the selected mark draws no ink"
    x, y = (square[0] + square[2]) // 2, (square[1] + square[3]) // 2
    bare = painted.crop((x - 3, y - 3, x + 4, y + 4)).histogram()[0]
    assert bare < 44, "the selected mark has no filled centre"
    assert bare > 5, "the selected mark has no cut-out check"


def test_the_runtime_does_not_replace_a_pages_keyframes(browser, serve):
    """Keyframe names ignore @scope, so the runtime's private animation must be
    globally unique enough to leave a page's own animation alone. The page coins the
    old generic name on purpose; sampling its midpoint makes a collision deterministic
    rather than asking where a running animation happened to be when the test looked."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "t",
                '<h1>t</h1><p id="page-pulse">Page-owned motion.</p>',
                head="<style>"
                "@keyframes lf-pulse { from { transform: translateX(0px); } "
                "to { transform: translateX(40px); } }"
                "#page-pulse { animation: lf-pulse 10s linear infinite; }"
                "</style>",
            )
        ),
    )
    sampled = page.evaluate("""() => {
        const pageAnimation = document.getElementById("page-pulse").getAnimations()[0];
        pageAnimation.pause();
        pageAnimation.currentTime = pageAnimation.effect.getTiming().duration / 2;
        const transform = getComputedStyle(document.getElementById("page-pulse")).transform;

        const control = document.querySelector(".lf-fp-leaf");
        control.setAttribute("aria-busy", "true");
        const runtimeAnimation = control.getAnimations()[0];
        return {
            pageDistance: transform === "none" ? null : new DOMMatrix(transform).m41,
            runtimeName: runtimeAnimation?.animationName ?? null,
        };
    }""")
    assert sampled["pageDistance"] == pytest.approx(20), (
        f"the runtime replaced the page's lf-pulse keyframes: {sampled}"
    )
    assert sampled["runtimeName"] and sampled["runtimeName"] != "lf-pulse", (
        f"the chrome lost its own private delivery animation: {sampled}"
    )


def test_substantial_options_stack_and_align_their_facts(browser, serve):
    """A titled option is a full-width card and the cards stack, terse or
    substantial alike. A grid laying terse options across would move its
    geometry with the count — a fourth option orphaned under the first row,
    every cell as tall as the row's longest argument — and a page whose options
    held real argument would grow a comparison table and an "in detail" section
    outside the widget it decides in. Stacked, the
    comparison stays inside the group: every option's `.lf-facts` list docks right
    at one fixed width, so scalars align down the page like that table's column.

    The author's chips can be any length, so a card reserves them no room: they share
    the title's line where the card is wide enough, clear of the title, and wrap inside
    the card rather than over its edge."""
    page = open_page(browser, serve(STACKED_OPTIONS_PAGE))

    sd = page.locator("#st-sd").bounding_box()
    pi = page.locator("#st-pi").bounding_box()
    group = page.locator("#stacked").bounding_box()
    assert sd["y"] + sd["height"] <= pi["y"], "substantial options must stack"
    assert sd["width"] > group["width"] * 0.95, (
        "a stacked option takes the whole column"
    )

    rails = [
        page.locator(f"#{i} dl.lf-facts").bounding_box() for i in ("st-sd", "st-pi")
    ]
    for rail, card in zip(rails, (sd, pi), strict=True):
        assert rail["x"] > card["x"] + card["width"] / 2, "the facts rail docks right"
    assert abs(rails[0]["x"] - rails[1]["x"]) < 1, "rails align down the group"

    title = page.locator("#st-sd strong").bounding_box()
    chips = page.locator("#st-sd small.lf-tag")
    expect(chips).to_have_text(["effort: low", "risk: high"])
    # `tone` is the author's judgement about one answer, so it lands on the chip that
    # declares it and nowhere else — the arrangement this replaced tinted whichever chip
    # happened to be called risk, which is the theme holding an opinion about a word.
    tints = chips.evaluate_all(
        "els => els.map(el => getComputedStyle(el).backgroundColor)"
    )
    wanted = page.evaluate(
        """() => ['--lf-chip', '--lf-danger-tint'].map(name => {
            const probe = document.createElement('div');
            probe.style.backgroundColor = `var(${name})`;
            document.body.append(probe);
            const paint = getComputedStyle(probe).backgroundColor;
            probe.remove();
            return paint;
        })"""
    )
    assert tints == wanted, (
        f"an untoned chip is neutral and a toned one takes the theme's own tint: "
        f"{tints} vs {wanted}"
    )
    band = [chips.nth(i).bounding_box() for i in range(2)]
    words = page.locator("#st-sd strong").evaluate(
        """el => { const range = document.createRange(); range.selectNodeContents(el);
                    return range.getBoundingClientRect().right; }"""
    )
    for chip in band:
        assert abs(chip["y"] - title["y"]) < 6, "the chips share the title's line"
        assert chip["x"] > words, "the chips stand clear of the title"
    assert (
        band[0]["x"] + band[0]["width"] <= band[1]["x"]
        or band[1]["x"] + band[1]["width"] <= band[0]["x"]
    ), "the chips overlap"

    paper = page.locator("#t-paper").bounding_box()
    gps = page.locator("#t-gps").bounding_box()
    terse = page.locator("#terse").bounding_box()
    assert paper["y"] + paper["height"] <= gps["y"], "terse options stack too"
    assert gps["width"] > terse["width"] * 0.95, "a terse card takes the whole column"

    # Crowd the generated selection state's opening band at phone width. Its room is
    # held before the pick and excludes every line rather than hanging off whichever
    # chip comes last, so wrapping metadata cannot enter the chip's corner.
    page.set_viewport_size({"width": 390, "height": 900})
    page.locator("#st-sd strong").evaluate(
        """title => {
            for (const text of ['review', 'owner: platform', 'phase: design']) {
                const chip = document.createElement('small');
                chip.className = 'lf-tag';
                chip.textContent = text;
                title.before(chip);
            }
        }"""
    )
    card_before = page.locator("#st-sd").bounding_box()
    page.locator("#st-sd").click()
    state = page.locator("#st-sd .lf-pick")
    expect(state).to_have_accessible_name(re.compile("^selected: "))
    assert page.locator("#st-sd").bounding_box() == card_before
    state_box = state.bounding_box()
    for chip in [chips.nth(i).bounding_box() for i in range(5)]:
        separate = (
            chip["x"] + chip["width"] <= state_box["x"]
            or state_box["x"] + state_box["width"] <= chip["x"]
            or chip["y"] + chip["height"] <= state_box["y"]
            or state_box["y"] + state_box["height"] <= chip["y"]
        )
        assert separate, "the pick's check covers an authored chip"

    # More chips than fit on a line wrap along the band rather than over the card's edge.
    # A pair of absolutely-positioned boxes, sized to room the theme reserved by knowing
    # both words in advance, could not. A full-width card
    # outgrows the band at the desktop column, so the narrow window is where the wrap
    # is still reachable. Last, because the width moves every box read above.
    page.set_viewport_size({"width": 400, "height": 900})
    gps = page.locator("#t-gps").bounding_box()
    long_chips = page.locator("#t-gps small.lf-tag")
    expect(long_chips).to_have_count(3)
    wrapped = [long_chips.nth(i).bounding_box() for i in range(3)]
    assert wrapped[-1]["y"] > wrapped[0]["y"], (
        "a band too wide for its card takes a second line"
    )
    for chip in wrapped:
        assert chip["x"] + chip["width"] <= gps["x"] + gps["width"], (
            "no chip the author wrote may cross the card's edge"
        )


def test_a_row_too_narrow_to_dock_a_rail_stacks_it_instead(browser, serve):
    """The rail is a comparison column, and it is worth its 10rem only while what it
    stands beside is still an argument. Out of a row narrower than about 30rem it is not:
    the case gets three or four words to the line and the row reads as a rail with some
    text jammed down its left. So the row is asked, and not the window — how much width a
    row has is a fact about the row, and a page gives 168px up to the margin the
    moment it carries a change to decide, which no viewport query knows about."""
    page = browser.new_page(
        viewport={"width": 460, "height": 900}, color_scheme="light"
    )
    page.goto(serve(STACKED_OPTIONS_PAGE), wait_until="load")
    wait_until_ready(page)
    rail = page.locator("#st-sd dl.lf-facts").bounding_box()
    prose = page.locator("#st-sd p").bounding_box()
    card = page.locator("#st-sd").bounding_box()
    assert rail["width"] > card["width"] * 0.8, (
        "the rail still docks in a row this narrow"
    )
    assert rail["y"] + rail["height"] <= prose["y"], "the case has to clear the rail"


def test_a_live_card_pick_shows_the_check_and_remains_pressable(browser, serve):
    """A picked card wears the check alone, as a row does, and keeps it when a
    completed question is reopened for review; "selected" stays its accessible name."""
    page = open_page(browser, live_url(serve(SETTLED_PAGE)))
    page.locator("#transport .lf-settled").click()
    # Leave the group's binding badges so its selection marks are drawn.
    page.locator("h1").click()
    mark = page.locator("#opt-lax .lf-pick")
    assert mark.get_attribute("aria-checked") == "true"
    assert mark.get_attribute("aria-label") == "selected: Lax cookie, 1 of 3"
    assert mark.evaluate("el => el.textContent") == "", (
        "a picked card draws no word beside its check"
    )
    assert_selected_mark(mark)

    strict = page.locator("#opt-strict")
    size = "el => [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)]"
    before = strict.evaluate(size)
    strict.click()
    expect(strict).to_have_attribute("selected", "")
    assert strict.evaluate(size) == before

    page.locator("#opt-bearer .lf-pick").focus()
    page.keyboard.press("ArrowUp")
    expect(page.locator("#opt-strict .lf-pick")).to_be_focused()
    # The options stand whole around the ring, so a step says no position.
    assert walk_words.position(page) is None
    page.keyboard.press("ArrowDown")
    expect(page.locator("#opt-bearer .lf-pick")).to_be_focused()
    page.keyboard.press(" ")
    expect(page.locator("#opt-bearer")).to_have_attribute("selected", "")
    round_trip(page)


@pytest.mark.parametrize("cards", [False, True], ids=["rows", "cards"])
def test_a_questions_options_own_their_digit_bindings(browser, serve, cards):
    """A question's options, their add field and Done own working digits, aligned
    down one column."""
    one = ' label="One">First choice.' if cards else ">One"
    two = ' label="Two">Second choice.' if cards else ">Two"
    page = open_page(
        browser,
        serve(
            leaf_page(
                "standalone options",
                '<button id="outside">Outside</button>'
                '<lf-group id="apply" label="Which apply?">'
                '<h1 id="apply-h">Which apply?</h1>'
                '<lf-options id="choices" multiple>'
                f'<lf-option id="one"{one}</lf-option>'
                f'<lf-option id="two"{two}</lf-option>'
                "</lf-options></lf-group>",
            )
        ),
    )
    group = page.locator("#choices")
    done = group.locator(".lf-done")
    page.locator("#outside").focus()
    page.keyboard.press("2")
    rendered(page)
    expect(page.locator("#two")).not_to_have_attribute("selected", "")
    unhinted = done.bounding_box()
    page.keyboard.press("m")
    expect(page.locator("#apply")).to_be_focused()
    # The digits of the options' own roots and of the group's, which a locator lists
    # by tree rather than by where they stand, so they are read down the group.
    hints = group.locator(".lf-key-badge[data-lf-key-face]")
    down = """es => es.map(e => { const r = e.getBoundingClientRect();
                                return [e.dataset.lfKeyFace, r.x, r.y]; })
                     .sort((a, b) => a[2] - b[2])"""
    expect(hints).to_have_count(4)
    assert [digit for digit, _, _ in hints.evaluate_all(down)] == ["1", "2", "3", "4"]
    # Done's digit sits inside the button, out of flow: wearing it moves no edge.
    assert done.bounding_box() == unhinted
    expect(done).to_have_attribute("aria-keyshortcuts", "4")
    page.keyboard.press("4")
    round_trip(page)
    expect(done).to_have_attribute("aria-pressed", "true")
    done.locator(".lf-key-badge").click()
    round_trip(page)
    expect(done).to_have_attribute("aria-pressed", "false")
    positions = hints.evaluate_all(down)
    assert max(x for _, x, _ in positions) - min(x for _, x, _ in positions) <= 1
    assert [digit for digit, _, _ in positions] == ["1", "2", "3", "4"]
    page.keyboard.press("2")
    expect(page.locator("#two")).to_have_attribute("selected", "")
    round_trip(page)
    field = text_field(group, name="Another option")
    write(field, "1")
    expect(field).to_have_js_property("value", "1")
    expect(page.locator("#one")).not_to_have_attribute("selected", "")


def test_added_option_numbers_are_not_reused_after_undo(browser, serve):
    """Option identities keep their digits as additions are admitted and withdrawn."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "stable option numbers",
                '<h1>Stable numbers</h1><lf-group id="question" label="Which apply?"><h2 id="question-h">Which apply?</h2>'
                '<lf-options id="choices" multiple>'
                '<lf-option id="one">One</lf-option><lf-option id="two">Two</lf-option>'
                "</lf-options></lf-group>",
            )
        ),
    )
    group = page.locator("#choices")
    field = text_field(group, name="Another option")
    added = group.locator("lf-option[data-lf-added]")
    page.keyboard.press("m")
    expect(page.locator("#question")).to_be_focused()
    write(field, "First addition")
    group.get_by_role("button", name="Add and select option").click()
    round_trip(page)
    expect(added).to_have_count(1)
    first_id = added.get_attribute("id")
    group.get_by_role("button", name=re.compile("^Done:")).focus()
    page.keyboard.press("m")
    expect(page.locator("#question")).to_be_focused()
    expect(added.locator(".lf-pick")).to_have_attribute(
        "aria-keyshortcuts", re.compile(r"(^| )5($| )")
    )
    # A change to selection retains the added row, its parsed words and focus.
    added.evaluate("""option => {
        window.addedOption = option;
        window.addedWords = [...option.querySelector('.lf-option-words').childNodes];
    }""")
    added.locator(".lf-pick").focus()
    # Add-and-select records add then choose: undo the pick before its addition.
    page.keyboard.press("ControlOrMeta+z")
    round_trip(page)
    expect(added).not_to_have_attribute("selected", "")
    expect(added.locator(".lf-pick")).to_be_focused()
    assert added.evaluate("""option => option === window.addedOption &&
        [...option.querySelector('.lf-option-words').childNodes].every(
            (node, index) => node === window.addedWords[index])""")
    page.keyboard.press("ControlOrMeta+z")
    round_trip(page)
    expect(added).to_have_count(0)

    write(field, "Second addition")
    group.get_by_role("button", name="Add and select option").click()
    round_trip(page)
    expect(added).to_have_count(1)
    assert added.get_attribute("id") != first_id
    group.get_by_role("button", name=re.compile("^Done:")).focus()
    page.keyboard.press("m")
    expect(page.locator("#question")).to_be_focused()
    expect(added.locator(".lf-pick")).to_have_attribute(
        "aria-keyshortcuts", re.compile(r"(^| )6($| )")
    )
    expect_key_faces(group.locator(".lf-another > .lf-key-badge"), "3")
    expect(group.get_by_role("button", name=re.compile("^Done:"))).to_have_attribute(
        "aria-keyshortcuts", "4"
    )


def test_an_option_state_change_offers_no_card(browser, serve):
    page = open_page(browser, live_url(serve(QUESTION_PAGE)))
    stamp_page(
        serve.page_dir,
        QUESTION_PAGE.replace('id="job-mounts"', 'id="job-mounts" selected'),
        "Choose the mounts option",
    )
    wait_for_revision(page, 2)
    compare_with(page)
    expect(page.locator("#job-mounts")).to_have_attribute("data-lf-ins-block", "")
    change = page.locator('[data-lf-margin-for="job-mounts"] [data-lf-kinds~="change"]')
    expect(change).not_to_have_attribute("aria-controls", re.compile(".*"))


def test_option_controls_hold_presentation_without_replacing_authored_nodes(
    browser, serve
):
    """A choice presents its retained controls before delivery, including refusal. A
    group taken off the page and put back keeps every node its author wrote; its marks
    are drawn again, since leaving the document closes a widget's drawing."""
    page = open_page(browser, live_url(serve(SETTLED_PAGE)))
    page.locator("#transport .lf-settled").click()
    group = page.locator("#transport")
    strict = page.locator("#opt-strict")
    mark = strict.locator(".lf-pick")
    expect(mark).to_be_visible()
    page.evaluate(
        """async holder => {
          const option = holder.querySelector('#opt-strict');
          const control = option.querySelector('.lf-pick');
          window.optionGroup = holder;
          window.authoredOption = option;
          window.authoredTitle = option.querySelector('strong');
          window.optionControl = control;
          window.authoredHeld = () =>
            document.querySelector('#transport') === optionGroup &&
            optionGroup.querySelector('#opt-strict') === authoredOption &&
            authoredOption.querySelector('strong') === authoredTitle;
          window.optionIdentityHeld = () =>
            authoredHeld() &&
            authoredOption.querySelector('.lf-pick') === optionControl;
        }""",
        group.element_handle(),
    )

    held = []
    page.route("**/api/event", lambda route: held.append(route))
    strict.click()
    holding(page, held, 1, "the choice whose delivery is held")
    widget_preparation.application_presented.wait(page)
    expect(mark).to_have_attribute("aria-checked", "true")
    expect(mark).to_have_accessible_name(re.compile("^selected: "))
    assert "widget:transport:render" not in widget_preparation.presentation_pending(
        page
    )
    expect(strict).to_have_attribute("selected", "")
    assert page.evaluate("optionIdentityHeld()") is True
    expect(strict).to_contain_text("Tighter, but a session")

    attempt = held[0].request.post_data_json["attempt"]
    held[0].fulfill(
        status=200,
        json={
            "ok": False,
            "attempt": attempt,
            "error": "refused before append",
            "final": True,
        },
    )
    page.unroute("**/api/event")
    expect(page.locator("#opt-lax")).to_have_attribute("selected", "")
    expect(mark).to_have_attribute("aria-checked", "false")
    assert page.evaluate("optionIdentityHeld()") is True
    expect(strict).to_contain_text("Tighter, but a session")

    group.evaluate(
        """holder => {
          window.optionsReturn = [holder.parentNode, holder.nextSibling];
          holder.remove();
        }"""
    )
    page.evaluate(
        """() => {
          const [parent, next] = window.optionsReturn;
          parent.insertBefore(optionGroup, next);
        }"""
    )
    widget_preparation.application_presented.wait(page)
    assert page.evaluate("authoredHeld()") is True
    expect(mark).to_have_attribute("aria-checked", "false")
    expect(strict).to_contain_text("Tighter, but a session")


def test_question_addresses_are_screen_only_apparatus(browser, serve):
    """A question's key hints stay out of selected page words and off paper."""
    page = open_page(browser, serve(QUESTION_WITH_CONTEXT_PAGE))
    page.keyboard.press("m")
    badges = page.locator("#storage-options lf-option .lf-key-badge")
    expect_key_faces(badges, "1", "2")
    expect(badges.first).to_be_visible()

    selected = page.locator("#storage-options").evaluate(
        """group => {
          const range = document.createRange();
          range.selectNodeContents(group);
          const selection = getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          return selection.toString();
        }"""
    )
    assert "1" not in selected and "2" not in selected, (
        f"the question's binding digits came away with its authored words: {selected!r}"
    )
    assert badges.evaluate_all(
        "els => els.every(el => getComputedStyle(el).userSelect === 'none')"
    )

    page.emulate_media(media="print")
    expect(badges.first).to_be_hidden()


def test_a_card_group_taking_a_pick_reads_as_framed_cards(browser, serve):
    """The offer is the group's, made once, rather than a word written on every member.

    A group of titled options stands each option apart as a framed card, and the field
    for the user's own option is framed as they are: a set of alternatives at one size
    is what says a decision is waiting. Each card's generated mark stands in the state
    slot at its opening edge as an empty ring — the same slot the pick turns it into a
    compact header state in — because a user who has not hovered sees none of the
    frame's other promises: a blind drive can read the cards, find nothing that looks
    like a control, and choose only after a hover happens to shade one. Selection also
    keeps the quiet cell tint.

    The header state is measured before and after the pick because an absolute badge
    without reserved room can cover authored chips, and a badge whose room appears only
    once chosen moves the argument under the pointer."""
    page = open_page(browser, serve(REPLAYED_PAGE))
    edge = """el => { const s = getComputedStyle(el);
                      return s.borderTopStyle === 'none' ? 0 : parseFloat(s.borderTopWidth); }"""
    assert page.locator("#approach").evaluate(edge) == 0, (
        "the group draws its own edge around cards that each draw theirs"
    )
    assert page.locator("#opt-shim").evaluate(edge) > 0, (
        "a titled option draws no border, so the group's cards run together"
    )
    # The field for the user's own option stands last, framed as the cards are.
    assert page.locator("#approach .lf-another").evaluate(edge) > 0, (
        "the user's own option is not framed as the authored ones are"
    )

    option = page.locator("#opt-shim")
    mark = option.locator(".lf-pick")
    ring = mark.evaluate(
        """el => { const s = getComputedStyle(el, '::before');
                  const box = el.getBoundingClientRect(), card = el.closest('lf-option').getBoundingClientRect();
                  return {visibility: s.visibility, width: parseFloat(s.width),
                          atOpeningEdge: box.right <= card.right && box.top - card.top < 24}; }"""
    )
    assert ring["visibility"] == "visible" and ring["width"] > 0, (
        f"an untaken card draws no ring: {ring}"
    )
    assert ring["atOpeningEdge"], f"the ring is not in the card's state slot: {ring}"

    # And a user arriving by keyboard can see the exact card they landed on. Each
    # card's frame stays put, the question's external location band stands down, and
    # one inset ring belongs to the active card. A real Tab verifies the
    # keyboard route as well as the shared focus treatment.
    # Read as a style rather than a width, because `outline: none` leaves
    # outline-width computing to the initial `medium`: a box drawing no ring at all
    # still reports 3px.
    mark.focus()
    page.keyboard.press("Shift+Tab")
    page.keyboard.press("Tab")
    expect(page.locator("#approach-decision[data-lf-question]")).to_have_count(1)
    ring_on = """el => { const on = el.closest('lf-option');
                      const drawn = (e) => { const s = getComputedStyle(e);
                          return s.outlineStyle === 'none' ? 0 : parseFloat(s.outlineWidth); };
                          return [on.id, el.matches(':focus-visible'),
                                  drawn(on.closest('lf-options')), drawn(on), drawn(el),
                              getComputedStyle(on).backgroundColor
                                !== getComputedStyle(on.nextElementSibling).backgroundColor]; }"""
    on, held, decision_ring, card_ring, mark_ring, washed = mark.evaluate(ring_on)
    assert (on, held) == (
        "opt-shim",
        True,
    ), f"Tab did not land on the mark: {on} {held}"
    assert decision_ring == 0 and card_ring > 0 and mark_ring == 0, (
        f"the focus ring is on the wrong box: decision {decision_ring}, card {card_ring}, "
        f"mark {mark_ring}"
    )
    assert washed, "nothing says which cell the keyboard is on"
    badge = option.locator(".lf-key-badge")
    expect(badge).to_be_visible()

    page.evaluate("() => document.activeElement.blur()")
    before = option.bounding_box()
    option.click()
    expect(mark).to_have_accessible_name(re.compile("^selected: "))
    assert option.bounding_box() == before, "the selected header state resized its card"
    # The digit stands in the mark's place until the user leaves the question.
    page.locator("h1").click()
    expect(mark).to_have_css("opacity", "1")
    assert_selected_mark(mark)

    state = mark.bounding_box()
    title = option.locator("strong").bounding_box()
    assert before["x"] < state["x"], "the mark hangs outside the card"
    assert state["x"] + state["width"] <= title["x"], "the mark covers the option title"


@pytest.mark.parametrize("color_scheme", ["light", "dark"])
def test_an_open_option_ring_stays_visible_at_rest(browser, serve, color_scheme):
    """Every untaken option keeps a visible boundary before the user aims at it."""
    page = open_page(browser, serve(QUESTION_PAGE), color_scheme=color_scheme)
    readings = page.locator(
        'lf-option:not([selected]) .lf-pick[role="checkbox"]'
    ).evaluate_all(
        """marks => {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 1;
          const context = canvas.getContext('2d', {willReadFrequently: true});
          const rgb = color => {
            context.clearRect(0, 0, 1, 1);
            context.fillStyle = color;
            context.fillRect(0, 0, 1, 1);
            return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
          };
          const luminance = color => rgb(color)
            .map(channel => channel / 255)
            .map(channel => channel <= .04045
              ? channel / 12.92
              : ((channel + .055) / 1.055) ** 2.4)
            .reduce((sum, channel, index) =>
              sum + channel * [.2126, .7152, .0722][index], 0);
          const contrast = (a, b) => {
            const [light, dark] = [luminance(a), luminance(b)].sort((a, b) => b - a);
            return (light + .05) / (dark + .05);
          };
          return marks.map(mark => {
            const indicator = getComputedStyle(mark, '::before').borderTopColor;
            const option = mark.closest('lf-option');
            const background = getComputedStyle(option).backgroundColor;
            return {id: option.id, indicator, background,
                    contrast: contrast(indicator, background)};
          });
        }"""
    )
    assert readings, "the fixture contains no open option controls"
    assert all(reading["contrast"] >= 3 for reading in readings), readings


PICKED_REFERENCES_PAGE = leaf_page(
    "Picked references",
    """<h1>Follow-up</h1>
<lf-group id="live-q" label="What next?"><lf-options id="live">
  <lf-option id="live-ship" for="stall" selected>Ship with the resend.</lf-option>
  <lf-option id="live-hold" for="plan">Hold for the vendor.</lf-option>
</lf-options></lf-group>
<lf-group id="done-q" label="Which build?"><lf-options id="done" settled>
  <lf-option id="done-ship" for="stall" selected>The patched build.</lf-option>
  <lf-option id="done-hold" for="plan">The current build.</lf-option>
</lf-options></lf-group>
<section id="plan"><h2>Release plan</h2><p>Monday.</p></section>
<section id="stall"><h2>iOS reconnect stall</h2><p>One reconnect in about 40.</p>
</section>""",
)


@pytest.mark.parametrize("color_scheme", ["light", "dark"])
def test_a_picked_options_muted_words_stay_aa_under_the_pointer(
    browser, serve, color_scheme
):
    """A picked option's § reference is muted ink, which `tokens.css` holds at 4.5:1
    on every ground the layer paints; the pointer resting on the pick, in a live
    card or an opened settled group, leaves it there."""
    page = open_page(browser, serve(PICKED_REFERENCES_PAGE), color_scheme=color_scheme)
    page.locator("#done .lf-settled").click()
    contrast = """option => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d', {willReadFrequently: true});
      const rgb = color => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
      };
      const luminance = color => rgb(color)
        .map(channel => channel / 255)
        .map(channel => channel <= .04045
          ? channel / 12.92
          : ((channel + .055) / 1.055) ** 2.4)
        .reduce((sum, channel, index) =>
          sum + channel * [.2126, .7152, .0722][index], 0);
      const words = getComputedStyle(option.querySelector('.lf-ref')).color;
      const ground = getComputedStyle(option).backgroundColor;
      const [light, dark] = [luminance(words), luminance(ground)].sort((a, b) => b - a);
      return {words, ground, contrast: (light + .05) / (dark + .05)};
    }"""
    for option in ("#live-ship", "#done-ship"):
        target = page.locator(option)
        expect(target).to_have_attribute("selected", "")
        target.hover()
        reading = target.evaluate(contrast)
        assert reading["contrast"] >= 4.5, (option, reading)
    page.mouse.move(0, 0)


def test_each_shape_of_question_leads_with_its_heading_and_spaces_its_cells_alike(
    browser, serve, subtests
):
    """Each shape of question read on the one page that holds them all, with the
    picks last because they write the log."""
    page = open_page(browser, serve(QUESTION_SHAPES_PAGE))

    with subtests.test("a question leads with one authored heading"):
        # The question is document content above the answers, never generated group
        # chrome.
        #
        # Each shape of question is read on the one page that holds them all.
        for item, group, question in (
            ("cards-decision", "cards", "Where should a session live?"),
            ("rows-decision", "rows", "Which jobs are worth starting?"),
            ("done-decision", "done", "How do parallel sessions merge?"),
        ):
            heading = page.locator(f"#{item} > :is(h1, h2, h3, h4, h5, h6)")
            expect(heading).to_have_count(1)
            expect(heading).to_have_text(question)
            assert heading.evaluate(
                "el => el.getBoundingClientRect().bottom"
            ) < page.locator(f"#{group}").evaluate(
                "el => el.getBoundingClientRect().top"
            ), f"{group}'s answer control stands before its authored question"

    with subtests.test("option cells stand one gap apart and share a text column"):
        # Read over the option cells, the user's own and the full-width Done control.
        #
        # A live group lays its cells in one grid, and the grid's gap is the whole of
        # what separates a cell from the next. Two things follow for every option cell,
        # and the question was simply the child that had neither. A margin beside the
        # gap is a second way to say what the gap already says. Each option cell holds
        # its words off its edge at the column the group reserves, so one that opens on
        # the edge hangs out of the column its own neighbours share.
        #
        # Here rather than in the render check, on the line src/leaf/validation.md draws: a
        # property caused by a particular page belongs to the gate, which must report it
        # to that page's author, and one identical for every valid page belongs to the
        # suite. A live group is leaf's own theme — no authored page can make it
        # wrong. A reading in the gate had to find the control by fingerprint (a frame,
        # a clip, a stacked pair), and that fingerprint is worn by a board column, a
        # framed scroller, an authored row-gap and a framed `<details>`, none of which
        # is wrong; it also never saw the same defect written as `border-top` on the
        # lower cell. Asked here, of the widget itself, nothing correct is accused.
        #
        # Every child stands one gap from the next; option cells share a text column.
        # The authored options are the author's, the option the user writes is the
        # module's, the question and the Done press are the runtime's, and each arrived
        # carrying the spacing it wears standing alone.
        for group in ("cards", "rows"):
            cells = page.locator(f"#{group}").evaluate(
                r"""el => {
                     const px = (v) => parseFloat(v) || 0;
                     const flat = (n) => [...n.children].flatMap((c) => getComputedStyle(c).display === 'contents' ? flat(c) : [c]);
                     const kids = flat(el).filter((c) => c.checkVisibility());
                     return kids.map((c, i) => {
                       const s = getComputedStyle(c);
                       const r = c.getBoundingClientRect();
                       const next = kids[i + 1];
                       // The ground the user sees under the cell, which is not the same as
                       // what the cell declares: a cell that paints nothing shows the group's
                       // own, and that is how an unpicked option is filled.
                       const clear = (v) => !v || v === 'transparent'
                                || /rgba\(0,\s*0,\s*0,\s*0\)/.test(v);
                       // The field's words stand in its own box, which fills the cell.
                       const field = c.querySelector(':scope .lf-compose-field leaf-text');
                       const held = field && getComputedStyle(field);
                       return {
                         kind: c.tagName.toLowerCase(),
                         what: c.tagName.toLowerCase()
                                + (c.className ? '.' + c.className.trim().split(/\s+/)[0] : ''),
                         opens: field
                           ? Math.round(field.getBoundingClientRect().left - r.left
                               + px(held.paddingInlineStart) + px(held.borderInlineStartWidth))
                           : Math.round(px(s.paddingInlineStart) + px(s.borderInlineStartWidth)),
                         edge: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`,
                         ground: clear(s.backgroundColor)
                           ? getComputedStyle(el).backgroundColor : s.backgroundColor,
                         picked: c.hasAttribute('selected'),
                         gap: next
                           ? Math.round((next.getBoundingClientRect().top - r.bottom) * 10) / 10
                           : null,
                       };
                     });
                   }"""
            )
            assert len(cells) > 2, (
                f"a control of {len(cells)} cells proves little: {cells}"
            )

            # The grid's gap is the only space between cards. Names alone, and the field
            # that adds one, share an edge.
            gap = page.locator(f"#{group}").evaluate(
                "el => parseFloat(getComputedStyle(el).rowGap)"
            )
            # Done is a button of its own, apart from the option text column.
            done_cells = [c for c in cells if c["kind"] == "lf-options-done"]
            assert len(done_cells) <= 1
            if done_cells:
                assert cells[-1] is done_cells[0], "Done should close the group"
            option_cells = [c for c in cells if c["kind"] != "lf-options-done"]
            between = gap if group == "cards" else -1
            assert [c["gap"] for c in option_cells[:-1]] == pytest.approx(
                [between] * (len(option_cells) - 1), abs=0.5
            ), cells
            if done_cells:
                assert option_cells[-1]["gap"] == pytest.approx(gap, abs=0.5), cells

            bare = [c for c in option_cells if c["opens"] < 0.5]
            assert not bare, (
                f"cells of #{group} open on their edge while their neighbours hold off it: "
                f"{bare}"
            )

            # And they open at one column, which is the half a user sees first: a question can
            # hang a whole binding column left of the words it is a question about. Every cell,
            # the user's own among them: that cell holds the option they write when none of the
            # authored ones is the answer, so a cell drawn short of the column starts the one
            # box the group takes words in outside the run of boxes the group is. What is
            # compared is the cell, not the caret: a text box holds its words off its own frame,
            # which is the box's and no business of the group's.
            words = {c["opens"] for c in option_cells}
            assert len(words) == 1, (
                f"#{group}'s cells open at {sorted(words)}, so the question, its answers and "
                "the option the user writes read as more than one column"
            )

            # And the user's own option is framed and filled as an option nobody has picked
            # is, so it reads as one of the answers.
            face = [
                (c["ground"], c["edge"])
                for c in cells
                if "lf-another" in c["what"]
                or (c["kind"] == "lf-option" and not c["picked"])
            ]
            assert len(set(face)) == 1, f"#{group}'s field and options differ: {face}"

    with subtests.test(
        "a picked card wears its wash and a thin edge; multiple bare names show the checkbox only"
    ):
        # A picked card stands on `--lf-ok-wash` with a filled green mark, and its own 1px
        # edge turns green, thinner than the focus ring. A list of names that takes
        # several answers shows its picks in the filled green check alone, on neutral
        # `--lf-card` ground, and still takes the hover wash.
        for option in ("#c-redis", "#r-drill", "#r-rotate"):
            page.locator(f"{option} .lf-pick").click()
            expect(page.locator(option)).to_have_attribute("selected", "")
        # Keep hover labels clear of the pixels whose edge ink is measured.
        page.locator("h1").click()
        rendered(page)
        # The focus ink and the picked cell's ground, painted on a canvas, since they
        # compute in the oklab their steps are written in, not as rgb().
        ok, ground = page.evaluate(
            """() => {
                 const context = document.createElement('canvas')
                   .getContext('2d', {willReadFrequently: true});
                 const probe = document.body.appendChild(document.createElement('i'));
                 probe.style.color = 'var(--lf-ok)';
                 const paints = [
                   getComputedStyle(probe).color,
                   getComputedStyle(document.querySelector('#c-redis')).backgroundColor,
                 ];
                 probe.remove();
                 return paints.map(paint => {
                   context.fillStyle = paint;
                   context.fillRect(0, 0, 1, 1);
                   return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
                 });
               }"""
        )

        def distance(px, colour):
            return sum(abs(a - b) for a, b in zip(px, colour, strict=True))

        def ok_run(clip):
            shot = Image.open(BytesIO(page.screenshot(clip=clip))).convert("RGB")
            inked = [
                distance(px, ok) < distance(ground, ok) / 2 for px in rgb_pixels(shot)
            ]

            def edge_run(line):
                inward = line[3:]
                start = next((i for i, ink in enumerate(inward[:3]) if ink), None)
                if start is None:
                    return 0
                return len(list(itertools.takewhile(bool, inward[start:])))

            return edge_run(inked), edge_run(inked[::-1])

        def measure_edges(option):
            box = page.locator(option).bounding_box()
            mid_x = round(box["x"] + box["width"] / 2)
            clear_y = round(box["y"] + 4)
            top, bottom = ok_run(
                {"x": mid_x, "y": box["y"] - 4, "width": 1, "height": box["height"] + 8}
            )
            left, right = ok_run(
                {
                    "x": box["x"] - 4,
                    "y": clear_y,
                    "width": box["width"] + 8,
                    "height": 1,
                }
            )
            return top, bottom, left, right

        top, bottom, left, right = measure_edges("#c-redis")
        assert top == bottom == left == right == 1, (
            f"picked card #c-redis's edge isn't one green pixel: {(top, bottom, left, right)}"
        )
        assert page.locator("#c-redis").evaluate(
            "el => getComputedStyle(el).backgroundColor"
        ) == token_colour(page, "--lf-ok-wash")
        assert_selected_mark(page.locator("#c-redis .lf-pick"))
        card_ground = token_colour(page, "--lf-card")
        for option in ("#r-drill", "#r-rotate"):
            top, bottom, left, right = measure_edges(option)
            assert top == bottom == left == right == 0, (
                f"multiple bare row {option} drew a ring: {(top, bottom, left, right)}"
            )
            assert (
                page.locator(option).evaluate(
                    "el => getComputedStyle(el).backgroundColor"
                )
                == card_ground
            )
            assert_selected_mark(page.locator(f"{option} .lf-pick"))
        page.locator("#r-drill").hover()
        assert (
            page.locator("#r-drill").evaluate(
                "el => getComputedStyle(el).backgroundColor"
            )
            != card_ground
        ), "a hovered ticked multiple bare row should take the aim wash"
        page.mouse.move(0, 0)


def test_a_first_question_starts_at_the_pages_content_edge_even_in_a_live_sample(
    browser, serve
):
    """A question's heading begins at the edge of the frame that holds it."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "First Ask",
                """<lf-group id="page-ask" label="Choose the route"><h2 id="page-ask-h">Choose the route</h2>
<lf-options id="page-options"><lf-option id="page-route">Route A</lf-option></lf-options>
</lf-group>
<p id="between-asks">Context before another question.</p>
<lf-group id="later-ask" label="Choose the backup"><h2 id="later-ask-h">Choose the backup</h2>
  <lf-options id="later-options"><lf-option id="later-route">Route B</lf-option></lf-options>
</lf-group>
<div id="own-frame" style="padding: 24px; border: 1px solid; --lf-block-frame: 1">
  <lf-group id="framed-ask" label="Choose the route"><h2 id="framed-ask-h">Choose the route</h2>
    <lf-options id="framed-options"><lf-option id="framed-route">Route A</lf-option></lf-options>
  </lf-group>
</div>
<lf-sample id="sample" label="a first Ask">
  <template id="sample-page" data-sample>
    <lf-group id="sample-ask" label="Choose the route"><h2 id="sample-ask-h">Choose the route</h2>
      <lf-options id="sample-options"><lf-option id="sample-route">Route A</lf-option></lf-options>
    </lf-group>
  </template>
</lf-sample>""",
            )
        ),
    )

    for root in (page, page.frame_locator("#sample iframe")):
        gap = root.locator("main").evaluate(
            """main => {
                const heading = main.querySelector('lf-group > h2');
                return heading.getBoundingClientRect().top
                  - main.getBoundingClientRect().top
                  - parseFloat(getComputedStyle(main).paddingTop);
            }"""
        )
        assert abs(gap) < 1, f"the first question leaves {gap}px above its heading"

    framed_gap = page.locator("#own-frame").evaluate(
        """frame => {
            const heading = frame.querySelector('lf-group > h2');
            const style = getComputedStyle(frame);
            return heading.getBoundingClientRect().top
              - frame.getBoundingClientRect().top
              - parseFloat(style.borderTopWidth)
              - parseFloat(style.paddingTop);
        }"""
    )
    assert abs(framed_gap) < 1, (
        f"a framed question leaves {framed_gap}px above its heading"
    )
    later_gap = page.locator("#later-ask > h2").evaluate(
        """heading => heading.getBoundingClientRect().top
          - document.querySelector('#between-asks').getBoundingClientRect().bottom"""
    )
    assert abs(later_gap - 48) < 1, (
        f"a question later in the page keeps {later_gap}px rather than 48px above its heading"
    )


def edge_gaps(page, box, first, last):
    """The room between `box`'s padding and its `first` and `last` blocks."""
    return page.locator(box).evaluate(
        """(box, [first, last]) => {
            const outer = box.getBoundingClientRect();
            const style = getComputedStyle(box);
            const inset = (side) =>
              parseFloat(style[`border${side}Width`]) + parseFloat(style[`padding${side}`]);
            return {
              top: document.querySelector(first).getBoundingClientRect().top
                - outer.top - inset('Top'),
              bottom: outer.bottom - inset('Bottom')
                - document.querySelector(last).getBoundingClientRect().bottom,
            };
        }""",
        [first, last],
    )


def test_a_frame_trims_its_first_and_last_blocks(browser, serve):
    """A frame's first and last blocks stand at its padding: through a bare wrapper,
    between the grip and the Move controls a board card draws, and after the word a
    screen reader hears before a suggestion's words. A list of facts keeps its own
    spacing. In Chromium the folded suggestion keeps that word;
    `test_a_decided_change_folds_away_rather_than_vanishing[firefox_browser]` guards the
    fold that removes it."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Frame edges",
                """<div id="frame" style="padding: 24px; border: 1px solid; --lf-block-frame: 1">
  <section><p id="first">The first block.</p></section>
  <section><p id="last">The last block.</p></section>
</div>
<lf-board id="board">
  <lf-column id="col-a" label="Open">
    <lf-card id="card-a" label="Trim card"><p id="card-first">Lead.</p><p id="card-last">Tail.</p></lf-card>
  </lf-column>
  <lf-column id="col-b" label="Done"></lf-column>
</lf-board>
<lf-group id="facts-q" label="Pick"><h2 id="facts-h">Pick</h2>
<lf-options id="facts-opts">
  <lf-option id="facts-card" label="With facts">
    <dl class="lf-facts" id="opt-facts"><dt id="opt-dt">Latency</dt><dd>12 ms</dd><dt id="opt-dt2">Cost</dt><dd>Low</dd></dl>
    <p>Summary.</p>
  </lf-option>
</lf-options>
</lf-group>
<lf-suggestion id="sug">
  <lf-old><p id="old-p">Old copy.</p></lf-old>
  <lf-new><p id="new-p">New copy.</p></lf-new>
</lf-suggestion>""",
            )
        ),
    )

    expect(page.locator("#card-a > .lf-grip")).to_be_attached()
    expect(page.locator("#card-a > .lf-board-destinations")).to_be_attached()
    expect(page.locator("#sug lf-old > .lf-quiet")).to_be_attached()
    expect(page.locator("#sug lf-new > .lf-quiet")).to_be_attached()

    gaps = {
        "frame": edge_gaps(page, "#frame", "#first", "#last"),
        "card": edge_gaps(page, "#card-a", "#card-first", "#card-last"),
        "old": edge_gaps(page, "#sug lf-old", "#old-p", "#old-p"),
        "new": edge_gaps(page, "#sug lf-new", "#new-p", "#new-p"),
    }
    for name, edge in gaps.items():
        assert abs(edge["top"]) < 1 and abs(edge["bottom"]) < 1, (
            f"{name} leaves {edge} beside its edge blocks"
        )
    facts = edge_gaps(page, "#opt-facts", "#opt-dt", "#opt-dt2")
    assert abs(facts["top"]) < 1, facts
    second = page.locator("#opt-dt2").evaluate(
        "term => parseFloat(getComputedStyle(term).marginTop)"
    )
    assert second == pytest.approx(6, abs=0.5)


def test_a_grip_s_tooltip_leaves_its_card_as_it_was(browser, serve):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Hovered grip",
                """<lf-board id="board">
  <lf-column id="col-a" label="Open">
    <lf-card id="card-a" label="Report 1"><p id="card-first"><strong>Report 1</strong></p><p>The warden heard it.</p></lf-card>
  </lf-column>
</lf-board>""",
            )
        ),
    )
    boxes = """() => ["card-a", "card-first"].map(
      (id) => document.getElementById(id).getBoundingClientRect().toJSON())"""
    before = page.evaluate(boxes)
    page.locator("#card-a > .lf-grip").hover()
    expect(page.locator("#card-a > .lf-preview")).to_be_visible()
    assert page.evaluate(boxes) == before


def test_an_option_card_trims_its_paragraphs_and_spaces_its_reference(browser, serve):
    """An option card's first and last paragraphs stand at its padding, as in any frame,
    though its mark stands before them. Where the option names the block it is about,
    that block's reference is a line under the last paragraph, set apart from it by the
    paragraph's own margin."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Card edges",
                """<p id="queue-note">The queue backs up at noon.</p>
<lf-group id="pick" label="Which first?"><h2 id="pick-h">Which first?</h2>
<lf-options id="cards">
  <lf-option id="card" label="Cache"><p id="first">Keep the cache warm.</p><p id="last">One day.</p></lf-option>
  <lf-option id="about" label="Queue" for="queue-note"><strong>Queue</strong><p id="words">Drain the queue.</p></lf-option>
</lf-options>
</lf-group>""",
            )
        ),
    )
    reference = page.locator("#about > [part~='ref']")
    expect(reference).to_be_visible()
    gaps = edge_gaps(page, "#card", "#first", "#last")
    assert abs(gaps["top"]) < 1 and abs(gaps["bottom"]) < 1, (
        f"the card leaves {gaps} beside its first and last paragraphs"
    )
    apart = page.locator("#words").evaluate(
        """words => {
            const line = document.querySelector("#about > [part~='ref']");
            return {
              gap: line.getBoundingClientRect().top - words.getBoundingClientRect().bottom,
              margin: parseFloat(getComputedStyle(words).marginBlockEnd),
            };
        }"""
    )
    assert apart["gap"] >= apart["margin"] > 0, apart


WIDE_PROSE = (
    "Each alternative was measured against the same traffic and the same failover "
    "days, so the figures in the cards below compare directly with one another."
)
WIDE_QUESTION_PAGE = leaf_page(
    "Options on a wide page",
    f"""<div>
<h1>Where sessions live</h1>
<div id="layout">
<section id="body">
<lf-group id="cell-decision" label="Where should a session live?"><h2 id="cell-decision-h">Where should a session live?</h2>
<p>{WIDE_PROSE}</p>
<lf-options id="cell-cards" data-width="available">
  <lf-option id="cc-redis" label="Redis"><strong>Redis</strong> A store we already run.</lf-option>
  <lf-option id="cc-pg" label="Postgres"><strong>Postgres</strong> One fewer moving part.</lf-option>
</lf-options></lf-group>
<lf-group id="rows-decision" label="Which jobs are worth starting?"><h2 id="rows-decision-h">Which jobs are worth starting?</h2>
<p>{WIDE_PROSE}</p>
<lf-options id="cell-rows" multiple data-width="available">
  <lf-option id="cr-drill">A revocation drill</lf-option>
  <lf-option id="cr-rotate">Key rotation for the fallback cookie</lf-option>
</lf-options></lf-group>
</section>
<section id="aside"><p>Beside the argument.</p></section>
</div>
<lf-group id="page-decision" label="Who owns the migration?"><h2 id="page-decision-h">Who owns the migration?</h2>
<p>{WIDE_PROSE}</p>
<lf-options id="page-cards" data-width="available">
  <lf-option id="pc-platform" label="Platform"><strong>Platform</strong> They run the store.</lf-option>
  <lf-option id="pc-accounts" label="Accounts"><strong>Accounts</strong> They own the table.</lf-option>
</lf-options></lf-group></div>
""",
    head=regions_side_by_side("layout", "2fr 1fr"),
    layout="workspace",
)


def test_a_group_on_a_wide_page_draws_its_cells_to_its_own_edge(browser, serve):
    """A group's cells take the group's width, so on a page wider than the column every
    cell, with the frame that bounds it, reaches the group's edge, however
    wide the box the page stands the group in. Declared a group of members instead, it
    would pass the measure through: the group would take the grid cell's or the page's
    whole width while each option stopped at the measure, so every option would end short
    of the group's right edge, over an empty strip.

    In a grid cell and straight on a wide page, for titled options and bare names."""
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    page = open_page(browser, serve(WIDE_QUESTION_PAGE), context=context)
    readings = page.evaluate(
        """() => ['cell-cards', 'cell-rows', 'page-cards'].map((id) => {
          const group = document.getElementById(id);
          const box = group.getBoundingClientRect();
          const inner = box.right - parseFloat(getComputedStyle(group).borderRightWidth);
          const flat = (n) => [...n.children].flatMap((c) => getComputedStyle(c).display === 'contents' ? flat(c) : [c]);
          // Done is a button, as wide as its word.
          const cells = flat(group).filter(
            (cell) => cell.checkVisibility() && cell.localName !== 'lf-options-done');
          const prose = group.closest('lf-group').querySelector(':scope > p');
          return {
            id,
            frame: box.width,
            holder: group.parentElement.getBoundingClientRect().width,
            prose: prose ? prose.getBoundingClientRect().width : null,
            cells: cells.map((cell) => {
              return {
                what: cell.id || cell.className || cell.tagName.toLowerCase(),
                short: inner - cell.getBoundingClientRect().right,
                edge: parseFloat(getComputedStyle(cell).borderTopWidth),
              };
            }),
          };
        })"""
    )
    for group in readings:
        # The premise: the frame the group stands in is wider than the measure, which
        # is the only place the two readings of a group can differ.
        assert group["holder"] > group["prose"] + 100, group
        assert len(group["cells"]) == 3, group
        assert all(cell["edge"] > 0 for cell in group["cells"]), group
        short = [cell for cell in group["cells"] if abs(cell["short"]) > 0.5]
        assert not short, f"#{group['id']}'s cells stop short of its edge: {short}"


def test_a_quoted_widget_exhibits_without_taking_input(browser, serve):
    """A sample is a mention, not a use. The exhibited widgets render at full
    fidelity — that is the whole point of showing one — but wire nothing that
    would carry the user's edits back, so an example decision can't be
    answered and an example board can't be dragged. The unquoted copies on the
    same page are the control: they prove the affordances are missing because
    the sample suppressed them, not because the upgrade failed.

    Presentation and view state are not input, so they still run: a quoted
    settled group collapses like any other."""
    url = serve(SAMPLE_PAGE)
    # The rule stands at the log's own door as well as in the browser's controller, so
    # the state a quoted widget would reconcile cannot be written in the first place.
    # Any sender reaches that door; this one is the CLI's side of it.
    with pytest.raises(events_model.EventRefused) as refused:
        append_command(
            serve.page_dir,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": "quoted-suggestion",
                "verb": "decide",
                "detail": {"outcome": "accept"},
                "answered": True,
            },
        )
    assert refused_on(refused.value).code == "quoted-widget"
    page = open_page(browser, url)
    assert page.locator(".lf-error").count() == 0

    # The exhibit rendered: the frame's note, the theme's "quoted", and cards with real
    # size. The sample's label is its name, which nothing draws.
    assert (
        page.locator("#spec").evaluate("el => getComputedStyle(el, '::before').content")
        == '"quoted"'
    )
    assert page.locator("#quoted-group lf-option").count() == 2
    assert (
        page.locator("#quoted-group lf-option").first.evaluate(
            "el => Math.round(el.getBoundingClientRect().height)"
        )
        > 20
    )

    # …but takes nothing back. Nothing selectable: no grips, and no mark wearing
    # the checkbox role — an unpicked quoted card carries no mark at all. A click
    # chooses nothing either (the choose path sets `selected` before it sends, so a
    # pick would show here).
    assert page.locator('#quoted-group .lf-pick[role="checkbox"]').count() == 0
    assert page.locator("#quoted-board .lf-grip").count() == 0
    # Nor a cell to write another option in: an exhibited question takes no answer of
    # either kind, and a box is the one that would have looked answerable.
    assert page.locator("#quoted-group .lf-another").count() == 0
    page.locator("#q-shim").click()
    assert page.locator("#quoted-group lf-option[selected]").count() == 0

    # The document's own state still reads: the settled group's authored pick
    # wears its mark, with nothing to press.
    assert page.locator('#quoted-settled .lf-pick[role="img"]').count() == 1

    # So a quoted suggestion stands as the page wrote it, the old words and the proposed
    # ones both, with nothing to settle it with. It is not the Leaf menu's to count
    # or Accept all's to decide either.
    expect(page.locator("#quoted-suggestion")).not_to_have_attribute(
        "data-lf-state", re.compile(".")
    )
    expect(page.locator("#quoted-suggestion lf-old")).to_be_visible()
    expect(page.locator("#quoted-suggestion lf-new")).to_be_visible()
    assert suggestion_control(page, "quoted-suggestion", visible=False).count() == 0
    accept_all = panel_control(page, "blanket:accept")
    expect(accept_all).to_contain_text("1")
    page.locator(".lf-fp-leaf").click()
    expect_panel_offers(page, "blanket:accept")

    # The control: the same markup unquoted wires all of it.
    assert page.locator('#live-group .lf-pick[role="checkbox"]').count() == 2
    assert page.locator("#live-board .lf-grip").count() == 1
    assert suggestion_control(page, "live-suggestion", visible=False).count() == 2

    # Nor in paint or live-state layout, which is the theme's own half of the promise
    # rather than the module's. The hand and the mark's column are both withheld by affordance rules excluding what stands inside a
    # painted exhibit (data-lf-exhibit), so a rule that lost its exclusion shows here
    # while every handler stays unwired. The live pair is the control — without it a
    # theme that had stopped drawing the offer at all would read exactly like one that
    # withholds it.
    offer = """el => { const cs = getComputedStyle(el);
        const pick = el.querySelector('.lf-pick');
        const ps = pick && getComputedStyle(pick);
        return { cursor: cs.cursor, box: cs.borderTopWidth,
                 stateRoom: !ps || ps.float === 'none' ? 0
                   : pick.getBoundingClientRect().width
                     + parseFloat(ps.marginInlineStart) + parseFloat(ps.marginInlineEnd) }; }"""
    quoted_card, live_card = (
        page.locator(sel).evaluate(offer) for sel in ("#q-shim", "#l-shim")
    )
    assert live_card["cursor"] == "pointer", (
        "the live card makes no offer either, so the exhibit's missing one says "
        f"nothing: {live_card}"
    )
    assert quoted_card["cursor"] != "pointer", (
        f"a quoted card invites the pointer: {quoted_card['cursor']}"
    )
    # A card that takes a press holds a column for its mark. A quoted one draws no
    # mark, so its title keeps that room.
    assert quoted_card["stateRoom"] == 0 and live_card["stateRoom"] > 0, (
        "the exhibit reserves the live card's mark column: "
        f"{quoted_card['stateRoom']} vs {live_card['stateRoom']}"
    )

    # And under the pointer: a live option answers with a wash, titled or a name alone.
    #
    # The live twin goes first, and is both the control and the edge the quoted read is
    # anchored on. Its rest value is read while the pointer is on the other one, and the
    # exhibit's while the pointer is on the live one — an absence has no edge of its own,
    # so each is read across the gesture that would have produced it.
    prop = "background-color"
    css = f"el => getComputedStyle(el).getPropertyValue({prop!r})"
    for quiet, live, form in (
        ("#q-shim", "#l-shim", "card"),
        ("#q-row-keep", "#l-row-keep", "row"),
    ):
        live_rest = page.locator(live).evaluate(css)
        page.locator(live).hover()
        expect(page.locator(live)).not_to_have_css(prop, live_rest)
        quiet_rest = page.locator(quiet).evaluate(css)
        page.locator(quiet).hover()
        expect(page.locator(live)).to_have_css(prop, live_rest)
        assert page.locator(quiet).evaluate(css) == quiet_rest, (
            f"a quoted {form} answers the pointer: "
            f"{page.locator(quiet).evaluate(css)} against {quiet_rest} at rest"
        )

    # View state still runs inside a sample: the settled group collapsed.
    assert page.locator("#quoted-settled lf-option:visible").count() == 0
    page.locator("#quoted-settled .lf-settled").click()
    assert page.locator("#quoted-settled lf-option:visible").count() == 3

    # Standalone cards also answer with a wash, while quoted cards remain inert. A
    # chosen card keeps its picked ground under the pointer, live or quoted, since a
    # wash over it would take its muted words below AA. Both keep their geometry.
    page.locator("#live-settled .lf-settled").click()
    page.locator("#l-bearer").scroll_into_view_if_needed()
    # Scrolling can put this card beneath the previous hover's pointer.
    page.mouse.move(0, 0)
    live_box = page.locator("#l-bearer").bounding_box()
    live_rest = page.locator("#l-bearer").evaluate(css)
    page.locator("#l-bearer").hover()
    expect(page.locator("#l-bearer")).not_to_have_css(prop, live_rest)
    assert page.locator("#l-bearer").bounding_box() == live_box
    quiet_rest = page.locator("#q-bearer").evaluate(css)
    page.locator("#q-bearer").hover()
    expect(page.locator("#l-bearer")).to_have_css(prop, live_rest)
    assert page.locator("#q-bearer").evaluate(css) == quiet_rest, (
        f"a quoted plain card answers the pointer: "
        f"{page.locator('#q-bearer').evaluate(css)} against {quiet_rest} at rest"
    )
    for chosen in ("#l-lax", "#q-lax"):
        page.locator(chosen).scroll_into_view_if_needed()
        page.mouse.move(0, 0)
        box = page.locator(chosen).bounding_box()
        rest = page.locator(chosen).evaluate(css)
        page.locator(chosen).hover()
        assert page.locator(chosen).evaluate(css) == rest, chosen
        assert page.locator(chosen).bounding_box() == box, chosen


def test_one_band_says_where_the_user_is_located(browser, serve):
    """The user's band is drawn once, on the exact option being worked.

    The question retains its semantic `data-lf-question` stamp without drawing an
    enclosing frame around the options. The active option carries keyboard focus instead;
    each card's permanent frame does not change."""
    page = open_page(browser, serve(QUESTION_WITH_CONTEXT_PAGE))
    mark = page.locator("#storage-evict .lf-pick")
    mark.focus()
    page.keyboard.press("Shift+Tab")
    page.keyboard.press("Tab")
    expect(page.locator("#storage-decision[data-lf-question]")).to_have_count(1)
    drawn = """el => { const s = getComputedStyle(el);
                       return s.outlineStyle === 'none' ? 0 : parseFloat(s.outlineWidth); }"""
    rendered(page)
    assert page.locator("#storage-decision").evaluate(RING)[0] == "none"
    group = page.locator("#storage-options")
    assert group.evaluate(
        "el => Boolean(el.querySelector('lf-option .lf-pick:focus-visible'))"
    ), "the keyboard is not on the group's own mark, so this reads nothing"
    assert group.evaluate(drawn) == 0
    assert page.locator("#storage-evict").evaluate(drawn) > 0, (
        "the focused option draws no keyboard band"
    )
    assert (
        page.locator("#storage-evict").evaluate(
            "el => parseFloat(getComputedStyle(el).borderTopWidth)"
        )
        > 0
    ), "moving focus removed the card's permanent frame"


def test_a_pick_draws_no_frame_round_the_group(browser, serve):
    """Pending state does not become a transient border around options.

    The projection still carries `data-lf-user-override`; the selected option's check, edge
    and tint show the choice, and the group stays unframed.
    """
    page = open_page(browser, serve(SAMPLE_PAGE))
    group = page.locator("#live-rows")
    frame = "el => [getComputedStyle(el).border, getComputedStyle(el).outlineStyle]"
    before = group.evaluate(frame)
    assert before[0].startswith("0px"), f"the group draws a frame: {before}"
    mark = page.locator("#l-row-drop .lf-pick")
    mark.click()
    expect(group).to_have_attribute("data-lf-user-override", "1")
    expect(page.locator("#l-row-drop")).to_have_attribute("selected", "")
    assert group.evaluate(frame) == before


def test_a_group_of_bare_labels_reads_as_a_question_about_the_page(browser, serve):
    """One page carries a question whose options are names alone and one whose options are
    titled, and both lay out as full-width cards down the page.

    Two things the lint cannot see. A resting mark shows no word, because an offer states
    nothing a user could disagree with, and a picked option keeps a compact check without
    a visible status caption.
    (`multiple` draws boxes, because that shape is what says several
    answers may stand.) A row's name is
    what the author wrote in it: the mark that lands inside the row once it is picked is
    the page speaking (`says`) and must stay out of the row's own name (`wrote`), or a
    question answered reads its answer back as part of what was asked."""
    page = open_page(browser, serve(QUESTION_PAGE))

    # One row per option where nothing lays the group across, so the group is a list
    # whatever the options hold: every option spans the group, and so does the field.
    one_per_row = """el => {
      const s = getComputedStyle(el);
      const inner = el.getBoundingClientRect().width
        - parseFloat(s.borderLeftWidth) - parseFloat(s.borderRightWidth);
      const flat = (n) => [...n.children].flatMap((c) => getComputedStyle(c).display === 'contents' ? flat(c) : [c]);
      // Done is a button, as wide as its word.
      const cells = flat(el).filter(
        (c) => c.checkVisibility() && c.localName !== 'lf-options-done');
      return cells.length > 2
        && cells.every((c) => Math.abs(c.getBoundingClientRect().width - inner) < 0.5);
    }"""
    assert page.locator("#jobs").evaluate(one_per_row)
    assert page.locator("#bracket").evaluate(one_per_row)

    # A live group shows each option's bounds at rest, whatever it holds. A name with no
    # box of its own would show one only as the hover wash, which arrives after the user
    # has already had to guess where to aim.
    edge = """el => { const s = getComputedStyle(el);
                      return s.borderTopStyle === 'none' ? 0 : parseFloat(s.borderTopWidth); }"""
    assert page.locator("#job-heater").evaluate(edge) > 0, (
        "a name alone draws no box, so its bounds show only under the pointer"
    )

    # The block a row is about, reachable as a link and named by the block's own words
    # rather than its id; after § the kind word ("section") would say nothing. Pointing
    # at it previews the block, so it carries no tooltip of the platform's beside that.
    ref = page.locator("#job-mounts .lf-ref")
    expect(ref).to_have_text("§ The mounts")
    assert ref.get_attribute("href") == "#sec-mounts"
    assert ref.get_attribute("title") is None
    ref.hover()
    preview = page.locator(".lf-preview")
    expect(preview.locator(".lf-preview-name")).to_have_text("The mounts")
    expect(preview.locator(".lf-place-text")).to_have_text(
        "Plastic, and one came down in January."
    )
    page.mouse.move(0, 0)
    assert page.locator("#job-camera .lf-ref").count() == 0

    # No mark says its word, which is its accessible name.
    text = "el => el.textContent"
    dot = "el => getComputedStyle(el, '::before').visibility"
    assert page.locator("#job-mounts .lf-pick").evaluate(text) == ""
    assert page.locator("#br-steel .lf-pick").evaluate(text) == ""
    assert page.locator("#job-mounts .lf-pick").evaluate(dot) == "visible"
    assert page.locator("#br-steel .lf-pick").evaluate(dot) == "visible"

    page.locator("#br-steel").click()
    expect(page.locator("#br-steel .lf-pick")).to_have_accessible_name(
        re.compile("^selected: ")
    )
    mark = page.locator("#br-steel .lf-pick")
    page.locator("h1").click()
    expect(mark).to_have_css("opacity", "1")
    assert_selected_mark(mark)

    page.locator("#job-heater").click()
    expect(page.locator("#job-heater[selected]")).to_have_count(1)
    expect(page.locator("#job-heater .lf-pick")).to_have_accessible_name(
        re.compile("^selected: ")
    )
    assert page.locator("#job-heater .lf-pick").evaluate(text) == ""
    # The control's accessible name carries the state and the authored option label,
    # which leaves out the row's tag chip ("reversible") as every name does; no visible
    # status caption is added to the row.
    assert (
        page.locator("#job-heater .lf-pick").get_attribute("aria-label")
        == "selected: Heat the bird bath, 2 of 3"
    )


def test_a_group_marks_its_arity_and_its_rows_keep_their_column_and_words(
    browser, serve, subtests
):
    """What a question's marks and rows state at rest, read on one page, and the
    mark under its own press, last because that press writes the log."""
    page = open_page(browser, serve(QUESTION_PAGE))

    with subtests.test("a group says how many of it the user may take"):
        # How many a group takes is the one thing about it a user has to know before
        # pressing anything. A `multiple` group drawing the identical circles a
        # single-pick group draws — the shape every platform uses for "one of these" —
        # would make the two questions pixel-for-pixel the same, and the only thing to
        # distinguish them the author remembering to say so in prose. A user who took
        # the marks at their word would pick once and expect the next click to replace
        # it.
        #
        # So the mark carries the arity, in both of the registers one control has: its
        # corner is round for one and square for any, and its word is "choose one" or
        # "choose any" for a user who gets no corner. The corner is read as a fraction
        # of the mark's own box, because the two are computed in different units (a
        # circle is stated as a percentage of a box whose size is stated in px) and the
        # question is the shape rather than either number. What is pinned is that they
        # differ and that the single-pick one is a full round — a threshold between them
        # would be this design's 3px corner written down a second time, free to disagree
        # with it.
        #
        # Arity is not the form, which is why the contrast is card against card.
        # `multiple` is orthogonal to whether the options are titled, so a titled group
        # asking "which of these" still needs empty squares the user can count. A
        # single-choice titled group can leave its radio unpainted because the joined
        # card structure already makes each answer a target; the missing circle is
        # therefore a statement about form and arity together, not a forgotten selector.
        #
        # And the shape is paint inside a box that does not change, so neither arity is
        # a pixel wider than the other and every room already reserved still covers.
        corner = """el => { const s = getComputedStyle(el, '::before');
                            const r = s.borderTopLeftRadius;
                            return r.endsWith('%') ? parseFloat(r) / 100
                                                   : parseFloat(r) / parseFloat(s.width); }"""
        one = page.locator("#br-steel .lf-pick").evaluate(corner)
        many = page.locator("#tl-clamp .lf-pick").evaluate(corner)
        assert one == 0.5, (
            "a group taking one option draws something other than a circle"
        )
        assert many < one, (
            "a group taking more than one draws the circle that means 'one of these', so "
            "nothing on the page says the user may take a second"
        )
        # Not the list form's rule wearing a card's clothes: the row group agrees with the
        # card group it shares an arity with, against the card group it shares a form with.
        assert page.locator("#job-mounts .lf-pick").evaluate(corner) == many
        # A card taking several answers keeps every empty square: each is that option's own
        # state and together they say how many remain available. A titled card taking one
        # answer keeps the same semantic control but leaves its circle unpainted at rest; its
        # group frame, divisions, pointer and aim wash already state where the answer can go.
        dot = "el => getComputedStyle(el, '::before').visibility"
        assert page.locator("#tl-clamp .lf-pick").evaluate(dot) == "visible", (
            "a card group asking 'which of these' draws no empty boxes, so the user has "
            "nothing to count and no sign a second pick is on offer"
        )
        assert page.locator("#br-steel .lf-pick").evaluate(dot) == "visible", (
            "a single-choice titled card hides its empty ring, so a user who has not "
            "hovered sees nothing on it that looks like a control"
        )
        # Paint, not metrics: the open controls occupy the same header slot in both arities.
        # The single-choice ring is hidden, not removed, so keyboard focus and a later state
        # use the same coordinate without moving the card.
        box = "el => { const b = el.getBoundingClientRect(); return [b.width, b.height]; }"
        assert page.locator("#tl-clamp .lf-pick").evaluate(box) == page.locator(
            "#br-steel .lf-pick"
        ).evaluate(box), "the shape that says arity took room from the option beside it"
        # The same statement for a user who gets no shape. A corner is paint, so all a
        # screen reader has of a mark is its word, and while that word was "choose" in both
        # arities the pixels above were the page's only account of how many it takes — which
        # is to say, no account at all for anyone listening. Read off the offer rather than
        # the pick: the offer is the state the user is in while the question is still open,
        # which is when knowing costs them a wasted press.
        named = "el => el.getAttribute('aria-label')"
        assert (
            page.locator("#br-steel .lf-pick").evaluate(named)
            == "choose one: Steel, 1 of 2"
        )
        assert (
            page.locator("#tl-clamp .lf-pick").evaluate(named)
            == "choose any: Bar clamp, 1 of 2"
        )

    with subtests.test("every row hangs its mark at the same column"):
        # A row's dot is both the list's statement that it takes a pick and the target
        # of the press that makes one, and it says the first of those by standing in a
        # column with the others. Twice it did not. Laid out as flex items the row's
        # free space had to be handed to whichever part of the apparatus came first, so
        # the column was a fact about the `for` reference and a row with no block to
        # name parked its mark wherever its label ended. And a chip an option says
        # (`risk`) went in last of all, past the mark. `#jobs` carries both against rows
        # that carry neither, which is where either reads worst — rows lined up and one
        # hanging mid-sentence — and a group of rows naming nothing is what the shipped
        # examples haven't got, which is why the form shipped the first way.
        #
        # The column is the row's leading edge, which is a change from the line's end
        # and the reason is distance rather than alignment: both ends give a straight
        # column, and the trailing one put it as far from the words it answers for as
        # the row is wide — ~620px in a full-width group, so reading a row and reading
        # whether it was taken were two separate looks. It is also the side a card's
        # mark has always stood on, so the widget now asks its question one way in both
        # forms.
        #
        # The mark stands out of flow in a column the group reserves, not in a cell of
        # the row's own table, and that is what makes the column a column: a cell takes
        # its width from what its row happens to hold, so a row naming no block comes
        # out eight pixels off its neighbours and carries whatever stands beside it
        # along. At the line's end that raggedness was the marks'; at the line's start
        # it would be the labels', which is the edge the user actually runs their eye
        # down.
        # Where the ring is painted, and where the row's first authored word is, both against
        # the group. Read as a pair because either alone can be satisfied by the wrong thing:
        # a constant column proves nothing if it is past the words, and being left of the
        # words proves nothing if each row picks its own place.
        read = """() => {
                    const group = document.querySelector('#jobs').getBoundingClientRect();
                    return [...document.querySelectorAll('#jobs lf-option')].map((o) => {
                      const mark = o.querySelector('.lf-pick');
                      const walk = document.createTreeWalker(o, NodeFilter.SHOW_TEXT);
                      let node = walk.nextNode();
                      while (node && (!node.data.trim()
                             || node.parentElement.closest('[data-lf-gen], [data-lf-authored]')
                                  ?.hasAttribute('data-lf-gen')))
                        node = walk.nextNode();
                      const range = document.createRange();
                      range.setStart(node, 0); range.setEnd(node, 1);
                      return [Math.round(mark.getBoundingClientRect().left - group.left),
                              Math.round(range.getBoundingClientRect().left - group.left)];
                    });
                  }"""
        seen = page.evaluate(read)
        columns = {mark for mark, _word in seen}
        assert len(columns) == 1, (
            f"a row's mark hangs where its own row put it rather than in one column the "
            f"user can aim down: {seen}"
        )
        assert all(mark < word for mark, word in seen), (
            f"a row's mark stands past the words it answers for: {seen}"
        )

    with subtests.test("a row label keeps the spacing it was written with"):
        # A row is a line of prose with apparatus after it, and the prose is the
        # author's: what it says between two words is a space, and the page owes them
        # that space and no other. Laid out as flex items it would owe them whatever
        # the row's own `gap` was, because every stretch of a label becomes an item of
        # its own and a flex item's edge whitespace is trimmed — `Replace the
        # <code>M8</code> mounts` would come out with 8px either side of the code and
        # without the space that was written there, and zeroing the gap would take the
        # space away without giving it back. So the room between the last word and the
        # code it runs into is read against the space itself: that the space is on the
        # screen at all, and that nothing else is standing in for it.
        room = """() => {
                    const code = document.querySelector('#job-mounts code');
                    const prev = code.previousSibling;
                    const text = prev.nodeType === 3 ? prev : prev.firstChild;   // "Replace the "
                    const range = (from, to) => {
                      const r = document.createRange();
                      r.setStart(text, from); r.setEnd(text, to);
                      return r.getBoundingClientRect();
                    };
                    const word = range(0, text.data.length - 1);
                    const space = range(text.data.length - 1, text.data.length);
                    return [space.width, code.getBoundingClientRect().left - word.right];
                  }"""
        space, gap = page.evaluate(room)
        assert space > 1, "the space the label was written with is not on the screen"
        assert abs(gap - space) < 0.5, (
            f"{gap}px of room where the label asked for {space}px"
        )

    with subtests.test("a chip an option says stands with the rest of its words"):
        # A chip is the page's words and the apparatus around it is the module's, so the
        # user — and the file's reading of that same version — find the chip inside the
        # row's own words rather than out among the row's machinery. A chip is
        # authored markup, written before the title, so it lands there by construction,
        # and this holds the outcome.
        #
        # The mark leads the row and the `for` reference ends it, so the words are what
        # stands between them, and the chip is read against both edges rather than
        # against whichever one the apparatus happened to be on.
        chip = page.locator("#job-heater small.lf-tag")
        expect(chip).to_have_text("reversible")
        ref = page.locator("#job-heater .lf-ref").bounding_box()
        mark = page.locator("#job-heater .lf-pick").bounding_box()
        assert mark["x"] < chip.bounding_box()["x"] < ref["x"], (
            "the chip stands outside the row's own words rather than among them"
        )

    with subtests.test("a row holds its mark still under its own press"):
        # The mark is what the press is aimed at, so it is the last thing on the page
        # that may move when the press lands — and the word it gains is exactly what
        # would move it. The room for that word is held from the start, which is what
        # keeps the § reference beside it still; the dot inside had no such guarantee,
        # because it was centred in a box whose height was the word's, so a mark that
        # gained one lifted its own dot 3.4px out from under the pointer that had just
        # pressed it. Out of flow, over the row's own height, the dot stands where it
        # stood, though the press gives the row its digit and the mark's box the row's
        # height.
        mark = page.locator("#job-heater .lf-pick")
        dot = """el => { const {x, y, width} = el.getBoundingClientRect();
                         return [x, y + parseFloat(getComputedStyle(el).paddingTop), width]; }"""
        before = mark.evaluate(dot)
        page.locator("#job-heater").click()
        expect(mark).to_have_accessible_name(re.compile("^selected: "))
        assert mark.evaluate(dot) == pytest.approx(before, abs=0.1), (
            "the press moved the mark it landed on"
        )


def test_a_nested_question_keeps_its_own_arity_and_commands(browser, serve, subtests):
    """A question inside another question's option answers for itself, in the shape
    of its marks and in its keys, the key's pick last because it writes the log."""
    page = open_page(browser, serve(NESTED_QUESTION_PAGE))

    with subtests.test("a question inside an option keeps its own arity"):
        # An option's content model is prose, so a question nests inside another
        # question's option — the theme's argument-row form lists `lf-options` among the
        # block content it lays out. The arity a mark wears has to be its own group's,
        # and the shape that says so is one an enclosing group could hand down: written
        # as an inherited value, "which of these" on the outside would have made "which
        # one" on the inside draw squares, and the user would be told they may take both
        # of two answers that replace each other.
        #
        # So each group reaches only as far as the options it owns. This is what stops
        # that being an argument: a descendant selector here would pass every other test
        # on this page and fail only where two questions stand inside one another.
        corner = """el => { const s = getComputedStyle(el, '::before');
                            const r = s.borderTopLeftRadius;
                            return r.endsWith('%') ? parseFloat(r) / 100
                                                   : parseFloat(r) / parseFloat(s.width); }"""
        assert page.locator("#in-now .lf-pick").evaluate(corner) == 0.5, (
            "a single-pick question took the arity of the question it is nested in, so it "
            "offers a set where only one answer will stand"
        )
        # And the outer group's own marks are unaffected by the group standing inside one of
        # its options: the mark on #out-drill is the outer question's, not the inner one's.
        assert page.locator("#out-drill > .lf-pick").evaluate(corner) < 0.5
        assert page.locator("#out-keys > .lf-pick").evaluate(corner) < 0.5

    with subtests.test("a nested question's commands belong only to it"):
        # A question projects commands from its answer source, but containment alone
        # does not confer ownership: a second question may stand inside an option as
        # evidence.
        #
        # The outer question must therefore expose only its two choices. Otherwise
        # both numbered command sets collide when the user navigates there, and the
        # inner question either breaks the key routes or lends its answers to the wrong
        # question.
        page.keyboard.press("m")
        expect(page.locator("#outer-decision")).to_be_focused()
        outer_hints = page.locator(
            "#out-drill > .lf-key-badge, #out-keys > .lf-key-badge"
        )
        expect_key_faces(outer_hints, "1", "2")
        expect(outer_hints.first).to_be_visible()
        expect(page.locator("#inner lf-option > .lf-key-badge").first).to_be_hidden()
        page.keyboard.press("2")
        expect(page.locator("#out-keys")).to_have_attribute("selected", "")
        expect(page.locator("#inner lf-option[selected]")).to_have_count(0)


def test_a_groups_done_key_presses_its_own_done(browser, serve):
    """A group's view holds its options, so a group nested in one of them draws its
    own Done ahead of the outer group's. The outer group's Done key finishes the outer
    question and leaves the nested one open."""
    page = open_page(
        browser,
        serve(
            NESTED_QUESTION_PAGE.replace(
                '<lf-options id="inner">', '<lf-options id="inner" multiple>'
            )
        ),
    )
    page.keyboard.press("m")
    expect(page.locator("#outer-decision")).to_be_focused()
    page.keyboard.press("2")
    expect(page.locator("#out-keys")).to_have_attribute("selected", "")
    round_trip(page)
    own = "#outer > lf-options-done"
    outer_done, inner_done = (
        page.locator(f"{own} .lf-done"),
        page.locator("#inner .lf-done"),
    )
    page.keyboard.press(
        page.locator(f"{own} .lf-key-badge").get_attribute("data-lf-key-face")
    )
    round_trip(page)
    expect(outer_done).to_have_attribute("aria-pressed", "true")
    expect(inner_done).to_have_attribute("aria-pressed", "false")


def test_a_nested_questions_pick_is_not_part_of_its_outers_record(browser, serve):
    """Attribute records are sets owned by one recorded widget. A chosen option in a
    nested question must not enter the outer question's authored state, or an outer log
    choice that exactly matches its markup is falsely painted as awaiting the author."""
    nested_choices = NESTED_QUESTION_PAGE.replace(
        '<lf-option id="out-drill"', '<lf-option id="out-drill" selected'
    ).replace('<lf-option id="in-now"', '<lf-option id="in-now" selected')
    url = serve(nested_choices)
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "outer",
            "verb": "choose",
            "detail": {"value": ["out-drill"]},
            "answered": False,
        },
    )

    page = open_page(browser, url)
    expect(page.locator("#outer")).not_to_have_attribute("data-lf-user-override", "1")
    expect(page.locator("#inner")).not_to_have_attribute("data-lf-user-override", "1")
    expect(page.locator("#out-drill")).to_have_attribute("selected", "")
    expect(page.locator("#in-now")).to_have_attribute("selected", "")


def test_working_the_evidence_in_an_option_is_not_a_pick(browser, serve):
    """The group takes the pick on the whole option, and the case the user decides on
    is argued inside the option. So the two gestures land in the same box, and the
    evidence has to win the ones aimed at it: clicking the comparison once chose that
    option, and changing its view cleared it again — two decisions in the log,
    no state on the page to show for either, and nothing the user could have seen. The
    disclosure and the draft chose it outright.

    Each gesture is read against its own effect rather than against the absence of a
    pick, because a click that never arrived would satisfy the absence: the comparison
    and its view change, the disclosure opens, the editor takes the draft's place, and
    only then is the question still open. The log is asked once at the end, since the
    failure that costs the most puts a decision there while leaving the page looking
    untouched."""
    page = open_page(browser, serve(INLINE_CASE_PAGE))
    option = page.locator("#ro-column")
    picked = "el => el.hasAttribute('selected')"

    page.locator("#ro-shot").get_by_role("radio", name="Slider", exact=True).click()
    comparison = page.locator("#ro-shot .lf-shotcomparison")
    comparison.scroll_into_view_if_needed()
    bounds = comparison.bounding_box()
    assert bounds is not None
    page.mouse.click(bounds["x"] + bounds["width"] / 4, bounds["y"] + 80)
    expect(comparison).to_have_attribute("data-lf-position", "100")
    assert not option.evaluate(picked), "clicking the shot answered the question"
    page.locator("#ro-shot").get_by_role("radio", name="Pair", exact=True).click()
    expect(page.locator("#ro-shot .lf-shot-view[value=pair]")).to_have_attribute(
        "aria-checked", "true"
    )
    assert not option.evaluate(picked), "changing the shot view answered the question"

    page.locator("#ro-numbers summary").click()
    expect(page.locator("#ro-numbers")).to_have_attribute("open", "")
    assert not option.evaluate(picked), "opening the disclosure answered the question"

    page.locator('#ro-note [data-lf-draft-action="edit"]').click()
    expect(page.locator("#ro-note leaf-text")).to_be_visible()
    assert not option.evaluate(picked), (
        "opening the draft's editor answered the question"
    )

    words = page.locator("#ro-column-p")
    # The expanded editor can leave this paragraph geometrically in the viewport but
    # underneath the panel at the foot. Centre the actual selection target before deriving
    # viewport coordinates; scroll_into_view_if_needed cannot see that occlusion.
    words.evaluate("el => el.scrollIntoView({block: 'center'})")
    start, end = words.evaluate("""el => {
        const text = el.firstChild;
        const point = (offset, edge) => {
            const range = document.createRange();
            range.setStart(text, offset);
            range.setEnd(text, offset + 1);
            const box = range.getBoundingClientRect();
            return [edge === 'start' ? box.left + 1 : box.right - 1,
                    box.top + box.height / 2];
        };
        const first = text.data.indexOf('failure');
        const last = text.data.indexOf('costing') + 'costing'.length - 1;
        return [point(first, 'start'), point(last, 'end')];
    }""")
    hold_selection(page, start, end)
    assert page.evaluate("() => getSelection().toString()") == (
        "failure reads off the list instead of costing"
    )
    page.mouse.up()
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()
    expect(page.locator(".lf-response-control")).not_to_be_focused()
    assert not option.evaluate(picked), "selecting the option's evidence answered it"

    assert [
        e for e in events_model.read_events(serve.page_dir) if e["kind"] == "action"
    ] == [], "the user working the evidence sent Claude a decision they never made"

    # And the option's own words still answer it, which is what the card is for.
    page.keyboard.press("Escape")
    expect(page.locator(".lf-anchored-comment-box")).to_be_hidden()
    page.locator("#ro-column-p").click()
    expect(page.locator("#ro-column .lf-pick")).to_have_accessible_name(
        re.compile("^selected: ")
    )
    round_trip(page)
    assert [
        e["detail"]["value"]
        for e in events_model.read_events(serve.page_dir)
        if e["kind"] == "action"
    ] == [["ro-column"]]


MARKED_OPTION_PAGE = leaf_page(
    "marked option",
    """
<h1 id="h">The retry</h1>
<lf-group id="retry-decision" label="Should the run retry?"><h2 id="retry-decision-h">Should the run retry?</h2>
<lf-options id="retry">
  <lf-option id="rt-retry" label="Retry until it lands"><strong>Retry until it lands</strong>
    <p id="rt-retry-p">When the deploy fails again in the night, the run is retried until it lands.</p></lf-option>
  <lf-option id="rt-stop" label="Stop at the first failure"><strong>Stop at the first failure</strong>
    <p id="rt-stop-p">A failure pages the owner at once.</p></lf-option>
</lf-options></lf-group>
""",
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_press_on_a_mark_in_an_options_selected_words_opens_its_thread(
    engine, request, serve
):
    """The option takes a click anywhere on its card, and a comment's mark on its words
    opens the comment's thread. Where the user has just selected those words, both
    gestures land in the same box, and neither is a pick: the drag's own click ended a
    selection, and the press inside the words it took is the mark's. A press on an
    option's own pick mark still picks it, on a card too, whose digit draws in the
    mark's seat while the button is down. A digit takes no pointer, so a press where
    one stands lands on what is under it, as one on the Add field's digit puts the user
    in the field.

    In both engines, because they part between a press's release and its click: Firefox
    collapses the words the press landed in before the click, Chromium after it. Read at
    the click, the press would pick the option in Firefox and open the thread in
    Chromium."""
    url = serve(MARKED_OPTION_PAGE)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "About the retry.",
            "anchor": {
                "element": "rt-retry-p",
                "quote": "the run is retried until it lands",
            },
        },
    )
    page = open_page(request.getfixturevalue(engine), url)
    page.wait_for_function("() => (CSS.highlights.get('lf-mark')?.size ?? 0) > 0")
    option = page.locator("#rt-retry")
    picked = "el => el.hasAttribute('selected')"

    # An option's own mark picks it while its words stand selected: the press is the
    # mark's, and the selection is no reason to refuse the pick it is for. A card's
    # mark, whose seat its digit draws in once the press has put the user in the group.
    # The button stays down until the digit stands there, as it does under a hand, so
    # the release is read with the digit drawn: one the digit took would send the click
    # to the card, which the selected words would refuse.
    stop = page.locator("#rt-stop")
    page.locator("#rt-stop-p").evaluate("el => getSelection().selectAllChildren(el)")
    assert page.evaluate("() => getSelection().toString()").strip()
    stop.locator(".lf-pick").hover()
    page.mouse.down()
    expect_key_faces(stop.locator(".lf-key-badge"), re.compile(r"\S"))
    page.mouse.up()
    expect(stop).to_have_attribute("selected", re.compile(".*"))

    # The group's digits show now, the Add field's in the field's end corner. A press
    # there is the field's, which a digit that took the press would leave unfocused.
    digit = page.locator("#retry .lf-another > .lf-key-badge")
    expect_key_faces(digit, re.compile(r"\S"))
    seat = digit.bounding_box()
    page.mouse.click(seat["x"] + seat["width"] / 2, seat["y"] + seat["height"] / 2)
    expect(page.locator("#retry .lf-another leaf-text")).to_be_focused()

    run = page.evaluate(
        """() => { const r = [...CSS.highlights.get('lf-mark')][0].getClientRects()[0];
                   return {left: r.left, right: r.right, y: r.top + r.height / 2}; }"""
    )
    width = run["right"] - run["left"]

    select(
        page,
        (run["left"] + 4, run["y"]),
        (run["left"] + width * 0.75, run["y"]),
        steps=10,
    )
    held = page.evaluate("() => getSelection().toString()")
    assert held.strip(), f"the drag selected nothing, so this says nothing: {held!r}"
    expect(page.locator(".lf-response-control")).to_be_visible()
    assert not option.evaluate(picked), "the drag across the option's words picked it"

    page.mouse.click(run["left"] + width * 0.4, run["y"])
    assert not option.evaluate(picked), (
        "the press on the mark inside the selected words picked the option"
    )
    expect(page.locator(".lf-page-thread:focus-within")).to_contain_text(
        "About the retry."
    )
    assert not option.evaluate(picked), "a gesture on the option's words picked it"
    round_trip(page)
    assert [
        e["detail"]["value"]
        for e in events_model.read_events(serve.page_dir)
        if e["kind"] == "action"
    ] == [["rt-stop"]], "a gesture on the option's words sent a pick"


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_tap_beside_an_options_selected_words_picks_it(engine, request, serve):
    """A tap is read by the selection it leaves, as a click is, so a tap on an option's
    title beside words of the option selected a moment before picks it. A finger's
    `mousedown`, which collapses those words, comes after its `pointerup`: read as the
    finger lifts, the words would still stand and refuse the pick."""
    browser = request.getfixturevalue(engine)
    context = browser.new_context(
        viewport={"width": 420, "height": 900}, has_touch=True
    )
    page = open_page(browser, serve(MARKED_OPTION_PAGE), context=context)
    option = page.locator("#rt-retry")
    page.locator("#rt-retry-p").evaluate("el => getSelection().selectAllChildren(el)")
    assert page.evaluate("() => getSelection().toString()").strip()
    option.locator("strong").tap()
    expect(option).to_have_attribute("selected", re.compile(".*"))


ROW_OPTIONS_PAGE = leaf_page(
    "row options",
    """
<h1 id="h">The run</h1>
<lf-group id="when-decision" label="When should it run?"><h2 id="when-decision-h">When should it run?</h2>
<lf-options id="when">
  <lf-option id="wh-night">At night, while the deploy queue is empty and nobody is
  waiting on the build, so a failure costs nobody an afternoon, though nobody is awake
  to see it fail either, and the morning starts with whatever it left behind</lf-option>
  <lf-option id="wh-day">During the day, when someone is watching it</lf-option>
</lf-options></lf-group>
""",
)

SELECT_ROW_WORDS = """el => {
  const words = document.createRange();
  words.selectNodeContents(
    el.querySelector(':scope > [data-lf-authored="text"]')?.firstChild ??
      [...el.childNodes].find(
        (node) => node.nodeType === 3 && node.data.trim(),
      ),
  );
  getSelection().removeAllRanges();
  getSelection().addRange(words);
  return words.getClientRects()[words.getClientRects().length - 1].toJSON();
}"""


def test_a_press_in_a_rows_digit_column_is_a_press_on_its_control(browser, serve):
    """An option's digit stands in its mark's place and takes no pointer, so a press on
    any of it is the option's and picks it. On the add field's digit it puts the user in
    the field. In an option of several lines the digit and mark align to the first line
    rather than centring vertically."""
    page = open_page(browser, serve(ROW_OPTIONS_PAGE))
    day = page.locator("#wh-day")
    night = page.locator("#wh-night")
    mark = night.locator(".lf-pick")
    digit = night.locator(".lf-key-badge")

    # At rest, a multi-line row's mark aligns to its first line as a single-line row's does.
    day_rest_row, day_rest_mark = (
        day.bounding_box(),
        day.locator(".lf-pick").bounding_box(),
    )
    night_rest_row, night_rest_mark = night.bounding_box(), mark.bounding_box()
    assert (
        abs(
            (night_rest_mark["y"] - night_rest_row["y"])
            - (day_rest_mark["y"] - day_rest_row["y"])
        )
        < 1
    ), "a multi-line row's mark at rest should align to its first line"

    # The keyboard puts the user in the group, on the other row, and its digits show.
    day.locator(".lf-pick").focus()
    page.keyboard.press("Shift+Tab")
    page.keyboard.press("Tab")
    expect(day.locator(".lf-pick")).to_be_focused()
    expect_key_faces(digit, re.compile(r"\S"))

    day_row, day_seat = day.bounding_box(), day.locator(".lf-key-badge").bounding_box()
    row, seat = night.bounding_box(), digit.bounding_box()
    assert abs((seat["y"] - row["y"]) - (day_seat["y"] - day_row["y"])) < 1, (
        "a multi-line row's digit should align to its first line as a single-line row's does"
    )
    assert row["y"] + row["height"] - (seat["y"] + seat["height"]) > seat["height"], (
        "the row isn't several lines tall"
    )
    page.mouse.click(seat["x"] + 1, seat["y"] + seat["height"] / 2)
    expect(night).to_have_attribute("selected", re.compile(".*"))

    day.locator(".lf-pick").focus()
    add = page.locator("#when .lf-another > .lf-key-badge")
    expect_key_faces(add, re.compile(r"\S"))
    seat = add.bounding_box()
    page.mouse.click(seat["x"] + 1, seat["y"] + seat["height"] / 2)
    expect(page.locator("#when .lf-another leaf-text")).to_be_focused()

    round_trip(page)
    assert [
        e["detail"]["value"]
        for e in events_model.read_events(serve.page_dir)
        if e["kind"] == "action"
    ] == [["wh-night"]], "the press on the option's digit picked it other than once"


def test_an_options_mark_stands_in_it_whatever_padding_a_page_gives_it(browser, serve):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "padded options",
                '<lf-group id="ask" label="Which one?"><lf-options id="picks">'
                '<lf-option id="titled" label="One"><strong>One</strong> Today.</lf-option>'
                '<lf-option id="other" label="Two"><strong>Two</strong> Later.</lf-option>'
                "</lf-options></lf-group>",
                head="<style>lf-option { padding: 1rem }</style>",
            )
        ),
    )
    option, mark, name = (
        page.locator(at).bounding_box()
        for at in ("#titled", "#titled > .lf-pick", "#titled > strong")
    )
    assert option["x"] < mark["x"]
    assert mark["x"] + mark["width"] < name["x"]


def test_a_cards_digit_stands_in_its_marks_place_and_shows_the_pick(browser, serve):
    """Coming into a question draws each card's digit where its mark was, centred on it,
    so no word moves. A picked card's digit is filled as its mark was, since the
    mark that said so is out of sight."""
    page = open_page(browser, serve(QUESTION_WITH_CONTEXT_PAGE))
    marks = page.locator("#storage-options lf-option > .lf-pick")
    digits = page.locator(
        "#storage-options lf-option > .lf-key-badge[data-lf-key-face]"
    )
    expect(digits).to_have_count(0)
    # From the card's own corner, since the press below scrolls the card into view.
    seats = """els => els.map((el) => {
      const {left, top, width, height} = el.getBoundingClientRect();
      const card = el.closest("lf-option").getBoundingClientRect();
      return [left - card.left, top - card.top, width, height].map(Math.round);
    })"""
    centres = """els => els.map((el) => {
      const {left, top, width, height} = el.getBoundingClientRect();
      const card = el.closest("lf-option").getBoundingClientRect();
      return [left - card.left + width / 2, top - card.top + height / 2];
    })"""
    fill = "el => getComputedStyle(el).backgroundColor"
    names = page.locator("#storage-options lf-option > strong")
    at_rest = marks.evaluate_all(centres)
    words_at_rest = names.evaluate_all(seats)
    page.locator("#storage-evict").click(position={"x": 100, "y": 16})
    expect_key_faces(digits, "1", "2")
    for digit, mark in zip(digits.evaluate_all(centres), at_rest, strict=True):
        assert digit == pytest.approx(mark, abs=0.6)
    assert names.evaluate_all(seats) == words_at_rest
    assert marks.evaluate_all("els => els.map(el => getComputedStyle(el).opacity)") == [
        "0",
        "0",
    ]
    picked = page.locator("#storage-options lf-option[selected] > .lf-key-badge")
    other = page.locator("#storage-options lf-option:not([selected]) > .lf-key-badge")
    assert picked.evaluate(fill) != other.evaluate(fill)


RECEIPTS_PAGE = leaf_page(
    "answers on their way",
    """<h1 id="h">Export plan</h1>
<lf-group id="fix" label="Which fix ships first?"><h2 id="fix-h">Which fix ships first?</h2>
<lf-options id="fixes">
  <lf-option id="lease" label="Lease each shard"><strong>Lease each shard</strong> Ten minutes.</lf-option>
  <lf-option id="queue" label="Queue the shards"><strong>Queue the shards</strong> One queue.</lf-option>
</lf-options></lf-group>
<lf-group id="who" label="Who gets the mail?"><h2 id="who-h">Who gets the mail?</h2>
<lf-options id="mail" multiple closed>
  <lf-option id="ops">Operations</lf-option>
  <lf-option id="desk">Trading desk</lf-option>
</lf-options></lf-group>""",
)


def take_in(page, d, kind="action", **failure):
    """A turn of the agent's takes in what the user has sent of `kind`, or its harness
    gives up on it with `failure`."""
    sent = [
        event
        for event in events_model.read_events(d)
        if event["kind"] == kind and event["author"] == "user"
    ]
    with transaction_model.PageTransaction(d) as transaction:
        delivery_model.record_pickup(
            transaction, sent, phase="failed" if failure else "opened", **failure
        )
    told(page)


def ticks(page, option):
    """The shape a mark's fill is cut to, and whether the mark says the answer has
    arrived: in its tooltip, and in sight, where the user's digit would stand."""
    return page.locator(f"{option} > .lf-pick").evaluate(
        """el => [getComputedStyle(el, '::before').maskImage,
                  el.title === 'Delivered' &&
                    getComputedStyle(el).opacity === '1']"""
    )


def test_a_picks_second_tick_says_the_agent_has_the_answer(browser, serve):
    """A pick's mark holds one tick once the user answers and two once a turn of the
    agent's has taken the answer in, for as long as the pick stands. A new pick is one the
    agent has yet to see. A group that takes several is answered at Done, and a pick in a
    thread is the agent's when it takes in the pick, not a comment sent before it. The
    margin, which marks an answer's receipt for a widget that can't, says it nowhere."""
    url = serve(RECEIPTS_PAGE)
    d = serve.page_dir
    record_claim(d)
    append_carried_log_record(
        d,
        {
            "kind": "comment",
            "id": "c-schema",
            "author": "user",
            "revision": 1,
            "text": "And the schema?",
        },
    )
    append_carried_log_record(
        d,
        {
            "kind": "reply",
            "author": "agent",
            "parent": "c-schema",
            "revision": 1,
            "text": SAMPLE_TEXT + "\n\n" + SAMPLE_MARKUP,
        },
    )
    page = open_page(browser, url)
    resized(page, 1440, 900)

    with sending(page, "the pick"):
        page.locator("#lease > .lf-pick").click()
    one, said = ticks(page, "#lease")
    assert not said
    take_in(page, d)
    two, said = ticks(page, "#lease")
    assert said and two != one
    expect(page.locator('[data-lf-margin-for="fix"] .lf-margin-marker')).to_be_hidden()

    with sending(page, "a new pick"):
        page.locator("#queue > .lf-pick").click()
    assert ticks(page, "#queue") == [one, False]
    take_in(page, d)
    assert ticks(page, "#queue") == [two, True]
    # The agent settles the answer, and Leaf keeps no task for it from then on.
    settled = leaf("task", "status", d, newest_move(d, "fixes"), "done")
    assert settled.exit_code == 0, settled.output
    told(page)
    assert ticks(page, "#queue") == [two, True]

    # Done with nothing picked leaves no mark to say it, so the margin does.
    done = page.locator("#mail .lf-done")
    marker = page.locator('[data-lf-margin-for="who"] .lf-margin-marker')
    with sending(page, "none of them"):
        done.click()
    expect(marker).to_have_attribute("aria-label", re.compile("^Queued for Claude"))
    with sending(page, "Done taken back"):
        done.click()
    with sending(page, "one of several"):
        page.locator("#ops > .lf-pick").click()
    take_in(page, d)
    assert ticks(page, "#ops") == [one, False]
    with sending(page, "Done"):
        done.click()
    assert ticks(page, "#ops") == [one, False]
    expect(marker).to_be_hidden()
    take_in(page, d)
    assert ticks(page, "#ops") == [two, True]

    append_command(
        d,
        {
            "kind": "reply",
            "author": "user",
            "parent": "c-schema",
            "revision": 1,
            "text": "How long would each take?",
        },
    )
    take_in(page, d, "reply")
    open_panel_thread(page, "c-schema")
    with sending(page, "a pick in a thread"):
        page.locator("#rp-stage > .lf-pick").click()
    assert ticks(page, "#rp-stage") == [one, False]
    take_in(page, d)
    assert ticks(page, "#rp-stage") == [two, True]


def test_a_pick_the_agent_doesnt_have_shows_one_tick(browser, serve):
    """A pick shows one tick while no agent holds the page, and once the agent's harness
    has given up on it. The margin says at once that there's no agent, and that the pick
    wasn't answered."""
    url = serve(RECEIPTS_PAGE)
    d = serve.page_dir
    page = open_page(browser, url)
    resized(page, 1440, 900)
    marker = page.locator('[data-lf-margin-for="fix"] .lf-margin-marker')

    with sending(page, "a pick no agent is there to take"):
        page.locator("#lease > .lf-pick").click()
    one, said = ticks(page, "#lease")
    assert not said
    expect(marker).to_have_attribute("aria-label", re.compile("^No agent; saved"))

    record_claim(d)
    take_in(page, d)
    two, said = ticks(page, "#lease")
    assert said and two != one
    take_in(page, d, failure="turn_failed")
    assert ticks(page, "#lease") == [one, False]
    expect(marker).to_have_attribute("aria-label", re.compile("^Not answered"))


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_click_beside_a_rows_selected_words_picks_it(engine, request, serve):
    """A click on a row past the end of its words picks it, though the words stand
    selected: the click reached for no word the selection holds. Chromium keeps a
    selection through a press beside the lines it spans, where Firefox collapses it, so
    read at the release, the selection would still stand there and refuse the pick."""
    page = open_page(request.getfixturevalue(engine), serve(ROW_OPTIONS_PAGE))
    day = page.locator("#wh-day")
    last = day.evaluate(SELECT_ROW_WORDS)
    assert page.evaluate("() => getSelection().toString()").strip()
    row = day.bounding_box()
    assert row["x"] + row["width"] - last["right"] > 80, "the words fill the row"
    page.mouse.click(last["right"] + 40, last["top"] + last["height"] / 2)
    expect(day).to_have_attribute("selected", re.compile(".*"))


CLICKED_OPTIONS_PAGE = leaf_page(
    "clicked options",
    """
<h1 id="h">Clicked options</h1>
<lf-group id="card-q" label="Which store?"><h2>Which store?</h2>
  <lf-options id="card">
    <lf-option id="card-disk" label="On disk"><strong>On disk</strong> It survives a
      restart.</lf-option>
    <lf-option id="card-memory" label="In memory"><strong>In memory</strong> It is
      fast.</lf-option>
  </lf-options></lf-group>
<lf-group id="row-q" label="Which day?"><h2>Which day?</h2>
  <lf-options id="row"><lf-option id="row-mon">Monday, before noon</lf-option>
    <lf-option id="row-tue">Tuesday, before noon</lf-option></lf-options></lf-group>
<lf-group id="any-q" label="Which tools?"><h2>Which tools?</h2>
  <lf-options id="any" multiple><lf-option id="any-saw">The long saw</lf-option>
    <lf-option id="any-axe">The small axe</lf-option></lf-options></lf-group>
<div style="height: 900px"></div>
""",
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_user_goes_on_from_the_option_whose_words_they_clicked(
    engine, request, serve
):
    """A click on an option's words picks it and leaves the user on the option, so the
    note they write next goes with it rather than with the whole page. Nothing else
    changes for them: the page stays put and draws no keyboard ring, Space scrolls it
    and keeps the answer, and a triple click still selects the words."""
    page = open_page(request.getfixturevalue(engine), serve(CLICKED_OPTIONS_PAGE))
    resized(page, 900, 420)
    for option in ("card-memory", "row-tue", "any-axe"):
        chosen = page.locator(f"#{option}")
        # In sight, so Playwright scrolls nothing to press it, and at the window's top,
        # where a browser that scrolls to keep its place would keep it by the option.
        chosen.evaluate("el => el.scrollIntoView({block: 'start'})")
        rendered(page)
        stood = page.evaluate("scrollY")
        chosen.click(position={"x": 100, "y": 16})
        expect(chosen).to_have_attribute("selected", "")
        expect(chosen).to_be_focused()
        rendered(page)
        assert page.evaluate("scrollY") == stood
        expect(chosen).to_have_css("outline-style", "none")

        page.keyboard.press("Space")
        page.wait_for_function("stood => scrollY > stood", arg=stood)
        scroll_settled(page)
        expect(chosen).to_have_attribute("selected", "")
        page.evaluate("stood => scrollTo(0, stood)", stood)
        rendered(page)

        page.keyboard.press("c")
        box = page.locator(".lf-anchored-comment-box-draft leaf-text")
        expect(box).to_be_focused()
        write(box, "Tell support first.")
        with sending(page, "comment"):
            page.keyboard.press("Enter")
        *_, note = [
            event
            for event in events_model.read_events(serve.page_dir)
            if event["kind"] == "comment"
        ]
        assert note["anchor"] == {"element": option}

    page.locator("#row-mon").click(position={"x": 100, "y": 16}, click_count=3)
    page.wait_for_function("() => getSelection().toString().includes('Monday')")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_drag_over_an_options_words_from_its_digit_or_circle_keeps_the_answer(
    engine, request, serve
):
    """A drag to select an answer's words often begins left of them, on the circle or on
    the digit that stands after a click. It changes no answer."""
    page = open_page(request.getfixturevalue(engine), serve(CLICKED_OPTIONS_PAGE))
    resized(page, 900, 900)
    chosen = page.locator("#row-tue")
    chosen.click(position={"x": 100, "y": 16})
    expect_key_faces(chosen.locator(".lf-key-badge"), "2")
    row = chosen.bounding_box()
    y = row["y"] + 16
    for part in (".lf-key-badge", ".lf-pick"):
        start = chosen.locator(part).bounding_box()
        page.mouse.move(start["x"] + start["width"] / 2, y)
        page.mouse.down()
        page.mouse.move(row["x"] + 200, y, steps=5)
        rendered(page)
        page.mouse.up()
        round_trip(page)
        expect(chosen).to_have_attribute("selected", "")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_drag_that_selects_no_words_keeps_the_answer(engine, request, serve):
    """A press let go a few pixels away still picks. One let go further off is a drag,
    which picks nothing and clears nothing, even where it selected no words or began and
    ended on the option's round mark."""
    page = open_page(request.getfixturevalue(engine), serve(CLICKED_OPTIONS_PAGE))
    resized(page, 900, 900)
    option = page.locator("#card-memory")
    box = option.bounding_box()
    x, y = box["x"] + box["width"] * 0.7, box["y"] + 16
    select(page, (x, y), (x + 5, y + 1))
    expect(option).to_have_attribute("selected", "")
    select(page, (x, y), (x + 12, y))
    select(page, (x, y), (x + 60, y))
    assert page.evaluate("() => getSelection().toString()") == ""
    mark = option.locator(".lf-pick").bounding_box()
    middle = mark["y"] + mark["height"] / 2
    select(page, (mark["x"] + 2, middle), (mark["x"] + mark["width"] - 2, middle))
    round_trip(page)
    assert [
        event["detail"]["value"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "action"
    ] == [["card-memory"]]


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_the_row_the_keyboard_is_on_wears_its_ring_on_every_side(
    engine, request, serve
):
    """The option whose mark the keyboard is on wears the focus ring one band inside its
    edge, all four sides of it, clear of its digit."""
    page = open_page(request.getfixturevalue(engine), serve(ROW_OPTIONS_PAGE))
    page.locator("#wh-day .lf-pick").focus()
    page.keyboard.press("Shift+Tab")
    page.keyboard.press("Tab")
    expect(page.locator("#wh-day .lf-pick")).to_be_focused()
    expect(page.locator("#wh-day")).to_have_css("outline-style", "solid")
    expect_key_faces(page.locator("#wh-day .lf-key-badge"), re.compile(r"\S"))
    rendered(page)
    ring_ink = tuple(int(n) for n in re.findall(r"\d+", token_colour(page, "--lf-ok")))
    edges = mark_edges(page, "wh-day", ring_ink)
    assert all(min(widths) >= 1 for widths in edges.values()), edges


def test_a_picked_name_wears_the_wash_the_check_and_a_thin_edge(browser, serve):
    """An option that is a name alone shows a pick as a titled one does: its `--lf-ok-wash`
    fill, its filled green mark and a 1px green edge, thinner than the focus ring."""
    page = open_page(browser, serve(ROW_OPTIONS_PAGE))
    page.locator("#wh-day .lf-pick").click()
    expect(page.locator("#wh-day")).to_have_attribute("selected", "")
    page.locator("h1").click()
    rendered(page)
    assert page.locator("#wh-day").evaluate(
        "el => getComputedStyle(el).backgroundColor"
    ) == token_colour(page, "--lf-ok-wash")
    assert_selected_mark(page.locator("#wh-day .lf-pick"))
    ring_ink = tuple(int(n) for n in re.findall(r"\d+", token_colour(page, "--lf-ok")))
    edges = mark_edges(page, "wh-day", ring_ink)
    assert all(max(widths) == 1 for widths in edges.values()), edges


def test_a_rows_block_reference_never_costs_its_words_a_line(browser, serve, subtests):
    """A row's § reference rides at the end of the words' last line where it fits, and
    drops under them where it doesn't, so on a phone the words keep the row's width
    rather than wrapping into a column beside it. Rows that all name one block draw no
    reference, since each would repeat the same place."""
    source = leaf_page(
        "Block references",
        """<h1>Follow-up</h1>
<lf-group id="follow-q" label="What next?"><lf-options id="follow">
  <lf-option id="short" for="plan">Ship it.</lf-option>
  <lf-option id="long" for="stall">Ship with the resend and keep chasing the upstream
  fix until the vendor names a release.</lf-option>
</lf-options></lf-group>
<lf-group id="same-q" label="Ship or hold?"><lf-options id="same">
  <lf-option id="same-ship" for="stall">Ship it.</lf-option>
  <lf-option id="same-hold" for="stall">Hold it.</lf-option>
</lf-options></lf-group>
<section id="plan"><h2>Release plan</h2><p>Monday.</p></section>
<section id="stall"><h2>iOS reconnect stall</h2><p>One reconnect in about 40.</p>
</section>""",
    )
    page = open_page(browser, serve(source))
    lines = """option => {
      const words = document.createRange();
      const authored = [...option.childNodes].filter(
        (n) => (n.nodeType === 3 ? n.data.trim() : !n.hasAttribute?.('data-lf-gen')),
      );
      words.setStartBefore(authored[0]);
      words.setEndAfter(authored[authored.length - 1]);
      const height = () => words.getBoundingClientRect().height;
      const ref = option.querySelector('.lf-ref');
      const withRef = height();
      const without = lfUnwatched(() => {
        ref.style.display = 'none';
        const read = height();
        ref.style.display = '';
        return read;
      });
      const box = option.getBoundingClientRect(), at = ref.getBoundingClientRect();
      return {withRef, without, inside: at.right <= box.right && at.bottom <= box.bottom};
    }"""
    for width in (390, 1200):
        with subtests.test(width=width):
            resized(page, width, 900)
            for option in ("#short", "#long"):
                reading = page.locator(option).evaluate(lines)
                assert reading["withRef"] == reading["without"], (option, reading)
                assert reading["inside"], (option, reading)
    expect(page.locator("#long .lf-ref")).to_have_text("§ iOS reconnect stall")
    expect(page.locator("#same .lf-ref")).to_have_count(0)


def test_one_chip_holds_every_short_fact(browser, serve):
    """Three uses of a chip, on one page: an author's inline label, a facet of a
    decision, and a value in a native facts list.

    Stating the chip three times, they would agree on every number but one, which is
    the kind of agreement nobody is keeping: an inline label that alone padded itself
    top and bottom would stand taller than the chips in a band while matching them
    everywhere else. One rule states the chip and each wearer adds only where it
    sits, which is why this reads the rendered box rather than the declarations — a
    wearer is free to restate, and the box is what a user compares."""
    page = open_page(browser, serve(CHIP_PAGE))
    face = """el => { const s = getComputedStyle(el);
        return Object.fromEntries(["font-family", "font-size", "line-height",
            "padding", "border-radius", "background-color", "color"]
            .map(p => [p, s.getPropertyValue(p)])); }"""
    worn = {
        where: (page.locator(sel).evaluate(face), page.locator(sel).bounding_box())
        for where, sel in [
            ("in prose", "#intro > .lf-tag"),
            ("on a decision", "#p-keep small.lf-tag"),
            ("in a facts list", "#owner-fact > .lf-tag"),
        ]
    }
    ((first, (look, box)), *rest) = worn.items()
    assert look["border-radius"] == "3px", look
    for where, (other, other_box) in rest:
        assert other == look, (
            f"the chip {where} is drawn unlike the one {first}:\n  "
            + "\n  ".join(
                f"{k}: {other[k]!r} vs {look[k]!r}" for k in look if other[k] != look[k]
            )
        )
        assert other_box["height"] == box["height"], (
            f"the chip {where} stands {other_box['height']}px against "
            f"{box['height']}px {first}"
        )


def test_long_chip_labels_stay_inside_a_narrow_column(browser, serve):
    """A long authored identifier must wrap inside each chip's own box, even when
    its containing column is narrower than the identifier's intrinsic width."""
    label = "getMarginThreadCardPlacementForTheViewport"
    source = (
        CHIP_PAGE.replace("experimental", label)
        .replace("reversible", label)
        .replace("finch", label)
        .replace(
            "</head>",
            "<style>#intro, #p-keep, #owner-fact { width: 240px; }</style></head>",
        )
    )
    page = open_page(browser, serve(source))
    for chip_selector in (
        "#intro > .lf-tag",
        "#p-keep small.lf-tag",
        "#owner-fact > .lf-tag",
    ):
        expect(page.locator(chip_selector)).to_have_text(label)
        geometry = page.locator(chip_selector).evaluate("""el => {
            // The column the chip stands in: its nearest ancestor that draws a box.
            let parent = el.parentElement;
            while (getComputedStyle(parent).display === 'contents') parent = parent.parentElement;
            const parentBox = parent.getBoundingClientRect();
            const contentRight = parentBox.right - parseFloat(getComputedStyle(parent).paddingRight);
            const chipBox = el.getBoundingClientRect();
            return { chipRight: chipBox.right, contentRight, lines: chipBox.height / parseFloat(getComputedStyle(el).lineHeight) };
        }""")
        assert geometry["chipRight"] <= geometry["contentRight"] + 1, (
            f"{chip_selector} paints past its containing column: {geometry}"
        )
        assert geometry["lines"] > 1, (
            f"{chip_selector} should wrap its long identifier: {geometry}"
        )


def test_a_multiple_page_question_waits_for_done(browser, serve):
    page = open_page(browser, serve(QUESTION_PAGE))
    expect_questions_answered(page, "0/3")
    assert (
        page.locator("#jobs").evaluate(
            "el => el.querySelector('.lf-another').nextElementSibling.tagName"
        )
        == "LF-OPTIONS-DONE"
    )
    page.emulate_media(media="print")
    expect(page.locator("#jobs lf-options-done")).to_be_hidden()
    page.emulate_media(media="screen")

    page.locator("#job-mounts").click()
    page.locator("#job-camera").click()
    round_trip(page)
    expect_questions_answered(page, "0/3")
    expect(page.locator("#jobs .lf-done")).to_have_attribute("aria-pressed", "false")

    page.locator("#jobs .lf-done").click()
    round_trip(page)
    expect_questions_answered(page, "1/3")
    expect(page.locator("#jobs .lf-done")).to_have_attribute("aria-pressed", "true")

    page.locator("#br-steel").click()
    round_trip(page)
    expect_questions_answered(page, "2/3")
    expect(page.locator("#bracket .lf-done")).to_have_count(0)


def test_an_authored_multiple_pick_still_waits_for_done(browser, serve):
    authored_pick = QUESTION_PAGE.replace(
        '<lf-option id="job-mounts"', '<lf-option id="job-mounts" selected'
    )
    page = open_page(browser, serve(authored_pick))
    expect(page.locator("#job-mounts")).to_have_attribute("selected", "")
    expect_questions_answered(page, "0/3")

    page.locator("#jobs .lf-done").click()
    round_trip(page)
    expect_questions_answered(page, "1/3")


def test_multiple_done_can_be_taken_back_after_an_empty_answer(browser, serve):
    page = open_page(browser, serve(QUESTION_PAGE))
    done = page.locator("#jobs .lf-done")

    done.focus()
    page.keyboard.press("Space")
    round_trip(page)
    expect(done).to_have_attribute("aria-pressed", "true")
    expect(done).to_have_attribute("aria-label", "Undo Done: reopen these options")
    expect_questions_answered(page, "1/3")

    page.keyboard.press("Enter")
    round_trip(page)
    expect(done).to_have_attribute("aria-pressed", "false")
    expect(done).to_have_attribute("aria-label", "Done: these picks are complete")
    expect_questions_answered(page, "0/3")
    events = events_model.read_events(serve.page_dir)
    answers = [event for event in events if event.get("verb") == "answer"]
    assert len(answers) == 1 and answers[0]["detail"] == {}
    assert [event["undoes"] for event in events if event["kind"] == "undo"] == [
        answers[0]["id"]
    ]

    page.locator("#job-mounts").click()
    round_trip(page)
    done.click()
    round_trip(page)
    expect_questions_answered(page, "1/3")
    expect(page.locator("#job-mounts")).to_have_attribute("selected", "")


def test_a_pick_states_the_whole_set(browser, serve):
    """`multiple` is the difference between "which of these" and "which one", and the
    action is the same shape either way: every picked option, absolutely, so replay is
    idempotent and a second tab converges rather than drifting. Without `multiple` the
    set a click toggles from is empty, which is what makes a pick replace instead of
    join — one rule, not two code paths."""
    page = open_page(browser, serve(QUESTION_PAGE))

    page.locator("#job-mounts").click()
    expect(page.locator("#jobs lf-option[selected]")).to_have_count(1)
    page.locator("#job-camera").click()
    expect(page.locator("#jobs lf-option[selected]")).to_have_count(2)
    page.locator("#job-mounts").click()
    expect(page.locator("#jobs lf-option[selected]")).to_have_count(1)

    # The single-pick group beside it replaces rather than joining, and clicking the
    # pick again empties it.
    page.locator("#br-steel").click()
    expect(page.locator("#bracket lf-option[selected]")).to_have_count(1)
    page.locator("#br-cedar").click()
    expect(page.locator("#br-cedar[selected]")).to_have_count(1)
    expect(page.locator("#br-steel[selected]")).to_have_count(0)
    page.locator("#br-cedar").click()
    expect(page.locator("#bracket lf-option[selected]")).to_have_count(0)

    # A pick paints its own click before the post answers, so the DOM leads the log;
    # the trip counter says when everything sent has been read back.
    round_trip(page)
    picks = [
        (e["widget"], e["detail"])
        for e in events_model.read_events(serve.page_dir)
        if e.get("verb") == "choose"
    ]
    assert picks == [
        ("jobs", {"value": ["job-mounts"]}),
        ("jobs", {"value": ["job-mounts", "job-camera"]}),
        ("jobs", {"value": ["job-camera"]}),
        ("bracket", {"value": ["br-steel"]}),
        ("bracket", {"value": ["br-cedar"]}),
        ("bracket", {"value": []}),
    ]
    expect(
        page.locator('[data-lf-margin-for="bracket-decision"] .lf-margin-marker')
    ).to_have_attribute("data-lf-kinds", "on-me")


def test_a_send_waits_for_the_send_before_it(browser, serve):
    """The log's order is the order the user acted in, and two requests in flight are
    not: the server answers each on a thread of its own, so a pick made a moment after
    another can be appended before it. That is the drift the test below is about,
    arriving through the log this time rather than through a poll — and arriving where
    nothing heals it, since replay states a widget whole and every later reading of the
    page is of the log it left.

    Two clicks three lines apart can land reversed on a loaded runner, while runs of
    that same sequence in the dockerised Linux suite rarely if ever reproduce it. So the
    race is stated rather than run for. The first send is stopped in the wire and the
    second click made while it is still there, which is the whole of a loaded machine's
    contribution; what the page does about that click is the instrument, since it paints
    a pick before it sends and so has already done whatever it was going to do about
    sending by the time the paint is readable.

    Both halves are asserted and only one of them is the gate. One request in the wire
    is a fact about this page on every run, so it is what goes red the moment the queue
    does; the log's order after the release is the outcome the queue is for, and on its
    own it would be the same coin the runner tossed — a second send already appended
    beats the release, and one still in flight doesn't."""
    page = open_page(browser, serve(QUESTION_PAGE))
    held = []

    def hold(route):
        # The first send is stopped where the server cannot take it, and everything
        # after it goes through — so with the queue gone the second pick reaches the log
        # first, and releasing the first pick appends it on top of the newer one.
        if held:
            route.continue_()
        else:
            held.append(route)

    page.route("**/api/event", hold)
    page.locator("#br-steel").click()
    holding(page, held, 1, "the pick it was clicked for")
    page.locator("#br-cedar").click()
    expect(page.locator("#br-cedar[selected]")).to_have_count(1)
    assert _traffic(page).sends == 1, (
        "a second send went out over the first, so which of the two the server appends "
        "first is the machine's answer rather than the user's"
    )

    held[0].continue_()
    _until(page, lambda traffic: traffic.sends == 2, "sent the queued second pick")
    round_trip(page)
    assert [
        e["detail"]["value"]
        for e in events_model.read_events(serve.page_dir)
        if e.get("verb") == "choose"
    ] == [["br-steel"], ["br-cedar"]]


def test_an_answer_carrying_an_older_pick_cannot_undo_a_newer_one(browser, serve):
    """The first POST's state contains only the first pick, but it may arrive after a
    second local pick. Replay leaves the outbox's widget alone, so that older snapshot
    cannot erase the newer gesture or corrupt the absolute state it later sends."""
    page = open_page(browser, serve(QUESTION_PAGE))
    d = serve.page_dir
    held = []
    sent_behind = []

    def hold_answers(route):
        # The first pick is stopped in the wire and released below, so the state its
        # answer carries — that pick and nothing else, the second never having been
        # sent behind it — reaches the page after the second pick is painted. Held
        # rather than fetched here: a handler that goes to the server itself is still
        # inside that call while the clicks below run, and the release would reach for
        # a route the list hasn't got (`holding`).
        if held:
            sent_behind.append(route)
            route.continue_()
        else:
            held.append(route)

    page.route("**/api/event", hold_answers)
    page.locator("#job-mounts").click()
    holding(page, held, 1, "the pick it was clicked for")
    page.locator("#job-camera").click()
    expect(page.locator("#jobs lf-option[selected]")).to_have_count(2)
    assert _traffic(page).sends == 1, (
        "the second pick went out over the first, so the answer released below is not "
        "the older one this test is about"
    )

    held[0].continue_()
    # The unroute below takes this handler out of the page's route list, so the second
    # pick has to have reached this process before it runs: dispatched any later, the
    # send finds no handler, goes out unrecorded, and `sent_behind` reads empty. The
    # ledger cannot say when that is — `sends` is counted at the door before `fetch` is
    # called, so `sends == 2` is true before the request the route would pause even
    # exists. Wait on the list the assertion reads instead (`holding`).
    holding(page, sent_behind, 1, "the second pick sent behind the released first")
    expect(page.locator("#jobs lf-option[selected]")).to_have_count(2)

    page.unroute("**/api/event")
    round_trip(page)
    assert len(sent_behind) == 1
    page.locator("#job-heater").click()
    round_trip(page)
    # A pick records a set (an `attribute` record), whose order the page keeps none of.
    assert [
        set(e["detail"]["value"])
        for e in events_model.read_events(d)
        if e.get("widget") == "jobs"
    ] == [
        {"job-mounts"},
        {"job-mounts", "job-camera"},
        {"job-mounts", "job-camera", "job-heater"},
    ]


def test_local_work_chrome_does_not_take_its_holder_gesture(browser, serve, tmp_path):
    """A block holding the agent's work inside an option does not turn its margin entry
    into a pick."""
    layer = tmp_path / ".leaf"
    layer.mkdir()
    (layer / "registry.json").write_text(
        json.dumps(
            {
                "lf-work-point": {
                    "description": "A block that can hold a local agent task.",
                    "attributes": {
                        "properties": {},
                        "required": ["id"],
                    },
                    "content": "markup",
                }
            }
        )
    )
    page_source = QUESTION_PAGE.replace(
        "Replace the <code>M8</code> mounts</lf-option>",
        '<lf-work-point id="mount-work">Replace the <code>M8</code> mounts</lf-work-point></lf-option>',
    )

    page = open_page(
        browser, serve(page_source, packages=(*EXAMPLE_PACKAGES, "./.leaf"))
    )
    record_claim(serve.page_dir)
    working(serve.page_dir, "checking the mount", subject="mount-work")
    told(page)

    work_button = page.locator('[data-lf-margin-for="mount-work"] > .lf-margin-marker')
    expect(work_button).to_have_attribute("data-lf-kinds", "activity")
    work_button.click()

    # A press that does nothing states no fact to wait on, so the control is the same
    # gesture where it is supposed to work: pick the neighbouring option and let its
    # send settle. One outbox in gesture order means a pick the receipt had taken
    # would already stand ahead of this one, so the whole log can be read once.
    page.locator("#job-heater").click()
    round_trip(page)

    picks = [
        (e["widget"], e["detail"])
        for e in events_model.read_events(serve.page_dir)
        if e["kind"] == "action"
    ]
    assert picks == [("jobs", {"value": ["job-heater"]})], picks
    expect(page.locator("#job-mounts")).not_to_have_attribute("selected", "")


def test_widget_work_in_a_declared_shadow_tree_keeps_its_button_and_leaves_with_its_task(
    browser, serve, subtests
):
    """A task on a widget follows an id through declared shadow roots. This stages an
    authored prose widget the way a `shadow` widget may. Crossing
    that supported boundary must not turn the shared local line back into an unstyled
    block, and its ending must reach the same tree: the lookup already promises to find
    it there, and the cleanup cannot leave the provisional line behind after the server
    projects the claim away."""
    work_page = TWICE_PAGE.replace(
        '<lf-diff id="patch">',
        # A board left at its own width is wider than the column, so its card's row
        # would be a pin, which a status-only row never is; one within the column
        # stands its row in the rail.
        '<lf-board id="shadow-work" style="max-width: 20rem">'
        '<lf-column id="shadow-now" label="Now">\n'
        '  <lf-card id="shadow-card" label="Check the shard"><strong>Check the shard</strong></lf-card>\n'
        "</lf-column></lf-board>\n"
        '<lf-test-shadow-visual id="shadow-visual"></lf-test-shadow-visual>\n'
        '<lf-diff id="patch">',
    )
    url = serve(
        work_page,
        layer_registry=SHADOW_VISUAL_LAYER,
        layer_widgets=SHADOW_VISUAL_WIDGETS,
    )
    page = open_page(browser, url, pin=True)
    d = serve.page_dir
    record_claim(d)

    working(d, "checking the shard", subject="shadow-card")
    told(page)
    work_button = page.locator('[data-lf-margin-for="shadow-card"] > .lf-margin-marker')
    expect(work_button).to_have_attribute("data-lf-kinds", "activity")
    expect(work_button).to_be_visible()
    face = work_button.evaluate(
        "el => [getComputedStyle(el).display, getComputedStyle(el).borderRadius,"
        " getComputedStyle(el).height]"
    )

    # The visual takes the card where it stood, and grows to show it rather than clip
    # its stage to its own drawing, so the card keeps its width and its row its place.
    page.evaluate(
        """() => {
            const host = document.getElementById('shadow-visual');
            const card = document.getElementById('shadow-card');
            Object.assign(host.style, { width: 'auto', height: 'auto', overflow: 'visible' });
            card.before(host);
            host.shadowRoot.append(card);
        }"""
    )
    expect(work_button).to_have_count(1)
    with subtests.test("it keeps its button's face across the boundary"):
        expect(work_button).to_be_visible()
        display, radius, height = face
        expect(work_button).to_have_css("display", display)
        expect(work_button).to_have_css("border-radius", radius)
        expect(work_button).to_have_css("height", height)

    with subtests.test("it leaves with its task"):
        end_work_on(d, "shadow-card")
        told(page)
        expect(work_button).to_have_count(0)


def test_the_box_is_offered_only_where_something_can_answer_it(browser, serve):
    """An option field with no handler would invite input the page cannot accept.

    So the field is withheld rather than undone: the offer is
    made once in the live page, and a printout and a retired question each get the
    page without it by never being handed it.

    The collapse is the same rule at a different scale. A settled group's box goes
    behind the disclosure with its options, because the question is retired until the
    user opens it again — and `display: flex` on the class would otherwise outrank
    the hidden attribute and leave a box floating under a collapsed group.

    What the options go behind is `hidden="until-found"`, which is find-in-page's to
    reopen and so collapses the box with content-visibility rather than by removing it.
    That is containment, and containment passes over a table box without a word — a
    question row states its layout as a table, so a settled group of them would stay
    on screen under a shut disclosure, reading as one that had never collapsed."""
    page = open_page(browser, serve(SETTLED_QUESTION_PAGE))

    box = page.locator("#jobs .lf-another")
    rows = page.locator("#jobs lf-option")
    expect(box).to_be_hidden()
    assert rows.evaluate_all(
        "els => els.map(e => e.getBoundingClientRect().height)"
    ) == [0, 0, 0]
    page.locator("#jobs .lf-settled").click()
    expect(box).to_be_visible()
    assert all(
        rows.evaluate_all("els => els.map(e => e.getBoundingClientRect().height > 0)")
    )


def test_the_sample_frame_is_painted_in_both_schemes(browser, serve):
    """The frame is the one part of a sample with a color of its own: a token
    with no dark half would leave it
    transparent and the quoting silently gone. Nothing else catches that — not even
    render_revision, which reads only the light palette, and where a transparent border
    is not an error, resizes no box, and leaves every word selectable."""
    url = serve(SAMPLE_PAGE)
    for scheme in ("light", "dark"):
        page = browser.new_page(color_scheme=scheme)
        page.goto(url, wait_until="load")
        frame = page.locator("#spec").evaluate(
            "el => getComputedStyle(el).borderTopColor"
        )
        assert frame not in ("rgba(0, 0, 0, 0)", "transparent"), f"[{scheme}] {frame}"


def test_a_sample_holds_a_wide_exhibit_inside_the_column(browser, serve):
    """A wide exhibit scrolls inside the sample rather than widening the page.

    Give the exhibit an explicit intrinsic width: a responsive widget may stack
    its contents on a phone and no longer exercise the sample's containment.
    """
    source = leaf_page(
        "wide sample",
        '<h1>A wide exhibit</h1><lf-sample id="spec" label="wide content">'
        '<div id="wide-exhibit" style="overflow-x: auto">'
        '<div style="width: 600px">An exhibit wider than the page column.</div>'
        "</div></lf-sample>",
    )
    page = open_page(browser, serve(source))
    resized(page, 380, 900)
    margins_laid_out(page)
    wide = page.evaluate(
        "() => [document.documentElement.clientWidth,"
        " Math.round(document.getElementById('spec').getBoundingClientRect().width),"
        " document.getElementById('wide-exhibit').scrollWidth]"
    )
    column, sample, exhibit = wide
    assert exhibit > column, (
        f"the exhibit is {exhibit}px in a {column}px column: it has to want more room "
        f"than the column has, or nothing below is being tested"
    )
    assert sample <= column, f"the sample is {sample}px in a {column}px column"
    assert root_overflow(page) == 0, (
        "the document scrolls sideways: the exhibit widened the sample instead of "
        "scrolling inside it"
    )


def test_a_sample_in_a_reply_is_quoted_there_too(browser, serve):
    """The panel is where a live question actually gets put — Claude's replies
    carry widget markup — so it is also where a quoted one has to stay quoted.
    One reply holds both: the question wires up and its pick reaches the log,
    the exhibit beside it does neither, and the frame marking it renders in the
    panel's narrower column as it does in the document. The theme's sample
    rules and the widgets' read of the exhibit mark both have to reach outside <main>, and
    nothing else in the suite renders a sample there."""
    url = serve(REPLY_HOST_PAGE)
    d = serve.page_dir
    append_carried_log_record(
        d,
        {
            "kind": "comment",
            "id": "c-decision",
            "author": "user",
            "revision": 1,
            "text": "What would the alternative look like?",
        },
    )
    append_carried_log_record(
        d,
        {
            "kind": "reply",
            "author": "agent",
            "parent": "c-decision",
            "revision": 1,
            "text": SAMPLE_TEXT + "\n\n" + SAMPLE_MARKUP,
        },
    )
    page = open_page(browser, url)
    view = open_panel_thread(page, "c-decision")
    expect(
        view.locator('#rp-live .lf-pick[role="checkbox"]').first
    ).to_be_attached()  # the reply's widgets upgraded

    # The frame and its note render in the panel: the sample rules aren't scoped to the
    # document's column.
    assert (
        view.locator("#rp-spec").evaluate(
            "el => getComputedStyle(el, '::before').content"
        )
        == '"quoted"'
    )
    frame = view.locator("#rp-spec").evaluate(
        "el => [getComputedStyle(el).borderTopWidth,"
        " getComputedStyle(el).borderTopColor]"
    )
    assert frame[0] != "0px" and frame[1] not in (
        "rgba(0, 0, 0, 0)",
        "transparent",
    ), f"the panel's sample carries no frame: {frame}"
    assert (
        page.locator("#rp-quoted lf-option").count() == 2
    )  # and the exhibit is all there

    # The exhibit takes the click first, so anything it sends would reach the log
    # ahead of the live group's pick — then the live group takes its own.
    assert page.locator('#rp-quoted .lf-pick[role="checkbox"]').count() == 0
    # And no hand over it, which is what the marker being painted anywhere buys: the
    # affordance rules ask whether an element stands inside [data-lf-exhibit], and the
    # runtime paints that on a widget wherever it renders. Painted in the document
    # alone, this exhibit would offer the pick the live question above it offers.
    hand = "el => getComputedStyle(el).cursor"
    assert page.locator("#rp-stage").evaluate(hand) == "pointer", (
        "the reply's live question shows no hand either, so the exhibit's missing "
        "one is not the quoting"
    )
    assert page.locator("#rp-memory").evaluate(hand) != "pointer"
    # Waiting on the log for *an* action would settle for the live group's and never see
    # a second one the exhibit had no business sending. Enclosing the presses waits for
    # the page's own count to grow and then for every trip to end, so an exhibit's stray
    # post is in the log to be read rather than still in flight.
    record_claim(d)
    with sending(page, "the live group's pick"):
        page.locator("#rp-memory").click()
        page.locator("#rp-stage").click()
    actions = [e for e in events_model.read_events(d) if e["kind"] == "action"]
    assert [(e["widget"], e["detail"]) for e in actions] == [
        ("rp-live", {"value": ["rp-stage"]})
    ]
    message = page.locator(".lf-msg:has(#rp-live)")
    status = message.locator(":scope > .lf-msg-head .lf-msg-sending")
    expect(page.locator("#rp-live .lf-msg-sending")).to_have_count(0)
    expect(status).to_have_text(re.compile(r"^Queued for "))
    with transaction_model.PageTransaction(d) as transaction:
        delivery_model.record_pickup(transaction, actions)
    told(page)
    expect(status).to_have_text("Delivered")
    assert page.locator("#rp-quoted lf-option[selected]").count() == 0


def test_a_table_in_a_reply_keeps_its_figures_whole(browser, serve):
    """A reply is Markdown, so it can hold a table, and on a phone the panel is narrow.
    Prose there breaks anywhere — the thing a reply overflows on is a URL no wrap
    can help — and a table under the same rule would show "12,000" as "12,0" over
    "00", in the column of figures the table was written to compare. Both halves
    are asserted together, since turning the breaking off everywhere reads the
    same in a cell and is the actual regression to fear."""
    url = serve(REPLY_HOST_PAGE)
    d = serve.page_dir
    append_carried_log_record(
        d,
        {
            "kind": "comment",
            "id": "c-decision",
            "author": "user",
            "revision": 1,
            "text": "What are the ceilings?",
        },
    )
    append_carried_log_record(
        d,
        {
            "kind": "reply",
            "author": "agent",
            "parent": "c-decision",
            "revision": 1,
            "text": TABLE_REPLY,
        },
    )
    page = open_page(browser, url)
    # A phone's width, where the thread's view is narrower than the table.
    resized(page, 390, 800)
    view = open_panel_thread(page, "c-decision")
    expect(view.locator(".lf-msg-body table")).to_be_visible()

    # One client rect is one line: the figure is drawn as a single run, the URL
    # in the same reply as several.
    lines = """(el) => { const r = document.createRange();
                         r.selectNodeContents(el); return r.getClientRects().length; }"""
    assert view.get_by_role("cell", name="12,000").evaluate(lines) == 1
    assert (
        view.locator(".lf-msg[data-lf-author=agent] .lf-msg-body a").evaluate(lines) > 1
    )
    # And the room the cells stopped giving up went where the theme puts it.
    assert (
        view.locator(".lf-msg[data-lf-author=agent] .lf-msg-body table").evaluate(
            "(t) => t.scrollWidth - t.clientWidth"
        )
        > 0
    )
    assert (
        view.locator(".lf-msg[data-lf-author=agent] .lf-msg-body").evaluate(
            "(b) => b.scrollWidth - b.clientWidth"
        )
        == 0
    )


def test_a_thread_questions_done_press_keeps_its_keys_and_one_workflow(browser, serve):
    """Done wears its digit in its button while ARIA exposes its keys.

    A tick followed by Done are two coordinates. The message carries their shared
    strongest workflow once rather than painting two receipt classifiers.
    """
    url = serve(named_source("ship-review"))
    record_claim(serve.page_dir)
    page = open_page(browser, url)
    # The example's one thread whose reply asks with options.
    question = open_panel_thread(page, "7b3e0a41").locator("lf-options").first
    question.locator("lf-option:not([selected]) .lf-pick").first.click()
    round_trip(page)
    done = question.locator(".lf-done")
    done.focus()
    # Its digit follows the group's own stops (each option, then the add field where
    # one stands), and its badge says the same digit ARIA names.
    expect(done).to_have_attribute("aria-keyshortcuts", re.compile(r"^\d$"))
    digit = done.get_attribute("aria-keyshortcuts")
    expect_key_faces(done.locator(".lf-key-badge[data-lf-key-face]"), digit)
    frame = question.bounding_box()
    done_row = question.locator("lf-options-done").bounding_box()
    assert frame["y"] + frame["height"] - done_row["y"] - done_row[
        "height"
    ] == pytest.approx(1, abs=1)
    expect(
        page.locator(".lf-command-binding-badges .lf-command-binding-badge")
    ).to_have_count(0)
    done.click()
    round_trip(page)
    message = question.locator(
        "xpath=ancestor::*[contains(concat(' ', normalize-space(@class), ' '), ' lf-msg ')][1]"
    )
    statuses = message.locator(":scope > .lf-msg-head .lf-msg-sending")
    expect(statuses).to_have_count(1)
    expect(statuses).to_have_text(re.compile(r"^Queued for "))


def test_an_answered_cards_badges_keep_their_seats_beside_a_pin(browser, serve):
    """A margin pin on a card stands clear of its mark and its digit, and every card wears
    its own digit, the picked one included. A chosen card is filled
    in the tint of an ok chip, so its "recommended" chip keeps a ground of its own there."""
    url = serve(named_source("alert-review"))
    record_claim(serve.page_dir)
    # A thread on the first card brings a pin to its corner, where the seats are: the
    # answer's own receipt is a status-only row, which never stands as a pin.
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": "Three probes in a row would still have caught the March outage.",
            "anchor": {"element": "ar-canary-consecutive"},
        },
    )
    page = open_page(browser, url)
    resized(page, 1440, 900)
    page.keyboard.press("m")
    expect(page.locator("#ar-canary-decision")).to_be_focused()
    page.keyboard.press("2")
    expect(page.locator("#ar-canary-suppress")).to_have_attribute("selected", "")
    pin = page.locator('[data-lf-margin-for="ar-canary-consecutive"]')
    expect(pin).to_have_attribute("data-lf-place", "pin")
    expect(pin).to_be_visible()
    rendered(page)
    clear = page.evaluate(
        """() => {
          const pin = document.querySelector(
            '[data-lf-margin-for="ar-canary-consecutive"] .lf-margin-entry'
          ).getBoundingClientRect();
          const card = document.getElementById('ar-canary-consecutive');
          return ['.lf-pick', '.lf-key-badge'].map((seat) => {
            const box = card.querySelector(seat).getBoundingClientRect();
            return pin.right <= box.left || box.right <= pin.left
              || pin.bottom <= box.top || box.bottom <= pin.top;
          });
        }"""
    )
    assert clear == [True, True], "the pin stands over the first card's seat"
    seats = page.evaluate(
        """() => [...document.querySelectorAll('#ar-canary-choice lf-option')].map((o) => {
          const badge = o.querySelector('.lf-key-badge');
          const box = badge.getBoundingClientRect();
          return {worn: 'lfKeyFace' in badge.dataset,
                  top: box.top - o.getBoundingClientRect().top};
        })"""
    )
    assert all(seat["worn"] for seat in seats), seats
    assert len({round(seat["top"]) for seat in seats}) == 1, seats
    expect(
        page.locator(".lf-command-binding-badges .lf-command-binding-badge")
    ).to_have_count(0)
    page.keyboard.press("1")
    chosen = page.locator("#ar-canary-consecutive")
    expect(chosen).to_have_attribute("selected", "")
    grounds = chosen.evaluate(
        """o => [getComputedStyle(o).backgroundColor,
                 getComputedStyle(o.querySelector('strong'), '::after').backgroundColor]"""
    )
    assert grounds[0] != grounds[1], grounds


def test_a_pick_the_page_only_reports_can_still_be_pointed_at(browser, serve):
    """An authored pick without a live control is a check with an accessible name.

    The selected state does not introduce a visible status caption or new page words,
    and the generated fallback remains outside the diff's authored-text reading.
    """
    url = serve(CARRIED_PAGE)
    page = open_page(browser, live_url(url))
    mark = page.locator("#c-lax .lf-pick")
    assert mark.get_attribute("role") == "img"
    assert mark.get_attribute("aria-label") == "selected: Lax cookie"
    assert mark.evaluate("el => el.textContent") == ""
    assert_selected_mark(mark)

    # The generated check is not authored text, so rewording another option marks only
    # that option in the version comparison.
    d = serve.page_dir
    stamp_page(
        d,
        CARRIED_PAGE.replace("Suits the mobile client", "Suits the mobile client best"),
        "two",
    )
    wait_for_revision(page, 2)
    compare_with(page)
    page.wait_for_function(
        "() => document.querySelectorAll('[data-lf-ins-block]').length > 0"
    )
    assert page.evaluate(
        "() => [...document.querySelectorAll('[data-lf-ins-block]')].map(e => e.id)"
    ) == ["c-bearer"], "the diff read the mark as text the base version lacked"


def test_an_added_option_renders_its_markdown_and_keeps_its_source(browser, serve):
    """The user's own option reads as the inline Markdown they typed, on arrival and
    after a reload, and the log keeps the words as typed."""
    page = open_page(browser, live_url(serve(QUESTION_PAGE)))
    group = page.locator("#jobs")
    write(text_field(group, name="Another option"), "Keep **both** routes")
    group.get_by_role("button", name="Add and select option").click()
    added = group.locator("lf-option[data-lf-added]")
    expect(added.locator("strong")).to_have_text("both")
    round_trip(page)
    page.reload(wait_until="load")
    expect(added.locator("strong")).to_have_text("both")

    group.locator("#job-heater").click()
    round_trip(page)
    adds = [
        event["detail"]
        for event in events_model.read_events(serve.page_dir)
        if event.get("kind") == "action" and event.get("verb") == "add"
    ]
    option = added.get_attribute("id")
    assert adds == [{"option": option, "text": "Keep **both** routes"}]
    expect(added.locator("strong")).to_have_text("both")

    # A revision can supply the row for the user's pick. Only that row stays.
    (serve.page_dir / "index.html").write_text(
        QUESTION_PAGE.replace(
            "</lf-options>",
            f'<lf-option id="{option}">Keep both routes open</lf-option></lf-options>',
            1,
        )
    )
    expect(group.get_by_text("Keep both routes open", exact=True)).to_be_visible()
    row = group.locator(f'lf-option[id="{option}"]')
    expect(row).to_have_count(1)
    expect(row).to_have_attribute("selected", "")


def test_an_option_set_as_a_paragraph_starts_under_its_title_as_a_sentence_does(
    browser, serve
):
    """Authors write a card's consequence after its title as a plain sentence, as one
    holding an inline element, or as a paragraph, and each reads as one card: the
    paragraph's own margin would set it further under the title, even where facts dock
    beside it, and the title's margin would set the sentence with an element lower than a
    plain one. The facts dock level with the title whether or not a tag follows it, so
    the figures line up from card to card."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "option shapes",
                '<lf-group id="shapes-q" label="How should it roll out?">'
                '<lf-options id="shapes">'
                '<lf-option id="sentence" label="Ship it"><strong>Ship it</strong> The cohort gets it now.'
                "</lf-option>"
                '<lf-option id="element" label="Stage it"><strong>Stage it</strong> The cohort gets '
                "<em>half</em> now.</lf-option>"
                '<lf-option id="paragraph" label="Hold it"><strong>Hold it</strong> '
                "<p>The cohort waits for the fix.</p></lf-option>"
                '<lf-option id="facts" label="Drop it"><strong>Drop it</strong> '
                '<dl class="lf-facts"><dt>Cost</dt><dd>Low</dd></dl>'
                "<p>The cohort keeps what it has.</p></lf-option>"
                '<lf-option id="tagged" label="Halve it"><strong>Halve it</strong> '
                '<small class="lf-tag">risk: low</small>'
                '<dl class="lf-facts"><dt>Cost</dt><dd>Low</dd></dl>'
                "<p>Half the cohort gets it.</p></lf-option>"
                "</lf-options></lf-group>",
            )
        ),
    )
    gaps = page.evaluate(
        """() => Object.fromEntries(['sentence', 'element', 'paragraph', 'facts'].map((id) => {
          const option = document.getElementById(id);
          const title = option.querySelector('strong');
          const walk = document.createTreeWalker(option, NodeFilter.SHOW_TEXT);
          walk.currentNode = (option.querySelector('dd') ?? title).lastChild;
          let text = walk.nextNode();
          while (!text.data.trim()) text = walk.nextNode();
          const range = document.createRange();
          range.selectNodeContents(text);
          const {top, height} = title.getBoundingClientRect();
          return [id, range.getClientRects()[0].top - top - height / 2];
        }))"""
    )
    for shape in ("element", "paragraph", "facts"):
        assert gaps[shape] == pytest.approx(gaps["sentence"], abs=1), gaps
    plain, tagged = page.evaluate(
        """() => ['facts', 'tagged'].map((id) => {
          const option = document.getElementById(id);
          return option.querySelector('dt').getBoundingClientRect().top
            - option.getBoundingClientRect().top;
        })"""
    )
    assert plain == pytest.approx(tagged, abs=1)


def test_long_names_stay_inside_a_phone(browser, serve):
    """The block an option points at and the picks a settled group names wrap inside
    their box however long the name, and the settled group keeps its whole arrow and
    reads from its own start edge."""
    long = "Move every scheduled export from the shared nightly queue to a queue each"
    path = "packages/exporter/src/internal/scheduling/PerCustomerQueueAllocator.test.ts"
    page = open_page(
        browser,
        serve(
            leaf_page(
                "long names",
                f'<section id="words"><h2>{long}</h2></section>'
                f'<section id="path"><h2>{path}</h2></section>'
                '<lf-group id="which-q"><h2 id="which-h">Which one?</h2>'
                '<lf-options id="which">'
                '<lf-option id="a" for="words">The first</lf-option>'
                '<lf-option id="b" for="path">The second</lf-option>'
                "</lf-options></lf-group>"
                + "".join(
                    f'<lf-group id="{id}-q" dir="{side}"><h2 id="{id}-h">Settled</h2>'
                    f'<lf-options id="{id}" settled><lf-option id="{id}-a" selected>'
                    f"{name}</lf-option></lf-options></lf-group>"
                    for id, side, name in (
                        ("short", "ltr", "Yes"),
                        ("long", "ltr", long),
                        ("solid", "ltr", path),
                        ("rtl", "rtl", long),
                    )
                ),
            )
        ),
        context=browser.new_context(viewport={"width": 390, "height": 844}),
    )
    assert root_overflow(page) == 0
    seen = page.evaluate(
        """() => {
          const box = (el) => el.getBoundingClientRect();
          return {
            refs: [...document.querySelectorAll('.lf-ref')].map((ref) =>
              box(ref).left > box(ref.parentElement).left),
            rows: Object.fromEntries(['short', 'long', 'solid', 'rtl'].map((id) => {
              const row = document.querySelector(`#${id} > .lf-settled`);
              const words = row.firstElementChild;
              const range = document.createRange();
              range.selectNodeContents(words);
              const last = [...range.getClientRects()].at(-1);
              return [id, {
                arrow: getComputedStyle(row, '::before').inlineSize,
                room: box(row).right - box(words).right,
                left: last.left - box(words).left,
                right: box(words).right - last.right,
              }];
            })),
          };
        }"""
    )
    assert seen["refs"] == [True, True]
    rows = seen["rows"]
    assert len({row["arrow"] for row in rows.values()}) == 1, rows
    assert min(row["room"] for row in rows.values()) >= 0, rows
    assert rows["long"]["left"] == pytest.approx(0, abs=1)
    assert rows["rtl"]["right"] == pytest.approx(0, abs=1)


# Questions a double-click on a word of option `a` finds: whether the list takes several
# answers, the option already picked, and whether its Done is pressed.
WORDS_IN_OPTIONS = {
    "nothing-picked": ("", "", False),
    "this-picked": ("", "a", False),
    "other-picked": ("", "b", False),
    "several-other-picked": ("multiple", "b", False),
    "several-done": ("multiple", "a", True),
}
WORDS_IN_OPTIONS_PAGE = leaf_page(
    "Words in options",
    "".join(
        f'<lf-group id="{group}-q"><h2 id="{group}-h">Which queue?</h2>'
        f'<lf-options id="{group}" {several}>'
        + "".join(
            f'<lf-option id="{group}-{one}" label="Queue {one}"'
            f"{' selected' if one == start else ''}><strong>Queue {one}</strong>"
            "<p>The nightly queue starves the largest accounts.</p></lf-option>"
            for one in ("a", "b")
        )
        + "</lf-options></lf-group>"
        for group, (several, start, _) in WORDS_IN_OPTIONS.items()
    ),
)


def press_words(page, option, clicks=1):
    """Click the word "nightly" of an option `clicks` times running, with no words
    selected before."""
    page.mouse.click(4, 4)
    words = page.locator(f"#{option} p")
    words.evaluate("words => words.scrollIntoView({block: 'center'})")
    box = words.bounding_box()
    page.mouse.click(box["x"] + 60, box["y"] + 12, click_count=clicks)


def picked_options(page, group):
    """The last letter of each option of `group` that shows as picked."""
    return page.locator(f"#{group} > lf-option[selected]").evaluate_all(
        "options => options.map((option) => option.id.split('-').at(-1)).join('')"
    )


def user_actions(serve):
    """What the log holds of the user's: each event's kind, or its verb and detail."""
    return [
        (event["verb"], event["detail"]) if event["kind"] == "action" else event["kind"]
        for event in events_model.read_events(serve.page_dir)
        if event["author"] == "user"
    ]


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_double_click_on_an_option_s_word_leaves_the_pick_as_it_was(
    engine, request, serve, subtests
):
    """One press on an option's words picks it at once. A double-click or a triple-click
    there is for the words, which stay selected, and the pick goes back to what it was:
    the log holds the first press's pick and its undo, even where the pick was still on
    its way. Two quick presses on two options leave the second picked."""
    page = open_page(request.getfixturevalue(engine), serve(WORDS_IN_OPTIONS_PAGE))
    for group, (_, start, done) in WORDS_IN_OPTIONS.items():
        if done:
            page.locator(f"#{group} .lf-done").click()
            round_trip(page)
        for clicks in (2, 3):
            with subtests.test(f"{group}, {clicks} clicks"):
                before = user_actions(serve)
                press_words(page, f"{group}-a", clicks)
                round_trip(page)
                assert picked_options(page, group) == start
                assert "nightly" in page.evaluate("getSelection().toString()")
                (verb, _), undo = user_actions(serve)[len(before) :]
                assert (verb, undo) == ("choose", "undo")
    with subtests.test("a pick still on its way"):
        with hold_routes(page, "**/api/event") as held:
            press_words(page, "nothing-picked-a", 2)
            holding(page, held, 1, "the first press's pick")
            assert picked_options(page, "nothing-picked") == ""
        round_trip(page)
        assert picked_options(page, "nothing-picked") == ""
    with subtests.test("one press, then a quick one on another option"):
        press_words(page, "nothing-picked-a")
        assert picked_options(page, "nothing-picked") == "a"
        press_words(page, "nothing-picked-b")
        assert picked_options(page, "nothing-picked") == "b"


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_double_press_on_an_option_is_one_press(engine, request, serve, subtests):
    """A double press on an option's mark or its empty ground, off its words, leaves the
    option picked, in a list that takes one answer or several. A press after that takes
    the pick back, by mouse or from the keyboard. A double press that drags on over its
    words is for the words, though it ends past them, and picks nothing."""
    source = leaf_page(
        "Double presses",
        "".join(
            f'<lf-group id="{group}-q"><h2 id="{group}-h">Shall we go?</h2>'
            f'<lf-options id="{group}" {several}><lf-option id="{group}-a"><p>Yes</p></lf-option>'
            f'<lf-option id="{group}-b"><p>No</p></lf-option></lf-options></lf-group>'
            for group, several in (("one", ""), ("some", "multiple"))
        ),
    )
    page = open_page(request.getfixturevalue(engine), serve(source))
    for group in ("one", "some"):
        option = page.locator(f"#{group}-a")
        mark = option.locator("> [part~=mark]")
        for name, spot, at in (
            ("mark", mark, None),
            ("edge", option, {"x": 5, "y": 5}),
        ):
            with subtests.test(f"{group}, {name}"):
                for clicks in (2, 3):
                    spot.click(click_count=clicks, position=at)
                    assert picked_options(page, group) == "a"
                    spot.click(position=at)
                    assert picked_options(page, group) == ""
                spot.click(click_count=2, position=at)
                mark.focus()
                page.keyboard.press("Space")
                assert picked_options(page, group) == ""
        with subtests.test(f"{group}, dragged"):
            words = option.locator("p").bounding_box()
            box = option.bounding_box()
            y = words["y"] + words["height"] / 2
            page.mouse.move(words["x"] + 4, y)
            page.mouse.down()
            page.mouse.up()
            page.mouse.down(click_count=2)
            page.mouse.move(box["x"] + box["width"] - 4, y, steps=4)
            page.mouse.up(click_count=2)
            assert picked_options(page, group) == ""
            assert "Yes" in page.evaluate("getSelection().toString()")
    round_trip(page)


TWO_QUESTIONS_PAGE = leaf_page(
    "Double presses",
    "".join(
        f'<lf-group id="{group}-q"><h2 id="{group}-h">Shall we go?</h2>'
        f'<lf-options id="{group}"><lf-option id="{group}-a"><p>Yes</p></lf-option>'
        f'<lf-option id="{group}-b"><p>No</p></lf-option></lf-options></lf-group>'
        for group in ("first", "later")
    ),
)


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
@pytest.mark.parametrize(
    ("earlier", "picked"),
    [
        ("first-b", {"first": "b", "later": ""}),
        ("later-b", {"first": "", "later": "b"}),
    ],
)
def test_a_dragged_double_press_picks_nothing_while_an_earlier_pick_is_on_its_way(
    engine, request, serve, earlier, picked
):
    """A double press that drags on over an option's words takes back the pick its first
    press made, though an earlier pick, in another question or the same one, is still on
    its way to the log as it lands. The earlier pick stands."""
    page = open_page(request.getfixturevalue(engine), serve(TWO_QUESTIONS_PAGE))
    with hold_routes(page, "**/api/event") as held:
        page.locator(f"#{earlier} > [part~=mark]").click()
        holding(page, held, 1, "the earlier pick")
        option = page.locator("#later-a")
        words = option.locator("p").bounding_box()
        box = option.bounding_box()
        y = words["y"] + words["height"] / 2
        page.mouse.move(words["x"] + 4, y)
        page.mouse.down()
        page.mouse.up()
        page.mouse.down(click_count=2)
        page.mouse.move(box["x"] + box["width"] - 4, y, steps=4)
        page.mouse.up(click_count=2)
        assert "Yes" in page.evaluate("getSelection().toString()")
    round_trip(page)
    assert {group: picked_options(page, group) for group in picked} == picked
    assert user_actions(serve)[-1] == "undo"


def test_undo_waits_while_an_older_pick_is_on_its_way(browser, serve):
    """⌘Z takes nothing while an older pick than the newest is still on its way to the
    log, since that pick may change which gesture is the user's newest."""
    page = open_page(browser, serve(TWO_QUESTIONS_PAGE))
    with hold_routes(page, "**/api/event") as held:
        page.locator("#first-b > [part~=mark]").click()
        holding(page, held, 1, "the older pick")
        page.locator("#later-a > [part~=mark]").click()
        page.keyboard.press("ControlOrMeta+z")
        assert picked_options(page, "later") == "a"
    round_trip(page)
    assert picked_options(page, "first") == "b"
    assert picked_options(page, "later") == "a"
    assert "undo" not in user_actions(serve)


@pytest.mark.parametrize("group", ["other-picked", "several-other-picked"])
def test_a_pick_a_double_click_took_back_stays_back_when_the_user_adds_an_option(
    browser, serve, group
):
    """The words of an option the user is adding remember the pick they were written
    beside, and a pick that went back with a double-click isn't one: adding the option
    leaves the option the double-click fell on unpicked."""
    page = open_page(browser, serve(WORDS_IN_OPTIONS_PAGE))
    field = text_field(page.locator(f"#{group}"), name="Another option")
    write(field, "Pause the queue")
    press_words(page, f"{group}-a", 2)
    round_trip(page)
    field.press("Enter")
    round_trip(page)
    added = page.locator(f"#{group} > lf-option[data-lf-added]")
    expect(added).to_have_attribute("selected", "")
    kept = ["several-other-picked-b"] if WORDS_IN_OPTIONS[group][0] else []
    assert user_actions(serve)[-1] == (
        "choose",
        {"value": [*kept, added.get_attribute("id")]},
    )


def test_a_double_click_on_a_shown_pick_leaves_its_question_asked(browser, serve):
    """A question asked again shows the pick the user gave before, and one press on it
    answers with that pick. A double-click on its words is for the words: the pick still
    shows and the question is still asked."""
    page = open_page(browser, serve(WORDS_IN_OPTIONS_PAGE))
    group = "this-picked"
    expect_questions_answered(page, "0/5")
    press_words(page, f"{group}-a", 2)
    round_trip(page)
    assert picked_options(page, group) == "a"
    expect_questions_answered(page, "0/5")
    press_words(page, f"{group}-a")
    assert picked_options(page, group) == "a"
    expect_questions_answered(page, "1/5")


def test_a_drawn_options_text_is_its_author_s(browser, serve):
    """A page's script that reads a drawn option gets the words its author wrote, spaces
    included, with the digit showing and the option picked."""
    words = {
        "noon": "Leave at  noon",
        "dusk": "Leave at <em>dusk</em> with Ana",
        "aisle": "<strong>Aisle</strong><p>Easy to stand.</p>",
    }
    page = open_page(
        browser,
        serve(
            leaf_page(
                "words",
                '<lf-group id="day"><h2 id="day-h">Which day?</h2><lf-options id="days">'
                f'<lf-option id="noon">{words["noon"]}</lf-option>'
                f'<lf-option id="dusk">{words["dusk"]}</lf-option></lf-options></lf-group>'
                '<lf-group id="seat"><h2 id="seat-h">Which seats?</h2>'
                '<lf-options id="seats" multiple>'
                f'<lf-option id="aisle" label="Aisle">{words["aisle"]}</lf-option>'
                "</lf-options></lf-group>",
            )
        ),
    )
    for option in words:
        page.locator(f"#{option} .lf-pick").focus()
        page.keyboard.press("Space")
        expect(page.locator(f"#{option}")).to_have_attribute("selected", "")
        expect(page.locator(f"#{option} > .lf-key-badge")).to_be_visible()
        assert page.locator(f"#{option}").evaluate("el => el.textContent") == re.sub(
            "<[^>]*>", "", words[option]
        )


def test_options_laid_across_share_one_row_or_stack(browser, serve):
    """Options laid `across` share one row of equal columns where each gets its least
    width, whether they are names alone or titled, and otherwise stack all together. An
    option the user adds, the field and Done never disturb the row."""
    source = leaf_page(
        "proportional options across",
        '<div id="pane">'
        '<lf-group id="bare-q" label="Disposition">'
        '<h2 id="bare-h">Disposition</h2>'
        '<lf-options id="bare" across closed>'
        '<lf-option id="b-fix">Fix</lf-option>'
        '<lf-option id="b-escalate" recommended>Escalate to engineering</lf-option>'
        '<lf-option id="b-refund">Refund</lf-option>'
        '<lf-option id="b-close">Close</lf-option>'
        "</lf-options></lf-group>"
        '<lf-group id="open-q" label="Actions">'
        '<h2 id="open-h">Actions</h2>'
        '<lf-options id="open" across multiple>'
        '<lf-option id="o-fix">Fix</lf-option>'
        '<lf-option id="o-escalate" recommended>Escalate to engineering</lf-option>'
        '<lf-option id="o-refund">Refund</lf-option>'
        '<lf-option id="o-close">Close</lf-option>'
        "</lf-options></lf-group>"
        '<lf-group id="cards-q" label="Approach">'
        '<h2 id="cards-h">Approach</h2>'
        '<lf-options id="cards" across closed>'
        '<lf-option id="c-fix" label="Fix"><strong>Fix</strong> Patch it.</lf-option>'
        '<lf-option id="c-escalate" label="Escalate to engineering" recommended>'
        "<strong>Escalate to engineering</strong> Hand it to the owning team.</lf-option>"
        '<lf-option id="c-close" label="Close"><strong>Close</strong> Resolve now.</lf-option>'
        "</lf-options></lf-group>"
        '<lf-group id="seven-q" label="Many">'
        '<h2 id="seven-h">Many</h2>'
        '<lf-options id="seven" across closed>'
        + "".join(f'<lf-option id="s-{i}">Opt {i}</lf-option>' for i in range(1, 8))
        + "</lf-options></lf-group>"
        "</div>",
        head="<style>#pane { width: 800px; max-width: 100%; }</style>",
        layout=None,
    )
    page = open_page(browser, serve(source))
    read_group = """(id) => {
      const group = document.getElementById(id);
      const gr = group.getBoundingClientRect();
      const gs = getComputedStyle(group);
      const innerWidth = gr.width - parseFloat(gs.borderLeftWidth) - parseFloat(gs.borderRightWidth);
      const opts = [...group.querySelectorAll(':scope > lf-option:not([data-lf-added])')].map((el) => {
        const r = el.getBoundingClientRect();
        return {
          id: el.id,
          x: Math.round(r.x),
          y: Math.round(r.y),
          width: Math.round(r.width),
          height: Math.round(r.height),
        };
      });
      const spanning = [...group.querySelectorAll(':scope > lf-option[data-lf-added], :scope > [part~="another"]')]
        .map((el) => Math.round(el.getBoundingClientRect().width));
      return { innerWidth: Math.round(innerWidth), opts, spanning };
    }"""

    resized(page, 1280, 900)
    bare = page.evaluate(read_group, "bare")
    assert len({o["y"] for o in bare["opts"]}) == 1, bare
    assert [o["x"] for o in bare["opts"]] == sorted({o["x"] for o in bare["opts"]}), (
        bare
    )
    widths = [o["width"] for o in bare["opts"]]
    assert max(widths) - min(widths) <= 2, bare
    assert len({o["height"] for o in bare["opts"]}) == 1, bare

    # Another option and a long user-added option stay full width and never disturb the
    # authored options' column widths.
    open_before = page.evaluate(read_group, "open")
    for width in open_before["spanning"]:
        assert width == pytest.approx(open_before["innerWidth"], abs=2), open_before
    field = text_field(
        page.locator("#open .lf-another"), name="Another option", exact=True
    )
    write(
        field,
        "A long user-added option sentence that would exceed the row width if it sized the columns",
    )
    page.keyboard.press("Enter")
    round_trip(page)
    open_after = page.evaluate(read_group, "open")
    assert len(open_after["spanning"]) == 2, open_after
    for width in open_after["spanning"]:
        assert width == pytest.approx(open_after["innerWidth"], abs=2), open_after
    assert [(o["x"], o["width"]) for o in open_after["opts"]] == [
        (o["x"], o["width"]) for o in open_before["opts"]
    ], (open_before, open_after)

    # Titled cards laid across keep equal column widths.
    cards = page.evaluate(read_group, "cards")
    assert len({o["y"] for o in cards["opts"]}) == 1, cards
    card_widths = [o["width"] for o in cards["opts"]]
    assert max(card_widths) - min(card_widths) <= 2, cards

    # Seven or more bare-label options always stack at full width without implicit columns.
    seven = page.evaluate(read_group, "seven")
    assert len({o["x"] for o in seven["opts"]}) == 1, seven
    assert [o["y"] for o in seven["opts"]] == sorted({o["y"] for o in seven["opts"]}), (
        seven
    )
    for opt in seven["opts"]:
        assert opt["width"] == pytest.approx(seven["innerWidth"], abs=2), opt

    # Where the row can't hold all 4, they stack together into 1 column (at 600px, 3 of 4
    # would fit if columns wrapped piecemeal).
    resized(page, 600, 900)
    narrow_bare = page.evaluate(read_group, "bare")
    assert len({o["x"] for o in narrow_bare["opts"]}) == 1, narrow_bare
    assert [o["y"] for o in narrow_bare["opts"]] == sorted(
        {o["y"] for o in narrow_bare["opts"]}
    ), narrow_bare
    for opt in narrow_bare["opts"]:
        assert opt["width"] == pytest.approx(narrow_bare["innerWidth"], abs=2), opt
    narrow_open = page.evaluate(read_group, "open")
    assert len({o["x"] for o in narrow_open["opts"]}) == 1, narrow_open
    for width in narrow_open["spanning"]:
        assert width == pytest.approx(narrow_open["innerWidth"], abs=2), narrow_open


def test_the_recommendation_follows_the_name_and_a_printed_pick_keeps_its_check(
    browser, serve
):
    """Bare-label `recommended` options render their chip via `::after` on screen so
    sibling labels align on their first word and `inline-flex` rich spans stay on the
    first line; titled cards keep `::before`, and `@media print` keeps both
    `recommended` (`::before`) and the plain `✓` check (`::after`) without collision."""
    source = leaf_page(
        "Bare-label recommended placement",
        """<h1>Decision</h1>
<lf-group id="g-plain" label="Plain">
  <lf-options id="plain" closed>
    <lf-option id="p-rec" recommended>Roll back to 4.11</lf-option>
    <lf-option id="p-other">Drain eu-west traffic</lf-option>
    <lf-option id="p-both" recommended selected>Keep 4.12 with cap</lf-option>
  </lf-options>
</lf-group>
<lf-group id="g-rich" label="Rich">
  <lf-options id="rich" closed>
    <lf-option id="r-rec" recommended><span class="opt-line"><strong>Plan Config A · 4 workers</strong> <span>1,240 req/s · 180 ms · 0.04%</span> <small class="lf-tag ok">top feasible</small></span></lf-option>
    <lf-option id="r-other"><span class="opt-line"><strong>Plan Config B · 2 workers</strong> <span>780 req/s · 240 ms · 0.12%</span> <small class="lf-tag">baseline</small></span></lf-option>
  </lf-options>
</lf-group>
<div id="tight-wrap">
  <lf-group id="g-tight" label="Tight rich">
    <lf-options id="tight" closed>
      <lf-option id="t-rec" recommended><span class="opt-line"><strong>Plan Config A · 4 workers</strong> <span>1,240 req/s · 180 ms · 0.04%</span> <small class="lf-tag ok">top feasible</small></span></lf-option>
      <lf-option id="t-other"><span class="opt-line"><strong>Plan Config B · 2 workers</strong> <span>780 req/s · 240 ms · 0.12%</span> <small class="lf-tag">baseline</small></span></lf-option>
    </lf-options>
  </lf-group>
</div>
<lf-group id="g-refs" label="Refs">
  <lf-options id="refs" closed>
    <lf-option id="ref-rec" for="sec-a" recommended>Ship with the resend.</lf-option>
    <lf-option id="ref-other" for="sec-b">Hold for the vendor.</lf-option>
  </lf-options>
</lf-group>
<lf-group id="g-cards" label="Cards">
  <lf-options id="cards" closed>
    <lf-option id="c-rec" label="Canary clients" recommended selected><small class="lf-tag">effort: low</small> <strong>Canary clients</strong> Roll out to 5% first.</lf-option>
    <lf-option id="c-other" label="Full cutover"><strong>Full cutover</strong> Switch all traffic.</lf-option>
  </lf-options>
</lf-group>
<section id="sec-a"><h3>Stall</h3><p>Details.</p></section>
<section id="sec-b"><h3>Plan</h3><p>Details.</p></section>""",
        head="""<style>
.opt-line { display: inline-flex; align-items: baseline; gap: 10px; flex-wrap: wrap;
  font: var(--lf-font-widget); }
#tight-wrap { width: 580px; }
</style>""",
    )
    page = open_page(browser, serve(source))
    resized(page, 1280, 900)

    read = """() => {
      const firstWord = (id) => {
        const el = document.getElementById(id);
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
          acceptNode: (n) => n.parentElement.closest('[data-lf-gen]')
            ? NodeFilter.FILTER_REJECT
            : (n.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
        });
        const node = walk.nextNode();
        const range = document.createRange();
        range.selectNodeContents(node);
        const r = range.getClientRects()[0];
        const b = getComputedStyle(el, '::before');
        const a = getComputedStyle(el, '::after');
        return {
          x: r.x,
          before: { content: b.content },
          after: { content: a.content, bg: a.backgroundColor },
        };
      };
      const richLine = (id) => {
        const el = document.getElementById(id);
        const opt = el.getBoundingClientRect();
        const line = el.querySelector('.opt-line').getBoundingClientRect();
        return { lineTopOffset: line.top - opt.top, lineHeight: line.height, optHeight: opt.height };
      };
      const refOverlap = (id) => {
        const el = document.getElementById(id);
        const ref = el.querySelector('[part~="ref"]').getBoundingClientRect();
        const text = el.querySelector('[data-lf-authored="text"]').firstChild;
        const range = document.createRange();
        range.selectNodeContents(text);
        const words = range.getBoundingClientRect();
        const after = getComputedStyle(el, '::after');
        // The chip is inline text, whose width no style reports, so it is measured as drawn.
        const ruler = document.createElement('canvas').getContext('2d');
        ruler.font = after.font;
        const chipRight = words.right + parseFloat(after.marginLeft)
          + ruler.measureText(after.content.slice(1, -1)).width;
        return { chipRight, refLeft: ref.left, sameLine: Math.abs(words.top - ref.top) < 6 };
      };
      const cardTitle = () => {
        const title = document.querySelector('#c-rec > strong');
        return { title: { content: getComputedStyle(title, '::after').content } };
      };
      return {
        plain: Object.fromEntries(['p-rec', 'p-other', 'p-both'].map((id) => [id, firstWord(id)])),
        rich: Object.fromEntries(['r-rec', 'r-other'].map((id) => [id, { ...firstWord(id), ...richLine(id) }])),
        tight: Object.fromEntries(['t-rec', 't-other'].map((id) => [id, { ...firstWord(id), ...richLine(id) }])),
        refs: { ...Object.fromEntries(['ref-rec', 'ref-other'].map((id) => [id, firstWord(id)])), overlap: refOverlap('ref-rec') },
        card: { ...firstWord('c-rec'), ...cardTitle() },
      };
    }"""

    screen = page.evaluate(read)

    # Stacked plain bare-label options align on their first word and use ::after.
    assert screen["plain"]["p-rec"]["x"] == pytest.approx(
        screen["plain"]["p-other"]["x"], abs=1
    ), screen["plain"]
    assert screen["plain"]["p-both"]["x"] == pytest.approx(
        screen["plain"]["p-other"]["x"], abs=1
    ), screen["plain"]
    for opt_id in ("p-rec", "p-both"):
        opt = screen["plain"][opt_id]
        assert opt["before"]["content"] == "none", (opt_id, opt)
        assert "recommended" in opt["after"]["content"], (opt_id, opt)
        assert opt["after"]["bg"] != "rgba(0, 0, 0, 0)", (opt_id, opt)

    # Rich inline-flex bare-label options align on x, stay on line 1, and fit beside ::after.
    r_rec, r_other = screen["rich"]["r-rec"], screen["rich"]["r-other"]
    assert r_rec["x"] == pytest.approx(r_other["x"], abs=1), screen["rich"]
    assert r_rec["lineTopOffset"] == pytest.approx(r_other["lineTopOffset"], abs=1.5), (
        screen["rich"]
    )
    assert r_rec["optHeight"] == pytest.approx(r_other["optHeight"], abs=1.5), screen[
        "rich"
    ]
    assert r_rec["before"]["content"] == "none", r_rec
    assert "recommended" in r_rec["after"]["content"], r_rec

    # When the container holds the inline-flex span on one line but not the chip beside
    # it, the inline-flex span stays on one line aligned with its sibling while only the
    # trailing chip wraps.
    t_rec, t_other = screen["tight"]["t-rec"], screen["tight"]["t-other"]
    assert t_rec["x"] == pytest.approx(t_other["x"], abs=1), screen["tight"]
    assert t_rec["lineTopOffset"] == pytest.approx(t_other["lineTopOffset"], abs=1.5), (
        screen["tight"]
    )
    assert t_rec["lineHeight"] == pytest.approx(t_other["lineHeight"], abs=1.5), screen[
        "tight"
    ]
    assert t_rec["optHeight"] > t_other["optHeight"] + 10, screen["tight"]

    # Bare-label rows with `for="..."` align on x and keep the trailing chip clear of the floated ref.
    assert screen["refs"]["ref-rec"]["x"] == pytest.approx(
        screen["refs"]["ref-other"]["x"], abs=1
    ), screen["refs"]
    assert screen["refs"]["ref-rec"]["before"]["content"] == "none", screen["refs"]
    assert "recommended" in screen["refs"]["ref-rec"]["after"]["content"], screen[
        "refs"
    ]
    assert screen["refs"]["overlap"]["sameLine"], screen["refs"]["overlap"]
    assert (
        screen["refs"]["overlap"]["chipRight"] < screen["refs"]["overlap"]["refLeft"]
    ), screen["refs"]["overlap"]

    # A titled card draws it after the title's last word.
    assert screen["card"]["before"]["content"] == "none", screen["card"]
    assert screen["card"]["after"]["content"] == "none", screen["card"]
    assert "recommended" in screen["card"]["title"]["content"], screen["card"]

    # Paper keeps both the recommendation and a plain `✓` for the pick, the check clear of
    # the chip's ground.
    page.emulate_media(media="print")
    printed = page.evaluate("""() => Object.fromEntries(
      ['p-rec', 'p-other', 'p-both', 'c-rec'].map((id) => {
        const el = document.getElementById(id);
        const b = getComputedStyle(el, '::before');
        const a = getComputedStyle(el, '::after');
        return [id, {
          before: { content: b.content, bg: b.backgroundColor },
          after: { content: a.content, bg: a.backgroundColor },
        }];
      })
    )""")
    assert printed["p-rec"]["before"]["content"] == "none", printed["p-rec"]
    assert "recommended" in printed["p-rec"]["after"]["content"], printed["p-rec"]
    assert printed["p-other"]["before"]["content"] == "none", printed["p-other"]
    assert printed["p-other"]["after"]["content"] == "none", printed["p-other"]
    assert printed["p-both"]["before"]["content"] == '"✓"', printed["p-both"]
    assert printed["p-both"]["before"]["bg"] == "rgba(0, 0, 0, 0)", printed["p-both"]
    assert "recommended" in printed["p-both"]["after"]["content"], printed["p-both"]
    assert printed["c-rec"]["after"]["content"] == '"✓"', printed["c-rec"]
    assert printed["c-rec"]["after"]["bg"] == "rgba(0, 0, 0, 0)", printed["c-rec"]


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_the_recommendation_stands_on_the_line_of_a_name_inside_the_authors_element(
    engine, request, serve, subtests
):
    """Where a card has no `strong` of its own, its one chip ends the first line, and the
    name stands where a card without a chip has it, as does a later figure. A picture
    that opens a card stands beside the chip where it fits, and under it otherwise."""
    shapes = {
        "row": '<div class="row"><strong class="name">Roll back</strong><b>0.33%</b></div>',
        "heading": '<h4 class="name">Roll back</h4><dl class="lf-facts"><dt>Cost</dt>'
        "<dd>$20</dd><dt>Days</dt><dd>2</dd><dt>Risk</dt><dd>Low</dd></dl>",
        "picture": '<figure class="name"><svg width="80" height="20"></svg></figure>',
        "drawing": '<svg class="lf-drawing name" viewBox="0 0 80 20"></svg>',
    }
    case = (
        '<p>Why.</p><figure class="later"><svg width="80" height="20"></svg></figure>'
    )
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "names in elements",
                "".join(
                    f'<lf-group id="{shape}-ask" label="Which?"><lf-options id="{shape}" closed>'
                    f'<lf-option id="{shape}-rec" label="A" recommended>{inside}{case}</lf-option>'
                    f'<lf-option id="{shape}-not" label="B">{inside}{case}</lf-option>'
                    "</lf-options></lf-group>"
                    for shape, inside in shapes.items()
                ),
                head="<style>.row { display: flex; justify-content: space-between }"
                "h4, figure { margin: 0 }</style>",
            )
        ),
    )
    read = """card => {
      const top = (at) => card.querySelector(at).getBoundingClientRect().top
        - card.getBoundingClientRect().top;
      const chip = getComputedStyle(card, '::before');
      return {
        advised: chip.content.includes('recommended'),
        chip: parseFloat(chip.marginTop) + parseFloat(chip.height),
        name: top('.name'),
        later: top('.later'),
      };
    }"""
    for shape in shapes:
        with subtests.test(shape):
            advised = page.locator(f"#{shape}-rec").evaluate(read)
            plain = page.locator(f"#{shape}-not").evaluate(read)
            assert (advised["advised"], plain["advised"]) == (True, False)
            under = advised["chip"] if shape == "drawing" else 0
            for part in ("name", "later"):
                assert advised[part] == pytest.approx(plain[part] + under, abs=1), part


@pytest.mark.watch_shifts
def test_picking_an_option_pops_its_check_only_on_live_picks(browser, serve):
    """A picked option's check (`::before`) pops in on transform and opacity alone,
    using `--lf-motion-mark` and `--lf-motion-ease`, across cards, single-pick rows,
    multiple checkboxes, and opened settled groups. Authored `selected` defaults,
    replayed log picks, settled reveals, quoted exhibits, unchecking, and
    `prefers-reduced-motion: reduce` stay at rest."""
    source = leaf_page(
        "Option check pop",
        """<h1>Option check pop</h1>
<lf-group id="g-cards" label="Cards"><h2>Cards</h2>
<lf-options id="cards">
  <lf-option id="card-a" label="Card A" selected><strong>Card A</strong> First case.</lf-option>
  <lf-option id="card-b" label="Card B"><strong>Card B</strong> Second case.</lf-option>
</lf-options></lf-group>
<lf-group id="g-multi" label="Multi"><h2>Multi</h2>
<lf-options id="multi" multiple>
  <lf-option id="m-a" selected>First box</lf-option>
  <lf-option id="m-b">Second box</lf-option>
</lf-options></lf-group>
<lf-group id="g-replayed" label="Replayed"><h2>Replayed</h2>
<lf-options id="replayed">
  <lf-option id="rep-a">Replayed row</lf-option>
  <lf-option id="rep-b">Other row</lf-option>
</lf-options></lf-group>
<lf-group id="g-done" label="Settled"><h2>Settled</h2>
<lf-options id="done" settled>
  <lf-option id="done-a" label="Done A" selected><strong>Done A</strong> Chosen.</lf-option>
  <lf-option id="done-b" label="Done B"><strong>Done B</strong> Other.</lf-option>
</lf-options></lf-group>
<lf-sample id="quoted" label="Quoted">
  <lf-options id="exhibit">
    <lf-option id="ex-a" selected>Quoted row</lf-option>
    <lf-option id="ex-b">Quoted other</lf-option>
  </lf-options>
</lf-sample>""",
    )
    url = serve(source)
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "replayed",
            "verb": "choose",
            "detail": {"value": ["rep-a"]},
            "answered": True,
        },
    )
    context = browser.new_context(
        viewport={"width": 1200, "height": 900},
        color_scheme="light",
        reduced_motion="no-preference",
    )
    page = open_page(browser, url, context=context, init_script=HOLD_MOTION)

    read_held_pops = """() => window.__lfHeld
        .filter((anim) => anim.effect?.target?.closest?.('lf-option'))
        .map((anim) => {
          const target = anim.effect.target;
          const timing = anim.effect.getTiming();
          const frames = anim.effect.getKeyframes().map((frame) =>
            Object.fromEntries(
              Object.entries(frame).filter(
                ([k]) => !['offset', 'computedOffset', 'easing', 'composite'].includes(k),
              ),
            ),
          );
          return {
            option: target.closest('lf-option').id,
            isMark: target.classList.contains('lf-pick'),
            pseudoElement: anim.effect.pseudoElement,
            duration: timing.duration,
            easing: timing.easing,
            frames,
          };
        })"""
    read_mark_style = """(id) => {
      const style = getComputedStyle(document.querySelector(`#${id} .lf-pick`), '::before');
      return { opacity: style.opacity, transform: style.transform };
    }"""
    finish_held = "() => window.__lfHeld.slice().forEach((anim) => anim.finish())"

    # Initial load: authored `selected` defaults, carried log replay, collapsed settled
    # group, and quoted exhibit must not animate.
    expect(page.locator("#rep-a")).to_have_attribute("selected", "")
    assert page.evaluate(read_held_pops) == []

    # Expanding a settled group reveals its already-selected option without popping it.
    page.locator("#done .lf-settled").click()
    expect(page.locator("#done-a")).to_be_visible()
    assert page.evaluate(read_held_pops) == []

    # Live picks across titled cards, single-pick bare rows, multiple bare rows, and an
    # opened settled group all pop the check mark on `::before` using `--lf-motion-mark`
    # and `--lf-motion-ease`, animating only `transform` and `opacity`.
    expected_timing = {
        "duration": motion_timing.motion_time(page, "--lf-motion-mark"),
        "easing": motion_timing.motion_easing(page, "--lf-motion-ease"),
    }
    for index, option_id in enumerate(("card-b", "rep-b", "m-b", "done-b")):
        page.locator(f"#{option_id}").click()
        expect(page.locator(f"#{option_id}")).to_have_attribute("selected", "")
        pops = page.evaluate(read_held_pops)
        assert len(pops) == 1, (option_id, pops)
        pop = pops[0]
        assert pop["option"] == option_id and pop["isMark"], pop
        assert pop["pseudoElement"] == "::before", pop
        if index == 0:
            assert pop["duration"] == expected_timing["duration"], pop
            assert pop["easing"] == expected_timing["easing"], pop
            assert [set(frame) for frame in pop["frames"]] == [
                {"transform", "opacity"},
                {"transform", "opacity"},
            ], pop
            assert pop["frames"][0]["opacity"] == "0", pop
            assert pop["frames"][-1]["opacity"] == "1", pop
            assert "scale(" in pop["frames"][0]["transform"], pop
            assert pop["frames"][-1]["transform"] == "scale(1)", pop
            at_start = page.evaluate(read_mark_style, option_id)
            assert at_start["opacity"] == "0" and at_start["transform"] != "none", (
                at_start
            )
        page.evaluate(finish_held)
        assert page.evaluate(read_held_pops) == []
        if index == 0:
            assert page.evaluate(read_mark_style, option_id) == {
                "opacity": "1",
                "transform": "none",
            }

    # Keyboard picks pop the same way as pointer picks.
    page.locator("#card-a .lf-pick").focus()
    page.keyboard.press("Space")
    expect(page.locator("#card-a")).to_have_attribute("selected", "")
    pops = page.evaluate(read_held_pops)
    assert len(pops) == 1 and pops[0]["option"] == "card-a", pops
    assert pops[0]["isMark"] and pops[0]["pseudoElement"] == "::before", pops
    page.evaluate(finish_held)

    # Unticking a multiple checkbox does not pop.
    page.locator("#m-b").click()
    expect(page.locator("#m-b")).not_to_have_attribute("selected", "")
    assert page.evaluate(read_held_pops) == []

    # Under reduced motion, live picks skip the animation completely.
    page.emulate_media(reduced_motion="reduce")
    page.locator("#card-b").click()
    expect(page.locator("#card-b")).to_have_attribute("selected", "")
    assert page.evaluate(read_held_pops) == []
