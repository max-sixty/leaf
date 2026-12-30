/**
 * Server-side rendering of authored `<body>` markup via Effect `HtmlServer.renderToHtml`,
 * producing HTML that `HtmlHydrate.hydrateEffect` adopts in place on the client
 * (`browser/runtime/document-root.ts`).
 *
 * Maps the already-parsed `scan.bodyElement` directly (no second HTML parse), reusing
 * `delivery.ts`'s URL/CSS/JS rebase callbacks and the browser runtime's pure helpers
 * (`page-paint.ts`, `declared-marks.ts`, `block-attributes.ts`). Uses zero-marker `bare`
 * server implementations for `leaf/Seat`, `leaf/Icon`, `AskingGroup`, and
 * `leaf/ReadingRegions`, plus `leaf/FirstMarkup` for non-`<template>` markup blocks and
 * a single empty `leaf/Chrome` slot so browser-only chrome stays off the server.
 */
import { Effect, Layer, Schema } from "effect";
import { Component, Feature, Head, type Renderer } from "effect/ui";
import { Html, HtmlHead, HtmlServer } from "effect/ui/html";
import * as parse5 from "parse5";
import {
  PAGE_PAINT_ATTRIBUTE,
  RUNTIME_PAINT_ATTRIBUTE,
  RUNTIME_PROJECTED_ATTRIBUTE,
} from "../../browser/runtime/base/page-paint";
import { blockAttributesFor } from "../../browser/runtime/readings/block-attributes";
import {
  computeDeclaredMarks,
  isOpaqueTag,
  scrolls,
  type MarkableElement,
} from "../../browser/runtime/readings/declared-marks";
import { bodyIsData } from "../../browser/runtime/shared/declared-fact";
import { isExecutableScript } from "../../browser/runtime/shared/script-kind";
import { marks as kernelMarks } from "../../browser/runtime/state/kernel-facts";
import { labelWords } from "../../browser/runtime/lib/words";
import type { WidgetDeclaration } from "../../browser/types/contract";
import {
  dataBodyText,
  elementAttrs,
  isHtmlElement,
  isHtmlTemplate,
  isHtmlText,
  isPlainTextScriptAttrs,
  type HtmlElement,
  type HtmlNode,
} from "../source/html";
import { renderMarkdownBody } from "../source/passages";
import { elementDeclaration, upgraded, type RegistryObject } from "../source/registry";
import { SCRIPTS_TEMPLATE_CLOSE, SCRIPTS_TEMPLATE_OPEN } from "./document-markers";

const HTML_NS = "http://www.w3.org/1999/xhtml";
const PAGE_ORIGIN = "https://page.invalid";
const MATH_CLASS_RE = /\blanguage-math\b/;
const SHADOW_MODE_RE = /^(open|closed)$/i;
// Mirrors `DRAWING_TAGS` in `browser/runtime/lib/shown-box.ts` (which touches `document`).
const DRAWING_TAGS = new Set([
  "audio",
  "canvas",
  "embed",
  "iframe",
  "img",
  "object",
  "svg",
  "video",
]);

export interface AuthoredRootMeta {
  readonly lang: string | null;
  readonly dir: string | null;
  readonly title: string;
}

export interface SsrRebase {
  readonly attrs: (
    tag: string,
    attrs: Readonly<Record<string, string>>,
  ) => Readonly<Record<string, string>> | null;
  readonly css: (css: string) => string;
  readonly sliceWithEdits: (start: number, end: number) => string;
}

export interface SsrResult {
  readonly html: string;
  readonly state: Renderer.State;
  readonly scriptsHtml: string;
}

interface SsrElement {
  readonly tag: string;
  readonly key: string;
  readonly attrs: Readonly<Record<string, string>>;
  marks?: Readonly<Record<string, string>> | undefined;
  readonly children: readonly SsrNode[];
  readonly markup?: string | undefined;
  readonly opaque: boolean;
  readonly hasShadow: boolean;
  readonly holdsMarkup: boolean;
  readonly code?: true | undefined;
  view: boolean;
  readonly ns: string | undefined;
}
type SsrNode = SsrElement | string;

const isFormulaElement = (
  tag: string,
  attrs: Readonly<Record<string, string>>,
): boolean => tag === "code" && MATH_CLASS_RE.test(attrs.class ?? "");

