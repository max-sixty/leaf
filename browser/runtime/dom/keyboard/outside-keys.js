/* Compiled from outside-keys.ts by build/typescript.mjs; edit that file. */ /* The keyboard's one door for an owner the document's root doesn't draw, an imperative
   owner. It carries such an owner's report in and a press back, and decides nothing.

   An imperative owner gives `declareKeys` an atom of the scopes it offers now, as data, so
   its report moves as what it read through `get` moves. Its availability comes from that
   state, never from the document read as the atom computes, and nothing asks it as a
   key goes down. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Equal,
  Schema,
  UiAtom,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import {                createStateAtom, readAtom } from "../../base/state-atom.js";
import { KeyAddress, KeyScope, checkedScope,             } from "./key-reading.js";
import { KeyPress, pressedRow, sayRan } from "./key-scopes.js";


const declared = createStateAtom                   ([]);
const pressed = createStateAtom                 (null);

/** Offer the commands of `scopes` for as long as the owner stands, and hear each press of
 *  one, with its row as reported. Returns what withdraws them. The owner says what ran
 *  with `sayRan` (key-scopes.ts). */
export function declareKeys(
  scopes        ,
  press                                                                ,
)             {
  // A declaration that can't be read is its owner's failure, and takes no one else's keys.
  const read = Atom.make((get)                      => {
    try {
      return get(scopes).map(checkedScope);
    } catch (error) {
      reportError(error);
      return [];
    }
  });
  declared.set([...declared.peek(), read]);
  const stop = documentRuntime.registry.subscribe(pressed.atom, (asked) => {
    if (!asked) return;
    for (const scope of readAtom(read)) {
      const row = pressedRow(asked, scope);
      // The press reaches here inside the root's own flush, where an owner's action could
      // set another view's props, so it runs in a microtask of the same task.
      if (row) return queueMicrotask(() => press(row, scope, asked.binding));
    }
  });
  return () => {
    stop();
    declared.set(declared.peek().filter((one) => one !== read));
  };
}

/** Offer one of the page's commands, as `row` reads it, until the returned stop, and run
 *  `press` for each press that finds it running. */
export const declarePageCommand = (
  row                           ,
  press               ,
) =>
  declareKeys(
    Atom.make((get)                      => [
      { scope: "page", stands: "page", title: null, rows: [row(get)] },
    ]).pipe(Atom.withEquality(Equal.equals)),
    (pressed, _scope, binding) => {
      if (pressed.does !== "runs") return;
      sayRan(pressed, binding);
      press();
    },
  );

// ---------------------------------------------------------------------------
// The document's side (keyboard.ts)
// ---------------------------------------------------------------------------

/** Every scope reported through the door. */
export const OutsideScopes = UiAtom.share(
  Atom.make((get)                      =>
    get(declared.atom).flatMap((scopes) => get(scopes)),
  ).pipe(Atom.withEquality(Equal.equals)),
  { name: "OutsideScopes", schema: Schema.Array(KeyScope) },
);
/** Tell the owners outside of a press. */
export const TellOutside = Command.make(
  "Keyboard.tellOutside",
  { args: { press: KeyPress } },
  ({ press }) =>
    Effect.sync(() => {
      pressed.set(press);
      return Component.noop;
    }),
);
const asked = createStateAtom                 (null);
/** A command a view outside asked for. */
export const AskedOutside = UiAtom.share(asked.atom, { name: "AskedOutside" });
/** Ask for the command at `to` with no key, as a finger does from the page's controls
 *  (reading `touch`, key-reading.ts): its owner hears it as any other press. */
export const askKey = (to            , binding                = null) =>
  void asked.set({ count: (asked.peek()?.count ?? 0) + 1, to, binding });
