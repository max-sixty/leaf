// Plays the toast in either note. Existing always plays NOW; Proposed plays the form.
import { Focus } from "/runtime/leaf.js";

const NOW = { in: "slide", stay: "2", out: "slide", where: "bottom", undo: "no" };

// px from rest, ms, curve, and whether it fades on the way.
const COMES_IN = {
  slide: [80, 400, "linear", false],
  ease: [80, 400, "cubic-bezier(.22, 1, .36, 1)", false],
  spring: [40, 360, "cubic-bezier(.34, 1.56, .64, 1)", true],
  rise: [12, 180, "cubic-bezier(.2, .8, .2, 1)", true],
  fade: [0, 150, "linear", true],
};
const LEAVES = {
  slide: [80, 400, "linear", false],
  ease: [80, 250, "cubic-bezier(.4, 0, 1, 1)", false],
  drop: [12, 150, "cubic-bezier(.4, 0, 1, 1)", true],
  fade: [0, 200, "linear", true],
};

const choices = () => document.getElementById("toast-choices");
const proposed = () => document.querySelector("#proposed .note");
const existing = () => document.querySelector("#existing .note");
const picked = () => Object.fromEntries(new FormData(choices()));
const rate = () =>
  Number(new FormData(document.getElementById("toast-scene")).get("speed"));

// One play per note; a new one replaces it.
const playing = new WeakMap();

function travel(toast, [px, ms, easing, fades], where, leaving) {
  const away = {
    transform: `translateY(${where === "top" || where === "toolbar" ? -px : px}px)`,
    opacity: fades ? 0 : 1,
  };
  const rest = { transform: "none", opacity: 1 };
  const motion = toast.animate(leaving ? [rest, away] : [away, rest], {
    duration: ms,
    easing,
    fill: "both",
  });
  motion.playbackRate = rate();
  return motion.finished;
}

async function play(note, set, { leavingOnly = false } = {}) {
  playing.get(note)?.stop();
  const over = new AbortController();
  const until = (target, type) =>
    new Promise((done) =>
      target.addEventListener(type, done, { once: true, signal: over.signal }),
    );

  const toast = document.createElement("span");
  toast.className = "toast";
  toast.id = `${note.parentElement.id}-toast`;
  toast.dataset.where = set.where;
  toast.append("Saved");
  let undone = new Promise(() => {});
  if (set.undo === "yes") {
    const undo = document.createElement("button");
    undo.type = "button";
    undo.className = "undo";
    undo.textContent = "Undo";
    toast.append(undo);
    undone = until(undo, "click").then(() => putBack(note));
  }
  note.querySelector(set.where === "toolbar" ? ".seat" : ".stage").append(toast);
  playing.set(note, {
    stop() {
      over.abort();
      toast.remove();
    },
  });

  try {
    if (!leavingOnly) await travel(toast, COMES_IN[set.in], set.where, false);
    const typed = until(note.querySelector(".text"), "input");
    const stayed = leavingOnly
      ? pause(600)
      : set.stay === "typing"
        ? typed
        : pause(Number(set.stay) * 1000).then(async () => {
            // A toast with a button waits for a pointer that is on it.
            if (set.undo === "yes" && toast.matches(":hover"))
              await until(toast, "pointerleave");
          });
    await Promise.race([stayed, undone]);
    if (over.signal.aborted) return;
    await travel(toast, LEAVES[set.out], set.where, true);
    if (!over.signal.aborted) playing.get(note).stop();
  } catch (error) {
    // Removing a toast mid-move cancels its animation.
    if (error.name !== "AbortError") throw error;
  }
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

// The text of the last save and of the one before, which Undo swaps.
const saves = new WeakMap();
const savesOf = (note) => {
  if (!saves.has(note)) {
    const text = note.querySelector(".text").defaultValue;
    saves.set(note, { last: text.slice(0, text.lastIndexOf("\n\n")), before: null });
  }
  return saves.get(note);
};

function save(note) {
  const kept = savesOf(note);
  const text = note.querySelector(".text").value;
  if (text !== kept.last) Object.assign(kept, { last: text, before: kept.last });
  play(note, note === existing() ? NOW : picked());
}

function putBack(note) {
  const kept = savesOf(note);
  const box = note.querySelector(".text");
  box.value = kept.before;
  Object.assign(kept, { last: kept.before, before: kept.last });
  Focus.to(box, "move");
}

document.body.addEventListener("click", (event) => {
  if (event.target.closest("#save-both")) {
    save(existing());
    save(proposed());
  } else if (event.target.closest("#notes .save")) save(event.target.closest(".note"));
});

document.body.addEventListener("keydown", (event) => {
  const box = event.target.closest?.("#notes .text");
  if (box && (event.metaKey || event.ctrlKey) && event.key === "s") {
    event.preventDefault();
    save(box.closest(".note"));
  }
});

// A change plays itself in Proposed. A change to how it leaves skips to that part.
let shown = JSON.stringify(picked());
let due = 0;
document.body.addEventListener("input", (event) => {
  if (!event.target.closest("#toast-choices")) return;
  clearTimeout(due);
  due = setTimeout(() => {
    const was = JSON.parse(shown);
    const set = picked();
    const changed = Object.keys(set).filter((name) => set[name] !== was[name]);
    shown = JSON.stringify(set);
    // Settings that come back with a reload, and a reader who asked for less motion,
    // wait for a press of Save.
    if (!changed.length || !navigator.userActivation.hasBeenActive) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    play(proposed(), set, { leavingOnly: changed.join() === "out" });
  });
});
