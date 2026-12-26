/* User reading and editing continuity across live revisions, layout shifts, region
 * subjects, and document arrivals (`features/version.js`).
 *
 * Retained nodes keep their mechanical state. Replaced nodes use `records/carry.js`'s
 * authored-id contract. Both installs restore authored values and disclosures; the
 * patch passes its retained nodes so restoration skips them. Registered draft editors
 * carry native editing under their existing replacement identity; module state cannot
 * cross documents. Drafts and chrome preferences use their own stores.
 *
 * A fresh-document install is a reload, and every reload, the user's own or one Leaf
 * asks for (transport/server-client.js, `reloadDocument`) for an update, a revision it
 * can't patch in place or startup recovery, lands from the one checkpoint the entry
 * keeps (records/history.js, `beginArrival`): the view an in-place patch restores
 * (`captureView`), the thread view and where they were in it, which reader the margin's
 * rule opens it in where its passage is gone (records/thread/address.js, `claim`), the
 * panel's list, focus with its caret, the selection, and the values typed into authored
 * controls and their disclosures, but for a control the user has changed since the
 * document started. What the checkpoint doesn't hold, a reload loses whoever asked for
 * it: an open popover, the comparison, the pointer's place and a resolved thread's
 * reply session (the maintainer's pick).
 *
 * An in-place patch is no navigation, so it restores the page's place, focus, and the
 * selected question by id itself; it gives an unnamed replaced control no guessed focus.
 * The open thread, and the user's place and reply in it, are the thread opening's,
 * which outlives the patch (records/thread/destination.js; features/thread-routes.js,
 * passive moves).
 *
 * `captureView` records a place (readings/reading-place.js) for the page and each
 * reading region, and the decision landmark. `restoreView` returns the user to them.
 * `installArrival` resolves arrival precedence once (`records/document-arrival.js`) and
 * keeps a fresh navigation aimed at an element landed while the page arrives
 * (`landFragment`). `landArrival` runs after presentation; unexpected mechanical
 * failures report without blocking proved state or deferred arrivals. A fresh
 * navigation aimed nowhere arrives at a new entry, which holds no record, so where the
 * page shows another revision since this tab last left it, the view the tab saved as it
 * left (`savedView`, written at `pagehide`) places it. Every reload and full-document
 * traversal returns to its entry's record instead. An in-place patch restores the
 * reading position even so, because content above it may have changed height, and leaves
 * the comparison standing: it reads the revision again as the root draws it
 * (features/version.js, `comparisonLoad`).
 */
