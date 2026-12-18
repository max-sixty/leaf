"""A widget's keys, end to end: where they work, what a nearer or outer scope keeps,
an unavailable command and its sibling, a question's answers by digit, and the targets
offered native controls get."""

import re

import pytest
from in_page import keyboard
from playwright.sync_api import expect
from render_cases_interaction import KEYBOARD_HINT_REGISTRY
from render_cases_navigation import go_to_address
from render_harness import available_commands, leaf_page, open_page

from leaf.source.render_probes import rendered

pytestmark = pytest.mark.shifts_unsurveyed


# A widget that asks a question with twelve answers, each a button: the first nine answer
# by their digit wherever the user is in the question, the tenth by F10, the eleventh by
# no key, and the twelfth by F12 where the widget's own keys stand. Replace answers swaps
# them for one answer by 2.
CONTEXT_COMMAND_MODULE = """\
import { Html, Schema, UiSchema } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps, withKeys, drawRoot } from '/runtime/effect-widget.js';
import { offerAttributes } from '/runtime/lib/controls.js';

const Message = UiSchema.TaggedEnum({
  Applied: { action: Schema.String },
  Replaced: {},
});
const ACTIONS = Array.from({ length: 12 }, (_, at) => at + 1);

const ContextCommandProbe = Html.component({
  name: 'ContextCommandProbe',
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ output: Schema.String, replaced: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ output: 'No action', replaced: false }),
  update: {
    Applied: ($, { action }) => $.evolve({ output: `${action} applied` }),
    Replaced: ($) => $.evolve({ replaced: true }),
  },
  view: (h, model) =>
    drawRoot(h, (root) => root.children(withKeys(
      h,
      {
        title: 'In explicit actions',
        rows: model.replaced
          ? [{ id: 'probe.replacement', title: 'Replacement', decision: true,
              contextKeys: ['2'], message: Message.Applied({ action: 'Replacement' }) }]
          : ACTIONS.map((index) => ({
              id: `probe.action-${index}`,
              title: `Action ${index}`,
              decision: true,
              ...(index <= 9 && { contextKeys: [String(index)] }),
              ...(index === 10 && { contextKeys: ['F10'] }),
              ...(index === 12 && { keys: ['F12'] }),
              message: Message.Applied({ action: `Action ${index}` }),
            })),
      },
      (keys) =>
        keys.scope(h.div.style({ display: 'contents' })).children(
          ...ACTIONS.map((index) =>
            h.button
              .attrs(offerAttributes('button', ''))
              .on('click', Message.Applied({ action: `Action ${index}` }))
              .children(`Action ${index}`),
          ),
          h.output.attrs(offerAttributes('output', '')).children(model.output),
          h.button
            .attrs(offerAttributes('button', ''))
            .on('click', Message.Replaced())
            .children('Replace answers'),
        ),
    ))),
});

export default defineWidget('lf-keyboard-probe', ContextCommandProbe);
"""


