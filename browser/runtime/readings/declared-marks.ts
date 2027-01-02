/* What the runtime marks an authored element with before it draws it: the registry's
   declared marks (`$marks`), the page's layout, what scrolls, a link that leaves the page
   and a picture's size. Computed purely over a `Source` tree, for page content and agent
   thread messages, and over the early copy of the page (`first-paint.ts`), which stands
   where the drawn page will because both take every mark that decides layout from here.

   Also owns `isPagePaint`, identifying runtime- and registry-painted attributes that
   are not authored markup, plus the pure `isOpaqueTag`. Imports no vendor bundle, so the
   early copy's code stays small. */
import { opensElsewhere } from "../base/links.js";
import {
  PAGE_PAINT_ATTRIBUTE,
  RUNTIME_PROJECTED_ATTRIBUTE,
  sidewaysBlock,
} from "../base/page-paint.js";
import { marks as KERNEL_MARKS, SILENT } from "../state/kernel-facts.js";
import { authoredInert, holdsFor, isReadonlySample } from "../shared/declared-fact.js";
import { openingTitle } from "../lib/element-title.js";
import { titleWords } from "../shared/element-title.js";
import { layoutNames } from "../shared/layout-names.js";
import { DRAWING_TAGS } from "../shared/shown-box.js";
import { isViewElement } from "../lib/source-nodes.js";
import { labelWords } from "../lib/text-format.js";
import { isElementName } from "../state/registry-contract.js";
import type { WidgetDeclaration } from "../../types/contract.js";

const PAGE_PAINT_ATTRIBUTES: ReadonlySet<string> = new Set(
  Object.values(PAGE_PAINT_ATTRIBUTE),
);

/** Whether an attribute on a page element is runtime or registry paint rather than
 *  authored markup (`shallowSigs`, `page check --render`). */
export const isPagePaint = (name: string): boolean =>
  PAGE_PAINT_ATTRIBUTES.has(name) ||
  Object.values(KERNEL_MARKS).some((mark) => mark.attribute === name);

/** Whether a tag is an undeclared custom element whose subtree stays opaque. */
export const isOpaqueTag = (
  tag: string,
  ns: string | undefined,
  declarations: Readonly<Record<string, WidgetDeclaration | undefined>>,
): boolean =>
  !ns && tag.includes("-") && tag !== "lf-age" && !Object.hasOwn(declarations, tag);

/** Whether an element is drawn as a scroll surface (`data-lf-scroll`): a sideways block
 *  (`pre`, non-presentation `table`), a non-verbatim `content: data` element, or a
 *  bounded scrollable block. */
const scrolls = (
  node: Readonly<{
    tag: string;
    ns?: string | undefined;
    attrs: Readonly<Record<string, string>>;
  }>,
  marks: Readonly<Record<string, string>>,
): boolean =>
  !node.ns &&
  (sidewaysBlock(node.tag, (name) => node.attrs[name]) ||
    (marks[KERNEL_MARKS.content.attribute] === "data" &&
      !Object.hasOwn(marks, KERNEL_MARKS.verbatim.attribute)) ||
    Object.hasOwn(marks, KERNEL_MARKS.scrollable.attribute));

export type MarkableElement = {
  readonly tag: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: readonly (MarkableElement | string)[];
  readonly markup?: string | undefined;
  readonly ns?: string | undefined;
  // One of its parent's declared views (`SourceElement`'s `view`).
  readonly view?: true | undefined;
};

type MarkSpec = {
  readonly attribute: string;
  readonly authored?: string;
  readonly message: boolean;
  readonly presence?: boolean;
  readonly role?: Readonly<Record<string, string>>;
};

const NATIVE_FLOW_TAGS = new Set(["section", "article", "details", "figure"]);
const NON_CONTENT_TAGS = new Set(["html", "body", "main"]);
const IGNORED_PANE_SIBLINGS = new Set(["script", "style", "template"]);
const PICTURE_TAGS = new Set(["img", "svg", "video", "canvas"]);

