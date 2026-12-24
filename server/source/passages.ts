/// <reference path="../../browser/types/markdown-it-task-lists.ts" />
/**
 * Pure-JS passage reading, Leaf Markdown dialect, element naming, and page word
 * counting (`src/leaf/source/passages.py`,
 * `src/leaf/serving/page_inspection.py:_words`).
 *
 * Uses `parse5` and `markdown-it` + `markdown-it-task-lists` with the exact
 * Leaf dialect rules shared with `browser/runtime/lib/markdown.ts`.
 */
import { Predicate } from "effect";
import MarkdownIt from "markdown-it";
import taskLists from "markdown-it-task-lists";
import * as parse5 from "parse5";
import kernelRegistry from "../../browser/runtime/kernel-registry.json";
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
  preBody,
} from "./html";
import {
  NAME_ATTRIBUTE,
  type RegistryObject,
  bodyIsData,
  isElementName,
  upgraded,
} from "./registry";

interface RegistryEntry {
  readonly content?: string | undefined;
  readonly inline?: boolean | undefined;
  readonly verbatim?: boolean | undefined;
  readonly owners?: ReadonlyArray<string> | undefined;
  readonly "retired-when"?: string | undefined;
  readonly "reading-role"?: string | undefined;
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
const COLLAPSE_RE = new RegExp(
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
const LINE_MARK_RE = /^(?:(?:[-+*]|[0-9]{1,9}[.)])(?=[ \t]|$)|#{1,6}$)/;

// A block shorter than a short sentence, such as a heading, a label or a table
// cell holding a value, is scanned rather than read, so its words count apart.
const SENTENCE_WORDS = 12;

const DIV_CONTEXT = parse5.defaultTreeAdapter.createElement(
  "div",
  "http://www.w3.org/1999/xhtml" as unknown as parse5.html.NS,
  [],
);

const ALLOWED_SCHEMES: ReadonlySet<string> = new Set(["http:", "https:", "mailto:"]);

const isSafeUrl = (raw: string | number | null | undefined): boolean => {
  const value = raw === null || raw === undefined ? "" : String(raw).trim();
  if (value.length === 0 || value.startsWith("#")) return true;
  const parsed = URL.parse(value, "https://page.invalid");
  return parsed !== null && ALLOWED_SCHEMES.has(parsed.protocol);
};

const parseRenderedFragment = (markup: string): ReadonlyArray<HtmlNode> =>
  parse5.parseFragment(DIV_CONTEXT, markup, {}).childNodes;

const renderedWords = (markup: string, imageAlt = false): string => {
  const parts: Array<string> = [];
  const walk = (nodes: ReadonlyArray<HtmlNode>): void => {
    for (const node of nodes) {
      if (isHtmlText(node)) {
        parts.push(node.value);
      } else if (isHtmlElement(node)) {
        if (imageAlt && node.tagName === "img") {
          const alt = node.attrs.find((a) => a.name === "alt")?.value ?? "";
          parts.push(alt);
        }
        walk(node.childNodes);
      }
    }
  };
  walk(parseRenderedFragment(markup));
  return parts.join("");
};

const makeMarkdownDialect = (options: {
  readonly file: boolean;
  readonly html: boolean;
}): InstanceType<typeof MarkdownIt> => {
  const { file, html } = options;
  const parser = new MarkdownIt({
    html,
    breaks: !file,
    linkify: true,
  }).use(taskLists, { enabled: false });

  parser.validateLink = () => true;
  parser.linkify.set({ fuzzyLink: false });

  if (!file) {
    parser.disable(["lheading", "code"]);

    const paragraphRule = parser.block.ruler.getRules("").at(-1);
    if (paragraphRule !== undefined) {
      parser.block.ruler.before(
        "list",
        "line_start",
        (state, line, end, silent) => {
          const start = state.bMarks[line]!;
          const at = start + state.tShift[line]!;
          const words = state.src.slice(at, state.eMarks[line]);
          const mark = LINE_MARK_RE.exec(words)?.[0];
          const lone = mark !== undefined && mark === words;
          if (silent) {
            return (
              (state.parentType === "paragraph" &&
                mark !== undefined &&
                !lone &&
                state.skipSpaces(at + mark.length) === state.eMarks[line] &&
                (mark.length === 1 || Number(mark.slice(0, -1)) === 1)) ||
              state.parentType === "blockquote" ||
              (state.parentType === "list" && lone) ||
              state.sCount[line]! < state.blkIndent
            );
          }
          return (
            mark !== undefined &&
            (lone || /\S/.test(state.src.slice(start, at))) &&
            paragraphRule(state, line, end, silent)
          );
        },
        { alt: ["paragraph", "list", "blockquote"] },
      );
    }

    parser.core.ruler.after("block", "fence_words", (state) => {
      for (const token of state.tokens) {
        const words = token.info.trim();
        if (token.type !== "fence" || !words) continue;
        if (token.content && !/\s/.test(words)) continue;
        token.content = `${words}\n${token.content}`;
        token.info = "";
      }
    });

    parser.inline.ruler.before("emphasis", "underscores", (state, silent) => {
      if (silent || !state.src.startsWith("__", state.pos)) return false;
      const { length } = state.scanDelims(state.pos, false);
      state.pending += "_".repeat(length);
      state.pos += length;
      return true;
    });

    parser.inline.ruler.before("escape", "line_backslash", (state, silent) => {
      if (!state.src.startsWith("\\\n", state.pos)) return false;
      if (!silent) state.pending += "\\";
      state.pos += 1;
      return true;
    });

    if (html) {
      parser.core.ruler.before("github-task-lists", "raw_html", (state) => {
        const env = state.env as { rawHtml?: boolean };
        env.rawHtml = state.tokens.some(
          (token) =>
            token.type === "html_block" ||
            (token.children !== null &&
              token.children.some((child) => child.type === "html_inline")),
        );
      });
    }
  }

  parser.core.ruler.before("text_join", "inline_formulas", (state) => {
    for (const block of state.tokens) {
      if (block.type !== "inline" || block.children === null) continue;
      const children = block.children;
      for (let at = 1; at < children.length - 1; at++) {
        const before = children[at - 1]!;
        const code = children[at]!;
        const after = children[at + 1]!;
        if (
          code.type === "code_inline" &&
          before.type === "text" &&
          after.type === "text" &&
          before.content.endsWith("$") &&
          after.content.startsWith("$")
        ) {
          before.content = before.content.slice(0, -1);
          after.content = after.content.slice(1);
          code.attrJoin("class", "language-math");
        }
      }
    }
  });

  parser.renderer.rules.text_special = (tokens, idx) =>
    parser.utils.escapeHtml(tokens[idx]!.content);

  parser.renderer.rules.image = (tokens, idx, renderOptions, env, self) => {
    const token = tokens[idx]!;
    const alt = renderedWords(
      self.renderInline(token.children ?? [], renderOptions, env),
      true,
    );
    token.attrSet("alt", alt);
    if (!isSafeUrl(token.attrGet("src"))) {
      return parser.utils.escapeHtml(alt);
    }
    return self.renderToken(tokens, idx, renderOptions);
  };

  const defaultLinkOpen = parser.renderer.rules.link_open;
  parser.renderer.rules.link_open = (tokens, idx, renderOptions, env, self) => {
    const token = tokens[idx]!;
    if (!isSafeUrl(token.attrGet("href"))) {
      for (let j = idx + 1; j < tokens.length; j++) {
        const following = tokens[j]!;
        if (following.type === "link_close") {
          following.meta = {
            ...(Predicate.isObject(following.meta) ? following.meta : {}),
            unsafe: true,
          };
          break;
        }
      }
      return "";
    }
    return defaultLinkOpen !== undefined
      ? defaultLinkOpen(tokens, idx, renderOptions, env, self)
      : self.renderToken(tokens, idx, renderOptions);
  };

  parser.renderer.rules.link_close = (tokens, idx, renderOptions, _env, self) => {
    const meta = tokens[idx]!.meta as { readonly unsafe?: boolean } | null;
    if (meta?.unsafe === true) return "";
    return self.renderToken(tokens, idx, renderOptions);
  };

  return parser;
};

const BODY_MD = makeMarkdownDialect({ file: false, html: false });
const MESSAGE_MD = makeMarkdownDialect({ file: false, html: true });
const FILE_MD = makeMarkdownDialect({ file: true, html: true });

export const JOINS_WORDS_TAGS: ReadonlySet<string> = JOINS;

/** Render a `content: markdown` body as inert HTML (`passages.markdown_markup`). */
export const markdownMarkup = (source: string): string => BODY_MD.render(source);

/** Render an agent message's Markdown with raw HTML kept (`passages.message_markup`). */
export const messageMarkup = (text: string): string => MESSAGE_MD.render(text);

/** Parse block tokens in Leaf's Markdown dialect (`passages.markdown_dialect`). */
export const parseMarkdownTokens = (text: string, html = false) =>
  (html ? MESSAGE_MD : BODY_MD).parse(text, {});

/** Parse inline tokens in Leaf's Markdown dialect (`passages.markdown_dialect`). */
export const parseMarkdownInline = (text: string) => BODY_MD.parseInline(text, {});

/**
 * The collapsed words a Markdown file's preview shows (`passages.file_words`):
 * Markdown rendered with raw HTML kept.
 */
export const fileWords = (text: string): string =>
  collapse(renderedWords(FILE_MD.render(text)));

/**
 * Render an agent message's Markdown with raw HTML kept when it holds raw HTML,
 * else `""` (`passages.drawn_markup`).
 */
export const drawnMarkup = (text: string): string => {
  if (!text.includes("<")) return "";
  const env: { rawHtml?: boolean } = {};
  const tokens = MESSAGE_MD.parse(text, env);
  return env.rawHtml === true
    ? MESSAGE_MD.renderer.render(tokens, MESSAGE_MD.options, env)
    : "";
};

/** Collapse every `$passages.collapse` run to one space and trim spaces (`passages.collapse`). */
export const collapse = (text: string): string =>
  text.replace(COLLAPSE_RE, " ").replace(/^ +| +$/g, "");

const PY_WS_RE = /[\s\x1c-\x1f\x85]+/;

/**
 * Put `words` on one line, cut at a word boundary to fit `limit` characters,
 * ending in `…` when cut (`passages.fitted`).
 */
export const fitted = (words: string, limit: number): string => {
  const line = words.split(PY_WS_RE).filter(Boolean).join(" ");
  if (line.length <= limit) return line;
  const prefix = line.slice(0, Math.max(0, limit - 1));
  const lastSpace = prefix.lastIndexOf(" ");
  const cut = lastSpace >= 0 ? prefix.slice(0, lastSpace) : prefix;
  return `${cut.replace(/[ ,;:]+$/, "")}\u2026`;
};

const shownWords = (words: string, entry: RegistryEntry): string =>
  entry.content === "markdown" ? renderedWords(markdownMarkup(words)) : words;

const hasAttr = (el: HtmlElement, name: string): boolean =>
  el.attrs.some((a) => a.name === name);

const entryFor = (
  registry: PageRegistryMap | RegistryObject,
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

/**
 * Read a `SourceDocument`'s passages, containment, fences, retired slots, and
 * empty decided wrappers (`src/leaf/source/passages.py:page_passages`).
 */
export const pagePassages = (
  document: SourceDocument,
  registry: RegistryObject = {},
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
    if (brk) {
      breaks.add(start);
    }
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
    for (let i = 0; i < words.length; i++) {
      owner.push(context.ids);
    }
    const end = owner.length;
    for (const wid of context.ids) {
      const existing = spans.get(wid);
      if (existing === undefined) {
        spans.set(wid, [start, end]);
      } else {
        existing[1] = end;
      }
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
      for (const child of node.childNodes) {
        visit(child, parent);
      }
      return;
    }

    const entry = entryFor(registry, tag);
    const joins =
      (JOINS.has(tag) || entry.inline === true) && !Object.hasOwn(attrs, "popover");
    const opaque = upgraded(registry, tag) && entry.verbatim !== true;
    let editable = Boolean(parent?.editable);
    if (Object.hasOwn(attrs, "contenteditable")) {
      const val = (attrs.contenteditable ?? "").toLowerCase();
      if (val === "" || val === "true" || val === "plaintext-only") {
        editable = true;
      } else if (val === "false") {
        editable = false;
      }
    }
    const fenced =
      opaque || Boolean(parent?.opaque) || editable !== Boolean(parent?.editable);
    if (fenced) {
      fences.add(owner.length);
    }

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
    if (retiredBy !== undefined && wid !== undefined) {
      retired.set(wid, retiredBy);
    }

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
      (opaque && bodyIsData(entry as Readonly<Record<string, unknown>>));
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
        for (const child of parseRenderedFragment(markdownMarkup(words))) {
          visit(child, context);
        }
      } else {
        write(words, context);
      }
      context = { ...context, silenced: true, readsText: false };
    }

    const body = markdown ? preBody(node) : undefined;
    const children: ReadonlyArray<HtmlNode> =
      body !== undefined
        ? parseRenderedFragment(markdownMarkup(body))
        : node.childNodes;
    for (const child of children) {
      visit(child, context);
    }

    if (fenced) {
      fences.add(owner.length);
    }
    if (
      wid !== undefined &&
      decided.has(wid) &&
      context.readsText &&
      !bearing.has(wid)
    ) {
      gone.set(wid, decided.get(wid)!);
    }
  };

