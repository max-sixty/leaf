"""A target's cluster of margin entries: its primary action, the secondary entries it
unfolds, their order, and the suggestion actions it keeps reachable through a decision
and its undo."""

import re

import pytest
from click.testing import CliRunner
from in_page import focus
from interact_support import append_carried_log_record, newest_move, record_claim
from playwright.sync_api import expect
from render_cases_interaction import (
    PANEL_PAGE,
    SUGGESTION_PAGE,
    live_url,
    panel_comment,
)
from render_harness import (
    _traffic,
    _until,
    consume_browser_errors,
    http_error_console,
    leaf_page,
    margins_laid_out,
    open_page,
    panel_field,
    resized,
    round_trip,
    sending,
    stamp_page,
    told,
    wait_for_revision,
)

from browser.margin import (
    ACTION_PAGE,
    COMMENT_ON_SUGGESTION,
    MARGIN_ACTIONS_PAGE,
    MARGIN_ENTRY_KEYBOARD_PAGE,
    _unfold,
    _unfold_suggestion_undo,
)
from leaf.commands import cli as cli_model
from leaf.log import event_log as events_model
from leaf.source import render_probes as render_probes_model

pytestmark = pytest.mark.shifts_unsurveyed

COMMENT_ON_SECOND_SUGGESTION = {
    "kind": "comment",
    "author": "agent",
    "revision": 1,
    "text": "This one can wait for the autumn order.",
    "anchor": {"element": "sug-thistle"},
}


@pytest.mark.parametrize("width", [1200, 390])
def test_question_binding_badges_follow_the_visible_margin_entries(
    browser, serve, width
):
    """Question travel shows hoisted answers above fixed chrome, each wearing its digit."""
    context = browser.new_context(
        viewport={"width": width, "height": 900}, reduced_motion="reduce"
    )
    page = open_page(
        browser,
        serve(
            MARGIN_ACTIONS_PAGE,
            website_publication={"agent": "Leaf guide"},
        ),
        context=context,
    )
    page.keyboard.press("m")
    expect(page.locator("#s-replace")).to_be_focused()
    # Each answer wears the digit that runs it in its own face (contribution-controls.js,
    # `entryFace`).
    expect(
        page.locator(
            '[data-lf-margin-for="s-replace"] .lf-margin-entry .lf-key-badge:not(:empty)'
        )
    ).to_have_text(["1", "2"])
    geometry = page.evaluate(
        """() => {
          const item = document.querySelector('[data-lf-margin-for="s-replace"]');
          const controls = [...item.querySelectorAll('.lf-margin-entry')].filter((button) => {
            const box = button.getBoundingClientRect();
            return box.width && /^(Accept|Reject) the /.test(button.ariaLabel);
          });
          return {
            controls: controls.map((control) => {
              const box = control.getBoundingClientRect();
              const face = control.querySelector('.lf-key-badge').getBoundingClientRect();
              return {
                x: box.left, right: box.right, y: box.top, bottom: box.bottom,
                face: {x: face.left + face.width / 2, y: face.top + face.height / 2,
                       half: face.height / 2},
              };
            }),
            foot: innerHeight,
            panel: document.querySelector('.lf-floating-panel').getBoundingClientRect().toJSON(),
          };
        }"""
    )
    assert len(geometry["controls"]) == 2, geometry
    # Inside the window across too: where the pin stands folded, navigating to that question
    # opens it leftward from its toggle.
    for control in geometry["controls"]:
        assert 0 <= control["x"] < control["right"] <= width, geometry
    # Above the window's foot, and clear of the floating panel standing over it.
    panel = geometry["panel"]
    for control in geometry["controls"]:
        assert 0 < control["y"] < control["bottom"] <= geometry["foot"], geometry
        assert (
            control["bottom"] <= panel["top"]
            or control["right"] <= panel["left"]
            or control["x"] >= panel["right"]
        ), geometry
    # Each digit stands on its own control's top edge, its centre over that control, so
    # it reads as that control's, though the pair stand closer than a digit is wide.
    for control in geometry["controls"]:
        face = control["face"]
        assert control["x"] <= face["x"] <= control["right"], geometry
        assert abs(face["y"] - control["y"]) <= face["half"], geometry


# Where the margin's rows stand: in the rail (1440), as pins over the page (700), and as
# pins one of which folds its actions behind `…` (390). At 1200 every row stands in the
# rail, as at 1440.
MARGIN_PLACEMENT_WIDTHS = [1440, 700, 390]


def test_a_touch_screen_names_the_answers_keys_and_wears_none(browser, serve):
    """A phone has no keys to press, so a suggestion's margin answers wear no key face,
    while each still names its digit for a keyboard someone attaches."""
    context = browser.new_context(
        viewport={"width": 390, "height": 900},
        has_touch=True,
        is_mobile=True,
        reduced_motion="reduce",
    )
    page = open_page(
        browser,
        serve(MARGIN_ACTIONS_PAGE, website_publication={"agent": "Leaf guide"}),
        context=context,
    )
    page.keyboard.press("m")
    expect(page.locator("#s-replace")).to_be_focused()
    item = page.locator('[data-lf-margin-for="s-replace"]')
    for answer, digit in (("Accept", "1"), ("Reject", "2")):
        expect(
            item.locator(f".lf-margin-entry[aria-label^='{answer} the ']")
        ).to_have_attribute("aria-keyshortcuts", digit)
    expect(item.locator(".lf-margin-entry .lf-key-badge:not(:empty)")).to_have_count(0)


def test_suggestion_actions_stay_reachable_through_a_decision_and_its_undo(
    browser, serve
):
    """Each suggestion's Accept and Reject are back within reach once its decision is
    undone, in every posture its row takes. Each undo returns the page to where it
    started, so one page walks every posture."""
    page = open_page(browser, serve(MARGIN_ACTIONS_PAGE))
    for width in MARGIN_PLACEMENT_WIDTHS:
        # Let go of the pin the last width left unfolded, so it folds back.
        page.mouse.move(0, 0)
        focus.release_focus(page)
        resized(page, width, 900)
        margins_laid_out(page)
        _decide_and_undo_each_suggestion(page)


