/* Overlay annotation clusters and contextual Thread cards.

   The application supplies the neutral annotation inventory and its live target/action
   directory. This renderer selects clusters and controls from those readings; it does
   not gather Threads, the On lists, workflows or contributed actions. Shared contribution
   controls retain native entries across page and Thread seats. This renderer's
   cluster view owns direct/disclosed child order; margin-layout.js owns rail/pin posture,
   lanes and packing; margin-roving.js owns the rail's roving tab stop, row visibility and
   reveal, cluster focus arrival, and arrow walking. Page Map consumes the inventory
   independently of this renderer.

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

   The card stands on windows wider than a phone's 40rem breakpoint
   (readings/content-layout.js, `windowHoldsCard`), whether or not the margin rail stands,
   and only while the user hasn't chosen the floating panel for threads
   (records/thread/threads-in-panel.js), but for a route to the card itself, as Back to an entry
   the user read a card in is (records/thread/destination.js, `reader: "card"`). Where it can't
   stand no card opens (`showPreview`) and
   nothing accompanies a target, so under that choice an arrival opens no thread by
   itself, as on a phone; every route to a thread, a press on its marker included,
   opens it where a thread the page draws no view of opens (records/thread/destination.js): the
   floating panel. On a phone-width window, the panel holds a whole thread
   full-width from the window's foot, its passage quoted at its head and Show on page
   taking the user to the passage itself. A card open as a narrowing window crosses that
   floor goes there too (`yieldPreview`), and a widening one gives the thread back to a
   card under the cards choice (destination.js, `returnToPage`). The user chose keeping
   cards down to 40rem (so desktop sidecars and split windows keep submitted comments
   beside their targets without jumping into the bottom panel) over requiring room for the
   margin rail, while keeping the bottom panel at phone widths (`<= 40rem`). Keeping cards
   from 641px to 957px means a tall card placed above or below a full-width target can
   shift back over its target's top border and pin when vertical room runs out. On a
   phone, the panel's cost is that it covers most of the
   window, so the passage shows there only in the quote and in the strip above the
   panel, where a route that travels brings it (records/thread/destination.js), until Show on
   page.

   Each frozen cluster model names controls by contribution and entry identity. The cluster
   view retains their native nodes, so a state refresh cannot cancel a held pointer or move focus.
   A print-media render is deferred until screen media returns because print removes the
   injected controls and cannot supply their geometry.

   This owner holds margin geometry and disclosure. The application's annotation
   pass owns refresh, clocks, contribution updates and print deferral; local geometry
   gestures request that same pass. Mount binds the overlay's mechanical lifecycle. */

import { createThreadPreview } from "./thread-preview.js";
import {
  advanceCardIntent,
  findThreadEntry,
  pickThreadEntryForTarget,
  resolveCard,
  type CardIntent,
} from "./margin-place.js";
import { clusterMarginEntries, createMarginRoving } from "./margin-roving.js";
import { onPageModeEnter } from "../../dom/page-modes.js";
import { windowHoldsCard } from "../../readings/content-layout.js";
import { threadsInPanel } from "../../records/thread/threads-in-panel.js";

import { afterScript } from "../../base/rendering.js";
import { nextRender } from "../../lib/frame-pass.js";
import { spokenSubject, countedKind } from "../../base/contribution-model.js";
import { counted } from "../../lib/words.js";
import {
  flushMarginLayout,
  layoutMarginRows,
  marginColumn,
  mountMarginLayer,
  registerMarginRow,
  standsWithheld,
  unregisterMarginRow,
} from "./margin-layout.js";
import { standsFolded } from "./pin-seating.js";

import { clockNow } from "../../state/presence.js";
import {
  contributionEntry,
  contributionEntryRecord,
  contributionEntrySource,
  contributionPreview,
  presentContributionReading,
  activateContributionControl as activateSharedContribution,
  syncContributionSelection,
} from "../../features/contribution-controls.js";
import {
  entryEngaged,
  focusedOfferOf,
  readingKey,
  readingChoices,
  primaryReading,
  threadReading,
  entryHasMarginHost,
  canFold,
  markerFace,
  readingFace,
  readingLabel,
  readingState,
  readingBehavior,
  awaitingUser,
  unreadIn,
  unreadOnUser,
  hasDrafts,
  readingContext,
  spokenContext,
  clusterProjection,
} from "../../features/margin-model.js";

import { move } from "../../dom/dom-move.js";

import {
  declareRelease,
  handBack,
  layerLanding,
  letGo,
  closeLayer,
} from "../../dom/focus-layers.js";
import {
  focusDestination,
  onCurrentLocation,
  pressLed,
  focused,
  currentLocationIn,
} from "../../dom/focus.js";
import { holdFocus } from "../../dom/focus-holds.js";
import { onPressAway } from "../../dom/press.js";
import { focusByKey, focusKey } from "../../records/carry.js";
import { scrollToElement } from "../../features/anchor-travel.js";

import { generatedElement } from "../../dom/widget-elements.js";
import { el } from "../../lib/elements.js";
import { offerActionElement } from "../../lib/controls.js";
import { keeps, keepsHidden } from "../../lib/keeps.js";

import { nativePress } from "../../dom/keyboard/bindings.js";

import { readingRegionFor } from "../../readings/reading-regions.js";

import { pageRung, pageScope } from "../../dom/keyboard/register.js";
import {
  nativeLayerHolding,
  skipped,
  renderedUnder,
  under,
  closestAcross,
} from "../../lib/shadow-tree.js";

import { annotationsHidden, annotationsHiddenAtom } from "../annotation-layer.js";
import { repaint } from "../../dom/repaint.js";
import { chromeRoot, chromeForeground } from "../../base/chrome.js";
import { arrivalOf, declareSide } from "../../records/current-target.js";
import { drawnThreadId } from "../../records/thread/selectors.js";
import { standsIn, visualAt } from "../../readings/anchor-resolution.js";
import { paintTrace } from "../../readings/target-paint.js";
import { outlineChange } from "../../features/margin-bars.js";

import { threadNamed, threadStateAtom } from "../../records/thread/state.js";
import { placedThread } from "../../records/thread/placement.js";
import { draftPreview, threadPreview } from "../../records/thread/messages.js";
import { draftsAtom } from "../../records/drafts.js";
import {
  carryingThreadPlace,
  currentLocationThreadId,
} from "../../records/thread/focus.js";
import { elementById } from "../../readings/passages.js";
import {
  createStateAtom,
  invalidate,
  invalidation,
  readAtom,
  type AtomRead,
} from "../../base/state-atom.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { Atom } from "/vendor/effect-ui.js";

import { claimedThreadsAtom } from "../../records/thread/surfaces.js";
import { scrollThreadIntoView } from "../../records/thread/reply-landing.js";

import { createMarginClusterViews } from "./margin-cluster-view.js";
import { createWritingBeacon } from "./writing-beacon.js";

import { agentAtom } from "../../state/semantic-state.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import { inChrome } from "../../base/ui-marks.js";
import type {
  InventoryEntry as Entry,
  PageMapCommands,
} from "../../features/annotation-inventory.js";
import type {
  ReadingChoice as Choice,
  ThreadChoice,
  AnnotationItem as Item,
} from "../../features/margin-model.js";
import type { ContributionOffer } from "../../features/contributions.js";
import type { ContributionKind } from "../../base/contribution-model.js";
import type { FocusKey } from "../../records/carry.js";
import type { UserIntent } from "../../dom/user-intent.js";
import type { createThreadDestinations } from "../../records/thread/destination.js";
import type { createAnchorPaint } from "../anchor-paint.js";
import type { Item as ClusterItem } from "./margin-cluster-view.js";
import type { MarginHost as Host } from "./margin-roving.js";

