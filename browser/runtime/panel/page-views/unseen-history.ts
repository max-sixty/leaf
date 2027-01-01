/* What of the page has been on the user's screen, passage by passage, for Unseen to mark.
 *
 * A passage is a text block of the author's, as `host/on-screen.ts` records them: each of
 * the trace's `on_screen` rows names one by the digest of its words and says how long it
 * was there. The page's history (`historyAtom`) holds every wording a passage has had, so
 * the digests say which of those the user had on screen, and the last of them is what a
 * rewrite is read against.
 *
 * What it claims is only that words were on a screen, and on whose the rows don't say. A
 * passage counts as seen by the words it shows now or those its author last wrote, since
 * the two differ where the user has decided a suggestion or edited the words, and a tab
 * records whichever it read first. Words that stand in several places, such as a table's
 * "No", share one digest, so each of them was on screen where one was.
 *
 * Records began after some pages did. Where the log holds an act of the user's from before
 * the first row, a passage as old as that with no row may have been on screen or not, so
 * it goes unmarked, as does one no history knows, such as a widget's own words. */
import { AsyncResult, Atom, Effect, Option } from "/vendor/effect-ui.js";
import type { Box as Edges } from "../../base/box.js";
import { type ClipCache, paintClips } from "../../dom/geometry.js";
import { elementKey, ownRange } from "../../features/version-comparison.js";
import { onScreenAtom } from "../../host/on-screen.js";
import { asDataUrl, pageImage } from "../../host/page-image.js";
import { valueDigest } from "../../lib/digest.js";
import { hasArea } from "../../lib/rect.js";
import { pageQueryAll, pageWords, says } from "../../readings/passages.js";
import { intersect } from "../../shared/rect.js";
import { closedOver, labelledBy } from "../../shared/shadow-tree.js";
import { alignInlineText, type TextRun } from "../../shared/text-alignment.js";
import { TEXT_BLOCK } from "../../state/kernel-facts.js";
import { pageServerAtom } from "./dialog.js";
import { historyAtom, logAtom, type PageHistory } from "./page-history.js";
import { placeAtom, type Place, type PlacePart } from "./place-history.js";
import type { ServedEvent, ServedTraceResponse } from "../../../types/contract.js";

type Box = PlacePart["box"];
/** `new` has never been on the user's screen, and `changed` was, in earlier words. */
type Kind = "new" | "changed" | "seen";
type Standing = Readonly<{
  kind: Kind;
  words: string;
  /** From the words last on screen to these, on one that changed. */
  runs: readonly TextRun[];
  /** How long it was on screen, in the words it had then. */
  ms: number;
}>;
export type Mark = Readonly<{
  /** Its name from one revision to the next (`elementKey`). */
  key: string;
  kind: Kind;
  live: Element;
  box: Box;
  /** Whether the page has it out of sight: in something closed, or scrolled past the edge
   *  of a pane. Then it stands on what hides it, with the rest of what that hides. */
  hidden: boolean;
  passages: readonly Standing[];
  ms: number;
}>;
/** A stretch of the page no column breaks in. */
export type Band = Readonly<{ from: number; to: number; heading: boolean }>;
export type Unseen = Readonly<{
  picture: string;
  area: Box;
  bands: readonly Band[];
  /** The parts the picture doesn't show, each named below it, as Place has them. */
  below: readonly PlacePart[];
  /** In reading order. */
  marks: readonly Mark[];
  /** How many words have never been on screen, and how many were rewritten since. */
  fresh: number;
  rewritten: number;
  /** When the first row began. */
  began: number;
  /** Whether a passage went unmarked. */
  unknown: boolean;
}>;

/** How long each wording was on screen, by its digest, and since when rows were kept. */
export function readShown(rows: ServedTraceResponse) {
  const shown = new Map<string, number>();
  let began = Infinity;
  for (const row of rows) {
    if (row.type !== "on_screen") continue;
    // A browser that lost the server sends its rows late, by its own clock on time.
    const to = Math.min(Date.parse(row.ts), Date.parse(row.observed_at));
    began = Math.min(began, to - row.ms);
    // Words that stand in several places were there as long as the longest of them.
    const here = new Map<string, number>();
    for (const { words, ms } of row.passages ?? [])
      here.set(words, Math.max(ms, here.get(words) ?? 0));
    for (const [words, ms] of here) shown.set(words, ms + (shown.get(words) ?? 0));
  }
  return { shown, began };
}

