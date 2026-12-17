/* Compiled from controls.ts by build/typescript.mjs; edit that file. */ /* Controls a module builds, marked so Leaf reads them as controls, and presses that
 * wear one of Leaf's control faces by their role (control-faces.js). DOM constructors
 * and attribute helpers write the same marks, so an Effect UI view and retained DOM
 * build one control alike. Views own content, attributes and handlers that these
 * writers do not name.
 *
 * A press the user activates, such as a button, is built by its role (`offerAction`,
 * `pressAttributes`, `actionPress`, `selectableOffer` with a face), so it wears the
 * face Leaf draws for that kind of press. `offer` marks a field, a box of controls, or
 * a press whose look the module draws itself.
 *
 * The marks are attributes and classes Leaf reads off the element. A module that marks
 * its own words writes the same attributes itself (extending-leaf.md, "Connection and Effect lifetimes"):
 *
 * - `lf-ui`, Leaf's chrome, and `lf-ui-face` on a native element, the default Leaf
 *   typography and ink; a custom-element host keeps its component-owned face and state
 *   styling.
 * - `data-lf-gen`, words the page's authored source lacks: the `wrote` reading leaves
 *   them out, and they are a passage cell of their own (readings/passages.js).
 * - `data-lf-offer`, how the press is spelled: the tag or input type for a native
 *   press, the tag for a custom host that opts into its own press contract, the role
 *   for a selectable one, and the empty string for the rest of the chrome a module
 *   builds. The theme's one pressable rule reads its value, and printing drops every
 *   element that wears it, so structure that isn't injected UI is built without these
 *   writers. */

import { RadioGroup,           } from "/vendor/effect-ui.js";
import { keeps } from "./keeps.js";
import { actionClass } from "./control-faces.js";
import { actionIcon, actionName, iconSvg, showAction } from "./icon-paths.js";
import { tooltip,                     } from "./tooltip.js";

// Native controls are the ordinary case. A widget gets their activation, disabled state,
// focus behavior, and platform accessibility contract without Leaf recreating any of it:
// ordinary buttons and links need no Leaf activation binding, nor does a
// `selectableOffer` with a button's role (`ROLE_BUTTON_OFFER`, below); one with another role
// registers its widget-specific keys. An input supplies its type here so the type and
// the pressability marker cannot disagree. Custom controls opt in (`pressable`) when
// their host exposes the complete activation method that the go-to sequence can call,
// `focus()` and `click()`.
// The marks a press or box of controls wears, as attributes: what `offer` writes
// on a node and what a view that builds its own elements, such as an Effect UI
// component's, sets (`pressAttributes` for a worded press). `type` is a button's or
// input's own type, where it has one; a button without one becomes `type="button"`.
export function offerAttributes(
  localName        ,
  cls         ,
  {
    type,
    pressable = false,
  }                                                                 = {},
)                         {
  const face = localName.includes("-") ? "" : " lf-ui-face";
  const buttonType = localName === "button" ? (type ?? "button") : undefined;
  return {
    ...(localName === "button" && type === undefined && { type: "button" }),
    class: `${cls ? `${cls} ` : ""}lf-ui${face}`,
    "data-lf-gen": "1",
    // Native summary is the browser's disclosure press, without a type property
    // or a specialized HTML element class. Its offer must name that same control.
    "data-lf-offer": pressable
      ? localName
      : (buttonType ??
        (localName === "summary"
          ? "summary"
          : localName === "input" && (type === "checkbox" || type === "radio")
            ? type
            : "")),
  };
}
// A button's or input's own type, which its marks follow.
const ownType = (node         ) =>
  node instanceof HTMLInputElement ||
  (node instanceof HTMLButtonElement && node.hasAttribute("type"))
    ? node.type
    : undefined;
const writeAttributes = (node         , attributes                        ) => {
  for (const [name, value] of Object.entries(attributes)) keeps(node, name, value);
};
// A native control, or a box of controls, built and marked: `offer(tag, className,
// label, inputType, pressable)`, where `inputType` is an input's type and `label` its
// words.














