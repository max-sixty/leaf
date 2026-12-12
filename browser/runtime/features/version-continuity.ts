/* User reading, editing, and reload-handoff continuity across live revisions,
 * layout shifts, region subjects, and document arrivals (`features/version.js`).
 *
 * Retained nodes keep their mechanical state. Replaced nodes use `records/carry.js`'s
 * authored-id contract. Both installs restore authored values and disclosures; the
 * patch passes its retained nodes so restoration skips them. Registered draft editors
 * carry native editing under their existing replacement identity; module state cannot
 * cross documents. Drafts and chrome preferences use their own stores.
 *
 * A fresh-document install is a reload, so it returns the user to the entry's record as
 * every reload does (records/history.js, `beginArrival`): the page's place, the thread
 * view and where they were in it, which reader the margin's rule opens it in where its
 * passage is gone (records/thread/address.js, `claim`), the panel's list, focus, and
 * the selection. A reload Leaf asks for (transport/layer-client.js, `reloadDocument`),
 * as a fresh-document install does and as a delivery that moved on does, such as a
 * server restarted under another Leaf (`reloadNow`), also hands the document it loads a
 * page-scoped, one-use handoff (`captureHandoff`) of what the record doesn't hold: each
 * reading region's place, the values typed into authored controls, but for one the user
 * has changed since the document started, with focus and its caret where it was in one,
 * back in the replacement turn so typing goes on before the page presents, the words
 * being written with their native editing session, the comparison and the pointer. The
 * document that reload loads, at that revision or a newer one, puts back what it
 * carries; prepaint.js says which departures hand a handoff on, and what. Where the
 * user was belongs to the entry they left, so an arrival at another, as after Back
 * taken before Leaf starts, takes from the handoff only what it carries of the
 * document: the values, disclosures, comparison and pointer, which a Back within one
 * document keeps too. Since the handoff describes the moment the document went, a
 * reload that ends the document later, as after the user stays at a page's own leave
 * prompt, hands over the place they then left.
 *
 * An in-place patch is no navigation, so it restores the page's
 * place, the margin's and the panel's thread location, focus, and the selected
 * obligation by id itself; it gives an unnamed replaced control no guessed focus.
 *
 * `captureView` records a place (readings/reading-place.js) for the page and each
 * reading region, and the decision landmark. `restoreView` returns the user to them.
 * `installArrival` resolves arrival precedence once (`records/document-arrival.js`) and
 * keeps a fresh navigation aimed at an element landed while the page arrives
 * (`landFragment`). `landArrival` runs after presentation: a valid handoff restores its
 * part; unexpected mechanical failures report without blocking proved state or deferred
 * arrivals. A fresh navigation aimed nowhere arrives at a new entry, which holds no
 * record, so where the page shows another revision since this tab last left it, the
 * view the tab saved as it left (`savedView`, written at `pagehide`) places it. Every
 * reload and full-document traversal returns to its entry's record instead.
 * Comparison is restored after activation because its base must be fetched again.
 * Reading position is restored even after a patch because content above it may have
 * changed height.
 */
import { inputs } from "../base/inputs.js";
import { pointerAt, restorePointer } from "../base/pointer.js";
import {
  afterSettling,
  observePreparations,
  renderingState,
} from "../base/rendering.js";
import type { PreparationPhase } from "../base/rendering.js";
import { frameFor, watchScrollEnds } from "../dom/arrivals.js";
import { focusDestination, focused, onCurrentLocation } from "../dom/focus.js";
import { inputCount, onUserInput } from "../dom/focus-targets.js";
import {
  SCROLL_SLACK,
  chosenSince,
  moveScrollerBy,
  pageScroller,
  placeKept,
  scrollChoices,
} from "../dom/scrolling.js";
import { restrictUserIntent, retainUserIntent } from "../dom/user-intent.js";
import type { UserIntent } from "../dom/user-intent.js";
import { reveal } from "../dom/widget-elements.js";
import {
  cancelRender,
  nextAnimation,
  nextRender,
  sizeObserver,
} from "../lib/frame-pass.js";
import { closedOver, under } from "../lib/shadow-tree.js";
import {
  anchoringIsReady,
  fragmentAddress,
  fragmentTarget,
  revealAddressed,
} from "../readings/anchor-resolution.js";
import type { Shown } from "../readings/widget-reveals.js";
import { PAGE_OUTPUT_SCOPE } from "../state/page-source.js";
import {
  elementById,
  focusInPage,
  inPage,
  pageDocument,
} from "../readings/passages.js";
import { deferredArrival } from "../readings/presentation.js";
import {
  blocksOnScreen,
  capturePlace,
  hasLandmark,
  pageReadingBlock,
  placeNode,
  placeOffset,
  rawOffsetFits,
  restorePlace,
} from "../readings/reading-place.js";
import type { ReadingPlace } from "../readings/reading-place.js";
import {
  containingReadingRegionFor,
  effectiveScroller,
  onReadingInput,
  readingRegion,
  readingRegionFor,
  readingRegionOfBody,
  readingRegions,
  recentReadingRegion,
  regionScrollBehavior,
  regionsSettled,
  shownRegionBounds,
  watchReadingRegionTransitions,
} from "../readings/reading-regions.js";
import type {
  ReadingRegion,
  ReadingTransition,
  RegionShift,
} from "../readings/reading-regions.js";
import { inputScroller } from "../readings/scroll-containers.js";
import { focusPlace } from "../readings/user-place.js";
import {
  carriedAcross,
  documentState,
  keepTyped,
  restoreCarry,
} from "../records/carry.js";
import type { CarryRecord, TypedWords } from "../records/carry.js";
import { keepOnPage } from "../records/draft-resume.js";
import { acceptHandoff, resolveDocumentArrival } from "../records/document-arrival.js";
import type { NavigationKind } from "../records/document-arrival.js";
import {
  captureDraftEditing,
  draftEditingDestination,
  draftEditingStands,
  restoreDraftEditing,
} from "../records/draft-editors.js";
import { pendingRestoration, retarget } from "../records/history.js";
import type { Restoration } from "../records/history.js";
import { heldThread, replyDestination } from "../records/thread/focus.js";
import { readAtom } from "../base/state-atom.js";
import { restoreReplyEditing } from "../records/thread/replies.js";
import { drawnThreadId } from "../records/thread/selectors.js";
import { runtime } from "../state/context.js";
import { tabStore } from "../state/tab-store.js";
import { LayerClient } from "../transport/layer-client.js";
import { getService } from "../base/document-context.js";
import { fragmentShown, scrollToFragment } from "./anchor-travel.js";
import type { ComparisonBase } from "./version-picker.js";

