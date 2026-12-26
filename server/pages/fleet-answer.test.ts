/**
 * Contract tests for `packages/fleet/scripts/answer.ts`:
 * opening a thread on the first answer, updating the row line on later answers,
 * refusing invalid actions/options, and serializing concurrent answers via flock.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import {
  type FleetPageFixture,
  type TempDirCtx,
  makeFleetPage,
  withTempDir,
} from "./fleet-test-support";

const LOG = [
  { id: "a1", kind: "action", verb: "launch", detail: { request: "r1" } },
  { id: "a2", kind: "action", verb: "close", detail: { request: "r2" } },
  { id: "a4", kind: "action", verb: "park", detail: { parked: {} } },
  { id: "a5", kind: "comment", text: "Looks good" },
];

const setupFleet = ({ fs, path, dir }: TempDirCtx) =>
  Effect.gen(function* () {
    const fleet = yield* makeFleetPage(path.join(dir, "fleet"));
    yield* fs.writeFileString(
      path.join(fleet.beside, "events.jsonl"),
      `${LOG.map((ev) => JSON.stringify(ev)).join("\n")}\n`,
    );
    return fleet;
  });

const readAnswers = (fleet: FleetPageFixture) =>
  fleet.readSources.pipe(
    Effect.map(
      (sources) =>
        (
          sources["fleet-answers"] as {
            readonly value: {
              readonly answers: Record<string, Record<string, unknown>>;
            };
          }
        ).value.answers,
    ),
  );

const openedThreads = (fleet: FleetPageFixture) =>
  fleet.calls.pipe(
    Effect.map((calls) =>
      calls
        .filter((call) => call[0] === "thread" && call[1] === "create")
        .map((call) => call.slice(3)),
    ),
  );

describe("packages/fleet/scripts/answer.ts", () => {
  it.live("opens a thread on the first answer and updates words on later answers", () =>
    withTempDir("leaf-fleet-ans-", (ctx) =>
      Effect.gen(function* () {
        const fleet = yield* setupFleet(ctx);
        const answer = (...args: ReadonlyArray<string>) =>
          fleet.run("answer.ts", [fleet.directory, ...args]).pipe(
            Effect.map((result) => {
              assert.strictEqual(result.exitCode, 0, result.stderr);
              return result.stdout;
            }),
          );

        const asks = [
          "--title",
          "Bench flake",
          "--text",
          "Trust ~/work?",
          "--question",
        ];
        const untrusted = "Couldn't start: folder untrusted";
        assert.strictEqual(yield* answer("a1", untrusted, "--failed", ...asks), "t1\n");
        assert.strictEqual(
          yield* answer("a2", "Closed", "--title", "Survey", "--text", "Closed it."),
          "t2\n",
        );
        assert.deepStrictEqual(yield* openedThreads(fleet), [
          asks,
          ["--title", "Survey", "--text", "Closed it."],
        ]);
        const closed = { thread: "t2", line: "Closed", failed: false };
        assert.deepStrictEqual(yield* readAnswers(fleet), {
          r1: { thread: "t1", line: untrusted, failed: true },
          r2: closed,
        });

        const started = "Started · Claude Code in leaf";
        assert.strictEqual(yield* answer("a1", started), "t1\n");
        assert.strictEqual((yield* openedThreads(fleet)).length, 2);
        assert.deepStrictEqual(yield* readAnswers(fleet), {
          r1: { thread: "t1", line: started, failed: false },
          r2: closed,
        });
      }),
    ),
  );

  it.live("refuses answers the row could not show", () =>
    withTempDir("leaf-fleet-ans-", (ctx) =>
      Effect.gen(function* () {
        const fleet = yield* setupFleet(ctx);
        const message = ["--title", "Bench flake", "--text", "Started it."] as const;
        const refused = (...args: ReadonlyArray<string>) =>
          fleet.run("answer.ts", [fleet.directory, ...args]).pipe(
            Effect.map((result) => {
              assert.deepStrictEqual([result.exitCode, result.stdout], [2, ""]);
              return result.stderr;
            }),
          );

        for (const action of ["a3", "a4", "a5"]) {
          assert.include(
            yield* refused(action, "Started", ...message),
            `no request ${action}`,
          );
        }
        assert.include(yield* refused("a1", "Started"), "needs --title and --text");
        assert.include(yield* refused("a1", "Started", "--fail", ...message), "--fail");
        assert.include(yield* refused("a1", ...message), "3 arguments");
        assert.deepStrictEqual(yield* openedThreads(fleet), []);

        const first = yield* fleet.run("answer.ts", [
          fleet.directory,
          "a1",
          "Started",
          ...message,
        ]);
        assert.strictEqual(first.exitCode, 0, first.stderr);
        assert.include(
          yield* refused("a1", "Closed", ...message),
          "thread t1 holds this request's answer",
        );
      }),
    ),
  );

  it.live("serializes concurrent answers so both stand", () =>
    withTempDir("leaf-fleet-ans-", (ctx) =>
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const fleet = yield* setupFleet(ctx);
        yield* ctx.fs.writeFileString(ctx.path.join(fleet.beside, "together"), "");

        const spawnAnswer = (action: string, line: string) =>
          spawner.spawn(
            ChildProcess.make(
              process.execPath,
              fleet.command(
                "answer.ts",
                fleet.directory,
                action,
                line,
                "--title",
                line,
                "--text",
                "Done.",
              ),
              {
                env: fleet.env(),
                extendEnv: true,
                stdin: "ignore",
                stdout: "pipe",
                stderr: "pipe",
              },
            ),
          );

        const [first, second] = [
          yield* spawnAnswer("a1", "Started"),
          yield* spawnAnswer("a2", "Closed"),
        ];
        const codes = yield* Effect.all([first.exitCode, second.exitCode], {
          concurrency: "unbounded",
        });
        assert.deepStrictEqual(codes.map(Number), [0, 0]);
        const stored = yield* readAnswers(fleet);
        assert.deepStrictEqual(
          Object.fromEntries(
            Object.entries(stored).map(([req, held]) => [req, held["line"]]),
          ),
          { r1: "Started", r2: "Closed" },
        );
      }),
    ),
  );
});
