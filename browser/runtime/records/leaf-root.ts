/* Leaf's root: the page's body source (`SourceNode[]`) kept in `pageSourceAtom` for the
   document root (`document-root.ts`) via `readings/authored-tree.ts`, reconciling
   incoming `Source` revisions directly by key and reference equality, and running
   authored scripts into `<head>` after first commit.

   Walks `<template id="lf-source">.content` or detached revision HTML into immutable
   `SourceNode[]` (`buildPageSource`), matches incoming `SourceNode[]` directly against
   the live tree (records/source-revision.js, `reviseSource`), and runs extracted
   `<head>` scripts with `async = false` while holding `pageReadiness`. Compare and
   `retains` locate live elements via `.lfSourceNode` rather than maintaining
   `SourcePairs` or `bind` walks. */
import { walkSource, type ExtractedScript } from "../readings/authored-tree.js";
import { readAtom } from "../base/state-atom.js";
import { afterDraw } from "../readings/effect-root.js";
import {
  PAGE_OUTPUT_SCOPE,
  readPageSource,
  sealed,
  type SourceElement,
  type SourceNode,
} from "../state/page-source.js";
import { declarationFor } from "../state/registry.js";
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
    if (drawnAnew(step, next, readAtom)) return false;
    prevChildren = step.children;
    nextChildren = next.children;
  }
  return node !== at;
}

/** The tree a revision to `nextNodes` draws, and whether drawing it keeps an element the
 *  page shows now. Effect UI keeps an element whose source node keeps its key, and the
 *  markup inside one whose source node is unchanged; `reviseSource` keeps a prior key
 *  only beneath kept ancestors. */
export function planRevision(nextNodes: readonly SourceNode[], roots: Roots) {
  const nodes = reviseSource(
    readPageSource(readAtom),
    nextNodes,
    roots,
    true,
    readAtom,
  );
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

// ---------- post-commit <head> script runner ----------

const INLINE_SCRIPT_MARK = "leaf.headScript";

/** Run extracted authored scripts in document order inside `<head>` with `async = false`
 *  after the initial tree commits, holding `pageReadiness` until each script has started
 *  and completed its synchronous prefix, without deadlocking on a module's top-level
 *  `await` for a later script. A script hears no `DOMContentLoaded` or `load` the
 *  document said before it ran, so it checks `document.readyState`, as a script a page
 *  adds late does anywhere. */
export async function runHeadScripts(scripts: readonly ExtractedScript[]) {
  if (!scripts.length) return;
  const releaseHold = holdRendering();
  try {
    // Allow microtasks from initial tree commit to settle first.
    await afterDraw(() => {});
    for (const spec of scripts) await runOneScript(spec);
  } finally {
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