// Semantic reading position preserved across authored-document replacement.
const VIEW_KEY = "lf-view";

type CapturedView = {
  page: ReadingPlace | null;
  revision: number | null;
  activeRegion: string | undefined;
  regions: Record<string, ReadingPlace>;
};

export function createVersionContinuity({
  openThread,
  refreshThread,
  captureObligationCurrentLocation,
  restoreObligationCurrentLocation,
  getAuthoredSource,
  getReloadRevision,
  selectedBase,
  setPendingComparison,
  showComparison,
}: {
  openThread: Parameters<typeof replyDestination>[1];
  refreshThread: () => unknown;
  captureObligationCurrentLocation: () => string | null;
  restoreObligationCurrentLocation: (currentLocation: string | null) => void;
  getAuthoredSource: () => ParentNode;
  getReloadRevision: () => number | null;
  selectedBase: () => ComparisonBase | null;
  setPendingComparison: (base: ComparisonBase) => void;
  showComparison: (base: ComparisonBase) => void;
}) {
  // Patch against the authored baselines. Retained nodes keep their live state;
  // replacement nodes recover eligible state through carry and obligation restoration.
  function captureEditingContinuity() {
    const draftEditing = captureDraftEditing();
    return {
      draftEditing,
      replyThread: draftEditing?.mirrored ? drawnThreadId(heldThread(readAtom)) : null,
      // A replaced reply box takes focus back either way, but is brought into view only
      // where it was where the user is (readings/user-place.js, `focusPlace`).
      replyInView: focusPlace() !== null,
      // Obligation location is the fallback for unnamed controls. An exact editor already
      // has a replacement identity, so its parent obligation does not also own focus.
      obligationCurrentLocation: draftEditing
        ? null
        : captureObligationCurrentLocation(),
    };
  }

  // Mechanical landing is outside proved semantic presentation. An unexpected
  // failure reports once through the page error owner and leaves both installs free
  // to finish receipt accounting and initial presentation/deferred arrivals.
  async function landContinuity(land: () => unknown) {
    try {
      await land();
    } catch (error) {
      getService(LayerClient).reportPageError(error, `Revision continuity failed`);
    }
  }

  // `work` with the session of the reply being written open, where one is, as a
  // resolved thread's reply keeps its thread drawn while the user writes in it.
  async function keepReplySession(
    { draftEditing, replyThread }: ReturnType<typeof captureEditingContinuity>,
    work: () => Promise<void>,
  ) {
    if (!replyThread || !draftEditing) return work();
    await restoreReplyEditing(draftEditing, async () => {
      // Mechanical recovery changes which settled discussion currently stands.
      await refreshThread();
      await work();
      return null;
    });
  }

  async function restoreEditingContinuity(
    continuity: ReturnType<typeof captureEditingContinuity>,
    currentIntent: UserIntent,
  ) {
    if (!currentIntent()) return;
    const { draftEditing, replyThread, replyInView, obligationCurrentLocation } =
      continuity;
    currentIntent.handoff(() =>
      restoreObligationCurrentLocation(obligationCurrentLocation),
    );
    if (!draftEditing) return;
    const mayRestore = restrictUserIntent(currentIntent, () =>
      draftEditingStands(draftEditing),
    );
    if (!mayRestore()) return;
    if (restoreDraftEditing(draftEditing, focused(readAtom))) return;
    const input = replyThread
      ? await restoreReplyEditing(draftEditing, async () => {
          // Mechanical recovery changes which settled discussion currently stands.
          // Present that session before its route reads the annotation directory.
          await refreshThread();
          return mayRestore()
            ? replyDestination(replyThread, openThread, mayRestore, {
                scroll: replyInView,
              })
            : null;
        })
      : draftEditingDestination(draftEditing, mayRestore.handoff);
    if (!replyThread && input)
      mayRestore.handoff(() => focusDestination(input, "return"));
    if (mayRestore()) restoreDraftEditing(draftEditing, input);
  }

  // The continuity handoff to the fresh document a reload Leaf asked for loads, read as
  // this document goes or goes hidden (prepaint.js; `installArrival`), so it holds the
  // place the user left, keys typed while the reload loaded included. The reload lands
  // at its `revision` or a newer one. The handoff holds only what the entry's record
  // doesn't (the header). Where the page's words can't be anchored yet, the document
  // has no place to read, so the handoff carries what the document holds alone: the
  // values, ticks and disclosures, the comparison and the pointer.
  function captureHandoff() {
    const revision = getReloadRevision() ?? runtime.currentRevision;
    if (revision === null) return null;
    const records = carriedAcross(pageDocument(), getAuthoredSource());
    const content = {
      obligationCurrentLocation: null,
      comparison: selectedBase(),
      pointer: pointerAt(),
      revision,
    };
    if (!anchoringIsReady()) return { ...content, carry: documentState(records) };
    return {
      ...content,
      view: { ...captureView(), page: null },
      ...captureEditingContinuity(),
      carry: records,
      // The entry the user left, where the handoff's place belongs (`installArrival`).
      entry: window.navigation?.currentEntry?.key ?? null,
    };
  }

  // ---------- reading continuity across a replacement ----------
  // Capture passage and decision landmarks plus each reading region's position. Resolve
  // a passage first, then its section, then a raw offset in the same scroller at the
  // same width and revision (readings/reading-place.js, `rawOffsetFits`). Document travel stores
  // this reading per tab; restored chrome layout precedes scroll recovery.

  function captureView(): CapturedView {
    dropGonePlaces();
    const active = activeReadingRegion(readingRegions());
    const view: CapturedView = {
      page: capturePlace(null),
      revision: runtime.currentRevision,
      activeRegion: active?.id,
      regions: Object.fromEntries(
        [...places].flatMap(([id, { reading }]) =>
          id === PAGE ? [] : [[id, reading]],
        ),
      ),
    };
    for (const region of readingRegions()) {
      if (!shownRegionBounds(region)) continue;
      if (regionScrollBehavior(region) !== "bounded" && region.id !== active?.id)
        continue;
      const reading = capturePlace(region);
      if (reading) view.regions[region.id] = reading;
    }
    return view;
  }

  function restoreView(view: CapturedView, currentIntent: UserIntent) {
    // Every restore of a whole view is a handoff that supersedes the places a shift
    // was holding, as a shift while widgets upgrade before an arrival lands.
    releaseHolds();
    const regions = new Map(readingRegions().map((region) => [region.id, region]));
    const active =
      (view.activeRegion === undefined ? undefined : regions.get(view.activeRegion)) ??
      containingReadingRegionFor(focusPlace()) ??
      readingRegionFor(pageReadingBlock());
    if (active) reveal(active.host, currentIntent);
    const restored = new Set();
    const activePlace = active
      ? {
          region: active,
          reading: view.regions[active.id],
          box: effectiveScroller(active),
        }
      : null;
    // An empty flow region has only the page scroller's raw offset. Let the containing
    // page landmark restore that shared box instead; a raw offset belongs only to the
    // same semantic scrollport that supplied it.
    if (
      activePlace?.reading &&
      (hasLandmark(activePlace.reading) ||
        (rawOffsetFits(activePlace.reading, activePlace.box) &&
          activePlace.box !== pageScroller))
    ) {
      restorePlace(activePlace.reading, activePlace.region, currentIntent);
      restored.add(activePlace.box);
    } else if (view.page) {
      restorePlace(view.page, null, currentIntent);
      restored.add(pageScroller);
    }
    // A bounded region can stand in a page that scrolls as well, as a shot's capture
    // stage does in a document page: the page keeps its own place beside the region's.
    if (
      view.page &&
      !restored.has(pageScroller) &&
      (hasLandmark(view.page) || rawOffsetFits(view.page, pageScroller))
    ) {
      restorePlace(view.page, null, currentIntent);
      restored.add(pageScroller);
    }
    for (const [id, reading] of Object.entries(view.regions ?? {})) {
      const region = regions.get(id);
      if (!region || !shownRegionBounds(region)) continue;
      const box = effectiveScroller(region);
      if (restored.has(box)) continue;
      if (!hasLandmark(reading) && !rawOffsetFits(reading, box)) continue;
      restorePlace(reading, region, currentIntent);
      restored.add(box);
    }
  }

  // The revision handoff restores the region the user works first, so that a box two
  // regions share lands where that one left it. Focus names a region only while it is
  // where the user is (readings/user-place.js, `focusPlace`): a pane the reader scrolled away
  // from, though it keeps their focus, would take them back to it.
  const activeReadingRegion = (candidates = readingRegions()) => {
    const focusedRegion = containingReadingRegionFor(focusPlace());
    if (focusedRegion && candidates.some(({ id }) => id === focusedRegion.id))
      return focusedRegion;
    const recent = candidates.find(({ id }) => id === recentReadingRegion()?.id);
    if (recent) return recent;
    return candidates
      .flatMap((region) => {
        const measured = blocksOnScreen(region).next().value;
        return measured ? [{ region, rect: measured[1] }] : [];
      })
      .sort((a, b) => a.rect.top - b.rect.top)[0]?.region;
  };

  // ---------- the user's place in each scroller, across layout changes ----------
  // A window crossing a width, a viewport changing height or a panel opening rewraps the
  // page and its regions, and can hand a region to another scroller, in layout, with no
  // moment before it to read the user's place in. So each scroller's place is recorded as
  // the user leaves it, and restored when its layout shifts.
  //
  // One place per scroller, read from the words that scroller carries: the page's from
  // every word outside a box that scrolls on its own, flowing regions included
  // (readings/reading-place.js, `capturePlace`), and each bounded region's from its body. It is
  // recorded when a scroll the reader made comes to rest or ends in that scroller, and
  // where the user is or steps, in the scroller holding them (`recordPlaces`). A
  // place whose scroller is gone goes with the next record.
  //
  // After a shift, each scroller it touched takes the newest place that speaks for it,
  // newest by the reader's acts rather than by when it was read:
  // its own, one recorded in a scroller that carried its words before the shift, or one
  // whose landmark it now carries. Where a region was handed across, that is usually the
  // place recorded in the scroller that carried it before, so a pane that turns into
  // flow brings its passage to the page, and a passage the page carried is found in the
  // pane that now scrolls it. Where the newest such place has no landmark the scroller
  // carries, it lands nowhere rather than on an older place the user has since left. A
  // scroller given no place keeps what the browser's anchoring left, moved with its
  // landing band.
  //
  // Only the user moves their place, and a scroll is theirs when it ends as their choice
  // (dom/scrolling.js, `chosenSince`): a wheel, a key, a landing, a page's script or the
  // browser's own travel, but not a clamp, an anchoring adjustment or a place keeper's
  // write. A restore is the runtime's move: read back, it can name other words than the
  // place it restored, and it can fall short of that place, cut off by its box's range,
  // as a pane already at its top cannot lower its words to where the page had them, or a
  // page cannot reach a passage below a widget still drawn at its old size. So a box the
  // runtime restored holds the place it was given until someone moves it (`held`): input
  // the reader aims at the box, or a scroll that carries the held landmark with it.
  // Leaving the window or opening the browser's find bar moves nothing, so neither ends
  // a hold; the scroll find makes is read like any other. Nothing records over a held
  // box, so the next shift starts from the words the user read rather than from wherever
  // the runtime left them, and while the shift's layout settles the place is applied
  // again (`watchHolds`), as a widget drawing a frame late moves it. A revision ends
  // every hold, since its own handoff places the reader. Between a shift and its restore
  // nothing is recorded, since the shift's own scrolls are no one's place, and a box the
  // reader chose a scroll in since its place was recorded is left where they chose. The
  // end of a scroll a restore started is the runtime's, wherever layout carried the box
  // before it (`writing`), and input counts for the box it scrolls, not the document.
  //
  // A region can show one subject of several in turn (readings/reading-regions.js,
  // `showReadingSubject`). The place of a subject leaving is kept by subject, and the
  // one showing returns the reader to theirs.
  const PAGE = "$page";
  type RecordedPlace = {
    reading: ReadingPlace;
    at: number;
    choices: number;
    inputs: number;
  };
  type PlaceHold = {
    box: WeakRef<Element>;
    reading: ReadingPlace;
    since: number;
    offset: number;
    top: number;
    currentIntent: UserIntent;
  };
  const places = new Map<string, RecordedPlace>();
  let placeCount = 0;
  let shifting = false;
  // Each hold by the scroller it holds, named as places are: the page, or a bounded
  // region's id. The box itself is held weakly, so a box a widget replaces without a
  // revision leaves memory with the document, and its hold ends at its next reading.
  const holds = new Map<string, PlaceHold>();
  const subjectPlaces: Map<string, Map<string | null, ReadingPlace>> = new Map();
  let reapply: ResizeObserver | null = null;
  // The identity a box scrolls as: the page, a bounded region's id, or undefined.
  const boxId = (box: Element) => (box === pageScroller ? PAGE : regionForBox(box)?.id);
  // The hold `box` still keeps, or null once someone has moved it: input aimed at the
  // box, or a scroll that carried the held landmark with it. Which moved, the box or
  // what it shows, says whose the move was. A scroll moves the box and the landmark by
  // the same distance, whoever made it and whether or not its sequence has ended yet.
  // Layout moves the words, under a box that stays or that anchoring moves to keep
  // something else still, by a distance of its own, and the next application puts them
  // back. A scroll and a layout change in one frame are ambiguous: they read as
  // layout's only while the shift's layout settles, and as someone's after that. A
  // landmark the box no longer carries, or a box that no longer scrolls as the one held,
  // ends the hold.
  const held = (box: Element) => {
    const id = boxId(box);
    return id === undefined ? null : holdOf(id);
  };
  function holdOf(id: string) {
    const hold = holds.get(id);
    if (!hold) return null;
    const box = hold.box.deref();
    const region = box && boxId(box) === id ? regionForBox(box) : undefined;
    const moved = region === undefined ? "gone" : movedAway(box, hold, region);
    const acted = box !== undefined && inputSince(box, hold.since);
    if (!moved && !acted && hold.currentIntent()) return hold;
    holds.delete(id);
    if (!holds.size) stopReapplying();
    // Where the reader acted in the box the restore put them in, that place is theirs,
    // as if recorded before they acted, so whatever their act moves records over it.
    // Where a scroll carried the landmark away, the place it left is that scroll's.
    if (moved === "carried" || (!moved && acted)) {
      const reading = moved ? capturePlace(region) : hold.reading;
      if (reading)
        places.set(id, {
          reading,
          at: ++placeCount,
          choices: scrollChoices(),
          inputs: moved ? inputCount() : hold.since,
        });
    }
    return null;
  }
  // Whether the held place still stands in its box: null where it does, or where
  // layout alone moved it; "carried" where a scroll took the landmark with the box;
  // "gone" where the box no longer carries it. A box that scrolled while its landmark
  // moved by another distance is layout's while the shift's layout settles, when
  // anchoring answers a change the layout made, and someone's after that, as a script
  // that scrolls as content grows above the reader. A landmark a widget is repainting is
  // missing only for a moment while the layout settles, so the hold waits it out.
  const movedAway = (
    box: Element | undefined,
    hold: PlaceHold,
    region: ReadingRegion | null,
  ) => {
    const settling = reapply !== null;
    const node = placeNode(hold.reading);
    if (!node) return settling ? null : "gone";
    // A landmark another box now carries, as a pane taking its words from the page, is
    // no place of this box's to hold.
    if (boxOf(node) !== box) return "gone";
    const now = placeOffset(hold.reading, region);
    if (now === null) return settling ? null : "gone";
    const scrolled = box.scrollTop - hold.top;
    const shifted = now - hold.offset;
    if (Math.abs(shifted) <= SCROLL_SLACK) {
      hold.top = box.scrollTop;
      return null;
    }
    if (Math.abs(scrolled) <= SCROLL_SLACK) return null;
    if (Math.abs(shifted + scrolled) <= SCROLL_SLACK) return "carried";
    return settling ? null : "carried";
  };
  // The input count when the reader last aimed input at each box: a wheel or touch at
  // the box under it, a key at the box holding focus. A scroll the box passes on to the
  // one around it is that one's to record when it ends.
  const touched = new WeakMap<Element, number>();
  const inputSince = (box: Element, count: number) => (touched.get(box) ?? 0) > count;
  // A scroll the runtime's own restore started is the runtime's when it ends, wherever
  // layout settling carried the box before the end, unless the reader aimed input at
  // the box meanwhile: the end of a keeper's sequence the layout moved on is no choice
  // of the reader's (dom/scrolling.js counts it as one). `writing` holds each box a restore
  // moved until its sequence ends; `ownEnd` the choice count of that end.
  const writing = new WeakMap<Element, number>();
  const ownEnd = new WeakMap<Element, number>();
  const wrote = (box: Element, from: number) => {
    if (box.scrollTop !== from) writing.set(box, inputCount());
  };
  const readerChose = (box: Element, count: number) =>
    chosenSince(box, Math.max(count, ownEnd.get(box) ?? 0));
  // The bounded region scrolling a box, null for the page, undefined for neither.
  const regionForBox = (box: Element | undefined) => {
    if (box === pageScroller) return null;
    const region = readingRegionOfBody(box);
    return region && regionScrollBehavior(region) === "bounded" ? region : undefined;
  };
  const boxOf = (node: Node | null) =>
    effectiveScroller(containingReadingRegionFor(node));
  const dropGonePlaces = () => {
    for (const map of [places, subjectPlaces])
      for (const id of map.keys())
        if (id !== PAGE && !readingRegion(id)) map.delete(id);
  };

  // A place is the reader's when they chose a scroll in its box since it was last
  // recorded (dom/scrolling.js, `chosenSince`), acted since, as a wheel does before its
  // scroll ends, or stand in the box (`currentLocation`). Only those records rank (`at`): a
  // scroll layout made, a clamp or an anchoring adjustment, records nothing, and a box's
  // first place, taken as the page arrives, ranks below every one the reader made.
  function recordPlaces(
    boxes: readonly Element[],
    { currentLocation = false }: { currentLocation?: boolean } = {},
  ) {
    if (
      shifting ||
      compositionChanges.size ||
      !regionsSettled([...boxes, focused(readAtom)])
    )
      return;
    dropGonePlaces();
    for (const box of boxes) {
      const region = regionForBox(box);
      if (region === undefined || held(box)) continue;
      if (region && !(inPage(region.host) && shownRegionBounds(region))) continue;
      const before = places.get(region ? region.id : PAGE);
      const acted =
        currentLocation ||
        readerChose(box, before?.choices ?? 0) ||
        inputSince(box, before?.inputs ?? 0);
      if (before && !acted) continue;
      const reading = capturePlace(region);
      if (!reading || reading.scroller === undefined) continue;
      places.set(reading.scroller, {
        reading,
        at: acted ? ++placeCount : 0,
        choices: scrollChoices(),
        inputs: inputCount(),
      });
    }
  }

  // The newest place speaking for `box`, where it lands there: by a landmark the box now
  // carries, by a section holding the whole box, which lands it at its start, or by the
  // box's own end, or its raw offset where its width and revision are those it was read
  // at (readings/reading-place.js, `rawOffsetFits`). `before` names the scrollers that carried the
  // box's words before the shift; with none, as for a region returning from
  // concealment, only the box's own place speaks for it. Places the reader made rank
  // by when they made them; among places none of them made, such as those the page
  // arrived with, the box's own speaks for it, so a region the reader never read in
  // doesn't move the page to itself as a resize carries it into the page.
  function placeFor(
    box: Element,
    recorded: ReadonlyMap<string, RecordedPlace>,
    before: Set<string | undefined> | null,
  ) {
    const region = regionForBox(box);
    if (region === undefined) return null;
    const own = region ? region.id : PAGE;
    let found: (RecordedPlace & { lands: boolean | null }) | null = null;
    for (const [id, entry] of recorded) {
      if (!before && id !== own) continue;
      const node = placeNode(entry.reading);
      const carried = node
        ? boxOf(node) === box
        : id === own && (entry.reading.end || rawOffsetFits(entry.reading, box));
      const ranks =
        !found || entry.at > found.at || (entry.at === found.at && id === own);
      if ((carried || id === own || before?.has(id)) && ranks)
        found = { ...entry, lands: carried || (node && under(box, node)) };
    }
    return found?.lands ? found : null;
  }

  function restoreShifted(
    shifted: RegionShift[],
    currentIntent: UserIntent,
    recorded: ReadonlyMap<string, RecordedPlace>,
  ) {
    shifting = false;
    if (compositionChanges.size) return;
    if (!currentIntent()) return;
    const page = shifted.find((shift) => shift.region === null);
    if (page?.band) {
      const from = pageScroller.scrollTop;
      moveScrollerBy(pageScroller, -page.band);
      placeKept(pageScroller);
      wrote(pageScroller, from);
    }
    const boxes: Map<Element, Set<string | undefined>> = new Map(
      page ? [[pageScroller, new Set()]] : [],
    );
    const returning = new Set();
    const touch = (box: Element) => {
      let before = boxes.get(box);
      if (!before) {
        before = new Set();
        boxes.set(box, before);
      }
      return before;
    };
    const idOf = (box: Element) =>
      box === pageScroller ? PAGE : readingRegionOfBody(box)?.id;
    for (const shift of shifted) {
      if (shift.region === null || !shownRegionBounds(shift.region)) continue;
      const { from, to, returned } = shift;
      // The box a region left keeps its own place: it holds the rest of its words,
      // which the region's leaving moved only as layout moves them. A region returning
      // from concealment had no words in the box that carried it.
      if (returned) returning.add(to);
      touch(to);
      if (from !== to && !returned) touch(to).add(idOf(from));
    }
    for (const [box, before] of boxes) {
      const region = regionForBox(box);
      if (region === undefined) continue;
      const place = placeFor(box, recorded, returning.has(box) ? null : before);
      if (!place || readerChose(box, place.choices)) continue;
      const from = box.scrollTop;
      restorePlace(place.reading, region, currentIntent);
      wrote(box, from);
      const offset = placeOffset(place.reading, region);
      if (offset === null) continue;
      holds.set(region ? region.id : PAGE, {
        box: new WeakRef(box),
        reading: place.reading,
        since: inputCount(),
        offset,
        top: box.scrollTop,
        currentIntent,
      });
    }
    // The layout is settling from here, so the holds are read under its window.
    watchHolds();
    for (const id of [...holds.keys()]) holdOf(id);
  }

  // Apply each held place again while the shift's layout settles, as a widget drawing
  // a frame late changes it, and only then: re-application exists for that late layout,
  // and outliving it would put back a place under whatever else changes the page. The
  // window closes at the first quiet rendering update after the last widget
  // preparation lands (base/rendering.js, `afterSettling`), which includes the layout the
  // preparation committed and the size changes it made, with every region standing
  // where it was last seen (`regionsSettled`); or once the last hold ends, or a
  // revision ends them all. A preparation keeps it open however long a slow device
  // takes, and its release, not a frame, is what the window waits on. Two caps stand
  // for a page that never settles, as one whose animated chart keeps redrawing:
  // `SETTLING` deliveries, and `SETTLING_MS` with no preparation pending, counted from
  // the window's opening or the last release and closing a rendering update after, so a
  // release's layout lands first even when frames paused. Without them, every later move
  // would read as layout's. What moves a place is the page's own content or its bounded
  // region's, and it lands only in the box it was restored into.
  const SETTLING = 12;
  const SETTLING_MS = 1000;
  let closeWindow = () => {};
  // Heard from the controller's start, since a preparation reports its end only to
  // those who heard it begin, and one a width change sets going can begin before the
  // shift that opens the window is announced.
  let preparation: (phase: PreparationPhase) => void = () => {};
  observePreparations((phase) => preparation(phase));
  const stopReapplying = () => {
    reapply?.disconnect();
    reapply = null;
    closeWindow();
  };
  const releaseHolds = () => {
    holds.clear();
    stopReapplying();
  };
  function watchHolds() {
    stopReapplying();
    if (!holds.size) return;
    const again = frameFor(document.documentElement, () => {
      for (const id of [...holds.keys()]) {
        const hold = holdOf(id);
        if (!hold) continue;
        const box = hold.box.deref();
        const region = regionForBox(box);
        if (!box || region === undefined) continue;
        const now = placeOffset(hold.reading, region);
        if (now === null || Math.abs(now - hold.offset) <= SCROLL_SLACK) continue;
        const from = box.scrollTop;
        restorePlace(hold.reading, region, hold.currentIntent);
        wrote(box, from);
        const offset = placeOffset(hold.reading, region);
        if (offset !== null) hold.offset = offset;
        hold.top = box.scrollTop;
      }
      if (!holds.size) stopReapplying();
    });
    let deliveries = 0;
    const observer = sizeObserver(() => {
      if (reapply !== observer) return;
      if (++deliveries > SETTLING) return stopReapplying();
      again();
    });
    reapply = observer;
    const close = () => reapply === observer && stopReapplying();
    const prepared = () => renderingState().preparationsSettled;
    let unwait = () => {};
    let cap = 0;
    // The cap's turn: a preparation beginning, a later wait or the window closing ends
    // it, standing down closing frames an expired cap has already queued.
    let turn = 0;
    const standDown = () => {
      clearTimeout(cap);
      turn++;
    };
    const wait = () => {
      unwait();
      standDown();
      const mine = turn;
      // A held box far off screen is checked too, as a record checks its own box.
      const held = () => [...holds.values()].map(({ box }) => box.deref());
      unwait = afterSettling(
        () => prepared() && (regionsSettled(held()) ? close() : wait()),
      );
      cap = setTimeout(
        () => nextAnimation(() => nextAnimation(() => mine === turn && close())),
        SETTLING_MS,
      );
    };
    preparation = (phase) => {
      if (phase === "begin") standDown();
      else if (prepared()) wait();
    };
    closeWindow = () => {
      closeWindow = preparation = () => {};
      unwait();
      standDown();
    };
    if (prepared()) wait();
    reapply.observe(pageDocument());
    for (const hold of holds.values()) {
      const box = hold.box.deref();
      if (box && box !== pageScroller)
        for (const child of box.children) reapply.observe(child);
    }
  }

  // Each composition change in progress (`preserveReadingRegions`), by its owner: the
  // user's intent when it began and the places of its own scrollers then. Inside a
  // composition only its own scrollers are restored: document travel belongs to the
  // navigation that changed it. A widget may recompose without the user, so what it
  // captures serves its own restore and is no place the user recorded.
  const compositionChanges: Map<
    Element,
    { currentIntent: UserIntent; captured: Map<string, ReadingPlace> }
  > = new Map();
  const ownBoxes = (owner: Element) =>
    readingRegions()
      .filter(
        (region) =>
          regionScrollBehavior(region) === "bounded" &&
          under(region.body, owner) &&
          shownRegionBounds(region),
      )
      .map((region) => region.body);

  function ownRegion(box: Element) {
    const region = regionForBox(box);
    if (!region)
      throw new Error("A bounded reading box must retain its registered region");
    return region;
  }

  // When a region switches subject, keep the reader's last recorded place for the
  // subject leaving and restore the place saved for the subject showing. Neither
  // waits on a composition around it, which restores where the reader is in what shows
  // rather than which subject shows. The box's place and hold are kept under the id
  // the box scrolls as (`readingRegionOfBody`), which on a box another region also
  // holds may be that region's; the places by subject are kept under the region
  // showing the subject.
  function showSubject(region: ReadingRegion, previous: string | null) {
    const box = region.body;
    const scroller = (readingRegionOfBody(box) ?? region).id;
    const place = places.get(scroller);
    if (place) {
      let subjects = subjectPlaces.get(region.id);
      if (!subjects) {
        subjects = new Map();
        subjectPlaces.set(region.id, subjects);
      }
      subjects.set(previous, place.reading);
    }
    holds.delete(scroller);
    const reading = subjectPlaces.get(region.id)?.get(region.subject);
    if (!reading) {
      places.delete(scroller);
      return;
    }
    // The place stands for this subject from now: the reader's scrolls in the box under
    // another subject chose nothing in this one.
    places.set(scroller, {
      reading,
      at: ++placeCount,
      choices: scrollChoices(),
      inputs: inputCount(),
    });
    const owner = regionForBox(box);
    if (owner && box.checkVisibility()) restorePlace(reading, owner);
  }

  function readingRegionTransition(transition: ReadingTransition) {
    if (transition.phase === "subject") {
      showSubject(transition.region, transition.previous);
      return;
    }
    // Announced from a resize observer's delivery; restoring there could reveal a
    // region and resize what the observer watches, so it waits for the next frame.
    // Nothing is recorded from the announcement until then: a scroll the shift itself
    // causes must not replace the place it is about to restore.
    if (transition.phase === "shift") {
      const currentIntent = retainUserIntent();
      const recorded = new Map(places);
      // The holds already in place stay under the window: this shift is more of the
      // same settling, and its restore reopens the window for what it holds.
      shifting = true;
      nextRender(() => restoreShifted(transition.shifted, currentIntent, recorded));
      return;
    }
    // A composition change captures the intact places before hiding any region, and its
    // restore owns the whole change: one nested inside it, such as tabs inside a
    // switching tab, must not replace those places with an intermediate layout. A region
    // it hides keeps its place for its return, but continuity does not reveal it over a
    // newer choice.
    const { owner } = transition;
    if (
      (transition.phase === "after" && transition.cancelled) ||
      [...compositionChanges.keys()].some(
        (ancestor) => ancestor !== owner && under(owner, ancestor),
      )
    ) {
      compositionChanges.delete(owner);
      return;
    }
    if (transition.phase === "before") {
      const prior = compositionChanges.get(owner);
      if (transition.retained && prior) {
        prior.currentIntent = retainUserIntent();
        return;
      }
      const captured = new Map<string, ReadingPlace>();
      for (const box of ownBoxes(owner)) {
        const region = ownRegion(box);
        const reading = capturePlace(region);
        if (reading) captured.set(region.id, reading);
      }
      compositionChanges.set(owner, { currentIntent: retainUserIntent(), captured });
      return;
    }
    const change = compositionChanges.get(owner);
    compositionChanges.delete(owner);
    if (!change?.currentIntent()) return;
    for (const box of ownBoxes(owner)) {
      const region = ownRegion(box);
      const reading = change.captured.get(region.id) ?? places.get(region.id)?.reading;
      if (reading && (hasLandmark(reading) || rawOffsetFits(reading, box)))
        restorePlace(reading, region, change.currentIntent);
    }
  }

  function scrollEventBox(event: Event) {
    return event.target === document
      ? pageScroller
      : event.target instanceof Element
        ? event.target
        : null;
  }

  let readingContinuityInstalled = false;
  function installReadingContinuity() {
    if (readingContinuityInstalled) return;
    readingContinuityInstalled = true;
    watchReadingRegionTransitions(readingRegionTransition);
    // A scroll is recorded on the first frame no scroll event reached: a long page is
    // read once a gesture rather than each frame. `scrollend` would say the same, but
    // Chrome holds it for a wheel until its gesture times out, past a resize that soon.
    const moving = new Set<Element>();
    let scrolls = 0;
    let resting = false;
    const rest = (seen: number) =>
      nextRender(() => {
        if (seen !== scrolls) return rest(scrolls);
        resting = false;
        const boxes = [...moving];
        moving.clear();
        recordPlaces(boxes);
      });
    const scrolled = (event: Event) => {
      const box = scrollEventBox(event);
      if (!box) return;
      moving.add(box);
      scrolls++;
      if (resting) return;
      resting = true;
      rest(scrolls);
    };
    document.addEventListener("scroll", scrolled, { capture: true, passive: true });
    // A scroll's end is the reader's choice (dom/scrolling.js), and a place taken before it
    // would read as older than that choice. WebKit, and Chromium for touch, end a scroll
    // frames after its last scroll event, so the end takes a place of its own. Like the
    // scroll listener above, it reads the document's own scrollers.
    watchScrollEnds((box) => {
      if (box.getRootNode() !== document) return;
      const written = writing.get(box);
      if (written !== undefined) {
        if (!inputSince(box, written)) ownEnd.set(box, scrollChoices());
        writing.delete(box);
      }
      nextRender(() => recordPlaces([box]));
    });
    for (const type of ["popstate", "hashchange"]) addEventListener(type, releaseHolds);
    // Arriving or editing changes the place even when no scroller moves. It is recorded
    // once a frame for each box, after any seat or layout commits, in the latest record's
    // turn: a key and the arrival it makes, or a key and its input, are read there once,
    // after everything the later of them queued. Read in the input's own task, it read
    // the page's layout midway through that task's writes, a forced layout of the whole
    // page on a long one, only to cover a window resized in the same frame; a frame that
    // resized records nothing (`regionsSettled`), so a shift there restores the place
    // recorded before the input.
    const settling = new Map<Element, number>();
    const recordCurrentLocation = () => {
      const at = focused(readAtom);
      if (!at || !focusInPage(at)) return;
      const box = boxOf(at);
      cancelRender(settling.get(box));
      settling.set(
        box,
        nextRender(() => {
          settling.delete(box);
          recordPlaces([box], { currentLocation: true });
        }),
      );
    };
    onCurrentLocation(recordCurrentLocation);
    onReadingInput(recordCurrentLocation);
    // Caret and selection keys are work in the same focused destination even
    // when they change no text and produce no input or focus event.
    onUserInput((event) => {
      if (event.type === "keydown" || event.type === "input") recordCurrentLocation();
      if (!["wheel", "touchstart", "keydown", "pointerdown"].includes(event.type))
        return;
      const at = event.type === "keydown" ? focused(readAtom) : event.composedPath()[0];
      const element =
        at instanceof Element ? at : at instanceof Node ? at.parentElement : null;
      const box = inputScroller(element, event);
      touched.set(box, inputCount());
      held(box);
    });
    nextRender(() =>
      recordPlaces([
        pageScroller,
        ...readingRegions()
          .filter((region) => regionScrollBehavior(region) === "bounded")
          .map((region) => region.body),
      ]),
    );
  }

  function installArrival({
    offline,
    navigation,
    restoration,
    url,
    intent,
    threadId,
    landAutofocus,
    releaseInitialFocus,
    wasDraftOpened,
  }: {
    offline: boolean;
    navigation: NavigationKind;
    restoration: Restoration | null;
    url: URL;
    intent: UserIntent;
    threadId: string | null;
    landAutofocus?: () => void;
    releaseInitialFocus?: () => void;
    wasDraftOpened?: () => boolean;
  }) {
    // Document-arrival precedence is decided once in `records/document-arrival.js`.
    // A reload and Back or Forward from another document return to the entry's record
    // (records/history.js); a reload Leaf asked for adds its handoff (`captureHandoff`). Two
    // arrivals hold no record: a fresh URL aimed at a target a widget generates, hides,
    // or moves (`landFragment`), and a new navigation in this tab to a page that shows
    // another revision since the tab last left it, whose new entry the view saved at
    // `pagehide` places (`savedView`), a passage being a better landmark there than the
    // old document's pixels.
    const currentRevision = runtime.currentRevision;
    // The handoff a departure at this document's entry handed it (prepaint.js), read at
    // a revision no newer than this one.
    type Handoff = Extract<
      NonNullable<ReturnType<typeof captureHandoff>>,
      { view: unknown }
    >;
    const handoff = offline
      ? null
      : acceptHandoff(window.lfStorage.handoff as Handoff | null, currentRevision);
    // Unreadable saved JSON means no saved view; it must not prevent page startup.
    const savedView = offline
      ? null
      : (() => {
          try {
            return JSON.parse(tabStore.get(VIEW_KEY) || "null");
          } catch {
            return null;
          }
        })();
    const arrival = resolveDocumentArrival({
      offline,
      navigation,
      hasEntryRecord: Boolean(restoration?.record),
      hasHandoff: Boolean(handoff),
      handoffPlacesUser: Boolean(handoff && window.lfStorage.placesUser()),
      handoffHandedFocus: window.lfStorage.handedFocus,
      hasSavedView: Boolean(savedView),
      savedViewRevision: savedView?.revision,
      threadId,
      hasFragmentTarget: Boolean(fragmentTarget(url.hash)),
    });

    // A fresh URL aimed at an element stays landed while the page arrives. The browser
    // lands it at parse time, before a widget hides the tabs around it, collapses a
    // disclosure over it, or declares a strip that covers it, and before presentation
    // adds controls above it; so the arrival lands it again at each step that changes
    // the page's geometry: once widgets upgrade, before the first state read, once
    // the page presents, and after declared deferred arrivals settle. Each landing is
    // the browser's own rule (`scrollToFragment`), the target's start at its scroller's
    // landing edge, taken in the geometry of that step, so a target nothing moved stays
    // where it is. The fragment is read before widgets upgrade, since the page's open
    // view is then named in the URL (records/views.js, as a root tab set's open panel), and that
    // is display state, not a destination. A reload or history traversal returns to its
    // entry's record instead (records/history.js), and input during the arrival ends it. However
    // the page arrived, a URL naming a widget's key asks the widget to draw the key's
    // part (`revealAddressed`) where the page doesn't show it once widgets upgrade
    // (anchor-travel.js, `fragmentShown`), so the widget shows the state the URL names:
    // the one a reload's restored offset was read over. The answer counts as a deferred
    // arrival, and a fresh URL lands on the part once it is drawn, or on the widget where
    // it draws none. A fragment followed once the page is here is travel's
    // (anchor-travel.js, `followFragment`), as is Back or Forward to one the page has
    // hidden since (`returnToFragment`); both read the same destination and reveal it the
    // same way.
    const arrivedAt = url.hash;
    let aimedAt: Element | false | null = null;
    let drawing: PromiseLike<unknown> | null = null;
    let shown: Shown;
    const land = () => {
      const address = aimedAt && intent() && fragmentAddress(arrivedAt, { shown });
      if (!address) return;
      const where = address.place ?? address.element;
      reveal(where, intent);
      scrollToFragment(address);
    };
    function landFragment() {
      const address = fragmentAddress(arrivedAt);
      const first = aimedAt === null;
      aimedAt ??= arrival.aimsFragment && (address?.element ?? null);
      if (!intent()) return;
      // The browser aimed its target (`:target`) at the element as it parsed, which
      // the root has since drawn anew (document-root.ts).
      if (first && aimedAt && location.hash === arrivedAt) retarget();
      // Asking a widget for a part opens whatever hides the widget (`revealAddressed`).
      // A reload or a traversal keeps the views the user left (prepaint.js,
      // `chooseView`), so it asks no widget that a closed box hides; a fresh URL does.
      if (
        address?.key != null &&
        !fragmentShown(address) &&
        !drawing &&
        (aimedAt || !closedOver(address.element))
      ) {
        const trip = revealAddressed(
          address.element,
          { id: address.id, scope: PAGE_OUTPUT_SCOPE },
          address.key,
          intent,
        );
        if (trip)
          drawing = deferredArrival(
            trip.then((at) => {
              shown = at;
              land();
            }),
          );
      }
      land();
    }

    const landDefaultFocus = () => {
      if (
        !intent() ||
        !arrival.landsAutofocus(
          Boolean(aimedAt),
          runtime.currentRevision,
          wasDraftOpened?.() ?? false,
        )
      )
        return;
      landAutofocus?.();
    };

    if (offline || !restoration) {
      return {
        arrival,
        landFragment,
        landArrival: async () => {
          landDefaultFocus();
        },
      };
    }

    // A page nobody has used starts Tab at the first control, except a fresh
    // unaddressed page whose native `[autofocus]` already took focus before boot.
    // Decide from the same `arrival.landsAutofocus` rule used at landing time, before
    // `restoreCarry` places any handoff focus.
    const keepNativeAutofocus =
      arrival.landsAutofocus(
        Boolean(fragmentTarget(url.hash)),
        currentRevision,
        false,
      ) && Boolean(focused(readAtom)?.matches("[autofocus]"));
    if (!keepNativeAutofocus) releaseInitialFocus?.();

    installReadingContinuity();
    // Where it puts the user back (prepaint.js, `placesUser`).
    const placed = arrival.handoffScope === "placed" ? handoff : null;
    addEventListener("pagehide", () => {
      if (anchoringIsReady() && !pendingRestoration()?.owes())
        tabStore.set(VIEW_KEY, JSON.stringify(captureView()));
    });
    // The handoff is part of the document's arrival (records/history.js, `beginArrival`), whose
    // one intent its every step runs under, the early focus of an authored control
    // among them, so that focus doesn't end the record's return. Its place, the reading
    // regions, focus, caret and the reply being written, belongs to the entry it was
    // written on (`captureHandoff`), so an arrival at another, as after Back taken
    // before Leaf started, leaves where the user is to that entry's record. What it
    // carries of the document comes back wherever the document arrives, as a Back
    // within one document keeps it: the values typed into the page's form, its
    // disclosures and the comparison shown. A control the user has changed here since
    // the document started, or one in an exclusive group they changed, keeps their
    // change, which is newer than anything the records carry, and is owed nothing of
    // where they were in it either, since their input ended the arrival's claim on the
    // place (base/document-inputs.js, `edited`); so its record goes unrestored.
    const currentIntent = restoration.intent;
    // What the document hands on as it goes (prepaint.js): the handoff as it came,
    // while it still owes this entry its place, until the arrival has put it back or
    // the user has acted within the entry (records/history.js, `owes`). Its values went into
    // the document as it arrived, so after then a reload Leaf asks for takes a fresh
    // handoff of what the document holds, and any other departure hands on nothing.
    window.lfStorage.handOnWith(() =>
      placed && restoration.owes()
        ? handoff
        : getService(LayerClient).leafReloads()
          ? captureHandoff()
          : null,
    );
    const initialCarry = handoff
      ? placed
        ? handoff.carry
        : documentState(handoff.carry)
      : (restoration.record?.controls ?? null);
    // A record is older than what the user has typed since the document arrived into the
    // control it names, or into the one that stood for it then, as before a page's own
    // script drew the control anew, so it goes back into neither.
    const first = new Map(
      (initialCarry ?? []).map((record) => [
        record,
        "id" in record ? elementById(record.id, pageDocument()) : null,
      ]),
    );
    const unchanged = (records: readonly (CarryRecord | TypedWords)[]) =>
      records.filter(
        (record) =>
          !("id" in record) ||
          ![first.get(record), elementById(record.id, pageDocument())].some(
            (node) => node && inputs.edited(node),
          ),
      );
    const restoreCarryScroll =
      initialCarry &&
      restoreCarry(unchanged(initialCarry), new Map(), currentIntent.handoff);
    // The rest of what the handoff carries of the document comes back here too,
    // whatever becomes of the arrival: the pointer, which is where the user's pointer
    // stands, not where they were in the entry, and stands until it moves (base/pointer.js);
    // and the comparison, chosen now, so a capture before the page draws it hands it on
    // (`selectedBase`), and drawn once the page presents (`landArrival`).
    if (handoff) {
      restorePointer(handoff.pointer);
      if (handoff.comparison) setPendingComparison(handoff.comparison);
    }
    // The arrival in order, returning to the entry's record where it calls for it
    // (`returnToRecord`, records/history.js `arrive`).
    const landArrival = (returnToRecord: (returnsFocus?: boolean) => Promise<void>) =>
      landContinuity(async () => {
        // Words the user typed that no control holds now, as where their field's id names
        // none that can hold them, join the page's own draft, unless the user has typed
        // there since (records/carry.js, the header). They go first, so a later step that
        // fails, or a reload during one, leaves them in the draft.
        keepOnPage(
          inputs.wordsOf(
            unchanged(initialCarry ?? []).filter(
              (record): record is TypedWords =>
                "words" in record &&
                !keepTyped(
                  record.words,
                  record.id === undefined
                    ? null
                    : elementById(record.id, pageDocument()),
                ),
            ),
          ),
        );
        if (currentIntent()) {
          if (placed) {
            restoreView(placed.view, currentIntent);
            restoreCarryScroll?.();
            // A reply being written keeps its session open across the record's return, so
            // the record's claim opens its thread where the session stands, a resolved
            // thread's card included; the words being written go back after that return,
            // into the box it put the user in, as the reply of whichever view of the
            // thread the claim opened.
            // Focus on a control of the page's own, with its caret, is the handoff's to
            // put back, which it did as the document arrived (`restoreCarry`), not the
            // record's (records/history.js, `returnTo`).
            await keepReplySession(placed, async () => {
              await returnToRecord(arrival.returnsRecordFocus);
              await restoreEditingContinuity(placed, currentIntent);
            });
          } else await returnToRecord(arrival.returnsRecordFocus);
          // A URL aimed somewhere has already landed there (`landFragment`).
          if (
            savedView &&
            arrival.restoresSavedView(Boolean(aimedAt), runtime.currentRevision)
          ) {
            restoreView(savedView, currentIntent);
          } else landDefaultFocus();
        }
        // The comparison the handoff carried, chosen as the document arrived, unless
        // the user has chosen another since.
        if (handoff?.comparison && selectedBase() === handoff.comparison)
          showComparison(handoff.comparison);
      });
    return {
      arrival,
      landFragment,
      landArrival,
      reapplyCarry: () => {
        if (initialCarry)
          restoreCarry(unchanged(initialCarry), new Map(), currentIntent.handoff);
      },
    };
  }

  return {
    captureView,
    restoreView,
    releaseHolds,
    captureEditingContinuity,
    landContinuity,
    restoreEditingContinuity,
    installArrival,
  };
}
