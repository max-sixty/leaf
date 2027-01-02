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
 * words itself, whatever its tag (`blockOf`), or that the page draws from its source,
 * which answers for that source (`diffOpaqueSel`). The base is any version older than
 * the one being read, offered by its own row in the picker's menu, where the note saying
 * what changed in words sits beside the press that marks it on the page.
 *
 * Both sides are sources: the base version's and this revision's, each painted with
 * the widget state it shows (`paintedSource`). What a module wrote into the page is in
 * neither, so it can't read as a change, marked or not. A changed block then marks the
 * live node its source node stands for (`standingFor`). What a widget draws from a data
 * source is in neither source too, and compares by the value it reads there instead: the
 * place its input selects, then and now (`changedValues`).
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
import { Atom, Effect, HttpClientResponse, Schema } from "/vendor/effect-ui.js";
import { diffArrays } from "/vendor/jsdiff.esm.js";
import { drawnFrom, inChrome } from "../base/ui-marks.js";
import { queryAllUnder } from "../dom/shadow.js";
import {
  sourceElements,
  type SourceElement,
  type SourceNode,
} from "../state/page-source.js";
import { renderMarkdown } from "../lib/markdown.js";
import { builtIn, byRenderedOrder } from "../shared/shadow-tree.js";
import { alignInlineText, mostKept } from "../shared/text-alignment.js";
import type { TextRun } from "../shared/text-alignment.js";
import { bodyIsData } from "../shared/declared-fact.js";
import { DRAWING } from "../shared/shown-box.js";
import { counted } from "../lib/text-format.js";
import { ADDRESSABLE, resolveAnchor } from "../readings/anchor-resolution.js";
import {
  elementById,
  pageDocument,
  phrasing,
  quoteFrom,
  textNodesUnder,
} from "../readings/passages.js";
import type { Segment } from "../readings/passages.js";
import { buildPageSource } from "../records/leaf-root.js";
import { pageLinks } from "../records/page-markdown.js";
import { stageAuthoredStates } from "../records/projection/authored.js";
import { quoted } from "../records/widget-descriptors.js";
import { pageUrl, runtimeAtoms } from "../state/context.js";
import { widgetMetaAtom } from "../state/widget-output.js";
import { foldWidgetStates } from "../state/projection/model.js";
import {
  elementDeclarations,
  inputBinding,
  registry,
  sameRecord,
  tagsDeclaring,
  upgrades,
  valueAt,
  type InputDeclaration,
} from "../state/registry.js";
import { SUGGESTION } from "../shared/suggestion.js";
import { projectDocument, readApplication } from "../state/semantic-state.js";
import { ServerClient, LayerRefused } from "../transport/server-client.js";
import type { ServedRevision, ServedViewResponse } from "../../types/contract.js";
import type { Anchor, ProjectionEntry } from "../../types/domain.js";

/** A revision a comparison can start from: a stamped version, or a draft the user saw,
 *  which `visit` names by when. */
export type BaseRevision = Pick<ServedRevision, "revision" | "version" | "url"> & {
  visit?: "your last visit" | "an earlier visit";
  /** On the one the user last saw, the log's sequence as they came back to the page. */
  through?: number | null;
  /** On the revision being read, as the user last saw it, where a data source has been
   *  set since: only its values can differ. */
  moved?: boolean;
  /** On the version the user last saw, what they had on screen after it, published or
   *  not: what changed since that is new to them (`diffSince`). */
  lastVisit?: ComparisonBase;
};

/** A comparison's base: the revision the page is compared with, its document's address,
 *  and its name in what the comparison says. */
export const revisionBase = ({ version, ...base }: BaseRevision): ComparisonBase =>
  Object.freeze({ ...base, name: base.visit ?? `v${version}` });

export type ComparisonBase = Readonly<Omit<BaseRevision, "version"> & { name: string }>;

