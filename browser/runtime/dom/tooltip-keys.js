/* Compiled from tooltip-keys.ts by build/typescript.mjs; edit that file. */ /* Escape's first step while a tooltip stands (lib/tooltip.js): the page's side of
   `StandingTooltips`, which each root that draws tooltips provides, the document's
   (document-root.js) and each of the chrome's own (readings/effect-root.js).

   Every tooltip under the root says whether it stands. While any does, the root offers
   putting them away at the keyboard's `hint` place, ahead of every other step, and Escape
   does nothing else (browser/AGENTS.md, "Pointing reads; pressing acts"). A press of it
   counts one more putting away, and every tooltip standing then closes, so the kit's own
   Escape never meets one: the keyboard takes the key first. */
import { Command, Component, Effect, Schema, UiSchema } from "/vendor/effect-ui.js";
import { StandingTooltips } from "../lib/tooltip.js";
import { KeyScope } from "./keyboard/key-reading.js";
import {
  KeyPress,
  KeyPresses,
  KeyReports,
  pressedRow,
  sayRan,
} from "./keyboard/key-scopes.js";

const scope = (standing         )           => ({
  scope: "hint",
  stands: "over",
  title: "A tooltip",
  rows: standing
    ? [
        {
          command: "hint.dismiss",
          title: "put the tooltip away",
          keys: ["Escape"],
          does: "runs",
        },
      ]
    : [],
});

const Said = Command.make("Tooltips.said", { args: { press: KeyPress } }, ({ press }) =>
  Effect.sync(() => {
    const row = pressedRow(press, scope(true));
    if (row) sayRan(row, press.binding);
    return Component.noop;
  }),
);

const TooltipKeysMessage = UiSchema.TaggedEnum({
  Reported: {},
  Pressed: { press: KeyPress },
});

/** The tooltips standing under a root, and Escape's step that puts them away. */
export const TooltipDismissal = Component.define({
  name: "StandingTooltips",
  model: Schema.Struct({ standing: Schema.Boolean, putAway: Schema.Number }),
  message: TooltipKeysMessage,
  reads: {
    keys: {
      provider: KeyReports,
      report: ({ standing }) => scope(standing),
    },
    pressed: {
      provider: KeyPresses,
      onChange: (press) => (press ? TooltipKeysMessage.Pressed({ press }) : undefined),
    },
  },
  shares: {
    key: StandingTooltips,
    schema: Schema.Number,
    value: ({ model }) => model.putAway,
    collects: {
      schema: Schema.Boolean,
      onChange: () => TooltipKeysMessage.Reported(),
    },
  },
  restore: false,
}).make({
  init: () => ({ standing: false, putAway: 0 }),
  update: {
    Reported: ($) => $.evolve({ standing: $.collected.some(Boolean) }),
    Pressed: ($, { press }) =>
      $.model.standing && pressedRow(press, scope(true))
        ? $.evolve({ putAway: $.model.putAway + 1 }).run(Said.make({ press }))
        : $.model,
  },
});
