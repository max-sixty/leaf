"""Tests scheduled by the measured cost of their boundary."""

import re

import pytest
from browser.controls.test_command_routes import (
    CONTEXT_COMMAND_MODULE,
    KEYBOARD_HINT_REGISTRY,
)
from browser.navigation import offered_routes
from playwright.sync_api import expect
from render_cases_navigation import go_to_address
from render_harness import leaf_page, open_page, put_preview_away

from leaf.source.render_checks import rendered

pytestmark = pytest.mark.shifts_unsurveyed


def _keyboard_hint_module(*, widget_badge: bool) -> str:
    badge_expr = "'.apply-badge'" if widget_badge else "null"
    badge_node = (
        "h.kbd.class('lf-key-badge apply-badge').attr('aria-hidden', 'true')"
        ".style({ right: 'calc(100% + 4px)', top: '0' }),"
        if widget_badge
        else ""
    )
    return f"""\
import {{ Effect, Html, Mount, Queue, Schema, Stream, UiSchema }} from '/vendor/effect-ui.js';
import {{ Contribute, defineWidget, widgetProps }} from '/runtime/effect-widget.js';
import {{ offerAttributes }} from '/runtime/lib/controls.js';

const Message = UiSchema.TaggedEnum({{
  Applied: {{}},
  OuterApplied: {{}},
  ToggledDisabled: {{}},
  ToggledAriaDisabled: {{}},
  ToggledAllowed: {{}},
  ReplacedControl: {{}},
  QuietApplied: {{}},
}});

const OuterScope = Mount.makeStream('OuterScope', {{ args: {{}} }}, (node) =>
  Stream.callback((queue) =>
    Effect.gen(function* () {{
      const main = node.closest('main');
      if (!main) return;
      const {{ setContributedCommands }} = yield* Effect.promise(() => window.__lfCheckApi());
      setContributedCommands(main, {{
        title: 'Outside the widget',
        rows: [{{
          id: 'probe.outer',
          title: 'Outer digit',
          keys: ['1'],
          run: () => Queue.offerUnsafe(queue, Message.OuterApplied()),
        }}],
      }});
      yield* Effect.addFinalizer(() => Effect.sync(() => setContributedCommands(main, null)));
    }}),
  ),
);

const KeyboardProbe = Html.component({{
  name: 'lf-keyboard-probe',
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({{
    count: Schema.Number,
    output: Schema.String,
    allowed: Schema.Boolean,
    disabled: Schema.Boolean,
    ariaRefused: Schema.Boolean,
    seatKey: Schema.Number,
    quietLabel: Schema.String,
  }}),
  message: Message,
}}).make({{
  init: () => ({{
    count: 0,
    output: '0',
    allowed: true,
    disabled: false,
    ariaRefused: false,
    seatKey: 0,
    quietLabel: 'Quiet action',
  }}),
  update: {{
    Applied: ($) => {{
      if ($.model.ariaRefused) return $.model;
      const count = $.model.count + 1;
      return $.evolve({{ count, output: String(count) }});
    }},
    OuterApplied: ($) => $.evolve({{ output: 'Outer applied' }}),
    ToggledDisabled: ($) => $.evolve({{ disabled: !$.model.disabled }}),
    ToggledAriaDisabled: ($) => $.evolve({{ ariaRefused: !$.model.ariaRefused }}),
    ToggledAllowed: ($) => $.evolve({{ allowed: !$.model.allowed }}),
    ReplacedControl: ($) => $.evolve({{ seatKey: $.model.seatKey + 1 }}),
    QuietApplied: ($) => $.evolve({{ quietLabel: 'Quiet action applied' }}),
  }},
  view: (h, model) => {{
    const scope = {{
      title: 'In the command probe',
      rows: [
        {{
          id: 'probe.apply',
          keys: ['x'],
          contextKeys: ['1'],
          control: '.apply-btn',
          bindingBadge: {badge_expr},
          title: 'Apply the operation',
          when: model.allowed,
        }},
        {{
          id: 'probe.quiet',
          keys: ['q'],
          control: '.quiet-btn',
          title: 'Activate without an inline hint',
        }},
      ],
    }};
    const editorScope = {{
      title: 'In the command probe',
      rows: [
        {{
          id: 'probe.apply',
          keys: ['x'],
          contextKeys: ['1'],
          control: () => document.querySelector('#probe .apply-btn'),
          bindingBadge: {
        "() => document.querySelector('#probe .apply-badge')"
        if widget_badge
        else "null"
    },
          title: 'Apply the operation',
          when: model.allowed,
        }},
        {{
          id: 'probe.quiet',
          keys: ['q'],
          control: () => document.querySelector('#probe .quiet-btn'),
          title: 'Activate without an inline hint',
        }},
      ],
    }};
    return h.div
      .style({{ display: 'contents' }})
      .onMount(OuterScope({{}}))
      .onMount(Contribute({{ keys: scope }}))
      .children(
        h.span
          .key(`seat-${{model.seatKey}}`)
          .attrs(offerAttributes('span', ''))
          .style({{ display: 'inline-block', position: 'relative', marginLeft: '24px' }})
          .children(
            {badge_node}
            h.button
              .attrs(offerAttributes('button', 'apply-btn'))
              .attr('disabled', model.disabled ? '' : undefined)
              .attr('aria-disabled', model.ariaRefused ? 'true' : undefined)
              .on('click', Message.Applied())
              .children('Apply'),
          ),
        h.input
          .attrs(offerAttributes('input', ''))
          .attr('aria-label', 'Practice note')
          .onMount(Contribute({{ keys: editorScope }})),
        h.output.attrs(offerAttributes('output', '')).children(model.output),
        h.button
          .attrs(offerAttributes('button', ''))
          .on('click', Message.ToggledDisabled())
          .children('Toggle disabled'),
        h.button
          .attrs(offerAttributes('button', ''))
          .on('click', Message.ToggledAriaDisabled())
          .children('Toggle ARIA disabled'),
        h.button
          .attrs(offerAttributes('button', ''))
          .on('click', Message.ToggledAllowed())
          .children('Toggle availability'),
        h.button
          .attrs(offerAttributes('button', ''))
          .on('click', Message.ReplacedControl())
          .children('Replace action control'),
        h.button
          .attrs(offerAttributes('button', 'quiet-btn'))
          .on('click', Message.QuietApplied())
          .children(model.quietLabel),
      );
  }},
}});

export default defineWidget('lf-keyboard-probe', KeyboardProbe);
"""