def _keyboard_probe_module(*, decision: bool) -> str:
    """A widget with an Apply button whose command a key runs, by `1` and `x` of its own,
    or, as the answer to its question (`decision`), by `1` wherever the user is in the
    question; a Quiet button by `q`, with no badge; a practice text box; and buttons that
    disable Apply and withdraw its command while Apply stays enabled. Apply's badge shows
    the key that runs it now."""
    apply_keys = (
        "decision: true, contextKeys: ['1']" if decision else "keys: ['1', 'x']"
    )
    return f"""\
import {{ Html, Schema, UiSchema }} from '/vendor/effect-ui.js';
import {{ defineWidget, drawRoot, widgetProps, withKeys }} from '/runtime/effect-widget.js';
import {{ offerAttributes }} from '/runtime/lib/controls.js';

const Message = UiSchema.TaggedEnum({{
  Applied: {{}},
  ToggledDisabled: {{}},
  ToggledAllowed: {{}},
  QuietApplied: {{}},
}});

const KeyboardProbe = Html.component({{
  name: 'lf-keyboard-probe',
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({{
    count: Schema.Number,
    allowed: Schema.Boolean,
    disabled: Schema.Boolean,
    quietLabel: Schema.String,
  }}),
  message: Message,
}}).make({{
  init: () => ({{ count: 0, allowed: true, disabled: false, quietLabel: 'Quiet action' }}),
  update: {{
    Applied: ($) => $.evolve({{ count: $.model.count + 1 }}),
    ToggledDisabled: ($) => $.evolve({{ disabled: !$.model.disabled }}),
    ToggledAllowed: ($) => $.evolve({{ allowed: !$.model.allowed }}),
    QuietApplied: ($) => $.evolve({{ quietLabel: 'Quiet action applied' }}),
  }},
  view: (h, model) =>
    drawRoot(h, (root) => root.children(withKeys(
      h,
      {{
        title: 'In the command probe',
        rows: [
          {{ id: 'probe.apply', {apply_keys}, title: 'Apply the operation',
            when: model.allowed && !model.disabled, message: Message.Applied() }},
          {{ id: 'probe.quiet', keys: ['q'], title: 'Activate without an inline hint',
            message: Message.QuietApplied() }},
        ],
      }},
      (keys) =>
        keys.scope(h.div.style({{ display: 'contents' }})).children(
          h.span
            .attrs(offerAttributes('span', ''))
            .style({{ display: 'inline-block', position: 'relative', marginLeft: '24px' }})
            .children(
              keys.badge(h.kbd.style({{ right: 'calc(100% + 4px)', top: '0' }}), 'probe.apply'),
              keys.control(
                h.button
                  .attrs(offerAttributes('button', 'apply-btn'))
                  .attr('disabled', model.disabled ? '' : undefined)
                  .on('click', Message.Applied()),
                'probe.apply',
              ).children('Apply'),
            ),
          h.input.attrs(offerAttributes('input', '')).attr('aria-label', 'Practice note'),
          h.output.attrs(offerAttributes('output', '')).children(String(model.count)),
          h.button
            .attrs(offerAttributes('button', ''))
            .on('click', Message.ToggledDisabled())
            .children('Toggle disabled'),
          h.button
            .attrs(offerAttributes('button', ''))
            .on('click', Message.ToggledAllowed())
            .children('Toggle availability'),
          keys.control(
            h.button
              .attrs(offerAttributes('button', 'quiet-btn'))
              .on('click', Message.QuietApplied()),
            'probe.quiet',
          ).children(model.quietLabel),
        ),
    ))),
}});

export default defineWidget('lf-keyboard-probe', KeyboardProbe);
"""


# Two actions of one widget, by 1 and 2, each a button with its badge; the first's command
# can't run, as its button is disabled.
ROUTE_MODULE = """\
import { Html, Schema, UiSchema } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps, withKeys, drawRoot } from '/runtime/effect-widget.js';
import { offerAttributes } from '/runtime/lib/controls.js';

const Message = UiSchema.TaggedEnum({ Applied: { which: Schema.String } });

const RouteProbe = Html.component({
  name: 'lf-keyboard-probe',
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ output: Schema.String, firstDisabled: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ output: 'No action', firstDisabled: true }),
  update: {
    Applied: ($, { which }) => $.evolve({ output: `${which} applied` }),
  },
  view: (h, model) =>
    drawRoot(h, (root) => root.children(withKeys(
      h,
      {
        title: 'In parameterized actions',
        rows: [
          { id: 'probe.first', keys: ['1'], title: 'Apply the first action',
            when: !model.firstDisabled, message: Message.Applied({ which: 'First' }) },
          { id: 'probe.second', keys: ['2'], title: 'Apply the second action',
            message: Message.Applied({ which: 'Second' }) },
        ],
      },
      (keys) =>
        keys.scope(h.div.style({ display: 'contents' })).children(
          ...[['first', 'First'], ['second', 'Second']].map(([id, word]) =>
            h.span
              .attrs(offerAttributes('span', ''))
              .style({ display: 'inline-block', position: 'relative', marginLeft: '24px' })
              .children(
                keys.badge(
                  h.kbd.class(`${id}-badge`).style({ right: 'calc(100% + 4px)', top: '0' }),
                  `probe.${id}`,
                ),
                keys.control(
                  h.button
                    .attrs(offerAttributes('button', `${id}-btn`))
                    .attr('disabled', id === 'first' && model.firstDisabled ? '' : undefined)
                    .on('click', Message.Applied({ which: word })),
                  `probe.${id}`,
                ).children(`${word} action`),
              ),
          ),
          h.output.attrs(offerAttributes('output', '')).children(model.output),
        ),
    ))),
});

export default defineWidget('lf-keyboard-probe', RouteProbe);
"""


