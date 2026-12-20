/* The page's controls as the lines of a menu, which the floating panel's menu draws
 * (panel/floating-panel.js) without naming any of them.
 *
 * A module registers each control it offers once, as one row: its `label` (for a row
 * that copies, the text it copies named as it reads mid-sentence, such as "link", which a
 * presentation puts after "Copy" and capitalizes to head a line), a terse `value` such as
 * a count, the `command` its press runs, whose keys the row shows and whose Go-to key it
 * wears (panel/page-keys/go-to-sequence.js, `data-lf-command`), another command whose
 * keys the row shows instead where those keys run (`keysOf`), as Comment on the page
 * shows `c`, which comments on the page when nothing nearer takes it, the `group` of
 * controls it belongs with, what a row that copies grants that its text doesn't say,
 * which a pointer resting on the row reads and About shows under it (`title`), the text
 * it copies where it copies one (`copies`), the label/value pairs it copies instead where
 * About lays them out (`facts`, with an optional `kind` selecting display format), which
 * offer the row while there are any and copy as a line each under its label, whether
 * it is `offered` now, whether its news is `urgent` (the words that say so, or null),
 * whether it is `disabled`, and the `press` that runs it, given the place the
 * presentation held when the user opened it (records/history.js, `readPlace`) and the key
 * that pressed the row, as Enter in the menu's search does, or null. A row that is a
 * view of the panel's own, such as Threads, has no press: the panel opens the view. A
 * row stands until what its registration returns withdraws it.
 *
 * An `exit` row is the way out of the mode the user is in, such as page search or
 * Draw mode (panel/page-keys/touch-controls.js), which stands in the panel's row before the
 * Leaf icon as a ✕. No other row stands in the panel's row: what a gesture does next, a
 * finger does on what the gesture acts on (dom/keyboard/AGENTS.md, "Touch routes").
 *
 * Each field may be a value or a function `(get: AtomRead) => T` read when the rows are
 * read, so an Effect atom reading them follows their state atoms.
 * A row whose answer moves outside the page's readings, such as a mode's way out, says
 * so with `pageControlsChanged`, which moves the rows' invalidation (state-atom.js). */
import { Schema } from "/vendor/effect-ui.js";
import { type AtomRead, invalidate, invalidation, readAtom } from "./state-atom.js";
import { capitalized } from "../lib/words.js";
import { afterScript } from "./rendering.js";
import type { WorkingPlace } from "./held-place.js";

// Where each contributor's rows stand, among the others'.
export const PAGE_CONTROL_RANK = Object.freeze({
  session: 10,
  claimant: 15,
  preview: 20,
  comment: 25,
  page: 28,
  leaf: 30,
  inspection: 32,
  share: 35,
  latest: 50,
  map: 70,
  // The page's commands reached by pointer here (touch-controls.js), among themselves
  // in the register's order.
  commands: 75,
  blanket: 80,
  versions: 90,
  keyboard: 95,
  // The way out of the mode the user is in.
  exit: 120,
});

export const PageControlGroup = Schema.Literals([
  "page",
  "navigate",
  "annotate",
  "about",
]);
export type PageControlGroup = typeof PageControlGroup.Type;

// What a row is about, which decides where a menu built from rows puts it: on the menu
// itself (`page`), behind its Navigate or Annotations entry (including navigation
// conveniences such as Page Map, Resume writing, Restore selection, and Align current
// item at top so mouse and touch users alike can reach them from the menu), or in About
// this page alone (`about`), which lists every row that copies (panel/page-inspection.js);
// the user chose that over each such copy also standing in the menu.
const rows: Map<string, PageControl & { sequence: number }> = new Map();
let sequence = 0;
const revision = invalidation();

export const PageControlFactKind = Schema.Literals([
  "code",
  "time",
  "boolean",
  "number",
]);
export type PageControlFactKind = typeof PageControlFactKind.Type;

export type PageControlFact = {
  readonly label: string;
  readonly value: string;
  readonly kind?: PageControlFactKind | undefined;
};

type PageControlField<T> = T | ((get: AtomRead) => T);

const read = <T extends string | boolean | null | undefined>(
  value: PageControlField<T>,
  get: AtomRead,
): T => (typeof value === "function" ? value(get) : value);

type PageControl = {
  key: string;
  rank: number;
  label: PageControlField<string>;
  group: PageControlField<PageControlGroup>;
  value?: PageControlField<string>;
  title?: PageControlField<string>;
  command?: string;
  keysOf?: string;
  copies?: PageControlField<string>;
  facts?: (get: AtomRead) => readonly PageControlFact[];
  offered?: PageControlField<boolean>;
  urgent?: PageControlField<string | null>;
  disabled?: PageControlField<boolean>;
  exit?: boolean;
  action?: PageControlField<string>;
  press?: (held: WorkingPlace | null, binding?: string | null) => unknown;
};

/** Register one row of the page's controls, until what this returns withdraws it. */
export function registerPageControl(row: PageControl) {
  if (!row.key || !Number.isFinite(row.rank) || !row.label)
    throw new TypeError(
      `Page control ${row.key} needs a key, a numeric rank and a label`,
    );
  if (rows.has(row.key)) throw new TypeError(`Page control ${row.key} is registered`);
  const registered = Object.freeze({ ...row, sequence: sequence++ });
  rows.set(row.key, registered);
  pageControlsChanged();
  return () => {
    if (rows.get(row.key) !== registered) return;
    rows.delete(row.key);
    pageControlsChanged();
  };
}

/** The rows offered now, in rank order, each read through `get`. A row's group is read
 * only when `includeGroup` is true, since only a menu asks for the group, which can
 * force a layout; `exitOnly` evaluates only mode exit rows so resting modes do not
 * subscribe to menu-only row inputs. */
export function readPageControls(
  get: AtomRead,
  {
    includeGroup = false,
    exitOnly = false,
  }: { includeGroup?: boolean; exitOnly?: boolean } = {},
) {
  get(revision);
  return [...rows.values()]
    .filter((row) => !exitOnly || Boolean(row.exit))
    .sort((a, b) => a.rank - b.rank || a.sequence - b.sequence)
    .filter((row) => read(row.offered, get) ?? true)
    .flatMap((row) => {
      const label = read(row.label, get);
      const facts = row.facts?.(get) ?? null;
      if (facts && !facts.length) return [];
      return Object.freeze({
        key: row.key,
        label,
        value: read(row.value, get) ?? "",
        title: read(row.title, get) ?? "",
        command: row.command ?? null,
        keysOf: row.keysOf ?? null,
        group: includeGroup ? read(row.group, get) : null,
        copies: facts ? copiedFacts(label, facts) : (read(row.copies, get) ?? ""),
        facts,
        urgent: read(row.urgent, get) ?? null,
        exit: Boolean(row.exit),
        action: read(row.action, get) ?? null,
        disabled: Boolean(read(row.disabled, get)),
        press: row.press ?? null,
      });
    });
}

const copiedFacts = (label: string, facts: readonly PageControlFact[]) =>
  [
    capitalized(label),
    ...facts.map((fact) => `${fact.label.toLowerCase()}: ${fact.value}`),
  ].join("\n");

/** One-shot read of the offered page controls outside an Effect derivation. */
export const pageControls = (options?: {
  includeGroup?: boolean;
  exitOnly?: boolean;
}) => readPageControls(readAtom, options);

/** Say that a row's answer moved outside the page's readings. Several in one script are
 * heard once, when it ends. */
export const pageControlsChanged = () => afterScript(tell);
function tell() {
  invalidate(revision);
}
