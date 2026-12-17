"""What the margin says about agent work and receipts: tone, claims, acknowledgments,
whose turn a thread is, and where a status traces."""

import re

import pytest
from click.testing import CliRunner
from interact_support import append_carried_log_record, record_claim, write_handover
from playwright.sync_api import expect
from render_cases_interaction import OBLIGATION_PAGE, PANEL_PAGE, live_url
from render_cases_layout import assert_drawn_in, token_colour
from render_cases_widgets import (
    GENERIC_VISUAL_LAYER,
    GENERIC_VISUAL_PAGE,
    GENERIC_VISUAL_WIDGETS,
)
from render_harness import (
    BOARD_PAGE,
    RELEASE_FOCUS,
    expect_preview_words,
    leaf_page,
    margins_laid_out,
    open_page,
    open_threads,
    panel_settled,
    panel_view,
    preview_parts,
    resized,
    select,
    sending,
    told,
)

from browser.margin import (
    COMMENT_ON_OBLIGATION,
    leave_card,
)
from browser.threads import open_panel_thread
from leaf.agents import delivery as delivery_model
from leaf.commands import cli as cli_model
from leaf.log import event_log as events_model
from leaf.records import transaction as transaction_model
from leaf.source.render_probes import rendered
from leaf_dev.browser import text_field

pytestmark = pytest.mark.shifts_unsurveyed


RECEIPT_PHASES = {
    "Queued for Claude": "sent",
    "Still queued for Claude": "waiting",
    "Delivered": "pickup",
}


UNID_SELECTION_PAGE = PANEL_PAGE.replace('<p id="how-cap">', "<p>")


