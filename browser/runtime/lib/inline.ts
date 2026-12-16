/* Safe, non-interactive inline markup echoed from authored HTML, `Source`, or Markdown.
 *
 * `Inline` is the canonical value Leaf's display readings return for words shown away
 * from where the author wrote them: either a plain `string` (when the run contains no
 * inline elements) or a frozen, whitespace-normalized `readonly InlineNode[]` restricted
 * to safe non-interactive phrasing tags, `<code class="lf-formula">`, and native MathML.
 * `drawInline` renders formatted runs inside `<span class="lf-phrasing">` so
 * `styles/components/inline-face.css` (composed onto `.lf-phrasing` in `layer.py`) styles
 * them identically across chrome, tooltips, widget UI, shadow trees, and themes.
 * Plain-text slots (`aria-label`, native `title`, search, logs) read `inlineText`. */
import type { View } from "effect/ui";
import {
  Component,
  Context,
  Effect,
  Html,
  Mount,
  Option,
  Schema,
  Stream,
} from "/vendor/effect-ui.js";
import { excerptWords, labelWords } from "./words.js";

const MATHML_NS = "http://www.w3.org/1998/Math/MathML";
const HTML_NS = "http://www.w3.org/1999/xhtml";

// Non-interactive HTML phrasing elements safe inside buttons, links, tooltips, and
// single-line chrome rows. Interactive tags (`<a>`, `<button>`, `<label>`, form fields)
// and containers (`<span>`, `<p>`, custom widgets) unwrap to their inline children.
const INLINE_TAGS: ReadonlySet<string> = new Set([
  "code",
  "samp",
  "kbd",
  "em",
  "i",
  "strong",
  "b",
  "del",
  "s",
  "ins",
  "mark",
  "sub",
  "sup",
  "small",
  "var",
  "abbr",
  "cite",
  "dfn",
  "q",
  "u",
  "bdi",
  "bdo",
]);

// HTML block and table-cell elements that separate adjacent text with a space when
// flattened to one inline run (e.g. `<td>alpha</td><td>beta</td>`).
const BLOCK_HTML_TAGS: ReadonlySet<string> = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "caption",
  "dd",
  "details",
  "div",
  "dl",
  "dt",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hgroup",
  "hr",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "summary",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "ul",
]);

const SKIP_TAGS: ReadonlySet<string> = new Set([
  "template",
  "script",
  "style",
  "noscript",
]);

const SAFE_HTML_ATTRS: ReadonlySet<string> = new Set(["dir", "lang"]);

// Presentation attributes safe to preserve on native MathML elements (never ids,
// classes, inline styles, event handlers, or links).
const SAFE_MATHML_ATTRS: ReadonlySet<string> = new Set([
  "accent",
  "accentunder",
  "columnalign",
  "columnlines",
  "columnspacing",
  "dir",
  "display",
  "displaystyle",
  "fence",
  "form",
  "frame",
  "framespacing",
  "largeop",
  "linethickness",
  "lspace",
  "mathvariant",
  "maxsize",
  "minsize",
  "movablelimits",
  "rowalign",
  "rowlines",
  "rowspacing",
  "rspace",
  "scriptlevel",
  "separator",
  "stretchy",
  "symmetric",
]);

export type InlineElement = Readonly<{
  tag: string;
  children: readonly InlineNode[];
  math?: string | undefined;
  ns?: string | undefined;
  attrs?: Readonly<Record<string, string>> | undefined;
}>;
export type InlineNode = string | InlineElement;
/** Normalized echoed inline markup: `""` when empty, a plain `string` when unformatted,
 *  or a frozen non-empty `readonly InlineNode[]` when it carries inline elements. */
export type Inline = string | readonly InlineNode[];

const InlineElementSchema: Schema.Codec<InlineElement> = Schema.Struct({
  tag: Schema.String,
  children: Schema.Array(
    Schema.suspend((): Schema.Codec<InlineNode> => InlineNodeSchema),
  ),
  math: Schema.optional(Schema.String),
  ns: Schema.optional(Schema.String),
  attrs: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});
const InlineNodeSchema: Schema.Codec<InlineNode> = Schema.Union([
  Schema.String,
  InlineElementSchema,
]);
export const InlineSchema: Schema.Codec<Inline> = Schema.Union([
  Schema.String,
  Schema.Array(InlineNodeSchema),
]);

