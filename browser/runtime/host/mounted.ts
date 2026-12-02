/* The Leaf application this document mounted, for code that must reach it without
   loading it. `mountApplication` sets it once; a document Leaf doesn't serve never
   does. Effect UI widgets' services (effect-widget.js), the margin entries a view
   draws (effect-widget.js, `Contribute`), the public facade's mounted routes
   (widget-api.js), and the widget controller (host/widget-controller.js) read it, so
   none of them loads the application, and a call made on a Leaf page runs in the task
   of the input that asked rather than after a module load. The render gate and the
   suite read it too (check-api.js), for the routes under those services with every
   option the routes take. */
import type { createAnchorTravel } from "../features/anchor-travel.js";
import type { registerContribution } from "../features/contributions.js";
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
import type { readThreads as readPageThreads } from "../records/thread/state.js";
import type { ViewsHost } from "../records/views.js";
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

export type PageThreadsReading = ReturnType<typeof readPageThreads> & {
  readonly composing: ActiveComposition | null;
  readonly commentable: boolean;
};

export type RegionThreadsReading = ReturnType<typeof readPageThreads> & {
  readonly places: ReadonlyMap<string, Element>;
  readonly outdated: ReadonlySet<string>;
  readonly composing: ActiveComposition | null;
  readonly commentable: boolean;
};

export type ReadThreads = {
  (): PageThreadsReading;
  (region: Node): RegionThreadsReading;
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
  ) => Promise<boolean | undefined> | ReturnType<ThreadActions["open"]>;
  nextObligation: (options: { within: Element; dir?: number }) => Promise<boolean>;
  openThread: ThreadActions["open"];
  startThread: (command: CreateComment) => ReturnType<ThreadActions["create"]>;
  postComment: ThreadActions["create"];
  threadActions: ThreadActions;
  dispatchWidget: ReturnType<typeof createCommandDispatch>["dispatchWidget"];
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

// Holder-scoped view state shared across startup (before `mountApplication`),
// mounted Leaf (`records/views.js`), and plain-page fallback (`effect-widget.js`) so
// subscriptions, shadow-root reveal capture, and exit tokens stay on one owner across
// startup without re-attaching or duplicating listeners.
const viewRevealListeners = new WeakMap<Element, Set<(member: Element) => void>>();
const observedShadowRoots = new WeakSet<ShadowRoot>();

export const activeViewExit = new WeakMap<Element, symbol>();

export const subscribeViewReveal = (
  holder: Element,
  listener: (member: Element) => void,
): (() => void) => {
  let listeners = viewRevealListeners.get(holder);
  if (!listeners) viewRevealListeners.set(holder, (listeners = new Set()));
  listeners.add(listener);
  return () => {
    const active = viewRevealListeners.get(holder);
    if (!active) return;
    active.delete(listener);
    if (active.size === 0) viewRevealListeners.delete(holder);
  };
};

export const emitViewReveal = (holder: Element, member: Element) => {
  const listeners = viewRevealListeners.get(holder);
  if (!listeners) return;
  for (const listener of [...listeners]) listener(member);
};

// `beforematch` is non-composed, so `document`'s capture listener in `prepaint.js` never
// sees reveals inside a shadow root. Forward them once per shadow root through
// `window.lfViews.reveal` (or `keep` + `emitViewReveal` before `records/views.js` loads).
export const ensureShadowViewReveal = (holder: Element) => {
  const root = holder.getRootNode();
  if (!(root instanceof ShadowRoot) || observedShadowRoots.has(root)) return;
  observedShadowRoots.add(root);
  root.addEventListener(
    "beforematch",
    (event) => {
      const member = event.target;
      if (
        member instanceof HTMLElement &&
        member.parentElement &&
        member.hasAttribute("data-lf-view") &&
        typeof window.lfViews === "object" &&
        window.lfViews !== null
      ) {
        if (window.lfViews.reveal) {
          window.lfViews.reveal(member.parentElement, member);
        } else {
          activeViewExit.delete(member.parentElement);
          window.lfViews.keep(member.parentElement, member, null);
          emitViewReveal(member.parentElement, member);
        }
      }
    },
    true,
  );
};