def test_margin_entry_tone_stays_distinct_from_control_and_agent_state(
    browser, serve, subtests
):
    """Tone keeps its meaning through interaction and agent-workflow states, in either
    colour scheme. Each case starts with nothing held or pointed at, and ends with the
    states it walked put back."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "margin entry tones",
                '<p id="neutral-target">Neutral target</p>'
                '<p id="positive-target">Positive target</p>'
                '<p id="negative-target">Negative target</p>',
            )
        ),
    )
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 900)
    page.evaluate(
        """async () => {
          const {registerContribution} =
            await window.__lfCheckApi();
          const tones = ['neutral', 'positive', 'negative'];
          let currentState = 'idle';
          let stage = null;
          const registrations = tones.map((tone, index) =>
            registerContribution({
              key: `tone-${tone}`, target: document.querySelector(`#${tone}-target`),
              read: () => ({entries: [{
                key: tone, icon: 'check', label: tone, tone, state: currentState,
                disabled: currentState === 'busy', workflowReceipt: stage ? {
                  id: `tone-${index}`,
                  subject: {kind: 'widget', id: `${tone}-target`},
                  state: stage === 'working' ? 'running' : 'waiting',
                  reason: null,
                  taken_in: true,
                } : null
              }]}), activate: () => {}
            })
          );
          window.setToneState = state => {
            currentState = state;
            registrations.forEach(registration => registration.update());
          };
          window.setToneReceiptPhase = next => {
            stage = next;
            registrations.forEach(registration => registration.update());
          };
        }"""
    )
    buttons = [
        page.get_by_role("button", name=tone, exact=True)
        for tone in ("neutral", "positive", "negative")
    ]
    read = """button => {
      const face = getComputedStyle(button);
      const mark = getComputedStyle(button, '::after');
      return {
        shell: [face.color, face.borderTopColor, face.backgroundColor,
                face.outlineColor, face.outlineStyle, face.outlineWidth],
        mark: mark.content === 'none' ? null :
          [mark.color, mark.borderTopColor, mark.backgroundColor],
        shape: [face.borderTopStyle, face.borderRightStyle,
                face.borderBottomStyle, face.borderLeftStyle],
        animation: face.animationName,
        icon: getComputedStyle(button.querySelector('svg')).color,
        opacity: face.opacity,
      };
    }"""

    def assert_icon_only(readings):
        assert readings[0]["shell"] == readings[1]["shell"] == readings[2]["shell"]
        assert readings[0]["mark"] == readings[1]["mark"] == readings[2]["mark"]
        assert len({reading["icon"] for reading in readings}) == 3

    for scheme in ("light", "dark"):
        with subtests.test(scheme=scheme):
            page.emulate_media(color_scheme=scheme)
            page.mouse.move(0, 0)
            page.evaluate(RELEASE_FOCUS)
            # What a case that failed partway can leave standing for the next.
            page.evaluate("() => window.setToneReceiptPhase(null)")
            buttons[0].evaluate("button => { delete button.dataset.lfAgentWorkflow; }")
            for state in ("idle", "engaged", "busy", "failed"):
                page.evaluate("state => window.setToneState(state)", state)
                for button in buttons:
                    expect(button).to_have_attribute("data-lf-state", state)
                    expect(button).to_have_css(
                        "opacity", "0.5" if state == "busy" else "1"
                    )
                readings = [button.evaluate(read) for button in buttons]
                assert all(reading["mark"] is None for reading in readings)
                assert [reading["shape"] for reading in readings] == [
                    ["solid"] * 4
                ] * len(buttons)
                animation = "lf-runtime-4f3c2a8d-working" if state == "busy" else "none"
                assert all(reading["animation"] == animation for reading in readings)
                assert_icon_only(readings)

            page.evaluate("() => window.setToneState('busy')")
            buttons[0].evaluate(
                "button => { button.dataset.lfAgentWorkflow = 'working'; }"
            )
            expect(buttons[0]).to_have_css("opacity", "0.5")
            buttons[0].evaluate("button => { delete button.dataset.lfAgentWorkflow; }")

            page.evaluate("() => window.setToneState('idle')")
            ordinary = [button.evaluate(read) for button in buttons]
            page.evaluate("() => window.setToneReceiptPhase('delivered')")
            picked_up = [button.evaluate(read) for button in buttons]
            assert [reading["shell"] for reading in picked_up] == [
                reading["shell"] for reading in ordinary
            ]
            assert [reading["icon"] for reading in picked_up] == [
                token_colour(page, "--lf-accent"),
                ordinary[1]["icon"],
                ordinary[2]["icon"],
            ]
            page.evaluate("() => window.setToneReceiptPhase('working')")
            working = [button.evaluate(read) for button in buttons]
            assert [reading["shell"] for reading in working] == [
                reading["shell"] for reading in ordinary
            ]
            assert [reading["icon"] for reading in working] == [
                token_colour(page, "--lf-accent"),
                ordinary[1]["icon"],
                ordinary[2]["icon"],
            ]
            page.evaluate("() => window.setToneReceiptPhase(null)")

            hovered = []
            focused = []
            for button in buttons:
                # Focus left on the entry above rests the comment box in the rail,
                # over this one (floating-response.js), so let it go first.
                page.evaluate(RELEASE_FOCUS)
                button.hover()
                hovered.append(button.evaluate(read))
                page.mouse.move(0, 0)
                button.focus()
                page.keyboard.press("Tab")
                page.keyboard.press("Shift+Tab")
                expect(button).to_be_focused()
                assert button.evaluate("node => node.matches(':focus-visible')")
                focused.append(button.evaluate(read))
            assert_icon_only(hovered)
            assert_icon_only(focused)


@pytest.mark.parametrize("reduced_motion", ["no-preference", "reduce"])
def test_agent_progress_stays_on_the_thread_control(browser, serve, reduced_motion):
    """Pickup and work decorate the thread's retained carrier in both map projections.

    A second thread at the same target supplies the aggregation contrast: working
    outranks picked up without growing another margin seat or changing the press.
    """
    page = open_page(
        browser,
        live_url(
            serve(
                OBLIGATION_PAGE,
                events=[
                    {**COMMENT_ON_OBLIGATION, "id": "1" * 32},
                    {
                        **COMMENT_ON_OBLIGATION,
                        "id": "2" * 32,
                        "text": "Check the return visit too.",
                    },
                ],
            )
        ),
    )
    page.emulate_media(reduced_motion=reduced_motion)
    resized(page, 1440, 900)
    roots = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    cluster = page.locator('[data-lf-margin-for="bracket"]')
    marker = cluster.locator(":scope > .lf-margin-marker")
    expect(marker).to_have_attribute("data-lf-kinds", "comment")
    marker.evaluate("node => node.dataset.identityProbe = 'retained'")
    initial = marker.evaluate("""node => {
      const style = getComputedStyle(node);
      return {border: style.borderTopColor, background: style.backgroundColor,
        icon: getComputedStyle(node.querySelector(':scope > .lf-margin-entry-icon')).color};
    }""")
    colors = page.evaluate("""() => {
      const probe = document.createElement('span');
      document.body.append(probe);
      const result = {};
      for (const name of ['--lf-accent']) {
        probe.style.color = `var(${name})`;
        result[name] = getComputedStyle(probe).color;
      }
      probe.remove();
      return result;
    }""")

    record_claim(serve.page_dir)
    with transaction_model.PageTransaction(serve.page_dir) as transaction:
        delivery_model.record_pickup(transaction, roots)
    told(page)
    expect(marker).to_have_attribute("data-lf-agent-workflow", "delivered")
    picked_up = marker.evaluate("""node => {
      const style = getComputedStyle(node);
      return {border: style.borderTopColor, background: style.backgroundColor,
        icon: getComputedStyle(node.querySelector(':scope > .lf-margin-entry-icon')).color};
    }""")
    assert picked_up == {
        **initial,
        "icon": colors["--lf-accent"],
    }, "pickup did not color only the Thread icon blue"
    page.evaluate("""() => {
      window.agentArrivals = [];
      window.agentArrivalEnds = 0;
      document.addEventListener('animationstart', event => {
        if (!event.animationName.endsWith('agent-work-arrival')) return;
        const style = getComputedStyle(event.target);
        window.agentArrivals.push({iterations: style.animationIterationCount});
      });
      document.addEventListener('animationend', event => {
        if (event.animationName.endsWith('agent-work-arrival')) window.agentArrivalEnds++;
      });
    }""")

    detail = "Checking the return visit, dispatching the diagram instructions review, and comparing every scheduling alternative before preparing the updated recommendation."
    claimed = CliRunner().invoke(
        cli_model.cli,
        [
            "task",
            "status",
            str(serve.page_dir),
            roots[0]["id"],
            "running",
            "--text",
            detail,
        ],
    )
    assert claimed.exit_code == 0, claimed.output
    told(page)
    expect(marker).to_have_attribute("data-lf-agent-workflow", "working")
    working = marker.evaluate("""node => {
      const style = getComputedStyle(node);
      return {border: style.borderTopColor, background: style.backgroundColor,
        icon: getComputedStyle(node.querySelector(':scope > .lf-margin-entry-icon')).color};
    }""")
    assert working == {
        **initial,
        "icon": colors["--lf-accent"],
    }, "work did not keep the Thread icon blue on its resting interior"
    expect(marker).to_have_attribute("data-identity-probe", "retained")
    expect(marker.locator(".lf-margin-entry-icon")).to_have_attribute(
        "data-lf-icon", "comment"
    )
    expect(cluster.locator(".lf-margin-entry:visible")).to_have_count(1)
    expected_arrivals = 1 if reduced_motion == "no-preference" else 0
    if expected_arrivals:
        page.wait_for_function("() => window.agentArrivalEnds === 1")
        assert [
            arrival["iterations"] for arrival in page.evaluate("window.agentArrivals")
        ] == ["1"]
    else:
        expect(marker).to_have_css("animation-name", "none")
    expect(marker).not_to_have_attribute("data-lf-agent-arrival", re.compile(".*"))
    expect(marker).to_have_attribute(
        "aria-description", re.compile(rf"On it · {re.escape(detail)}$")
    )

    # An unchanged claim neither replays its arrival nor restates its accessible
    # workflow text. Observe every write, including a remove followed by a restore.
    def workflow_text_mutations(control):
        return control.evaluate("""async node => {
          const writes = [];
          const record = mutations => writes.push(...mutations.map(mutation => ({
            attribute: mutation.attributeName, before: mutation.oldValue,
            after: node.getAttribute(mutation.attributeName),
          })));
          const observer = new MutationObserver(record);
          observer.observe(node, {attributes: true, attributeOldValue: true,
            attributeFilter: ['title', 'aria-description']});
          for (let pass = 0; pass < 3; pass++) {
            window.dispatchEvent(new Event('resize'));
            await new Promise(requestAnimationFrame);
            await new Promise(requestAnimationFrame);
          }
          record(observer.takeRecords());
          observer.disconnect();
          return writes;
        }""")

    assert workflow_text_mutations(marker) == []
    expect(marker).to_have_attribute("data-lf-agent-workflow", "working")
    assert page.evaluate("window.agentArrivals.length") == expected_arrivals
    marker.focus()
    page.keyboard.press("Enter")
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    expect(preview.locator(".lf-margin-thread")).to_have_count(1)
    expect(preview.locator(".lf-margin-preview-position")).to_have_text("1/2")
    expect(preview).to_contain_text(COMMENT_ON_OBLIGATION["text"])
    preview.get_by_role("button", name="Next thread").click()
    expect(preview.locator(".lf-margin-preview-position")).to_have_text("2/2")
    expect(preview.locator(".lf-margin-thread")).to_have_count(1)
    expect(preview).to_contain_text("Check the return visit too.")
    expect(preview).not_to_contain_text(COMMENT_ON_OBLIGATION["text"])
    # A click on › lands in the reply (records/thread/focus.js, `openingPart`); Escape stands
    # the user on the thread, from which leaving takes the card down.
    expect(text_field(preview, name="Reply", exact=True)).to_be_focused()
    page.keyboard.press("Escape")
    leave_card(page)
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    dialog = page.locator(".lf-page-map-dialog")
    rows = dialog.locator(".lf-page-map-action").filter(
        has=page.locator('[data-lf-icon="comment"]')
    )
    expect(rows).to_have_count(2)
    expect(dialog.locator('[data-lf-map-item^="activity:"]')).to_have_count(0)
    working_row = dialog.locator('[data-lf-agent-workflow="working"]')
    expect(working_row).to_have_count(1)
    expect(working_row.locator(".lf-margin-kind")).to_have_attribute(
        "data-lf-icon", "comment"
    )
    expect(working_row.locator(".lf-margin-kind")).to_have_css(
        "color", colors["--lf-accent"]
    )
    working_row.evaluate("node => node.blur()")
    page.mouse.move(0, 0)
    expect(working_row).to_have_css("background-color", "rgba(0, 0, 0, 0)")
    picked_up_row = dialog.locator('[data-lf-agent-workflow="delivered"]')
    expect(picked_up_row).to_have_count(1)
    expect(picked_up_row.locator(".lf-margin-kind")).to_have_css(
        "color", colors["--lf-accent"]
    )
    page.keyboard.press("Escape")
    # Two contributed actions fold the Thread control behind More. The visible
    # primary must retain the workflow, and its own accessible description survives it.
    page.evaluate("""async () => {
      const {registerContribution} =
        await window.__lfCheckApi();
      let cancelReceipt = null;
      window.agentContribution = registerContribution({
        key: 'carrier-probe', target: document.querySelector('#bracket'),
        read: () => ({entries: [
          {key: 'edit', icon: 'edit', label: 'Edit',
            description: 'Edit the proposed bracket', behavior: 'disclosure'},
          {key: 'cancel', icon: 'cross', label: 'Cancel',
            rank: 'secondary', workflowReceipt: cancelReceipt},
        ]}), activate: () => {}
      });
      window.setAgentCancelReceipt = receipt => {
        cancelReceipt = receipt;
        window.agentContribution.update();
      };
    }""")
    carrier = cluster.get_by_role("button", name="Edit", exact=True)
    expect(carrier).to_be_visible()
    expect(carrier).to_have_attribute("data-lf-agent-workflow", "working")
    expect(carrier).to_have_attribute(
        "aria-description", f"Edit the proposed bracket · On it · {detail}"
    )
    expect(carrier).to_have_css("background-color", initial["background"])
    expect(carrier).to_have_css("box-shadow", "none")
    assert page.evaluate("window.agentArrivals.length") == expected_arrivals, (
        "moving the same work claim to another semantic carrier replayed its arrival"
    )
    # A secondary entry can publish the same canonical workflow receipt.
    page.evaluate("""async () => {
      const {readApplication} = await window.__lfCheckApi();
      const receipt = readApplication().effective.workflows.find(
        item => item.state === 'running'
      );
      window.setAgentCancelReceipt(receipt);
    }""")
    cluster.locator(":scope > .lf-margin-more").click()
    proxy = cluster.locator('[data-lf-margin-entry-key="cancel"]')
    expect(proxy).to_be_visible()
    expect(proxy).to_have_attribute("aria-description", f"On it · {detail}")
    assert workflow_text_mutations(proxy) == []
    page.evaluate("""async () => {
      window.agentContribution.unregister();
    }""")
    expect(marker).to_be_visible()
    resized(page, 390, 760)
    working_thread = open_panel_thread(page, roots[0]["id"])
    workflow = working_thread.locator(".lf-msg-sending", has_text="On it")
    expect(workflow).to_have_text("On it")
    expect_preview_words(workflow, f"On it · {detail}")


def test_each_seat_agrees_with_the_page_map_on_a_controls_receipt(browser, serve):
    """A package control's receipt reads the same wherever its target's controls sit.

    The target's agent work rides on its primary control, and every other control shows
    the receipt its contribution gave it. The contrast is a control that gives up the
    primary seat: it goes back to its own receipt, and the new primary takes the work,
    in the margin as in the Page Map.
    """
    page = open_page(
        browser,
        live_url(
            serve(
                OBLIGATION_PAGE,
                events=[
                    {**COMMENT_ON_OBLIGATION, "id": "1" * 32},
                    {
                        **COMMENT_ON_OBLIGATION,
                        "id": "2" * 32,
                        "text": "Check the return visit too.",
                    },
                ],
            )
        ),
    )
    resized(page, 1440, 900)
    roots = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    record_claim(serve.page_dir)
    with transaction_model.PageTransaction(serve.page_dir) as transaction:
        delivery_model.record_pickup(transaction, roots)
    claimed = CliRunner().invoke(
        cli_model.cli,
        [
            "task",
            "status",
            str(serve.page_dir),
            roots[0]["id"],
            "running",
            "--text",
            "Checking the visit.",
        ],
    )
    assert claimed.exit_code == 0, claimed.output
    told(page)
    seat = page.locator('[data-lf-margin-for="bracket"]')
    expect(seat.locator(":scope > .lf-margin-marker")).to_have_attribute(
        "data-lf-agent-workflow", "working"
    )
    page.evaluate("""async () => {
      const {registerContribution} =
        await window.__lfCheckApi();
      const {readApplication} = await window.__lfCheckApi();
      const ownReceipt = readApplication().effective.workflows.find(
        item => item.state === 'waiting' && item.taken_in
      );
      let approving = false;
      const contribution = registerContribution({
        key: 'receipt-probe', target: document.querySelector('#bracket'),
        read: () => ({entries: [
          ...(approving ? [{key: 'approve', icon: 'check',
            label: 'Approve', rank: 'complete'}] : []),
          {key: 'edit', icon: 'edit', label: 'Edit',
            workflowReceipt: ownReceipt},
        ]}), activate: () => {}
      });
      window.offerApproval = () => {
        approving = true;
        contribution.update();
      };
    }""")

    def receipts():
        seated = {
            key: seat.locator(f'[data-lf-margin-entry-key="{key}"]').get_attribute(
                "data-lf-agent-workflow"
            )
            for key in ("approve", "edit")
            if seat.locator(f'[data-lf-margin-entry-key="{key}"]').count()
        }
        page.keyboard.press("g")
        page.keyboard.press("Shift+p")
        dialog = page.locator(".lf-page-map-dialog")
        expect(dialog).to_be_visible()
        rows = dialog.locator("[data-lf-map-margin-entry]")
        mapped = {
            key: rows.filter(has_text=label).get_attribute("data-lf-agent-workflow")
            for key, label in (("approve", "Approve"), ("edit", "Edit"))
            if rows.filter(has_text=label).count()
        }
        page.keyboard.press("Escape")
        expect(dialog).to_be_hidden()
        return seated, mapped

    carrying = {"edit": "working"}
    expect(seat.locator('[data-lf-margin-entry-key="edit"]')).to_have_attribute(
        "data-lf-agent-workflow", "working"
    )
    assert receipts() == (carrying, carrying)
    page.evaluate("window.offerApproval()")
    expect(seat.locator('[data-lf-margin-entry-key="approve"]')).to_have_count(1)
    displaced = {"approve": "working", "edit": "delivered"}
    assert receipts() == (displaced, displaced)


def _margin_entry_paint(control):
    return control.evaluate("""node => {
      const style = getComputedStyle(node);
      return {
        background: style.backgroundColor,
        icon: getComputedStyle(
          node.querySelector(':scope > .lf-margin-entry-icon')).color,
      };
    }""")


@pytest.mark.parametrize("scheme", ["light", "dark"])
def test_unread_dots_wear_the_user_s_green_only_on_threads_waiting_on_the_user(
    browser, serve, scheme
):
    """Across the margin, Threads, the leaf and a thread's replies, an unread dot
    wears the user's green (`--lf-ok`) when what is unread waits on the user, and the
    accent blue (`--lf-accent`) for other unread replies; ephemeral progress wears none."""
    source = leaf_page(
        "Unread dot turns",
        '<p id="asking">A paragraph with an On Me thread.</p>'
        '<p id="fyi">A paragraph with a finished reply.</p>'
        '<p id="working">A paragraph with only ephemeral progress.</p>',
    )
    long_body = "\n\n".join(
        f"Paragraph {n}. " + ("Detail that keeps this reply taller than a card. " * 4)
        for n in range(14)
    )
    events = [
        {
            "kind": "comment",
            "id": "ask-root",
            "author": "user",
            "revision": 1,
            "text": "Should we keep this?",
            "anchor": {"element": "asking"},
        },
        {
            "kind": "reply",
            "id": "ask-reply",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "parent": "ask-root",
            "responds": "ask-root",
            "obligation": True,
            "text": "Keep or drop it?",
        },
        {
            "kind": "reply",
            "id": "ask-followup",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "parent": "ask-root",
            "text": "Follow-up detail without a second obligation.\n\n" + long_body,
        },
        {
            "kind": "comment",
            "id": "fyi-root",
            "author": "user",
            "revision": 1,
            "text": "Note the fix.",
            "anchor": {"element": "fyi"},
        },
        {
            "kind": "reply",
            "id": "fyi-reply",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "parent": "fyi-root",
            "responds": "fyi-root",
            "text": "Noted.\n\n" + long_body,
        },
        {
            "kind": "comment",
            "id": "work-root",
            "author": "user",
            "revision": 1,
            "text": "Check the logs.",
            "anchor": {"element": "working"},
        },
        {
            "kind": "reply",
            "id": "work-step",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "parent": "work-root",
            "ephemeral": True,
            "text": "Reading the logs.",
        },
    ]
    page = open_page(
        browser, live_url(serve(source, events=events)), color_scheme=scheme
    )
    resized(page, 1440, 900)
    green = token_colour(page, "--lf-ok")
    blue = token_colour(page, "--lf-accent")

    asking_marker = page.locator('[data-lf-margin-for="asking"] > .lf-margin-marker')
    fyi_marker = page.locator('[data-lf-margin-for="fyi"] > .lf-margin-marker')
    working_marker = page.locator('[data-lf-margin-for="working"] > .lf-margin-marker')

    # Margin entries in the rail: green for On Me, blue for FYI, none for ephemeral.
    expect(asking_marker.locator(".lf-unread-dot")).to_have_css(
        "background-color", green
    )
    expect(fyi_marker.locator(".lf-unread-dot")).to_have_css("background-color", blue)
    expect(working_marker.locator(".lf-unread-dot")).to_have_count(0)

    # Folded leaf: green while an unread On Me thread exists.
    leaf_dot = page.locator(".lf-fp-leaf .lf-fp-news-dot")
    expect(leaf_dot).to_have_css("background-color", green)

    # Threads list rows: green dot on the On Me row, blue on the FYI row, hidden on ephemeral.
    open_threads(page)
    expect(
        page.locator('.lf-fp-thread[data-lf-key="ask-root"] .lf-unread-dot')
    ).to_have_css("background-color", green)
    expect(
        page.locator('.lf-fp-thread[data-lf-key="fyi-root"] .lf-unread-dot')
    ).to_have_css("background-color", blue)
    expect(
        page.locator('.lf-fp-thread[data-lf-key="work-root"]')
    ).not_to_have_attribute("data-lf-unread", "")
    page.keyboard.press("Escape")
    panel_settled(page, open=False)

    # Replies inside cards (too tall to mark read on arrival): a non-obligation follow-up
    # in an On Me thread still wears green, while a reply in a non-On-Me thread wears blue.
    asking_marker.click()
    ask_followup = page.locator(
        '.lf-margin-preview .lf-msg[data-lf-event="ask-followup"]'
    )
    expect(ask_followup.locator(".lf-msg-new")).to_have_css("background-color", green)
    page.locator(".lf-margin-preview-close").click()
    expect(page.locator(".lf-margin-preview")).to_be_hidden()

    fyi_marker.click()
    fyi_reply = page.locator('.lf-margin-preview .lf-msg[data-lf-event="fyi-reply"]')
    expect(fyi_reply.locator(".lf-msg-new")).to_have_css("background-color", blue)
    page.locator(".lf-margin-preview-close").click()
    expect(page.locator(".lf-margin-preview")).to_be_hidden()

    # Once the On Me thread's messages are read without answering it, its dot goes while
    # its turn stays, and the leaf dot drops back to blue for the remaining FYI unread thread.
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "read",
            "author": "user",
            "messages": [
                {"message": "ask-reply", "version": "ask-reply"},
                {"message": "ask-followup", "version": "ask-followup"},
            ],
        },
    )
    told(page)
    expect(asking_marker.locator(".lf-unread-dot")).to_have_count(0)
    expect(asking_marker).to_have_attribute("data-lf-turn", "user")
    expect(leaf_dot).to_have_css("background-color", blue)

    # A second, unread non-On-Me thread on the same target as the already-read On Me
    # thread leaves the margin entry's turn green while its unread dot stays blue,
    # matching the leaf.
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "text": "FYI note on the same paragraph.",
            "anchor": {"element": "asking"},
        },
    )
    told(page)
    expect(asking_marker).to_have_attribute("data-lf-turn", "user")
    expect(asking_marker.locator(".lf-unread-dot")).to_have_css(
        "background-color", blue
    )
    expect(leaf_dot).to_have_css("background-color", blue)

    # Pins keep the same dot colour when the window narrows.
    resized(page, 390, 760)
    expect(page.locator('[data-lf-margin-for="fyi"]')).to_have_attribute(
        "data-lf-place", "pin"
    )
    expect(fyi_marker.locator(".lf-unread-dot")).to_have_css("background-color", blue)


def test_a_thread_an_open_to_do_holds_says_so_beside_the_page(browser, serve):
    """A thread with no title yet, held by a to-do its agent opened, reads as
    Threads states it on every surface that shows it: the margin entry's line, which
    its name says too, and its Page Map row say Still to do as the card's status does,
    and Threads, Page Map and the activity feed name the thread by the words its
    opening renders, not that opening's Markdown, until a title names it on all of
    them."""
    comment = {
        **COMMENT_ON_OBLIGATION,
        "text": "Can **these** share one visit?",
        "anchor": {"element": "bracket"},
    }
    source = OBLIGATION_PAGE.replace(
        '<h1 id="h">Three jobs</h1>',
        '<h1 id="h">Three jobs</h1><lf-activity id="feed"></lf-activity>',
    )
    page = open_page(browser, live_url(serve(source, events=[comment])))
    resized(page, 1440, 900)
    root = next(
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    )
    named = "Can these share one visit?"
    # Until the agent answers, On the agent lists the answer it owes by the same name.
    page.keyboard.press("g")
    page.keyboard.press("Shift+m")
    panel_settled(page, view="on-list")
    page.locator(".lf-floating-panel .lf-fp-filters button").nth(2).click()
    view = page.locator(panel_view("on-list"))
    owed = view.locator('.lf-fp-on-item[data-lf-list="agent"]')
    expect(owed).to_have_count(1)
    expect(owed.get_by_role("button").locator(".lf-fp-label")).to_have_text(named)
    page.keyboard.press("Escape")
    # The agent's answer settles the comment and opens the to-do that holds it.
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": root["id"],
            "responds": root["id"],
            "revision": 1,
            "text": "I'll check the visit windows.",
            "todo": {"title": "Check the visit windows"},
        },
    )
    told(page)
    marker = page.locator('[data-lf-margin-for="bracket"] > .lf-margin-marker')
    rendered(page)
    assert "Still to do" in preview_parts(marker)[-1]
    expect(marker).to_have_attribute("aria-label", re.compile(r"^Thread, Still to do,"))

    page.locator("#feed .lf-activity-news").click()
    feed = page.locator("#feed .lf-activity-row", has_text="replied in")
    expect(feed).to_contain_text(f"replied in “{named}”")
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    dialog = page.get_by_role("dialog", name="Page Map", exact=True)
    row = dialog.locator('.lf-page-map-action[data-lf-map-item^="comment:"]')
    expect(row.locator(".lf-page-map-action-context")).to_have_text("Still to do")
    expect(row.locator(".lf-page-map-action-label-word")).to_have_text(named)
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()
    page.keyboard.press("g")
    page.keyboard.press("Shift+T")
    panel_settled(page, view="threads")
    listed = page.locator(f'.lf-fp-thread[data-lf-key="{root["id"]}"]')
    expect(listed.locator(".lf-fp-label")).to_have_text(named)
    expect(listed.locator(".lf-row-end")).to_contain_text("Still to do")

    # A title names it on every surface, the margin's included.
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "thread_title",
            "author": "agent",
            "thread": root["id"],
            "title": "Visit windows",
        },
    )
    told(page)
    expect(listed.locator(".lf-fp-label")).to_have_text("Visit windows")
    # The renamed row is news the feed holds until the reader asks for it.
    page.locator("#feed .lf-activity-news").click()
    expect(feed).to_contain_text("replied in “Visit windows”")
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    expect(row.locator(".lf-page-map-action-label-word")).to_have_text("Visit windows")


def test_unit_claim_arrivals_share_one_window_with_the_open_page_map(browser, serve):
    """Two moved cards started together each arrive only once.

    The visible Page Map joins those same arrivals; reopening it later or repainting
    the two units cannot restart either pulse.
    """
    page = open_page(browser, live_url(serve(BOARD_PAGE)))
    resized(page, 1440, 900)
    # A receipt-only move owes no agent work. First reorder a card and open a task on
    # the board, so the two later moves change work already in hand and are delivered.
    page.locator("#card-heater .lf-grip").focus()
    page.keyboard.press("Enter")
    page.keyboard.press("ArrowDown")
    with sending(page, "reorder before claiming the board"):
        page.keyboard.press("Enter")
    record_claim(serve.page_dir)
    claimed = CliRunner().invoke(
        cli_model.cli,
        ["task", "create", str(serve.page_dir), "sprint", "--title", "Check the board"],
    )
    assert claimed.exit_code == 0, claimed.output
    told(page)
    initial_sequence = events_model.read_events(serve.page_dir)[-1]["seq"]
    for card in ("card-heater", "card-baffle"):
        page.locator(f"#{card} .lf-grip").focus()
        page.keyboard.press("Enter")
        page.keyboard.press("ArrowRight")
        with sending(page, f"move {card}"):
            page.keyboard.press("Enter")
        expect(page.locator(f"#col-done > #{card}")).to_be_visible()
    moves = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "action" and event["seq"] > initial_sequence
    ]
    assert len(moves) == 2
    assert all(event["attention"] for event in moves)
    # Observe pickup separately from the task that made these moves input.
    write_handover(serve.page_dir)
    record_claim(serve.page_dir)
    with transaction_model.PageTransaction(serve.page_dir) as transaction:
        delivery_model.record_pickup(transaction, moves)
    told(page)
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    dialog = page.locator(".lf-page-map-dialog")
    expect(dialog).to_be_visible()
    expect(dialog.locator('[data-lf-agent-workflow="delivered"]')).to_have_count(2)
    page.evaluate("""() => {
      window.unitArrivals = [];
      window.unitArrivalEnds = 0;
      document.addEventListener('animationstart', event => {
        if (!event.animationName.endsWith('agent-work-arrival')) return;
        const style = getComputedStyle(event.target);
        window.unitArrivals.push({
          mapped: event.target.matches('.lf-page-map-action'),
          iterations: style.animationIterationCount,
        });
      });
      document.addEventListener('animationend', event => {
        if (event.animationName.endsWith('agent-work-arrival')) window.unitArrivalEnds++;
      });
    }""")
    for move in moves:
        claim = CliRunner().invoke(
            cli_model.cli,
            [
                "task",
                "status",
                str(serve.page_dir),
                move["id"],
                "running",
                "--text",
                "Checking both moved cards",
            ],
        )
        assert claim.exit_code == 0, claim.output
    told(page)
    expect(dialog.locator('[data-lf-agent-workflow="working"]')).to_have_count(2)
    page.wait_for_function("() => window.unitArrivalEnds === 4")
    arrivals = page.evaluate("window.unitArrivals")
    assert sorted(arrival["mapped"] for arrival in arrivals) == [
        False,
        False,
        True,
        True,
    ]
    assert all(arrival["iterations"] == "1" for arrival in arrivals)
    expect(page.locator("[data-lf-agent-arrival]")).to_have_count(0)

    # Alternate the two same-target receipt identities through repeated real renders.
    page.evaluate("""async () => {
      for (let pass = 0; pass < 3; pass++) {
        window.dispatchEvent(new Event('resize'));
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
      }
    }""")
    assert page.evaluate("window.unitArrivals.length") == 4
    expect(page.locator("[data-lf-agent-arrival]")).to_have_count(0)
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    expect(dialog.locator('[data-lf-agent-workflow="working"]')).to_have_count(2)
    expect(dialog.locator("[data-lf-agent-arrival]")).to_have_count(0)
    assert page.evaluate("window.unitArrivals.length") == 4


def test_a_reaction_s_thread_keeps_an_unided_selected_blocks_visual_coordinate(
    browser, serve
):
    """The durable section coordinate does not pull the thread's RHS marker to its top."""
    page = open_page(browser, serve(UNID_SELECTION_PAGE))
    resized(page, 1600, 900)
    paragraph = page.locator("#s-how > p:nth-of-type(2)")
    box = paragraph.bounding_box()
    select(
        page,
        (box["x"] + 4, box["y"] + 6),
        (box["x"] + box["width"] - 8, box["y"] + box["height"] - 6),
        steps=12,
    )
    bar = page.locator(".lf-anchored-comment-box")
    expect(bar).to_be_visible()
    page.keyboard.press("e")
    # The choices stay with the captured selection. The thread the reaction opens must
    # keep that same visual coordinate even though the durable section coordinate
    # belongs to the surrounding id-bearing section.
    reactions = bar.locator(".lf-response-options")
    expect(reactions).to_be_visible()

    with sending(page, "the 👍 reaction"):
        reactions.locator('.lf-react[data-lf-emoji="👍"]').click()
    expect(bar).to_be_hidden()
    sent = events_model.read_events(serve.page_dir)[-1]
    assert sent["anchor"]["element"] == "s-how" and sent["anchor"]["quote"]
    receipt = page.locator(".lf-margin-cluster").filter(
        has=page.locator('.lf-margin-marker[data-lf-kinds~="comment"]')
    )
    expect(receipt).to_have_count(1)
    assert abs(receipt.bounding_box()["y"] - paragraph.bounding_box()["y"]) <= 6
    # The optimistic thread is already on screen; the accepted reading keeps it there.
    told(page)
    assert abs(receipt.bounding_box()["y"] - paragraph.bounding_box()["y"]) <= 6


