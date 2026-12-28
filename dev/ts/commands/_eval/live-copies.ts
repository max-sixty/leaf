/**
 * Building, serving and reading pages from a versioned arm.
 *
 * `liveCopies` serves disposable copies of saved pages, so that what serving writes, and
 * any edit a reader makes, leaves the pages as their author left them.
 */
import fs from "node:fs";
import path from "node:path";
import { Effect, FileSystem } from "effect";
import type { APIRequestContext, Page, Response } from "playwright-core";
import type { ServedEvent, ServedState } from "../../../../browser/types/contract.ts";
import type { WholePageState } from "../../../../server/commands/page-state.ts";
import { EVENTS_FILE } from "../../../../server/storage/files.ts";
import { runArmLeaf, spawnTempServer } from "../../lib/arms.ts";
import { asUserError, tryUser, userError } from "../../lib/cli.ts";
import { recordRunContext, walkFiles } from "../../lib/fixtures.ts";
import { asRecord, nowMs } from "../../lib/harnesses/child.ts";
import { answered, readState } from "../../lib/page-client.ts";
import { prepareArmSource } from "../../lib/visits.ts";
import { servePlainHtml } from "./plain-html.ts";

/** Initialized page directories under the private workspace or state homes `roots`. */
export const pages = (...roots: ReadonlyArray<string>): ReadonlyArray<string> =>
  [
    ...new Set(
      roots
        .flatMap(walkFiles)
        .filter((file) => path.basename(file) === EVENTS_FILE)
        .map((file) => path.dirname(file)),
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

// How long a gesture the page sent may take to reach the log.
const ADMISSION_LIMIT_S = 120;

const eventOf = async (
  request: APIRequestContext,
  stateUrl: string,
  attempt: unknown,
): Promise<ServedEvent | undefined> => {
  const state = (await (await readState(request, stateUrl)).json()) as ServedState;
  return state.events.find((event) => event.attempt === attempt);
};

/**
 * Run `send`, which makes the page post one gesture, and return the event the log holds
 * for it.
 *
 * The gesture's request names its attempt, and state is read until an event carries it.
 * The request's own answer may never arrive: the runtime cancels the request once a state
 * read of its own shows the gesture admitted. A bookkeeping send (`seen`, `read`) can go
 * out beside the gesture; only a gesture carries an attempt.
 */
export const sentGesture = async (
  page: Page,
  stateUrl: string,
  send: () => Promise<unknown>,
): Promise<ServedEvent> => {
  const [request] = await Promise.all([
    page.waitForRequest(
      (sent) =>
        sent.method() === "POST" &&
        new URL(sent.url()).pathname.endsWith("/api/event") &&
        asRecord(sent.postDataJSON())["attempt"] !== undefined,
    ),
    send(),
  ]);
  const { attempt } = asRecord(request.postDataJSON());
  const refused: Array<Response> = [];
  void request.response().then(
    (response) => {
      if (response?.ok() === false) refused.push(response);
    },
    () => undefined,
  );
  const deadline = nowMs() + ADMISSION_LIMIT_S * 1000;
  while (true) {
    const event = await eventOf(page.context().request, stateUrl, attempt);
    if (event !== undefined) return event;
    for (const response of refused) await answered(response, response.url());
    if (nowMs() >= deadline) {
      throw userError(
        `${stateUrl} did not admit the gesture within ${ADMISSION_LIMIT_S} s`,
      );
    }
    await page.waitForTimeout(250);
  }
};
