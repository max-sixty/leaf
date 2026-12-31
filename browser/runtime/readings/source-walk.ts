/* Pure source-tree walk and component-shape rules shared by the browser runtime
   (`readings/authored-tree.ts`) and server-side rendering (`server/serving/ssr.ts`),
   with no DOM, `/vendor/`, Node, Bun, or Effect imports.

   Each runtime supplies a small `WalkAdapter` over its own DOM representation (native
   DOM nodes in the browser, `parse5` nodes with `css-select` on the server), so key
   advancement, `holdsMarkup`, opaque custom elements, declarative shadow templates,
   formula classification, declared marks, pane-body/scroll-surface marks, external links,
   `view` membership, and Effect UI component wrapping have one canonical definition. */
import type { WidgetDeclaration } from "../../types/contract.js";
import {
  PAGE_PAINT_ATTRIBUTE,
  RUNTIME_PAINT_ATTRIBUTE,
  RUNTIME_PROJECTED_ATTRIBUTE,
} from "../base/page-paint.js";
import {
  DRAWING_TAGS,
  hasFormulaClass,
  opensElsewhereUrl,
} from "../shared/html-elements.js";
import { isExecutableScript } from "../shared/script-kind.js";
import { marks as kernelMarks } from "../state/kernel-facts.js";
import {
  computeDeclaredMarks,
  isOpaqueTag,
  scrolls,
  type MarkableElement,
} from "./declared-marks.js";

const HTML_NS = "http://www.w3.org/1999/xhtml";
export const SHADOW_MODE_RE = /^(open|closed)$/i;

const DRAWING_TAG_SET: ReadonlySet<string> = new Set(DRAWING_TAGS);

export type ShadowSpec = Readonly<{
  delegatesFocus: boolean;
  clonable: boolean;
  serializable: boolean;
  markup: string;
}>;

export type RawSourceElement = {
  tag: string;
  key: string;
  attrs: Readonly<Record<string, string>>;
  children: (RawSourceElement | string)[];
  markup?: string | undefined;
  shadow?: ShadowSpec | undefined;
  hasShadow?: boolean | undefined;
  opaque?: boolean | undefined;
  holdsMarkup?: boolean | undefined;
  ns?: string | undefined;
  code?: true | undefined;
  view?: true | undefined;
  marks?: Readonly<Record<string, string>> | undefined;
  inReadonly?: boolean | undefined;
};

export type TransformContext<N, E extends N> = {
  readonly parentElement: E | undefined;
  readonly ns: string | undefined;
  readonly insideTemplate: boolean;
  readonly walkFragment: (
    nodes: Iterable<N>,
    keyOf: (element: E) => string,
  ) => (RawSourceElement | string)[];
};

export type WalkAdapter<N, E extends N> = {
  readonly isText: (node: N) => boolean;
  readonly textOf: (node: N) => string;
  readonly isElement: (node: N) => node is E;
  readonly tagOf: (element: E) => string;
  /** Raw attributes, with `xlink:href` normalized to `href` when `href` is absent. */
  readonly attrsOf: (element: E) => Record<string, string>;
  readonly namespaceOf: (element: E) => string | null | undefined;
  /** Child nodes of `element` (for `<template>`, its `content.childNodes`). */
  readonly childNodesOf: (element: E) => Iterable<N>;
  /** Inner markup of a `holdsMarkup` element. */
  readonly innerMarkupOf: (element: E) => string;
  /** Markup of an opaque element (excluding attached/top-level shadow templates). */
  readonly opaqueMarkupOf: (element: E) => string;
  /** Extract a live attached shadow root or declarative shadow `<template>`. */
  readonly extractShadow?:
    | ((element: E) => {
        readonly shadow: ShadowSpec;
        readonly consumedTemplate: N | null;
      } | null)
    | undefined;
  /** Keep declarative shadow `<template>` elements and `holdsMarkup`/`opaque` children
   *  in `children` without advancing `keyOf` (SSR). */
  readonly keepRawChildren?: boolean | undefined;
  /** Compile a `views.members` selector once per parent. */
  readonly compileMatcher: (selector: string) => (element: E) => boolean;
  /** Plain text of `markup` when checking `showsWords` on an external link. */
  readonly markupTextOf?: ((tag: string, markup: string) => string) | undefined;
  /** Base URL (and optional origin) for `opensElsewhereUrl`. */
  readonly baseUrl: string;
  readonly origin?: string | undefined;
};

