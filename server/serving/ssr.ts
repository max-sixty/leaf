/**
 * Server-side rendering of authored `<body>` markup via Effect `HtmlServer.renderToHtml`,
 * producing HTML that `HtmlHydrate.hydrateEffect` adopts in place on the client
 * (`browser/runtime/document-root.ts`) while `<template id="lf-source">` keeps the
 * unmodified authored source for boot capture and live revisions.
 *
 * Parses the already-rebased `sourceHtml` placed inside `<template id="lf-source">`, so
 * the server walks the exact markup bytes the browser receives. Reuses `walkSourceTree`,
 * `mergeSourceAttrs`, `elementDrawKind`, and `usesFirstMarkup` (`browser/runtime/readings/source-walk.ts`) with `css-select`
 * over `parse5` for `views.members` CSS selector matching. Emits `model: true` for
 * `leaf/WidgetHost` so client hydration adopts `<tag>` and everything after it without
 * discarding SSR nodes before the widget's real chain mounts.
 */
import { compile, type Options as CssSelectOptions } from "css-select";
import { Effect, Schema } from "effect";
import { Head, type Renderer } from "effect/ui";
import { Html, HtmlHead, HtmlServer } from "effect/ui/html";
import * as parse5 from "parse5";
import { labelWords } from "../../browser/runtime/lib/text-format";
import { blockAttributesFor } from "../../browser/runtime/readings/block-attributes";
import {
  elementDrawKind,
  isShadowTemplateSpec,
  mergeSourceAttrs,
  usesFirstMarkup,
  walkSourceTree,
  type RawSourceElement,
  type TransformContext,
  type WalkAdapter,
} from "../../browser/runtime/readings/source-walk";
import {
  FRAME_LOAD_ATTRS,
  FRAME_TAGS,
} from "../../browser/runtime/shared/html-elements";
import type { WidgetDeclaration } from "../../browser/types/contract";
import {
  elementAttrs,
  isHtmlElement,
  isHtmlTemplate,
  isHtmlText,
  preBody,
  type HtmlElement,
  type HtmlNode,
} from "../source/html";
import { renderMarkdownBody } from "../source/passages";
import { elementDeclaration, upgraded, type RegistryObject } from "../source/registry";

const PAGE_ORIGIN = "https://page.invalid";

type Parse5Adapter = NonNullable<CssSelectOptions<HtmlNode, HtmlElement>["adapter"]>;
type Parse5ChildNode = parse5.DefaultTreeAdapterTypes.ChildNode;

const parse5CssAdapter: Parse5Adapter = {
  isTag: (node): node is HtmlElement => isHtmlElement(node),
  getAttributeValue: (element, name) => elementAttrs(element)[name],
  getChildren: (node) =>
    isHtmlElement(node) && isHtmlTemplate(node)
      ? []
      : "childNodes" in node
        ? node.childNodes
        : [],
  getName: (element) => element.tagName,
  getParent: (node) => node.parentNode ?? null,
  getSiblings: (node) => {
    const parent = "parentNode" in node ? node.parentNode : null;
    return parent && "childNodes" in parent
      ? parent.childNodes
      : [node as Parse5ChildNode];
  },
  getText: () => "",
  hasAttrib: (element, name) => Object.hasOwn(elementAttrs(element), name),
  removeSubsets: (nodes) => nodes,
};

const compileSelector = (selector: string): ((element: HtmlElement) => boolean) => {
  const matcher = compile<HtmlNode, HtmlElement>(selector, {
    adapter: parse5CssAdapter,
    cacheResults: false,
    relativeSelector: false,
  });
  return (element) => matcher(element);
};

export interface AuthoredRootMeta {
  readonly lang: string | null;
  readonly dir: string | null;
  readonly title: string;
}

export interface SsrResult {
  readonly html: string;
  readonly state: Renderer.State;
}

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

const ssrAdapter: WalkAdapter<HtmlNode, HtmlElement> = {
  isText: isHtmlText,
  textOf: (node) => (isHtmlText(node) ? node.value : ""),
  isElement: isHtmlElement,
  tagOf: (element) => element.tagName,
  attrsOf: rawAttrsOf,
  namespaceOf: (element) => element.namespaceURI,
  childNodesOf: (element) =>
    isHtmlTemplate(element) ? element.content.childNodes : element.childNodes,
  opaqueMarkupOf: (element) => parse5.serialize(element),
  innerMarkupOf: (element) =>
    parse5.serialize(isHtmlTemplate(element) ? element.content : element),
  keepRawChildren: true,
  compileMatcher: compileSelector,
  baseUrl: `${PAGE_ORIGIN}/`,
  origin: PAGE_ORIGIN,
};

