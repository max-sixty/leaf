/* Compiled from render_words_watch.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/render-words-watch.spec.ts runs inside the page: rendering work
   scheduled by each of the runtime's schedulers (lib/frame-pass.ts, `nextRender`;
   base/rendering.ts, `afterScript`), as a press or nothing at all asks for it. */
import { afterScript } from "/runtime/check-api.js";
import { nextRender } from "/runtime/lib/frame-pass.js";



// A schedule of `scheduler`'s, which runs the job it is given as that scheduler runs
// rendering work.
function scheduling(scheduler           )                               {
  if (scheduler === "nextRender") return (job) => void nextRender(() => job());
  return (job) => afterScript(job);
}

// The input watch's own capture of passive work (tests/input_work_watch.js), which
// makes work it wraps run with no input as its cause.
function capture(work            )             {
  const watch          = Reflect.get(window, "lfInputWork");
  const captureOf =
    typeof watch === "object" && watch !== null ? Reflect.get(watch, "capture") : null;
  if (typeof captureOf !== "function") throw new Error("the input watch is not loaded");
  const captured          = Reflect.apply(captureOf, watch, [work]);
  if (typeof captured !== "function")
    throw new Error("the input watch captured nothing");
  return () => void Reflect.apply(captured, undefined, []);
}

/** Have `send`'s next click schedule, through `scheduler`, the removal of the field
 *  `#native`, and in the same task run work captured with no input that schedules the
 *  removal of `#passive` the same way, before the press's own job with `order`
 *  `passive-first` or after it with `input-first`, so one pass runs both. */
export function coalesceOnSend(
  send         ,
  scheduler           ,
  order                                 ,
)       {
  const schedule = scheduling(scheduler);
  const remove = (id                      ) => () =>
    document.getElementById(id)?.remove();
  const passive = capture(() => schedule(remove("passive")));
  send.addEventListener(
    "click",
    () => {
      if (order === "passive-first") passive();
      schedule(remove("native"));
      if (order === "input-first") passive();
    },
    { once: true },
  );
}

let finishTail                      = null;

/** Have `send`'s next click schedule, through `scheduler`, a job that awaits a native
 *  promise, which `finishTail` settles, and only then removes the field `#field`. */
export function tailOnSend(send         , scheduler           )       {
  finishTail = null;
  const schedule = scheduling(scheduler);
  send.addEventListener(
    "click",
    () =>
      schedule(async () => {
        await new Promise      ((resolve) => (finishTail = resolve));
        document.getElementById("field")?.remove();
      }),
    { once: true },
  );
}

/** Whether the job `tailOnSend` scheduled waits on its native promise. */
export function tailWaits()          {
  return finishTail !== null;
}

/** Settle the native promise the scheduled job awaits. */
export function finish()       {
  if (!finishTail) throw new Error("no scheduled job awaits");
  finishTail();
}
