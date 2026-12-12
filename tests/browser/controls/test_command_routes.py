"""Keyboard routes to a widget's commands: the corner chip a question's answer wears on
its control, and the probe widgets the journeys of these routes share."""

import pytest
from playwright.sync_api import expect
from render_cases_interaction import SEATED_OBLIGATION_LAYER
from render_harness import leaf_page, open_page

from leaf.source.render_checks import rendered

pytestmark = pytest.mark.shifts_unsurveyed


KEYBOARD_HINT_REGISTRY = {
    "lf-keyboard-probe": {
        "description": "Exercises declared keyboard commands and their controls.",
        "attributes": {
            "properties": {
                "asks": {"type": "boolean"},
            },
            "required": ["id"],
        },
        "content": "empty",
        "verbs": SEATED_OBLIGATION_LAYER["lf-verdict"]["verbs"],
        "awaits": SEATED_OBLIGATION_LAYER["lf-verdict"]["awaits"],
    }
}


# A widget that asks a question with twelve answers, each a button: the first nine answer
# by their digit wherever the user is in the question, the tenth by F10, the eleventh by
# no key, and the twelfth by F12 where the widget's own keys stand. Replace answers swaps
# them for one answer by 2.
CONTEXT_COMMAND_MODULE = """\
import { Html, Schema, UiSchema } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps, withKeys } from '/runtime/effect-widget.js';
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
    withKeys(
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
    ),
});

export default defineWidget('lf-keyboard-probe', ContextCommandProbe);
"""


# A widget whose question has one answer, Apply, by 1, beside a neighbouring button; a
# click on its hidden Shift button moves Apply sideways, or back.
SHIFTING_CONTROL_MODULE = """\
import { Html, Schema, UiSchema } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps, withKeys } from '/runtime/effect-widget.js';
import { offerAttributes } from '/runtime/lib/controls.js';

const Message = UiSchema.TaggedEnum({ Applied: {}, Shifted: {} });

const ShiftingProbe = Html.component({
  name: 'ShiftingProbe',
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ applied: Schema.Boolean, shifted: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ applied: false, shifted: false }),
  update: {
    Applied: ($) => $.evolve({ applied: true }),
    Shifted: ($) => $.evolve({ shifted: !$.model.shifted }),
  },
  view: (h, model) =>
    withKeys(
      h,
      {
        title: 'In the probe',
        rows: [{ id: 'probe.apply', title: 'Apply', decision: true, contextKeys: ['1'],
          message: Message.Applied() }],
      },
      (keys) =>
        h.div.style({ display: 'contents' }).children(
          h.button.attrs(offerAttributes('button', '')).children('Neighbour'),
          keys.control(
            h.button
              .attrs(offerAttributes('button', ''))
              .style({ translate: model.shifted ? '80px 0' : 'none' })
              .on('click', Message.Applied()),
            'probe.apply',
          ).children('Apply'),
          h.output.attrs(offerAttributes('output', '')).children(model.applied ? 'Applied' : '0'),
          h.button
            .attrs(offerAttributes('button', 'shift-btn'))
            .attr('hidden', '')
            .on('click', Message.Shifted()),
        ),
    ),
});

export default defineWidget('lf-keyboard-probe', ShiftingProbe);
"""


def test_a_key_chip_keeps_its_corner_while_that_corner_serves(browser, serve):
    """A corner chip moves off a corner only when that corner stops serving.

    The chip leaves its control's upper-left corner, where it would cover the
    neighbour, for the upper-right. A change that frees the upper-left, as a press's
    scale can by a pixel, leaves it there, so it doesn't cross its control and back
    with every press.
    """
    page = open_page(
        browser,
        serve(
            leaf_page(
                "a chip keeps its corner",
                '<h1>Corners</h1><lf-group id="question" label="Apply this?"><h2 id="question-h">Apply this?</h2>'
                '<lf-keyboard-probe id="probe" asks></lf-keyboard-probe></lf-group>',
            ),
            layer_registry=KEYBOARD_HINT_REGISTRY,
            layer_widgets={"lf-keyboard-probe.js": SHIFTING_CONTROL_MODULE},
        ),
    )
    chip = page.locator(".lf-command-binding-badges .lf-command-binding-badge")
    control = page.get_by_role("button", name="Apply", exact=True)

    def side():
        rendered(page)
        at = chip.bounding_box()
        box = control.bounding_box()
        assert at and box
        middle = at["x"] + at["width"] / 2
        return "left" if middle < box["x"] + box["width"] / 2 else "right"

    page.keyboard.press("m")
    expect(chip).to_have_text("1")
    expect(chip).to_be_visible()
    assert side() == "right"
    page.locator("#probe .shift-btn").evaluate("button => button.click()")
    assert side() == "right"
    # Leaving the group or blurring the window tears down the chip seat (`seats.place([])`);
    # returning still keeps the control's seated corner while that corner serves.
    page.locator("h1").click()
    expect(chip).to_have_count(0)
    page.keyboard.press("m")
    expect(chip).to_have_text("1")
    expect(chip).to_be_visible()
    assert side() == "right"
    page.evaluate(
        """() => {
            Object.defineProperty(document, 'hasFocus', { value: () => false, configurable: true });
            window.dispatchEvent(new Event('blur'));
        }"""
    )
    expect(chip).to_have_count(0)
    page.evaluate(
        """() => {
            Object.defineProperty(document, 'hasFocus', { value: () => true, configurable: true });
            window.dispatchEvent(new Event('focus'));
        }"""
    )
    expect(chip).to_have_text("1")
    expect(chip).to_be_visible()
    assert side() == "right"
    page.locator("#probe .shift-btn").evaluate("button => button.click()")
    assert side() == "right"