const mapBodyTree = (
  sourceHtml: string,
  registry: RegistryObject,
): readonly (RawSourceElement | string)[] => {
  const declarations = Object.fromEntries(
    Object.entries(registry).filter(([k]) => !k.startsWith("$")),
  ) as Readonly<Record<string, WidgetDeclaration | undefined>>;
  let keySeq = 0;

  const transformElement = (
    element: HtmlElement,
    key: string,
    context: TransformContext<HtmlNode, HtmlElement>,
  ): RawSourceElement | null => {
    if (
      context.insideTemplate ||
      context.ns ||
      !context.parentElement ||
      element.tagName !== "pre"
    ) {
      return null;
    }
    const parentDecl = elementDeclaration(registry, context.parentElement.tagName);
    if (parentDecl?.content !== "markdown") return null;
    const words = preBody(context.parentElement);
    if (words === undefined) return null;
    let at = 0;
    const fragment = parse5.parseFragment(renderMarkdownBody(words));
    return {
      tag: "div",
      key,
      attrs: Object.freeze({
        class: "lf-markdown-body",
        "data-lf-source-words": words,
      }),
      children: context.walkFragment(fragment.childNodes, () => `${key}/${at++}`),
    };
  };

  return walkSourceTree(parse5.parseFragment(sourceHtml).childNodes, ssrAdapter, {
    declarations,
    surface: "page",
    keyOf: () => `~${++keySeq}`,
    transformElement,
  });
};

const NodeProps = Schema.Struct({
  node: Schema.Any,
  underLoading: Schema.Boolean,
  hideMember: Schema.Boolean,
});

