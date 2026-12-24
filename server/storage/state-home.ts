/**
 * Machine-scoped Leaf state home paths, content-addressed keys, and
 * permission-preserving mode checks (`src/leaf/base/state.py`,
 * `src/leaf/base/claims.py`, `src/leaf/agents/page_listings.py`).
 *
 * State home lives at `$XDG_STATE_HOME/leaf` (default `~/.local/state/leaf`)
 * with mode `0o700`. `holdMode` writes permissions only when they differ so
 * read-only sandboxes can still resolve an existing `0o700` state home.
 */
import {
  Config,
  Effect,
  FileSystem,
  Option,
  Path,
  type PlatformError,
} from "effect";
import { homeDir } from "../platform/fs-ops";
import { canonicalPath } from "./files";

export const PAGE_LISTINGS_DIR = "page-listings";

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

/** Filesystem-safe identity for state held outside one page directory (`state.page_key`). */
export const pageKey = Effect.fn("stateHome.pageKey")(function* (
  pageDir: string,
): Effect.fn.Return<
  string,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  return pageKeyOfCanonical(yield* canonicalPath(pageDir));
});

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

/**
 * `$XDG_STATE_HOME/leaf` (default `~/.local/state/leaf`), created `0o700` on
 * first use and held at `0o700` (`state.state_home`).
 */
export const stateHome = Effect.fn("stateHome.stateHome")(function* (): Effect.fn.Return<
  string,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const configured = yield* Config.option(Config.String("XDG_STATE_HOME")).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  const root =
    Option.isSome(configured) && configured.value.length > 0
      ? configured.value
      : pathService.join(homeDir(), ".local", "state");
  const home = pathService.join(root, "leaf");

  yield* holdMode(home, 0o700).pipe(
    Effect.catchIf(
      (err) => err.reason._tag === "NotFound",
      () =>
        fs
          .makeDirectory(home, { recursive: true, mode: 0o700 })
          .pipe(Effect.andThen(holdMode(home, 0o700))),
    ),
  );
  return home;
});

/** One state-home file belonging to `sessionId` (`state.session_file`). */
export const sessionFile = Effect.fn("stateHome.sessionFile")(function* (
  sessionId: string,
  suffix: string,
): Effect.fn.Return<
  string,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  return pathService.join(
    yield* stateHome(),
    "sessions",
    `${sessionKey(sessionId)}.${suffix}`,
  );
});

/** `<resolved state-home>/claims/` (`claims.claims_home`). */
export const claimsHome = Effect.fn("stateHome.claimsHome")(
  function* (): Effect.fn.Return<
    string,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const pathService = yield* Path.Path;
    return pathService.join(yield* canonicalPath(yield* stateHome()), "claims");
  },
);

/** Canonical claim payload path for `pageDir` (`claims.claim_path`). */
export const claimPath = Effect.fn("stateHome.claimPath")(function* (
  pageDir: string,
): Effect.fn.Return<
  string,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  return pathService.join(yield* claimsHome(), `${yield* pageKey(pageDir)}.json`);
});

/** Discovery locator directory for `sessionId` (`claims.session_claims`). */
export const sessionClaimsDir = Effect.fn("stateHome.sessionClaimsDir")(function* (
  sessionId: string,
): Effect.fn.Return<
  string,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  return pathService.join(yield* claimsHome(), sessionKey(sessionId));
});

/** Lock serializing claim payload and locator changes (`claims.claims_lock`). */
export const claimsLockPath = Effect.fn("stateHome.claimsLockPath")(
  function* (): Effect.fn.Return<
    string,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const pathService = yield* Path.Path;
    return pathService.join(yield* canonicalPath(yield* stateHome()), "claims.lock");
  },
);

/** Page-listing path for a canonicalized page directory (`page_listings.page_listing_path`). */
export const pageListingPath = Effect.fn("stateHome.pageListingPath")(function* (
  canonicalPageDir: string,
): Effect.fn.Return<
  string,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  return pathService.join(
    yield* stateHome(),
    PAGE_LISTINGS_DIR,
    `${pageKeyOfCanonical(canonicalPageDir)}.json`,
  );
});
