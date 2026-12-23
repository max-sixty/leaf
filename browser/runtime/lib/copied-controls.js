/* Compiled from copied-controls.ts by build/typescript.mjs; edit that file. */ /* The controls of an exported page that nothing answers: each stands greyed and held
   still, and one tip per tree says why, placed by CSS alone at whichever the reader points
   at, taps or reaches by keyboard. */
import { keeps } from "./keeps.js";

const COPY =
  "This is a copy, so its controls don’t work. To answer, reply to the message it came with.";

const CONTROLS =
  "button:not([role]), input:not([type=hidden]), select, textarea, leaf-text, [role=button], [role=checkbox], [role=radio], [role=switch], [role=slider], [role=tab]";
// The fields that only `disabled` holds still. A picked radio button can't be unpicked, so
// it stays in the tab order and clear.
const PICKS =
  "input:not([type=submit], [type=button], [type=reset], [type=image], [type=radio]:checked)";

const sheet = new CSSStyleSheet();
sheet.replaceSync(`
  @media screen {
    [data-lf-shut] {
      cursor: not-allowed !important;
      opacity: 0.5;
      /* Draws nothing, but moves the tip in WebKit (browser-support.md). */
      transition: column-rule-color 50ms;
    }
    [data-lf-shut]:is(label, .lf-row, select, [readonly], :checked, [aria-checked="true"], [aria-pressed="true"]) { opacity: 1; }
    [data-lf-shut]:is(select, [readonly]),
    [data-lf-focus-face=""]:has([data-lf-focus-face="control"][data-lf-shut]:not([aria-checked="true"])) {
      background-color: var(--lf-chip) !important;
    }
    [data-lf-shut]:hover,
    :is([data-lf-shut]:focus, :focus > [data-lf-shut]):not(:has([data-lf-shut]:hover) *) {
      anchor-name: --lf-shut;
      column-rule-color: transparent;
    }
  }
  .lf-copy-tip {
    position: fixed;
    position-anchor: --lf-shut;
    z-index: 2147483647;
    inset: auto auto 200vh 8px;
    bottom: calc(anchor(top, 200vh) + 6px);
    left: clamp(8px, anchor(left, 0px), 100vw - 17rem - 8px);
    position-try-fallbacks: flip-block;
    box-sizing: border-box;
    inline-size: 17rem;
    padding: var(--lf-tip-pad);
    border-radius: var(--lf-r);
    background: var(--lf-card);
    color: var(--lf-ink);
    box-shadow: 0 0 0 1px var(--lf-border), var(--lf-raise-2);
    font: var(--lf-font-tip);
    text-align: start;
    pointer-events: none;
    visibility: hidden;
  }
  :is([data-lf-shut]:is(:hover, :focus), :has([data-lf-shut]:is(:hover, :focus), :focus > [data-lf-shut])) ~ .lf-copy-tip {
    visibility: visible;
  }
  @media print {
    [data-lf-shut] { opacity: 1 !important; }
    .lf-copy-tip { display: none; }
  }
`);

function shut(controls               )       {
  const [first] = controls;
  if (!first) return;
  const tree = first.getRootNode()                         ;
  if (!tree.adoptedStyleSheets.includes(sheet))
    tree.adoptedStyleSheets = [...tree.adoptedStyleSheets, sheet];
  for (const control of controls) {
    if (control.matches("[data-lf-shut]")) continue;
    control.setAttribute("data-lf-shut", "");
    // An open dialog or popover covers a tip that stands outside it.
    const layer =
      control.closest("dialog, [popover]") ??
      (tree instanceof Document ? tree.body : tree);
    if (![...layer.children].some((child) => child.matches(".lf-copy-tip"))) {
      const tip = document.createElement("div");
      tip.className = "lf-copy-tip";
      if (!tree.getElementById("lf-copy-tip")) tip.id = "lf-copy-tip";
      tip.role = "tooltip";
      tip.textContent = COPY;
      layer.append(tip);
    }
    const described = control.getAttribute("aria-describedby");
    control.setAttribute(
      "aria-describedby",
      described ? `${described} lf-copy-tip` : "lf-copy-tip",
    );
    control
      .closest             ('[data-lf-focus-face=""]')
      ?.setAttribute("tabindex", "-1");
    const field = control                    ;
    // Out of its form, no press or Enter there sends it. A radio button leaving its form
    // would join, and could unpick, another group of the same name.
    if (field.type !== "radio") control.setAttribute("form", "");
    for (const label of field.labels ?? []) label.setAttribute("data-lf-shut", "");
    if (control.matches("input:read-write, textarea")) field.readOnly = true;
    else if (control.matches(PICKS)) {
      field.disabled = true;
      for (const label of field.labels ?? []) label.tabIndex = 0;
    } else {
      keeps(control, "aria-disabled", "true");
      for (const option of control.querySelectorAll("option"))
        option.disabled = !option.selected;
      if (control.tabIndex < 0) control.tabIndex = 0;
    }
  }
}

const isSubmitter = (control         ) =>
  control.matches("button, input") &&
  /^(?:submit|image)$/.test((control                     ).type);

// Another server's address is the only one a copy can still send to, since an address
// relative to the page names the copy itself.
const sends = (form                 , by                 ) =>
  /^\s*(?:https?|mailto):/i.test(
    by?.getAttribute("formaction") ?? form.getAttribute("action") ?? "",
  );

const sendsAnywhere = (form                 ) =>
  [null, ...form.elements].some((by) => sends(form, by));

const dismisses = (form                 , by                 ) =>
  /^dialog$/i.test(by?.getAttribute("formmethod") ?? form.getAttribute("method") ?? "");

export function shutUnsent(event             )       {
  const form = event.target                   ;
  const { submitter } = event;
  if (event.defaultPrevented || sends(form, submitter) || dismisses(form, submitter))
    return;
  event.preventDefault();
  if (submitter) shut([submitter]);
}

// A widget draws its controls again as the page runs, so each is shut as the reader aims
// at it.
export function shutUnanswered({ target }       )       {
  const control = (target           ).closest             (
    '[data-lf-awaits] [data-lf-offer][aria-disabled="true"]',
  );
  if (control) shut([control]);
}

// Whether the browser itself does what `control` says, with no script to hear it.
function works(control         )          {
  if (control.matches("a[href], summary")) return true;
  const { form, popoverTargetElement, commandForElement, command } =
    control                     ;
  if (popoverTargetElement || (commandForElement && !command.startsWith("--")))
    return true;
  if (!form) return false;
  if (isSubmitter(control))
    return (
      sends(form, control) || (dismisses(form, control) && !!form.closest("dialog"))
    );
  return sendsAnywhere(form);
}

/** Shuts every control of `tree` that only a script would answer, and has each say so
 *  when the reader points at it, taps it or reaches it by keyboard. */
export function shutControls(tree                       )       {
  // The box a `leaf-text` stands in is the control the reader sees, so its host says why.
  if (tree instanceof ShadowRoot && tree.host.localName === "leaf-text") {
    for (const field of tree.querySelectorAll("textarea")) field.readOnly = true;
    return;
  }
  const idle = [...tree.querySelectorAll             (CONTROLS)].filter(
    (control) => !works(control),
  );
  for (const form of tree.querySelectorAll("form"))
    if (!sendsAnywhere(form)) form.setAttribute("method", "dialog");
  shut(idle);
}
