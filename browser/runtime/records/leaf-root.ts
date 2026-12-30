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
   and a revision's plan (`planRevision`) locate live elements by the Source each was
   drawn from (`drawnFrom`). */
import {
  flushSubscription,
  walkSource,
  type ExtractedScript,
} from "../readings/authored-tree.js";
import { inSample } from "../base/sample-port.js";
import { drawnFrom } from "../base/ui-marks.js";
import {
  indexSource,
  PAGE_OUTPUT_SCOPE,
  pageScriptsRan,
  pageSourceAtom,
  pageSourceDrawn,
  sealed,
  type SourceElement,
  type SourceNode,
} from "../state/page-source.js";
import { stillAsks } from "../shared/question.js";
import { declarationFor, registry } from "../state/registry.js";
import { whenApplicationPresented } from "../state/semantic-state.js";
import { holdRendering } from "../base/rendering.js";
import { dataBody } from "../lib/data-body.js";
import { markdownBodyFragment } from "../lib/markdown.js";
import { scriptKind } from "../shared/script-kind.js";
import { composedParentNode } from "../shared/shadow-tree.js";
import { markdownSource, pageLinks } from "./page-markdown.js";
import { reviseSource, type Roots } from "./source-revision.js";

// ---------- source construction ----------

// A declared Markdown body's `<pre>` (or SSR-rendered `div.lf-markdown-body`) drawn as
// the elements its words render to.
export const markdownBody = (element: Element, key: string): SourceElement | null => {
  const holder = element.parentElement;
  if (!holder || declarationFor(holder)?.content !== "markdown") return null;
  const words =
    element.localName === "pre"
      ? dataBody(holder)
      : element.localName === "div" && element.classList.contains("lf-markdown-body")
        ? element.getAttribute("data-lf-source-words")
        : null;
  if (words === null) return null;
  return sealed({
    tag: "div",
    key,
    attrs: Object.freeze({ class: "lf-markdown-body", "data-lf-source-words": words }),
    children: markdownSource(markdownBodyFragment(words, pageLinks), key),
  });
};

/** Walk a page body container (hydrated `<body>` clone or detached revision
 *  container) into marked `SourceNode[]`. */
export function buildPageSource(
  root: ParentNode,
  options?: { readonly deterministicKeys?: boolean },
): readonly SourceNode[] {
  let seq = 0;
  return walkSource(root, {
    scope: PAGE_OUTPUT_SCOPE,
    transformElement: markdownBody,
    ...(options?.deterministicKeys ? { keyOf: () => `~${++seq}` } : {}),
  });
}

// ---------- a revision's plan ----------

/** The tree a revision from `currentNodes` to `nextNodes` draws, and what drawing it
 *  leaves of the page shown now: whether it keeps an element (`keeps`), and whether a
 *  node stands through it as the user has it (`intact`), which the revision's admission
 *  asks of where the user works (features/version.js). Effect UI keeps an element whose
 *  source node keeps its key, and the markup inside one whose source node is unchanged;
 *  `reviseSource` keeps a prior key only beneath kept ancestors. */
export function planRevision(
  currentNodes: readonly SourceNode[],
  nextNodes: readonly SourceNode[],
  roots: Roots,
) {
  const nodes = reviseSource(currentNodes, nextNodes, roots);
  const drawnByKey = indexSource(nodes).byKey;
  // The nearest element at or over `node` that Source drew, out through shadow roots.
  const drawnOver = (node: Node) => {
    for (let at: Node | null = node; at; at = composedParentNode(at)) {
      const src = drawnFrom(at);
      if (src) return { at, src };
    }
    return null;
  };
  const keeps = (element: Element) => {
    const drawn = drawnOver(element);
    if (!drawn) return false;
    const next = drawnByKey.get(drawn.src.key);
    return drawn.at === element ? next !== undefined : next === drawn.src;
  };
  // Whether the revision settles a question `node` stands in: a widget over it asks
  // and won't as the revision writes it. Settled, a widget drops the
  // fields that took its answer.
  const settles = (node: Node) => {
    for (let at: Node | null = node; at; at = composedParentNode(at)) {
      const src = drawnFrom(at);
      const next = src && registry[src.tag]?.question && drawnByKey.get(src.key);
      if (next && stillAsks(src.attrs) && !stillAsks(next.attrs)) return true;
    }
    return false;
  };
  // An element Source drew is intact where its Source is unchanged. What else stands
  // inside one, drawn by a widget's module, a page script or the element's own markup,
  // is intact where the revision keeps the element with its markup and its declared
  // shadow root's unchanged, since a draw that changes either sets it whole. A node
  // under no such element is Leaf's own.
  const intact = (node: Node | null | undefined) => {
    if (!node?.isConnected) return false;
    const drawn = drawnOver(node);
    if (!drawn) return true;
    if (settles(node)) return false;
    const { at, src } = drawn;
    const next = drawnByKey.get(src.key);
    if (next === src) return true;
    return (
      next !== undefined &&
      at !== node &&
      next.markup === src.markup &&
      next.shadow?.markup === src.shadow?.markup
    );
  };
  return { nodes, keeps, intact };
}

export type RevisionPlan = ReturnType<typeof planRevision>;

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
 *  that shows its widget has committed (host/widget-seat.js, `MarkRendered`), and a script
 *  runs in a task after the one that adds it, so the first script reads the page as that
 *  draw left it. By then the document has said `DOMContentLoaded`, and `load` unless a
 *  file is still on its way, and much page code starts on one of them. So what it has
 *  said is said again once every script has started. */
export async function runHeadScripts(scripts: readonly ExtractedScript[]) {
  await whenApplicationPresented();
  if (scripts.length) {
    const releaseHold = holdRendering();
    try {
      for (const [at, spec] of scripts.entries()) await runOneScript(spec, at + 1);
      document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
      if (document.readyState === "complete") window.dispatchEvent(new Event("load"));
    } finally {
      releaseHold("settle");
    }
  }
  pageScriptsRan.set(true);
}

async function runOneScript(spec: ExtractedScript, number: number) {
  const live = document.createElement("script");
  for (const [name, value] of Object.entries(spec.attrs)) {
    if (name === "async" || name === "defer") continue;
    live.setAttribute(name, value);
  }
  live.async = false;
  const isModule = scriptKind(spec.attrs) === "module";
  const inlineModule = isModule && !live.src;
  // Load an inline classic script from a blob URL so the browser raises its
  // ignore-destructive-writes counter and `document.write()` stays a no-op
  // (skills/leaf/references/page-behavior.md).
  // An error in it names the script by its place among the page's scripts.
  const text = `${spec.text}\n//# sourceURL=${inSample ? "sample" : "page"}-script-${number}`;
  const blobUrl =
    !live.src && !inlineModule
      ? URL.createObjectURL(new window.Blob([text], { type: "text/javascript" }))
      : null;
  if (blobUrl) live.src = blobUrl;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const token = `${INLINE_SCRIPT_MARK}.${number}`;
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
    live.text = `${mark}?.(true);${text}\n;${mark}?.(false);`;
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
