/* Compiled from copy-mark.ts by build/typescript.mjs; edit that file. */ /* A block's Copy, which the widget that draws the block draws with it: a mark that
 * copies the block's words, in the toolbar the widget draws over the block
 * (`.lf-mark-bar`, integration.css); Enter on the block, the row a widget binds with
 * `withKeys` and names on the block with `keys.control` (`copyRow`); and the Command its
 * message runs, which presses the mark as a click would (`PressCopy`). */
import {
  Command,
  Component,
  Effect,
  Html,
  Option,
  Renderer,
} from "/vendor/effect-ui.js";

import { actionPress } from "/runtime/lib/controls.js";
import { capitalized } from "/runtime/lib/words.js";
import { PresentCopy } from "/runtime/widget-api.js";

// One name for every widget's Copy: a ref resolves within the component that issued the
// Command, so two widgets' Copies never meet.
const Copy = Html.ref("copy", "button");

/** The mark that copies `value`, named for `noun`, what the block holds. */
export const copyMark =      (
  h             ,
  { noun, value }                                 ,
) =>
  actionPress(
    h,
    "mark",
    undefined,
    `Copy ${noun}`,
    { key: "copy", action: "copy" },
    (press) =>
      press.ref(Copy).onMount(
        PresentCopy({
          value,
          success: `${capitalized(noun)} copied`,
          error: `Unable to copy ${noun}`,
        }),
      ),
  );

/** The title of a code block's keys, as `?` and the hints group them, and the id of its
 *  Copy's key, which the block names (`keys.control`). */
export const CODE_BLOCK_KEYS = "On a code block";
export const COPY_KEY = "code.copy";

/** Enter, which copies the block the user is on as its Copy does, named for `noun`. A
 *  code block, link or button inside the block keeps its own Enter (`itself`). The
 *  widget's `update` answers `message` with `PressCopy`. */
export const copyRow =      (noun        , message     )                => ({
  id: COPY_KEY,
  keys: ["Enter"],
  title: `copy ${noun}`,
  message,
  itself: true,
});

/** Presses the widget's Copy, for a key that copies its block. */
export const PressCopy = Command.make("PressCopy", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const copy = Option.getOrNull(yield* refs.lookup(Copy));
    copy?.click();
    return Component.noop;
  }),
);
