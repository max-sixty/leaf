/* Document-scoped Effect runtime: one shared `AtomRegistry`, one document `Scope` for
   background runtime fibers and `FiberHandle`s, and one defect reporter.

   Every runtime surface and widget root in a document shares its `AtomRegistry`
   (readings/effect-root.ts), so `UiAtom` readers and writers operate on the same
   reactive graph while isolated documents (iframes, tests) stay apart. Background
   loops (state-feed, live-leaves, interaction-log, drafts, delivery, user-view) run
   through `documentRuntime.fork(...)` or `documentRuntime.makeHandle(...)` instead of
   wiring per-module `Effect.runCallback` defect handlers or manual cancel slots:
   unexpected non-interrupt failures route to one central reporter (wired to
   `reportCarried` when the application mounts), and `close()` closes the document's
   `Scope` to cancel every active fiber synchronously. `makeHandle` is a transitional
   seam for module-level singletons until the composition-root transition moves each
   transport loop into a scoped Layer service that owns its own `FiberHandle`.

   Effect UI fails an instance whose view, update, Command, Subscription or Mount
   throws, as a seat whose subscription calls something that isn't there, draws it
   blank, and says so only in an Error-level log with the failure's Cause. The
   runtime's layer, which every root in the document stands on (readings/effect-root.ts),
   adds a logger that hands each such log to the same reporter, a task later: a widget
   that shows and reports its own failure (host/widget-seat.ts, `handleFailure`;
   lib/failure.js, `reportFailure`) does so in a microtask, so by then the logger finds
   it reported. */
import {
  type Atom,
  AtomRegistry,
  Cause,
  Context,
  Effect,
  Exit,
  FiberHandle,
  Layer,
  Logger,
  Scheduler,
  Scope,
} from "/vendor/effect-ui.js";
import { reportedFailure } from "../lib/failure.js";

const defaultDefect = (error: unknown) => {
  if (typeof reportError === "function") reportError(error);
  else console.error(error);
};

export const DefectReporter = Context.Reference<
  (error: unknown, label?: string) => void
>("leaf/DefectReporter", {
  defaultValue: () => defaultDefect,
});

export interface DocumentFiberHandle {
  run(
    effect: Effect.Effect<void, never, AtomRegistry.AtomRegistry>,
    options?: { readonly onlyIfMissing?: boolean },
  ): void;
  clear(): void;
}

export interface DocumentRuntime {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly context: Context.Context<AtomRegistry.AtomRegistry>;
  provideLayer<A>(layer: Layer.Layer<A, never, AtomRegistry.AtomRegistry>): () => void;
  provideLayerAsync<A>(
    layer: Layer.Layer<A, never, AtomRegistry.AtomRegistry>,
  ): Promise<() => void>;
  observe<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    label?: string,
  ): Effect.Effect<A, E, R>;
  fork(
    effect: Effect.Effect<void, never, AtomRegistry.AtomRegistry>,
    label?: string,
  ): () => void;
  fork<A, E>(
    effect: Effect.Effect<A, E, AtomRegistry.AtomRegistry>,
    options: { label?: string; onExit: (exit: Exit.Exit<A, E>) => void },
  ): () => void;
  makeHandle(label?: string): DocumentFiberHandle;
  runner(label?: string): Effect.Effect<DocumentFiberHandle, never, Scope.Scope>;
  launch(
    layer: Layer.Layer<never, never, AtomRegistry.AtomRegistry>,
    label?: string,
  ): () => void;
  reportDefect(error: unknown, label?: string): void;
  close(): void;
}

/** Create an isolated Effect runtime with its own `AtomRegistry`, document `Scope`,
 *  shared context, and defect reporter. */
