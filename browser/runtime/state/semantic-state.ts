/* The page's application state, `applicationState`: one immutable root that compiled
   pure folds publish synchronously, and the presenters that paint it. DOM nodes and
   network promises stay out of the root, in the modules that own them. Importing this
   module mounts no view and starts no delivery. */
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { type AtomRead, invalidate, invalidation } from "../base/state-atom.js";
import { sameFields } from "../base/snapshot.js";
import {
  createPresentationCoordinator,
  createPresentationPipeline,
} from "../base/presentation.js";
import { createSemanticApplication } from "./semantic-application.js";
export { widgetReadingIn } from "./semantic-application.js";
import { version } from "./kept.js";

import { bindQueuedWork } from "../lib/queued-work.js";

let reportPresentationFailure = (reason: unknown) =>
  console.error("leaf: presentation failed", reason);
const presentation = createPresentationCoordinator({
  reportFailure: (reason) => reportPresentationFailure(reason),
});
// The fixed order of document-wide presentation stages: the document's readers hear that
// it changed (`presentDocument`), projection decorates widget output, threads resolve
// passages over that decoration, obligations locate controls in threads, and
// annotations measure those targets. Leaf's root draws the page as one Effect UI tree
// (records/leaf-root.js), each widget a seat in it (host/widget-seat.js): a seat stages its
// presentation as the state it reads moves, before Effect UI's flush draws that state,
// so the pass that follows the publication waits for
// those nodes. A draw a widget makes on its own schedule is ordered against no pass. A
// revision presents as one region, whose ticket resolves once the tree's flush has
// committed, and then presents the document again (`presentDocument`).
// An imperative render commits in its synchronous stretch; what the thread stage decides
// later, where it places and seats each thread, reaches the margin through its reading
// (features/annotation-inventory.js, `inventoryReading`: `placed`, `claimed`), so a
// commit that moves one repaints annotations before the pass settles.
const DOCUMENT_STAGES = [
  "document:readers",
  "projection:chrome",
  "thread",
  "obligations",
  "annotations",
] as const;
// A publication paints on the pass after it, so every subscriber has claimed its region
// before any renderer touches the document.
const pipeline = createPresentationPipeline({
  stages: DOCUMENT_STAGES,
  bindJob: bindQueuedWork,
});

// What each `regionPresenter` claims as a publication ends, before it seals.
const publicationClaims: Array<() => void> = [];
export const applicationState = createSemanticApplication({
  presentation,
  registry: documentRuntime.registry,
  claim: () => {
    for (const claim of publicationClaims) claim();
  },
});
// The root, read once.
export const readApplication = applicationState.peek;
// A selection of one part of the root, its `atom` in `documentRuntime.registry`, which a
// reader follows through `get` or reads once with `readAtom`. A part
// is read for the page's life, by readers that read it once as often as by ones that
// follow it, so it stays mounted: a reading once is then a look at its value rather
// than a node built and dropped.
export const selectPart = <T>(
  derive: (root: ReturnType<typeof readApplication>) => T,
) => {
  const part = applicationState.select(derive);
  documentRuntime.registry.mount(part.atom);
  return part;
};
// What the page calls its agent: the name the server's answer gives, or "the agent"
// before one has arrived. Every surface naming the agent's side reads it here.
const agentPart = selectPart((root) => root.authoritative?.agent || "the agent");
export const agentAtom = agentPart.atom;
/** The agent's name, read through `get` (widget-api.js, `agentName`). */
export const agentName = (get: AtomRead) => get(agentAtom);
// Whether a session holds the page's claim, by the server's reading: false before one
// has arrived.
const pageClaimedPart = selectPart((root) => root.authoritative?.claim_session != null);
export const pageClaimedAtom = pageClaimedPart.atom;
// How the server answered the page's latest read.
const reachPart = selectPart((root) => root.reach);
export const reachAtom = reachPart.atom;
// The page's history as widgets read it (`readHistory`, widget-api.js): `events`, the
// server's newest logged events, newest first, each already carrying its thread,
// whether it was undone, and a gesture's words as its own document had them, and the
// application's `phase`, so a widget never replaces a reading it retained with the
// empty one a page shows before it is `ready`. A reader follows it through `get`.
const history = selectPart((root) => ({
  phase: root.phase,
  events: root.authoritative?.browser.history ?? [],
}));
export const readHistory = (get: AtomRead) => get(history.atom);
export const projectDocument = applicationState.projectDocument;
export const selectWidgets = applicationState.selectWidgets;
export const attachApplicationPresentation = (region: string) =>
  presentation.attach(region);
