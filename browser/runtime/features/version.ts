/* Version travel, live comparison state, and live revision activation.
 *
 * `prepareActivation` installs a live revision; `goActive` also returns from a pinned
 * document, while `goVersion` opens a historical `?pin` address. The controller
 * receives application and travel capabilities as it is made, and its Layer (`layer`)
 * gives the picker its commands for as long as a live page's root stands;
 * `installArrival` (`features/version-continuity.js`) restores continuity once the
 * arriving geometry is ready.
 *
 * The comparison needs no application capability, so its live state and readers stay at
 * module scope, one per document, and other surfaces import them directly; the
 * controller keeps travel and activation, which do. `features/version-picker.js` owns
 * the picker commands and immutable presentation model, `features/version-comparison.js`
 * owns the pure block-level diffing, painted-source construction, and redline engine,
 * this module captures what the author wrote (`captureInitialDocument`) and writes what
 * a revision changes of it on `<html>` and `<body>` (`reviseAttributes`) and in the head
 * (`activateHead`), `records/leaf-root.js` draws each revision's body, and
 * `features/version-continuity.js` owns reading/editing continuity and document arrival.
 *
 * `changeCard` / `toggleChangeCard` open what a change replaced on request.
 * `changesSince` counts a comparison's changes without marking them.
 * `comparisonBaseAtom` names the current base. `comparisonChanges(get, owner)` selects the
 * changes inside `owner` from the same comparison reading. Its signal advances after
 * the marked DOM and comparison selection have changed together; a pending picker
 * choice stays separate from that committed reading. The base asked for has two
 * writers: the user's ask (`showComparison`, `endComparison`) and a load that fails,
 * which ends the comparison. A revision leaves the comparison standing: the comparison
 * reads the page again once the root has drawn the revision, and its marks stand until
 * the new reading replaces them.
 *
 * Executable identity (`revision_artifact.py`) selects the install. An unchanged package
 * selection, page declarations, module graph and script elements permit an in-place
 * revision, which Leaf's root draws; changed executable inputs require a fresh document.
 * Prose, styles, and media can change without reloading.
 *
 * A revision waits while the user is mid-gesture in what it would replace: an active
 * native editor, or a selected passage or open comment whose complete authored anchor
 * scope it changes (annotations/composing/engagement.js, `midComposition`). What it
 * would replace is read from the plan its install draws (records/leaf-root.js,
 * `planRevision`). A fresh document also waits while the user types anywhere
 * (`dom/focus.js`, `typing`). Runtime chrome stands through a revision and follows its
 * own editor continuation. Unresolved delivery holds either install. Each candidate's
 * hold is one reading, which its admission reads and, while it holds, this controller's
 * Layer follows (`heldBy`), so the revision installs as the hold ends. A revision whose
 * document failed to load waits for the clock's next tick (state/clock.js). Open latest,
 * which the floating panel's field offers at its end while it says the page is an older
 * revision, and the Leaf menu's row for the latest, install it over what the user is
 * doing.
 *
 * Explicit historical travel carries reading position and the decision landmark,
 * without mechanical carry or question location. State application serializes
 * responses and remains pending after navigation starts until the old document is
 * discarded.
 */
import {
  Atom,
  Cause,
  Effect,
  Exit,
  HtmlHead,
  Layer,
  Scheduler,
  Stream,
} from "/vendor/effect-ui.js";
import { registered } from "../lib/effect-helpers.js";
import { documentRuntime, syncScheduler } from "../base/effect-runtime.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { holdRendering } from "../base/rendering.js";
import { createStateAtom, readAtom, type AtomRead } from "../base/state-atom.js";
import { drawnFrom } from "../base/ui-marks.js";
import { orderChildren } from "../dom/dom-children.js";
import { typing } from "../dom/focus.js";
import { backgroundFlash } from "../dom/motion.js";
import { enterPageMode, leavePageMode } from "../dom/page-modes.js";
import { retainUserIntent } from "../dom/user-intent.js";
import type { UserIntent } from "../dom/user-intent.js";
import { keeps } from "../lib/keeps.js";
import { counted } from "../lib/words.js";
import { extractExecutableScripts } from "../readings/authored-tree.js";
import {
  authoredRootAtom,
  authoredRootOf,
  pageSourceAtom,
  pageSourceDrawn,
  readPageSource,
  sourceParentsOf,
  type SourceElement,
  type SourceNode,
} from "../state/page-source.js";
import { readPageSourceIndex, sourceNodeById } from "../state/widget-output.js";
import { settleDocumentLayout } from "../readings/content-layout.js";
import { elementById, leafSurface, pageDocument } from "../readings/passages.js";
import { captureCarry, pageState, restoreCarry } from "../records/carry.js";
import { keepSelectionAcross, reloadAt } from "../records/history.js";
import {
  buildPageSource,
  planRevision,
  type RevisionPlan,
} from "../records/leaf-root.js";
import { stageAuthoredStates } from "../records/projection/authored.js";
import type { replyDestination } from "../records/thread/focus.js";
import { placeAgain } from "../records/thread/anchor-placement.js";
import {
  drawDescriptors,
  stageWidgetDescriptors,
} from "../records/widget-descriptors.js";
import { warmWidgetModules } from "../records/widget-loader.js";
import {
  LIVE_ROOT,
  PAGE_ROOT,
  layerRoot,
  pageUrl,
  runtime,
  runtimeAtoms,
} from "../state/context.js";
import { Clock } from "../state/clock.js";
import { servedExecutable } from "../state/document-identity.js";
import { runtimeRootState } from "../state/root-state.js";
import {
  applicationState,
  attachApplicationPresentation,
  readApplication,
} from "../state/semantic-state.js";
import { Errors } from "../transport/errors.js";
import { pageFetch } from "../transport/http.js";
import { ServerClient, type CompletedState } from "../transport/server-client.js";
import { Notifications } from "../transport/notifications.js";
import { getService } from "../base/document-context.js";
import {
  VersionLoadError,
  buildChangeRedline,
  changeKey,
  changedSince,
  diffWith,
  formatChangeAccount,
  gapHolder,
  hasChangeWords,
  loadBase,
  paintedSource,
} from "./version-comparison.js";
import type { Change, ComparisonWords } from "./version-comparison.js";
import { createVersionContinuity } from "./version-continuity.js";
import {
  bindComparisonSelection,
  holdFailedSave,
  revisionBase,
  stamped,
  versionPicker,
  versionToken,
} from "./version-picker.js";
import type { ComparisonBase } from "./version-picker.js";
import type { ServedRevision } from "../../types/contract.js";

