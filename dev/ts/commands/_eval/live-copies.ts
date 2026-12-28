/**
 * Building, serving and reading pages from a versioned arm.
 *
 * `liveCopies` serves disposable copies of saved pages, so that what serving writes, and
 * any edit a reader makes, leaves the pages as their author left them.
 */
import fs from "node:fs";
import path from "node:path";
import { Effect, FileSystem } from "effect";
import type { WholePageState } from "../../../../server/commands/page-state.ts";
import { EVENTS_FILE } from "../../../../server/storage/files.ts";
import { runArmLeaf, spawnTempServer } from "../../lib/arms.ts";
import { asUserError, tryUser } from "../../lib/cli.ts";
import { recordRunContext, walkFiles } from "../../lib/fixtures.ts";
import { prepareArmSource } from "../../lib/visits.ts";
import { servePlainHtml } from "./plain-html.ts";

/** Initialized page directories under the private workspace or state homes `roots`, each
 *  once: a session's claim, which its state home holds, is a link to its page. */
export const pages = (...roots: ReadonlyArray<string>): ReadonlyArray<string> =>
  [
    ...new Set(
      roots
        .flatMap(walkFiles)
        .filter((file) => path.basename(file) === EVENTS_FILE)
        .map((file) => fs.realpathSync(path.dirname(file))),
    ),
  ].sort();

/** Build the authored `source` into the page directory `page` with the arm's own launcher
 *  under the state home `state`, to serve or check from that arm. The page selects
 *  `packages` after the source's own. */
export const buildSource = Effect.fn("liveCopies.buildSource")(function* (
  arm: string,
  state: string,
  source: string,
  page: string,
  ...packages: ReadonlyArray<string>
) {
  yield* prepareArmSource(arm, state, source, page, packages);
  yield* recordRunContext(page, {
    purpose: "automated",
    run: state,
    authoredSource: source,
  });
});

/** A page `liveCopies` serves: its directory, its address, and the arm that serves it
 *  under the state home `state`. */
interface ServedPage {
  readonly directory: string;
  readonly address: string;
  readonly arm: string;
  readonly state: string;
}

/**
 * Serve a disposable copy of each saved page directory, under its own name, until the
 * scope closes. `plain` pages are ordinary HTML, served as written. Any others are Leaf
 * pages, which `arm` serves under one state home, as the pages they were saved from
 * shared one.
 */
export const liveCopies = Effect.fn("liveCopies.liveCopies")(function* (
  pageDirs: ReadonlyArray<string>,
  arm: string,
  { plain }: { readonly plain: boolean },
) {
  const files = yield* FileSystem.FileSystem;
  const scratch = yield* files
    .makeTempDirectoryScoped({ prefix: "leaf-live-copies-" })
    .pipe(Effect.mapError(asUserError));
  const state = path.join(scratch, "state");
  return yield* Effect.forEach(
    pageDirs,
    Effect.fnUntraced(function* (page) {
      const directory = path.join(scratch, "pages", path.basename(page));
      yield* tryUser(() =>
        fs.cpSync(page, directory, { recursive: true, dereference: true }),
      );
      const address = yield* plain
        ? servePlainHtml(directory)
        : spawnTempServer(arm, state, directory);
      return { directory, address, arm, state } satisfies ServedPage;
    }),
  );
});

/**
 * Read this arm's canonical page, including its keyed server address. Live drivers choose
 * where they write from this reading, since an agent's text and tool output can name
 * other pages. The arm may be older than this checkout, so its shape is not checked.
 */
export const readPageState = (arm: string, state: string | null, page: string) =>
  runArmLeaf(arm, state, ["page", "state", page]).pipe(
    Effect.flatMap((said) => tryUser(() => JSON.parse(said) as WholePageState)),
  );
