/* Leaf's copy control: a native `<button>` that copies its `value` (or a referenced
 * element's text) to the clipboard and shows the result on its own face, swapping its
 * symbol to a check or a cross for a moment, while Leaf says the same words in its
 * status line and live region, since focus need not be on the control to have pressed
 * it. Every copy Leaf offers is this one control, so a code block and the floating
 * panel's About rows look and answer alike.
 * A control wired onto a button an Effect UI view drew keeps that press's face.
 * A failed copy remains an error after the control's transient face changes again. */
import { offerAction } from "../lib/controls.js";
import { actionIcon, setIcon } from "../lib/icon-paths.js";
import { keeps } from "../lib/keeps.js";
import { Notifications } from "./notifications.js";
import { Errors } from "./errors.js";
import { getService } from "../base/document-context.js";
import { focused, focusDestination } from "../dom/focus.js";
import { MESSAGE_BODY } from "../base/ui-marks.js";
import { readAtom } from "../base/state-atom.js";
import { nativeLayerHolding } from "../lib/shadow-tree.js";
import { strictRef } from "../lib/effect-helpers.js";
import {
  Command,
  Component,
  Effect,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
} from "/vendor/effect-ui.js";

// How long a symbol copy button shows its check or cross before returning to its rest
// icon, matching Web Awesome's default feedback window.
const FEEDBACK_MS = 1000;

// Plain HTTP on a machine name has no Clipboard API. A copy press can still use the
// browser's selection command there. Embedded samples deliberately cannot write the
// clipboard, so a frame never bypasses its own permission path.
const copiesThroughSelection = () =>
  !navigator.clipboard?.writeText && window === window.top;
/** Whether a copy control can copy here, through the Clipboard API or the selection
 * command; a surface that offers a copy only where one can work asks this. */
export const canCopy = () =>
  Boolean(navigator.clipboard?.writeText) || copiesThroughSelection();

function copyThroughSelection(value: string, trigger: Element) {
  if (!value) return false;
  const selection = document.getSelection();
  const ranges = selection
    ? Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i))
    : [];
  const before = focused(readAtom);
  const field = document.createElement("textarea");
  field.value = value;
  // iOS Safari raises the keyboard for an editable field and zooms into one set
  // smaller than 16px, and its `select()` can select nothing, so the field is read-only
  // at 16px and selected by range, as clipboard.js and copy-text-to-clipboard do.
  field.readOnly = true;
  field.style.cssText = "position: fixed; left: -9999px; top: 0; font-size: 16px";
  // Leaf's own, wherever it stands, so the moment it holds focus isn't the page's.
  field.dataset.lfRuntime = "";
  // A modal makes the rest of the document inert, including a field at body level.
  (nativeLayerHolding(trigger) ?? document.body).append(field);
  try {
    focusDestination(field, "return");
    field.setSelectionRange(0, value.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
    selection?.removeAllRanges();
    for (const range of ranges) selection?.addRange(range);
    if (before?.isConnected) focusDestination(before, "return");
  }
}

async function writeClipboard(value: string, trigger: Element): Promise<boolean> {
  if (!value) return false;
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      return false;
    }
  }
  return copiesThroughSelection() ? copyThroughSelection(value, trigger) : false;
}

type CopyOutcome = "copied" | "error";

type WireCopyOptions = {
  value?: string | undefined;
  success: string;
  error: string;
  action?: string | undefined;
  from?: string | undefined;
  beforeCopy?: (() => string) | undefined;
};

function textFrom(button: HTMLElement, from: string) {
  const message = button.closest(MESSAGE_BODY);
  const scoped = message?.querySelector(`[id="${CSS.escape(from)}"]`) ?? null;
  if (scoped) return scoped.textContent ?? "";
  const root = button.getRootNode();
  const target =
    (root instanceof Document || root instanceof ShadowRoot
      ? root.getElementById(from)
      : null) ?? document.getElementById(from);
  return target?.textContent ?? "";
}

/** Wire clipboard copy, transient symbol feedback, notices and outcomes on `button`.
 *  Reads current options via `current` so Mount argument updates take effect immediately.
 *  Returns a teardown (`stop`) that removes the listener and cancels any pending icon
 *  reset. */