export type { Change };

const PRIVATE_REVISION_PARAM = "_leaf-revision";

// ---------- Authored document baselines, root attributes, head activation ----------

// The head's authored nodes a revision brings, which it replaces as they change. The
// title is none of them: a revision brings it as data (state/page-source.js,
// `authoredRootOf`), and the document root draws it into the tab (document-root.js).
const versionedHeadNode = (node: Element) =>
  !node.hasAttribute("data-lf-runtime") &&
  (node.localName === "style" ||
    node.localName === "base" ||
    (node.localName === "meta" &&
      (node.hasAttribute("name") || node.hasAttribute("property"))) ||
    node.localName === "link");

export type InitialDocument = ReturnType<typeof captureInitialDocument>;

// The page as delivery wrote it, read from the template it comes in. The template stands
// until the root draws the page (document-root.js, `mountDocument`), and a startup
// fault's copy stands beside it rather than in its place (prepaint.js, `revealSource`).
function captureInitialDocument() {
  const body = pageDocument();
  const tpl = body.querySelector<HTMLTemplateElement>(":scope > template#lf-source")!;
  // What the author wrote on `<html>` and `<body>`, less what Leaf has written there since.
  const inert = document.implementation.createHTMLDocument("");
  const source = inert.body;
  for (const [live, copy] of [
    [document.documentElement, inert.documentElement],
    [body, source],
  ] as const) {
    for (const { name, value } of live.attributes)
      if (!name.startsWith("data-lf-")) copy.setAttribute(name, value);
    for (const property of runtimeRootState(live).styles)
      copy.style.removeProperty(property);
  }
  const scripts = extractExecutableScripts(tpl.content);
  const fragment = tpl.content;
  source.append(inert.importNode(fragment, true));
  // Preserve any declarative shadow roots already attached inside the template.
  const liveEls = fragment.querySelectorAll("*");
  const copyEls = source.querySelectorAll("*");
  for (let i = 0; i < liveEls.length; i++) {
    const root = liveEls[i]?.shadowRoot;
    const copy = copyEls[i];
    if (!root || !copy) continue;
    const declared = inert.createElement("template");
    declared.setAttribute("shadowrootmode", root.mode);
    if (root.delegatesFocus) declared.setAttribute("shadowrootdelegatesfocus", "");
    if (root.clonable) declared.setAttribute("shadowrootclonable", "");
    if (root.serializable) declared.setAttribute("shadowrootserializable", "");
    declared.innerHTML = root.innerHTML;
    copy.prepend(declared);
  }
  return {
    authoredHeadNodes: new Set([...document.head.children].filter(versionedHeadNode)),
    source,
    fragment,
    scripts,
  };
}

const SOURCE_TEMPLATE_OPEN =
  /<template\b[^>]*\bid=(?:"lf-source"|'lf-source'|lf-source(?=[\s/>]))[^>]*>/i;

function rawSourceTemplate(html: string): string | null {
  const open = SOURCE_TEMPLATE_OPEN.exec(html);
  if (!open) return null;
  const start = open.index + open[0].length;
  const bodyEnd = html.search(/<\/body\s*>/i);
  const tail = bodyEnd === -1 ? html : html.slice(0, bodyEnd);
  const close = tail.toLowerCase().lastIndexOf("</template>");
  return close >= start ? html.slice(start, close) : null;
}

/** Fetch an inert revision/comparison document, unwrapping `<template id="lf-source">`
 *  through a live-document `<template>` so `<noscript>` stays text, declarative shadow
 *  templates (including `shadowrootmode="closed"`) stay readable as `<template>` children,
 *  `<pre>`/`<textarea>` keep leading newlines (parsed once), and no scripts or custom
 *  elements run. `url` is the address state gives the revision or version, below the
 *  page's root. */