const bareWrapper = (name: string) =>
  Html.component({
    name,
    props: NodeProps,
    model: Schema.Null,
    message: Schema.Never,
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
 * Render `sourceHtml` (the finished markup placed inside `<template id="lf-source">`)
 * with Effect `HtmlServer.renderToHtml` using the exact root name (`leaf/Document`),
 * key (`document`), and initial Model shapes the browser expects.
 */
export const renderDocumentBody = (options: {
  readonly sourceHtml: string;
  readonly authored: AuthoredRootMeta;
  readonly registry: RegistryObject;
  readonly isSample: boolean;
}): SsrResult => {
  const { sourceHtml, authored, registry, isSample } = options;
  const nodes = mapBodyTree(sourceHtml, registry);
  const normalizedAuthored: AuthoredRootMeta = {
    lang: authored.lang,
    dir: authored.dir,
    title: labelWords(authored.title),
  };

  // Compute SSR attributes matching `WidgetHostLoading` (`inert`, `aria-busy="true"`,
  // `hidden` on non-first view members, and omitted `FRAME_LOAD_ATTRS` on frame tags
  // under a loading widget so frames do not load twice before hydration).
  const attrsOf = (
    node: RawSourceElement,
    kind: "widget-host" | "icon" | "plain",
    underLoading: boolean,
    hideMember: boolean,
  ): Record<string, string> => {
    const baseAttrs = blockAttributesFor(node, mergeSourceAttrs(node), isSample);
    const nextAttrs: Record<string, string> = {
      ...baseAttrs,
      ...(kind === "widget-host" ? { inert: "", "aria-busy": "true" } : {}),
      ...(hideMember ? { hidden: "" } : {}),
    };
    if (underLoading && FRAME_TAGS.has(node.tag)) {
      for (const name of FRAME_LOAD_ATTRS) delete nextAttrs[name];
    }
    return nextAttrs;
  };

  const drawMarkupChildren = (
    h: Html.H<never>,
    children: readonly (RawSourceElement | string)[],
    underLoading: boolean,
  ): readonly unknown[] =>
    children.map((child) => {
      if (typeof child === "string") return child;
      const attrs = attrsOf(child, "plain", underLoading, false);
      return h
        .el(child.tag)
        .attrs(attrs)
        .children(...(drawMarkupChildren(h, child.children, underLoading) as never[]));
    });

  const drawChildren = (
    h: Html.H<never>,
    children: readonly (RawSourceElement | string)[],
    underLoading: boolean,
    hideLaterViews: boolean,
  ): readonly unknown[] => {
    let firstView = true;
    return children.map((child) => {
      if (typeof child === "string") return child;
      // Emit declarative shadow `<template>` with no keys or component markers.
      if (isShadowTemplateSpec(child.tag, child.attrs)) {
        return drawMarkupChildren(h, [child], underLoading)[0];
      }
      let hideChild = false;
      if (hideLaterViews && child.view) {
        hideChild = !firstView;
        firstView = false;
      }
      return drawElement(h, child, underLoading, hideChild);
    });
  };

  const drawPlain = (
    h: Html.H<never>,
    node: RawSourceElement,
    kind: "widget-host" | "icon" | "plain",
    underLoading: boolean,
    hideMember: boolean,
  ): unknown => {
    const hasShadow = Boolean(node.shadow || node.hasShadow);
    if (usesFirstMarkup(node)) {
      return SsrFirstMarkup(h, {
        key: node.key,
        props: { markup: node.markup!, node, underLoading, hideMember },
      });
    }
    if (node.opaque || hasShadow) {
      return SsrReadingRegions(h, {
        key: node.key,
        props: { node, underLoading, hideMember },
      });
    }
    const attrs = attrsOf(node, kind, underLoading, hideMember);
    const childUnderLoading = underLoading || kind === "widget-host";
    const childViews = node.holdsMarkup
      ? drawMarkupChildren(h, node.children, childUnderLoading)
      : drawChildren(h, node.children, childUnderLoading, kind === "widget-host");
    return h
      .el(node.tag)
      .key(node.key)
      .attrs(attrs)
      .children(...(childViews as never[]));
  };

  const drawResolved = (
    h: Html.H<never>,
    node: RawSourceElement,
    kind: "widget-host" | "icon" | "plain",
    underLoading: boolean,
    hideMember: boolean,
  ): unknown => {
    if (kind === "widget-host") {
      return SsrWidgetHostImpl(h, {
        key: node.key,
        props: { node, underLoading, hideMember },
      });
    }
    if (kind === "icon") {
      return SsrIconImpl(h, {
        key: node.key,
        props: { node, underLoading, hideMember },
      });
    }
    return drawPlain(h, node, kind, underLoading, hideMember);
  };

  const drawElement = (
    h: Html.H<never>,
    node: RawSourceElement,
    underLoading: boolean,
    hideMember: boolean,
  ): unknown => {
    const merged = mergeSourceAttrs(node);
    const { isGroup, kind } = elementDrawKind(
      node,
      merged,
      upgraded(registry, node.tag),
    );
    kinds.set(node, kind);
    return isGroup
      ? SsrAskingGroup(h, {
          key: node.key,
          props: { node, underLoading, hideMember },
        })
      : drawResolved(h, node, kind, underLoading, hideMember);
  };

  const kinds = new WeakMap<RawSourceElement, "widget-host" | "icon" | "plain">();

  const SsrAskingGroup = bareWrapper("AskingGroup").make({
    init: () => null,
    update: {},
    view: (h) => {
      const node = h.props.node as RawSourceElement;
      return drawResolved(
        h,
        node,
        kinds.get(node)!,
        h.props.underLoading,
        h.props.hideMember,
      ) as never;
    },
  });

  const SsrIconImpl = bareWrapper("leaf/Icon").make({
    init: () => null,
    update: {},
    view: (h) =>
      drawPlain(
        h,
        h.props.node as RawSourceElement,
        "icon",
        h.props.underLoading,
        h.props.hideMember,
      ) as never,
  });

  const SsrWidgetHostImpl = Html.component({
    name: "leaf/WidgetHost",
    props: NodeProps,
    // Ship `true` so client `WidgetHost` adopts this plain inert element in place
    // before flipping to its real component chain on mount.
    model: Schema.Boolean,
    message: Schema.Never,
  }).make({
    init: () => true,
    update: {},
    view: (h) =>
      drawPlain(
        h,
        h.props.node as RawSourceElement,
        "widget-host",
        h.props.underLoading,
        h.props.hideMember,
      ) as never,
  });

  const SsrFirstMarkup = Html.component({
    name: "leaf/FirstMarkup",
    props: Schema.Struct({
      markup: Schema.String,
      node: Schema.Any,
      underLoading: Schema.Boolean,
      hideMember: Schema.Boolean,
    }),
    model: Schema.String,
    message: Schema.Never,
  }).make({
    init: ({ props }) => props.markup,
    update: {},
    view: (h) =>
      SsrReadingRegions(h, {
        key: (h.props.node as RawSourceElement).key,
        props: {
          node: h.props.node,
          underLoading: h.props.underLoading,
          hideMember: h.props.hideMember,
        },
      }) as never,
  });

  const SsrReadingRegions = bareWrapper("leaf/ReadingRegions").make({
    init: () => null,
    update: {},
    view: (h) => {
      const node = h.props.node as RawSourceElement;
      const kind = kinds.get(node)!;
      const attrs = attrsOf(node, kind, h.props.underLoading, h.props.hideMember);
      const el = h
        .el(node.tag)
        .key(node.markup !== undefined ? `${node.key}/markup` : node.key)
        .attrs(attrs);
      const childUnderLoading = h.props.underLoading || kind === "widget-host";
      const childViews =
        node.holdsMarkup || node.opaque
          ? drawMarkupChildren(h, node.children, childUnderLoading)
          : drawChildren(h, node.children, childUnderLoading, kind === "widget-host");
      return el.children(...(childViews as never[])) as never;
    },
  });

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
          typeof node === "string" ? node : drawElement(h, node, false, false),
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
  };
};
