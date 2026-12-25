/// <reference path="../../browser/types/markdown-it-task-lists.ts" />
/**
 * Pure-JS passage reading and page word counting.
 *
 * Uses a single `parse5` parse walked once for arrival and once for all
 * content, sharing Leaf's canonical Markdown dialect with the browser runtime
 * (`browser/runtime/lib/markdown-dialect.ts`).
 */
import { Predicate } from "effect";
import MarkdownIt from "markdown-it";
import taskLists from "markdown-it-task-lists";
import * as parse5 from "parse5";
import kernelRegistry from "../../browser/runtime/kernel-registry.json";
import { createMarkdownDialect } from "../../browser/runtime/lib/markdown-dialect.ts";
import {
  type AuthoringElement,
  type AuthoringNode,
  HEADINGS,
  type HtmlElement,
  type HtmlNode,
  type LfElementRecord,
  SECTION_TAGS,
  type SourceDocument,
  VOID_TAGS,
  elementAttrs,
  isHtmlElement,
  isHtmlText,
  parseSourceDocument,
  preBody,
} from "./html";
import {
  type ComposedRegistry,
  type ElementDeclaration,
  NAME_ATTRIBUTE,
  type RegistryObject,
  bodyIsData,
  elementDeclaration,
  upgraded,
} from "./registry";