const hasDeclaredWidgetDescendant = (
  node: HtmlElement,
  registry: RegistryObject,
): boolean => {
  for (const child of node.childNodes) {
    if (!isHtmlElement(child)) continue;
    if (Object.hasOwn(registry, child.tagName)) return true;
    if (hasDeclaredWidgetDescendant(child, registry)) return true;
  }
  return false;
};

const matchesSimpleSelector = (
  selector: string,
  tag: string,
  attrs: Readonly<Record<string, string>>,
): boolean => {
  const parts = selector
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.some((part) => {
    const notMatch = /^:not\(([^)]+)\)$/.exec(part);
    if (notMatch !== null) {
      return !matchesSimpleSelector(notMatch[1]!, tag, attrs);
    }
    return part === tag;
  });
};

const opensElsewhere = (href: string): boolean => {
  const url = URL.parse(href, `${PAGE_ORIGIN}/`);
  return (
    url !== null &&
    (url.protocol === "http:" || url.protocol === "https:") &&
    url.origin !== PAGE_ORIGIN
  );
};

const rawAttrsOf = (element: HtmlElement): Record<string, string> => {
  const raw = elementAttrs(element);
  if (!Object.hasOwn(raw, "xlink:href")) return { ...raw };
  const attrs: Record<string, string> = {};
  for (const [name, value] of Object.entries(raw)) {
    if (name === "xlink:href" && Object.hasOwn(raw, "href")) continue;
    attrs[name === "xlink:href" ? "href" : name] = value;
  }
  return attrs;
};

const firstDataBody = (element: HtmlElement): string | undefined => {
  for (const child of element.childNodes) {
    if (!isHtmlElement(child)) continue;
    if (
      child.tagName === "pre" ||
      (child.tagName === "script" && isPlainTextScriptAttrs(elementAttrs(child)))
    ) {
      return dataBodyText(child);
    }
  }
  return undefined;
};

const toParse5Node = (node: SsrNode): parse5.DefaultTreeAdapterTypes.ChildNode => {
  if (typeof node === "string") {
    return { nodeName: "#text", value: node, parentNode: null };
  }
  const ns = (node.ns ??
    HTML_NS) as parse5.DefaultTreeAdapterTypes.Element["namespaceURI"];
  const attrs = Object.entries(node.attrs).map(([name, value]) => ({ name, value }));
  const childNodes = node.children.map(toParse5Node);
  if (node.tag === "template") {
    return {
      nodeName: "template",
      tagName: "template",
      attrs,
      namespaceURI: ns,
      childNodes: [],
      content: { nodeName: "#document-fragment", childNodes },
      parentNode: null,
    } as parse5.DefaultTreeAdapterTypes.Template;
  }
  return {
    nodeName: node.tag,
    tagName: node.tag,
    attrs,
    namespaceURI: ns,
    childNodes,
    parentNode: null,
  } as parse5.DefaultTreeAdapterTypes.Element;
};

const serializeSsrChildren = (children: readonly SsrNode[]): string =>
  parse5.serialize({
    nodeName: "#document-fragment",
    childNodes: children.map(toParse5Node),
  } as parse5.DefaultTreeAdapterTypes.DocumentFragment);

const nodeText = (node: SsrNode): string => {
  if (typeof node === "string") return node;
  if (node.tag === "template") return "";
  return node.children.map(nodeText).join("");
};

const showsWords = (node: SsrNode): boolean =>
  typeof node === "string"
    ? /\S/.test(node)
    : !DRAWING_TAGS.has(node.tag) &&
      (node.markup === undefined
        ? node.children.some(showsWords)
        : /\S/.test(nodeText(node)));