/** A text block as the page shows it, `id` of the nearest element that has one. `words`
 *  are its own, or null for a block that holds others, whose own only the history says. */
type Block = Readonly<{
  tag: string;
  id: string | null;
  says: string;
  words: string | null;
}>;
type Wording = Readonly<{ at: number; words: string; says: string }>;

/** The wordings of the passage each of `blocks` is, oldest first, or none where the
 *  history doesn't know it. */
function wordingsOf(blocks: readonly Block[], { revisions }: PageHistory) {
  const wordings = new Map<number, Wording[]>();
  for (const { at, changes } of revisions)
    for (const { passage, is } of changes) {
      if (!is) continue;
      const had = wordings.get(passage) ?? [];
      const now = { at, words: is.words, says: is.says ?? is.words };
      if (had.at(-1)?.says !== now.says) had.push(now);
      wordings.set(passage, had);
    }
  const found = new Map<Block, readonly Wording[]>();
  const left = new Set(revisions.at(-1)?.passages);
  const pair = (
    key: (one: { tag: string; id: string | null; says: string }) => string,
    whole = false,
  ) => {
    const passages = Map.groupBy(left, (one) =>
      key({ ...one, says: one.says ?? one.words }),
    );
    const waiting = Map.groupBy(
      blocks.filter((block) => !found.has(block)),
      key,
    );
    for (const [name, here] of waiting) {
      const there = passages.get(name) ?? [];
      if (whole && there.length !== here.length) continue;
      for (const [i, block] of here.entries()) {
        const passage = there[i];
        if (!passage) break;
        left.delete(passage);
        found.set(block, wordings.get(passage.passage)!);
      }
    }
  };
  pair(({ tag, id, says: words }) => JSON.stringify([tag, id, words]));
  pair(({ tag, says: words }) => JSON.stringify([tag, words]));
  // One that the user changed, or a widget drew, by its place.
  pair(({ tag, id }) => JSON.stringify([tag, id]), true);
  return blocks.map((block) => found.get(block) ?? []);
}

/** What the user has had on screen of each of `blocks`, or null where nothing says. */
export function standingsOf(
  blocks: readonly Block[],
  history: PageHistory,
  log: readonly ServedEvent[],
  { shown, began }: ReturnType<typeof readShown>,
): (Standing | null)[] {
  const unrecorded = log.some(
    ({ author, ts }) => author === "user" && Date.parse(ts) < began,
  );
  const shownFor = (words: string) => shown.get(valueDigest(words)) ?? 0;
  return wordingsOf(blocks, history).map((wordings, i) => {
    const block = blocks[i]!;
    const now = wordings.at(-1);
    const words = block.words ?? now?.words;
    if (!words) return null;
    const standing = (kind: Kind, ms: number, was = words) => ({
      kind,
      words,
      runs: kind === "changed" ? alignInlineText(was, words) : [],
      ms,
    });
    const ms = [...new Set([block.says, now?.says ?? block.says])]
      .map(shownFor)
      .reduce((total, each) => total + each, 0);
    if (ms) return standing("seen", ms);
    for (const was of wordings.toReversed()) {
      const had = shownFor(was.says);
      // A block that holds others says theirs too, and its own may be as they were.
      if (had)
        return standing(was.words === now!.words ? "seen" : "changed", had, was.words);
    }
    if (!now || (unrecorded && wordings[0]!.at < began)) return null;
    return standing("new", 0);
  });
}

