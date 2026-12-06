/* Compiled from authored-tree.ts by build/typescript.mjs; edit that file. */ /* Authored markup represented as immutable `Source` values and drawn as one Effect UI
   tree (`AuthoredTree`), shared by the page body (`records/leaf-root.ts`), agent thread
   messages (`records/thread/messages.ts`), and portable plain-page widgets
   (`effect-widget.ts`).

   The source. Authored HTML (`<template id="lf-source">.content` on boot, or detached
   `Element.setHTMLUnsafe` for revisions and messages) is walked into frozen
   `SourceElement` / string trees marked with `Equal.byReferenceUnsafe`, so unchanged
   subtrees short-circuit Effect UI's prop equality in `O(1)`. Each element carries its
   authored `attrs`, its computed declared registry `marks` (`readings/declared-marks.ts`),
   its `scope` (`page` vs `message`), and whether it sits inside an `exhibit`.

   Element dispatch:
   - Declared tag with a widget module (`upgrades(tag)`): delegated to `Seat` via
     `setSeatRenderer` (installed by `effect-widget.ts`).
   - Declared tag with no module: ordinary element with declared marks and `.prop("lfSourceNode", node)`.
   - `<template>` (non-shadow): populates `.prop("innerHTML", node.markup)` so
     `template.content` populates and serializes cleanly.
   - `<template shadowrootmode>` (or attached `shadowRoot`) on any element: extracted into
     `node.shadow` and attached directly to the host element via `DeclaredShadow`.
   - `<lf-age>`: ordinary element (self-contained shadow formatting element).
   - Undeclared hyphenated tag (absent from composed registry, excluding `lf-age`):
     opaque atomic subtree (`node.opaque = true`) populated once by `OpaqueMount` calling
     `element.setHTMLUnsafe(markup)`, never diffed inside.
   - Executable authored `<script>`: omitted from `Source` and extracted by
     `extractExecutableScripts` for the post-commit `<head>` script runner. */
import {
  Component,
  Effect,
  Equal,
  Exit,
  Html,
  Mount,
  Schema,
  Scope,
  Stream,

} from "/vendor/effect-ui.js";
import { opensElsewhere } from "../base/links.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { strictRef } from "../lib/effect-helpers.js";
import { elementDeclarations, upgrades } from "../state/registry.js";
import { PAGE_OUTPUT_SCOPE,                  } from "../state/widget-output.js";

import { computeDeclaredMarks,                      } from "./declared-marks.js";
import { mountRoot } from "./effect-root.js";









/** An authored element as plain immutable data (the header). */



























/** Source in a component's props or a Mount's args, compared by reference (`sealed`). */
export const SourceNodes = strictRef                       (
  (value)                                 => Array.isArray(value),
);
export const SourceElementRef = strictRef               (
  (value)                         => typeof value === "object" && value !== null,
);

const NO_CHILDREN                        = Object.freeze([]);
const EMPTY_MARKS                                   = Object.freeze({});

// HTML standard JavaScript MIME types (matching Python `structure.JAVASCRIPT_TYPES`).
const JAVASCRIPT_TYPES = new Set([
  "",
  "application/ecmascript",
  "application/javascript",
  "application/x-ecmascript",
  "application/x-javascript",
  "text/ecmascript",
  "text/javascript",
  "text/javascript1.0",
  "text/javascript1.1",
  "text/javascript1.2",
  "text/javascript1.3",
  "text/javascript1.4",
  "text/javascript1.5",
  "text/jscript",
  "text/livescript",
  "text/x-ecmascript",
  "text/x-javascript",
]);

/** Whether `<script>` with `attrs` is an executable authored script (module or classic,
 *  excluding `nomodule`, `data-lf-runtime`, and data/importmap/speculationrules blocks). */
export const isExecutableScriptAttrs = (
  attrs                                  ,
)          => {
  if (Object.hasOwn(attrs, "data-lf-runtime") || Object.hasOwn(attrs, "nomodule"))
    return false;
  const kind = (attrs.type ?? "").trim().toLowerCase();
  return kind === "module" || JAVASCRIPT_TYPES.has(kind);
};

const elementAttrs = (element         )                         => {
  const attrs                         = {};
  // Effect UI writes no attribute in a namespace, and SVG reads `href` as `xlink:href`.
  for (const { name, value } of element.attributes)
    attrs[name === "xlink:href" ? "href" : name] = value;
  return attrs;
};

