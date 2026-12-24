/**
 * Machine-scoped Leaf state home service, content-addressed keys, and
 * permission-preserving mode checks (`src/leaf/base/state.py`,
 * `src/leaf/base/claims.py`, `src/leaf/agents/page_listings.py`).
 *
 * `StateHome` resolves `$XDG_STATE_HOME/leaf` (default `~/.local/state/leaf`)
 * once at layer construction, holds its mode at `0o700` without calling `chmod`
 * when permissions already match (safe in read-only sandboxes), and exposes
 * synchronous path builders.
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
  readonly claimsHome: string;
  readonly claimsLockPath: string;
  readonly pageListingsDir: string;
  readonly packagesDir: string;
  readonly accessPath: string;
  readonly sessionFile: (sessionId: string, suffix: string) => string;
  readonly claimPath: (canonicalPageDir: string) => string;
  readonly sessionClaimsDir: (sessionId: string) => string;
  readonly pageListingPath: (canonicalPageDir: string) => string;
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
      const claimsHome = pathService.join(canonicalRoot, "claims");
      const claimsLockPath = pathService.join(canonicalRoot, "claims.lock");
      const pageListingsDir = pathService.join(root, PAGE_LISTINGS_DIR);
      const packagesDir = pathService.join(canonicalRoot, "packages");
      const accessPath = pathService.join(root, "access.json");
      const sessionsDir = pathService.join(root, "sessions");

      return StateHome.of({
        root,
        claimsHome,
        claimsLockPath,
        pageListingsDir,
        packagesDir,
        accessPath,
        sessionFile: (sessionId, suffix) =>
          pathService.join(sessionsDir, `${sessionKey(sessionId)}.${suffix}`),
        claimPath: (canonicalPageDir) =>
          pathService.join(claimsHome, `${pageKeyOfCanonical(canonicalPageDir)}.json`),
        sessionClaimsDir: (sessionId) =>
          pathService.join(claimsHome, sessionKey(sessionId)),
        pageListingPath: (canonicalPageDir) =>
          pathService.join(
            pageListingsDir,
            `${pageKeyOfCanonical(canonicalPageDir)}.json`,
          ),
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
