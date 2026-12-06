"""Keyboard routes to commands: inline hints, contextual aliases and their forwarding,
disabled and overridden routes, and the targets offered native controls get."""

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


KEYBOARD_HINT_MODULE = """\
import { Component, Effect, Html, Mount, Schema } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps } from '/runtime/effect-widget.js';
import { offer } from '/runtime/lib/controls.js';
import { keepsText } from '/runtime/lib/keeps.js';

const { setContributedCommands } = await window.__lfCheckApi();

const KeyboardHintMount = Mount.make('test/KeyboardHint', { args: {} }, (node) =>
  Effect.suspend(() => {
    const host = node.closest('lf-keyboard-probe');
    if (!host) return Effect.succeed(Component.noop);
    const state = {
      count: 0,
      allowed: true,
      disabled: false,
      ariaRefused: false,
      control: null,
      badge: null,
      seat: null,
      result: offer('output', '', '0'),
      // The widget owns its button's disabled state; Leaf reads it and never writes it.
      // `allowed` reaches Leaf only through `when`, so each channel is checked alone.
      reflect() {
        this.control.disabled = this.disabled;
        if (this.ariaRefused) this.control.setAttribute('aria-disabled', 'true');
        else this.control.removeAttribute('aria-disabled');
      },
      makeControl() {
        this.control = offer('button', '', 'Apply');
        this.control.onclick = () => {
          if (this.control.getAttribute('aria-disabled') !== 'true')
            keepsText(this.result, String(++this.count));
        };
        this.reflect();
        this.badge = offer('kbd', 'lf-key-badge');
        this.badge.setAttribute('aria-hidden', 'true');
        this.seat = offer('span');
        this.seat.style.cssText = 'display: inline-block; position: relative; margin-left: 24px';
        this.badge.style.cssText = 'right: calc(100% + 4px); top: 0';
        this.seat.append(this.badge, this.control);
      },
    };
    const editor = offer('input');
    editor.setAttribute('aria-label', 'Practice note');
    state.makeControl();
    node.append(state.seat, editor, state.result);
    const quiet = offer('button', '', 'Quiet action');
    quiet.onclick = () => keepsText(quiet, 'Quiet action applied');
    const scope = (function () {
      return {
        title: 'In the command probe',
        rows: [
          {
            id: 'probe.apply', keys: ['x'], contextKeys: ['1'],
            control: () => this.control, bindingBadge: () => this.badge,
            title: 'Apply the operation', line: 'apply',
            when: () => this.allowed,
          },
          {
            id: 'probe.quiet', keys: ['q'], control: quiet,
            title: 'Activate without an inline hint', line: 'quiet action',
          },
        ],
      };
    }).call(state);
    const refresh = () => {
      setContributedCommands(host, scope);
      setContributedCommands(editor, scope);
    };
    const disable = offer('button', '', 'Toggle disabled');
    disable.onclick = () => {
      state.disabled = !state.disabled;
      state.reflect();
      refresh();
    };
    const ariaDisable = offer('button', '', 'Toggle ARIA disabled');
    ariaDisable.onclick = () => {
      state.ariaRefused = !state.ariaRefused;
      state.reflect();
      refresh();
    };
    const guard = offer('button', '', 'Toggle availability');
    guard.onclick = () => { state.allowed = !state.allowed; refresh(); };
    const replace = offer('button', '', 'Replace action control');
    replace.onclick = () => {
      const prior = state.seat;
      state.makeControl();
      prior.replaceWith(state.seat);
      refresh();
    };
    node.append(disable, ariaDisable, guard, replace, quiet);
    refresh();
    const main = host.closest('main');
    if (main) {
      setContributedCommands(main, { title: 'Outside the widget', rows: [{
        id: 'probe.outer', title: 'Outer digit', keys: ['1'],
        run: () => keepsText(state.result, 'Outer applied'),
      }] });
    }
    return Effect.acquireRelease(Effect.succeed(Component.noop), () =>
      Effect.sync(() => {
        setContributedCommands(host, null);
        setContributedCommands(editor, null);
        if (main) setContributedCommands(main, null);
      }),
    );
  }),
);

const KeyboardHintProbe = Html.component({
  name: 'KeyboardHintProbe',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => h.div.style({ display: 'contents' }).onMount(KeyboardHintMount({})),
});

export default defineWidget('lf-keyboard-probe', KeyboardHintProbe);
"""