const MARKABLE = {
  tagOf: (node: MarkableElement) => node.tag,
  attrsOf: (node: MarkableElement) => node.attrs,
  childrenOf: (node: MarkableElement) => node.children,
  silent: SILENT,
};

/** Accessible name for a `reading-role` element: its `label` attribute, falling back to
 *  its opening heading / `<hgroup>` for `group` (server/source/passages.ts,
 *  `elementName`). */
const roleAriaLabel = (node: MarkableElement, roleValue: string): string => {
  const label = node.attrs.label?.trim();
  if (label) return label;
  if (roleValue !== "group") return "";
  const heading = openingTitle(MARKABLE, node, true);
  return heading ? labelWords(titleWords(MARKABLE, heading)) : "";
};

// The size of the page's own picture an element shows, which the picture's address states
// (`<digest>.<width>x<height>.png`), so its room stands before it loads. A widget may name
// several, and takes the greatest width and the greatest height among them.
const MEDIA_SIZE = /^\/(?!\/)(?:.*\/)?media\/\w+\.(\d+)x(\d+)\.\w+$/;
const mediaSize = (addresses: readonly string[]): [string, string] | null => {
  const sizes = addresses.flatMap((address) => {
    const found = MEDIA_SIZE.exec(address.split("?")[0]!);
    return found ? [[Number(found[1]), Number(found[2])] as const] : [];
  });
  if (!sizes.length) return null;
  return [
    String(Math.max(...sizes.map(([width]) => width))),
    String(Math.max(...sizes.map(([, height]) => height))),
  ];
};

/** The width an `available` block's one picture is drawn at, as its markup states it:
 *  the picture's `width` attribute, or where that is omitted an SVG's `viewBox` width or
 *  the width in an image's address. A widget states its own (`--lf-natural-width`). */
const pictureWidth = ({ tag, attrs, children }: MarkableElement): number => {
  if (PICTURE_TAGS.has(tag)) {
    if (Object.hasOwn(attrs, "width")) return Number(attrs.width);
    if (tag === "svg") return Number(attrs.viewBox?.trim().split(/[\s,]+/)[2]);
    return tag === "img" ? Number(mediaSize([attrs.src ?? ""])?.[0]) : NaN;
  }
  if (isElementName(tag)) return NaN;
  const shown = children.filter((child) =>
    typeof child === "string"
      ? /\S/.test(child)
      : child.tag !== "figcaption" && child.tag !== "source",
  );
  const [only] = shown;
  return shown.length === 1 && typeof only === "object" ? pictureWidth(only) : NaN;
};

const ownMarks = (
  node: MarkableElement,
  declaration: WidgetDeclaration | undefined,
  surface: "page" | "message",
): Record<string, string> => {
  const { tag, attrs } = node;
  const content = surface === "message" || !NON_CONTENT_TAGS.has(tag);
  const painted: Record<string, string> = {};
  for (const [key, rawMark] of Object.entries(KERNEL_MARKS)) {
    const mark = rawMark as MarkSpec;
    if (surface === "message" && !mark.message) continue;
    const declared = holdsFor(attrs, declaration?.[key as keyof WidgetDeclaration]);
    const authored = mark.authored;
    const inert = authored ? authoredInert(key, declaration, attrs, content) : null;
    if (inert === "flow") continue;
    let value: string;
    if (authored && Object.hasOwn(attrs, authored) && !inert) {
      value = attrs[authored]!;
    } else if (declared) {
      if (key === "views" && typeof declared === "object" && declared !== null) {
        const viewDecl = declared as { members: string };
        painted[PAGE_PAINT_ATTRIBUTE.viewMembers] = viewDecl.members;
        value = "";
      } else {
        value = declared === true || mark.presence ? "" : String(declared);
      }
    } else {
      continue;
    }
    painted[mark.attribute] = value;
    const role = mark.role?.[value];
    if (role) {
      if (!Object.hasOwn(attrs, "role")) painted.role = role;
      if (!Object.hasOwn(attrs, "aria-label")) {
        const ariaLabel = roleAriaLabel(node, value);
        if (ariaLabel) painted["aria-label"] = ariaLabel;
      }
    }
  }
  const size = mediaSize(
    tag === "img" ? [attrs.src ?? ""] : declaration ? Object.values(attrs) : [],
  );
  if (size)
    [
      painted[PAGE_PAINT_ATTRIBUTE.mediaWidth],
      painted[PAGE_PAINT_ATTRIBUTE.mediaHeight],
    ] = size;
  if (isReadonlySample(tag, attrs)) {
    painted[PAGE_PAINT_ATTRIBUTE.readonly] = "";
  }
  if (
    surface === "page" &&
    NATIVE_FLOW_TAGS.has(tag) &&
    !Object.hasOwn(painted, KERNEL_MARKS.space.attribute) &&
    layoutNames(attrs.class).length === 0
  ) {
    painted[KERNEL_MARKS.flow.attribute] = "";
  }
  // Written into the element's style, since Safari 26 has no typed `attr()`.
  if (surface === "page" && painted[KERNEL_MARKS.space.attribute] === "available") {
    const width = pictureWidth(node);
    if (width > 0) painted.style = `--lf-media-width: ${width}px;`;
  }
  return painted;
};

