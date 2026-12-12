/* Matching a revision of Source against the Source it replaces (`reviseSource`): each
   incoming element the revision keeps takes the key of the element it stands for, and
   an unchanged subtree keeps its reference (`Equal.byReferenceUnsafe`), so the tree
   that draws it keeps its nodes, and the focus, typed words and loaded resources in
   them. Logical resource URLs compare equal across a revision's delivery roots
   (`Roots`), so untouched images never reload. The page's own revisions
   (records/leaf-root.js) and a reading of Markdown that replaces another
   (records/page-markdown.js, `markdownSource`) match this way. */
import { freshKey } from "../readings/authored-tree.js";
import { Equal } from "/vendor/effect-ui.js";
import { readAtom, type AtomRead } from "../base/state-atom.js";
import { matchSiblings, type Sibling } from "../lib/sibling-match.js";
import { sealed, type SourceElement, type SourceNode } from "../state/page-source.js";
import { widgetMetaAtom } from "../state/widget-output.js";
import {
  inputBinding,
  registry,
  upgrades,
  type InputDeclaration,
} from "../state/registry.js";

// ---------- logical URL recovery ----------

/** Delivery roots for logical path comparison across revisions (`DeliveryAddress`). */
export type Roots = Readonly<{
  held: string | null;
  arriving: string | null;
  pageRoot?: string | null;
  /** Earlier revision roots that kept `SourceElement`s may still carry after surviving
   *  multiple revisions without reloading (`r1 -> r2 -> r3`). */
  priorRoots?: readonly string[];
}>;

const stripRoots = (
  value: string,
  assetRoots: readonly (string | null | undefined)[],
  pageRoot: string | null,
): { out: string; matched: boolean } => {
  let out = value;
  let matched = false;
  for (const raw of assetRoots) {
    const root = raw?.replace(/\/+$/, "");
    if (root && out.includes(root + "/")) {
      out = out.split(root + "/").join("/");
      matched = true;
    }
  }
  const normalizedPage = pageRoot?.replace(/\/+$/, "") || null;
  if (normalizedPage && out.includes(normalizedPage + "/media/")) {
    out = out.split(normalizedPage + "/media/").join("/media/");
    matched = true;
  }
  return { out, matched };
};

/** Strip revision `assetRoot` (and `pageRoot` for `/media/`) on delivery-addressed
 *  URLs so identical logical resources compare equal across revisions without altering
 *  ordinary literal values (e.g. `a%20b` or `x%2Fy`). */
const unrooted = (
  value: string,
  assetRoot: string | null | readonly (string | null | undefined)[],
  pageRoot: string | null = null,
): string => {
  const roots = Array.isArray(assetRoot) ? assetRoot : [assetRoot];
  const { out, matched } = stripRoots(value, roots, pageRoot);
  if (!matched) return value;
  try {
    return decodeURIComponent(out);
  } catch {
    return out;
  }
};

const unrootedMarkup = (
  markup: string,
  assetRoot: string | null | readonly (string | null | undefined)[],
  pageRoot: string | null = null,
): string =>
  stripRoots(markup, Array.isArray(assetRoot) ? assetRoot : [assetRoot], pageRoot).out;

const heldRoots = (roots: Roots): readonly (string | null)[] =>
  roots.priorRoots?.length ? [roots.held, ...roots.priorRoots] : [roots.held];

const sameValue = (held: string, value: string, roots: Roots) =>
  unrooted(held, heldRoots(roots), roots.pageRoot) ===
  unrooted(value, roots.arriving, roots.pageRoot);

const sameMarkup = (held: string, value: string, roots: Roots) =>
  unrootedMarkup(held, heldRoots(roots), roots.pageRoot) ===
  unrootedMarkup(value, roots.arriving, roots.pageRoot);

// ---------- data-to-data revision matching ----------

const sameRecord = (
  a: Readonly<Record<string, string>> | undefined,
  b: Readonly<Record<string, string>> | undefined,
  roots: Roots | null,
): boolean => {
  const keysA = a ? Object.keys(a) : [];
  const keysB = b ? Object.keys(b) : [];
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!b || !Object.hasOwn(b, key)) return false;
    const va = a![key]!;
    const vb = b[key]!;
    if (va !== vb && (!roots || !sameValue(va, vb, roots))) return false;
  }
  return true;
};

const sameShadowConfig = (
  before: SourceElement["shadow"],
  after: SourceElement["shadow"],
): boolean => {
  if (before === after) return true;
  if (!before || !after) return false;
  return (
    before.mode === after.mode &&
    before.delegatesFocus === after.delegatesFocus &&
    before.clonable === after.clonable &&
    before.serializable === after.serializable
  );
};

/** Whether two `SourceElement` trees represent identical authored markup, reading past
 *  revision delivery roots and checking inherited render context (`inExhibit`). */
export function sameSource(
  before: SourceElement,
  after: SourceElement,
  roots: Roots,
): boolean {
  if (before === after) return true;
  if (
    before.tag !== after.tag ||
    (before.ns ?? "") !== (after.ns ?? "") ||
    Boolean(before.opaque) !== Boolean(after.opaque) ||
    Boolean(before.inExhibit) !== Boolean(after.inExhibit) ||
    (before.markup === undefined) !== (after.markup === undefined) ||
    !sameShadowConfig(before.shadow, after.shadow)
  )
    return false;
  if (before.markup !== undefined && !sameMarkup(before.markup, after.markup!, roots))
    return false;
  if (
    before.shadow &&
    after.shadow &&
    !sameMarkup(before.shadow.markup, after.shadow.markup, roots)
  )
    return false;
  if (!sameRecord(before.attrs, after.attrs, roots)) return false;
  if (!sameRecord(before.marks, after.marks, null)) return false;
  if (before.children.length !== after.children.length) return false;
  for (let i = 0; i < before.children.length; i++) {
    const a = before.children[i]!;
    const b = after.children[i]!;
    if (typeof a === "string" || typeof b === "string") {
      if (a !== b) return false;
    } else if (!sameSource(a, b, roots)) {
      return false;
    }
  }
  return true;
}

