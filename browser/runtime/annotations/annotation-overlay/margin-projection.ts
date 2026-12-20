/* Overlay annotation clusters and contextual Thread cards.

   The application supplies the neutral annotation inventory and its live target/action
   directory. This owner selects clusters and controls from those readings; it does not
   gather Threads, the On lists, workflows or contributed actions. Shared contribution
   controls retain native entries across page and Thread seats. The rail is drawn
   (margin-rail.js) from what this owner reads for each row (`rowReading`); margin-layout.js
   owns rail/pin posture, lanes and packing; margin-roving.js owns the rail's roving tab
   stop, row visibility and reveal, cluster focus arrival, and arrow walking. Page Map
   consumes the inventory independently of this owner.

   Keyboard and pointer expansion share one state. Focus arrival through Tab unfolds a
   compact cluster, Left and Right walk it, and Escape folds only the layer that gesture
   opened. A pin the layout found no room for stands folded to its toggle
   (`standsFolded`, features/margin-model.js's `canFold`), and the same state opens it. Page Map
   and Go-to arrivals activate the exact visible control; they do not choose another
   action for the user. Which entry's options stand open is a reading (`openOptions`): the
   options a gesture opened count while their row stands and holds options, so a row
   resized back to where its options stood open shows them open again.

   margin-card.js owns the contextual card and its selected conversation's
   lifetime. The margin supplies its anchor control and manages cluster disclosure.
   A card accompanies the page target the user arrives at (records/current-target.js,
   `arrivalOf`), a question included: `m` lands
   on a question and its discussion opens beside it, clear of its options. Keeping the card
   shut while the user works a question was tried and rejected, since the user walks to a
   question to read its discussion with it. followCurrentLocation and the
   shared keyboard ladder decide when that relationship ends. It is margin chrome:
   target, cluster and card are one place. Being elsewhere on the page, releasing the target,
   or pressing outside that place dismisses it, but for a card the user is writing a reply
   in, which focus moving leaves standing (`followCurrentLocation`). Escape inside closes
   it beside the target; Send keeps focus on its thread. The card shows
   the threads of the innermost target holding the user's place that has any (its own,
   else an enclosing one's), never those of a target inside it: a thread on a question's
   options shows from the options, not from the question (`threadEntryAt`).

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
   floor goes there too, and a widening one gives the thread back to a card under the
   cards choice: the margin reports where a card can stand (`standsCard`), and the
   reading of where the open thread is drawn moves it (destination.js, `drawnAtom`).
   The user chose keeping
   cards down to 40rem (so desktop sidecars and split windows keep submitted comments
   beside their targets without jumping into the bottom panel) over requiring room for the
   margin rail, while keeping the bottom panel at phone widths (`<= 40rem`). Keeping cards
   from 641px to 957px means a tall card placed above or below a full-width target can
   shift back over its target's top border and pin when vertical room runs out. On a
   phone, the panel's cost is that it covers most of the
   window, so the passage shows there only in the quote and in the strip above the
   panel, where a route that travels brings it (records/thread/destination.js), until Show on
   page.

   The card follows its thread as the inventory changes (`followCard`), deciding from what
   the rail is about to draw, before it draws it, so where the user stood is read where
   they stood; a landing on a control that draw puts up is the drawing row's
   (margin-rail.js, `landing`). A print-media pass is refused until screen media returns
   (application.js), since print removes the injected controls and cannot supply their
   geometry. */

import { CARD_SCOPE, createMarginCard, type MarginCardChrome } from "./margin-card.js";
import {
  decideCardTransition,
  findThreadEntry,
  pickThreadEntryForTarget,
  type CardIntent,
  type ControlState,
  type FocusPosture,
} from "./margin-place.js";
import { clusterMarginEntries, createMarginRoving } from "./margin-roving.js";
import {
  createMarginRail,
  MARKER,
  readingId,
  rowFaces,
  threadControl,
  controlId,
  type AskedRow,
  type Landing,
  type Place,
  type RailRow,
  type RowReading,
} from "./margin-rail.js";
import { windowHoldsCard, windowHoldsCardWith } from "../../readings/content-layout.js";
import { visibleTargetParts } from "../../readings/visible-target-parts.js";
import { threadsInPanel } from "../../records/thread/threads-in-panel.js";

import { nextRender } from "../../lib/frame-pass.js";
import { onPaper } from "../../lib/paper.js";
import {
  homesDrawn,
  layoutMarginRows,
  flushMarginLayout,
  MARGIN_LAYOUT,
  marginColumn,
  marginHomesAtom,
  mountMarginLayer,
  registerMarginRow,
  standsWithheld,
  unregisterMarginRow,
} from "./margin-layout.js";
import type { CutHome, LaneHome } from "./margin-carriers.js";
import { foldedRowsAtom } from "./pin-seating.js";

import {
  askedFocus,
  contributionControlShown,
  contributionEntryRecord,
  contributionEntrySource,
  pressContributionControl,
} from "../../features/contribution-controls.js";
import {
  entryEngaged,
  markedOutletOf,
  primaryReading,
  railOnlyRow,
  threadReading,
  entryHasMarginHost,
  canFold,
  clusterProjection,
} from "../../features/margin-model.js";

import { declareRelease } from "../../dom/focus-layers.js";
import {
  focusDestination,
  onCurrentLocation,
  pressLed,
  focused,
  currentLocationIn,
} from "../../dom/focus.js";
import { onPressAway } from "../../dom/press.js";
import { focusByKey, focusKey } from "../../records/carry.js";
import { scrollToElement } from "../../features/anchor-travel.js";

import { nativePress } from "../../dom/keyboard/bindings.js";

import { readingRegionFor } from "../../readings/reading-regions.js";

import { declareKeys } from "../../dom/keyboard/outside-keys.js";
import { keyLocation } from "../../dom/keyboard/key-location.js";
import { sayRan } from "../../dom/keyboard/key-scopes.js";
import type { KeyScope } from "../../dom/keyboard/key-reading.js";
import {
  nativeLayerHolding,
  skipped,
  renderedUnder,
  under,
  closestAcross,
} from "../../lib/shadow-tree.js";

import { annotationsHidden, annotationsHiddenAtom } from "../annotation-layer.js";
import { arrivalOf, declareSide } from "../../records/current-target.js";
import { standsIn, visualAt } from "../../readings/anchor-resolution.js";
import { paintTrace } from "../../readings/target-paint.js";
import { outlineChange } from "../../features/margin-bars.js";

import { threadNamed, threadStateAtom } from "../../records/thread/state.js";
import { replyIsEditing } from "../../records/thread/replies.js";
import { placedThread } from "../../records/thread/placement.js";
import { currentLocationThreadId } from "../../records/thread/focus.js";
import { questionNodeHere } from "../../records/questions/view.js";
import {
  createStateAtom,
  eventInvalidation,
  followKeys,
  invalidateKeys,
  readAtom,
  type AtomRead,
} from "../../base/state-atom.js";
import { AtomRegistry, Atom, Effect, Equal, Layer, Option } from "/vendor/effect-ui.js";
import { registered } from "../../lib/effect-helpers.js";

import {
  markControl,
  markedThreadsAtom,
  markOf,
  seatedThreadsAtom,
  setOpenMarkOutlet,
} from "../../records/thread/outlets.js";
import { scrollThreadIntoView } from "../../records/thread/reply-landing.js";

import { agentAtom } from "../../state/semantic-state.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import {
  MARGIN_REACTIONS,
  standingReactions,
} from "../composing/anchored-comment-box.js";
import { inChrome } from "../../base/ui-marks.js";
import type {
  InventoryRow as Entry,
  PageMapCommands,
  RunItemAct,
  SpilledOption,
} from "../../features/annotation-inventory.js";
import type {
  ThreadChoice,
  AnnotationItem as Item,
} from "../../features/margin-model.js";
import { contributionItemKey } from "../../base/contribution-model.js";
import type { ContributionKind } from "../../base/contribution-model.js";
import type { FocusKey } from "../../records/carry.js";
import type { UserIntent } from "../../dom/user-intent.js";

type PreviewDependencies = Parameters<typeof createMarginCard>[0];
type ShowPreview = ReturnType<typeof createMarginCard>["show"];
type SavedFocus =
  | { kind: "entry"; key: string | undefined; owner: string | null }
  | { kind: "preview"; key: FocusKey | null };
type SavedPreview = { thread: string; accompanies: boolean };
type MarginLocation = {
  entry: string;
  preview: SavedPreview | null;
  focus: SavedFocus | null;
};
// A row the rail drew, with the entry it last registered for and that entry's target,
// which the row keeps until it goes, after its entry may have left the inventory.
type Row = RailRow & { entry: Entry; target: Element | null };
type Options = { key: string | null; owner: string | null };
type Selection = { target: Element | null; kind: ContributionKind };
// Where the user is, as the margin's trace reads it.
type Located = { at: Element | null; thread: string | null };

const CLOSED: Options = Object.freeze({ key: null, owner: null });
const sameOptions = (a: Options, b: Options) => a.key === b.key && a.owner === b.owner;

