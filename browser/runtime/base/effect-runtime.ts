/* Document-scoped Effect runtime: one shared `AtomRegistry`, one document `Scope` for
   background runtime fibers and `FiberHandle`s, and one defect reporter.

   Every runtime surface and widget root in a document shares its `AtomRegistry`
   (readings/effect-root.ts), so `UiAtom` readers and writers operate on the same
   reactive graph while isolated documents (iframes, tests) stay apart. Background
   fibers running outside a root Layer use `documentRuntime.fork(...)` or
   `documentRuntime.makeHandle(...)` instead of wiring per-module `Effect.runCallback`
   defect handlers or manual cancel slots: unexpected non-interrupt failures route to one
   central reporter (`setDefectReporter`, wired to `LayerClient.reportCarried`), and
   `close()` closes the document's `Scope` to cancel every active fiber synchronously.

   Effect UI fails an instance whose view, update, Command, Subscription or Mount
   throws, as a seat whose subscription calls something that isn't there, draws it
   blank, and says so only in an Error-level log with the failure's Cause. The
   runtime's layer, which every root in the document stands on (readings/effect-root.ts),
   adds a logger that hands each such log to the same reporter, a task later: a widget
   that shows and reports its own failure (host/widget-seat.ts, `handleFailure`;
   lib/failure.js, `reportFailure`) does so in a microtask, so by then the logger finds
   it reported. */
import {
  AtomRegistry,
  Cause,
  Context,
  Effect,
  Exit,
  Fiber,
  FiberHandle,
  Layer,
  Logger,
  Scheduler,
  Scope,
  Supervisor,
} from "/vendor/effect-ui.js";
import { reportedFailure } from "../lib/failure.js";

export type DefectReporter = (error: unknown, label?: string) => void;

export interface DocumentFiberHandle {
  run(
    effect: Effect.Effect<void, never, AtomRegistry.AtomRegistry>,
    options?: { readonly onlyIfMissing?: boolean },
  ): void;
  clear(): void;
}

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
  makeHandle(label?: string): DocumentFiberHandle;
  setDefectReporter(report: DefectReporter): () => void;
  reportDefect(error: unknown, label?: string): void;
  close(): void;
}

/** Create an isolated Effect runtime with its own `AtomRegistry`, document `Scope`,
 *  and defect reporter. */
export function createDocumentRuntime(): DocumentRuntime {
  const registry = AtomRegistry.make();
  // Explicit async scheduler so `Effect.runSync` used to start fibers synchronously does
  // not leak its sync scheduler (which turns `Effect.sleep(0)` and op-budget yields into
  // microtasks) onto document-scoped fibers.
  const scheduler = new Scheduler.MixedScheduler("async");
  let scope = Scope.makeUnsafe();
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
  const blocked = new Map<Fiber.Fiber<unknown, unknown>, object | undefined>();
  const isAwaited = (fiber: Fiber.Fiber<unknown, unknown>) => {
    for (const target of blocked.values()) {
      if (
        target === fiber ||
        (target instanceof Set && target.has(fiber)) ||
        (Array.isArray(target) && target.includes(fiber))
      )
        return true;
    }
    return false;
  };
  const unhandledDefects: Supervisor.Supervisor = {
    onStart() {},
    onBlock(fiber, blockedOn) {
      blocked.set(fiber, blockedOn);
    },
    onUnblock(fiber) {
      blocked.delete(fiber);
    },
    onEnd(fiber, exit) {
      blocked.delete(fiber);
      if (!Exit.isFailure(exit) || !Cause.hasDies(exit.cause)) return;
      if (isAwaited(fiber)) return;
      // Log against the exiting fiber's loggers (`failures` below) while clearing its
      // Supervisor so logging itself never re-enters this hook.
      const context = Context.add(fiber.context, Supervisor.Supervisor, undefined);
      Effect.runSync(Effect.logError(exit.cause).pipe(Effect.provideContext(context)));
    },
  };
  const layer = Layer.mergeAll(
    Layer.succeed(AtomRegistry.AtomRegistry, registry),
    Logger.layer([failures], { mergeWithExisting: true }),
    Layer.succeed(Scheduler.Scheduler, scheduler),
    Supervisor.layer(unhandledDefects),
  );

  const observe = <A, E>(
    effect: Effect.Effect<A, E, AtomRegistry.AtomRegistry>,
    label?: string,
    onExit?: (exit: Exit.Exit<A, E>) => void,
  ) =>
    Effect.provideService(effect, AtomRegistry.AtomRegistry, registry).pipe(
      Effect.onExit((exit) => {
        if (onExit) return Effect.sync(() => onExit(exit));
        if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause))
          return Effect.sync(() => reportDefect(Cause.squash(exit.cause), label));
        return Effect.void;
      }),
    );

  const fork = (<A = void, E = never>(
    effect: Effect.Effect<A, E, AtomRegistry.AtomRegistry>,
    options?: string | { label?: string; onExit?: (exit: Exit.Exit<A, E>) => void },
  ) => {
    const label = typeof options === "string" ? options : options?.label;
    const onExit = typeof options === "string" ? undefined : options?.onExit;
    const fiber = Effect.runSync(
      Effect.forkIn(observe(effect, label, onExit), scope, {
        startImmediately: true,
      }).pipe(
        Effect.provideService(Scheduler.Scheduler, scheduler),
        Effect.provideService(Supervisor.Supervisor, undefined),
      ),
    );
    return () => {
      fiber.interruptUnsafe();
    };
  }) as DocumentRuntime["fork"];

  const makeHandle = (label?: string): DocumentFiberHandle => {
    const handle = Effect.runSync(
      FiberHandle.make<unknown, unknown>().pipe(Scope.provide(scope)),
    );
    const run = Effect.runSync(
      FiberHandle.runtime(handle)<never>().pipe(
        Effect.provideService(Scheduler.Scheduler, scheduler),
        Effect.provideService(Supervisor.Supervisor, undefined),
      ),
    );
    return {
      run(effect, options) {
        run(observe(effect, label), options);
      },
      clear() {
        Effect.runFork(FiberHandle.clear(handle));
      },
    };
  };

  return {
    registry,
    layer,
    fork,
    makeHandle,
    setDefectReporter(report) {
      const previous = reportDefect;
      reportDefect = report;
      return () => {
        reportDefect = previous;
      };
    },
    reportDefect(error, label) {
      reportDefect(error, label);
    },
    close() {
      const closing = scope;
      scope = Scope.makeUnsafe();
      Effect.runFork(Scope.close(closing, Exit.void));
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

/** UI rendering and Component Command scheduler kept strictly on Effect UI roots. */
export const syncScheduler: Scheduler.Scheduler = new Scheduler.MixedScheduler("sync");

/** The current page document's shared Effect runtime. */
export const documentRuntime: DocumentRuntime = documentRuntimeFor(document);
