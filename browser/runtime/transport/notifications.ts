/* Notices and announcements.

   News arriving without the user's send gesture may show a notice but does not move
   focus or scroll the panel. `notice` is the one visible surface for a moment's news,
   such as an arrived revision or an undo, and it stands in one seat: the floating
   panel's seat for passing words, whose own words come back when the notice's time is
   up (panel/field-readings.js). A step's position appears in words for that
   moment on the folded icon (`answerStep`). The open field shows pips. A
   notice is text, but for the one press it may carry, at its end (`press`) or on its
   words (`opens`): after the user's own
   gesture, the press that matters most next, such as the next open thread after a
   Resolve or the undo that takes a gesture back (records/thread/folding.js, `nextStep`; records/undo.js,
   `offerUndo`), and with news, the press that shows what it reports, as Show changes
   does for the changes since the user last saw the page (host/since-seen.js). The
   floating panel's field says the press at its end, after the words, as "Resolved “One
   reconnect in about 40” … Next thread t". The press names a command (`command`),
   whose press it makes unless it brings its own `run`, as Show changes compares with
   the revision they are counted from under Compare's keys (host/since-seen.js). It names none
   while no command would make its press, as Undo names ⌘Z only while ⌘Z would take
   the gesture its notice reports (records/undo.js, `offerUndo`). The field's end shows
   the press under the shared field-end rule (panel/field-readings.ts, `end`). The live
   region hears the words alone, and a screen reader meets the
   press as the button it is, its key inside. So a notice's words name no key to press:
   one written into them would stand where it makes no press, as on a touchscreen or with
   the caret in a box. The one exception is a shortcut-miss notice, which echoes the
   attempted shortcut as inline keycaps (`KeyPart`) after a keyboard press itself.
   `opens` is for news that names one place, as a draft's first words do
   (panel/saved-drafts.ts), and acts on the field and the folded icon's peek alike. The
   peek has no room for a press of its own, so there a press on the words of any news
   makes the press it offers (`peekPress`), as Show changes. On the field that would take
   the click of a user about to write.
   A notice of a gesture stands no longer than its gesture does, so its press never
   acts for anything else. Any notice stands no longer than what its words say holds
   (`stands`), shown or waiting: news that a comparison would show changes goes once a
   comparison stands, and "No changes marked" once one marks some, rather than saying
   for the rest of its moment what the screen beside it contradicts.

   What already shows a piece of news decides which surfaces say it in words:
   - News the icon goes on showing is no notice: an agent's message is the icon's dot,
     and something new in Questions, a failed answer included, is its count
     (host/live-announcements.js).
   - News a surface may already show names its fact (`about`), and each surface leaves out
     the facts it shows (panel/field.ts, `passingFacts`). The page field's
     words say where the user stands, so it leaves "Annotations hidden" to them, unless
     the notice offers a press, which those words don't. On the folded icon's peek, a
     passing notice covers part of the page and draws no separate press beside its words
     (news acts via `peekPress`), so it leaves out what the user watched happen, as a
     thread closes where they resolved it.
   - Anything else is a notice on every surface: why a press did nothing ("No open
     threads"), what a press did out of sight ("Draft kept", "Link copied"), which
     gesture ⌘Z took back, and what changed while the user was away ("3 changes since
     v2").
   The live region hears all three, a notice as it takes the seat. The user asked for
   this, so that the peek says nothing they can already tell from the icon. Only the panel knows which surface draws
   the seat, so a notice a surface leaves out still holds it for its moment, with news
   waiting behind it. News that offers no press holds it only until newer news comes.

   The user chose a notice's press, so a Resolve that moves the
   panel on leaves something there offering to take it back, over a notice of text
   alone, whose subject only the panel's own controls reach. Passing notices use the open
   field and appear on `.lf-fp-peek` only while folded (the same pill also carries
   waiting revisions and staying errors while the page field is covered; `panel/panel.ts`,
   `peekProps`). A failure
   is no news: it goes through errors.js, which keeps it until the user has dealt with
   it. One that lost nothing, whose press can be made again, is a notice, as a refused
   copy is (transport/copy-control.js).

   The moments the icon answers with a gesture (`Moment`) pass through here too
   (`gesture`), each with its ordinal, so the icon plays once for each, a repeat
   included (panel/icon-gestures.js). A notice of the user's own command is
   one; each other moment's producer gives it, news as it arrives rather than when its
   notice shows. The user is still adding to these moments, so a change that adds a
   moment they notice asks whether the icon should answer it. */
