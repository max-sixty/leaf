/* What tests/browser/margin/test_pins.py and its journeys namesake do inside the
   page. */
import { registerContribution } from "/runtime/check-api.js";

// A row's registration reads its entries as it registers, so the row stands before it.
type Row = {
  entries: number;
  registration: ReturnType<typeof registerContribution> | null;
};
const rows = new Map<string, Row>();

/** A row by contribution on each element `keys` names, holding `entries` actions; a
 *  key already holding a row redraws it with that many. */
export function seatRows(keys: readonly string[], entries: number): void {
  for (const key of keys) {
    const held = rows.get(key);
    if (held) {
      held.entries = entries;
      held.registration?.update();
      continue;
    }
    const target = document.getElementById(key);
    if (!target) throw new Error(`no element #${key}`);
    const row: Row = { entries, registration: null };
    row.registration = registerContribution({
      key: `seat-${key}`,
      target,
      read: () => ({
        entries: Array.from({ length: row.entries }, (_, i) => ({
          key: `go${i}`,
          glyph: String.fromCharCode(65 + i),
          label: `Go ${key} ${i}`,
        })),
      }),
      activate: () => {},
    });
    rows.set(key, row);
  }
}

/** Withdraw the row `seatRows` stood on the element `key` names. */
export function withdrawRow(key: string): void {
  const held = rows.get(key);
  if (!held) throw new Error(`no row stands on #${key}`);
  held.registration?.unregister();
  rows.delete(key);
}