/** Extract executable authored `<script>` elements from `root` in document order
 *  (skipping `<template>` contents). */
export function extractExecutableScripts(root            )                             {
  const scripts                    = [];
  const visit = (parent            ) => {
    for (const child of parent.childNodes) {
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const el = child           ;
      if (el.localName === "template") continue;
      if (el.localName === "script") {
        const attrs = elementAttrs(el);
        if (isExecutableScriptAttrs(attrs))
          scripts.push(Object.freeze({ attrs: Object.freeze(attrs), text: el.textContent ?? "" }));
        continue;
      }
      visit(el);
    }
  };
  visit(root);
  return Object.freeze(scripts);
}

const HTML_NS = "http://www.w3.org/1999/xhtml";

/** Whether a view leaves `element`'s inner markup atomic (`innerHTML`). MathML is NOT
 *  included: Effect UI's Phase 1 MathML seam creates MathML elements natively.
 *  A `<pre>` containing any declared widget walks its children normally so nested
 *  widgets stay live instead of inert markup. */
export const holdsMarkup = (
  element         ,
  declarations                                                          ,
)          => {
  if (element.localName === "template") return true;
  if (element.localName === "code" && element.classList.contains("language-math"))
    return true;
  if (element.localName !== "pre") return false;
  if (declarations) {
    for (const descendant of element.querySelectorAll("*"))
      if (Object.hasOwn(declarations, descendant.localName)) return false;
  }
  return true;
};

let keys = 0;
/** A key no element has held. */
export const freshKey = () => `~${++keys}`;

/** Freeze and mark `value` to compare by reference under Effect's `Equal.equals`. */
export const sealed =                   (value   )    => {
  Equal.byReferenceUnsafe(value);
  return Object.freeze(value);
};

const shadowTemplateHtml = (root            )         => {
  const flags =
    (root.delegatesFocus ? " shadowrootdelegatesfocus" : "") +
    (root.clonable ? " shadowrootclonable" : "") +
    (root.serializable ? " shadowrootserializable" : "");
  return `<template shadowrootmode="${root.mode}"${flags}>${root.innerHTML}</template>`;
};

const extractShadow = (
  element         ,
)                                                                          => {
  if (element.shadowRoot) {
    const root = element.shadowRoot;
    return {
      shadow: sealed({
        mode: root.mode,
        delegatesFocus: root.delegatesFocus,
        clonable: root.clonable,
        serializable: root.serializable,
        markup: root.innerHTML,
      }),
      consumedTemplate: null,
    };
  }
  for (const child of element.children) {
    if (child.localName !== "template") continue;
    const mode = child.getAttribute("shadowrootmode");
    if (mode !== "open" && mode !== "closed") continue;
    return {
      shadow: sealed({
        mode,
        delegatesFocus: child.hasAttribute("shadowrootdelegatesfocus"),
        clonable: child.hasAttribute("shadowrootclonable"),
        serializable: child.hasAttribute("shadowrootserializable"),
        markup: child.innerHTML,
      }),
      consumedTemplate: child,
    };
  }
  return null;
};






















const isOpaqueTag = (
  element         ,
  declarations                                                         ,
)          => {
  const tag = element.localName;
  if (element.namespaceURI && element.namespaceURI !== HTML_NS) return false;
  return tag.includes("-") && tag !== "lf-age" && !Object.hasOwn(declarations, tag);
};

/** Walk DOM `nodes` (e.g. `<template id="lf-source">.content` or a detached
 *  `setHTMLUnsafe` element) into immutable, marked `SourceNode[]`. */
