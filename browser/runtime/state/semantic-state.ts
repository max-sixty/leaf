/* The page's application state, `applicationState`: one immutable root that compiled
   pure folds publish synchronously, and the page's presentation of what they publish
   (base/presentation.js). DOM nodes and network promises stay out of the root, in the
   modules that own them. Importing this module mounts no view and starts no delivery.

   Each owner a publication leaves behind holds its region of the presentation from the
   publication's step until it has drawn what it now reads, as a seat does
   (host/widget-host.js, `makeWidgetHostLayer`) and a package's reader until its view has
   laid out the threads it tells it of (annotations/thread-widgets.ts, `PrimaryThreadView`). */
import { Effect, UiAtom } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { type AtomRead } from "../base/state-atom.js";
import * as presentation from "../base/presentation.js";
import { createSemanticApplication } from "./semantic-application.js";
import { isUnclaimed } from "./unclaimed.js";

export const applicationState = createSemanticApplication({
  registry: documentRuntime.registry,
});

// The root, read once.
export const readApplication = applicationState.peek;
/** Whether a reading is being adopted and presented (`now`), from before its adoption
 *  publishes: the state feed holds its reads back while it is. `StateApplication` alone
 *  sets it (host/state-application.js, `receiveState`); a test stands in for that. */
export const stateApplying = { now: false };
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
/** The agent's name, read through `get` (internal runtime callers). */
export const agentName = (get: AtomRead) => get(agentAtom);
/** Shared `UiAtom` of the page's agent name (`/runtime/leaf.js`, `AgentName`). */
export const AgentName = UiAtom.share(agentAtom, { name: "leaf/AgentName" });
// Whether a session holds the page's claim, by the server's reading: false before one
// has arrived, and once the session that claimed it has ended.
const pageClaimedPart = selectPart(
  ({ authoritative }) =>
    authoritative?.claim_session != null && !isUnclaimed(authoritative),
);
export const pageClaimedAtom = pageClaimedPart.atom;
// How the server answered the page's latest read.
const reachPart = selectPart((root) => root.reach);
export const reachAtom = reachPart.atom;
// The attempts of the gestures still waiting for their POST's answer, in ledger order.
export const sendingPart = selectPart((root) => root.effective.sending);
export const sendingAtom = sendingPart.atom;
// Whether something the user did is waiting to send: the server can't be reached, or it
// has left a send unanswered for two seconds.
export const unsentAtom = selectPart((root) => root.effective.unsent).atom;
// The page's recent history and stamped versions as widgets read them
// (`PageHistory`, /runtime/leaf.js).
const history = selectPart((root) => ({
  phase: root.effective.phase,
  events: root.authoritative?.browser.history ?? [],
  versions: root.authoritative?.versions ?? [],
}));
export const PageHistory = UiAtom.share(history.atom, { name: "leaf/PageHistory" });
export const projectDocument = applicationState.projectDocument;
export const selectWidgets = applicationState.selectWidgets;
/** Claims `region` of the page's presentation, unfinished until the returned release. */
export const attachApplicationPresentation = presentation.hold;
/** Says whether one owner owes `region` a draw, which it claims while it does, until the
 *  owner's scope closes. */
export const presentationOwed = (region: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      let release: (() => void) | null = null;
      return (owed: boolean) => {
        if (owed) release ??= attachApplicationPresentation(region);
        else {
          release?.();
          release = null;
        }
      };
    }),
    (owe) => Effect.sync(() => owe(false)),
  );
export const widgetRegion = (widget: string, drawing?: string | null) =>
  drawing ? `widget:${widget}:render:${drawing}` : `widget:${widget}:render`;

export const whenApplicationPresented = () => presentation.whenPresented();
export const applicationPresented = () => presentation.presented();
/** The regions of the page whose presentation work stands. A reader outside the page
 *  whose wait for presentation ran out names them. */
export const renderReadiness = () => presentation.read();
export const whenWidgetsPresented = (widgets: readonly string[]) =>
  presentation.whenPresented(widgets.map((widget) => widgetRegion(widget)));
export const whenApplicationRegionsPresented = presentation.whenPresented;
export const applicationRegionsPresented = (regions: readonly string[]) =>
  presentation.presented(regions);
export const readApplicationPresentation = presentation.read;
const semanticReading = applicationState.select((root) => ({
  effective: root.effective,
  data: root.data,
  revision: root.document.revision,
}));
export const watchSemantic = (
  callback: (root: ReturnType<typeof readApplication>) => unknown,
) => semanticReading.subscribe(() => callback(readApplication()));