def _keyboard_route_module(disabled: str) -> str:
    first_native = "''" if disabled == "native" else "undefined"
    first_aria = "'true'" if disabled == "aria" else "undefined"
    first_when = "false" if disabled == "when" else "true"
    return f"""\
import {{ Effect, Html, Mount, Queue, Schema, Stream, UiSchema }} from '/vendor/effect-ui.js';
import {{ Contribute, defineWidget, widgetProps }} from '/runtime/effect-widget.js';
import {{ offerAttributes }} from '/runtime/lib/controls.js';

const Message = UiSchema.TaggedEnum({{
  Applied: {{ binding: Schema.String }},
  OuterApplied: {{}},
}});

const OuterScope = Mount.makeStream('OuterSectionScope', {{ args: {{}} }}, (node) =>
  Stream.callback((queue) =>
    Effect.gen(function* () {{
      const section = node.closest('section');
      if (!section) return;
      const {{ setContributedCommands }} = yield* Effect.promise(() => window.__lfCheckApi());
      setContributedCommands(section, {{
        title: 'Outside parameterized actions',
        rows: [{{
          id: 'probe.outer',
          keys: ['1'],
          title: 'Apply the outer action',
          run: () => Queue.offerUnsafe(queue, Message.OuterApplied()),
        }}],
      }});
      yield* Effect.addFinalizer(() => Effect.sync(() => setContributedCommands(section, null)));
    }}),
  ),
);

const RouteProbe = Html.component({{
  name: 'lf-keyboard-probe',
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({{ output: Schema.String }}),
  message: Message,
}}).make({{
  init: () => ({{ output: 'No action' }}),
  update: {{
    Applied: ($, {{ binding }}) =>
      $.evolve({{ output: binding === '1' ? 'First applied' : 'Second applied' }}),
    OuterApplied: ($) => $.evolve({{ output: 'Outer applied' }}),
  }},
  view: (h, model) =>
    h.div
      .style({{ display: 'contents' }})
      .onMount(OuterScope({{}}))
      .onMount(
        Contribute({{
          keys: {{
            title: 'In parameterized actions',
            rows: [{{
              id: 'probe.apply',
              keys: ['1', '2'],
              title: 'Apply an action',
              routes: [
                {{
                  id: 'probe.first',
                  binding: '1',
                  control: '.first-btn',
                  when: {first_when},
                  bindingBadge: '.first-badge',
                  title: 'Apply the first action',
                }},
                {{
                  id: 'probe.second',
                  binding: '2',
                  control: '.second-btn',
                  bindingBadge: '.second-badge',
                  title: 'Apply the second action',
                }},
              ],
              message: (binding) => Message.Applied({{ binding }}),
            }}],
          }},
        }}),
      )
      .children(
        h.span
          .attrs(offerAttributes('span', ''))
          .style({{ display: 'inline-block', position: 'relative', marginLeft: '24px' }})
          .children(
            h.kbd
              .class('lf-key-badge first-badge')
              .attr('aria-hidden', 'true')
              .style({{ right: 'calc(100% + 4px)', top: '0' }}),
            h.button
              .attrs(offerAttributes('button', 'first-btn'))
              .attr('disabled', {first_native})
              .attr('aria-disabled', {first_aria})
              .children('First action'),
          ),
        h.span
          .attrs(offerAttributes('span', ''))
          .style({{ display: 'inline-block', position: 'relative', marginLeft: '24px' }})
          .children(
            h.kbd
              .class('lf-key-badge second-badge')
              .attr('aria-hidden', 'true')
              .style({{ right: 'calc(100% + 4px)', top: '0' }}),
            h.button
              .attrs(offerAttributes('button', 'second-btn'))
              .children('Second action'),
          ),
        h.output.attrs(offerAttributes('output', '')).children(model.output),
      ),
}});

export default defineWidget('lf-keyboard-probe', RouteProbe);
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
import {offer} from '/runtime/lib/controls.js';
const summary = offer('summary', '', 'Inspect comparison');
summary.id = 'inspect';
document.querySelector('#comparison').prepend(summary);
const wrapped = offer('summary', '', 'A long disclosure label that wraps across several lines');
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
import {offer} from '/runtime/lib/controls.js';
const summary = offer('summary', '', 'Inspect comparison');
summary.id = 'inspect';
document.querySelector('#comparison').prepend(summary);
const link = offer('a', '', 'Evidence');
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
def test_widget_context_keys_work_without_an_obligation(
    browser, serve, annotation_mode
):
    """Widget aliases and inline hints work with either annotation presentation owner."""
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
                "lf-keyboard-probe.js": _keyboard_hint_module(widget_badge=True)
            },
        ),
    )
    expect(page.locator(".lf-margin-projection")).to_have_count(
        int(annotation_mode == "overlay")
    )
    widget = page.locator("#probe")
    result = widget.locator("output")
    badge = widget.locator("kbd")
    page.locator("#outside").focus()
    expect(page.locator("#outside")).to_be_focused()
    rendered(page)
    expect(badge).to_be_hidden()
    page.keyboard.press("1")
    expect(result).to_have_text("Outer applied")
    page.keyboard.press("Tab")
    expect(widget.get_by_role("button", name="Apply", exact=True)).to_be_focused()
    page.keyboard.press("1")
    expect(result).to_have_text("1")
    expect(badge).to_be_visible()
    expect(badge).to_have_text("1")
    page.keyboard.press("?")
    expect(
        page.locator('.lf-command-reference-command[data-lf-command="probe.outer"]')
    ).to_have_attribute("data-lf-available", "false")
    page.keyboard.press("Escape")
    page.keyboard.press("Tab")
    editor = widget.get_by_role("textbox", name="Practice note")
    expect(editor).to_be_focused()
    page.keyboard.type("1")
    expect(editor).to_have_value("1")
    expect(result).to_have_text("1")
    expect(badge).to_have_text("x")
    page.locator("#outside").focus()
    rendered(page)
    expect(badge).to_be_hidden()


@pytest.mark.parametrize("hint_seat", ["widget", "corner"])
def test_widget_owned_inline_hints_follow_reachable_commands(browser, serve, hint_seat):
    """A package command needs no obligation role to expose its working keyboard route.

    The same scope stands on the widget and its question context. Focus, native text
    entry, control availability, and replacement change dispatch and the inline hint
    together; forwarding never creates a second badge for the same action.
    """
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
                "lf-keyboard-probe.js": _keyboard_hint_module(
                    widget_badge=hint_seat == "widget"
                )
            },
        ),
    )
    widget = page.locator("#probe")
    badge = (
        widget.locator("kbd")
        if hint_seat == "widget"
        else page.locator(".lf-command-binding-badges .lf-command-binding-badge")
    )
    active_hints = page.locator(
        "[data-lf-binding-badge], .lf-command-binding-badges .lf-command-binding-badge"
    )
    result = widget.locator("output")
    action = widget.get_by_role("button", name="Apply", exact=True)

    # A badge reveal must leave both the labeled control and its neighbours fixed.
    def control_boxes():
        return widget.locator("button, input").evaluate_all(
            "nodes => nodes.slice(0, 2).map(node => { const b = node.getBoundingClientRect(); "
            "return [b.x, b.y, b.width, b.height]; })"
        )

    # No scope stands while focus is outside, so an empty seat advertises nothing.
    page.locator("#outside").focus()
    rendered(page)
    expect(badge).to_be_hidden()
    unfocused_boxes = control_boxes()
    page.keyboard.press("x")
    rendered(page)
    expect(result).to_have_text("0")

    # The question context forwards the widget's declaration without an obligation allocator.
    page.keyboard.press("m")
    expect(page.locator("#question")).to_be_focused()
    expect(badge).to_be_visible()
    expect(badge).to_have_text("1")
    expect(active_hints).to_have_count(1)
    assert control_boxes() == unfocused_boxes
    page.keyboard.press("1")
    expect(result).to_have_text("1")

    page.keyboard.press("Tab")
    expect(action).to_be_focused()
    expect(badge).to_be_visible()
    assert control_boxes() == unfocused_boxes
    expect(active_hints).to_have_count(1)
    page.keyboard.press("x")
    expect(result).to_have_text("2")

    # Even an exact editor scope leaves its contextual digit to native editing.
    # Its ordinary exact-control x command retains priority.
    page.keyboard.press("Tab")
    editor = widget.get_by_role("textbox", name="Practice note")
    expect(editor).to_be_focused()
    rendered(page)
    expect(badge).to_have_text("x")
    assert control_boxes() == unfocused_boxes
    page.keyboard.type("1")
    expect(editor).to_have_value("1")
    expect(result).to_have_text("2")
    page.keyboard.press("x")
    expect(result).to_have_text("3")
    expect(editor).to_have_value("1")

    widget.get_by_role("button", name="Toggle disabled").click()
    rendered(page)
    expect(action).to_be_disabled()
    expect(badge).to_be_hidden()
    page.keyboard.press("1")
    rendered(page)
    expect(result).to_have_text("3")
    widget.get_by_role("button", name="Toggle disabled").click()
    expect(badge).to_be_visible()

    # ARIA-disabled controls also suppress the keyboard callback, not just clicks.
    widget.get_by_role("button", name="Toggle ARIA disabled").click()
    rendered(page)
    expect(badge).to_be_hidden()
    page.keyboard.press("1")
    rendered(page)
    expect(result).to_have_text("3")
    widget.get_by_role("button", name="Toggle ARIA disabled").click()
    expect(badge).to_be_visible()

    # The owner's availability reaches Leaf only through `when`; the button stays enabled.
    widget.get_by_role("button", name="Toggle availability").click()
    rendered(page)
    expect(action).to_be_enabled()
    expect(badge).to_be_hidden()
    page.keyboard.press("1")
    rendered(page)
    expect(result).to_have_text("3")
    widget.get_by_role("button", name="Toggle availability").click()
    expect(badge).to_be_visible()

    widget.get_by_role("button", name="Replace action control").click()
    expect(badge).to_be_visible()
    expect(badge).to_have_text("1")
    expect(active_hints).to_have_count(1)
    page.keyboard.press("1")
    expect(result).to_have_text("4")
    # A control whose command omitted bindingBadge has no hint, but its key works.
    page.keyboard.press("q")
    expect(widget.get_by_role("button", name="Quiet action applied")).to_be_visible()
    expect(active_hints).to_have_count(1)

    page.locator("#outside").focus()
    rendered(page)
    expect(badge).to_be_hidden()
    page.keyboard.press("x")
    rendered(page)
    expect(result).to_have_text("4")

    assert control_boxes() == unfocused_boxes
    if hint_seat == "widget":
        expect(widget.locator("kbd")).to_have_class(re.compile(r"\blf-binding-seat\b"))
        assert (
            widget.locator("kbd").evaluate("badge => getComputedStyle(badge).position")
            == "absolute"
        )
        expect(action.locator("kbd")).to_have_count(0)

    # A pointer press, Enter and Space each reach the button's own handler once:
    # naming the button as a command's control adds no second activation.
    box = action.bounding_box()
    page.mouse.click(box["x"] + 1, box["y"] + box["height"] / 2)
    expect(result).to_have_text("5")
    rendered(page)
    assert control_boxes() == unfocused_boxes
    page.keyboard.press("Enter")
    expect(result).to_have_text("6")
    page.keyboard.press("Space")
    expect(result).to_have_text("7")
    page.locator("#outside").focus()
    rendered(page)
    assert control_boxes() == unfocused_boxes
    page.mouse.click(box["x"] + box["width"] - 1, box["y"] + box["height"] / 2)
    expect(result).to_have_text("8")


@pytest.mark.parametrize("disabled", ["native", "aria", "when"])
def test_disabled_command_route_keeps_its_key_and_enabled_sibling(
    browser, serve, disabled
):
    """A disabled route cannot invoke its row's handler or expose an outer meaning.

    The sibling route in the same row remains live, with its working inline hint. The
    row's handler directly applies the operation, so a native button's click refusal
    cannot mask a missing check at the keyboard invocation boundary. Each case refuses
    the first route through one channel alone: its button's `disabled`, its
    `aria-disabled`, or the route's `when`.
    """
    module = _keyboard_route_module(disabled)
    page = open_page(
        browser,
        serve(
            leaf_page(
                "disabled command routes",
                "<h1>Command routes</h1><section><h2>Apply an action</h2>"
                '<lf-keyboard-probe id="probe"></lf-keyboard-probe></section>',
            ),
            layer_registry=KEYBOARD_HINT_REGISTRY,
            layer_widgets={"lf-keyboard-probe.js": module},
        ),
    )
    first = page.get_by_role("button", name="First action")
    second = page.get_by_role("button", name="Second action")
    result = page.locator("#probe output")

    second.focus()
    rendered(page)
    if disabled == "when":
        expect(first).to_be_enabled()
    else:
        expect(first).to_be_disabled()
    expect(page.locator("#probe kbd").nth(0)).to_be_hidden()
    expect(page.locator("#probe kbd").nth(1)).to_be_visible()
    expect(page.locator("#probe kbd").nth(1)).to_have_text("2")
    expect(page.locator("#probe")).to_have_attribute("aria-keyshortcuts", "2")
    offered = offered_routes(page)
    assert offered["probe.second"] == ["2"]
    assert "probe.first" not in offered

    page.keyboard.press("1")
    rendered(page)
    expect(result).to_have_text("No action")
    page.keyboard.press("2")
    expect(result).to_have_text("Second applied")
    expect(page.locator("#probe kbd").nth(1)).to_be_visible()
    page.keyboard.press("1")
    rendered(page)
    expect(result).to_have_text("Second applied")
    page.keyboard.press("?")
    reference = page.locator(".lf-command-reference")
    expect(
        reference.locator('[data-lf-command="probe.second"][data-lf-available="true"]')
    ).to_have_count(1)
    expect(
        reference.locator(
            '[data-lf-command="probe.first"][data-lf-available="true"], '
            '[data-lf-command="probe.outer"][data-lf-available="true"]'
        )
    ).to_have_count(0)


def test_context_commands_keep_widget_assigned_aliases_and_source_lifetime(
    browser, serve
):
    """Forwarding has no nine-action cap and never assigns a missing binding.

    A source declaration replacement withdraws its old routes and installs references
    to the replacement callback; the ordinary widget key never leaks to its question.
    """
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
    assert offered_routes(page)["probe.action-1"] == ["1"]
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
    page.get_by_role("button", name="Action 11", exact=True).click()
    expect(result).to_have_text("Action 11 applied")
    page.keyboard.press("?")
    unbound = page.locator(
        '.lf-command-reference [role=option][data-lf-command="probe.action-11"]'
    )
    expect(unbound).to_have_attribute("data-lf-available", "true")
    expect(unbound).to_contain_text("Action 11")
    unbound.click()
    expect(result).to_have_text("Action 11 applied")

    page.get_by_role("button", name="Replace declaration").click()
    page.locator("#question").focus()
    rendered(page)
    page.keyboard.press("1")
    rendered(page)
    expect(result).to_have_text("Action 11 applied")
    page.keyboard.press("2")
    expect(result).to_have_text("Replacement applied")
    assert offered_routes(page)["probe.replacement"] == ["2"]
    page.keyboard.press("F10")
    rendered(page)
    expect(result).to_have_text("Replacement applied")


def test_restoring_obligation_focus_can_execute_its_command_in_the_same_turn(
    browser, serve
):
    """Focus determines forwarded scopes synchronously, without a paint registering them."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "synchronous context commands",
                '<h1>Explicit bindings</h1><button id="outside">Outside</button>'
                '<lf-group id="question" label="Which action?"><h2 id="question-h">Which action?</h2>'
                '<lf-keyboard-probe id="probe" asks></lf-keyboard-probe></lf-group>',
            ),
            layer_registry=KEYBOARD_HINT_REGISTRY,
            layer_widgets={"lf-keyboard-probe.js": CONTEXT_COMMAND_MODULE},
        ),
    )
    page.locator("#outside").focus()
    rendered(page)
    immediate = page.evaluate(
        """async () => {
          const {focusDestination} = await window.__lfWidgetApi();
          const {executeCommand} = await window.__lfCheckApi();
          focusDestination(document.getElementById('question'), 'move');
          const executed = executeCommand('probe.action-10');
          return {executed, held: document.activeElement.id,
            output: document.querySelector('#probe output').textContent};
        }"""
    )
    assert immediate == {
        "executed": True,
        "held": "question",
        "output": "Action 10 applied",
    }


