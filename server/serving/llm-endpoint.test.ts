/**
 * Widget inference (`/api/llm`) uses the claimant's login over HTTP without
 * page writes, rejects untrusted shapes before inference, never retries
 * failures, stays blocked in samples/previews, and overlaps without blocking
 * `/api/state`.
 */
import { assert, describe, it } from "@effect/vitest";
import { DateTime, Deferred, Effect, FileSystem, Layer } from "effect";
import { Claims } from "../agents/claims";
import { Completions, CompletionTimeoutError } from "../agents/completions";
import { jsonBlock } from "../agents/delivery";
import { Inference } from "../agents/inference/index";
import { Sessions } from "../agents/sessions";
import { readEvents } from "../records/events";
import { readData } from "../source/data";
import { readPageCandidate } from "../source/layer";
import {
  activatedPage,
  inDirectory,
  servePage,
  servePreview,
  servingLayer,
  type TestEnv,
} from "./serving-test-helpers";

const SCHEMA = {
  type: "object",
  properties: { headline: { type: "string" } },
  required: ["headline"],
  additionalProperties: false,
} as const;
const REQUEST = { input: "Story context", schema: SCHEMA };

type Reply = Readonly<Record<string, unknown>>;
const saying = (headline: string): Reply => ({
  text: JSON.stringify({ headline }),
  usage: { input_tokens: 300, output_tokens: 12 },
});

/** A server whose harness answers each completion with `reply`, and what it was asked. */
const answering = (
  reply: Reply | (() => Effect.Effect<Reply, CompletionTimeoutError>),
) => {
  const asked: Array<Record<string, unknown>> = [];
  const heard = Layer.effect(
    Completions,
    Effect.map(Completions, (completions) =>
      Completions.of({
        ...completions,
        ask: (_session, request) => {
          asked.push(request);
          return typeof reply === "function" ? reply() : Effect.succeed(reply);
        },
      }),
    ),
  );
  const layer = (env: TestEnv) =>
    Layer.fresh(Inference.layer).pipe(
      Layer.provide(heard),
      Layer.provideMerge(servingLayer(env)),
    );
  return { asked, layer };
};

const claimAs = Effect.fn("test.claimAs")(function* (
  pageDir: string,
  harness: "claude-code" | "codex" | "pi",
) {
  const { generation } = yield* (yield* Sessions).ensure("s1", {
    kind: "pid",
    pid: process.pid,
  });
  yield* (yield* Claims).publish(pageDir, {
    page: pageDir,
    ts: yield* DateTime.now,
    id: "s1",
    generation,
    acquisition: "acq",
    harness,
    agent: harness,
    cwd: pageDir,
  });
});

const claimedPage = Effect.fn("test.claimedPage")(function* (
  dir: string,
  harness: "claude-code" | "pi" = "claude-code",
  body?: string,
) {
  const pageDir = yield* activatedPage(dir, body);
  yield* claimAs(pageDir, harness);
  return pageDir;
});

/** The `codex` a claim's page starts: an App Server on a Unix socket that logs its calls. */
const codexStub = (log: string) => `#!${process.execPath}
import * as fs from "node:fs";
const listening = process.argv[process.argv.indexOf("--listen") + 1];
const seen = [];
const text = '{"headline": "From Codex"}';
const last = { inputTokens: 30, outputTokens: 12 };
Bun.serve({
  unix: listening.replace("unix://", ""),
  fetch: (req, server) => (server.upgrade(req) ? undefined : new Response("", { status: 426 })),
  websocket: {
    message(ws, message) {
      const { id, method, params } = JSON.parse(String(message));
      const send = (words) => ws.send(JSON.stringify(words));
      const tell = (method, said) => send({ method, params: { threadId: "t", ...said } });
      if (id === undefined) return;
      const result = { thread: { id: "t" }, turn: { id: "u" }, config: {} };
      if (method === "thread/start") seen.push([params.cwd, params.baseInstructions]);
      if (method === "turn/start") {
        seen.push([params.input, params.outputSchema]);
        fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(seen));
      }
      send({ id, result });
      if (method !== "turn/start") return;
      tell("item/completed", { item: { type: "agentMessage", text } });
      tell("thread/tokenUsage/updated", { tokenUsage: { last } });
      tell("turn/completed", { turn: { id: "u", status: "completed" } });
    },
  },
});
`;