# A page script's own disclosure or link, marked as Leaf marks the controls it builds
# (`offerAttributes`), as a widget's own script would build one after load.
OFFERED = """\
import {offerAttributes} from '/runtime/lib/controls.js';
const offered = (tag, words) => {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(offerAttributes(tag))) node.setAttribute(name, value);
  node.textContent = words;
  return node;
};
"""


@pytest.mark.parametrize("touch", [False, True])
def test_native_disclosure_inherits_the_offered_control_target(browser, serve, touch):
    """A native disclosure gets the same press target without a widget-specific rule."""
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=touch
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Native disclosure",
                """<h1>Comparison</h1>
<details id="comparison"><p>Inspection controls.</p></details>
<details id="wrapped-comparison" style="width: 160px"><p>Wrapped controls.</p></details>
<script type="module">
"""
                + OFFERED
                + """const summary = offered('summary', 'Inspect comparison');
summary.id = 'inspect';
document.querySelector('#comparison').prepend(summary);
const wrapped = offered('summary', 'A long disclosure label that wraps across several lines');
wrapped.id = 'wrapped-inspect';
document.querySelector('#wrapped-comparison').prepend(wrapped);
</script>""",
            )
        ),
        context=context,
    )
    for control_id, detail_id in (
        ("inspect", "comparison"),
        ("wrapped-inspect", "wrapped-comparison"),
    ):
        control = page.locator(f"#{control_id}")
        before = control.bounding_box()
        floor = 44 if touch else 24
        assert min(before["width"], before["height"]) >= floor - 0.5, before
        label_room = control.evaluate(
            """node => {
              const range = document.createRange(); range.selectNodeContents(node);
              const box = node.getBoundingClientRect(), text = range.getBoundingClientRect();
              return {above: text.top-box.top, below: box.bottom-text.bottom,
                      display: getComputedStyle(node).display};
            }"""
        )
        assert abs(label_room["above"] - label_room["below"]) <= 2, label_room
        assert label_room["display"] == "list-item", label_room
        if touch:
            control.tap()
        else:
            control.click()
        expect(page.locator(f"#{detail_id}")).to_have_attribute("open", "")
        assert control.bounding_box() == before
        control.press("Space")
        expect(page.locator(f"#{detail_id}")).not_to_have_attribute("open", "")
        assert control.bounding_box() == before
        control.press("Enter")
        expect(page.locator(f"#{detail_id}")).to_have_attribute("open", "")
        assert control.bounding_box() == before


def test_offered_native_targets_keep_their_navigation_meaning(browser, serve):
    """An offered disclosure or link keeps its native Go-to arrival, not a generic press."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Native routes",
                """<h1>Comparison</h1>
<details id="comparison"><p>Inspection controls.</p></details>
<p id="destination">Destination evidence.</p>
<script type="module">
"""
                + OFFERED
                + """const summary = offered('summary', 'Inspect comparison');