def test_contextual_escape_agrees_across_dispatch_hints_and_reference(browser, serve):
    """Escape forwarding stays live when its context scope is read more than once."""
    module = """\
import { Html, Schema, UiSchema } from '/vendor/effect-ui.js';
import { Contribute, defineWidget, widgetProps } from '/runtime/effect-widget.js';
import { offerAttributes } from '/runtime/lib/controls.js';

const Message = UiSchema.TaggedEnum({ Applied: {} });

const EscapeProbe = Html.component({
  name: 'lf-keyboard-probe',
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ count: Schema.Number }),
  message: Message,
}).make({
  init: () => ({ count: 0 }),
  update: {
    Applied: ($) => $.evolve({ count: $.model.count + 1 }),
  },
  view: (h, model) =>
    h.div
      .style({ display: 'contents' })
      .onMount(
        Contribute({
          keys: {
            title: 'In escape operation',
            rows: [{
              id: 'probe.escape',
              title: 'Apply operation',
              keys: ['x'],
              contextKeys: ['Escape'],
              control: '.apply-btn',
              bindingBadge: null,
              message: Message.Applied(),
            }],
          },
        }),
      )
      .children(
        h.button.attrs(offerAttributes('button', 'apply-btn')).children('Apply operation'),
        h.output
          .attrs(offerAttributes('output', ''))
          .children(model.count ? `Applied ${model.count}` : 'No action'),
      ),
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
    rendered(page)
    routes = page.evaluate(
        """async () => {
          const {availableCommandRoutes, readAtom} = await window.__lfCheckApi();
          return [...availableCommandRoutes(readAtom).values()]
            .flatMap((bindings) => [...bindings.values()].flat())
            .filter((entry) => entry.id === 'probe.escape')
            .map((entry) => entry.binding);
        }"""
    )
    assert routes == ["Escape"]
    expect(
        page.locator(".lf-command-binding-badges .lf-command-binding-badge")
    ).to_be_visible()
    page.keyboard.press("Escape")
    expect(result).to_have_text("Applied 1")
    page.keyboard.press("?")
    reference_action = page.locator(
        '.lf-command-reference [role=option][data-lf-command="probe.escape"]'
        ".lf-command-reference-command"
    )
    expect(reference_action).to_have_attribute("data-lf-available", "true")
    reference_action.click()
    expect(result).to_have_text("Applied 2")
    expect(page.locator("#question")).to_be_focused()
    page.keyboard.press("Tab")
    expect(
        page.locator("#probe").get_by_role("button", name="Apply operation", exact=True)
    ).to_be_focused()
    page.keyboard.press("x")
    expect(result).to_have_text("Applied 3")
    # The Tab showed the control's preview, Escape's first step (WCAG 1.4.13).
    put_preview_away(page)
    page.keyboard.press("Escape")
    expect(result).to_have_text("Applied 4")


def test_context_aliases_do_not_collide_with_authored_command_ids(browser, serve):
    """A contextual projection keeps both commands when an authored id ends in .context."""
    module = """\
