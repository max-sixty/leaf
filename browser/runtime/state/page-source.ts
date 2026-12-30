/* Canonical page-source atom and its derived `SourceElement` index.

   `pageSourceAtom` is the single source of truth for the page's authored `SourceNode[]`
   tree; `pageSourceIndexAtom` derives the `"page"` scope's id/parent/key lookup map
   from it without a separate manual index write. */
import { Atom, Equal } from "/vendor/effect-ui.js";
import { createStateAtom, type AtomRead } from "../base/state-atom.js";
import { labelWords } from "../lib/words.js";

export type OutputScope =
  | Readonly<{ kind: "page" }>
  | Readonly<{
      kind: "message";
      thread: string;
      message: string;
      drawing?: string;
    }>;

export type MessageOutputScope = Extract<OutputScope, { kind: "message" }>;

export const PAGE_OUTPUT_SCOPE: OutputScope = Object.freeze({ kind: "page" });

export type DeclaredShadowSpec = Readonly<{
  delegatesFocus: boolean;
  clonable: boolean;
  serializable: boolean;
  markup: string;
}>;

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
  // A `pre` holding code (readings/block-anchors.js, `codeOf`), read from the element the
  // Source was walked from.
  code?: true | undefined;
  // One of its parent's declared views: the browser matches the parent's `views.members`
  // selector on the element the Source was walked from.
  view?: true | undefined;
  scope?: OutputScope | undefined;
  inReadonly?: boolean | undefined;
}>;
export type SourceNode = SourceElement | string;

/** Freeze `value` with reference-identity `Equal.equals` so unchanged subtrees skip diffing. */
export const sealed = <T extends object>(value: T): T => {
  Equal.byReferenceUnsafe(value);
  return Object.freeze(value);
};

/** Appends `nodes` to `parent` as elements of its document, hearing each `made`, less
 *  those `omit` names, given the element holding each. */
export function sourceElements(
  nodes: readonly SourceNode[],
  parent: Node,
  each: {
    made?: (element: Element, source: SourceElement) => void;
    omit?: (source: SourceElement, holder: SourceElement | null) => boolean;
  } = {},
  holder: SourceElement | null = null,
) {
  const doc = parent.ownerDocument!;
  for (const node of nodes) {
    if (typeof node === "string") {
      parent.appendChild(doc.createTextNode(node));
      continue;
    }
    if (each.omit?.(node, holder)) continue;
    const element = node.ns
      ? doc.createElementNS(node.ns, node.tag)
      : doc.createElement(node.tag);
    for (const [name, value] of Object.entries(node.attrs)) {
      try {
        element.setAttribute(name, value);
      } catch {
        // The parser admits names in authored source that this refuses.
      }
    }
    each.made?.(element, node);
    if (node.markup !== undefined) element.innerHTML = node.markup;
    else sourceElements(node.children, element, each, node);
    parent.appendChild(element);
  }
}

export const EMPTY_SOURCE: readonly SourceNode[] = sealed([]);

/** What `indexSource` finds in a source tree: each element with an `id`, by it; every
 *  element, by its stable Seat key (`node.key`); each element's parent; and for each id a
 *  `<label for>` names, the first such label. */
export type SourceIndex = Readonly<{
  byId: ReadonlyMap<string, SourceElement>;
  byKey: ReadonlyMap<string, SourceElement>;
  parents: ReadonlyMap<SourceElement, SourceElement>;
  labels: ReadonlyMap<string, SourceElement>;
}>;

/** Indexes every authored element in `nodes`, skipping `<template>` and opaque
 *  custom-element interiors. */