import {
  Atom,
  AtomRegistry,
  Context,
  Effect,
  FiberHandle,
  FiberSet,
  Html,
  Layer,
  Schema,
  UiAtom,
} from "/vendor/effect.js";
import { unhandledRunner } from "../base/effect-runtime.js";
import { pointerRestsAt } from "../base/pointer.js";
import { firstReading, type AtomRead } from "../base/state-atom.js";
import { ANNOUNCE } from "../shared/widget-events.js";
import { leafText, wordsText } from "../base/voice.js";
import { onUserInput } from "../dom/user-inputs.js";
import type { Words } from "../base/voice.js";

export type Moment =
  | "notice"
  | "walk"
  | "send"
  | "resolve"
  | "miss"
  | "error"
  | "delivery"
  | "version"
  | "reply"
  | "new-question"
  | "questions-empty";
type NoticePremise = (get: AtomRead) => boolean;
export type NoticePress = {
  action: string;
  command: string | null | ((get: AtomRead) => string | null);
  run?: () => unknown;
  tone?: "user" | "thread";
  stands: NoticePremise;
};
export type FieldPress = Omit<NoticePress, "stands">;

type NoticeOptions = {
  background?: boolean;
  announce?: boolean;
  press?: NoticePress | null;
  // What a press on the words does, in a notice with no `press`.
  opens?: (() => unknown) | null;
  stands?: NoticePremise | null;
  // Runs as the notice takes the seat, which waiting news may never do.
  shown?: () => void;
  about?: string | null;
  holds?: boolean;
  moment?: Moment;
};
type Notice = { message: Words; options: NoticeOptions };

export type GestureBeat = Readonly<{ moment: Moment | null; beat: number }>;

export type NotificationsService = Readonly<{
  announce: (msg: Words | ((get: AtomRead) => Words)) => void;
  notice: (msg: Words, options?: NoticeOptions) => unknown;
  answerStep: () => void;
  gesture: (moment: Moment) => void;
}>;

// How long a notice holds its seat before the seat's own words come back: long
// enough to read a recorded acknowledgement, short enough that the state behind it is
// never far away.
export const NOTICE_MS = 4000;

type NoticeReading = Readonly<{
  message: Words;
  visible: boolean;
  press: NoticePress | null;
  opens: (() => unknown) | null;
  about: string | null;
  news: boolean;
  held: boolean;
}>;

/** What a press on a notice's words does on the folded icon's peek. */
export const peekPress = ({ opens, news, press }: NoticeReading) =>
  opens ?? (news ? (press?.run ?? null) : null);

const IDLE_NOTICE: NoticeReading = Object.freeze({
  message: "",
  visible: false,
  press: null as NoticePress | null,
  opens: null,
  about: null as string | null,
  news: false,
  held: false,
});
// A walk's step in the seat: the walk says its words (`answerStep`).
const STEP: NoticeReading = Object.freeze({ ...IDLE_NOTICE });
const INITIAL_GESTURE: GestureBeat = Object.freeze({ moment: null, beat: 0 });

// What the seat says, whether it shows, the press it offers, or null: the action it
// is, the keys that would make the same press now, what it does, and whether it still
// can, as `{action, keys, run, stands}`; what it is `about` (the header); whether it is
// news, which answers no gesture of the user's; and whether it is past its time, held
// until the user's next input (`showNotice`). Errors are no notices: they go through errors.js, which
// keeps them until they are dealt with. Each reading below is the atom the service sets,
// typed read-only, or one read from it, so nothing else writes it.
const seat = Atom.make<NoticeReading>(IDLE_NOTICE);
const gestured = Atom.make<GestureBeat>(INITIAL_GESTURE);
const announced = Atom.make<Announcement | null>(null);
export const answeringStepAtom = Atom.make((get) => get(seat) === STEP);
export const noticeReadingAtom: Atom.Atom<NoticeReading> = seat;
// The latest moment the icon answers, with its ordinal among them (`beat`), held in the
// document's shared `AtomRegistry`.
export const gestureAtom: Atom.Atom<GestureBeat> = gestured;
/** The latest words said for a listener, numbered among the announcements (`said`),
 *  which the live region draws (`LiveRegion`). */
export type Announcement = Readonly<{ said: number; words: string }>;
export const announcementAtom: Atom.Atom<Announcement | null> = announced;

// A notice is Leaf's news, so a notice given as a string is Leaf's words; one that
// quotes the agent's or the user's words too is given as parts, each said by whoever
// says it, which the seat draws apart and the live region hears as one line
// (base/voice.js).
export const noticeWords = (message: Words) =>
  typeof message === "string" ? [leafText(message)] : message;

