"""Widgets declared in packages draw, record, and report through Leaf's single-tree Effect UI contract.

`tests/fixtures/packages/verdict` holds `lf-verdict`: Leaf passes its `state` and bound
`notes`, records its `decide` action, and reads each choice as a comment target from its
`data-lf-part` mark. `tests/fixtures/packages/controls` holds `lf-select`, `lf-chosen`,
and `lf-level`. The starter `leaf package init --widget` writes is tested here as the
command writes it.
"""

import pytest
from click.testing import CliRunner
from in_page import plain_elements
from interact_support import (
    WIDGET_FIXTURES,
    append_carried_log_record,
    append_command,
)
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    consume_browser_errors,
    expect_questions_answered,
    holding,
    http_error_console,
    leaf_page,
    navigate,
    open_page,
    round_trip,
    said,
    sending,
    tab_onto,
    told,
    undo,
    write,
)

from browser.threads import open_panel_thread
from leaf.base.schema import PLUGIN_ROOT
from leaf.commands import cli as cli_model
from leaf.log import event_log
from leaf.records import page_data as page_data_model

FIXTURES = PLUGIN_ROOT / "tests" / "fixtures" / "packages"
VERDICT = FIXTURES / "verdict"
EXAMPLE_VERDICT = PLUGIN_ROOT / "docs" / "verdict"
CONTROLS = FIXTURES / "controls"

QUESTION = """
<h1 id="title">Release 4.2</h1>
<lf-group id="release" label="Ship 4.2 today?">
  <p id="premise">The fix is ready and the canary is clean.</p>
  <lf-verdict id="verdict" source="verdict-notes"></lf-verdict>
</lf-group>
"""


def choice(page, widget, value):
    return page.locator(f'#{widget} [data-lf-part="choice:{value}"]')


def decided(page_dir, value, widget="verdict"):
    return append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": widget,
            "verb": "decide",
            "detail": {"value": value},
            "answered": bool(value),
        },
    )


def decisions(page_dir):
    return [
        (event["widget"], event["detail"]["value"])
        for event in event_log.read_events(page_dir)
        if event["kind"] == "action" and event["verb"] == "decide"
    ]


def test_a_plain_element_draws_records_and_takes_a_comment(browser, serve):
    """Leaf sets the recorded decision and the bound notes on the element, a press is
    drawn before its delivery returns and then recorded, Undo takes a decision back,
    each moves the question in Questions, and a comment lands on the one choice aimed
    at."""
    url = live_url(serve(leaf_page("Release 4.2", QUESTION), packages=(VERDICT,)))
    page_data_model.cmd_data_set(
        serve.page_dir, "verdict-notes", {"ship": "Cheapest", "hold": "Safest"}
    )
    decided(serve.page_dir, "hold")
    page = open_page(browser, url)
    ship, hold = choice(page, "verdict", "ship"), choice(page, "verdict", "hold")

    expect(hold).to_have_attribute("aria-pressed", "true")
    expect(hold).to_have_attribute("aria-disabled", "false")
    expect(hold).to_have_attribute("title", "Safest")
    expect_questions_answered(page, "1/1")
    page_data_model.cmd_data_set(
        serve.page_dir, "verdict-notes", {"ship": "Cheapest", "hold": "Slowest"}
    )
    expect(hold).to_have_attribute("title", "Slowest")

    undo(page)
    expect(hold).to_have_attribute("aria-pressed", "false")
    expect_questions_answered(page, "0/1")

    held = []
    page.route("**/api/event", lambda route: held.append(route))
    ship.click()
    holding(page, held, 1, "the decision whose delivery is held")
    assert ship.get_attribute("aria-pressed") == "true", (
        "the press waited for the server before it was drawn"
    )
    held[0].continue_()
    page.unroute("**/api/event")
    round_trip(page)
    assert decisions(serve.page_dir) == [("verdict", "hold"), ("verdict", "ship")]
    expect_questions_answered(page, "1/1")

    hold.click(modifiers=["Alt"])
    expect(page.locator('[data-lf-mark~="pending"]')).to_have_attribute(
        "data-lf-part", "choice:hold"
    )
    write(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "What would holding cost us?",
    )
    page.keyboard.press("ControlOrMeta+Enter")
    round_trip(page)
    assert [
        event["anchor"]
        for event in event_log.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ] == [{"element": "verdict", "part": "choice:hold"}]
    assert ship.get_attribute("aria-pressed") == "true", "aiming at a choice decided it"


