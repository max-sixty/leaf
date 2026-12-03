/* The page's application state, `applicationState`: one immutable root that compiled
   pure folds publish synchronously, and the presenters that paint it. DOM nodes and
   network promises stay out of the root, in the modules that own them. Importing this
   module mounts no view and starts no delivery. */
import { Atom, Effect } from "/vendor/effect-ui.js";
import { batch, computed, effect, signal, untracked } from "/vendor/signals-core.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { type AtomRead, createStateAtom, readAtom } from "../base/state-atom.js";
import { sameFields } from "../base/snapshot.js";
import {
  createPresentationCoordinator,
  createPresentationPipeline,
} from "../base/presentation.js";
import { createSemanticApplication } from "./semantic-application.js";

import { bindQueuedWork } from "../lib/queued-work.js";
import { tick } from "./version-signal.js";

let reportPresentationFailure = (reason: unknown) =>
  console.error("leaf: presentation failed", reason);
const presentation = createPresentationCoordinator({
  reportFailure: (reason) => reportPresentationFailure(reason),
});
// The fixed order of document-wide presentation stages: the document's readers hear that
// it changed (`presentDocument`), projection decorates widget output, threads resolve
// passages over that decoration, obligations locate controls in threads, and
// annotations measure those targets. A widget's element draws a `state` Leaf
// sets before that set returns (host/element-integration.js), so its nodes are in before
// the pass that follows the publication. A draw a widget makes on its own schedule,
// its first included, is ordered against no pass; the drawing of an arriving widget's
// first sets (host/element-integration.js) presents the document again as it ends.
// An imperative render commits in its synchronous stretch; what the thread stage decides
// later, where it places and seats each thread, reaches the margin as readings its paint
// follows (records/thread/anchor-placement.js `placedAt`, records/thread/surfaces.js
// `claimed`), so a commit that moves one repaints annotations before the pass settles.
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
export const readApplication = applicationState.read;
// A selection of one part of the root, exposing both its Effect `atom` (in
// `documentRuntime.registry`) and its Preact-compatible `read()` / `subscribe()`.
export const selectPart = <T>(
  derive: (root: ReturnType<typeof readApplication>) => T,
) => applicationState.select(derive);
// A reader of one part of the root, through its own selection. A key or button
// reflection tracks what it reads (dom/keyboard/scopes.js), and a region's paint
// follows it (`applicationPresenter`), so each reads again only when that part moves. An accessor that reads the whole root would make every
// reflection read again on every publication.
export const readPart = <T>(derive: (root: ReturnType<typeof readApplication>) => T) =>
  selectPart(derive).read;