export function indexSource(nodes: readonly SourceNode[]): SourceIndex {
  const byId = new Map<string, SourceElement>();
  const byKey = new Map<string, SourceElement>();
  const parents = new Map<SourceElement, SourceElement>();
  const labels = new Map<string, SourceElement>();
  const visit = (node: SourceElement, parent: SourceElement | null) => {
    if (parent) parents.set(node, parent);
    if (node.attrs.id) byId.set(node.attrs.id, node);
    byKey.set(node.key, node);
    const named = node.tag === "label" ? node.attrs.for : undefined;
    if (named && !labels.has(named)) labels.set(named, node);
    if (node.tag === "template" || node.opaque) return;
    for (const child of node.children)
      if (typeof child !== "string") visit(child, node);
  };
  for (const node of nodes) if (typeof node !== "string") visit(node, null);
  return sealed({ byId, byKey, parents, labels });
}

/** Whether `holder`, an element or an id, is `node` (or the element of its id) or holds it
 *  in the page or message `index` reads. */
export function sourceHolds(
  { byId, parents }: SourceIndex,
  holder: SourceElement | string,
  node: SourceElement | string | null | undefined,
): boolean {
  let at = typeof node === "string" ? byId.get(node) : node;
  for (; at; at = parents.get(at))
    if (typeof holder === "string" ? at.attrs.id === holder : at === holder)
      return true;
  return false;
}

/** The live page's `SourceNode[]` tree, kept alive for the document's life. */
export const pageSourceAtom = Atom.make<readonly SourceNode[]>(EMPTY_SOURCE).pipe(
  Atom.keepAlive,
);

/** The page's source as the document's root has drawn it: `pageSourceAtom`'s value once
 *  the draw that shows it has committed, and null before the root's first draw. The root's flush is its one writer
 *  (records/leaf-root.js, `SourceDrawn`). A reader that reads the live page beside the
 *  source, as a comparison of versions does, follows this rather than `pageSourceAtom`,
 *  and so does a wait for a revision's draw (features/version.js). */
export const pageSourceDrawn = createStateAtom<readonly SourceNode[] | null>(null);

/** Whether the page's scripts have run over the page Leaf drew, each through its
 *  synchronous prefix, or on a page with none, whether that page stands drawn: from then
 *  on the page's words are its author's to change, and every route that names some may
 *  start (readings/anchor-resolution.js, `anchoringIsReady`). The page's script runner
 *  alone sets it, once (records/leaf-root.js, `runHeadScripts`). */
export const pageScriptsRan = createStateAtom(false);

/** The `lang` and `dir` the author wrote on `<html>`, as written, null where absent,
 *  and the title the author wrote in its document's `<title>`. */
export type AuthoredRoot = Readonly<{
  lang: string | null;
  dir: string | null;
  title: string;
}>;

/** What `root`, an authored `<html>`, says of its `lang` and `dir`, and its document of
 *  its title. */
export const authoredRootOf = (root: Element): AuthoredRoot => ({
  lang: root.getAttribute("lang"),
  dir: root.getAttribute("dir"),
  title: labelWords(root.ownerDocument.title),
});

/** What the document delivery wrote says of its `lang`, `dir` and title, read as this
 *  module loads, before the root draws anything into them (document-root.js). */
export const deliveredRoot: AuthoredRoot =
  typeof document !== "undefined"
    ? authoredRootOf(document.documentElement)
    : { lang: null, dir: null, title: "" };
/** The `<html>` `lang` and `dir` and the title of the revision shown, which the
 *  document root's head writes (document-root.js): as delivery wrote them, as a
 *  revision since said them, or with the title a page's own script wrote into
 *  `document.title` (document-root.js, `TitleWrites`). */
export const authoredRootAtom = Atom.make<AuthoredRoot>(deliveredRoot).pipe(
  Atom.keepAlive,
);
/** The page's title as its author last set it (`authoredRootAtom`): what every reader of
 *  "this page's title" reads, whatever the tab shows in front of it. */
export const authoredTitleAtom = Atom.map(authoredRootAtom, ({ title }) => title);

/** The index of the page's source. */
export const pageSourceIndexAtom: Atom.Atom<SourceIndex> = Atom.map(
  pageSourceAtom,
  indexSource,
).pipe(Atom.keepAlive);

/** The current page's live `SourceNode[]` tree, read reactively through `get`. */
export const readPageSource = (get: AtomRead): readonly SourceNode[] =>
  get(pageSourceAtom);
