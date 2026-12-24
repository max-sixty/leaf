"""Playgrounds: first paint from authored defaults, the working state and contributor
drafts, sending a choice, quoted playgrounds, and their layout in a workspace."""

import json
import re
from datetime import UTC, datetime, timedelta
from html import escape

import pytest
from in_page import reading_regions, widgets_playgrounds, work_lists
from interact_support import append_command, freeze_events, leaf, state_json, wait_for
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_cases_layout import mark_edges, token_colour
from render_cases_navigation import actions
from render_harness import (
    PREVIEW,
    clocked,
    command_reference_rows,
    consume_browser_errors,
    delivered,
    displayed,
    dwelt,
    expect_questions,
    hold_routes,
    holding,
    http_error_console,
    leaf_page,
    margins_laid_out,
    open_page,
    panel_field,
    past_a_double_press,
    post_event,
    refuse,
    rendered,
    reported_browser_errors,
    resized,
    round_trip,
    scroll_settled,
    sending,
    stamp_page,
    tab_onto,
    take_browser_errors,
    told,
    undo,
    undo_offered,
    wait_for_revision,
    write,
)

from browser.margin import _comment_on
from browser.threads import open_panel_thread
from browser.widgets import (
    PLAYGROUND_PAGE,
)
from leaf.log import event_log as events_model
from leaf.source.render_probes import wait_until_ready
from leaf_dev.browser import open_questions, text_field
from leaf_dev.example_data import named_source

pytestmark = pytest.mark.shifts_unsurveyed


# A page that edits the `filters` field's region in a field of its own and writes the
# playground's instruction, both from a script, as a page does for a value no control
# holds. Its preview can't draw `broken-region`.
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


# Whether a node stands whole in the window.
IN_WINDOW = """node => {
  const box = node.getBoundingClientRect();
  return box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight
    && box.right <= innerWidth;
}"""
# Whether a button shows all its words and stands clear of Leaf's panel.
CLEAR_OF_LEAF = """node => {
  const [box, panel] = [node, document.querySelector('.lf-floating-panel')]
    .map((each) => each.getBoundingClientRect());
  const apart = box.right <= panel.left || box.left >= panel.right
    || box.bottom <= panel.top || box.top >= panel.bottom;
  return apart && node.scrollWidth <= node.clientWidth
    && node.scrollHeight <= node.clientHeight;
}"""
# Whether nothing stands over the middle of a node.
UNCOVERED = """node => {
  const box = node.getBoundingClientRect();
  return node.contains(document.elementFromPoint(
    box.left + box.width / 2, box.top + box.height / 2));
}"""


def test_a_hidden_field_holds_what_a_page_script_edits(browser, serve):
    """A value no control holds is JSON in a hidden field a page script draws and writes.
    The playground records, resets and submits it with no control of its own,
    and the instruction it sends is what the script wrote beside the edit."""
    start = FILTERS_PAGE.index('  <fieldset id="stream">')
    end = FILTERS_PAGE.index('  <input type="hidden"')
    source = FILTERS_PAGE[:start] + FILTERS_PAGE[end:]
    start = source.index("  <lf-playground-preset")
    end = source.index('  <input type="hidden"')
    page = open_page(browser, serve(source[:start] + source[end:]))
    playground = page.locator("#query-config")
    field = page.get_by_role("textbox", name="Region filter")

    # An edit no event ends, as the caret still in its field, is recorded once input
    # pauses, so a reload keeps it.
    field.fill("us-east-1")
    wait_for(
        lambda: [
            event["detail"]["values"]
            for event in events_model.read_events(serve.page_dir)
            if event.get("verb") == "tune"
        ],
        lambda tunes: tunes[-1:] == [{"filters": '{"region":"us-east-1"}'}],
        failure="the paused edit was never recorded",
    )
    page.reload()
    wait_until_ready(page)
    expect(field).to_have_value("us-east-1")
    playground.get_by_role("button", name="Reset", exact=True).click()
    expect(field).to_have_value("eu-west-1")

    # The press follows the edit at once, so it sends the words that edit wrote.
    field.fill("ap-south-1")
    with sending(page, "the script's configuration"):
        playground.get_by_role("button", name="Use these settings").click()
    instruction = "Implement every alerts for region ap-south-1."
    assert actions(serve.page_dir)[-1]["detail"] == {
        "values": {"filters": '{"region":"ap-south-1"}'},
        "changed": ["filters"],
        "instruction": instruction,
    }
    undo(page)
    expect(playground).not_to_have_attribute("data-lf-playground-chosen")
    expect(field).to_have_value("ap-south-1")


def test_playground_controls_take_focus_from_editors_and_keep_candidate_focus(
    browser, serve, subtests
):
    """Moving from an editor among the controls to a slider leaves the next key on that
    slider, rather than silently changing the editor the user just left."""
    source = FILTERS_PAGE.replace(
        '  <input type="hidden"',
        """  <label id="limit">Maximum results <input type="range" name="limit" min="1" max="6" value="4" /></label>
  <input type="hidden\"""",
    ).replace(
        """</div>
  <button type="reset">Reset</button><button>Use these settings</button></form>""",
        """
    <label>Native range<input form="" id="native-range" type="range"></label>
    <label>Region choice<select form="" id="native-select"><option>Europe</option><option>Asia</option></select></label>
    <label>Include archived<input form="" id="native-checkbox" type="checkbox"></label>
    <label>All regions<input form="" id="native-radio" type="radio"></label>
    <label>Notes<textarea form="" id="native-textarea">Keep the stable release.</textarea></label>
    <div id="native-editable" contenteditable="true" aria-label="Description"><span>Release report</span></div>
    <button id="editor-button" type="button">Add filter</button>
    </div>
  <button type="reset">Reset</button><button>Use these settings</button></form><div>
    <label>Candidate input<input id="candidate-input" value="Compare this focus ring"></label>
    <button id="candidate-button" type="button">Candidate button</button>
    <input id="candidate-input-button" type="button" value="Candidate input button">
    <input id="candidate-input-submit" type="submit" value="Candidate submit">
    <input id="candidate-input-reset" type="reset" value="Candidate reset">
    <input id="candidate-input-image" type="image" alt="Candidate image button"></div>""",
    )
    source = source.replace(
        "</head>",
        "<style>#candidate-input:focus {outline: 4px solid violet}</style></head>",
    )
    context = browser.new_context(
        viewport={"width": 1600, "height": 1000}, has_touch=True
    )
    page = open_page(browser, serve(source), context=context)
    slider = page.get_by_role("slider", name="Maximum results")
    field = page.get_by_role("textbox", name="Region filter")
    for route in ("click", "tap"):
        for selector in (
            "#region-filter",
            "#native-range",
            "#native-select",
            "#native-checkbox",
            "#native-radio",
            "#native-textarea",
            "#native-editable span",
            "#editor-button",
        ):
            with subtests.test(route=route, editor=selector):
                getattr(page.locator(selector), route)()
                if selector == "#native-select":
                    page.keyboard.press("Escape")
                if route == "tap":
                    box = slider.bounding_box()
                    slider.tap(position={"x": 2, "y": box["height"] / 2})
                    expect(slider).to_have_value("1")
                    slider.tap(position={"x": box["width"] - 2, "y": box["height"] / 2})
                    expect(slider).to_have_value("6")
                else:
                    slider.click()
                    page.keyboard.press("Home")
                    page.keyboard.press("ArrowRight")
                    expect(slider).to_have_value("2")
                    expect(slider).to_be_focused()
                expect(field).to_have_value("eu-west-1")
    # A keyboard arrival, rather than a pointer press, likewise operates the range.
    page.get_by_role("button", name="Checkout stream", exact=True).click()
    page.keyboard.press("Tab")
    page.keyboard.press("Tab")
    expect(slider).to_be_focused()
    page.keyboard.press("End")
    expect(slider).to_have_value("6")
    # Focus belongs to the candidate's purpose, including an input's focus treatment.
    for selector in (
        "#candidate-input",
        "#candidate-button",
        "#candidate-input-button",
        "#candidate-input-submit",
        "#candidate-input-reset",
        "#candidate-input-image",
    ):
        with subtests.test(candidate=selector):
            candidate = page.locator(selector)
            candidate.click()
            slider.click()
            assert candidate.evaluate("button => button.matches(':focus')")
            if selector == "#candidate-input":
                assert (
                    candidate.evaluate("input => getComputedStyle(input).outlineWidth")
                    == "4px"
                )


@pytest.mark.parametrize(
    "browser_fixture", ["browser", "firefox_browser", "webkit_browser"]
)
def test_playground_range_preserves_preview_focus_without_cancelling_native_drag(
    request, browser_fixture, serve, subtests
):
    source = FILTERS_PAGE.replace(
        '  <button type="reset">',
        """  <label id="limit">Maximum results <input type="range" name="limit" min="1" max="6" value="1" /></label>
  <button type="reset">""",
    ).replace(
        "  <lf-playground-output>",
        """  <label>Candidate<input id="candidate-input" value="Focus treatment"></label>
  <lf-sample id="candidate-sample" label="Sample candidate">
    <template id="candidate-document" data-sample>
      <input id="sample-input" value="Sample focus treatment">
    </template>
  </lf-sample>
  <lf-playground-output>""",
    )
    page = open_page(request.getfixturevalue(browser_fixture), serve(source))

    def expect_focused(target):
        node = target.element_handle()
        node.owner_frame().wait_for_function(
            "element => element.matches(':focus')", arg=node
        )

    slider = page.get_by_role("slider", name="Maximum results")
    editor = page.get_by_role("textbox", name="Region filter")
    candidate = page.locator("#candidate-input")
    sample = page.frame_locator("#candidate-sample iframe").locator("#sample-input")
    # Operate the fresh sample before keyboard focus has visited any parent control.
    sample.click()
    expect_focused(sample)
    sample.element_handle().owner_frame().wait_for_function("document.hasFocus()")
    box = slider.bounding_box()
    slider.click(position={"x": box["width"] - 2, "y": box["height"] / 2})
    expect(slider).to_have_value("6")
    expect_focused(sample)
    sample.element_handle().owner_frame().wait_for_function("document.hasFocus()")
    for target in (candidate, sample):
        with subtests.test(candidate="sample" if target is sample else "input"):
            slider.focus()
            page.keyboard.press("Home")
            target.click()
            expect_focused(target)
            if target is sample:
                target.element_handle().owner_frame().wait_for_function(
                    "document.hasFocus()"
                )
            box = slider.bounding_box()
            slider.click(position={"x": box["width"] - 2, "y": box["height"] / 2})
            expect(slider).to_have_value("6")
            expect_focused(target)
            slider.focus()
            page.keyboard.press("Home")
            target.click()
            expect_focused(target)
            if target is sample:
                target.element_handle().owner_frame().wait_for_function(
                    "document.hasFocus()"
                )
            page.mouse.move(box["x"] + 8, box["y"] + box["height"] / 2)
            page.mouse.down()
            expect_focused(target)
            page.mouse.move(
                box["x"] + box["width"] - 8, box["y"] + box["height"] / 2, steps=5
            )
            expect(slider).to_have_value("6")
            expect_focused(target)
            page.mouse.move(box["x"] + box["width"] + 20, box["y"] + box["height"] / 2)
            page.mouse.up()
            expect_focused(target)
            if target is sample:
                target.element_handle().owner_frame().wait_for_function(
                    "document.hasFocus()"
                )
                for _ in range(10):
                    page.keyboard.press("Shift+Tab")
                    if editor.evaluate("e => e.matches(':focus')"):
                        break
            else:
                editor.click()
            edited = "sample-value" if target is sample else "native-value"
            page.keyboard.press("ControlOrMeta+A")
            page.keyboard.type(edited)
            expect(editor).to_be_focused()
            expect(editor).to_have_value(edited)
    # A cancelled native default can leave the preview in place. Neither a cancelled
    # press nor replacing its candidate may claim a later deliberate editor arrival.
    for ending in ("cancel", "replace"):
        with subtests.test(ending=ending):
            candidate.click()
            slider.evaluate(
                "e => e.addEventListener('mousedown', event => event.preventDefault(), {once:true})"
            )
            page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
            page.mouse.down()
            if ending == "cancel":
                # Through a handle: a role locator's `dispatch_event` reads the
                # slider's `aria-labelledby` in the page's world as well as Playwright's
                # own, which crashes Firefox (microsoft/playwright#43967).
                slider.element_handle().dispatch_event("pointercancel")
            else:
                candidate.evaluate(
                    "e => {const replacement=e.cloneNode(true);replacement.setAttribute('value','Second candidate');e.replaceWith(replacement)}"
                )
            page.mouse.up()
            editor.click()
            page.keyboard.press("ControlOrMeta+A")
            page.keyboard.type(ending)
            expect(editor).to_be_focused()
            expect(editor).to_have_value(ending)


def test_keyboard_can_take_a_range_while_the_preview_preserving_press_is_held(
    browser, serve
):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Keyboard during a range press",
                """
<lf-group id="ring-ask" label="Choose a ring"><h1 id="ring-ask-h">Choose a ring</h1>
<lf-playground id="ring">
  <form><label id="width">Width <input type="range" name="width" min="1" max="4" value="2" /></label></form>
  <label>Candidate<input value="Focus treatment"></label>
</lf-playground></lf-group>
""",
            )
        ),
    )
    candidate = page.get_by_role("textbox", name="Candidate")
    slider = page.get_by_role("slider", name="Width")
    candidate.click()
    box = slider.bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.down()
    expect(candidate).to_be_focused()
    page.keyboard.press("Shift+Tab")
    expect(slider).to_be_focused()
    page.mouse.up()
    expect(slider).to_be_focused()
    page.keyboard.press("Home")
    page.keyboard.press("ArrowRight")
    expect(slider).to_have_value("2")


def test_a_playground_sends_its_instruction_with_its_blocks(browser, serve):
    source = FILTERS_PAGE.replace(
        '<span id="task"></span>',
        """<p>Implement <output for="stream"></output> alerts.</p>
        <ul><li>Region: eu-west-1</li><li>Keep the stable release available.</li></ul>
        <p>Record these settings.<br>Show me the config diff.</p>
        <pre>mode: stable
  </pre>""",
    ).replace("<p>Preview</p>", '<p id="task">Preview</p>')
    page = open_page(browser, serve(source))
    playground = page.locator("#query-config")
    instruction = (
        "Implement checkout alerts.\nRegion: eu-west-1\nKeep the stable release available."
        "\nRecord these settings.\nShow me the config diff.\nmode: stable"
    )
    with sending(page, "the authored configuration"):
        playground.get_by_role("button", name="Use these settings").click()
    assert actions(serve.page_dir)[-1]["detail"]["instruction"] == instruction


def test_playground_select_keeps_the_same_working_configuration(browser, serve):
    """A select uses the native picker and the playground's one restoration and
    decision path, including withdrawal of a submitted choice."""
    start = FILTERS_PAGE.index('  <fieldset id="stream">')
    end = FILTERS_PAGE.index('  <input type="hidden"')
    source = (
        FILTERS_PAGE[:start] + '<label id="stream">Event stream <select name="stream">'
        '<option value="checkout" selected>Checkout</option>'
        '<option value="billing">Billing</option>'
        '<option value="audit; display: none">Audit</option></select></label>\n'
        + FILTERS_PAGE[end:]
    )
    page = open_page(browser, serve(source))
    playground = page.locator("#query-config")
    stream = playground.get_by_role("combobox", name="Event stream")
    expect(stream).to_have_value("checkout")
    page.get_by_role("textbox", name="Region filter").focus()
    stream.click()
    expect(stream).to_be_focused()
    stream.press("Escape")
    stream.press("b")
    expect(stream).to_have_value("billing")
    expect(playground.locator("lf-playground-output")).to_have_text(
        "Implement billing alerts for region eu-west-1."
    )
    page.reload()
    wait_until_ready(page)
    expect(stream).to_have_value("billing")
    playground.get_by_role("button", name="Checkout stream").click()
    expect(stream).to_have_value("checkout")
    # The option is one field value, even when it looks like a CSS declaration.
    stream.select_option("audit; display: none")
    expect(playground).to_have_attribute(
        "data-lf-playground-field-stream", "audit; display: none"
    )
    expect(playground).to_be_visible()
    playground.get_by_role("button", name="Reset", exact=True).click()
    expect(playground).to_have_attribute("data-lf-playground-field-stream", "checkout")
    stream.select_option("billing")
    with sending(page, "the chosen event stream"):
        playground.get_by_role("button", name="Use these settings").click()
    round_trip(page)
    choice = next(
        event
        for event in reversed(events_model.read_events(serve.page_dir))
        if event.get("widget") == "query-config" and event.get("verb") == "choose"
    )
    assert choice["detail"]["values"]["stream"] == "billing"
    assert choice["detail"]["instruction"] == (
        "Implement billing alerts for region eu-west-1."
    )
    undo(page)
    expect(stream).to_have_value("billing")


def test_a_multiple_select_sends_and_restores_every_option_it_selects(browser, serve):
    """A `<select multiple>` holds every option it selects: the instruction and the
    choice name each pick, a reload selects them all again, and a preset that names its
    options in any order selects them and still reads as pressed after a reload."""
    source = leaf_page(
        "Rollout regions",
        '<lf-group id="rollout-q" label="Which regions?"><lf-playground id="rollout" controls="top">'
        '<form><lf-playground-preset id="preset-east" label="East">'
        '<lf-playground-setting for="regions" value="ap-south us-east">'
        "</lf-playground-setting></lf-playground-preset>"
        '<label id="regions">Regions <select name="regions" multiple>'
        '<option value="eu-west" selected>EU West</option>'
        '<option value="us-east">US East</option>'
        '<option value="ap-south">AP South</option></select></label>'
        "<button>Use these settings</button></form>"
        "<p>Preview</p>"
        '<lf-playground-output>Roll out to <output for="regions"></output>.'
        "</lf-playground-output></lf-playground></lf-group>",
    )
    page = open_page(browser, serve(source))
    playground = page.locator("#rollout")
    regions = playground.get_by_role("listbox", name="Regions")
    regions.select_option(["eu-west", "ap-south"])
    expect(playground.locator("lf-playground-output")).to_have_text(
        "Roll out to eu-west, ap-south."
    )
    expect(playground).to_have_attribute(
        "data-lf-playground-field-regions", "eu-west ap-south"
    )
    with sending(page, "the chosen regions"):
        playground.get_by_role("button", name="Use these settings").click()
    choice = next(
        event
        for event in reversed(events_model.read_events(serve.page_dir))
        if event.get("widget") == "rollout" and event.get("verb") == "choose"
    )
    assert choice["detail"]["values"] == {"regions": ["eu-west", "ap-south"]}
    page.reload()
    wait_until_ready(page)
    expect(regions).to_have_values(["eu-west", "ap-south"])
    east = playground.get_by_role("button", name="East", exact=True)
    with sending(page, "the preset's regions"):
        east.click()
    expect(regions).to_have_values(["us-east", "ap-south"])
    page.reload()
    wait_until_ready(page)
    expect(regions).to_have_values(["us-east", "ap-south"])
    expect(east).to_have_attribute("aria-pressed", "true")


def test_playground_preview_stays_readable_until_its_controls_load(browser, serve):
    """Authored content is readable while loading; upgrade applies control defaults."""
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    held = []
    page.route("**/widgets/lf-playground.js", lambda route: held.append(route))
    with page.expect_request("**/widgets/lf-playground.js"):
        page.goto(serve(PLAYGROUND_PAGE), wait_until="commit")
    displayed(page)
    assert held
    assert page.evaluate("() => !customElements.get('lf-playground')")
    card = page.locator("#playground-card")
    expect(card).to_be_visible()
    expect(card).to_contain_text("Card preview")
    expect(card).to_contain_text("Open until dusk.")
    held.pop().continue_()
    wait_until_ready(page)
    expect(card).to_have_css("border-radius", "12px")
    expect(card).to_have_css("border-top-color", "rgb(79, 118, 111)")
    expect(page.locator("#card-playground")).to_have_attribute(
        "data-lf-playground-field-tone", "quiet"
    )
    assert (
        card.evaluate("e => getComputedStyle(e, '::before').content") == '"Field note"'
    )


def undo_from_done(page, question):
    """Take an answer back from its row under Questions' Done."""
    view = open_questions(page)
    view.get_by_text(re.compile("^Done")).first.click()
    row = view.locator(f".lf-fp-work-item[data-lf-key='{question}']")
    row.locator(".lf-fp-work-line").click()
    row.get_by_role("button", name="Undo").click()


def playground_values(page):
    return _field_values(page.locator("#card-playground"))