import { Html, Schema, UiSchema } from '/vendor/effect-ui.js';
import { Contribute, defineWidget, widgetProps } from '/runtime/effect-widget.js';
import { offerAttributes } from '/runtime/lib/controls.js';

const Message = UiSchema.TaggedEnum({
  Applied: {},
  Neighbour: {},
});

const AliasProbe = Html.component({
  name: 'lf-keyboard-probe',
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ count: Schema.Number, output: Schema.String }),
  message: Message,
}).make({
  init: () => ({ count: 0, output: 'No action' }),
  update: {
    Applied: ($) => {
      const count = $.model.count + 1;
      return $.evolve({ count, output: `Applied ${count}` });
    },
    Neighbour: ($) => $.evolve({ output: 'Neighbour applied' }),
  },
  view: (h, model) =>
    h.div
      .style({ display: 'contents' })
      .onMount(
        Contribute({
          keys: {
            title: 'In named operations',
            rows: [
              {
                id: 'probe.apply',
                title: 'Apply operation',
                keys: ['F8'],
                contextKeys: ['1'],
                control: '.apply-btn',
                message: Message.Applied(),
              },
              {
                id: 'probe.apply.context',
                title: 'Neighbour operation',
                keys: ['F9'],
                control: '.neighbour-btn',
                message: Message.Neighbour(),
              },
            ],
          },
        }),
      )
      .children(
        h.button.attrs(offerAttributes('button', 'apply-btn')).children('Apply operation'),
        h.button.attrs(offerAttributes('button', 'neighbour-btn')).children('Neighbour operation'),
        h.output.attrs(offerAttributes('output', '')).children(model.output),
      ),
});

