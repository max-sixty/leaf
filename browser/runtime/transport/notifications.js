/* Compiled from notifications.ts by build/typescript.mjs; edit that file. */ /* Notices and announcements.

   News arriving without the user's send gesture may show a notice but does not move
   focus or scroll the panel. `notice` is the one visible surface for a moment's news,
   such as an arrived revision or an undo, and it stands in one seat: the floating
   panel's seat for passing words, whose own words come back when the notice's time is
   up (panel/field-readings.js). A walk's step holds the seat for the same moment,
   said in the walk's live position rather than words given here (`answerStep`). A
   notice is text, but for the one press it may carry (`press`): after the user's own
   gesture, the press that matters most next, such as the next open thread after a
   Resolve or the undo that takes a gesture back (records/thread/folding.js, `nextStep`; records/undo.js,
   `offerUndo`), and with news, the press that shows what it reports, as Show changes
   does for the changes since the version the user last saw (host/since-seen.js). The
   floating panel's field says the press at its end, after the words, as "Resolved “One
   reconnect in about 40” … Next thread t". The press names a command (`command`),
   whose press it makes unless it brings its own `run`, as Show changes compares with
   the version the user last saw under Compare's keys (host/since-seen.js). It names none
   while no command would make its press, as Undo names ⌘Z only while ⌘Z would take
   the gesture its notice reports (records/undo.js, `offerUndo`). The field's end shows
   the press under the shared field-end rule (panel/field-readings.ts, `end`). The live
   region hears the words alone, and a screen reader meets the
   press as the button it is, its key inside. So a notice's words name no key to press:
   one written into them would stand where it makes no press, as on a touchscreen or with
   the caret in a box. The one exception is a shortcut-miss notice, which echoes the
   attempted shortcut as inline keycaps (`KeyPart`) after a keyboard press itself.
   A notice of a gesture stands no longer than its gesture does, so its press never
   acts for anything else. Any notice stands no longer than what its words say holds
   (`stands`), shown or waiting: news that a comparison would show changes goes once a
   comparison stands, and "No changes marked" once one marks some, rather than saying
   for the rest of its moment what the screen beside it contradicts. A notice of a change
   to where the user stands names that fact (`about`), as "Annotations hidden" names
   the annotations, so a surface whose words already say where the user stands, as the
   page field's do (panel/field-controller.ts, `standing`), leaves it to them, unless it offers
   a press, which those words don't, while the folded leaf's peek and a thread's field,
   which say none, show it. Only the panel knows which
   surface draws the seat, so such a notice holds it as any other does, unseen on the
   page field for its moment, with news waiting behind it there too. The user chose a
   notice's press, so a Resolve that moves the
   panel on leaves something there offering to take it back, over a notice of text
   alone, whose subject only the panel's own controls reach. There is no second surface
   for news, so nothing floats in a corner to become a stale pointer target. A failure
   is no news: it goes through errors.js, which keeps it until the user has dealt with
   it.

   The moments the panel's leaf answers with a gesture (`Moment`) pass through here too
   (`gesture`), each with its ordinal, so the leaf plays once for each, a repeat
   included (panel/box-motion-controller.js, `GESTURES`). A notice of the user's own command is
   one; each other moment's producer gives it, news as it arrives rather than when its
   notice shows. */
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
} from "/vendor/effect-ui.js";
import { unhandledRunner } from "../base/effect-runtime.js";
import {               } from "../base/state-atom.js";
import { ANNOUNCE } from "../lib/widget-events.js";
import { leafSays, wordsText } from "../base/voice.js";
import { onUserInput } from "../dom/user-inputs.js";



























































// How long a notice holds its seat before the seat's own words come back: long
// enough to read a recorded acknowledgement, short enough that the state behind it is
// never far away.
export const NOTICE_MS = 4000;



















const IDLE_NOTICE                = Object.freeze({
  message: "",
  visible: false,
  press: null                      ,
  about: null                 ,
  news: false,
});
const INITIAL_GESTURE              = Object.freeze({ moment: null, beat: 0 });

const steppingState = Atom.make(false);
const noticeState = Atom.make               (IDLE_NOTICE);
const gestureState = Atom.make             (INITIAL_GESTURE);
const announcementState = Atom.make                     (null);

// What the seat says, whether it shows, the press it offers, or null: the action it
// is, the keys that would make the same press now, what it does, and whether it still
// can, as `{action, keys, run, stands}`; and whether it is news, which answers
// no gesture of the user's. Errors are no notices: they go through errors.js, which
// keeps them until they are dealt with.
export const answeringStepAtom                     = Atom.make((get) =>
  get(steppingState),
);
export const noticeReadingAtom                           = Atom.make((get) =>
  get(noticeState),
);
// The latest moment the leaf answers, with its ordinal among them (`beat`), held in the
// document's shared `AtomRegistry`.
export const gestureAtom                         = Atom.make((get) =>
  get(gestureState),
);
/** The latest words said for a listener, numbered among the announcements (`said`),
 *  which the live region draws (`LiveRegion`). */

