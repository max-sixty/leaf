"""Joint browser proof for immutable page inputs and fresh revision activation."""

import json
import re
from itertools import pairwise

import pytest
from interact_support import append_carried_log_record, append_command
from playwright.sync_api import expect
from render_cases_interaction import (
    LIVE_READING,
    LIVE_V1,
    SEATED_OBLIGATION_PAGE,
    live_url,
    package_workspace,
)
from render_cases_widgets import PAGE_DECLARATION, PAGE_WIDGET
from render_harness import (
    PANEL,
    consume_browser_errors,
    expect_obligations_answered,
    expect_preview_words,
    holding,
    http_error_console,
    is_problem,
    issue,
    leaf_page,
    open_latest,
    open_page,
    open_threads,
    page_comment,
    panel_control,
    panel_menu,
    panel_settled,
    refuse,
    reported_browser_errors,
    round_trip,
    sending,
    stamp_page,
    take_browser_errors,
    told,
    wait_for_revision,
    write,
)

from browser.threads import open_panel_thread
from leaf.agents import thread as thread_model
from leaf.log import event_log as events_model
from leaf.log import interaction_log as interaction_model
from leaf.source.render_checks import one_frame, rendered, wait_until_ready
from leaf_dev.browser import PANEL_THREAD, text_field

THREAD_READER = r"""
import { Atom, Component, Effect, Html, Mount, Schema, Stream, UiAtom } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps } from '/runtime/effect-widget.js';
import { readThreads } from '/runtime/threads.js';
import { nameOf } from '/runtime/widget-api.js';
const ThreadsReading = UiAtom.share(
  Atom.make((get) => {
    const collection = readThreads(get);
    return {
      collection,
      sameReading: collection === readThreads(get),
      topic: collection.threads[0] && nameOf(get, collection.threads[0]),
      text: collection.threads.map(thread =>
        thread.turns.map(message => message.body.text).join('\n')
      ).join('\n'),
    };
  }),
  { name: 'ThreadReader.reading' },
);
const MirrorReader = Mount.make(
  'test/MirrorThreadReader',
  { args: { reading: Schema.Any } },
  (node, _initial, changes) =>
    Stream.runForEach(changes, ({ reading }) =>
      Effect.sync(() => {
        const host = node.closest('lf-thread-reader');
        if (!host) return;
        host.collection = reading.collection;
        host.sameReading = reading.sameReading;
        host.topic = reading.topic;
      }),
    ).pipe(Effect.as(Component.noop)),
);
const ThreadReader = Html.component({
  name: 'ThreadReader',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
  reads: { reading: ThreadsReading },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.pre
      .onMount(MirrorReader({ reading: h.reads.reading }))
      .children(h.reads.reading.text),
});
export default defineWidget('lf-thread-reader', ThreadReader);
"""

THREAD_READER_DECLARATION = {
    "description": "A read-only package thread view.",
    "attributes": {
        "properties": {},
        "required": ["id"],
    },
    "content": "empty",
    "example": '<lf-thread-reader id="reader-example"></lf-thread-reader>',
}

THREAD_FILTER = r"""
import { Atom, Command, Component, Effect, Html, Mount, Schema, Stream, UiAtom, UiSchema } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps } from '/runtime/effect-widget.js';
import { OpenThread, readThreads } from '/runtime/threads.js';
import { nameOf } from '/runtime/widget-api.js';
const Message = UiSchema.TaggedEnum({
  Filtered: { query: Schema.String },
  Opened: { thread: Schema.String },
});
const FilterReading = UiAtom.share(
  Atom.make((get) => {
    const collection = readThreads(get);
    return {
      collection,
      sameReading: collection === readThreads(get),
      threads: collection.threads.map(thread => ({ key: thread.key, name: nameOf(get, thread) })),
    };
  }),
  { name: 'ThreadFilter.reading' },
);
const MirrorFilter = Mount.make(
  'test/MirrorThreadFilter',
  { args: { reading: Schema.Any } },
  (node, _initial, changes) =>
    Stream.runForEach(changes, ({ reading }) =>
      Effect.sync(() => {
        const host = node.closest('lf-thread-filter');
        if (!host || !host.isConnected) return;
        host.collection = reading.collection;
        host.sameReading = reading.sameReading;
        host.updates = (host.updates ?? 0) + 1;
      }),
    ).pipe(Effect.as(Component.noop)),
);
const ThreadFilter = Html.component({
  name: 'ThreadFilter',
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ query: Schema.String }),
  message: Message,
  reads: { reading: FilterReading },
}).make({
  init: ($) => ({ query: $.props.attrs?.filter ?? '' }),
  update: {
    Filtered: ($, { query }) => $.evolve({ query }),
    Opened: ($, { thread }) => $.run(
      OpenThread.make({ thread, part: 'thread' }).pipe(Command.map(() => Component.noop)),
    ),
  },
  view: (h, model) => {
    const shown = h.reads.reading.threads.filter(thread =>
      thread.name.toLowerCase().includes(model.query.toLowerCase()));
    return h.div
      .onMount(MirrorFilter({ reading: h.reads.reading }))
      .children(
        h.input
          .attr('aria-label', `Filter ${h.props.id ?? ''}`)
          .value(model.query)
          .on('input', ({ value }) => Message.Filtered({ query: value })),
        h.ul.children(
          shown.map(thread =>
            h.li.key(thread.key).children(
              h.button.on('click', Message.Opened({ thread: thread.key })).children(thread.name),
            ),
          ),
        ),
      );
  },
});
export default defineWidget('lf-thread-filter', ThreadFilter);
"""

THREAD_FILTER_DECLARATION = {
    "description": "An instance-local filter over Leaf's shared Thread reading.",
    "attributes": {
        "properties": {
            "filter": {"type": "string"},
        },
        "required": ["id"],
    },
    "content": "empty",
    "example": '<lf-thread-filter id="example"></lf-thread-filter>',
}


def test_browser_interactions_are_recorded_beside_server_requests(browser, serve):
    """A user gesture remains visible even when it changes no semantic page state."""
    url = serve(
        leaf_page(
            "Interaction trace",
            '<h1>Interaction trace</h1><input id="trace-input" aria-label="Entry">'
            '<button id="trace-button">Continue</button>'
            '<textarea id="trace-note" aria-label="Note"></textarea>',
        )
    )
    page = open_page(browser, url)

    def contains(response, kind):
        return (
            response.url.endswith("/api/interaction")
            and response.ok
            and any(
                entry["type"] == kind
                for entry in response.request.post_data_json["entries"]
            )
        )

    with page.expect_response(lambda response: contains(response, "input")):
        page.locator("#trace-input").fill("hello")
    with page.expect_response(lambda response: contains(response, "click")):
        page.locator("#trace-button").click()
    with page.expect_response(lambda response: contains(response, "focusin")):
        page.locator("#trace-note").focus()
    page.locator("h1").click()
    with page.expect_response(lambda response: contains(response, "command")):
        page.keyboard.press("?")
    with page.expect_response(
        lambda response: contains(response, "interaction_omitted")
    ):
        page.locator("#trace-input").fill("é" * 25_000)

    rows = [
        json.loads(line)
        for line in (serve.page_dir / interaction_model.INTERACTIONS_FILE)
        .read_text()
        .splitlines()
    ]
    inputs = [row for row in rows if row.get("type") == "input"]
    clicks = [row for row in rows if row.get("type") == "click"]
    commands = [row for row in rows if row.get("type") == "command"]
    omitted = [row for row in rows if row.get("type") == "interaction_omitted"]
    assert any(
        row["value"] == "hello"
        and any("input#trace-input" in part for part in row["target"])
        for row in inputs
    )
    assert any(
        any("button#trace-button" in part for part in row["target"]) for row in clicks
    )
    # leaf.page's Worker starts the visitor's container on a text box's focus.
    focused = {
        row["control"]: row.get("textBox")
        for row in rows
        if row.get("type") == "focusin" and "control" in row
    }
    assert focused["textarea#trace-note"] is True
    assert focused["input#trace-input"] is None
    reference = next(row for row in commands if row["id"] == "command.reference.open")
    assert reference["title"]
    assert "description" in reference
    assert reference["binding"] == "?"
    assert len({row["session"] for row in inputs + clicks + commands}) == 1
    assert omitted
    assert all(
        row["originalType"] in {"beforeinput", "input"}
        and row["reason"] == "record_exceeds_limit"
        and row["bytes"] > 40_000
        and row["monotonic_ms"] >= 0
        and row["visibility"] == "visible"
        and row["observed_at"]
        for row in omitted
    )
    assert "é" * 25_000 not in json.dumps(rows, ensure_ascii=False)
    assert any(
        row.get("source") == "server"
        and row["method"] == "GET"
        and row["path"] == "/api/state"
        and row["status"] == 200
        for row in rows
    )
    assert not any(
        row.get("source") == "server"
        and row["path"] in {"/api/interaction", "/api/user-view", "/api/pages"}
        and row["status"] < 400
        for row in rows
    )
    assert not any(
        row.get("source") == "client"
        and row.get("type") == "resource"
        and row.get("path") in {"/api/news", "/api/user-view", "/api/pages"}
        for row in rows
    )


def test_reply_timing_records_send_and_words_when_the_panel_opens(browser, serve):
    """The diagnostic's one browser clock spans local Send and actual reply words.

    A reply behind the closed panel has no visible words. Opening the panel records
    them once, without message text, linked by its admitted ID and the send's attempt.
    """
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Timing feedback",
                "<h1>Timing feedback</h1>"
                '<lf-local id="timing-local" choice="idle"></lf-local>',
            ),
            page_files={
                "registry.json": json.dumps(PAGE_DECLARATION),
                "widgets/lf-local.js": PAGE_WIDGET,
            },
        ),
    )
    write(page_comment(page), "Which job comes first?")
    with sending(page, "the timing question"):
        page.locator(".lf-fp-send").click()
    # The send opens the new thread's view; put it away, so the reply arrives unseen.
    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)
    question = next(
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment" and event["author"] == "user"
    )
    answer = thread_model.post_reply(
        serve.page_dir,
        {"responds": question["id"]},
        "The roof comes first.",
    )
    told(page)

    def trace_has(response, kind):
        return (
            response.url.endswith("/api/interaction")
            and response.ok
            and any(
                entry["type"] == kind
                for entry in response.request.post_data_json["entries"]
            )
        )

    # A real diagnostic flush is the completion edge for the absence: all earlier
    # queued rows are persisted before this later user gesture's row is acknowledged.
    with page.expect_response(lambda response: trace_has(response, "click")):
        page.locator("h1").click()
    trace = interaction_model.read_interactions(serve.page_dir)
    assert not any(row.get("type") == "reply_visible" for row in trace)

    # Unrelated preparation prevents global presentation proof, while the reply's
    # own rendered words are already visible. Feedback telemetry must not wait on it.
    page.evaluate("""async () => {
      const {PendingTaskEvent} = await window.__lfLibImport('pending-task.js');
      const held = Promise.withResolvers();
      window.releaseTimingPreparation = held.resolve;
      document.querySelector('#timing-local button')
        .dispatchEvent(new PendingTaskEvent(held.promise));
    }""")
    with page.expect_response(lambda response: trace_has(response, "reply_visible")):
        view = open_panel_thread(page, question["id"])
        expect(view.locator(".lf-msg[data-lf-author=agent] .lf-msg-text")).to_have_text(
            "The roof comes first."
        )
    assert page.evaluate("""async () => (await window.__lfCheckApi())
        .readApplicationPresentation().pending.includes('widget:timing-local:render')""")
    page.evaluate("releaseTimingPreparation()")
    rendered(page)
    trace = interaction_model.read_interactions(serve.page_dir)
    submitted = next(
        row
        for row in trace
        if row.get("type") == "event_submit" and row["attempt"] == question["attempt"]
    )
    visible = [row for row in trace if row.get("type") == "reply_visible"]
    assert len(visible) == 1
    shown = visible[0]
    assert shown["reply_id"] == answer["id"]
    assert shown["presentation_kind"] == "message_words"
    assert shown["reply_kind"] == "answer"
    assert shown["session"] == submitted["session"]
    assert shown["monotonic_ms"] >= submitted["monotonic_ms"]
    assert shown["visibility"] == submitted["visibility"] == "visible"
    assert "text" not in shown and "text" not in submitted


