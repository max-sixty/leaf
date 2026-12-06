/* The page's application state, `applicationState`: one immutable root that compiled
   pure folds publish synchronously, and the presenters that paint it. DOM nodes and
   network promises stay out of the root, in the modules that own them. Importing this
   module mounts no view and starts no delivery. */
import { Atom, Equal, Option } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { afterBatch } from "../base/batched.js";
import { type AtomRead, invalidate, invalidation } from "../base/state-atom.js";
import { sameFields } from "../base/snapshot.js";
import {
  createPresentationCoordinator,
  createPresentationPipeline,
} from "../base/presentation.js";
import { createSemanticApplication } from "./semantic-application.js";
import { projectionOrigins } from "./projection/model.js";
import { version } from "./kept.js";

import { bindQueuedWork } from "../lib/queued-work.js";

// Whoever is told of a failure the page carries on past (`setFailureReporter`).
let reportFailure = (reason: unknown, title: string) =>
  console.error(`leaf: ${title}`, reason);
const presentation = createPresentationCoordinator({
  reportFailure: (reason) => reportFailure(reason, "Presentation failed"),
});
// The fixed order of document-wide presentation stages: the document's readers hear that
// it changed (`presentDocument`), projection decorates widget output, threads resolve
// passages over that decoration, obligations locate controls in threads, and
// annotations measure those targets. Leaf's root draws the page as one Effect UI tree
// (records/leaf-root.js), each widget a seat in it (effect-widget.js): a seat draws a
// `state` Leaf sets in Effect UI's flush, which the set announces as it is made
// (host/element-integration.js), so the pass that follows the publication waits for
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
  reportFailure: (reason) => reportFailure(reason, "A reading contradicts the page"),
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
// The root's derived part (`effective`), which a reader follows through `get` or reads
// once with `readAtom`, and a selection of one part of it, kept as `selectPart` keeps
// one of the root.
export const effectiveAtom = applicationState.effective.atom;
export const selectEffective = <T>(
  derive: (effective: Atom.Type<typeof effectiveAtom>) => T,
) => {
  const part = applicationState.select(derive, applicationState.effective);
  documentRuntime.registry.mount(part.atom);
  return part;
};
// The shown revision's server view.
export const viewAtom = applicationState.view.atom;
// What the page's applied stamp counts (records/projection/presentation.js).
export const coverageAtom = applicationState.coverage;
documentRuntime.registry.mount(viewAtom);
// The attempts still waiting for their POST's answer, in ledger order, read once.
const sendingAtom = applicationState.sending.atom;
documentRuntime.registry.mount(sendingAtom);
export const readSending = () => documentRuntime.registry.get(sendingAtom);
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
export const projectSlice = applicationState.projectSlice;
export const readFolds = applicationState.readFolds;
// A captured widget's fold, its projection and state, which a reader follows through `get`
// or reads once with `readAtom`.
export const foldOf = applicationState.foldOf;
// The one typed initial condition per captured widget (records/projection/authored.js),
// by its id.
export const authoredStatesAtom = selectPart((root) => root.document.authored).atom;
// The origin of each unit in force on one widget (`projectionOrigins`), kept while it
// holds, so a gesture on another widget reads nothing of this one.
// A projection that contradicts the authored state, as a widget's fold can, keeps the
// origins last read, or none, and is reported.
const originsOf = Atom.family((id: string) =>
  Atom.make((get): ReturnType<typeof projectionOrigins> => {
    const authored = get(authoredStatesAtom).get(id);
    const { projection } = get(foldOf(id));
    try {
      return projectionOrigins(authored, projection);
    } catch (error) {
      reportFailure(error, "A reading contradicts the page");
      return Option.getOrElse(
        get.self<ReturnType<typeof projectionOrigins>>(),
        () => [],
      );
    }
  }).pipe(Atom.withEquality((a, b) => Equal.equals(a, b))),
);
/** The origin of each unit in force on the page, which the widgets' marks
 * (records/projection/presentation.js) and Page Map's provenance rows
 * (features/annotation-inventory.js) show: each once, though two widgets name one
 * unit. */
export const stateOriginsAtom = Atom.make((get) => {
  const origins: Map<string, ReturnType<typeof projectionOrigins>[number]> = new Map();
  for (const id of get(authoredStatesAtom).keys())
    for (const held of get(originsOf(id)))
      if (!origins.has(`${held.origin}:${held.unit}`))
        origins.set(`${held.origin}:${held.unit}`, held);
  return [...origins.values()];
});
export const attachApplicationPresentation = (region: string) =>
  presentation.attach(region);
const widgetRegion = (widget: string, kind: string) => `widget:${widget}:${kind}`;
const widgetRegions = (widget: string) =>
  ["render", "preparation"].map((kind) => widgetRegion(widget, kind));
export const attachWidgetPresentation = (widget: string, kind: string) =>
  presentation.attach(widgetRegion(widget, kind));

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
// The region reads its reading as each publication seals, once the batch around it has
// drained and every element it owes a pass has had it (`claim` in
// `createSemanticApplication`), and claims a paint where the reading changed. So it
// reads every atom as the publication leaves it, however far derived, and paints after
// the publication's other subscribers, such as a widget's element drawing the state it
// moved (host/element-integration.js), have queued their work. Its subscriber, which
// hears the publication as the batch drains, ahead of that work, claims nothing. The
// reading also holds what else of Leaf's the region paints from, a state atom such as
// the comment box's draft, and a change to one of those, heard while no publication is
// under way, claims as the reading's subscriber hears it: as it is set, or as the batch
// around it ends. That subscriber holds the reading's node until the region
// disconnects; the registry drops a node nothing holds, and a rebuilt one would answer
// a new reading, and claim a paint, at every publication.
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
  const present = () => {
    registry.refresh(readingAtom);
    return claim(registry.get(readingAtom));
  };
  const follow = (value: T | null) => {
    if (value !== claimed) void claim(value);
  };
  const publicationClaim = () => follow(registry.get(readingAtom));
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
// A publication made inside a batch claims as that batch drains (base/batched.js), so
// the pass is the one standing then: inside one a caller opened with `Atom.batch`, as
// Leaf's own batch returns.
export const whenDocumentPresented = () =>
  new Promise<void>((resolve) => afterBatch(() => resolve(pipeline.passed())));

// What `whenDocumentPresented` waits for, and the work registered apart from the
// presenters too, such as a widget's asynchronous preparation or a gesture that holds
// part of the page until it ends, as a drag does.
export const whenApplicationPresented = () => presentation.whenCurrentPresented();
export const applicationPresented = () => presentation.currentPresented();
export const whenWidgetsPresented = (widgets: readonly string[]) =>
  presentation.whenCurrentRegionsPresented(widgets.flatMap(widgetRegions));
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
    ["projection:chrome", ...widgets.flatMap(widgetRegions)],
    current,
  );
export const watchPresentation = presentation.subscribe;
export const readApplicationPresentation = presentation.read;
export function setFailureReporter(
  report: (reason: unknown, title: string) => unknown,
) {
  reportFailure = report;
}
export const watchSemantic = (callback: () => unknown) =>
  documentRuntime.registry.subscribe(applicationState.semantic, () => callback(), {
    immediate: true,
  });