export const announcementAtom                                 = Atom.make((get) =>
  get(announcementState),
);

// A notice is Leaf's news, so a notice given as a string is Leaf's words; one that
// relays the agent's words too is given as parts, each said by whoever says it
// (host/semantic-news.js), which the seat draws apart and the live region hears as one line
// (base/voice.js).
export const noticeWords = (message       ) =>
  typeof message === "string" ? [leafSays(message)] : message;

function premisesHold(
  read          ,
  stands                      ,
  press                    ,
)          {
  return (stands?.(read) ?? true) && (press?.stands(read) ?? true);
}

// How long a notice stands is one rule, kept in one place (`showNotice`) so a better
// guess at what the user still needs can replace it whole. Every notice stands its
// time. One answering the user's own gesture with a press, or one its caller holds
// (`holds`), as an undo's is (records/undo.js), then stays until the user's next input: the
// panel says the press at the field's end, so one leaving on its timer would take it
// from under a hand on its way there. The user's inputs within its time leave it
// standing, so the Escape that takes the caret out of a reply box, where the field shows
// no press, shows a discard's Undo rather than ending its notice. News passes on its time,
// its press with it, since it answers nothing the user did: the user chose that news
// never hold the seat until they act (host/since-seen.js). A press stands no longer than it
// can act: a gesture the log refused, or one taken back by any route, takes its notice
// away. An input on the press itself, which a press marks with `NOTICE_PRESS`, keeps it.
export const NOTICE_PRESS = "data-lf-notice-press";

