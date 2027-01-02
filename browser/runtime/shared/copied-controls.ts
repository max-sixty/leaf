/* The controls of an exported page that nothing answers: each stands grayed, and one tip,
   placed by CSS alone, says why at whichever the reader points at. */
import { actionClass } from "./control-faces.js";
import { setAttrIfChanged } from "../lib/dom-diff.js";

const COPY =
  "This is a copy, so its controls don’t work. To answer, reply to the message it came with.";

// What closes the dialog it stands in, by the browser alone.
const DISMISSES = "dialog form[method=dialog i] *, dialog form [formmethod=dialog i]";

// What the browser itself answers is left out.
const IDLE = `:is(button:not([role]), input:not([type=hidden]), select, textarea, leaf-text, [role=button], [role=checkbox], [role=radio], [role=switch], [role=slider], [role=tab]):not(a, summary, [popovertarget], [commandfor], ${DISMISSES})`;

// A row whose whole face presses the control in it.
const FACE = '[data-lf-focus-face=""]';

const sheet = new CSSStyleSheet();
sheet.replaceSync(`
  [data-lf-shut] {
    cursor: not-allowed !important;
    /* Draws nothing, but moves the tip in WebKit (browser-support.md). */
    transition: column-rule-color 50ms;
  }
  [data-lf-shut]:not([type=radio][checked]) { opacity: 0.5; }
  [data-lf-shut]:is(label, .${actionClass("row")}, [type=checkbox][checked], [aria-checked="true"], [aria-pressed="true"]) { opacity: 1; }
  label:has([data-lf-shut]:disabled) { color: var(--lf-muted) !important; }
  [data-lf-focus-face=""]:has([data-lf-focus-face="control"][data-lf-shut]:not([aria-checked="true"])) {
    background-color: var(--lf-chip) !important;
  }
  [data-lf-shut]:hover,
  :is([data-lf-shut]:focus, ${FACE}:focus [data-lf-shut]):not(:has([data-lf-shut]:hover) *) {
    anchor-name: --lf-shut;
    column-rule-color: transparent;
  }
  .lf-copy-tip {
    position: fixed;
    position-anchor: --lf-shut;
    inset: auto auto 200vh 8px;
    bottom: calc(anchor(top, 200vh) + 6px);
    left: clamp(8px, anchor(left, 0px), 100vw - 17rem - 8px);
    position-try-fallbacks: flip-block;
    z-index: 2147483647;
    inline-size: 17rem;
    pointer-events: none;
    visibility: hidden;
  }
  :is([data-lf-shut]:is(:hover, :focus), :has([data-lf-shut]:is(:hover, :focus), ${FACE}:focus [data-lf-shut])) ~ .lf-copy-tip {
    visibility: visible;
  }
`);

function shut(control: HTMLElement): void {
  const tree = control.getRootNode() as Document | ShadowRoot;
  // An open dialog or popover covers a tip that stands outside it.
  const layer =
    control.closest("dialog, [popover]") ??
    (tree instanceof Document ? tree.body : tree);
  if (!layer.lastElementChild?.matches(".lf-copy-tip")) {
    const tip = document.createElement("div");
    tip.className = "lf-copy-tip lf-preview-face";
    tip.textContent = COPY;
    layer.append(tip);
  }
  if (!tree.adoptedStyleSheets.includes(sheet))
    tree.adoptedStyleSheets = [...tree.adoptedStyleSheets, sheet];
  control.setAttribute("data-lf-shut", "");
  control.setAttribute("aria-description", COPY);
  setAttrIfChanged(control, "aria-disabled", "true");
  control.closest(FACE)?.setAttribute("tabindex", "-1");
  if (control.tabIndex < 0) control.tabIndex = 0;
  if (control.matches("input:not(:read-write)")) {
    const field = control as HTMLInputElement;
    // A picked radio button can't be unpicked, so it keeps its look.
    field.disabled = !control.matches("[type=radio][checked]");
    for (const label of field.labels!) {
      label.setAttribute("data-lf-shut", "");
      label.tabIndex = 0;
    }
  } else {
    control.toggleAttribute("readonly", true);
    for (const option of control.querySelectorAll("option"))
      option.disabled = !option.selected;
    // Or a press or Enter would reload the page, or close the dialog the form is in.
    control.setAttribute("form", "");
  }
}

// Another server's address is the only one a copy can still send to, since an address
// relative to the page names the copy itself.
const sends = (form: HTMLFormElement, by?: Element | null) =>
  /^\s*(?:https?|mailto):/i.test(
    by?.getAttribute("formaction") ?? form.getAttribute("action") ?? "",
  );

/** Keeps an unanswered form of a copy that runs scripts from reloading it. */
export function shutUnsent(event: SubmitEvent): void {
  const { submitter } = event;
  if (
    event.defaultPrevented ||
    submitter?.matches(DISMISSES) ||
    sends(event.target as HTMLFormElement, submitter)
  )
    return;
  event.preventDefault();
  if (submitter) shut(submitter);
}

/** Shuts a control that would record something as the reader reaches it, in a copy that
 *  runs scripts, where its owner draws it again: one drawn disabled in a widget that
 *  `records` names or in Leaf's margin, or a message box, which a copy closes. Leaf draws
 *  others disabled for reasons of their own, such as a step past the last match, and an
 *  author's form holds ones that its script turns on again. */
export function shutUnrecorded(reached: Element, records: readonly string[]): void {
  const shuts =
    "[data-lf-gen]:disabled, :is([data-lf-gen], [data-lf-question] *)[aria-disabled=true], .lf-compose-seat leaf-text";
  const control =
    reached.closest<HTMLElement>(shuts) ??
    reached.closest(FACE)?.querySelector<HTMLElement>(shuts);
  const owner = [...records, ".lf-compose-seat", ".lf-margin-entry"].join();
  if (control?.closest(owner) && !control.hasAttribute("data-lf-shut")) shut(control);
}

export function shutControls(tree: Document | ShadowRoot): void {
  // The box a `leaf-text` stands in is the control the reader sees, so its host says why.
  if (tree instanceof ShadowRoot && tree.host.localName === "leaf-text")
    tree.querySelector("textarea")?.toggleAttribute("readonly", true);
  else
    for (const control of tree.querySelectorAll<HTMLInputElement>(IDLE)) {
      const { form } = control;
      const by = control.matches("button") ? [control] : [...(form?.elements ?? [])];
      if (!form || !by.some((sender) => sends(form, sender))) shut(control);
    }
}
