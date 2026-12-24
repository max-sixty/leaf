/**
 * Unsent user drafts per page.
 *
 * Stored in `<pageDir>/drafts@73.json` under `<pageDir>/drafts.lock`, with
 * optimistic concurrency (`expect`), cancellation tracking (`cancelled`), and
 * automatic eviction of any draft whose `attempt` has already been admitted
 * into `events.jsonl`.
 */
import {
  Context,
  Effect,
  type FileSystem,
  Layer,
  Option,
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
import { randomHex } from "../platform/util";
import { DRAFTS_FILE, DRAFTS_LOCK } from "../storage/files";
import { type RecordCorruptError, defineRecord } from "../storage/records";

const AttemptSchema = Schema.String.check(Schema.isMinLength(1)).check(
  Schema.isMaxLength(128),
);

const StoredDraftSchema = Schema.Struct({
  attempt: AttemptSchema,
  text: Schema.String,
  payload: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  held: Schema.optionalKey(Schema.String),
  heldAttempt: Schema.optionalKey(AttemptSchema),
  version: Schema.Finite.check(Schema.isInt()).check(Schema.isGreaterThanOrEqualTo(0)),
});

type StoredDraftRecord = typeof StoredDraftSchema.Type;

export const DraftsStoreSchema = Schema.Struct({
  store: Schema.String.check(Schema.isMinLength(1)),
  version: Schema.Finite.check(Schema.isInt()).check(Schema.isGreaterThanOrEqualTo(0)),
  drafts: Schema.Record(Schema.String, StoredDraftSchema),
  cancelled: Schema.Record(Schema.String, Schema.Literal(true)),
});

export type DraftsStore = typeof DraftsStoreSchema.Type;

export interface DraftsHostReplaces {
  readonly store: string;
  readonly version: number;
}

export class DraftsHostError extends Schema.TaggedError<
  DraftsHostError,
  { readonly brand: unique symbol }
>()("DraftsHostError", {
  message: Schema.String,
}) {}

export interface DraftsHostService {
  readonly holdDrafts: (
    pageDir: string,
    drafts: DraftsStore,
    replaces: DraftsHostReplaces | null,
  ) => Effect.Effect<DraftsStore | null, DraftsHostError>;
}

/**
 * Optional external store of record for page drafts. Local servers use the
 * passthrough default; hosted deployments provide a CAS-backed implementation.
 */
export class DraftsHost extends Context.Service<DraftsHost, DraftsHostService>()(
  "leaf/server/serving/DraftsHost",
) {
  static readonly localLayer: Layer.Layer<DraftsHost> = Layer.succeed(
    DraftsHost,
    DraftsHost.of({
      holdDrafts: (_pageDir, drafts) => Effect.succeed(drafts),
    }),
  );
}

const sameJsonValue = (left: unknown, right: unknown): boolean => {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length &&
      left.every((item, index) => sameJsonValue(item, right[index]))
    );
  }
  if (
    Predicate.isObject(left) &&
    Predicate.isObject(right) &&
    !Array.isArray(left) &&
    !Array.isArray(right)
  ) {
    const leftKeys = Object.keys(left).filter((k) => left[k] !== undefined);
    const rightKeys = Object.keys(right).filter((k) => right[k] !== undefined);
    if (leftKeys.length !== rightKeys.length) return false;
    return leftKeys.every(
      (key) => key in right && sameJsonValue(left[key], right[key]),
    );
  }
  return false;
};

