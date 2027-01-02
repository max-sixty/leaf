/* Every shortcut runs, and a run is a sentence, as in `typed-run-recent.ts`. What the
   keys record is drawn at once and waits for the run to end before it is sent
   (records/pending/typed-acts.ts), and a sentence drops it unsent. Nothing else is
   taken back: a mode or a card that a key opened stays, and the box opens where the run
   began.

   `hold-undrawn` is the same with the key itself waiting, so nothing is drawn until the
   act is sent. It can wait only for the keys it knows to record: `r`, `R` and the
   digits. */
import { commentFromHere } from "../../annotations/composing/comment-destination.js";
import { readAtom } from "../../base/state-atom.js";
import { setScroll, stopWhereItStands } from "../../dom/arrivals.js";
import { focusDestination, focused } from "../../dom/focus.js";
import { askKey } from "../../dom/keyboard/key-scopes.js";
import { pageScroller } from "../../dom/scrolling.js";
import { blurToReading } from "../../readings/focus-return.js";
import { typedActs } from "../../records/pending/typed-acts.js";
import type { Reader } from "./typed-run.js";

// The gap a slow typist leaves, so a run and what it recorded wait as long.
const PAUSE = 1500;
const SHORTEST = 3;

// The bundled keys that record, which `hold-undrawn` has to know by name.
const RECORDS = /^(thread\.resolution\.(resolve|reopen)|reaction\.choose)$/;

const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
const standingPlace = () => {
  const focus = focused(readAtom);
  const { scrollTop: top } = pageScroller;
  const open = commentFromHere();
  const before = async () => {
    await frame();
    if (focus?.isConnected && focus !== document.body)
      focusDestination(focus, "return");
    else blurToReading();
    stopWhereItStands(pageScroller);
    setScroll(pageScroller, { top });
    await frame();
  };
  return { before, open };
};

export const hold = (drawn: boolean) => (): Reader => {
  let words = "";
  let typed = false;
  let pause = 0;
  let place = standingPlace();
  let waiting: (() => void)[] = [];
  const end = () => {
    clearTimeout(pause);
    words = "";
    typed = false;
    for (const run of waiting.splice(0)) run();
    typedActs.release();
  };
  window.addEventListener("pagehide", end);
  return {
    read: ({ char, binding, reading }) => {
      if (!words) place = standingPlace();
      words += char;
      if (typed && words.length >= SHORTEST) {
        const sentence = { words, ...place };
        waiting = [];
        typedActs.drop();
        end();
        return sentence;
      }
      clearTimeout(pause);
      pause = window.setTimeout(end, PAUSE);
      if (drawn) typedActs.hold();
      const bound = reading.bindings.find((one) => one.binding === binding);
      if (!bound && char !== " ") typed = true;
      if (drawn || !bound || !(RECORDS.test(bound.to.command) || /^\d$/.test(binding)))
        return "act";
      waiting.push(() => askKey(bound.to, binding));
      return "nothing";
    },
    end,
  };
};
