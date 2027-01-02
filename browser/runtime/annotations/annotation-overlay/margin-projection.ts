/* Overlay annotation clusters and contextual Thread cards.

   The application supplies the neutral annotation inventory and its live target/action
   directory. This owner selects clusters and controls from those readings; it does not
   gather Threads, the work lists, workflows or contributed actions. Shared contribution
   controls retain native entries across page and Thread seats. The rail is drawn
   (margin-rail.js) from what this owner reads for each row (`rowReading`); margin-layout.js
   owns rail/pin posture, lanes and packing; margin-roving.js owns the rail's roving tab
   stop, row visibility and reveal, cluster focus arrival, and arrow walking. Page Map
   consumes the inventory independently of this owner.

   Keyboard and pointer expansion share one state. Focus arrival through Tab unfolds a
   compact cluster, Left and Right walk it, and Escape folds only the layer that gesture
   opened. A pin the layout found no room for stands folded to its toggle
   (margin-layout.js, `foldedRowsAtom`; features/margin-model.js's `canFold`), and the
   same state opens it. Page Map and Go-to arrivals activate the exact visible control;
   they do not choose another action for the user. Which entry's options stand open is a
   reading (`openOptions`): the options a gesture opened count while their row stands and
   holds options, so a row resized back to where its options stood open shows them open
   again.

   margin-card.js owns the contextual card and its selected conversation's
   lifetime. The margin supplies its anchor control and manages cluster disclosure.
   A card accompanies the page target the user arrives at (records/current-target.js,
   `arrivalOf`), a question included: `q` lands on a question and its discussion opens
   beside it, clear of its options. Keeping the card shut while the user works a question
   was tried and rejected, since the user walks to a question to read its discussion with
   it. followCurrentLocation and the shared keyboard ladder decide when that relationship
   ends. It is margin chrome: target, cluster and card are one place. Being elsewhere on
   the page, releasing the target, or pressing outside that place dismisses it, but for a
   card the user is writing a reply in, which focus moving leaves standing
   (`followCurrentLocation`). Escape inside closes it onto the control the user left in the
   target, else beside the target; Send keeps focus
   on its thread. The card shows the threads of the innermost target holding the user's
   place that has any, up to `questionBound` (records/current-target.js), and never those
   of a target inside it: a thread on a question's options shows from the options, not
   from the question (`arrivedEntry`). No card accompanies a user in the widget that draws
   the page's threads itself, who reads the thread there.

   The card stands on windows wider than a phone's 40rem breakpoint
   (readings/content-layout.js, `windowHoldsCard`), whether or not the margin rail stands,
   and only while the user hasn't chosen the floating panel for threads
   (records/thread/threads-in-panel.js), but for a route to the card itself, as Back to an entry
   the user read a card in is (records/thread/destination.js, `reader: "card"`). Where it can't
   stand no card opens (`showPreview`) and
   nothing accompanies a target, so under that choice an arrival opens no thread by
   itself, as on a phone; every route to a thread, a press on its marker included,
   opens it where a thread the page draws no view of opens (records/thread/destination.js): the
   floating panel. On a phone-width window, the panel holds a whole thread full-width,
   at the end of the window its passage isn't in (panel/thread-place.ts), the passage
   quoted at its head and Show on page taking the user to the passage itself. A card open as a narrowing window crosses that
   floor goes there too, and a widening one gives the thread back to a card under the
   cards choice, unless the user is in the panel: the margin reports where a card can stand
   (`standsCard`), and the reading of where the open thread is drawn moves it
   (destination.js, `drawnAtom`).
   The user chose keeping
   cards down to 40rem (so desktop sidecars and split windows keep submitted comments
   beside their targets without jumping into the bottom panel) over requiring room for the
   margin rail, while keeping the bottom panel at phone widths (`<= 40rem`). Keeping cards
   from 641px to 957px means a tall card placed above or below a full-width target can
   shift back over its target's top border and pin when vertical room runs out.

   The card follows its thread as the inventory changes (`followCard`), deciding from what
   the rail is about to draw, before it draws it, so where the user stood is read where
   they stood; a landing on a control that draw puts up is the drawing row's
   (margin-rail.js, `landing`). A print-media pass is refused until screen media returns
   (application.js), since print removes the injected controls and cannot supply their
   geometry. */

import { Margin, type MarginService } from "../overlay.js";
import { box, commentOfferAtom } from "../composing/box.js";
import { inkStands } from "../composing/drawing-ink.js";
import { marksFor, wordsFree } from "../comment-marks.js";
import { placeComment } from "./composing/floating-response.js";
import { CARD_SCOPE, createMarginCard, type MarginCardChrome } from "./margin-card.js";
import { floatingEditorFollows } from "./floating.js";
import {
  decideCardTransition,
  pickThreadEntryForTarget,
  type CardIntent,
  type ControlState,
  type FocusPosture,
} from "./margin-place.js";
import { clusterMarginEntries, createMarginRoving } from "./margin-roving.js";
import {
  createMarginRail,
  MARKER,
  MORE,
  SPILL,
  readingId,
  rowFaces,
  threadControl,
  type AskedRow,
  type Landing,
  type Place,
  type RowReading,
} from "./margin-rail.js";
import { windowHoldsCard, windowHoldsCardWith } from "../../readings/content-layout.js";
import { visibleTargetParts } from "../../readings/visible-target-parts.js";
import { threadsInPanel } from "../../records/thread/threads-in-panel.js";
import { cancelRender, nextRender } from "../../lib/frame-pass.js";
import { paper } from "../../lib/paper.js";
import {
  marginColumn,
  marginLayout,
  marginLayoutNow,
  foldedRowsAtom,
  type MarginLayout,
  type MarginRow,
  type RailRow,
} from "./margin-layout.js";
import {
  askedFocus,
  contributionEntryRecord,
  contributionEntrySource,
  controlId,
  pressContributionControl,
} from "../../features/contribution-controls.js";
import {
  entryEngaged,
  findThreadEntry,
  markedOutletOf,
  primaryReading,
  railOnlyRow,
  threadReading,
  entryHasMarginHost,
  canFold,
  clusterProjection,
} from "../../features/margin-model.js";
import { seenRect } from "../../dom/geometry.js";
import {
  focusDestination,
  onLocationChange,
  pressLed,
  focused,
  isLocationWithin,
} from "../../dom/focus.js";
import { onMenuPressAway, onPressAway } from "../../dom/press.js";
import { scrollToElement, supplyFocus } from "../../features/anchor-travel.js";
import { nativePress } from "../../dom/keyboard/bindings.js";
import { keysLeft } from "../../readings/keys-left.js";
import { readingRegionFor } from "../../readings/reading-regions.js";
import { KEY_SCOPE, keyLocation, locatedIn } from "../../dom/keyboard/key-location.js";
import { reportedKeys } from "../../dom/keyboard/key-scopes.js";
import type { KeyScope } from "../../dom/keyboard/key-reading.js";
import { isWithin } from "../../lib/composed-tree.js";
import {
  nativeLayerHolding,
  skipped,
  renderedUnder,
  closestAcross,
} from "../../shared/shadow-tree.js";
import { annotationsHidden, annotationsHiddenAtom } from "../annotation-layer.js";
import { marginLaidOut } from "../../readings/target-paint-geometry.js";
import { arrivalOf, declareSide } from "../../records/current-target.js";
import { blurFocused, type FocusDestination } from "../../dom/focus-targets.js";
import {
  addressedFocus,
  standsIn,
  visualAt,
} from "../../readings/anchor-resolution.js";
import { paintTrace } from "../../readings/target-paint.js";
import { outlineChange } from "../../features/margin-bars.js";
import { threadNamed, threadStateAtom } from "../../records/thread/state.js";
import { replyIsEditing } from "../../records/thread/replies.js";
import { placedThread } from "../../records/thread/placement.js";
import {
  leaveMargin,
  primaryOwner,
  release,
  supplyCard,
} from "../../records/thread/destination.js";
import { currentLocationThreadId } from "../../records/thread/focus.js";
import { questionNodeHere } from "../../features/question-view.js";
import {
  createStateAtom,
  followKeys,
  invalidateKeys,
  readAtom,
  type AtomRead,
} from "../../base/state-atom.js";
import {
  AtomRegistry,
  Atom,
  Command,
  Component,
  Context,
  Effect,
  Equal,
  Layer,
  Option,
  Schema,
} from "/vendor/effect.js";
import { registered } from "../../lib/effect-helpers.js";
import {
  markControl,
  markedThreadsAtom,
  markOf,
  outletThreadsAtom,
} from "../../records/thread/outlets.js";
import { scrollThreadIntoView } from "../../records/thread/reply-landing.js";
import { agentAtom } from "../../state/semantic-state.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import {
  MARGIN_REACTIONS,
  marginReactions,
  standingReactions,
} from "../margin-reactions.js";
import { pointerModeStands } from "../composing/aim.js";
import { isDesignModeActive } from "../design-mode.js";
import { putAwayReactions } from "../reactions.js";
import { inChrome } from "../../base/ui-marks.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../../base/page-paint.js";
import { AnchorTravel } from "../../records/app-services.js";
import {
  annotationInventory,
  makeItemActs,
  PageMapDoor,
  type InventoryRow as Entry,
  type SpilledOption,
} from "../../features/annotation-inventory.js";
import type {
  ThreadChoice,
  AnnotationItem as Item,
} from "../../features/margin-model.js";
import { contributionItemKey } from "../../base/contribution-model.js";
import { sameFields } from "../../base/snapshot.js";
import type { Change } from "../../features/version-comparison.js";
import type { RowAnswers } from "./margin-placement.js";
import type { ContributionKind } from "../../base/contribution-model.js";
import type { UserIntent } from "../../dom/user-intent.js";