interface RegistryEntry {
  readonly content?: string | undefined;
  readonly inline?: boolean | undefined;
  readonly verbatim?: boolean | undefined;
  readonly owners?: ReadonlyArray<string> | undefined;
  readonly "retired-when"?: string | undefined;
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
const UNQUOTABLE: ReadonlySet<string> = new Set([
  "script",
  "style",
  "head",
  "textarea",
  "noscript",
]);

// A block shorter than a short sentence, such as a heading, a label or a table
// cell holding a value, is scanned rather than read, so its words count apart.
const SENTENCE_WORDS = 12;

/** What a picture reads as where its words stand in for it. */
const imageWords = (image: HtmlElement): string =>
  elementAttrs(image).alt?.trim() || "Image";

const renderedWords = (markup: string, imageAlt = false): string => {
  const read = (nodes: ReadonlyArray<HtmlNode>): string =>
    nodes
      .map((n) => {
        if (isHtmlText(n)) return n.value;
        if (!isHtmlElement(n)) return "";
        if (n.tagName === "br") return "\n";
        if (imageAlt && n.tagName === "img") return imageWords(n);
        return read(n.childNodes);
      })
      .join("");
  return read(parse5.parseFragment(markup).childNodes);
};

const md = createMarkdownDialect({
  Parser: MarkdownIt,
  taskLists,
  baseUrl: "https://page.invalid/",
  renderedWords,
});

const fileMd = createMarkdownDialect({
  Parser: MarkdownIt,
  taskLists,
  file: true,
  html: true,
  baseUrl: "https://page.invalid/",
  renderedWords,
});

const messageMd = (() => {
  const parser = createMarkdownDialect({
    Parser: MarkdownIt,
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

/** Parse block tokens in Leaf's Markdown dialect. */
export const parseMarkdownTokens = (text: string, html = false) =>
  (html ? messageMd : md).parse(text, {});

export const parseInlineMarkdown = (text: string) =>
  md.parseInline(text, {})[0]?.children ?? [];

/** The words a Markdown file's preview shows, collapsed. */
const fileWords = (text: string): string =>
  collapse(renderedWords(fileMd.render(text, {})));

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

const PY_WS_RE = /[\s\x1c-\x1f\x85]+/;

/**
 * Put `words` on one line, cut to fit `limit` characters as the browser cuts them
 * (`lib/words.ts`, `excerptWords`): at a word where one ends in the second half, ending
 * in `…`.
 */
export const fitted = (words: string, limit: number): string => {
  const line = words.split(PY_WS_RE).filter(Boolean).join(" ");
  if (line.length <= limit) return line;
  const kept = line.slice(0, limit - 1);
  const boundary = kept.lastIndexOf(" ");
  return `${boundary >= limit / 2 ? kept.slice(0, boundary) : kept}…`;
};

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

export interface Passages {
  readonly text: string;
  readonly owner: ReadonlyArray<ReadonlyArray<string>>;
  readonly fences: ReadonlySet<number>;
  readonly retired: ReadonlyMap<string, string>;
  readonly gone: ReadonlyMap<string, string>;
  readonly enclosing: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly breaks: ReadonlySet<number>;
  readonly spans: ReadonlyMap<string, readonly [number, number]>;
  readonly said: (identity: string) => string;
}

export interface PagePassagesOptions {
  readonly decided?: ReadonlyMap<string, string> | undefined;
  readonly rewrites?: ReadonlyMap<string, readonly [string, string]> | undefined;
  readonly popoversOpen?: boolean | undefined;
  /** Read each picture as its alt text, or "Image" where it has none. */
  readonly imageAlt?: boolean | undefined;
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

/** Read a `SourceDocument`'s passages, containment, fences, retired slots, and empty decided wrappers. */
export const pagePassages = (
  document: SourceDocument,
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
  const breaks = new Set<number>();
  const retired = new Map<string, string>();
  const gone = new Map<string, string>();
  const enclosing = new Map<string, ReadonlyArray<string>>();
  const bearing = new Set<string>();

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
    if (
      last !== undefined &&
      (brk ||
        space ||
        COLLAPSE.has(data[0]!) ||
        (!context.prose &&
          context.node !== last.node &&
          !CLOSING.has(words[0]!) &&
          !OPENING.has(runs[runs.length - 1]!.slice(-1))))
    ) {
      words = ` ${words}`;
    }
    runs.push(words);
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
      if (tag === "img" && options?.imageAlt === true && parent?.readsText === true) {
        write(imageWords(node), parent);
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
    const fenced =
      opaque || Boolean(parent?.opaque) || editable !== Boolean(parent?.editable);
    if (fenced) fences.add(owner.length);

    const parentId = parent?.wid;
    let retiredBy = parent?.retiredBy;
    if (
      retiredBy === undefined &&
      entry["retired-when"] !== undefined &&
      parentId !== undefined &&
      decided.get(parentId) === entry["retired-when"]
    ) {
      retiredBy = parentId;
    }
    if (retiredBy !== undefined && wid !== undefined) retired.set(wid, retiredBy);

    const silenced =
      Boolean(parent?.silenced) ||
      retiredBy !== undefined ||
      UNQUOTABLE.has(tag) ||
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
    const withheld =
      (Boolean(parent?.withheld) && !member) ||
      (opaque && bodyIsData(entry as Pick<ElementDeclaration, "content">));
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
    for (const child of children) visit(child, context);

    if (fenced) fences.add(owner.length);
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
    retired,
    gone,
    enclosing,
    breaks,
    spans: finalSpans,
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
type NameableChild = AuthoringNode | HtmlNode;

const isNameableElement = (node: NameableChild | NameableNode): node is NameableNode =>
  typeof node !== "string" &&
  (("tag" in node && typeof node.tag === "string") ||
    ("tagName" in node && typeof node.tagName === "string"));

const isTextChild = (
  node: NameableChild | NameableNode,
): node is HtmlNode & { readonly value: string } =>
  typeof node !== "string" && "nodeName" in node && node.nodeName === "#text";

const nodeTag = (node: NameableNode): string =>
  "tagName" in node ? node.tagName : node.tag;

const nodeAttrs = (node: NameableNode): Readonly<Record<string, string>> =>
  "tagName" in node ? elementAttrs(node) : node.attrs;

const nodeChildren = (node: NameableNode): ReadonlyArray<NameableChild> => {
  if ("tagName" in node) return node.childNodes;
  if ("content" in node) return node.content;
  return [];
};

const isBlankChild = (node: NameableChild): boolean => {
  if (typeof node === "string") return node.trim().length === 0;
  if (isTextChild(node)) return node.value.trim().length === 0;
  return !isNameableElement(node);
};

const nameText = (node: NameableChild | NameableNode, root = true): string => {
  if (typeof node === "string") return node;
  if (isTextChild(node)) return node.value;
  if (!isNameableElement(node)) return "";
  const attrs = nodeAttrs(node);
  if (
    !root &&
    (Object.hasOwn(attrs, "popover") ||
      (attrs.class ?? "").split(/\s+/).includes("lf-tag"))
  ) {
    return "";
  }
  return nodeChildren(node)
    .map((child) => nameText(child, false))
    .join("");
};

const captionNode = (node: NameableNode, group = false): NameableNode | undefined => {
  const tag = nodeTag(node);
  const children = nodeChildren(node);
  const elements: Array<NameableNode> = [];
  for (const child of children) {
    if (isNameableElement(child)) elements.push(child);
  }
  if (tag === "details") return elements.find((child) => nodeTag(child) === "summary");
  if (tag === "hgroup") return elements.find((child) => HEADINGS.has(nodeTag(child)));
  if (!group && !SECTION_TAGS.has(tag)) return undefined;
  const first = children.find((child) => !isBlankChild(child));
  if (first === undefined || !isNameableElement(first)) return undefined;
  if (nodeTag(first) === "hgroup") return captionNode(first);
  return HEADINGS.has(nodeTag(first)) ? first : undefined;
};

/** Author-facing element name, matching `browser/runtime/readings/passages.js:addressableName`. */
export const elementName = (
  node: NameableNode,
  registry: ComposedRegistry | RegistryObject,
): string => {
  const tag = nodeTag(node);
  const entry = elementDeclaration(registry, tag);
  if (entry !== undefined) {
    const label = (nodeAttrs(node)[NAME_ATTRIBUTE] ?? "").trim();
    if (label.length > 0) return label;
    if (entry["reading-role"] !== "group") return "";
    const caption = captionNode(node, true);
    return caption !== undefined ? collapse(nameText(caption)) : "";
  }
  const caption = captionNode(node);
  return caption !== undefined ? collapse(nameText(caption)) : "";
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
export const countPageWords = (markup: string, registry: PageRegistryMap) => {
  const tree = parse5.parse(markup, { scriptingEnabled: true });

  const read = (arrival: boolean): readonly [number, number] => {
    const blocks: Array<string> = [""];
    const popovers: Array<readonly [HtmlElement, boolean]> = [];
    let last: WalkContext | undefined;
    let space = false;
    let brk = false;

    const write = (data: string, c: WalkContext): void => {
      if (last !== undefined && c.block !== last.block) brk = true;
      const words = data.replace(COLLAPSE_RE, " ").replace(/^ +| +$/g, "");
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
          (space ||
            COLLAPSE.has(data[0]!) ||
            (!c.prose &&
              c.node !== last.node &&
              !CLOSING.has(words[0]!) &&
              !OPENING.has(cur[cur.length - 1]!)))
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
            entryFor(registry, parent.node.tagName).content === "markdown"
              ? renderedWords(renderMarkdownBody(node.value))
              : node.value,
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
      const data = entry.content === "data" || entry.content === "markdown";
      const member =
        parent !== undefined &&
        Array.isArray(entry.owners) &&
        entry.owners.includes(parent.node.tagName) &&
        (entry.content ?? "markup") === "markup";
      const upgraded =
        registry.$modules !== undefined && Object.hasOwn(registry.$modules, tag);

      const c: WalkContext = {
        node,
        block: parent && (JOINS.has(tag) || entry.inline) ? parent.block : node,
        prose: BLOCKS.has(tag) || Boolean(parent?.prose),
        silenced:
          Boolean(parent?.silenced) ||
          UNQUOTABLE.has(tag) ||
          (attrs.class ?? "").split(/\s+/).includes("lf-ui"),
        withheld:
          (Boolean(parent?.withheld) && !member) ||
          (upgraded && !entry.verbatim && data),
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
      "A widget that hides content, such as a view holder's other tabs, counts it as shown.",
    ],
  };
};

/** The words a message shows, collapsed, with the `html` an agent's may hold read as markup. */
export const messageWords = (text: string, html: boolean): string =>
  pagePassages(
    parseSourceDocument(html ? messageMarkup(text) : renderMarkdownBody(text), {
      fragment: true,
    }),
    {},
    { imageAlt: true },
  ).text;
