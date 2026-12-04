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
 * `features/version-patch.js` owns authored baselines and DOM patch retention rules,
 * and `features/version-continuity.js` owns reading/editing continuity and reload
 * handoff.
 *
 * `changeCard` / `toggleChangeCard` open what a change replaced on request.
 * `changesSince` counts a comparison's changes without marking them.
 * `comparisonBaseAtom` names the current base. `comparisonChanges(owner)` selects the
 * changes inside `owner` from the same comparison reading. Its signal advances after
 * the marked DOM and comparison selection have changed together; a pending picker
 * choice stays separate from that committed reading.
 *
 * Executable identity (`revision_artifact.py`) selects the install. An unchanged layer
 * generation, page declarations, module graph and script elements permit an in-place
 * patch; changed executable inputs require a fresh document. Prose, styles, and media
 * can change without reloading.
 *
 * Composition defers a reload or a patch that would discard an active native editor
 * or change a selected passage/comment's complete authored anchor scope. A forced fresh-
 * document reload also defers while the user is focused in a text input or composer, or
 * composing with an IME, and triggers once focus leaves (`dom/focus.js`, `whenNotTyping`).
 * Runtime chrome stays outside the authored patch and follows its own editor
 * continuation. Unresolved delivery defers either install.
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
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { holdRendering } from "../base/rendering.js";
import { createStateAtom, readAtom, type AtomRead } from "../base/state-atom.js";
import { SourcePairs, patchRetains, patchTree } from "../dom/dom-children.js";
import { isTyping, whenNotTyping } from "../dom/focus.js";
import { savedReadingSettled } from "../dom/keyboard/bindings.js";
import type { Scope } from "../dom/keyboard/bindings.js";
import { pruneScopedElements } from "../dom/keyboard/scopes.js";
import { backgroundFlash } from "../dom/motion.js";
import { enterPageMode, leavePageMode } from "../dom/page-modes.js";
import { retainUserIntent } from "../dom/user-intent.js";
import type { UserIntent } from "../dom/user-intent.js";
import { keeps } from "../lib/keeps.js";
import { under } from "../lib/shadow-tree.js";
import { counted } from "../lib/words.js";
import { settleDocumentLayout } from "../readings/content-layout.js";
import { authored, leafSurface, pageDocument } from "../readings/passages.js";
import { captureCarry, restoreCarry } from "../records/carry.js";
import { reloadAt } from "../records/history.js";
import { formatDeclaredMarkdown } from "../records/page-markdown.js";
import {
  rememberAuthoredParents,
  stageAuthoredStates,
} from "../records/projection/authored.js";
import type { replyDestination } from "../records/thread/focus.js";
import {
  bindWidgetDescriptors,
  stageWidgetDescriptors,
} from "../records/widget-descriptors.js";
import {
  patchDocument,
  preloadWidgets,
  rememberPassageParts,
} from "../records/widget-loader.js";
import {
  LIVE_ROOT,
  PAGE_ROOT,
  layerRoot,
  runtime,
  runtimeAtoms,
} from "../state/context.js";
import { servedExecutable } from "../state/document-identity.js";
import { documentChangesAtom, readApplication } from "../state/semantic-state.js";
import { raiseError } from "../transport/errors.js";
import { reportPageError } from "../transport/layer-client.js";
import { gesture, notice } from "../transport/notifications.js";
import {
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
  activateHead,
  captureInitialDocument,
  dropRevisionDocument,
  elementsWithin,
  pairSources,
  patchRules,
  replaceAuthoredAttributes,
  revisionDocument,
  upgraded,
} from "./version-patch.js";
import type { InitialDocument } from "./version-patch.js";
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

let initialDocument: InitialDocument | null = captureInitialDocument();

