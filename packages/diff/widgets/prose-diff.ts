/* Structured rendered-Markdown diffing over Source: two texts' readings
 * (`markdownSource`) go in, and the Source the widget draws (`drawSource`) comes out.
 * Blocks, table rows and cells match whole with Leaf's vendored jsdiff (`diffArrays`),
 * and between the matches each edited one pairs with its earlier version by the words
 * the two share (`alignRun`). A paired block's text diffs with Leaf's word-tokenized
 * `alignText` / sentence-first `alignInlineText`.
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
 * block, row, cell or inline element it rebuilds keeps everything else the text's
 * element carries (`rebuilt`), a matched one its later version's, and each reuses its
 * reading's key (`markdownSource`), so an element keeps its node, and its focus, while
 * each new reading matches it. */

import { diffArrays } from "/vendor/jsdiff.esm.js";
import {
  sourceText,
  type SourceElement,
  type SourceNode,
} from "/runtime/effect-widget.js";
import { phrasing } from "/runtime/widget-api.js";
import {
  MAX_EDIT_LENGTH,
  alignInlineText,
  alignText,
  textUnits,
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

type InlineAtom = {
  readonly text: string;
  readonly node?: SourceElement;
  readonly sentinelKey?: string;
  /** The inline elements the words stand in, outermost first: one list for everything
   * directly inside one element. */
  readonly stack: readonly SourceElement[];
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
  "caption",
  "figcaption",
  "dt",
  "dd",
]);

const PROSE_SENTENCE_BLOCKS = new Set(["p", "li", "dd", "caption", "figcaption"]);

/** The parts of a table HTML calls row groups, which hold its rows. */
const ROW_GROUPS = new Set(["thead", "tbody", "tfoot"]);

/** The attributes of an inline element whose change the diff marks. */
const MEANINGFUL_INLINE_ATTRS = ["href", "title", "src", "alt", "checked"] as const;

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

