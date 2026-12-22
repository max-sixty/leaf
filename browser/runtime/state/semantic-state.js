/* Compiled from semantic-state.ts by build/typescript.mjs; edit that file. */ /* The page's application state, `applicationState`: one immutable root that compiled
   pure folds publish synchronously, and the page's presentation of what they publish
   (base/presentation.js). DOM nodes and network promises stay out of the root, in the
   modules that own them. Importing this module mounts no view and starts no delivery.

   Each owner a publication leaves behind holds its region of the presentation from the
   publication's step until it has drawn what it now reads, as a seat does
   (host/widget-seat.js, `makeSeatLayer`) and a package's reader until its view has
   laid out the threads it tells it of (threads.js, `PrimaryReader`). */
import { documentRuntime } from "../base/effect-runtime.js";
import {                createStateAtom } from "../base/state-atom.js";
import * as presentation from "../base/presentation.js";
import { createSemanticApplication } from "./semantic-application.js";
import { isUnheld } from "./unheld.js";
export { widgetReadingIn } from "./semantic-application.js";

export const applicationState = createSemanticApplication({
  registry: documentRuntime.registry,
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
// has arrived, and once the session that claimed it has ended.
const pageClaimedPart = selectPart(
  ({ authoritative }) =>
    authoritative?.claim_session != null && !isUnheld(authoritative),
);
export const pageClaimedAtom = pageClaimedPart.atom;
// Who answers what the user asks here: the agent holding the page, or a hosted copy's.
// Empty where nobody reads it, and before the server's reading arrives.
const answererPart = selectPart(({ authoritative }) =>
  authoritative?.publication || authoritative?.claim_session != null
    ? authoritative.agent
    : "",
);
export const answererAtom = answererPart.atom;
// How the server answered the page's latest read.
const reachPart = selectPart((root) => root.reach);
export const reachAtom = reachPart.atom;
// The attempts of the gestures still waiting for their POST's answer, in ledger order.
const sendingPart = selectPart((root) => root.effective.sending);
export const sendingAtom = sendingPart.atom;
// The page's history as widgets read it (`readHistory`, widget-api.js).
const history = selectPart((root) => ({
  phase: root.phase,
  events: root.authoritative?.browser.history ?? [],
}));
export const readHistory = (get          ) => get(history.atom);
export const projectDocument = applicationState.projectDocument;
export const selectWidgets = applicationState.selectWidgets;
/** Claims `region` of the page's presentation, unfinished until the returned release. */
export const attachApplicationPresentation = presentation.hold;
export const widgetRegion = (widget        , drawing                ) =>
  drawing ? `widget:${widget}:render:${drawing}` : `widget:${widget}:render`;

export const whenApplicationPresented = () => presentation.whenPresented();
export const applicationPresented = () => presentation.presented();
/** The regions of the page whose presentation work stands. A reader outside the page
 *  whose wait for presentation ran out names them. */
export const presentationStanding = () => presentation.read();
export const whenWidgetsPresented = (widgets                   ) =>
  presentation.whenPresented(widgets.map((widget) => widgetRegion(widget)));
export const whenApplicationRegionsPresented = (
  regions                  ,
  current                ,
) => presentation.whenPresented(regions, current);
export const applicationRegionsPresented = (regions                   ) =>
  presentation.presented(regions);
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
