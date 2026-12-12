/* Version travel, live comparison state, and live revision activation.
 *
 * `prepareActivation` installs a live revision; `goActive` also returns from a pinned
 * document, while `goVersion` opens a historical `?pin` address. The controller
 * receives application and travel capabilities before mount binds listeners;
 * `installArrival` (`features/version-continuity.js`) restores continuity once the
 * arriving geometry is ready.
 *
 * The comparison needs no application capability, so its live state and readers stay at
 * module scope, one per document, and other surfaces import them directly; the
 * controller keeps travel and activation, which do. `features/version-picker.js` owns
 * the picker commands and immutable presentation model, `features/version-comparison.js`
 * owns the pure block-level diffing, painted-source construction, and redline engine,
 * this module captures authored baselines (`captureInitialDocument`) and replaces the
 * authored share of the document's roots and head (`activateHead`), `records/leaf-root.js` draws each revision's body, and
 * `features/version-continuity.js` owns reading/editing continuity and reload handoff.
 *
 * `changeCard` / `toggleChangeCard` open what a change replaced on request.
 * `changesSince` counts a comparison's changes without marking them.
 * `comparisonBaseAtom` names the current base. `comparisonChanges(get, owner)` selects the
 * changes inside `owner` from the same comparison reading. Its signal advances after
 * the marked DOM and comparison selection have changed together; a pending picker
 * choice stays separate from that committed reading.
 *
 * Executable identity (`revision_artifact.py`) selects the install. An unchanged layer
 * generation, page declarations, module graph and script elements permit an in-place
 * revision, which Leaf's root draws; changed executable inputs require a fresh document.
 * Prose, styles, and media can change without reloading.
 *
 * Composition defers a reload or a revision that would discard an active native editor
 * or change a selected passage/comment's complete authored anchor scope. A forced fresh-
 * document reload also defers while the user is focused in a text input or composer, or
 * composing with an IME, and triggers once focus leaves (`dom/focus.js`, `whenNotTyping`).
 * Runtime chrome stays outside the drawn body and follows its own editor continuation. Unresolved delivery defers either install.
 * Ending composition releases its hold on the next heartbeat (or as focus leaves for a
 * deferred reload); Open latest, which the floating panel's field offers at its end
 * while it says the page is an older version, and the leaf's menu's row for the latest,
 * explicitly release that hold.
 *
 * Explicit historical travel carries reading position and the decision landmark,
 * without mechanical carry or obligation location. State application serializes
 * responses and remains pending after navigation starts until the old document is
 * discarded.
 */
