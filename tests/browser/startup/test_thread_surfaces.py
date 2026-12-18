"""Threads a widget seats inline (`ThreadCards` in `/runtime/threads.js`): fallback when
a seat retires, an outlet a script moves or takes away, late seat mounting, unaddressed
widgets, and moving a datum seat while composing."""

import pytest
from in_page import aims
from interact_support import append_carried_log_record, wait_for
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_cases_layout import SHOT_SRC, SHOTS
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

from browser.test_render_check import aim_selectors, under_a_finger
from browser.threads import open_panel_thread
from leaf.base.findings import Finding
from leaf.log import event_log as events_model
from leaf.source.render_probes import SERVED_TIMEOUT_MS, rendered

pytestmark = pytest.mark.shifts_unsurveyed


@pytest.mark.parametrize("failure", ["disconnect", "hidden"])
def test_a_retired_thread_seat_returns_its_threads_to_core_fallback(
    browser, serve, failure
):
    _exercise_retired_thread_seat(browser, serve, failure, activation="pointer")


def test_a_hidden_thread_seat_continues_the_keyboard_opened_reply(browser, serve):
    """Opening sibling reactions with the keyboard retains the active reply session."""
    _exercise_retired_thread_seat(browser, serve, "hidden", activation="keyboard")


# A page script that moves or takes away an outlet a widget's view drew, while the
# widget stays mounted, leaves the outlet offered: Leaf serves what its views draw
# (records/thread/outlets.js), so it goes on drawing the thread where the outlet went,
# and draws it nowhere on the page once the outlet has gone. What the user relies on
# holds either way: the reply they write carries on, and the thread opens from Threads
# with their draft.


def test_a_moved_thread_outlet_continues_the_pointer_opened_reply(browser, serve):
    """A reply opened by a pointer, in an outlet a script moves, carries on with the
    words typed in it."""
    page, roots, broken = _open_seat_page(browser, serve)
    input = broken.locator(".lf-page-thread leaf-text").first
    write(input, "Keep this unsent reply.")
    broken.locator(".lf-react-trigger").first.click()
    broken.evaluate(
        """async widget => {
          const main = document.querySelector('main');
          for (const outlet of widget.querySelectorAll('.test-outlet')) main.append(outlet);
          await (await window.__lfCheckApi()).presentDocument();
        }"""
    )
    rendered(page)
    page.evaluate("lfWordsJudged()")
    assert page.evaluate(EDITING, roots[0])
    assert "Keep this unsent reply." in page.locator("leaf-text:visible").evaluate_all(
        "fields => fields.map(field => field.value)"
    )
    assert not [
        error
        for error in page.lf_errors
        if getattr(error, "code", None) == "words-left-screen"
    ], page.lf_errors
    assert stored_draft_text(page, f"reply:{roots[0]}") == "Keep this unsent reply."


def test_a_thread_whose_outlet_a_script_took_away_opens_from_threads_with_its_draft(
    browser, serve
):
    """A thread whose outlet a script removed opens from Threads in the panel, with the
    reply the user put away in its box."""
    page, roots, broken = _open_seat_page(browser, serve)
    input = broken.locator(".lf-page-thread leaf-text").first
    write(input, "Keep this unsent reply.")
    input.press("Escape")
    # The box holding the put-away words leaves the screen with the outlet, by no key
    # or press of the user's, which the watch of typed words reports once.
    gone = Finding(
        "words-left-screen",
        values={
            "words": "Keep this unsent reply.",
            "place": input.evaluate("field => window.lfPlace(field)"),
        },
    )
    broken.evaluate(
        """async widget => {
          for (const outlet of widget.querySelectorAll('.test-outlet')) outlet.remove();
          await (await window.__lfCheckApi()).presentDocument();
        }"""
    )
    rendered(page)
    page.evaluate("lfWordsJudged()")
    assert page.lf_errors.count(gone) == 1, page.lf_errors
    page.lf_errors.remove(gone)
    fallback = open_panel_thread(page, roots[0])
    expect(fallback).to_contain_text("Discuss broken")
    expect(panel_field(page)).to_have_js_property("value", "Keep this unsent reply.")


EDITING = """async key => {
  const replies = await window.__lfCheckApi();
  return replies.replyIsEditing(replies.readAtom, key);
}"""


def _open_seat_page(browser, serve):
    """A page of two widgets that seat the threads about their datums, `#broken` holding
    two threads, the first answered, and `#healthy` one, each drawn in its outlets:
    the page, the threads' roots, and `#broken`."""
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
import { Effect, Html, Mount, Queue, Schema, Stream, UiSchema } from '/vendor/effect-ui.js';
import { datumMarks, defineWidget, widgetProps, drawRoot } from '/runtime/effect-widget.js';
import { ThreadCards } from '/runtime/threads.js';

const Message = UiSchema.TaggedEnum({
  SetSeated: { seated: Schema.Boolean },
});

const SurfaceControl = Mount.makeStream(
  'TestSurfaceControl',
  { args: {} },
  (node) =>
    Stream.callback((queue) =>
      Effect.gen(function* () {
        const host = node.closest('lf-test-surface');
        if (!host) return;
        Object.defineProperty(host, 'seated', {
          configurable: true,
          set(seated) {
            Queue.offerUnsafe(queue, Message.SetSeated({ seated: Boolean(seated) }));
          },
        });
        yield* Effect.addFinalizer(() => Effect.sync(() => { delete host.seated; }));
      }),
    ),
);

