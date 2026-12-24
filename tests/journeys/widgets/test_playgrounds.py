"""Tests scheduled by the measured cost of their boundary."""

import io
import json

import pytest
from interact_support import wait_for
from PIL import Image, ImageChops
from playwright.sync_api import expect
from render_harness import (
    HELD_WIDGET,
    HELD_WIDGET_MODULE,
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
from leaf.source.render_probes import wait_until_ready
from leaf_dev.example_data import named_source

pytestmark = pytest.mark.shifts_unsurveyed


FILTERS_PAGE = leaf_page(
    "query configuration",
    """
<lf-group id="query-ask" label="Choose the alert query"><h1 id="query-ask-h">Choose the alert query</h1>
<lf-playground id="query-config" controls="top">
  <form>
  <lf-playground-preset id="preset-checkout-stream" label="Checkout stream">
    <lf-playground-setting for="stream" value="checkout"></lf-playground-setting>
  </lf-playground-preset>

  <fieldset id="stream"><legend>Event stream</legend><label id="stream-checkout"><input type="radio" name="stream" value="checkout" checked /> Checkout</label><label id="stream-billing"><input type="radio" name="stream" value="billing" /> Billing</label></fieldset>
  <input type="hidden" name="filters" value='{"region":"eu-west-1"}' />
  <div id="query-editor"><label for="region-filter">Region filter</label><input id="region-filter" type="text" form=""></div>
  <button type="reset">Reset</button><button>Use these settings</button></form>
  <p>Preview</p>
  <lf-playground-output><span id="task"></span></lf-playground-output>
</lf-playground></lf-group>
<script type="module">
  const form = document.querySelector("#query-config form");
  const editor = document.getElementById("region-filter");
  const say = (node, words) => {
    if (node.textContent !== words) node.textContent = words;
  };
  function draw() {
    const { region } = JSON.parse(form.elements.filters.value);
    if (editor.value !== region) editor.value = region;
    const stream = form.elements.stream?.value ?? "every";
    say(
      document.getElementById("task"),
      `Implement ${stream} alerts for region ${region}.`,
    );
    if (region === "broken-region")
      throw new Error("The query preview cannot draw broken-region");
  }
  editor.addEventListener("input", () => {
    const { filters } = form.elements;
    filters.value = JSON.stringify({ region: editor.value });
    filters.dispatchEvent(new Event("input", { bubbles: true }));
  });
  // The editor's own event bubbles through the form ahead of the field's.
  form.addEventListener("input", ({ target }) => target !== editor && draw());
  draw();
</script>
""",
)


def _field_values(playground):
    return playground.evaluate("""root => {
      const values = {};
      const controls = [...root.querySelectorAll('input[name], select[name], textarea[name]')]
        .filter(el => el.form && root.contains(el.form));
      for (const el of controls) {
        const name = el.name;
        if (el.type === 'checkbox') values[name] = el.checked;
        else if (el.type === 'radio') { if (el.checked) values[name] = el.value; }
        else if (el.type === 'range' || el.type === 'number')
          values[name] = el.value === '' ? null : Number(el.value);
        else values[name] = el.value;
      }
      return values;
    }""")


def playground_values(page):
    return _field_values(page.locator("#card-playground"))


def test_a_playground_records_an_edit_made_while_loading_or_as_the_page_leaves(
    browser, serve
):
    """An edit the pause hadn't recorded when the page reloads records as the page
    leaves, so the reload keeps it; one made while the page starts, before it
    presents, records as well. Leaving records nothing else, though
    a recorded value the controls can't hold draws as their default."""
    url = serve(PLAYGROUND_PAGE.replace("</main>", HELD_WIDGET + "</main>"))
    page = open_page(browser, url)
    title = page.locator('input[name="title"]')

    def titles():
        return [
            event["detail"]["values"]["title"]
            for event in events_model.read_events(serve.page_dir)
            if event.get("verb") == "tune"
        ]

    title.fill("Leaving note")
    page.reload()
    wait_until_ready(page)
    expect(title).to_have_value("Leaving note")
    assert titles()[-1:] == ["Leaving note"]

    held = []
    page.route(HELD_WIDGET_MODULE, lambda route: held.append(route))
    page.reload(wait_until="commit")
    holding(page, held, 1, "the reloaded page's other widget's module")
    expect(page.locator("#card-playground")).to_have_attribute("data-lf-rendered", "")
    title.fill("Loading note")
    page.keyboard.press("Tab")
    held[0].continue_()
    page.unroute(HELD_WIDGET_MODULE)
    wait_until_ready(page)
    wait_for(
        titles,
        lambda recorded: recorded[-1:] == ["Loading note"],
        failure="the edit made while the page started was never recorded",
    )

    values = {**playground_values(page), "radius": 40}
    response = post_event(
        page,
        url.rsplit("/versions/", 1)[0] + "/api/event",
        data={
            "kind": "action",
            "revision": events_model.read_events(serve.page_dir)[-1]["revision"],
            "widget": "card-playground",
            "verb": "tune",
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


def _values(playground):
    """The playground's values as it reflects them, the hidden field's read as JSON."""
    field = "data-lf-playground-field-"
    return {
        "stream": playground.get_attribute(f"{field}stream"),
        "filters": json.loads(playground.get_attribute(f"{field}filters")),
    }


def test_playground_keeps_a_page_scripts_edits_until_reset_or_a_new_choice(
    browser, serve
):
    """An input edit updates the shared configuration immediately, and reading or
    acknowledging it never replaces the draft. A new choice does; undoing or refusing
    one withdraws only the decision."""
    url = serve(FILTERS_PAGE)
    page = open_page(browser, url)
    playground = page.locator("#query-config")
    submit = playground.locator("[data-lf-playground-submit]")
    field = page.get_by_role("textbox", name="Region filter")
    field.fill("us-east-1")
    expect(playground.locator("lf-playground-output")).to_have_text(
        "Implement checkout alerts for region us-east-1."
    )
    field.press("ArrowLeft")
    billing = playground.get_by_role("radio", name="Billing", exact=True)
    # The radio is a dot at its option's corner; a user presses the words.
    option = playground.locator("#stream-billing")
    option.click()
    expect(billing).to_be_focused()
    expect(field).to_have_value("us-east-1")
    assert _values(playground)["filters"]["region"] == "us-east-1"

    field.fill("eu-north-1")
    playground.get_by_role("button", name="Checkout stream").click()
    expect(playground.get_by_role("button", name="Checkout stream")).to_be_focused()
    expect(field).to_have_value("eu-north-1")
    assert _values(playground) == {
        "stream": "checkout",
        "filters": {"region": "eu-north-1"},
    }

    playground.get_by_role("button", name="Undo preset").click()
    expect(billing).to_be_checked()
    expect(field).to_have_value("eu-north-1")
    playground.get_by_role("button", name="Reset", exact=True).click()
    expect(field).to_have_value("eu-west-1")
    field.fill("chosen-region")
    # Programmatic activation leaves focus in the field: input alone has committed it.
    # Hold the choice itself. The tune that records the field goes through, whether
    # the click commits it or the playground's pause commits it before the click.
    held = []

    def hold_choice(route):
        if route.request.post_data_json.get("verb") == "choose":
            held.append(route)
        else:
            route.continue_()

    page.route("**/api/event", hold_choice)
    with page.expect_request(
        lambda request: (
            "api/event" in request.url
            and request.post_data_json.get("verb") == "choose"
        )
    ):
        playground.get_by_role("button", name="Use these settings").evaluate(
            "button => button.click()"
        )
    holding(page, held, 1, "the query configuration")
    expect(submit).to_have_attribute("data-lf-playground-submit", "chosen")
    field.fill("unsent-region")
    expect(submit).to_have_attribute("data-lf-playground-submit", "edited")
    field.press("ArrowLeft")
    held[0].continue_()
    page.unroute("**/api/event")
    round_trip(page)
    choice = next(
        event
        for event in reversed(events_model.read_events(serve.page_dir))
        if event.get("widget") == "query-config" and event.get("verb") == "choose"
    )
    assert choice["detail"]["values"] == {
        "stream": "checkout",
        "filters": '{"region":"chosen-region"}',
    }
    expect(field).to_have_value("unsent-region")
    expect(submit).to_have_attribute("data-lf-playground-submit", "edited")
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
                "verb": verb,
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
    expect(submit).to_have_attribute("data-lf-playground-submit", "chosen")
    option.click()
    expect(submit).to_have_attribute("data-lf-playground-submit", "edited")
    round_trip(page)
    undo(page)
    expect(billing).not_to_be_checked()
    expect(field).to_have_value("chosen-region")
    expect(submit).to_have_attribute("data-lf-playground-submit", "chosen")
    page.reload()
    wait_until_ready(page)
    expect(field).to_have_value("chosen-region")
    expect(submit).to_have_attribute("data-lf-playground-submit", "chosen")

    # A refused choice leaves the configuration the user sent in the controls, to
    # send again, while the earlier choice stays decided.
    def refuse_choice(route):
        if route.request.post_data_json.get("verb") != "choose":
            route.continue_()
            return
        route.fulfill(
            status=400,
            json={"ok": False, "final": True, "error": "refused before append"},
        )

    page.route("**/api/event", refuse_choice)
    field.fill("refused-region")
    with sending(page, "the refused query configuration"):
        submit.click()
    expect(field).to_have_value("refused-region")
    expect(submit).to_have_attribute("data-lf-playground-submit", "edited")
    consume_browser_errors(page, http_error_console(400))
    page.unroute("**/api/event")


def test_a_short_workspace_shows_more_below_its_playground_regions(browser, serve):
    """In a workspace too short for them, the preview and the controls scroll, and each
    shows over its own content that more is below. Focus within a region lifts
    its cue, and reaching the end removes it. The notification playground's long list,
    without the footer that would stand at its lower edge, exercises the cue."""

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

    source = named_source("notification-playground").read_text()
    source = source.replace("<footer>", "<div>").replace("</footer>", "</div>")
    page = open_page(browser, serve(source))
    # At 530px tall the controls run past the rail's foot and scroll inside their pane.
    resized(page, 1100, 530)
    playground = page.locator("#notification-playground")
    controls = playground.locator("> form")
    assert controls.evaluate("el => el.scrollHeight > el.clientHeight + 1")
    expect(controls).to_have_attribute("data-lf-more-below", "")
    # The cue fades whatever reaches the box's foot, and where a gap between two
    # controls lands there depends on their leading, so the first control the box
    # cuts off is scrolled up until its label sits under the cue.
    controls.evaluate(
        """el => {
            const foot = el.getBoundingClientRect().top + el.clientTop + el.clientHeight;
            const cut = [...el.querySelectorAll(":scope > *")].find(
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
    reads another name."""
    source = leaf_page(
        "Option details",
        """<lf-group id="detail-ask" label="How should panel width behave?">
  <h2>How should panel width behave?</h2>
  <lf-playground id="detail-playground" data-width="available" controls="top">
    <form>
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
    <button>Use these settings</button></form>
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
        "() => [...document.querySelectorAll('#detail-playground form label')]"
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

    # Escape puts away a name's preview.
    name("Reset on panel close").hover()
    dwelt(page)
    expect(preview).to_contain_text("Returns to 540px on reopen.")
    put_preview_away(page)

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


def test_playground_candidates_keep_previews_operable_and_submit_one_choice(
    browser, serve
):
    source = leaf_page(
        "Choose the notification",
        """<lf-group id="candidates-q" label="Which notification?">
<lf-playground id="candidates" controls="top">
  <form id="candidates-settings"><label id="radius">Corner radius <input type="range" name="radius" min="0" max="24" value="10" /></label><button type="reset">Reset</button><button>Use these settings</button></form>
    <fieldset id="format"><legend>Notification</legend>
      <div id="format-banner"><label><input form="candidates-settings" type="radio" name="format" value="banner" checked /> Banner</label>
        <p>Checkout deployed.</p>
      </div>
      <div id="format-strip"><label><input form="candidates-settings" type="radio" id="format-strip-input" name="format" value="strip" /> Status strip</label>
        <label for="format-strip-input"><p>Checkout · deployed · 18 checks passed</p></label>
        <label>Preview title <input id="preview-title" value="Checkout"></label>
        <details><summary>Open preview</summary><p>Preview details</p></details>
      </div>
    </fieldset>
  <lf-playground-output>Build the <output for="format"></output>.</lf-playground-output>
</lf-playground></lf-group>""",
    )
    page = open_page(browser, serve(source))
    playground = page.locator("#candidates")
    strip = page.locator("#format-strip-input")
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
    expect(strip).to_be_checked()
    expect(preview).to_have_value("Release complete")
    round_trip(page)
    assert [
        (event["verb"], event["detail"]["values"])
        for event in events_model.read_events(serve.page_dir)[before:]
    ] == [("tune", {"format": "strip"})]
    page.reload()
    wait_until_ready(page)
    expect(strip).to_be_checked()
    page.get_by_role("button", name="Reset", exact=True).click()
    expect(page.get_by_role("radio", name="Banner", exact=True)).to_be_checked()
    page.get_by_text("Checkout · deployed · 18 checks passed", exact=True).click()
    expect(strip).to_be_checked()
    page.keyboard.press("ArrowLeft")
    expect(page.get_by_role("radio", name="Banner", exact=True)).to_be_checked()
    page.keyboard.press("ArrowRight")
    with sending(page, "the selected candidate"):
        page.get_by_role("button", name="Use these settings").click()
    choice = events_model.read_events(serve.page_dir)[-1]
    assert choice["detail"] == {
        "values": {"radius": 10, "format": "strip"},
        "changed": ["format"],
        "instruction": "Build the strip.",
    }
    quoted = source.replace(
        '<lf-playground id="candidates" controls="top">',
        '<lf-sample id="quoted-candidates" label="Notification comparison">'
        '<lf-playground id="candidates" controls="top">',
    ).replace("</lf-playground>", "</lf-playground></lf-sample>")
    page = open_page(browser, serve(quoted))
    expect(page.get_by_role("radio")).to_have_count(2)
    expect(page.locator("#candidates input[name]:enabled")).to_have_count(0)
    expect(page.get_by_text("Banner", exact=True)).to_be_visible()
    expect(page.get_by_text("Status strip", exact=True)).to_be_visible()
    expect(
        page.get_by_text("Checkout · deployed · 18 checks passed", exact=True)
    ).to_be_visible()