// What the page calls its agent: the name the server's answer gives, or "the agent"
// before one has arrived. Every surface naming the agent's side reads it here.
const agentPart = selectPart((root) => root.authoritative?.agent || "the agent");
export const agentAtom = agentPart.atom;
export const agentName = agentPart.read;
/** The agent's name as a reader that takes `get` reads it (widget-api.js, `agentName`). */
export const agentNameWith = (get: AtomRead) => get(agentAtom);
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
export const projectDocument = applicationState.projectDocument;
export const selectWidgets = applicationState.selectWidgets;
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
// The region reads the root as each outermost publication ends, before it seals
// (`claim` in `createSemanticApplication`), and claims a paint where the reading
// changed. A subscriber would claim too late: inside another Atom batch, as in an
// atom's listener or an outer `Atom.batch`, it hears the publication only as that batch
// drains, after the seal, so a synchronous reader of the coordinator would see the
// page presented while the region still owes its paint, and `whenDocumentPresented()`
// would resolve before the paint. Inside such a batch the reading's node still holds what it built
// before the root moved, so the read rebuilds it first (`refresh`), and the selections
// it reads rebuild as it reads them. That reaches one level: a reading must `get`
// selections of the root itself (`selectPart`), since a selection of another selection
// can still hold its old value there. Nothing listens to the node, so the region mounts
// it until it disconnects; the registry drops a node nothing holds, and a rebuilt one
// would answer a new reading, and claim a paint, at every publication.
//
// `paint(value, current, get)` runs on the next presentation pass, in `DOCUMENT_STAGES`
// order, and paints from `value`. What else of Leaf's it reads, such as the comment
// box's draft or an age a message shows, it reads through `get`, after an await
// included, and a change to any of it claims the region again with the reading as it
// stands, unless a paint is already owed. A change heard in the synchronous stretch the
// pass runs the paint in, its code and an Effect's prefix, is the paint's own write to
// what it read, and claims the region once the paint has settled, so a paint never
// supersedes itself as it runs. A change heard while the paint waits, as on a widget's
// preparation, claims at once, as one heard between paints does, and so does a write the
// paint makes after it waits. Each paint is handed a fresh `get`, so a paint
// follows what it read and no more, and a paint a later one replaced follows nothing.
// Such a claim lands as the change is heard, which for a publication inside another
// Atom batch is after it seals, so a part of the root a publication moves that the
// region paints belongs in the reading.
// What it reads that isn't Leaf's, such as the elements it marks, it looks up where it
// uses it and follows none of it; a caller that changes the document presents it
// (`presentDocument`). Registration records the reading without painting it.
//
// The paint's `get` is the `get` of a build of `paintReads`, an atom the region builds
// as each paint starts and holds no value of its own. A read through it after its build
// has returned still makes the atom depend on what it reads (Effect's AtomRegistry,
// `readTracked`), the path by which an Effect-returning atom follows what its effect
// reads after a `yield*`. An Effect-returning atom would run the paint itself, as the
// registry rebuilt it, rather than in its stage of the pipeline's pass, so the region
// keeps the paint in the pipeline and follows its reads through this atom. The thread
// region is the one whose paint reads through `get`; once its views read what they draw
// in their own components (browser/AGENTS.md, "Renderers"), leaving the region paint
// only where each thread sits, the paint takes no `get` and `paintReads` goes.
//
// The returned `present()` claims the region with the reading as it stands, unless that
// is null, even where it has not changed, as `presentDocument` does. `disconnect()`
// ends the region: it claims nothing more and its paint under way is interrupted.
export const regionPresenter = <T extends object>({
  region,
  reading,
  paint,
}: {
  region: string;
  reading: (get: AtomRead) => T | null;
  paint: (value: T, current: () => boolean, get: AtomRead) => unknown;
}) => {
  const registry = documentRuntime.registry;
  const readingAtom = Atom.make(reading).pipe(Atom.withEquality(sameFields));
  const unmount = registry.mount(readingAtom);
  // A paint reads through the `get` of a build of this atom made as the paint starts,
  // which follows what the paint reads until the next paint builds it again and drops
  // it. A build that a read moving makes instead is no paint's, and claims the region.
  let paintGet: AtomRead = readAtom;
  let builds = 0;
  let handed = 0;
  let handing = false;
  const paintReads = Atom.make((get) => {
    paintGet = get;
    builds += 1;
    if (handing) handed = builds;
    return builds;
  });
  // The paint's own build, made now even inside an outer batch, which would otherwise
  // make it as the batch ends.
  const handOut = () => {
    handing = true;
    try {
      registry.refresh(paintReads);
      registry.get(paintReads);
    } finally {
      handing = false;
    }
    return paintGet;
  };
  // Whether a claim waits for its paint, which reads all there is to read; the paint
  // under way; whether its synchronous stretch runs, which ends by the microtask after
  // the paint starts; and whether something it read moved in that stretch.
  let owed = false;
  let painting: object | null = null;
  let stretch = false;
  let movedInStretch = false;
  const settled = (run: object) => {
    if (painting !== run) return;
    painting = null;
    stretch = false;
    if (movedInStretch && !owed && connected) void present();
    movedInStretch = false;
  };
  const presenter = pipeline.presenter({
    stage: region,
    attach: () => presentation.attach(region),
    paint: (value: T, current) => {
      owed = false;
      const run = {};
      painting = run;
      stretch = true;
      movedInStretch = false;
      queueMicrotask(() => {
        if (painting === run) stretch = false;
      });
      let painted: unknown;
      try {
        painted = paint(value, current, handOut());
      } catch (error) {
        settled(run);
        throw error;
      }
      if (Effect.isEffect(painted))
        return painted.pipe(Effect.ensuring(Effect.sync(() => settled(run))));
      if (painted instanceof Promise) return painted.finally(() => settled(run));
      settled(run);
      return painted;
    },
  });
  let connected = true;
  let claimed = registry.get(readingAtom);
  const claim = (value: T | null) => {
    claimed = value;
    if (value === null || !connected) return pipeline.passed();
    owed = true;
    return presenter.sync(value);
  };
  const present = () => {
    registry.refresh(readingAtom);
    return claim(registry.get(readingAtom));
  };
  const stopReads = registry.subscribe(paintReads, (build) => {
    if (build === handed || owed) return;
    if (stretch) movedInStretch = true;
    else void present();
  });
  const publicationClaim = () => {
    registry.refresh(readingAtom);
    const value = registry.get(readingAtom);
    if (value !== claimed) void claim(value);
  };
  publicationClaims.push(publicationClaim);
  documentPresenters.push(present);
  const disconnect = () => {
    if (!connected) return;
    connected = false;
    publicationClaims.splice(publicationClaims.indexOf(publicationClaim), 1);
    documentPresenters.splice(documentPresenters.indexOf(present), 1);
    stopReads();
    unmount();
    presenter.disconnect();
  };
  return Object.freeze({ present, disconnect });
};