// Boot lends this same captured source and its original node pairs to typed
// capture, then transfers ownership to the version controller.
export function takeInitialDocument() {
  if (!initialDocument)
    throw new Error("The initial document capture has already been transferred");
  const captured = initialDocument;
  initialDocument = null;
  return captured;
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
// The comparison request that owns the page. Every request takes the next number and every
// stop takes one too, so a base whose document lands after the user has moved on is
// dropped rather than painted over the base they are on now. Reachable because each
// press of Compare is one fetch, and the presses come faster than the network.
let diffRequest = 0;

// This version's source and the live node each of its nodes stands for, as the
// controller holds them.
let versionSource: () => { source: Element | null; pairs: SourcePairs } | null = () =>
  null;
const currentVersionSource = (): VersionSource => {
  const version = versionSource();
  if (!version?.source)
    throw new Error("The displayed revision has no authored source");
  return { source: version.source, pairs: version.pairs };
};

// The live elements this version's source wrote: whether the page or Leaf put an
// element there is this, not whether a module marked the words it fills it with.
export function servedElements() {
  const served = new Set<Element>();
  const version = versionSource();
  if (!version?.source) return served;
  const { source, pairs } = version;
  for (const node of [source, ...source.querySelectorAll("*")]) {
    const live = pairs.get(node);
    if (live) served.add(live);
  }
  return served;
}

// Put a comparison's reading on the page, which `setDiff(false)` cleared before it.
function commitDiff({ marked, paired, words }: ReturnType<typeof diffWith>) {
  for (const block of marked) {
    block.classList.add("lf-ins-block");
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

/** The change whose card stands open, or null. */
export const openedChange = (get: AtomRead) => {
  const state = get(comparisonState.atom);
  return state.on ? state.opened : null;
};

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

// In-flight preparation hold for `showComparison`, so async comparison marks (like tab
// diff chips) land as part of the gesture that asked for them (`base/rendering.js`,
// `holdRendering`), and a stop or newer comparison cancels any prior hold immediately.
let diffHold: ReturnType<typeof holdRendering> | null = null;
function releaseDiffHold(phase: "settle" | "cancel") {
  const hold = diffHold;
  diffHold = null;
  hold?.(phase);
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
    diffRequest++; // a stop outranks a comparison still on its way
    releaseDiffHold("cancel");
    if (pendingBase === null) leavePageMode("comparison");
    diffWordsOf.clear();
    diffPaired.clear();
    for (const b of diffMarked) b.classList.remove("lf-ins-block");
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
// happens in one synchronous stretch after the single await: presses can ask for a
// comparison faster than one arrives, and a marking pass that could interleave with the
// next one's would leave two bases' marks in place under a picker naming one of them.
export async function showComparison(base: ComparisonBase) {
  // Claim the shared page-mode slot before starting the comparison so any other page
  // mode exits and open views yield (`dom/page-modes.js`).
  enterPageMode("comparison", () => endComparison({ spoken: false }));
  // Selection is immediate even though its result needs two documents. Clear the prior
  // marks, move the menu's checked state to the requested base, and expose the wait as
  // busy. A fast walk then never leaves the last completed base highlighted under focus
  // on a different row. One presentation says both, so the picker never passes through
  // an unlit state it is about to leave.
  setDiff(false, null, base);
  const mine = ++diffRequest;
  const wanted = () => mine === diffRequest;
  const hold = holdRendering();
  diffHold = hold;
  let loaded;
  try {
    loaded = await loadBase(base, wanted);
  } catch {
    if (wanted()) {
      const current = comparisonState.peek();
      if (current.pendingBase !== null)
        comparisonState.set(Object.freeze({ ...current, pendingBase: null }));
      leavePageMode("comparison");
      raiseError(`Couldn't load ${base.name}`);
    }
    if (diffHold === hold) releaseDiffHold("cancel");
    else hold("cancel");
    return;
  }
  if (!loaded || !wanted()) {
    if (diffHold === hold) releaseDiffHold("cancel");
    else hold("cancel");
    return;
  }
  const diff = diffWith(
    loaded.doc,
    loaded.baseAuthored,
    loaded.baseDocument,
    currentVersionSource(),
  );
  commitDiff(diff);
  setDiff(true, base, null, diff.changes);
  if (diffHold === hold) releaseDiffHold("settle");
  else hold("settle");
  // A notice about the comparison, which the page field's standing words say as it
  // starts ("5 changes since v2", panel/field-controller.ts, `standing`), so it shows where
  // they don't, as on the folded leaf, and while this comparison stands.
  const n = diff.changes.length;
  notice(
    n ? `${counted(n, "change")} since ${base.name}` : `No changes since ${base.name}`,
    { about: "comparison", stands: (get) => get(comparisonBaseAtom) === base },
  );
}

/** How many changes a comparison with `base` would mark, read without marking any, for
 * the revision being read when the count is in; null once `wanted` says it is moot. */
export async function changesSince(base: ComparisonBase, wanted: () => boolean) {
  while (wanted()) {
    const revision = runtime.currentRevision;
    const current = () => wanted() && runtime.currentRevision === revision;
    const loaded = await loadBase(base, current);
    if (loaded && current())
      return diffWith(
        loaded.doc,
        loaded.baseAuthored,
        loaded.baseDocument,
        currentVersionSource(),
      ).changes.length;
  }
  return null;
}

// A press that ends a comparison says so, as `g H` does when it hides annotations, so a
// screen reader hears the marks go rather than keeping the comparison's count; the page
// field's standing words go with it, so it shows where they don't.
export const endComparison = ({ spoken = true }: { spoken?: boolean } = {}) => {
  if (readAtom(selectedBaseAtom) === null) return;
  setDiff(false);
  if (spoken)
    notice("Changes hidden", {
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
    const state = comparisonState.read();
    return { base: state.pendingBase ?? (state.on ? state.base : null), on: state.on };
  },
  atom: comparisonSelectionAtom,
});

/** The changes the comparison marks (`changeRuns`), in page order; under `owner`, each
 * change with blocks inside it, holding only those, and each one that only took blocks
 * out whose gap stands inside it. */
export function comparisonChanges(owner: Element | null = null): readonly Change[] {
  const state = comparisonState.read();
  return changesUnder(state.on ? state.changes : NO_CHANGES, owner);
}
/** The same changes as a reader that takes `get` reads them (widget-api.js,
 * `comparisonChanges`): it follows the comparison's changes and, under `owner`, the page
 * as it is presented (`presentDocument`), which says where each block stands. */
export function comparisonChangesWith(
  get: AtomRead,
  owner: Element | null = null,
): readonly Change[] {
  if (owner) get(documentChangesAtom);
  return changesUnder(get(comparisonChangesAtom), owner);
}
function changesUnder(changes: readonly Change[], owner: Element | null) {
  if (!owner) return changes;
  const inside = (node: Element) => node !== owner && under(node, owner);
  return changes.flatMap((change) => {
    if (!change.blocks.length) return under(gapHolder(change), owner) ? [change] : [];
    const blocks = change.blocks.filter(inside);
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
  hasPending: () => boolean;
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
    source: authoredSource,
  } = initialDocument;
  // Every revision pairs its own source here; a superseded source's pairs leave with it.
  const sourcePairs = initialDocument.pairs;
  versionSource = () => ({ source: authoredSource, pairs: sourcePairs });
  // The delivery root removed when comparing this revision with the next.
  let authoredRoot = layerRoot(document);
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

  async function activateRevision(doc: Document, target: ServedRevision) {
    const currentIntent = retainUserIntent();
    const view = continuity.captureView();
    const restoreLocations = patchLocations
      .map((keep) => keep())
      .filter((restore) => restore !== null);
    const editingContinuity = continuity.captureEditingContinuity();
    // A pending selection counts too: cancel its old-document request before the
    // authored page changes, then restore that base against the arriving revision.
    const comparedFrom = readAtom(selectedBaseAtom);
    if (comparedFrom !== null) setDiff(false);
    const live = pageDocument();
    const outgoing = authoredSource;
    // Capture before replacing nodes, using the outgoing source as the baseline.
    const source = pageDocument(doc);
    const carry = captureCarry(live, outgoing);
    const arrivingRoot = layerRoot(doc);
    const rules = patchRules(doc, { authoredRoot, sourcePairs });
    dropRevisionDocument(target.revision);

    // A node with nothing over it is inside a template's content fragment, where a page
    // may hold authored markup and `elementOver` has no element to answer with. Nothing
    // there is the runtime's.
    const isAuthored = authored(live);
    const generated = (node: Node) =>
      (node.nodeType === Node.ELEMENT_NODE || node.parentElement !== null) &&
      (Boolean(leafSurface(node)) || !isAuthored(node));
    // Step 5 of the startup order, for the markup this revision brings: read while it is
    // still what its author wrote, because connecting a widget is what hands its children
    // to a controller. The nodes read here are the nodes that end up in the page, and the
    // roots among them are what the install dresses.
    const arrived: Element[] = [];
    const arrivedDescriptors = new Map();
    const prior = readApplication().document;
    // The arriving revision's source is the complete page baseline. Capture it before
    // insertion can connect a custom element and turn authored input into presentation.
    rememberAuthoredParents(source);
    const sourceAuthored = stageAuthoredStates(source);
    const sourceDescriptors = stageWidgetDescriptors(source, {
      kind: "page",
      revision: target.revision,
    });
    // Elements whose attributes the patch rewrote in place. What a dressing pass reads
    // off an attribute — a word an element says, the language of a code block — is
    // owed again, and these are the roots the install dresses beside the arrivals.
    const touched: Element[] = [];
    const arrive = (node: Node, parent: Node) => {
      const arriving = document.importNode(node, true);
      pairSources(node, arriving, sourcePairs);
      if (arriving instanceof Element) {
        rememberPassageParts(arriving);
        // Keep authored parentage for later passage readings. Widget identity was
        // already captured from the complete incoming source, where every enclosing
        // owner is present; copied arrivals bind that same reading before connection.
        rememberAuthoredParents(
          arriving,
          parent instanceof Element ? parent : parent.parentElement,
        );
        const bindings = [];
        for (const element of [arriving, ...arriving.querySelectorAll("[id]")]) {
          const descriptor = sourceDescriptors.descriptors.get(element.id);
          if (!descriptor) continue;
          bindings.push({ element, descriptor });
          arrivedDescriptors.set(element.id, descriptor);
        }
        // Bind the actual arrival before insertion can synchronously connect its
        // custom element. The publisher still holds the outgoing document until the
        // patch and matching server reading are admitted together, so this descriptor
        // cannot borrow the old widget's semantic state during preparation.
        bindWidgetDescriptors(bindings);
        formatDeclaredMarkdown(arriving);
        arrived.push(arriving);
      }
      return arriving;
    };

    const { restoreCarryScroll } = await patchDocument(live, () => {
      authoredHtmlAttributes = replaceAuthoredAttributes(
        document.documentElement,
        doc.documentElement,
        authoredHtmlAttributes,
      );
      // Delivery states each revision's page Layout on its root, where the Layout reads
      // its body's geometry, so the arriving revision's comes across with it.
      keeps(
        document.documentElement,
        "data-lf-layout",
        doc.documentElement.getAttribute("data-lf-layout"),
      );
      authoredHeadNodes = activateHead(doc, target, authoredHeadNodes);
      // The patch pairs what it walks into, and what it is handed stands outside that
      // walk: `body` is the one node whose pairing has to be stated rather than found,
      // and the revision after this one is the patch that reads it.
      sourcePairs.set(source, live);
      patchTree(outgoing, source, {
        ...rules,
        arrive,
        generated,
        touched: (element) => touched.push(element),
      });
      const restoreCarryScroll = restoreCarry(
        carry.records,
        carry.held,
        currentIntent.handoff,
      );
      pruneScopedElements();
      // The roots the install dresses, and the widgets among the arrivals whose
      // rendering and preparation it waits for: what this patch brought, and only that.
      return {
        restoreCarryScroll,
        roots: [...arrived, ...touched],
        widgets: arrived
          .flatMap((root) => [root, ...elementsWithin(root)])
          .filter((element) => upgraded(element) && element.id)
          .map((element) => element.id),
      };
    });
    authoredSource = source;
    authoredRoot = arrivingRoot;
    const nextAuthored = new Map(
      [...prior.authored].filter(
        ([id]) => prior.descriptors.get(id)?.document.kind === "thread",
      ),
    );
    for (const [id, value] of sourceAuthored) nextAuthored.set(id, value);
    // The incoming source owns page order. Retained controllers keep the descriptor
    // identity captured with their live node; new or rewritten nodes use the incoming
    // source's capture. Thread documents follow the page in log order.
    const descriptors = new Map();
    for (const [id, incoming] of sourceDescriptors.descriptors)
      descriptors.set(
        id,
        arrivedDescriptors.get(id) ?? prior.descriptors.get(id) ?? incoming,
      );
    for (const [id, descriptor] of prior.descriptors)
      if (descriptor.document.kind === "thread") descriptors.set(id, descriptor);
    return {
      document: {
        ...prior,
        revision: target.revision,
        stamp: target.version ?? null,
        authored: nextAuthored,
        descriptors,
      },
      // The incoming publication opens recovered editors. State application alone
      // adopts this capture and proves that epoch before returning mechanical places.
      // This continuation never enters the semantic document snapshot.
      land: () =>
        continuity.landContinuity(async () => {
          // A revision ends every hold, whether or not the reader's intent lets the
          // view be restored: its own handoff places the reader.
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
          // Each block the revision changed takes a newly arrived message's tint,
          // which paints and moves nothing.
          const widgets = readApplication().effective.widgets;
          const outgoingSource = paintedSource(outgoing, widgets);
          const current = paintedSource(authoredSource, widgets);
          for (const block of changedSince(outgoingSource, current, sourcePairs)
            .changed)
            backgroundFlash(block);
          notice(`Updated to ${target.label}`, { background: true });
          gesture("version");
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
      !hasPending() &&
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
    let doc;
    let source;
    const outgoing = authoredSource;
    try {
      doc = await revisionDocument(target);
      source = pageDocument(doc);
      // Step 6 of the startup order, on the same background stretch as the document
      // itself: this revision may carry a tag the current document never held, and
      // insertion is where its element is constructed. Asked for here so the install
      // spends nothing on a fetch while the user is looking at the page. Inside this
      // try, because the loader keeps a rejected import: one 404 on a module an arriving
      // revision introduces would otherwise reject every later state read for good.
      await preloadWidgets(source);
    } catch (error) {
      forceActivation = false;
      reportPageError(error, `revision ${target.revision} failed to load`);
      return null;
    }
    return {
      revision: target.revision,
      activates: () =>
        activates(
          (node) =>
            // Installation turns a selected comparison off and back on, and its marks
            // can own the comment’s rendered subject independently of the authored patch.
            readAtom(selectedBaseAtom) === null &&
            patchRetains(
              outgoing,
              source,
              node,
              patchRules(doc, { authoredRoot, sourcePairs }),
            ),
        ),
      install: () => {
        cancelReloadWait?.();
        cancelReloadWait = null;
        forceActivation = false;
        return activateRevision(doc, target);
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
    mount,
  };
}
