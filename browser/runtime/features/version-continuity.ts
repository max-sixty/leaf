/* User reading and editing continuity across live revisions, layout shifts, region
 * subjects, and document arrivals (`features/version.js`).
 *
 * Retained nodes keep their mechanical state. Replaced nodes use `records/form-preservation.js`'s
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
 * panel's list, focus with its caret, the values typed into authored controls and their
 * disclosures, but for a control the user has changed since the document started, and
 * where each recording was. What the checkpoint doesn't hold, a reload loses whoever
 * asked for it: an open popover, the comparison, the pointer's place and a resolved
 * thread's reply session (the maintainer's pick).
 *
 * An in-place patch is no navigation, so it restores the page's place, focus by the
 * control's name (readings/control-name.js), and the selected question by id itself.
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
 * (features/version.js, `comparisonAtom`).
 */
import {
  Atom,
  type AtomRegistry,
  Effect,
  FiberHandle,
  Option,
  Scheduler,
  Stream,
} from "/vendor/effect-ui.js";
import { syncScheduler, unhandledRunner } from "../base/effect-runtime.js";
import { nativeModalAdmits } from "../dom/layer-stack.js";
import { afterSettling, preparingAtom } from "../base/rendering.js";
import { drawLater, setScroll, watchScrollEnds } from "../dom/arrivals.js";
import {
  focusDestination,
  focused,
  keysStartAt,
  onLocationChange,
} from "../dom/focus.js";
import { elementsAt, landingBand, seenRect } from "../dom/geometry.js";
import { inputCount, onUserInput } from "../dom/user-inputs.js";
import {
  SCROLL_SLACK,
  chosenSince,
  moveScrollerBy,
  pageScroller,
  placeKept,
  scrollChoices,
  scrollsFor,
} from "../dom/scrolling.js";
import { restrictUserIntent, retainUserIntent } from "../dom/user-intent.js";
import type { UserIntent } from "../dom/user-intent.js";
import { reveal } from "../dom/widget-elements.js";
import { listenEvents } from "../lib/effect-helpers.js";
import {
  cancelAnimation,
  cancelRender,
  nextAnimation,
  nextRender,
  sizeObserver,
} from "../lib/frame-pass.js";
import { scrollLimit } from "../shared/scroll-range.js";
import { isWithin } from "../lib/composed-tree.js";
import { builtIn, closedOver, renderedParent } from "../shared/shadow-tree.js";
import {
  anchoringIsReady,
  fragmentAddress,
  fragmentShown,
  fragmentTarget,
  revealAnchor,
  revealFragment,
  elementOf,
} from "../readings/anchor-resolution.js";
import { followingItsEnd } from "../readings/bounds.js";
import {
  elementById,
  focusInPage,
  inPage,
  pageDocument,
} from "../readings/passages.js";
import { bringBackSurfaceOf, openSubjects } from "../readings/off-flow.js";
import { deferredArrival } from "../readings/presentation.js";
import {
  capturePlace,
  foldedPassage,
  hasLandmark,
  leftPlace,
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
import { focusPlace, underPointer } from "../readings/user-place.js";
import { fieldFor, keepTyped, restoreCarry } from "../records/form-preservation.js";
import type { CarryRecord, TypedWords } from "../records/form-preservation.js";
import { keepOnPage } from "../records/draft-resume.js";
import { questionAt, questionIn } from "../records/current-target.js";
import { questionSource } from "../records/work/place.js";
import { resolveDocumentArrival } from "../records/document-arrival.js";
import type { NavigationKind } from "../records/document-arrival.js";
import {
  captureDraftEditing,
  draftEditingDestination,
  draftEditingStands,
  restoreDraftEditing,
} from "../records/draft-editors.js";
import { threadNamed, threadStateAtom } from "../records/thread/state.js";
import {
  arrivedControls,
  type CapturedView,
  type HistoryService,
  type Restoration,
} from "../records/history.js";
import { type AtomRead, stateOf } from "../base/state-atom.js";
import { runtimeAtoms } from "../state/context.js";
import { applicationState } from "../state/semantic-state.js";
import { tabValue } from "../state/storage.js";
import type { UserInputsService } from "../dom/user-inputs.js";
import type { NotificationsService } from "../transport/notifications.js";
import type { ServerClientService } from "../transport/server-client.js";
import { scrollToFragment } from "./anchor-travel.js";
import {
  captureQuestionCurrentLocation,
  restoreQuestionCurrentLocation,
} from "./question-view.js";

// Semantic reading position preserved across authored-document replacement.

type Controls = readonly (CarryRecord | TypedWords)[];

export const createVersionContinuity = Effect.fnUntraced(function* ({
  serverClient,
  history,
  inputs,
  notifications,
  get,
  signal,
}: {
  serverClient: ServerClientService;
  history: HistoryService;
  /** What the user has changed in this document (dom/user-inputs.js, `UserInputs`). */
  inputs: UserInputsService;
  notifications: NotificationsService;
  get: AtomRead;
  /** Aborted as the scope that made continuity closes, which ends everything it heard. */
  signal: AbortSignal;
}) {
  const { edited } = inputs;
  // A watcher continuity starts stands until its scope closes (`signal`).
  const whileOpen = (remove: () => unknown) =>
    signal.addEventListener("abort", remove, { once: true });

  // The view the tab saved as its page left (`savedView`), an entry of the tab's store,
  // with the newest revision the tab had shown by then.
  const savedViews = stateOf(tabValue("lf-view"));

  // What the arrival still owes the page of what it carried, each record with the
  // control that stood for it as the document arrived: the values until the page's own
  // scripts, where it has any, have drawn the controls they name (`reapplyCarry`), and
  // the words until they have joined a field or the page's draft (`landArrival`).
  let owed: readonly {
    record: CarryRecord | TypedWords;
    first: Element | null | undefined;
  }[] = [];
  const control = (record: CarryRecord | TypedWords) =>
    "words" in record
      ? fieldFor(get(applicationState.atom), record)
      : elementById(record.id, pageDocument());
  // A record is older than what the user has typed since the document arrived into the
  // control it names, or into the one that stood for it then, as before a page's own
  // script drew the control anew, so it goes back into neither.
  const unchanged = (): Controls =>
    owed
      .filter(
        ({ record, first }) =>
          ![first, control(record)].some((node) => node && edited(node)),
      )
      .map(({ record }) => record);
  // What a departure carries of the page's controls: what the page holds, and beside it
  // what the arrival still owes it.
  const departing = (held: Controls): Controls => {
    const ids = new Set(
      held.flatMap((record) => ("words" in record ? [] : [record.id])),
    );
    return [
      ...held,
      ...unchanged().filter((record) => "words" in record || !ids.has(record.id)),
    ];
  };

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
      // Question location is the fallback for a control the version has no other of. An
      // exact editor already has a replacement identity, so its parent question does not
      // also own focus.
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
    if (restoreDraftEditing(draftEditing, focused(get))) return;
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
      revision: get(runtimeAtoms.revision),
      activeRegion: active?.id,
      regions,
    };
  }

  function restoreView(view: CapturedView, currentIntent: UserIntent) {
    // Every restore of a whole view is a handoff that supersedes the places held
    // before it, as a shift's are while widgets upgrade before an arrival lands.
    holds.clear();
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

  // What the user is at as a revision arrives, which may settle a question they answered:
  // that question's widget where it stands at the window's top, by its id; whether their
  // pointer rests where they last pressed, as on Send; and what in such a question an open
  // card is about.
  function captureAnswering() {
    const answered = (at: Node | null | undefined) => {
      const question = questionAt(get, at);
      const widget = question?.answered ? questionSource(question) : null;
      const held =
        at && widget && !widget.hasAttribute("settled") && isWithin(at, widget);
      return held ? widget : null;
    };
    const band = landingBand(pageScroller);
    const { left, right } = pageDocument().getBoundingClientRect();
    const [at] = band ? elementsAt((left + right) / 2, band.top + 1) : [];
    const pressed = get(keysStartAt);
    const control = underPointer();
    return {
      top: answered(at)?.id ?? null,
      resting: Boolean(
        control &&
        pressed &&
        (isWithin(pressed, control) || isWithin(control, pressed)),
      ),
      card: openSubjects().find((about) => answered(holderOf(about))) ?? null,
    };
  }
  type Answering = ReturnType<typeof captureAnswering>;

  const holderOf = (about: Range | Element | null) =>
    about instanceof Range ? renderedParent(about.startContainer) : about;

  // Whether `words` are in a question settled once the user answered it. What came of the
  // answer stands right under its fold, where opening it would push that out of sight.
  const inSettledAnswer = (words: Element | null | undefined) =>
    Boolean(words?.closest("[settled]") && questionIn(get, words)?.answered);

  // Opens an answer that a revision has just settled, for what an open card is about,
  // before the card is placed again.
  function openCarded({ card }: Answering, currentIntent: UserIntent) {
    const words = holderOf(card);
    if (words && closedOver(words) && inSettledAnswer(words))
      reveal(words, currentIntent);
  }

  // A revision can fold the passage the user points at, as a review's next round folds the
  // one before it, or the line at the window's top. One of them opens where they are, and
  // what they weren't reading stays folded. An answer of theirs that settles opens only for
  // what they are plainly at: the words under a pointer that has left what they pressed, or
  // those an open card is about (`openCarded`).
  async function restoreThroughRevision(
    {
      pointed,
      answering,
      ...view
    }: CapturedView & { pointed: ReadingPlace | null; answering: Answering },
    currentIntent: UserIntent,
  ) {
    if (pointed && inSettledAnswer(holderOf(answering.card)))
      return restoreOnceDrawn({ ...view, page: pointed }, currentIntent);
    const foldedAt = (page: ReadingPlace | null, opensAnswer: boolean) => {
      const folded = page && foldedPassage(page);
      return folded && (opensAnswer || !inSettledAnswer(folded.words))
        ? { page, folded }
        : null;
    };
    // The line an answer folds to takes the window's top where the answer stood there.
    const settled =
      answering.top &&
      elementById(answering.top, pageDocument())?.hasAttribute("settled");
    const read =
      foldedAt(pointed, !answering.resting) ??
      (settled ? null : foldedAt(view.page, false));
    if (!read) {
      const { page } = view;
      if (!settled || !page || (!passageUndrawn(page) && hasLandmark(page)))
        return restoreView(view, currentIntent);
      const { y, scroller, width, revision } = page;
      const at = { y, scroller, width, revision };
      const line = { ...at, element: answering.top!, elementTop: 0 };
      return restoreView({ ...view, page: line }, currentIntent);
    }
    const { page, folded } = read;
    const reading = { ...view, page };
    const shown = folded.words && reveal(folded.words, currentIntent);
    restoreView(reading, currentIntent);
    // A widget draws what opens in it, such as a tab's view, after the reveal returns.
    if (folded.widget) await revealAnchor(folded.widget, folded.anchor, currentIntent);
    else if (shown?.pending) await shown.ready;
    else return;
    if (currentIntent()) restoreOnceDrawn(reading, currentIntent);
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
  // browser's own travel, but not a clamp or a place keeper's write. A restore is the
  // runtime's move: read back, it can name other words than the place it restored, and
  // it can fall short of that place, cut off by its box's range,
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
  // The layout a restore's holds settle in, one at a time (`watchHolds`).
  const layoutSettling = yield* FiberHandle.make<void>();
  const settle = yield* FiberHandle.runtime(
    layoutSettling,
  )<AtomRegistry.AtomRegistry>().pipe(Effect.map(unhandledRunner));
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
    const settling = Option.isSome(FiberHandle.getUnsafe(layoutSettling));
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

  // A place is the reader's when a scroll they chose in its box has taken them from the
  // words last recorded there (dom/scrolling.js, `chosenSince`;
  // readings/reading-place.js, `leftPlace`), when they have acted since, as a wheel does
  // before its scroll ends, or when they stand in the box (`currentLocation`). Only those
  // records rank (`at`). A scroll that left the words where they stood is anchoring's and
  // keeps the box's rank, so a picture loading late in one pane doesn't make it the one
  // the reader read last. A clamp records nothing, and a box's first place, taken as the
  // page arrives, ranks below every one the reader made.
  function recordPlaces(
    boxes: readonly Element[],
    { currentLocation = false }: { currentLocation?: boolean } = {},
  ) {
    if (
      shifting ||
      compositionChanges.size ||
      !regionsSettled([...boxes, focused(get)])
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
      const chose = readerChose(box, before?.choices ?? 0);
      const acted =
        (chose && (!before || leftPlace(before.reading, box))) ||
        (!behindModal(region) &&
          (currentLocation || inputSince(box, before?.inputs ?? 0)));
      if (before && !acted && !chose) continue;
      const reading = capturePlace(region);
      if (!reading || reading.scroller === undefined) continue;
      places.set(reading.scroller, {
        reading,
        at: acted ? ++placeCount : (before?.at ?? 0),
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
        found = { ...entry, lands: carried || (node && isWithin(box, node)) };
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
  // under whatever else changes the page. `settled` runs as that ends, unless a newer
  // restore's settling has replaced it. It ends at the first quiet rendering update
  // after the last widget preparation lands (base/rendering.js, `afterSettling`), which
  // includes the layout the preparation committed and the size changes it made, with
  // every region standing where it was last seen (`regionsSettled`). A preparation
  // keeps it open however long a slow device takes. Two caps stand for a page that
  // never settles, as one whose animated chart keeps redrawing: `SETTLING` deliveries,
  // and a second with no preparation pending, counted from the start or the last
  // release and ending a rendering update after, so a release's layout lands first even
  // when frames paused. Without them, every later move would read as layout's. What
  // moves a place is the page's own content or its bounded region's, and it lands only
  // in the box it was restored into.
  const SETTLING = 12;
  const heldBoxes = () => [...holds.values()].map(({ box }) => box.deref());
  const putBack = () => {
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
  };
  const resized = listenEvents<void>((delivered) => {
    const observer = sizeObserver(() => {
      putBack();
      delivered();
    });
    observer.observe(pageDocument());
    for (const box of heldBoxes())
      if (box && box !== pageScroller)
        for (const child of builtIn(box, "children")) observer.observe(child);
    return () => observer.disconnect();
  });
  const quiet = Effect.callback<void>((resume) => {
    const unwait = afterSettling(() => resume(Effect.void));
    return Effect.sync(unwait);
  }).pipe(
    // A held box far off screen is checked too, as a record checks its own box.
    Effect.repeat({ until: () => regionsSettled(heldBoxes()) }),
  );
  const frame = Effect.callback<void>((resume) => {
    const asked = nextAnimation(() => resume(Effect.void));
    return Effect.sync(() => cancelAnimation(asked));
  });
  const watchHolds = (settled = () => {}) =>
    settle(
      Atom.toStream(preparingAtom).pipe(
        Stream.switchMap((preparing) =>
          preparing
            ? Stream.never
            : Stream.fromEffect(
                Effect.timeoutOrElse(quiet, {
                  duration: "1 second",
                  orElse: () => Effect.andThen(frame, frame),
                }),
              ),
        ),
        Stream.merge(resized.pipe(Stream.drop(SETTLING))),
        Stream.runHead,
        Effect.andThen(Effect.sync(settled)),
        Effect.provideService(Scheduler.Scheduler, syncScheduler),
      ),
    );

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
          isWithin(region.body, owner) &&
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
        (ancestor) => ancestor !== owner && isWithin(owner, ancestor),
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
        if (seen !== scrolls) {
          rest(scrolls);
          return;
        }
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
      addEventListener(type, () => holds.clear(), { signal });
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
      const at = focused(get);
      if (!at || !focusInPage(at)) return;
      recordLocation(boxOf(at));
      const pane = paneBeside(at);
      if (pane) recordLocation(pane);
    };
    whileOpen(onLocationChange(recordCurrentLocation));
    whileOpen(onReadingInput(recordCurrentLocation));
    // Caret and selection keys are work in the same focused destination even
    // when they change no text and produce no input or focus event.
    whileOpen(
      onUserInput((event) => {
        if (event.type === "keydown" || event.type === "input") recordCurrentLocation();
        if (!["wheel", "touchstart", "keydown", "pointerdown"].includes(event.type))
          return;
        const at = event.type === "keydown" ? focused(get) : event.composedPath()[0];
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
  }: {
    offline: boolean;
    navigation: NavigationKind;
    restoration: Restoration | null;
    url: URL;
    intent: UserIntent;
    threadId: string | null;
    landAutofocus?: () => void;
    releaseInitialFocus?: () => void;
  }) {
    // Document-arrival precedence is decided once in `records/document-arrival.js`.
    // A reload, whoever asked for it, and Back or Forward from another document return
    // to the entry's record (records/history.js). Two arrivals hold no record: a fresh URL aimed at a target a widget generates, hides,
    // or moves (`landFragment`), and a new navigation in this tab to a page that shows
    // another revision since the tab last left it, whose new entry the view saved at
    // `pagehide` places (`savedView`), a passage being a better landmark there than the
    // old document's pixels.
    const currentRevision = get(runtimeAtoms.revision);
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
      hasFragmentTarget: Boolean(fragment && !(passage && isWithin(passage, fragment))),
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
    // (records/views.js, as a root view switcher's open panel), and that is display state, not a
    // destination. A reload or history traversal returns to its entry's record instead
    // (records/history.js), and input during the arrival ends it. A URL naming a widget's
    // key asks the widget to draw the key's part (`revealFragment`) where the page doesn't
    // show it once widgets upgrade, and on a reload or a traversal only where the user left
    // it showing (`partShown`), as the restored offset was read over. The answer counts as
    // a deferred arrival, and a fresh URL lands on the part once it is drawn, or on the
    // widget where it draws none. A fragment followed once the page is here is travel's
    // (anchor-travel.js, `followFragment`), and Back or Forward to one the page has hidden
    // since is history's (records/history.js); all read the same destination.
    const arrivedAt = url.hash;
    let aimedAt: Element | false | null = null;
    let drawing: PromiseLike<unknown> | null = null;
    const land = () => {
      const address = aimedAt && intent() && fragmentAddress(arrivedAt);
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
      if (first && aimedAt && location.hash === arrivedAt) history.retarget();
      if (
        address?.key != null &&
        !drawing &&
        (aimedAt || restoration?.record?.partShown)
      ) {
        const trip = revealFragment(arrivedAt, intent);
        if (trip) drawing = deferredArrival(trip.then(land));
      }
      land();
    }

    const landDefaultFocus = () => {
      if (
        !intent() ||
        !arrival.landsAutofocus(Boolean(aimedAt), get(runtimeAtoms.revision))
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
        if (anchoringIsReady() && !history.pendingRestoration()?.owes())
          savedViews.set({
            ...captureView(),
            newestShown: Math.max(
              savedView?.newestShown ?? 0,
              get(runtimeAtoms.revision) ?? 0,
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
    owed = (arrivedControls(navigation) ?? []).map((record) => ({
      record,
      first: control(record),
    }));
    const restoreArrived = (tell = false) => {
      if (!owed.length) return;
      restoreCarry(unchanged(), inputs, new Map(), tell);
      // A widget may have taken focus as it was drawn, which the arrival keeps.
      currentIntent.handoff(() => {});
    };
    restoreArrived();
    // The arrival in order, all of it the restoration's work (records/history.js,
    // `run`).
    const landArrival = () =>
      landContinuity(async () => {
        // Words the user typed that no control holds now, as where their field's id names
        // none that can hold them, join the page's own draft, unless the user has typed
        // there since (records/form-preservation.js, the header). They go first, so a later step that
        // fails, or a reload during one, leaves them in the draft.
        const root = get(applicationState.atom);
        keepOnPage(
          root,
          unchanged().filter(
            (record): record is TypedWords =>
              "words" in record &&
              !keepTyped(record.words, fieldFor(root, record), inputs),
          ),
          notifications,
        );
        owed = [];
        standWhereLeft();
        stopHearing();
        if (!currentIntent()) return;
        await history.returnToRecord(restoration, url, restoreOnceDrawn);
        // A URL aimed somewhere has already landed there (`landFragment`).
        if (
          savedView &&
          arrival.restoresSavedView(Boolean(aimedAt), get(runtimeAtoms.revision))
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
        owed = owed.filter(({ record }) => "words" in record);
        standWhereLeft();
      },
    };
  }

  return {
    departing,
    captureView,
    captureAnswering,
    openCarded,
    restoreThroughRevision,
    releaseHolds: () => holds.clear(),
    captureEditingContinuity,
    landContinuity,
    restoreEditingContinuity,
    installArrival,
  };
});
export type VersionContinuity = Effect.Success<
  ReturnType<typeof createVersionContinuity>
>;
