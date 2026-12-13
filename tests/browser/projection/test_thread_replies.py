"""Text and widgets inside thread messages: Markdown and suggestion text, thread
widgets' initial state and replay, undo, refusals and the Done press."""

import pytest
from interact_support import append_carried_log_record, append_command
from playwright.sync_api import expect
from render_cases_interaction import (
    MARKDOWN_REPLY,
    THREAD_OBLIGATIONS,
    live_url,
    panel_comment,
)
from render_cases_navigation import actions
from render_harness import (
    RELEASE_FOCUS,
    REPLY_HOST_PAGE,
    SAMPLE_MARKUP,
    SAMPLE_TEXT,
    consume_browser_errors,
    draft_control,
    expect_obligations_answered,
    expect_on_me,
    holding,
    http_error_console,
    open_page,
    post_event,
    press_draft_control,
    refuse,
    rendered,
    round_trip,
    stamp_page,
    told,
    undo,
    wait_for_revision,
    write,
)

from browser.threads import open_panel_thread
from leaf.log import event_log as events_model
from leaf.source.render_checks import one_frame
from leaf_dev.browser import PANEL_THREAD

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_reply_renders_its_markdown_and_a_suggestion_shows_its_characters(
    browser, serve, subtests
):
    """An agent's message is Markdown with HTML, rendered here by the page's own
    vendored layer — the wire carries the log's words and nothing else. A block of
    tags draws as the elements it names, and a tag in a code span stays the characters
    it was written in. What the panel adds is the page's own dress: the theme's element
    rules are at document level and reach in, a fenced block colors from the tokenizer
    a version's <pre><code> uses, and a bare URL arrives as the link the user will want
    to follow.

    A suggestion's words are bound for the page verbatim, so the panel shows them
    as typed. Rendering them would promise the user an italic where the next
    version carries the asterisks they wrote."""
    url = serve(REPLY_HOST_PAGE)
    d = serve.page_dir
    append_carried_log_record(
        d,
        {
            "kind": "comment",
            "id": "c-decision",
            "author": "user",
            "revision": 1,
            "text": "which one wins?",
        },
    )
    append_carried_log_record(
        d,
        {
            "kind": "reply",
            "author": "agent",
            "parent": "c-decision",
            "revision": 1,
            "text": MARKDOWN_REPLY,
        },
    )
    append_carried_log_record(
        d,
        {
            "kind": "comment",
            "id": "s1",
            "author": "user",
            "revision": 1,
            "suggestion": True,
            "text": "Retry up to *five* times.",
        },
    )
    page = open_page(browser, url)
    with subtests.test("reply"):
        view = open_panel_thread(page, "c-decision")
        body = view.locator(".lf-msg[data-lf-author=agent] .lf-msg-body")
        expect(body.locator("li")).to_have_count(2)
        expect(body.locator("strong")).to_have_text("behind")
        expect(body.locator("blockquote")).to_have_text("which one wins?")
        expect(body.locator("pre code")).to_have_attribute("data-lf-syntax", "python")
        assert body.locator("pre code").evaluate(
            """code => [...(CSS.highlights.get('lf-syntax-syn-keyword') ?? [])].some(
              r => code.contains(r.startContainer)
                && r.startContainer.data.slice(r.startOffset, r.endOffset) === 'def')"""
        )
        # An agent's block of tags draws as its elements.
        expect(body.locator("lf-callout > div")).to_have_text("a tile")
        # A Markdown link that leaves the page opens a new tab, leaving the thread open.
        link = body.locator('a[href="https://example.com/notes"]')
        expect(link).to_have_attribute("target", "_blank")
        expect(link).to_have_attribute("data-lf-external", "")
        expect(
            body.locator(
                'a[href^="javascript:"], a[href^="data:"], '
                'a[href^="file:"], a[href^="editor:"]'
            )
        ).to_have_count(0)
        expect(body).to_contain_text(
            "Unsafe destinations stay words: script, inline data, local file, "
            "and custom handler."
        )
        # The paragraph's asterisks are gone from the words, not merely hidden, and the
        # code span's tag characters are still among them: what the user can select is
        # what the message says.
        text = body.inner_text()
        assert "**" not in text and "Vec<T>" in text
    with subtests.test("suggestion"):
        body = open_panel_thread(page, "s1").locator(".lf-msg-body.lf-suggest-body")
        expect(body).to_have_text("Retry up to *five* times.")
        expect(body.locator("em")).to_have_count(0)
    with subtests.test("edited"):
        # An edit keeps the link's node and redraws the words beside it, so the mark that
        # says the link leaves the page stays with it.
        asked = panel_comment(d, "Read [the log](https://example.com/log) first.")
        told(page)
        view = open_panel_thread(page, asked)
        body = view.locator(".lf-msg-body")
        link = body.locator("a")
        expect(link).to_have_attribute("data-lf-external", "")
        post_event(
            page,
            url.rsplit("/versions/", 1)[0] + "/api/event",
            data={
                "kind": "edit",
                "message": asked,
                "base": asked,
                "text": "Read [the log](https://example.com/log) last.",
            },
        )
        told(page)
        page.locator(".lf-fp-head .lf-thread-news").click()
        expect(body).to_have_text("Read the log last.")
        rendered(page)
        expect(link).to_have_attribute("data-lf-external", "")