def test_browser_trace_leaves_out_a_password_fields_characters(browser, serve):
    """The trace records typing in a password field, and none of what was typed."""
    url = serve(
        leaf_page(
            "Password trace",
            "<h1>Password trace</h1>"
            '<input id="trace-secret" type="password" aria-label="Secret">'
            '<input id="trace-entry" aria-label="Entry">',
        )
    )
    page = open_page(browser, url)
    page.locator("#trace-secret").press_sequentially("hunter2")

    def holds_entry(response):
        return (
            response.url.endswith("/api/interaction")
            and response.ok
            and any(
                entry.get("value") == "visible"
                for entry in response.request.post_data_json["entries"]
            )
        )

    # A show-password toggle makes the field a text field; it stays a secret.
    page.evaluate("document.querySelector('#trace-secret').type = 'text'")
    page.locator("#trace-secret").press_sequentially("x")
    # Once it is a text field, Chromium fires selectionchange at the field itself.
    page.locator("#trace-secret").select_text()
    with page.expect_response(holds_entry):
        page.locator("#trace-entry").press_sequentially("visible")

    rows = [
        json.loads(line)
        for line in (serve.page_dir / interaction_model.INTERACTIONS_FILE)
        .read_text()
        .splitlines()
    ]
    typed = [
        row
        for row in rows
        if row.get("type") in ("keydown", "beforeinput", "input", "selectionchange")
        and any("input#trace-secret" in part for part in row["target"])
    ]
    assert {row["type"] for row in typed} == {
        "keydown",
        "beforeinput",
        "input",
        "selectionchange",
    }
    for row in typed:
        assert not {"key", "code", "data", "value", "selection"} & row.keys(), row


def test_browser_trace_records_where_touch_events_are_not_exposed(browser, serve):
    """Firefox on a desktop without a touch screen, and Safari on a Mac, expose no
    `TouchEvent` interface. Chromium and Playwright's WebKit always do, so the page
    removes it before any module evaluates. A tap's native events still arrive, and
    the trace still reads their touch points."""
    url = serve(leaf_page("Trace desktop", '<h1 id="trace-target">Trace desktop</h1>'))
    context = browser.new_context(
        viewport={"width": 1200, "height": 900}, has_touch=True
    )
    page = open_page(
        browser, url, context=context, init_script="delete window.TouchEvent"
    )
    with page.expect_response(
        lambda response: (
            response.url.endswith("/api/interaction")
            and response.ok
            and any(
                entry["type"] == "click"
                for entry in response.request.post_data_json["entries"]
            )
        )
    ):
        page.locator("#trace-target").tap()

    rows = [
        json.loads(line)
        for line in (serve.page_dir / interaction_model.INTERACTIONS_FILE)
        .read_text()
        .splitlines()
    ]
    assert any(
        row.get("type") == "touchstart" and len(row["touches"]) == 1 for row in rows
    )


def test_browser_trace_sheds_repeated_gestures_when_delivery_stalls(browser, serve):
    url = serve(leaf_page("Trace backlog", '<h1 id="trace-target">Trace backlog</h1>'))
    page = open_page(browser, url)
    page.route("**/api/interaction", lambda route: route.fulfill(status=503))
    with page.expect_response(
        lambda response: (
            response.url.endswith("/api/interaction") and response.status == 503
        )
    ):
        page.locator("#trace-target").click()
    page.locator("#trace-target").evaluate("""node => {
      for (let i = 0; i < 1200; i++)
        node.dispatchEvent(new PointerEvent('pointermove', {
          bubbles: true, pointerId: 1, clientX: i,
        }));
      node.click();
    }""")
    page.unroute("**/api/interaction")
    with page.expect_response(
        lambda response: (
            response.url.endswith("/api/interaction")
            and response.ok
            and any(
                entry["type"] == "click"
                for entry in response.request.post_data_json["entries"]
            )
        )
    ):
        pass

    rows = [
        json.loads(line)
        for line in (serve.page_dir / interaction_model.INTERACTIONS_FILE)
        .read_text()
        .splitlines()
    ]
    browser_rows = [row for row in rows if row.get("source") == "client"]
    assert any(row["type"] == "click" for row in browser_rows)
    assert sum(row["type"] == "pointermove" for row in browser_rows) < 512
    sequences = sorted(row["sequence"] for row in browser_rows)
    assert any(later - earlier > 1 for earlier, later in pairwise(sequences))
    consume_browser_errors(page, http_error_console(503))


def test_browser_trace_keeps_actions_ahead_of_new_repeated_observations(browser, serve):
    url = serve(leaf_page("Trace actions", '<h1 id="trace-target">Trace actions</h1>'))
    page = open_page(browser, url)
    page.route("**/api/interaction", lambda route: route.fulfill(status=503))
    with page.expect_response(
        lambda response: (
            response.url.endswith("/api/interaction") and response.status == 503
        )
    ):
        page.locator("#trace-target").click()
    page.wait_for_timeout(100)
    page.locator("#trace-target").evaluate("""node => {
      for (let i = 0; i < 600; i++)
        node.dispatchEvent(new MouseEvent('click', {
          bubbles: true, clientX: i,
        }));
      for (let i = 0; i < 100; i++)
        node.dispatchEvent(new PointerEvent('pointermove', {
          bubbles: true, pointerId: 1, clientX: i,
        }));
    }""")
    page.unroute("**/api/interaction")
    with page.expect_response(
        lambda response: (
            response.url.endswith("/api/interaction")
            and response.ok
            and any(
                entry["type"] == "click" and entry["pointer"]["x"] == 599
                for entry in response.request.post_data_json["entries"]
            )
        )
    ):
        pass

    rows = [
        json.loads(line)
        for line in (serve.page_dir / interaction_model.INTERACTIONS_FILE)
        .read_text()
        .splitlines()
    ]
    browser_rows = [row for row in rows if row.get("source") == "client"]
    assert sum(row["type"] == "click" for row in browser_rows) == 512
    assert not any(row["type"] == "pointermove" for row in browser_rows)
    consume_browser_errors(page, http_error_console(503))


PAGE_MODULE = """\
import { label } from "./helper.js";
const state = globalThis.__pageModuleState ?? { loads: 0 };
state.loads += 1;
state.label = label;
globalThis.__pageModuleState = state;
document.documentElement.dataset.pageModule = `${label}:${state.loads}`;
"""

ACTIVATION_READING = f"""\
<p id="live-reading">{LIVE_READING}</p>
<button id="focused-control" type="button">Inspect continuity</button>
<lf-group id="activation-decision" label="Activate the revision?"><h2 id="activation-decision-h">Activate the revision?</h2>
<lf-options id="activation-choice">
  <lf-option id="activation-go">Continue</lf-option>
  <lf-option id="activation-wait">Wait</lf-option>
</lf-options></lf-group>
"""


def activation_page(source):
    return source.replace(
        "</head>", '<script type="module" src="/page/app.js"></script>\n</head>'
    ).replace(f'<p id="live-reading">{LIVE_READING}</p>', ACTIVATION_READING)


STARTUP_PROJECTION_WIDGET = PAGE_WIDGET.replace(
    "      const held = globalThis.__heldLocalPresentations?.get(host.id);",
    """\
      if (!host.dataset.startupInvalidated) {
        host.dataset.startupInvalidated = "1";
        node.dispatchEvent(new PendingTaskEvent(Promise.resolve()));
      }
      const held = globalThis.__heldLocalPresentations?.get(host.id);""",
)


def test_current_readiness_releases_a_connected_page_widget(browser, serve):
    """The readiness edge includes a late module's owner and first gesture route."""
    source = LIVE_V1.replace(
        '<h1 id="live-title">Live first</h1>',
        '<h1 id="live-title">Live first</h1>'
        '<lf-local id="page-local" choice="idle"></lf-local>',
    )
    page = open_page(
        browser,
        live_url(
            serve(
                source,
                page_files={
                    "registry.json": json.dumps(PAGE_DECLARATION),
                    "widgets/lf-local.js": PAGE_WIDGET,
                },
            )
        ),
    )

    installed = page.evaluate(
        """() => {
          const owner = document.querySelector('#page-local');
          const control = owner.querySelector('button');
          control.click();
          return {
            rendered: owner.hasAttribute('data-lf-rendered'),
            connected: owner.dataset.pageWidget,
            gestures: owner.dataset.gestures,
          };
        }"""
    )
    assert installed == {"rendered": True, "connected": "ready", "gestures": "1"}
    expect(page.locator("#page-local").get_by_role("status")).to_have_text("chosen")
    expect(page.locator("#page-local")).to_have_attribute(
        "data-rendered-choice", "chosen"
    )
    round_trip(page)
    expect(page.locator("#page-local")).to_have_attribute("data-delivery", "accepted")
    expect(page.locator("#page-local")).to_have_attribute(
        "data-rendered-choice", "chosen"
    )


def test_waiting_projection_settles_before_ready_state_reopens_it(browser, serve):
    """Provisional chrome cannot deadlock the state read that replaces it."""
    source = LIVE_V1.replace(
        '<h1 id="live-title">Live first</h1>',
        '<h1 id="live-title">Live first</h1>'
        '<lf-local id="page-local" choice="idle"></lf-local>',
    )
    url = live_url(
        serve(
            source,
            page_files={
                "registry.json": json.dumps(PAGE_DECLARATION),
                "widgets/lf-local.js": STARTUP_PROJECTION_WIDGET,
            },
        )
    )
    held = []
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    page.route("**/api/state*", lambda route: held.append(route))
    page.goto(url, wait_until="load")
    page.wait_for_function(
        "() => document.querySelector('#page-local')?.dataset.startupInvalidated"
    )
    expect(page.locator("body")).to_have_attribute("data-lf-upgraded", "1")
    assert held, "the positive control did not hold the first authoritative state"
    expect(page.locator("#page-local").get_by_role("button")).to_be_disabled()
    expect(page.locator("#page-local").get_by_role("status")).to_have_text("idle")
    waiting = page.evaluate(
        """async () => {
              const runtime = await window.__lfCheckApi();
              window.readStartupApplication = runtime.readApplication;
              window.readStartupPresentation = runtime.readApplicationPresentation;
              window.startupSemanticMoves = 0;
              runtime.watchSemantic(() => {
                window.startupSemanticMoves += 1;
              });
              const application = runtime.readApplication();
              const presentation = runtime.readApplicationPresentation();
              return {
                phase: application.phase,
                moves: window.startupSemanticMoves,
                sealed: presentation.sealed,
                pending: presentation.pending,
                current: runtime.applicationPresented(),
              };
            }"""
    )
    assert waiting["phase"] == "waiting"
    assert waiting["sealed"] is True
    assert waiting["pending"] == []
    assert waiting["current"] is True

    held.pop(0).continue_()
    wait_until_ready(page)
    expect(page.locator("#page-local").get_by_role("button")).to_be_enabled()
    expect(page.locator("#page-local").get_by_role("status")).to_have_text("idle")
    ready = page.evaluate(
        """() => {
              const application = readStartupApplication();
              const presentation = readStartupPresentation();
              return {
                phase: application.phase,
                moves: window.startupSemanticMoves,
                sealed: presentation.sealed,
                pending: presentation.pending,
              };
            }"""
    )
    assert ready["phase"] == "ready"
    assert ready["moves"] > waiting["moves"]
    assert ready["sealed"] is True
    assert ready["pending"] == []


OBLIGATION_PAGE = leaf_page(
    "obligations wait for admission",
    """
<lf-group id="release-decision" label="Ship this release?"><h1 id="release-decision-h">Ship this release?</h1>
  <lf-options id="release-options">
    <lf-option id="release-ship">Ship it</lf-option>
    <lf-option id="release-hold">Hold it</lf-option>
  </lf-options>
</lf-group>
""",
)


