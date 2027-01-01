/* What a place on the page shows in the card a link to it opens (previews.js,
   `LinkPreview`), so the link says where it points before a press takes the reader there
   (browser/AGENTS.md, "Pointing reads; pressing acts").

   A link into the page is one an author wrote, in the page or in a message's markup,
   whose fragment names a place of the page (`fragmentTarget`): an element by its id,
   or the part of a widget its key names. A link Leaf or a widget draws opens the card
   where its drawer asks for it (lib/tooltip.js, `placeLink`), since only it knows whether
   its words already say what the place holds, as a contents row's do. A link to another document keeps only the browser's status bar.

   The preview is a short rendering of the place:

   - its name, the way the authoring contract names an element (readings/addressable-names.js,
     `ownNaming`): a heading's words, the heading a section opens with, a tab's label, a
     table's or figure's caption, an `aria-label`; and for a place with no name of its
     own, or one the page draws nothing of, the name of the part it stands in, by the
     rule a line of Questions names it by (records/thread/placement.js, `partOver`): the
     heading over it, or the nearest element holding it that the contract names;
   - its first few parts, in the page's order, each as the page draws it now and each a
     line of detail, cut at the card's foot where the window ends: a heading, a
     paragraph's words, a list's first items, a table's first rows, a figure's picture
     and caption, and a code block's first lines. A heading's
     parts are those of the part it heads itself: what follows it in its container, up to
     the next heading of its document's outline, however deep in a block that stands.
     Anything drawn before the name, such as an eyebrow, anything Leaf draws inside the
     place, and anything in it the page draws nothing of, are left out;
   - a widget's current state, from the reading the page already holds: where it asks
     the user something, its question's answer in the words a Done row says it in, or
     that it waits on the user, and an answered question shows its answer in place of
     its options; elsewhere, its options with each one its answer picks checked, as
     the widget reads its own state, so a question authored settled marks its pick;
   - the open conversations about the place or anything in it, a heading's about the
     part it heads, and whether one is the user's turn, as a margin entry says it.

   It is made of the place's words, never its nodes: a copy would repeat ids, upgrade
   widgets and carry controls, and the preview holds no control. Every word it shows,
   a name's, a part's or a code block's, is read by one reader: the page's reading of
   the element (`says`), so Leaf's own controls in it say nothing, keeping only what the
   browser computes as drawn now, word by word as the walk meets it (readings/passages.js,
   `drawsWithin`), so `display: none`, `hidden` (a tab not chosen among them),
   `visibility: hidden`, a script, a closed disclosure's body and what
   `content-visibility: hidden` skips say nothing, while a drawn word inside a hidden
   element still shows. A place the page draws none of what it holds, as a tab not
   chosen or anything in it, reads whole, as the platform's own `innerText` reads an
   element it does not render.

   A heading's section is walked from the heading out to the part it heads, each run of
   siblings, a slot's assignment included, enumerated once in the page's reading order
   (readings/passages.js, `readingParent`, `readingChildren`), and no further than the parts the
   preview shows, so its work follows the excerpt, not the section or the page (root
   AGENTS.md, "Responsiveness"). Which heading heads what is one reading, the
   document's outline (records/thread/placement.js): `partOver` names a place, `headingAfter`
   ends a heading's excerpt, and the conversations under each element and heading are
   gathered from it once for each reading of the threads and the page
   (`conversationsAbout`), so a preview looks them up. Questions come from the index
   the publisher keeps by a question's id.

   Decisions: a table shows its first rows in its own columns, cut to one line a cell,
   since a row's cells read apart are a table's point; a figure shows its picture, the
   part a reader recognizes it by; a chart, a diagram or anything else a widget draws
   shows only its name and words, since copying its drawing would carry its controls.
   Rejected: a clone of the place made inert, which repeats every id it holds and
   upgrades every widget in it. */
