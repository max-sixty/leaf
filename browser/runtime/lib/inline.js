/* Compiled from inline.ts by build/typescript.mjs; edit that file. */ /* Safe, non-interactive inline markup echoed from authored HTML, `Source`, or Markdown.
 *
 * Secondary Leaf surfaces — the image viewer's caption bar, link hover previews, the
 * contents outline, On Me, Page Map, thread lists, gloss tooltips, and settled option
 * rows — show authored words away from where the author wrote them. Flattening those
 * words to a plain string drops `<code>`, `<em>`, `<strong>`, `<kbd>`, `<sub>`, `<sup>`,
 * and math formulas, while cloning live DOM or calling `drawSource` repeats ids, nests
 * interactive controls inside buttons/links, duplicates passages, or upgrades widgets.
 *
 * `Inline` is the canonical value between the two: either a plain `string` (when the
 * run contains no inline elements, so plain text pays zero DOM or allocation overhead)
 * or a frozen, whitespace-normalized `readonly InlineNode[]` restricted to safe
 * non-interactive phrasing tags, `<code class="language-math">`, and native MathML.
 * `drawInline` renders formatted runs inside `<span class="lf-inline">` so the single
 * inline face (`styles/components/inline-face.css`, composed onto `.lf-inline` in
 * `layer.py`) styles them consistently across chrome, tooltips, widget UI, shadow trees,
 * and themes. Plain-text slots (`aria-label`, native `title`, search, logs) read
 * `inlineText` from the same value. */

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

// Non-interactive HTML phrasing elements safe inside buttons, links, tooltips, and
// single-line chrome rows. Interactive tags (`<a>`, `<button>`, `<label>`, form fields)
// and containers (`<span>`, `<p>`, custom widgets) unwrap to their inline children.
const INLINE_TAGS                      = new Set([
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
  "wbr",
]);

const SKIP_TAGS                      = new Set([
  "template",
  "script",
  "style",
  "noscript",
]);

const SAFE_HTML_ATTRS                      = new Set(["dir", "lang"]);

