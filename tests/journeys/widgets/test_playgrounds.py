"""Tests scheduled by the measured cost of their boundary."""

import io
import json

import pytest
from browser.widgets.test_playgrounds import (
    CONTRIBUTOR_PAGE,
    QUERY_EDITOR_REGISTRY,
    playground_values,
)
from interact_support import wait_for
from PIL import Image, ImageChops
from playwright.sync_api import expect
from render_harness import (
    clocked,
    consume_browser_errors,
    dwelt,
    holding,
    http_error_console,
    leaf_page,
    nudge,
    open_page,
    post_event,
    resized,
    rgb_pixels,
    round_trip,
    sending,
    tab_onto,
    told,
    undo,
)

from browser.widgets import PLAYGROUND_PAGE
from leaf.log import event_log as events_model
from leaf.source.render_checks import rendered, wait_until_ready
from leaf_dev.example_data import named_source

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_playground_records_an_edit_made_while_loading_or_as_the_page_leaves(
    browser, serve
):
    """An edit the pause hadn't recorded when the page reloads records as the page
    leaves, so the reload keeps it; one made before the page could record anything,
    while its state loads, records once it can. Leaving records nothing else, though
    a recorded value the controls can't hold draws as their default."""
    url = serve(PLAYGROUND_PAGE)
    page = open_page(browser, url)
    title = page.locator('input[name="title"]')

    def titles():
        return [
            event["detail"]["values"]["title"]
            for event in events_model.read_events(serve.page_dir)
            if event.get("action") == "tune"
        ]

    title.fill("Leaving note")
    page.reload()
    wait_until_ready(page)
    expect(title).to_have_value("Leaving note")
    assert titles()[-1:] == ["Leaving note"]

    held = []
    page.route("**/api/state", lambda route: held.append(route))
    page.reload()
    holding(page, held, 1, "the reloaded page's initial state")
    title.fill("Loading note")
    page.keyboard.press("Tab")
    held[0].continue_()
    page.unroute("**/api/state")
    wait_until_ready(page)
    wait_for(
        titles,
        lambda recorded: recorded[-1:] == ["Loading note"],
        failure="the edit made while the state loaded was never recorded",
    )

    values = {**playground_values(page), "radius": 40}
    response = post_event(
        page,
        url.rsplit("/versions/", 1)[0] + "/api/event",
        data={
            "kind": "action",
            "revision": events_model.read_events(serve.page_dir)[-1]["revision"],
            "widget": "card-playground",
            "action": "tune",
            "detail": {"values": values},
            "answered": False,
        },
    )
    assert response.ok
    recorded = len(titles())
    radius = page.get_by_role("slider", name="Corner radius")
    expect(radius).to_have_value("12")
    for _ in range(2):
        page.reload()
        wait_until_ready(page)
        expect(radius).to_have_value("12")
    # A leaving document posts as it hides, so an edit left for the next leave arrives
    # after whatever the two reloads' leaving documents posted.
    title.fill("Last note")
    page.reload()
    wait_until_ready(page)
    wait_for(
        titles,
        lambda now: now[-1:] == ["Last note"],
        failure="the edit left for the last leave was never recorded",
    )
    assert len(titles()) == recorded + 1, "leaving recorded more than its edit"


