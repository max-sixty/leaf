/**
 * Machine-scoped Leaf state home service, content-addressed keys, and
 * permission-preserving mode checks (`src/leaf/base/state.py`).
 *
 * `StateHome` resolves `$XDG_STATE_HOME/leaf` (default `~/.local/state/leaf`)
 * once at layer construction, holds its mode at `0o700` without calling `chmod`
 * when permissions already match (safe in read-only sandboxes), and exposes
 * synchronous canonical path builders.
 */
import {
  Config,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  type PlatformError,
} from "effect";
import { homeDir } from "../platform/fs-ops";
import { canonicalPath } from "./files";

const PAGE_LISTINGS_DIR = "page-listings";

type SessionLeaseKind = "wait" | "adapter" | "fork-lane";

export const sha256Hex = (input: string | Uint8Array): string => {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(input);
  return hasher.digest("hex");
};

export const hmacSha256Hex = (key: string, input: string): string => {
  const hasher = new Bun.CryptoHasher("sha256", key);
  hasher.update(input);
  return hasher.digest("hex");
};

/** Filesystem-safe identity for a canonicalized page directory (`state.page_key`). */
export const pageKeyOfCanonical = (canonicalPageDir: string): string =>
  sha256Hex(canonicalPageDir);

/** Prefix shared by every state-home file belonging to `sessionId` (`state.session_key`). */
export const sessionKey = (sessionId: string): string =>
  sha256Hex(sessionId).slice(0, 32);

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
  const configured = yield* Config.option(Config.String("XDG_STATE_HOME")).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  const baseDir =
    Option.isSome(configured) && configured.value.length > 0
      ? configured.value
      : pathService.join(homeDir(), ".local", "state");
  return pathService.join(baseDir, "leaf");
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
  readonly claimsLockPath: string;
  /** Where the agent makes a page that belongs to no project. */
  readonly pagesDir: string;
  readonly pageListingsDir: string;
  readonly deliveriesDir: string;
  readonly packagesDir: string;
  readonly accessPath: string;
  readonly accessLockPath: string;
  readonly antigravityAppPath: string;
  readonly bridgeDir: string;
  /** How the path of each file kept for the session begins. */
  readonly sessionFiles: (sessionId: string) => string;
  readonly sessionFile: (sessionId: string, suffix: string) => string;
  readonly sessionLockPath: (sessionId: string) => string;
  readonly sessionLeasePath: (sessionId: string, kind: SessionLeaseKind) => string;
  readonly sessionStartLockPath: (sessionId: string) => string;
  readonly sessionCodexLogPath: (sessionId: string) => string;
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
    PlatformError.PlatformError,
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
      );

      const canonicalRoot = yield* canonicalPath(root);
      const sessionsDir = pathService.join(root, "sessions");
      const claimsHome = pathService.join(canonicalRoot, "claims");
      const claimsLockPath = pathService.join(canonicalRoot, "claims.lock");
      const pagesDir = pathService.join(root, "pages");
      const pageListingsDir = pathService.join(root, PAGE_LISTINGS_DIR);
      const deliveriesDir = pathService.join(root, "deliveries");
      const packagesDir = pathService.join(canonicalRoot, "packages");
      const accessPath = pathService.join(root, "access.json");
      const accessLockPath = pathService.join(root, "access.lock");
      const antigravityAppPath = pathService.join(root, "antigravity-app.json");
      const bridgeDir = pathService.join(root, "bridge");

      const sessionFiles = (sessionId: string): string =>
        pathService.join(sessionsDir, sessionKey(sessionId));
      const sessionFile = (sessionId: string, suffix: string): string =>
        `${sessionFiles(sessionId)}.${suffix}`;

      return StateHome.of({
        root,
        sessionsDir,
        claimsHome,
        claimsLockPath,
        pagesDir,
        pageListingsDir,
        deliveriesDir,
        packagesDir,
        accessPath,
        accessLockPath,
        antigravityAppPath,
        bridgeDir,
        sessionFiles,
        sessionFile,
        sessionLockPath: (sessionId) => sessionFile(sessionId, "delivery.lock"),
        sessionLeasePath: (sessionId, kind) => sessionFile(sessionId, kind),
        sessionStartLockPath: (sessionId) => sessionFile(sessionId, "start"),
        sessionCodexLogPath: (sessionId) => sessionFile(sessionId, "codex.log"),
        sessionCompletionsLockPath: (sessionId) =>
          sessionFile(sessionId, "completions.lock"),
        completionPath: (sessionId, completionId) =>
          sessionFile(sessionId, `completion.${completionId}`),
        sessionClaims: (sessionId) =>
          pathService.join(claimsHome, sessionKey(sessionId)),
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
