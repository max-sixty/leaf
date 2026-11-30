/* Leaf's copy control: Web Awesome's copy button, which copies its `value` and shows
 * the result on its own face, a check or a cross where its copy icon stood, and Leaf
 * says the same words in its status line, since focus need not be on the control to
 * have pressed it. Every copy Leaf offers is this one control, so a code block and the
 * floating panel's About rows look and answer alike. Its icons are Leaf's
 * (icon-paths.js), its action's at rest and the check or cross for the result, since Web
 * Awesome's glyphs fill their box and stood larger than the icons beside them at one
 * size.
 * A control around a trigger of its own (`trigger`) draws nothing itself: Web Awesome
 * hides its button for it, and the trigger, a press built by its role, is the face. A
 * failed copy remains an error after the control's transient
 * face changes again; Web Awesome announces the outcome itself. */
import { offerActionElement, offerElement } from "../lib/controls.js";
import { actionElement, iconElement } from "../lib/icon-paths.js";
import { notice } from "./notifications.js";
import { raiseError } from "./errors.js";
import { focused, focusDestination } from "../dom/focus.js";
import { nativeLayerHolding } from "../lib/shadow-tree.js";
import { strictRef } from "../lib/effect-helpers.js";
import { Component, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";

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
  const before = focused();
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

type CopyOptions = {
  label?: string;
  success: string;
  error: string;
  action?: string;
  role?: LeafActionRole;
  trigger?: Element | boolean | null;
};

/** A copy control named `label` that says `success` or `error` once pressed. It wears
 * the face of `role` (`offerAction`), drawn with `action`'s symbol, which Web Awesome
 * takes from its slot as it names the control from `copyLabel`; or it is pressed
 * through `trigger`, a press its caller built by role, which Web Awesome shows in its
 * button's place. The caller may render the trigger itself, as the floating panel's
 * rows are, and passes `trigger: true` to say it will. A view that draws the copy
 * button itself, with its value, passes it as `copy`, as the transcript does
 * (records/thread/transcript.js). */
export function copyControl(
  className: string,
  {
    label = "",
    success,
    error,
    action = "copy",
    role = undefined,
    trigger = null,
  }: CopyOptions,
  copy: HTMLElementTagNameMap["wa-copy-button"] = document.createElement(
    "wa-copy-button",
  ),
) {
  if (Boolean(role) === Boolean(trigger))
    throw new TypeError("A copy control wears a role's face or wraps a trigger");
  if (role)
    offerActionElement(copy, role, className, undefined, { action, pressable: true });
  else offerElement(copy, className);
  // Web Awesome copies on a click of the button it draws, so a click on the host
  // itself, as Go-to's press is, presses that button: the host keeps the press
  // contract it opts into above (lib/controls.js, `offerElement`). A trigger is its
  // own press.
  if (role)
    copy.addEventListener("click", (event) => {
      if (event.composedPath()[0] === copy && !copiesThroughSelection())
        copyTrigger(copy)?.click();
    });
  // A role draws its action's symbol as the host's first child, which the copy icon's
  // slot then takes.
  const symbol =
    copy.querySelector(":scope > svg[data-lf-icon]") ??
    actionElement(action, "lf-copy-icon");
  const icons: [Element, string][] = [
    [symbol, "copy-icon"],
    [iconElement("check", "lf-copy-icon"), "success-icon"],
    [iconElement("cross", "lf-copy-icon"), "error-icon"],
  ];
  for (const [icon, slot] of icons) copy.append(Object.assign(icon, { slot }));
  if (trigger instanceof Element) copy.append(trigger);
  if (label) copy.copyLabel = label;
  copy.successLabel = success;
  copy.errorLabel = error;
  copy.tooltip = "none";
  // Web Awesome announces the result; Leaf puts the same words in its status line.
  copy.addEventListener("wa-copy", () =>
    notice(copy.successLabel || success, { announce: false }),
  );
  copy.addEventListener("wa-error", () =>
    raiseError(copy.errorLabel || error, { announce: false }),
  );
  // The code block attaches its source reader immediately after creating this host.
  // Register last so a press reads the current source while activation is still live.
  queueMicrotask(() =>
    copy.addEventListener(
      "click",
      (event) => {
        if (!copiesThroughSelection()) return;
        event.stopPropagation();
        if (event.defaultPrevented || copy.disabled || copy.isCopying) return;
        copy.isCopying = true;
        // What it copies: its value, or the words of the element it copies from.
        const value =
          copy.value || (copy.from && document.getElementById(copy.from)?.textContent);
        const copied = copyThroughSelection(value || "", copy);
        // Use the component's normal icon, announcement and lock reset.
        (copy as any).showStatus(copied ? "success" : "error");
        copy.dispatchEvent(
          copied
            ? new CustomEvent("wa-copy", {
                bubbles: true,
                composed: true,
                detail: { value },
              })
            : new Event("wa-error", { bubbles: true, composed: true }),
        );
      },
      { capture: true },
    ),
  );
  return copy;
}

/** The native default trigger, once Web Awesome has rendered the copy control. */
export function copyTrigger(
  copy: HTMLElementTagNameMap["wa-copy-button"] | null | undefined,
): HTMLButtonElement | null {
  return copy?.shadowRoot?.querySelector("button") ?? null;
}

/** Presses `copy` as its own trigger would, once it has drawn: a control made by the
 * press, or with a block the press stands on, has not drawn its button yet. */
export async function pressCopy(copy: HTMLElementTagNameMap["wa-copy-button"]) {
  await customElements.whenDefined(copy.localName);
  await copy.updateComplete;
  copyTrigger(copy)?.click();
}

const BeforeCopy = strictRef<() => string>(
  (value): value is () => string => typeof value === "function",
);

/** Web Awesome's copy button as an Effect UI view draws it, with what it copies,
 *  whether it is disabled, and its outcome's events. */
export const WaCopyButton = Html.customElement({
  tag: "wa-copy-button",
  properties: { value: Schema.String, disabled: Schema.Boolean },
  events: { "wa-copy": Schema.Struct({}), "wa-error": Schema.Struct({}) },
});

/** Leaf's copy control on a copy button a view drew (`WaCopyButton`): its place
 *  (`className`, where it has one), its name, what it says once pressed, its symbol
 *  (`action`, defaulting to `"copy"`), its face (Leaf's symbol or the press the view
 *  drew inside it via `trigger`), and an optional `beforeCopy` callback that supplies
 *  `copy.value` on click in the capture phase (for values that depend on live state at
 *  press time, such as the page's current address). Dresses the button before commit so
 *  focus placed by the same draw finds it ready; each keyed button keeps one value
 *  source (static `.value(...)` or `beforeCopy`) for its lifetime, while labels and
 *  `beforeCopy` stay current across redraws without re-wiring `copyControl`. */
export const PresentCopy = Mount.make(
  "PresentCopy",
  {
    args: {
      className: Schema.optional(Schema.String),
      label: Schema.String,
      success: Schema.String,
      error: Schema.String,
      action: Schema.optional(Schema.String),
      trigger: Schema.Boolean,
      beforeCopy: Schema.optional(BeforeCopy),
    },
    beforeCommit: true,
  },
  (copy: HTMLElementTagNameMap["wa-copy-button"], _args, changes) => {
    let readValue: (() => string) | undefined;
    let dressed = false;
    let onCaptureClick: (() => void) | null = null;
    return Stream.runForEach(changes, (next) =>
      Effect.sync(() => {
        readValue = next.beforeCopy;
        if (!dressed) {
          dressed = true;
          const { className = "", trigger, action, label, success, error } = next;
          if (trigger)
            copyControl(
              className,
              {
                label,
                success,
                error,
                ...(action !== undefined ? { action } : {}),
                trigger,
              },
              copy,
            );
          else
            copyControl(
              className,
              {
                label,
                success,
                error,
                ...(action !== undefined ? { action } : {}),
                role: "symbol",
              },
              copy,
            );
          // Registered synchronously right after `copyControl` so it runs in capture
          // phase ahead of `copyControl`'s microtask-queued selection fallback.
          if (readValue) {
            onCaptureClick = () => {
              if (readValue) copy.value = readValue();
            };
            copy.addEventListener("click", onCaptureClick, { capture: true });
          }
        } else {
          if (next.label && copy.copyLabel !== next.label) copy.copyLabel = next.label;
          if (copy.successLabel !== next.success) copy.successLabel = next.success;
          if (copy.errorLabel !== next.error) copy.errorLabel = next.error;
        }
      }),
    ).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (onCaptureClick)
            copy.removeEventListener("click", onCaptureClick, { capture: true });
        }),
      ),
      Effect.as(Component.noop),
    );
  },
);
