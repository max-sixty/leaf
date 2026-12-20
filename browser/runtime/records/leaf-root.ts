/* Leaf's root: the page's body source (`SourceNode[]`) kept in `pageSourceAtom` for the
   document root (`document-root.ts`) via `readings/authored-tree.ts`, reconciling
   incoming `Source` revisions directly by key and reference equality, saying which
   source the root has drawn as each draw commits (`SourceDrawn`), and running
   authored scripts into `<head>` once the page it drew stands.

   Walks `<template id="lf-source">.content` or detached revision HTML into immutable
   `SourceNode[]` (`buildPageSource`), matches incoming `SourceNode[]` directly against
   the live tree (records/source-revision.js, `reviseSource`), and runs extracted
   `<head>` scripts with `async = false` while holding `pageReadiness`, the one wait
   before them and the one fact that they have run its own (`runHeadScripts`). Compare
   and `retains` locate live elements by the Source each was drawn from (`drawnFrom`). */
import {
  flushSubscription,
  walkSource,
  type ExtractedScript,
} from "../readings/authored-tree.js";
import { drawnFrom } from "../base/ui-marks.js";
import {
  PAGE_OUTPUT_SCOPE,
  pageScriptsRan,
  pageSourceAtom,
  pageSourceDrawn,
  sealed,
  type SourceElement,
  type SourceNode,
} from "../state/page-source.js";
import { declarationFor } from "../state/registry.js";
import { whenApplicationPresented } from "../state/semantic-state.js";
import { holdRendering } from "../base/rendering.js";
import { dataBody } from "../lib/data-body.js";
import { markdownBodyFragment } from "../lib/markdown.js";
import { markdownSource, pageLinks } from "./page-markdown.js";
import {
  drawnAnew,
  matchSourceElements,
  reviseSource,
  sameSource,
  type Roots,
} from "./source-revision.js";

// ---------- source construction ----------

// A declared Markdown body's `<pre>` drawn as the elements its words render to.
export const markdownBody = (pre: Element, key: string): SourceElement | null => {
  const holder = pre.parentElement;
  if (pre.localName !== "pre" || !holder) return null;
  if (declarationFor(holder)?.content !== "markdown") return null;
  const words = dataBody(holder);
  return sealed({
    tag: "div",
    key,
    attrs: Object.freeze({ class: "lf-markdown-body", "data-lf-source-words": words }),
    children: markdownSource(markdownBodyFragment(words, pageLinks), key),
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

// ---------- retention check (for IME / comment box deferral) ----------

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
    const src = drawnFrom(at);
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

/** The tree a revision from `currentNodes` to `nextNodes` draws, and whether drawing it
 *  keeps an element the page shows now. Effect UI keeps an element whose source node
 *  keeps its key, and the markup inside one whose source node is unchanged;
 *  `reviseSource` keeps a prior key only beneath kept ancestors. */
export function planRevision(
  currentNodes: readonly SourceNode[],
  nextNodes: readonly SourceNode[],
  roots: Roots,
) {
  const nodes = reviseSource(currentNodes, nextNodes, roots);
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
      const src = drawnFrom(at);
      if (src) return at === element ? keys.has(src.key) : kept.has(src);
    }
    return false;
  };
  return { nodes, keeps };
}

/** Says which source the page shows (state/page-source.js, `pageSourceDrawn`) from each
 *  draw of the document's root, as that draw commits: the source the draw read. It
 *  starts after the root's first draw, which drew the source boot published, so it says
 *  that one as it starts. */
export const SourceDrawn = flushSubscription(
  "leaf/SourceDrawn",
  (registry) => {
    let drawing = registry.get(pageSourceAtom);
    pageSourceDrawn.set(drawing);
    return {
      before: () => {
        drawing = registry.get(pageSourceAtom);
      },
      after: () => {
        pageSourceDrawn.set(drawing);
      },
    };
  },
  pageSourceAtom,
);

// ---------- post-commit <head> script runner ----------

const INLINE_SCRIPT_MARK = "leaf.headScript";

/** Run extracted authored scripts in document order inside `<head>` with `async = false`
 *  once the page Leaf drew stands presented, every widget drawn or failed
 *  (state/semantic-state.js, `whenApplicationPresented`), holding `pageReadiness` until
 *  each script has started and completed its synchronous prefix, without deadlocking on
 *  a module's top-level `await` for a later script; then say the page's scripts have run
 *  (state/page-source.js, `pageScriptsRan`). A seat's region presents only once the draw
 *  that shows its widget has committed (host/presentation-claims.js), and a script runs
 *  in a task after the one that adds it, so the first script reads the page as that
 *  draw left it. A script hears no `DOMContentLoaded` or `load` the document said
 *  before it ran, so it checks `document.readyState`, as a script a page adds late does
 *  anywhere. */
export async function runHeadScripts(scripts: readonly ExtractedScript[]) {
  await whenApplicationPresented();
  if (scripts.length) {
    const releaseHold = holdRendering();
    try {
      for (const spec of scripts) await runOneScript(spec);
    } finally {
      releaseHold("settle");
    }
  }
  pageScriptsRan.set(true);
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
  // Load an inline classic script from a blob URL so the browser raises its
  // ignore-destructive-writes counter and `document.write()` stays a no-op
  // (skills/leaf/references/page-behavior.md).
  const blobUrl =
    !live.src && !inlineModule
      ? URL.createObjectURL(new window.Blob([spec.text], { type: "text/javascript" }))
      : null;
  if (blobUrl) live.src = blobUrl;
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
  if (inlineModule) {
    const mark = `globalThis[Symbol.for(${JSON.stringify(token)})]`;
    live.text = `${mark}?.(true);${spec.text}\n;${mark}?.(false);`;
  }
  document.head.append(live);
  try {
    await donePromise;
  } finally {
    if (yieldTimer !== null) clearTimeout(yieldTimer);
    lifetime.abort();
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    if (inlineModule) Reflect.deleteProperty(window, Symbol.for(token));
  }
}
