import {
  ADDRESSABLE,
  DIRECT_PRESSES,
  inChrome,
  drawnItems,
  drawsAbsentParts,
  pageDocument,
  inPage,
  takesLetters,
  typesText,
  visualPartProblems,
  visualParts,
} from "/runtime/check-api.js";
import { innermostAt, under, upFrom } from "/runtime/lib/shadow-tree.js";
import { at as locate } from "./locate.js";
import { openRoots } from "./open-roots.js";

const PAINT_PROBE = "--_leaf-render-paint-value";
/** @param {HTMLElement | SVGElement} element @param {string} property @param {string} value */
const validPaint = (element, property, value) => {
  const hadStyle = element.hasAttribute("style");
  const prior = element.style.getPropertyValue(PAINT_PROBE);
  const priority = element.style.getPropertyPriority(PAINT_PROBE);
  try {
    element.style.setProperty(PAINT_PROBE, value);
    const resolved = getComputedStyle(element).getPropertyValue(PAINT_PROBE).trim();
    return resolved !== "" && CSS.supports(property, resolved);
  } finally {
    if (prior) element.style.setProperty(PAINT_PROBE, prior, priority);
    else element.style.removeProperty(PAINT_PROBE);
    if (!hadStyle && !element.getAttribute("style")) element.removeAttribute("style");
  }
};

/** @param {Element} element */
const renderedAt = (element) => {
  const ancestors = [];
  /** @type {Element | null} */
  let current = element;
  for (; current;) {
    ancestors.push(current);
    current = upFrom(current);
  }
  const owner =
    ancestors.find((el) => el.matches(ADDRESSABLE) && el.localName.includes("-")) ??
    ancestors.find((el) => el.matches(ADDRESSABLE)) ??
    element;
  return {
    at: locate(owner),
    part:
      ancestors.find((el) => el.hasAttribute("data-id"))?.getAttribute("data-id") ?? "",
  };
};

