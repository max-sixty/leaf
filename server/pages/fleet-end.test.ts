/** What a press of ×, End session or Reopen does, through `packages/fleet/scripts/end.ts`. */
import { assert, describe } from "@effect/vitest";
import { Effect } from "effect";
import {
  inTempDir,
  makeFleetPage,
  readExeArgvs,
  writeFakeExe,
} from "./fleet-test-helpers";

describe("an `end` action of a Fleet page", () => {
  inTempDir(
    "ends or reopens the session at once, and opens a thread only where that fails",
    function* ({ fs, path, dir }) {
      const fleet = yield* makeFleetPage(path.join(dir, "fleet"));
      const binDir = path.join(dir, "bin");
      yield* fs.makeDirectory(binDir);
      const agents = ["works", "stuck"].map((id) => ({
        kind: "background",
        id: `job-${id}`,
        sessionId: id,
      }));
      yield* writeFakeExe(
        binDir,
        "claude",
        `if (argv[0] === "agents") console.log(${JSON.stringify(JSON.stringify(agents))});
if (argv[1] === "job-stuck") { console.error("no such job"); process.exit(1); }`,
      );
      const session = (id: string, session_alive: boolean) => ({
        page_key: `page-${id}`,
        claim_session: id,
        harness: "claude-code",
        session_alive,
        // Claude Code deleted the worktree with the job.
        session_cwd: path.join(dir, ".claude/worktrees", id),
      });
      yield* fleet.serve(
        fleet.port,
        session("works", true),
        session("stuck", true),
        session("gone", false),
      );
      const press = Effect.fnUntraced(function* (id: string, reopen?: true) {
        const detail = { request: id, session: id, title: id, reopen };
        yield* fs.writeFileString(
          path.join(fleet.beside, "events.jsonl"),
          `${JSON.stringify({ kind: "action", id: "a1", verb: "end", detail })}\n`,
        );
        const ran = yield* fleet.run("end.ts", [fleet.directory, "a1"], {
          env: { PATH: `${binDir}:/usr/bin:/bin` },
        });
        assert.strictEqual(ran.exitCode, 0, ran.stderr);
        const sources = (yield* fleet.readSources) as Record<string, any>;
        return sources["fleet-answers"].value.answers[id];
      });

      // Codex can take until its turn ends, as this listing does for good.
      assert.deepStrictEqual(yield* press("works"), {
        line: "Asked it to end",
        failed: false,
      });
      assert.deepStrictEqual(yield* press("gone"), { failed: false });
      assert.deepStrictEqual(yield* press("gone", true), { failed: false });
      const threads = fleet.calls.pipe(
        Effect.map((calls) => calls.filter(([group]) => group === "thread")),
      );
      assert.deepStrictEqual(yield* threads, []);
      assert.deepStrictEqual(yield* press("stuck"), {
        thread: "t1",
        line: "Couldn’t end it",
        failed: true,
      });
      assert.include((yield* threads)[0]!.join(" "), "no such job");

      const acts = (yield* readExeArgvs(binDir, "claude")).filter(
        ([verb]) => verb !== "agents",
      );
      assert.deepStrictEqual(acts, [
        ["rm", "job-works"],
        ["--bg", "--resume", "gone"],
        ["rm", "job-stuck"],
        ["stop", "job-stuck"],
      ]);
    },
  );
});
