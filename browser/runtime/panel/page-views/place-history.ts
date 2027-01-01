/* What each part of the page has been through, as `git blame` says it of a line: when its
 * words were written and rewritten, what they said before, what the agent had in hand at
 * the time, and what the user said about it since.
 *
 * A part is an element the author named with an id, holding the blocks that stand in no
 * named element inside it, or a block that stands in no named element at all. Its life is
 * that of its passages (`historyAtom`): those it holds now, wherever they were before, and
 * those it held until they were cut. What happened around a rewrite is in the page's log. */
import { AsyncResult, Atom, Effect, Option } from "/vendor/effect-ui.js";
import type { AtomRead } from "../../base/state-atom.js";
import {
  diffBlocks,
  liveElementsBySource,
  ownRange,
  paintedSource,
} from "../../features/version-comparison.js";
import { asDataUrl, pageImage } from "../../host/page-image.js";
import { ownName, titlingHeading } from "../../readings/addressable-names.js";
import { elementById } from "../../readings/passages.js";
import { runtimeAtoms } from "../../state/context.js";
import { authoredTitleAtom, pageSourceAtom } from "../../state/page-source.js";
import { pageServerAtom } from "./dialog.js";
import { historyAtom, type PageHistory } from "./page-history.js";
import type { ServedEvent } from "../../../types/contract.js";

/** What the user said or chose, `thread` null for a choice; or what the agent was
 *  answering or doing as a revision went live, `thread` null for a task of its own. */
type Words = Readonly<{ words: string; thread: string | null }>;
/** One passage's rewrite: empty in `was` where it is new, and in `is` where it was cut.
 *  `again` is when it had said the same before. */
