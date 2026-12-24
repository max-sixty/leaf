"""The user's own words as an answer: the field under a question's options, and the
answer standing beside them."""

import base64
import re

import pytest
from in_page import focus
from interact_support import append_carried_log_record, stamp
from playwright.sync_api import expect
from render_cases_interaction import (
    QUESTION_PAGE,
    QUESTION_WITH_CONTEXT_PAGE,
    live_url,
)
from render_cases_layout import token_colour
from render_harness import (
    PASTE_PNG,
    consume_browser_errors,
    example_media,
    expect_error_waits_in_menu,
    expect_key_faces,
    expect_questions_answered,
    hold_routes,
    holding,
    http_error_console,
    leaf_page,
    open_page,
    open_threads,
    rendered,
    round_trip,
    select,
    sending,
    stamp_page,
    stored_draft_text,
    told,
    undo,
    word_point,
    write,
)

from browser.threads import open_panel_thread
from leaf.log import event_log as events_model
from leaf.source.render_probes import wait_until_ready
from leaf_dev.browser import text_field

pytestmark = pytest.mark.shifts_unsurveyed


def answers(serve, widget):
    """What each `choose` on `widget` recorded, in the log's order."""
    return [
        event["detail"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "action"
        and (event["widget"], event["verb"]) == (widget, "choose")
    ]


CARDS = (
    '<lf-option id="{0}-a" label="Steel"><strong>Steel</strong><p>Lasts longest.</p></lf-option>'
    '<lf-option id="{0}-b" label="Cedar"><strong>Cedar</strong><p>Needs sealing.</p></lf-option>'
)
NAMES = '<lf-option id="{0}-a">Steel</lf-option><lf-option id="{0}-b">Cedar</lf-option>'


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "iphone"])
def test_a_question_stands_as_tall_while_its_code_loads(engine, request, serve):
    """A question holds the room of its field and Done until its widget's code draws
    them, so nothing under it moves as the page opens. One in a message gets no field, and
    holds no room for it."""
    groups = [
        (f"{kind}-{number}", attributes, options)
        for kind, options in (("cards", CARDS), ("names", NAMES))
        for number, attributes in enumerate(
            (
                "",
                "multiple",
                "closed",
                "closed multiple",
                "across",
                "across multiple",
                'style="font-size: 13px"',
            )
        )
    ]
    url = serve(
        leaf_page(
            "Questions",
            "<h1>Questions</h1>"
            + "".join(
                f'<lf-group id="{name}-q"><h2 id="{name}-h">Which bracket?</h2>'
                f'<lf-options id="{name}" {attributes}>{options.format(name)}</lf-options>'
                "</lf-group>"
                for name, attributes, options in groups
            ),
        )
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "id": "c1",
            "author": "user",
            "revision": 1,
            "text": "Why?",
        },
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": "c1",
            "revision": 1,
            "text": f'<lf-options id="asked">{NAMES.format("asked")}</lf-options>'
            f'<lf-options id="any" multiple>{NAMES.format("any")}</lf-options>',
        },
    )
    lent = request.getfixturevalue(engine)
    page = lent.new_page()
    heights = """els => Object.fromEntries(els.map(
      (el) => [el.id, el.getBoundingClientRect().height]))"""
    every = page.locator("lf-options")
    loading = page.locator("lf-options[inert][aria-busy]")
    with hold_routes(page, "**/widgets/lf-options.js") as module:
        page.goto(url, wait_until="commit")
        holding(page, module, 1, "the options' code")
        expect(loading).to_have_count(len(groups))
        open_panel_thread(page, "c1")
        expect(loading).to_have_count(len(groups) + 2)
        before = every.evaluate_all(heights)
    wait_until_ready(page)
    expect(loading).to_have_count(0)
    assert every.evaluate_all(heights) == pytest.approx(before, abs=0.5)


def test_words_answer_a_question_and_undo_puts_them_back_in_the_field(browser, serve):
    """Enter answers a question that takes one answer with the words in the field. They
    stand above it as a picked option does, and take the place of the pick before them;
    a pick takes theirs, and leaves them in the field to go on with. Enter leaves the
    user on the question, where the next key walks on. Each undo takes back one gesture,
    and the one that takes back the words returns them to the field. The answer survives
    a reload."""
    page = open_page(browser, serve(QUESTION_PAGE))
    group = page.locator("#bracket")
    field = text_field(group, name="Something else", exact=True)
    own = group.locator("lf-option[data-lf-gen]")
    steel = page.locator("#br-steel")
    steel.click()
    round_trip(page)
    write(field, "Ask the neighbours first")
    expect(steel).to_have_attribute("selected", "")
    with sending(page, "the answer"):
        page.keyboard.press("Enter")

    expect(own).to_have_count(1)
    expect(own).to_have_attribute("selected", "")
    expect(own).to_have_text("Ask the neighbours first")
    expect(steel).not_to_have_attribute("selected", "")
    expect(field).to_have_js_property("value", "")
    expect(group).to_be_focused()
    expect_questions_answered(page, "1/3")
    assert answers(serve, "bracket")[-1] == {
        "value": [],
        "words": ["Ask the neighbours first"],
    }
    page.keyboard.press("q")
    expect(page.locator("#tools-decision")).to_be_focused()
    expect(field).to_have_js_property("value", "")

    page.reload(wait_until="load")
    page.wait_for_function(
        "() => document.body.getAttribute('data-lf-presented') === '1'"
    )
    expect(own).to_contain_text("Ask the neighbours first")
    steel.click()
    round_trip(page)
    expect(own).to_have_count(0)
    expect(field).to_have_js_property("value", "Ask the neighbours first")
    undo(page)
    expect(own).to_contain_text("Ask the neighbours first")
    expect(steel).not_to_have_attribute("selected", "")
    expect(field).to_have_js_property("value", "")
    undo(page)
    expect(own).to_have_count(0)
    expect(steel).to_have_attribute("selected", "")
    expect(field).to_have_js_property("value", "Ask the neighbours first")


