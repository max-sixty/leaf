/* What each part of the page has been through, as `git blame` says it of a line: when its
 * words were written and rewritten, what they said before, what the agent had in hand at
 * the time, and what the user said about it since.
 *
 * A part is an element the author named with an id, holding the blocks that stand in no
 * named element inside it, or a block that stands in no named element at all. What stands
 * in a table's row is the row's, one part, since its cells stand side by side on one line.
 * A part's life is that of its passages (`historyAtom`): those it holds now, wherever they
 * were before, and those it held until they were cut. What happened around a rewrite is in
 * the page's log (`logAtom`). */
import { AsyncResult, Atom, Effect, Option } from "/vendor/effect-ui.js";
import type { Box as Edges } from "../../base/box.js";
import { type ClipCache, paintClips } from "../../dom/geometry.js";
import {
  diffBlocks,
  elementKey,
  liveElementsBySource,
  ownRange,
  paintedSource,
} from "../../features/version-comparison.js";
import { asDataUrl, pageImage } from "../../host/page-image.js";
import { under } from "../../lib/composed-tree.js";
import { hasArea } from "../../lib/rect.js";
import { ownName, titlingHeading } from "../../readings/addressable-names.js";
import {
  type ReadingPass,
  readingPass,
  resolveAnchor,
} from "../../readings/anchor-resolution.js";
import { elementById } from "../../readings/passages.js";
import { intersect } from "../../shared/rect.js";
import { followStarts } from "../../shared/task-starts.js";
import {
  authoredTitleAtom,
  pageSourceDrawn,
  type SourceNode,
} from "../../state/page-source.js";
import { historyAtom, logAtom, type PageHistory } from "./page-history.js";
import type { ServedEvent } from "../../../types/contract.js";
import type { Anchor } from "../../../types/domain.js";

/** What someone said, `thread` null where that is in no thread, as a choice or a task of
 *  the agent's isn't. */
type Words = Readonly<{ words: string; thread: string | null }>;
/** What a revision answered, as it says itself, or else what the agent had in hand. */
type Cause = Words & Readonly<{ answers: boolean }>;
/** One passage's rewrite: empty in `was` where it is new, and in `is` where it was cut.
 *  `again` is when it had said the same before. */
type Edit = Readonly<{ was: string; is: string; again: number | null }>;
/** One revision's writing of a part. */
export type Writing = Readonly<{
  at: number;
  activation: string;
  /** Empty for the part's first. */
  edits: readonly Edit[];
  cause: Cause | null;
}>;
export type Said = Words & Readonly<{ at: number }>;
type Box = Readonly<{ x: number; y: number; width: number; height: number }>;
export type PlacePart = Readonly<{
  /** Its name from one revision to the next (`elementKey`). */
  key: string;
  live: Element;
  name: string;
  heading: boolean;
  /** Where it stands on the picture, or below it where the picture doesn't show it, since
   *  a pane of the page has it scrolled out of sight or a fold is closed over it. */
  box: Box;
  seen: boolean;
  /** Newest first. */
  writings: readonly Writing[];
  said: readonly Said[];
}>;
export type Place = Readonly<{
  /** Null for a page of one part or none, which needs no map. */
  picture: string | null;
  area: Box;
  parts: readonly PlacePart[];
  /** Every moment something happened, in order. */
  moments: readonly number[];
  /** How many revisions the page has had, and how many of them have been read. */
  revisions: number;
  read: number;
  whole: boolean;
}>;

/** A part's element in the page's source, the ids its passages stand under, the words of
 *  each block it holds that stands under none, and all its words. */
type Unit = { el: Element; ids: Set<string>; unnamed: string[]; words: string };
function unitsOf(root: Element): Unit[] {
  const units = new Map<Element, Unit>();
  for (const [block, key] of diffBlocks(root)) {
    const over = block.closest("[id]");
    const named = over && over !== root && root.contains(over) ? over : null;
    const row = (named ?? block).closest("tr");
    const el = row && root.contains(row) ? row : (named ?? block);
    // A key that opens with a space is an undrawn block's source, not words of its own.
    const words = /^\s/.test(key) ? "" : key.replace(/^markdown:/, "");
    const unit = units.get(el) ?? { el, ids: new Set(), unnamed: [], words: "" };
    units.set(el, unit);
    if (named) unit.ids.add(named.id);
    else unit.unnamed.push(words);
    unit.words = `${unit.words}\n${words}`.trim();
  }
  return [...units.values()];
}

