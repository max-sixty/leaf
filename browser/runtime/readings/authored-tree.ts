/* Authored markup represented as immutable `Source` values (`drawNodes`), drawn by the
   document's root (`document-root.ts`), test trees (`tests/runtime/mount-tree.mjs`), and
   agent thread messages (`records/thread/messages.ts`).

   The source. Authored HTML (the captured SSR `<body>` on boot, or detached
   `Element.setHTMLUnsafe` for revisions and messages) is walked into frozen
   `SourceElement` / string trees marked with `Equal.byReferenceUnsafe`, so unchanged
   subtrees short-circuit Effect UI's prop equality in `O(1)`. Each element carries its
   authored `attrs`, its computed declared registry `marks` (`readings/declared-marks.ts`),
   its `scope` (`page` vs `message`), whether it sits inside a readonly `demo`, and whether the
   browser matches its parent's declared `views.members` selector on it (`view`), which
   draws it as a view member (`data-lf-view`).

   Element dispatch:
   - Declared tag with a widget module (`upgrades(tag)`): delegated to `Seat` via
     `SeatFeature` (`Feature.Service`), provided by the document's `seatLayer`.
   - Declared tag with no module: ordinary element with declared marks.
   - Any non-opaque named group (`reading-role: group`), plain or upgraded, carries the
     key scope of the question it stands for, read from the questions' state
     (`AskingGroup`).
   - `<template>` (non-shadow) keeps `.prop("innerHTML", node.markup)`.
   - `<pre>` and `<code class="language-math">` (`node.markup !== undefined` on a
     non-`<template>`) draw the elements their markup parses to, with no keys and no
     `Seat` or `ReadingRegions` inside, and attach `CodeBlock`, which dresses them and
     writes the markup a revision changes.
     A Markdown body is the elements its words render to (records/page-markdown.ts,
     `markdownSource`), drawn as any.
   - `<template shadowrootmode>` (or attached `shadowRoot`) on any element but an opaque
     one: extracted into `node.shadow` and attached directly to the host element via
     `DeclaredShadow`.
   - `<lf-age>`: ordinary element (self-contained shadow formatting element).
   - Undeclared hyphenated tag (absent from composed registry, excluding `lf-age`):
     opaque atomic subtree (`node.opaque = true`) populated once by `OpaqueMount` calling
     `element.setHTMLUnsafe(markup)` and attaching its declared root, never diffed inside.
   - Executable authored `<script>`: omitted from `Source` and extracted by
     `extractExecutableScripts` for the post-commit `<head>` script runner. */
import type { View } from "effect/ui";
import {
  Atom,
  AtomRegistry,
  Component,
  Effect,
  Html,
  Mount,
  Renderer,
  Schema,
  type Scope,
  Stream,
  Subscription,
  UiAtom,
} from "/vendor/effect-ui.js";
import { opensElsewhere } from "../base/links.js";
import type { DrawnOccurrence } from "../base/ui-marks.js";
import {
  PAGE_PAINT_ATTRIBUTE,
  RUNTIME_PROJECTED_ATTRIBUTE,
} from "../base/page-paint.js";
import { placeLink } from "../lib/tooltip.js";
import { strictRef } from "../lib/effect-helpers.js";
import { isShadowRoot } from "../shared/shadow-host.js";
import { builtIn, treesUnder } from "../shared/shadow-tree.js";
import { isExecutableScript } from "../shared/script-kind.js";
import { DRAWING_TAGS } from "../shared/html-elements.js";
import { elementDeclarations, upgrades } from "../state/registry.js";
import { selectPart } from "../state/semantic-state.js";
import { questionScope } from "../state/work/source.js";
import { blockAttributes, codeOf } from "./block-anchors.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import { marks as kernelMarks } from "../state/kernel-facts.js";
import {
  PAGE_OUTPUT_SCOPE,
  sealed,
  type DeclaredShadowSpec,
  type OutputScope,
  type SourceElement,
  type SourceNode,
} from "../state/page-source.js";
import type { WidgetDeclaration } from "../../types/contract.js";
import {
  computeDeclaredMarks,
  isOpaqueTag,
  scrolls,
  type MarkableElement,
} from "./declared-marks.js";
import { dressEach } from "./code-highlighting.js";
import { hearLayers } from "../dom/layer-stack.js";
import { isFormula } from "../lib/formulas.js";
import { IconFeature, SeatFeature, type DrawOverrides } from "./seat.js";
import { ReadingRegion, ReadingRegions, regionArgs } from "./reading-regions.js";