@pytest.mark.parametrize("asynchronous", [False, True], ids=["draft", "async-body"])
def test_thread_body_initial_state_comes_from_source_before_upgrade(
    browser, serve, asynchronous
):
    """Thread widgets undo to source even when presentation rewrites its body."""
    tag = "lf-delayed-body" if asynchronous else "lf-draft"
    layer = {}
    if asynchronous:
        layer = {
            "layer_registry": {
                tag: {
                    "description": "A body normalized by an asynchronous renderer.",
                    "attributes": {
                        "properties": {},
                        "required": ["id"],
                    },
                    "content": "data",
                    "verbatim": True,
                    "verbs": {
                        "edit": {
                            "unit": "widget",
                            "record": {"kind": "body"},
                        }
                    },
                    "example": '<lf-delayed-body id="example"><pre>Text</pre></lf-delayed-body>',
                },
            },
            "layer_widgets": {
                f"{tag}.js": """
import { Component, Effect, Html, Mount, Schema, Stream } from '/vendor/effect-ui.js';
import { defineWidget, drawSource, widgetProps, drawRoot } from '/runtime/effect-widget.js';
import { keepsText } from '/runtime/lib/keeps.js';
import { PendingTaskEvent } from '/runtime/lib/pending-task.js';

const DelayedSync = Mount.make(
  'test/DelayedBodySync',
  { args: { value: Schema.Any } },
  (node, _initial, changes) =>
    Effect.sync(() => {
      const host = node.closest('lf-delayed-body');
      if (!host) return;
      host.dispatchEvent(new PendingTaskEvent(
        new Promise((resolve) => requestAnimationFrame(() => {
          const pre = node.querySelector('pre');
          if (pre) pre.textContent = 'Presentation-only rewrite.';
          resolve();
        })),
      ));
    }).pipe(
      Effect.andThen(
        Stream.runForEach(Stream.drop(changes, 1), ({ value }) =>
          Effect.sync(() => {
            keepsText(node.querySelector('pre'), value);
          }),
        ),
      ),
      Effect.as(Component.noop),
    ),
);

const DelayedBody = Html.component({
  name: 'DelayedBody',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) => root.children(h.div
      .style({ display: 'contents' })
      .onMount(DelayedSync({ value: h.props.state?.edit?.value ?? '' }))
      .children(drawSource(h, h.props.children ?? [])))),
});

export default defineWidget('lf-delayed-body', DelayedBody);
"""
            },
        }
    url = serve(REPLY_HOST_PAGE, **layer)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "id": "body-question",
            "author": "user",
            "revision": 1,
            "text": "Please draft it.",
        },
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "revision": 1,
            "parent": "body-question",
            "text": f'Edit these words.\n\n<{tag} id="reply-body">\n<pre>\n    First line.\n    Second line.\n</pre></{tag}>',
        },
    )
    page = open_page(browser, live_url(url))
    open_panel_thread(page, "body-question")
    widget = page.locator("#reply-body")
    original = widget.element_handle()
    body = widget.locator("pre" if asynchronous else ".lf-draft-body")
    expect(body).to_have_text(
        "Presentation-only rewrite." if asynchronous else "First line. Second line."
    )
    response = post_event(
        page,
        live_url(url).split("?")[0] + "api/event",
        data={
            "kind": "action",
            "widget": "reply-body",
            "action": "edit",
            "detail": {"value": "User's exact words.\n"},
            "revision": 1,
            # A draft asks, so its act says whether it answers; the asynchronous body
            # asks nothing, and admission refuses the word there.
            **({} if asynchronous else {"answered": True}),
        },
    )
    assert response.ok, response.text()
    told(page)
    assert body.text_content() == "User's exact words.\n"
    # The thread opened with the caret in its reply, which keeps ⌘Z for its words.
    page.evaluate(RELEASE_FOCUS)
    undo(page)
    expect(body).to_have_text("First line. Second line.")
    if asynchronous:
        assert body.text_content() == "    First line.\n    Second line.\n"
    else:
        expect(body).to_have_attribute(
            "data-lf-source-words", "    First line.\n    Second line.\n"
        )
    assert original.evaluate("node => node === document.getElementById('reply-body')")


