/**
 * Server-side rendering of authored `<body>` markup via Effect `HtmlServer.renderToHtml`,
 * producing HTML that `HtmlHydrate.hydrateEffect` adopts in place on the client
 * (`browser/runtime/document-root.ts`).
 *
 * Maps the already-parsed `scan.bodyElement` directly (no second HTML parse), reusing
 * `delivery.ts`'s URL/CSS/JS rebase callbacks and the browser runtime's pure helpers
 * (`page-paint.ts`, `declared-marks.ts`, `block-attributes.ts`, `html-elements.ts`).
 * Uses zero-marker `bare` server implementations for `leaf/Seat`, `leaf/Icon`,
 * `AskingGroup`, and `leaf/ReadingRegions`, plus `leaf/FirstMarkup` for non-`<template>`
 * markup blocks and a single empty `leaf/Chrome` slot so browser-only chrome stays off
 * the server.
 */
import { Effect, Schema } from "effect";
import { Head, type Renderer } from "effect/ui";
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
import {
  DRAWING_TAGS,
  FRAME_LOAD_ATTRS,
  FRAME_TAGS,
  SSR_FRAME_ATTR_PREFIX,
  opensElsewhereUrl,
} from "../../browser/runtime/shared/html-elements";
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
  preBody,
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
const DRAWING_TAG_SET = new Set(DRAWING_TAGS);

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
  attrs: Readonly<Record<string, string>>;
  readonly children: readonly SsrNode[];
  readonly markup?: string | undefined;
  readonly opaque: boolean;
  readonly hasShadow: boolean;
  readonly holdsMarkup: boolean;
  readonly code?: true | undefined;
  view: boolean;
  readonly ns: string | undefined;
  kind: "seat" | "icon" | "plain";
  isGroup: boolean;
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

const matchesViewMember = (selector: string, tag: string): boolean => {
  const trimmed = selector.trim();
  const notMatch = /^:not\(([^)]+)\)$/.exec(trimmed);
  if (notMatch !== null) {
    return !notMatch[1]!.split(",").some((part) => part.trim() === tag);
  }
  return trimmed.split(",").some((part) => part.trim() === tag);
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
    : !DRAWING_TAG_SET.has(node.tag) &&
      (node.markup === undefined
        ? node.children.some(showsWords)
        : /\S/.test(nodeText(node)));

const mapBodyTree = (
  bodyElement: HtmlElement,
  movedHeadScripts: readonly string[],
  registry: RegistryObject,
  isSample: boolean,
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
        view: parentMembers !== undefined && matchesViewMember(parentMembers, "pre"),
        ns: undefined,
        kind: "plain",
        isGroup: false,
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
    const isShadowTemplate =
      tag === "template" && SHADOW_MODE_RE.test(attrs["shadowrootmode"] ?? "");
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
        ? preBody(node)
        : undefined;
    const childKeyOf = keyOf && !holdsMarkup && !opaque ? keyOf : null;
    const childList = isHtmlTemplate(node) ? node.content.childNodes : node.childNodes;
    const children: SsrNode[] = [];
    for (const child of childList) {
      // Emit declarative shadow `<template>` so the parser attaches its root before
      // boot, without advancing `keySeq` (matching `extractShadow` on the client).
      const declaresRoot =
        !opaque &&
        isHtmlElement(child) &&
        child.tagName === "template" &&
        SHADOW_MODE_RE.test(elementAttrs(child)["shadowrootmode"] ?? "");
      const mapped = walkNode(
        child,
        declaresRoot ? null : childKeyOf,
        tag,
        viewsMembers,
        markdownWords,
        // Declarative shadow scripts execute on parse, so treat them as live scripts.
        insideTemplate || (tag === "template" && !isShadowTemplate),
      );
      if (mapped !== null) children.push(mapped);
    }

    const markup = opaque
      ? serializeSsrChildren(
          children.filter(
            (child) =>
              typeof child === "string" ||
              child.tag !== "template" ||
              !SHADOW_MODE_RE.test(child.attrs["shadowrootmode"] ?? ""),
          ),
        )
      : holdsMarkup && !hasShadow && tag !== "template"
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
      view: parentMembers !== undefined && matchesViewMember(parentMembers, tag),
      ns,
      kind: "plain",
      isGroup: false,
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
      kind: "plain",
      isGroup: false,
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

  const annotate = (
    node: SsrElement,
    paneBody: boolean,
    underLoading: boolean,
    hideMember: boolean,
  ): void => {
    const marks: Record<string, string> = {
      ...(declaredMarks.get(node as MarkableElement) ?? {}),
    };
    if (
      node.tag === "a" &&
      Object.hasOwn(node.attrs, "href") &&
      opensElsewhereUrl(node.attrs.href!, `${PAGE_ORIGIN}/`, PAGE_ORIGIN)
    ) {
      marks[RUNTIME_PROJECTED_ATTRIBUTE.target] = "_blank";
      if (!node.ns && showsWords(node)) marks[RUNTIME_PAINT_ATTRIBUTE.external] = "";
    }
    const isPane = marks[kernelMarks["reading-role"]!.attribute] === "pane";
    if (isPane) marks[PAGE_PAINT_ATTRIBUTE.scrollHost] = "body";
    if (paneBody) marks[PAGE_PAINT_ATTRIBUTE.scrollSurface] = "body";
    else if (scrolls(node, marks)) marks[PAGE_PAINT_ATTRIBUTE.scrollSurface] ??= "";

    const merged: Record<string, string> = {
      ...marks,
      ...(node.view ? { [PAGE_PAINT_ATTRIBUTE.viewMember]: "" } : {}),
      ...node.attrs,
    };
    const kind: SsrElement["kind"] =
      !node.opaque && upgraded(registry, node.tag)
        ? "seat"
        : !node.opaque && node.tag === "lf-icon"
          ? "icon"
          : "plain";
    node.kind = kind;
    node.isGroup =
      merged[kernelMarks["reading-role"]!.attribute] === "group" &&
      Boolean(merged["id"]);

    const baseAttrs = blockAttributesFor(node, merged, isSample);
    const nextAttrs: Record<string, string> = {
      ...baseAttrs,
      // Match `SeatLoading` (`browser/runtime/host/widget-seat.ts`): emit `inert`,
      // `aria-busy="true"`, and `hidden` on direct view members after the first.
      ...(kind === "seat" ? { inert: "", "aria-busy": "true" } : {}),
      ...(hideMember ? { hidden: "" } : {}),
    };
    if (underLoading && FRAME_TAGS.has(node.tag)) {
      for (const name of FRAME_LOAD_ATTRS) {
        if (!Object.hasOwn(nextAttrs, name)) continue;
        nextAttrs[`${SSR_FRAME_ATTR_PREFIX}${name}`] = nextAttrs[name]!;
        delete nextAttrs[name];
      }
    }
    node.attrs = nextAttrs;

    let foundPaneBody = false;
    let firstView = true;
    const childUnderLoading = underLoading || kind === "seat";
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
      let hideChild = false;
      if (kind === "seat" && child.view) {
        hideChild = !firstView;
        firstView = false;
      }
      annotate(child, markBody, childUnderLoading, hideChild);
    }
  };

  for (const node of nodes) {
    if (typeof node !== "string") annotate(node, false, false, false);
  }

  const allScripts = [...movedHeadScripts, ...bodyScripts];
  const scriptsHtml =
    allScripts.length > 0
      ? `${SCRIPTS_TEMPLATE_OPEN}${allScripts.join("")}${SCRIPTS_TEMPLATE_CLOSE}`
      : "";
  return { nodes, scriptsHtml };
};

