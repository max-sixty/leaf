/**
 * Unsent user drafts per page.
 *
 * Stored in `<pageDir>/drafts@73.json` under `<pageDir>/drafts.lock`, with
 * optimistic concurrency (`expect`), cancellation tracking (`cancelled`), and
 * automatic eviction of any draft whose `attempt` has already been admitted
 * into `events.jsonl`.
 */
import {
  Effect,
  type FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { RefusedError } from "../platform/refusals";
import { readEvents } from "../records/events";
import { jsonValidator } from "../source/schema";
import { DRAFTS_FILE, DRAFTS_LOCK } from "../storage/files";
import { type RecordCorruptError, defineRecord } from "../storage/records";
import { randomHex } from "./security";

const AttemptSchema = Schema.String.check(Schema.isMinLength(1)).check(
  Schema.isMaxLength(128),
);

const StoredDraftSchema = Schema.Struct({
  attempt: AttemptSchema,
  text: Schema.String,
  payload: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  held: Schema.optionalKey(Schema.String),
  heldAttempt: Schema.optionalKey(AttemptSchema),
  version: Schema.Finite.check(Schema.isInt()).check(
    Schema.isGreaterThanOrEqualTo(0),
  ),
});

type StoredDraftRecord = typeof StoredDraftSchema.Type;

const DraftsStoreSchema = Schema.Struct({
  store: Schema.String.check(Schema.isMinLength(1)),
  version: Schema.Finite.check(Schema.isInt()).check(
    Schema.isGreaterThanOrEqualTo(0),
  ),
  drafts: Schema.Record(Schema.String, StoredDraftSchema),
  cancelled: Schema.Record(Schema.String, Schema.Literal(true)),
});

export type DraftsStore = typeof DraftsStoreSchema.Type;

const DRAFTS_RECORD = defineRecord({
  kind: "drafts",
  since: 73,
  schema: DraftsStoreSchema,
});

export interface DraftsReading {
  readonly store: string;
  readonly version: number;
  readonly drafts: Readonly<Record<string, StoredDraftRecord>>;
}

export interface DraftWriteAnswer {
  readonly written: boolean;
  readonly settled?: true | undefined;
  readonly store: string;
  readonly version: number;
  readonly record: StoredDraftRecord | null;
}

const ATTEMPT_JSON_SCHEMA = { type: "string", minLength: 1, maxLength: 128 };
const ACTIVE_JSON_SCHEMA = {
  type: "object",
  properties: {
    attempt: ATTEMPT_JSON_SCHEMA,
    text: { type: "string" },
    payload: { type: "object" },
    held: { type: "string" },
    heldAttempt: ATTEMPT_JSON_SCHEMA,
  },
  required: ["attempt", "text"],
  dependentRequired: { held: ["heldAttempt"], heldAttempt: ["held"] },
  additionalProperties: false,
};
const SETTLED_JSON_SCHEMA = {
  type: "object",
  properties: {
    attempt: ATTEMPT_JSON_SCHEMA,
    settled: { const: true },
    heldAttempt: ATTEMPT_JSON_SCHEMA,
  },
  required: ["attempt", "settled"],
  additionalProperties: false,
};
const WRITE_JSON_SCHEMA = {
  type: "object",
  properties: {
    context: { type: "string", minLength: 1 },
    expect: { type: "array", items: ATTEMPT_JSON_SCHEMA },
    record: { anyOf: [ACTIVE_JSON_SCHEMA, SETTLED_JSON_SCHEMA] },
  },
  required: ["context", "expect", "record"],
  additionalProperties: false,
};

const validateWritePayload = jsonValidator(WRITE_JSON_SCHEMA);

/** A new empty drafts store under a fresh identity. */
export const noDrafts = (): DraftsStore => ({
  store: randomHex(16),
  version: 0,
  drafts: {},
  cancelled: {},
});

const admittedAttempts = Effect.fnUntraced(function* (
  pageDir: string,
  candidates: ReadonlyArray<string>,
): Effect.fn.Return<
  ReadonlySet<string>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  if (candidates.length === 0) return new Set();
  const wanted = new Set(candidates);
  const events = yield* readEvents(pageDir).pipe(
    Effect.orElseSucceed(() => [] as const),
  );
  const found = new Set<string>();
  for (const event of events) {
    if (event.attempt !== undefined && wanted.has(event.attempt)) {
      found.add(event.attempt);
    }
  }
  return found;
});

