/// <reference path="../../browser/types/markdown-it-task-lists.ts" />
/**
 * Pure-JS passage reading and page word counting.
 *
 * Uses a single `parse5` parse walked once for arrival and once for all
 * content, sharing Leaf's canonical Markdown dialect with the browser runtime
 * (`browser/runtime/shared/markdown-dialect.ts`).
 */
import { Predicate } from "effect";
import { FAILSAFE_SCHEMA, load } from "js-yaml";
import MarkdownIt from "markdown-it";
import cjkFriendly from "markdown-it-cjk-friendly";
import taskLists from "markdown-it-task-lists";
import * as parse5 from "parse5";
import kernelRegistry from "../../browser/runtime/kernel-registry.json";
import {
  bodyIsData,
  hasFormulaClass,
} from "../../browser/runtime/shared/declared-fact";
import { openingTitle } from "../../browser/runtime/lib/element-title";
import { titleWords } from "../../browser/runtime/shared/element-title";
import { createMarkdownDialect } from "../../browser/runtime/shared/markdown-dialect.ts";
import { retiredSlot } from "../../browser/runtime/shared/suggestion";
import {
  type AuthoringElement,
  type HtmlElement,
  type HtmlNode,
  type LfElementRecord,
  type SourceDocument,
  VOID_TAGS,
  elementAttrs,
  htmlElements,
  isHtmlElement,
  isHtmlText,
  preBody,
} from "./html";
import {
  type ComposedRegistry,
  type ElementDeclaration,
  NAME_ATTRIBUTE,
  type RegistryObject,
  elementDeclaration,
  upgraded,
} from "./registry";

interface RegistryEntry {
  readonly content?: string | undefined;
  readonly inline?: boolean | undefined;
  readonly verbatim?: boolean | undefined;
  readonly owners?: ReadonlyArray<string> | undefined;
}

export interface PageRegistryMap {
  readonly $modules?: Readonly<Record<string, string>> | undefined;
  readonly [key: string]: unknown;
}

const SPEC = kernelRegistry.$passages;
const COLLAPSE: ReadonlySet<string> = new Set(SPEC.collapse);
const JOINS: ReadonlySet<string> = new Set(SPEC.phrasing);
const BLOCKS: ReadonlySet<string> = new Set(SPEC.blocks);
const CLOSING: ReadonlySet<string> = new Set(SPEC.closing);
const OPENING: ReadonlySet<string> = new Set(SPEC.opening);
export const COLLAPSE_RE = new RegExp(
  `[${[...COLLAPSE]
    .sort()
    .join("")
    .replace(/[\\\]^/-]/g, "\\$&")}]+`,
  "g",
);
const SILENT: ReadonlySet<string> = new Set(SPEC.silent);

// A block shorter than a short sentence, such as a heading, a label or a table
// cell holding a value, is scanned rather than read, so its words count apart.
const SENTENCE_WORDS = 12;

const renderedWords = (markup: string, imageAlt = false): string => {
  const read = (nodes: ReadonlyArray<HtmlNode>): string =>
    nodes
      .map((n) => {
        if (isHtmlText(n)) return n.value;
        if (!isHtmlElement(n)) return "";
        if (n.tagName === "br") return "\n";
        if (imageAlt && n.tagName === "img") {
          const alt = elementAttrs(n).alt?.trim() ?? "";
          return alt || "Image";
        }
        return read(n.childNodes);
      })
      .join("");
  return read(parse5.parseFragment(markup).childNodes);
};

const md = createMarkdownDialect({
  Parser: MarkdownIt,
  cjkFriendly,
  taskLists,
  baseUrl: "https://page.invalid/",
  renderedWords,
});

const fileMd = createMarkdownDialect({
  Parser: MarkdownIt,
  cjkFriendly,
  taskLists,
  file: { FAILSAFE_SCHEMA, load },
  baseUrl: "https://page.invalid/",
  renderedWords,
});