type Edit = Readonly<{ was: string; is: string; again: number | null }>;
/** One revision's writing of a part. */
export type Writing = Readonly<{
  at: number;
  activation: string;
  /** Empty for the part's first. */
  edits: readonly Edit[];
  cause: Words | null;
}>;
export type Said = Words & Readonly<{ at: number }>;
type Box = Readonly<{ x: number; y: number; width: number; height: number }>;
export type PlacePart = Readonly<{
  live: Element;
  name: string;
  heading: boolean;
  box: Box;
  /** Newest first. */
  writings: readonly Writing[];
  said: readonly Said[];
}>;
export type Place = Readonly<{
  /** Null for a page of one part, which needs no map. */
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

type Unit = { el: Element; id: string | null; words: string };
function unitsOf(root: Element): Unit[] {
  const units = new Map<Element, Unit>();
  for (const [block, key] of diffBlocks(root)) {
    const named = block.closest("[id]");
    const el = named && named !== root && root.contains(named) ? named : block;
    // A key that opens with a space is an undrawn block's source, not words of its own.
    const words = /^\s/.test(key) ? "" : key.replace(/^markdown:/, "");
    const unit = units.get(el);
    if (unit) unit.words = `${unit.words}\n${words}`;
    else units.set(el, { el, id: el.id || null, words });
  }
  return [...units.values()];
}

/** What was going on as each activation in the log went live, and what the user said. */
export function readLog(log: readonly ServedEvent[]) {
  const byId = new Map(log.map((event) => [event.id, event]));
  const undone = new Set(log.map(({ undoes }) => undoes));
  const opener = (event: ServedEvent | undefined): ServedEvent | undefined =>
    event?.parent ? opener(byId.get(event.parent)) : event;
  const causeOf = (id: string | undefined): Words | null => {
    const event = id && byId.get(id);
    if (!event) return null;
    const words = event.text ?? event.title ?? event.summary ?? event.emoji;
    if (!words) return null;
    return { words, thread: event.author === "user" && event.text ? event.id : null };
  };
  const inHand = new Set<string>();
  const causes = new Map<string, Words | null>();
  const said: (Said & { ids: string[]; quote: string })[] = [];
  for (const event of log) {
    const { activation, item, responds, author, kind, ts } = event;
    const begun = event.start?.item ?? (event.state === "running" ? item : undefined);
    if (begun) {
      inHand.delete(begun);
      inHand.add(begun);
    } else if (item) inHand.delete(item);
    if (activation) causes.set(activation, causeOf(responds ?? [...inHand].at(-1)));
    if (responds) inHand.delete(responds);
    if (author !== "user" || undone.has(event.id)) continue;
    const at = Date.parse(ts);
    const words = event.text ?? event.emoji;
    if ((kind === "comment" || kind === "reply") && words) {
      const { element, quote = "" } = opener(event)?.anchor ?? {};
      said.push({ at, words, thread: event.id, ids: element ? [element] : [], quote });
    } else if (kind === "action" && event.widget) {
      // It stands on the row, card or option it names, and otherwise on its widget.
      const { widget, meaning, detail, facts, summary } = event;
      const values = [detail?.["value"]].flat().filter((id) => typeof id === "string");
      const named = values.flatMap((id) => facts?.excerpts?.[id] ?? []).join(", ");
      const unit = meaning && meaning.unit !== widget ? [meaning.unit] : [];
      said.push({
        at,
        words: summary ?? named,
        thread: null,
        ids: [...unit, ...values, widget],
        quote: "",
      });
    }
  }
  return { causes, said };
}

/** The writings of each of `units`, in their order, newest first. */
export function writingsOf(
  units: readonly Pick<Unit, "id" | "words">[],
  { revisions }: PageHistory,
  causes: ReadonlyMap<string, Words | null>,
): Writing[][] {
  // The part each passage is in now, or was in when it was cut.
  const heldBy = new Map<number, string | null>();
  for (const { changes } of revisions)
    for (const { passage, was, is } of changes) heldBy.set(passage, (is ?? was)!.id);
  const byId = new Map(units.flatMap(({ id }, i) => (id === null ? [] : [[id, i]])));
  // A block in no named part is the passage that says its words now.
  const unnamed = Map.groupBy(
    (revisions.at(-1)?.passages ?? []).filter(({ id }) => id === null),
    ({ words }) => words,
  );
  const byPassage = new Map(
    units.flatMap(({ id, words }, i) => {
      const passage = id === null ? unnamed.get(words)?.shift() : undefined;
      return passage ? [[passage.passage, i] as const] : [];
    }),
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
/** The page's parts where they stand now, and the area that holds them. */
function drawnParts(get: AtomRead) {
  const painted = paintedSource(get(pageSourceAtom), new Map());
  const live = liveElementsBySource();
  const drawn = unitsOf(painted.root).flatMap((unit) => {
    const source = painted.sourceOf.get(unit.el);
    const el = (source && live.get(source)) ?? (unit.id ? elementById(unit.id) : null);
    if (!el) return [];
    const own = unit.words && el.localName !== "tr" ? ownRange(el) : null;
    const { x, y, width, height } = (own ?? el).getBoundingClientRect();
    if (!width || !height) return [];
    return [{ unit, live: el, box: { x: x + scrollX, y: y + scrollY, width, height } }];
  });
  const page = document.documentElement;
  const x = Math.max(0, Math.min(...drawn.map(({ box }) => box.x)) - PAD);
  const y = Math.max(0, Math.min(...drawn.map(({ box }) => box.y)) - PAD);
  const right = Math.max(...drawn.map(({ box }) => box.x + box.width)) + PAD;
  const foot = Math.max(...drawn.map(({ box }) => box.y + box.height)) + PAD;
  const width = Math.min(right, page.clientWidth) - x;
  const height = Math.min(foot, page.scrollHeight) - y;
  return { drawn, area: { x, y, width, height } };
}

/** The part that something said about `at` stands with: the one that says the words it
 *  quotes, the one it names, or for an element of several, such as a question over a
 *  table, the heading that titles it. */
function partAt<P extends { live: Element; words: string }>(
  parts: readonly P[],
  at: Element,
  quote: string,
) {
  const inside = parts.filter(({ live }) => at.contains(live));
  const quoted = inside.find(({ words }) => quote && words.includes(quote));
  if (quoted) return quoted;
  if (!inside.length) return parts.findLast(({ live }) => live.contains(at));
  if (inside.length === 1) return inside[0];
  let title: Element | null = null;
  for (let up: Element | null = at; up && !title; up = up.parentElement)
    title = titlingHeading(up);
  return parts.find(({ live }) => live === title) ?? inside[0];
}

/** The page's picture, its parts with what the user said of each, and its log. */
const pageAtom = Atom.make((get) => {
  get(runtimeAtoms.revision);
  return Effect.gen(function* () {
    const { drawn, area } = drawnParts(get);
    const alone = drawn.length < 2;
    const picture = alone
      ? null
      : yield* Effect.tryPromise(async () => asDataUrl((await pageImage(area)).blob));
    const log = yield* get(pageServerAtom)!.requestJson("GET /api/events", {
      what: "the page’s log",
    });
    const { causes, said } = readLog(log);
    const parts = drawn.map(({ unit: { id, words }, live, box }) => ({
      live,
      box,
      id,
      words,
      name:
        words ||
        ownName(live) ||
        live.closest("figure")?.textContent ||
        get(authoredTitleAtom),
      heading: /^h\d$/.test(live.localName),
      said: [] as Said[],
    }));
    for (const { ids, quote, ...what } of said) {
      const at = ids.map((id) => elementById(id)).find(Boolean);
      (alone ? parts[0] : at && partAt(parts, at, quote))?.said.push(what);
    }
    return { picture, area, parts, causes, said };
  });
});

const NONE: PageHistory = { revisions: [], whole: false };
export const placeAtom = Atom.make((get): AsyncResult.AsyncResult<Place, unknown> => {
  const page = get(pageAtom);
  const past = get(historyAtom);
  if (AsyncResult.isFailure(past)) return AsyncResult.failure(past.cause);
  return AsyncResult.map(page, ({ picture, area, parts, causes, said }) => {
    const history = Option.getOrElse(AsyncResult.value(past), () => NONE);
    const writings = writingsOf(parts, history, causes);
    return {
      picture,
      area,
      parts: parts.map(({ id: _id, words: _words, ...part }, i) => ({
        ...part,
        writings: writings[i]!,
      })),
      moments: [...history.revisions, ...said]
        .map(({ at }) => at)
        .sort((a, b) => a - b),
      revisions: history.whole ? history.revisions.length : causes.size,
      read: history.revisions.length,
      whole: history.whole,
    };
  });
});