async function authoredDocument(url: string, signal?: AbortSignal) {
  const response = await pageFetch(
    pageUrl(url.slice(1)),
    signal ? { signal } : undefined,
  );
  if (!response.ok) throw new Error(`${url} not loaded (${response.status})`);
  const html = await response.text();
  const parsed = new DOMParser().parseFromString(html, "text/html");
  if (!parsed.body) throw new Error(`${url} holds no authored document`);
  const tpl = parsed.body.querySelector<HTMLTemplateElement>(
    ":scope > template#lf-source",
  );
  if (tpl) {
    const raw = rawSourceTemplate(html) ?? tpl.innerHTML;
    const parser = document.createElement("template");
    parser.innerHTML = raw;
    const holder = parsed.createElement("body");
    holder.append(parsed.importNode(parser.content, true));
    for (const { name, value } of parsed.body.attributes)
      holder.setAttribute(name, value);
    parsed.body.replaceWith(holder);
  }
  return parsed;
}

const authoredDocumentEffect = (
  url: string,
): Effect.Effect<Document, VersionLoadError> =>
  Effect.tryPromise({
    try: (signal) => authoredDocument(url, signal),
    catch: (cause) => new VersionLoadError({ message: `${url} not loaded`, cause }),
  });

// The newest revision's document and its body as Source, loaded and walked once however
// often its admission is asked, until it draws or fails to load.
type RevisionSource = Readonly<{ doc: Document; nodes: readonly SourceNode[] }>;
const revisionSources = new Map<number, Promise<RevisionSource>>();
function revisionSource(revision: ServedRevision) {
  const saved = revisionSources.get(revision.revision);
  if (saved) return saved;
  const arriving = authoredDocument(revision.url)
    .then((doc) => {
      const source = pageDocument(doc);
      warmWidgetModules(source);
      return { doc, nodes: buildPageSource(source) };
    })
    .catch((error) => {
      revisionSources.delete(revision.revision);
      throw error;
    });
  revisionSources.clear();
  revisionSources.set(revision.revision, arriving);
  return arriving;
}

/** Bring `target`, the live `<html>` or `<body>`, from what its author wrote in `prior` to
 *  what they write in `next`, writing only what differs between the two, apart from the
 *  attributes another owner writes (`elsewhere`). What a page script or Leaf set there
 *  stands until the author changes that class, attribute or style. */
function reviseAttributes(
  target: HTMLElement,
  prior: HTMLElement,
  next: HTMLElement,
  elsewhere: readonly string[] = [],
) {
  const runtimeState = runtimeRootState(target);
  for (const token of prior.classList)
    if (!next.classList.contains(token)) target.classList.remove(token);
  for (const token of next.classList)
    if (!prior.classList.contains(token)) target.classList.add(token);
  if (prior.style.cssText !== next.style.cssText) {
    // The new revision's style goes in as its author's text, since a property read back
    // by itself loses an empty custom property and a shorthand's `var()`.
    const carried = (target.cloneNode(false) as HTMLElement).style;
    for (const property of [...prior.style, ...next.style])
      if (!runtimeState.styles.has(property)) carried.removeProperty(property);
    const written = next.getAttribute("style")?.trim();
    keeps(
      target,
      "style",
      [carried.cssText, written].filter(Boolean).join(" ") || null,
    );
  }
  for (const name of new Set([
    ...prior.getAttributeNames(),
    ...next.getAttributeNames(),
  ])) {
    if (name === "class" || name === "style" || name.startsWith("data-lf-")) continue;
    if (runtimeState.attributes.has(name) || elsewhere.includes(name)) continue;
    const value = next.getAttribute(name);
    if (value !== prior.getAttribute(name)) keeps(target, name, value);
  }
}

const LINKED_SHEET = 'link[rel~="stylesheet" i]:not([disabled])';

/** Bring the head's authored nodes to the revision's, keeping each one the revision
 *  leaves equal, so an unchanged sheet doesn't load again. One a page script changed is
 *  not equal, so the author's own goes back in its place. A linked sheet that leaves
 *  stands until those that arrive have loaded or failed, so the page is never unstyled
 *  between them. Until then it is among the nodes returned, for the next revision to
 *  keep or remove. */
function activateHead(
  doc: Document,
  revision: ServedRevision,
  authoredHeadNodes: Set<Element>,
) {
  const leaving = [...authoredHeadNodes];
  const next = [...doc.head.children].filter(versionedHeadNode).map((node) => {
    const at = leaving.findIndex((held) => held.isEqualNode(node));
    return at < 0 ? document.importNode(node, true) : leaving.splice(at, 1)[0]!;
  });
  const arriving = next.filter(
    (node) => !authoredHeadNodes.has(node) && node.matches(LINKED_SHEET),
  );
  // One that hasn't loaded styles nothing, so it leaves at once.
  const held = leaving.filter(
    (node) => arriving.length && node instanceof HTMLLinkElement && node.sheet,
  );
  for (const node of leaving) if (!held.includes(node)) node.remove();
  const loads = arriving.map(
    (link) =>
      new Promise((done) => {
        link.addEventListener("load", done, { once: true });
        link.addEventListener("error", done, { once: true });
      }),
  );
  orderChildren(document.head, next);
  if (held.length)
    void Promise.all(loads).then(() => {
      // A later revision that took one of these links away decides what stands.
      if (arriving.every((link) => link.isConnected))
        for (const node of held) node.remove();
    });
  let marker: HTMLMetaElement | null = document.querySelector(
    'meta[name="lf-revision"][data-lf-runtime]',
  );
  if (!marker) {
    marker = document.createElement("meta");
    marker.name = "lf-revision";
    marker.dataset.lfRuntime = "1";
    document.head.append(marker);
  }
  marker.content = String(revision.revision);
  return new Set([...next, ...held]);
}

let initialTaken = false;

