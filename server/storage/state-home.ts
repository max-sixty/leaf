/**
 * Machine-scoped Leaf state home service, content-addressed keys, and
 * permission-preserving mode checks.
 *
 * `StateHome` resolves `$XDG_STATE_HOME/leaf` (default `~/.local/state/leaf`)
 * once at layer construction, holds its mode at `0o700` without calling `chmod`
 * when permissions already match (safe in read-only sandboxes), and exposes
 * synchronous canonical path builders.
 */
import { Context, Effect, FileSystem, Layer, Path, type PlatformError } from "effect";
import { homeDir, systemErrorMessage } from "../platform/fs-ops";
import { RefusedError } from "../platform/refusals";
import {
  sessionClaimsIn,
  sessionFilesIn,
  sessionProcessIn,
  sha256Hex,
  stateRoot,
} from "../platform/session-paths";
import { readEnv } from "../platform/util";
import { canonicalPath } from "./files";

const PAGE_LISTINGS_DIR = "page-listings";

type SessionLeaseKind = "wait" | "fork-lane";

export { sha256Hex };

export const hmacSha256Hex = (key: string, input: string): string => {
  const hasher = new Bun.CryptoHasher("sha256", key);
  hasher.update(input);
  return hasher.digest("hex");
};

/** Filesystem-safe identity for a canonicalized page directory. */
export const pageKeyOfCanonical = (canonicalPageDir: string): string =>
  sha256Hex(canonicalPageDir);

/**
 * Resolve `$XDG_STATE_HOME/leaf` (default `~/.local/state/leaf`) without
 * creating or chmodding the directory, so read-only commands (`leaf page
 * reference`, package lookup) never touch the state home on disk.
 */
export const stateHomeRoot = Effect.fnUntraced(function* (): Effect.fn.Return<
  string,
  never,
  Path.Path
> {
  const pathService = yield* Path.Path;
  return pathService.normalize(stateRoot(yield* readEnv("XDG_STATE_HOME"), homeDir()));
});

/**
 * Give `targetPath` exact permission bits `mode`, calling `chmod` only when
 * they differ so a read-only sandbox can still resolve a path whose mode holds.
 */
export const holdMode = Effect.fn("stateHome.holdMode")(function* (
  targetPath: string,
  mode: number,
): Effect.fn.Return<void, PlatformError.PlatformError, FileSystem.FileSystem> {
  const fs = yield* FileSystem.FileSystem;
  const info = yield* fs.stat(targetPath);
  if ((info.mode & 0o7777) !== mode) {
    yield* fs.chmod(targetPath, mode);
  }
});

export interface StateHomeService {
  readonly root: string;
  readonly sessionsDir: string;
  readonly claimsHome: string;
  /** Where the agent makes a page that belongs to no project. */
  readonly pagesDir: string;
  readonly pageListingsDir: string;
  readonly deliveriesDir: string;
  readonly packagesDir: string;
  readonly accessPath: string;
  readonly accessLockPath: string;
  readonly antigravityDir: string;
  readonly antigravityEndpointPath: (pid: number) => string;
  readonly bridgeDir: string;
  /** How the path of each file kept for the session begins. */
  readonly sessionFiles: (sessionId: string) => string;
  readonly sessionFile: (sessionId: string, suffix: string) => string;
  readonly sessionLockPath: (sessionId: string) => string;
  readonly sessionLeasePath: (sessionId: string, kind: SessionLeaseKind) => string;
  readonly sessionCodexLogPath: (sessionId: string) => string;
  /** The lease of the process that the copy of Leaf at `copy` runs for the session. */
  readonly sessionProcessPath: (sessionId: string, copy: string) => string;
  readonly sessionCompletionsLockPath: (sessionId: string) => string;
  readonly completionPath: (sessionId: string, completionId: string) => string;
  /** The session's links to the pages it holds (`agents/claims.ts`). */
  readonly sessionClaims: (sessionId: string) => string;
  readonly claimPath: (canonicalPageDir: string) => string;
  readonly deliveryPath: (deliveryId: string) => string;
  readonly pageListingPath: (canonicalPageDir: string) => string;
  readonly bridgePath: (bridgeKey: string, suffix: string) => string;
  readonly pageFiles: (kind: string, name: string, canonicalPageDir: string) => string;
}