export default defineWidget('lf-keyboard-probe', AliasProbe);
"""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "context command identity",
                '<h1>Explicit bindings</h1><button id="outside">Outside</button>'
                '<lf-group id="question" label="Which action?"><h2 id="question-h">Which action?</h2>'
                '<lf-keyboard-probe id="probe" asks></lf-keyboard-probe></lf-group>',
            ),
            layer_registry=KEYBOARD_HINT_REGISTRY,
            layer_widgets={"lf-keyboard-probe.js": module},
        ),
    )
    result = page.locator("#probe output")
    page.locator("#outside").focus()
    for current_location in ["outside", "question"]:
        page.keyboard.press("?")
        for command_id, title in [
            ("probe.apply", "Apply operation"),
            ("probe.apply.context", "Neighbour operation"),
        ]:
            row = page.locator(
                f'.lf-command-reference [role=option][data-lf-command="{command_id}"]'
            )
            expect(row).to_have_count(1)
            expect(row).to_contain_text(title)
            expect(row).to_have_attribute(
                "data-lf-available",
                str(
                    current_location == "question" and command_id == "probe.apply"
                ).lower(),
            )
        page.keyboard.press("Escape")
        if current_location == "outside":
            page.keyboard.press("m")
            expect(page.locator("#question")).to_be_focused()
    page.keyboard.press("1")
    expect(result).to_have_text("Applied 1")
    page.keyboard.press("F9")
    rendered(page)
    expect(result).to_have_text("Applied 1")
    page.keyboard.press("Tab")
    expect(
        page.locator("#probe").get_by_role("button", name="Apply operation", exact=True)
    ).to_be_focused()
    page.keyboard.press("F8")
    expect(result).to_have_text("Applied 2")
    page.keyboard.press("F9")
    expect(result).to_have_text("Neighbour applied")
