"""Tests scheduled by the measured cost of their boundary."""

import re
from datetime import datetime, timedelta

import pytest
from axe_playwright_python.sync_playwright import Axe
from browser.margin import COMMENT_ON_OBLIGATION
from browser.margin.test_status import (
    RECEIPT_PHASES,
    _margin_entry_paint,
)
from click.testing import CliRunner
from interact_support import append_carried_log_record, declare_idle, record_claim
from playwright.sync_api import expect
from render_cases_interaction import OBLIGATION_PAGE, live_url
from render_cases_layout import MARK, token_colour
from render_cases_navigation import go_to_address
from render_harness import (
    PREVIEW,
    open_page,
    preview_parts,
    resized,
    sending,
    stamp_page,
    told,
    wait_for_revision,
)

from leaf.agents import delivery as delivery_model
from leaf.base import service as service_model
from leaf.commands import cli as cli_model
from leaf.log import event_log as events_model
from leaf.records import transaction as transaction_model
from leaf.serving.served_state import context as served_context
from leaf.source.render_checks import rendered

pytestmark = pytest.mark.shifts_unsurveyed


@pytest.mark.parametrize(
    ("scheme", "target"), [("light", "bracket"), ("dark", "bracket-decision")]
)
def test_a_thread_waiting_on_the_user_colors_its_margin_entry(
    browser, serve, scheme, target
):
    """Whose turn a thread is reaches the margin as colour and as a word.

    The user's own comment is the control: one target, one retained marker, and the
    only thing that changes between the two readings is who spoke last. Pickup and work
    remain secondary when another thread on the same target still needs the user.
    Rails and pins keep that priority in both color schemes, including a target
    whose authored obligation has been handed to the agent by its comment.
    """
    comment = {**COMMENT_ON_OBLIGATION, "anchor": {"section": target}}
    page = open_page(
        browser,
        live_url(serve(OBLIGATION_PAGE, events=[comment])),
        color_scheme=scheme,
    )
    resized(page, 1440, 900)
    cluster = page.locator(f'[data-lf-margin-for="{target}"]')
    marker = cluster.locator(":scope > .lf-margin-marker")
    expect(marker).to_have_attribute("data-lf-kinds", "comment")
    expect(marker).not_to_have_attribute("data-lf-turn", re.compile(".+"))
    marker.evaluate("node => node.dataset.identityProbe = 'retained'")
    with_agent = _margin_entry_paint(marker)
    rendered(page)
    # A thread's entry previews where each of its threads stands (`threadPreview`).
    assert not any("Your turn" in part for part in preview_parts(marker))

    agent_comment = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "text": "Two of them can share a visit; the third cannot. Which two share it?",
            "obligation": True,
            "anchor": {"section": target},
        },
    )
    told(page)
    expect(marker).to_have_attribute("data-lf-turn", "user")
    expect(marker).to_have_attribute("data-identity-probe", "retained")
    rendered(page)
    assert any("Your turn" in part for part in preview_parts(marker))
    expect(marker).to_have_attribute(
        "aria-label", re.compile(r"^2 threads, Your turn,")
    )
    on_user = _margin_entry_paint(marker)
    assert on_user == {
        "background": token_colour(page, "--lf-ok-wash"),
        "icon": token_colour(page, "--lf-ok-ink"),
    }, "the user's turn did not colour the Thread marker's icon and interior"
    expect(marker.locator(".lf-unread-dot")).to_have_css(
        "background-color", token_colour(page, "--lf-ok")
    )
    assert with_agent["background"] != on_user["background"], with_agent

    # A reply returns the thread to the agent before pickup adds any workflow cue.
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": agent_comment["id"],
            "text": "Answering the visit question.",
        },
    )
    told(page)
    expect(marker).not_to_have_attribute("data-lf-turn", re.compile(".+"))
    expect(marker).not_to_have_attribute("data-lf-agent-workflow", re.compile(".+"))
    assert _margin_entry_paint(marker) == {
        "background": with_agent["background"],
        "icon": token_colour(page, "--lf-accent"),
    }, "the answered thread lost its blue cue after the obligation handoff"
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": agent_comment["id"],
            "revision": 1,
            "text": "Which visit should we choose?",
            "obligation": True,
        },
    )
    told(page)
    expect(marker).to_have_attribute("data-lf-turn", "user")
    assert _margin_entry_paint(marker) == on_user

    # Page Map lists each thread on its own row, the one waiting on the user first, so
    # the user's own thread is the control for the agent's beside it.
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    dialog = page.get_by_role("dialog", name="Page Map", exact=True)
    expect(dialog).to_be_visible()
    rows = dialog.locator('.lf-page-map-action[data-lf-map-item^="comment:"]')
    expect(rows).to_have_count(2)
    assert rows.evaluate_all(
        """nodes => nodes.map(node => [
          node.dataset.lfTurn ?? null,
          node.querySelector('.lf-page-map-action-context')?.textContent ?? null,
        ])"""
    ) == [["user", "Your turn"], [None, None]]
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()

    roots = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    record_claim(serve.page_dir)
    with transaction_model.PageTransaction(serve.page_dir) as transaction:
        delivery_model.record_pickup(transaction, roots)
    told(page)
    expect(marker).to_have_attribute("data-lf-agent-workflow", "delivered")
    expect(marker).to_have_attribute("data-lf-turn", "user")
    assert _margin_entry_paint(marker) == on_user, (
        "pickup hid the user's turn on the shared carrier"
    )
    claimed = CliRunner().invoke(
        cli_model.cli,
        [
            "task",
            "status",
            str(serve.page_dir),
            roots[0]["id"],
            "running",
            "--text",
            "Checking the user comment.",
        ],
    )
    assert claimed.exit_code == 0, claimed.output
    told(page)
    expect(marker).to_have_attribute("data-lf-agent-workflow", "working")
    expect(marker).to_have_attribute("data-lf-turn", "user")
    assert _margin_entry_paint(marker) == on_user, (
        "work on one thread hid the user's turn on another"
    )

    resized(page, 390, 760)
    expect(cluster).to_have_attribute("data-lf-place", "pin")
    assert _margin_entry_paint(marker) == on_user, "the pin hid the user's turn"
    pin_contrast = marker.evaluate("""node => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext('2d', {willReadFrequently: true});
      const luminance = color => {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        const channels = [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)]
          .map(value => value / 255)
          .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
        return channels.reduce(
          (sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
      };
      const ground = luminance(getComputedStyle(node).backgroundColor);
      const ink = luminance(getComputedStyle(node.querySelector('.lf-margin-entry-icon')).color);
      return (Math.max(ground, ink) + .05) / (Math.min(ground, ink) + .05);
    }""")
    assert pin_contrast >= 3, f"the thread glyph lacks contrast: {pin_contrast}"

    # Answering is what ends the user's turn, and the gallery tells a developer to
    # watch for exactly that. Both agent threads have to be answered, because the
    # aggregate takes the turn of any member.
    for root in roots:
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "user",
                "parent": root["id"],
                "text": "Answered, so this one is back with the agent.",
            },
        )
    told(page)
    expect(marker).not_to_have_attribute("data-lf-turn", re.compile(".+"))
    rendered(page)
    assert not any("Your turn" in part for part in preview_parts(marker))
    answered = {
        "background": with_agent["background"],
        "icon": token_colour(page, "--lf-accent"),
    }
    assert _margin_entry_paint(marker) == answered, "the pin kept the user's turn"
    resized(page, 1440, 900)
    assert _margin_entry_paint(marker) == answered