def test_a_pick_on_an_older_version_leaves_the_words_it_replaces_in_the_field(
    browser, serve
):
    """An older version draws the question as it stood then, unanswered. A pick there
    still replaces the answer given since, on another device, so that answer's words go
    to the field the pick stands over."""
    url = serve(QUESTION_PAGE)
    again = QUESTION_PAGE.replace("</h1>", ", again</h1>", 1)
    stamp_page(serve.page_dir, again, "again")
    phone = open_page(browser, live_url(url), context=browser.new_context())
    write(
        text_field(phone.locator("#bracket"), name="Something else", exact=True),
        "Ask the neighbours first",
    )
    with sending(phone, "the answer in words"):
        phone.keyboard.press("Enter")

    older = open_page(browser, url, pin=True, context=browser.new_context())
    group = older.locator("#bracket")
    expect(group.locator("lf-option[data-lf-gen]")).to_have_count(0)
    with sending(older, "the pick"):
        older.locator("#br-steel").click()
    assert answers(serve, "bracket")[-1] == {"value": ["br-steel"]}
    expect(text_field(group, name="Something else", exact=True)).to_have_js_property(
        "value", "Ask the neighbours first"
    )


def test_undo_takes_back_the_answer_just_sent(browser, serve):
    """⌘Z right after Enter takes the answer back and puts its words in the field, which
    its number reaches to go on with them. In a field that holds words, ⌘Z is for the
    typing."""
    page = open_page(browser, serve(QUESTION_PAGE))
    group = page.locator("#bracket")
    field = text_field(group, name="Something else", exact=True)
    own = group.locator("lf-option[data-lf-gen]")
    write(field, "Ask the neighbours")
    with sending(page, "the answer"):
        page.keyboard.press("Enter")
    expect(own).to_have_count(1)
    undo(page)
    expect(own).to_have_count(0)
    expect(field).to_have_js_property("value", "Ask the neighbours")
    page.keyboard.press("3")
    expect(field).to_be_focused()
    page.keyboard.type(" first")
    with sending(page, "the answer again"):
        page.keyboard.press("Enter")
    expect(own).to_contain_text("Ask the neighbours first")

    write(field, "Or")
    page.keyboard.press("ControlOrMeta+z")
    expect(field).to_have_js_property("value", "")
    expect(own).to_have_count(1)


def test_several_answers_hold_the_users_words_beside_their_picks(browser, serve):
    """Where a question takes several answers, what the user types stands beside their
    picks and what they typed before, until Done. A press on the mark of one of their
    answers puts it back in the field, ahead of what they were writing there, by pointer
    or by key, and an undo of that press puts it back in the answer."""
    page = open_page(browser, serve(QUESTION_PAGE))
    group = page.locator("#jobs")
    field = text_field(group, name="Something else", exact=True)
    own = group.locator("lf-option[data-lf-gen]")
    page.locator("#job-heater").click()
    for words in ("Insulate the battery", "Oil the gate"):
        write(field, words)
        with sending(page, "the words"):
            page.keyboard.press("Enter")
    page.locator("#job-camera").click()
    round_trip(page)
    expect(own).to_have_count(2)
    expect_questions_answered(page, "0/3")
    both = {
        "value": ["job-heater", "job-camera"],
        "words": ["Insulate the battery", "Oil the gate"],
    }
    assert answers(serve, "jobs")[-1] == both

    # Taking back a pick leaves the words, which the pick only stood beside.
    undo(page)
    expect(own).to_have_count(2)
    expect(field).to_have_js_property("value", "")

    write(field, "Half a thought")
    own.first.locator(".lf-pick").click()
    round_trip(page)
    expect(own).to_have_count(1)
    expect(field).to_have_js_property("value", "Insulate the battery\n\nHalf a thought")
    expect(field).to_be_focused()
    write(field, "Insulate the battery")
    page.keyboard.press("Escape")
    undo(page)
    expect(own).to_have_count(2)
    expect(field).to_have_js_property("value", "")
    own.first.locator(".lf-pick").click()
    round_trip(page)
    expect(own).to_have_count(1)
    own.locator(".lf-pick").focus()
    page.keyboard.press("Space")
    round_trip(page)
    expect(own).to_have_count(0)
    expect(field).to_be_focused()
    expect(page.locator("#job-heater")).to_have_attribute("selected", "")
    assert answers(serve, "jobs")[-1] == {"value": ["job-heater"]}