import { nativeModalAdmits } from "../dom/layer-stack.js";
import {
  afterSettling,
  observePreparations,
  renderingState,
} from "../base/rendering.js";
import type { PreparationPhase } from "../base/rendering.js";
import { drawLater, setScroll, watchScrollEnds } from "../dom/arrivals.js";
import { focusDestination, focused, onCurrentLocation } from "../dom/focus.js";
import { seenRect } from "../dom/geometry.js";
import { inputCount, onUserInput } from "../dom/user-inputs.js";
import {
  SCROLL_SLACK,
  chosenSince,
  moveScrollerBy,
  pageScroller,
  placeKept,
  scrollChoices,
  scrollLimit,
  scrollsFor,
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
import { builtIn, under } from "../lib/shadow-tree.js";
import {
  anchoringIsReady,
  fragmentAddress,
  fragmentTarget,
  elementOf,
  revealAddressed,
} from "../readings/anchor-resolution.js";
import { followingItsEnd } from "../readings/bounds.js";
import type { Shown } from "../readings/widget-reveals.js";
import { PAGE_OUTPUT_SCOPE } from "../state/page-source.js";
import {
  elementById,
  focusInPage,
  inPage,
  pageDocument,
} from "../readings/passages.js";
import { bringBackSurfaceOf } from "../readings/off-flow.js";
import { deferredArrival } from "../readings/presentation.js";
import {
  capturePlace,
  hasLandmark,
  pageReadingBlock,
  passageUndrawn,
  placeNode,
  placeOffset,
  rawOffsetFits,
  readingBlock,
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
import { fieldFor, keepTyped, restoreCarry } from "../records/carry.js";
import type { CarryRecord, TypedWords } from "../records/carry.js";
import { keepOnPage } from "../records/draft-resume.js";
import { resolveDocumentArrival } from "../records/document-arrival.js";
import type { NavigationKind } from "../records/document-arrival.js";
import {
  captureDraftEditing,
  draftEditingDestination,
  draftEditingStands,
  restoreDraftEditing,
} from "../records/draft-editors.js";
import { threadNamed, threadStateAtom } from "../records/thread/state.js";
import { arrivedControls, pendingRestoration, retarget } from "../records/history.js";
import type { CapturedView, RestoreView, Restoration } from "../records/history.js";
import { type AtomRead, readAtom, stateOf } from "../base/state-atom.js";
import { runtime } from "../state/context.js";
import { applicationState } from "../state/semantic-state.js";
import { tabValue } from "../state/storage.js";
import type { ServerClientService } from "../transport/server-client.js";
import type { RevisionHostService } from "./version.js";
import { fragmentShown, scrollToFragment } from "./anchor-travel.js";

// Semantic reading position preserved across authored-document replacement.

type Controls = readonly (CarryRecord | TypedWords)[];

export function createVersionContinuity({
  host: { captureQuestionCurrentLocation, restoreQuestionCurrentLocation },
  serverClient,
  edited,
  signal,
}: {
  host: RevisionHostService;
  serverClient: ServerClientService;
  /** Whether the user has changed a control (dom/user-inputs.js, `UserInputs`). */
  edited: (node: Element) => boolean;
  /** Aborted as the scope that made continuity closes, which ends everything it heard. */
  signal: AbortSignal;
}) {
  // A watcher continuity starts stands until its scope closes (`signal`).
  const whileOpen = (remove: () => unknown) =>
    signal.addEventListener("abort", remove, { once: true });

  // The view the tab saved as its page left (`savedView`), an entry of the tab's store,
  // with the newest revision the tab had shown by then.
  const savedViews = stateOf(tabValue("lf-view"));

  // What a departure carries of the page's controls beside what the page holds
  // (`installArrival`), which an arrival that still owes the page part of what it
  // carried adds to.
  let departing = (held: Controls): Controls => held;

  // Patch against the authored baselines. Retained nodes keep their live state;
  // replacement nodes recover eligible state through carry and question restoration. A
  // thread's reply is the thread opening's: the opening outlives the revision, and a
  // user writing in a box the revision took away goes on where the thread is drawn now
  // (features/thread-routes.js, passive moves).
  function captureEditingContinuity() {
    const draftEditing = captureDraftEditing();
    const input = draftEditing?.input;
    return {
      inputInView: input && seenRect(input, new Map()) ? input : null,
      draftEditing: draftEditing?.mirrored ? null : draftEditing,
      // Question location is the fallback for unnamed controls. An exact editor already
      // has a replacement identity, so its parent question does not also own focus.
      questionCurrentLocation: draftEditing ? null : captureQuestionCurrentLocation(),
    };
  }

  // Mechanical landing is outside proved semantic presentation. An unexpected
  // failure reports once through the page error owner and leaves both installs free
  // to finish receipt accounting and initial presentation/deferred arrivals.
  async function landContinuity(land: () => unknown) {
    try {
      await land();
    } catch (error) {
      serverClient.reportPageError(error, `Revision continuity failed`);
    }
  }

  async function restoreEditingContinuity(
    continuity: ReturnType<typeof captureEditingContinuity>,
    currentIntent: UserIntent,
  ) {
    if (!currentIntent()) return;
    const { inputInView, draftEditing, questionCurrentLocation } = continuity;
    // The view restored held the box where the words it is about marked the place.
    // It is judged once the page's scroll is drawn, the browser's own anchoring of it
    // included, since the box follows a scroll only then.
    if (inputInView?.isConnected) {
      drawLater();
      bringBackSurfaceOf(inputInView);
    }
    currentIntent.handoff(() =>
      restoreQuestionCurrentLocation(questionCurrentLocation),
    );
    if (!draftEditing) return;
    const mayRestore = restrictUserIntent(currentIntent, () =>
      draftEditingStands(draftEditing),
    );
    if (!mayRestore()) return;
    if (restoreDraftEditing(draftEditing, focused(readAtom))) return;
    const input = draftEditingDestination(draftEditing, mayRestore.handoff);
    if (input) mayRestore.handoff(() => focusDestination(input, "return"));
    if (mayRestore()) restoreDraftEditing(draftEditing, input);
  }

  // ---------- reading continuity across a replacement ----------
  // Capture passage and decision landmarks plus each reading region's position. Resolve
  // the control the user is on first, then a passage, then its section, then a raw offset
  // in the same scroller at the same width and revision
  // (readings/reading-place.js, `rawOffsetFits`). Document travel stores
  // this reading per tab; restored chrome layout precedes scroll recovery.

  // Behind a modal dialog the page answers no hit test (readings/reading-place.js), so the
  // place recorded before it opened stands until the reader scrolls.
  const behindModal = (region: ReadingRegion | null) =>
    !nativeModalAdmits(region?.body ?? pageDocument());
  const standing = (region: ReadingRegion | null) =>
    (behindModal(region) && places.get(region?.id ?? PAGE)?.reading) ||
    capturePlace(region);

  function captureView(): CapturedView {
    dropGonePlaces();
    const active = activeReadingRegion(readingRegions());
    const regions: Record<string, ReadingPlace> = Object.fromEntries(
      [...places].flatMap(([id, { reading }]) => (id === PAGE ? [] : [[id, reading]])),
    );
    for (const region of readingRegions()) {
      if (!shownRegionBounds(region)) continue;
      if (regionScrollBehavior(region) !== "bounded" && region.id !== active?.id)
        continue;
      const reading = standing(region);
      if (reading) regions[region.id] = reading;
    }
    return {
      page: standing(null),
      partShown: fragmentShown(fragmentAddress(location.hash)),
      revision: runtime.currentRevision,
      activeRegion: active?.id,
      regions,
    };
  }

  function restoreView(view: CapturedView, currentIntent: UserIntent) {
    // Every restore of a whole view is a handoff that supersedes the places held
    // before it, as a shift's are while widgets upgrade before an arrival lands.
    releaseHolds();
    const regions = new Map(readingRegions().map((region) => [region.id, region]));
    const active =
      (view.activeRegion === undefined ? undefined : regions.get(view.activeRegion)) ??
      containingReadingRegionFor(focusPlace()) ??
      readingRegionFor(pageReadingBlock());
    if (active) reveal(active.host, currentIntent);
    const restored = new Set();
    const land = (box: Element, reading: ReadingPlace) => {
      restoreAndHold(box, reading, currentIntent);
      restored.add(box);
      const id = boxId(box);
      if (id === undefined || !currentIntent()) return;
      places.set(id, {
        reading,
        at: places.get(id)?.at ?? 0,
        choices: scrollChoices(),
        inputs: inputCount(),
      });
    };
    const activePlace = active
      ? {
          region: active,
          reading: view.regions?.[active.id],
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
      land(activePlace.box, activePlace.reading);
    } else if (view.page) land(pageScroller, view.page);
    // A bounded region can stand in a page that scrolls as well, as a shot's capture
    // stage does in a document page: the page keeps its own place beside the region's.
    if (
      view.page &&
      !restored.has(pageScroller) &&
      (hasLandmark(view.page) || rawOffsetFits(view.page, pageScroller))
    )
      land(pageScroller, view.page);
    for (const [id, reading] of Object.entries(view.regions ?? {})) {
      const region = regions.get(id);
      if (!region) continue;
      if (!shownRegionBounds(region)) {
        if (!places.get(id)?.at)
          places.set(id, {
            reading,
            at: 0,
            choices: scrollChoices(),
            inputs: inputCount(),
          });
        continue;
      }
      const box = effectiveScroller(region);
      if (restored.has(box)) continue;
      if (!hasLandmark(reading) && !rawOffsetFits(reading, box)) continue;
      land(box, reading);
    }
    // Once the layout settles, the records these holds put off are made: a field a reload
    // returned focus to is the user's place from then on.
    watchHolds(() => {
      const ended = [...holds.values()];
      holds.clear();
      for (const { box, located } of ended) {
        const scroller = box.deref();
        if (scroller) recordPlaces([scroller], { currentLocation: located });
      }
    });
  }

  // An arrival's view can name words the page's own script has yet to draw, as one that
  // fetches its data first does. Each change of the page's size until they stand looks
  // for them, and the reader's own input ends the wait.
  function restoreOnceDrawn(view: CapturedView, currentIntent: UserIntent) {
    restoreView(view, currentIntent);
    const { page } = view;
    const undrawn = () => currentIntent() && page && passageUndrawn(page);
    if (!undrawn()) return;
    const drawing = sizeObserver(() => {
      if (undrawn()) return;
      drawing.disconnect();
      if (currentIntent()) restoreView(view, currentIntent);
    });
    drawing.observe(pageDocument());
    whileOpen(() => drawing.disconnect());
  }

  // A whole view's restore puts back the region the user works first, so that a box two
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
        const block = readingBlock(region);
        return block ? [{ region, top: block.getBoundingClientRect().top }] : [];
      })
      .sort((a, b) => a.top - b.top)[0]?.region;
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
  // the runtime left them, and while the layout settles the place is applied again
  // (`watchHolds`), as a widget drawing a frame late moves it. A revision or an arrival
  // replaces every hold, and the place recorded in each box it restores, with the place
  // it brings, and holds those only until its layout settles (`restoreView`). Between a
  // shift and its restore nothing is recorded, since the shift's own scrolls are no one's
  // place, and a box the reader chose a scroll in since its place was recorded is left
  // where they chose. The end of a scroll a restore started is the runtime's, wherever
  // layout carried the box before it
  // (`writing`), and input counts for the box it scrolls, not the document.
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
    // Whether a record of where the user is was put off while the hold stood.
    located: boolean;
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
  // layout's only while the layout settles, and as someone's after that. A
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
  // moved by another distance is layout's while the layout settles, when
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
      if (region === undefined) continue;
      const hold = held(box);
      if (hold) {
        hold.located ||= currentLocation;
        continue;
      }
      if (region && !(inPage(region.host) && shownRegionBounds(region))) continue;
      const before = places.get(region ? region.id : PAGE);
      const acted =
        readerChose(box, before?.choices ?? 0) ||
        (!behindModal(region) &&
          (currentLocation || inputSince(box, before?.inputs ?? 0)));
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

  // Put `box` back at a place, and hold it there while the layout settles (`watchHolds`).
  function restoreAndHold(
    box: Element,
    reading: ReadingPlace,
    currentIntent: UserIntent,
  ) {
    const region = regionForBox(box);
    if (region === undefined) return;
    const from = box.scrollTop;
    restorePlace(reading, region, currentIntent);
    wrote(box, from);
    const offset = placeOffset(reading, region);
    if (offset === null) return;
    holds.set(region ? region.id : PAGE, {
      box: new WeakRef(box),
      reading,
      since: inputCount(),
      offset,
      top: box.scrollTop,
      located: false,
      currentIntent,
    });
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
      restoreAndHold(box, place.reading, currentIntent);
    }
    // The layout is settling from here, so the holds are read under its window.
    watchHolds();
    for (const id of [...holds.keys()]) holdOf(id);
  }

  // While the layout a shift or a revision began settles, put each held place back when a
  // late drawing moves it, and only then: outliving that layout would put back a place
  // under whatever else changes the page. `settled` runs as the window closes. The
  // window closes at the first quiet rendering update after the last widget
  // preparation lands (base/rendering.js, `afterSettling`), which includes the layout the
  // preparation committed and the size changes it made, with every region standing
  // where it was last seen (`regionsSettled`); or once the last hold ends. A
  // preparation keeps it open however long a slow device takes, and its release, not a
  // frame, is what the window waits on. Two caps stand
  // for a page that never settles, as one whose animated chart keeps redrawing:
  // `SETTLING` deliveries, and `SETTLING_MS` with no preparation pending, counted from
  // the window's opening or the last release and closing a rendering update after, so a
  // release's layout lands first even when frames paused. Without them, every later move
  // would read as layout's. What moves a place is the page's own content or its bounded
  // region's, and it lands only in the box it was restored into.
  const SETTLING = 12;
  const SETTLING_MS = 1000;
  let closeWindow = () => {};
  // Heard from the service's start, since a preparation reports its end only to
  // those who heard it begin, and one a width change sets going can begin before the
  // shift that opens the window is announced.
  let preparation: (phase: PreparationPhase) => void = () => {};
  whileOpen(observePreparations((phase) => preparation(phase)));
  const stopReapplying = () => {
    reapply?.disconnect();
    reapply = null;
    closeWindow();
  };
  whileOpen(stopReapplying);
  const releaseHolds = () => {
    holds.clear();
    stopReapplying();
  };
  function watchHolds(settled = () => {}) {
    stopReapplying();
    if (!holds.size) return;
    const again = () => {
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
    };
    let deliveries = 0;
    const observer = sizeObserver(() => {
      if (reapply !== observer) return;
      if (++deliveries > SETTLING) return close();
      again();
    });
    reapply = observer;
    const close = () => {
      if (reapply !== observer) return;
      stopReapplying();
      settled();
    };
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
      cap = window.setTimeout(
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
        for (const child of builtIn(box, "children")) reapply.observe(child);
    }
  }

  // Each composition change in progress (`preserveReadingRegions`), by its owner: the
  // user's intent when it began and the places of its own scrollers then. Inside a
  // composition only scrollers strictly inside it are restored: moving its own body or
  // the document belongs to the navigation that changed it. A widget may recompose
  // without the user, so what it captures serves its own restore and is no place the
  // user recorded.
  const compositionChanges: Map<
    Element,
    { currentIntent: UserIntent; captured: Map<string, ReadingPlace> }
  > = new Map();
  const ownBoxes = (owner: Element) =>
    readingRegions()
      .filter(
        (region) =>
          regionScrollBehavior(region) === "bounded" &&
          region.body !== owner &&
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

  function installReadingContinuity() {
    whileOpen(watchReadingRegionTransitions(readingRegionTransition));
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
    document.addEventListener("scroll", scrolled, {
      capture: true,
      passive: true,
      signal,
    });
    // A scroll's end is the reader's choice (dom/scrolling.js), and a place taken before it
    // would read as older than that choice. WebKit, and Chromium for touch, end a scroll
    // frames after its last scroll event, so the end takes a place of its own. Like the
    // scroll listener above, it reads the document's own scrollers.
    whileOpen(
      watchScrollEnds((box) => {
        if (box.getRootNode() !== document) return;
        const written = writing.get(box);
        if (written !== undefined) {
          if (!inputSince(box, written)) ownEnd.set(box, scrollChoices());
          writing.delete(box);
        }
        nextRender(() => recordPlaces([box]));
      }),
    );
    for (const type of ["popstate", "hashchange"])
      addEventListener(type, releaseHolds, { signal });
    // Arriving or editing changes the place even when no scroller moves. It is recorded
    // once a frame for each box, after any seat or layout commits, in the latest record's
    // turn: a key and the arrival it makes, or a key and its input, are read there once,
    // after everything the later of them queued. Read in the input's own task, it read
    // the page's layout midway through that task's writes, a forced layout of the whole
    // page on a long one, only to cover a window resized in the same frame; a frame that
    // resized records nothing (`regionsSettled`), so a shift there restores the place
    // recorded before the input.
    const settling = new Map<Element, number>();
    const recordLocation = (box: Element) => {
      cancelRender(settling.get(box));
      settling.set(
        box,
        nextRender(() => {
          settling.delete(box);
          recordPlaces([box], { currentLocation: true });
        }),
      );
    };
    // A user on a pane's own control beside the box it scrolls, as a listing's Show all
    // is, reads in the pane, as the reading keys have it (`readingRegionFor`).
    const paneBeside = (at: Element | null) => {
      const pane = readingRegionFor(at)?.body;
      return pane && pane !== boxOf(at) && !followingItsEnd(pane) ? pane : null;
    };
    const recordCurrentLocation = () => {
      const at = focused(readAtom);
      if (!at || !focusInPage(at)) return;
      recordLocation(boxOf(at));
      const pane = paneBeside(at);
      if (pane) recordLocation(pane);
    };
    whileOpen(onCurrentLocation(recordCurrentLocation));
    whileOpen(onReadingInput(recordCurrentLocation));
    // Caret and selection keys are work in the same focused destination even
    // when they change no text and produce no input or focus event.
    whileOpen(
      onUserInput((event) => {
        if (event.type === "keydown" || event.type === "input") recordCurrentLocation();
        if (!["wheel", "touchstart", "keydown", "pointerdown"].includes(event.type))
          return;
        const at =
          event.type === "keydown" ? focused(readAtom) : event.composedPath()[0];
        const element =
          at instanceof Element ? at : at instanceof Node ? at.parentElement : null;
        const box = inputScroller(element, event);
        touched.set(box, inputCount());
        held(box);
        // A quick press can act before the next frame.
        const pane = event.type === "pointerdown" && paneBeside(element);
        if (pane) recordPlaces([pane], { currentLocation: true });
      }),
    );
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
    get,
  }: {
    offline: boolean;
    navigation: NavigationKind;
    restoration: Restoration | null;
    url: URL;
    intent: UserIntent;
    threadId: string | null;
    landAutofocus?: () => void;
    releaseInitialFocus?: () => void;
    get: AtomRead;
  }) {
    // Document-arrival precedence is decided once in `records/document-arrival.js`.
    // A reload, whoever asked for it, and Back or Forward from another document return
    // to the entry's record (records/history.js). Two arrivals hold no record: a fresh URL aimed at a target a widget generates, hides,
    // or moves (`landFragment`), and a new navigation in this tab to a page that shows
    // another revision since the tab last left it, whose new entry the view saved at
    // `pagehide` places (`savedView`), a passage being a better landmark there than the
    // old document's pixels.
    const currentRevision = runtime.currentRevision;
    // What the tab can't read is no saved view.
    const savedView = offline
      ? null
      : ((savedViews.peek() ?? null) as
          | (CapturedView & { newestShown: number })
          | null);
    const fragment = fragmentTarget(url.hash);
    const passage = elementOf(
      threadNamed(threadId ?? "", get(threadStateAtom))?.anchor,
    );
    const arrival = resolveDocumentArrival({
      offline,
      navigation,
      hasEntryRecord: Boolean(restoration?.record),
      hasSavedView: Boolean(savedView),
      savedViewRevision: savedView?.revision,
      newestShown: savedView?.newestShown ?? 0,
      threadId,
      hasFragmentTarget: Boolean(fragment && !(passage && under(passage, fragment))),
    });

    // A fresh URL aimed at an element stays landed while the page arrives. The browser
    // lands it at parse time, before a widget hides the tabs around it, collapses a
    // disclosure over it, or declares a strip that covers it, and before presentation
    // adds controls above it; so the arrival lands it again at each step that changes
    // the page's geometry: once widgets upgrade, once the page presents, and after
    // declared deferred arrivals settle. Each landing uses
    // `scrollToFragment` — the target's start at its scroller's landing edge, or an
    // earlier visible `aria-details` subject's start when both fit the band — taken in the
    // geometry of that step, so an already-aligned target stays where it is. The fragment
    // is read before widgets upgrade, since the page's open view is then named in the URL
    // (records/views.js, as a root view holder's open panel), and that is display state, not a
    // destination. A reload or history traversal returns to its entry's record instead (records/history.js), and input during the arrival ends it. A URL
    // naming a widget's key asks the widget to draw the key's part (`revealAddressed`)
    // where the page doesn't show it once widgets upgrade (anchor-travel.js,
    // `fragmentShown`), and on a reload or a traversal only where the user left it
    // showing (`partShown`), as the restored offset was read over. The answer counts as a deferred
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
      if (
        address?.key != null &&
        !fragmentShown(address) &&
        !drawing &&
        (aimedAt || restoration?.record?.partShown)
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
        !arrival.landsAutofocus(Boolean(aimedAt), runtime.currentRevision)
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
    // Decide from the same `arrival.landsAutofocus` rule used at landing time.
    const keepNativeAutofocus =
      arrival.landsAutofocus(Boolean(fragment), currentRevision) &&
      Boolean(focused(get)?.matches("[autofocus]"));
    if (!keepNativeAutofocus) releaseInitialFocus?.();

    const currentIntent = restoration.intent;
    // Until its place lands by its words (`landArrival`), the page stands at the offset
    // the reader left, so a scroll meanwhile goes on from there rather than from the top.
    // Nothing done while the page was still blank ends the arrival, and nor does a scroll
    // that moved nothing, on a page too short to reach that offset until its scripts draw.
    const { record: left } = restoration;
    let standing: (readonly [Element, number])[] | null = left ? [] : null;
    let onlyScrolls = true;
    const standWhereLeft = () => {
      if (!left || !standing) return;
      if (onlyScrolls && standing.every(([box, top]) => box.scrollTop === top))
        restoration.countFromNow();
      standing = null;
      if (!currentIntent()) return;
      let short = false;
      const stood = [
        [pageScroller, left.page] as const,
        ...readingRegions()
          .filter((region) => regionScrollBehavior(region) === "bounded")
          .map(
            (region) => [effectiveScroller(region), left.regions?.[region.id]] as const,
          ),
      ].flatMap(([box, reading]) => {
        if (!reading) return [];
        setScroll(box, { top: reading.y });
        short ||= scrollLimit(box) + SCROLL_SLACK < reading.y;
        return [[box, box.scrollTop] as const];
      });
      if (short) standing = stood;
    };
    standWhereLeft();
    const stopHearing = onUserInput((event) => {
      onlyScrolls &&= scrollsFor(event);
    });
    installReadingContinuity();
    addEventListener(
      "pagehide",
      () => {
        if (anchoringIsReady() && !pendingRestoration()?.owes())
          savedViews.set({
            ...captureView(),
            newestShown: Math.max(
              savedView?.newestShown ?? 0,
              runtime.currentRevision ?? 0,
            ),
          });
      },
      { signal },
    );
    // The values typed into the page's form and its disclosures come back as the
    // document arrives, under the arrival's one intent (records/history.js,
    // `beginArrival`), from the checkpoint the entry kept. A control the user has
    // changed here since the document started, or one in an exclusive group they
    // changed, keeps their change, which is newer than anything the checkpoint carries,
    // and is owed nothing of where they were in it either, since their input ended the
    // arrival's claim on the place (dom/user-inputs.js, `UserInputs`); so its record
    // goes unrestored.
    const initialCarry = arrivedControls(navigation);
    // A record is older than what the user has typed since the document arrived into the
    // control it names, or into the one that stood for it then, as before a page's own
    // script drew the control anew, so it goes back into neither.
    const control = (record: CarryRecord | TypedWords) =>
      "words" in record
        ? fieldFor(get(applicationState.atom), record)
        : elementById(record.id, pageDocument());
    const first = new Map(
      (initialCarry ?? []).map((record) => [record, control(record)]),
    );
    const unchanged = (records: readonly (CarryRecord | TypedWords)[]) =>
      records.filter(
        (record) =>
          ![first.get(record), control(record)].some((node) => node && edited(node)),
      );
    const restoreArrived = (tell = false) => {
      if (initialCarry)
        restoreCarry(unchanged(initialCarry), new Map(), currentIntent.handoff, tell);
    };
    restoreArrived();
    // What the arrival still owes the page of what it carried: the words until they have
    // joined a field or the page's draft (`landArrival`), and the values until the
    // page's own scripts, where it has any, have drawn the controls they name
    // (`reapplyCarry`). A departure before then carries them on beside what the page
    // holds, but for a control the user has changed since (`departing`); once both are
    // delivered, it carries what the page holds alone.
    let owesWords = true;
    let owesValues = true;
    const delivered = () => {
      if (!owesWords && !owesValues) departing = (held) => held;
    };
    departing = (held) => {
      const ids = new Set(
        held.flatMap((record) => ("words" in record ? [] : [record.id])),
      );
      const owed = unchanged(initialCarry ?? []).filter((record) =>
        "words" in record ? owesWords : owesValues && !ids.has(record.id),
      );
      return [...held, ...owed];
    };
    // The arrival in order, returning to the entry's record where it calls for it
    // (`returnToRecord`, records/history.js `arrive`).
    const landArrival = (returnToRecord: (restore: RestoreView) => Promise<void>) =>
      landContinuity(async () => {
        // Words the user typed that no control holds now, as where their field's id names
        // none that can hold them, join the page's own draft, unless the user has typed
        // there since (records/carry.js, the header). They go first, so a later step that
        // fails, or a reload during one, leaves them in the draft.
        const root = get(applicationState.atom);
        keepOnPage(
          root,
          unchanged(initialCarry ?? []).filter(
            (record): record is TypedWords =>
              "words" in record && !keepTyped(record.words, fieldFor(root, record)),
          ),
        );
        owesWords = false;
        delivered();
        standWhereLeft();
        stopHearing();
        if (!currentIntent()) return;
        await returnToRecord(restoreOnceDrawn);
        // A URL aimed somewhere has already landed there (`landFragment`).
        if (
          savedView &&
          arrival.restoresSavedView(Boolean(aimedAt), runtime.currentRevision)
        ) {
          restoreOnceDrawn(savedView, currentIntent);
        } else landDefaultFocus();
      });
    return {
      arrival,
      landFragment,
      landArrival,
      reapplyCarry: () => {
        restoreArrived(true);
        owesValues = false;
        delivered();
        standWhereLeft();
      },
    };
  }

  return {
    departing: (held: Controls) => departing(held),
    captureView,
    restoreView,
    releaseHolds,
    captureEditingContinuity,
    landContinuity,
    restoreEditingContinuity,
    installArrival,
  };
}