import { Atom, Effect, Exit } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { inputs } from "../base/inputs.js";
import { holdRendering } from "../base/rendering.js";
import { createStateAtom, readAtom, type AtomRead } from "../base/state-atom.js";
import { isTyping, whenNotTyping } from "../dom/focus.js";
import { savedReadingSettled } from "../dom/keyboard/bindings.js";
import type { Scope } from "../dom/keyboard/bindings.js";
import { pruneScopedElements } from "../dom/keyboard/scopes.js";
import { backgroundFlash } from "../dom/motion.js";
import { enterPageMode, leavePageMode } from "../dom/page-modes.js";
import { retainUserIntent } from "../dom/user-intent.js";
import type { UserIntent } from "../dom/user-intent.js";
import { keeps } from "../lib/keeps.js";
import { counted } from "../lib/words.js";
import { afterDraw } from "../readings/effect-root.js";
import { extractExecutableScripts } from "../readings/authored-tree.js";
import {
  pageSourceAtom,
  readPageSource,
  sourceParentsOf,
  type SourceElement,
  type SourceNode,
} from "../state/page-source.js";
import { readPageSourceIndex, sourceNodeById } from "../state/widget-output.js";
import { settleDocumentLayout } from "../readings/content-layout.js";
import { elementById, LEAF_SURFACE, pageDocument } from "../readings/passages.js";
import {
  captureCarry,
  captureTyped,
  carriedAcross,
  documentState,
  keepTyped,
  restoreCarry,
} from "../records/carry.js";
import { keepOnPage } from "../records/draft-resume.js";
import { keepSelectionAcross, reloadAt } from "../records/history.js";
import { buildPageSource, retains, planRevision } from "../records/leaf-root.js";
import { stageAuthoredStates } from "../records/projection/authored.js";
import type { replyDestination } from "../records/thread/focus.js";
import {
  drawDescriptors,
  stageWidgetDescriptors,
} from "../records/widget-descriptors.js";
import { loadWidgetDependencies, warmWidgetModules } from "../records/widget-loader.js";
import {
  LIVE_ROOT,
  PAGE_ROOT,
  layerRoot,
  runtime,
  runtimeAtoms,
} from "../state/context.js";
import { servedExecutable } from "../state/document-identity.js";
import { runtimeRootState } from "../state/root-state.js";
import {
  attachApplicationPresentation,
  presentDocument,
  readApplication,
} from "../state/semantic-state.js";
import { Errors } from "../transport/errors.js";
import { LayerClient } from "../transport/layer-client.js";
import { Notifications } from "../transport/notifications.js";
import { getService } from "../base/document-context.js";
import {
  VersionLoadError,
  buildChangeRedline,
  changedSince,
  diffWith,
  formatChangeAccount,
  gapHolder,
  hasChangeWords,
  loadBase,
  paintedSource,
} from "./version-comparison.js";
import type { Change, ComparisonWords, VersionSource } from "./version-comparison.js";
import { createVersionContinuity } from "./version-continuity.js";
import {
  bindComparisonSelection,
  bindVersionsShown,
  paintPicker,
  revisionBase,
  stamped,
  versionPicker,
  versionsAtom,
  versionsOffered,
  versionToken,
} from "./version-picker.js";
import type { ComparisonBase } from "./version-picker.js";
import type { ServedReading, ServedRevision } from "../../types/contract.js";

export type { Change };

const PRIVATE_REVISION_PARAM = "_leaf-revision";

// ---------- Authored document baselines, root attributes, head activation ----------

function authoredAttributes(root: Element) {
  const attributes = new Map<string, string>();
  for (const { name, value } of root.attributes) {
    if (name.startsWith("data-lf-")) continue;
    if (name === "class") {
      const authoredClasses = [...root.classList]
        .filter((token) => !token.startsWith("lf-"))
        .join(" ");
      if (authoredClasses) attributes.set(name, authoredClasses);
    } else attributes.set(name, value);
  }
  return attributes;
}

function sourceAttributes(root: Element): Readonly<Record<string, string>> {
  const attributes: [string, string][] = [];
  for (const { name, value } of root.attributes) {
    if (!name.startsWith("data-lf-")) attributes.push([name, value]);
  }
  return Object.freeze(Object.fromEntries(attributes));
}

const versionedHeadNode = (node: Element) =>
  !node.hasAttribute("data-lf-runtime") &&
  (node.localName === "title" ||
    node.localName === "style" ||
    node.localName === "base" ||
    (node.localName === "meta" &&
      (node.hasAttribute("name") || node.hasAttribute("property"))) ||
    node.localName === "link");

export type InitialDocument = ReturnType<typeof captureInitialDocument>;