const NodeProps = Schema.Struct({ node: Schema.Any });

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
): readonly unknown[] =>
  children.map((child) => {
    if (typeof child === "string") return child;
    // Emit declarative shadow `<template>` with no keys or component markers.
    if (
      child.tag === "template" &&
      SHADOW_MODE_RE.test(child.attrs["shadowrootmode"] ?? "")
    ) {
      return drawMarkupChildrenSsr(h, [child])[0];
    }
    return drawElementSsr(h, child);
  });

const drawPlainSsr = (h: Html.H<never>, node: SsrElement): unknown => {
  if (node.markup !== undefined) {
    return SsrFirstMarkup(h, {
      key: node.key,
      props: { markup: node.markup, node },
    });
  }
  if (node.opaque || node.hasShadow) {
    return SsrReadingRegions(h, {
      key: node.key,
      props: { node },
    });
  }
  const el = h.el(node.tag).key(node.key).attrs(node.attrs);
  const childViews = node.holdsMarkup
    ? drawMarkupChildrenSsr(h, node.children)
    : drawChildNodesSsr(h, node.children);
  return el.children(...(childViews as never[]));
};

const drawResolvedSsr = (h: Html.H<never>, node: SsrElement): unknown => {
  if (node.kind === "seat") {
    return SsrSeatImpl(h, { key: node.key, props: { node } });
  }
  if (node.kind === "icon") {
    return SsrIconImpl(h, { key: node.key, props: { node } });
  }
  return drawPlainSsr(h, node);
};

const drawElementSsr = (h: Html.H<never>, node: SsrElement): unknown =>
  node.isGroup
    ? SsrAskingGroup(h, { key: node.key, props: { node } })
    : drawResolvedSsr(h, node);

const SsrAskingGroup = Html.component({
  name: "AskingGroup",
  props: NodeProps,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => drawResolvedSsr(h, h.props.node as SsrElement) as never,
});

const SsrFirstMarkup = Html.component({
  name: "leaf/FirstMarkup",
  props: Schema.Struct({ markup: Schema.String, node: Schema.Any }),
  model: Schema.String,
  message: Schema.Never,
}).make({
  init: ({ props }) => props.markup,
  update: {},
  view: (h) =>
    SsrReadingRegions(h, {
      key: (h.props.node as SsrElement).key,
      props: { node: h.props.node },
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
    const el = h
      .el(node.tag)
      .key(node.markup !== undefined ? `${node.key}/markup` : node.key)
      .attrs(node.attrs);
    const childViews =
      node.holdsMarkup || node.opaque
        ? drawMarkupChildrenSsr(h, node.children)
        : drawChildNodesSsr(h, node.children);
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
  view: (h) => drawPlainSsr(h, h.props.node as SsrElement) as never,
});

const SsrIconImpl = Html.component({
  name: "leaf/Icon",
  props: NodeProps,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => drawPlainSsr(h, h.props.node as SsrElement) as never,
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
    isSample,
    rebase,
  );
  const normalizedAuthored: AuthoredRootMeta = {
    lang: authored.lang,
    dir: authored.dir,
    title: labelWords(authored.title),
  };

  // Capture nodes outside props so `state` doesn't serialize the whole AST twice.
  const ServerLeafDocument = Html.component({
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
          typeof node === "string" ? node : drawElementSsr(h, node),
        ),
        SsrChromeImpl(h, { key: "chrome", props: {} }),
      ]) as never,
  });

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