const cancelledKeys = (record: {
  readonly attempt: string;
  readonly heldAttempt?: string | undefined;
}): ReadonlyArray<string> => {
  const prefix = `${record.attempt.length}:${record.attempt}:`;
  return record.heldAttempt !== undefined
    ? [prefix, `${prefix}${record.heldAttempt}`]
    : [prefix];
};

interface MutableDraftsStore {
  store: string;
  version: number;
  drafts: Record<string, StoredDraftRecord>;
  cancelled: Record<string, true>;
}

const cloneStore = (store: DraftsStore): MutableDraftsStore => ({
  store: store.store,
  version: store.version,
  drafts: { ...store.drafts },
  cancelled: { ...store.cancelled },
});

const settleSent = Effect.fnUntraced(function* (
  pageDir: string,
  stored: MutableDraftsStore,
  checkOnly = false,
): Effect.fn.Return<
  boolean,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const attempts = Object.values(stored.drafts).map((rec) => rec.attempt);
  if (attempts.length === 0) return false;
  const admitted = yield* admittedAttempts(pageDir, attempts);
  const sentContexts = Object.entries(stored.drafts)
    .filter(([, rec]) => admitted.has(rec.attempt))
    .map(([ctx]) => ctx);
  if (sentContexts.length > 0 && !checkOnly) {
    for (const ctx of sentContexts) delete stored.drafts[ctx];
    stored.version += 1;
  }
  return sentContexts.length > 0;
});

const changeStore = <T>(
  pageDir: string,
  change: (
    stored: MutableDraftsStore,
  ) => Effect.Effect<
    readonly [boolean, T],
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  >,
): Effect.Effect<
  readonly [DraftsStore, T],
  | RefusedError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock
> =>
  Effect.gen(function* () {
    const pathService = yield* Path.Path;
    const fileLock = yield* FileLock;
    const targetPath = pathService.join(pageDir, DRAFTS_FILE);
    const lockPath = pathService.join(pageDir, DRAFTS_LOCK);

    return yield* fileLock.withLock(lockPath, () =>
      Effect.gen(function* () {
        const existing = yield* DRAFTS_RECORD.read(targetPath);
        const working = cloneStore(existing ?? noDrafts());
        const [changed, result] = yield* change(working);
        if (!changed && existing !== undefined) {
          return [working, result] as const;
        }
        yield* DRAFTS_RECORD.write(targetPath, { ...working });
        return [working, result] as const;
      }),
    );
  });

/** Read all unsent drafts for `pageDir`, evicting any sent attempts. */
export const readDrafts = Effect.fn("drafts.readDrafts")(function* (
  pageDir: string,
): Effect.fn.Return<
  DraftsReading,
  | RefusedError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const pathService = yield* Path.Path;
  const targetPath = pathService.join(pageDir, DRAFTS_FILE);
  const existing = yield* DRAFTS_RECORD.read(targetPath);
  let stored: DraftsStore;
  if (
    existing === undefined ||
    (yield* settleSent(pageDir, cloneStore(existing), true))
  ) {
    const [updated] = yield* changeStore(pageDir, (working) =>
      settleSent(pageDir, working, false).pipe(
        Effect.map((changed) => [changed, undefined] as const),
      ),
    );
    stored = updated;
  } else {
    stored = existing;
  }
  return {
    store: stored.store,
    version: stored.version,
    drafts: stored.drafts,
  };
});

/**
 * Apply one tab's draft write or settlement.
 */