/** A block a hunk took out of the base: the words it said, its element's name and its
 * word for the reader (lib/element-label.js), the id it had, and the nearest id it stood
 * at or in (`within`), which a comment on it names (`removedAnchor`). */
// A block a change took out, with where it stood among the base version's blocks
// (`stood`), so its card reads it in its place (`buildChangeRedline`).
type Removed = Readonly<{
  id: string;
  within: string | null;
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
  /** The visit it changed since, where the comparison's base is older (`diffSince`). */
  since?: ComparisonBase;
}>;

/** What the comparison holds of a marked block: what it said at the base and says now, or
 * for one the page draws from its source, how that source differs (`sourceEdit`). */
export type ComparisonWords =
  { was: string | null; is: string | null } | { source: TextRun[] };
export type VersionSource = readonly SourceNode[];
type RedlineBlock = { kind: "heading" | "code" | "text"; runs: TextRun[] };

// Opaque: what the page draws from its source rather than from words in it. A drawing, a
// control or measure, a widget that holds nothing, and one whose upgrade renders its data
// body or its bound data, so the text on screen is the module's and can't compare. Its
// authored markup compares instead (`sourceKey`). A widget that keeps its authored words
// (`verbatim`) compares them, whatever data it takes in besides.
const diffOpaqueSel = () =>
  [
    ...tagsDeclaring(
      (e, tag) => upgrades(tag) && !e.verbatim && (bodyIsData(e) || e.inputs),
    ),
    // A widget that holds nothing, or the one that draws it.
    ...elementDeclarations()
      .filter(([, { content }]) => content === "empty")
      .map(([tag, { owners }]) =>
        owners && !upgrades(tag) ? `:is(${owners}):has(> ${tag})` : tag,
      ),
    // It holds two versions of one passage and is already its own mark, so it compares by
    // its name alone.
    SUGGESTION,
    "input:not([type=hidden]), meter, progress, picture",
    // A drawing that holds only definitions, as a sprite of icons does, draws nothing.
    `:is(${DRAWING}):not(svg:not(:has(> :not(defs, symbol, style))))`,
  ].join(",");

// A recorded value as one string, in no order where it lists what the user picked.
const setOf = (value: unknown) =>
  JSON.stringify(Array.isArray(value) ? value.toSorted() : value);

const REVISION_ADDRESS = /\/revisions\/\w+(?=\/)/g;

// What the author wrote for an opaque element, however it is spaced, since a formatter
// respaces a chart's code or a drawing's markup more often than a space alone changes what
// a reader sees, and whichever revision's address its files are served at.
const sourceKey = (element: Element) =>
  element.outerHTML.replace(/\s+/g, "").replace(REVISION_ADDRESS, "");

// How two sources of an opaque element differ, as its change's card reads it: a line for
// each attribute that differs, and each line of its contents that does. The card can't
// draw how the element looked, so it says what the author changed.
function sourceEdit(was: Element, is: Element): TextRun[] {
  const lines: TextRun[][] = [];
  for (const name of new Set([...is.getAttributeNames(), ...was.getAttributeNames()])) {
    const [before, after] = [was, is].map((element) =>
      element.getAttribute(name)?.replace(REVISION_ADDRESS, ""),
    );
    if (before === after) continue;
    const line: TextRun[] = [
      { kind: "same", text: `${name}: ` },
      { kind: "delete", text: before ?? "" },
      { kind: "insert", text: after ?? "" },
    ];
    // An attribute written without a value, as `open` is, reads as its name alone.
    lines.push(
      before || after
        ? line.filter(({ text }) => text)
        : [{ kind: after === undefined ? "delete" : "insert", text: name }],
    );
  }
  if (sourceKey(was) !== sourceKey(is)) {
    const read = was.textContent === is.textContent ? "innerHTML" : "textContent";
    const [before, after] = [was, is].map((element) =>
      element[read]
        .replace(REVISION_ADDRESS, "")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    ) as [string[], string[]];
    lines.push(...lineEdits(before, after));
  }
  return onLines(lines);
}