DELAYABLE_QUERY_EDITOR_WIDGET = """
import { Command, Effect, Html, Mount, Queue, Schema, Stream, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, drawAuthored, widgetProps } from "/runtime/effect-widget.js";
import { PlaygroundMessage, PlaygroundShare } from "/widgets/lf-playground.js";

const DEFAULT_SLICES = {
  filters: { default: { region: "eu-west-1" }, editor: "query-editor" },
};

const Msg = UiSchema.TaggedEnum({
  Typed: { region: Schema.String },
  Sync: {},
  JoinSlice: { name: Schema.String, spec: Schema.Any },
});

const InitSync = Command.make("DelayableQueryEditor.initSync", {}, () =>
  Effect.succeed(Msg.Sync()),
);

const HearJoin = Mount.makeStream(
  "test/DelayableQueryEditorJoin",
  { args: {} },
  (node) =>
    Stream.callback((out) =>
      Effect.gen(function* () {
        const host = node.closest("lf-query-editor");
        const controller = new AbortController();
        yield* Effect.addFinalizer(() => Effect.sync(() => controller.abort()));
        host?.addEventListener(
          "lf-test-join-slice",
          (event) => {
            const { name, spec } = event.detail;
            Queue.offerUnsafe(out, Msg.JoinSlice({ name, spec }));
          },
          { signal: controller.signal },
        );
      }),
    ),
);

const instructionOf = (values) => {
  const region = values?.filters?.region ?? "eu-west-1";
  const stream = values?.stream ?? "checkout";
  return `Implement ${stream} alerts for region ${region}.`;
};

const DelayableQueryEditor = Html.component({
  name: "DelayableQueryEditor",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ slices: Schema.Record(Schema.String, Schema.Any) }),
  message: Msg,
  reads: {
    playground: {
      provider: PlaygroundShare,
      optional: true,
      onChange: () => Msg.Sync(),
      report: (model) => ({ slices: model.slices }),
    },
  },
}).make({
  init: ($) =>
    $.set({
      slices:
        sessionStorage.getItem("delay-query-contributors") === "true"
          ? {}
          : DEFAULT_SLICES,
    }).run(InitSync.make()),
  update: {
    Typed: ($, { region }) =>
      $.send(
        PlaygroundShare,
        PlaygroundMessage.SetValues({ values: { filters: { region } } }),
      ),
    JoinSlice: ($, { name, spec }) =>
      $.evolve({ slices: { ...$.model.slices, [name]: spec } }),
    Sync: ($) => {
      const values = $.reads.playground?.values;
      if (!values?.filters) return $.model;
      const text = instructionOf(values);
      if ($.reads.playground?.instruction === text) return $.model;
      return $.send(PlaygroundShare, PlaygroundMessage.SetInstruction({ text }));
    },
  },
  view: (h, model) => {
    const values = h.reads.playground?.values ?? {};
    const region = values?.filters?.region ?? "eu-west-1";
    return h.div
      .style({ display: "contents" })
      .attr("data-test-values", JSON.stringify(values))
      .onMount(HearJoin({}))
      .children(
        h.label.attr("for", "region-filter").children("Region filter"),
        h.input
          .attr("id", "region-filter")
          .attr("type", "text")
          .value(model.slices.filters ? region : "")
          .on("input", ({ value }) => Msg.Typed({ region: value })),
        drawAuthored(h, h.props.children ?? []),
      );
  },
});

export default defineWidget("lf-query-editor", DelayableQueryEditor);
"""


def _read_contributor_values(page):
    return json.loads(
        page.locator("#query-editor [data-test-values]").get_attribute(
            "data-test-values"
        )
    )


def _join_slice(page, name, spec):
    page.locator("#query-editor").evaluate(
        """(host, detail) => {
          host.dispatchEvent(new CustomEvent("lf-test-join-slice", { detail }));
        }""",
        {"name": name, "spec": spec},
    )