def test_a_response_crossing_a_reply_s_widget_module_keeps_the_widget(browser, serve):
    """A newer response that arrives while a reply's widget module loads keeps the
    reply's widget: the reading holds it at once, and it draws its body, ready to edit,
    once its module arrives."""
    host = REPLY_HOST_PAGE.replace(
        "</main>",
        """
<lf-group id="delivery" label="Which delivery?"><h2 id="delivery-h">Which delivery?</h2>
  <lf-options id="delivery-choice">
    <lf-option id="delivery-now">Now</lf-option>
    <lf-option id="delivery-later">Later</lf-option>
  </lf-options>
</lf-group></main>""",
    )
    url = serve(host)
    page = open_page(browser, live_url(url))
    held = []
    page.route("**/widgets/lf-draft.js", lambda route: held.append(route))
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "id": "draft-question",
            "author": "user",
            "revision": 1,
            "text": "Please draft this.",
        },
    )
    with page.expect_request("**/widgets/lf-draft.js"):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "parent": "draft-question",
                "author": "agent",
                "revision": 1,
                "text": "Edit this draft.\n\n"
                '<div id="crossed-region">'
                '<lf-tally id="crossed-tally" for="crossed-region" next></lf-tally>'
                '<lf-draft id="crossed-draft"><pre>\n    First line.\n    Second line.\n'
                "</pre></lf-draft></div>",
            },
        )
    holding(page, held, 1, "the reply's draft module")
    assert len(held) == 1
    reply_reading = """async () => {
      const {readApplication} = await window.__lfCheckApi();
      const root = readApplication();
      return {
        descriptor: root.document.descriptors.has('crossed-draft'),
        authored: root.document.authored.has('crossed-draft'),
        body: root.effective.widgets.get('crossed-draft')?.state.edit?.value ?? null,
        mounted: Boolean(document.getElementById('crossed-draft')),
      };
    }"""
    # The reply's state stands in the reading while its module loads.
    held_reading = page.evaluate(reply_reading)
    assert held_reading["descriptor"] and held_reading["authored"], held_reading
    with page.expect_response("**/api/event") as newer:
        page.locator("#delivery-now").click()
    assert newer.value.ok
    newer.value.finished()
    one_frame(page)
    held[0].continue_()
    page.unroute("**/widgets/lf-draft.js")
    told(page)
    # The reply's widget mounts where its thread is drawn, which is the panel's view
    # once the user opens it there.
    reading = page.evaluate(reply_reading)
    assert {key: reading[key] for key in ("descriptor", "authored", "body")} == {
        "descriptor": True,
        "authored": True,
        "body": "    First line.\n    Second line.\n",
    }
    open_panel_thread(page, "draft-question")
    expect(page.locator("#crossed-draft")).to_have_count(1)
    expect(page.locator("#crossed-tally:not([inert])")).to_have_count(1)
    expect(page.locator("#crossed-tally .lf-tally-next")).to_have_count(0)
    widget = page.locator("#crossed-draft")
    original = widget.element_handle()
    body = widget.locator(".lf-draft-body")
    expect(body).to_have_text("First line. Second line.")
    expect(body).to_have_attribute(
        "data-lf-source-words", "    First line.\n    Second line.\n"
    )
    draft_control(page, "edit", "crossed-draft").click()
    write(widget.locator("leaf-text"), "A user's exact words.\n")
    press_draft_control(page, "save", "crossed-draft")
    round_trip(page)
    assert body.text_content() == "A user's exact words.\n"
    # The thread opened with the caret in its reply, which keeps ⌘Z for its words.
    page.evaluate(RELEASE_FOCUS)
    undo(page)
    expect(body).to_have_text("First line. Second line.")
    expect(body).to_have_attribute(
        "data-lf-source-words", "    First line.\n    Second line.\n"
    )
    assert original.evaluate(
        "node => node === document.getElementById('crossed-draft')"
    )
    expect(page.locator("#delivery-now")).to_have_attribute("selected", "")