const mapBodyTree = (
  bodyElement: HtmlElement,
  movedHeadScripts: readonly string[],
  registry: RegistryObject,
  rebase: SsrRebase,
): { readonly nodes: readonly SsrNode[]; readonly scriptsHtml: string } => {
  const declarations = Object.fromEntries(
    Object.entries(registry).filter(([k]) => !k.startsWith("$")),
  ) as Readonly<Record<string, WidgetDeclaration | undefined>>;
  const bodyScripts: string[] = [];
  let keySeq = 0;

  const nextOuterKey = (): string => `~${++keySeq}`;

  const walkNode = (
    node: HtmlNode,
    keyOf: (() => string) | null,
    parentTag: string | undefined,
    parentMembers: string | undefined,
    parentMarkdownWords: string | undefined,
    insideTemplate: boolean,
  ): SsrNode | null => {
    if (isHtmlText(node)) {
      return parentTag === "style" ? rebase.css(node.value) : node.value;
    }
    if (!isHtmlElement(node)) return null;

    const rawAttrs = rawAttrsOf(node);
    const tag = node.tagName;
    if (
      tag === "script" &&
      !insideTemplate &&
      isPlainTextScriptAttrs(rawAttrs) &&
      parentTag !== undefined &&
      bodyIsData(elementDeclaration(registry, parentTag))
    ) {
      const text = dataBodyText(node);
      const key = keyOf ? keyOf() : "";
      if (parentMarkdownWords !== undefined) {
        return markdownBodyNode(parentMarkdownWords, key);
      }
      return {
        tag: "pre",
        key,
        attrs: {},
        children: [text],
        markup: undefined,
        opaque: false,
        hasShadow: false,
        holdsMarkup: true,
        view:
          parentMembers !== undefined &&
          matchesSimpleSelector(parentMembers, "pre", {}),
        ns: undefined,
      };
    }

    if (tag === "script" && isExecutableScript(rawAttrs)) {
      if (!insideTemplate) {
        const loc = node.sourceCodeLocation;
        if (loc?.startTag) {
          bodyScripts.push(
            rebase.sliceWithEdits(
              loc.startTag.startOffset,
              (loc.endTag ?? loc.startTag).endOffset,
            ),
          );
        }
        return null;
      }
    }

    const attrs = rebase.attrs(tag, rawAttrs);
    if (attrs === null) return null;

    const ns =
      node.namespaceURI && node.namespaceURI !== HTML_NS
        ? node.namespaceURI
        : undefined;
    const key = keyOf ? keyOf() : "";

    // Match `markdownBody` in `browser/runtime/records/leaf-root.ts`: render `<pre>`
    // inside `content: "markdown"` as `div.lf-markdown-body` without advancing `keySeq`.
    if (!ns && !insideTemplate && tag === "pre" && parentMarkdownWords !== undefined) {
      return markdownBodyNode(parentMarkdownWords, key);
    }

    const opaque = isOpaqueTag(tag, ns, declarations);
    const hasShadow = node.childNodes.some(
      (child) =>
        isHtmlElement(child) &&
        child.tagName === "template" &&
        SHADOW_MODE_RE.test(elementAttrs(child)["shadowrootmode"] ?? ""),
    );
    const code =
      !ns &&
      tag === "pre" &&
      node.childNodes.some((child) => isHtmlElement(child) && child.tagName === "code");
    const holdsMarkup =
      tag === "template" ||
      isFormulaElement(tag, attrs) ||
      (tag === "pre" && !hasDeclaredWidgetDescendant(node, registry));

    const entry = elementDeclaration(registry, tag);
    const viewsMembers =
      typeof entry?.views?.members === "string" ? entry.views.members : undefined;
    const markdownWords =
      !ns && !insideTemplate && entry?.content === "markdown"
        ? firstDataBody(node)
        : undefined;
    const childKeyOf = keyOf && !holdsMarkup && !opaque ? keyOf : null;
    const childList = isHtmlTemplate(node) ? node.content.childNodes : node.childNodes;
    const children: SsrNode[] = [];
    for (const child of childList) {
      if (
        !opaque &&
        isHtmlElement(child) &&
        child.tagName === "template" &&
        SHADOW_MODE_RE.test(elementAttrs(child)["shadowrootmode"] ?? "")
      ) {
        continue;
      }
      const mapped = walkNode(
        child,
        childKeyOf,
        tag,
        viewsMembers,
        markdownWords,
        insideTemplate || tag === "template",
      );
      if (mapped !== null) children.push(mapped);
    }

    const markup =
      holdsMarkup && !opaque && !hasShadow && tag !== "template"
        ? serializeSsrChildren(children)
        : undefined;

    return {
      tag,
      key,
      attrs,
      children,
      markup,
      opaque,
      hasShadow,
      holdsMarkup,
      ...(code ? { code: true as const } : {}),
      view:
        parentMembers !== undefined && matchesSimpleSelector(parentMembers, tag, attrs),
      ns,
    };
  };

  const markdownBodyNode = (words: string, key: string): SsrElement => {
    let at = 0;
    const mdKey = () => `${key}/${at++}`;
    const fragment = parse5.parseFragment(renderMarkdownBody(words));
    const children: SsrNode[] = [];
    for (const child of fragment.childNodes) {
      const mapped = walkNode(child, mdKey, "div", undefined, undefined, false);
      if (mapped !== null) children.push(mapped);
    }
    return {
      tag: "div",
      key,
      attrs: { class: "lf-markdown-body", "data-lf-source-words": words },
      children,
      opaque: false,
      hasShadow: false,
      holdsMarkup: false,
      view: false,
      ns: undefined,
    };
  };

  const nodes: SsrNode[] = [];
  for (const child of bodyElement.childNodes) {
    const mapped = walkNode(child, nextOuterKey, "body", undefined, undefined, false);
    if (mapped !== null) nodes.push(mapped);
  }

  const declaredMarks = computeDeclaredMarks(
    nodes as readonly (MarkableElement | string)[],
    declarations,
    "page",
  );

  const annotate = (node: SsrElement, paneBody: boolean): void => {
    const marks: Record<string, string> = {
      ...(declaredMarks.get(node as MarkableElement) ?? {}),
    };
    if (
      node.tag === "a" &&
      Object.hasOwn(node.attrs, "href") &&
      opensElsewhere(node.attrs.href!)
    ) {
      marks[RUNTIME_PROJECTED_ATTRIBUTE.target] = "_blank";
      if (!node.ns && showsWords(node)) marks[RUNTIME_PAINT_ATTRIBUTE.external] = "";
    }
    const isPane = marks[kernelMarks["reading-role"]!.attribute] === "pane";
    if (isPane) marks[PAGE_PAINT_ATTRIBUTE.scrollHost] = "body";
    if (paneBody) marks[PAGE_PAINT_ATTRIBUTE.scrollSurface] = "body";
    else if (scrolls(node, marks)) marks[PAGE_PAINT_ATTRIBUTE.scrollSurface] ??= "";
    node.marks = Object.keys(marks).length > 0 ? marks : undefined;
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
      annotate(child, markBody);
    }
  };

  for (const node of nodes) {
    if (typeof node !== "string") annotate(node, false);
  }

  const allScripts = [...movedHeadScripts, ...bodyScripts];
  const scriptsHtml =
    allScripts.length > 0
      ? `${SCRIPTS_TEMPLATE_OPEN}${allScripts.join("")}${SCRIPTS_TEMPLATE_CLOSE}`
      : "";
  return { nodes, scriptsHtml };
};

