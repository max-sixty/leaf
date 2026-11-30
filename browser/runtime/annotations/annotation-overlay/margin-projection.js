/* Overlay annotation clusters and contextual Thread cards.

   The application supplies the neutral annotation inventory and its live target/action
   directory. This renderer selects clusters and controls from those readings; it does
   not gather Threads, the On lists, workflows or contributed actions. Shared contribution
   controls retain native entries across page and Thread seats. This renderer's
   Lit view owns direct/disclosed child order; margin-layout.js owns rail/pin posture,
   lanes and packing. Page Map consumes the inventory independently of this renderer.

   Keyboard and pointer expansion share one state. Focus arrival through Tab unfolds a
   compact cluster, Left and Right walk it, and Escape folds only the layer that gesture
   opened. A pin the layout found no room for stands folded to its toggle
   (`standsFolded`, features/margin-model.js's `canFold`), and the same state opens it. Page Map
   and Go-to arrivals activate the exact visible control; they do not choose another
   action for the user.

   thread-preview.js owns the contextual card and its selected conversation's
   lifetime. The margin supplies its anchor control and manages cluster disclosure.
   A card accompanies the page target the user arrives at (records/current-target.js,
   `arrivalOf`), an obligation included: `m` lands
   on an obligation and its discussion opens beside it, clear of its options. Keeping the card
   shut while the user works an obligation was tried and rejected, since the user walks to an
   obligation to read its discussion with it. followCurrentLocation and the
   shared keyboard ladder decide when that relationship ends. It is margin chrome:
   target, cluster and card are one place. Being elsewhere on the page, releasing the target,
   or pressing outside that place dismisses it. Escape inside closes it beside the target;
   Send keeps focus on its thread. The card shows
   the threads of the innermost target holding the user's place that has any (its own,
   else an enclosing one's), never those of a target inside it: a thread on an obligation's
   options shows from the options, not from the obligation (`threadEntryAt`).

   The card is a wide window's surface: it stands only on a window with room for the
   rail (readings/content-layout.js, `windowHoldsRail`), whether or not this page's Layout stands
   one there, and only while the user hasn't chosen the floating panel for threads
   (records/thread/threads-in-panel.js), but for a route to the card itself, as Back to an entry
   the user read a card in is (records/thread/destination.js, `reader: "card"`). Where it can't
   stand no card opens (`showPreview`) and
   nothing accompanies a target, so under that choice an arrival opens no thread by
   itself, as on a phone; every route to a thread, a press on its marker included,
   opens it where a thread the page draws no view of opens (records/thread/destination.js): the
   floating panel. On a window with no room for the rail, the panel holds a whole thread
   full-width from the window's foot, its passage quoted at its head and Show on page
   taking the user to the passage itself. A card open as a narrowing window loses the
   rail goes there too (`yieldPreview`), and a widening one gives the thread back to a
   card under the cards choice (destination.js, `returnToPage`). The user chose this
   over a card
   placed for a narrow window, which stands under or over its words in from the window's
   edge, over a strip of cut-off words and often over the passage itself, and needs
   placement rules of its own. Its cost is that the panel covers most of a phone's
   window, so the passage shows there only in the quote and in the strip above the
   panel, where a route that travels brings it (records/thread/destination.js), until Show on
   page.

   Each frozen cluster model names controls by contribution and entry identity. The Lit view
   retains their native nodes, so a state refresh cannot cancel a held pointer or move focus.
   A print-media render is deferred until screen media returns because print removes the
   injected controls and cannot supply their geometry.

   This owner holds margin geometry and disclosure. The application's annotation
   pass owns refresh, clocks, contribution updates and print deferral; local geometry
   gestures request that same pass. Mount binds the overlay's mechanical lifecycle. */

import { createThreadPreview } from "./thread-preview.js";
import { onPageModeEnter } from "../../dom/page-modes.js";
import { windowHoldsRail } from "../../readings/content-layout.js";
import { threadsInPanel } from "../../records/thread/threads-in-panel.js";

import { signal } from "/vendor/signals-core.js";
import { tick } from "../../state/version-signal.js";
import { afterScript } from "../../base/rendering.js";
import { cancelRender, nextRender } from "../../lib/frame-pass.js";
import { spokenSubject } from "../../base/contribution-model.js";
import {
  closedFaceOver,
  layoutMarginRows,
  marginColumn,
  mountMarginLayer,
  paintedBox,
  registerMarginRow,
  standsFolded,
  standsWithheld,
  unregisterMarginRow,
} from "./margin-layout.js";

import {
  contributionEntry,
  contributionEntryRecord,
  contributionEntrySource,
  presentContributionEntry,
  activateContributionControl as activateSharedContribution,
  syncContributionSelection,
} from "../../features/contribution-controls.js";
import {
  entryEngaged,
  focusedOfferOf,
  choosePrimary,
  readingKey,
  readingChoices,
  primaryReading,
  threadReading,
  marginEntry,
  entryHasMarginHost,
  optionsOffered,
  canFold,
  markerFace,
  readingFace,
  readingLabel,
  readingState,
  readingBehavior,
  awaitingUser,
  unreadIn,
  readingContext,
  spokenContext,
  clusterProjection,
} from "../../features/margin-model.js";

import { move } from "../../dom/dom-move.js";

import {
  declareRelease,
  focusDestination,
  focusElement,
  handBack,
  holdFocus,
  layerLanding,
  letGo,
  onPressAway,
  onCurrentLocation,
  pressLed,
  focused,
  closeLayer,
  currentLocationIn,
} from "../../dom/focus.js";
import { focusByKey, focusKey } from "../../records/carry.js";
import { rove } from "../../lib/roving.js";

import { generatedElement, reveal as openFolds } from "../../dom/widget-elements.js";
import { el } from "../../lib/elements.js";
import { offerActionElement } from "../../lib/controls.js";
import { readingPlace } from "../../readings/resolved-target.js";
import { keeps, keepsHidden } from "../../lib/keeps.js";

import { cycledRow, nativePress } from "../../dom/keyboard/bindings.js";
import { rowWalk } from "../../records/walk-position.js";

import { readingRegionFor } from "../../readings/reading-regions.js";

import { keys, paintKeys } from "../../dom/keyboard/scopes.js";
import { pageRung, pageScope } from "../../dom/keyboard/register.js";
import {
  closedOver,
  nativeLayerHolding,
  renderedParent,
  skipped,
  renderedOrder,
  renderedUnder,
  under,
  closestAcross,
} from "../../lib/shadow-tree.js";

import { annotationsHidden, watchAnnotations } from "../annotation-layer.js";
import { repaint } from "../../dom/repaint.js";
import { chromeRoot, chromeForeground } from "../../base/chrome.js";
import { arrivalOf, declareSide } from "../../records/current-target.js";
import { drawnThreadId } from "../../records/thread/selectors.js";
import { standsIn, visualAt } from "../../readings/anchor-resolution.js";
import { paintTrace } from "../../readings/target-paint.js";
import { outlineChange } from "../../features/margin-bars.js";

import { threadNamed } from "../../records/thread/state.js";
import { draftPreview, threadPreview } from "../../records/thread/messages.js";
import { draftsReading } from "../../records/drafts.js";
import {
  carryingThreadPlace,
  currentLocationThreadId,
} from "../../records/thread/focus.js";

import { claimed } from "../../records/thread/surfaces.js";
import { releaseReplies } from "../../records/thread/replies.js";

import { createMarginClusterViews } from "./margin-cluster-view.js";
import { createWritingBeacon } from "./writing-beacon.js";

import { seenRect, shownWindow, watchRoom } from "../../dom/geometry.js";
import { alreadyShown } from "../../readings/landing-scroll.js";

import { agentName } from "../../state/semantic-state.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import { inChrome } from "../../base/ui-marks.js";
import { rowArrows } from "../../lib/keys.js";

/** @typedef {import("../../features/annotation-inventory.js").InventoryEntry} Entry
 * @typedef {import("../../features/margin-model.js").ReadingChoice} Choice
 * @typedef {import("../../features/margin-model.js").ThreadChoice} ThreadChoice
 * @typedef {import("../../features/margin-model.js").AnnotationItem} Item
 * @typedef {ReturnType<ReturnType<typeof createMarginClusterViews>["createPage"]>} Host
 * @typedef {HTMLElement & {lfEntry: Entry, lfChoice: Choice}} ReadingNode
 * @typedef {ReturnType<typeof clusterProjection<import("../../features/contributions.js").ContributionOffer>>} Projection
 * @typedef {ReturnType<ReturnType<typeof createThreadPreview>["selection"]>} PreviewSelection
 * @typedef {Parameters<typeof createThreadPreview>[0]} PreviewDependencies
 * @typedef {ReturnType<typeof createThreadPreview>["show"]} ShowPreview
 * @typedef {{focusedPrimary: boolean, focusedOption: boolean, focusedToggle: boolean, restore: ReturnType<typeof holdFocus>}} FocusReading
 */
/** @typedef {{kind: "entry", key: string | undefined, owner: string | null}
 * | {kind: "preview", key: import("../../records/carry.js").FocusKey | null}} SavedFocus
 * @typedef {{thread: string, accompanies: boolean}} SavedPreview
 * @typedef {{entry: string, preview: SavedPreview | null, focus: SavedFocus | null}} MarginLocation
 */
/** @import { PageMapCommands } from "../../features/annotation-inventory.js" */
/** @param {Omit<PreviewDependencies, "onClose"> & {
 * refreshInventory: ReturnType<typeof import("../../features/annotation-inventory.js").createAnnotationInventory>["collect"],
 * renderAnnotations: (() => void) & {refresh: () => void},
 * openPageThread: ReturnType<typeof import("../../records/thread/destination.js").createThreadDestinations>["openPageThread"],
 * returnToPage: ReturnType<typeof import("../../records/thread/destination.js").createThreadDestinations>["returnToPage"],
 * designModeActive: () => boolean, pointerModeActive: () => boolean,
 * leavePageMap: PageMapCommands["leavePageMap"], openPageMap: PageMapCommands["openPageMap"],
 * pageMapDialogContains: PageMapCommands["pageMapDialogContains"],
 * marksFor: ReturnType<typeof import("../anchor-paint.js").createAnchorPaint>["marksFor"]}} dependencies */
