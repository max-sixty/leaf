"""Playgrounds: first paint from authored defaults, the working state and contributor
drafts, sending a choice, quoted playgrounds, and their layout in a workspace."""

import json
import re

import pytest
from in_page import aims, on_lists, reading_regions, widgets_playgrounds
from interact_support import (
    WIDGET_FIXTURES,
    append_command,
    element_declaration,
    freeze_events,
    leaf,
    wait_for,
)
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_cases_navigation import actions
from render_harness import (
    PREVIEW,
    allow_clipboard,
    clocked,
    consume_browser_errors,
    displayed,
    dwelt,
    holding,
    http_error_console,
    leaf_page,
    open_page,
    panel_field,
    panel_settled,
    post_event,
    put_preview_away,
    rendered,
    reported_browser_errors,
    resized,
    round_trip,
    scroll_settled,
    sending,
    stamp_page,
    tab_onto,
    told,
    undo,
    wait_for_revision,
    write,
)

from browser.test_render_check import aim_selectors, under_a_finger
from browser.threads import open_panel_thread
from browser.widgets import (
    PLAYGROUND_PAGE,
)
from leaf.log import event_log as events_model
from leaf.source.render_probes import SERVED_TIMEOUT_MS, wait_until_ready
from leaf_dev.browser import text_field
from leaf_dev.example_data import named_source

pytestmark = pytest.mark.shifts_unsurveyed


QUERY_EDITOR_REGISTRY = {
    "lf-query-editor": {
        **element_declaration("lf-query-editor", upgrade=True),
        "attributes": {
            "properties": {
                "multiline": {"type": "boolean"},
                "fail-on": {"type": "string"},
            },
            "required": ["id"],
        },
    }
}
# A contributor that edits the `filters` slice's region in a field of its own and
# writes the playground's instruction.
QUERY_EDITOR_WIDGET = (WIDGET_FIXTURES / "playground-query-editor.js").read_text()

CONTRIBUTOR_PAGE = leaf_page(
    "query configuration",
    """
<lf-group id="query-ask" label="Choose the alert query"><h1 id="query-ask-h">Choose the alert query</h1>
<lf-playground id="query-config">
  <aside>
  <fieldset id="stream"><legend>Event stream</legend><label id="stream-checkout"><input type="radio" name="stream" value="checkout" checked /> Checkout</label><label id="stream-billing"><input type="radio" name="stream" value="billing" /> Billing</label></fieldset>
  </aside>
  <lf-playground-preset id="preset-checkout-stream" label="Checkout stream">
    <lf-playground-setting for="stream" value="checkout"></lf-playground-setting>
  </lf-playground-preset>
  <lf-query-editor id="query-editor"></lf-query-editor>
  <lf-playground-output>Implement the selected query.</lf-playground-output>
</lf-playground></lf-group>
""",
)


def _serve_contributor(serve, source=CONTRIBUTOR_PAGE):
    return serve(
        source,
        layer_registry=QUERY_EDITOR_REGISTRY,
        layer_widgets={"lf-query-editor.js": QUERY_EDITOR_WIDGET},
    )


def _field_values(playground):
    return playground.evaluate("""root => {
      const values = {};
      const controls = [...root.querySelectorAll('input[name], select[name], textarea[name]')]
        .filter(el => {
          const form = el.closest('form');
          return !(form && root.contains(form));
        });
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
# Whether nothing stands over a node, the floating panel included, at four points
# inside its box.
UNCOVERED = """node => {
  const box = node.getBoundingClientRect();
  return [box.left + box.width / 4, box.right - box.width / 4].every(x =>
    [box.top + box.height / 4, box.bottom - box.height / 4].every(y =>
      node.contains(document.elementFromPoint(x, y))));
}"""


def test_playground_contributor_needs_no_field(browser, serve):
    """Native preview inputs own the configuration; the provider's plain-text task
    keeps its lines when shown, copied and submitted."""
    start = CONTRIBUTOR_PAGE.index("  <aside>")
    end = CONTRIBUTOR_PAGE.index('  <lf-query-editor id="query-editor">')
    source = (CONTRIBUTOR_PAGE[:start] + CONTRIBUTOR_PAGE[end:]).replace(
        '<lf-query-editor id="query-editor">',
        '<lf-query-editor id="query-editor" multiline>',
    )
    url = _serve_contributor(serve, source)
    page = open_page(browser, url)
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
        lambda tunes: tunes[-1:] == [{"filters": {"region": "us-east-1"}}],
        failure="the paused edit was never recorded",
    )
    page.reload()
    wait_until_ready(page)
    expect(field).to_have_value("us-east-1")
    playground.get_by_role("button", name="Reset", exact=True).click()
    expect(field).to_have_value("eu-west-1")

    field.fill("ap-south-1")
    instruction = (
        "Implement checkout alerts.\n\nRegion: ap-south-1"
        "\n  Keep the stable release available."
    )
    playground.get_by_role("button", name="Show instruction").click()
    output = playground.locator("lf-playground-output")
    expect(output).to_be_visible()
    assert output.inner_text() == instruction
    allow_clipboard(page.context)
    playground.get_by_role("button", name="Copy instruction").click()
    expect(
        page.get_by_role("region", name="Leaf").get_by_text(
            "Instruction copied", exact=True
        )
    ).to_be_visible()
    assert page.evaluate("navigator.clipboard.readText()") == instruction
    page.keyboard.press("Escape")
    with sending(page, "the contributor-only configuration"):
        playground.get_by_role("button", name="Use these settings").click()
    assert actions(serve.page_dir)[-1]["detail"] == {
        "values": {"filters": {"region": "ap-south-1"}},
        "changed": ["filters"],
        "instruction": instruction,
    }
    playground.get_by_role("button", name="Undo choice").click()
    expect(playground.get_by_role("button", name="Use these settings")).to_be_visible()
    expect(field).to_have_value("ap-south-1")


def test_playground_controls_take_focus_from_editors_and_keep_candidate_focus(
    browser, serve, subtests
):
    """Moving from a native preview editor to a slider leaves the next key on that
    slider, rather than silently changing the contributor the user just left."""
    source = CONTRIBUTOR_PAGE.replace(
        "  </aside>",
        """  <label id="limit">Maximum results <input type="range" name="limit" min="1" max="6" value="4" /></label>
  </aside>""",
    ).replace(
        '<lf-query-editor id="query-editor"></lf-query-editor>',
        """<lf-query-editor id="query-editor">
    <label>Native range<input id="native-range" type="range"></label>
    <label>Region choice<select id="native-select"><option>Europe</option><option>Asia</option></select></label>
    <label>Include archived<input id="native-checkbox" type="checkbox"></label>
    <label>All regions<input id="native-radio" type="radio"></label>
    <label>Notes<textarea id="native-textarea">Keep the stable release.</textarea></label>
    <div id="native-editable" contenteditable="true" aria-label="Description"><span>Release report</span></div>
    <button id="editor-button" type="button">Add filter</button>
    </lf-query-editor><div>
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
    page = open_page(browser, _serve_contributor(serve, source), context=context)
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
    source = CONTRIBUTOR_PAGE.replace(
        "  </aside>",
        """  <label id="limit">Maximum results <input type="range" name="limit" min="1" max="6" value="1" /></label>
  </aside>""",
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
    page = open_page(
        request.getfixturevalue(browser_fixture), _serve_contributor(serve, source)
    )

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
<lf-playground id="ring" explore>
  <aside><label id="width">Width <input type="range" name="width" min="1" max="4" value="2" /></label></aside>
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


def test_authored_playground_copies_and_sends_its_instruction_blocks(browser, serve):
    source = CONTRIBUTOR_PAGE.replace(
        '<lf-query-editor id="query-editor"></lf-query-editor>',
        '<div id="query-editor"><label for="region-filter">Region filter</label>'
        '<input id="region-filter" type="text" value="eu-west-1"></div>',
    ).replace(
        "Implement the selected query.",
        """<p>Implement <output for="stream"></output> alerts.</p>
        <ul><li>Region: eu-west-1</li><li>Keep the stable release available.</li></ul>
        <p>Record these settings.<br>Show me the config diff.</p>
        <pre>mode: stable
  </pre>""",
    )
    page = open_page(browser, serve(source))
    playground = page.locator("#query-config")
    playground.get_by_role("button", name="Show instruction").click()
    instruction = (
        "Implement checkout alerts.\nRegion: eu-west-1\nKeep the stable release available."
        "\nRecord these settings.\nShow me the config diff.\nmode: stable"
    )
    allow_clipboard(page.context)
    playground.get_by_role("button", name="Copy instruction").click()
    expect(
        page.get_by_role("region", name="Leaf").get_by_text(
            "Instruction copied", exact=True
        )
    ).to_be_visible()
    assert page.evaluate("navigator.clipboard.readText()") == instruction
    page.keyboard.press("Escape")
    with sending(page, "the authored configuration"):
        playground.get_by_role("button", name="Use these settings").click()
    assert actions(serve.page_dir)[-1]["detail"]["instruction"] == instruction


def test_playground_select_keeps_the_same_working_configuration(browser, serve):
    """A select uses the native picker and the playground's one restoration and
    decision path, including withdrawal of a submitted choice."""
    start = CONTRIBUTOR_PAGE.index('  <fieldset id="stream">')
    end = CONTRIBUTOR_PAGE.index("  </aside>")
    source = (
        CONTRIBUTOR_PAGE[:start]
        + '<label id="stream">Event stream <select name="stream">'
        '<option value="checkout" selected>Checkout</option>'
        '<option value="billing">Billing</option>'
        '<option value="audit; display: none">Audit</option></select></label>\n'
        + CONTRIBUTOR_PAGE[end:]
    )
    page = open_page(browser, _serve_contributor(serve, source))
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
    expect(stream).to_have_value("checkout")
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
        '<lf-group id="rollout-q" label="Which regions?"><lf-playground id="rollout">'
        '<aside><label id="regions">Regions <select name="regions" multiple>'
        '<option value="eu-west" selected>EU West</option>'
        '<option value="us-east">US East</option>'
        '<option value="ap-south">AP South</option></select></label></aside>'
        '<lf-playground-preset id="preset-east" label="East">'
        '<lf-playground-setting for="regions" value="ap-south us-east">'
        "</lf-playground-setting></lf-playground-preset><p>Preview</p>"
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
        "Use a 17px radius, compact spacing set to true, a bold tone, #8b4a5f accents, "
        "and the title Ridge note; alert."
    )
    # Chromium quotes a family name with a space in it, Firefox serializes it bare.
    expect(page.locator("#card-instruction")).to_have_css(
        "font-family",
        re.compile(r'^system-ui, -apple-system, "?Segoe UI"?, sans-serif$'),
    )
    expect(page.locator("#card-instruction")).to_have_css("font-size", "14px")
    playground.get_by_role("button", name="Show instruction").click()
    assert "\n" not in page.locator("#card-instruction").inner_text()
    page.keyboard.press("Escape")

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
            "Use a 17px radius, compact spacing set to true, a bold tone, #8b4a5f accents, "
            "and the title Ridge note; alert."
        ),
    }

    expect(playground.get_by_role("button", name="Undo choice")).to_be_visible()
    expect(playground).to_have_attribute("data-lf-playground-chosen", "")

    page.reload()
    wait_until_ready(page)
    expect(page.locator("#card-instruction")).to_contain_text("17px radius")
    assert _field_values(playground)["title"] == "Ridge note; alert"
    # The playground keeps the words typed in its fields, so none join the page's draft.
    expect(panel_field(page)).to_have_js_property("value", "")
    expect(playground.get_by_role("button", name="Undo choice")).to_be_visible()
    expect(playground).to_have_attribute("data-lf-playground-chosen", "")
    title = playground.get_by_label("Title", exact=True)
    title.fill("Another title")
    expect(playground.get_by_role("button", name="Update choice")).to_be_visible()
    expect(playground).not_to_have_attribute("data-lf-playground-chosen")
    expect(playground).to_have_attribute("data-lf-playground-edited", "")
    expect(playground.get_by_role("button", name="Revert", exact=True)).to_be_visible()
    title.fill("Ridge note; alert")
    expect(playground).to_have_attribute("data-lf-playground-chosen", "")
    expect(playground).not_to_have_attribute("data-lf-playground-edited")
    expect(playground.locator(".lf-playground-revert")).to_have_count(0)
    page.route(
        "**/api/event",
        lambda route: route.fulfill(
            status=400,
            json={"ok": False, "final": True, "error": "refused before append"},
        ),
    )
    with sending(page, "the refused withdrawal"):
        playground.get_by_role("button", name="Undo choice").click()
    expect(playground.get_by_role("button", name="Undo choice")).to_be_visible()
    consume_browser_errors(page, http_error_console(400))
    page.unroute("**/api/event")
    with sending(page, "withdraw the playground choice"):
        playground.get_by_role("button", name="Undo choice").click()
    assert events_model.read_events(serve.page_dir)[-1]["undoes"] == action["id"]
    expect(playground.get_by_role("button", name="Use these settings")).to_be_visible()
    expect(playground).not_to_have_attribute("data-lf-playground-chosen")
    expect(title).to_have_value("Ridge note; alert")


def test_a_secret_typed_in_a_playground_stays_in_its_field(browser, serve):
    """What a user types in a field for a password, a card number, its security code or a
    one-time code, among the submitted controls or in the Scene bar, reaches no file the
    page keeps, nothing the agent is handed, no exported copy, no storage of the tab's
    and no attribute the preview reads, before they send or after. The other fields go as
    they do without it, a form of a password alone still sends its answer, and a reload
    empties the secret ones."""

    def ask(name, scene, fields):
        return f"""<lf-group id="{name}-q" label="Which {name}?"><lf-playground id="{name}">
{scene}<aside>{fields}</aside><lf-playground-output>Use it.</lf-playground-output>
</lf-playground></lf-group>"""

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
        f'<form method="dialog">{secret("scene-key")}</form>',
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
            page.locator(f"#{name} .lf-playground-submit").click()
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
<lf-playground id="{widget}" {again}><aside>{fields}</aside>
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
                page.locator(f"#{ask}-ask .lf-playground-submit").click()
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
    with sending(page, "the withdrawal"):
        page.locator("#withdrawn-ask .lf-playground-submit").click()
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
<lf-playground id="kitchen" submit-label="Send" {again}><aside>{worktops}
<label>Tap <input name="tap" value="{tap}"></label></aside>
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
    page.locator(".lf-playground-submit").click()
    wait_for_revision(page, 2)
    round_trip(page)
    assert actions(serve.page_dir)[-1]["verb"] == "choose"
    expect(why).to_have_value("Because")
    expect(panel_field(page)).to_have_js_property("value", "")
    consume_browser_errors(page, {"code": "words-left-screen"})


