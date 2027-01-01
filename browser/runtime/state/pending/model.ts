/* Pure readings of the events an unresolved browser gesture carries.

   The ledger holding each gesture, and the lifecycle that decides when it leaves, belong
   to the application publisher (`runtime/state/semantic-application.js`). */
import { deriveEventId } from "../../shared/event-id.js";
import { MESSAGE_KINDS } from "../kernel-facts.js";
import type { BrowserCommand, Command, LocalEdit } from "../../../types/domain.js";
import type { MessageKind } from "../../../types/contract.js";
import type { WidgetDescriptor } from "../semantic-application.js";

export const isThreadEvent = (
  event: Command,
): event is Extract<Command, { kind: MessageKind }> => MESSAGE_KINDS.has(event.kind);

// A gesture that hands a thread to the agent: a message (words or a reaction), or
// the user rewriting words of theirs (server/records/threads.ts, `exchange`).
// `tests/turn_cases.json` holds this to the turns the server folds.
export const isTurnEvent = (event: Command) =>
  isThreadEvent(event) || event.kind === "edit";

export const threadForAttempt = (
  event: Extract<Command, { kind: MessageKind }>,
  timestamp: string,
) => {
  const id = deriveEventId(event.attempt);
  return {
    ...event,
    id,
    content_version: id,
    author: "user",
    ts: timestamp,
    pending: true as const,
  };
};

// A rewrite as this tab draws it on its message before the log has it.
export const editForAttempt = (
  event: Extract<Command, { kind: "edit" }>,
  timestamp: string,
): LocalEdit => ({
  ...event,
  id: deriveEventId(event.attempt),
  author: "user",
  ts: timestamp,
  pending: true,
});

// The fields through which a command names another event: a reply's `parent`, a
// resolution's `thread`, a rewrite's `message` and the revision it was written over
// (`base`), an undo's `undoes`. A gesture naming one the log refused goes with it
// (`refuse`, state/semantic-application.js). A new field naming an event joins this list,
// and nothing that reads dependencies changes.
const NAMING_FIELDS = ["parent", "thread", "message", "base", "undoes"] as const;

/** Whether `event` names the event `id` in any field that names an event. */
export const namesEvent = (event: Command, id: string) =>
  NAMING_FIELDS.some((field) => (event as Record<string, unknown>)[field] === id);

/** The widget dispatcher's command, before the ledger assigns its attempt. */
export const actionForWidget = (
  descriptor: Pick<WidgetDescriptor, "id">,
  command: {
    verb: string;
    detail?: Record<string, unknown>;
    attempt?: string;
    summary?: string;
  },
  revision: number,
): Extract<BrowserCommand, { kind: "action" }> => ({
  kind: "action",
  revision,
  widget: descriptor.id,
  verb: command.verb,
  detail: structuredClone(command.detail ?? {}),
  ...(command.attempt && { attempt: command.attempt }),
  ...(command.summary && { summary: command.summary }),
});