// `applicationPresenter` registers one region of the page, such as `obligations` in
// records/obligations/view.js, that repaints when the parts of the application state
// it reads change. It is the Preact form of `regionPresenter`, which each region moves
// to as its readers take `get`.
//
// `reading()` runs when its selected inputs move and returns the value to paint, or
// null when the region has nothing to paint (before the page has read the log, or while
// its renderer is not mounted). `paint(value, current)` runs on the next presentation
// pass, in `DOCUMENT_STAGES` order, and reads the state as it is then.
//
// Semantic dependencies are implicit. Both functions read through `readPart`
// selectors; native Preact computed values and effects follow those reads. A publication
// that changes a part `paint` read schedules a paint. One that changes only parts
// `reading` read schedules a paint only if `reading` now returns a different value. One
// that changes neither carries the region's last paint into the new epoch
// (base/presentation.js, `begin`). Reading the whole root subscribes to every publication,
// so renderers select the parts they draw.
//
// Recording sees only the paint's synchronous code. A paint's reads of signals outside
// the state, such as the time it shows (`clockValue`), are followed too, and a change to
// one repaints the region; nothing else the paint reads is followed. The returned
// `present()` runs `reading` again and asks for a paint of what it returns, unless that
// is null, even where it has not changed.
//
// The returned `committed()` is the region's own DOM commit. It settles at once when the
// region owes no paint, and settles after its synchronous paint stretch when claimed.
export const applicationPresenter = <T>({
  region,
  reading,
  paint,
  failSoft,
}: {
  region: string;
  reading: () => T | null;
  paint: (value: T, current: () => boolean) => unknown;
  failSoft?: (reason: unknown) => unknown;
}) => {
  // Reading identity decides whether a region needs new content. Preact owns its
  // dependencies, including subscriptions to values outside the application state.
  const revision = signal(0);
  const selected = computed(() => {
    revision.value;
    const epoch = untracked(() => readApplication().semanticEpoch);
    const value = reading();
    if (epoch !== untracked(() => readApplication().semanticEpoch))
      throw new Error(`the ${region} region's reading moved a part it read`);
    return value;
  });
  let claimed: T | null | undefined;
  let owed = false;
  // What the latest paint read, followed until the next paint replaces it.
  let following: (() => void) | null = null;
  const forget = () => {
    following?.();
    following = null;
  };
  const presenter = pipeline.presenter({
    stage: region,
    attach: () => presentation.attach(region),
    paint: (value: T, current) => {
      owed = false;
      forget();
      let first = true;
      let outcome: { value: unknown } | { error: unknown } | undefined;
      const stop = effect(() => {
        if (!first) {
          // Claim in the publication's own task, before its presentation is sealed.
          // The actual paint still belongs to the shared presentation pass.
          if (!owed && current()) {
            untracked(() => {
              const next = selected.value;
              if (next !== null) void claim(next);
            });
          }
          return;
        }
        first = false;
        try {
          outcome = { value: paint(value, current) };
        } catch (error) {
          outcome = { error };
        }
      });
      if (current()) following = stop;
      else stop();
      if (outcome && "error" in outcome) throw outcome.error;
      return outcome?.value;
    },
    failSoft,
  });
  const claim = (value: T | null) => {
    claimed = value;
    if (value === null) return pipeline.passed();
    owed = true;
    return presenter.sync(value);
  };
  // Mechanical inputs can change without publishing. Explicit presentation invalidates
  // the computed reading and claims it in one batch, so its observer cannot duplicate it.
  const present = () =>
    untracked(() =>
      batch(() => {
        tick(revision);
        return claim(selected.value);
      }),
    );
  documentPresenters.push(present);
  // Registration records the initial value without drawing it. Future changed values
  // synchronously claim their region; present() can request the first paint earlier.
  let first = true;
  effect(() => {
    const value = selected.value;
    if (first || value === null) {
      first = false;
      claimed = value;
    } else if (value !== claimed) untracked(() => claim(value));
  });
  // A document-wide region lives as long as the page; disconnect releases its renderer,
  // and a region that may mount again reads null while it is not mounted.
  const disconnect = () => {
    forget();
    presenter.disconnect();
  };
  return Object.freeze({ present, disconnect, committed: presenter.committed });
};

