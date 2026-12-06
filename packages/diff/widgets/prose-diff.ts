/* Structured rendered-Markdown diffing (Option A): aligns block elements and table
 * rows/cells with Leaf's vendored jsdiff (`diffArrays`) and diffs matched text with
 * Leaf's word-tokenized `alignText` / sentence-first `alignInlineText`, requiring no
 * additional dependencies.
 *
 * Operating directly on sanitized DocumentFragments (from `markdownFileFragment`) avoids
 * re-parsing HTML strings and guarantees valid tag nesting: inline formatting stacks
 * are rebuilt inside each `same`, `delete`, and `insert` run, so overlapping tags such
 * as `<em><strong>...</em></strong>` cannot be emitted. Whitespace inside non-`<pre>`
 * prose text nodes is normalized so hard-wrapped Markdown reflows produce no diff noise.
 * Equal words whose inline tags or link targets changed are marked with
 * `.lf-prose-diff-attr`. Inline and display math (`<code class="language-math">` and a
 * `<pre>` holding one) and inline images diff atomically so formulas stay whole for
 * Temml and replaced images show both old and new versions. */

import { diffArrays } from "/vendor/jsdiff.esm.js";
import { counted } from "/runtime/lib/words.js";
import {
  MAX_EDIT_LENGTH,
  alignInlineText,
  alignText,
} from "/runtime/lib/text-alignment.js";

export type ProseDiffBlock = {
  readonly changed: boolean;
  readonly node: Element;
  /** A changed list's items, each with its own `changed`, for the fold. */
  readonly items?: readonly ProseDiffBlock[];
};

export type ProseDiffResult = {
  readonly blocks: readonly ProseDiffBlock[];
  readonly changedBlocks: number;
  readonly unchangedBlocks: number;
};

type InlineFrame = {
  readonly tag: string;
  readonly attrs: readonly (readonly [string, string])[];
};

type InlineAtom = {
  readonly text: string;
  readonly node?: Element;
  readonly sentinelKey?: string;
  readonly stack: readonly InlineFrame[];
  readonly key: string;
};

const BLOCK_CONTAINERS = new Set([
  "UL",
  "OL",
  "BLOCKQUOTE",
  "DETAILS",
  "DIV",
  "SECTION",
  "DL",
]);

const INLINE_LEAF_BLOCKS = new Set([
  "P",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "SUMMARY",
  "TH",
  "TD",
  "FIGCAPTION",
  "DT",
  "DD",
]);

const PROSE_SENTENCE_BLOCKS = new Set(["P", "LI", "DD", "FIGCAPTION"]);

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

const OBJECT_REPLACEMENT = "\uFFFC";
const SENTINEL_BASE = 0xe000;
const SENTINEL_END = 0xf8ff;