export function walkSource(
  root                             ,
  options              = {},
)                        {
  const declarations                                                          =
    options.declarations ?? Object.fromEntries(elementDeclarations());
  const scope = options.scope ?? PAGE_OUTPUT_SCOPE;
  const surface = scope.kind;
  const keyOf = options.keyOf ?? freshKey;
  const transform = options.transformElement;
  const allowHyphenated = Boolean(options.allowHyphenated);

  const walkElement = (element         )                       => {
    const attrs = Object.freeze(elementAttrs(element));
    if (element.localName === "script" && isExecutableScriptAttrs(attrs)) return null;
    const key = keyOf(element);
    if (transform) {
      const transformed = transform(element, key);
      if (transformed) {
        return {
          tag: transformed.tag,
          key: transformed.key,
          attrs: transformed.attrs,
          children: [],
          markup: transformed.markup,
          presetMarks: transformed.marks,
        };
      }
    }
    if (!allowHyphenated && isOpaqueTag(element, declarations)) {
      const prefix = element.shadowRoot ? shadowTemplateHtml(element.shadowRoot) : "";
      return {
        tag: element.localName,
        key,
        attrs,
        children: [],
        markup: prefix + element.innerHTML,
        opaque: true,
      };
    }
    const extractedShadow = extractShadow(element);
    if (holdsMarkup(element, declarations)) {
      return {
        tag: element.localName,
        key,
        attrs,
        children: [],
        markup: element.innerHTML,
        ...(extractedShadow && { shadow: extractedShadow.shadow }),
      };
    }
    const children                             = [];
    for (const child of element.childNodes) {
      if (child === extractedShadow?.consumedTemplate) continue;
      if (child.nodeType === Node.TEXT_NODE) {
        children.push((child        ).data);
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const mapped = walkElement(child           );
        if (mapped) children.push(mapped);
      }
    }
    return {
      tag: element.localName,
      key,
      attrs,
      children,
      ...(extractedShadow && { shadow: extractedShadow.shadow }),
    };
  };

  const iterable = Symbol.iterator in root ? root : root.childNodes;
  const raw                             = [];
  for (const node of iterable) {
    if (node.nodeType === Node.TEXT_NODE) raw.push((node        ).data);
    else if (node.nodeType === Node.ELEMENT_NODE) {
      const mapped = walkElement(node           );
      if (mapped) raw.push(mapped);
    }
  }

  const declaredMarks = computeDeclaredMarks(
    raw                                         ,
    declarations,
    surface,
  );

  // Stamp pane scroll marks (`watchPanes`) and external links (`opensElsewhere`) onto
  // `declaredMarks` in the same pass, then freeze bottom-up with `inExhibit` top-down.
  const freezeNode = (
    node               ,
    inExhibit         ,
    paneBody         ,
  )                => {
    const computed = declaredMarks.get(node                   ) ?? {};
    const marks                         = {
      ...(node.presetMarks ?? {}),
      ...computed,
    };
    if (node.tag === "a" && Object.hasOwn(node.attrs, "href")) {
      if (opensElsewhere(node.attrs.href ))
        marks[PAGE_PAINT_ATTRIBUTE.external] = "";
    }
    const isPane = marks["data-lf-reading-role"] === "pane";
    if (isPane) marks[PAGE_PAINT_ATTRIBUTE.scrollHost] = "body";
    if (paneBody) marks[PAGE_PAINT_ATTRIBUTE.scrollSurface] = "body";
    const childExhibit = inExhibit || Object.hasOwn(marks, "data-lf-exhibit");
    let foundPaneBody = false;
    const frozenChildren               = node.children.map((child) => {
      if (typeof child === "string") return child;
      let markBody = false;
      if (
        isPane &&
        !foundPaneBody &&
        child.tag !== "header" &&
        child.tag !== "footer"
      ) {
        foundPaneBody = true;
        markBody = true;
      }
      return freezeNode(child, childExhibit, markBody);
    });
    const frozenMarks = Object.keys(marks).length
      ? Object.freeze(marks)
      : undefined;
    return sealed({
      tag: node.tag,
      key: node.key,
      attrs: node.attrs,
      ...(frozenMarks && { marks: frozenMarks }),
      children: frozenChildren.length ? sealed(frozenChildren) : NO_CHILDREN,
      ...(node.markup !== undefined && { markup: node.markup }),
      ...(node.shadow && { shadow: node.shadow }),
      ...(node.opaque && { opaque: true }),
      scope,
      inExhibit,
    });
  };

  return sealed(
    raw.map((node) =>
      typeof node === "string" ? node : freezeNode(node, false, false),
    ),
  );
}

/** Back-compat helper for callers building a single `SourceElement` from a DOM element. */
export function sourceElement(
  element         ,
  keyOf                               = freshKey,
  options                             = {},
)                {
  const [first] = walkSource([element], { ...options, keyOf });
  if (!first || typeof first === "string")
    throw new Error(`leaf: could not build SourceElement for <${element.localName}>`);
  return first;
}