def test_a_revision_changing_an_untouched_field_default_updates_open_tab(
    browser, serve
):
    """When a live revision changes an untouched field's authored text, an open tab shows
    and submits the new wording rather than writing the initial default back over it."""
    source = leaf_page(
        "Revised draft",
        """<h1>Approve reply</h1>
<lf-group id="reply-q" label="Approve reply">
  <lf-playground id="reply-pg" submit-label="Record approved reply">
    <label for="reply-body">Reply wording</label>
    <textarea id="reply-body" name="reply" rows="3">
Affected 43 customer workspaces.</textarea>
    <lf-playground-output>Record: <output for="reply"></output></lf-playground-output>
  </lf-playground>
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


def test_a_choice_names_the_fields_that_differ_from_the_page(browser, serve):
    """The agent can tell the proposals the user left alone from those they changed. Each
    send is compared with the page, not with the send before it. A value a page script
    writes without an `input` event is no answer of the user's."""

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
<lf-playground id="menu"><aside>{dishes}
<fieldset id="cheese"><legend>Cheese</legend>
<label id="cheese-keep"><input type="radio" name="cheese" value="keep"> Keep</label>
<label id="cheese-drop"><input type="radio" name="cheese" value="drop"> Drop</label>
</fieldset><label id="covers">Covers <input name="covers"></label></aside>
<lf-playground-preset id="as-planned" label="Soup as planned">
<lf-playground-setting for="soup" value="true"></lf-playground-setting>
</lf-playground-preset><p>Preview</p>
<lf-playground-output>Print the menu.</lf-playground-output></lf-playground></lf-group>""",
        )

    page = open_page(browser, live_url(serve(menu(""))))
    playground = page.locator("#menu")
    page.evaluate("""() => {
      document.querySelector('#covers input').value = '40';
      document.querySelector('#menu aside').insertAdjacentHTML(
        'beforeend', '<input type="hidden" name="added" value="1">');
    }""")

    def sent():
        with sending(page, "the menu"):
            playground.locator(".lf-playground-submit").click()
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


def test_a_proposal_the_user_left_alone_follows_its_author(browser, serve):
    """A user changes one of three proposals, and the author then revises another. The
    form shows the revised proposal, a reload keeps both, putting the user's own back
    records that, and sending names only what they changed."""

    def dinners(squid):
        return leaf_page(
            "Dinners",
            f"""<h1>Dinners</h1><lf-group id="week-q" label="Which dinners?">
<lf-playground id="week"><aside>
  <label>Monday <input name="monday" value="Tomato soup"></label>
  <label>Tuesday <input name="tuesday" value="{squid}"></label>
  <label>Wednesday <input name="wednesday" value="Mushroom pie"></label>
</aside><lf-playground-output>Cook these.</lf-playground-output></lf-playground></lf-group>""",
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
        week.get_by_role("button", name="Use these settings").click()
    tunes = [
        event["detail"]["values"]
        for event in events_model.read_events(serve.page_dir)
        if event.get("verb") == "tune"
    ]
    assert tunes == [{"monday": "Lentil soup"}, {}, {"monday": "Lentil soup"}]
    choice = actions(serve.page_dir)[-1]["detail"]
    assert (choice["values"], choice["changed"]) == (proposals, ["monday"])


def test_narrow_playground_keeps_complete_preset_labels_operable(browser, serve):
    label = "Recommended: 6 pages, 1 false, none missed"
    short_label = "Quiet"
    source = leaf_page(
        "Complete preset labels",
        f"""<h1>Tune alert policy</h1>
<lf-group id="policy-q" label="Which alert policy?"><lf-playground id="policy">
  <lf-playground-preset id="policy-preset" label="{label}">
    <lf-playground-setting for="threshold" value="6"></lf-playground-setting>
  </lf-playground-preset>
  <lf-playground-preset id="policy-short" label="{short_label}">
    <lf-playground-setting for="threshold" value="8"></lf-playground-setting>
  </lf-playground-preset>
  <p>Six minutes catches the incident with time to act.</p>
  <label id="threshold">Threshold <input type="range" name="threshold" min="1" max="10" value="5" /></label>
  <lf-playground-output>Use a <output for="threshold"></output> minute threshold.</lf-playground-output>
</lf-playground></lf-group>""",
    )
    page = open_page(browser, serve(source))
    resized(page, 390, 844)
    preset = page.get_by_role("button", name=label, exact=True)
    short_preset = page.get_by_role("button", name=short_label, exact=True)
    reset = page.get_by_role("button", name="Reset", exact=True)
    readings = {}
    for name, button in (("long", preset), ("short", short_preset), ("reset", reset)):
        reading = button.evaluate("""button => {
          const range = document.createRange();
          range.selectNodeContents(button);
          return {box: button.getBoundingClientRect().toJSON(),
                  lines: [...range.getClientRects()].map(line => line.toJSON())};
        }""")
        assert reading["lines"]
        for line in reading["lines"]:
            assert (
                reading["box"]["left"]
                <= line["left"]
                <= line["right"]
                <= reading["box"]["right"]
            )
            assert (
                reading["box"]["top"]
                <= line["top"]
                <= line["bottom"]
                <= reading["box"]["bottom"]
            )
        readings[name] = reading
    # A wrapped preset starts every line on the same edge as single-line siblings
    # instead of taking the browser button's centered alignment.
    assert len(readings["long"]["lines"]) >= 2
    assert len(readings["short"]["lines"]) == 1
    short_left = readings["short"]["lines"][0]["left"]
    for line in readings["long"]["lines"]:
        assert line["left"] == pytest.approx(short_left, abs=1)
    preset.click()
    expect(page.get_by_role("slider", name="Threshold")).to_have_value("6")
    reset.click()
    expect(page.get_by_role("slider", name="Threshold")).to_have_value("5")


def test_a_page_reports_a_preview_that_cannot_draw_an_edit(browser, serve):
    """A script's failed draw of an edit reaches the agent as the page's error, and the
    playground goes on holding the edit, which its instruction states."""
    source = CONTRIBUTOR_PAGE.replace(
        '<lf-query-editor id="query-editor">',
        '<lf-query-editor id="query-editor" fail-on="broken-region">',
    )
    assert source != CONTRIBUTOR_PAGE
    page = open_page(browser, _serve_contributor(serve, source))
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


SHORT_WORKSPACE_PLAYGROUND = leaf_page(
    "Short alert workspace",
    '<header><h1 id="tune-h">Tune alert policies</h1>'
    "<p>Compare the last month of incidents before setting the latency window. "
    "Keep every real incident visible while reducing unnecessary pages for the "
    "on-call engineer.</p></header>"
    '<lf-group id="tune" label="Tune alert policies">'
    '<lf-playground id="short-config" data-width="available">'
    '<lf-playground-preset id="preset-suggested-window" label="Suggested window">'
    '<lf-playground-setting for="latency" value="5"></lf-playground-setting>'
    "</lf-playground-preset>"
    '<div id="short-stage"><h2>Checkout latency</h2>'
    "<p>The last incident lasted seven minutes. Tune its alert beside this evidence.</p>"
    '<label id="latency">Latency window, min <input type="range" name="latency" min="1" max="15" value="5" /></label></div>'
    "<lf-playground-output>"
    + "Include alert evidence, validation, routing and deployment instructions. "
    * 100
    + '<span id="instruction-end">Finish with the rollback procedure.</span>'
    "</lf-playground-output></lf-playground></lf-group>",
    layout="workspace",
)


def test_inline_playground_keeps_half_a_short_workspace_for_its_stage(browser, serve):
    """With its controls on the stage, a playground in a short workspace keeps its stage
    full-width and operable. Presets stay visible and Tab brings its actions into the
    window: where the floating panel's row would stand over all of one at the window's
    foot, the panel folds to the Leaf icon, so the next Tab moves on from it rather than
    letting go of a control out of sight. A long instruction scrolls inside its
    popover."""
    page = open_page(browser, serve(SHORT_WORKSPACE_PLAYGROUND))
    resized(page, 900, 500)
    panel = page.locator(".lf-floating-panel")
    playground = page.locator("#short-config")
    preview = playground.locator("#short-stage")
    expect(
        playground.get_by_role("button", name="Suggested window")
    ).to_be_in_viewport()
    pg_inner = preview.evaluate(
        "el => el.parentElement.clientWidth - parseFloat(getComputedStyle(el).marginLeft) - parseFloat(getComputedStyle(el).marginRight)"
    )
    assert preview.bounding_box()["width"] == pytest.approx(pg_inner, abs=1)
    submit = playground.get_by_role("button", name="Use these settings")
    slider = playground.get_by_role("slider", name="Latency window")
    # Workspaces arrive folded; expand the panel first so Tab exercises auto-folding
    # off the controls at the window's foot.
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    page.locator("body").focus()
    page.keyboard.press(".")
    expect(panel).to_have_attribute("data-lf-rest", "row")
    slider.press("ArrowRight")
    expect(panel).to_have_attribute("data-lf-rest", "row")
    reset = playground.get_by_role("button", name="Reset", exact=True)
    reveal = playground.get_by_role("button", name="Show instruction")
    for key, target in [("Tab", reset), ("Tab", reveal), ("Shift+Tab", reset)]:
        page.keyboard.press(key)
        expect(target).to_be_focused()
        expect(panel).to_have_attribute("data-lf-rest", "mark")
        # The row narrows toward the Leaf icon as it folds, covering part of the control
        # until the motion ends.
        panel_settled(page, open=False)
        scroll_settled(page, "#tune")
        assert target.evaluate(UNCOVERED), (
            f"{key} left {target.get_attribute('aria-label')} covered"
        )
    page.keyboard.press("Enter")
    expect(slider).to_have_value("5")
    page.keyboard.press("Tab")
    page.keyboard.press("Enter")
    body = playground.locator(".lf-playground-instruction-body")
    assert body.evaluate("node => node.scrollHeight > node.clientHeight + 1")
    end = page.locator("#instruction-end")
    end.scroll_into_view_if_needed()
    expect(end).to_be_in_viewport()
    page.keyboard.press("Escape")
    slider.press("ArrowRight")
    expect(slider).to_have_value("6")
    view = preview.bounding_box()
    field = slider.bounding_box()
    assert view["y"] <= field["y"] < view["y"] + view["height"]
    action = submit.bounding_box()
    main = page.locator("main").bounding_box()
    assert action["y"] + action["height"] <= main["y"] + main["height"]
    with sending(page, "the short-workspace configuration"):
        submit.click()
    assert events_model.read_events(serve.page_dir)[-1]["detail"]["values"] == {
        "latency": 6
    }


def test_a_playground_in_a_short_page_tab_keeps_its_actions_in_reach(browser, serve):
    """A page tab that is one block, a playground's question group, passes the window's
    height to the playground, and where the window is shorter than the playground's
    stage and bar the tab keeps the playground's height, so the view holder scrolls to the
    bar, and Tab brings each action into the window. Were the tab to shrink to the
    window, the group would run past it and the set would never bring Reset in."""
    source = leaf_page(
        "Alert tabs",
        '<header><h1 id="tabs-h">Tune alert policies</h1></header>'
        '<lf-tabs id="views" flow="page"><lf-tab id="t-tune" label="Tune">'
        '<lf-group id="tune" label="Which latency window?">'
        '<h2 id="tune-q">Which latency window?</h2>'
        '<lf-playground id="tab-config" data-width="available">'
        '<lf-playground-preset id="tab-preset" label="Suggested window">'
        '<lf-playground-setting for="latency" value="5"></lf-playground-setting>'
        "</lf-playground-preset>"
        "<p>The last incident lasted seven minutes.</p>"
        '<label id="latency">Latency window, min <input type="range" name="latency"'
        ' min="1" max="15" value="5" /></label>'
        '<lf-playground-output>Use a <output for="latency"></output> minute window.'
        "</lf-playground-output></lf-playground></lf-group></lf-tab>"
        '<lf-tab id="t-notes" label="Notes"><p>Notes.</p></lf-tab></lf-tabs>',
        layout="workspace",
    )
    page = open_page(browser, serve(source))
    resized(page, 900, 500)
    playground = page.locator("#tab-config")
    slider = playground.get_by_role("slider", name="Latency window")
    slider.press("ArrowRight")
    for target in [
        playground.get_by_role("button", name="Reset", exact=True),
        playground.get_by_role("button", name="Show instruction"),
        playground.get_by_role("button", name="Use these settings"),
    ]:
        page.keyboard.press("Tab")
        expect(target).to_be_focused()
        assert target.evaluate(IN_WINDOW), (
            f"{target.get_attribute('aria-label')} is out of the window"
        )


@pytest.mark.parametrize("over", ["stage", "presets"])
def test_the_wheel_takes_a_short_workspace_to_its_playgrounds_send(
    browser, serve, over
):
    """In a short workspace that scrolls to the playground's Send, a wheel over the
    stage, once the stage is at its end, or over the presets scrolls the workspace and
    brings Send into view."""
    page = open_page(browser, serve(SHORT_WORKSPACE_PLAYGROUND))
    resized(page, 900, 380)
    playground = page.locator("#short-config")
    submit = playground.get_by_role("button", name="Use these settings")
    expect(submit).not_to_be_in_viewport(ratio=1)
    region = playground.locator(
        "#short-stage" if over == "stage" else "#preset-suggested-window"
    )
    region.evaluate("body => { body.scrollTop = body.scrollHeight; }")
    box = region.bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.wheel(0, 400)
    expect(submit).to_be_in_viewport(ratio=1)


def test_a_playground_followed_by_a_note_keeps_its_actions_off_the_note(browser, serve):
    # From the bad-pages eval (#3335): two of three authors
    # put an open note after the playground, and the pane of its actions drew over it
    # at 900px.
    source = leaf_page(
        "Alert workspace with a note",
        '<lf-group id="noted-ask" label="Tune alert policies"><h1 id="noted-ask-h">Tune alert policies</h1>'
        '<lf-playground id="noted-config" data-width="available">'
        + "<p>Checkout latency fired seven times last month.</p>"
        * 12
        + '<label id="latency">Latency window, min <input type="range" name="latency" min="1" max="15" value="5" /></label>'
        "<lf-playground-output>"
        "Apply the chosen latency window.</lf-playground-output></lf-playground>"
        '<details id="tally-note" open><summary>How the tally counts</summary>'
        + "<p>Each firing counts once per alert.</p>" * 6
        + "</details></lf-group>",
        layout="workspace",
    )
    page = open_page(browser, serve(source))
    resized(page, 900, 700)
    actions = page.locator("#noted-config .lf-playground-actions")
    note = page.locator("#tally-note")
    assert (
        actions.bounding_box()["y"] + actions.bounding_box()["height"]
        <= note.bounding_box()["y"] + 0.5
    )
    note.scroll_into_view_if_needed()
    expect(note.get_by_text("How the tally counts")).to_be_in_viewport()


def test_a_small_playground_keeps_its_controls_next_to_its_content(browser, serve):
    """In document flow, a small preview ends at its content, so the controls and
    instruction below it aren't separated from the evidence by an empty well."""
    source = leaf_page(
        "Small configuration",
        '<lf-group id="small-playground-q" label="Which configuration?"><lf-playground id="small-playground">'
        '<aside><fieldset id="priority"><legend>Priority</legend>'
        '<label id="priority-normal"><input type="radio" name="priority" value="normal" checked> Normal</label>'
        '<label id="priority-urgent"><input type="radio" name="priority" value="urgent"> Urgent</label>'
        "</fieldset></aside>"
        "<table><tbody><tr><th>Daily export</th><td>Ready</td></tr>"
        "<tr><th>Weekly digest</th><td>Ready</td></tr></tbody></table>"
        "<lf-playground-output>Run the two jobs.</lf-playground-output>"
        "</lf-playground></lf-group>",
    )
    page = open_page(browser, serve(source))
    for width in (640, 390):
        resized(page, width, 844)
        table = page.locator("#small-playground > table").bounding_box()
        controls = page.locator(
            "#small-playground > .lf-playground-controls"
        ).bounding_box()
        assert 0 <= table["y"] - (controls["y"] + controls["height"]) <= 28, (
            controls,
            table,
        )
        expect(page.get_by_role("radio", name="Urgent")).to_be_in_viewport()
        expect(page.locator(".lf-playground-actions")).to_be_in_viewport()


def test_an_artifact_that_changes_height_leaves_the_stage_where_it_stands(
    browser, serve
):
    """The stage starts its artifacts at its top, so an artifact a control shrinks or
    grows moves nothing above or beside it, even where the rail holds the stage taller
    than what stands on it."""
    source = leaf_page(
        "Stage",
        '<lf-group id="stage-ask" label="Choose a density"><h1 id="stage-ask-h">Choose a density</h1>'
        '<lf-playground id="stage-playground">'
        '<aside><label id="rows">Rows <input type="range" name="rows" min="1" max="8" value="4" /></label>'
        '<fieldset id="mode"><legend>Mode</legend>'
        '<label id="mode-a"><input type="radio" name="mode" value="a" checked> A</label>'
        '<label id="mode-b"><input type="radio" name="mode" value="b"> B</label>'
        "</fieldset></aside>"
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


def test_notification_playground_sets_regions_side_by_side_while_its_workspace_is_full_height(
    browser, serve
):
    """A playground is a workspace with its relationship declared: the preview is the
    stage, with the controls and the instruction they write in a rail beside it. While
    the root workspace fills the window the preview and controls scroll on their own,
    the controls under their fixed presets, while the actions scroll with their holder; where it
    doesn't, the page scrolls all three, and a narrow one stacks the regions. A window
    shorter than 480px keeps the rail beside the stage but doesn't hold it in view,
    since the rail would show a few lines and its actions only by scrolling inside it.
    Either way each is a named reading region."""
    source = named_source("notification-playground")
    page = open_page(browser, serve(source))
    playground = page.locator("#notification-playground")
    controls = playground.locator(".lf-playground-controls > aside")
    preview = playground.locator(".notification-stage")
    presets = playground.get_by_role("group", name="Presets")
    actions = playground.locator(".lf-playground-actions")
    boxes = """() => {
      const playground = document.querySelector('#notification-playground');
      const controls = playground.querySelector('.lf-playground-controls > aside');
      const railBox = playground.querySelector('.lf-playground-controls').getBoundingClientRect();
      const controlsBox = controls.getBoundingClientRect();
      const previewBox = playground.querySelector('.notification-stage').getBoundingClientRect();
      const instructionBox = playground.querySelector('.lf-playground-actions')
        .getBoundingClientRect();
      return {
        sideBySide: Math.abs(previewBox.top - railBox.top) < 1
          && railBox.left >= previewBox.right
          && Math.abs(instructionBox.left - controlsBox.left) < 1
          && instructionBox.top >= controlsBox.bottom,
        stacked: railBox.bottom <= previewBox.top + 1 || previewBox.bottom <= railBox.top + 1,
        presetsHeadControls: controls.previousElementSibling
          === playground.querySelector('.lf-playground-presets'),
        controlsSize: [controls.clientHeight, controls.scrollHeight],
        pageScrolls: document.scrollingElement.scrollHeight > innerHeight,
        questionDisplay: getComputedStyle(document.querySelector('#notification-ask')).display,
      };
    }"""

    def reading():
        regions = [
            reading_regions.reading_of(body) for body in (controls, preview, actions)
        ]
        words = widgets_playgrounds.holds_words(playground, "Concurrent release events")
        return {
            **page.evaluate(boxes),
            "controlsId": regions[0]["region"],
            "previewId": regions[1]["region"],
            "instructionId": regions[2]["region"],
            "scroll_behaviors": [region["behavior"] for region in regions],
            "scrollers": [region["scroller"] for region in regions],
            "authoredWords": words["authored"],
            "spokenWords": words["spoken"],
        }

    # At 530px tall the controls run past the rail's foot and scroll inside their pane.
    resized(page, 1100, 530)
    expect(actions).to_be_visible()
    bounded = reading()
    assert bounded == {
        **bounded,
        "controlsId": "lf-region:notification-playground:controls",
        "previewId": "lf-region:notification-playground:preview",
        "instructionId": "lf-region:notification-playground:instruction",
        "scroll_behaviors": ["bounded", "bounded", "flow"],
        "scrollers": ["own", "own", "ancestor"],
        "sideBySide": True,
        "pageScrolls": False,
        "questionDisplay": "flex",
        "authoredWords": True,
        "spokenWords": True,
    }
    assert bounded["controlsSize"][1] > bounded["controlsSize"][0], bounded
    first_control = controls.locator(":scope > *").first
    control_box = first_control.bounding_box()
    controls_box = controls.bounding_box()
    assert control_box["y"] >= controls_box["y"] and (
        control_box["y"] + control_box["height"]
        <= controls_box["y"] + controls_box["height"]
    ), f"the rail left no complete control row: {bounded['controlsSize']}"
    assert controls.evaluate("body => body.scrollWidth === body.clientWidth"), (
        "native control margins must fit inside the allocated pane width"
    )
    # Rail range sliders wrapped beside an `<output>` span the narrow rail column rather
    # than shrinking to intrinsic width.
    slider_box = playground.get_by_role(
        "slider", name="Concurrent release events"
    ).bounding_box()
    assert slider_box["width"] >= controls_box["width"] - 56, (
        slider_box,
        controls_box,
    )
    # Radio capsule groups span the same narrow rail column as full-width fields, with
    # their labels dividing the row instead of shrinking to text width.
    tone_box = playground.locator("#tone").bounding_box()
    title_box = playground.locator("#title").bounding_box()
    assert tone_box["width"] == pytest.approx(title_box["width"], abs=1), (
        tone_box,
        title_box,
    )
    calm_box = playground.locator("#tone-calm").bounding_box()
    urgent_box = playground.locator("#tone-urgent").bounding_box()
    assert calm_box["width"] + urgent_box["width"] == pytest.approx(
        tone_box["width"], abs=1
    ), (calm_box, urgent_box, tone_box)
    presets_top = presets.first.bounding_box()["y"]
    controls.evaluate("body => body.scrollTop = body.scrollHeight")
    assert controls.evaluate("body => body.scrollTop") > 0
    expect(presets.first).to_be_visible()
    assert presets.first.bounding_box()["y"] == pytest.approx(presets_top, abs=1)
    expect(playground.get_by_role("button", name="Routine release")).to_be_visible()
    expect(playground.get_by_role("button", name="Needs attention")).to_be_visible()
    pressure = playground.get_by_role("slider", name="Concurrent release events")
    expect(pressure).to_have_value("2")
    expect(page.locator(".notification-demo-card-banner")).to_have_count(2)
    expect(page.locator(".notification-demo-card-status-strip")).to_have_count(2)
    expect(page.locator(".notification-demo-strip-owner")).to_have_count(2)
    regular_strip_padding = page.locator(
        ".notification-demo-card-status-strip"
    ).first.evaluate("card => getComputedStyle(card).paddingTop")
    pressure.press("ArrowRight")
    pressure.press("ArrowRight")
    expect(page.locator(".notification-demo-card-banner")).to_have_count(4)
    expect(page.locator(".notification-demo-card-status-strip")).to_have_count(4)
    expect(page.locator(".notification-demo-candidate").first).to_contain_text(
        "4 cards · full detail"
    )
    expect(page.locator(".notification-demo-candidate").last).to_contain_text(
        "4 rows · compact summary"
    )
    playground.get_by_role("button", name="Needs attention").click()
    expect(pressure).to_have_value("4")
    expect(playground).to_have_attribute("data-lf-playground-field-compact", "true")
    compact_strip_padding = page.locator(
        ".notification-demo-card-status-strip"
    ).first.evaluate("card => getComputedStyle(card).paddingTop")
    assert float(compact_strip_padding.removesuffix("px")) < float(
        regular_strip_padding.removesuffix("px")
    )
    playground.get_by_role("button", name="Routine release").click()
    expect(pressure).to_have_value("2")
    assert preview.evaluate("body => body.scrollTop") == 0
    action_box = actions.bounding_box()
    playground_box = playground.bounding_box()
    assert (
        action_box["y"] + action_box["height"]
        <= playground_box["y"] + playground_box["height"] + 1
    )

    for width, height in [(1100, 300), (700, 500), (500, 900)]:
        resized(page, width, height)
        flow = reading()
        # Too short to hold the regions is not too narrow to set them side by side.
        assert flow["stacked"] is (width < 1100), (width, height, flow)
        assert flow == {
            **flow,
            "scroll_behaviors": ["flow", "flow", "flow"]
            if width == 1100
            else ["bounded", "flow", "flow"],
            "scrollers": ["page", "page", "page"]
            if width == 1100
            else ["own", "page", "page"],
            "pageScrolls": True,
            "questionDisplay": "block",
        }, (width, height)


def test_a_playground_opens_its_instruction_over_the_page(browser, serve):
    """The instruction pane is a bar of Reset, the instruction's reveal and the
    submission. The reveal opens the instruction in a popover over the page, so reading
    it moves nothing the user set or pressed; a second press, its Close button, or
    Escape closes it and leaves the user on the reveal. Tab goes on from the reveal to
    the copy and then Close."""
    source = leaf_page(
        "Instruction popover",
        '<button id="outside">Before playground</button>'
        '<lf-group id="fold-ask" label="Choose a density"><h1 id="fold-ask-h">Choose a density</h1>'
        '<lf-playground id="fold-playground" data-width="available">'
        '<aside><label id="rows">Rows <input type="range" name="rows" min="1" max="8" value="4" /></label></aside>'
        "<p>Rows of the report.</p>"
        '<button id="preview-action">Preview action</button>'
        '<lf-playground-output>Use <output for="rows">'
        "</output> rows in the weekly report and show me its "
        "rendered page.</lf-playground-output>"
        "</lf-playground></lf-group>",
        layout="workspace",
    )
    page = open_page(browser, serve(source))
    resized(page, 1280, 800)
    playground = page.locator("#fold-playground")
    instruction = playground.locator("lf-playground-output")
    reveal = playground.get_by_role("button", name="Show instruction")
    expect(playground.get_by_role("button", name="Reset")).to_be_visible()
    expect(instruction).to_be_hidden()
    bar = playground.locator(".lf-playground-actions").bounding_box()
    pressed = reveal.bounding_box()

    page.locator("#outside").click()
    reveal.click()
    expect(reveal).to_have_attribute("aria-expanded", "true")
    expect(instruction).to_contain_text("Use 4 rows")
    expect(instruction).to_be_visible()
    assert reveal.bounding_box() == pytest.approx(pressed, abs=0.5)
    assert playground.locator(".lf-playground-actions").bounding_box() == bar
    reveal.click()
    expect(instruction).to_be_hidden()
    expect(reveal).to_have_attribute("aria-expanded", "false")

    reveal.click()
    close = playground.get_by_role("button", name="Close instruction")
    close.click()
    expect(instruction).to_be_hidden()
    expect(reveal).to_have_attribute("aria-expanded", "false")
    expect(reveal).to_be_focused()

    reveal.press("Enter")
    expect(instruction).to_be_visible()
    page.keyboard.press("Tab")
    expect(playground.get_by_role("button", name="Copy instruction")).to_be_focused()
    # The Tab showed Copy's preview, which the first Escape puts away.
    put_preview_away(page)
    page.keyboard.press("Escape")
    expect(instruction).to_be_hidden()
    expect(reveal).to_be_focused()

    reveal.press("Enter")
    page.keyboard.press("Tab")
    page.keyboard.press("Tab")
    expect(close).to_be_focused()
    page.keyboard.press("Enter")
    expect(instruction).to_be_hidden()
    expect(reveal).to_be_focused()

    preview = playground.get_by_role("button", name="Preview action")
    preview.click()
    playground.get_by_role("button", name="Reset", exact=True).click()
    expect(preview).to_be_focused()
    reveal.click()
    expect(instruction).to_be_visible()
    expect(reveal).to_be_focused()
    reveal.click()
    expect(instruction).to_be_hidden()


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


def test_a_press_in_flight_does_what_the_playground_button_says(browser, serve):
    """The press draws its result at once and leaves the button as it was, neither
    busy nor disabled, so the next press acts on what the button now says. The button
    says it by name, since it also wears its digit while the user is in the playground."""
    page = open_page(browser, serve(PLAYGROUND_PAGE))
    playground = page.locator("#card-playground")
    choose = playground.locator(".lf-playground-submit")
    held = []
    page.route("**/api/event", lambda route: held.append(route))

    with page.expect_request("**/api/event"):
        choose.press("Enter")
    holding(page, held, 1, "the playground choice")
    expect(choose).to_have_accessible_name("Undo choice")
    expect(choose).to_be_enabled()
    expect(choose).not_to_have_attribute("aria-busy", "true")
    expect(choose).to_be_focused()
    choose.press("Space")
    expect(choose).to_have_accessible_name("Use these settings")
    expect(choose).to_be_enabled()

    page.unroute("**/api/event")
    for route in held:
        route.continue_()
    round_trip(page)
    expect(choose).to_have_accessible_name("Use these settings")
    expect(choose).to_be_focused()
    chosen = actions(serve.page_dir)
    assert len(chosen) == 1
    assert [
        e["undoes"]
        for e in events_model.read_events(serve.page_dir)
        if e["kind"] == "undo"
    ] == [chosen[0]["id"]]


def test_playgrounds_keep_their_own_radios_from_the_first_paint(browser, serve):
    """Until a playground's drawing puts its radios in a form of its own, they share a
    group with every same-named radio no form holds, so a second playground's checked
    default unchecks the first's as the page parses. Each still shows and sends its own
    default. A radio a page's form claims by its `form` attribute is that form's, so it
    joins no playground's configuration and keeps apart from both."""

    def playground(ident, checked):
        radios = "".join(
            f'<label id="{ident}-{value}"><input type="radio" name="mode"'
            f' value="{value}"{" checked" if value == checked else ""}> {value}</label>'
            for value in "ab"
        )
        return (
            f'<lf-group id="{ident}-q" label="Which mode?"><lf-playground id="{ident}"><aside><fieldset><legend>Mode</legend>'
            f"{radios}</fieldset>"
            f'<label id="{ident}-kept"><input type="radio" name="kept" value="x"'
            ' form="outer"> Kept apart</label></aside><p>Preview</p>'
            f'<lf-playground-output id="{ident}-task">Use'
            ' <output for="mode"></output>.</lf-playground-output></lf-playground></lf-group>'
        )

    source = leaf_page(
        "Two playgrounds",
        '<form id="outer">'
        + playground("first", "a")
        + playground("second", "b")
        + "</form>",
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
    lowercase."""
    source = leaf_page(
        "Number and colour",
        '<lf-group id="tuned-q" label="Which number and colour?"><lf-playground id="tuned"><aside>'
        '<label id="count">Count <input type="number" name="count" value="5"></label>'
        '<label id="accent">Accent <input type="color" name="accent"'
        ' value="#4f766f"></label></aside>'
        '<lf-playground-preset id="preset-plum" label="Plum">'
        '<lf-playground-setting for="accent" value="#8B4A5F"></lf-playground-setting>'
        "</lf-playground-preset><p>Preview</p>"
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


def test_a_number_box_records_what_it_shows(browser, serve):
    """The digits on the way to a number stay in its box while they are below its
    minimum, and a box the user empties stays empty, whether or not the author gave it a
    number. The record holds each only while it differs from the author's."""
    source = leaf_page(
        "Grant",
        '<lf-group id="ask-q" label="How much?"><lf-playground id="ask">'
        '<label id="pounds">Pounds <input type="number" name="pounds" min="500"'
        ' max="5000"></label>'
        '<label id="beds">Beds <input type="number" name="beds" value="4"></label>'
        "<lf-playground-output>Ask for it.</lf-playground-output>"
        "</lf-playground></lf-group>",
    )
    page = open_page(browser, serve(source))

    def recorded():
        return events_model.read_events(serve.page_dir)[-1]["detail"]["values"]

    pounds, beds = page.get_by_label("Pounds"), page.get_by_label("Beds")
    pounds.focus()
    for typed in ("3", "35", "359", "3590"):
        page.keyboard.press(typed[-1])
        rendered(page)
        expect(pounds).to_have_value(typed)
    with sending(page, "the number"):
        page.keyboard.press("Tab")
    assert recorded() == {"pounds": 3590}
    for box in (pounds, beds):
        box.focus()
        page.keyboard.press("ControlOrMeta+a")
        with sending(page, "the emptied box"):
            page.keyboard.press("Delete")
            page.keyboard.press("Tab")
    assert recorded() == {"beds": None}
    page.reload()
    wait_until_ready(page)
    expect(pounds).to_have_value("")
    expect(beds).to_have_value("")


# The labels whose control or radio capsule wears the preset-aim preview (dashed capsule
# outline on radios, offer shadow on checkboxes, or accent ring on inputs/selects).
WASHED = """playground => [...playground.querySelectorAll('aside label')]
  .filter(label => [getComputedStyle(label), getComputedStyle(label, '::before')]
    .some(style => style.boxShadow !== 'none' || style.borderTopStyle === 'dashed'))
  .map(label => label.textContent.trim())"""


@pytest.mark.parametrize("controls", ["top-bar", "rail"])
def test_a_preset_under_the_pointer_or_the_keys_washes_what_it_would_change(
    browser, serve, controls
):
    """While the pointer rests on a preset, or Tab reaches it, each control it would
    change wears the face the pointer gives an option, and what it would keep or drop
    stays as it is. The marks go when the pointer or focus leaves, and a press still
    applies the preset at once. Words the user selected beside a control stay selected
    while a preset is aimed and after."""
    rail = ' controls="rail"' if controls == "rail" else ""
    source = leaf_page(
        "Preset marks",
        f'<lf-group id="tone-q" label="Which tone?"><lf-playground id="tone"{rail}>'
        "<aside><fieldset><legend>Size</legend>"
        '<label><input type="radio" name="size" value="small" checked> Small</label>'
        '<label><input type="radio" name="size" value="large"> Large</label>'
        "</fieldset><fieldset><legend>Weight</legend>"
        '<label><input type="radio" name="weight" value="light" checked> Light</label>'
        '<label><input type="radio" name="weight" value="bold"> Bold</label>'
        '</fieldset><label><input type="checkbox" name="caps"> Capitals</label></aside>'
        '<lf-playground-preset id="preset-loud" label="Loud">'
        '<lf-playground-setting for="size" value="large"></lf-playground-setting>'
        '<lf-playground-setting for="weight" value="light"></lf-playground-setting>'
        '<lf-playground-setting for="caps" value="true"></lf-playground-setting>'
        "</lf-playground-preset><p>Preview</p>"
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
          const words = [...playground.querySelectorAll('aside label')]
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
    replay, and the page budget in its aside. The budget stands in the rail; each
    alert's fields stand where they are written, and a press there changes the
    playground's one configuration and the instruction it sends."""
    source = named_source("alert-thresholds")
    page = open_page(browser, serve(source))
    playground = page.locator("#alert-playground")
    rail = playground.locator(".lf-playground-controls > aside")
    expect(rail.locator("input")).to_have_count(2)
    expect(rail.get_by_role("slider", name="On-call page budget")).to_be_visible()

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


TILE_TOOL_REGISTRY = {
    "lf-tile-tool": element_declaration("lf-tile-tool", upgrade=True),
}
# A contributor that draws the playground's actions itself.
TILE_TOOL_WIDGET = (WIDGET_FIXTURES / "playground-tile-tool.js").read_text()

PAGE_ACTIONS_PAGE = leaf_page(
    "page-drawn playground",
    """
<style>lf-tile-tool button { font-size: 19px; }</style>
<lf-group id="tile-ask" label="Choose the tile size"><h1 id="tile-ask-h">Choose the tile size</h1>
<lf-playground id="tile-config">
  <lf-tile-tool id="tile-tool"></lf-tile-tool>
  <lf-playground-output>Keep the tile size.</lf-playground-output>
</lf-playground></lf-group>
""",
)


def test_a_page_drawn_preset_sets_its_whole_slice_as_one_gesture(browser, serve):
    """The shadow scale's presets are the page's own buttons over its contributor
    slice. A press, by pointer or key, sets all three elevations at once and shows
    pressed; the playground records it as one gesture, so Undo restores the scale the
    preset replaced."""
    page = open_page(browser, serve(named_source("shadow-scale")))
    playground = page.locator("#shadow-playground")
    presets = playground.get_by_role("group", name="Start from")
    soft, deep, flat = (
        presets.get_by_role("button", name=name, exact=True)
        for name in ("Soft", "Deep", "Flat")
    )
    layers = playground.locator(".ws-row span")
    instruction = page.locator("#shadow-instruction")
    expect(soft).to_have_attribute("aria-pressed", "true")
    expect(layers).to_have_text("3 of 4")
    soft_instruction = instruction.text_content()

    def tunes():
        return [
            event["detail"]["values"]["scale"]
            for event in events_model.read_events(serve.page_dir)
            if event.get("verb") == "tune"
        ]

    deep.click()
    expect(deep).to_have_attribute("aria-pressed", "true")
    expect(soft).to_have_attribute("aria-pressed", "false")
    expect(layers).to_have_text("2 of 4")
    deep_instruction = instruction.text_content()
    assert deep_instruction != soft_instruction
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
    expect(instruction).to_have_text(deep_instruction)
    undo(page)
    expect(soft).to_have_attribute("aria-pressed", "true")
    expect(layers).to_have_text("3 of 4")
    expect(instruction).to_have_text(soft_instruction)

    # The key press that adds the last layer the scale allows leaves focus on Add
    # layer, which now says it has nothing to do, rather than dropping it to the body.
    add = playground.get_by_role("button", name="Add layer")
    add.focus()
    page.keyboard.press("Enter")
    expect(layers).to_have_text("4 of 4")
    expect(add).to_be_focused()
    expect(add).to_have_attribute("aria-disabled", "true")


def test_a_playground_rail_stays_in_view_beside_a_tall_stage(browser, serve):
    """The alert playground's stage, an alert per section with its controls beside it,
    runs past the window. While the user works down it, the sticky Choices bar (budget
    and submit button) stays in the window alongside the sticky totals below it. In a
    window shorter than 480px the bar flows with the page, and at phone width the
    shared controls stay above the stage while the actions follow it."""
    page = open_page(browser, serve(named_source("alert-thresholds")))
    resized(page, 1024, 768)
    playground = page.locator("#alert-playground")
    stage = playground.locator("#alert-board")
    budget = playground.get_by_role("slider", name="On-call page budget")
    submit = playground.get_by_role("button", name="Apply these settings")
    # The window the page shows ends where Leaf's floating row begins.
    floor = page.locator(".lf-fp-row").bounding_box()["y"]

    def within_window(locator):
        box = locator.bounding_box()
        return 0 <= box["y"] and box["y"] + box["height"] <= floor

    assert stage.bounding_box()["height"] > 2 * 768
    last = playground.locator("#alert-board fieldset").last
    last.scroll_into_view_if_needed()
    last.get_by_role("radio").last.click()
    assert stage.bounding_box()["y"] < -768
    assert within_window(budget) and within_window(submit)
    totals = playground.locator(".alert-totals").bounding_box()
    aside_box = playground.locator(".lf-playground-controls").bounding_box()
    assert totals["y"] >= aside_box["y"] + aside_box["height"] - 1
    budget.press("ArrowRight")
    assert within_window(submit)

    # In a window shorter than 480px, the top bar flows instead of sticking so the stage
    # keeps the viewport height and scrolling reaches the submit button cleanly.
    resized(page, 844, 390)
    submit.scroll_into_view_if_needed()
    floor = page.locator(".lf-fp-row").bounding_box()["y"]
    assert within_window(submit)

    resized(page, 390, 844)
    page.evaluate("document.scrollingElement.scrollTop = 0")
    controls = playground.locator(".lf-playground-controls").bounding_box()
    shown = stage.bounding_box()
    assert controls["y"] + controls["height"] <= shown["y"]
    last.scroll_into_view_if_needed()
    floor = page.locator(".lf-fp-row").bounding_box()["y"]
    assert within_window(budget)
    last_box = last.bounding_box()
    controls_box = playground.locator(".lf-playground-controls").bounding_box()
    assert last_box["y"] >= controls_box["y"] + controls_box["height"]
    budget.press("ArrowRight")
    expect(budget).to_have_value("12")


def test_controls_deck_renders_above_by_default_and_beside_in_rail_mode(browser, serve):
    """By default, `.lf-playground-controls` sits above a wide 4×280 px comparison so
    every column shows and keyboard/scroll landings clear the sticky deck. With
    `controls="rail"`, the same `.lf-playground-controls` container sits beside fluid
    stages at `>= 44rem` and stacks above below `44rem`."""

    def comparison(columns, controls_attr="", extra_aside=""):
        cells = "".join(
            '<label style="block-size: 360px">'
            f'<input type="radio" name="design" value="d{n}"> Design {n}</label>'
            for n in range(1, 17)
        )
        return (
            '<lf-group id="sizes-q" label="Which design?">'
            f'<lf-playground id="sizes"{controls_attr} data-width="available"><aside>'
            '<fieldset id="walk"><legend>Walk</legend>'
            '<label><input type="radio" name="walk" value="tasks" checked> Tasks</label>'
            '<label><input type="radio" name="walk" value="threads"> Threads</label>'
            "</fieldset>"
            '<label id="compact-opt"><input type="checkbox" name="compact"> Compact</label>'
            f"{extra_aside}</aside>"
            f'<div id="sizes-stage" style="display: grid; grid-template-columns: {columns}; gap: 16px">'
            f"{cells}</div>"
            "<lf-playground-output>Build the design.</lf-playground-output>"
            "</lf-playground></lf-group>"
        )

    def placement(page):
        deck = page.locator(".lf-playground-controls").bounding_box()
        preview = page.locator("#sizes-stage").bounding_box()
        if deck["y"] + deck["height"] <= preview["y"] + 1:
            return "above"
        assert deck["x"] >= preview["x"] + preview["width"] - 1
        return "beside"

    page = open_page(browser, serve(leaf_page("Sizes", comparison("repeat(4, 280px)"))))
    resized(page, 1280, 900)
    assert placement(page) == "above"
    preview = page.locator("#sizes-stage").bounding_box()
    fourth = page.get_by_text("Design 4").bounding_box()
    assert fourth["x"] + fourth["width"] <= preview["x"] + preview["width"] + 1
    tasks = page.get_by_role("radio", name="Tasks").bounding_box()
    threads = page.get_by_role("radio", name="Threads").bounding_box()
    assert tasks["y"] == pytest.approx(threads["y"], abs=1)
    wide_walk = page.locator("#walk").bounding_box()
    wide_aside = page.locator("#sizes > .lf-playground-controls > aside").bounding_box()
    assert wide_walk["width"] < wide_aside["width"] - 200, (wide_walk, wide_aside)

    # In a short window, what the preview brings into view lands below the sticking deck:
    # a design the keys reach, and one a link scrolls to the top.
    resized(page, 1280, 600)
    page.get_by_role("radio", name="Design 9").click()
    page.keyboard.press("ArrowUp")
    reached = page.get_by_role("radio", name="Design 8")
    expect(reached).to_be_focused()
    deck = page.locator(".lf-playground-controls").bounding_box()
    assert reached.bounding_box()["y"] >= deck["y"] + deck["height"] - 1
    reached.evaluate("design => design.scrollIntoView({ block: 'start' })")
    deck = page.locator(".lf-playground-controls").bounding_box()
    assert reached.bounding_box()["y"] >= deck["y"] + deck["height"] - 1

    # On a large phone the deck is wider than a right rail's, and still switches to a
    # vertical column (stacking controls that fit side-by-side in a row) without letting its
    # `Choices` heading push the controls out of view.
    resized(page, 430, 932)
    aside_box = page.locator("#sizes > .lf-playground-controls > aside").bounding_box()
    walk_box = page.locator("#walk").bounding_box()
    compact_box = page.locator("#compact-opt").bounding_box()
    assert compact_box["y"] >= walk_box["y"] + walk_box["height"] - 1, (
        walk_box,
        compact_box,
    )
    assert walk_box["y"] >= aside_box["y"] and (
        compact_box["y"] + compact_box["height"]
        <= aside_box["y"] + aside_box["height"] + 1
    ), (aside_box, walk_box, compact_box)
    assert page.locator("#sizes > .lf-playground-controls > aside").evaluate(
        """aside => {
          const walk = document.getElementById("walk");
          const s = getComputedStyle(aside);
          const inner = aside.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
          return Math.abs(walk.getBoundingClientRect().width - inner) <= 1;
        }"""
    )

    # With `controls="rail"`, the same deck sits beside a fluid stage at >= 44rem and
    # stacks above below 44rem.
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Sizes",
                comparison(
                    "repeat(4, minmax(0, 1fr))",
                    ' controls="rail"',
                    '<fieldset id="long-walk"><legend>Long</legend>'
                    '<label><input type="radio" name="long" value="a" checked> '
                    "A very long single radio option label that exceeds a narrow rail width"
                    "</label>"
                    '<label><input type="radio" name="long" value="b"> Short</label>'
                    "</fieldset>",
                ),
            )
        ),
    )
    resized(page, 1280, 900)
    assert placement(page) == "beside"
    assert page.locator("#sizes > .lf-playground-controls > aside").evaluate(
        "aside => aside.scrollWidth === aside.clientWidth"
    )
    resized(page, 640, 900)
    assert placement(page) == "above"


def test_a_rail_taller_than_the_window_keeps_its_bar_whole_under_its_controls(
    browser, serve
):
    """A rail in document flow holding presets and more controls than the window shows
    sticks as one bounded card beside a tall stage, keeps its presets at top and actions
    bar whole at its foot, and scrolls `<aside>` inside without scattering."""
    controls = "".join(
        f'<fieldset id="setting-{n}"><legend>Setting {n}</legend>'
        + "".join(
            f'<label id="setting-{n}-{value}"><input type="radio"'
            f' name="setting-{n}" value="{value}"{" checked" if value == "a" else ""}>'
            f" Choice {value}</label>"
            for value in "abcd"
        )
        + "</fieldset>"
        for n in range(10)
    )
    source = leaf_page(
        "Tall rail",
        '<h1>Tall rail</h1><lf-group id="tall-rail-q" label="Which settings?">'
        '<lf-playground id="tall-rail" controls="rail" data-width="available">'
        '<lf-playground-preset id="preset-b" label="All B">'
        '<lf-playground-setting for="setting-0" value="b"></lf-playground-setting>'
        "</lf-playground-preset>"
        + f"<aside>{controls}</aside>"
        + '<div id="tall-stage">'
        + "<p>The stage runs past the window.</p>" * 60
        + "</div>"
        + "<lf-playground-output>Use these settings.</lf-playground-output></lf-playground></lf-group>",
    )
    page = open_page(browser, serve(source))
    resized(page, 1280, 600)
    page.evaluate("window.scrollTo(0, 800)")
    reading = page.locator("#tall-rail").evaluate("""pg => {
      const rail = pg.querySelector(':scope > .lf-playground-controls');
      const presets = rail.querySelector(':scope > header.lf-playground-presets');
      const controls = rail.querySelector(':scope > aside');
      const bar = rail.querySelector(':scope > .lf-playground-actions');
      const railRect = rail.getBoundingClientRect();
      const presetsRect = presets.getBoundingClientRect();
      const barRect = bar.getBoundingClientRect();
      return {
        sticky: getComputedStyle(rail).position === 'sticky',
        inView: railRect.top >= 0 && railRect.bottom <= window.innerHeight + 1,
        presetsAtTop: Math.abs(presetsRect.top - railRect.top) <= 2,
        controlsScroll: controls.scrollHeight > controls.clientHeight,
        barWhole: barRect.bottom <= railRect.bottom + 1,
      };
    }""")
    assert reading == {
        "sticky": True,
        "inView": True,
        "presetsAtTop": True,
        "controlsScroll": True,
        "barWhole": True,
    }

    # At 720px wide in `.layout-column`, host and children query the same enclosing
    # container so `.lf-playground-controls` never collapses to its contained 0px width.
    resized(page, 720, 720)
    narrow = page.locator("#tall-rail").evaluate("""pg => {
      const rail = pg.querySelector(':scope > .lf-playground-controls');
      const railRect = rail.getBoundingClientRect();
      const children = [...rail.children].map(el => el.getBoundingClientRect());
      return {
        railWidth: Math.round(railRect.width),
        clippedRight: children.some(r => r.right > railRect.right + 1),
        overflows: rail.scrollWidth > rail.clientWidth + 1,
      };
    }""")
    assert narrow["railWidth"] >= 200
    assert narrow["clippedRight"] is False
    assert narrow["overflows"] is False


def test_a_quoted_playground_shows_its_markup_with_its_fields_disabled(browser, serve):
    """A quotation takes no input and sends nothing: its fields show the values
    it quotes, disabled, and it draws no regions, presets or actions."""
    source = PLAYGROUND_PAGE.replace(
        '<lf-group id="card-playground-ask" label="How should the card look?">',
        '<lf-sample id="playground-example" label="card playground">',
    ).replace("</lf-group>", "</lf-sample>")
    page = open_page(browser, serve(source))
    playground = page.locator("#card-playground")

    expect(playground.get_by_role("button")).to_have_count(0)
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
<lf-playground id="word-playground">
  <lf-playground-preset id="match-existing" label="Match existing">
    <lf-playground-setting for="word" value="existing"></lf-playground-setting>
  </lf-playground-preset>
  <aside><fieldset id="word"><legend>At rest</legend><label id="word-existing"><input type="radio" name="word" value="existing" checked /> Reply, and Comment beside a target</label><label id="word-verb"><input type="radio" name="word" value="verb" /> Reply, Comment</label></fieldset></aside>
    <fieldset id="shape"><legend>Shape</legend>
      <div id="shape-round"><label><input type="radio" name="shape" value="round" checked /> Round</label>
        <p>A round box.</p>
      </div>
      <div id="shape-square"><label><input type="radio" name="shape" value="square" /> Square</label>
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
    field an earlier revision had, stay out of what a choice records, so the page's
    contract still admits it, and the button then offers to undo the choice rather
    than send the same settings again."""
    url = serve(named_source("notification-playground"))
    page = open_page(browser, url)
    playground = page.locator("#notification-playground")
    choose = playground.locator(".lf-playground-submit")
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
    expect(choose).to_have_accessible_name("Undo choice")
    round_trip(page)
    expect(choose).to_have_accessible_name("Undo choice")
    assert actions(serve.page_dir)[-1]["detail"]["values"] == values


@pytest.mark.watch_shifts
def test_default_top_bar_playground_sticks_keeps_local_out_and_explains_names(
    browser, serve
):
    """By default, a playground keeps `<form method="dialog">`, `<aside>`, and the stage
    as unwrapped direct children: `<form method="dialog">` stands as a detached neutral
    Scene bar below the sticky accent Choices bar with docked actions, keeps local
    controls out of submitted values and Reset, keeps `<select>` width-stable, and keeps
    `lf-gloss` pins working in uppercase legends and candidate labels."""
    source = leaf_page(
        "Toolbar playground",
        """<lf-group id="tb-ask" label="Which thin-layout design should tabs use?">
  <h2>Which thin-layout design should tabs use?</h2>
  <lf-playground id="tb-playground" submit-label="Build selected" data-width="available">
    <form method="dialog" id="tb-inspect">
      <label id="tb-state-label">State
        <select id="tb-state-select" name="local-state">
          <option value="long" selected>Match 1 of 7 (just stepped)</option>
          <option value="short">At rest</option>
        </select>
      </label>
      <button type="button" id="tb-width-narrow" aria-pressed="true">588</button>
      <button type="button" id="tb-width-wide" aria-pressed="false">900</button>
      <fieldset id="tb-case">
        <legend><lf-gloss>Case<span popover>Which length fixture drives the preview.</span></lf-gloss></legend>
        <label id="tb-case-short"><input type="radio" name="local-case" value="short" /> Short</label>
        <label id="tb-case-long"><input type="radio" name="local-case" value="long" checked /> Long</label>
      </fieldset>
    </form>
    <aside>
      <fieldset id="tb-cutoff">
        <legend><lf-gloss>Thin cutoff<span popover>Width below which the side rail collapses.</span></lf-gloss></legend>
        <label id="tb-cutoff-42"><input type="radio" name="cutoff" value="42rem" /> 42rem</label>
        <label id="tb-cutoff-45"><input type="radio" name="cutoff" value="45rem" checked /> 45rem</label>
      </fieldset>
    </aside>
    <div id="tb-candidates" style="display:grid;gap:12px">
      <article id="tb-cand-a" style="height:600px;border:1px solid var(--lf-rule);padding:12px">
        <label id="tb-pick-a"><input type="radio" name="design" value="a" checked /> <lf-gloss>Candidate A<span popover>Top strip below cutoff.</span></lf-gloss></label>
        <p id="tb-cand-a-body">Candidate A preview body</p>
      </article>
      <article id="tb-cand-b" style="height:600px;border:1px solid var(--lf-rule);padding:12px">
        <label id="tb-pick-b"><input type="radio" name="design" value="b" /> Candidate B</label>
        <p id="tb-cand-b-body">Candidate B preview body</p>
      </article>
    </div>
    <lf-playground-output>Build <output for="design"></output> at <output for="cutoff"></output>.</lf-playground-output>
  </lf-playground>
</lf-group>""",
    )
    page = open_page(clocked(browser), serve(source))
    resized(page, 1280, 720)
    playground = page.locator("#tb-playground")
    scene = playground.locator("#tb-inspect")
    choice_head = playground.locator(".lf-playground-controls > aside")
    actions_bar = playground.locator(".lf-playground-actions")
    preview = playground.locator("#tb-candidates")
    submit = playground.get_by_role("button", name="Build selected")

    # Scene bar and stage stay unwrapped direct children; `<aside>` sits in the shared
    # `.lf-playground-controls` deck above them with Submit docked at its right edge.
    assert page.evaluate(
        """() => {
          const p = document.querySelector('#tb-playground');
          const inspect = document.querySelector('#tb-inspect');
          const aside = p.querySelector('.lf-playground-controls > aside');
          const stage = document.querySelector('#tb-candidates');
          return inspect.parentElement === p
            && aside.parentElement.parentElement === p
            && stage.parentElement === p
            && Boolean(aside.compareDocumentPosition(stage) & Node.DOCUMENT_POSITION_FOLLOWING);
        }"""
    )
    assert bar_labels(playground) == ['"Choices"', '"Scene"']
    pg_box = playground.bounding_box()
    scene_box = scene.bounding_box()
    head_box = choice_head.bounding_box()
    actions_box = actions_bar.bounding_box()
    preview_box = preview.bounding_box()
    submit_box = submit.bounding_box()
    cutoff_box = playground.locator("#tb-cutoff").bounding_box()
    assert head_box["width"] + actions_box["width"] == pytest.approx(
        pg_box["width"] - 2, abs=2
    )
    assert head_box["y"] == pytest.approx(actions_box["y"], abs=1)
    assert head_box["y"] + head_box["height"] <= preview_box["y"]
    assert submit_box["y"] >= head_box["y"] - 1
    assert (
        submit_box["y"] + submit_box["height"] <= head_box["y"] + head_box["height"] + 1
    )
    assert submit_box["x"] >= cutoff_box["x"] + cutoff_box["width"]

    # `<form method="dialog">` spans the full inner card width right on the lip of the
    # stage (below the Choices bar, above the inset stage well) with neutral selected
    # capsules distinct from submitted options' accent capsules and zero width shift.
    assert playground.evaluate("node => getComputedStyle(node).borderTopWidth") == "1px"
    assert scene_box["width"] == pytest.approx(pg_box["width"] - 2, abs=2)
    assert head_box["y"] + head_box["height"] <= scene_box["y"] + 1
    assert scene_box["y"] + scene_box["height"] <= preview_box["y"] - 2
    assert preview_box["x"] > pg_box["x"] + 8
    assert choice_head.evaluate("node => node.scrollWidth <= node.clientWidth")

    for legend_sel, first_sel in (
        ("#tb-case > legend", "#tb-case-short"),
        ("#tb-cutoff > legend", "#tb-cutoff-42"),
    ):
        leg_box = playground.locator(legend_sel).bounding_box()
        item_box = playground.locator(first_sel).bounding_box()
        assert leg_box["y"] + leg_box["height"] <= item_box["y"] + 1

    # Bare Scene buttons align with the bottom of the labeled tabs beside them.
    btn_box = playground.locator("#tb-width-narrow").bounding_box()
    tab_box = playground.locator("#tb-case-short").bounding_box()
    assert btn_box["y"] + btn_box["height"] == pytest.approx(
        tab_box["y"] + tab_box["height"], abs=2
    )

    case_on, btn_on, cutoff_on, case_off, btn_off, cutoff_off = page.evaluate(
        """() => ['#tb-case-long', '#tb-width-narrow', '#tb-cutoff-45',
                  '#tb-case-short', '#tb-width-wide', '#tb-cutoff-42'].map(sel => {
          const el = document.querySelector(sel);
          const s = getComputedStyle(el);
          const pill = getComputedStyle(el, '::before');
          return [s.color, s.boxShadow, pill.backgroundColor, pill.borderTopColor, s.backgroundColor];
        })"""
    )
    assert case_on == btn_on
    assert case_off == btn_off
    assert cutoff_off != case_off
    assert case_on != case_off
    assert cutoff_on != cutoff_off
    assert cutoff_on != case_on

    # Hovering an unselected radio capsule or standalone toggle lifts to full ink on a
    # faint slot wash without underlining text.
    for sel, rest_color, thumb_bg in (
        ("#tb-cutoff-42", cutoff_off[0], cutoff_on[2]),
        ("#tb-width-wide", btn_off[0], btn_on[2]),
    ):
        page.locator(sel).hover()
        hov_color, hov_td, hov_pill = page.evaluate(
            """sel => {
              const el = document.querySelector(sel);
              const s = getComputedStyle(el);
              return [
                s.color,
                s.textDecorationLine,
                getComputedStyle(el, '::before').backgroundColor,
              ];
            }""",
            sel,
        )
        assert hov_color != rest_color, (sel, hov_color, rest_color)
        assert hov_td == "none", (sel, hov_td)
        assert hov_pill != "rgba(0, 0, 0, 0)", (sel, hov_pill)
        assert hov_pill != thumb_bg, (sel, hov_pill, thumb_bg)
    page.mouse.move(0, 0)

    for sel, back in (
        ("#tb-cutoff-42", "#tb-cutoff-45"),
        ("#tb-case-short", "#tb-case-long"),
    ):
        width_before = page.locator(sel).bounding_box()["width"]
        page.locator(sel).click()
        assert page.locator(sel).bounding_box()["width"] == pytest.approx(
            width_before, abs=0.5
        )
        page.locator(back).click()

    # Switching a `<select>` between long and short options keeps both the control and
    # its neighbors in place (guarded by shift_watch as well), while drawing Leaf's
    # neutral SVG chevron clear of the widest label and falling back under forced colors.
    select_el = page.locator("#tb-state-select")
    select_metrics = select_el.evaluate(
        """el => {
          const s = getComputedStyle(el);
          const ctx = document.createElement('canvas').getContext('2d');
          ctx.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
          const textWidth = ctx.measureText(el.options[0].text).width;
          const padLeft = parseFloat(s.paddingLeft);
          const padRight = parseFloat(s.paddingRight);
          const chevronStart = el.clientWidth - 22;
          return {
            appearance: s.appearance,
            bg: s.backgroundImage,
            textWidth,
            textEnd: padLeft + textWidth,
            chevronStart,
            padRight,
          };
        }"""
    )
    assert select_metrics["appearance"] == "none", select_metrics
    assert "data:image/svg+xml" in select_metrics["bg"], select_metrics
    assert select_metrics["textWidth"] > 0, select_metrics
    assert select_metrics["textEnd"] <= select_metrics["chevronStart"] - 4, (
        select_metrics
    )
    select_before = select_el.bounding_box()["width"]
    neighbor_before = page.locator("#tb-width-narrow").bounding_box()["x"]
    select_el.select_option("short")
    assert select_el.bounding_box()["width"] == pytest.approx(select_before, abs=0.5)
    assert page.locator("#tb-width-narrow").bounding_box()["x"] == pytest.approx(
        neighbor_before, abs=0.5
    )
    select_el.select_option("long")
    # On Chromium/Blink builds supporting `appearance: base-select`, controls.css still
    # centers the label and hides `::picker-icon` when a host forces `base-select`.
    base_select = select_el.evaluate(
        """el => {
          el.style.appearance = "base-select";
          try {
            const s = getComputedStyle(el);
            return {
              appearance: s.appearance,
              alignItems: s.alignItems,
              pickerIconDisplay: getComputedStyle(el, "::picker-icon").display,
            };
          } finally {
            el.style.appearance = "";
          }
        }"""
    )
    if base_select["appearance"] == "base-select":
        assert base_select["alignItems"] == "center", base_select
        assert base_select["pickerIconDisplay"] == "none", base_select
    page.emulate_media(forced_colors="active")
    assert select_el.evaluate("el => getComputedStyle(el).appearance") == "auto"
    page.emulate_media(forced_colors="null")

    # A candidate's body picks it; its explained name pins its card and picks nothing.
    open_card = playground.locator(".lf-gloss-popover:popover-open")
    page.locator("#tb-cand-b-body").click()
    expect(page.locator('#tb-pick-b input[type="radio"]')).to_be_checked()
    page.locator("#tb-pick-a lf-gloss").click()
    expect(open_card).to_have_text("Top strip below cutoff.")
    expect(page.locator('#tb-pick-b input[type="radio"]')).to_be_checked()
    page.keyboard.press("Escape")
    page.locator("#tb-cand-a-body").click()
    expect(page.locator('#tb-pick-a input[type="radio"]')).to_be_checked()

    # Pressing a name in Scene or Choices pins its explanation
    # below the name, set in normal casing inside an uppercase legend.
    for name, words in (
        ("Thin cutoff", "Width below which the side rail collapses."),
        ("Case", "Which length fixture drives the preview."),
    ):
        phrase = playground.locator("lf-gloss").filter(has_text=name)
        phrase.click()
        expect(open_card).to_have_text(words)
        phrase_box = phrase.bounding_box()
        assert open_card.bounding_box()["y"] >= phrase_box["y"] + phrase_box["height"]
        assert open_card.evaluate(
            "el => { const s = getComputedStyle(el); return [s.textTransform, s.letterSpacing]; }"
        ) == ["none", "normal"]
        page.keyboard.press("Escape")
        expect(open_card).to_have_count(0)

    # Scrolling down keeps the Choices bar and Submit pinned at the top of the viewport.
    page.evaluate("() => window.scrollTo(0, 700)")
    wait_for(
        lambda: page.evaluate("() => window.scrollY"),
        lambda y: y >= 650,
        failure="page never scrolled past the first candidate",
    )
    stuck_box = choice_head.bounding_box()
    assert 0 <= stuck_box["y"] <= 20
    expect(submit).to_be_in_viewport()

    # Reset restores submitted fields while leaving `<form method="dialog">` controls alone;
    # `<form method="dialog">` controls still update `data-lf-playground-field-*`.
    page.locator("#tb-case-short").click()
    expect(playground).to_have_attribute("data-lf-playground-field-local-case", "short")
    page.locator("#tb-cutoff-42").click()
    playground.locator(".lf-playground-reset").click()
    expect(page.locator('#tb-cutoff-45 input[type="radio"]')).to_be_checked()
    expect(page.locator('input[name="local-case"][value="short"]')).to_be_checked()
    expect(playground).to_have_attribute("data-lf-playground-field-local-case", "short")

    # `<form method="dialog">` controls are excluded from submitted values.
    page.locator("#tb-cutoff-42").click()
    with sending(page, "the toolbar configuration"):
        submit.click()
    assert events_model.read_events(serve.page_dir)[-1]["detail"]["values"] == {
        "cutoff": "42rem",
        "design": "a",
    }


def test_a_toolbar_option_shows_its_small_as_its_tip_and_a_press_chooses_it(
    browser, serve
):
    """A toolbar option keeps the `<small>` after its name out of its segment, where a
    listener still hears it in the option's name. A pointer resting on the option shows
    those words in a tooltip under it, which the pointer can move onto, and the next
    option's at once; a press on the name chooses the option and puts the tip away. A
    Tab onto an option shows its tip, an arrow along the options shows the next one's,
    and Escape puts it away."""
    page = open_page(clocked(browser), serve(named_source("playground")))
    resized(page, 1280, 720)
    tip = page.locator(PREVIEW)
    soft = page.locator("#focus-model-soft")
    solid = page.locator("#focus-model-solid")
    soft_words = "Translucent 3px halo; lowest visual weight (3 CSS lines)."
    solid_words = (
        "2px solid accent outline with subtle fill; highest contrast (2 CSS lines)."
    )
    expect(solid.locator("small")).to_have_css("clip-path", "inset(50%)")
    expect(page.locator("#focus-playground #focus-model")).to_have_css("gap", "0px")
    expect(
        page.locator('#focus-playground form[method="dialog"] fieldset').first
    ).to_have_css("gap", "0px")
    expect(soft.locator("input")).to_have_css("opacity", "0")
    expect(
        page.locator(
            '#focus-playground form[method="dialog"] input[type="radio"]'
        ).first
    ).to_have_css("opacity", "0")
    # Choices and Scene align their legends and controls identically (zero offset on select).
    indicator_legend = page.locator(
        "#focus-playground #focus-model > legend"
    ).bounding_box()
    accent_label = page.locator(
        "#focus-playground aside label:has(> select)"
    ).bounding_box()
    accent_select = page.locator("#focus-playground aside select").bounding_box()
    soft_box = soft.bounding_box()
    assert abs(indicator_legend["y"] - accent_label["y"]) <= 1
    assert abs(soft_box["y"] - accent_select["y"]) <= 1
    assert abs(soft_box["height"] - accent_select["height"]) <= 1
    expect(page.get_by_role("radio", name=f"Crisp solid {solid_words}")).to_have_count(
        1
    )

    solid.hover()
    dwelt(page)
    expect(tip).to_have_text(solid_words)
    option = solid.bounding_box()
    assert tip.bounding_box()["y"] >= option["y"] + option["height"]
    tip.hover()
    dwelt(page)
    expect(tip).to_have_text(solid_words)
    soft.hover()
    expect(tip).to_have_text(soft_words)

    solid.click()
    expect(solid.locator("input")).to_be_checked()
    expect(tip).to_have_count(0)

    page.mouse.move(0, 0)
    dwelt(page)
    page.locator("#focus-offset-tight input").focus()
    page.keyboard.press("Shift+Tab")
    expect(solid.locator("input")).to_be_focused()
    expect(solid).to_have_css("outline-style", "solid")
    expect(solid.locator("input")).to_have_css("outline-style", "none")
    expect(tip).to_have_text(solid_words)
    page.keyboard.press("ArrowLeft")
    expect(soft.locator("input")).to_be_checked()
    expect(tip).to_have_text(soft_words)
    page.keyboard.press("Escape")
    expect(tip).to_have_count(0)


def test_preset_updates_fields_and_slices_in_one_undo_step_with_synthesized_output(
    browser, serve
):
    """A preset targeting both form fields and declared slices (with optional `editor`)
    applies both in one Undo step, tracks `aria-pressed`, and synthesizes
    `<lf-playground-output>` when `instruction` is set through `PlaygroundShare`."""
    stage_decl = element_declaration("lf-lab-stage", upgrade=True)
    url = serve(
        leaf_page(
            "Slice presets",
            """
<lf-group id="lab-ask" label="Choose a layout"><h1 id="lab-ask-h">Choose a layout</h1>
<lf-playground id="lab">
  <aside>
    <fieldset id="tone">
      <legend>Tone</legend>
      <label><input type="radio" name="tone" value="calm" checked /> Calm</label>
      <label><input type="radio" name="tone" value="bold" /> Bold</label>
    </fieldset>
  </aside>
  <lf-playground-preset id="preset-calm" label="Calm grid">
    <lf-playground-setting for="tone" value="calm"></lf-playground-setting>
    <lf-playground-setting for="layout" value="grid"></lf-playground-setting>
  </lf-playground-preset>
  <lf-playground-preset id="preset-bold" label="Bold stack">
    <lf-playground-setting for="tone" value="bold"></lf-playground-setting>
    <lf-playground-setting for="layout" value="stack"></lf-playground-setting>
  </lf-playground-preset>
  <lf-lab-stage id="lab-stage"></lf-lab-stage>
</lf-playground>
</lf-group>
""",
        ),
        page_files={
            "registry.json": json.dumps({"lf-lab-stage": stage_decl}),
            "widgets/lf-lab-stage.js": (
                WIDGET_FIXTURES / "playground-lab-stage.js"
            ).read_text(),
        },
    )
    page = open_page(browser, url)
    lab = page.locator("#lab")

    calm = lab.get_by_role("button", name="Calm grid", exact=True)
    bold = lab.get_by_role("button", name="Bold stack", exact=True)
    expect(calm).to_have_attribute("aria-pressed", "true")
    expect(bold).to_have_attribute("aria-pressed", "false")
    expect(lab.locator("lf-playground-output")).to_have_text(
        "Use calm tone with grid layout."
    )

    bold.click()
    expect(page.locator("#stage")).to_have_text("bold / stack")
    expect(lab.locator("lf-playground-output")).to_have_text(
        "Use bold tone with stack layout."
    )
    expect(bold).to_have_attribute("aria-pressed", "true")
    expect(calm).to_have_attribute("aria-pressed", "false")

    undo(page)
    expect(page.locator("#stage")).to_have_text("calm / grid")
    expect(lab.locator("lf-playground-output")).to_have_text(
        "Use calm tone with grid layout."
    )
    expect(calm).to_have_attribute("aria-pressed", "true")
    expect(bold).to_have_attribute("aria-pressed", "false")


def test_playground_reports_unknown_preset_for_and_missing_instruction_at_load(
    browser, serve
):
    """The author learns about a misspelled preset and a missing instruction at load."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Broken playground setup",
                """
<lf-group id="broken-ask" label="Broken setup"><h1 id="broken-h">Broken setup</h1>
<lf-playground id="broken-lab">
  <aside><label>Threshold <input type="number" name="threshold" value="5" /></label></aside>
  <lf-playground-preset id="preset-strict" label="Strict">
    <lf-playground-setting for="cutoff" value="10"></lf-playground-setting>
  </lf-playground-preset>
  <p>Preview</p>
</lf-playground>
</lf-group>
""",
            )
        ),
    )
    consume_browser_errors(
        page,
        "preset Strict names no field or slice cutoff",
        "lf-playground needs an <lf-playground-output>",
    )


