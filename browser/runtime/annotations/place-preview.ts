/* What a place on the page shows as a preview (preview.js), so a link into the page
   says where it points before a press takes the reader there (browser/AGENTS.md,
   "Pointing reads; pressing acts").

   A link into the page is one an author wrote, in the page or in a message's markup,
   whose fragment names a place of the page (`fragmentTarget`): an element by its id,
   or the part of a widget its key names. A link Leaf or a widget draws, such as a
   contents row or a heading's own link, is its drawer's to preview (`lfPreview`), since
   only it knows whether its words already say what the place holds; a contents row
   does. A link to another document keeps only the browser's status bar.

   The preview is a short rendering of the place, in the face's excerpt room:

   - its name, the way the authoring contract names an element (readings/addressable-names.js,
     `ownNaming`): a heading's words, the heading a section opens with, a tab's label, a
     table's or figure's caption, an `aria-label`; and for a place with no name of its
     own, or one the page draws nothing of, the name of the part it stands in, by the
     rule On Me groups its items by (records/thread/placement.js, `partOver`): the heading over
     it, or the nearest element holding it that the contract names;
   - its first few parts, in the page's order, each as the page draws it now and each a
     line of detail the face fits to its room (preview-placement.js, `fit`): a heading, a
     paragraph's words, a list's first items, a table's first rows, a figure's picture
     and caption, and a code block's first lines. A heading's
     parts are those of the part it heads itself: what follows it in its container, up to
     the next heading of its document's outline, however deep in a block that stands.
     Anything drawn before the name, such as an eyebrow, anything Leaf draws inside the
     place, and anything in it the page draws nothing of, are left out;
   - a widget's current state, from the reading the page already holds: where it asks
     the user something, its obligation's answer in the words a Done row says it in, or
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
   (`conversationsAbout`), so a preview looks them up. Obligations come from the index
   the publisher keeps by an obligation's id.

   Decisions: a table shows its first rows in its own columns, cut to one line a cell,
   since a row's cells read apart are a table's point; a figure shows its picture, the
   part a reader recognises it by; a chart, a diagram or anything else a widget draws
   shows only its name and words, since copying its drawing would carry its controls.
   Rejected: a clone of the place made inert, which repeats every id it holds and
   upgrades every widget in it. */
import { GENERATED, generatedOver } from "../base/ui-marks.js";
import { authoredHolder } from "../base/widget-roots.js";
import { fragmentTarget } from "../readings/anchor-resolution.js";
import { leadingTitle, ownNaming } from "../readings/addressable-names.js";
import { addressableWord } from "../lib/element-word.js";
import { TEXT_BLOCK } from "../state/kernel-facts.js";
import { obligationEnding } from "../records/obligations/answer.js";
import { readObligations } from "../records/obligations/place.js";
import { readAtom } from "../base/state-atom.js";
import { hasObligationSource } from "../state/obligations/source.js";
import {
  authoredScope,
  drawsWithin,
  excerpt,
  headed,
  HEADING,
  inPage,
  LEAF_SURFACE,
  pageDocument,
  readingChildren,
  readingParent,
  readingUnder,
} from "../readings/passages.js";
import { declarationFor, registry } from "../state/registry.js";
import { selectPart } from "../state/semantic-state.js";
import {
  conversationsAbout,
  headingAfter,
  partOver,
} from "../records/thread/placement.js";
import { leafSays, voicedNodes } from "../base/voice.js";
import { capitalized, counted, excerptWords, labelWords } from "../lib/words.js";
import type { Words } from "../base/voice.js";
import type { Draw } from "../base/preview-declaration.js";
import type { Naming } from "../readings/addressable-names.js";

type Part =
  | { kind: "heading" | "text"; words: string }
  | { kind: "list"; items: { words: string; chosen: boolean }[]; more: string | null }
  | { kind: "table"; rows: { words: string; head: boolean }[][]; more: string | null }
  | { kind: "figure"; src: string; caption: string }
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

