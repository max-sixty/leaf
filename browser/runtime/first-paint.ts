/* The page's words before the runtime that draws them has loaded. This module imports no
   vendor bundle, so it arrives and runs well ahead of `leaf.js`, and shows a copy of the
   page's source (`#lf-source`) laid out by the marks the root will draw it with: the two
   read one computation (`readings/declared-marks.ts`), so the page the root draws stands
   where the copy stood. The root removes the copy in the task that draws it
   (document-root.ts, `mountDocument`).

   The copy is `inert`, so the reader can read and scroll it and nothing else: no press,
   typing or selection starts there that the root's draw would then have to carry over.
   An arrival that has a place to land on shows no copy, since the copy would stand at the
   page's top until the runtime took the reader there. Neither does a tab that has shown
   the page before, where the runtime puts back the open tabs, the folds and the place. */
import { PAGE_PAINT_ATTRIBUTE } from "./base/page-paint.js";
import {
  computeDeclaredMarks,
  isOpaqueTag,
  type MarkableElement,
} from "./readings/declared-marks.js";
import type { WidgetDeclaration } from "../types/contract.js";

type Declarations = Readonly<Record<string, WidgetDeclaration | undefined>> & {
  readonly $modules?: Readonly<Record<string, string>>;
};

const HTML_NS = "http://www.w3.org/1999/xhtml";

const LOADS = ["src", "srcset", "srcdoc", "data", "poster", "autoplay"];
const EMPTY_PICTURE = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>";

/** Keeps an element of the copy from fetching, playing or answering anything, which the
 *  root's own draw does, and from closing the disclosure the root draws in its group. A
 *  picture whose size is known shows an empty one, which takes its room (base.css);
 *  Chromium gives a picture without an address none. */
const still = (element: Element) => {
  for (const { name } of [...element.attributes])
    if (name.startsWith("on") || LOADS.includes(name)) element.removeAttribute(name);
  if (element.localName === "details") element.removeAttribute("name");
  if (!(element instanceof HTMLImageElement)) return;
  element.alt = "";
  if (element.hasAttribute(PAGE_PAINT_ATTRIBUTE.mediaWidth))
    element.src = EMPTY_PICTURE;
};

/** `template`'s content as the root will lay it out, marked and inert. */
const copyOf = (template: HTMLTemplateElement, declarations: Declarations) => {
  const copy = template.content.cloneNode(true) as DocumentFragment;
  for (const script of copy.querySelectorAll("script")) script.remove();
  const drawn = new Map<MarkableElement, Element>();
  const read = (element: Element, view: boolean): MarkableElement => {
    const attrs = Object.fromEntries(
      [...element.attributes].map(({ name, value }) => [name, value]),
    );
    const tag = element.localName;
    const ns = element.namespaceURI === HTML_NS ? undefined : element.namespaceURI!;
    const node: MarkableElement = {
      tag,
      attrs,
      ...(ns && { ns }),
      ...(view && { view }),
      children: isOpaqueTag(tag, ns, declarations) ? [] : readChildren(element),
    };
    drawn.set(node, element);
    return node;
  };
  const readChildren = (parent: ParentNode & Node): (MarkableElement | string)[] => {
    const members =
      parent instanceof Element ? declarations[parent.localName]?.views?.members : null;
    return [...parent.childNodes].flatMap((child) => {
      if (child instanceof Text) return child.data;
      if (!(child instanceof Element)) return [];
      return read(child, Boolean(members && child.matches(members)));
    });
  };
  const nodes = readChildren(copy);
  for (const [node, marks] of computeDeclaredMarks(nodes, declarations)) {
    const element = drawn.get(node)!;
    for (const [name, value] of Object.entries(marks))
      if (!element.hasAttribute(name)) element.setAttribute(name, value);
    // As a widget stands while its module loads (host/widget-host.ts, the loading view):
    // inert, with one of its views open.
    if (declarations.$modules?.[node.tag]) {
      element.toggleAttribute("inert", true);
      element.setAttribute("aria-busy", "true");
    }
    const views = node.children.filter(
      (child): child is MarkableElement =>
        typeof child !== "string" && Boolean(child.view),
    );
    for (const [at, member] of views.entries()) {
      drawn.get(member)!.setAttribute("data-lf-view", "");
      drawn.get(member)!.toggleAttribute("hidden", at > 0);
    }
  }
  for (const element of copy.querySelectorAll("*")) still(element);
  for (const element of copy.children) element.toggleAttribute("inert", true);
  return copy;
};

const source = document.getElementById("lf-source");
const registry = window.lfPreloadReads?.find(([kind]) => kind === "registry")?.[1];
/** Whether the tab kept a view as it last left the page (features/version-continuity.js). */
const shownHere = () => {
  const scope = document.documentElement.dataset.lfPageScope ?? "";
  try {
    return sessionStorage.getItem(`${scope}lf-view`) !== null;
  } catch {
    // A tab whose storage is blocked keeps no view.
    return false;
  }
};
const named = new URLSearchParams(location.search).has("thread") || location.hash;
if (source instanceof HTMLTemplateElement && registry && !named && !shownHere())
  void registry.then(
    (text) => {
      const shown = document.documentElement.hasAttribute("data-lf-startup-error");
      if (source.isConnected && !shown)
        source.after(copyOf(source, JSON.parse(text) as Declarations));
    },
    // The boot reads the registry too, and reports what it failed with.
    () => {},
  );