function wireCopy(
  button: HTMLButtonElement,
  current: () => WireCopyOptions,
  onOutcome?: (outcome: CopyOutcome) => void,
) {
  let active = true;
  let resetTimer: ReturnType<typeof setTimeout> | null = null;
  let restLabel: string | null = null;
  const clearReset = () => {
    if (resetTimer !== null) {
      clearTimeout(resetTimer);
      resetTimer = null;
    }
  };
  const showFeedback = (copied: boolean, action: string, words: string) => {
    clearReset();
    keeps(button, "data-lf-copy-status", copied ? "success" : "error");
    if (restLabel === null && button.hasAttribute("aria-label"))
      restLabel = button.getAttribute("aria-label");
    if (restLabel !== null) keeps(button, "aria-label", words);
    const icon = button.querySelector(":scope > svg[data-lf-icon]");
    const nextIcon = copied ? "check" : "cross";
    if (icon && icon.getAttribute("data-lf-icon") !== nextIcon) setIcon(icon, nextIcon);
    resetTimer = setTimeout(() => {
      resetTimer = null;
      keeps(button, "data-lf-copy-status", null);
      if (restLabel !== null) {
        keeps(button, "aria-label", restLabel);
        restLabel = null;
      }
      const restIcon = actionIcon(action);
      if (icon && icon.getAttribute("data-lf-icon") !== restIcon)
        setIcon(icon, restIcon);
    }, FEEDBACK_MS);
  };
  const copy = async () => {
    const {
      value: explicit,
      success,
      error,
      action = "copy",
      from,
      beforeCopy,
    } = current();
    const value = beforeCopy
      ? beforeCopy()
      : explicit !== undefined
        ? explicit
        : button.value || (from ? textFrom(button, from) : "");
    const copied = await writeClipboard(value, button);
    if (!active) return;
    showFeedback(copied, action, copied ? success : error);
    if (copied) getService(Notifications).notice(success);
    else getService(Errors).raiseError(error);
    onOutcome?.(copied ? "copied" : "error");
    button.dispatchEvent(
      copied
        ? new CustomEvent("lf-copy", {
            bubbles: true,
            composed: true,
            detail: { value },
          })
        : new Event("lf-copy-error", { bubbles: true, composed: true }),
    );
  };
  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || button.disabled) return;
    void copy();
  };
  button.addEventListener("click", onClick);
  return {
    stop: () => {
      active = false;
      button.removeEventListener("click", onClick);
      clearReset();
    },
  };
}

type CopyOptions = {
  label?: string;
  success: string;
  error: string;
  action?: string;
  role: LeafActionRole;
};

/** Build a native copy button for retained DOM, such as a code block or heading.
 *  It wears the face of `role` and shows `action`'s symbol. */
export function copyControl(
  className: string,
  { label, success, error, action = "copy", role }: CopyOptions,
): HTMLButtonElement {
  const button = offerAction(role, className, label, { action });
  wireCopy(button, () => ({ success, error, action }));
  return button;
}

const BeforeCopy = strictRef<() => string>(
  (value): value is () => string => typeof value === "function",
);

const CopyMountArgs = {
  value: Schema.optional(Schema.String),
  success: Schema.String,
  error: Schema.String,
  action: Schema.optional(Schema.String),
  from: Schema.optional(Schema.String),
  beforeCopy: Schema.optional(BeforeCopy),
};

/** Wire Leaf's copy behavior on a `<button>` an Effect UI view drew (`actionPress` or
 *  `pressAttributes`): its value (or `from` element id, or `beforeCopy` callback),
 *  outcome messages, and optional `action` symbol to restore after feedback. A key that
 *  copies presses the button with `PressCopy`. */
export const PresentCopy = Mount.make(
  "PresentCopy",
  { args: CopyMountArgs },
  (button: HTMLButtonElement, args, changes) =>
    Effect.gen(function* () {
      let latest: WireCopyOptions = args;
      const { stop } = wireCopy(button, () => latest);
      yield* Effect.addFinalizer(() => Effect.sync(stop));
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          latest = next;
        }),
      );
      return Component.noop;
    }),
);

/** Presses the copy button `ref` names in the issuing component, as a click would, for a
 *  key that copies what the button copies: its words, its status line and its own face
 *  say the result, as a pointer's press does. */
export const PressCopy = Command.make(
  "PressCopy",
  { args: { ref: Renderer.Ref } },
  ({ ref }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const button = Option.getOrNull(yield* refs.lookup(ref));
      if (button instanceof HTMLElement) button.click();
      return Component.noop;
    }),
);

/** Stream Mount wiring Leaf's copy behavior on a `<button>` and emitting `"copied"` or
 *  `"error"` on each press, for views that update their own state after a copy (such as
 *  closing the floating panel's menu or showing inline diagnostics copy status). */
export const WatchCopy = Mount.makeStream(
  "WatchCopy",
  { args: CopyMountArgs },
  (button: HTMLButtonElement, args, changes) =>
    Stream.callback<CopyOutcome>((queue) =>
      Effect.gen(function* () {
        let latest: WireCopyOptions = args;
        const { stop } = wireCopy(
          button,
          () => latest,
          (outcome) => Queue.offerUnsafe(queue, outcome),
        );
        yield* Effect.addFinalizer(() => Effect.sync(stop));
        yield* Effect.forkScoped(
          Stream.runForEach(changes, (next) =>
            Effect.sync(() => {
              latest = next;
            }),
          ),
        );
      }),
    ),
);