summary.id = 'inspect';
document.querySelector('#comparison').prepend(summary);
const link = offered('a', 'Evidence');
link.id = 'evidence';
link.href = '#destination';
document.querySelector('main').append(link);
</script>""",
            )
        ),
    )
    summary = page.locator("#inspect")
    go_to_address(page, "Fold", "inspect")
    expect(summary).to_be_focused()
    expect(page.locator("#comparison")).to_have_attribute("open", "")
    page.keyboard.press("Enter")
    expect(page.locator("#comparison")).not_to_have_attribute("open", "")
    go_to_address(page, "Link", "evidence")
    expect(page).to_have_url(re.compile(r"#destination$"))


@pytest.mark.parametrize("annotation_mode", ["overlay", "page"])
def test_a_widget_s_keys_work_where_its_scope_stands(browser, serve, annotation_mode):
    """A widget's key works while the user is in the widget, where it keeps the key from
    a scope around it, which still answers outside; `?` lists the outer command only
    where its key works. A text box in the widget keeps the letters typed into it, and
    the badge shows the key that runs the command now, with either annotation
    presentation."""
    source = leaf_page(
        "standalone widget commands",
        '<h1>Standalone command</h1><button id="outside">Outside</button>'
        '<lf-keyboard-probe id="probe"></lf-keyboard-probe>',
    )
    if annotation_mode == "page":
        source = source.replace("<body>", '<body data-annotations="page">')
    page = open_page(
        browser,
        serve(
            source,
            layer_registry=KEYBOARD_HINT_REGISTRY,
            layer_widgets={
                "lf-keyboard-probe.js": _keyboard_probe_module(decision=False)
            },
        ),
    )
    expect(page.locator(".lf-margin-projection")).to_have_count(
        int(annotation_mode == "overlay")
    )
    keyboard.lend_to_window(page)
    page.evaluate(
        """() => {
          window.outer = 0;
          window.__lfKeys(document.querySelector('main'), { title: 'Outside the widget',
            rows: [{ command: 'probe.outer', title: 'Outer digit', keys: ['1'],
              run: () => { window.outer += 1; } }] });
        }"""
    )
    widget = page.locator("#probe")
    result = widget.locator("output")
    badge = widget.locator("kbd")
    page.locator("#outside").focus()
    expect(page.locator("#outside")).to_be_focused()
    rendered(page)
    expect(badge).to_be_hidden()
    page.keyboard.press("1")
    page.wait_for_function("() => window.outer === 1")
    page.keyboard.press("Tab")
    expect(widget.get_by_role("button", name="Apply", exact=True)).to_be_focused()
    page.keyboard.press("1")
    expect(result).to_have_text("1")
    expect(badge).to_be_visible()
    expect(badge).to_have_text("1")
    # The outer command the widget's own `1` takes doesn't work here, so `?` omits it.
    page.keyboard.press("?")
    expect(page.locator(".lf-command-reference")).to_be_visible()
    expect(
        page.locator('.lf-command-reference-command[data-lf-command="probe.outer"]')
    ).to_have_count(0)
    page.keyboard.press("Escape")
    page.keyboard.press("Tab")
    editor = widget.get_by_role("textbox", name="Practice note")
    expect(editor).to_be_focused()
    page.keyboard.type("1x")
    expect(editor).to_have_value("1x")
    expect(result).to_have_text("1")
    expect(badge).to_be_hidden()
    page.locator("#outside").focus()
    rendered(page)
    expect(badge).to_be_hidden()
    assert page.evaluate("() => window.outer") == 1


def test_a_question_s_answer_works_by_its_digit_while_its_command_runs(browser, serve):
    """A widget's answer to its question runs by its digit wherever the user is in the
    question, and only while its command runs: not outside the question, not while
    its button is disabled, nor while the widget says it can't run though the button
    stays enabled. A text box in the widget keeps the digit typed into it. The badge
    shows the digit exactly while it runs the answer, and a pointer press, Enter and
    Space on the button each run it once."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "command hints",
                '<h1>Command hints</h1><button id="outside">Outside the widget</button>'
                '<lf-group id="question" label="Apply the operation?"><h2 id="question-h">Apply the operation?</h2>'
                '<lf-keyboard-probe id="probe" asks></lf-keyboard-probe></lf-group>',
            ),
            layer_registry=KEYBOARD_HINT_REGISTRY,
            layer_widgets={
                "lf-keyboard-probe.js": _keyboard_probe_module(decision=True)
            },
        ),
    )
    widget = page.locator("#probe")
    badge = widget.locator("kbd")
    result = widget.locator("output")
    action = widget.get_by_role("button", name="Apply", exact=True)

    # A badge reveal must leave both the labeled control and its neighbours fixed.
    def control_boxes():
        return widget.locator("button, input").evaluate_all(
            "nodes => nodes.slice(0, 2).map(node => { const b = node.getBoundingClientRect(); "
            "return [b.x, b.y, b.width, b.height]; })"
        )

    page.locator("#outside").focus()
    rendered(page)
    expect(badge).to_be_hidden()
    unfocused_boxes = control_boxes()
    page.keyboard.press("1")
    rendered(page)
    expect(result).to_have_text("0")

    page.keyboard.press("m")
    expect(page.locator("#question")).to_be_focused()
    expect(badge).to_have_text("1")
    expect(badge).to_be_visible()
    assert control_boxes() == unfocused_boxes
    page.keyboard.press("1")
    expect(result).to_have_text("1")

    page.keyboard.press("Tab")
    expect(action).to_be_focused()
    expect(badge).to_be_visible()
    assert set(action.get_attribute("aria-keyshortcuts").split()) == {"1"}
    page.keyboard.press("1")
    expect(result).to_have_text("2")

    page.keyboard.press("Tab")
    editor = widget.get_by_role("textbox", name="Practice note")
    expect(editor).to_be_focused()
    page.keyboard.type("1")
    expect(editor).to_have_value("1")
    expect(result).to_have_text("2")
    expect(badge).to_be_hidden()
    assert control_boxes() == unfocused_boxes

    for toggle in ("Toggle disabled", "Toggle availability"):
        widget.get_by_role("button", name=toggle).click()
        rendered(page)
        if toggle == "Toggle disabled":
            expect(action).to_be_disabled()
        else:
            expect(action).to_be_enabled()
        expect(badge).to_be_hidden()
        page.keyboard.press("1")
        rendered(page)
        expect(result).to_have_text("2")
        widget.get_by_role("button", name=toggle).click()
        expect(badge).to_be_visible()

    expect(badge).to_have_text("1")
    page.keyboard.press("1")
    expect(result).to_have_text("3")
    page.keyboard.press("q")
    expect(widget.get_by_role("button", name="Quiet action applied")).to_be_visible()

    page.locator("#outside").focus()
    rendered(page)
    expect(badge).to_be_hidden()
    page.keyboard.press("1")
    rendered(page)
    expect(result).to_have_text("3")
    assert control_boxes() == unfocused_boxes

    box = action.bounding_box()
    page.mouse.click(box["x"] + 1, box["y"] + box["height"] / 2)
    expect(result).to_have_text("4")
    page.keyboard.press("Enter")
    expect(result).to_have_text("5")
    page.keyboard.press("Space")
    expect(result).to_have_text("6")


