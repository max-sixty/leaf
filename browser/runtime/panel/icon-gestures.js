/* Compiled from icon-gestures.ts by build/typescript.mjs; edit that file. */ /* The icon's gestures: a brief keyframe motion on its mark as
   `transport/notifications.js` says a moment, and the check it wears once Questions
   empties. */
import {
  AsyncResult,
  Atom,
  Clock,
  Context,
  Effect,
  Option,
  Scheduler,
} from "/vendor/effect-ui.js";
import { createStateAtom } from "../base/state-atom.js";
import { drawnPanelIcon } from "./panel-nodes.js";
import { playMotion } from "../dom/motion.js";
import { motionTime } from "../lib/motion-timing.js";
import {

  gestureAtom,

} from "../transport/notifications.js";
import { documentContextFor } from "../base/document-context.js";
import { documentRuntime } from "../base/effect-runtime.js";

// The icon answers the moments transport/notifications.js passes on (`gesture`) with a
// motion each, once per moment, its length on the panel's sheet (`--lf-motion-icon-nod`
// and its siblings, named for each motion). A new one takes over from one still playing,
// which stops where it is rather than carrying on once the new one ends. Each turns,
// lifts or scales the mark about its centre and comes back to rest, every stretch with
// its own easing, so it plays over the pose the tone holds
// (floating-panel.css, `data-lf-tone="away"`). The nod answers the user's own key, so a
// press shows it landed although the field's words, quiet and already standing on a
// repeat, may not; the user picked it over the words brightening and the panel tinting,
// and picked each other moment's motion too, leaving the icon still while the agent
// works. The icon's personality is still evolving
// (browser/AGENTS.md, "Motion is brief and keeps the user oriented"). Each motion moves
// the whole mark, since the panel draws it as the layer's icon.svg masking a filled
// square (chrome.css), which leaves it no parts to move. Parts, such as a blade flexing
// on its stem, need icon.svg drawn as named shapes, where today it is one path, and the
// panel drawing the mark from them, as the tab already reads icon.svg's `lf-tone`
// element (page-status.js). A package's replacement mark without those shapes would move
// whole.
const MOTIONS = {
  nod: [
    { transform: "none", easing: "ease-out" },
    { transform: "rotate(-12deg) scale(1.15)", offset: 0.35, easing: "ease-out" },
    { transform: "rotate(6deg)", offset: 0.7, easing: "ease-out" },
    { transform: "none" },
  ],
  // The nod's "no".
  shake: [
    { transform: "none", easing: "ease-in-out" },
    {
      transform: "translateX(-3px) rotate(-5deg)",
      offset: 0.14,
      easing: "ease-in-out",
    },
    {
      transform: "translateX(3px) rotate(5deg)",
      offset: 0.36,
      easing: "ease-in-out",
    },
    {
      transform: "translateX(-2px) rotate(-3deg)",
      offset: 0.58,
      easing: "ease-in-out",
    },
    { transform: "translateX(1px) rotate(1deg)", offset: 0.8, easing: "ease-in-out" },
    { transform: "none" },
  ],
  perk: [
    { transform: "none", easing: "ease-out" },
    { transform: "translateY(-3px) scale(1.14)", offset: 0.4, easing: "ease-out" },
    { transform: "translateY(0.5px) scale(0.98)", offset: 0.75, easing: "ease-out" },
    { transform: "none" },
  ],
  // A leaf in a breeze: two swings, each smaller.
  sway: [
    { transform: "none", easing: "ease-in-out" },
    { transform: "rotate(10deg)", offset: 0.22, easing: "ease-in-out" },
    { transform: "rotate(-6deg)", offset: 0.55, easing: "ease-in-out" },
    { transform: "rotate(2.5deg)", offset: 0.82, easing: "ease-in-out" },
    { transform: "none" },
  ],
  twirl: [
    { transform: "rotate(0deg)", easing: "ease-in" },
    { transform: "rotate(180deg) scale(1.15)", offset: 0.5, easing: "ease-out" },
    { transform: "rotate(360deg)" },
  ],
  beckon: [
    { transform: "none", easing: "ease-in-out" },
    {
      transform: "rotate(14deg) translateX(1px)",
      offset: 0.2,
      easing: "ease-in-out",
    },
    { transform: "none", offset: 0.45, easing: "ease-in-out" },
    {
      transform: "rotate(14deg) translateX(1px)",
      offset: 0.7,
      easing: "ease-in-out",
    },
    { transform: "none" },
  ],
}                                     ;

const GESTURES                                       = {
  notice: "nod",
  walk: "nod",
  error: "shake",
  pickup: "perk",
  version: "sway",
  reply: "sway",
  "new-question": "beckon",
  "questions-empty": "twirl",
};

// The moment that last emptied Questions, or brought something new to it, which every
// other moment leaves standing.
const questionTurnAtom = Atom.make((get)                     => {
  const at = get(gestureAtom);
  return at.moment === "questions-empty" || at.moment === "new-question"
    ? at
    : Option.getOrNull(get.self                    ());
});
// How long the icon's green check confirmation stands once Questions empties.
const CLEARED_MS = 1200;
const clearingAtom = Atom.make((get) => {
  if (get(questionTurnAtom)?.moment !== "questions-empty") return Effect.succeed(false);
  const context =
    typeof document !== "undefined"
      ? documentContextFor(document)
      : documentRuntime.context;
  return Effect.sleep(CLEARED_MS).pipe(
    Effect.as(false),
    Effect.provideService(Clock.Clock, Context.get(context, Clock.Clock)),
    Effect.provideService(
      Scheduler.Scheduler,
      Context.get(context, Scheduler.Scheduler),
    ),
  );
});
/** Whether Questions emptied within `CLEARED_MS`, and nothing new has come to it since. */
export const clearedAtom = Atom.keepAlive(
  Atom.make((get)          => AsyncResult.isWaiting(get(clearingAtom))),
);

// The moment the icon last answered, by its ordinal, which outlasts the box, so a
// box that stands again plays only a moment told since.
const answered = createStateAtom(0);
/** Plays each moment on the icon once, while the box `host` stands: one told before
 *  the box stood plays as it does. */
export function followGestures(host             ) {
  let playing                   = null;
  const stop = documentRuntime.registry.subscribe(
    gestureAtom,
    ({ moment, beat }) => {
      if (beat === answered.peek()) return;
      answered.set(beat);
      const mark = moment && drawnPanelIcon()?.querySelector("svg");
      if (!mark) return;
      playing?.cancel();
      playing = playMotion(mark, MOTIONS[GESTURES[moment]], {
        duration: motionTime(`--lf-motion-icon-${GESTURES[moment]}`, host),
        easing: "linear",
      });
    },
    { immediate: true },
  );
  return () => {
    stop();
    playing?.cancel();
  };
}