def test_versions_wait_for_a_reading_of_the_log(browser, serve):
    """An offline page that never read its log cannot say its obligations are answered.

    The first state read is refused, so presentation releases the authored page under an
    offline status with no admitted reading. Nothing then says whether the authored obligation
    still stands, and version navigation waits for the saved reading."""
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    page.route("**/api/state*", refuse)
    page.goto(serve(OBLIGATION_PAGE), wait_until="load")
    page.wait_for_function("() => document.body.dataset.lfPresented === '1'")
    expect(page.locator(".lf-fp-leaf")).to_have_attribute(
        "aria-label", re.compile("Lost the connection")
    )
    # Versions waits for a reading of the log too.
    versions = panel_menu(page).locator('.lf-fp-item[data-lf-row="versions"]')
    expect(versions).to_be_disabled()


def test_a_press_answers_its_obligation_before_the_log_admits_it(browser, serve):
    """A widget's own word on its question shows in the press's task.

    The pick and the answer it gives are both the user's gesture drawn on their own
    widget, so the count moves while the POST is still held, and the server's reading,
    once adopted, agrees."""
    page = open_page(browser, serve(OBLIGATION_PAGE))
    expect_obligations_answered(page, "0/1")

    held = []
    page.route("**/api/event", lambda route: held.append(route))
    page.locator("#release-ship .lf-pick").click()
    holding(page, held, 1, "the answer held outside the admitted log")

    expect(page.locator("#release-ship .lf-pick")).to_have_attribute(
        "aria-checked", "true"
    )
    expect_obligations_answered(page, "1/1")
    held[0].continue_()
    page.unroute("**/api/event")
    round_trip(page)
    expect_obligations_answered(page, "1/1")


def test_page_owned_registry_and_widget_use_the_captured_controller(browser, serve):
    # The widget the test takes out and puts back stands last in the page, where neither
    # moves anything else.
    source = LIVE_V1.replace(
        '<h1 id="live-title">Live first</h1>',
        '<h1 id="live-title">Live first</h1>'
        '<lf-group id="package-ask" label="Package choice"><h2 id="package-ask-h">Package choice</h2>'
        '<lf-options id="package-options">'
        '<lf-option id="package-a">A</lf-option>'
        '<lf-option id="package-b">B</lf-option>'
        "</lf-options></lf-group>",
    ).replace("</main>", '<lf-local id="page-local" choice="idle"></lf-local></main>')
    version_url = serve(
        source,
        page_files={
            "registry.json": json.dumps(PAGE_DECLARATION),
            "widgets/lf-local.js": PAGE_WIDGET,
        },
    )

    page = open_page(browser, live_url(version_url))

    expect(page.locator("#page-local")).to_have_attribute("data-page-widget", "ready")
    expect(page.locator("#package-options .lf-pick")).to_have_count(2)
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    page.locator("#page-local").get_by_role("button", name="Choose").click()
    expect(page.locator("#page-local").get_by_role("status")).to_have_text("chosen")
    expect(page.locator("#page-local")).to_have_attribute("data-delivery", "pending")
    holding(page, held, 1, "the choose")
    assert len(held) == 1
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
    expect(page.locator("#page-local").get_by_role("status")).to_have_text("idle")
    expect(page.locator("#page-local")).to_have_attribute("data-delivery", "refused")
    page.unroute("**/api/event")

    assert page.evaluate(
        """async () => {
          const api = await window.__lfCheckApi();
          window.readLocalWidget = api.readWidget;
          window.dispatchLocalWidget = api.dispatchWidget;
          window.localRead = api.readAtom;
          window.pageLocal = document.querySelector('#page-local');
          return dispatchLocalWidget(pageLocal, {kind: 'undo', target: 'not-a-candidate'}) === null;
        }"""
    )
    # A verb the widget does not send throws rather than vanishing without a word.
    assert 'cannot dispatch "chose"' in page.evaluate(
        "(() => { try {"
        " dispatchLocalWidget(pageLocal, {kind: 'action', verb: 'chose'});"
        " return ''; } catch (error) { return error.message; } })()"
    )
    page.locator("#page-local").get_by_role("button", name="Choose").click()
    round_trip(page)
    expect(page.locator("#page-local")).to_have_attribute("data-delivery", "accepted")
    expect(page.locator("#page-local").get_by_role("status")).to_have_text("chosen")
    drifted = page.evaluate(
        """() => {
          pageLocal.id = 'drifted-local';
          try {
            readLocalWidget(pageLocal, localRead);
            return '';
          } catch (error) {
            return error.message;
          }
        }"""
    )
    assert "has no captured widget descriptor" in drifted
    page.evaluate("pageLocal.id = 'page-local'")

    undo = []
    page.route("**/api/event", lambda route: undo.append(route))
    stale_refused = page.evaluate(
        """() => {
          const candidate = readLocalWidget(pageLocal, localRead).actions.choose.undo[0];
          const objectTarget = dispatchLocalWidget(pageLocal, {
            kind: 'undo',
            target: candidate,
          }) === null;
          const sent = dispatchLocalWidget(pageLocal, {
            kind: 'undo',
            target: candidate.attempt ?? candidate.id,
          });
          window.undoDelivery = sent.delivery;
          return {
            reading: sent.reading.state.choose.value,
            objectTarget,
            stale: dispatchLocalWidget(pageLocal, {
              kind: 'undo',
              target: candidate.attempt ?? candidate.id,
            }) === null,
          };
        }"""
    )
    assert stale_refused == {"reading": "idle", "objectTarget": True, "stale": True}
    holding(page, undo, 1, "the undo of the accepted choose")
    assert len(undo) == 1
    undo_attempt = undo[0].request.post_data_json["attempt"]
    undo[0].fulfill(
        status=200,
        json={
            "ok": False,
            "attempt": undo_attempt,
            "error": "undo refused before append",
            "final": True,
        },
    )
    expect(page.locator("#page-local").get_by_role("status")).to_have_text("chosen")
    page.unroute("**/api/event")

    # Another widget's action leaves this one's reading as it was, so it draws nothing.
    readings = int(page.locator("#page-local").get_attribute("data-readings"))
    page.locator("#package-a").click()
    round_trip(page)
    rendered(page)
    expect(page.locator("#package-a .lf-pick")).to_have_attribute(
        "aria-checked", "true"
    )
    assert page.evaluate("Number(pageLocal.dataset.readings)") == readings
    expect(page.locator("#page-local").get_by_role("status")).to_have_text("chosen")


@pytest.mark.parametrize("lifetime", ["light", "shadow-child", "shadow-host"])
def test_widget_controller_owns_presentation_across_values_and_lifetimes(
    browser, serve, lifetime
):
    """One widget owns distinct render and preparation regions across its lifetime. A
    returning widget draws once to restore subscriptions, including after a failed
    render."""
    # The owner is removed and reattached by script below. Keep it after the page's
    # content so that neither operation moves text the reader did not ask to move.
    widget = '<lf-local id="page-local" choice="idle"></lf-local>'
    declarations = PAGE_DECLARATION
    modules = {"widgets/lf-local.js": PAGE_WIDGET}
    if lifetime != "light":
        widget = (
            f'<lf-controller-stage id="controller-stage">{widget}</lf-controller-stage>'
        )
        declarations = {
            **declarations,
            "lf-controller-stage": {
                "description": "A declared shadow stage for the controller lifetime.",
                "attributes": {
                    "properties": {},
                    "required": ["id"],
                },
                "content": "markup",
                "shadow": True,
                "example": '<lf-controller-stage id="stage-example"><p id="stage-words">Words</p></lf-controller-stage>',
            },
        }
        modules["widgets/lf-controller-stage.js"] = """\
import { Component, Effect, Html, Mount, Schema } from '/vendor/effect-ui.js';
import { defineWidget, drawSource, widgetProps } from '/runtime/effect-widget.js';
import { shadowStage } from '/runtime/widget-api.js';
const StageMount = Mount.make('test/ControllerStage', { args: {} }, (node) =>
  Effect.sync(() => {
    const host = node.closest('lf-controller-stage');
    if (host && !host.shadowRoot) shadowStage(host, [...node.childNodes]);
    return Component.noop;
  }),
);
const ControllerStage = Html.component({
  name: 'ControllerStage',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.div
      .style({ display: 'contents' })
      .onMount(StageMount({}))
      .children(drawSource(h, h.props.children ?? [])),
});
export default defineWidget('lf-controller-stage', ControllerStage);
"""
    source = LIVE_V1.replace(
        "</main>",
        f"{widget}</main>",
    )
    page = open_page(
        browser,
        live_url(
            serve(
                source,
                page_files={
                    "registry.json": json.dumps(declarations),
                    **modules,
                },
            )
        ),
    )
    page.locator("#page-local").evaluate("node => { window.pageLocal = node; }")
    page.evaluate(
        """async () => {
          const presentation = await window.__lfCheckApi();
          window.whenLeafPresented = presentation.whenApplicationPresented;
          window.whenLeafRegionsPresented =
            presentation.whenApplicationRegionsPresented;
          window.readLeafApplication = presentation.readApplication;
          window.readLeafPresentation = presentation.readApplicationPresentation;
          window.heldPreparation = () => {
            let release;
            const promise = new Promise(resolve => { release = resolve; });
            return {promise, release};
          };
        }"""
    )

    # Several children prepared inside one owner are one requirement. A later one for
    # the same reading joins the earlier promise rather than superseding it.
    pending = page.evaluate(
        """async () => {
          const {PendingTaskEvent} = await window.__lfLibImport('pending-task.js');
          // Said from inside the widget, the work is its preparation.
          window.prepareLocal = promise =>
            pageLocal.querySelector('button').dispatchEvent(new PendingTaskEvent(promise));
          window.firstPreparation = heldPreparation();
          window.secondPreparation = heldPreparation();
          prepareLocal(firstPreparation.promise);
          prepareLocal(secondPreparation.promise);
          window.preparationReady = false;
          whenLeafPresented().then(() => { preparationReady = true; });
          return readLeafPresentation().pending;
        }"""
    )
    assert pending == ["widget:page-local:render"]
    page.evaluate("firstPreparation.release('first')")
    assert page.evaluate("preparationReady") is False
    page.evaluate("secondPreparation.release('second')")
    page.wait_for_function("preparationReady")

    # A removed owner pauses its one retained subscription and retires both regions.
    # Reconnecting the same instance catches up once and reattaches
    # its still-pending preparation without a new publication, so an already resolved
    # readiness call cannot be reused as proof for the replacement renderer.
    # Leave the widget by a real gesture before probing its lifetime: removing a
    # focused control would also change shortcut context without user input.
    page.locator("#live-title").click()
    rendered(page)
    page.evaluate(
        """lifetime => {
          window.localLifetimeOwner = lifetime === 'shadow-host'
            ? document.querySelector('#controller-stage') : pageLocal;
          window.localLifetimeParent = localLifetimeOwner.parentNode;
        }""",
        lifetime,
    )
    page.evaluate(
        """() => {
          window.beforeDetachedReading = Number(pageLocal.dataset.readings);
          window.reconnectPreparation = heldPreparation();
          prepareLocal(reconnectPreparation.promise);
          window.beforeRemovalReady = false;
          whenLeafPresented().then(() => { beforeRemovalReady = true; });
          localLifetimeOwner.remove();
        }"""
    )
    page.wait_for_function("beforeRemovalReady")
    rendered(
        page
    )  # A removed owner's unresolved preparation no longer holds rendering.
    assert page.evaluate("Number(pageLocal.dataset.readings)") == page.evaluate(
        "beforeDetachedReading"
    )
    assert page.evaluate("readLeafPresentation().pending") == []
    detached_edit = append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "page-local",
            "action": "choose",
            "detail": {"value": "chosen"},
        },
    )
    told(page)
    page.evaluate(
        """() => {
          localLifetimeParent.append(localLifetimeOwner);
          window.reconnectedReady = false;
          whenLeafPresented().then(() => { reconnectedReady = true; });
          return true;
        }"""
    )
    assert page.evaluate("reconnectedReady") is False
    assert (
        page.evaluate(
            "Object.values(document.querySelector('script[data-lf-entry]').lfRenderingState()).every(Boolean)"
        )
        is False
    )
    expect(page.locator("#page-local").get_by_role("status")).to_have_text("chosen")
    assert page.evaluate("readLeafPresentation().pending") == [
        "widget:page-local:render"
    ]
    page.evaluate("reconnectPreparation.release('reconnected')")
    page.wait_for_function("reconnectedReady")
    append_command(
        serve.page_dir,
        {"kind": "undo", "author": "user", "undoes": detached_edit["id"]},
    )
    told(page)
    expect(page.locator("#page-local").get_by_role("status")).to_have_text("idle")

    # Under single-tree Effect UI, reattaching a live Seat node does not trigger a
    # redundant redraw when its state did not change.
    leave_and_return = """async () => {
      const settle = () => new Promise((resolve) => setTimeout(resolve));
      const readings = Number(pageLocal.dataset.readings);
      localLifetimeOwner.remove();
      await settle();
      localLifetimeParent.append(localLifetimeOwner);
      await settle();
      return {
        drawn: Number(pageLocal.dataset.readings) - readings,
        failed: Number(globalThis.__failedLocalRenders || 0),
        pending: readLeafPresentation().pending,
      };
    }"""
    assert page.evaluate(leave_and_return) == {"drawn": 0, "failed": 0, "pending": []}

    # A synchronous render failure cannot escape the publisher or leave a partial
    # widget as presentation proof. The widget reports it once, shows the visible
    # fail-soft box, and settles its region.
    held_failure = []
    page.route("**/api/event", lambda route: held_failure.append(route))
    page.evaluate("window.__failLocalRender = true; true")
    page.locator("#page-local").get_by_role("button", name="Choose").click()
    holding(page, held_failure, 1, "the failing render's action")
    expect(page.locator("#page-local .lf-error")).to_have_text(
        "<lf-local> failed: deliberate render failure"
    )
    page.wait_for_function("readLeafPresentation().pending.length === 0")
    assert page.evaluate("window.__failedLocalRenders") == 1
    failure = 'leaf: <lf-local id="page-local"> failed: deliberate render failure'
    reported_browser_errors(page, failure)


