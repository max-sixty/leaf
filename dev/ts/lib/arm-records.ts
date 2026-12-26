/**
 * Arm-scoped server helper for `dev/ts/lib/visits.ts`.
 *
 * Run with `bun --tsconfig-override=<arm>/server/vendor/tsconfig.json` so every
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

type ArmRequest =
  | {
      readonly action: "missing-media";
      readonly armDir: string;
      readonly pageDir: string;
      readonly documents: ReadonlyArray<string>;
    }
  | {
      readonly action: "records";
      readonly armDir: string;
      readonly pageDir: string;
      readonly observations?: ReadonlyArray<Record<string, unknown>>;
      readonly events?: ReadonlyArray<Record<string, unknown>>;
      readonly logPath?: string | null;
      readonly stamped?: boolean;
      readonly acknowledge?: boolean;
    };

class ArmRecordError extends Data.TaggedError("ArmRecordError")<{
  readonly message: string;
}> {}

const loadArm = <T>(armDir: string, rel: string): Promise<T> =>
  import(path.join(armDir, "server", rel)) as Promise<T>;

const conciseError = (error: unknown): string => {
  if (error instanceof Error) {
    const cause = (error as { cause?: unknown }).cause;
    if (cause instanceof Error && cause.message && !error.message) {
      return cause.message;
    }
    return error.message || error.name;
  }
  return String(error);
};

const handle = async (request: ArmRequest): Promise<unknown> => {
  if (request.action === "missing-media") {
    const [layerMod, htmlMod, revisionsMod, urlsMod, fileLockMod] = await Promise.all([
      loadArm<typeof LayerMod>(request.armDir, "source/layer.ts"),
      loadArm<typeof HtmlMod>(request.armDir, "source/html.ts"),
      loadArm<typeof RevisionsMod>(request.armDir, "source/revisions.ts"),
      loadArm<typeof UrlsMod>(request.armDir, "source/urls.ts"),
      loadArm<typeof FileLockMod>(request.armDir, "platform/file-lock.ts"),
    ]);
    const layer = Layer.provideMerge(fileLockMod.FileLock.layer, BunServices.layer);
    const mediaPrefix = `/${urlsMod.MEDIA_DIR}/`;
    const missing = await Effect.runPromise(
      Effect.gen(function* () {
        const composed = yield* layerMod.readPageCandidate(request.pageDir);
        if (composed === null) return [] as Array<string>;
        const found = new Set<string>();
        for (const html of request.documents) {
          const outcome = yield* revisionsMod
            .captureCandidateArtifact(
              request.pageDir,
              htmlMod.parseSourceDocument(html),
              composed,
            )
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
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );
    return { missing };
  }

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

  const admitted = await Effect.runPromise(
    Effect.gen(function* () {
      if (obsMod !== null && observations.length > 0) {
        yield* obsMod.appendObservations(request.pageDir, observations);
      }
      if (txMod === null || !needsTransaction) return 0;
      const logLabel = request.logPath ?? "log";
      return yield* txMod.withPageTransaction(request.pageDir, {}, (tx) =>
        Effect.gen(function* () {
          const newest = revisionsMod.listRevisions(tx.events).at(-1) ?? 0;
          let count = 0;
          for (const event of events) {
            const rev =
              typeof event["revision"] === "number" ? event["revision"] : newest;
            if (stamped && rev > newest) break;
            const outcome = yield* tx.appendAdmitted(event).pipe(Effect.result);
            if (Result.isFailure(outcome)) {
              const id = JSON.stringify(event["id"] ?? null);
              return yield* new ArmRecordError({
                message: `admitting ${logLabel}: event ${id} refused: ${conciseError(outcome.failure)}`,
              });
            }
            count += 1;
          }
          if (acknowledge && tx.events.length > 0) {
            const through = tx.events.at(-1)!.seq;
            if (through > tx.cursor) {
              const outcome = yield* tx
                .appendAdmitted({ kind: "ack", author: "page", through })
                .pipe(Effect.result);
              if (Result.isFailure(outcome)) {
                return yield* new ArmRecordError({
                  message: `admitting ${logLabel}: ${conciseError(outcome.failure)}`,
                });
              }
            }
          }
          return count;
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );
  return { admitted };
};

try {
  const request = JSON.parse(await Bun.stdin.text()) as ArmRequest;
  const result = await handle(request);
  process.stdout.write(`${JSON.stringify(result)}\n`);
} catch (error) {
  process.stderr.write(`${conciseError(error)}\n`);
  process.exit(1);
}
