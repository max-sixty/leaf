/* What tests/browser/test_render_floating_panel.py and its journeys namesake do inside
   the page. */
import {
  getService,
  notice as sayNotice,
  NOTICE_MS,
  raiseError as raise,
  seenRect,
  spell,
  ThreadActions,
  watchScrollEnds,
} from "/runtime/check-api.js";
import { WalkStop } from "/runtime/effect-widget.js";
import { focusDestination } from "/runtime/widget-api.js";
import { Effect, Mount } from "/vendor/effect-ui.js";
import { drawingsPending } from "./widget_preparation.js";

/** Each of `bindings` as the keys Leaf shows spell it on this platform
 *  (dom/keyboard/bindings.ts, `spell`), which writes Shift as ⇧ on a Mac. */
export function spelled(bindings: string[]): string[] {
  return bindings.map(spell);
}

type Seen = {
  seen: { left: number; top: number; right: number; bottom: number } | null;
  width: number;
  height: number;
};

/** The part of `element` the user sees, as every reading of what they see takes it
 *  (dom/geometry.ts, `seenRect`), or null where they see none of it, with the width and
 *  height of its whole box at the same instant. */
export function seen(element: Element): Seen {
  const shown = seenRect(element, new Map());
  const { width, height } = element.getBoundingClientRect();
  return {
    seen: shown && {
      left: shown.left,
      top: shown.top,
      right: shown.right,
      bottom: shown.bottom,
    },
    width,
    height,
  };
}

/** Move the user onto `element` as a Tab's arrival does (`focusDestination`), and read
 *  in the same task, before the panel answers the arrival, the part of it they see. */
export function arriveAndSee(element: Element): Seen {
  focusDestination(element, "step");
  return seen(element);
}

/** Say `text` in passing, as Leaf says a notice (transport/notifications.ts). */
export function notice(text: string): void {
  sayNotice(text);
}

/** How long a passing notice stands (`NOTICE_MS`). */
export function noticeMs(): number {
  return NOTICE_MS;
}

const raised = new Map<string, { clear: () => void }>();

/** Raise an error saying `text` (transport/errors.ts), about the draft the panel's field
 *  writes where `onField`, else about nothing; `clearError` ends the latest one raised
 *  with those words. */
export function raiseError(text: string, onField: boolean): void {
  const subject = onField
    ? (document
        .querySelector(".lf-fp-field leaf-text")
        ?.closest<HTMLElement>("[data-lf-draft]")?.dataset["lfDraft"] ?? null)
    : null;
  raised.set(text, raise(text, { subject }));
}

/** End the condition of the latest error `raiseError` raised saying `text`. */
export function clearError(text: string): void {
  const error = raised.get(text);
  if (!error) throw new Error(`no error saying “${text}” was raised`);
  error.clear();
}

/** Raise an error from a function of this name, which the error's copy names among
 *  where it was raised. */
export function raisedFrom(): void {
  raise("This draft can't be edited here. Any unsent words are kept.");
}

/** Stand a widget's walk stop on `stop` (`WalkStop`) for its step's moment, at
 *  `position` of `total` stops whose first and last are the elements `ends` names by
 *  id. It stands until the page goes, as a part some other widget still applies
 *  would. */
export function sayPlace(
  stop: Element,
  position: number,
  ends: [first: string, last: string],
  total: number,
): void {
  Effect.runFork(
    Effect.scoped(
      Mount.run(WalkStop, {
        node: stop,
        args: { noun: "Stop", position, total, step: 1, list: ends },
        send: () => Effect.void,
      }),
    ),
  );
}

let ended = false;
let scrolls = 0;

/** Hear `box`'s scrolls until the runtime reads its sequence of scrolls as ended
 *  (dom/arrivals.ts, `watchScrollEnds`), for `scrollEnded` and `scrollsHeard`. */
export function watchScrollEnd(box: Element): void {
  ended = false;
  scrolls = 0;
  const heard = () => {
    scrolls += 1;
  };
  box.addEventListener("scroll", heard, { passive: true });
  const stop = watchScrollEnds((at) => {
    if (at !== box) return;
    stop();
    box.removeEventListener("scroll", heard);
    ended = true;
  });
}

/** Whether the sequence `watchScrollEnd` hears has ended. */
export function scrollEnded(): boolean {
  return ended;
}

/** How many scrolls of the box were heard before its sequence ended. */
export function scrollsHeard(): number {
  return scrolls;
}

/** Whether the panel draws the widget `id` in a thread's answer while the page's
 *  presentation still waits on that widget's drawing, read at one instant. */
export function answerPreparing(id: string): boolean {
  return (
    Boolean(document.querySelector(`.lf-floating-panel #${CSS.escape(id)}`)) &&
    drawingsPending(id) > 0
  );
}

/** Post `text` as a comment on the whole page, as the panel's field sends one, without
 *  waiting for what becomes of it: the page publishes the gesture at once, while its
 *  presentation may still wait on something the test holds. */
export function postComment(text: string): void {
  void getService(ThreadActions).threadActions.create({
    attempt: crypto.randomUUID(),
    text,
  });
}
