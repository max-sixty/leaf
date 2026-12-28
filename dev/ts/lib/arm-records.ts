/**
 * Missing-media discovery and event-batch admission, for a page built in process
 * (`dev/ts/lib/fixtures.ts`) or against an arm (`dev/ts/lib/visits.ts` through this
 * file's CLI, the Python evals through `dev/ts/server-bridge.ts`).
 *
 * An arm's run is `bun --tsconfig-override=<arm>/server/vendor/tsconfig.json`, so every
 * candidate media check, observation write, seed admission, and `--log` event
 * admission uses the selected arm's own `server/` modules and protocol version
 * rather than the host checkout's.
 */
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Data, Effect, Layer, Result } from "effect";
import type * as FileLockMod from "../../../server/platform/file-lock.ts";
import type * as ObservationsMod from "../../../server/records/observations.ts";
import type * as TransactionMod from "../../../server/records/transaction.ts";
import type * as HtmlMod from "../../../server/source/html.ts";
import type * as LayerMod from "../../../server/source/layer.ts";
import type * as RevisionsMod from "../../../server/source/revisions.ts";
import type * as UrlsMod from "../../../server/source/urls.ts";

interface MissingMediaRequest {
  readonly armDir: string;
  readonly pageDir: string;
  readonly documents: ReadonlyArray<string>;
}

interface RecordsRequest {
  readonly armDir: string;
  readonly pageDir: string;
  readonly observations?: ReadonlyArray<Record<string, unknown>>;
  readonly events?: ReadonlyArray<Record<string, unknown>>;
  readonly logPath?: string | null;
  readonly stamped?: boolean;
  readonly acknowledge?: boolean;
}

type ArmRequest =
  | ({ readonly action: "missing-media" } & MissingMediaRequest)
  | ({ readonly action: "records" } & RecordsRequest);

class ArmRecordError extends Data.TaggedError("ArmRecordError")<{
  readonly message: string;
}> {}

interface MissingMediaDeps {
  readonly readPageCandidate: typeof LayerMod.readPageCandidate;
  readonly captureCandidateArtifact: typeof RevisionsMod.captureCandidateArtifact;
  readonly parseSourceDocument: typeof HtmlMod.parseSourceDocument;
  readonly mediaDir: string;
}

interface AdmitEventsDeps {
  readonly withPageTransaction: typeof TransactionMod.withPageTransaction;
  readonly latestRevision: typeof RevisionsMod.latestRevision;
}

interface AdmitEventsOptions {
  readonly stamped: boolean;
  readonly acknowledge: boolean;
}

export const loadArm = <T>(armDir: string, rel: string): Promise<T> =>
  import(path.join(armDir, "server", rel)) as Promise<T>;

export const conciseError = (error: unknown): string => {
  if (error instanceof Error) {
    const cause = (error as { cause?: unknown }).cause;
    if (cause instanceof Error && cause.message && !error.message) {
      return cause.message;
    }
    return error.message || error.name;
  }
  return String(error);
};

/** Collect missing `/media/` filenames reported by candidate capture across `documents`,
 *  refusing a page without a layer, whose references nothing can read. */
export const collectMissingMedia = (
  pageDir: string,
  documents: ReadonlyArray<string>,
  deps: MissingMediaDeps,
) =>
  Effect.gen(function* () {
    const composed = yield* deps.readPageCandidate(pageDir);
    if (composed === null) {
      return yield* new ArmRecordError({
        message: `no layer.json in ${pageDir}; run \`leaf page init ${pageDir}\` first`,
      });
    }
    const mediaPrefix = `/${deps.mediaDir}/`;
    const found = new Set<string>();
    for (const html of documents) {
      const outcome = yield* deps
        .captureCandidateArtifact(pageDir, deps.parseSourceDocument(html), composed)
        .pipe(Effect.result);
      if (Result.isFailure(outcome) && outcome.failure._tag === "RefusedError") {
        for (const finding of outcome.failure.findings ?? []) {
          if (finding.code === "missing-media") {
            const ref = finding.values["ref"];
            if (typeof ref === "string" && ref.startsWith(mediaPrefix)) {
              found.add(ref.slice(mediaPrefix.length));
            }
          }
        }
      }
    }
    return [...found].sort();
  });