def _decide_and_undo_each_suggestion(page):
    for target, outcome in (
        ("s-replace", "accept"),
        ("s-insert", "reject"),
        ("s-delete", "accept"),
    ):
        item = page.locator(f'[data-lf-margin-for="{target}"]')
        _unfold(item)
        applied = int(page.locator("body").get_attribute("data-lf-applied"))
        with sending(page, f"{outcome} {target}"):
            item.get_by_role(
                "button", name=re.compile(f"^{outcome.title()} the ")
            ).click()
        expect(page.locator("body")).to_have_attribute(
            "data-lf-applied", str(applied + 1)
        )
        render_probes_model.wait_until_ready(page)
        margins_laid_out(page)
        undo_control = _unfold_suggestion_undo(page, target)
        applied += 1
        with sending(page, f"undo {target}"):
            undo_control.click()
        expect(page.locator("body")).to_have_attribute(
            "data-lf-applied", str(applied + 1)
        )
        render_probes_model.wait_until_ready(page)
        margins_laid_out(page)
        _unfold(item)
        expect(
            item.get_by_role("button", name=re.compile("^Accept the "))
        ).to_be_visible()
        expect(
            item.get_by_role("button", name=re.compile("^Reject the "))
        ).to_be_visible()


# A block suggestion, whose slots keep their padding transition, beside a paragraph news
# can arrive on.
BLOCK_SUGGESTION_PAGE = leaf_page(
    "Block suggestion",
    """
<h1 id="t">Block suggestion</h1>
<lf-suggestion id="s-block"><lf-old><p>The sample meeting starts at nine in the
  courtyard, and the practice session follows it.</p></lf-old><lf-new><p>The sample
  meeting starts at ten on the covered terrace.</p></lf-new></lf-suggestion>
<p id="crowded-line">Bring a notebook and a pencil.</p>
""",
)


# Hold the suggestion's finite motion at its last frame and read the surviving words'
# top there, then finish it and read the top the page settles to once the retired slot
# is gone.
FOLD_TO_ITS_END = """async (id) => {
  const host = document.getElementById(id);
  const words = host.querySelector(
    ':scope > :is(lf-old, lf-new):not([data-lf-retired])');
  const moves = host.getAnimations({subtree: true}).filter((move) =>
    move.timeline === document.timeline
    && Number.isFinite(move.effect?.getComputedTiming().endTime));
  for (const move of moves) {
    move.pause();
    move.currentTime = move.effect.getComputedTiming().endTime - 1;
  }
  const last = words.getBoundingClientRect().top;
  for (const move of moves) move.finish();
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  return [last, words.getBoundingClientRect().top];
}"""


@pytest.mark.parametrize(
    ("source", "target"),
    [(MARGIN_ACTIONS_PAGE, "s-replace"), (BLOCK_SUGGESTION_PAGE, "s-block")],
    ids=["inline", "block"],
)
def test_a_decided_suggestions_pin_stays_put_when_news_arrives_elsewhere(
    browser, serve, source, target
):
    """A decision changes the surviving words' box, and their pin takes its seat by
    them as the decision lands. Nothing that arrives afterwards moves it: an agent's
    comment on another paragraph re-lays the margin and leaves this pin where the
    decision put it, and the shift watch sees no control move without input. The same
    holds once Undo puts the words back. At 390px the pin perches over the words; an
    inline survivor settles its padding at once, and a block one over the fold, whose
    last frame stands the words where they stay once the retired slot is gone."""
    page = open_page(browser, serve(source))
    resized(page, 390, 900)
    margins_laid_out(page)
    item = page.locator(f'[data-lf-margin-for="{target}"]')

    def news_leaves_the_pin(text):
        margins_laid_out(page)
        settled = item.bounding_box()
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "comment",
                "author": "agent",
                "revision": 1,
                "text": text,
                "anchor": {"element": "crowded-line"},
            },
        )
        told(page)
        margins_laid_out(page)
        after = item.bounding_box()
        assert (after["x"], after["y"]) == pytest.approx(
            (settled["x"], settled["y"]), abs=0.5
        ), (text, settled, after)

    _unfold(item)
    applied = int(page.locator("body").get_attribute("data-lf-applied"))
    with sending(page, f"accept {target}"):
        item.get_by_role("button", name=re.compile("^Accept the ")).click()
    expect(page.locator("body")).to_have_attribute("data-lf-applied", str(applied + 1))
    render_probes_model.wait_until_ready(page)
    # Readiness doesn't wait out finite motion, and the pin follows a block survivor
    # through the fold, so the seat is read once the fold has ended.
    last_frame, settled = page.evaluate(FOLD_TO_ITS_END, target)
    assert settled == pytest.approx(last_frame, abs=0.5), (last_frame, settled)
    news_leaves_the_pin("News after the decision.")

    with sending(page, f"undo {target}"):
        _unfold_suggestion_undo(page, target).click()
    expect(page.locator("body")).to_have_attribute("data-lf-applied", str(applied + 2))
    render_probes_model.wait_until_ready(page)
    page.mouse.move(0, 0)
    focus.release_focus(page)
    news_leaves_the_pin("News after the undo.")


