/* Compiled from semantic-state.ts by build/typescript.mjs; edit that file. */ /* The page's application state, `applicationState`: one immutable root that compiled
   pure folds publish synchronously, and the presentation of each publication. DOM nodes
   and network promises stay out of the root, in the modules that own them. Importing
   this module mounts no view and starts no delivery.

   Each publication begins the page's presentation and seals it at once: no owner claims
   a region before it, and one that claims a region as it hears the publication, as a
   package's reader does as its reading changes (records/thread/presentation.js), joins
   the publication's presentation in that task, before any waiter reads it
   (base/presentation.js, `whenCurrentRegionsPresented`). */
import { documentRuntime, reportFault } from "../base/effect-runtime.js";
import {                createStateAtom } from "../base/state-atom.js";
import { createPresentationCoordinator } from "../base/presentation.js";
import { createSemanticApplication } from "./semantic-application.js";
export { widgetReadingIn } from "./semantic-application.js";

const presentation = createPresentationCoordinator({
  reportFailure: (cause) => reportFault("Presentation failed", cause),
});
presentation.seal(presentation.begin());

export const applicationState = createSemanticApplication({
  registry: documentRuntime.registry,
  onBegin: () => {
    presentation.seal(presentation.begin());
  },
});

// The root, read once.
export const readApplication = applicationState.peek;
/** Whether a reading is being adopted and presented, from before its adoption publishes:
 *  Undo's key reads it through `get`, so the key follows it as the presentation ends, the
 *  state feed holds its reads back while it is, and the first presentation waits it out
 *  (page-startup.js). `StateApplication` alone sets it (host/state-application.js,
 *  `receiveState`); a test stands in for that. */
export const stateApplying = createStateAtom(false);
// A selection of one part of the root, its `atom` in `documentRuntime.registry`, kept
// mounted for the page's life so one-off reads (`readAtom`) reuse the cached node.
export const selectPart =    (
  derive                                                 ,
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
export const agentName = (get          ) => get(agentAtom);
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
export const readHistory = (get          ) => get(history.atom);
export const projectDocument = applicationState.projectDocument;
export const selectWidgets = applicationState.selectWidgets;
export const attachApplicationPresentation = (region        ) =>
  presentation.attach(region);
export const widgetRegion = (widget        , drawing                ) =>
  drawing ? `widget:${widget}:render:${drawing}` : `widget:${widget}:render`;

export const whenApplicationPresented = () => presentation.whenCurrentPresented();
export const applicationPresented = () => presentation.currentPresented();
/** Whether the current publication has sealed and which of its regions have yet to
 *  present. A reader outside the page whose wait for presentation ran out names them. */
export const presentationStanding = () => presentation.read();
export const whenWidgetsPresented = (widgets                   ) =>
  presentation.whenCurrentRegionsPresented(
    widgets.map((widget) => widgetRegion(widget)),
  );
export const whenApplicationRegionsPresented = (
  regions                  ,
  current                ,
) => presentation.whenCurrentRegionsPresented(regions, current);
export const applicationRegionsPresented = (regions                   ) =>
  presentation.currentRegionsPresented(regions);
export const whenProjectionRegionsPresented = (
  widgets                   ,
  current                ,
) =>
  whenApplicationRegionsPresented(
    [...new Set(widgets)].map((widget) => widgetRegion(widget)),
    current,
  );
export const watchPresentation = presentation.subscribe;
export const readApplicationPresentation = presentation.read;
const semanticReading = applicationState.select((root) => ({
  effective: root.effective,
  data: root.data,
  phase: root.phase,
  revision: root.document.revision,
}));
export const watchSemantic = (
  callback                                                       ,
) => semanticReading.subscribe(() => callback(readApplication()));