@pytest.mark.parametrize("mode", ["siblings", "superseded", "reconnected"])
def test_preparation_waits_for_all_capable_work(browser, serve, mode):
    """Failures and reconnects retain every producer that can still commit DOM. A
    widget says its preparation with `pending-task`, which is heard only while the
    widget stands in the page, so work said there is held through the widget's leaving
    and return."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Preparation",
                '<h1>Preparation</h1><lf-local id="page-local" choice="idle"></lf-local>',
            ),
            page_files={
                "registry.json": json.dumps(PAGE_DECLARATION),
                "widgets/lf-local.js": PAGE_WIDGET,
            },
        ),
    )
    page.locator("#page-local").evaluate("""async owner => {
      const {PendingTaskEvent} = await window.__lfLibImport('pending-task.js');
      // Said from inside the widget, the work is its preparation.
      window.prepare = promise =>
        owner.querySelector('button').dispatchEvent(new PendingTaskEvent(promise));
      window.preparationOwner = owner;
      window.preparationParent = owner.parentNode;
    }""")
    page.evaluate("""() => {
      const owner = preparationOwner;
      const first = new Promise((done, fail) => {
        window.finishPreparation = done;
        window.rejectPreparation = fail;
      });
      prepare(first.then(() => { owner.dataset.late = 'committed'; }));
    }""")
    if mode != "siblings":
        page.get_by_role("button", name="Choose", exact=True).click()
        expect(page.locator("#page-local").get_by_role("status")).to_have_text("chosen")
    page.evaluate("""() => {
      prepare(new Promise(done => { window.releaseSibling = done; }));
    }""")
    if mode == "reconnected":
        page.get_by_role("heading", name="Preparation", exact=True).click()
        page.evaluate("preparationOwner.remove()")
        rendered(page)
        page.evaluate("preparationParent.append(preparationOwner)")
    if mode != "siblings":
        page.evaluate("releaseSibling()")
    else:
        page.evaluate("rejectPreparation(new Error('deliberate preparation failure'))")
        expect(page.locator("#page-local .lf-error")).to_contain_text(
            "deliberate preparation failure"
        )
    one_frame(page)
    assert not page.evaluate(
        "Object.values(document.querySelector('script[data-lf-entry]').lfRenderingState()).every(Boolean)"
    )
    if mode == "reconnected":
        page.evaluate("finishPreparation()")
        rendered(page)
        expect(page.locator("#page-local")).to_have_attribute("data-late", "committed")
        return
    if mode == "superseded":
        # The sibling, prepared under the reading Choose made, holds the region's
        # latest claim, so the first preparation's failure is reported but shows no
        # box beside the widget's later drawing.
        page.evaluate("rejectPreparation(new Error('deliberate preparation failure'))")
        rendered(page)
        expect(page.locator("#page-local .lf-error")).to_have_count(0)
    else:
        expect(page.locator("#page-local .lf-error")).to_contain_text(
            "deliberate preparation failure"
        )
    errors = take_browser_errors(page)
    assert errors and all(
        is_problem(error, "deliberate preparation failure") for error in errors
    )
    page.evaluate("releaseSibling()")
    rendered(page)


def long_thread(page_dir, thread_id, text):
    """A thread whose turns already fill the panel's thread view to its cap, ending on
    the user's, so the answer the user waits for is drawn below the fold rather than
    growing the view."""
    append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "id": thread_id,
            "author": "user",
            "revision": 1,
            "text": text,
        },
    )
    for turn in range(6):
        for author in ("agent", "user"):
            append_carried_log_record(
                page_dir,
                {
                    "kind": "reply",
                    "author": author,
                    "revision": 1,
                    "parent": thread_id,
                    "text": f"Turn {turn} from the {author}. " * 6,
                },
            )


def arrived(page, thread_id):
    """Wait until the page's thread reading holds `thread_id`, and return it. A page
    whose presentation is held can't be `told`, which waits for it."""
    page.evaluate(
        """async () => {
          const {readThreads} = await window.__lfThreadsApi();
          const {readAtom} = await window.__lfWidgetApi();
          window.__lfReadThreads = () => readThreads(readAtom);
        }"""
    )
    page.wait_for_function(
        "id => window.__lfReadThreads().threads.some((t) => t.id === id)",
        arg=thread_id,
    )
    return thread_id


THREAD_ACTIONS = r"""
import { Atom, Command, Component, Effect, Html, Mount, Schema, Stream, UiAtom, UiSchema } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps } from '/runtime/effect-widget.js';
import { ThreadAction, readThreads } from '/runtime/threads.js';
import { keeps } from '/runtime/lib/keeps.js';
const Message = UiSchema.TaggedEnum({
  Typed: { text: Schema.String },
  Clicked: { action: Schema.Literals(['Reply', 'Resolve', 'Reopen', 'React']) },
  Delivered: { delivery: Schema.String },
});
const ActionsReading = UiAtom.share(
  Atom.make((get) => {
    const thread = readThreads(get).threads[0];
    const agent = thread?.msgs.find(msg => msg.author === 'agent');
    const reacted = Boolean(agent?.reactions?.choices.find(choice => choice.emoji === '👍')?.inForce);
    return {
      thread,
      threadKey: thread?.key ?? '',
      agentKey: agent?.key ?? '',
      resolved: Boolean(thread?.resolved),
      reacted,
    };
  }),
  { name: 'ThreadActions.reading' },
);
const MirrorActions = Mount.make(
  'test/MirrorThreadActions',
  { args: { reading: Schema.Any, delivery: Schema.NullOr(Schema.String) } },
  (node, _initial, changes) =>
    Stream.runForEach(changes, ({ reading, delivery }) =>
      Effect.sync(() => {
        const host = node.closest('lf-thread-actions');
        if (!host) return;
        host.thread = reading.thread;
        keeps(host, 'data-lf-resolved', reading.resolved);
        keeps(host, 'data-reacted', reading.reacted);
        keeps(host, 'data-delivery', delivery);
      }),
    ).pipe(Effect.as(Component.noop)),
);
const ThreadActions = Html.component({
  name: 'ThreadActions',
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ text: Schema.String, delivery: Schema.NullOr(Schema.String) }),
  message: Message,
  reads: { reading: ActionsReading },
}).make({
  init: () => ({ text: '', delivery: null }),
  update: {
    Typed: ($, { text }) => $.evolve({ text }),
    Clicked: ($, { action }) => {
      const reading = $.reads.reading;
      const command = action === 'Reply'
        ? ThreadAction.make({ action: { kind: 'reply', thread: reading.threadKey, text: $.model.text } })
        : action === 'React'
          ? ThreadAction.make({
              action: {
                kind: 'react',
                thread: reading.threadKey,
                message: reading.agentKey,
                emoji: '👍',
                on: !reading.reacted,
              },
            })
          : ThreadAction.make({
              action: {
                kind: 'resolve',
                thread: reading.threadKey,
                resolved: action === 'Resolve',
              },
            });
      return $.evolve({ delivery: null }).run(
        command.pipe(Command.map(delivery => Message.Delivered({ delivery }))),
      );
    },
    Delivered: ($, { delivery }) => $.evolve({ delivery }),
  },
  view: (h, model) => h.div
    .onMount(MirrorActions({ reading: h.reads.reading, delivery: model.delivery }))
    .children(
      h.input
        .attr('aria-label', 'Package reply')
        .value(model.text)
        .on('input', ({ value }) => Message.Typed({ text: value })),
      h.button.on('click', Message.Clicked({ action: 'Reply' })).children('Reply'),
      h.button.on('click', Message.Clicked({ action: 'Resolve' })).children('Resolve'),
      h.button.on('click', Message.Clicked({ action: 'Reopen' })).children('Reopen'),
      h.button.on('click', Message.Clicked({ action: 'React' })).children('React'),
    ),
});
export default defineWidget('lf-thread-actions', ThreadActions);
"""

THREAD_ACTIONS_DECLARATION = {
    "description": "A package's own Thread action controls.",
    "attributes": {
        "properties": {},
        "required": ["id"],
    },
    "content": "empty",
    "example": '<lf-thread-actions id="actions-example"></lf-thread-actions>',
}


@pytest.mark.parametrize("surface", ["margin", "outlet"])
def test_compact_reader_draws_the_native_interactive_message(browser, serve, surface):
    """A thread the page draws holds its message's widgets, where the user answers them."""
    target = "jobs" if surface == "outlet" else "notes"
    source = (
        SEATED_OBLIGATION_PAGE
        if surface == "outlet"
        else leaf_page("Native reply", '<h1>Native reply</h1><p id="notes">Notes</p>')
    )
    url = serve(source)
    for event in [
        {
            "id": "native-thread",
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Which channel?",
            "anchor": {"section": target},
        },
        {
            "id": "native-message",
            "kind": "reply",
            "author": "agent",
            "revision": 1,
            "parent": "native-thread",
            "text": "Choose a channel.\n\n"
            '<lf-options id="native-channel"><lf-option id="native-email">Email</lf-option></lf-options>',
        },
    ]:
        append_carried_log_record(serve.page_dir, event)
    page = open_page(browser, url)
    if surface == "margin":
        page.get_by_role("button", name=re.compile("Thread, Your turn")).first.click()
        compact = page.locator(".lf-margin-thread")
    else:
        compact = page.locator('#jobs .lf-page-thread[data-lf-thread="native-thread"]')
    expect(page.locator(PANEL_THREAD)).to_have_count(0)
    email = compact.locator('.lf-msg[data-lf-message="native-message"] #native-email')
    expect(email).to_be_visible()
    with sending(page, "answer the native interactive reply"):
        email.click()
    expect(email.get_by_role("checkbox")).to_be_checked()