  for (const child of document.tree.childNodes) {
    visit(child);
  }

  const text = runs.join("");
  const finalSpans = new Map<string, readonly [number, number]>();
  for (const [wid, [lo, hi]] of spans) {
    finalSpans.set(wid, [lo, hi]);
  }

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
      if (span === undefined) return "";
      return text.slice(span[0], span[1]).trim();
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
  for (const [wid, said] of spoken) {
    out.set(wid, said.within);
  }
  return out;
};

/** Where every id sits in `document` with no vocabulary loaded (`passages.enclosing_ids`). */
export const enclosingIds = (
  document: SourceDocument,
): ReadonlyMap<string, ReadonlyArray<string>> => pagePassages(document, {}).enclosing;

// --- Element naming (`passages.element_name`) ---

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
  if (tag === "details") {
    return elements.find((child) => nodeTag(child) === "summary");
  }
  if (tag === "hgroup") {
    return elements.find((child) => HEADINGS.has(nodeTag(child)));
  }
  if (!group && !SECTION_TAGS.has(tag)) {
    return undefined;
  }
  const first = children.find((child) => !isBlankChild(child));
  if (first === undefined || !isNameableElement(first)) {
    return undefined;
  }
  if (nodeTag(first) === "hgroup") {
    return captionNode(first);
  }
  return HEADINGS.has(nodeTag(first)) ? first : undefined;
};