/** An element's attributes as it is drawn: the author's own over Leaf's `marks`, but for
 *  `style`, which holds both. */
export const withMarks = (
  attrs: Readonly<Record<string, string>>,
  marks: Readonly<Record<string, string>>,
): Record<string, string> => ({
  ...marks,
  ...attrs,
  ...(marks.style && attrs.style && { style: `${marks.style} ${attrs.style}` }),
});

/** Compute declared registry marks (`$marks`, `data-lf-panes`, `data-lf-layout-box`,
 *  `data-lf-layout-shell`, and Layout scroll regions
 *  `data-lf-scroll="layout"`) for every element in `nodes` (skipping inert
 *  `<template>` contents). */
export function computeDeclaredMarks(
  nodes: readonly (MarkableElement | string)[],
  declarations: Readonly<Record<string, WidgetDeclaration | undefined>>,
  surface: "page" | "message" = "page",
): Map<MarkableElement, Record<string, string>> {
  const result = new Map<MarkableElement, Record<string, string>>();
  const visit = (node: MarkableElement) => {
    const declaration = isElementName(node.tag) ? declarations[node.tag] : undefined;
    const painted = ownMarks(node, declaration, surface);
    result.set(node, painted);
    if (node.tag === "template") return;
    const childElements: MarkableElement[] = [];
    for (const child of node.children) {
      if (typeof child === "string") continue;
      visit(child);
      childElements.push(child);
    }
    // Bottom-up panes classification (`data-lf-panes`).
    if (surface === "page") {
      const relevant = childElements.filter(
        (child) => result.has(child) && !IGNORED_PANE_SIBLINGS.has(child.tag),
      );
      const panes = relevant.filter(
        (child) =>
          result.get(child)?.[KERNEL_MARKS["reading-role"].attribute] === "pane",
      );
      if (panes.length > 0)
        painted[PAGE_PAINT_ATTRIBUTE.panes] =
          panes.length === relevant.length ? "only" : "some";
    }
  };
  for (const node of nodes) if (typeof node !== "string") visit(node);
  if (surface === "page") {
    // Mark a page Layout box and, for a workspace, mark its non-pane body children
    // as Layout reading regions (`data-lf-scroll="layout"`).
    const markLayoutBox = (box: MarkableElement) => {
      result.get(box)![PAGE_PAINT_ATTRIBUTE.layoutBox] = "";
      if (!layoutNames(box.attrs.class).includes("workspace")) return;
      for (const child of box.children) {
        if (
          typeof child === "string" ||
          child.tag === "header" ||
          child.tag === "footer" ||
          IGNORED_PANE_SIBLINGS.has(child.tag)
        )
          continue;
        const childMarks = result.get(child)!;
        if (
          childMarks[KERNEL_MARKS["reading-role"].attribute] === "pane" ||
          Object.hasOwn(childMarks, KERNEL_MARKS.scrollable.attribute)
        )
          continue;
        childMarks[PAGE_PAINT_ATTRIBUTE.scrollSurface] = "layout";
      }
    };
    const main =
      nodes.find(
        (node): node is MarkableElement =>
          typeof node !== "string" && node.tag === "main",
      ) ?? null;
    if (main) {
      const mainMarks = result.get(main)!;
      if (layoutNames(main.attrs.class).length > 0) {
        markLayoutBox(main);
      } else {
        let hasDirectLayout = false;
        let hasViews = false;
        for (const child of main.children) {
          if (typeof child === "string") continue;
          const childMarks = result.get(child)!;
          if (layoutNames(child.attrs.class).length > 0) {
            markLayoutBox(child);
            hasDirectLayout = true;
          }
          if (Object.hasOwn(childMarks, KERNEL_MARKS.views.attribute)) {
            const viewLayouts: [MarkableElement, MarkableElement][] = [];
            for (const view of child.children) {
              if (!isViewElement(view)) continue;
              for (const box of view.children) {
                if (typeof box === "string") continue;
                if (layoutNames(box.attrs.class).length > 0)
                  viewLayouts.push([view, box]);
              }
            }
            if (viewLayouts.length > 0) {
              hasViews = true;
              for (const [view, box] of viewLayouts) {
                result.get(view)![PAGE_PAINT_ATTRIBUTE.layoutShell] = "";
                markLayoutBox(box);
              }
            }
          }
        }
        if (hasViews) mainMarks[PAGE_PAINT_ATTRIBUTE.layoutShell] = "views";
        else if (hasDirectLayout) mainMarks[PAGE_PAINT_ATTRIBUTE.layoutShell] = "";
      }
    }
  }
  for (const [node, painted] of result) markLinkAndScroll(node, painted, result);
  return result;
}

