/* Pure readings of the events an unresolved browser gesture carries.

   The ledger holding each gesture, and the lifecycle that decides when it leaves, belong
   to the application publisher (`runtime/state/semantic-application.js`). */
import { PENDING } from "../thread/identity.js";
import { MESSAGE_KINDS } from "../kernel-facts.js";
import type { BrowserCommand, Command, LocalEdit } from "../../../types/domain.js";
import type { MessageKind } from "../../../types/contract.js";
import type { WidgetDescriptor } from "../semantic-application.js";

export const isThreadEvent = (
  event: Command,
): event is Extract<Command, { kind: MessageKind }> => MESSAGE_KINDS.has(event.kind);

// A gesture that hands a thread to the agent: a message (words or a reaction), or
// the user rewriting words of theirs (server/records/threads.ts, `exchange`).
// `tests/turn_cases.json` holds this and `turnMessage` to the server's reading.
export const isTurnEvent = (event: Command) =>
  isThreadEvent(event) || event.kind === "edit";

// The message a turn shows on: a rewrite's message, else its own
// (server/records/threads.ts, `turnMessage`).
export const turnMessage = (turn: {
  kind: string;
  id: string;
  message?: string;
}): string => (turn.kind === "edit" && turn.message ? turn.message : turn.id);

export const threadForAttempt = (
  event: Extract<Command, { kind: MessageKind }>,
  timestamp: string,
) => ({
  ...event,
  id: `${PENDING}${event.attempt}`,
  content_version: `${PENDING}${event.attempt}`,
  author: "user",
  ts: timestamp,
  pending: true as const,
});

// A rewrite as this tab draws it on its message before the log has it.
export const editForAttempt = (
  event: Extract<Command, { kind: "edit" }>,
  timestamp: string,
): LocalEdit => ({
  ...event,
  id: `${PENDING}${event.attempt}`,
  author: "user",
  ts: timestamp,
  pending: true,
});

// The fields through which a command names another event: a reply's `parent`, a
// resolution's `thread`, a rewrite's `message` and the revision it was written over
// (`base`), an undo's `undoes`. A gesture of this tab's still sending is named there by its pending
// id, so these are the gesture's dependencies on the ledger. Each is renamed to the id
// the log gave once the log has answered (`nameAdmitted`), and a gesture naming one the
// log refused goes with it (`refuse`, state/semantic-application.js). A new field naming an event
// joins this list, and nothing that reads or renames dependencies changes.
const NAMING_FIELDS = ["parent", "thread", "message", "base", "undoes"] as const;
/** Those that name an event for itself, where `parent` and `thread` name the thread it
 * stands in. */
export const EVENT_FIELDS = ["message", "base", "undoes"] as const;

const pendingId = (value: unknown): value is string =>
  typeof value === "string" && value.startsWith(PENDING);

/** Whether `event` names the event `id` in any field that names an event. */
export const namesEvent = (event: Command, id: string) =>
  NAMING_FIELDS.some((field) => (event as Record<string, unknown>)[field] === id);

/** Whether `event` still names a gesture of this tab's by its pending id. */
export const namesPending = (event: Command) =>
  NAMING_FIELDS.some((field) => pendingId((event as Record<string, unknown>)[field]));

/** `event` with each pending id it names in `fields` replaced by the id `admitted` gives
 * that gesture's attempt, where the log has one; `event` itself where none changes. */
export const nameAdmitted = <E extends Command>(
  event: E,
  admitted: (attempt: string) => string | null,
  fields: readonly (typeof NAMING_FIELDS)[number][] = NAMING_FIELDS,
): E => {
  let named = event;
  for (const field of fields) {
    const value = (event as Record<string, unknown>)[field];
    const id = pendingId(value) ? admitted(value.slice(PENDING.length)) : null;
    if (id) named = { ...named, [field]: id };
  }
  return named;
};

/** The widget dispatcher's command, before the ledger assigns its attempt. */
export const actionForWidget = (
  descriptor: Pick<WidgetDescriptor, "id">,
  command: {
    verb: string;
    detail?: Record<string, unknown>;
    attempt?: string;
    says?: string;
    through?: number;
  },
  revision: number,
): Extract<BrowserCommand, { kind: "action" }> => ({
  kind: "action",
  revision,
  widget: descriptor.id,
  verb: command.verb,
  detail: structuredClone(command.detail ?? {}),
  ...(command.attempt && { attempt: command.attempt }),
  ...(command.says && { says: command.says }),
  ...(command.through !== undefined && { through_seq: command.through }),
});