const TestSurface = Html.component({
  name: 'TestSurface',
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ seated: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ seated: true }),
  update: {
    SetSeated: ($, { seated }) => ({ seated }),
  },
  view: (h, model) =>
    drawRoot(h, (root) => root.children(h.div
      .style({ display: 'contents' })
      .onMount(SurfaceControl({}))
      .children(
        ['first', 'second'].map((key) =>
          h.section
            .key(key)
            .attrs(datumMarks(key, null))
            .children(
              h.p.key('words').children(`${h.props.id ?? ''} ${key} datum`),
              model.seated
                ? ThreadCards(h, { key: `cards-${key}`, props: { datum: key, class: 'test-outlet' } })
                : null,
            ),
        ),
      ))),
});

export default defineWidget('lf-test-surface', TestSurface);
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
                        "anchor": {"element": section, "datum": datum},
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
    expect(broken.locator(".lf-page-thread")).to_have_count(2)
    expect(page.locator("#healthy .lf-page-thread")).to_contain_text(
        "Discuss healthy first"
    )
    return page, roots, broken


def _exercise_retired_thread_seat(browser, serve, failure, *, activation):
    """A retired widget seat cannot keep stale local views or stop the next widget.

    Each case is one way a seat stops holding its threads: its widget leaves the page,
    or its view stops drawing its outlets. Its threads fall back to the core surface with
    the unsent draft, and its picker lets go of the keyboard. The healthy widget stands
    beside it, so its updated reply proves reconciliation continues cleanly.
    """
    page, roots, broken = _open_seat_page(browser, serve)
    broken_element = broken.element_handle()
    prior_outlets = broken.locator(".test-outlet").element_handles()
    healthy = page.locator("#healthy .lf-page-thread")
    markers = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]')
    expect(markers).to_have_count(0)
    input = broken.locator(".lf-page-thread leaf-text").first
    write(input, "Keep this unsent reply.")
    editing = EDITING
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
    expect(strip.locator(".lf-react-palette")).to_have_count(1)
    assert page.evaluate(editing, roots[0]) == (activation != "pointer")
    assert stored_draft_text(page, f"reply:{roots[0]}") == "Keep this unsent reply."

    broken.evaluate(
        """(widget, phase) => {
          if (phase === 'disconnect') widget.remove();
          else widget.seated = false;
        }""",
        failure,
    )
    rendered(page)
    page.evaluate("lfWordsJudged()")
    if activation == "pointer" and failure == "disconnect":
        assert not page.evaluate(editing, roots[0])
        assert page.lf_errors.count(retired_words) == 1, page.lf_errors
        page.lf_errors.remove(retired_words)
    elif activation == "pointer":
        # The user stood on the thread as its outlet went, so they go on with it where
        # it stands now, its margin card, which shows the draft
        # (records/thread/destination.js, `seatWork`).
        assert not page.evaluate(editing, roots[0])
        assert retired_words not in page.lf_errors, page.lf_errors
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
    assert not [
        outlet
        for outlet in prior_outlets
        if outlet.evaluate("node => node.isConnected")
    ], "retired outlets stayed on the page"
    # A removed picker must release the keyboard, not accept a reaction on its
    # now-invisible target.
    page.keyboard.press("1")
    page.keyboard.press("c")
    if failure == "disconnect" or activation == "keyboard":
        # No card stands, the keyboard's Escape having put away the one the user was
        # carried to, and news in another thread opens no box: `c` comments on the
        # page.
        expect(page.locator('.lf-fp-field leaf-text[name="comment"]')).to_be_focused()
    else:
        # `c` replies in the thread the margin card the user was carried to shows.
        expect(
            page.locator(
                f'.lf-margin-preview .lf-page-thread[data-lf-thread="{roots[0]}"] '
                "leaf-text"
            )
        ).to_be_focused()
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
        broken.evaluate("widget => { widget.seated = true; }")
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
    instance draws `ThreadCards`, which `page check` shows without a press. Its
    `commentable` reading stays false, so the Comment control never shows, and the
    instance beside it, which has an id, opens its box."""
    entry = {
        "description": "A card that seats the threads about it.",
        "attributes": {"properties": {}},
        "example": '<lf-test-card id="card-example">A card.</lf-test-card>',
    }
    module = """
import { Atom, Html, Schema, UiAtom, UiSchema } from '/vendor/effect-ui.js';
import { defineWidget, drawAuthored, widgetProps, drawRoot } from '/runtime/effect-widget.js';
import { ComposeThread, ThreadCards, readThreads } from '/runtime/threads.js';
import { actionPress, offerAttributes } from '/runtime/lib/controls.js';

const CardCommentable = UiAtom.family(
  Atom.family((id) =>
    Atom.make((get) => (id ? Boolean(readThreads(get, id).commentable) : false)),
  ),
  { name: 'TestCard.commentable' },
);

const Message = UiSchema.TaggedEnum({
  PressedComment: {},
});

const TestCard = Html.component({
  name: 'TestCard',
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({}),
  message: Message,
  reads: {
    commentable: {
      provider: CardCommentable,
      select: (_model, props) => props.id ?? '',
    },
  },
}).make({
  init: () => ({}),
  update: {
    PressedComment: ($) => $.run(ComposeThread.make({})),
  },
  view: (h) =>
    drawRoot(h, (root) => root.children(h.div.style({ display: 'contents' }).children(
      drawAuthored(h, h.props.children ?? []),
      h.div
        .key('threads')
        .attrs(offerAttributes('div', 'lf-test-threads'))
        .children(ThreadCards(h, { key: 'cards', props: {} })),
      actionPress(
        h,
        'symbol',
        'lf-test-comment',
        undefined,
        { key: 'comment', action: 'comment' },
        (press) =>
          press
            .attr('hidden', h.reads.commentable ? undefined : '')
            .on('click', Message.PressedComment()),
      ),
    ))),
});

export default defineWidget('lf-test-card', TestCard);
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
        " element, and this one has none"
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
    expect(named.locator(".lf-test-threads .lf-response-control")).to_be_focused()


