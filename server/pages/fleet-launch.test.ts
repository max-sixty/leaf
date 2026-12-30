/** Contract tests for `packages/fleet/scripts/new-session.ts`, which the page's server runs
 *  for each press of New session, and for `launch.ts` answering such a press. */
import { assert, describe } from "@effect/vitest";
import { Effect } from "effect";
import {
  type TempDirCtx,
  inTempDir,
  makeFleetPage,
  readExeRuns,
  writeFakeExe,
} from "./fleet-test-helpers";

const PROMPT =
  "/worktrunk:wt-switch-create -- fix the flaky bench test:\n    it hangs  \n";
const SESSION = "1a2b3c4d-0000-4000-8000-000000000000";
const REFUSAL = "Workspace not trusted. Run `claude` there once, then retry.";

/** A Fleet page the user pressed New session on (action `a1`), and a `claude` that starts
 *  background jobs unless a file named `refuse` is beside it. */
const pressed = ({ fs, path, dir }: TempDirCtx, holder: Record<string, unknown> = {}) =>
  Effect.gen(function* () {
    const fleet = yield* makeFleetPage(path.join(dir, "fleet"));
    const home = yield* fs.realPath(dir);
    const binDir = path.join(dir, "bin");
    yield* fs.makeDirectory(binDir);
    yield* writeFakeExe(
      binDir,
      "claude",
      `if (argv[0] === "agents") {
  console.log(JSON.stringify([{ id: "1a2b3c4d", sessionId: "${SESSION}", name: "Bench flake" }]));
} else if (existsSync(${JSON.stringify(path.join(binDir, "refuse"))})) {
  console.error(${JSON.stringify(REFUSAL)});
  process.exit(1);
} else {
  console.log("  claude attach 1a2b3c4d    open in this terminal");
}`,
    );
    const launch = {
      id: "a1",
      kind: "action",
      verb: "launch",
      detail: { request: "r1", prompt: PROMPT },
    };
    yield* fs.writeFileString(
      path.join(fleet.beside, "events.jsonl"),
      `${JSON.stringify(launch)}\n`,
    );
    const listing = path.join(fleet.beside, "pages.json");
    const { pages } = JSON.parse(yield* fs.readFileString(listing));
    const held = { pages: [{ ...pages[0], ...holder }] };
    yield* fs.writeFileString(listing, JSON.stringify(held));
    const env = { HOME: home, PATH: `${binDir}:/usr/bin:/bin` };
    return {
      ...fleet,
      home,
      binDir,
      run: (script: string, args: ReadonlyArray<string>, stdin?: string) =>
        fleet.run(script, args, { env, ...(stdin === undefined ? {} : { stdin }) }),
      answer: fleet.readSources.pipe(
        Effect.map(
          (sources) =>
            (
              sources["fleet-answers"] as {
                value: { answers: Record<string, unknown> };
              }
            ).value.answers["r1"],
        ),
      ),
      threads: fleet.calls.pipe(
        Effect.map((calls) =>
          calls.flatMap(([group, ...call]) => (group === "thread" ? [call] : [])),
        ),
      ),
    };
  });

describe("packages/fleet/scripts/new-session.ts", () => {
  inTempDir(
    "starts the user's words in their home folder and keeps the row for the session",
    function* (ctx) {
      const fleet = yield* pressed(ctx, { harness: "pi", session_alive: true });
      const ran = yield* fleet.run("new-session.ts", [fleet.directory, "a1"]);
      assert.strictEqual(ran.exitCode, 0, ran.stderr);

      const [started] = yield* readExeRuns(fleet.binDir, "claude");
      const [bg, option, note, ...rest] = started!.argv;
      assert.deepStrictEqual([bg, option], ["--bg", "--append-system-prompt"]);
      assert.deepStrictEqual(rest, ["--", PROMPT]);
      assert.match(note!, /home folder[^]*a Leaf page of your own/);
      const page = yield* ctx.fs
        .realPath(fleet.directory)
        .pipe(Effect.orElseSucceed(() => fleet.directory));
      assert.include(note, `'launch.ts' '${page}' 'a1'`);
      assert.strictEqual(yield* ctx.fs.realPath(started!.cwd), fleet.home);

      assert.deepStrictEqual(yield* fleet.answer, {
        thread: "t1",
        line: "Started · Claude Code",
        failed: false,
        session: SESSION,
      });
      const sources = yield* fleet.readSources;
      const entry = {
        harness: "claude-code",
        session: SESSION,
        name: "Bench flake",
        cwd: fleet.home,
        changes: [],
      };
      assert.deepStrictEqual(sources["fleet-sessions"], {
        value: { agent: null, sessions: [entry] },
      });
      const threads = yield* fleet.threads;
      assert.include(threads[0]!.join(" "), "claude attach 1a2b3c4d");
      assert.notInclude(threads[0]!, "--question");
      assert.deepStrictEqual(threads.slice(1), [["resolve", page, "t1"]]);
    },
  );

  inTempDir(
    "asks the user to see to what refused the session, which launch.ts then answers",
    function* (ctx) {
      const fleet = yield* pressed(ctx);
      const refuse = ctx.path.join(fleet.binDir, "refuse");
      yield* ctx.fs.writeFileString(refuse, "");
      const ran = yield* fleet.run("new-session.ts", [fleet.directory, "a1"]);
      assert.strictEqual(ran.exitCode, 0, ran.stderr);
      assert.deepStrictEqual(yield* fleet.answer, {
        thread: "t1",
        line: "Couldn’t start · Claude Code",
        failed: true,
      });
      const [asked, ...more] = yield* fleet.threads;
      assert.include(asked!.join(" "), REFUSAL);
      assert.include(asked!, "--question");
      assert.deepStrictEqual(more, []);

      yield* ctx.fs.remove(refuse);
      const request = { repo: fleet.home, harness: "claude-code" };
      const launch = (action: string) =>
        fleet.run("launch.ts", [fleet.directory, action], JSON.stringify(request));
      const unknown = yield* launch("a9");
      assert.strictEqual(unknown.exitCode, 1);
      assert.include(unknown.stdout, "a launch request's id");
      const again = yield* launch("a1");
      assert.strictEqual(again.exitCode, 0, again.stderr);
      const runs = yield* readExeRuns(fleet.binDir, "claude");
      const starts = runs.filter(({ argv }) => argv[0] === "--bg");
      const [option, note, ...words] = starts.at(-1)!.argv.slice(1);
      assert.deepStrictEqual(
        [option, ...words],
        ["--append-system-prompt", "--", PROMPT],
      );
      assert.match(note!, /^The user follows[^]*a Leaf page of your own/);
      assert.include(yield* fleet.answer, {
        thread: "t2",
        line: "Started · Claude Code",
        session: SESSION,
      });
      assert.sameDeepMembers(
        (yield* fleet.threads)
          .filter(([verb]) => verb === "resolve")
          .map(([, , thread]) => thread),
        ["t1", "t2"],
      );
    },
  );

  inTempDir("fails where the page holds no such launch", function* (ctx) {
    const fleet = yield* pressed(ctx);
    const ran = yield* fleet.run("new-session.ts", [fleet.directory, "a2"]);
    assert.strictEqual(ran.exitCode, 2);
    assert.deepStrictEqual(yield* readExeRuns(fleet.binDir, "claude"), []);
  });
});