def test_a_question_in_a_reply_counts_in_the_reply_s_own_tally(browser, serve):
    """A region an agent's reply holds holds the question beside it in the reply, so
    a tally there counts it as left to answer and offers its Next On Me."""
    url = serve(REPLY_HOST_PAGE)
    page = open_page(browser, live_url(url))
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "id": "jobs-question",
            "author": "user",
            "revision": 1,
            "text": "Where should the jobs run?",
        },
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "parent": "jobs-question",
            "author": "agent",
            "revision": 1,
            "text": "Choose one.\n\n"
            '<div id="jobs-local">'
            '<lf-tally id="jobs-tally" for="jobs-local" next></lf-tally>'
            '<lf-options id="jobs-where"><lf-option id="jobs-here">Here</lf-option>'
            '<lf-option id="jobs-there">There</lf-option></lf-options></div>',
        },
    )
    told(page)
    open_panel_thread(page, "jobs-question")
    expect(page.locator("#jobs-where")).to_be_visible()
    expect(page.locator("#jobs-tally .lf-tally-next")).to_have_count(1)
    expect(page.locator("#jobs-tally")).not_to_have_text("Nothing to answer")


def test_a_reply_widget_replays_and_withdraws_its_action(browser, serve):
    """A widget inside a reply exists only once the panel has rendered the log,
    which is later than everything on the page — so the replay runs at the end of
    a poll, after that render, and an action naming a widget it doesn't find is
    one no version will ever hold (an honored suggestion, whose id the honoring
    version dropped) rather than one to look for again on the next poll. Its authored
    record is captured from the reply's source before the reply is admitted, so
    withdrawing the action restores that baseline without authored version markup for
    the chrome widget."""
    url = serve(REPLY_HOST_PAGE)
    d = serve.page_dir
    append_carried_log_record(
        d,
        {
            "kind": "comment",
            "id": "c-decision",
            "author": "user",
            "revision": 1,
            "text": "Which of these?",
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
    decision = append_command(
        d,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "rp-live",
            "action": "choose",
            "detail": {"value": ["rp-shim"]},
            "answered": True,
        },
    )
    page = open_page(browser, live_url(url))
    open_panel_thread(page, "c-decision")
    expect(page.locator("#rp-shim")).to_have_attribute("selected", "")
    assert page.locator("#rp-live lf-option[selected]").count() == 1

    # Chrome belongs to the thread rather than the page version. Its action therefore
    # still stands, and is still the user's newest undoable gesture, after the page
    # advances around the thread.
    stamp_page(d, REPLY_HOST_PAGE, "v2")
    wait_for_revision(page, 2)
    open_panel_thread(page, "c-decision")
    expect(page.locator("#rp-shim")).to_have_attribute("selected", "")

    # The thread opened with the caret in its reply, which keeps ⌘Z for its words.
    page.evaluate(RELEASE_FOCUS)
    undo(page)
    assert [
        event["undoes"]
        for event in events_model.read_events(d)
        if event["kind"] == "undo"
    ] == [decision["id"]]
    expect(page.locator("#rp-live lf-option[selected]")).to_have_count(0)


def _gesture_request(request):
    return "/api/event" in request.url and bool(request.post_data_json.get("attempt"))


def _hold_gesture(route, held):
    if _gesture_request(route.request):
        held.append(route)
    else:
        route.continue_()


def test_a_thread_answer_is_not_repainted_after_its_undo_arrives_with_it(
    browser, serve
):
    """The Done press paints only from replay. If one read first reveals both the
    answer and its undo, the send continuation must not overwrite that authoritative
    authored state after replay has accounted for the action."""
    url = serve(REPLY_HOST_PAGE)
    append_carried_log_record(serve.page_dir, THREAD_OBLIGATIONS[1])
    page = open_page(browser, url)
    page.keyboard.press("m")
    held = []
    page.route("**/api/event", lambda route: _hold_gesture(route, held))
    done = page.locator("#tq-set .lf-done")
    with page.expect_request(_gesture_request):
        done.click()
    holding(page, held, 1, "the thread answer")
    accepted_answer = held[0].fetch()
    attempt = held[0].request.post_data_json["attempt"]
    accepted = next(
        event
        for event in accepted_answer.json()["state"]["events"]
        if event.get("attempt") == attempt
    )
    append_carried_log_record(
        serve.page_dir,
        {"kind": "undo", "author": "user", "undoes": accepted["id"]},
    )

    told(page)
    page.route("**/api/state*", refuse)
    expect(done).not_to_have_attribute("aria-busy", "true")
    expect(done).to_have_attribute("aria-pressed", "false")
    assert [
        (event["widget"], event["action"]) for event in actions(serve.page_dir)
    ] == [("tq-set", "answer")]
    held[0].fulfill(response=accepted_answer)
    page.unroute("**/api/event")


def test_a_refused_thread_choice_replays_recorded_and_recordless_history(
    browser, serve
):
    """Thread widgets arrive after page startup, but their comment markup is still
    their authored baseline: a definitive refusal with no history removes the
    optimistic choice from that baseline instead of leaving a decision the log never
    took. A recordless accepted action then belongs to the widget's history too.
    Reconstructing after a later refusal must replay both the recorded selection and
    the separate `answer` verb, retaining both visible facts."""
    url = serve(REPLY_HOST_PAGE)
    append_carried_log_record(serve.page_dir, THREAD_OBLIGATIONS[1])
    page = open_page(browser, url)
    page.keyboard.press("m")
    expect(page.locator(PANEL_THREAD)).to_be_visible()

    held = []
    page.route("**/api/event", lambda route: _hold_gesture(route, held))
    with page.expect_request(_gesture_request):
        page.locator("#tq-logs").click()
    expect(page.locator("#tq-logs")).to_have_attribute("selected", "")
    attempt = held[0].request.post_data_json["attempt"]
    with page.expect_response(lambda response: "/api/event" in response.url):
        held[0].fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": attempt,
                "error": "refused before append",
                "final": True,
            },
        )
    expect(page.locator("#tq-logs")).not_to_have_attribute("selected", "")
    assert actions(serve.page_dir) == []
    consume_browser_errors(page, http_error_console(400))
    page.unroute("**/api/event")

    page.locator("#tq-logs").click()
    round_trip(page)
    page.locator("#tq-set .lf-done").click()
    round_trip(page)
    expect(page.locator("#tq-logs")).to_have_attribute("selected", "")
    expect(page.locator("#tq-set .lf-done")).to_have_attribute("aria-pressed", "true")

    held = []
    page.route("**/api/event", lambda route: _hold_gesture(route, held))
    with page.expect_request(_gesture_request):
        page.locator("#tq-metrics").click()
    expect(page.locator("#tq-metrics")).to_have_attribute("selected", "")
    attempt = held[0].request.post_data_json["attempt"]
    with page.expect_response(lambda response: "/api/event" in response.url):
        held[0].fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": attempt,
                "error": "refused before append",
                "final": True,
            },
        )

    expect(page.locator("#tq-logs")).to_have_attribute("selected", "")
    expect(page.locator("#tq-metrics")).not_to_have_attribute("selected", "")
    expect(page.locator("#tq-set .lf-done")).to_have_attribute("aria-pressed", "true")
    assert [
        (event["action"], event["detail"]) for event in actions(serve.page_dir)
    ] == [
        ("choose", {"value": ["tq-logs"]}),
        ("answer", {}),
    ]
    consume_browser_errors(page, http_error_console(400))


