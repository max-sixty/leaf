/* Structured rendered-Markdown diffing over Source: two texts' readings
 * (`markdownSource`) go in, and the Source the widget draws (`drawSource`) comes out.
 * Blocks and table rows and cells align with Leaf's vendored jsdiff (`diffArrays`), and
 * matched text diffs with Leaf's word-tokenized `alignText` / sentence-first
 * `alignInlineText`.
 *
 * Inline formatting stacks are rebuilt inside each `same`, `delete`, and `insert` run,
 * so overlapping tags such as `<em><strong>...</em></strong>` cannot be emitted.
 * Whitespace in prose text reads as one space, so hard-wrapped Markdown reflows produce
 * no diff noise, while a code block's whitespace is compared as written. Equal words
 * whose inline tags or link targets changed are marked with `.lf-prose-diff-attr`.
 * Inline and display math (`<code class="language-math">` and a `<pre>` holding one)
 * and inline images diff atomically so formulas stay whole for Temml and replaced
 * images show both old and new versions. A block the diff keeps is the text's own
 * Source, without ids, which would repeat across the two sides and the page's own. A
 * block it rebuilds keeps the attributes of its later version, and the key of the
 * version it stands for, and an element it rebuilds inside a block the key of the
 * element it stands for, so an element a change leaves keeps its node, and its focus,
 * wherever the change falls. The keys are the readings' (`markdownSource`): a first
 * reading keys each element by its place after its side's key, and a later one gives
 * each element the key of the one it stands for in the reading it replaces, matched by
 * identity (`reviseSource` with `guess` false). */

import { diffArrays } from "/vendor/jsdiff.esm.js";
import {
  sourceText,
  type SourceElement,
  type SourceNode,
} from "/runtime/effect-widget.js";
import {
  MAX_EDIT_LENGTH,
  alignInlineText,
  alignText,
} from "/runtime/lib/text-alignment.js";

export type ProseDiffBlock = {
  readonly changed: boolean;
  readonly node: SourceElement;
  /** A changed list's items, each with its own `changed`, for the fold. */
  readonly items?: readonly ProseDiffBlock[];
};

export type ProseDiffResult = {
  readonly blocks: readonly ProseDiffBlock[];
  readonly changedBlocks: number;
};

/** A run of unchanged blocks folded away, named by `fold` across redraws. */
export type ProseFold = {
  readonly fold: string;
  readonly count: number;
  readonly nodes: readonly SourceElement[];
};

type Attrs = Readonly<Record<string, string>>;

/** An inline element words stand in: its tag, the attributes a rebuilt copy keeps, and
 * its key. */
type InlineFrame = {
  readonly tag: string;
  readonly attrs: Attrs;
  readonly key: string;
};

type InlineAtom = {
  readonly text: string;
  readonly node?: SourceElement;
  readonly sentinelKey?: string;
  readonly stack: readonly InlineFrame[];
  readonly key: string;
};

const BLOCK_CONTAINERS = new Set([
  "ul",
  "ol",
  "blockquote",
  "details",
  "div",
  "section",
  "dl",
]);

const INLINE_LEAF_BLOCKS = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "summary",
  "th",
  "td",
  "figcaption",
  "dt",
  "dd",
]);

const PROSE_SENTENCE_BLOCKS = new Set(["p", "li", "dd", "figcaption"]);

const PRESERVED_INLINE_ATTRS = [
  "href",
  "title",
  "target",
  "rel",
  "src",
  "alt",
  "class",
  "type",
  "checked",
  "disabled",
] as const;

const MEANINGFUL_INLINE_ATTRS = ["href", "title", "src", "alt", "checked"] as const;

const CELL_ATTRS = ["align", "style", "colspan", "rowspan"] as const;

const OBJECT_REPLACEMENT = "\uFFFC";
const SENTINEL_BASE = 0xe000;
const SENTINEL_END = 0xf8ff;

const isElement = (node: SourceNode): node is SourceElement => typeof node !== "string";

const elementsOf = (node: SourceElement) => node.children.filter(isElement);

const element = (
  tag: string,
  key: string,
  attrs: Attrs,
  children: readonly SourceNode[],
): SourceElement => ({ tag, key, attrs, children });

const hasClass = (node: SourceElement, name: string) =>
  (node.attrs.class ?? "").split(/\s+/).includes(name);