def test_a_playground_keeps_one_typed_working_state_until_the_user_chooses(
    browser, serve
):
    """The accent is typed in capitals, so the state the page keeps, writes into its
    instruction and sends is the colour's one lowercase spelling, the colour field's
    own."""
    page = open_page(browser, serve(PLAYGROUND_PAGE))
    playground = page.locator("#card-playground")
    before = len(events_model.read_events(serve.page_dir))
    assert _field_values(playground) == {
        "accent": "#4f766f",
        "compact": False,
        "radius": 12,
        "title": "Field note",
        "tone": "quiet",
    }

    radius = playground.get_by_role("slider", name="Corner radius")
    for _ in range(5):
        radius.press("ArrowRight")
    playground.get_by_role("switch", name="Compact spacing").press("Space")
    playground.get_by_role("radio", name="Quiet", exact=True).press("ArrowRight")
    playground.get_by_label("Accent", exact=True).fill("#8B4A5F")
    page.locator('input[name="title"]').fill("Ridge note; alert")
    page.keyboard.press("Tab")
    round_trip(page)

    # Each committed edit records the settings, asking nothing of the agent.
    tunes = events_model.read_events(serve.page_dir)[before:]
    assert {event["verb"] for event in tunes} == {"tune"}
    assert not any(event["attention"] for event in tunes)
    assert tunes[-1]["detail"]["values"] == _field_values(playground)
    assert _field_values(playground) == {
        "accent": "#8b4a5f",
        "compact": True,
        "radius": 17,
        "title": "Ridge note; alert",
        "tone": "bold",
    }
    expect(playground).to_have_attribute(
        "data-lf-playground-field-title", "Ridge note; alert"
    )
    expect(page.locator("#playground-card")).to_have_css("border-radius", "17px")
    expect(page.locator("#playground-card")).to_have_css("padding", "8px")
    assert (
        page.locator("#playground-card").evaluate(
            "element => getComputedStyle(element, '::before').content"
        )
        == '"Ridge note; alert"'
    )
    expect(page.locator("#card-instruction")).to_have_text(
        "Use a 17px radius, compact spacing set to on, a bold tone, #8b4a5f accents, "
        "and the title Ridge note; alert."
    )
    # Chromium quotes a family name with a space in it, Firefox serializes it bare.
    expect(page.locator("#card-instruction")).to_have_css(
        "font-family",
        re.compile(r'^system-ui, -apple-system, "?Segoe UI"?, sans-serif$'),
    )
    expect(page.locator("#card-instruction")).to_have_css("font-size", "14px")

    with sending(page, "the playground configuration"):
        playground.get_by_role("button", name="Use these settings").click()
    action = events_model.read_events(serve.page_dir)[-1]
    assert action["verb"] == "choose"
    assert action["detail"] == {
        "values": {
            "accent": "#8b4a5f",
            "compact": True,
            "radius": 17,
            "title": "Ridge note; alert",
            "tone": "bold",
        },
        "changed": ["radius", "compact", "tone", "accent", "title"],
        "instruction": (
            "Use a 17px radius, compact spacing set to on, a bold tone, #8b4a5f accents, "
            "and the title Ridge note; alert."
        ),
    }

    sent = action["detail"]["values"]
    send = playground.locator("[data-lf-playground-submit]")
    expect(send).to_have_attribute("aria-pressed", "true")
    expect(playground).to_have_attribute(
        "data-lf-playground-chosen", json.dumps(sent, separators=(",", ":"))
    )

    page.reload()
    wait_until_ready(page)
    expect(page.locator("#card-instruction")).to_contain_text("17px radius")
    assert _field_values(playground)["title"] == "Ridge note; alert"
    # The playground keeps the words typed in its fields, so none join the page's draft.
    expect(panel_field(page)).to_have_js_property("value", "")
    sent = action["detail"]["values"]
    send = playground.locator("[data-lf-playground-submit]")
    expect(send).to_have_attribute("aria-pressed", "true")
    expect(playground).to_have_attribute(
        "data-lf-playground-chosen", json.dumps(sent, separators=(",", ":"))
    )
    title = playground.get_by_label("Title", exact=True)
    title.fill("Another title")
    expect(send).to_have_attribute("title", "Changed since you sent it to Claude")
    expect(playground).not_to_have_attribute("data-lf-playground-chosen")
    title.fill("Ridge note; alert")
    expect(playground).to_have_attribute(
        "data-lf-playground-chosen", json.dumps(sent, separators=(",", ":"))
    )
    page.route(
        "**/api/event",
        lambda route: route.fulfill(
            status=400,
            json={"ok": False, "final": True, "error": "refused before append"},
        ),
    )
    # In a field the key takes back typing.
    send.focus()
    undo_offered(page)
    with sending(page, "the refused undo"):
        page.keyboard.press("ControlOrMeta+z")
    expect(send).to_have_attribute("aria-pressed", "true")
    consume_browser_errors(page, http_error_console(400))
    page.unroute("**/api/event")

    # The choice the user made before the reload is theirs to take back from Questions.
    with sending(page, "the undo from Questions"):
        undo_from_done(page, "widget:card-playground")
    assert events_model.read_events(serve.page_dir)[-1]["kind"] == "undo"
    expect(playground).not_to_have_attribute("data-lf-playground-chosen")
    expect(title).to_have_value("Ridge note; alert")


def test_a_secret_typed_in_a_playground_stays_in_its_field(browser, serve):
    """What a user types in a field for a password, a card number, its security code or a
    one-time code, in the form that is sent or in one that isn't, reaches no file the page
    keeps, nothing the agent is handed, no exported copy, no storage of the tab's and no
    attribute the preview reads, before they send or after. The other fields go as they do
    without it, a form of a password alone still sends its answer, and a reload empties
    the secret ones."""

    def ask(name, scene, fields):
        return f"""<lf-playground id="{name}" label="Which {name}?">{scene}
<form>{fields}<button>Send</button></form></lf-playground>"""

    kinds = {
        "scene-key": 'type="password"',
        "key": 'type="password"',
        "card": 'autocomplete="section-pay billing CC-Number"',
        "csc": 'autocomplete="cc-csc"',
        "otp": 'inputmode="numeric" autocomplete="one-time-code"',
        "pin": 'type="password"',
    }
    codes = '<textarea name="codes" autocomplete="one-time-code"></textarea>'

    def secret(name):
        return f'<label>{name} <input {kinds[name]} name="{name}"></label>'

    account = ask(
        "account",
        f"<form>{secret('scene-key')}</form>",
        '<label>Name <input name="who" autocomplete="cc-name"></label>'
        + "".join(map(secret, ("key", "card", "csc", "otp")))
        + f"<label>codes {codes}</label>",
    )
    source = leaf_page(
        "Sign in", f"<h1>Sign in</h1>{account}{ask('token', '', secret('pin'))}"
    )
    page = open_page(browser, live_url(serve(source)))
    typed = {name: f"hunter-{name}" for name in (*kinds, "codes")}

    def shown():
        fields = page.locator("lf-playground :is(input, textarea)")
        return dict(fields.evaluate_all("all => all.map((f) => [f.name, f.value])"))

    def only_in_their_fields(*said):
        held = page.evaluate(
            "() => JSON.stringify([{...sessionStorage}, {...localStorage}, history.state])"
            " + document.documentElement.outerHTML"
        )
        for path in serve.page_dir.rglob("*"):
            if path.is_file():
                held += path.read_bytes().decode(errors="replace")
        assert [each for each in said if "Ada" not in each] == []
        held += "".join(said)
        assert [words for words in typed.values() if words in held] == []

    with sending(page, "the settings"):
        for name, words in typed.items():
            page.locator(f"[name={name}]").fill(words)
        page.locator("[name=who]").fill("Ada")
        page.get_by_role("heading", name="Sign in").click()
    comment = {"kind": "comment", "author": "user", "revision": 1, "text": "This one?"}
    asked = append_command(
        serve.page_dir, {**comment, "anchor": {"element": "account"}}
    )
    only_in_their_fields(json.dumps(freeze_events(serve.page_dir, [asked])))
    for name, values in (("account", {"who": "Ada"}), ("token", {})):
        with sending(page, f"the {name}"):
            page.locator(f"#{name}").get_by_role("button", name="Send").click()
        assert actions(serve.page_dir)[-1]["detail"]["values"] == values
    assert shown() == {**typed, "who": "Ada"}
    copy = serve.page_dir.with_name("copy.html")
    exported = leaf(
        "page", "export", serve.page_dir, "--draft", "--runtime", "-o", copy
    )
    assert exported.exit_code == 0, exported.output
    only_in_their_fields(copy.read_text())
    page.reload()
    wait_until_ready(page)
    assert shown() == {**dict.fromkeys(typed, ""), "who": "Ada"}
    expect(panel_field(page)).to_have_js_property("value", "")
    only_in_their_fields()


def test_a_password_a_page_shows_stays_out_of_the_record(browser, serve):
    """A page's own Show password button makes its field a text field. What the user
    typed there before and after stays out of the log, whatever else in the form they go
    on to edit or send."""
    source = leaf_page(
        "Sign in",
        """<h1>Sign in</h1><lf-playground id="account" label="Which account?"><form>
<label>Password <input type="password" name="key"></label>
<button type="button" id="show">Show password</button>
<label>Name <input name="who"></label><button>Send</button></form></lf-playground>
<script>document.getElementById("show").onclick = () => {
  document.querySelector("[name=key]").type = "text"; };</script>""",
    )
    page = open_page(browser, live_url(serve(source)))
    key = page.locator("[name=key]")
    key.press_sequentially("hunter")
    with sending(page, "the name"):
        page.get_by_role("button", name="Show password").click()
        expect(key).to_have_attribute("type", "text")
        key.press_sequentially("2")
        page.locator("[name=who]").fill("Ada")
        page.get_by_role("heading", name="Sign in").click()
    with sending(page, "the account"):
        page.get_by_role("button", name="Send").click()
    # A field that changes type puts the caret at its start in some browsers.
    expect(key).to_have_value(re.compile("^2?hunter2?$"))
    assert actions(serve.page_dir)[-1]["detail"]["values"] == {"who": "Ada"}
    assert "hunter" not in json.dumps(events_model.read_events(serve.page_dir))


def test_a_revision_keeps_edits_that_the_new_fields_can_hold(browser, serve):
    """Redrawing a field keeps typed words. Replacing a picked option restores the
    field's default even when the revision changed no defaults."""
    page = open_page(browser, live_url(serve(PLAYGROUND_PAGE)))
    page.get_by_role("radio", name="Bold").check()
    title = page.get_by_label("Title", exact=True)
    title.fill("Ridge note")
    page.keyboard.press("Tab")
    round_trip(page)
    label = re.search(r'<label id="title">.*?</label>', PLAYGROUND_PAGE, re.S)
    assert label
    label = label[0]
    revised = PLAYGROUND_PAGE.replace(label, f'<div id="box">{label}</div>')
    (serve.page_dir / "index.html").write_text(
        revised.replace("bold", "calm").replace("Bold", "Calm")
    )
    expect(page.locator("#box")).to_be_visible()
    expect(title).to_have_value("Ridge note")
    expect(panel_field(page)).to_have_js_property("value", "")
    expect(page.get_by_role("radio", name="Quiet")).to_be_checked()
    expect(page.locator("#card-instruction")).to_contain_text("a quiet tone")
    with sending(page, "the revised card"):
        page.get_by_role("button", name="Use these settings").click()
    choice = actions(serve.page_dir)[-1]["detail"]
    assert choice["values"]["title"] == "Ridge note"
    assert choice["values"]["tone"] == "quiet"
    assert "a quiet tone" in choice["instruction"]


DINNER_ASKS = (
    "sent",
    "edited",
    "withdrawn",
    "unsent",
    "renamed",
    "enlarged",
    "restated",
    "restated-sent",
    "joining",
    "leaving",
)


def _dinner_form(ask, widget, fields, again=""):
    return f"""<lf-group id="{ask}-ask"><h2>The {ask} ask</h2>
<lf-playground id="{widget}" {again}><form>{fields}<button>Send it</button></form>
<lf-playground-output>Cook these.</lf-playground-output></lf-playground></lf-group>"""


def _dinner_asks(turn):
    first = turn == "first"

    def ask(name):
        kept = name in ("renamed", "enlarged", "restated", "restated-sent")
        field = f"{name}-{turn}" if name == "renamed" else name
        grows = name == "enlarged" and not first
        control = "<textarea {}></textarea>" if grows else "<input {}>"
        by_id = control.format(f'id="{name}-field" name="{field}-id"')
        by_name = control.format(f'name="{field}-name"')
        by_id = f"<label>{name} by id {by_id}</label>"
        if name == ("joining" if first else "leaving"):
            return f"<p>{by_id}</p>"
        fields = by_id + f"<label>{name} by name {by_name}</label>"
        again = "restated" if name.startswith("restated") and not first else ""
        if name in ("joining", "leaving"):
            fields = by_id
        return _dinner_form(name, name if kept else f"{name}-{turn}", fields, again)

    cards = "".join(
        f'''<lf-card id="{who}" label="{who}"><label>{who} by id
<input id="{who}-note" name="note"></label></lf-card>'''
        for who in (("ann", "bob") if first else ("bob",))
    )
    board = f"""<lf-board id="cooks"><lf-column id="cooking" label="Cooking">{cards}
</lf-column></lf-board>"""
    asks = "".join(map(ask, DINNER_ASKS)) + board if turn else ""
    return leaf_page("Dinners", f"<h1>Dinners</h1>{asks}")


@pytest.mark.parametrize("arrives", ["live", "live after a reload", "while away"])
def test_only_words_the_agent_lacks_outlive_their_form(browser, serve, arrives):
    """Words the agent has go with their question. Words the user edited since sending,
    took back or never sent stay in their field while the next version has it, a form
    asked again included, and else move to Leaf's own box, each once. No field that asks
    something else takes them: one of another widget or of none, or of another name."""
    page = open_page(browser, live_url(serve(_dinner_asks("first"))))
    labels = page.locator("main label")
    box = panel_field(page)

    def shown():
        return dict(
            labels.evaluate_all(
                "all => all.map((label) =>"
                " [label.innerText.trim().replace(/\\s+/g, ' '), label.control.value])"
            )
        )

    def fill(ask, words):
        for field in labels.filter(has_text=re.compile(rf"^\s*{ask} by")).all():
            field.locator("input").fill(words)

    def of(*asks):
        return {k: v for k, v in typed.items() if k.split(" by ")[0] in asks}

    def in_box(words):
        said = box.evaluate("box => box.value").split("\n\n")
        assert sorted(said) == sorted(
            f"{label}: {each}" for label, each in words.items()
        )

    for ask in (*DINNER_ASKS, "ann", "bob"):
        fill(ask, f"Curry for {ask}")
        if ask in ("sent", "edited", "withdrawn", "restated-sent"):
            with sending(page, "the choice"):
                page.locator(f"#{ask}-ask [data-lf-playground-submit]").click()
        if ask == "edited":
            fill(ask, "Pasta instead")
    page.get_by_role("heading", name="Dinners").click()
    round_trip(page)
    typed = shown()
    if arrives == "live after a reload":
        page.reload()
        wait_until_ready(page)
        assert shown() == typed
        expect(box).to_have_js_property("value", "")
    past_a_double_press(page)
    with sending(page, "the withdrawal"):
        page.locator("#withdrawn-ask [data-lf-playground-submit]").click()
    if arrives == "while away":
        page.goto("about:blank")
        stamp_page(serve.page_dir, _dinner_asks("second"), "the next questions")
        page.go_back()
        wait_until_ready(page)
    else:
        stamp_page(serve.page_dir, _dinner_asks("second"), "the next questions")
        wait_for_revision(page, 2)
    round_trip(page)
    stay = of("enlarged", "restated", "bob")
    assert shown() == {k: stay.get(k, "") for k in typed if k not in of("ann")}
    sent = of("sent", "restated-sent")
    unsent = {k: v for k, v in typed.items() if k not in sent}
    in_box({k: v for k, v in unsent.items() if k not in stay})

    # The question asked again gets the same answer, which the user doesn't send.
    fill("restated-sent", "Curry for restated-sent")
    page.get_by_role("heading", name="Dinners").click()
    round_trip(page)
    stamp_page(serve.page_dir, _dinner_asks(None), "no questions")
    wait_for_revision(page, 3)
    round_trip(page)
    in_box(unsent | of("restated-sent"))
    # The words watch reports each field that left with words it saw typed, sent or not.
    consume_browser_errors(page, {"code": "words-left-screen"})


@pytest.mark.parametrize("later", ["laminate", "ash", "copper", "late copper", None])
def test_a_choice_changed_after_sending_outlives_a_rewrite_of_its_form(
    browser, serve, later
):
    """The agent marks a form `restated` to put the worktop on what the user's words asked
    for, writing the rest of what they sent into it. The worktop they picked since, which
    it was never told of, stands. One the rewrite no longer offers can't be held, so the
    form takes the agent's, as it does without a later pick, or where what they changed
    since is the tap, even one still being typed as the rewrite arrives."""

    def source(options, checked, tap="", again=""):
        worktops = "".join(
            f'<label><input type="radio" name="worktop" value="{each}"'
            f"{' checked' if each == checked else ''}> {each}</label>"
            for each in options
        )
        return leaf_page(
            "Kitchen",
            f"""<h1>Kitchen</h1><lf-group id="ask"><h2>Which kitchen?</h2>
<lf-playground id="kitchen" {again}><form>{worktops}
<label>Tap <input name="tap" value="{tap}"></label><button>Send</button></form>
<lf-playground-output>Build it.</lf-playground-output></lf-playground></lf-group>""",
        )

    offered = ("laminate", "ash", "oak", "quartz")
    page = open_page(browser, live_url(serve(source(offered, "laminate"))))
    page.get_by_label("Tap").fill("brass")
    page.get_by_role("radio", name="quartz").check()
    with sending(page, "the kitchen"):
        page.get_by_role("button", name="Send").click()
    rewritten = source(("laminate", "oak", "quartz"), "oak", "brass", "restated")
    tap = page.get_by_label("Tap")
    if later == "late copper":
        tap.press("End")
        stamp_page(serve.page_dir, rewritten, "oak")
    if later:
        with sending(page, "the change they don't send"):
            if later.endswith("copper"):
                tap.fill("copper")
            else:
                page.get_by_role("radio", name=later).check()
    tap.blur()
    if later != "late copper":
        stamp_page(serve.page_dir, rewritten, "oak")
    wait_for_revision(page, 2)
    shown = "laminate" if later == "laminate" else "oak"
    for _ in range(2):
        expect(page.get_by_role("radio", name=shown)).to_be_checked()
        expect(tap).to_have_value(
            "copper" if later and later.endswith("copper") else "brass"
        )
        page.reload()
        wait_until_ready(page)


def test_a_sent_form_with_one_setting_asked_again_keeps_the_rest(browser, serve):
    """The user rewrites a letter, picks a tap, and sends them at once. The agent marks
    one setting `restated`: the form asks again, unsent, with everything they set in it,
    after a reload too, and one press sends it."""

    def source(restated=""):
        return leaf_page(
            "Kitchen",
            f"""<h1>Kitchen</h1><lf-group id="ask"><h2>Which kitchen?</h2>
<lf-playground id="kitchen"><form><p id="taps"{restated}><label>Tap
<input name="tap" value="steel"></label></p>
<label>Letter <textarea name="letter">Dear both,</textarea></label>
<button>Send</button></form>
<lf-playground-output>Order it.</lf-playground-output></lf-playground></lf-group>""",
        )

    page = open_page(browser, live_url(serve(source())))
    tap, letter = page.get_by_label("Tap"), page.get_by_label("Letter")
    send = page.get_by_role("button", name="Send")
    tap.fill("brass")
    letter.fill("Dear Ana,\n\nThe quartz, please.")
    with sending(page, "the kitchen"):
        send.click()
    expect(send).to_have_attribute("aria-pressed", "true")
    expect_questions(page, 0)

    stamp_page(serve.page_dir, source(" restated"), "the brass tap costs more")
    wait_for_revision(page, 2)
    for _ in range(2):
        expect(tap).to_have_value("brass")
        expect(letter).to_have_value("Dear Ana,\n\nThe quartz, please.")
        expect(send).to_have_attribute("aria-pressed", "false")
        expect_questions(page, 1)
        page.reload()
        wait_until_ready(page)
    with sending(page, "the same kitchen again"):
        send.click()
    expect(send).to_have_attribute("aria-pressed", "true")
    expect_questions(page, 0)


def test_words_sent_while_the_next_version_waits_do_not_come_back(browser, serve):
    """A version without the form waits while the user types in it, and lands once they
    press Submit. Its save that gives another field an id leaves that field's words
    alone."""

    def source(why, form=""):
        why = f"<p><label>Why <input {why}></label></p>"
        return leaf_page("Dinners", f"<h1>Dinners</h1>{form}{why}")

    form = _dinner_form("dinner", "dinners", '<label>Dish <input name="dish"></label>')
    page = open_page(browser, live_url(serve(source("", form))))
    why = page.get_by_label("Why")
    why.fill("Because")
    page.locator("[name=dish]").fill("Curry on Friday")
    stamp_page(serve.page_dir, source('id="why"'), "no form")
    told(page)
    expect(page.locator("[name=dish]")).to_have_value("Curry on Friday")
    page.locator("[data-lf-playground-submit]").click()
    wait_for_revision(page, 2)
    round_trip(page)
    assert actions(serve.page_dir)[-1]["verb"] == "choose"
    expect(why).to_have_value("Because")
    expect(panel_field(page)).to_have_js_property("value", "")
    consume_browser_errors(page, {"code": "words-left-screen"})


def test_a_number_beside_a_slider_follows_it_after_a_save_changes_it(browser, serve):
    """A save that changes the number written in an `<output>`, or writes one in an empty
    one, leaves it following its slider, in the page and in the words sent. A script's own
    words stay its own, though the page's markup holds the same ones."""

    def source(rows, drawn=None):
        drawn = rows if drawn is None else drawn
        return leaf_page(
            "Rows",
            f"""<h1>Rows</h1><lf-playground id="rows" label="How many rows?"><form>
<label>Rows <input type="range" name="row" min="1" max="9" value="{rows}"></label>
<output for="row" id="number">{rows}</output> <output for="row" id="words">{rows} rows tall</output>
<button>Use it</button></form><lf-playground-output>Draw <output for="row">{drawn}</output>
rows.</lf-playground-output></lf-playground>""",
        ).replace(
            "</body>",
            """<script>
  const draw = () => {
    const { value } = document.querySelector("[name=row]");
    document.getElementById("words").textContent = `${value} rows tall`;
  };
  document.addEventListener("input", draw);
  draw();
</script></body>""",
        )

    page = open_page(browser, live_url(serve(source(3, ""))))
    slider = page.get_by_role("slider", name="Rows")

    def says(rows):
        expect(slider).to_have_value(str(rows))
        expect(page.locator("#number")).to_have_text(str(rows))
        expect(page.locator("#rows lf-playground-output")).to_have_text(
            f"Draw {rows} rows."
        )

    says(3)
    words = page.locator("#words")
    expect(words).to_have_text("3 rows tall")
    stamp_page(
        serve.page_dir, source(3, "").replace("<h1>Rows", "<h1>Rows again"), "a title"
    )
    wait_for_revision(page, 2)
    says(3)
    expect(words).to_have_text("3 rows tall")
    stamp_page(serve.page_dir, source(5), "five rows")
    wait_for_revision(page, 3)
    says(5)
    expect(words).to_have_text("5 rows tall")
    slider.press("ArrowRight")
    says(6)
    expect(words).to_have_text("6 rows tall")
    stamp_page(serve.page_dir, source(2), "two rows")
    wait_for_revision(page, 4)
    says(6)
    slider.press("ArrowRight")
    says(7)
    expect(words).to_have_text("7 rows tall")