const messageMd = (() => {
  const parser = createMarkdownDialect({
    Parser: MarkdownIt,
    cjkFriendly,
    taskLists,
    html: true,
    baseUrl: "https://page.invalid/",
    renderedWords,
  });
  // `blank_lines` stamps browser layout markers (`data-lf-gap`, `data-lf-trail`);
  // authored message markup must not wear reserved `data-lf-*` runtime markers.
  parser.core.ruler.disable(["blank_lines"]);
  parser.core.ruler.before("github-task-lists", "raw_html", (state) => {
    const env = state.env as { rawHtml?: boolean };
    env.rawHtml = state.tokens.some(
      (token) =>
        token.type === "html_block" ||
        (token.children !== null &&
          token.children.some((child) => child.type === "html_inline")),
    );
  });
  return parser;
})();

/**
 * How many times the data `value` holds the collapsed `words`, each text in it read as
 * written or as a Markdown file shows it, whichever holds more, since a document draws
 * its text as either.
 */
export const valueCopies = (value: unknown, words: string): number => {
  if (Predicate.isString(value)) {
    const times = (text: string) => text.split(words).length - 1;
    return Math.max(times(collapse(value)), times(fileWords(value)));
  }
  return Predicate.isObject(value) || Array.isArray(value)
    ? Object.values(value).reduce<number>(
        (total, held) => total + valueCopies(held, words),
        0,
      )
    : 0;
};

export const JOINS_WORDS_TAGS: ReadonlySet<string> = JOINS;

/** Render a Leaf Markdown body through the shared dialect (HTML string). */
export const renderMarkdownBody = (source: string): string => md.render(source, {});

/** Render an agent message's Markdown with raw HTML kept. */
export const messageMarkup = (text: string): string => messageMd.render(text, {});

const formulaIn = (root: HtmlNode): boolean =>
  htmlElements(root, { enterTemplates: true }).some(
    (el) => el.tagName === "code" && hasFormulaClass(elementAttrs(el)["class"]),
  );