// Placeholder Features with exact client names so HtmlHydrate keeps `bare` paths aligned.
const NodeProps = Schema.Struct({
  node: Schema.Any,
  attrs: Schema.Any,
  isSample: Schema.Boolean,
  registry: Schema.Any,
});

class ServerSeat extends Feature.Service<ServerSeat>()("leaf/Seat", {
  props: NodeProps,
}) {}
class ServerIcon extends Feature.Service<ServerIcon>()("leaf/Icon", {
  props: NodeProps,
}) {}
class ServerChrome extends Feature.Service<ServerChrome>()("leaf/Chrome", {
  props: Schema.Struct({}),
}) {}

const mergedAttrs = (node: SsrElement): Record<string, string> => ({
  ...(node.marks ?? {}),
  ...(node.view ? { [PAGE_PAINT_ATTRIBUTE.viewMember]: "" } : {}),
  ...node.attrs,
});

const drawMarkupChildrenSsr = (
  h: Html.H<never>,
  children: readonly SsrNode[],
): readonly unknown[] =>
  children.map((child) =>
    typeof child === "string"
      ? child
      : h
          .el(child.tag)
          .attrs(child.attrs)
          .children(...(drawMarkupChildrenSsr(h, child.children) as never[])),
  );

const drawChildNodesSsr = (
  h: Html.H<never>,
  children: readonly SsrNode[],
  isSample: boolean,
  registry: RegistryObject,
  hideExtraViews: boolean,
): readonly unknown[] => {
  let firstView = true;
  return children.map((child) => {
    if (typeof child === "string") return child;
    if (hideExtraViews && child.view) {
      const isOpen = firstView;
      firstView = false;
      if (!isOpen) {
        return drawElementSsr(
          h,
          { ...child, attrs: { ...child.attrs, hidden: "" } },
          isSample,
          registry,
        );
      }
    }
    return drawElementSsr(h, child, isSample, registry);
  });
};

