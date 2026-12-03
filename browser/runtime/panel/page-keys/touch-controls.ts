/* The page's commands a finger reaches, as rows of the page's controls (base/page-controls.js).
 * `touch` names a page command a finger needs a row for; the same row serves a mouse, and
 * stands in the floating panel's menu. A scope with a row marked `exit` is a stance, such
 * as page search or Draw mode: while the innermost one stands (dom/keyboard/dispatch.js,
 * `innermostStance`), the panel's row offers that row as its one way out, drawn as
 * Close's ✕, and the panel names it beside the ✕ by the scope's `says`, else its title
 * (status-context.js). Words, availability and activation all come from the same row
 * as keyboard dispatch.
 *
 * A command's words and liveness are read in the repaint frame (`paintTouchControls`),
 * where the register is read, rather than in a presentation's paint: a liveness
 * predicate may read the whole log, which a paint that follows what it reads must not.
 * A change in what stands is said with `pageControlsChanged`.
 */
import { capitalized } from "../../lib/words.js";
import {
  PAGE_CONTROL_RANK,
  pageControlsChanged,
  registerPageControl,
} from "../../base/page-controls.js";
import { returnPlace } from "../../records/history.js";
import {
  bindings,
  live,
  spell,
  titleOf,
  word,
  type Command,
} from "../../dom/keyboard/bindings.js";
import { innermostStance, invokePress } from "../../dom/keyboard/dispatch.js";
import { touchPresses } from "../../dom/keyboard/register.js";
import { readAtom, untrackedRead } from "../../base/state-atom.js";
import { runtimeAtoms } from "../../state/context.js";
import { clockPulseAtom } from "../../state/presence.js";

// Each press's latest reading, by the command it invokes, and how its row reads now.
type TouchPress = ReturnType<typeof touchPresses>[number];
type Face = { label: string; shortcut: string[]; disabled: boolean };
type StanceFace = {
  label: string;
  disabled: boolean;
  press: { id: string; row: Command; binding: undefined };
};
const presses = new Map<string, { press: TouchPress; face: Face | undefined }>();

function place(press: TouchPress) {
  const known = presses.get(press.id);
  if (known) {
    known.press = press;
    return press.id;
  }
  const record: { press: TouchPress; face: Face | undefined } = {
    press,
    face: undefined,
  };
  presses.set(press.id, record);
  const face = () => record.face;
  registerPageControl({
    key: `command:${press.id}`,
    rank: PAGE_CONTROL_RANK.commands,
    command: press.id,
    label: () => face()?.label ?? "",
    // The row's value is read where the menu paints, so one that says how long ago, as
    // Undo's does, follows the page's clock (`clockPulseAtom`) while it has a value rather
    // than standing as the repaint frame last read it. The row previews no description: its
    // words say what pressing it does, and the command reference explains the command.
    // The user chose that over the rows for Select mode and Design
    // mode explaining the mode over the page on every hover.
    value: (get) => {
      if (!face()) return "";
      if (record.press.row.touchValue) {
        get(runtimeAtoms.view);
        get(runtimeAtoms.unresolved);
      }
      const value = untrackedRead(() => word(record.press.row.touchValue) ?? "");
      if (value && record.press.row.touchValue) get(clockPulseAtom);
      return value;
    },
    shortcut: () => face()?.shortcut ?? [],
    // A page command says which of a menu's groups it belongs with (`menu`).
    group: press.row.menu ?? "page",
    offered: () => Boolean(face()),
    disabled: () => face()?.disabled ?? true,
    // A command that acts on where the reader stood gets that place back before it runs.
    press: (held: Parameters<typeof returnPlace>[0] | null) => {
      const current = record.press;
      if (current.row.retainCurrentLocation && held) returnPlace(held);
      if (live(readAtom, current.row)) invokePress(current);
    },
  });
  return press.id;
}

// The way out of the stance the user is in now: its row's words and latest press.
let stance: StanceFace | null = null;
let stanceRegistered = false;

function placeStanceExit() {
  if (stanceRegistered) return;
  stanceRegistered = true;
  registerPageControl({
    key: "stance:exit",
    rank: PAGE_CONTROL_RANK.exit,
    exit: true,
    label: () => stance?.label ?? "",
    action: "close",
    group: "page",
    offered: () => Boolean(stance),
    disabled: () => stance?.disabled ?? true,
    press: () => {
      if (stance && live(readAtom, stance.press.row)) invokePress(stance.press);
    },
  });
}

const sameStance = (a: StanceFace | null, b: StanceFace | null) =>
  a?.label === b?.label && a?.disabled === b?.disabled;

const same = (a: Face | undefined, b: Face | undefined) =>
  a?.label === b?.label &&
  a?.disabled === b?.disabled &&
  a?.shortcut.join(" ") === b?.shortcut.join(" ");

export function paintTouchControls() {
  const shown = new Set(touchPresses().map(place));
  let changed = false;
  const held = innermostStance(readAtom);
  if (held) placeStanceExit();
  const title = held ? titleOf(held.exit) : "";
  const nextStance: StanceFace | null = held
    ? {
        label: capitalized(title),
        disabled: !live(readAtom, held.exit),
        press: { id: held.exit.id, row: held.exit, binding: undefined },
      }
    : null;
  if (!sameStance(nextStance, stance)) changed = true;
  stance = nextStance;
  for (const [id, record] of presses) {
    const { press } = record;
    const [binding] = bindings(press.row);
    const next = shown.has(id)
      ? {
          label: word(press.words),
          shortcut: binding ? [spell(binding)] : [],
          disabled: !live(readAtom, press.row),
        }
      : undefined;
    if (same(next, record.face)) continue;
    changed = true;
    record.face = next;
  }
  if (changed) pageControlsChanged();
}
