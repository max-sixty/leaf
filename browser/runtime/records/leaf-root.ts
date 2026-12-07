/* Leaf's root: the page's body drawn as one Effect UI tree (`readings/authored-tree.ts`),
   reconciling incoming `Source` revisions directly by key and reference equality, and
   running authored scripts into `<head>` after first commit.

   Delivery emits `<template id="lf-source">` as `<body>`'s single child, holding all
   authored body markup plus executable `<head>` scripts. Boot walks that template into
   immutable `SourceNode[]`, removes the template, mounts `AuthoredTree` directly into
   `<body>` (no wrapper node, no body wipe, no pre-boot carry), waits for rendered widget
   modules, and runs extracted authored scripts in `<head>` with `async = false` while
   holding `pageReadiness`.

   Revisions match incoming `SourceNode[]` directly against the live `SourceNode[]`
   (`reviseSource`), preserving unchanged subtree references (`Equal.byReferenceUnsafe`)
   and logical resource URLs (stripping `assetRoot` / `pageRoot` + unquoting) so untouched
   images never reload. Compare and `retains` locate live elements via `.lfSourceNode`
   rather than maintaining `SourcePairs` or `bind` walks. */
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import type { AtomRead } from "../base/state-atom.js";
import {
  dressed,
  freshKey,
  indexSourceById,
  mountTree,
  sealed,
  walkSource,
  type ExtractedScript,
  type SourceElement,
  type SourceNode,
} from "../readings/authored-tree.js";
import { afterDraw } from "../readings/effect-root.js";
import { dressCode } from "../readings/code-dressing.js";
import {
  attachApplicationPresentation,
  presentDocument,
} from "../state/semantic-state.js";
import {
  bindingAttributes,
  declarationFor,
  registry,
  upgrades,
  type InputDeclaration,
} from "../state/registry.js";
import { PAGE_OUTPUT_SCOPE, setSourceIndex } from "../state/widget-output.js";
import { holdRendering } from "../base/rendering.js";
import { renderMarkdown } from "../lib/markdown.js";
import { dataBody } from "../lib/data-body.js";
import { pageLinks } from "./page-markdown.js";
import { reloadAt } from "./history.js";

// ---------- logical URL recovery & source construction ----------

/** Delivery roots for logical path comparison across revisions (`DeliveryAddress`). */
export type Roots = Readonly<{
  held: string | null;
  arriving: string | null;
  pageRoot?: string | null;
  /** Earlier revision roots that kept `SourceElement`s may still carry after surviving
   *  multiple revisions without reloading (`r1 -> r2 -> r3`). */
  priorRoots?: readonly string[];
}>;

const DEFERRED_SCRIPT = "data:text/javascript;charset=utf-8,";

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
  if (value.startsWith(DEFERRED_SCRIPT)) {
    let body = value.slice(DEFERRED_SCRIPT.length).replace(/^(?:%0A)+/, "");
    for (const raw of roots) {
      if (raw) body = body.split(encodeURIComponent(raw)).join("%2F");
    }
    return DEFERRED_SCRIPT + body;
  }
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

// A declared Markdown body's `<pre>` drawn as its formatted HTML rendering.
export const markdownBody = (pre: Element, key: string): SourceElement | null => {
  const holder = pre.parentElement;
  if (pre.localName !== "pre" || !holder) return null;
  if (declarationFor(holder)?.content !== "markdown") return null;
  const words = dataBody(holder);
  return sealed({
    tag: "div",
    key,
    attrs: Object.freeze({ class: "lf-markdown-body", "data-lf-source-words": words }),
    children: Object.freeze([]),
    markup: renderMarkdown(words, pageLinks, false),
  });
};

/** Walk a page body container (`<template id="lf-source">.content` or detached revision
 *  container) into marked `SourceNode[]`. */
