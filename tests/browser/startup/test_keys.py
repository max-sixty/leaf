"""Keys and controls while saved history is loading, and the help overlay."""

import re

import pytest
from playwright.sync_api import expect
from render_cases_navigation import JOURNEY_V1
from render_harness import (
    PANEL,
    consume_browser_errors,
    holding,
    leaf_page,
    open_page,
    panel_field,
    refuse,
    round_trip,
    select_words,
    watched,
)

from browser.startup import HELD_KEYS_PAGE, _hold_startup
from leaf.log import event_log as events_model
from leaf.source.render_checks import rendered, wait_until_ready

pytestmark = pytest.mark.shifts_unsurveyed


HELD_KEYS_THREAD = {
    "id": "held-thread",
    "kind": "comment",
    "author": "user",
    "revision": 1,
    "text": "Walk to me.",
    "anchor": {"section": "said"},
}


@pytest.mark.parametrize("route", ["pointer", "digit"])
def test_response_reaction_controls_wait_for_history(browser, serve, route):
    """Reaction chips and their digit routes wait for saved history before sending."""
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    held, release = _hold_startup(page, "state")
    posts = []
    page.on(
        "request",
        lambda request: (
            posts.append(request.post_data_json)
            if request.url.endswith("/api/event")
            else None
        ),
    )
    page.goto(serve(HELD_KEYS_PAGE), wait_until="load")
    holding(page, held, 1, "the first private-state read")
    expect(page.locator("body")).to_have_attribute("data-lf-upgraded", "1")
    select_words(page, "#said")
    expect(page.locator(".lf-fab-bar")).to_be_visible()
    page.keyboard.press("c")
    expect(page.locator(".lf-fab-input")).to_be_focused()
    page.keyboard.press("Tab")
    chip = page.locator('.lf-response-options .lf-react[data-lf-emoji="👍"]')
    expect(chip).to_be_visible()
    expect(chip).to_have_attribute("aria-disabled", "true")
    if route == "pointer":
        bounds = chip.bounding_box()
        page.mouse.click(
            bounds["x"] + bounds["width"] / 2, bounds["y"] + bounds["height"] / 2
        )
        expect(chip).to_be_focused()
        assert posts == []
    else:
        page.keyboard.press("1")
        assert posts == []
    release()
    wait_until_ready(page)
    expect(chip).not_to_have_attribute("aria-disabled", "true")
    if route == "pointer":
        chip.click()
    else:
        page.keyboard.press("1")
    round_trip(page)
    reactions = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event.get("emoji") == "👍"
    ]
    assert len(reactions) == 1
    assert reactions[0]["anchor"]["section"] == "said"


def test_package_reading_keys_work_while_history_waits_and_after_offline_fallback(
    browser, serve
):
    """Ordinary package UI stays usable while history loads and after offline fallback."""
    source = leaf_page(
        "Reading before history",
        '<h1>Reading before history</h1><lf-tabs id="reading-views">'
        '<lf-tab id="first" label="First">First view</lf-tab>'
        '<lf-tab id="second" label="Second">Second view</lf-tab></lf-tabs>',
    )
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    watched(page)
    held = []
    page.route("**/api/state*", lambda route: held.append(route))
    page.goto(serve(source), wait_until="load")
    holding(page, held, 1, "the first private-state read")
    expect(page.locator("body")).to_have_attribute("data-lf-upgraded", "1")
    first = page.get_by_role("tab", name="First", exact=True)
    second = page.get_by_role("tab", name="Second", exact=True)
    first.focus()
    page.keyboard.press("ArrowRight")
    expect(second).to_have_attribute("aria-selected", "true")
    for route in held:
        refuse(route)
    held.clear()
    page.unroute("**/api/state*")
    page.route("**/api/state*", refuse)
    expect(page.locator("body")).to_have_attribute("data-lf-presented", "1")
    rendered(page)
    second.focus()
    page.keyboard.press("ArrowLeft")
    expect(first).to_have_attribute("aria-selected", "true")
    page.evaluate("""() => window.addEventListener('keydown', event => {
      if (event.key === 'x') window.offlineKeyArrived = true;
    })""")
    page.keyboard.press("x")
    assert page.evaluate("window.offlineKeyArrived") is True