function normalizeSpaces(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function normText(node: SourceNode): string {
  return normalizeSpaces(sourceText(node));
}

function isMathCode(node: SourceElement): boolean {
  return node.tag === "code" && hasClass(node, "language-math");
}

function inlineImage(node: SourceElement): SourceElement | null {
  if (node.tag === "img") return node;
  const [only, ...rest] = elementsOf(node);
  if (node.tag === "button" && only?.tag === "img" && !rest.length && !normText(node))
    return only;
  return null;
}

/** Whether a code block is a display formula, its `<code>` one of `language-math`. A
 * code block's Source holds its markup whole, as the page draws code, so this reads the
 * text's markup, the diff's input. */
function isMathPre(pre: SourceElement): boolean {
  if (pre.markup === undefined) return elementsOf(pre).some(isMathCode);
  const parsed = document.createElement("template");
  parsed.innerHTML = pre.markup;
  return [...parsed.content.children].some(
    (code) => code.localName === "code" && code.classList.contains("language-math"),
  );
}

function sameMathSource(before: string, after: string): boolean {
  if (before === after) return true;
  if (/(?<!\\)(?:\\\\)*%/.test(before) || /(?<!\\)(?:\\\\)*%/.test(after)) {
    return false;
  }
  return normalizeSpaces(before) === normalizeSpaces(after);
}

/** The element without the ids a second copy of it would repeat, the page's own
 * among them, keeping every node that holds none. The diff compares the texts as they
 * stand and takes the ids out only of what it draws. */
function bare(node: SourceElement): SourceElement {
  const children = node.children.map((child) =>
    typeof child === "string" ? child : bare(child),
  );
  const markup = node.markup === undefined ? undefined : bareMarkup(node.markup);
  const named =
    Object.hasOwn(node.attrs, "id") ||
    (node.tag === "a" && Object.hasOwn(node.attrs, "name"));
  if (
    !named &&
    markup === node.markup &&
    children.every((child, at) => child === node.children[at])
  )
    return node;
  return {
    ...node,
    attrs: bareAttrs(node),
    children,
    ...(markup !== undefined && { markup }),
  };
}

/** Markup an element holds whole, such as a code block's or a formula's, without its
 * ids and anchor names: the same markup where it holds none. */
function bareMarkup(markup: string): string {
  const parsed = document.createElement("template");
  parsed.innerHTML = markup;
  const named = parsed.content.querySelectorAll("[id], a[name]");
  if (!named.length) return markup;
  for (const element of named) {
    element.removeAttribute("id");
    if (element.localName === "a") element.removeAttribute("name");
  }
  return parsed.innerHTML;
}

function bareAttrs(node: SourceElement): Attrs {
  const attrs: Record<string, string> = { ...node.attrs };
  delete attrs.id;
  if (node.tag === "a") delete attrs.name;
  return attrs;
}

const bareChildren = (node: SourceElement) =>
  node.children.map((child) => (typeof child === "string" ? child : bare(child)));

const rebuilt = (from: SourceElement, children: readonly SourceNode[]) => ({
  ...from,
  attrs: bareAttrs(from),
  children,
});

/** Whether two nodes draw the same: runs of whitespace in prose read as one space, as
 * HTML lays them out, and a code block's markup as written. */
function sameNode(before: SourceNode, after: SourceNode): boolean {
  if (typeof before === "string" || typeof after === "string")
    return (
      typeof before === "string" &&
      typeof after === "string" &&
      before.replace(/\s+/g, " ") === after.replace(/\s+/g, " ")
    );
  if (before.tag !== after.tag) return false;
  if (before.markup !== undefined || after.markup !== undefined) {
    if (before.markup === undefined || after.markup === undefined) return false;
    if (
      before.tag === "pre"
        ? before.markup !== after.markup
        : before.markup.replace(/\s+/g, " ") !== after.markup.replace(/\s+/g, " ")
    )
      return false;
  }
  const names = Object.keys(before.attrs);
  return (
    names.length === Object.keys(after.attrs).length &&
    names.every((name) => before.attrs[name] === after.attrs[name]) &&
    before.children.length === after.children.length &&
    before.children.every((child, at) => sameNode(child, after.children[at]!))
  );
}

function sameBlock(before: SourceElement, after: SourceElement): boolean {
  if (before.tag !== after.tag) return false;
  if (before.tag === "pre") {
    const beforeMath = isMathPre(before);
    if (beforeMath !== isMathPre(after)) return false;
    return beforeMath
      ? sameMathSource(sourceText(before), sourceText(after))
      : sourceText(before) === sourceText(after);
  }
  return sameNode(before, after);
}

function inlineStyleKey(stack: readonly InlineFrame[]): string {
  return stack
    .map((frame) => {
      const attrs = MEANINGFUL_INLINE_ATTRS.filter((name) =>
        Object.hasOwn(frame.attrs, name),
      )
        .map((name) => `${name}=${frame.attrs[name]}`)
        .join(" ");
      return attrs ? `${frame.tag}[${attrs}]` : frame.tag;
    })
    .join(">");
}

function atomicKey(node: SourceElement): string {
  if (node.tag === "input") {
    return `input[checked=${Object.hasOwn(node.attrs, "checked") ? "1" : "0"}]`;
  }
  const attrs = MEANINGFUL_INLINE_ATTRS.filter((name) =>
    Object.hasOwn(node.attrs, name),
  )
    .map((name) => `${name}=${node.attrs[name]}`)
    .join(" ");
  return attrs ? `${node.tag}[${attrs}]` : node.tag;
}

function flattenInlineNodes(nodes: readonly SourceNode[]): InlineAtom[] {
  const atoms: InlineAtom[] = [];
  const walk = (node: SourceNode, stack: readonly InlineFrame[]) => {
    if (typeof node === "string") {
      // Collapse Markdown soft line wraps and runs of spaces as HTML layout does.
      const text = node.replace(/\s+/g, " ");
      if (text) atoms.push({ text, stack, key: inlineStyleKey(stack) });
      return;
    }
    if (isMathCode(node)) {
      atoms.push({
        text: OBJECT_REPLACEMENT,
        node,
        sentinelKey: `math:${normText(node)}`,
        stack,
        key: inlineStyleKey(stack),
      });
      return;
    }
    const image = inlineImage(node);
    if (image || node.tag === "br" || node.tag === "input" || node.tag === "wbr") {
      const stackKey = inlineStyleKey(stack);
      const atomKey = atomicKey(image ?? node);
      atoms.push({
        text: node.tag === "br" ? "\n" : OBJECT_REPLACEMENT,
        node,
        ...(image ? { sentinelKey: `img:${image.attrs.src ?? ""}` } : {}),
        stack,
        key: stackKey ? `${stackKey}>${atomKey}` : atomKey,
      });
      return;
    }
    const attrs: Record<string, string> = {};
    for (const name of PRESERVED_INLINE_ATTRS)
      if (Object.hasOwn(node.attrs, name)) attrs[name] = node.attrs[name]!;
    const inner = [...stack, { tag: node.tag, attrs, key: node.key }];
    for (const child of node.children) walk(child, inner);
  };
  for (const node of nodes) walk(node, []);
  return atoms;
}

function sliceAtoms(
  atoms: readonly InlineAtom[],
  start: number,
  end: number,
): InlineAtom[] {
  const out: InlineAtom[] = [];
  let pos = 0;
  for (const atom of atoms) {
    const next = pos + atom.text.length;
    if (next > start && pos < end) {
      if (atom.node) {
        out.push(atom);
      } else {
        const s = Math.max(0, start - pos);
        const e = Math.min(atom.text.length, end - pos);
        out.push({
          text: atom.text.slice(s, e),
          stack: atom.stack,
          key: atom.key,
        });
      }
    }
    pos = next;
  }
  return out;
}

function isMediaOnly(pieces: readonly InlineAtom[]): boolean {
  return (
    pieces.length > 0 &&
    pieces.every((atom) => atom.node !== undefined && inlineImage(atom.node) !== null)
  );
}

/** The nodes for `pieces`, each run of one formatting stack inside that stack rebuilt,
 * keyed by `keyFor`. */
function styledAtoms(
  pieces: readonly InlineAtom[],
  keyFor: (of?: string) => string,
  attrChanged: boolean = false,
): SourceNode[] {
  const out: SourceNode[] = [];
  let index = 0;
  while (index < pieces.length) {
    const { stack, key } = pieces[index]!;
    const group: InlineAtom[] = [];
    while (index < pieces.length && pieces[index]!.key === key) {
      group.push(pieces[index]!);
      index++;
    }
    let inner: SourceNode[] = group.map((atom) =>
      atom.node ? bare(atom.node) : atom.text,
    );
    for (let s = stack.length - 1; s >= 0; s--) {
      const frame = stack[s]!;
      inner = [element(frame.tag, keyFor(frame.key), frame.attrs, inner)];
    }
    if (attrChanged) {
      const className = isMediaOnly(pieces)
        ? "lf-prose-diff-attr lf-prose-diff-media"
        : "lf-prose-diff-attr";
      out.push(element("span", keyFor(), { class: className }, inner));
    } else {
      out.push(...inner);
    }
  }
  return out;
}

/** Replace each keyed atomic node's placeholder with a unique PUA character shared by
 * equal units across both sides, skipping any PUA character already in the text. */
function assignAtomSentinels(bAtoms: InlineAtom[], aAtoms: InlineAtom[]): void {
  const used = new Set<number>();
  for (const list of [bAtoms, aAtoms]) {
    for (const atom of list) {
      if (atom.node) continue;
      for (let i = 0; i < atom.text.length; i++) {
        const code = atom.text.charCodeAt(i);
        if (code >= SENTINEL_BASE && code <= SENTINEL_END) used.add(code);
      }
    }
  }
  const sentinels = new Map<string, string>();
  let nextCode = SENTINEL_BASE;
  for (const list of [bAtoms, aAtoms]) {
    for (let i = 0; i < list.length; i++) {
      const atom = list[i]!;
      if (atom.sentinelKey === undefined) continue;
      let token = sentinels.get(atom.sentinelKey);
      if (token === undefined) {
        while (used.has(nextCode)) nextCode++;
        token = String.fromCharCode(nextCode++);
        sentinels.set(atom.sentinelKey, token);
      }
      list[i] = { ...atom, text: token };
    }
  }
}

function diffInlineNodes(
  beforeNodes: readonly SourceNode[],
  afterNodes: readonly SourceNode[],
  sentenceFirst: boolean,
): { children: SourceNode[]; changed: boolean } {
  const bAtoms = flattenInlineNodes(beforeNodes);
  const aAtoms = flattenInlineNodes(afterNodes);
  assignAtomSentinels(bAtoms, aAtoms);
  const bText = bAtoms.map((atom) => atom.text).join("");
  const aText = aAtoms.map((atom) => atom.text).join("");
  const runs = sentenceFirst ? alignInlineText(bText, aText) : alignText(bText, aText);

  // A rebuilt element takes the key of the element it stands for, counted, since a run
  // that splits its words makes more than one copy; a mark the diff adds takes its
  // order. So the elements of words a change leaves keep their keys wherever it falls.
  const made = new Map<string, number>();
  const keyFor = (of = "") => {
    const count = (made.get(of) ?? 0) + 1;
    made.set(of, count);
    return `${of}~${count}`;
  };
  const children: SourceNode[] = [];
  let bPos = 0;
  let aPos = 0;
  let changed = false;

  for (const run of runs) {
    const len = run.text.length;
    if (run.kind === "same") {
      const bSlice = sliceAtoms(bAtoms, bPos, bPos + len);
      const aSlice = sliceAtoms(aAtoms, aPos, aPos + len);
      let bi = 0;
      let ai = 0;
      let bOff = 0;
      let aOff = 0;
      while (bi < bSlice.length && ai < aSlice.length) {
        const bp = bSlice[bi]!;
        const ap = aSlice[ai]!;
        const bLen = bp.text.length - bOff;
        const aLen = ap.text.length - aOff;
        const take = Math.min(bLen, aLen);
        const piece: InlineAtom = ap.node
          ? ap
          : {
              text: ap.text.slice(aOff, aOff + take),
              stack: ap.stack,
              key: ap.key,
            };
        const styleDiffers =
          bp.key !== ap.key && (Boolean(piece.node) || piece.text.trim().length > 0);
        if (styleDiffers) changed = true;
        children.push(...styledAtoms([piece], keyFor, styleDiffers));
        bOff += take;
        aOff += take;
        if (bOff >= bp.text.length) {
          bi++;
          bOff = 0;
        }
        if (aOff >= ap.text.length) {
          ai++;
          aOff = 0;
        }
      }
      bPos += len;
      aPos += len;
    } else {
      changed = true;
      const removed = run.kind === "delete";
      const slice = removed
        ? sliceAtoms(bAtoms, bPos, bPos + len)
        : sliceAtoms(aAtoms, aPos, aPos + len);
      const kind = removed ? "del" : "ins";
      children.push(
        element(
          kind,
          keyFor(),
          isMediaOnly(slice) ? { class: "lf-prose-diff-media" } : {},
          styledAtoms(slice, keyFor),
        ),
      );
      if (removed) bPos += len;
      else aPos += len;
    }
  }
  return { children, changed };
}

function wordSimilarity(left: string, right: string): number {
  if (left === right) return 1;
  if (!left || !right) return 0;
  const leftWords = new Set(left.toLowerCase().split(/\W+/).filter(Boolean));
  const rightWords = new Set(right.toLowerCase().split(/\W+/).filter(Boolean));
  if (!leftWords.size || !rightWords.size) return 0;
  let shared = 0;
  for (const word of leftWords) if (rightWords.has(word)) shared++;
  return (2 * shared) / (leftWords.size + rightWords.size);
}

/** `text` as markup, as the platform writes a Text node. */
function markupOf(text: string): string {
  const holder = document.createElement("template");
  holder.content.append(text);
  return holder.innerHTML;
}

/** A code block that changed (`sameBlock` says which did): a formula on either side
 * whole, and code by line. Its Source holds its markup whole, as the page draws code,
 * so its lines are dressed as any code block's are. */
function diffPre(before: SourceElement, after: SourceElement): ProseDiffBlock {
  if (isMathPre(before) || isMathPre(after)) return replaceWholeBlock(before, after);
  const bText = sourceText(before);
  const aText = sourceText(after);
  const changes = diffArrays(bText.split(/(?<=\n)/), aText.split(/(?<=\n)/), {
    maxEditLength: MAX_EDIT_LENGTH,
  });
  const runs: (readonly [kind: "del" | "ins" | null, text: string])[] = changes
    ? changes.map((part) => [
        part.removed ? "del" : part.added ? "ins" : null,
        part.value.join(""),
      ])
    : [
        ["del", bText],
        ["ins", aText],
      ];
  const lines = runs
    .filter(([, text]) => text)
    .map(([kind, text]) =>
      kind ? `<${kind}>${markupOf(text)}</${kind}>` : markupOf(text),
    )
    .join("");
  return {
    changed: true,
    node: {
      ...element("pre", after.key, { class: "lf-prose-diff-pre" }, []),
      markup: `<code>${lines}</code>`,
    },
  };
}

const cellAttrs = (cell: SourceElement): Record<string, string> => {
  const attrs: Record<string, string> = {};
  for (const name of CELL_ATTRS)
    if (Object.hasOwn(cell.attrs, name)) attrs[name] = cell.attrs[name]!;
  return attrs;
};

/** A cell only one text holds, marked whole. */
const wholeCell = (cell: SourceElement, kind: "del" | "ins") =>
  element(
    cell.tag,
    cell.key,
    {
      ...cellAttrs(cell),
      class: kind === "del" ? "lf-prose-diff-cell-del" : "lf-prose-diff-cell-ins",
    },
    [element(kind, `${cell.key}/${kind}`, {}, bareChildren(cell))],
  );

/** A row only one text holds, each cell's words marked. */
function wrapTableRow(row: SourceElement, kind: "del" | "ins"): SourceElement {
  return element(
    "tr",
    row.key,
    { class: kind === "del" ? "lf-prose-diff-row-del" : "lf-prose-diff-row-ins" },
    elementsOf(row).map((cell) =>
      element(cell.tag, cell.key, cellAttrs(cell), [
        element(kind, `${cell.key}/${kind}`, {}, bareChildren(cell)),
      ]),
    ),
  );
}

function diffTable(before: SourceElement, after: SourceElement): ProseDiffBlock {
  let tableChanged = false;

  const sectionOf = (table: SourceElement, name: string) =>
    elementsOf(table).find((child) => child.tag === name);
  const rowsOf = (section: SourceElement | undefined) =>
    section ? elementsOf(section).filter((child) => child.tag === "tr") : [];

  const diffRowPair = (bTr: SourceElement, aTr: SourceElement): SourceElement => {
    const bCells = elementsOf(bTr);
    const aCells = elementsOf(aTr);
    if (bCells.length === aCells.length) {
      return rebuilt(
        aTr,
        aCells.map((aCell, i) => {
          const bCell = bCells[i]!;
          if (sameNode(bCell, aCell))
            return element(aCell.tag, aCell.key, cellAttrs(aCell), bareChildren(aCell));
          const { children, changed } = diffInlineNodes(
            bCell.children,
            aCell.children,
            false,
          );
          if (changed) tableChanged = true;
          return element(aCell.tag, aCell.key, cellAttrs(aCell), children);
        }),
      );
    }

    tableChanged = true;
    const changes = diffArrays(bCells.map(normText), aCells.map(normText), {
      maxEditLength: MAX_EDIT_LENGTH,
    });
    if (!changes) {
      return rebuilt(aTr, [
        ...bCells.map((cell) => wholeCell(cell, "del")),
        ...aCells.map((cell) => wholeCell(cell, "ins")),
      ]);
    }
    const cells: SourceElement[] = [];
    let bi = 0;
    let ai = 0;
    for (const change of changes) {
      for (let k = 0; k < change.value.length; k++) {
        if (change.removed) cells.push(wholeCell(bCells[bi++]!, "del"));
        else if (change.added) cells.push(wholeCell(aCells[ai++]!, "ins"));
        else {
          const bCell = bCells[bi++]!;
          const aCell = aCells[ai++]!;
          cells.push(
            element(
              aCell.tag,
              aCell.key,
              cellAttrs(aCell),
              diffInlineNodes(bCell.children, aCell.children, false).children,
            ),
          );
        }
      }
    }
    return rebuilt(aTr, cells);
  };

  const diffSection = (name: "thead" | "tbody"): SourceElement | null => {
    const bSection = sectionOf(before, name);
    const aSection = sectionOf(after, name);
    const bRows = rowsOf(bSection);
    const aRows = rowsOf(aSection);
    if (!bRows.length && !aRows.length) return null;
    const section = (rows: SourceElement[]) =>
      element(name, aSection?.key ?? bSection?.key ?? name, {}, rows);
    const rowKey = (row: SourceElement) => normText(elementsOf(row)[0] ?? row);
    const changes = diffArrays(bRows.map(rowKey), aRows.map(rowKey), {
      maxEditLength: MAX_EDIT_LENGTH,
    });
    if (!changes) {
      tableChanged = true;
      return section([
        ...bRows.map((row) => wrapTableRow(row, "del")),
        ...aRows.map((row) => wrapTableRow(row, "ins")),
      ]);
    }

    const rows: SourceElement[] = [];
    let bi = 0;
    let ai = 0;
    for (let c = 0; c < changes.length; c++) {
      const change = changes[c]!;
      const next = changes[c + 1];
      if (!change.added && !change.removed) {
        for (let k = 0; k < change.value.length; k++) {
          rows.push(diffRowPair(bRows[bi++]!, aRows[ai++]!));
        }
      } else if (change.removed && next?.added) {
        c++;
        const bSlice = bRows.slice(bi, bi + change.value.length);
        const aSlice = aRows.slice(ai, ai + next.value.length);
        bi += change.value.length;
        ai += next.value.length;
        const paired = Math.min(bSlice.length, aSlice.length);
        for (let k = 0; k < paired; k++) {
          rows.push(diffRowPair(bSlice[k]!, aSlice[k]!));
        }
        for (let k = paired; k < bSlice.length; k++) {
          tableChanged = true;
          rows.push(wrapTableRow(bSlice[k]!, "del"));
        }
        for (let k = paired; k < aSlice.length; k++) {
          tableChanged = true;
          rows.push(wrapTableRow(aSlice[k]!, "ins"));
        }
      } else {
        tableChanged = true;
        for (let k = 0; k < change.value.length; k++) {
          rows.push(
            change.removed
              ? wrapTableRow(bRows[bi++]!, "del")
              : wrapTableRow(aRows[ai++]!, "ins"),
          );
        }
      }
    }
    return section(rows);
  };

  const sections = [diffSection("thead"), diffSection("tbody")].filter(
    (section): section is SourceElement => section !== null,
  );
  return { changed: tableChanged, node: rebuilt(after, sections) };
}

const BLOCK_TAGS = new Set([
  ...BLOCK_CONTAINERS,
  ...INLINE_LEAF_BLOCKS,
  "table",
  "pre",
  "hr",
  "figure",
]);

function splitListItem(li: SourceElement): {
  inline: SourceNode[];
  blocks: SourceElement[];
} {
  const inline: SourceNode[] = [];
  const blocks: SourceElement[] = [];
  for (const child of li.children) {
    if (!blocks.length && (typeof child === "string" || !BLOCK_TAGS.has(child.tag))) {
      inline.push(child);
    } else if (isElement(child)) {
      blocks.push(child);
    }
  }
  return { inline, blocks };
}

function diffLi(before: SourceElement, after: SourceElement): ProseDiffBlock {
  const bParts = splitListItem(before);
  const aParts = splitListItem(after);
  const children: SourceNode[] = [];
  let changed = false;
  if (bParts.inline.length || aParts.inline.length) {
    const inline = diffInlineNodes(bParts.inline, aParts.inline, true);
    if (inline.changed) changed = true;
    children.push(...inline.children);
  }
  for (const block of diffBlockList(bParts.blocks, aParts.blocks)) {
    if (block.changed) changed = true;
    children.push(block.node);
  }
  return { changed, node: rebuilt(after, children) };
}

/** Mark a block only one text holds. The `del` or `ins` element is itself the block
 * box, as HTML allows around flow content: an inline one around a paragraph or table
 * would split into an empty marked line above it and another below. A list holds only
 * items, so a whole item keeps its `li` and the box goes inside it. */
function wrapWholeBlock(block: SourceElement, kind: "del" | "ins"): ProseDiffBlock {
  const node = bare(block);
  const box = (children: readonly SourceNode[]) =>
    element(
      kind,
      `${node.key}/${kind}`,
      { class: kind === "del" ? "lf-prose-diff-block-del" : "lf-prose-diff-block-ins" },
      children,
    );
  return {
    changed: true,
    node: node.tag === "li" ? { ...node, children: [box(node.children)] } : box([node]),
  };
}

function replaceWholeBlock(
  before: SourceElement,
  after: SourceElement,
): ProseDiffBlock {
  return {
    changed: true,
    node: element("div", `${after.key}/replaced`, { class: "lf-prose-diff-replaced" }, [
      wrapWholeBlock(before, "del").node,
      wrapWholeBlock(after, "ins").node,
    ]),
  };
}

function diffBlockPair(before: SourceElement, after: SourceElement): ProseDiffBlock {
  if (sameBlock(before, after)) return { changed: false, node: bare(after) };
  const tag = after.tag;
  if (tag === "table") return diffTable(before, after);
  if (tag === "pre") return diffPre(before, after);
  if (tag === "li") return diffLi(before, after);
  if (INLINE_LEAF_BLOCKS.has(tag)) {
    const { children, changed } = diffInlineNodes(
      before.children,
      after.children,
      PROSE_SENTENCE_BLOCKS.has(tag),
    );
    return { changed, node: rebuilt(after, children) };
  }
  if (BLOCK_CONTAINERS.has(tag)) {
    const childBlocks = diffBlockList(elementsOf(before), elementsOf(after));
    const changed = childBlocks.some((block) => block.changed);
    const node = rebuilt(
      after,
      childBlocks.map((block) => block.node),
    );
    // A disclosure the change reaches opens to show it.
    if (tag === "details" && changed)
      return { changed, node: { ...node, attrs: { ...node.attrs, open: "" } } };
    return tag === "ul" || tag === "ol"
      ? { changed, node, items: childBlocks }
      : { changed, node };
  }
  // Fallback for replaced non-prose elements such as <picture> or <hr>.
  return replaceWholeBlock(before, after);
}

// A block's parts without the keys that tell the two texts apart.
const shape = (node: SourceNode): unknown =>
  typeof node === "string"
    ? node
    : [node.tag, node.attrs, node.markup ?? null, node.children.map(shape)];

function firstImage(node: SourceElement): SourceElement | undefined {
  if (node.tag === "img") return node;
  for (const child of elementsOf(node)) {
    const found = firstImage(child);
    if (found) return found;
  }
  return undefined;
}

function blockFingerprint(block: SourceElement): string {
  const text = normText(block);
  if (text) return `${block.tag}:${text}`;
  const img = firstImage(block);
  if (img) return `${block.tag}:img:${img.attrs.src ?? ""}:${img.attrs.alt ?? ""}`;
  return `${block.tag}:${JSON.stringify(shape(block))}`;
}

function isContainerTag(tag: string): boolean {
  return tag === "table" || tag === "ul" || tag === "ol" || tag === "details";
}

function diffBlockList(
  beforeNodes: readonly SourceElement[],
  afterNodes: readonly SourceElement[],
): ProseDiffBlock[] {
  const changes = diffArrays(
    beforeNodes.map(blockFingerprint),
    afterNodes.map(blockFingerprint),
    { maxEditLength: MAX_EDIT_LENGTH },
  );
  if (!changes) {
    return [
      ...beforeNodes.map((block) => wrapWholeBlock(block, "del")),
      ...afterNodes.map((block) => wrapWholeBlock(block, "ins")),
    ];
  }

  let bi = 0;
  let ai = 0;
  const out: ProseDiffBlock[] = [];

  for (let c = 0; c < changes.length; c++) {
    const change = changes[c]!;
    const next = changes[c + 1];
    if (!change.added && !change.removed) {
      for (let k = 0; k < change.value.length; k++) {
        out.push(diffBlockPair(beforeNodes[bi++]!, afterNodes[ai++]!));
      }
    } else if (change.removed && next?.added) {
      c++;
      const bSlice = beforeNodes.slice(bi, bi + change.value.length);
      const aSlice = afterNodes.slice(ai, ai + next.value.length);
      bi += change.value.length;
      ai += next.value.length;

      let p = 0;
      let q = 0;
      while (p < bSlice.length && q < aSlice.length) {
        const bEl = bSlice[p]!;
        const aEl = aSlice[q]!;
        const sameTag = bEl.tag === aEl.tag;
        const sim = sameTag ? wordSimilarity(normText(bEl), normText(aEl)) : 0;
        const soloPair = bSlice.length === 1 && aSlice.length === 1 && sameTag;
        if (sameTag && (soloPair || sim >= 0.25 || isContainerTag(bEl.tag))) {
          out.push(diffBlockPair(bEl, aEl));
          p++;
          q++;
          continue;
        }
        const nextA = aSlice[q + 1];
        const nextB = bSlice[p + 1];
        if (
          nextA &&
          bEl.tag === nextA.tag &&
          wordSimilarity(normText(bEl), normText(nextA)) >= 0.25
        ) {
          out.push(wrapWholeBlock(aSlice[q++]!, "ins"));
        } else if (
          nextB &&
          nextB.tag === aEl.tag &&
          wordSimilarity(normText(nextB), normText(aEl)) >= 0.25
        ) {
          out.push(wrapWholeBlock(bSlice[p++]!, "del"));
        } else {
          out.push(wrapWholeBlock(bSlice[p++]!, "del"));
          out.push(wrapWholeBlock(aSlice[q++]!, "ins"));
        }
      }
      while (p < bSlice.length) out.push(wrapWholeBlock(bSlice[p++]!, "del"));
      while (q < aSlice.length) out.push(wrapWholeBlock(aSlice[q++]!, "ins"));
    } else if (change.removed) {
      for (let k = 0; k < change.value.length; k++) {
        out.push(wrapWholeBlock(beforeNodes[bi++]!, "del"));
      }
    } else {
      for (let k = 0; k < change.value.length; k++) {
        out.push(wrapWholeBlock(afterNodes[ai++]!, "ins"));
      }
    }
  }
  return out;
}

/** Diff two texts' readings into top-level diffed blocks. */
export function diffProse(
  before: readonly SourceNode[],
  after: readonly SourceNode[],
): ProseDiffResult {
  const blocks = diffBlockList(before.filter(isElement), after.filter(isElement));
  return {
    blocks,
    changedBlocks: blocks.filter((block) => block.changed).length,
  };
}

/** What the fold shows or hides: a top-level block, or an item of a top-level list, so
 * an unchanged list beside a change shows its nearest item rather than all of them. */
type FoldUnit = {
  readonly changed: boolean;
  readonly node: SourceElement;
  readonly list?: { readonly element: SourceElement; readonly index: number };
};

function foldUnits(blocks: readonly ProseDiffBlock[]): FoldUnit[] {
  const units: FoldUnit[] = [];
  for (const block of blocks) {
    const list = block.node;
    if (list.tag !== "ul" && list.tag !== "ol") {
      units.push(block);
      continue;
    }
    const items =
      block.items ?? elementsOf(list).map((node) => ({ changed: false, node }));
    items.forEach(({ changed, node }, index) =>
      units.push({ changed, node, list: { element: list, index } }),
    );
  }
  return units;
}

/** The units in order, each run of one list's items in a copy of that list. An ordered
 * list's copy starts at its first item's number. */
function unitNodes(units: readonly FoldUnit[]): SourceElement[] {
  const out: SourceElement[] = [];
  for (let at = 0; at < units.length;) {
    const { node, list } = units[at]!;
    if (!list) {
      out.push(node);
      at++;
      continue;
    }
    let end = at + 1;
    while (end < units.length && units[end]!.list?.element === list.element) end++;
    const { element: source, index } = list;
    const first = Number(source.attrs.start ?? 1);
    out.push({
      ...source,
      key: `${source.key}@${index}`,
      attrs:
        source.tag === "ol" && index > 0
          ? { ...source.attrs, start: String(first + index) }
          : source.attrs,
      children: units.slice(at, end).map((unit) => unit.node),
    });
    at = end;
  }
  return out;
}

/** Group unchanged runs away from changes into folds, keeping one unchanged unit beside
 * every change and folding only runs of three or more. Each fold is named by its first
 * block's fingerprint and the folds before it of the same, so a fold keeps its name as
 * the texts change elsewhere. */
export function foldProse(
  blocks: readonly ProseDiffBlock[],
): readonly (SourceElement | ProseFold)[] {
  const context = 1;
  const minFold = 3;
  if (!blocks.some((block) => block.changed)) return blocks.map((block) => block.node);

  const units = foldUnits(blocks);
  const visible = new Array<boolean>(units.length).fill(false);
  for (let i = 0; i < units.length; i++) {
    if (!units[i]!.changed) continue;
    const start = Math.max(0, i - context);
    const end = Math.min(units.length - 1, i + context);
    for (let j = start; j <= end; j++) visible[j] = true;
  }

  const parts: (SourceElement | ProseFold)[] = [];
  const folded = new Map<string, number>();
  let shown = 0;
  let i = 0;
  while (i < units.length) {
    if (visible[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < units.length && !visible[j]) j++;
    const count = j - i;
    if (count < minFold) {
      i = j;
      continue;
    }
    parts.push(...unitNodes(units.slice(shown, i)));
    const fingerprint = blockFingerprint(units[i]!.node);
    const seen = (folded.get(fingerprint) ?? 0) + 1;
    folded.set(fingerprint, seen);
    parts.push({
      fold: `${seen}:${fingerprint}`,
      count,
      nodes: unitNodes(units.slice(i, j)),
    });
    shown = i = j;
  }
  parts.push(...unitNodes(units.slice(shown)));
  return parts;
}