def test_the_docs_example_records_an_answer_once(browser, serve):
    markup = (
        '<h1 id="title">Release 4.2</h1><lf-group id="release" label="Ship 4.2 today?">'
        '<lf-verdict id="verdict" verdict="ship"></lf-verdict></lf-group>'
    )
    url = live_url(serve(leaf_page("Release 4.2", markup), packages=(EXAMPLE_VERDICT,)))
    page = open_page(browser, url)
    ship, hold = choice(page, "verdict", "ship"), choice(page, "verdict", "hold")
    expect(ship).to_have_attribute("aria-pressed", "true")

    with sending(page, "the first answer"):
        ship.click()
    expect(ship).to_have_attribute("aria-pressed", "true")
    ship.click()
    round_trip(page)
    expect(ship).to_have_attribute("aria-pressed", "true")
    with sending(page, "the changed answer"):
        hold.click()
    expect(hold).to_have_attribute("aria-pressed", "true")
    assert decisions(serve.page_dir) == [("verdict", "ship"), ("verdict", "hold")]


def test_an_event_that_reaches_nobody_is_its_elements_failure(browser, serve):
    """Leaf hears a hold at the document, so an `lf-hold` that does not bubble begins
    no hold and tells nobody. Leaf reports it as the failure of the element that
    dispatched it, and says nothing of one dispatched to bubble and be composed. In a
    shadow stage it reports one that bubbles and is not composed, which never leaves
    the stage."""
    url = live_url(serve(leaf_page("Release 4.2", QUESTION), packages=(VERDICT,)))
    page = open_page(browser, url)
    verdict = page.locator("#verdict")

    plain_elements.dispatch_hold(verdict, {"bubbles": True, "composed": True}, False)
    plain_elements.dispatch_hold(verdict, {}, False)
    [reported] = consume_browser_errors(page, '<lf-verdict id="verdict"> failed: ')
    assert "`lf-hold` did not reach Leaf" in said(reported)

    plain_elements.dispatch_hold(verdict, {"bubbles": True, "composed": True}, True)
    plain_elements.dispatch_hold(verdict, {"bubbles": True}, True)
    [reported] = consume_browser_errors(page, "<lf-part> failed: ")
    assert "`lf-hold` did not reach Leaf" in said(reported)


def test_the_starter_package_init_writes_draws_and_records(browser, serve, tmp_path):
    """The widget `package init --widget` writes works as written: it draws its two
    choices, a press shows as chosen and reaches the log, Undo takes it back, and a
    quoted copy draws its choices disabled and records nothing."""
    package = tmp_path / "starter"
    made = CliRunner().invoke(
        cli_model.cli, ["package", "init", str(package), "--widget", "lf-thing"]
    )
    assert made.exit_code == 0, made.output
    markup = (
        '<h1 id="title">Starter</h1><lf-thing id="thing"></lf-thing>'
        '<lf-sample id="quoted" label="A quoted starter">'
        '<lf-thing id="quoted-thing"></lf-thing></lf-sample>'
    )
    url = live_url(serve(leaf_page("Starter", markup), packages=(package,)))
    page = open_page(browser, url)
    yes, no = (
        page.locator("#thing").get_by_role("button", name=name)
        for name in ("Yes", "No")
    )
    expect(yes).to_have_attribute("aria-pressed", "false")
    expect(no).to_have_attribute("aria-pressed", "false")

    def chosen():
        return [
            (event["widget"], event["verb"], event["detail"])
            for event in event_log.read_events(serve.page_dir)
            if event["kind"] == "action"
        ]

    with sending(page, "the choice"):
        yes.click()
    expect(yes).to_have_attribute("aria-pressed", "true")
    assert chosen() == [("thing", "choose", {"value": "yes"})]

    undo(page)
    expect(yes).to_have_attribute("aria-pressed", "false")

    quoted = page.locator("#quoted-thing").get_by_role("button", name="Yes")
    expect(quoted).to_have_attribute("aria-disabled", "true")
    # Playwright presses no disabled control, so the click is forced onto it.
    quoted.click(force=True)
    round_trip(page)
    expect(quoted).to_have_attribute("aria-pressed", "false")
    assert len(chosen()) == 1