export const writeDraft = Effect.fn("drafts.writeDraft")(function* (
  pageDir: string,
  payload: unknown,
): Effect.fn.Return<
  DraftWriteAnswer,
  | RefusedError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const validationError = validateWritePayload(payload);
  if (validationError !== null) {
    return yield* new RefusedError({
      reason: `invalid draft: ${validationError.message}`,
    });
  }
  if (!Predicate.isObject(payload)) {
    return yield* new RefusedError({ reason: "invalid draft" });
  }
  const context = String(payload["context"]);
  const expectRaw = payload["expect"];
  const expect = Array.isArray(expectRaw)
    ? new Set(expectRaw.filter(Predicate.isString))
    : new Set<string>();
  const rawRecord = Predicate.isObject(payload["record"])
    ? payload["record"]
    : {};
  const attempt = String(rawRecord["attempt"]);
  const rawSettled = rawRecord["settled"] === true;
  const heldAttempt = Predicate.isString(rawRecord["heldAttempt"])
    ? rawRecord["heldAttempt"]
    : undefined;

  const isAdmitted = (yield* admittedAttempts(pageDir, [attempt])).has(attempt);
  const effectiveSettled = rawSettled || isAdmitted;
  const effectiveRecord: {
    readonly attempt: string;
    readonly settled?: true | undefined;
    readonly text?: string | undefined;
    readonly payload?: Readonly<Record<string, unknown>> | undefined;
    readonly held?: string | undefined;
    readonly heldAttempt?: string | undefined;
  } =
    isAdmitted && !rawSettled
      ? { attempt, settled: true }
      : {
          attempt,
          ...(effectiveSettled ? { settled: true as const } : {}),
          ...(Predicate.isString(rawRecord["text"])
            ? { text: rawRecord["text"] }
            : {}),
          ...(Predicate.isObject(rawRecord["payload"])
            ? { payload: rawRecord["payload"] }
            : {}),
          ...(Predicate.isString(rawRecord["held"])
            ? { held: rawRecord["held"] }
            : {}),
          ...(heldAttempt !== undefined ? { heldAttempt } : {}),
        };

  const [stored, outcome] = yield* changeStore(pageDir, (working) =>
    Effect.gen(function* () {
      const changed = yield* settleSent(pageDir, working, false);
      let current: StoredDraftRecord | null = working.drafts[context] ?? null;
      const keys = new Set(cancelledKeys(effectiveRecord));
      if (
        !isAdmitted &&
        [...keys].every((key) => working.cancelled[key] === true)
      ) {
        return [changed, { written: false, settled: true, current }] as const;
      }

      let written = current === null || expect.has(current.attempt);
      const putAway = effectiveRecord.settled === true && !isAdmitted;
      let addedCount = 0;

      if (putAway) {
        if (
          current !== null &&
          current.heldAttempt !== undefined &&
          current.heldAttempt !== effectiveRecord.heldAttempt
        ) {
          written = false;
        }
        if (written && current !== null) {
          for (const key of cancelledKeys(current)) keys.add(key);
        }
        for (const key of keys) {
          if (working.cancelled[key] !== true) {
            working.cancelled[key] = true;
            addedCount += 1;
          }
        }
      }

      if (written || addedCount > 0) {
        working.version += 1;
      }
      if (written) {
        if (effectiveRecord.settled === true) {
          delete working.drafts[context];
          current = null;
        } else {
          const nextRec: StoredDraftRecord = {
            attempt: effectiveRecord.attempt,
            text: effectiveRecord.text ?? "",
            ...(effectiveRecord.payload !== undefined
              ? { payload: effectiveRecord.payload }
              : {}),
            ...(effectiveRecord.held !== undefined
              ? { held: effectiveRecord.held }
              : {}),
            ...(effectiveRecord.heldAttempt !== undefined
              ? { heldAttempt: effectiveRecord.heldAttempt }
              : {}),
            version: working.version,
          };
          working.drafts[context] = nextRec;
          current = nextRec;
        }
      }

      return [
        written || addedCount > 0 || changed,
        { written, settled: isAdmitted && !written, current },
      ] as const;
    }),
  );

  return {
    written: outcome.written,
    ...(outcome.settled ? { settled: true as const } : {}),
    store: stored.store,
    version: stored.version,
    record: outcome.current,
  };
});