describe("server/serving /api/llm", () => {
  it.live("uses claimant's login and host model without persisting", () => {
    const { asked, layer } = answering(saying("Hello"));
    return inDirectory(layer, (dir) =>
      Effect.gen(function* () {
        const pageDir = yield* claimedPage(dir);
        const { post } = yield* servePage(pageDir);
        const { registry } = (yield* readPageCandidate(pageDir))!;
        const written = Effect.all([readEvents(pageDir), readData(pageDir, registry)]);
        const before = yield* written;

        const [status, answer] = yield* post("api/llm", {
          ...REQUEST,
          instructions: "Be concise",
        });
        assert.strictEqual(status, 200, JSON.stringify(answer));
        assert.deepInclude(answer, {
          value: { headline: "Hello" },
          model: "haiku",
          usage: { inputTokens: 300, outputTokens: 12 },
        });
        assert.isNumber(answer["durationMs"]);
        const [{ model, prompt, system }] = asked as [Record<string, string>];
        assert.deepStrictEqual([model, prompt], ["haiku", REQUEST.input]);
        assert.isTrue(system!.startsWith("Be concise"));
        assert.isTrue(system!.endsWith(jsonBlock(SCHEMA)));

        const misshapen = { ...REQUEST, schema: { type: "array" } };
        const [refused, { error }] = yield* post("api/llm", misshapen);
        assert.strictEqual(refused, 502);
        assert.include(error, "array");
        assert.strictEqual(asked.length, 2);
        assert.deepStrictEqual(yield* written, before);
      }),
    );
  });

  it.live("rejects untrusted requests before inference", () => {
    const { asked, layer } = answering(saying("Unused"));
    return inDirectory(layer, (dir) =>
      Effect.gen(function* () {
        const { post } = yield* servePage(yield* claimedPage(dir));
        for (const body of [
          { ...REQUEST, model: "costly-model" },
          { ...REQUEST, tools: [] },
          { ...REQUEST, input: 12 },
          { ...REQUEST, input: "x".repeat(65536) },
          { input: "No schema" },
          { ...REQUEST, schema: { type: "invented" } },
          { ...REQUEST, schema: { $ref: "#/$defs/missing" } },
          { ...REQUEST, schema: { $ref: "https://untrusted.invalid/schema" } },
        ]) {
          const [status] = yield* post("api/llm", body);
          assert.strictEqual(status, 400, JSON.stringify(body).slice(0, 120));
        }
        assert.strictEqual((yield* post("api/llm", REQUEST, true))[0], 401);
        assert.deepStrictEqual(asked, []);
      }),
    );
  });

  it.live("a failure isn't retried", () =>
    Effect.gen(function* () {
      const error = "The login needs refreshing";
      const cases = [
        {
          reply: { failed: "error", error } as Reply,
          expected: error,
        },
        {
          reply: () =>
            Effect.fail(
              new CompletionTimeoutError({
                sessionId: "s1",
                timeoutSeconds: 30,
                message: "the session replied to no completion within 30 s",
              }),
            ),
          expected: "replied to no completion",
        },
      ] as const;
      for (const { reply, expected } of cases) {
        const { asked, layer } = answering(reply);
        yield* inDirectory(layer, (dir) =>
          Effect.gen(function* () {
            const { post } = yield* servePage(yield* claimedPage(dir));
            const [status, answer] = yield* post("api/llm", REQUEST);
            assert.strictEqual(status, 502);
            assert.include(answer["error"], expected);
            assert.strictEqual(asked.length, 1);
          }),
        );
      }
    }),
  );

  it.live(
    "requires a supported active claim and routes Codex claims through App Server",
    () => {
      const { asked, layer } = answering(saying("Unused"));
      return inDirectory(
        (env) => layer({ ...env, PATH: env.XDG_STATE_HOME }),
        (dir, env) =>
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const log = `${dir}/codex-calls.json`;
            const codex = `${env.XDG_STATE_HOME}/codex`;
            yield* fs.writeFileString(codex, codexStub(log));
            yield* fs.chmod(codex, 0o755);
            const pageDir = yield* activatedPage(dir);
            const { post } = yield* servePage(pageDir);
            assert.strictEqual((yield* post("api/llm", REQUEST))[0], 503);

            yield* claimAs(pageDir, "codex");
            const [status, answer] = yield* post("api/llm", REQUEST);
            assert.strictEqual(status, 200, JSON.stringify(answer));
            assert.deepInclude(answer, {
              value: { headline: "From Codex" },
              usage: { inputTokens: 30, outputTokens: 12 },
            });
            assert.deepStrictEqual(JSON.parse(yield* fs.readFileString(log)), [
              [pageDir, ""],
              [[{ type: "text", text: REQUEST.input }], SCHEMA],
            ]);
            assert.deepStrictEqual(asked, []);
          }),
      );
    },
  );

  it.live("on a Pi page validates the answer against the schema", () => {
    let text = '{"headline": "From Pi"}';
    const { asked, layer } = answering(() =>
      Effect.succeed({
        text,
        usage: { input: 90, output: 8, cacheRead: 10, cost: { total: 0.00048 } },
        elapsed_ms: 400,
        model: "openai-codex/gpt-6.1-sol",
      }),
    );
    return inDirectory(layer, (dir) =>
      Effect.gen(function* () {
        const { post } = yield* servePage(yield* claimedPage(dir, "pi"));
        const [status, answer] = yield* post("api/llm", {
          ...REQUEST,
          instructions: "Be concise",
        });
        assert.strictEqual(status, 200, JSON.stringify(answer));
        assert.deepInclude(answer, {
          value: { headline: "From Pi" },
          model: "openai-codex/gpt-6.1-sol",
          usage: { inputTokens: 100, outputTokens: 8 },
          costUsd: 0.00048,
          apiDurationMs: 400,
        });
        const [{ prompt, system }] = asked as [Record<string, string>];
        assert.strictEqual(prompt, REQUEST.input);
        assert.isTrue(system!.startsWith("Be concise\n\n"));
        assert.include(system, jsonBlock(SCHEMA));

        for (text of ["Sure! Here is a headline: From Pi", '{"title": "From Pi"}']) {
          assert.strictEqual((yield* post("api/llm", REQUEST))[0], 502, text);
        }
      }),
    );
  });

  it.live("is unavailable in samples and read-only previews", () => {
    const { asked, layer } = answering(saying("Unused"));
    return inDirectory(layer, (dir) =>
      Effect.gen(function* () {
        const body = '<template id="practice" data-sample><h1>Practice</h1></template>';
        const pageDir = yield* claimedPage(dir, "claude-code", body);
        const { post } = yield* servePage(pageDir);
        const [made, sample] = yield* post("api/samples", { template: "practice" });
        assert.strictEqual(made, 200);
        const inSample = yield* post(`${sample["url"]}api/llm`, REQUEST);
        assert.strictEqual(inSample[0], 403);

        const preview = yield* servePreview(pageDir);
        assert.strictEqual((yield* preview.post("api/llm", REQUEST))[0], 403);
        assert.deepStrictEqual(asked, []);
      }),
    );
  });

  it.live("calls overlap and leave the server responsive to /api/state", () =>
    Effect.gen(function* () {
      const bothStarted = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const { asked, layer } = answering(() =>
        Effect.gen(function* () {
          if (asked.length === 2) yield* Deferred.succeed(bothStarted, undefined);
          yield* Deferred.await(release);
          return saying("Done");
        }),
      );
      yield* inDirectory(layer, (dir) =>
        Effect.gen(function* () {
          const { get, post } = yield* servePage(yield* claimedPage(dir));
          const call = post("api/llm", REQUEST);
          const respondsMeanwhile = Effect.gen(function* () {
            yield* Deferred.await(bothStarted).pipe(Effect.timeout("10 seconds"));
            assert.strictEqual((yield* get("/api/state")).status, 200);
          }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)));
          const [first, second] = yield* Effect.all([call, call, respondsMeanwhile], {
            concurrency: "unbounded",
          });
          assert.deepStrictEqual([first[0], second[0]], [200, 200]);
        }),
      );
    }),
  );
});
