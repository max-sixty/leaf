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
import { dataBody } from "../shared/data-body.js";
import { scriptKind } from "../shared/script-kind.js";
import { composedParentNode } from "../shared/shadow-tree.js";
import { markdownSource } from "./page-markdown.js";
import { reviseSource, type Roots } from "./source-revision.js";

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
    // The direction of its first words, as the field that edits it reads (text-field.js).
    attrs: Object.freeze({
      class: "lf-markdown-body",
      dir: "auto",
      "data-lf-source-words": words,
    }),
    children: markdownSource(words, key),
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
  // Whether the revision takes `node` from the user where it stands, by what it writes on
  // something over it: it settles a question, whose widget then drops the fields that took
  // its answer, or closes a disclosure.
  const shuts = (node: Node) => {
    for (let at: Node | null = node; at; at = composedParentNode(at)) {
      const src = drawnFrom(at);
      const next = src && drawnByKey.get(src.key);
      if (!next) continue;
      if (registry[src.tag]?.question && stillAsks(src.attrs) && !stillAsks(next.attrs))
        return true;
      if (src.tag === "details" && "open" in src.attrs && !("open" in next.attrs))
        return true;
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
    if (shuts(node)) return false;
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
 *  that shows its widget has committed (host/widget-host.js, `MarkRendered`), and a script
 *  runs in a task after the one that adds it, so the first script reads the page as that
 *  draw left it. Much page code starts on `DOMContentLoaded` or `load`. The first script
 *  waits for the document to say the first, which can come after the page is drawn, and the
 *  second has come too unless a file is still on its way. So what the document has said is
 *  said again once every script has started. */
export async function runHeadScripts(scripts: readonly ExtractedScript[]) {
  await whenApplicationPresented();
  if (scripts.length) {
    const releaseHold = holdRendering();
    const [arrival] = performance.getEntriesByType(
      "navigation",
    ) as PerformanceNavigationTiming[];
    if (arrival?.domContentLoadedEventStart === 0)
      await new Promise((said) =>
        document.addEventListener("DOMContentLoaded", said, { once: true }),
      );
    // A document's `load` waits for its frames, and a frame whose document is open never
    // finishes, so a `load` still to come can't land among the scripts, as Firefox's does
    // while an `import()` started before it is fetching. A document without an origin,
    // such as a sample's or an exported file's, can't open its frame's.
    const frame = window.origin === "null" ? null : document.createElement("iframe");
    if (frame) document.head.append(frame);
    frame?.contentDocument?.open();
    try {
      for (const [at, spec] of scripts.entries()) await runOneScript(spec, at + 1);
      document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
      if (document.readyState === "complete") window.dispatchEvent(new Event("load"));
    } finally {
      frame?.remove();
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
