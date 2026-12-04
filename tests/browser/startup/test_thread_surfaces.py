"""Threads a widget seats inline (`ThreadSeat` in `/runtime/threads.js`): fallback when a
seat retires or moves, late seat mounting, unaddressed widgets, and moving a datum seat
while composing."""

import pytest
from interact_support import append_carried_log_record, wait_for
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    PANEL,
    comment_note,
    consume_browser_errors,
    expect_preview_words,
    leaf_page,
    open_page,
    panel_field,
    round_trip,
    stored_draft_text,
    told,
    write,
)

from browser.threads import open_panel_thread
from leaf.base.findings import Finding
from leaf.log import event_log as events_model
from leaf.source.render_checks import rendered

pytestmark = pytest.mark.shifts_unsurveyed


@pytest.mark.parametrize(
    "failure",
    [
        "disconnect",
        "moved",
        "detached",
        "hidden",
    ],
)
def test_a_retired_thread_seat_returns_its_threads_to_core_fallback(
    browser, serve, failure
):
    _exercise_retired_thread_seat(browser, serve, failure, activation="pointer")


def test_a_hidden_thread_seat_continues_the_keyboard_opened_reply(browser, serve):
    """Opening sibling reactions with the keyboard retains the active reply session."""
    _exercise_retired_thread_seat(browser, serve, "hidden", activation="keyboard")


def test_a_moved_thread_outlet_continues_the_pointer_opened_reply(browser, serve):
    """A moved outlet must keep the active reply visible after a sibling press."""
    _exercise_retired_thread_seat(
        browser, serve, "moved", activation="pointer-continuation"
    )


