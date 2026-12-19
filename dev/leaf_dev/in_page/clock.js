/* Compiled from clock.ts by build/typescript.mjs; edit that file. */ /* The runtime's shared clock (host/state-feed.ts), whose tick a test waits out. */
import { onClockTick } from "/runtime/check-api.js";

let ticked = false;

/** Wait for the clock's next tick, and any deferred projection it runs, to finish;
 *  `hasTicked` says when it has. */
export function awaitTick()       {
  ticked = false;
  const stop = onClockTick(() => {
    stop();
    ticked = true;
  });
}

/** Whether the clock has ticked since `awaitTick`. */
export function hasTicked()          {
  return ticked;
}

/** An element class that draws as the clock ticks, where what it shows has moved: it
 *  calls `paint` as it joins the page, and at each tick (`onClockTick`) at which `shows`
 *  reads a value it has not drawn, until it leaves the page. */
export function drawnByTheClock(
  shows              ,
  paint                                ,
) {
  return class extends HTMLElement {
    #drawn                = null;
    #stop                      = null;
    #paint = () => {
      if (this.#drawn === shows()) return;
      this.#drawn = shows();
      paint(this);
    };
    connectedCallback() {
      this.#paint();
      const stop = onClockTick(this.#paint);
      this.#stop = () => void stop();
    }
    disconnectedCallback() {
      this.#stop?.();
      this.#stop = null;
    }
  };
}
