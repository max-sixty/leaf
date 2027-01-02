/**
 * Thread title contracts (complementing `inference.test.ts` and
 * `serving-units.test.ts`).
 */
import { BunServices } from "@effect/platform-bun";
import { assert, it } from "@effect/vitest";
import {
  Clock,
  ConfigProvider,
  Deferred,
  Duration,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Path,
  Queue,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";
import { cmdInit } from "../pages/vendoring";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { providing } from "../platform/util";
import { activateSource } from "../records/activation";
import { readEvents } from "../records/events";
import { readObservations } from "../records/observations";
import { cmdStamp } from "../records/stamping";
import { appendComment, appendEvent } from "../records/test-helpers";
import { acceptEvent } from "../serving/event-endpoint";
import { WakeNotifier } from "../serving/services";
import { RevisionCache } from "../source/revisions";
import { pluginRoot } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { startMockUnixAppServer } from "./app-server-test-helpers";
import { Completions } from "./completions";
import type { HarnessName } from "./harnesses/types";
import {
  answering,
  CLAUDE_CODE_MAX_TOKENS,
  CLAUDE_CODE_MODEL,
  CODEX_CONFIG,
  CODEX_EFFORT,
  CODEX_MODEL,
  CODEX_SERVER_ARGUMENTS,
  INFERENCE_TIMEOUT,
  Inference,
  RateLimitedError,
} from "./inference/index";
import { LiveAgentsLayer } from "./live-layer";
import { Sessions } from "./sessions";
import {
  claimPage,
  eventually,
  type Obj,
  type TestEnv,
  waitForTestClockSleep,
  withEnv,
  Workspace,
  workspaceLayer,
} from "./test-helpers";
import { Thread } from "./thread";
import { TITLE_INSTRUCTIONS, TITLE_OUTPUT_SCHEMA, ThreadTitles } from "./thread-titles";

const UNAVAILABLE = {
  message:
    "The 'gpt-6-luna' model is not supported when using Codex with a ChatGPT account.",
  codexErrorInfo: "other",
};
const HTML =
  "<!doctype html><html><head><title>t</title></head><body><section id='daily'><p>Export runs nightly</p></section><ul><li id='energy'>Energy demand failed</li></ul><h2>Wind</h2><div><p id='bare'><img src='data:,' alt=''></p></div></body></html>";

const makeLayer = (env: TestEnv) =>
  WakeNotifier.liveLayer.pipe(
    Layer.provideMerge(LiveAgentsLayer),
    Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))),
    Layer.provideMerge(BunServices.layer),
  );

const ThreadTitlesWorkspaceLayer = workspaceLayer((ws) => makeLayer(ws.env), {
  prefix: "leaf-tt-",
});

/** Answer each completion record `sid` publishes via the real file-backed `Completions` service. */
const respondCompletions = (sid: string, reply: Readonly<Obj>) =>
  Effect.gen(function* () {
    const completions = yield* Completions;
    const asked: Array<Readonly<Obj>> = [];
    yield* Effect.forkScoped(
      Effect.forever(
        Effect.gen(function* () {
          const item = yield* eventually(
            completions.listed(sid).pipe(Effect.map((items) => items[0])),
          );
          asked.push(item);
          yield* completions.replied(sid, { basis: item["basis"], ...reply });
        }),
      ),
    );
    return { asked };
  });

const titleEvents = (page: string) =>
  readEvents(page).pipe(
    Effect.map((es) => es.filter((e) => e.kind === "thread_title")),
  );
const titleObs = (page: string) =>
  readObservations(page).pipe(
    Effect.map((rs) =>
      rs.filter(
        (r) => r["source"] === "server" && String(r["type"]).startsWith("thread_title"),
      ),
    ),
  );