// What Leaf draws in a place, which is no part of what its author put there.
const LEAF_DRAWN = `${GENERATED}, ${LEAF_SURFACE}`;
const LIST = "ul, ol, menu, dl";
// How the preview being read reads, set as it starts, and read by nothing after it
// ends: `whole` where the page draws none of what the place holds, which then reads
// whole, as the platform's `innerText` reads an element it does not render; `stop`, the
// heading that ends a heading's excerpt (`headingAfter`), null for any other place; and
// `ended` once the reading has met it.
let reading: { whole: boolean; stop: Element | null; ended: boolean } = {
  whole: false,
  stop: null,
  ended: false,
};
const full = (parts: readonly Part[]) => reading.ended || parts.length >= PARTS;
// The words an element shows, as the page draws them now, up to the heading that ends
// the excerpt (readings/passages.js, `says`): the one reader of every word the preview says.
// `whole` reads them drawn or not, as a widget's members are named (`membersPart`).
// Each reading reads no more than the preview shows (readings/passages.js, `excerpt`), and words
// cut short end in an ellipsis.
const said = (
  element: Element,
  format: "prose" | "lines" = "prose",
  whole: boolean = reading.whole,
  bound: { upTo?: number; lines?: number } = { upTo: READ },
) => excerpt(element, { format, drawn: !whole, until: reading.stop, ...bound });
const words = (element: Element, whole: boolean = reading.whole) => {
  const { text, cut } = said(element, "prose", whole);
  const shown = labelWords(text);
  return cut && shown ? `${shown}…` : shown;
};
// Whether the page draws what `element` holds, for a part with no words of its own to
// ask, as a list's item counted or a row of a table.
const draws = (element: Element) => reading.whole || drawsWithin(element, false);

/** The place a link into the page names, or null for any other link. */
export function linkedPlace(link: Element) {
  if (!link.matches('a[href^="#"]')) return null;
  const scope = authoredScope(link);
  const authored =
    (scope !== pageDocument() || inPage(link)) && !generatedOver(link, scope);
  return authored ? fragmentTarget(link.getAttribute("href")) : null;
}

/** What a link into the page previews: the place it names (`placePreview`). */
export function linkPreview(link: Element) {
  const place = linkedPlace(link);
  return place ? placePreview(place) : null;
}

/** A place on the page as a preview shows it (preview.js, `Preview`): its name, then
 * each of its parts and the conversations about it as a line of detail, each a view
 * function the face draws with its builder (`Draw`), so a face held to
 * a short room keeps the parts that fit whole and cuts the one the room ends in
 * (preview-placement.js, `fit`), in the face's excerpt room, about the place itself, so where the
 * page shows the place, the card stands clear of it rather than over what it previews. */
export function placePreview(place: Element) {
  const heading = place.matches(HEADING);
  reading = {
    whole: !drawsWithin(place, false),
    stop: heading ? headingAfter(place) : null,
    ended: false,
  };
  const title = heading ? null : leadingTitle(place);
  const name = heading ? words(place) : placeName(place);
  // A caption or a lone heading that names the place says nothing again below it.
  const parts = (heading ? sectionParts(place) : partsOf(place, title))
    .filter((part) => !("words" in part) || part.words !== name)
    .map((part) =>
      part.kind === "figure" && part.caption === name ? { ...part, caption: "" } : part,
    );
  const foot = conversations(place);
  if (!name && !parts.length && !foot) return null;
  return {
    name: name ? excerptWords(name, NAME) : null,
    detail: [...parts.map(partView), foot],
    about: place,
    excerpt: true,
  };
}

// A place with no name of its own takes the name of the part it stands in (`partOver`):
// the heading over it, or the nearest element holding it that the contract names, as
// a question's options take the question's and a paragraph under a sub-heading the
// sub-heading's. Its parts then say its words. A widget in no named part takes its
// word. A name an element gives is read as the page draws it, as the parts are, so a
// name the page draws nothing of, as a title hidden away, gives way to the next.
function placeName(place: Element) {
  return (
    namedBy(ownNaming(place)) ||
    partName(partOver(readAtom, place)) ||
    (registry[place.localName] ? capitalized(addressableWord(place)) : "")
  );
}
const partName = (part: Element | null) =>
  !part ? "" : part.matches(HEADING) ? words(part) : namedBy(ownNaming(part));

// A name's words, read as the page draws them where an element gives them.
const namedBy = (naming: Naming | null, whole: boolean = reading.whole) =>
  !naming ? "" : "words" in naming ? naming.words : words(naming.by, whole);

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
function sectionParts(heading: Element) {
  const parts: Part[] = [];
  for (const block of sectionOf(heading)) {
    if (full(parts)) break;
    read(block, parts, null);
  }
  return parts;
}

function partsOf(place: Element, title: Element | null) {
  const parts: Part[] = [];
  read(place, parts, title);
  return parts;
}