export function offer(
  tag        ,
  cls         ,
  label                ,
  inputType         ,
  pressable = false,
) {
  const node = document.createElement(tag);
  if (inputType !== undefined) {
    if (tag !== "input")
      throw new TypeError("only an input offer can declare an input type");
    node.setAttribute("type", inputType);
  }
  writeAttributes(node, offerAttributes(tag, cls, { type: ownType(node), pressable }));
  if (label !== undefined) node.textContent = label;
  return node;
}
// `label` names the press. A worded role shows it, and `offerAction` writes it as the
// words; the element writer leaves the words to whoever owns the element's content,
// such as a template. A symbol or mark says it as the accessible name, which its tooltip
// shows with the keys that press it (`actionPress`). It writes no `title`, since the
// browser would show a second tooltip beside that one; a press no view draws has no
// other, so the element writers write one (`roleElement`).
const roleAttributes = (
  localName        ,
  role                ,
  cls         ,
  label         ,
  options                                                                 ,
)                         => {
  const attributes = offerAttributes(localName, actionClass(role, cls), options);
  if (label !== undefined && (role === "symbol" || role === "mark")) {
    attributes["aria-label"] = label;
  }
  return attributes;
};
const roleElement =                    (
  node   ,
  role                ,
  cls         ,
  label         ,
  pressable = false,
)    => {
  writeAttributes(
    node,
    roleAttributes(node.localName, role, cls, label, {
      type: ownType(node),
      pressable,
    }),
  );
  // No view draws this press, so the browser's own tooltip says the name of one whose
  // face doesn't.
  if (label !== undefined && (role === "symbol" || role === "mark"))
    keeps(node, "title", label);
  return node;
};
// A worded press's marks as attributes, for a button a view builds itself, such as an
// Effect UI component's (runtime/effect-widget.js), with the words left to the view. A
// symbol or a mark draws its symbol, so a view builds it with `actionPress`.
export function pressAttributes(role                , cls         , label         ) {
  if (role === "symbol" || role === "mark")
    throw new TypeError(`A ${role} draws its symbol: use actionPress`);
  return roleAttributes("button", role, cls, label);
}
// Leaf's framed search field as the marks a view draws on a light-DOM wrapper and its
// native `<input type="search">`. `asSearchField` keeps the keys typed into the input
// with Leaf (dom/control-labels.js). Its prompt is Leaf's words, as an empty comment
// box's are, so the input wears Leaf's face (`data-lf-voice`, base/voice.js).
export const searchFieldMarks = (
  cls        ,
  {
    name,
    label,
    placeholder = label,
  }                                                                   ,
) => ({
  wrapper: {
    ...offerAttributes("div", `lf-search-field ${cls}`),
    "data-lf-focus-face": "",
  },
  input: {
    type: "search",
    class: "lf-search-input",
    name,
    "aria-label": label,
    placeholder,
    autocomplete: "off",
    spellcheck: "false",
    "data-lf-voice": "leaf",
    "data-lf-focus-face": "control",
  },
});