import { LEAF_DRAWN } from "../base/ui-marks.js";
import { authoredHolder } from "../base/widget-roots.js";
import { elementNamed } from "../readings/anchor-resolution.js";
import { tooltipFace } from "../shared/tooltip.js";
import type { Html } from "/vendor/effect-ui.js";
import type { View } from "effect/ui";
import { kindWord, leadingTitle, ownNaming } from "../readings/addressable-names.js";
import { TEXT_BLOCK } from "../state/kernel-facts.js";
import { questionEnding } from "../records/questions/answer.js";
import { readWork } from "../records/work/place.js";
import { readAtom } from "../base/state-atom.js";
import { hasSource } from "../state/work/source.js";
import {
  drawsWithin,
  excerpt,
  excerptInlineOf,
  headed,
  HEADING,
  LEAF_SURFACE,
  readingChildren,
  readingParent,
  readingUnder,
} from "../readings/passages.js";
import {
  renderInline,
  excerptInline,
  inlineText,
  joinInline,
  type Inline,
} from "../lib/inline.js";
import { declarationFor, registry } from "../state/registry.js";
import { foldedWidgetsAtom } from "../state/widget-reading.js";
import {
  conversationsAbout,
  headingAfter,
  partOver,
} from "../records/thread/placement.js";
import { leafText, voicedNodes } from "../base/voice.js";
import { capitalized, counted, labelWords } from "../lib/text-format.js";
import type { Words } from "../base/voice.js";
import type { Naming } from "../readings/addressable-names.js";
import type { ActionSpec } from "../../types/domain.js";

type Part =
  | { kind: "heading" | "text"; words: Inline }
  | { kind: "list"; items: { words: Inline; chosen: boolean }[]; more: string | null }
  | { kind: "table"; rows: { words: Inline; head: boolean }[][]; more: string | null }
  | { kind: "figure"; src: string; caption: Inline }
  | { kind: "code"; lines: string }
  | { kind: "state"; words: Words };

// How much of a place a preview shows: its name's words, parts after its name, a
// paragraph's words, a list's items, a table's rows and columns, a code block's lines.
// The face cuts what its room doesn't hold.
const NAME = 120;
const PARTS = 2;
const WORDS = 280;
const ITEMS = 3;
const ROWS = 3;
const COLUMNS = 4;
const LINES = 4;
// The most of an element's words a preview reads, other than whitespace: enough for each
// cut above, with a title read before a part's words; and of a code block's, its lines,
// each up to far longer than a card shows of one. So pointing at a link to a long log or
// a deep outline costs what the preview shows.
const READ = 2 * WORDS;
const CODE = LINES * 1000;

// What Leaf draws in a place, which says nothing in its preview. A datum projected from
// bound data is no author's, but its words are the page's (`says`,
// records/projection/data.js), and a link to the part a widget's key names lands on one.
const DRAWN = `${LEAF_DRAWN}, ${LEAF_SURFACE}`;
const LIST = "ul, ol, menu, dl";
// How a preview reads, held in a local per-call context inside `readPlace`:
// `whole` where the page draws none of what the place holds, which then reads
// whole, as the platform's `innerText` reads an element it does not render; `stop`, the
// heading that ends a heading's excerpt (`headingAfter`), null for any other place; and
// `ended` once the reading has met it.
type Reading = {
  readonly whole: boolean;
  readonly stop: Element | null;
  ended: boolean;
};
const full = (ctx: Reading, parts: readonly Part[]) =>
  ctx.ended || parts.length >= PARTS;
// The words an element shows, as the page draws them now, up to the heading that ends
// the excerpt (readings/passages.js, `says`): the one reader of every word the preview says.
// `whole` reads them drawn or not, as a widget's members are named (`membersPart`).
// Each reading reads no more than the preview shows (readings/passages.js, `excerpt`), and words
// cut short end in an ellipsis.
const said = (
  ctx: Reading,
  element: Element,
  format: "prose" | "lines" = "prose",
  whole: boolean = ctx.whole,
  upTo: number = READ,
) => excerpt(element, { format, drawn: !whole, until: ctx.stop, upTo });
const words = (ctx: Reading, element: Element, whole: boolean = ctx.whole): Inline => {
  const { inline, cut } = excerptInlineOf(element, {
    drawn: !whole,
    until: ctx.stop,
    upTo: READ,
  });
  return cut && inline ? joinInline([inline, "…"], "") : inline;
};
// Whether the page draws what `element` holds, for a part with no words of its own to
// ask, as a list's item counted or a row of a table.
const draws = (ctx: Reading, element: Element) =>
  ctx.whole || drawsWithin(element, false);