export function createDocumentRuntime(): DocumentRuntime {
  const registry = AtomRegistry.make();
  // Explicit async scheduler so `Effect.runSync` used to start fibers synchronously does
  // not leak its sync scheduler (which turns `Effect.sleep(0)` and op-budget yields into
  // microtasks) onto document-scoped fibers.
  const scheduler = new Scheduler.MixedScheduler("async");
  let scope = Scope.makeUnsafe();
  let context: Context.Context<AtomRegistry.AtomRegistry>;
  const reportDefect = (error: unknown, label?: string) =>
    Context.get(context, DefectReporter)(error, label);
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
  context = Effect.runSync(
    Layer.buildWithScope(layer, Scope.makeUnsafe()),
  ) as Context.Context<AtomRegistry.AtomRegistry>;

  const observe = <A, E, R>(
    effect: Effect.Effect<A, E, R>,
    label?: string,
    onExit?: (exit: Exit.Exit<A, E>) => void,
  ): Effect.Effect<A, E, R> =>
    effect.pipe(
      Effect.onExit((exit) => {
        if (onExit) return Effect.sync(() => onExit(exit));
        if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause))
          return Effect.sync(() => reportDefect(Cause.squash(exit.cause), label));
        return Effect.void;
      }),
    );

  const buildLayer = <A>(extra: Layer.Layer<A, never, AtomRegistry.AtomRegistry>) =>
    Layer.buildWithScope(
      extra.pipe(Layer.provideMerge(Layer.succeedContext(context))),
      Scope.makeUnsafe(),
    );

  const setContext = (next: Context.Context<never>) => {
    const previous = context;
    context = next as Context.Context<AtomRegistry.AtomRegistry>;
    return () => {
      context = previous;
    };
  };

  const provideLayer = <A>(extra: Layer.Layer<A, never, AtomRegistry.AtomRegistry>) =>
    setContext(Effect.runSync(buildLayer(extra)));

  const provideLayerAsync = async <A>(
    extra: Layer.Layer<A, never, AtomRegistry.AtomRegistry>,
  ) => setContext(await Effect.runPromise(buildLayer(extra)));

  const fork = (<A = void, E = never>(
    effect: Effect.Effect<A, E, AtomRegistry.AtomRegistry>,
    options?: string | { label?: string; onExit?: (exit: Exit.Exit<A, E>) => void },
  ) => {
    const label = typeof options === "string" ? options : options?.label;
    const onExit = typeof options === "string" ? undefined : options?.onExit;
    const fiber = Effect.runSync(
      Effect.forkIn(
        Effect.provideService(
          observe(effect, label, onExit),
          AtomRegistry.AtomRegistry,
          registry,
        ),
        scope,
        { startImmediately: true },
      ).pipe(Effect.provideService(Scheduler.Scheduler, scheduler)),
    );
    return () => {
      fiber.interruptUnsafe();
    };
  }) as DocumentRuntime["fork"];

  const scopedHandle = (
    handle: FiberHandle.FiberHandle<unknown, unknown>,
    label?: string,
  ): Effect.Effect<DocumentFiberHandle> =>
    FiberHandle.runtime(handle)<never>().pipe(
      Effect.provideService(Scheduler.Scheduler, scheduler),
      Effect.map((run) => ({
        run(effect, options) {
          run(
            Effect.provideService(
              observe(effect, label),
              AtomRegistry.AtomRegistry,
              registry,
            ),
            options,
          );
        },
        clear() {
          Effect.runFork(FiberHandle.clear(handle));
        },
      })),
    );

  const runner = (
    label?: string,
  ): Effect.Effect<DocumentFiberHandle, never, Scope.Scope> =>
    FiberHandle.make<unknown, unknown>().pipe(
      Effect.andThen((handle) => scopedHandle(handle, label)),
    );

  const makeHandle = (label?: string): DocumentFiberHandle =>
    Effect.runSync(runner(label).pipe(Scope.provide(scope)));

  const launch = (
    background: Layer.Layer<never, never, AtomRegistry.AtomRegistry>,
    label?: string,
  ) => fork(Layer.launch(background), label);

  return {
    registry,
    get context() {
      return context;
    },
    provideLayer,
    provideLayerAsync,
    observe,
    fork,
    makeHandle,
    runner,
    launch,
    reportDefect,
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

/** The current page document's shared Effect runtime. */
export const documentRuntime: DocumentRuntime = documentRuntimeFor(document);

/** Subscribe to `documentRuntime`'s shared Effect `Atom`, routing any throwing listener
 *  to `documentRuntime.reportDefect` so one failing reader neither reaches the caller's
 *  `set` nor blocks sibling subscribers. */
export function subscribeIsolated<A>(
  atom: Atom.Atom<A>,
  listener: (value: A) => void,
  options?: { readonly immediate?: boolean },
): () => void {
  return documentRuntime.registry.subscribe(
    atom,
    (value) => {
      try {
        listener(value);
      } catch (error) {
        documentRuntime.reportDefect(error, "Atom subscriber failed");
      }
    },
    options,
  );
}