// Leaf's framed search field as an Effect UI view: the light-DOM wrapper, its native
// `<input type="search">` pre-marked from `marks`, and a Clear mark hidden while empty
// (that keeps focus in the field on mousedown). It returns the wrapper's builder, so a
// caller appends any trailing readings or controls with its own `.children` call.
export function searchFieldView                (
  h             ,
  marks                  ,
  {
    value,
    input,
    onClear,
  }



   ,
) {
  return h.div.attrs(marks.wrapper).children(
    input(h.input.attrs(marks.input)),
    actionPress(
      h,
      "mark",
      "lf-search-clear",
      "Clear entry",
      { action: "close", key: "clear-entry" },
      (press) =>
        press
          .attr("tabindex", "-1")
          .attr("data-lf-focus-face", "control")
          .attr("hidden", value ? undefined : "")
          .on("mousedown", () => undefined, { preventDefault: "always" })
          .on("click", onClear),
    ),
  );
}
// Leaf's segmented radio group as an Effect UI view: headless `RadioGroup` (`effect/ui/kit`)
// wearing Leaf's `.lf-radio-group` and word-role `<button role="radio">` face, with
// roving `tabindex`, RTL-aware arrow navigation and host focus.
export function radioGroup                   (
  h             ,
  {
    key,
    className,
    label,
    items,
    optionClass,
    value,
    checked,
    disabled,
    onPick,
    root,
    render,
  }

















   ,
) {
  const entries = items.map((item, index) => ({
    item,
    index,
    value: value(item, index),
  }));
  const selected =
    entries.find(({ item, index }) => checked(item, index))?.value ?? null;
  const byValue = new Map(entries.map((entry) => [entry.value, entry]));
  return RadioGroup(h, {
    ...(key === undefined ? {} : { key }),
    props: {
      value: selected,
      items: entries.map(({ value: itemValue }) => ({ value: itemValue })),
      disabled,
    },
    onEmit: {
      Picked: ({ value: picked }) => {
        const entry = byValue.get(picked);
        return entry ? onPick(entry.item, entry.index) : undefined;
      },
    },
    view: (parts) => {
      const group = parts.root(
        h.div
          .attrs(
            offerAttributes(
              "div",
              className ? `lf-radio-group ${className}` : "lf-radio-group",
            ),
          )
          .attr("aria-label", label),
      );
      return (root ? root(group) : group).children(
        entries.map(({ item, index, value: itemValue }) => {
          const button = parts.radio({
            element: h.button
              .attrs(pressAttributes("word", optionClass))
              .attr("value", itemValue),
            value: itemValue,
          });
          return render(button, item, { index, checked: itemValue === selected });
        }),
      );
    },
  });
}
// A press as a view builds it, with its tooltip: `actionPress(h, role, className, label,
// options, draw)`. `draw` takes the button wearing the role's face and gives it back
// with the view's attributes and handlers, and, for a role that says its label, its
// words. A symbol or a mark shows `action`'s symbol and says the action's name unless
// `label` says more, as `offerAction` builds one, so what the press shows and what it
// says can't drift apart.
//
// The tooltip (lib/tooltip.js) says what the face doesn't: a symbol's or a mark's
// accessible name, the keys that press it now and that its face doesn't show, and any
// `detail`. So a press that says its label draws one only for a key or a detail. `name`
// says more than the button can, as a shorter name than a listener hears. The other
// options are `tooltip`'s.







// What a press's tooltip says: `tooltip`'s options, and the action it shows.



export function actionPress                (
  h             ,
  role                ,
  className         ,
  label         ,
  { action, name, ...says }                       = {},
  draw                                                   = (press) =>
    press                       ,
)                     {
  const face = actionFace(role, label, action);
  const named = role === "symbol" || role === "mark";
  const button = h.button.attrs(roleAttributes("button", role, className, face.label));
  const drawn = draw(
    face.action === undefined
      ? button
      : button.children(
          iconSvg(
            h,
            actionIcon(face.action),
            role === "mark" ? "lf-mark-icon" : "lf-action-icon",
          ),
        ),
  );
  return tooltip(h, drawn, {
    ...says,
    name: name ?? (named ? drawn.elementAttrs["aria-label"] : undefined),
  });
}
const buildAction = (role                , cls         , label         ) => {
  const node = roleElement(document.createElement("button"), role, cls, label);
  if (label !== undefined && role !== "symbol" && role !== "mark")
    node.textContent = label;
  return node;
};


// A selectable offer's marks as attributes, for a span a view builds itself, such as an
// Effect UI component's: what `selectableOffer` writes, with the label and the tab
// stop left to the view.
export const selectableAttributes = (
  role                ,
  cls         ,
  face                 ,
)                         => ({
  role,
  class: [face && actionClass(face), cls, "lf-ui lf-ui-face"].filter(Boolean).join(" "),
  "data-lf-gen": "1",
  "data-lf-offer": role,
});
const selectableOfferElement = (
  node         ,
  role                ,
  cls         ,
  face                 ,
) => writeAttributes(node, selectableAttributes(role, cls, face));

// Some page words also act as controls: a tab name, a chosen mark, or the title of a
// settled decision. Chromium and Firefox begin a selection inside a button styled
// `user-select: text`, but WebKit, so Safari and every iOS browser, begins none inside a
// form control whatever its style (browser/browser-support.md, "Selecting words inside a
// button in WebKit"), so those few controls deliberately remain spans, focusable, with
// the role: `selectableOffer(role, className, label, face)`, where `face` is the role whose
// face a press wears, named last as every press names it, as in
// `selectableOffer("button", className, label, "row")`. One with a button's role takes a
// button's Enter and Space below (`ROLE_BUTTON_OFFER`), with Leaf or without, and any
// other role's widget, such as a tab's, supplies its own keys. Keeping this constructor
// separate makes selectable control text a visible design decision instead of the
// behavior of every injected control.
export const selectableOffer = (
  role                ,
  cls         ,
  label         ,
  face                 ,
) => {
  const node = document.createElement("span");
  selectableOfferElement(node, role, cls, face);
  node.tabIndex = 0;
  if (label !== undefined) node.textContent = label;
  return node;
};

