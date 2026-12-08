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
   owner's region. The thread pass seats threads where its own placement put them
   (`seatThreads`), so the seating reads nothing the pass doesn't hold. */
import { reportFailure as reportWidgetFailure } from "../../lib/failure.js";
import { offlineInteractive } from "../../state/context.js";
import {
  aimTargetAt,
  datumAimTarget,
  projectedDatum,
} from "../../readings/anchor-resolution.js";
import { drawnThreadId } from "./selectors.js";
import { renderThreadSurface, clearThreadSurface, type SeatContext } from "./inline.js";
import {
  type ThreadCollection,
  threadIdNamed,
  threadNamed,
  threadStateAtom,
} from "./state.js";
import { seatOf, seatRoot } from "../../state/thread/model.js";
import { threadFocusDestination } from "./focus.js";
import { under, closestAcross } from "../../lib/shadow-tree.js";
import { declareSide } from "../current-target.js";
import { type AtomRead, createStateAtom, readAtom } from "../../base/state-atom.js";

import type { ThreadCommands, ThreadRecord } from "./thread-card.js";
import { pendingPlacement, placedThread, type ResolvedTarget } from "./placement.js";
import type { PendingPlacement, Placed } from "./anchor-placement.js";
import type { Anchor } from "../../../types/domain.js";
import type { ThreadPart } from "./destination.js";

type ThreadPlacement = ResolvedTarget;
/** Where placement put each thread (`placedAt`, by the thread's id) and the comment
 * being composed (`pending`), as the thread pass read them. */
export type SurfacePlacements = {
  placedAt: (id: string) => ThreadPlacement | null | undefined;
  pending: PendingPlacement | null | undefined;
};

export type CompositionSurface = {
  active: (get: AtomRead) => { anchor: Anchor; about: string | null } | null;
  outlet: (get?: AtomRead) => Element | null;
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
// The threads a widget seat took at the last commit, each by the node its outlet drew
// for it, or null where the outlet drew none, set only when they change. So a reading of
// which threads seats take, as the margin's is, is claimed when a commit changes them,
// and a reading of a seat's drawing (`surfaceFocusTarget`) reads it again when a commit
// draws a thread anew.
type Claims = ReadonlyMap<string, Element | null>;
const claimedIds = createStateAtom<Claims>(new Map());
export const claimedThreadsAtom = claimedIds.atom;
export const sameSet = <T>(a: ReadonlySet<T>, b: ReadonlySet<T>) =>
  a.size === b.size && [...a].every((item) => b.has(item));
const sameClaims = (a: Claims, b: Claims) =>
  a.size === b.size && [...a].every(([id, node]) => b.has(id) && b.get(id) === node);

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
    reconcileQueued: false,
    stopSide: declareSide((get, node) => {
      const outlet = [...registration.outlets].find((item) => under(node, item));
      if (!outlet) return null;
      const thread = closestAcross(node, ".lf-page-thread");
      if (thread && under(thread, outlet))
        return placedThread(get, drawnThreadId(thread))?.place ?? null;
      return outlet === commands.composition.outlet(get)
        ? (pendingPlacement(get)?.place ?? null)
        : null;
    }),
  };
  registrations.set(owner, registration);
  return registration;
}

function clearOutlet(outlet: Element) {
  clearThreadSurface(outlet);
  outlet.removeAttribute("data-lf-thread-surface");
}

// The threads drawn under `roots`, which their seats are about to take down, stay
// claimed, drawn nowhere, until the next commit seats them again or lets them go
// (`seatThreads`), so the margin goes on leaving them out while no route lands on the
// nodes taken down.
function releaseDrawn(roots: readonly Node[]) {
  const claims = claimedIds.peek();
  const drawnIn = (node: Element | null) =>
    node !== null && roots.some((root) => under(node, root));
  if ([...claims.values()].some(drawnIn))
    claimedIds.set(
      new Map([...claims].map(([id, node]) => [id, drawnIn(node) ? null : node])),
    );
}

function clearOwner(registration: OwnerRegistration) {
  registration.stopSide();
  if (
    [...registration.outlets].some(
      (outlet) => outlet === registration.composition.outlet(),
    )
  )
    registration.composition.restore();
  for (const outlet of registration.outlets) clearOutlet(outlet);
  registration.outlets.clear();
}