# A widget whose question has one answer, Build this spacing, by 1, beside a neighbouring
# commit button the same size.
PRESSED_CONTROL_MODULE = """\
import { Html, Schema, UiSchema } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps, withKeys } from '/runtime/effect-widget.js';
import { offerAttributes } from '/runtime/lib/controls.js';

const Msg = UiSchema.TaggedEnum({ Apply: {} });

const PressedProbe = Html.component({
  name: 'PressedProbe',
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ applied: Schema.Boolean }),
  message: Msg,
}).make({
  init: () => ({ applied: false }),
  update: { Apply: () => ({ applied: true }) },
  view: (h, model) =>
    withKeys(
      h,
      {
        title: 'In the probe',
        rows: [{ id: 'probe.apply', title: 'Build this spacing', decision: true,
          contextKeys: ['1'], message: Msg.Apply() }],
      },
      (keys) =>
        h.div.style({ display: 'flex', gap: 'var(--lf-sp-2)' }).children(
          h.button.attrs(offerAttributes('button', 'lf-btn lf-commit')).children('Reset all defaults'),
          keys.control(
            h.button
              .attrs(offerAttributes('button', 'lf-btn lf-commit'))
              .on('click', Msg.Apply()),
            'probe.apply',
          ).children('Build this spacing'),
          h.output
            .attrs(offerAttributes('output', ''))
            .children(model.applied ? 'Applied' : '0'),
        ),
    ),
});

export default defineWidget('lf-keyboard-probe', PressedProbe);
"""


@pytest.mark.parametrize("target", ["Build this spacing", "Reset all defaults"])
def test_a_key_chip_clears_neighbour_through_active_press_scale(browser, serve, target):
    """A cold press on either the badged button or its neighbour still keeps the chip clear.

    Web Awesome scales an `:active` commit button by 0.9875 (~0.9px inward), which widens
    an `--lf-sp-2` (8px) gap enough to fool an inset corner hit-test into seating the
    chip on the upper-left until pointerup. Requiring clearance past the chip's corners
    seats the chip on the upper-right on the very first press, whichever button shrinks.
    """
    page = open_page(
        browser,
        serve(
            leaf_page(
                "a chip clears its neighbour during an active press",
                '<h1>Press</h1><lf-group id="question" label="Apply this?"><h2 id="question-h">Apply this?</h2>'
                '<lf-keyboard-probe id="probe" asks></lf-keyboard-probe></lf-group>',
            ),
            layer_registry=KEYBOARD_HINT_REGISTRY,
            layer_widgets={"lf-keyboard-probe.js": PRESSED_CONTROL_MODULE},
        ),
    )
    chip = page.locator(".lf-command-binding-badges .lf-command-binding-badge")
    control = page.get_by_role("button", name="Build this spacing", exact=True)
    pressed = page.get_by_role("button", name=target, exact=True)

    def side():
        rendered(page)
        at = chip.bounding_box()
        box = control.bounding_box()
        assert at and box
        middle = at["x"] + at["width"] / 2
        return "left" if middle < box["x"] + box["width"] / 2 else "right"

    expect(chip).to_have_count(0)
    box = pressed.bounding_box()
    assert box
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.down()
    expect(chip).to_have_text("1")
    expect(chip).to_be_visible()
    assert pressed.evaluate("el => getComputedStyle(el).transform") != "none"
    assert side() == "right"
    page.mouse.up()
    assert side() == "right"
