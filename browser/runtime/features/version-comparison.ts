/* Block-level version diffing, painted-source construction, change-run grouping,
 * base document loading, and change-card redline/account formatting for version
 * comparison (`features/version.js`).
 *
 * Block marks show which blocks changed; a change is a hunk of the block diff as
 * the page shows it, its run of changed blocks and the base blocks it took out
 * (`changeRuns`), which a reader counts and visits. A base is the one a Compare names, a
 * stamped version or the draft of the user's last visit.
 *
 * "Changes since vN": blocks whose text isn't present in the base version are marked,
 * each with a bar beside it, and a gap where blocks were taken out with a short one
 * (margin-bars.js), so re-reading a revision is cheap. A block is an element that holds
 * words itself, whatever its tag (`blockOf`), and a widget that renders its own body is
 * opaque to it. The base is any version older than the one being read, offered by its own row
 * in the picker's menu, where the note saying what changed in words sits beside the
 * press that marks it on the page.
 *
 * Both sides are sources: the base version's and this revision's, each painted with
 * the widget state it shows (`paintedSource`). What a module wrote into the page is in
 * neither, so it can't read as a change, marked or not. A changed block then marks the
 * live node its source node stands for (`standingFor`).
 *
 * The change's card (margin-bars.js draws it) answers what a change replaced without
 * travel to the other version and back, and without moving the page under the reader:
 * it stands over the change, in the chrome, and reads text from the two sources taken
 * at the comparison (`diffWordsOf`, a change's `removed`). The user chose it
 * over splicing the old words into the live blocks, which moves the text under
 * a press and cannot show a block the hunk took out, and over two columns.
 */
import { kindWord } from "../readings/addressable-names.js";
import { objectIds } from "../base/ids.js";
import { Effect, Schema } from "/vendor/effect-ui.js";
import { diffArrays } from "/vendor/jsdiff.esm.js";
import { drawnFrom, inChrome } from "../base/ui-marks.js";
import { queryAllUnder } from "../dom/shadow.js";
import type { SourceElement, SourceNode } from "../state/page-source.js";
import { inlineMarkdownFragment, renderMarkdown } from "../lib/markdown.js";
import { dataBody } from "../lib/data-body.js";
import { byRenderedOrder } from "../lib/shadow-tree.js";
import { alignInlineText } from "../lib/text-alignment.js";
import type { TextRun } from "../lib/text-alignment.js";
import { counted } from "../lib/words.js";
import { ADDRESSABLE } from "../readings/anchor-resolution.js";
import {
  elementById,
  pageDocument,
  phrasing,
  quoteFrom,
  textNodesUnder,
} from "../readings/passages.js";
import type { Segment } from "../readings/passages.js";
import { pageLinks } from "../records/page-markdown.js";
import { stageAuthoredStates } from "../records/projection/authored.js";
import { quoted } from "../records/widget-descriptors.js";
import { pageUrl, runtime } from "../state/context.js";
import { declaredElements } from "../state/registry.js";
import { foldWidgetStates, questionValue } from "../state/projection/model.js";
import { registry, sameRecord } from "../state/registry.js";
import type { Decision } from "../state/registry.js";
import { projectDocument, readApplication } from "../state/semantic-state.js";
import { pageFetch } from "../transport/http.js";
import { ServerClient, LayerRefused } from "../transport/server-client.js";
import { drawnFromSource, sourceKey } from "./drawn-source.js";
import type { ServedRevision, ServedViewResponse } from "../../types/contract.js";
import type { ProjectionEntry } from "../../types/domain.js";

/** A revision a comparison can start from: a stamped version, or a draft the user saw,
 *  which `visit` names by when. */
export type BaseRevision = Pick<ServedRevision, "revision" | "version" | "url"> & {
  visit?: "your last visit" | "an earlier visit";
};

/** A comparison's base: the revision the page is compared with, its document's address,
 *  and its name in what the comparison says. */
export const revisionBase = ({ revision, version, url, visit }: BaseRevision) =>
  Object.freeze({ revision, url, visit, name: visit ?? `v${version}` });

export type ComparisonBase = ReturnType<typeof revisionBase>;

/** A block a hunk took out of the base: the words it said, its element's name and its
 * word for the reader (lib/element-word.js), and the id it had, which pairs it with the
 * block that kept that id. */
// A block a change took out, with where it stood among the base version's blocks
// (`stood`), so its card reads it in its place (`buildChangeRedline`).
type Removed = Readonly<{
  id: string;
  tag: string;
  word: string;
  words: string;
  stood: number;
}>;

/** A change: one hunk of the block diff as the page shows it. `blocks` are its changed
 * blocks in page order, none where it only took blocks out; `removed` the base blocks it
 * took out; `at` where it stands, its first block, or for one that only took blocks out,
 * the element its gap stands before, after or in, as `gap` says (`changedSince`). */
export type Change = Readonly<{
  blocks: readonly Element[];
  removed: readonly Removed[];
  at: Element;
  gap: "before" | "after" | "in" | null;
}>;

export type ComparisonWords = { was: string | null; is: string | null };
export type VersionSource = readonly SourceNode[];
type RedlineBlock = { kind: "heading" | "code" | "text"; runs: TextRun[] };