// Read `element` into `parts`, until they hold what the preview shows. A title, and
// what stands before it, has been said by the name; `title` is null once it has passed.
/** @returns the title still to come, or null once it has passed */
function read(element: Element, parts: Part[], title: Element | null): Element | null {
  if (element === reading.stop) reading.ended = true;
  if (reading.ended || element === title) return null;
  if (element.matches(LEAF_DRAWN) || (title && !readingUnder(title, element)))
    return title;
  // A question the user has answered shows its answer in place of its options; one
  // still open shows its options and then whose turn it is.
  const asks = question(element);
  if (!asks?.settled) {
    if (!title) drawn(element, parts);
    // Words standing beside a title of their own, as a titled item's do, follow it.
    else if (element.matches(TEXT_BLOCK) || holdsText(element)) {
      const all = words(element);
      const named = words(title);
      const at = all.indexOf(named);
      part(parts, "text", at < 0 ? all : all.slice(at + named.length).trim());
    } else readChildren(element, parts, title);
  }
  if (asks) parts.push({ kind: "state", words: asks.words });
  return null;
}

// The part `element` makes as the page draws it, or its children's parts.
function drawn(element: Element, parts: Part[]) {
  // A block holding the heading that ends the excerpt says what stands before it there.
  const holdsStop = reading.stop !== null && readingUnder(reading.stop, element);
  const textual = element.matches(TEXT_BLOCK) || holdsText(element);
  if (element.matches(HEADING)) part(parts, "heading", words(element));
  else if (holdsStop && !textual) readChildren(element, parts, null);
  else if (element.matches(LIST)) listPart(element, parts);
  else if (element.localName === "table") tablePart(element, parts);
  else if (element.localName === "figure" || element.localName === "img")
    figurePart(element, parts);
  else if (element.localName === "pre") {
    // Its first lines, and where the block runs on, the ellipsis cut prose ends in
    // (lib/words.js, `excerptWords`).
    const { text, cut } = said(element, "lines", reading.whole, {
      lines: LINES,
      upTo: CODE,
    });
    const lines = text.trimEnd();
    if (lines.trim()) parts.push({ kind: "code", lines: cut ? `${lines}…` : lines });
  } else if (textual) {
    part(parts, "text", words(element));
    if (holdsStop) reading.ended = true;
  } else if (!membersPart(element, parts)) readChildren(element, parts, null);
}

// A widget's children are the author's, which its drawing may hold (`authoredHolder`).
function readChildren(element: Element, parts: Part[], title: Element | null) {
  let still = title;
  for (const child of readingChildren(authoredHolder(element))) {
    if (full(parts)) break;
    still = read(child, parts, still);
  }
  return still;
}

function part(parts: Part[], kind: "heading" | "text", text: string) {
  if (text) parts.push({ kind, words: excerptWords(text, WORDS) });
}