function retireOwner(registration: OwnerRegistration) {
  if (registrations.get(registration.owner) !== registration) return;
  registrations.delete(registration.owner);
  releaseDrawn([...registration.outlets]);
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
        releaseDrawn([outlet]);
        clearOutlet(outlet);
      }
      if (registration.byOutlet.size === 0) retireOwner(registration);
      else scheduleReconcile(registration);
    },
  };
}

/** Synchronously clear seated threads and rescue any seated composer under `node` before
 *  `node` leaves the document (e.g. during Effect UI root teardown). */
export function releaseThreadSeats(node: Node) {
  if (registrations.size === 0) return;
  let released = false;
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
      // A root holding no seat, as most widgets' roots are, releases nothing.
      if (!released) releaseDrawn([node]);
      released = true;
      clearOutlet(outlet);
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

/** Seat `collection`'s threads, and the comment box open on `composing`, in every
 *  mounted `ThreadSeat`, where `placements` put them, in O(threads + seats). Each seat
 *  draws its threads by `context` (inline.js). */
export function seatThreads(
  collection: Pick<ThreadCollection, "threads">,
  placements: SurfacePlacements,
  composing: { anchor: Anchor; about: string | null } | null,
  context: SeatContext,
  commands: ThreadCommands & {
    composition: CompositionSurface;
    repaint: () => Promise<unknown>;
  },
) {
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
    const byOutlet = new Map<Element, ThreadRecord[]>();
    for (const thread of bySection.get(owner.id) ?? []) {
      const placement = placements.placedAt(thread.id);
      if (!widgetTarget(owner, { anchor: thread.anchor, placement, thread })) continue;
      const outlet = outletForDatum(registration, thread.anchor?.datum ?? null);
      if (!outlet) continue;
      const seated = byOutlet.get(outlet) ?? [];
      seated.push(thread);
      byOutlet.set(outlet, seated);
    }
    let compositionOutlet: Element | null = null;
    const anchor = composing?.anchor;
    if (
      anchor?.section === owner.id &&
      widgetTarget(owner, {
        anchor,
        placement: placements.pending,
        thread: null,
        about: composing?.about,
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
  try {
    const seated = plans.some(
      ({ compositionOutlet }) =>
        compositionOutlet && commands.composition.seat(compositionOutlet),
    );
    if (!seated) commands.composition.restore();
    const nextClaimed = new Map<string, Element | null>();
    for (const { registration, byOutlet } of plans) {
      for (const outlet of registration.outlets)
        if (!byOutlet.has(outlet)) clearThreadSurface(outlet);
      for (const [outlet, threads] of byOutlet) {
        const response =
          outlet === commands.composition.outlet() ? commands.composition.node() : null;
        for (const { descriptor, view } of renderThreadSurface(
          outlet,
          threads,
          commands,
          context,
          response,
        ))
          nextClaimed.set(descriptor.id, view.node);
      }
    }
    for (const { registration, byOutlet } of plans) {
      for (const outlet of registration.outlets)
        if (!byOutlet.has(outlet)) outlet.removeAttribute("data-lf-thread-surface");
      for (const outlet of byOutlet.keys())
        outlet.toggleAttribute("data-lf-thread-surface", true);
      registration.outlets = new Set(byOutlet.keys());
    }
    if (!sameClaims(claimedIds.peek(), nextClaimed)) claimedIds.set(nextClaimed);
  } catch (error) {
    if (
      !previousComposition?.isConnected ||
      !commands.composition.seat(previousComposition)
    )
      commands.composition.restore();
    throw error;
  }
}

/** Whether placing `placed` again can move what a widget's seats show: a thread about a
 *  widget that seats threads, or the comment box, which such a widget's outlet takes. */
export function seatsStandBy({ threads, pending }: Placed) {
  if (registrations.size === 0) return false;
  if (pending) return true;
  const owners = new Set([...registrations.keys()].map((owner) => owner.id));
  return threads.some((id) => {
    const section = threadNamed(id, readAtom(threadStateAtom))?.anchor?.section;
    return section != null && owners.has(section);
  });
}

// The node a widget's outlet draws for a thread's part, read through `get`, which
// follows the threads and the node drawn for each, or once with `readAtom`.
export function surfaceFocusTarget(
  get: AtomRead,
  name: string,
  { part = "reply" }: { part?: ThreadPart } = {},
) {
  const thread = get(claimedThreadsAtom).get(threadIdNamed(name, get(threadStateAtom)));
  return thread ? threadFocusDestination(thread, { part, message: name }) : null;
}