const premisesHold = (read: AtomRead, { stands, press }: NoticeOptions) =>
  (stands?.(read) ?? true) && (press?.stands(read) ?? true);

// How long a notice stands is one rule, kept in one place (`showNotice`) so a better
// guess at what the user still needs can replace it whole. Every notice stands its
// time. One answering the user's own gesture with a press, or one its caller holds
// (`holds`), as an undo's is (records/undo.js), then stays until the user's next input: the
// panel says the press at the field's end, so one leaving on its timer would take it
// from under a hand on its way there. A surface that offers no such press drops the
// notice on its time (`held`; panel/field.ts, `passingFacts`). The user's
// inputs within its time leave it standing, so the Escape that takes the caret out of a
// reply box, where the field shows no press, shows a discard's Undo rather than ending
// its notice. News passes on its time, its press with it, since it answers nothing the
// user did: the user chose that news never hold the seat until they act
// (host/since-seen.js). Only a pointer resting on its press keeps it, until the pointer
// leaves or the user's next input: what would take the press's place, as Next question
// does, would take their click. A press stands no longer than it can act: a gesture the
// log refused, or one taken back by any route, takes its notice away. An input on the
// press itself, which a press marks with `NOTICE_PRESS`, keeps it. So does a finger's
// scroll, which begins as its tap does: the user is reading on, and the press under their
// finger would change. A finger's input here is its click.
export const NOTICE_PRESS = "data-lf-notice-press";

const byFinger = (event: Event) =>
  event.type === "touchstart" ||
  (event instanceof PointerEvent && event.pointerType === "touch");
const onNoticePress = (node: EventTarget | null) =>
  node instanceof Element && node.closest(`[${NOTICE_PRESS}]`) !== null;

const nextInput = Effect.callback<void>((resume) => {
  const hear = (event: Event) => {
    if (event.composedPath().some(onNoticePress)) return;
    stop();
    resume(Effect.void);
  };
  const stopInputs = onUserInput((event) => {
    if (!byFinger(event)) hear(event);
  });
  const clicked = (event: Event) => {
    if (event.isTrusted) hear(event);
  };
  window.addEventListener("click", clicked, { capture: true, passive: true });
  const stop = () => {
    stopInputs();
    window.removeEventListener("click", clicked, { capture: true });
  };
  return Effect.sync(stop);
});

// A finger rests on nothing once it lifts, though `:hover` stays where it tapped.
const pressPointed = () => {
  const { x, y } = pointerRestsAt();
  return onNoticePress(document.elementFromPoint(x, y));
};
const pointerLeaves = Effect.callback<void>((resume, signal) => {
  const hear = ({ relatedTarget }: PointerEvent) => {
    if (!onNoticePress(relatedTarget)) resume(Effect.void);
  };
  window.addEventListener("pointerout", hear, { capture: true, signal });
});

export class Notifications extends Context.Service<
  Notifications,
  NotificationsService
