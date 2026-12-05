/* Document-scoped Effect runtime: one shared `AtomRegistry`, one active-fiber
   registry for background runtime loops, and one defect reporter.

   Every runtime surface and widget root in a document shares its `AtomRegistry`
   (readings/effect-root.ts), so `UiAtom` readers and writers operate on the same
   reactive graph while isolated documents (iframes, tests) stay apart. Background
   loops (state-feed, live-leaves, interaction-log, user-view) fork through
   `documentRuntime.fork(...)` instead of wiring per-module `Effect.runCallback`
   defect handlers: unexpected non-interrupt failures route to one central reporter
   (wired to `reportCarried` when the application mounts), and `close()` cancels
   every active fiber synchronously.

   Effect UI fails an instance whose view, update, Command, Subscription or Mount
   throws, as a seat whose subscription calls something that isn't there, draws it
   blank, and says so only in an Error-level log with the failure's Cause. The
   runtime's layer, which every root in the document stands on (readings/effect-root.ts),
   adds a logger that hands each such log to the same reporter, a task later: a widget
   that shows and reports its own failure (effect-widget.ts, `fell`; lib/failure.js,
   `reportFailure`) does so in a microtask, so by then the logger finds it reported,
   on a page without Leaf too. */
import { AtomRegistry, Cause, Effect, Exit, Layer, Logger } from "/vendor/effect-ui.js";
import { reportedFailure } from "../lib/failure.js";

export type DefectReporter = (error: unknown, label?: string) => void;

export interface DocumentRuntime {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly layer: Layer.Layer<AtomRegistry.AtomRegistry>;
  fork(
    effect: Effect.Effect<void, never, AtomRegistry.AtomRegistry>,
    label?: string,
  ): () => void;
  fork<A, E>(
    effect: Effect.Effect<A, E, AtomRegistry.AtomRegistry>,
    options: { label?: string; onExit: (exit: Exit.Exit<A, E>) => void },
  ): () => void;
  setDefectReporter(report: DefectReporter): void;
  close(): void;
}

/** Create an isolated Effect runtime with its own `AtomRegistry`, active-fiber set,
 *  and defect reporter. */
export function createDocumentRuntime(): DocumentRuntime {
  const registry = AtomRegistry.make();
  const active = new Set<() => void>();
  let generation = 0;
  let reportDefect: DefectReporter = (error) => {
    if (typeof reportError === "function") reportError(error);
    else console.error(error);
  };
  const failures = Logger.make(({ logLevel, message, cause }) => {
    if (logLevel !== "Error" && logLevel !== "Fatal") return;
    if (cause.reasons.length && Cause.hasInterruptsOnly(cause)) return;
    const label = (Array.isArray(message) ? message : [message]).map(String).join(" ");
    const reason = cause.reasons.length ? Cause.squash(cause) : label;
    setTimeout(() => reportedFailure(reason) || reportDefect(reason, label));
  });
  const layer = Layer.mergeAll(
    Layer.succeed(AtomRegistry.AtomRegistry, registry),
    Logger.layer([failures], { mergeWithExisting: true }),
  );

  const fork = (<A = void, E = never>(
    effect: Effect.Effect<A, E, AtomRegistry.AtomRegistry>,
    options?: string | { label?: string; onExit?: (exit: Exit.Exit<A, E>) => void },
  ) => {
    const label = typeof options === "string" ? options : options?.label;
    const onExit = typeof options === "string" ? undefined : options?.onExit;
    const epoch = generation;
    let done = false;
    let stop: (() => void) | null = null;
    const cancel = () => {
      if (done) return;
      done = true;
      active.delete(cancel);
      stop?.();
    };
    stop = Effect.runCallback(
      Effect.provideService(effect, AtomRegistry.AtomRegistry, registry),
      {
        onExit: (exit) => {
          done = true;
          active.delete(cancel);
          if (onExit) onExit(exit);
          else if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause))
            reportDefect(Cause.squash(exit.cause), label);
        },
      },
    );
    if (generation !== epoch) cancel();
    else if (!done) active.add(cancel);
    return cancel;
  }) as DocumentRuntime["fork"];

  return {
    registry,
    layer,
    fork,
    setDefectReporter(report) {
      reportDefect = report;
    },
    close() {
      generation += 1;
      for (const cancel of [...active]) cancel();
      active.clear();
      registry.reset();
    },
  };
}

const runtimes = new WeakMap<Document, DocumentRuntime>();

/** The shared Effect runtime for `doc`, created once per document. */
export function documentRuntimeFor(doc: Document): DocumentRuntime {
  let runtime = runtimes.get(doc);
  if (!runtime) {
    runtime = createDocumentRuntime();
    runtimes.set(doc, runtime);
  }
  return runtime;
}

/** The current page document's shared Effect runtime. */
export const documentRuntime: DocumentRuntime = documentRuntimeFor(document);