/** The place the fragment of `link` names, from where the link stands: an element by its
 * id, in the link's own message or on the page, or the part of a widget its key names. */
export const linkedPlace = (link: Element) =>
  elementNamed(readAtom, link.getAttribute("href"), link);

/** What a card says of a place: its name, its first parts, and how many conversations
 * stand about it, with the user's turn where one is theirs. */
export type PlaceReading = {
  name: Inline | null;
  parts: readonly Part[];
  foot: { threads: number; turn: Words | null } | null;
};

/** A place on the page as its card shows it, or null where it holds nothing to show. */
export function readPlace(place: Element): PlaceReading | null {
  const heading = place.matches(HEADING);
  const ctx: Reading = {
    whole: !drawsWithin(place, false),
    stop: heading ? headingAfter(place) : null,
    ended: false,
  };
  const title = heading ? null : leadingTitle(place);
  const name = heading ? words(ctx, place) : placeName(ctx, place);
  const nameText = inlineText(name);
  // A caption or a lone heading that names the place says nothing again below it.
  const parts = (heading ? sectionParts(ctx, place) : partsOf(ctx, place, title))
    .filter(
      (part) =>
        part.kind === "state" ||
        !("words" in part) ||
        inlineText(part.words) !== nameText,
    )
    .map((part) =>
      part.kind === "figure" && inlineText(part.caption) === nameText
        ? { ...part, caption: "" }
        : part,
    );
  const about = conversationsAbout(readAtom, place);
  const foot = about && { threads: about.threads, turn: about.turn?.word ?? null };
  if (!name && !parts.length && !foot) return null;
  return { name: name ? excerptInline(name, NAME) : null, parts, foot };
}

/** The face a place's card wears (shared/tooltip.js, `tooltipFace`), each part a line. */
export const placeFace = <Msg>(h: Html.H<Msg>, { name, parts, foot }: PlaceReading) =>
  tooltipFace(h, {
    name: name ? renderInline(h, name) : null,
    detail: [
      ...parts.map((part) => partView(h, part)),
      foot &&
        h.span
          .class("lf-place-foot")
          .children(
            foot.turn
              ? h.span.class("lf-place-turn").children(voicedNodes(h, foot.turn))
              : null,
            h.span.children(counted(foot.threads, "thread")),
          ),
    ],
  });

// A place with no name of its own takes the name of the part it stands in (`partOver`):
// the heading over it, or the nearest element holding it that the contract names, as
// a question's options take the question's and a paragraph under a sub-heading the
// sub-heading's. Its parts then say its words. A widget in no named part takes its
// word. A name an element gives is read as the page draws it, as the parts are, so a
// name the page draws nothing of, as a title hidden away, gives way to the next.
function placeName(ctx: Reading, place: Element) {
  return (
    namedBy(ctx, ownNaming(place)) ||
    partName(ctx, partOver(readAtom, place)) ||
    (registry[place.localName] ? capitalized(kindWord(place)) : "")
  );
}
const partName = (ctx: Reading, part: Element | null) =>
  !part ? "" : part.matches(HEADING) ? words(ctx, part) : namedBy(ctx, ownNaming(part));

// A name's words, read as the page draws them where an element gives them.
const namedBy = (ctx: Reading, naming: Naming | null, whole: boolean = ctx.whole) =>
  !naming ? "" : "words" in naming ? naming.words : words(ctx, naming.by, whole);