/** What was going on as each activation in the log went live, and what the user said. */
export function readLog(log: readonly ServedEvent[]) {
  const byId = new Map(log.map((event) => [event.id, event]));
  const undone = new Set(log.map(({ undoes }) => undoes));
  const opener = (event: ServedEvent | undefined): ServedEvent | undefined =>
    event?.parent ? opener(byId.get(event.parent)) : event;
  const causeOf = (id: string | undefined, answers: boolean): Cause | null => {
    const event = id && byId.get(id);
    if (!event) return null;
    const words =
      event.task?.title ?? event.text ?? event.title ?? event.summary ?? event.emoji;
    if (!words) return null;
    const thread = event.author === "user" && event.text ? event.id : null;
    return { words, thread, answers };
  };
  // Each item in hand, with when it was last started, as its place in the log.
  const starts = new Map<string, number>();
  const causes = new Map<string, Cause | null>();
  const said: (Said & {
    /** The revision they saw as they did, where the event names it. */
    revision: number | null;
    ids: string[];
    anchor: Anchor | null;
  })[] = [];
  for (const [place, event] of log.entries()) {
    const { activation, responds, author, kind, ts } = event;
    followStarts(starts, event, () => place);
    if (activation) {
      const [latest] = [...starts].sort(([, a], [, b]) => b - a);
      causes.set(
        activation,
        responds ? causeOf(responds, true) : causeOf(latest?.[0], false),
      );
    }
    // An answer ends the task its update opened.
    if (responds && !event.failure) starts.delete(responds);
    if (event.undoes) starts.delete(event.undoes);
    if (author !== "user" || undone.has(event.id)) continue;
    const at = Date.parse(ts);
    const revision = event.revision ?? null;
    const words = event.text ?? event.emoji;
    if ((kind === "comment" || kind === "reply") && words)
      said.push({
        at,
        revision,
        words,
        thread: event.id,
        ids: [],
        anchor: opener(event)?.anchor ?? null,
      });
    else if (kind === "action" && event.widget) {
      // It stands on the row, card or option it names, and otherwise on its widget.
      const { widget, meaning, detail, facts, summary } = event;
      const values = [detail?.["value"]].flat().filter((id) => typeof id === "string");
      const named = values.flatMap((id) => facts?.excerpts?.[id] ?? []).join(", ");
      const unit = meaning && meaning.unit !== widget ? [meaning.unit] : [];
      said.push({
        at,
        revision,
        words: summary ?? (named ? `Chose ${named}` : "Made a choice"),
        thread: null,
        ids: [...unit, ...values, widget],
        anchor: null,
      });
    }
  }
  return { causes, said };
}