def test_a_plain_element_in_an_agent_s_reply_draws_and_records(browser, serve):
    """A reply's markup mounts after the page has started, inside the thread's shadow
    tree, on a page that holds no such element: the element there is set its recorded
    decision, and its press reaches the page's log."""
    url = live_url(
        serve(
            leaf_page("Release 4.2", '<p id="premise">The fix is ready.</p>'),
            packages=(VERDICT,),
        )
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "id": "c-ship",
            "author": "user",
            "revision": 1,
            "text": "When should this ship?",
        },
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": "c-ship",
            "revision": 1,
            "text": "Decide here.\n\n"
            '<lf-group id="reply-release" label="Ship 4.2 today?">'
            '<lf-verdict id="reply-verdict"></lf-verdict></lf-group>',
        },
    )
    decided(serve.page_dir, "hold", widget="reply-verdict")
    page = open_page(browser, url)
    open_panel_thread(page, "c-ship")
    ship = choice(page, "reply-verdict", "ship")
    expect(choice(page, "reply-verdict", "hold")).to_have_attribute(
        "aria-pressed", "true"
    )

    with sending(page, "the decision"):
        ship.click()
    expect(ship).to_have_attribute("aria-pressed", "true")
    assert decisions(serve.page_dir) == [
        ("reply-verdict", "hold"),
        ("reply-verdict", "ship"),
    ]


PLAN = """
<h1 id="title">Seats</h1>
<lf-group id="plan" label="Which plan?">
  <p id="premise">Seats are billed monthly on every plan.</p>
  <lf-select id="plan-choice">
    <demo-select placeholder="Choose a plan">
      <demo-option value="starter">Starter</demo-option>
      <demo-option value="team">Team</demo-option>
      <demo-option value="scale">Scale</demo-option>
    </demo-select>
  </lf-select>
</lf-group>
"""
CHOSEN = '<lf-chosen id="plan-chosen" for="plan-choice"></lf-chosen>'
QUOTED_PLAN = """
<lf-sample id="quoted-plan" label="A quoted choice">
  <lf-select id="quoted-choice" value="starter">
    <demo-select>
      <demo-option value="starter">Starter</demo-option>
      <demo-option value="team">Team</demo-option>
    </demo-select>
  </lf-select>
</lf-sample>
"""


def chose(page_dir, value):
    """Record a choice of plan as another tab's pick reaches the log."""
    return append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "plan-choice",
            "verb": "choose",
            "detail": {"value": value},
            "answered": bool(value),
        },
    )


def chosen(page_dir):
    return [
        (event["widget"], event["detail"]["value"])
        for event in event_log.read_events(page_dir)
        if event["kind"] == "action" and event["verb"] == "choose"
    ]


