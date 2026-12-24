/**
 * Machine-scoped Leaf state home service, content-addressed keys, and
 * permission-preserving mode checks (`src/leaf/base/state.py`).
 *
 * `StateHome` resolves `$XDG_STATE_HOME/leaf` (default `~/.local/state/leaf`)
 * once at layer construction, holds its mode at `0o700` without calling `chmod`
 * when permissions already match (safe in read-only sandboxes), and exposes
 * synchronous canonical path builders. Claims live flat at
 * `claims/<page-key>@1.json` with no symlink-locator shadow directories.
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

type SessionLeaseKind = "wait" | "adapter" | "fork-lane" | "follower";

export const sha256Hex = (input: string): string => {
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
  readonly canonicalRoot: string;
  readonly sessionsDir: string;
  readonly claimsHome: string;
  readonly claimsLockPath: string;
  readonly pageListingsDir: string;
  readonly accessPath: string;
  readonly accessLockPath: string;
  readonly antigravityAppPath: string;
  readonly deliveriesDir: string;
  readonly httpConnectionsDir: string;
  readonly fileBindingsDir: string;
  readonly renderReadingsDir: string;
  readonly drawnVisualsDir: string;
  readonly bridgeDir: string;
  readonly packagesDir: string;
  readonly screensDir: string;
  readonly picturesDir: string;
  readonly pagesDir: string;
  readonly sessionFile: (sessionId: string, suffix: string) => string;
  readonly sessionLockPath: (sessionId: string) => string;
  readonly sessionLeasePath: (sessionId: string, kind: SessionLeaseKind) => string;
  readonly completionPath: (sessionId: string, completionId: string) => string;
  readonly completionsLockPath: (sessionId: string) => string;
  readonly claimPath: (canonicalPageDir: string) => string;
  readonly pageListingPath: (canonicalPageDir: string) => string;
  readonly deliveryPath: (deliveryId: string) => string;
  readonly httpConnectionPath: (canonicalPageDir: string) => string;
  readonly fileBindingPath: (canonicalPageDir: string) => string;
  readonly renderReadingPath: (canonicalPageDir: string) => string;
  readonly drawnVisualsPath: (canonicalPageDir: string) => string;
  readonly bridgePath: (bridgeKey: string, suffix: string) => string;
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
      const configured = yield* Config.option(Config.String("XDG_STATE_HOME")).pipe(
        Effect.orElseSucceed(() => Option.none<string>()),
      );
      const baseDir =
        Option.isSome(configured) && configured.value.length > 0
          ? configured.value
          : pathService.join(homeDir(), ".local", "state");
      const root = pathService.join(baseDir, "leaf");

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
      const pageListingsDir = pathService.join(root, PAGE_LISTINGS_DIR);
      const accessPath = pathService.join(root, "access.json");
      const accessLockPath = pathService.join(root, "access.lock");
      const antigravityAppPath = pathService.join(root, "antigravity-app.json");
      const deliveriesDir = pathService.join(root, "deliveries");
      const httpConnectionsDir = pathService.join(root, "http-connections");
      const fileBindingsDir = pathService.join(root, "file-bindings");
      const renderReadingsDir = pathService.join(root, "render-readings");
      const drawnVisualsDir = pathService.join(root, "drawn-visuals");
      const bridgeDir = pathService.join(root, "bridge");
      const packagesDir = pathService.join(root, "packages");
      const screensDir = pathService.join(root, "screens");
      const picturesDir = pathService.join(root, "pictures");
      const pagesDir = pathService.join(root, "pages");

      const sessionFile = (sessionId: string, suffix: string): string =>
        pathService.join(sessionsDir, `${sessionKey(sessionId)}.${suffix}`);

      return StateHome.of({
        root,
        canonicalRoot,
        sessionsDir,
        claimsHome,
        claimsLockPath,
        pageListingsDir,
        accessPath,
        accessLockPath,
        antigravityAppPath,
        deliveriesDir,
        httpConnectionsDir,
        fileBindingsDir,
        renderReadingsDir,
        drawnVisualsDir,
        bridgeDir,
        packagesDir,
        screensDir,
        picturesDir,
        pagesDir,
        sessionFile,
        sessionLockPath: (sessionId) => sessionFile(sessionId, "lock"),
        sessionLeasePath: (sessionId, kind) => sessionFile(sessionId, kind),
        completionPath: (sessionId, completionId) =>
          sessionFile(sessionId, `completion.${completionId}.json`),
        completionsLockPath: (sessionId) => sessionFile(sessionId, "completions.lock"),
        claimPath: (canonicalPageDir) =>
          pathService.join(claimsHome, `${pageKeyOfCanonical(canonicalPageDir)}.json`),
        pageListingPath: (canonicalPageDir) =>
          pathService.join(
            pageListingsDir,
            `${pageKeyOfCanonical(canonicalPageDir)}.json`,
          ),
        deliveryPath: (deliveryId) =>
          pathService.join(deliveriesDir, `${deliveryId}.json`),
        httpConnectionPath: (canonicalPageDir) =>
          pathService.join(
            httpConnectionsDir,
            `${pageKeyOfCanonical(canonicalPageDir)}.json`,
          ),
        fileBindingPath: (canonicalPageDir) =>
          pathService.join(
            fileBindingsDir,
            `${pageKeyOfCanonical(canonicalPageDir)}.json`,
          ),
        renderReadingPath: (canonicalPageDir) =>
          pathService.join(
            renderReadingsDir,
            `${pageKeyOfCanonical(canonicalPageDir)}.json`,
          ),
        drawnVisualsPath: (canonicalPageDir) =>
          pathService.join(
            drawnVisualsDir,
            `${pageKeyOfCanonical(canonicalPageDir)}.json`,
          ),
        bridgePath: (bridgeKey, suffix) =>
          pathService.join(bridgeDir, `${bridgeKey}.${suffix}`),
      });
    }),
  );
}