const startTitleAppServer = (socketPath: string, answer: string | null) => {
  const received: Array<Obj> = [];
  return startMockUnixAppServer(socketPath, (m, { send }) => {
    received.push(m);
    const meth = m["method"];
    if (meth === "initialize") send({ id: m["id"], result: {} });
    else if (meth === "config/read")
      send({
        id: m["id"],
        result: { config: { mcp_servers: { docs: { enabled: true } } } },
      });
    else if (meth === "thread/start")
      send({ id: m["id"], result: { thread: { id: "t1" } } });
    else if (meth === "turn/start") {
      send({ id: m["id"], result: { turn: { id: "t" } } });
      if (answer === null) {
        send({
          method: "turn/completed",
          params: {
            threadId: "t1",
            turn: { id: "t", items: [], status: "failed", error: UNAVAILABLE },
          },
        });
      } else {
        send({
          method: "item/completed",
          params: {
            threadId: "t1",
            turnId: "t",
            item: { id: "i", type: "agentMessage", text: answer },
          },
        });
        send({
          method: "turn/completed",
          params: {
            threadId: "t1",
            turn: { id: "t", items: [], status: "completed" },
          },
        });
      }
    }
  }).pipe(Effect.map((srv) => ({ endpoint: srv.endpoint, received })));
};

const setupPage = Effect.fnUntraced(function* (
  dir: string,
  id: string,
  harness: HarnessName,
  agent: string,
) {
  const fs = yield* FileSystem.FileSystem;
  yield* cmdInit(dir, { selected: [] });
  yield* fs.writeFileString((yield* Path.Path).join(dir, "index.html"), HTML);
  yield* activateSource(dir);
  return yield* claimPage(dir, id, harness, agent);
});

const rpcParams = (msgs: ReadonlyArray<Obj>, method: string, last = false) => {
  const hits = msgs.filter((m) => m["method"] === method);
  return (last ? hits[hits.length - 1] : hits[0])!["params"] as Obj;
};

