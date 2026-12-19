/** Presentation completion has one record per connected region. A publication seals
 * as it begins; an owner that claims a region as it hears the publication, a later
 * descendant and a replacement renderer reopen it, and a waiter reads it a microtask
 * after it is woken, so a claim made in the publication's task joins the publication
 * (`whenCurrentRegionsPresented`). Unchanged regions carry their completion into the
 * next publication.
 * Scoped readers wait only for the regions they need. Renderer/ticket identity
 * rejects stale completions without storing a second copy of semantic state.
 *
 * A departure stays pending for its microtask so a synchronous replacement cannot
 * briefly acknowledge the old view. Resolved tickets adopt asynchronous rendering;
 * superseding an unresolved hold releases it, while a started paint still reports
 * failures.
 */

type PresentationOutcome = "presented" | "superseded";
type PresentationPublication = object;
export type PresentationTicket = {
  resolve: (completion?: unknown) => void;
  reject: (reason: unknown) => void;
  ready: Promise<void>;
};
export type PresentationHandle = {
  present(): PresentationTicket;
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
    function present() {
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
          reportFailure(reason);
          if (!current()) return;
          throw reason;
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
  const currentRegionsPresented = (wanted?: Iterable<string>) =>
    sealed && (wanted ? !pending(wanted).length : !incomplete.size);
  const currentPresented = () => currentRegionsPresented();
  const whenCurrentPresented = () => whenCurrentRegionsPresented();
  // `wanted` is read again at each wake, so a live collection names the regions wanted
  // then.
  async function whenCurrentRegionsPresented(
    wanted?: Iterable<string>,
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