export type WalkTreeOptions<N, E extends N> = {
  readonly declarations: Readonly<Record<string, WidgetDeclaration | undefined>>;
  readonly surface: "page" | "message";
  readonly keyOf: (element: E) => string;
  readonly transformElement?:
    | ((
        element: E,
        key: string,
        context: TransformContext<N, E>,
      ) => RawSourceElement | null)
    | undefined;
};

const isFormulaElement = (
  tag: string,
  attrs: Readonly<Record<string, string>>,
): boolean => tag === "code" && hasFormulaClass(attrs.class);

/** Whether an element is a declarative shadow `<template shadowrootmode="open|closed">`. */
export const isShadowTemplateSpec = (
  tag: string,
  attrs: Readonly<Record<string, string>>,
): boolean => tag === "template" && SHADOW_MODE_RE.test(attrs.shadowrootmode ?? "");

/** Walk authored nodes into marked `RawSourceElement` / string trees using one shared
 *  set of rules across the browser and server runtimes. */
export function walkSourceTree<N, E extends N>(
  nodes: Iterable<N>,
  adapter: WalkAdapter<N, E>,
  options: WalkTreeOptions<N, E>,
): (RawSourceElement | string)[] {
  const { declarations, surface, keyOf, transformElement } = options;

  // Match browser `element.querySelectorAll("*")`: do not descend into `<template>`.
  const hasDeclaredDescendant = (element: E): boolean => {
    for (const child of adapter.childNodesOf(element)) {
      if (!adapter.isElement(child)) continue;
      const childTag = adapter.tagOf(child);
      if (Object.hasOwn(declarations, childTag)) return true;
      if (childTag !== "template" && hasDeclaredDescendant(child)) return true;
    }
    return false;
  };

  const hasCodeChild = (element: E): boolean => {
    for (const child of adapter.childNodesOf(element)) {
      if (adapter.isElement(child) && adapter.tagOf(child) === "code") return true;
    }
    return false;
  };

  const hasShadowChild = (element: E): boolean => {
    for (const child of adapter.childNodesOf(element)) {
      if (!adapter.isElement(child)) continue;
      if (isShadowTemplateSpec(adapter.tagOf(child), adapter.attrsOf(child))) {
        return true;
      }
    }
    return false;
  };

  // Whether a view leaves `element`'s inner markup atomic (`innerHTML`). MathML is NOT
  // included: Effect UI creates its elements in their own namespace.
  // A `<pre>` containing any declared widget walks its children normally so nested
  // widgets stay live instead of inert markup.
  const holdsMarkup = (
    element: E,
    tag: string,
    attrs: Readonly<Record<string, string>>,
  ): boolean =>
    tag === "template" ||
    isFormulaElement(tag, attrs) ||
    (tag === "pre" && !hasDeclaredDescendant(element));

  const walkChildren = (
    childNodes: Iterable<N>,
    childKeyOf: ((element: E) => string) | null,
    parentElement: E | undefined,
    members: string | undefined,
    insideTemplate: boolean,
    opaque: boolean,
    consumedTemplate: N | null,
  ): (RawSourceElement | string)[] => {
    const matchMember = members === undefined ? null : adapter.compileMatcher(members);
    const children: (RawSourceElement | string)[] = [];
    for (const child of childNodes) {
      if (child === consumedTemplate) continue;
      if (adapter.isText(child)) {
        children.push(adapter.textOf(child));
      } else if (adapter.isElement(child)) {
        const declaresRoot =
          !opaque &&
          adapter.keepRawChildren === true &&
          isShadowTemplateSpec(adapter.tagOf(child), adapter.attrsOf(child));
        const mapped = walkElement(
          child,
          declaresRoot ? null : childKeyOf,
          parentElement,
          insideTemplate,
        );
        if (!mapped) continue;
        if (!declaresRoot && matchMember?.(child)) mapped.view = true;
        children.push(mapped);
      }
    }
    return children;
  };

  const walkFragment = (
    fragmentNodes: Iterable<N>,
    fragmentKeyOf: (element: E) => string,
  ): (RawSourceElement | string)[] =>
    walkChildren(
      fragmentNodes,
      fragmentKeyOf,
      undefined,
      undefined,
      false,
      false,
      null,
    );

  const walkElement = (
    element: E,
    currentKeyOf: ((element: E) => string) | null,
    parentElement: E | undefined,
    insideTemplate: boolean,
  ): RawSourceElement | null => {
    const attrs = Object.freeze(adapter.attrsOf(element));
    const tag = adapter.tagOf(element);
    if (tag === "script" && isExecutableScript(attrs) && !insideTemplate) {
      return null;
    }
    const rawNs = adapter.namespaceOf(element);
    const ns = rawNs && rawNs !== HTML_NS ? rawNs : undefined;
    const key = currentKeyOf ? currentKeyOf(element) : "";
    if (transformElement) {
      const transformed = transformElement(element, key, {
        parentElement,
        ns,
        insideTemplate,
        walkFragment,
      });
      if (transformed) return transformed;
    }

    if (isOpaqueTag(tag, ns, declarations)) {
      const children = adapter.keepRawChildren
        ? walkChildren(
            adapter.childNodesOf(element),
            null,
            element,
            undefined,
            insideTemplate,
            true,
            null,
          )
        : [];
      return {
        tag,
        key,
        attrs,
        children,
        markup: adapter.opaqueMarkupOf(element),
        opaque: true,
        ...(ns && { ns }),
      };
    }

    const extracted = adapter.extractShadow ? adapter.extractShadow(element) : null;
    const hasShadow =
      extracted !== null ||
      (adapter.keepRawChildren === true && hasShadowChild(element));
    const code = !ns && tag === "pre" && hasCodeChild(element);
    const isShadowTemplate = isShadowTemplateSpec(tag, attrs);
    const nextInsideTemplate =
      insideTemplate || (tag === "template" && !isShadowTemplate);

    if (holdsMarkup(element, tag, attrs)) {
      const children = adapter.keepRawChildren
        ? walkChildren(
            adapter.childNodesOf(element),
            null,
            element,
            undefined,
            nextInsideTemplate,
            false,
            extracted?.consumedTemplate ?? null,
          )
        : [];
      const markup =
        adapter.keepRawChildren && (hasShadow || tag === "template")
          ? undefined
          : adapter.innerMarkupOf(element);
      return {
        tag,
        key,
        attrs,
        children,
        ...(markup !== undefined && { markup }),
        holdsMarkup: true,
        ...(ns && { ns }),
        ...(code && { code: true as const }),
        ...(extracted && { shadow: extracted.shadow }),
        ...(hasShadow && { hasShadow: true }),
      };
    }

    const members = declarations[tag]?.views?.members;
    const children = walkChildren(
      adapter.childNodesOf(element),
      currentKeyOf,
      element,
      members,
      nextInsideTemplate,
      false,
      extracted?.consumedTemplate ?? null,
    );
    return {
      tag,
      key,
      attrs,
      children,
      ...(ns && { ns }),
      ...(code && { code: true as const }),
      ...(extracted && { shadow: extracted.shadow }),
      ...(hasShadow && { hasShadow: true }),
    };
  };

  const raw = walkChildren(nodes, keyOf, undefined, undefined, false, false, null);

  const declaredMarks = computeDeclaredMarks(
    raw as readonly (MarkableElement | string)[],
    declarations,
    surface,
  );

  const showsWords = (node: RawSourceElement | string): boolean => {
    if (typeof node === "string") return /\S/.test(node);
    if (node.tag === "template" || DRAWING_TAG_SET.has(node.tag)) return false;
    if (node.markup === undefined || node.children.length > 0) {
      return node.children.some(showsWords);
    }
    return adapter.markupTextOf
      ? /\S/.test(adapter.markupTextOf(node.tag, node.markup))
      : false;
  };

  // Stamp computed marks, external links (`opensElsewhereUrl`), pane scroll marks, and
  // `inReadonly` onto each walked node in place. A link that leaves the page opens in a
  // new tab where its author set no `target`, so the page stays open; the author's
  // `target` outranks the mark (`mergeSourceAttrs`).
  const annotateNode = (
    node: RawSourceElement,
    inReadonly: boolean,
    paneBody: boolean,
  ): void => {
    const marks: Record<string, string> = {
      ...(declaredMarks.get(node as MarkableElement) ?? {}),
    };
    if (
      node.tag === "a" &&
      Object.hasOwn(node.attrs, "href") &&
      opensElsewhereUrl(node.attrs.href!, adapter.baseUrl, adapter.origin)
    ) {
      marks[RUNTIME_PROJECTED_ATTRIBUTE.target] = "_blank";
      if (!node.ns && showsWords(node)) marks[RUNTIME_PAINT_ATTRIBUTE.external] = "";
    }
    const isPane = marks[kernelMarks["reading-role"].attribute] === "pane";
    if (isPane) marks[PAGE_PAINT_ATTRIBUTE.scrollHost] = "body";
    if (paneBody) marks[PAGE_PAINT_ATTRIBUTE.scrollSurface] = "body";
    else if (scrolls(node, marks)) marks[PAGE_PAINT_ATTRIBUTE.scrollSurface] ??= "";
    const childReadonly =
      inReadonly || Object.hasOwn(marks, kernelMarks.demo.attribute);
    let foundPaneBody = false;
    for (const child of node.children) {
      if (typeof child === "string") continue;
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
      annotateNode(child, childReadonly, markBody);
    }
    if (Object.keys(marks).length) node.marks = Object.freeze(marks);
    node.inReadonly = inReadonly;
  };

  for (const node of raw) {
    if (typeof node !== "string") annotateNode(node, false, false);
  }
  return raw;
}

