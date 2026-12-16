/* Safe, non-interactive inline markup echoed from HTML or Markdown.
 *
 * `Inline` is the value Leaf's display readings return for words shown away from where
 * the author wrote them: either a plain `string` (when the run contains no inline
 * elements) or a frozen, whitespace-normalized `readonly InlineNode[]` restricted to
 * safe non-interactive phrasing tags (`INLINE_TAGS`). `drawInline` renders formatted
 * runs inside `<span class="lf-phrasing">` so `styles/components/inline-face.css`
 * (composed onto `.lf-phrasing` in `layer.py`) gives them the theme's inline code face
 * wherever they are drawn. Plain-text slots (`aria-label`, native `title`, search, logs)
 * read `inlineText`. */
import type { View } from "effect/ui";
import {
  Component,
  Effect,
  FiberHandle,
  Html,
  Mount,
  Schema,
  Stream,
} from "/vendor/effect-ui.js";
import {
  FORMULA_CLASS,
  formulasReady,
  hasFormulaClass,
  loadFormulas,
  typesetFormula,
} from "./formulas.js";
import { PendingTaskEvent } from "./pending-task.js";
import { capitalized, excerptEnd, excerptWords } from "./words.js";

/** Non-interactive HTML phrasing elements safe inside buttons, links, tooltips, and
 *  single-line chrome rows. Interactive tags (`<a>`, `<button>`, `<label>`, form fields)
 *  and containers (`<span>`, `<p>`, custom widgets) unwrap to their inline children. */
