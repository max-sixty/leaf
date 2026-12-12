/* Compiled from effect-runtime.ts by build/typescript.mjs; edit that file. */ /* The document's Effect runtime: one shared `AtomRegistry` per document, and the Layer
   every root and the document's own Layers stand on, which provides that registry, the
   default async scheduler and the logger that reports faults.

   Every runtime surface and widget root in a document shares its `AtomRegistry`
   (readings/effect-root.ts), so `UiAtom` readers and writers operate on the same
   reactive graph while isolated documents (iframes, tests) stay apart. Code outside
   Effect UI's tree reads and writes the same registry (`documentRuntime.registry`), as
   the guide's code outside the tree does (`05_state/60_sharing-atoms.ts`). A background
   fiber runs in the Layer that owns it, through a `FiberHandle` or `FiberSet` runner
   (`unhandledRunner`).

   Effect UI fails an instance whose view, update, Command, Subscription or Mount
   throws, as a seat whose subscription calls something that isn't there, draws it
   blank, and says so only in an Error-level log with the failure's Cause. The logger
   dispatches each such log as the window's `error` event, named for the log's message
   (lib/failure.js, `reportFault`), which LayerClient hears with every other error that
   reaches the window (transport/layer-client.ts). It does so a task later: a widget that shows and reports
   its own failure (host/widget-seat.ts, `handleFailure`; lib/failure.js,
   `reportFailure`) does so in a microtask, so by then the logger finds it reported. */
import {
  AtomRegistry,
  Cause,
  Context,
  Effect,

  Layer,
  Logger,
  Scheduler,
} from "/vendor/effect-ui.js";
import { reportFault, reportedFailure } from "../lib/failure.js";






const failures = Logger.make(({ logLevel, message, cause }) => {
  if (logLevel !== "Error" && logLevel !== "Fatal") return;
  if (cause.reasons.length && Cause.hasInterruptsOnly(cause)) return;
  const label = (Array.isArray(message) ? message : [message]).map(String).join(" ");
  const reason = cause.reasons.length ? Cause.squash(cause) : label;
  setTimeout(() => {
    if (!reportedFailure(reason)) reportFault(label || "runtime fiber failed", reason);
  });
});

// Effect's shared default async scheduler, so `Effect.runSync` used to start a fiber
// synchronously does not leak its sync scheduler (which turns `Effect.sleep(0)` and
// op-budget yields into microtasks) onto document-scoped services.
const scheduler = Context.get(Context.empty(), Scheduler.Scheduler);

const runtimes = new WeakMap                           ();

/** The shared Effect runtime for `doc`, created once per document. */
export function documentRuntimeFor(doc          )                  {
  let runtime = runtimes.get(doc);
  if (!runtime) {
    const registry = AtomRegistry.make();
    runtime = {
      registry,
      layer: Layer.mergeAll(
        Layer.succeed(AtomRegistry.AtomRegistry, registry),
        Logger.layer([failures], { mergeWithExisting: true }),
        Layer.succeed(Scheduler.Scheduler, scheduler),
      ),
    };
    runtimes.set(doc, runtime);
  }
  return runtime;
}

const UNHANDLED = { log: "Unhandled" }         ;

/** Wrap a background `FiberHandle` or `FiberSet` runner so failures and defects no
 *  caller awaits log at `Effect.UnhandledLogLevel`, which the logger reports. */
export const unhandledRunner =
           (
    run


                                 ,
  ) =>
        (effect                        , options       ) =>
    run(Effect.ignoreCause(effect, UNHANDLED), options);

/** Wrap a keyed `FiberMap` runner (`run(key, effect, options)`) identically. */
export const unhandledKeyedRunner =
              (
    run



                                 ,
  ) =>
        (key   , effect                        , options       ) =>
    run(key, Effect.ignoreCause(effect, UNHANDLED), options);

/** UI rendering and Component Command scheduler kept strictly on Effect UI roots. */
export const syncScheduler                      = new Scheduler.MixedScheduler("sync");

/** The current page document's shared Effect runtime. */
export const documentRuntime                  = documentRuntimeFor(document);
