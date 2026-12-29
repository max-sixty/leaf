/* Compiled from go-to-state.ts by build/typescript.mjs; edit that file. */ /* What stands while Go-to does, which its keys, words, jumps and map all read: the
   sequence itself (`goToAtom`), which `GoToSequence` alone writes, and the map its chips
   draw (`goToHints`). */
import { Atom, Command, Equal, Schema } from "/vendor/effect-ui.js";

import { GO_TO_OPEN,             } from "../../dom/keyboard/key-reading.js";
import { keyReading,                        } from "../../dom/keyboard/shown-keys.js";
import { HINT_KEYS, hintState } from "../../readings/key-badges/hints.js";


/** A visible target: what taking it does, and whether that presses or enters it, so a
 *  page key that reaches it can be its code. */







/** The key a target answers to, as its chip spells it, with the page's `binding` where
 *  the key is the page's. */

/** A member of the map: where its chip asks to stand, and its code. */








export const MARGIN_TARGET_KIND = "Margin entry";
// `words` names one target it keeps and many, as `counted` takes them.










/** The keys that reached the page's commands as the user pressed `g`, by command, each
 *  with the scope that took it where that works only in the element carrying its name,
 *  and the box `c` entered from there. Arming takes the keyboard, so nothing answers
 *  this once the sequence stands. */




/** The sequence while it stands, with the kind of target the user asked for alone. */

export const goToAtom = Atom.make             (null).pipe(Atom.keepAlive);

export const goToHints = hintState               ({
  id: "navigation.target",
  choose: { title: "go to target" },
});

/** What the panel's field says for as long as the sequence stands over no target, which
 *  nothing else on screen would show, or null. */
export const goToWords = (get          ) => {
  const goTo = get(goToAtom);
  return goTo && !get(goToHints.offered)
    ? `No visible ${goTo.filter?.words[1] ?? "targets"}`
    : null;
};

// The page's rows that name Go-to their door, whoever reports them.
const reportedDestinations = Atom.make((get)                    =>
  keyReading(get).input.scopes.flatMap(({ stands, rows }) =>
    stands === "page"
      ? rows.filter(({ through }) => through?.command === GO_TO_OPEN)
      : [],
  ),
).pipe(Atom.withEquality(Equal.equals));
export const destinationRows = (get          ) => get(reportedDestinations);

/** The map's letters: those no row of the sequence's own binds, with Shift or without,
 *  so letting go of Shift early takes no target. */
export const goToHintKeys = (own                     ) =>
  HINT_KEYS.filter((key) => !own.has(key) && !own.has(`Shift+${key}`));

/** A press of one of the sequence's rows, with the key that pressed it. */
export class PressGoTo extends Command.Service           ()("leaf/PressGoTo", {
  args: {
    scope: Schema.String,
    command: Schema.String,
    binding: Schema.NullOr(Schema.String),
  },
}) {}