export function createMarginProjection({
  inventory,
  act,
  openPageThread,
  designModeActive,
  pointerModeActive,
  openPageMap,
  pageMapDialogContains,
  marksFor,
  openInPanel,
  drawn,
  opening,
  yieldReactions,
}: Omit<
  PreviewDependencies,
  "onClose" | "dismiss" | "placedAt" | "inventoryAtom" | "controlFor"
> & {
  act: RunItemAct;
  // Puts away the reactions standing in an entry's options, which a newer gesture on
  // the options replaces, with no way back (reactions.js).
  yieldReactions: () => void;
  designModeActive: (get?: AtomRead) => boolean;
  pointerModeActive: () => boolean;
  openPageMap: PageMapCommands["openPageMap"];
  pageMapDialogContains: PageMapCommands["pageMapDialogContains"];
  marksFor: (id: string | null) => readonly (Element | Range)[];
}) {
  const { targetFor, entryPoint, entryPlace, entryPart, entryPassage, threadIdsAt } =
    inventory;

  // The entries the rail draws a row for, in the inventory's order, and each entry by
  // its key, read through `get`. Paper takes every injected control out of the page, so
  // the contributions' visibility reads empty there and would fold every cluster to
  // nothing: while the page prints (lib/paper.js), the rail stands as the screen last
  // read it.
  const railAtom = Atom.make((get) => {
    const before = get.self<RailReading>();
    if (get(onPaper) && Option.isSome(before)) return before.value;
    const { entries } = get(inventory.atom);
    const keys: string[] = [];
    const order = new Map<string, number>();
    const byKey = new Map<string, Entry>();
    for (const entry of entries) {
      byKey.set(entry.key, entry);
      if (!entryHasMarginHost(entry)) continue;
      order.set(entry.key, keys.length);
      keys.push(entry.key);
    }
    return { entries, keys, order, byKey };
  });
  type RailReading = {
    entries: readonly Entry[];
    keys: readonly string[];
    order: ReadonlyMap<string, number>;
    byKey: ReadonlyMap<string, Entry>;
  };
  const railNow = () => readAtom(railAtom);
  const pageInventory = () => railNow().entries;
  const entryNamed = (key: string | null) =>
    key === null ? undefined : railNow().byKey.get(key);

  // The rows the rail drew, by entry, each with the entry it last registered for, and by
  // their element, which a node in a row finds its row by (`rowOf`).
  const rows: Map<string, Row> = new Map();
  const rowsByElement: WeakMap<Element, Row> = new WeakMap();
  const rowOf = (node: Node | null | undefined) => {
    const element = closestAcross(node ?? null, ".lf-margin-cluster");
    return (element && rowsByElement.get(element)) || null;
  };
  const threadIdOf = (choice: ThreadChoice) => choice.items[0].thread.id;
  // The rows in the inventory's order, which the walk and the rail's way in read.
  const rowsInOrder = () => railNow().keys.flatMap((key) => rows.get(key) ?? []);
  // Whether the layout stands the row for `key` folded (`foldedRowsAtom`).
  const foldedAt = (get: AtomRead, key: string) => get(foldedRow(key));
  // Whether the layout stands one row folded, which follows the layout's folded rows
  // only as far as that row's answer, so a fold elsewhere reads no other row again.
  const foldedRow = Atom.family((key: string) =>
    Atom.make((get) => {
      const folded = get(foldedRowsAtom);
      const row = rows.get(key);
      return row ? folded.has(row.element) : false;
    }),
  );

  // Which entry's options a gesture stood open. Only gestures write it; everything reads
  // `openOptions`.
  const optionsOpen = createStateAtom<string | null>(null);
  // The options that stand open, while their entry has a row and that row holds options:
  // the reactions `e` raised on a target, while they stand (composing/
  // anchored-comment-box.js, `standingReactions`), in place of the cluster's choices
  // (`owner`), so the rail shows their controls alone and Page Map still reads the whole
  // entry; else the gesture's. The gesture's come back as the reactions go, as they
  // stood. Escape's step over the margin reads it through `get` (`optionsRung`).
  const openOptions = Atom.make((get): Options => {
    const reactions = get(standingReactions);
    const borrowing = reactions
      ? get(railAtom).entries.find(
          (entry) =>
            targetFor(entry) === reactions.target &&
            entry.offers.some(({ key }) => key === MARGIN_REACTIONS),
        )
      : null;
    const key = borrowing ? borrowing.key : get(optionsOpen.atom);
    const owner = borrowing ? MARGIN_REACTIONS : null;
    if (key === null) return CLOSED;
    const entry = get(railAtom).byKey.get(key);
    if (!entry || !entryHasMarginHost(entry)) return CLOSED;
    return clusterProjection(entry, {
      expandedKey: key,
      expandedOwner: owner,
      folded: foldedAt(get, key),
    }).hasOptions
      ? { key, owner }
      : CLOSED;
  }).pipe(Atom.withEquality(sameOptions));
  const options = () => readAtom(openOptions);
  const openKey = () => options().key;
  const openOwner = () => options().owner;

  // Where the page's current location selects a margin entry: On Me's at the question
  // the user is in (records/questions/view.js, `questionNodeHere`), and a comment's where
  // the thread they are in stands, as drawn, which lags focus across a press
  // (records/thread/focus.js, `currentLocationThreadId`). The selection belongs to the
  // reading, not to focus or a particular feature's control: the rail draws it on the
  // control that shows the selected reading, the visible marker or an unfolded option
  // (margin-rail.js). An open disclosure uses aria-expanded instead.
  const selections = Atom.make((get): readonly Selection[] => [
    { kind: "on-me", target: questionNodeHere(get) },
    {
      kind: "comment",
      target: placedThread(get, currentLocationThreadId(get))?.place ?? null,
    },
  ]).pipe(
    Atom.withEquality(
      (a: readonly Selection[], b: readonly Selection[]) =>
        a.length === b.length &&
        a.every((one, i) => one.target === b[i]!.target && one.kind === b[i]!.kind),
    ),
  );

  // Where a gesture asks a row to put the user once the row's draw commits (margin-rail.js,
  // `landing`), with the intent of the gesture that asked, which the landing consumes.
  // A row consumes the request it lands (`landed`), so the same one asked again lands too.
  const landing = createStateAtom<{ asked: Landing; intent: UserIntent } | null>(null);
  function postLanding(
    entry: string,
    to: Landing["to"],
    {
      intent = retainUserIntent(),
      control,
    }: { intent?: UserIntent; control?: string } = {},
  ) {
    const asked: Landing = Object.freeze({ entry, to, ...(control && { control }) });
    landing.set({ asked, intent });
  }
  // The landing asked of one row, which that row alone reads.
  const landingFor = Atom.family((key: string) =>
    Atom.make((get) => {
      const asked = get(landing.atom)?.asked;
      return asked?.entry === key ? asked : null;
    }),
  );

  // The rail's own controls, by row and id, as each one's Mount draws or lets it go,
  // which the card's opener reads (`openerControl`).
  const controls: Map<string, HTMLElement> = new Map();
  const controlKey = (entry: string, id: string) => `margin-control:${entry}|${id}`;

  // Whether the row shows the control `id`: the marker as it stands, an option while the
  // options stand open.
  const shows = (faces: ReturnType<typeof rowFaces>, id: string) =>
    id === MARKER ? faces.markerShown : faces.options.includes(id);
  // The row reading for `key` as it stands, for a decision made once.
  const facesOf = (entry: Entry) => {
    const reading = readAtom(rowReading(entry.key));
    return reading ? rowFaces(reading) : null;
  };
  // The `<ThreadMark />` outlet owning `entry`'s threads, when a widget mark stands for
  // them instead of a margin rail entry.
  const entryMarkOutlet = (entry: Entry) => markedOutletOf(threadReading(entry));

  // The control the card hangs from for `entry`, through `get`, as the rail draws it.
  // A card that accompanies the user hangs from the thread's own entry where it shows,
  // else from the marker of the cluster folded over it, else from the thread's entry
  // where the layout withholds the row; one asked for hangs from the thread's entry.
  // Where a widget's `<ThreadMark />` owns the target's threads, the card hangs from that
  // button instead.
  // It reads which control that is from the row's reading, and the control itself from
  // the Mount that draws it.
  function openerControlFor(
    get: AtomRead,
    entry: Entry,
    { accompanies }: { accompanies: boolean },
  ) {
    const outlet = entryMarkOutlet(entry);
    if (outlet) {
      const node = markControl(get, outlet);
      return !accompanies || node?.checkVisibility() ? node : null;
    }
    const reading = get(rowReading(entry.key));
    if (!reading) return null;
    const thread = threadControl(entry, rowFaces(reading));
    const control = (id: string | null) => {
      if (id === null) return null;
      followKeys(get, [controlKey(entry.key, id)]);
      const node = controls.get(`${entry.key}|${id}`);
      return node?.isConnected ? node : null;
    };
    const owner = control(thread);
    if (!accompanies) return owner;
    const shown = (node: HTMLElement | null) => (node?.checkVisibility() ? node : null);
    return (
      shown(owner) ??
      shown(control(MARKER)) ??
      (owner && standsWithheld(owner) ? owner : null)
    );
  }
  // The inventory the card's place was last decided against (`followCard`), which the
  // card resolves its place in. A step the card takes to the next thread at its passage
  // moves the opening on from the thread it showed (margin-card.js, `setIntent`),
  // which only that inventory still holds once Resolve has taken it from the page's.
  const cardInventory = createStateAtom<readonly Entry[]>([]);
  const card = createMarginCard({
    inventory,
    inventoryAtom: cardInventory.atom,
    controlFor: openerControlFor,
    openPageThread,
    openInPanel,
    onClose: closedPreview,
    dismiss: () => closePreview("entry"),
    drawn,
    opening,
  });
  const preview = () => card.element;
  const previewOpen = card.isOpen;
  let hoveredRow: Row | null = null;
  // The control under the pointer in that cluster.
  let hoveredControl: Element | null = null;
  let highlighted: Element | null = null;
  let highlightedSurface: Element | null = null;
  let highlightedComment = false;
  let highlightFrame = 0;
  // A native layer over the page (a modal, or a popover) or a contextual thread surface
  // temporarily owns focus without ending the document interaction beneath it. Preserve
  // that context so its commands remain true and its owning margin entry can receive
  // focus when the surface closes.
  const inRetainedContext = (node: EventTarget | null) =>
    node instanceof Element &&
    (Boolean(nativeLayerHolding(node)) || under(node, preview()));
  // The control of `entry`'s row its threads open from (margin-rail.js, `threadControl`),
  // or the widget's `<ThreadMark />` button when that mark owns them.
  function threadMarginEntry(entry: Entry) {
    const outlet = entryMarkOutlet(entry);
    if (outlet) return markControl(null, outlet);
    const faces = facesOf(entry);
    const id = faces && threadControl(entry, faces);
    return id ? (controls.get(`${entry.key}|${id}`) ?? null) : null;
  }

  // A margin cluster is hoisted away from the page target it belongs to, so ancestry
  // cannot answer what a press on one of its controls is about. Keep that relationship
  // behind the owner that performs the hoist. Design mode uses it to turn the press into
  // a comment on the target and the named control instead of letting the action fire.
  function marginTargetAt(node: Element | null) {
    const control = closestAcross(node, ".lf-margin-entry");
    const source = control && contributionEntrySource(control);
    if (source) return source;
    return rowOf(node)?.target ?? null;
  }

  // Every row lives in the chrome's margin layer, whatever it holds, and the layout owns
  // where: which lane, in which posture, at what offset (margin-layout.js). The row states
  // its target and its place among the others, and whether and how it can fold, read as
  // the layout asks.
  function rowOptions(row: Row) {
    return {
      anchor: () => targetFor(row.entry),
      point: () => entryPoint(row.entry),
      passage: () => entryPassage(row.entry),
      order: railNow().order.get(row.key) ?? 0,
      railOnly: railOnlyRow(row.entry),
      fold: {
        able: () =>
          canFold(row.entry, {
            expandedKey: openKey(),
            expandedOwner: openOwner(),
          }),
        // How many controls the pin shows opened: its options and the toggle.
        controls: () => {
          const { options } = clusterProjection(row.entry, {
            expandedKey: row.entry.key,
            folded: true,
          });
          return options.visible.length + (options.spill ? 1 : 0) + 1;
        },
        // Whether the pin, while folded, shows its options beside the toggle. The
        // row's own `data-lf-options-open` describes the face it stands in now, and an
        // unfolded face shows its peers inline, so a row this pass folds reads it open.
        open: () =>
          clusterProjection(row.entry, {
            expandedKey: openKey(),
            expandedOwner: openOwner(),
            folded: true,
          }).optionsOpen,
      },
    };
  }

  // What a row registers with the layout and hands roving, read through `get`: its
  // entry, where it stands and in what order, and what changes its face's controls.
  const readRegistration = (get: AtomRead, key: string) => {
    const rail = get(railAtom);
    const entry = rail.byKey.get(key);
    if (!entry) return null;
    const open = get(openOptions);
    return {
      entry,
      order: rail.order.get(key) ?? 0,
      expanded: open.key === key ? open.owner : undefined,
      folded: foldedAt(get, key),
    };
  };
  const registration = Atom.family((key: string) =>
    Atom.make((get) => readRegistration(get, key)).pipe(
      Atom.withEquality(
        (a: Registration, b: Registration) =>
          a === b ||
          (a !== null &&
            b !== null &&
            a.entry === b.entry &&
            a.order === b.order &&
            a.expanded === b.expanded &&
            a.folded === b.folded),
      ),
    ),
  );
  type Registration = ReturnType<typeof readRegistration>;

  // Where a marker stands, as its name says while it holds focus (`markerName`,
  // margin-rail.js): its place among the markers and how far down the column its target
  // stands, in whole percent. A target in skipped content stands nowhere down the page,
  // and asking would force that content's style and layout (`skipped`). The target and
  // the column are both read as the window draws them, so a zoom or transform on the
  // column scales the two alike, and the read costs two boxes however much the column
  // holds. It is read again once a layout pass may have moved it (`lf-margin-layout`).
  const layoutPassed = eventInvalidation(document, MARGIN_LAYOUT);
  const focusedMarkerKey = Atom.make((get) => {
    const marker = roving.focusedRow(get);
    const row = marker ? rowOf(marker) : null;
    return row?.marker === marker ? (row?.key ?? null) : null;
  });
  const markerPlace = Atom.family((key: string) =>
    Atom.make((get): Place | null => {
      if (get(focusedMarkerKey) !== key) return null;
      get(layoutPassed);
      const rail = get(railAtom);
      const entry = rail.byKey.get(key);
      const target = targetFor(entry);
      const place = entryPlace(entry);
      const column = marginColumn().getBoundingClientRect();
      const position =
        target &&
        place &&
        !skipped(target) &&
        !readingRegionFor(target) &&
        column.height
          ? Math.round(
              ((place.getBoundingClientRect().top - column.top) / column.height) * 100,
            )
          : null;
      return { index: rail.order.get(key) ?? 0, of: rail.keys.length, position };
    }).pipe(
      Atom.withEquality(
        (a: Place | null, b: Place | null) =>
          a === b ||
          (a !== null &&
            b !== null &&
            a.index === b.index &&
            a.of === b.of &&
            a.position === b.position),
      ),
    ),
  );

  // What the row for `key` draws from (margin-rail.js, `RowReading`).
  const rowReading = Atom.family((key: string) =>
    Atom.make((get): RowReading | null => {
      const rail = get(railAtom);
      const entry = rail.byKey.get(key);
      if (!entry || !entryHasMarginHost(entry)) return null;
      const open = get(openOptions);
      const placed = card.placedFor(get);
      const shown = card.selection(get);
      const target = get(inventory.atom).targets.get(key) ?? null;
      const reading: RowReading = {
        entry,
        expandedKey: open.key === key ? open.key : null,
        expandedOwner: open.key === key ? open.owner : null,
        forced: Boolean(placed?.forced && placed.entryKey === key),
        folded: foldedAt(get, key),
        agent: get(agentAtom),
        selected: get(selections)
          .filter((selection) => target !== null && selection.target === target)
          .map((selection) => selection.kind),
        opener: null,
        place: get(markerPlace(key)),
        receipts: new Map(
          entry.choices.map((choice) => [
            choice.key,
            inventory.workflowReceipt(get, choice.items),
          ]),
        ),
      };
      if (shown?.entry.key !== key) return reading;
      // The control the card hangs from, as the rail draws it (`openerControlFor`).
      const faces = rowFaces(reading);
      const thread = threadControl(entry, faces);
      const opener = !shown.intent.accompanies
        ? thread
        : thread && shows(faces, thread)
          ? thread
          : faces.markerShown
            ? MARKER
            : thread;
      return { ...reading, opener };
    }).pipe(Atom.withEquality(sameRowReading)),
  );

  // Where the rail shows the control a contribution's asked focus names
  // (features/contribution-controls.js, `askedFocus`): the row whose draw shows it, while
  // it does, which the rail lands as the draw commits (margin-rail.js, `asked`). So an
  // option a closed group hides takes the user once a draw opens the group.
  const askedOnRail = Atom.make((get): AskedRow | null => {
    const asked = get(askedFocus);
    if (!asked) return null;
    const { offered, key } = asked.ask;
    const id = controlId({ owner: offered.key, key });
    const rail = get(railAtom);
    for (const row of rail.keys) {
      if (!rail.byKey.get(row)?.offers.some((offer) => offer.source() === offered))
        continue;
      const reading = get(rowReading(row));
      const faces = reading && rowFaces(reading);
      if (faces && (faces.direct.includes(id) || faces.options.includes(id)))
        return { ask: asked.ask, row };
    }
    return null;
  }).pipe(
    Atom.withEquality(
      (a: AskedRow | null, b: AskedRow | null) =>
        a === b || (a !== null && b !== null && a.ask === b.ask && a.row === b.row),
    ),
  );

  const railRows = Atom.make((get) => {
    const { keys, entries } = get(railAtom);
    return { keys, count: entries.length };
  }).pipe(
    Atom.withEquality(
      (a: { keys: readonly string[]; count: number }, b) =>
        a.count === b.count &&
        a.keys.length === b.keys.length &&
        a.keys.every((key, i) => key === b.keys[i]),
    ),
  );

  // Where the layout stands each row, by the row's key, for the rail to draw.
  const railHomes = Atom.make((get) => {
    const key = (row: HTMLElement) => rowsByElement.get(row)?.key ?? [];
    type Item = LaneHome<string>["items"][number];
    const keyed = (items: LaneHome["items"]): Item[] =>
      items.flatMap((item): Item[] => {
        if (item.kind === "row")
          return [key(item.row)].flat().map((row) => ({ kind: "row", row }));
        if (item.kind === "carrier") return [{ ...item, rows: item.rows.flatMap(key) }];
        return [{ ...item, items: keyed(item.items) as CutHome<string>["items"] }];
      });
    return get(marginHomesAtom).map((lane) => ({ ...lane, items: keyed(lane.items) }));
  });

  // A row the rail drew, until it goes: in the directory, in the layout and in roving,
  // registered again as what it registers changes, with the pointer's place in it
  // traced on the page and a press on its direct primary folding a temporary expansion
  // first.
  function follow(drawnRow: RailRow) {
    const entry = entryNamed(drawnRow.key)!;
    const row: Row = { ...drawnRow, entry, target: targetFor(entry) };
    rows.set(row.key, row);
    rowsByElement.set(row.element, row);
    roving.observeMarker(row.marker);
    const takePointerOwnership = (event: PointerEvent) => {
      const control = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest(".lf-margin-entry");
      hoveredRow = control && row.element.contains(control) ? row : null;
      hoveredControl = hoveredRow ? (control ?? null) : null;
      refreshHighlight();
    };
    const leftRow = () => {
      if (hoveredRow === row) hoveredRow = null;
      refreshHighlight();
    };
    // A direct primary belongs to its contribution rather than the reading marker.
    // Fold only a temporary expansion before that action; an engaged owner keeps
    // its completion actions exposed until its own state actually ends.
    const pressed = (event: MouseEvent) => {
      if (!openKey() || entryEngaged(row.entry)) return;
      const primary =
        event.target instanceof Element
          ? event.target.closest("[data-lf-margin-entry-primary]")
          : null;
      if (primary && row.element.contains(primary)) setOptionsOpen(row.entry, false);
    };
    row.element.addEventListener("pointermove", takePointerOwnership);
    row.element.addEventListener("pointerleave", leftRow);
    row.element.addEventListener("click", pressed, { capture: true });
    const registered = (now: ReturnType<typeof readRegistration>) => {
      if (!now) return;
      row.entry = now.entry;
      row.target = targetFor(now.entry);
      registerMarginRow(row.element, rowOptions(row));
      roving.noteRowsChanged();
    };
    const release = () => {
      row.element.removeEventListener("pointermove", takePointerOwnership);
      row.element.removeEventListener("pointerleave", leftRow);
      row.element.removeEventListener("click", pressed, { capture: true });
      if (hoveredRow === row) hoveredRow = null;
      unregisterMarginRow(row.element);
      roving.unobserveMarker(row.marker);
      if (rows.get(row.key) === row) rows.delete(row.key);
    };
    return { registered, release };
  }

  // A marker's press: its thread, or the act its lone item carries.
  function pressMarker(key: string, marker: HTMLElement) {
    const entry = entryNamed(key);
    const choice = entry && primaryReading(entry);
    if (!entry || !choice) return;
    if (choice.kind !== "comment") {
      activate(choice.items[0], entry);
      return;
    }
    openThreadChoice(entry, marker);
  }
  // An option's reading: its thread, or, folding the options back onto the toggle, the
  // act its lone item carries.
  function pressReading(key: string, reading: string, control: HTMLElement) {
    const entry = entryNamed(key);
    const choice = entry?.choices.find((candidate) => candidate.key === reading);
    if (!entry || !choice) return;
    if (choice.kind === "comment") {
      openThreadChoice(entry, control);
      return;
    }
    setOptionsOpen(entry, false, { land: "toggle" });
    activate(choice.items[0], entry);
  }
  function pressMore(key: string) {
    const entry = entryNamed(key);
    if (!entry) return;
    const openNow = openKey() !== key;
    setOptionsOpen(entry, openNow, { focusOption: openNow ? "first" : null });
  }
  // The spill's press: the Page Map, on the first option the spill holds.
  function pressSpill(key: string, spill: HTMLElement) {
    const entry = entryNamed(key);
    const reading = readAtom(rowReading(key));
    if (!entry || !reading) return;
    const first = rowFaces(reading).cluster.options.spill?.first;
    const spilled: SpilledOption | null = !first
      ? null
      : first.kind === "contribution"
        ? { kind: "contribution", key: first.record.key, owner: first.record.owner }
        : first.kind === "reading"
          ? { kind: "reading", items: first.choice.items.map(contributionItemKey) }
          : null;
    openPageMap(entry, { invoker: spill, spilled });
  }

  const marginEntryHost = (target: Element | null) =>
    [...rows.values()].find((row) => row.target === target) ?? null;

  function marginEntryContextContains(target: Element | null, node: Element | null) {
    return (
      Boolean(marginEntryHost(target)?.element.contains(node)) ||
      pageMapDialogContains(target, node)
    );
  }

  function setOptionsOpen(
    entry: Entry | null,
    open: boolean,
    {
      land = null,
      focusOption = null,
      preservePreview = false,
    }: {
      // Where the fold hands the user who stood in it: back to the toggle.
      land?: "toggle" | null;
      // Where the opening puts the user: on the first or last option, or on the
      // control the card hangs from where the card carries them.
      focusOption?: "first" | "last" | "thread" | null;
      preservePreview?: boolean;
    } = {},
  ) {
    // A close lets go of what a gesture left open, standing or not, so options a resize
    // took off the row don't come back with a later resize. A close for an entry closes
    // that entry's options alone; for none, whichever stand open. The reactions standing
    // in an entry's options stand open there, standing or not.
    const shown = options();
    const reacting = shown.owner === MARGIN_REACTIONS;
    const previous =
      open || reacting ? shown : { key: optionsOpen.peek(), owner: null };
    if (!open && entry && previous.key !== entry.key) return;
    const nextKey = open ? (entry?.key ?? null) : null;
    if (previous.key === nextKey && previous.owner === null) return;
    // A gesture that changes the options the reactions stand in is newer than the
    // press that raised them, and puts them away with no way back (reactions.js).
    if (reacting) yieldReactions();
    if (card.isOpen() && !preservePreview) closePreview();
    // The fold moves no one; a closer that names a landing, as the fold's own Escape
    // does, hands the user back to the toggle once the rail draws it (margin-rail.js,
    // `landing`).
    if (open) {
      optionsOpen.set(nextKey);
      if (focusOption && nextKey) postLanding(nextKey, focusOption);
    } else {
      optionsOpen.set(null);
      if (land && previous.key !== null && entry) postLanding(entry.key, land);
    }
  }

  // Closes the options another entry than `entry` left open, as acting on `entry` leaves
  // them.
  function closeOtherOptions(entry: Entry) {
    const open = optionsOpen.peek();
    if (open !== null && open !== entry.key) setOptionsOpen(null, false);
  }

  // Question decisions name a semantic entry through whichever control a surface
  // stood for it. Return the one the margin shows for that entry.
  const presentedControl = (control: Element) =>
    control.checkVisibility() ? control : contributionControlShown(control, "margin");

  // What the reactions `e` raises ask of the margin (reactions.js): the card put away
  // before they stand, since it can own their entry's disclosure and its close retires
  // that fold, which would put them away again; whether the margin shows them at their
  // target now; and the user they covered put back on the control they left, as the row
  // draws it again (`restoreEntryFocus`).
  const closeCard = () => {
    if (card.isOpen()) closePreview();
  };
  const reactionsShown = () => openOwner() === MARGIN_REACTIONS;
  function returnToCovered(target: Element, control: Element) {
    const entry = pageInventory().find((candidate) => targetFor(candidate) === target);
    if (entry) restoreEntryFocus(entry, savedEntry(control), retainUserIntent());
  }

  function visibleMarginEntries() {
    return rowsInOrder().flatMap((row) => clusterMarginEntries(row.element));
  }

  // A generated reading control has one exact meaning even when its target holds other
  // readings behind More: its marker's primary reading, or its option's own.
  // Contributed action controls stand for no reading.
  function marginEntryReading(control: Element | null) {
    const row = rowOf(control);
    if (!row || !control) return null;
    const { key } = contributionEntryRecord(control);
    if (!key.startsWith("reading:")) return null;
    return (
      row.entry.choices.find((candidate) => `reading:${candidate.key}` === key) ?? null
    );
  }
  const marginEntryKind = (control: Element) =>
    marginEntryReading(control)?.kind ?? null;

  function activateMarginEntry(control: Element) {
    const target = entryPlace(rowOf(control)?.entry);
    const press = nativePress(control);
    if (!target || !press) return false;
    scrollToElement(target, undefined, "nearest");
    // Arrive before activation, then use the exact visible margin entry's own press. A generated
    // route never chooses among the cluster's actions on the user's behalf.
    roving.focusForNavigation(control, "press");
    press();
    return true;
  }

  // The rail's nav, once the rail draws it (`mountRail`).
  let railNav: HTMLElement | null = null;
  const roving = createMarginRoving({
    nav: () => railNav,
    rows: rowsInOrder,
    row: (key) => rows.get(key),
    rowOf,
    entryPlace,
    optionsOpen: openOptions,
    expandedOptions: options,
    hasEntries: (get) => get(railAtom).entries.length > 0,
    setOptionsOpen,
    inRetainedContext,
    onEnterCluster: () => {
      hoveredRow = null;
      refreshHighlight();
    },
  });

  // The keyboard arrival waiting for its margin row to show (`accompany`).
  let awaitingRow: Element | null = null;
  // The opener the card hung from as the card was last moved or followed its thread
  // (`followCard`), and whether the user stood on it, which the next move reads.
  type OpenerRef =
    | { entry: string; id: string | null; outlet?: never }
    | { entry: string; outlet: string; id?: never };
  let lastOpener: OpenerRef | null = null;
  const openerNow = (get: AtomRead): OpenerRef | null => {
    const shown = card.selection(get);
    if (!shown) return null;
    const outlet = entryMarkOutlet(shown.entry);
    return outlet
      ? { entry: shown.entry.key, outlet }
      : {
          entry: shown.entry.key,
          id: get(rowReading(shown.entry.key))?.opener ?? null,
        };
  };
  const openerNode = (ref: OpenerRef | null) =>
    !ref
      ? null
      : ref.outlet !== undefined
        ? markControl(null, ref.outlet)
        : ref.id !== null
          ? (controls.get(`${ref.entry}|${ref.id}`) ?? null)
          : null;
  const syncOpener = () => {
    lastOpener = openerNow(readAtom);
    setOpenMarkOutlet(lastOpener?.outlet ?? null);
  };

  function unfoldOpenThreadOwner(entry: Entry, carry: boolean) {
    // A newer gesture than the reactions' press, as a close is (`setOptionsOpen`).
    if (openOwner() === MARGIN_REACTIONS) yieldReactions();
    optionsOpen.set(entry.key);
    if (carry) postLanding(entry.key, "thread");
  }

  // One gesture can move the trace's source more than once: a close that clears it and
  // the focus it hands back that names the same target again. The trace paints what the
  // gesture ends on, once, in the frame that follows it. It marks `surface` where the
  // entry names one, as an entry about a part of a picture names the surface its anchor
  // resolved to (features/annotation-inventory.js, `entryPart`); a target that is itself a part
  // a visual lists, as a contribution's on a diagram's node is, takes the surface the
  // visual lists for it (state/visual-parts.js).
  function highlight(
    target: Element | null,
    surface: Element | null,
    comment: boolean,
  ) {
    if (
      highlighted === target &&
      highlightedSurface === surface &&
      highlightedComment === comment
    )
      return;
    highlighted = target;
    highlightedSurface = surface;
    highlightedComment = comment;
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
        highlightedComment,
      );
    });
  }

  // The trace round the target of the row under the pointer, else the one the user is
  // in, else the card's: read again as each of those moves, as the inventory changes
  // (`followCard`) and as where the user is moves, as drawn (`follows`).
  function refreshHighlight() {
    const active = focused(readAtom);
    const focusedRow = rowOf(active);
    const pointerRow = hoveredRow?.element.isConnected ? hoveredRow : null;
    // A user on the card's target itself already has its ring there; the
    // trace would paint over the one mark that says where they are.
    const onTarget =
      previewOpen() && active && active === targetFor(card.selection(readAtom)?.entry);
    const marker = pointerRow ?? focusedRow;
    const selected = card.selection(readAtom);
    const entry = marker
      ? entryNamed(marker.key)
      : selected && (renderedUnder(active, preview()) || previewOpen()) && !onTarget
        ? entryNamed(selected.entry.key)
        : undefined;
    // A drawing already marks this target on the page. When every item at the location
    // is a drawing comment, focusing its marker or thread needs no second target box.
    const drawingOnly =
      entry?.items.length &&
      entry.items.every(
        (item) => item.kind === "comment" && Boolean(item.thread?.root.drawing),
      );
    // So does the thread the user is in, where the comment marks mark it: its words lit,
    // or its element's contour (annotations/comment-marks.js). A card whose thread
    // the user is in draws no box round its block. One the user stepped out of while
    // it stays open, into the floating panel or with a press on the block, keeps the
    // trace as its only mark, as does one on a thread the comment marks leave unmarked, such
    // as a resolved thread whose reply is still being written. A marker under the
    // pointer or the keyboard still traces its block, unless the comment marks light
    // the thread it opens (below).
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
    // and its gap, in place of the trace round its first block (features/margin-bars.js), until
    // its card stands open over the change. A reading names its own change, as each of
    // two gaps beside one block does.
    const control = pointerRow ? hoveredControl : active;
    const reading = marker ? marginEntryReading(control) : null;
    const choice = closestAcross(control, ".lf-margin-reading-option") ? reading : null;
    // A control under the pointer or the keyboard that stands for a thread, its option
    // or a marker whose press opens it, has the comment marks light the thread's words
    // or bracket its element, as its row in Threads does (`marginThread`). An action
    // beside it stands for none, and the thread the user is in already wears its deeper
    // mark.
    const opened = reading?.kind === "comment" ? threadIdOf(reading) : null;
    const markerThread = opened === currentLocation ? null : opened;
    const pointedShown = marksFor(markerThread).length > 0;
    const changeItem = marker
      ? (choice?.items ?? entry?.items ?? []).find((item) => item.act.kind === "change")
      : null;
    const change = changeItem ? inventory.changeFor(changeItem) : null;
    outlineChange(change && !disclosedChange(changeItem) ? change : null);
    const marked = !(changeItem || drawingOnly || currentLocationShown || pointedShown);
    // The trace of a thread's or a draft's control, or of the card a thread shows,
    // wears the comment's violet, as the marks of the thread and its draft do.
    const comment = marker
      ? reading?.kind === "comment" || reading?.kind === "draft"
      : Boolean(entry);
    highlight(
      marked ? (part?.element ?? target) : null,
      marked ? (part?.surface ?? null) : null,
      marked && comment,
    );
  }
  // Whether a Change reading's item discloses its card, open (features/version.js).
  const disclosedChange = (item: Item | null | undefined) =>
    item?.act.kind === "change" && item.cardOpen === true;

  // The card opened, closed or moved: the trace and the opener it read follow it.
  function previewChanged() {
    refreshHighlight();
    syncOpener();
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
      reader,
    }: Pick<
      Parameters<ShowPreview>[0],
      "origin" | "accompanies" | "forced" | "reader"
    > & {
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
    const markOwned = entryMarkOutlet(entry) !== null;
    const hidden = !control?.checkVisibility();
    const disclosed =
      !markOwned &&
      ((previous?.disclosed && previous.entryKey === entry.key) ||
        (forced && hidden && openKey() !== entry.key));
    const positioned = card.show({
      entry,
      choice,
      threadItem,
      origin,
      accompanies,
      forced,
      disclosed,
      reader,
      // The control the card hangs from, which a forced card draws among the options
      // and a disclosed one unfolds the options to show; a user standing on the card's
      // last opener is carried to it once the rail draws it.
      prepare: (carry) => {
        retirePreviewDisclosure(previous, entry.key);
        if (disclosed && openKey() !== entry.key)
          setOptionsOpen(entry, true, {
            preservePreview: true,
            focusOption: carry ? "thread" : null,
          });
        else if (!markOwned && forced && hidden && carry)
          postLanding(entry.key, "thread");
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

  // Closing the card hands a user who was in it on once the draw that closes it has
  // committed. A close aimed at the card itself, its Close or its Escape, hands them back
  // to the margin control it hangs from as the rail draws it, or to More where that draw
  // folds the control behind it (`"entry"`; margin-rail.js, `landing`); any other, a mode
  // or a rerender, lets them go onto the page beside `from` (`"page"`; margin-card.js,
  // `close`). A close inside an act that places the user itself, as a press on a margin
  // control does, is the card's `close` alone. The card's step hands on a user the card
  // doesn't hold too (`always`; `keyboardRung`).
  function closePreview(
    to: "entry" | "page" = "page",
    {
      always = false,
      from = focused(readAtom),
    }: { always?: boolean; from?: Element | null | undefined } = {},
  ) {
    const held = always || currentLocationIn(readAtom, preview());
    const intent = retainUserIntent();
    // A row the rail hasn't drawn has no control to hand back to; a ThreadMark owns its
    // own button outside the rail, so a Close hands focus straight back to it.
    const opener = openerNow(readAtom);
    const back = to === "entry" && opener?.id && rows.has(opener.entry) ? opener : null;
    const markBack =
      to === "entry" && opener?.outlet ? markControl(null, opener.outlet) : null;
    Atom.batch(() => {
      card.close(
        held && !back ? { places: markBack ? [markBack] : [], from, intent } : null,
      );
      if (held && back?.id)
        postLanding(back.entry, "control", { intent, control: back.id });
    });
    // `card.close` notifies `onClose` inside this batch while `shownCardAtom` still reads
    // the pre-close selection; refresh the highlight and open-mark state once committed.
    previewChanged();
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
  const forcedInlineOptionsKey = (get: AtomRead) => {
    const selected = card.selection(get);
    return selected?.intent.disclosed ? selected.entry.key : null;
  };
  const unfoldedUnder = () => {
    const key = rowOf(card.opener(readAtom))?.key;
    return Boolean(
      key &&
      openKey() === key &&
      openKey() !== forcedInlineOptionsKey(readAtom) &&
      optionsRung(readAtom),
    );
  };
  // The target a close from inside the card lands beside, where it is still drawn.
  const besideTarget = () => {
    const target = targetFor(card.selection(readAtom)?.entry);
    return currentLocationIn(readAtom, preview()) &&
      target?.isConnected &&
      target.checkVisibility()
      ? target
      : undefined;
  };
  // Whether the user is in the element carrying the key scope `name`, as the keyboard
  // reads where they are (dom/keyboard/key-location.ts).
  const userIn = (get: AtomRead, name: string) => {
    const { on, around } = get(keyLocation);
    return on.includes(name) || around.some((at) => "scope" in at && at.scope === name);
  };
  // The card's step, where the user stands to take it: in the card, in the cluster it
  // hangs from, or nowhere, as after a press on its target.
  function keyboardRung(get: AtomRead, { atFocus = true } = {}) {
    get(railAtom);
    const selected = card.selection(get);
    if (!selected) return null;
    if (atFocus) {
      // A press on the target leaves the card up and the user holding nothing, which
      // is still standing at the card's target: the card is theirs to take down.
      const active = focused(get);
      const nowhere = !active || active === document.body;
      const cluster = rows.get(selected.entry.key)?.keyScope;
      const onOpener = active !== null && active === card.opener(get);
      if (
        !nowhere &&
        !onOpener &&
        !userIn(get, CARD_SCOPE) &&
        !(cluster !== undefined && userIn(get, cluster))
      )
        return null;
    }
    return {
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
      out: () =>
        closePreview(unfoldedUnder() ? "entry" : "page", {
          always: true,
          from: besideTarget(),
        }),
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
    const { key } = get(openOptions);
    const entry = key === null ? undefined : get(railAtom).byKey.get(key);
    if (!entry || !entryHasMarginHost(entry)) return null;
    if (entryEngaged(entry)) return null;
    // A cluster the walk unfolded to hang the card from is the card's, and folds with it.
    if (key === forcedInlineOptionsKey(get)) return null;
    return {
      title: "close options",
      out: () => setOptionsOpen(entry, false, { land: "toggle" }),
    };
  }

  // The card's way out and the unfolded cluster's, each at its place in the keyboard's
  // one order of what closes next (dom/keyboard/key-reading.ts, `PLACES`): the card
  // where the user stands to take it, the cluster from anywhere.
  const steps = {
    card: (get: AtomRead) => keyboardRung(get),
    "margin-options": optionsRung,
  } as const;
  const COMMANDS = { card: "margin.back", "margin-options": "margin.options.close" };
  const declareCardKeys = () =>
    declareKeys(
      Atom.make((get): readonly KeyScope[] =>
        (["card", "margin-options"] as const).flatMap((place) => {
          const step = steps[place](get);
          return step
            ? [
                {
                  scope: place,
                  stands: "page" as const,
                  title: null,
                  rows: [
                    {
                      command: COMMANDS[place],
                      keys: ["Escape"],
                      title: step.title,
                      does: "runs" as const,
                    },
                  ],
                },
              ]
            : [];
        }),
      ).pipe(Atom.withEquality(Equal.equals)),
      (row, { scope }, binding) => {
        const step =
          scope === "card" || scope === "margin-options"
            ? steps[scope](readAtom)
            : null;
        if (!step || row.does !== "runs") return;
        step.out();
        sayRan(row, binding);
      },
    );

  // A press on a margin control, which stands only where its entry has a margin host;
  // the Page Map runs its own rows' acts (panel/page-map-dialog.js, `PressMapItem`). The
  // press has put the user on the control, and the card it closes hands no one on.
  function activate(item: Item, entry: Entry) {
    closeOtherOptions(entry);
    card.close();
    // A press in the margin opens what it names where the user stands, a draft as well
    // as a thread (`openThreadChoice`), so it adds no Back step.
    act(item, entry, { travel: false });
  }

  // A contributed control's press: its contribution's activation.

  function openThreadChoice(entry: Entry, button: Element) {
    const choice = threadReading(entry);
    if (!choice) return;
    closeOtherOptions(entry);
    togglePinned(entry, choice, button);
  }

  // `unfold: false` is a card that accompanies where the user is rather than one
  // they asked for: it hangs from the cluster's visible marker instead of unfolding the
  // cluster to reach the thread's own entry. Where the cluster shows but holds neither
  // on its face, as a suggestion's shows its Accept, the card unfolds it and folds it
  // again on closing; a cluster the page withholds shows no card.
  // A package's reading names its id only within its contribution, so a thread is
  // found among an entry's threads alone.
  // Whether a card can stand for the thread `key` names: on a window that holds cards,
  // out of Design mode, for a thread the page's inventory holds (features/
  // annotation-inventory.js), as it stands now rather than as the margin last drew it;
  // the reading asks it only of a thread no widget seats. The card keeps a thread it
  // holds a place for (`placeFor`) until the margin's pass moves that place on or closes
  // it (`decideCardTransition`), as when Resolve takes its thread from the inventory and
  // the card goes on to the next thread at its passage; so it keeps one whose passage
  // the document hides, withheld until it is drawn again (margin-card.js), and a
  // resolved one it holds for a reply or draft (replies.js, `standsOnPage`). It takes a
  // thread up only beside a drawn passage, and only an open one, so writing in a resolved
  // thread where Leaf placed it in the floating panel keeps it there. The reading of
  // where the open thread is drawn reads it through `get` (records/thread/destination.js,
  // `drawnAtom`).
  const standsCard = (get: AtomRead, key: string) => {
    if (!windowHoldsCardWith(get) || designModeActive(get)) return false;
    if (card.placeFor(get) === key) return true;
    const found = findThreadEntry(get(inventory.atom).entries, key);
    if (!found) return false;
    const outlet = entryMarkOutlet(found.entry);
    if (outlet && !markControl(get, outlet)) return false;
    // Whether its passage shows is geometry, read again as the margin's layout passes,
    // as a layout shows or hides the passage at a width.
    get(layoutPassed);
    const target = targetFor(found.entry);
    return (
      !found.item.thread.resolved &&
      target !== null &&
      visibleTargetParts(target).length > 0
    );
  };
  const resolvedThreadId = (id: string) =>
    threadNamed(id, readAtom(threadStateAtom))?.id ?? id;
  const threadEntry = (id: string) =>
    findThreadEntry(pageInventory(), resolvedThreadId(id))?.entry;
  const shown = (control: Element | null | undefined) =>
    control?.checkVisibility() ? control : null;
  // The margin control standing for a thread where the margin shows one: the thread's
  // own entry, else the marker of the cluster folded over it.
  const shownEntryControl = (entry: Entry) =>
    shown(threadMarginEntry(entry)) ?? shown(rows.get(entry.key)?.marker);
  function openInlineThread(
    id: string,
    {
      origin = null,
      unfold = true,
      card: asked = false,
      reader,
    }: Pick<Parameters<ShowPreview>[0], "origin" | "reader"> & {
      unfold?: boolean;
      card?: boolean;
    } = {},
  ) {
    const found = findThreadEntry(pageInventory(), resolvedThreadId(id));
    if (!found || designModeActive()) return null;
    const { entry, choice, item } = found;
    const marker = unfold ? null : shownEntryControl(entry);
    if (!unfold && !marker && !shown(rows.get(entry.key)?.element)) return null;
    const button = marker ?? threadMarginEntry(entry);
    const positioned = showPreview(entry, choice, button, item.id, {
      origin,
      accompanies: !unfold,
      forced: true,
      card: asked,
      reader,
    });
    return positioned ? { presented: positioned } : null;
  }

  // The margin packs its rows a frame after anything moves them — a row registering,
  // the column resizing under a diagram that finished or a disclosure that opened — and
  // margin-layout.js says when it has moved the rows, and the card follows in that
  // same frame. comment-placement.js clears the renewed row only where the full
  // preferred message width fits beyond it; otherwise the message may cover it.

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
  // The thread a margin entry stands for, the one its card shows first, or null.
  const entryThread = (node: Element | null) => {
    if (under(node, preview()) && previewOpen()) {
      const selected = card.selection(readAtom);
      if (selected) return selected.threadId;
    }
    const mark = closestAcross(node, "[data-lf-thread-mark]");
    if (mark) {
      const outlet = mark.getAttribute("data-lf-thread-mark");
      const entry = outlet
        ? pageInventory().find((candidate) => entryMarkOutlet(candidate) === outlet)
        : undefined;
      const choice = entry && threadReading(entry);
      if (choice) return threadIdOf(choice);
    }
    const control = closestAcross(node, ".lf-margin-entry");
    const entry = control ? rowOf(control)?.entry : undefined;
    const choice = entry && threadReading(entry);
    return choice ? threadIdOf(choice) : null;
  };
  // The thread the margin control holding `node` opens, its option's or the one its
  // marker's press opens, or null: none for an action beside it.
  const marginThread = (node: Element | null) => {
    const reading = marginEntryReading(closestAcross(node, ".lf-margin-entry"));
    return reading?.kind === "comment" ? threadIdOf(reading) : null;
  };
  // Only a widget's own placement takes the thread's page position. The same card DOM
  // drawn in the margin or by a primary reader leaves that position and its margin
  // preview available.
  const seatedOnPage = (id: string) => readAtom(seatedThreadsAtom).has(id);
  // The innermost target holding the node whose threads the card would show. A thread is
  // about exactly its anchor's target (header), reached from anywhere
  // inside it and never from outside: after `m` the user is on the question element, so
  // the card shows a thread on the question but not one on its options or a phrase in its
  // heading. Treating a question as one target for its threads is a possible refinement. It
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
  // a question's digits name them. It folds again when they move anywhere else but in the
  // cluster itself, where focus keeps it open (the fold beside margin-roving.js, `arriveAtCluster`).
  let currentLocationUnfolded: string | null = null;
  // The arrivals below are the keyboard's: the user's latest input was a key, not a
  // press (dom/focus.js, `pressLed`), since a press asks only for what it lands on. A Tab is
  // one, and so is any route a key began, or the runtime putting them back after one.
  const byKeyboard = () => !pressLed();
  function unfoldCurrentLocation(active: Element | null) {
    const row = active && rowOf(active);
    if (row?.key === currentLocationUnfolded) {
      currentLocationUnfolded = null;
      return;
    }
    const state = {
      expandedKey: openKey(),
      expandedOwner: openOwner(),
    };
    const place = active && !row && byKeyboard() && arrivalOf(readAtom, active);
    const entry = place
      ? pageInventory().find(
          (candidate) =>
            foldedAt(readAtom, candidate.key) &&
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
    // A card accompanying the target opens for no route: it records itself as the
    // card the opening asks for, so a package's primary reader doesn't take it.
    if (
      choice &&
      openInlineThread(threadIdOf(choice), { unfold: false, reader: "card" })
    )
      return;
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
  // A control a draw took away while it held focus, as a card's Edit gives way to the
  // rewrite it opens, is no place the user went: Firefox and WebKit leave it focused
  // without a word, and where the user went is read once focus lands, or as a drop a
  // task later (dom/focus.js, `readDeparture`).
  //
  // A card holding the reply the user is writing stays wherever focus goes: Tab walks
  // the page without ending that writing (records/thread/replies.js, `replyIsEditing`),
  // and a box holding the user's words goes only on a key or press meant to put it away
  // (dom/press.js), as the comment box and the floating panel's field do. A press away,
  // Escape or its Close put it away.
  function followCurrentLocation() {
    awaitingRow = null;
    const active = focused(readAtom);
    unfoldCurrentLocation(active);
    const selected = card.selection(readAtom);
    if (
      !active ||
      active === document.body ||
      !active.isConnected ||
      renderedUnder(active, preview()) ||
      designModeActive() ||
      (previewOpen() && selected && replyIsEditing(readAtom, selected.intent.threadKey))
    )
      return;
    const row = rowOf(active);
    if (row) {
      if (previewOpen() && row.key !== selected?.entry.key) closePreview();
      return;
    }
    const mark = closestAcross(active, "[data-lf-thread-mark]");
    if (mark) {
      const outlet = mark.getAttribute("data-lf-thread-mark");
      const openMark = selected && entryMarkOutlet(selected.entry);
      if (previewOpen() && outlet !== openMark) closePreview();
      return;
    }
    const entry = arrivalOf(readAtom, active) && threadEntryAt(active);
    if (!entry) {
      if (previewOpen() && !inChrome(active)) closePreview();
      return;
    }
    if (previewOpen() && selected?.entry.key === entry.key) return;
    if (byKeyboard()) accompany(active, entry);
    else if (previewOpen()) closePreview();
  }
  // Letting go of where the user is leaves them nowhere, which takes the
  // card with it (`declareRelease`). A landing on the page that is not a let-go — `g p`,
  // a surface closing — leaves the card beside the target it is about.
  declareRelease(() => {
    if (previewOpen()) card.close();
  });
  // A press away from the card puts it away (dom/press.js, `onPressAway`).
  const pressedAway = (path: EventTarget[]) => {
    if (!previewOpen()) return false;
    // A pointer mode reinterprets a press on the page as a stroke or an interface
    // comment, so only a press inside the card retains its current location.
    const selected = card.selection(readAtom);
    const currentTargets = pointerModeActive()
      ? [preview()]
      : [
          preview(),
          selected ? threadMarginEntry(selected.entry) : null,
          selected ? rows.get(selected.entry.key)?.element : null,
          targetFor(selected?.entry),
        ];
    if (currentTargets.some((node) => node && path.includes(node))) return false;
    return !path.some(inRetainedContext);
  };

  const marginEntryChoices = (target: Element | null) =>
    clusterMarginEntries(marginEntryHost(target)?.element);
  // The conversation accompanying a page target while no Thread holds focus.
  // Core reads held identity first, including inside widget shadow roots.
  const accompaniedThreadHere = (get: AtomRead) => card.accompanied(get);
  // The page target this owner's chrome shows (records/current-target.js): a margin cluster
  // control's and the card's — its threads and its own controls.
  declareSide((get, node) => {
    const projected = marginTargetAt(node);
    if (projected) return projected;
    if (under(node, preview())) return targetFor(card.selection(get)?.entry);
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
  const savedEntry = (control: Element) => ({
    kind: "entry" as const,
    key: contributionEntryRecord(control).key,
    owner: contributionEntryRecord(control).owner ?? null,
  });
  function captureCurrentLocation() {
    const active = focused(readAtom);
    const row = rowOf(active);
    const control = active?.closest(".lf-margin-entry");
    const selected = card.selection(readAtom);
    const entry = selected?.entry ?? row?.entry;
    if (!entry) return null;
    const currentLocation: MarginLocation = {
      entry: entry.key,
      preview:
        selected && previewOpen() && !card.replying()
          ? {
              thread: selected.item.id,
              accompanies: selected.intent.accompanies,
            }
          : null,
      // Where the user is in the card, by the key history names it by (records/carry.js).
      focus: under(active, preview())
        ? { kind: "preview", key: focusKey(active) }
        : control && row?.element.contains(control)
          ? savedEntry(control)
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
    const previewEntry =
      (currentLocation.preview
        ? findThreadEntry(entries, currentLocation.preview.thread)?.entry
        : undefined) ?? entryByKey;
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
    { thread, accompanies }: SavedPreview,
    focus: SavedFocus | null,
    intent: UserIntent,
  ): boolean | Promise<boolean> {
    const items = threadReading(entry)?.items ?? [];
    const item = items.find((candidate) => candidate.id === thread) ?? items[0];
    if (!item) return false;
    const id = item.thread.id;
    // A revision installed in place keeps the card, and its reading, where it still has
    // somewhere to stand.
    const selected = card.selection(readAtom);
    const kept = selected !== null && selected.threadId === id;
    if (kept && card.hasPlacement()) return true;
    if (kept) card.close();
    const inCard = focus?.kind === "preview";
    if (accompanies && !inCard)
      return Boolean(openInlineThread(id, { unfold: false, reader: "card" }));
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

  // Puts the user back on the entry `focus` names in `entry`'s row, by its contribution's
  // key and owner, now where it stands, else as the row draws it again (`landing`),
  // while the intent holds.
  function restoreEntryFocus(
    entry: Entry,
    focus: Extract<SavedFocus, { kind: "entry" }>,
    intent: UserIntent,
  ) {
    const control = clusterMarginEntries(rows.get(entry.key)?.element).find(
      (candidate) =>
        contributionEntryRecord(candidate).key === focus.key &&
        (contributionEntryRecord(candidate).owner ?? null) === focus.owner,
    );
    if (control && focused(readAtom) === control) return true;
    if (control) {
      // Roving tabindex is painted in the margin's next layout frame. The semantic
      // destination is already known here, so lend it a stop if that frame has not run.
      intent.handoff(() => focusDestination(control, "return"));
      return true;
    }
    const id = savedControl(entry, focus);
    if (id) postLanding(entry.key, "control", { intent, control: id });
    return false;
  }
  // The id the rail draws a control under (margin-rail.js), from the key and owner its
  // contribution owner records: a contribution's by both, the rail's own by their keys,
  // a reading on the marker where the marker shows it.
  function savedControl(
    entry: Entry,
    { key, owner }: { key?: string | undefined; owner: string | null },
  ) {
    if (!key) return null;
    if (owner) return controlId({ owner, key });
    if (key === "options") return "more";
    if (key === "all-options") return "spill";
    if (!key.startsWith("reading:")) return null;
    const faces = facesOf(entry);
    const primary = primaryReading(entry);
    return faces?.markerShown && primary && readingId(primary) === key ? MARKER : key;
  }

  // The margin's chrome: its thread card and its rail, which the document's root draws
  // (annotations/margin-chrome.js), with what follows the page's readings from it: the
  // card following its thread, and hiding the annotations.
  const drawnRail = createMarginRail({
    rows: railRows,
    row: rowReading,
    homes: railHomes,
    homesDrawn,
    landing: landingFor,
    asked: askedOnRail,
    // The margin puts the user on a contributed control by revealing the pin a hidden
    // annotation layer hides; a landing on a row its draw just made, which stays
    // unpainted until layout gives it a place, lays that row out first.
    placeControl: (control, cause) => {
      if (!control.closest(".lf-margin-cluster")?.hasAttribute("data-lf-place"))
        layoutMarginRows();
      return roving.focusForNavigation(control, cause);
    },
    mountRail: (toolbar, nav) => {
      railNav = nav;
      const unmount = mountMarginLayer(toolbar, nav);
      return () => {
        unmount();
        if (railNav === nav) railNav = null;
      };
    },
    registration,
    follow,
    pressMarker,
    pressReading,
    pressMore,
    pressSpill,
    pressControl: pressContributionControl,
    landed: (asked) => {
      const pending = landing.peek();
      if (
        pending?.asked.entry !== asked.entry ||
        pending.asked.to !== asked.to ||
        pending.asked.control !== asked.control
      )
        return false;
      landing.set(null);
      return pending.intent();
    },
    landing$: (entry) => landing.peek()?.asked.entry === entry,
    drew: (entry, id, node, drawn) => {
      const key = `${entry}|${id}`;
      if (drawn) controls.set(key, node);
      else if (controls.get(key) === node) controls.delete(key);
      invalidateKeys([controlKey(entry, id)]);
    },
  });
  // What follows the page's readings for the margin's chrome, from its layer: the
  // card's place, as the inventory changes, and hiding the annotations.
  const follows = Layer.effectDiscard(
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      // Hiding the annotations takes off what it hides that the user could be in
      // (margin-roving.js, `revealHost`); followed from the chrome's layer.
      function annotationsHide(hidden: boolean) {
        if (hidden) {
          const holding = rowOf(focused(readAtom));
          const target = holding?.target;
          if (
            holding?.element.getAttribute("data-lf-place") === "pin" &&
            target?.isConnected
          )
            focusDestination(target, "return");
          if (previewOpen()) closePreview();
          awaitingRow = null;
          optionsOpen.set(null);
        }
        roving.clearReveal();
        roving.noteRowsChanged();
      }

      // The card's place as the inventory changes: what decideCardTransition (margin-place.js)
      // decides from what the rail is about to draw, read before it draws it. Where it lands
      // the user on the control the card hangs from, the row that draws it does
      // (margin-rail.js, `landing`).
      function followCard() {
        refreshHighlight();
        const room = windowHoldsCard();
        const prevIntent = card.intent();
        const nextInventory = pageInventory();
        if (!prevIntent || card.preparing()) {
          cardInventory.set(nextInventory);
          syncOpener();
          return;
        }
        const prevShown = card.selection(readAtom);
        const prevTarget =
          (prevShown ? targetFor(prevShown.entry) : null) ??
          rows.get(prevIntent.entryKey)?.target ??
          null;
        const prevControl = openerNode(lastOpener);
        const prevPosture: FocusPosture = currentLocationIn(readAtom, preview())
          ? "in-card"
          : prevControl !== null && focused(readAtom) === prevControl
            ? "on-opener"
            : "elsewhere";
        // The control the card would hang from for `entry`, as the rail will draw it: which
        // it is, and whether it shows, from the row's reading; whether the layout withholds
        // the row, from the row as the layout last stood it.
        const checkControl = (
          entry: Entry,
          options: { accompanies: boolean; forced: boolean },
        ): { state: ControlState; changed: boolean } => {
          const outlet = entryMarkOutlet(entry);
          if (outlet) {
            const node = markControl(null, outlet);
            const changed =
              lastOpener?.entry !== entry.key || lastOpener.outlet !== outlet;
            const ready = Boolean(
              node && (!options.accompanies || node.checkVisibility()),
            );
            return { state: ready ? "ready" : "unavailable", changed };
          }
          const faces = facesOf(entry);
          const thread = faces ? threadControl(entry, faces) : null;
          const row = rows.get(entry.key);
          const withheld = Boolean(row && standsWithheld(row.element));
          const visible = (id: string | null) =>
            id !== null && Boolean(faces) && shows(faces!, id) && !withheld;
          const changed = (id: string | null) =>
            lastOpener?.entry !== entry.key || lastOpener.id !== id;
          if (options.accompanies) {
            const control = visible(thread)
              ? thread
              : visible(MARKER)
                ? MARKER
                : withheld
                  ? thread
                  : null;
            return {
              state: control ? "ready" : "unavailable",
              changed: changed(control),
            };
          }
          // The thread's entry stands drawn: the marker, or an option within the budget.
          const drawnThread =
            thread === MARKER ||
            (thread !== null &&
              Boolean(
                faces?.cluster.options.visible.some(
                  (item) =>
                    item.kind === "reading" && readingId(item.choice) === thread,
                ),
              ));
          const control = drawnThread ? thread : null;
          if (
            control &&
            !withheld &&
            !visible(control) &&
            openKey() !== entry.key &&
            faces?.moreShown
          )
            return { state: "needs-unfold", changed: false };
          if (!control || (!withheld && !visible(control) && !options.forced))
            return { state: "unavailable", changed: false };
          return { state: "ready", changed: changed(control) };
        };
        const liveTarget = prevTarget?.isConnected ? prevTarget : null;
        let postBatch: (() => void) | null = null;
        // Commit the inventory and any card-intent transition in one batch so
        // `shownThreadAtom` and `MarginCard` never observe a transient `null` across row
        // moves or Resolve.
        Atom.batch(() => {
          cardInventory.set(nextInventory);
          const decision = decideCardTransition({
            prev: prevIntent,
            posture: prevPosture,
            inventory: nextInventory,
            targetThreadIds: liveTarget ? threadIdsAt(readAtom, liveTarget) : [],
            seated: readAtom(seatedThreadsAtom),
            standing:
              threadNamed(prevIntent.threadKey, readAtom(threadStateAtom)) ?? null,
            editing: replyIsEditing(readAtom, prevIntent.threadKey),
            room,
            accompaniesOnMove: (entry) => {
              if (entryMarkOutlet(entry))
                return !threadMarginEntry(entry)?.checkVisibility();
              const faces = facesOf(entry);
              const thread = faces ? threadControl(entry, faces) : null;
              const row = rows.get(entry.key);
              return !(
                thread &&
                faces &&
                shows(faces, thread) &&
                !(row && standsWithheld(row.element))
              );
            },
            controlFor: checkControl,
          });
          switch (decision.kind) {
            // The thread stays open where the card can't stand it, which the reading of
            // where it is drawn puts in a seat or the floating panel once the card lets go,
            // with the user who was in it (records/thread/destination.js, `drawnAtom`,
            // `carry`).
            case "yield":
              card.yieldPlace();
              postBatch = () => closedPreview(prevIntent);
              return;
            // The thread closes in the same commit as the inventory that no longer holds
            // it, so no reading in between leaves it to the floating panel
            // (records/thread/destination.js, `drawnAtom`); the card goes after.
            case "close":
              opening.release(prevIntent.threadKey);
              postBatch = () =>
                decision.landing === "target"
                  ? closePreview("page", { from: liveTarget ?? undefined })
                  : card.close();
              return;
            // The cluster folded over the card's thread opens to show it, carrying a user
            // who stood on the card's entry to the thread's own.
            case "unfold":
              postBatch = () =>
                unfoldOpenThreadOwner(decision.entry, decision.transferOpenerFocus);
              return;
            case "stay":
            case "advance":
              card.setIntent(decision.intent, decision.landing === "card");
              postBatch = () => {
                if (decision.moved)
                  retirePreviewDisclosure(prevIntent, decision.intent.entryKey);
                if (decision.landing === "opener") {
                  const nextEntry = entryNamed(decision.intent.entryKey);
                  if (nextEntry && entryMarkOutlet(nextEntry)) {
                    const button = threadMarginEntry(nextEntry);
                    if (button) focusDestination(button, "return");
                  } else {
                    postLanding(decision.intent.entryKey, "thread");
                  }
                }
                previewChanged();
              };
              return;
          }
        });
        if (postBatch) (postBatch as () => void)();
        syncOpener();
      }

      // What the card's place follows: the inventory, the room the window leaves,
      // the seats, the threads and which options stand open, which change whether the
      // control the card hangs from shows.
      // Where the user is, as the trace reads it: focus, and the thread they are in as
      // drawn, which a press's end moves with no focus move to say so
      // (records/thread/focus.js, `currentLocationThreadId`).
      const located = Atom.make((get) => ({
        at: focused(get),
        thread: currentLocationThreadId(get),
      })).pipe(
        Atom.withEquality(
          (a: Located, b: Located) => a.at === b.at && a.thread === b.thread,
        ),
      );
      const cardFollows = Atom.make((get) => [
        get(inventory.atom),
        windowHoldsCardWith(get),
        get(seatedThreadsAtom),
        get(markedThreadsAtom),
        get(threadStateAtom),
        get(openOptions),
        get(foldedRowsAtom),
      ]);
      yield* Effect.acquireRelease(
        Effect.sync(() => [
          () => setOpenMarkOutlet(null),
          registry.subscribe(cardFollows, followCard, { immediate: true }),
          registry.subscribe(annotationsHiddenAtom, annotationsHide),
          registry.subscribe(located, refreshHighlight),
        ]),
        (stops) => Effect.sync(() => stops.forEach((stop) => stop())),
      );
    }),
  );
  const chrome: MarginCardChrome = card.chrome(drawnRail.MarginRail, follows);

  // The margin's keys and where the user is in it, for as long as the document's root
  // stands (margin-roving.js).
  const layer = Layer.merge(
    roving.layer,
    Layer.effectDiscard(registered(declareCardKeys)),
  );
  // What the margin follows on a live page, for as long as its root stands: the margin's
  // layout, where the user is, presses away from the card and its options, and the room.
  const unfolded = () => {
    const key = optionsOpen.peek();
    return key === null ? null : (rows.get(key)?.element ?? null);
  };
  const following = Layer.merge(
    Layer.effectDiscard(
      Effect.gen(function* () {
        const signal = yield* Effect.abortSignal;
        document.addEventListener(
          MARGIN_LAYOUT,
          () => {
            roving.noteRowsChanged();
            accompanyShownRow();
            card.place();
          },
          { signal },
        );
        // A drop is the change's own to put right: the margin follows where the user is.
        yield* registered(() =>
          onCurrentLocation((_node, cause) => {
            if (cause !== "drop") followCurrentLocation();
          }),
        );
        // Ahead of the document, where a mode claims its presses before anyone else
        // hears them: whatever a press becomes, it is still the user's attention moving.
        // A press away from the card, or from the cluster whose options stand unfolded,
        // puts it away.
        yield* registered(() => onPressAway(pressedAway, () => closePreview()));
        yield* registered(() =>
          onPressAway(
            (path) => {
              const element = unfolded();
              return (
                element !== null &&
                !path.includes(element) &&
                !path.some(inRetainedContext)
              );
            },
            () => setOptionsOpen(null, false),
          ),
        );
      }),
    ),
    roving.watching,
  );
  return {
    releaseForMap: (entry: Entry) => {
      closeOtherOptions(entry);
      closePreview();
    },
    mapFocusTarget: (entry: Entry) => rows.get(entry.key)?.marker ?? null,
    targetFor,
    // The margin's chrome, its thread card and rail, which the document's root draws
    // (annotations/margin-chrome.js).
    chrome,
    flushLayout: flushMarginLayout,
    scheduleMarginCardPosition: card.schedulePosition,
    marginTargetAt,
    marginEntryContextContains,
    focusForNavigation: roving.focusForNavigation,
    presentedControl,
    closeCard,
    reactionsShown,
    returnToCovered,
    visibleMarginEntries,
    marginEntryKind,
    activateMarginEntry,
    marginThread,
    inlineThreadView,
    marginCard: {
      open: openInlineThread,
      pressMark(widgetId: string) {
        const outlet = markOf(readAtom, widgetId)?.outlet;
        if (!outlet) return false;
        const entries = pageInventory();
        const threadOwner = entries.find(
          (candidate) => entryMarkOutlet(candidate) === outlet,
        );
        if (threadOwner) {
          const button = markControl(null, outlet);
          if (!button) return false;
          openThreadChoice(threadOwner, button);
          return true;
        }
        for (const candidate of entries) {
          const draft = candidate.items.find(
            (item) => item.kind === "draft" && item.markOutlet === outlet,
          );
          if (draft) {
            activate(draft, candidate);
            return true;
          }
        }
        return false;
      },
      focusTarget: card.focusTarget,
      accompanied: accompaniedThreadHere,
      stands: standsCard,
      standsFor: entryThread,
      control: (id: string) => {
        const entry = threadEntry(id);
        return entry ? shownEntryControl(entry) : null;
      },
    },
    marginEntryChoices,
    captureCurrentLocation,
    restoreCurrentLocation,
    layer,
    following,
  };
}

// Whether two row readings draw the same row.
function sameRowReading(a: RowReading | null, b: RowReading | null) {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.entry === b.entry &&
    a.expandedKey === b.expandedKey &&
    a.expandedOwner === b.expandedOwner &&
    a.forced === b.forced &&
    a.folded === b.folded &&
    a.agent === b.agent &&
    a.opener === b.opener &&
    a.place === b.place &&
    a.selected.length === b.selected.length &&
    a.selected.every((kind, i) => kind === b.selected[i]) &&
    a.receipts.size === b.receipts.size &&
    [...a.receipts].every(([key, receipt]) => b.receipts.get(key) === receipt)
  );
}
