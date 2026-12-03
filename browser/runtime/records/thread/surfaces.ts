/* Canonical Thread placement into declarative widget seats (`ThreadSeat` in
   `runtime/threads.js`).

   A widget seats threads about itself or one of its projected datums by mounting
   `ThreadSeat({ datum?, hold? })` on an empty outlet element it draws. Each mounted
   seat is indexed by owner and datum for O(1) resolution per target. Unmounting a
   seat or tearing down the widget's Effect UI root (`releaseThreadSeats`) rescues
   any active composer or reply editor synchronously before the outlet node leaves
   the document.

   A widget is offered two kinds of target, and no other thread on it: a datum it
   projects, and the widget itself, which is a thread anchored to its element and
   nothing inside it (`state/thread/model.js`, `seatOf`). A quote or visual part of
   the widget stays the margin's. A seat that names `hold` records that label
   (`seatHold`), so a comment box seated there offers a second send that holds the
   widget while its thread is open (`annotations/composing/surface.js`).

   Which threads a widget has claimed is a reading other paints follow (`claimed`):
   the margin lists a thread no widget seats, so a commit that changes the answer
   repaints it through its own presenter, and the thread pass itself paints no other
   owner's region. */
import { reportFailure as reportWidgetFailure } from "../../lib/failure.js";
import { offlineInteractive } from "../../state/context.js";
import {
  aimTargetAt,
  datumAimTarget,
  projectedDatum,
} from "../../readings/anchor-resolution.js";
import { sameAnchor } from "../../base/anchor-coordinate.js";
import { drawnThreadId, drawnThreadsWithId } from "./selectors.js";
import { renderThreadSurface, clearThreadSurface } from "./inline.js";
import { readThreads, threadIdNamed } from "./state.js";
import { seatOf, seatRoot } from "../../state/thread/model.js";
import { threadFocusDestination } from "./focus.js";
import { under, closestAcross } from "../../lib/shadow-tree.js";
import { declareSide } from "../current-target.js";
import { type AtomRead, createStateAtom, mirrored } from "../../base/state-atom.js";

import type { ThreadCommands, ThreadRecord } from "./thread-card.js";
import {
  pendingPlacementWith,
  placedThreadWith,
  type ResolvedTarget,
  type ThreadPlacements,
} from "./placement.js";
import type { Anchor } from "../../../types/domain.js";
import type { ThreadPart } from "./destination.js";

type ThreadPlacement = ResolvedTarget;
type SurfacePlacements = Pick<ThreadPlacements, "placedAtWith" | "pendingAtWith">;
const DEFAULT_PLACEMENTS: SurfacePlacements = {
  placedAtWith: placedThreadWith,
  pendingAtWith: pendingPlacementWith,
};

export type CompositionSurface = {
  active: (get: AtomRead) => { anchor: Anchor; about: string | null } | null;
  outlet: () => Element | null;
  responseHome?: () => Element;
  node: () => HTMLElement;
  open: (target: {
    anchor: Anchor;
    element?: Element | null;
    point?: Element | null;
  }) => unknown;
  seat: (outlet: Element) => boolean;
  restore: () => unknown;
};

type SurfaceServices = {
  invalidate: () => unknown;
  composition: CompositionSurface;
};

type MountedSeat = { datum: string | null; hold: string | null };

type OwnerRegistration = SurfaceServices & {
  owner: Element;
  byOutlet: Map<Element, MountedSeat>;
  byDatum: Map<string | null, Set<Element>>;
  outlets: Set<Element>;
  placements: SurfacePlacements | null;
  reconcileQueued: boolean;
  stopSide: () => void;
};

export type ThreadSeatHandle = {
  update: (seat: MountedSeat) => void;
  unregister: () => void;
};

const noopSeatHandle: ThreadSeatHandle = Object.freeze({
  update() {},
  unregister() {},
});

const registrations = new Map<Element, OwnerRegistration>();
const holds = new WeakMap<Element, string>();
const refusedSeatOwners = new WeakSet<Element>();
let claimedIds = new Set<string>();
// Moves when the answer `claimed` gives changes, so a paint reading it follows it.
const ownership = createStateAtom(0);
const sameSet = <T>(a: ReadonlySet<T>, b: ReadonlySet<T>) =>
  a.size === b.size && [...a].every((item) => b.has(item));

