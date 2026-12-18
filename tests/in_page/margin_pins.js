/* Compiled from margin_pins.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/margin/test_pins.py and its journeys namesake do inside the
   page. */
import {             stand } from "../../dev/leaf_dev/in_page/contributions.js";

/** A row by contribution on each element `keys` names, keyed `seat-<key>`, holding
 *  `entries` actions; a key already holding a row redraws it with that many. */
export function seatRows(keys                   , entries        )       {
  for (const key of keys) {
    const row          = [];
    for (let i = 0; i < entries; i++)
      row.push({
        key: `go${i}`,
        glyph: String.fromCharCode(65 + i),
        label: `Go ${key} ${i}`,
      });
    stand(`seat-${key}`, key, { entries: row });
  }
}