// Less of a passage than this in sight, in px, is not enough to know it by.
const IN_SIGHT = 8;
/** What the picture shows of `el`, whose words fill `box`, or null for nothing. */
function pictured(el: Element, box: Edges, clips: ClipCache): Edges | null {
  const { bands, window } = paintClips(el, box, clips, false);
  if (window && !hasArea(window)) return null;
  const shown = bands.reduce((rest, { band }) => intersect(rest, band), box);
  const whole = shown.top === box.top && shown.bottom === box.bottom;
  return hasArea(shown) && (whole || shown.bottom - shown.top >= IN_SIGHT)
    ? shown
    : null;
}
const onPage = ({ left, top, right, bottom }: Edges): Box => ({
  x: left + scrollX,
  y: top + scrollY,
  width: right - left,
  height: bottom - top,
});

/** Where a passage scrolled past the edge of a pane is marked: on the row Place gives its
 *  part below the picture, or where the part is in sight, on the pane. */
function paneOver(el: Element, part: PlacePart | undefined, clips: ClipCache) {
  if (part && !part.seen) return { key: belowKey(part), box: part.box };
  for (let at = el.parentElement; at; at = at.parentElement) {
    const shown = pictured(at, at.getBoundingClientRect(), clips);
    if (shown) return { key: `in ${elementKey(at)}`, box: onPage(shown) };
  }
  return null;
}
const belowKey = ({ key }: PlacePart) => `below ${key}`;

/** What a closed box is opened by: what shows of it, as a disclosure's summary, else the
 *  control that names it, as a tab does, else what it stands in. */
function openerOf(closed: Element) {
  const drawn = (el: Element) => hasArea(el.getBoundingClientRect());
  if (drawn(closed)) return closed;
  const label = labelledBy(closed).find(drawn);
  let around = closed.parentElement;
  while (around && !drawn(around)) around = around.parentElement;
  return label ?? around;
}

/** The page's text blocks where they stand, each with the mark it belongs to. */
function blocksOnPage({ parts }: Place) {
  const clips: ClipCache = new Map();
  const partOf = new Map(parts.map((part) => [part.live, part]));
  const holding = new Set<Element>();
  const blocks = pageQueryAll(TEXT_BLOCK).flatMap((el) => {
    const words = pageWords(el) ? says(el) : "";
    if (!words) return [];
    let part: PlacePart | undefined;
    for (let at: Element | null = el; at; at = at.parentElement) {
      part ??= partOf.get(at);
      holding.add(at);
    }
    // A closed disclosure's summary is marked with what it closes, in one ring.
    const summary = el.localName === "summary" && el.closest("details:not([open])");
    const closed = closedOver(el) ?? (summary || null);
    if (closed?.hasAttribute("popover")) return [];
    const holds = el.querySelector(TEXT_BLOCK) !== null;
    const row = el.closest("tr");
    const stands = (closed && openerOf(closed)) ?? row ?? el;
    const edges = (
      (stands === el && holds && ownRange(el)) ||
      stands
    ).getBoundingClientRect();
    if (!hasArea(edges)) return [];
    const shown = pictured(stands, edges, clips);
    const over = shown ? null : paneOver(stands, part, clips);
    if (!shown && !over) return [];
    return [
      {
        el,
        tag: el.localName,
        id: el.closest("[id]")?.id ?? null,
        says: words,
        words: holds ? null : words,
        // What its mark stands on, and where.
        key: closed
          ? `in ${elementKey(closed)}`
          : shown
            ? elementKey(row ?? el)
            : over!.key,
        box: shown ? onPage(shown) : over!.box,
        hidden: (closed !== null && !summary) || !shown,
      },
    ];
  });
  return { blocks, holding };
}

/** The stretches of `boxes` that stand apart, top to bottom. */
function bandsOf(boxes: readonly { box: Box; heading: boolean }[]): Band[] {
  const bands: Band[] = [];
  for (const { box, heading } of boxes.toSorted((a, b) => a.box.y - b.box.y)) {
    const to = box.y + box.height;
    const last = bands.at(-1);
    if (last && box.y < last.to - 1)
      bands.splice(-1, 1, {
        from: last.from,
        to: Math.max(last.to, to),
        heading: last.heading && heading,
      });
    else bands.push({ from: box.y, to, heading });
  }
  return bands;
}

