/* Compiled from copied-controls.ts by build/typescript.mjs; edit that file. */ /* The controls of an exported page that nothing answers: each stands greyed, and one tip,
   placed by CSS alone, says why at whichever the reader points at. */
import { keeps } from "./keeps.js";

const COPY =
  "This is a copy, so its controls don’t work. To answer, reply to the message it came with.";

// What the browser itself answers is left out.
const IDLE =
  ":is(button:not([role]), input, select, textarea, leaf-text, [role=button], [role=checkbox], [role=radio], [role=switch], [role=slider], [role=tab]):not(a, summary, [popovertarget], [commandfor], dialog form[method=dialog i] *)";

const sheet = new CSSStyleSheet();
sheet.replaceSync(`
  [data-lf-shut] {
    cursor: not-allowed !important;
    opacity: 0.5;
    /* Draws nothing, but moves the tip in WebKit (browser-support.md). */
    transition: column-rule-color 50ms;
  }
  [data-lf-shut]:is(label, .lf-row, [checked], [aria-checked="true"], [aria-pressed="true"]) { opacity: 1; }
  label:has([data-lf-shut]:disabled:not([checked])) { color: var(--lf-muted) !important; }
  [data-lf-focus-face=""]:has([data-lf-focus-face="control"][data-lf-shut]:not([aria-checked="true"])) {
    background-color: var(--lf-chip) !important;
  }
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

function shut(control             )       {
  const tree = control.getRootNode()                         ;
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
  keeps(control, "aria-disabled", "true");
  control.closest('[data-lf-focus-face=""]')?.setAttribute("tabindex", "-1");
  if (control.tabIndex < 0) control.tabIndex = 0;
  if (control.matches("input:not(:read-write), select")) {
    const field = control                    ;
    field.disabled = true;
    for (const label of field.labels ) {
      label.setAttribute("data-lf-shut", "");
      label.tabIndex = 0;
    }
  } else {
    control.toggleAttribute("readonly", true);
    // Or a press or Enter would reload the page, or close the dialog the form is in.
    control.setAttribute("form", "");
  }
}

// Another server's address is the only one a copy can still send to, since an address
// relative to the page names the copy itself.
const sends = (form                         , by                 ) =>
  /^\s*(?:https?|mailto):/i.test(
    by?.getAttribute("formaction") ?? form?.getAttribute("action") ?? "",
  );

/** Keeps an unanswered form of a copy that runs scripts from reloading it. */
export function shutUnsent(event             )       {
  if (event.defaultPrevented || sends(event.target                   , event.submitter))
    return;
  event.preventDefault();
  if (event.submitter) shut(event.submitter);
}

/** Shuts an asking widget's control as the reader points at it, in a copy that runs
 *  scripts, where the widget draws its controls again. */
export function shutUnanswered({ target }       )       {
  const control = (target           ).closest             (
    '[data-lf-awaits] [data-lf-offer][aria-disabled="true"]:not([data-lf-shut])',
  );
  if (control) shut(control);
}

/** Shuts every control of `tree` that only a script would answer. */
export function shutControls(tree                       )       {
  // The box a `leaf-text` stands in is the control the reader sees, so its host says why.
  if (tree instanceof ShadowRoot && tree.host.localName === "leaf-text")
    tree.querySelector("textarea")?.toggleAttribute("readonly", true);
  else
    for (const control of tree.querySelectorAll                  (IDLE))
      if (!sends(control.form, control)) shut(control);
}