/** Back-compat helper for walking an iterable of DOM nodes into `SourceNode[]`. */
export function sourceChildren(
  nodes                ,
  keyOf                               = freshKey,
  options                             = {},
)                        {
  return walkSource(nodes, { ...options, keyOf });
}

/** Index every authored element carrying an `id` in `nodes` (skipping `<template>` and
 *  opaque custom-element interiors). */
export function indexSourceById(
  nodes                       ,
)                             {
  const map = new Map                       ();
  const visit = (node               ) => {
    if (node.attrs.id) map.set(node.attrs.id, node);
    if (node.tag === "template" || node.opaque) return;
    for (const child of node.children)
      if (typeof child !== "string") visit(child);
  };
  for (const node of nodes) if (typeof node !== "string") visit(node);
  return map;
}

/** Extract the plain text of a `content: data` element's direct `<pre>` child from
 *  `SourceElement` (matching `lib/data-body.ts`). */
export function sourceDataBody(node               )                {
  const pre = node.children.find(
    (child)                         => typeof child !== "string" && child.tag === "pre",
  );
  if (!pre) return null;
  if (pre.markup !== undefined) {
    const scratch = document.createElement("pre");
    scratch.innerHTML = pre.markup;
    for (const tmpl of scratch.querySelectorAll("template")) tmpl.remove();
    return scratch.textContent ?? "";
  }
  return sourceText(pre);
}

/** Recursively extract authored text from a `SourceNode` (skipping inert `<template>`). */
export function sourceText(node            )         {
  if (typeof node === "string") return node;
  if (node.tag === "template") return "";
  if (node.markup !== undefined) {
    const scratch = document.createElement(node.tag);
    scratch.innerHTML = node.markup;
    return scratch.textContent ?? "";
  }
  return node.children.map(sourceText).join("");
}

// ---------- Seat delegation ----------







let renderSeat                      = null;

/** Install the shared `Seat` component renderer (`effect-widget.ts`). */
export const setSeatRenderer = (renderer                     ) => {
  renderSeat = renderer;
};

// ---------- Mounts for atomic markup, declarative shadows, and opaque custom elements ----------

let dressAgain                             = () => {};
/** Hear each `<pre>` / `code.language-math` whose markup a revision wrote again. */
export const dressed = (hear                            ) => void (dressAgain = hear);

const Redressed = Mount.make(
  "leaf/Redressed",
  { args: { markup: Schema.String } },
  (element         , _args, changes) =>
    Stream.runForEach(Stream.drop(changes, 1), () =>
      Effect.sync(() => dressAgain(element)),
    ).pipe(Effect.as(Component.noop)),
);

/** Attaches a declared shadow root (`<template shadowrootmode>`) directly to its host
 *  element and updates it on revision changes without leaving a stray `<template>` in
 *  the light tree. */
const DeclaredShadow = Mount.make(
  "leaf/DeclaredShadow",
  {
    args: {
      mode: Schema.Literals(["open", "closed"]),
      delegatesFocus: Schema.Boolean,
      clonable: Schema.Boolean,
      serializable: Schema.Boolean,
      markup: Schema.String,
    },
  },
  (host         , args, changes) => {
    let root                    = host.shadowRoot;
    if (!root) {
      try {
        root = host.attachShadow({
          mode: args.mode,
          delegatesFocus: args.delegatesFocus,
          clonable: args.clonable,
          serializable: args.serializable,
        });
      } catch {
        // Element cannot host a shadow root or already hosts a closed one.
      }
    }
    return Stream.runForEach(changes, ({ markup }) =>
      Effect.sync(() => root?.setHTMLUnsafe(markup)),
    ).pipe(Effect.as(Component.noop));
  },
);

/** Populates an undeclared custom element once via `setHTMLUnsafe` without diffing inside. */
const OpaqueMount = Mount.make(
  "leaf/OpaqueMount",
  { args: { markup: Schema.String } },
  (element         , args) =>
    Effect.sync(() => {
      if (args.markup) element.setHTMLUnsafe(args.markup);
      return Component.noop;
    }),
);

// ---------- Drawing ----------

