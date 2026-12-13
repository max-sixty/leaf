"""Tests scheduled by the measured cost of their boundary."""

import io
import json

import pytest
from browser.widgets.test_playgrounds import (
    CONTRIBUTOR_PAGE,
    PAGE_ACTIONS_PAGE,
    QUERY_EDITOR_REGISTRY,
    TILE_TOOL_REGISTRY,
    TILE_TOOL_WIDGET,
    _field_values,
    playground_values,
)
from interact_support import wait_for
from PIL import Image, ImageChops
from playwright.sync_api import expect
from render_cases_navigation import actions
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
    put_preview_away,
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
import { defineWidget, drawAuthored, widgetProps, drawRoot } from "/runtime/effect-widget.js";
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
    return drawRoot(h, (root) => root.children(h.div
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
      )));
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
    # The user leaves the field, which records its words, so no unsent edit stands.
    field.blur()
    round_trip(page)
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
    # The render check reports the recorded words the other tab's settings replaced.
    consume_browser_errors(
        page,
        {
            "code": "words-left-screen",
            "words": "unsent-region",
            "place": ["input#region-filter"],
        },
    )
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
    preview = page.locator("#code-comparison-playground .lf-playground-stage")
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


def test_a_playground_name_explains_itself_to_the_pointer_and_the_keyboard_and_pins_its_card(
    browser, serve
):
    """A control's name written as an `lf-gloss`, in a `<legend>` or a `<label>`, explains
    it. Resting the pointer on the name, or Tab onto it, shows the explanation in the
    name's tooltip; pressing the name, or Enter on it, pins the explanation's card below
    the name, and a second press puts it away. A press on the name or in its card leaves
    the field its label names as it was, and the label names its field, the name before
    its field included where the label says `for`. A pinned card stays while the pointer
    reads another name, and an open Instruction stays while Escape puts away the tooltip
    over it."""
    source = leaf_page(
        "Option details",
        """<lf-group id="detail-ask" label="How should panel width behave?">
  <h2>How should panel width behave?</h2>
  <lf-playground id="detail-playground" data-width="available">
    <aside>
      <fieldset id="persist">
        <legend><lf-gloss>When leaving a thread<span popover>Controls whether wide mode persists across navigation.</span></lf-gloss></legend>
        <label id="persist-close"><input type="radio" name="persist" value="close" checked /> <lf-gloss>Reset on panel close<span popover>Returns to 540px on reopen.</span></lf-gloss></label>
        <label id="persist-sticky"><input type="radio" name="persist" value="sticky" /> <lf-gloss>Sticky for session<span popover>Remembers wide width until you press Fit.</span></lf-gloss></label>
        <label id="persist-thread"><input type="radio" name="persist" value="thread" /> Reset on thread switch</label>
      </fieldset>
      <label id="compact"><input type="checkbox" name="compact" /> <lf-gloss>Compact padding<span popover>Tightens vertical spacing.</span></lf-gloss></label>
      <label id="theme-field" for="theme"><lf-gloss>Theme<span popover>Sets the preview colour scheme.</span></lf-gloss></label>
      <select id="theme" name="theme">
        <option value="light" selected>Light</option>
        <option value="dark">Dark</option>
      </select>
    </aside>
    <p>Active: <output for="persist"></output></p>
    <lf-playground-output>Use <output for="persist"></output>.</lf-playground-output>
  </lf-playground>
</lf-group>""",
    )
    page = open_page(clocked(browser), serve(source))
    resized(page, 1280, 800)
    playground = page.locator("#detail-playground")
    preview = page.locator(".lf-preview")
    card = playground.locator(".lf-gloss-popover:popover-open")

    def name(words):
        return playground.locator("lf-gloss").filter(has_text=words)

    # Each label names its own field, the one whose name stands before it by `for`.
    assert page.evaluate(
        "() => [...document.querySelectorAll('#detail-playground aside label')]"
        ".map(label => label.control?.name)"
    ) == ["persist", "persist", "persist", "compact", "theme"]

    # Resting on a name shows its explanation in the name's tooltip, which stays while
    # the pointer moves onto it.
    name("Reset on panel close").hover()
    dwelt(page)
    expect(preview).to_contain_text("Returns to 540px on reopen.")
    expect(card).to_have_count(0)
    preview.hover()
    dwelt(page)
    expect(preview).to_contain_text("Returns to 540px on reopen.")

    # Pressing a name pins its card below the name and picks nothing; a press in the card
    # picks nothing either.
    sticky = name("Sticky for session")
    sticky.click()
    expect(card).to_have_text("Remembers wide width until you press Fit.")
    expect(sticky.locator(".lf-gloss-mark")).to_have_attribute("aria-expanded", "true")
    sticky_box = sticky.bounding_box()
    assert card.bounding_box()["y"] >= sticky_box["y"] + sticky_box["height"]
    card.click()
    expect(card).to_have_count(1)
    expect(page.get_by_role("radio").first).to_be_checked()
    expect(page.locator('input[value="sticky"]')).not_to_be_checked()

    # The pinned card stays while the pointer reads another name.
    name("Reset on panel close").hover()
    dwelt(page)
    expect(card).to_have_text("Remembers wide width until you press Fit.")

    # Pressing another name pins its card in place of the first, leaving its checkbox
    # as it was, and a second press puts it away; Escape puts away a pinned card too.
    compact = name("Compact padding")
    compact.click()
    expect(card).to_have_text("Tightens vertical spacing.")
    expect(page.locator('input[name="compact"]')).not_to_be_checked()
    compact.click()
    expect(card).to_have_count(0)
    sticky.click()
    expect(card).to_have_count(1)
    page.keyboard.press("Escape")
    expect(card).to_have_count(0)

    # A name's preview over the open Instruction leaves the Instruction open, and the
    # first Escape puts away only the preview.
    instruction = playground.locator("lf-playground-output")
    playground.get_by_role("button", name="Show instruction").click()
    expect(instruction).to_be_visible()
    name("Reset on panel close").hover()
    dwelt(page)
    expect(preview).to_contain_text("Returns to 540px on reopen.")
    put_preview_away(page)
    expect(instruction).to_be_visible()
    page.keyboard.press("Escape")
    expect(instruction).to_be_hidden()

    # Tab onto a name shows its explanation; Enter pins its card and Enter again puts it
    # away, with focus staying on the name.
    legend = playground.get_by_role("button", name="Explain “When leaving a thread”")
    page.mouse.move(2, 2)
    tab_onto(legend)
    expect(preview).to_contain_text(
        "Controls whether wide mode persists across navigation."
    )
    page.keyboard.press("Enter")
    expect(card).to_have_text("Controls whether wide mode persists across navigation.")
    expect(legend).to_have_attribute("aria-expanded", "true")
    page.keyboard.press("Enter")
    expect(card).to_have_count(0)
    expect(legend).to_be_focused()