def test_a_margin_entry_carries_a_suggestion_through_its_whole_lifecycle(
    browser, serve
):
    """A suggestion's margin entry goes through each transition to a settled decision.

    A pending user action and an external work claim are different facts. The pending
    action is drawn as its result, with a live Undo in the pressed entry's seat, while
    the work claim keeps its workflow treatment.
    """
    page = open_page(browser, live_url(serve(MARGIN_ACTIONS_PAGE)))
    resized(page, 1440, 900)

    workflow = page.locator('[data-lf-margin-for="s-replace"]')
    accept = workflow.get_by_role(
        "button", name=re.compile(r"^Accept the suggested change")
    )
    expect(accept).to_have_attribute("data-lf-state", "idle")

    def reject(route):
        route.fulfill(
            status=400,
            json={"ok": False, "error": "transport refusal", "final": True},
        )

    page.route("**/api/event", reject)
    accept.click()
    expect(page.locator("#s-replace lf-old")).to_be_visible()
    consume_browser_errors(page, http_error_console(400))
    expect(accept).to_have_attribute("data-lf-state", "idle")
    page.unroute("**/api/event")

    record_claim(serve.page_dir)
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    sends = _traffic(page).sends
    accept.click()
    _until(page, lambda traffic: traffic.sends > sends, "held the acceptance")
    expect(accept).to_have_count(0)
    pending_undo = workflow.get_by_role("button", name=re.compile(r"^Undo accepting"))
    expect(pending_undo).to_have_attribute("data-lf-state", "idle")
    expect(pending_undo).not_to_have_attribute("aria-busy", "true")
    expect(pending_undo).to_be_enabled()
    expect(page.locator("#s-replace lf-old")).to_be_hidden()
    expect(page.locator("#s-replace lf-new")).to_be_visible()
    expect(pending_undo).to_have_css("opacity", "1")

    held[0].continue_()
    page.unroute("**/api/event")
    round_trip(page)
    expect(page.locator("#s-replace")).to_have_attribute("data-lf-state", "accept")
    # No passing notice repeats the receipt the margin shows.
    expect(panel_field(page)).not_to_have_attribute(
        "placeholder", re.compile(r"^(Accepted|Rejected) .+")
    )
    expect(workflow.locator(".lf-margin-receipt")).to_have_count(0)
    undo_button = workflow.get_by_role("button", name=re.compile(r"^Undo accepting"))
    expect(undo_button).to_have_attribute("data-lf-state", "idle")
    expect(undo_button).to_have_css("opacity", "1")
    action_shadow = undo_button.evaluate("node => getComputedStyle(node).boxShadow")
    assert action_shadow != "none"
    sent = workflow.get_by_role("status", name=re.compile(r"^Queued for Claude for "))
    expect(sent).to_be_visible()
    expect(sent).to_have_attribute("data-lf-state", "idle")
    expect(sent).to_have_css("opacity", "1")

    claimed = CliRunner().invoke(
        cli_model.cli,
        [
            "task",
            "status",
            str(serve.page_dir),
            newest_move(serve.page_dir, "s-replace"),
            "running",
            "--text",
            "applying the selected route",
        ],
    )
    assert claimed.exit_code == 0, claimed.output
    told(page)
    expect(undo_button).to_have_attribute("data-lf-agent-workflow", "working")
    expect(undo_button).to_have_attribute(
        "aria-description", re.compile("applying the selected route")
    )
    expect(undo_button).not_to_have_attribute("data-lf-agent-arrival", re.compile(".*"))
    working_shadow = undo_button.evaluate("node => getComputedStyle(node).boxShadow")
    assert working_shadow == action_shadow, (
        "agent workflow erased the action's raised shadow",
        action_shadow,
        working_shadow,
    )
    expect(workflow.locator('[data-lf-kinds="activity"]:visible')).to_have_count(0)

    stamped = stamp_page(
        serve.page_dir,
        MARGIN_ACTIONS_PAGE,
        "Apply the selected route",
    )
    wait_for_revision(page, stamped["revision"])
    # A revision alone leaves the acceptance owed; the agent settles it by name.
    expect(undo_button).to_have_attribute("data-lf-agent-workflow", "working")
    settled = CliRunner().invoke(
        cli_model.cli,
        [
            "task",
            "status",
            str(serve.page_dir),
            newest_move(serve.page_dir, "s-replace"),
            "done",
        ],
    )
    assert settled.exit_code == 0, settled.output
    told(page)
    expect(workflow.locator("[data-lf-agent-workflow]")).to_have_count(0)
    expect(page.locator("#s-replace lf-new")).to_be_visible()
    expect(workflow.locator(".lf-margin-receipt")).to_have_count(0)
    expect(
        workflow.get_by_role("button", name=re.compile(r"^Undo accepting"))
    ).to_have_count(1)


def test_keyboard_arrival_at_a_cluster_shows_all_its_entries_for_the_keys_to_walk(
    browser, serve
):
    """Keyboard arrival expands one target's peers instead of focusing its overflow, and
    horizontal arrows move between the peers it reveals.

    The cluster stands in the margin layer, after the page's content in the tab
    order, so the arrival is a Tab from the page's last stop, a board card's move
    control, onto its first entry."""
    page = open_page(browser, serve(MARGIN_ENTRY_KEYBOARD_PAGE))
    resized(page, 1440, 900)
    item = page.locator('[data-lf-margin-for="sug-refill"]')
    accept = item.get_by_role("button", name=re.compile(r"Accept"))
    reject = item.get_by_role("button", name=re.compile(r"Reject"))
    last_page_stop = page.get_by_role("button", name=re.compile(r"^Move: Heated perch"))
    last_page_stop.focus()
    page.keyboard.press("Tab")

    expect(accept).to_be_focused()
    page.keyboard.press("ArrowRight")
    expect(reject).to_be_focused()
    # The entries stand side by side, so the step declares no walk for the panel to say.
    assert (
        page.evaluate("async () => (await window.__lfCheckApi()).walkPosition()")
        is None
    )
    page.keyboard.press("ArrowLeft")
    expect(accept).to_be_focused()
    page.locator("#after-margin-entries").focus()

    page.evaluate(
        """async () => {
          const {registerContribution} =
            await window.__lfCheckApi();
          registerContribution({key: 'extra', target: document.querySelector('#sug-refill'),
            read: () => ({entries: [{
              key: 'details', icon: 'comment', label: 'Details',
              behavior: 'disclosure', rank: 'reading'
            }]}), activate: () => {}});
        }"""
    )
    more = item.locator(":scope > .lf-margin-more")
    options = item.locator(":scope > .lf-margin-options")
    expect(more).to_be_visible()
    last_page_stop.focus()
    page.keyboard.press("Tab")

    expect(accept).to_be_focused()
    expect(more).to_be_hidden()
    expect(options).to_be_visible()
    expect(reject).to_be_visible()
    page.keyboard.press("Tab")
    expect(reject).to_be_focused()
    expect(more).to_be_hidden()

    # Escape folds the cluster onto its toggle.
    page.keyboard.press("Escape")
    expect(more).to_be_focused()
    page.keyboard.press("Shift+Tab")
    expect(accept).to_be_focused()
    expect(options).to_be_visible()

    page.locator("#after-margin-entries").focus()
    expect(more).to_be_visible()
    expect(options).to_be_hidden()

    more.click()
    expect(options).to_be_visible()
    page.locator("#insert").click()
    expect(more).to_be_visible()
    expect(options).to_be_hidden()