/** The writings of each of `units`, in their order, newest first. */
export function writingsOf(
  units: readonly Pick<Unit, "ids" | "unnamed">[],
  { revisions }: PageHistory,
  causes: ReadonlyMap<string, Cause | null>,
): Writing[][] {
  // The part each passage is in now, or was in when it was cut.
  const heldBy = new Map<number, string | null>();
  for (const { changes } of revisions)
    for (const { passage, was, is } of changes) heldBy.set(passage, (is ?? was)!.id);
  const byId = new Map(
    units.flatMap(({ ids }, i) => [...ids].map((id) => [id, i] as const)),
  );
  // A block in no named part is the passage that says its words now, however each reading
  // spaces them.
  const letters = (words: string) => words.replace(/\s+/g, "");
  const unnamed = Map.groupBy(
    (revisions.at(-1)?.passages ?? []).filter(({ id }) => id === null),
    ({ words }) => letters(words),
  );
  const byPassage = new Map(
    units.flatMap(({ unnamed: blocks }, i) =>
      blocks.flatMap((words) => {
        const passage = unnamed.get(letters(words))?.shift();
        return passage ? [[passage.passage, i] as const] : [];
      }),
    ),
  );
  const writings: Writing[][] = units.map(() => []);
  const earlier = new Map<number, { words: string; at: number }[]>();
  for (const { activation, at, changes } of revisions) {
    const edits = new Map<number, Edit[]>();
    for (const change of changes) {
      const was = change.was?.words ?? "";
      const is = change.is?.words ?? "";
      const id = heldBy.get(change.passage) ?? null;
      const unit = id === null ? byPassage.get(change.passage) : byId.get(id);
      if (was === is || unit === undefined) continue;
      const before = earlier.get(change.passage) ?? [];
      const again = (is && before.findLast(({ words }) => words === is)?.at) || null;
      earlier.set(change.passage, [...before, { words: is, at }]);
      const held = edits.get(unit);
      if (held) held.push({ was, is, again });
      else edits.set(unit, [{ was, is, again }]);
    }
    for (const [unit, made] of edits)
      writings[unit]!.unshift({
        at,
        activation,
        edits: writings[unit]!.length ? made : [],
        cause: causes.get(activation) ?? null,
      });
  }
  return writings;
}

const PAD = 10;
// Less of a part than this in sight, in px, is not enough to know it by.
const IN_SIGHT = 8;
// The room a part the picture doesn't show takes below it, in the page's px, which leaves
// its name a line at the map's least scale.
const BELOW = { row: 44, height: 38 };

/** What the picture shows of `box`, which `el` or its words fill: what every pane over it
 *  lets through, or null for nothing, as in a closed fold, whose words have boxes though
 *  nothing draws them. The window cuts nothing, since the picture holds the page whole. */
function pictured(el: Element, box: Edges, clips: ClipCache): Edges | null {
  if (!el.checkVisibility()) return null;
  const { bands, window } = paintClips(el, box, clips, false);
  if (window && !hasArea(window)) return null;
  const shown = bands.reduce((rest, { band }) => intersect(rest, band), box);
  const whole = shown.top === box.top && shown.bottom === box.bottom;
  return hasArea(shown) && (whole || shown.bottom - shown.top >= IN_SIGHT)
    ? shown
    : null;
}

/** The page's parts where they stand now, and the area the picture holds. */
function drawnParts(source: readonly SourceNode[]) {
  const painted = paintedSource(source, new Map());
  const live = liveElementsBySource();
  const clips: ClipCache = new Map();
  const drawn = unitsOf(painted.root).flatMap((unit) => {
    const from = painted.sourceOf.get(unit.el);
    const el =
      (from && live.get(from)) ?? (unit.el.id ? elementById(unit.el.id) : null);
    if (!el) return [];
    const own = unit.words && el.localName !== "tr" ? ownRange(el) : null;
    const whole = (own ?? el).getBoundingClientRect();
    if (!whole.width || !whole.height) return [];
    return [{ unit, live: el, shown: pictured(el, whole, clips) }];
  });
  const shown = drawn.flatMap((part) => part.shown ?? []);
  const page = document.documentElement;
  const x = Math.max(0, Math.min(...shown.map(({ left }) => left + scrollX)) - PAD);
  const y = Math.max(0, Math.min(...shown.map(({ top }) => top + scrollY)) - PAD);
  const right = Math.max(...shown.map((box) => box.right + scrollX)) + PAD;
  const foot = Math.max(...shown.map(({ bottom }) => bottom + scrollY)) + PAD;
  const area = {
    x,
    y,
    width: Math.min(right, page.clientWidth) - x,
    height: Math.min(foot, page.scrollHeight) - y,
  };
  let below = area.y + area.height + PAD;
  const parts = drawn.map(({ shown: box, ...part }) => {
    if (box) {
      const [left, top] = [box.left + scrollX, box.top + scrollY];
      const [width, height] = [box.right - box.left, box.bottom - box.top];
      return { ...part, seen: true, box: { x: left, y: top, width, height } };
    }
    const row = {
      x: area.x + PAD,
      y: below,
      width: area.width - PAD,
      height: BELOW.height,
    };
    below += BELOW.row;
    return { ...part, seen: false, box: row };
  });
  return { parts, area };
}