function captureInitialDocument() {
  const body = pageDocument();
  const tpl = body.querySelector<HTMLTemplateElement>(":scope > template#lf-source");
  const inert = document.implementation.createHTMLDocument("");
  const source: HTMLElement = inert.createElement("body");
  for (const [name, value] of Object.entries(sourceAttributes(body)))
    source.setAttribute(name, value);
  const scripts = tpl
    ? extractExecutableScripts(tpl.content)
    : extractExecutableScripts(body);
  let fragment: DocumentFragment;
  if (tpl) {
    fragment = tpl.content;
    source.append(inert.importNode(tpl.content, true));
    // Preserve any declarative shadow roots already attached inside the template.
    const liveEls = tpl.content.querySelectorAll("*");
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
  } else {
    fragment = document.createDocumentFragment();
    for (const child of [...body.childNodes]) {
      if (child instanceof Element && child.matches(LEAF_SURFACE)) continue;
      fragment.append(child.cloneNode(true));
    }
    source.append(inert.importNode(fragment, true));
  }
  return {
    authoredHeadNodes: new Set([...document.head.children].filter(versionedHeadNode)),
    authoredHtmlAttributes: authoredAttributes(document.documentElement),
    authoredBodyAttributes: authoredAttributes(body),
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
 *  elements run. */
async function authoredDocument(url: string, signal?: AbortSignal) {
  const response = await fetch(url, signal ? { signal } : undefined);
  if (!response.ok) throw new Error(`couldn't load ${url} (${response.status})`);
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
    catch: (cause) => new VersionLoadError({ message: `couldn't load ${url}`, cause }),
  });

const revisionDocuments = new Map<number, Promise<Document>>();
function revisionDocument(revision: ServedRevision) {
  const saved = revisionDocuments.get(revision.revision);
  if (saved) return saved;
  const arriving = authoredDocument(revision.url).catch((error) => {
    revisionDocuments.delete(revision.revision);
    throw error;
  });
  revisionDocuments.set(revision.revision, arriving);
  return arriving;
}
function dropRevisionDocument(revision: number) {
  revisionDocuments.delete(revision);
}

function replaceAuthoredAttributes(
  target: HTMLElement,
  source: HTMLElement,
  prior: Map<string, string>,
) {
  const runtimeState = runtimeRootState(target);
  const next = authoredAttributes(source);
  const tokens = (value: string | undefined) => new Set(value?.split(" "));
  const nextTokens = tokens(next.get("class"));
  for (const token of tokens(prior.get("class")))
    if (!nextTokens.has(token)) target.classList.remove(token);
  for (const token of nextTokens)
    if (!target.classList.contains(token)) target.classList.add(token);
  const heldStyle = prior.get("style") ?? "";
  const nextStyle = next.get("style") ?? "";
  if (heldStyle !== nextStyle) {
    const parse = (text: string) => {
      const parsed = document.createElement(target.localName).style;
      parsed.cssText = text;
      return parsed;
    };
    const carried = parse(target.getAttribute("style") ?? "");
    for (const property of [...parse(heldStyle), ...parse(nextStyle)])
      if (!runtimeState.styles.has(property)) carried.removeProperty(property);
    const text = [carried.cssText, nextStyle.trim()].filter(Boolean).join(" ");
    if (text) target.setAttribute("style", text);
    else target.removeAttribute("style");
  }
  const plain = (name: string) =>
    name !== "class" && name !== "style" && !runtimeState.attributes.has(name);
  for (const name of prior.keys())
    if (plain(name) && !next.has(name)) target.removeAttribute(name);
  for (const [name, value] of next) if (plain(name)) keeps(target, name, value);
  return next;
}

function activateHead(
  doc: Document,
  revision: ServedRevision,
  authoredHeadNodes: Set<Element>,
) {
  const source = [...doc.head.children].filter(versionedHeadNode);
  const current = [...document.head.children].filter((node) =>
    authoredHeadNodes.has(node),
  );
  let nextHeadNodes = authoredHeadNodes;
  if (
    current.length !== authoredHeadNodes.size ||
    current.length !== source.length ||
    current.some((node, index) => !node.isEqualNode(source[index] ?? null))
  ) {
    for (const node of authoredHeadNodes) node.remove();
    const next = new Set<Element>();
    for (const node of source) {
      const imported = document.importNode(node, true);
      document.head.append(imported);
      next.add(imported);
    }
    nextHeadNodes = next;
  }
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
  return nextHeadNodes;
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
const diffMarked = new Set<Element>();
// The marked blocks the base held an element of the same id for, each with where that
// element stood among the base's blocks, or null where it is not one of them.
const diffPaired = new Map<Element, number | null>();
// What each marked block said in the base version and says in this version's source.
// The marks say a block changed; these say what it changed from, on its change's card,
// so learning it costs no travel to the other version and back.
//
// Identity across versions is the id — the fact threads and reading position already
// ride, and the same lookup the state half of `diffWith` resolves its units by. A block
// with no id names nothing in the base document, so the comparison holds no earlier
// words for it, and the block it replaced reads as taken out. An opaque widget holds
// nothing either: what the user reads there is its module's rendering, not the source
// words the two versions hold.
const diffWordsOf: Map<Element, ComparisonWords> = new Map();
// Single-slot fiber handle owning the active comparison fetch and rendering hold.
// Replacing or clearing interrupts any superseded comparison and aborts its fetches.
const comparisonHandle = documentRuntime.makeHandle("version comparison");

const currentVersionSource = (): VersionSource => readPageSource(readAtom);

// The live elements this version's source drew (`drawNodes` / `drawSource` stamps
// `.lfSourceNode` on every drawn authored element).
export function servedElements() {
  const served = new Set<Element>();
  const root = pageDocument();
  served.add(root);
  for (const node of root.querySelectorAll("*")) {
    if (node.lfSourceNode) served.add(node);
  }
  return served;
}

// Put a comparison's reading on the page, which `setDiff(false)` cleared before it.
function commitDiff({ marked, paired, words }: ReturnType<typeof diffWith>) {
  for (const block of marked) {
    keeps(block, RUNTIME_PAINT_ATTRIBUTE.insBlock, "");
    diffMarked.add(block);
  }
  for (const [block, at] of paired) diffPaired.set(block, at);
  for (const [block, readings] of words) diffWordsOf.set(block, readings);
}

/** What a change did, in the reader's words: "2 paragraphs replaced by 3", "1 paragraph
 * removed", "1 item edited, 1 added". A part naming the same kind of block as the one
 * before it leaves the noun out. */
export function changeAccount(change: Change) {
  return formatChangeAccount(change, diffPaired, diffWordsOf);
}

/** What a change's words and card say of the comparison: the version the page is
 * compared with, the change whose card stands open, and the stamp of the version shown,
 * as a reader through `get` reads them (`comparingWith`), or as a reading that holds
 * them passes them (features/annotation-inventory.js, `inventoryReading`). */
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
  return buildChangeRedline(change, base, versionToken(stamp), diffPaired, diffWordsOf);
}

/** The card the change's margin entry discloses, or null where it has nothing to show. */
export const changeCard = (change: Change, { base, opened, stamp }: Comparing) =>
  base && hasChangeWords(change, diffWordsOf)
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
) {
  if (!on) {
    comparisonHandle.clear();
    if (pendingBase === null) leavePageMode("comparison");
    diffWordsOf.clear();
    diffPaired.clear();
    for (const b of diffMarked) keeps(b, RUNTIME_PAINT_ATTRIBUTE.insBlock, null);
    diffMarked.clear();
  }
  const current = comparisonState.peek();
  // Publish after both the selection and its marked DOM have settled.
  comparisonState.set(
    Object.freeze({
      on,
      base: on ? base : current.base,
      pendingBase,
      changes: on ? changes : NO_CHANGES,
      opened: null,
    }),
  );
}