def test_answers_taken_back_together_return_without_a_copy_in_the_field(browser, serve):
    """Answers taken back one after another stand in the field ahead of what the user is
    writing there, and as each undo returns one to the answer it leaves the field. A
    double press on a mark is one press, though the next answer moves up under it."""
    page = open_page(browser, serve(QUESTION_PAGE))
    group = page.locator("#jobs")
    field = text_field(group, name="Something else", exact=True)
    own = group.locator("lf-option[data-lf-gen]")
    for words in ("Oil the gate", "Insulate the battery"):
        write(field, words)
        with sending(page, words):
            page.keyboard.press("Enter")
    write(field, "Half a thought")
    page.keyboard.press("Escape")
    own.first.locator(".lf-pick").dblclick()
    round_trip(page)
    expect(own).to_have_text(["Insulate the battery"])
    own.locator(".lf-pick").click()
    round_trip(page)
    expect(own).to_have_count(0)
    expect(field).to_have_js_property(
        "value", "Insulate the battery\n\nOil the gate\n\nHalf a thought"
    )
    page.keyboard.press("Escape")
    undo(page)
    expect(field).to_have_js_property("value", "Oil the gate\n\nHalf a thought")
    undo(page)
    expect(own).to_have_text(["Oil the gate", "Insulate the battery"])
    expect(field).to_have_js_property("value", "Half a thought")


def test_a_number_pressed_on_an_answer_in_words_keeps_the_user_in_the_question(
    browser, serve
):
    """A pick by number from the answer's own mark takes the answer's row away and leaves
    the user on the option they picked, where the next number still answers."""
    page = open_page(browser, serve(QUESTION_PAGE))
    group = page.locator("#bracket")
    write(text_field(group, name="Something else", exact=True), "Ask the neighbours")
    with sending(page, "the answer"):
        page.keyboard.press("Enter")
    group.locator("lf-option[data-lf-gen] > .lf-pick").focus()
    page.keyboard.press("2")
    round_trip(page)
    expect(page.locator("#br-cedar > .lf-pick")).to_be_focused()
    page.keyboard.press("1")
    round_trip(page)
    expect(page.locator("#br-steel")).to_have_attribute("selected", "")


@pytest.mark.parametrize("engine", ["browser", "iphone"])
def test_the_circle_beside_the_field_answers_with_the_words_in_it(
    engine, request, serve
):
    """A press on the circle beside the field picks the words written there, as one on an
    option's circle picks the option, whether or not the user is still in the field. They
    stay in the field only where the question takes several answers. With nothing written,
    it puts the user in the field."""
    lent = request.getfixturevalue(engine)
    phone = engine == "iphone"
    page = open_page(
        None if phone else lent,
        serve(QUESTION_PAGE),
        context=lent if phone else None,
    )
    for name, left in (("bracket", False), ("jobs", True)):
        group = page.locator(f"#{name}")
        field = text_field(group, name="Something else", exact=True)
        circle = group.locator("[part~=circle]")
        press = circle.tap if phone else circle.click
        press()
        expect(field).to_be_focused()
        expect(group.locator("lf-option[data-lf-gen]")).to_have_count(0)
        write(field, "Ask the neighbours")
        if left:
            page.keyboard.press("Escape")
        press()
        round_trip(page)
        expect(group.locator("lf-option[data-lf-gen]")).to_have_text(
            ["Ask the neighbours"]
        )
        expect(field).to_have_js_property("value", "")
        expect(field if name == "jobs" else group).to_be_focused()
    expect_questions_answered(page, "1/3")


