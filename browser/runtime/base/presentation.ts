/** Presentation completion has one record per connected region. A publication seals
 * the set of synchronous claims; later descendants and replacement renderers can
 * reopen it. Unchanged regions carry their completion into the next publication.
 * Scoped readers wait only for the regions they need. Renderer/ticket identity
 * rejects stale completions without storing a second copy of semantic state.
 *
 * A departure stays pending for its microtask so a synchronous replacement cannot
 * briefly acknowledge the old view. Resolved tickets adopt asynchronous rendering;
 * superseding an unresolved hold releases it, while a started paint still reports
 * failures. A successful fallback completes a region with its explicit failure view.
 */
import { Cause, Effect, Exit } from "/vendor/effect-ui.js";
import { documentRuntime, type DocumentRuntime } from "./effect-runtime.js";

type PresentationOutcome = "presented" | "superseded";
type PresentationPublication = object;
export type PresentationTicket = {
  resolve: (completion?: unknown) => void;
  reject: (reason: unknown) => void;
  ready: Promise<void>;
};
export type PresentationHandle = {
  present(failSoft?: (reason: unknown) => unknown): PresentationTicket;
  disconnect(): void;
};
type RegionRecord = {
  complete: boolean;
  active: boolean;
  latest: object | null;
  release: (() => void) | null;
};