// The one way a comparison starts, from a row's Compare, from the return notice's Show
// changes (host/since-seen.js), or from an activation putting back the one it dropped. It states a base rather than toggling
// one — the toggle is each press's own reading of it. Everything touching the live page
// happens in one synchronous stretch after `loadBase`: presses can ask for a comparison
// faster than one arrives, and interrupting the prior fiber aborts its fetches and cancels
// its rendering hold immediately.
export function showComparison(base: ComparisonBase) {
  // Claim the shared page-mode slot before starting the comparison so any other page
  // mode exits and open views yield (`dom/page-modes.js`).
  enterPageMode("comparison", () => endComparison({ spoken: false }));
  // Selection is immediate even though its result needs two documents. Clear the prior
  // marks, move the menu's checked state to the requested base, and expose the wait as
  // busy. A fast walk then never leaves the last completed base highlighted under focus
  // on a different row. One presentation says both, so the picker never passes through
  // an unlit state it is about to leave.
  setDiff(false, null, base);
  const clearComparison = () =>
    Effect.sync(() => {
      const current = comparisonState.peek();
      if (current.pendingBase !== null)
        comparisonState.set(Object.freeze({ ...current, pendingBase: null }));
      leavePageMode("comparison");
    });
  comparisonHandle.run(
    Effect.scoped(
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
          currentVersionSource(),
        );
        commitDiff(diff);
        setDiff(true, base, null, diff.changes);
        return diff.changes.length;
      }),
    ).pipe(
      Effect.tap((n) =>
        Effect.sync(() => {
          // A notice about the comparison, which the page field's standing words say as it
          // starts ("5 changes since v2", panel/field-controller.ts, `standing`), so it shows where
          // they don't, as on the folded leaf, and while this comparison stands.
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
        clearComparison().pipe(
          Effect.andThen(
            Effect.sync(() =>
              getService(Errors).raiseError(`Couldn't load ${base.name}`),
            ),
          ),
        ),
      ),
      Effect.tapDefect(() => clearComparison()),
    ),
  );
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
          currentVersionSource(),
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

bindComparisonSelection({
  read: () => {
    const state = comparisonState.peek();
    return { base: state.pendingBase ?? (state.on ? state.base : null), on: state.on };
  },
  atom: comparisonSelectionAtom,
});

const underSource = (
  node: SourceElement | undefined,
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
  const hasNode = (el: Element) =>
    underSource(el.lfSourceNode as SourceElement | undefined, src, parents, true);
  return changes.flatMap((change) => {
    if (!change.blocks.length) {
      const holder = gapHolder(change);
      return underSource(
        holder?.lfSourceNode as SourceElement | undefined,
        src,
        parents,
        false,
      )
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
  refreshThread,
  midComposition,
  hasPending,
  readAndApply,
  syncLayout,
  patchLocations,
  captureObligationCurrentLocation,
  restoreObligationCurrentLocation,
  // The chrome's Versions, which `g V` opens or puts away (panel/floating-panel.js, `doors`).
  versions,
}: {
  initialDocument: NonNullable<ReturnType<typeof takeInitialDocument>>;
  openThread: Parameters<typeof replyDestination>[1];
  refreshThread: () => unknown;
  midComposition: (
    retains?: (node: Element | null | undefined) => boolean,
  ) => boolean | undefined;
  hasPending: (get: AtomRead) => boolean;
  readAndApply: () => unknown;
  syncLayout: () => unknown;
  patchLocations: readonly LocationKeeper[];
  captureObligationCurrentLocation: () => string | null;
  restoreObligationCurrentLocation: (currentLocation: string | null) => void;
  versions: { press: () => void; shows: (get: AtomRead) => boolean; scope: Scope };
}) {
  bindVersionsShown(versions.shows);
  let {
    authoredHeadNodes,
    authoredHtmlAttributes,
    authoredBodyAttributes,
    source: authoredSource,
  } = initialDocument;
  // The delivery root removed when comparing this revision with the next.
  let authoredRoot = layerRoot(document);
  const seenAssetRoots: string[] = authoredRoot ? [authoredRoot] : [];
  // The revision a revision's reload lands at; a reload into another runtime lands this
  // one's.
  let reloadRevision: number | null = null;
  let cancelReloadWait: (() => void) | null = null;

  const continuity = createVersionContinuity({
    openThread,
    refreshThread,
    captureObligationCurrentLocation,
    restoreObligationCurrentLocation,
    getAuthoredSource: () => authoredSource,
    getReloadRevision: () => reloadRevision,
    selectedBase: () => readAtom(selectedBaseAtom),
    setPendingComparison: (base) => setDiff(false, null, base),
    showComparison,
  });

  // g V names the versions, and what each one changed: the chrome's Versions, which the
  // press opens or puts away, as its menu row does.
  const PICKER = {
    id: "version.open",
    ready: savedReadingSettled,
    keys: ["Shift+v"],
    title: (get: AtomRead) => (versions.shows(get) ? "close Versions" : "Versions"),
    run: () => versions.press(),
    opens: () => versions.scope,
    // The same predicate the menu's Escape stands on, so the key cannot open a layer the
    // way out is not live over. The walk being empty is the menu's business, not this key's.
    when: versionsOffered,
  };

  // A stamped version is historical and always pins. The active working document owns
  // the live root, whether or not that revision has already received a stamp.
  let forceActivation = false;
  const goVersion = (version: number) => {
    if (version === runtime.currentStamp) return;
    const target = stamped(version);
    if (!target) return;
    const url = new URL(target.url, location.href);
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
  function activateRevision(
    doc: Document,
    target: ServedRevision,
    incomingNodes: readonly SourceNode[],
  ) {
    const currentIntent = retainUserIntent();
    const view = continuity.captureView();
    const restoreLocations = patchLocations
      .map((keep) => keep())
      .filter((restore) => restore !== null);
    const editingContinuity = continuity.captureEditingContinuity();
    const comparedFrom = readAtom(selectedBaseAtom);
    if (comparedFrom !== null) setDiff(false);
    const live = pageDocument();
    const outgoing = authoredSource;
    const outgoingNodes = readPageSource(readAtom);
    const source = pageDocument(doc);
    const carry = captureCarry(live, outgoing);
    const typed = captureTyped(live);
    const restoreSelection = keepSelectionAcross();
    const arrivingRoot = layerRoot(doc);
    if (authoredRoot && !seenAssetRoots.includes(authoredRoot))
      seenAssetRoots.push(authoredRoot);
    const plan = planRevision(incomingNodes, {
      held: authoredRoot,
      arriving: arrivingRoot,
      pageRoot: PAGE_ROOT,
      priorRoots: seenAssetRoots,
    });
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
      draw: async () => {
        dropRevisionDocument(target.revision);
        drawDescriptors(sourceDescriptors);
        authoredHtmlAttributes = replaceAuthoredAttributes(
          document.documentElement,
          doc.documentElement,
          authoredHtmlAttributes,
        );
        authoredBodyAttributes = replaceAuthoredAttributes(
          document.body,
          source,
          authoredBodyAttributes,
        );
        keeps(
          document.documentElement,
          "data-lf-layout",
          doc.documentElement.getAttribute("data-lf-layout"),
        );
        authoredHeadNodes = activateHead(doc, target, authoredHeadNodes);
        const region = attachApplicationPresentation("document:revision");
        try {
          const ticket = region.present();
          documentRuntime.registry.set(pageSourceAtom, plan.nodes);
          await afterDraw(() => {});
          ticket.resolve(undefined);
          await ticket.ready;
          void presentDocument();
        } finally {
          region.disconnect();
        }
        restoreSelection();
        restoreCarryScroll = restoreCarry(
          carry.records,
          carry.held,
          currentIntent.handoff,
        );
        // Words the user typed that the revision leaves in no control, where they typed
        // them or where their field's id names now, join the page's own draft, once
        // (records/carry.js, the header).
        const displaced = typed.flatMap(([node, words]) => {
          const now = node.isConnected
            ? node
            : words.id === undefined
              ? null
              : elementById(words.id, pageDocument());
          return keepTyped(words.words, now, node) ? [] : [words];
        });
        keepOnPage(inputs.wordsOf(displaced));
        pruneScopedElements();
        authoredSource = source;
        authoredRoot = arrivingRoot;
      },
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
          if (comparedFrom !== null) showComparison(comparedFrom);
          const widgets = readApplication().effective.widgets;
          const outgoingSource = paintedSource(outgoingNodes, widgets);
          const current = paintedSource(readPageSource(readAtom), widgets);
          for (const block of changedSince(outgoingSource, current).changed)
            backgroundFlash(block);
          getService(Notifications).notice(`Updated to ${target.label}`, {
            background: true,
          });
          getService(Notifications).gesture("version");
        }),
    };
  }

  // The move a state asks of the live root, prepared ahead of the commit that makes it.
  // Null where there is nothing to follow — no newer revision, or a document that failed
  // to load, which is reported; the commit's own render then lights the chip as the way
  // to try again. A new layer generation arrives here as a revision whose executable
  // changed, since the server answers this tab in its revision's layer (http.py,
  // `_named_layer`); only one this Leaf can no longer admit input against is refused
  // instead, and the refusal's probe of the document source reloads it at once
  // (transport/layer-client.js, `sourceMovedOn`).
  // Whether the move happens now is asked at the commit: an unresolved delivery or
  // `midComposition` defers it, unless the chip was pressed (goActive)
  // — the one override, spent by the install it forced or by a load that failed, after
  // which the lit chip asks for a new press.
  async function prepareActivation(state: ServedReading) {
    const target = state.active;
    if (
      !LIVE_ROOT ||
      !target ||
      runtime.currentRevision === null ||
      target.revision <= runtime.currentRevision
    ) {
      cancelReloadWait?.();
      cancelReloadWait = null;
      return null;
    }
    const activates = (retains: Parameters<typeof midComposition>[0] = undefined) =>
      runtime.currentRevision !== null &&
      target.revision > runtime.currentRevision &&
      !hasPending(readAtom) &&
      (!midComposition(retains) || forceActivation);
    // The revision either install leaves this document showing. State application reads
    // it to judge the answer before the install edits anything, and adopts the answer
    // against it afterwards, so the document's revision and the state that speaks for it
    // become current in one reading.
    if (!servedExecutable || target.executable !== servedExecutable)
      return {
        revision: target.revision,
        activates: () => {
          const ready = activates() && (forceActivation || !isTyping());
          if (
            !ready &&
            !forceActivation &&
            isTyping() &&
            runtime.currentRevision !== null &&
            target.revision > runtime.currentRevision &&
            !cancelReloadWait
          ) {
            cancelReloadWait = whenNotTyping(() => {
              cancelReloadWait = null;
              if (!runtime.showsActive) readAndApply();
            });
          }
          return ready;
        },
        install: () => {
          cancelReloadWait?.();
          cancelReloadWait = null;
          return reloadInto(target)();
        },
      };
    let doc: Document;
    let source: HTMLElement;
    let incomingNodes: readonly SourceNode[];
    const outgoingNodes = readPageSource(readAtom);
    try {
      doc = await revisionDocument(target);
      source = pageDocument(doc);
      // Await semantic dependencies (Markdown / shadow rules) needed to construct Source,
      // then warm declared widget modules fire-and-forget (`Component.lazy` settles each
      // widget inside its own Seat and isolates per-widget failures beside authored markup).
      await loadWidgetDependencies(source);
      warmWidgetModules(source);
      incomingNodes = buildPageSource(source);
    } catch (error) {
      forceActivation = false;
      getService(LayerClient).reportPageError(
        error,
        `revision ${target.revision} failed to load`,
      );
      return null;
    }
    return {
      revision: target.revision,
      activates: () =>
        activates(
          (node) =>
            readAtom(selectedBaseAtom) === null &&
            retains(outgoingNodes, incomingNodes, node, {
              held: authoredRoot,
              arriving: layerRoot(doc),
              pageRoot: PAGE_ROOT,
              priorRoots: seenAssetRoots,
            }),
        ),
      install: () => {
        cancelReloadWait?.();
        cancelReloadWait = null;
        forceActivation = false;
        return activateRevision(doc, target, incomingNodes);
      },
    };
  }

  // Changed executable identity requires a fresh document.
  const reloadInto = (target: ServedRevision) => () => {
    forceActivation = false;
    reloadRevision = target.revision;
    const marked = new URL(location.href);
    marked.searchParams.set(PRIVATE_REVISION_PARAM, String(target.revision));
    reloadAt(marked);
    // The new document owns the continuation. Keeping this activation pending
    // prevents the old realm from applying state while navigation commits.
    return new Promise<never>(() => {});
  };

  function mount() {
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
    });
    documentRuntime.registry.subscribe(versionsAtom, (model) => paintPicker(model), {
      immediate: true,
    });
  }

  return {
    PICKER,
    prepareActivation,
    installArrival: continuity.installArrival,
    captureControls: () => documentState(carriedAcross(pageDocument(), authoredSource)),
    mount,
  };
}