def test_done_takes_along_the_words_left_in_the_field(browser, serve):
    """Done answers with everything the question shows, the words still in the field
    included, so none waits there unsent under a finished question."""
    page = open_page(browser, serve(QUESTION_PAGE))
    group = page.locator("#jobs")
    field = text_field(group, name="Something else", exact=True)
    page.locator("#job-heater").click()
    write(field, "Oil the gate")
    group.get_by_role("button", name="Done").click()
    round_trip(page)
    expect(group.locator("lf-option[data-lf-gen]")).to_contain_text("Oil the gate")
    expect(field).to_have_js_property("value", "")
    expect_questions_answered(page, "1/3")
    done = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "action"
    ][-1]
    assert (done["verb"], done["facts"]["picked"], done["facts"]["words"]) == (
        "answer",
        ["job-heater"],
        ["Oil the gate"],
    )


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_an_answer_in_words_is_neither_undone_nor_commented_on_by_accident(
    engine, request, serve
):
    """The answer arrives under the pointer that sent it, so a double-click on Send
    leaves it standing. A double-click on its words, or a drag over them, selects them
    and offers no comment on them, since they are the user's own and the agent already has
    them: the comment offered is still the one on the question the user stands on."""
    page = open_page(request.getfixturevalue(engine), serve(QUESTION_PAGE))
    group = page.locator("#bracket")
    write(text_field(group, name="Something else", exact=True), "Ask the neighbours")
    send = group.locator(".lf-compose-submit").bounding_box()
    page.mouse.dblclick(send["x"] + send["width"] / 2, send["y"] + send["height"] / 2)
    round_trip(page)
    own = group.locator("lf-option[data-lf-gen]")
    expect(own).to_have_count(1)
    assert answers(serve, "bracket") == [{"value": [], "words": ["Ask the neighbours"]}]

    words = own.locator("p")
    words.dblclick(position={"x": 5, "y": 8})
    expect(own).to_have_count(1)
    assert page.evaluate("() => getSelection().toString().trim()") == "Ask"
    # From the far end, since a drag begun on the selected word would carry it.
    start, end = word_point(words, "neighbours"), word_point(words, "Ask")
    select(page, (start["x"], start["y"]), (end["x"], end["y"]))
    rendered(page)
    assert "the" in page.evaluate("() => getSelection().toString()")
    page.keyboard.press("c")
    page.keyboard.type("Which neighbours?")
    with sending(page, "the comment"):
        page.keyboard.press("Enter")
    comment = events_model.read_events(serve.page_dir)[-1]
    assert (comment["kind"], comment["anchor"]) == ("comment", {"element": "bracket"})
    expect(own).to_have_count(1)


def test_half_typed_words_survive_everything_that_happens_around_them(browser, serve):
    """The words a user is typing stay in the field, with the caret where it was, while
    another question is answered and a version rewrites this one, and stand there again
    after a reload."""
    page = open_page(browser, live_url(serve(QUESTION_PAGE)))
    field = text_field(page.locator("#bracket"), name="Something else", exact=True)
    write(field, "Ask the neigh")
    page.locator("#tl-clamp").click()
    round_trip(page)
    expect(field).to_have_js_property("value", "Ask the neigh")

    field.focus()
    page.keyboard.press("End")
    (serve.page_dir / "index.html").write_text(
        QUESTION_PAGE.replace("Cheap; needs sealing.", "Cheap; needs sealing twice.")
    )
    assert stamp(serve.page_dir, "Priced the sealing").exit_code == 0
    told(page)
    expect(page.locator("#br-cedar")).to_contain_text("sealing twice")
    expect(field).to_be_focused()
    page.keyboard.type("bours")
    expect(field).to_have_js_property("value", "Ask the neighbours")
    assert stored_draft_text(page, "widget:choose:bracket") == "Ask the neighbours"

    page.reload(wait_until="load")
    page.wait_for_function(
        "() => document.body.getAttribute('data-lf-presented') === '1'"
    )
    expect(field).to_have_js_property("value", "Ask the neighbours")
    assert answers(serve, "bracket") == []


def test_an_answer_holds_any_words_the_user_types(browser, serve):
    """A list keeps its items, and an address with nowhere to break stays inside its card,
    a link as the page's links are drawn."""
    page = open_page(browser, serve(QUESTION_PAGE))
    group = page.locator("#bracket")
    field = text_field(group, name="Something else", exact=True)
    words = group.locator("lf-option[data-lf-gen] .lf-own-words")
    fits = """el => el.scrollWidth <= el.clientWidth
      && document.documentElement.scrollWidth <= document.documentElement.clientWidth"""
    for typed, drawn, count in (
        ("First the steel\n\n- then the cedar\n- then paint", "ul > li", 2),
        ("https://example.com/" + "unbroken" * 30, "a", 1),
    ):
        write(field, typed)
        with sending(page, "the answer"):
            page.keyboard.press("Enter")
        expect(words.locator(drawn)).to_have_count(count)
        assert words.evaluate(fits), typed
    expect(words.locator("a")).to_have_css("color", token_colour(page, "--lf-accent"))