def pick(page, widget, value):
    """Choose `value` in the select `widget` with the pointer. The select says
    `change` once it has drawn the choice, after the press returns."""
    select = page.locator(f"#{widget}")
    select.get_by_role("combobox").click()
    select.locator(f'demo-option[value="{value}"]').click()


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_component_with_no_code_for_leaf_records_what_its_declaration_names(
    engine, serve, request
):
    """The select holds its value in `value` and says `change`. The `lf-select` round
    it keeps that property on it, and the tag's `record` names the property. A pick by
    pointer and one by keyboard are each recorded and answer the question in Questions,
    a reload shows the recorded pick, and Undo takes it back and asks again. The select
    stands under the library's own tag, where an option whose words change finds it, so
    it shows the new words."""
    url = live_url(serve(leaf_page("Seats", PLAN), packages=(CONTROLS,)))
    page = open_page(request.getfixturevalue(engine), url)
    select = page.locator("#plan-choice")
    shown = select.get_by_role("combobox")
    expect_questions_answered(page, "0/1")

    with sending(page, "the pick"):
        pick(page, "plan-choice", "team")
    assert chosen(serve.page_dir) == [("plan-choice", "team")]
    expect_questions_answered(page, "1/1")

    select.locator('demo-option[value="team"]').evaluate(
        "node => { node.textContent = 'Team, billed yearly'; }"
    )
    expect(shown).to_have_value("Team, billed yearly")

    navigate(page, url)
    expect(shown).to_have_value("Team")
    expect_questions_answered(page, "1/1")

    undo(page)
    expect(shown).to_have_value("")
    expect_questions_answered(page, "0/1")

    tab_onto(shown)
    page.keyboard.press("Enter")
    expect(select.locator("demo-select")).to_have_js_property("open", True)
    page.keyboard.press("ArrowDown")
    page.keyboard.press("ArrowDown")
    with sending(page, "the pick"):
        page.keyboard.press("Enter")
    expect(shown).to_have_value("Scale")
    # The reload's set and the Undo's recorded nothing of their own.
    assert chosen(serve.page_dir) == [("plan-choice", "team"), ("plan-choice", "scale")]
    expect_questions_answered(page, "1/1")


def test_a_recorded_property_shows_what_the_page_holds(browser, serve):
    """The element shows the recorded value whoever wrote it, and an event it
    dispatches while its property reads that value, as a later answer to Leaf's set
    does, records nothing. A change made where the user may not act, and one the
    server refuses, returns to the recorded value. A value the user is still changing
    survives a move of the reading that leaves the recorded value alone, and is
    recorded once the element says `change`. The select's `value` is also an output.
    `lf-chosen`, which reads it, shows each value Leaf sets, for which the element
    says no `change`, and the user's pick, whose `change` only bubbles to the element
    from the select inside it."""
    url = live_url(
        serve(leaf_page("Seats", PLAN + CHOSEN + QUOTED_PLAN), packages=(CONTROLS,))
    )
    chose(serve.page_dir, "scale")
    page = open_page(browser, url)
    select = page.locator("#plan-choice demo-select")
    quoted = page.locator("#quoted-choice demo-select")
    reader = page.locator("#plan-chosen")
    expect(select).to_have_js_property("value", "scale")
    expect(reader).to_have_text("scale")

    chose(serve.page_dir, "starter")
    told(page)
    expect(select).to_have_js_property("value", "starter")
    expect(reader).to_have_text("starter")

    # The quoted select ignores picks rather than recording them.
    pick(page, "quoted-choice", "team")

    def refuse(route):
        command = route.request.post_data_json
        if command["kind"] != "action":
            return route.continue_()
        route.fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": command["attempt"],
                "error": "refused before append",
                "final": True,
            },
        )

    page.route("**/api/event", refuse)
    with sending(page, "the pick the server refuses"):
        pick(page, "plan-choice", "team")
    page.unroute("**/api/event")
    consume_browser_errors(page, http_error_console(400))
    assert select.evaluate("node => node.value") == "starter"
    assert quoted.evaluate("node => node.value") == "starter"
    assert reader.text_content() == "starter"

    held = []
    page.route("**/api/event", lambda route: held.append(route))
    pick(page, "plan-choice", "team")
    holding(page, held, 1, "the pick whose delivery is held")
    expect(reader).to_have_text("team")
    held[0].continue_()
    page.unroute("**/api/event")
    round_trip(page)
    assert select.evaluate("node => node.value") == "team"
    assert chosen(serve.page_dir) == [
        ("plan-choice", "scale"),
        ("plan-choice", "starter"),
        ("plan-choice", "team"),
    ]


