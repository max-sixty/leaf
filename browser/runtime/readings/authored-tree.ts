/* Authored markup represented as immutable `Source` values and drawn as one Effect UI
   tree (`AuthoredTree`), shared by the page body (`records/leaf-root.ts`) and agent
   thread messages (`records/thread/messages.ts`).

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
   - `<template>` (non-shadow), `<pre>`, `<code class="language-math">`, and rendered
     Markdown bodies (`node.markup !== undefined`): populate `.prop("innerHTML",
     node.markup)`; all except `<template>` attach `CodeBlock` to dress lines, syntax
     highlighting, and formulas on mount and whenever `markup` changes.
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
  Renderer,
  Schema,
  Scope,
  Stream,
  Subscription,
} from "/vendor/effect-ui.js";
import { isMediaOnlySource, opensElsewhere } from "../base/links.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { Contents, strictRef } from "../lib/effect-helpers.js";
import { PendingTaskEvent } from "../lib/pending-task.js";
import { elementDeclarations, upgrades } from "../state/registry.js";
import { PAGE_OUTPUT_SCOPE, type OutputScope } from "../state/widget-output.js";
import type { WidgetDeclaration } from "../../types/contract.js";
import { computeDeclaredMarks, type MarkableElement } from "./declared-marks.js";
import { dressCode } from "./code-dressing.js";
import { mountRoot } from "./effect-root.js";

export type DeclaredShadowSpec = Readonly<{
  mode: "open" | "closed";
  delegatesFocus: boolean;
  clonable: boolean;
  serializable: boolean;
  markup: string;
}>;

/** An authored element as plain immutable data (the header). */
export type SourceElement = Readonly<{
  tag: string;
  key: string;
  attrs: Readonly<Record<string, string>>;
  marks?: Readonly<Record<string, string>> | undefined;
  children: readonly SourceNode[];
  markup?: string | undefined;
  shadow?: DeclaredShadowSpec | undefined;
  opaque?: boolean | undefined;
  ns?: string | undefined;
  scope?: OutputScope | undefined;
  inExhibit?: boolean | undefined;
}>;
export type SourceNode = SourceElement | string;

export type ExtractedScript = Readonly<{
  attrs: Readonly<Record<string, string>>;
  text: string;
}>;

export type DrawOverrides = Readonly<{
  attrs?: Readonly<Record<string, string | boolean | null | undefined>>;
  children?: unknown;
}>;

/** Source in a component's props or a Mount's args, compared by reference (`sealed`). */
export const SourceNodes = strictRef<readonly SourceNode[]>(
  (value): value is readonly SourceNode[] => Array.isArray(value),
);
export const SourceElementRef = strictRef<SourceElement>(
  (value): value is SourceElement => typeof value === "object" && value !== null,
);

const NO_CHILDREN: readonly SourceNode[] = Object.freeze([]);
const EMPTY_MARKS: Readonly<Record<string, string>> = Object.freeze({});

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
const isExecutableScriptAttrs = (attrs: Readonly<Record<string, string>>): boolean => {
  if (Object.hasOwn(attrs, "data-lf-runtime") || Object.hasOwn(attrs, "nomodule"))
    return false;
  const kind = (attrs.type ?? "").trim().toLowerCase();
  return kind === "module" || JAVASCRIPT_TYPES.has(kind);
};

const elementAttrs = (element: Element): Record<string, string> => {
  const attrs: Record<string, string> = {};
  // Works around Effect: Effect UI writes no attribute in a namespace.
  // It sets `xlink:href` as a plain attribute, which SVG ignores, and SVG reads `href`
  // as `xlink:href`, so an authored `xlink:href` draws as `href` unless an explicit
  // `href` is also present. Removed by Effect UI writing `xlink:` attributes with
  // `setAttributeNS` (Effect-TS/effect#11760).
  for (const { name, value } of element.attributes) {
    if (name === "xlink:href" && element.hasAttribute("href")) continue;
    attrs[name === "xlink:href" ? "href" : name] = value;
  }
  return attrs;
};

/** Extract executable authored `<script>` elements from `root` in document order
 *  (skipping `<template>` contents). */
