/* Every route to a thread, and the user's place in a thread as Leaf moves it: the
   thread half of anchor travel (anchor-travel.js), which makes these with its own
   steps and the thread opening below it (records/thread/destination.js), and runs no
   other navigation beside them.

   A route reads where the thread opens and where it is drawn from the opening, asks
   the reader that draws it to show it, records the opening as it commits to that
   reader, and lands the user there: the primary first where the reading puts the
   thread there by request; else the page's drawings, the seat with its Resolved
   disclosure opening for a resolved thread, then the card; else the primary as the
   last resort. A message part lands on its message there, or on the thread where the
   message has no row of its own (records/thread/focus.js, `threadFocusDestination`). A
   route the user's gesture starts is one navigation (anchor-travel.js, `navigations`),
   an Effect whose waits a newer navigation interrupts, ending an open under way in the
   primary.

   A route to the page alone (`reader: "page"`), Show on page's, skips the primary
   first and records the page's drawing it opens as a card asked for, so a window
   narrowing past cards later gives the thread to the primary; where the page shows the
   thread's place but no view of it, a route that travels lands on the place and the
   thread closes. A route to the primary alone (`reader: "primary"`) returns the user to
   a thread they had there, as a move Leaf makes into the primary carries them
   (`carry`), and keeps the thread there once the page could draw it. A route to a card (`reader: "card"`) returns the user to
   a thread they had read beside its passage, as Back to such an entry does
   (records/thread/address.js): it tries the page's drawing first regardless of the
   current choice, falling back to the primary as the last resort where the page cannot
   show it. A route to where a thread stands (`reader: "standing"`) takes the reader of
   the view that shows the thread: the primary where its view does, the page's
   (`"card"`) where a card or a widget's seat does, and none where nothing shows it,
   which then follows the choice. It reads that from the drawing of the thread itself,
   not of the part asked for, which may stand folded inside it; the route then goes as
   one to that reader does, revealing the part and recording the trip as every route
   does. A draft's return fills the box of the view the entry's return opened
   (records/history.js), so it doesn't move the thread to where the choice says once
   the entry's record has said where the user stands.

   A route that travels into the primary brings the thread's passage into view as well
   as the primary's view of it (`taken`): nearest, in the room the floating panel's view
   leaves (dom/geometry.js, `landingInsets`), and not at all where the passage already
   shows. Its departure counts as moving the page only where the passage is out of
   view. Without the landing, a thread in the panel stands apart from the words it is
   about, where comparable products scroll the document to a comment's place. A route
   that doesn't travel, as a press on the passage's words, moves the page only where the
   view now stands over the passage, as far as brings it clear, as a freshly opened card
   may scroll to open clear of its target (browser/AGENTS.md, "A box floating over the
   page grows inside the window"). Where what the thread is about is taller than the
   room there, its pin in sight is enough, and the page stays. A thread about an
   element an agent sent in a message has no drawing beside its subject: `showElement`
   opens that message and lands on the element there.

   A command retains its original intent through placement
   and returns its actual focus destination. A route that names no part lands where
   opening a thread does (records/thread/focus.js, `openingPart`), on a seat, a card or
   the primary alike: a Page Map row and Show on page, by a press in the reply and by a
   key on the thread.
   `travel: false` keeps the page under the gesture while revealing its destination;
   `history: false` arrives at an address the browser already navigated to, revealing
   its passage without adding another return stop.
   `scroll: false` also leaves every scroller where it stands, for a continuation into
   a box the user had scrolled away from.
   A native continuation (`focus: false`) returns its presented route under session
   availability even after Tab supersedes positioning; it never takes focus, and the
   original intent alone permits scrolling or another reveal gesture.
   Addressed part and focus are independent. Materializing a thread question asks
   for its message part without focus; a native editing continuation asks for the
   reply part without focus.
   A focused primary arrival uses page travel's ordinary arrival, which clears a
   surface covering the native reader before disclosure, focus and placement. A
   travelling arrival captures its return place before it releases held content,
   changes layout or records the opening, since the views drawing the thread change
   as it does. It commits that place only after the destination is reached.

   Passive moves follow the opening's reading as the readers change under it (`carry`,
   `seatWork`), as on a window crossing the card breakpoint, a seat a widget comes to
   draw, or a revision that hides the passage an open card stands at or takes away the
   seat a thread was drawn in. Each lands a user who stood in the thread, or whom a draw
   dropped from it, on the same part where it is drawn now, moving no scroller and adding
   no Back step, and the latest move supersedes one still waiting on its view. A move
   that opens the thread where it stands now records the opening, which changes the
   reading under the move, so its route runs on in travel's scope and lands on its own
   intent (`outlive`). A navigation to the thread under way lands the user itself
   (`travellingTo`). */