def test_playground_keeps_contributor_drafts_until_reset_or_a_new_choice(
    browser, serve
):
    """An input edit updates the shared configuration immediately, and reading or
    acknowledging it never replaces the draft. A new choice does; undoing or refusing
    one withdraws only the decision."""
    url = serve(
        CONTRIBUTOR_PAGE,
        layer_registry=QUERY_EDITOR_REGISTRY,
        layer_widgets={"lf-query-editor.js": DELAYABLE_QUERY_EDITOR_WIDGET},
    )
    page = open_page(browser, url)
    playground = page.locator("#query-config")
    field = page.get_by_role("textbox", name="Region filter")
    field.fill("us-east-1")
    expect(playground.locator("lf-playground-output")).to_have_text(
        "Implement checkout alerts for region us-east-1."
    )
    field.press("ArrowLeft")
    playground.get_by_role("radio", name="Billing", exact=True).click()
    expect(playground.get_by_role("radio", name="Billing", exact=True)).to_be_focused()
    expect(field).to_have_value("us-east-1")
    assert _read_contributor_values(page)["filters"]["region"] == "us-east-1"

    field.fill("ap-south-1")
    # A later component registers while another component owns an unfinished edit.
    _join_slice(page, "grouped", {"default": False, "editor": "query-editor"})
    rendered(page)
    expect(field).to_have_value("ap-south-1")
    assert _read_contributor_values(page)["filters"]["region"] == "ap-south-1"

    field.fill("eu-north-1")
    playground.get_by_role("button", name="Checkout stream").click()
    expect(playground.get_by_role("button", name="Checkout stream")).to_be_focused()
    expect(field).to_have_value("eu-north-1")
    assert _read_contributor_values(page) == {
        "stream": "checkout",
        "filters": {"region": "eu-north-1"},
        "grouped": False,
    }

    playground.get_by_role("button", name="Reset", exact=True).click()
    expect(field).to_have_value("eu-west-1")
    field.fill("chosen-region")
    # Programmatic activation leaves focus in the field: input alone has committed it.
    # Hold the choice itself. The tune that records the field goes through, whether
    # the click commits it or the playground's pause commits it before the click.
    held = []

    def hold_choice(route):
        if route.request.post_data_json.get("action") == "choose":
            held.append(route)
        else:
            route.continue_()

    page.route("**/api/event", hold_choice)
    with page.expect_request(
        lambda request: (
            "api/event" in request.url
            and request.post_data_json.get("action") == "choose"
        )
    ):
        playground.get_by_role("button", name="Use these settings").evaluate(
            "button => button.click()"
        )
    holding(page, held, 1, "the query configuration")
    expect(playground.get_by_role("button", name="Undo choice")).to_be_visible()
    field.fill("unsent-region")
    expect(playground.get_by_role("button", name="Use these settings")).to_be_visible()
    field.press("ArrowLeft")
    held[0].continue_()
    page.unroute("**/api/event")
    round_trip(page)
    choice = next(
        event
        for event in reversed(events_model.read_events(serve.page_dir))
        if event.get("widget") == "query-config" and event.get("action") == "choose"
    )
    assert choice["detail"]["values"] == {
        "stream": "checkout",
        "filters": {"region": "chosen-region"},
        "grouped": False,
    }
    expect(field).to_have_value("unsent-region")
    expect(playground.get_by_role("button", name="Use these settings")).to_be_enabled()
    expect(field).to_be_focused()
    assert field.evaluate("input => input.selectionStart") == len("unsent-region") - 1
    nudge(serve.page_dir)
    told(page)
    expect(field).to_have_value("unsent-region")
    playground.evaluate("""root => lfUnwatched(() => {
      window.detachedQuery = {root, parent:root.parentNode, next:root.nextSibling};
      root.remove();
    })""")
    page.evaluate("() => new Promise(resolve => requestAnimationFrame(resolve))")
    consume_browser_errors(
        page,
        {
            "code": "words-left-screen",
            "words": "unsent-region",
            "place": ["input#region-filter"],
        },
    )
    page.evaluate("""() => lfUnwatched(() => {
      const {root, parent, next} = window.detachedQuery;
      parent.insertBefore(root, next);
      delete window.detachedQuery;
    })""")
    rendered(page)
    expect(field).to_have_value("unsent-region")
    # Another tab's settings replace the working values here, and its choice of them
    # is this tab's choice too. Undo steps the settings back one gesture, and a reload
    # draws the settings the log holds.
    for verb, detail in (
        ("tune", {"values": choice["detail"]["values"]}),
        ("choose", choice["detail"]),
    ):
        response = post_event(
            page,
            url.rsplit("/versions/", 1)[0] + "/api/event",
            data={
                "kind": "action",
                "revision": choice["revision"],
                "widget": "query-config",
                "action": verb,
                "detail": detail,
                # The choice in force answers it, the tune and the choice after it alike.
                "answered": True,
            },
        )
        assert response.ok
    expect(field).to_have_value("chosen-region")
    expect(playground.get_by_role("button", name="Undo choice")).to_be_enabled()
    billing = playground.get_by_role("radio", name="Billing", exact=True)
    billing.click()
    expect(playground.get_by_role("button", name="Use these settings")).to_be_enabled()
    round_trip(page)
    undo(page)
    expect(billing).not_to_be_checked()
    expect(field).to_have_value("chosen-region")
    expect(playground.get_by_role("button", name="Undo choice")).to_be_enabled()
    page.reload()
    wait_until_ready(page)
    expect(field).to_have_value("chosen-region")
    expect(playground.get_by_role("button", name="Undo choice")).to_be_enabled()

    # A refused choice leaves the configuration the user sent in the controls, to
    # send again, while the earlier choice stays decided.
    def refuse_choice(route):
        if route.request.post_data_json.get("action") != "choose":
            route.continue_()
            return
        route.fulfill(
            status=400,
            json={"ok": False, "final": True, "error": "refused before append"},
        )

    page.route("**/api/event", refuse_choice)
    field.fill("refused-region")
    with sending(page, "the refused query configuration"):
        playground.get_by_role("button", name="Use these settings").click()
    expect(field).to_have_value("refused-region")
    expect(playground.get_by_role("button", name="Use these settings")).to_be_enabled()
    consume_browser_errors(page, http_error_console(400))
    page.unroute("**/api/event")

    # An admitted aggregate can precede every page-module contributor. Each joining
    # contributor gets its slice, and an undo keeps the slices still waiting for one.
    page.evaluate("sessionStorage.setItem('delay-query-contributors', 'true')")
    page.reload()
    wait_until_ready(page)
    assert _read_contributor_values(page) == {"stream": "checkout"}
    _join_slice(page, "grouped", {"default": True, "editor": "query-editor"})
    rendered(page)
    assert _read_contributor_values(page)["grouped"] is False
    undo(page)
    _join_slice(
        page, "filters", {"default": {"region": "eu-west-1"}, "editor": "query-editor"}
    )
    rendered(page)
    expect(field).to_have_value("chosen-region")
    assert _read_contributor_values(page) == {
        "stream": "checkout",
        "filters": {"region": "chosen-region"},
        "grouped": False,
    }