def _exercise_retired_thread_seat(browser, serve, failure, *, activation):
    """A retired or disrupted widget seat cannot keep stale local views or stop the next
    widget.

    Each case is one way a seat stops holding its threads: its widget leaves the page,
    its outlet moves out of the widget or off the page, or the widget unmounts its
    `ThreadSeat`. Its threads fall back to the core surface with the unsent draft, and
    its picker lets go of the keyboard. The healthy widget stands beside it, so its
    updated reply proves reconciliation continues cleanly.
    """
    entry = {
        "description": "A project-supplied thread seat.",
        "attributes": {
            "properties": {
                "source": {"type": "string"},
            },
            "required": ["id"],
        },
        "content": "empty",
        "inputs": {
            "rows": {
                "contract": "text-document",
                "source": "source",
                "property": "value",
            }
        },
        "example": '<lf-test-surface id="surface-example"></lf-test-surface>',
    }
    module = """
import { Component, Effect, Html, Mount, Schema, Stream, UiSchema } from '/vendor/effect-ui.js';
import { defineWidget, Members, MemberSets, widgetProps } from '/runtime/effect-widget.js';
import { ThreadSeat } from '/runtime/threads.js';

const Host = Schema.instanceOf(HTMLElement);
const Message = UiSchema.TaggedEnum({
  SetSeated: { seated: Schema.Boolean },
});

const ReportDrawn = Mount.make(
  'ReportTestSurfaceDrawn',
  { args: { host: Host } },
  (_node, { host }) =>
    Effect.sync(() => {
      host.dispatchEvent(new CustomEvent('drawn', { detail: { value: null } }));
    }).pipe(Effect.as(Component.noop)),
);

const TestSurface = Html.component({
  name: 'TestSurface',
  props: Schema.Struct({
    ...widgetProps,
    host: Host,
    id: Schema.String,
  }),
  model: Schema.Struct({ seated: Schema.Boolean }),
  message: Message,
  reads: { members: { owner: Members, optional: true, report: ({ seated }) => ({ seated }) } },
}).make({
  init: () => ({ seated: true }),
  subscriptions: () => [MemberSets()],
  update: {
    SetSeated: ($, { seated }) => ({ seated }),
  },
  view: (h, model) =>
    h.div
      .style({ display: 'contents' })
      .onMount(ReportDrawn({ host: h.props.host }))
      .children(
        ['first', 'second'].map((key) => {
          const outlet = h.div.key('outlet').class('test-outlet');
          return h.section
            .key(key)
            .attr('data-lf-datum', key)
            .children(
              h.p.key('words').children(`${h.props.id} ${key} datum`),
              model.seated ? outlet.onMount(ThreadSeat({ datum: key })) : outlet,
            );
        }),
      ),
});

defineWidget('lf-test-surface', TestSurface, {
  inputs: (host) => ({ host, id: host.id }),
  members: {
    seated: { set: (seated) => Message.SetSeated({ seated: Boolean(seated) }) },
  },
});
"""
    roots = [f"{index:032x}" for index in range(1, 4)]
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Seat isolation",
                    "<h1>Seat isolation</h1>"
                    '<lf-test-surface id="broken"></lf-test-surface>'
                    '<lf-test-surface id="healthy"></lf-test-surface>',
                ),
                layer_registry={"lf-test-surface": entry},
                layer_widgets={"lf-test-surface.js": module},
                events=[
                    {
                        "id": root,
                        "kind": "comment",
                        "author": "user",
                        "revision": 1,
                        "text": f"Discuss {section} {datum}",
                        "anchor": {"section": section, "datum": datum},
                    }
                    for root, section, datum in zip(
                        roots,
                        ["broken", "broken", "healthy"],
                        ["first", "second", "first"],
                        strict=True,
                    )
                ]
                + [
                    {
                        "id": "surface-reply",
                        "kind": "reply",
                        "author": "agent",
                        "parent": roots[0],
                        "revision": 1,
                        "text": "The first datum deserves a closer look.",
                    }
                ],
            )
        ),
    )
    broken = page.locator("#broken")
    broken_element = broken.element_handle()
    prior_outlets = broken.locator(".test-outlet").element_handles()
    healthy = page.locator("#healthy .lf-page-thread")
    expect(broken.locator(".lf-page-thread")).to_have_count(2)
    expect(healthy).to_contain_text("Discuss healthy first")
    markers = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]')
    expect(markers).to_have_count(0)
    input = broken.locator(".lf-page-thread leaf-text").first
    write(input, "Keep this unsent reply.")
    editing = """async key => {
      const replies = await window.__lfCheckApi();
      return replies.replyIsEditing(replies.readAtom, key);
    }"""
    assert page.evaluate(editing, roots[0])
    retired_words = Finding(
        "words-left-screen",
        values={
            "words": "Keep this unsent reply.",
            "place": input.evaluate("field => window.lfPlace(field)"),
        },
    )
    strip = broken.locator(".lf-react-strip")
    trigger = broken.locator(".lf-react-trigger")
    if activation == "pointer":
        # Exercise retirement of a saved draft separately from active continuations.
        input.press("Escape")
        assert not page.evaluate(editing, roots[0])
    if activation.startswith("pointer"):
        trigger.click()
    else:
        trigger.focus()
        page.keyboard.press("Enter")
    expect(strip.locator(".lf-react-palette:popover-open")).to_have_count(1)
    assert page.evaluate(editing, roots[0]) == (activation != "pointer")
    assert stored_draft_text(page, f"reply:{roots[0]}") == "Keep this unsent reply."

    broken.evaluate(
        """async (widget, phase) => {
          widget.savedOutlets = [...widget.querySelectorAll('.test-outlet')].map(
            (outlet) => [outlet.parentElement, outlet]
          );
          if (phase === 'disconnect') {
            widget.remove();
          } else if (phase === 'hidden') {
            widget.seated = false;
          } else if (phase === 'moved') {
            const main = document.querySelector('main');
            for (const [, outlet] of widget.savedOutlets) main.append(outlet);
            await (await window.__lfCheckApi()).mounted().invalidateDom();
          } else if (phase === 'detached') {
            for (const [, outlet] of widget.savedOutlets) outlet.remove();
            await (await window.__lfCheckApi()).mounted().invalidateDom();
          }
        }""",
        failure,
    )
    rendered(page)
    page.evaluate("lfWordsJudged()")
    if activation == "pointer":
        assert not page.evaluate(editing, roots[0])
        assert page.lf_errors.count(retired_words) == 1, page.lf_errors
        page.lf_errors.remove(retired_words)
    else:
        assert page.evaluate(editing, roots[0])
        assert "Keep this unsent reply." in page.locator(
            "leaf-text:visible"
        ).evaluate_all("fields => fields.map(field => field.value)")
        assert retired_words not in page.lf_errors, page.lf_errors
        page.keyboard.press("Escape")
    assert stored_draft_text(page, f"reply:{roots[0]}") == "Keep this unsent reply."
    if failure != "disconnect":
        expect(broken.locator(".lf-page-thread")).to_have_count(0)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": roots[2],
            "revision": 1,
            "text": "The healthy thread still updates.",
        },
    )
    told(page)
    expect(healthy.get_by_role("button", name="1 new", exact=True)).to_be_visible()
    assert (
        broken_element.evaluate(
            "widget => widget.querySelectorAll('.lf-page-thread').length"
        )
        == 0
    ), "core views survived in a retired or disconnected widget"
    assert [
        outlet.evaluate("node => node.childElementCount") for outlet in prior_outlets
    ] == [
        0,
        0,
    ], "old core views survived in moved, detached, or retired outlets"
    # A removed picker must release the keyboard, not accept a reaction on its
    # now-invisible target.
    page.keyboard.press("1")
    page.keyboard.press("c")
    expect(page.locator('.lf-fp-field leaf-text[name="comment"]')).to_be_focused()
    round_trip(page)
    assert not [
        event
        for event in events_model.read_events(serve.page_dir)
        if event.get("emoji")
    ]
    page.keyboard.press("Escape")
    expect(panel_field(page)).not_to_be_focused()
    no_view = page.locator(f"{PANEL}[data-lf-open]")
    expect(no_view).to_have_count(0)
    if failure == "disconnect":
        expect(markers).to_have_count(0)
        fallback = open_panel_thread(page, roots[0])
        reply = panel_field(page)
    else:
        expect(markers).to_have_count(2)
        comment_note(page, "#broken").press("Enter")
        fallback = page.locator(
            f'.lf-margin-preview .lf-page-thread[data-lf-thread="{roots[0]}"]'
        )
        reply = fallback.locator("leaf-text")
        expect(no_view).to_have_count(0)
    expect(fallback).to_be_visible()
    expect(fallback).to_contain_text("Discuss broken")
    expect(reply).to_have_js_property("value", "Keep this unsent reply.")
    if failure != "disconnect":
        page.keyboard.press("Escape")
        broken.evaluate(
            """(widget, phase) => {
              if (phase === 'hidden') {
                widget.seated = true;
              } else {
                for (const [row, outlet] of widget.savedOutlets)
                  if (outlet.parentElement !== row) row.append(outlet);
              }
            }""",
            failure,
        )
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "agent",
                "parent": roots[2],
                "revision": 1,
                "text": "A later reading retries the repaired seat.",
            },
        )
        told(page)
        expect_preview_words(
            healthy.get_by_role("button", name="2 new", exact=True), "2 new replies"
        )
        expect(broken.locator(".lf-page-thread")).to_have_count(2)
        expect(broken.locator(".lf-page-thread leaf-text").first).to_have_js_property(
            "value", "Keep this unsent reply."
        )
        expect(markers).to_have_count(0)