const count = (words: string) => words.split(/\s+/).filter(Boolean).length;
/** How many words a rewrite put in, or where it only cut, took out. */
const rewritten = (runs: readonly TextRun[]) => {
  const of = (kind: TextRun["kind"]) =>
    count(runs.flatMap((run) => (run.kind === kind ? run.text : [])).join(" "));
  return of("insert") || of("delete");
};
const sum = (all: readonly number[]) => all.reduce((total, each) => total + each, 0);

function marksOf(
  blocks: ReturnType<typeof blocksOnPage>["blocks"],
  standings: readonly (Standing | null)[],
): Mark[] {
  const held = Map.groupBy(
    blocks.flatMap((block, i) => {
      const standing = standings[i];
      return standing ? [{ block, standing }] : [];
    }),
    ({ block }) => block.key,
  );
  return [...held].map(([key, all]) => {
    const kind = (["new", "changed"] as const).find((one) =>
      all.some(({ standing }) => standing.kind === one),
    );
    const { box } = all[0]!.block;
    const hidden = all.some(({ block }) => block.hidden);
    // A row reads whole, and of what is out of sight only what is new to the user.
    const told =
      kind && hidden ? all.filter(({ standing }) => standing.kind !== "seen") : all;
    return {
      key,
      kind: kind ?? "seen",
      live: told[0]!.block.el,
      box,
      hidden,
      passages: told.map(({ standing }) => standing),
      ms: Math.max(...all.map(({ standing }) => standing.ms)),
    };
  });
}

/** The page's trace as the user opened the view, this tab's latest stretch included. */
const traceAtom = Atom.make((get) => {
  const { send } = get(onScreenAtom);
  const server = get(pageServerAtom)!;
  return Effect.andThen(
    send,
    server.requestJson("GET /api/trace", { what: "the page’s trace" }),
  ).pipe(Effect.map(readShown));
});

/** Null where nothing was recorded, and `marks` empty for a page with nothing to show. */
export const unseenAtom = Atom.make((get) => {
  const read = AsyncResult.all({
    shown: get(traceAtom),
    history: get(historyAtom),
    place: get(placeAtom),
    log: get(logAtom),
  });
  if (AsyncResult.isFailure(read)) return Effect.failCause(read.cause);
  const { shown, history, place, log } = Option.getOrElse(
    AsyncResult.value(read),
    () => ({
      shown: null,
      history: null,
      place: null,
      log: null,
    }),
  );
  if (shown?.began === Infinity) return Effect.succeed(null);
  // The picture and the history are read again apart as the page is revised, so what
  // stands stays until both are of the new revision.
  if (!place?.whole || !history.whole || place.revisions !== history.revisions.length)
    return Effect.never;
  return Effect.gen(function* () {
    const { blocks, holding } = blocksOnPage(place);
    const standings = standingsOf(blocks, history, log, shown);
    const { area, parts } = place;
    const marks = marksOf(blocks, standings);
    const told = standings.filter((one) => one !== null);
    // What a disclosure closes is marked there, though some browsers lay it out.
    const held = new Set(blocks.map(({ key }) => key));
    const below = parts.filter((part) => !part.seen && held.has(belowKey(part)));
    // Place draws no picture of a page of one part, which may still hold many passages.
    const picture =
      marks.length && !place.picture
        ? yield* Effect.tryPromise(async () => asDataUrl((await pageImage(area)).blob))
        : place.picture;
    const unseen: Unseen = {
      picture: picture ?? "",
      area,
      bands: bandsOf([
        ...blocks
          .filter(({ hidden }) => !hidden)
          .map(({ box, tag }) => ({ box, heading: /^h\d$/.test(tag) })),
        ...parts.filter(({ live, seen }) => seen && !holding.has(live)),
        ...below,
      ]),
      below,
      marks,
      fresh: sum(told.map(({ kind, words }) => (kind === "new" ? count(words) : 0))),
      rewritten: sum(told.map(({ runs }) => rewritten(runs))),
      began: shown.began,
      unknown: told.length < standings.length,
    };
    return unseen;
  });
});