KEYBOARD_ROUTE_MODULE = """\
import { Component, Effect, Html, Mount, Schema } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps } from '/runtime/effect-widget.js';
import { offer } from '/runtime/lib/controls.js';
import { keepsText } from '/runtime/lib/keeps.js';

const { setContributedCommands } = await window.__lfCheckApi();

const KeyboardRouteMount = Mount.make('test/KeyboardRoute', { args: {} }, (node) =>
  Effect.suspend(() => {
    const host = node.closest('lf-keyboard-probe');
    if (!host) return Effect.succeed(Component.noop);
    const first = offer('button', '', 'First action');
    const second = offer('button', '', 'Second action');
    const result = offer('output', '', 'No action');
    const firstHint = offer('kbd', 'lf-key-badge');
    const secondHint = offer('kbd', 'lf-key-badge');
    for (const badge of [firstHint, secondHint]) badge.setAttribute('aria-hidden', 'true');
    const firstSeat = offer('span');
    const secondSeat = offer('span');
    for (const seat of [firstSeat, secondSeat])
      seat.style.cssText = 'display: inline-block; position: relative; margin-left: 24px';
    for (const badge of [firstHint, secondHint])
      badge.style.cssText = 'right: calc(100% + 4px); top: 0';
    firstSeat.append(firstHint, first);
    secondSeat.append(secondHint, second);
    const firstUnavailable = DISABLE_FIRST
    const apply = (binding) => keepsText(result, binding === '1' ? 'First applied' : 'Second applied');
    node.append(firstSeat, secondSeat, result);
    setContributedCommands(host, { title: 'In parameterized actions', rows: [{
      id: 'probe.apply', keys: ['1', '2'], title: 'Apply an action', line: 'apply',
      routes: [
        {id: 'probe.first', binding: '1', control: first, when: () => !firstUnavailable,
         bindingBadge: firstHint, title: 'Apply the first action'},
        {id: 'probe.second', binding: '2', control: second,
         bindingBadge: secondHint, title: 'Apply the second action'},
      ],
      run: apply,
    }] });
    const section = host.closest('section');
    if (section) {
      setContributedCommands(section, { title: 'Outside parameterized actions', rows: [{
        id: 'probe.outer', keys: ['1'], title: 'Apply the outer action', line: 'outer action',
        run: () => keepsText(result, 'Outer applied'),
      }] });
    }
    return Effect.acquireRelease(Effect.succeed(Component.noop), () =>
      Effect.sync(() => {
        setContributedCommands(host, null);
        if (section) setContributedCommands(section, null);
      }),
    );
  }),
);

const KeyboardRouteProbe = Html.component({
  name: 'KeyboardRouteProbe',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => h.div.style({ display: 'contents' }).onMount(KeyboardRouteMount({})),
});

export default defineWidget('lf-keyboard-probe', KeyboardRouteProbe);
"""


CONTEXT_COMMAND_MODULE = """\
import { Component, Effect, Html, Mount, Schema } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps } from '/runtime/effect-widget.js';
import { offer } from '/runtime/lib/controls.js';
import { keepsText } from '/runtime/lib/keeps.js';

const { setContributedCommands } = await window.__lfCheckApi();

const ContextCommandMount = Mount.make('test/ContextCommand', { args: {} }, (node) =>
  Effect.suspend(() => {
    const host = node.closest('lf-keyboard-probe');
    if (!host) return Effect.succeed(Component.noop);
    const result = offer('output', '', 'No action');
    const rows = [];
    for (let index = 1; index <= 12; index++) {
      const control = offer('button', '', `Action ${index}`);
      control.onclick = () => keepsText(result, `Action ${index} applied`);
      node.append(control);
      rows.push({id: `probe.action-${index}`, title: `Action ${index}`, decision: true,
        contextKeys: index <= 9 ? [String(index)] : index === 10 ? ['F10'] : [],
        keys: index === 12 ? ['F12'] : [], control});
    }
    node.append(result);
    setContributedCommands(host, { title: 'In explicit actions', rows: rows });
    const replace = offer('button', '', 'Replace declaration');
    replace.onclick = () => {
      const replacement = { title: 'In explicit actions', rows: [{id: 'probe.replacement', title: 'Replacement',
        contextKeys: ['2'], run: () => keepsText(result, 'Replacement applied')}] };
      setContributedCommands(host, replacement);
      setContributedCommands(host, replacement);
    };
    node.append(replace);
    return Effect.acquireRelease(Effect.succeed(Component.noop), () =>
      Effect.sync(() => setContributedCommands(host, null)),
    );
  }),
);

const ContextCommandProbe = Html.component({
  name: 'ContextCommandProbe',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => h.div.style({ display: 'contents' }).onMount(ContextCommandMount({})),
});

export default defineWidget('lf-keyboard-probe', ContextCommandProbe);
"""


