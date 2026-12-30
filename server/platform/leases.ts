/**
 * Process-backed lease conventions built on `FileLock`.
 *
 * Thin `FileLock` pass-throughs (`probeHeld`, `withLock`, `takeLease`,
 * `supersede`) live on `FileLock` directly. This module owns the Leaf-specific
 * semantics layered on top: `acquireServing` (`ServerChangingError`), writing
 * protocol/provenance metadata into a lease (`takeLease`), verifying protocol
 * currency (`leaseSpeaksHere`), and reading held adapter provenance
 * (`readAdapterLeaf`).
 */
import {
  Context,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Predicate,
  Schema,
  type Scope,
} from "effect";
import { errorMessage } from "./refusals";
import kernelRegistry from "../../browser/runtime/kernel-registry.json";
import { FileLock, FileLockError, type HeldLock, type StartLock } from "./file-lock";
import { writeLeaseFd } from "./fs-ops";
import { shellQuote } from "./util";

export const SERVER_LOCK = "server.lock";
export const SERVING_LOCK = "serving.lock";
export const WAITER_LOCK = "waiter.lock";

/** Default wait cap for start/serving locks so a wedged holder refuses instead of hanging silently. */
export const SERVING_LOCK_DEFAULT_DEADLINE: Duration.Duration = Duration.seconds(30);

export const KERNEL_PROTOCOL: number = kernelRegistry.$events.protocol;
const textEncoder = new TextEncoder();

export class ServerChangingError extends Schema.TaggedError<
  ServerChangingError,
  { readonly brand: unique symbol }
>()("ServerChangingError", {
  pageDir: Schema.String,
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason;
  }
}

const decodeJsonObject = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

const writeLeaseMetadata = (
  fd: number,
  leasePath: string,
  bytes: Uint8Array,
): Effect.Effect<void, FileLockError> =>
  writeLeaseFd(fd, bytes).pipe(
    Effect.mapError(
      (cause) =>
        new FileLockError({
          path: leasePath,
          operation: "prepare",
          message: `Failed writing lease metadata to ${leasePath}: ${errorMessage(cause)}`,
          cause,
        }),
    ),
  );

export interface LeasesService {
  readonly acquireServing: (
    pageDir: string,
    options?: { readonly deadline?: Duration.Input | undefined },
  ) => Effect.Effect<StartLock, ServerChangingError | FileLockError, Scope.Scope>;
  /**
   * Acquire a metadata-bearing lease (wait, fork-lane, or adapter),
   * ensuring its parent directory exists. Defaults to writing the running
   * `KERNEL_PROTOCOL` when `content` is omitted.
   */
  readonly takeLease: (
    leasePath: string,
    options?: {
      readonly content?:
        | Uint8Array
        | string
        | Readonly<Record<string, unknown>>
        | undefined;
      readonly supersede?: boolean | undefined;
    },
  ) => Effect.Effect<Option.Option<HeldLock>, FileLockError, Scope.Scope>;
  readonly leaseSpeaksHere: (leasePath: string | undefined) => Effect.Effect<boolean>;
  readonly readAdapterLeaf: (
    leasePath: string,
  ) => Effect.Effect<Readonly<Record<string, unknown>> | undefined>;
}

export class Leases extends Context.Service<Leases, LeasesService>()(
  "leaf/server/platform/Leases",
) {
  static readonly layerNoDeps: Layer.Layer<
    Leases,
    never,
    FileLock | FileSystem.FileSystem | Path.Path
  > = Layer.effect(
    Leases,
    Effect.gen(function* () {
      const locks = yield* FileLock;
      const fsService = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;

      const ensureParentDir = (
        targetPath: string,
      ): Effect.Effect<void, FileLockError> =>
        fsService
          .makeDirectory(pathService.dirname(targetPath), { recursive: true })
          .pipe(
            Effect.mapError(
              (cause) =>
                new FileLockError({
                  path: targetPath,
                  operation: "mkdir",
                  message: `Failed creating lease parent directory for ${targetPath}: ${errorMessage(cause)}`,
                  cause,
                }),
            ),
          );

      const acquireServing = Effect.fn("Leases.acquireServing")(function* (
        pageDir: string,
        options?: { readonly deadline?: Duration.Input | undefined },
      ): Effect.fn.Return<StartLock, ServerChangingError | FileLockError, Scope.Scope> {
        const lockPath = pathService.join(pageDir, SERVING_LOCK);
        return yield* locks
          .acquireForStart(lockPath, {
            deadline: options?.deadline ?? SERVING_LOCK_DEFAULT_DEADLINE,
          })
          .pipe(
            Effect.catchTag(
              "LockTimeoutError",
              () =>
                new ServerChangingError({
                  pageDir,
                  reason: `another change to ${pageDir}'s server is still under way (${lockPath} is held; inspect it with \`lsof ${shellQuote(lockPath)}\`)`,
                }),
            ),
          );
      });

      const encodeContent = (
        content: Uint8Array | string | Readonly<Record<string, unknown>> | undefined,
      ): Uint8Array => {
        if (content === undefined) {
          return textEncoder.encode(String(KERNEL_PROTOCOL));
        }
        if (content instanceof Uint8Array) return content;
        if (typeof content === "string") return textEncoder.encode(content);
        return textEncoder.encode(JSON.stringify(content));
      };

      const takeLease = Effect.fn("Leases.takeLease")(function* (
        leasePath: string,
        options?: {
          readonly content?:
            | Uint8Array
            | string
            | Readonly<Record<string, unknown>>
            | undefined;
          readonly supersede?: boolean | undefined;
        },
      ): Effect.fn.Return<Option.Option<HeldLock>, FileLockError, Scope.Scope> {
        yield* ensureParentDir(leasePath);
        const bytes = encodeContent(options?.content);
        if (options?.supersede) {
          return Option.some(yield* locks.supersede(leasePath, bytes));
        }
        return yield* locks.takeLease(leasePath, {
          prepare: (fd) => writeLeaseMetadata(fd, leasePath, bytes),
        });
      });

      const leaseSpeaksHere = Effect.fn("Leases.leaseSpeaksHere")(function* (
        leasePath: string | undefined,
      ): Effect.fn.Return<boolean> {
        if (leasePath === undefined || leasePath.length === 0) return false;
        if (!(yield* locks.probeHeld(leasePath))) return false;
        const text = yield* fsService
          .readFileString(leasePath)
          .pipe(Effect.orElseSucceed(() => undefined));
        return text?.trim() === String(KERNEL_PROTOCOL);
      });

      const readAdapterLeaf = Effect.fn("Leases.readAdapterLeaf")(function* (
        leasePath: string,
      ): Effect.fn.Return<Readonly<Record<string, unknown>> | undefined> {
        if (!(yield* locks.probeHeld(leasePath))) return undefined;
        const text = yield* fsService
          .readFileString(leasePath)
          .pipe(Effect.orElseSucceed(() => undefined));
        if (text === undefined || text.trim().length === 0) return undefined;
        const decoded = decodeJsonObject(text);
        return Option.isSome(decoded) && Predicate.isObject(decoded.value)
          ? decoded.value
          : undefined;
      });

      return Leases.of({
        acquireServing,
        takeLease,
        leaseSpeaksHere,
        readAdapterLeaf,
      });
    }),
  );

  static readonly layer: Layer.Layer<Leases, never, FileSystem.FileSystem | Path.Path> =
    Leases.layerNoDeps.pipe(Layer.provide(FileLock.layer));
}
