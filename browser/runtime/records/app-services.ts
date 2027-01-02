/* The Leaf application's Effect service tags (`Context.Service`) whose owner stands above
   the modules that ask for it, or reaches more than they may: each owner's Layer
   provides its own (`application.ts` composes them). A tag holds no code, so any module
   from `records/` up may ask for it. */
import { Context, type Effect } from "/vendor/effect.js";
import type { Caret } from "../base/saved-position.js";
import type { Arrive } from "../dom/arrival-plan.js";
import type { UserIntent } from "../dom/user-intent.js";
import type { CapturedAnchor } from "../readings/anchor-resolution.js";
import type { Segment } from "../readings/passages.js";
import type { Anchor, PendingCommand } from "../../types/domain.js";
import type { EditorDestination } from "./draft-editors.js";
import type { makeWritingResume } from "./draft-resume.js";
import type { makeUndo } from "./undo.js";
import type { makeCommandDispatch, Post, Sent } from "./pending/dispatch.js";
import type {
  createThreadDestinations,
  OpenThread,
  ShowElement,
} from "./thread/destination.js";
import type { Walk } from "./walks.js";
import type { WidgetIdentity } from "../state/widget-output.js";

/** Sends the user's acts (host/delivery.js, `sendingLayer`). `post` gives the answer
 *  alone. */
export class Sending extends Context.Service<
  Sending,
  Readonly<{ send: (event: PendingCommand) => Sent | null; post: Post }>
>()("leaf/Sending") {}

/** Takes the user's acts back (undo.js). */
export class Undo extends Context.Service<Undo, Effect.Success<typeof makeUndo>>()(
  "leaf/Undo",
) {}

/** Puts the user back in a draft (draft-resume.js). */
export class WritingResume extends Context.Service<
  WritingResume,
  Effect.Success<typeof makeWritingResume>
>()("leaf/WritingResume") {}

/** Sends a widget's acts and takes them back (pending/dispatch.js). */
export class CommandDispatch extends Context.Service<
  CommandDispatch,
  Effect.Success<typeof makeCommandDispatch>
>()("leaf/CommandDispatch") {}

/** Where threads open and are drawn (records/thread/destination.js), and which thread
 *  the user is at: the one drawn there (`threadHere`), and the one there whether or not
 *  it is drawn (`threadAtCurrentLocation`). */
export class ThreadDestinations extends Context.Service<
  ThreadDestinations,
  Omit<ReturnType<typeof createThreadDestinations>, "layer">
>()("leaf/ThreadDestinations") {}

/** Anchor travel: every navigation, each superseding the one before, and the routes to
 *  threads with the passive moves that carry the user as the readers change
 *  (features/anchor-travel.js), for as long as the document's root stands. */
export class AnchorTravel extends Context.Service<
  AnchorTravel,
  Readonly<{
    /** An arrival a walk makes at a place of its own, as at a question. */
    arrive: Arrive;
    /** Puts the user in a draft's editor, or with `onFrame` on the box it stands in,
     *  answering with what they landed on. `travel: false` opens it where they stand. */
    arriveEditor: (
      resolve: () => EditorDestination | null | undefined,
      options: {
        intent: UserIntent;
        caret: Caret | null;
        onFrame?: boolean;
        travel?: boolean;
      },
    ) => Promise<Element | null | undefined>;
    showMatch: (segments: readonly Segment[]) => Promise<void>;
    restoreSelection: (
      anchor: CapturedAnchor | Anchor,
      options: { backward: boolean; intent: UserIntent },
    ) => Promise<boolean>;
    followFragment: (url: URL) => (() => Promise<boolean>) | null;
    returnUnder: (intent: UserIntent, work: () => Promise<void>) => Promise<void>;
    navigateToDatum: (
      caller: WidgetIdentity,
      attribute: string,
      key: string,
      options?: { success?: string; missing?: string; focus?: boolean },
    ) => Promise<boolean>;
    openPageThread: OpenThread;
    /** Has the widget holding a thread's target draw the part it is about. */
    drawThread: (id: string, intent: UserIntent) => Promise<boolean>;
    showElement: ShowElement;
    moveThread: (id: string, to: "panel" | "page") => void;
  }>
>()("leaf/AnchorTravel") {}

export class PageNavigation extends Context.Service<
  PageNavigation,
  Readonly<{
    navigateToDatum: AnchorTravel["Service"]["navigateToDatum"];
    restoreSelection: AnchorTravel["Service"]["restoreSelection"];
    /** Goes to the question or task `id` names, answering whether the user arrived.
     *  `from` is the widget that asked, where one did. */
    goTo: (id: string, from?: WidgetIdentity) => Promise<boolean>;
    /** Steps to the next question waiting on the user inside `region`, or on the whole
     *  page where it is null, for the widget `from`. */
    nextQuestion: (region: Element | null, from: WidgetIdentity) => Promise<boolean>;
    /** The walk `q` steps, over the questions waiting on the user. */
    questions: Walk;
    /** The one it steps while none waits on them, over every open question. */
    openQuestions: Walk;
  }>
>()("leaf/PageNavigation") {}