/**
 * Author-facing element name (`passages.element_name`), matching
 * `browser/runtime/readings/passages.js:addressableName` and `tests/name_cases.json`.
 */
export const elementName = (node: NameableNode, registry: RegistryObject): string => {
  const tag = nodeTag(node);
  const registered = isElementName(tag) && Object.hasOwn(registry, tag);
  if (registered) {
    const label = (nodeAttrs(node)[NAME_ATTRIBUTE] ?? "").trim();
    if (label.length > 0) return label;
    const entry = registry[tag];
    if (!Predicate.isObject(entry) || entry["reading-role"] !== "group") {
      return "";
    }
    const caption = captionNode(node, true);
    return caption !== undefined ? collapse(nameText(caption)) : "";
  }
  const caption = captionNode(node);
  return caption !== undefined ? collapse(nameText(caption)) : "";
};

// --- Page word counting (`src/leaf/serving/page_inspection.py:_words`) ---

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
 * `[hidden]`, or `[popover]`) and `scanned` words in shorter blocks
 * (`src/leaf/serving/page_inspection.py:_words`).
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
              ? renderedWords(markdownMarkup(node.value))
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
      const upgradedTag =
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
          (upgradedTag && !entry.verbatim && data),
        registered: inRegistered || Object.hasOwn(registry, tag),
      };

      const body = entry.content === "markdown" ? preBody(node) : undefined;
      let kids: ReadonlyArray<HtmlNode> =
        body !== undefined
          ? parseRenderedFragment(markdownMarkup(body))
          : node.childNodes;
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
