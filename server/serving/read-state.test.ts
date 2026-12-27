/**
 * User read-acknowledgement across the real `/api/event` door, page state
 * projection, and closed-turn wake gating.
 */
import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Layer } from "effect";
import { Claims } from "../agents/claims";
import { Harnesses } from "../agents/harnesses/index";
import { Sessions } from "../agents/sessions";
import { Thread } from "../agents/thread";
import { Wake } from "../agents/wake";
import { runMainCli } from "../commands/cli-test-helpers";
import { readEvents, unacknowledged } from "../records/events";
import { withPageTransaction } from "../records/transaction";
import { acceptEvent } from "./event-endpoint";
import { WakeNotifier } from "./services";
import {
  activatedPage,
  agentsLayer,
  inDirectory,
  servePage,
  servingLayer,
  type TestEnv,
} from "./serving-test-helpers";

const session = "reading";
const inSession = (env: TestEnv) => ({
  ...env,
  CLAUDE_CODE_SESSION_ID: session,
  CLAUDE_PID: String(process.pid),
});
const agentServing = (env: TestEnv) => servingLayer(inSession(env));

const stampedPage = Effect.fn("test.stampedPage")(function* (dir: string) {
  const pageDir = yield* activatedPage(dir);
  yield* withPageTransaction(pageDir, {}, (tx) =>
    tx.appendAdmitted({
      kind: "version",
      author: "agent",
      revision: 1,
      version: 1,
      text: "First version",
    }),
  );
  return pageDir;
});

/** A stamped page served to its user, whose acts answer with the page's state. */
const readPage = Effect.fn("test.readPage")(function* (dir: string) {
  const pageDir = yield* stampedPage(dir);
  const { post } = yield* servePage(pageDir);
  const act = (event: Record<string, unknown>) =>
    post("api/event", event).pipe(
      Effect.map(([status, { state }]) => {
        assert.strictEqual(status, 200);
        const [view] = Object.values<any>(state.browser.views);
        /** What the user hasn't read of the thread `root` opens. */
        const unread = (root: string) =>
          view.thread.threads.find(({ id }: { id: string }) => id === root).unread;
        return { state, unread };
      }),
    );
  const read = (message: string, version: string) =>
    act({ kind: "read", messages: [{ message, version }] });
  return { act, pageDir, post, read, thread: yield* Thread };
});

