/* The Leaf application's narrow Effect services, provided via `Layer` in
   `application.ts` and resolved via `getService` until the single root provides them. */
import { Context } from "/vendor/effect-ui.js";
import { documentContextFor } from "../readings/effect-root.js";
import type { AtomRead } from "../base/state-atom.js";
import type { createAnchorTravel } from "../features/anchor-travel.js";
import type { createCommandDispatch } from "../records/pending/dispatch.js";
import type { createDataProjection } from "../records/projection/data.js";
import type { CreateComment, createThreadActions } from "../records/thread/actions.js";
import type {
  PresentationSpec,
  ThreadPresentationHandle,
} from "../records/thread/presentation.js";
import type { ThreadSeatHandle } from "../records/thread/surfaces.js";
import type { ThreadCollection } from "../records/thread/state.js";
import type { ThreadRegion } from "../records/thread/placement.js";
import type { Anchor } from "../../types/domain.js";

type ThreadActionMethods = ReturnType<typeof createThreadActions>;
type DispatchMethods = ReturnType<typeof createCommandDispatch>;
type ProjectionMethods = ReturnType<typeof createDataProjection>;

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

export class ThreadActions extends Context.Service<
  ThreadActions,
  Readonly<{
    readThreads: ReadThreads;
    composeThread: (owner: Element, datum?: string) => boolean;
    registerThreadSeat: (
      owner: Element,
      seat: { outlet: Element; datum: string | null; hold: string | null },
    ) => ThreadSeatHandle;
    registerThreadPresentation: (
      owner: Element,
      spec: PresentationSpec,
    ) => ThreadPresentationHandle;
    startThread: (command: CreateComment) => ReturnType<ThreadActionMethods["create"]>;
    threadActions: ThreadActionMethods;
  }>
>()("leaf/ThreadActions") {}

export class CommandDispatch extends Context.Service<
  CommandDispatch,
  Readonly<{
    dispatchWidget: DispatchMethods["dispatchWidget"];
    recordWidgetAction: DispatchMethods["recordWidgetAction"];
    takeBackWidgetAction: DispatchMethods["takeBackWidgetAction"];
  }>
>()("leaf/CommandDispatch") {}

export class PageNavigation extends Context.Service<
  PageNavigation,
  Readonly<{
    navigateToDatum: ReturnType<typeof createAnchorTravel>["navigateToDatum"];
    openObligation: (
      id: string,
      from?: Element | null,
    ) => Promise<boolean | undefined> | ReturnType<ThreadActionMethods["open"]>;
    // The walk within the element the address `within` names, read from `from` (or the page
    // when omitted) as `elementById` reads it; an address that names nothing walks nowhere.
    nextObligation: (options: {
      within: string;
      from?: Element | null;
    }) => Promise<boolean>;
  }>
>()("leaf/PageNavigation") {}

export class WidgetProjection extends Context.Service<
  WidgetProjection,
  Readonly<{
    projectMarked: ProjectionMethods["projectMarked"];
    invalidateDom: () => Promise<void>;
  }>
>()("leaf/WidgetProjection") {}

export class MarginLayout extends Context.Service<MarginLayout, () => void>()(
  "leaf/MarginLayout",
) {}

export const getService = <I, S>(
  service: Context.Key<I, S>,
  doc: Document = document,
): S => Context.getUnsafe(documentContextFor(doc), service);