def test_settling_a_secondary_action_keeps_its_undo_in_the_cluster(browser, serve):
    """The settled content and its Undo stay in one engaged cluster."""
    url = serve(SUGGESTION_PAGE)
    record_claim(serve.page_dir)
    page = open_page(browser, url)
    resized(page, 1440, 900)
    item = page.locator('[data-lf-margin-for="sug-refill"]')
    options = item.locator(":scope > .lf-margin-options")

    with sending(page, "reject the secondary suggestion"):
        options.get_by_role("button", name=re.compile(r"Reject")).click()

    expect(item.locator(".lf-margin-receipt")).to_have_count(0)
    expect(item.locator(":scope > .lf-margin-more")).to_be_hidden()
    expect(options).to_be_visible()
    expect(
        options.get_by_role("status", name=re.compile(r"^Queued for Claude for "))
    ).to_be_visible()
    expect(item.locator(".lf-margin-entry:visible")).to_have_count(2)
    expect(
        item.get_by_role("button", name=re.compile(r"^Undo rejecting"))
    ).to_be_focused()


CLUSTER_SHAPE = """() => [...document.querySelectorAll('.lf-margin-cluster')].map(
  (host) => [
    host.dataset.lfMarginFor,
    host.querySelectorAll('.lf-margin-entry').length,
    Boolean(host.querySelector('.lf-margin-options')?.hidden),
  ])"""


def test_a_print_preview_leaves_the_clusters_as_it_found_them(browser, serve):
    """Paper takes every injected control out of the page, so the one
    contributor-visibility reading a margin render is built on comes back empty there
    and folds every cluster to nothing. That is a reading of the medium rather than of
    the page: news arriving while the user is located in the print preview leaves the
    margin entries where they were, and reaches them when the screen comes back.

    The shape is read as markup rather than as visibility, because on paper nothing in
    the margin is visible either way; what the fold does is empty the option group and
    take the margin entries out of the host."""
    page = open_page(browser, serve(ACTION_PAGE, events=[COMMENT_ON_SUGGESTION]))
    resized(page, 1440, 900)
    margins_laid_out(page)
    shape = page.evaluate(CLUSTER_SHAPE)
    assert [host for host in shape if host[1] > 1], (
        f"no cluster here holds the margin entries a paper reading would fold away: {shape}"
    )

    page.emulate_media(media="print")
    append_carried_log_record(serve.page_dir, COMMENT_ON_SECOND_SUGGESTION)
    told(page)
    assert page.evaluate(CLUSTER_SHAPE) == shape

    page.emulate_media(media="screen")
    thistle = page.locator('[data-lf-margin-for="sug-thistle"]')
    expect(thistle.locator(".lf-margin-marker")).to_have_attribute(
        "aria-label", re.compile(r"^Thread, ")
    )


