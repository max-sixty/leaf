/** Contract tests for `packages/fleet/scripts/finish.ts`, which the page's server runs for
 *  each press of the × on a finished session's row. */
import { assert, describe } from "@effect/vitest";
import { Effect } from "effect";
import {
  type TempDirCtx,
  inTempDir,
  makeFleetPage,
  readExeArgvs,
  writeFakeExe,
} from "./fleet-test-helpers";

/** A Fleet page the user pressed the × on (action `a1`) for the session holding `page-1`,
 *  and a `claude` that runs it as the background job `1a2b3c4d`, which it fails to end
 *  where `stuck`. */
const pressed = ({ fs, path, dir }: TempDirCtx, session: string, stuck = false) =>
  Effect.gen(function* () {
    const fleet = yield* makeFleetPage(path.join(dir, "fleet"));
    const binDir = path.join(dir, "bin");
    yield* fs.makeDirectory(binDir);
    const agents = [{ kind: "background", id: "1a2b3c4d", sessionId: "job" }];
    yield* writeFakeExe(
      binDir,
      "claude",
      `if (argv[0] === "agents") console.log(${JSON.stringify(JSON.stringify(agents))});
else if (${stuck}) { console.error("no daemon"); process.exit(1); }`,
    );
    yield* fleet.serve(fleet.port, {
      page_key: "page-1",
      harness: "claude-code",
      claim_session: session,
      session_alive: true,
    });
    const detail = { request: "r1", page_key: "page-1", title: "Fit the baffles" };
    const finish = { id: "a1", kind: "action", verb: "finish", detail };
    yield* fs.writeFileString(
      path.join(fleet.beside, "events.jsonl"),
      `${JSON.stringify(finish)}\n`,
    );
    const ran = yield* fleet.run("finish.ts", [fleet.directory, "a1"], {
      env: { HOME: dir, PATH: `${binDir}:/usr/bin:/bin` },
    });
    assert.strictEqual(ran.exitCode, 0, ran.stderr);
    const sources = yield* fleet.readSources;
    const { value } = sources["fleet-answers"] as {
      readonly value: { readonly answers: Record<string, unknown> };
    };
    const calls = yield* fleet.calls;
    return {
      answer: value.answers["r1"],
      ended: calls.filter(([group]) => group === "session"),
      threads: calls.flatMap(([group, ...call]) => (group === "thread" ? [call] : [])),
      claude: yield* readExeArgvs(binDir, "claude"),
    };
  });

describe("packages/fleet/scripts/finish.ts", () => {
  inTempDir(
    "ends the session and keeps how to reopen it in a resolved thread",
    function* (ctx) {
      const { answer, ended, threads, claude } = yield* pressed(ctx, "job");
      assert.deepStrictEqual(claude.at(-1), ["rm", "1a2b3c4d"]);
      assert.deepStrictEqual(ended, [["session", "end", "job"]]);
      assert.deepStrictEqual(answer, { thread: "t1", line: "Ended", failed: false });
      const [said, resolved] = threads;
      assert.include(said!, "End Fit the baffles");
      assert.include(said!.join(" "), "claude --resume job");
      assert.notInclude(said!, "--question");
      assert.deepStrictEqual([resolved![0], resolved!.at(-1)], ["resolve", "t1"]);
    },
  );

  inTempDir(
    "asks the user to see to what kept the session from ending",
    function* (ctx) {
      const { answer, ended, threads } = yield* pressed(ctx, "job", true);
      assert.deepStrictEqual(ended, []);
      assert.deepStrictEqual(answer, {
        thread: "t1",
        line: "Couldn’t end",
        failed: true,
      });
      assert.strictEqual(threads.length, 1);
      assert.include(threads[0]!.join(" "), "no daemon");
      assert.include(threads[0]!, "--question");
    },
  );

  inTempDir("leaves the session that runs Fleet going", function* (ctx) {
    const { answer, claude } = yield* pressed(ctx, "holder");
    assert.include(answer, { failed: true });
    assert.deepStrictEqual(claude, []);
  });
});