/** Formula typesetter provided by the document root (`readings/formulas.js`,
 *  `typesetFormulas`) so echoed `<code class="lf-formula">` renders via Temml
 *  anywhere `drawInline` mounts, without `lib/` importing `readings/`. */
export class FormulaDressing extends Context.Service<
  FormulaDressing,
  (element: Element) => Promise<void>
>()("leaf/FormulaDressing") {}

const DressFormula = Mount.make(
  "leaf/InlineFormula",
  { args: { math: Schema.String } },
  (element: Element, _args, changes) =>
    Effect.gen(function* () {
      const dress = yield* Effect.serviceOption(FormulaDressing);
      if (Option.isNone(dress)) return Component.noop;
      yield* Stream.runForEach(changes, () =>
        Effect.promise(() => dress.value(element)),
      );
      return Component.noop;
    }),
);

// ---------------------------------------------------------------------------
// Queries, equality, normalization, and composition
// ---------------------------------------------------------------------------

/** Whether `el` is a phrasing element `Inline` keeps (safe HTML phrasing or MathML). */
export const isInlineMarkupElement = (el: Element): boolean =>
  el.namespaceURI === MATHML_NS || INLINE_TAGS.has(el.localName);

/** Plain text of `value`, for accessible names, native `title`, search, and logs. */
export function inlineText(value: Inline | null | undefined): string {
  if (!value) return "";
  if (typeof value === "string") return value;
  let out = "";
  const visit = (nodes: readonly InlineNode[]) => {
    for (const node of nodes) {
      if (typeof node === "string") out += node;
      else if (node.math !== undefined) out += node.math;
      else visit(node.children);
    }
  };
  visit(value);
  return out;
}

const equalInline = Schema.toEquivalence(InlineSchema);

/** Structural equality for two `Inline` values. */
export const sameInline = (
  a: Inline | null | undefined,
  b: Inline | null | undefined,
): boolean => (a === b ? true : Boolean(a && b && equalInline(a, b)));

const freezeElement = (
  tag: string,
  children: readonly InlineNode[],
  extras?: {
    math?: string | undefined;
    ns?: string | undefined;
    attrs?: Readonly<Record<string, string>> | undefined;
  },
): InlineElement =>
  Object.freeze({
    tag,
    children: Object.freeze(children),
    ...(extras?.math !== undefined && { math: extras.math }),
    ...(extras?.ns !== undefined && { ns: extras.ns }),
    ...(extras?.attrs && { attrs: Object.freeze(extras.attrs) }),
  });

const pushText = (into: InlineNode[], text: string) => {
  if (!text) return;
  const prev = into.at(-1);
  if (typeof prev === "string") into[into.length - 1] = prev + text;
  else into.push(text);
};

// Trim trailing spaces from the rightmost text leaf of a normalized node list,
// dropping any formatting wrapper that becomes empty as a result.
function trimTrailingSpace(nodes: InlineNode[]): void {
  while (nodes.length > 0) {
    const last = nodes.at(-1)!;
    if (typeof last === "string") {
      const trimmed = last.replace(/ +$/, "");
      if (trimmed) {
        nodes[nodes.length - 1] = trimmed;
        return;
      }
      nodes.pop();
      continue;
    }
    if (last.math !== undefined || last.ns === MATHML_NS) return;
    const copy = [...last.children];
    trimTrailingSpace(copy);
    if (copy.length === 0) {
      nodes.pop();
      continue;
    }
    nodes[nodes.length - 1] = freezeElement(last.tag, copy, last);
    return;
  }
}

/** Collapse whitespace runs across inline boundaries, drop empty formatting wrappers,
 *  and return `""`, a plain `string`, or a frozen non-empty `InlineNode[]`. */
export function normalizeInline(raw: readonly InlineNode[]): Inline {
  let prevSpace = true;

  const collapse = (nodes: readonly InlineNode[]): InlineNode[] => {
    const out: InlineNode[] = [];
    for (const node of nodes) {
      if (typeof node === "string") {
        const text = node.replace(/\s+/g, " ");
        if (!text) continue;
        if (text === " ") {
          if (!prevSpace) {
            pushText(out, " ");
            prevSpace = true;
          }
          continue;
        }
        const stripped = prevSpace && text.startsWith(" ") ? text.slice(1) : text;
        if (!stripped) continue;
        pushText(out, stripped);
        prevSpace = stripped.endsWith(" ");
        continue;
      }
      if (node.math !== undefined) {
        const latex = labelWords(node.math);
        if (!latex) continue;
        out.push(freezeElement("code", [latex], { math: latex }));
        prevSpace = false;
        continue;
      }
      if (node.ns === MATHML_NS) {
        out.push(node);
        prevSpace = false;
        continue;
      }
      const children = collapse(node.children);
      if (children.length === 0) continue;
      out.push(freezeElement(node.tag, children, node));
    }
    return out;
  };

  const out = collapse(raw);
  trimTrailingSpace(out);
  if (out.length === 0) return "";
  if (out.length === 1 && typeof out[0] === "string") return out[0];
  return Object.freeze(out);
}