/** The part that something said about `at` stands with: the one that holds it, or for an
 *  element of several, such as a question over a table, the heading that titles it. */
function partAt<P extends { live: Element }>(parts: readonly P[], at: Element) {
  const inside = parts.filter(({ live }) => under(live, at));
  if (!inside.length) return parts.findLast(({ live }) => under(at, live));
  if (inside.length === 1) return inside[0];
  let title: Element | null = null;
  for (let up: Element | null = at; up && !title; up = up.parentElement)
    title = titlingHeading(up);
  return parts.find(({ live }) => live === title) ?? inside[0];
}

/** Where on the page something said stands: the words it quotes, or the element it
 *  names. */
function placeOf(ids: readonly string[], anchor: Anchor | null, pass: ReadingPass) {
  const target = anchor && resolveAnchor(anchor, pass);
  if (target?.kind === "passage")
    return target.segments[0]?.node.parentElement ?? target.place;
  return target?.element ?? ids.map((id) => elementById(id)).find(Boolean);
}

/** The page's picture and its parts, as it is drawn. */
const pageAtom = Atom.make((get) => {
  const source = get(pageSourceDrawn.atom) ?? [];
  return Effect.gen(function* () {
    const { parts, area } = drawnParts(source);
    const picture =
      parts.length < 2 || !parts.some(({ seen }) => seen)
        ? null
        : yield* Effect.tryPromise(async () => asDataUrl((await pageImage(area)).blob));
    return {
      picture,
      area,
      parts: parts.map(({ unit, live, ...stands }) => ({
        ...stands,
        unit,
        live,
        key: elementKey(live),
        name:
          unit.words ||
          ownName(live) ||
          live.closest("figure")?.textContent ||
          get(authoredTitleAtom),
        heading: /^h\d$/.test(live.localName),
      })),
    };
  });
});

const NONE: PageHistory = { revisions: [], whole: false };
export const placeAtom = Atom.make((get): AsyncResult.AsyncResult<Place, unknown> => {
  const past = get(historyAtom);
  const log = get(logAtom);
  const page = get(pageAtom);
  // The three are read again apart as the page is revised, so what stands stays until all
  // of them are of the new revision: a part the old history doesn't know isn't unworked.
  const standing = Option.getOrNull(
    get.self<AsyncResult.AsyncResult<Place, unknown>>(),
  );
  if (
    standing &&
    Option.exists(AsyncResult.value(standing), ({ whole }) => whole) &&
    [past, log, page].some(({ waiting }) => waiting)
  )
    return standing;
  if (AsyncResult.isFailure(past)) return AsyncResult.failure(past.cause);
  const events = Option.getOrNull(AsyncResult.value(log));
  if (!events)
    return AsyncResult.isFailure(log)
      ? AsyncResult.failure(log.cause)
      : AsyncResult.initial(true);
  return AsyncResult.map(page, ({ picture, area, parts }) => {
    const history = Option.getOrElse(AsyncResult.value(past), () => NONE);
    const { causes, said } = readLog(events);
    const writings = writingsOf(
      parts.map(({ unit }) => unit),
      history,
      causes,
    );
    const pass = readingPass();
    const about = new Map<(typeof parts)[number], Said[]>();
    for (const { ids, anchor, revision: _, ...what } of said) {
      const at = parts.length > 1 ? placeOf(ids, anchor, pass) : null;
      const part = parts.length > 1 ? at && partAt(parts, at) : parts[0];
      if (part) about.set(part, [...(about.get(part) ?? []), what]);
    }
    return {
      picture,
      area,
      parts: parts.map((part, i) => {
        const { unit: _, ...stands } = part;
        return { ...stands, writings: writings[i]!, said: about.get(part) ?? [] };
      }),
      moments: [...history.revisions, ...said]
        .map(({ at }) => at)
        .sort((a, b) => a - b),
      revisions: history.whole ? history.revisions.length : causes.size,
      read: history.revisions.length,
      whole: history.whole,
    };
  });
});
