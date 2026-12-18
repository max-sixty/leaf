/* Compiled from render_words_watch.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/test_render_words_watch.py runs inside the page: rendering work
   scheduled by each of the runtime's schedulers (lib/frame-pass.ts, `nextRender`;
   base/rendering.ts, `afterScript`; and a presenter's stage of the document's pass,
   base/presentation.ts), as a press or nothing at all asks for it. */
import { afterScript, createDocumentPass } from "/runtime/check-api.js";
import { nextRender } from "/runtime/lib/frame-pass.js";
import { bindQueuedWork } from "/runtime/lib/queued-work.js";





// A schedule of `scheduler`'s, which runs the job it is given as that scheduler runs
// rendering work.
function scheduling(scheduler           )                               {
  if (scheduler === "nextRender") return (job) => void nextRender(() => job());
  if (scheduler === "afterScript") return (job) => afterScript(job);
  const presentations = createDocumentPass({ bindJob: bindQueuedWork });
  // This test observes scheduling, so a ticket that accepts the paint is enough: a
  // partial `Handle`, of which a stage's claim calls only `present`.
  const attach = () =>
    ({ present: () => ({ resolve: () => {}, ready: Promise.resolve() }) })          ;
  return (job) => void presentations.stage({ attach, paint: () => job() }).claim(null);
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

let done = { native: false, passive: false };

/** Have `send`'s next click schedule, through `scheduler`, the removal of the field
 *  `#native`, and in the same task run work captured with no input that schedules the
 *  removal of `#passive` the same way, before the press's own job with `order`
 *  `passive-first` or after it with `input-first`, so one pass runs both. */
export function coalesceOnSend(
  send         ,
  scheduler           ,
  order                                 ,
)       {
  done = { native: false, passive: false };
  const schedule = scheduling(scheduler);
  const remove = (id                      ) => () => {
    document.getElementById(id)?.remove();
    done[id] = true;
  };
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

/** Whether both removals `coalesceOnSend` scheduled have run. */
export function bothRemoved()          {
  return done.native && done.passive;
}

let finishTail                      = null;
let tailDone = false;

/** Have `send`'s next click schedule, through `scheduler`, a job that awaits a native
 *  promise, which `finishTail` settles, and only then removes the field `#field`. */
export function tailOnSend(send         , scheduler           )       {
  finishTail = null;
  tailDone = false;
  const schedule = scheduling(scheduler);
  send.addEventListener(
    "click",
    () =>
      schedule(async () => {
        await new Promise      ((resolve) => (finishTail = resolve));
        document.getElementById("field")?.remove();
        tailDone = true;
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

/** Whether the job `tailOnSend` scheduled has removed its field. */
export function tailRemoved()          {
  return tailDone;
}