def test_an_acknowledgment_uses_status_until_an_active_claim_restores_a_disclosure(
    browser, serve, monkeypatch
):
    """A margin entry keeps the margin entry family visible without promising a press.

    Queued for Claude, Still queued for Claude, and Delivered report a move already made. Their status
    margin entry therefore keeps the family silhouette and full ink, while leaving the
    accessibility tree as a status rather than a control and showing no hover fill.
    Hovering the status draws a soft neutral trace to the
    target without making the margin entry respond like a control. The walk still arrives,
    because the phase is what a user listening came for. A real claim — work the
    user can watch — restores the same margin entry's activation semantics, in the same
    seat, so the cluster's identity survives the change of promise. A revision that
    shows the pick leaves the work owed; once the agent marks it done, the margin entry
    leaves instead of restating widget state.

    The group is single-choice so the pick itself answers the obligation: a tick in a
    group that waits for Done hands the agent nothing, so it has no receipt.
    """
    single = OBLIGATION_PAGE.replace(
        '<lf-options id="jobs" multiple>', '<lf-options id="jobs">'
    )
    page = open_page(browser, live_url(serve(single)))
    page_dir = serve.page_dir
    resized(page, 1440, 900)
    marker = page.locator('[data-lf-margin-for="jobs"] > .lf-margin-marker')

    with sending(page, "the mounts choice"):
        page.locator("#job-mounts").click()
    logged_action = next(
        event
        for event in reversed(events_model.read_events(page_dir))
        if event.get("widget") == "jobs" and event.get("action") == "choose"
    )
    marker.evaluate("node => { node.dataset.identityProbe = 'kept' }")

    def face(control=marker):
        return control.evaluate(
            """node => {
              const style = getComputedStyle(node);
              return {
                tag: node.tagName,
                offer: node.dataset.lfOffer,
                behavior: node.dataset.lfBehavior,
                role: node.getAttribute('role'),
                icon: node.querySelector(':scope > .lf-margin-entry-icon')
                  .dataset.lfIcon,
                tabIndex: node.tabIndex,
                cursor: style.cursor,
                background: style.backgroundColor,
                border: style.borderTopColor,
                borderStyle: style.borderTopStyle,
                animation: style.animationName,
                ink: style.color,
                iconInk: getComputedStyle(
                  node.querySelector(':scope > .lf-margin-entry-icon')
                ).color,
                opacity: style.opacity,
                width: style.width,
              };
            }"""
        )

    def resolved_color(name):
        return page.evaluate(
            """name => {
              const probe = document.createElement('span');
              probe.style.color = `var(${name})`;
              document.body.append(probe);
              const read = getComputedStyle(probe).color;
              probe.remove();
              return read;
            }""",
            name,
        )

    expected_ink = resolved_color("--lf-ink-2")
    expected_paper = resolved_color("--lf-paper")
    expected_rule = resolved_color("--lf-rule")
    expected_label_ink = resolved_color("--lf-ink")
    expected_label_background = resolved_color("--lf-card")

    def words_still():
        """The preview fades in over 90ms, so the frame it opens on is a box drawn at
        the opacity it is leaving. Ask the transitions instead: the call flushes pending
        style, so a fade that has started is in the list on the first read and a preview
        that never moves reports empty at once."""
        page.wait_for_function(
            "() => document.getElementById('lf-preview')"
            ".getAnimations({subtree: true}).length === 0"
        )

    def assert_status(phase, context, control=marker):
        if control is marker:
            expect(marker).to_have_attribute("data-identity-probe", "kept")
        page.evaluate("() => document.activeElement.blur()")
        page.mouse.move(0, 0)
        expect(page.locator("[data-lf-traced]")).to_have_count(0)
        expect(page.locator(PREVIEW)).to_be_hidden()
        words_still()
        current = face(control)
        expect(control).to_have_attribute("data-lf-state", "idle")
        pickup_ink = resolved_color("--lf-accent")
        assert current == {
            "tag": "SPAN",
            "offer": "",
            "behavior": "status",
            "role": "status",
            "icon": RECEIPT_PHASES[phase],
            "tabIndex": -1,
            "cursor": "default",
            "background": expected_paper,
            "border": expected_rule,
            "borderStyle": "solid",
            "animation": "none",
            "ink": expected_ink,
            "iconInk": pickup_ink if phase == "Delivered" else expected_ink,
            "opacity": "1",
            "width": "32px",
        }
        assert preview_parts(control) == [phase, context]
        named = re.compile(rf"^{re.escape(phase)}(?:,| for )")
        expect(page.get_by_role("button", name=named)).to_have_count(0)
        expect(page.get_by_role("status", name=named)).to_have_count(1)
        # Its name says the phase once, then what the receipt is about.
        name = control.get_attribute("aria-label")
        assert name.count(phase) == 1 and "choose" in name, name
        # Hover reveals the full-strength label without dimming or lifting the margin entry.
        resting_surface = {
            key: current[key]
            for key in ("background", "border", "ink", "iconInk", "opacity")
        }
        control.hover()
        traced = page.locator("#jobs")
        expect(traced).to_have_attribute("data-lf-traced", "")
        label = page.locator(PREVIEW)
        expect(label).to_be_visible()
        words_still()
        # The face is what fades and is drawn (annotations/preview.js).
        drawn = label.locator(".lf-preview-face")
        expect(drawn).to_have_css("opacity", "1")
        hovered = face(control)
        assert {
            key: hovered[key]
            for key in ("background", "border", "ink", "iconInk", "opacity")
        } == resting_surface
        expect(drawn).to_have_css("background-color", expected_label_background)
        expect(drawn).to_have_css("color", expected_label_ink)
        expect(label).to_have_text(f"{phase}{context}")
        # A rectangular trace uses the same stroke as target focus, where the box says
        # its marks stand (a joined option group, which draws its own frame, on that
        # frame), in the trace's quiet ink, cut to brackets.
        mark = traced.evaluate(MARK)
        stands_at = traced.evaluate(
            "box => parseFloat(getComputedStyle(box).getPropertyValue('--lf-ring-at'))"
        )
        leader = page.evaluate(
            "() => getComputedStyle(document.querySelector('.lf-margin-cluster'),"
            " '::before').content"
        )
        assert mark and mark["offset"] == stands_at == 0, (mark, stands_at)
        assert (mark["style"], mark["width"], mark["color"], mark["brackets"]) == (
            "solid",
            2,
            resolved_color("--lf-target-trace-ink"),
            True,
        ), mark
        assert leader == "none"

    assert_status("Queued for Claude", "just now")
    result = Axe().run(
        page,
        options={
            "runOnly": {"type": "tag", "values": ["wcag2a", "wcag2aa", "wcag21a"]},
            "resultTypes": ["violations"],
        },
    )
    assert [
        violation["id"]
        for violation in result.response["violations"]
        if violation["impact"] in {"serious", "critical"}
    ] == []
    assert page.locator(".lf-margin-marker:visible").evaluate_all(
        "rows => rows.some(row => row.tabIndex === 0)"
    ), "no margin entry is left for Tab to enter the rail by"

    # The user listening still reaches the phase through its visible generated hint.
    address_target = marker.evaluate(
        "row => row.closest('[data-lf-margin-for]').dataset.lfMarginFor"
    )
    go_to_address(page, "Margin entry", address_target)
    expect(marker).to_be_focused()

    # Located there is not the same as being the way in. A repaint under the user
    # leaves the rail's one stop on a margin entry that acts, and the status without one.
    page.evaluate("() => window.dispatchEvent(new Event('resize'))")
    page.evaluate(
        "() => new Promise(done => requestAnimationFrame("
        "() => requestAnimationFrame(done)))"
    )
    expect(marker).to_be_focused()
    stops = page.locator(".lf-margin-marker:visible").evaluate_all(
        "rows => rows.map(row => [row.dataset.lfBehavior, row.tabIndex])"
    )
    assert ["status", -1] in stops, stops
    assert [behavior for behavior, index in stops if index == 0] == ["disclosure"], (
        stops
    )

    # Waiting is a server-folded phase now. Advance the threaded test server's clock,
    # then let the ordinary state read advance the retained margin entry in place.
    sent_at = datetime.fromisoformat(logged_action["ts"])
    advanced = (sent_at + timedelta(minutes=3)).isoformat()

    def advanced_now():
        return advanced

    for clock_owner in (served_context, events_model, service_model):
        monkeypatch.setattr(clock_owner, "now_iso", advanced_now)
    declare_idle(page_dir)
    told(page)
    expect(marker).to_have_attribute(
        "aria-label", re.compile(r"^Still queued for Claude,")
    )
    assert_status("Still queued for Claude", "3m ago")

    # Pickup belongs to an active agent turn; an unclaimed pickup is stale work.
    record_claim(page_dir)
    with transaction_model.PageTransaction(page_dir) as transaction:
        delivery_model.record_pickup(transaction, [logged_action])
    told(page)
    assert_status("Delivered", "just now")

    # A surviving semantic action carries pickup itself. Removing that carrier
    # restores the status fallback with the same canonical receipt.
    page.evaluate(
        """async () => {
          const {registerContribution} =
            await window.__lfCheckApi();
          window.lfReceiptSecondary = registerContribution({
            key: 'workflow-primary-probe', target: document.querySelector('#jobs'),
            read: () => ({entries: [{
              key: 'edit', icon: 'edit', label: 'Edit', behavior: 'disclosure'
            }]}), activate: () => {}
          });
        }"""
    )
    carrier = page.locator(
        '[data-lf-margin-entry-owner="workflow-primary-probe"]'
        '[data-lf-margin-entry-key="edit"]'
    )
    expect(marker).to_be_hidden()
    expect(carrier).to_have_attribute("data-lf-agent-workflow", "delivered")
    expect(carrier).to_have_attribute("aria-description", "Delivered")
    expect(carrier.locator(".lf-margin-entry-icon")).to_have_attribute(
        "data-lf-icon", "edit"
    )
    expect(
        page.locator('[data-lf-margin-for="jobs"] .lf-margin-entry:visible')
    ).to_have_count(1)
    carrier.focus()
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    mapped = page.locator('.lf-page-map-action[data-lf-agent-workflow="delivered"]')
    expect(mapped).to_have_count(1)
    expect(mapped.locator(".lf-margin-kind")).to_have_attribute("data-lf-icon", "edit")
    # The row is the carrier drawn again, so pickup inks its glyph as it inks the
    # carrier's: one rule set in base.css paints both.
    ink = "el => getComputedStyle(el).color"
    assert (
        mapped.locator(".lf-margin-kind").evaluate(ink)
        == carrier.locator(".lf-margin-entry-icon").evaluate(ink)
        != mapped.locator(".lf-page-map-action-label-word").evaluate(ink)
    )
    page.keyboard.press("Escape")
    page.evaluate("() => window.lfReceiptSecondary.unregister()")
    expect(marker).to_be_visible()

    claimed = CliRunner().invoke(
        cli_model.cli,
        [
            "task",
            "status",
            str(page_dir),
            logged_action["id"],
            "running",
            "--text",
            "checking the mounts",
        ],
    )
    assert claimed.exit_code == 0, claimed.output
    told(page)

    expect(marker).to_have_attribute("data-identity-probe", "kept")
    working = face()
    assert working["tag"] == "SPAN"
    assert working["offer"] == "button"
    assert working["behavior"] == "disclosure"
    assert working["role"] == "button"
    assert working["icon"] == "activity"
    assert preview_parts(marker)[:2] == ["On it…", "just now · checking the mounts"]
    assert working["cursor"] == "pointer"
    assert working["opacity"] == "1"
    assert working["background"] != "rgba(0, 0, 0, 0)"
    assert working["border"] != "rgba(0, 0, 0, 0)"
    expect(page.get_by_role("button", name=re.compile(r"^On it,"))).to_have_count(1)

    honored = single.replace(
        '<lf-option id="job-mounts"', '<lf-option id="job-mounts" selected'
    )
    stamped = stamp_page(page_dir, honored, "Honor the mounts choice")
    wait_for_revision(page, stamped["revision"])
    # A revision alone leaves the pick owed; the agent settles it by name.
    expect(page.locator('[data-lf-margin-for="jobs"]')).to_have_count(1)
    settled = CliRunner().invoke(
        cli_model.cli,
        ["task", "status", str(page_dir), logged_action["id"], "done"],
    )
    assert settled.exit_code == 0, settled.output
    told(page)
    expect(page.locator('[data-lf-margin-for="jobs"]')).to_have_count(0)
    expect(page.locator("#job-mounts[selected]")).to_have_count(1)
