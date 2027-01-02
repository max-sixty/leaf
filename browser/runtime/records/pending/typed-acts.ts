/* What the keys of a run recorded while the run may yet be a sentence
   (panel/page-keys/typed-run-hold.ts). Each act is drawn as it is made and waits here,
   ahead of the log: `release` sends them, and `drop` forgets them, so neither the log nor
   the agent hears of an act that was a letter. */
import type { Sent } from "./dispatch.js";

let holding = false;
let held: Sent[] = [];
let door: Readonly<{ send: () => void; forget: (sent: Sent) => void }> | null = null;

export const typedActs = {
  /** The queue that sends them (host/delivery.ts). */
  through: (queue: NonNullable<typeof door>) => void (door = queue),
  /** Whether an act made now waits, which holds `sent` where it does. */
  keeps: (sent: Sent) => holding && held.push(sent) > 0,
  waits: (attempt: string) => held.some(({ event }) => event.attempt === attempt),
  hold: () => void (holding = true),
  release: () => {
    holding = false;
    if (!held.length) return;
    held = [];
    door?.send();
  },
  drop: () => {
    holding = false;
    // Newest first, so an act goes before one it was made on.
    for (const sent of held.splice(0).reverse()) door?.forget(sent);
  },
};