export function createMarginProjection({
  inventory,
  refreshInventory,
  renderAnnotations,
  openPageThread,
  returnToPage,
  designModeActive,
  pointerModeActive,
  leavePageMap,
  openPageMap,
  pageMapDialogContains,
  scrollThreadIntoView,
  renderMarginThread,
  placedAt,
  marksFor,
  scrollToElement,
  openInPanel,
}) {
  const {
    targetFor,
    entryPoint,
    entryPlace,
    entryPart,
    entryPassage,
    sourceItem,
    workflowReceipt,
    threadIdsAt,
    threadItem: marginThreadItem,
  } = inventory;
  const nav = el("nav", "lf-ui lf-margin-projection");
  // Every live page can gain an anchored comment, including one made entirely of prose.

  generatedElement(nav);
  nav.setAttribute("aria-label", "Page Map");
  // A group, not a toolbar: a toolbar is one tab stop walked across, while each entry
  // an open cluster shows takes Tab of its own and the markers walk up and down.
  const toolbar = el("div", "lf-margin-toolbar");
  toolbar.setAttribute("role", "group");
  toolbar.setAttribute(
    "aria-label",
    "Changes, threads, items on me, delivery status, and activity",
  );
  nav.append(toolbar);

  const card = createThreadPreview({
    inventory,
    renderMarginThread,
    placedAt,
    scrollThreadIntoView,
    scrollToElement,
    openPageThread,
    openInPanel,
    onClose: closedPreview,
  });
  // At the window's edge, toward a comment box holding the caret that a scroll carried away.
  createWritingBeacon();
  const preview = card.element;
  const previewOpen = card.isOpen;
  /** @type {Set<HTMLElement>} */
  let selectedReadingCarriers = new Set();
  /** @type {Map<string, ReadingNode>} */
  const readingMarginEntries = new Map();
  /** @type {Map<string, Host>} */
  const hosts = new Map();
  function* markerRows() {
    for (const host of hosts.values()) yield host.marker;
  }
  let optionsOrdinal = 0;
  /** @type {readonly Entry[]} */
  let pageInventory = [];
  // What each cluster was last drawn from: its entry, the same object while nothing in
  // it changes (features/annotation-inventory.js, `keptEntry`), and what else its projection and
  // its controls' words read. A cluster is drawn again only where one of them changed.
  /** @type {WeakMap<Host, {entry: Entry, expanded: string | boolean, forced: boolean, folded: boolean, agent: string}>} */
  const drawnFrom = new WeakMap();
  // Each marker's place in the walk, and how many markers it walks, from the last
  // render, which only a render changes. A marker another stands for while a closed box
  // hides its threads (`gatherFaces`) takes no place.
  /** @type {WeakMap<Host, number>} */
  const walkPlace = new WeakMap();
  let walkLength = 0;
  // Whether a row has changed since a render last asked: drawn, taken away, moved by a
  // layout pass, or shown or hidden with the annotation layer. What reads the rows as a
  // whole reads them again only then (`renderNow`).
  let rowsChanged = true;
  // Where a marker stands, as its name says while it holds focus (`markerName`): its place
  // among the markers and how far down the column its target stands, in whole percent,
  // or the box it stands by while a closed box hides its threads (`faceOf`). Any other
  // target in skipped content stands nowhere down the page, and asking would force that
  // content's style and layout (`skipped`). The target and the column
  // are both read as the window draws them, so a zoom or transform on the column scales
  // the two alike, and the read costs two boxes however much the column holds.
  /** @param {Host} host @returns {Place} */
  function spokenPlace(host) {
    const entry = host.lfEntry;
    const target = targetFor(entry);
    const face = faceOf(entry);
    const place = face ?? entryPlace(entry);
    const column = marginColumn().getBoundingClientRect();
    const position =
      target &&
      place &&
      (face || !skipped(target)) &&
      !readingRegionFor(target) &&
      column.height
        ? Math.round(
            ((place.getBoundingClientRect().top - column.top) / column.height) * 100,
          )
        : null;
    return { index: walkPlace.get(host) ?? 0, of: walkLength, position };
  }
  // A marker's name, with where it stands while focus is on it.
  /** @param {Host} host */
  const spokenName = (host) =>
    markerName(
      shownEntry(host),
      host.marker === focusedRow() ? spokenPlace(host) : null,
    );
  // Names a marker with where it stands while focus is on it, and leaves that out again
  // as focus leaves.
  /** @param {Host} host */
  function nameMarker(host) {
    keeps(host.marker, "aria-label", spokenName(host));
  }
  // The markers focus came to or left in this script, named once it ends, where focus
  // stands then: focus passing through a marker on its way elsewhere, as a dialog hands
  // it back to its opener before the dialog's choice moves it on, renames nothing.
  /** @type {Set<Host>} */
  const focusCrossed = new Set();
  function nameFocusCrossed() {
    for (const host of focusCrossed) if (host.isConnected) nameMarker(host);
    focusCrossed.clear();
  }
  /** @param {Host} host */
  function crossedByFocus(host) {
    focusCrossed.add(host);
    afterScript(nameFocusCrossed);
  }
  // Where the marker focus is on stands changes only with a layout pass after it: a row
  // joining, leaving or taking another place in the order asks for one
  // (margin-layout.js, `registerMarginRow`), as does a change in the page's size.
  function nameFocusedMarker() {
    const row = focusedRow();
    const host = row?.lfEntry && hosts.get(row.lfEntry.key);
    if (host?.marker === row) nameMarker(host);
  }

  let transferThreadFocus = false;
  const forcedInlineOptionsKey = () => {
    const selected = card.selection();
    return selected?.disclosed ? selected.entry.key : null;
  };
  /** @type {string | null} */
  let expandedOptionsKey = null;
  // Whether an entry's pin stands folded is the layout's answer (`standsFolded`); the
  // gesture that opens any options opens a folded one.
  /** @param {Entry} entry */
  const folded = (entry) => {
    const host = hosts.get(entry.key);
    return host ? standsFolded(host) : false;
  };
  // A layout pass that reads another face than the render gathered by (`gatherFaces`)
  // presents the clusters again once that pass has written, before the frame paints,
  // however many rows it changed.
  const refreshAfterPass = () => afterScript(renderAnnotations.refresh);
  // A pass that folds a row presents the clusters again on a microtask of its own,
  // once, however many rows it folded. A row the reading presents unfolded and an
  // immediate pass then folds is still presented twice in one task (#7500).
  let refoldQueued = false;
  const refreshAfterFold = () => {
    if (refoldQueued) return;
    refoldQueued = true;
    queueMicrotask(() => {
      refoldQueued = false;
      renderAnnotations.refresh();
    });
  };
  // An explicit mode can focus one contribution inside the target's existing cluster.
  // The rail then shows that owner's complete control set without spending margin entries on
  // readings in force or unrelated actions; Page Map still reads the whole entry.
  /** @type {string | null} */
  let expandedOptionsOwner = null;
  /** @type {Element | null} */
  let hoveredHost = null;
  // The control under the pointer in that cluster.
  /** @type {Element | null} */
  let hoveredControl = null;
  /** @type {Element | null} */
  let highlighted = null;
  /** @type {Element | null} */
  let highlightedSurface = null;
  let highlightFrame = 0;
  let rovingFrame = 0;
  // A native layer over the page (a modal, or a popover) or a contextual thread surface
  // temporarily owns focus without ending the document interaction beneath it. Preserve
  // that context so its commands remain true and its owning margin entry can receive
  // focus when the surface closes.
  /** @param {EventTarget | null} node */
  const inRetainedContext = (node) =>
    node instanceof Element &&
    (Boolean(nativeLayerHolding(node)) || under(node, preview));
  /** @param {Entry} entry @param {import("../../base/contribution-model.js").ContributionKind} kind */
  function readingMarginEntry(entry, kind) {
    const marker = hosts.get(entry.key)?.marker;
    if (marker && !marker.hidden && primaryReading(entry)?.kind === kind) return marker;
    const choice = readingChoices(entry).find((candidate) => candidate.kind === kind);
    return choice
      ? (readingMarginEntries.get(readingKey(entry, choice)) ?? null)
      : null;
  }
  /** @param {Entry} entry */
  const threadMarginEntry = (entry) => readingMarginEntry(entry, "comment");
  // A core reading can change between a disclosure and a status while retaining the
  // user's place, so it is a stable span rather than a button; ordinary contributed
  // commands remain native buttons. While it is a press, Enter and Space press it as
  // they would a button (role-button-press.js), and as a status nothing presses it.
  /** @param {string} className */
  const readingControl = (className) =>
    offerActionElement(document.createElement("span"), "entry", className);

  // The one writer over a reading's disclosure relation, settling `aria-controls` and
  // `aria-expanded` together because a control that says it opens something has to say
  // whether it is open. Two shapes reach it. A thread margin entry opens the local card.
  // Any other reading is
  // asked what it discloses, and a single item
  // that answers has named the node and said which way it stands — the Change reading's
  // inline text diff. An item answering nothing promises nothing, which is what leaves a
  // Change margin entry over a block the comparison cannot align for the plain travel it
  // always was.
  /** @param {Element} control @param {Choice | null | undefined} choice */
  function syncReadingRelation(control, choice) {
    if (choice?.kind === "comment") {
      keeps(control, "aria-controls", preview.id);
      keeps(control, "aria-expanded", card.selection()?.control === control);
      return;
    }
    const disclosed =
      choice?.items.length === 1 ? sourceItem(choice.items[0])?.discloses?.() : null;
    if (!disclosed) {
      control.removeAttribute("aria-controls");
      control.removeAttribute("aria-expanded");
      return;
    }
    keeps(control, "aria-controls", disclosed.id);
    keeps(control, "aria-expanded", disclosed.open);
  }
  let widthFrame = 0;
  function scheduleWidthRender() {
    if (widthFrame) return;
    widthFrame = nextRender(() => {
      widthFrame = 0;
      renderAnnotations.refresh();
    });
  }

  // A viewport posture change can replace the focused full thread with its
  // compact action. Reconcile after resize delivery so the browser can finish its
  // own focus and popover bookkeeping before that node changes shape. Panel
  // changes notify this runtime directly through their owners.

  // A margin cluster is hoisted away from the page target it belongs to, so ancestry
  // cannot answer what a press on one of its controls is about. Keep that relationship
  // behind the owner that performs the hoist. Design mode uses it to turn the press into
  // a comment on the target and the named control instead of letting the action fire.
  /** @param {Element | null} node */
  function marginTargetAt(node) {
    const at = node;
    const control = closestAcross(at, ".lf-margin-entry");
    const source = control && contributionEntrySource(control);
    if (source) return source;
    return closestAcross(at, "[data-lf-margin-for]")?.lfTarget ?? null;
  }

  // What a row holding a thread stands by while a closed box hides the place the thread
  // is about, its line or the first of its words or else its target (margin-layout.js,
  // `closedFaceOver`), so the page shows that the box holds a thread. The row's layout,
  // its trace, its spoken place and a press on its marker all read this one answer. Any
  // other row is withheld until the box opens: one that offers an action on its target,
  // as a suggestion's Accept does, so the user never decides on content they can't see,
  // and one marking only what the user owes there, whose widget, such as a deck,
  // already counts what it holds.
  /** @param {Entry | null | undefined} entry */
  const faceOf = (entry) => {
    if (
      !entry ||
      !threadReading(entry) ||
      entry.controls.length ||
      entry.afterControls.length
    )
      return null;
    const place = threadsPlace(entry);
    return place ? closedFaceOver(place) : null;
  };
  // The node a thread's words start in is asked itself, since words that stand
  // straight in a closed disclosure, beside its summary, are hidden though the
  // disclosure is not.
  /** @param {Entry} entry */
  const threadsPlace = (entry) =>
    readingPlace(entryPassage(entry), entryPoint(entry)).node ?? targetFor(entry);

  // The threads one closed box hides stand one marker by the face it shows, badged with
  // how many it holds: a marker each crowded a face as narrow as a part's name and
  // spilled onto the next one's line (the user's choice). That marker is the row of the
  // first such entry in reading order, painted with every thread the box hides, so its
  // preview lists them all and a press opens the box on the first, where each then
  // stands by its own words. The other rows stand nowhere until the box opens
  // (margin-layout.js, `gathered`), their other readings with them, as a row offering an
  // action is withheld (`faceOf`). Rows gather by the box, not by its face, since boxes
  // apart can show one face, as cards of a deck show the deck. Each row keeps its own
  // entry, so every route to a thread finds the thread's own row, and a card open on a
  // thread the box gathers withholds itself with that row until the box opens.
  // The box each entry was gathered by is the one the render read (`gatheredBy`), and a
  // pass that reads another draws the margin again (`markerOptions`), which gathers or
  // parts the threads.
  /** @type {Map<string, Element | null>} */
  let gatheredBy = new Map();
  /** @type {Map<string, Entry>} */
  let gatheredInto = new Map();
  // Each row another stands for, by its key, and the key of the row standing for it.
  /** @type {Map<string, string>} */
  let gatheredAway = new Map();
  /** @type {WeakMap<Entry, {members: Entry[], entry: Entry}>} */
  const gatherings = new WeakMap();
  /** @param {Entry} entry @param {Element | null} face */
  const hidingBox = (entry, face) => {
    const place = face && threadsPlace(entry);
    return place ? closedOver(place) : null;
  };
  // What a row draws: its own entry, or every thread a closed box hides.
  /** @param {Host} host */
  const shownEntry = (host) => gatheredInto.get(host.lfEntry.key) ?? host.lfEntry;
  /** @param {readonly Entry[]} inventory */
  function gatherFaces(inventory) {
    /** @type {Map<Element, Entry[]>} */
    const byBox = new Map();
    gatheredBy = new Map();
    gatheredInto = new Map();
    gatheredAway = new Map();
    for (const entry of inventory) {
      const box = hidingBox(entry, faceOf(entry));
      gatheredBy.set(entry.key, box);
      if (!box) continue;
      const members = byBox.get(box);
      if (members) members.push(entry);
      else byBox.set(box, [entry]);
    }
    for (const members of byBox.values()) {
      const [first, ...rest] = members;
      if (!first || !rest.length) continue;
      const kept = gatherings.get(first);
      const entry =
        kept?.members.length === members.length &&
        kept.members.every((member, at) => member === members[at])
          ? kept.entry
          : marginEntry({
              ...first,
              items: [
                ...first.items,
                ...rest.flatMap((member) => threadReading(member)?.items ?? []),
              ],
            });
      gatherings.set(first, { members, entry });
      gatheredInto.set(first.key, entry);
      for (const member of rest) gatheredAway.set(member.key, first.key);
    }
  }

  // Every row lives in the chrome's margin layer, whatever it holds, and the layout owns
  // where: which lane, in which posture, at what offset (margin-layout.js). The row states
  // its target, what it stands by while a closed box hides that, and its place among the
  // others.
  /** @param {Host} row @param {number} order */
  function markerOptions(row, order) {
    return {
      anchor: () => targetFor(row.lfEntry),
      point: () => entryPoint(row.lfEntry),
      passage: () => entryPassage(row.lfEntry),
      face: () => {
        const face = faceOf(row.lfEntry);
        if (hidingBox(row.lfEntry, face) !== (gatheredBy.get(row.lfEntry.key) ?? null))
          refreshAfterPass();
        return face;
      },
      gathered: () => gatheredAway.has(row.lfEntry.key),
      order,
      fold: {
        able: () =>
          canFold(row.lfEntry, {
            expandedKey: expandedOptionsKey,
            expandedOwner: expandedOptionsOwner,
          }),
        // How many controls the pin shows opened: its options and the toggle.
        controls: () => {
          const { options } = clusterProjection(row.lfEntry, {
            expandedKey: row.lfEntry.key,
            folded: true,
          });
          return options.visible.length + (options.spill ? 1 : 0) + 1;
        },
        // Whether the pin, while folded, shows its options beside the toggle. The
        // row's own `data-lf-options-open` describes the face it stands in now, and an
        // unfolded face shows its peers inline, so a row this pass folds reads it open.
        open: () =>
          clusterProjection(row.lfEntry, {
            expandedKey: expandedOptionsKey,
            expandedOwner: expandedOptionsOwner,
            folded: true,
          }).optionsOpen,
        // Told from inside the layout pass, which has already seated the row at its new
        // size.
        changed: refreshAfterFold,
      },
    };
  }

  // A marker's name says what it holds and its subject, and, only while it holds focus,
  // where it stands (`place`, `spokenPlace`). Where it stands changes for every marker
  // whenever a marker joins or leaves or the page's height changes, so naming every
  // marker with it would read every target's box on each such change, a cost in every
  // comment's send that grows with the page. A listener hears the place as they land on
  // a marker, by any route; one reading the markers without moving focus hears each
  // one's subject alone (the user's choice).
  /** @typedef {{index: number, of: number, position: number | null}} Place */
  /** @param {Entry} entry @param {Place | null} place */
  function markerName(entry, place) {
    const choice = primaryReading(entry);
    const face = markerFace(entry).face;
    const count = choice?.items.length ?? 0;
    const userContext = spokenContext(choice);
    const lone = choice?.items.length === 1 ? choice.items[0] : null;
    // A workflow item says what the work is about, which its target's title doesn't,
    // without the workflow's word, which the face says.
    const subject = lone?.subject ?? entry.title;
    // A lone item's own words, such as a to-do's title, which its subject does not say.
    const own = lone?.label ?? null;
    const said = own && !subject.includes(own) ? `, ${own}` : "";
    const reading = `${face.label}${count > 1 ? `s ${count}` : ""}${said}${userContext ? `, ${userContext}` : ""}`;
    const down =
      place?.position == null
        ? ""
        : `, ${Math.max(0, Math.min(100, place.position))} percent down`;
    const where = place ? `, ${place.index + 1} of ${place.of}${down}` : "";
    return `${reading}${where}, ${spokenSubject(subject)}`;
  }

  // A row hidden with the annotation layer is not one the keyboard can land on either.
  /** @param {HTMLElement} row */
  const available = (row) =>
    !row.hidden &&
    !standsWithheld(row) &&
    row.checkVisibility({ visibilityProperty: true });
  function availableRows() {
    return [...markerRows()].filter(available);
  }

  // Where a row's marker is painted (margin-layout.js, `paintedBox`).
  /** @param {HTMLElement} row */
  const markerBox = (row) => paintedBox(row, row.closest("leaf-margin-cluster"));

  // The rows within a window's height of the window. An IntersectionObserver adds and
  // removes them as a scroll or a layout carries rows across that band's edge, so a
  // reading of the rows in view measures these, and a scroll costs what the window shows
  // rather than every row the margin holds. The observer reports after the frame that
  // moved a row, so a band no wider than the window left a row a scroll brought into
  // view out of that frame's reading, and the rail's stop stood below it for a frame or
  // two; with a window's height either side, the frame that draws a scroll of up to a
  // window already holds every row it shows. A row crossing the band's edge can change
  // the rail's way in (`syncRoving`). The observer's root is this document's window,
  // which `seenRect` cuts by, rather than the top window a framed page stands in.
  /** @type {Set<HTMLElement>} */
  const nearRows = new Set();
  const watchNear = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        const row = /** @type {HTMLElement} */ (target);
        if (isIntersecting) nearRows.add(row);
        else nearRows.delete(row);
      }
      scheduleRoving();
    },
    { root: document, rootMargin: "100% 0px" },
  );

  // Of `rows`, those shown whole in front of the user, the rows the walk and the rail's
  // way in may land on: none under the floating panel or scrolled out of a pane
  // (`seenRect`), and none half past an edge, which a landing would move
  // (readings/landing-scroll.js, `alreadyShown`, measured out to the ring's room the row wears
  // once focused). The walk lands without moving the page, so on a cut row it left the
  // ring off screen; and Tab onto one moved the page, since the browser reveals a
  // focused box it counts out of view by centring it, 400 px in a 900 px window.
  /** @param {Iterable<HTMLElement>} rows */
  function seenRows(rows) {
    const clips = new Map();
    return [...rows].filter(
      (row) =>
        available(row) &&
        seenRect(row, clips, markerBox(row)) &&
        alreadyShown(row, { ringed: true }),
    );
  }
  // The rows in view, in the margin's order.
  const visibleRows = () =>
    seenRows([...markerRows()].filter((row) => nearRows.has(row)));

  /** @param {Element | null | undefined} host */
  function clusterMarginEntries(host) {
    if (!host) return [];
    /** @type {NodeListOf<HTMLElement>} */
    const controls = host.querySelectorAll(".lf-margin-entry");
    return [...controls].filter(
      (button) =>
        !button.matches(":disabled") &&
        button.getAttribute("aria-disabled") !== "true" &&
        button.checkVisibility(),
    );
  }

  /** @param {Element | null} target */
  const marginEntryHost = (target) =>
    [...hosts.values()].find((host) => host.lfTarget === target) ?? null;

  /** @param {Element | null} target @param {Element | null} node */
  function marginEntryContextContains(target, node) {
    return (
      Boolean(marginEntryHost(target)?.contains(node)) ||
      pageMapDialogContains(target, node)
    );
  }

  /** @param {string} binding */
  function stepClusterMarginEntries(binding) {
    const active = focused();
    const host = closestAcross(active, "[data-lf-margin-for]");
    const buttons = clusterMarginEntries(host);
    const current = buttons.find((button) => button === active);
    const [first, ...rest] = buttons;
    if (!current || !first || !rest.length) return;
    const direction = binding === rowArrows(current)[1] ? 1 : -1;
    // The cluster's entries stand side by side, so the step says no position.
    focusDestination(cycledRow([first, ...rest], current, direction), "move");
  }

  // Folding a cluster the user was in hands them back to its toggle.
  /** @param {Entry} entry */
  const landOnToggle = (entry) =>
    layerLanding(() => handBack(hosts.get(entry.key)?.more));
  /** @param {Entry | null} entry @param {boolean} open @param {{land?: (() => void) | null, focusOption?: "first" | "last" | null, owner?: string | null, preservePreview?: boolean}} [options] */
  function setOptionsOpen(
    entry,
    open,
    { land = null, focusOption = null, owner = null, preservePreview = false } = {},
  ) {
    const previousKey = expandedOptionsKey;
    const previousOwner = expandedOptionsOwner;
    const nextKey = open ? (entry?.key ?? null) : null;
    const nextOwner = open ? owner : null;
    if (previousKey === nextKey && expandedOptionsOwner === nextOwner) return;
    if (card.selection()?.entry && !preservePreview) closePreview();
    expandedOptionsKey = nextKey;
    expandedOptionsOwner = nextOwner;
    const paint = () => {
      // Folding is closing a layer (dom/focus.js, `closeLayer`): the refresh moves no one, and
      // a closer that names a landing, as the fold's own Escape does, puts the user there.
      if (!open) {
        closeLayer(() => renderAnnotations.refresh(), land);
        return;
      }
      renderAnnotations.refresh();
      if (focusOption && nextKey) {
        const choices = clusterMarginEntries(hosts.get(nextKey)?.options);
        const fallback = clusterMarginEntries(hosts.get(nextKey));
        const next =
          (focusOption === "last" ? choices.at(-1) : choices[0]) ??
          (focusOption === "last" ? fallback.at(-1) : fallback[0]);
        // The arrival unfolding the cluster carries on to the action it lands on.
        if (next) focusDestination(next, "return");
      }
    };
    // Opening needs controls before the caller reads availability. Closing paints
    // the end of the gesture, where a submitted action replaces its contribution. Its
    // return is a `return`, which opens nothing (`arriveAtCluster`).
    if (open) paint();
    else afterScript(paint);
    if (previousOwner === "responses")
      document.dispatchEvent(new CustomEvent("lf-margin-entry-options-closed"));
  }

  // A placement on a margin control, revealing its row first where annotations are
  // hidden: `focusDestination`'s call, with its cause.
  /** @param {Parameters<typeof focusDestination>[0]} control @param {Parameters<typeof focusDestination>[1]} cause @param {Parameters<typeof focusDestination>[2]} [options] */
  function focusForNavigation(control, cause, options) {
    reveal(focusElement(control));
    return focusDestination(control, cause, options);
  }

  // Obligation decisions name a semantic entry through whichever retained projection control
  // the registration currently exposes. Return the visible margin instance without
  // consulting contributor DOM.
  /** @param {Element} control */
  function presentedControl(control) {
    if (control.checkVisibility()) return control;
    if (!control.matches(".lf-margin-entry")) return null;
    const { key, owner } = contributionEntryRecord(control);
    if (!key || !owner) return null;
    return (
      visibleMarginEntries().find(
        (candidate) =>
          contributionEntryRecord(candidate).key === key &&
          contributionEntryRecord(candidate).owner === owner &&
          candidate.checkVisibility(),
      ) ?? null
    );
  }

  // Stand one contributor's options open at a target. Decided on the entries before
  // anything paints, so the cluster renders once, already open, rather than shut and
  // then opened in the same task.
  /** @param {Element} target @param {string} owner */
  function openMarginEntryOptions(target, owner) {
    const entry = refreshInventory().find(
      (candidate) =>
        targetFor(candidate) === target &&
        candidate.offers.some((offered) => offered.key === owner),
    );
    if (!entry || !entryHasMarginHost(entry)) return null;
    // A preview can own this entry's disclosure. Closing it may retire that fold,
    // so read the state to restore only after the preview has let it go.
    if (card.selection()?.entry) closePreview();
    const alreadyOpen = expandedOptionsKey === entry.key;
    const previousOwner = alreadyOpen ? expandedOptionsOwner : null;
    setOptionsOpen(entry, true, { owner });
    // The caller borrows this disclosure. Its release restores a fold already open
    // on this entry, or closes the fold it opened. A later gesture can take ownership
    // or move to another entry; releasing this borrow must leave that gesture alone.
    return () => {
      if (expandedOptionsKey !== entry.key || expandedOptionsOwner !== owner) return;
      setOptionsOpen(alreadyOpen ? entry : null, alreadyOpen, {
        owner: previousOwner,
      });
    };
  }

  function visibleMarginEntries() {
    return pageInventory.flatMap((entry) => clusterMarginEntries(hosts.get(entry.key)));
  }

  // A generated reading control has one exact meaning even when its target holds other
  // readings behind More. Contributed action controls have no core reading kind.
  /** @param {Element} control */
  function marginEntryKind(control) {
    const host = closestAcross(control, "[data-lf-margin-for]");
    const entry = host?.lfEntry;
    if (!entry) return null;
    if (control.lfChoice) return control.lfChoice.kind;
    return control === hosts.get(entry.key)?.marker
      ? (primaryReading(entry)?.kind ?? null)
      : null;
  }

  /** @param {Element} control */
  function activateMarginEntry(control) {
    const item = closestAcross(control, "[data-lf-margin-for]");
    const entry = item?.lfEntry;
    const target = entryPlace(entry);
    const press = nativePress(control);
    if (!target || !press) return false;
    scrollToElement(target, undefined, "nearest");
    // Arrive before activation, then use the exact visible margin entry's own press. A generated
    // route never chooses among the cluster's actions on the user's behalf.
    focusForNavigation(control, "press");
    press();
    return true;
  }

  // Where the Map hands the user back, for `handBack`: the entry's own marker, then a
  // row in view.
  /** @param {Entry | null} [entry] */
  function mapControlPlaces(entry = null) {
    const visible = visibleRows();
    return [
      entry ? hosts.get(entry.key)?.marker : null,
      visible.find((row) => row.tabIndex === 0) ?? visible[0],
    ];
  }

  // The rail holds one tab stop: the way in from the page, not the reading position,
  // which the walk, generated go-to hints, and the pointer all reach without it. A
  // status reports a move already made, so the stop passes to the nearest marker that
  // still offers a press. A row joins the rail out of the Tab order (`renderNow`), so
  // moving the stop rewrites the row it leaves and the row it reaches, and no other.
  /** @type {HTMLElement | null} */
  let tabStop = null;
  /** @param {HTMLElement | null | undefined} next */
  function holdTabStop(next) {
    const acts = (/** @type {HTMLElement} */ row) =>
      contributionEntryRecord(row).behavior !== "status";
    let stop = next ?? null;
    if (stop && !acts(stop)) {
      const rows = availableRows();
      const at = rows.indexOf(stop);
      /** @type {(nearest: {row: HTMLElement, distance: number} | null, row: HTMLElement, index: number) => {row: HTMLElement, distance: number} | null} */
      const nearestActive = (nearest, row, index) => {
        if (!acts(row)) return nearest;
        if (!nearest) return { row, distance: Math.abs(index - at) };
        const distance = Math.abs(index - at);
        return distance < nearest.distance ? { row, distance } : nearest;
      };
      stop = rows.reduce(nearestActive, null)?.row ?? null;
    }
    rove(
      [tabStop, stop].filter((row) => row !== null),
      stop,
    );
    tabStop = stop;
  }

  // The row focus stands on, which the stop stays on while it does (`syncRoving`).
  const focusedRow = () => {
    const at = focused();
    return at instanceof HTMLElement && at.matches(".lf-margin-marker") ? at : null;
  };
  /** @type {HTMLElement | null} */
  let rovedRow = null;
  function syncRoving() {
    rovedRow = focusedRow();
    if (rovedRow && available(rovedRow)) {
      holdTabStop(rovedRow);
      return;
    }
    // The stop is the highest row shown whole (`seenRows`), or with none the row nearest
    // the window, whatever held it before, so the way in follows from the page as it
    // stands rather than from the widths and scrolls it passed through. A stop kept
    // where it stood while in view moved for good once a narrower width had shown
    // another row first. Only a row near the window can be in view, so while one is, a
    // scroll measures the rows near it (`nearRows`); while none is, every row.
    const visible = seenRows(nearRows);
    const candidates = visible.length ? visible : availableRows();
    if (!candidates.length) {
      holdTabStop(null);
      return;
    }
    const room = shownWindow();
    /** @param {HTMLElement} row @returns {[number, number, number]} */
    const place = (row) => {
      const box = markerBox(row);
      const away =
        box.bottom < room.top
          ? room.top - box.bottom
          : box.top > room.bottom
            ? box.top - room.bottom
            : 0;
      return [away, box.top, box.left];
    };
    /** @param {[number, number, number]} a @param {[number, number, number]} b */
    const before = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
    holdTabStop(
      candidates
        .map((row) => ({ row, at: place(row) }))
        .reduce((best, next) => (before(next.at, best.at) < 0 ? next : best)).row,
    );
  }

  function scheduleRoving() {
    cancelRender(rovingFrame);
    rovingFrame = nextRender(() => {
      rovingFrame = 0;
      syncRoving();
    });
  }

  // `g H`: the annotation layer (annotations/annotation-layer.js). Hiding it takes off what it hides
  // that the user could be in: the card closes through its ordinary close, an
  // unfolded cluster folds, and focus held by a pin goes to the pin's target, since the
  // browser would otherwise put it on body. An explicit request still shows what it asks
  // for without bringing the layer back: `t`, a Threads row and a Page Map pick open the
  // card at their target, and an arrival that walks to a target or to one of its row's
  // controls (`m`, `focusForNavigation`) shows that one row, so what decides the target
  // is in reach, until the user is somewhere else. Tabbing or pressing onto a target
  // reveals nothing: the layer stays as the user left it.
  /** @type {Element | null} */
  let revealed = null;
  /** @param {Element | null} host */
  function revealHost(host) {
    const shows =
      annotationsHidden() && host?.getAttribute("data-lf-place") === "pin"
        ? host
        : null;
    if (shows === revealed) return;
    revealed?.removeAttribute("data-lf-revealed");
    revealed = shows;
    revealed?.setAttribute("data-lf-revealed", "");
    rowsChanged = true;
  }
  // The row a node stands in, or the row of the innermost target holding it.
  /** @param {Element | null} node */
  function currentLocationHost(node) {
    const own = closestAcross(node, ".lf-margin-cluster");
    if (own) return own;
    let found = null;
    for (const host of hosts.values())
      if (
        host.lfTarget &&
        under(node, host.lfTarget) &&
        (!found || under(host.lfTarget, found.lfTarget))
      )
        found = host;
    return found;
  }
  /** @param {Element | null} node */
  const reveal = (node) =>
    revealHost(annotationsHidden() ? currentLocationHost(node) : null);
  onCurrentLocation((node) => {
    if (
      node &&
      revealed &&
      !revealed.contains(node) &&
      !(revealed.lfTarget && under(node, revealed.lfTarget))
    )
      revealHost(null);
  });
  // A cluster the user enters. Any arrival there outranks a pointer parked on
  // the previous target, which real pointer movement can take back without a press. The
  // keyboard arriving on one of its controls, a step or a route a key began, also opens
  // what it offers; a press opens it at its click, and a return opens nothing. A folded
  // cluster's toggle is its only control and stands after the actions it unfolds, so
  // Tab arriving on it lands on the first of them, and Shift+Tab on the last.
  /** @param {Host} host @param {Element} node @param {import("../../dom/focus.js").CurrentLocationCause} cause @param {Element | null} left */
  function arriveAtCluster(host, node, cause, left) {
    hoveredHost = null;
    refreshHighlight();
    const control = node.closest(".lf-margin-entry");
    if (
      !(cause === "step" || (cause === "move" && !pressLed())) ||
      !control ||
      !host.contains(control)
    )
      return;
    const current = host.lfEntry;
    const primary = choosePrimary(current);
    const standsFoldedNow =
      folded(current) &&
      canFold(current, {
        expandedKey: expandedOptionsKey,
        expandedOwner: expandedOptionsOwner,
      });
    if (!(standsFoldedNow || optionsOffered(current, primary))) return;
    if (expandedOptionsKey === current.key && expandedOptionsOwner) return;
    if (entryEngaged(current)) return;
    // The node the user left may have left the page, and stands in no order then.
    const back = Boolean(left?.isConnected && renderedOrder(host, left) < 0);
    setOptionsOpen(current, true, {
      focusOption:
        control === host.more ? (standsFoldedNow && !back ? "first" : "last") : null,
    });
  }
  onCurrentLocation((node, cause, left) => {
    if (!node) return;
    for (const host of hosts.values())
      if (host.contains(node)) return arriveAtCluster(host, node, cause, left);
  });
  // Leaving the rail reads its stop again at once. While focus stood on a row the stop
  // stayed there (`syncRoving`), and a scroll may have carried that row half past an
  // edge since, where a Shift+Tab straight back would land on it.
  onCurrentLocation((node, _cause, left) => {
    if (left && under(left, nav) && !(node && under(node, nav))) syncRoving();
  });
  // Leaving a cluster folds what it unfolded, unless the user went into a surface that
  // keeps its context (`inRetainedContext`). A node hidden under the user leaves it too,
  // as its blur did. A node removed from under them is in no cluster any more, and the
  // render that removed it hands them on to its replacement, often a frame later, so it
  // folds nothing. A window losing focus moves no one.
  onCurrentLocation((node, _cause, left) => {
    if (!left) return;
    for (const host of hosts.values()) {
      if (!under(left, host) || (node && under(node, host))) continue;
      nextRender(refreshHighlight);
      const current = host.lfEntry;
      if (expandedOptionsKey === current.key && !inRetainedContext(node))
        setOptionsOpen(current, false);
    }
  });
  // The keyboard arrival waiting for its margin row to show (`accompany`).
  /** @type {Element | null} */
  let awaitingRow = null;
  watchAnnotations((hidden) => {
    if (hidden) {
      const holding = closestAcross(focused(), ".lf-margin-cluster");
      if (
        holding?.getAttribute("data-lf-place") === "pin" &&
        holding.lfTarget?.isConnected
      )
        focusDestination(holding.lfTarget, "return");
      if (previewOpen()) closePreview();
      awaitingRow = null;
      expandedOptionsKey = null;
      expandedOptionsOwner = null;
    }
    revealHost(null);
    rowsChanged = true;
    renderAnnotations.refresh();
    repaint();
  });

  let marginKeysAvailable = false;
  // The margin's keys are one scope on the projection, which holds every cluster in every
  // lane (margin-layout.js, `laneFor`), so a press on any entry or marker reaches them and
  // nothing between the cluster and the projection declares keys of its own. Its
  // reflection reads them again on every focus move (dom/keyboard/scopes.js) and as the margin
  // renders, since which entries a cluster offers changes then (`drawnMargin`).
  const drawnMargin = signal(0);
  const marginKeys = [
    {
      id: "margin.controls",
      keys: ["ArrowLeft", "ArrowRight"],
      title: "move through margin entries",
      repeat: true,
      when: () => {
        void drawnMargin.value;
        const active = focused();
        return (
          active !== null &&
          active.matches(".lf-margin-entry") &&
          clusterMarginEntries(closestAcross(active, "[data-lf-margin-for]")).length > 1
        );
      },
      runKey: stepClusterMarginEntries,
    },
    // The walk answers from a marker, not from the entries beside it, which Left and
    // Right move between. It walks the markers in view, which stand whole on screen, so
    // a step says no position.
    ...rowWalk({
      id: "margin",
      noun: "Marker",
      plural: "visible markers",
      rows: visibleRows,
      landed: holdTabStop,
      scroll: false,
    }).map((row) => ({
      ...row,
      when: () =>
        Boolean(focused()?.matches(".lf-margin-marker")) && visibleRows().length > 0,
    })),
    // Tab from the entry a card hangs from enters the card (thread-preview.js).
    ...card.openerKeys,
  ];
  keys(nav, "In the margin", marginKeys, () => marginKeysAvailable);

  /** @param {HTMLElement} marker @param {Entry} entry */
  function pressMarker(marker, entry) {
    const choice = primaryReading(entry);
    if (!choice) return;
    if (choice.kind !== "comment") {
      activate(choice.items[0], entry);
      return;
    }
    openThreadChoice(entry, marker);
  }

  // Markers and disclosed readings share one state presentation; their seats keep
  // their own names, visibility, keyboard position, and activation.
  /** @param {HTMLElement} node @param {Entry} entry @param {Choice | null | undefined} choice @param {{accessibleLabel?: string | null, writesSeat?: boolean}} [options] */
  function presentReading(
    node,
    entry,
    choice,
    { accessibleLabel = null, writesSeat = true } = {},
  ) {
    const items = choice?.items ?? [];
    const face = readingFace(choice);
    const behavior = readingBehavior(face);
    const line = readingContext(choice);
    node.lfEntry = entry;
    presentContributionEntry(
      node,
      contributionEntry({
        key: `reading:${choice?.key ?? "none"}`,
        icon: face.icon,
        label: readingLabel(choice),
        // A lone receipt's label is its workflow's word, said by whoever says it; a
        // group's is its kind's name.
        voice: face.voice ?? null,
        context: line,
        behavior,
        rank: "reading",
        state: readingState(choice),
        count: items.length,
        accessibleLabel,
      }),
      {
        writesRelation: false,
        writesSeat,
        unread: unreadIn(items) > 0,
        receipt: workflowReceipt(items),
        awaitsUser: awaitingUser(items),
        // A thread's entry previews its threads, as their passage marks do, as they
        // read when it shows; to the keyboard a lone thread's line leaves out the word
        // the entry's name already says (`markerName`, `spokenContext`).
        preview:
          choice?.kind === "comment"
            ? (route) =>
                threadPreview(
                  choice.items.map(
                    (item) => threadNamed(item.thread.id) ?? item.thread,
                  ),
                  route === "focus" && choice.items.length === 1
                    ? spokenContext(choice)
                    : null,
                )
            : // A draft's entry previews its words as they stand now, as its row of
              // Threads does.
              choice?.kind === "draft"
              ? () => {
                  const contexts = new Set(choice.items.map(({ draft }) => draft));
                  return draftPreview(
                    draftsReading().filter(({ context }) => contexts.has(context)),
                  );
                }
              : null,
      },
    );
    syncReadingRelation(node, choice);
    return behavior;
  }

  /** @param {HTMLElement} row @param {Entry} entry @param {boolean} hasPrimary @param {{suppressed?: boolean, accessibleLabel?: string | null}} [options] */
  function paintMarker(
    row,
    entry,
    hasPrimary,
    { suppressed = false, accessibleLabel = null } = {},
  ) {
    const { kinds: markerKinds } = markerFace(entry);
    const choice = primaryReading(entry);
    keepsHidden(row, suppressed || markerKinds.length === 0 || hasPrimary);
    keeps(row, "data-lf-kinds", markerKinds.map(({ kind }) => kind).join(" "));
    const behavior = presentReading(row, entry, choice, {
      accessibleLabel,
      writesSeat: false,
    });
    row.onclick = behavior === "status" ? null : () => pressMarker(row, entry);
    if (row.lfTakeFocus) {
      delete row.lfTakeFocus;
      if (!row.hidden) focusDestination(row, "return");
    }
  }

  /** @param {Extract<import("./margin-cluster-view.js").Item, {kind: "reading"}>} item */
  function materializeReadingItem({ entry, choice }) {
    const key = readingKey(entry, choice);
    let node = readingMarginEntries.get(key);
    if (!node) {
      node = Object.assign(readingControl("lf-margin-reading-option"), {
        lfEntry: entry,
        lfChoice: choice,
      });
      readingMarginEntries.set(key, node);
    }
    const face = readingFace(choice);
    const count = choice.items.length;
    const kind = count > 1 ? `${face.label}s` : face.label;
    const userContext = spokenContext(choice);
    const behavior = presentReading(node, entry, choice, {
      accessibleLabel: `${kind} for ${spokenSubject(entry.title)}${count > 1 ? `, ${count} items` : ""}${userContext ? `, ${userContext}` : ""}`,
    });
    node.lfChoice = choice;
    keeps(node, "data-lf-kinds", choice.kind);
    node.onclick =
      behavior === "status"
        ? null
        : () => {
            if (node.lfChoice.kind !== "comment") {
              setOptionsOpen(node.lfEntry, false, { land: landOnToggle(node.lfEntry) });
              activate(node.lfChoice.items[0], node.lfEntry, { focusMap: false });
              return;
            }
            openThreadChoice(node.lfEntry, node);
          };
    return node;
  }

  /** @param {Parameters<typeof activateSharedContribution>[0]} request */
  function activateContributionControl({ offered, entry, control, surface, event }) {
    const consumesFocusedOwner =
      expandedOptionsKey && expandedOptionsOwner === offered.key;
    const activated = activateSharedContribution(
      { offered, entry, control, surface, event },
      reveal,
    );
    // A disclosed contributor is a route to an action, not a mode that survives that
    // action. Its next immutable reading decides whether the resulting controls remain
    // open.
    if (activated && consumesFocusedOwner) {
      expandedOptionsKey = null;
      expandedOptionsOwner = null;
      renderAnnotations.refresh();
    }
  }

  const clusterViews = createMarginClusterViews({
    activateContribution: activateContributionControl,
    materializeReading: materializeReadingItem,
    openSpill: (entry, spill) =>
      openPageMap(entry, { invoker: spill, focusSpill: true }),
  });

  /** @param {Host} host @param {HTMLElement} marker @param {HTMLElement} more @param {Entry} entry @param {Projection} projection @param {FocusReading} focus */
  function presentCluster(host, marker, more, entry, projection, focus) {
    // Retiring a focused projection drops focus to the body, which reaches no reader
    // while the transfer below puts the user back in the same script, and a drop where
    // none does (dom/focus.js, `onCurrentLocation`).
    const primary = host.present(projection);
    const options = host.options;
    const lostOptionFocus = focus.focusedOption && !currentLocationIn(options);
    const lostPrimaryFocus = focus.focusedPrimary && !currentLocationIn(host);
    if (!projection.hasOptions && (focused() === more || lostOptionFocus)) {
      const destination = primary ?? (primaryReading(entry) ? marker : null);
      if (destination === marker && marker.hidden) marker.lfTakeFocus = true;
      else if (destination) focusDestination(destination, "return");
    } else if (focus.focusedToggle && more.hidden) {
      // An unfolded face shows its options inline and hides the toggle that opened
      // them, as a folded pin does when `e` stands reactions in it: the user goes on to
      // the first of them, as a press on the toggle would land them.
      focus.restore?.(
        clusterMarginEntries(options)[0],
        primary,
        clusterMarginEntries(host)[0],
      );
    } else if (lostOptionFocus || lostPrimaryFocus) {
      // A changed contribution can replace either the focused primary or an option.
      // Return to the corresponding control in the new projection.
      focus.restore?.(
        primary,
        clusterMarginEntries(options)[0],
        clusterMarginEntries(host)[0],
      );
    }
  }

  /** @param {Entry} entry */
  function unfoldOpenThreadOwner(entry) {
    const previousOwner = expandedOptionsOwner;
    expandedOptionsKey = entry.key;
    expandedOptionsOwner = null;
    renderAnnotations.refresh();
    if (previousOwner === "responses")
      document.dispatchEvent(new CustomEvent("lf-margin-entry-options-closed"));
  }

  // Whether the window held the rail when the margin last rendered (`renderNow`).
  /** @type {boolean | null} */
  let railRoom = null;
  /** @param {readonly Entry[]} inventory */
  function renderNow(inventory) {
    // Layout reads, so before this render's writes (browser/AGENTS.md).
    const room = windowHoldsRail();
    const agent = agentName();
    const selected = card.selection();
    // The target the card stands by, read before this render takes away a row it hung
    // from (`showNextAtTarget`).
    const selectedTarget = selected
      ? (hosts.get(selected.entry.key)?.lfTarget ?? null)
      : null;
    gatherFaces(inventory);
    const forcedKey = selected?.forced ? selected.entry.key : null;
    const threadOwnerHeld = transferThreadFocus || focused() === selected?.control;
    transferThreadFocus = false;
    if (!nav.isConnected) move(chromeRoot, nav, chromeForeground);
    pageInventory = inventory;
    // A thread gone from the margin takes the reply being written in it out of the card,
    // open or closed, to where the thread now stands (records/thread/replies.js): the card can
    // draw it no more. Before the card closes, so a user writing there goes on in it.
    card.releaseLeft(
      new Set(
        pageInventory.flatMap(
          (entry) => threadReading(entry)?.items.map((item) => item.id) ?? [],
        ),
      ),
    );
    const liveHosts = new Set(
      pageInventory.filter(entryHasMarginHost).map((entry) => entry.key),
    );
    const liveReadingKeys = new Set(
      pageInventory.flatMap((entry) =>
        readingChoices(entry).map((choice) => readingKey(entry, choice)),
      ),
    );
    for (const key of readingMarginEntries.keys())
      if (!liveReadingKeys.has(key)) readingMarginEntries.delete(key);
    if (expandedOptionsKey && !liveHosts.has(expandedOptionsKey)) {
      expandedOptionsKey = null;
      expandedOptionsOwner = null;
    }
    for (const [key, host] of hosts)
      if (!liveHosts.has(key)) {
        unregisterMarginRow(host);
        watchNear.unobserve(host.marker);
        nearRows.delete(host.marker);
        host.clear();
        host.remove();
        hosts.delete(key);
        rowsChanged = true;
      }
    // The host each new one is put before: the next later one already in the toolbar,
    // read in one walk back over the inventory the first time this render needs it. A
    // host this render puts in stands earlier than any it is read for, so the walk's
    // answers hold for the whole render.
    /** @type {(Host | null)[] | null} */
    let nextInToolbar = null;
    /** @param {number} order */
    const toolbarAfter = (order) => {
      if (!nextInToolbar) {
        /** @type {(Host | null)[]} */
        const after = [];
        pageInventory.reduceRight((/** @type {Host | null} */ next, entry, at) => {
          after[at] = next;
          const later = hosts.get(entry.key);
          return later?.parentElement === toolbar ? later : next;
        }, null);
        nextInToolbar = after;
      }
      return nextInToolbar[order] ?? null;
    };
    // Each row's place among the rows, which an entry with no row of its own leaves
    // the same (margin-layout.js, `registerMarginRow`).
    let rank = 0;
    let walked = 0;
    /** @type {Host[]} */
    const drawnHosts = [];
    pageInventory.forEach((entry, order) => {
      if (!entryHasMarginHost(entry)) return;
      let host = hosts.get(entry.key);
      if (host) host.lfEntry = entry;
      if (!host) {
        const optionsId = `lf-margin-options-${++optionsOrdinal}`;
        const created = clusterViews.createPage(entry, targetFor(entry), optionsId);
        host = created;
        created.lfEntry = entry;
        created.more.onclick = () => {
          const open = expandedOptionsKey !== created.lfEntry.key;
          setOptionsOpen(created.lfEntry, open, {
            focusOption: open ? "first" : null,
          });
        };
        const takePointerOwnership = (/** @type {PointerEvent} */ event) => {
          const control = document
            .elementFromPoint(event.clientX, event.clientY)
            ?.closest(".lf-margin-entry");
          hoveredHost = control && created.contains(control) ? created : null;
          hoveredControl = hoveredHost ? (control ?? null) : null;
          refreshHighlight();
        };
        created.addEventListener("pointermove", takePointerOwnership);
        created.addEventListener("pointerleave", () => {
          if (hoveredHost === created) {
            hoveredHost = null;
          }
          refreshHighlight();
        });
        // A direct primary belongs to its contribution rather than the reading marker.
        // Fold only a temporary expansion before that action; an engaged owner keeps
        // its completion actions exposed until its own state actually ends.
        created.addEventListener(
          "click",
          (event) => {
            if (!expandedOptionsKey || entryEngaged(created.lfEntry)) return;
            const primary =
              event.target instanceof Element
                ? event.target.closest("[data-lf-margin-entry-primary]")
                : null;
            if (primary && created.contains(primary))
              setOptionsOpen(created.lfEntry, false);
          },
          { capture: true },
        );
        // Out of the Tab order until the rail's stop reaches it (`holdTabStop`).
        created.marker.tabIndex = -1;
        created.marker.addEventListener("focus", () => crossedByFocus(created));
        created.marker.addEventListener("blur", () => crossedByFocus(created));
        watchNear.observe(created.marker);
        hosts.set(entry.key, created);
      }
      const { marker, more } = host;
      walkPlace.set(host, walked);
      const standsFor = gatheredAway.get(entry.key);
      if (!standsFor) walked += 1;
      // A marker joining another's group hands focus to that marker, the one the walk
      // now reaches for it, before the layout withholds it.
      else if (currentLocationIn(host)) {
        const marker = hosts.get(standsFor)?.marker;
        if (marker) focusDestination(marker, "return");
      }
      registerMarginRow(host, markerOptions(host, rank++));
      // Insert in inventory order; the theme keeps the row unpainted and measurable
      // until the layout pass assigns its anchored posture.
      if (!host.isConnected) move(toolbar, host, toolbarAfter(order));
      host.lfEntry = entry;
      host.lfTarget = targetFor(entry);
      // A row standing for the threads a closed box hides draws them all (`gatherFaces`).
      const shows = shownEntry(host);
      marker.lfEntry = shows;
      const expanded =
        expandedOptionsKey === entry.key && (expandedOptionsOwner ?? true);
      const forced = forcedKey === entry.key;
      const isFolded = folded(entry);
      const drawn = drawnFrom.get(host);
      if (
        drawn?.entry === shows &&
        drawn.expanded === expanded &&
        drawn.forced === forced &&
        drawn.folded === isFolded &&
        drawn.agent === agent
      )
        return;
      drawnFrom.set(host, { entry: shows, expanded, forced, folded: isFolded, agent });
      drawnHosts.push(host);
      rowsChanged = true;
      const focus = {
        focusedPrimary: Boolean(host.primary && currentLocationIn(host.primary)),
        focusedOption: Boolean(host.options && currentLocationIn(host.options)),
        focusedToggle: focused() === more,
        // The entry the user is on, by its contribution's key, across the projection
        // that may replace its control (dom/focus.js, keyed `holdFocus`).
        restore: holdFocus(host, { key: "data-lf-margin-entry-identity" }),
      };
      const projection = clusterProjection(shows, {
        expandedKey: expandedOptionsKey,
        expandedOwner: expandedOptionsOwner,
        forcedInlineKey: forcedKey,
        folded: isFolded,
      });
      if (!projection.hasOptions && expandedOptionsKey === entry.key) {
        expandedOptionsKey = null;
        expandedOptionsOwner = null;
      }
      presentCluster(host, marker, more, shows, projection, focus);
    });
    walkLength = walked;
    // Each drawn cluster's marker takes its new face once every row has reconciled, so
    // focus a paint hands to a marker moves after the clusters that read it.
    for (const host of drawnHosts)
      paintMarker(host.marker, shownEntry(host), Boolean(host.primary), {
        suppressed: Boolean(
          focusedOfferOf(shownEntry(host), expandedOptionsKey, expandedOptionsOwner),
        ),
        accessibleLabel: spokenName(host),
      });
    keepsHidden(nav, pageInventory.length === 0);
    keeps(nav, "aria-label", `Page Map, ${pageInventory.length} locations`);
    const fresh =
      selected && pageInventory.find((entry) => entry.key === selected.entry.key);
    const freshChoice = fresh && threadReading(fresh);
    const kept = freshChoice?.items.some((item) => item.id === selected?.threadItem);
    if (selected && (kept || !followCardThread(selected))) {
      if (!fresh || !freshChoice) showNextAtTarget(selectedTarget);
      else if (!room) yieldPreview();
      else {
        const owner = threadMarginEntry(fresh);
        // A withheld row is not gone: the card withholds itself with its target and
        // comes back with it (thread-preview.js).
        const away = owner && standsWithheld(owner);
        if (
          owner &&
          !away &&
          !owner.checkVisibility() &&
          forcedKey !== fresh.key &&
          expandedOptionsKey !== fresh.key &&
          !hosts.get(fresh.key)?.more.hidden
        ) {
          transferThreadFocus = threadOwnerHeld;
          unfoldOpenThreadOwner(fresh);
          return;
        }
        if (!owner || (!away && !owner.checkVisibility() && forcedKey !== fresh.key))
          closePreview();
        else {
          card.refresh(fresh, freshChoice, owner, threadOwnerHeld);
          for (const host of hosts.values())
            syncReadingRelation(host.marker, primaryReading(host.lfEntry));
          for (const reading of readingMarginEntries.values())
            syncReadingRelation(reading, reading.lfChoice);
        }
      }
    }
    // The room for the rail coming back gives the floating panel the threads its going
    // took (`yieldPreview`) back to cards (records/thread/destination.js, `returnToPage`), once
    // this render has drawn the entries they hang from.
    if (room && railRoom === false) queueMicrotask(() => void returnToPage());
    railRoom = room;
    refreshHighlight();
    // The layout runs a pass where this render changed what a seat reads: a row registered
    // for another target, or a face drawn at another size (margin-layout.js,
    // `registerMarginRow`, `faces`). The rail's tab stop reads the rows, so a render
    // that changed none, with focus still on the same row, leaves it where it stands; the
    // room moving or a row coming near the window or leaving reads it again by itself
    // (`watchRoom`, `watchNear`).
    if (rowsChanged || focusedRow() !== rovedRow) {
      rowsChanged = false;
      tick(drawnMargin);
      scheduleRoving();
    }
    // The margin's keys have the map's existence as their capability; each row already
    // asks the narrower question of whether its press works from the current focus.
    // Repeating live geometry in the scope's `when` forced a layout per location when
    // paintKeys reflected it.
    if (marginKeysAvailable !== pageInventory.length > 0) {
      marginKeysAvailable = pageInventory.length > 0;
      paintKeys();
    }
  }

  // One gesture can move the trace's source more than once: a close that clears it and
  // the focus it hands back that names the same target again. The trace paints what the
  // gesture ends on, once, in the frame that follows it. It marks `surface` where the
  // entry names one, as an entry about a part of a picture names the surface its anchor
  // resolved to (features/annotation-inventory.js, `entryPart`); a target that is itself a part
  // a visual lists, as a contribution's on a diagram's node is, takes the surface the
  // visual lists for it (state/visual-parts.js).
  /** @param {Element | null} target @param {Element | null} [surface] */
  function highlight(target, surface = null) {
    if (highlighted === target && highlightedSurface === surface) return;
    highlighted = target;
    highlightedSurface = surface;
    highlightFrame ||= nextRender(() => {
      highlightFrame = 0;
      const part =
        highlighted && !highlightedSurface
          ? visualAt(highlighted, { unclaimed: false })?.part
          : null;
      paintTrace(
        highlighted,
        highlightedSurface ??
          (part?.element === highlighted ? part.surface : highlighted),
      );
    });
  }

  function refreshHighlight() {
    const active = focused();
    const focusedHost = closestAcross(active, "[data-lf-margin-for]");
    const pointerHost = hoveredHost?.isConnected ? hoveredHost : null;
    // A user on the card's target itself already has its ring there; the
    // trace would paint over the one mark that says where they are.
    const onTarget =
      previewOpen() && active && active === targetFor(card.selection()?.entry);
    const marker = pointerHost ?? focusedHost;
    const selected = card.selection();
    const source =
      marker ??
      (selected && (renderedUnder(active, preview) || previewOpen()) && !onTarget
        ? hosts.get(selected.entry.key)
        : null);
    const entry = pageInventory.find(
      (candidate) => candidate.key === source?.lfEntry?.key,
    );
    // A drawing already marks this target on the page. When every item at the location
    // is a drawing comment, focusing its marker or thread needs no second target box.
    const drawingOnly =
      entry?.items.length &&
      entry.items.every(
        (item) => item.kind === "comment" && Boolean(item.thread?.root.drawing),
      );
    // So does the thread the user is in, where anchor paint marks it: its words lit,
    // or its element's contour (annotations/anchor-paint.js, `paintCurrentLocation`). A card whose thread
    // the user is in draws no box round its block. One the user stepped out of while
    // it stays open, into the floating panel or with a press on the block, keeps the
    // trace as its only mark, as does one on a thread anchor paint leaves unmarked, such
    // as a resolved thread whose reply is still being written. A marker under the
    // pointer or the keyboard still traces its block.
    const currentLocation = currentLocationThreadId();
    const currentLocationShown =
      !marker &&
      entry &&
      marksFor(currentLocation).length > 0 &&
      threadReading(entry)?.items.some((item) => item.thread.id === currentLocation);
    const target = targetFor(entry) ?? null;
    // An entry about a part of a picture traces that part, not the picture
    // (features/annotation-inventory.js, `entryPart`). One whose target a closed box hides traces
    // the box its marker stands by.
    const part = entryPart(entry);
    const face = faceOf(entry);
    // A Change entry under the pointer or focus outlines its whole change, every block
    // and its gap, in place of the brackets round its first block (features/margin-bars.js), until
    // its card stands open over the change. A reading names its own change, as each of
    // two gaps beside one block does.
    const control = /** @type {Partial<ReadingNode> | null} */ (
      pointerHost ? hoveredControl : active
    );
    const changeSource = marker
      ? (control?.lfChoice?.items ?? entry?.items ?? [])
          .map((item) => sourceItem(item))
          .find((source) => source?.change)
      : null;
    outlineChange(
      changeSource?.change && !changeSource.discloses?.()?.open
        ? changeSource.change
        : null,
    );
    const marked = !(changeSource || drawingOnly || currentLocationShown);
    highlight(
      marked ? (face ?? part?.element ?? target) : null,
      marked && !face ? (part?.surface ?? null) : null,
    );
  }

  function previewChanged() {
    refreshHighlight();
    for (const host of hosts.values())
      syncReadingRelation(host.marker, primaryReading(host.lfEntry));
    for (const button of readingMarginEntries.values())
      syncReadingRelation(button, button.lfChoice);
  }

  // A route to the card itself (`card`, records/thread/destination.js) opens it under either
  // choice of where threads open, as Back to the entry the user read it in does.
  /** @param {Entry} entry @param {ThreadChoice} choice @param {Element | null} control @param {string | null} [threadItem] @param {Pick<Parameters<ShowPreview>[0], "origin" | "accompanies" | "forced"> & {card?: boolean}} [options] */
  function showPreview(
    entry,
    choice,
    control,
    threadItem = null,
    { origin = null, accompanies = false, forced = false, card: asked = false } = {},
  ) {
    if (designModeActive() || !windowHoldsRail() || (threadsInPanel() && !asked))
      return null;
    const previous = card.selection();
    const disclosed =
      (previous?.disclosed && previous.entry.key === entry.key) ||
      (forced && !control?.checkVisibility() && expandedOptionsKey !== entry.key);
    const positioned = card.show({
      entry,
      choice,
      control,
      threadItem,
      origin,
      accompanies,
      forced,
      disclosed,
      prepare: () => {
        retirePreviewDisclosure(previous, entry);
        if (disclosed && expandedOptionsKey !== entry.key)
          setOptionsOpen(entry, true, { preservePreview: true });
        else if (forced && !control?.checkVisibility()) renderAnnotations.refresh();
        return accompanies ? control : threadMarginEntry(entry);
      },
    });
    previewChanged();
    return positioned;
  }

  // A press on a marker opens its card, or puts away the card it already shows. Where
  // no card stands, as on a window with no room for the rail or once the user has chosen
  // the panel for threads (header), the thread opens where every other route opens it
  // (records/thread/destination.js): the floating panel. Either
  // way the user lands where every opening puts them (records/thread/focus.js, `openingPart`).
  // A marker may stand for its thread's part rather than by it: by what a widget gives
  // in place of a part it hasn't drawn (readings/anchor-resolution.js, `standsIn`), or by a
  // closed box that hides the part (`faceOf`). A press on it asks for the part, so the
  // thread opens by travel, which opens the box or has the widget draw the part
  // (features/anchor-travel.js, `revealThread`) and lands where the thread then stands. A box
  // closed round the card it hid leaves that card selected, so the box is asked about
  // first. A window with no room for the card opens the thread in the floating panel,
  // which moves nothing on the page, so the press opens the box itself, as the
  // browser's find would, once the route has read where the user stood
  // (records/thread/destination.js) and before a reader that takes the thread lands, so that
  // reader's own view stays open. That route adds no history entry, so the entry the
  // user is on names what the box opened.
  /** @param {Entry} entry @param {ThreadChoice} choice @param {Element} button */
  function togglePinned(entry, choice, button) {
    const id = threadIdOf(choice);
    if (faceOf(entry)) {
      const place = threadsPlace(entry);
      const intent = retainUserIntent();
      void openPageThread(id, { intent });
      openFolds(place instanceof Element ? place : renderedParent(place), intent);
      return;
    }
    const selected = card.selection();
    if (selected?.entry.key === entry.key && selected.control === button) {
      closePreview();
      return;
    }
    if (standsIn(threadNamed(id)?.anchor, placedAt(id))) {
      void openPageThread(id);
      return;
    }
    const positioned = showPreview(entry, choice, button);
    if (positioned) card.focusThread(positioned);
    else void openPageThread(id, { travel: false });
  }

  // Closing the card hands a user who was in it on (dom/focus.js, `closeLayer`). A close
  // aimed at the card itself, its Close or its Escape, hands them back to the margin
  // entry it hangs from (`landOnEntry`); any other, a mode or a rerender, lets them go.
  // A user the thread pass is carrying with its thread to where it now stands is that
  // pass's to land (records/thread/focus.js, `carryingThreadPlace`), so the close places no one.
  const landOnEntry = layerLanding((/** @type {Element | null | undefined} */ button) =>
    handBack(button, ...(button?.lfEntry ? mapControlPlaces(button.lfEntry) : [])),
  );
  // A card keeps to its thread, not to the row it hangs from. Where a reading takes the
  // thread out of that row, the card goes after it: to the row it now stands in, as
  // after a revision rewrote the words it quoted, or, where it stands open outside the
  // margin, as in a widget's seat, it closes and the thread pass carries the user there
  // (records/thread/focus.js, `carryingThreadPlace`). Only a thread that has gone, as a
  // resolved one has, gives its place to another (`showNextAtTarget`). Answers whether
  // it placed the card. The card is already open, so it goes on under either choice
  // of where threads open (`showPreview`, `card`). In its new row the thread opens as
  // any opening does, so a reader who had read back in a long transcript lands where
  // an opening lands; a card session kept across rows lost the quote a revision adds
  // under the head line. A user the thread pass is carrying is that pass's to place, so
  // for them the card only closes: a render can read the thread in a row for a moment
  // before its widget seats it again, and opening the card there would take them off the
  // reply they are writing.
  /** @param {NonNullable<PreviewSelection>} selected */
  function followCardThread(selected) {
    const id = selected.choice.items.find((item) => item.id === selected.threadItem)
      ?.thread.id;
    const thread = id ? threadNamed(id) : undefined;
    if (
      id &&
      !carryingThreadPlace(focused()) &&
      threadEntry(id) &&
      openInlineThread(id, { unfold: false, card: true })
    )
      return true;
    if (!thread || thread.resolved) return false;
    closePreview();
    return true;
  }
  // A card whose thread has gone and left its row empty shows the next thread at its
  // target: the one `threadEntryAt` picks for a keyboard arrival there, which may stand
  // on an enclosing target. Within a row, the next thread takes the place of one that
  // has gone in the same way (thread-preview.js, `buildThreadCard`). A target's rows,
  // such as one for a quoted phrase and one for the whole paragraph, are one place to
  // the user (header), so a user in the card stays in it. With no thread left there,
  // the card closes and lets the user go beside the target, as its Escape does
  // (`keyboardRung`).
  /** @param {Element | null} target */
  function showNextAtTarget(target) {
    const at = target?.isConnected ? target : null;
    const entry = at && threadEntryAt(at);
    const choice = entry && threadReading(entry);
    if (
      !(choice && openInlineThread(threadIdOf(choice), { unfold: false, card: true }))
    )
      closePreview(at ? () => letGo(at) : undefined);
  }
  /** @param {(control?: Element | null) => unknown} [land] */
  function closePreview(land = () => letGo()) {
    const button = card.selection()?.control;
    const at = focused();
    const heldInside = currentLocationIn(preview) && !carryingThreadPlace(at);
    closeLayer(() => card.close(), heldInside && (() => land(button)));
  }
  // A card a window narrowed past the room for the rail gives its thread to where every
  // route now opens it (`showPreview`), the floating panel, and a user in it goes along:
  // the reply they are writing, the row itself with its caret and undo history
  // (records/thread/replies.js, `releaseReplies`), or the thread. A widened window gives it back
  // (records/thread/destination.js, `returnToPage`).
  function yieldPreview() {
    const id = drawnThreadId(card.thread());
    const inCard = currentLocationIn(preview);
    const replying = card.replying();
    const intent = retainUserIntent();
    releaseReplies(preview);
    closePreview(() => {});
    if (id)
      void openPageThread(id, {
        part: replying ? "reply" : "thread",
        focus: inCard,
        travel: false,
        scroll: false,
        intent,
      });
  }
  /** @param {PreviewSelection} previous @param {Entry | null} [next] */
  function retirePreviewDisclosure(previous, next = null) {
    if (
      previous?.disclosed &&
      previous.entry.key !== next?.key &&
      expandedOptionsKey === previous.entry.key
    )
      setOptionsOpen(null, false, { preservePreview: true });
  }
  /** @param {PreviewSelection} selection */
  function closedPreview(selection) {
    retirePreviewDisclosure(selection);
    previewChanged();
  }

  // The thread view, for the owners that open and close it from outside. What
  // takes it off again is the Page Map's own Escape step, read off the card that is open
  // rather than off whatever put it up. The view's own close control, pressed by
  // pointer, hands focus to the margin entry the view hangs from, since that is where
  // the pointer is.
  const inlineThreadView = {
    showing: () => previewOpen(),
    dismiss: () => closePreview(),
  };

  // The card, which the user is either inside or standing at the entry of. It is
  // hoisted into the chrome while anchored to a target, so it counts as chrome for which
  // surface holds focus and as page-anchored for where the user lands.
  //
  // The card is one step, from inside it as from the entry it hangs from or the target
  // it accompanies: the press takes it down and leaves the user beside its target. Tab
  // goes on from there, so into a target's own controls, such as an ask's options,
  // with the card coming back beside them, and a walk resumes from that thread.
  // One press is on trial, while the user tries it in use. Rejected:
  // a middle step out onto the target with the card still up, which only the focus
  // ring tells apart from the card: after a click its first press leaves the card up and
  // only draws a ring on the target. What that step reached is a Tab away, and the keys
  // a target forwards, such as an option's number, answer from inside the card. If
  // the trial fails, `git log -S '"back to element"'` finds the step to restore.
  // A cluster the user unfolded themselves and opened the card from is a level of
  // their own under the card, and the card hands back to it instead (below).
  const unfoldedUnder = () => {
    const entry = card.selection()?.control?.lfEntry;
    return Boolean(
      entry &&
      expandedOptionsKey === entry.key &&
      expandedOptionsKey !== forcedInlineOptionsKey() &&
      optionsRung(),
    );
  };
  // The target a close from inside the card lands beside, where it is still drawn.
  const besideTarget = () => {
    const target = targetFor(card.selection()?.entry);
    return currentLocationIn(preview) && target?.isConnected && target.checkVisibility()
      ? target
      : undefined;
  };
  function keyboardRung({ atFocus = true } = {}) {
    const active = focused();
    const host = closestAcross(active, "[data-lf-margin-for]");
    const selectedControl = card.selection()?.control;
    // A press on the target leaves the card up and the user holding nothing, which
    // is still standing at the card's target: the card is theirs to take down.
    const nowhere = !active || active === document.body;
    if (
      !previewOpen() ||
      (atFocus &&
        !nowhere &&
        !renderedUnder(active, preview) &&
        !(selectedControl && host?.contains(selectedControl)))
    )
      return null;
    return {
      root: preview,
      title: "dismiss thread",
      // Where it lands turns on whether a level of the user's own stands under it. A
      // cluster they unfolded themselves is that level, and it folds the moment focus
      // leaves the margin, so the close hands them back to the entry the card hangs
      // from and the fold is the next press. With no such cluster — the walk's own
      // reveal folds with the card, and a bare marker has none — the entry is a control
      // they may never have focused, a `t` from the page having put the card up
      // without going near the margin, so the landing is the page it is anchored to.
      //
      // Under it means on the entry this card would land on. A cluster left unfolded on
      // another entry stands beside the card, not beneath it — the card retains the
      // margin's focus while it is up, so a `t` walk carries the card away from the
      // cluster and leaves it open — and landing on this entry would hand the next
      // press a fold that teleports focus somewhere third. So the question goes to
      // `optionsRung`, the step that would actually answer next, which also declines
      // for a host that has gone or an entry whose own state holds its actions open.
      // The step lands the user wherever they were, the page their press displaced
      // included, so its landing is the close's own rather than one for a user inside.
      out: () => {
        const currentLocation = unfoldedUnder();
        const button = card.selection()?.control;
        const target = besideTarget();
        closeLayer(
          () => closePreview(),
          currentLocation ? () => landOnEntry(button) : () => letGo(target),
        );
      },
    };
  }

  // The cluster the user unfolded is page-side state rather than a layer of the card,
  // so it answers from the ladder wherever they are — the card they opened from
  // it lands them out on the page, and the fold would otherwise be reachable only by
  // Tabbing back into the margin. It comes off after anything standing over the page and
  // before the page itself, beside the selection, and lands on the entry it hangs from,
  // which is the container it is part of.
  //
  // Once a contribution is engaged, its complete and escape controls are open because of
  // semantic state rather than because the user disclosed the secondary drawer. That
  // state consumes the earlier disclosure step: Escape leaves the action the user is
  // being on instead of first pretending to close controls that remain open by
  // contract.
  function optionsRung() {
    const key = expandedOptionsKey;
    const host = key === null ? undefined : hosts.get(key);
    if (!host?.lfEntry || host.lfEntry.key !== expandedOptionsKey) return null;
    if (entryEngaged(host.lfEntry)) return null;
    // A cluster the walk unfolded to hang the card from is the card's, and folds with it.
    if (expandedOptionsKey === forcedInlineOptionsKey()) return null;
    return {
      root: host,
      title: "close options",
      out: () =>
        setOptionsOpen(host.lfEntry, false, { land: landOnToggle(host.lfEntry) }),
    };
  }
  pageRung("margin options", optionsRung);

  // The card's way out stands ahead of the reaction and navigation modes, without
  // another keydown listener of its own.
  const pageMapRung = (atFocus = true) => keyboardRung({ atFocus }) ?? null;
  pageScope("page map", {
    title: "In the margin",
    root: () => pageMapRung()?.root ?? document,
    when: () => Boolean(pageMapRung(false)),
    at: () => Boolean(pageMapRung()),
    rows: [
      {
        id: "margin.back",
        touch: false,
        keys: ["Escape"],
        title: "dismiss thread",
        commandReferenceWhen: () => Boolean(pageMapRung(false)),
        when: () => Boolean(pageMapRung()),
        run: () => pageMapRung()?.out(),
      },
    ],
  });

  /** @param {Item} item @param {Entry} entry @param {{focusMap?: boolean}} [options] */
  function activate(item, entry, { focusMap = true } = {}) {
    if (expandedOptionsKey && expandedOptionsKey !== entry.key)
      setOptionsOpen(entry, false);
    const landsOnTarget = focusMap && !entryHasMarginHost(entry);
    // A Page Map-only location has no margin entry to receive the handoff. Reveal its
    // target first, then lend that authored element a programmatic tab stop so keyboard
    // focus and the visible arrival name the same place.
    closeLayer(
      () => {
        closePreview();
        leavePageMap();
      },
      focusMap &&
        (() => {
          if (!landsOnTarget) return handBack(...mapControlPlaces(entry));
          inventory.activate(item, { travel: false });
          const target = targetFor(entry);
          if (target?.isConnected) focusDestination(target, "move");
        }),
    );
    // A press in the margin opens what it names where the user stands, a draft as well
    // as a thread (`openThreadChoice`), so it adds no Back step.
    if (!landsOnTarget) inventory.activate(item, { travel: false });
  }

  /** @param {Entry} entry @param {Element} button */
  function openThreadChoice(entry, button) {
    const choice = threadReading(entry);
    if (!choice) return;
    if (expandedOptionsKey && expandedOptionsKey !== entry.key)
      setOptionsOpen(entry, false);
    togglePinned(entry, choice, button);
  }

  // `unfold: false` is a card that accompanies where the user is rather than one
  // they asked for: it hangs from the cluster's visible marker instead of unfolding the
  // cluster to reach the thread's own entry. Where the cluster shows but holds neither
  // on its face, as a suggestion's shows its Accept, the card unfolds it and folds it
  // again on closing; a cluster the page withholds shows no card.
  // A package's reading names its id only within its contribution, so a thread is
  // found among an entry's threads alone.
  /** @param {string} id */
  const threadEntry = (id) => {
    const itemId = marginThreadItem(threadNamed(id));
    return pageInventory.find((candidate) =>
      threadReading(candidate)?.items.some((item) => item.id === itemId),
    );
  };
  /** @param {Element | null | undefined} control */
  const shown = (control) => (control?.checkVisibility() ? control : null);
  // The margin control standing for a thread where the margin shows one: the thread's
  // own entry, else the marker of the cluster folded over it.
  /** @param {Entry} entry */
  const shownEntryControl = (entry) =>
    shown(threadMarginEntry(entry)) ?? shown(hosts.get(entry.key)?.marker);
  /** @param {string} id @param {Pick<Parameters<ShowPreview>[0], "origin"> & {unfold?: boolean, card?: boolean}} [options] */
  function openInlineThread(
    id,
    { origin = null, unfold = true, card: asked = false } = {},
  ) {
    const itemId = marginThreadItem(threadNamed(id));
    const entry = threadEntry(id);
    if (!entry || designModeActive()) return null;
    const choice = threadReading(entry);
    if (!choice) return null;
    const marker = unfold ? null : shownEntryControl(entry);
    if (!unfold && !marker && !shown(hosts.get(entry.key))) return null;
    const button = marker ?? threadMarginEntry(entry);
    const positioned = showPreview(entry, choice, button, itemId, {
      origin,
      accompanies: !unfold,
      forced: true,
      card: asked,
    });
    const thread = card.thread();
    return thread && positioned && { thread, presented: positioned };
  }

  // The row's acknowledgment face is read out of the published state projection rather
  // than the receipt paint. A repaint driven from the paint instead ran inside the
  // panel render the application performs *before* reconciliation, which is early enough
  // to read a candidate the same read is about to reject — and it ran inside a dispatch,
  // where the fault that candidate throws is reported as an uncaught page error rather
  // than rejecting the read.

  // The margin packs its rows a frame after anything moves them — a row registering,
  // the column resizing under a diagram that finished or a disclosure that opened — and
  // margin-layout.js says when it has moved the rows, and the card follows in that
  // same frame. comment-placement.js clears the renewed row only where the full
  // preferred message width fits beyond it; otherwise the message may cover it.

  // The selection belongs to the reading, not to focus or a particular feature's
  // control. Resolve it through the same inventory that decides which reading is the
  // visible marker and which is an unfolded option, then paint one shared state on the
  // compact projection. An open disclosure continues to use aria-expanded instead.
  /** @param {Iterable<{target: Element | null, kind: import("../../base/contribution-model.js").ContributionKind}>} selections */
  function paintSelectedMarginEntries(selections) {
    // The trace reads current location as drawn too (`refreshHighlight`), which a press's end
    // moves with no focus change to say so.
    refreshHighlight();
    /** @type {Set<HTMLElement>} */
    const selected = new Set();
    // A target's own row and each pointed thread's row (groupFor) are all about it.
    for (const selection of selections)
      for (const entry of pageInventory) {
        if (targetFor(entry) !== selection.target) continue;
        const control = readingMarginEntry(entry, selection.kind);
        if (control?.isConnected) selected.add(control);
      }
    for (const control of selectedReadingCarriers)
      if (!selected.has(control)) syncContributionSelection(control, false);
    for (const control of selected) syncContributionSelection(control, true);
    selectedReadingCarriers = selected;
  }

  // ---------- the card goes where the user is ----------
  // A thread belongs to the target it is about, so a user is at that target from
  // any side of it: the target or anything inside it, its margin cluster, or the card
  // showing its threads. The card shows the threads of the target the user is at,
  // which is what lets both be up at once, and goes when they move anywhere else on the
  // page, let go, or press outside all three. Keyboard focus passing through the chrome
  // at large — the floating panel, its views — is working on the page rather than a place on it,
  // and leaves the card; a press anywhere else is the user's attention moving, and
  // takes it, as a press on another page place does.
  //
  // Arrival through the keyboard shows the card, as arrival through Tab unfolds a
  // cluster; a pointer that lands on a control in a commented block asked for that
  // control, and the mark and the marker are its way to the thread.
  /** @param {ThreadChoice} choice */
  const threadIdOf = (choice) => choice.items[0].thread.id;
  // The thread a margin entry stands for, the one its card shows first, or null.
  /** @param {Element | null} node */
  const entryThread = (node) => {
    if (under(node, preview) && previewOpen()) {
      const selected = card.selection();
      const item =
        selected &&
        threadReading(selected.entry)?.items.find(
          (candidate) => candidate.id === selected.threadItem,
        );
      if (item) return item.thread.id;
    }
    const entry = closestAcross(node, ".lf-margin-entry")?.lfEntry;
    const choice = entry && threadReading(entry);
    return choice ? threadIdOf(choice) : null;
  };
  // The thread whose margin entry the pointer is on, the one its card shows first, or null.
  const pointedThread = () => {
    const entry = hoveredHost?.isConnected ? hoveredHost.lfEntry : null;
    const choice = entry && threadReading(entry);
    return choice ? threadIdOf(choice) : null;
  };
  /** @param {ThreadChoice} choice */
  const threadIdsOf = (choice) => choice.items.map((item) => item.thread.id);
  // Only a widget's own placement takes the thread's page position. The same card DOM
  // drawn in the margin or by a primary reader leaves that position and its margin
  // preview available.
  const seatedOnPage = claimed;
  // The innermost target holding the node whose threads the card would show. A thread is
  // about exactly its anchor's target (header), reached from anywhere
  // inside it and never from outside: after `m` the user is on the obligation element, so
  // the card shows a thread on the obligation but not one on its options or a phrase in its
  // heading. Treating an obligation as one target for its threads is a possible refinement. It
  // belongs where a thread's target is decided (anchor-placement), so every
  // reader keeps one definition, not in this or any other single reader.
  // Read the page target represented by the node (records/current-target.js), so chrome that shows a page
  // target, such as a comment note, arrives at that target as its own content does.
  // A target with pointed threads or quoted passages (groupFor) has a row for each:
  // being inside a pointed row takes that thread, and being elsewhere on the
  // target takes the row the card already shows for it, else its own row, or a pointed
  // or quoting one where it has none. A passage cannot receive focus, so the card's
  // row is what keeps returning to the target from switching which passage it shows.
  // Subject identity comes from the inventory even where a widget owns its seat.
  /** @param {Element | null} node */
  const threadEntryAt = (node) => {
    const ids = threadIdsAt(node);
    /** @param {Entry} entry */
    const here = (entry) => {
      const choice = threadReading(entry);
      return (
        choice &&
        threadIdsOf(choice).some((id) => ids.includes(id)) &&
        !seatedOnPage(threadIdOf(choice))
      );
    };
    const shown = previewOpen() && card.selection()?.entry.key;
    return (
      pageInventory.find((entry) => entry.key === shown && here(entry)) ??
      pageInventory.find(here) ??
      null
    );
  };
  // A folded cluster opens while the keyboard arrives at its target, as it does when
  // the keyboard arrives on its toggle: what the user is at offers its actions, and
  // an obligation's digits name them. It folds again when they move anywhere else but in the
  // cluster itself, where focus keeps it open (the fold beside `arriveAtCluster`).
  /** @type {string | null} */
  let currentLocationUnfolded = null;
  // The arrivals below are the keyboard's: the user's latest input was a key, not a
  // press (dom/focus.js, `pressLed`), since a press asks only for what it lands on. A Tab is
  // one, and so is any route a key began, or the runtime putting them back after one.
  const byKeyboard = () => !pressLed();
  /** @param {Element | null} active */
  function unfoldCurrentLocation(active) {
    const host = active && closestAcross(active, "[data-lf-margin-for]");
    if (host?.lfEntry?.key === currentLocationUnfolded) {
      currentLocationUnfolded = null;
      return;
    }
    const state = {
      expandedKey: expandedOptionsKey,
      expandedOwner: expandedOptionsOwner,
    };
    const place = active && !host && byKeyboard() && arrivalOf(active);
    const entry = place
      ? pageInventory.find(
          (candidate) =>
            folded(candidate) &&
            canFold(candidate, state) &&
            under(place, targetFor(candidate)),
        )
      : null;
    if (entry?.key === currentLocationUnfolded) return;
    if (currentLocationUnfolded && expandedOptionsKey === currentLocationUnfolded)
      setOptionsOpen(null, false, { preservePreview: true });
    currentLocationUnfolded = null;
    if (!entry || expandedOptionsKey === entry.key) return;
    setOptionsOpen(entry, true, { preservePreview: true });
    currentLocationUnfolded = entry.key;
  }
  // A keyboard arrival whose row the page still withholds, as one in a pane the arrival
  // is scrolling to, has nothing to hang its card from yet, so the card it replaces
  // goes now and its own waits for the margin's next layout to show the row. Standing
  // anywhere else, hiding the annotations, or a pointer mode ends the wait.
  /** @param {Element} node @param {Entry} entry */
  function accompany(node, entry) {
    awaitingRow = null;
    const choice = threadReading(entry);
    if (choice && openInlineThread(threadIdOf(choice), { unfold: false })) return;
    if (previewOpen() && card.selection()?.entry.key !== entry.key) closePreview();
    awaitingRow = node;
  }
  function accompanyShownRow() {
    const node = awaitingRow;
    awaitingRow = null;
    if (
      !node ||
      focused() !== node ||
      previewOpen() ||
      annotationsHidden() ||
      designModeActive()
    )
      return;
    const entry = arrivalOf(node) && threadEntryAt(node);
    if (entry) accompany(node, entry);
  }
  function followCurrentLocation() {
    awaitingRow = null;
    refreshHighlight();
    const active = focused();
    unfoldCurrentLocation(active);
    if (
      !active ||
      active === document.body ||
      renderedUnder(active, preview) ||
      designModeActive()
    )
      return;
    const host = closestAcross(active, "[data-lf-margin-for]");
    if (host) {
      if (previewOpen() && host.lfEntry?.key !== card.selection()?.entry.key)
        closePreview();
      return;
    }
    const entry = arrivalOf(active) && threadEntryAt(active);
    if (!entry) {
      if (previewOpen() && !inChrome(active)) closePreview();
      return;
    }
    if (previewOpen() && card.selection()?.entry.key === entry.key) return;
    if (byKeyboard()) accompany(active, entry);
    else if (previewOpen()) closePreview();
  }
  // Letting go of where the user is leaves them nowhere, which takes the
  // card with it (`declareRelease`). A landing on the page that is not a let-go — `g p`,
  // a surface closing — leaves the card beside the target it is about.
  declareRelease(() => {
    if (previewOpen()) closePreview();
  });
  // A press away from the card puts it away (dom/focus.js, `onPressAway`).
  /** @param {EventTarget[]} path */
  const pressedAway = (path) => {
    if (!previewOpen()) return false;
    // A pointer mode reinterprets a press on the page as a stroke or an interface
    // comment, so only a press inside the card retains its current location.
    const selected = card.selection();
    const currentTargets = pointerModeActive()
      ? [preview]
      : [
          preview,
          selected ? hosts.get(selected.entry.key) : null,
          targetFor(card.selection()?.entry),
        ];
    if (currentTargets.some((node) => node && path.includes(node))) return false;
    return !path.some(inRetainedContext);
  };

  /** @param {Element | null} target */
  const marginEntryChoices = (target) => clusterMarginEntries(marginEntryHost(target));
  // The conversation accompanying a page target while no Thread holds focus.
  // Core reads held identity first, including inside widget shadow roots.
  const accompaniedThreadHere = () => card.accompanied();
  // The page target this owner's chrome shows (records/current-target.js): a margin cluster
  // control's and the card's — its threads and its own controls.
  declareSide((node) => {
    const projected = marginTargetAt(node);
    if (projected) return projected;
    if (under(node, preview)) return targetFor(card.selection()?.entry);
    return null;
  });
  // A live revision may replace the browser document, and DOM identity cannot carry a
  // user in margin chrome across that. Carry the target and margin-entry keys
  // instead; this owner alone can revalidate those keys against the new projection. An
  // open card's thread opens again where any thread opens (records/thread/destination.js),
  // which takes the card only while the arriving revision draws its passage. A card
  // that accompanied the target the user was on, with the user outside the card,
  // comes back only beside that target's marker (`openInlineThread`, `unfold: false`).
  // A reply being written in the card carries its thread back itself (features/version.js,
  // `restoreEditingContinuity`), so the card is left to it.
  function captureCurrentLocation() {
    const active = focused();
    const host = closestAcross(active, "[data-lf-margin-for]");
    const control = active?.closest(".lf-margin-entry");
    const selected = card.selection();
    const entry = selected?.entry ?? host?.lfEntry;
    if (!entry) return null;
    /** @type {MarginLocation} */
    const currentLocation = {
      entry: entry.key,
      preview:
        selected && previewOpen() && !card.replying()
          ? { thread: selected.threadItem, accompanies: selected.accompanies }
          : null,
      // Where the user is in the card, by the key history names it by (records/carry.js).
      focus: under(active, preview)
        ? { kind: "preview", key: focusKey(active) }
        : control && host?.contains(control)
          ? {
              kind: "entry",
              key: contributionEntryRecord(control).key,
              owner: contributionEntryRecord(control).owner ?? null,
            }
          : null,
    };
    return currentLocation.preview || currentLocation.focus?.kind === "entry"
      ? currentLocation
      : null;
  }

  /** @param {MarginLocation | null} currentLocation @returns {Promise<boolean>} */
  async function restoreCurrentLocation(currentLocation) {
    if (!currentLocation || typeof currentLocation.entry !== "string") return false;
    const entry = pageInventory.find(
      (candidate) => candidate.key === currentLocation.entry,
    );
    if (!entry) return false;
    const shown = currentLocation.preview
      ? restoreCard(entry, currentLocation.preview, currentLocation.focus)
      : false;
    return currentLocation.focus?.kind === "entry"
      ? restoreEntryFocus(entry, currentLocation.focus)
      : await shown;
  }

  /** @param {Entry} entry @param {SavedPreview} preview @param {SavedFocus | null} focus
   * @returns {boolean | Promise<boolean>} */
  function restoreCard(entry, { thread, accompanies }, focus) {
    const items = threadReading(entry)?.items ?? [];
    const item = items.find((candidate) => candidate.id === thread) ?? items[0];
    if (!item) return false;
    const id = item.thread.id;
    // A revision installed in place keeps the card, and its reading, where it still has
    // somewhere to stand.
    const selected = card.selection();
    const kept =
      selected !== null &&
      selected.entry.key === entry.key &&
      selected.threadItem === item.id;
    if (kept && card.hasPlacement()) return true;
    if (kept) closePreview();
    const inCard = focus?.kind === "preview";
    if (accompanies && !inCard) return Boolean(openInlineThread(id, { unfold: false }));
    // Where the page no longer shows the passage, as when a revision closed a tab or
    // disclosure over it or hid it, or the window narrowed past the margin since the
    // user left the card, the floating panel shows the thread: a reveal would move the
    // page under a reader who asked for nothing, and a card with no passage to stand
    // beside never places. A user who was in the card remains in the thread wherever it
    // opens.
    const intent = retainUserIntent();
    const opened = openPageThread(id, {
      part: "thread",
      focus: inCard,
      travel: false,
      scroll: false,
      intent,
    });
    return opened.then((destination) => {
      if (focus?.kind === "preview" && focus.key && destination)
        focusByKey(
          focus.key,
          () => destination,
          (named) => named !== destination && intent(),
        );
      return Boolean(destination);
    });
  }

  /** @param {Entry} entry @param {Extract<SavedFocus, {kind: "entry"}>} focus */
  function restoreEntryFocus(entry, focus) {
    const host = hosts.get(entry.key);
    const control = clusterMarginEntries(host).find(
      (candidate) =>
        contributionEntryRecord(candidate).key === focus.key &&
        (contributionEntryRecord(candidate).owner ?? null) === focus.owner,
    );
    if (!control) return false;
    if (focused() === control) return true;
    // Roving tabindex is painted in the margin's next layout frame. The semantic
    // destination is already known here, so lend it a stop if that frame has not run.
    focusDestination(control, "return");
    return true;
  }

  // The margin's parts into the chrome, once it is mounted (leaf.js): the map button beside
  // the version picker, then its own parts in the root.

  function mount() {
    onPageModeEnter(({ keepsView }) => {
      if (!keepsView && previewOpen()) closePreview();
    });
    mountMarginLayer(toolbar, nav);
    card.mount(() => closePreview(landOnEntry));
    document.addEventListener("lf-margin-layout", () => {
      rowsChanged = true;
      accompanyShownRow();
      card.place();
      // The pass may have moved the marker focus is on (`nameFocusedMarker`).
      nameFocusedMarker();
    });
    // A drop is the change's own to put right: the margin follows where the user is.
    onCurrentLocation((_node, cause) => {
      if (cause === "drop") return;
      queueMicrotask(followCurrentLocation);
    });
    // Ahead of the document, where a mode claims its presses before anyone else hears
    // them: whatever a press becomes, it is still the user's attention moving. A press
    // away from the card, or from the cluster whose options stand unfolded, puts it away.
    onPressAway(pressedAway, () => closePreview());
    const unfolded = () =>
      expandedOptionsKey === null ? null : (hosts.get(expandedOptionsKey) ?? null);
    onPressAway(
      (path) => {
        const host = unfolded();
        return host !== null && !path.includes(host) && !path.some(inRetainedContext);
      },
      () => setOptionsOpen(null, false),
    );
    watchRoom(() => scheduleRoving());
    window.addEventListener("resize", () => scheduleWidthRender());
    renderAnnotations();
    // Before the foreground, whose chips anchor to the margin's rows (base/chrome.js). The
    // card needs no place of its own: floating.js positions it, and its Tab route
    // follows its entry wherever it stands (thread-preview.js).
    move(chromeRoot, nav, chromeForeground);
  }
  return {
    pageMapActive: () => availableRows().some((row) => row === focused()),
    /** @param {Entry} entry */
    releaseForMap: (entry) => {
      if (expandedOptionsKey && expandedOptionsKey !== entry.key)
        setOptionsOpen(entry, false);
      closePreview();
    },
    /** @param {Entry | null} entry */
    mapFocusTarget: (entry) => {
      const visible = visibleRows();
      return entry
        ? (hosts.get(entry.key)?.marker ?? null)
        : (visible.find((row) => row.tabIndex === 0) ?? visible[0] ?? null);
    },
    targetFor,
    paint: renderNow,
    flushLayout: layoutMarginRows,
    scheduleThreadPreviewPosition: card.schedulePosition,
    marginTargetAt,
    marginEntryContextContains,
    focusForNavigation,
    presentedControl,
    openMarginEntryOptions,
    visibleMarginEntries,
    marginEntryKind,
    activateMarginEntry,
    entryThread,
    pointedThread,
    inlineThreadView,
    keyboardRung,
    optionsRung,
    openInlineThread,
    threadPreview: {
      open: openInlineThread,
      focusTarget: card.focusTarget,
      accompanied: accompaniedThreadHere,
      shown: card.shownThread,
      close: closePreview,
      control: (/** @type {string} */ id) => {
        const entry = threadEntry(id);
        return entry ? shownEntryControl(entry) : null;
      },
    },
    paintSelectedMarginEntries,
    marginEntryChoices,
    captureCurrentLocation,
    restoreCurrentLocation,
    mount,
  };
}