export const DRAFTS_RECORD = defineRecord({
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

const ActiveDraftInputSchema = Schema.Struct({
  attempt: AttemptSchema,
  text: Schema.String,
  payload: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  held: Schema.optionalKey(Schema.String),
  heldAttempt: Schema.optionalKey(AttemptSchema),
}).check(
  Schema.makeFilter(
    (rec) => (rec.held !== undefined) === (rec.heldAttempt !== undefined),
    {
      title: "held-pair",
      description: "held and heldAttempt must be supplied together",
    },
  ),
);

const SettledDraftInputSchema = Schema.Struct({
  attempt: AttemptSchema,
  settled: Schema.Literal(true),
  heldAttempt: Schema.optionalKey(AttemptSchema),
});

const WriteDraftPayloadSchema = Schema.Struct({
  context: Schema.String.check(Schema.isMinLength(1)),
  expect: Schema.Array(AttemptSchema),
  record: Schema.Union([ActiveDraftInputSchema, SettledDraftInputSchema]),
});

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
  | DraftsHostError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock
> =>
  Effect.gen(function* () {
    const pathService = yield* Path.Path;
    const fileLock = yield* FileLock;
    const host = yield* Effect.serviceOption(DraftsHost);
    const targetPath = pathService.join(pageDir, DRAFTS_FILE);
    const lockPath = pathService.join(pageDir, DRAFTS_LOCK);

    return yield* fileLock.withLock(lockPath, () =>
      Effect.gen(function* () {
        for (let attempt = 0; attempt < 2; attempt++) {
          const existing = yield* DRAFTS_RECORD.read(targetPath);
          const replaces: DraftsHostReplaces | null =
            existing !== undefined
              ? { store: existing.store, version: existing.version }
              : null;
          const working = cloneStore(existing ?? noDrafts());
          const [changed, result] = yield* change(working);
          if (!changed && replaces !== null) {
            return [working, result] as const;
          }
          const nextStore: DraftsStore = { ...working };
          const held = Option.isSome(host)
            ? yield* host.value.holdDrafts(pageDir, nextStore, replaces)
            : nextStore;
          if (held !== null && sameJsonValue(held, nextStore)) {
            yield* DRAFTS_RECORD.write(targetPath, nextStore);
            return [nextStore, result] as const;
          }
          if (held === null) {
            yield* DRAFTS_RECORD.remove(targetPath);
          } else {
            yield* DRAFTS_RECORD.write(targetPath, held);
          }
        }
        return yield* new DraftsHostError({
          message: "the page's host holds another drafts store",
        });
      }),
    );
  });

/** Read all unsent drafts for `pageDir`, evicting any sent attempts. */
export const readDrafts = Effect.fn("drafts.readDrafts")(function* (
  pageDir: string,
): Effect.fn.Return<
  DraftsReading,
  | RefusedError
  | DraftsHostError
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
  | DraftsHostError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const decoded = yield* Schema.decodeUnknownEffect(WriteDraftPayloadSchema)(payload, {
    onExcessProperty: "error",
  }).pipe(
    Effect.mapError(
      (err) => new RefusedError({ reason: `invalid draft: ${err.message}` }),
    ),
  );
  const context = decoded.context;
  const expect = new Set(decoded.expect);
  const rawRecord = decoded.record;
  const attempt = rawRecord.attempt;
  const rawSettled = "settled" in rawRecord && rawRecord.settled === true;
  const heldAttempt = rawRecord.heldAttempt;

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
      : "settled" in rawRecord
        ? {
            attempt,
            settled: true as const,
            ...(heldAttempt !== undefined ? { heldAttempt } : {}),
          }
        : {
            attempt,
            ...(effectiveSettled ? { settled: true as const } : {}),
            text: rawRecord.text,
            ...(rawRecord.payload !== undefined ? { payload: rawRecord.payload } : {}),
            ...(rawRecord.held !== undefined ? { held: rawRecord.held } : {}),
            ...(heldAttempt !== undefined ? { heldAttempt } : {}),
          };

  const [stored, outcome] = yield* changeStore(pageDir, (working) =>
    Effect.gen(function* () {
      const changed = yield* settleSent(pageDir, working, false);
      let current: StoredDraftRecord | null = working.drafts[context] ?? null;
      const keys = new Set(cancelledKeys(effectiveRecord));
      if (!isAdmitted && [...keys].every((key) => working.cancelled[key] === true)) {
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