LEVEL = """
<h1 id="title">Report</h1>
<p id="premise">Set how much detail the report carries.</p>
<lf-level id="detail" label="Detail" min="0" max="10" value="3"></lf-level>
"""


def levels(page_dir):
    return [
        event["detail"]["value"]
        for event in event_log.read_events(page_dir)
        if event["kind"] == "action" and event["verb"] == "set"
    ]


def test_what_an_element_says_from_inside_leaf_s_set_is_not_the_user_s_act(
    browser, serve
):
    """The range keeps its value within its scale and says `level-change` from
    inside every set that moves it, so as Leaf sets a recorded 70 it comes to hold 10
    and says so. Leaf records nothing of that, on arrival or as Undo sets the value
    again, and records the step the user makes, which the range says with the same
    event."""
    url = live_url(serve(leaf_page("Report", LEVEL), packages=(CONTROLS,)))
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "detail",
            "verb": "set",
            "detail": {"value": "70"},
        },
    )
    page = open_page(browser, url)
    level = page.locator("#detail")
    slider = level.get_by_role("slider")
    expect(slider).to_have_js_property("value", "10")

    tab_onto(slider)
    with sending(page, "the step"):
        page.keyboard.press("ArrowLeft")
    assert levels(serve.page_dir) == ["70", "9"]

    undo(page)
    expect(slider).to_have_js_property("value", "10")
    tab_onto(slider)
    with sending(page, "the step"):
        page.keyboard.press("ArrowLeft")
    assert levels(serve.page_dir) == ["70", "9", "9"]


WORKER = {
    "lf-plain-worker": {
        "description": "A worker, which says what its agent last reported.",
        "attributes": {
            "properties": {"state": {"enum": ["idle", "working"]}},
            "required": ["id", "state"],
        },
        "content": "empty",
        "verbs": {
            "state": {
                "writer": "agent",
                "unit": "widget",
                "text": True,
                "record": {"kind": "value", "attr": "state"},
            }
        },
    }
}


def roster(serve):
    """A page holding one worker, `wren`, that has reported nothing."""
    return live_url(
        serve(
            leaf_page(
                "Roster", '<lf-plain-worker id="wren" state="idle"></lf-plain-worker>'
            ),
            layer_registry=WORKER,
            layer_widgets={
                "lf-plain-worker.js": (WIDGET_FIXTURES / "plain-worker.js").read_text()
            },
        )
    )


def report_working(page, page_dir):
    """Log wren's report that it is working, and wait for the page to take it in."""
    report = CliRunner().invoke(
        cli_model.cli,
        [
            "page",
            "report",
            str(page_dir),
            "wren",
            "state",
            "value=working",
            "text=checking the mount prices",
        ],
    )
    assert report.exit_code == 0, report.output
    told(page)


def test_a_plain_element_draws_the_report_in_force_from_its_state(browser, serve):
    """An element with no base class reads the report in force on its agent-written
    verb from its own `state`, the report's note in its `detail`: on arrival, as a
    report comes in, and on a page that opens holding one."""
    url = roster(serve)
    page = open_page(browser, url)
    worker = page.locator("#wren output")
    expect(worker).to_have_text("idle: no report yet")

    report_working(page, serve.page_dir)
    expect(worker).to_have_text("working: checking the mount prices")

    navigate(page, url)
    expect(worker).to_have_text("working: checking the mount prices")