// Presentation attributes safe to preserve on native MathML elements (never ids,
// classes, inline styles, event handlers, or links).
const SAFE_MATHML_ATTRS                      = new Set([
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









/** Normalized echoed inline markup: `""` when empty, a plain `string` when unformatted,
 *  or a frozen non-empty `readonly InlineNode[]` when it carries inline elements. */


const InlineElementSchema                              = Schema.Struct({
  tag: Schema.String,
  children: Schema.Array(
    Schema.suspend(()                           => InlineNodeSchema),
  ),
  math: Schema.optional(Schema.String),
  ns: Schema.optional(Schema.String),
  attrs: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});
const InlineNodeSchema                           = Schema.Union([
  Schema.String,
  InlineElementSchema,
]);
export const InlineSchema                       = Schema.Union([
  Schema.String,
  Schema.Array(InlineNodeSchema),
]);

/** Formula typesetter provided by the document root (`readings/formulas.js`,
 *  `typesetFormulas`) so echoed `<code class="language-math">` renders via Temml
 *  anywhere `drawInline` mounts, without `lib/` importing `readings/`. */
export class FormulaDressing extends Context.Service


 ()("leaf/FormulaDressing") {}

const DressFormula = Mount.make(
  "leaf/InlineFormula",
  { args: { math: Schema.String } },
  (element         , _args, changes) =>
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

/** Plain text of `value`, for accessible names, native `title`, search, and logs. */
export function inlineText(value                           )         {
  if (!value) return "";
  if (typeof value === "string") return value;
  let out = "";
  const visit = (nodes                       ) => {
    for (const node of nodes) {
      if (typeof node === "string") out += node;
      else if (node.math !== undefined) out += node.math;
      else visit(node.children);
    }
  };
  visit(value);
  return out;
}

const sameRecord = (
  a                                              ,
  b                                              ,
)          => {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => a[key] === b[key]);
};

const sameNode = (a            , b            )          => {
  if (a === b) return true;
  if (typeof a === "string" || typeof b === "string") return false;
  return (
    a.tag === b.tag &&
    a.math === b.math &&
    a.ns === b.ns &&
    sameRecord(a.attrs, b.attrs) &&
    a.children.length === b.children.length &&
    a.children.every((child, index) => sameNode(child, b.children[index] ))
  );
};

/** Structural equality for two `Inline` values. */
export function sameInline(a                           , b                           ) {
  if (a === b) return true;
  if (!a || !b || typeof a === "string" || typeof b === "string") return false;
  return a.length === b.length && a.every((node, index) => sameNode(node, b[index] ));
}

const freezeElement = (
  tag        ,
  children                       ,
  extras



   ,
)                =>
  Object.freeze({
    tag,
    children: Object.freeze(children),
    ...(extras?.math !== undefined && { math: extras.math }),
    ...(extras?.ns !== undefined && { ns: extras.ns }),
    ...(extras?.attrs && { attrs: Object.freeze(extras.attrs) }),
  });

const pushText = (into              , text        ) => {
  if (!text) return;
  const prev = into.at(-1);
  if (typeof prev === "string") into[into.length - 1] = prev + text;
  else into.push(text);
};

// Trim one trailing space from the rightmost text leaf of a normalized node list,
// dropping any formatting wrapper that becomes empty as a result.
function trimTrailingSpace(nodes              )       {
  while (nodes.length > 0) {
    const last = nodes.at(-1) ;
    if (typeof last === "string") {
      const trimmed = last.replace(/ +$/, "");
      if (trimmed) {
        nodes[nodes.length - 1] = trimmed;
        return;
      }
      nodes.pop();
      continue;
    }
    if (last.math !== undefined || last.ns === MATHML_NS || last.tag === "wbr") return;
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
export function normalizeInline(raw                       )         {
  let prevSpace = true;

  const collapse = (nodes                       )               => {
    const out               = [];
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
      if (node.tag === "wbr") {
        out.push(freezeElement("wbr", []));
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
  parts                                                ,
  separator        ,
)         {
  const nonEmpty = parts.filter((part)                 =>
    Boolean(part && (typeof part === "string" ? part !== "" : part.length > 0)),
  );
  if (nonEmpty.length === 0) return "";
  if (nonEmpty.length === 1) return nonEmpty[0] ;
  if (nonEmpty.every((part)                 => typeof part === "string"))
    return nonEmpty.join(separator);
  const combined               = [];
  for (let i = 0; i < nonEmpty.length; i += 1) {
    if (i > 0 && separator) pushText(combined, separator);
    const part = nonEmpty[i] ;
    if (typeof part === "string") pushText(combined, part);
    else combined.push(...part);
  }
  return Object.freeze(combined);
}

/** Append plain `suffix` (such as `"…"` or a separator) onto `value` while preserving
 *  any inline elements. */
export function appendInline(value        , suffix        )         {
  if (!suffix) return value;
  if (typeof value === "string") return value + suffix;
  const copy = [...value];
  pushText(copy, suffix);
  return Object.freeze(copy);
}

/** Prefix plain `prefix` (such as `"§ "` or `"Settled: "`) onto `value` while
 *  preserving any inline elements. */
export function prependInline(prefix        , value        )         {
  if (!prefix) return value;
  if (typeof value === "string") return prefix + value;
  if (typeof value[0] === "string")
    return Object.freeze([prefix + value[0], ...value.slice(1)]);
  return Object.freeze([prefix, ...value]);
}

/** Truncate `value` to at most `cap` code points at a word boundary in the second half,
 *  appending `"…"` and closing every open inline element cleanly without splitting an
 *  inline formula. */
export function excerptInline(value        , cap        )         {
  if (typeof value === "string") return excerptWords(value, cap);
  const full = inlineText(value);
  const points = [...full];
  if (points.length <= cap) return value;
  const excerpt = points.slice(0, cap - 1);
  const boundary = excerpt.lastIndexOf(" ");
  const end = boundary >= cap / 2 ? boundary : excerpt.length;

  let remaining = end;
  const sliceNodes = (nodes                       )               => {
    const kept               = [];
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
      if (node.tag === "wbr") {
        kept.push(node);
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

/** First character of `nodes`, used to detect whether a leading `<strong>`/`<b>` ends
 *  at a word boundary. */
function firstCharOf(nodes                       )         {
  for (const node of nodes) {
    if (typeof node === "string") {
      if (node.length > 0) return node[0] ;
      continue;
    }
    if (node.math !== undefined) return node.math[0] ?? "";
    const inner = firstCharOf(node.children);
    if (inner) return inner;
  }
  return "";
}

/** Split a caption starting with a leading `<strong>` or `<b>` at a word boundary into
 *  `title` (unwrapped from the outer bold tag) and muted `detail`, preserving inner
 *  inline markup in both halves. Captions without a word-boundary leading bold stay
 *  whole in `detail`. */
export function splitLeadingStrong(value        )                                    {
  if (!value || typeof value === "string") return { title: "", detail: value };
  const [first, ...rest] = value;
  if (
    !first ||
    typeof first === "string" ||
    (first.tag !== "strong" && first.tag !== "b")
  )
    return { title: "", detail: value };
  const nextChar = firstCharOf(rest);
  if (rest.length > 0 && nextChar !== " ") return { title: "", detail: value };
  const title = normalizeInline(first.children);
  if (!title) return { title: "", detail: value };
  return { title, detail: normalizeInline(rest) };
}

// ---------------------------------------------------------------------------
// Extraction from DOM, `Source`, and HTML strings
// ---------------------------------------------------------------------------

const safeAttrsFrom = (
  entries                            ,
  allow                     ,
)                                               => {
  let out                                    ;
  for (const [name, value] of entries) {
    if (!allow.has(name)) continue;
    const trimmed = value.trim();
    if (!trimmed) continue;
    (out ??= {})[name] = trimmed;
  }
  return out ? Object.freeze(out) : undefined;
};

const isFormulaClass = (cls                           )          =>
  Boolean(
    cls &&
    cls
      .split(/\s+/)
      .some((token) => token === "language-math" || token === "lf-formula"),
  );

function captureMathMlDom(element         )                {
  const attrs = safeAttrsFrom(
    [...element.attributes].map((a) => [a.name, a.value]),
    SAFE_MATHML_ATTRS,
  );
  const children               = [];
  for (const child of element.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      const data = (child        ).data;
      if (data) children.push(data);
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const el = child           ;
      if (SKIP_TAGS.has(el.localName)) continue;
      if (el.namespaceURI === MATHML_NS) children.push(captureMathMlDom(el));
    }
  }
  return freezeElement(element.localName, children, { ns: MATHML_NS, attrs });
}
















const skipDomElement = (el         , named         )          =>
  el.hasAttribute("popover") ||
  el.hasAttribute("data-lf-gen") ||
  CHROME_CLASS.test(el.getAttribute("class") ?? "") ||
  (named && el.classList.contains("lf-tag"));

/** Extract normalized `Inline` markup from live DOM nodes (or an inert fragment). */
export function inlineFromNodes(
  nodes                ,
  options                   = {},
)         {
  const { named = false, skip, isBlock, imageAlt = false, upTo, cut } = options;
  let budget = upTo ?? Infinity;
  let stopped = false;

  const visitList = (list                )               => {
    const out               = [];
    for (const child of list) {
      if (stopped) break;
      if (child.nodeType === Node.TEXT_NODE) {
        const data = (child        ).data;
        if (!data) continue;
        if (budget < Infinity) {
          const nonSpace = data.replace(/\s+/g, "").length;
          if (nonSpace > budget) {
            // Take only enough characters to cover the remaining non-space budget so a
            // huge single text node stays bounded.
            let taken = 0;
            let count = 0;
            for (const ch of data) {
              taken += ch.length;
              if (!/\s/.test(ch) && ++count >= budget) break;
            }
            out.push(data.slice(0, taken));
            stopped = true;
            if (cut) cut.value = true;
            break;
          }
          budget -= nonSpace;
        }
        out.push(data);
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const el = child           ;
      const tag = el.localName;
      if (SKIP_TAGS.has(tag) || skipDomElement(el, named) || skip?.(el)) continue;
      if (tag === "br") {
        out.push(" ");
        continue;
      }
      if (tag === "img") {
        if (imageAlt) {
          const alt = el.getAttribute("alt")?.trim() || "Image";
          out.push(alt);
          budget -= alt.replace(/\s+/g, "").length;
        }
        continue;
      }
      if (el.namespaceURI === MATHML_NS) {
        const mathNode = captureMathMlDom(el);
        out.push(mathNode);
        budget -= inlineText([mathNode]).replace(/\s+/g, "").length;
        if (budget <= 0) {
          stopped = true;
          if (cut) cut.value = true;
        }
        continue;
      }
      if (tag === "code" && isFormulaClass(el.getAttribute("class"))) {
        const latex = labelWords(el.textContent);
        if (latex) {
          out.push(freezeElement("code", [latex], { math: latex }));
          budget -= latex.replace(/\s+/g, "").length;
          if (budget <= 0) {
            stopped = true;
            if (cut) cut.value = true;
          }
        }
        continue;
      }
      const block = Boolean(isBlock?.(el));
      if (block) out.push(" ");
      const inner = visitList(el.childNodes);
      if (INLINE_TAGS.has(tag)) {
        const attrs = safeAttrsFrom(
          [...el.attributes].map((a) => [a.name, a.value]),
          SAFE_HTML_ATTRS,
        );
        if (tag === "wbr" || inner.length > 0)
          out.push(freezeElement(tag, inner, { attrs }));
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
  element                            ,
  options                   ,
)         => inlineFromNodes(element.childNodes, options);

/** Extract normalized `Inline` markup from a trusted HTML string (such as rendered
 *  Markdown) using an inert `<template>`. */
export function inlineFromHtml(html        , options                   )         {
  if (!html) return "";
  const parsed = document.createElement("template");
  parsed.innerHTML = html;
  return inlineFromElement(parsed.content, options);
}

/** A DOM text-node slice produced by the passage walker (`readings/passages.ts`). */






/** Recover normalized `Inline` markup from ordered DOM text segments without running a
 *  second DOM walk. Reconstructs nested safe inline phrasing elements, formulas
 *  (`<code class="language-math">`), and native `<math>` ancestors between each
 *  segment's text node and `root`. */
export function inlineFromSegments                           (
  segments              ,
  options



    = {},
)         {
  if (segments.length === 0) return "";
  const { root = null, spaced, parentOf } = options;
  const climb = parentOf ?? ((node      ) => node.parentNode);

  const ancestorsOf = (text      )                                                => {
    const chain            = [];
    let atomic                 = null;
    for (let at = climb(text); at && at !== root; at = climb(at)) {
      if (at.nodeType !== Node.ELEMENT_NODE) continue;
      const el = at           ;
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

  const rootList               = [];
  const openEls            = [];
  const openLists                 = [rootList];

  const closeDownTo = (keep        ) => {
    while (openEls.length > keep) {
      const el = openEls.pop() ;
      const children = openLists.pop() ;
      if (children.length > 0) {
        const attrs = safeAttrsFrom(
          [...el.attributes].map((a) => [a.name, a.value]),
          SAFE_HTML_ATTRS,
        );
        openLists.at(-1) .push(freezeElement(el.localName, children, { attrs }));
      }
    }
  };

  let previous               ;
  let lastAtomic                 = null;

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
      openLists.at(-1) .push(" ");
    } else {
      closeDownTo(common);
    }

    for (let i = common; i < inline.length; i += 1) {
      openEls.push(inline[i] );
      openLists.push([]);
    }

    if (atomic) {
      lastAtomic = atomic;
      if (atomic.namespaceURI === MATHML_NS) {
        openLists.at(-1) .push(captureMathMlDom(atomic));
      } else {
        const latex = labelWords(atomic.textContent);
        if (latex)
          openLists.at(-1) .push(freezeElement("code", [latex], { math: latex }));
      }
    } else {
      lastAtomic = null;
      const slice = seg.node.data.slice(seg.start, seg.end);
      if (slice) openLists.at(-1) .push(slice);
    }
    previous = seg;
  }

  closeDownTo(0);
  return normalizeInline(rootList);
}

/** Structural subset of `SourceElement` read by `inlineFromSource` so `lib/` stays
 *  independent of `state/page-source.ts`. */









const CHROME_CLASS = /\b(?:lf-ui|lf-chrome)\b/;

function captureMathMlSource(node                   )                {
  const attrs = safeAttrsFrom(Object.entries(node.attrs), SAFE_MATHML_ATTRS);
  const children               = [];
  for (const child of node.children) {
    if (typeof child === "string") {
      if (child) children.push(child);
    } else if (!SKIP_TAGS.has(child.tag) && child.ns === MATHML_NS) {
      children.push(captureMathMlSource(child));
    }
  }
  return freezeElement(node.tag, children, { ns: MATHML_NS, attrs });
}











const DEFAULT_PHRASING_TAGS = new Set([
  ...INLINE_TAGS,
  "a",
  "span",
  "br",
  "img",
  "svg",
  "math",
  "data",
  "time",
  "ruby",
  "rt",
  "rp",
  "output",
  "meter",
  "progress",
  "button",
  "input",
  "select",
  "textarea",
  "label",
]);

const defaultIsBlock = (node                   )          =>
  !node.ns && !DEFAULT_PHRASING_TAGS.has(node.tag);

/** Extract normalized `Inline` markup from a `SourceElement` (its children) or a
 *  `SourceNode[]` list, skipping popovers, generated chrome, scripts/templates, and
 *  (when `named: true`) `.lf-tag` chips. */
export function inlineFromSource                                                 (
  target                                      ,
  options                         = {},
)         {
  const { named = false, isBlock = defaultIsBlock, retiredFor } = options;

  const visitNode = (
    node                ,
    activeRetired                          ,
  )               => {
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
    if (tag === "br") return [" "];
    if (node.ns === MATHML_NS) return [captureMathMlSource(node)];
    if (tag === "code" && isFormulaClass(attrs.class)) {
      const raw =
        node.markup !== undefined
          ? inlineText(inlineFromHtml(node.markup))
          : inlineText(visitChildren(node.children, activeRetired));
      const latex = labelWords(raw);
      return latex ? [freezeElement("code", [latex], { math: latex })] : [];
    }
    const block = isBlock(node     );
    const nextRetired = retiredFor?.(node     ) ?? activeRetired;
    let inner              ;
    if (node.markup !== undefined) {
      const parsed = inlineFromHtml(node.markup);
      inner = !parsed ? [] : typeof parsed === "string" ? [parsed] : [...parsed];
    } else {
      inner = visitChildren(node.children, nextRetired);
    }
    const result               = [];
    if (block) result.push(" ");
    if (INLINE_TAGS.has(tag)) {
      const kept = safeAttrsFrom(Object.entries(attrs), SAFE_HTML_ATTRS);
      if (tag === "wbr" || inner.length > 0)
        result.push(freezeElement(tag, inner, { attrs: kept }));
    } else {
      result.push(...inner);
    }
    if (block) result.push(" ");
    return result;
  };

  const visitChildren = (
    nodes                           ,
    activeRetired                          ,
  )               => {
    const out               = [];
    for (const child of nodes) out.push(...visitNode(child, activeRetired));
    return out;
  };

  if (typeof target === "string") return labelWords(target);
  if (Array.isArray(target))
    return normalizeInline(visitChildren(target                             , null));
  const root = target     ;
  if (root.markup !== undefined) return inlineFromHtml(root.markup);
  const startRetired = retiredFor?.(root) ?? null;
  return normalizeInline(visitChildren(root.children, startRetired));
}

// ---------------------------------------------------------------------------
// Effect UI rendering
// ---------------------------------------------------------------------------

const drawInlineNode =      (
  h             ,
  node            ,
)                             => {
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
 *  wrapper element; formatted runs render inside `<span class="lf-inline">` so
 *  `styles/components/inline-face.css` styles them everywhere. */
export function drawInline     (
  h             ,
  value                           ,
)                                    {
  if (!value) return null;
  if (typeof value === "string") return value;
  return h.span
    .class("lf-inline")
    .children(value.map((node) => drawInlineNode(h, node)));
}