export const mergeSourceAttrs = (
  node               ,
  overrideAttrs                         ,
)                         => {
  const merged                         = {
    ...(node.marks ?? EMPTY_MARKS),
    ...node.attrs,
  };
  if (overrideAttrs) {
    for (const [name, value] of Object.entries(overrideAttrs)) {
      if (value === false || value === null || value === undefined) delete merged[name];
      else merged[name] = value === true ? "" : value;
    }
  }
  return merged;
};

/** Draw one `SourceElement` (with optional attribute/prop/event/children overrides) or
 *  a `readonly SourceNode[]` list inside any Effect UI view. */














export function drawSource     (
  h             ,
  target                                    ,
  overrides                ,
)          {
  if (Array.isArray(target)) return drawNodes(h, target                         );
  if (typeof target === "string") return target;
  return drawElement(h                 , target                 , overrides);
}

/** The views of `nodes` as `h` draws them, as a view's children or a slot's content. */
export const drawNodes =      (h             , nodes                       )        =>
  nodes.map((node) =>
    typeof node === "string" ? node : drawElement(h                 , node),
  )         ;

const drawElement = (
  h               ,
  node               ,
  overrides                ,
)          => {
  if (!node.opaque && upgrades(node.tag) && renderSeat)
    return renderSeat(h, node, overrides);
  let element = h
    .el(node.tag)
    .key(overrides?.key ?? node.key)
    .attrs(mergeSourceAttrs(node, overrides?.attrs))
    .prop("lfSourceNode"         , node         );
  if (overrides?.props) {
    for (const [name, value] of Object.entries(overrides.props))
      element = element.prop(name         , value         );
  }
  if (overrides?.on) {
    for (const [event, handler] of Object.entries(overrides.on))
      if (handler !== undefined) element = element.on(event         , handler         );
  }
  if (node.shadow) element = element.onMount(DeclaredShadow(node.shadow)         )         ;
  if (node.opaque)
    return element.onMount(OpaqueMount({ markup: node.markup ?? "" })         );
  if (node.markup !== undefined) {
    element = element.prop("innerHTML"         , node.markup         );
    return node.tag === "template"
      ? element
      : element.onMount(Redressed({ markup: node.markup })         );
  }
  return element.children(
    overrides?.children !== undefined
      ? (overrides.children         )
      : drawNodes(h, node.children),
  );
};

/** Several nodes drawn where a view would draw one, as a tree draws the children of its
 *  container and a seat its element's: `Contents(h, { slots: { content: [...] } })`. */
export const Contents = Html.component({
  name: "leaf/Contents",
  model: Schema.Null,
  message: Schema.Never,
  slots: ["content"],
}).make({
  init: () => null,
  update: {},
  view: (h) => h.slots.content,
});

/** Single-tree authored markup component (no `Seats` registry atom — each widget
 *  `Seat` loads its own module lazily via `Component.lazy`). */
export const AuthoredTree = Html.component({
  name: "leaf/AuthoredTree",
  props: Schema.Struct({ nodes: SourceNodes }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => Contents(h, { slots: { content: drawNodes(h, h.props.nodes) } }),
});

let trees = 0;

/** Mount an `AuthoredTree` drawing `nodes` directly as `container`'s children. */
export function mountTree(
  container         ,
  nodes                       ,
  failed                           = () => {},
) {
  const scope = Scope.makeUnsafe();
  container.replaceChildren();
  const root                                                               =
    Effect.runSync(
      mountRoot(AuthoredTree, { nodes }, container, {
        key: `tree-${++trees}`,
        fallback: (failure, h) => {
          queueMicrotask(() => failed(failure.cause));
          return h.span;
        },
      }).pipe(Scope.provide(scope)),
    );
  return {
    revise: (next                       ) => root.setProps({ nodes: next }),
    close: () => void Effect.runFork(Scope.close(scope, Exit.void)),
  };
}

/** All authored element ids inside `root`'s `Source` subtree (skipping inert
 *  `<template>` and opaque custom-element subtrees). */
export const sourceSubtreeIds = (root               )              => {
  const ids = new Set        ();
  const visit = (node               ) => {
    if (node.attrs.id) ids.add(node.attrs.id);
    if (node.tag === "template" || node.opaque) return;
    for (const child of node.children) if (typeof child !== "string") visit(child);
  };
  visit(root);
  return ids;
};
