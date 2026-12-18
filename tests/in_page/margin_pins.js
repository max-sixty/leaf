/* Compiled from margin_pins.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/margin/test_pins.py and its journeys namesake do inside the
   page. */
import {             stand, update } from "../../dev/leaf_dev/in_page/contributions.js";

// How many actions the row on each element holds.
const rows = new Map                ();

/** A row by contribution on each element `keys` names, keyed `seat-<key>`, holding
 *  `entries` actions; a key already holding a row redraws it with that many. */
export function seatRows(keys                   , entries        )       {
  for (const key of keys) {
    const held = rows.has(key);
    rows.set(key, entries);
    if (held) {
      update(`seat-${key}`);
      continue;
    }
    stand(`seat-${key}`, key, () => ({
      entries: Array.from(
        { length: rows.get(key) ?? 0 },
        (_, i)        => ({
          key: `go${i}`,
          glyph: String.fromCharCode(65 + i),
          label: `Go ${key} ${i}`,
        }),
      ),
    }));
  }
}