def test_a_page_draws_the_actions_of_a_playground_without_controls(browser, serve):
    """A preview's contributor and instruction make a whole playground. With a
    submit button of the page's own, which a script may move, Leaf draws no rail or
    frame. The page's buttons, which its CSS styles, submit, undo and reset, by pointer
    and by the playground's keys."""
    page = open_page(
        browser,
        serve(
            PAGE_ACTIONS_PAGE,
            layer_registry=TILE_TOOL_REGISTRY,
            layer_widgets={"lf-tile-tool.js": TILE_TOOL_WIDGET},
        ),
    )
    playground = page.locator("#tile-config")
    tools = playground.locator("#tile-tools")
    save = playground.locator(".tile-save")
    expect(save).to_have_text("Keep this size")
    expect(save).to_have_attribute("data-lf-room", "Keep this size\nUndo choice")
    expect(
        playground.locator(".lf-playground-rail, .lf-playground-actions")
    ).to_have_count(0)
    # The page owns the whole surface. It can draw up to either edge without
    # knowing what elements Leaf generated around its controls.
    assert tools.bounding_box()["width"] == pytest.approx(
        playground.bounding_box()["width"], abs=0.5
    )
    assert save.evaluate("button => getComputedStyle(button).fontSize") == "19px"
    save_width = save.bounding_box()["width"]

    playground.get_by_role("button", name="Grow").click()
    with sending(page, "the tile size"):
        save.click()
    choice = events_model.read_events(serve.page_dir)[-1]
    assert choice["detail"] == {
        "values": {"tile": {"size": 3}},
        "instruction": "Make tiles 3 units.",
    }
    expect(save).to_have_text("Undo choice")
    assert save.bounding_box()["width"] == pytest.approx(save_width, abs=0.5)

    # The playground's digit presses the page's button: here it withdraws the choice.
    save.focus()
    with sending(page, "the withdrawal"):
        page.keyboard.press("1")
    assert events_model.read_events(serve.page_dir)[-1]["undoes"] == choice["id"]
    expect(save).to_have_text("Keep this size")
    assert save.bounding_box()["width"] == pytest.approx(save_width, abs=0.5)
    expect(tools).to_have_attribute("data-size", "3")

    reset = playground.get_by_role("button", name="Reset", exact=True)
    reset.evaluate(
        "button => { button.setAttribute('aria-disabled', 'true'); button.click(); }"
    )
    expect(tools).to_have_attribute("data-size", "3")
    reset.evaluate("button => button.removeAttribute('aria-disabled')")
    reset.click()
    expect(tools).to_have_attribute("data-size", "2")
    playground.get_by_role("button", name="Grow").click()
    page.keyboard.press("Alt+0")
    expect(tools).to_have_attribute("data-size", "2")

    # A page-authored submit button with inner markup preserves its nodes on mount,
    # switches to Undo choice while chosen, and restores its authored markup on undo;
    # Enter in either a playground text field or an enclosing page `<form>` does not
    # submit the playground button (the outer form still submits normally).
    rich_page = (
        PAGE_ACTIONS_PAGE.replace(
            '<lf-group id="tile-ask"',
            '<form id="outer" onsubmit="event.preventDefault(); this.dataset.submitted = '
            "new FormData(this).get('outer');\">"
            '<input type="text" name="outer" value="x">'
            '<lf-group id="tile-ask"',
        )
        .replace(
            "</lf-playground></lf-group>",
            "</lf-playground></lf-group></form>",
        )
        .replace(
            '<button type="submit" class="tile-save">Keep this size</button>',
            '<input type="text" name="note" value="check">'
            '<button type="submit" class="tile-save">'
            '<svg class="tile-icon" width="12" height="12" aria-hidden="true">'
            '<circle cx="6" cy="6" r="5"></circle></svg>'
            '<span class="tile-label">Keep this size</span></button>',
        )
    )
    page = open_page(
        browser,
        serve(
            rich_page,
            layer_registry=TILE_TOOL_REGISTRY,
            layer_widgets={"lf-tile-tool.js": TILE_TOOL_WIDGET},
        ),
    )
    rich_save = page.locator("#tile-config .tile-save")
    expect(rich_save.locator(":scope > svg.tile-icon")).to_have_count(1)
    expect(rich_save.locator(":scope > span.tile-label")).to_have_text("Keep this size")
    assert rich_save.evaluate("button => button.form") is None
    outer_input = page.locator('#outer input[name="outer"]')
    outer_input.focus()
    outer_input.press("Enter")
    round_trip(page)
    expect(page.locator("#outer")).to_have_attribute("data-submitted", "x")
    expect(rich_save.locator(":scope > span.tile-label")).to_have_text("Keep this size")
    assert actions(serve.page_dir) == []
    note = page.locator('#tile-config input[name="note"]')
    note.focus()
    note.press("Enter")
    round_trip(page)
    expect(rich_save.locator(":scope > span.tile-label")).to_have_text("Keep this size")
    assert actions(serve.page_dir) == []
    with sending(page, "the rich-button choice"):
        rich_save.click()
    expect(rich_save).to_have_text("Undo choice")
    with sending(page, "the rich-button withdrawal"):
        rich_save.click()
    expect(rich_save.locator(":scope > svg.tile-icon")).to_have_count(1)
    expect(rich_save.locator(":scope > span.tile-label")).to_have_text("Keep this size")