export class StateHome extends Context.Service<StateHome, StateHomeService>()(
  "leaf/server/storage/StateHome",
) {
  static readonly layer: Layer.Layer<
    StateHome,
    PlatformError.PlatformError | RefusedError,
    FileSystem.FileSystem | Path.Path
  > = Layer.effect(
    StateHome,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const root = yield* stateHomeRoot();

      yield* holdMode(root, 0o700).pipe(
        Effect.catchIf(
          (err) => err.reason._tag === "NotFound",
          () =>
            fs
              .makeDirectory(root, { recursive: true, mode: 0o700 })
              .pipe(Effect.andThen(holdMode(root, 0o700))),
        ),
        Effect.mapError(
          (cause) =>
            new RefusedError({
              reason: `Leaf can't make or write its folder, ${root}: ${systemErrorMessage(cause)}`,
              cause,
            }),
        ),
      );

      // Each session's locks, leases and records. Where it can't be made, as in a read-only
      // sandbox, a command that only reads still runs, and one that takes a lock fails there.
      const sessionsDir = pathService.join(root, "sessions");
      yield* fs.makeDirectory(sessionsDir, { recursive: true }).pipe(Effect.ignore);

      const canonicalRoot = yield* canonicalPath(root);
      const claimsHome = pathService.join(canonicalRoot, "claims");
      const pagesDir = pathService.join(root, "pages");
      const pageListingsDir = pathService.join(root, PAGE_LISTINGS_DIR);
      const deliveriesDir = pathService.join(root, "deliveries");
      const packagesDir = pathService.join(canonicalRoot, "packages");
      const accessPath = pathService.join(root, "access.json");
      const accessLockPath = pathService.join(root, "access.lock");
      const antigravityDir = pathService.join(root, "antigravity");
      const bridgeDir = pathService.join(root, "bridge");

      const sessionFiles = (sessionId: string): string =>
        sessionFilesIn(root, sessionId);
      const sessionFile = (sessionId: string, suffix: string): string =>
        `${sessionFiles(sessionId)}.${suffix}`;

      return StateHome.of({
        root,
        sessionsDir,
        claimsHome,
        pagesDir,
        pageListingsDir,
        deliveriesDir,
        packagesDir,
        accessPath,
        accessLockPath,
        antigravityDir,
        antigravityEndpointPath: (pid) =>
          pathService.join(antigravityDir, `${pid}.json`),
        bridgeDir,
        sessionFiles,
        sessionFile,
        sessionLockPath: (sessionId) => sessionFile(sessionId, "delivery.lock"),
        sessionLeasePath: (sessionId, kind) => sessionFile(sessionId, kind),
        sessionCodexLogPath: (sessionId) => sessionFile(sessionId, "codex.log"),
        sessionProcessPath: (sessionId, copy) =>
          sessionProcessIn(root, sessionId, copy),
        sessionCompletionsLockPath: (sessionId) =>
          sessionFile(sessionId, "completions.lock"),
        completionPath: (sessionId, completionId) =>
          sessionFile(sessionId, `completion.${completionId}`),
        sessionClaims: (sessionId) => sessionClaimsIn(canonicalRoot, sessionId),
        claimPath: (canonicalPageDir) =>
          pathService.join(claimsHome, `${pageKeyOfCanonical(canonicalPageDir)}.json`),
        deliveryPath: (deliveryId) =>
          pathService.join(deliveriesDir, `${deliveryId}.json`),
        pageListingPath: (canonicalPageDir) =>
          pathService.join(
            pageListingsDir,
            `${pageKeyOfCanonical(canonicalPageDir)}.json`,
          ),
        bridgePath: (bridgeKey, suffix) =>
          pathService.join(bridgeDir, `${bridgeKey}.${suffix}`),
        pageFiles: (kind, name, canonicalPageDir) =>
          pathService.join(
            root,
            kind,
            `${name}-${pageKeyOfCanonical(canonicalPageDir).slice(0, 12)}`,
          ),
      });
    }),
  );
}