export function createPresentationCoordinator({
  reportFailure,
}: {
  reportFailure: (reason: unknown) => void;
}) {
  const subscribers: Set<() => void> = new Set();
  let wake: PromiseWithResolvers<void> = Promise.withResolvers();
  let publication: PresentationPublication | null = null;
  let sealed = false;
  const regions: Map<string, RegionRecord> = new Map();
  // The regions whose standing record hasn't completed, kept as each record's state
  // changes, so asking whether the page is presented costs nothing per region, however
  // many regions a pass claims.
  const incomplete: Set<string> = new Set();
  const stand = (region: string, record: RegionRecord, complete: boolean) => {
    record.complete = complete;
    if (regions.get(region) !== record) return;
    if (complete) incomplete.delete(region);
    else incomplete.add(region);
  };
  const leave = (region: string) => {
    regions.delete(region);
    incomplete.delete(region);
  };
  // A caller naming a region prefix (such as `widget:id:render`) waits for both an exact
  // region and any per-drawing child regions (`widget:id:render:<drawing>`).
  const matchesWanted = (key: string, wanted: readonly string[]) =>
    wanted.some((target) => key === target || key.startsWith(`${target}:`));
  const pending = (wanted?: Iterable<string>) => {
    if (!wanted) return [...regions.keys()].filter((key) => incomplete.has(key));
    if (!incomplete.size) return [];
    const list = Array.isArray(wanted) ? wanted : [...wanted];
    return [...incomplete].filter((key) => matchesWanted(key, list));
  };
  function notify(callback: () => void) {
    try {
      callback();
    } catch (reason) {
      reportFailure(reason);
    }
  }
  // Every change wakes the waiters, who each ask whether what they wait for is
  // presented now. Subscribers hear once for each pass, as the page is presented: the
  // publication sealed and every region claimed in it painted, a renderer's own region
  // as much as a stage of the pipeline. They hear it a microtask after the page comes
  // to be presented, and only where it still is then, so a region the same task claims
  // after the seal, or a batch around the publication claims as it drains, joins the
  // pass rather than following it.
  let presentedNow = false;
  let telling = false;
  function changed() {
    const previous = wake;
    wake = Promise.withResolvers();
    previous.resolve();
    const was = presentedNow;
    presentedNow = currentPresented();
    if (!presentedNow || was || telling) return;
    telling = true;
    queueMicrotask(() => {
      telling = false;
      if (!currentPresented()) return;
      for (const entry of [...subscribers]) if (subscribers.has(entry)) entry();
    });
  }
  function begin() {
    for (const [region, record] of regions) if (!record.active) leave(region);
    publication = Object.freeze({});
    sealed = false;
    changed();
    return publication;
  }
  function seal(value: PresentationPublication) {
    if (value !== publication) return false;
    sealed = true;
    changed();
    return true;
  }
  function attach(region: string): PresentationHandle {
    if (!publication)
      throw new Error("begin a presentation publication before attaching a renderer");
    const record: RegionRecord = {
      complete: false,
      active: true,
      latest: null,
      release: null,
    };
    regions.set(region, record);
    stand(region, record, false);
    const active = () => record.active && regions.get(region) === record;
    changed();
    function present(failSoft?: (reason: unknown) => unknown) {
      const completion: PromiseWithResolvers<unknown> = Promise.withResolvers();
      const previous = record.release;
      record.release = () => queueMicrotask(() => completion.resolve(undefined));
      const ticket = {};
      if (active()) {
        record.latest = ticket;
        stand(region, record, false);
        changed();
      }
      const current = () => active() && record.latest === ticket;
      const ready = (async () => {
        try {
          await completion.promise;
        } catch (reason) {
          if (!active()) return;
          let recovered = false;
          let failure = reason;
          // A later claim on the region stands in its place, so only the latest shows
          // its failure; each is still reported.
          if (failSoft && current()) {
            try {
              failSoft(reason);
              recovered = true;
            } catch (fallbackError) {
              if (fallbackError !== reason)
                failure = new AggregateError(
                  [reason, fallbackError],
                  "presentation and fail-soft failed",
                );
            }
          }
          reportFailure(failure);
          if (!current()) return;
          if (!recovered) throw failure;
        }
        if (current()) {
          stand(region, record, true);
          changed();
        }
      })();
      void ready.catch(() => {});
      previous?.();
      return Object.freeze({
        resolve: completion.resolve,
        reject: completion.reject,
        ready,
      });
    }
    function disconnect() {
      record.release?.();
      record.release = null;
      if (!active()) return;
      if (!sealed || incomplete.size) stand(region, record, false);
      record.active = false;
      // Keep an unfinished departure outstanding until a synchronous replacement
      // can take its seat. Region identity, rather than another inventory, protects it.
      queueMicrotask(() => {
        if (regions.get(region) !== record) return;
        leave(region);
        changed();
      });
    }
    return Object.freeze({ present, disconnect });
  }
  const currentRegionsPresented = (wanted?: readonly string[]) =>
    sealed && (wanted ? !pending(wanted).length : !incomplete.size);
  const currentPresented = () => currentRegionsPresented();
  const whenCurrentPresented = () => whenCurrentRegionsPresented();
  async function whenCurrentRegionsPresented(
    wanted?: readonly string[],
    current: () => boolean = () => true,
  ): Promise<PresentationOutcome> {
    // Connection observers must register already-inserted owners before readiness is read.
    await Promise.resolve();
    for (;;) {
      const next = wake.promise;
      if (!current()) return "superseded";
      if (currentRegionsPresented(wanted)) return "presented";
      await next;
    }
  }
  function read() {
    return Object.freeze({
      sealed,
      pending: Object.freeze(pending()),
    });
  }
  return Object.freeze({
    begin,
    seal,
    attach,
    whenCurrentPresented,
    currentPresented,
    whenCurrentRegionsPresented,
    currentRegionsPresented,
    read,
    // Called once as it subscribes, with the page as it stands.
    subscribe: (callback: () => void) => {
      const entry = () => notify(callback);
      subscribers.add(entry);
      try {
        entry();
      } catch (reason) {
        subscribers.delete(entry);
        throw reason;
      }
      return () => {
        subscribers.delete(entry);
      };
    },
  });
}