def test_one_target_has_one_primary_margin_entry_and_inline_secondary_margin_entries(
    browser, serve
):
    """A primary action acts; the ellipsis unfolds the remaining margin entries in place."""
    page = open_page(browser, serve(ACTION_PAGE, events=[COMMENT_ON_SUGGESTION]))
    resized(page, 1440, 900)

    suggestion_item = page.locator('[data-lf-margin-for="sug-refill"]')
    suggestion = suggestion_item
    expect(suggestion_item).to_have_class(re.compile(r"lf-margin-cluster"))
    expect(suggestion_item.locator(":scope > .lf-margin-marker")).to_have_count(1)
    expect(suggestion_item.locator("[data-lf-margin-entry-key=accept]")).to_be_visible()
    expect(suggestion_item.locator("[data-lf-margin-entry-key=reject]")).to_be_hidden()
    expect(suggestion_item.locator(":scope > .lf-margin-marker")).to_be_hidden()
    more = suggestion_item.locator(":scope > .lf-margin-more")
    expect(more).to_be_visible()
    for button in (suggestion_item.locator("[data-lf-margin-entry-key=accept]"), more):
        expect(button).to_have_class(re.compile(r"lf-margin-entry"))
    expect(
        suggestion_item.locator("[data-lf-margin-entry-key=accept]")
    ).to_have_attribute("data-lf-behavior", "action")
    expect(
        suggestion_item.locator("[data-lf-margin-entry-key=accept]")
    ).not_to_have_attribute("aria-expanded", re.compile(".+"))
    expect(more).to_have_attribute("data-lf-behavior", "disclosure")
    expect(more).to_have_attribute("aria-expanded", "false")
    # More names the group it opens, in its own row, and the group says what it holds,
    # closed as well as open.
    controlled = """more => {
      const group = document.getElementById(more.getAttribute('aria-controls'));
      return group && {
        role: group.getAttribute('role'),
        label: group.getAttribute('aria-label'),
        own: group.parentElement === more.parentElement,
      };
    }"""
    names_its_group = {
        "role": "group",
        "label": "More options for rewrite · Refill every feeder each morning. → "
        "Refill a feeder when its camera shows it half-empty.",
        "own": True,
    }
    assert more.evaluate(controlled) == names_its_group

    more.click()
    preview = page.locator(".lf-margin-preview")
    options = suggestion_item.locator(":scope > .lf-margin-options")
    expect(options).to_be_visible()
    expect(preview).to_be_hidden()
    expect(more).to_have_attribute("aria-expanded", "true")
    expect(more).to_be_hidden()
    assert more.evaluate(controlled) == names_its_group
    reject = options.get_by_role("button", name=re.compile(r"Reject"))
    expect(reject).to_be_focused()
    page.keyboard.press("?")
    reference = page.locator(".lf-command-reference")
    expect(reference).to_be_visible()
    back = reference.locator(
        '.lf-command-reference-command[data-lf-command="margin.options.close"]'
    )
    expect(back.locator(".lf-command-reference-title-words")).to_have_text(
        "Close options"
    )
    back.click()
    expect(reference).to_be_hidden()
    expect(options).to_be_hidden()
    expect(more).to_be_focused()
    more.click()
    expect(reject).to_be_visible()
    expect(options.get_by_role("button", name=re.compile(r"Ask for"))).to_have_count(0)
    expect(reject).to_be_focused()
    page.keyboard.press("Escape")
    expect(options).to_be_hidden()
    expect(more).to_be_focused()

    accept = suggestion.locator("[data-lf-margin-entry-key=accept]")
    page.mouse.move(0, 0)
    page.evaluate("() => document.activeElement.blur()")
    expect(accept).to_have_attribute("data-lf-tone", "positive")
    offer_backgrounds = [
        control.evaluate("el => getComputedStyle(el).backgroundColor")
        for control in (accept, more)
    ]
    assert len(set(offer_backgrounds)) == 1, (
        "interactive offers should share one unfilled resting surface"
    )
    borders = [
        control.evaluate(
            "el => { const s = getComputedStyle(el); "
            "return [s.borderTopWidth, s.borderRightWidth, "
            "s.borderBottomWidth, s.borderLeftWidth]; }"
        )
        for control in (accept, more)
    ]
    assert borders == [
        ["2px"] * 4,
        ["1px"] * 4,
    ], "the whole ring no longer distinguishes immediate actions from context"
    border_colors = [
        control.evaluate("el => getComputedStyle(el).borderTopColor")
        for control in (accept, more)
    ]
    assert border_colors[1] != border_colors[0], (
        "the disclosure should retain its firmer line beside the immediate action"
    )
    shadows = [
        control.evaluate("el => getComputedStyle(el).boxShadow")
        for control in (accept, more)
    ]
    assert shadows[0] != "none" and shadows[1] == "none", (
        "only an immediate Action should rise off the shared paper surface"
    )

    before_hover = more.bounding_box()
    more.hover()
    assert more.bounding_box() == before_hover, "the hover moved its margin entry"
    page.mouse.move(0, 0)

    # In the rail; a pin's entries are smaller, since a pin covers what it stands on.
    shapes = page.locator(
        "[data-lf-margin-entry-key=accept]:visible, .lf-margin-more:visible, .lf-margin-marker:visible"
    ).evaluate_all(
        "els => els.filter(el => el.closest('[data-lf-place=\"rail\"]'))"
        ".map(el => { const box = el.getBoundingClientRect(); "
        "const style = getComputedStyle(el); "
        "return [Math.round(box.width), Math.round(box.height), style.borderRadius]; })"
    )
    assert len({tuple(shape) for shape in shapes}) == 1, (
        "actions, disclosures, and overflow no longer share one margin entry shape"
    )

    accept.focus()
    # Reconciliation that does not change the target order leaves the complete item in
    # place, so a focused contribution remains focused.
    page.evaluate(
        """async () => {
          window.dispatchEvent(new Event('resize'));
          await new Promise(requestAnimationFrame);
          await new Promise(requestAnimationFrame);
        }"""
    )
    expect(accept).to_be_focused()
    column = page.locator("main").evaluate(
        "el => { const box = el.getBoundingClientRect(); return [box.left, box.right]; }"
    )
    page.keyboard.press("e")
    reactions = suggestion_item.locator(":scope > .lf-margin-options")
    expect(preview).to_be_hidden()
    expect(suggestion_item.locator(".lf-margin-entry:visible")).to_have_count(6)
    expect(
        reactions.locator('[data-lf-margin-entry-owner="responses"]').first
    ).to_have_class(re.compile(r"lf-margin-entry"))
    ok = reactions.get_by_role("button", name="👍", exact=True)
    expect(ok).to_have_attribute("aria-label", "👍")
    expect(ok).not_to_have_attribute("title", re.compile(".+"))
    expect(page.locator(".lf-anchored-comment-box")).to_be_hidden()
    page.evaluate(
        "() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))"
    )
    assert (
        page.locator("main").evaluate(
            "el => { const box = el.getBoundingClientRect(); return [box.left, box.right]; }"
        )
        == column
    ), "opening reaction choices moved the readable column"
    assert reactions.evaluate("surface => surface.matches('.lf-margin-options')"), (
        "e did not expand the target's canonical margin entry options"
    )

    # Options never widen the rail, even with abundant room.
    resized(page, 2400, 900)
    page.mouse.move(0, 0)
    page.evaluate("() => document.activeElement.blur()")
    accept.focus()
    page.keyboard.press("e")
    expect(suggestion_item.locator(".lf-margin-entry:visible")).to_have_count(6)

    page.keyboard.press("Escape")
    expect(
        suggestion_item.locator('[data-lf-margin-entry-owner="responses"]:visible')
    ).to_have_count(0)
    expect(options).to_be_visible()
    page.keyboard.press("Escape")
    expect(options).to_be_hidden()
    more.click()
    expect(options).to_be_visible()
    thread_margin_entry = options.locator(
        '.lf-margin-reading-option[data-lf-kinds="comment"]'
    )
    expect(thread_margin_entry).to_be_visible()
    thread_margin_entry.click()
    expect(page.locator(".lf-margin-preview")).to_be_visible()
    expect(page.locator(".lf-margin-thread")).to_have_count(1)
    expect(options).to_be_visible()
    # From the reply the click left the caret in, Escape stands on the thread, and
    # from there it takes the card down.
    expect(page.locator(".lf-margin-preview leaf-text")).to_be_focused()
    page.keyboard.press("Escape")
    expect(page.locator(".lf-margin-preview .lf-page-thread")).to_be_focused()
    page.keyboard.press("Escape")
    expect(page.locator(".lf-margin-preview")).to_be_hidden()
    expect(options).to_be_visible()
    # Back on the entry the card hung from, the cluster the user unfolded being the
    # level under it and the one the next press folds.
    expect(thread_margin_entry).to_be_focused()
    page.keyboard.press("Escape")
    expect(options).to_be_hidden()
    expect(more).to_be_focused()

    # On a narrow screen each item stands near its target in room where it finds some:
    # within 12px, or a line of its words further out where none lies nearer, as the
    # suggestion's pin does at the end of the heading above its paragraph.
    page.keyboard.press("Escape")
    page.evaluate("() => document.activeElement.blur()")
    resized(page, 390, 900)
    margins_laid_out(page)
    suggestion.locator("[data-lf-margin-entry-key=accept]").focus()
    expect(page.locator("#sug-refill")).to_be_in_viewport()
    expect(suggestion_item).to_have_attribute("data-lf-place", "pin")
    stands = suggestion_item.evaluate(
        """item => {
          const row = item.getBoundingClientRect();
          const target = document.getElementById(item.dataset.lfMarginFor);
          const box = target.getBoundingClientRect();
          const block = getComputedStyle(target).display.startsWith('inline')
            ? target.parentElement : target;
          const line = parseFloat(getComputedStyle(block).lineHeight) || 0;
          return {near: Math.hypot(
                    Math.max(0, row.left - box.right, box.left - row.right),
                    Math.max(0, row.top - box.bottom, box.top - row.bottom))
                    <= 12 + line,
                  inPage: row.left >= 0 && row.right <= innerWidth};
        }"""
    )
    assert stands == {"near": True, "inPage": True}, stands
    expect(suggestion_item.locator(":scope > .lf-margin-marker")).to_be_hidden()
    page.keyboard.press("e")
    expect(suggestion_item.locator(".lf-margin-entry:visible")).to_have_count(6)
    with sending(page, "the 👍 reaction"):
        reactions.get_by_role("button", name="👍", exact=True).click()
    sent = events_model.read_events(serve.page_dir)[-1]
    assert sent["emoji"] == "👍" and sent["anchor"] == {"element": "sug-refill"}


