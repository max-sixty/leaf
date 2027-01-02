/* Package-owned semantic parts of a rendered visual.
 *
 * A visual states one ordered inventory: the parts its nodes mark, or what the
 * element's `lfParts` says, read off the element at each reading so that a plain
 * element or another library's component states it without importing Leaf. Leaf
 * validates that inventory and derives
 * both directions it needs: a durable token resolves to the current rendered element,
 * and a rendered hit resolves to the nearest part it names. `surface` is the native
 * element whose paint Leaf should follow; it defaults to the semantic element, while a
 * package may name one descendant to exclude decorative paint from a compound part.
 * An inventory is often drawn from data, which can come to name two rows alike long after
 * its author tried it, and the readers here serve the whole page, as it starts and in
 * Select mode. So a part that can't be read costs itself alone: an id that two parts
 * share names neither, as a key two rows share names neither row, and a comment there is
 * on the picture. A reading tells the agent of what it left out, once.
 *
 * Leaf puts the user on a part's element as it travels to the part or hands them back
 * from a comment on it. A visual whose parts are no places to stand, as the marks round
 * a chart's points are not, names `focus(id)` and takes that focus itself: Leaf calls
 * `focus(id)` as it places focus on the visual and at no other time (dom/focus-targets.js,
 * `FocusDestination`), and the visual settles on the part, as a chart moves its
 * reading to the point even where it holds focus already. Its keys' steps between parts
 * are a walk, which it says as records/walk-position.ts has a package widget's walk say
 * it, and Leaf's readings of the part focus names follow those steps.
 *
 * A visual whose parts are too many to list, such as a chart's points, answers both
 * directions itself, so neither takes longer as the visual holds more. `find(id)`
 * returns the part a token names, drawing an element for it if it must, where Leaf
 * would otherwise search the inventory, and `read()` lists only the parts a reader may
 * pick from a list, which may be none. `at(node)` names the part a node of the visual
 * stands for where no element the inventory names holds it: a hit on a drawing that draws no
 * element per part, such as a line through its data, which Leaf's aim and a pointed
 * comment ask, or the visual itself, which focus on it asks (`focusedVisualPart`),
 * where the visual holds focus on one of its parts. A chart answers, by its own rule
 * (lf-chart.js), with the point or text the pointer is on, and with none where the
 * pointer is between its marks, so a press there comments on the whole chart.
 *
 * A visual that draws its parts over time (a timeline, an animation, a stepper) does not
 * hold every declared part at every moment. An Effect widget answers `Leaf` `Show` trips
 * (reporting `shown`), while a plain-HTML visual names `lfParts.reveal(id)`, which
 * synchronously settles the visual on a state whose inventory holds that part,
 * including cancelling a pending replacement of an already visible destination. A
 * visual that finds its parts draws only those its state holds, as a chart draws no
 * point before it has room, in a shut tab, and a chart whose body reads its width may
 * draw a datum at one width and not another. In either, a declared part missing from
 * the current state stands in for the whole visual, until travel asks for it or the
 * visual draws it, rather than detaching. A label reader can name an absent part in
 * Threads without changing the visual's state.
 *
 * A visual whose `lfParts` gives no `read` marks its parts instead: each node in its
 * light tree carrying `data-lf-part="<id>"` is the part of that id, named by its
 * `aria-label` or else its words, in document order. A mark under a visual standing
 * inside the source is that visual's, by the page's declarations.
 * Marks and `lfParts` are read as they stand, at each reading.
 *
 * A visual's declaration says which ids its parts may have (`visual.prefixes`). Each
 * reading here gives only the parts it admits, so nothing anchors to another. */

import { describeFailure } from "../lib/exception.js";
import { reportFailure } from "../lib/failure.js";
import { labelWords } from "../lib/text-format.js";
import { isWithin, upFrom } from "../lib/composed-tree.js";
import { answersShows } from "../base/ui-marks.js";
import { registry } from "./registry.js";