def test_thread_obligation_reveals_its_exact_message_in_a_selective_primary(
    browser, serve
):
    """A message-only primary materializes the widget's turn, though it draws another."""
    module = """
    import { Html, Mount, Schema, UiSchema } from '/vendor/effect-ui.js';
    import { defineWidget, widgetProps } from '/runtime/effect-widget.js';
    import { PrimaryReader, ThreadPart } from '/runtime/threads.js';
    const Message = UiSchema.TaggedEnum({
      Threads: { token: Schema.Number, threads: Schema.Unknown },
      Open: { token: Schema.Number, message: Schema.NullOr(Schema.String) },
    });
    const MessageReader = Html.component({
      name: 'MessageReader',
      props: Schema.Struct(widgetProps),
      model: Schema.Struct({
        token: Schema.Number,
        threads: Schema.Unknown,
        message: Schema.NullOr(Schema.String),
      }),
      message: Message,
    }).make({
      init: () => ({ token: 0, threads: [], message: null }),
      update: {
        Threads: ($, { token, threads }) => ({ ...$.model, token, threads }),
        Open: ($, { token, message }) => ({ ...$.model, token, message }),
      },
      view: (h, model) => {
        const thread = model.threads[0];
        const chosen = thread?.turns.find(turn => turn.key === (model.message ?? thread.root.key));
        return h.div
          .attr('data-message', model.message ?? '')
          .onMount(
            PrimaryReader({ ready: model.token }).pipe(
              Mount.map((event) =>
                event._tag === 'Open'
                  ? Message.Open({ token: event.token, message: event.message })
                  : Message.Threads({ token: event.token, threads: event.threads }),
              ),
            ),
          )
          .children(
            thread && chosen
              ? h.section
                  .key('outlet')
                  .onMount(ThreadPart({ kind: 'message', thread: thread.key, message: chosen.key }))
              : h.section.key('outlet'),
          );
      },
    });
    export default defineWidget('lf-message-reader', MessageReader);
    """
    url = serve(
        leaf_page(
            "Selective message reader",
            '<h1>Selective message reader</h1><lf-message-reader id="reader"></lf-message-reader>',
        ),
        layer_registry={
            "lf-message-reader": {
                **THREAD_READER_DECLARATION,
                "example": '<lf-message-reader id="reader-example"></lf-message-reader>',
            }
        },
        layer_widgets={"lf-message-reader.js": module},
    )
    for message in ["root", "middle", "last"]:
        event = {
            "id": message,
            "attempt": f"key-{message}",
            "kind": "comment" if message == "root" else "reply",
            "author": "agent",
            "revision": 1,
            "text": f"The {message} turn.",
            **({"parent": "root"} if message != "root" else {}),
        }
        if message == "middle":
            event["text"] += (
                "\n\n"
                '<lf-options id="channel">'
                '<lf-option id="email">Email</lf-option></lf-options>'
            )
        append_carried_log_record(serve.page_dir, event)
    page = open_page(browser, url)
    reader = page.locator("#reader")
    expect(reader.locator('.lf-msg[data-lf-event="root"]')).to_be_visible()
    expect(reader.locator("#channel")).to_have_count(0)
    issue(page, "Navigate", {"to": {"obligation": "widget:channel"}})
    page.wait_for_function(
        "() => document.querySelector('#reader [data-message]')?.dataset.message === 'key-middle'"
    )
    expect(reader.locator('.lf-msg[data-lf-event="middle"]')).to_be_visible()
    email = reader.locator("#email")
    expect(email).to_be_in_viewport()
    with sending(page, "answer the ask in its addressed native turn"):
        email.click()
    expect(email.get_by_role("checkbox")).to_be_checked()


def test_package_answer_summary_waits_for_widget_completion(browser, serve):
    """A selected value remains partial until the multiple-choice obligation is done."""
    url = package_workspace(serve)
    append_carried_log_record(
        serve.page_dir,
        {
            "id": "partial-question",
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": "Which extras?\n\n"
            '<lf-options id="extras" multiple><lf-option id="extra-chat" selected>Chat</lf-option></lf-options>',
        },
    )
    page = open_page(browser, url)
    workspace = page.locator("#workspace")
    counts = workspace.locator(".counts")
    on_me = workspace.locator('[data-lf-scroll="on-user"]').get_by_role("button")
    workspace.get_by_role("button", name="Which extras? Chat", exact=True).click()
    expect(workspace.locator("#extra-chat").get_by_role("checkbox")).to_be_checked()
    expect(counts).to_have_text("2 waiting on me")
    expect(on_me).to_have_count(2)
    with sending(page, "complete the selected extras"):
        workspace.locator("#extras").get_by_role(
            "button", name="Done: these picks are complete", exact=True
        ).click()
    expect(counts).to_have_text("1 waiting on me · 1 answered · Chat")
    expect(on_me).to_have_count(1)


def test_failed_primary_reader_restores_the_same_native_obligation_in_core(
    browser, serve
):
    page = open_page(browser, package_workspace(serve, control_reader=True))
    expect(page.locator("#workspace lf-option#email")).to_be_visible()
    page.evaluate("""() => {
      const render = packageReader.render;
      packageReader.render = () => {
        packageReader.render = render;
        throw new Error('Deliberate primary failure');
      };
      window.failedRender = packageReader.presentation.update().then(() => false, () => true);
    }""")
    assert page.evaluate("failedRender")
    consume_browser_errors(
        page, "leaf: Presentation failed: Deliberate primary failure"
    )
    # The failed reader gives its place back to Leaf's own, so the floating panel opens
    # the thread, the live native Ask in it, where the package's reader would have.
    page.wait_for_function("() => !packageReader.presentation.primary")
    panel_control(page, "queue").click()
    page.locator(
        f'{PANEL} [data-lf-obligation-id="widget:channel-options"]'
    ).get_by_role("button", name="Show", exact=True).click()
    panel_settled(page, view="thread")
    in_panel = page.locator(PANEL_THREAD).locator("lf-option#email")
    expect(in_panel).to_be_visible()
    expect(in_panel.get_by_role("checkbox")).to_be_visible()
    # Drawing again, the package's reader takes the place, and the thread, back. The
    # user has put the panel's view away first: a redraw is news, which may not carry
    # what they are reading out of the panel into the page.
    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)
    # The redraw lands once the close's rendering has ended, so it reads as news.
    rendered(page)
    page.evaluate("packageReader.presentation.update()")
    email = page.locator("#workspace lf-option#email")
    expect(email).to_be_visible()
    expect(email.get_by_role("checkbox")).to_be_visible()
    assert email.evaluate("node => node.getRootNode() === document")
    with sending(page, "answer the restored native obligation"):
        email.click()
    expect(page.locator("#workspace .counts")).to_contain_text("Email")


def test_the_panels_routes_to_a_thread_reach_the_reader_that_holds_its_widget(
    browser, serve
):
    """Opening the widget's On Me row by its id, which arrives where the row's own Show
    does, and Threads' row each take the user to the primary reader that owns the
    thread's widget. The panel opens no view of the thread, and the widget arrives as
    a live native element in the primary reader."""
    page = open_page(browser, package_workspace(serve))
    page.set_viewport_size({"width": 693, "height": 900})
    workspace = page.locator("#workspace")
    other_thread = workspace.get_by_role("button", name="Keep it concise.", exact=True)
    page.evaluate(
        """async () => {
          window.api = await window.__lfWidgetApi();
        }"""
    )

    other_thread.click()
    asked = page.evaluate(
        "() => api.readObligations(api.readAtom).user"
        ".find(item => item.source.kind === 'widget').id"
    )
    issue(page, "Navigate", {"to": {"obligation": asked}})
    expect(workspace.locator("lf-option#email")).to_be_visible()
    assert page.evaluate(
        "document.querySelector('#workspace').contains(document.querySelector('#email'))"
    )
    expect(page.locator(PANEL_THREAD)).to_have_count(0)

    other_thread.click()
    open_threads(page)
    page.locator('.lf-fp-thread[data-lf-key="channel-question"]').click()
    panel_settled(page, open=False)
    message = workspace.locator('.lf-msg[data-lf-event="channel-question"]')
    email = message.locator("#email")
    expect(email).to_be_in_viewport()
    expect(email.get_by_role("checkbox")).to_be_visible()
    with sending(page, "answer in the primary reader reached from Threads"):
        email.click()
    expect(email.get_by_role("checkbox")).to_be_checked()


def test_cancelled_primary_travel_adds_no_return_checkpoint(browser, serve):
    """A newer Tab keeps its focus and history while a primary layout completes, and
    superseding a navigation completes its promise even when a renderer is blocked."""
    page = open_page(browser, package_workspace(serve, control_reader=True))
    entries = page.evaluate("history.length")
    page.evaluate("""async () => {
      const present = packageReader.render;
      const reached = Promise.withResolvers();
      const blocked = Promise.withResolvers();
      packageReader.render = (...args) => {
        packageReader.render = present;
        reached.resolve();
        return blocked.promise.then(() => present(...args));
      };
      window.releasePrimaryLayout = blocked.resolve;
      const { getService, ThreadActions } = await window.__lfCheckApi();
      const {open: openThread} = getService(ThreadActions).threadActions;
      window.cancelledPrimaryTravel = openThread('opening', {part:'reply'});
      await reached.promise;
    }""")
    page.keyboard.press("Tab")
    page.evaluate("""() => {
      let active = document.activeElement;
      while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
      window.newerTabTarget = active;
    }""")
    assert page.evaluate("""async () => {
      releasePrimaryLayout();
      return await cancelledPrimaryTravel === null;
    }""")
    assert page.evaluate("history.length") == entries
    assert page.evaluate("""() => {
      let active = document.activeElement;
      while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
      return active === newerTabTarget;
    }""")


def test_package_creation_refusal_preserves_the_current_draft(browser, serve, subtests):
    """A refused creation gives its words back to the box, unless the user has written
    others there since."""
    page = open_page(browser, package_workspace(serve))
    workspace = page.locator("#workspace")
    input = workspace.get_by_role("textbox", name="New conversation")
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    for later, kept in (
        (None, "Refused conversation"),
        ("A later draft", "A later draft"),
    ):
        with subtests.test(later=later):
            input.fill("Refused conversation")
            workspace.get_by_role("button", name="Start conversation").click()
            holding(page, held, 1, "a package creation awaiting admission")
            expect(input).to_have_value("")
            if later:
                input.fill(later)
            route = held.pop()
            route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps(
                    {
                        "ok": False,
                        "final": True,
                        "attempt": route.request.post_data_json["attempt"],
                        "error": "Deliberate creation refusal",
                    }
                ),
            )
            expect(input).to_have_value(kept)
    page.unroute("**/api/event")