// The blocks after a heading in the page's reading, from the heading out to the part it
// heads (readings/passages.js, `headed`), as the reader asks for them: the next heading of the
// outline ends the reading (`read`), and the reader stops asking once it holds what the
// preview shows.
function* sectionOf(heading: Element): Generator<Element> {
  const container = headed(heading);
  for (let at = heading as Node | null; at && at !== container; at = readingParent(at))
    yield* after(at);
}
// The elements after `node` in the page's reading, its run of siblings enumerated once:
// a slot's assignment, or the elements after it in its tree.
function* after(node: Node): Generator<Element> {
  if (!(node instanceof Element)) return;
  const holder = readingParent(node);
  if (holder instanceof Element && holder.localName === "slot") {
    const run = readingChildren(holder);
    for (let at = run.indexOf(node) + 1; at < run.length; at += 1) {
      const next = run[at];
      if (next) yield next;
    }
  } else
    for (let next = node.nextElementSibling; next; next = next.nextElementSibling)
      yield next;
}

// The parts of the blocks a heading heads.
function sectionParts(ctx: Reading, heading: Element) {
  const parts: Part[] = [];
  for (const block of sectionOf(heading)) {
    if (full(ctx, parts)) break;
    read(ctx, block, parts, null);
  }
  return parts;
}

function partsOf(ctx: Reading, place: Element, title: Element | null) {
  const parts: Part[] = [];
  read(ctx, place, parts, title);
  return parts;
}

// Read `element` into `parts`, until they hold what the preview shows. A title, and
// what stands before it, has been said by the name; `title` is null once it has passed.
/** @returns the title still to come, or null once it has passed */
function read(
  ctx: Reading,
  element: Element,
  parts: Part[],
  title: Element | null,
): Element | null {
  if (element === ctx.stop) ctx.ended = true;
  if (ctx.ended || element === title) return null;
  if (element.matches(DRAWN) || (title && !readingUnder(title, element))) return title;
  // A question the user has answered shows its answer in place of its options; one
  // still open shows its options and then whose turn it is.
  const asks = question(element);
  if (!asks?.settled) {
    if (!title) drawn(ctx, element, parts);
    // Words standing beside a title of their own, as a titled item's do, follow it.
    else if (element.matches(TEXT_BLOCK) || holdsText(element)) {
      const { inline, cut } = excerptInlineOf(element, {
        drawn: !ctx.whole,
        until: ctx.stop,
        upTo: READ,
        after: title,
      });
      part(parts, "text", cut && inline ? joinInline([inline, "…"], "") : inline);
    } else readChildren(ctx, element, parts, title);
  }
  if (asks) parts.push({ kind: "state", words: asks.words });
  return null;
}

// The part `element` makes as the page draws it, or its children's parts.
function drawn(ctx: Reading, element: Element, parts: Part[]) {
  // A block holding the heading that ends the excerpt says what stands before it there.
  const holdsStop = ctx.stop !== null && readingUnder(ctx.stop, element);
  const textual = element.matches(TEXT_BLOCK) || holdsText(element);
  if (element.matches(HEADING)) part(parts, "heading", words(ctx, element));
  else if (holdsStop && !textual) readChildren(ctx, element, parts, null);
  else if (element.matches(LIST)) listPart(ctx, element, parts);
  else if (element.localName === "table") tablePart(ctx, element, parts);
  else if (element.localName === "figure" || element.localName === "img")
    figurePart(ctx, element, parts);
  else if (element.localName === "pre") {
    // Its first lines, and where the block runs on, the ellipsis cut prose ends in
    // (lib/text-format.js, `excerptWords`).
    const { text, cut } = said(ctx, element, "lines", ctx.whole, CODE);
    const all = text.trimEnd();
    const lines = all.split("\n").slice(0, LINES).join("\n").trimEnd();
    if (lines.trim())
      parts.push({ kind: "code", lines: cut || lines !== all ? `${lines}…` : lines });
  } else if (textual) {
    part(parts, "text", words(ctx, element));
    if (holdsStop) ctx.ended = true;
  } else if (!membersPart(ctx, element, parts)) readChildren(ctx, element, parts, null);
}