def test_a_short_workspace_shows_more_below_its_playground_regions(browser, serve):
    """In a workspace too short for them, the preview and the controls scroll, and each
    shows over its own content that more is below: the preview's code cards fill it to
    its edge, and a cue painted under them showed nothing. Focus within a region lifts
    its cue, and reaching the end removes it. The notification playground's long list
    also exercises the controls' continuation cue."""

    def cue(page, body):
        """How many pixels of the box's bottom band the mark changes. It puts the mark
        back only where it found one, since a box the runtime already marked as at its
        end is not marked again until it scrolls."""
        box = body.bounding_box()
        clip = {**box, "y": box["y"] + box["height"] - 12, "height": 12}
        marked = Image.open(io.BytesIO(page.screenshot(clip=clip))).convert("RGB")
        had = body.evaluate("el => el.hasAttribute('data-lf-more-below')")
        body.evaluate("el => el.removeAttribute('data-lf-more-below')")
        bare = Image.open(io.BytesIO(page.screenshot(clip=clip))).convert("RGB")
        body.evaluate("(el, had) => el.toggleAttribute('data-lf-more-below', had)", had)
        delta = rgb_pixels(ImageChops.difference(marked, bare))
        return sum(1 for pixel in delta if max(pixel) > 24)

    page = open_page(browser, serve(named_source("code-comparison")))
    resized(page, 1280, 540)
    preview = page.locator("#code-comparison-playground .lf-playground-preview-body")
    assert preview.evaluate("el => el.scrollHeight > el.clientHeight + 1")
    expect(preview).to_have_attribute("data-lf-more-below", "")
    assert cue(page, preview) > 100
    resized(page, 900, 600)
    width = page.get_by_role("slider", name="Comparison viewport")
    for _ in range(5):
        width.press("ArrowLeft")
    titles = page.locator("#code-reader-comparison .code-candidate-title")
    expect(titles.nth(0)).to_be_in_viewport(ratio=1)
    expect(titles.nth(1)).to_be_in_viewport(ratio=1)
    assert titles.nth(0).bounding_box()["y"] == pytest.approx(
        titles.nth(1).bounding_box()["y"], abs=1
    )

    page = open_page(browser, serve(named_source("notification-playground")))
    # At 530px tall the controls run past the rail's foot and scroll inside their pane.
    resized(page, 1100, 530)
    playground = page.locator("#notification-playground")
    controls = playground.locator(
        ".lf-playground-controls-region > .lf-playground-asides"
    )
    assert controls.evaluate("el => el.scrollHeight > el.clientHeight + 1")
    expect(controls).to_have_attribute("data-lf-more-below", "")
    # The cue fades whatever reaches the box's foot, and where a gap between two
    # controls lands there depends on their leading, so the first control the box
    # cuts off is scrolled up until its label sits under the cue.
    controls.evaluate(
        """el => {
            const foot = el.getBoundingClientRect().top + el.clientTop + el.clientHeight;
            const cut = [...el.querySelectorAll(":scope > aside > *")].find(
                (c) => c.getBoundingClientRect().bottom > foot
            );
            el.scrollTop += Math.max(0, cut.getBoundingClientRect().top - foot + 20);
        }"""
    )
    expect(controls).to_have_attribute("data-lf-more-below", "")
    assert cue(page, controls) > 100
    # A control Tab reaches is not faded out under its own ring.
    slider = playground.get_by_role("slider", name="Concurrent release events")
    slider.press("ArrowRight")
    page.keyboard.press("Tab")
    expect(playground.get_by_role("slider", name="Corner radius")).to_be_focused()
    assert cue(page, controls) == 0
    controls.evaluate("el => { el.scrollTop = el.scrollHeight; }")
    expect(controls).not_to_have_attribute("data-lf-more-below", "")