/** The hold label configured on a mounted `ThreadSeat` outlet, if any. */
export const seatHold = (outlet: Element | null | undefined): string | null =>
  outlet ? (holds.get(outlet) ?? null) : null;

const addSeatToDatum = (
  byDatum: Map<string | null, Set<Element>>,
  datum: string | null,
  outlet: Element,
) => {
  let set = byDatum.get(datum);
  if (!set) {
    set = new Set();
    byDatum.set(datum, set);
  }
  set.add(outlet);
};

const removeSeatFromDatum = (
  byDatum: Map<string | null, Set<Element>>,
  datum: string | null,
  outlet: Element,
) => {
  const set = byDatum.get(datum);
  if (!set) return;
  set.delete(outlet);
  if (set.size === 0) byDatum.delete(datum);
};

function scheduleReconcile(registration: OwnerRegistration) {
  if (registration.reconcileQueued) return;
  registration.reconcileQueued = true;
  queueMicrotask(() => {
    registration.reconcileQueued = false;
    void registration.invalidate();
  });
}

function createOwner(owner: Element, commands: SurfaceServices): OwnerRegistration {
  const registration: OwnerRegistration = {
    owner,
    invalidate: commands.invalidate,
    composition: commands.composition,
    byOutlet: new Map(),
    byDatum: new Map(),
    outlets: new Set(),
    placements: null,
    reconcileQueued: false,
    stopSide: declareSide((node) => {
      const outlet = [...registration.outlets].find((item) => under(node, item));
      if (!outlet) return null;
      const thread = closestAcross(node, ".lf-page-thread");
      if (thread && under(thread, outlet))
        return (
          registration.placements?.placedAtWith(mirrored, drawnThreadId(thread))
            ?.place ?? null
        );
      return outlet === commands.composition.outlet()
        ? (registration.placements?.pendingAtWith(mirrored)?.place ?? null)
        : null;
    }),
  };
  registrations.set(owner, registration);
  return registration;
}

function clearOwner(registration: OwnerRegistration) {
  registration.stopSide();
  if (
    [...registration.outlets].some(
      (outlet) => outlet === registration.composition.outlet(),
    )
  )
    registration.composition.restore();
  for (const outlet of registration.outlets) {
    clearThreadSurface(outlet);
    outlet.removeAttribute("data-lf-thread-surface");
  }
  registration.outlets.clear();
}

function retireOwner(registration: OwnerRegistration) {
  if (registrations.get(registration.owner) !== registration) return;
  registrations.delete(registration.owner);
  clearOwner(registration);
  scheduleReconcile(registration);
}

/** Register a declarative inline thread seat (`ThreadSeat` in `runtime/threads.js`) for
 *  `owner`. `unregister` rescues any active composer or reply editor synchronously
 *  before the outlet node leaves the document. */
export function registerThreadSeat(
  owner: Element,
  { outlet, datum, hold }: MountedSeat & { outlet: Element },
  commands: SurfaceServices,
): ThreadSeatHandle {
  if (offlineInteractive) return noopSeatHandle;
  if (!owner.id) {
    if (!refusedSeatOwners.has(owner)) {
      refusedSeatOwners.add(owner);
      reportWidgetFailure(
        owner,
        new TypeError(
          "a widget that shows threads needs an id on each instance, and this one has none",
        ),
      );
    }
    return noopSeatHandle;
  }
  const registration = registrations.get(owner) ?? createOwner(owner, commands);
  const entry: MountedSeat = { datum, hold };
  registration.byOutlet.set(outlet, entry);
  addSeatToDatum(registration.byDatum, datum, outlet);
  if (hold !== null) holds.set(outlet, hold);
  else holds.delete(outlet);
  scheduleReconcile(registration);

  let active = true;
  return {
    update(next) {
      if (!active) return;
      if (entry.datum === next.datum && entry.hold === next.hold) return;
      if (entry.datum !== next.datum) {
        removeSeatFromDatum(registration.byDatum, entry.datum, outlet);
        addSeatToDatum(registration.byDatum, next.datum, outlet);
      }
      entry.datum = next.datum;
      entry.hold = next.hold;
      if (next.hold !== null) holds.set(outlet, next.hold);
      else holds.delete(outlet);
      if (registrations.get(owner) === registration) scheduleReconcile(registration);
    },
    unregister() {
      if (!active) return;
      active = false;
      registration.byOutlet.delete(outlet);
      removeSeatFromDatum(registration.byDatum, entry.datum, outlet);
      holds.delete(outlet);
      if (registrations.get(owner) !== registration) return;
      if (registration.composition.outlet() === outlet)
        registration.composition.restore();
      if (registration.outlets.delete(outlet)) {
        clearThreadSurface(outlet);
        outlet.removeAttribute("data-lf-thread-surface");
      }
      if (registration.byOutlet.size === 0) retireOwner(registration);
      else scheduleReconcile(registration);
    },
  };
}

