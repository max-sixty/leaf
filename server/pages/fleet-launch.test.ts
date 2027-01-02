/** Contract tests for `packages/fleet/scripts/new-session.ts`, which the page's server runs
 *  for each press of New session, and for `launch.ts` answering such a press. */
import { assert, describe } from "@effect/vitest";
import { Effect } from "effect";
import {
  type TempDirCtx,
  inTempDir,
  fleetScriptsDir,
  makeFleetPage,
  readExeRuns,
  writeFakeExe,
} from "./fleet-test-helpers";

const PROMPT =
  "/worktrunk:wt-switch-create -- fix the flaky bench test:\n    it hangs  \n";
const SESSION = "1a2b3c4d-0000-4000-8000-000000000000";
const REFUSAL = "Workspace not trusted. Run `claude` there once, then retry.";

/** A Fleet page the user pressed New session on (action `a1`), with what they picked in its
 *  box and the sessions its data lists, and a `claude` that starts background jobs unless a
 *  file named `refuse` is beside it, which names the one folder refused or none for all. */
const pressed = (
  { fs, path, dir }: TempDirCtx,
  {
    holder = {},
    picked = {},
    sources = {},
  }: Partial<Record<"holder" | "picked" | "sources", object>> = {},
) =>
  Effect.gen(function* () {
    const fleet = yield* makeFleetPage(path.join(dir, "fleet"));
    const home = yield* fs.realPath(dir);
    const binDir = path.join(dir, "bin");
    yield* fs.makeDirectory(binDir);
    yield* writeFakeExe(
      binDir,
      "claude",
      `const refuse = ${JSON.stringify(path.join(binDir, "refuse"))};
if (existsSync(refuse) && ["", process.cwd()].includes(readFileSync(refuse, "utf8"))) {
  console.error(${JSON.stringify(REFUSAL)});
  process.exit(1);
} else {
  console.log("  claude attach 9f8e7d6c    open in this terminal");
}`,
    );
    const job = path.join(home, ".claude", "jobs", "9f8e7d6c");
    yield* fs.makeDirectory(job, { recursive: true });
    const record = JSON.stringify({ sessionId: SESSION });
    yield* fs.writeFileString(path.join(job, "state.json"), record);
    const launch = {
      id: "a1",
      kind: "action",
      verb: "launch",
      detail: { request: "r1", prompt: PROMPT, ...picked },
    };
    yield* fs.writeFileString(
      path.join(fleet.beside, "events.jsonl"),
      `${JSON.stringify(launch)}\n`,
    );
    const listing = path.join(fleet.beside, "pages.json");
    const { pages } = JSON.parse(yield* fs.readFileString(listing));
    const held = { pages: [{ ...pages[0], ...holder }] };
    yield* fs.writeFileString(listing, JSON.stringify(held));
    yield* fs.writeFileString(
      path.join(fleet.beside, "sources.json"),
      JSON.stringify(sources),
    );
    // Where the Codex app is missing, so that no test starts a chat in this machine's.
    const noCodex = path.join(dir, "no-codex.ts");
    const harnesses = path.join(yield* fleetScriptsDir, "lib", "harnesses.ts");
    yield* fs.writeFileString(
      noCodex,
      `import { CODEX } from ${JSON.stringify(harnesses)};
CODEX.app = CODEX.binary = ${JSON.stringify(path.join(dir, "ChatGPT.app"))};`,
    );
    const env = {
      BUN_OPTIONS: `--preload=${noCodex}`,
      HOME: home,
      CLAUDE_CONFIG_DIR: path.join(home, ".claude"),
      PATH: `${binDir}:/usr/bin:/bin`,
    };
    return {
      ...fleet,
      home,
      binDir,
      /** The page a session for the press starts with. */
      own: path.join(
        ...[fleet.env().XDG_STATE_HOME, "leaf", "pages"],
        "worktrunk-wt-switch-create-fix-the-a1",
      ),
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

/** Fleet's data while a Codex session is its agent. */
const CODEX_AGENT = {
  "fleet-sessions": {
    value: {
      agent: "c1",
      sessions: [{ harness: "codex", session: "c1", name: "", cwd: null, changes: [] }],
    },
  },
};

const TITLE = "/worktrunk:wt-switch-create -- fix the flaky bench test:";
const STARTING = "Claude Code is starting on this";
/** How the launch stands once the session has started. */
const STARTED = { line: STARTING, failed: false, session: SESSION };

describe("packages/fleet/scripts/new-session.ts", () => {
  inTempDir(
    "starts the user's words in their home folder, on a page that holds them",
    function* (ctx) {
      const { fs, path } = ctx;
      // A Codex session holds Fleet, but its data names no agent, so the box showed
      // Claude Code.
      const fleet = yield* pressed(ctx, {
        holder: { harness: "codex", session_alive: true },
      });
      const ran = yield* fleet.run("new-session.ts", [fleet.directory, "a1"]);
      assert.strictEqual(ran.exitCode, 0, ran.stderr);

      const { own } = fleet;
      const source = yield* fs.readFileString(path.join(own, "index.html"));
      assert.include(source, "fix the flaky bench test");

      const [started] = yield* readExeRuns(fleet.binDir, "claude");
      const [bg, option, note, ...rest] = started!.argv;
      assert.deepStrictEqual([bg, option], ["--bg", "--append-system-prompt"]);
      assert.deepStrictEqual(rest, ["--", PROMPT]);
      assert.include(note!, `a Leaf page made for it: \`${own}\``);
      const page = yield* fs
        .realPath(fleet.directory)
        .pipe(Effect.orElseSucceed(() => fleet.directory));
      assert.include(note, `'launch.ts' '${page}' 'a1'`);
      assert.strictEqual(yield* fs.realPath(started!.cwd), fleet.home);

      // Its page has a task for the request, and the session holds it from where it works.
      const calls = yield* fleet.calls;
      assert.deepInclude(calls, ["task", "create", own, "page", "--title", TITLE]);
      assert.deepStrictEqual(
        (yield* fleet.callsAs(SESSION)).map(({ job, cwd, args }) => [
          path.basename(job),
          cwd,
          args,
        ]),
        [
          ["page", "claim", own],
          ["task", "status", own, "task1", "running", "--text", STARTING],
          ["server", "start", own, "--lifetime", "session"],
        ].map((args) => ["9f8e7d6c", fleet.home, args]),
      );
      assert.deepStrictEqual(yield* fleet.answer, STARTED);
      assert.deepStrictEqual(yield* fleet.threads, []);
    },
  );

  inTempDir(
    "starts the harness and model the user picked, and doesn't ask it to start another",
    function* (ctx) {
      const fleet = yield* pressed(ctx, {
        picked: { harness: "claude-code", model: "sonnet" },
        sources: CODEX_AGENT,
      });
      const ran = yield* fleet.run("new-session.ts", [fleet.directory, "a1"]);
      assert.strictEqual(ran.exitCode, 0, ran.stderr);
      const [started] = yield* readExeRuns(fleet.binDir, "claude");
      const argv = started!.argv;
      assert.strictEqual(argv[argv.indexOf("--model") + 1], "sonnet");
      const note = argv[argv.indexOf("--append-system-prompt") + 1]!;
      assert.notInclude(note, "launch.ts");
      assert.deepStrictEqual(yield* fleet.answer, STARTED);
    },
  );

  inTempDir(
    "starts in the harness of Fleet's agent where the user picked none",
    function* (ctx) {
      const fleet = yield* pressed(ctx, { sources: CODEX_AGENT });
      const ran = yield* fleet.run("new-session.ts", [fleet.directory, "a1"]);
      assert.strictEqual(ran.exitCode, 0, ran.stderr);
      // It has no Codex app to start the session in, and the request's row says so.
      assert.deepInclude(yield* fleet.answer, { line: "Couldn’t start · Codex" });
      assert.deepStrictEqual(yield* readExeRuns(fleet.binDir, "claude"), []);
    },
  );

  inTempDir(
    "starts where Fleet's agent works when Claude Code refuses the home folder, on the press or its replay",
    function* (ctx) {
      const { fs, path } = ctx;
      const shop = path.join(yield* fs.realPath(ctx.dir), "shop");
      yield* fs.makeDirectory(shop);
      // The page keeps its last agent's folder once that agent is gone.
      const fleet = yield* pressed(ctx, {
        holder: { session_cwd: shop, session_alive: false },
      });
      const refuse = path.join(fleet.binDir, "refuse");
      const press = fleet.run("new-session.ts", [fleet.directory, "a1"]);
      yield* fs.writeFileString(refuse, "");
      const refused = yield* press;
      assert.strictEqual(refused.exitCode, 0, refused.stderr);
      // Its thread stands, so a replay that fails says so to the agent that ran it.
      const again = yield* press;
      assert.strictEqual(again.exitCode, 1);
      assert.include(again.stderr, REFUSAL);

      yield* fs.writeFileString(refuse, fleet.home);
      const ran = yield* press;
      assert.strictEqual(ran.exitCode, 0, ran.stderr);
      const starts = yield* readExeRuns(fleet.binDir, "claude");
      assert.deepStrictEqual(
        starts.map(({ cwd }) => cwd),
        [fleet.home, shop, fleet.home, shop, fleet.home, shop],
      );
      assert.strictEqual(starts.at(-1)!.argv.at(-1), PROMPT);
      assert.deepStrictEqual(yield* fleet.answer, STARTED);
      const [, ...settled] = yield* fleet.threads;
      assert.deepStrictEqual(settled, [["resolve", fleet.directory, "t1"]]);
    },
  );

  inTempDir(
    "tries the home folder once where Fleet's agent works there, which reads the reply",
    function* (ctx) {
      const home = yield* ctx.fs.realPath(ctx.dir);
      const fleet = yield* pressed(ctx, {
        holder: { session_cwd: home, session_alive: true },
      });
      yield* ctx.fs.writeFileString(ctx.path.join(fleet.binDir, "refuse"), "");
      const ran = yield* fleet.run("new-session.ts", [fleet.directory, "a1"]);
      assert.strictEqual(ran.exitCode, 0, ran.stderr);
      assert.lengthOf(yield* readExeRuns(fleet.binDir, "claude"), 1);
      const [asked] = yield* fleet.threads;
      assert.include(asked!.join(" "), "Once you've seen to that, reply here");
      assert.notInclude(asked!.join(" "), "start.ts");
    },
  );

  inTempDir(
    "asks the user to see to what refused the session, which launch.ts then starts",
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
      // No agent holds Fleet to read a reply, so the thread says how to start one.
      assert.include(asked!.join(" "), "'fleet' 'start.ts' '--page'");
      assert.include(asked!, "--question");
      assert.deepStrictEqual(more, []);
      assert.deepStrictEqual(yield* fleet.callsAs(SESSION), []);

      yield* ctx.fs.remove(refuse);
      const request = { repo: fleet.home, harness: "claude-code" };
      const launch = (action: string) =>
        fleet.run("launch.ts", [fleet.directory, action], JSON.stringify(request));
      const unknown = yield* launch("a9");
      assert.strictEqual(unknown.exitCode, 1);
      assert.include(unknown.stdout, "a launch request's id");
      const again = yield* launch("a1");
      assert.strictEqual(again.exitCode, 0, again.stderr);
      const starts = yield* readExeRuns(fleet.binDir, "claude");
      const [option, note, ...words] = starts.at(-1)!.argv.slice(1);
      assert.deepStrictEqual(
        [option, ...words],
        ["--append-system-prompt", "--", PROMPT],
      );
      assert.match(note!, /^The user follows[^]*a Leaf page made for it/);
      assert.deepStrictEqual(yield* fleet.answer, STARTED);
      assert.deepStrictEqual((yield* fleet.threads).slice(1), [
        ["resolve", fleet.directory, "t1"],
      ]);
      // It goes on with the page and the task of the start that failed.
      const calls = yield* fleet.calls;
      assert.deepStrictEqual(
        calls
          .filter(([group]) => group === "task")
          .map(([, ...call]) => call.slice(0, 4)),
        [
          ["create", fleet.own, "page", "--title"],
          ["status", fleet.own, "task1", "waiting"],
          ["status", fleet.own, "task1", "running"],
        ],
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