def test_playground_candidates_keep_previews_operable_and_submit_one_choice(
    browser, serve
):
    source = leaf_page(
        "Choose the notification",
        """<lf-group id="candidates-q" label="Which notification?">
<lf-playground id="candidates">
  <aside><label id="radius">Corner radius <input type="range" name="radius" min="0" max="24" value="10" /></label></aside>
    <fieldset id="format"><legend>Notification</legend>
      <div id="format-banner"><label><input type="radio" name="format" value="banner" checked /> Banner</label>
        <p>Checkout deployed.</p>
      </div>
      <div id="format-strip"><label><input type="radio" name="format" value="strip" /> Status strip</label>
        <p>Checkout · deployed · 18 checks passed</p>
        <label>Preview title <input id="preview-title" value="Checkout"></label>
        <details><summary>Open preview</summary><p>Preview details</p></details>
      </div>
    </fieldset>
  <lf-playground-output>Build the <output for="format"></output>.</lf-playground-output>
</lf-playground></lf-group>""",
    )
    page = open_page(browser, serve(source))
    playground = page.locator("#candidates")
    preview = page.locator("#preview-title")
    before = len(events_model.read_events(serve.page_dir))
    page.get_by_text("Open preview", exact=True).click()
    expect(page.get_by_text("Preview details", exact=True)).to_be_visible()
    preview.fill("Release complete")
    assert _field_values(playground) == {
        "radius": 10,
        "format": "banner",
    }
    page.get_by_role("radio", name="Banner", exact=True).press("ArrowRight")
    expect(page.get_by_role("radio", name="Status strip", exact=True)).to_be_checked()
    expect(preview).to_have_value("Release complete")
    round_trip(page)
    assert [
        (event["action"], event["detail"]["values"])
        for event in events_model.read_events(serve.page_dir)[before:]
    ] == [("tune", {"radius": 10, "format": "strip"})]
    page.reload()
    wait_until_ready(page)
    expect(page.get_by_role("radio", name="Status strip", exact=True)).to_be_checked()
    page.get_by_role("button", name="Reset", exact=True).click()
    expect(page.get_by_role("radio", name="Banner", exact=True)).to_be_checked()
    page.get_by_text("Checkout · deployed · 18 checks passed", exact=True).click()
    expect(page.get_by_role("radio", name="Status strip", exact=True)).to_be_checked()
    expect(page.get_by_role("radio", name="Status strip", exact=True)).to_be_focused()
    page.keyboard.press("ArrowLeft")
    expect(page.get_by_role("radio", name="Banner", exact=True)).to_be_checked()
    page.keyboard.press("ArrowRight")
    with sending(page, "the selected candidate"):
        page.get_by_role("button", name="Use these settings").click()
    choice = events_model.read_events(serve.page_dir)[-1]
    assert choice["detail"] == {
        "values": {"radius": 10, "format": "strip"},
        "instruction": "Build the strip.",
    }
    quoted = source.replace(
        '<lf-playground id="candidates">',
        '<lf-sample id="quoted-candidates" label="Notification comparison">'
        '<lf-playground id="candidates">',
    ).replace("</lf-playground>", "</lf-playground></lf-sample>")
    page = open_page(browser, serve(quoted))
    expect(page.get_by_role("radio")).to_have_count(2)
    expect(page.locator("#candidates input[name]:enabled")).to_have_count(0)
    expect(page.get_by_text("Banner", exact=True)).to_be_visible()
    expect(page.get_by_text("Status strip", exact=True)).to_be_visible()
    expect(
        page.get_by_text("Checkout · deployed · 18 checks passed", exact=True)
    ).to_be_visible()
