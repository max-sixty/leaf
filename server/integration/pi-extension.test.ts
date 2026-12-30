/**
 * Pi as a harness: the TUI extension (`hooks/pi.ts`) carrying page input across
 * idle watches, mid-run cancellation, `/reload`, dead server revival, turn-end
 * delivery, and Escape hand-over (`tests/pi_driver.mjs` against real `bin/leaf`).
 *
 * @module-tag integration
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  type Cause,
  Effect,
  FileSystem,
  Layer,
  Path,
  Queue,
  Ref,
  Schedule,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { inlineDelivery } from "../agents/delivery";
import { runLeaf, serverPidsFor } from "../agents/journeys-test-helpers";
import { Sessions } from "../agents/sessions";
import { eventually, makeAgentTestLayer } from "../agents/test-helpers";
import { SCRUBBED_ENV } from "../platform/launcher-test-helpers";
import { Leases } from "../platform/leases";
import { readEvents } from "../records/events";
import { appendRawRecord } from "../records/test-helpers";
import { canonicalPath, pluginRoot } from "../storage/files";
import { StateHome } from "../storage/state-home";

type Words = Readonly<Record<string, any>>;

const PAGE_HTML =
  '<!doctype html><html lang="en"><head><title>Pi test</title></head>' +
  '<body><main class="layout-column"><h1 id="t">Pi</h1><p id="p">Words.</p></main></body></html>\n';

const inlined = (context: string): Words => {
  const parsed = inlineDelivery(context);
  assert.isDefined(parsed, `missing inline delivery JSON in:\n${context}`);
  return parsed![0] as Words;
};

/** One driven Pi process, its isolated state home, and a claimed served page. */
const startPiSession = Effect.fn("test.startPiSession")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const root = yield* pluginRoot();
  const dir = yield* canonicalPath(
    yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pi-ext-" }),
  );
  const stateHome = pathService.join(dir, "state");
  const configHome = pathService.join(dir, "config");
  const pageDir = pathService.join(dir, "page");
  const session = "pi-s1";

  const stdin = yield* Queue.unbounded<string, Cause.Done>();
  const answers = yield* Queue.unbounded<Words>();
  const sent = yield* Queue.unbounded<Words>();
  const closedWatchesRef = yield* Ref.make(0);

  const driver = pathService.join(root, "tests", "pi_driver.mjs");
  const child = yield* spawner.spawn(
    ChildProcess.make("node", [driver, session, "tui"], {
      cwd: root,
      env: {
        ...SCRUBBED_ENV,
        XDG_STATE_HOME: stateHome,
        XDG_CONFIG_HOME: configHome,
        LEAF_RENDER_PASS: "off",
      },
      extendEnv: true,
      stdin: Stream.fromQueue(stdin).pipe(Stream.encodeText),
      stderr: "inherit",
    }),
  );

  yield* child.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.filter((line) => line.trim().length > 0),
    Stream.map((line) => JSON.parse(line) as Words),
    Stream.runForEach((record) => {
      if (record["type"] === "leaf_watch_closed") {
        return record["code"] === 0
          ? Ref.update(closedWatchesRef, (n) => n + 1)
          : Effect.void;
      }
      if ("sent" in record) return Queue.offer(sent, record);
      if ("completed" in record) return Effect.void;
      return Queue.offer(answers, record);
    }),
    Effect.forkScoped,
  );

  const nextAnswer = Queue.take(answers).pipe(Effect.timeout("120 seconds"));
  const { pid } = yield* nextAnswer;
  const env: Record<string, string | undefined> = {
    XDG_STATE_HOME: stateHome,
    XDG_CONFIG_HOME: configHome,
    PI_SESSION_ID: session,
    LEAF_PI_PID: String(pid),
    LEAF_RENDER_PASS: "off",
  };
  const context = yield* Layer.build(
    makeAgentTestLayer({
      XDG_STATE_HOME: stateHome,
      XDG_CONFIG_HOME: configHome,
      PI_SESSION_ID: session,
      LEAF_PI_PID: String(pid),
    }),
  );

  const leafJson = Effect.fnUntraced(function* (...args: ReadonlyArray<string>) {
    const ran = yield* runLeaf(args, { env });
    assert.strictEqual(ran.exitCode, 0, ran.stderr || ran.stdout);
    return JSON.parse(ran.stdout) as Words;
  });

  const send = Effect.fnUntraced(function* (payload: Words) {
    yield* Queue.offer(stdin, `${JSON.stringify(payload)}\n`);
    return yield* nextAnswer;
  });

  const emit = Effect.fnUntraced(function* (
    event: string,
    options?: {
      readonly idle?: boolean;
      readonly reason?: string;
      readonly aborted?: boolean;
      readonly message?: Words;
    },
  ) {
    const answer = yield* send({
      emit: event,
      idle: options?.idle ?? false,
      reason: options?.reason ?? "",
      aborted: options?.aborted ?? false,
      message: options?.message ?? null,
    });
    assert.strictEqual(answer["event"], event, JSON.stringify(answer));
    return answer["result"];
  });

  const message = () => Queue.take(sent).pipe(Effect.timeout("120 seconds"));

  const delivered = Effect.fnUntraced(function* (untilId: string) {
    while (true) {
      yield* message();
      yield* emit("agent_start");
      const continued = yield* emit("turn_end");
      assert.isObject(continued);
      assert.strictEqual(continued.entries.length, 1);
      const delivery = inlined(continued.entries[0].content);
      assert.strictEqual(delivery["batches"].length, 1);
      const ids = (delivery["batches"][0].events as ReadonlyArray<Words>).map(
        (ev) => ev["id"] as string,
      );
      if (ids.includes(untilId)) return ids;
    }
  });

  let ended = false;
  const quit = Effect.fnUntraced(function* () {
    if (ended) return;
    ended = true;
    yield* emit("session_shutdown", { idle: true, reason: "quit" });
  });

  const reload = Effect.fnUntraced(function* () {
    yield* emit("session_shutdown", { idle: true, reason: "reload" });
    assert.deepStrictEqual(yield* send({ load: true }), { loaded: true });
    yield* emit("session_start", { idle: true, reason: "reload" });
    yield* watching;
  });

  yield* leafJson("page", "init", "--no-packages", pageDir);
  yield* fs.writeFileString(pathService.join(pageDir, "index.html"), PAGE_HTML);
  yield* leafJson("page", "publish", pageDir, "--text", "first");
  yield* leafJson("page", "claim", pageDir);
  yield* leafJson("server", "start", pageDir);
  /** A comment made before the watch starts would wait out its grace for the last turn. */
  const watching = Effect.gen(function* () {
    const path = (yield* StateHome).sessionLeasePath(session, "wait");
    const leases = yield* Leases;
    yield* eventually(
      leases
        .leaseSpeaksHere(path)
        .pipe(Effect.map((live) => (live ? true : undefined))),
    );
  }).pipe(Effect.provide(context));
  yield* emit("session_start", { idle: true, reason: "startup" });
  yield* watching;

  yield* Effect.addFinalizer(() =>
    quit().pipe(
      Effect.andThen(Queue.end(stdin)),
      Effect.andThen(child.exitCode),
      Effect.ensuring(
        runLeaf(["server", "stop", pageDir], { env }).pipe(Effect.ignore),
      ),
      Effect.ignore,
    ),
  );

  const pageState = () => leafJson("page", "state", pageDir);
  const listedPage = () =>
    leafJson("page", "list").pipe(
      Effect.map((listed) => {
        const matches = (listed["pages"] as ReadonlyArray<Words>).filter(
          (item) => item["page"] === pageDir,
        );
        assert.strictEqual(matches.length, 1, JSON.stringify(listed));
        return matches[0]!;
      }),
    );
  const addComment = (text: string) =>
    appendRawRecord(pageDir, {
      kind: "comment",
      author: "user",
      attention: true,
      revision: 1,
      text,
    }).pipe(Effect.provide(context));
  const lifecycle = () =>
    Sessions.use((sessions) => sessions.readLifecycle(session)).pipe(
      Effect.provide(context),
    );

  return {
    addComment,
    closedWatches: Ref.get(closedWatchesRef),
    delivered,
    emit,
    lifecycle,
    listedPage,
    message,
    pageDir,
    pageState,
    pid: Number(pid),
    quit,
    reload,
  };
});

