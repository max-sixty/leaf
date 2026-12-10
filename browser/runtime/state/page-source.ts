/* Canonical page-source atom and its derived `SourceElement` index.

   `pageSourceAtom` is the single source of truth for the page's authored `SourceNode[]`
   tree; `pageSourceIndexAtom` derives the `"page"` scope's id/parent/key lookup map
   from it without a separate manual index write. */
import { Atom, Equal } from "/vendor/effect-ui.js";
import type { AtomRead } from "../base/state-atom.js";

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
  mode: "open" | "closed";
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
  scope?: OutputScope | undefined;
  inExhibit?: boolean | undefined;
}>;
export type SourceNode = SourceElement | string;

/** Freeze `value` with reference-identity `Equal.equals` so unchanged subtrees skip diffing. */
export const sealed = <T extends object>(value: T): T => {
  Equal.byReferenceUnsafe(value);
  return Object.freeze(value);
};

export const EMPTY_SOURCE: readonly SourceNode[] = sealed([]);

const indexParents = new WeakMap<
  ReadonlyMap<string, unknown>,
  ReadonlyMap<SourceElement, SourceElement>
>();
const indexKeys = new WeakMap<
  ReadonlyMap<string, unknown>,
  ReadonlyMap<string, SourceElement>
>();

/** Index every authored element carrying an `id` in `nodes` (skipping `<template>` and
 *  opaque custom-element interiors) and record each element's parent `SourceElement`
 *  and stable Seat key (`node.key`) for O(1) lookups without extra tree scans. */
export function indexSourceById(
  nodes: readonly SourceNode[],
): Map<string, SourceElement> {
  const map = new Map<string, SourceElement>();
  const parents = new Map<SourceElement, SourceElement>();
  const byKey = new Map<string, SourceElement>();
  const visit = (node: SourceElement, parent: SourceElement | null) => {
    if (parent) parents.set(node, parent);
    if (node.attrs.id) map.set(node.attrs.id, node);
    byKey.set(node.key, node);
    if (node.tag === "template" || node.opaque) return;
    for (const child of node.children)
      if (typeof child !== "string") visit(child, node);
  };
  for (const node of nodes) if (typeof node !== "string") visit(node, null);
  indexParents.set(map, parents);
  indexKeys.set(map, byKey);
  return map;
}

const NO_PARENTS: ReadonlyMap<SourceElement, SourceElement> = new Map();
const NO_KEYS: ReadonlyMap<string, SourceElement> = new Map();

export const sourceParentsOf = (
  index: ReadonlyMap<string, unknown>,
): ReadonlyMap<SourceElement, SourceElement> => indexParents.get(index) ?? NO_PARENTS;

export const sourceKeysOf = (
  index: ReadonlyMap<string, unknown>,
): ReadonlyMap<string, SourceElement> => indexKeys.get(index) ?? NO_KEYS;

/** Per-tree `SourceNode[]` atom family (`"page"` kept alive for the document's life). */
export const treeSourceAtom = Atom.family((tree: string) => {
  const atom = Atom.make<readonly SourceNode[]>(EMPTY_SOURCE);
  return tree === "page" ? atom.pipe(Atom.keepAlive) : atom;
});

export const pageSourceAtom = treeSourceAtom("page");

/** The attributes the author wrote on `<body>`, which the document's root draws on the
 *  body it draws (`document-root.ts`). */
export const pageBodyAttributesAtom = Atom.make<Readonly<Record<string, string>>>(
  Object.freeze({}),
).pipe(Atom.keepAlive);

/** Active `"page"` `SourceElement` index map derived directly from `pageSourceAtom`. */
export const pageSourceIndexAtom: Atom.Atom<ReadonlyMap<string, SourceElement>> =
  Atom.map(pageSourceAtom, indexSourceById).pipe(Atom.keepAlive);

/** The current page's live `SourceNode[]` tree, read reactively through `get`. */
export const readPageSource = (get: AtomRead): readonly SourceNode[] =>
  get(pageSourceAtom);