// A button's keys for a span Leaf offers as a button (`selectableOffer("button", ...)` or
// a margin reading entry): Enter presses on keydown, Space on keyup (preventing scroll on
// keydown), as a default action on `window` so element and Leaf scopes still win first.
// A listener on the element would press first, and a widget that still binds the press
// would press twice. One gap is accepted: a listener that stops the key's propagation
// without preventing its default silences the press, where a native button would activate.
export const ROLE_BUTTON_OFFER = '[role="button"][data-lf-offer="button"]:not(button)';

const roleButtonOfferPressed = (ev               ) => {
  const target = ev.composedPath()[0];
  return target instanceof HTMLElement &&
    target.matches(ROLE_BUTTON_OFFER) &&
    target.getAttribute("aria-disabled") !== "true" &&
    !(ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey)
    ? target
    : null;
};
let spaceOnRoleButton                     = null;
addEventListener("keydown", (ev) => {
  const offer = roleButtonOfferPressed(ev);
  if (!offer || ev.defaultPrevented || ev.isComposing) return;
  if (ev.key === "Enter") {
    if (!ev.repeat) offer.click();
  } else if (ev.key === " ") {
    ev.preventDefault();
    spaceOnRoleButton = offer;
  }
});
addEventListener("keyup", (ev) => {
  if (ev.key !== " ") return;
  const offer = spaceOnRoleButton;
  spaceOnRoleButton = null;
  if (offer && offer === roleButtonOfferPressed(ev) && !ev.defaultPrevented)
    offer.click();
});

// A press that wears one of Leaf's control faces is built by its role, never by naming
// the face's classes: `offerAction(role, className, label, {action})`,
// `pressAttributes(role, className, label)`, or `actionPress(h, role, className, label,
// {action})`. `control-faces.js` lists the roles; `className` places the control and
// never restyles its face. A symbol or mark names its `action` (icon-paths.js,
// `ACTIONS`), whose symbol it shows and whose name it says as its accessible name and
// tooltip unless `label` says more. Whether a page's own press is a word or a symbol
// stays its author's call, so a page's "Done" may stay a word.










function actionFace(
  role                ,
  label                    ,
  action                    ,
) {
  if (role !== "symbol" && role !== "mark") {
    if (action !== undefined)
      throw new TypeError(`A ${role} says its label and shows no action's symbol`);
    return { label, action: undefined };
  }
  if (action === undefined) throw new TypeError(`A ${role} names the action it shows`);
  // Asked first, so an unknown action throws before the control is touched.
  const name = actionName(action);
  return { label: label ?? name, action };
}
const drawAction = (node         , role                , action        ) =>
  showAction(node, action, role === "mark" ? "lf-mark-icon" : "lf-action-icon");
export function offerAction(
  role                ,
  className         ,
  label         ,
  { action }                                  = {},
) {
  const face = actionFace(role, label, action);
  const node = buildAction(role, className, face.label);
  if (face.action !== undefined) drawAction(node, role, face.action);
  return node;
}
// The same face, symbol and name written onto an element the caller made, a custom
// host among them, which opts into the press contract as `offer`'s does (`pressable`).
export function offerActionElement                   (
  node   ,
  role                ,
  className         ,
  label         ,
  {
    action,
    pressable,
  }                                                                   = {},
) {
  const face = actionFace(role, label, action);
  roleElement(node, role, className, face.label, pressable);
  if (face.action !== undefined) drawAction(node, role, face.action);
  return node;
}

// A role's symbol whose action follows its state, as Expand all turns to Collapse
// all, takes its new symbol and name from its action:
// `nameAction(button, action, {label, className})`. It shows `action`'s symbol and
// says the action's name as accessible name, unless `label` says more, as a symbol
// role does, so the name and the symbol can't drift apart.
export function nameAction(
  control         ,
  action        ,
  {
    label,
    className,
  }                                                                 = {},
) {
  const name = label ?? actionName(action);
  keeps(control, "aria-label", name);
  keeps(control, "title", name);
  showAction(control, action, className);
}
