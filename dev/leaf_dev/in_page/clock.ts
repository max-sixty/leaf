/* The runtime's shared clock (host/state-feed.ts), whose tick a test waits out. */
import { onClockTick } from "/runtime/check-api.js";

let ticked = false;

/** Wait for the clock's next tick, and any deferred projection it runs, to finish;
 *  `hasTicked` says when it has. */
export function awaitTick(): void {
  ticked = false;
  const stop = onClockTick(() => {
    stop();
    ticked = true;
  });
}

/** Whether the clock has ticked since `awaitTick`. */
export function hasTicked(): boolean {
  return ticked;
}