def test_keyed_shadow_row_restores_replaced_slotted_editor_and_caret(browser, serve):
    """A keyed row hands the user's draft to its replacement through a native slot."""
    url = serve(
        leaf_page(
            "Keyed slotted editor",
            '<h1>Keyed slotted editor</h1><lf-keyed-slot-list id="list"></lf-keyed-slot-list>',
        ),
        layer_registry={
            "lf-keyed-slot-list": {
                "description": "A keyed shadow row with a native slotted editor.",
                "attributes": {
                    "properties": {},
                    "required": ["id"],
                },
                "content": "empty",
                "shadow": True,
            }
        },
        layer_widgets={
            "lf-keyed-slot-list.js": """
            import { Component, Effect, Html, Mount, Schema } from '/vendor/effect-ui.js';
            import { defineWidget, widgetProps } from '/runtime/effect-widget.js';
            import { shadowStage } from '/runtime/widget-api.js';
            const SlotListMount = Mount.make('test/KeyedSlotList', { args: {} }, (node) =>
              Effect.sync(() => {
                const host = node.closest('lf-keyed-slot-list');
                if (!host) return Component.noop;
                const scope = document.createElement('section');
                let row = document.createElement('div');
                row.dataset.row = 'draft';
                const slot = document.createElement('slot');
                slot.name = 'editor';
                row.append(slot);
                scope.append(row);
                let editor = document.createElement('input');
                editor.slot = 'editor';
                editor.setAttribute('aria-label', 'Draft');
                shadowStage(host, [scope]);
                host.append(editor);
                host.replaceEditor = async () => {
                  const {holdFocus} = await window.__lfCheckApi();
                  const restore = holdFocus(scope, {key: 'data-row'});
                  const nextRow = row.cloneNode(true);
                  const nextEditor = editor.cloneNode(true);
                  nextRow.dataset.revision = '2';
                  nextEditor.placeholder = 'Updated draft';
                  nextEditor.value = editor.value;
                  row.replaceWith(nextRow);
                  editor.replaceWith(nextEditor);
                  row = nextRow;
                  editor = nextEditor;
                  return restore();
                };
                return Component.noop;
              }),
            );
            const KeyedSlotList = Html.component({
              name: 'KeyedSlotList',
              props: Schema.Struct(widgetProps),
              model: Schema.Null,
              message: Schema.Never,
            }).make({
              init: () => null,
              update: {},
              view: (h) => h.div.style({ display: 'contents' }).onMount(SlotListMount({})),
            });
            export default defineWidget('lf-keyed-slot-list', KeyedSlotList);
            """
        },
    )
    page = open_page(browser, url)
    editor = page.get_by_role("textbox", name="Draft", exact=True)
    editor.fill("half a thought")
    editor.evaluate("node => node.setSelectionRange(4, 9, 'backward')")
    assert editor.evaluate("node => node.assignedSlot !== null")
    assert page.evaluate("document.querySelector('#list').replaceEditor()")
    expect(editor).to_be_focused()
    expect(editor).to_have_value("half a thought")
    assert editor.evaluate(
        "node => [node.selectionStart, node.selectionEnd, node.selectionDirection]"
    ) == [4, 9, "backward"]


def test_package_thread_widgets_keep_local_filters_and_independent_subscriptions(
    browser, serve
):
    """Two widget instances observe one Thread collection and route through core."""
    url = serve(
        leaf_page(
            "Thread widget instances",
            "<h1>Thread widget instances</h1>"
            '<lf-thread-filter id="first" filter="Alpine"></lf-thread-filter>'
            '<lf-thread-filter id="second" filter="Bay"></lf-thread-filter>',
        ),
        layer_registry={"lf-thread-filter": THREAD_FILTER_DECLARATION},
        layer_widgets={"lf-thread-filter.js": THREAD_FILTER},
    )
    for thread_id, words in [("alpine", "Alpine"), ("bay", "Bay")]:
        append_carried_log_record(
            serve.page_dir,
            {
                "id": thread_id,
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": words,
            },
        )
    page = open_page(browser, url)
    first = page.locator("#first")
    second = page.locator("#second")
    expect(first.locator("li")).to_have_text("Alpine")
    expect(second.locator("li")).to_have_text("Bay")
    assert first.evaluate("node => node.sameReading")
    assert second.evaluate("node => node.sameReading")

    second.locator("input").fill("Cedar")
    before = [widget.evaluate("node => node.updates") for widget in (first, second)]
    with sending(page, "a Thread visible to both package widgets"):
        write(page_comment(page), "Cedar")
        page.locator(".lf-fp-field .lf-compose-submit").click()
    expect(second.locator("li")).to_have_text("Cedar")
    expect(first.locator("li")).to_have_text("Alpine")
    for widget, count in zip((first, second), before, strict=True):
        assert widget.evaluate("node => node.updates") > count
        assert widget.evaluate(
            "node => node.collection.threads.some(thread => thread.root.body.text.trim() === 'Cedar')"
        )

    # Clear the user's filter before this lifecycle test removes its widget.
    second.locator("input").fill("")
    # The widget taken out stands last, so taking it out moves nothing else.
    removed = second.element_handle()
    second.evaluate("node => node.remove()")
    stopped_at = removed.evaluate("node => node.updates")
    first.locator("input").fill("Delta")
    first_before = first.evaluate("node => node.updates")
    with sending(page, "another Thread after one widget disconnected"):
        write(page_comment(page), "Delta")
        page.locator(".lf-fp-field .lf-compose-submit").click()
    expect(first.locator("li")).to_have_text("Delta")
    assert first.evaluate("node => node.updates") > first_before
    assert removed.evaluate("node => node.updates") == stopped_at

    thread_id = first.evaluate(
        "node => node.collection.threads.find(thread => thread.root.body.text.trim() === 'Delta').id"
    )
    # The widget's route through core opens the thread's view in the panel.
    first.locator("button", has_text="Delta").click()
    expect(
        page.locator(f'{PANEL_THREAD}[data-lf-thread="{thread_id}"]')
    ).to_be_visible()


def test_package_thread_actions_share_core_admission_and_current_availability(
    browser, serve
):
    """A package's controls reply, resolve, reopen and react through Leaf's `ThreadAction`
    service, which takes the core reply, settlement, reaction and undo paths and sends
    nothing where the thread already stands as asked."""
    url = serve(
        leaf_page(
            "Thread actions",
            '<h1>Thread actions</h1><lf-thread-actions id="actions"></lf-thread-actions>',
        ),
        layer_registry={"lf-thread-actions": THREAD_ACTIONS_DECLARATION},
        layer_widgets={"lf-thread-actions.js": THREAD_ACTIONS},
    )
    for event in [
        {
            "id": "thread-action-root",
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Choose an approach.",
        },
        {
            "id": "thread-action-agent",
            "kind": "reply",
            "author": "agent",
            "revision": 1,
            "parent": "thread-action-root",
            "text": "I propose one.",
        },
    ]:
        append_carried_log_record(serve.page_dir, event)
    page = open_page(browser, url)
    actions = page.locator("#actions")
    expect(actions).to_have_attribute("data-lf-resolved", "false")
    actions.get_by_role("textbox", name="Package reply").fill("Package answer")
    with sending(page, "a package reply"):
        actions.get_by_role("button", name="Reply").click()
    expect(actions).to_have_attribute("data-delivery", "admitted")
    assert (
        events_model.read_events(serve.page_dir)[-1]["parent"] == "thread-action-root"
    )
    # Words to send are owed to reply, and an open thread has nothing to reopen.
    empty = {"action": {"kind": "reply", "thread": "thread-action-root", "text": ""}}
    assert issue(page, "ThreadAction", empty) == "unrecorded"
    reopen = {
        "action": {"kind": "resolve", "thread": "thread-action-root", "resolved": False}
    }
    assert issue(page, "ThreadAction", reopen) == "unrecorded"
    # A reply box's draft names its words' attempt, which the reply carries.
    with sending(page, "a package reply with its draft's attempt"):
        replied = issue(
            page,
            "ThreadAction",
            {
                "action": {
                    "kind": "reply",
                    "thread": "thread-action-root",
                    "text": "Drafted",
                    "attempt": "drafted-reply-attempt",
                }
            },
        )
    assert replied == "admitted"
    assert (
        events_model.read_events(serve.page_dir)[-1]["attempt"]
        == "drafted-reply-attempt"
    )
    view = open_panel_thread(page, "thread-action-root")
    expect(view).to_contain_text("Package answer")

    with sending(page, "a package resolution"):
        actions.get_by_role("button", name="Resolve").click()
    expect(actions).to_have_attribute("data-delivery", "admitted")
    expect(actions).to_have_attribute("data-lf-resolved", "true")
    with sending(page, "a package reopening"):
        actions.get_by_role("button", name="Reopen").click()
    expect(actions).to_have_attribute("data-delivery", "admitted")
    expect(actions).to_have_attribute("data-lf-resolved", "false")
    with sending(page, "a package resolution again"):
        actions.get_by_role("button", name="Resolve").click()
    expect(actions).to_have_attribute("data-lf-resolved", "true")
    with sending(page, "a package reply that reopens the thread"):
        actions.get_by_role("button", name="Reply").click()
    expect(actions).to_have_attribute("data-delivery", "admitted")
    expect(actions).to_have_attribute("data-lf-resolved", "false")

    with sending(page, "a package reaction"):
        actions.get_by_role("button", name="React").click()
    expect(actions).to_have_attribute("data-delivery", "admitted")
    expect(actions).to_have_attribute("data-reacted", "true")
    assert actions.evaluate("""node => {
      const thread = node.thread;
      const agent = thread.msgs.find(message => message.author === 'agent');
      const choice = agent.reactions.choices.find(choice => choice.emoji === '👍');
      return !thread.resolved &&
        choice.inForce && Object.isFrozen(choice);
    }""")
    agent = actions.evaluate(
        "node => node.thread.msgs.find(message => message.author === 'agent').key"
    )
    assert (
        issue(
            page,
            "ThreadAction",
            {
                "action": {
                    "kind": "react",
                    "thread": "thread-action-root",
                    "message": agent,
                    "emoji": "👍",
                    "on": True,
                }
            },
        )
        == "unrecorded"
    )
    # The package's resolve moved the panel on from the thread; the user reads its
    # reaction back in the thread's view.
    open_panel_thread(page, "thread-action-root")
    pressed = page.locator(
        f'{PANEL_THREAD}[data-lf-thread="thread-action-root"] .lf-react[aria-pressed="true"]'
    )
    expect(pressed).to_have_count(1)
    # Taking the reaction back is drawn while the log has yet to answer it.
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    actions.get_by_role("button", name="React").click()
    holding(page, held, 1, "the same reaction withdrawn")
    expect(actions).to_have_attribute("data-reacted", "false")
    expect(pressed).to_have_count(0)
    held[0].continue_()
    page.unroute("**/api/event")
    round_trip(page)
    expect(actions).to_have_attribute("data-delivery", "admitted")
    expect(pressed).to_have_count(0)
    assert [
        event["kind"]
        for event in events_model.read_events(serve.page_dir)
        if event.get("author") == "user" and event["kind"] != "comment"
    ] == ["reply", "reply", "resolve", "unresolve", "resolve", "reply", "reply", "undo"]

    # `/runtime/threads.js`: `readThreads(get)` keeps stable object identity across
    # repeated reads through one `get`, and `ThreadAction` `edit` admits a matching `base` (`content_version`) while
    # refusing a stale `base` after an intervening edit and preserving the newer words.
    same_identity = page.evaluate("""async () => {
      const { readThreads } = await window.__lfThreadsApi();
      const { readAtom } = await window.__lfWidgetApi();
      return readThreads(readAtom) === readThreads(readAtom);
    }""")
    assert same_identity is True
    # Empty region `places` are isolated across distinct regions, and an open composer's
    # `composing.anchor` is frozen so a caller cannot mutate the live composer target.
    page.evaluate("""async () => {
      const { getService, ThreadActions } = await window.__lfCheckApi();
      getService(ThreadActions).composeThread(document.querySelector('#actions'));
    }""")
    expect(page.locator(".lf-fab-input")).to_be_focused()
    isolation = page.evaluate("""async () => {
      'use strict';
      const { readThreads } = await window.__lfThreadsApi();
      const { readAtom } = await window.__lfWidgetApi();
      const first = document.createElement('div');
      const second = document.createElement('div');
      const r1 = readThreads(readAtom, first);
      const r2 = readThreads(readAtom, second);
      r1.places.set('leaked', first);
      const composing = readThreads(readAtom).composing;
      const anchorFrozen = composing ? Object.isFrozen(composing.anchor) : false;
      const beforeSection = composing?.anchor?.section ?? null;
      let threw = false;
      if (composing) {
        try { composing.anchor.section = 'mutated'; } catch { threw = true; }
      }
      const afterSection = readThreads(readAtom).composing?.anchor?.section ?? null;
      return {
        isolated: r2.places.size === 0,
        anchorFrozen,
        threw,
        unchanged: beforeSection === 'actions' && afterSection === 'actions',
      };
    }""")
    assert isolation == {
        "isolated": True,
        "anchorFrozen": True,
        "threw": True,
        "unchanged": True,
    }
    page.keyboard.press("Escape")
    base_version = page.evaluate("""async () => {
      const { readThreads } = await window.__lfThreadsApi();
      const { readAtom } = await window.__lfWidgetApi();
      const root = readThreads(readAtom).threads.find(t => t.id === 'thread-action-root').root;
      return root.content_version;
    }""")
    assert base_version is not None
    with sending(page, "a fresh edit through ThreadAction"):
        fresh_edit = issue(
            page,
            "ThreadAction",
            {
                "action": {
                    "kind": "edit",
                    "thread": "thread-action-root",
                    "message": "thread-action-root",
                    "text": "Updated approach.",
                    "base": base_version,
                }
            },
        )
    assert fresh_edit == "admitted"
    round_trip(page)
    stale_edit = issue(
        page,
        "ThreadAction",
        {
            "action": {
                "kind": "edit",
                "thread": "thread-action-root",
                "message": "thread-action-root",
                "text": "Stale overwrite.",
                "base": base_version,
            }
        },
    )
    assert stale_edit == "refused"
    consume_browser_errors(page, http_error_console(400))
    current_text = page.evaluate("""async () => {
      const { readThreads } = await window.__lfThreadsApi();
      const { readAtom } = await window.__lfWidgetApi();
      const root = readThreads(readAtom).threads.find(t => t.id === 'thread-action-root').root;
      return root.body.text.trim();
    }""")
    assert current_text == "Updated approach."


