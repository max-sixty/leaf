/* What stands while Go-to does, which its keys, words, jumps and map all read: the
   sequence itself (`goToAtom`), which `GoToSequence` alone writes, and the map its chips
   draw (`goToHints`). */
import { Atom, Command, Equal, Schema } from "/vendor/effect-ui.js";
import type { AtomRead } from "../../base/state-atom.js";
import { GO_TO_OPEN, type KeyRow } from "../../dom/keyboard/key-reading.js";
import { keyReading } from "../../dom/keyboard/shown-keys.js";
import { HINT_KEYS, hintState } from "../../readings/key-badges/hints.js";
import type { targetBoxes } from "../../readings/key-badges/target-boxes.js";

/** A visible target: what taking it does, and whether that presses or enters it, so a
 *  page key that reaches it can be its code. */
export type TargetMember = {
  kind: string;
  member: Element;
  go: () => unknown;
  exposure: "self" | "across";
  presses: boolean;
};
/** The key a target answers to, as its chip spells it, with the page's `binding` where
 *  the key is the page's. */
export type NamedKey = { code: string; binding?: string };
/** A member of the map: where its chip asks to stand, and its code. */
export type GoToCandidate = TargetMember & {
  code: string;
  order: number;
  rect: NonNullable<ReturnType<ReturnType<typeof targetBoxes>["badgeBox"]>>;
  at: { left: number; top: number };
  named: NamedKey | null;
};

export const MARGIN_TARGET_KIND = "Margin entry";
// `words` names one target it keeps and many, as `counted` takes them.
export type TargetFilter = Readonly<{
  id: string;
  key: string;
  words: readonly [string, string];
  matches: (
    target: Pick<TargetMember, "kind" | "member">,
    entryKind: (member: Element) => string | null,
  ) => boolean;
}>;

/** The keys that reached the page's commands as the user pressed `g`, by command, each
 *  with the scope that took it where that works only in the element carrying its name,
 *  and the box `c` entered from there. Arming takes the keyboard, so nothing answers
 *  this once the sequence stands. */
export type ReachedKeys = Readonly<{
  byCommand: ReadonlyMap<
    string,
    readonly Readonly<{ binding: string; around: string | null }>[]
  >;
  entered: Element | null;
}>;
/** The sequence while it stands, with the kind of target the user asked for alone. */
type GoTo = Readonly<{ pageKeys: ReachedKeys; filter: TargetFilter | null }>;
export const goToAtom = Atom.make<GoTo | null>(null).pipe(Atom.keepAlive);

export const goToHints = hintState<GoToCandidate>({
  id: "navigation.target",
  choose: { title: "go to target" },
});

/** What the panel's field says for as long as the sequence stands over no target, which
 *  nothing else on screen would show, or null. */
export const goToWords = (get: AtomRead) => {
  const goTo = get(goToAtom);
  return goTo && !get(goToHints.offered)
    ? `No visible ${goTo.filter?.words[1] ?? "targets"}`
    : null;
};

// The page's rows that name Go-to their door, whoever reports them.
const reportedDestinations = Atom.make((get): readonly KeyRow[] =>
  (keyReading(get)?.input.scopes ?? []).flatMap(({ stands, rows }) =>
    stands === "page"
      ? rows.filter(({ through }) => through?.command === GO_TO_OPEN)
      : [],
  ),
).pipe(Atom.withEquality(Equal.equals));
export const destinationRows = (get: AtomRead) => get(reportedDestinations);

/** The map's letters: those no row of the sequence's own binds, with Shift or without,
 *  so letting go of Shift early takes no target. */
export const goToHintKeys = (own: ReadonlySet<string>) =>
  HINT_KEYS.filter((key) => !own.has(key) && !own.has(`Shift+${key}`));

/** A press of one of the sequence's rows, with the key that pressed it. */
export class PressGoTo extends Command.Service<PressGoTo>()("leaf/PressGoTo", {
  args: {
    scope: Schema.String,
    command: Schema.String,
    binding: Schema.NullOr(Schema.String),
  },
}) {}
