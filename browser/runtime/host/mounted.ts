/* The routes the Leaf application this document mounted builds over its own state, for
   code that must reach them without loading the application: the thread actions, a
   widget's dispatch and the other closures `mountApplication` composes from the
   collaborators it constructs. A function a module owns is imported from that module,
   which a page evaluates once however many entries name it (build/runtime-bundle.mjs),
   so none passes through here. `mountApplication` sets the application once, before
   the boot draws the page, loads a widget's module or runs the page's `<script>`
   elements (leaf.js), and reading it before then throws. Leaf's widget services
   (leaf-services.js), the thread widget API (threads.js) and the public facade
   (widget-api.js) read it, so none of them loads the application, and a call runs in
   the task of the input that asked rather than after a module load. The render gate
   and the suite read it too (check-api.js), for the routes under those services with
   every option the routes take. */
import type { AtomRead } from "../base/state-atom.js";
import type { createAnchorTravel } from "../features/anchor-travel.js";
import type { createCommandDispatch } from "../records/pending/dispatch.js";
import type { CreateComment, createThreadActions } from "../records/thread/actions.js";
import type {
  PresentationSpec,
  ThreadPresentationHandle,
} from "../records/thread/presentation.js";
import type { ThreadSeatHandle } from "../records/thread/surfaces.js";
import type { ThreadCollection } from "../records/thread/state.js";
import type { ThreadRegion } from "../records/thread/placement.js";
import type { Anchor } from "../../types/domain.js";

type ThreadActions = ReturnType<typeof createThreadActions>;

export type ActiveComposition = Readonly<{
  anchor: Anchor;
  seated: boolean;
  exact: boolean;
}>;

export type PageThreadsReading = ThreadCollection & {
  readonly composing: ActiveComposition | null;
  readonly commentable: boolean;
};

export type RegionThreadsReading = ThreadCollection & {
  readonly places: ReadonlyMap<string, Element>;
  readonly outdated: ReadonlySet<string>;
  readonly composing: ActiveComposition | null;
  readonly commentable: boolean;
};

export type ReadThreads = {
  (get: AtomRead): PageThreadsReading;
  (get: AtomRead, region: ThreadRegion): RegionThreadsReading;
};

export type MountedApplication = {
  readThreads: ReadThreads;
  composeThread: (owner: Element, datum?: string) => boolean;
  registerThreadSeat: (
    owner: Element,
    seat: { outlet: Element; datum: string | null; hold: string | null },
  ) => ThreadSeatHandle;
  navigateToDatum: ReturnType<typeof createAnchorTravel>["navigateToDatum"];
  openObligation: (
    id: string,
    from?: Element | null,
  ) => Promise<boolean | undefined> | ReturnType<ThreadActions["open"]>;
  // The walk within the element the address `within` names, read from `from` as
  // `elementById` reads it; an address that names nothing walks nowhere.
  nextObligation: (options: { within: string; from: Element }) => Promise<boolean>;
  openThread: ThreadActions["open"];
  startThread: (command: CreateComment) => ReturnType<ThreadActions["create"]>;
  postComment: ThreadActions["create"];
  threadActions: ThreadActions;
  dispatchWidget: ReturnType<typeof createCommandDispatch>["dispatchWidget"];
  recordWidgetAction: ReturnType<typeof createCommandDispatch>["recordWidgetAction"];
  takeBackWidgetAction: ReturnType<
    typeof createCommandDispatch
  >["takeBackWidgetAction"];
  invalidateDom: () => Promise<void>;
  flushMarginLayout: (() => void) | undefined;
  registerThreadPresentation: (
    owner: Element,
    spec: PresentationSpec,
  ) => ThreadPresentationHandle;
};

let current: MountedApplication | null = null;

/** The mounted application, failing clearly when called before boot mounts it. */
export const mounted = (): MountedApplication => {
  if (!current) throw new Error("Leaf application has not been mounted");
  return current;
};

export const setMounted = (application: MountedApplication) => {
  current = application;
};