const onLines = (lines: readonly TextRun[][]): TextRun[] =>
  lines.flatMap((line, i) =>
    i ? [{ kind: "same", text: "\n" } as const, ...line] : line,
  );

// Each run of lines that differs, as the words it lost and gained.
function lineEdits(before: string[], after: string[]) {
  const lines: TextRun[][] = [];
  let gone = "";
  for (const part of diffArrays(before, after, {
    maxEditLength: MAX_BLOCK_EDITS,
  }) ?? [
    { value: before, removed: true, added: false },
    { value: after, removed: false, added: true },
  ]) {
    const text = part.value.join("\n");
    if (part.removed) {
      gone = text;
      continue;
    }
    if (part.added) lines.push(alignInlineText(gone, text));
    else if (gone) lines.push([{ kind: "delete", text: gone }]);
    gone = "";
  }
  if (gone) lines.push([{ kind: "delete", text: gone }]);
  return lines;
}

// A value as the lines a card compares: a field to a line, without JSON's punctuation.
const valueLines = (value: unknown) =>
  value === null || value === undefined
    ? []
    : JSON.stringify(value, null, 1)
        .split("\n")
        .map((line) => line.trim().replace(/^"([^"]*)": /, "$1: "))
        .map((line) => line.replace(/,$/, "").replace(/(^|: )"(.*)"$/, "$1$2"))
        .filter((line) => /[^[\]{}]/.test(line));

/** What a comparison reads the page's data sources by: their values now, without the
 *  bound files, whose earlier words Leaf doesn't hold to compare with, and how each
 *  widget that reads one selects its place there. */
export const sourceValuesAtom = Atom.make((get) => {
  const files = get(runtimeAtoms.state)?.files ?? {};
  const tags = tagsDeclaring(({ inputs }) =>
    Object.values(inputs ?? {}).some(({ source }) => source),
  );
  return {
    isFile: (source: string) => Object.hasOwn(files, source),
    sources: get(runtimeAtoms.data).sources,
    metas: new Map(tags.map((tag) => [tag, get(widgetMetaAtom(tag))])),
  };
});
type SourceValues = Atom.Type<typeof sourceValuesAtom>;

/** Each widget whose inputs read another value from the page's data sources than they
 *  did in `values`, with how the value differs as its change's card reads it. A widget
 *  in `changed` reads from where its author now points it, which its own mark says. */
