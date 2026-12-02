"""Threads a page or package places itself: thread surfaces and their required readers,
and the fallback when a surface fails."""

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
    primed,
    round_trip,
    stored_draft_text,
    told,
    write,
)

from browser.threads import open_panel_thread
from leaf.base.findings import Finding
from leaf.log import event_log as events_model
from leaf.source.render_checks import rendered
from leaf_dev.browser import text_field

pytestmark = pytest.mark.shifts_unsurveyed


@pytest.mark.parametrize(
    "failure",
    [
        "outletFor",
        "invalid-count",
        "invalid-outlet",
        "disconnect",
        "moved",
        "detached",
        "hidden",
        "target-removed",
    ],
)
def test_a_failed_thread_surface_returns_its_threads_to_core_fallback(
    browser, serve, failure
):
    _exercise_failed_thread_surface(browser, serve, failure, activation="pointer")


def test_a_failed_thread_surface_continues_the_keyboard_opened_reply(browser, serve):
    """Opening sibling reactions with the keyboard retains the active reply session."""
    _exercise_failed_thread_surface(browser, serve, "hidden", activation="keyboard")


def test_a_moved_thread_outlet_continues_the_pointer_opened_reply(browser, serve):
    """A failed outlet must keep the active reply visible after a sibling press."""
    _exercise_failed_thread_surface(
        browser, serve, "moved", activation="pointer-continuation"
    )