/** Whether Markdown `text` holds a formula, read as a body, a message or a file. */
const markdownFormula = (text: string): boolean =>
  // Only a code span, a fence or a tag makes one.
  /[`~<]/.test(text) &&
  [md, messageMd, fileMd].some((dialect) =>
    formulaIn(parse5.parseFragment(dialect.render(text, {}))),
  );

const valueFormula = (value: unknown): boolean =>
  Predicate.isString(value)
    ? markdownFormula(value)
    : (Predicate.isObject(value) || Array.isArray(value)) &&
      Object.values(value).some(valueFormula);

/** Whether `document` writes a formula in its markup or in a widget's body, or `state`
 *  in any of its words. Only a widget knows whether it draws its words as Markdown, so
 *  each counts as if it does. */
export const writesFormula = (
  document: SourceDocument,
  registry: ComposedRegistry,
  state: unknown,
): boolean =>
  formulaIn(document.tree) ||
  htmlElements(document.tree, { enterTemplates: true }).some(
    (el) =>
      bodyIsData(entryFor(registry, el.tagName)) && markdownFormula(preBody(el) ?? ""),
  ) ||
  valueFormula(state);

/** Parse block tokens in Leaf's Markdown dialect. */
export const parseMarkdownTokens = (text: string, html = false) =>
  (html ? messageMd : md).parse(text, {});

export const parseInlineMarkdown = (text: string) =>
  md.parseInline(text, {})[0]?.children ?? [];

/** The words a Markdown file's preview shows, collapsed. */
const fileWords = (text: string): string =>
  collapse(renderedWords(fileMd.render(text, {})));

/** The words a message shows, collapsed, with a picture as its alt text. */
export const messageWords = (text: string): string =>
  collapse(renderedWords(messageMarkup(text), true));

/** Render an agent message's Markdown with raw HTML kept when it holds raw HTML, else `""`. */
export const drawnMarkup = (text: string): string => {
  if (!text.includes("<")) return "";
  const env: { rawHtml?: boolean } = {};
  const tokens = messageMd.parse(text, env);
  return env.rawHtml === true
    ? messageMd.renderer.render(tokens, messageMd.options, env)
    : "";
};

/** Collapse every `$passages.collapse` run to one space and trim spaces. */
export const collapse = (text: string): string =>
  text.replace(COLLAPSE_RE, " ").replace(/^ +| +$/g, "");

const mdNodes = (source: string): ReadonlyArray<HtmlNode> =>
  parse5.parseFragment(renderMarkdownBody(source)).childNodes;

const shownWords = (words: string, entry: RegistryEntry): string =>
  entry.content === "markdown" ? renderedWords(renderMarkdownBody(words)) : words;

const hasAttr = (el: HtmlElement, name: string): boolean =>
  el.attrs.some((a) => a.name === name);

const entryFor = (
  registry: ComposedRegistry | PageRegistryMap | RegistryObject,
  tag: string,
): RegistryEntry => {
  if (!Object.hasOwn(registry, tag)) return {};
  const value = registry[tag];
  return Predicate.isObject(value) ? (value as RegistryEntry) : {};
};

/** A text block (`$passages.blocks`) that says anything, or another element that stands
 *  apart from the words around it and holds some itself, as a card or a widget can. */
export interface PassageBlock {
  readonly tag: string;
  /** The nearest authored id, the block's own where it has one. */
  readonly id: string | null;
  readonly named: boolean;
  /** The words that stand in no block inside it. */
  readonly words: string;
  /** On a text block, all it says, as the browser's `says` reads the element. */
  readonly says: string;
}

/** A block's element and the span of its words in the reading. */
export interface PassagePlace {
  readonly node: HtmlElement;
  readonly start: number;
  readonly end: number;
}

export interface Passages {
  readonly text: string;
  readonly owner: ReadonlyArray<ReadonlyArray<string>>;
  /** Where the words kept beside a quote stop. */
  readonly fences: ReadonlySet<number>;
  /** The fences no quote crosses. */
  readonly walls: ReadonlySet<number>;
  readonly retired: ReadonlyMap<string, string>;
  readonly gone: ReadonlyMap<string, string>;
  readonly enclosing: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly breaks: ReadonlySet<number>;
  /** Where each run of words starts, such as an inline element's, flush or not. */
  readonly edges: ReadonlySet<number>;
  readonly spans: ReadonlyMap<string, readonly [number, number]>;
  /** Top-level closed `<details>` body spans (excluding `<summary>`), in document order. */
  readonly closedDetails: ReadonlyArray<readonly [number, number]>;
  /** The page's blocks in reading order, one before those inside it. */
  readonly blocks: ReadonlyArray<PassageBlock>;
  /** The elements those blocks are, and any other that stands apart, in the same order. */
  readonly places: ReadonlyArray<PassagePlace>;
  readonly said: (identity: string) => string;
}

export interface PagePassagesOptions {
  readonly decided?: ReadonlyMap<string, string> | undefined;
  readonly rewrites?: ReadonlyMap<string, readonly [string, string]> | undefined;
  readonly popoversOpen?: boolean | undefined;
}

interface PassageContext {
  readonly node: HtmlElement;
  readonly wid: string | undefined;
  readonly ids: ReadonlyArray<string>;
  readonly block: HtmlElement;
  readonly prose: boolean;
  readonly opaque: boolean;
  readonly editable: boolean;
  readonly retiredBy: string | undefined;
  readonly silenced: boolean;
  readonly popover: boolean;
  readonly withheld: boolean;
  readonly readsText: boolean;
}

const EMPTY_STRING_MAP: ReadonlyMap<string, string> = new Map();
const EMPTY_REWRITES_MAP: ReadonlyMap<string, readonly [string, string]> = new Map();

const needsWordSpace = (
  data: string,
  words: string,
  previousChar: string,
  space: boolean,
  prose: boolean,
  sameNode: boolean,
): boolean =>
  space ||
  COLLAPSE.has(data[0]!) ||
  (!prose && !sameNode && !CLOSING.has(words[0]!) && !OPENING.has(previousChar));

/** Read a `SourceDocument`'s passages, containment, fences, retired slots, and empty decided wrappers. */
export const pagePassages = (
  document: Pick<SourceDocument, "tree">,
  registry: ComposedRegistry | RegistryObject = {},
  options?: PagePassagesOptions,
): Passages => {
  const decided = options?.decided ?? EMPTY_STRING_MAP;
  const rewrites = options?.rewrites ?? EMPTY_REWRITES_MAP;
  const popoversOpen = options?.popoversOpen ?? false;

  const runs: Array<string> = [];
  const owner: Array<ReadonlyArray<string>> = [];
  const spans = new Map<string, [number, number]>();
  const fences = new Set<number>();
  const walls = new Set<number>();
  const breaks = new Set<number>();
  const edges = new Set<number>();
  const retired = new Map<string, string>();
  const gone = new Map<string, string>();
  const enclosing = new Map<string, ReadonlyArray<string>>();
  const bearing = new Set<string>();
  const closedDetails: Array<readonly [number, number]> = [];
  const blocks: Array<{
    readonly context: PassageContext;
    readonly start: number;
    end: number;
  }> = [];
  const ownRuns = new Map<HtmlElement, Array<string>>();
  let inClosedDetails = false;

  let last: PassageContext | undefined;
  let space = false;
  let brk = false;

  const write = (data: string, context: PassageContext): void => {
    if (data.trim().length > 0) {
      for (const id of context.ids) bearing.add(id);
    }
    if (last !== undefined && context.block !== last.block) {
      brk = true;
    }
    let words = collapse(data);
    if (words.length === 0) {
      if (data.length > 0) space = true;
      return;
    }
    const start = owner.length;
    if (brk) breaks.add(start);
    edges.add(start);
    if (
      last !== undefined &&
      (brk ||
        needsWordSpace(
          data,
          words,
          runs[runs.length - 1]!.slice(-1),
          space,
          context.prose,
          context.node === last.node,
        ))
    ) {
      words = ` ${words}`;
    }
    runs.push(words);
    const own = ownRuns.get(context.block);
    if (own === undefined) ownRuns.set(context.block, [words]);
    else if (brk) own.push(words);
    else own[own.length - 1] += words;
    for (let i = 0; i < words.length; i++) owner.push(context.ids);
    const end = owner.length;
    for (const wid of context.ids) {
      const existing = spans.get(wid);
      if (existing === undefined) spans.set(wid, [start, end]);
      else existing[1] = end;
    }
    last = context;
    space = COLLAPSE.has(data[data.length - 1]!);
    brk = false;
  };

  const visit = (node: HtmlNode, parent?: PassageContext): void => {
    if (isHtmlText(node)) {
      if (parent !== undefined && parent.readsText) {
        write(shownWords(node.value, entryFor(registry, parent.node.tagName)), parent);
      }
      return;
    }
    if (!isHtmlElement(node)) return;

    const tag = node.tagName;
    const attrs = elementAttrs(node);
    const wid = attrs.id && attrs.id.length > 0 ? attrs.id : undefined;
    let ids = parent !== undefined ? parent.ids : [];
    if (wid !== undefined) {
      ids = [...ids, wid];
      enclosing.set(wid, ids);
    }

    if (VOID_TAGS.has(tag)) {
      if (tag === "br" && parent !== undefined && parent.readsText) {
        write(" ", parent);
      }
      for (const child of node.childNodes) visit(child, parent);
      return;
    }

    const entry = entryFor(registry, tag);
    const joins =
      (JOINS.has(tag) || entry.inline === true) && !Object.hasOwn(attrs, "popover");
    const opaque = upgraded(registry, tag) && entry.verbatim !== true;
    let editable = Boolean(parent?.editable);
    if (Object.hasOwn(attrs, "contenteditable")) {
      const val = (attrs.contenteditable ?? "").toLowerCase();
      if (val === "" || val === "true" || val === "plaintext-only") editable = true;
      else if (val === "false") editable = false;
    }
    // Words on either side of a data body have what its module draws between them.
    const data = opaque && bodyIsData(entry as Pick<ElementDeclaration, "content">);
    const walled = data || editable !== Boolean(parent?.editable);
    const fenced = walled || opaque || Boolean(parent?.opaque);
    if (fenced) fences.add(owner.length);
    if (walled) walls.add(owner.length);

    const parentId = parent?.wid;
    let retiredBy = parent?.retiredBy;
    if (
      retiredBy === undefined &&
      parentId !== undefined &&
      retiredSlot(decided.get(parentId)) === tag
    ) {
      retiredBy = parentId;
    }
    if (retiredBy !== undefined && wid !== undefined) retired.set(wid, retiredBy);

    const silenced =
      Boolean(parent?.silenced) ||
      retiredBy !== undefined ||
      SILENT.has(tag) ||
      (attrs.class ?? "").split(/\s+/).includes("lf-ui");
    if (parent !== undefined && !silenced && parentId !== undefined) {
      bearing.add(parentId);
    }
    const popover =
      Boolean(parent?.popover) || (Object.hasOwn(attrs, "popover") && !popoversOpen);
    const member =
      parent !== undefined &&
      Array.isArray(entry.owners) &&
      entry.owners.includes(parent.node.tagName) &&
      entry.content === "markup";
    const withheld = data || (Boolean(parent?.withheld) && !member);
    const sub =
      !silenced && !popover && wid !== undefined ? rewrites.get(wid) : undefined;

    let context: PassageContext = {
      node,
      wid,
      ids,
      block: parent !== undefined && joins ? parent.block : node,
      prose: BLOCKS.has(tag) || Boolean(parent?.prose),
      opaque,
      editable,
      retiredBy,
      silenced,
      popover,
      withheld,
      readsText: sub !== undefined || !(silenced || popover || withheld),
    };

    const block =
      context.block === node ? { context, start: owner.length, end: 0 } : undefined;
    if (block !== undefined) blocks.push(block);

    const markdown = entry.content === "markdown";
    if (sub !== undefined) {
      const [, words] = sub;
      if (markdown) {
        for (const child of mdNodes(words)) visit(child, context);
      } else {
        write(words, context);
      }
      context = { ...context, silenced: true, readsText: false };
    }

    const body = markdown ? preBody(node) : undefined;
    const children: ReadonlyArray<HtmlNode> =
      body !== undefined ? mdNodes(body) : node.childNodes;
    if (tag === "details" && !hasAttr(node, "open") && !inClosedDetails) {
      const summary = children.find(
        (child) => isHtmlElement(child) && child.tagName === "summary",
      );
      let bodyStart = owner.length;
      inClosedDetails = true;
      for (const child of children) {
        visit(child, context);
        if (child === summary) bodyStart = owner.length;
      }
      inClosedDetails = false;
      if (owner.length > bodyStart) closedDetails.push([bodyStart, owner.length]);
    } else {
      for (const child of children) visit(child, context);
    }
    if (block !== undefined) block.end = owner.length;

    if (fenced) fences.add(owner.length);
    if (walled) walls.add(owner.length);
    if (
      wid !== undefined &&
      decided.has(wid) &&
      context.readsText &&
      !bearing.has(wid)
    ) {
      gone.set(wid, decided.get(wid)!);
    }
  };

  for (const child of document.tree.childNodes) visit(child);

  const text = runs.join("");
  const finalSpans = new Map<string, readonly [number, number]>();
  for (const [wid, [lo, hi]] of spans) finalSpans.set(wid, [lo, hi]);

  return {
    text,
    owner,
    fences,
    walls,
    retired,
    gone,
    enclosing,
    breaks,
    edges,
    spans: finalSpans,
    closedDetails,
    places: blocks.map(({ context, start, end }) => ({
      node: context.node,
      start,
      end,
    })),
    get blocks() {
      return blocks.flatMap(({ context: { node, wid, ids }, start, end }) => {
        const words = (ownRuns.get(node) ?? []).map((run) => run.trim()).join("\n");
        const says = BLOCKS.has(node.tagName) ? text.slice(start, end).trim() : words;
        const id = ids.at(-1) ?? null;
        return says
          ? { tag: node.tagName, id, named: wid !== undefined, words, says }
          : [];
      });
    },
    said: (identity: string): string => {
      const span = finalSpans.get(identity);
      return span === undefined ? "" : text.slice(span[0], span[1]).trim();
    },
  };
};

export interface Spoken {
  readonly words: string;
  readonly within: ReadonlyArray<string>;
}

export const EMPTY_SPOKEN: Spoken = { words: "", within: [] };

export const enclosingOf = (
  spoken: ReadonlyMap<string, Spoken>,
): Map<string, ReadonlyArray<string>> => {
  const out = new Map<string, ReadonlyArray<string>>();
  for (const [wid, said] of spoken) out.set(wid, said.within);
  return out;
};

/** Where every id sits in `document` with no vocabulary loaded. */
export const enclosingIds = (
  document: SourceDocument,
): ReadonlyMap<string, ReadonlyArray<string>> => pagePassages(document, {}).enclosing;

// --- Element naming ---

export type NameableNode = AuthoringElement | HtmlElement | LfElementRecord;

const MARKUP = {
  tagOf: (node: NameableNode): string => ("tagName" in node ? node.tagName : node.tag),
  attrsOf: (node: NameableNode): Readonly<Record<string, string>> =>
    "tagName" in node ? elementAttrs(node) : node.attrs,
  childrenOf: (node: NameableNode): ReadonlyArray<NameableNode | string> => {
    if ("tagName" in node)
      return node.childNodes.flatMap((child): ReadonlyArray<HtmlElement | string> =>
        isHtmlText(child) ? [child.value] : isHtmlElement(child) ? [child] : [],
      );
    return "content" in node ? node.content : [];
  },
  silent: SILENT,
};

/** Author-facing element name, matching `addressableName` in
 * `browser/runtime/readings/addressable-names.ts`. */
export const elementName = (
  node: NameableNode,
  registry: ComposedRegistry | RegistryObject,
): string => {
  const entry = elementDeclaration(registry, MARKUP.tagOf(node));
  if (entry !== undefined) {
    const label = (MARKUP.attrsOf(node)[NAME_ATTRIBUTE] ?? "").trim();
    if (label.length > 0) return label;
    if (entry["reading-role"] !== "group") return "";
  }
  const title = openingTitle(MARKUP, node, entry !== undefined);
  return title !== null ? collapse(titleWords(MARKUP, title)) : "";
};

interface WalkContext {
  readonly node: HtmlElement;
  readonly block: HtmlElement;
  readonly prose: boolean;
  readonly silenced: boolean;
  readonly withheld: boolean;
  readonly registered: boolean;
}

/**
 * Count prose words (`shown` on arrival, `collapsed` in closed `<details>`,
 * `[hidden]`, or `[popover]`) and `scanned` words in shorter blocks.
 */
export const countPageWords = (document: SourceDocument, registry: PageRegistryMap) => {
  const { tree } = document;

  const read = (arrival: boolean): readonly [number, number] => {
    const blocks: Array<string> = [""];
    const popovers: Array<readonly [HtmlElement, boolean]> = [];
    let last: WalkContext | undefined;
    let space = false;
    let brk = false;

    const write = (data: string, c: WalkContext): void => {
      if (last !== undefined && c.block !== last.block) brk = true;
      const words = collapse(data);
      if (!words) {
        if (data.length > 0) space = true;
        return;
      }
      const cur = blocks[blocks.length - 1]!;
      if (last !== undefined && brk) {
        blocks.push(words);
      } else {
        const sep =
          last !== undefined &&
          needsWordSpace(
            data,
            words,
            cur.slice(-1),
            space,
            c.prose,
            c.node === last.node,
          )
            ? " "
            : "";
        blocks[blocks.length - 1] = cur + sep + words;
      }
      last = c;
      space = COLLAPSE.has(data[data.length - 1]!);
      brk = false;
    };

    const visit = (
      node: HtmlNode,
      parent?: WalkContext,
      moved = false,
      wasRegistered = false,
    ): void => {
      if (isHtmlText(node)) {
        if (parent && !parent.silenced && !parent.withheld) {
          write(
            shownWords(node.value, entryFor(registry, parent.node.tagName)),
            parent,
          );
        }
        return;
      }
      if (!isHtmlElement(node)) return;
      const tag = node.tagName;
      if (tag === "br") {
        if (parent && !parent.silenced && !parent.withheld) write(" ", parent);
        return;
      }
      const inRegistered = wasRegistered || Boolean(parent?.registered);
      if (tag === "pre" && !inRegistered) return;
      if (hasAttr(node, "popover") && !moved) {
        if (!arrival) popovers.push([node, inRegistered]);
        return;
      }
      if (arrival && hasAttr(node, "hidden")) return;

      const entry = entryFor(registry, tag);
      const attrs = elementAttrs(node);
      const data = bodyIsData(entry as Pick<ElementDeclaration, "content">);
      const member =
        parent !== undefined &&
        Array.isArray(entry.owners) &&
        entry.owners.includes(parent.node.tagName) &&
        (entry.content ?? "markup") === "markup";

      const c: WalkContext = {
        node,
        block: parent && (JOINS.has(tag) || entry.inline) ? parent.block : node,
        prose: BLOCKS.has(tag) || Boolean(parent?.prose),
        silenced:
          Boolean(parent?.silenced) ||
          SILENT.has(tag) ||
          (attrs.class ?? "").split(/\s+/).includes("lf-ui"),
        withheld:
          (Boolean(parent?.withheld) && !member) ||
          (upgraded(registry, tag) && !entry.verbatim && data),
        registered: inRegistered || Object.hasOwn(registry, tag),
      };

      const body = entry.content === "markdown" ? preBody(node) : undefined;
      let kids: ReadonlyArray<HtmlNode> =
        body !== undefined ? mdNodes(body) : node.childNodes;
      if (arrival && tag === "details" && !hasAttr(node, "open")) {
        kids = kids.filter((k) => isHtmlElement(k) && k.tagName === "summary");
      }
      for (const k of kids) visit(k, c);
    };

    for (const n of tree.childNodes) visit(n);
    // `popovers` grows while visiting nested popovers.
    for (const [p, reg] of popovers) visit(p, undefined, true, reg);

    let prose = 0;
    let total = 0;
    for (const b of blocks) {
      const n = b.split(/\s+/).filter(Boolean).length;
      total += n;
      if (n >= SENTENCE_WORDS) prose += n;
    }
    return [prose, total - prose];
  };

  const [shown, scanned] = read(true);
  const [allRead] = read(false);
  return {
    shown,
    collapsed: allRead - shown,
    scanned,
    coverage: [
      `shown and collapsed count words in blocks of ${SENTENCE_WORDS} or more, such as paragraphs and table cells or list items that hold sentences; scanned counts the words shown on arrival in shorter blocks, such as headings, labels and short cells.`,
      "Code in a <pre> isn't counted, nor are a widget's drawn labels and data notation.",
      "A widget that hides content, such as a view switcher's other tabs, counts it as shown.",
    ],
  };
};