def test_a_component_that_mounts_its_seat_after_it_draws_seats_its_threads(
    browser, serve
):
    """An Effect UI component draws `ThreadCards` after its first draw, as one that waits
    on its own drawing does. Until then its thread has a marker in the margin; once
    mounted, the thread stands in the outlet the component drew."""
    entry = {
        "description": "A seat that offers its threads an outlet once ready.",
        "attributes": {"properties": {}, "required": ["id"]},
        "content": "empty",
        "example": '<lf-test-seat id="seat-example"></lf-test-seat>',
    }
    module = """
import { Effect, Html, Mount, Queue, Schema, Stream, UiSchema } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps, drawRoot } from '/runtime/effect-widget.js';
import { ThreadCards } from '/runtime/threads.js';

const Message = UiSchema.TaggedEnum({
  SetSeated: { seated: Schema.Boolean },
});

const SeatControl = Mount.makeStream('test/SeatControl', { args: {} }, (node) =>
  Stream.callback((queue) =>
    Effect.gen(function* () {
      const host = node.closest('lf-test-seat');
      if (!host) return;
      Object.defineProperty(host, 'seated', {
        configurable: true,
        set(seated) {
          Queue.offerUnsafe(queue, Message.SetSeated({ seated: Boolean(seated) }));
        },
      });
      yield* Effect.addFinalizer(() => Effect.sync(() => { delete host.seated; }));
    }),
  ),
);

const Seat = Html.component({
  name: 'Seat',
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ seated: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ seated: false }),
  update: {
    SetSeated: ($, { seated }) => ({ seated }),
  },
  view: (h, model) =>
    drawRoot(h, (root) => root.children(h.div
      .key('outlet')
      .class('test-outlet')
      .onMount(SeatControl({}))
      .children(model.seated ? ThreadCards(h, { key: 'cards', props: {} }) : null))),
});

export default defineWidget('lf-test-seat', Seat);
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
                        "anchor": {"element": "seat"},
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


def test_moving_a_datum_seat_keeps_the_active_anchored_comment_box_focus_and_caret(
    browser, serve
):
    """Moving a datum's `ThreadCards` to another outlet inside the same widget keeps the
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
import { Effect, Html, Mount, Queue, Schema, Stream, UiSchema } from '/vendor/effect-ui.js';
import { datumMarks, defineWidget, widgetProps, drawRoot } from '/runtime/effect-widget.js';
import { ComposeThread, ThreadCards } from '/runtime/threads.js';

const Message = UiSchema.TaggedEnum({
  SetSide: { side: Schema.NullOr(Schema.Literals(['a', 'b'])) },
  Compose: {},
});

const MoveSeatControl = Mount.makeStream('MoveSeatControl', { args: {} }, (node) =>
  Stream.callback((queue) =>
    Effect.gen(function* () {
      const host = node.closest('lf-test-seat');
      if (!host) return;
      Object.defineProperty(host, 'side', {
        configurable: true,
        set(side) {
          Queue.offerUnsafe(queue, Message.SetSide({ side }));
        },
      });
      yield* Effect.addFinalizer(() => Effect.sync(() => { delete host.side; }));
    }),
  ),
);

const MoveSeat = Html.component({
  name: 'MoveSeat',
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ side: Schema.NullOr(Schema.Literals(['a', 'b'])) }),
  message: Message,
}).make({
  init: () => ({ side: 'a' }),
  update: {
    SetSide: ($, { side }) => ({ side }),
    Compose: ($) => $.run(ComposeThread.make({ datum: 'row' })),
  },
  view: (h, model) =>
    drawRoot(h, (root) => root.children(h.section
      .attrs(datumMarks('row', null))
      .style({ display: 'block', height: '360px', overflow: 'auto' })
      .onMount(MoveSeatControl({}))
      .children(
        h.p.key('label').children('Source row'),
        h.button.key('open').class('open-compose').on('click', Message.Compose()).children('Comment'),
        ...(['a', 'b']).map((name) =>
          h.div
            .key(`seat-${name}`)
            .attr('data-seat', name)
            .children(
              model.side === name ? ThreadCards(h, { key: `cards-${name}`, props: { datum: 'row' } }) : null,
            ),
        ),
      ))),
});

export default defineWidget('lf-test-seat', MoveSeat);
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
                    "anchor": {"element": "seat", "datum": "row"},
                }
            ],
        ),
    )
    expect(page.locator("[data-seat=a] .lf-page-thread")).to_have_count(1)
    page.locator("#seat .open-compose").click()
    editor = page.locator(".lf-response-control")
    expect(editor).to_be_focused()
    write(editor, "Keep this typing place.")
    editor.press("ArrowLeft")
    editor.press("Shift+ArrowLeft")
    before = editor.evaluate(
        "(field)=>[field.selectionStart,field.selectionEnd,field.selectionDirection]"
    )
    assert (
        page.evaluate(
            "document.querySelector('.lf-anchored-comment-box').closest('[data-seat]').dataset.seat"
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
            "document.querySelector('.lf-anchored-comment-box').closest('[data-seat]').dataset.seat"
        )
        == "b"
    )
    assert page.evaluate(
        "document.querySelector('[data-seat=b] [data-lf-thread-surface]') !== null"
    )
    assert not page.evaluate(
        "document.querySelector('[data-seat=a] [data-lf-thread-surface]') !== null"
    )


