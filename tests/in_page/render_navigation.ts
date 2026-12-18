/* The keys tests/journeys/test_render_navigation.py gives an element of its own
   (keyboard.ts, `giveKeys`), as an owner outside Effect UI does. */
import { giveKeys } from "./keyboard.js";

/** Give `QUICK_KEYS_PAGE`'s sample its command by `1`, which puts the user in its
 *  note. */
export function giveSampleKeys(sample: HTMLElement): void {
  giveKeys(sample, {
    title: "In the note sample",
    rows: [
      {
        command: "note.focus",
        keys: ["1"],
        title: "Write note",
        description: "Focus the sample note",
        run: () => sample.querySelector<HTMLElement>("#shortcut-note")?.focus(),
      },
    ],
  });
}