export type VisualPart = {
  id: string;
  element: Element;
  label: string;
  surface?: Element | null;
};
export type Parts = {
  read?: () => Iterable<VisualPart>;
  reveal?: (id: string) => void;
  label?: (id: string) => string | null | undefined;
  find?: (id: string) => VisualPart | null | undefined;
  at?: (node: Element) => VisualPart | null | undefined;
  focus?: (id: string) => void;
};

// The parts a source's nodes mark, less those under a visual standing inside it.
const markedParts = (source: Element): VisualPart[] =>
  [...source.querySelectorAll("[data-lf-part]")].flatMap((element) => {
    for (let at = element.parentElement; at && at !== source; at = at.parentElement)
      if (registry[at.localName]?.visual) return [];
    const id = element.getAttribute("data-lf-part") ?? "";
    const label = element.getAttribute("aria-label") ?? element.textContent;
    return [{ id, element, label }];
  });

/** What a source's `lfParts` says.
 *
 * `read()` returns ordered `{id, element, label, surface?}` records, where the
 * source's marks don't say them. `reveal(id)` settles the state that holds declared
 * part `id` before it returns, so the next `read` includes it and pending work cannot
 * retire it. It is called for visible destinations too. `label(id)` names a part
 * absent from the current state without revealing it. `find(id)` returns the record
 * for part `id` in the current state, or null, in place of a search of `read()`.
 * `at(node)` returns the record for the part a node of the visual stands for where no
 * element `read()` gives holds it, or null. `focus(id)` settles the visual on part
 * `id` as Leaf places focus on the visual for it. */
const partsOf = (source: Element): Parts | undefined => source.lfParts;

// The prefixes a visual's part ids start with, as its declaration names them, or none
// where it offers no parts.
const prefixesOf = (source: Element): readonly string[] | undefined =>
  registry[source.localName]?.visual?.prefixes;

/** Whether a visual's declared prefixes admit the part id `id`. */
export const admitsVisualPart = (source: Element, id: string) =>
  Boolean(prefixesOf(source)?.some((prefix) => id !== prefix && id.startsWith(prefix)));

/** Whether a part absent from the current state may still be drawn: on request, or
 * once the visual can. */
export const drawsAbsentParts = (source: Element) => {
  const parts = partsOf(source);
  return Boolean(parts?.reveal || parts?.find || answersShows(source));
};

/** Settle the requested part, even while old pixels await a replacement. */
export function revealVisualPart(source: Element, id: string) {
  if (admitsVisualPart(source, id)) partsOf(source)?.reveal?.(id);
  return visualPart(source, id);
}

/** Invalid records, or ids outside a provider's declared prefixes. A visual that
 * offers no part has none: with marks, an empty inventory is a state its drawing can
 * be in, and the picture is then one target. */
export function visualPartProblems(source: Element) {
  if (!prefixesOf(source)) return [];
  const { parts, problems } = inventoryOf(source);
  const outside = parts
    .map(({ id }) => id)
    .filter((id) => !admitsVisualPart(source, id));
  return [
    ...problems.slice(0, 1),
    ...(outside.length ? [{ kind: "unadmitted-parts", parts: outside }] : []),
  ];
}

type ReadPart = VisualPart & { surface: Element };
// One record as Leaf reads it, its label in the words a label reads and its surface
// named, or what is wrong with it. One with no label is called by its id, as a part that
// has gone is.
function readPart(
  source: Element,
  part: VisualPart,
  number: string | number,
): { part?: ReadPart; problem?: string } {
  const { id, element } = part;
  if (typeof id !== "string" || !id || /\s/.test(id))
    return { problem: `Visual part ${number} has no single-token id` };
  if (!(element instanceof Element) || element === source || !isWithin(element, source))
    return { problem: `Visual part ${id} has no descendant Element` };
  const surface = part.surface ?? element;
  if (!(surface instanceof Element) || !isWithin(surface, element))
    return { problem: `Visual part ${id} has no descendant Element surface` };
  const label = labelWords(part.label);
  return {
    part: { id, element, label: label || id, surface },
    ...(!label && { problem: `Visual part ${id} has no label` }),
  };
}

/** The source's inventory, as its `lfParts` reads it or as it marks its parts, and what is
 * wrong with the rest. */