def _exercise_failed_thread_surface(browser, serve, failure, *, activation):
    """An adapter failure cannot keep stale local views or stop the next widget.

    Each case is one way a surface stops holding its threads: its `threadOutlets`
    throws (outletFor, after preparing the first datum) or answers with the wrong
    shape, it leaves the page, its outlet moves out of it or off the page, it places
    nothing, or its datum goes while `threadOutlets` awaits. Its threads
    fall back to the core surface with the unsent draft, and its picker lets go of the
    keyboard. The healthy surface stands later in registration order, so its updated
    reply proves reconciliation continued beyond the broken adapter.
    """
    entry = {
        "description": "A project-supplied thread surface.",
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
import {setChildLists} from '/runtime/widget-api.js';
import {once} from '/runtime/lib/once.js';
import {CONNECT} from '/runtime/lib/widget-events.js';
const layout = () => new CustomEvent('lf-layout', {bubbles: true, composed: true});
customElements.define('lf-test-surface', class extends HTMLElement {
  connectedCallback() {
    this.dispatchEvent(new Event(CONNECT, {bubbles: true, composed: true, cancelable: true}));
    if (!once(this)) return;
    const datums = ['first', 'second'].map(key => {
      const row = document.createElement('section');
      const words = document.createElement('p');
      words.textContent = `${this.id} ${key} datum`;
      const outlet = document.createElement('div');
      outlet.className = 'test-outlet';
      row.outlet = outlet;
      row.append(words, outlet);
      row.dataset.lfDatum = key;
      return row;
    });
    setChildLists([[this, datums]]);
    this.dispatchEvent(new CustomEvent('drawn', {detail: {value: null}}));
  }
  async threadOutlets(targets) {
    const outlets = targets.map((target) => {
      const {anchor, placement} = target;
      if (anchor.datum === 'second' && this.failure === 'outletFor')
        throw new Error('surface fixture: outletFor');
      return this.failure === 'hidden' ? null : placement.datumElement.outlet;
    });
    for (const row of this.children) {
      if (this.failure === 'moved') {
        const main = document.querySelector('main');
        if (row.outlet.parentElement !== main) main.append(row.outlet);
      }
      if (this.failure === 'detached') row.outlet.remove();
    }
    if (this.failure === 'target-removed') {
      await Promise.resolve();
      for (const row of [...this.children].filter(row => row.outlet)) {
        this.append(row.outlet);
        row.remove();
      }
    }
    if (this.failure === 'invalid-count') return outlets.slice(1);
    if (this.failure === 'invalid-outlet') return outlets.map(() => undefined);
    return outlets;
  }
  fail(phase) {
    this.failure = phase;
    if (phase === 'disconnect') {
      this.remove();
      document.querySelector('#healthy').dispatchEvent(layout());
    }
    else this.dispatchEvent(layout());
  }
});
"""
    roots = [f"{index:032x}" for index in range(1, 4)]
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Adapter isolation",
                    "<h1>Adapter isolation</h1>"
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
      return replies.replyIsEditing(key);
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

    broken.evaluate("(widget, phase) => widget.fail(phase)", failure)
    rendered(page)
    page.evaluate("lfWordsJudged()")
    if activation == "pointer":
        # Escape already ended this composition, before the passive
        # adapter fault. Retiring its unfocused view withdraws saved work, not a
        # typing continuation. Calibrate only this exact report at that handoff;
        # adapter faults and every other loss remain with the strict collector.
        assert not page.evaluate(editing, roots[0])
        assert page.lf_errors.count(retired_words) == 1, page.lf_errors
        page.lf_errors.remove(retired_words)
    else:
        assert page.evaluate(editing, roots[0])
        assert "Keep this unsent reply." in page.locator(
            "leaf-text:visible"
        ).evaluate_all("fields => fields.map(field => field.value)")
        assert retired_words not in page.lf_errors, page.lf_errors
        # This control now deliberately leaves its continuing editor before
        # exercising the original retired-picker and explicit fallback routes.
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
    # The reply lands in view, so the healthy thread holds it behind its notice.
    expect(healthy.get_by_role("button", name="1 new", exact=True)).to_be_visible()
    assert (
        broken_element.evaluate(
            "widget => widget.querySelectorAll('.lf-page-thread').length"
        )
        == 0
    ), "core views survived in a failed or disconnected widget"
    assert [
        outlet.evaluate("node => node.childElementCount") for outlet in prior_outlets
    ] == [
        0,
        0,
    ], "old core views survived in moved, detached, or retired outlets"
    # A removed picker must release the keyboard, not accept a reaction on its
    # now-invisible target. The following page-comment gesture is the positive
    # completion edge before checking that the digit produced no stale send.
    page.keyboard.press("1")
    page.keyboard.press("c")
    expect(page.locator('.lf-fp-field leaf-text[name="comment"]')).to_be_focused()
    round_trip(page)
    assert not [
        event
        for event in events_model.read_events(serve.page_dir)
        if event.get("emoji")
    ]
    page.keyboard.press("Escape")  # out of the panel's field
    expect(panel_field(page)).not_to_be_focused()
    no_view = page.locator(f"{PANEL}[data-lf-open]")
    expect(no_view).to_have_count(0)
    # A retired thread lands on the surface the user's own gesture reaches. With the
    # widget still on the page its passages keep a page-local destination, so each datum
    # gets a margin entry and its comment note opens the fallback card with the panel's
    # views shut; a disconnected widget leaves no such destination and the panel's
    # Threads answers, the thread's reply standing in the panel's field.
    if failure in {"disconnect", "target-removed"}:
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
    if failure not in {"disconnect", "target-removed"}:
        page.keyboard.press("Escape")
        broken.evaluate("""widget => {
            widget.failure = null;
            for (const row of widget.children)
              if (row.outlet.parentElement !== row) row.append(row.outlet);
        }""")
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "agent",
                "parent": roots[2],
                "revision": 1,
                "text": "A later reading retries the repaired adapter.",
            },
        )
        told(page)
        # The notice holding the first reply counts this one too, and its preview
        # says what it holds.
        expect_preview_words(
            healthy.get_by_role("button", name="2 new", exact=True), "2 new replies"
        )
        expect(broken.locator(".lf-page-thread")).to_have_count(2)
        expect(broken.locator(".lf-page-thread leaf-text").first).to_have_js_property(
            "value", "Keep this unsent reply."
        )
        expect(markers).to_have_count(0)
    # Invalid output is a failed preparation, never a partial successful claim.
    if failure in {"outletFor", "moved", "invalid-count", "invalid-outlet"}:
        expected = {
            "outletFor": "surface fixture: outletFor",
            "moved": "returned an outlet outside its presentation owner",
            "invalid-count": "return one outlet or null per target",
            "invalid-outlet": "A Thread outlet must be an Element or null",
        }[failure]
        consume_browser_errors(page, expected)


def test_a_thread_surface_without_an_id_reports_its_failure(browser, serve):
    """A thread names its widget by id, so an instance without one can seat no thread
    and open no comment box. The page reports that as the widget's own failure once the
    instance would have registered, which `page check` shows without a press. Its opener stays null, so the Comment control a module offers by it never
    shows, and the instance beside it, which has an id, opens its box."""
    entry = {
        "description": "A card that seats the threads about it.",
        "attributes": {"properties": {}},
        "example": '<lf-test-card id="card-example">A card.</lf-test-card>',
    }
    module = """
import {effect} from '/vendor/signals-core.js';
import {threadSurface, whileConnected} from '/runtime/widget-api.js';
import {once} from '/runtime/lib/once.js';
import {CONNECT} from '/runtime/lib/widget-events.js';
import {offer, offerAction} from '/runtime/lib/controls.js';
customElements.define('lf-test-card', class extends HTMLElement {
  connectedCallback() {
    this.dispatchEvent(new Event(CONNECT, {bubbles: true, composed: true, cancelable: true}));
    if (!once(this)) return;
    this.threads = offer('div', 'lf-test-threads');
    this.comment = offerAction('symbol', 'lf-test-comment', undefined, {
      action: 'comment',
    });
    this.comment.addEventListener('click', () => threadSurface(this).open?.(this));
    this.append(this.threads, this.comment);
    whileConnected(this, () => effect(() => {
      this.comment.toggleAttribute('hidden', !threadSurface(this).open);
    }));
  }
  threadOutlets(targets) {
    return targets.map(() => this.threads);
  }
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
    expect(page.locator("lf-test-card:not([id]) > .lf-test-comment")).to_be_hidden()
    named = page.locator("#named")
    named.locator(":scope > .lf-test-comment").click()
    expect(named.locator(":scope > .lf-test-threads .lf-fab-input")).to_be_focused()


def test_a_component_that_declares_its_outlets_after_it_draws_seats_its_threads(
    browser, serve
):
    """An Effect UI component declares `threadOutlets` from a Mount a moment after its
    first draw, as one that waits on its own drawing does. Until then its thread has a
    marker in the margin; once declared, the thread stands in the outlet the component
    drew."""
    entry = {
        "description": "A seat that offers its threads an outlet once it has drawn.",
        "attributes": {"properties": {}, "required": ["id"]},
        "content": "empty",
        "example": '<lf-test-seat id="seat-example"></lf-test-seat>',
    }
    module = """
import { Component, Effect, Html, Mount, Schema } from '/vendor/effect-ui.js';
import { declare, defineWidget, widgetProps } from '/runtime/effect-widget.js';
const SeatLater = Mount.make('SeatLater', {}, (node) =>
  Effect.sync(() => {
    window.seatLater = () =>
      declare(node, { threadOutlets: (targets) => targets.map(() => node) });
  }).pipe(Effect.as(Component.noop)),
);
const Seat = Html.component({
  name: 'Seat',
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => h.div.class('test-outlet').onMount(SeatLater()),
});
defineWidget('lf-test-seat', Seat);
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
    page.evaluate("() => window.seatLater()")
    expect(outlet.locator(".lf-page-thread")).to_contain_text("Seat this thread here.")
    expect(markers).to_have_count(0)


def test_page_thread_surface_owns_exact_source_elsewhere_in_main(browser, serve):
    url = serve(
        leaf_page(
            "Page review rail",
            """
      <h1 id="title">Review</h1><p id="subject">The nightly export keeps one file per tenant.</p>
      <aside id="review" aria-label="Review" style="height: 500px; overflow:auto"></aside>
    """,
        ).replace("<body>", '<body data-annotations="page">'),
        anchored=[("subject", "one file per tenant")],
    )
    page = open_page(browser, url)
    page.evaluate("""async () => {
      const {placePageThreads} = await window.__lfWidgetApi();
      const rail = document.querySelector('#review');
      const outlets = new Map();
      window.pageSurface = placePageThreads(rail, (targets) => {
        return targets.map(({thread}) => {
          let outlet = outlets.get(thread.key);
          if (!outlet) {
            outlet = document.createElement('div');
            outlet.dataset.lfGen='1'; rail.append(outlet); outlets.set(thread.key,outlet);
          }
          return outlet;
        });
      });
    }""")
    thread = page.locator("#review .lf-page-thread")
    expect(thread).to_have_count(1)
    expect(thread).to_contain_text("About this bit.")
    assert page.evaluate("""async () => {
      const {claimed} = await __lfCheckApi();
      return claimed(document.querySelector('#review .lf-page-thread').dataset.lfThread);
    }""")
    reply = text_field(thread, name="Reply", exact=True)
    write(reply, "Can the archive keep that naming?")
    reply.press("Enter")
    expect(thread).to_contain_text("Can the archive keep that naming?")
    page.evaluate("pageSurface.unregister()")
    expect(thread).to_have_count(0)


def _hold_required_thread_reader(page):
    """Hold a real required presentation through the public package contract."""
    page.evaluate("""async () => {
      const {registerThreadPresentation} = await window.__lfWidgetApi();
      const owner = document.createElement('aside');
      owner.dataset.lfGen = '1';
      document.body.append(owner);
      window.requiredReader = registerThreadPresentation(owner, {
        render: async () => {
          if (window.holdPanel) {
            window.holdPanel = false;
            await new Promise(resolve => { window.releasePanel = resolve; });
          }
        },
        reveal: () => false,
      });
      await requiredReader.update();
    }""")


def _prepare_surface_refresh(page):
    page.evaluate("""() => {
      window.refreshSurface = async handle => {
        handle.update();
        // update enqueues its document invalidation in this turn.
        await Promise.resolve();
        const {whenDocumentPresented} = await window.__lfCheckApi();
        // These fixtures deliberately fail a required renderer and inspect its
        // pending proof after the owner has reported the failed pass.
        await whenDocumentPresented().catch(() => undefined);
      };
    }""")


def test_widgets_claim_before_page_and_only_required_page_failures_fail_proof(
    browser, serve
):
    entry = {
        "description": "An exact source seat.",
        "attributes": {
            "properties": {
                "style": {"type": "string"},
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
        "example": '<lf-test-seat id="sample"></lf-test-seat>',
    }
    module = """
import {setChildLists} from '/runtime/widget-api.js';
import {once} from '/runtime/lib/once.js';
import {CONNECT} from '/runtime/lib/widget-events.js';
customElements.define('lf-test-seat', class extends HTMLElement {
  connectedCallback() {
    this.dispatchEvent(new Event(CONNECT, {bubbles: true, composed: true, cancelable: true}));
    if (!once(this)) return;
    const row = document.createElement('section');
    row.textContent = 'Source row';
    row.outlet = document.createElement('div');
    row.append(row.outlet);
    row.dataset.lfDatum = 'row';
    setChildLists([[this, [row]]]);
    this.dispatchEvent(new CustomEvent('drawn', {detail: {value: null}}));
  }
  // Until `start`, the seat offers none, so the page presents every thread first.
  threadOutlets(targets) {
    if (this.fail) throw new Error('exact widget failed');
    return targets.map(target => this.started ? target.placement.datumElement.outlet : null);
  }
  start() {
    this.started = true;
    this.dispatchEvent(new CustomEvent('lf-layout', {bubbles: true, composed: true}));
  }
});
"""
    events = [
        {
            "id": f"{i:032x}",
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": text,
            "anchor": anchor,
        }
        for i, text, anchor in [
            (1, "Widget conversation", {"section": "seat", "datum": "row"}),
            (
                2,
                "Passage conversation",
                {"section": "subject", "quote": "one file per tenant"},
            ),
        ]
    ]
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Widget first page review",
                """
      <h1>Review</h1><button id="fail-widget">Break widget</button><button id="retire-outlet">Retire outlet</button><lf-test-seat id="seat" style="display:block;height:250px;overflow:auto"></lf-test-seat>
      <p id="subject">The nightly export keeps one file per tenant.</p>
      <aside id="review" aria-label="Review" style="height:500px; overflow:auto"></aside>
    """,
            ).replace("<body>", '<body data-annotations="page">'),
            layer_registry={"lf-test-seat": entry},
            layer_widgets={"lf-test-seat.js": module},
            events=events,
        ),
    )
    _prepare_surface_refresh(page)
    page.evaluate("""async () => {
      const app = await window.__lfWidgetApi();
      window.refreshProof = () => refreshSurface(pageSurface);
      document.querySelector("#fail-widget").addEventListener("click", () => {
        document.querySelector("#seat").fail = true; void refreshProof();
      });
      document.querySelector('#retire-outlet').onclick=()=>{
        document.querySelector('#seat [data-lf-datum]').outlet.remove();
      };
      const rail = document.querySelector('#review');
      const outlets = new Map();
      window.pageSurface = app.placePageThreads(rail, (targets) => {
        if (window.failPage) throw new Error('required page failed');
        return targets.map(({thread}) => {
          let outlet = outlets.get(thread.key);
          if (!outlet) { outlet = document.createElement('div');
            outlet.dataset.lfGen='1'; outlet.style.cssText='display:flow-root;height:250px;overflow:auto'; rail.append(outlet); outlets.set(thread.key,outlet); }
          return outlet;
        });
      });
    }""")
    expect(page.locator("#review .lf-page-thread")).to_have_count(2)
    page.locator("#seat").evaluate("(seat) => seat.start()")
    expect(page.locator("#seat .lf-page-thread")).to_have_count(1)
    expect(page.locator("#review .lf-page-thread")).to_have_count(1)
    expect(page.locator("#review")).to_contain_text("Passage conversation")
    # An actual page-presented reply stands at its source, not its authored rail.
    reply = text_field(
        page.locator("#review .lf-page-thread"), name="Reply", exact=True
    )
    reply.click()
    assert (
        page.evaluate("""async () => {
      const {placeOf} = await __lfCheckApi();
      return placeOf(document.activeElement)?.id;
    }""")
        == "subject"
    )
    # A widget outlet can disappear while a required sibling prepares. The page's
    # existing fallback nomination receives its Thread on this same cohort commit.
    _hold_required_thread_reader(page)
    page.evaluate("()=>{window.holdPanel=true;void refreshProof();}")
    page.wait_for_function('typeof releasePanel === "function"')
    page.locator("#retire-outlet").click()
    page.evaluate("()=>releasePanel()")
    expect(page.locator("#seat .lf-page-thread")).to_have_count(0)
    expect(page.locator("#review .lf-page-thread")).to_have_count(2)
    page.evaluate("""async()=>{
      const row=document.querySelector('#seat [data-lf-datum]');row.append(row.outlet);
      await refreshProof();
    }""")
    expect(page.locator("#seat .lf-page-thread")).to_have_count(1)
    expect(page.locator("#review .lf-page-thread")).to_have_count(1)
    page.locator("#fail-widget").click()
    assert page.evaluate("async () => { await refreshProof(); return true; }")
    expect(page.locator("#seat .lf-page-thread")).to_have_count(0)
    expect(page.locator("#review .lf-page-thread")).to_have_count(2)
    consume_browser_errors(page, "exact widget failed")
    page.locator("#seat").evaluate("(seat) => { seat.fail = false; }")
    page.evaluate("window.failPage = true")
    proof = page.evaluate("""async () => {
      await refreshProof();
      const {readApplicationPresentation, applicationPresented} =
        await window.__lfCheckApi();
      return {pending: readApplicationPresentation().pending, presented: applicationPresented()};
    }""")
    assert "thread" in proof["pending"]
    assert proof["presented"] is False
    consume_browser_errors(page, "required page failed")
    # Core indexes remain readable and the same selected renderer can recover.
    assert page.evaluate("async () => pageSurface.read().threads.length") == 2
    page.evaluate("window.failPage = false")
    page.evaluate("async () => { await refreshProof(); }")
    expect(page.locator("#seat .lf-page-thread")).to_have_count(1)
    expect(page.locator("#review .lf-page-thread")).to_have_count(1)


def test_required_page_failure_retains_composer_seat_focus_and_caret(browser, serve):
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
import {setChildLists} from '/runtime/widget-api.js';
import {once} from '/runtime/lib/once.js';
import {CONNECT} from '/runtime/lib/widget-events.js';
customElements.define('lf-test-seat',class extends HTMLElement{
  connectedCallback(){
    this.dispatchEvent(new Event(CONNECT,{bubbles:true,composed:true,cancelable:true}));
    if(!once(this))return;
    this.style.cssText='display:block;height:360px;overflow:auto';
    const datums=['row'].map(key=>{
      const row=document.createElement('section');row.textContent='Source row';
      for(const name of ['a','b']){row[name]=document.createElement('div');row[name].dataset.seat=name;row.append(row[name]);}
      row.dataset.lfDatum=key;
      return row;
    });
    setChildLists([[this,datums]]);
    this.dispatchEvent(new CustomEvent('drawn',{detail:{value:null}}));
    this.side='a';
  }
  threadOutlets(targets){
    return targets.map(target=>this.side?target.placement.datumElement[this.side]:null);
  }
});
"""
    events = [
        {
            "id": f"{i:032x}",
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": text,
            "anchor": anchor,
        }
        for i, text, anchor in [
            (1, "Widget thread", {"section": "seat", "datum": "row"}),
            (2, "Source thread", {"section": "subject"}),
        ]
    ]
    # This journey changes presentation seats, not admitted state. Keep the
    # origin's freshness at the initial reading so a background state admission
    # cannot acquire the intentionally held presentation proof.
    state_readings = []

    def steady_state_origin(page):
        def state(route):
            response = route.fetch()
            state_readings.append(response.json()["reading"])
            route.fulfill(response=response)

        page.route("**/api/state*", state)
        page.route(
            "**/api/news*",
            lambda route: route.fulfill(
                json={
                    "reading": state_readings[0],
                    "pages": None,
                    "drafts": route.fetch().json()["drafts"],
                }
            ),
        )

    page = open_page(
        primed(browser, steady_state_origin),
        serve(
            leaf_page(
                "Cohort ownership",
                """
      <h1>Cohort ownership</h1><lf-test-seat id="seat"></lf-test-seat>
      <p id="subject">An ordinary source.</p><aside id="rail" style="height:300px;overflow:auto"></aside>
      <div id="foreign"></div>
    """,
            ).replace("<body>", '<body data-annotations="page">'),
            layer_registry={"lf-test-seat": entry},
            layer_widgets={"lf-test-seat.js": module},
            events=events,
        ),
    )
    _prepare_surface_refresh(page)
    page.evaluate("""async()=>{
      const app=await window.__lfWidgetApi();window.refresh=()=>refreshSurface(pageSurface);
      const rail=document.querySelector('#rail'); const outlet=document.createElement('div');outlet.dataset.lfGen='1';rail.append(outlet);
      window.pageSurface=app.placePageThreads(rail,async(targets,{signal})=>{
        if(window.holdNext){
          window.holdNext=false;
          window.heldPageSignal=signal;
          await new Promise(resolve=>window.releasePage=resolve);
        }
        return targets.map(()=>window.invalid?document.querySelector('#foreign'):outlet);
      });
    }""")
    expect(page.locator("#rail .lf-page-thread")).to_have_count(1)
    expect(page.locator("[data-seat=a] .lf-page-thread")).to_have_count(1)
    page.evaluate("""async () => {
      const {threadSurface}=await window.__lfWidgetApi();
      const seat=document.querySelector('#seat');
      threadSurface(seat).open(seat.querySelector('[data-lf-datum]'));
    }""")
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
    assert (
        page.evaluate("""async()=>{
      document.querySelector('#seat').side='b';window.invalid=true;await refresh();
      const {applicationPresented}=await window.__lfCheckApi();return applicationPresented();
    }""")
        is False
    )
    consume_browser_errors(page, "outside its presentation owner")
    expect(page.locator("[data-seat=a] .lf-page-thread")).to_have_count(1)
    expect(page.locator("[data-seat=b] .lf-page-thread")).to_have_count(0)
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
        == "a"
    )
    assert page.evaluate(
        "document.querySelector('[data-seat=a]').hasAttribute('data-lf-thread-surface')"
    )
    assert not page.evaluate(
        "document.querySelector('[data-seat=b]').hasAttribute('data-lf-thread-surface')"
    )

    page.evaluate("async()=>{window.invalid=false;await refresh();}")
    expect(page.locator("[data-seat=b] .lf-page-thread")).to_have_count(1)
    expect(page.locator("[data-seat=a] .lf-page-thread")).to_have_count(0)
    expect(page.locator("#seat .lf-page-thread")).to_have_count(1)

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

    # A cancelled preparation never moves the editor; newer native typing belongs to
    # the next current cohort, and releasing the stale callback cannot reclaim it.
    page.evaluate(
        "() => { document.querySelector('#seat').side='a'; window.holdNext=true; void refresh(); }"
    )
    page.wait_for_function('typeof window.releasePage === "function"')
    assert (
        page.evaluate(
            "document.querySelector('.lf-fab-bar').parentElement.dataset.seat"
        )
        == "b"
    )
    editor.press("End")
    editor.press_sequentially(" More")
    page.evaluate("() => { void refresh(); }")
    page.wait_for_function(
        "document.querySelector('.lf-fab-bar').parentElement.dataset.seat === 'a'"
    )
    assert page.evaluate("() => heldPageSignal.aborted") is True
    current = editor.evaluate(
        "(field)=>({value:field.value,caret:[field.selectionStart,field.selectionEnd,field.selectionDirection]})"
    )
    page.evaluate("async()=>{releasePage();await refresh();}")
    expect(editor).to_be_focused()
    assert (
        editor.evaluate(
            "(field)=>({value:field.value,caret:[field.selectionStart,field.selectionEnd,field.selectionDirection]})"
        )
        == current
    )
    assert (
        page.evaluate(
            "document.querySelector('.lf-fab-bar').parentElement.dataset.seat"
        )
        == "a"
    )

    # The widget can lose its contained outlet during the page callback itself.
    # Its already prepared fallback keeps the same native editor and typing place.
    page.evaluate(
        "()=>{delete window.releasePage;window.holdNext=true;void refresh();}"
    )
    page.wait_for_function('typeof window.releasePage === "function"')
    page.evaluate("""()=>{
      document.querySelector('#foreign').moveBefore(document.querySelector('[data-seat=a]'),null);
      releasePage();
    }""")
    # The widget's thread, its seat gone, joins the page's rail and draws at once.
    expect(page.locator("#rail .lf-page-thread")).to_have_count(2)
    page.wait_for_function(
        "document.querySelector('#rail').contains(document.querySelector('.lf-fab-bar'))"
    )
    consume_browser_errors(page, "outside its presentation owner")
    expect(editor).to_be_focused()
    assert (
        editor.evaluate(
            "(field)=>({value:field.value,caret:[field.selectionStart,field.selectionEnd,field.selectionDirection]})"
        )
        == current
    )
    # The widget stops offering its seat, so the page keeps presenting both threads.
    page.evaluate("""()=>{
      const seat=document.querySelector('#seat');seat.side=null;
      seat.dispatchEvent(new CustomEvent('lf-layout', {bubbles: true, composed: true}));
    }""")
    expect(page.locator("#rail .lf-page-thread")).to_have_count(2)
    assert len(state_readings) == 1


def test_source_retired_during_required_reader_prepare_is_not_claimed(browser, serve):
    """A source nomination expires before placement if required preparation retires it."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Source admission at commit",
                """
      <h1>Source review</h1><p id="subject">An ordinary durable target.</p>
      <button id="retire">Retire the target</button>
      <aside id="rail" style="height:220px;overflow:auto"></aside>
    """,
            ).replace("<body>", '<body data-annotations="page">'),
            anchored=[("subject", None)],
        ),
    )
    _prepare_surface_refresh(page)
    page.evaluate("""async()=>{
      const app=await window.__lfWidgetApi();
      const rail=document.querySelector('#rail');const outlet=document.createElement('div');outlet.dataset.lfGen='1';rail.append(outlet);
      window.surface=app.placePageThreads(rail,targets=>{
        window.offered=targets.map(({thread})=>thread.id);
        return targets.map(()=>outlet);
      });
      document.querySelector('#retire').onclick=()=>{document.querySelector('#subject').id='retired';};
      window.refresh=()=>refreshSurface(surface);
      await refresh();
    }""")
    _hold_required_thread_reader(page)
    expect(page.locator("#rail .lf-page-thread")).to_have_count(1)
    page.evaluate("()=>{window.holdPanel=true;void refresh();}")
    page.wait_for_function('typeof releasePanel === "function"')
    page.locator("#retire").click()
    assert page.locator("#subject").count() == 0
    page.evaluate("()=>releasePanel()")
    # `wait_for_function` takes an async predicate's promise as its answer, so the
    # reading is installed first and waited on synchronously.
    page.evaluate("""async()=>{
      window.__lfPresented=(await window.__lfCheckApi()).applicationPresented;
    }""")
    page.wait_for_function("()=>window.__lfPresented()")
    expect(page.locator("#rail .lf-page-thread")).to_have_count(0)
