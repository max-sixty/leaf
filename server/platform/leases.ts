/**
 * Process-backed lease conventions built on `FileLock`.
 *
 * Thin `FileLock` pass-throughs (`probeHeld`, `withLock`, `takeLease`,
 * `supersede`) live on `FileLock` directly. This module owns the Leaf-specific
 * semantics layered on top: writing protocol or adapter provenance metadata
 * into a lease (`takeLease`, `supersede`), verifying protocol currency
 * (`leaseSpeaksHere`), and reading held adapter provenance (`readAdapterLeaf`).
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
import { FileLock, FileLockError, type HeldLock } from "./file-lock";

export const SERVER_LOCK = "server.lock";
export const WAITER_LOCK = "waiter.lock";
export const VIEWER_LOCK = "viewer.lock";

/** Default budget for cross-process lifecycle waits (detached startup answers, bridge address discovery). */
export const LIFECYCLE_WAIT_TIMEOUT = Duration.seconds(30);

/** This Leaf's page protocol, `major.minor` (`../source/layer-registry.md`, "Page protocol"). */
export const KERNEL_PROTOCOL: string = kernelRegistry.$events.protocol;

/** The protocols one Leaf opens: its major version's, or before 1.0 only its own. */
export const protocolRange = (protocol: string): string =>
  protocol.startsWith("0.") ? protocol : protocol.split(".", 1)[0]!;

/**
 * Where `protocol` stands from this Leaf's: 0 where this Leaf opens its pages, and
 * otherwise below 0 for an earlier one and above 0 for a later one.
 */
export const protocolGap = (protocol: string, own = KERNEL_PROTOCOL): number =>
  protocolRange(protocol) === protocolRange(own)
    ? 0
    : protocol.localeCompare(own, "en", { numeric: true });

export type AdapterLeaseContent = {
  readonly protocol: string;
  readonly [key: string]: unknown;
};

export type LeaseContent = string | AdapterLeaseContent;

const decodeJsonObject = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

const readHeldText = Effect.fnUntraced(function* (
  locks: FileLock["Service"],
  fsService: FileSystem.FileSystem,
  leasePath: string,
): Effect.fn.Return<string | undefined> {
  if (!(yield* locks.probeHeld(leasePath))) return undefined;
  const text = yield* fsService
    .readFileString(leasePath)
    .pipe(Effect.orElseSucceed(() => undefined));
  const trimmed = text?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
});

/**
 * Read JSON provenance from a held lease (distinguishing a Codex adapter's
 * `.wait` lease from a plain protocol watcher's).
 */
export const readAdapterLeaf = Effect.fn("leases.readAdapterLeaf")(function* (
  leasePath: string,
): Effect.fn.Return<
  Readonly<Record<string, unknown>> | undefined,
  never,
  FileLock | FileSystem.FileSystem
> {
  const text = yield* readHeldText(
    yield* FileLock,
    yield* FileSystem.FileSystem,
    leasePath,
  );
  return text === undefined ? undefined : Option.getOrUndefined(decodeJsonObject(text));
});

const encodeContent = (content: LeaseContent | undefined): string => {
  if (content === undefined) return KERNEL_PROTOCOL;
  return typeof content === "string" ? content : JSON.stringify(content);
};

export interface LeasesService {
  /**
   * Acquire a metadata-bearing lease (wait or fork-lane) when unheld, ensuring
   * its parent directory exists. Defaults to writing `KERNEL_PROTOCOL`.
   */
  readonly takeLease: (
    leasePath: string,
    content?: LeaseContent,
  ) => Effect.Effect<Option.Option<HeldLock>, FileLockError, Scope.Scope>;
  /**
   * Atomically supersede a metadata-bearing lease (wait or fork-lane), ensuring
   * its parent directory exists. Defaults to writing `KERNEL_PROTOCOL`.
   */
  readonly supersede: (
    leasePath: string,
    content?: LeaseContent,
  ) => Effect.Effect<HeldLock, FileLockError, Scope.Scope>;
  readonly leaseSpeaksHere: (leasePath: string | undefined) => Effect.Effect<boolean>;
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

      const takeLease = Effect.fn("Leases.takeLease")(function* (
        leasePath: string,
        content?: LeaseContent,
      ): Effect.fn.Return<Option.Option<HeldLock>, FileLockError, Scope.Scope> {
        yield* ensureParentDir(leasePath);
        return yield* locks.takeLease(leasePath, encodeContent(content));
      });

      const supersede = Effect.fn("Leases.supersede")(function* (
        leasePath: string,
        content?: LeaseContent,
      ): Effect.fn.Return<HeldLock, FileLockError, Scope.Scope> {
        yield* ensureParentDir(leasePath);
        return yield* locks.supersede(leasePath, encodeContent(content));
      });

      const leaseSpeaksHere = Effect.fn("Leases.leaseSpeaksHere")(function* (
        leasePath: string | undefined,
      ): Effect.fn.Return<boolean> {
        if (leasePath === undefined || leasePath.length === 0) return false;
        const trimmed = yield* readHeldText(locks, fsService, leasePath);
        if (trimmed === undefined) return false;
        const protocol = Option.match(decodeJsonObject(trimmed), {
          onNone: () => trimmed,
          onSome: (content) => content["protocol"],
        });
        return Predicate.isString(protocol) && protocolGap(protocol) === 0;
      });

      return Leases.of({
        takeLease,
        supersede,
        leaseSpeaksHere,
      });
    }),
  );

  static readonly layer: Layer.Layer<Leases, never, FileSystem.FileSystem | Path.Path> =
    Leases.layerNoDeps.pipe(Layer.provide(FileLock.layer));
}