export type ExtractedScript = Readonly<{
  attrs: Readonly<Record<string, string>>;
  text: string;
}>;

/** Source in a component's props or a Mount's args, compared by reference (`sealed`). */
export const SourceNodes = strictRef<readonly SourceNode[]>(
  (value): value is readonly SourceNode[] => Array.isArray(value),
);

const NO_CHILDREN: readonly SourceNode[] = Object.freeze([]);
const EMPTY_MARKS: Readonly<Record<string, string>> = Object.freeze({});

const elementAttrs = (element: Element): Record<string, string> => {
  // `loading` comes first: WebKit fetches a lazy picture at once where a script writes
  // its `src` before its `loading`.
  const loading = element.getAttribute("loading");
  const attrs: Record<string, string> = loading === null ? {} : { loading };
  // SVG's older `xlink:href` draws as the `href` that replaced it, so a link written with
  // it is an `a[href]` to the runtime, such as one that leaves the page opening in a new
  // tab. SVG prefers `href` where an element has both.
  for (const { name, value } of builtIn(element, "attributes")) {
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
        if (isExecutableScript(attrs))
          scripts.push(
            Object.freeze({
              attrs: Object.freeze(attrs),
              text: el.textContent ?? "",
            }),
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
 *  included: Effect UI creates its elements in their own namespace.
 *  A `<pre>` containing any declared widget walks its children normally so nested
 *  widgets stay live instead of inert markup. */
const holdsMarkup = (
  element: Element,
  declarations?: Readonly<Record<string, WidgetDeclaration | undefined>>,
): boolean => {
  if (element.localName === "template") return true;
  if (isFormula(element)) return true;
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

/** The markup in `root` with every shadow root in it, its own included, written as the
 *  template that declares it, which `innerHTML` leaves out. */
export const markupOf = (root: Element | ShadowRoot): string =>
  root.getHTML({ shadowRoots: treesUnder(root).filter(isShadowRoot) });

/** The child of `element` that declares its shadow root. */
const shadowTemplate = (element: Element) =>
  [...builtIn(element, "children")].find(
    (child): child is HTMLTemplateElement =>
      child.localName === "template" &&
      /^(open|closed)$/i.test(child.getAttribute("shadowrootmode") ?? ""),
  );
const declaredFlags = (template: HTMLTemplateElement) => ({
  delegatesFocus: template.hasAttribute("shadowrootdelegatesfocus"),
  clonable: template.hasAttribute("shadowrootclonable"),
  serializable: template.hasAttribute("shadowrootserializable"),
});

const extractShadow = (
  element: Element,
): { shadow: DeclaredShadowSpec; consumedTemplate: Element | null } | null => {
  if (element.shadowRoot) {
    const root = element.shadowRoot;
    return {
      shadow: sealed({
        delegatesFocus: root.delegatesFocus,
        clonable: root.clonable,
        serializable: root.serializable,
        markup: markupOf(root),
      }),
      consumedTemplate: null,
    };
  }
  const template = shadowTemplate(element);
  return template
    ? {
        shadow: sealed({ ...declaredFlags(template), markup: template.innerHTML }),
        consumedTemplate: template,
      }
    : null;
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
  code?: true | undefined;
  view?: true | undefined;
};

/** Walk DOM `nodes` (e.g. the captured SSR `<body>` or a detached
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
    if (element.localName === "script" && isExecutableScript(attrs)) return null;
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
          children: transformed.children as MutableSource["children"],
          markup: transformed.markup,
        };
      }
    }
    if (isOpaqueTag(element.localName, ns, declarations)) {
      return {
        tag: element.localName,
        key,
        attrs,
        children: [],
        markup: markupOf(element),
        opaque: true,
      };
    }
    const extractedShadow = extractShadow(element);
    const code = !ns && element.localName === "pre" && codeOf(element) !== null;
    if (holdsMarkup(element, declarations)) {
      return {
        tag: element.localName,
        key,
        attrs,
        children: [],
        markup: element.innerHTML,
        ...(ns && { ns }),
        ...(code && { code }),
        ...(extractedShadow && { shadow: extractedShadow.shadow }),
      };
    }
    const members = declarations[element.localName]?.views?.members;
    const children: (MutableSource | string)[] = [];
    for (const child of element.childNodes) {
      if (child === extractedShadow?.consumedTemplate) continue;
      if (child.nodeType === Node.TEXT_NODE) {
        children.push((child as Text).data);
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const mapped = walkElement(child as Element);
        if (!mapped) continue;
        if (members && (child as Element).matches(members)) mapped.view = true;
        children.push(mapped);
      }
    }
    return {
      tag: element.localName,
      key,
      attrs,
      children,
      ...(ns && { ns }),
      ...(code && { code }),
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
  // `declaredMarks` in the same pass, then freeze bottom-up with `inReadonly` top-down.
  // A link that leaves the page opens in a new tab where its author set no `target`,
  // as a Markdown link does (records/page-markdown.js, `pageLinks`), so the page and
  // the thread the reader followed it from stay open; the author's `target` outranks the
  // mark (`mergeSourceAttrs`).
  const freezeNode = (
    node: MutableSource,
    inReadonly: boolean,
    paneBody: boolean,
  ): SourceElement => {
    const marks: Record<string, string> = {
      ...(declaredMarks.get(node as MarkableElement) ?? {}),
    };
    // Any link that leaves the page opens in a new tab; only an HTML link takes the
    // mark, as `markExternalLink`: an SVG `<a>` draws no `::after` mark, and one that
    // shows no words takes none (`showsWords`).
    if (
      node.tag === "a" &&
      Object.hasOwn(node.attrs, "href") &&
      opensElsewhere(node.attrs.href!)
    ) {
      marks[RUNTIME_PROJECTED_ATTRIBUTE.target] = "_blank";
      if (!node.ns && showsWords(node)) marks[PAGE_PAINT_ATTRIBUTE.external] = "";
    }
    const isPane = marks[kernelMarks["reading-role"].attribute] === "pane";
    if (isPane) marks[PAGE_PAINT_ATTRIBUTE.scrollHost] = "body";
    if (paneBody) marks[PAGE_PAINT_ATTRIBUTE.scrollSurface] = "body";
    else if (scrolls(node, marks)) marks[PAGE_PAINT_ATTRIBUTE.scrollSurface] ??= "";
    const childReadonly =
      inReadonly || Object.hasOwn(marks, kernelMarks.demo.attribute);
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
      return freezeNode(child, childReadonly, markBody);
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
      ...(node.code && { code: true }),
      ...(node.view && { view: true }),
      scope,
      inReadonly,
    });
  };

  return sealed(
    raw.map((node) =>
      typeof node === "string" ? node : freezeNode(node, false, false),
    ),
  );
}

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

/** Whether a `SourceNode` shows words outside its drawings, as a link's external mark
 *  asks (base/links.ts). */
const showsWords = (node: SourceNode): boolean =>
  typeof node === "string"
    ? /\S/.test(node)
    : !DRAWING_TAGS.includes(node.tag) &&
      (node.markup === undefined
        ? node.children.some(showsWords)
        : /\S/.test(sourceText(node)));

// ---------- Flush hooks ----------

/** What runs before and after each draw of a tree (`flushSubscription`). */
export type FlushHook = Readonly<{
  before: (revising: boolean) => void;
  after: () => void;
  dispose?: () => void;
}>;

/** Tree-level `Renderer.onFlush` subscription running the hook `makeHook` gives, from
 *  the tree's atom registry or as an Effect of the services the tree provides, before
 *  and after each draw, `before` hearing whether `sourceAtom` changed since the last
 *  flush: the page's source, where that is a live revision, or what a surface draws, such
 *  as Page Map's entries. */
export const flushSubscription = <R = never>(
  name: string,
  makeHook: (
    registry: AtomRegistry.AtomRegistry,
  ) => FlushHook | Effect.Effect<FlushHook, never, R>,
  sourceAtom: Atom.Atom<unknown>,
): Subscription.Subscription<never, AtomRegistry.AtomRegistry | R> =>
  Subscription.make(name, [], () =>
    Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* AtomRegistry.AtomRegistry;
        const made = makeHook(registry);
        const hook = Effect.isEffect(made) ? yield* made : made;
        let lastSeen = registry.get(sourceAtom);
        yield* Effect.addFinalizer(() => Effect.sync(() => hook.dispose?.()));
        yield* Renderer.onFlush({
          before: () => {
            const current = registry.get(sourceAtom);
            const revising = current !== lastSeen;
            lastSeen = current;
            hook.before(revising);
          },
          after: hook.after,
        });
        return yield* Effect.never;
      }),
    ).pipe(Stream.fromEffect, Stream.drain),
  );

// ---------- Mounts for atomic markup, declarative shadows, and opaque custom elements ----------

/** Dresses an atomic code or math block (line boxing, syntax highlighting, formula
 *  typesetting) on mount and whenever a live revision changes its markup, which it
 *  writes, since the dressing has moved the nodes the view drew (`FirstMarkup`). */
const CodeBlock = Mount.make(
  "leaf/CodeBlock",
  { args: { markup: Schema.String } },
  (element: Element, { markup }, changes) => {
    let drawn = markup;
    return dressEach(element, changes, ({ markup }) => {
      if (markup !== drawn) element.innerHTML = drawn = markup;
    });
  },
);

/** The markup a code or math block first stood with, whose elements its view draws for
 *  as long as it stands. */
const FirstMarkup = Html.component({
  name: "leaf/FirstMarkup",
  props: Schema.Struct({ markup: Schema.String }),
  model: Schema.String,
  message: Schema.Never,
}).make({
  init: ({ props }) => props.markup,
  update: {},
  parts: (_p, first) => ({ first }),
});

/** Attaches to `host` the root `spec` declares, or answers null where it can't host one
 *  or a script gave it one. A component's constructor often calls `attachShadow`
 *  whatever stands there, and the browser gives it a root its parser attached, emptied,
 *  but refuses one a script attached, as this does, so the host's first such call is
 *  answered here. */
const attachDeclared = (host: Element, spec: Omit<DeclaredShadowSpec, "markup">) => {
  let root: ShadowRoot;
  try {
    root = host.attachShadow({
      mode: "open",
      delegatesFocus: spec.delegatesFocus,
      clonable: spec.clonable,
      serializable: spec.serializable,
    });
  } catch {
    return null;
  }
  host.attachShadow = () => {
    Reflect.deleteProperty(host, "attachShadow");
    root.replaceChildren();
    return root;
  };
  return root;
};

/** Attaches a declared shadow root (`<template shadowrootmode>`) directly to its host
 *  element and updates it on revision changes without leaving a stray `<template>` in
 *  the light tree. The root is open whatever mode the markup names, so Leaf reads focus
 *  and typed words inside it as it does elsewhere on the page. Delivery opens the page's
 *  declared roots before the browser parses them (server/serving/delivery.ts); a thread
 *  message's roots are opened only here. */
const DeclaredShadow = Mount.make(
  "leaf/DeclaredShadow",
  {
    args: {
      delegatesFocus: Schema.Boolean,
      clonable: Schema.Boolean,
      serializable: Schema.Boolean,
      markup: Schema.String,
    },
  },
  (host: Element, args, changes) => {
    const root = host.shadowRoot ?? attachDeclared(host, args);
    // The layers the page opens in it, which stay in its tree, are heard there.
    const listening = root ? hearLayers(root) : () => {};
    return Stream.runForEach(changes, ({ markup }) =>
      Effect.sync(() => root?.setHTMLUnsafe(markup)),
    ).pipe(Effect.ensuring(Effect.sync(listening)), Effect.as(Component.noop));
  },
);

/** Populates an undeclared custom element once via `setHTMLUnsafe` without diffing inside,
 *  and dresses any code or formula blocks it contains. That parse attaches the roots
 *  declared for the elements it makes but not the element's own, so its template is
 *  attached here. */
const OpaqueMount = Mount.make(
  "leaf/OpaqueMount",
  { args: { markup: Schema.String } },
  (element: Element, { markup }) => {
    if (!markup) return Effect.succeed(Component.noop);
    let listening = () => {};
    return dressEach(
      element,
      Stream.concat(Stream.make(markup), Stream.never),
      (markup) => {
        if (markupOf(element) === markup) {
          if (element.shadowRoot) listening = hearLayers(element.shadowRoot);
          return;
        }
        const scratch = element.ownerDocument.createElement(element.localName);
        scratch.setHTMLUnsafe(markup);
        const template = shadowTemplate(scratch);
        if (template) {
          template.remove();
          const root = attachDeclared(element, declaredFlags(template));
          if (root) {
            // Its content rather than its markup, which leaves out the roots declared in it.
            root.replaceChildren(template.content);
            listening = hearLayers(root);
          }
        }
        if (element.innerHTML !== scratch.innerHTML) {
          element.replaceChildren(...scratch.childNodes);
        }
      },
    ).pipe(Effect.ensuring(Effect.sync(() => listening())));
  },
);

// ---------- Drawing ----------

export const mergeSourceAttrs = (
  node: SourceElement,
  overrideAttrs?: DrawOverrides["attrs"],
): Record<string, string> => {
  const merged: Record<string, string> = {
    ...(node.marks ?? EMPTY_MARKS),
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

/** The markup an element holds whole, drawn as elements (omitting top-level declarative
 *  shadow templates already attached to an opaque host by the HTML parser). */
const drawMarkup = (
  h: Html.H<never>,
  markup: string,
  skipShadowTemplate = false,
): never => {
  const parsed = document.createElement("template");
  parsed.innerHTML = markup;
  const draw = (parent: ParentNode, top: boolean): unknown[] =>
    [...parent.childNodes].flatMap<unknown>((node) => {
      if (node instanceof Text) return [node.data];
      if (!(node instanceof Element)) return [];
      const attrs = elementAttrs(node);
      // A script made as an element runs, and the page runs its own already
      // (`extractExecutableScripts`).
      if (node.localName === "script" && isExecutableScript(attrs)) return [];
      if (
        skipShadowTemplate &&
        top &&
        node.localName === "template" &&
        /^(open|closed)$/i.test(attrs.shadowrootmode ?? "")
      )
        return [];
      const element = h.el(node.localName).attrs(attrs);
      return [
        node.localName === "template"
          ? element.prop("innerHTML", node.innerHTML)
          : element.children(draw(node, false) as never),
      ];
    });
  return draw(parsed.content, true) as never;
};

const drawText = (h: Html.H<never>, text: string) =>
  /\S/.test(text)
    ? h.span
        .attr("data-lf-authored", "text")
        .style({ display: "contents" })
        .children(text)
    : text;

// What a Mount asks of the tree it is issued in; the Scope it runs in is its own.
type MountRequirements<D> =
  D extends Mount.Definition<any, any, any, infer R> ? Exclude<R, Scope.Scope> : never;

/** What the authored nodes a view draws ask of the tree they draw in: the seats of their
 *  widgets and Leaf's icon (`SeatFeature`, `IconFeature`), whose implementations the
 *  document's root provides, and what the groups, regions and Mounts they draw need. The
 *  drawers below recurse through untyped Source, so this names their pieces. */
export type AuthoredRequirements =
  | SeatFeature
  | IconFeature
  | Component.Headless.Requirements<
      typeof AskingGroup | typeof FirstMarkup | typeof ReadingRegions
    >
  | MountRequirements<
      | typeof CodeBlock
      | typeof DeclaredShadow
      | typeof OpaqueMount
      | typeof ReadingRegion
    >;

/** Draw one `SourceElement` (with optional attribute/children overrides) or a
 *  `readonly SourceNode[]` list inside any Effect UI view. Non-whitespace bare strings
 *  get `<span data-lf-authored="text" style="display: contents">` so direct authored text
 *  placed beside widget-drawn text inside `<tag>` stays structurally authored and never
 *  coalesces with adjacent generated strings. */
export function drawSource<Msg>(
  h: Html.H<Msg>,
  target: readonly SourceNode[],
): View.Children<Msg, AuthoredRequirements>;
export function drawSource<Msg, const C = never>(
  h: Html.H<Msg>,
  target: SourceElement,
  overrides?: DrawOverrides & { readonly children?: C },
): View.Content<Msg, AuthoredRequirements | View.Requirements<C>>;
export function drawSource<Msg, const C = never>(
  h: Html.H<Msg>,
  target: SourceNode,
  overrides?: DrawOverrides & { readonly children?: C },
): View.Content<Msg, AuthoredRequirements | View.Requirements<C>> | string;
export function drawSource<Msg>(
  h: Html.H<Msg>,
  target: SourceNode | readonly SourceNode[],
  overrides?: DrawOverrides,
): unknown {
  const at = h as Html.H<never>;
  if (typeof target === "string") return drawText(at, target);
  if (Array.isArray(target))
    return (target as readonly SourceNode[]).map((node) =>
      typeof node === "string" ? drawText(at, node) : drawElement(at, node),
    );
  return drawElement(at, target as SourceElement, overrides);
}

/** The views of `nodes` as `h` draws them, as a view's children or a slot's content. */
export const drawNodes = <Msg>(
  h: Html.H<Msg>,
  nodes: readonly SourceNode[],
): View.Children<Msg, AuthoredRequirements> =>
  nodes.map((node) =>
    typeof node === "string" ? node : drawElement(h as Html.H<never>, node),
  ) as never;

/** The element a view draws for `node`, associated with it in the commit that draws it:
 *  the one association of each drawn occurrence with its Source, which `drawnFrom`,
 *  `isWidgetHost` and `standInsFor` read (base/ui-marks.js). Each element
 *  `drawPlainElement` draws takes it, and a widget's `<tag>` takes it from its seat,
 *  with the data the widget draws from and its module's `standIn` (`widget`). The
 *  renderer writes it with the element and again on every patch, so the element a
 *  revision keeps holds the new Source, and a widget's `<tag>` its newest data. */
export const withSource = <E extends View.ElementBuilder<any, any, any, any, any>>(
  element: E,
  source: SourceElement,
  widget?: DrawnOccurrence["widget"],
): E => element.prop("lfDrawn", { source, widget } satisfies DrawnOccurrence);

const drawResolved = (
  h: Html.H<never>,
  node: SourceElement,
  overrides?: DrawOverrides,
): unknown => {
  if (!node.opaque && upgrades(node.tag))
    return SeatFeature.render(h, {
      key: node.key,
      props: { node, overrides },
      fallback: () => drawPlainElement(h, node, overrides) as never,
    });
  if (!node.opaque && node.tag === "lf-icon")
    return IconFeature.render(h, {
      key: node.key,
      props: { node, overrides },
      fallback: () => drawPlainElement(h, node, overrides) as never,
    });
  return drawPlainElement(h, node, overrides);
};

const drawElement = (
  h: Html.H<never>,
  node: SourceElement,
  overrides?: DrawOverrides,
): unknown => {
  const attrs = mergeSourceAttrs(node, overrides?.attrs);
  const group =
    attrs[kernelMarks["reading-role"]!.attribute] === "group" ? attrs.id : undefined;
  return group
    ? AskingGroup(h, {
        key: node.key,
        props: { id: group },
        view: ({ asked }) =>
          drawResolved(
            h,
            node,
            asked
              ? { ...overrides, attrs: { ...overrides?.attrs, [KEY_SCOPE]: asked } }
              : overrides,
          ) as never,
      })
    : drawResolved(h, node, overrides);
};

// The question a group the author declares round a widget stands for, by the group's
// id: the one widget question whose context it is (`prompt.target`), which stands
// there (records/work/place.ts, `questionPlace`); none where the group holds
// several, each of which stands at its own widget.
const contextsPart = selectPart((root) => root.effective.work.contexts);
const groupQuestion = Atom.family((id: string) =>
  Atom.make((get) => {
    const held = get(contextsPart.atom).get(id);
    const [only] = held?.size === 1 ? held : [];
    return only === undefined ? null : questionScope(only);
  }),
);
const GroupQuestion = UiAtom.family(groupQuestion, { name: "GroupQuestion" });

/** A group the author declares round a widget that asks the user carries the question's
 *  name among its key scopes, so its digits answer it wherever the user is in the group
 *  (state/work/source.ts, `questionScope`). */
const AskingGroup = Html.component({
  name: "AskingGroup",
  props: Schema.Struct({ id: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
  reads: { asked: { provider: GroupQuestion, select: (_model, { id }) => id } },
}).make({
  init: () => null,
  update: {},
  parts: (p) => ({ asked: p.reads.asked }),
});

// The reading region an element's marks or a widget's overrides name, which its
// attributes draw. An element with no mount of its own holds it from a `ReadingRegion`
// mount. One that a mount dresses, its markup or its shadow root, holds it from the
// `region` part of a `ReadingRegions` instance of its own, whose layer a revision adds
// or removes without touching that mount.
const drawPlainElement = (
  h: Html.H<never>,
  node: SourceElement,
  overrides?: DrawOverrides,
) =>
  drawAttributed(
    h,
    node,
    blockAttributes(node, mergeSourceAttrs(node, overrides?.attrs)),
    overrides,
  );

/** Leaf's icon on an exported page, which has no panel for it to open: the authored
 *  element, hidden. The application provides it there (`DocumentConfig.offlineInteractive`)
 *  in place of the panel's icon (panel/panel.js, `features`). */
const HiddenIcon = Html.component({
  name: "leaf/HiddenIcon",
  props: IconFeature.props,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const { node, overrides } = h.props;
    return drawPlainElement(h, node, {
      ...overrides,
      attrs: { ...overrides?.attrs, hidden: "" },
    });
  },
});

/** Leaf's icon as an exported page draws it (`HiddenIcon`). */
export const hiddenIconLayer = IconFeature.toLayer(HiddenIcon);

const drawAttributed = (
  h: Html.H<never>,
  node: SourceElement,
  attrs: Readonly<Record<string, string>>,
  overrides?: DrawOverrides,
) => {
  // An element holding markup and one whose children the tree draws are different
  // elements, so a node that changes between the two, as a formula edited into plain
  // code does, is drawn anew rather than patched under the markup a Mount dressed. A
  // view's children take the markup's place.
  const region = regionArgs(attrs);
  const markup = overrides?.children === undefined ? node.markup : undefined;
  const element = withSource(
    h
      .el(node.tag)
      .key(markup === undefined ? node.key : `${node.key}/markup`)
      .attrs(attrs),
    node,
  );
  if (markup !== undefined && !node.shadow && node.tag !== "template")
    return FirstMarkup(h, {
      key: node.key,
      props: { markup },
      view: ({ first }) =>
        ReadingRegions(h, {
          key: node.key,
          view: (regions) => {
            const block = element.children(drawMarkup(h, first, Boolean(node.opaque)));
            return (
              region === undefined ? block : regions.region(block, region)
            ).onMount(
              (node.opaque ? OpaqueMount({ markup }) : CodeBlock({ markup })) as never,
            ) as never;
          },
        }) as never,
    });
  const drawn = node.opaque
    ? element
    : markup !== undefined
      ? element.prop("innerHTML", markup)
      : element.children(
          overrides?.children !== undefined
            ? (overrides.children as never)
            : drawNodes(h, node.children),
        );
  const dressing = node.opaque
    ? OpaqueMount({ markup: node.markup ?? "" })
    : node.shadow
      ? DeclaredShadow(node.shadow)
      : undefined;
  // A link to a place on the page opens the card that shows it (annotations/previews.js),
  // whose trigger carries a mount of its own.
  if (!dressing && node.tag === "a" && !node.ns && node.attrs.href?.startsWith("#"))
    return region === undefined
      ? placeLink(h, drawn as never, node.key)
      : ReadingRegions(h, {
          key: node.key,
          view: (regions) =>
            placeLink(h, regions.region(drawn, region) as never, node.key) as never,
        });
  if (!dressing)
    return region === undefined ? drawn : drawn.onMount(ReadingRegion(region));
  return ReadingRegions(h, {
    key: node.key,
    view: (regions) =>
      (region === undefined ? drawn : regions.region(drawn, region)).onMount(
        dressing as never,
      ) as never,
  });
};