def test_playground_action_reaches_stay_clear_under_a_finger(browser, serve):
    """Stacked or wrapped playground action rows keep Reset and Show instruction's
    finger reaches off Submit in toolbar, compact, and right-rail layouts, and wrapped
    preset rows keep each preset's reach off the row above."""
    label = "Send these playground settings"
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Playground finger aims",
                f"""
<h1>Playground finger aims</h1>
<lf-group id="toolbar-q" label="Toolbar">
  <lf-playground id="toolbar-pg" submit-label="{label}">
    <aside><label>Rate <input type="number" name="rate" value="4" /></label></aside>
    <p>Stage</p>
    <lf-playground-output>Rate <output for="rate"></output>.</lf-playground-output>
  </lf-playground>
</lf-group>
<lf-group id="compact-q" label="Compact">
  <lf-playground id="compact-pg" submit-label="{label}">
    <lf-playground-preset id="compact-soft" label="Soft outline"><lf-playground-setting for="mode" value="a"></lf-playground-setting></lf-playground-preset>
    <lf-playground-preset id="compact-brackets" label="Corner brackets"><lf-playground-setting for="mode" value="b"></lf-playground-setting></lf-playground-preset>
    <lf-playground-preset id="compact-ink" label="High-contrast ink"><lf-playground-setting for="mode" value="a"></lf-playground-setting></lf-playground-preset>
    <label>Mode <select name="mode"><option value="a" selected>A</option><option value="b">B</option></select></label>
    <lf-playground-output>Mode <output for="mode"></output>.</lf-playground-output>
  </lf-playground>
</lf-group>
<lf-group id="rail-q" label="Rail">
  <lf-playground id="rail-pg" controls="rail" submit-label="{label}">
    <aside><label>Limit <input type="number" name="limit" value="10" /></label></aside>
    <p>Stage</p>
    <lf-playground-output>Limit <output for="limit"></output>.</lf-playground-output>
  </lf-playground>
</lf-group>
""",
            )
        ),
    )

    def row_split(pg_id):
        return page.locator(f"#{pg_id}").evaluate("""(pg) => {
          const reset = pg.querySelector('.lf-playground-reset').getBoundingClientRect();
          const submit = pg.querySelector('.lf-playground-submit').getBoundingClientRect();
          return Math.abs(reset.top - submit.top);
        }""")

    selectors = aim_selectors()
    with under_a_finger(page):
        for width, height, wrapped in (
            (1200, 900, ("toolbar-pg", "rail-pg")),
            (360, 844, ("toolbar-pg", "compact-pg", "rail-pg")),
        ):
            resized(page, width, height)
            for pg_id in wrapped:
                assert row_split(pg_id) >= 20, (
                    f"#{pg_id} actions stayed on one row at {width}px, so row-gap reaches were not tested"
                )
            if width < 400:
                preset_rows = page.locator(
                    "#compact-pg .lf-playground-preset"
                ).evaluate_all(
                    "(presets) => new Set(presets.map(p => Math.round(p.getBoundingClientRect().top))).size"
                )
                assert preset_rows >= 2, (
                    f"the presets stayed on one row at {width}px, so their row gap was not tested"
                )
            measured = aims.floored_aims.all(
                page.locator("lf-playground"),
                {"selectors": selectors, "deadline": SERVED_TIMEOUT_MS},
            )
            assert measured["floor"] == 44
            assert measured["short"] == [], f"at {width}px: {measured['short']}"