export const widgetRegion = (widget: string, drawing?: string | null) =>
  drawing ? `widget:${widget}:render:${drawing}` : `widget:${widget}:render`;
export const attachWidgetPresentation = (widget: string, drawing?: string | null) =>
  presentation.attach(widgetRegion(widget, drawing));

// The document-wide presenters, in registration order. `presentDocument` is what a
// caller reaches for when it has changed something every region may be showing and has
// no business knowing which those are.
const documentPresenters: Array<() => Promise<void>> = [];

// `regionPresenter` registers one region of the page, such as `projection:chrome` in
// records/projection/presentation.js or `thread` in records/thread/presentation.js,
// that repaints when what it reads changes.
//
// `reading(get)` is an Atom derivation. It reads through `get` the parts of the root a
// publication moves that the region paints, and no more than the case needs, and
// returns them as one object, or null where the region has nothing to paint. A reading
// whose fields hold the very values the last one's held (`sameFields`) is the last one,
// so a publication that leaves those values as they were claims nothing. A `get` kept
// past the derivation follows nothing once the reading next changes, so nothing reads
// through one later.
//
// The region reads the root as each outermost publication ends, before it seals
// (`claim` in `createSemanticApplication`), and claims a paint where the reading
// changed. A subscriber would claim at the wrong moment. Inside another Atom batch, as
// in an atom's listener or an outer `Atom.batch`, it hears the publication only as that
// batch drains, after the seal, so a synchronous reader of the coordinator would see the
// page presented while the region still owes its paint, and `whenDocumentPresented()`
// would resolve before the paint. Outside one, it hears the publication before the
// publication's other subscribers, such as a widget's seat drawing the state it
// moved (host/widget-seat.js), have queued their work, so the region would
// paint ahead of it. The reading reads the root fresh even inside such a batch
// (`present`, below). The reading also holds what else of Leaf's the
// region paints from, a state atom such as the comment box's draft, and a change to one
// of those, heard while no publication is under way, claims as the reading's subscriber
// hears it: as it is set, or as the batch around it ends. That subscriber holds the
// reading's node until the region disconnects; the registry drops a node nothing holds,
// and a rebuilt one would answer a new reading, and claim a paint, at every publication.
//
// `paint(value, current)` runs on the next presentation pass, in `DOCUMENT_STAGES`
// order, and paints from `value`, after an await included: a change to the reading
// while the paint waits claims the region, which interrupts a paint that is an Effect
// and makes a Promise paint's `current()` false, so a paint that commits after it waits
// commits a reading that still stands. A paint that writes an atom its reading reads
// claims the region again, which supersedes it. What it reads that isn't Leaf's, such as
// the elements it marks, it looks up where it uses it and follows none of it; a caller
// that changes the document presents it (`presentDocument`). A view the paint draws
// follows what it shows that the region doesn't, as a message's time follows the clock
// (records/thread/transcript.js, `SaidTime`). Registration records the reading without
// painting it.
//
// The returned `present()` claims the region with the reading as it stands, unless that
// is null, even where it has not changed, as `presentDocument` does. `committed()` is
// the region's own DOM commit (base/presentation.js), which a caller landing on what the
// region draws waits for rather than the whole pass. `disconnect()` ends the region: it
// claims nothing more and its paint under way is interrupted.
export const regionPresenter = <T extends object>({
  region,
  reading,
  paint,
}: {
  region: string;
  reading: (get: AtomRead) => T | null;
  paint: (value: T, current: () => boolean) => unknown;
}) => {
  const registry = documentRuntime.registry;
  const readingAtom = Atom.make(reading).pipe(Atom.withEquality(sameFields));
  const presenter = pipeline.presenter({
    stage: region,
    attach: () => presentation.attach(region),
    paint,
  });
  let connected = true;
  let claimed = registry.get(readingAtom);
  const claim = (value: T | null) => {
    claimed = value;
    if (value === null || !connected) return pipeline.passed();
    return presenter.sync(value);
  };
  // Works around Effect: a read inside `Atom.batch` can return a stale value.
  // Inside an Atom batch around the publication, the reading's node still holds what it
  // built before the root moved, since Effect Atom marks nothing below a written atom's
  // direct dependents until the batch drains, so the read rebuilds it first
  // (`refresh`), and the selections it reads rebuild as it reads them. That reaches one
  // level: a reading must `get` selections of the root itself (`selectPart`), since a
  // selection of another selection can still hold its old value there. A registry that
  // marked every dependent stale before answering a read would remove it, but Effect
  // isn't asked for one, by the maintainer's call. Removed by the regions reading their
  // readings as views when Effect UI flushes, rather than as a publication ends.
  const present = () => {
    registry.refresh(readingAtom);
    return claim(registry.get(readingAtom));
  };
  const follow = (value: T | null) => {
    if (value !== claimed) void claim(value);
  };
  const publicationClaim = () => {
    registry.refresh(readingAtom);
    follow(registry.get(readingAtom));
  };
  // Holds the reading's node for the region's life, and claims for a change that isn't
  // a publication's, which the publication claims as it ends.
  const stopFollowing = registry.subscribe(readingAtom, (value) => {
    if (!applicationState.publishing()) follow(value);
  });
  publicationClaims.push(publicationClaim);
  documentPresenters.push(present);
  const disconnect = () => {
    if (!connected) return;
    connected = false;
    publicationClaims.splice(publicationClaims.indexOf(publicationClaim), 1);
    documentPresenters.splice(documentPresenters.indexOf(present), 1);
    stopFollowing();
    presenter.disconnect();
  };
  return Object.freeze({ present, disconnect, committed: presenter.committed });
};