// A widget's children are the author's, which its drawing may hold (`authoredHolder`).
function readChildren(
  ctx: Reading,
  element: Element,
  parts: Part[],
  title: Element | null,
) {
  let still = title;
  for (const child of readingChildren(authoredHolder(element))) {
    if (full(ctx, parts)) break;
    still = read(ctx, child, parts, still);
  }
  return still;
}

function part(parts: Part[], kind: "heading" | "text", text: Inline) {
  if (text) parts.push({ kind, words: excerptInline(text, WORDS) });
}

// Words standing in an element of their own, as an option's do, make it a block of text.
const holdsText = (element: Element) =>
  [...authoredHolder(element).childNodes].some(
    (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
  );

function listPart(ctx: Reading, list: Element, parts: Part[]) {
  const items = [...list.children].filter(
    (item) => item.matches(list.localName === "dl" ? "dt" : "li") && draws(ctx, item),
  );
  const shown: { words: Inline; chosen: boolean }[] = [];
  for (const item of items) {
    if (shown.length >= ITEMS) break;
    const said =
      item.localName === "dt"
        ? termWords(ctx, item)
        : excerptInline(words(ctx, item), WORDS);
    if (said) shown.push({ words: said, chosen: false });
  }
  listed(parts, shown, items.length);
}

// A widget whose content is its members (`content: members`), as a question's options,
// a board's columns or a set of tabs are, reads as a list of their names, the first few
// and every one the widget's answer picks, marked as picked.
function membersPart(ctx: Reading, element: Element, parts: Part[]) {
  if (declarationFor(element)?.content !== "members") return false;
  // Each member is named, shown or not, as a set of tabs names each of its panels and
  // a settled question its folded options. The members are the widget's own children,
  // which its answer names, whether it draws them in place, through a slot of a root
  // its controls stand in or in its own drawing (`authoredHolder`).
  const members: Element[] = [];
  for (
    let member = authoredHolder(element).firstElementChild;
    member;
    member = member.nextElementSibling
  )
    if (!member.matches(DRAWN)) members.push(member);
  if (!members.length) return false;
  const chosen = picked(element);
  const kept = new Set(members.filter((member) => chosen.has(member.id)));
  for (const member of members) {
    if (kept.size >= ITEMS) break;
    kept.add(member);
  }
  const shown = members
    .filter((member) => kept.has(member))
    .map((member) => ({
      words: excerptInline(
        namedBy(ctx, ownNaming(member), true) || words(ctx, member, true),
        WORDS,
      ),
      chosen: chosen.has(member.id),
    }));
  listed(parts, shown, members.length);
  return true;
}

// The members the user has picked in a widget whose question they answer by picking its
// members (`verbs`): those their latest act records, which may be marks they have yet to
// send, else those the author marked, as in a group authored settled with its pick
// `selected`.
function picked(widget: Element): ReadonlySet<unknown> {
  const verb = declarationFor(widget)?.question;
  const held = readAtom(foldedWidgetsAtom).get(widget.id);
  const picks = (spec: ActionSpec | undefined) => spec?.record?.kind === "attribute";
  if (!verb || !held || !picks(held.specs.get(verb))) return new Set();
  const last = held.entries.findLast(({ spec }) => picks(spec));
  const value = last ? last.value : held.state[verb]?.value;
  return new Set(Array.isArray(value) ? value : []);
}

function listed(
  parts: Part[],
  items: { words: Inline; chosen: boolean }[],
  of: number,
) {
  if (items.length)
    parts.push({
      kind: "list",
      items,
      more: of > items.length ? `${of - items.length} more` : null,
    });
}

// A term with the descriptions after it, as a list of facts reads: “Observed: 1 in 40”.
function termWords(ctx: Reading, term: Element): Inline {
  const told: Inline[] = [];
  for (
    let at = term.nextElementSibling;
    at?.localName === "dd";
    at = at.nextElementSibling
  )
    told.push(words(ctx, at));
  return excerptInline(
    joinInline([words(ctx, term), joinInline(told, "; ")], ": "),
    WORDS,
  );
}

function tablePart(ctx: Reading, table: Element, parts: Part[]) {
  const caption = table.querySelector(":scope > caption");
  if (caption) part(parts, "heading", words(ctx, caption));
  const rows = (table as HTMLTableElement).rows;
  const shown: { words: Inline; head: boolean }[][] = [];
  for (const row of rows) {
    if (shown.length >= ROWS) break;
    if (!draws(ctx, row)) continue;
    const cells = [...row.cells]
      .slice(0, COLUMNS)
      .map((cell) => ({ words: words(ctx, cell), head: cell.localName === "th" }));
    if (cells.some((cell) => cell.words)) shown.push(cells);
  }
  const rest = rows.length - shown.length;
  if (shown.length && parts.length < PARTS)
    parts.push({
      kind: "table",
      rows: shown,
      more: rest > 0 ? counted(rest, "more row") : null,
    });
}

function figurePart(ctx: Reading, figure: Element, parts: Part[]) {
  const image = (
    figure.localName === "img" ? figure : figure.querySelector("img:not([data-lf-gen])")
  ) as HTMLImageElement | null;
  const drawing = figure.querySelector("svg");
  const figcaption = figure.querySelector(":scope > figcaption");
  const caption = figcaption ? words(ctx, figcaption) : "";
  // A picture is said where the page draws it, as its words are.
  const shows = (picture: Element | null) =>
    Boolean(picture && (ctx.whole || drawsWithin(picture)));
  const src = image && shows(image) ? image.currentSrc || image.src : "";
  if (src)
    parts.push({
      kind: "figure",
      src,
      caption: excerptInline(
        caption || (image?.alt ? labelWords(image.alt) : ""),
        WORDS,
      ),
    });
  // A drawing the page holds inline is said by its title.
  else
    part(
      parts,
      "text",
      (shows(drawing) &&
        labelWords(drawing?.querySelector(":scope > title")?.textContent)) ||
        caption,
    );
}

// What a widget asks of the user, where it asks, by the page's reading: its answer as a
// Done row says it, or that it waits on the user; `settled` once its options no longer
// stand open.
function question(element: Element): { words: Words; settled: boolean } | null {
  if (!element.id || !registry[element.localName]) return null;
  const item = readWork(readAtom).byId.get(`widget:${element.id}`);
  if (!hasSource(item, "widget")) return null;
  if (item.state === "ended") return { words: questionEnding(item), settled: true };
  return item.next_actor === "user"
    ? { words: leafText("Waiting on me"), settled: false }
    : null;
}

// A part as the preview's face draws it, with the face's builder.
const partView = <Msg>(h: Html.H<Msg>, part: Part): View.Content<Msg> => {
  const span = (kind: string, said: Inline) =>
    h.span.class(`lf-place-${kind}`).children(renderInline(h, said));
  const more = (said: string | null) => (said ? span("more", said) : null);
  switch (part.kind) {
    case "heading":
    case "text":
      return span(part.kind, part.words);
    case "state":
      return h.span.class("lf-place-state").children(voicedNodes(h, part.words));
    case "code":
      return span("code", part.lines);
    case "figure":
      return h.span
        .class("lf-place-figure")
        .children(
          h.img.attr("src", part.src).attr("alt", ""),
          part.caption ? span("text", part.caption) : null,
        );
    case "list":
      return h.span.class("lf-place-list").children(
        part.items.map((item) =>
          h.span
            .class("lf-place-item")
            .attr("data-lf-chosen", item.chosen ? "" : undefined)
            .children(renderInline(h, item.words)),
        ),
        more(part.more),
      );
    case "table":
      return h.span
        .class("lf-place-table")
        .style({
          "--lf-columns": String(Math.max(...part.rows.map((row) => row.length))),
        })
        .children(
          part.rows.map((row) =>
            h.span.class("lf-place-row").children(
              row.map((cell) =>
                h.span
                  .class("lf-place-cell")
                  .attr("data-lf-head", cell.head ? "" : undefined)
                  .children(renderInline(h, cell.words)),
              ),
            ),
          ),
          more(part.more),
        );
  }
};