/** Whether `after` is drawn as a fresh element rather than as `before` revised, reading
 *  the widget's module (`select`), which says the place each delivered input reads,
 *  through `get`. */
export const drawnAnew = (
  before: SourceElement,
  after: SourceElement,
  get: AtomRead = readAtom,
): boolean => {
  if (after.opaque) return true;
  // Namespace change (e.g. `<annotation-xml>` switching encoding) requires a fresh element.
  if ((before.ns ?? "") !== (after.ns ?? "")) return true;
  // Adding, removing, or changing a declarative shadow root's configuration requires
  // a fresh host element (a live DOM node cannot detach or reconfigure its shadowRoot).
  if (!sameShadowConfig(before.shadow, after.shadow)) return true;
  if (!upgrades(after.tag)) return false;
  // An input bound to other data (`inputBinding`) gives the widget another value, whose
  // provenance a fresh element reports. An unbound input reads nothing, so the place
  // it would select changes no binding.
  const meta = get(widgetMetaAtom(after.tag));
  return Object.entries<InputDeclaration>(registry[after.tag]?.inputs ?? {}).some(
    ([input, declaration]) =>
      !Equal.equals(
        inputBinding(declaration, input, before.attrs, meta),
        inputBinding(declaration, input, after.attrs, meta),
      ),
  );
};

const signatureOf = (
  node: SourceElement,
  root: string | null | readonly (string | null | undefined)[],
  pageRoot?: string | null,
): string => {
  const attrs = Object.entries(node.attrs)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${unrooted(v, root, pageRoot)}`)
    .join("\0");
  const body =
    node.markup !== undefined
      ? unrootedMarkup(node.markup, root, pageRoot)
      : node.children
          .map((c) => (typeof c === "string" ? c : signatureOf(c, root, pageRoot)))
          .join("\x01");
  return `${node.tag}\x02${attrs}\x02${body}`;
};

// What an edit leaves equal in an element it rewrites: its tag, and first its `name`
// where it has one. An `id` tells its element from every other, so one pairs by nothing
// else.
const byTag = ({ tag, attrs }: SourceElement) => (attrs.id ? null : tag);
const byName = ({ tag, attrs }: SourceElement) =>
  attrs.id || !attrs.name ? null : `${tag}\0${attrs.name}`;

/** Each incoming sibling element (`after`) with the held one (`before`) it stands for
 *  (lib/sibling-match.ts, `matchSiblings`): by `id`, by identical markup read past the
 *  delivery roots, and then, among siblings of its kind, by `name` and by place.
 *
 *  The last two are guesses, which a page's own revision makes to keep the words a user
 *  typed into the fields it rewrites. With `guess` false only an element's identity keeps
 *  its node, and a changed element is drawn anew rather than kept while it turns into
 *  another, such as a focused link or button that now leads elsewhere
 *  (records/page-markdown.js, `markdownSource`). */
export function matchSourceElements(
  before: readonly SourceNode[],
  after: readonly SourceNode[],
  roots: Roots,
  guess = true,
): Map<SourceElement, SourceElement> {
  const siblings = (
    nodes: readonly SourceNode[],
    assetRoots: string | null | readonly (string | null)[],
  ): Sibling<SourceElement>[] =>
    nodes
      .filter((node): node is SourceElement => typeof node !== "string")
      .map((node) => ({
        node,
        key: node.attrs.id
          ? `${node.tag}#${node.attrs.id}`
          : signatureOf(node, assetRoots, roots.pageRoot),
      }));
  return matchSiblings(
    siblings(before, heldRoots(roots)),
    siblings(after, roots.arriving),
    guess ? [byName, byTag] : [],
  );
}

/** Reconcile `incoming` `SourceNode[]` against `held` `SourceNode[]`, keeping keys on
 *  matched elements and reusing exact object references (`Equal.byReferenceUnsafe`) on
 *  unchanged subtrees, guessing which sibling is which unless `guess` is false
 *  (`matchSourceElements`). An element rebound to other data is drawn anew
 *  (`drawnAnew`, reading the modules' selections through `get` once per revision). */
export function reviseSource(
  held: readonly SourceNode[],
  incoming: readonly SourceNode[],
  roots: Roots,
  guess = true,
  get: AtomRead = readAtom,
): readonly SourceNode[] {
  const revise = (
    held: readonly SourceNode[],
    incoming: readonly SourceNode[],
  ): readonly SourceNode[] => {
    const matches = matchSourceElements(held, incoming, roots, guess);
    return sealed(
      incoming.map((node) => {
        if (typeof node === "string") return node;
        const prior = matches.get(node);
        if (!prior) return node;
        if (sameSource(prior, node, roots)) return prior;
        if (drawnAnew(prior, node, get)) return sealed({ ...node, key: freshKey() });
        // Keep prior attribute spelling when only the revision's delivery root changed
        // so untouched images/media never reload.
        const attrs: Record<string, string> = {};
        for (const [name, value] of Object.entries(node.attrs)) {
          const kept = prior.attrs[name];
          attrs[name] =
            kept !== undefined && sameValue(kept, value, roots) ? kept : value;
        }
        const children =
          node.markup !== undefined || node.opaque
            ? node.children
            : revise(prior.children, node.children);
        return sealed({
          ...node,
          key: prior.key,
          attrs: Object.freeze(attrs),
          children,
        });
      }),
    );
  };
  return revise(held, incoming);
}