def test_a_thread_surface_without_an_id_reports_its_failure(browser, serve):
    """A thread names its widget by id, so an instance without one can seat no thread
    and open no comment box. The page reports that as the widget's own failure once the
    instance mounts `ThreadSeat`, which `page check` shows without a press. Its
    `commentable` reading stays false, so the Comment control never shows, and the
    instance beside it, which has an id, opens its box."""
    entry = {
        "description": "A card that seats the threads about it.",
        "attributes": {"properties": {}},
        "example": '<lf-test-card id="card-example">A card.</lf-test-card>',
    }
    module = """
import { Html, Schema, UiSchema } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps } from '/runtime/effect-widget.js';
import { ComposeThread, ThreadSeat, readThreads } from '/runtime/threads.js';
import { actionPress, offerAttributes } from '/runtime/lib/controls.js';

const Message = UiSchema.TaggedEnum({
  PressedComment: {},
});

const TestCard = Html.component({
  name: 'TestCard',
  props: Schema.Struct({
    ...widgetProps,
    commentable: Schema.Boolean,
  }),
  model: Schema.Struct({}),
  message: Message,
}).make({
  init: () => ({}),
  update: {
    PressedComment: ($) => $.run(ComposeThread.make({})),
  },
  view: (h) =>
    h.div.style({ display: 'contents' }).children(
      h.div
        .key('threads')
        .attrs(offerAttributes('div', 'lf-test-threads'))
        .onMount(ThreadSeat({})),
      actionPress(h, 'symbol', 'lf-test-comment', undefined, {
        action: 'comment',
      })
        .key('comment')
        .attr('hidden', h.props.commentable ? undefined : '')
        .on('click', Message.PressedComment()),
    ),
});

defineWidget('lf-test-card', TestCard, {
  inputs: (host, { get }) => ({ commentable: readThreads(get, host).commentable }),
});
"""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Cards",
                '<h1 id="title">Cards</h1>'
                '<lf-test-card id="named">A card with an id.</lf-test-card>'
                "<lf-test-card>A card without one.</lf-test-card>",
            ),
            layer_registry={"lf-test-card": entry},
            layer_widgets={"lf-test-card.js": module},
        ),
    )
    said = (
        "<lf-test-card> failed: a widget that shows threads needs an id on each"
        " instance, and this one has none"
    )
    logged = wait_for(
        lambda: [
            event["text"]
            for event in events_model.read_events(serve.page_dir)
            if event["kind"] == "error"
        ],
        bool,
        failure="the surface without an id reached the log as no error",
    )
    consume_browser_errors(page, said)
    assert len(logged) == 1 and logged[0].startswith(said), logged
    expect(page.locator("lf-test-card:not([id]) .lf-test-comment")).to_be_hidden()
    named = page.locator("#named")
    named.locator(".lf-test-comment").click()
    expect(named.locator(".lf-test-threads .lf-fab-input")).to_be_focused()