export function buildPageSource(root: ParentNode): readonly SourceNode[] {
  return walkSource(root, {
    scope: PAGE_OUTPUT_SCOPE,
    transformElement: markdownBody,
  });
}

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
function sameSource(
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

const drawnAnew = (before: SourceElement, after: SourceElement): boolean => {
  if (after.opaque) return true;
  // Namespace change (e.g. `<annotation-xml>` switching encoding) requires a fresh element.
  if ((before.ns ?? "") !== (after.ns ?? "")) return true;
  // Adding, removing, or changing a declarative shadow root's configuration requires
  // a fresh host element (a live DOM node cannot detach or reconfigure its shadowRoot).
  if (!sameShadowConfig(before.shadow, after.shadow)) return true;
  if (!upgrades(after.tag)) return false;
  const inputs = Object.values<InputDeclaration>(registry[after.tag]?.inputs ?? {});
  return inputs
    .flatMap(bindingAttributes)
    .some((name) => before.attrs[name] !== after.attrs[name]);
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
 *     an interval crosses another, which would move nodes whose order never changed. */
function matchSourceElements(
  before: readonly SourceNode[],
  after: readonly SourceNode[],
  roots: Roots,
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

  const matchSegment = (pStart: number, pEnd: number, nStart: number, nEnd: number) => {
    const segPrev: SourceElement[] = [];
    for (let i = pStart; i < pEnd; i++) {
      const el = prevEls[i]!;
      if (!used.has(el) && !el.attrs.id) segPrev.push(el);
    }
    const segNext: SourceElement[] = [];
    for (let i = nStart; i < nEnd; i++) {
      const el = nextEls[i]!;
      if (!matched.has(el) && !el.attrs.id) segNext.push(el);
    }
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

    for (const [gapPrev, next] of gaps) {
      if (!gapPrev.length || !next.length) continue;
      // 3b. Same tag + `name` attribute (named form controls without `id`).
      const byName = new Map<string, SourceElement[]>();
      for (const el of gapPrev) {
        if (!el.attrs.name) continue;
        const key = `${el.tag}\0${el.attrs.name}`;
        let bucket = byName.get(key);
        if (!bucket) byName.set(key, (bucket = []));
        bucket.push(el);
      }
      for (const el of next) {
        if (!el.attrs.name) continue;
        const prior = byName.get(`${el.tag}\0${el.attrs.name}`)?.shift();
        if (prior) {
          matched.set(el, prior);
          used.add(prior);
        }
      }

      // 3c. Positional same-tag pairing.
      const byTag = new Map<string, SourceElement[]>();
      for (const el of gapPrev) {
        if (used.has(el)) continue;
        let bucket = byTag.get(el.tag);
        if (!bucket) byTag.set(el.tag, (bucket = []));
        bucket.push(el);
      }
      for (const el of next) {
        if (matched.has(el)) continue;
        const prior = byTag.get(el.tag)?.shift();
        if (prior) {
          matched.set(el, prior);
          used.add(prior);
        }
      }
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
 *  unchanged subtrees. */
export function reviseSource(
  held: readonly SourceNode[],
  incoming: readonly SourceNode[],
  roots: Roots,
): readonly SourceNode[] {
  const matches = matchSourceElements(held, incoming, roots);
  return sealed(
    incoming.map((node) => {
      if (typeof node === "string") return node;
      const prior = matches.get(node);
      if (!prior) return node;
      if (sameSource(prior, node, roots)) return prior;
      if (drawnAnew(prior, node)) return sealed({ ...node, key: freshKey() });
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
          : reviseSource(prior.children, node.children, roots);
      return sealed({
        ...node,
        key: prior.key,
        attrs: Object.freeze(attrs),
        children,
      });
    }),
  );
}

// ---------- retention check (for IME / composer deferral) ----------

const findPath = (
  nodes: readonly SourceNode[],
  target: SourceElement,
): SourceElement[] | null => {
  for (const node of nodes) {
    if (typeof node === "string") continue;
    if (node === target) return [node];
    const sub = findPath(node.children, target);
    if (sub) return [node, ...sub];
  }
  return null;
};

/** Whether drawing `after` in place of `before` leaves `node` intact for the user. */
export function retains(
  before: readonly SourceNode[],
  after: readonly SourceNode[],
  node: Node | null | undefined,
  roots: Roots,
): boolean {
  if (!node?.isConnected) return false;
  let at: Node | null = node;
  let drawn: SourceElement | undefined;
  while (at) {
    const src = (at as Element).lfSourceNode as SourceElement | undefined;
    if (src) {
      drawn = src;
      break;
    }
    at = at.parentNode;
  }
  if (!drawn) return true;
  const chain = findPath(before, drawn);
  if (!chain) return false;
  let prevChildren: readonly SourceNode[] = before;
  let nextChildren: readonly SourceNode[] = after;
  for (const step of chain) {
    const matches = matchSourceElements(prevChildren, nextChildren, roots);
    let next: SourceElement | undefined;
    for (const [candidate, matched] of matches) {
      if (matched === step) {
        next = candidate;
        break;
      }
    }
    if (!next) return false;
    if (sameSource(step, next, roots)) return true;
    if (drawnAnew(step, next)) return false;
    prevChildren = step.children;
    nextChildren = next.children;
  }
  return node !== at;
}

// ---------- the page root ----------

type Page = {
  readonly tree: ReturnType<typeof mountTree>;
  nodes: readonly SourceNode[];
};
let page: Page | null = null;
const EMPTY_SOURCE: readonly SourceNode[] = sealed([]);
export const pageSourceAtom = Atom.make<readonly SourceNode[]>(EMPTY_SOURCE).pipe(
  Atom.keepAlive,
);

/** The current page's live `SourceNode[]` tree (one-shot read). */
export const currentPageSource = (): readonly SourceNode[] => page?.nodes ?? [];

/** The current page's live `SourceNode[]` tree, read reactively through `get`. */
export const readPageSource = (get: AtomRead): readonly SourceNode[] =>
  get(pageSourceAtom);

/** Mount the single `AuthoredTree` directly into `document.body` from `nodes`. */
export function mountPage(nodes: readonly SourceNode[]) {
  setSourceIndex(PAGE_OUTPUT_SCOPE, indexSourceById(nodes));
  documentRuntime.registry.set(pageSourceAtom, nodes);
  const tree = mountTree(document.body, nodes, () => reloadAt(new URL(location.href)));
  dressed((element) => void dressCode(element));
  page = { tree, nodes };
}

/** The tree a revision to `nextNodes` draws, and whether drawing it keeps an element the
 *  page shows now. Effect UI keeps an element whose source node keeps its key, and the
 *  markup inside one whose source node is unchanged; `reviseSource` keeps a prior key
 *  only beneath kept ancestors. */
export function planRevision(nextNodes: readonly SourceNode[], roots: Roots) {
  if (!page) throw new Error("leaf: the page's root stands nowhere");
  const nodes = reviseSource(page.nodes, nextNodes, roots);
  const kept = new Set<SourceElement>();
  const keys = new Set<unknown>();
  const visit = (list: readonly SourceNode[]) => {
    for (const node of list) {
      if (typeof node === "string") continue;
      kept.add(node);
      keys.add(node.key);
      visit(node.children);
    }
  };
  visit(nodes);
  const keeps = (element: Element) => {
    for (
      let at: Node | null = element;
      at;
      at = at instanceof ShadowRoot ? at.host : at.parentNode
    ) {
      const src = (at as Element).lfSourceNode as SourceElement | undefined;
      if (src) return at === element ? keys.has(src.key) : kept.has(src);
    }
    return false;
  };
  return { nodes, keeps };
}

/** Draw a planned revision's tree on the live page and resolve once Effect UI commits
 *  and `document:revision` presents. */
export async function revisePage(nodes: readonly SourceNode[]) {
  if (!page) throw new Error("leaf: the page's root stands nowhere");
  const current = page;
  const region = attachApplicationPresentation("document:revision");
  try {
    const ticket = region.present();
    current.nodes = nodes;
    setSourceIndex(PAGE_OUTPUT_SCOPE, indexSourceById(nodes));
    documentRuntime.registry.set(pageSourceAtom, nodes);
    current.tree.revise(nodes);
    await afterDraw(() => {});
    ticket.resolve(undefined);
    await ticket.ready;
    void presentDocument();
  } finally {
    region.disconnect();
  }
}

// ---------- post-commit <head> script runner ----------

const INLINE_SCRIPT_MARK = "leaf.headScript";

type LateListener = {
  target: EventTarget;
  type: string;
  listener: EventListenerOrEventListenerObject;
};

const eventAlreadySaid = (target: EventTarget, type: string) =>
  type === "DOMContentLoaded"
    ? (target === document || target === window) && document.readyState !== "loading"
    : type === "load" && target === window && document.readyState === "complete";

/** Run extracted authored scripts in document order inside `<head>` with `async = false`
 *  after the initial tree commits, holding `pageReadiness` until each script has started
 *  and completed its synchronous prefix (without deadlocking on a module's top-level
 *  `await` for a later script or `DOMContentLoaded`), and delivering `DOMContentLoaded`
 *  / `load` once to listeners registered after the document has already said them. */
export async function runHeadScripts(scripts: readonly ExtractedScript[]) {
  if (!scripts.length) return;
  const releaseHold = holdRendering();
  let running = false;
  let owed: LateListener[] = [];
  const docAdd = document.addEventListener;
  const winAdd = window.addEventListener;
  const wrapAdd = (
    orig: EventTarget["addEventListener"],
  ): EventTarget["addEventListener"] =>
    function (
      this: EventTarget,
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | AddEventListenerOptions,
    ) {
      orig.call(this, type, listener, options);
      if (running && listener && eventAlreadySaid(this, type))
        owed.push({ target: this, type, listener });
    };
  const deliverOwed = () => {
    const late = owed;
    owed = [];
    for (const { target, type, listener } of late) {
      const event = new Event(type);
      try {
        if (typeof listener === "function") listener.call(target, event);
        else listener.handleEvent(event);
      } catch (error) {
        reportError(error);
      }
    }
  };
  document.addEventListener = wrapAdd(docAdd);
  window.addEventListener = wrapAdd(winAdd);
  try {
    // Allow microtasks from initial tree commit to settle first.
    await afterDraw(() => {});
    for (const spec of scripts) {
      running = true;
      try {
        await runOneScript(spec);
      } finally {
        running = false;
      }
      deliverOwed();
    }
  } finally {
    document.addEventListener = docAdd;
    window.addEventListener = winAdd;
    deliverOwed();
    releaseHold("settle");
  }
}

let inlineScriptSeq = 0;

async function runOneScript(spec: ExtractedScript) {
  const live = document.createElement("script");
  for (const [name, value] of Object.entries(spec.attrs)) {
    if (name === "async" || name === "defer") continue;
    live.setAttribute(name, value);
  }
  live.async = false;
  const isModule = (spec.attrs.type ?? "").trim().toLowerCase() === "module";
  const inlineModule = isModule && !live.src;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const token = `${INLINE_SCRIPT_MARK}.${++inlineScriptSeq}`;
  let yieldTimer: ReturnType<typeof setTimeout> | null = null;
  const donePromise = new Promise<void>((done) => {
    const finish = () => {
      if (yieldTimer !== null) {
        clearTimeout(yieldTimer);
        yieldTimer = null;
      }
      done();
    };
    live.addEventListener("load", finish, { signal });
    live.addEventListener("error", finish, { signal });
    if (!inlineModule) return;
    // Inline module scripts do not fire `load` in HTML. Mark both entry and exit: a
    // module that hits a top-level `await` yields to the next task via `setTimeout` so
    // later scripts can run (matching how external module scripts fire `load` at their
    // first top-level await), while one with no top-level await finishes immediately.
    Reflect.set(window, Symbol.for(token), (starts: boolean) => {
      if (starts) yieldTimer = setTimeout(finish);
      else finish();
    });
    window.addEventListener("error", finish, { signal });
    window.addEventListener("unhandledrejection", finish, { signal });
  });
  const mark = `globalThis[Symbol.for(${JSON.stringify(token)})]`;
  live.text = inlineModule
    ? `${mark}?.(true);${spec.text}\n;${mark}?.(false);`
    : spec.text;
  document.head.append(live);
  try {
    if (live.src || inlineModule) await donePromise;
  } finally {
    if (yieldTimer !== null) clearTimeout(yieldTimer);
    lifetime.abort();
    if (inlineModule) Reflect.deleteProperty(window, Symbol.for(token));
  }
}