// A generated SVG crosses two boundaries before its paint reaches the user: a widget
// turns authored data into attributes, then the page's cascade resolves their custom
// properties. Resolve each value through a temporary custom property in the element's
// live cascade, then let the browser validate the resulting tokens for that property.
export function invalidPaints() {
  if (!pageDocument()) return [];
  const properties = [
    "color",
    "fill",
    "flood-color",
    "lighting-color",
    "stop-color",
    "stroke",
  ];
  const found = [];
  /** @param {Element} element @returns {element is SVGElement} */
  const svgElement = (element) => element.namespaceURI === "http://www.w3.org/2000/svg";
  for (const root of openRoots(document))
    for (const element of root.querySelectorAll(
      "[color], [fill], [flood-color], [lighting-color], [stop-color], [stroke], [style]",
    )) {
      if (!svgElement(element)) continue;
      for (const property of properties) {
        const value =
          element.style.getPropertyValue(property).trim() ||
          element.getAttribute(property)?.trim();
        if (!value || !/\bvar\(/i.test(value) || validPaint(element, property, value))
          continue;
        found.push({
          code: "invalid-paint",
          ...renderedAt(element),
          element: element.localName,
          property,
          value,
        });
      }
    }
  return found;
}

// state/visual-parts.js reads each declaration, so a part the gate accepts is one the page
// can anchor and travel to.
/** @param {Readonly<Record<string, import("../../../browser/types/contract.js").WidgetDeclaration>>} declarations */
export const invalidVisualProviders = (declarations) =>
  Object.entries(declarations)
    .filter(([, entry]) => entry.visual)
    .flatMap(([tag]) =>
      [...document.querySelectorAll(tag)].map((el) => ({
        code: "visual-parts",
        at: locate(el),
        problems: visualPartProblems(el),
      })),
    )
    .filter((instance) => instance.problems.length);

// What each widget that declares `visual` or `inputs` draws now, by its id
// (`records/render-reading.ts`): `parts`, the parts it offers a thread, which `leaf page
// state` lists; `whole`, whether the page puts a thread on a part the visual didn't draw
// on the whole visual (`drawsAbsentParts`) rather than nowhere; and `items`, the items of
// its data (`drawnItems`). `leaf thread create --part` reads them to refuse a part the
// page would show nowhere. The parts are those the page's picker offers (`visualParts`),
// so a visual that admits none lists none. A widget with no id can't be named, so it is
// left out.
/** @param {Readonly<Record<string, import("../../../browser/types/contract.js").WidgetDeclaration>>} declarations */
export const drawnVisuals = (declarations) =>
  Object.fromEntries(
    Object.entries(declarations)
      .filter(([, entry]) => entry.visual || entry.inputs)
      .flatMap(([tag]) => [...document.querySelectorAll(`${tag}[id]`)])
      .filter(inPage)
      .map((el) => [
        el.id,
        {
          parts: visualParts(el).map(({ id, label }) => ({ id, label })),
          whole: drawsAbsentParts(el),
          items: drawnItems(el),
        },
      ]),
  );

// What the press pass leaves unpressed: a link, which takes the user elsewhere rather
// than doing something on the page, and a media player's own controls.
const UNPRESSED = "a[href], [role='link'], audio, video";
// How many controls of one widget the pass presses at most, so a widget whose presses
// keep drawing controls under new names, as a counter does, ends the pass.
const PRESSES_PER_WIDGET = 24;

/** What to call a control in a finding: the words it says, up to the first forty. A
 * field's own words are what it holds, or a select's options, so a field goes by what
 * names it.
 * @param {HTMLElement} control */
const pressName = (control) => {
  const field = takesLetters(control) || control.localName === "input";
  for (const said of [
    control.getAttribute("aria-label"),
    field ? null : control.textContent,
    control.getAttribute("title"),
    control.getAttribute("placeholder"),
    control.getAttribute("name"),
  ]) {
    const words = said?.replace(/\s+/g, " ").trim() ?? "";
    if (words) return words.length > 40 ? `${words.slice(0, 39)}…` : words;
  }
  return locate(control);
};

// The next control in one of `tags`' widgets that the press pass
// (`server/render/widget-quality.ts`) has yet to press, as the page stands now, or null
// once none is left. A control is one the user presses directly (`DIRECT_PRESSES`) but
// not one `UNPRESSED` names, and belongs to the nearest Leaf widget holding it. `pressed` lists each control pressed so far as its widget
// and its name, so a control drawn again under the same name isn't pressed twice,
// while a press that replaces a widget's controls, as a confirm does, leaves the new
// ones to press next. Only a control the user could press now is chosen: shown,
// enabled, and, once scrolled into view, what a pointer meets at its centre, so nothing
// such as an open popover covers it. The reading says where to press it, and for a
// control that takes typed words (`typesText`), words that fit it.
/** @param {string[]} tags @param {[string, string][]} pressed */
export function nextPress(tags, pressed) {
  const own = new Set(tags);
  const done = new Set(pressed.map(([owner, name]) => `${owner} ${name}`));
  /** @type {Map<string, number>} */
  const presses = new Map();
  for (const [owner] of pressed) presses.set(owner, (presses.get(owner) ?? 0) + 1);
  for (const root of openRoots(document))
    for (const control of root.querySelectorAll(DIRECT_PRESSES)) {
      if (
        !(control instanceof HTMLElement) ||
        control.matches(UNPRESSED) ||
        control.matches(":disabled, [aria-disabled='true']") ||
        inChrome(control)
      )
        continue;
      /** @type {Element | null} */
      let holder = control;
      while (holder && !holder.localName.startsWith("lf-")) holder = upFrom(holder);
      if (!holder || !own.has(holder.localName)) continue;
      const owner = locate(holder);
      const name = pressName(control);
      if (
        done.has(`${owner} ${name}`) ||
        (presses.get(owner) ?? 0) >= PRESSES_PER_WIDGET ||
        !control.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      )
        continue;
      control.scrollIntoView({ block: "center", inline: "center" });
      const box = control.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      if (!under(innermostAt(document.elementFromPoint(x, y), x, y), control)) continue;
      const words = !typesText(control)
        ? null
        : control instanceof HTMLInputElement && control.type === "number"
          ? "1"
          : "Example";
      return { tag: holder.localName, id: holder.id, owner, name, x, y, words };
    }
  return null;
}