def test_context_forwarding_preserves_reference_activation_opt_out(browser, serve):
    """A contextual alias cannot turn a reading-only reference row into an action."""
    module = """\
import { Html, Schema, UiSchema } from '/vendor/effect-ui.js';
import { Contribute, defineWidget, widgetProps } from '/runtime/effect-widget.js';
import { offerAttributes } from '/runtime/lib/controls.js';

const Msg = UiSchema.TaggedEnum({ Run: {} });

const GuardedProbe = Html.component({
  name: 'GuardedProbe',
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ count: Schema.Number }),
  message: Msg,
}).make({
  init: () => ({ count: 0 }),
  update: {
    Run: ($) => $.evolve({ count: $.model.count + 1 }),
  },
  view: (h, model) =>
    h.div
      .style({ display: 'contents' })
      .onMount(
        Contribute({
          keys: {
            title: 'In guarded operation',
            rows: [
              {
                id: 'probe.guarded',
                title: 'Guarded operation',
                contextKeys: ['F8'],
                runFromCommandReference: false,
                message: Msg.Run(),
              },
            ],
          },
        }),
      )
      .children(
        h.output
          .attrs(offerAttributes('output', ''))
          .children(model.count ? `Applied ${model.count}` : 'No action'),
      ),
});

export default defineWidget('lf-keyboard-probe', GuardedProbe);
"""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "contextual reference policy",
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
    page.keyboard.press("F8")
    expect(result).to_have_text("Applied 1")
    page.keyboard.press("?")
    reference_row = page.locator(
        '.lf-command-reference [role=option][data-lf-command="probe.guarded"]'
    )
    expect(reference_row).to_contain_text("Guarded operation")
    expect(reference_row).to_have_attribute("aria-disabled", "true")
    reference_row.click(force=True)
    rendered(page)
    expect(result).to_have_text("Applied 1")
    page.keyboard.press("Escape")
    expect(page.locator("#question")).to_be_focused()
    page.keyboard.press("F8")
    expect(result).to_have_text("Applied 2")


ROUTE_HINT_OVERRIDE_MODULE = """\
import { Html, Schema, UiSchema } from '/vendor/effect-ui.js';
import { Contribute, defineWidget, widgetProps } from '/runtime/effect-widget.js';
import { offerAttributes } from '/runtime/lib/controls.js';

const Msg = UiSchema.TaggedEnum({ Inspect: { binding: Schema.String } });

const RouteHintOverride = Html.component({
  name: 'RouteHintOverride',
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ count: Schema.Number, last: Schema.String }),
  message: Msg,
}).make({
  init: () => ({ count: 0, last: '' }),
  update: {
    Inspect: ($, { binding }) =>
      $.evolve({ count: $.model.count + 1, last: binding }),
  },
  view: (h, model) =>
    h.div
      .style({ display: 'contents' })
      .onMount(
        Contribute({
          keys: {
            title: 'In the inspection',
            rows: [
              {
                id: 'probe.inspect',
                keys: ['x'],
                title: 'Inspect the proposal',
                bindingBadge: 'kbd',
                routes: [
                  {
                    id: 'probe.inspect-proposal',
                    binding: 'x',
                    contextKeys: ['1'],
                    decision: true,
                    control: 'button',
                    bindingBadge: null,
                    title: 'Inspect the proposal',
                  },
                ],
                message: (binding) => Msg.Inspect({ binding }),
              },
            ],
          },
        }),
      )
      .children(
        h.button.attrs(offerAttributes('button', '')).children('Inspect'),
        h.kbd.attrs(offerAttributes('kbd', 'lf-key-badge')).attr('aria-hidden', 'true'),
        h.output
          .attrs(offerAttributes('output', ''))
          .children(model.count ? `${model.last}:${model.count}` : '0'),
      ),
});

export default defineWidget('lf-verdict', RouteHintOverride);
"""


