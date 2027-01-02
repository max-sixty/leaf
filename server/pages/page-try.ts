/**
 * `leaf page try PAGE SCRIPT`: run an agent's own Playwright script on the saved page.
 *
 * The script drives a copy of the page, deleted when it ends, because the server records
 * what a browser presses on a page as the user's. It is a command of its own rather than
 * a flag of `page check` because a script can do whatever the user can, and Leaf's skill
 * approves `page check` ahead of time (`skills/leaf/SKILL.md`, `allowed-tools`).
 *
 * The browser and the script run in a child, `leaf page _try`, since a script can throw
 * from a callback, exit, print anywhere or never return. The command keeps the copy, its
 * server and the report, so each of those still ends in a report and a deleted copy.
 */
import { Duration, Effect, FileSystem, Option, Path, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { pathToFileURL } from "node:url";
import type * as Playwright from "playwright-core";
import { leafServerSpawnSpec } from "../platform/detached";
import { writeRawFd } from "../platform/fs-ops";
import { launchBrowser } from "../platform/playwright";
import {
  RefusedError,
  type SourceFinding,
  SourceFindingSchema,
  asRefusal,
  errorMessage,
  toSourceFinding,
} from "../platform/refusals";
import { activateSource } from "../records/activation";
import { liveOtherPageOrigins } from "../render/check";
import { dedupeFindings, type RenderFinding } from "../render/findings";
import { formatRenderFinding } from "../render/format-finding";
import { outputFindings } from "../render/output-findings";
import { outputValues, rendered } from "../render/probes";
import { renderPage } from "../render/version";
import { DRAFTS_RECORD } from "../records/drafts-record";
import { copyBoundFiles } from "../source/file-bindings";
import type { ComposedRegistry } from "../source/registry";
import { DRAFTS_FILE, pluginRoot } from "../storage/files";
import { startTemporaryPageServer, watchCallerExit } from "./hosting";
import { readBrowserEnvironment } from "./page-check";

/** Playwright's own default. The checks' two minutes would outlast `TRY_LIMIT`, so a
 *  locator that matches nothing would be reported without its line. */
const SCRIPT_WAIT_MS = 30_000;

/** Under the two minutes a harness gives a command before it stops listening to it. */
const TRY_LIMIT = Duration.seconds(110);

const ANSWER_FD = 3;
const Answer = Schema.Union([
  Schema.Struct({ refused: Schema.String }),
  Schema.Struct({
    finished: Schema.Boolean,
    findings: Schema.Array(SourceFindingSchema),
  }),
]);
const AnswerJson = Schema.fromJsonString(Answer);

export const PageTryResultSchema = Schema.Struct({
  status: Schema.Int.annotateKey({
    description:
      "0 when the script finished and Leaf reports no error from the page, else 1.",
  }),
  findings: Schema.Array(SourceFindingSchema).annotateKey({
    description: "What the script threw, and each error Leaf reports from the page.",
  }),
  printed: Schema.String.annotateKey({ description: "What the script printed." }),
});

const scriptFailed = (script: string, how: string): SourceFinding => ({
  code: "script-failed",
  severity: "error",
  values: { script },
  text: `${script} ${how}`,
});

export const cmdPageTry = Effect.fn("pageTry.cmdPageTry")(function* (
  pageDir: string,
  script: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  return yield* Effect.scoped(
    Effect.gen(function* () {
      const copy = pathService.join(
        yield* fs.makeTempDirectoryScoped({ prefix: "leaf-try-" }),
        pathService.basename(pageDir),
      );
      yield* fs.copy(pageDir, copy);
      yield* copyBoundFiles(pageDir, copy);
      // The script would picture the user's unsent words, which no agent sees.
      yield* DRAFTS_RECORD.remove(pathService.join(copy, DRAFTS_FILE));
      const { error } = yield* activateSource(copy);
      if (error !== null) return yield* new RefusedError({ reason: error });
      const served = yield* startTemporaryPageServer(copy);

      let printed = "";
      const spec = leafServerSpawnSpec(yield* pluginRoot(), pathService, [
        "page",
        "_try",
        pageDir,
        served.url,
        script,
      ]);
      const answered = yield* spawner
        .spawn(
          ChildProcess.make(spec.command, spec.args, {
            env: { FORCE_COLOR: "0" },
            extendEnv: true,
            stdin: "ignore",
            additionalFds: { [`fd${ANSWER_FD}`]: { type: "output" } },
            forceKillAfter: Duration.seconds(5),
          }),
        )
        .pipe(
          Effect.flatMap((child) =>
            Effect.all(
              [
                child.getOutputFd(ANSWER_FD).pipe(Stream.decodeText(), Stream.mkString),
                child.all.pipe(
                  Stream.decodeText(),
                  Stream.runForEach((text) =>
                    Effect.sync(() => {
                      printed += text;
                    }),
                  ),
                ),
              ],
              { concurrency: "unbounded" },
            ),
          ),
          Effect.scoped,
          Effect.timeoutOption(TRY_LIMIT),
        );

      const failed = (how: string) => ({
        status: 1,
        findings: [scriptFailed(script, how)],
        printed,
      });
      if (Option.isNone(answered)) {
        return failed(`was still running after ${Duration.format(TRY_LIMIT)}`);
      }
      const [words] = answered.value;
      if (words === "") {
        return failed("ended early; `printed` ends with any error it raised");
      }
      const answer = yield* Schema.decodeEffect(AnswerJson)(words).pipe(Effect.orDie);
      if ("refused" in answer) {
        return yield* new RefusedError({ reason: answer.refused });
      }
      const { finished, findings } = answer;
      return {
        status: finished && !findings.some((f) => f.severity === "error") ? 0 : 1,
        findings,
        printed,
      };
    }),
  );
});

const runScript = async (file: string, page: Playwright.Page) => {
  const script = (await import(pathToFileURL(file).href)) as {
    readonly default: (page: Playwright.Page) => unknown;
  };
  await script.default(page);
};

const driveCopy = Effect.fn("pageTry.driveCopy")(function* (
  pageDir: string,
  url: string,
  script: string,
) {
  const pathService = yield* Path.Path;
  yield* watchCallerExit(Effect.sync(() => process.exit(1)));
  const env = yield* readBrowserEnvironment(pageDir).pipe(Effect.mapError(asRefusal));
  const [{ browser }, liveOrigins] = yield* Effect.all(
    [
      launchBrowser({ engine: env.engine }).pipe(Effect.mapError(asRefusal)),
      liveOtherPageOrigins(),
    ],
    { concurrency: "unbounded" },
  );
  let finished = false;
  const threw: Array<SourceFinding> = [];
  const raised: Array<RenderFinding> = [];
  const published: Array<RenderFinding> = [];
  const { findings } = yield* renderPage(browser, url, {
    viewport: env.desktop,
    scheme: env.scheme,
    liveOrigins,
    pageCode: raised,
    codeOnly: (page, registry) =>
      Effect.gen(function* () {
        page.context().setDefaultTimeout(SCRIPT_WAIT_MS);
        yield* Effect.promise(() =>
          runScript(pathService.resolve(script), page).then(
            () => {
              finished = true;
            },
            (thrown) => {
              threw.push(scriptFailed(script, `failed:\n${Bun.inspect(thrown)}`));
            },
          ),
        );
        // An error the last press raises arrives with the drawing that follows it.
        yield* rendered(page).pipe(Effect.ignore);
        // The script may have closed the page.
        const reported = yield* outputValues(page).pipe(Effect.orElseSucceed(() => []));
        published.push(...outputFindings(reported, registry as ComposedRegistry));
      }),
  }).pipe(Effect.mapError(asRefusal));
  return {
    finished,
    findings: [
      ...threw,
      ...dedupeFindings([...raised, ...findings, ...published]).map((finding) =>
        toSourceFinding(formatRenderFinding(finding)),
      ),
    ],
  };
});

/** `leaf page _try`: drive the copy at `url`, and answer once the browser has closed, so
 *  a script that fails as the browser closes leaves no answer. */
export const cmdDriveCopy = Effect.fn("pageTry.cmdDriveCopy")(function* (
  pageDir: string,
  url: string,
  script: string,
) {
  const answer = yield* driveCopy(pageDir, url, script).pipe(
    Effect.scoped,
    Effect.catch((error) => Effect.succeed({ refused: errorMessage(error) })),
  );
  const words = yield* Schema.encodeEffect(AnswerJson)(answer).pipe(Effect.orDie);
  yield* writeRawFd(ANSWER_FD, new TextEncoder().encode(words));
});