def test_an_unavailable_command_keeps_its_key_beside_an_enabled_sibling(browser, serve):
    """A command that can't run, as its button is disabled, keeps its key from the
    scope around the widget, so the key runs nothing, while its sibling's works; its
    badge is hidden and `?` lists neither it nor the outer command its key would
    reach."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "disabled command routes",
                "<h1>Command routes</h1><section><h2>Apply an action</h2>"
                '<lf-keyboard-probe id="probe"></lf-keyboard-probe></section>',
            ),
            layer_registry=KEYBOARD_HINT_REGISTRY,
            layer_widgets={"lf-keyboard-probe.js": ROUTE_MODULE},
        ),
    )
    keyboard.lend_to_window(page)
    page.evaluate(
        """() => {
          window.outer = 0;
          window.__lfKeys(document.querySelector('section'), {
            title: 'Outside parameterized actions',
            rows: [{ command: 'probe.outer', keys: ['1'], title: 'Apply the outer action',
              run: () => { window.outer += 1; } }],
          });
        }"""
    )
    first = page.get_by_role("button", name="First action")
    second = page.get_by_role("button", name="Second action")
    result = page.locator("#probe output")

    second.focus()
    rendered(page)
    expect(first).to_be_disabled()
    expect(page.locator("#probe .first-badge")).to_be_hidden()
    expect(page.locator("#probe .second-badge")).to_have_text("2")
    expect(second).to_have_attribute("aria-keyshortcuts", "2")
    offered = available_commands(page)
    assert offered["probe.second"] == ["2"]
    assert "probe.first" not in offered and "probe.outer" not in offered

    page.keyboard.press("1")
    page.keyboard.press("2")
    expect(result).to_have_text("Second applied")
    assert page.evaluate("() => window.outer") == 0
    page.keyboard.press("?")
    reference = page.locator(".lf-command-reference")
    expect(
        reference.locator(
            '.lf-command-reference-command[data-lf-command="probe.second"]'
        )
    ).to_have_count(1)
    expect(
        reference.locator(
            '.lf-command-reference-command:is([data-lf-command="probe.first"], '
            '[data-lf-command="probe.outer"])'
        )
    ).to_have_count(0)


def test_a_question_s_answers_take_the_digits_and_keys_their_widget_gives(
    browser, serve
):
    """A widget's answers take the keys it gives them and no others: digits to the
    ninth, F10 for the tenth, none for the eleventh, which `?` runs, and the twelfth's
    F12 only where the widget's own keys stand. Answers drawn anew take the old ones'
    keys away with them."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "explicit context commands",
                '<h1>Explicit bindings</h1><lf-group id="question" label="Which action?"><h2 id="question-h">Which action?</h2>'
                '<lf-keyboard-probe id="probe" asks></lf-keyboard-probe></lf-group>',
            ),
            layer_registry=KEYBOARD_HINT_REGISTRY,
            layer_widgets={"lf-keyboard-probe.js": CONTEXT_COMMAND_MODULE},
        ),
    )
    result = page.locator("#probe output")
    page.keyboard.press("m")
    expect(page.locator("#question")).to_be_focused()
    assert available_commands(page)["probe.action-1"] == ["1"]
    page.keyboard.press("9")
    expect(result).to_have_text("Action 9 applied")
    page.keyboard.press("F10")
    expect(result).to_have_text("Action 10 applied")
    page.keyboard.press("F12")
    rendered(page)
    expect(result).to_have_text("Action 10 applied")
    page.keyboard.press("Tab")
    expect(page.get_by_role("button", name="Action 1", exact=True)).to_be_focused()
    page.keyboard.press("F12")
    expect(result).to_have_text("Action 12 applied")
    page.keyboard.press("?")
    unbound = page.locator(
        '.lf-command-reference [role=option][data-lf-command="probe.action-11"]'
    )
    expect(unbound).to_have_count(1)
    expect(unbound).to_contain_text("Action 11")
    unbound.click()
    expect(result).to_have_text("Action 11 applied")

    page.get_by_role("button", name="Replace answers").click()
    page.locator("#question").focus()
    rendered(page)
    page.keyboard.press("1")
    rendered(page)
    expect(result).to_have_text("Action 11 applied")
    page.keyboard.press("2")
    expect(result).to_have_text("Replacement applied")
    assert available_commands(page)["probe.replacement"] == ["2"]
    page.keyboard.press("F10")
    rendered(page)
    expect(result).to_have_text("Replacement applied")