export function takeInitialDocument(): InitialDocument {
  if (initialTaken)
    throw new Error("The initial document capture has already been transferred");
  initialTaken = true;
  return captureInitialDocument();
}

// ---------- live comparison state ----------
// What is being compared, and whether the comparison is active. Every rendering of
// the pair — the picker's word and paint, each row's press, the rail down the span —
// comes from the immutable picker model and is read back by nothing. The comparison
// owns the marked identities; the CSS marks are only their rendering.
type ComparisonState = Readonly<{
  on: boolean;
  base: ComparisonBase | null;
  pendingBase: ComparisonBase | null;
  changes: readonly Change[];
  opened: Change | null;
}>;
const NO_CHANGES: readonly Change[] = Object.freeze([]);
const comparisonState = createStateAtom<ComparisonState>(
  Object.freeze({
    on: false,
    base: null,
    pendingBase: null,
    changes: NO_CHANGES,
    opened: null,
  }),
);
const comparisonSelectionAtom = Atom.make((get) => {
  const state = get(comparisonState.atom);
  return Object.freeze({
    base: state.pendingBase ?? (state.on ? state.base : null),
    on: state.on,
  });
});
export const selectedBaseAtom: Atom.Atom<ComparisonBase | null> = Atom.make(
  (get) => get(comparisonSelectionAtom).base,
);
export const comparisonBaseAtom: Atom.Atom<ComparisonBase | null> = Atom.make((get) => {
  const state = get(comparisonState.atom);
  return state.on ? state.base : null;
});
export const comparisonChangesAtom: Atom.Atom<readonly Change[]> = Atom.make((get) => {
  const state = get(comparisonState.atom);
  return state.on ? state.changes : NO_CHANGES;
});
export const openedChangeAtom: Atom.Atom<Change | null> = Atom.make((get) => {
  const state = get(comparisonState.atom);
  return state.on ? state.opened : null;
});
// The comparison's reading on the page (`diffWith`): the blocks it marks; the marked
// blocks the base held an element of the same id for (`paired`), each with where that
// element stood among the base's blocks, or null where it is not one of them; and what
// each marked block said in the base version and says in this revision's source
// (`words`). The marks say a block changed; the words say what it changed from, on its
// change's card, so learning it costs no travel to the other version and back.
//
// Identity across revisions is the id — the fact threads and reading position already
// ride, and the same lookup the state half of `diffWith` resolves its units by. A block
// with no id names nothing in the base document, so the comparison holds no earlier
// words for it, and the block it replaced reads as taken out. An opaque widget holds
// nothing either: what the user reads there is its module's rendering, not the source
// words the two revisions hold.
type Committed = Pick<ReturnType<typeof diffWith>, "marked" | "paired" | "words">;
const NOTHING_COMMITTED: Committed = Object.freeze({
  marked: new Set<Element>(),
  paired: new Map<Element, number | null>(),
  words: new Map<Element, ComparisonWords>(),
});
let committed = NOTHING_COMMITTED;
// The comparison being loaded, from its fetches to its marks: a reading of the base the
// user asked for (`selectedBaseAtom`) and of the page as the root has drawn it
// (`pageSourceDrawn`), observed for the document's life. A press that names a base, or a
// revision the root draws, reads it again, and the read before it is interrupted, which
// aborts its fetches and lets go of its rendering hold. A comparison standing keeps its
// marks until the new reading replaces them (`commitDiff`). A load that fails ends the
// comparison, so no later revision reads it again. It is an effect atom rather than an
// `Atom.fn`, since an `Atom.fn` runs again only when written, never when an atom it reads
// through `get` changes, so a revision could not read it again.
const comparisonLoad = Atom.make((get) => {
  const base = get(selectedBaseAtom);
  if (!base) return Effect.void;
  const drawn = get(pageSourceDrawn.atom);
  const failed = (report?: () => void) =>
    Effect.sync(() => {
      setDiff(false);
      report?.();
    });
  return Effect.scoped(
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => holdRendering()),
        (hold, exit) =>
          Effect.sync(() => hold(Exit.isSuccess(exit) ? "settle" : "cancel")),
      );
      const loaded = yield* loadBase(base, authoredDocumentEffect);
      const diff = diffWith(
        loaded.doc,
        loaded.baseAuthored,
        loaded.baseDocument,
        drawn,
      );
      // The card the user had open stays open on the same change as now read.
      const { opened } = comparisonState.peek();
      const key = opened && changeKey(opened);
      commitDiff(diff);
      setDiff(
        true,
        base,
        null,
        diff.changes,
        diff.changes.find((change) => changeKey(change) === key) ?? null,
      );
      return diff.changes.length;
    }),
  ).pipe(
    Effect.tap((n) =>
      Effect.sync(() => {
        // A notice about the comparison, which the page field's standing words say as it
        // starts ("5 changes since v2", panel/field.ts, `standing`), so it shows where
        // they don't, as on the folded Leaf icon, and while this comparison stands.
        getService(Notifications).notice(
          n
            ? `${counted(n, "change")} since ${base.name}`
            : `No changes since ${base.name}`,
          { about: "comparison", stands: (get) => get(comparisonBaseAtom) === base },
        );
      }),
    ),
    Effect.asVoid,
    Effect.catch(() =>
      failed(() => getService(Errors).raiseError(`${base.name} not loaded`)),
    ),
    // The atom runs its effect without the document's Layer, so the report brings it,
    // and with it the logger that tells the agent (base/effect-runtime.js). The report
    // comes first, since ending the comparison reads this atom again, which interrupts
    // this effect.
    Effect.tapDefect((defect) =>
      Effect.logError("Version comparison failed", Cause.die(defect)).pipe(
        Effect.provide(documentRuntime.layer),
        Effect.andThen(failed()),
      ),
    ),
  );
});
documentRuntime.registry.mount(comparisonLoad);