def test_status_hover_trace_uses_a_registered_visual_surface(browser, serve):
    """A status follows a package's surface instead of its decorated semantic part."""
    url = serve(
        GENERIC_VISUAL_PAGE,
        layer_registry=GENERIC_VISUAL_LAYER,
        layer_widgets=GENERIC_VISUAL_WIDGETS,
    )
    page = open_page(browser, url)
    resized(page, 1280, 720)
    page.evaluate(
        """async () => {
              const {registerContribution} =
                await window.__lfCheckApi();
          registerContribution({
            key: 'shape-status', target: document.querySelector('#outer'),
            read: () => ({entries: [{
              key: 'shape-status', icon: 'pickup', label: 'Delivered', behavior: 'status'
            }]}), activate: () => {}
          });
        }"""
    )
    margins_laid_out(page)

    status = page.locator('[data-lf-margin-entry-key="shape-status"]')
    expect(status).to_have_attribute("role", "status")
    expect(status).to_have_attribute("tabindex", "-1")
    assert status.evaluate("node => node.tagName") == "SPAN"
    status.hover()
    # The surface draws the trace along its own edge, whole, in the trace's ink; the
    # part it stands for, which holds a decoration too, draws none.
    surface = page.locator("#outer-surface")
    expect(surface).to_have_attribute("data-lf-traced", "")
    expect(page.locator("#outer")).not_to_have_attribute("data-lf-traced", "")
    assert_drawn_in(surface, token_colour(page, "--lf-target-trace-ink"), 1.5)

    page.mouse.move(0, 0)
    expect(page.locator("[data-lf-traced]")).to_have_count(0)
