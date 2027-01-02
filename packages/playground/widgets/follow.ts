/* Brings what a setting changed into view on a phone, where the settings hold the window's
 * foot and the thing set may stand out of sight.
 *
 * It looks at the preview as the user presses a setting and again once the page has drawn
 * it (`changesBetween`, pictures.ts). Where little of what changed shows, the page goes to
 * it at once: as Safari glides there, the settings can go missing for a moment. */

import { scrollIntoView } from "/runtime/leaf.js";
import { nextFrame } from "/runtime/lib/frame-pass.js";
import { union } from "/runtime/lib/rect.js";
import { areaOf, changesBetween, type Look, lookAt, MOST } from "./pictures.js";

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
    const [largest] = changes.toSorted((a, b) => areaOf(b.then) - areaOf(a.then));
    if (!largest) return;
    const all = union(changes.map(({ then }) => then))!;
    // One shows, at least half as tall as the largest would.
    const least = Math.min(largest.then.bottom - largest.then.top, foot) / 2;
    if (changes.some(({ then }) => showing(then) >= least)) return;
    // All of them where they fit, or else the largest, as the ⓘ's picture has it.
    const fits = all.bottom - all.top <= foot;
    const range = document.createRange();
    range.setStartBefore((fits ? changes[0]! : largest).node);
    range.setEndAfter((fits ? changes.at(-1)! : largest).node);
    scrollIntoView(range, { block: fits ? "nearest" : "start" });
    // No further than the settings stay at the window's foot.
    const past = innerHeight - deck()!.getBoundingClientRect().bottom;
    if (past > 0) window.scrollBy({ top: -past, behavior: "instant" });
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