// Words standing in an element of their own, as an option's do, make it a block of text.
const holdsText = (element: Element) =>
  [...authoredHolder(element).childNodes].some(
    (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
  );

function listPart(list: Element, parts: Part[]) {
  const items = [...list.children].filter(
    (item) => item.matches(list.localName === "dl" ? "dt" : "li") && draws(item),
  );
  const shown: { words: string; chosen: boolean }[] = [];
  for (const item of items) {
    if (shown.length >= ITEMS) break;
    const said =
      item.localName === "dt" ? termWords(item) : excerptWords(words(item), WORDS);
    if (said) shown.push({ words: said, chosen: false });
  }
  listed(parts, shown, items.length);
}

// A run of like members, as a question's options, a board's columns or a set of tabs
// are, reads as a list of their names, the first few and every one the widget's answer
// picks, marked as picked.
function membersPart(element: Element, parts: Part[]) {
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
    if (!member.matches(LEAF_DRAWN)) members.push(member);
  const [first] = members;
  if (
    !first ||
    members.length < 2 ||
    !registry[first.localName] ||
    members.some((member) => member.localName !== first.localName)
  )
    return false;
  const chosen = picked(element);
  const kept = new Set(members.filter((member) => chosen.has(member.id)));
  for (const member of members) {
    if (kept.size >= ITEMS) break;
    kept.add(member);
  }
  const shown = members
    .filter((member) => kept.has(member))
    .map((member) => ({
      words: excerptWords(
        namedBy(ownNaming(member), true) || words(member, true),
        WORDS,
      ),
      chosen: chosen.has(member.id),
    }));
  listed(parts, shown, members.length);
  return true;
}

const widgetStates = selectPart((root) => root.effective.widgets).atom;
// The members a widget's answer picks, as the widget reads its own state: the value of
// its `awaits` verb where that verb records a pick on the members it names
// (`verbs`), folded from the authored initial values and every action in force
// since, so a group authored settled with its pick `selected` marks that pick as the
// widget does.
function picked(widget: Element): ReadonlySet<unknown> {
  const verb = declarationFor(widget)?.awaits?.value;
  const record = verb ? declarationFor(widget)?.verbs?.[verb]?.record : null;
  const value =
    verb && record?.kind === "attribute"
      ? readAtom(widgetStates).get(widget.id)?.state[verb]?.value
      : null;
  return new Set(Array.isArray(value) ? value : []);
}

function listed(
  parts: Part[],
  items: { words: string; chosen: boolean }[],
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
function termWords(term: Element) {
  const told = [];
  for (
    let at = term.nextElementSibling;
    at?.localName === "dd";
    at = at.nextElementSibling
  )
    told.push(words(at));
  return excerptWords([words(term), told.join("; ")].filter(Boolean).join(": "), WORDS);
}

function tablePart(table: Element, parts: Part[]) {
  const caption = table.querySelector(":scope > caption");
  if (caption) part(parts, "heading", words(caption));
  const rows = (table as HTMLTableElement).rows;
  const shown: { words: string; head: boolean }[][] = [];
  for (const row of rows) {
    if (shown.length >= ROWS) break;
    if (!draws(row)) continue;
    const cells = [...row.cells]
      .slice(0, COLUMNS)
      .map((cell) => ({ words: words(cell), head: cell.localName === "th" }));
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

function figurePart(figure: Element, parts: Part[]) {
  const image = (
    figure.localName === "img" ? figure : figure.querySelector("img:not([data-lf-gen])")
  ) as HTMLImageElement | null;
  const drawing = figure.querySelector("svg");
  const figcaption = figure.querySelector(":scope > figcaption");
  const caption = figcaption ? words(figcaption) : "";
  // A picture is said where the page draws it, as its words are.
  const shows = (picture: Element | null) =>
    Boolean(picture && (reading.whole || drawsWithin(picture)));
  const src = image && shows(image) ? image.currentSrc || image.src : "";
  if (src)
    parts.push({
      kind: "figure",
      src,
      caption: excerptWords(caption || image?.alt, WORDS),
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
  const item = readObligations(readAtom).byId.get(`widget:${element.id}`);
  if (!hasObligationSource(item, "widget")) return null;
  if (item.state === "done") return { words: obligationEnding(item), settled: true };
  return item.next_actor === "user"
    ? { words: leafSays("Waiting on me"), settled: false }
    : null;
}

// How many conversations stand open about the place or anything in it, a heading's
// about the part it heads, and the user's turn where one is theirs, as the outline's
// owner gathered them (`conversationsAbout`).
function conversations(place: Element): Draw | null {
  const about = conversationsAbout(readAtom, place);
  if (!about) return null;
  return (h) =>
    h.span
      .class("lf-place-foot")
      .children(
        about.turn
          ? h.span.class("lf-place-turn").children(voicedNodes(h, about.turn.word))
          : null,
        h.span.children(counted(about.threads, "thread")),
      );
}

// A part as the preview's face draws it, with the face's builder.
const partView =
  (part: Part): Draw =>
  (h) => {
    const words = (kind: string, said: string) =>
      h.span.class(`lf-place-${kind}`).children(said);
    const more = (said: string | null) => (said ? words("more", said) : null);
    switch (part.kind) {
      case "heading":
      case "text":
        return words(part.kind, part.words);
      case "state":
        return h.span.class("lf-place-state").children(voicedNodes(h, part.words));
      case "code":
        return words("code", part.lines);
      case "figure":
        return h.span
          .class("lf-place-figure")
          .children(
            h.img.attr("src", part.src).attr("alt", ""),
            part.caption ? words("text", part.caption) : null,
          );
      case "list":
        return h.span.class("lf-place-list").children(
          part.items.map((item) =>
            h.span
              .class("lf-place-item")
              .attr("data-lf-chosen", item.chosen ? "" : undefined)
              .children(item.words),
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
                    .children(cell.words),
                ),
              ),
            ),
            more(part.more),
          );
    }
  };