def test_a_nested_playground_keeps_its_controls_to_itself(browser, serve):
    """A playground among another's controls keeps its fields: moving its slider
    changes its own output and leaves the outer playground's field where it stood,
    though both fields share a name."""
    nested = leaf_page(
        "Nested playgrounds",
        """<h1>Nested playgrounds</h1>
<lf-group id="outer-ask" label="How round is the outer card?">
<h2 id="outer-ask-h">How round is the outer card?</h2>
<lf-playground id="outer">
  <aside><label>Outer radius <input type="range" name="radius" min="0" max="28"
    value="12"></label>
    <lf-group id="inner-ask" label="How round is the inner card?">
    <h3 id="inner-ask-h">How round is the inner card?</h3>
    <lf-playground id="inner">
      <aside><label>Inner radius <input type="range" name="radius" min="0" max="28"
        value="4"></label>
        <label><input type="checkbox" name="compact"> Inner compact</label></aside>
      <article id="inner-preview"><p>Inner preview.</p></article>
      <lf-playground-output id="inner-out">Inner <output for="radius"></output>px
      </lf-playground-output>
    </lf-playground>
    </lf-group>
  </aside>
  <article id="outer-preview"><p>Outer preview.</p>
    <button id="outer-try" type="button">Try the card</button></article>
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


def bar_labels(playground):
    """The words heading the playground's `<aside>` bar and its Scene bar, in that order."""
    return playground.evaluate(
        """p => [p.querySelector(':scope > .lf-playground-controls > aside'),
                p.querySelector(':scope > form[method=dialog]')]
          .map(bar => getComputedStyle(bar, '::before').content)"""
    )


def test_explore_playground_syncs_locally_without_actions_or_questions(browser, serve):
    """An `explore` playground omits Submit, Reset, and `<lf-playground-output>`, posts
    no `tune` or `choose` log events, places no On Me question, and still updates
    `data-lf-playground-field-*`, `--lf-playground-field-*`, `<output for>`, and
    `<lf-sample>` locally."""
    source = leaf_page(
        "Explore appearance",
        """<h1>Explore appearance</h1>
<lf-playground id="exp" explore>
  <form method="dialog" id="exp-scene">
    <fieldset id="exp-palette">
      <legend>Palette</legend>
      <label id="exp-light"><input type="radio" name="palette" value="light" checked /> Light</label>
      <label id="exp-dark"><input type="radio" name="palette" value="dark" /> Dark</label>
    </fieldset>
  </form>
  <aside>
    <fieldset id="exp-model">
      <legend>Model</legend>
      <label id="exp-soft"><input type="radio" name="model" value="soft" checked /> Soft</label>
      <label id="exp-crisp"><input type="radio" name="model" value="crisp" /> Crisp</label>
    </fieldset>
  </aside>
  <div id="exp-stage">
    <p id="exp-readout">Palette: <output for="palette"></output>, model: <output for="model"></output>.</p>
    <lf-sample id="exp-sample" label="Live card">
      <template id="exp-doc" data-sample>
        <div id="inner-card">Card</div>
      </template>
    </lf-sample>
  </div>
  <lf-playground-output>Omitted under explore.</lf-playground-output>
</lf-playground>""",
    )
    page = open_page(browser, serve(source))
    pg = page.locator("#exp")
    before = len(events_model.read_events(serve.page_dir))
    expect(pg.locator(".lf-playground-actions")).to_have_count(0)
    expect(pg.locator("lf-playground-output")).to_have_count(0)
    # Nothing here is sent, so the `<aside>` bar claims no choice.
    assert bar_labels(pg) == ["none", '"Scene"']
    on_user = on_lists.on_lists(page)["onUser"]
    assert on_user == [], on_user
    expect(page.locator("#exp-readout")).to_have_text("Palette: light, model: soft.")
    expect(pg).to_have_attribute("data-lf-playground-field-palette", "light")
    expect(pg).to_have_attribute("data-lf-playground-field-model", "soft")

    page.locator("#exp-dark").click()
    page.locator("#exp-crisp").click()
    expect(pg).to_have_attribute("data-lf-playground-field-palette", "dark")
    expect(pg).to_have_attribute("data-lf-playground-field-model", "crisp")
    expect(page.locator("#exp-readout")).to_have_text("Palette: dark, model: crisp.")
    sample_root = page.frame_locator("#exp-sample iframe").locator(":root")
    expect(sample_root).to_have_attribute("data-lf-playground-field-palette", "dark")
    expect(sample_root).to_have_attribute("data-lf-playground-field-model", "crisp")
    # Neither `tune` nor `choose` events are posted for `explore` playgrounds.
    round_trip(page)
    after = events_model.read_events(serve.page_dir)[before:]
    assert not any(e.get("verb") in ("tune", "choose") for e in after), after


def _ring_explorers(script, key, points):
    """Two explorers of the same fields, and a page script that says which key it finds
    in each as it runs."""
    explorers = "".join(
        f"""<lf-playground id="{ring}" explore><aside>
  <label><input type="checkbox" name="replica"> Replica</label>
  <fieldset><legend>Load</legend>
    <label><input type="radio" name="load" value="even" checked> Even</label>
    <label><input type="radio" name="load" value="skewed"> Skewed</label>
  </fieldset>
  <label>Key <input name="key" value="{key}"></label>
  <label>Hash <select name="hash"><option>md5</option><option>fnv</option></select></label>
  <label>Points <input type="number" name="points" value="{points}"></label>
  <label>Servers <input type="number" name="servers" value="4"></label>
</aside>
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
    A control they left alone takes the revision's value, each explorer keeps its own
    settings, and nothing is recorded or asked."""
    page = open_page(browser, live_url(serve(_ring_explorers("one", "user:1", 128))))
    before = len(events_model.read_events(serve.page_dir))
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
    after = events_model.read_events(serve.page_dir)[before:]
    assert not [event for event in after if event.get("verb") in ("tune", "choose")]
    assert on_lists.on_lists(page)["onUser"] == []


def test_scene_controls_keep_what_the_user_set_and_record_none_of_it(browser, serve):
    """In an explorer and in a playground that sends, a Scene control and the preview it
    drives stand as the user left them after a reload and after a revision that changes
    the page's script. One they left alone takes the revision's value, Reset leaves them
    all, and neither the settings nor the choice sent names one."""

    def cards(script, zoom):
        return leaf_page(
            "Cards",
            "<h1>Cards</h1>"
            + "".join(
                f"""<lf-group id="{kind}-q" label="Which {kind} card?">
<lf-playground id="{kind}" {"explore" if kind == "explorer" else ""}>
<form method="dialog">
  <label>Theme <select id="{kind}-theme" name="theme"><option>light</option><option>dark</option></select></label>
  <label><input type="checkbox" name="grid"> Grid</label>
  <label>Caption <input name="caption" value="A card"></label>
  <label>Zoom <input type="number" name="zoom" value="{zoom}"></label>
</form>
<aside><label>Radius <input type="number" name="radius" value="4"></label></aside>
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
            f"dark, true, {caption}, {zoom}"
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
    recorded = [
        (event["widget"], *event["detail"]["values"])
        for event in events_model.read_events(serve.page_dir)
        if event.get("verb") in ("tune", "choose")
    ]
    assert set(recorded) <= {("sender",), ("sender", "radius")}
    assert recorded[-1] == ("sender", "radius")


def test_wrapped_top_bar_measures_its_sticky_height_for_stage_headers(browser, serve):
    """When a top-bar `<aside>` wraps across lines, `--lf-playground-controls-height`
    measures its real height so sticky stage headers and scrolled targets land below the
    full bar rather than tucked behind a fixed guess."""
    controls = "".join(
        f'<fieldset id="axis-{n}"><legend>Axis {n}</legend>'
        + "".join(
            f'<label><input type="radio" name="axis-{n}" value="{v}"{" checked" if v == "a" else ""}> Option {v}</label>'
            for v in ("a", "b", "c")
        )
        + "</fieldset>"
        for n in range(6)
    )
    source = leaf_page(
        "Wrapped bar",
        f"""<lf-group id="wrap-q" label="Pick settings">
<lf-playground id="wrap-pg" data-width="available">
  <aside>{controls}</aside>
  <div id="wrap-stage">
    <h3 id="wrap-sticky" style="position: sticky; top: var(--lf-top); margin: 0; background: var(--lf-card)">Stage sticky header</h3>
    {"<p>Stage row</p>" * 40}
    <p id="wrap-target">Target row</p>
    {"<p>Stage row</p>" * 40}
  </div>
  <lf-playground-output>Apply settings.</lf-playground-output>
</lf-playground></lf-group>""",
    )
    page = open_page(browser, serve(source))
    resized(page, 1000, 600)
    page.evaluate("window.scrollTo(0, 500)")
    aside_box = page.locator("#wrap-pg .lf-playground-controls").bounding_box()
    header_box = page.locator("#wrap-sticky").bounding_box()
    assert aside_box["height"] > 120, aside_box
    assert header_box["y"] >= aside_box["y"] + aside_box["height"] - 1, (
        aside_box,
        header_box,
    )
    page.locator("#wrap-target").evaluate("el => el.scrollIntoView({ block: 'start' })")
    aside_box = page.locator("#wrap-pg .lf-playground-controls").bounding_box()
    target_box = page.locator("#wrap-target").bounding_box()
    assert target_box["y"] >= aside_box["y"] + aside_box["height"] - 1, (
        aside_box,
        target_box,
    )


@pytest.mark.parametrize("controls", ["top-bar", "rail"])
def test_option_small_tips_and_preset_aim_in_both_modes(browser, serve, controls):
    """Radio options with `<small>` hide `<small>` visually while keeping it in the
    accessible name, show Leaf's tooltip on hover, delegate Tier 1 focus to their
    capsule label, and still select the option on click in both top-bar and
    `controls="rail"`, while presets sit senior to `<aside>` in both layouts."""
    rail = ' controls="rail"' if controls == "rail" else ""
    source = leaf_page(
        "Option gloss",
        f"""<lf-group id="gloss-q" label="Pick a style">
<lf-playground id="gloss-pg"{rail}>
  <aside>
    <fieldset id="style">
      <legend>Style</legend>
      <label id="style-a"><input type="radio" name="style" value="a" checked /> Quiet <small>Subtle border, zero fill.</small></label>
      <label id="style-b"><input type="radio" name="style" value="b" /> Bold <small>Accent border and wash.</small></label>
    </fieldset>
  </aside>
  <lf-playground-preset id="preset-bold" label="Bold preset">
    <lf-playground-setting for="style" value="b"></lf-playground-setting>
  </lf-playground-preset>
  <p>Intro</p>
  <div>Preview</div>
  <lf-playground-output>Use <output for="style"></output>.</lf-playground-output>
</lf-playground></lf-group>""",
    )
    page = open_page(clocked(browser), serve(source))
    resized(page, 1280, 720)
    # Multi-element stages in both layouts keep height tight to content (no phantom grid
    # row-gaps across `grid-row: 1 / span 100` in rail mode).
    pg_box = page.locator("#gloss-pg").bounding_box()
    assert pg_box["height"] < 500, pg_box
    presets_box = page.locator("#gloss-pg header.lf-playground-presets").bounding_box()
    aside_box = page.locator("#gloss-pg aside").bounding_box()
    assert presets_box["y"] + presets_box["height"] <= aside_box["y"] + 1, (
        presets_box,
        aside_box,
    )
    bold = page.locator("#style-b")
    page.locator("#preset-bold button").hover()
    expect(bold.locator("input")).to_have_attribute("data-lf-playground-aimed", "")
    assert (
        bold.evaluate("el => getComputedStyle(el, '::before').borderTopStyle")
        == "dashed"
    )
    page.mouse.move(0, 0)
    expect(bold.locator("input")).not_to_have_attribute("data-lf-playground-aimed", "")
    tip = page.locator(PREVIEW)
    expect(bold.locator("small")).to_have_css("clip-path", "inset(50%)")
    expect(page.locator("#style")).to_have_css("gap", "0px")
    expect(bold.locator("input")).to_have_css("opacity", "0")
    expect(
        page.get_by_role("radio", name="Bold Accent border and wash.")
    ).to_have_count(1)
    bold.hover()
    dwelt(page)
    expect(tip).to_have_text("Accent border and wash.")
    bold.click()
    expect(bold.locator("input")).to_be_checked()
    expect(tip).to_have_count(0)


def test_fieldset_lf_radio_group_draws_capsules_outside_control_bars(browser, serve):
    """Kernel `fieldset.lf-radio-group` draws native radio capsules with zero shift and
    delegated keyboard focus on `<label>` anywhere on a page (including inside a
    playground stage), while a plain `<fieldset>` keeps native radio marks."""
    source = leaf_page(
        "Kernel radio capsules",
        """<h1>Kernel radio capsules</h1>
<fieldset id="standalone" class="lf-radio-group">
  <legend>Palette</legend>
  <label id="pal-light"><input type="radio" name="palette" value="light" checked> Light</label>
  <label id="pal-dark"><input type="radio" name="palette" value="dark"> Dark</label>
</fieldset>
<lf-playground id="stage-pg" explore>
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
</lf-playground>""",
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


def test_top_bar_workspace_playground_with_aside_keeps_stage_height(browser, serve):
    """A top-bar `<lf-playground>` with `<aside>` and a single stage inside
    `.layout-workspace` (`--lf-full-height: 1`) gives the stage a bounded `1fr` track so
    `contain: size` never collapses it to 0px."""
    rows = "".join(f"<p>Stage item {i}</p>" for i in range(40))
    source = leaf_page(
        "Workspace top-bar playground",
        f"""<header><h1>Workspace top-bar</h1></header>
<lf-group id="ws-ask" label="Pick a density">
  <h2>Pick a density</h2>
  <lf-playground id="ws-pg" submit-label="Apply density">
    <aside>
      <fieldset id="ws-dens">
        <legend>Density</legend>
        <label><input type="radio" name="density" value="cozy" checked> Cozy</label>
        <label><input type="radio" name="density" value="compact"> Compact</label>
      </fieldset>
    </aside>
    <form method="dialog">
      <fieldset id="ws-scene">
        <legend>Theme</legend>
        <label><input type="radio" name="scene" value="light" checked> Light</label>
        <label><input type="radio" name="scene" value="dark"> Dark</label>
      </fieldset>
    </form>
    <div id="ws-stage">{rows}</div>
    <lf-playground-output>Use <output for="density"></output>.</lf-playground-output>
  </lf-playground>
</lf-group>""",
        layout="workspace",
    )
    page = open_page(browser, serve(source))
    resized(page, 1280, 720)
    stage = page.locator("#ws-stage")
    aside = page.locator("#ws-pg .lf-playground-controls > aside")
    footer = page.locator(
        "#ws-pg .lf-playground-controls > footer.lf-playground-actions"
    )
    stage_box = stage.bounding_box()
    aside_box = aside.bounding_box()
    footer_box = footer.bounding_box()
    assert stage_box["height"] >= 250, stage_box
    assert abs(aside_box["y"] - footer_box["y"]) <= 1, (aside_box, footer_box)
    assert stage_box["y"] >= aside_box["y"] + aside_box["height"] - 1, (
        stage_box,
        aside_box,
    )
    assert stage.evaluate("el => el.scrollHeight > el.clientHeight")


def test_narrow_rail_keeps_flex_items_compact_and_seats_submit_above_actions(
    browser, serve
):
    """In a narrow `controls="rail"` deck, `<aside>` lays out as a grid so
    an author child with `flex: 1 0 100%` keeps its natural height without overflow, and
    the footer places a full-width Submit above Reset and Show instruction — keeping
    longer labels untruncated at rest and seating `[1]` inside Submit's trailing edge."""
    source = leaf_page(
        "Narrow rail layout",
        """<lf-group id="rail-ask" label="Tune alerts">
  <h1>Tune alerts</h1>
  <lf-playground id="rail-pg" controls="rail" submit-label="Apply alert thresholds">
    <aside>
      <label id="rail-count">Events
        <input type="range" name="count" min="1" max="4" value="2" />
      </label>
      <div id="rail-summary" style="flex: 1 0 100%; padding: 8px 10px">Summary: 2 events</div>
    </aside>
    <div id="rail-stage"><p>Live alert preview.</p></div>
    <lf-playground-output>Apply <output for="count"></output> events.</lf-playground-output>
  </lf-playground>
</lf-group>""",
        layout="workspace",
    )
    page = open_page(browser, serve(source))
    resized(page, 900, 600)
    pg = page.locator("#rail-pg")

    # At rest (no `[1]` badge), a longer 3-word submit label renders untruncated.
    rest = pg.evaluate("""pg => {
      const label = pg.querySelector('.lf-playground-submit > :first-child');
      return {scrollW: label.scrollWidth, clientW: label.clientWidth};
    }""")
    assert rest["scrollW"] <= rest["clientW"] + 1, rest

    digit = pg.locator('[data-lf-key-for="playground.choose"]')
    page.keyboard.press("m")
    expect(digit).to_have_text("1")
    expect(digit).to_be_visible()

    reading = pg.evaluate("""pg => {
      const aside = pg.querySelector(':scope > .lf-playground-controls > aside');
      const footer = pg.querySelector(':scope > .lf-playground-controls > footer.lf-playground-actions');
      const submit = footer.querySelector(':scope > .lf-playground-submit');
      const label = submit.querySelector(':scope > :first-child');
      const badge = submit.querySelector(':scope > .lf-key-badge').getBoundingClientRect();
      const s = submit.getBoundingClientRect();
      const r = footer.querySelector(':scope > .lf-playground-reset').getBoundingClientRect();
      const v = footer.querySelector(':scope > .lf-playground-reveal').getBoundingClientRect();
      const fs = getComputedStyle(footer);
      return {
        summaryH: pg.querySelector('#rail-summary').getBoundingClientRect().height,
        asideOverflow: aside.scrollHeight - aside.clientHeight,
        submitWidthDelta: Math.abs(
          s.width - (footer.clientWidth - parseFloat(fs.paddingLeft) - parseFloat(fs.paddingRight)),
        ),
        submitAboveIcons: s.bottom <= Math.min(r.top, v.top) - 1,
        iconsRowOrder: Math.abs(r.top - v.top) <= 1 && r.right <= v.left - 1,
        badgeInsideSubmit:
          badge.left > s.left + 1 && badge.right < s.right - 1
          && badge.top > s.top + 1 && badge.bottom < s.bottom - 1,
        labelClearsBadge: label.getBoundingClientRect().right <= badge.left - 1,
        labelFits: label.scrollWidth <= label.clientWidth + 1,
      };
    }""")
    assert reading["summaryH"] < 80 and reading["asideOverflow"] <= 1, reading
    assert reading["submitWidthDelta"] <= 1.5, reading
    assert reading["submitAboveIcons"] and reading["iconsRowOrder"], reading
    assert (
        reading["badgeInsideSubmit"]
        and reading["labelClearsBadge"]
        and reading["labelFits"]
    ), reading


def test_playground_submit_seats_key_badge_inside_without_shifting(browser, serve):
    """Outside a narrow rail, both a wide top-bar deck and a no-aside inline footer seat
    Submit's `[1]` key badge inside Submit's trailing edge without moving Submit or
    adjacent Reset when `m` reveals the badge."""
    source = leaf_page(
        "Submit key badge",
        """
<lf-group id="deck-q" label="Deck">
  <lf-playground id="deck-pg" data-width="wide" submit-label="Apply these settings">
    <aside><label id="deck-n">Limit <input type="number" name="limit" value="10" /></label></aside>
    <p>Stage</p>
    <lf-playground-output>Use <output for="limit"></output>.</lf-playground-output>
  </lf-playground>
</lf-group>
<lf-group id="inline-q" label="Inline">
  <lf-playground id="inline-pg" submit-label="Use this timing">
    <label id="inline-n"><input type="checkbox" name="fast" /> Fast</label>
    <lf-playground-output>Fast: <output for="fast"></output>.</lf-playground-output>
  </lf-playground>
</lf-group>""",
    )
    page = open_page(browser, serve(source))
    resized(page, 1280, 800)
    measure = """pg => {
      const box = (sel) => {
        const r = pg.querySelector(sel).getBoundingClientRect();
        return {x: r.left, top: r.top + scrollY, w: r.width, h: r.height};
      };
      return {submit: box('.lf-playground-submit'), reset: box('.lf-playground-reset')};
    }"""
    for pg_id in ("deck-pg", "inline-pg"):
        pg = page.locator(f"#{pg_id}")
        badge = pg.locator('[data-lf-key-for="playground.choose"]')
        expect(badge).to_be_hidden()
        before = pg.evaluate(measure)
        page.keyboard.press("m")
        expect(badge).to_have_text("1")
        after = pg.evaluate(measure)
        assert after["submit"] == pytest.approx(before["submit"], abs=0.5), (
            pg_id,
            before,
            after,
        )
        assert after["reset"] == pytest.approx(before["reset"], abs=0.5), (
            pg_id,
            before,
            after,
        )
        fit = pg.evaluate("""pg => {
          const s = pg.querySelector('.lf-playground-submit').getBoundingClientRect();
          const b = pg.querySelector('[data-lf-key-for="playground.choose"]').getBoundingClientRect();
          const l = pg.querySelector('.lf-playground-submit > :first-child').getBoundingClientRect();
          return {
            inside: b.left > s.left + 1 && b.right < s.right - 1 && b.top > s.top + 1 && b.bottom < s.bottom - 1,
            gap: b.left - l.right,
          };
        }""")
        assert fit["inside"] and fit["gap"] >= 3.5, (pg_id, fit)


def test_playground_distinguishes_edited_recorded_choice_and_reverts_or_updates(
    browser, serve
):
    """Editing controls after submitting keeps live tuning active while marking the
    playground `data-lf-playground-edited`, relabeling Submit to `Update choice`, and
    seating a keyboard-accessible `Revert` button inline on the existing actions row so
    the controls deck height stays constant across wide and medium widths."""
    source = leaf_page(
        "Edited recorded choice",
        """<style>
  #wide-pg .preview { border-radius: calc(var(--lf-playground-field-radius) * 1px); }
</style>
<lf-group id="wide-ask" label="Pick a card style">
  <h2>Pick a card style</h2>
  <lf-playground id="wide-pg" submit-label="Use this style">
    <aside>
      <label id="wide-radius">Radius
        <input type="range" name="radius" min="0" max="24" value="8" />
      </label>
      <fieldset id="wide-tone">
        <legend>Tone</legend>
        <label id="wide-quiet"><input type="radio" name="tone" value="quiet" checked /> Quiet</label>
        <label id="wide-bold"><input type="radio" name="tone" value="bold" /> Bold</label>
      </fieldset>
    </aside>
    <div id="wide-preview" class="preview">Live preview</div>
    <lf-playground-output>Use <output for="tone"></output> tone with <output for="radius"></output>px radius.</lf-playground-output>
  </lf-playground>
</lf-group>""",
    )
    page = open_page(browser, serve(source))
    resized(page, 1280, 800)
    pg = page.locator("#wide-pg")
    submit = pg.locator(".lf-playground-submit")
    controls = pg.locator(":scope > .lf-playground-controls")
    preview = page.locator("#wide-preview")
    revert = pg.get_by_role("button", name="Revert", exact=True)

    def assert_state(label, *, chosen=False, edited=False):
        expect(submit).to_have_accessible_name(label)
        if chosen:
            expect(pg).to_have_attribute("data-lf-playground-chosen", "")
        else:
            expect(pg).not_to_have_attribute("data-lf-playground-chosen")
        if edited:
            expect(pg).to_have_attribute("data-lf-playground-edited", "")
            expect(revert).to_be_visible()
        else:
            expect(pg).not_to_have_attribute("data-lf-playground-edited")
            expect(revert).to_have_count(0)

    # 1. Initial unsubmitted state.
    assert_state("Use this style")

    # 2. Tune away from defaults and submit -> clean recorded state.
    pg.locator("#wide-bold").click()
    pg.locator('input[name="radius"]').fill("16")
    with sending(page, "initial playground choice"):
        submit.click()
    assert_state("Undo choice", chosen=True)
    expect(preview).to_have_css("border-radius", "16px")

    aside_w = pg.locator(":scope > .lf-playground-controls > aside").bounding_box()[
        "width"
    ]
    controls_h = controls.bounding_box()["height"]
    submit_w = submit.bounding_box()["width"]

    # 3. Edit after submit -> live preview updates, edited state & inline Revert appear,
    #    and both deck height and column widths stay fixed (no vertical or horizontal shift).
    pg.locator('input[name="radius"]').fill("22")
    pg.locator("#wide-quiet").click()
    round_trip(page)
    expect(preview).to_have_css("border-radius", "22px")
    assert_state("Update choice", edited=True)
    assert (
        abs(
            pg.locator(":scope > .lf-playground-controls > aside").bounding_box()[
                "width"
            ]
            - aside_w
        )
        <= 0.5
    )
    assert abs(controls.bounding_box()["height"] - controls_h) <= 0.5
    assert abs(submit.bounding_box()["width"] - submit_w) <= 0.5

    # Reload keeps the edited working values and the edited-from-recorded state.
    page.reload()
    wait_until_ready(page)
    expect(preview).to_have_css("border-radius", "22px")
    assert_state("Update choice", edited=True)

    # 4. Keyboard Revert restores the recorded choice, records a tune back, and lands focus on Submit.
    tab_onto(revert)
    with sending(page, "revert playground to recorded choice"):
        page.keyboard.press("Enter")
    expect(preview).to_have_css("border-radius", "16px")
    expect(pg.locator("#wide-bold input")).to_be_checked()
    assert_state("Undo choice", chosen=True)
    assert abs(controls.bounding_box()["height"] - controls_h) <= 0.5
    expect(submit).to_be_focused()
    assert events_model.read_events(serve.page_dir)[-1]["detail"]["values"] == {
        "radius": 16,
        "tone": "bold",
    }

    # 5. Reset returns to authored defaults (8px / quiet), entering edited state so
    #    Revert still recovers the recorded choice (16px / bold), without shifting deck height
    #    on wide, narrow, or 412px touch decks even with a long submit label.
    resized(page, 500, 800)
    medium_h = controls.bounding_box()["height"]
    with sending(page, "reset playground to authored defaults"):
        pg.get_by_role("button", name="Reset", exact=True).click()
    expect(preview).to_have_css("border-radius", "8px")
    expect(pg.locator("#wide-quiet input")).to_be_checked()
    assert_state("Update choice", edited=True)
    assert abs(controls.bounding_box()["height"] - medium_h) <= 0.5

    # 6. Pressing shortcut `1` in edited state commits "Update choice" and returns to clean recorded state.
    resized(page, 1280, 800)
    pg.locator('input[name="radius"]').fill("4")
    with sending(page, "update playground choice via shortcut"):
        page.keyboard.press("1")
    expect(preview).to_have_css("border-radius", "4px")
    assert_state("Undo choice", chosen=True)
    latest = actions(serve.page_dir)[-1]
    assert latest["detail"]["values"] == {"radius": 4, "tone": "quiet"}


def test_long_submit_label_and_pending_refusal_hold_steady_and_keep_words(
    browser, serve
):
    """At intermediate phone width (`412x844`) with a long `submit-label`, the two-row
    action grid keeps footer and controls height constant across Submit, Edit, and
    Revert; and clicking Show instruction while a tune POST is pending does not discard
    typed words when that tune is later refused or retry unchanged tunes."""
    source = leaf_page(
        "Intermediate width and pending refusal",
        '<lf-group id="focus-q" label="Pick a focus style">'
        '<lf-playground id="focus-pg" submit-label="Apply these focus settings">'
        "<aside>"
        '<fieldset id="tone"><legend>Tone</legend>'
        '<label id="tone-calm"><input type="radio" name="tone" value="calm" checked> Calm</label>'
        '<label id="tone-bold"><input type="radio" name="tone" value="bold"> Bold</label>'
        "</fieldset>"
        '<label>Title <input type="text" name="title" value="Checkout deployed"></label>'
        "</aside>"
        '<div id="stage">Preview</div>'
        '<lf-playground-output>Apply <output for="tone"></output> (<output for="title"></output>).</lf-playground-output>'
        "</lf-playground></lf-group>",
    )
    page = open_page(browser, serve(source))
    pg = page.locator("#focus-pg")
    footer = pg.locator(
        ":scope > .lf-playground-controls > footer.lf-playground-actions"
    )
    controls = pg.locator(":scope > .lf-playground-controls")
    submit = pg.locator(".lf-playground-submit")
    reveal = pg.locator(".lf-playground-reveal")
    title = pg.locator('input[name="title"]')

    with under_a_finger(page):
        resized(page, 412, 844)
        initial_footer_h = footer.bounding_box()["height"]
        initial_controls_h = controls.bounding_box()["height"]
        with sending(page, "submit long-label playground"):
            submit.click()
        expect(submit).to_have_accessible_name("Undo choice")
        assert abs(footer.bounding_box()["height"] - initial_footer_h) <= 0.5
        assert abs(controls.bounding_box()["height"] - initial_controls_h) <= 0.5

        with sending(page, "edit long-label playground"):
            pg.locator("#tone-bold").click()
        expect(pg).to_have_attribute("data-lf-playground-edited", "")
        assert abs(footer.bounding_box()["height"] - initial_footer_h) <= 0.5
        assert abs(controls.bounding_box()["height"] - initial_controls_h) <= 0.5

        with sending(page, "revert long-label playground"):
            pg.get_by_role("button", name="Revert", exact=True).click()
        expect(pg).not_to_have_attribute("data-lf-playground-edited")
        assert abs(footer.bounding_box()["height"] - initial_footer_h) <= 0.5
        assert abs(controls.bounding_box()["height"] - initial_controls_h) <= 0.5

    # Hold a tune POST pending, click Show instruction, then refuse the tune:
    # the typed title must remain intact and later clicks must not resend unchanged tunes.
    resized(page, 1280, 800)
    held = []
    tune_posts = []

    def hold_tune(route):
        payload = route.request.post_data_json or {}
        if payload.get("verb") == "tune":
            tune_posts.append(payload)
            held.append((route, payload))
            return
        route.continue_()

    page.route("**/api/event", hold_tune)
    try:
        with page.expect_request(
            lambda r: (
                r.method == "POST"
                and r.url.endswith("/api/event")
                and (r.post_data_json or {}).get("verb") == "tune"
            )
        ):
            title.fill("Keep this title")
            title.press("Tab")
        assert len(held) == 1, tune_posts

        # Intervening click on Show instruction while tune is in flight.
        reveal.click()
        expect(pg.locator(".lf-playground-instruction")).to_be_visible()

        # Now refuse the in-flight tune with Leaf's standard 200 final rejection.
        from leaf.base.refusals import Refused
        from leaf.serving.event_endpoint import event_rejection

        route, payload = held.pop(0)
        route.fulfill(
            status=200,
            json=event_rejection(payload, Refused("read-only test"))[1],
        )
        page.keyboard.press("Escape")
        expect(pg.locator(".lf-playground-instruction")).not_to_be_visible()
        expect(title).to_have_value("Keep this title")

        # Opening Show instruction twice more must not resend the refused tune.
        reveal.click()
        expect(pg.locator(".lf-playground-instruction")).to_be_visible()
        page.keyboard.press("Escape")
        expect(pg.locator(".lf-playground-instruction")).not_to_be_visible()
        reveal.click()
        expect(pg.locator(".lf-playground-instruction")).to_be_visible()
        page.keyboard.press("Escape")
        expect(pg.locator(".lf-playground-instruction")).not_to_be_visible()
        round_trip(page)
        assert len(tune_posts) == 1, tune_posts
        expect(title).to_have_value("Keep this title")
    finally:
        page.unroute("**/api/event", hold_tune)


def test_edited_recorded_choice_fits_narrow_rail_and_clears_finger_reaches(
    browser, serve
):
    """In a narrow `controls="rail"` workspace (`900x600`), inline Revert shares row 2
    with Reset/Reveal without growing the footer height and stays clear of the folded
    panel's Leaf icon; under a finger (`360x844`) Revert's 44px reach stays clear of
    adjacent footer buttons."""
    page = open_page(browser, serve(named_source("notification-playground")))
    resized(page, 900, 600)
    pg = page.locator("#notification-playground")
    submit = pg.locator(".lf-playground-submit")
    footer = pg.locator(
        ":scope > .lf-playground-controls > footer.lf-playground-actions"
    )
    with sending(page, "record rail choice"):
        submit.click()
    expect(submit).to_have_accessible_name("Undo choice")
    footer_h = footer.bounding_box()["height"]
    submit_top = submit.bounding_box()["y"]

    with sending(page, "edit rail tone after choice"):
        pg.locator("#tone-urgent").click()
    expect(pg).to_have_attribute("data-lf-playground-edited", "")
    expect(submit).to_have_accessible_name("Update choice")
    revert = pg.get_by_role("button", name="Revert", exact=True)
    expect(revert).to_be_visible()
    assert abs(footer.bounding_box()["height"] - footer_h) <= 0.5
    assert abs(submit.bounding_box()["y"] - submit_top) <= 0.5

    geometry = pg.evaluate("""pg => {
      const footer = pg.querySelector(':scope > .lf-playground-controls > footer.lf-playground-actions');
      const s = footer.querySelector(':scope > .lf-playground-submit').getBoundingClientRect();
      const rv = footer.querySelector(':scope > .lf-playground-revert').getBoundingClientRect();
      const r = footer.querySelector(':scope > .lf-playground-reset').getBoundingClientRect();
      const v = footer.querySelector(':scope > .lf-playground-reveal').getBoundingClientRect();
      const leaf = document.querySelector('.lf-floating-panel').getBoundingClientRect();
      const overlaps = (a, b) =>
        a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      return {
        submitAboveRow2: s.bottom <= Math.min(r.top, v.top, rv.top) - 1,
        sameRow:
          Math.abs(r.top - v.top) <= 2 &&
          Math.abs((r.top + r.bottom) / 2 - (rv.top + rv.bottom) / 2) <= 2,
        rowOrder: r.right <= v.left - 1 && v.right <= rv.left - 1,
        revertClearsLeaf: !overlaps(rv, leaf),
      };
    }""")
    assert all(geometry.values()), geometry

    # Under a coarse phone pointer (`360x844`), Revert's 44px touch reach clears
    # Submit above it and Reset/Reveal beside it.
    selectors = aim_selectors()
    with under_a_finger(page):
        resized(page, 360, 844)
        measured = aims.floored_aims.all(
            page.locator("lf-playground"),
            {"selectors": selectors, "deadline": SERVED_TIMEOUT_MS},
        )
        assert measured["floor"] == 44
        assert measured["short"] == [], measured["short"]


def test_narrow_rail_column_flex_aside_scrolls_vertically_without_wrapping(
    browser, serve
):
    """In a narrow `controls="rail"` workspace (`900x600`), an author `<aside>` styled
    with `display: flex; flex-direction: column;` stays flush to the rail's start edge
    and scrolls vertically when overflowing rather than wrapping into a second clipped
    column or right-aligning controls."""
    source = leaf_page(
        "Narrow rail column flex",
        """<style>
  #controls-rail {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  #rail-summary {
    min-block-size: 24rem;
  }
</style>
<lf-group id="rail-flex-ask" label="Tune notification">
  <h1>Tune notification</h1>
  <lf-playground id="rail-flex-pg" controls="rail" submit-label="Use these settings">
    <aside id="controls-rail">
      <label id="rf-title">Heading
        <input type="text" name="title" value="Release 4.2" />
      </label>
      <label id="rf-compact"><input type="checkbox" name="compact" /> Compact</label>
      <div id="rail-summary">Summary</div>
    </aside>
    <div id="rf-stage"><p>Live notification preview.</p></div>
    <lf-playground-output>Title <output for="title"></output>.</lf-playground-output>
  </lf-playground>
</lf-group>""",
        layout="workspace",
    )
    page = open_page(browser, serve(source))
    resized(page, 900, 600)

    reading = page.locator("#rail-flex-pg").evaluate("""pg => {
      const aside = pg.querySelector(':scope > .lf-playground-controls > aside');
      const asideRect = aside.getBoundingClientRect();
      const contentLeft = asideRect.left + parseFloat(getComputedStyle(aside).paddingLeft);
      return {
        scrollWidth: aside.scrollWidth,
        clientWidth: aside.clientWidth,
        scrollHeight: aside.scrollHeight,
        clientHeight: aside.clientHeight,
        contentLeft,
        asideRight: asideRect.right,
        children: [...aside.children].map(child => {
          const rect = child.getBoundingClientRect();
          return {id: child.id, left: rect.left, right: rect.right};
        }),
      };
    }""")
    assert reading["scrollHeight"] > reading["clientHeight"], reading
    assert reading["scrollWidth"] <= reading["clientWidth"] + 1, reading
    for child in reading["children"]:
        assert abs(child["left"] - reading["contentLeft"]) <= 1, (child, reading)
        assert child["right"] <= reading["asideRight"] + 1, (child, reading)


def test_stacked_rail_keeps_row_gaps_and_centers_short_touch_capsules(browser, serve):
    """Below `44rem`, a stacked `controls="rail"` playground separates its deck, Scene
    bar, and stage with `row-gap` without adding a top margin; at `>= 44rem` it returns
    to single margins without doubling gaps. A neutral Scene radio thumb stays distinct
    from its track, and under a coarse pointer a short radio capsule centers its label
    inside its 44 px tap target, and an option whose explanation shows inline stands no
    taller than the one beside it. A phone's slider is as wide as the deck."""
    source = leaf_page(
        "Stacked rail spacing",
        """<lf-group id="rail-gap-ask" label="Tune notice">
  <lf-playground id="rail-gap-pg" controls="rail" data-width="available">
    <aside>
      <fieldset id="radius-field">
        <legend>Radius</legend>
        <label id="r-8"><input type="radio" name="radius" value="8" checked /><span>8</span></label>
        <label id="r-16"><input type="radio" name="radius" value="16" /><span>16</span></label>
      </fieldset>
      <fieldset id="edge-field">
        <legend>Edge</legend>
        <label id="e-none"><input type="radio" name="edge" value="none" checked /><span>None</span></label>
        <label id="e-rule"><input type="radio" name="edge" value="rule" /><span>Rule</span> <small>1px</small></label>
      </fieldset>
      <label id="gap-field">Gap <input type="range" name="gap" min="0" max="24" value="8" /></label>
    </aside>
    <form method="dialog" id="scene-bar">
      <fieldset id="scene-field">
        <legend>Theme</legend>
        <label><input type="radio" name="scene" value="light" checked /><span>Light</span></label>
      </fieldset>
    </form>
    <div id="stage-a"><p>Stage A</p></div>
    <div id="stage-b"><p>Stage B</p></div>
    <lf-playground-output>Use radius <output for="radius"></output>.</lf-playground-output>
  </lf-playground>
</lf-group>""",
    )
    page = open_page(browser, serve(source))
    resized(page, 390, 844)
    pg = page.locator("#rail-gap-pg")

    stacked = pg.evaluate("""pg => {
      const gap = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--lf-sp-3'));
      const b = s => pg.querySelector(s).getBoundingClientRect();
      const pr = pg.getBoundingClientRect();
      const c = b(':scope > .lf-playground-controls');
      const f = b('#scene-bar');
      const a = b('#stage-a');
      const sb = b('#stage-b');
      const sceneLbl = pg.querySelector('#scene-field label');
      const sceneThumbBg = getComputedStyle(sceneLbl, '::before').backgroundColor;
      const sceneTrackBg = getComputedStyle(sceneLbl).backgroundColor;
      return { gap, top: c.top - pr.top, cToF: f.top - c.bottom, fToA: a.top - f.bottom, aToB: sb.top - a.bottom, sceneThumbBg, sceneTrackBg };
    }""")
    assert stacked["gap"] > 0, stacked
    assert stacked["sceneThumbBg"] != stacked["sceneTrackBg"], stacked
    assert stacked["top"] == pytest.approx(0, abs=1), stacked
    assert stacked["cToF"] == pytest.approx(stacked["gap"], abs=1), stacked
    assert stacked["fToA"] == pytest.approx(stacked["gap"], abs=1), stacked
    assert stacked["aToB"] == pytest.approx(stacked["gap"], abs=1), stacked

    # At >= 44rem, two-column rail layout swaps back to margins with no doubled gap.
    resized(page, 900, 600)
    wide = pg.evaluate("""pg => {
      const b = s => pg.querySelector(s).getBoundingClientRect();
      const f = b('#scene-bar');
      const a = b('#stage-a');
      const sb = b('#stage-b');
      const c = b(':scope > .lf-playground-controls');
      return { fToA: a.top - f.bottom, fToC: c.top - f.bottom, aToB: sb.top - a.bottom, beside: c.left >= a.right - 1 };
    }""")
    assert wide["beside"], wide
    assert wide["fToA"] == pytest.approx(stacked["gap"], abs=1), wide
    assert wide["fToC"] == pytest.approx(stacked["gap"], abs=1), wide
    assert wide["aToB"] == pytest.approx(stacked["gap"], abs=1), wide

    # Under a coarse pointer, a narrow capsule centers its digit horizontally.
    with under_a_finger(page):
        resized(page, 390, 844)
        touch = pg.evaluate("""pg => {
          const r8 = pg.querySelector('#r-8');
          const r8Span = r8.querySelector('span').getBoundingClientRect();
          const r8Box = r8.getBoundingClientRect();
          const box = s => pg.querySelector(s).getBoundingClientRect();
          const aside = pg.querySelector('aside');
          const style = getComputedStyle(aside);
          return {
            none: [box('#e-none').top, box('#e-none').bottom],
            rule: [box('#e-rule').top, box('#e-rule').bottom],
            slider: box('#gap-field input').width,
            room: aside.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
            r8Width: r8Box.width,
            r8LeftPad: r8Span.left - r8Box.left,
            r8RightPad: r8Box.right - r8Span.right,
          };
        }""")
        assert touch["r8Width"] >= 44, touch
        assert touch["r8LeftPad"] == pytest.approx(touch["r8RightPad"], abs=1.5), touch
        assert touch["none"] == pytest.approx(touch["rule"], abs=0.5), touch
        assert touch["slider"] == pytest.approx(touch["room"], abs=1), touch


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