type ReadingNode = HTMLElement & { lfEntry: Entry; lfChoice: Choice };
type Projection = ReturnType<typeof clusterProjection<ContributionOffer>>;
type PreviewDependencies = Parameters<typeof createThreadPreview>[0];
type ShowPreview = ReturnType<typeof createThreadPreview>["show"];
type FocusReading = {
  focusedPrimary: boolean;
  focusedOption: boolean;
  focusedToggle: boolean;
  restore: ReturnType<typeof holdFocus>;
};
type SavedFocus =
  | { kind: "entry"; key: string | undefined; owner: string | null }
  | { kind: "preview"; key: FocusKey | null };
type SavedPreview = { thread: string; threadId?: string; accompanies: boolean };
type MarginLocation = {
  entry: string;
  preview: SavedPreview | null;
  focus: SavedFocus | null;
};
type Place = { index: number; of: number; position: number | null };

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
  renderMarginThread,
  marksFor,
  openInPanel,
}: Omit<
  PreviewDependencies,
  "onClose" | "placedAt" | "inventoryAtom" | "controlFor"
> & {
  refreshInventory: () => readonly Entry[];
  renderAnnotations: (() => void) & { refresh: () => void };
  returnToPage: ReturnType<typeof createThreadDestinations>["returnToPage"];
  designModeActive: () => boolean;
  pointerModeActive: () => boolean;
  leavePageMap: PageMapCommands["leavePageMap"];
  openPageMap: PageMapCommands["openPageMap"];
  pageMapDialogContains: PageMapCommands["pageMapDialogContains"];
  marksFor: ReturnType<typeof createAnchorPaint>["marksFor"];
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

  const inventoryAtom = createStateAtom<readonly Entry[]>([]);
  const marginDrawn = invalidation();
  const pageInventory = () => inventoryAtom.peek();
  const card = createThreadPreview({
    inventory,
    inventoryAtom: inventoryAtom.atom,
    marginDrawn,
    controlFor: (get, entry, { accompanies }) => {
      get(optionsOpen.atom);
      get(marginDrawn);
      if (accompanies) {
        const shownControl = shownEntryControl(entry);
        if (shownControl) return shownControl;
        const owner = threadMarginEntry(entry);
        return owner && standsWithheld(owner) ? owner : null;
      }
      return threadMarginEntry(entry);
    },
    renderMarginThread,
    openPageThread,
    openInPanel,
    onClose: closedPreview,
  });
  // At the window's edge, toward a comment box holding the caret that a scroll carried away.
  createWritingBeacon();
  const preview = card.element;
  const previewOpen = card.isOpen;
  let selectedReadingCarriers: Set<HTMLElement> = new Set();
  const readingMarginEntries: Map<string, ReadingNode> = new Map();
  const hosts: Map<string, Host> = new Map();
  let optionsOrdinal = 0;
  // What each cluster was last drawn from: its entry, the same object while nothing in
  // it changes (features/annotation-inventory.js, `keptEntry`), and what else its projection and
  // its controls' words read. A cluster is drawn again only where one of them changed.
  const drawnFrom: WeakMap<
    Host,
    {
      entry: Entry;
      expanded: string | boolean;
      forced: boolean;
      folded: boolean;
      agent: string;
    }
  > = new WeakMap();
  // Each marker's place in the walk, and how many markers it walks, from the last
  // render, which only a render changes.
  const walkPlace: WeakMap<Host, number> = new WeakMap();
  let walkLength = 0;
  // Where a marker stands, as its name says while it holds focus (`markerName`): its place
  // among the markers and how far down the column its target stands, in whole percent. A
  // target in skipped content stands nowhere down the page, and asking would force that
  // content's style and layout (`skipped`). The target and the column
  // are both read as the window draws them, so a zoom or transform on the column scales
  // the two alike, and the read costs two boxes however much the column holds.
  function spokenPlace(host: Host): Place {
    const entry = host.lfEntry;
    const target = targetFor(entry);
    const place = entryPlace(entry);
    const column = marginColumn().getBoundingClientRect();
    const position =
      target && place && !skipped(target) && !readingRegionFor(target) && column.height
        ? Math.round(
            ((place.getBoundingClientRect().top - column.top) / column.height) * 100,
          )
        : null;
    return { index: walkPlace.get(host) ?? 0, of: walkLength, position };
  }
  // A marker's name, with where it stands while focus is on it.
  const spokenName = (host: Host) =>
    markerName(
      host.lfEntry,
      host.marker === roving.focusedRow() ? spokenPlace(host) : null,
    );
  // Names a marker with where it stands while focus is on it, and leaves that out again
  // as focus leaves.
  function nameMarker(host: Host) {
    keeps(host.marker, "aria-label", spokenName(host));
  }
  // The markers focus came to or left in this script, named once it ends, where focus
  // stands then: focus passing through a marker on its way elsewhere, as a dialog hands
  // it back to its opener before the dialog's choice moves it on, renames nothing. The
  // margin hears focus come and go as a reading of where the user is (`focusedMarker`),
  // which moves once a move has ended, rather than at a marker's own `focus` and `blur`,
  // which a move between two nodes passes before the user stands anywhere.
  const focusCrossed: Set<Host> = new Set();
  function nameFocusCrossed() {
    for (const host of focusCrossed) if (host.isConnected) nameMarker(host);
    focusCrossed.clear();
  }
  const focusedMarker = Atom.make((get) => roving.focusedRow(get));
  function crossedByFocus(host: Host) {
    focusCrossed.add(host);
    afterScript(nameFocusCrossed);
  }
  // Where the marker focus is on stands changes only with a layout pass after it: a row
  // joining, leaving or taking another place in the order asks for one
  // (margin-layout.js, `registerMarginRow`), as does a change in the page's size.
  function nameFocusedMarker() {
    const row = roving.focusedRow();
    const host = row?.lfEntry && hosts.get(row.lfEntry.key);
    if (host?.marker === row) nameMarker(host);
  }

  let transferThreadFocus = false;
  const forcedInlineOptionsKey = (get: AtomRead) => {
    const selected = card.selection(get);
    return selected?.intent.disclosed ? selected.entry.key : null;
  };
  // Whether an entry's pin stands folded is the layout's answer (`standsFolded`); the
  // gesture that opens any options opens a folded one.
  const folded = (entry: Entry) => {
    const host = hosts.get(entry.key);
    return host ? standsFolded(host) : false;
  };
  // A pass that folds a row presents the clusters again on a microtask of its own,
  // once, however many rows it folded. A row the reading presents unfolded and an
  // immediate pass then folds is still presented twice in one task.
  let refoldQueued = false;
  const refreshAfterFold = () => {
    if (refoldQueued) return;
    refoldQueued = true;
    queueMicrotask(() => {
      refoldQueued = false;
      renderAnnotations.refresh();
    });
  };
  // Which entry's options stand open (`key`), and the one contribution an explicit mode
  // focuses inside the target's existing cluster (`owner`): the rail then shows that
  // owner's complete control set without spending margin entries on readings in force or
  // unrelated actions; Page Map still reads the whole entry. Escape's step over the
  // margin reads it through `get` (`optionsRung`).
  const optionsOpen = createStateAtom<{ key: string | null; owner: string | null }>(
    { key: null, owner: null },
    { equals: (a, b) => a.key === b.key && a.owner === b.owner },
  );
  const openKey = () => optionsOpen.peek().key;
  const openOwner = () => optionsOpen.peek().owner;
  let hoveredHost: Element | null = null;
  // The control under the pointer in that cluster.
  let hoveredControl: Element | null = null;
  let highlighted: Element | null = null;
  let highlightedSurface: Element | null = null;
  let highlightFrame = 0;
  // A native layer over the page (a modal, or a popover) or a contextual thread surface
  // temporarily owns focus without ending the document interaction beneath it. Preserve
  // that context so its commands remain true and its owning margin entry can receive
  // focus when the surface closes.
  const inRetainedContext = (node: EventTarget | null) =>
    node instanceof Element &&
    (Boolean(nativeLayerHolding(node)) || under(node, preview));
  function readingMarginEntry(entry: Entry, kind: ContributionKind) {
    const marker = hosts.get(entry.key)?.marker;
    if (marker && !marker.hidden && primaryReading(entry)?.kind === kind) return marker;
    const choice = readingChoices(entry).find((candidate) => candidate.kind === kind);
    return choice
      ? (readingMarginEntries.get(readingKey(entry, choice)) ?? null)
      : null;
  }
  const threadMarginEntry = (entry: Entry) => readingMarginEntry(entry, "comment");
  // A core reading can change between a disclosure and a status while retaining the
  // user's place, so it is a stable span rather than a button; ordinary contributed
  // commands remain native buttons. While it is a press, Enter and Space press it as
  // they would a button (`ROLE_BUTTON_OFFER`, lib/controls.js), and as a status nothing presses it.
  const readingControl = (className: string) =>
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
  function syncReadingRelation(control: Element, choice: Choice | null | undefined) {
    if (choice?.kind === "comment") {
      keeps(control, "aria-controls", preview.id);
      keeps(control, "aria-expanded", card.opener(readAtom) === control);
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
  function marginTargetAt(node: Element | null) {
    const at = node;
    const control = closestAcross(at, ".lf-margin-entry");
    const source = control && contributionEntrySource(control);
    if (source) return source;
    return closestAcross(at, "[data-lf-margin-for]")?.lfTarget ?? null;
  }

  // Every row lives in the chrome's margin layer, whatever it holds, and the layout owns
  // where: which lane, in which posture, at what offset (margin-layout.js). The row states
  // its target and its place among the others.
  function markerOptions(row: Host, order: number) {
    return {
      anchor: () => targetFor(row.lfEntry),
      point: () => entryPoint(row.lfEntry),
      passage: () => entryPassage(row.lfEntry),
      order,
      fold: {
        able: () =>
          canFold(row.lfEntry, {
            expandedKey: openKey(),
            expandedOwner: openOwner(),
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
            expandedKey: openKey(),
            expandedOwner: openOwner(),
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
  function markerName(entry: Entry, place: Place | null) {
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
    const reading = `${countedKind(face, count)}${said}${userContext ? `, ${userContext}` : ""}`;
    const down =
      place?.position == null
        ? ""
        : `, ${Math.max(0, Math.min(100, place.position))} percent down`;
    const where = place ? `, ${place.index + 1} of ${place.of}${down}` : "";
    return `${reading}${where}, ${spokenSubject(subject)}`;
  }

  const marginEntryHost = (target: Element | null) =>
    [...hosts.values()].find((host) => host.lfTarget === target) ?? null;

  function marginEntryContextContains(target: Element | null, node: Element | null) {
    return (
      Boolean(marginEntryHost(target)?.contains(node)) ||
      pageMapDialogContains(target, node)
    );
  }

  // Folding a cluster the user was in hands them back to its toggle.
  const landOnToggle = (entry: Entry) =>
    layerLanding(() => handBack(hosts.get(entry.key)?.more));
  function setOptionsOpen(
    entry: Entry | null,
    open: boolean,
    {
      land = null,
      focusOption = null,
      owner = null,
      preservePreview = false,
    }: {
      land?: (() => void) | null;
      focusOption?: "first" | "last" | null;
      owner?: string | null;
      preservePreview?: boolean;
    } = {},
  ) {
    const previousKey = openKey();
    const previousOwner = openOwner();
    const nextKey = open ? (entry?.key ?? null) : null;
    const nextOwner = open ? owner : null;
    if (previousKey === nextKey && openOwner() === nextOwner) return;
    if (card.isOpen() && !preservePreview) closePreview();
    optionsOpen.set({ key: nextKey, owner: nextOwner });
    const paint = () => {
      // Folding is closing a layer (dom/focus-layers.js, `closeLayer`): the refresh moves no one, and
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
    // return is a `return`, which opens nothing (margin-roving.js, `arriveAtCluster`).
    if (open) paint();
    else afterScript(paint);
    if (previousOwner === "responses")
      document.dispatchEvent(new CustomEvent("lf-margin-entry-options-closed"));
  }

  // Obligation decisions name a semantic entry through whichever retained projection control
  // the registration currently exposes. Return the visible margin instance without
  // consulting contributor DOM.
  function presentedControl(control: Element) {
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
  function openMarginEntryOptions(target: Element, owner: string) {
    const entry = refreshInventory().find(
      (candidate) =>
        targetFor(candidate) === target &&
        candidate.offers.some((offered) => offered.key === owner),
    );
    if (!entry || !entryHasMarginHost(entry)) return null;
    // A preview can own this entry's disclosure. Closing it may retire that fold,
    // so read the state to restore only after the preview has let it go.
    if (card.isOpen()) closePreview();
    const alreadyOpen = openKey() === entry.key;
    const previousOwner = alreadyOpen ? openOwner() : null;
    setOptionsOpen(entry, true, { owner });
    // The caller borrows this disclosure. Its release restores a fold already open
    // on this entry, or closes the fold it opened. A later gesture can take ownership
    // or move to another entry; releasing this borrow must leave that gesture alone.
    return () => {
      if (openKey() !== entry.key || openOwner() !== owner) return;
      setOptionsOpen(alreadyOpen ? entry : null, alreadyOpen, {
        owner: previousOwner,
      });
    };
  }

  function visibleMarginEntries() {
    return pageInventory().flatMap((entry) =>
      clusterMarginEntries(hosts.get(entry.key)),
    );
  }

  // A generated reading control has one exact meaning even when its target holds other
  // readings behind More. Contributed action controls have no core reading kind.
  function marginEntryKind(control: Element) {
    const host = closestAcross(control, "[data-lf-margin-for]");
    const entry = host?.lfEntry;
    if (!entry) return null;
    if (control.lfChoice) return control.lfChoice.kind;
    return control === hosts.get(entry.key)?.marker
      ? (primaryReading(entry)?.kind ?? null)
      : null;
  }

  function activateMarginEntry(control: Element) {
    const item = closestAcross(control, "[data-lf-margin-for]");
    const entry = item?.lfEntry;
    const target = entryPlace(entry);
    const press = nativePress(control);
    if (!target || !press) return false;
    scrollToElement(target, undefined, "nearest");
    // Arrive before activation, then use the exact visible margin entry's own press. A generated
    // route never chooses among the cluster's actions on the user's behalf.
    roving.focusForNavigation(control, "press");
    press();
    return true;
  }

  // Where the Map hands the user back, for `handBack`: the entry's own marker, then a
  // row in view.
  function mapControlPlaces(entry: Entry | null = null) {
    const visible = roving.visibleRows();
    return [
      entry ? hosts.get(entry.key)?.marker : null,
      visible.find((row) => row.tabIndex === 0) ?? visible[0],
    ];
  }

  const roving = createMarginRoving({
    nav,
    hosts,
    openerKeys: card.openerKeys,
    expandedOptions: () => ({
      key: openKey(),
      owner: openOwner(),
    }),
    setOptionsOpen,
    inRetainedContext,
    onEnterCluster: () => {
      hoveredHost = null;
      refreshHighlight();
    },
    onLeaveCluster: () => {
      nextRender(refreshHighlight);
    },
  });

  // The keyboard arrival waiting for its margin row to show (`accompany`).
  let awaitingRow: Element | null = null;
  documentRuntime.registry.subscribe(annotationsHiddenAtom, (hidden) => {
    if (hidden) {
      const holding = closestAcross(focused(readAtom), ".lf-margin-cluster");
      if (
        holding?.getAttribute("data-lf-place") === "pin" &&
        holding.lfTarget?.isConnected
      )
        focusDestination(holding.lfTarget, "return");
      if (previewOpen()) closePreview();
      awaitingRow = null;
      optionsOpen.set({ key: null, owner: null });
    }
    roving.clearReveal();
    roving.noteRowsChanged();
    renderAnnotations.refresh();
    repaint();
  });

  function pressMarker(marker: HTMLElement, entry: Entry) {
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
  function presentReading(
    node: HTMLElement,
    entry: Entry,
    choice: Choice | null | undefined,
    {
      accessibleLabel = null,
      writesSeat = true,
    }: { accessibleLabel?: string | null; writesSeat?: boolean } = {},
  ) {
    const items = choice?.items ?? [];
    const face = readingFace(choice);
    const behavior = readingBehavior(face);
    const line = readingContext(choice);
    // A lone item's line that says how long ago something was, as a receipt's or a
    // to-do's does, worded as the preview reads it, as a thread's age is, from the item's
    // latest collection: a to-do started again with the same words is the same item.
    const lone = items.length === 1 ? items[0] : null;
    const aged = lone && line === (lone.context ?? null) ? lone : null;
    node.lfEntry = entry;
    presentContributionReading(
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
        unreadOnUser: unreadOnUser(items),
        draft: hasDrafts(items),
        receipt: workflowReceipt(readAtom, items),
        awaitsUser: awaitingUser(items),
        // A thread's entry previews its threads, as their passage marks do, as they
        // read when it shows; to the keyboard a lone thread's line leaves out the words
        // the entry's name already says (`markerName`, `readingContext`).
        preview:
          choice?.kind === "comment"
            ? (route) =>
                threadPreview(
                  choice.items.map(
                    (item) =>
                      threadNamed(item.thread.id, readAtom(threadStateAtom)) ??
                      item.thread,
                  ),
                  route === "focus" && choice.items.length === 1 ? line : null,
                )
            : // A draft's entry previews its words as they stand now, as its row of
              // Threads does.
              choice?.kind === "draft"
              ? () => {
                  const contexts = new Set(choice.items.map(({ draft }) => draft));
                  return draftPreview(
                    readAtom(draftsAtom).filter(({ context }) => contexts.has(context)),
                  );
                }
              : aged && sourceItem(aged)?.says
                ? () =>
                    contributionPreview(
                      node,
                      sourceItem(aged)?.says?.(clockNow()) ?? line,
                    )
                : null,
      },
    );
    syncReadingRelation(node, choice);
    return behavior;
  }

  function paintMarker(
    row: HTMLElement,
    entry: Entry,
    hasPrimary: boolean,
    {
      suppressed = false,
      accessibleLabel = null,
    }: { suppressed?: boolean; accessibleLabel?: string | null } = {},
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

  function materializeReadingItem({
    entry,
    choice,
  }: Extract<ClusterItem, { kind: "reading" }>) {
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
    const kind = countedKind(face, count);
    const userContext = spokenContext(choice);
    const behavior = presentReading(node, entry, choice, {
      accessibleLabel: `${kind} for ${spokenSubject(entry.title)}${userContext ? `, ${userContext}` : ""}`,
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

  function activateContributionControl(
    activation: Parameters<typeof activateSharedContribution>[0],
  ) {
    const consumesFocusedOwner = openKey() && openOwner() === activation.offered.key;
    const activated = activateSharedContribution(activation);
    // A disclosed contributor is a route to an action, not a mode that survives that
    // action. Its next immutable reading decides whether the resulting controls remain
    // open.
    if (activated && consumesFocusedOwner) {
      optionsOpen.set({ key: null, owner: null });
      renderAnnotations.refresh();
    }
  }

  const clusterViews = createMarginClusterViews({
    activateContribution: activateContributionControl,
    // A contribution's hand-off can land on a row its draw just made, which stays
    // unpainted until layout gives it a place, so such a row is laid out first.
    placeContribution: (control, cause) => {
      if (!control.closest(".lf-margin-cluster")?.hasAttribute("data-lf-place"))
        layoutMarginRows();
      return roving.focusForNavigation(control, cause);
    },
    materializeReading: materializeReadingItem,
    openSpill: (entry, spill) =>
      openPageMap(entry, { invoker: spill, focusSpill: true }),
  });

  function presentCluster(
    host: Host,
    marker: HTMLElement,
    more: HTMLElement,
    entry: Entry,
    projection: Projection,
    focus: FocusReading,
  ) {
    // Retiring a focused projection drops focus to the body, which reaches no reader
    // while the transfer below puts the user back in the same script, and a drop where
    // none does (dom/focus.js, `onCurrentLocation`).
    const primary = host.present(projection);
    const options = host.options;
    const lostOptionFocus =
      focus.focusedOption && !currentLocationIn(readAtom, options);
    const lostPrimaryFocus = focus.focusedPrimary && !currentLocationIn(readAtom, host);
    if (!projection.hasOptions && (focused(readAtom) === more || lostOptionFocus)) {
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

  function unfoldOpenThreadOwner(entry: Entry) {
    const previousOwner = openOwner();
    optionsOpen.set({ key: entry.key, owner: null });
    renderAnnotations.refresh();
    if (previousOwner === "responses")
      document.dispatchEvent(new CustomEvent("lf-margin-entry-options-closed"));
  }

  // Whether the window held cards when the margin last rendered (`renderNow`).
  let cardRoom: boolean | null = null;
  function renderNow(nextInventory: readonly Entry[]) {
    // Layout reads and prior-card snapshot before this render removes dead hosts or mutates DOM.
    const room = windowHoldsCard();
    const designMode = designModeActive();
    const agent = readAtom(agentAtom);
    const prevIntent = card.intent();
    const prevShown = card.selection(readAtom);
    const prevOpener = card.opener(readAtom);
    const prevTarget = prevIntent
      ? ((prevShown ? targetFor(prevShown.entry) : null) ??
        (prevIntent.targetId ? elementById(prevIntent.targetId) : null) ??
        hosts.get(prevIntent.entryKey)?.lfTarget ??
        null)
      : null;
    const at = focused(readAtom);
    const prevPosture: "in-card" | "on-opener" | "beside" = currentLocationIn(
      readAtom,
      preview,
    )
      ? "in-card"
      : transferThreadFocus || (prevOpener !== null && at === prevOpener)
        ? "on-opener"
        : "beside";
    const carriedByPass = carryingThreadPlace(at);
    const forcedKey = prevIntent?.forced ? prevIntent.entryKey : null;
    transferThreadFocus = false;
    if (!nav.isConnected) move(chromeRoot, nav, chromeForeground);
    const liveHosts = new Set(
      nextInventory.filter(entryHasMarginHost).map((entry) => entry.key),
    );
    const liveReadingKeys = new Set(
      nextInventory.flatMap((entry) =>
        readingChoices(entry).map((choice) => readingKey(entry, choice)),
      ),
    );
    for (const key of readingMarginEntries.keys())
      if (!liveReadingKeys.has(key)) readingMarginEntries.delete(key);
    const open = openKey();
    if (open && !liveHosts.has(open)) optionsOpen.set({ key: null, owner: null });
    for (const [key, host] of hosts)
      if (!liveHosts.has(key)) {
        unregisterMarginRow(host);
        roving.unobserveMarker(host.marker);
        host.clear();
        host.remove();
        hosts.delete(key);
      }
    // The host each new one is put before: the next later one already in the toolbar,
    // read in one walk back over the inventory the first time this render needs it. A
    // host this render puts in stands earlier than any it is read for, so the walk's
    // answers hold for the whole render.
    let nextInToolbar: (Host | null)[] | null = null;
    const toolbarAfter = (order: number) => {
      if (!nextInToolbar) {
        const after: (Host | null)[] = [];
        nextInventory.reduceRight<Host | null>((next, entry, atOrder) => {
          after[atOrder] = next;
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
    const drawnHosts: Host[] = [];
    nextInventory.forEach((entry, order) => {
      if (!entryHasMarginHost(entry)) return;
      let host = hosts.get(entry.key);
      if (host) host.lfEntry = entry;
      if (!host) {
        const optionsId = `lf-margin-options-${++optionsOrdinal}`;
        const created = clusterViews.createPage(entry, targetFor(entry), optionsId);
        host = created;
        created.lfEntry = entry;
        created.more.onclick = () => {
          const openNow = openKey() !== created.lfEntry.key;
          setOptionsOpen(created.lfEntry, openNow, {
            focusOption: openNow ? "first" : null,
          });
        };
        const takePointerOwnership = (event: PointerEvent) => {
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
            if (!openKey() || entryEngaged(created.lfEntry)) return;
            const primary =
              event.target instanceof Element
                ? event.target.closest("[data-lf-margin-entry-primary]")
                : null;
            if (primary && created.contains(primary))
              setOptionsOpen(created.lfEntry, false);
          },
          { capture: true },
        );
        roving.observeMarker(created.marker);
        hosts.set(entry.key, created);
      }
      const { marker, more } = host;
      walkPlace.set(host, walked++);
      registerMarginRow(host, markerOptions(host, rank++));
      // Insert in inventory order; the theme keeps the row unpainted and measurable
      // until the layout pass assigns its anchored posture.
      if (!host.isConnected) move(toolbar, host, toolbarAfter(order));
      host.lfEntry = entry;
      host.lfTarget = targetFor(entry);
      marker.lfEntry = entry;
      const expanded = openKey() === entry.key && (openOwner() ?? true);
      const forced = forcedKey === entry.key;
      const isFolded = folded(entry);
      const drawn = drawnFrom.get(host);
      if (
        drawn?.entry === entry &&
        drawn.expanded === expanded &&
        drawn.forced === forced &&
        drawn.folded === isFolded &&
        drawn.agent === agent
      )
        return;
      drawnFrom.set(host, { entry, expanded, forced, folded: isFolded, agent });
      drawnHosts.push(host);
      roving.noteRowsChanged();
      const focus = {
        focusedPrimary: Boolean(
          host.primary && currentLocationIn(readAtom, host.primary),
        ),
        focusedOption: Boolean(
          host.options && currentLocationIn(readAtom, host.options),
        ),
        focusedToggle: focused(readAtom) === more,
        // The entry the user is on, by its contribution's key, across the projection
        // that may replace its control (dom/focus-holds.js, keyed `holdFocus`).
        restore: holdFocus(host, { key: "data-lf-margin-entry-identity" }),
      };
      const projection = clusterProjection(entry, {
        expandedKey: openKey(),
        expandedOwner: openOwner(),
        forcedInlineKey: forcedKey,
        folded: isFolded,
      });
      if (!projection.hasOptions && openKey() === entry.key) {
        optionsOpen.set({ key: null, owner: null });
      }
      presentCluster(host, marker, more, entry, projection, focus);
    });
    walkLength = walked;
    // Each drawn cluster's marker takes its new face once every row has reconciled, so
    // focus a paint hands to a marker moves after the clusters that read it.
    for (const host of drawnHosts)
      paintMarker(host.marker, host.lfEntry, Boolean(host.primary), {
        suppressed: Boolean(focusedOfferOf(host.lfEntry, openKey(), openOwner())),
        accessibleLabel: spokenName(host),
      });
    keepsHidden(nav, nextInventory.length === 0);
    keeps(nav, "aria-label", `Page Map, ${counted(nextInventory.length, "location")}`);

    const resolveControl = (
      entry: Entry,
      { accompanies, forced }: { accompanies: boolean; forced: boolean },
    ):
      | { kind: "ready"; control: Element }
      | { kind: "needs-unfold" }
      | { kind: "unavailable" } => {
      if (accompanies) {
        const control = shownEntryControl(entry);
        if (control) return { kind: "ready", control };
        const owner = threadMarginEntry(entry);
        if (owner && standsWithheld(owner)) return { kind: "ready", control: owner };
        return { kind: "unavailable" };
      }
      const owner = threadMarginEntry(entry);
      const away = Boolean(owner && standsWithheld(owner));
      if (
        owner &&
        !away &&
        !owner.checkVisibility() &&
        openKey() !== entry.key &&
        !hosts.get(entry.key)?.more.hidden
      )
        return { kind: "needs-unfold" };
      if (!owner || (!away && !owner.checkVisibility() && !forced))
        return { kind: "unavailable" };
      return { kind: "ready", control: owner };
    };
    const liveTarget = prevTarget?.isConnected ? prevTarget : null;
    const closeLanding = () =>
      prevPosture === "in-card" && !carriedByPass
        ? () => letGo(liveTarget ?? undefined)
        : () => {};

    let postBatch: (() => void) | null = null;
    let unfolded = false;
    // Commit inventory and any card-intent transition in one batch so `shownThreadAtom`
    // and `MarginCard` never observe a transient `null` across row moves or Resolve.
    Atom.batch(() => {
      inventoryAtom.set(nextInventory);
      invalidate(marginDrawn);
      if (!prevIntent || card.preparing()) return;
      const claimed = readAtom(claimedThreadsAtom);
      const resolved = resolveCard(prevIntent, nextInventory, claimed);
      let nextIntent: CardIntent;
      let nextResolved: NonNullable<typeof resolved>;
      let moved: boolean;
      let switched: boolean;

      if (resolved) {
        const accompanies =
          resolved.moved && !threadMarginEntry(resolved.entry)?.checkVisibility()
            ? true
            : prevIntent.accompanies;
        nextIntent = resolved.moved
          ? {
              ...prevIntent,
              entryKey: resolved.entry.key,
              targetId: resolved.entry.targetId,
              index: resolved.index,
              accompanies,
              disclosed: false,
              origin: null,
            }
          : resolved.index !== prevIntent.index
            ? { ...prevIntent, index: resolved.index }
            : prevIntent;
        nextResolved = resolved;
        moved = resolved.moved;
        switched = false;
      } else {
        // Thread is still open outside the margin (widget-seated or passage hidden).
        const standing = threadNamed(prevIntent.threadKey, readAtom(threadStateAtom));
        const isClaimed = Boolean(standing && claimed.has(standing.id));
        if (isClaimed || (standing && !standing.resolved)) {
          postBatch = () => closePreview(isClaimed ? () => {} : closeLanding());
          return;
        }
        // Thread left (resolved or withdrawn): advance to the next thread at this place.
        const advanced = advanceCardIntent(
          prevIntent,
          nextInventory,
          liveTarget ? threadIdsAt(readAtom, liveTarget) : [],
          claimed,
        );
        const advancedResolved = advanced
          ? resolveCard(advanced, nextInventory, claimed)
          : null;
        if (!advanced || !advancedResolved) {
          postBatch = () => closePreview(closeLanding());
          return;
        }
        nextIntent = advanced;
        nextResolved = advancedResolved;
        moved = advanced.entryKey !== prevIntent.entryKey;
        switched = true;
      }

      if (!room) {
        postBatch =
          !switched || !moved
            ? () => yieldPreview(nextResolved.threadId)
            : () => closePreview(closeLanding());
        return;
      }
      if (designMode) {
        postBatch = () => closePreview(closeLanding());
        return;
      }
      const status = resolveControl(nextResolved.entry, nextIntent);
      if (status.kind === "needs-unfold") {
        unfolded = true;
        postBatch = () => {
          transferThreadFocus = prevPosture === "on-opener";
          unfoldOpenThreadOwner(nextResolved.entry);
        };
        return;
      }
      if (status.kind === "unavailable") {
        postBatch = () => closePreview(closeLanding());
        return;
      }
      const controlChanged = status.control !== prevOpener;
      card.setIntent(nextIntent, {
        resetPlacement: (!switched && moved) || controlChanged,
        clearHeightCap: !switched && moved,
      });
      postBatch = () => {
        if (moved) retirePreviewDisclosure(prevIntent, nextIntent.entryKey);
        if (switched && prevPosture === "in-card") card.focusThread();
        else if (prevPosture === "on-opener" && controlChanged)
          focusDestination(status.control, "return");
        previewChanged();
      };
    });
    if (postBatch) (postBatch as () => void)();
    if (unfolded) return;
    // The room for cards coming back gives the floating panel the threads its going
    // took (`yieldPreview`) back to cards (records/thread/destination.js, `returnToPage`), once
    // this render has drawn the entries they hang from.
    if (room && cardRoom === false) queueMicrotask(() => void returnToPage());
    cardRoom = room;
    refreshHighlight();
    roving.reconcile(nextInventory.length > 0);
  }

  // One gesture can move the trace's source more than once: a close that clears it and
  // the focus it hands back that names the same target again. The trace paints what the
  // gesture ends on, once, in the frame that follows it. It marks `surface` where the
  // entry names one, as an entry about a part of a picture names the surface its anchor
  // resolved to (features/annotation-inventory.js, `entryPart`); a target that is itself a part
  // a visual lists, as a contribution's on a diagram's node is, takes the surface the
  // visual lists for it (state/visual-parts.js).
  function highlight(target: Element | null, surface: Element | null = null) {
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
    const active = focused(readAtom);
    const focusedHost = closestAcross(active, "[data-lf-margin-for]");
    const pointerHost = hoveredHost?.isConnected ? hoveredHost : null;
    // A user on the card's target itself already has its ring there; the
    // trace would paint over the one mark that says where they are.
    const onTarget =
      previewOpen() && active && active === targetFor(card.selection(readAtom)?.entry);
    const marker = pointerHost ?? focusedHost;
    const selected = card.selection(readAtom);
    const source =
      marker ??
      (selected && (renderedUnder(active, preview) || previewOpen()) && !onTarget
        ? hosts.get(selected.entry.key)
        : null);
    const entry = pageInventory().find(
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
    // (features/annotation-inventory.js, `entryPart`).
    const part = entryPart(entry);
    // A Change entry under the pointer or focus outlines its whole change, every block
    // and its gap, in place of the brackets round its first block (features/margin-bars.js), until
    // its card stands open over the change. A reading names its own change, as each of
    // two gaps beside one block does.
    const control = pointerHost ? hoveredControl : active;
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
      marked ? (part?.element ?? target) : null,
      marked ? (part?.surface ?? null) : null,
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
  function showPreview(
    entry: Entry,
    choice: ThreadChoice,
    control: Element | null,
    threadItem: string | null = null,
    {
      origin = null,
      accompanies = false,
      forced = false,
      card: asked = false,
    }: Pick<Parameters<ShowPreview>[0], "origin" | "accompanies" | "forced"> & {
      card?: boolean;
    } = {},
  ) {
    if (
      designModeActive() ||
      !windowHoldsCard() ||
      (threadsInPanel(readAtom) && !asked)
    )
      return null;
    const previous = card.intent();
    const disclosed =
      (previous?.disclosed && previous.entryKey === entry.key) ||
      (forced && !control?.checkVisibility() && openKey() !== entry.key);
    const positioned = card.show({
      entry,
      choice,
      threadItem,
      origin,
      accompanies,
      forced,
      disclosed,
      prepare: () => {
        retirePreviewDisclosure(previous, entry.key);
        if (disclosed && openKey() !== entry.key)
          setOptionsOpen(entry, true, { preservePreview: true });
        else if (forced && !control?.checkVisibility()) renderAnnotations.refresh();
        return accompanies ? control : threadMarginEntry(entry);
      },
    });
    previewChanged();
    return positioned;
  }

  // A press on a marker puts away the card it already shows, or opens the thread through
  // the shared destination owner (records/thread/destination.js). Where a card can stand
  // under the user's current choice, `reader: "card"` opens the card directly (so a
  // page-embedded primary reader such as Feed does not hijack a press on a margin marker)
  // while synchronously dismissing any standing primary thread view and preserving
  // last-resort fallback; otherwise the thread opens through the panel route. A card the
  // press opened registers its thread's landing, so a card placed off screen is brought
  // back and later fits keep it in view (records/thread/reply-landing.js,
  // `keepThreadLanding`). Only this press registers it: a card a passage or a pointed row
  // opens stays with its passage as the page scrolls.
  // A marker may stand for its thread's part rather than by it: by what a widget gives
  // in place of a part it hasn't drawn (readings/anchor-resolution.js, `standsIn`). A press
  // on it asks for the part, so the thread opens by travel, which has the widget draw
  // the part (features/anchor-travel.js, `revealThread`) and lands where the thread then
  // stands.
  function togglePinned(entry: Entry, choice: ThreadChoice, button: Element) {
    const id = threadIdOf(choice);
    const selected = card.selection(readAtom);
    if (selected?.entry.key === entry.key && card.opener(readAtom) === button) {
      closePreview();
      return;
    }
    if (
      standsIn(
        threadNamed(id, readAtom(threadStateAtom))?.anchor,
        placedThread(readAtom, id),
      )
    ) {
      void openPageThread(id);
      return;
    }
    if (designModeActive() || !windowHoldsCard() || threadsInPanel(readAtom)) {
      void openPageThread(id, { travel: false });
      return;
    }
    void openPageThread(id, { travel: false, reader: "card" }).then((target) => {
      const thread = target && card.thread();
      if (thread && under(target, thread)) scrollThreadIntoView(thread, thread);
    });
  }

  // Closing the card hands a user who was in it on (dom/focus-layers.js, `closeLayer`). A close
  // aimed at the card itself, its Close or its Escape, hands them back to the margin
  // entry it hangs from (`landOnEntry`); any other, a mode or a rerender, lets them go.
  // A user the thread pass is carrying with its thread to where it now stands is that
  // pass's to land (records/thread/focus.js, `carryingThreadPlace`), so the close places no one.
  const landOnEntry = layerLanding((button: Element | null | undefined) =>
    handBack(button, ...(button?.lfEntry ? mapControlPlaces(button.lfEntry) : [])),
  );
  function closePreview(land: (control?: Element | null) => unknown = () => letGo()) {
    const button = card.opener(readAtom);
    const at = focused(readAtom);
    const heldInside = currentLocationIn(readAtom, preview) && !carryingThreadPlace(at);
    closeLayer(() => card.close(), heldInside && (() => land(button)));
  }
  // A card a window narrowed to phone width gives its thread to where every
  // route now opens it (`showPreview`), the floating panel, and a user in it goes along:
  // the reply they are writing restores its editor state, caret, and undo history on mount
  // (records/thread/replies.js), or the thread itself. A widened window gives it back
  // (records/thread/destination.js, `returnToPage`).
  function yieldPreview(threadId?: string) {
    const id =
      threadId ?? card.selection(readAtom)?.threadId ?? drawnThreadId(card.thread());
    const inCard = currentLocationIn(readAtom, preview);
    const replying = card.replying();
    const intent = retainUserIntent();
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
  function retirePreviewDisclosure(
    previous: CardIntent | null,
    nextEntryKey: string | null = null,
  ) {
    if (
      previous?.disclosed &&
      previous.entryKey !== nextEntryKey &&
      openKey() === previous.entryKey
    )
      setOptionsOpen(null, false, { preservePreview: true });
  }
  function closedPreview(closed: CardIntent | null) {
    retirePreviewDisclosure(closed);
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
    const entry = card.opener(readAtom)?.lfEntry;
    return Boolean(
      entry &&
      openKey() === entry.key &&
      openKey() !== forcedInlineOptionsKey(readAtom) &&
      optionsRung(readAtom),
    );
  };
  // The target a close from inside the card lands beside, where it is still drawn.
  const besideTarget = () => {
    const target = targetFor(card.selection(readAtom)?.entry);
    return currentLocationIn(readAtom, preview) &&
      target?.isConnected &&
      target.checkVisibility()
      ? target
      : undefined;
  };
  function keyboardRung(get: AtomRead, { atFocus = true } = {}) {
    get(inventoryAtom.atom);
    const selected = card.selection(get);
    const active = focused(get);
    const host = closestAcross(active, "[data-lf-margin-for]");
    const selectedControl = card.opener(get);
    // A press on the target leaves the card up and the user holding nothing, which
    // is still standing at the card's target: the card is theirs to take down.
    const nowhere = !active || active === document.body;
    if (
      !selected ||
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
        const button = card.opener(readAtom);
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
  function optionsRung(get: AtomRead) {
    const { key } = get(optionsOpen.atom);
    const entry =
      key === null
        ? undefined
        : get(inventoryAtom.atom).find((candidate) => candidate.key === key);
    const host = key === null ? undefined : hosts.get(key);
    if (!entry || !host) return null;
    if (entryEngaged(entry)) return null;
    // A cluster the walk unfolded to hang the card from is the card's, and folds with it.
    if (key === forcedInlineOptionsKey(get)) return null;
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
  const pageMapRung = (get: AtomRead, atFocus = true) =>
    keyboardRung(get, { atFocus }) ?? null;
  pageScope("page map", {
    title: "In the margin",
    root: (get) => pageMapRung(get)?.root ?? document,
    when: (get) => Boolean(pageMapRung(get, false)),
    at: (get) => Boolean(pageMapRung(get)),
    rows: [
      {
        id: "margin.back",
        touch: false,
        keys: ["Escape"],
        title: "dismiss thread",
        commandReferenceWhen: () => Boolean(pageMapRung(readAtom, false)),
        when: (get) => Boolean(pageMapRung(get)),
        run: () => pageMapRung(readAtom)?.out(),
      },
    ],
  });

  function activate(
    item: Item,
    entry: Entry,
    { focusMap = true }: { focusMap?: boolean } = {},
  ) {
    if (openKey() && openKey() !== entry.key) setOptionsOpen(entry, false);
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

  function openThreadChoice(entry: Entry, button: Element) {
    const choice = threadReading(entry);
    if (!choice) return;
    if (openKey() && openKey() !== entry.key) setOptionsOpen(entry, false);
    togglePinned(entry, choice, button);
  }

  // `unfold: false` is a card that accompanies where the user is rather than one
  // they asked for: it hangs from the cluster's visible marker instead of unfolding the
  // cluster to reach the thread's own entry. Where the cluster shows but holds neither
  // on its face, as a suggestion's shows its Accept, the card unfolds it and folds it
  // again on closing; a cluster the page withholds shows no card.
  // A package's reading names its id only within its contribution, so a thread is
  // found among an entry's threads alone.
  const resolvedThreadId = (id: string) =>
    threadNamed(id, readAtom(threadStateAtom))?.id ?? id;
  const threadEntry = (id: string) =>
    findThreadEntry(pageInventory(), resolvedThreadId(id))?.entry;
  const shown = (control: Element | null | undefined) =>
    control?.checkVisibility() ? control : null;
  // The margin control standing for a thread where the margin shows one: the thread's
  // own entry, else the marker of the cluster folded over it.
  const shownEntryControl = (entry: Entry) =>
    shown(threadMarginEntry(entry)) ?? shown(hosts.get(entry.key)?.marker);
  function openInlineThread(
    id: string,
    {
      origin = null,
      unfold = true,
      card: asked = false,
    }: Pick<Parameters<ShowPreview>[0], "origin"> & {
      unfold?: boolean;
      card?: boolean;
    } = {},
  ) {
    const found = findThreadEntry(pageInventory(), resolvedThreadId(id));
    if (!found || designModeActive()) return null;
    const { entry, choice, item } = found;
    const marker = unfold ? null : shownEntryControl(entry);
    if (!unfold && !marker && !shown(hosts.get(entry.key))) return null;
    const button = marker ?? threadMarginEntry(entry);
    const positioned = showPreview(entry, choice, button, item.id, {
      origin,
      accompanies: !unfold,
      forced: true,
      card: asked,
    });
    return positioned ? { presented: positioned } : null;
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
  function paintSelectedMarginEntries(
    selections: Iterable<{ target: Element | null; kind: ContributionKind }>,
  ) {
    // The trace reads current location as drawn too (`refreshHighlight`), which a press's end
    // moves with no focus change to say so.
    refreshHighlight();
    const selected: Set<HTMLElement> = new Set();
    // A target's own row and each pointed thread's row (groupFor) are all about it.
    for (const selection of selections)
      for (const entry of pageInventory()) {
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
  const threadIdOf = (choice: ThreadChoice) => choice.items[0].thread.id;
  // The thread a margin entry stands for, the one its card shows first, or null.
  const entryThread = (node: Element | null) => {
    if (under(node, preview) && previewOpen()) {
      const selected = card.selection(readAtom);
      if (selected) return selected.threadId;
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
  // Only a widget's own placement takes the thread's page position. The same card DOM
  // drawn in the margin or by a primary reader leaves that position and its margin
  // preview available.
  const seatedOnPage = (id: string) => readAtom(claimedThreadsAtom).has(id);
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
  const threadEntryAt = (node: Element | null) =>
    pickThreadEntryForTarget(
      pageInventory(),
      threadIdsAt(readAtom, node),
      previewOpen() ? (card.selection(readAtom)?.entry.key ?? null) : null,
      seatedOnPage,
    );
  // A folded cluster opens while the keyboard arrives at its target, as it does when
  // the keyboard arrives on its toggle: what the user is at offers its actions, and
  // an obligation's digits name them. It folds again when they move anywhere else but in the
  // cluster itself, where focus keeps it open (the fold beside margin-roving.js, `arriveAtCluster`).
  let currentLocationUnfolded: string | null = null;
  // The arrivals below are the keyboard's: the user's latest input was a key, not a
  // press (dom/focus.js, `pressLed`), since a press asks only for what it lands on. A Tab is
  // one, and so is any route a key began, or the runtime putting them back after one.
  const byKeyboard = () => !pressLed();
  function unfoldCurrentLocation(active: Element | null) {
    const host = active && closestAcross(active, "[data-lf-margin-for]");
    if (host?.lfEntry?.key === currentLocationUnfolded) {
      currentLocationUnfolded = null;
      return;
    }
    const state = {
      expandedKey: openKey(),
      expandedOwner: openOwner(),
    };
    const place = active && !host && byKeyboard() && arrivalOf(readAtom, active);
    const entry = place
      ? pageInventory().find(
          (candidate) =>
            folded(candidate) &&
            canFold(candidate, state) &&
            under(place, targetFor(candidate)),
        )
      : null;
    if (entry?.key === currentLocationUnfolded) return;
    if (currentLocationUnfolded && openKey() === currentLocationUnfolded)
      setOptionsOpen(null, false, { preservePreview: true });
    currentLocationUnfolded = null;
    if (!entry || openKey() === entry.key) return;
    setOptionsOpen(entry, true, { preservePreview: true });
    currentLocationUnfolded = entry.key;
  }
  // A keyboard arrival whose row the page still withholds, as one in a pane the arrival
  // is scrolling to, has nothing to hang its card from yet, so the card it replaces
  // goes now and its own waits for the margin's next layout to show the row. Standing
  // anywhere else, hiding the annotations, or a pointer mode ends the wait.
  function accompany(node: Element, entry: Entry) {
    awaitingRow = null;
    const choice = threadReading(entry);
    if (choice && openInlineThread(threadIdOf(choice), { unfold: false })) return;
    if (previewOpen() && card.selection(readAtom)?.entry.key !== entry.key)
      closePreview();
    awaitingRow = node;
  }
  function accompanyShownRow() {
    const node = awaitingRow;
    awaitingRow = null;
    if (
      !node ||
      focused(readAtom) !== node ||
      previewOpen() ||
      annotationsHidden() ||
      designModeActive()
    )
      return;
    const entry = arrivalOf(readAtom, node) && threadEntryAt(node);
    if (entry) accompany(node, entry);
  }
  function followCurrentLocation() {
    awaitingRow = null;
    refreshHighlight();
    const active = focused(readAtom);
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
      if (previewOpen() && host.lfEntry?.key !== card.selection(readAtom)?.entry.key)
        closePreview();
      return;
    }
    const entry = arrivalOf(readAtom, active) && threadEntryAt(active);
    if (!entry) {
      if (previewOpen() && !inChrome(active)) closePreview();
      return;
    }
    if (previewOpen() && card.selection(readAtom)?.entry.key === entry.key) return;
    if (byKeyboard()) accompany(active, entry);
    else if (previewOpen()) closePreview();
  }
  // Letting go of where the user is leaves them nowhere, which takes the
  // card with it (`declareRelease`). A landing on the page that is not a let-go — `g p`,
  // a surface closing — leaves the card beside the target it is about.
  declareRelease(() => {
    if (previewOpen()) closePreview();
  });
  // A press away from the card puts it away (dom/press.js, `onPressAway`).
  const pressedAway = (path: EventTarget[]) => {
    if (!previewOpen()) return false;
    // A pointer mode reinterprets a press on the page as a stroke or an interface
    // comment, so only a press inside the card retains its current location.
    const selected = card.selection(readAtom);
    const currentTargets = pointerModeActive()
      ? [preview]
      : [
          preview,
          selected ? hosts.get(selected.entry.key) : null,
          targetFor(card.selection(readAtom)?.entry),
        ];
    if (currentTargets.some((node) => node && path.includes(node))) return false;
    return !path.some(inRetainedContext);
  };

  const marginEntryChoices = (target: Element | null) =>
    clusterMarginEntries(marginEntryHost(target));
  // The conversation accompanying a page target while no Thread holds focus.
  // Core reads held identity first, including inside widget shadow roots.
  const accompaniedThreadHere = (get: AtomRead) => card.accompanied(get);
  // The page target this owner's chrome shows (records/current-target.js): a margin cluster
  // control's and the card's — its threads and its own controls.
  declareSide((get, node) => {
    const projected = marginTargetAt(node);
    if (projected) return projected;
    if (under(node, preview)) return targetFor(card.selection(get)?.entry);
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
    const active = focused(readAtom);
    const host = closestAcross(active, "[data-lf-margin-for]");
    const control = active?.closest(".lf-margin-entry");
    const selected = card.selection(readAtom);
    const entry = selected?.entry ?? host?.lfEntry;
    if (!entry) return null;
    const currentLocation: MarginLocation = {
      entry: entry.key,
      preview:
        selected && previewOpen() && !card.replying()
          ? {
              thread: selected.item.id,
              threadId: selected.threadId,
              accompanies: selected.intent.accompanies,
            }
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

  async function restoreCurrentLocation(
    currentLocation: MarginLocation | null,
    intent: UserIntent = retainUserIntent(),
  ): Promise<boolean> {
    if (!currentLocation || typeof currentLocation.entry !== "string" || !intent())
      return false;
    const entries = pageInventory();
    const entryByKey = entries.find(
      (candidate) => candidate.key === currentLocation.entry,
    );
    const previewMatch = currentLocation.preview?.threadId
      ? findThreadEntry(entries, currentLocation.preview.threadId)
      : null;
    const previewEntry = previewMatch?.entry ?? entryByKey;
    const shown =
      currentLocation.preview && previewEntry
        ? restoreCard(
            previewEntry,
            currentLocation.preview,
            currentLocation.focus,
            intent,
          )
        : false;
    if (currentLocation.focus?.kind === "entry" && entryByKey) {
      const focusedEntry = restoreEntryFocus(entryByKey, currentLocation.focus, intent);
      await shown;
      return focusedEntry;
    }
    return await shown;
  }

  function restoreCard(
    entry: Entry,
    { thread, threadId, accompanies }: SavedPreview,
    focus: SavedFocus | null,
    intent: UserIntent,
  ): boolean | Promise<boolean> {
    const items = threadReading(entry)?.items ?? [];
    const item =
      (threadId
        ? items.find((candidate) => candidate.thread.id === threadId)
        : undefined) ??
      items.find((candidate) => candidate.id === thread) ??
      items[0];
    if (!item) return false;
    const id = item.thread.id;
    // A revision installed in place keeps the card, and its reading, where it still has
    // somewhere to stand.
    const selected = card.selection(readAtom);
    const kept = selected !== null && selected.threadId === id;
    if (kept && card.hasPlacement()) return true;
    if (kept) closePreview(() => {});
    const inCard = focus?.kind === "preview";
    if (accompanies && !inCard) return Boolean(openInlineThread(id, { unfold: false }));
    // Where the page no longer shows the passage, as when a revision closed a tab or
    // disclosure over it or hid it, or the window narrowed past the margin since the
    // user left the card, the floating panel shows the thread: a reveal would move the
    // page under a reader who asked for nothing, and a card with no passage to stand
    // beside never places. A user who was in the card remains in the thread wherever it
    // opens.
    const opened = openPageThread(id, {
      part: "thread",
      focus: inCard,
      travel: false,
      scroll: false,
      intent,
    });
    return opened.then((destination) => {
      const key = focus?.kind === "preview" ? focus.key : null;
      if (key && destination)
        intent.handoff(() =>
          focusByKey(
            key,
            () => destination,
            (named) => named !== destination && intent(),
          ),
        );
      return Boolean(destination);
    });
  }

  function restoreEntryFocus(
    entry: Entry,
    focus: Extract<SavedFocus, { kind: "entry" }>,
    intent: UserIntent,
  ) {
    const host = hosts.get(entry.key);
    const control = clusterMarginEntries(host).find(
      (candidate) =>
        contributionEntryRecord(candidate).key === focus.key &&
        (contributionEntryRecord(candidate).owner ?? null) === focus.owner,
    );
    if (!control) return false;
    if (focused(readAtom) === control) return true;
    // Roving tabindex is painted in the margin's next layout frame. The semantic
    // destination is already known here, so lend it a stop if that frame has not run.
    intent.handoff(() => focusDestination(control, "return"));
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
    let onMarker: HTMLElement | null = null;
    documentRuntime.registry.subscribe(focusedMarker, (row) => {
      for (const marker of [onMarker, row]) {
        const host = marker?.lfEntry && hosts.get(marker.lfEntry.key);
        if (host?.marker === marker) crossedByFocus(host);
      }
      onMarker = row;
    });
    document.addEventListener("lf-margin-layout", () => {
      roving.noteRowsChanged();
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
    const unfolded = () => {
      const key = openKey();
      return key === null ? null : (hosts.get(key) ?? null);
    };
    onPressAway(
      (path) => {
        const host = unfolded();
        return host !== null && !path.includes(host) && !path.some(inRetainedContext);
      },
      () => setOptionsOpen(null, false),
    );
    roving.mount();
    window.addEventListener("resize", () => scheduleWidthRender());
    renderAnnotations();
    // Before the foreground, whose chips anchor to the margin's rows (base/chrome.js). The
    // card needs no place of its own: floating.js positions it, and its Tab route
    // follows its entry wherever it stands (thread-preview.js).
    move(chromeRoot, nav, chromeForeground);
  }
  return {
    pageMapActive: () =>
      roving.availableRows().some((row) => row === focused(readAtom)),
    releaseForMap: (entry: Entry) => {
      if (openKey() && openKey() !== entry.key) setOptionsOpen(entry, false);
      closePreview();
    },
    mapFocusTarget: (entry: Entry | null) => {
      const visible = roving.visibleRows();
      return entry
        ? (hosts.get(entry.key)?.marker ?? null)
        : (visible.find((row) => row.tabIndex === 0) ?? visible[0] ?? null);
    },
    targetFor,
    paint: renderNow,
    flushLayout: flushMarginLayout,
    scheduleThreadPreviewPosition: card.schedulePosition,
    marginTargetAt,
    marginEntryContextContains,
    focusForNavigation: roving.focusForNavigation,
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
      shownAtom: card.shownThreadAtom,
      close: closePreview,
      control: (id: string) => {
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