@pytest.mark.parametrize("own", ["", " or so"])
@pytest.mark.parametrize("saved", [False, True])
def test_words_a_page_script_writes_in_a_playground_stay_its_own(
    browser, serve, saved, own
):
    """What a page script writes in the playground's own elements, an `<output>` among
    them, is what the page shows and the agent gets, on arrival and after a save that
    changes the same words, whether the markup holds the script's words or others."""

    def source(shelves):
        words = f"{shelves} shelves for £{shelves}0"
        return leaf_page(
            "Shelves",
            f"""<h1>Shelves</h1><lf-playground id="shelves" label="How many shelves?"><form>
<label><span class="said">{words}</span> <input type="range" name="count" min="1" max="9"
value="{shelves}"></label><label for="wood" class="said">{words}</label>
<select name="wood" id="wood"><option value="pine" class="said">{words}</option></select>
<p class="said">{words}</p><button class="said">{words}</button></form>
<lf-playground-output>Put up <b class="said">{words}</b>:
<output for="count" class="said">{words}</output>.</lf-playground-output></lf-playground>""",
        ).replace(
            "</body>",
            f"""<script>
  const price = () => {{
    const {{ value }} = document.querySelector("[name=count]");
    const words = `${{value}} shelves for £${{value}}0{own}`;
    for (const node of document.querySelectorAll("#shelves .said"))
      if (node.textContent !== words) node.textContent = words;
  }};
  document.addEventListener("input", price);
  price();
</script></body>""",
        )

    page = open_page(browser, live_url(serve(source(3))))

    def says(shelves):
        words = f"{shelves} shelves for £{shelves}0{own}"
        expect(page.locator("#shelves .said")).to_have_text([words] * 7)
        return f"Put up {words}: {words}."

    said = says(3)
    if saved:
        stamp_page(serve.page_dir, source(5), "five shelves")
        wait_for_revision(page, 2)
        said = says(5)
    round_trip(page)
    with sending(page, "the shelves"):
        page.locator("#shelves button").click()
    assert actions(serve.page_dir)[-1]["detail"]["instruction"] == said
    page.locator("[name=count]").press("ArrowRight")
    says(6 if saved else 4)


def test_a_revision_changing_an_untouched_field_default_updates_open_tab(
    browser, serve
):
    """When a live revision changes an untouched field's authored text, an open tab shows
    and submits the new wording rather than writing the initial default back over it."""
    source = leaf_page(
        "Revised draft",
        """<h1>Approve reply</h1>
<lf-group id="reply-q" label="Approve reply">
  <lf-playground id="reply-pg"><form>
    <label for="reply-body">Reply wording</label>
    <textarea id="reply-body" name="reply" rows="3">
Affected 43 customer workspaces.</textarea>
  <button>Record approved reply</button></form>
    <lf-playground-output>Record: <output for="reply"></output></lf-playground-output></lf-playground>
</lf-group>""",
    )
    page = open_page(browser, live_url(serve(source)))
    playground = page.locator("#reply-pg")
    reply = page.get_by_label("Reply wording", exact=True)
    expect(reply).to_have_value("Affected 43 customer workspaces.")

    (serve.page_dir / "index.html").write_text(source.replace("43", "34"))
    expect(reply).to_have_value("Affected 34 customer workspaces.")
    expect(playground.locator("output")).to_have_text(
        "Affected 34 customer workspaces."
    )

    with sending(page, "the revised playground wording"):
        playground.get_by_role("button", name="Record approved reply").click()
    action = events_model.read_events(serve.page_dir)[-1]
    assert action["verb"] == "choose"
    assert action["detail"] == {
        "values": {"reply": "Affected 34 customer workspaces."},
        "changed": [],
        "instruction": "Record: Affected 34 customer workspaces.",
    }


def test_an_author_can_revise_a_field_the_user_left_alone(browser, serve):
    """What the user set is theirs in the page's next version, and a field they never
    touched takes the author's new value, before and after a reload."""

    def source(soup, tart):
        ticked = {True: " checked", False: ""}
        return leaf_page(
            "Menu",
            f"""<h1>Menu</h1><lf-playground id="menu" label="Which dishes stay?"><form>
<label><input type="checkbox" name="soup"{ticked[soup]}> Soup</label>
<label><input type="checkbox" name="tart"{ticked[tart]}> Tart</label>
<button>Send my menu</button></form></lf-playground>""",
        )

    page = open_page(browser, live_url(serve(source(True, False))))
    soup, tart = (page.get_by_role("checkbox", name=name) for name in ("Soup", "Tart"))
    with sending(page, "the user's edit"):
        soup.uncheck()
    assert actions(serve.page_dir)[-1]["detail"] == {"values": {"soup": False}}

    stamp_page(serve.page_dir, source(True, True), "tart is on")
    wait_for_revision(page, 2)
    expect(tart).to_be_checked()
    expect(soup).not_to_be_checked()
    page.reload()
    wait_until_ready(page)
    expect(tart).to_be_checked()
    expect(soup).not_to_be_checked()
    with sending(page, "the menu"):
        page.get_by_role("button", name="Send my menu").click()
    assert actions(serve.page_dir)[-1]["detail"] == {
        "values": {"soup": False, "tart": True},
        "changed": ["soup"],
    }


def test_going_back_on_what_was_sent_outlasts_an_author_who_took_it_up(browser, serve):
    """The user sends quartz, then goes back to laminate, which the page opened on. The
    author, who has only the quartz, writes it into the page. The form keeps the
    laminate, before and after a reload, and the agent reads that the user has it."""

    def source(top):
        tops = "".join(
            f'<label><input type="radio" name="top" value="{each}"'
            f"{' checked' if each == top else ''}> {each.capitalize()}</label>"
            for each in ("laminate", "quartz")
        )
        return leaf_page(
            "Worktop",
            f"""<h1>Worktop</h1><lf-playground id="worktop" label="Which worktop?">
<form>{tops}<button>Order it</button></form></lf-playground>""",
        )

    page = open_page(browser, live_url(serve(source("laminate"))))
    laminate = page.get_by_label("Laminate")
    page.get_by_label("Quartz").check()
    with sending(page, "the quartz"):
        page.get_by_role("button", name="Order it").click()
    with sending(page, "the way back"):
        laminate.check()

    stamp_page(serve.page_dir, source("quartz"), "Quartz it is")
    wait_for_revision(page, 2)
    expect(laminate).to_be_checked()
    page.reload()
    wait_until_ready(page)
    expect(laminate).to_be_checked()
    held = {
        each["verb"]: each["detail"] for each in state_json(serve.page_dir)["state"]
    }
    assert held["choose"]["values"] == {"top": "quartz"}
    assert held["tune"]["values"] == {"top": "laminate"}


def test_a_script_has_the_last_word_on_what_it_works_out(browser, serve):
    """A total the script works out from the user's quantity follows the author's new
    price, though the old total was recorded beside the quantity. A field the script only
    clears as another is set comes back as the user left it."""

    def source(price):
        return leaf_page(
            "Order",
            f"""<h1>Order</h1><lf-playground id="order" label="How many?"><form id="order-form">
<label>Quantity <input type="number" name="qty" value="1"></label>
<label>Instead <input name="instead"></label><input type="hidden" name="total" value="">
<button>Order them</button></form></lf-playground><script>
  const {{ qty, instead, total }} = document.getElementById("order-form").elements;
  const work = () => {{ total.value = String(qty.value * {price}); }};
  qty.addEventListener("input", () => {{ work(); if (instead.value) instead.value = ""; }});
  work();
</script>""",
        )

    page = open_page(browser, live_url(serve(source(10))))
    quantity, instead = page.get_by_label("Quantity"), page.get_by_label("Instead")
    total = page.locator("[name=total]")
    quantity.fill("3")
    instead.fill("Two trays")
    with sending(page, "the order so far"):
        page.keyboard.press("Tab")
    recorded = {"qty": 3, "instead": "Two trays", "total": "30"}
    assert actions(serve.page_dir)[-1]["detail"]["values"] == recorded

    (serve.page_dir / "index.html").write_text(source(12))
    expect(total).to_have_value("36")
    expect(quantity).to_have_value("3")
    expect(instead).to_have_value("Two trays")
    page.reload()
    wait_until_ready(page)
    expect(total).to_have_value("36")
    expect(instead).to_have_value("Two trays")
    with sending(page, "the order"):
        page.get_by_role("button", name="Order them").click()
    values = actions(serve.page_dir)[-1]["detail"]["values"]
    assert values == {**recorded, "total": "36"}


@pytest.mark.parametrize("sends", [True, False])
@pytest.mark.parametrize("kind", ["classic", "module"])
def test_a_field_starts_where_a_script_leaves_it_and_is_the_users_once_set(
    browser, serve, kind, sends
):
    """A page's script fills a box, saying so with an event as it draws from it, and ticks
    another without one, each time the page loads. The form, its sentence and Reset start
    from that. Emptying one and unticking the other, as the
    markup has them, is the user's doing: it is recorded, and stands after a reload, where
    the script works the rest out from it."""
    tag = '<script type="module">' if kind == "module" else "<script>"
    source = leaf_page(
        "Van",
        f"""<h1>Van</h1><lf-playground id="van" label="Which van?"><form id="van-form">
<label>Packers <input type="number" name="packers"></label>
<label><input type="checkbox" name="lift"> Tail lift</label>
<label>Note <input name="note"></label>
<lf-playground-output>Book <output for="packers"></output> packers, with the tail lift
<output for="lift"></output>.</lf-playground-output>
<button>Book it</button><button type="reset">Reset</button></form>
<p id="cost"></p></lf-playground>{tag}
  const {{ packers, lift }} = document.getElementById("van-form").elements;
  packers.addEventListener("input", () => {{
    cost.textContent = `£${{packers.value * 100}}`;
  }});
  packers.value = 5;
  packers.dispatchEvent(new Event("input", {{ bubbles: true }}));
  lift.checked = true;
</script>""",
    )
    page = open_page(browser, live_url(serve(source)))
    packers, lift = page.get_by_label("Packers"), page.get_by_label("Tail lift")
    note, sentence = page.get_by_label("Note"), page.locator("lf-playground-output")

    def shows(number, ticked, words, cost):
        expect(packers).to_have_value(number)
        expect(lift).to_be_checked(checked=ticked)
        expect(sentence).to_contain_text(words)
        expect(page.locator("#cost")).to_have_text(cost)

    filled = ("5", True, "Book 5 packers, with the tail lift on.", "£500")
    shows(*filled)
    stamp_page(serve.page_dir, source.replace("<h1>Van<", "<h1>The van<"), "Titled")
    wait_for_revision(page, 2)
    shows(*filled)
    if sends:
        with sending(page, "the form as the script filled it"):
            page.get_by_role("button", name="Book it").click()
        sent = actions(serve.page_dir)[-1]["detail"]
        assert sent["values"] == {"packers": 5, "lift": True, "note": ""}
        assert sent["changed"] == []
    with sending(page, "no lift"):
        lift.uncheck()
    packers.fill("")
    with sending(page, "no packers"):
        packers.press("Tab")
    theirs = {"packers": None, "lift": False}
    assert actions(serve.page_dir)[-1]["detail"]["values"] == theirs
    page.reload()
    wait_until_ready(page)
    shows("", False, "packers, with the tail lift off.", "£0")
    note.fill("Side door")
    with sending(page, "the note"):
        note.press("Tab")
    values = actions(serve.page_dir)[-1]["detail"]["values"]
    assert values == {**theirs, "note": "Side door"}
    if not sends:
        with sending(page, "the reset"):
            page.get_by_role("button", name="Reset", exact=True).click()
        shows(*filled)
        assert actions(serve.page_dir)[-1]["detail"]["values"] == {}


@pytest.mark.parametrize("sends", [True, False])
def test_a_script_that_resets_the_form_at_load_leaves_what_the_user_set(
    browser, serve, sends
):
    """A reset the page's script asks for as it loads is part of how the form starts, and
    takes back nothing of the user's, in the form or in the log. Their own still does."""
    source = leaf_page(
        "Van",
        """<h1>Van</h1><lf-playground id="van" label="Which van?"><form id="van-form">
<label>Packers <input type="number" name="packers" value="4"></label>
<label>Note <input name="note"></label>
<button>Book it</button><button type="reset">Reset</button></form></lf-playground>
<script>document.getElementById("van-form").reset();</script>""",
    )
    page = open_page(browser, live_url(serve(source)))
    packers, note = page.get_by_label("Packers"), page.get_by_label("Note")
    packers.fill("9")
    note.fill("Side door")
    with sending(page, "both settings"):
        note.press("Tab")
    if sends:
        with sending(page, "the form"):
            page.get_by_role("button", name="Book it").click()
    before = actions(serve.page_dir)
    for _ in range(2):
        page.reload()
        wait_until_ready(page)
        expect(packers).to_have_value("9")
        expect(note).to_have_value("Side door")
    round_trip(page)
    assert actions(serve.page_dir) == before
    with sending(page, "the reset"):
        page.locator("#van [type=reset]").click()
    if not sends:
        expect(packers).to_have_value("4")
        assert _last_values(serve.page_dir) == [{}]


def test_a_new_scripts_value_fills_only_what_the_user_left_alone(browser, serve):
    """The author's next version has the page's script fill the form with other values. One
    the user sent stands, and one they changed since, and a field they never touched takes
    the script's new value."""

    def source(packers, boxes):
        return leaf_page(
            "Van",
            f"""<h1>Van</h1><lf-playground id="van" label="Which van?"><form id="van-form">
<label>Packers <input type="number" name="packers"></label>
<label>Boxes <input type="number" name="boxes"></label>
<label><input type="checkbox" name="lift"> Tail lift</label>
<button>Book it</button></form></lf-playground><script>
  const {{ packers, boxes, lift }} = document.getElementById("van-form").elements;
  packers.value = {packers};
  boxes.value = {boxes};
  lift.checked = true;
</script>""",
        )

    page = open_page(browser, live_url(serve(source(5, 20))))
    packers, boxes = page.get_by_label("Packers"), page.get_by_label("Boxes")
    lift = page.get_by_label("Tail lift")
    packers.fill("3")
    with sending(page, "the form"):
        page.get_by_role("button", name="Book it").click()
    sent = {"packers": 3, "boxes": 20, "lift": True}
    assert actions(serve.page_dir)[-1]["detail"]["values"] == sent
    with sending(page, "no lift"):
        lift.uncheck()
    stamp_page(serve.page_dir, source(8, 30), "More to move")
    wait_for_revision(page, 2)
    for _ in range(2):
        wait_until_ready(page)
        expect(packers).to_have_value("3")
        expect(lift).not_to_be_checked()
        expect(boxes).to_have_value("30")
        page.reload()
    wait_until_ready(page)
    assert actions(serve.page_dir)[-1]["detail"]["values"] == {
        "packers": 3,
        "lift": False,
    }


def _slow_van(serve, late=""):
    """A form that one of the page's scripts fills as it loads, before another arrives,
    which runs `late`."""
    source = leaf_page(
        "Van",
        """<h1>Van</h1><lf-playground id="van" label="Which van?"><form id="van-form">
<label>Packers <input type="number" name="packers"></label>
<label>Note <input name="note"></label>
<label><input type="checkbox" name="lift"> Tail lift</label>
<lf-playground-output>Book <output for="packers"></output> packers.</lf-playground-output>
<button>Book it</button><button type="reset">Reset</button></form></lf-playground>
<script>
  const { packers } = document.getElementById("van-form").elements;
  packers.value = 5;
  packers.dispatchEvent(new Event("input", { bubbles: true }));
</script><script src="page/held.js"></script>""",
    )
    return live_url(serve(source, page_files={"held.js": late}))


def _last_values(page_dir):
    return [each["detail"]["values"] for each in actions(page_dir)][-1:]


def test_words_typed_while_a_page_script_loads_are_the_users(browser, serve):
    """The user reloads before their words are saved, and writes others while one of the
    page's scripts is still loading, which then writes over them. The later words stand,
    and what the scripts filled is where each field starts, for the sentence and Reset."""
    late = 'document.querySelector("[name=note]").value = "None";'
    page = open_page(browser, _slow_van(serve, late))
    note, packers = page.get_by_label("Note"), page.get_by_label("Packers")
    page.route("**/api/event", refuse)
    note.fill("Side door")
    with hold_routes(page, "**/held.js") as held:
        page.reload(wait_until="commit")
        holding(page, held, 1, "the page's script")
        expect(packers).to_have_value("5")
        expect(note).to_have_value("Side door")
        page.unroute("**/api/event", refuse)
        note.fill("Back gate")
        note.press("Tab")
        wait_for(
            lambda: _last_values(serve.page_dir),
            lambda last: last == [{"note": "Back gate"}],
            failure="the later words were never saved alone",
        )
    wait_until_ready(page)
    expect(note).to_have_value("Back gate")
    expect(page.locator("lf-playground-output")).to_contain_text("Book 5 packers.")
    with sending(page, "the lift"):
        page.get_by_label("Tail lift").check()
    assert _last_values(serve.page_dir) == [{"note": "Back gate", "lift": True}]
    with sending(page, "the reset"):
        page.get_by_role("button", name="Reset", exact=True).click()
    expect(packers).to_have_value("5")
    expect(note).to_have_value("None")
    assert _last_values(serve.page_dir) == [{}]


@pytest.mark.parametrize("fails", ["hangs", "throws", "is missing"])
def test_a_page_script_that_fails_leaves_the_form_working(browser, serve, fails):
    """The form shows what the user had set, and records and sends what they do next."""
    page = open_page(browser, _slow_van(serve))
    note, lift = page.get_by_label("Note"), page.get_by_label("Tail lift")
    note.fill("Side door")
    with sending(page, "the note"):
        note.press("Tab")

    def fail(route):
        if fails == "throws":
            route.fulfill(content_type="text/javascript", body="throw new Error('no')")
        elif fails == "is missing":
            route.fulfill(status=404, body="")
        else:
            unanswered.append(route)

    unanswered = []

    def said(*verbs):
        return [each["verb"] for each in actions(serve.page_dir)] == list(verbs)

    with hold_routes(page):
        page.route("**/held.js", fail)
        page.reload(wait_until="commit")
        expect(note).to_have_value("Side door")
        expect(page.get_by_label("Packers")).to_have_value("5")
        lift.check()
        wait_for(lambda: said("tune", "tune"), bool, failure="the lift was never saved")
        page.get_by_role("button", name="Book it").click()
        wait_for(
            lambda: said("tune", "tune", "choose"), bool, failure="it was never sent"
        )
        sent = {"packers": 5, "note": "Side door", "lift": True}
        assert _last_values(serve.page_dir) == [sent]
        # Firefox reports a script that never came, once the test has ended.
        for route in unanswered:
            route.fulfill(content_type="text/javascript", body="")
    take_browser_errors(page)


def test_words_added_to_a_saved_note_while_a_script_loads_join_it(browser, serve):
    """A reload shows the note the user had saved before the page's scripts have run, so
    what they add meanwhile goes on the end of it."""
    page = open_page(browser, _slow_van(serve))
    note = page.get_by_label("Note")
    note.fill("Side door")
    with sending(page, "the note"):
        note.press("Tab")
    with hold_routes(page, "**/held.js") as held:
        page.reload(wait_until="commit")
        holding(page, held, 1, "the page's script")
        expect(note).to_have_value("Side door")
        note.press("End")
        note.press_sequentially(", by noon")
    wait_until_ready(page)
    expect(note).to_have_value("Side door, by noon")
    note.press("Tab")
    wait_for(
        lambda: _last_values(serve.page_dir),
        lambda last: last == [{"note": "Side door, by noon"}],
        failure="the added words were never saved",
    )


def test_a_form_sent_while_a_page_script_loads_sends_what_it_shows(browser, serve):
    """What the user had set and what a script has filled go together, in the values and in
    the sentence."""
    page = open_page(browser, _slow_van(serve))
    page.get_by_label("Note").fill("Side door")
    with sending(page, "the note"):
        page.get_by_label("Note").press("Tab")
    with hold_routes(page, "**/held.js") as held:
        page.reload(wait_until="commit")
        holding(page, held, 1, "the page's script")
        expect(page.get_by_label("Packers")).to_have_value("5")
        page.get_by_role("button", name="Book it").click()
        sent = {"packers": 5, "note": "Side door", "lift": False}
        wait_for(
            lambda: _last_values(serve.page_dir),
            lambda last: last == [sent],
            failure="what the form showed was never sent",
        )
        expect(page.get_by_label("Note")).to_have_value("Side door")
    wait_until_ready(page)
    expect(page.get_by_role("button", name="Book it")).to_have_attribute(
        "title", "Sent to Claude"
    )
    detail = actions(serve.page_dir)[-1]["detail"]
    assert (detail["changed"], detail["instruction"]) == (["note"], "Book 5 packers.")


