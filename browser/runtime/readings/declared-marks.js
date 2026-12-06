/* Compiled from declared-marks.ts by build/typescript.mjs; edit that file. */ /* Registry-declared attribute marks (`$marks`) computed purely over `Source` trees
   for both page content and agent thread messages.

   Mirrors Python's `revision_delivery.mark_declared` (kept for `--runtime` offline
   export's no-JS outer HTML fallback); both painters share `tests/declared_marks_cases.json`
   so they cannot drift. Also owns `isPagePaint`, identifying runtime- and registry-painted
   attributes that are not authored markup. */
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { marks as KERNEL_MARKS } from "../state/kernel-facts.js";
import { holdsForAttrs } from "../state/registry.js";
import { isElementName } from "../state/registry-contract.js";


const PAGE_PAINT_ATTRIBUTES                      = new Set(
  Object.values(PAGE_PAINT_ATTRIBUTE),
);

/** Whether an attribute on a page element is runtime or registry paint rather than
 *  authored markup (`shallowSigs`, `page check --render`). */
export const isPagePaint = (name        )          =>
  PAGE_PAINT_ATTRIBUTES.has(name) ||
  Object.values(KERNEL_MARKS).some((mark) => mark.attribute === name);
















const NATIVE_FLOW_TAGS = new Set(["section", "article", "details"]);
const NON_CONTENT_TAGS = new Set(["html", "body", "main"]);
const IGNORED_PANE_SIBLINGS = new Set(["script", "style", "template"]);

const layoutNames = (classAttr                    )           =>
  (classAttr ?? "")
    .trim()
    .split(/\s+/)
    .filter((token) => token.startsWith("layout-"))
    .map((token) => token.slice("layout-".length));

const authoredInert = (
  key        ,
  mark          ,
  declaration                               ,
  attrs                                  ,
  content         ,
)                => {
  if (key === "space" && holdsForAttrs(attrs, declaration?.flow)) return "flow";
  const condition = mark.authored_on;
  const holds =
    condition === "content"
      ? content
      : Boolean(declaration?.[key                           ]);
  return holds ? null : (condition ?? null);
};

const ownMarks = (
  tag        ,
  attrs                                  ,
  declaration                               ,
  surface                    ,
)                         => {
  const content = surface === "message" || !NON_CONTENT_TAGS.has(tag);
  const painted                         = {};
  for (const [key, rawMark] of Object.entries(KERNEL_MARKS)) {
    const mark = rawMark            ;
    if (surface === "message" && !mark.message) continue;
    const declared = holdsForAttrs(
      attrs,
      declaration?.[key                           ],
    );
    const authored = mark.authored;
    const inert = authored
      ? authoredInert(key, mark, declaration, attrs, content)
      : null;
    if (inert === "flow") continue;
    let value        ;
    if (authored && Object.hasOwn(attrs, authored) && !inert) {
      value = attrs[authored] ;
    } else if (declared) {
      if (key === "views" && typeof declared === "object" && declared !== null) {
        const viewDecl = declared                                        ;
        painted[PAGE_PAINT_ATTRIBUTE.viewMembers] = viewDecl.members;
        value = viewDecl.parts ? "parts" : "";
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
      if (!Object.hasOwn(attrs, "aria-label") && Object.hasOwn(attrs, "label"))
        painted["aria-label"] = attrs.label ;
    }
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

/** Compute declared registry marks (`$marks`, `data-lf-reach`, `data-lf-panes`) for
 *  every element in `nodes` (skipping inert `<template>` contents). */
export function computeDeclaredMarks(
  nodes                                       ,
  declarations                                                         ,
  surface                     = "page",
)                                               {
  const result = new Map                                         ();
  const visit = (node                 ) => {
    const declaration = isElementName(node.tag) ? declarations[node.tag] : undefined;
    const painted = ownMarks(node.tag, node.attrs, declaration, surface);
    result.set(node, painted);
    if (node.tag === "template") return;
    const childElements                    = [];
    for (const child of node.children) {
      if (typeof child === "string") continue;
      visit(child);
      childElements.push(child);
    }
    // Bottom-up reach on flows (`data-lf-reach`, matching Python's `_reach`).
    if (Object.hasOwn(painted, KERNEL_MARKS.flow.attribute)) {
      const found = new Set        ();
      for (const child of childElements) {
        const childMarks = result.get(child);
        if (!childMarks) continue;
        if (layoutNames(child.attrs.class).includes("sidebar")) {
          found.add("available");
        } else {
          const space = childMarks[KERNEL_MARKS.space.attribute];
          if (space === "wide" || space === "available") found.add(space);
          else if (Object.hasOwn(childMarks, "data-lf-reach"))
            found.add(childMarks["data-lf-reach"] );
        }
      }
      if (found.has("available")) painted["data-lf-reach"] = "available";
      else if (found.size > 0) painted["data-lf-reach"] = "wide";
    }
    // Bottom-up panes classification (`data-lf-panes`, matching Python's `_panes`).
    if (surface === "page") {
      const relevant = childElements.filter(
        (child) => result.has(child) && !IGNORED_PANE_SIBLINGS.has(child.tag),
      );
      const panes = relevant.filter(
        (child) => result.get(child)?.["data-lf-reading-role"] === "pane",
      );
      if (panes.length > 0)
        painted["data-lf-panes"] = panes.length === relevant.length ? "only" : "some";
    }
  };
  for (const node of nodes) if (typeof node !== "string") visit(node);
  return result;
}