def test_headless_thread_inbox_exercises_all_five_thread_actions_and_open_turn(
    browser, serve
):
    """The shipped headless `lf-thread-inbox` widget renders threads without registering
    a PrimaryReader or ThreadSeat and exercises start, reply, edit (including stale-base
    conflict refusal), resolve/reopen, react, and message-targeted OpenThread."""
    from render_harness import ROOT

    companion = ROOT / "examples/developer/feature-gallery.page"
    registry = {
        "lf-thread-inbox": json.loads((companion / "registry.json").read_text())[
            "lf-thread-inbox"
        ]
    }
    url = serve(
        leaf_page(
            "Headless inbox",
            '<h1>Headless inbox</h1><lf-thread-inbox id="inbox"></lf-thread-inbox>',
            head='<style>@import url("/page/theme.css");</style>',
        ),
        layer_registry=registry,
        layer_widgets={
            "lf-thread-inbox.js": (companion / "widgets/lf-thread-inbox.js").read_text()
        },
        page_files={"theme.css": (companion / "theme.css").read_text()},
    )
    for event in [
        {
            "id": "inbox-root",
            "attempt": "inbox-root-key",
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Should we ship the **cache** [change](https://example.com)?\n\nBenchmarks attached.",
        },
        {
            "id": "inbox-agent",
            "attempt": "inbox-agent-key",
            "kind": "reply",
            "author": "agent",
            "revision": 1,
            "parent": "inbox-root",
            "text": "Benchmarks are flat.",
        },
    ]:
        append_carried_log_record(serve.page_dir, event)

    page = open_page(browser, url)
    inbox = page.locator("#inbox")
    expect(inbox.locator(".turn")).to_have_count(2)

    # 1. Keyboard Edit focuses the multiline textarea seeded with raw Markdown;
    # immediate Save without changes closes cleanly, returns focus to Edit, and
    # leaves Markdown untouched with no network write or conflict.
    root_turn = inbox.locator('.turn[data-turn="inbox-root-key"]')
    edit_button = root_turn.get_by_role("button", name="Edit")
    edit_button.focus()
    page.keyboard.press("Enter")
    edit_input = root_turn.get_by_role("textbox", name="Edit message")
    expect(edit_input).to_be_focused()
    expect(edit_input).to_have_value(
        "Should we ship the **cache** [change](https://example.com)?\n\nBenchmarks attached."
    )
    root_turn.get_by_role("button", name="Save").click()
    expect(edit_button).to_be_focused()
    expect(root_turn.get_by_role("alert")).to_have_count(0)

    # Now make a real edit (admitted), verifying pending words draw before the server answers.
    edit_button.click()
    edit_input = root_turn.get_by_role("textbox", name="Edit message")
    edit_input.fill("Ship the cache change today?")
    held_edit = []
    page.route("**/api/event", lambda route: held_edit.append(route))
    root_turn.get_by_role("button", name="Save").click()
    holding(page, held_edit, 1, "the headless edit")
    expect(root_turn.locator(".turn-body")).to_have_text("Ship the cache change today?")
    held_edit[0].continue_()
    page.unroute("**/api/event")
    round_trip(page)
    expect(root_turn.locator(".turn-body")).to_have_text("Ship the cache change today?")

    # Open edit capturing current base, let an intervening edit land, then attempt stale save.
    root_turn.get_by_role("button", name="Edit").click()
    base_version = page.evaluate("""async () => {
      const { readThreads } = await window.__lfThreadsApi();
      const { readAtom } = await window.__lfWidgetApi();
      return readThreads(readAtom).threads.find(t => t.id === 'inbox-root').root.content_version;
    }""")
    with sending(page, "an intervening edit from another tab"):
        assert (
            issue(
                page,
                "ThreadAction",
                {
                    "action": {
                        "kind": "edit",
                        "thread": "inbox-root",
                        "message": "inbox-root-key",
                        "text": "Newer words from another tab.",
                        "base": base_version,
                    }
                },
            )
            == "admitted"
        )
    round_trip(page)
    root_turn.get_by_role("textbox", name="Edit message").fill("Stale overwrite")
    root_turn.get_by_role("button", name="Save").click()
    expect(root_turn.get_by_role("alert")).to_contain_text("message changed")
    consume_browser_errors(page, http_error_console(400))
    expect(root_turn.locator(".turn-body")).to_have_text(
        "Newer words from another tab."
    )

    # 2. Passive edit while hovering a control in .turns holds still until Show updates.
    agent_turn = inbox.locator('.turn[data-turn="inbox-agent-key"]')
    jump_btn = agent_turn.get_by_role("button", name="Jump")
    jump_btn.hover()
    before_box = jump_btn.bounding_box()
    current_version = page.evaluate("""async () => {
      const { readThreads } = await window.__lfThreadsApi();
      const { readAtom } = await window.__lfWidgetApi();
      return readThreads(readAtom).threads.find(t => t.id === 'inbox-root').root.content_version;
    }""")
    with sending(page, "a long passive edit while hovering a lower turn"):
        assert (
            issue(
                page,
                "ThreadAction",
                {
                    "action": {
                        "kind": "edit",
                        "thread": "inbox-root",
                        "message": "inbox-root-key",
                        "text": "Line 1\n\nLine 2\n\nLine 3\n\nLine 4",
                        "base": current_version,
                    }
                },
            )
            == "admitted"
        )
    round_trip(page)
    after_box = jump_btn.bounding_box()
    assert before_box is not None and after_box is not None
    assert abs(after_box["y"] - before_box["y"]) < 1
    show_updates = inbox.get_by_role("button", name="Show updates")
    expect(show_updates).to_be_visible()
    show_updates.click()
    expect(root_turn.locator(".turn-body")).to_contain_text("Line 4")

    # 3. Reply draws immediately while in flight even when a passive remote edit is
    # still held (unclicked Show updates), then react, resolve, and reopen.
    next_version = page.evaluate("""async () => {
      const { readThreads } = await window.__lfThreadsApi();
      const { readAtom } = await window.__lfWidgetApi();
      return readThreads(readAtom).threads.find(t => t.id === 'inbox-root').root.content_version;
    }""")
    jump_btn.hover()
    with sending(page, "a second passive edit left held before replying"):
        assert (
            issue(
                page,
                "ThreadAction",
                {
                    "action": {
                        "kind": "edit",
                        "thread": "inbox-root",
                        "message": "inbox-root-key",
                        "text": "Held edit before user reply",
                        "base": next_version,
                    }
                },
            )
            == "admitted"
        )
    round_trip(page)
    expect(show_updates).to_be_visible()
    inbox.get_by_role("textbox", name="Reply to thread").fill("Sounds good, shipping.")
    held_reply = []
    page.route("**/api/event", lambda route: held_reply.append(route))
    inbox.get_by_role("button", name="Reply").click()
    holding(page, held_reply, 1, "the headless reply")
    expect(inbox.locator(".turn")).to_have_count(3)
    expect(root_turn.locator(".turn-body")).to_have_text("Held edit before user reply")
    held_reply[0].continue_()
    page.unroute("**/api/event")
    round_trip(page)
    expect(inbox.locator(".turn")).to_have_count(3)

    react_btn = agent_turn.get_by_role("button", name="React 👍")
    with sending(page, "a headless reaction"):
        react_btn.click()
    expect(react_btn).to_have_attribute("aria-pressed", "true")

    with sending(page, "a headless resolve"):
        inbox.get_by_role("button", name="Resolve").click()
    expect(inbox.get_by_role("button", name="Reopen")).to_be_visible()
    with sending(page, "a headless reopen"):
        inbox.get_by_role("button", name="Reopen").click()
    expect(inbox.get_by_role("button", name="Resolve")).to_be_visible()

    # 4. Start a brand new thread headlessly.
    inbox.get_by_role("textbox", name="New inbox thread").fill("Second topic")
    with sending(page, "a headless start"):
        inbox.get_by_role("button", name="Start").click()
    expect(inbox.locator(".list li")).to_have_count(2)

    # 5. Jump to a specific message turn via OpenThread({ thread, message }) and assert
    # focus lands on that exact message (dropping `message` would land on the thread/reply).
    agent_turn.get_by_role("button", name="Jump").click()
    expect(
        page.locator(
            f'{PANEL_THREAD}[data-lf-thread="inbox-root"] .lf-msg[data-lf-event="inbox-agent"]'
        )
    ).to_be_focused()


def test_nested_primary_reader_keeps_native_scope_navigation_and_read_evidence(
    browser, serve
):
    """Forwarding slots preserve native widgets and respect rendered inert ancestors."""
    from render_harness import ROOT

    companion = ROOT / "examples/developer/feature-gallery.page"
    registry = {
        "lf-conversation-workspace": json.loads(
            (companion / "registry.json").read_text()
        )["lf-conversation-workspace"]
    }
    registry["lf-nested-reader"] = {
        "description": "A declared nested physical reader stage.",
        "attributes": {"properties": {}},
        "content": "empty",
        "shadow": True,
    }
    module = (
        'import { Effect } from "/vendor/effect-ui.js";\n'
        + (companion / "widgets/lf-conversation-workspace.js").read_text()
    )
    # Wrap the workspace's reader region in a nested shadow stage.
    regions = 'ReadingRegions(h, { key: "reader", view: reader })'
    assert regions in module, "the workspace no longer draws its reader region here"
    module = module.replace(
        regions,
        "NestedReader(h).attr('inert', '').onMount(NestReader()).children("
        + regions
        + ")",
    )
    module = module.replace(
        'export default defineWidget("lf-conversation-workspace"',
        """
const NestedReader = Html.customElement({tag: 'lf-nested-reader'});
// Exercise a physical shadow root inside the workspace's light-DOM view when Leaf
// forwards the conversation's slots.
const NestReader = Mount.make('NestReader', {beforeCommit: true}, (host) =>
  Effect.sync(() => {
    const reader = host.querySelector('.reader');
    const shadow = host.shadowRoot ?? host.attachShadow({mode: 'open'});
    const style = document.createElement('style');
    style.textContent = ':host { display:block; min-width:0; min-height:0 } .reader { height:100%; overflow:auto; }';
    shadow.append(style, reader);
    return Component.noop;
  }));
"""
        + 'export default defineWidget("lf-conversation-workspace"',
    )
    url = serve(
        leaf_page(
            "Nested package reader",
            '<h1>Nested package reader</h1><lf-conversation-workspace id="workspace"></lf-conversation-workspace>',
            head='<style>@import url("/page/theme.css");</style>',
        ),
        layer_registry=registry,
        layer_widgets={
            "lf-conversation-workspace.js": module,
            "lf-nested-reader.js": (
                "import { Html, Schema } from '/vendor/effect-ui.js';\n"
                "import { defineWidget, widgetProps } from '/runtime/effect-widget.js';\n"
                "export default defineWidget('lf-nested-reader', Html.component({\n"
                "  name: 'NestedReader', props: Schema.Struct(widgetProps),\n"
                "  model: Schema.Null, message: Schema.Never,\n"
                "}).make({ init: () => null, update: {}, view: () => null }));\n"
            ),
        },
        page_files={"theme.css": (companion / "theme.css").read_text()},
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "id": "nested-question",
            "attempt": "nested-question-key",
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": "Which channel?\n\n"
            '<lf-group id="channel-ask" label="Channel">\n<h3 id="channel-ask-h">Channel</h3><lf-options id="channel-options"><lf-option id="email">Email</lf-option><lf-option id="chat">Chat</lf-option></lf-options></lf-group>',
        },
    )
    page = open_page(browser, url)
    workspace = page.locator("#workspace")
    email = workspace.locator("lf-option#email")
    expect(email).to_be_visible()
    page.evaluate(
        """async () => {
        window.threadsApi = await window.__lfThreadsApi();
        window.readAtom = (await window.__lfWidgetApi()).readAtom;
        window.nestedReader = () => document.querySelector('#workspace')
          .querySelector('lf-nested-reader').shadowRoot.querySelector('.reader');
        }"""
    )
    assert email.evaluate("node => node.getRootNode() === document")
    assert page.evaluate(
        "document.querySelector('#workspace').querySelector('lf-nested-reader').shadowRoot !== null"
    )
    workspace.get_by_role("button", name="Feed", exact=True).click()
    expect(email).to_be_visible()
    assert email.evaluate(
        "node => node.getRootNode() === document && node.closest('#workspace') !== null"
    )
    round_trip(page)
    assert page.evaluate("threadsApi.readThreads(readAtom).threads[0].unread") == [
        {"message": "nested-question", "version": "nested-question"}
    ]
    assert not [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "read"
    ]
    page.evaluate(
        "document.querySelector('#workspace').querySelector('lf-nested-reader').inert = false"
    )
    workspace.get_by_role("button", name="Shelf", exact=True).click()
    expect(
        workspace.locator('.lf-msg[data-lf-event="nested-question"]')
    ).not_to_have_class(re.compile(r"\blf-unread\b"))
    round_trip(page)
    assert [
        event["messages"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "read"
    ] == [[{"message": "nested-question", "version": "nested-question"}]]
    expect(email).to_be_visible()
    assert page.evaluate(
        "async () => { const c = await window.__lfCheckApi(); return await c.getService(c.ThreadActions).threadActions.open('nested-question-key', {message:'nested-question-key'}) !== null; }"
    )
    expect(
        workspace.locator('.lf-msg[data-lf-event="nested-question"]')
    ).to_be_focused()
    assert page.evaluate(
        "async () => typeof (await window.__lfCheckApi()).holdFocus(nestedReader()) === 'function'"
    )
    assert email.evaluate(
        "node => node.getRootNode() === document && node.closest('#workspace') !== null"
    )
    with sending(page, "answer through a nested package reader"):
        email.click()
    expect(workspace.locator(".counts")).to_contain_text("Email")


@pytest.mark.parametrize("mode", ["Conversation", "Feed", "Reply only"])
def test_primary_reading_holds_remote_changes_before_package_layout(
    browser, serve, mode
):
    """A primary reader keeps one shown thread reading until its native notice opens it."""
    page = open_page(browser, package_workspace(serve, control_reader=True))
    workspace = page.locator("#workspace")
    workspace.get_by_role("button", name="Keep it concise.", exact=True).click()
    if mode == "Reply only":
        workspace.evaluate("""async workspace => {
          const reader = workspace.querySelector('.reader');
          const outlet = document.createElement('div');
          reader.replaceChildren(outlet);
          packageReader.render = (collection, parts) => {
            parts.reply(collection.threads.find(thread => thread.id === 'opening').key, outlet);
          };
          await packageReader.presentation.update({release: true});
        }""")
    else:
        workspace.get_by_role("button", name=mode, exact=True).click()
    editor = text_field(workspace, name="Reply", exact=True)
    editor.click()
    write(editor, "Keep this draft while updates wait.")
    assert editor.evaluate("""async editor => {
      const {scrollerFor} = await window.__lfWidgetApi();
      const {readingRegionFor} = await window.__lfCheckApi();
      const reader = document.querySelector('#workspace').querySelector('.reader');
      return scrollerFor(editor) === reader && readingRegionFor(editor).body === reader;
    }""")
    editor.evaluate("node => node.setSelectionRange(2, 8, 'backward')")
    page.evaluate("""() => {
      const workspace = document.querySelector('#workspace');
      window.readerNodes = [...workspace.querySelector('.reader').children];
      window.heldMessage = workspace.querySelector('[data-lf-event="answer"]');
      window.heldEditor = workspace.querySelector('leaf-text');
    }""")
    before = editor.bounding_box()
    rendered(page)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "edit",
            "author": "agent",
            "message": "answer",
            "text": "A much longer edited answer. " * 25,
        },
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "id": "later-answer",
            "kind": "reply",
            "author": "agent",
            "revision": 1,
            "parent": "opening",
            "text": "A later turn.",
        },
    )
    told(page)
    if mode != "Reply only":
        expect(workspace.locator('[data-lf-event="answer"] .lf-msg-text')).to_have_text(
            "One paragraph."
        )
    expect(workspace.locator('[data-lf-event="later-answer"]')).to_have_count(0)
    assert page.evaluate("""() => {
      const current = [...document.querySelector('#workspace').querySelector('.reader').children];
      return current.length === readerNodes.length && current.every((node, i) => node === readerNodes[i]);
    }""")
    expect(editor).to_be_focused()
    expect(editor).to_have_js_property("value", "Keep this draft while updates wait.")
    assert editor.evaluate(
        "node => [node.selectionStart, node.selectionEnd, node.selectionDirection]"
    ) == [2, 8, "backward"]
    assert editor.bounding_box() == before
    workspace.evaluate("() => packageReader.presentation.update()")
    if mode != "Reply only":
        expect(workspace.locator('[data-lf-event="answer"] .lf-msg-text')).to_have_text(
            "One paragraph."
        )
    expect(workspace.locator('[data-lf-event="later-answer"]')).to_have_count(0)
    assert editor.bounding_box() == before
    notice = workspace.get_by_role("button", name="2 new", exact=True)
    expect_preview_words(notice, "1 new reply · 1 message edited")
    notice.click()
    if mode != "Reply only":
        expect(workspace.locator('[data-lf-event="later-answer"]')).to_contain_text(
            "A later turn."
        )
        expect(
            workspace.locator('[data-lf-event="answer"] .lf-msg-text')
        ).to_contain_text("A much longer edited answer.")
        assert page.evaluate(
            "document.querySelector('#workspace [data-lf-event=answer]') === heldMessage"
        )
    expect(notice).to_have_count(0)
    expect(editor).to_have_js_property("value", "Keep this draft while updates wait.")
    rendered(page)