def test_a_proposal_the_user_left_alone_follows_its_author(browser, serve):
    """A user changes one of three proposals, and the author then revises another. The
    form shows the revised proposal, a reload keeps both, putting the user's own back
    records that, and sending names only what they changed."""

    def dinners(squid):
        return leaf_page(
            "Dinners",
            f"""<h1>Dinners</h1><lf-group id="week-q" label="Which dinners?">
<lf-playground id="week"><form>
  <label>Monday <input name="monday" value="Tomato soup"></label>
  <label>Tuesday <input name="tuesday" value="{squid}"></label>
  <label>Wednesday <input name="wednesday" value="Mushroom pie"></label>
<button>Send it</button></form><lf-playground-output>Cook these.</lf-playground-output></lf-playground></lf-group>""",
        )

    page = open_page(browser, live_url(serve(dinners("Grilled squid"))))
    week, monday = page.locator("#week"), page.get_by_label("Monday")
    heading = page.get_by_role("heading", name="Dinners")
    for soup in ("Lentil soup", "Tomato soup", "Lentil soup"):
        monday.fill(soup)
        heading.click()
        round_trip(page)
    stamp_page(serve.page_dir, dinners("Squid with peas"), "a better squid")
    wait_for_revision(page, 2)
    proposals = {
        "monday": "Lentil soup",
        "tuesday": "Squid with peas",
        "wednesday": "Mushroom pie",
    }
    assert _field_values(week) == proposals
    page.reload()
    wait_until_ready(page)
    assert _field_values(week) == proposals
    with sending(page, "the dinners"):
        week.get_by_role("button", name="Send it").click()
    tunes = [
        event["detail"]["values"]
        for event in events_model.read_events(serve.page_dir)
        if event.get("verb") == "tune"
    ]
    assert tunes == [{"monday": "Lentil soup"}, {}, {"monday": "Lentil soup"}]
    choice = actions(serve.page_dir)[-1]["detail"]
    assert (choice["values"], choice["changed"]) == (proposals, ["monday"])


def test_a_change_from_another_tab_leaves_the_words_being_typed(
    browser, serve, one_user
):
    """The page's script clears the note as the quantity changes, which the user did in
    another tab, and the note they are writing here stays, with its caret."""
    url = serve(
        leaf_page(
            "Order",
            """<h1>Order</h1><lf-playground id="order" label="How many?"><form id="order-form">
<label>Quantity <input type="number" name="qty" value="1"></label>
<label>Instead <input name="instead"></label>
<button>Order them</button></form></lf-playground><script>
  const { qty, instead } = document.getElementById("order-form").elements;
  qty.addEventListener("input", () => { if (instead.value) instead.value = ""; });
</script>""",
        )
    )
    one_user.clock.install()
    page, other = (open_page(browser, url, context=one_user) for _ in range(2))
    instead, quantity = page.get_by_label("Instead"), page.get_by_label("Quantity")
    # The note saves a second after its last letter. The clock all but stands until this
    # tab has the quantity, since a save made without it would put the quantity back.
    one_user.clock.pause_at(datetime.now(UTC) + timedelta(seconds=1))
    instead.press_sequentially("Two trays")
    for _ in range(5):
        page.keyboard.press("ArrowLeft")
    other.get_by_label("Quantity").fill("3")
    with sending(other, "the quantity", until=delivered):
        other.keyboard.press("Tab")
    wait_for(
        lambda: (page.clock.run_for(1), quantity.input_value())[1],
        lambda value: value == "3",
        failure="this tab never showed the other's quantity",
    )
    one_user.clock.resume()
    expect(instead).to_have_value("Two trays")
    page.keyboard.type("big ")
    expect(instead).to_have_value("Two big trays")


def test_a_script_may_clear_what_the_user_picked_as_they_press_a_preset(browser, serve):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Trip",
                """<h1>Trip</h1><lf-playground id="trip" label="Where?"><form id="trip-form">
<label>Country <input name="country" value="France"></label>
<label>City <input name="city"></label>
<lf-playground-preset id="japan" label="Go to Japan"><lf-playground-setting for="country"
 value="Japan"></lf-playground-setting></lf-playground-preset>
<button>Go there</button></form></lf-playground><script>
  const { country, city } = document.getElementById("trip-form").elements;
  country.addEventListener("input", () => { if (city.value) city.value = ""; });
</script>""",
            )
        ),
    )
    page.get_by_label("City").fill("Paris")
    page.get_by_role("button", name="Go to Japan").click()
    expect(page.get_by_label("Country")).to_have_value("Japan")
    with sending(page, "the trip"):
        page.get_by_role("button", name="Go there").click()
    assert actions(serve.page_dir)[-1]["detail"]["values"] == {
        "country": "Japan",
        "city": "",
    }


def test_a_choice_names_the_fields_that_differ_from_the_page(browser, serve):
    """The agent can tell the proposals the user left alone from those they changed. Each
    send is compared with the page, not with the send before it."""

    def menu(tart):
        dishes = "".join(
            f'<label id="{name}"><input type="checkbox" name="{name}"{checked}> '
            f"{name.title()}</label>"
            for name, checked in (
                ("soup", " checked"),
                ("squid", " checked"),
                ("tart", tart),
            )
        )
        return leaf_page(
            "Winter menu",
            f"""<lf-group id="menu-q"><h2 id="menu-h">Which dishes stay?</h2>
<lf-playground id="menu"><form>{dishes}
<fieldset id="cheese"><legend>Cheese</legend>
<label id="cheese-keep"><input type="radio" name="cheese" value="keep"> Keep</label>
<label id="cheese-drop"><input type="radio" name="cheese" value="drop"> Drop</label>
</fieldset><label id="covers">Covers <input name="covers"></label>
<lf-playground-preset id="as-planned" label="Soup as planned">
<lf-playground-setting for="soup" value="true"></lf-playground-setting>
</lf-playground-preset><button>Send my menu</button></form><p>Preview</p>
<lf-playground-output>Print the menu.</lf-playground-output></lf-playground></lf-group>""",
        )

    page = open_page(browser, live_url(serve(menu(""))))
    playground = page.locator("#menu")

    def sent():
        with sending(page, "the menu"):
            playground.get_by_role("button", name="Send my menu").click()
        return actions(serve.page_dir)[-1]["detail"]

    untouched = sent()
    assert untouched["changed"] == []
    assert untouched["values"]["cheese"] is None
    page.get_by_role("checkbox", name="Soup").click()
    assert sent()["changed"] == ["soup"]
    page.get_by_role("checkbox", name="Tart").click()
    assert sent()["changed"] == ["soup", "tart"]
    playground.get_by_role("button", name="Soup as planned", exact=True).click()
    assert sent()["changed"] == ["tart"]

    # The agent takes the user's answer into the page, so it is the page's value now.
    (serve.page_dir / "index.html").write_text(menu(" checked"))
    expect(page.locator("#tart input[checked]")).to_be_attached()
    page.locator("#cheese-keep").click()
    assert sent()["changed"] == ["cheese"]


def test_a_page_reports_a_preview_that_cannot_draw_an_edit(browser, serve):
    """A script's failed draw of an edit reaches the agent as the page's error, and the
    playground goes on holding the edit, which its instruction states."""
    page = open_page(browser, serve(FILTERS_PAGE))
    field = page.get_by_role("textbox", name="Region filter")
    output = page.locator("#query-config lf-playground-output")
    expect(output).to_have_text("Implement checkout alerts for region eu-west-1.")
    with sending(page, "the preview's drawing failure"):
        field.fill("broken-region")
    expect(output).to_have_text("Implement checkout alerts for region broken-region.")
    failure = "The query preview cannot draw broken-region"
    assert any(
        event["kind"] == "error" and failure in event["text"]
        for event in events_model.read_events(serve.page_dir)
    )
    # The browser reports the uncaught failure, and Leaf reports it to the agent.
    reported_browser_errors(page, failure, failure)


def test_an_artifact_that_changes_height_leaves_the_stage_where_it_stands(
    browser, serve
):
    """The stage starts its artifacts at its top, so an artifact a control shrinks or
    grows moves nothing above or beside it, even where the rail holds the stage taller
    than what stands on it."""
    source = leaf_page(
        "Stage",
        '<lf-group id="stage-ask" label="Choose a density"><h1 id="stage-ask-h">Choose a density</h1>'
        '<lf-playground id="stage-playground" controls="top">'
        '<form><label id="rows">Rows <input type="range" name="rows" min="1" max="8" value="4" /></label>'
        '<fieldset id="mode"><legend>Mode</legend>'
        '<label id="mode-a"><input type="radio" name="mode" value="a" checked> A</label>'
        '<label id="mode-b"><input type="radio" name="mode" value="b"> B</label>'
        "</fieldset><button>Use these settings</button></form>"
        '<div id="first">First</div>'
        '<div id="artifact" style="height: 200px">Artifact</div>'
        "<lf-playground-output>Use the chosen density.</lf-playground-output>"
        "</lf-playground></lf-group>",
        layout="workspace",
    )
    page = open_page(browser, serve(source))
    resized(page, 1280, 900)
    first = page.locator("#first")
    before = first.bounding_box()["y"]
    page.locator("#artifact").evaluate("node => { node.style.height = '40px'; }")
    assert first.bounding_box()["y"] == before


def test_a_recorded_setting_leaves_the_preview_beside_the_rail_where_it_stands(
    browser, serve
):
    """Leaf puts words for a listener first in a playground whose settings the log holds.
    The author's first block keeps its place as they arrive and once the page reopens,
    and only a later block stands apart from the one above it."""
    source = leaf_page(
        "Rail",
        """<h1>Rail</h1><lf-playground id="rail" label="How many rows?" controls="rail" data-width="available">
<form><label>Rows <input type="range" name="rows" max="8" value="4"></label>
<button>Use these settings</button></form>
<div id="first">First</div><div id="second">Second</div></lf-playground>""",
    )
    page = open_page(browser, serve(source))
    resized(page, 1280, 900)
    words = page.locator("#rail > .lf-quiet")

    def tops():
        return [
            page.locator(at).bounding_box()["y"] for at in ("#rail > form", "#first")
        ]

    expect(words).to_have_count(0)
    before = tops()
    assert before[0] == before[1]
    first, second = (page.locator(at).bounding_box() for at in ("#first", "#second"))
    assert second["y"] > first["y"] + first["height"]
    with sending(page, "the setting"):
        page.get_by_label("Rows", exact=True).press("ArrowRight")
        page.get_by_label("Rows", exact=True).blur()
    expect(words).to_have_count(1)
    assert tops() == before
    page.reload()
    wait_until_ready(page)
    expect(words).to_have_count(1)
    assert tops() == before


def test_built_code_reader_design_comment_keeps_its_identity_after_revision(
    browser, serve
):
    """The shared comment loop carries a design request through a real reader revision.
    Design mode's keyboard and touch routes to a target are the aim tests'
    (`test_render_aim.py`); this picks the built reader's heading by pointer."""
    source_path = named_source("code-comparison")
    source = source_path.read_text(encoding="utf-8")
    page = open_page(browser, live_url(serve(source_path)))
    page.get_by_role("tab", name="Comment on the code").click()
    page.locator("#target-reader-heading").scroll_into_view_if_needed()
    page.keyboard.press("l")
    page.locator("#target-reader-heading").click()
    field = page.locator(".lf-response-control")
    write(field, "Keep the heading aligned with the reader's first line.")
    send = page.locator(".lf-anchored-comment-box .lf-compose-submit")
    # Over the draft's words, Send takes a press only after the pointer rests
    # in its corner. Move there before click's actionability check.
    corner = send.bounding_box()
    assert corner is not None
    page.mouse.move(
        corner["x"] + corner["width"] / 2, corner["y"] + corner["height"] / 2
    )
    expect(
        page.locator(".lf-anchored-comment-box .lf-compose-field")
    ).to_have_attribute("data-lf-send-armed", "")
    with sending(page, "the reader design comment"):
        send.click()
    event = next(
        e
        for e in reversed(events_model.read_events(serve.page_dir))
        if e["kind"] == "comment"
    )
    assert event["about"] == "design"
    assert event["anchor"] == {"element": "target-reader-heading"}
    assert not [
        e for e in events_model.read_events(serve.page_dir) if e["kind"] == "action"
    ]
    revised = source.replace("Code sample", "Revised reader treatment")
    stamp = stamp_page(serve.page_dir, revised, "Align the reader treatment")
    wait_for_revision(page, stamp["revision"])
    expect(page.locator("#target-reader-heading")).to_have_text(
        "Revised reader treatment"
    )
    head = open_panel_thread(page, event["id"]).locator(".lf-thread-quote-head")
    expect(head).to_contain_text("target-reader-heading")
    expect(head).not_to_have_attribute("data-lf-detached", "")


def test_a_press_in_flight_reads_as_sent(browser, serve):
    """The press draws its result at once, before the server answers, on the button that
    was pressed, which keeps the focus. Pressed again before then, it takes the answer back."""
    page = open_page(browser, serve(PLAYGROUND_PAGE))
    choose = page.locator("#card-playground [data-lf-playground-submit]")
    held = []
    page.route("**/api/event", lambda route: held.append(route))

    with page.expect_request("**/api/event"):
        choose.press("Enter")
    holding(page, held, 1, "the playground choice")
    expect(choose).to_have_attribute("aria-pressed", "true")
    expect(choose).to_be_focused()
    past_a_double_press(page)
    choose.press("Enter")
    expect(choose).to_have_attribute("aria-pressed", "false")

    page.unroute("**/api/event")
    for route in held:
        route.continue_()
    round_trip(page)
    said = [e.get("verb", e["kind"]) for e in events_model.read_events(serve.page_dir)]
    assert said[-2:] == ["choose", "undo"]


def test_playgrounds_keep_their_own_radios_from_the_first_paint(browser, serve):
    """Each playground's form keeps its radios apart from another's of the same name. A
    radio another form on the page claims by its `form` attribute is that form's, so it
    joins neither playground's configuration."""

    def playground(ident, checked):
        radios = "".join(
            f'<label id="{ident}-{value}"><input type="radio" name="mode"'
            f' value="{value}"{" checked" if value == checked else ""}> {value}</label>'
            for value in "ab"
        )
        return (
            f'<lf-group id="{ident}-q" label="Which mode?"><lf-playground id="{ident}" controls="top"><form><fieldset><legend>Mode</legend>'
            f"{radios}</fieldset>"
            f'<label id="{ident}-kept"><input type="radio" name="kept" value="x"'
            ' form="outer"> Kept apart</label><button>Use these settings</button></form><p>Preview</p>'
            f'<lf-playground-output id="{ident}-task">Use'
            ' <output for="mode"></output>.</lf-playground-output></lf-playground></lf-group>'
        )

    source = leaf_page(
        "Two playgrounds",
        '<form id="outer"></form>'
        + playground("first", "a")
        + playground("second", "b"),
    )
    page = open_page(browser, serve(source))
    for ident, checked in (("first", "a"), ("second", "b")):
        playground = page.locator(f"#{ident}")
        expect(page.locator(f"#{ident}-{checked} input")).to_be_checked()
        expect(page.locator(f"#{ident}-task")).to_have_text(f"Use {checked}.")
        assert _field_values(playground) == {"mode": checked}
    # The user picks by the choice's words, which stand over the radio in Firefox.
    page.locator("#second-a").click()
    expect(page.locator("#second-a input")).to_be_checked()
    expect(page.locator("#first-a input")).to_be_checked()
    assert _field_values(page.locator("#first")) == {"mode": "a"}
    assert _field_values(page.locator("#second")) == {"mode": "a"}


def test_reset_and_a_preset_rewrite_the_fields_they_set(browser, serve):
    """Reset writes a number field the user cleared back to its authored value, which
    is what it sends, and a preset may write a colour in capitals, which its field holds
    lowercase. The preset pressed again, or the reset button, puts back what the user had.
    A double click, or Enter held down, presses the preset once."""
    source = leaf_page(
        "Number and colour",
        '<lf-group id="tuned-q" label="Which number and colour?"><lf-playground id="tuned" controls="top"><form>'
        '<lf-playground-preset id="preset-plum" label="Plum">'
        '<lf-playground-setting for="accent" value="#8B4A5F"></lf-playground-setting>'
        "</lf-playground-preset>"
        '<label id="count">Count <input type="number" name="count" value="5"></label>'
        '<label id="accent">Accent <input type="color" name="accent"'
        ' value="#4f766f"></label><button type="reset">Reset</button><button>Use these settings</button></form>'
        "<p>Preview</p>"
        '<lf-playground-output>Use <output for="count"></output>.</lf-playground-output>'
        "</lf-playground></lf-group>",
    )
    page = open_page(browser, serve(source))
    playground = page.locator("#tuned")
    count = playground.get_by_role("spinbutton", name="Count")
    count.fill("")
    playground.get_by_role("button", name="Reset", exact=True).click()
    expect(count).to_have_value("5")
    playground.get_by_role("button", name="Plum", exact=True).click()
    expect(playground.get_by_label("Accent", exact=True)).to_have_value("#8b4a5f")
    assert _field_values(playground) == {
        "count": 5,
        "accent": "#8b4a5f",
    }
    accent = playground.get_by_label("Accent", exact=True)
    plum = playground.get_by_role("button", name="Plum", exact=True)
    accent.fill("#123456")
    for back in (plum, playground.get_by_role("button", name="Undo preset")):
        plum.dblclick()
        expect(accent).to_have_value("#8b4a5f")
        back.click()
        expect(accent).to_have_value("#123456")
    plum.focus()
    for _ in range(4):
        page.keyboard.down("Enter")
    page.keyboard.up("Enter")
    expect(accent).to_have_value("#8b4a5f")
    playground.get_by_role("button", name="Undo preset").click()
    expect(playground.get_by_role("button", name="Reset", exact=True)).to_be_visible()


# The labels whose control is ringed as one the aimed preset would change.
WASHED = """playground => [...playground.querySelectorAll('form label')]
  .filter(label => [label, label.querySelector('input')]
    .some(node => node && getComputedStyle(node).boxShadow !== 'none'))
  .map(label => label.textContent.trim())"""


@pytest.mark.parametrize("controls", ["top", "rail"])
def test_a_preset_under_the_pointer_or_the_keys_washes_what_it_would_change(
    browser, serve, controls
):
    """While the pointer rests on a preset, or Tab reaches it, each control it would
    change wears the face the pointer gives an option, and what it would keep or drop
    stays as it is. The marks go when the pointer or focus leaves, and a press still
    applies the preset at once. Words the user selected beside a control stay selected
    while a preset is aimed and after."""
    source = leaf_page(
        "Preset marks",
        f'<lf-group id="tone-q" label="Which tone?"><lf-playground id="tone" controls="{controls}">'
        "<form>"
        '<lf-playground-preset id="preset-loud" label="Loud">'
        '<lf-playground-setting for="size" value="large"></lf-playground-setting>'
        '<lf-playground-setting for="weight" value="light"></lf-playground-setting>'
        '<lf-playground-setting for="caps" value="true"></lf-playground-setting>'
        "</lf-playground-preset><fieldset><legend>Size</legend>"
        '<label><input type="radio" name="size" value="small" checked> Small</label>'
        '<label><input type="radio" name="size" value="large"> Large</label>'
        "</fieldset><fieldset><legend>Weight</legend>"
        '<label><input type="radio" name="weight" value="light" checked> Light</label>'
        '<label><input type="radio" name="weight" value="bold"> Bold</label>'
        '</fieldset><label><input type="checkbox" name="caps"> Capitals</label><button>Use these settings</button></form>'
        "<p>Preview</p>"
        '<lf-playground-output>Use <output for="size"></output>.</lf-playground-output>'
        "</lf-playground></lf-group>",
    )
    page = open_page(browser, serve(source))
    playground = page.locator("#tone")
    preset = playground.get_by_role("button", name="Loud", exact=True)

    def washed(labels, after):
        wait_for(
            lambda: playground.evaluate(WASHED),
            lambda reading: reading == labels,
            failure=lambda: (
                f"{after}: washed {playground.evaluate(WASHED)}, not {labels}"
            ),
        )

    washed([], "on arrival")
    playground.evaluate(
        """playground => {
          const words = [...playground.querySelectorAll('form label')]
            .find(label => label.textContent.trim() === 'Large').lastChild;
          getSelection().setBaseAndExtent(words, 1, words, 6);
        }"""
    )
    preset.hover()
    washed(["Large", "Capitals"], "with the pointer on Loud")
    assert page.evaluate("getSelection().toString()") == "Large"
    page.mouse.move(0, 0)
    washed([], "once the pointer left")
    assert page.evaluate("getSelection().toString()") == "Large"
    tab_onto(preset)
    washed(["Large", "Capitals"], "with Tab on Loud")
    page.keyboard.press("Tab")
    washed([], "once Tab moved on")
    preset.click()
    expect(playground.get_by_role("radio", name="Large")).to_be_checked()
    expect(playground.get_by_role("checkbox", name="Capitals")).to_be_checked()
    washed([], "once Loud applied, the pointer still on it")


def test_a_playground_refuses_a_preset_its_field_cannot_hold(browser, serve):
    """A preset's setting must be a value its field can hold, as the browser
    sanitizes the field's values; a radius past the slider's max fails the playground
    where the page's checks read failures, rather than leaving a preset that never
    shows pressed."""
    source = PLAYGROUND_PAGE.replace(
        '<lf-playground-setting for="radius" value="4">',
        '<lf-playground-setting for="radius" value="40">',
    )
    assert source != PLAYGROUND_PAGE
    page = open_page(browser, serve(source))
    refusal = "preset Dense sets radius to 40, which it can't hold"
    expect(page.locator("#card-playground .lf-error")).to_contain_text(refusal)
    consume_browser_errors(page, refusal)


def test_a_playground_field_written_in_the_preview_stands_beside_its_item(
    browser, serve
):
    """The alert playground writes each alert's threshold and route beside that alert's
    replay, and the page budget in a bar of its own above them. Each
    alert's fields stand where they are written, and a press there changes the
    playground's one configuration and the instruction it sends."""
    source = named_source("alert-thresholds")
    page = open_page(browser, serve(source))
    playground = page.locator("#alert-playground")
    latency = page.locator("#alert-latency-settings")
    evidence = page.locator("#alert-latency-evidence").bounding_box()
    settings = latency.bounding_box()
    assert settings["x"] > evidence["x"] + evidence["width"] - 1
    assert abs(settings["y"] - evidence["y"]) < 1

    latency.get_by_role("radio", name="over 1,200 ms").click()
    latency.get_by_role("radio", name="Ticket").click()
    values = _field_values(playground)
    assert values["latency-threshold"] == "1200ms"
    assert values["latency-route"] == "ticket"
    assert values["budget"] == 10
    expect(page.locator("#alert-latency-replay tr.chosen th")).to_have_text(
        "over 1,200 ms"
    )
    expect(page.locator('[data-total="oncall"] strong')).to_have_text("18")
    expect(page.locator("#alert-instruction")).to_contain_text(
        "payments-p99-latency over 1200ms, route ticket"
    )

    # A press on a control in the preview takes focus as any control's does, so the
    # keyboard goes on from the control last pressed rather than an earlier one.
    rate = page.locator("#alert-rate-settings")
    rate.get_by_role("radio", name="over 2%").click()
    latency.get_by_role("radio", name="Page").click()
    page.keyboard.press("ArrowRight")
    values = _field_values(playground)
    assert (values["rate-threshold"], values["latency-route"]) == ("2%", "ticket")

    with sending(page, "the alert settings"):
        playground.get_by_role("button", name="Apply these settings").click()
    action = events_model.read_events(serve.page_dir)[-1]
    assert action["detail"]["values"]["latency-route"] == "ticket"