/** Presenters claim semantic completion synchronously and paint at the publication's
 * microtask checkpoint in the pipeline's fixed stage order (`stages`). Unlisted stages
 * run after declared stages in enqueue order. Registration and claim order confer
 * nothing between declared stages.
 *
 * A claim made while a pass paints, as when one stage's paint moves what another reads,
 * joins the pass that follows at the next microtask. A region claimed more than once
 * before that pass paints only its last claim, so one task never draws a region's
 * superseded reading between two current ones.
 *
 * DOM completion is independent of semantic completion. A stage's synchronous paint
 * stretch commits before downstream stages run in the same pass, while an asynchronous
 * tail (a Promise or an Effect forked onto `runtime`) continues without blocking them.
 * Later materialization invalidates its downstream consumers through their atoms, as
 * any mechanical change does. The coordinator alone decides when each region has completed.
 *
 * The callback binder preserves each claim's input context around its synchronous paint
 * stretch. Superseding or disconnecting an Effect-backed stage interrupts its active
 * fiber synchronously so cancellation and cleanup run without manual generation checks;
 * started Promise-backed paints retain their tickets so late failures still reach the
 * coordinator. `passed` joins the whole pass's completion.
 */

/** `sync` claims a value's ticket now and paints it on the pass that follows.
 * `committed` settles once the stage's synchronous DOM stretch has committed, regardless
 * of held semantic completion, and with it each Effect UI draw that stretch starts,
 * whose flush is queued before `committed` settles (readings/effect-root.js,
 * `afterDraw`); a draw the stretch asks for later is its owner's to wait on. `disconnect` retires the renderer: it interrupts any
 * active Effect fiber, releases what it holds, and leaves the region to its successor. */
type ScheduledPresenter<Value> = {
  sync(value: Value): Promise<void>;
  committed(): Promise<void>;
  disconnect(): void;
};

/** One value a presenter claimed, awaiting its paint. */
type Claim<Value> = {
  readonly claimed: number;
  readonly dom: PromiseWithResolvers<void>;
  readonly value: Value;
  readonly presentation: PresentationTicket;
};

type QueuedStage = {
  readonly order: number;
  readonly run: () => Promise<void> | null | undefined;
};

