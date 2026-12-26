/**
 * Behavioral and CLI contract tests for `server/agents/thread.ts`.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { runMainCli } from "../commands/cli-test-helpers";
import { activateSource } from "../records/activation";
import { readEvents } from "../records/events";
import { cmdReport } from "../records/reports";
import { answerRef } from "../records/tasks-workflows";
import {
  TEST_PAGE,
  makeTestAgentsLayer,
  makeTestPage,
} from "../records/contract-test-helpers";
import { appendEvent } from "../records/test-helpers";
import { withPageTransaction } from "../records/transaction";
import { listRevisions } from "../source/revisions";
import { Claims } from "./claims";
import { Delivery } from "./delivery";
import { Presence } from "./presence";
import { Sessions } from "./sessions";
import { Thread } from "./thread";

const SESSION_ID = "claude-thread-1";
const SESSION_ENV = {
  CLAUDE_CODE_SESSION_ID: SESSION_ID,
  CLAUDE_PID: String(process.pid),
};

const openThreadPage = (html = TEST_PAGE) =>
  makeTestPage({ prefix: "leaf-thread-", html }).pipe(
    Effect.map((p) => ({
      ...p,
      layer: makeTestAgentsLayer(p.stateHome, SESSION_ENV),
      cli: (...args: ReadonlyArray<string>) =>
        runMainCli(args, { env: { XDG_STATE_HOME: p.stateHome, ...SESSION_ENV } }),
    })),
  );

const claimAndPickup = (
  pageDir: string,
  stateHome: string,
  comments: ReadonlyArray<{ readonly id: string; readonly text: string }>,
) =>
  Effect.gen(function* () {
    const sessions = yield* Sessions;
    const claims = yield* Claims;
    const delivery = yield* Delivery;
    const turnId = "turn-1";
    yield* sessions.ensure(SESSION_ID, { kind: "pid", pid: process.pid });
    yield* sessions.promptTurn(SESSION_ID, turnId);
    const prepared = yield* claims.prepare(
      { name: "claude-code", session: SESSION_ID, agent: "Claude" },
      pageDir,
      pageDir,
    );
    yield* claims.publish(pageDir, prepared);
    const records = yield* withPageTransaction(pageDir, {}, (tx) =>
      Effect.gen(function* () {
        const added = [];
        for (const item of comments) {
          const { record } = yield* tx.appendAdmitted({
            kind: "comment",
            id: item.id,
            author: "user",
            revision: 1,
            text: item.text,
          });
          added.push(record);
        }
        yield* delivery.recordPickup(tx, added, { session: SESSION_ID, turn: turnId });
        return added;
      }),
    );
    return { sessionId: SESSION_ID, turnId, records };
  }).pipe(Effect.provide(makeTestAgentsLayer(stateHome, SESSION_ENV)));

describe("agents/thread", () => {
  it.live(
    "anchors quotes crossing an upgraded verbatim wrapper and allows anchorless comments while source is broken",
    () =>
      Effect.gen(function* () {
        const p = yield* openThreadPage();
        const quote = "jobs/backfill.py:88. Which plan should lead?";
        const quoted = yield* p.cli(
          "thread",
          "create",
          p.pageDir,
          "--quote",
          quote,
          "--text",
          "compare these",
          "--title",
          "Compare",
        );
        assert.strictEqual(quoted.exitCode, 0, quoted.stderr || quoted.stdout);
        const anchor = (
          JSON.parse(quoted.stdout) as { anchor: { quote: string; element: string } }
        ).anchor;
        assert.deepStrictEqual([anchor.quote, anchor.element], [quote, "plan"]);

        yield* p.writeHtml("<main>unfinished");
        const general = yield* p.cli(
          "thread",
          "create",
          p.pageDir,
          "--text",
          "What should change?",
          "--title",
          "General",
        );
        assert.strictEqual(general.exitCode, 0, general.stderr || general.stdout);
        const generalEv = JSON.parse(general.stdout) as Record<string, unknown>;
        assert.strictEqual(generalEv["revision"], 1);
        assert.isUndefined(generalEv["anchor"]);

        const anchored = yield* p.cli(
          "thread",
          "create",
          p.pageDir,
          "--quote",
          "Plan",
          "--text",
          "Change this",
          "--title",
          "Agent thread",
        );
        assert.notStrictEqual(anchored.exitCode, 0);
        const [finding] = (
          JSON.parse(anchored.stdout) as {
            findings: ReadonlyArray<{ code: string; values: Record<string, unknown> }>;
          }
        ).findings;
        assert.deepStrictEqual(
          [finding?.code, finding?.values["operation"]],
          ["invalid-source", "anchor"],
        );
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "refuses `thread reply --done` when current HTML or a JS dependency is invalid, leaving the answer owed",
    () =>
      Effect.gen(function* () {
        for (const invalid of ["html", "dependency"] as const) {
          const p = yield* openThreadPage(
            TEST_PAGE.replace(
              "</head>",
              '<script type="module" src="/page/app.js"></script></head>',
            ),
          );
          yield* p.write("page/app.js", "export const value = 1;");
          const initial = yield* activateSource(p.pageDir).pipe(
            Effect.provide(p.layer),
          );
          assert.deepStrictEqual([initial.error, initial.revision], [null, 1]);

          const { sessionId } = yield* claimAndPickup(p.pageDir, p.stateHome, [
            { id: "c1", text: "update it" },
          ]);
          if (invalid === "html") yield* p.writeHtml("<main>unfinished");
          else yield* p.write("page/app.js", 'import "./missing.js";');

          const before = yield* readEvents(p.pageDir);
          const reply = yield* p.cli(
            "thread",
            "reply",
            "--done",
            answerRef(p.pageDir, "c1", sessionId),
            "--text",
            "Updated.",
          );
          assert.notStrictEqual(reply.exitCode, 0, invalid);
          assert.strictEqual(
            JSON.parse(reply.stdout).findings[0]?.values["operation"],
            "reply",
          );
          assert.deepStrictEqual(yield* readEvents(p.pageDir), before);
          assert.deepStrictEqual(
            listRevisions(yield* readEvents(p.pageDir)),
            listRevisions(before),
          );

          const work = yield* Effect.flatMap(Presence, (pr) =>
            pr.readWork(p.pageDir, before),
          ).pipe(Effect.provide(p.layer));
          assert.isTrue(work.work.answerByInput.has("c1"));
        }
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "selects one of several owed questions by response reference and survives the delivery turn closing",
    () =>
      Effect.gen(function* () {
        const multi = yield* openThreadPage();
        const init1 = yield* activateSource(multi.pageDir).pipe(
          Effect.provide(multi.layer),
        );
        assert.deepStrictEqual([init1.error, init1.revision], [null, 1]);
        const { sessionId } = yield* claimAndPickup(multi.pageDir, multi.stateHome, [
          { id: "c1", text: "question c1" },
          { id: "c2", text: "question c2" },
        ]);
        yield* multi.writeHtml(
          TEST_PAGE.replace("<h2>Plan</h2>", "<h2>Updated plan</h2>"),
        );

        const missingRef = yield* multi.cli(
          "thread",
          "reply",
          "--done",
          "--text",
          "Updated.",
        );
        assert.strictEqual(missingRef.exitCode, 2);
        assert.include(
          JSON.parse(missingRef.stdout).error,
          "Missing required argument: reference_or_page",
        );
        assert.deepStrictEqual(listRevisions(yield* readEvents(multi.pageDir)), [1]);

        const selected = yield* multi.cli(
          "thread",
          "reply",
          "--done",
          answerRef(multi.pageDir, "c2", sessionId),
          "--text",
          "Updated.",
        );
        assert.strictEqual(selected.exitCode, 0, selected.stderr || selected.stdout);
        const multiEvents = yield* readEvents(multi.pageDir);
        assert.deepStrictEqual(listRevisions(multiEvents), [1, 2]);
        const last = multiEvents.at(-1)!;
        assert.deepStrictEqual([last["parent"], last["responds"]], ["c2", "c2"]);

        // Answer reference survives its delivery turn closing.
        const closed = yield* openThreadPage();
        assert.isNull(
          (yield* activateSource(closed.pageDir).pipe(Effect.provide(closed.layer)))
            .error,
        );
        const {
          sessionId: sid,
          turnId,
          records,
        } = yield* claimAndPickup(closed.pageDir, closed.stateHome, [
          { id: "c1", text: "update it" },
        ]);
        yield* Effect.flatMap(Sessions, (s) => s.closeTurn(sid, { turnId })).pipe(
          Effect.provide(closed.layer),
        );
        const answered = yield* closed.cli(
          "thread",
          "reply",
          "--done",
          answerRef(closed.pageDir, "c1", sid),
          "--text",
          "Updated.",
        );
        assert.strictEqual(answered.exitCode, 0, answered.stderr || answered.stdout);
        assert.strictEqual(JSON.parse(answered.stdout).responds, records[0]!.id);
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "admits CLI reply and report writes through the same browser-door schema and event contracts",
    () =>
      Effect.gen(function* () {
        const p = yield* openThreadPage();
        const stamped = yield* p.cli("page", "stamp", p.pageDir, "--text", "v1");
        assert.strictEqual(stamped.exitCode, 0, stamped.stderr || stamped.stdout);
        yield* appendEvent(p.pageDir, {
          kind: "comment",
          id: "c1",
          author: "agent",
          revision: 1,
          text: "?",
        }).pipe(Effect.provide(p.layer));

        const badReply = yield* Effect.flatMap(Thread, (t) =>
          t.postReply(
            p.pageDir,
            { parent: "c1" },
            { text: "Answered.", attempt: "r1" },
          ),
        ).pipe(Effect.flip, Effect.provide(p.layer));
        assert.strictEqual(badReply._tag, "RefusedError");
        if (badReply._tag === "RefusedError") {
          assert.deepStrictEqual(
            [badReply.findings![0]!.code, badReply.findings![0]!.values["field"]],
            ["invalid-event", "/attempt"],
          );
        }

        const unknownWidget = yield* cmdReport(
          p.pageDir,
          "no-such-widget",
          "status",
          [],
        ).pipe(Effect.flip, Effect.provide(p.layer));
        assert.strictEqual(unknownWidget._tag, "RefusedError");
        if (unknownWidget._tag === "RefusedError") {
          assert.deepStrictEqual(unknownWidget.findings![0]!.values, {
            kind: "report",
            widget: "no-such-widget",
            revision: 1,
          });
        }
        assert.deepStrictEqual(
          (yield* readEvents(p.pageDir)).map((e) => e.kind),
          ["version", "comment"],
        );
      }).pipe(Effect.provide(BunServices.layer)),
  );
});
