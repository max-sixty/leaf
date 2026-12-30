/**
 * Unsent user drafts per page.
 *
 * Stored in `<pageDir>/drafts.json` under `<pageDir>/drafts.lock`, with
 * optimistic concurrency (`expect`), cancellation tracking (`cancelled`), and
 * automatic eviction of whatever has already been admitted into `events.jsonl`: a draft
 * whose `attempt` it holds, and the words of each of a joined draft's `parts` that it
 * holds. The rest of a joined draft stands under its own attempt.
 */
import {
  Context,
  Effect,
  Equal,
  type FileSystem,
  Path,
  type PlatformError,
  Schema,
} from "effect";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { RefusedError, type RecordCorruptError } from "../platform/refusals";
import { admittedAttempts } from "../records/events";
import { randomHex } from "../platform/util";
import { withoutParts } from "../../browser/runtime/lib/draft-parts";
import { DRAFTS_FILE, DRAFTS_LOCK } from "../storage/files";
import { defineRecord } from "../storage/records";
import {
  AttemptSchema,
  DraftPartsSchema,
  type DraftsHostReplaces,
  type DraftsStore,
  DraftsStoreSchema,
  type StoredDraftRecord,
} from "../records/drafts-store";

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
export const DraftsHost = Context.Reference<DraftsHostService>(
  "leaf/server/serving/DraftsHost",
  {
    defaultValue: () => ({
      holdDrafts: (_pageDir, drafts) => Effect.succeed(drafts),
    }),
  },
);

export const DRAFTS_RECORD = defineRecord({
  kind: "drafts",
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
  parts: Schema.optionalKey(DraftPartsSchema),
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
  /** The generations the write may replace. */
  expect: Schema.Array(AttemptSchema),
  /** The generations whose words the browser is done with, which the store refuses from
   *  then on: its own writes that it had no answer to, and the one this puts away. */
  unanswered: Schema.optionalKey(Schema.Array(AttemptSchema)),
  record: Schema.Union([ActiveDraftInputSchema, SettledDraftInputSchema]),
});

/** A new empty drafts store under a fresh identity. */
export const noDrafts = (): DraftsStore => ({
  store: randomHex(16),
  version: 0,
  drafts: {},
  cancelled: {},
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

/** Each generation a draft holds words of. */
const generations = (record: {
  readonly attempt: string;
  readonly parts?: StoredDraftRecord["parts"];
}): ReadonlyArray<string> => [
  record.attempt,
  ...(record.parts ?? []).map((part) => part.attempt),
];

/** `record` without the words of each part the log holds. */
const withoutSent = <R extends Pick<StoredDraftRecord, "text" | "parts">>(
  record: R,
  admitted: ReadonlySet<string>,
): R =>
  record.parts
    ? { ...record, ...withoutParts(record, (attempt) => admitted.has(attempt)) }
    : record;

/** Take out each draft the log holds, and the words of each part of one that it holds. */
const evictAdmitted = (
  stored: MutableDraftsStore,
  admitted: ReadonlySet<string>,
): boolean => {
  const version = stored.version + 1;
  for (const [context, record] of Object.entries(stored.drafts)) {
    if (admitted.has(record.attempt)) delete stored.drafts[context];
    else if (generations(record).some((attempt) => admitted.has(attempt)))
      stored.drafts[context] = { ...withoutSent(record, admitted), version };
    else continue;
    stored.version = version;
  }
  return stored.version === version;
};

const settleSent = Effect.fnUntraced(function* (
  pageDir: string,
  stored: MutableDraftsStore,
): Effect.fn.Return<
  boolean,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const attempts = Object.values(stored.drafts).flatMap(generations);
  if (attempts.length === 0) return false;
  const admitted = yield* admittedAttempts(pageDir, attempts);
  return evictAdmitted(stored, admitted);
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
    const host = yield* DraftsHost;
    const targetPath = pathService.join(pageDir, DRAFTS_FILE);
    const lockPath = pathService.join(pageDir, DRAFTS_LOCK);

    return yield* fileLock.withLock(lockPath, () =>
      Effect.gen(function* () {
        for (let attempt = 0; attempt < 2; attempt++) {
          const existing = yield* DRAFTS_RECORD.readStrict(targetPath);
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
          const held = yield* host.holdDrafts(pageDir, nextStore, replaces);
          if (held !== null && Equal.equals(held, nextStore)) {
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
  const existing = yield* DRAFTS_RECORD.readStrict(targetPath);
  let stored: DraftsStore;
  if (existing === undefined || (yield* settleSent(pageDir, cloneStore(existing)))) {
    const [updated] = yield* changeStore(pageDir, (working) =>
      settleSent(pageDir, working).pipe(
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
  const unanswered = decoded.unanswered ?? [];
  const expect = new Set([...decoded.expect, ...unanswered]);
  const rawRecord = decoded.record;
  const attempt = rawRecord.attempt;
  const rawSettled = "settled" in rawRecord;
  const heldAttempt = rawRecord.heldAttempt;

  const [stored, outcome] = yield* changeStore(pageDir, (working) =>
    Effect.gen(function* () {
      const candidateAttempts = [
        ...generations(rawRecord),
        ...unanswered,
        ...Object.values(working.drafts).flatMap(generations),
      ];
      const admitted = yield* admittedAttempts(pageDir, candidateAttempts);
      const isAdmitted = admitted.has(attempt);
      const record =
        isAdmitted && !rawSettled ? { attempt, settled: true as const } : rawRecord;

      const changed = evictAdmitted(working, admitted);
      const current: StoredDraftRecord | null = working.drafts[context] ?? null;
      const keys = new Set(cancelledKeys(record));
      if (!isAdmitted && [...keys].every((key) => working.cancelled[key] === true)) {
        return [changed, { written: false, settled: true, current }] as const;
      }

      let written = current === null || expect.has(current.attempt);
      const putAway = rawSettled && !isAdmitted;
      const late = new Set<string>();
      if (written || isAdmitted) {
        for (const named of unanswered) {
          if (named === attempt || admitted.has(named)) continue;
          for (const key of cancelledKeys({ attempt: named, heldAttempt }))
            late.add(key);
        }
      }
      let addedCount = 0;

      if (putAway) {
        if (
          current !== null &&
          current.heldAttempt !== undefined &&
          current.heldAttempt !== record.heldAttempt
        ) {
          written = false;
        }
        for (const key of keys) late.add(key);
      }
      for (const key of late) {
        if (working.cancelled[key] !== true) {
          working.cancelled[key] = true;
          addedCount += 1;
        }
      }

      if (written || addedCount > 0) {
        working.version += 1;
      }
      if (written) {
        if ("settled" in record) delete working.drafts[context];
        else
          working.drafts[context] = {
            ...withoutSent(record, admitted),
            version: working.version,
          };
      }

      return [
        written || addedCount > 0 || changed,
        {
          written,
          settled: isAdmitted && !written,
          current: working.drafts[context] ?? null,
        },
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