def test_aside_option_and_group_detail_popovers_open_on_hover_and_pin_with_info_button(
    browser, serve
):
    """An authored `[popover]` inside an aside `<label>` or `<legend>` opens beside the
    rail on hover (sweeping cleanly across siblings), pins open with Leaf's standard
    dialog header and Close button via its inline info button, and never toggles its
    radio when clicked inside."""
    source = leaf_page(
        "Option details",
        """<lf-group id="detail-ask" label="How should panel width behave?">
  <h2>How should panel width behave?</h2>
  <lf-playground id="detail-playground" data-width="available">
    <aside>
      <fieldset id="persist">
        <legend>
          When leaving a thread
          <div popover><p>Controls whether wide mode persists across navigation.</p></div>
        </legend>
        <label id="persist-close">
          <input type="radio" name="persist" value="close" checked />
          Reset on panel close
          <div popover><p>Returns to 540px on reopen.</p></div>
        </label>
        <label id="persist-sticky">
          <input type="radio" name="persist" value="sticky" />
          Sticky for session
          <div popover><p>Remembers wide width until you press Fit.</p></div>
        </label>
        <label id="persist-thread">
          <input type="radio" name="persist" value="thread" />
          Reset on thread switch
        </label>
      </fieldset>
      <label id="compact">
        <input type="checkbox" name="compact" />
        Compact padding
        <div popover><p>Tightens vertical spacing.</p></div>
      </label>
      <label id="theme-field">
        Theme
        <select name="theme">
          <option value="light" selected>Light</option>
          <option value="dark">Dark</option>
        </select>
        <div popover><p>Sets the preview colour scheme.</p></div>
      </label>
    </aside>
    <p>Active: <output for="persist"></output></p>
    <lf-playground-output>Use <output for="persist"></output>.</lf-playground-output>
  </lf-playground>
</lf-group>""",
    )
    page = open_page(clocked(browser), serve(source))
    resized(page, 1280, 800)
    playground = page.locator("#detail-playground")
    triggers = playground.locator(".lf-playground-detail-trigger")
    expect(triggers).to_have_count(5)
    expect(
        playground.locator("#persist-thread ~ .lf-playground-detail-trigger")
    ).to_have_count(0)
    expect(triggers.first.locator('svg[data-lf-icon="info"]')).to_have_count(1)
    # A <select> label uses only its label text, not its <option> labels.
    expect(playground.get_by_role("button", name="Details: Theme")).to_have_count(1)

    open_card = playground.locator(".lf-playground-detail:popover-open")
    expect(open_card).to_have_count(0)

    # Hover opens as a hint preview after Leaf's dwell with hidden Close, clear of rail.
    page.locator("#persist-close").hover()
    dwelt(page, "DWELL")
    expect(open_card).to_have_count(1)
    expect(open_card).to_have_attribute("popover", "hint")
    expect(open_card.locator(".lf-playground-detail-title")).to_have_text(
        "Reset on panel close"
    )
    expect(open_card).to_contain_text("Returns to 540px on reopen.")
    expect(open_card.locator(".lf-playground-detail-close")).to_be_hidden()
    card_box = open_card.bounding_box()
    rail_box = playground.locator(".lf-playground-rail").bounding_box()
    assert card_box["x"] + card_box["width"] <= rail_box["x"] + 1

    # Moving onto the open preview card keeps it open past LINGER.
    open_card.hover()
    dwelt(page, "LINGER")
    expect(open_card).to_have_count(1)

    # Sweeping to a sibling inside the same <aside> swaps the open preview immediately.
    page.locator("#persist-sticky").hover()
    expect(open_card).to_have_count(1)
    expect(open_card.locator(".lf-playground-detail-title")).to_have_text(
        "Sticky for session"
    )

    # Sweeping onto an option with no detail popover closes the open preview and restores
    # its authored `popover` attribute; leaving onto empty space closes after LINGER.
    page.locator("#persist-thread").hover()
    dwelt(page, "LINGER")
    expect(open_card).to_have_count(0)
    expect(
        playground.locator("#persist-sticky ~ .lf-playground-detail")
    ).to_have_attribute("popover", "")

    page.locator("#persist-sticky").hover()
    dwelt(page, "DWELL")
    expect(open_card).to_have_count(1)
    playground.locator(".lf-playground-stage").hover()
    dwelt(page, "LINGER")
    expect(open_card).to_have_count(0)

    # Pinning a later option then an earlier option moves the anchor to the new option.
    compact_trigger = playground.get_by_role("button", name="Details: Compact padding")
    close_trigger = playground.get_by_role(
        "button", name="Details: Reset on panel close"
    )
    compact_trigger.click()
    expect(open_card.locator(".lf-playground-detail-title")).to_have_text(
        "Compact padding"
    )
    compact_card_y = open_card.bounding_box()["y"]
    close_trigger.click()
    expect(open_card.locator(".lf-playground-detail-title")).to_have_text(
        "Reset on panel close"
    )
    close_card_y = open_card.bounding_box()["y"]
    assert close_card_y < compact_card_y
    close_trigger.click()
    expect(open_card).to_have_count(0)

    # Clicking the inline info button pins the card as an auto popover with Close;
    # clicking text inside it neither toggles the radio nor dismisses it, and hovering
    # a sibling past DWELL does not steal the pinned card.
    sticky_trigger = playground.get_by_role(
        "button", name="Details: Sticky for session"
    )
    sticky_trigger.click()
    expect(open_card).to_have_attribute("data-lf-pinned", "true")
    expect(open_card).to_have_attribute("popover", "")
    expect(sticky_trigger).to_have_attribute("aria-expanded", "true")
    expect(open_card.locator(".lf-playground-detail-close")).to_be_visible()
    open_card.get_by_text("Remembers wide width until you press Fit.").click()
    expect(open_card).to_have_count(1)
    expect(page.get_by_role("radio", name="Reset on panel close")).to_be_checked()
    expect(page.get_by_role("radio", name="Sticky for session")).not_to_be_checked()
    page.locator("#persist-close").hover()
    dwelt(page, "DWELL")
    expect(open_card.locator(".lf-playground-detail-title")).to_have_text(
        "Sticky for session"
    )

    # Close button dismisses and returns focus to the trigger; re-pinning then clicking
    # the info button toggles closed.
    open_card.locator(".lf-playground-detail-close").click()
    expect(open_card).to_have_count(0)
    expect(sticky_trigger).to_have_attribute("aria-expanded", "false")
    expect(sticky_trigger).to_be_focused()

    sticky_trigger.click()
    expect(open_card).to_have_count(1)
    sticky_trigger.click()
    expect(open_card).to_have_count(0)

    # Escape dismisses a pinned card.
    sticky_trigger.click()
    expect(open_card).to_have_count(1)
    page.keyboard.press("Escape")
    expect(open_card).to_have_count(0)

    # Switching from a standard tip preview (Reset) onto a surface control keeps the
    # focus preview open; Escape dismisses it.
    tab_onto(playground.get_by_role("button", name="Reset", exact=True))
    expect(page.locator("#lf-preview")).to_be_visible()
    tab_onto(page.get_by_role("radio", name="Reset on panel close"))
    expect(open_card).to_have_count(1)
    expect(open_card).to_have_attribute("popover", "hint")
    expect(open_card.locator(".lf-playground-detail-title")).to_have_text(
        "Reset on panel close"
    )
    page.keyboard.press("Escape")
    expect(open_card).to_have_count(0)

    # Hovering a detail option while an auto popover (Instruction) stands leaves the auto
    # popover open, and the first Escape closes only the detail hint preview.
    instruction = playground.locator("lf-playground-output")
    playground.get_by_role("button", name="Show instruction").click()
    expect(instruction).to_be_visible()
    page.locator("#persist-close").hover()
    dwelt(page, "DWELL")
    expect(open_card).to_have_count(1)
    expect(instruction).to_be_visible()
    page.keyboard.press("Escape")
    expect(open_card).to_have_count(0)
    expect(instruction).to_be_visible()
    page.keyboard.press("Escape")
    expect(instruction).to_be_hidden()

    # Tabbing onto a <legend> trigger previews the card, and pressing Enter transitions
    # it cleanly to a pinned auto dialog placed immediately after the trigger so Tab
    # reaches Close.
    legend_trigger = playground.get_by_role(
        "button", name="Details: When leaving a thread"
    )
    tab_onto(legend_trigger)
    expect(open_card).to_have_count(1)
    expect(open_card).to_have_attribute("popover", "hint")
    page.keyboard.press("Enter")
    expect(open_card).to_have_count(1)
    expect(open_card).to_have_attribute("data-lf-pinned", "true")
    expect(open_card).to_have_attribute("popover", "")
    page.keyboard.press("Tab")
    expect(open_card.locator(".lf-playground-detail-close")).to_be_focused()
    page.keyboard.press("Enter")
    expect(open_card).to_have_count(0)
    expect(legend_trigger).to_be_focused()

    # A quoted playground generates no detail triggers.
    quoted = source.replace(
        '<lf-group id="detail-ask" label="How should panel width behave?">',
        '<lf-sample id="quoted-detail" label="Option details">',
    ).replace("</lf-group>", "</lf-sample>")
    page = open_page(browser, serve(quoted))
    expect(
        page.locator("#detail-playground .lf-playground-detail-trigger")
    ).to_have_count(0)