/** `from` drawn again around other children, all else it carries kept but its ids. */
const rebuilt = (
  from: SourceElement,
  children: readonly SourceNode[],
): SourceElement => ({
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

function inlineStyleKey(stack: readonly SourceElement[]): string {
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
  const walk = (node: SourceNode, stack: readonly SourceElement[]) => {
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
    const image = node.tag === "img";
    if (image || node.tag === "br" || node.tag === "input" || node.tag === "wbr") {
      const stackKey = inlineStyleKey(stack);
      const atomKey = atomicKey(node);
      atoms.push({
        text: node.tag === "br" ? "\n" : OBJECT_REPLACEMENT,
        node,
        ...(image ? { sentinelKey: `img:${node.attrs.src ?? ""}` } : {}),
        stack,
        key: stackKey ? `${stackKey}>${atomKey}` : atomKey,
      });
      return;
    }
    const inner = [...stack, node];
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
  return pieces.length > 0 && pieces.every((atom) => atom.node?.tag === "img");
}

/** The attributes of a `del` or `ins` around `pieces`, framed as media where pictures
 * are all it holds. */
const markAttrs = (pieces: readonly InlineAtom[]): Attrs =>
  isMediaOnly(pieces) ? { class: "lf-prose-diff-media" } : {};

/** Whether a node stands as a block rather than running in a line of words. */
const isBlock = (node: SourceNode): node is SourceElement =>
  typeof node !== "string" && !phrasing({ localName: node.tag } as Element);

/** The nodes for `pieces`, each run directly inside one element in that element and
 * those around it rebuilt, keyed by `keyFor`. */
function styledAtoms(
  pieces: readonly InlineAtom[],
  keyFor: (of?: string) => string,
  attrChanged: boolean = false,
): SourceNode[] {
  const out: SourceNode[] = [];
  let index = 0;
  while (index < pieces.length) {
    const { stack } = pieces[index]!;
    const group: InlineAtom[] = [];
    while (index < pieces.length && pieces[index]!.stack === stack) {
      group.push(pieces[index]!);
      index++;
    }
    let inner: SourceNode[] = group.map((atom) =>
      atom.node ? bare(atom.node) : atom.text,
    );
    for (let s = stack.length - 1; s >= 0; s--) {
      const around = stack[s]!;
      inner = [{ ...rebuilt(around, inner), key: keyFor(around.key) }];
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
        element(kind, keyFor(), markAttrs(slice), styledAtoms(slice, keyFor)),
      );
      if (removed) bPos += len;
      else aPos += len;
    }
  }
  return { children, changed };
}

/** `text` as markup, as the platform writes a Text node. */
function markupOf(text: string): string {
  const holder = document.createElement("template");
  holder.content.append(text);
  return holder.innerHTML;
}

/** Code `text` as markup, each of its lines in a `del` or `ins` of its own where it
 * has a `kind`, so the page still boxes the block's lines (code-lines.ts). */
const codeLines = (kind: "del" | "ins" | null, text: string) =>
  text
    .split(/(?<=\n)/)
    .map((line) =>
      kind && line ? `<${kind}>${markupOf(line)}</${kind}>` : markupOf(line),
    )
    .join("");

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
  const lines = runs.map(([kind, text]) => codeLines(kind, text)).join("");
  return {
    changed: true,
    node: { ...rebuilt(after, []), markup: `<code>${lines}</code>` },
  };
}

/** `after` drawn around its diffed parts, changed where any part is. */
const rebuiltAround = (
  after: SourceElement,
  parts: readonly ProseDiffBlock[],
): ProseDiffBlock => ({
  changed: parts.some((part) => part.changed),
  node: rebuilt(
    after,
    parts.map((part) => part.node),
  ),
});

/** Two rows, their cells matched by column where the rows hold as many, and otherwise
 * by their words, each other cell marked whole. */
const diffRowPair = (before: SourceElement, after: SourceElement) => {
  const bCells = elementsOf(before);
  const aCells = elementsOf(after);
  return rebuiltAround(
    after,
    bCells.length === aCells.length
      ? aCells.map((cell, at) => diffBlockPair(bCells[at]!, cell))
      : diffBlockList(bCells, aCells),
  );
};

/** Two row groups, their rows matched by the words of each one's first cell. */
const diffRowGroup = (before: SourceElement, after: SourceElement) =>
  rebuiltAround(
    after,
    diffBlockList(elementsOf(before), elementsOf(after), (row) =>
      normText(elementsOf(row)[0] ?? row),
    ),
  );

/** Two tables, each kind of part matched with the other table's of its kind, in the
 * order the tables hold them. The columns draw no words, so like the table's attributes
 * they are the later table's. */
function diffTable(before: SourceElement, after: SourceElement): ProseDiffBlock {
  const kindsIn = (table: SourceElement) => elementsOf(table).map((part) => part.tag);
  const kinds = new Set(
    diffArrays(kindsIn(before), kindsIn(after)).flatMap((run) => run.value),
  );
  return rebuiltAround(
    after,
    [...kinds].flatMap((kind) => {
      const held = (table: SourceElement) =>
        elementsOf(table).filter((part) => part.tag === kind);
      return kind === "colgroup"
        ? held(after).map((columns) => ({ changed: false, node: bare(columns) }))
        : diffBlockList(held(before), held(after));
    }),
  );
}

function splitListItem(li: SourceElement): {
  inline: SourceNode[];
  blocks: SourceElement[];
} {
  const inline: SourceNode[] = [];
  const blocks: SourceElement[] = [];
  for (const child of li.children) {
    if (!blocks.length && !isBlock(child)) {
      inline.push(child);
    } else if (isElement(child)) {
      blocks.push(child);
    }
  }
  return { inline, blocks };
}

const holdsWords = (nodes: readonly SourceNode[]) =>
  nodes.some((node) => typeof node !== "string" || node.trim());

/** The paragraph a loose list wraps an item's words in, taken from the item's blocks
 * where the other text's item holds its words bare, as a tight list's does: a blank line
 * between two items makes Markdown wrap every item's words, and the two read as one. */
function liftLead(
  item: ReturnType<typeof splitListItem>,
  other: ReturnType<typeof splitListItem>,
): SourceElement | undefined {
  if (holdsWords(item.inline) || !holdsWords(other.inline)) return undefined;
  return item.blocks[0]?.tag === "p" ? item.blocks.shift() : undefined;
}

/** Two list items: their words, in the later item's paragraph where only it has one,
 * then their blocks. */
function diffLi(before: SourceElement, after: SourceElement): ProseDiffBlock {
  const bParts = splitListItem(before);
  const aParts = splitListItem(after);
  const bLead = liftLead(bParts, aParts);
  const aLead = liftLead(aParts, bParts);
  const bInline = bLead?.children ?? bParts.inline;
  const aInline = aLead?.children ?? aParts.inline;
  const children: SourceNode[] = [];
  let changed = false;
  if (bInline.length || aInline.length) {
    const inline = diffInlineNodes(bInline, aInline, true);
    if (inline.changed) changed = true;
    if (aLead) children.push(rebuilt(aLead, inline.children));
    else children.push(...inline.children);
  }
  for (const block of diffBlockList(bParts.blocks, aParts.blocks)) {
    if (block.changed) changed = true;
    children.push(block.node);
  }
  return { changed, node: rebuilt(after, children) };
}

/** Mark a block only one text holds as an edit marks the words it adds or drops, so the
 * only sign that the whole block is new or gone is that every word in it is marked. */
const wrapWholeBlock = (block: SourceElement, kind: "del" | "ins"): ProseDiffBlock => ({
  changed: true,
  node: markRuns([bare(block)], kind, block.key)[0] as SourceElement,
});

/** `nodes` with each run of content between their blocks in a `del` or `ins` keyed
 * after `key`, and each block marked within (`markBlock`). A mark goes inside a block,
 * since one around a paragraph or table would split into an empty marked line above it
 * and another below. It goes only around content the inline diff would mark, so a run
 * of spaces or a table's `<colgroup>` takes none. */
function markRuns(
  nodes: readonly SourceNode[],
  kind: "del" | "ins",
  key: string,
): SourceNode[] {
  const out: SourceNode[] = [];
  let run: SourceNode[] = [];
  const close = () => {
    const atoms = flattenInlineNodes(run);
    if (atoms.some((atom) => atom.node || atom.text.trim()))
      out.push(element(kind, `${key}/${kind}${out.length}`, markAttrs(atoms), run));
    else out.push(...run);
    run = [];
  };
  for (const node of nodes) {
    if (!isBlock(node)) run.push(node);
    else {
      close();
      out.push(markBlock(node, kind));
    }
  }
  close();
  return out;
}

/** A block with its content marked. A code block holds its markup whole, so its lines
 * are marked inside its `<code>` as a changed block's are (`diffPre`), and its `<code>`
 * keeps its language. A display formula typesets only while its `<code>` stands alone
 * in its `<pre>`, and a rule holds no words, so a block-level mark goes around each. */
function markBlock(block: SourceElement, kind: "del" | "ins"): SourceElement {
  if (block.tag === "hr" || (block.tag === "pre" && isMathPre(block)))
    return element(kind, `${block.key}/${kind}`, { class: "lf-prose-diff-block" }, [
      block,
    ]);
  if (block.tag === "pre" && block.markup !== undefined) {
    const parsed = document.createElement("template");
    parsed.innerHTML = block.markup;
    const [only, ...rest] = parsed.content.childNodes;
    const fenced = only instanceof Element && only.localName === "code" && !rest.length;
    (fenced ? only : parsed).innerHTML = codeLines(kind, sourceText(block));
    return { ...block, markup: parsed.innerHTML };
  }
  return { ...block, children: markRuns(block.children, kind, block.key) };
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
  if (ROW_GROUPS.has(tag)) return diffRowGroup(before, after);
  if (tag === "tr") return diffRowPair(before, after);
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
    const { changed, node } = rebuiltAround(after, childBlocks);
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
  return (
    tag === "table" ||
    tag === "ul" ||
    tag === "ol" ||
    tag === "details" ||
    ROW_GROUPS.has(tag)
  );
}

/** A block's text, and the distinct words in it that `similarity` compares. */
type Words = { readonly text: string; readonly words: ReadonlySet<string> };

const wordsOf = (block: SourceElement): Words => {
  const text = normText(block);
  const parts = [...textUnits.segment(text.toLowerCase())];
  return {
    text,
    words: new Set(parts.filter((part) => part.isWordLike).map((part) => part.segment)),
  };
};

/** The share of their distinct words two blocks hold in common, 1 where their text is
 * the same. */
function similarity(left: Words, right: Words): number {
  if (left.text === right.text) return 1;
  if (!left.words.size || !right.words.size) return 0;
  let shared = 0;
  for (const word of left.words) if (right.words.has(word)) shared++;
  return (2 * shared) / (left.words.size + right.words.size);
}

/** Two blocks of one tag whose `similarity` reaches this may draw as one block edited. */
const PAIRED_WORDS = 0.25;

/** The blocks between two of `diffBlockList`'s matches, in order, as pairs that each
 * draw one block edited and as blocks only one text holds. Of the pairings that keep
 * both texts' order, it takes the one whose pairs' similarities sum highest, so an
 * edited block pairs with its earlier version however many blocks were added or dropped
 * beside it. Two blocks of one tag may pair when they share `PAIRED_WORDS` of their
 * words, when they are containers, whose parts align in turn, or when each is its
 * text's only block here. The work grows with the product of the two counts, which
 * `MAX_EDIT_LENGTH` bounds, since past that many edits `diffArrays` gives up. */
function alignRun(
  before: readonly SourceElement[],
  after: readonly SourceElement[],
): ProseDiffBlock[] {
  const bWords = before.map(wordsOf);
  const aWords = after.map(wordsOf);
  const solo = before.length === 1 && after.length === 1;
  // What pairing `before[i]` with `after[j]` adds to the sum, -Infinity where the two
  // can't pair. A cell stands in its table's column, which one row can't tell, so cells
  // pair only by their place (`diffRowPair`) or the same words.
  const gain = (i: number, j: number) => {
    const { tag } = before[i]!;
    if (tag !== after[j]!.tag || tag === "td" || tag === "th") return -Infinity;
    const shared = similarity(bWords[i]!, aWords[j]!);
    return solo || shared >= PAIRED_WORDS || isContainerTag(tag) ? shared : -Infinity;
  };
  // The highest sum a pairing of `before` from `i` with `after` from `j` reaches.
  const best = Array.from(
    { length: before.length + 1 },
    () => new Float64Array(after.length + 1),
  );
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      best[i]![j] = Math.max(
        best[i + 1]![j]!,
        best[i]![j + 1]!,
        gain(i, j) + best[i + 1]![j + 1]!,
      );
    }
  }
  // Read the pairing off from the start: a pair where it reaches the best sum, and
  // otherwise a block dropped before one added.
  const out: ProseDiffBlock[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (gain(i, j) + best[i + 1]![j + 1]! === best[i]![j])
      out.push(diffBlockPair(before[i++]!, after[j++]!));
    else if (best[i + 1]![j]! >= best[i]![j + 1]!)
      out.push(wrapWholeBlock(before[i++]!, "del"));
    else out.push(wrapWholeBlock(after[j++]!, "ins"));
  }
  while (i < before.length) out.push(wrapWholeBlock(before[i++]!, "del"));
  while (j < after.length) out.push(wrapWholeBlock(after[j++]!, "ins"));
  return out;
}