def test_a_component_that_mounts_its_seat_after_it_draws_seats_its_threads(
    browser, serve
):
    """An Effect UI component mounts `ThreadSeat` after its first draw, as one that waits
    on its own drawing does. Until then its thread has a marker in the margin; once
    mounted, the thread stands in the outlet the component drew."""
    entry = {
        "description": "A seat that offers its threads an outlet once ready.",
        "attributes": {"properties": {}, "required": ["id"]},
        "content": "empty",
        "example": '<lf-test-seat id="seat-example"></lf-test-seat>',
    }
    module = """
import { Html, Schema, UiSchema } from '/vendor/effect-ui.js';
import { defineWidget, Members, MemberSets, widgetProps } from '/runtime/effect-widget.js';
import { ThreadSeat } from '/runtime/threads.js';

const Message = UiSchema.TaggedEnum({
  SetSeated: { seated: Schema.Boolean },
});

const Seat = Html.component({
  name: 'Seat',
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ seated: Schema.Boolean }),
  message: Message,
  reads: { members: { owner: Members, optional: true, report: ({ seated }) => ({ seated }) } },
}).make({
  init: () => ({ seated: false }),
  subscriptions: () => [MemberSets()],
  update: {
    SetSeated: ($, { seated }) => ({ seated }),
  },
  view: (h, model) => {
    const outlet = h.div.key('outlet').class('test-outlet');
    return model.seated ? outlet.onMount(ThreadSeat({})) : outlet;
  },
});

defineWidget('lf-test-seat', Seat, {
  members: {
    seated: { set: (seated) => Message.SetSeated({ seated: Boolean(seated) }) },
  },
});
"""
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Seats",
                    '<h1 id="title">Seats</h1><lf-test-seat id="seat"></lf-test-seat>',
                ),
                layer_registry={"lf-test-seat": entry},
                layer_widgets={"lf-test-seat.js": module},
                events=[
                    {
                        "id": f"{1:032x}",
                        "kind": "comment",
                        "author": "user",
                        "revision": 1,
                        "text": "Seat this thread here.",
                        "anchor": {"section": "seat"},
                    }
                ],
            )
        ),
    )
    outlet = page.locator("#seat .test-outlet")
    markers = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]')
    expect(markers).to_have_count(1)
    expect(outlet.locator(".lf-page-thread")).to_have_count(0)
    page.evaluate("() => { document.querySelector('#seat').seated = true; }")
    expect(outlet.locator(".lf-page-thread")).to_contain_text("Seat this thread here.")
    expect(markers).to_have_count(0)