def test_a_failed_first_read_stays_unpresented_across_the_retry_clock(browser, serve):
    """The retry tick cannot turn a malformed reading into an empty valid history."""
    source = leaf_page(
        "Failed first read",
        '<h1>Failed first read</h1><button id="target">A target</button>',
    )
    saved = {
        "id": "saved-reaction",
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "emoji": "👍",
        "anchor": {"section": "target"},
    }
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    calls, held = [], []
    gate = {"open": False}

    def intercept(route):
        calls.append(route)
        if len(calls) == 1:
            route.fulfill(status=200, content_type="application/json", body="not-json")
        elif gate["open"]:
            route.continue_()
        else:
            held.append(route)

    page.route("**/api/state*", intercept)
    with page.expect_console_message(
        predicate=lambda message: "read failed" in message.text
    ):
        page.goto(serve(source, events=[saved]), wait_until="load")
    expect(page.locator("body")).to_have_attribute("data-lf-upgraded", "1")
    holding(page, held, 1, "the clock's retry of the malformed first read")
    rendered(page)
    expect(page.locator("body")).not_to_have_attribute("data-lf-presented", "1")
    expect(panel_field(page)).to_have_attribute(
        "placeholder", re.compile("^Couldn't show the latest — reload")
    )
    assert (
        page.evaluate(
            "async () => (await window.__lfCheckApi()).readApplication().phase"
        )
        == "waiting"
    )
    gate["open"] = True
    for route in held:
        route.continue_()
    wait_until_ready(page)
    page.locator("#target").click()
    page.keyboard.press("e")
    page.keyboard.press("1")
    round_trip(page)
    events = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] in {"comment", "undo"}
    ]
    assert [(event["kind"], event.get("undoes")) for event in events] == [
        ("comment", None),
        ("undo", "saved-reaction"),
    ]
    consume_browser_errors(page, "read failed")


def test_a_checkbox_keeps_page_keys_after_reveal(browser, serve):
    """A checkbox takes no letters, so its printed page key still walks threads."""
    url = serve(
        leaf_page(
            "Checkbox key",
            "<h1>Checkbox key</h1>"
            "<p id='said'>A sentence the user commented on.</p>"
            "<label><input type='checkbox' id='box'> Agreed</label>",
        ),
        events=[HELD_KEYS_THREAD],
    )
    page = open_page(browser, url)
    page.locator("#box").focus()
    page.keyboard.press("t")
    expect(page.locator('[data-lf-thread="held-thread"]').first).to_be_focused()


def test_editors_and_select_typeahead_keep_letters_while_history_waits(browser, serve):
    """A native field keeps typing and a select keeps typeahead while history loads."""
    url = serve(
        leaf_page(
            "Typing while loading",
            '<h1>Typing while loading</h1><p id="said">A commented sentence.</p>'
            '<textarea id="editor" aria-label="Notes"></textarea>'
            '<select id="pick" aria-label="Animal"><option>dog</option>'
            "<option>cat</option></select>",
        ),
        events=[HELD_KEYS_THREAD],
    )
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    watched(page)
    held, release = _hold_startup(page, "state")
    page.goto(url, wait_until="commit")
    holding(page, held, 1, "the first state read")
    expect(page.locator("body")).to_have_attribute("data-lf-upgraded", "1")
    page.locator("#editor").click()
    page.keyboard.press("c")
    expect(page.locator("#editor")).to_have_value("c")
    page.locator("#pick").focus()
    page.keyboard.press("c")
    expect(page.locator("#pick")).to_have_value("cat")
    release()
    wait_until_ready(page)
    page.locator("#said").click()
    page.keyboard.press("t")
    expect(page.locator('[data-lf-thread="held-thread"]').first).to_be_focused()
    expect(page.locator("#editor")).to_have_value("c")


def test_the_help_overlay_answers_to_one_owner(browser, serve):
    """Open or closed is state with one writer — not several writers and
    classList read-backs, the exact shape the first norm forbids.

    A section is its title, so two drafts on a page are one heading and a project
    widget declaring under a heading a standard one already uses joins it. That is
    the scope talking rather than the declaration: "On a draft" names where the
    user would be located, and there is one such place however many modules
    have something to say about it. Sections keyed on their exact rows would make
    the same heading twice two headings — and the user, who has one keyboard
    and one draft in front of them, would get the reference split in half."""
    html = JOURNEY_V1.replace(
        "</main>",
        '<lf-draft id="draft-second"><pre>A second editable draft.</pre></lf-draft></main>',
    )
    page = open_page(browser, serve(html))
    page.evaluate(
        """async () => {
          const { setContributedCommands } = await window.__lfCheckApi();
          setContributedCommands(document.body, { title: 'On a draft', rows: [{ id: 'test.project-widget', keys: ['F2'],
                  title: 'a project widget using the same heading' }] });
        }"""
    )
    # On a draft, where both declarations stand.
    page.locator("lf-draft").first.get_by_role("button", name="Edit").focus()
    page.keyboard.press("?")
    page.keyboard.press("?")
    expect(page.locator(".lf-command-reference")).to_be_visible()
    expect(
        page.locator(".lf-command-reference h3", has_text="On a draft")
    ).to_have_count(1)
    expect(
        page.locator(
            ".lf-command-reference", has_text="a project widget using the same heading"
        )
    ).to_be_visible()
    expect(
        page.locator(
            '.lf-command-reference [role=option][data-lf-command="draft.edit"]'
        )
    ).to_be_attached()
    # Help is a scope: the table stands down behind it, so c must open nothing under
    # the sheet, neither a panel view nor the page comment in the panel's field.
    page.keyboard.press("c")
    expect(page.locator(f"{PANEL}[data-lf-open]")).to_have_count(0)
    expect(panel_field(page)).not_to_be_focused()
