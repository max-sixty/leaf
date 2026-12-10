/* The page's application state, `applicationState`: one immutable root that compiled
   pure folds publish synchronously, and the document stages that paint it. DOM nodes and
   network promises stay out of the root, in the modules that own them. Importing this
   module mounts no view and starts no delivery. */
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { type AtomRead, invalidate, invalidation } from "../base/state-atom.js";
import { sameFields } from "../base/snapshot.js";
import {
  createDocumentPass,
  createPresentationCoordinator,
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
presentation.seal(presentation.begin());

// The order of the document-wide stages that depend on one another: document readers
// hear DOM changes (`presentDocument`), threads resolve passages and commit seats, and
// annotations measure those targets. Any stage no other stage reads stays off this list
// and paints after these (`createDocumentPass`).
const DOCUMENT_STAGES = ["document:readers", "thread", "annotations"] as const;

const documentPass = createDocumentPass({
  stages: DOCUMENT_STAGES,
  bindJob: bindQueuedWork,
});

let activePresentation: object | null = null;
const sealActivePresentation = () => {
  if (!activePresentation) return;
  const current = activePresentation;
  activePresentation = null;
  presentation.seal(current);
};
export const applicationState = createSemanticApplication({
  registry: documentRuntime.registry,
  onBegin: () => {
    activePresentation = presentation.begin();
  },
});

// The root, read once.
export const readApplication = applicationState.peek;
// A selection of one part of the root, its `atom` in `documentRuntime.registry`, kept
// mounted for the page's life so one-off reads (`readAtom`) reuse the cached node.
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
// The page's history as widgets read it (`readHistory`, widget-api.js).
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

type RegisteredStage = {
  readingAtom: Atom.Atom<unknown>;
  claimed: unknown;
  connected: boolean;
  present: () => Promise<void>;
  claim: (value: unknown) => void;
};
const registeredStages: RegisteredStage[] = [];
const stageSignal = invalidation();

// One mounted atom tracks the root and every registered stage's reading. Effect Atom
// rebuilds stale readings at arbitrary depth during `Atom.batch` collection and notifies
// this subscriber during `BatchPhase.commit`, where dirty stages claim their coordinator
// tickets before `activePresentation` seals. If a stage reading throws during collection,
// `activePresentation` still seals so `whenApplicationPresented` waiters do not wedge.
const documentPassAtom = Atom.make((get) => {
  get(stageSignal);
  const root = get(applicationState.atom);
  try {
    const readings = registeredStages.map(
      (stage) => [stage, get(stage.readingAtom)] as const,
    );
    return { root, readings };
  } catch (error) {
    sealActivePresentation();
    throw error;
  }
});
documentRuntime.registry.subscribe(documentPassAtom, ({ readings }) => {
  for (const [stage, value] of readings) {
    if (!stage.connected || value === stage.claimed) continue;
    stage.claimed = value;
    if (value !== null) stage.claim(value);
  }
  sealActivePresentation();
});

/** Register one document-wide stage (`thread`, `annotations`).
 * `reading(get)` derives what the stage paints (compared with `sameFields`, or `null`
 * when nothing is to paint). Registration records the initial reading without painting.
 * `present()` forces a pass with the current reading; `committed()` resolves after the
 * stage's synchronous paint stretch; `disconnect()` retires the stage. */
export const documentStage = <T extends object>({
  region,
  reading,
  paint,
}: {
  region: string;
  reading: (get: AtomRead) => T | null;
  paint: (value: T, current: () => boolean) => unknown;
}) => {
  const force = invalidation();
  const readingAtom = Atom.make((get) => {
    get(force);
    return reading(get);
  }).pipe(Atom.withEquality(sameFields));
  const scheduled = documentPass.stage({
    stage: region,
    attach: () => presentation.attach(region),
    paint,
  });
  const present = () => {
    if (!entry.connected) return documentPass.passed();
    invalidate(force);
    return entry.claimed === null
      ? documentPass.passed()
      : scheduled.claim(entry.claimed as T);
  };
  const entry: RegisteredStage = {
    readingAtom,
    claimed: documentRuntime.registry.get(readingAtom),
    connected: true,
    present,
    claim: (value) => void scheduled.claim(value as T),
  };
  registeredStages.push(entry);
  invalidate(stageSignal);
  const disconnect = () => {
    if (!entry.connected) return;
    entry.connected = false;
    const index = registeredStages.indexOf(entry);
    if (index >= 0) registeredStages.splice(index, 1);
    scheduled.disconnect();
    invalidate(stageSignal);
  };
  return Object.freeze({ present, disconnect, committed: scheduled.committed });
};

// Moved by each pass that presents a change to the document (`presentDocument` or
// `presentDocumentReaders`) so readers of page DOM nodes recompute once per pass.
export const documentChangesAtom = invalidation();
const presented = version();
export const documentPresented = () => presented.read();
const documentReaders = documentPass.stage({
  stage: "document:readers",
  attach: () => presentation.attach("document:readers"),
  paint: () => {
    presented.move();
    invalidate(documentChangesAtom);
  },
});

/** Claim the document's readers alone so each reads the page once in the pass. */
export const presentDocumentReaders = () => documentReaders.claim(true);

/** Claim every document-wide stage so waiters observe the full pass. */
export const presentDocument = () => {
  for (const stage of registeredStages) void stage.present();
  return documentReaders.claim(true);
};

// The page has caught up with the root it is reading: every stage the current
// publications claimed has painted, carrying the first paint failure of the pass.
// Wait a microtask before reading `documentPass.passed()` so a call made inside an outer
// `Atom.batch` observes claims opened when that batch drains.
export const whenDocumentPresented = () => Promise.resolve().then(documentPass.passed);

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
    [...new Set(widgets)].map((widget) => widgetRegion(widget)),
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
const semanticReading = applicationState.select((root) => ({
  effective: root.effective,
  data: root.data,
  phase: root.phase,
  revision: root.document.revision,
}));
export const watchSemantic = (
  callback: (root: ReturnType<typeof readApplication>) => unknown,
) => semanticReading.subscribe(() => callback(readApplication()));