type ShowPreview = ReturnType<typeof createMarginCard>["show"];
type Options = { key: string | null; owner: string | null };
type Selection = { target: Element | null; kind: ContributionKind };

type Faces = ReturnType<typeof rowFaces>;

const CARRIES = `[${RUNTIME_PAINT_ATTRIBUTE.carries}]`;

const CLOSED: Options = Object.freeze({ key: null, owner: null });

class TakeMarginStep extends Command.Service<TakeMarginStep>()("Margin.takeStep", {
  args: { place: Schema.Literals(["card", "margin-options"]) },
}) {}

export class MarginOverlay extends Context.Service<
  MarginOverlay,
  Readonly<{
    chrome: MarginCardChrome;
    layer: Layer.Layer<never>;
    following: Layer.Layer<never>;
  }>
>()("leaf/MarginOverlay") {
  static readonly layer = Layer.unwrap(
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const { openPageThread, moveThread } = yield* AnchorTravel;
      const pageMap = yield* PageMapDoor;
      const act = yield* makeItemActs;
      const read: AtomRead = (atom) => registry.get(atom);
      const openInPanel = (id: string) => moveThread(id, "panel");
      const {
        targetFor,
        entryPoint,
        entryPlace,
        entryPart,
        entryPassage,
        threadIdsAt,
      } = annotationInventory;

      const onPaper = Atom.make((get) => {
        const changed = () => Atom.batch(() => get.setSelf(paper.matches));
        paper.addEventListener("change", changed);
        get.addFinalizer(() => paper.removeEventListener("change", changed));
        return paper.matches;
      });

      // The entries the rail draws a row for, in the inventory's order, and each entry by
      // its key, read through `get`. Paper takes every injected control out of the page, so
      // the contributions' visibility reads empty there and would fold every cluster to
      // nothing: while the page prints (lib/paper.js), the rail stands as the screen last
      // read it.
      const railAtom = Atom.make((get) => {
        const before = get.self<RailReading>();
        if (get(onPaper) && Option.isSome(before)) return before.value;
        const { entries } = get(annotationInventory.atom);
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

      const rowNamed = (key: string) => marginLayoutNow()?.row(key);
      const rowOf = (node: Node | null | undefined) =>
        marginLayoutNow()?.rowOf(node ?? null) ?? null;
      // The thread an entry's press opens: its first with something unread, which the
      // entry's dot tells of, else its first.
      const threadIdOf = (choice: ThreadChoice) =>
        (choice.items.find((item) => item.unread) ?? choice.items[0]).thread.id;
      // The rows registered with the layout, in the inventory's order.
      const rowsInOrder = () => railNow().keys.flatMap((key) => rowNamed(key) ?? []);
      // Whether the layout stands the row for `key` folded, an atom a row so that a fold
      // elsewhere reads no other row again.
      const foldedAt = Atom.family((key: string) =>
        Atom.make((get) => {
          const folded = get(foldedRowsAtom);
          const row = get(marginLayout)?.row(key);
          return row ? folded.has(row.element) : false;
        }),
      );

      // Which entry's options a gesture stood open. Only gestures write it; everything reads
      // `openOptions`.
      const optionsOpen = createStateAtom<string | null>(null);
      // The options that stand open, while their entry has a row and that row holds options:
      // the reactions `e` raised on a target, while they stand (margin-reactions.js,
      // `standingReactions`), in place of the cluster's choices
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
          folded: get(foldedAt(key)),
        }).hasOptions
          ? { key, owner }
          : CLOSED;
      }).pipe(Atom.withEquality(Equal.equals));
      const options = () => readAtom(openOptions);
      const openKey = () => options().key;
      const openOwner = () => options().owner;

      // Where the page's current location selects a margin entry: a question's at the question
      // the user is in (features/question-view.js, `questionNodeHere`), and a comment's where
      // the thread they are in stands, as drawn, which lags focus across a press
      // (records/thread/focus.js, `currentLocationThreadId`). The selection belongs to the
      // reading, not to focus or a particular feature's control: the rail draws it on the
      // control that shows the selected reading, the visible marker or an unfolded option
      // (margin-rail.js). An open disclosure uses aria-expanded instead.
      const selections = Atom.make((get): readonly Selection[] => [
        { kind: "question", target: questionNodeHere(get) },
        {
          kind: "comment",
          target: placedThread(get, currentLocationThreadId(get))?.place ?? null,
        },
      ]).pipe(Atom.withEquality(Equal.equals));

      // Where a gesture asks a row to put the user once the row's draw commits (margin-rail.js,
      // `landing`), with the intent of the gesture that asked, which the landing consumes.
      // A row consumes the request it lands (`landed`), so the same one asked again lands too.
      const landing = createStateAtom<{ asked: Landing; intent: UserIntent } | null>(
        null,
      );
      function postLanding(
        entry: string,
        to: Landing["to"],
        {
          intent = retainUserIntent(),
          control,
        }: { intent?: UserIntent; control?: string } = {},
      ) {
        const asked: Landing = Object.freeze({
          entry,
          to,
          ...(control && { control }),
        });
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
      const shows = (faces: Faces, id: string) =>
        id === MARKER ? faces.markerShown : faces.options.includes(id);
      // The row reading for `key` as it stands, for a decision made once.
      const facesOf = (entry: Entry) => {
        const reading = readAtom(rowReading(entry.key));
        return reading ? rowFaces(reading) : null;
      };
      // The `<ThreadMark />` outlet owning `entry`'s threads, when a widget mark stands for
      // them instead of a margin rail entry.
      const entryMarkOutlet = (entry: Entry) => markedOutletOf(threadReading(entry));

      // Which control of `entry`'s row its card hangs from, by id, and whether the row shows
      // it: the thread's own (`threadControl`), or, for a card that accompanies the user, the
      // marker of the cluster folded over it. Everything that asks reads this one answer.
      function hangsFrom(entry: Entry, faces: Faces, accompanies: boolean) {
        const thread = threadControl(entry, faces);
        const own = thread !== null && shows(faces, thread);
        const id = accompanies && !own && faces.markerShown ? MARKER : thread;
        return { id, shown: id !== null && shows(faces, id) };
      }

      // The control the card hangs from for `entry` (`hangsFrom`), through `get`, as its
      // Mount drew it, or the `<ThreadMark />` button of the widget that owns the target's
      // threads. A card that accompanies the user hangs only from one the row shows, though the
      // draw that shows it may be still to come, or from a row the layout withholds.
      function openerControlFor(get: AtomRead, entry: Entry, accompanies: boolean) {
        const outlet = entryMarkOutlet(entry);
        if (outlet) {
          const node = markControl(get, outlet);
          return !accompanies || node?.checkVisibility() ? node : null;
        }
        const reading = get(rowReading(entry.key));
        if (!reading) return null;
        const { id, shown } = hangsFrom(entry, rowFaces(reading), accompanies);
        if (id === null) return null;
        followKeys(get, [controlKey(entry.key, id)]);
        const node = controls.get(`${entry.key}|${id}`);
        if (!node?.isConnected) return null;
        return !accompanies ||
          (shown && closestAcross(node, ".lf-margin-cluster")?.checkVisibility()) ||
          marginLayoutNow()?.standsWithheld(node)
          ? node
          : null;
      }
      // The inventory the card's place was last decided against (`followCard`), which the
      // card resolves its place in.
      const cardInventory = createStateAtom<readonly Entry[]>([]);
      const card = createMarginCard({
        inventoryAtom: cardInventory.atom,
        controlFor: openerControlFor,
        openPageThread,
        openInPanel,
        onClose: closedPreview,
        dismiss: () => {
          const from = besideTarget();
          const left = from ? keysLeft(read, from) : null;
          closePreview(left && !unfoldedUnder() ? "page" : "entry", { onto: [left] });
        },
      });
      const preview = () => card.element;
      const previewOpen = card.isOpen;
      // The row the pointer is over and the control under it there.
      const pointer = createStateAtom<{ row: Element; control: Element } | null>(null, {
        equals: sameFields,
      });
      // A native layer over the page (a modal, or a popover) or a contextual thread surface
      // temporarily owns focus without ending the document interaction beneath it. Preserve
      // that context so its commands remain true and its owning margin entry can receive
      // focus when the surface closes.
      const inRetainedContext = (node: EventTarget | null) =>
        node instanceof Element &&
        (Boolean(nativeLayerHolding(node)) || isWithin(node, preview()));
      const openerControlNow = (entry: Entry, accompanies: boolean) =>
        openerControlFor(readAtom, entry, accompanies);
      // The control `entry`'s threads open from.
      const threadMarginEntry = (entry: Entry) => openerControlNow(entry, false);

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

      // What the row's press answers (`inSeatingOrder`): a question still asked, or a
      // settled one, whose answer it can undo.
      const answersOf = ({ offers, items }: Entry): RowAnswers => {
        if (!offers.some(({ question }) => question !== null)) return null;
        return items.some(({ kind }) => kind === "question") ? "waiting" : "settled";
      };

      // Every row lives in the chrome's margin layer, whatever it holds, and the layout owns
      // where: which lane, in which posture, at what offset (margin-layout.js). The row states
      // its target and its place among the others, and whether and how it can fold, read as
      // the layout asks.
      function rowOptions(row: MarginRow, order: number, held: boolean) {
        return {
          anchor: () => targetFor(row.entry),
          point: () => entryPoint(row.entry),
          passage: () => entryPassage(row.entry),
          order,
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
          held,
          answers: answersOf(row.entry),
          // A failure, work in hand or unread words show on the pin alone. A comment's
          // marked words open its thread, and a change's words open it where nothing else
          // takes the tap.
          wordsAnswer: () => {
            const target = targetFor(row.entry);
            return (
              !entryEngaged(row.entry) &&
              row.entry.items.every((item) => !item.unread && item.kind !== "draft") &&
              (answersOf(row.entry)
                ? Boolean(target && wordsFree(read, target))
                : entryPassage(row.entry) !== null)
            );
          },
        };
      }

      // What a row registers with the layout, read through `get`: its entry, its place in the
      // order, what expands or holds it, and the layout the rail stands, so a row drawn before
      // the rail stands it registers once it does (margin-layout.js, `marginLayout`).
      const readRegistration = (get: AtomRead, key: string) => {
        const rail = get(railAtom);
        const entry = rail.byKey.get(key);
        if (!entry) return null;
        const open = get(openOptions);
        return {
          entry,
          order: rail.order.get(key) ?? 0,
          expanded: open.key === key ? open.owner : undefined,
          // Whether the row holds its seat for the user: a gesture expanded its options,
          // which `openOptions` names only where the row offers them, or the card shows its
          // entry, hanging from one of its controls.
          held:
            open.key === key ||
            (card.selection(get)?.entry.key === key && entryMarkOutlet(entry) === null),
          layout: get(marginLayout),
        };
      };
      const registration = Atom.family((key: string) =>
        Atom.make((get) => readRegistration(get, key)).pipe(
          Atom.withEquality(sameFields),
        ),
      );

      // Where a marker stands, as its name says while it holds focus (`markerName`,
      // margin-rail.js): its place among the markers and how far down the column its target
      // stands, in whole percent. A target in skipped content stands nowhere down the page,
      // and asking would force that content's style and layout (`skipped`). The target and
      // the column are both read as the window draws them, so a zoom or transform on the
      // column scales the two alike, and the read costs two boxes however much the column
      // holds. It is read again once a layout pass may have moved it (`marginLaidOut`).
      const focusedMarkerKey = Atom.make((get) => {
        const marker = roving.focusedRow(get);
        const row = marker ? rowOf(marker) : null;
        return row?.marker === marker ? (row?.key ?? null) : null;
      });
      const markerPlace = Atom.family((key: string) =>
        Atom.make((get): Place | null => {
          if (get(focusedMarkerKey) !== key) return null;
          get(marginLaidOut);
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
                  ((place.getBoundingClientRect().top - column.top) / column.height) *
                    100,
                )
              : null;
          return { index: rail.order.get(key) ?? 0, of: rail.keys.length, position };
        }).pipe(Atom.withEquality(sameFields)),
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
          const target = get(annotationInventory.atom).targets.get(key) ?? null;
          const reading: RowReading = {
            entry,
            expandedKey: open.key === key ? open.key : null,
            expandedOwner: open.key === key ? open.owner : null,
            forced: placed?.entryKey === key,
            folded: get(foldedAt(key)),
            agent: get(agentAtom),
            selected: get(selections)
              .filter((selection) => target !== null && selection.target === target)
              .map((selection) => selection.kind),
            opener: null,
            place: get(markerPlace(key)),
            receipts: new Map(
              entry.choices.map((choice) => [
                choice.key,
                annotationInventory.workflowReceipt(get, choice.items),
              ]),
            ),
          };
          if (shown?.entry.key !== key) return reading;
          return {
            ...reading,
            opener: hangsFrom(entry, rowFaces(reading), shown.intent.accompanies).id,
          };
        }).pipe(Atom.withEquality(Equal.equals)),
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
      }).pipe(Atom.withEquality(sameFields));

      const railRows = Atom.make((get) => {
        const { keys, entries } = get(railAtom);
        return { keys, count: entries.length };
      }).pipe(Atom.withEquality(Equal.equals));

      // A row the rail drew, until it goes: registered with the layout the rail stands, and
      // again, with the entry it stands for, as what it registers changes, and let go from the
      // layout it registered with; with the pointer's place in it traced on the page and a
      // press on its direct primary folding a temporary expansion first.
      function follow(row: RailRow) {
        // Out of the Tab order until the rail's stop reaches it (margin-roving.js).
        row.marker.tabIndex = -1;
        let registeredWith: MarginLayout | null = null;
        const takePointerOwnership = (event: PointerEvent) => {
          const control = document
            .elementFromPoint(event.clientX, event.clientY)
            ?.closest(".lf-margin-entry");
          pointer.set(
            control && row.element.contains(control)
              ? { row: row.element, control }
              : null,
          );
        };
        const leftRow = () => {
          if (pointer.peek()?.row === row.element) pointer.set(null);
        };
        // A direct primary belongs to its contribution rather than the reading marker.
        // Fold only a temporary expansion before that action; an engaged owner keeps
        // its completion actions exposed until its own state actually ends.
        const pressed = (event: MouseEvent) => {
          const entry = entryNamed(row.key);
          if (!entry || !openKey() || entryEngaged(entry)) return;
          const primary =
            event.target instanceof Element
              ? event.target.closest("[data-lf-margin-entry-primary]")
              : null;
          if (primary && row.element.contains(primary)) setOptionsOpen(entry, false);
        };
        row.element.addEventListener("pointermove", takePointerOwnership);
        row.element.addEventListener("pointerleave", leftRow);
        row.element.addEventListener("click", pressed, { capture: true });
        const registered = (now: ReturnType<typeof readRegistration>) => {
          if (!now) return;
          const record: MarginRow = {
            ...row,
            entry: now.entry,
            target: targetFor(now.entry),
          };
          if (registeredWith !== now.layout) registeredWith?.unregister(row.element);
          registeredWith = now.layout;
          registeredWith?.register(record, rowOptions(record, now.order, now.held));
        };
        const release = () => {
          row.element.removeEventListener("pointermove", takePointerOwnership);
          row.element.removeEventListener("pointerleave", leftRow);
          row.element.removeEventListener("click", pressed, { capture: true });
          leftRow();
          registeredWith?.unregister(row.element);
        };
        const redrawn = (controls: boolean) =>
          registeredWith?.redrawn(row.element, controls);
        return { registered, redrawn, release };
      }

      // A press on the control `id` of the row for `key`: More opens or folds the options, the
      // spill opens the Page Map, a reading opens its thread or runs the act its lone item
      // carries, an option folding the options back onto the toggle first, and a contributed
      // control's press is its contribution's.
      function pressRow(key: string, id: string, control: HTMLElement) {
        if (contributionEntryRecord(control).owner)
          return void pressContributionControl(control);
        const entry = entryNamed(key);
        if (!entry) return;
        if (id === MORE) {
          const opens = openKey() !== key;
          return setOptionsOpen(entry, opens, { focusOption: opens ? "first" : null });
        }
        if (id === SPILL) return pressSpill(key, control);
        const choice =
          id === MARKER
            ? primaryReading(entry)
            : entry.choices.find((candidate) => readingId(candidate) === id);
        if (!choice) return;
        if (choice.kind === "comment") return openThreadChoice(entry, control);
        if (id !== MARKER) setOptionsOpen(entry, false, { land: "toggle" });
        activate(choice.items[0], entry);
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
        pageMap.open(entry, { invoker: spill, spilled });
      }

      // The row of the change whose words `at` is in, where a tap on them opens it: on a
      // phone (margin-layout.js, `data-lf-carries`).
      const changeRow = (at: EventTarget | null | undefined) => {
        const change = at instanceof Node ? closestAcross(at, CARRIES) : null;
        return change ? rowNamed(annotationInventory.targetPath(change)) : undefined;
      };
      // Shows a change's controls with the user on the first, as a press on its toggle does.
      function openChange(at: Node | null) {
        const row = changeRow(at);
        if (!row) return;
        if (read(foldedRowsAtom).has(row.element))
          return setOptionsOpen(row.entry, true, { focusOption: "first" });
        const [control] = clusterMarginEntries(row.element);
        if (control) roving.focusForNavigation(control, "press");
      }

      const marginEntryHost = (target: Element | null) =>
        rowsInOrder().find((row) => row.target === target) ?? null;

      function marginEntryContextContains(
        target: Element | null,
        node: Element | null,
      ) {
        return (
          Boolean(marginEntryHost(target)?.element.contains(node)) ||
          pageMap.contains(target, node)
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
        if (reacting) putAwayReactions(false);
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

      // What the reactions `e` raises ask of the margin (reactions.js): the card put away
      // before they stand, since it can own their entry's disclosure and its close retires
      // that fold, which would put them away again; whether the margin shows them at their
      // target now; and the user they covered put back on the control they left, as the row
      // draws it again (`landing`).
      const closeCard = () => {
        if (card.isOpen()) closePreview();
      };
      const reactionsShown = () => openOwner() === MARGIN_REACTIONS;
      function returnToCovered(target: Element, control: Element) {
        const entry = pageInventory().find(
          (candidate) => targetFor(candidate) === target,
        );
        const id = entry && drawnId(entry, contributionEntryRecord(control));
        if (entry && id) postLanding(entry.key, "control", { control: id });
      }

      function visibleMarginEntries() {
        return rowsInOrder().flatMap((row) => clusterMarginEntries(row.element));
      }

      // A generated reading control has one exact meaning even when its target holds other
      // readings behind More: its marker's primary reading, or its option's own, in its
      // entry as the inventory holds it now, which the row registers again only once the
      // rail draws it. Contributed action controls stand for no reading, and neither does the
      // group of options, which holds the user while the reactions stand (margin-rail.js).
      function marginEntryReading(node: Element | null) {
        const control = closestAcross(node, ".lf-margin-entry");
        const row = rowOf(control);
        if (!row || !control) return null;
        const { key } = contributionEntryRecord(control);
        if (!key.startsWith("reading:")) return null;
        return (
          (entryNamed(row.key) ?? row.entry).choices.find(
            (candidate) => `reading:${candidate.key}` === key,
          ) ?? null
        );
      }
      const marginEntryKind = (control: Element) =>
        marginEntryReading(control)?.kind ?? null;

      function activateMarginEntry(control: Element) {
        const target = entryPlace(rowOf(control)?.entry);
        const press = nativePress(control);
        if (!target || !press) return false;
        scrollToElement(target, "nearest");
        // Arrive before activation, then use the exact visible margin entry's own press. A generated
        // route never chooses among the cluster's actions on the user's behalf.
        roving.focusForNavigation(control, "press");
        press();
        return true;
      }

      const roving = createMarginRoving({
        rows: rowsInOrder,
        rowOf,
        entryPlace,
        optionsOpen: openOptions,
        expandedOptions: options,
        hasEntries: (get) => get(railAtom).entries.length > 0,
        setOptionsOpen,
        inRetainedContext,
        onEnterCluster: () => pointer.set(null),
      });

      // The keyboard arrival waiting for its margin row to show (`accompany`).
      let awaitingRow: Element | null = null;
      // The opener the card hung from as the card was last moved or followed its thread
      // (`followCard`), by row and id or by a widget's mark's outlet, so the next move can
      // tell whether the user stood on it and whether a draw replaced it.
      type OpenerRef = { entry: string; outlet: string | null; id: string | null };
      let lastOpener: OpenerRef | null = null;
      const openerNow = (get: AtomRead): OpenerRef | null => {
        const shown = card.selection(get);
        if (!shown) return null;
        const { key } = shown.entry;
        const outlet = entryMarkOutlet(shown.entry);
        return {
          entry: key,
          outlet,
          id: outlet ? null : (get(rowReading(key))?.opener ?? null),
        };
      };
      const openerNode = (ref: OpenerRef | null) =>
        (ref?.outlet
          ? markControl(null, ref.outlet)
          : controls.get(`${ref?.entry}|${ref?.id}`)) ?? null;
      const syncOpener = () => {
        lastOpener = openerNow(readAtom);
      };

      // The trace round the target of the row under the pointer, else the one the user is
      // in, else the card's, with the change a Change entry there outlines. It marks
      // `surface` where the entry names one, as an entry about a part of a picture names
      // the surface its anchor resolved to (features/annotation-inventory.js, `entryPart`).
      type Trace = {
        readonly target: Element | null;
        readonly surface: Element | null;
        readonly comment: boolean;
        readonly change: Change | null;
      };
      const trace = Atom.make((get): Trace => {
        const active = focused(get);
        const focusedRow = rowOf(active);
        const pointed = get(pointer.atom);
        const pointerRow = pointed?.row.isConnected ? rowOf(pointed.row) : null;
        const selected = card.selection(get);
        // A user on the card's target itself already has its ring there; the trace would
        // paint over the one mark that says where they are.
        const onTarget = Boolean(
          selected && active && active === targetFor(selected.entry),
        );
        const marker = pointerRow ?? focusedRow;
        const { byKey } = get(railAtom);
        const entry = marker
          ? byKey.get(marker.key)
          : selected && !onTarget
            ? byKey.get(selected.entry.key)
            : undefined;
        // A drawing already marks this target on the page. When every item at the location
        // is a drawing comment, focusing its marker or thread needs no second target box.
        const drawingOnly =
          entry?.items.length &&
          entry.items.every(
            (item) =>
              item.kind === "comment" && item.thread && inkStands(get, item.thread),
          );
        // So does the thread the user is in, where the comment marks mark it: its words lit,
        // or its element's contour (annotations/comment-marks.js). A card whose thread
        // the user is in draws no box round its block. One the user stepped out of while
        // it stays open, into the floating panel or with a press on the block, keeps the
        // trace as its only mark, as does one on a thread the comment marks leave unmarked, such
        // as a resolved thread whose reply is still being written. A marker under the
        // pointer or the keyboard still traces its block, unless the comment marks light
        // the thread it opens (below).
        const currentLocation = currentLocationThreadId(get);
        const currentLocationShown =
          !marker &&
          entry &&
          marksFor(get, currentLocation).length > 0 &&
          threadReading(entry)?.items.some(
            (item) => item.thread.id === currentLocation,
          );
        const target = targetFor(entry) ?? null;
        // An entry about a part of a picture traces that part, not the picture
        // (features/annotation-inventory.js, `entryPart`).
        const part = entryPart(entry);
        // A Change entry under the pointer or focus outlines its whole change, every block
        // and its gap, in place of the trace round its first block (features/margin-bars.js), until
        // its card stands open over the change. A reading names its own change, as each of
        // two gaps beside one block does.
        const control = pointerRow ? pointed!.control : active;
        const reading = marker ? marginEntryReading(control) : null;
        const choice = closestAcross(control, ".lf-margin-reading-option")
          ? reading
          : null;
        // A control under the pointer or the keyboard that stands for a thread, its option
        // or a marker whose press opens it, has the comment marks light the thread's words
        // or bracket its element, as its row in Threads does (`marginThread`). An action
        // beside it stands for none, and the thread the user is in already wears its deeper
        // mark.
        const opened = reading?.kind === "comment" ? threadIdOf(reading) : null;
        const markerThread = opened === currentLocation ? null : opened;
        const pointedShown = marksFor(get, markerThread).length > 0;
        const changeItem = marker
          ? (choice?.items ?? entry?.items ?? []).find(
              (item) => item.act.kind === "change",
            )
          : null;
        const change =
          changeItem && !disclosedChange(changeItem)
            ? annotationInventory.changeFor(changeItem)
            : null;
        const marked = !(
          changeItem ||
          drawingOnly ||
          currentLocationShown ||
          pointedShown
        );
        // The trace of a thread's or a draft's control, or of the card a thread shows,
        // wears the comment's violet, as the marks of the thread and its draft do.
        const comment = marker
          ? reading?.kind === "comment" || reading?.kind === "draft"
          : Boolean(entry);
        return {
          target: marked ? (part?.element ?? target) : null,
          surface: marked ? (part?.surface ?? null) : null,
          comment: marked && comment,
          change,
        };
      }).pipe(Atom.withEquality(sameFields));
      // Whether a Change reading's item discloses its card, open (features/version.js).
      const disclosedChange = (item: Item | null | undefined) =>
        item?.act.kind === "change" && item.cardOpen === true;

      // A route to the card itself (`card`, records/thread/destination.js) opens it under either
      // choice of where threads open, as Back to the entry the user read it in does.
      function showPreview(
        entry: Entry,
        choice: ThreadChoice,
        threadItem: string | null = null,
        {
          origin = null,
          accompanies = false,
          card: asked = false,
          reader,
          scroll,
        }: Pick<
          Parameters<ShowPreview>[0],
          "origin" | "accompanies" | "reader" | "scroll"
        > & {
          card?: boolean;
        } = {},
      ) {
        if (
          isDesignModeActive() ||
          !windowHoldsCard() ||
          (threadsInPanel(readAtom) && !asked)
        )
          return null;
        const previous = card.intent();
        const markOwned = entryMarkOutlet(entry) !== null;
        // Read from the row's reading, not its nodes, so a card opened in the task of the
        // press that changed the row reads what the next draw will show.
        const faces = facesOf(entry);
        const hidden = !(faces && hangsFrom(entry, faces, accompanies).shown);
        const disclosed =
          !markOwned &&
          ((previous?.disclosed && previous.entryKey === entry.key) ||
            (hidden && openKey() !== entry.key));
        const positioned = card.show({
          entry,
          choice,
          threadItem,
          origin,
          accompanies,
          disclosed,
          reader,
          scroll,
          // A disclosed card unfolds the options to show the control it hangs from; a user
          // standing on the card's last opener is carried to it once the rail draws it.
          prepare: (carry) => {
            retirePreviewDisclosure(previous, entry.key);
            if (disclosed && openKey() !== entry.key)
              setOptionsOpen(entry, true, {
                preservePreview: true,
                focusOption: carry ? "thread" : null,
              });
            else if (!markOwned && hidden && carry) postLanding(entry.key, "thread");
          },
        });
        syncOpener();
        return positioned;
      }

      // A press on a marker puts away the card it already shows beside it, or opens the
      // thread there through the shared destination owner (records/thread/destination.js).
      // Where a card can stand under the user's current choice, `reader: "card"` opens the
      // card directly (so a page-embedded primary thread view such as Feed does not hijack a
      // press on a margin marker) while synchronously dismissing any standing primary
      // thread view and preserving last-resort fallback; otherwise the thread opens through
      // the panel route. A card the press opened registers its thread's landing, so a card
      // placed off screen is brought back and later fits keep it in view
      // (records/thread/reply-landing.js, `keepThreadLanding`). Only this press registers
      // it: a card a passage or a pointed row opens stays with its passage as the page
      // scrolls.
      // A marker may stand for its thread's part rather than by it: by what a widget gives
      // in place of a part it hasn't drawn (readings/anchor-resolution.js, `standsIn`). A press
      // on it asks for the part, so the thread opens by travel, which has the widget draw
      // the part (features/anchor-travel.js, `revealThread`) and lands where the thread then
      // stands.
      function togglePinned(entry: Entry, choice: ThreadChoice, button: Element) {
        const id = threadIdOf(choice);
        const subject = card.subjectNow();
        if (subject?.entry.key === entry.key && card.opener(readAtom) === button) {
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
        if (isDesignModeActive() || !windowHoldsCard() || threadsInPanel(readAtom)) {
          void openPageThread(id, { travel: false });
          return;
        }
        void openPageThread(id, { travel: false, reader: "card" }).then((target) => {
          const thread = target && card.thread();
          if (thread && isWithin(target, thread)) scrollThreadIntoView(thread, thread);
        });
      }

      // Closing the card hands a user who was in it on once the draw that closes it has
      // committed. A close aimed at the card itself, its Close or its Escape, hands them back
      // to the control their keys were on in its target (readings/keys-left.ts), else its Close
      // to the margin control it hangs from as the rail draws it, or to More where that draw
      // folds the control behind it (`"entry"`; margin-rail.js, `landing`); any other, a mode
      // or a rerender, lets them go onto the page beside `from`, or puts them on `onto`
      // (`"page"`; margin-card.js, `close`). A close inside an act that places the user
      // itself, as a press on a margin control does, is the card's `close` alone. The card's
      // step hands on a user the card doesn't hold too (`always`; `keyboardRung`).
      function closePreview(
        to: "entry" | "page" = "page",
        {
          always = false,
          from = focused(readAtom),
          onto = [],
        }: {
          always?: boolean;
          from?: Element | null | undefined;
          onto?: readonly (FocusDestination | null)[];
        } = {},
      ) {
        const held = always || isLocationWithin(readAtom, preview());
        const intent = retainUserIntent();
        // A row the rail hasn't drawn has no control to hand back to; a ThreadMark owns its
        // own button outside the rail, so a Close hands focus straight back to it.
        const opener = openerNow(readAtom);
        const back =
          to === "entry" && opener?.id && rowNamed(opener.entry) ? opener : null;
        const places =
          to === "entry" && opener?.outlet ? [markControl(null, opener.outlet)] : onto;
        Atom.batch(() => {
          card.close(
            held && !back
              ? { places: places.filter((place) => place !== null), from, intent }
              : null,
          );
          if (held && back?.id)
            postLanding(back.entry, "control", { intent, control: back.id });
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
        syncOpener();
      }

      // The card, which the user is either inside or standing at the entry of. It is
      // hoisted into the chrome while anchored to a target, so it counts as chrome for which
      // surface holds focus and as page-anchored for where the user lands.
      //
      // The card is one step, from inside it as from the entry it hangs from or the target
      // it accompanies: the press takes it down and leaves the user beside its target. Tab
      // goes on from there, so into a target's own controls, such as an ask's options,
      // with the card coming back beside them, and a walk resumes from that thread. A target
      // that takes focus and carries its widget's keys, as a table's row and a chart do, takes
      // the user back while it is in view, so those keys go on, a chart from the point the
      // thread is about, and so does the control in the target their keys were on, such as
      // an ask's option.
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
        const target = card.subjectNow()?.target;
        return isLocationWithin(readAtom, preview()) &&
          target?.isConnected &&
          target.checkVisibility()
          ? target
          : undefined;
      };
      // Whether the user is in the element carrying the key scope `name`, as the keyboard
      // reads where they are (dom/keyboard/key-location.ts).
      const userIn = (get: AtomRead, name: string) => locatedIn(get(keyLocation), name);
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
          const cluster = rowNamed(selected.entry.key)?.keyScope;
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
          title: "close thread card",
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
            const from = besideTarget();
            const keyed =
              from?.matches(`[tabindex][${KEY_SCOPE}]`) && seenRect(from, new Map())
                ? from
                : null;
            const part = card.subjectNow()?.anchor?.part;
            closePreview(unfoldedUnder() ? "entry" : "page", {
              always: true,
              from,
              onto: [
                keyed && part ? addressedFocus(keyed, part) : null,
                from ? keysLeft(read, from) : null,
                keyed,
              ],
            });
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
      const COMMANDS = {
        card: "margin.back",
        "margin-options": "margin.options.close",
      };
      const StepKeys = Component.provide(
        reportedKeys(
          "MarginStepKeys",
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
          ({ command }) =>
            TakeMarginStep.make({
              place: command === COMMANDS.card ? "card" : "margin-options",
            }),
        ),
        TakeMarginStep.toLayer(
          Effect.succeed(({ place }) => Effect.sync(() => steps[place](read)?.out())),
        ),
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
      // A contributed reading names its id only within its contribution, so a thread is
      // found among an entry's threads alone.
      // Whether a card can stand for the thread `key` names: on a window that holds cards,
      // out of Design mode, for a thread the page's inventory holds (features/
      // annotation-inventory.js), as it stands now rather than as the margin last drew it;
      // the reading asks it only of a thread no widget seats. The card keeps a thread it
      // holds a place for (`placeFor`) until the margin's pass moves that place on or closes
      // it (`decideCardTransition`), as when Resolve takes its thread from the inventory and
      // the card goes on to the next thread at its passage, and so keeps a resolved one it
      // holds for a reply, a draft or the user in it (replies.js, `standsOnPage`), while its
      // passage is drawn.
      // It takes a thread up only beside a drawn passage, and only an open one, so writing
      // in a resolved thread where Leaf placed it in the floating panel keeps it there. The
      // reading of where the open thread is drawn reads it through `get`
      // (records/thread/destination.js, `drawnAtom`).
      const standsCard = (get: AtomRead, key: string) => {
        if (!windowHoldsCardWith(get) || isDesignModeActive(get)) return false;
        // The card holding its place for the thread stands it as the inventory moves, until
        // the margin's pass decides where it goes (`followCard`), but only while its passage
        // is drawn: a revision that hides the passage, as in a tab it closes, leaves the
        // card nothing to stand beside, and the thread goes where the reading puts it.
        const held = card.placeFor(get) === key;
        const found = findThreadEntry(get(annotationInventory.atom).entries, key);
        if (!found) return held;
        // Whether its passage shows is geometry, read again as the margin's layout passes,
        // as a layout shows or hides the passage at a width.
        get(marginLaidOut);
        const by = held ? get(card.placedBy) : null;
        const target =
          by?.threadKey === key && by.target?.isConnected
            ? by.target
            : targetFor(found.entry);
        const passageDrawn = target !== null && visibleTargetParts(target).length > 0;
        if (held) return passageDrawn;
        const outlet = entryMarkOutlet(found.entry);
        if (outlet && !markControl(get, outlet)) return false;
        return !found.item.thread.resolved && passageDrawn;
      };
      const resolvedThreadId = (id: string) =>
        threadNamed(id, readAtom(threadStateAtom))?.id ?? id;
      const threadEntry = (id: string) =>
        findThreadEntry(pageInventory(), resolvedThreadId(id))?.entry;
      const shown = (control: Element | null | undefined) =>
        control?.checkVisibility() ? control : null;
      // The margin control standing for a thread, where the margin shows one.
      const shownEntryControl = (entry: Entry) => shown(openerControlNow(entry, true));
      function openInlineThread(
        id: string,
        {
          origin = null,
          unfold = true,
          card: asked = false,
          reader,
          scroll,
        }: Pick<Parameters<ShowPreview>[0], "origin" | "reader" | "scroll"> & {
          unfold?: boolean;
          card?: boolean;
        } = {},
      ) {
        const found = findThreadEntry(pageInventory(), resolvedThreadId(id));
        if (!found || isDesignModeActive()) return null;
        const { entry, choice, item } = found;
        if (
          !unfold &&
          !shownEntryControl(entry) &&
          !shown(rowNamed(entry.key)?.element)
        )
          return null;
        const positioned = showPreview(entry, choice, item.id, {
          origin,
          accompanies: !unfold,
          card: asked,
          reader,
          scroll,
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
      // control, and the mark and the marker are its way to the thread. A move from one
      // control to another in the block, by Tab, an arrow or the page's own script, arrives
      // nowhere new, so it opens no card, though an open one, or one still waiting for its
      // row, follows it.
      // The thread a margin entry stands for, the one its card shows first, or null.
      const entryThread = (node: Element | null) => {
        if (isWithin(node, preview()) && previewOpen()) {
          const selected = card.selection(readAtom);
          if (selected) return selected.threadKey;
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
        const reading = marginEntryReading(node);
        return reading?.kind === "comment" ? threadIdOf(reading) : null;
      };
      // Only a widget's own placement takes the thread's page position. The same card DOM
      // drawn in the margin or by a primary thread view leaves that position and its margin
      // preview available.
      const seatedOnPage = (id: string) => readAtom(outletThreadsAtom).has(id);
      // The innermost target holding the node whose threads the card would show. A thread is
      // about its anchor's target (header), reached from inside it up to `questionBound`
      // (records/current-target.js) and never from outside: after `q` the user is on the
      // question element, so the card shows a thread on the question but not one on its
      // options or a phrase in its heading. Treating a question as one target for its threads
      // is a possible refinement. It belongs where a thread's target is decided
      // (anchor-placement), so every reader keeps one definition, not in this or any other
      // single reader.
      // Read the page target represented by the node (records/current-target.js), so chrome that shows a page
      // target, such as a comment note, arrives at that target as its own content does.
      // A target with pointed threads or quoted passages (groupFor) has a row for each:
      // being inside a pointed row takes that thread, and being elsewhere on the
      // target takes the row the card already shows for it, else its own row, or a pointed
      // or quoting one where it has none. A passage cannot receive focus, so the card's
      // row is what keeps returning to the target from switching which passage it shows.
      // Subject identity comes from the inventory even where a widget owns its seat.
      const arrivedEntry = (get: AtomRead, node: Element) =>
        arrivalOf(get, node) && !isWithin(node, primaryOwner(get))
          ? pickThreadEntryForTarget(
              pageInventory(),
              threadIdsAt(get, node),
              previewOpen() ? (card.selection(get)?.entry.key ?? null) : null,
              seatedOnPage,
            )
          : null;
      // A folded cluster opens while the keyboard arrives at its target, as it does when
      // the keyboard arrives on its toggle: what the user is at offers its actions, and
      // a question's digits name them. It folds again when they move anywhere else but in the
      // cluster itself, where focus keeps it open (the fold beside margin-roving.js, `arriveAtCluster`).
      let currentLocationUnfolded: string | null = null;
      // The arrivals below are the keyboard's: the user's latest input was a key, not a
      // press (dom/focus.js, `pressLed`), since a press asks only for what it lands on. A Tab is
      // one, and so is any route a key began, or the runtime putting them back after one.
      const byKeyboard = () => !pressLed();
      // A row that waits out of sight on a phone (margin-layout.js, `pinWaits`) opens for
      // any route there, Next question's press included.
      function unfoldCurrentLocation(active: Element | null, cause: string) {
        const row = active && rowOf(active);
        if (row?.key === currentLocationUnfolded) {
          currentLocationUnfolded = null;
          return;
        }
        const state = {
          expandedKey: openKey(),
          expandedOwner: openOwner(),
        };
        const place =
          !row && (byKeyboard() || cause === "move")
            ? arrivalOf(readAtom, active)
            : null;
        const entry = place
          ? pageInventory().find(
              (candidate) =>
                readAtom(foldedAt(candidate.key)) &&
                canFold(candidate, state) &&
                isWithin(place, targetFor(candidate)) &&
                (byKeyboard() ||
                  rowNamed(candidate.key)?.element.hasAttribute("data-lf-waits")),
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
        // card the opening asks for, so a package's primary thread view doesn't take it.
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
          isDesignModeActive()
        )
          return;
        const entry = arrivedEntry(readAtom, node);
        if (entry) accompany(node, entry);
      }
      // A control a draw took away while it held focus, as a card's Edit gives way to the
      // rewrite it opens, is no place the user went: Firefox and WebKit leave it focused
      // without a word, and where the user went is read once focus lands, or as a drop a
      // task later (dom/focus.js, `onLocationChange`).
      //
      // A card holding the reply the user is writing stays wherever focus goes: Tab walks
      // the page without ending that writing (records/thread/replies.js, `replyIsEditing`),
      // and a box holding the user's words goes only on a key or press meant to put it away
      // (dom/press.js), as the comment box and the floating panel's field do. A press away,
      // Escape or its Close put it away.
      //
      // Focus that a press moved outside what the card's thread is on closes nothing here,
      // since the press itself says whether it was away from the card (`pressedAway`). Inside
      // it, as on an option in a commented section, only the place tells that the user went
      // on to another question.
      function followCurrentLocation(cause: string, left: Element | null) {
        const owed = awaitingRow !== null;
        awaitingRow = null;
        const active = focused(readAtom);
        unfoldCurrentLocation(active, cause);
        const selected = card.selection(readAtom);
        if (
          (cause === "press" && !isWithin(active, card.subjectNow()?.target ?? null)) ||
          !active ||
          active === document.body ||
          !active.isConnected ||
          renderedUnder(active, preview()) ||
          isDesignModeActive() ||
          (previewOpen() &&
            selected &&
            replyIsEditing(readAtom, selected.intent.threadKey))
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
        const entry = arrivedEntry(readAtom, active);
        if (!entry) {
          if (previewOpen() && !inChrome(active)) closePreview();
          return;
        }
        if (previewOpen() && selected?.entry.key === entry.key) return;
        const within = left && isWithin(left, targetFor(entry));
        const arrives = cause !== "return" && (owed || !within);
        if (byKeyboard() && (previewOpen() || arrives)) accompany(active, entry);
        else if (previewOpen()) closePreview();
      }
      // A press away from the card puts it away (dom/press.js, `onPressAway`).
      const pressedAway = (path: EventTarget[]) => {
        if (!previewOpen()) return false;
        // A pointer mode reinterprets a press on the page as a stroke or an interface
        // comment, so only a press inside the card retains its current location.
        const selected = card.selection(readAtom);
        const currentTargets =
          isDesignModeActive() || pointerModeStands(readAtom)
            ? [preview()]
            : [
                preview(),
                selected ? threadMarginEntry(selected.entry) : null,
                selected ? rowNamed(selected.entry.key)?.element : null,
                card.subjectNow()?.target,
              ];
        if (currentTargets.some((node) => node && path.includes(node))) return false;
        return !path.some(inRetainedContext);
      };

      const marginEntryChoices = (target: Element | null) =>
        clusterMarginEntries(marginEntryHost(target)?.element);
      // The conversation accompanying a page target while no Thread holds focus.
      // Core reads held identity first, including inside widget shadow roots.
      const accompaniedThreadHere = (get: AtomRead) => card.accompanied(get);
      // The id the rail draws a control under (margin-rail.js), from the key and owner its
      // contribution owner records: a contribution's by both, the rail's own by their keys,
      // a reading on the marker where the marker shows it.
      function drawnId(
        entry: Entry,
        { key, owner }: ReturnType<typeof contributionEntryRecord>,
      ) {
        if (!key) return null;
        if (owner) return controlId({ owner, key });
        if (key === "options") return MORE;
        if (key === "all-options") return SPILL;
        if (!key.startsWith("reading:")) return null;
        const faces = facesOf(entry);
        const primary = primaryReading(entry);
        return faces?.markerShown && primary && readingId(primary) === key
          ? MARKER
          : key;
      }

      // The margin's chrome: its thread card and its rail, which the document's root draws
      // (annotations/margin-chrome.js), with what follows the page's readings from it: the
      // card following its thread, and hiding the annotations.
      const drawnRail = createMarginRail({
        registry,
        rows: railRows,
        row: rowReading,
        landing: landingFor,
        asked: askedOnRail,
        // The margin puts the user on a contributed control by revealing the pin a hidden
        // annotation layer hides; a landing on a row its draw just made, which stays
        // unpainted until layout gives it a place, has the layout's pending pass run first.
        placeControl: (control, cause) => {
          const layout = marginLayoutNow();
          if (!layout?.posture(control.closest(".lf-margin-cluster"))) layout?.flush();
          return roving.focusForNavigation(control, cause);
        },
        rowsChanged: roving.sync,
        registration,
        follow,
        press: pressRow,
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
                holding &&
                marginLayoutNow()?.posture(holding.element) === "pin" &&
                target?.isConnected
              )
                focusDestination(target, "return");
              if (previewOpen()) closePreview();
              awaitingRow = null;
              optionsOpen.set(null);
            }
            roving.clearReveal();
            marginLayoutNow()?.rowsChanged();
          }

          // The card's place as the inventory changes: what decideCardTransition (margin-place.js)
          // decides from what the rail is about to draw, read before it draws it. Where it lands
          // the user on the control the card hangs from, the row that draws it does
          // (margin-rail.js, `landing`).
          function followCard() {
            const layout = marginLayoutNow();
            const room = windowHoldsCard();
            const prevIntent = card.intent();
            const nextInventory = pageInventory();
            if (!prevIntent || card.preparing()) {
              cardInventory.set(nextInventory);
              syncOpener();
              return;
            }
            const prevTarget =
              card.subjectNow()?.target ??
              layout?.row(prevIntent.entryKey)?.target ??
              null;
            const prevControl = openerNode(lastOpener);
            const prevPosture: FocusPosture = isLocationWithin(readAtom, preview())
              ? "in-card"
              : prevControl !== null && focused(readAtom) === prevControl
                ? "on-opener"
                : "elsewhere";
            const rowWithheld = (entry: Entry) => {
              const row = layout?.row(entry.key);
              return Boolean(row && layout?.standsWithheld(row.element));
            };
            // Whether the control the card would hang from for `entry` can hold it, as the
            // rail will draw the row.
            const checkControl = (
              entry: Entry,
              accompanies: boolean,
            ): { state: ControlState; changed: boolean } => {
              const outlet = entryMarkOutlet(entry);
              if (outlet) {
                const node = markControl(null, outlet);
                const changed =
                  lastOpener?.entry !== entry.key || lastOpener.outlet !== outlet;
                const ready = Boolean(node && (!accompanies || node.checkVisibility()));
                return { state: ready ? "ready" : "unavailable", changed };
              }
              const faces = facesOf(entry);
              if (!faces) return { state: "unavailable", changed: false };
              const { id, shown } = hangsFrom(entry, faces, accompanies);
              const withheld = rowWithheld(entry);
              if (id === null) return { state: "unavailable", changed: false };
              const folded =
                !shown && !withheld && openKey() !== entry.key && faces.moreShown;
              // A control the options fold away is drawn again as they open.
              const changed =
                folded || lastOpener?.entry !== entry.key || lastOpener.id !== id;
              return { state: folded ? "folded" : "ready", changed };
            };
            const liveTarget = prevTarget?.isConnected ? prevTarget : null;
            let postBatch: (() => void) | null = null;
            // Commit the inventory, the opening's choice and the card's place in one batch, so
            // `MarginCard` never observes a transient `null` across row moves or Resolve, and
            // no reading in between leaves a closing thread to the floating panel
            // (records/thread/destination.js, `drawnAtom`).
            Atom.batch(() => {
              cardInventory.set(nextInventory);
              const decision = decideCardTransition({
                prev: prevIntent,
                posture: prevPosture,
                inventory: nextInventory,
                targetThreadIds: liveTarget
                  ? threadIdsAt(readAtom, liveTarget, true)
                  : [],
                seated: readAtom(outletThreadsAtom),
                leave: (inCard, next) =>
                  leaveMargin(readAtom, prevIntent.threadKey, inCard, next),
                room,
                accompaniesOnMove: (entry) => {
                  if (entryMarkOutlet(entry))
                    return !threadMarginEntry(entry)?.checkVisibility();
                  const faces = facesOf(entry);
                  return (
                    rowWithheld(entry) ||
                    !(faces && hangsFrom(entry, faces, false).shown)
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
                // The thread closes in the same commit as the inventory; the card goes after.
                case "close":
                  release(prevIntent.threadKey);
                  postBatch = () =>
                    decision.landing === "target"
                      ? closePreview("page", { from: liveTarget ?? undefined })
                      : card.close();
                  return;
                case "stay":
                case "advance": {
                  const { entryKey, disclosed } = decision.intent;
                  card.setIntent(decision.intent, decision.landing === "card");
                  // The options folded over the card's thread open to show it.
                  if (disclosed && openKey() !== entryKey)
                    setOptionsOpen(
                      nextInventory.find(({ key }) => key === entryKey) ?? null,
                      true,
                      { preservePreview: true },
                    );
                  postBatch = () => {
                    if (decision.moved)
                      retirePreviewDisclosure(prevIntent, decision.intent.entryKey);
                    if (decision.kind === "advance" && decision.travels)
                      void openPageThread(decision.intent.threadKey);
                    if (decision.landing === "opener") {
                      const nextEntry = entryNamed(decision.intent.entryKey);
                      if (nextEntry && entryMarkOutlet(nextEntry)) {
                        const button = threadMarginEntry(nextEntry);
                        if (button) focusDestination(button, "return");
                      } else {
                        postLanding(decision.intent.entryKey, "thread");
                      }
                    }
                  };
                  return;
                }
              }
            });
            if (postBatch) (postBatch as () => void)();
            syncOpener();
          }

          // What the card's place follows: the inventory, the room the window leaves,
          // the seats, the threads and which options stand open, which change whether the
          // control the card hangs from shows.
          const cardFollows = Atom.make((get) => [
            get(annotationInventory.atom),
            windowHoldsCardWith(get),
            get(outletThreadsAtom),
            get(markedThreadsAtom),
            get(threadStateAtom),
            get(openOptions),
            get(foldedRowsAtom),
          ]);
          // One gesture can move the trace's source more than once: a close that clears it and
          // the focus it hands back that names the same target again. The trace paints what the
          // gesture ends on, once, in the frame that follows it. A target that is itself a part
          // a visual lists, as a contribution's on a diagram's node is, takes the surface the
          // visual lists for it (state/visual-parts.js).
          let traced: Omit<Trace, "change"> = {
            target: null,
            surface: null,
            comment: false,
          };
          let traceFrame = 0;
          const followTrace = ({ change, ...next }: Trace) => {
            outlineChange(change);
            if (sameFields(next, traced)) return;
            traced = next;
            traceFrame ||= nextRender(() => {
              traceFrame = 0;
              const { target, surface, comment } = traced;
              const part =
                target && !surface
                  ? visualAt(target, { unclaimed: false })?.part
                  : null;
              paintTrace(
                target,
                surface ?? (part?.element === target ? part.surface : target),
                comment,
              );
            });
          };
          yield* Effect.acquireRelease(
            Effect.sync(() => [
              registry.subscribe(cardFollows, followCard, { immediate: true }),
              registry.subscribe(annotationsHiddenAtom, annotationsHide),
              registry.subscribe(trace, followTrace, { immediate: true }),
              () => cancelRender(traceFrame),
            ]),
            (stops) => Effect.sync(() => stops.forEach((stop) => stop())),
          );
        }),
      );
      const chrome: MarginCardChrome = card.chrome(
        drawnRail.MarginRail,
        [roving.MarginKeys, StepKeys],
        follows,
      );

      // A widget's press of its `ThreadMark`, for the thread or draft the margin leaves to it.
      function pressMark(widgetId: string) {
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
      }
      // The margin's thread card, as the opening reads it (records/thread/destination.js,
      // `MarginCard`).
      const marginCard = {
        open: openInlineThread,
        focusTarget: card.focusTarget,
        accompanied: accompaniedThreadHere,
        stands: standsCard,
        standsFor: entryThread,
        openMark: (get: AtomRead) => {
          const shown = card.selection(get);
          return shown ? entryMarkOutlet(shown.entry) : null;
        },
        control: (id: string) => {
          const entry = threadEntry(id);
          return entry ? shownEntryControl(entry) : null;
        },
      };
      // Where the user is in the margin, for as long as the document's root
      // stands (margin-roving.js), what its card reports to the thread opening it can draw
      // (records/thread/destination.js, `supplyCard`), and its focus on one of its controls,
      // which travel lands by (features/anchor-travel.js, `supplyFocus`).
      const layer = Layer.mergeAll(
        roving.layer,
        // The page target this owner's chrome shows (records/current-target.js): a margin
        // cluster control's and the card's — its threads and its own controls.
        Layer.effectDiscard(
          registered(() =>
            declareSide((get, node) => {
              const projected = marginTargetAt(node);
              if (projected) return projected;
              if (isWithin(node, preview())) return card.subject(get)?.target ?? null;
              return null;
            }),
          ),
        ),
        Layer.effectDiscard(registered(() => supplyCard(marginCard))),
        Layer.effectDiscard(registered(() => supplyFocus(roving.focusForNavigation))),
      );
      // What the margin follows on a live page, for as long as its root stands: the margin's
      // layout, where the user is, presses away from the card and its options, the room, the
      // comment box and the reactions, and whether the user is in an editor a floating box
      // holds (floating.js).
      const unfolded = () => {
        const key = optionsOpen.peek();
        return key === null ? null : (rowNamed(key)?.element ?? null);
      };
      const following = Layer.mergeAll(
        Layer.effectDiscard(
          Effect.gen(function* () {
            // The thread card may cover a box floating on a new passage, and the user has
            // moved on from its thread to a comment.
            const floating = Atom.make((get) =>
              get(commentOfferAtom) ? null : (get(box.atom).on?.draft ?? null),
            );
            yield* registered(() =>
              registry.subscribe(floating, (draft) => {
                if (draft !== null) closeCard();
              }),
            );
            yield* registered(() =>
              registry.subscribe(marginReactions.atom, (raised) => {
                if (raised?.closing?.covered && raised.from)
                  returnToCovered(raised.target, raised.from);
              }),
            );
            yield* registered(() =>
              registry.subscribe(marginLaidOut, () => {
                accompanyShownRow();
                card.place();
              }),
            );
            // A drop is the change's own to put right: the margin follows where the user is.
            yield* registered(() =>
              onLocationChange((_node, cause, left) => {
                if (cause !== "drop") followCurrentLocation(cause, left);
              }),
            );
            // Ahead of the document, where a mode claims its presses before anyone else
            // hears them: whatever a press becomes, it is still the user's attention moving.
            // A press away from the card, or from the cluster whose options stand unfolded,
            // puts it away.
            yield* registered(() => onPressAway(pressedAway, () => closePreview()));
            yield* registered(() =>
              onMenuPressAway(
                (path) => {
                  const element = unfolded();
                  return (
                    element !== null &&
                    !path.includes(element) &&
                    !path.some(inRetainedContext) &&
                    // A tap on another change goes on to open that one.
                    (changeRow(path[0])?.key ?? element.dataset.lfMarginRow) ===
                      element.dataset.lfMarginRow
                  );
                },
                () => {
                  // A touch that only folds the row moves no focus, and a row holding the user
                  // keeps its unfolded seat (margin-layout.js, `letGo`).
                  if (unfolded()?.matches(":focus-within")) blurFocused();
                  setOptionsOpen(null, false);
                },
                () => {
                  const key = registry.get(optionsOpen.atom);
                  // Options an arrival opened are no menu the user raised.
                  return (
                    key !== null &&
                    key !== currentLocationUnfolded &&
                    !previewOpen() &&
                    registry.get(foldedAt(key))
                  );
                },
              ),
            );
          }),
        ),
        roving.watching,
        floatingEditorFollows,
      );
      const margin: MarginService = {
        closeCard,
        pressMark,
        marginEntryChoices,
        marginEntryContextContains,
        marginTargetAt,
        openChange,
        marginThread,
        visibleMarginEntries,
        marginEntryKind,
        activateMarginEntry,
        reactionsShown,
        releaseForMap: (entry) => {
          closeOtherOptions(entry);
          closePreview();
        },
        mapFocusTarget: (entry) => rowNamed(entry.key)?.marker ?? null,
        flushLayout: () => marginLayoutNow()?.flush(),
        placeComment,
      };
      return Layer.mergeAll(
        Layer.succeed(Margin, margin),
        Layer.succeed(MarginOverlay, { chrome, layer, following }),
      );
    }),
  );
}