def test_a_preset_sets_data_a_page_script_draws_as_one_gesture(browser, serve):
    """The shadow scale is JSON in a hidden field that the page's inspector draws. A
    preset, by pointer or key, sets all three elevations at once and shows pressed; the
    playground records it as one gesture, so Undo restores the scale it replaced."""
    page = open_page(browser, serve(named_source("shadow-scale")))
    playground = page.locator("#shadow-playground")
    soft, deep, flat = (
        playground.get_by_role("button", name=name, exact=True)
        for name in ("Soft", "Deep", "Flat")
    )
    layers = playground.locator("#layer-count")
    scale = page.locator("[name=scale]")
    expect(soft).to_have_attribute("aria-pressed", "true")
    expect(layers).to_have_text("3 of 4")
    soft_scale = scale.input_value()

    def tunes():
        return [
            json.loads(event["detail"]["values"]["scale"])
            for event in events_model.read_events(serve.page_dir)
            if event.get("verb") == "tune"
        ]

    deep.click()
    expect(deep).to_have_attribute("aria-pressed", "true")
    expect(soft).to_have_attribute("aria-pressed", "false")
    expect(layers).to_have_text("2 of 4")
    wait_for(tunes, lambda found: len(found) == 1, failure="Deep never recorded")
    deep_scale = tunes()[0]
    assert len(deep_scale["overlay"]) == 4

    flat.focus()
    page.keyboard.press("Enter")
    expect(flat).to_have_attribute("aria-pressed", "true")
    expect(layers).to_have_text("1 of 4")
    wait_for(tunes, lambda found: len(found) == 2, failure="Flat never recorded")

    undo(page)
    expect(deep).to_have_attribute("aria-pressed", "true")
    assert json.loads(scale.input_value()) == deep_scale
    undo(page)
    expect(soft).to_have_attribute("aria-pressed", "true")
    expect(layers).to_have_text("3 of 4")
    expect(scale).to_have_value(soft_scale)

    # The key press that adds the last layer the scale allows leaves focus on Add
    # layer, which now says it has nothing to do, rather than dropping it to the body.
    add = playground.get_by_role("button", name="Add layer")
    add.focus()
    page.keyboard.press("Enter")
    expect(layers).to_have_text("4 of 4")
    expect(add).to_be_focused()
    expect(add).to_have_attribute("aria-disabled", "true")

    # A layer added below a soft one stops where its sliders do.
    deep.click()
    playground.get_by_role("button", name="Raised").click()
    add.click()
    blur = playground.get_by_role("slider", name="Blur")
    expect(blur).to_have_value("48")
    assert json.loads(scale.input_value())["raised"][-1][2] == 48


def test_a_quoted_playground_shows_its_markup_with_its_fields_disabled(browser, serve):
    """A quotation takes no input and sends nothing: its fields show the values
    it quotes, disabled, as its buttons are, and it draws no regions or presets."""
    source = PLAYGROUND_PAGE.replace(
        '<lf-group id="card-playground-ask" label="How should the card look?">',
        '<lf-sample id="playground-example" label="card playground">',
    ).replace("</lf-group>", "</lf-sample>")
    page = open_page(browser, serve(source))
    playground = page.locator("#card-playground")

    expect(playground.locator("button:enabled")).to_have_count(0)
    expect(playground.locator("input")).to_have_count(6)
    expect(playground.locator("input:enabled")).to_have_count(0)
    expect(playground.get_by_role("slider", name="Corner radius")).to_have_value("12")
    expect(playground.locator("lf-playground-preset:visible")).to_have_count(0)
    expect(playground.locator("#playground-card")).to_be_visible()
    expect(playground.locator("#playground-card")).to_have_css("border-radius", "12px")
    expect(playground.locator("#card-instruction")).to_contain_text("12px radius")
    assert _field_values(playground)["compact"] is False
    assert (
        reading_regions.reading_of(playground.locator("#playground-card"))["region"]
        is None
    )
    expect(playground.locator("[data-lf-reading-role]")).to_have_count(0)


def test_a_comment_names_the_playground_member_it_points_at(browser, serve, subtests):
    """A field, an option and a preset are each a target of their own, so the aim
    takes the one whose id its label, fieldset or box carries rather than the
    playground around it. An option in the rail is its whole line, as far as the
    aside's right edge, and an option in the preview is its whole candidate. The
    comment records the id and names the member."""
    source = leaf_page(
        "Pick a word",
        """<lf-group id="word-ask" label="Which word should a box say?"><h2 id="word-ask-h">Which word should a box say?</h2>
<lf-playground id="word-playground" controls="top">
  <form id="word-playground-settings">
  <lf-playground-preset id="match-existing" label="Match existing">
    <lf-playground-setting for="word" value="existing"></lf-playground-setting>
  </lf-playground-preset>
<fieldset id="word"><legend>At rest</legend><label id="word-existing"><input type="radio" name="word" value="existing" checked /> Reply, and Comment beside a target</label><label id="word-verb"><input type="radio" name="word" value="verb" /> Reply, Comment</label></fieldset><button>Use these settings</button></form>
    <fieldset id="shape"><legend>Shape</legend>
      <div id="shape-round"><label><input form="word-playground-settings" type="radio" name="shape" value="round" checked /> Round</label>
        <p>A round box.</p>
      </div>
      <div id="shape-square"><label><input form="word-playground-settings" type="radio" name="shape" value="square" /> Square</label>
        <p>A square box.</p>
      </div>
    </fieldset>
  <lf-playground-output>
    Say <output for="word"></output>.
  </lf-playground-output>
</lf-playground></lf-group>""",
    )
    page = open_page(browser, serve(source))
    aimed = page.locator("[data-lf-aimed]")
    aimed_member = "element => element.closest('[id]').id"
    page.keyboard.down("Alt")
    for member, reach in (
        ("word-verb", lambda: page.get_by_text("Reply, Comment", exact=True).hover()),
        ("shape-square", lambda: page.get_by_text("A square box.", exact=True).hover()),
        ("word", lambda: page.get_by_text("At rest", exact=True).hover()),
        ("match-existing", lambda: page.locator("#match-existing > button").hover()),
    ):
        with subtests.test(member=member):
            reach()
            expect(aimed).to_have_count(1)
            assert aimed.evaluate(aimed_member) == member
    page.keyboard.up("Alt")

    page.get_by_text("Reply, Comment", exact=True).hover()
    page.keyboard.down("Alt")
    page.mouse.down()
    page.mouse.up()
    page.keyboard.up("Alt")
    field = text_field(page, name=re.compile(r"^Comment on .* · Reply, Comment$"))
    expect(field).to_be_focused()
    page.keyboard.type("Could this say less?")
    with sending(page, "the comment on the option"):
        page.keyboard.press("Enter")
    sent = events_model.read_events(serve.page_dir)[-1]
    assert (sent["kind"], sent["anchor"]) == ("comment", {"element": "word-verb"})
    expect(page.get_by_role("radio", name="Reply, Comment")).not_to_be_checked()


def test_a_choice_made_while_the_settings_hold_a_retired_field_reads_as_chosen(
    browser, serve
):
    """Settings the log holds for a name no control of this revision draws, such as a
    field an earlier revision had, stay out of what a choice records, and the button then offers to undo the choice rather
    than send the same settings again."""
    url = serve(named_source("notification-playground"))
    page = open_page(browser, url)
    playground = page.locator("#notification-playground")
    choose = playground.locator("[data-lf-playground-submit]")
    values = _field_values(playground)
    response = post_event(
        page,
        url.rsplit("/versions/", 1)[0] + "/api/event",
        data={
            "kind": "action",
            "revision": events_model.read_events(serve.page_dir)[-1]["revision"],
            "widget": "notification-playground",
            "verb": "tune",
            "detail": {"values": {**values, "retired": "kept"}},
            # A tune answers nothing until the choice that follows it.
            "answered": False,
        },
    )
    assert response.ok, response.text()
    wait_for(
        lambda: widgets_playgrounds.tuned_value(playground, "retired"),
        lambda retired: retired == "kept",
        failure="the page never read the other tab's settings",
    )

    # The folded panel's Leaf icon may stand over the submit's inline end in a
    # workspace; a pointer press at the button's visible middle reaches it all the
    # same.
    choose.click()
    expect(choose).to_have_attribute("data-lf-playground-submit", "chosen")
    round_trip(page)
    expect(choose).to_have_attribute("data-lf-playground-submit", "chosen")
    assert actions(serve.page_dir)[-1]["detail"]["values"] == values


def test_a_nested_playground_keeps_its_controls_to_itself(browser, serve):
    """A playground in another's preview keeps its fields: moving its slider
    changes its own output and leaves the outer playground's field where it stood,
    though both fields share a name."""
    nested = leaf_page(
        "Nested playgrounds",
        """<h1>Nested playgrounds</h1>
<lf-group id="outer-ask" label="How round is the outer card?">
<h2 id="outer-ask-h">How round is the outer card?</h2>
<lf-playground id="outer" controls="top">
  <form><label>Outer radius <input type="range" name="radius" min="0" max="28"
    value="12"></label><button>Use this radius</button></form>
  <article id="outer-preview"><p>Outer preview.</p>
    <button id="outer-try" type="button">Try the card</button>
    <lf-group id="inner-ask" label="How round is the inner card?">
    <h3 id="inner-ask-h">How round is the inner card?</h3>
    <lf-playground id="inner" controls="top">
      <form><label>Inner radius <input type="range" name="radius" min="0" max="28"
        value="4"></label>
        <label><input type="checkbox" name="compact"> Inner compact</label><button>Use these settings</button></form>
      <article id="inner-preview"><p>Inner preview.</p></article>
      <lf-playground-output id="inner-out">Inner <output for="radius"></output>px
      </lf-playground-output>
    </lf-playground>
    </lf-group></article>
  <lf-playground-output id="outer-out">Outer <output for="radius"></output>px
  </lf-playground-output>
</lf-playground>
</lf-group>""",
    )
    page = open_page(browser, serve(nested))
    expect(page.locator("#outer-out")).to_contain_text("Outer 12px")
    expect(page.locator("#inner-out")).to_contain_text("Inner 4px")
    inner = page.get_by_role("slider", name="Inner radius")
    inner.focus()
    for _ in range(3):
        inner.press("ArrowRight")
    expect(page.locator("#inner-out")).to_contain_text("Inner 7px")
    expect(page.locator("#outer-out")).to_contain_text("Outer 12px")
    # A press on the nested slider is the nested playground's: the outer playground,
    # whose preview the user was in, doesn't hold its preview's place against it.
    page.locator("#outer-try").focus()
    box = inner.bounding_box()
    page.mouse.click(box["x"] + box["width"] - 2, box["y"] + box["height"] / 2)
    expect(page.locator("#inner-out")).to_contain_text("Inner 28px")
    expect(page.locator("#outer-out")).to_contain_text("Outer 12px")
    expect(inner).to_be_focused()
    # So does a press on its checkbox, which takes the user and its check.
    page.locator("#outer-try").focus()
    compact = page.get_by_role("checkbox", name="Inner compact")
    compact.click()
    expect(compact).to_be_checked()
    expect(compact).to_be_focused()


def test_a_segment_changed_since_the_send_is_marked(browser, serve):
    page = open_page(browser, serve(named_source("notification-playground")))
    with sending(page, "the choice"):
        page.get_by_role("button", name="Create notification").click()
    page.locator("#tone-urgent").click()
    expect(page.locator("#tone-urgent")).to_have_css("outline-style", "dotted")
    expect(page.locator("#tone-calm")).not_to_have_css("outline-style", "dotted")


def test_fieldset_lf_radio_group_draws_capsules_outside_control_bars(browser, serve):
    """Kernel `fieldset.lf-radio-group` draws native radio capsules with zero shift and
    delegated keyboard focus on `<label>` anywhere on a page (including inside a
    playground stage), and shows the marks of two joined options whole, while a plain
    `<fieldset>` keeps native radio marks."""
    source = leaf_page(
        "Kernel radio capsules",
        """<h1>Kernel radio capsules</h1>
<fieldset id="standalone" class="lf-radio-group">
  <legend>Palette</legend>
  <label id="pal-light"><input type="radio" name="palette" value="light" checked> Light</label>
  <label id="pal-dark"><input type="radio" name="palette" value="dark"> Dark</label>
</fieldset>
<lf-playground id="stage-pg"><form>
  <div id="stage-wrap">
    <fieldset id="stage-capsule" class="lf-radio-group">
      <legend>Density</legend>
      <label id="dens-cozy"><input type="radio" name="density" value="cozy" checked> Cozy</label>
      <label id="dens-compact"><input type="radio" name="density" value="compact"> Compact</label>
    </fieldset>
    <fieldset id="stage-native">
      <legend>Native</legend>
      <label id="nat-a"><input type="radio" name="native" value="a" checked> A</label>
      <label id="nat-b"><input type="radio" name="native" value="b"> B</label>
    </fieldset>
  </div>
</form></lf-playground>""",
    )
    page = open_page(browser, serve(source))
    resized(page, 1280, 720)
    light = page.locator("#pal-light")
    dark = page.locator("#pal-dark")
    before = (light.bounding_box(), dark.bounding_box())
    expect(light.locator("input")).to_have_css("opacity", "0")
    expect(page.locator("#dens-cozy input")).to_have_css("opacity", "0")
    expect(page.locator("#nat-a input")).to_have_css("opacity", "1")

    dark.click()
    expect(dark.locator("input")).to_be_checked()
    after = (light.bounding_box(), dark.bounding_box())
    assert abs(before[0]["width"] - after[0]["width"]) <= 0.5
    assert abs(before[1]["width"] - after[1]["width"]) <= 0.5

    # Keyboard focus rings the capsule label and hides the visually-hidden input's outline.
    page.locator("#standalone legend").click()
    page.keyboard.press("Tab")
    expect(dark.locator("input")).to_be_focused()
    expect(dark).to_have_css("outline-style", "solid")
    expect(dark.locator("input")).to_have_css("outline-style", "none")

    # The options meet, so a mark reaching past one's edge would lose that side to the
    # next one's ground. The outer rows read may fall in a mark's round corners.
    light.hover()
    page.keyboard.down("Alt")
    expect(light).to_have_attribute("data-lf-aimed", "")
    rendered(page)
    for ident, token in (("pal-light", "--lf-mark-ink"), ("pal-dark", "--lf-ok")):
        ink = tuple(int(n) for n in re.findall(r"\d+", token_colour(page, token)))
        sides = mark_edges(page, ident, ink)
        assert max(sides["left"]) and max(sides["right"]), (ident, sides)
        corners = page.locator(f"#{ident}").evaluate(
            "box => ['TopLeft', 'TopRight', 'BottomLeft', 'BottomRight']"
            ".map(corner => getComputedStyle(box)[`border${corner}Radius`])"
        )
        assert len(set(corners)) == 1, (ident, corners)
    page.keyboard.up("Alt")


# A page as its author would write it with no Leaf, whose form is wrapped in a playground.
PLAIN_PAGE = """<!doctype html><html lang="en"><head><title>Studio plan</title>
<style>
  body { margin: 0; }
  main { display: grid; grid-template-columns: 1fr 300px; }
  main > form { padding: 20px; background: #efe; }
  main > form button[type="submit"] { padding: 9px 20px; }
</style></head><body>
<lf-playground id="plan" label="Which plan?"><main>
  <section><p>Total <strong id="total"></strong></p></section>
  <form id="plan-form" action="/subscribe" method="post">
    <label>Email <input name="email" id="email" required></label>
    <label>Seats <input type="range" name="seats" min="1" max="9" value="3"></label>
    <output for="seats"></output>
    <fieldset disabled><label>Code <input name="code" value="none"></label></fieldset>
    <label><input type="checkbox" name="extras" value="alerts"> Alerts</label>
    <label><input type="checkbox" name="extras" value="cards" checked> Cards</label>
    <button type="submit" name="plan" value="team">Choose Team</button>
    <button type="submit" name="plan" value="solo">Choose Solo</button>
    <button type="submit" formmethod="dialog">Cancel</button>
    <button type="reset">Start again</button>
  </form>
  <label>Note <input name="note" form="plan-form"></label>
</main></lf-playground>
<script>
  const form = document.getElementById("plan-form");
  const say = (node, words) => {
    if (node.textContent !== words) node.textContent = words;
  };
  const draw = () => {
    const seats = new FormData(form).get("seats");
    say(document.getElementById("total"), `£${seats * 8}`);
    say(form.querySelector("output"), `${seats} seats`);
  };
  form.addEventListener("input", draw);
  form.addEventListener("reset", () => setTimeout(draw));
  form.addEventListener("submit", (event) => event.preventDefault());
  draw();
</script></body></html>"""


def test_a_pages_own_form_records_what_the_form_would_send(browser, serve):
    """A plain page wrapped in a playground keeps its layout and script. Its form is sent
    by any of its own submit buttons as the browser decides. Each has a name, so it is an
    answer: it keeps its words and its box, reads pressed while it stands, and gives way to
    the other answer pressed after it."""
    url = serve(PLAIN_PAGE)
    page = open_page(browser, url)
    playground = page.locator("#plan")
    email = page.get_by_label("Email", exact=True)
    team = page.locator('button[value="team"]')
    solo = page.locator('button[value="solo"]')
    total = page.locator("#total")
    seats = page.get_by_role("slider", name="Seats")
    form, main = page.locator("#plan-form"), page.locator("main")
    assert main.bounding_box()["width"] == page.viewport_size["width"]
    assert form.bounding_box()["width"] == 300
    expect(total).to_have_text("£24")
    assert len(work_lists.work_lists(page)["onUser"]) == 1
    size = team.bounding_box()

    # The browser holds back a form with an empty required field, and Cancel sends none.
    team.click()
    expect(email).to_be_focused()
    page.get_by_role("button", name="Cancel").click()
    email.fill("ada@example.com")
    seats.press("ArrowRight")
    expect(total).to_have_text("£32")
    expect(form.locator("output")).to_have_text("4 seats")
    assert not [e for e in actions(serve.page_dir) if e["verb"] == "choose"]

    # Enter in a field presses the first submit button.
    with sending(page, "the plan"):
        email.press("Enter")
    choice = actions(serve.page_dir)[-1]
    assert choice["detail"] == {
        "values": {
            "email": "ada@example.com",
            "seats": 4,
            "extras": ["cards"],
            "note": "",
            "plan": "team",
        },
        "changed": ["email", "seats"],
        "says": {"plan": "Choose Team"},
    }
    expect(team).to_have_attribute("aria-pressed", "true")
    expect(solo).to_have_attribute("aria-pressed", "false")
    expect(team).to_have_accessible_name("Choose Team")
    after = team.bounding_box()
    assert (after["height"], after["width"]) == pytest.approx(
        (size["height"], size["width"]), abs=1
    )
    # A second Enter in the field is not a press on the answer that stands.
    email.press("Enter")
    expect(team).to_have_attribute("aria-pressed", "true")

    # The reader's settings, and what the page's script draws from them, outlast a reload.
    page.reload()
    wait_until_ready(page)
    expect(total).to_have_text("£32")
    expect(form.locator("output")).to_have_text("4 seats")
    expect(team).to_have_attribute("aria-pressed", "true")

    # Words typed after the answer aren't sent with it. The answer stands, its button is
    # there to press again, and nothing moves.
    where = solo.bounding_box()
    email.fill("grace@example.com")
    expect(team).to_have_attribute("aria-pressed", "false")
    expect(team).to_have_attribute("title", "Changed since you sent it to Claude")
    assert solo.bounding_box() == where
    expect(playground).not_to_have_attribute("data-lf-playground-chosen")
    with sending(page, "the newer words"):
        team.click()
    expect(team).to_have_attribute("title", "Sent to Claude")
    detail = actions(serve.page_dir)[-1]["detail"]
    assert detail["values"]["email"] == "grace@example.com"

    with sending(page, "the other plan"):
        solo.click()
    assert actions(serve.page_dir)[-1]["detail"]["values"]["plan"] == "solo"
    expect(solo).to_have_attribute("aria-pressed", "true")
    expect(team).to_have_attribute("aria-pressed", "false")
    assert not work_lists.work_lists(page)["onUser"]
    undo(page)
    expect(team).to_have_attribute("aria-pressed", "true")
    expect(solo).to_have_attribute("aria-pressed", "false")
    page.get_by_role("button", name="Start again").click()
    expect(total).to_have_text("£24")
    expect(playground).to_have_attribute("data-lf-playground-field-email", "")


TICKET_PAGE = leaf_page(
    "One ticket",
    """<h1>One ticket</h1><lf-playground id="ticket" label="What about the ferry times?">
<form id="ticket-form">
  <label>This week <input type="radio" name="when" value="now"></label>
  <label>Never <input type="radio" name="when" value="never"></label>
  <label>Pounds <input type="number" name="pounds" min="500" max="5000"></label>
  <label>Note <textarea name="note"></textarea></label>
  <lf-playground-output>Do it <output for="when"></output> for
    <output for="pounds"></output>: <output for="note"></output></lf-playground-output>
  <button>Send it</button>
  <button type="reset">Start again</button>
</form></lf-playground>""",
)
# Each value struck beside the words the agent gets.
STRUCK = """output => [...output.querySelectorAll('[data-lf-playground-was]')].map(node =>
  [getComputedStyle(node, '::before').textDecorationLine,
   node.getAttribute('data-lf-playground-was'), node.textContent])"""


