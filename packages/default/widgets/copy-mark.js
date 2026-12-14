/* Compiled from copy-mark.ts by build/typescript.mjs; edit that file. */ /* A block's Copy, which the widget that draws the block draws with it: a mark that
 * copies the block's words, in the toolbar the widget draws over the block
 * (`.lf-mark-bar`, integration.css), and the Command a key that copies runs, which
 * presses it as a click would. Enter on the block is that key where the widget binds it
 * (`withKeys`), and the block names it (`keys.control`). */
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

/** Presses the widget's Copy, for a key that copies its block. */
export const PressCopy = Command.make("PressCopy", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const copy = Option.getOrNull(yield* refs.lookup(Copy));
    copy?.click();
    return Component.noop;
  }),
);