// Opaque: an element the page draws from its source (`drawnFromSource`), so the text on
// screen is no block of words and its source is what compares; and a widget whose slots a
// decision retires, which holds two versions of one passage and is already its own mark.
// A widget that keeps its authored words (`verbatim`) compares them, whatever data it
// takes in besides.
const ownMarkSel = () =>
  Object.entries<Decision>(registry.$decisions)
    .filter(([, { retires }]) => Object.keys(retires).length)
    .map(([owner]) => owner)
    .join(",");
const diffOpaqueSel = () => [ownMarkSel(), drawnFromSource()].filter(Boolean).join(",");

// A containing prose block owns its words, not an opaque child's rendered data.
// Use the same boundary for comparison keys, stored words and inline ranges.
// The child has a key of its own in diffBlocks below.
const comparisonTextNodes = (root: Element, opaque: string = diffOpaqueSel()) =>
  textNodesUnder(root, "wrote", (child) =>
    child.matches(`script, style, noscript, ${opaque}`),
  );
const comparisonWords = (root: Element, opaque?: string) =>
  quoteFrom(comparisonTextNodes(root, opaque));

// Phrasing elements whose parts, such as a menu's options, aren't phrasing themselves,
// though the line draws the whole as one thing.
const DRAWN_WHOLE = "select, datalist, math, ruby";
// A data body is one source value. Its formatted paragraphs are its reading, not
// independent source units, so its owner is their block.
function blockOf({ node, words }: Segment) {
  const body = words?.closest(".lf-markdown-body");
  if (body) return body.parentElement;
  let block = node.parentElement?.closest(DRAWN_WHOLE) ?? words;
  while (block && phrasing(block)) block = block.parentElement;
  return block;
}
const ownWords = (block: Element, opaque?: string) =>
  quoteFrom(
    comparisonTextNodes(block, opaque).filter((segment) => blockOf(segment) === block),
  );

// The blocks of a painted source (`paintedSource`), each keyed by its own authored text
// (`wrote`), which leaves out what formatting generated, such as Markdown's media button.
function diffBlocks(root: Element): [Element, string][] {
  const keys = new Map<Element, string>();
  const opaque = diffOpaqueSel();
  // Comparing a Markdown body's source also detects changed emphasis.
  const bodies: NodeListOf<HTMLElement> = root.querySelectorAll(".lf-markdown-body");
  for (const body of bodies) {
    const owner = body.parentElement;
    if (!owner) throw new Error("A Markdown body must retain its containing owner");
    if (owner.closest(opaque)) continue;
    keys.set(owner, `markdown:${body.dataset.lfSourceWords}`);
  }
  const held = new Map<Element, Segment[]>();
  for (const segment of comparisonTextNodes(root, opaque)) {
    const block = blockOf(segment);
    if (!block || block === root || keys.has(block)) continue;
    const segments = held.get(block);
    if (segments) segments.push(segment);
    else held.set(block, [segment]);
  }
  for (const [block, segments] of held) {
    const key = quoteFrom(segments);
    if (key) keys.set(block, key);
  }
  const ownMark = ownMarkSel();
  for (const el of root.querySelectorAll(opaque)) {
    // An svg inside a widget is its widget's, and an image in Markdown its body's.
    if (el.parentElement?.closest(`${opaque}, .lf-markdown-body`)) continue;
    // One that is its own mark keys by its name, so that only a new one marks.
    keys.set(
      el,
      ownMark && el.matches(ownMark) ? ` ${el.localName}#${el.id}` : ` ${sourceKey(el)}`,
    );
  }
  // In document order, which the comparison's ordered diff lines up.
  return [...keys].sort(([a], [b]) =>
    a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
  );
}

export class VersionLoadError extends Schema.TaggedError<
  VersionLoadError,
  { readonly brand: unique symbol }