def test_route_corner_hint_overrides_the_rows_face_in_obligation_and_widget(
    browser, serve
):
    """Explicit null chooses a corner hint instead of inheriting the row's face.

    Obligation forwarding and the intrinsic route must preserve that choice and merge into
    one hint when both bindings reach the same original command.
    """
    registry = {"lf-verdict": dict(SEATED_OBLIGATION_LAYER["lf-verdict"])}
    page = open_page(
        browser,
        serve(
            leaf_page(
                "route hint override",
                '<h1>Inspection</h1><lf-group id="question" label="Inspect this?"><h2 id="question-h">Inspect this?</h2>'
                '<lf-verdict id="probe" asks>The proposal.</lf-verdict></lf-group>',
            ),
            layer_registry=registry,
            layer_widgets={"lf-verdict.js": ROUTE_HINT_OVERRIDE_MODULE},
        ),
    )
    control = page.get_by_role("button", name="Inspect", exact=True)
    inherited = page.locator("#probe kbd")
    chip = page.locator(".lf-command-binding-badges .lf-command-binding-badge")
    result = page.locator("#probe output")

    page.keyboard.press("m")
    expect(page.locator("#question")).to_be_focused()
    expect(chip).to_have_text("1")
    expect(chip).to_be_visible()
    expect(inherited).to_be_hidden()
    page.keyboard.press("1")
    expect(result).to_have_text("x:1")

    page.keyboard.press("Tab")
    expect(control).to_be_focused()
    rendered(page)
    expect(chip).to_have_count(1)
    expect(chip).to_have_text("1")
    expect(inherited).to_be_hidden()
    assert set(control.get_attribute("aria-keyshortcuts").split()) == {"1", "x"}
    page.keyboard.press("x")
    expect(result).to_have_text("x:2")
    expect(chip).to_have_count(1)


SHIFTING_CONTROL_MODULE = """\
import { Component, Effect, Html, Mount, Schema } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps } from '/runtime/effect-widget.js';
import { offer } from '/runtime/lib/controls.js';
import { keepsText } from '/runtime/lib/keeps.js';

const { setContributedCommands } = await window.__lfCheckApi();

const ShiftingMount = Mount.make('test/ShiftingControl', { args: {} }, (node) =>
  Effect.suspend(() => {
    const host = node.closest('lf-keyboard-probe');
    if (!host) return Effect.succeed(Component.noop);
    const neighbour = offer('button', '', 'Neighbour');
    const control = offer('button', '', 'Apply');
    const result = offer('output', '', '0');
    node.append(neighbour, control, result);
    const scope = { title: 'In the probe', rows: [{
      id: 'probe.apply', title: 'Apply', contextKeys: ['1'], control,
      bindingBadge: null, run: () => keepsText(result, 'Applied'),
    }] };
    host.shift = (by) => { control.style.translate = by; setContributedCommands(host, scope); };
    setContributedCommands(host, scope);
    return Effect.acquireRelease(Effect.succeed(Component.noop), () =>
      Effect.sync(() => setContributedCommands(host, null)),
    );
  }),
);

const ShiftingProbe = Html.component({
  name: 'ShiftingProbe',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => h.div.style({ display: 'contents' }).onMount(ShiftingMount({})),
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
    page.locator("#probe").evaluate("probe => probe.shift('80px 0')")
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
    page.locator("#probe").evaluate("probe => probe.shift('')")
    assert side() == "right"


PRESSED_CONTROL_MODULE = """\
import { Html, Schema, UiSchema } from '/vendor/effect-ui.js';
import { Contribute, defineWidget, widgetProps } from '/runtime/effect-widget.js';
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
    h.div
      .style({ display: 'flex', gap: 'var(--lf-sp-2)' })
      .onMount(
        Contribute({
          keys: {
            title: 'In the probe',
            rows: [
              {
                id: 'probe.apply',
                title: 'Build this spacing',
                contextKeys: ['1'],
                control: '[data-probe-apply]',
                bindingBadge: null,
                message: Msg.Apply(),
              },
            ],
          },
        }),
      )
      .children(
        h.button.attrs(offerAttributes('button', 'lf-btn lf-commit')).children('Reset all defaults'),
        h.button
          .attrs(offerAttributes('button', 'lf-btn lf-commit'))
          .attr('data-probe-apply', '')
          .children('Build this spacing'),
        h.output
          .attrs(offerAttributes('output', ''))
          .children(model.applied ? 'Applied' : '0'),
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
