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

/** Match incoming sibling `SourceElement`s (`after`) against previous siblings (`before`):
 *  1. Compatible authored `id` + tag
 *  2. Unique identical unrooted markup signature (forms anchor boundaries)
 *  3. Within each interval bounded by monotonically increasing anchors: duplicate
 *     identical signatures, first at the interval's two ends and then in order, then,
 *     within the gaps those leave, same-`name`
 *     form controls, then positional same-tag pairing. Interval bounding ensures
 *     removing an earlier unnamed control never steals the DOM node (or typed words) of
 *     a later surviving control across unchanged siblings, and that no pairing inside
 *     an interval crosses another, which would move nodes whose order never changed.
 *
 *  The `name` and place steps are guesses, which a page's own revision makes to keep
 *  the words a user typed into the fields it rewrites. With `guess` false they don't
 *  run, so only an element's identity, its `id` or its identical markup, keeps its
 *  node, and a changed element is drawn anew rather than kept while it turns into
 *  another, such as a focused link or button that now leads elsewhere
 *  (records/page-markdown.js, `markdownSource`). */
export function matchSourceElements(
  before: readonly SourceNode[],
  after: readonly SourceNode[],
  roots: Roots,
  guess = true,
): Map<SourceElement, SourceElement> {
  const prevEls = before.filter((n): n is SourceElement => typeof n !== "string");
  const nextEls = after.filter((n): n is SourceElement => typeof n !== "string");
  const matched = new Map<SourceElement, SourceElement>();
  const used = new Set<SourceElement>();
  const prevIndex = new Map<SourceElement, number>();
  prevEls.forEach((el, i) => prevIndex.set(el, i));

  // 1. Authored id + same tag.
  const byId = new Map<string, SourceElement>();
  for (const el of prevEls) if (el.attrs.id) byId.set(el.attrs.id, el);
  for (const el of nextEls) {
    const id = el.attrs.id;
    if (!id) continue;
    const prior = byId.get(id);
    if (prior && prior.tag === el.tag && !used.has(prior)) {
      matched.set(el, prior);
      used.add(prior);
    }
  }

  // 2. Unique identical unrooted markup signature among remaining unnamed elements.
  const prevSig = new Map<SourceElement, string>();
  const prevSigCounts = new Map<string, SourceElement[]>();
  for (const el of prevEls) {
    if (used.has(el) || el.attrs.id) continue;
    const sig = signatureOf(el, heldRoots(roots), roots.pageRoot);
    prevSig.set(el, sig);
    let bucket = prevSigCounts.get(sig);
    if (!bucket) prevSigCounts.set(sig, (bucket = []));
    bucket.push(el);
  }
  const nextSig = new Map<SourceElement, string>();
  const nextSigCounts = new Map<string, number>();
  for (const el of nextEls) {
    if (matched.has(el) || el.attrs.id) continue;
    const sig = signatureOf(el, roots.arriving, roots.pageRoot);
    nextSig.set(el, sig);
    nextSigCounts.set(sig, (nextSigCounts.get(sig) ?? 0) + 1);
  }
  for (const el of nextEls) {
    if (matched.has(el) || el.attrs.id) continue;
    const sig = nextSig.get(el)!;
    const bucket = prevSigCounts.get(sig);
    if (bucket?.length === 1 && nextSigCounts.get(sig) === 1) {
      const prior = bucket[0]!;
      if (!used.has(prior)) {
        matched.set(el, prior);
        used.add(prior);
      }
    }
  }

  // Build monotonic anchor intervals from matched pairs so unmatched runs only pair
  // within corresponding between-anchor segments.
  const anchors: [prevIdx: number, nextIdx: number][] = [];
  let lastPrev = -1;
  for (let ni = 0; ni < nextEls.length; ni++) {
    const prior = matched.get(nextEls[ni]!);
    if (!prior) continue;
    const pi = prevIndex.get(prior)!;
    if (pi > lastPrev) {
      anchors.push([pi, ni]);
      lastPrev = pi;
    }
  }
  anchors.push([prevEls.length, nextEls.length]);

  const pairBy = (
    segPrev: readonly SourceElement[],
    segNext: readonly SourceElement[],
    keyOf: (el: SourceElement) => string | null,
  ) => {
    const buckets = new Map<string, SourceElement[]>();
    for (const el of segPrev) {
      if (used.has(el)) continue;
      const key = keyOf(el);
      if (key === null) continue;
      let bucket = buckets.get(key);
      if (!bucket) buckets.set(key, (bucket = []));
      bucket.push(el);
    }
    for (const el of segNext) {
      if (matched.has(el)) continue;
      const key = keyOf(el);
      if (key === null) continue;
      const prior = buckets.get(key)?.shift();
      if (prior && !used.has(prior)) {
        matched.set(el, prior);
        used.add(prior);
      }
    }
  };

  const matchSegment = (pStart: number, pEnd: number, nStart: number, nEnd: number) => {
    const segPrev = prevEls
      .slice(pStart, pEnd)
      .filter((el) => !used.has(el) && !el.attrs.id);
    const segNext = nextEls
      .slice(nStart, nEnd)
      .filter((el) => !matched.has(el) && !el.attrs.id);
    if (!segPrev.length || !segNext.length) return;

    // 3a. Identical unrooted signature within segment. The identical siblings at the
    // segment's two ends pair first, as a text diff trims its common ends, so an edit
    // to one of several identical siblings leaves the others on their own nodes.
    const sameAt = (p: number, n: number) =>
      prevSig.get(segPrev[p]!) === nextSig.get(segNext[n]!);
    let lead = 0;
    while (lead < segPrev.length && lead < segNext.length && sameAt(lead, lead)) lead++;
    let trail = 0;
    while (
      trail < Math.min(segPrev.length, segNext.length) - lead &&
      sameAt(segPrev.length - 1 - trail, segNext.length - 1 - trail)
    )
      trail++;
    const pair = (p: number, n: number) => {
      matched.set(segNext[n]!, segPrev[p]!);
      used.add(segPrev[p]!);
    };
    for (let i = 0; i < lead; i++) pair(i, i);
    for (let i = 1; i <= trail; i++) pair(segPrev.length - i, segNext.length - i);
    const midPrev = segPrev.slice(lead, segPrev.length - trail);
    const midNext = segNext.slice(lead, segNext.length - trail);

    // Between the ends, in order: each incoming element takes the first identical one
    // after the last taken, and the pairs bound the gaps 3b and 3c pair within.
    const atBySig = new Map<string, { at: number[]; taken: number }>();
    midPrev.forEach((el, i) => {
      const sig = prevSig.get(el)!;
      let same = atBySig.get(sig);
      if (!same) atBySig.set(sig, (same = { at: [], taken: 0 }));
      same.at.push(i);
    });
    const gaps: [prev: SourceElement[], next: SourceElement[]][] = [];
    let prevAt = 0;
    let gapNext: SourceElement[] = [];
    for (const el of midNext) {
      const same = atBySig.get(nextSig.get(el)!);
      while (same && same.taken < same.at.length && same.at[same.taken]! < prevAt)
        same.taken++;
      const found = same?.at[same.taken++];
      if (found === undefined) {
        gapNext.push(el);
        continue;
      }
      gaps.push([midPrev.slice(prevAt, found), gapNext]);
      matched.set(el, midPrev[found]!);
      used.add(midPrev[found]!);
      prevAt = found + 1;
      gapNext = [];
    }
    gaps.push([midPrev.slice(prevAt), gapNext]);

    if (!guess) return;
    for (const [gapPrev, next] of gaps) {
      if (!gapPrev.length || !next.length) continue;
      // 3b. Same tag + `name` attribute (named form controls without `id`), then
      // 3c. positional same-tag pairing.
      pairBy(gapPrev, next, (el) =>
        el.attrs.name ? `${el.tag}\0${el.attrs.name}` : null,
      );
      pairBy(gapPrev, next, (el) => el.tag);
    }
  };

  let pStart = 0;
  let nStart = 0;
  for (const [pEnd, nEnd] of anchors) {
    matchSegment(pStart, pEnd, nStart, nEnd);
    pStart = pEnd + 1;
    nStart = nEnd + 1;
  }

  return matched;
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