it.layer(ThreadTitlesWorkspaceLayer, {
  excludeTestServices: true,
  buildPerTest: true,
})("agents/thread-titles contracts", (it) => {
  it.effect(
    "opening source, refusal fallback, multiline collapse, agent yield, and session-outlived drop",
    () =>
      Effect.gen(function* () {
        const { at } = yield* Workspace;
        const okSrv = yield* startTitleAppServer(
          at("ok.sock"),
          '{"title": "Export speed"}',
        );
        const failSrv = yield* startTitleAppServer(at("fail.sock"), null);
        const [inference, titles] = [yield* Inference, yield* ThreadTitles];
        const providePageFs = yield* providing(
          FileSystem.FileSystem,
          Path.Path,
          FileLock,
          RevisionCache,
        );
        const page = yield* setupPage(at("p1"), "hosted", "embedded", "Leaf guide");
        const gen = (ep: string) => (input: string, pageDir: string) =>
          inference
            .inferOnAppServer(ep, {
              input,
              pageDir,
              schema: TITLE_OUTPUT_SCHEMA,
              instructions: TITLE_INSTRUCTIONS,
            })
            .pipe(Effect.map((r) => ({ title: (r.value as { title: string }).title })));

        const runTask = (fn: Parameters<typeof titles.runTitleTask>[0], id: string) => {
          const out: Array<readonly [string, Obj]> = [];
          return titles
            .runTitleTask(fn, page, id, "hosted", (e, f) =>
              Effect.sync(() => void out.push([e, f])),
            )
            .pipe(Effect.as(out));
        };

        // Opening message (not later reply) supplies the prompt.
        const c1 = yield* appendComment(page, "Why is the export slow?");
        yield* appendEvent(page, {
          kind: "reply",
          author: "user",
          revision: 1,
          parent: c1.id,
          text: "also, thanks",
        });
        const r1 = yield* runTask(gen(okSrv.endpoint), c1.id);
        assert.strictEqual(r1[0]![0], "thread_title_generated");
        assert.strictEqual(r1[0]![1]["written"], true);
        const prompt = (
          rpcParams(okSrv.received, "turn/start")["input"] as Array<{
            text: string;
          }>
        )[0]!.text;
        assert.include(prompt, "Why is the export slow?");
        assert.notInclude(prompt, "thanks");

        // Model refusal logs InferenceError + fallback; multiline collapses.
        const c2 = yield* appendComment(page, "Why is the export slow?");
        const r2 = yield* runTask(gen(failSrv.endpoint), c2.id);
        assert.strictEqual(r2[0]![0], "thread_title_failed");
        assert.strictEqual(r2[0]![1]["error"], "InferenceError");
        assert.include(String(r2[0]![1]["detail"]), UNAVAILABLE.message);

        const c3 = yield* appendComment(page, "Tighten the intro");
        const words = `Tightening\nthe ${"long introduction ".repeat(8)}`;
        yield* runTask(() => Effect.succeed({ title: words }), c3.id);

        // Generated title yields to agent-written title and skips generator on repeat call.
        const c4 = yield* appendComment(page, "Tighten the intro");
        let genCalls = 0;
        const yieldGen = () =>
          providePageFs(
            appendEvent(page, {
              kind: "thread_title",
              author: "agent",
              agent: "Leaf guide",
              session: "hosted",
              thread: c4.id,
              title: "Intro",
            }),
          ).pipe(
            Effect.orDie,
            Effect.tap(() => Effect.sync(() => void (genCalls += 1))),
            Effect.as({ title: "Shorter intro" }),
          );
        const r4 = [
          ...(yield* runTask(yieldGen, c4.id)),
          ...(yield* runTask(yieldGen, c4.id)),
        ];
        assert.strictEqual(genCalls, 1);
        assert.strictEqual(r4.length, 1);
        assert.strictEqual(r4[0]![1]["written"], false);
        assert.deepStrictEqual(
          Object.fromEntries(
            (yield* titleEvents(page)).map((e) => [e["thread"], e["title"]]),
          ),
          {
            [c1.id]: "Export speed",
            [c2.id]: "Why is the export slow?",
            [c3.id]: words.trim().replace(/\s+/g, " "),
            [c4.id]: "Intro",
          },
        );

        // Request outliving its session drops the write and logs written: false.
        const p2 = yield* setupPage(at("p2"), "s-outlive", "claude-code", "Claude");
        const cOut = yield* appendComment(p2, "Tighten the intro");
        const release = yield* Deferred.make<void>();
        yield* titles.nameAdmittedThread(
          () => Deferred.await(release).pipe(Effect.as({ title: "Intro" })),
          p2,
          cOut.id,
          "s-outlive",
          "claude-code",
        );
        yield* (yield* Sessions).endSession("s-outlive");
        yield* Deferred.succeed(release, undefined);
        const obs = yield* eventually(titleObs(p2).pipe(Effect.map((r) => r[0])));
        assert.strictEqual(obs["type"], "thread_title_generated");
        assert.strictEqual(obs["written"], false);
        assert.strictEqual(obs["session"], "s-outlive");
        assert.strictEqual(obs["harness"], "claude-code");
        assert.deepStrictEqual(yield* titleEvents(p2), []);
      }),
  );

  it.effect(
    "Claude Code & Pi arrival titling (with apiDurationMs & costUsd) and completion 429/timeout",
    () =>
      Effect.gen(function* () {
        const { at, dir, fs } = yield* Workspace;
        const [completions, home] = [yield* Completions, yield* StateHome];

        for (const s of [
          {
            sub: "cc",
            id: "s1",
            harness: "claude-code" as const,
            agent: "Claude",
            reply: {
              text: '{"title": " Export speed "}',
              elapsed_ms: 900,
              usage: { input_tokens: 300, output_tokens: 12 },
            },
            reqModel: CLAUDE_CODE_MODEL as string | undefined,
            obs: {
              model: "haiku",
              apiDurationMs: 900,
              inputTokens: 300,
              outputTokens: 12,
            },
          },
          {
            sub: "pi",
            id: "pi-s",
            harness: "pi" as const,
            agent: "Pi",
            reply: {
              text: '{"title": " Export speed "}',
              model: "openai-codex/gpt-6.1-sol",
              elapsed_ms: 400,
              usage: { input: 100, output: 8, cost: { total: 0.00048 } },
            },
            reqModel: undefined,
            obs: {
              model: "openai-codex/gpt-6.1-sol",
              costUsd: 0.00048,
              apiDurationMs: 400,
              inputTokens: 100,
              outputTokens: 8,
            },
          },
        ]) {
          const page = yield* setupPage(at(s.sub), s.id, s.harness, s.agent);
          yield* Effect.scoped(
            Effect.gen(function* () {
              const resp = yield* respondCompletions(s.id, s.reply);
              assert.strictEqual(
                (yield* acceptEvent(page, {
                  kind: "comment",
                  revision: 1,
                  text: "Why does the export take a minute?",
                }))[0],
                200,
              );
              const title = yield* eventually(
                titleEvents(page).pipe(Effect.map((t) => t[0])),
              );
              assert.strictEqual(title["title"], "Export speed");
              assert.strictEqual(title["agent"], s.agent);
              assert.strictEqual(title["session"], s.id);
              const req = resp.asked[0]!["request"] as Obj;
              assert.strictEqual(req["model"], s.reqModel);
              assert.strictEqual(
                req["system"],
                answering(TITLE_INSTRUCTIONS, TITLE_OUTPUT_SCHEMA),
              );
              assert.isBelow(
                Number(req["timeoutMs"]),
                Duration.toMillis(INFERENCE_TIMEOUT),
              );
              assert.deepStrictEqual(yield* completions.pending(s.id), []);
              const obs = yield* eventually(
                titleObs(page).pipe(Effect.map((r) => r[0])),
              );
              assert.strictEqual(obs["type"], "thread_title_generated");
              for (const [k, v] of Object.entries(s.obs)) assert.strictEqual(obs[k], v);
            }),
          );
        }

        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* respondCompletions("s-rate", {
              failed: "api-error",
              status: 429,
              error: "rate_limit",
            });
            assert.isTrue(
              (yield* Inference.use((i) =>
                i.infer(
                  { name: "claude-code", session: "s-rate", agent: "Claude" },
                  {
                    input: "Pick",
                    pageDir: dir,
                    schema: TITLE_OUTPUT_SCHEMA,
                    instructions: "",
                  },
                ),
              ).pipe(Effect.flip)) instanceof RateLimitedError,
            );
          }),
        );

        assert.strictEqual(
          (yield* completions
            .ask("s-to", { prompt: "Pick" }, Duration.millis(40))
            .pipe(Effect.flip))._tag,
          "CompletionTimeoutError",
        );
        yield* completions.replied("s-to", {
          basis: { kind: "completion", completion: "a".repeat(32) },
          text: "{}",
        });
        assert.deepStrictEqual(yield* completions.pending("s-to"), []);
        const files = yield* fs
          .readDirectory(home.sessionsDir)
          .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>));
        assert.deepStrictEqual(
          files.filter((f) => f.includes("completion") && !f.endsWith(".lock")),
          [],
        );
      }),
  );

  it.effect(
    "Codex arrival titling via private App Server, scrubbed env, and reaction-then-reply",
    () =>
      Effect.gen(function* () {
        const { at, env, fs, path: p } = yield* Workspace;
        const binDir = at("bin");
        yield* fs.makeDirectory(binDir);
        const [logFile, script] = [at("codex.jsonl"), at("fake-codex.mjs")];
        yield* fs.writeFileString(
          script,
          `import fs from "node:fs";
const a = process.argv.slice(2), sock = a[a.indexOf("--listen") + 1].replace(/^unix:\\/\\//, "");
const log = (r) => fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(r) + "\\n");
log({ e: "start", a, hasTid: "CODEX_THREAD_ID" in process.env });
const srv = Bun.serve({
  unix: sock, fetch: (q, s) => s.upgrade(q) ? undefined : new Response("426", { status: 426 }),
  websocket: { message(w, raw) {
    const m = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw)), s = (o) => w.send(JSON.stringify(o));
    log({ e: "rpc", m });
    if (m.method === "initialize") s({ id: m.id, result: {} });
    else if (m.method === "config/read") s({ id: m.id, result: { config: { mcp_servers: { docs: { enabled: true } } } } });
    else if (m.method === "thread/start") s({ id: m.id, result: { thread: { id: "t1" } } });
    else if (m.method === "turn/start") {
      s({ id: m.id, result: { turn: { id: "u1" } } });
      s({ method: "item/completed", params: { threadId: "t1", turnId: "u1", item: { id: "i", type: "agentMessage", text: '{"title":"Export speed"}' } } });
      s({ method: "turn/completed", params: { threadId: "t1", turn: { id: "u1", items: [], status: "completed" } } });
    }
  } },
});
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { log({ e: "stop" }); process.exit(0); });`,
        );
        yield* fs.writeFileString(
          p.join(binDir, "codex"),
          `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`,
          { mode: 0o755 },
        );

        yield* Effect.gen(function* () {
          const page = yield* setupPage(at("page"), "cx-1", "codex", "Codex");
          assert.strictEqual(
            (yield* acceptEvent(page, {
              kind: "comment",
              revision: 1,
              text: "Why does the export take a minute?",
            }))[0],
            200,
          );
          const t1 = yield* eventually(titleEvents(page).pipe(Effect.map((t) => t[0])));
          assert.strictEqual(t1["title"], "Export speed");
          assert.strictEqual(t1["agent"], "Codex");

          const reaction = yield* appendEvent(page, {
            kind: "comment",
            author: "user",
            revision: 1,
            emoji: "👍",
          });
          assert.strictEqual(
            (yield* acceptEvent(page, {
              kind: "reply",
              revision: 1,
              parent: reaction.id,
              text: "Can the import run in parallel?",
            }))[0],
            200,
          );
          yield* eventually(
            titleObs(page).pipe(Effect.map((r) => (r.length === 2 ? r : undefined))),
          );

          const entries = (yield* fs.readFileString(logFile))
            .trim()
            .split("\n")
            .map((l) => JSON.parse(l) as Obj);
          const starts = entries.filter((e) => e["e"] === "start");
          assert.strictEqual(starts.length, 2);
          // Each title starts and closes its own server, leaving none idle.
          assert.strictEqual(entries.filter((e) => e["e"] === "stop").length, 2);
          assert.strictEqual(starts[0]!["hasTid"], false);
          assert.deepStrictEqual((starts[0]!["a"] as Array<string>).slice(-4), [
            ...CODEX_SERVER_ARGUMENTS,
          ]);
          const rpcs = entries
            .filter((e) => e["e"] === "rpc")
            .map((e) => e["m"] as Obj);
          assert.include(
            (
              rpcParams(rpcs, "turn/start", true)["input"] as Array<{ text: string }>
            )[0]!.text,
            "Can the import run in parallel?",
          );
        }).pipe(withEnv({ ...env, PATH: binDir, CODEX_THREAD_ID: "cx-1" }));
      }),
  );

  it.effect("a comment on a row or a drawn item is titled by what that holds", () =>
    Effect.gen(function* () {
      const { at } = yield* Workspace;
      const titles = yield* ThreadTitles;
      const page = yield* setupPage(at("page"), "s1", "claude-code", "Claude");
      yield* cmdStamp(page, "v1");
      const asked = Effect.fnUntraced(function* (anchor: Obj, drawing?: Obj) {
        const { id } = yield* appendComment(page, "Why did this one fail?", {
          anchor,
          ...(drawing && { drawing }),
        });
        return (yield* titles.titleRequest(page, id))![1];
      });
      const row = yield* asked({ element: "energy" });
      assert.include(row, "<passage>\nEnergy demand failed\n</passage>");
      assert.notInclude(row, "<page>");

      // The page's title can be about another picture, and the heading over one says more.
      const bare = yield* asked({ element: "bare" });
      assert.include(bare, "<passage>\nWind\n</passage>");
      assert.notInclude(bare, "<page>");

      const shown = { label: "sales 9, day 13" };
      const drawn = yield* asked({ element: "daily", item: "day-13", shown });
      assert.include(drawn, "<passage>\nsales 9, day 13\n</passage>");

      const named = yield* asked({ element: "daily", name: "Cost chart" });
      assert.include(named, "<passage>\nCost chart\n</passage>");

      // Where a press landed on a picture names nothing.
      const excerpt = "Pressed at (376, 457) of 1200 × 700 on revision 1";
      const pressed = yield* asked({ element: "daily", shown: { excerpt } });
      assert.include(pressed, "<passage>\nExport runs nightly\n</passage>");

      const circled = yield* asked(
        { element: "daily", shown: { label: "Export times" } },
        {
          strokes: [
            [
              [0, 0],
              [10, 10],
            ],
          ],
          box: [640, 120],
          viewport: [1200, 900],
          scheme: "light",
          excerpt: "nightly",
        },
      );
      assert.include(circled, "<passage>\nExport times\nnightly\n</passage>");

      const quote = "b = \\sigma^2 a";
      const term = yield* asked({ element: null, quote, shown: { excerpt: "σ2" } });
      assert.include(term, "<passage>\nσ2\n</passage>");
    }),
  );

  it.effect("a title is asked for beside the titles of the other open threads", () =>
    Effect.gen(function* () {
      const { at } = yield* Workspace;
      const titles = yield* ThreadTitles;
      const page = yield* setupPage(at("page"), "s1", "claude-code", "Claude");
      yield* cmdStamp(page, "v1");
      const agent = { author: "agent", agent: "Claude", session: "s1" };
      const asked = Effect.fnUntraced(function* () {
        const { id } = yield* appendComment(page, "What's causing it?");
        return [id, (yield* titles.titleRequest(page, id))![1]] as const;
      });
      const [first, alone] = yield* asked();
      assert.notInclude(alone, "<threads>");
      yield* appendEvent(page, {
        ...agent,
        kind: "thread_title",
        thread: first,
        title: "Cause of the errors",
      });

      const [second, beside] = yield* asked();
      assert.include(beside, "<threads>\nCause of the errors\n</threads>");
      yield* appendEvent(page, {
        ...agent,
        kind: "thread_title",
        thread: second,
        title: "Cause after the rollback",
      });
      yield* appendEvent(page, { ...agent, kind: "resolve", thread: first });
      const [, last] = yield* asked();
      assert.include(last, "<threads>\nCause after the rollback\n</threads>");
    }),
  );

  it.effect(
    "cross-harness prompt parity, <page> scoping, and strict Codex config",
    () =>
      Effect.gen(function* () {
        const { at, fs, path: p } = yield* Workspace;
        const srv = yield* startTitleAppServer(
          at("p.sock"),
          '{"title": "Export speed"}',
        );
        const [titles, inference] = [yield* ThreadTitles, yield* Inference];
        const page = yield* setupPage(at("page"), "s1", "claude-code", "Claude");
        yield* cmdStamp(page, "v1");

        const unquoted = yield* appendComment(page, "Why is the 13th the worst day?");
        const quoted = yield* appendComment(
          page,
          "Why does the export take a minute?",
          {
            anchor: { element: null, quote: "Export runs nightly" },
          },
        );
        assert.include(
          (yield* titles.titleRequest(page, unquoted.id))![1],
          "<page>\nt\n</page>",
        );
        const [, request] = (yield* titles.titleRequest(page, quoted.id))!;
        assert.notInclude(request, "<page>");

        const comp = yield* Effect.scoped(
          Effect.gen(function* () {
            const ccResp = yield* respondCompletions("s1", {
              text: '{"title": "Export speed"}',
            });
            yield* titles.generatorForHarness({
              name: "claude-code",
              session: "s1",
              agent: "Claude",
            })(request, page);
            return ccResp.asked[0]!["request"] as Obj;
          }),
        );

        yield* inference.inferOnAppServer(srv.endpoint, {
          input: request,
          pageDir: page,
          schema: TITLE_OUTPUT_SCHEMA,
          instructions: TITLE_INSTRUCTIONS,
        });
        const [readP, startP, turnP] = [
          rpcParams(srv.received, "config/read"),
          rpcParams(srv.received, "thread/start"),
          rpcParams(srv.received, "turn/start"),
        ];
        assert.strictEqual(readP["cwd"], page);
        assert.strictEqual(startP["cwd"], page);
        assert.strictEqual(startP["baseInstructions"], TITLE_INSTRUCTIONS);
        assert.strictEqual(
          comp["system"],
          answering(TITLE_INSTRUCTIONS, TITLE_OUTPUT_SCHEMA),
        );
        assert.deepStrictEqual(turnP["outputSchema"], TITLE_OUTPUT_SCHEMA);
        assert.deepStrictEqual(turnP["input"], [
          { type: "text", text: comp["prompt"] },
        ]);
        assert.strictEqual(comp["model"], CLAUDE_CODE_MODEL);
        assert.strictEqual(comp["maxTokens"], CLAUDE_CODE_MAX_TOKENS);
        assert.strictEqual(comp["timeoutMs"], 55_000);
        assert.strictEqual(startP["model"], CODEX_MODEL);
        assert.strictEqual(startP["ephemeral"], true);
        assert.strictEqual(startP["approvalPolicy"], "never");
        assert.strictEqual(startP["sandbox"], "read-only");
        assert.strictEqual(turnP["effort"], CODEX_EFFORT);
        assert.deepStrictEqual(startP["config"], {
          ...CODEX_CONFIG,
          mcp_servers: { docs: { enabled: false } },
        });

        // Strict Codex config verification against pinned node_modules/.bin/codex.
        const flatten = (obj: Readonly<Obj>, pre = ""): Array<string> =>
          Object.entries(obj).flatMap(([k, v]) =>
            typeof v === "object" && v !== null && !Array.isArray(v)
              ? flatten(v as Obj, `${pre}${k}.`)
              : ["-c", `${pre}${k}=${JSON.stringify(v)}`],
          );
        const codexHome = at("codex-home");
        yield* fs.makeDirectory(codexHome);
        const strict = yield* Effect.scoped(
          Effect.gen(function* () {
            const h = yield* (yield* ChildProcessSpawner.ChildProcessSpawner).spawn(
              ChildProcess.make(
                p.join(yield* pluginRoot(), "node_modules", ".bin", "codex"),
                [
                  "app-server",
                  ...CODEX_SERVER_ARGUMENTS,
                  "--strict-config",
                  "--print-startup-config",
                  ...flatten(CODEX_CONFIG),
                ],
                {
                  env: { CODEX_HOME: codexHome },
                  extendEnv: true,
                  stdin: "ignore",
                  stdout: "pipe",
                  stderr: "pipe",
                },
              ),
            );
            const [stderr, code] = yield* Effect.all(
              [Stream.mkString(Stream.decodeText(h.stderr)), h.exitCode],
              { concurrency: "unbounded" },
            );
            return { stderr, code: Number(code) };
          }),
        );
        assert.strictEqual(strict.code, 0, strict.stderr);
      }),
  );

  it.effect(
    "lazy titling waits for follower without premature fallback; unhooked replies fall back atomically",
    () =>
      Effect.gen(function* () {
        const { at, env } = yield* Workspace;
        const titles = yield* ThreadTitles;
        yield* Effect.gen(function* () {
          const page = yield* setupPage(at("page"), "s-lazy", "claude-code", "Claude");
          const c1 = yield* appendComment(page, "Can we cache the manifest?");
          assert.isFalse(yield* titles.titleUntitledThreads(page));
          assert.deepStrictEqual(yield* titleEvents(page), []);

          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* (yield* Leases).supersede(
                (yield* StateHome).sessionLeasePath("s-lazy", "fork-lane"),
              );
              const resp = yield* respondCompletions("s-lazy", {
                text: '{"title": "Manifest cache"}',
              });
              assert.isTrue(yield* titles.titleUntitledThreads(page));
              yield* eventually(
                titleEvents(page).pipe(
                  Effect.map((ts) => ts.find((t) => t["thread"] === c1.id)),
                ),
              );
              assert.isTrue(yield* titles.titleUntitledThreads(page));
              assert.strictEqual(resp.asked.length, 1);
            }),
          );
          assert.strictEqual(
            (yield* titleEvents(page)).find((t) => t["thread"] === c1.id)?.["title"],
            "Manifest cache",
          );

          const spoken = yield* appendComment(
            page,
            "Why does the nightly export take more than a minute on large pages? ".repeat(
              3,
            ),
          );
          const quoted = yield* appendEvent(page, {
            kind: "comment",
            author: "user",
            revision: 1,
            emoji: "🤔",
            anchor: { element: null, quote: "Export runs nightly" },
          });
          const thread = yield* Thread;
          yield* thread.postReply(
            page,
            { responds: spoken.id },
            { text: "Profiling." },
          );
          yield* thread.postReply(
            page,
            { responds: quoted.id },
            { text: "Confirmed." },
          );
          assert.deepStrictEqual(
            Object.fromEntries(
              (yield* readEvents(page))
                .filter((e) => e.kind === "reply" && typeof e["title"] === "string")
                .map((e) => [e["parent"], e["title"]]),
            ),
            {
              [spoken.id]:
                "Why does the nightly export take more than a minute on large pages? Why does…",
              [quoted.id]: "Export runs nightly",
            },
          );
        }).pipe(
          withEnv({
            ...env,
            CLAUDE_CODE_SESSION_ID: "s-lazy",
            CLAUDE_PID: String(process.pid),
          }),
        );
      }),
  );
});