describe("server/serving read acknowledgement", () => {
  it.live("acknowledges only the named content version without agent work", () =>
    inDirectory(agentServing, (dir) =>
      Effect.gen(function* () {
        const { pageDir, read, thread } = yield* readPage(dir);
        const { id } = yield* thread.cmdComment(pageDir, "First answer.");
        const first = yield* read(id, id);
        assert.deepStrictEqual(first.unread(id), {});
        assert.strictEqual(first.state.user_unacknowledged, 0);
        assert.deepStrictEqual(unacknowledged(yield* readEvents(pageDir), 0), []);

        const [edit] = yield* thread.cmdEdit(pageDir, id, "Revised answer.");
        // A delayed older acknowledgement remains valid and leaves the edit unread.
        assert.deepStrictEqual((yield* read(id, id)).unread(id), { [id]: edit!.id });
        assert.deepStrictEqual((yield* read(id, edit!.id)).unread(id), {});
      }),
    ),
  );

  it.live("what the user does in a thread acknowledges what it said", () =>
    inDirectory(agentServing, (dir, env) =>
      Effect.gen(function* () {
        const { act, pageDir, read, thread } = yield* readPage(dir);
        const lastId = readEvents(pageDir).pipe(Effect.map((all) => all.at(-1)!.id));
        const reply = Effect.fnUntraced(function* (text: string) {
          const responds = yield* lastId;
          return (yield* thread.postReply(pageDir, { responds }, { text })).id;
        });
        /** What page state tells the agent the user hasn't read. */
        const agentSees = Effect.fnUntraced(function* () {
          const args = ["page", "state", pageDir, "--all"];
          const { exitCode, stderr, stdout } = yield* runMainCli(args, { env });
          assert.strictEqual(exitCode, 0, stderr);
          return JSON.parse(stdout).threads[0].unread;
        });

        const { id: root } = yield* thread.cmdComment(
          pageDir,
          'Which should go first?\n\n<lf-group id="order-decision" label="Which first?">\n' +
            '<h3 id="order-decision-h">Which first?</h3><lf-options id="order">' +
            '<lf-option id="mounts">Mounts</lf-option>' +
            '<lf-option id="camera">Camera</lf-option></lf-options></lf-group>',
        );
        const chosen = yield* act({
          kind: "action",
          revision: 1,
          widget: "order",
          verb: "choose",
          detail: { value: ["mounts"] },
          answered: true,
        });
        assert.deepStrictEqual(chosen.unread(root), {});

        const parent = yield* reply("Mounts first, then.");
        assert.deepStrictEqual(yield* agentSees(), [parent]);
        const thanks = { kind: "reply", parent, revision: 1, text: "Thanks." };
        assert.deepStrictEqual((yield* act(thanks)).unread(root), {});

        const later = yield* reply("Done.");
        const resolve = { kind: "resolve", thread: root };
        assert.deepStrictEqual((yield* act(resolve)).unread(root), {});
        // A move the user takes back is no evidence either.
        const undone = yield* act({ kind: "undo", undoes: yield* lastId });
        assert.deepStrictEqual(undone.unread(root), { [later]: later });
        assert.deepStrictEqual((yield* act(resolve)).unread(root), {});

        const [edit] = yield* thread.cmdEdit(pageDir, later, "Done, and tested.");
        assert.deepStrictEqual(yield* agentSees(), [later]);
        yield* read(later, edit!.id);
        assert.deepStrictEqual(yield* agentSees(), []);
      }),
    ),
  );

  it.live("refuses unknown or wrong message versions without appending", () =>
    inDirectory(agentServing, (dir) =>
      Effect.gen(function* () {
        const { pageDir, post, thread } = yield* readPage(dir);
        const first = yield* thread.cmdComment(pageDir, "First answer.");
        const second = yield* thread.cmdComment(pageDir, "Second answer.");
        for (const pair of [
          { message: "missing", version: first.id },
          { message: first.id, version: second.id },
        ]) {
          const event = { kind: "read", messages: [pair] };
          const [status, { findings }] = yield* post("api/event", event);
          assert.strictEqual(status, 400);
          assert.deepStrictEqual(findings[0].values, { kind: "read", ...pair });
        }
        const events = yield* readEvents(pageDir);
        assert.isFalse(events.some(({ kind }) => kind === "read"));
      }),
    ),
  );

  it.live("read does not nudge a closed agent turn, while a comment does", () => {
    const nudges: Array<string> = [];
    const heardHarnesses = Layer.effect(
      Harnesses,
      Effect.map(Harnesses, (harnesses) =>
        Harnesses.of({
          ...harnesses,
          nudge: (_harness, line) =>
            Effect.sync(() => {
              nudges.push(line());
              return true;
            }),
        }),
      ),
    );
    const heardWake = WakeNotifier.liveLayer.pipe(
      Layer.provide(Layer.fresh(Wake.layer)),
      Layer.provide(heardHarnesses),
    );
    return inDirectory(
      (env) => heardWake.pipe(Layer.provideMerge(agentsLayer(inSession(env)))),
      (dir) =>
        Effect.gen(function* () {
          const pageDir = yield* stampedPage(dir);
          const claims = yield* Claims;
          const sessions = yield* Sessions;
          const message = yield* (yield* Thread).cmdComment(
            pageDir,
            "An answer to read.",
          );
          const { generation } = yield* sessions.ensure(session, {
            kind: "pid",
            pid: process.pid,
          });
          yield* sessions.promptTurn(session, "closed-turn");
          yield* sessions.closeTurn(session, { turnId: "closed-turn" });
          yield* sessions.recordHookSeen(session);
          yield* claims.publish(pageDir, {
            page: pageDir,
            ts: yield* DateTime.now,
            id: session,
            generation,
            acquisition: "acq",
            harness: "claude-code",
            agent: "Claude",
            cwd: dir,
          });

          const [read] = yield* acceptEvent(pageDir, {
            kind: "read",
            messages: [{ message: message.id, version: message.id }],
          });
          assert.strictEqual(read, 200);
          assert.deepStrictEqual(nudges, []);

          const text = "Please continue.";
          const [said] = yield* acceptEvent(pageDir, {
            kind: "comment",
            revision: 1,
            text,
          });
          assert.strictEqual(said, 200);
          assert.deepStrictEqual(nudges, [
            `leaf wake: ${pageDir} has new input, which arrives with this ` +
              `message. The user wrote \u201c${text}\u201d`,
          ]);
        }),
    );
  });
});
