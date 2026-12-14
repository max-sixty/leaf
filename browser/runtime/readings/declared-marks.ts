/* Registry-declared attribute marks (`$marks`) and structural layout marks computed
   purely over `Source` trees for both page content and agent thread messages.

   Also owns `isPagePaint`, identifying runtime- and registry-painted attributes that
   are not authored markup. */
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { marks as KERNEL_MARKS } from "../state/kernel-facts.js";
import { holdsForAttrs } from "../state/registry.js";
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

export type MarkableElement = {
  readonly tag: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: readonly (MarkableElement | string)[];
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
const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const LAYOUTS = new Set(["column", "workspace"]);

// A heading's words as its name reads them, less a popover's and a tag chip's
// (readings/passages.js, `named`).
const namedText = (node: MarkableElement | string, root: boolean): string => {
  if (typeof node === "string") return node;
  if (
    !root &&
    (Object.hasOwn(node.attrs, "popover") ||
      (node.attrs.class ?? "").split(/\s+/).includes("lf-tag"))
  )
    return "";
  return node.children.map((child) => namedText(child, false)).join("");
};

const openingGroupHeading = (node: MarkableElement): MarkableElement | null => {
  for (const child of node.children) {
    if (typeof child === "string") {
      if (child.trim()) return null;
      continue;
    }
    if (child.tag === "hgroup") {
      return (
        child.children.find(
          (grand): grand is MarkableElement =>
            typeof grand !== "string" && HEADING_TAGS.has(grand.tag),
        ) ?? null
      );
    }
    return HEADING_TAGS.has(child.tag) ? child : null;
  }
  return null;
};

/** Accessible name for a `reading-role` element: its `label` attribute, falling back to
 *  its opening heading / `<hgroup>` for `group` (`passages.element_name`). */
const roleAriaLabel = (node: MarkableElement, roleValue: string): string => {
  const label = node.attrs.label?.trim();
  if (label) return label;
  if (roleValue !== "group") return "";
  const heading = openingGroupHeading(node);
  return heading ? namedText(heading, true).replace(/\s+/g, " ").trim() : "";
};

// The Layouts a class attribute names, each without the `layout-` prefix.
const layoutNames = (classAttr: string | undefined): string[] =>
  (classAttr ?? "")
    .trim()
    .split(/\s+/)
    .filter((token) => token.startsWith("layout-"))
    .map((token) => token.slice("layout-".length))
    .filter((name) => LAYOUTS.has(name));

// Why an authored override means nothing on its element, or null where it holds
// (`registry.contract.authored_inert`).
const authoredInert = (
  key: string,
  declaration: WidgetDeclaration | undefined,
  attrs: Readonly<Record<string, string>>,
  content: boolean,
): "flow" | "content" | null => {
  if (key === "space" && holdsForAttrs(attrs, declaration?.flow)) return "flow";
  return content ? null : "content";
};

const ownMarks = (
  node: MarkableElement,
  declaration: WidgetDeclaration | undefined,
  surface: "page" | "message",
  inFlow: boolean,
): Record<string, string> => {
  const { tag, attrs } = node;
  const content = surface === "message" || !NON_CONTENT_TAGS.has(tag);
  const painted: Record<string, string> = {};
  for (const [key, rawMark] of Object.entries(KERNEL_MARKS)) {
    const mark = rawMark as MarkSpec;
    if (surface === "message" && !mark.message) continue;
    const declared = holdsForAttrs(
      attrs,
      declaration?.[key as keyof WidgetDeclaration],
    );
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
  // A preformatted block's line breaks are its content, so a line can't reflow into
  // the measure the way prose does. One standing in the column or a flow takes the
  // wide room unless its author gave it a width, and layouts.css sizes it to its
  // longest line within that room.
  if (
    surface === "page" &&
    tag === "pre" &&
    inFlow &&
    !Object.hasOwn(painted, KERNEL_MARKS.space.attribute)
  ) {
    painted[KERNEL_MARKS.space.attribute] = "wide";
  }
  if (
    surface === "page" &&
    NATIVE_FLOW_TAGS.has(tag) &&
    !Object.hasOwn(painted, KERNEL_MARKS.space.attribute) &&
    layoutNames(attrs.class).length === 0
  ) {
    painted[KERNEL_MARKS.flow.attribute] = "";
  }
  return painted;
};

/** Compute declared registry marks (`$marks`, `data-lf-reach`, `data-lf-panes`,
 *  `data-lf-layout-box`, `data-lf-layout-shell`, and Layout scroll regions
 *  `data-lf-scroll="layout"`) for every element in `nodes` (skipping inert
 *  `<template>` contents). */
export function computeDeclaredMarks(
  nodes: readonly (MarkableElement | string)[],
  declarations: Readonly<Record<string, WidgetDeclaration | undefined>>,
  surface: "page" | "message" = "page",
): Map<MarkableElement, Record<string, string>> {
  const result = new Map<MarkableElement, Record<string, string>>();
  // `inFlow`: the node stands directly in a column Layout box or a flow.
  const visit = (node: MarkableElement, inFlow: boolean) => {
    const declaration = isElementName(node.tag) ? declarations[node.tag] : undefined;
    const painted = ownMarks(node, declaration, surface, inFlow);
    result.set(node, painted);
    if (node.tag === "template") return;
    const handsRoom =
      Object.hasOwn(painted, KERNEL_MARKS.flow.attribute) ||
      layoutNames(node.attrs.class).includes("column");
    const childElements: MarkableElement[] = [];
    for (const child of node.children) {
      if (typeof child === "string") continue;
      visit(child, handsRoom);
      childElements.push(child);
    }
    // Bottom-up reach on flows (`data-lf-reach`).
    if (Object.hasOwn(painted, KERNEL_MARKS.flow.attribute)) {
      const found = new Set<string>();
      for (const child of childElements) {
        const childMarks = result.get(child);
        if (!childMarks) continue;
        const space = childMarks[KERNEL_MARKS.space.attribute];
        if (space === "wide" || space === "available") found.add(space);
        else if (Object.hasOwn(childMarks, PAGE_PAINT_ATTRIBUTE.reach))
          found.add(childMarks[PAGE_PAINT_ATTRIBUTE.reach]!);
      }
      if (found.has("available")) painted[PAGE_PAINT_ATTRIBUTE.reach] = "available";
      else if (found.size > 0) painted[PAGE_PAINT_ATTRIBUTE.reach] = "wide";
    }
    // Bottom-up panes classification (`data-lf-panes`).
    if (surface === "page") {
      const relevant = childElements.filter(
        (child) => result.has(child) && !IGNORED_PANE_SIBLINGS.has(child.tag),
      );
      const panes = relevant.filter(
        (child) => result.get(child)?.["data-lf-reading-role"] === "pane",
      );
      if (panes.length > 0)
        painted[PAGE_PAINT_ATTRIBUTE.panes] =
          panes.length === relevant.length ? "only" : "some";
    }
  };
  for (const node of nodes) if (typeof node !== "string") visit(node, false);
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
          childMarks["data-lf-reading-role"] === "pane" ||
          Object.hasOwn(childMarks, KERNEL_MARKS.bound.attribute)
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
              if (typeof view === "string") continue;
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
  return result;
}