/** Admit leading `events` unchanged in one page transaction, stopping at unstamped revisions when requested. */
export const admitEventBatch = (
  pageDir: string,
  events: ReadonlyArray<Record<string, unknown>>,
  deps: AdmitEventsDeps,
  options: AdmitEventsOptions,
) =>
  deps.withPageTransaction(pageDir, {}, (tx) =>
    Effect.gen(function* () {
      const newest = deps.latestRevision(tx.events) ?? 0;
      let count = 0;
      for (const event of events) {
        const revision = event["revision"];
        if (options.stamped && typeof revision === "number" && revision > newest) break;
        yield* tx.appendAdmitted(event).pipe(
          Effect.mapError(
            (cause) =>
              new ArmRecordError({
                message: `event ${JSON.stringify(event["id"] ?? null)} refused: ${conciseError(cause)}`,
              }),
          ),
        );
        count += 1;
      }
      const last = tx.events.at(-1);
      if (options.acknowledge && last !== undefined) {
        yield* tx.appendAdmitted({ kind: "ack", author: "page", through: last.seq });
      }
      return count;
    }),
  );

/** `collectMissingMedia` by the arm's own `server/`. */
export const armMissingMedia = async ({
  armDir,
  pageDir,
  documents,
}: MissingMediaRequest): Promise<ReadonlyArray<string>> => {
  const [layerMod, htmlMod, revisionsMod, urlsMod, fileLockMod] = await Promise.all([
    loadArm<typeof LayerMod>(armDir, "source/layer.ts"),
    loadArm<typeof HtmlMod>(armDir, "source/html.ts"),
    loadArm<typeof RevisionsMod>(armDir, "source/revisions.ts"),
    loadArm<typeof UrlsMod>(armDir, "source/urls.ts"),
    loadArm<typeof FileLockMod>(armDir, "platform/file-lock.ts"),
  ]);
  const layer = Layer.provideMerge(fileLockMod.FileLock.layer, BunServices.layer);
  return Effect.runPromise(
    collectMissingMedia(pageDir, documents, {
      readPageCandidate: layerMod.readPageCandidate,
      captureCandidateArtifact: revisionsMod.captureCandidateArtifact,
      parseSourceDocument: htmlMod.parseSourceDocument,
      mediaDir: urlsMod.MEDIA_DIR,
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );
};

/** Record observations, then `admitEventBatch`, by the arm's own `server/`, returning
 *  how many events it admitted. */
export const armRecords = async (request: RecordsRequest): Promise<number> => {
  const observations = request.observations ?? [];
  const events = request.events ?? [];
  const stamped = request.stamped ?? false;
  const acknowledge = request.acknowledge ?? false;
  const needsTransaction = events.length > 0 || acknowledge;

  const [fileLockMod, revisionsMod, obsMod, txMod] = await Promise.all([
    loadArm<typeof FileLockMod>(request.armDir, "platform/file-lock.ts"),
    loadArm<typeof RevisionsMod>(request.armDir, "source/revisions.ts"),
    observations.length > 0
      ? loadArm<typeof ObservationsMod>(request.armDir, "records/observations.ts")
      : Promise.resolve(null),
    needsTransaction
      ? loadArm<typeof TransactionMod>(request.armDir, "records/transaction.ts")
      : Promise.resolve(null),
  ]);

  const layer = Layer.mergeAll(
    fileLockMod.FileLock.layer,
    revisionsMod.RevisionCache.layer,
  ).pipe(Layer.provideMerge(BunServices.layer));

  return Effect.runPromise(
    Effect.gen(function* () {
      if (obsMod !== null && observations.length > 0) {
        yield* obsMod.appendObservations(request.pageDir, observations);
      }
      if (txMod === null || !needsTransaction) return 0;
      return yield* admitEventBatch(
        request.pageDir,
        events,
        {
          withPageTransaction: txMod.withPageTransaction,
          latestRevision: revisionsMod.latestRevision,
        },
        { stamped, acknowledge },
      ).pipe(
        Effect.mapError((cause) =>
          request.logPath
            ? new ArmRecordError({
                message: `admitting ${request.logPath}: ${conciseError(cause)}`,
              })
            : cause,
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );
};

if (import.meta.main) {
  try {
    const request = JSON.parse(await Bun.stdin.text()) as ArmRequest;
    const result =
      request.action === "missing-media"
        ? { missing: await armMissingMedia(request) }
        : { admitted: await armRecords(request) };
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (error) {
    process.stderr.write(`${conciseError(error)}\n`);
    process.exit(1);
  }
}