def test_the_words_the_agent_gets_strike_what_has_changed_since(browser, serve):
    """Beside the form's own buttons, the words follow each setting, and strike what was
    sent beside what has changed since. The one reset button undoes the changes, then
    resets, then undoes that."""
    page = open_page(browser, serve(TICKET_PAGE))
    words = page.locator("#ticket lf-playground-output")
    note = page.get_by_label("Note")
    send = page.get_by_role("button", name="Send it")

    def says(state, *struck):
        expect(send).to_have_attribute("data-lf-playground-submit", state)
        wait_for(
            lambda: words.evaluate(STRUCK),
            lambda read: read == list(struck),
            failure=f"the sentence never struck {struck}",
        )

    says("")
    page.get_by_label("This week").check()
    note.fill("Before the clocks change")
    expect(words).to_contain_text("Do it now for : Before the clocks change")
    with sending(page, "the first answer"):
        page.get_by_role("button", name="Send it").click()
    says("chosen")
    expect(page.get_by_role("button", name="Start again")).to_be_visible()

    # A changed setting: one press of the reset button goes back to what was sent.
    page.get_by_label("Never").check()
    says("edited", ["line-through", "now", "never"])
    page.get_by_role("button", name="Undo changes").click()
    says("chosen")
    expect(page.get_by_label("This week")).to_be_checked()

    # A reset clears what the user typed, so its own button gives the words back.
    page.get_by_role("button", name="Start again").click()
    expect(note).to_have_value("")
    says(
        "edited",
        ["line-through", "now", ""],
        ["line-through", "Before the clocks change", ""],
    )
    page.get_by_role("button", name="Undo reset").click()
    expect(note).to_have_value("Before the clocks change")
    says("chosen")

    # A second answer steps back to the first by the undo key, with the newer words still
    # in their box, marked as not what the agent has.
    note.fill("Before the ferry changes over")
    with sending(page, "the second answer"):
        page.get_by_role("button", name="Send it").click()
    undo(page)
    expect(note).to_have_value("Before the ferry changes over")
    expect(note).to_have_attribute("data-lf-playground-changed", "")
    says(
        "edited",
        [
            "line-through",
            "Before the clocks change",
            "Before the ferry changes over",
        ],
    )
    with sending(page, "the second answer again"):
        page.get_by_role("button", name="Send it").click()

    # Undo then steps back through the words and both answers.
    undo(page)
    says(
        "edited",
        ["line-through", "Before the clocks change", "Before the ferry changes over"],
    )
    undo(page)
    says("chosen")
    past_a_double_press(page)
    send.press("Enter")
    says("")
    expect(note).to_have_value("Before the clocks change")
    expect(page.get_by_role("button", name="Send it")).to_be_visible()
    assert len(work_lists.work_lists(page)["onUser"]) == 1


def test_a_number_box_records_what_it_shows(browser, serve):
    """The digits on the way to a number stay in its box while they are below its
    minimum, and a box the user empties records that it is empty, whether or not the
    author gave it a number."""
    page = open_page(
        browser,
        serve(
            TICKET_PAGE.replace(
                "<label>Note",
                '<label>Beds <input type="number" name="beds" value="4"></label><label>Note',
            )
        ),
    )

    def recorded():
        values = actions(serve.page_dir)[-1]["detail"]["values"]
        # A box on its own number isn't recorded.
        return values.get("pounds"), values.get("beds", 4)

    pounds, beds = page.get_by_label("Pounds"), page.get_by_label("Beds")
    pounds.focus()
    for typed in ("3", "35", "359", "3590"):
        page.keyboard.press(typed[-1])
        rendered(page)
        expect(pounds).to_have_value(typed)
    with sending(page, "the number"):
        page.keyboard.press("Tab")
    assert recorded() == (3590, 4)
    for box in (pounds, beds):
        box.focus()
        page.keyboard.press("ControlOrMeta+a")
        with sending(page, "the emptied box"):
            page.keyboard.press("Delete")
            page.keyboard.press("Tab")
    assert recorded() == (None, None)
    page.reload()
    wait_until_ready(page)
    expect(pounds).to_have_value("")
    expect(beds).to_have_value("")


@pytest.mark.parametrize("route", ["mouse", "Enter", "Questions"])
def test_a_number_out_of_range_is_held_back_by_the_browser(browser, serve, route):
    """However the user sends the form, the browser stops a number outside its range at
    its box, whose own message says why, and nothing is sent."""
    page = open_page(
        browser,
        serve(
            TICKET_PAGE.replace("<button>", '<button name="act" value="send">'),
        ),
    )
    pounds = page.get_by_label("Pounds")
    pounds.fill("35")
    button = page.locator('#ticket [name="act"]')

    def send():
        if route == "mouse":
            button.click()
        elif route == "Enter":
            pounds.press("Enter")
        else:
            open_questions(page).get_by_role("button", name="Send it").focus()
            page.keyboard.press("1")

    with sending(page, "the digits so far"):
        send()
    expect(pounds).to_be_focused()
    assert pounds.evaluate(
        "box => box.validity.rangeUnderflow && !!box.validationMessage"
    )
    assert {event["verb"] for event in actions(serve.page_dir)} == {"tune"}
    pounds.fill("3500")
    with sending(page, "the answer"):
        send()
    expect(button).to_have_attribute("aria-pressed", "true")
    assert actions(serve.page_dir)[-1]["detail"]["values"]["pounds"] == 3500


def test_a_double_press_sends_once_and_leaves_the_answer_standing(browser, serve):
    page = open_page(browser, serve(TICKET_PAGE))
    send = page.get_by_role("button", name="Send it")
    with sending(page, "the answer"):
        send.dblclick()
    round_trip(page)
    expect(send).to_have_attribute("aria-pressed", "true")
    assert [event["verb"] for event in actions(serve.page_dir)] == ["choose"]


@pytest.mark.parametrize(("width", "height"), [(390, 844), (390, 660), (320, 568)])
@pytest.mark.parametrize("answers", [1, 4])
def test_a_phone_keeps_each_button_that_sends_in_reach(
    browser, serve, width, height, answers
):
    """However many there are and however far the settings are scrolled, each stands whole
    and uncovered, as Reset does, with all its words and clear of Leaf's panel. A press
    moves none of them."""
    words = (
        "Approve it with the changes I described",
        "Hold it until the spring term starts",
        "Send it back to the person who wrote it",
        "Close it without doing anything more",
    )[:answers]
    buttons = "".join(f'<button name="act" value="{w}">{w}</button>' for w in words)
    settings = "".join(
        f'<label>Setting {n} <input type="range" name="s{n}" max="9" value="5"></label>'
        for n in range(9)
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Phone",
                f"""<h1>Phone</h1><lf-playground id="phone" label="What now?" controls="rail">
<form>{settings}<footer><lf-playground-output>Set <output for="s0"></output> and tell me which
setting changed the look most.</lf-playground-output>{buttons}<button type="reset">Start
again</button></footer></form><form><label>Theme <input name="theme"></label></form>
<div>{"<p>The preview runs past the window.</p>" * 30}</div></lf-playground>""",
            )
        ),
    )
    resized(page, width, height)
    host, second = (
        page.locator(at).bounding_box()["y"]
        for at in ("#phone", "#phone > form ~ form")
    )
    assert host <= second
    form = page.locator("#phone > form").first
    sends = form.locator("[data-lf-playground-submit]")
    page.locator("#phone > div").evaluate("node => node.scrollIntoView()")

    def in_reach():
        boxes = []
        for at in (0, 0.5, 1):
            form.evaluate("(form, at) => form.scrollTo(0, at * form.scrollHeight)", at)
            scroll_settled(page)
            for button in (*sends.all(), form.locator("[type=reset]")):
                assert button.evaluate(IN_WINDOW)
                assert button.evaluate(UNCOVERED)
                assert button.evaluate(CLEAR_OF_LEAF)
                boxes.append(button.bounding_box())
        return boxes

    before = in_reach()
    with sending(page, "the answer"):
        sends.first.dblclick()
    expect(sends.first).to_have_attribute("aria-pressed", "true")
    assert in_reach() == before


def test_a_finger_s_field_is_large_enough_to_type_in(browser, serve):
    """iOS Safari zooms the page onto a field set under 16px as it takes focus, and
    leaves it zoomed."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Fields",
                """<h1>Fields</h1><lf-playground id="fields" label="What now?" controls="top">
<form><label>Title <input name="title" value="Deployed"></label>
<label>Releases <input type="number" name="n" value="2"></label>
<label>Note <textarea name="note">Rolled back</textarea></label>
<button type="submit">Send</button></form><p>The preview.</p></lf-playground>""",
            )
        ),
        context=browser.new_context(
            viewport={"width": 390, "height": 844}, has_touch=True
        ),
    )
    sizes = page.locator("#fields :is(input, textarea)").evaluate_all(
        "nodes => nodes.map(node => parseFloat(getComputedStyle(node).fontSize))"
    )
    assert len(sizes) == 3
    assert min(sizes) >= 16


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
@pytest.mark.parametrize(("settings", "covered"), [(9, True), (1, False)])
def test_a_phone_s_settings_cover_a_comment_s_mark_with_its_words(
    request, serve, engine, settings, covered
):
    fields = "".join(
        f'<label>Setting {n} <input type="range" name="s{n}"></label>'
        for n in range(settings)
    )
    preview = "".join(f'<p id="p{n}">Paragraph {n}.</p>' for n in range(30))
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "Phone",
                f"""<h1>Phone</h1><lf-playground id="phone" label="What now?" controls="top">
<form>{fields}<button>Use these</button></form><div>{preview}</div></lf-playground>""",
            ),
            events=[_comment_on("p12")],
        ),
    )
    resized(page, 390, 844)
    words = page.locator("#p12")
    mark = page.locator(
        '.lf-margin-cluster[data-lf-margin-for="p12"] .lf-margin-entry'
    ).first
    for y, shown in ((200, True), (560, not covered)):
        words.evaluate("(p, y) => scrollBy(0, p.getBoundingClientRect().top - y)", y)
        scroll_settled(page)
        margins_laid_out(page)
        assert words.evaluate(UNCOVERED) is shown
        assert mark.evaluate(UNCOVERED) is shown


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
@pytest.mark.parametrize(
    ("buttons", "sentence"),
    [
        ("<button>Save</button>", True),
        ("<button>Save</button>", False),
        (
            '<button name="act" value="yes">Approve</button>'
            '<button name="act" value="no">Hold</button>',
            True,
        ),
    ],
)
def test_the_row_of_buttons_stays_still_as_the_choice_is_sent(
    request, serve, engine, buttons, sentence
):
    """A lone button that sends takes its row, and answers are each as wide as their words.
    On a phone and in a desk's column, each stands where it did before the form was sent,
    once it is sent and once it has changed."""
    output = (
        "<lf-playground-output>Set <output for='s0'></output></lf-playground-output>"
    )
    settings = "".join(
        f'<label>Setting {n} <input type="range" name="s{n}" max="9" value="5"></label>'
        for n in range(9)
    )
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "Row",
                f"""<h1>Row</h1><lf-playground id="row" label="What now?" controls="rail">
<form>{settings}<footer>{output if sentence else ""}{buttons}<button type="reset">Reset</button>
</footer></form><div>{"<p>The preview runs past the window.</p>" * 30}</div></lf-playground>""",
            )
        ),
    )
    send = page.locator("#row [data-lf-playground-submit]").first

    def boxes():
        found = []
        for width, height in ((320, 568), (390, 844), (1440, 900)):
            resized(page, width, height)
            page.locator("#row > div").evaluate("node => node.scrollIntoView()")
            scroll_settled(page)
            found.append(
                page.evaluate("""() => [...document.querySelectorAll(
                  '#row footer button')].map(node => {
                    const box = node.getBoundingClientRect();
                    return [box.x, box.y, box.width].map(Math.round);
                  })""")
            )
        return found

    before = boxes()
    phones = {tuple(box[2] for box in row) for row in before[:2]}
    assert len(phones) == (1 if "name=" in buttons else 2)
    with sending(page, "the answer"):
        send.click()
    expect(send).to_have_attribute("aria-pressed", "true")
    assert boxes() == before
    page.get_by_label("Setting 0").focus()
    scroll_settled(page)
    page.keyboard.press("ArrowRight")
    expect(send).to_have_attribute("aria-pressed", "false")
    assert boxes() == before


def test_a_pages_own_check_holds_the_form_back_as_the_browser_does(browser, serve):
    page = open_page(
        browser,
        serve(
            TICKET_PAGE.replace(
                "</body>",
                """<script>const { note } = document.querySelector("form").elements;
  const check = () => note.setCustomValidity(note.value ? "" : "Say why");
  note.addEventListener("input", check);
  check();</script></body>""",
            )
        ),
    )
    send, note = page.get_by_role("button", name="Send it"), page.get_by_label("Note")
    send.click()
    expect(note).to_be_focused()
    expect(note).to_have_js_property("validationMessage", "Say why")
    round_trip(page)
    assert not actions(serve.page_dir)
    note.fill("It rains")
    with sending(page, "the form"):
        send.click()
    assert actions(serve.page_dir)[-1]["detail"]["values"]["note"] == "It rains"


def test_sent_means_every_field_the_form_has_is_in_the_answer(browser, serve):
    """A field a revision adds isn't in the answer that stands, and a press sends it. One it
    takes away no longer counts, and the user's own tick does."""

    def source(*names):
        fields = "".join(
            f'<label><input type="checkbox" name="{name}" checked> {name}</label>'
            for name in names
        )
        return leaf_page(
            "Parts",
            f"""<h1>Parts</h1><lf-playground id="card" label="Which parts?">
<form>{fields}<button>Save</button><button type="reset">Start again</button></form></lf-playground>""",
        )

    page = open_page(browser, live_url(serve(source("lid", "cup"))))
    playground = page.locator("#card")
    save = page.get_by_role("button", name="Save", exact=True)

    def choices():
        return [
            each["detail"]["values"]
            for each in actions(serve.page_dir)
            if each["verb"] == "choose"
        ]

    with sending(page, "the choice"):
        save.click()
    expect(save).to_have_attribute("title", "Sent to Claude")

    stamp_page(serve.page_dir, source("lid", "cup", "reminders"), "a third part")
    wait_for_revision(page, 2)
    added = page.get_by_role("checkbox", name="reminders")
    expect(added).to_be_checked()
    expect(save).to_have_attribute("title", "Changed since you sent it to Claude")
    expect(playground).not_to_have_attribute("data-lf-playground-chosen")
    assert not work_lists.work_lists(page)["onUser"]
    with sending(page, "all three"):
        save.click()
    assert choices()[-1] == {"lid": True, "cup": True, "reminders": True}
    expect(save).to_have_attribute("title", "Sent to Claude")

    stamp_page(serve.page_dir, source("lid", "reminders"), "no cup")
    wait_for_revision(page, 3)
    expect(page.get_by_role("checkbox", name="cup")).to_have_count(0)
    expect(save).to_have_attribute("title", "Sent to Claude")
    page.locator("#card form").evaluate("form => form.requestSubmit()")
    round_trip(page)
    assert len(choices()) == 2

    added.uncheck()
    expect(save).to_have_attribute("title", "Changed since you sent it to Claude")
    page.get_by_role("button", name="Undo changes").click()
    expect(added).to_be_checked()
    expect(save).to_have_attribute("title", "Sent to Claude")
    added.uncheck()
    with sending(page, "the unticked part"):
        save.click()
    assert choices()[-1] == {"lid": True, "reminders": False}


@pytest.mark.parametrize(
    ("sent", "revised", "pick", "picked"),
    [
        pytest.param(
            '<select name="friday" aria-label="Friday"><option>Tacos</option>'
            "<option selected>Curry</option><option>Pizza</option></select>",
            '<select name="friday" aria-label="Friday"><option>Tacos</option>'
            "<option selected>Fajitas</option><option>Pizza</option></select>",
            lambda page: page.get_by_label("Friday").select_option("Pizza"),
            "Pizza",
            id="select",
        ),
        pytest.param(
            '<label><input type="radio" name="friday" value="curry" checked> Curry</label>'
            '<label><input type="radio" name="friday" value="pizza"> Pizza</label>',
            '<label><input type="radio" name="friday" value="fajitas" checked> Fajitas</label>'
            '<label><input type="radio" name="friday" value="pizza"> Pizza</label>',
            lambda page: page.get_by_label("Pizza").check(),
            "pizza",
            id="radios",
        ),
        pytest.param(
            '<label><input type="checkbox" name="friday" value="rice" checked> Rice</label>'
            '<label><input type="checkbox" name="friday" value="naan" checked> Naan</label>'
            '<label><input type="checkbox" name="friday" value="dal"> Dal</label>',
            '<label><input type="checkbox" name="friday" value="rice" checked> Rice</label>'
            '<label><input type="checkbox" name="friday" value="dal"> Dal</label>',
            lambda page: page.get_by_label("Dal").check(),
            ["rice", "dal"],
            id="group",
        ),
        pytest.param(
            '<input type="range" name="friday" aria-label="Friday" max="9" value="8">',
            '<input type="range" name="friday" aria-label="Friday" max="5" value="4">',
            lambda page: page.get_by_label("Friday").press("ArrowRight"),
            5,
            id="slider",
        ),
    ],
)
def test_an_author_can_take_away_what_was_sent(
    browser, serve, sent, revised, pick, picked
):
    """Once a field can't hold the value the agent has, what the form shows isn't sent, and
    a press sends it."""

    def source(friday):
        return leaf_page(
            "Dinners",
            f"""<h1>Dinners</h1><lf-playground id="week" label="Which dinners?"><form>
{friday}<label>Note <input name="note"></label><button>Save</button></form></lf-playground>""",
        )

    page = open_page(browser, live_url(serve(source(sent))))
    save = page.locator("#week button").first
    page.get_by_label("Note").fill("Fajitas on Friday, please")
    with sending(page, "the dinners"):
        save.click()
    page.get_by_role("heading", name="Dinners").click()
    stamp_page(serve.page_dir, source(revised), "fajitas on Friday")
    wait_for_revision(page, 2)
    expect(save).to_have_attribute("title", "Changed since you sent it to Claude")
    page.reload()
    wait_until_ready(page)
    expect(save).to_have_attribute("title", "Changed since you sent it to Claude")
    with sending(page, "what the form shows"):
        save.click()
    expect(save).to_have_attribute("title", "Sent to Claude")

    pick(page)
    expect(save).to_have_attribute("title", "Changed since you sent it to Claude")
    with sending(page, "the new pick"):
        save.click()
    assert actions(serve.page_dir)[-1]["detail"]["values"] == {
        "friday": picked,
        "note": "Fajitas on Friday, please",
    }


@pytest.mark.parametrize("sends", [True, False])
def test_withdrawing_one_option_keeps_the_users_other_picks(browser, serve, sends):
    """Down to a lone tick box, which stays one of a list, and as others join it again."""
    regions = ("us-east", "eu-west", "ap-south")

    def source(*offered):
        ticks = "".join(
            f'<label><input type="checkbox" name="ticked" value="{at}"> {at}</label>'
            for at in offered
        )
        options = "".join(f"<option>{at}</option>" for at in offered)
        return leaf_page(
            "Regions",
            f"""<h1>Regions</h1><lf-playground id="regions" label="Which?"><form>{ticks}
<select name="listed" aria-label="Listed" multiple>{options}</select>
<button>Send them</button></form></lf-playground>""",
        )

    page = open_page(browser, live_url(serve(source(*regions))))
    listed = page.get_by_label("Listed")
    for region in ("us-east", "ap-south"):
        page.get_by_label(region).check()
    listed.select_option(["us-east", "ap-south"])
    if sends:
        with sending(page, "both"):
            page.get_by_role("button", name="Send them").click()
    page.get_by_role("heading", name="Regions").click()
    round_trip(page)
    for revision, offered in enumerate((regions[:2], regions[:1], regions[:2]), 2):
        stamp_page(serve.page_dir, source(*offered), f"offers {len(offered)}")
        wait_for_revision(page, revision)
        for _ in range(2):
            boxes = page.get_by_role("checkbox")
            expect(boxes).to_have_count(len(offered))
            assert [box.is_checked() for box in boxes.all()] == [
                at == "us-east" for at in offered
            ]
            expect(listed).to_have_values(["us-east"])
            if sends:
                expect(page.get_by_role("button", name="Send them")).to_have_attribute(
                    "title", "Changed since you sent it to Claude"
                )
            page.reload()
            wait_until_ready(page)


def test_a_settled_form_says_nothing_is_unsent(browser, serve):
    """Once the author has ended the question nothing is owed, whatever they have since
    made of the fields, and whether or not a choice was ever sent. A press still sends."""

    def source(attrs, fields):
        return leaf_page(
            "Shifts",
            f"""<h1>Shifts</h1><lf-playground id="shifts" label="Which shifts?"{attrs}><form>
{fields}<lf-playground-output>Book <output for="day"></output>.</lf-playground-output>
<button>Save</button><button type="reset">Start again</button></form></lf-playground>""",
        )

    asked = source(
        "",
        '<label>Day <input name="day" value="Monday"></label>'
        '<label>Desk <input name="desk" value="Oak"></label>'
        '<label>Till <input name="till" value="noon"></label>',
    )
    # One renamed, one left out, one added and one the author has set since.
    ended = source(
        " settled",
        '<label>Day <input name="day" value="Friday"></label>'
        '<label>Hall <input name="hall" value="Oak"></label>'
        '<label>Tea <input name="tea" value="green"></label>',
    )
    page = open_page(browser, live_url(serve(asked)))
    playground = page.locator("#shifts")
    save = playground.locator("form > button").first
    unsent = re.compile("was |Undo changes")

    def quiet():
        expect(playground).not_to_contain_text(unsent, use_inner_text=True)
        expect(page.locator("[data-lf-playground-changed]")).to_have_count(0)
        expect(page.locator("[data-lf-playground-was]")).to_have_count(0)
        expect(save).not_to_have_attribute("title", re.compile("Changed"))

    page.get_by_label("Day").fill("Tuesday")
    with sending(page, "the shifts"):
        save.click()
    page.get_by_role("heading", name="Shifts").click()
    page.get_by_label("Desk").fill("Elm")
    expect(playground).to_contain_text(unsent, use_inner_text=True)
    page.get_by_label("Desk").fill("Oak")
    page.get_by_role("heading", name="Shifts").click()
    stamp_page(serve.page_dir, ended, "settled")
    wait_for_revision(page, 2)
    expect(page.get_by_label("Hall")).to_have_value("Oak")
    quiet()
    page.reload()
    wait_until_ready(page)
    quiet()
    page.get_by_label("Tea").fill("black")
    quiet()
    with sending(page, "one more answer"):
        save.click()
    expect(save).to_have_attribute("aria-pressed", "true")
    assert actions(serve.page_dir)[-1]["detail"]["values"]["tea"] == "black"