const drawPlainSsr = (
  h: Html.H<never>,
  node: SsrElement,
  isSample: boolean,
  registry: RegistryObject,
  loading = false,
): unknown => {
  const baseAttrs = blockAttributesFor(node, mergedAttrs(node), isSample);
  const attrs = loading ? { ...baseAttrs, inert: "", "aria-busy": "true" } : baseAttrs;
  if (node.markup !== undefined) {
    return SsrFirstMarkup(h, {
      key: node.key,
      props: { markup: node.markup, node, attrs, isSample, registry },
    });
  }
  if (node.opaque || node.hasShadow) {
    return SsrReadingRegions(h, {
      key: node.key,
      props: { node, attrs, isSample, registry },
    });
  }
  const el = h.el(node.tag).key(node.key).attrs(attrs);
  const childViews = node.holdsMarkup
    ? drawMarkupChildrenSsr(h, node.children)
    : drawChildNodesSsr(h, node.children, isSample, registry, loading);
  return el.children(...(childViews as never[]));
};

const drawResolvedSsr = (
  h: Html.H<never>,
  node: SsrElement,
  isSample: boolean,
  registry: RegistryObject,
): unknown => {
  const attrs = mergedAttrs(node);
  if (!node.opaque && upgraded(registry, node.tag)) {
    return ServerSeat.render(h, {
      key: node.key,
      props: { node, attrs, isSample, registry },
      fallback: () => drawPlainSsr(h, node, isSample, registry) as never,
    });
  }
  if (!node.opaque && node.tag === "lf-icon") {
    return ServerIcon.render(h, {
      key: node.key,
      props: { node, attrs, isSample, registry },
      fallback: () => drawPlainSsr(h, node, isSample, registry) as never,
    });
  }
  return drawPlainSsr(h, node, isSample, registry);
};

const drawElementSsr = (
  h: Html.H<never>,
  node: SsrElement,
  isSample: boolean,
  registry: RegistryObject,
): unknown => {
  const attrs = mergedAttrs(node);
  const isGroup =
    attrs[kernelMarks["reading-role"]!.attribute] === "group" && Boolean(attrs["id"]);
  if (isGroup) {
    return SsrAskingGroup(h, {
      key: node.key,
      props: { node, attrs, isSample, registry },
    });
  }
  return drawResolvedSsr(h, node, isSample, registry);
};

const SsrAskingGroup = Html.component({
  name: "AskingGroup",
  props: NodeProps,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawResolvedSsr(
      h,
      h.props.node as SsrElement,
      h.props.isSample,
      h.props.registry as RegistryObject,
    ) as never,
});

const SsrFirstMarkup = Html.component({
  name: "leaf/FirstMarkup",
  props: Schema.Struct({
    markup: Schema.String,
    node: Schema.Any,
    attrs: Schema.Any,
    isSample: Schema.Boolean,
    registry: Schema.Any,
  }),
  model: Schema.String,
  message: Schema.Never,
}).make({
  init: ({ props }) => props.markup,
  update: {},
  view: (h) =>
    SsrReadingRegions(h, {
      key: (h.props.node as SsrElement).key,
      props: {
        node: h.props.node,
        attrs: h.props.attrs,
        isSample: h.props.isSample,
        registry: h.props.registry,
      },
    }) as never,
});

const SsrReadingRegions = Html.component({
  name: "leaf/ReadingRegions",
  props: NodeProps,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const node = h.props.node as SsrElement;
    const isSample = h.props.isSample;
    const registry = h.props.registry as RegistryObject;
    const attrs = h.props.attrs as Record<string, string>;
    const el = h
      .el(node.tag)
      .key(node.holdsMarkup ? `${node.key}/markup` : node.key)
      .attrs(attrs);
    const childViews =
      node.holdsMarkup || node.opaque
        ? drawMarkupChildrenSsr(h, node.children)
        : drawChildNodesSsr(
            h,
            node.children,
            isSample,
            registry,
            attrs["inert"] === "" && attrs["aria-busy"] === "true",
          );
    return el.children(...(childViews as never[])) as never;
  },
});

const SsrSeatImpl = Html.component({
  name: "leaf/Seat",
  props: NodeProps,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    // Match `SeatLoading` (`browser/runtime/host/widget-seat.ts`): emit `inert`,
    // `aria-busy="true"`, and `hidden` on direct view members after the first.
    drawPlainSsr(
      h,
      h.props.node as SsrElement,
      h.props.isSample,
      h.props.registry as RegistryObject,
      true,
    ) as never,
});