def test_primary_reader_revision_replaces_owner_without_losing_thread_draft(
    browser, serve
):
    """An authored owner replacement carries the thread's session and widgets."""
    page = open_page(browser, live_url(package_workspace(serve)))
    page.evaluate(
        """() => {
        window.originalWorkspace = document.querySelector('#workspace');
        window.originalDocument = performance.timeOrigin;
        }"""
    )
    workspace = page.locator("#workspace")
    workspace.get_by_role("button", name="Keep it concise.", exact=True).click()
    editor = text_field(workspace, name="Reply", exact=True)
    words = "Keep this unfinished answer across the revision."
    write(editor, words)
    editor.evaluate("node => node.setSelectionRange(2, 8, 'backward')")
    before = editor.evaluate("node => [node.selectionStart, node.selectionEnd]")
    stamp_page(
        serve.page_dir,
        leaf_page(
            "Package reader",
            '<h1>Package reader</h1><p id="notes">Revised announcement notes</p><lf-conversation-workspace id="replacement"></lf-conversation-workspace>',
            head='<style>@import url("/page/theme.css");</style>',
        ),
        "Replace the reader owner while retaining its conversations",
    )
    told(page)
    # Open latest, run without taking the editor's focus, as a press on it does.
    open_latest(page)
    wait_for_revision(page, 2)
    assert page.evaluate("performance.timeOrigin === originalDocument")
    assert page.evaluate("!originalWorkspace.isConnected")
    replacement = page.locator("#replacement")
    reply = text_field(replacement, name="Reply", exact=True)
    expect(reply).to_have_js_property("value", words)
    assert reply.evaluate("node => [node.selectionStart, node.selectionEnd]") == before
    expect(
        replacement.locator('.lf-page-thread[data-lf-thread="opening"]')
    ).to_contain_text("One paragraph.")
    replacement.get_by_role("button", name=re.compile(r"Which channel\?")).click()
    email = replacement.locator("lf-option#email")
    expect(email).to_be_visible()
    expect(email.get_by_role("checkbox")).to_be_visible()
    assert email.evaluate("node => node.getRootNode() === document")
    with sending(
        page, "answer the unchanged native obligation after reader replacement"
    ):
        email.click()
    expect(replacement.locator(".counts")).to_contain_text("Email")
    replacement.get_by_role("button", name="Keep it concise.", exact=True).click()
    reply = text_field(replacement, name="Reply", exact=True)
    expect(reply).to_have_js_property("value", words)
    with sending(page, "send the thread draft carried across reader replacement"):
        reply.press("Control+Enter")
    expect(
        replacement.locator('.lf-page-thread[data-lf-thread="opening"]')
    ).to_contain_text(words)
    assert [
        event["parent"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "reply" and event.get("text") == words
    ] == ["opening"]


def test_primary_parts_keep_identity_and_nomination_order_through_admission(
    browser, serve
):
    """A shared outlet follows nomination order without remounting admitted turns."""
    page = open_page(browser, package_workspace(serve, control_reader=True))
    page.evaluate("""async () => {
      const check = await window.__lfCheckApi();
      const workspace = document.querySelector('#workspace');
      const reader = workspace.querySelector('.reader');
      let reversed = false;
      const present = (collection, parts) => {
        const messages = collection.threads.flatMap(thread =>
          thread.turns.map(message => [thread, message]));
        if (reversed) messages.reverse();
        for (const [thread, message] of messages)
          parts.message(thread.key, message.key, reader);
      };
      document.addEventListener('keydown', async event => {
        if (event.key === 'F8') {
          packageReader.render = present;
          reader.replaceChildren();
          await packageReader.presentation.update();
          window.firstPart = workspace.querySelector('[data-lf-event="answer"]');
        }
        if (event.key === 'F9') {
          reversed = true;
          await packageReader.presentation.update();
        }
        if (event.key === 'F10')
          window.created = check.getService(check.ThreadActions).threadActions.create({text:'Retain this turn'});
      });
    }""")
    page.keyboard.press("F8")
    rendered(page)
    order = """node => [...node.querySelector('.reader').querySelectorAll('.lf-msg')]
      .map(message => message.dataset.lfEvent)"""
    workspace = page.locator("#workspace")
    assert workspace.evaluate(order) == ["channel-question", "opening", "answer"]
    page.keyboard.press("F9")
    rendered(page)
    assert workspace.evaluate(order) == ["answer", "opening", "channel-question"]
    assert page.evaluate(
        "document.querySelector('[data-lf-event=answer]') === firstPart"
    )

    held = []
    page.route("**/api/event", lambda route: held.append(route))
    page.keyboard.press("F10")
    holding(page, held, 1, "the new fragment's admission")
    rendered(page)
    page.evaluate("""() => {
      window.pendingPart = document.querySelector('.lf-msg[data-lf-attempt="' + created.key + '"]');
    }""")
    assert page.evaluate("pendingPart !== null")
    held[0].continue_()
    page.unroute("**/api/event")
    round_trip(page)
    page.evaluate("created.delivery")
    rendered(page)
    assert page.evaluate("""() => pendingPart.isConnected &&
      document.querySelector('.lf-msg[data-lf-attempt="' + created.key + '"]') === pendingPart &&
      !pendingPart.dataset.lfEvent.startsWith('pending:')""")