export function extractExecutableScripts(root: ParentNode): readonly ExtractedScript[] {
  const scripts: ExtractedScript[] = [];
  const visit = (parent: ParentNode) => {
    for (const child of parent.childNodes) {
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const el = child as Element;
      if (el.localName === "template") continue;
      if (el.localName === "script") {
        const attrs = elementAttrs(el);
        if (isExecutableScriptAttrs(attrs))
          scripts.push(
            Object.freeze({ attrs: Object.freeze(attrs), text: el.textContent ?? "" }),
          );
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
const holdsMarkup = (
  element: Element,
  declarations?: Readonly<Record<string, WidgetDeclaration | undefined>>,
): boolean => {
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
export const sealed = <T extends object>(value: T): T => {
  Equal.byReferenceUnsafe(value);
  return Object.freeze(value);
};

const shadowTemplateHtml = (root: ShadowRoot): string => {
  const flags =
    (root.delegatesFocus ? " shadowrootdelegatesfocus" : "") +
    (root.clonable ? " shadowrootclonable" : "") +
    (root.serializable ? " shadowrootserializable" : "");
  return `<template shadowrootmode="${root.mode}"${flags}>${root.innerHTML}</template>`;
};

const extractShadow = (
  element: Element,
): { shadow: DeclaredShadowSpec; consumedTemplate: Element | null } | null => {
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

type WalkOptions = {
  readonly declarations?: Readonly<Record<string, WidgetDeclaration | undefined>>;
  readonly scope?: OutputScope;
  readonly keyOf?: (element: Element) => string;
  readonly transformElement?: (element: Element, key: string) => SourceElement | null;
};

type MutableSource = {
  tag: string;
  key: string;
  attrs: Readonly<Record<string, string>>;
  children: (MutableSource | string)[];
  markup?: string | undefined;
  shadow?: DeclaredShadowSpec | undefined;
  opaque?: boolean | undefined;
  ns?: string | undefined;
};

const isOpaqueTag = (
  element: Element,
  declarations: Readonly<Record<string, WidgetDeclaration | undefined>>,
): boolean => {
  const tag = element.localName;
  if (element.namespaceURI && element.namespaceURI !== HTML_NS) return false;
  return tag.includes("-") && tag !== "lf-age" && !Object.hasOwn(declarations, tag);
};

/** Walk DOM `nodes` (e.g. `<template id="lf-source">.content` or a detached
 *  `setHTMLUnsafe` element) into immutable, marked `SourceNode[]`. */
export function walkSource(
  root: ParentNode | Iterable<Node>,
  options: WalkOptions = {},
): readonly SourceNode[] {
  const declarations: Readonly<Record<string, WidgetDeclaration | undefined>> =
    options.declarations ?? Object.fromEntries(elementDeclarations());
  const scope = options.scope ?? PAGE_OUTPUT_SCOPE;
  const surface = scope.kind;
  const keyOf = options.keyOf ?? freshKey;
  const transform = options.transformElement;

  const walkElement = (element: Element): MutableSource | null => {
    const attrs = Object.freeze(elementAttrs(element));
    if (element.localName === "script" && isExecutableScriptAttrs(attrs)) return null;
    const ns =
      element.namespaceURI && element.namespaceURI !== HTML_NS
        ? element.namespaceURI
        : undefined;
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
        };
      }
    }
    if (isOpaqueTag(element, declarations)) {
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
        ...(ns && { ns }),
        ...(extractedShadow && { shadow: extractedShadow.shadow }),
      };
    }
    const children: (MutableSource | string)[] = [];
    for (const child of element.childNodes) {
      if (child === extractedShadow?.consumedTemplate) continue;
      if (child.nodeType === Node.TEXT_NODE) {
        children.push((child as Text).data);
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const mapped = walkElement(child as Element);
        if (mapped) children.push(mapped);
      }
    }
    return {
      tag: element.localName,
      key,
      attrs,
      children,
      ...(ns && { ns }),
      ...(extractedShadow && { shadow: extractedShadow.shadow }),
    };
  };

  const iterable = Symbol.iterator in root ? root : root.childNodes;
  const raw: (MutableSource | string)[] = [];
  for (const node of iterable) {
    if (node.nodeType === Node.TEXT_NODE) raw.push((node as Text).data);
    else if (node.nodeType === Node.ELEMENT_NODE) {
      const mapped = walkElement(node as Element);
      if (mapped) raw.push(mapped);
    }
  }

  const declaredMarks = computeDeclaredMarks(
    raw as readonly (MarkableElement | string)[],
    declarations,
    surface,
  );

  // Stamp pane scroll marks and external links (`opensElsewhere`) onto
  // `declaredMarks` in the same pass, then freeze bottom-up with `inExhibit` top-down.
  const freezeNode = (
    node: MutableSource,
    inExhibit: boolean,
    paneBody: boolean,
  ): SourceElement => {
    const marks: Record<string, string> = {
      ...(declaredMarks.get(node as MarkableElement) ?? {}),
    };
    // An HTML link only, as `markExternalLink`: an SVG `<a>` draws no `::after` mark,
    // and pure media links stay unmarked.
    if (node.tag === "a" && !node.ns && Object.hasOwn(node.attrs, "href")) {
      if (opensElsewhere(node.attrs.href!) && !isMediaOnlySource(node.children))
        marks[PAGE_PAINT_ATTRIBUTE.external] = "";
    }
    const isPane = marks["data-lf-reading-role"] === "pane";
    if (isPane) marks[PAGE_PAINT_ATTRIBUTE.scrollHost] = "body";
    if (paneBody) marks[PAGE_PAINT_ATTRIBUTE.scrollSurface] = "body";
    const childExhibit = inExhibit || Object.hasOwn(marks, "data-lf-exhibit");
    let foundPaneBody = false;
    const frozenChildren: SourceNode[] = node.children.map((child) => {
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
    const frozenMarks = Object.keys(marks).length ? Object.freeze(marks) : undefined;
    return sealed({
      tag: node.tag,
      key: node.key,
      attrs: node.attrs,
      ...(frozenMarks && { marks: frozenMarks }),
      children: frozenChildren.length ? sealed(frozenChildren) : NO_CHILDREN,
      ...(node.markup !== undefined && { markup: node.markup }),
      ...(node.shadow && { shadow: node.shadow }),
      ...(node.opaque && { opaque: true }),
      ...(node.ns && { ns: node.ns }),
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

const indexParents = new WeakMap<
  ReadonlyMap<string, unknown>,
  ReadonlyMap<SourceElement, SourceElement>
>();
const indexKeys = new WeakMap<
  ReadonlyMap<string, unknown>,
  ReadonlyMap<string, SourceElement>
>();

/** Index every authored element carrying an `id` in `nodes` (skipping `<template>` and
 *  opaque custom-element interiors) and record each element's parent `SourceElement`
 *  and stable Seat key (`node.key`) for O(1) lookups without extra tree scans. */
export function indexSourceById(
  nodes: readonly SourceNode[],
): Map<string, SourceElement> {
  const map = new Map<string, SourceElement>();
  const parents = new Map<SourceElement, SourceElement>();
  const byKey = new Map<string, SourceElement>();
  const visit = (node: SourceElement, parent: SourceElement | null) => {
    if (parent) parents.set(node, parent);
    if (node.attrs.id) map.set(node.attrs.id, node);
    byKey.set(node.key, node);
    if (node.tag === "template" || node.opaque) return;
    for (const child of node.children)
      if (typeof child !== "string") visit(child, node);
  };
  for (const node of nodes) if (typeof node !== "string") visit(node, null);
  indexParents.set(map, parents);
  indexKeys.set(map, byKey);
  return map;
}

const NO_PARENTS: ReadonlyMap<SourceElement, SourceElement> = new Map();
const NO_KEYS: ReadonlyMap<string, SourceElement> = new Map();

export const sourceParentsOf = (
  index: ReadonlyMap<string, unknown>,
): ReadonlyMap<SourceElement, SourceElement> => indexParents.get(index) ?? NO_PARENTS;

export const sourceKeysOf = (
  index: ReadonlyMap<string, unknown>,
): ReadonlyMap<string, SourceElement> => indexKeys.get(index) ?? NO_KEYS;

/** Extract the plain text of a `content: data` element's direct `<pre>` child from
 *  `SourceElement` (matching `lib/data-body.ts`). */
export function sourceDataBody(node: SourceElement): string | null {
  const pre = node.children.find(
    (child): child is SourceElement => typeof child !== "string" && child.tag === "pre",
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
export function sourceText(node: SourceNode): string {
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

export type SeatRenderer = (
  h: Html.H<never>,
  node: SourceElement,
  overrides?: DrawOverrides,
) => unknown;

let renderSeat: SeatRenderer | null = null;

/** Install the shared `Seat` component renderer (`host/widget-seat.ts`). */
export const setSeatRenderer = (renderer: SeatRenderer | null) => {
  renderSeat = renderer;
};

export type SeatFlushHook = Readonly<{
  before: (revising: boolean) => void;
  after: () => void;
  dispose?: () => void;
}>;

let seatFlushFactory: (() => SeatFlushHook) | null = null;

/** Install the tree-level `Renderer.onFlush` focus hook factory (`host/widget-seat.ts`). */
export const setSeatFlushFactory = (factory: (() => SeatFlushHook) | null) => {
  seatFlushFactory = factory;
};

/** Tree-level `Renderer.onFlush` subscription keeping focus across widget redraws. */
export const seatFocusSubscription = (
  consumeRevising?: () => boolean,
): Subscription.Subscription<never> =>
  Subscription.make("leaf/SeatFocus", [], () =>
    Stream.suspend(() => {
      const hook = seatFlushFactory?.();
      if (!hook) return Stream.empty;
      return Stream.fromEffect(
        Effect.scoped(
          Effect.gen(function* () {
            yield* Effect.addFinalizer(() => Effect.sync(() => hook.dispose?.()));
            yield* Renderer.onFlush({
              before: () => hook.before(consumeRevising?.() ?? false),
              after: hook.after,
            });
            return yield* Effect.never;
          }),
        ),
      );
    }),
  );

// ---------- Mounts for atomic markup, declarative shadows, and opaque custom elements ----------

const dressBlock = (element: Element) => {
  element.dispatchEvent(new PendingTaskEvent(dressCode(element)));
};

/** Dresses an atomic code, math, or rendered Markdown block (line boxing, syntax
 *  highlighting, formula typesetting) on mount and whenever a live revision changes its
 *  markup, leaving unchanged blocks untouched. Dispatches `pending-task` so existing
 *  presentation readiness awaits completion on boot and revisions alike. */
const CodeBlock = Mount.make(
  "leaf/CodeBlock",
  { args: { markup: Schema.String } },
  (element: Element, _args, changes) =>
    Stream.runForEach(changes, () => Effect.sync(() => dressBlock(element))).pipe(
      Effect.as(Component.noop),
    ),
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
  (host: Element, args, changes) => {
    let root: ShadowRoot | null = host.shadowRoot;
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

/** Populates an undeclared custom element once via `setHTMLUnsafe` without diffing inside,
 *  and dresses any code or formula blocks it contains. */
const OpaqueMount = Mount.make(
  "leaf/OpaqueMount",
  { args: { markup: Schema.String } },
  (element: Element, args) =>
    Effect.sync(() => {
      if (args.markup) {
        element.setHTMLUnsafe(args.markup);
        dressBlock(element);
      }
      return Component.noop;
    }),
);

// ---------- Drawing ----------

export const mergeSourceAttrs = (
  node: SourceElement,
  overrideAttrs?: DrawOverrides["attrs"],
): Record<string, string> => {
  const merged: Record<string, string> = {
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

const drawSourceNode = <Msg>(h: Html.H<Msg>, node: SourceNode): unknown =>
  typeof node === "string"
    ? /\S/.test(node)
      ? h.span
          .attr("data-lf-authored", "text")
          .style({ display: "contents" })
          .children(node)
      : node
    : drawElement(h as Html.H<never>, node);

/** Draw one `SourceElement` (with optional attribute/children overrides) or a
 *  `readonly SourceNode[]` list inside any Effect UI view. Non-whitespace bare strings
 *  get `<span data-lf-authored="text" style="display: contents">` so direct authored text
 *  placed beside widget-drawn text inside `<tag>` stays structurally authored and never
 *  coalesces with adjacent generated strings. */
export function drawSource<Msg>(
  h: Html.H<Msg>,
  target: SourceElement,
  overrides?: DrawOverrides,
): never;
export function drawSource<Msg>(h: Html.H<Msg>, target: readonly SourceNode[]): never;
export function drawSource<Msg>(
  h: Html.H<Msg>,
  target: SourceNode,
  overrides?: DrawOverrides,
): never;
export function drawSource<Msg>(
  h: Html.H<Msg>,
  target: SourceNode | readonly SourceNode[],
  overrides?: DrawOverrides,
): unknown {
  if (Array.isArray(target))
    return (target as readonly SourceNode[]).map((node) => drawSourceNode(h, node));
  if (typeof target === "string") return drawSourceNode(h, target);
  return drawElement(h as Html.H<never>, target as SourceElement, overrides);
}

/** The views of `nodes` as `h` draws them, as a view's children or a slot's content. */
export const drawNodes = <Msg>(h: Html.H<Msg>, nodes: readonly SourceNode[]): never =>
  nodes.map((node) =>
    typeof node === "string" ? node : drawElement(h as Html.H<never>, node),
  ) as never;

const drawElement = (
  h: Html.H<never>,
  node: SourceElement,
  overrides?: DrawOverrides,
): unknown => {
  if (!node.opaque && upgrades(node.tag) && renderSeat)
    return renderSeat(h, node, overrides);
  let element = h
    .el(node.tag)
    .key(node.key)
    .attrs(mergeSourceAttrs(node, overrides?.attrs))
    .prop("lfSourceNode" as never, node as never);
  if (node.shadow)
    element = element.onMount(DeclaredShadow(node.shadow) as never) as never;
  if (node.opaque)
    return element.onMount(OpaqueMount({ markup: node.markup ?? "" }) as never);
  if (node.markup !== undefined) {
    element = element.prop("innerHTML" as never, node.markup as never);
    return node.tag === "template"
      ? element
      : element.onMount(CodeBlock({ markup: node.markup }) as never);
  }
  return element.children(
    overrides?.children !== undefined
      ? (overrides.children as never)
      : drawNodes(h, node.children),
  );
};

const ConsumeRevisingRef = strictRef<(() => boolean) | undefined>(
  (v): v is (() => boolean) | undefined => v === undefined || typeof v === "function",
);

/** Single-tree authored markup component (no `Seats` registry atom — each widget
 *  `Seat` loads its own module lazily via `Component.lazy`). */
const AuthoredTree = Html.component({
  name: "leaf/AuthoredTree",
  props: Schema.Struct({
    nodes: SourceNodes,
    consumeRevising: Schema.optional(ConsumeRevisingRef),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  subscriptions: ({ props }) => [seatFocusSubscription(props.consumeRevising)],
  view: (h) => Contents(h, { slots: { content: drawNodes(h, h.props.nodes) } }),
});

let trees = 0;

/** Mount an `AuthoredTree` drawing `nodes` directly as `container`'s children. */
export function mountTree(
  container: Element,
  nodes: readonly SourceNode[],
  failed: (cause: unknown) => void = () => {},
) {
  const scope = Scope.makeUnsafe();
  container.replaceChildren();
  let current = nodes;
  // `onFlush.before` runs when `AuthoredTree` begins rendering, before it patches a
  // `SeatRoot` with its new `node` prop (and thus before that seat's `SeatExternalFamily`
  // key moves). `revising` signals the flush hook to capture focus on the active seat chain.
  let revising = false;
  const consumeRevising = () => {
    const was = revising;
    revising = false;
    return was;
  };
  const root: Renderer.Root<
    null,
    never,
    { nodes: readonly SourceNode[]; consumeRevising?: () => boolean }
  > = Effect.runSync(
    mountRoot(AuthoredTree, { nodes, consumeRevising }, container, {
      key: `tree-${++trees}`,
      fallback: (failure, h) => {
        queueMicrotask(() => failed(failure.cause));
        return h.span;
      },
    }).pipe(Scope.provide(scope)),
  );
  return {
    revise: (next: readonly SourceNode[]) => {
      if (next === current) return;
      current = next;
      revising = true;
      root.setProps({ nodes: next, consumeRevising });
    },
    close: () => void Effect.runFork(Scope.close(scope, Exit.void)),
  };
}