const SsrIconImpl = Html.component({
  name: "leaf/Icon",
  props: NodeProps,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawPlainSsr(
      h,
      h.props.node as SsrElement,
      h.props.isSample,
      h.props.registry as RegistryObject,
    ) as never,
});

const Contents = Html.component({
  name: "leaf/Contents",
  model: Schema.Null,
  message: Schema.Never,
  slots: ["content"],
}).make({
  init: () => null,
  update: {},
  view: (h) => h.slots.content,
});

const contents = (h: Html.H<never>, children: readonly unknown[]) =>
  Contents(h, { slots: { content: children as never } });

const SsrChromeImpl = Html.component({
  name: "leaf/Chrome",
  props: Schema.Struct({}),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => contents(h, []) as never,
});

const AuthoredSchema = Schema.Struct({
  lang: Schema.NullOr(Schema.String),
  dir: Schema.NullOr(Schema.String),
  title: Schema.String,
});

const serverLayers = Layer.mergeAll(
  ServerSeat.toLayer(SsrSeatImpl),
  ServerIcon.toLayer(SsrIconImpl),
  ServerChrome.toLayer(SsrChromeImpl),
);

/**
 * Render `bodyElement` with Effect `HtmlServer.renderToHtml` using the exact root name
 * (`leaf/Document`), key (`document`), and initial Model shape the browser expects.
 */
export const renderDocumentBody = (options: {
  readonly bodyElement: HtmlElement;
  readonly movedHeadScripts: readonly string[];
  readonly authored: AuthoredRootMeta;
  readonly registry: RegistryObject;
  readonly isSample: boolean;
  readonly rebase: SsrRebase;
}): SsrResult => {
  const { bodyElement, movedHeadScripts, authored, registry, isSample, rebase } =
    options;
  const { nodes, scriptsHtml } = mapBodyTree(
    bodyElement,
    movedHeadScripts,
    registry,
    rebase,
  );
  const normalizedAuthored: AuthoredRootMeta = {
    lang: authored.lang,
    dir: authored.dir,
    title: labelWords(authored.title),
  };

  // Capture nodes outside props so `state` doesn't serialize the whole AST twice.
  const ServerLeafDocument = Component.provide(
    Html.component({
      name: "leaf/Document",
      props: Schema.Struct({
        authored: AuthoredSchema,
        waiting: Schema.Finite,
        sample: Schema.Null,
      }),
      model: Schema.Struct({
        authored: AuthoredSchema,
        waiting: Schema.Finite,
        sample: Schema.Null,
      }),
      message: Schema.Never,
    }).make({
      init: ({ props }) => ({
        authored: props.authored,
        waiting: props.waiting,
        sample: props.sample,
      }),
      // Save initial props so `HtmlHydrate` fires `LeafDocument`'s `onPropsChange`
      // when client `waiting` or `sample` differs from `0` / `null`.
      onPropsChange: () => undefined,
      update: {},
      head: ({ model }) => [
        Head.title(model.authored.title),
        ...(model.authored.lang === null ? [] : [HtmlHead.lang(model.authored.lang)]),
        ...(model.authored.dir === null
          ? []
          : [HtmlHead.dir(model.authored.dir as "ltr" | "rtl")]),
      ],
      view: (h) =>
        contents(h, [
          ...nodes.map((node) =>
            typeof node === "string"
              ? node
              : drawElementSsr(h, node, isSample, registry),
          ),
          ServerChrome.render(h, {
            key: "chrome",
            props: {},
            fallback: () => contents(h, []) as never,
          }),
        ]) as never,
    }),
    serverLayers,
  );

  const rendered = Effect.runSync(
    HtmlServer.renderToHtml(
      ServerLeafDocument,
      { authored: normalizedAuthored, waiting: 0, sample: null },
      { key: "document", budget: 0 },
    ),
  );

  if (rendered.failures.length > 0) {
    throw new Error(
      `HtmlServer render failed: ${rendered.failures.map((f) => `${f.path} (${f.in}): ${String(f.cause)}`).join("; ")}`,
    );
  }
  return {
    html: rendered.html,
    state: rendered.state,
    scriptsHtml,
  };
};