function changedValues(
  values: Readonly<Record<string, unknown>>,
  { isFile, sources, metas }: SourceValues,
  changed: ReadonlySet<Element>,
) {
  const edits = new Map<Element, TextRun[]>();
  if (!metas.size) return edits;
  for (const widget of pageDocument().querySelectorAll([...metas.keys()].join(","))) {
    const node = drawnFrom(widget);
    if (!node || changed.has(widget) || inChrome(widget) || quoted(widget)) continue;
    const meta = metas.get(node.tag);
    const lines = Object.entries<InputDeclaration>(
      registry[node.tag]?.inputs ?? {},
    ).flatMap(([input, declaration]) => {
      const binding = inputBinding(declaration, input, node.attrs, meta);
      const source = binding?.source;
      if (!source || isFile(source)) return [];
      const reading = sources[source];
      const now = reading && "value" in reading ? reading.value : null;
      const [was, is] = [values[source], now].map((value) =>
        valueLines(valueAt(value, binding.path)),
      ) as [string[], string[]];
      return lineEdits(was, is);
    });
    if (lines.length) edits.set(widget, onLines(lines));
  }
  return edits;
}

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
export function diffBlocks(root: Element): [Element, string][] {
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
  const own = [SUGGESTION];
  for (const el of root.querySelectorAll(opaque)) {
    // An svg inside a widget is its widget's, and an image in Markdown its body's.
    if (el.parentElement?.closest(`${opaque}, .lf-markdown-body`)) continue;
    const tag = el.localName;
    keys.set(el, ` ${own.includes(tag) ? `${tag}#${el.id}` : sourceKey(el)}`);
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

/** What a comparison folds of one revision, as `/api/view` answers it: its document
 * projection. */
function baseReading(
  base: ComparisonBase,
): Effect.Effect<ServedViewResponse, VersionLoadError | LayerRefused, ServerClient> {
  const { revision, through } = base;
  const failed = (cause?: unknown) =>
    new VersionLoadError({
      message: `revision r${revision} not projected`,
      cause,
    });
  const at = through == null ? "" : `&through_seq=${through}`;
  return Effect.flatMap(ServerClient, (client) =>
    Effect.scoped(
      client.pageHttp.get(pageUrl(`api/view?revision=${revision}${at}`)).pipe(
        Effect.flatMap((res) =>
          Effect.gen(function* () {
            // The reading is another revision's, so only its server is held to this document's.
            if (!client.admitReading(res))
              return yield* new LayerRefused({
                message: "Leaf changed while comparing",
              });
            yield* HttpClientResponse.filterStatusOk(res);
            return (yield* res.json) as ServedViewResponse;
          }),
        ),
      ),
    ).pipe(Effect.catchTag("HttpClientError", (err) => Effect.fail(failed(err)))),
  );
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
  tree: DocumentFragment,
  widgets: ReturnType<typeof readApplication>["effective"]["widgets"],
) {
  for (const [id, { state, specs }] of widgets)
    for (const [verb, value] of Object.entries(state)) {
      const spec = specs.get(verb);
      if (spec?.record?.kind !== "body" || !("action" in value) || !value.action)
        continue;
      const body: HTMLElement | null | undefined = tree
        .getElementById(id)
        ?.querySelector(":scope > .lf-markdown-body");
      if (body) {
        if (typeof value.value !== "string")
          throw new Error("A body record requires Markdown text");
        paintBody(body, value.value);
      }
    }
}

/** Build an on-demand map from `SourceElement` to live DOM `Element` (`drawnFrom`). */
export function liveElementsBySource(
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
  body.innerHTML = renderMarkdown(words, pageLinks);
}

// WebKit empties a document that script holds only through nodes outside its tree, so a
// body taken out holds its own document (browser/browser-support.md, "A document held
// only by a node outside its tree in WebKit").
const documentOf = new WeakMap<HTMLElement, Document>();

/** `doc`'s body, taken out of `doc`'s tree into a fragment, which finds its ids. Every
 *  copy of a page is read as one: Chromium never collects an `<audio>` or `<video>` that
 *  stands in the tree of a document with no window, nor then that document. The body's
 *  `ownerDocument` keeps its `<html>` and head while the body is held. */
export function bodyApart(doc: Document) {
  const tree = doc.createDocumentFragment();
  const { body } = doc;
  tree.append(body);
  documentOf.set(body, doc);
  return { tree, body };
}

// A revision's source as that revision shows with `widgets`' state: a copy that belongs
// to a document of its own, its body records painted, in `tree`. `sourceOf` maps each
// copied element to the source element it copies; what the painting made has none.
export function paintedSource(
  source: readonly SourceNode[],
  widgets: ReturnType<typeof readApplication>["effective"]["widgets"],
) {
  const { tree, body: root } = bodyApart(
    document.implementation.createHTMLDocument(""),
  );
  const sourceOf = new WeakMap<Element, SourceElement>();
  sourceElements(source, root, { made: (el, node) => sourceOf.set(el, node) });
  paintBodies(tree, widgets);
  return { tree, root, sourceOf };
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
    const id = builtIn(at, "id");
    const named = id ? elementById(id, pageDocument()) : null;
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
// was not taken out. Nor was one whose id a block of `current` still has: it stands
// wherever that block does.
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
  const ids = new Set(after.map(([block]) => builtIn(block, "id")).filter(Boolean));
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
      const id = builtIn(at, "id");
      const same = id ? current.tree.getElementById(id) : null;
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
  let last: Placed | null = null;
  let next = 0;
  let gone = 0;
  for (const part of parts) {
    if (part.removed) {
      pending.push(
        ...baseBlocks
          .slice(gone, (gone += part.value.length))
          .filter(([block]) => !ids.has(builtIn(block, "id"))),
      );
      continue;
    }
    const from = gone;
    if (!part.added) gone += part.value.length;
    const sources = after.slice(next, (next += part.value.length));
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
      } else changed.add(block);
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
export const elementKey = (element: Element) => {
  const id = builtIn(element, "id");
  return id ? `#${id}` : `@${elementIds(element)}`;
};
/** A change's key: where it stands, and for a gap which side of that element, or in it.
 *  The comparison read again for a revision finds the same change by it. */
export const changeKey = ({ at, gap }: Pick<Change, "at" | "gap">) =>
  `${elementKey(at)} ${gap ?? "blocks"}`;

/** What a comment on the blocks a change took out is about, in the words its card strikes
 *  and as the base version holds them. Words the page still shows somewhere else claim no
 *  place there (`detached`). */
export function removedAnchor({ removed }: Pick<Change, "removed">): Anchor {
  const [within, ...others] = new Set(removed.map((record) => record.within));
  const quote = removed.map(({ words, word }) => words || word).join(" ");
  const anchor = { element: others.length ? null : (within ?? null), quote };
  const shown = resolveAnchor(anchor)?.kind === "passage";
  return shown ? { ...anchor, detached: true } : anchor;
}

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
// margin entry of one the reader can see.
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
  return runs.map((each) =>
    Object.freeze({
      ...each,
      blocks: Object.freeze(each.blocks),
      removed: Object.freeze(each.removed),
    }),
  );
}

// A change whose blocks have each taken the base block they edit, where no id says which
// that is: a block of the same tag that keeps most of its words, so a paragraph the author
// gave no id reads as edited rather than as struck whole and written again. Blocks pair in
// order from the change's start until one doesn't, then from its end, so what a revision
// put in or took out between two edited blocks stands apart. A pair goes into `paired` and
// `words`, for this comparison's reading alone: a block's identity is still its id.
function pairByWords(
  change: Change,
  paired: Map<Element, number | null>,
  words: Map<Element, ComparisonWords>,
): Change {
  const blocks = change.blocks.filter((block) => !paired.has(block));
  const removed = [...change.removed];
  const pair = (block: Element | undefined, record: Removed | undefined) => {
    if (!block || !record || block.localName !== record.tag) return false;
    if (record.id && builtIn(block, "id")) return false;
    const [was, is] = [record.words, ownWords(block)];
    if (!was || !is || !mostKept(alignInlineText(was, is), was, is)) return false;
    paired.set(block, record.stood);
    words.set(block, { was, is });
    return true;
  };
  while (pair(blocks[0], removed[0])) (blocks.shift(), removed.shift());
  while (pair(blocks.at(-1), removed.at(-1))) (blocks.pop(), removed.pop());
  return Object.freeze({ ...change, removed: Object.freeze(removed) });
}

// What changed since a base, read from its document and the server's reading of it
// (`loadBase`) without touching the page: the blocks a comparison marks, the earlier
// readings its cards show, and its changes. A count of the changes reads the same
// answer and marks nothing (`changesSince`).
export function diffWith(
  source: HTMLElement,
  baseAuthored: Parameters<typeof foldWidgetStates>[0],
  baseDocument: ServedViewResponse["document"],
  currentVersion: VersionSource,
  widgets: ReturnType<typeof readApplication>["effective"]["widgets"],
  values: Readonly<Record<string, unknown>> | undefined,
  sourceValues: SourceValues,
) {
  // The base version's widget state, folded as the publisher folds the current one:
  // its authored values under the projection the server read for it. A report in force
  // at the base painted there just as an action did, so what the user saw includes it.
  // The server reads each event under the declaration it was admitted with, and the
  // base's authored values are decoded under this document's; an entry whose verb was
  // declared otherwise then has no value here to compare, so the fold leaves it out.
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
  const base = paintedSource(buildPageSource(source), baseWidgets);
  const current = paintedSource(currentVersion, widgets);
  const { changed, kept, gapBefore, gapAfter, gapIn, order } = changedSince(
    base,
    current,
  );
  for (const block of changed) mark(block);
  // The state half: block keys catch words, and a pure state change — a card
  // in a different column, a pick on a different option — has no text of its
  // own. Compare declared state instead: the base fold above against the
  // publisher's current one. Body records are words and the block keys above own
  // them.
  for (const [id, now] of widgets) {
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
      const value = now.state[verb]?.value;
      if (setOf(value) === setOf(before.state[verb]?.value)) continue;
      // The option now picked is where a pick reads; anything else reads on its
      // widget.
      // An attribute record's value is the ids it picks.
      const picked =
        spec.record.kind === "attribute" && Array.isArray(value) && value.length === 1
          ? elementById(value[0])
          : null;
      mark(picked ?? widget);
    }
  }
  const valueEdits = values
    ? changedValues(values, sourceValues, marked)
    : new Map<never, never>();
  for (const widget of valueEdits.keys()) mark(widget);
  // One pass over everything marked, after both halves, because the two halves mark
  // for different reasons and a block reached by either is a block a user can ask
  // about. The words are taken here rather than at the press: this is the one moment
  // the two sources are in hand, and holding them open for a press that may never come
  // would keep two more documents alive for the life of the comparison.
  const opaque = diffOpaqueSel();
  const own = SUGGESTION;
  const paired = new Map<Element, number | null>();
  const words: Map<Element, ComparisonWords> = new Map();
  for (const block of marked) {
    const id = builtIn(block, "id");
    const pair = id ? base.tree.getElementById(id) : null;
    if (pair) paired.set(block, order.get(pair) ?? null);
    if (!block.matches(ADDRESSABLE)) continue;
    const [was, is] = [base, current].map(({ tree }) => tree.getElementById(id));
    if (block.closest(opaque)) {
      const source = was && is && !block.matches(own) ? sourceEdit(was, is) : [];
      if (source.length) words.set(block, { source });
      continue;
    }
    words.set(block, {
      was: was ? ownWords(was, opaque) : null,
      is: is ? ownWords(is, opaque) : null,
    });
  }
  for (const [widget, source] of valueEdits) {
    paired.set(widget, paired.get(widget) ?? null);
    words.set(widget, { source });
  }
  // What each base block a hunk took out said, read while its source is in hand.
  const takenOut = (blocks: Element[]) =>
    blocks.map((block) =>
      Object.freeze({
        id: builtIn(block, "id"),
        within: block.closest("[id]")?.getAttribute("id") ?? null,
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
  }).map((change) => pairByWords(change, paired, words));
  return { paired, words, changes };
}

type LoadedRevision = Readonly<{
  source: HTMLElement;
  baseDocument: ServedViewResponse["document"];
  baseAuthored: Parameters<typeof foldWidgetStates>[0];
  values: ServedViewResponse["values"];
}>;
export type LoadedBase = LoadedRevision & Readonly<{ visited: LoadedRevision | null }>;

/** What changed since `base`, and apart from it since the user's last visit
 *  (`lastVisit`): each change since the visit as that comparison reads it, with what the
 *  user had on screen as its earlier words, then what the base's own comparison marks
 *  beside those. */
export function diffSince(
  base: ComparisonBase,
  { visited, ...loaded }: LoadedBase,
  currentVersion: VersionSource,
  widgets: ReturnType<typeof readApplication>["effective"]["widgets"],
  sourceValues: SourceValues,
) {
  const diffOf = ({ source, baseAuthored, baseDocument, values }: LoadedRevision) =>
    diffWith(
      source,
      baseAuthored,
      baseDocument,
      currentVersion,
      widgets,
      values,
      sourceValues,
    );
  const diff = diffOf(loaded);
  const since = base.lastVisit;
  if (!visited || !since) return diff;
  const news = diffOf(visited);
  const fresh = new Set(news.changes.flatMap(({ blocks }) => blocks));
  const gaps = new Set(news.changes.map(changeKey));
  const known = diff.changes.flatMap((change) => {
    const blocks = change.blocks.filter((block) => !fresh.has(block));
    const [at] = blocks;
    if (at) return [Object.freeze({ ...change, blocks: Object.freeze(blocks), at })];
    return change.blocks.length || gaps.has(changeKey(change)) ? [] : [change];
  });
  return {
    paired: new Map([...diff.paired, ...news.paired]),
    words: new Map([...diff.words, ...news.words]),
    changes: byRenderedOrder(
      [...known, ...news.changes.map((change) => Object.freeze({ ...change, since }))],
      ({ at }) => at,
    ),
  };
}

// A base's document and the server's projection of it, which `diffWith` reads: the one the
// user last saw as they left it (`through`), so what they did there is no change since it,
// and any other as it stood when it was stamped. Interrupting the fiber aborts any
// in-flight fetches.
export function loadBase(
  base: ComparisonBase,
  fetchDocument: (
    url: string,
  ) => Effect.Effect<HTMLElement, VersionLoadError, ServerClient>,
): Effect.Effect<LoadedBase, VersionLoadError | LayerRefused, ServerClient> {
  return Effect.gen(function* () {
    const visited = base.lastVisit
      ? yield* loadBase(base.lastVisit, fetchDocument)
      : null;
    const [source, { document, values }] = yield* Effect.all(
      [fetchDocument(base.url), baseReading(base)],
      { concurrency: 2 },
    );
    return {
      source,
      baseDocument: document,
      values,
      baseAuthored: stageAuthoredStates(source),
      visited,
    };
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
  return words && "is" in words && words.is === ownWords(target) ? words : null;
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

// Whether a change has words to show: a block it took out, or one whose words or source it
// edited.
export const hasChangeWords = (
  { blocks, removed }: Change,
  diffWordsOf: ReadonlyMap<Element, ComparisonWords>,
) =>
  removed.length > 0 ||
  blocks.some((block) => {
    if ("source" in (diffWordsOf.get(block) ?? {})) return true;
    const words = blockWords(block, diffWordsOf);
    return words && words.was !== words.is;
  });

// A block's kind on the card, which keeps a heading and code recognizable.
const kindOf = (tag: string) =>
  /^h[1-6]$/.test(tag) ? "heading" : tag === "pre" ? "code" : "text";

/** What a block of a change reads on its card: the word diff of its two versions where it
 * is an edit of one and changed its words; how its source differs where the page draws it
 * from that; inserted where the base had no element of its id;
 * and otherwise as the page shows it. */
function redlineOf(
  block: Element,
  diffPaired: ReadonlyMap<Element, number | null>,
  diffWordsOf: ReadonlyMap<Element, ComparisonWords>,
): RedlineBlock {
  const held = diffWordsOf.get(block);
  if (held && "source" in held) return { kind: "code", runs: held.source };
  const kind = kindOf(block.localName);
  const words = blockWords(block, diffWordsOf);
  if (words?.was != null && words.is != null && words.was !== words.is)
    return { kind, runs: alignInlineText(words.was, words.is) };
  const text = ownWords(block) || comparisonWords(block) || kindWord(block);
  return {
    kind,
    runs: [{ kind: diffPaired.has(block) ? "same" : "insert", text }],
  };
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
    versions: `${(change.since ?? base).name} → ${currentToken}`,
    blocks,
  };
}
