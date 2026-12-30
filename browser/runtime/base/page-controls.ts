/* The page's controls as the lines of a menu, which the floating panel's menu draws
 * (panel/panel.js) without naming any of them.
 *
 * A module registers each control it offers once, as one row: its `label` (for a row
 * that copies, the text it copies named as it reads mid-sentence, such as "link", which a
 * presentation puts after "Copy" and capitalizes to head a line), a terse `value` such as
 * a count, a `note` after its label, the `command` its press runs, whose keys the row shows and whose Go-to key it
 * wears (panel/page-keys/go-to-targets.ts, `data-lf-command`), another command whose
 * keys the row shows instead where those keys run (`keysOf`), as Comment on the page
 * shows `c`, which comments on the page when nothing nearer takes it, what a row that
 * copies grants that its text doesn't say, which a pointer resting on the row reads
 * (`title`), the text it copies where it copies one (`copies`), whether it is `offered`
 * now, whether its news is `urgent` (the
 * words that say so, or null), whether it is `disabled`, and the `press` that runs it, given the place the
 * presentation held when the user opened it (records/history.js, `readPlace`) and the key
 * that pressed the row, as Enter in the menu's search does, or null. A row that is a
 * view of the panel's own, such as Threads, has no press: the panel opens the view. A
 * row stands until what its registration returns withdraws it.
 *
 * An `exit` row is the way out of the mode the user is in, such as page search or
 * Draw mode (panel/page-keys/touch-controls.js), which stands in the panel's row before the
 * icon as a ✕. No other row stands in the panel's row: what a gesture does next, a
 * finger does on what the gesture acts on (dom/keyboard/AGENTS.md, "Touch routes").
 *
 * Each field may be a value or a function `(get: AtomRead) => T` read when the rows are
 * read, so an atom reading the rows follows what each field reads through `get`; a
 * field reads nothing else that changes. Registering or withdrawing a row moves the
 * rows' invalidation at once (state-atom.js), so an owner that registers several rows
 * together does so in one `Atom.batch`. */
import { type AtomRead, invalidate, invalidation, readAtom } from "./state-atom.js";
import type { SavedPosition } from "./saved-position.js";

const rows: Map<string, PageControl> = new Map();
const revision = invalidation();

type PageControlField<T> = T | ((get: AtomRead) => T);

const read = <T extends string | boolean | null | undefined>(
  value: PageControlField<T>,
  get: AtomRead,
): T => (typeof value === "function" ? value(get) : value);

type PageControl = {
  key: string;
  label: PageControlField<string>;
  note?: PageControlField<string>;
  value?: PageControlField<string>;
  title?: PageControlField<string>;
  command?: string;
  keysOf?: string;
  copies?: PageControlField<string>;
  offered?: PageControlField<boolean>;
  urgent?: PageControlField<string | null>;
  disabled?: PageControlField<boolean>;
  exit?: boolean;
  action?: PageControlField<string>;
  press?: (held: SavedPosition | null, binding?: string | null) => unknown;
};

/** Register one row of the page's controls, until what this returns withdraws it. */
export function registerPageControl(row: PageControl) {
  if (!row.key || !row.label)
    throw new TypeError(`Page control ${row.key} needs a key and a label`);
  if (rows.has(row.key)) throw new TypeError(`Page control ${row.key} is registered`);
  const registered = Object.freeze({ ...row });
  rows.set(row.key, registered);
  invalidate(revision);
  return () => {
    if (rows.get(row.key) !== registered) return;
    rows.delete(row.key);
    invalidate(revision);
  };
}

/** The rows offered now, each read through `get`; the menu arranges them (panel/menu.ts).
 * `exitOnly` evaluates only mode exit rows so resting modes do not subscribe to menu-only
 * row inputs. */
export function readPageControls(
  get: AtomRead,
  { exitOnly = false }: { exitOnly?: boolean } = {},
) {
  get(revision);
  return [...rows.values()]
    .filter((row) => !exitOnly || Boolean(row.exit))
    .filter((row) => read(row.offered, get) ?? true)
    .map((row) =>
      Object.freeze({
        key: row.key,
        label: read(row.label, get),
        note: read(row.note, get) || null,
        value: read(row.value, get) ?? "",
        title: read(row.title, get) ?? "",
        command: row.command ?? null,
        keysOf: row.keysOf ?? null,
        copies: read(row.copies, get) ?? "",
        urgent: read(row.urgent, get) ?? null,
        exit: Boolean(row.exit),
        action: read(row.action, get) ?? null,
        disabled: Boolean(read(row.disabled, get)),
        press: row.press ?? null,
      }),
    );
}

/** One-shot read of the offered page controls outside an Effect derivation. */
export const pageControls = () => readPageControls(readAtom);