// The live elements this revision's source drew (`drawnFrom`), a message's on one of
// Leaf's surfaces among them.
export function servedElements() {
  const served = new Set<Element>();
  const root = pageDocument();
  served.add(root);
  for (const node of root.querySelectorAll("*")) {
    if (drawnFrom(node) && !leafSurface(node)) served.add(node);
  }
  return served;
}

// Put a comparison's reading on the page in place of the one it stood on, if any, so a
// block that stays marked across a revision is written once.
function commitDiff(next: Committed) {
  for (const block of committed.marked)
    if (!next.marked.has(block)) keeps(block, RUNTIME_PAINT_ATTRIBUTE.insBlock, null);
  for (const block of next.marked) keeps(block, RUNTIME_PAINT_ATTRIBUTE.insBlock, "");
  committed = next;
}

/** What a change did, in the reader's words: "2 paragraphs replaced by 3", "1 paragraph
 * removed", "1 item edited, 1 added". A part naming the same kind of block as the one
 * before it leaves the noun out. */
export function changeAccount(change: Change) {
  return formatChangeAccount(change, committed.paired, committed.words);
}

/** What a change's words and card say of the comparison: the version the page is
 * compared with, the change whose card stands open, and the stamp of the revision
 * shown, as a reader through `get` reads them (`comparingWith`), or as a reading that
 * holds them passes them (features/annotation-inventory.js, `inventoryReading`). */
export type Comparing = Readonly<{
  base: ComparisonBase | null;
  opened: Change | null;
  stamp: number | null;
}>;
export const comparingWith = (get: AtomRead): Comparing => ({
  base: get(comparisonBaseAtom),
  opened: get(openedChangeAtom),
  stamp: get(runtimeAtoms.currentStamp),
});

/** What a change did and since which version: "1 paragraph removed since v1". */
export const changeSince = (change: Change, { base }: Comparing) =>
  `${changeAccount(change)}${base ? ` since ${base.name}` : ""}`;

/** What a change's card reads, or null where it has nothing to show. */
export function changeRedline(change: Change, { base, stamp }: Comparing) {
  if (!base) return null;
  return buildChangeRedline(
    change,
    base,
    versionToken(stamp),
    committed.paired,
    committed.words,
  );
}

/** The card the change's margin entry discloses, or null where it has nothing to show. */
export const changeCard = (change: Change, { base, opened, stamp }: Comparing) =>
  base && hasChangeWords(change, committed.words)
    ? {
        id: CHANGE_CARD,
        open: opened === change,
        offer: `${base.name} → ${versionToken(stamp)}`,
      }
    : null;

// The id of the one card, which the margin entry controls.
export const CHANGE_CARD = "lf-change-card";

/** Open the change's card, or close it where it stands open: the press, and the sentence
 * to say about it. Opening one card closes any other. */
export function toggleChangeCard(change: Change) {
  if (!changeCard(change, comparingWith(readAtom))) return null;
  const current = comparisonState.peek();
  const opened = current.opened === change ? null : change;
  comparisonState.set(Object.freeze({ ...current, opened }));
  return opened ? "showing the change" : "change hidden";
}

export function closeChangeCard() {
  const current = comparisonState.peek();
  if (!current.opened) return;
  comparisonState.set(Object.freeze({ ...current, opened: null }));
}

// Whether the comparison is active and what against, or which base a stopped one is
// waiting on — the only thing that decides it, the marks and the paint being renderings
// rather than a second copy.
function setDiff(
  on: boolean,
  base: ComparisonBase | null = null,
  pendingBase: ComparisonBase | null = null,
  changes: readonly Change[] = NO_CHANGES,
  opened: Change | null = null,
) {
  if (!on) {
    if (pendingBase === null) leavePageMode("changes");
    commitDiff(NOTHING_COMMITTED);
  }
  const current = comparisonState.peek();
  // Publish after both the selection and its marked DOM have settled.
  comparisonState.set(
    Object.freeze({
      on,
      base: on ? base : current.base,
      pendingBase,
      changes: on ? changes : NO_CHANGES,
      opened,
    }),
  );
}

// The one way a comparison starts, from a row's Compare or from the return notice's Show
// changes (host/since-seen.js). It states a base rather than toggling
// one — the toggle is each press's own reading of it. Everything touching the live page
// happens in one synchronous stretch after `loadBase`: presses can ask for a comparison
// faster than one arrives, and interrupting the prior fiber aborts its fetches and cancels
// its rendering hold immediately.
export function showComparison(base: ComparisonBase) {
  // Claim the shared page-mode slot before starting the comparison so any other page
  // mode exits and open views yield (`dom/page-modes.js`).
  enterPageMode("changes", () => endComparison({ spoken: false }));
  // Selection is immediate even though its result needs two documents. Clear the prior
  // marks, move the menu's checked state to the requested base, and expose the wait as
  // busy. A fast walk then never leaves the last completed base highlighted under focus
  // on a different row. One presentation says both, so the picker never passes through
  // an unlit state it is about to leave.
  setDiff(false, null, base);
}