function normalizeSpaces(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function isMathCode(el: Element): boolean {
  return el.localName === "code" && el.classList.contains("language-math");
}

function inlineImage(el: Element): Element | null {
  if (el.localName === "img") return el;
  if (
    el.localName === "button" &&
    el.children.length === 1 &&
    el.firstElementChild?.localName === "img" &&
    !normText(el)
  ) {
    return el.firstElementChild;
  }
  return null;
}

function isMathPre(el: Element): boolean {
  return (
    el.localName === "pre" && el.querySelector(":scope > code.language-math") !== null
  );
}

function sameMathSource(before: string, after: string): boolean {
  if (before === after) return true;
  if (/(?<!\\)(?:\\\\)*%/.test(before) || /(?<!\\)(?:\\\\)*%/.test(after)) {
    return false;
  }
  return normalizeSpaces(before) === normalizeSpaces(after);
}

function normText(node: Node): string {
  return normalizeSpaces(node.textContent ?? "");
}

function stripIds(root: DocumentFragment | Element): void {
  if (root instanceof Element) {
    root.removeAttribute("id");
    if (root.localName === "a") root.removeAttribute("name");
  }
  for (const el of root.querySelectorAll("[id], a[name]")) {
    el.removeAttribute("id");
    if (el.localName === "a") el.removeAttribute("name");
  }
}

function cloneNode(el: Element, doc: Document): Element {
  const cloned = doc.importNode(el, true);
  stripIds(cloned);
  return cloned;
}

function inlineStyleKey(stack: readonly InlineFrame[]): string {
  return stack
    .map((frame) => {
      const attrs = frame.attrs
        .filter(([name]) =>
          (MEANINGFUL_INLINE_ATTRS as readonly string[]).includes(name),
        )
        .map(([name, value]) => `${name}=${value}`)
        .join(" ");
      return attrs ? `${frame.tag}[${attrs}]` : frame.tag;
    })
    .join(">");
}

function atomicKey(el: Element): string {
  const tag = el.localName;
  if (tag === "input") {
    const checked = el.hasAttribute("checked") || (el as HTMLInputElement).checked;
    return `input[checked=${checked ? "1" : "0"}]`;
  }
  const attrs = MEANINGFUL_INLINE_ATTRS.map((name) => {
    const value = el.getAttribute(name);
    return value === null ? "" : `${name}=${value}`;
  })
    .filter(Boolean)
    .join(" ");
  return attrs ? `${tag}[${attrs}]` : tag;
}

function flattenInlineNodes(nodes: readonly Node[]): InlineAtom[] {
  const atoms: InlineAtom[] = [];
  const walk = (node: Node, stack: InlineFrame[]) => {
    if (node.nodeType === 3) {
      // Collapse Markdown soft line wraps and runs of spaces as HTML layout does.
      const text = (node.nodeValue ?? "").replace(/\s+/g, " ");
      if (text) atoms.push({ text, stack: stack.slice(), key: inlineStyleKey(stack) });
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.localName;
    if (isMathCode(el)) {
      atoms.push({
        text: OBJECT_REPLACEMENT,
        node: el,
        sentinelKey: `math:${normText(el)}`,
        stack: stack.slice(),
        key: inlineStyleKey(stack),
      });
      return;
    }
    const image = inlineImage(el);
    if (image || tag === "br" || tag === "input" || tag === "wbr") {
      const stackKey = inlineStyleKey(stack);
      const atomKey = atomicKey(image ?? el);
      atoms.push({
        text: tag === "br" ? "\n" : OBJECT_REPLACEMENT,
        node: el,
        ...(image ? { sentinelKey: `img:${image.getAttribute("src") ?? ""}` } : {}),
        stack: stack.slice(),
        key: stackKey ? `${stackKey}>${atomKey}` : atomKey,
      });
      return;
    }
    const attrs: [string, string][] = [];
    for (const name of PRESERVED_INLINE_ATTRS) {
      const value = el.getAttribute(name);
      if (value !== null) attrs.push([name, value]);
    }
    stack.push({ tag, attrs });
    for (const child of el.childNodes) walk(child, stack);
    stack.pop();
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

function appendStyledAtoms(
  parent: ParentNode,
  pieces: readonly InlineAtom[],
  doc: Document,
  attrChanged: boolean = false,
): void {
  let index = 0;
  while (index < pieces.length) {
    const first = pieces[index]!;
    const stack = first.stack;
    const key = first.key;
    const group: InlineAtom[] = [];
    while (index < pieces.length && pieces[index]!.key === key) {
      group.push(pieces[index]!);
      index++;
    }
    let inner: Node[] = group.map((atom) =>
      atom.node ? cloneNode(atom.node, doc) : doc.createTextNode(atom.text),
    );
    for (let s = stack.length - 1; s >= 0; s--) {
      const frame = stack[s]!;
      const wrapper = doc.createElement(frame.tag);
      for (const [name, value] of frame.attrs) wrapper.setAttribute(name, value);
      for (const child of inner) wrapper.append(child);
      inner = [wrapper];
    }
    if (attrChanged) {
      const mark = doc.createElement("span");
      mark.className = isMediaOnly(pieces)
        ? "lf-prose-diff-attr lf-prose-diff-media"
        : "lf-prose-diff-attr";
      for (const child of inner) mark.append(child);
      parent.append(mark);
    } else {
      for (const child of inner) parent.append(child);
    }
  }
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
  beforeNodes: readonly Node[],
  afterNodes: readonly Node[],
  doc: Document,
  sentenceFirst: boolean,
): { fragment: DocumentFragment; changed: boolean } {
  const bAtoms = flattenInlineNodes(beforeNodes);
  const aAtoms = flattenInlineNodes(afterNodes);
  assignAtomSentinels(bAtoms, aAtoms);
  const bText = bAtoms.map((atom) => atom.text).join("");
  const aText = aAtoms.map((atom) => atom.text).join("");
  const runs = sentenceFirst ? alignInlineText(bText, aText) : alignText(bText, aText);

  const fragment = doc.createDocumentFragment();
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
        appendStyledAtoms(fragment, [piece], doc, styleDiffers);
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
    } else if (run.kind === "delete") {
      changed = true;
      const bSlice = sliceAtoms(bAtoms, bPos, bPos + len);
      const del = doc.createElement("del");
      if (isMediaOnly(bSlice)) del.className = "lf-prose-diff-media";
      appendStyledAtoms(del, bSlice, doc);
      fragment.append(del);
      bPos += len;
    } else {
      changed = true;
      const aSlice = sliceAtoms(aAtoms, aPos, aPos + len);
      const ins = doc.createElement("ins");
      if (isMediaOnly(aSlice)) ins.className = "lf-prose-diff-media";
      appendStyledAtoms(ins, aSlice, doc);
      fragment.append(ins);
      aPos += len;
    }
  }
  return { fragment, changed };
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

function sameNormalizedHtml(beforeEl: Element, afterEl: Element): boolean {
  if (beforeEl.tagName !== afterEl.tagName) return false;
  if (beforeEl.tagName === "PRE") {
    if (isMathPre(beforeEl) && isMathPre(afterEl)) {
      return sameMathSource(beforeEl.textContent ?? "", afterEl.textContent ?? "");
    }
    return (
      isMathPre(beforeEl) === isMathPre(afterEl) &&
      (beforeEl.textContent ?? "") === (afterEl.textContent ?? "")
    );
  }
  // A nested code block's whitespace is content: compare exactly and let the caller
  // recurse to the `<pre>` above.
  if (beforeEl.querySelector("pre") || afterEl.querySelector("pre")) {
    return beforeEl.outerHTML === afterEl.outerHTML;
  }
  const normalize = (html: string) => html.replace(/\s+/g, " ").trim();
  return normalize(beforeEl.outerHTML) === normalize(afterEl.outerHTML);
}

function diffPre(beforeEl: Element, afterEl: Element, doc: Document): ProseDiffBlock {
  const bText = beforeEl.textContent ?? "";
  const aText = afterEl.textContent ?? "";
  const bMath = isMathPre(beforeEl);
  const aMath = isMathPre(afterEl);
  if (bMath || aMath) {
    if (bMath && aMath && sameMathSource(bText, aText)) {
      return { changed: false, node: cloneNode(afterEl, doc) };
    }
    return replaceWholeBlock(beforeEl, afterEl, doc);
  }
  if (bText === aText) return { changed: false, node: cloneNode(afterEl, doc) };

  const bLines = bText.split(/(?<=\n)/);
  const aLines = aText.split(/(?<=\n)/);
  const changes = diffArrays(bLines, aLines, { maxEditLength: MAX_EDIT_LENGTH });

  const pre = doc.createElement("pre");
  pre.className = "lf-prose-diff-pre";
  const code = doc.createElement("code");
  if (!changes) {
    const del = doc.createElement("del");
    del.textContent = bText;
    const ins = doc.createElement("ins");
    ins.textContent = aText;
    code.append(del, ins);
  } else {
    for (const part of changes) {
      const value = part.value.join("");
      if (!value) continue;
      if (part.removed) {
        const del = doc.createElement("del");
        del.textContent = value;
        code.append(del);
      } else if (part.added) {
        const ins = doc.createElement("ins");
        ins.textContent = value;
        code.append(ins);
      } else {
        code.append(doc.createTextNode(value));
      }
    }
  }
  pre.append(code);
  return { changed: true, node: pre };
}

function copyCellAttrs(source: Element, target: Element): void {
  for (const name of ["align", "style", "colspan", "rowspan"]) {
    const value = source.getAttribute(name);
    if (value !== null) target.setAttribute(name, value);
  }
}

function wrapTableRow(row: Element, kind: "del" | "ins", doc: Document): Element {
  const tr = doc.createElement("tr");
  tr.className = kind === "del" ? "lf-prose-diff-row-del" : "lf-prose-diff-row-ins";
  for (const cell of row.children) {
    const td = doc.createElement(cell.localName);
    copyCellAttrs(cell, td);
    const wrap = doc.createElement(kind);
    for (const child of cell.childNodes) wrap.append(doc.importNode(child, true));
    stripIds(wrap);
    td.append(wrap);
    tr.append(td);
  }
  return tr;
}

function diffTable(
  beforeTable: Element,
  afterTable: Element,
  doc: Document,
): ProseDiffBlock {
  if (sameNormalizedHtml(beforeTable, afterTable)) {
    return { changed: false, node: cloneNode(afterTable, doc) };
  }

  let tableChanged = false;
  const table = doc.createElement("table");

  const sectionRows = (tbl: Element, name: string): Element[] => {
    const section = tbl.querySelector(`:scope > ${name}`);
    return section
      ? [...section.children].filter((child) => child.tagName === "TR")
      : [];
  };

  const diffRowPair = (bTr: Element, aTr: Element): Element => {
    const bCells = [...bTr.children];
    const aCells = [...aTr.children];
    const tr = doc.createElement("tr");
    if (bCells.length === aCells.length) {
      for (let i = 0; i < aCells.length; i++) {
        const bCell = bCells[i]!;
        const aCell = aCells[i]!;
        const cell = doc.createElement(aCell.localName);
        copyCellAttrs(aCell, cell);
        if (sameNormalizedHtml(bCell, aCell)) {
          for (const child of aCell.childNodes)
            cell.append(doc.importNode(child, true));
          stripIds(cell);
        } else {
          const { fragment, changed } = diffInlineNodes(
            [...bCell.childNodes],
            [...aCell.childNodes],
            doc,
            false,
          );
          if (changed) tableChanged = true;
          cell.append(fragment);
        }
        tr.append(cell);
      }
      return tr;
    }

    tableChanged = true;
    const bKeys = bCells.map(normText);
    const aKeys = aCells.map(normText);
    const changes = diffArrays(bKeys, aKeys, { maxEditLength: MAX_EDIT_LENGTH });
    if (!changes) {
      for (const bCell of bCells) {
        const cell = doc.createElement(bCell.localName);
        cell.className = "lf-prose-diff-cell-del";
        const del = doc.createElement("del");
        for (const child of bCell.childNodes) del.append(doc.importNode(child, true));
        cell.append(del);
        tr.append(cell);
      }
      for (const aCell of aCells) {
        const cell = doc.createElement(aCell.localName);
        cell.className = "lf-prose-diff-cell-ins";
        const ins = doc.createElement("ins");
        for (const child of aCell.childNodes) ins.append(doc.importNode(child, true));
        cell.append(ins);
        tr.append(cell);
      }
      return tr;
    }

    let bi = 0;
    let ai = 0;
    for (const change of changes) {
      if (!change.added && !change.removed) {
        for (let k = 0; k < change.value.length; k++) {
          const bCell = bCells[bi++]!;
          const aCell = aCells[ai++]!;
          const cell = doc.createElement(aCell.localName);
          copyCellAttrs(aCell, cell);
          const { fragment } = diffInlineNodes(
            [...bCell.childNodes],
            [...aCell.childNodes],
            doc,
            false,
          );
          cell.append(fragment);
          tr.append(cell);
        }
      } else if (change.removed) {
        for (let k = 0; k < change.value.length; k++) {
          const bCell = bCells[bi++]!;
          const cell = doc.createElement(bCell.localName);
          cell.className = "lf-prose-diff-cell-del";
          const del = doc.createElement("del");
          for (const child of bCell.childNodes) del.append(doc.importNode(child, true));
          stripIds(del);
          cell.append(del);
          tr.append(cell);
        }
      } else {
        for (let k = 0; k < change.value.length; k++) {
          const aCell = aCells[ai++]!;
          const cell = doc.createElement(aCell.localName);
          cell.className = "lf-prose-diff-cell-ins";
          const ins = doc.createElement("ins");
          for (const child of aCell.childNodes) ins.append(doc.importNode(child, true));
          stripIds(ins);
          cell.append(ins);
          tr.append(cell);
        }
      }
    }
    return tr;
  };

  const diffSection = (name: "thead" | "tbody") => {
    const bRows = sectionRows(beforeTable, name);
    const aRows = sectionRows(afterTable, name);
    if (!bRows.length && !aRows.length) return;
    const section = doc.createElement(name);
    const bKeys = bRows.map((row) => normText(row.children[0] ?? row));
    const aKeys = aRows.map((row) => normText(row.children[0] ?? row));
    const changes = diffArrays(bKeys, aKeys, { maxEditLength: MAX_EDIT_LENGTH });
    if (!changes) {
      tableChanged = true;
      for (const row of bRows) section.append(wrapTableRow(row, "del", doc));
      for (const row of aRows) section.append(wrapTableRow(row, "ins", doc));
      table.append(section);
      return;
    }

    let bi = 0;
    let ai = 0;
    for (let c = 0; c < changes.length; c++) {
      const change = changes[c]!;
      const next = changes[c + 1];
      if (!change.added && !change.removed) {
        for (let k = 0; k < change.value.length; k++) {
          section.append(diffRowPair(bRows[bi++]!, aRows[ai++]!));
        }
      } else if (change.removed && next?.added) {
        c++;
        const bSlice = bRows.slice(bi, bi + change.value.length);
        const aSlice = aRows.slice(ai, ai + next.value.length);
        bi += change.value.length;
        ai += next.value.length;
        const paired = Math.min(bSlice.length, aSlice.length);
        for (let k = 0; k < paired; k++) {
          section.append(diffRowPair(bSlice[k]!, aSlice[k]!));
        }
        for (let k = paired; k < bSlice.length; k++) {
          tableChanged = true;
          section.append(wrapTableRow(bSlice[k]!, "del", doc));
        }
        for (let k = paired; k < aSlice.length; k++) {
          tableChanged = true;
          section.append(wrapTableRow(aSlice[k]!, "ins", doc));
        }
      } else if (change.removed) {
        tableChanged = true;
        for (let k = 0; k < change.value.length; k++) {
          section.append(wrapTableRow(bRows[bi++]!, "del", doc));
        }
      } else {
        tableChanged = true;
        for (let k = 0; k < change.value.length; k++) {
          section.append(wrapTableRow(aRows[ai++]!, "ins", doc));
        }
      }
    }
    table.append(section);
  };

  diffSection("thead");
  diffSection("tbody");
  return { changed: tableChanged, node: table };
}

function isBlockElement(el: Element): boolean {
  const tag = el.tagName;
  return (
    BLOCK_CONTAINERS.has(tag) ||
    INLINE_LEAF_BLOCKS.has(tag) ||
    tag === "TABLE" ||
    tag === "PRE" ||
    tag === "HR" ||
    tag === "FIGURE"
  );
}

function splitListItem(li: Element): { inline: Node[]; blocks: Element[] } {
  const inline: Node[] = [];
  const blocks: Element[] = [];
  let sawBlock = false;
  for (const child of li.childNodes) {
    if (
      !sawBlock &&
      (child.nodeType === 3 ||
        (child.nodeType === 1 && !isBlockElement(child as Element)))
    ) {
      inline.push(child);
    } else if (child.nodeType === 1) {
      sawBlock = true;
      blocks.push(child as Element);
    }
  }
  return { inline, blocks };
}

function diffLi(bLi: Element, aLi: Element, doc: Document): ProseDiffBlock {
  if (sameNormalizedHtml(bLi, aLi)) {
    return { changed: false, node: cloneNode(aLi, doc) };
  }
  const bParts = splitListItem(bLi);
  const aParts = splitListItem(aLi);
  const li = doc.createElement("li");
  const liClass = aLi.getAttribute("class");
  if (liClass) li.setAttribute("class", liClass);

  let changed = false;
  if (bParts.inline.length || aParts.inline.length) {
    const inlineDiff = diffInlineNodes(bParts.inline, aParts.inline, doc, true);
    if (inlineDiff.changed) changed = true;
    li.append(inlineDiff.fragment);
  }
  if (bParts.blocks.length || aParts.blocks.length) {
    const childBlocks = diffBlockList(bParts.blocks, aParts.blocks, doc);
    for (const block of childBlocks) {
      if (block.changed) changed = true;
      li.append(block.node);
    }
  }
  return { changed, node: li };
}

/** Mark a block only one text holds. The `del` or `ins` element is itself the block
 * box, as HTML allows around flow content: an inline one around a paragraph or table
 * would split into an empty marked line above it and another below. A list holds only
 * items, so a whole item keeps its `li` and the box goes inside it. */
function wrapWholeBlock(
  el: Element,
  kind: "del" | "ins",
  doc: Document,
): ProseDiffBlock {
  const cloned = cloneNode(el, doc);
  const box = doc.createElement(kind);
  box.className =
    kind === "del" ? "lf-prose-diff-block-del" : "lf-prose-diff-block-ins";
  if (cloned.localName === "li") {
    while (cloned.firstChild) box.append(cloned.firstChild);
    cloned.append(box);
    return { changed: true, node: cloned };
  }
  box.append(cloned);
  return { changed: true, node: box };
}

function replaceWholeBlock(
  beforeEl: Element,
  afterEl: Element,
  doc: Document,
): ProseDiffBlock {
  const wrapper = doc.createElement("div");
  wrapper.className = "lf-prose-diff-replaced";
  wrapper.append(
    wrapWholeBlock(beforeEl, "del", doc).node,
    wrapWholeBlock(afterEl, "ins", doc).node,
  );
  return { changed: true, node: wrapper };
}

function diffBlockPair(bEl: Element, aEl: Element, doc: Document): ProseDiffBlock {
  if (sameNormalizedHtml(bEl, aEl)) {
    return { changed: false, node: cloneNode(aEl, doc) };
  }
  const tag = aEl.tagName;
  if (tag === "TABLE") return diffTable(bEl, aEl, doc);
  if (tag === "PRE") return diffPre(bEl, aEl, doc);
  if (tag === "LI") return diffLi(bEl, aEl, doc);
  if (INLINE_LEAF_BLOCKS.has(tag)) {
    const out = doc.createElement(aEl.localName);
    const { fragment, changed } = diffInlineNodes(
      [...bEl.childNodes],
      [...aEl.childNodes],
      doc,
      PROSE_SENTENCE_BLOCKS.has(tag),
    );
    out.append(fragment);
    return { changed, node: out };
  }
  if (BLOCK_CONTAINERS.has(tag)) {
    const out = doc.createElement(aEl.localName);
    if (tag === "OL") {
      const start = aEl.getAttribute("start");
      if (start !== null) out.setAttribute("start", start);
    }
    const childBlocks = diffBlockList([...bEl.children], [...aEl.children], doc);
    let anyChanged = false;
    for (const block of childBlocks) {
      if (block.changed) anyChanged = true;
      out.append(block.node);
    }
    if (tag === "DETAILS" && (anyChanged || aEl.hasAttribute("open"))) {
      out.setAttribute("open", "");
    }
    return tag === "UL" || tag === "OL"
      ? { changed: anyChanged, node: out, items: childBlocks }
      : { changed: anyChanged, node: out };
  }
  // Fallback for replaced non-prose elements such as <picture> or <hr>.
  return replaceWholeBlock(bEl, aEl, doc);
}

function blockFingerprint(el: Element): string {
  const text = normText(el);
  if (text) return `${el.tagName}:${text}`;
  const img = el.tagName === "IMG" ? el : el.querySelector("img");
  if (img) {
    return `${el.tagName}:img:${img.getAttribute("src") ?? ""}:${img.getAttribute("alt") ?? ""}`;
  }
  return `${el.tagName}:${el.outerHTML.length}`;
}

function isContainerTag(tag: string): boolean {
  return tag === "TABLE" || tag === "UL" || tag === "OL" || tag === "DETAILS";
}

function diffBlockList(
  beforeNodes: readonly Element[],
  afterNodes: readonly Element[],
  doc: Document,
): ProseDiffBlock[] {
  const bKeys = beforeNodes.map(blockFingerprint);
  const aKeys = afterNodes.map(blockFingerprint);
  const changes = diffArrays(bKeys, aKeys, { maxEditLength: MAX_EDIT_LENGTH });
  if (!changes) {
    return [
      ...beforeNodes.map((el) => wrapWholeBlock(el, "del", doc)),
      ...afterNodes.map((el) => wrapWholeBlock(el, "ins", doc)),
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
        const bEl = beforeNodes[bi++]!;
        const aEl = afterNodes[ai++]!;
        out.push(
          sameNormalizedHtml(bEl, aEl)
            ? { changed: false, node: cloneNode(aEl, doc) }
            : diffBlockPair(bEl, aEl, doc),
        );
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
        const sameTag = bEl.tagName === aEl.tagName;
        const sim = sameTag ? wordSimilarity(normText(bEl), normText(aEl)) : 0;
        const soloPair = bSlice.length === 1 && aSlice.length === 1 && sameTag;
        if (sameTag && (soloPair || sim >= 0.25 || isContainerTag(bEl.tagName))) {
          out.push(diffBlockPair(bEl, aEl, doc));
          p++;
          q++;
          continue;
        }
        const nextA = aSlice[q + 1];
        const nextB = bSlice[p + 1];
        if (
          nextA &&
          bEl.tagName === nextA.tagName &&
          wordSimilarity(normText(bEl), normText(nextA)) >= 0.25
        ) {
          out.push(wrapWholeBlock(aSlice[q++]!, "ins", doc));
        } else if (
          nextB &&
          nextB.tagName === aEl.tagName &&
          wordSimilarity(normText(nextB), normText(aEl)) >= 0.25
        ) {
          out.push(wrapWholeBlock(bSlice[p++]!, "del", doc));
        } else {
          out.push(wrapWholeBlock(bSlice[p++]!, "del", doc));
          out.push(wrapWholeBlock(aSlice[q++]!, "ins", doc));
        }
      }
      while (p < bSlice.length) out.push(wrapWholeBlock(bSlice[p++]!, "del", doc));
      while (q < aSlice.length) out.push(wrapWholeBlock(aSlice[q++]!, "ins", doc));
    } else if (change.removed) {
      for (let k = 0; k < change.value.length; k++) {
        out.push(wrapWholeBlock(beforeNodes[bi++]!, "del", doc));
      }
    } else {
      for (let k = 0; k < change.value.length; k++) {
        out.push(wrapWholeBlock(afterNodes[ai++]!, "ins", doc));
      }
    }
  }
  return out;
}

/** Diff two sanitized rendered-Markdown fragments into top-level diffed blocks. */
export function diffProseFragments(
  before: DocumentFragment,
  after: DocumentFragment,
  doc: Document = document,
): ProseDiffResult {
  const beforeEls = [...before.children];
  const afterEls = [...after.children];
  const blocks = diffBlockList(beforeEls, afterEls, doc);
  let changedBlocks = 0;
  for (const block of blocks) if (block.changed) changedBlocks++;
  return {
    blocks,
    changedBlocks,
    unchangedBlocks: blocks.length - changedBlocks,
  };
}

function foldKeyHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** What the fold shows or hides: a top-level block, or an item of a top-level list, so
 * an unchanged list beside a change shows its nearest item rather than all of them. */
type FoldUnit = {
  readonly changed: boolean;
  readonly node: Element;
  readonly list?: { readonly element: Element; readonly index: number };
};

function foldUnits(blocks: readonly ProseDiffBlock[]): FoldUnit[] {
  const units: FoldUnit[] = [];
  for (const block of blocks) {
    const element = block.node;
    if (element.localName !== "ul" && element.localName !== "ol") {
      units.push(block);
      continue;
    }
    const items =
      block.items ?? [...element.children].map((node) => ({ changed: false, node }));
    items.forEach(({ changed, node }, index) =>
      units.push({ changed, node, list: { element, index } }),
    );
  }
  return units;
}

/** Append units in order, putting each run of one list's items in a copy of that list.
 * An ordered list's copy starts at its first item's number. */
function appendUnits(
  parent: ParentNode,
  units: readonly FoldUnit[],
  doc: Document,
): void {
  let source: Element | null = null;
  let copy: Element | null = null;
  for (const unit of units) {
    if (!unit.list) {
      parent.append(unit.node);
      source = null;
      continue;
    }
    if (!copy || unit.list.element !== source) {
      source = unit.list.element;
      copy = doc.createElement(source.localName);
      for (const { name, value } of source.attributes) copy.setAttribute(name, value);
      if (source.localName === "ol" && unit.list.index > 0) {
        const first = Number(source.getAttribute("start") ?? 1);
        copy.setAttribute("start", String(first + unit.list.index));
      }
      parent.append(copy);
    }
    copy.append(unit.node);
  }
}

/** Group unchanged runs away from changes into native `<details>` folds, keeping
 * `context` unchanged units beside every change and folding only runs of at least
 * `minFold` hidden units. Any fold whose `data-lf-fold-key` is in `openFoldKeys` starts
 * open so reader-expanded disclosures survive redraws. */
export function buildFoldedProseTree(
  blocks: readonly ProseDiffBlock[],
  doc: Document = document,
  context: number = 1,
  minFold: number = 3,
  openFoldKeys?: ReadonlySet<string>,
): DocumentFragment {
  const fragment = doc.createDocumentFragment();
  if (!blocks.length) return fragment;

  const hasChanges = blocks.some((block) => block.changed);
  if (!hasChanges) {
    for (const block of blocks) fragment.append(block.node);
    return fragment;
  }

  const units = foldUnits(blocks);
  const visible = new Array<boolean>(units.length).fill(false);
  for (let i = 0; i < units.length; i++) {
    if (!units[i]!.changed) continue;
    const start = Math.max(0, i - context);
    const end = Math.min(units.length - 1, i + context);
    for (let j = start; j <= end; j++) visible[j] = true;
  }

  const seenFoldKeys = new Map<string, number>();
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
    appendUnits(fragment, units.slice(shown, i), doc);
    const firstNode = units[i]!.node;
    const fp = blockFingerprint(firstNode);
    const baseKey = `${firstNode.tagName}:${fp.length}:${foldKeyHash(fp)}`;
    const seen = (seenFoldKeys.get(baseKey) ?? 0) + 1;
    seenFoldKeys.set(baseKey, seen);
    const foldKey = seen === 1 ? baseKey : `${baseKey}#${seen}`;

    const details = doc.createElement("details");
    details.className = "lf-prose-diff-fold";
    details.dataset.lfFoldKey = foldKey;
    if (openFoldKeys?.has(foldKey)) details.open = true;
    const summary = doc.createElement("summary");
    summary.className = "lf-prose-diff-fold-summary lf-disclosure-marker";
    summary.textContent = counted(count, "unchanged section");
    details.append(summary);
    const body = doc.createElement("div");
    body.className = "lf-prose-diff-fold-body";
    appendUnits(body, units.slice(i, j), doc);
    details.append(body);
    fragment.append(details);
    shown = i = j;
  }
  appendUnits(fragment, units.slice(shown), doc);
  return fragment;
}