def test_the_field_reads_as_an_unpicked_option(browser, serve):
    """The field stands as tall as an option, its words set as an option's in the names'
    column, and its digit in the column of theirs."""
    page = open_page(browser, serve(QUESTION_PAGE))
    typography = """el => { const s = getComputedStyle(el);
                             return [s.fontFamily, s.fontSize, parseFloat(s.lineHeight)]; }"""
    words_open = """el => el.getBoundingClientRect().x
      + parseFloat(getComputedStyle(el).paddingInlineStart)
      + parseFloat(getComputedStyle(el).borderInlineStartWidth)"""
    named = page.locator("#br-steel strong")
    field = page.locator("#bracket .lf-options-write leaf-text")
    face, size, line = field.evaluate(typography)
    named_face, named_size, named_line = named.evaluate(typography)
    assert (face, size) == (named_face, named_size)
    assert line == pytest.approx(named_line, abs=1 / 64)
    assert field.evaluate(words_open) == pytest.approx(
        named.bounding_box()["x"], abs=0.5
    )
    height = "el => el.getBoundingClientRect().height"
    assert page.locator("#jobs .lf-options-write").evaluate(height) == pytest.approx(
        page.locator("#job-camera").evaluate(height), abs=0.5
    )
    page.keyboard.press("q")
    page.keyboard.press("q")
    digits = page.locator(
        "#bracket > :is(lf-option, .lf-options-write) > .lf-key-badge"
    )
    expect_key_faces(digits, "1", "2", "3")
    starts = digits.evaluate_all("els => els.map((el) => el.getBoundingClientRect().x)")
    assert max(starts) - min(starts) < 0.5, starts


def test_an_option_mark_keeps_the_field_and_clarification_as_separate_routes(
    browser, serve
):
    """The field stays in Tab order while c enters the visible thread."""
    url = serve(QUESTION_WITH_CONTEXT_PAGE)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "anchor": {"element": "storage-options"},
            "text": "Archive them locally or remotely?",
        },
    )

    page = open_page(browser, url)
    mark = page.locator("#storage-evict .lf-pick")
    mark.focus()
    expect(mark).to_be_focused()
    expect(page.locator("#storage-options .lf-page-thread")).to_have_count(0)

    # Enter is not navigation from a checkbox. It neither chooses the option nor enters
    # the field, which is an ordinary later stop in the Tab order.
    page.keyboard.press("Enter")
    expect(mark).to_be_focused()
    expect(
        page.locator("#storage-options .lf-options-write leaf-text")
    ).not_to_be_focused()
    expect(page.locator("#storage-options lf-option[selected]")).to_have_count(0)

    # Located on the question shows its discussion beside it, so c enters the reply
    # instead of adding an answer or opening another comment box.
    reply = page.locator(".lf-margin-preview .lf-page-thread leaf-text")
    expect(page.locator(".lf-margin-preview")).to_be_visible()
    page.keyboard.press("c")
    expect(reply).to_be_focused()
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_hidden()
    expect(
        page.locator("#storage-options .lf-options-write leaf-text")
    ).not_to_be_focused()
    page.keyboard.press("Escape")
    expect(reply).not_to_be_focused()
    expect(page.locator("#storage-options lf-option[selected]")).to_have_count(0)


def test_the_field_hands_its_words_to_the_answer_it_drew(held_events, serve):
    """The user's answer stands on screen once, as the answer the press drew.

    The press paints that answer before the log has answered, so the words have moved and
    the box they came from is empty in that same turn; a user who saw both would read
    their own answer as still unsent. The generation is open rather than settled, and
    the refusal shows the difference. It takes the answer away and gives the words back,
    out of a record that never left the store.
    """
    browser, held = held_events
    page = open_page(browser, serve(QUESTION_PAGE))
    form = page.locator("#jobs .lf-options-write")
    field = text_field(form, name="Something else", exact=True)
    words = "Insulate the camera battery"
    write(field, words)
    form.get_by_role("button", name="Add", exact=True).click(no_wait_after=True)
    holding(page, held, 1, "the answer in words")

    own = page.locator("#jobs lf-option[data-lf-gen]")
    expect(own).to_have_count(1)
    expect(own).to_contain_text(words)
    expect(field).to_have_js_property("value", "")
    assert stored_draft_text(page, "widget:choose:jobs") == words

    attempt = held[0].request.post_data_json["attempt"]
    with page.expect_response(lambda response: "/api/event" in response.url):
        held.pop(0).fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": attempt,
                "error": "refused before append",
                "final": True,
            },
        )
    expect(own).to_have_count(0)
    expect(field).to_have_js_property("value", words)
    assert stored_draft_text(page, "widget:choose:jobs") == words
    assert not [
        event
        for event in events_model.read_events(serve.page_dir)
        if event.get("kind") == "action" and event.get("widget") == "jobs"
    ]
    consume_browser_errors(page, http_error_console(400))


def test_a_pick_made_while_words_are_in_flight_stands_beside_them(held_events, serve):
    """A pick made while the user's words are on their way to the log keeps them, and the
    field stays empty once both land."""
    browser, held = held_events
    page = open_page(browser, serve(QUESTION_PAGE))
    form = page.locator("#jobs .lf-options-write")
    field = text_field(form, name="Something else", exact=True)
    words = "Insulate the camera battery"
    write(field, words)
    form.get_by_role("button", name="Add", exact=True).click(no_wait_after=True)
    holding(page, held, 1, "the answer in words")

    # The queue holds this second action behind the first, so the pick's own paint, not
    # another held route, is what says the gesture was taken while the send was open.
    page.locator("#job-heater").click()
    expect(page.locator("#job-heater")).to_have_attribute("selected", "")
    expect(field).to_have_js_property("value", "")

    while held:
        held.pop(0).continue_()
    page.unroute("**/api/event")
    round_trip(page)
    expect(field).to_have_js_property("value", "")
    assert stored_draft_text(page, "widget:choose:jobs") is None
    expect(page.locator("#jobs lf-option[data-lf-gen]")).to_have_count(1)
    assert answers(serve, "jobs")[-1] == {"value": ["job-heater"], "words": [words]}


