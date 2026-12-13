/* The Leaf application's Effect service tags (`Context.Service`), provided by
   `application.ts` (and `tests/runtime/boot.mjs`) at the composition root. */
import { Context } from "/vendor/effect-ui.js";
import type { AtomRead } from "../base/state-atom.js";
import type { createAnchorTravel } from "../features/anchor-travel.js";
import type { createCommandDispatch } from "../records/pending/dispatch.js";
import type { CreateComment, createThreadActions } from "../records/thread/actions.js";
import type {
  PresentationSpec,
  ThreadPresentationHandle,
} from "../records/thread/presentation.js";
import type { ThreadCollection } from "../records/thread/state.js";
import type { ThreadCommands } from "../records/thread/thread-card.js";
import type { ThreadRegion } from "../records/thread/placement.js";
import type { WidgetIdentity } from "../state/widget-output.js";
import type { Anchor } from "../../types/domain.js";

type ThreadActionMethods = ReturnType<typeof createThreadActions>;
type DispatchMethods = ReturnType<typeof createCommandDispatch>;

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
    /** Open the comment box on the widget `caller`, or on the datum it draws for
     *  `datum`; false where that isn't drawn. */
    composeThread: (caller: WidgetIdentity, datum?: string) => boolean;
    /** Hand back what Leaf drew in a widget's thread outlet as the outlet leaves. */
    releaseOutlet: (outlet: Element) => void;
    registerThreadPresentation: (
      owner: Element,
      spec: PresentationSpec,
    ) => ThreadPresentationHandle;
    startThread: (command: CreateComment) => ReturnType<ThreadActionMethods["create"]>;
    threadActions: ThreadActionMethods;
    /** What a thread's card acts by (records/thread/card.ts). */
    cardCommands: ThreadCommands;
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
      caller: WidgetIdentity,
    ) => Promise<boolean | undefined> | ReturnType<ThreadActionMethods["open"]>;
    // The walk within the element the address `within` names, read from where `caller`
    // is drawn as `elementById` reads it; an address that names nothing walks nowhere.
    nextObligation: (within: string, caller: WidgetIdentity) => Promise<boolean>;
  }>
>()("leaf/PageNavigation") {}

export class MarginLayout extends Context.Service<MarginLayout, () => void>()(
  "leaf/MarginLayout",
) {}