/** Join non-empty `Inline` runs with `separator`, staying a plain string when all parts
 *  are plain strings. */
export function joinInline(
  parts: readonly (Inline | null | undefined | false)[],
  separator: string,
): Inline {
  const nonEmpty = parts.filter((part): part is Inline =>
    Boolean(part && (typeof part === "string" ? part !== "" : part.length > 0)),
  );
  if (nonEmpty.length === 0) return "";
  if (nonEmpty.length === 1) return nonEmpty[0]!;
  if (nonEmpty.every((part): part is string => typeof part === "string"))
    return nonEmpty.join(separator);
  const combined: InlineNode[] = [];
  for (let i = 0; i < nonEmpty.length; i += 1) {
    if (i > 0 && separator) pushText(combined, separator);
    const part = nonEmpty[i]!;
    if (typeof part === "string") pushText(combined, part);
    else
      for (const node of part) {
        if (typeof node === "string") pushText(combined, node);
        else combined.push(node);
      }
  }
  return Object.freeze(combined);
}

/** Truncate `value` to at most `cap` code points at a word boundary in the second half,
 *  appending `"…"` and closing every open inline element cleanly without splitting an
 *  inline formula. */
export function excerptInline(value: Inline, cap: number): Inline {
  if (typeof value === "string") return excerptWords(value, cap);
  const full = inlineText(value);
  const points = [...full];
  if (points.length <= cap) return value;
  const excerpt = points.slice(0, cap - 1);
  const boundary = excerpt.lastIndexOf(" ");
  const end = boundary >= cap / 2 ? boundary : excerpt.length;

  let remaining = end;
  const sliceNodes = (nodes: readonly InlineNode[]): InlineNode[] => {
    const kept: InlineNode[] = [];
    for (const node of nodes) {
      if (remaining <= 0) break;
      if (typeof node === "string") {
        const pts = [...node];
        if (pts.length <= remaining) {
          kept.push(node);
          remaining -= pts.length;
        } else {
          kept.push(pts.slice(0, remaining).join(""));
          remaining = 0;
        }
        continue;
      }
      if (node.math !== undefined || node.ns === MATHML_NS) {
        const len = [...inlineText([node])].length;
        if (len <= remaining) {
          kept.push(node);
          remaining -= len;
        } else {
          remaining = 0;
        }
        continue;
      }
      const children = sliceNodes(node.children);
      if (children.length > 0) kept.push(freezeElement(node.tag, children, node));
    }
    return kept;
  };

  const sliced = sliceNodes(value);
  trimTrailingSpace(sliced);
  if (sliced.length === 0) return excerptWords(full, cap);
  pushText(sliced, "…");
  if (sliced.length === 1 && typeof sliced[0] === "string") return sliced[0];
  return Object.freeze(sliced);
}

/** `value` cut as `excerptInline` cuts it, in quotes: `“Rollout safety”`. */
export const quotedInline = (value: Inline, cap: number = 60): Inline =>
  joinInline(["“", excerptInline(value, cap), "”"], "");

// ---------------------------------------------------------------------------
// Extraction from DOM, `Source`, and HTML strings
// ---------------------------------------------------------------------------

const safeAttrsFrom = (
  entries: Iterable<[string, string]>,
  allow: ReadonlySet<string>,
): Readonly<Record<string, string>> | undefined => {
  let out: Record<string, string> | undefined;
  for (const [name, value] of entries) {
    if (!allow.has(name)) continue;
    const trimmed = value.trim();
    if (!trimmed) continue;
    (out ??= {})[name] = trimmed;
  }
  return out ? Object.freeze(out) : undefined;
};

const isFormulaClass = (cls: string | null | undefined): boolean =>
  Boolean(
    cls &&
    cls
      .split(/\s+/)
      .some((token) => token === "language-math" || token === "lf-formula"),
  );