def test_widget_comment_buttons_and_targeted_compose_open_anchored_anchored_comment_box(
    browser, serve
):
    """Clicking `lf-group`'s always-visible top-right Comment button or `lf-shot`'s
    toolbar Comment button each open the anchored comment box anchored to the widget; long
    `lf-group` headings wrap clear of the corner button, compact headings expand so the
    toolbar centers inside the heading and clears the next block (leaving tall headings,
    `<hgroup>` margin collapse, and control-less groups untouched), and wide-reach groups
    keep it at the reading-column edge."""
    before, after = SHOT_SRC["before"], SHOT_SRC["after"]
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Comment buttons",
                f"""<h1>Comment buttons</h1>
                <lf-group id="ship-q">
                  <h2>Ship the fix after checking every recording, focus return, and long heading wrap?</h2>
                  <p id="ship-p1">Both recordings preserve focus.</p>
                  <p id="ship-p2">The regression test covers Escape and outside presses.</p>
                  <pre>{"x" * 120}</pre>
                </lf-group>
                <lf-group id="avail-q">
                  <h2>Available-width group</h2>
                  <div data-width="available">Full width strip.</div>
                </lf-group>
                <lf-group id="compact-q">
                  <h2 class="compact">Compact heading</h2>
                  <p class="compact-body">{"Long prose reaching past the toolbar. " * 4}</p>
                </lf-group>
                <lf-group id="padded-q">
                  <h2 class="compact compact-padded">Padded compact heading</h2>
                  <p class="compact-body">Body below a bordered compact heading.</p>
                </lf-group>
                <lf-group id="compact-hg">
                  <hgroup><h4 class="compact">Compact hgroup</h4></hgroup>
                  <p class="compact-body">{"Long prose reaching past the toolbar. " * 4}</p>
                </lf-group>
                <lf-group id="tall-hg">
                  <hgroup><p>Eyebrow</p><h2>Multi-line hgroup</h2></hgroup>
                  <p>Body with default top margin.</p>
                </lf-group>
                <lf-group id="empty-hg" label="Eyebrow only">
                  <hgroup><p class="compact">Eyebrow without heading</p></hgroup>
                  <p class="compact-body">No controls without a heading descendant.</p>
                </lf-group>
                <lf-shot id="shot-compare" before="{before}" after="{after}" alt="the rail"></lf-shot>""",
                head="""<style>
                  .compact { margin: 0; font-size: 0.84rem; line-height: 1.2; }
                  .compact-padded { padding-block: 4px; border-bottom: 1px solid var(--lf-border); }
                  .compact-body { margin: 0; font-size: 0.74rem; line-height: 1.32; }
                </style>""",
            ),
            media={SHOT_SRC[name]: data for name, data in SHOTS.items()},
        ),
    )

    def composing_section():
        return page.evaluate("""async () => {
          const { readThreads } = await window.__lfThreadsApi();
          const { readAtom } = await window.__lfWidgetApi();
          return readThreads(readAtom).composing?.anchor?.element ?? null;
        }""")

    editor = page.locator(".lf-response-control")

    # 1. lf-group's Comment button is visible at rest, stays inside the reading column
    #    on wide-reach groups, wraps long headings clear of it, and opens on #ship-q.
    group_btn = page.locator("#ship-q > .lf-group-controls > .lf-group-comment")
    expect(group_btn).to_be_visible()
    expect(group_btn).to_have_css("opacity", "1")
    geom = page.evaluate("""() => {
      const h2 = document.querySelector("#ship-q > h2");
      const btn = document.querySelector("#ship-q > .lf-group-controls > .lf-group-comment");
      const range = document.createRange();
      range.selectNodeContents(h2);
      const b = btn.getBoundingClientRect();
      const lines = [...range.getClientRects()].map((r) => ({
        left: r.left, right: r.right, top: r.top, bottom: r.bottom,
      }));
      return {
        reach: document.getElementById("ship-q").getAttribute("data-lf-reach"),
        h2Right: h2.getBoundingClientRect().right,
        btn: { left: b.left, right: b.right, top: b.top, bottom: b.bottom },
        lines,
      };
    }""")
    assert geom["btn"]["right"] <= geom["h2Right"] + 1, geom
    for line in geom["lines"]:
        overlaps = (
            line["left"] < geom["btn"]["right"]
            and geom["btn"]["left"] < line["right"]
            and line["top"] < geom["btn"]["bottom"]
            and geom["btn"]["top"] < line["bottom"]
        )
        assert not overlaps, (line, geom["btn"])
    # Hovering the opening heading still reveals its link control without disturbing the
    # group's anchored Comment mark (block-controls merges anchor names).
    page.locator("#ship-q > h2").hover()
    expect(page.get_by_role("button", name="Copy link to section")).to_be_visible()
    after_hover = page.evaluate("""() => {
      const h2 = document.querySelector("#ship-q > h2").getBoundingClientRect();
      const b = document.querySelector("#ship-q > .lf-group-controls > .lf-group-comment").getBoundingClientRect();
      return { h2Right: h2.right, btnRight: b.right, btnTop: b.top, h2Top: h2.top };
    }""")
    assert abs(after_hover["btnRight"] - geom["btn"]["right"]) <= 1, (after_hover, geom)
    assert abs(after_hover["btnTop"] - geom["btn"]["top"]) <= 1, (after_hover, geom)
    # Available-width reach keeps the Comment mark at the opening heading's edge too.
    avail = page.evaluate("""() => {
      const g = document.getElementById("avail-q");
      const h2 = g.querySelector("h2").getBoundingClientRect();
      const b = g.querySelector(".lf-group-comment").getBoundingClientRect();
      return {
        reach: g.getAttribute("data-lf-reach"),
        h2Right: h2.right,
        btnRight: b.right,
        btnLeft: b.left,
        h2Left: h2.left,
      };
    }""")
    assert avail["reach"] == "available", avail
    assert (
        avail["h2Left"] < avail["btnLeft"] and avail["btnRight"] <= avail["h2Right"] + 1
    ), avail
    group_btn.click()
    expect(editor).to_be_focused()
    assert composing_section() == "ship-q"
    editor.press("Escape")
    expect(editor).not_to_be_focused()

    # 2. Clicking lf-shot's toolbar Comment button opens on #shot-compare.
    shot_btn = page.locator("#shot-compare .lf-shot-comment")
    expect(shot_btn).to_be_visible()
    shot_btn.click()
    expect(editor).to_be_focused()
    assert composing_section() == "shot-compare"
    editor.press("Escape")
    expect(editor).not_to_be_focused()

    # 3. Multi-paragraph text selection inside upgraded lf-group stays attached (`verbatim`).
    page.evaluate("""() => {
      const p1 = document.getElementById("ship-p1").firstChild;
      const p2 = document.getElementById("ship-p2").firstChild;
      const range = document.createRange();
      range.setStart(p1, 5);
      range.setEnd(p2, 14);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }""")
    page.keyboard.press("c")
    expect(editor).to_be_focused()
    anchor = page.evaluate("""async () => {
      const { readThreads } = await window.__lfThreadsApi();
      const { readAtom } = await window.__lfWidgetApi();
      return readThreads(readAtom).composing?.anchor ?? null;
    }""")
    assert anchor and anchor.get("element") == "ship-q", anchor
    assert not anchor.get("detached"), anchor
    assert "recordings" in (anchor.get("quote") or ""), anchor
    assert "regression" in (anchor.get("quote") or ""), anchor
    editor.press("Escape")

    # 4. Compact opening headings keep `.lf-group-controls` inside the heading box,
    #    centered on single-line headings, and clear of the following paragraph without
    #    stretching tall headings, breaking `<hgroup>` margin collapse, or sizing
    #    control-less groups.
    clearance = page.evaluate("""() => {
      const rect = (s) => document.querySelector(s).getBoundingClientRect();
      const firstLine = (el) => {
        const r = document.createRange();
        r.selectNodeContents(el);
        return [...r.getClientRects()].find((x) => x.width > 0 && x.height > 0);
      };
      const read = (id) => {
        const h = document.getElementById(id).firstElementChild;
        const p = h.nextElementSibling;
        const hr = h.getBoundingClientRect();
        const br = document.querySelector(`#${id} > .lf-group-controls`)?.getBoundingClientRect();
        return {
          hTop: hr.top,
          hBottom: hr.bottom,
          pTop: p.getBoundingClientRect().top,
          pLineRight: firstLine(p).right,
          bar: br ? { top: br.top, bottom: br.bottom, left: br.left } : null,
        };
      };
      const hl = firstLine(document.querySelector("#compact-q > h2"));
      return {
        compact: read("compact-q"),
        compactHg: read("compact-hg"),
        compactLineMid: (hl.top + hl.bottom) / 2,
        paddedHeight: rect("#padded-q > h2").height,
        emptyHg: {
          hasBar: document.querySelector("#empty-hg > .lf-group-controls") !== null,
          height: rect("#empty-hg > hgroup").height,
        },
        tallH2Height: rect("#avail-q > h2").height,
        tallHgGap: rect("#tall-hg > p").top - rect("#tall-hg hgroup > h2").bottom,
      };
    }""")
    for key in ("compact", "compactHg"):
        item = clearance[key]
        assert item["bar"] is not None, (key, clearance)
        # Prove the first line runs horizontally into the toolbar column so the vertical check bites.
        assert item["pLineRight"] > item["bar"]["left"], (key, item)
        assert item["bar"]["top"] >= item["hTop"] - 0.5, (key, item)
        assert item["bar"]["bottom"] <= min(item["hBottom"], item["pTop"]) + 0.5, (
            key,
            item,
        )
    bar_mid = (
        clearance["compact"]["bar"]["top"] + clearance["compact"]["bar"]["bottom"]
    ) / 2
    assert abs(bar_mid - clearance["compactLineMid"]) <= 1.5, clearance
    # `box-sizing: border-box` keeps a padded/bordered compact heading at the same floor.
    compact_h = clearance["compact"]["hBottom"] - clearance["compact"]["hTop"]
    assert clearance["paddedHeight"] == pytest.approx(compact_h, abs=0.5), clearance
    assert clearance["tallH2Height"] == pytest.approx(30, abs=0.5), clearance
    # `hgroup > h2` bottom margin (12px) stays collapsed with following `p` top margin (13px).
    assert clearance["tallHgGap"] == pytest.approx(13, abs=0.5), clearance
    assert not clearance["emptyHg"]["hasBar"], clearance["emptyHg"]
    assert clearance["emptyHg"]["height"] < 22, clearance["emptyHg"]