@pytest.mark.parametrize("across", [False, True], ids=["stacked", "across"])
@pytest.mark.parametrize("group", ["jobs", "bracket"])
def test_an_answer_in_words_keeps_the_row_its_field_held(browser, serve, group, across):
    """What the user writes lands in the row its field held, and stays there.

    Submitting resizes nothing, in the titled cards as in the compact rows: the field
    already wears the inset of the answer it becomes. In a group laid `across` the field
    spans the row under the author's options, and so does the answer, while the author's
    options keep the row they had. A later version moves neither."""
    source = QUESTION_PAGE
    if across:
        source = source.replace(
            f'<lf-options id="{group}"', f'<lf-options id="{group}" across'
        )
    page = open_page(browser, live_url(serve(source)))
    form = page.locator(f"#{group} .lf-options-write")
    field = text_field(form, name="Something else", exact=True)
    write(field, "Ask the neighbours first")
    # The editor reveals its caret in its next measure, which may scroll the page.
    rendered(page)
    # The row inside the hairline any cell but the last draws under itself.
    inner = """el => { const r = el.getBoundingClientRect();
                       const s = getComputedStyle(el);
                       return [r.x, r.y, r.width,
                               r.height - parseFloat(s.borderBottomWidth)]; }"""
    authored_rects = f"""() => [...document.querySelectorAll(
                 '#{group} lf-option:not([data-lf-gen])')].map(o => {{
                 const r = o.getBoundingClientRect(); return [r.x, r.y, r.width]; }})"""
    row = form.evaluate(inner)
    authored_boxes = page.evaluate(authored_rects)
    if across:
        assert len({round(y) for _, y, _ in authored_boxes}) == 1, authored_boxes
    page.keyboard.press("Enter")
    own = page.locator(f"#{group} lf-option[data-lf-gen]")
    expect(own).to_have_attribute("selected", "")
    round_trip(page)
    assert own.evaluate(inner) == pytest.approx(row, abs=0.5)
    for before, after in zip(
        authored_boxes, page.evaluate(authored_rects), strict=True
    ):
        assert after == pytest.approx(before, abs=0.5), (authored_boxes, after)
    (serve.page_dir / "index.html").write_text(
        source.replace("Plastic, and one came", "Plastic, and the second came")
    )
    assert stamp(serve.page_dir, "Revised the mounts").exit_code == 0
    told(page)
    expect(page.locator("#mounts-p")).to_contain_text("the second came")
    assert own.evaluate(inner) == pytest.approx(row, abs=0.5)
    expect(own).to_have_attribute("selected", "")


def test_a_keyboard_press_on_send_leaves_the_user_in_the_field(browser, serve):
    """A box that stays to take more, as the field does, keeps the user in it when
    they press its send control from the keyboard, as Enter does, rather than on the
    control, where the next letters would fall on nothing."""
    page = open_page(browser, live_url(serve(QUESTION_PAGE)))
    form = page.locator("#jobs .lf-options-write")
    field = text_field(form, name="Something else", exact=True)
    write(field, "Ask the neighbours first")
    send = form.locator(".lf-compose-submit")
    send.focus()
    with sending(page, "the keyboard-pressed send"):
        page.keyboard.press("Space")
    expect(page.locator("#jobs lf-option[data-lf-gen]")).to_have_count(1)
    expect(field).to_be_focused()


def test_a_press_on_send_that_takes_no_focus_puts_the_user_back_in_the_field(
    firefox_browser, serve
):
    """A press on Send that takes no focus, as a click does in Firefox and Safari, adds
    the words and puts the user back in the field from wherever they stood, so the
    next answer they type goes into it rather than onto the page."""
    page = open_page(firefox_browser, live_url(serve(QUESTION_PAGE)))
    form = page.locator("#jobs .lf-options-write")
    field = text_field(form, name="Something else", exact=True)
    write(field, "Ask the neighbours first")
    page.keyboard.press("Escape")
    expect(field).not_to_be_focused()
    send = form.locator(".lf-compose-submit")
    send.hover()
    expect(form.locator(".lf-compose-field")).to_have_attribute(
        "data-lf-send-armed", ""
    )
    with sending(page, "the pressed send"):
        send.click()
    expect(page.locator("#jobs lf-option[data-lf-gen]")).to_have_count(1)
    expect(field).to_be_focused()
    page.keyboard.type("Then the council")
    expect(field).to_have_js_property("value", "Then the council")


