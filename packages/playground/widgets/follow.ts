/* Brings what a setting changed into view on a phone, where the settings hold the window's
 * foot and the thing set may stand out of sight.
 *
 * It looks at the preview as the user presses a setting and again once the page has drawn
 * it (`changesBetween`, pictures.ts). Where little of what changed shows, the page goes to
 * it at once: as Safari glides there, the settings can go missing for a moment. */

import { scrollIntoView } from "/runtime/leaf.js";
import { nextFrame } from "/runtime/lib/frame-pass.js";
import { union } from "/runtime/lib/rect.js";
import { changesBetween, type Look, lookAt } from "./pictures.js";

// Past this many elements a look would hold up the press it answers.
const MOST = 2000;

/** Follows what the user sets in `host`, until `signal`. */
export const followChanges = (host: HTMLElement, signal: AbortSignal) => {
  const deck = () => host.querySelector(":scope > form");
  // How the preview stood as the user's last press or key began. A box is ticked before its
  // click is heard, so a click is too late to ask.
  let before: Look | null = null;
  let scrolled = -Infinity;
  const begin = ({ target, timeStamp }: Event) => {
    // Set on the playground only where its settings stand under the preview (defaults.css).
    const under = getComputedStyle(host).getPropertyValue("--lf-playground-stacks");
    const settings = deck();
    before =
      under &&
      settings?.contains(target as Element) &&
      // Past the playground's end the page carries the settings, and would take them from
      // under the finger.
      settings.getBoundingClientRect().bottom >= innerHeight - 1 &&
      !(target as Element).matches(":read-write") &&
      // The page may still be going where a finger sent it.
      timeStamp - scrolled > 100 &&
      host.querySelectorAll(":scope > :not(form) *").length <= MOST
        ? lookAt(host)
        : null;
  };
  const follow = (was: Look) => {
    if (signal.aborted) return;
    const changes = changesBetween(was, lookAt(host));
    const { top: corner } = host.getBoundingClientRect();
    const foot = deck()!.getBoundingClientRect().top;
    const showing = ({ top, bottom }: { top: number; bottom: number }) =>
      Math.min(bottom + corner, foot) - Math.max(top + corner, 0);
    const all = union(changes.map(({ then }) => then));
    // Something of it shows, and half of it all, or of the room there is.
    if (
      !all ||
      (changes.some(({ then }) => showing(then) > 0) &&
        showing(all) >= Math.min(all.bottom - all.top, foot) / 2)
    )
      return;
    const range = document.createRange();
    range.setStartBefore(changes[0]!.node);
    range.setEndAfter(changes.at(-1)!.node);
    // As much of it as fits, from its start.
    const fits = all.bottom - all.top <= foot;
    scrollIntoView(range, { block: fits ? "nearest" : "start" });
    nextFrame(() => (scrolled = -Infinity));
  };
  const capture = { capture: true, signal };
  for (const type of ["pointerdown", "keydown"])
    window.addEventListener(type, begin, capture);
  document.addEventListener(
    "scroll",
    ({ target, timeStamp }) => {
      if (target === document) scrolled = timeStamp;
    },
    capture,
  );
  // Once for each press, so the page goes to the change as a drag along a slider begins,
  // and holds still for the rest of it.
  const set = () => {
    const was = before;
    before = null;
    if (was) nextFrame(() => nextFrame(() => follow(was)));
  };
  window.addEventListener("input", set, capture);
};