export class Notifications extends Context.Service


 ()("leaf/Notifications") {
  static          layer = Layer.effect(
    Notifications,
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const readInRegistry           = (atom) => registry.get(atom);
      const mounted = [
        registry.mount(gestureAtom),
        registry.mount(noticeReadingAtom),
        registry.mount(answeringStepAtom),
        registry.mount(announcementAtom),
      ];
      const setAtom =    (writable                  , next   ) =>
        Atom.batch(() => registry.set(writable, next));
      // The reading changes in the gesture's task. Its seat paints visible news immediately
      // and coalesces a withdrawal until the script ends, so replacing a notice paints once.
      const presentNotice = (
        message       ,
        visible         ,
        press                     = null,
        about                = null,
        news          = false,
      ) => {
        setAtom(noticeState, Object.freeze({ message, visible, press, about, news }));
      };

      const runSeatTimer = yield* FiberHandle.makeRuntime                    ().pipe(
        Effect.map(unhandledRunner),
      );
      const runAnnounce = yield* FiberSet.makeRuntime().pipe(
        Effect.map(unhandledRunner),
      );

      // The seat holds at most one occupant (`idle`, `notice`, or `step`). One fiber
      // handle owns the active occupant's timer, released with its premise watch by
      // `leaveSeat`.
      let seat       = { kind: "idle" };
      const waitingBackground               = [];
      let userContext = false;

      function gestureInLayer(moment        ) {
        const beat = registry.get(gestureState).beat + 1;
        setAtom(gestureState, Object.freeze({ moment, beat }));
      }

      function textBackground(
        message       ,
        stands                      ,
        press                    ,
      )             {
        return { key: "text", value: message, stands, press };
      }

      // The producer supplies what makes two deferred notices one piece of news. An
      // interrupted displayed entry is older than anything already waiting under its key;
      // ordinary new arrivals are newer. One pending entry per key bounds the backlog.
      function queueBackground(entry            , front = false) {
        const waiting = waitingBackground.find((w) => w.key === entry.key);
        if (waiting) {
          waitingBackground.splice(waitingBackground.indexOf(waiting), 1);
          if (entry.key === "semantic-news" && waiting.key === "semantic-news")
            entry = {
              ...entry,
              value: front
                ? entry.combine(entry.value, waiting.value)
                : entry.combine(waiting.value, entry.value),
            };
          else if (front) entry = waiting;
        }
        if (front) waitingBackground.unshift(entry);
        else waitingBackground.push(entry);
      }

      function leaveSeat(requeueBackground         ) {
        const previous = seat;
        seat = { kind: "idle" };
        runSeatTimer(Effect.void);
        if (previous.kind === "notice") {
          previous.stopWatching?.();
          if (requeueBackground && previous.background)
            queueBackground(previous.background, true);
        } else if (previous.kind === "step") {
          setAtom(steppingState, false);
        }
      }

      function announceInLayer(msg                                    ) {
        // Each announcement is said as one of its own (`said`), so the same words said
        // again arrive afresh, even when two arrivals' delays overlap. Words read off
        // the page, as the keys an announcement names (`sayKeys`), come as a function of
        // the registry's reads, read as they are said: after the gesture's frame has
        // laid the page out, so the reading lays out nothing in the gesture's own task.
        runAnnounce(
          Effect.sleep(30).pipe(
            Effect.andThen(
              Effect.sync(() => {
                const said = (registry.get(announcementState)?.said ?? 0) + 1;
                const words = typeof msg === "function" ? msg(readInRegistry) : msg;
                setAtom(
                  announcementState,
                  Object.freeze({ said, words: wordsText(words).trim() }),
                );
              }),
            ),
          ),
        );
      }

      function showBackground(entry                        ) {
        while (entry) {
          const message =
            entry.key === "text" ? entry.value : entry.format(entry.value);
          const stands = entry.key === "text" ? entry.stands : null;
          const press = entry.key === "text" ? entry.press : null;
          if (wordsText(message) && showNotice(message, entry, press, stands))
            return true;
          entry = waitingBackground.shift();
        }
        return false;
      }

      function drainBackground() {
        if (userContext || seat.kind !== "idle" || !waitingBackground.length)
          return false;
        return showBackground(waitingBackground.shift());
      }

      function retireNotice() {
        leaveSeat(false);
        if (drainBackground()) return;
        presentNotice(registry.get(noticeState).message, false);
      }

      function yieldNotice() {
        leaveSeat(true);
        presentNotice(registry.get(noticeState).message, false);
      }

      function showNotice(
        msg       ,
        background                    = null,
        press                     = null,
        stands                       = null,
        about                = null,
        holds          = false,
      ) {
        if (!premisesHold(readInRegistry, stands, press)) return false;
        leaveSeat(!background);
        const stays = holds || Boolean(press && !background);
        const current             = {
          kind: "notice",
          background,
          holding: false,
          stopWatching: null,
        };
        seat = current;
        runSeatTimer(
          Effect.sleep(NOTICE_MS).pipe(
            Effect.andThen(
              Effect.sync(() => {
                if (stays) current.holding = true;
                else retireNotice();
              }),
            ),
          ),
        );
        presentNotice(msg, true, press, about, Boolean(background));
        if (!background) gestureInLayer("notice");
        const premises = [stands, press?.stands].filter((premise) => premise != null);
        if (seat === current && premises.length) {
          const standingAtom = Atom.make((get) =>
            premises.every((premise) => premise(get)),
          );
          const dispose = registry.subscribe(
            standingAtom,
            (stillStands) => {
              if (!stillStands && seat === current) retireNotice();
            },
            { immediate: true },
          );
          if (seat === current) current.stopWatching = dispose;
          else dispose();
        }
        return true;
      }

      function noticeInLayer(
        msg       ,
        {
          background = false,
          announce: speak = true,
          group = null,
          press = null,
          stands = null,
          about = null,
          holds = false,
        }                = {},
      ) {
        if (!group && !premisesHold(readInRegistry, stands, press)) return;
        if (speak) announceInLayer(msg);
        if (background) {
          const entry = group ?? textBackground(msg, stands, press);
          if (userContext || seat.kind !== "idle") return queueBackground(entry);
          return showBackground(entry);
        }
        showNotice(msg, null, press, stands, about, holds);
      }

      function answerStepInLayer() {
        if (seat.kind === "notice") yieldNotice();
        seat = { kind: "step" };
        runSeatTimer(
          Effect.sleep(NOTICE_MS).pipe(
            Effect.andThen(
              Effect.sync(() => {
                leaveSeat(false);
                drainBackground();
              }),
            ),
          ),
        );
        setAtom(steppingState, true);
      }

      function setNoticeContextInLayer(active         ) {
        userContext = active;
        if (active && seat.kind === "notice" && seat.background) yieldNotice();
        else if (!active) drainBackground();
      }

      const service                       = {
        announce: announceInLayer,
        notice: noticeInLayer,
        answerStep: answerStepInLayer,
        setNoticeContext: setNoticeContextInLayer,
        gesture: gestureInLayer,
      };

      // Words a page's own script gives for a listener (`lf-announce`).
      const onAnnounce = ({ detail }                                 ) =>
        announceInLayer(detail);
      addEventListener(ANNOUNCE, onAnnounce);
      const stopUserInput = onUserInput((event) => {
        if (seat.kind !== "notice" || !seat.holding) return;
        const path = event.composedPath();
        if (
          path.some(
            (node) => node instanceof Element && node.hasAttribute(NOTICE_PRESS),
          )
        )
          return;
        retireNotice();
      });

      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          window.removeEventListener(ANNOUNCE, onAnnounce);
          stopUserInput();
          leaveSeat(false);
          waitingBackground.length = 0;
          presentNotice("", false);
          setAtom(gestureState, INITIAL_GESTURE);
          setAtom(announcementState, null);
          for (const unlisten of mounted) unlisten();
        }),
      );
      return service;
    }),
  );
}

const Said = UiAtom.share(announcementAtom, { name: "Notifications.said" });
/** The page's live region, which the chrome draws (document-root.js): the latest
 *  announcement, in a node of its own for each, so a screen reader hears words said
 *  again as a fresh arrival. */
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
          ? [h.span.key(String(h.reads.said.said)).children(h.reads.said.words)]
          : [],
      ),
});