def test_the_field_says_why_it_will_not_take_a_pasted_image(browser, serve):
    """A box that will not take a picture says so, rather than swallowing the paste.

    An answer is words, so this field declines images as the anchored comment box declines
    them while a suggestion stands. What it may not do is decline them in
    silence: the shelf never appears, the words never change, and nothing is uploaded,
    so a user who pasted a screenshot sees exactly what a user whose paste worked
    would see. The empty send in the same box already answers its own nothing out loud;
    this is the other way a box can go quiet on a gesture."""
    page = open_page(browser, serve(QUESTION_PAGE))
    uploads = []
    page.on(
        "request",
        lambda request: (
            uploads.append(request.url) if request.url.endswith("/api/media") else None
        ),
    )
    form = page.locator("#jobs .lf-options-write")
    field = text_field(form, name="Something else", exact=True)
    pixels = (example_media() / "051bee487bfb5d13.png").read_bytes()
    field.evaluate(PASTE_PNG, {"encoded": base64.b64encode(pixels).decode()})

    # The error is about the field, so it stands over that field until the user's
    # first key or press there, and then waits in the Leaf menu.
    cover = form.locator(".lf-compose-error")
    expect(cover).to_have_text("Images can’t go in an answer")
    expect(page.locator(".lf-fp-leaf .lf-fp-error-dot")).to_be_hidden()
    # A second paste while the refusal stands is answered too, rather than only lifting
    # the cover.
    field.evaluate(PASTE_PNG, {"encoded": base64.b64encode(pixels).decode()})
    expect(cover).to_be_visible()
    expect(cover).to_have_text("Images can’t go in an answer")
    cover.click()
    expect(cover).to_be_hidden()
    expect(field).to_be_focused()
    expect_error_waits_in_menu(page, "Images can’t go in an answer")
    expect(form.locator(".lf-compose-media")).to_be_hidden()
    expect(form.locator(".lf-compose-media img")).to_have_count(0)
    assert field.evaluate("box => box.value") == ""
    assert uploads == [], "a refused paste still uploaded its bytes"
    assert not [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "action"
    ]


@pytest.mark.parametrize("reading", [True, False], ids=["reading", "no theme"])
def test_a_refusal_reads_over_the_field_whatever_the_page_makes_of_paragraphs(
    browser, serve, reading
):
    """The words of a refused paste are readable over the field in a page that spaces its
    own paragraphs, as most do, and in one with no theme, whose lines are shorter than
    the refusal's."""
    spaced = "<style>main p { margin: 0 0 12px }</style></head>"
    page = open_page(
        browser,
        serve(QUESTION_PAGE.replace("</head>", spaced), reading=reading),
    )
    form = page.locator("#jobs .lf-options-write")
    pixels = (example_media() / "051bee487bfb5d13.png").read_bytes()
    text_field(form, name="Something else", exact=True).evaluate(
        PASTE_PNG, {"encoded": base64.b64encode(pixels).decode()}
    )
    said = form.get_by_text("Images can’t go in an answer")
    expect(said).to_be_visible()


def test_an_arrival_cannot_hide_a_question_draft(browser, serve):
    """An exact-section thread cannot take an unsent answer's field.

    The draft remains part of the decision and still answers it. The thread stays
    separate: sending the words records an action, not a second comment.
    """
    page = open_page(browser, serve(QUESTION_PAGE))
    d = serve.page_dir
    first = page.locator("#jobs .lf-options-write leaf-text")
    draft = "Keep this answer even if another thread arrives first."
    write(first, draft)

    external = append_carried_log_record(
        d,
        {
            "kind": "comment",
            "author": "agent",
            "agent": "Indexer",
            "revision": 1,
            "anchor": {"element": "jobs"},
            "text": "A separate note on this question.",
        },
    )
    told(page)
    expect(page.locator("#jobs .lf-page-thread")).to_have_count(0)
    expect(first).to_be_visible()
    expect(first).to_have_js_property("value", draft)

    page.locator("#jobs .lf-options-write").get_by_role(
        "button", name="Add", exact=True
    ).click()
    round_trip(page)
    own = page.locator("#jobs lf-option[data-lf-gen]")
    expect(own).to_contain_text(draft)
    expect(own).to_have_attribute("selected", "")
    roots = [e for e in events_model.read_events(d) if e["kind"] == "comment"]
    assert [(e["anchor"], e["text"]) for e in roots] == [
        ({"element": "jobs"}, "A separate note on this question."),
    ]
    assert answers(serve, "jobs") == [{"value": [], "words": [draft]}]
    open_threads(page)
    expect(
        page.locator(f'.lf-fp-thread[data-lf-key="{external["id"]}"]')
    ).to_have_count(1)