def test_headingless_lf_group_leaves_corner_to_first_child(browser, serve):
    """A `label`-named `lf-group` without an opening heading omits its corner Comment
    mark so a leading inner `lf-group` or `<pre><code>` keeps its top-right corner
    unobstructed; an `<hgroup>`-led group still draws and opens its Comment mark."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Headingless groups",
                """<h1>Headingless groups</h1>
                <lf-group id="outer-g" label="Outer group">
                  <lf-group id="inner-g">
                    <h2>Inner group</h2>
                    <p>Inner body.</p>
                  </lf-group>
                </lf-group>
                <lf-group id="code-g" label="Code group">
                  <pre><code>const x = 1;</code></pre>
                </lf-group>
                <lf-group id="hg-g" label="Short label">
                  <hgroup>
                    <p>issue #423 · Rhea</p>
                    <h2>Close the report?</h2>
                  </hgroup>
                  <p>Body.</p>
                </lf-group>""",
            ),
        ),
    )

    def composing_section():
        return page.evaluate("""async () => {
          const { readThreads } = await window.__lfThreadsApi();
          const { readAtom } = await window.__lfWidgetApi();
          return readThreads(readAtom).composing?.anchor?.element ?? null;
        }""")

    editor = page.locator(".lf-response-control")

    # Outer label-named group omits the corner mark; inner heading-led group's mark is
    # unobstructed at its center and opens a comment on #inner-g.
    expect(page.locator("#outer-g > .lf-group-controls")).to_have_count(0)
    inner_btn = page.locator("#inner-g > .lf-group-controls > .lf-group-comment")
    expect(inner_btn).to_be_visible()
    assert page.evaluate("""() => {
      const btn = document.querySelector("#inner-g > .lf-group-controls > .lf-group-comment");
      const r = btn.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit === btn || btn.contains(hit);
    }""")
    inner_btn.click()
    expect(editor).to_be_focused()
    assert composing_section() == "inner-g"
    editor.press("Escape")
    expect(editor).not_to_be_focused()

    # Code-led label-named group omits the corner mark; code Copy stays unobstructed.
    expect(page.locator("#code-g > .lf-group-controls")).to_have_count(0)
    code_pre = page.locator("#code-g pre")
    code_pre.hover()
    copy_btn = page.get_by_role("button", name="Copy code")
    expect(copy_btn).to_be_visible()
    assert copy_btn.evaluate("""btn => {
      const r = btn.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit === btn || btn.contains(hit);
    }""")

    # `<hgroup>`-led group still draws its Comment mark and opens on #hg-g.
    hg_btn = page.locator("#hg-g > .lf-group-controls > .lf-group-comment")
    expect(hg_btn).to_be_visible()
    hg_btn.click()
    expect(editor).to_be_focused()
    assert composing_section() == "hg-g"
    editor.press("Escape")


def test_lf_group_undo_button(browser, serve):
    """A heading-led `lf-group` shows an Undo mark directly left of Comment while a user
    widget action stands inside it: Comment stays pinned with 0px horizontal shift, the
    heading stays clear of both marks, pressing Undo steps back B -> A -> unanswered and
    keeps focus off `body`, comments do not trigger Undo, nested groups do not duplicate
    it, and coarse touch targets keep clear separation."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Group undo button",
                """<h1>Group undo button</h1>
                <lf-group id="ship-q">
                  <h2>Ship the change now after verifying every wrap, focus return, and undo step?</h2>
                  <p>Both options take effect immediately.</p>
                  <lf-options id="ship-opts" closed>
                    <lf-option id="opt-a">Ship now</lf-option>
                    <lf-option id="opt-b">Wait a day</lf-option>
                  </lf-options>
                </lf-group>
                <lf-group id="nested-outer">
                  <h2>Outer group</h2>
                  <lf-group id="nested-inner">
                    <h3>Inner group</h3>
                    <lf-options id="inner-opts" closed>
                      <lf-option id="inner-a">Keep inner</lf-option>
                      <lf-option id="inner-b">Drop inner</lf-option>
                    </lf-options>
                  </lf-group>
                </lf-group>""",
            ),
        ),
    )

    comment_btn = page.locator("#ship-q > .lf-group-controls > .lf-group-comment")
    undo_btn = page.locator("#ship-q > .lf-group-controls > .lf-group-undo")

    # 1. At rest: only Comment is shown; record its exact x-coordinate.
    expect(comment_btn).to_be_visible()
    expect(undo_btn).to_have_count(0)
    rest_comment = comment_btn.bounding_box()
    assert rest_comment is not None

    # 2. Clicking Option A shows Undo directly left of Comment with 0px shift on Comment,
    #    heading words clear of both marks, and canonical accessible name.
    page.locator("#opt-a").click()
    round_trip(page)
    expect(undo_btn).to_be_visible()
    expect(undo_btn).to_have_attribute("aria-label", "Undo: Chose “Ship now”")
    expect(page.locator("#opt-a")).to_have_attribute("selected", "")

    after_pick = page.evaluate("""() => {
      const h2 = document.querySelector("#ship-q > h2");
      const bar = document.querySelector("#ship-q > .lf-group-controls");
      const undo = bar.querySelector(".lf-group-undo").getBoundingClientRect();
      const comment = bar.querySelector(".lf-group-comment").getBoundingClientRect();
      const barBox = bar.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(h2);
      const lines = [...range.getClientRects()].map((r) => ({
        left: r.left, right: r.right, top: r.top, bottom: r.bottom,
      }));
      return {
        undo: { left: undo.left, right: undo.right, top: undo.top, bottom: undo.bottom },
        comment: { left: comment.left, right: comment.right, top: comment.top, bottom: comment.bottom },
        bar: { left: barBox.left, right: barBox.right, top: barBox.top, bottom: barBox.bottom },
        h2Right: h2.getBoundingClientRect().right,
        lines,
      };
    }""")
    assert abs(after_pick["comment"]["left"] - rest_comment["x"]) <= 0.5, (
        after_pick["comment"],
        rest_comment,
    )
    assert after_pick["undo"]["right"] <= after_pick["comment"]["left"], after_pick
    assert after_pick["bar"]["right"] <= after_pick["h2Right"] + 1, after_pick
    for line in after_pick["lines"]:
        overlaps = (
            line["left"] < after_pick["bar"]["right"]
            and after_pick["bar"]["left"] < line["right"]
            and line["top"] < after_pick["bar"]["bottom"]
            and after_pick["bar"]["top"] < line["bottom"]
        )
        assert not overlaps, (line, after_pick["bar"])

    # 3. Clicking Undo by mouse undoes Option A, removes Undo, and hands focus to Comment
    #    without showing a keyboard focus ring (`:focus-visible`).
    undo_btn.click()
    round_trip(page)
    expect(undo_btn).to_have_count(0)
    expect(page.locator("#opt-a")).not_to_have_attribute("selected", "")
    expect(comment_btn).to_be_focused()
    assert not comment_btn.evaluate("el => el.matches(':focus-visible')")

    # 4. Switching A -> B updates the Undo label; keyboard Enter steps back B -> A
    #    (keeping focus on Undo) -> unanswered (moving focus cleanly to Comment with
    #    `:focus-visible` shown).
    page.locator("#opt-a").click()
    round_trip(page)
    page.locator("#opt-b").click()
    round_trip(page)
    expect(undo_btn).to_have_attribute("aria-label", "Undo: Chose “Wait a day”")
    expect(page.locator("#opt-b")).to_have_attribute("selected", "")

    undo_btn.focus()
    expect(undo_btn).to_be_focused()
    page.keyboard.press("Enter")
    round_trip(page)
    expect(undo_btn).to_be_visible()
    expect(undo_btn).to_have_attribute("aria-label", "Undo: Chose “Ship now”")
    expect(page.locator("#opt-a")).to_have_attribute("selected", "")
    expect(page.locator("#opt-b")).not_to_have_attribute("selected", "")
    expect(undo_btn).to_be_focused()

    page.keyboard.press("Enter")
    round_trip(page)
    expect(undo_btn).to_have_count(0)
    expect(page.locator("#opt-a")).not_to_have_attribute("selected", "")
    expect(comment_btn).to_be_focused()
    assert comment_btn.evaluate("el => el.matches(':focus-visible')")

    # 5. Activating Undo while focus sits in an unrelated editor (as on WebKit mouse
    #    clicks or programmatic `.click()`) must not steal focus from that editor, and
    #    posting a thread comment on #ship-q must NOT light up Undo.
    page.locator("#opt-a").click()
    round_trip(page)
    expect(undo_btn).to_be_visible()
    comment_btn.click()
    editor = page.locator(".lf-response-control")
    expect(editor).to_be_focused()
    undo_btn.evaluate("el => el.click()")
    round_trip(page)
    expect(undo_btn).to_have_count(0)
    expect(editor).to_be_focused()
    write(editor, "Checking comment isolation")
    editor.press("ControlOrMeta+Enter")
    round_trip(page)
    expect(undo_btn).to_have_count(0)

    # 6. Nested groups: acting inside #nested-inner shows Undo on #nested-inner alone.
    page.locator("#inner-a").click()
    round_trip(page)
    expect(
        page.locator("#nested-inner > .lf-group-controls > .lf-group-undo")
    ).to_be_visible()
    expect(
        page.locator("#nested-outer > .lf-group-controls > .lf-group-undo")
    ).to_have_count(0)

    # 7. Coarse touch pointer: Undo and Comment keep full 44px reach with zero overlap.
    page.locator("#opt-a").click()
    round_trip(page)
    expect(undo_btn).to_be_visible()
    with under_a_finger(page):
        measured = aims.floored_aims.all(
            page.locator("#ship-q > .lf-group-controls"),
            {"selectors": aim_selectors(), "deadline": SERVED_TIMEOUT_MS},
        )
        assert measured["floor"] == 44, measured
        assert measured["short"] == [], measured
        reaches = page.evaluate("""() => {
          const bar = document.querySelector("#ship-q > .lf-group-controls");
          const reach = (el) => {
            const box = el.getBoundingClientRect();
            const after = getComputedStyle(el, "::after");
            const dx = (parseFloat(after.width) - box.width) / 2;
            const dy = (parseFloat(after.height) - box.height) / 2;
            return {
              left: box.left - dx,
              right: box.right + dx,
              top: box.top - dy,
              bottom: box.bottom + dy,
            };
          };
          return {
            undo: reach(bar.querySelector(".lf-group-undo")),
            comment: reach(bar.querySelector(".lf-group-comment")),
          };
        }""")
        assert reaches["undo"]["right"] <= reaches["comment"]["left"] + 0.5, reaches