// Moved by each pass that presents a change to the document under every region
// (`presentDocument`), or to the page's elements, which the page's watcher hears however
// they changed, as a live revision moves or adds them (`presentDocumentReaders`). A
// reader of the page's own nodes that the page's reading doesn't hear
// (readings/passages.js, `pageReadingVersion`), as a datum's label is, follows it
// (base/state-atom.js, "Invalidations"), so a reactive render that reads one repaints
// when the nodes it drew from change, as the floating panel's quote does when a datum's
// label does. It moves in the first stage of the pass, a region of its own, so its
// readers read the page once however many changes reach that pass, as the mounts of a
// page of widgets each present theirs: every widget naming something reads it
// (panel/names.js), and a move for each mount would have a page of n widgets read their
// names n² times as it loads. The other regions have claimed by then, which owes them
// nothing more.
export const documentChangesAtom = invalidation();
// The same move as a reading kept by what it read reads it (state/kept.js, `version`),
// as one reading what a widget drew does (readings/anchor-resolution.js), since a kept
// reading follows no atom.
const presented = version();
export const documentPresented = () => presented.read();
const documentReaders = pipeline.presenter({
  stage: "document:readers",
  attach: () => presentation.attach("document:readers"),
  paint: () => {
    presented.move();
    invalidate(documentChangesAtom);
  },
});

/** Claim the document's readers alone, so each reads the page again once in the pass
 * and a region whose reading that moves claims itself. The page's watcher does, as an
 * element comes into or leaves the page or an id changes (readings/passages.js, `hear`). */
export const presentDocumentReaders = () => documentReaders.sync(true);

/** Claim every document-wide region now, so whoever waits for the page to be presented
 * waits for this presentation. */
export const presentDocument = () => {
  for (const present of documentPresenters) void present();
  return documentReaders.sync(true);
};

// The page has caught up with the root it is reading: every presenter the current
// publications collected has painted, including the ones their painting collected. This
// is what a caller awaits instead of naming renderers, and it carries the first paint
// failure of the pass so an accepted reading that could not be shown stays unrecorded.
export const whenDocumentPresented = () => pipeline.passed();

// What `whenDocumentPresented` waits for, and the work registered apart from the
// presenters too, such as a widget's asynchronous preparation or a gesture that holds
// part of the page until it ends, as a drag does.
export const whenApplicationPresented = () => presentation.whenCurrentPresented();
export const applicationPresented = () => presentation.currentPresented();
export const whenWidgetsPresented = (widgets: readonly string[]) =>
  presentation.whenCurrentRegionsPresented(
    widgets.map((widget) => widgetRegion(widget)),
  );
export const whenApplicationRegionsPresented = (
  regions: readonly string[],
  current?: () => boolean,
) => presentation.whenCurrentRegionsPresented(regions, current);
export const applicationRegionsPresented = (regions: readonly string[]) =>
  presentation.currentRegionsPresented(regions);
export const whenProjectionRegionsPresented = (
  widgets: readonly string[],
  current?: () => boolean,
) =>
  whenApplicationRegionsPresented(
    ["projection:chrome", ...widgets.map((widget) => widgetRegion(widget))],
    current,
  );
export const watchPresentation = presentation.subscribe;
export const readApplicationPresentation = presentation.read;
export function setPresentationFailureReporter(
  report: (reason: unknown, title: string) => unknown,
) {
  reportPresentationFailure = (reason) => report(reason, "Presentation failed");
}
export const reportPresentationError = (reason: unknown) =>
  reportPresentationFailure(reason);
export const watchSemantic = (
  callback: (root: ReturnType<typeof readApplication>) => unknown,
) =>
  applicationState
    .select((root) => root.semanticEpoch)
    .subscribe(() => callback(readApplication()));
