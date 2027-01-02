/**
 * The one process a Claude Code session's Leaf runs in, started and asked through the
 * commands the session's hooks and agent run.
 *
 * @module-tag integration
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { eventually } from "../agents/test-helpers";
import { runProcess } from "../commands/cli-test-helpers";
import { copyInto, SCRUBBED_ENV } from "../platform/launcher-test-helpers";
import { ProcessInfo, listProcesses } from "../platform/process-info";
import { SERVICE, SERVICE_FILE } from "../serving/service-record";
import { canonicalPath } from "../storage/files";

const PAGE_HTML =
  '<!doctype html><html lang="en"><head><title>T</title></head><body><main class="layout-column"><h1 id="top">T</h1></main></body></html>';

/** A Claude Code session, whose process is this test's, with two pages served by the copy
 *  of Leaf it installed. */
const sessionWithPages = Effect.fnUntraced(function* (session: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const dir = yield* canonicalPath(
    yield* fs.makeTempDirectoryScoped({ prefix: "leaf-session-process-" }),
  );
  const unwritable = pathService.join(dir, "no-cache");
  yield* fs.writeFileString(unwritable, "");
  const env = {
    ...SCRUBBED_ENV,
    HOME: pathService.join(dir, "home"),
    XDG_STATE_HOME: pathService.join(dir, "state"),
    // An installed copy then runs from its source, with no build in the background.
    XDG_CACHE_HOME: unwritable,
    LEAF_RENDER_PASS: "off",
    CLAUDE_CODE_SESSION_ID: session,
    CLAUDE_PID: String(process.pid),
  };
  const installed = (name: string) => {
    const copy = pathService.join(dir, "plugins/cache/leaf/leaf", name);
    copyInto(copy);
    return { copy, bin: pathService.join(copy, "bin/leaf") };
  };
  const { bin } = installed("first");
  const leaf = Effect.fnUntraced(function* (...args: ReadonlyArray<string>) {
    const ran = yield* runProcess(bin, args, { env, cwd: dir });
    assert.strictEqual(ran.exitCode, 0, ran.stdout + ran.stderr);
    return JSON.parse(ran.stdout);
  });
  const hook = (from: string, event: string, ...flags: ReadonlyArray<string>) =>
    ChildProcess.make(from, ["hook", "--harness", "claude-code", ...flags], {
      env,
      extendEnv: true,
      stdin: Stream.make(
        JSON.stringify({ hook_event_name: event, session_id: session }),
      ).pipe(Stream.encodeText),
      stdout: "ignore",
      stderr: "inherit",
    });
  /** The processes that run Leaf for the session, from the copy whose launcher is `from`. */
  const processes = (from = bin) =>
    listProcesses.pipe(
      Effect.map((all) =>
        all.filter(
          ({ argv }) =>
            argv.includes("_session") &&
            argv.includes(session) &&
            argv.some((arg) =>
              arg.startsWith(pathService.resolve(from, "../../server")),
            ),
        ),
      ),
      Effect.provide(ProcessInfo.layer),
    );
  /** The session's one process, once those that only handed it a page have ended. */
  const onlyProcess = (from = bin) =>
    eventually(
      processes(from).pipe(
        Effect.map(([only, ...others]) => (others.length === 0 ? only : undefined)),
      ),
    );
  const pages = yield* Effect.forEach(
    ["one", "two"],
    Effect.fnUntraced(function* (name) {
      const page = pathService.join(dir, name);
      yield* leaf("page", "init", "--no-packages", page);
      yield* fs.writeFileString(pathService.join(page, "index.html"), PAGE_HTML);
      const { url } = yield* Effect.acquireRelease(leaf("server", "start", page), () =>
        leaf("server", "stop", page).pipe(Effect.scoped, Effect.orDie),
      );
      return { page, url: String(url) };
    }),
  );
  return { bin, hook, installed, leaf, onlyProcess, pages, processes };
});

const answers = (url: string) =>
  Effect.tryPromise(() => fetch(url)).pipe(
    Effect.match({ onFailure: () => false, onSuccess: ({ ok }) => ok }),
  );
const untilAnswers = (url: string, wanted: boolean) =>
  eventually(answers(url).pipe(Effect.map((got) => got === wanted || undefined)));

describe("integration/session-process", () => {
  it.live(
    "serves a session's pages, and serves them again at the same URLs once it is killed",
    () =>
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const { bin, hook, leaf, onlyProcess, pages, processes } =
          yield* sessionWithPages("one-process");
        const [one, two] = pages as [(typeof pages)[0], (typeof pages)[0]];
        const first = yield* onlyProcess();

        // Claude Code's follower and watch run in it too, and bring it back.
        const follower = yield* spawner.spawn(hook(bin, "Pages", "--pages"));
        const watch = yield* spawner.spawn(hook(bin, "Stop", "--watch"));
        process.kill(first.pid, "SIGKILL");
        for (const { url } of pages) yield* untilAnswers(url, false);
        for (const { url } of pages) yield* untilAnswers(url, true);
        const again = yield* onlyProcess();
        assert.notStrictEqual(again.pid, first.pid);

        // One page stops without the other.
        yield* leaf("server", "stop", one.page);
        assert.isFalse(yield* answers(one.url));
        assert.isTrue(yield* answers(two.url));

        // Claude Code closes, which ends its two small processes and not the page.
        yield* follower.kill();
        yield* watch.kill();
        assert.isTrue(yield* answers(two.url));
        assert.strictEqual((yield* onlyProcess()).pid, again.pid);

        yield* leaf("server", "stop", two.page);
        yield* eventually(
          processes().pipe(Effect.map((left) => left.length === 0 || undefined)),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "gives its pages to the process of a copy of Leaf that replaces its own",
    () =>
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const pathService = yield* Path.Path;
        const { hook, installed, onlyProcess, pages, processes } =
          yield* sessionWithPages("updated");
        const { bin, copy } = installed("second");

        const prompted = yield* spawner.spawn(hook(bin, "UserPromptSubmit"));
        assert.strictEqual(Number(yield* prompted.exitCode), 0);

        for (const { page, url } of pages) {
          yield* eventually(
            SERVICE.read(pathService.join(page, SERVICE_FILE)).pipe(
              Effect.map((service) =>
                JSON.stringify(service?.runtime).includes(copy) ? true : undefined,
              ),
            ),
          );
          assert.isTrue(yield* answers(url));
        }
        yield* eventually(
          processes().pipe(Effect.map((left) => left.length === 0 || undefined)),
        );
        yield* onlyProcess(bin);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
