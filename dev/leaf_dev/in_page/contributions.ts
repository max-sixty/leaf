/* Contributions a test or a tool stands on a page's elements, as a widget's `Contribute`
   registers its own (features/contributions.ts), and the one place their bookkeeping
   lives: each stands by its key, and is updated, withdrawn and its presses read by that
   key. A test file's own module states a contribution's reading, typed by `Reading`,
   with `stand`; Python updates, withdraws and reads it by key. */
import { registerContribution } from "/runtime/check-api.js";

type Contribution = Parameters<typeof registerContribution>[0];
/** What a contribution's reading declares (base/contribution-model.ts, `ReadingOptions`). */
export type Reading = ReturnType<Contribution["read"]>;
/** One entry of a reading (base/contribution-model.ts, `EntryInput`). */
export type Entry = NonNullable<Reading["entries"]>[number];

/** A contribution standing on the page, through which a module reads its controls and
 *  entries or asks for the user to be put on one (features/contributions.ts). */
export type Registration = ReturnType<typeof registerContribution>;

/** Where a contribution stands: its element, or a function naming the element it
 *  stands for now, which the margin calls on each read; and, where given, the widget
 *  whose question its entries answer, as one in a thread message is. */
type Place = { target: Element | (() => Element | null); source?: Element };

type Standing = {
  place: Place;
  reading: Reading;
  pressed: (activation: string) => void;
  presses: string[];
  registration: Registration | null;
};
const standing = new Map<string, Standing>();

const standingAt = (key: string) => {
  const held = standing.get(key);
  if (!held) throw new Error(`no contribution stands under ${key}`);
  return held;
};

/** The element `id` names, which a contribution can stand on. */
export function byId(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`no element #${id}`);
  return element;
}

/** `count` details, "Detail 0" onwards, each ranked below its row's direct entries. */
export function details(count: number): Entry[] {
  return Array.from({ length: count }, (_, index): Entry => ({
    key: `detail-${index}`,
    symbol: "dot",
    label: `Detail ${index}`,
    rank: "secondary",
  }));
}

/** Stand `reading` as the contribution keyed `key` on `target`, an element or the id of
 *  one, recording each press of one of its entries by its activation (`presses`). A
 *  contribution already standing under `key` on the same element takes the new reading
 *  and publishes it, as a contributor's update does; on another element it is withdrawn
 *  first. The reading is a value rather than a callback, so `tsc` checks each literal
 *  where the caller writes it. */
export function stand(key: string, target: Element | string, reading: Reading): void {
  standAt(key, { target: typeof target === "string" ? byId(target) : target }, reading);
}

/** What else a contributor does with its contribution: `pressed` runs on each press
 *  once it is recorded, as a contributor acts on its own presses, and `focus`, given to
 *  a contribution already standing, names the entry the update publishing the new
 *  reading puts the user on, as a contributor hands the user on with it. */
type Acts = { pressed?: (activation: string) => void; focus?: string | null };

/** Stand `reading` as `stand` does, at `place`, for a contribution whose element moves
 *  or that answers a widget's question, or that acts as `acts` says. Returns its
 *  registration, for a module that reads its controls or entries or asks for the user
 *  to be put on one. */
export function standAt(
  key: string,
  place: Place,
  reading: Reading,
  { pressed = () => {}, focus = null }: Acts = {},
): Registration {
  const held = standing.get(key);
  if (
    held?.registration &&
    held.place.target === place.target &&
    held.place.source === place.source
  ) {
    held.reading = reading;
    held.pressed = pressed;
    held.registration.update({ focus });
    return held.registration;
  }
  if (focus !== null) throw new Error(`nothing stands under ${key} to hand on from`);
  if (held) withdraw(key);
  // A registration reads its contribution as it registers, so the standing is whole
  // before it.
  const fresh: Standing = { place, reading, pressed, presses: [], registration: null };
  standing.set(key, fresh);
  const registration = registerContribution({
    key,
    target: place.target,
    source: place.source ?? place.target,
    read: () => fresh.reading,
    activate: (activation) => {
      fresh.presses.push(activation);
      fresh.pressed(activation);
    },
  });
  fresh.registration = registration;
  return registration;
}

/** Have the contribution under `key` publish its reading again, putting the user on the
 *  entry `focus` names where given, as a contributor hands the user on with its
 *  update. */
export function update(key: string, focus: string | null = null): void {
  standingAt(key).registration?.update({ focus });
}

/** Withdraw the contribution under `key`. */
export function withdraw(key: string): void {
  standingAt(key).registration?.unregister();
  standing.delete(key);
}

/** Each activation a press of the contribution under `key` ran, in order. */
export function presses(key: string): string[] {
  return standingAt(key).presses;
}

/** Whether the margin draws an entry for each element `ids` names. */
export function drawn(ids: readonly string[]): boolean {
  return ids.every((id) =>
    document.querySelector(`[data-lf-margin-for="${id}"] .lf-margin-entry`),
  );
}

/** A control the catalogue of `leaf-dev margin-entries` chooses: the element it stands
 *  on, its words, the symbol or glyph it wears, how it behaves, where its row ranks it,
 *  its tone, whether it is an open disclosure, and the count it wears, null for none. */
type Control = {
  id: string;
  label: string;
  symbol: string | null;
  glyph: string | null;
  behavior: NonNullable<Entry["behavior"]>;
  rank: NonNullable<Entry["rank"]>;
  tone: NonNullable<Entry["tone"]>;
  expanded: boolean;
  count: number | null;
};

/** Stand each of `controls` on its element, keyed `entry-<id>`, its entry keyed by the
 *  element's id. */
export function contributeControls(controls: readonly Control[]): void {
  for (const control of controls) {
    const entry: Entry = {
      key: control.id,
      label: control.label,
      symbol: control.symbol,
      glyph: control.glyph,
      behavior: control.behavior,
      rank: control.rank,
      tone: control.tone,
      relation: control.expanded
        ? { kind: "element", id: control.id, expanded: true }
        : null,
    };
    if (control.count !== null) entry.count = control.count;
    stand(`entry-${control.id}`, control.id, { entries: [entry] });
  }
}