// How many passes have presented a change to the document under every region
// (`presentDocument`). A reader of the page's own nodes that the page's reading doesn't
// hear (readings/passages.js, `pageReadingVersion`), as a datum's label is, reads it. It
// is an outside reading, so a reactive render that reads one follows it and repaints
// when the nodes it drew from change, as the floating panel's quote does when a datum's
// label does. It moves in the first stage of the pass, a region of its own, so its
// readers read the page once however many changes reach that pass, as the mounts of a
// page of widgets each present theirs: every widget naming something reads it
// (panel/names.js), and a move for each mount would have a page of n widgets read their
// names n² times as it loads. The other regions have claimed by then, which owes them
// nothing more.
const documentChanges = createStateAtom(0);
export const documentChangesAtom = documentChanges.atom;
export const documentChanged = documentChanges.read;
const documentReaders = pipeline.presenter({
  stage: "document:readers",
  attach: () => presentation.attach("document:readers"),
  paint: () => void documentChanges.set(documentChanges.peek() + 1),
});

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
export const projectionRegionsPresented = (widgets: readonly string[]) =>
  applicationRegionsPresented(["projection:chrome", ...widgets.flatMap(widgetRegions)]);
// Once for each pass, as the page is presented, which a reader of the presented page
// waits for (annotations/preview.js); and at each region a pass paints, for a reader that
// needs only some of them (records/projection/presentation.js, `updateCoverage`).
export const watchPresentation = presentation.subscribe;
export const watchRegions = presentation.subscribeRegions;
export const readApplicationPresentation = presentation.read;
export function setPresentationFailureReporter(
  report: (reason: unknown, title: string) => unknown,
) {
  reportPresentationFailure = (reason) => report(reason, "Presentation failed");
}
export const watchSemantic = (
  callback: (root: ReturnType<typeof readApplication>) => unknown,
) =>
  applicationState
    .select((root) => root.semanticEpoch)
    .subscribe(() => callback(readApplication()));
