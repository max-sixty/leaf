/* The Leaf application this document mounted, for code that must reach it without
   loading it. `mountApplication` sets it once; a document Leaf doesn't serve never
   does. Effect UI widgets' services (effect-widget.js), the margin entries a view
   draws (effect-widget.js, `Contribute`), the public facade's mounted routes
   (widget-api.js), and the widget controller (host/widget-controller.js) read it, so
   none of them loads the application, and a call made on a Leaf page runs in the task
   of the input that asked rather than after a module load. The render gate and the
   suite read it too (check-api.js), for the routes under those services with every
   option the routes take. */
import type { AtomRead } from "../base/state-atom.js";
import type { createAnchorTravel } from "../features/anchor-travel.js";
import type { registerContribution } from "../features/contributions.js";
import type {
  refreshContributedCommands,
  setContributedCommands,
} from "../dom/keyboard/scopes.js";
import type { WireInput } from "../records/composition-input.js";
import type { draft } from "../records/draft-delivery.js";
import type { deferredArrival } from "../readings/presentation.js";
import type { createCommandDispatch } from "../records/pending/dispatch.js";
import type { CreateComment, createThreadActions } from "../records/thread/actions.js";
import type {
  createHeldReading,
  showHeldReadings,
} from "../records/thread/held-news.js";
import type {
  PresentationSpec,
  ThreadPresentationHandle,
} from "../records/thread/presentation.js";
import type { ThreadSeatHandle } from "../records/thread/surfaces.js";
import type { ThreadCollection } from "../records/thread/state.js";
import type { ThreadRegion } from "../records/thread/placement.js";
import type { ViewsHost } from "../records/views.js";
import type { reportPageError } from "../transport/layer-client.js";
import type { Anchor } from "../../types/domain.js";
import type { readFile, saveFile } from "./file-api.js";
import type { fetchConnection } from "./http-api.js";
import type { generate } from "./llm-api.js";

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
  offlineInteractive: boolean;
  readThreads: ReadThreads;
  composeThread: (owner: Element, datum?: string) => boolean;
  datumAnchorFor: (owner: Element, datum: string) => Anchor | null;
  registerThreadSeat: (
    owner: Element,
    seat: { outlet: Element; datum: string | null; hold: string | null },
  ) => ThreadSeatHandle;
  releaseThreadSeats: (node: Node) => void;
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
  recordWidgetAction: (
    owner: Element,
    action: {
      verb: string;
      detail?: Record<string, unknown>;
      says?: string;
      attempt?: string;
    },
  ) => Promise<unknown> | null;
  takeBackWidgetAction: (
    owner: Element,
    args: { verb: string; unit?: string },
  ) => Promise<unknown> | null;
  invalidateDom: () => Promise<void>;
  flushMarginLayout: (() => void) | undefined;
  registerThreadPresentation: (
    owner: Element,
    spec: PresentationSpec,
  ) => ThreadPresentationHandle;
  wireInput: WireInput;
  createHeldReading: typeof createHeldReading;
  showHeldReadings: typeof showHeldReadings;
  generate: typeof generate;
  fetchConnection: typeof fetchConnection;
  readFile: typeof readFile;
  saveFile: typeof saveFile;
  draft: typeof draft;
  deferredArrival: typeof deferredArrival;
  views: ViewsHost;
  registerContribution: typeof registerContribution;
  setContributedCommands: typeof setContributedCommands;
  refreshContributedCommands: typeof refreshContributedCommands;
  reportPageError: typeof reportPageError;
};

let current: MountedApplication | null = null;

/** The mounted application, or null where none is. */
export const mounted = (): MountedApplication | null => current;

/** The mounted application, failing clearly when called before boot mounts it. */
export const requireMounted = (): MountedApplication => {
  if (!current) throw new Error("Leaf application has not been mounted");
  return current;
};

export const setMounted = (application: MountedApplication) => {
  current = application;
};