export const INLINE_TAGS: ReadonlySet<string> = new Set([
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

// Standard HTML phrasing elements whose boundaries do not separate words in generic DOM
// extraction (`inlineFromNodes`). Non-phrasing elements (such as `<p>`, `<div>`, `<li>`)
// separate their words from neighboring text with a space when unwrapped.
const HTML_PHRASING_TAGS: ReadonlySet<string> = new Set([
  ...INLINE_TAGS,
  "a",
  "button",
  "data",
  "input",
  "label",
  "math",
  "output",
  "rb",
  "rp",
  "rt",
  "rtc",
  "ruby",
  "select",
  "slot",
  "span",
  "svg",
  "time",
  "wbr",
]);

export const SKIP_TAGS: ReadonlySet<string> = new Set([
  "template",
  "script",
  "style",
  "noscript",
]);

const SAFE_HTML_ATTRS: ReadonlySet<string> = new Set(["dir", "lang"]);

type InlineElement = Readonly<{
  tag: string;
  children: readonly InlineNode[];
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

// ---------------------------------------------------------------------------
// Construction, queries, equality, normalization, and composition
// ---------------------------------------------------------------------------

/** Whether `node` is a canonical inline LaTeX formula (`<code class="language-math">`). */
const isFormulaElement = (node: InlineNode): boolean =>
  typeof node !== "string" && node.tag === "code" && hasFormulaClass(node.attrs?.class);

/** Keep only safe directional/language attributes (`dir`, `lang`), plus the canonical
 *  `language-math` class token on `<code>`, stripping all other classes and attributes. */
export const safeInlineAttrs = (
  entries: Iterable<[string, string]>,
  tag?: string,
): Readonly<Record<string, string>> | undefined => {
  let out: Record<string, string> | undefined;
  for (const [name, value] of entries) {
    if (name === "class") {
      if (tag === "code" && hasFormulaClass(value)) (out ??= {}).class = FORMULA_CLASS;
      continue;
    }
    if (!SAFE_HTML_ATTRS.has(name)) continue;
    const trimmed = value.trim();
    if (!trimmed) continue;
    (out ??= {})[name] = trimmed;
  }
  return out ? Object.freeze(out) : undefined;
};

/** Build a frozen `InlineElement` node. */
export const inlineElement = (
  tag: string,
  children: readonly InlineNode[],
  attrs?: Readonly<Record<string, string>> | undefined,
): InlineElement =>
  Object.freeze({
    tag,
    children: Object.freeze(children),
    ...(attrs && { attrs: Object.freeze(attrs) }),
  });

/** Plain text of `value`, for accessible names, native `title`, search, and logs. */
export function inlineText(value: Inline | null | undefined): string {
  if (!value) return "";
  if (typeof value === "string") return value;
  let out = "";
  const visit = (nodes: readonly InlineNode[]) => {
    for (const node of nodes) {
      if (typeof node === "string") out += node;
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
    if (isFormulaElement(last)) return;
    const copy = [...last.children];
    trimTrailingSpace(copy);
    if (copy.length === 0) {
      nodes.pop();
      continue;
    }
    nodes[nodes.length - 1] = inlineElement(last.tag, copy, last.attrs);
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
      if (isFormulaElement(node)) {
        // Keep internal whitespace (such as a newline after a TeX `%` comment) verbatim
        // inside a formula while trimming only outer padding.
        const latex = inlineText(node.children).trim();
        if (!latex) continue;
        out.push(inlineElement(node.tag, [latex], node.attrs));
        prevSpace = false;
        continue;
      }
      const children = collapse(node.children);
      if (children.length === 0) continue;
      out.push(inlineElement(node.tag, children, node.attrs));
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

/** Capitalize the opening character when `value` begins with plain prose, leaving an
 *  opening inline element (such as `<code>`) untouched. */
export function capitalizeInline(value: Inline): Inline {
  if (typeof value === "string") return capitalized(value);
  const first = value[0];
  if (typeof first !== "string") return value;
  const next = capitalized(first);
  return next === first ? value : Object.freeze([next, ...value.slice(1)]);
}

/** Truncate `value` to at most `cap` code points at a word boundary in the second half,
 *  appending `"…"` and closing every open inline element cleanly. */
export function excerptInline(value: Inline, cap: number): Inline {
  if (typeof value === "string") return excerptWords(value, cap);
  const full = inlineText(value);
  const points = [...full];
  if (points.length <= cap) return value;

  let remaining = excerptEnd(points, cap);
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
      if (isFormulaElement(node)) {
        // Keep a formula atomic: include it whole if it fits, or stop before it rather
        // than handing Temml a truncated LaTeX expression.
        const pts = [...inlineText(node.children)];
        if (pts.length <= remaining) {
          kept.push(node);
          remaining -= pts.length;
        } else {
          remaining = 0;
        }
        continue;
      }
      const children = sliceNodes(node.children);
      if (children.length > 0) kept.push(inlineElement(node.tag, children, node.attrs));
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
export function quotedInline(value: string, cap?: number): string;
export function quotedInline(value: Inline, cap?: number): Inline;
export function quotedInline(value: Inline, cap: number = 60): Inline {
  return joinInline(["“", excerptInline(value, cap), "”"], "");
}

// ---------------------------------------------------------------------------
// Generic DOM and HTML extraction
// ---------------------------------------------------------------------------

type DomInlineOptions = Readonly<{
  /** Return true to omit `element` and its subtree (e.g. `.lf-quiet`). */
  skip?: (element: Element) => boolean;
  /** Count `<img>` elements as their `alt` text (else `"Image"`), for Markdown previews. */
  imageAlt?: boolean;
}>;

/** Extract normalized `Inline` markup from a DOM `Element`, `DocumentFragment`, or
 *  node iterable. */
export function inlineFromNodes(
  target: ParentNode | Iterable<Node>,
  options: DomInlineOptions = {},
): Inline {
  const { skip, imageAlt = false } = options;
  const nodes = "childNodes" in target ? target.childNodes : target;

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
      if (SKIP_TAGS.has(tag) || el.hasAttribute("popover") || skip?.(el)) continue;
      if (tag === "br" || tag === "hr") {
        out.push(" ");
        continue;
      }
      if (tag === "img") {
        if (imageAlt) out.push(el.getAttribute("alt")?.trim() || "Image");
        continue;
      }
      if (tag === "code" && hasFormulaClass(el.getAttribute("class"))) {
        const latex = el.textContent ?? "";
        if (latex.trim()) {
          const attrs = safeInlineAttrs(
            [...el.attributes].map((a) => [a.name, a.value]),
            tag,
          );
          out.push(inlineElement(tag, [latex], attrs));
        }
        continue;
      }
      const inner = visitList(el.childNodes);
      if (INLINE_TAGS.has(tag)) {
        const attrs = safeInlineAttrs(
          [...el.attributes].map((a) => [a.name, a.value]),
          tag,
        );
        if (inner.length > 0) out.push(inlineElement(tag, inner, attrs));
      } else if (HTML_PHRASING_TAGS.has(tag)) {
        out.push(...inner);
      } else if (inner.length > 0) {
        out.push(" ", ...inner, " ");
      }
    }
    return out;
  };

  return normalizeInline(visitList(nodes));
}

/** Extract normalized `Inline` markup from a trusted HTML string (such as rendered
 *  Markdown) using an inert `<template>`. */
export function inlineFromHtml(html: string, options?: DomInlineOptions): Inline {
  if (!html) return "";
  const parsed = document.createElement("template");
  parsed.innerHTML = html;
  return inlineFromNodes(parsed.content, options);
}

// ---------------------------------------------------------------------------
// Effect UI rendering
// ---------------------------------------------------------------------------

// Echoed `<code class="language-math">` draws with the same canonical element and
// `typesetFormula` pass as authored formulas (`lib/formulas.js`), reporting no page
// errors of its own (the authored source reports any parse failure once) and announcing
// cold Temml loads via `PendingTaskEvent` so presentation waits for the painted MathML.
const DrawFormula = Mount.make(
  "leaf/DrawFormula",
  { args: { latex: Schema.String } },
  (element: Element, _args, changes) =>
    Effect.scoped(
      Effect.gen(function* () {
        const dressing = yield* FiberHandle.make();
        yield* Stream.runForEach(changes, () =>
          FiberHandle.run(
            dressing,
            Effect.promise((signal) => {
              if (formulasReady()) {
                typesetFormula(element, false);
                return Promise.resolve();
              }
              const done = loadFormulas().then((ok) => {
                if (ok && !signal.aborted) typesetFormula(element, false);
              });
              element.dispatchEvent(new PendingTaskEvent(done));
              return done;
            }),
          ),
        );
        return Component.noop;
      }),
    ),
);

const drawInlineNode = <Msg>(
  h: Html.H<Msg>,
  node: InlineNode,
  index: number,
): View.Content<Msg> | string => {
  if (typeof node === "string") return node;
  if (isFormulaElement(node)) {
    const latex = inlineText(node.children);
    return h.code
      .key(`formula:${index}`)
      .attrs(node.attrs!)
      .prop("textContent", latex)
      .onMount(DrawFormula({ latex }));
  }
  let el = h.el(node.tag);
  if (node.attrs) el = el.attrs(node.attrs);
  return node.children.length > 0
    ? el.children(node.children.map((child, i) => drawInlineNode(h, child, i)))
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
    .children(value.map((node, i) => drawInlineNode(h, node, i)));
}