it.layer(ThreadTitlesWorkspaceLayer, {
  buildPerTest: true,
})("agents/thread-titles contracts (TestClock)", (it) => {
  it.effect("retries 429 rate limits up to the 120s cap and falls back after", () =>
    Effect.gen(function* () {
      const { at } = yield* Workspace;
      const titles = yield* ThreadTitles;
      const page = yield* setupPage(at("page"), "hosted-429", "embedded", "Leaf guide");
      const step = (q: Queue.Queue<number>, n: number) =>
        Effect.gen(function* () {
          for (let i = 0; i < n; i++) {
            yield* Queue.take(q);
            yield* waitForTestClockSleep((yield* Clock.currentTimeMillis) + 5_000);
            yield* TestClock.adjust(Duration.seconds(5));
          }
        });

      const [c1, c2] = [
        yield* appendComment(page, "Why is it slow?"),
        yield* appendComment(page, "And the import?"),
      ];
      const [q1, q2] = [
        yield* Queue.unbounded<number>(),
        yield* Queue.unbounded<number>(),
      ];
      let [n1, n2] = [0, 0];
      const [r1, r2]: [Array<readonly [string, Obj]>, Array<readonly [string, Obj]>] = [
        [],
        [],
      ];

      const f1 = yield* Effect.forkChild(
        titles.runTitleTask(
          () =>
            Effect.suspend(() => {
              Queue.offerUnsafe(q1, ++n1);
              return n1 <= 2
                ? Effect.fail(new RateLimitedError({ reason: "429" }))
                : Effect.succeed({ title: "Export speed" });
            }),
          page,
          c1.id,
          "hosted-429",
          (e, f) => Effect.sync(() => void r1.push([e, f])),
        ),
      );
      yield* step(q1, 2);
      yield* Fiber.join(f1);
      assert.strictEqual(n1, 3);
      assert.strictEqual(r1[0]![0], "thread_title_generated");
      assert.strictEqual(r1[0]![1]["refusals"], 2);
      assert.strictEqual(r1[0]![1]["refusedMs"], 10_000);

      const f2 = yield* Effect.forkChild(
        titles.runTitleTask(
          () =>
            Effect.suspend(() => {
              Queue.offerUnsafe(q2, ++n2);
              return Effect.fail(new RateLimitedError({ reason: "429" }));
            }),
          page,
          c2.id,
          "hosted-429",
          (e, f) => Effect.sync(() => void r2.push([e, f])),
        ),
      );
      yield* step(q2, 24);
      yield* Queue.take(q2);
      yield* Fiber.join(f2);
      assert.strictEqual(r2[0]![0], "thread_title_failed");
      assert.strictEqual(r2[0]![1]["error"], "RateLimitedError");
      assert.strictEqual(r2[0]![1]["refusals"], 25);
      assert.deepStrictEqual(
        Object.fromEntries(
          (yield* titleEvents(page)).map((e) => [e["thread"], e["title"]]),
        ),
        { [c1.id]: "Export speed", [c2.id]: "And the import?" },
      );
    }),
  );
});
