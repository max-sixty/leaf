/* Compiled from effect-runtime.ts by build/typescript.mjs; edit that file. */ /* The document's Effect runtime: one shared `AtomRegistry` per document, its keyed
   invalidation (`Reactivity`, base/state-atom.js, `followKeys`), the queue of faults
   Leaf's own code meets, and the Layer every root and the document's own Layers stand
   on, which provides these, the default async scheduler and the logger.

   Every runtime surface and widget root in a document shares its `AtomRegistry`
   (readings/effect-root.ts), so `UiAtom` readers and writers operate on the same
   reactive graph while isolated documents (iframes, tests) stay apart. Code outside
   Effect UI's tree reads and writes the same registry (`documentRuntime.registry`), as
   the guide's code outside the tree does (`05_state/60_sharing-atoms.ts`). A background
   fiber runs in the Layer that owns it: a loop as long as the Layer, forked into its
   scope under `Effect.ignoreCause({ log: "Unhandled" })`, and work that plain code
   starts, through a `FiberHandle` or `FiberSet` runner (`unhandledRunner`).

   Leaf's own code reports a fault it meets by logging its Cause at Error level under a
   message that says what failed (`Effect.logError`, or `Effect.ignoreCause` given `log`
   and `message`), from a fiber that runs with this Layer. The logger offers each such
   log to the document's `Faults` queue, its one writer, and ServerClient takes each
   from it in its scope and reports it to the agent (transport/server-client.ts). The queue holds what Leaf meets before
   ServerClient starts. Errors the page's own scripts raise reach the window instead,
   where ServerClient and prepaint hear them as they come.

   Effect UI fails an instance whose view, update, Command, Subscription or Mount
   throws, as a seat whose subscription calls something that isn't there, draws it
   blank, and says so only in an Error-level log with the failure's Cause, which the
   logger offers in the same way. It does so a task later: a widget that shows and
   reports its own failure (host/widget-seat.ts, `TellTried`; lib/failure.js,
   `reportFailure`) does so in a microtask, so by then the logger finds it reported. */
import {
  AtomRegistry,
  Cause,
  Context,
  Effect,

  Layer,
  Logger,
  Queue,
  Reactivity,
  Scheduler,
} from "/vendor/effect-ui.js";
import { reportedFailure } from "../lib/failure.js";

/** A fault Leaf's own code met: the `reason` it failed with, under the `label` that
 *  says what failed. */


export class Faults extends Context.Service                            ()(
  "leaf/Faults",
) {}












// Effect's shared default async scheduler, so `Effect.runSync` used to start a fiber
// synchronously does not leak its sync scheduler (which turns `Effect.sleep(0)` and
// op-budget yields into microtasks) onto document-scoped services, and the fault queue
// wakes ServerClient's take on it.
const scheduler = Context.get(Context.empty(), Scheduler.Scheduler);
const asyncDispatcher = scheduler.makeDispatcher();
const defaultLoggers = Context.get(Context.empty(), Logger.CurrentLoggers);

const runtimes = new WeakMap                           ();

/** The shared Effect runtime for `doc`, created once per document. */
export function documentRuntimeFor(doc          )                  {
  let runtime = runtimes.get(doc);
  if (!runtime) {
    const registry = AtomRegistry.make();
    const [reactivity, faults] = Effect.runSync(
      Effect.all([Reactivity.make, Queue.unbounded       ()]).pipe(
        Effect.provideService(Scheduler.Scheduler, scheduler),
      ),
    );
    const failures = Logger.make(({ logLevel, message, cause, fiber }) => {
      if (logLevel !== "Error" && logLevel !== "Fatal") return;
      if (cause.reasons.length && Cause.hasInterruptsOnly(cause)) return;
      const label = (Array.isArray(message) ? message : [message])
        .map(String)
        .join(" ");
      const reason = cause.reasons.length ? Cause.squash(cause) : label;
      const fiberScheduler = fiber.getRef(Scheduler.Scheduler);
      const dispatcher =
        fiberScheduler.executionMode === "sync"
          ? asyncDispatcher
          : fiber.currentDispatcher;
      dispatcher.scheduleTask(() => {
        if (!reportedFailure(reason))
          Queue.offerUnsafe(faults, {
            label: label || "runtime fiber failed",
            reason,
          });
      }, 0);
    });
    const context = Context.empty().pipe(
      Context.add(AtomRegistry.AtomRegistry, registry),
      Context.add(Reactivity.Reactivity, reactivity),
      Context.add(Faults, faults),
      Context.add(Logger.CurrentLoggers, new Set([...defaultLoggers, failures])),
      Context.add(Scheduler.Scheduler, scheduler),
    );
    runtime = {
      registry,
      reactivity,
      context,
      layer: Layer.succeedContext(context),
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

const headlessDocument = {}            ;
const currentDocumentRuntime = () =>
  documentRuntimeFor(typeof document !== "undefined" ? document : headlessDocument);

/** The current page document's shared Effect runtime, resolved lazily so DOM-less
 *  modules and tests can import the runtime graph without `document`. */
export const documentRuntime                  = {
  get registry() {
    return currentDocumentRuntime().registry;
  },
  get reactivity() {
    return currentDocumentRuntime().reactivity;
  },
  get context() {
    return currentDocumentRuntime().context;
  },
  get layer() {
    return currentDocumentRuntime().layer;
  },
};
