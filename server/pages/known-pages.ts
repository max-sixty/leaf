import { Effect, FileSystem, Path } from "effect";
import { Claims } from "../agents/claims";
import { Presence } from "../agents/presence";
import { canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";

/**
 * Every page the state home knows: those in its own `pages/` and those a session claimed,
 * whether or not a server runs for them, and any other page whose server is up.
 */
export const knownPages = Effect.fn("knownPages")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const home = yield* StateHome;
  const none = Effect.orElseSucceed((): ReadonlyArray<string> => []);
  const own = yield* fs.readDirectory(home.pagesDir).pipe(none);
  const claimed = yield* (yield* Claims).list().pipe(
    Effect.map((claims) => claims.map(({ claim }) => claim.page)),
    none,
  );
  const listed = yield* (yield* Presence).neighborCandidates.pipe(
    Effect.map((candidates) => candidates.map(({ page }) => page)),
    none,
  );
  const pages = [
    ...own.map((name) => pathService.join(home.pagesDir, name)),
    ...claimed,
    ...listed,
  ];
  return new Set(
    yield* Effect.forEach(pages, (page) =>
      canonicalPath(page).pipe(Effect.orElseSucceed(() => page)),
    ),
  );
});