/** How many changes a comparison with `base` would mark, read without marking any, for
 * the revision being read when the count is in. */
export function changesSince(base: ComparisonBase) {
  return Effect.gen(function* () {
    while (true) {
      const revision = runtime.currentRevision;
      const loaded = yield* loadBase(base, authoredDocumentEffect);
      if (runtime.currentRevision === revision)
        return diffWith(
          loaded.doc,
          loaded.baseAuthored,
          loaded.baseDocument,
          yield* Atom.get(pageSourceAtom),
        ).changes.length;
    }
  });
}

// A press that ends a comparison says so, as `g H` does when it hides annotations, so a
// screen reader hears the marks go rather than keeping the comparison's count; the page
// field's standing words go with it, so it shows where they don't.
export const endComparison = ({ spoken = true }: { spoken?: boolean } = {}) => {
  if (readAtom(selectedBaseAtom) === null) return;
  setDiff(false);
  if (spoken)
    getService(Notifications).notice("Changes hidden", {
      about: "comparison",
      stands: (get) => !get(comparisonBaseAtom),
    });
};

// A press names one stamped version, so pressing the current one again is the way off
// it: Compare is a toggle where it is lit and a switch of base where it isn't. Versions
// opens on its version, so `g V v` is the keyboard's way off, from whichever base.
const pressComparison = (version: number | null) => {
  if (version === null) return;
  const entry = stamped(version);
  if (!entry) return;
  return readAtom(selectedBaseAtom)?.revision === entry.revision
    ? endComparison()
    : showComparison(revisionBase(entry));
};

bindComparisonSelection(comparisonSelectionAtom);

const underSource = (
  node: SourceElement | null,
  ancestor: SourceElement,
  parents: ReadonlyMap<SourceElement, SourceElement>,
  strict: boolean,
): boolean => {
  for (let cur = strict ? node && parents.get(node) : node; cur; cur = parents.get(cur))
    if (cur === ancestor) return true;
  return false;
};

/** The changes the comparison marks (`changeRuns`), in page order; under `owner` (an
 *  element id string or `SourceElement`), each change with blocks inside it, read
 *  through `get`. */
export function comparisonChanges(
  get: AtomRead,
  owner: string | SourceElement | null = null,
): readonly Change[] {
  const changes = get(comparisonChangesAtom);
  if (!owner || !changes.length) return changes;
  const src =
    typeof owner === "string"
      ? (sourceNodeById(get, owner) as SourceElement | undefined)
      : owner;
  if (!src) return [];
  const parents = sourceParentsOf(readPageSourceIndex(get));
  const hasNode = (el: Element) => underSource(drawnFrom(el), src, parents, true);
  return changes.flatMap((change) => {
    if (!change.blocks.length) {
      const holder = gapHolder(change);
      return underSource(holder ? drawnFrom(holder) : null, src, parents, false)
        ? [change]
        : [];
    }
    const blocks = change.blocks.filter(hasNode);
    const [at] = blocks;
    return at ? [Object.freeze({ ...change, blocks: Object.freeze(blocks), at })] : [];
  });
}

type LocationKeeper = () => ((intent: UserIntent) => unknown) | null;

