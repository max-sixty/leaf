/**
 * The turns a Codex task's native transcript records. A first reading goes back from the
 * end until it knows the latest turn, and later readings take only what was appended.
 */
import {
  type DateTime,
  Effect,
  FileSystem,
  Option,
  type PlatformError,
  Schema,
  Stream,
} from "effect";
import { parseRfc3339Utc } from "../platform/rfc3339";
import {
  initialTailState,
  parseJsonlObjects,
  readRange,
  readTail,
  type TailState,
} from "../records/events";
import { isAbsentError } from "../storage/files";

const decodeMeta = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      type: Schema.Literal("session_meta"),
      payload: Schema.Struct({ id: Schema.NonEmptyString }),
    }),
  ),
);

const decodeTurnEvent = Schema.decodeUnknownOption(
  Schema.Struct({
    type: Schema.Literal("event_msg"),
    timestamp: Schema.NonEmptyString,
    payload: Schema.Struct({
      type: Schema.Literals(["task_started", "task_complete", "turn_aborted"]),
      turn_id: Schema.NonEmptyString,
    }),
  }),
);

interface TurnEvent {
  readonly turn: string;
  readonly starts: boolean;
  readonly cut: boolean;
  readonly at: DateTime.Utc;
}

const turnEvents = (records: ReadonlyArray<unknown>): ReadonlyArray<TurnEvent> =>
  records.flatMap((record) => {
    const event = decodeTurnEvent(record);
    if (Option.isNone(event)) return [];
    const at = parseRfc3339Utc(event.value.timestamp);
    if (Option.isNone(at)) return [];
    const { type, turn_id } = event.value.payload;
    return [
      {
        turn: turn_id,
        starts: type === "task_started",
        cut: type === "turn_aborted",
        at: at.value,
      },
    ];
  });

interface CodexTurns {
  readonly sessionId: string;
  /** The turns whose start was read, which leaves out those before the first reading. */
  readonly started: ReadonlySet<string>;
  readonly turn: string | null;
  readonly openedAt: DateTime.Utc | null;
  readonly closedAt: DateTime.Utc | null;
  /** Whether Codex says the turn was aborted rather than completed. */
  readonly cut: boolean;
}

const foldTurns = (turns: CodexTurns, events: ReadonlyArray<TurnEvent>): CodexTurns => {
  const started = new Set(turns.started);
  let { turn, openedAt, closedAt, cut } = turns;
  for (const event of events) {
    if (event.starts) {
      started.add(event.turn);
      turn = event.turn;
      openedAt = event.at;
      closedAt = null;
      cut = false;
    } else if (event.turn === turn) {
      closedAt = event.at;
      cut = event.cut;
    }
  }
  return { sessionId: turns.sessionId, started, turn, openedAt, closedAt, cut };
};

const BLOCK_BYTES = 256 * 1024;

/** Read back from the end until the latest turn's start, and `sought`'s, are read. */
const readBack = Effect.fnUntraced(function* (
  file: FileSystem.File,
  sought: string | null,
): Effect.fn.Return<
  { readonly tail: TailState; readonly events: ReadonlyArray<TurnEvent> },
  PlatformError.PlatformError
> {
  const { ino, size } = yield* file.stat;
  let tail: TailState = {
    ...initialTailState(),
    inode: Option.getOrElse(ino, () => 0n),
  };
  let events: ReadonlyArray<TurnEvent> = [];
  let position = Number(size);
  let lineEnd: Uint8Array = new Uint8Array(0);
  while (
    position > 0 &&
    !events.some(({ starts, turn }) => starts && (sought === null || turn === sought))
  ) {
    const start = Math.max(0, position - BLOCK_BYTES);
    let block = Buffer.concat([
      yield* readRange(file, start, position - start),
      lineEnd,
    ]);
    position = start;
    if (tail.offset === 0) {
      block = block.subarray(0, block.lastIndexOf("\n") + 1);
      if (block.length === 0) continue;
      tail = {
        ...tail,
        offset: start + block.length,
        lastLine: new Uint8Array(block.subarray(-1024)),
      };
    }
    const whole = start === 0 ? 0 : block.indexOf("\n") + 1 || block.length;
    lineEnd = block.subarray(0, whole);
    const records = parseJsonlObjects(block.subarray(whole), {
      prefilter: /"event_msg"/,
    });
    events = [...turnEvents(records.map(({ record }) => record)), ...events];
  }
  return { tail, events };
});

/** A reader that keeps what it has read of each transcript for as long as it lives. */
export const makeCodexTranscripts = (fs: FileSystem.FileSystem) => {
  const readings = new Map<
    string,
    {
      readonly tail: TailState;
      readonly turns: CodexTurns;
      readonly sought: string | null;
    }
  >();

  /**
   * The turns `path` records, or `undefined` where it is missing or names no session.
   * `started` holds `sought` wherever the transcript records that turn's start.
   */
  return Effect.fn("codexTranscript.read")(
    function* (
      path: string,
      sought: string | null,
    ): Effect.fn.Return<CodexTurns | undefined, PlatformError.PlatformError> {
      const held = readings.get(path);
      if (held !== undefined) {
        const appended = yield* readTail(path, held.tail).pipe(
          Effect.catchTag("LogGoneError", () => Effect.undefined),
          Effect.provideService(FileSystem.FileSystem, fs),
        );
        if (appended !== undefined) {
          const turns = foldTurns(held.turns, turnEvents(appended.events));
          if (sought === null || sought === held.sought || turns.started.has(sought)) {
            readings.set(path, { ...held, tail: appended.state, turns });
            return turns;
          }
        }
      }

      const first = yield* fs
        .stream(path)
        .pipe(Stream.decodeText(), Stream.splitLines, Stream.runHead);
      const meta = Option.flatMap(first, decodeMeta);
      if (Option.isNone(meta)) return undefined;
      const { events, tail } = yield* Effect.scoped(
        Effect.flatMap(fs.open(path, { flag: "r" }), (file) => readBack(file, sought)),
      );
      const turns = foldTurns(
        {
          sessionId: meta.value.payload.id,
          started: new Set(),
          turn: null,
          openedAt: null,
          closedAt: null,
          cut: false,
        },
        events,
      );
      readings.set(path, { tail, turns, sought });
      return turns;
    },
    Effect.catchIf(isAbsentError, () => Effect.undefined),
  );
};