import {
  Atom,
  AtomRegistry,
  Effect,
  Equal,
  Exit,
  Fiber,
  Option,
  Scope,
  Stream,
} from "/vendor/effect-ui.js";
import { type AtomRead, firstReading, readAtom } from "../base/state-atom.js";
import { registered } from "../lib/effect-helpers.js";
import { closestAcross, renderedUnder } from "../lib/shadow-tree.js";
import { focusDestination, focused } from "../dom/focus.js";
import { holdCurrentLocation } from "../dom/focus-holds.js";
import { focusedBy, focusKey, type FocusKey } from "../records/carry.js";
import { drawn as drawnNode } from "../dom/focus-targets.js";
import { presented } from "../dom/geometry.js";
import type { PageModesService } from "../dom/page-modes.js";
import { restrictUserIntent, retainUserIntent } from "../dom/user-intent.js";
import { reveal } from "../dom/widget-elements.js";
import { GO_TO_OPEN, type KeyScope } from "../dom/keyboard/key-reading.js";
import { sayRan } from "../dom/keyboard/key-scopes.js";
import { declareKeys } from "../dom/keyboard/outside-keys.js";
import { alreadyShown } from "../readings/landing-scroll.js";
import { threadRunsPast } from "../records/thread/placement.js";
import { awaitsDrawing } from "../readings/anchor-resolution.js";
import { elementById } from "../readings/passages.js";
import { registerDraftHost } from "../records/draft-editors.js";
import { replyContext, rewriteContext, threadDraft } from "../records/drafts.js";
import { prepareNavigationStep } from "../records/history.js";
import { openingPart, threadIn } from "../records/thread/focus.js";
import { chooseThreadsInPanel } from "../records/thread/threads-in-panel.js";
import { showHeld } from "../records/thread/held-news.js";
import { openMessageEditIn } from "../records/thread/message-edit.js";
import { seatedThreadsAtom, type SeatOffer } from "../records/thread/outlets.js";
import {
  replyControlDestination,
  replyIsEditing,
  replyThreadKey,
} from "../records/thread/replies.js";
import { drawnThreadId, THREAD } from "../records/thread/selectors.js";
import { draftThread, threadNamed, threadStateAtom } from "../records/thread/state.js";
import { surfaceFocusTarget } from "../records/thread/surfaces.js";
import { deleted, editable, threadKey } from "../state/thread/model.js";
import type { Arrive, NavigationStep } from "../dom/arrival-plan.js";
import type { UserIntent } from "../dom/user-intent.js";
import type { FocusDestination } from "../dom/focus-targets.js";
import {
  drawnNow,
  handOn,
  marginCardNow,
  openingMoves,
  primaryNow,
  primaryTakes,
  record,
  release,
} from "../records/thread/destination.js";
import type {
  createThreadDestinations,
  MarginCard,
  OpeningReading,
  OpenThread,
  OpenThreadOptions,
  ThreadCardOpen,
  ThreadDrawn,
  ThreadPart,
  ThreadReader,
} from "../records/thread/destination.js";

type ThreadRecord = NonNullable<ReturnType<typeof threadNamed>>;
type Opening = ReturnType<typeof createThreadDestinations>;
type Route<A> = Effect.Effect<A, never, AtomRegistry.AtomRegistry>;
/** A navigation the user's gesture started (anchor-travel.js, `navigations`): its
 *  intent, which a newer navigation or newer input ends, and the run of its route, which
 *  resolves with `superseded` once a newer navigation has interrupted it. */
export type Navigation = {
  readonly intent: UserIntent;
  readonly run: <A>(route: Route<A>, superseded: A) => Promise<A>;
};
/** Anchor travel's steps a route takes inside its own navigation, and the scope travel
 *  stands in, which a passive move's route outlives the move in (`outlive`). */
export type TravelSteps = {
  modes: PageModesService;
  navigate: (retained: UserIntent, thread: string | null) => Navigation;
  travellingTo: (id?: string) => boolean;
  arrive: (...step: Parameters<Arrive>) => Effect.Effect<boolean>;
  scrollToThread: (
    id: string,
    options: {
      part?: ThreadPart;
      focus?: boolean;
      // Draws what the thread is read in, as its card, once its place is revealed;
      // `false` ends the travel there.
      present?: Effect.Effect<boolean> | null;
      intent: UserIntent;
      departure: NavigationStep | null;
      block?: "center" | "nearest";
      drawn?: boolean;
    },
  ) => Effect.Effect<boolean>;
  revealThread: (id: string, intent: UserIntent) => Effect.Effect<boolean>;
  scope: Scope.Scope;
};