/** Synchronously rescue any seated composer or live reply editors under `node` before
 *  `node` leaves the document (e.g. during Effect UI root teardown). */
export function releaseThreadSeats(node: Node) {
  if (registrations.size === 0) return;
  for (const registration of registrations.values()) {
    if (registration.outlets.size === 0) continue;
    if (
      registration.owner !== node &&
      !under(registration.owner, node) &&
      !under(node, registration.owner)
    )
      continue;
    const compOutlet = registration.composition.outlet();
    if (compOutlet && registration.outlets.has(compOutlet) && under(compOutlet, node))
      registration.composition.restore();
    for (const outlet of [...registration.outlets]) {
      if (!under(outlet, node)) continue;
      clearThreadSurface(outlet);
      outlet.removeAttribute("data-lf-thread-surface");
      registration.outlets.delete(outlet);
    }
  }
}

/** Open Leaf's comment box on `owner`, or on the unique projected datum `datum` under
 *  `owner`, declining when offline, unaddressed, or when the datum is not currently drawn. */
export function composeThread(
  owner: Element,
  datum: string | undefined,
  commands: SurfaceServices,
): boolean {
  if (offlineInteractive || !owner.id) return false;
  if (datum === undefined) {
    const target = aimTargetAt(owner);
    if (!target || target.anchor.section !== owner.id) return false;
    commands.composition.open(target);
    return true;
  }
  const node = projectedDatum(owner, datum);
  if (!node || !under(node, owner)) return false;
  const target = datumAimTarget(node);
  if (!target || target.anchor.section !== owner.id || !under(target.element, owner))
    return false;
  commands.composition.open(target);
  return true;
}

/** Resolve the canonical anchor for a headless thread started on `datum` under `owner`. */
export function datumAnchorFor(owner: Element, datum: string): Anchor | null {
  if (!owner.id) return null;
  const node = projectedDatum(owner, datum);
  if (!node || !under(node, owner)) return null;
  const target = datumAimTarget(node);
  if (!target || target.anchor.section !== owner.id || !under(target.element, owner))
    return null;
  return target.anchor;
}

type TargetCandidate<T extends ThreadRecord | null> = {
  anchor: Anchor | null | undefined;
  placement: ThreadPlacement | null | undefined;
  thread: T;
  about?: string | null | undefined;
};

// A widget owns its exact datum and itself. The composer's `about` stands in for the
// root's where no thread exists yet, so a box and the thread it starts are admitted alike.
function widgetTarget<T extends ThreadRecord | null>(
  owner: Element,
  target: TargetCandidate<T>,
): boolean {
  const { anchor, placement, thread, about = null } = target;
  if (placement?.status !== "exact" || anchor?.section !== owner.id) return false;
  if (anchor.datum)
    return (
      placement.datumElement instanceof Element && under(placement.datumElement, owner)
    );
  return (
    (thread ? seatRoot(thread) : seatOf({ anchor, about })) === owner.id &&
    placement.kind === "element" &&
    placement.element === owner
  );
}

function outletForDatum(registration: OwnerRegistration, datum: string | null) {
  const candidates = registration.byDatum.get(datum);
  if (!candidates) return null;
  let fallback: Element | null = null;
  for (const node of candidates) {
    if (!node.isConnected || !under(node, registration.owner)) continue;
    if (!fallback) fallback = node;
    if (node.getClientRects().length > 0) return node;
  }
  return fallback;
}

/** Capture the active composition anchor and return a synchronous commit closure that
 *  reconciles every mounted `ThreadSeat` against `collection` in O(threads + seats).
 *  Both read through `get`, the presentation's whose pass runs the commit. */
