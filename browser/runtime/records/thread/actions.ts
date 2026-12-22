/* Typed commands over the current Thread reading.

   A package names a stable Thread key and the meaning of its gesture; this owner
   resolves the current message target and constructs the event. Core controls call
   these same commands. The application ledger remains the one optimistic and
   admission path, so a stale or unavailable command returns null. A new comment
   defaults to the active revision; a resumed draft supplies the revision captured
   with its anchor, even after the active document has changed. */
import { Context } from "/vendor/effect-ui.js";
import { randomId } from "../../base/ids.js";
import { runtime } from "../../state/context.js";
import { editable } from "../../state/thread/model.js";
import { getService } from "../../base/document-context.js";
import { Notifications } from "../../transport/notifications.js";
import { threadCollectionAtom, threadNamed, threadStateAtom } from "./state.js";
import type { AtomRead } from "../../base/state-atom.js";
import type { PendingCommand } from "../../../types/domain.js";
import type { createCommandDispatch } from "../pending/dispatch.js";
import type { createUndo } from "../undo.js";
import type { createThreadDestinations } from "./destination.js";
import type { ThreadRegion } from "./placement.js";
import type { PresentationSpec } from "./presentation.js";
import type { ThreadCollection } from "./state.js";
import type { ThreadCommands } from "./thread-card.js";
import type { WidgetIdentity } from "../../state/widget-output.js";
import type { Anchor } from "../../../types/domain.js";
import { readAtom } from "../../base/state-atom.js";

type Post = ReturnType<typeof createCommandDispatch>["post"];
type CommentInput<T> = T extends unknown
  ? Omit<T, "kind" | "revision"> & { revision?: number | null }
  : never;
export type CreateComment = CommentInput<Extract<PendingCommand, { kind: "comment" }>>;

// A toggle needs the saved reaction in force, including proof that none stands.
export const reactionAvailable = (get: AtomRead) =>
  get(threadCollectionAtom).phase === "ready";

export async function sendReaction(
  event: Extract<Parameters<Post>[0], { kind: "comment" | "reply" }>,
  where: string,
  postReaction: Post,
) {
  const sent = await postReaction(event);
  if (sent) getService(Notifications).announce(`${event.emoji} on ${where}`);
  return sent;
}

export function createThreadActions({
  post,
  withdraw,
  open,
}: {
  post: Post;
  withdraw: ReturnType<typeof createUndo>["withdraw"];
  open: ReturnType<typeof createThreadDestinations>["openPageThread"];
}) {
  const create = (command: CreateComment) => {
    if (!command.text && !command.drawing) return null;
    const {
      revision = runtime.currentRevision,
      attempt = randomId(),
      ...content
    } = command;
    if (revision === null) return null;
    const delivery = post({
      ...structuredClone(content),
      kind: "comment",
      revision,
      attempt,
    });
    return Object.freeze({ key: attempt, delivery });
  };
  const reply = (key: string, text: string, { attempt }: { attempt?: string } = {}) => {
    if (!text) return null;
    const thread = threadNamed(key, readAtom(threadStateAtom));
    if (!thread) return null;
    const revision = runtime.currentRevision;
    if (revision === null) return null;
    return post({
      kind: "reply",
      revision,
      parent: thread.root.id,
      text,
      ...(attempt && { attempt }),
    });
  };

  // The user rewriting a message of their own (`message-edit.js`), written over the
  // revision `base` names. Words the message already says send nothing; none at all
  // delete it.
  const edit = (
    key: string,
    messageId: string,
    text: string,
    { attempt, base }: { attempt?: string; base?: string } = {},
  ) => {
    const thread = threadNamed(key, readAtom(threadStateAtom));
    if (!thread) return null;
    const message = thread.msgs.find(
      (item) => item.id === messageId || item.key === messageId,
    );
    if (!message || !editable(message) || text === message.text) return null;
    return post({
      kind: "edit",
      message: message.id,
      text,
      ...(base !== undefined && { base }),
      ...(attempt && { attempt }),
    });
  };

  // A thread that already stands as asked, such as one resolved elsewhere while its
  // card still draws it open (held-news.js), sends nothing.
  const setResolved = (
    key: string,
    resolved: boolean,
    { attempt }: { attempt?: string } = {},
  ) => {
    if (typeof resolved !== "boolean")
      throw new TypeError("A resolution needs its desired state");
    const thread = threadNamed(key, readAtom(threadStateAtom));
    if (!thread || Boolean(thread.resolved) === resolved) return null;
    return post({
      kind: resolved ? "resolve" : "reopen",
      thread: thread.root.id,
      ...(attempt && { attempt }),
    });
  };

  // An explicit desired state retains the meaning of a control drawn from a held
  // reading. A concurrent change that already achieved it sends nothing.
  const setReaction = (
    key: string,
    messageKey: string,
    emoji: string,
    active: boolean,
  ) => {
    if (typeof active !== "boolean")
      throw new TypeError("A reaction needs its desired state");
    const thread = threadNamed(key, readAtom(threadStateAtom));
    const message = thread?.msgs.find((item) => item.key === messageKey);
    const choice =
      message && message.reactions?.choices.find((item) => item.emoji === emoji);
    if (!choice || active === Boolean(choice.inForce)) return null;
    if (choice.inForce) return withdraw(choice.inForce);
    const revision = runtime.currentRevision;
    if (revision === null) return null;
    return sendReaction(
      {
        kind: "reply",
        parent: message.id,
        revision,
        emoji,
      },
      `${message.agent}'s reply`,
      post,
    );
  };

  return Object.freeze({
    async open(
      key: string,
      {
        message = null,
        ...options
      }: { message?: string | null } & Parameters<
        ReturnType<typeof createThreadDestinations>["openPageThread"]
      >[1] = {},
    ) {
      const thread = threadNamed(key, readAtom(threadStateAtom));
      if (!thread) return null;
      const target =
        message === null ? thread : thread.msgs.find((item) => item.key === message);
      if (!target) return null;
      return open(
        target.id,
        message === null ? options : { ...options, part: "message" },
      );
    },
    create,
    reply,
    edit,
    setResolved,
    setReaction,
  });
}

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

type ThreadActionMethods = ReturnType<typeof createThreadActions>;

/** The page's thread acts, which the application provides (`application.ts`): the
 *  commands above (`threadActions`), what widgets read and start threads by, and the
 *  acts a thread's card takes (`commands`). */
export class ThreadActions extends Context.Service<
  ThreadActions,
  Readonly<{
    readThreads: ReadThreads;
    /** Open the comment box on the widget `caller`, or on the datum it draws for
     *  `datum`; false where that isn't drawn. */
    composeThread: (caller: WidgetIdentity, datum?: string) => boolean;
    /** Toggle the thread card or resume a put-away draft owned by `widget`'s
     *  `ThreadMark`; false when none stands so the mark can open the comment box. */
    pressMark: (widget: string) => boolean;
    /** Make the package's view under `owner` the page's primary thread reader until the
     *  returned end (records/thread/presentation.js). */
    registerThreadPresentation: (owner: Element, spec: PresentationSpec) => () => void;
    startThread: (command: CreateComment) => ReturnType<ThreadActionMethods["create"]>;
    threadActions: ThreadActionMethods;
    commands: ThreadCommands;
  }>
>()("leaf/ThreadActions") {}