def test_escape_from_reactions_raised_over_open_options_returns_to_the_option(
    browser, serve
):
    """`e` raised from an option of a cluster the user opened stands the reactions in
    place of its options; Escape puts the options back and the user on the option they
    pressed from, once the rail draws it again."""
    page = open_page(browser, serve(ACTION_PAGE, events=[COMMENT_ON_SUGGESTION]))
    resized(page, 1440, 900)
    row = page.locator('[data-lf-margin-for="sug-refill"]')
    row.locator(":scope > .lf-margin-more").click()
    reject = row.locator(":scope > .lf-margin-options").get_by_role(
        "button", name=re.compile(r"Reject")
    )
    expect(reject).to_be_focused()
    page.keyboard.press("e")
    reactions = row.locator('[data-lf-margin-entry-owner="responses"]')
    expect(reactions.first).to_be_visible()
    expect(reject).to_have_count(0)
    page.keyboard.press("Escape")
    expect(reactions).to_have_count(0)
    expect(reject).to_be_focused()
    expect(row.locator(":scope > .lf-margin-options")).to_be_visible()


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
@pytest.mark.parametrize("start", ["accept", "reject"])
def test_reactions_raised_from_a_suggestion_s_action_take_its_enter(
    request, serve, engine, start
):
    """`e` on a suggestion's Accept, or on Reject behind More, raises the reactions over
    the row and stands the user on the first; Enter reacts with it, and decides nothing."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(ACTION_PAGE, events=[COMMENT_ON_SUGGESTION]),
    )
    resized(page, 1440, 900)
    margins_laid_out(page)
    row = page.locator('[data-lf-margin-for="sug-refill"]')
    if start == "accept":
        row.locator("[data-lf-margin-entry-key=accept]").focus()
    else:
        row.locator(":scope > .lf-margin-more").click()
    page.keyboard.press("e")
    expect(page.locator(":focus")).to_have_accessible_name("👍")
    page.keyboard.press("Enter")
    expect(row.locator('[data-lf-margin-entry-owner="responses"]')).to_have_count(0)
    expect(page.locator("#sug-refill")).not_to_have_attribute(
        "data-lf-state", re.compile(".")
    )


def test_a_contribution_registered_again_keeps_its_user_on_its_one_control(
    browser, serve
):
    """A contribution unregistered and registered again in one task draws one control
    for its entry, and a user on the control it replaced stays on the new one."""
    fixture = leaf_page("Registered again", '<p id="spot">A target paragraph.</p>')
    page = open_page(browser, serve(fixture))
    resized(page, 1440, 900)
    register = """async () => {
      const {registerContribution} = await window.__lfCheckApi();
      window.__again?.unregister();
      window.__again = registerContribution({key: 'again',
        target: document.getElementById('spot'),
        read: () => ({entries: [{key: 'act', icon: 'check', label: 'Act on it',
          rank: 'primary'}]}),
        activate: () => {}});
    }"""
    page.evaluate(register)
    control = page.locator('[data-lf-margin-for="spot"] [data-lf-margin-entry-key=act]')
    control.focus()
    expect(control).to_be_focused()
    page.evaluate(register)
    expect(control).to_have_count(1)
    expect(control).to_be_focused()


def test_secondary_margin_entry_proxies_preserve_disabled_and_focus_contract(
    browser, serve
):
    """Proxy presses preserve a user's explicit fold until they leave or close it."""
    page = open_page(browser, serve(PANEL_PAGE))
    page.evaluate(
        """async () => {
          const {registerContribution} =
            await window.__lfCheckApi();
          let visible = {act: true, backup: true, locked: true, details: true};
          window.lfPrimaryClicks = 0;
          window.lfBackupClicks = 0;
          window.lfRequestedMarginFocus = null;
          const registration = registerContribution({
            key: 'fixture', target: document.querySelector('#how-cap'),
            read: () => ({entries: [
              {key: 'act', glyph: 'A', label: 'Act',
                behavior: 'action', visible: visible.act},
              {key: 'backup', glyph: 'B', label: 'Backup',
                behavior: 'action', rank: 'secondary', visible: visible.backup},
              {key: 'locked', glyph: 'L', label: 'Locked',
                behavior: 'action', rank: 'secondary', disabled: true,
                visible: visible.locked},
              {key: 'details', glyph: 'D', label: 'Details',
                behavior: 'disclosure', rank: 'reading', visible: visible.details,
                relation: {kind: 'element', id: 'how-cap', expanded: true}},
            ]}),
            // A contributor hands the user on from a press with the update it
            // publishes (features/contributions.js, `update`).
            activate: (token) => {
              if (token === 'act') window.lfPrimaryClicks += 1;
              if (token === 'backup') window.lfBackupClicks += 1;
              if (window.lfRequestedMarginFocus)
                registration.update({focus: window.lfRequestedMarginFocus});
            }
          });
          window.lfMarginEntryFixture = {
            registration,
            hide(...keys) {
              visible = {...visible};
              keys.forEach(key => visible[key] = false);
              registration.update();
            }
          };
        }"""
    )
    item = page.locator('[data-lf-margin-for="how-cap"]')
    more = item.locator(":scope > .lf-margin-more")
    options = item.locator(":scope > .lf-margin-options")
    more.click()
    backup = options.get_by_role("button", name="Backup")
    expect(options.get_by_role("button", name="Locked")).to_be_disabled()
    expect(options.get_by_role("button", name="Details")).to_have_attribute(
        "aria-expanded", "true"
    )

    primary = item.locator("[data-lf-margin-entry-primary]")
    primary.focus()
    page.keyboard.press("Enter")
    assert page.evaluate("() => window.lfPrimaryClicks") == 1
    expect(options).to_be_hidden()
    expect(primary).to_be_focused()

    more.click()
    backup.focus()
    page.keyboard.press("Enter")
    assert page.evaluate("() => window.lfBackupClicks") == 1
    expect(options).to_be_visible()
    expect(backup).to_be_focused()
    page.keyboard.press("Escape")
    expect(options).to_be_hidden()
    expect(more).to_be_focused()

    more.click()
    backup.focus()
    page.evaluate(
        """() => {
          window.lfMarginEntryFixture.hide('backup', 'details');
        }"""
    )
    expect(options.get_by_role("button", name="Locked")).to_be_visible()
    expect(more).to_be_hidden()
    expect(primary).to_be_focused()

    # An activation that hands the user on lands on the primary's control, as a
    # press of the primary itself leaves them there.
    page.evaluate(
        """() => {
          document.activeElement.blur();
          window.lfRequestedMarginFocus = 'act';
          window.lfMarginEntryFixture.registration.activate('act');
          window.lfRequestedMarginFocus = null;
        }"""
    )
    expect(primary).to_be_focused()

    page.evaluate("() => document.activeElement.blur()")
    page.keyboard.press("Escape")
    expect(more).to_be_hidden()
    expect(options.get_by_role("button", name="Locked")).to_be_visible()
    primary.focus()

    page.evaluate(
        """() => {
          window.lfMarginEntryFixture.hide('locked');
        }"""
    )
    expect(more).to_be_hidden()
    expect(primary).to_be_focused()