LONG_NAME = 'Thursday: what can "he" cook?'
# A form whose script sets its fields itself and sends no event for them. `set` gives it a
# round of values, and it answers the user's own change and the press with the next.
SILENT_PAGE = leaf_page(
    "Stalls",
    f"""<h1>Stalls</h1><lf-playground id="stall" label="Which stall?"><form id="stall-form">
  <label>Tables <input type="number" name="tables"></label>
  <label>Backup <select name="backup"><option value=""></option><option>A1</option><option>B1</option></select></label>
  <label><input type="checkbox" name="power"> Power</label>
  <label><input type="radio" name="row" value="near"> Near</label>
  <label><input type="radio" name="row" value="far"> Far</label>
  <label>Sign <input name="sign"></label>
  <label>Thursday <input name="{escape(LONG_NAME)}"></label>
  <label id="gone">Gone <input name="gone"></label><span id="rows"></span>
  <input type="hidden" name="total" value="">
  <lf-playground-output>Book it for £<output for="total"></output>.</lf-playground-output>
  <button name="act" value="book">Book it</button></form></lf-playground>
<script>
  const form = document.getElementById("stall-form");
  const rounds = [["A1", true, "near", "Prints", "10"], ["B1", false, "far", "Maps", "30"]];
  let round = 0, on = "";
  function set() {{
    const [backup, power, row, words, total] = rounds[round++ % 2];
    const {{ elements }} = form;
    elements.backup.value = backup;
    elements.power.checked = power;
    for (const radio of elements.row) radio.checked = radio.value === row;
    elements.sign.value = elements[{json.dumps(LONG_NAME)}].value = words;
    elements.total.value = total;
    rows(`${{words}} A`, `${{words}} B`);
  }}
  function rows(...guests) {{
    document.getElementById("gone")?.remove();
    document.getElementById("rows").innerHTML = guests
      .map((guest) => `<input name="guest" title="${{guest}}">`)
      .join("");
    form.elements.guest.forEach((field, at) => {{ field.value = guests[at]; }});
  }}
  document.addEventListener("input", () => on === "input" && set());
  form.addEventListener("submit", () => on === "submit" && set());
  if (sessionStorage.drawn) rows("", "");
</script>""",
)
ROUNDS = [
    {
        "backup": backup,
        "power": power,
        "row": row,
        "sign": words,
        LONG_NAME: words,
        "guest": [f"{words} A", f"{words} B"],
        "total": total,
        "act": "book",
    }
    for backup, power, row, words, total in [
        ("A1", True, "near", "Prints", "10"),
        ("B1", False, "far", "Maps", "30"),
    ]
]


def test_a_form_sends_what_the_browser_would(browser, serve):
    """A disabled member of a group is left out, a list nobody chose from has no value, and
    a field elsewhere on the page joins with `form=`."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Box",
                """<h1>Box</h1><lf-playground id="box" label="Which box?"><form id="box-form">
<label><input type="checkbox" name="food" value="veg" checked disabled> Veg</label>
<label><input type="checkbox" name="food" value="fruit" checked> Fruit</label>
<label><input type="radio" name="day" value="mon" checked disabled> Monday</label>
<label><input type="radio" name="day" value="tue"> Tuesday</label>
<select name="size" size="3" aria-label="Size"><option>Small</option><option>Big</option></select>
<button>Order it</button></form></lf-playground>
<label>Leave it at <input name="porch" form="box-form" value="The porch"></label>""",
            )
        ),
    )
    page.get_by_label("Leave it at").fill("The back door")
    with sending(page, "the box"):
        page.get_by_role("button", name="Order it").click()
    assert actions(serve.page_dir)[-1]["detail"]["values"] == {
        "food": ["fruit"],
        "day": None,
        "size": "",
        "porch": "The back door",
    }


@pytest.mark.parametrize("send", ["the button", "Questions"])
@pytest.mark.parametrize("when", ["input", "submit", "neither"])
def test_the_agent_gets_what_the_form_holds_at_the_press(browser, serve, when, send):
    """A page's script sets each kind of field, adds two and removes one, with no event:
    as the user changes another, as the form is sent, or between the two. What is sent is
    what the form then shows, and the page's own marks agree with it."""
    page = open_page(browser, serve(SILENT_PAGE))
    playground = page.locator("#stall")
    book = playground.get_by_role("button", name="Book it")
    for turn, sent in enumerate(ROUNDS):
        page.evaluate("when => { on = when; }", when)
        if when == "input":
            page.get_by_label("Tables").fill(str(turn + 2))
        elif when == "neither":
            page.evaluate("set()")
        with sending(page, "the answer"):
            if send == "Questions":
                card = open_questions(page).locator(".lf-fp-work-item")
                card.get_by_role("button", name="Book it").click()
            else:
                page.get_by_role("button", name="Book it").click()
        page.evaluate("() => { on = ''; }")
        detail = actions(serve.page_dir)[-1]["detail"]
        sent = {**sent, "tables": turn + 2 if when == "input" else None}
        assert detail["values"] == sent
        assert detail["instruction"] == f"Book it for £{sent['total']}."
        assert {"backup", "row", "total"} <= set(detail["changed"])
        page.keyboard.press("Escape")
        expect(book).to_have_attribute("aria-pressed", "true")
        assert json.loads(playground.get_attribute("data-lf-playground-chosen")) == sent
        for name in ("backup", "row", "sign", "total"):
            expect(playground).to_have_attribute(
                f"data-lf-playground-field-{name}", sent[name]
            )
        shown = page.evaluate("Object.fromEntries(new FormData(form))")
        assert {name: shown[name] for name in ("backup", "row", "total")} == {
            name: sent[name] for name in ("backup", "row", "total")
        }
        if not turn:
            past_a_double_press(page)
            with sending(page, "the undo"):
                book.click()
            expect(playground).not_to_have_attribute("data-lf-playground-chosen")
            past_a_double_press(page)

    # The script draws its fields again after a reload, and Leaf fills them in with the rest.
    page.evaluate("() => { sessionStorage.drawn = '1'; }")
    page.reload()
    wait_until_ready(page)
    expect(page.locator("[name=guest]").first).to_have_value("Maps A")
    expect(page.locator("[name=total]")).to_have_value("30")
    expect(book).to_have_attribute("aria-pressed", "true")


def test_questions_offers_a_forms_answers_only_with_all_they_would_send(browser, serve):
    """Questions lists each answer of a form in its order, and a digit there gives that
    one. A form whose fields start with values the reader can't see there, and an action
    that sends what its fields hold, give no answer from Questions, which leads to the
    page."""
    answers = "".join(
        f'<button name="act" value="{word}">{word.title()}</button>'
        for word in ("refund", "fix", "escalate", "close")
    )
    note = '<label>Note <textarea name="note"></textarea></label>'
    slider = '<label>Pounds <input type="range" name="pounds" value="5"></label>'
    asks = {
        "ticket": note + answers,
        "budget": slider + answers,
        "survey": note + "<button>Send my answers</button>",
        "approve": "<button>Approve</button>",
    }
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Four questions",
                "<h1>Four questions</h1>"
                + "".join(
                    f'<lf-playground id="{name}" label="The {name}?"><form>{form}</form>'
                    "</lf-playground>"
                    for name, form in asks.items()
                ),
            )
        ),
    )
    card = open_questions(page).locator(".lf-fp-work-item")

    def offered(name):
        return card.filter(has_text=f"The {name}?").get_by_role(
            "button", name=re.compile("Refund|Fix|Escalate|Close|Send my|Approve")
        )

    expect(offered("ticket")).to_have_text(
        [re.compile(word) for word in ("Refund", "Fix", "Escalate", "Close")]
    )
    expect(offered("approve")).to_have_text([re.compile("Approve")])
    expect(card).to_have_count(4)
    assert (offered("budget").count(), offered("survey").count()) == (0, 0)

    # A digit gives the answer the page's own button gives, as a press on it does, and the
    # card then takes it back with its Undo.
    third = page.locator('#ticket [value="escalate"]')
    answer = {
        "values": {"note": "", "act": "escalate"},
        "changed": [],
        "says": {"act": "Escalate"},
    }
    for press in (
        lambda: (offered("ticket").nth(0).focus(), page.keyboard.press("3")),
        lambda: offered("ticket").nth(2).click(),
    ):
        with sending(page, "the third answer"):
            press()
        assert actions(serve.page_dir)[-1]["detail"] == answer
        expect(third).to_have_attribute("aria-pressed", "true")
        assert len(work_lists.work_lists(page)["onUser"]) == 3
        ticket = card.filter(has_text="The ticket?")
        expect(ticket).to_contain_text("Escalate")
        with sending(page, "the undo"):
            ticket.get_by_role("button", name="Undo").click()
        expect(third).to_have_attribute("aria-pressed", "false")
        expect(offered("ticket")).to_have_count(4)

    # On the page the digit gives the answer beside the settings it goes with.
    page.keyboard.press("Escape")
    page.get_by_label("Pounds").focus()
    with sending(page, "the budget's second answer"):
        page.keyboard.press("2")
    assert actions(serve.page_dir)[-1]["detail"]["values"] == {
        "pounds": 5,
        "act": "fix",
    }


def test_questions_and_the_digits_send_only_what_the_form_would(browser, serve):
    """A button the page has disabled answers from nowhere, and a form that a field
    elsewhere on the page has joined with a value, or that needs a tick, is answered on
    the page."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Release",
                """<h1>Release</h1>
<p><label>Hours <input name="hours" form="later-form" value="4"></label></p>
<lf-playground id="ship" label="Ship it?"><form>
  <button id="yes" name="act" value="ship">Ship</button>
  <button name="act" value="wait">Wait</button></form></lf-playground>
<lf-playground id="later" label="Delay it?"><form id="later-form">
  <button name="act" value="delay">Delay</button></form></lf-playground>
<lf-playground id="read" label="Agree it?"><form>
  <label><input type="checkbox" required> I have read it</label>
  <button name="act" value="agree">Agree</button></form></lf-playground>
<script>document.getElementById("yes").disabled = true;</script>""",
            )
        ),
    )
    # What the author hears of the box, which has no name on purpose.
    consume_browser_errors(page, "which has no name")
    card = open_questions(page).locator(".lf-fp-work-item")
    answers = ".lf-fp-answer"
    expect(card.filter(has_text="Ship it?").locator(answers)).to_have_text(["Wait"])
    for asked in ("Delay it?", "Agree it?"):
        expect(card.filter(has_text=asked)).to_have_count(1)
        expect(card.filter(has_text=asked).locator(answers)).to_have_count(0)
    page.keyboard.press("Escape")
    page.locator("#ship").get_by_role("button", name="Wait").focus()
    page.keyboard.press("1")
    round_trip(page)
    assert not actions(serve.page_dir)
    with sending(page, "the answer"):
        page.keyboard.press("2")
    assert actions(serve.page_dir)[-1]["detail"]["values"] == {"act": "wait"}


def test_an_answer_goes_by_the_words_its_button_shows(browser, serve):
    """A button whose styles choose its words by whether it is pressed has one name at a
    time: Questions, the record and the undo notice each say the words on the page,
    those of a tab put away included, and an `aria-label` stands for a button's words.
    The digit answers on the page, which leaves it to `?` to list."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Dinners",
                """<h1>Dinners</h1><style>
  #monday:not([aria-pressed="true"]) .back, #monday[aria-pressed="true"] .to { display: none }
  #friday small { display: block }
  [hidden] { display: none }
</style><div id="dinners">
<lf-playground id="swap" label="Swap Monday’s dinner?"><form>
  <button id="monday" name="swap" value="rice">Swap for <span class="to">rice</span><span
    class="back">potatoes</span></button></form></lf-playground>
<lf-playground id="order" label="And Friday’s?"><form>
  <button id="friday" name="cook" value="us">Pizza<small>from <i aria-hidden="true">★</i>
    scratch</small></button>
  <button aria-label="Order pizza" name="cook" value="them">☎</button></form></lf-playground>
</div>""",
            )
        ),
    )
    monday = page.locator("#monday")
    says = page.locator(".lf-live")

    def offered(question):
        card = open_questions(page).locator(".lf-fp-work-item")
        return card.filter(has_text=question).locator(".lf-fp-answer")

    expect(offered("Friday")).to_have_text(["Pizza from scratch", "Order pizza"])
    expect(offered("Monday")).to_have_text(["Swap for rice"])
    page.keyboard.press("Escape")

    # Each press records the words it was made on, and the button then shows its others.
    monday.focus()
    with sending(page, "the swap"):
        page.keyboard.press("1")
    answer = {
        "values": {"swap": "rice"},
        "changed": [],
        "says": {"swap": "Swap for rice"},
    }
    assert actions(serve.page_dir)[-1]["detail"] == answer
    expect(monday).to_have_text("Swap for potatoes", use_inner_text=True)
    expect(page.locator("#dinners .lf-key-badge")).to_have_count(0)
    page.keyboard.press("?")
    row = command_reference_rows(page, "In a playground").locator(
        '[data-lf-command="playground.choose"]'
    )
    expect(row).to_contain_text("1")
    expect(row).to_contain_text("Swap for potatoes")
    page.keyboard.press("Escape")
    undo(page)
    expect(says).to_contain_text("Undone: Chose “Swap for rice”")

    # A tab put away draws none of its buttons, and Questions still names each as it
    # would.
    page.locator("#dinners").evaluate("dinners => { dinners.hidden = true; }")
    with sending(page, "the swap from Questions"):
        offered("Monday").click()
    assert actions(serve.page_dir)[-1]["detail"] == answer
    done = page.locator(".lf-fp-work-item").filter(has_text="Monday")
    expect(done).to_contain_text("Swap for rice")
    page.keyboard.press("Escape")


@pytest.mark.parametrize("width", ["auto", "100%"])
@pytest.mark.parametrize(
    "sentence", ["", "<details><summary>Task</summary>{}</details>", "{}"]
)
def test_a_button_stays_pressed_until_something_changes(
    browser, serve, sentence, width
):
    """Once all of the form is sent its button reads pressed, keeps its place and its
    focus, and nothing below it moves. Pressed again it takes the answer back, and a
    change makes it one to press once more. A second Enter, a key held down or the second
    click of a double click leaves the answer."""
    output = (
        '<lf-playground-output>Set <output for="size"></output></lf-playground-output>'
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Card",
                f"""<style>#save {{ width: {width}; background: #222; color: #fff }}</style>
<h1>Card</h1><lf-playground id="card" label="Which size?"><form>
<label>Size <input name="size" value="3"></label>
<div style="display: flex; flex-wrap: wrap"><button id="save">Save</button><button type="reset">Start again</button></div>
{sentence.format(output)}</form></lf-playground><p id="after">After</p>""",
            )
        ),
    )
    save, size = page.locator("#save"), page.get_by_label("Size", exact=True)
    boxes = """() => ['#save', '#after'].map(at => {
      const box = document.querySelector(at).getBoundingClientRect();
      return ['x', 'y', 'height', 'width'].map(side => Math.round(box[side]));
    })"""
    before = page.evaluate(boxes)

    def reads(pressed, *verbs):
        round_trip(page)
        expect(save).to_have_attribute("aria-pressed", "true" if pressed else "false")
        # Done's pressed face stands over the page's own.
        page.mouse.move(0, 0)
        own = (
            save.evaluate("node => getComputedStyle(node).color")
            == "rgb(255, 255, 255)"
        )
        assert own != pressed
        assert page.evaluate(boxes) == before
        assert [
            event.get("verb", event["kind"])
            for event in events_model.read_events(serve.page_dir)
            if event["kind"] in ("action", "undo") and event.get("verb") != "tune"
        ] == list(verbs)
        past_a_double_press(page)

    reads(False)
    save.focus()
    with sending(page, "the size"):
        page.keyboard.press("Enter")
        page.keyboard.press("Enter")
    expect(save).to_be_focused()
    reads(True, "choose")
    page.reload()
    wait_until_ready(page)
    reads(True, "choose")
    with sending(page, "the answer taken back"):
        save.click()
    reads(False, "choose", "undo")
    save.focus()
    with sending(page, "the size again"):
        page.keyboard.down("Enter")
        page.keyboard.down("Enter")
        page.keyboard.up("Enter")
    reads(True, "choose", "undo", "choose")
    size.press("Enter")
    reads(True, "choose", "undo", "choose")
    size.fill("4")
    expect(save).to_have_attribute("title", "Changed since you sent it to Claude")
    with sending(page, "the new size"):
        save.dblclick()
    reads(True, "choose", "undo", "choose", "choose")
    # A change made between two quick presses is sent.
    with sending(page, "the fifth size"):
        size.fill("5")
        save.click()
        size.fill("6")
        save.click()
    reads(True, "choose", "undo", *["choose"] * 4)
    assert actions(serve.page_dir)[-1]["detail"]["values"] == {"size": "6"}
    with sending(page, "the last answer taken back"):
        save.dblclick()
    reads(False, "choose", "undo", *["choose"] * 4, "undo")


def test_a_second_press_at_once_leaves_the_answer_sent(browser, serve):
    """WebKit counts the second tap of a double tap as one more single press."""
    url = serve(
        leaf_page(
            "Record",
            """<h1>Record</h1><lf-playground id="record" label="Record it?"><form>
<input name="why" value="Rain"><button id="send">Record my choice</button></form></lf-playground>""",
        )
    )
    page = open_page(browser, url)
    with sending(page, "the choice"):
        page.evaluate("""async () => {
          const send = document.querySelector('#send');
          const press = () => send.dispatchEvent(
            new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
          press();
          while (send.ariaPressed !== 'true') await new Promise(requestAnimationFrame);
          press();
        }""")
    round_trip(page)
    expect(page.locator("#record[data-lf-playground-chosen]")).to_have_count(1)
    assert [each["verb"] for each in actions(serve.page_dir)] == ["choose"]


@pytest.mark.parametrize(
    ("controls", "style", "fits"),
    [
        ("", "", True),
        ('controls="top"', "", True),
        ('controls="rail"', "", True),
        ('controls="top"', "wide", True),
        ("", "wide", True),
        ("", "box-sizing: border-box; padding: 8px", True),
        ("", "height: 60px", False),
        ("", "width: 100%", True),
    ],
)
def test_a_text_box_grows_with_its_words(browser, serve, controls, style, fits):
    """It starts with room for its `rows`, whatever its sizing, in Leaf's layout too and on
    a phone, which one of 60 `cols` fits. The box beside it stays put as it fills. A height
    the page sets stays."""
    asks = 'cols="60"' if style == "wide" else f'style="{style}"'
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Roll back",
                f"""<h1>Roll back</h1><lf-playground id="roll" label="Roll back?" {controls} data-width="available"><form>
<label>Condition <textarea name="condition" rows="3" {asks}></textarea></label>
<label>By <input name="by"></label>
<button>Roll back to 4.11</button></form></lf-playground>""",
            )
        ),
    )
    box = page.get_by_label("Condition")
    size = "box => [box.offsetWidth, box.offsetHeight, box.scrollHeight - box.clientHeight]"
    line = "box => parseFloat(getComputedStyle(box).lineHeight)"
    beside = """box => {
      const [one, two] = [box, box.form.elements.by].map((each) => each.getBoundingClientRect());
      return [two.x - one.x, two.y - one.y];
    }"""
    for window in ((1280, 800), (390, 844)):
        resized(page, *window)
        box.fill("")
        width, height, _ = box.evaluate(size)
        apart = box.evaluate(beside)
        if controls:
            assert width > 100 and height >= 3 * box.evaluate(line)
        if fits:
            # Three lines typed into it leave it, and the box beside it, as they were.
            box.fill("Only if\nDana agrees\nby noon")
            assert box.evaluate(size) == [width, height, 0]
            assert box.evaluate(beside) == apart
        box.fill("Only if Dana hasn't confirmed the fix by noon. " * 12)
        after, taller, hidden = box.evaluate(size)
        assert after == width
        if controls:
            assert box.evaluate(
                "box => box.getBoundingClientRect().right"
                " <= box.form.getBoundingClientRect().right + 1"
            )
        assert (taller > height, hidden <= 1) == (fits, fits)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")


def test_words_beside_an_answer_are_part_of_it(browser, serve):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Swap",
                """<h1>Swap</h1><lf-playground id="swap" label="Swap shifts on Friday?"><form>
<label><input type="radio" name="answer" value="yes"> Yes</label>
<label><input type="radio" name="answer" value="no"> No</label>
<label>On what condition? <textarea name="condition"></textarea></label>
<button>Send my answer</button></form></lf-playground>""",
            )
        ),
    )
    send = page.locator("#swap button").first
    condition = page.get_by_label("On what condition?")
    page.get_by_label("Yes").check()
    condition.fill("If Bea closes up")
    with sending(page, "the answer"):
        send.click()
    expect(send).to_have_attribute("title", "Sent to Claude")
    condition.fill("If Bea closes up and has the keys")
    expect(send).to_have_attribute("title", "Changed since you sent it to Claude")
    with sending(page, "the new condition"):
        send.click()
    expect(send).to_have_attribute("title", "Sent to Claude")
    assert actions(serve.page_dir)[-1]["detail"]["values"] == {
        "answer": "yes",
        "condition": "If Bea closes up and has the keys",
    }


