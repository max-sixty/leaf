/** Contract tests for `packages/fleet/scripts/end-asked.ts`. */
import { assert, describe } from "@effect/vitest";
import { Effect } from "effect";
import { runProcess } from "../commands/cli-test-helpers";
import {
  type TempDirCtx,
  inTempDir,
  makeFleetPage,
  readExeArgvs,
  writeFakeExe,
} from "./fleet-test-helpers";

const GIT = Bun.which("git") ?? "/usr/bin/git";
const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  runProcess(
    GIT,
    ["-c", "user.name=Test", "-c", "user.email=test@example.test", ...args],
    { cwd },
  ).pipe(Effect.map((ran) => assert.strictEqual(ran.exitCode, 0, ran.stderr)));

type Answers = Record<string, Readonly<Record<string, unknown>>>;

/** A Fleet page beside a session in each of `places`, which all stand in one Claude Code,
 *  and the clone `place` makes of a repository, `ahead` by a commit it hasn't pushed. */
const setup = Effect.fnUntraced(function* ({ fs, path, dir }: TempDirCtx) {
  const fleet = yield* makeFleetPage(path.join(dir, "fleet"));
  const origin = path.join(dir, "origin");
  yield* fs.makeDirectory(origin);
  yield* git(origin, "init", "-q", "-b", "main");
  yield* git(origin, "commit", "-q", "--allow-empty", "-m", "start");
  const clone = Effect.fnUntraced(function* (name: string, ahead: boolean) {
    const at = path.join(dir, name);
    yield* git(dir, "clone", "-q", origin, at);
    if (!ahead) return at;
    yield* fs.writeFileString(path.join(at, "notes.txt"), "one\n");
    yield* git(at, "add", ".");
    yield* git(at, "commit", "-q", "-m", "notes");
    return at;
  });
  const binDir = path.join(dir, "bin");
  yield* fs.makeDirectory(binDir);
  const serve = Effect.fnUntraced(function* (
    sessions: Readonly<Record<string, Readonly<Record<string, unknown>>>>,
  ) {
    const agents = Object.entries(sessions).map(([id, { status = "idle" }]) => ({
      kind: "background",
      id: `job-${id}`,
      sessionId: id,
      status,
    }));
    yield* writeFakeExe(
      binDir,
      "claude",
      `if (argv[0] === "agents") console.log(${JSON.stringify(JSON.stringify(agents))});
if (argv[1] === "job-stuck") { console.error("no such job"); process.exit(1); }`,
    );
    yield* fleet.serve(
      fleet.port,
      ...Object.entries(sessions).map(([id, { status: _, ...over }]) => ({
        page_key: `page-${id}`,
        claim_session: id,
        harness: "claude-code",
        session_alive: true,
        questions: 0,
        ...over,
      })),
    );
  });
  const ask = (...events: ReadonlyArray<Record<string, unknown>>) =>
    fs.writeFileString(
      path.join(fleet.beside, "events.jsonl"),
      events
        .map((event) => `${JSON.stringify({ kind: "action", ...event })}\n`)
        .join(""),
    );
  const run = (...args: ReadonlyArray<string>) =>
    fleet.run("end-asked.ts", [fleet.directory, ...args], {
      env: { PATH: `${binDir}:${path.dirname(GIT)}:/usr/bin:/bin` },
    });
  const answers = fleet.readSources.pipe(
    Effect.map(
      (sources) =>
        (sources["fleet-answers"] as { readonly value: { readonly answers: Answers } })
          .value.answers,
    ),
  );
  /** What `claude` was asked to do, past listing its sessions. */
  const acts = readExeArgvs(binDir, "claude").pipe(
    Effect.map((calls) => calls.filter(([verb]) => verb !== "agents")),
  );
  return { fleet, clone, serve, ask, run, answers, acts };
});

const ends = (sessions: Readonly<Record<string, ReadonlyArray<string>>>) => ({
  id: "a1",
  verb: "end",
  detail: {
    request: "r1",
    asked: "2027-01-02T10:00:00Z",
    ends: Object.entries(sessions).map(([session, seen]) => ({
      page_key: `page-${session}`,
      session,
      title: session,
      seen,
    })),
  },
});