describe.concurrent("integration/pi-extension", () => {
  for (const [role, cancelled] of [
    ["custom", false],
    ["user", true],
  ] as const) {
    it.live(
      `carries a comment into a new run (role=${role}, cancelled=${String(cancelled)})`,
      () =>
        Effect.gen(function* () {
          const pi = yield* startPiSession();
          const listed = yield* pi.listedPage();
          assert.deepStrictEqual(
            [listed["harness"], listed["claim_session"]],
            ["pi", "pi-s1"],
          );
          assert.strictEqual((yield* pi.pageState())["agent"], "Pi");
          const turnRecord = yield* pi.lifecycle();
          assert.isNotNull(turnRecord);
          assert.strictEqual(turnRecord!.owner.kind, "pid");
          if (turnRecord!.owner.kind === "pid") {
            assert.strictEqual(turnRecord!.owner.pid, pi.pid);
          }

          // Idle run with nothing pending settles cleanly without extra context.
          assert.isNull(yield* pi.emit("before_agent_start"));
          yield* pi.emit("agent_start");
          assert.isNull(yield* pi.emit("agent_before_settle"));
          yield* pi.emit("agent_settled", { idle: true });
          const closedTurn = (yield* pi.pageState())["turn"];

          const comment = yield* pi.addComment("hi");
          const sent = yield* pi.message();
          assert.deepStrictEqual(sent["options"], {
            triggerTurn: true,
            deliverAs: "steer",
          });
          assert.strictEqual((yield* pi.pageState())["user_unacknowledged"], 1);
          assert.isFalse(
            (yield* readEvents(pi.pageDir)).some((ev) => ev.kind === "delivery"),
          );
          assert.isNull(yield* pi.emit("before_agent_start"));
          assert.strictEqual((yield* pi.pageState())["user_unacknowledged"], 1);

          yield* pi.emit("agent_start");
          const active = yield* pi.pageState();
          assert.notStrictEqual(active["turn"], closedTurn);
          assert.isNull(active["turn_closed"]);
          assert.strictEqual(active["user_unacknowledged"], 1);

          if (cancelled) {
            assert.isNull(
              yield* pi.emit("message_end", {
                message: {
                  role: "user",
                  content: [{ type: "text", text: "cancelled" }],
                  timestamp: 0,
                },
                aborted: true,
              }),
            );
            assert.isNull(yield* pi.emit("turn_end", { aborted: true }));
            assert.strictEqual((yield* pi.pageState())["user_unacknowledged"], 1);
            yield* pi.emit("agent_settled", { idle: true });
            yield* pi.message();
            assert.strictEqual((yield* pi.pageState())["user_unacknowledged"], 1);
            yield* pi.emit("agent_start");
          }

          assert.isNull(
            yield* pi.emit("message_end", {
              message: { role: "assistant", content: [] },
            }),
          );
          assert.isNull(
            yield* pi.emit("message_end", {
              message: { role: "custom", customType: "other", content: "other" },
            }),
          );
          assert.strictEqual((yield* pi.pageState())["user_unacknowledged"], 1);

          const incoming: Words =
            role === "custom"
              ? {
                  role: "custom",
                  customType: "leaf",
                  content: "Leaf: input",
                  display: true,
                  timestamp: 0,
                }
              : {
                  role: "user",
                  content: [
                    { type: "text", text: "user prompt" },
                    { type: "image", mimeType: "image/png", data: "image" },
                  ],
                  timestamp: 0,
                };
          const accepted = (yield* pi.emit("message_end", { message: incoming }))
            .message as Words;
          assert.strictEqual(accepted["role"], incoming["role"]);
          assert.deepStrictEqual(
            accepted["content"].slice(0, -1),
            role === "custom"
              ? [{ type: "text", text: incoming["content"] }]
              : incoming["content"],
          );
          const delivery = inlined(accepted["content"].at(-1).text);
          assert.isNull(yield* pi.emit("turn_end"));
          assert.isNull(delivery["acknowledge"]);
          assert.strictEqual(delivery["batches"].length, 1);
          assert.deepStrictEqual(
            (delivery["batches"][0].events as ReadonlyArray<Words>).map(
              (ev) => ev["id"],
            ),
            [comment.id],
          );
          assert.strictEqual((yield* pi.pageState())["user_unacknowledged"], 0);
          const workflows = (yield* pi.pageState())[
            "workflows"
          ] as ReadonlyArray<Words>;
          assert.strictEqual(workflows.length, 1);
          assert.deepStrictEqual(
            [workflows[0]!["state"], workflows[0]!["delivered"]],
            ["waiting", true],
          );

          yield* pi.quit();
          assert.strictEqual((yield* pi.pageState())["session_alive"], false);
        }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    );
  }

  it.live("picks up input arriving during a run only once Pi takes it", () =>
    Effect.gen(function* () {
      const pi = yield* startPiSession();
      yield* pi.emit("before_agent_start");
      yield* pi.emit("agent_start");
      const closedBefore = yield* pi.closedWatches;
      const comment = yield* pi.addComment("during a tool");

      yield* eventually(
        pi.closedWatches.pipe(
          Effect.map((count) => (count > closedBefore ? true : undefined)),
        ),
      );

      const seen = () =>
        pi.pageState().pipe(
          Effect.map((st) => {
            const workflows = st["workflows"] as ReadonlyArray<Words>;
            assert.strictEqual(workflows.length, 1);
            return Boolean(workflows[0]!["delivered"]);
          }),
        );

      const interruptedTurn = (yield* pi.pageState())["turn"];
      assert.isFalse(yield* seen());
      assert.isNull(yield* pi.emit("turn_end", { aborted: true }));
      assert.isFalse(yield* seen());
      assert.strictEqual((yield* pi.pageState())["turn"], interruptedTurn);
      yield* pi.emit("agent_settled", { idle: true });
      assert.deepStrictEqual(yield* pi.delivered(comment.id), [comment.id]);
      assert.notStrictEqual((yield* pi.pageState())["turn"], interruptedTurn);
      assert.isTrue(yield* seen());
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("keeps the Pi session and its watch across /reload", () =>
    Effect.gen(function* () {
      const pi = yield* startPiSession();
      yield* pi.reload();
      assert.strictEqual((yield* pi.pageState())["session_alive"], true);
      const comment = yield* pi.addComment("after reload");
      assert.deepStrictEqual(yield* pi.delivered(comment.id), [comment.id]);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("restarts a dead session server under the same Pi claim", () =>
    Effect.gen(function* () {
      const pi = yield* startPiSession();
      const died = (yield* pi.pageState())["server"]["server_id"] as string;
      const pids = yield* serverPidsFor(pi.pageDir);
      assert.isAbove(pids.length, 0);
      for (const pid of pids) {
        process.kill(pid, "SIGTERM");
      }
      yield* eventually(
        pi
          .pageState()
          .pipe(
            Effect.map((st) =>
              st["server"] && st["server"]["server_id"] !== died
                ? st["server"]
                : undefined,
            ),
          ),
      );
      const listed = yield* pi.listedPage();
      assert.deepStrictEqual(
        [listed["harness"], listed["claim_session"]],
        ["pi", "pi-s1"],
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("waits for a new run when input arrives as a TUI run ends", () =>
    Effect.gen(function* () {
      const pi = yield* startPiSession();
      yield* pi.emit("before_agent_start");
      yield* pi.emit("agent_start");
      const comment = yield* pi.addComment("one more");
      assert.isNull(yield* pi.emit("agent_before_settle"));
      yield* pi.emit("agent_settled", { idle: true });
      assert.include(yield* pi.delivered(comment.id), comment.id);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("leaves input handed to an escaped run for the next prompt", () =>
    Effect.gen(function* () {
      const pi = yield* startPiSession();
      yield* pi.emit("before_agent_start");
      yield* pi.emit("agent_start");
      const comment = yield* pi.addComment("handed over");

      const handed = yield* pi.emit("turn_end").pipe(
        Effect.filterOrFail((result) => Boolean(result)),
        Effect.retry(Schedule.spaced("25 millis")),
        Effect.timeout("120 seconds"),
      );
      assert.strictEqual(handed.continue, true);
      assert.strictEqual(handed.entries.length, 1);
      const delivery = inlined(handed.entries[0].content);
      assert.strictEqual(delivery["batches"].length, 1);
      const batch = delivery["batches"][0];
      assert.deepStrictEqual(
        (batch.events as ReadonlyArray<Words>).map((ev) => ev["id"]),
        [comment.id],
      );
      const ref = batch.events[0].answer.ref as string;
      yield* pi.emit("agent_settled", { idle: true });

      yield* eventually(
        pi
          .pageState()
          .pipe(
            Effect.map((st) => (st["turn_closed"] ? st["turn_closed"] : undefined)),
          ),
      );

      assert.isNull(yield* pi.emit("before_agent_start", { idle: true }));
      yield* pi.emit("agent_start");
      const continued = yield* pi.emit("turn_end");
      assert.strictEqual(continued.entries.length, 1);
      assert.include(continued.entries[0].content, `\`leaf thread reply ${ref}\``);

      const pickups = (yield* readEvents(pi.pageDir)).filter(
        (ev) => ev.kind === "delivery",
      );
      const lastPickup = pickups.at(-1)!;
      assert.deepStrictEqual(
        [lastPickup.kind, lastPickup["events"], lastPickup["turn"]],
        ["delivery", [comment.id], (yield* pi.pageState())["turn"]],
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
