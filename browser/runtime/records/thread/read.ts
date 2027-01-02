/* What the views of threads ask of read tracking (host/read-tracking.js), which keeps
   what the page has shown of each message: `Exposure` on what they draw, and
   `OpenFirstUnread` as the user asks for the first unread message. */
import { GO_TO_OPEN, runsIf } from "../../dom/keyboard/key-reading.js";
import { pageCommand } from "../../dom/keyboard/key-scopes.js";
import { hasUnread } from "../../state/thread/model.js";
import { threadList } from "./state.js";
import {
  Command,
  Component,
  Context,
  Effect,
  Mount,
  Schema,
  Stream,
} from "/vendor/effect-ui.js";

const BodyReading = Schema.Struct({
  // The messages a body shows, each in the version it draws.
  items: Schema.Array(
    Schema.Struct({ message: Schema.String, version: Schema.String }),
  ),
  // The agent's words it shows, as the interaction trace names them.
  feedback: Schema.NullOr(
    Schema.Struct({
      reply_id: Schema.optional(Schema.NullOr(Schema.String)),
      input_id: Schema.optional(Schema.NullOr(Schema.String)),
      reply_kind: Schema.String,
      presentation_kind: Schema.String,
      surface: Schema.String,
    }),
  ),
});
export type BodyReading = typeof BodyReading.Type;

export class ReadTracking extends Context.Service<
  ReadTracking,
  Readonly<{
    /** Watches what the user sees of `body`, which draws `reading`, until the returned
     *  end. A later call for the same body replaces its reading. */
    observe: (body: Element, reading: BodyReading) => () => void;
    /** Runs `then` after the next pass over the bodies drawn, once what that pass read
     *  counts as read in the threads: what still stands unread then is what the page
     *  has not shown whole, as a thread's Next unread asks. */
    afterPass: (then: () => void) => void;
  }>
>()("leaf/ReadTracking") {}

/** On a body whose exposure read tracking watches while a view draws it: a message, a
 *  fold for the messages it folds, or the agent's words in a step or a status line. */
export const Exposure = Mount.make(
  "leaf/Exposure",
  { args: BodyReading.fields },
  (body: Element, _args, changes) =>
    Effect.gen(function* () {
      const { observe } = yield* ReadTracking;
      let stop = () => {};
      yield* Stream.runForEach(changes, (reading) =>
        Effect.sync(() => {
          stop = observe(body, reading);
        }),
      ).pipe(Effect.ensuring(Effect.sync(() => stop())));
      return Component.noop;
    }),
);

/** Opens the first unread message of the thread keyed `thread`, or of the page where it
 *  is null. */
export class OpenFirstUnread extends Command.Service<OpenFirstUnread>()(
  "leaf/OpenFirstUnread",
  { args: { thread: Schema.NullOr(Schema.String) } },
) {}
/** The command's press at the end of the panel's page field (panel/field.ts). */
export const NEXT_UNREAD = Object.freeze({
  action: "next-unread",
  command: "thread.unread.first",
  tone: "thread" as const,
});
export const FirstUnreadKeys = pageCommand(
  "FirstUnreadKeys",
  (get) => ({
    command: NEXT_UNREAD.command,
    title: "first unread",
    keys: [],
    through: { command: GO_TO_OPEN, binding: "u" },
    does: runsIf(threadList(get).some(hasUnread)),
    travels: true,
  }),
  () => OpenFirstUnread.make({ thread: null }),
);