function inventoryOf(source: Element) {
  const problems: string[] = [];
  let given: VisualPart[] = [];
  try {
    given = [...(partsOf(source)?.read?.() ?? markedParts(source))];
  } catch (error) {
    problems.push(describeFailure(error));
  }
  const byId = new Map<string, ReadPart | undefined>();
  const seenElements = new Set();
  const seenSurfaces = new Set();
  given.forEach((record, index) => {
    const { part, problem } = readPart(source, record, index + 1);
    if (problem) problems.push(problem);
    if (!part) return;
    const { id, element, surface } = part;
    if (byId.has(id)) {
      problems.push(`A visual source names part ${id} twice`);
      byId.set(id, undefined);
    } else if (seenElements.has(element))
      problems.push("A visual source names one element as two parts");
    else if (seenSurfaces.has(surface))
      problems.push("A visual source names one surface for two parts");
    else byId.set(id, part);
    seenElements.add(element);
    seenSurfaces.add(surface);
  });
  return { parts: [...byId.values()].filter((part) => part !== undefined), problems };
}

// What the agent was last told is wrong with each source.
const told = new WeakMap<Element, string>();
const tell = (source: Element, problem: string | undefined) => {
  if (problem === undefined || told.get(source) === problem) return;
  told.set(source, problem);
  // A reading runs inside others, such as an atom's.
  queueMicrotask(() => reportFailure(source, new TypeError(problem)));
};
const readInventory = (source: Element) => {
  const { parts, problems } = inventoryOf(source);
  tell(source, problems[0]);
  return parts;
};

/** The admitted parts in the inventory's order, which is also the order of the visual's
 * targets. */
export const visualParts = (source: Element) =>
  prefixesOf(source)
    ? readInventory(source).filter((part) => admitsVisualPart(source, part.id))
    : [];

// The one part a source's `find` or `at` answers with.
const readAnswer = (source: Element, given: VisualPart, number: string) => {
  const { part, problem } = readPart(source, given, number);
  if (problem) tell(source, problem);
  return part && admitsVisualPart(source, part.id) ? part : null;
};

export function visualPart(source: Element, id: string) {
  if (!admitsVisualPart(source, id)) return null;
  const find = partsOf(source)?.find;
  if (!find) return readInventory(source).find((part) => part.id === id) ?? null;
  const found = find(id);
  const part = found ? readAnswer(source, found, id) : null;
  if (!part || part.id === id) return part;
  tell(source, `A visual source found ${part.id} for ${id}`);
  return null;
}

export const visualPartLabel = (source: Element | null, id: string) => {
  if (!source || !admitsVisualPart(source, id)) return null;
  const current = visualPart(source, id)?.label;
  if (current) return current;
  const label = partsOf(source)?.label?.(id);
  return labelWords(label) || null;
};

export function visualPartAt(source: Element, node: Node | null) {
  const target = node instanceof Element ? node : (node?.parentElement ?? null);
  if (!target || target === source) return null;
  const byElement = new Map(visualParts(source).map((part) => [part.element, part]));
  for (
    let current: Element | null = target;
    current && current !== source;
    current = upFrom(current)
  ) {
    const part = byElement.get(current);
    if (part) return part;
  }
  return namedAt(source, target);
}

/** Where Leaf puts the user for part `id`: its element, or the visual itself, settled
 * on the part by its `focus(id)` as focus is placed there. */
export function visualPartFocus(
  source: Element,
  id: string,
): Element | { element: Element; settle: () => void } | null {
  const part = visualPart(source, id);
  const focus = partsOf(source)?.focus;
  if (!part || !focus) return part?.element ?? null;
  return { element: source, settle: () => focus(id) };
}

/** The part a visual holding focus stands on, as a chart's keys put the reader on a
 * point: what `at` names for the visual itself. */
export const focusedVisualPart = (source: Element) => namedAt(source, source);

function namedAt(source: Element, node: Element) {
  const named = partsOf(source)?.at?.(node);
  return named ? readAnswer(source, named, "at the hit") : null;
}