export function createThreadRoutes(
  opening: Opening,
  {
    modes,
    navigate,
    travellingTo,
    arrive,
    scrollToThread,
    revealThread,
    scope,
  }: TravelSteps,
) {
  // The id a route to `name`, any name of a thread, travels to.
  const threadId = (name: string) =>
    threadNamed(name, readAtom(threadStateAtom))?.id ?? name;

  // What `onPage` returns where nothing on the page shows the thread.
  const DECLINED = Symbol("declined");

  // A route the user's gesture starts is a navigation of its own (`navigate`), which a
  // newer one supersedes.
  const openPageThread: OpenThread = (id, options = {}) => {
    const { intent: retained = retainUserIntent() } = options;
    if (!retained()) return Promise.resolve(null);
    const navigation = navigate(retained, threadId(id));
    return navigation.run(openIn(navigation.intent, id, options), null);
  };
  // A route under `intent`, a navigation's, as `showElement`'s opening of the message it
  // shows is.
  const openIn = (
    intent: UserIntent,
    id: string,
    { reader = null, ...options }: OpenThreadOptions = {},
  ) =>
    Effect.suspend(() => {
      if (!intent()) return Effect.succeed(null);
      // A route to a thread placement has yet to read, as one a send started in this
      // task, has it placed first, where the page stands (anchor-placement.js).
      opening.placeFirst(id);
      const asked = reader === "standing" ? opening.standingReader(id) : reader;
      return route(id, { ...options, intent, reader: asked });
    });
  // Waits on `work`, which interrupting the route the wait stands in stops (the header).
  const waiting = <A>(work: PromiseLike<A>) => Effect.promise(() => work);
  const route = (
    id: string,
    {
      part = null,
      focus = true,
      travel = true,
      history = true,
      scroll = true,
      intent = retainUserIntent(),
      origin = null,
      reader = null,
      replyControl = null,
    }: OpenThreadOptions & {
      reader?: ThreadReader;
      // The control of the drawing's reply that takes focus in place of its box.
      replyControl?: ReturnType<typeof replyControlDestination>;
    } = {},
  ): Route<Element | null> => {
    let opened: ThreadCardOpen = null;
    return Effect.gen(function* () {
      if (!intent()) return null;
      part ??= openingPart();
      const seatedPart = part;
      // The page's drawing of the thread in the outlet a widget seats it in, as it stands.
      const seated = () => surfaceFocusTarget(readAtom, id, { part: seatedPart });
      const focusIn = <T extends FocusDestination>(landed: T) =>
        (replyControl &&
          landed instanceof Element &&
          replyControl(closestAcross(landed, THREAD))) ||
        landed;
      const page = reader === "page";
      const card = reader === "card";
      // A navigation step moves the page, so a destination that may move no scroller takes none.
      const navigationStep = travel && scroll;
      // The return place, read before any reader is asked (the header).
      const departure = navigationStep && history ? prepareNavigationStep() : null;
      const standing = primaryNow();
      const selected = standing?.owner.isConnected ? standing : null;
      const thread = threadNamed(id, readAtom(threadStateAtom));
      const primary = selected && thread ? { selected, thread } : null;
      if (selected && !primary) return null;
      // The reader the page's drawing records (the header): a route to the page alone
      // that the page draws asks for the page's drawing, as one to a card does, so a
      // window narrowing past cards gives the thread to the primary as Leaf's placement.
      const pageReader: ThreadReader = page ? "card" : reader;
      // A seat a widget draws the thread in holds it as long as the widget draws it, and
      // has no close of its own, so the opening ends once the route has moved the thread
      // there (`release`): a seat that later stops drawing it, once the user has moved on,
      // gives it to no other view (the header).
      const movedToSeat = () => {
        handOn();
        if (thread && drawnNow()?.at === "seat") release(thread.key);
      };
      // Whether the thread is on a part its widget hasn't drawn, or has drawn where the
      // page doesn't show it, as in a file the user closed or a line a diff's search
      // hides, so travel has the widget show the part (`onPage`, `inPrimary`).
      const partUndrawn = () => {
        const anchor = threadNamed(id, readAtom(threadStateAtom))?.anchor;
        const placement = opening.placedAt(readAtom, id);
        return Boolean(
          placement &&
          (anchor?.datum || anchor?.part) &&
          (awaitsDrawing(anchor, placement) || !opening.placeDrawn(readAtom, id)),
        );
      };
      // The registered primary reader, which the opening now puts the thread in: the
      // route records it, so the primary draws it, and lands the user there. The open
      // ends once the route ends, as a newer navigation interrupting it does, or once
      // the reader gives up its place, which ends the route's waits on it too.
      const inPrimary = ({ selected, thread }: NonNullable<typeof primary>) =>
        Effect.scoped(
          Effect.gen(function* () {
            const signal = AbortSignal.any([
              yield* Effect.abortSignal,
              selected.released,
            ]);
            // The reader giving up its place, heard only while a wait stands on it.
            const released = Effect.callback<void>((resume) => {
              const done = () => resume(Effect.void);
              if (selected.released.aborted) return done();
              selected.released.addEventListener("abort", done, { once: true });
              return Effect.sync(() =>
                selected.released.removeEventListener("abort", done),
              );
            });
            const whileAttached = <T>(work: Effect.Effect<T>) =>
              Effect.raceFirst(work, released.pipe(Effect.as(undefined)));
            // The reading still puts the thread in this primary: one it moved to the page
            // while the primary opened it lands no one here (`carry`).
            const mayPresent = () => {
              const now = drawnNow();
              return (
                !selected.released.aborted &&
                primaryNow() === selected &&
                selected.owner.isConnected &&
                now?.key === thread.key &&
                now.at === "primary" &&
                (focus === false ? intent.available() : intent())
              );
            };
            const request = { ...opening.addressedPart(thread, id, part), signal };
            const arriving = restrictUserIntent(intent, mayPresent);
            // A route superseded before it reaches the primary records and asks nothing.
            if (
              selected.released.aborted ||
              !(focus === false ? intent.available() : intent())
            )
              return null;
            record(id, reader);
            const result = selected.open(thread.key, request);
            // A route that travels brings the passage into view after the reader's view
            // (below); the widget starts drawing its part in the gesture's own task, as on
            // the page (`onPage`), so a search that hid it gives way to this gesture rather
            // than to a wait after it. A thread Leaf placed in the primary has its part drawn
            // only after the user lands in the reader's view, since the page drawing it
            // sooner would take the thread from the primary (`drawnAtom`).
            if (navigationStep && !drawnNow()?.placed && partUndrawn())
              yield* revealThread(id, intent).pipe(
                Effect.ignoreCause({
                  log: "Unhandled",
                  message: "Drawing a thread's part failed",
                }),
                Effect.forkIn(scope, { startImmediately: true }),
              );
            // The reader takes the thread: its layout, then its drawing of it.
            if (result && typeof result === "object" && "then" in result)
              yield* whileAttached(waiting(result));
            if (!mayPresent()) return null;
            const destination = selected.reader.destination(thread, request);
            if (destination === null) return null;
            if (
              !(destination instanceof Element) ||
              !destination.isConnected ||
              !renderedUnder(destination, selected.owner) ||
              !selected.reader.ownsDestination(destination)
            )
              throw new TypeError(
                "A Thread destination must be a retained part of its registered presentation",
              );
            if (focus === false) {
              yield* whileAttached(waiting(reveal(destination, intent).ready));
              return mayPresent() ? destination : null;
            }
            // The user lands in the reader's view at once. The page then brings the
            // thread's passage into view, as travel to its card does
            // (features/anchor-travel.js, `scrollToThread`): after a route that travels,
            // wherever the passage is, the widget holding it drawing it; after one that
            // doesn't, as a press on the passage, only where the page draws it, so a
            // passage the view opened over comes clear of it. Focus stays in the view (the
            // header). The route's departure is planned on the view, a Back step where the
            // user lands in a thread they weren't in (records/history.js,
            // `prepareNavigationStep`), and planned again by where the passage's landing
            // puts the passage. It commits once the last landing is reached, so a thread
            // with no passage on the page, one about the whole page or one whose passage a
            // revision removed, is a step as well.
            departure?.plan(destination);
            const reached = yield* whileAttached(
              arrive(
                () => {
                  const current = selected.reader.destination(thread, request);
                  return (
                    current && {
                      where: current,
                      focus: focusIn(current),
                      scroll: navigationStep ? [{ at: current, block: "nearest" }] : [],
                    }
                  );
                },
                { intent: arriving },
              ),
            );
            if (!reached) return null;
            const pin = navigationStep ? null : marginCardNow()?.control(thread.id);
            const pinHolds = pin && alreadyShown(pin) && threadRunsPast(thread.id);
            if (
              thread.anchor &&
              (navigationStep ||
                (scroll && opening.placeDrawn(readAtom, thread.id) && !pinHolds))
            )
              yield* whileAttached(
                scrollToThread(thread.id, {
                  part: null,
                  focus: false,
                  intent: arriving,
                  departure,
                  block: "nearest",
                  drawn: !navigationStep,
                }),
              );
            if (!mayPresent()) return null;
            departure?.commit();
            return selected.reader.destination(thread, request);
          }),
        );
      // The page's own drawings of the thread: its outlet or seat, a preview. Its
      // arrival lands there, never on the primary's view (`threadFocusTarget`'s `page`).
      const onPage = Effect.gen(function* () {
        const preview = marginCardNow();
        const mayPresent = () => (focus === false ? intent.available() : intent());
        const openCard = (margin: MarginCard) =>
          intent.handoff(() => {
            opened = margin.open(id, { origin, card, reader: pageReader });
          });
        // A thread on a part its widget hasn't drawn, or has drawn where the page doesn't
        // show it, as in a file the user closed, moves there or gains a seat beside it
        // once the widget shows the part, so travel has the widget show it before
        // choosing which of the page's drawings shows the thread
        // (readings/anchor-resolution.js, `awaitsDrawing`).
        if (navigationStep && partUndrawn() && !(yield* revealThread(id, intent)))
          return null;
        if (!mayPresent()) return null;
        // A route to a message is an arrival at it, so a seat holding it back shows it,
        // which it draws in the flush this starts.
        if (part === "message") showHeld(id);
        // The route into the seat, once the opening names it there.
        const inSeat = (surface: Element | null) =>
          Effect.gen(function* () {
            if (navigationStep) {
              // Travel lands on the thread's place, so a disclosure holding the drawing
              // closed there, as a seat's Resolved disclosure holds a resolved thread,
              // opens first.
              if (surface) yield* waiting(reveal(surface, intent).ready);
              if (!mayPresent()) return null;
              if (!(yield* scrollToThread(id, { part, focus, intent, departure })))
                return null;
            } else if (focus === false) {
              if (scroll) yield* waiting(reveal(seated(), intent).ready);
              if (!mayPresent()) return null;
            } else if (
              !(yield* arrive(
                () => {
                  const current = seated();
                  return (
                    current && {
                      where: current,
                      focus: focusIn(current),
                      scroll: scroll ? [{ at: current, block: "nearest" }] : [],
                    }
                  );
                },
                { intent },
              ))
            )
              return null;
            movedToSeat();
            return seated();
          });
        const openSurface = Effect.suspend(
          (): Route<Element | null | typeof DECLINED> => {
            // A passive continuation keeps the reader's chosen file, tab or disclosure.
            // Its hidden outlet cannot be the route without revealing that subject again.
            const surface = seated();
            if (!scroll && (!surface || !presented(surface)))
              return Effect.succeed(DECLINED);
            record(id, pageReader);
            return inSeat(surface);
          },
        );
        // A seat placement gives the thread draws it in a task after the reading that
        // gives it, as after the send that started it (`seatDraws`). The route waits only
        // then, so a route to a card opens it in the gesture's own task, as every route
        // to a reader that can draw the thread at once does.
        if (seatUndrawn(readAtom, thread?.id ?? id, "thread")) {
          yield* seatDraws(thread?.id ?? id, "thread");
          if (!mayPresent()) return null;
        }
        if (seated()) return yield* openSurface;
        // The card shows the thread the opening puts in it, which it records as it opens
        // (`preview.open`).
        // A card stands beside its passage while the passage is drawn
        // (`commentAttachment`), and a card with nowhere to stand never places. A
        // navigation step whose target sits in an inactive tab or closed disclosure
        // reveals the passage before opening the card so placement runs once against the
        // drawn target, after departure is planned. A thread opened where the user is
        // reveals it here, opening the tab or disclosure that holds it, unless the caller
        // keeps every scroller still, since a tab switch scrolls its strip. A passage that
        // stays hidden leaves the thread to the primary reader.
        if (
          preview &&
          navigationStep &&
          opening.threadTarget(readAtom, id) &&
          !opening.placeDrawn(readAtom, id)
        ) {
          const arrived = yield* scrollToThread(id, {
            part,
            focus,
            intent,
            departure,
            present: Effect.suspend(() => {
              openCard(preview);
              return opened ? Effect.as(opened.presented, true) : Effect.succeed(false);
            }),
          });
          if (!opened) return mayPresent() ? DECLINED : null;
          if (!arrived) return null;
          handOn();
          return opening.threadFocusTarget(id, { part, page: true });
        }
        const place =
          preview && !navigationStep ? opening.threadTarget(readAtom, id) : null;
        if (place && scroll && !opening.placeDrawn(readAtom, id)) {
          yield* waiting(reveal(place, intent).ready);
          if (!mayPresent()) return null;
        }
        if (preview && (!place || opening.placeDrawn(readAtom, id))) openCard(preview);
        if (opened) {
          if (navigationStep) {
            if (
              !(yield* scrollToThread(id, {
                part,
                focus,
                present: Effect.as(opened.presented, true),
                intent,
                departure,
              }))
            )
              return null;
          } else {
            // The primary's view of the thread a route to the page alone moves stands
            // until the user has left it (`handedOn`), so focus moves to the
            // page's drawing before that view goes, and the panel keeps the thread where
            // the card cannot place.
            if (!(yield* opened.presented) || !mayPresent()) return null;
            if (
              focus !== false &&
              !(yield* arrive(
                () => {
                  const current = opening.threadFocusTarget(id, { part, page: true });
                  return (
                    current && {
                      where: current,
                      focus: focusIn(current),
                      scroll: scroll ? [{ at: current, block: "nearest" }] : [],
                    }
                  );
                },
                { intent },
              ))
            )
              return null;
          }
          handOn();
          return opening.threadFocusTarget(id, { part, page: true });
        }
        return DECLINED;
      });

      if (reader === "primary") return primary ? yield* inPrimary(primary) : null;
      // The primary is asked first where it takes the thread by its own choice, or
      // already draws it, as Resume writing or a walk to a question in it finds it
      // (`record`). A route to the page alone or to a card skips it.
      const now = drawnNow();
      const first =
        primary &&
        !page &&
        !card &&
        (primaryTakes(readAtom, primary.thread.key) ||
          (now?.key === primary.thread.key && now.at === "primary"))
          ? yield* inPrimary(primary)
          : DECLINED;
      if (first !== DECLINED) return first;
      const shown = yield* onPage;
      // A route to the page alone (`reader: "page"`), as Show on page is, draws the
      // thread on the page; once the user has landed there, the primary's view of it goes
      // (`handOn`), handing on the reply being written there.
      // Where the page shows the thread's place but draws no view of it, as a phone-width
      // window does (margin-projection.js), a route that travels brings that
      // place into view and lands on the margin control standing for the thread, whose
      // focus traces the place (`trace`) after a pointer's press as after a
      // key's, and from which a tap or Enter opens the thread again; with no margin, on
      // the place itself, its current target. The thread then closes, keeping a reply's
      // words as a close does (`release`), so a window widening later opens no card for
      // it. Bringing the place into view can draw a view of the thread there after all,
      // as a widget's seat does once the file holding its line loads, replacing the
      // control that stood for it: the route lands in that seat, as on a wide window, at
      // every width.
      if (page) {
        if (shown && shown !== DECLINED) return shown;
        if (!shown || !navigationStep || !opening.placeDrawn(readAtom, id)) return null;
        const control = focus ? (marginCardNow()?.control(id) ?? null) : null;
        const arrived = yield* scrollToThread(id, {
          part: null,
          focus: focus && !control,
          intent,
          departure,
        });
        if (!arrived) return null;
        if (focus && seated()) {
          record(id, pageReader);
          const landed = yield* arrive(
            () => {
              const current = seated();
              return (
                current && {
                  where: current,
                  focus: current,
                  scroll: [{ at: current, block: "nearest" }],
                }
              );
            },
            { intent },
          );
          if (!landed) return null;
          movedToSeat();
          return seated();
        }
        if (!control) {
          if (thread) release(thread.key);
          return opening.threadTarget(readAtom, id);
        }
        intent.handoff(() => {
          focusDestination(control, "move");
          if (thread) release(thread.key);
        });
        return control;
      }
      if (shown !== DECLINED) return shown;
      // Nothing on the page shows the thread, so the primary takes it as the last resort,
      // which the opening records as Leaf's placement there (`drawnAtom`).
      return primary ? yield* inPrimary(primary) : null;
    }).pipe(
      Effect.onExit((exit) =>
        Exit.isSuccess(exit) && exit.value
          ? Effect.void
          : Effect.forkIn(
              Effect.suspend(() => finishMove(id, opened)),
              scope,
              { startImmediately: true },
            ),
      ),
    );
  };

  // Where the user stands on a thread, or stood in a place a draw took away
  // (`holdCurrentLocation`): in its reply box, on Send among its controls, which names
  // the reply even once a draw has taken it out of the box; on a drawing of it, or on a
  // margin entry standing for it, which is the thread's as the card it opens is; or
  // elsewhere, writing its reply (`replyIsEditing`).
  type UserOn =
    | {
        part: "reply";
        node: Element;
        control: ReturnType<typeof replyControlDestination>;
      }
    | { part: "thread"; node: Element; key: FocusKey | null }
    | { part: "writing" };
  type Standing = Exclude<UserOn, { part: "writing" }>;
  // Whether `name`, any name of a thread, its id before or after the log's answer
  // included, names the thread keyed `key`.
  const namesKey = (name: string | null | undefined, key: string) =>
    name != null && threadNamed(name, readAtom(threadStateAtom))?.key === key;
  const drawsThread = (node: Element, key: string) =>
    namesKey(drawnThreadId(threadIn(node)), key);
  const userOn = ({ key }: { key: string }): UserOn | null => {
    const node = holdCurrentLocation()?.node ?? null;
    if (node && replyThreadKey(node) === key)
      return { part: "reply", node, control: replyControlDestination(node) };
    if (
      node &&
      (drawsThread(node, key) || namesKey(marginCardNow()?.standsFor(node), key))
    )
      return { part: "thread", node, key: focusKey(node) };
    return replyIsEditing(readAtom, key) ? { part: "writing" } : null;
  };
  // A passive move's route is no navigation: no newer one supersedes it. One that opens
  // the thread records the opening, which changes the reading under the move that
  // started it, so it runs on in travel's scope rather than the move's: the next reading
  // ends only the move's waits, and the route lands the user on its own intent.
  const outlive = <A>(work: Route<A>) =>
    Effect.flatMap(Effect.forkIn(work, scope, { startImmediately: true }), Fiber.join);
  // A seat taking a thread draws it in a later task than the reading that gives it:
  // whether a seat takes the thread `id` and hasn't drawn it (`seatUndrawn`), and the
  // wait while that holds (`seatDraws`).
  const seatUndrawn = (get: AtomRead, id: string, part: Standing["part"]) =>
    get(seatedThreadsAtom).has(id) && surfaceFocusTarget(get, id, { part }) === null;
  const seatDraws = (id: string, part: Standing["part"]) =>
    firstReading((get) => (seatUndrawn(get, id, part) ? null : true));
  // Where in the drawing of the thread `landed` stands in a user who stood on a message
  // or a control of it goes back to: the same place, by the key history names it by
  // (records/carry.js), else the thread.
  const samePlace = (on: Standing, landed: Element | null) =>
    on.part === "thread" && on.key?.thread && landed
      ? focusedBy(on.key, () => closestAcross(landed, THREAD))
      : null;
  // After a route that landed them on the thread, the user goes back to that place.
  const backInPlace = (on: Standing, landed: Element | null, intent: UserIntent) => {
    const at = samePlace(on, landed);
    if (at && at !== focused(readAtom))
      intent.handoff(() =>
        focusDestination(at, "return", {
          caret: (on.part === "thread" && on.key?.caret) || null,
        }),
      );
  };
  // Where in the page's drawing of the thread the user goes on: on the counterpart of the
  // control they stood on (replies.js, `replyControlDestination`; `samePlace`), else the
  // box or the thread.
  const placeOnPage = (id: string, on: Standing) => {
    const part = opening.threadFocusTarget(id, { part: on.part, page: true });
    const thread =
      on.part === "reply" && on.control && part ? closestAcross(part, THREAD) : null;
    return (
      (thread && on.part === "reply" && on.control?.(thread)) ||
      samePlace(on, part) ||
      part
    );
  };
  // The user lands there (`placeOnPage`), brought into view where `shows`: a change of
  // the reading that moves no one, as the log's answer naming the thread, ends the move
  // but leaves this landing to its own intent.
  const landIn = (
    id: string,
    on: Standing,
    shows: boolean,
    intent: ReturnType<typeof retainUserIntent>,
  ) =>
    outlive(
      arrive(
        () => {
          const at = placeOnPage(id, on);
          return (
            at && {
              where: at,
              focus: at,
              scroll: shows ? [{ at, block: "nearest" as const }] : [],
            }
          );
        },
        { intent },
      ),
    );
  // Ends a move of the open thread to the page whose landing was cut short, once the page
  // has drawn it: a user still in the primary's view goes on in the page's drawing where
  // they stood, moving no scroller, since the input that ended the landing is no reason to
  // leave the thread in both or the user on nothing. A newer navigation lands them
  // itself. A thread the page never comes to draw stays in the primary's view.
  const finishMove = (name: string, opened: ThreadCardOpen) =>
    Effect.gen(function* () {
      const drawn = drawnNow();
      if (!drawn || !namesKey(name, drawn.key) || drawn.at === "primary") return;
      if (drawn.at === "seat") yield* seatDraws(drawn.id, "thread");
      else if (!opened || !(yield* opened.presented)) return;
      if (drawnNow() !== drawn) return;
      const on = userOn(drawn);
      if (
        on &&
        on.part !== "writing" &&
        !travellingTo() &&
        renderedUnder(on.node, primaryNow()?.owner)
      ) {
        const at = placeOnPage(drawn.id, on);
        const caret = (on.part === "thread" && on.key?.caret) || null;
        if (at) focusDestination(at, "return", { caret });
      }
      handOn();
      // The seat holds the thread from here, as a route into one leaves it (`movedToSeat`).
      if (drawn.at === "seat") release(drawn.key);
    });
  // Leaf moving the open thread into or out of the primary, or from the margin's card
  // into a seat, as a window crossing the card breakpoint, a thread reopened or a seat a
  // widget comes to draw does (the header), moves no one. The view the reading now puts
  // the thread in draws it: the primary by itself, the card at the place the margin
  // gives it (`preview.open`), a seat once it draws it. A user who stood in the thread
  // or on a margin entry standing for it, or whom a draw dropped from it, then lands on
  // the same part there (`landIn`), its reply box with the editor's words, caret and
  // undo history (records/editor-sessions.js) or the thread, and every scroller stays
  // still, but for a seat taking the thread from a card, which comes into view; only
  // then does the primary's view of a thread moved to the page go (`handedOn`). A route
  // moves the thread itself, as it records a new opening, and lands the user there; this
  // follows a reading that moves under the same opening, the latest move winning over
  // one still waiting on its view.
  const carry = (drawn: ThreadDrawn, from: ThreadDrawn["at"] | null) =>
    Effect.gen(function* () {
      const user = userOn(drawn);
      const on = user && user.part !== "writing" ? user : null;
      const intent = retainUserIntent();
      if (drawn.at === "primary") {
        // The primary is asked for the message the user stood in, where they stood in
        // one; and a reader taking another's place, as a package's takes the floating
        // panel's, is asked to show the thread though the user stood nowhere in it.
        const message =
          on?.part === "thread" && on.key?.on === "message"
            ? (threadNamed(drawn.id, readAtom(threadStateAtom))?.msgs.find(
                (item) => item.key === on.key?.message,
              )?.id ?? null)
            : null;
        // The primary already draws the thread, so its route records nothing and is the
        // move's own: the next reading interrupts it, ending its open in the reader.
        if (on || from === "primary") {
          const landed = yield* route(message ?? drawn.id, {
            part: message ? "message" : (on?.part ?? "thread"),
            focus: on !== null,
            travel: false,
            scroll: false,
            intent,
            reader: "primary",
          });
          if (on) backInPlace(on, landed, intent);
        }
        return;
      }
      const opened =
        (drawn.at === "card" &&
          marginCardNow()?.open(drawn.id, { origin: null, card: true })) ||
        null;
      if (on) {
        if (drawn.at === "seat") yield* seatDraws(drawn.id, on.part);
        else if (!opened || !(yield* opened.presented)) return;
        // A seat taking the thread from a card stands where the page puts it, which may
        // be out of the window, as a line far down its diff; a move out of the primary
        // moves no scroller.
        const shows = drawn.at === "seat" && from === "card";
        yield* landIn(drawn.id, on, shows, intent);
      }
      yield* finishMove(drawn.key, opened);
    });
  // A seat taking or letting go of a thread `carry` isn't moving, as one a route put in
  // a seat (`movedToSeat`), one standing for itself in the margin, or the open thread a
  // seat draws beside the primary's view of it, moves a user who stood on it anywhere
  // but in a view still drawing it: one the draw took from their place in it, or one on
  // a margin entry standing for it. They go on with it as a route there without travel
  // takes them (the header): into the seat that takes it, once it draws it, brought into
  // view (`landIn`); else a user in its reply goes on in the box where the thread stands
  // now, as the panel's view of it, or where the choice puts it, on the same control,
  // with the editor's words, caret and undo history (`goOnReplying`), and
  // a user on the thread goes on with it on the page, as Show on page takes it. A reply
  // the user was writing elsewhere goes on in the box of the view a seat's letting go
  // opens, which takes no focus. A travel
  // to the thread lands the user itself (`travellingTo`), and a user who has gone on to
  // another drawn node since stays there.
  type Seats = ReadonlyMap<string, SeatOffer>;
  const sameSeat = (a: SeatOffer | undefined, b: SeatOffer | undefined) =>
    a?.outlet === b?.outlet && a?.datum === b?.datum;
  type Work = Effect.Effect<void, never, AtomRegistry.AtomRegistry>;
  const goOn = (thread: ThreadRecord, on: UserOn, seated: boolean): Work =>
    Effect.gen(function* () {
      if (on.part === "writing") {
        yield* outlive(
          route(thread.id, {
            part: "reply",
            focus: false,
            travel: false,
            scroll: false,
          }),
        );
        return;
      }
      const intent = retainUserIntent({ source: on.node });
      if (travellingTo(thread.id)) return;
      const at = focused(readAtom);
      if (at && at !== document.body && at !== on.node && drawnNode(at)) return;
      if (seated) {
        yield* seatDraws(thread.id, on.part);
        yield* landIn(thread.id, on, true, intent);
      } else if (on.part === "reply")
        yield* outlive(goOnReplying(thread.id, intent, on.control));
      // The route records the opening, which ends this move, so the user goes back to
      // the message they stood on inside the route's own run, as `goOnReplying` does.
      else
        yield* outlive(
          Effect.suspend(() => {
            opening.placeFirst(thread.id);
            return route(thread.id, {
              part: "thread",
              reader: "page",
              travel: false,
              scroll: false,
              intent,
            });
          }).pipe(
            Effect.tap((landed) => Effect.sync(() => backInPlace(on, landed, intent))),
          ),
        );
    });
  // A user on a reply box, or its Send, whose thread a surface stopped drawing goes on
  // in that thread's reply box where it stands now, its margin card or the floating
  // panel put up for it, on the same control (replies.js, `replyControlDestination`),
  // with the draft, caret and undo history its editing session carries
  // (records/editor-sessions.js). The thread must still stand open, or be resolved with
  // a reply still being edited in it, which the reply reopens: carrying the caret would
  // otherwise open a card that resolution closed again, over a box the user never began
  // in.
  const goOnReplying = (
    id: string,
    retained: UserIntent,
    control: ReturnType<typeof replyControlDestination>,
  ) =>
    Effect.gen(function* () {
      const intent = restrictUserIntent(retained, () => {
        const thread = threadNamed(id, readAtom(threadStateAtom));
        return Boolean(
          thread && (!thread.resolved || replyIsEditing(readAtom, threadKey(thread))),
        );
      });
      if (!intent()) return;
      opening.placeFirst(id);
      yield* route(id, {
        part: "reply",
        intent,
        travel: false,
        reader: opening.standingReader(id),
        replyControl: control,
      });
    });
  // Of the threads whose seats changed, the one the user stood on goes on first; a reply written elsewhere goes on only where no such user
  // does, and needs nothing where a seat takes its thread, which draws its box.
  // A seat holds a thread by its key, which the log's answer to a thread the user
  // started doesn't change, so that answer moves it nowhere.
  const seatsByThread = (seats: Seats) => {
    const threads = readAtom(threadStateAtom);
    const held = new Map<string, { thread: ThreadRecord; offer: SeatOffer }>();
    for (const [id, offer] of seats) {
      const thread = threadNamed(id, threads);
      if (thread) held.set(thread.key, { thread, offer });
    }
    return held;
  };
  const seatWork = (was: Seats, now: Seats, carried: string | null): Work | null => {
    const before = seatsByThread(was);
    const after = seatsByThread(now);
    let writing: Work | null = null;
    for (const key of new Set([...before.keys(), ...after.keys()])) {
      const seat = after.get(key);
      const left = before.get(key);
      if (key === carried || sameSeat(left?.offer, seat?.offer)) continue;
      const thread = (seat ?? left)!.thread;
      const on = userOn(thread);
      if (on?.part === "writing") {
        if (!seat) writing ??= goOn(thread, on, false);
      } else if (on && !(on.node.isConnected && drawsThread(on.node, key)))
        return goOn(thread, on, Boolean(seat));
    }
    return writing;
  };

  // A change of the opening's reading (destination.js, `moves`) under the same request
  // is a move Leaf makes (`leafMove`), which `carry` follows: into or out of the primary
  // or into a seat; into another primary reader, as a revision replacing the owner of a
  // package's reader hands its threads to the reader it draws in its place; and into
  // any reader once none drew the thread, as the panel once a package's reader has left
  // with none in its place. A press that chooses where threads open, as the card's Open
  // in panel, moves its thread by a route of its own (threads-in-panel.js). A seat
  // taking or letting go of another thread, or of the open thread beside where it is
  // drawn, is followed by `seatWork`.
  type Reading = OpeningReading;
  const leafMove = (before: Reading, now: Reading) => {
    const { drawn } = now;
    const was = before.drawn;
    if (drawn === null) return null;
    if (was === null) return { drawn, from: null };
    if (was.key !== drawn.key) return null;
    if (was.at === "primary" && drawn.at === "primary")
      return before.primary !== now.primary ? { drawn, from: was.at } : null;
    return was.at !== drawn.at &&
      (was.at === "primary" || drawn.at === "primary" || drawn.at === "seat")
      ? { drawn, from: was.at }
      : null;
  };
  // The work a change of the reading asks for: a move Leaf makes of the open thread and
  // the user going on with a thread a seat took or let go of, which one change can bring
  // together; none for a change of the request, which ends the work under way; and
  // nothing at all, leaving that work be, for seats moving no thread the user is on.
  const workFor = ([before, now]: readonly [
    Option.Option<Reading>,
    Reading,
  ]): Work | null => {
    if (Option.isNone(before)) return null;
    const was = before.value;
    if (was.asked !== now.asked || was.chosen !== now.chosen) return Effect.void;
    const move = leafMove(was, now);
    const seats = seatWork(was.seats, now.seats, move?.drawn.key ?? null);
    if (!move && was.drawn === now.drawn && !seats) return null;
    return Effect.all(
      [move ? carry(move.drawn, move.from) : Effect.void, seats ?? Effect.void],
      {
        concurrency: "unbounded",
        discard: true,
      },
    );
  };
  // The passive moves, for as long as travel stands: each change of the opening's
  // reading starts the work it asks for, and every change of the opening ends work
  // still waiting on its view, as does the user going on with another thread.
  const passiveMoves = Atom.toStream(openingMoves).pipe(
    Stream.zipWithPrevious,
    Stream.map(workFor),
    Stream.filter((work) => work !== null),
    Stream.switchMap((work) =>
      Stream.fromEffect(
        work.pipe(
          Effect.ignoreCause({ log: "Unhandled", message: "Carrying a thread failed" }),
        ),
      ),
    ),
    Stream.runDrain,
    Effect.forkScoped({ startImmediately: true }),
  );

  // Show in message and Undo put the user on the element itself, without a Back
  // step. Open the owning message without focusing it, then let arrival reveal
  // the element in that drawing. A page element already in sight after reveal,
  // as on the deck card Undo brought back, stays where it stands.
  function showElement(
    { id, message }: { id: string; message?: string },
    retained: UserIntent,
  ) {
    const { intent, run } = navigate(retained, message ? threadId(message) : null);
    return run(
      Effect.gen(function* () {
        const within = message
          ? yield* openIn(intent, message, {
              part: "message",
              focus: false,
              travel: false,
            })
          : document;
        if (!within) return false;
        return yield* arrive(
          () => {
            const where = elementById(id, within);
            return where?.isConnected
              ? {
                  where,
                  focus: where,
                  scroll: message
                    ? [{ at: where, block: "nearest" }]
                    : [
                        {
                          at: where,
                          block: "start",
                          when: () => !alreadyShown(where, { block: "start" }),
                        },
                      ],
                }
              : null;
          },
          { intent },
        );
      }),
      false,
    );
  }

  // Where a thread holds the user's draft `context`, with its box ready for the caret:
  // the thread's reply box, or the rewrite of one of its messages, which opens on that
  // message where a message part lands (`message-edit.js`).
  // Landed on the thread instead, a long one's landing on its latest turn took the view
  // away from a rewrite it had just opened higher up.
  async function openThreadDraft(
    context: string,
    intent: ReturnType<typeof retainUserIntent>,
    { travel = true }: { travel?: boolean } = {},
  ) {
    const route = threadDraft(context);
    if (!route) return null;
    const { part, name } = route;
    const thread = draftThread(route, readAtom(threadStateAtom));
    if (!thread) return null;
    if (part === "reply")
      return openPageThread(thread.id, {
        part: "reply",
        intent,
        travel,
        reader: "standing",
      });
    const landed = await openPageThread(name, {
      part: "message",
      intent,
      travel,
      reader: "standing",
    });
    const card = landed && closestAcross(landed, THREAD);
    return card ? await openMessageEditIn(card, name) : null;
  }
  // The thread a thread-held draft is written under: the thread a reply is keyed by, or
  // the one holding the message a rewrite is of; none once it has left the log's
  // reading, and none for a rewrite of a message the user may no longer rewrite, as one
  // taken back while an answer stands on it, which opens no editor.
  function threadHolding(context: string) {
    const route = threadDraft(context);
    const thread = route ? draftThread(route, readAtom(threadStateAtom)) : null;
    if (!thread || route?.part !== "rewrite") return thread;
    const message = thread.msgs.find(({ id }) => id === route.name);
    return message && editable(message) && !deleted(message) ? thread : null;
  }

  const threadDraftHost = {
    holds: (context: string) => Boolean(threadHolding(context)),
    reveal: openThreadDraft,
  };

  // Go-to's `b`, a page command that names Go-to its door. A finger reaches a thread
  // through its passage or a row of Threads, so it has no touch row: opening the Leaf
  // menu takes the user out of the thread, so a menu row could only reopen it.
  const declareReturnKeys = () =>
    declareKeys(
      Atom.make((get): readonly KeyScope[] => {
        const name = opening.returnTo(get);
        return [
          {
            scope: "page",
            stands: "page",
            title: null,
            rows: [
              {
                command: "thread.return",
                title: "Back to last thread",
                keys: [],
                through: { command: GO_TO_OPEN, binding: "b" },
                does:
                  name !== null && threadNamed(name, get(threadStateAtom)) !== null
                    ? "runs"
                    : "unavailable",
                travels: true,
              },
            ],
          },
        ];
      }).pipe(Atom.withEquality(Equal.equals)),
      (row, _scope, binding) => {
        if (row.does !== "runs") return;
        const name = opening.returnNow();
        if (name === null) return;
        sayRan(row, binding);
        modes.leaveAll();
        void openPageThread(name, { part: "thread" });
      },
    );

  // The two presses that move a thread between its card and the floating panel, and
  // choose where the threads after it open (threads-in-panel.js): a card's Open in
  // panel, which asks for the thread in the primary with the choice, so the reading
  // moves it as the user's act and the card goes as the panel takes it; and the panel's
  // Show on page, which on a window wide enough for cards chooses them, and brings the
  // thread's words into view in the press's own task, so a widget hiding them, as a
  // diff's file filter does, gives them up to this press rather than after the route's
  // awaits (dom/widget-elements.js, `reveal`). Each offers the other back in the
  // choice's notice, and lands the user by the route every opening takes, in the reply
  // where they were writing it (records/thread/focus.js, `openingPart`). Where the page
  // draws no view of the thread, as a phone-width window does, Show on page lands on
  // the thread's place (`reader: "page"`) and the thread closes, keeping its reply's
  // words as a close does; a route that lands nowhere leaves the user where they were.
  function moveThread(id: string, to: "panel" | "page") {
    const thread = threadNamed(id, readAtom(threadStateAtom));
    if (!thread) return;
    const { key } = thread;
    const part = openingPart({ moved: key });
    const intent = retainUserIntent();
    if (to === "panel") {
      Atom.batch(() => {
        chooseThreadsInPanel(true, () => moveThread(key, "page"));
        record(key, "primary");
      });
      void openPageThread(thread.id, { part, travel: false, intent });
      return;
    }
    chooseThreadsInPanel(false, () => moveThread(key, "panel"));
    const place = opening.placedAt(readAtom, thread.id)?.place;
    if (place) reveal(place, intent);
    void openPageThread(thread.id, { part, intent, reader: "page" });
  }

  return {
    openPageThread,
    showElement,
    moveThread,
    // The passive moves and Go-to's way back to the last thread, for as long as travel
    // stands; and Resume writing's and a draft return's way to a thread's drafts through
    // its routes (records/draft-editors.js).
    lifetime: Effect.all(
      [
        passiveMoves,
        registered(declareReturnKeys),
        registered(() => registerDraftHost(replyContext(""), threadDraftHost)),
        registered(() => registerDraftHost(rewriteContext(""), threadDraftHost)),
      ],
      { discard: true },
    ),
  };
}