def test_thread_mark_owns_widget_threads_without_a_duplicate_margin_pin(browser, serve):
    """`ThreadMark` on `lf-group` and `lf-shot` unifies Comment + thread state:
    neutral at rest; owns 1+ standing threads with accent/user-turn color, unread/draft
    dot, count badge, card toggle, Escape/Close focus return, and zero duplicate margin
    pin (alone or beside `On Me`); quoted passages stay in the margin; resolving returns
    the button to neutral Comment."""
    before, after = SHOT_SRC["before"], SHOT_SRC["after"]
    url = serve(
        leaf_page(
            "ThreadMark lifecycle",
            f"""<h1>ThreadMark lifecycle</h1>
            <lf-group id="notes-g">
              <h2>Release notes</h2>
              <p id="notes-p">Keep the release notes concise and verifiable.</p>
            </lf-group>
            <lf-group id="ship-q">
              <h2>Ship the patch?</h2>
              <lf-options id="ship-choice">
                <lf-option id="opt-a" value="ship">Ship now</lf-option>
                <lf-option id="opt-b" value="wait">Wait</lf-option>
              </lf-options>
            </lf-group>
            <lf-shot id="shot-compare" before="{before}" after="{after}" alt="rail"></lf-shot>""",
        ),
        media={SHOT_SRC[name]: data for name, data in SHOTS.items()},
    )
    page = open_page(browser, url)

    notes_mark = page.locator("#notes-g > .lf-group-controls > .lf-group-comment")
    ship_mark = page.locator("#ship-q > .lf-group-controls > .lf-group-comment")
    shot_mark = page.locator("#shot-compare .lf-shot-comment")
    editor = page.locator(".lf-response-control")
    preview = page.locator("#lf-margin-preview")

    # 1. Rest state: neutral Comment buttons, no thread badge, no margin row on notes-g/shot.
    expect(notes_mark).to_have_attribute("aria-label", "Comment")
    expect(notes_mark).not_to_have_attribute("data-lf-has-threads", "")
    expect(page.locator('[data-lf-margin-for="notes-g"]')).to_have_count(0)
    expect(page.locator('[data-lf-margin-for="shot-compare"]')).to_have_count(0)
    expect(page.locator('[data-lf-margin-for="ship-q"]')).to_have_count(1)

    # 2. 0 -> 1 thread on #notes-g: mark owns thread state and suppresses margin pin.
    notes_mark.click()
    expect(editor).to_be_focused()
    write(editor, "First note on release notes")
    editor.press("ControlOrMeta+Enter")
    round_trip(page)

    expect(notes_mark).to_have_attribute("data-lf-has-threads", "")
    expect(notes_mark).to_have_attribute("aria-controls", "lf-margin-preview")
    expect(notes_mark).to_have_attribute("aria-expanded", "true")
    expect(preview).to_be_visible()
    expect(preview).to_contain_text("First note on release notes")
    expect(page.locator('[data-lf-margin-for="notes-g"]')).to_have_count(0)

    # Clicking the mark toggles the thread card closed, and clicking again reopens it.
    notes_mark.click()
    expect(preview).not_to_be_visible()
    expect(notes_mark).to_have_attribute("aria-expanded", "false")

    notes_mark.click()
    expect(preview).to_be_visible()
    expect(notes_mark).to_have_attribute("aria-expanded", "true")

    # Clicking card Close returns focus straight to the ThreadMark button.
    preview.get_by_role("button", name="Close").click()
    expect(preview).not_to_be_visible()
    expect(notes_mark).to_be_focused()

    # Opening and pressing Escape while focused on the mark dismisses the card.
    notes_mark.click()
    expect(preview).to_be_visible()
    notes_mark.focus()
    page.keyboard.press("Escape")
    expect(preview).not_to_be_visible()

    # 3. Agent unread reply asking the user lights up user turn + unread dot; a second
    #    thread adds count pill "2" — still zero margin row on #notes-g.
    first_thread_id = page.evaluate("""async () => {
      const { readThreads } = await window.__lfThreadsApi();
      const { readAtom } = await window.__lfWidgetApi();
      return readThreads(readAtom, "notes-g").threads[0]?.id ?? null;
    }""")
    assert first_thread_id is not None
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": first_thread_id,
            "revision": 1,
            "text": "Should we include the benchmark numbers?",
            "question": True,
        },
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Second note on release notes",
            "anchor": {"element": "notes-g"},
        },
    )
    told(page)

    expect(notes_mark).to_have_attribute("data-lf-turn", "user")
    expect(notes_mark.locator(".lf-badges > .lf-unread-dot")).to_be_visible()
    expect(notes_mark.locator(".lf-badges > .lf-badge-count")).to_have_text("2")
    expect(page.locator('[data-lf-margin-for="notes-g"]')).to_have_count(0)

    # 4. Alongside On Me on #ship-q: when a standing thread is on #ship-q while its
    #    question still waits on the user, ThreadMark owns the thread while the margin
    #    row keeps only On Me (no thread entry or More toggle).
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": "Context on shipping timing",
            "anchor": {"element": "ship-q"},
        },
    )
    told(page)
    expect(ship_mark).to_have_attribute("data-lf-has-threads", "")
    ship_row = page.locator('[data-lf-margin-for="ship-q"]')
    expect(ship_row).to_have_count(1)
    expect(ship_row.locator(".lf-margin-marker")).to_have_attribute(
        "data-lf-kinds", "on-me"
    )
    expect(ship_row.locator(".lf-margin-more")).not_to_be_visible()

    # 5. Quoted passage inside #notes-g stays in the margin (only widget-level threads
    #    belong to ThreadMark).
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Word choice check",
            "anchor": {"element": "notes-p", "quote": "concise and verifiable"},
        },
    )
    told(page)
    expect(page.locator('[data-lf-margin-for="notes-p"]')).to_have_count(1)
    expect(page.locator('[data-lf-margin-for="notes-g"]')).to_have_count(0)

    # 6. Resolving every thread on #notes-g returns its mark to neutral Comment.
    thread_ids = page.evaluate("""async () => {
      const { readThreads } = await window.__lfThreadsApi();
      const { readAtom } = await window.__lfWidgetApi();
      return readThreads(readAtom, "notes-g").threads
        .filter((t) => t.anchor?.element === "notes-g")
        .map((t) => t.id);
    }""")
    for tid in thread_ids:
        append_carried_log_record(
            serve.page_dir,
            {"kind": "resolve", "author": "user", "thread": tid, "revision": 1},
        )
    told(page)
    expect(notes_mark).not_to_have_attribute("data-lf-has-threads", "")
    expect(notes_mark).to_have_attribute("aria-label", "Comment")
    expect(notes_mark.locator(".lf-badges")).to_have_count(0)

    # 7. Put-away draft on lf-shot shows a draft dot on the shot's ThreadMark with zero
    #    margin pin, resumes on click, and transitions cleanly to an open thread on send.
    shot_mark.click()
    expect(editor).to_be_focused()
    write(editor, "Draft about screenshot contrast")
    editor.press("Escape")
    expect(editor).not_to_be_visible()
    expect(
        shot_mark.locator(".lf-badges > .lf-unread-dot[data-lf-drafts]")
    ).to_be_visible()
    expect(page.locator('[data-lf-margin-for="shot-compare"]')).to_have_count(0)

    shot_mark.click()
    expect(editor).to_be_focused()
    assert (
        stored_draft_text(page, 'comment:[["element","shot-compare"]]')
        == "Draft about screenshot contrast"
    )
    editor.press("ControlOrMeta+Enter")
    round_trip(page)
    expect(shot_mark).to_have_attribute("data-lf-has-threads", "")
    expect(page.locator('[data-lf-margin-for="shot-compare"]')).to_have_count(0)
    expect(preview).to_be_visible()
    expect(preview).to_contain_text("Draft about screenshot contrast")
