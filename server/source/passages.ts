/// <reference path="../../browser/types/markdown-it-task-lists.ts" />
/**
 * Pure-JS passage reading and page word counting.
 *
 * Uses a single `parse5` parse walked once for arrival and once for all
 * content, sharing Leaf's canonical Markdown dialect with the browser runtime
 * (`browser/runtime/lib/markdown-dialect.ts`).
 */
import MarkdownIt from "markdown-it";
import taskLists from "markdown-it-task-lists";
import * as parse5 from "parse5";
import kernelRegistry from "../../browser/runtime/kernel-registry.json";
import { createMarkdownDialect } from "../../browser/runtime/lib/markdown-dialect.ts";
import {
  type HtmlElement,
  type HtmlNode,
  elementAttrs,
  isHtmlElement,
  isHtmlText,
  preBody,
} from "./html";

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
  taskLists,
  baseUrl: "https://page.invalid/",
  renderedWords,
});

/** Render a Leaf Markdown body through the shared dialect (HTML string). */
export const renderMarkdownBody = (source: string): string => md.render(source, {});

const mdNodes = (source: string): ReadonlyArray<HtmlNode> =>
  parse5.parseFragment(renderMarkdownBody(source)).childNodes;

const hasAttr = (el: HtmlElement, name: string): boolean =>
  el.attrs.some((a) => a.name === name);

const entryFor = (registry: PageRegistryMap, tag: string): RegistryEntry => {
  if (!Object.hasOwn(registry, tag)) return {};
  const value = registry[tag];
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as RegistryEntry)
    : {};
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