/** Two lists of blocks, matched where `key` names them alike, by default a block's tag
 * and words, and aligned by `alignRun` between the matches. */
function diffBlockList(
  before: readonly SourceElement[],
  after: readonly SourceElement[],
  key: (block: SourceElement) => string = blockFingerprint,
): ProseDiffBlock[] {
  const changes = diffArrays(before.map(key), after.map(key), {
    maxEditLength: MAX_EDIT_LENGTH,
  });
  if (!changes) {
    return [
      ...before.map((block) => wrapWholeBlock(block, "del")),
      ...after.map((block) => wrapWholeBlock(block, "ins")),
    ];
  }
  const out: ProseDiffBlock[] = [];
  let bi = 0;
  let ai = 0;
  let dropped: SourceElement[] = [];
  let added: SourceElement[] = [];
  for (const change of changes) {
    const count = change.value.length;
    if (change.removed) dropped.push(...before.slice(bi, (bi += count)));
    else if (change.added) added.push(...after.slice(ai, (ai += count)));
    else {
      out.push(...alignRun(dropped, added));
      dropped = [];
      added = [];
      for (let k = 0; k < count; k++) {
        out.push(diffBlockPair(before[bi++]!, after[ai++]!));
      }
    }
  }
  out.push(...alignRun(dropped, added));
  return out;
}

/** Diff two texts' readings into top-level diffed blocks, counting the changed ones as
 * the fold does, so each changed item of a top-level list counts apart. */
export function diffProse(
  before: readonly SourceNode[],
  after: readonly SourceNode[],
): ProseDiffResult {
  const blocks = diffBlockList(before.filter(isElement), after.filter(isElement));
  return {
    blocks,
    changedBlocks: foldUnits(blocks).filter((unit) => unit.changed).length,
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
      block.items ?? elementsOf(list).map((node) => ({ changed: block.changed, node }));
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