def test_refusal_restores_queued_recordless_thread_actions_in_order(browser, serve):
    """A queued recordless action paints immediately and each refusal removes only
    the local outcome belonging to that attempt."""
    url = serve(REPLY_HOST_PAGE)
    append_carried_log_record(serve.page_dir, THREAD_OBLIGATIONS[1])
    page = open_page(browser, url)
    page.keyboard.press("m")
    held = []
    page.route("**/api/event", lambda route: _hold_gesture(route, held))
    with page.expect_request(_gesture_request):
        page.locator("#tq-logs").click()
    done = page.locator("#tq-set .lf-done")
    done.click()
    expect(done).not_to_have_attribute("aria-busy", "true")
    expect(done).to_be_enabled()
    expect(done).to_have_attribute("aria-pressed", "true")

    first_attempt = held[0].request.post_data_json["attempt"]
    with page.expect_request(
        lambda request: (
            _gesture_request(request)
            and request.post_data_json.get("attempt") != first_attempt
        )
    ):
        held[0].fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": first_attempt,
                "error": "refused before append",
                "final": True,
            },
        )

    expect(page.locator("#tq-logs")).not_to_have_attribute("selected", "")
    expect(done).to_have_attribute("aria-pressed", "true")
    second_attempt = held[1].request.post_data_json["attempt"]
    with page.expect_response(lambda response: "/api/event" in response.url):
        held[1].fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": second_attempt,
                "error": "refused before append",
                "final": True,
            },
        )

    expect(done).not_to_have_attribute("aria-busy", "true")
    expect(done).to_have_attribute("aria-pressed", "false")
    assert actions(serve.page_dir) == []
    consume_browser_errors(page, http_error_console(400))