>()("VersionLoadError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

/** What a comparison folds of one revision at a log boundary, as `/api/view` answers it:
 * its document projection. */
function baseReading(
  baseRevision: number,
  throughSeq: number,
): Effect.Effect<ServedViewResponse, VersionLoadError | LayerRefused, ServerClient> {
  const failed = (cause?: unknown) =>
    new VersionLoadError({
      message: `revision r${baseRevision} not projected`,
      cause,
    });
  return Effect.gen(function* () {
    const params = new URLSearchParams({
      revision: String(baseRevision),
      through_seq: String(throughSeq),
    });
    const res = yield* Effect.tryPromise({
      try: (signal) => pageFetch(pageUrl(`api/view?${params}`), { signal }),
      catch: failed,
    });
    // The reading is another revision's, so only its server is held to this document's.
    if (!(yield* ServerClient).admitReading(res))
      return yield* new LayerRefused({ message: "Leaf changed while comparing" });
    if (!res.ok) return yield* failed();
    return yield* Effect.tryPromise({
      try: () => res.json() as Promise<ServedViewResponse>,
      catch: failed,
    });
  });
}

// The longest run of `after` that keeps the order `before` gave the same units:
// the units that did not move.
function inOrder(before: readonly string[], after: readonly string[]) {
  const kept = new Set<string>();
  for (const part of diffArrays(before as string[], after as string[]))
    if (!part.added && !part.removed) for (const unit of part.value) kept.add(unit);
  return kept;
}

// A painted source holds the same accepted body projection as its revision would
// show: the event's exact source, never a collapsed comparison value.
function paintBodies(
  doc: Document,
  widgets: ReturnType<typeof readApplication>["effective"]["widgets"],
) {
  for (const [id, { state, specs }] of widgets)
    for (const [verb, value] of Object.entries(state)) {
      const spec = specs.get(verb);
      if (spec?.record?.kind !== "body" || !("action" in value) || !value.action)
        continue;
      const body: HTMLElement | null | undefined = doc
        .getElementById(id)
        ?.querySelector(":scope > .lf-markdown-body");
      if (body) {
        if (typeof value.value !== "string")
          throw new Error("A body record requires Markdown text");
        paintBody(body, value.value);
      }
    }
}

// A child an action in force created (`creates`) stood on the page that revision
// showed, so its painted source holds it too, as passages.py adds it to the file's
// reading: at its owner's end, marked `data-lf-added`, its words the user's inline
// Markdown. Without it, an option the user added before the base reads as changed since.
function placeCreated(
  doc: Document,
  widgets: ReturnType<typeof readApplication>["effective"]["widgets"],
) {
  for (const [id, { state, specs }] of widgets)
    for (const [verb, value] of Object.entries(state)) {
      const creates = specs.get(verb)?.creates;
      if (!creates || !("units" in value)) continue;
      const owner = doc.getElementById(id);
      if (!owner) continue;
      const { child, words } = creates;
      for (const [unit, { detail }] of Object.entries(value.units)) {
        if (doc.getElementById(unit)) continue;
        const created = doc.createElement(child);
        created.id = unit;
        created.toggleAttribute("data-lf-added", true);
        const text = detail[words];
        if (typeof text !== "string")
          throw new Error("A created child requires its declared words");
        created.append(doc.importNode(inlineMarkdownFragment(text, pageLinks), true));
        owner.append(created);
      }
    }
}

// A revision's source as that revision shows with `widgets`' state: a copy in a
// document of its own, its Markdown formatted, its body records painted and the
// children its actions created placed. `sourceOf` maps each copied element to the
// source element it copies, read before formatting replaces a Markdown body's <pre>;
// what the painting made has none.
const SVG_NS = "http://www.w3.org/2000/svg";
const MATH_NS = "http://www.w3.org/1998/Math/MathML";

function materializeNodes(
  doc: Document,
  nodes: readonly SourceNode[],
  parent: Element,
  sourceOf: WeakMap<Element, SourceElement>,
  ns: string | null = null,
) {
  for (const node of nodes) {
    if (typeof node === "string") {
      parent.append(doc.createTextNode(node));
      continue;
    }
    const nextNs =
      node.tag === "svg"
        ? SVG_NS
        : node.tag === "math"
          ? MATH_NS
          : ns === SVG_NS && node.tag === "foreignObject"
            ? null
            : ns;
    const el = nextNs
      ? doc.createElementNS(nextNs, node.tag)
      : doc.createElement(node.tag);
    for (const [name, value] of Object.entries(node.attrs)) {
      try {
        el.setAttribute(name, value);
      } catch {
        // Ignore invalid attribute names in authored source.
      }
    }
    sourceOf.set(el, node);
    if (node.markup !== undefined) el.innerHTML = node.markup;
    else materializeNodes(doc, node.children, el, sourceOf, nextNs);
    parent.append(el);
  }
}

/** Build an on-demand map from `SourceElement` to live DOM `Element` (`drawnFrom`). */
function liveElementsBySource(
  root: Element = pageDocument(),
): Map<SourceElement, Element> {
  const map = new Map<SourceElement, Element>();
  for (const el of root.querySelectorAll("*")) {
    const src = drawnFrom(el);
    if (src) map.set(src, el);
  }
  return map;
}

// A Markdown body in a copy holds its words' rendering, as the page draws it
// (records/page-markdown.js, `markdownSource`), and its words as the key the comparison reads (`diffBlocks`).
function paintBody(body: Element, words: string) {
  body.setAttribute("data-lf-source-words", words);
  body.innerHTML = renderMarkdown(words, pageLinks, false);
}

// Each element of a served copy declaring its data body Markdown (`content: markdown`)
// stands its words' rendering in place of its `<pre>`, as the page's tree draws it
// (`markdownBody` in records/leaf-root.js).
function formatDeclaredMarkdown(doc: Document, root: Element) {
  for (const element of declaredElements(
    root,
    (entry) => entry.content === "markdown",
  )) {
    const pre = element.querySelector(":scope > pre");
    if (!pre) continue;
    const body = doc.createElement("div");
    body.className = "lf-markdown-body";
    paintBody(body, dataBody(element));
    pre.replaceWith(body);
  }
}

export function paintedSource(
  source: Element | readonly SourceNode[],
  widgets: ReturnType<typeof readApplication>["effective"]["widgets"],
) {
  const doc = document.implementation.createHTMLDocument("");
  const sourceOf = new WeakMap<Element, SourceElement>();
  let root: HTMLElement;
  if (Array.isArray(source)) {
    root = doc.body;
    materializeNodes(doc, source, root, sourceOf);
  } else {
    root = doc.importNode(source as Element, true) as HTMLElement;
    doc.body.replaceWith(root);
  }
  formatDeclaredMarkdown(doc, root);
  paintBodies(doc, widgets);
  placeCreated(doc, widgets);
  return { doc, root, sourceOf };
}

function standingFor(
  block: Element,
  current: ReturnType<typeof paintedSource>,
  liveBySource: ReadonlyMap<SourceElement, Element>,
) {
  let at: Element | null = block;
  for (; at && at !== current.root; at = at.parentElement) {
    const original = current.sourceOf.get(at);
    const paired = original && liveBySource.get(original);
    if (paired?.isConnected) return paired;
    const named = at.id ? elementById(at.id, pageDocument()) : null;
    if (named?.isConnected) return named;
  }
  return null;
}

// The ordered diff costs the page's length times the edits it finds, on the main
// thread, so past this many edits, such as a long page rewritten whole, the comparison
// reads a block as unchanged wherever the base holds its words, in one pass.
const MAX_BLOCK_EDITS = 1_000;
const heldAnywhere = (before: string[], after: [Element, string][]) => {
  const held = new Map<string, number>();
  for (const key of before) held.set(key, (held.get(key) ?? 0) + 1);
  return after.map(([, key]) => {
    const left = held.get(key) ?? 0;
    if (left) held.set(key, left - 1);
    return { value: [key], added: !left, removed: false };
  });
};

// The nearest element holding both of two elements of one document.
const around = (one: Element, other: Element) => {
  let at = one.parentElement;
  while (at && !at.contains(other)) at = at.parentElement;
  return at;
};

/** Base blocks a hunk took out with nothing in their place, and the element their gap
 * stands beside, or in (`gapIn`). */
type Gap = { gone: [Element, string][]; at: Element };

// The content half: the live nodes standing for the blocks of `current` that changed
// since `base` (`changed`), both painted sources, and for the unchanged blocks that
// separate one change from the next (`kept`). An ordered diff of the two sources'
// block keys lines their blocks up, as a diff of a file's lines does, so a short block
// such as a table's "No" cell is unchanged only where it lines up with the base, not
// wherever the base holds the same words. A block the diff inserts with words it
// removed elsewhere has only moved, and stays unmarked, and the base block it came from
// was not taken out.
//
// Every other base block the diff removes stands in the gap it left, in the part of the
// page it stood in. It stands after the unchanged block before the gap where it shared
// an element with that block that the block after the gap is outside, as the last
// paragraph of a `details` does (`gapAfter`, keyed by the block before), and otherwise
// before the block after the gap, which, where it is new, replaced it (`gapBefore`,
// keyed by the block after). Where the gap ends the page, it stands after the last
// block. Where it was the last block of an element neither of those blocks is in, such
// as a tab whose every paragraph was removed, it stands in that element, found by its
// id (`gapIn`, keyed by the element). The element its gap stands beside is the block,
// or the block's ancestor inside the element the two shared, so a paragraph removed just
// before a `details` stands before the `details` rather than before its summary (`at`).
// A revision landing asks this of the source it replaced, to tint the blocks the
// revision changed.
export function changedSince(
  base: ReturnType<typeof paintedSource>,
  current: ReturnType<typeof paintedSource>,
  liveBySource: ReadonlyMap<SourceElement, Element> = liveElementsBySource(),
) {
  const baseBlocks = diffBlocks(base.root);
  const before = baseBlocks.map(([, key]) => key);
  const after = diffBlocks(current.root);
  const parts =
    diffArrays(
      before,
      after.map(([, key]) => key),
      { maxEditLength: MAX_BLOCK_EDITS },
    ) ?? heldAnywhere(before, after);
  const removed = new Map<string, number>();
  for (const part of parts)
    if (part.removed)
      for (const key of part.value) removed.set(key, (removed.get(key) ?? 0) + 1);
  const changed = new Set<Element>();
  const kept = new Set<Element>();
  const moved = new Map<string, number>();
  const gapBefore = new Map<Element, Gap>();
  const gapAfter = new Map<Element, Gap>();
  const gapIn = new Map<Element, Gap>();
  /** A live block, this revision's source block it stands for, and the base block it
   * kept, null where it is new. */
  type Placed = { live: Element; source: Element; was: Element | null };
  // The live element `taken` stands in where it was the last block of it: the nearest
  // element that held it and neither block beside its gap, with an id the live page
  // still has, holding neither block there either.
  const emptied = (taken: Element, beside: Placed[]) => {
    for (let at = taken.parentElement; at; at = at.parentElement) {
      if (beside.some(({ was }) => was && at.contains(was))) return null;
      const same = at.id ? current.doc.getElementById(at.id) : null;
      const live = same && standingFor(same, current, liveBySource);
      if (live && !beside.some((each) => live.contains(each.live))) return live;
    }
    return null;
  };
  // The element the taken block `near` shared with the base block `by` kept, found in
  // this revision's source as many elements up from `by` as it was in the base, and its
  // child holding `by`, beside which a gap between them stands.
  const sharedWith = (by: Placed, near: Element) => {
    let child = by.source;
    if (by.was?.contains(near)) return { holder: child, child };
    const shared = by.was && around(near, by.was);
    if (shared)
      for (let up = by.was; up?.parentElement && up.parentElement !== shared;) {
        up = up.parentElement;
        child = child.parentElement ?? child;
      }
    return { holder: child.parentElement, child };
  };
  const stand = (
    gaps: Map<Element, Gap>,
    key: Element,
    at: Element,
    gone: [Element, string][],
  ) => {
    const gap = gaps.get(key);
    if (gap) gap.gone.push(...gone);
    else gaps.set(key, { gone, at });
  };
  let pending: [Element, string][] = [];
  // Stand the blocks taken out since `last` in their gap, before `next`.
  const flush = (last: Placed | null, next: Placed | null) => {
    const flanks = [last, next].filter((each) => each !== null);
    const groups: {
      gaps: Map<Element, Gap>;
      by: Placed | Element;
      gone: [Element, string][];
    }[] = [];
    for (const entry of pending) {
      const [taken] = entry;
      const inside = emptied(taken, flanks);
      const behind =
        last &&
        (!next || (last.was && !sharedWith(last, taken).holder?.contains(next.source)));
      const [gaps, by] = inside
        ? [gapIn, inside]
        : behind
          ? [gapAfter, last]
          : [gapBefore, next];
      if (!by) continue;
      const group = groups.at(-1);
      if (group?.gaps === gaps && group.by === by) group.gone.push(entry);
      else groups.push({ gaps, by, gone: [entry] });
    }
    for (const { gaps, by, gone } of groups)
      if (by instanceof Element) stand(gaps, by, by, gone);
      else {
        const near = gaps === gapAfter ? gone[0] : gone.at(-1);
        const child = near && sharedWith(by, near[0]).child;
        stand(
          gaps,
          by.live,
          (child && standingFor(child, current, liveBySource)) ?? by.live,
          gone,
        );
      }
    pending = [];
  };
  // The base element each drawing new to a hunk was redrawn from: of those the hunk took
  // out of its kind, the one of its id where both revisions hold it, else the first. Its
  // key is its whole source, so without this the hunk would read one replaced by another.
  const drawnBefore = new Map<Element, Element>();
  const redrawn = new Map<Element, Element>();
  const opaque = diffOpaqueSel();
  const added = new Set(parts.flatMap((part) => (part.added ? part.value : [])));
  const pairRedrawn = (sources: [Element, string][]) => {
    for (const [source, key] of sources) {
      if (removed.get(key) || !source.matches(opaque)) continue;
      const at = pending.findIndex(
        ([was, wasKey]) =>
          was.localName === source.localName &&
          !added.has(wasKey) &&
          (was.id === source.id ||
            (!current.doc.getElementById(was.id) &&
              !base.doc.getElementById(source.id))),
      );
      const [was] = at < 0 ? [] : pending.splice(at, 1);
      if (was) drawnBefore.set(source, was[0]);
    }
  };
  let last: Placed | null = null;
  let next = 0;
  let gone = 0;
  for (const part of parts) {
    if (part.removed) {
      pending.push(...baseBlocks.slice(gone, (gone += part.value.length)));
      continue;
    }
    const from = gone;
    if (!part.added) gone += part.value.length;
    const sources = after.slice(next, (next += part.value.length));
    if (part.added) pairRedrawn(sources);
    for (const [i, key] of part.value.entries()) {
      const source = sources[i]?.[0];
      const block = source && standingFor(source, current, liveBySource);
      if (!source || !block) continue;
      const was = part.added ? null : (baseBlocks[from + i]?.[0] ?? null);
      if (was) kept.add(block);
      else if (removed.get(key)) {
        removed.set(key, (removed.get(key) ?? 0) - 1);
        moved.set(key, (moved.get(key) ?? 0) + 1);
        continue;
      } else {
        changed.add(block);
        const from = drawnBefore.get(source);
        if (from) redrawn.set(block, from);
      }
      const placed = { live: block, source, was };
      flush(last, placed);
      last = placed;
    }
  }
  flush(last, null);
  // A moved block's base copy was not taken out.
  const takenOut = (list: [Element, string][]) =>
    list.flatMap(([block, key]) => {
      const left = moved.get(key) ?? 0;
      if (!left) return [block];
      moved.set(key, left - 1);
      return [];
    });
  const taken = (gaps: Map<Element, Gap>) =>
    new Map(
      [...gaps].map(([block, gap]) => [
        block,
        { at: gap.at, gone: takenOut(gap.gone) },
      ]),
    );
  return {
    changed,
    kept,
    redrawn,
    gapBefore: taken(gapBefore),
    gapAfter: taken(gapAfter),
    gapIn: taken(gapIn),
    order: new Map(baseBlocks.map(([block], i) => [block, i])),
  };
}

/** Where the words a block holds itself stand, or null where it holds no other block, so
 * its whole box is theirs. */
export function ownRange(block: Element): Range | null {
  const words = comparisonTextNodes(block).filter(({ node, start, end }) =>
    /\S/.test(node.data.slice(start, end)),
  );
  const own = words.filter((segment) => blockOf(segment) === block);
  const [first, last] = [own[0], own.at(-1)];
  if (!first || !last || own.length === words.length) return null;
  const range = document.createRange();
  range.setStart(first.node, first.start);
  range.setEnd(last.node, last.end);
  return range;
}

// An element's part in a key: its id where it has one, so the element a revision draws
// anew in its place takes the same key, else the element itself.
const elementIds = objectIds();
export const elementKey = (element: Element) =>
  element.id ? `#${element.id}` : `@${elementIds(element)}`;
/** A change's key: where it stands, and for a gap which side of that element, or in it.
 *  The comparison read again for a revision finds the same change by it. */
export const changeKey = ({ at, gap }: Pick<Change, "at" | "gap">) =>
  `${elementKey(at)} ${gap ?? "blocks"}`;

/** The element a change that only took blocks out stands in: the one its gap is in. */
export const gapHolder = ({ at, gap }: Pick<Change, "at" | "gap">) =>
  gap === "in" ? at : (at.parentElement ?? at);

// The view a block stands in, which shows and hides as one: the nearest `details`
// holding it, member of a widget's declared views (`views`), such as a tab, or
// element a disclosure control names (ARIA's `aria-expanded` with `aria-controls`, or
// the elements it reflects, `ariaControlsElements`), such as a settled options group's
// options, which share their one control's view. The control may stand in a declared
// shadow root, as that group's row does. Each is structure, so a change's extent
// doesn't depend on which views were open when the comparison ran. A fold whose control
// names nothing is no view.
function viewOf(block: Element, controls: Map<Element, Element>) {
  for (let at = block as Element | null; at; at = at.parentElement) {
    if (at.localName === "details") return at;
    const members = registry[at.parentElement?.localName ?? ""]?.views?.members;
    if (members && at.matches(members)) return at;
    const control = controls.get(at);
    if (control) return control;
  }
  return null;
}

type Gaps = Map<Element, { at: Element; gone: Removed[] }>;

// A change is a run of marked blocks in one view with no unchanged block between them
// in rendered order, as a diff's hunk is a run of changed lines, holding the base blocks
// its hunks took out. A reader takes such a run, such as a section rewritten whole, for
// one edit. A hunk that only took blocks out is a change like any other, with no blocks:
// it stands at its gap, by the unchanged block beside it (`changedSince`), so the reader
// meets no break where a change's new side reaches zero. Each marked block keeps its own
// bar and a gap a short one (margin-bars.js), and everything that counts or visits
// changes reads the runs (`comparisonChanges`), so a run has one margin entry, one stop
// of the walk and one place in a widget's count. A block answers for its own words, so an
// unchanged block inside a marked one ends the run as one after it does. A run ends where a
// view does, so a change hidden in a closed disclosure or another tab doesn't hold the
// margin entry of one the reader can see. A base block that kept its id in a run's
// blocks is that block edited, and reads there (`changeRedline`) rather than as taken
// out.
function changeRuns(
  marked: Set<Element>,
  kept: Set<Element>,
  { gapBefore, gapAfter, gapIn }: { gapBefore: Gaps; gapAfter: Gaps; gapIn: Gaps },
) {
  const runs: {
    blocks: Element[];
    removed: Removed[];
    at: Element;
    gap: Change["gap"];
  }[] = [];
  let run: (typeof runs)[number] | null = null;
  // The view the run stands in.
  let view: Element | null = null;
  const controls = new Map<Element, Element>();
  for (const control of queryAllUnder(document, "[aria-expanded]"))
    for (const controlled of control.ariaControlsElements ?? [])
      controls.set(controlled, control);
  // A gap's blocks join the run where it stands in the run's view, else stand alone.
  const place = (
    found: { at: Element; gone: Removed[] } | undefined,
    gap: "before" | "after" | "in",
  ) => {
    if (!found?.gone.length) return;
    const { at, gone } = found;
    if (run && view === viewOf(gapHolder({ at, gap }), controls))
      run.removed.push(...gone);
    else runs.push({ blocks: [], removed: [...gone], at, gap });
  };
  const ordered = byRenderedOrder(
    [...new Set([...marked, ...kept, ...gapIn.keys()])],
    (n) => n,
  );
  for (const node of ordered) {
    const found = gapBefore.get(node);
    if (marked.has(node)) {
      const here = viewOf(node, controls);
      const gone = found?.gone ?? [];
      if (run && view === here) {
        run.blocks.push(node);
        run.removed.push(...gone);
      } else {
        runs.push((run = { blocks: [node], removed: [...gone], at: node, gap: null }));
        view = here;
      }
    } else {
      place(found, "before");
      run = null;
    }
    place(gapIn.get(node), "in");
    place(gapAfter.get(node), "after");
  }
  return runs.map((each) => {
    const ids = new Set(each.blocks.map((block) => block.id).filter(Boolean));
    return Object.freeze({
      ...each,
      blocks: Object.freeze(each.blocks),
      removed: Object.freeze(each.removed.filter(({ id }) => !id || !ids.has(id))),
    });
  });
}

// What changed since a base, read from its document and the server's reading of it
// (`loadBase`) without touching the page: the blocks a comparison marks, the earlier
// readings its cards show, and its changes (`commitDiff` puts them on the page). A
// count of the changes reads the same answer and marks nothing (`changesSince`).
export function diffWith(
  doc: Document,
  baseAuthored: Parameters<typeof foldWidgetStates>[0],
  baseDocument: ServedViewResponse["document"],
  currentVersion: VersionSource,
) {
  // The base version's widget state, folded as the publisher folds the current one:
  // its authored values, staged before its Markdown was formatted, under the
  // projection the server read for it. A report in force at the base painted there
  // just as an action did, so what the user saw includes it. The server reads each
  // event under the declaration it was admitted with, and the base's authored values
  // are decoded under this document's; an entry whose verb was declared otherwise
  // then has no value here to compare, so the fold leaves it out.
  const baseProjection = projectDocument(baseDocument.projection);
  const declaredAlike = ({ e, spec }: ProjectionEntry) => {
    const current = baseAuthored.get(e.widget)?.specs.get(e.verb);
    return current?.unit === spec.unit && sameRecord(current.record, spec.record);
  };
  const baseWidgets = foldWidgetStates(baseAuthored, {
    ...baseProjection,
    desired: new Map(
      [...baseProjection.desired].filter(([, entry]) => declaredAlike(entry)),
    ),
  });
  const marked = new Set<Element>();
  const mark = (target: Element) => marked.add(target);
  const base = paintedSource(pageDocument(doc), baseWidgets);
  const current = paintedSource(currentVersion, readApplication().effective.widgets);
  const { changed, kept, redrawn, gapBefore, gapAfter, gapIn, order } = changedSince(
    base,
    current,
  );
  for (const block of changed) mark(block);
  // The state half: block keys catch words, and a pure state change — a card
  // in a different column, a pick on a different option — has no text of its
  // own. Compare declared state instead: the base fold above against the
  // publisher's current one. Body records are words and the block keys above own
  // them.
  for (const [id, now] of readApplication().effective.widgets) {
    const before = baseWidgets.get(id);
    const widget = elementById(id);
    // New to this revision: the content half marks it.
    if (!before || !widget || inChrome(widget) || quoted(widget)) continue;
    for (const [verb, spec] of now.specs) {
      if (!spec.record || spec.record.kind === "body" || !before.specs.has(verb))
        continue;
      if (spec.record.kind === "position") {
        // The moved card itself is where the change reads: one in another
        // container, or one out of order among those its container held at the
        // base, the fewest cards whose moving explains the new order.
        const oldPosition = before.state[verb],
          newPosition = now.state[verb];
        if (
          !oldPosition ||
          !newPosition ||
          !("ranks" in oldPosition) ||
          !("ranks" in newPosition)
        )
          throw new Error("A position record requires its ranked unit values");
        const was = oldPosition.value;
        const placed = Object.values(was).flat();
        for (const [container, ids] of Object.entries(newPosition.value)) {
          const stayed = was[container] ?? [];
          const kept = inOrder(
            stayed.filter((unit) => ids.includes(unit)),
            ids.filter((unit) => stayed.includes(unit)),
          );
          for (const unit of ids) {
            if (!placed.includes(unit) || kept.has(unit)) continue;
            const moved = elementById(unit);
            if (moved) mark(moved);
          }
        }
        continue;
      }
      const { value } = questionValue(now, verb, true);
      if (
        JSON.stringify(value) ===
        JSON.stringify(questionValue(before, verb, true).value)
      )
        continue;
      // The option now picked is where a pick reads; anything else reads on its
      // widget.
      // An attribute record's value is the ids it picks.
      const ids = value as string[];
      const picked =
        spec.record.kind === "attribute" && ids.length === 1
          ? elementById(ids[0])
          : null;
      mark(picked ?? widget);
    }
  }
  // One pass over everything marked, after both halves, because the two halves mark
  // for different reasons and a block reached by either is a block a user can ask
  // about. The words are taken here rather than at the press: this is the one moment
  // the two sources are in hand, and holding them open for a press that may never come
  // would keep two more documents alive for the life of the comparison.
  const opaque = diffOpaqueSel();
  const paired = new Map<Element, number | null>();
  const words: Map<Element, ComparisonWords> = new Map();
  for (const block of marked) {
    const pair =
      (block.id ? base.doc.getElementById(block.id) : null) ?? redrawn.get(block);
    if (pair) paired.set(block, order.get(pair) ?? null);
    if (!block.matches(ADDRESSABLE) || block.closest(opaque)) continue;
    const [was, is] = [base, current].map(({ doc }) => doc.getElementById(block.id));
    words.set(block, {
      was: was ? ownWords(was, opaque) : null,
      is: is ? ownWords(is, opaque) : null,
    });
  }
  // What each base block a hunk took out said, read while its source is in hand.
  const takenOut = (blocks: Element[]) =>
    blocks.map((block) =>
      Object.freeze({
        id: block.id,
        tag: block.localName,
        word: kindWord(block),
        words: block.matches(opaque) ? "" : ownWords(block, opaque),
        stood: order.get(block) as number,
      }),
    );
  const read = (gaps: Map<Element, { at: Element; gone: Element[] }>) =>
    new Map(
      [...gaps].map(([block, { at, gone }]) => [block, { at, gone: takenOut(gone) }]),
    );
  const changes = changeRuns(marked, kept, {
    gapBefore: read(gapBefore),
    gapAfter: read(gapAfter),
    gapIn: read(gapIn),
  });
  return { marked, paired, words, changes };
}

// A base's document and the server's projection of it at the log this tab has applied,
// which `diffWith` reads. Interrupting the fiber aborts any in-flight fetches.
export function loadBase(
  base: ComparisonBase,
  fetchDocument: (url: string) => Effect.Effect<Document, VersionLoadError>,
) {
  const noReading = () =>
    new VersionLoadError({ message: "A comparison requires an accepted log reading" });
  return Effect.gen(function* () {
    let throughSeq = runtime.lastEventSeq;
    if (throughSeq === null) return yield* noReading();
    const [doc, initialView] = yield* Effect.all(
      [fetchDocument(base.url), baseReading(base.revision, throughSeq)],
      { concurrency: 2 },
    );
    let baseDocument = initialView.document;
    while (runtime.lastEventSeq !== throughSeq) {
      throughSeq = runtime.lastEventSeq;
      if (throughSeq === null) return yield* noReading();
      ({ document: baseDocument } = yield* baseReading(base.revision, throughSeq));
    }
    // Typed authored state reads the source, which formatting leaves alone: it formats
    // a copy (`paintedSource`).
    const baseAuthored = stageAuthoredStates(doc);
    return { doc, baseDocument, baseAuthored };
  });
}

// ---------- what a change replaced ----------
// A marked block's two readings, where its live words are its source's: a block a module
// writes into shows what the page shows and compares nothing.
function blockWords(
  target: Element,
  diffWordsOf: ReadonlyMap<Element, ComparisonWords>,
) {
  const words = diffWordsOf.get(target);
  return words && words.is === ownWords(target) ? words : null;
}

// One word for a set of blocks: theirs where they share one, else "block".
const nounOf = (words: string[]) => {
  const [first = "block", ...rest] = words.map((word) =>
    word === "code" ? "code block" : word,
  );
  return rest.every((word) => word === first) ? first : "block";
};

/** What a change did, in the reader's words: "2 paragraphs replaced by 3", "1 paragraph
 * removed", "1 item edited, 1 added". A part naming the same kind of block as the one
 * before it leaves the noun out. */
export function formatChangeAccount(
  { blocks, removed }: Change,
  diffPaired: ReadonlyMap<Element, number | null>,
  diffWordsOf: ReadonlyMap<Element, ComparisonWords>,
) {
  const added = blocks.filter((block) => !diffPaired.has(block));
  const edited = blocks.filter((block) => {
    const words = diffPaired.has(block) && blockWords(block, diffWordsOf);
    return words && words.was !== words.is;
  });
  const changed = blocks.filter(
    (block) => diffPaired.has(block) && !edited.includes(block),
  );
  const out = removed.map(({ word }) => word);
  const into = added.map(kindWord);
  const parts: [number, string, string][] = [];
  if (edited.length)
    parts.push([edited.length, nounOf(edited.map(kindWord)), "edited"]);
  if (out.length && into.length)
    parts.push([out.length, nounOf([...out, ...into]), `replaced by ${into.length}`]);
  else if (out.length) parts.push([out.length, nounOf(out), "removed"]);
  else if (into.length) parts.push([into.length, nounOf(into), "added"]);
  if (changed.length)
    parts.push([changed.length, nounOf(changed.map(kindWord)), "changed"]);
  return parts
    .map(([n, noun, verb], i) =>
      parts[i - 1]?.[1] === noun ? `${n} ${verb}` : `${counted(n, noun)} ${verb}`,
    )
    .join(", ");
}

// Whether a change has words to show: a block it took out, or one whose words it edited.
export const hasChangeWords = (
  { blocks, removed }: Change,
  diffWordsOf: ReadonlyMap<Element, ComparisonWords>,
) =>
  removed.length > 0 ||
  blocks.some((block) => {
    const words = blockWords(block, diffWordsOf);
    return words && words.was !== words.is;
  });

// A block's kind on the card, which keeps a heading and code recognisable.
const kindOf = (tag: string) =>
  /^h[1-6]$/.test(tag) ? "heading" : tag === "pre" ? "code" : "text";

/** What a block of a change reads on its card: the word diff of its two versions where it
 * kept its id and changed its words; inserted where the base had no element of its id;
 * and otherwise as the page shows it. */
function redlineOf(
  block: Element,
  diffPaired: ReadonlyMap<Element, number | null>,
  diffWordsOf: ReadonlyMap<Element, ComparisonWords>,
): RedlineBlock {
  const kind = kindOf(block.localName);
  const words = blockWords(block, diffWordsOf);
  if (words?.was != null && words.is != null && words.was !== words.is)
    return { kind, runs: alignInlineText(words.was, words.is) };
  const paired = diffPaired.has(block);
  // A drawing holds no words to show, so the card says what became of it.
  const text = block.matches(diffOpaqueSel())
    ? `${kindWord(block)}${paired ? " changed" : ""}`
    : ownWords(block) || comparisonWords(block) || kindWord(block);
  return { kind, runs: [{ kind: paired ? "same" : "insert", text }] };
}

/** What a change's card reads: each of its blocks as `redlineOf` reads it, and each base
 * block it took out, struck, after the last of its blocks whose base version stood
 * before it, so the card reads in the base's order where the two revisions share it.
 * Null where it has nothing to show, as for a pure state change, a card moved or an
 * option picked, which reads on the page itself. */
export function buildChangeRedline(
  change: Change,
  base: ComparisonBase,
  currentToken: string,
  diffPaired: ReadonlyMap<Element, number | null>,
  diffWordsOf: ReadonlyMap<Element, ComparisonWords>,
): { account: string; versions: string; blocks: RedlineBlock[] } | null {
  if (!hasChangeWords(change, diffWordsOf)) return null;
  const placeOf = (record: Removed) =>
    change.blocks.findLastIndex(
      (block) => (diffPaired.get(block) ?? Infinity) < record.stood,
    ) + 1;
  const struck = (place: number): RedlineBlock[] =>
    change.removed
      .filter((record) => placeOf(record) === place)
      .map(({ tag, word, words }) => ({
        kind: kindOf(tag),
        runs: [{ kind: "delete", text: words || word }],
      }));
  const blocks = [
    ...change.blocks.flatMap((block, place) => [
      ...struck(place),
      redlineOf(block, diffPaired, diffWordsOf),
    ]),
    ...struck(change.blocks.length),
  ];
  return {
    account: formatChangeAccount(change, diffPaired, diffWordsOf),
    versions: `${base.name} → ${currentToken}`,
    blocks,
  };
}