describe("packages/fleet/scripts/end-asked.ts", () => {
  inTempDir(
    "ends each session whose row showed all that it would leave, and says what it found of the others",
    function* (ctx) {
      const { fleet, clone, serve, ask, run, answers, acts } = yield* setup(ctx);
      const clear = yield* clone("clear", false);
      yield* serve({
        clear: { session_cwd: clear },
        ahead: { session_cwd: yield* clone("ahead", true) },
        busy: { session_cwd: clear, status: "busy" },
        asking: { session_cwd: clear, questions: 2 },
        loose: { session_cwd: ctx.dir },
      });
      yield* ask(ends({ clear: [], ahead: [], busy: [], asking: [], loose: [] }));
      const ran = yield* run("a1");
      assert.strictEqual(ran.exitCode, 0, ran.stderr);

      assert.deepStrictEqual(yield* acts, [["rm", "job-clear"]]);
      const kept = (line: string) => ({ line, failed: false });
      assert.deepStrictEqual(yield* answers, {
        "r1/page-clear": { session: "clear", folder: clear, failed: false },
        "r1/page-ahead": kept("Not ended: not pushed"),
        "r1/page-busy": kept("Not ended: still working"),
        "r1/page-asking": kept("Not ended: question open"),
        "r1/page-loose": kept("Not ended: changes unknown"),
      });
      assert.deepStrictEqual(
        (yield* fleet.calls).filter(([group]) => group === "thread"),
        [],
      );

      // The rows say so by now, and the user presses × on one all the same.
      yield* ask(ends({ ahead: ["Not pushed"], asking: ["Not pushed"] }));
      const again = yield* run("a1");
      assert.strictEqual(again.exitCode, 0, again.stderr);
      assert.deepStrictEqual(yield* acts, [
        ["rm", "job-clear"],
        ["rm", "job-ahead"],
      ]);
      assert.strictEqual((yield* answers)["r1/page-ahead"]!["session"], "ahead");
    },
  );

  inTempDir(
    "says in a thread why it couldn't end a session, and goes on to the next",
    function* (ctx) {
      const { fleet, clone, serve, ask, run, answers } = yield* setup(ctx);
      const session_cwd = yield* clone("clear", false);
      yield* serve({
        stuck: { session_cwd },
        clear: { session_cwd },
        gone: { session_cwd, session_alive: false },
      });
      yield* ask(ends({ stuck: [], clear: [], gone: [] }));
      const ran = yield* run("a1");
      assert.strictEqual(ran.exitCode, 0, ran.stderr);
      const line = "Couldn’t end it";
      const stored = yield* answers;
      assert.deepStrictEqual(stored["r1/page-stuck"], {
        thread: "t1",
        line,
        failed: true,
      });
      assert.strictEqual(stored["r1/page-clear"]!["folder"], session_cwd);
      // Ended already, by something that kept no way back.
      assert.deepStrictEqual(stored["r1/page-gone"], {
        session: "gone",
        failed: false,
      });
      const said = (yield* fleet.calls)
        .filter(([group, verb]) => group === "thread" && verb === "create")
        .map((call) => call.join(" "));
      assert.lengthOf(said, 1);
      assert.include(said[0]!, "no such job");
    },
  );

  inTempDir(
    "reopens a session in the folder its end kept, and offers it no more",
    function* (ctx) {
      const { clone, serve, ask, run, answers, acts } = yield* setup(ctx);
      const folder = yield* clone("clear", false);
      yield* serve({ clear: { session_cwd: folder } });
      const reopen = {
        id: "a2",
        verb: "reopen",
        detail: {
          request: "r2",
          asked: "2027-01-02T10:01:00Z",
          ended: "r1/page-clear",
          page_key: "page-clear",
          title: "clear",
        },
      };
      yield* ask(ends({ clear: [] }), reopen);
      assert.strictEqual((yield* run("a1")).exitCode, 0);
      assert.strictEqual((yield* answers)["r1/page-clear"]!["folder"], folder);

      yield* serve({
        clear: { session_cwd: ctx.path.join(ctx.dir, "deleted"), session_alive: false },
      });
      const ran = yield* run("a2");
      assert.strictEqual(ran.exitCode, 0, ran.stderr);
      assert.deepStrictEqual((yield* acts).at(-1), ["--bg", "--resume", "clear"]);
      assert.deepStrictEqual(yield* answers, {
        "r1/page-clear": { session: "clear", failed: false },
        r2: { session: "clear", failed: false },
      });
    },
  );
});