export function createVersionController({
  initialDocument,
  openThread,
  midComposition,
  hasPending,
  readAndApply,
  syncLayout,
  patchLocations,
  captureQuestionCurrentLocation,
  restoreQuestionCurrentLocation,
}: {
  initialDocument: NonNullable<ReturnType<typeof takeInitialDocument>>;
  openThread: Parameters<typeof replyDestination>[1];
  midComposition: (
    get: AtomRead,
    intact?: (node: Element | null | undefined) => boolean,
  ) => boolean;
  hasPending: (get: AtomRead) => boolean;
  readAndApply: () => unknown;
  syncLayout: () => unknown;
  patchLocations: readonly LocationKeeper[];
  captureQuestionCurrentLocation: () => string | null;
  restoreQuestionCurrentLocation: (currentLocation: string | null) => void;
}) {
  // `authoredSource` is the showing revision's `<body>` as authored, in a document of
  // its own whose `<html>` holds that revision's attributes too.
  let { authoredHeadNodes, source: authoredSource } = initialDocument;
  // The delivery root removed when comparing this revision with the next.
  let authoredRoot = layerRoot(document);
  const seenAssetRoots: string[] = authoredRoot ? [authoredRoot] : [];
  // The hold the newest revision waits on, which `installAsHoldEnds` follows.
  const heldBy = createStateAtom<Atom.Atom<boolean> | null>(null);

  const continuity = createVersionContinuity({
    openThread,
    captureQuestionCurrentLocation,
    restoreQuestionCurrentLocation,
  });

  // A stamped version is historical and always pins. The active working document owns
  // the live root, whether or not that revision has already received a stamp.
  let forceActivation = false;
  const goVersion = (version: number) => {
    if (version === runtime.currentStamp) return;
    const target = stamped(version);
    if (!target) return;
    const url = new URL(pageUrl(target.url.slice(1)));
    url.searchParams.set("pin", "");
    location.href = url.href;
  };
  const goActive = () => {
    if (!runtime.active) return;
    if (LIVE_ROOT) {
      if (runtime.showsActive) return;
      forceActivation = true;
      readAndApply();
      return;
    }
    location.href = PAGE_ROOT ?? "/";
  };

  // A revision's install in two steps. The capture runs before state application adopts
  // the reading that speaks for the revision, and returns the document that reading
  // adopts against; `draw` runs once it has, so a widget the revision inserts first draws
  // with its adopted state (host/state-application.js). Everything the capture reads of
  // the page, it reads before the draw changes it.
  function activateRevision(doc: Document, target: ServedRevision, plan: RevisionPlan) {
    forceActivation = false;
    const currentIntent = retainUserIntent();
    const view = continuity.captureView();
    const restoreLocations = patchLocations
      .map((keep) => keep())
      .filter((restore) => restore !== null);
    const editingContinuity = continuity.captureEditingContinuity();
    const live = pageDocument();
    const outgoing = authoredSource;
    const outgoingNodes = readPageSource(readAtom);
    const source = pageDocument(doc);
    const carry = captureCarry(live, outgoing);
    const restoreSelection = keepSelectionAcross();
    const arrivingRoot = layerRoot(doc);
    if (authoredRoot && !seenAssetRoots.includes(authoredRoot))
      seenAssetRoots.push(authoredRoot);
    const prior = readApplication().document;
    const sourceAuthored = stageAuthoredStates(source);
    const sourceDescriptors = stageWidgetDescriptors(source, {
      kind: "page",
      revision: target.revision,
    });
    const nextAuthored = new Map(
      [...prior.authored].filter(
        ([id]) => prior.descriptors.get(id)?.document.kind === "thread",
      ),
    );
    for (const [id, value] of sourceAuthored) nextAuthored.set(id, value);
    // An element the revision keeps keeps the descriptor bound to it for its life.
    const descriptors = new Map();
    for (const [id, incoming] of sourceDescriptors) {
      const liveEl = elementById(id, live);
      const priorDescriptor = prior.descriptors.get(id);
      const kept =
        liveEl &&
        plan.keeps(liveEl) &&
        priorDescriptor &&
        priorDescriptor.tag === liveEl.localName
          ? priorDescriptor
          : null;
      descriptors.set(id, kept ?? incoming);
    }
    for (const [id, descriptor] of prior.descriptors)
      if (descriptor.document.kind === "thread") descriptors.set(id, descriptor);
    let restoreCarryScroll = () => {};
    return {
      document: {
        ...prior,
        revision: target.revision,
        stamp: target.version ?? null,
        authored: nextAuthored,
        descriptors,
      },
      draw: Effect.gen(function* () {
        revisionSources.delete(target.revision);
        drawDescriptors(sourceDescriptors);
        // The document root's head writes `<html>`'s `lang` and `dir` from the values
        // the revision publishes below (document-root.js), and puts the author's
        // values back each time it writes, so a value a page script set there stands
        // only until then. The head's marker (`HtmlHead.marker`), which delivery
        // writes on every revision and the head rewrites with what it holds, is the
        // head's too, so no revision writes it.
        reviseAttributes(
          document.documentElement,
          outgoing.ownerDocument.documentElement,
          doc.documentElement,
          ["lang", "dir", HtmlHead.marker],
        );
        reviseAttributes(document.body, outgoing, source);
        keeps(
          document.documentElement,
          "data-lf-layout",
          doc.documentElement.getAttribute("data-lf-layout"),
        );
        authoredHeadNodes = activateHead(doc, target, authoredHeadNodes);
        // The revision holds its region until the root says it has drawn the revision's
        // source (`pageSourceDrawn`). The wait resumes on Effect UI's sync Scheduler, in
        // the task of the root's flush, so `placeAgain` and the restores below put the
        // reader back before that draw paints; Effect's default Scheduler resumes in a
        // later task, and a frame between shows the revised page out of place.
        const release = attachApplicationPresentation("document:revision");
        yield* Effect.gen(function* () {
          documentRuntime.registry.set(
            authoredRootAtom,
            authoredRootOf(doc.documentElement),
          );
          documentRuntime.registry.set(pageSourceAtom, plan.nodes);
          yield* Atom.toStream(pageSourceDrawn.atom).pipe(
            Stream.filter((drawn) => drawn === plan.nodes),
            Stream.runHead,
          );
          placeAgain();
        }).pipe(
          Effect.ensuring(Effect.sync(release)),
          Effect.provideService(Scheduler.Scheduler, syncScheduler),
        );
        restoreSelection();
        restoreCarryScroll = restoreCarry(
          carry.records,
          carry.held,
          currentIntent.handoff,
        );
        authoredSource = source;
        authoredRoot = arrivingRoot;
      }),
      land: () =>
        continuity.landContinuity(async () => {
          continuity.releaseHolds();
          settleDocumentLayout();
          syncLayout();
          if (currentIntent()) {
            continuity.restoreView(view, currentIntent);
            restoreCarryScroll();
            for (const restore of restoreLocations)
              void continuity.landContinuity(() => restore(currentIntent));
            await continuity.restoreEditingContinuity(editingContinuity, currentIntent);
          }
          const widgets = readApplication().effective.widgets;
          const outgoingSource = paintedSource(outgoingNodes, widgets);
          const current = paintedSource(readPageSource(readAtom), widgets);
          for (const block of changedSince(outgoingSource, current).changed)
            backgroundFlash(block);
          getService(Notifications).notice(`Updated to ${target.label}`, {
            background: true,
            about: "update",
          });
          getService(Notifications).gesture("version");
        }),
    };
  }

  // The move a state asks of the live root, prepared ahead of the commit that makes it:
  // its admission, which answers the install and the revision that leaves this document
  // showing, or null while the move waits. State application judges the answer against
  // that revision before the install edits anything, and adopts it against the revision
  // afterwards, so the document's revision and the state that speaks for it become
  // current in one reading (host/state-application.js).
  // Null where there is nothing to follow — no newer revision, or a document that failed
  // to load, which is reported; the commit's own render then lights the chip as the way
  // to try again. A new package selection arrives here as a revision whose executable
  // changed, since the server answers this tab in its revision's layer (http.py,
  // `_named_layer`); only one this Leaf can no longer admit input against is refused
  // instead, as one whose packages were installed or copied anew is, and the refusal's
  // probe of the document source reloads it at once (transport/server-client.js,
  // `sourceMovedOn`).
  // Whether the move happens now is asked at the commit: an unresolved delivery holds
  // it, and so does what the user is doing (`engaged`), unless the chip was pressed
  // (goActive) — the one override, spent by the install it forced or by a load that
  // failed, after which the lit chip asks for a new press. The hold that keeps it out is
  // the reading `heldBy` names.
  async function prepareActivation(state: CompletedState) {
    const target = state.active;
    if (
      !LIVE_ROOT ||
      !target ||
      runtime.currentRevision === null ||
      target.revision <= runtime.currentRevision
    ) {
      heldBy.set(null);
      return null;
    }
    // An answer a newer one has overtaken is dropped at the commit, so it says nothing
    // of what the newest revision waits on.
    const admitted = <T>(engaged: (get: AtomRead) => boolean, install: () => T) => {
      if (
        runtime.currentRevision === null ||
        target.revision <= runtime.currentRevision ||
        applicationState.overtaken(state)
      )
        return null;
      const force = forceActivation;
      const hold = Atom.make((get) => hasPending(get) || (!force && engaged(get)));
      const holds = readAtom(hold);
      heldBy.set(holds ? hold : null);
      return holds ? null : { revision: target.revision, install };
    };
    if (!servedExecutable || target.executable !== servedExecutable)
      return () =>
        admitted(
          (get) => midComposition(get) || typing(get),
          () => reloadInto(target),
        );
    let arrived: RevisionSource;
    try {
      arrived = await revisionSource(target);
    } catch (error) {
      forceActivation = false;
      // The load goes again as the clock next ticks.
      const failedAt = readAtom(Clock.atom);
      heldBy.set(Atom.make((get) => get(Clock.atom) === failedAt));
      getService(ServerClient).reportPageError(
        error,
        `revision ${target.revision} failed to load`,
      );
      return null;
    }
    const { doc, nodes } = arrived;
    // Admission and install run in one serialized step (host/state-application.js,
    // `runSerialized`), so the plan made as admission is asked is the one the install
    // draws.
    return () => {
      const plan = planRevision(readPageSource(readAtom), nodes, {
        held: authoredRoot,
        arriving: layerRoot(doc),
        pageRoot: PAGE_ROOT,
        priorRoots: seenAssetRoots,
      });
      return admitted(
        (get) => midComposition(get, plan.intact),
        () => activateRevision(doc, target, plan),
      );
    };
  }

  // Changed executable identity requires a fresh document.
  const reloadInto = (target: ServedRevision) => {
    forceActivation = false;
    const marked = new URL(location.href);
    marked.searchParams.set(PRIVATE_REVISION_PARAM, String(target.revision));
    reloadAt(marked);
    // The new document owns the continuation. Keeping this activation pending
    // prevents the old realm from applying state while navigation commits.
    return new Promise<never>(() => {});
  };

  // A revision a hold keeps out installs as the hold ends: the page reads and applies
  // its state again, whose admission reads the candidate's hold afresh (`admitted`). The
  // state is a fresh answer, since adopting one sets the page's clock by it
  // (host/state-application.js), and the answer in hand is as old as the hold.
  // The hold is read as each move of it is delivered, once the script that moved it has
  // ended, so focus a script passes through on its way to another editor ends none
  // (dom/focus.js, `onCurrentLocation`).
  const installAsHoldEnds = Layer.effectDiscard(
    Atom.toStream(heldBy.atom).pipe(
      Stream.switchMap((hold) =>
        hold === null
          ? Stream.empty
          : Atom.toStream(hold).pipe(
              Stream.filter(() => !readAtom(hold)),
              Stream.take(1),
            ),
      ),
      Stream.runForEach(() => Effect.sync(readAndApply)),
      Effect.forkScoped,
    ),
  );

  // For as long as a live page's root stands: the picker's commands and its failed
  // save's error, and the install of a revision a hold kept out.
  const layer = Layer.mergeAll(
    holdFailedSave,
    installAsHoldEnds,
    Layer.effectDiscard(
      registered(() =>
        versionPicker.configure({
          activate: (entry) => {
            if (entry.current) {
              if (readAtom(selectedBaseAtom) !== null) endComparison();
              if (entry.active && !LIVE_ROOT) goActive();
              return;
            }
            if (entry.active) goActive();
            else if (entry.version !== null) goVersion(entry.version);
          },
          compare: pressComparison,
          latest: goActive,
        }),
      ),
    ),
  );

  return {
    prepareActivation,
    installArrival: continuity.installArrival,
    captureControls: () =>
      continuity.departing(pageState(pageDocument(), authoredSource)),
    layer,
  };
}