def test_a_closed_group_answers_only_from_its_options(browser, serve):
    """`closed` leaves out the field for an unlisted answer, so a page that draws its
    own choice ends at its own options, holding no room for the field; the listed
    options still answer."""
    page = open_page(
        browser, serve(QUESTION_PAGE.replace('id="jobs"', 'id="jobs" closed'))
    )

    expect(page.locator("#jobs lf-option").first).to_be_visible()
    expect(page.locator("#jobs .lf-options-write")).to_have_count(0)
    expect(page.locator("#jobs lf-options-done")).to_be_visible()
    below_last_cell = page.locator("#jobs").evaluate(
        """group => group.getBoundingClientRect().bottom - Math.max(
          ...[...group.querySelectorAll('lf-option, [part~=cell]')]
            .map((cell) => cell.getBoundingClientRect().bottom))"""
    )
    assert below_last_cell <= 2, below_last_cell
    # Nor does it keep the field's number: Done takes the one after the last option.
    page.keyboard.press("q")
    expect_key_faces(page.locator("#jobs lf-options-done .lf-key-badge"), "4")


def test_firefox_s_copy_of_a_group_builds_no_field(firefox_browser, serve):
    """Firefox, asked for the contents of a selection a drag carried through the
    field's shadow root, copies the Document itself and upgrades and connects the
    widgets it copies there before it throws. A highlighter extension asks that of every
    selection the user makes. The copy stays markup: a copied group that set up would
    build its field there, whose style sheet that document refuses, and the page
    would report the refusal to the agent.

    Firefox copies the Document only where the field's editor, an editable node, has
    built; past the textarea an unvisited field holds, it clones the range alone. So
    the user visits the field before the drag. Since the field stands in the group's own
    shadow root, one tree further in, Firefox clones the range alone along this drag
    too; either way the copy builds nothing and the page reports nothing."""
    page = open_page(firefox_browser, serve(QUESTION_PAGE))
    field = page.locator("#bracket .lf-options-write leaf-text")
    field.focus()
    rendered(page)
    focus.release_focus(page)
    # The extension's reading of the selection, which it makes as the drag ends.
    page.evaluate("""() => {
      window.copies = [];
      document.addEventListener("mouseup", () => {
        try {
          getSelection().getRangeAt(0).cloneContents();
          copies.push("cloned");
        } catch (error) {
          copies.push(error.name);
        }
      });
    }""")
    page.locator("#bracket-decision").scroll_into_view_if_needed()
    # From inside an option's words to over the field, where Firefox has moved the
    # selection into the field's shadow root by the time the drag ends.
    start = page.locator("#br-steel").evaluate("""option => {
      const walk = document.createTreeWalker(option, NodeFilter.SHOW_TEXT);
      let text = walk.nextNode();
      while (!text.data.includes("drop-in")) text = walk.nextNode();
      const range = document.createRange();
      range.setStart(text, text.data.indexOf("drop-in"));
      range.setEnd(text, text.data.indexOf("drop-in") + 1);
      const box = range.getBoundingClientRect();
      return [box.x, box.y + box.height / 2];
    }""")
    box = field.bounding_box()
    select(page, start, (box["x"] + 230, box["y"] + box["height"] / 2), steps=15)
    # A throw says Firefox copied the Document; the widgets it copies there stay markup.
    page.wait_for_function("copies.length")
    assert page.evaluate("copies") in (["HierarchyRequestError"], ["cloned"])
    rendered(page)


def test_on_a_phone_options_draw_no_keys_and_words_answer(browser, serve):
    """A phone has no keys to press, so a group the user is in draws no digits, while
    its controls keep their shortcuts for a keyboard someone attaches. Return on a
    phone's keyboard breaks a line, as in a comment, and the press at the field's end
    answers with the words."""
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(browser, live_url(serve(QUESTION_PAGE)), context=context)
    faces = page.locator(".lf-key-badge[data-lf-key-face]")
    # A tap on a mark takes the user into the group, where a keyboard would show its
    # digits. The mark names its keys, its digit among them, so a keyboard someone
    # attaches hears them; the same reading draws no face. The name is read first, so
    # the count is read once the reading has reached the group.
    mark = page.locator("#br-cedar .lf-pick")
    mark.tap()
    expect(mark).to_be_focused()
    expect(mark).to_have_attribute("aria-keyshortcuts", re.compile(r"(^| )2( |$)"))
    expect(faces).to_have_count(0)

    cell = page.locator("#bracket .lf-options-write")
    field = text_field(cell, name="Something else", exact=True)
    field.tap()
    page.keyboard.type("Ask the neighbours")
    page.keyboard.press("Enter")
    page.keyboard.type("before the frost")
    expect(field).to_have_js_property("value", "Ask the neighbours\nbefore the frost")
    cell.get_by_role("button", name="Answer", exact=True).tap()
    round_trip(page)
    own = page.locator("#bracket lf-option[data-lf-gen]")
    expect(own).to_contain_text("before the frost")
    expect(field).to_have_js_property("value", "")
    expect(page.locator("#br-cedar")).not_to_have_attribute("selected", "")