function captureMathMlDom(element: Element): InlineElement {
  const attrs = safeAttrsFrom(
    [...element.attributes].map((a) => [a.name, a.value]),
    SAFE_MATHML_ATTRS,
  );
  const children: InlineNode[] = [];
  for (const child of element.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      const data = (child as Text).data;
      if (data) children.push(data);
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const el = child as Element;
      if (SKIP_TAGS.has(el.localName)) continue;
      if (el.namespaceURI === MATHML_NS) children.push(captureMathMlDom(el));
    }
  }
  return freezeElement(element.localName, children, { ns: MATHML_NS, attrs });
}

export type DomInlineOptions = Readonly<{
  /** Return true to omit `element` and its subtree (e.g. `.lf-quiet`). */
  skip?: (element: Element) => boolean;
  /** Count `<img>` elements as their `alt` text (else `"Image"`), for Markdown previews. */
  imageAlt?: boolean;
}>;

const CHROME_CLASS = /\b(?:lf-ui|lf-chrome)\b/;

const skipDomElement = (el: Element): boolean =>
  el.hasAttribute("popover") ||
  el.hasAttribute("data-lf-gen") ||
  CHROME_CLASS.test(el.getAttribute("class") ?? "");

const isHtmlBlock = (el: Element): boolean =>
  (!el.namespaceURI || el.namespaceURI === HTML_NS) &&
  BLOCK_HTML_TAGS.has(el.localName);