def test_a_field_named_as_its_forms_own_members_is_a_field(browser, serve):
    names = ("method", "elements", "reset", "requestSubmit")
    fields = "".join(f'<label>{n} <input name="{n}"></label>' for n in names)
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Test",
                f"""<h1>Test</h1><lf-playground id="t" label="Which test?"><form>{fields}
<button>Send it</button></form></lf-playground>""",
            )
        ),
    )
    url = page.url
    page.get_by_label("method").fill("Taste it")
    page.get_by_role("button", name="Send it").focus()
    with sending(page, "the test"):
        page.keyboard.press("1")
    assert page.url == url
    assert actions(serve.page_dir)[-1]["detail"]["values"] == {
        **dict.fromkeys(names, ""),
        "method": "Taste it",
    }


def _tuned(page_dir, widget):
    """The settings each `tune` of `widget` recorded, in log order. The user has made no
    other gesture on the page, and none asks for the agent's attention."""
    made = actions(page_dir)
    assert {event["verb"] for event in made} <= {"tune"}
    assert not any(event["attention"] for event in made)
    return [event["detail"]["values"] for event in made if event["widget"] == widget]


def test_a_form_with_no_submit_button_records_its_settings_and_asks_nothing(
    browser, serve
):
    """The agent can read what the user set, and nothing waits on them. The settings reach
    the preview, and Enter in a field doesn't leave the page. A preset and the page's own
    reset button work as they do in one that asks."""
    source = PLAIN_PAGE
    for button in re.findall(r'<button type="submit".*?</button>', PLAIN_PAGE):
        source = source.replace(button, "")
    source = source.replace(
        "<output",
        '<lf-playground-preset id="big" label="Big team"><lf-playground-setting'
        ' for="seats" value="9"></lf-playground-setting></lf-playground-preset><output',
    )
    page = open_page(browser, serve(source))
    url = page.url
    assert work_lists.work_lists(page)["onUser"] == []
    page.get_by_role("button", name="Big team").click()
    expect(page.locator("#total")).to_have_text("£72")
    wait_for(
        lambda: _tuned(serve.page_dir, "plan"),
        lambda tunes: tunes == [{"seats": 9}],
        failure="the preset was never recorded",
    )
    page.reload()
    wait_until_ready(page)
    expect(page.locator("#total")).to_have_text("£72")
    page.get_by_role("button", name="Start again").click()
    expect(page.locator("#total")).to_have_text("£24")
    page.get_by_label("Email", exact=True).fill("ada@example.com")
    page.get_by_label("Email", exact=True).press("Enter")
    assert page.url == url
    wait_for(
        lambda: _tuned(serve.page_dir, "plan")[-1],
        lambda values: values == {"email": "ada@example.com"},
        failure="the settings were never recorded",
    )
    assert work_lists.work_lists(page)["onUser"] == []


def test_an_explorers_settings_show_on_the_users_other_device(browser, serve):
    """What the user set on a laptop is what their phone opens on, and a change they make
    there reaches the page still open on the laptop."""
    url = live_url(serve(_ring_explorers("one", "user:1", 128)))
    laptop = open_page(browser, url)
    first = laptop.locator("#first")
    first.get_by_label("Points").fill("64")
    first.get_by_label("Hash").select_option("fnv")
    wait_for(
        lambda: _tuned(serve.page_dir, "first")[-1:],
        lambda tunes: tunes == [{"points": 64, "hash": "fnv"}],
        failure="the settings were never recorded",
    )
    phone = open_page(
        browser,
        url,
        context=browser.new_context(viewport={"width": 390, "height": 844}),
    )
    there = phone.locator("#first")
    expect(there.get_by_label("Points")).to_have_value("64")
    expect(there.get_by_label("Hash")).to_have_value("fnv")
    there.get_by_role("checkbox", name="Replica").check()
    expect(first.get_by_role("checkbox", name="Replica")).to_be_checked()
    expect(first.get_by_label("Points")).to_have_value("64")


def test_undo_takes_back_one_change_in_an_explorer(browser, serve):
    """⌘Z puts back the newest setting alone and says what it took back, and still puts
    one back after a reload."""
    page = open_page(browser, live_url(serve(_ring_explorers("one", "user:1", 128))))
    says = page.locator(".lf-live")
    first = page.locator("#first")
    replica = first.get_by_role("checkbox", name="Replica")
    skewed = first.get_by_role("radio", name="Skewed")
    hash_field = first.get_by_label("Hash")
    for change in (
        replica.check,
        skewed.check,
        lambda: hash_field.select_option("fnv"),
    ):
        with sending(page, "a setting"):
            change()
    undo(page)
    expect(says).to_contain_text("Undone: Changed the playground's settings")
    expect(hash_field).to_have_value("md5")
    expect(skewed).to_be_checked()
    page.reload()
    wait_until_ready(page)
    undo(page)
    expect(skewed).not_to_be_checked()
    expect(replica).to_be_checked()


def test_enter_and_a_reworded_sentence_leave_the_answer_that_stands(browser, serve):
    """Enter in a field sends the answer the user gave, with the newer note, rather than
    the form's first button's. An answer the agent has stays sent as it rewords the
    sentence around it."""
    source = TICKET_PAGE.replace("textarea", "input").replace(
        "<button>Send it</button>",
        '<button name="act" value="approve">Approve</button>'
        '<button name="act" value="hold">Hold</button>',
    )
    page = open_page(browser, live_url(serve(source)))
    playground, note = page.locator("#ticket"), page.get_by_label("Note")
    with sending(page, "the answer"):
        page.get_by_role("button", name="Hold").click()
    note.fill("Ask first")
    with sending(page, "the newer note"):
        note.press("Enter")
    values = actions(serve.page_dir)[-1]["detail"]["values"]
    assert (values["act"], values["note"]) == ("hold", "Ask first")

    page.get_by_role("button", name="Hold").focus()
    stamp_page(serve.page_dir, source.replace("Do it", "Now do it"), "reworded")
    wait_for_revision(page, 2)
    expect(playground.locator("lf-playground-output")).to_contain_text("Now do it")
    expect(playground).to_have_attribute(
        "data-lf-playground-chosen", re.compile("hold")
    )


def _ring_explorers(script, key, points):
    """Two explorers of the same fields, and a page script that says which key it finds
    in each as it runs."""
    explorers = "".join(
        f"""<lf-playground id="{ring}"><form>
  <label><input type="checkbox" name="replica"> Replica</label>
  <fieldset><legend>Load</legend>
    <label><input type="radio" name="load" value="even" checked> Even</label>
    <label><input type="radio" name="load" value="skewed"> Skewed</label>
  </fieldset>
  <label>Key <input name="key" value="{key}"></label>
  <label>Hash <select name="hash"><option>md5</option><option>fnv</option></select></label>
  <label>Points <input type="number" name="points" value="{points}"></label>
  <label>Servers <input type="number" name="servers" value="4"></label>
</form>
<lf-playground-preset id="{ring}-busy" label="Busy">
  <lf-playground-setting for="servers" value="9"></lf-playground-setting>
</lf-playground-preset>
<p>Ring {ring}</p></lf-playground>"""
        for ring in ("first", "second")
    )
    return leaf_page(
        "Rings",
        f"""<h1>Rings</h1>{explorers}<p id="drawn"></p><script>
  document.getElementById("drawn").textContent = "{script}: " +
    [...document.querySelectorAll("lf-playground")]
      .map(ring => ring.getAttribute("data-lf-playground-field-key")).join(", ");
</script>""",
    )


def test_an_explorer_keeps_what_the_user_set_as_its_page_reloads(browser, serve):
    """What a user sets in an explorer, by hand or with a preset, stands after a reload
    and after a revision that changes the page's script, which finds it there as it runs.
    A control they left alone takes the revision's value, each explorer keeps and records
    its own settings, and nothing is asked."""
    page = open_page(browser, live_url(serve(_ring_explorers("one", "user:1", 128))))
    first, second = page.locator("#first"), page.locator("#second")
    first.get_by_role("checkbox", name="Replica").check()
    first.get_by_role("radio", name="Skewed").check()
    first.get_by_label("Key").fill("cart:42")
    first.get_by_label("Hash").select_option("fnv")
    first.get_by_role("button", name="Busy").click()
    second.get_by_label("Key").fill("cart:7")
    settings = {
        "replica": True,
        "load": "skewed",
        "key": "cart:42",
        "hash": "fnv",
        "points": 128,
        "servers": 9,
    }
    others = {"replica": False, "load": "even", "hash": "md5", "servers": 4}
    assert _field_values(first) == settings

    page.reload()
    wait_until_ready(page)
    expect(page.locator("#drawn")).to_have_text("one: cart:42, cart:7")
    assert _field_values(first) == settings
    assert _field_values(second) == {**others, "key": "cart:7", "points": 128}

    # A revision waits while the user is in a field.
    page.get_by_role("heading", name="Rings").click()
    stamp_page(serve.page_dir, _ring_explorers("two", "user:2", 16), "an answer")
    wait_for_revision(page, 2)
    expect(page.locator("#drawn")).to_have_text("two: cart:42, cart:7")
    assert _field_values(first) == {**settings, "points": 16}
    assert _field_values(second) == {**others, "key": "cart:7", "points": 16}

    round_trip(page)
    changed = {name: value for name, value in settings.items() if name != "points"}
    assert _tuned(serve.page_dir, "first")[-1] == changed
    assert _tuned(serve.page_dir, "second")[-1] == {"key": "cart:7"}
    assert work_lists.work_lists(page)["onUser"] == []


def test_a_second_form_keeps_what_the_user_set_and_the_choice_leaves_it_out(
    browser, serve
):
    """In an explorer and beside a form that is sent, a form with no submit button and
    the preview it drives stand as the user left them after a reload and after a revision that changes
    the page's script. One they left alone takes the revision's value, Reset leaves them
    all, and the settings recorded name them where the choice sent names none."""

    def cards(script, zoom):
        return leaf_page(
            "Cards",
            "<h1>Cards</h1>"
            + "".join(
                f"""<lf-group id="{kind}-q" label="Which {kind} card?">
<lf-playground id="{kind}">
<form>
  <label>Theme <select id="{kind}-theme" name="theme"><option>light</option><option>dark</option></select></label>
  <label><input type="checkbox" name="grid"> Grid</label>
  <label>Caption <input name="caption" value="A card"></label>
  <label>Zoom <input type="number" name="zoom" value="{zoom}"></label>
</form>
<form><label>Radius <input type="number" name="radius" value="4"></label>
  {"" if kind == "explorer" else "<button>Use these settings</button>"}<button type="reset">Reset</button></form>
<p id="{kind}-says"><output for="theme"></output>, <output for="grid"></output>,
  <output for="caption"></output>, <output for="zoom"></output></p>
<lf-playground-output>Use radius <output for="radius"></output>.</lf-playground-output>
</lf-playground></lf-group>"""
                for kind in ("explorer", "sender")
            )
            + f"<script>window.script = '{script}';</script>",
        )

    page = open_page(browser, live_url(serve(cards("one", 100))))
    kinds = {kind: page.locator(f"#{kind}") for kind in ("explorer", "sender")}

    def stands(kind, caption, zoom):
        playground = kinds[kind]
        expect(page.locator(f"#{kind}-says")).to_have_text(
            f"dark, on, {caption}, {zoom}"
        )
        expect(playground).to_have_attribute("data-lf-playground-field-theme", "dark")
        expect(playground.get_by_label("Theme")).to_have_value("dark")
        expect(playground.get_by_label("Grid")).to_be_checked()
        expect(playground.get_by_label("Caption")).to_have_value(caption)
        expect(playground.get_by_label("Zoom")).to_have_value(str(zoom))

    for kind, playground in kinds.items():
        playground.get_by_label("Theme").select_option("dark")
        playground.get_by_label("Grid").check()
        playground.get_by_label("Caption").fill(f"The {kind}")
        playground.get_by_label("Radius").fill("8")
    page.get_by_role("heading", name="Cards").click()
    round_trip(page)
    page.reload()
    wait_until_ready(page)
    for kind in kinds:
        stands(kind, f"The {kind}", 100)
    expect(panel_field(page)).to_have_js_property("value", "")

    stamp_page(serve.page_dir, cards("two", 50), "an answer")
    wait_for_revision(page, 2)
    for kind in kinds:
        stands(kind, f"The {kind}", 50)
    kinds["sender"].get_by_role("button", name="Reset", exact=True).click()
    stands("sender", "The sender", 50)
    with sending(page, "the card"):
        kinds["sender"].get_by_role("button", name="Use these settings").click()
    made = actions(serve.page_dir)
    assert made[-1]["verb"] == "choose"
    assert made[-1]["detail"]["values"] == {"radius": 4}
    settings = {event["widget"]: event["detail"]["values"] for event in made[:-1]}
    seen = {"theme": "dark", "grid": True}
    assert settings["sender"] == {**seen, "caption": "The sender"}
    assert settings["explorer"] == {**seen, "caption": "The explorer", "radius": 8}


def test_an_explorers_settings_outlast_a_change_to_the_pages_script(browser, serve):
    """The settings of a form with no submit button stand after the page's script changes and
    after the reload that follows, whether or not a field has an id."""

    def source(unit):
        return leaf_page(
            "Fares",
            f"""<h1>Fares</h1><lf-playground id="fares" label="Fares"><form>
<label>Riders <input type="range" name="riders" id="riders" min="0" max="9" value="2"></label>
<label>Stops <input type="number" name="stops" value="3"></label>
<label>Night <input type="checkbox" name="night"></label>
<label>Line <input name="line" value="Harbour"></label></form>
<p id="total"></p></lf-playground>
<script type="module">
  const form = document.querySelector("#fares form");
  const draw = () => {{
    const total = document.getElementById("total");
    const words = `${{form.elements.riders.value * form.elements.stops.value}} {unit}`;
    if (total.textContent !== words) total.textContent = words;
  }};
  form.addEventListener("input", draw);
  draw();
</script>""",
        )

    page = open_page(browser, live_url(serve(source("tickets"))))
    riders, total = page.get_by_label("Riders"), page.locator("#total")
    expect(total).to_have_text("6 tickets")
    riders.press("ArrowRight")
    page.get_by_label("Stops").fill("5")
    page.get_by_label("Night").check()
    page.get_by_label("Line").fill("Hill")
    expect(total).to_have_text("15 tickets")

    def kept():
        wait_until_ready(page)
        expect(total).to_have_text("15 fares")
        expect(riders).to_have_value("3")
        expect(page.get_by_label("Stops")).to_have_value("5")
        expect(page.get_by_label("Night")).to_be_checked()
        expect(page.get_by_label("Line")).to_have_value("Hill")

    # The document reloads for a changed script once no words are being typed.
    page.get_by_label("Night").focus()
    stamp_page(serve.page_dir, source("fares"), "two")
    wait_for_revision(page, 2)
    kept()
    page.reload()
    kept()
    fares = {"riders": 3, "stops": 5, "night": True, "line": "Hill"}
    assert _tuned(serve.page_dir, "fares")[-1] == fares


@pytest.mark.parametrize("controls", ["top", "rail"])
def test_leaves_own_layout_keeps_the_form_and_its_send_in_view(
    browser, serve, controls
):
    """Beside or above a preview taller than the window, the form stays in view as the
    page scrolls. Its sentence and buttons stay in reach where its fields run past it,
    clear of Leaf's panel. A phone stands the preview above them, with no sideways
    scroll."""
    source = leaf_page(
        "Tall preview",
        f"""<h1>Tall preview</h1><lf-group id="tall-q" label="Which settings?">
<lf-playground id="tall" controls="{controls}" data-width="available"><form>"""
        + "".join(
            f'<label>Setting {n} <input type="range" name="s{n}" value="5" max="9"></label>'
            for n in range(24)
        )
        + "<footer><lf-playground-output>Set <output for='s0'></output> then "
        + ", ".join(f"<output for='s{n}'></output>" for n in range(1, 24))
        + ".</lf-playground-output><button>Use these settings</button>"
        + "<button type='reset'>Reset</button></footer></form><div>"
        + "<p>The preview runs past the window.</p>" * 60
        + """</div></lf-playground></lf-group>""",
    )
    page = open_page(browser, serve(source))
    form = page.locator("#tall > form")
    sentence = page.locator("#tall lf-playground-output")
    send = page.get_by_role("button", name="Use these settings")
    for width, height in ((1280, 800), (390, 844)):
        resized(page, width, height)
        page.mouse.move(width / 3, height - 60)
        page.mouse.wheel(0, 1500)
        scroll_settled(page)
        box = form.bounding_box()
        assert 0 <= box["y"] and box["y"] + box["height"] <= height
        # On a phone the sentence scrolls with the settings, and the send alone stays.
        wide = width > 390
        for part in (send, sentence) if wide else (send,):
            assert part.evaluate(IN_WINDOW)
            assert part.evaluate(UNCOVERED)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        # A setting the sentence holds past its fold is brought into view as it turns.
        page.get_by_label("Setting 23", exact=True).press("ArrowRight")
        if wide:
            assert sentence.locator("output").last.evaluate(UNCOVERED)
    # The preview stands above the settings there, which take half the window at most.
    preview = page.locator("#tall > div").bounding_box()
    assert preview["y"] < box["y"] and box["height"] <= height / 2 + 1


def test_a_rail_keeps_its_settings_even_and_its_scene_above_them(browser, serve):
    """In a column too narrow for a row of options, the options fill each row they take,
    so the group has one edge. What one means shows as the user aims at it, and a press
    chooses it. Reset stands beside the button that sends, and the scene above the
    preview and the settings."""
    source = leaf_page(
        "Rail",
        """<h1>Rail</h1><lf-playground id="rail" label="Which inbox?" controls="rail"
data-width="available"><form><fieldset id="design"><legend>Design</legend>
<label><input type="radio" name="design" value="deck" checked>Focus deck
<small>One question at a time</small></label>
<label><input type="radio" name="design" value="split">Triage split in two panes
<small>A list beside the question</small></label>
<label><input type="radio" name="design" value="brief">Living brief</label></fieldset>
<footer><button>Pick this inbox design</button><button type="reset">Reset</button>
</footer></form><form><fieldset><legend>Preview width</legend>
<label><input type="radio" name="width" value="wide" checked>Desktop</label>
<label><input type="radio" name="width" value="phone">Phone</label></fieldset></form>
<div id="preview">Preview</div></lf-playground>""",
    )
    page = open_page(clocked(browser), serve(source))
    resized(page, 1280, 800)
    group = page.locator("#design").bounding_box()
    edges = page.locator("#design > label").evaluate_all(
        """labels => Object.values(Object.groupBy(labels.map(l => l.getBoundingClientRect()),
          ({ top }) => Math.round(top))).map(row => Math.max(...row.map(b => b.right)))"""
    )
    assert len(edges) > 1
    assert edges == pytest.approx([group["x"] + group["width"]] * len(edges), abs=1)

    send, reset = (
        page.get_by_role("button", name=name, exact=True).bounding_box()
        for name in ("Pick this inbox design", "Reset")
    )
    assert send["x"] + send["width"] <= reset["x"]
    assert reset["y"] < send["y"] + send["height"] and send["y"] < (
        reset["y"] + reset["height"]
    )

    scene, settings, preview = (
        page.locator(f"#rail > {each}").bounding_box()
        for each in ("form ~ form", "form:first-of-type", "#preview")
    )
    assert scene["y"] + scene["height"] <= min(settings["y"], preview["y"])
    assert scene["x"] + scene["width"] >= settings["x"] + settings["width"] - 1
    # Each form says which it is.
    headings = page.locator("#rail > form").evaluate_all(
        "forms => forms.map(form => getComputedStyle(form, '::before').content)"
    )
    assert headings == ['"Choices"', '"Scene"']

    split = page.get_by_role(
        "radio", name="Triage split in two panes A list beside the question"
    )
    option = page.locator("#design > label").nth(1)
    tip = page.locator(PREVIEW)
    option.hover()
    dwelt(page)
    expect(tip).to_have_text("A list beside the question")
    option.click()
    expect(split).to_be_checked()
    expect(tip).to_have_count(0)
    page.keyboard.press("Tab")
    page.keyboard.press("Tab")
    expect(page.locator("#rail [type=reset]")).to_be_focused()
    expect(tip).to_contain_text("Reset")


@pytest.mark.parametrize(
    ("controls", "width", "height"), [("rail", 1280, 800), ("top", 390, 844)]
)
def test_tab_brings_each_setting_out_from_under_the_buttons(
    browser, serve, controls, width, height
):
    fields = "".join(
        f'<label>Setting {n} <input name="s{n}" value="{n}"></label>' for n in range(12)
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Column",
                f"""<h1>Column</h1><lf-playground id="column" label="Which?" controls="{controls}"
data-width="available"><form>{fields}<footer><lf-playground-output>Set
<output for="s0"></output> first.</lf-playground-output><button>Use these</button>
<button type="reset">Reset</button></footer></form><p>Preview</p></lf-playground>""",
            )
        ),
    )
    resized(page, width, height)
    page.get_by_label("Setting 0", exact=True).focus()
    for n in range(12):
        expect(page.get_by_label(f"Setting {n}", exact=True)).to_be_focused()
        assert page.locator(":focus").evaluate(UNCOVERED), n
        page.keyboard.press("Tab")
        scroll_settled(page)
    expect(page.get_by_role("button", name="Use these")).to_be_focused()


@pytest.mark.parametrize(
    "source, control",
    [
        ("p-values", "#heads"),
        ("shadow-scale", ".ws-add"),
        ("website", "nav.sitenav .brand"),
    ],
)
def test_a_published_page_s_small_controls_take_a_finger(
    browser, serve, source, control
):
    page = open_page(browser, serve(named_source(source)))
    resized(page, 390, 844)
    box = page.locator(control).bounding_box()
    assert min(box["width"], box["height"]) >= 24
