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
import { PresentCopy } from "/runtime/widget-api.js";

/** The mark that copies `value`, named for `noun`, what the block holds; `ref` names it
 *  for a key that presses it (`PressCopy`). */
export const copyMark =      (
  h             ,
  {
    noun,
    value,
    ref,
  }                                                                        ,
) =>
  actionPress(
    h,
    "mark",
    "lf-code-copy",
    `Copy ${noun}`,
    { key: "copy", action: "copy" },
    (press) =>
      (ref ? press.ref(ref) : press).onMount(
        PresentCopy({
          value,
          success: `${noun.charAt(0).toUpperCase()}${noun.slice(1)} copied`,
          error: `Unable to copy ${noun}`,
        }),
      ),
  );

/** Presses the Copy `ref` names, for a key that copies the block. */
export const PressCopy = Command.make(
  "PressCopy",
  { args: { ref: Renderer.Ref } },
  ({ ref }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const copy = Option.getOrNull(yield* refs.lookup(ref));
      if (copy instanceof HTMLElement) copy.click();
      return Component.noop;
    }),
);