def test_a_done_press_answers_optimistically_and_the_next_press_follows_its_face(
    browser, serve
):
    """Done paints its semantic result while delivery is held, without a busy or
    disabled face, so a press in flight does what Done then says: take the answer back,
    then give it again."""
    url = serve(REPLY_HOST_PAGE)
    for event in THREAD_OBLIGATIONS:
        append_carried_log_record(serve.page_dir, event)
    page = open_page(browser, url)
    page.keyboard.press("m")
    expect(page.locator(PANEL_THREAD)).to_be_visible()
    page.keyboard.press("m")
    expect(page.locator("#tq-set-decision")).to_be_focused()
    done = page.locator("#tq-set .lf-done")
    held = []
    page.route("**/api/event", lambda route: _hold_gesture(route, held))
    done.click()
    holding(page, held, 1, "the answer")

    expect(done).to_have_attribute("aria-pressed", "true")
    expect(done).not_to_have_attribute("aria-busy", "true")
    expect(done).to_be_enabled()
    done.click()
    expect(done).to_have_attribute("aria-pressed", "false")
    done.click()
    expect(done).to_have_attribute("aria-pressed", "true")

    page.unroute("**/api/event")
    for route in held:
        route.continue_()
    round_trip(page)
    expect(done).to_have_attribute("aria-pressed", "true")
    events = events_model.read_events(serve.page_dir)
    answers = [e for e in events if e["kind"] == "action" and e["widget"] == "tq-set"]
    withdrawn = {e["undoes"] for e in events if e["kind"] == "undo"}
    assert [e["action"] for e in answers if e["id"] not in withdrawn] == ["answer"]


def test_closing_a_thread_withdraws_the_obligation_in_it(browser, serve):
    """A question in a thread is the thread's, so closing the thread takes the decision
    with it. The group is still there to read in the Resolved state, and still holds no
    answer — what went is the page's claim on the user, who would otherwise carry a
    decision in force for the life of the page and have `m` step them into a closed
    hidden thread to reach it."""
    url = serve(REPLY_HOST_PAGE)
    append_carried_log_record(serve.page_dir, THREAD_OBLIGATIONS[0])
    page = open_page(browser, url)
    expect_obligations_answered(page, "0/1")

    append_carried_log_record(
        serve.page_dir, {"kind": "resolve", "author": "agent", "parent": "c-which"}
    )
    told(page)
    expect_on_me(page, 0)
    view = open_panel_thread(page, "c-which")
    expect(view.locator("#tq-one")).to_have_count(1)
    expect(page.locator("#tq-redis")).not_to_have_attribute("selected", "")