@pytest.mark.parametrize("width", [1440, 390])
def test_margin_entry_order_and_page_map_actions_are_stable_at_both_widths(
    browser, serve, width
):
    """Semantic priority beats registration order; density never loses an action."""
    fixture = leaf_page(
        "Dense margin entry targets",
        '<p id="first">First target</p><p id="second">Second target</p>',
    )
    page = open_page(browser, serve(fixture))
    resized(page, width, 900)
    page.evaluate(
        """async () => {
          const {registerContribution} =
            await window.__lfCheckApi();
          window.contributionEntryFixtures = [];
          for (const [index, id] of ['first', 'second'].entries()) {
            const target = document.getElementById(id);
            const fixture = {engaged: true, saveState: 'engaged', registrations: []};
            const ordinary = () => {
              const entries = [
                {key: 'act', icon: 'check', label: `Act ${id}`,
                  rank: 'primary'},
                ...Array.from({length: 5}, (_, n) => ({
                  key: `detail-${n + 1}`, icon: 'dot',
                  label: `Detail ${n + 1} ${id}`,
                  rank: 'secondary', visible: fixture.engaged || n === 0
                }))
              ];
              return index ? entries.reverse() : entries;
            };
            const editor = () => {
              const entries = [
                {key: 'cancel', icon: 'cross', label: `Cancel ${id}`,
                  rank: 'escape', state: 'engaged', visible: fixture.engaged},
                {key: 'save', icon: 'check',
                  label: `Save ${id} with a longer explanation that must remain inside its tooltip`,
                  rank: 'complete', tone: 'positive', state: fixture.saveState,
                  visible: fixture.engaged}
              ];
              return index ? entries.reverse() : entries;
            };
            const offers = [
              {key: 'ordinary', target, read: () => ({entries: ordinary()}),
                activate: token => {
                  if (token.startsWith('detail-'))
                    target.dataset.lastAction = token.slice('detail-'.length);
                }},
              {key: 'editor', target,
                read: () => ({entries: editor(),
                  state: fixture.engaged ? 'engaged' : 'idle'}), activate: () => {}}
            ];
            for (const offered of index ? offers.reverse() : offers)
              fixture.registrations.push(registerContribution(offered));
            // One state change reaches both contributions, and the margin paints it
            // once rather than once with each of them.
            fixture.rest = () => {
              fixture.engaged = false;
              fixture.registrations.forEach(registration => registration.update());
            };
            fixture.busy = () => {
              fixture.saveState = 'busy';
              fixture.registrations.forEach(registration => registration.update());
            };
            window.contributionEntryFixtures.push(fixture);
          }
        }"""
    )
    margins_laid_out(page)
    for target in ("first", "second"):
        item = page.locator(f'[data-lf-margin-for="{target}"]')
        action_order = [
            "save",
            "cancel",
            "act",
            *[f"detail-{index}" for index in range(1, 6)],
        ]
        visible_actions = item.locator(".lf-margin-entry:visible").evaluate_all(
            """buttons => buttons.filter(button => !button.matches('.lf-margin-spill'))
              .map(button => button.dataset.lfMarginEntryKey)"""
        )
        assert visible_actions == [
            key for key in action_order if key in visible_actions
        ]
        expect(item.locator(".lf-margin-more")).to_be_hidden()
        primary = item.locator('[data-lf-margin-entry-key="save"]')
        primary.focus()
        expect(primary).to_be_focused()
        expect(page.locator(f"#{target}")).to_have_attribute("data-lf-traced", "")
        primary.hover()
        page.keyboard.press("g")
        page.keyboard.press("Shift+p")
        dialog = page.locator(".lf-page-map-dialog")
        expect(dialog).to_be_visible()
        expect(
            dialog.get_by_role(
                "searchbox", name="Find an action, status or location in Page Map"
            )
        ).to_be_focused()
        assert (
            dialog.locator(".lf-page-map-group")
            .filter(has=page.get_by_role("heading", name=f"{target.title()} target"))
            .locator(".lf-page-map-action")
            .evaluate_all(
                "buttons => buttons.map(button => button.dataset.lfMarginEntryKey)"
            )
            == action_order
        )
        dialog.get_by_role("button", name=f"Detail 5 {target}", exact=True).click()
        expect(page.locator(f"#{target}")).to_have_attribute("data-last-action", "5")
        expect(dialog).to_be_hidden()

    first = page.locator('[data-lf-margin-for="first"]')
    second = page.locator('[data-lf-margin-for="second"]')
    save = first.locator('[data-lf-margin-entry-key="save"]')
    save.focus()
    save.hover()
    second.locator('[data-lf-margin-entry-key="save"]').focus()
    expect(page.locator("#second")).to_have_attribute("data-lf-traced", "")
    expect(page.locator("#first")).not_to_have_attribute("data-lf-traced", "")
    save.hover()
    expect(page.locator("#first")).to_have_attribute("data-lf-traced", "")
    ring = save.evaluate("button => getComputedStyle(button).borderTopWidth")
    page.evaluate("() => window.contributionEntryFixtures[0].busy()")
    expect(save).to_have_attribute("aria-busy", "true")
    expect(save).to_have_attribute("data-lf-tone", "positive")
    assert save.evaluate("button => getComputedStyle(button).borderTopWidth") == ring
    page.emulate_media(forced_colors="active")
    assert (
        save.locator("svg").evaluate("icon => getComputedStyle(icon).stroke") != "none"
    )
    page.emulate_media(forced_colors="none")

    page.evaluate(
        "() => window.contributionEntryFixtures.forEach(fixture => fixture.rest())"
    )
    for target in ("first", "second"):
        item = page.locator(f'[data-lf-margin-for="{target}"]')
        expect(item.locator(".lf-margin-entry:visible")).to_have_count(2)
        expect(item.locator(".lf-margin-more")).to_be_hidden()
        expect(
            item.get_by_role("button", name=f"Act {target}", exact=True)
        ).to_be_visible()
        expect(
            item.get_by_role("button", name=f"Detail 1 {target}", exact=True)
        ).to_be_visible()


def test_a_reading_marker_remains_visible_beside_offered_actions(browser, serve):
    """Expanding offered actions keeps the target's thread marker reachable."""
    url = serve(PANEL_PAGE)
    panel_comment(serve.page_dir, "Keep this thread visible.", {"element": "how-cap"})
    page = open_page(browser, url)
    page.evaluate(
        """async () => {
          const {registerContribution} =
            await window.__lfCheckApi();
          registerContribution({
            key: 'reading-actions', target: document.querySelector('#how-cap'),
            read: () => ({entries: Array.from({length: 2}, (_, index) =>
              ({key: `peer-${index}`, icon: 'dot',
                label: `Peer ${index}`, rank: 'secondary'})), side: 'after'}),
            activate: () => {}
          });
        }"""
    )
    item = page.locator('[data-lf-margin-for="how-cap"]')
    item.locator(":scope > .lf-margin-more").click()
    expect(item.locator(":scope > .lf-margin-marker")).to_be_visible()
    for index in range(2):
        expect(
            item.get_by_role("button", name=f"Peer {index}", exact=True)
        ).to_be_visible()
