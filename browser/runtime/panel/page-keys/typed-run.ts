/* A trial: what a letter does when nothing that takes words holds the user, four ways
   beside today's. `DESIGN` picks one. Each design is a `Reader`: it reads every printed key
   pressed on the page ahead of the shortcuts, and says whether the key runs as it does
   today, does nothing, or belongs to a sentence. `typedRunKeys` carries out what it says.

   A sentence opens the box `c` opens where the user is. Keys that come before the box has
   the user are kept, and go into it in order. */
import { Effect, Layer } from "/vendor/effect-ui.js";
import { readAtom } from "../../base/state-atom.js";
import { MODIFIER_KEYS } from "../../dom/control-selectors.js";
import { focused } from "../../dom/focus.js";
import { takesLetters } from "../../dom/focus-targets.js";
import type { KeyReading } from "../../dom/keyboard/key-reading.js";
import { askKey } from "../../dom/keyboard/key-scopes.js";
import { keyReading } from "../../dom/keyboard/shown-keys.js";
import { composingKey } from "../../lib/keys.js";
import { evidence } from "./typed-run-evidence.js";
import { guard } from "./typed-run-guard.js";
import { hold } from "./typed-run-hold.js";
import { recent } from "./typed-run-recent.js";

const DESIGN: "today" | "guard" | "evidence" | "recent" | "hold" | "hold-undrawn" =
  "today";

/** A printed key: what it types, the binding it presses, when, and what each key does. */
export type Typed = Readonly<{
  char: string;
  binding: string;
  at: number;
  reading: KeyReading;
}>;
/** A sentence's words so far, and what readies the page for its box. */
export type Sentence = Readonly<{
  words: string;
  before?: () => Promise<void>;
  /** What opens its box, in place of `c`. */
  open?: () => void;
}>;
export type Reader = Readonly<{
  /** Whether the key runs as it does today, does nothing, or belongs to a sentence. */
  read: (typed: Typed) => "act" | "nothing" | Sentence;
  /** Anything else the user did, which ends the run. */
  end: () => void;
}>;
const READERS = {
  guard,
  evidence,
  recent,
  hold: hold(true),
  "hold-undrawn": hold(false),
};

// What `c` runs where no surface over the user claims the keys: a box of its own, or the
// field whose frame the user stands on.
const BOXES = ["comment.create", "text.enter"];
const addressOf = (command: string) =>
  keyReading(readAtom).reading.bindings.find(({ to }) => to.command === command)?.to;
/** Press the command named, if a key runs it here. */
export const pressCommand = (command: string) => {
  const to = addressOf(command);
  if (to) askKey(to);
};

type Field = HTMLElement & { value: string; edit: (words: string) => void };

export const typedRunKeys = Layer.effectDiscard(
  Effect.gen(function* () {
    if (DESIGN === "today") return;
    const reader = READERS[DESIGN as keyof typeof READERS]();
    const signal = yield* Effect.abortSignal;
    // The words waiting for the box.
    let waiting: string | null = null;
    // Whether the box has been asked for, so a field an earlier key opens takes none.
    let asked = false;
    const take = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const write = async ({ words, before, open }: Sentence) => {
      waiting = words;
      asked = false;
      await before?.();
      asked = true;
      (open ?? (() => pressCommand("comment.create")))();
    };
    window.addEventListener(
      "keydown",
      (event) => {
        const { key } = event;
        if (MODIFIER_KEYS.includes(key) || composingKey(event)) return;
        const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
        const char = plain && [...key].length === 1 ? key : null;
        if (waiting !== null) {
          if (char !== null) waiting += char;
          else if (key === "Backspace") waiting = waiting.slice(0, -1);
          else waiting = null;
          if (waiting !== null) take(event);
          return;
        }
        const { reading, input } = keyReading(readAtom);
        if (
          char === null ||
          takesLetters(focused(readAtom)) ||
          input.location.control.names
        )
          return reader.end();
        // A key held down scrolls or steps, and types nothing.
        if (event.repeat || !BOXES.some(addressOf)) return;
        const lower = key.toLowerCase();
        const letter = lower !== key.toUpperCase();
        const binding = letter && event.shiftKey ? `Shift+${lower}` : lower;
        const does = reader.read({
          char,
          binding,
          at: event.timeStamp,
          reading,
        });
        if (does === "act") return;
        take(event);
        if (does !== "nothing") void write(does);
      },
      { capture: true, signal },
    );
    window.addEventListener(
      "pointerdown",
      () => {
        waiting = null;
        reader.end();
      },
      { capture: true, signal },
    );
    document.addEventListener(
      "focusin",
      ({ target }) => {
        if (waiting === null || !asked || !(target as Element).matches("leaf-text"))
          return;
        const field = target as Field;
        const words = waiting;
        waiting = null;
        field.edit(field.value + words);
      },
      { signal },
    );
  }),
);
