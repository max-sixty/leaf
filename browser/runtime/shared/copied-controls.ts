/* The controls of an exported page that nothing answers: each stands grayed, and one tip,
   placed by CSS alone, says why at whichever the reader points at. */
import { actionClass } from "./control-faces.js";
import { setAttrIfChanged } from "../lib/dom-diff.js";
import { openRoot } from "./shadow-tree.js";

/** What an exported page says where it can't take an answer: the maintainer's words, over
 *  any that say who sent the file or how to respond to it. */
export const NOT_LIVE = "This page isn’t live.";

// What closes the dialog it stands in, by the browser alone.
const DISMISSES = "dialog form[method=dialog i] *, dialog form [formmethod=dialog i]";

// What the browser itself answers is left out. An invoker command of the page's own
// (`--set`) needs the script that hears it.
const IDLE = `:is(button:not([role]), input:not([type=hidden]), select, textarea, [role=button], [role=checkbox], [role=radio], [role=switch], [role=slider], [role=tab]):not(a, summary, [popovertarget], [commandfor]:not([command^="--"]), ${DISMISSES})`;

const sheet = new CSSStyleSheet();
sheet.replaceSync(`
  [data-lf-shut] {
    cursor: not-allowed !important;
    /* Draws nothing, but moves the tip in WebKit (browser-support.md). */
    transition: column-rule-color 50ms;
  }
  [data-lf-shut]:not([type=radio][checked]) { opacity: 0.5; }
  [data-lf-shut]:is(label, [data-lf-said], [data-lf-echo], .${actionClass("row")}, [type=checkbox][checked], [aria-checked="true"], [aria-pressed="true"]) { opacity: 1; }
  label:has([data-lf-shut]:disabled) { color: var(--lf-muted) !important; }
  [data-lf-shut]:hover,
  :is([data-lf-shut]:focus, :focus > [data-lf-shut]):not(:has([data-lf-shut]:hover) *) {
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
  :is([data-lf-shut]:is(:hover, :focus), :has([data-lf-shut]:is(:hover, :focus), :focus > [data-lf-shut])) ~ .lf-copy-tip {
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
    tip.textContent = NOT_LIVE;
    layer.append(tip);
  }
  if (!tree.adoptedStyleSheets.includes(sheet))
    tree.adoptedStyleSheets = [...tree.adoptedStyleSheets, sheet];
  control.setAttribute("data-lf-shut", "");
  control.setAttribute("aria-description", NOT_LIVE);
  setAttrIfChanged(control, "aria-disabled", "true");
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

/** Shuts each link to a file that only the page's server can hand over
 *  (`leaf file bind`), in `tree` and the open shadow roots under it. */
export function shutFileLinks(tree: Document | ShadowRoot): void {
  for (const link of tree.querySelectorAll<HTMLElement>("*")) {
    const root = openRoot(link);
    if (root) shutFileLinks(root);
    if (!link.matches(':is(a, area)[href^="/files/"]')) continue;
    link.removeAttribute("href");
    link.setAttribute("role", "link");
    link.tabIndex = 0;
    shut(link);
  }
}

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

/** Shuts the button whose press asked Leaf to record or send something, which a widget may
 *  still draw in a copy that runs scripts. The press leaves it under the pointer or holding
 *  the focus. */
export function shutPressed(): void {
  const buttons = document.querySelectorAll<HTMLElement>("button, [role=button]");
  for (const button of buttons) if (button.matches(":hover, :focus")) shut(button);
}

export function shutControls(tree: Document | ShadowRoot): void {
  for (const control of tree.querySelectorAll<HTMLInputElement>(IDLE)) {
    const { form } = control;
    const by = control.matches("button") ? [control] : [...(form?.elements ?? [])];
    if (!form || !by.some((sender) => sends(form, sender))) shut(control);
  }
}