/** Extract normalized `Inline` markup from live DOM nodes (or an inert fragment). */
export function inlineFromNodes(
  nodes: Iterable<Node>,
  options: DomInlineOptions = {},
): Inline {
  const { skip, imageAlt = false } = options;

  const visitList = (list: Iterable<Node>): InlineNode[] => {
    const out: InlineNode[] = [];
    for (const child of list) {
      if (child.nodeType === Node.TEXT_NODE) {
        const data = (child as Text).data;
        if (data) out.push(data);
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const el = child as Element;
      const tag = el.localName;
      if (SKIP_TAGS.has(tag) || skipDomElement(el) || skip?.(el)) continue;
      if (tag === "br" || tag === "hr") {
        out.push(" ");
        continue;
      }
      if (tag === "img") {
        if (imageAlt) out.push(el.getAttribute("alt")?.trim() || "Image");
        continue;
      }
      if (el.namespaceURI === MATHML_NS) {
        out.push(captureMathMlDom(el));
        continue;
      }
      if (tag === "code" && isFormulaClass(el.getAttribute("class"))) {
        const latex = labelWords(el.textContent);
        if (latex) out.push(freezeElement("code", [latex], { math: latex }));
        continue;
      }
      const block = isHtmlBlock(el);
      if (block) out.push(" ");
      const inner = visitList(el.childNodes);
      if (INLINE_TAGS.has(tag)) {
        const attrs = safeAttrsFrom(
          [...el.attributes].map((a) => [a.name, a.value]),
          SAFE_HTML_ATTRS,
        );
        if (inner.length > 0) out.push(freezeElement(tag, inner, { attrs }));
      } else {
        out.push(...inner);
      }
      if (block) out.push(" ");
    }
    return out;
  };

  return normalizeInline(visitList(nodes));
}

/** Extract normalized `Inline` markup from the contents of a DOM `Element` or
 *  `DocumentFragment`. */
export const inlineFromElement = (
  element: Element | DocumentFragment,
  options?: DomInlineOptions,
): Inline => inlineFromNodes(element.childNodes, options);

/** Extract normalized `Inline` markup from a trusted HTML string (such as rendered
 *  Markdown) using an inert `<template>`. */
export function inlineFromHtml(html: string, options?: DomInlineOptions): Inline {
  if (!html) return "";
  const parsed = document.createElement("template");
  parsed.innerHTML = html;
  return inlineFromElement(parsed.content, options);
}

/** A DOM text-node slice produced by the passage walker (`readings/passages.ts`). */
export type TextSegmentLike = Readonly<{
  node: Text;
  start: number;
  end: number;
}>;

/** Recover normalized `Inline` markup from ordered DOM text segments without running a
 *  second DOM walk. Reconstructs nested safe inline phrasing elements, formulas
 *  (`<code class="language-math">`), and native `<math>` ancestors between each
 *  segment's text node and `root`. */
export function inlineFromSegments<S extends TextSegmentLike>(
  segments: readonly S[],
  options: {
    readonly root?: Node | null;
    readonly spaced?: (segment: S, previous: S) => boolean;
    readonly parentOf?: (node: Node) => Node | null;
  } = {},
): Inline {
  if (segments.length === 0) return "";
  const { root = null, spaced, parentOf } = options;
  const climb = parentOf ?? ((node: Node) => node.parentNode);

  const ancestorsOf = (text: Text): { inline: Element[]; atomic: Element | null } => {
    const chain: Element[] = [];
    let atomic: Element | null = null;
    for (let at = climb(text); at && at !== root; at = climb(at)) {
      if (at.nodeType !== Node.ELEMENT_NODE) continue;
      const el = at as Element;
      if (
        el.namespaceURI === MATHML_NS ||
        (el.localName === "code" && isFormulaClass(el.getAttribute("class")))
      ) {
        // Keep the outermost `<math>` or `<code class="language-math">` atomic and
        // discard any deeper elements inside it.
        atomic = el;
        chain.length = 0;
        continue;
      }
      if (INLINE_TAGS.has(el.localName)) chain.push(el);
    }
    chain.reverse();
    return { inline: chain, atomic };
  };

  const rootList: InlineNode[] = [];
  const openEls: Element[] = [];
  const openLists: InlineNode[][] = [rootList];

  const closeDownTo = (keep: number) => {
    while (openEls.length > keep) {
      const el = openEls.pop()!;
      const children = openLists.pop()!;
      if (children.length > 0) {
        const attrs = safeAttrsFrom(
          [...el.attributes].map((a) => [a.name, a.value]),
          SAFE_HTML_ATTRS,
        );
        openLists.at(-1)!.push(freezeElement(el.localName, children, { attrs }));
      }
    }
  };

  let previous: S | undefined;
  let lastAtomic: Element | null = null;

  for (const seg of segments) {
    const { inline, atomic } = ancestorsOf(seg.node);
    if (atomic && atomic === lastAtomic) {
      previous = seg;
      continue;
    }
    let common = 0;
    while (
      common < openEls.length &&
      common < inline.length &&
      openEls[common] === inline[common]
    )
      common += 1;

    if (previous && spaced?.(seg, previous)) {
      closeDownTo(common);
      openLists.at(-1)!.push(" ");
    } else {
      closeDownTo(common);
    }

    for (let i = common; i < inline.length; i += 1) {
      openEls.push(inline[i]!);
      openLists.push([]);
    }

    if (atomic) {
      lastAtomic = atomic;
      if (atomic.namespaceURI === MATHML_NS) {
        openLists.at(-1)!.push(captureMathMlDom(atomic));
      } else {
        const latex = labelWords(atomic.textContent);
        if (latex)
          openLists.at(-1)!.push(freezeElement("code", [latex], { math: latex }));
      }
    } else {
      lastAtomic = null;
      const slice = seg.node.data.slice(seg.start, seg.end);
      if (slice) openLists.at(-1)!.push(slice);
    }
    previous = seg;
  }

  closeDownTo(0);
  return normalizeInline(rootList);
}

/** Structural subset of `SourceElement` read by `inlineFromSource` so `lib/` stays
 *  independent of `state/page-source.ts`. */
export type SourceElementLike = Readonly<{
  tag: string;
  attrs: Readonly<Record<string, string>>;
  children: readonly (string | SourceElementLike)[];
  markup?: string | undefined;
  ns?: string | undefined;
}>;
export type SourceNodeLike = string | SourceElementLike;

function captureMathMlSource(node: SourceElementLike): InlineElement {
  const attrs = safeAttrsFrom(Object.entries(node.attrs), SAFE_MATHML_ATTRS);
  const children: InlineNode[] = [];
  for (const child of node.children) {
    if (typeof child === "string") {
      if (child) children.push(child);
    } else if (!SKIP_TAGS.has(child.tag) && child.ns === MATHML_NS) {
      children.push(captureMathMlSource(child));
    }
  }
  return freezeElement(node.tag, children, { ns: MATHML_NS, attrs });
}

export type SourceInlineOptions<T extends SourceElementLike = SourceElementLike> =
  Readonly<{
    /** Drop `.lf-tag` chips as `named` readings do (`readings/passages.ts`). */
    named?: boolean;
    /** Return true when `node` is a block element separated by a space. */
    isBlock: (node: T) => boolean;
    /** Retired child tag names for a settled widget `node`, if any. */
    retiredFor?: (node: T) => readonly string[] | null;
  }>;

/** Extract normalized `Inline` markup from a `SourceElement` (its children) or a
 *  `SourceNode[]` list, skipping popovers, generated chrome, scripts/templates, and
 *  (when `named: true`) `.lf-tag` chips. */
export function inlineFromSource<T extends SourceElementLike = SourceElementLike>(
  target: string | T | readonly (string | T)[],
  options: SourceInlineOptions<T>,
): Inline {
  const { named = false, isBlock, retiredFor } = options;

  const visitNode = (
    node: SourceNodeLike,
    activeRetired: readonly string[] | null,
  ): InlineNode[] => {
    if (typeof node === "string") return node ? [node] : [];
    const { tag, attrs } = node;
    if (
      SKIP_TAGS.has(tag) ||
      Object.hasOwn(attrs, "popover") ||
      Object.hasOwn(attrs, "data-lf-gen") ||
      CHROME_CLASS.test(attrs.class ?? "") ||
      (named && (attrs.class ?? "").split(/\s+/).includes("lf-tag")) ||
      activeRetired?.includes(tag)
    )
      return [];
    if (tag === "br" || tag === "hr") return [" "];
    if (node.ns === MATHML_NS) return [captureMathMlSource(node)];
    if (tag === "code" && isFormulaClass(attrs.class)) {
      const raw =
        node.markup !== undefined
          ? inlineText(inlineFromHtml(node.markup))
          : inlineText(visitChildren(node.children, activeRetired));
      const latex = labelWords(raw);
      return latex ? [freezeElement("code", [latex], { math: latex })] : [];
    }
    const block = isBlock(node as T);
    const nextRetired = retiredFor?.(node as T) ?? activeRetired;
    let inner: InlineNode[];
    if (node.markup !== undefined) {
      const parsed = inlineFromHtml(node.markup);
      inner = !parsed ? [] : typeof parsed === "string" ? [parsed] : [...parsed];
    } else {
      inner = visitChildren(node.children, nextRetired);
    }
    const result: InlineNode[] = [];
    if (block) result.push(" ");
    if (INLINE_TAGS.has(tag)) {
      const kept = safeAttrsFrom(Object.entries(attrs), SAFE_HTML_ATTRS);
      if (inner.length > 0) result.push(freezeElement(tag, inner, { attrs: kept }));
    } else {
      result.push(...inner);
    }
    if (block) result.push(" ");
    return result;
  };

  const visitChildren = (
    nodes: readonly SourceNodeLike[],
    activeRetired: readonly string[] | null,
  ): InlineNode[] => {
    const out: InlineNode[] = [];
    for (const child of nodes) out.push(...visitNode(child, activeRetired));
    return out;
  };

  if (typeof target === "string") return labelWords(target);
  if (Array.isArray(target))
    return normalizeInline(visitChildren(target as readonly SourceNodeLike[], null));
  const root = target as T;
  if (root.markup !== undefined) return inlineFromHtml(root.markup);
  const startRetired = retiredFor?.(root) ?? null;
  return normalizeInline(visitChildren(root.children, startRetired));
}

// ---------------------------------------------------------------------------
// Effect UI rendering
// ---------------------------------------------------------------------------

const drawInlineNode = <Msg>(
  h: Html.H<Msg>,
  node: InlineNode,
): View.Content<Msg> | string => {
  if (typeof node === "string") return node;
  if (node.math !== undefined)
    return h.code
      .class("lf-formula")
      .onMount(DressFormula({ math: node.math }))
      .children(node.math);
  let el = h.el(node.tag);
  if (node.attrs) el = el.attrs(node.attrs);
  return node.children.length > 0
    ? el.children(node.children.map((child) => drawInlineNode(h, child)))
    : el;
};

/** Render `value` inside any Effect UI view. Plain strings render directly with no
 *  wrapper element; formatted runs render inside `<span class="lf-phrasing">` so
 *  `styles/components/inline-face.css` styles them everywhere. */
export function drawInline<Msg>(
  h: Html.H<Msg>,
  value: Inline | null | undefined,
): View.Content<Msg> | string | null {
  if (!value) return null;
  if (typeof value === "string") return value;
  return h.span
    .class("lf-phrasing")
    .children(value.map((node) => drawInlineNode(h, node)));
}