/** Whether `node` shows words outside its drawings, as a link's external mark asks
 *  (base/links.ts). */
const showsWords = (node: MarkableElement | string): boolean =>
  typeof node === "string"
    ? /\S/.test(node)
    : !DRAWING_TAGS.includes(node.tag) &&
      (node.markup === undefined
        ? node.children.some(showsWords)
        : /\S/.test(node.markup.replace(/<[^>]*>/g, "")));

// A link that leaves the page opens in a new tab where its author set no `target`, as a
// Markdown link does (records/page-markdown.js, `pageLinks`), so the page and the thread
// the reader followed it from stay open; the author's `target` outranks the mark
// (`mergeSourceAttrs`). Only an HTML link takes the external mark, as `markExternalLink`:
// an SVG `<a>` draws no `::after` mark, and one that shows no words takes none.
const markLinkAndScroll = (
  node: MarkableElement,
  painted: Record<string, string>,
  result: ReadonlyMap<MarkableElement, Record<string, string>>,
) => {
  if (
    node.tag === "a" &&
    Object.hasOwn(node.attrs, "href") &&
    opensElsewhere(node.attrs.href!)
  ) {
    painted[RUNTIME_PROJECTED_ATTRIBUTE.target] = "_blank";
    if (!node.ns && showsWords(node)) painted[PAGE_PAINT_ATTRIBUTE.external] = "";
  }
  if (painted[KERNEL_MARKS["reading-role"].attribute] === "pane") {
    painted[PAGE_PAINT_ATTRIBUTE.scrollHost] = "body";
    const body = node.children.find(
      (child): child is MarkableElement =>
        typeof child !== "string" && child.tag !== "header" && child.tag !== "footer",
    );
    const bodyMarks = body && result.get(body);
    if (bodyMarks) bodyMarks[PAGE_PAINT_ATTRIBUTE.scrollSurface] = "body";
  }
  if (scrolls(node, painted)) painted[PAGE_PAINT_ATTRIBUTE.scrollSurface] ??= "";
};