export function createPresentationPipeline({
  stages = [],
  bindJob = (callback) => callback,
  runtime = documentRuntime,
}: {
  stages?: readonly string[];
  bindJob?: <Result>(callback: () => Result) => () => Result | undefined;
  runtime?: DocumentRuntime;
} = {}) {
  const queued: QueuedStage[] = [];
  let running: Promise<void>[] = [];
  let scheduled = false;
  let settling = false;
  let pass: PromiseWithResolvers<void> | null = null;

  const stageOrder = new Map(stages.map((name, index) => [name, index]));
  const rankOf = (stage: string) => stageOrder.get(stage) ?? stages.length;

  function open() {
    if (pass) return;
    pass = Promise.withResolvers();
    // A caller that ignores this promise reads the failure from the coordinator's
    // report instead, so it must not raise a browser-level unhandled rejection.
    void pass.promise.catch(() => undefined);
  }

  function enqueue(stage: string, run: () => Promise<void> | null) {
    open();
    // Bind the synchronous paint stretch so input attribution matches the claim.
    const bound = bindJob(run);
    queued.push({ order: rankOf(stage), run: bound });
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(flush);
  }

  function flush() {
    scheduled = false;
    const round = queued.splice(0).sort((a, b) => a.order - b.order);
    try {
      for (const entry of round) {
        let started: Promise<void> | null | undefined;
        try {
          started = entry.run();
        } catch (error) {
          started = Promise.reject(error);
        }
        if (started) {
          void started.catch(() => undefined);
          running.push(started);
        }
      }
    } finally {
      void drain();
    }
  }

  async function drain() {
    if (settling) return;
    settling = true;
    let failure: unknown = null;
    let failed = false;
    while (running.length || queued.length || scheduled) {
      const started = running;
      running = [];
      for (const outcome of await Promise.allSettled(started))
        if (outcome.status === "rejected" && !failed) {
          failed = true;
          failure = outcome.reason;
        }
    }
    settling = false;
    const finished = pass as PromiseWithResolvers<void>;
    pass = null;
    if (failed) finished.reject(failure);
    else finished.resolve();
  }

  /** The page has caught up with the root it is reading. */
  const passed = () => pass?.promise ?? Promise.resolve();

  function presenter<Value>({
    stage = "",
    attach,
    paint,
    failSoft,
  }: {
    stage?: string;
    attach: () => PresentationHandle;
    paint: (value: Value, current: () => boolean) => unknown;
    failSoft?: ((reason: unknown) => unknown) | undefined;
  }): ScheduledPresenter<Value> {
    let handle: PresentationHandle | null = null;
    let generation = 0;
    let activeCancel: (() => void) | null = null;
    let dom: PromiseWithResolvers<void> = Promise.withResolvers();
    dom.resolve();

    function claim(value: Value): Claim<Value> {
      const claimed = ++generation;
      handle ??= attach();
      const previous = dom;
      dom = Promise.withResolvers();
      // A waiter on the superseded claim is answered by the DOM its replacement commits.
      previous.resolve(dom.promise);
      const presentation = handle.present(failSoft);
      // Claim the new coordinator ticket before interrupting the superseded fiber, so
      // observers never see the region briefly complete while the replacement is owed.
      const cancel = activeCancel;
      activeCancel = null;
      cancel?.();
      return { claimed, value, dom, presentation };
    }

    function run({ claimed, value, presentation, dom }: Claim<Value>) {
      // Superseded before it painted: the newer claim's ticket already released this one.
      if (claimed !== generation) return null;
      let painted: unknown;
      try {
        painted = paint(value, () => claimed === generation);
      } catch (error) {
        painted = Promise.reject(error);
      }
      if (Effect.isEffect(painted)) {
        let syncExit: Exit.Exit<unknown, unknown> | null = null;
        let deferred: PromiseWithResolvers<unknown> | null = null;
        let cancel: (() => void) | null = null;
        const settle = (exit: Exit.Exit<unknown, unknown>) => {
          if (Exit.isSuccess(exit)) return { ok: true as const, value: exit.value };
          // Only a superseded or disconnected claim resolves cleanly on interrupt;
          // interrupting a current claim (e.g. `runtime.close()` or `Effect.interrupt`)
          // leaves the region unpresented rather than falsely complete.
          if (Cause.hasInterruptsOnly(exit.cause) && claimed !== generation)
            return { ok: true as const, value: undefined };
          return { ok: false as const, error: Cause.squash(exit.cause) };
        };
        cancel = runtime.fork(painted as Effect.Effect<unknown, unknown>, {
          label: stage ? `presentation:${stage}` : "presentation",
          onExit: (exit) => {
            if (activeCancel === cancel) activeCancel = null;
            if (!deferred) {
              syncExit = exit;
              return;
            }
            const outcome = settle(exit);
            if (outcome.ok) deferred.resolve(outcome.value);
            else deferred.reject(outcome.error);
          },
        });
        // The Effect's synchronous prefix ran inside `runtime.fork`; any suspension is
        // asynchronous preparation and never blocks downstream stages in this pass.
        dom.resolve();
        if (syncExit) {
          const outcome = settle(syncExit);
          presentation.resolve(
            outcome.ok ? outcome.value : Promise.reject(outcome.error),
          );
        } else {
          deferred = Promise.withResolvers();
          void deferred.promise.catch(() => undefined);
          if (claimed === generation) activeCancel = cancel;
          else cancel();
          presentation.resolve(deferred.promise);
        }
        return presentation.ready;
      }
      // Imperative rendering commits in this call. Its asynchronous tail is
      // semantic preparation and never stands in for native DOM completion.
      dom.resolve();
      presentation.resolve(painted);
      return presentation.ready;
    }

    function sync(value: Value): Promise<void> {
      // The claim is synchronous, inside the publication that opened the epoch. Only
      // the paint waits for the pass.
      const ticket = claim(value);
      enqueue(stage, () => run(ticket));
      return passed();
    }

    function disconnect() {
      generation += 1;
      const cancel = activeCancel;
      activeCancel = null;
      dom.resolve();
      handle?.disconnect();
      handle = null;
      cancel?.();
    }

    return Object.freeze({ sync, committed: () => dom.promise, disconnect });
  }

  return Object.freeze({ presenter, passed });
}