def test_moving_a_datum_seat_keeps_the_active_composer_focus_and_caret(browser, serve):
    """Moving a datum's `ThreadSeat` to another outlet inside the same widget keeps the
    seated thread and the active comment box's focus, words, and selection."""
    entry = {
        "description": "An exact datum seat.",
        "attributes": {
            "properties": {
                "source": {"type": "string"},
            },
            "required": ["id"],
        },
        "content": "empty",
        "inputs": {
            "rows": {
                "contract": "text-document",
                "source": "source",
                "property": "value",
            }
        },
        "example": '<lf-test-seat id="seat"></lf-test-seat>',
    }
    module = """
import { Component, Effect, Html, Mount, Schema, UiSchema } from '/vendor/effect-ui.js';
import { defineWidget, Members, MemberSets, widgetProps } from '/runtime/effect-widget.js';
import { ComposeThread, ThreadSeat } from '/runtime/threads.js';

const Host = Schema.instanceOf(HTMLElement);
const Message = UiSchema.TaggedEnum({
  SetSide: { side: Schema.NullOr(Schema.Literals(['a', 'b'])) },
  Compose: {},
});

const ReportDrawn = Mount.make(
  'ReportMoveSeatDrawn',
  { args: { host: Host } },
  (_node, { host }) =>
    Effect.sync(() => {
      host.dispatchEvent(new CustomEvent('drawn', { detail: { value: null } }));
    }).pipe(Effect.as(Component.noop)),
);

const MoveSeat = Html.component({
  name: 'MoveSeat',
  props: Schema.Struct({ ...widgetProps, host: Host }),
  model: Schema.Struct({ side: Schema.NullOr(Schema.Literals(['a', 'b'])) }),
  message: Message,
  reads: { members: { owner: Members, optional: true, report: ({ side }) => ({ side }) } },
}).make({
  init: () => ({ side: 'a' }),
  subscriptions: () => [MemberSets()],
  update: {
    SetSide: ($, { side }) => ({ side }),
    Compose: ($) => $.run(ComposeThread.make({ datum: 'row' })),
  },
  view: (h, model) =>
    h.section
      .attr('data-lf-datum', 'row')
      .style({ display: 'block', height: '360px', overflow: 'auto' })
      .onMount(ReportDrawn({ host: h.props.host }))
      .children(
        h.p.key('label').children('Source row'),
        h.button.key('open').class('open-compose').on('click', Message.Compose()).children('Comment'),
        ...(['a', 'b']).map((name) => {
          const box = h.div.key(`seat-${name}`).attr('data-seat', name);
          return model.side === name ? box.onMount(ThreadSeat({ datum: 'row' })) : box;
        }),
      ),
});

defineWidget('lf-test-seat', MoveSeat, {
  inputs: (host) => ({ host }),
  members: {
    side: { set: (side) => Message.SetSide({ side }) },
  },
});
"""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Seat handoff",
                '<h1>Seat handoff</h1><lf-test-seat id="seat"></lf-test-seat>',
            ),
            layer_registry={"lf-test-seat": entry},
            layer_widgets={"lf-test-seat.js": module},
            events=[
                {
                    "id": f"{1:032x}",
                    "kind": "comment",
                    "author": "user",
                    "revision": 1,
                    "text": "Widget thread",
                    "anchor": {"section": "seat", "datum": "row"},
                }
            ],
        ),
    )
    expect(page.locator("[data-seat=a] .lf-page-thread")).to_have_count(1)
    page.locator("#seat .open-compose").click()
    editor = page.locator(".lf-fab-input")
    expect(editor).to_be_focused()
    write(editor, "Keep this typing place.")
    editor.press("ArrowLeft")
    editor.press("Shift+ArrowLeft")
    before = editor.evaluate(
        "(field)=>[field.selectionStart,field.selectionEnd,field.selectionDirection]"
    )
    assert (
        page.evaluate(
            "document.querySelector('.lf-fab-bar').parentElement.dataset.seat"
        )
        == "a"
    )
    page.evaluate("() => { document.querySelector('#seat').side = 'b'; }")
    expect(page.locator("[data-seat=b] .lf-page-thread")).to_have_count(1)
    expect(page.locator("[data-seat=a] .lf-page-thread")).to_have_count(0)
    expect(editor).to_be_focused()
    assert (
        editor.evaluate(
            "(field)=>[field.selectionStart,field.selectionEnd,field.selectionDirection]"
        )
        == before
    )
    assert (
        page.evaluate(
            "document.querySelector('.lf-fab-bar').parentElement.dataset.seat"
        )
        == "b"
    )
    assert page.evaluate(
        "document.querySelector('[data-seat=b]').hasAttribute('data-lf-thread-surface')"
    )
    assert not page.evaluate(
        "document.querySelector('[data-seat=a]').hasAttribute('data-lf-thread-surface')"
    )