>()("leaf/Notifications") {
  /** The service, whose seat gives way to words of the user's own while `yieldsTo`
   *  reads true, as the field's Go-to words while the sequence waits
   *  (panel/page-keys/go-to-state.ts, `goToWords`): news waits behind them, and news
   *  standing when they come waits again until they go. */
  static readonly layer = (yieldsTo: (get: AtomRead) => boolean) =>
    Layer.effect(
      Notifications,
      Effect.gen(function* () {
        const registry = yield* AtomRegistry.AtomRegistry;
        const yields = Atom.make((get) => yieldsTo(get));
        const readInRegistry: AtomRead = (atom) => registry.get(atom);
        const mounted = [
          registry.mount(seat),
          registry.mount(gestured),
          registry.mount(announced),
        ];
        const setAtom = <T>(writable: Atom.Writable<T>, next: T) =>
          Atom.batch(() => registry.set(writable, next));
        const runMoment = yield* FiberHandle.makeRuntime<never, never, void>().pipe(
          Effect.map(unhandledRunner),
        );
        const runAnnounce = yield* FiberSet.makeRuntime().pipe(
          Effect.map(unhandledRunner),
        );

        // The latest news whose moment isn't over: in the seat, or waiting for it.
        let news: Notice | null = null;

        function gestureInLayer(moment: Moment) {
          const beat = registry.get(gestured).beat + 1;
          setAtom(gestured, Object.freeze({ moment, beat }));
        }

        function announceInLayer(msg: Words | ((get: AtomRead) => Words)) {
          // Each announcement is said as one of its own (`said`), so the same words said
          // again arrive afresh, even when two arrivals' delays overlap. Words read off
          // the page, as the keys an announcement names (`sayKeys`), come as a function of
          // the registry's reads, read as they are said: after the gesture's frame has
          // laid the page out, so the reading lays out nothing in the gesture's own task.
          runAnnounce(
            Effect.sleep(30).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  const said = (registry.get(announced)?.said ?? 0) + 1;
                  const words = typeof msg === "function" ? msg(readInRegistry) : msg;
                  setAtom(
                    announced,
                    Object.freeze({ said, words: wordsText(words).trim() }),
                  );
                }),
              ),
            ),
          );
        }

        // The user's own words take the seat from news until they go.
        const wordsGo = firstReading((get) => (get(yields) ? null : true));

        // An interrupted moment ends after the call that replaced it, so what holds once
        // `notice` returns is done here, in the caller, and a moment has no cleanup.
        function take(occupant: NoticeReading, moment: Effect.Effect<unknown>) {
          setAtom(seat, occupant);
          runMoment(Effect.andThen(moment, Effect.sync(giveToNews)));
        }

        function giveToNews() {
          if (registry.get(yields)) return take(IDLE_NOTICE, wordsGo);
          if (news && premisesHold(readInRegistry, news.options))
            return showNotice(news);
          news = null;
          setAtom(seat, IDLE_NOTICE);
        }

        function showNotice({ message, options }: Notice) {
          const { background = false, press = null, holds = false } = options;
          const reading: NoticeReading = {
            message,
            visible: true,
            press,
            opens: options.opens ?? null,
            about: options.about ?? null,
            news: background,
            held: false,
          };
          const shown = { message, options: { ...options, announce: false } };
          if (background) news = shown;
          const stand = Effect.gen(function* () {
            yield* Effect.sleep(NOTICE_MS);
            if (!(background ? pressPointed() : press || holds)) return;
            setAtom(seat, { ...reading, held: true });
            yield* background ? Effect.raceFirst(nextInput, pointerLeaves) : nextInput;
          });
          const premiseFalls = firstReading((get) =>
            premisesHold(get, options) ? null : true,
          );
          take(
            reading,
            Effect.gen(function* () {
              yield* Effect.raceFirst(stand, premiseFalls);
              if (news === shown) news = null;
            }),
          );
          if (options.announce ?? true) announceInLayer(message);
          options.shown?.();
          if (!background) gestureInLayer(options.moment ?? "notice");
        }

        function noticeInLayer(message: Words, options: NoticeOptions = {}) {
          if (!premisesHold(readInRegistry, options)) return;
          const next = { message, options };
          if (!options.background) return showNotice(next);
          news = next;
          const occupant = registry.get(seat);
          const replaces = occupant.news && !occupant.press && !occupant.opens;
          if (occupant === IDLE_NOTICE || replaces) giveToNews();
        }

        const unyield = registry.subscribe(yields, (active) => {
          if (active && registry.get(seat).news) giveToNews();
        });

        const service: NotificationsService = {
          announce: announceInLayer,
          notice: noticeInLayer,
          answerStep: () => take(STEP, Effect.sleep(NOTICE_MS)),
          gesture: gestureInLayer,
        };

        // Words a page's own script gives for a listener (`lf-announce`).
        const onAnnounce = ({ detail }: WindowEventMap[typeof ANNOUNCE]) =>
          announceInLayer(detail);
        addEventListener(ANNOUNCE, onAnnounce);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            window.removeEventListener(ANNOUNCE, onAnnounce);
            unyield();
            setAtom(seat, IDLE_NOTICE);
            setAtom(gestured, INITIAL_GESTURE);
            setAtom(announced, null);
            for (const unlisten of mounted) unlisten();
          }),
        );
        return service;
      }),
    );
}

// Shared read-only: a share of the writable atom itself would give views a `.set`
// Command for it (UiAtom.ts, `share`).
const Said = UiAtom.share(
  Atom.make((get) => get(announcementAtom)),
  { name: "Notifications.said" },
);
/** The page's live region, which the chrome draws (document-root.js): the latest
 *  announcement. NVDA with Chrome often says nothing of words that equal the last ones,
 *  so every other announcement ends in a no-break space. */
export const LiveRegion = Html.component({
  name: "LiveRegion",
  model: Schema.Null,
  message: Schema.Never,
  reads: { said: Said },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.div
      .class("lf-ui lf-live")
      .attr("aria-live", "polite")
      .children(
        h.reads.said
          ? h.reads.said.words + (h.reads.said.said % 2 ? "" : "\u00a0")
          : "",
      ),
});
