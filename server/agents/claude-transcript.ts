/**
 * What the agent says of the Bash calls it makes, from Claude Code's native transcript. A
 * first reading goes back from the end to the turn's start, past any large result, and
 * later readings take only what was appended.
 */
import {
  DateTime,
  Effect,
  FileSystem,
  Option,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import { parseRfc3339DateTime } from "../platform/rfc3339";
import { readBack, readTail, type TailState } from "../records/events";
import type { SessionCall } from "../records/activity";
import { isAbsentError } from "../storage/files";

const decodeEntry = Schema.decodeUnknownOption(
  Schema.Struct({
    timestamp: Schema.String,
    isSidechain: Schema.optional(Schema.Boolean),
    message: Schema.Struct({
      id: Schema.optional(Schema.String),
      content: Schema.Array(
        Schema.Struct({
          type: Schema.String,
          id: Schema.optional(Schema.String),
          name: Schema.optional(Schema.String),
          tool_use_id: Schema.optional(Schema.String),
          input: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
        }),
      ),
    }),
  }),
);

interface Call {
  readonly id: string | undefined;
  /** The message that made it, whose calls end before the next message makes any. */
  readonly message: string | undefined;
  /** The agent's words for it; null for a tool other than Bash, or where it gave none. */
  readonly text: string | null;
  readonly since: string;
  readonly returned: boolean;
}

const foldCalls = (
  held: ReadonlyArray<Call>,
  records: ReadonlyArray<unknown>,
): ReadonlyArray<Call> => {
  let calls = held;
  for (const record of records) {
    const entry = Option.getOrNull(decodeEntry(record));
    if (entry === null || entry.isSidechain === true) continue;
    for (const { type, id, name, tool_use_id, input } of entry.message.content) {
      if (type === "tool_result") {
        calls = calls.map((call) =>
          call.id === tool_use_id ? { ...call, returned: true } : call,
        );
      } else if (type === "tool_use") {
        const said = name === "Bash" ? input?.["description"] : undefined;
        const text = typeof said === "string" ? said.trim() : "";
        const call = { id, message: entry.message.id, text: text || null };
        calls = [...calls, { ...call, since: entry.timestamp, returned: false }];
      }
    }
  }
  return calls;
};

const isBefore = (timestamp: string, opened: DateTime.DateTime): boolean =>
  Option.exists(parseRfc3339DateTime(timestamp), (at) =>
    DateTime.isLessThan(at, opened),
  );

/** Whether `record` is an entry from before the turn. Claude Code also keeps lines that
 *  say no time, such as a copy of a request. */
const precedes = (opened: DateTime.DateTime) => (record: unknown) =>
  Predicate.hasProperty(record, "timestamp") &&
  Predicate.isString(record.timestamp) &&
  isBefore(record.timestamp, opened);

/** A reader that keeps the open turn's calls of each transcript it has read. */
export const makeClaudeTranscripts = (fs: FileSystem.FileSystem) => {
  const readings = new Map<
    string,
    { readonly tail: TailState; readonly calls: ReadonlyArray<Call> }
  >();

  /**
   * The Bash call that says what the turn opened at `opened` is doing: the first of its
   * latest message's that has yet to return, else the last the turn made. None does while
   * only another tool's call is open, such as a search the turn waits on.
   */
  return Effect.fn("claudeTranscript.read")(
    function* (
      path: string,
      opened: DateTime.DateTime,
    ): Effect.fn.Return<SessionCall | null, PlatformError.PlatformError> {
      const held = readings.get(path);
      const appended =
        held &&
        (yield* readTail(path, held.tail).pipe(
          Effect.catchTag("LogGoneError", () => Effect.undefined),
          Effect.provideService(FileSystem.FileSystem, fs),
        ));
      const { state, calls } =
        held && appended
          ? { state: appended.state, calls: foldCalls(held.calls, appended.events) }
          : yield* Effect.scoped(
              Effect.flatMap(fs.open(path, { flag: "r" }), (file) =>
                readBack(file, /"tool_use/, precedes(opened)),
              ),
            ).pipe(
              Effect.map(({ state, records }) => ({
                state,
                calls: foldCalls([], records),
              })),
            );
      const turn = calls.filter(({ since }) => !isBefore(since, opened));
      readings.set(path, { tail: state, calls: turn });
      const latest = turn.at(-1)?.message;
      const open = turn.filter(
        ({ message, returned }) => message === latest && !returned,
      );
      const call =
        open.length > 0
          ? open.find(({ text }) => text !== null)
          : turn.findLast(({ text }) => text !== null);
      return call?.text
        ? { text: call.text, since: call.since, open: open.includes(call) }
        : null;
    },
    Effect.catchIf(isAbsentError, () => Effect.succeed(null)),
  );
};