export function prepareSurfaces(
  get: AtomRead,
  collection: ReturnType<typeof readThreads>,
  commands: ThreadCommands & {
    composition: CompositionSurface;
    repaint: () => unknown;
  },
  placements: SurfacePlacements = DEFAULT_PLACEMENTS,
): () => void {
  const activeComposition = commands.composition.active(get);
  return function commit() {
    const bySection = new Map<string, ThreadRecord[]>();
    if (registrations.size > 0) {
      for (const thread of collection.threads) {
        const section = thread.anchor?.section;
        if (!section) continue;
        let list = bySection.get(section);
        if (!list) {
          list = [];
          bySection.set(section, list);
        }
        list.push(thread);
      }
    }
    const plans: {
      registration: OwnerRegistration;
      byOutlet: Map<Element, ThreadRecord[]>;
      compositionOutlet: Element | null;
    }[] = [];

    for (const registration of [...registrations.values()]) {
      const { owner } = registration;
      if (!owner.isConnected) {
        registrations.delete(owner);
        clearOwner(registration);
        continue;
      }
      registration.placements = placements;
      const byOutlet = new Map<Element, ThreadRecord[]>();
      for (const thread of bySection.get(owner.id) ?? []) {
        const placement = placements.placedAtWith(get, thread.id);
        if (!widgetTarget(owner, { anchor: thread.anchor, placement, thread }))
          continue;
        const outlet = outletForDatum(registration, thread.anchor?.datum ?? null);
        if (!outlet) continue;
        const seated = byOutlet.get(outlet) ?? [];
        seated.push(thread);
        byOutlet.set(outlet, seated);
      }
      let compositionOutlet: Element | null = null;
      const anchor = activeComposition?.anchor;
      if (
        anchor?.section === owner.id &&
        sameAnchor(anchor, commands.composition.active(get)?.anchor) &&
        widgetTarget(owner, {
          anchor,
          placement: placements.pendingAtWith(get),
          thread: null,
          about: activeComposition?.about,
        })
      ) {
        const candidate = outletForDatum(registration, anchor.datum ?? null);
        if (candidate) {
          compositionOutlet = candidate;
          if (!byOutlet.has(candidate)) byOutlet.set(candidate, []);
        }
      }
      plans.push({ registration, byOutlet, compositionOutlet });
    }

    const previousComposition = commands.composition.outlet();
    let movedComposition = false;
    try {
      if (
        sameAnchor(activeComposition?.anchor, commands.composition.active(get)?.anchor)
      ) {
        movedComposition = true;
        const seated = plans.some(
          ({ compositionOutlet }) =>
            compositionOutlet && commands.composition.seat(compositionOutlet),
        );
        if (!seated) commands.composition.restore();
      }
      const nextClaimed = new Set<string>();
      for (const { registration, byOutlet } of plans) {
        for (const outlet of registration.outlets)
          if (!byOutlet.has(outlet)) clearThreadSurface(outlet);
        for (const [outlet, threads] of byOutlet) {
          const response =
            outlet === commands.composition.outlet()
              ? commands.composition.node()
              : null;
          renderThreadSurface(get, outlet, threads, commands, response);
          for (const thread of threads) nextClaimed.add(thread.id);
        }
      }
      for (const { registration, byOutlet } of plans) {
        for (const outlet of registration.outlets)
          if (!byOutlet.has(outlet)) outlet.removeAttribute("data-lf-thread-surface");
        for (const outlet of byOutlet.keys())
          outlet.toggleAttribute("data-lf-thread-surface", true);
        registration.outlets = new Set(byOutlet.keys());
      }
      if (!sameSet(claimedIds, nextClaimed)) {
        claimedIds = nextClaimed;
        ownership.set(ownership.peek() + 1);
      }
    } catch (error) {
      if (movedComposition) {
        if (
          !previousComposition?.isConnected ||
          !commands.composition.seat(previousComposition)
        )
          commands.composition.restore();
      }
      throw error;
    }
  };
}

// Whether a widget seat drew the thread `id` at the last commit. A paint reading it is
// repainted when a commit changes the answer.
export const claimed = (id: string) => {
  ownership.read();
  return claimedIds.has(id);
};

// The node a widget's outlet draws for a thread's part.
export function surfaceFocusTarget(
  name: string,
  { part = "reply" }: { part?: ThreadPart } = {},
) {
  const id = threadIdNamed(name);
  const thread = [...registrations.values()]
    .flatMap((registration) => [...registration.outlets])
    .map((outlet) => drawnThreadsWithId(outlet, id)[0])
    .find(Boolean);
  return thread ? threadFocusDestination(thread, { part, message: name }) : null;
}