def test_an_answer_by_escape_runs_by_its_key_and_from_the_reference(browser, serve):
    """An answer a widget gives Escape takes Escape's step wherever the user is in its
    question, and `?` lists it and runs it."""
    module = """\
import { Html, Schema, UiSchema } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps, withKeys, drawRoot } from '/runtime/effect-widget.js';
import { offerAttributes } from '/runtime/lib/controls.js';

const Message = UiSchema.TaggedEnum({ Applied: {} });

const EscapeProbe = Html.component({
  name: 'lf-keyboard-probe',
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ count: Schema.Number }),
  message: Message,
}).make({
  init: () => ({ count: 0 }),
  update: { Applied: ($) => $.evolve({ count: $.model.count + 1 }) },
  view: (h, model) =>
    drawRoot(h, (root) => root.children(withKeys(
      h,
      {
        title: 'In escape operation',
        rows: [{ id: 'probe.escape', title: 'Apply operation', decision: true,
          contextKeys: ['Escape'], message: Message.Applied() }],
      },
      (keys) =>
        h.div.style({ display: 'contents' }).children(
          keys.control(
            h.button.attrs(offerAttributes('button', 'apply-btn')).on('click', Message.Applied()),
            'probe.escape',
          ).children('Apply operation'),
          h.output
            .attrs(offerAttributes('output', ''))
            .children(model.count ? `Applied ${model.count}` : 'No action'),
        ),
    ))),
});

export default defineWidget('lf-keyboard-probe', EscapeProbe);
"""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "contextual escape",
                '<h1>Explicit bindings</h1><lf-group id="question" label="Which action?"><h2 id="question-h">Which action?</h2>'
                '<lf-keyboard-probe id="probe" asks></lf-keyboard-probe></lf-group>',
            ),
            layer_registry=KEYBOARD_HINT_REGISTRY,
            layer_widgets={"lf-keyboard-probe.js": module},
        ),
    )
    result = page.locator("#probe output")
    page.keyboard.press("m")
    expect(page.locator("#question")).to_be_focused()
    assert available_commands(page).get("probe.escape") == ["Escape"]
    page.keyboard.press("Escape")
    expect(result).to_have_text("Applied 1")
    page.keyboard.press("?")
    reference_action = page.locator(
        '.lf-command-reference [role=option][data-lf-command="probe.escape"]'
        ".lf-command-reference-command"
    )
    expect(reference_action).to_have_count(1)
    reference_action.click()
    expect(result).to_have_text("Applied 2")
    expect(page.locator("#question")).to_be_focused()
    page.keyboard.press("Tab")
    expect(
        page.locator("#probe").get_by_role("button", name="Apply operation", exact=True)
    ).to_be_focused()
    page.keyboard.press("Escape")
    expect(result).to_have_text("Applied 3")