/** Merge a source element's computed marks, `data-lf-view`, authored attributes, and
 *  optional view overrides (authored attributes outrank marks; overrides outrank both). */
export const mergeSourceAttrs = (
  node: Readonly<{
    marks?: Readonly<Record<string, string>> | undefined;
    view?: true | undefined;
    attrs: Readonly<Record<string, string>>;
  }>,
  overrideAttrs?: Readonly<Record<string, string | boolean | null | undefined>>,
): Record<string, string> => {
  const merged: Record<string, string> = {
    ...node.marks,
    ...(node.view && { [PAGE_PAINT_ATTRIBUTE.viewMember]: "" }),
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

/** Effect UI wrapper decision shared by `authored-tree.ts` and `server/serving/ssr.ts`. */
export const elementDrawKind = (
  node: Readonly<{ tag: string; opaque?: boolean | undefined }>,
  attrs: Readonly<Record<string, string>>,
  isUpgraded: boolean,
): { readonly isGroup: boolean; readonly kind: "widget-host" | "icon" | "plain" } => ({
  isGroup:
    attrs[kernelMarks["reading-role"].attribute] === "group" && Boolean(attrs.id),
  kind:
    !node.opaque && isUpgraded
      ? "widget-host"
      : !node.opaque && node.tag === "lf-icon"
        ? "icon"
        : "plain",
});

/** Whether a plain element wraps in `leaf/FirstMarkup` -> `leaf/ReadingRegions`. */
export const usesFirstMarkup = (
  node: Readonly<{
    tag: string;
    markup?: string | undefined;
    shadow?: ShadowSpec | undefined;
    hasShadow?: boolean | undefined;
  }>,
  hasOverridesChildren = false,
): boolean =>
  !hasOverridesChildren &&
  node.markup !== undefined &&
  !node.shadow &&
  !node.hasShadow &&
  node.tag !== "template";
