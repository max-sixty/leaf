/**
 * Real spawned website container (`worker/server/main.ts`) journeys over a real
 * HTTP Durable Object page store (`startFakePageStore`) and fake/real Codex.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  Bytes,
  Config,
  Effect,
  FileSystem,
  Path,
  Predicate,
  Scope,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { inlineDelivery } from "../../server/agents/delivery";
import { eventually } from "../../server/agents/test-helpers";
import { shellQuote } from "../../server/platform/util";
import { type EventRecord, parseEvents } from "../../server/records/events";
import { EVENTS_FILE, pluginRoot } from "../../server/storage/files";
import { CROWDED } from "./agent";
import { AGENT_START_PATH } from "./manifest";
import {
  BASIC_PAGE_HTML,
  type FakePageStoreHandle,
  initPageFixture,
  makeIsolatedWebsiteLayer,
  startFakePageStore,
  writeTestManifest,
} from "./test-fixtures";

const UPLOADED_RELEASE = "1".repeat(64);
const ANSWER = "Here is your answer.";
const ANNOUNCED = "I'll say at the top what this page is for.";
const DEMO_LINE =
  "This is a demo. [Get Leaf for your own agent](https://leaf.page/#install).";

/**
 * Fake Codex App Server speaking RFC 6455 JSON-RPC over a Unix domain socket.
 * `AGENT` says what its turn does: `"works"` posts optional `PROGRESS` and
 * stays open, `"answers"` replies and completes the turn, and a method name
 * (`"thread/start"` / `"turn/start"`) kills the container with `SIGUSR1`.
 */
const FAKE_CODEX_BODY = `
import { readFileSync } from "node:fs";

const containerPid = process.ppid;
const agent = process.env.AGENT ?? "";
const progress = process.env.PROGRESS ?? "";
const leafBin = process.env.LEAF_BIN!;
const socketPath = process.argv.at(-1)!.replace(/^unix:\\/\\//, "");

setInterval(() => {
  if (process.ppid !== containerPid) process.exit(0);
}, 50).unref();

function parseInline(text) {
  const start = text.indexOf("\`\`\`json\\n");
  if (start === -1) return null;
  const end = text.indexOf("\\n\`\`\`", start + 8);
  if (end === -1) return null;
  return JSON.parse(text.slice(start + 8, end));
}

async function take(output) {
  const delivery = parseInline(output);
  if (!delivery || !Array.isArray(delivery.batches) || delivery.batches.length !== 1) {
    throw new Error("expected 1 delivery batch");
  }
  const [batch] = delivery.batches;
  const eventsPath = batch.page + "/events.jsonl";
  while (true) {
    const raw = readFileSync(eventsPath, "utf8");
    const events = raw.trim().split("\\n").filter(Boolean).map((l) => JSON.parse(l));
    if (events.some((e) => e.kind === "pickup" && e.phase === "opened")) break;
    await Bun.sleep(10);
  }
  for (const event of batch.events) {
    const ref = event.answer && event.answer.ref;
    if (!ref) continue;
    if (agent === "answers") {
      const res = Bun.spawnSync(
        [leafBin, "thread", "reply", ref, "--done", "--text", ${JSON.stringify(ANSWER)}],
        { stderr: "pipe" },
      );
      if (res.exitCode !== 0) throw new Error(res.stderr.toString());
    } else if (progress) {
      const res = Bun.spawnSync(
        [leafBin, "thread", "reply", ref, "--ephemeral", "--text", progress],
        { stderr: "pipe" },
      );
      if (res.exitCode !== 0) throw new Error(res.stderr.toString());
    }
  }
}

Bun.serve({
  unix: socketPath,
  fetch(req, srv) {
    if (srv.upgrade(req)) return undefined;
    return new Response("upgrade required", { status: 426 });
  },
  websocket: {
    async message(ws, raw) {
      const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
      const msg = JSON.parse(text);
      if (msg.id === undefined) return;
      const method = msg.method;
      const params = msg.params ?? {};
      if (method === agent) {
        process.kill(containerPid, "SIGUSR1");
      }
      const deliveryId = params.clientUserMessageId;
      const answer = { id: msg.id };
      if (method === "config/read" || (method === "turn/start" && deliveryId == null)) {
        answer.error = { code: 1, message: "no titles here" };
      } else {
        answer.result = {
          thread: { id: "thread-" + process.pid, status: { type: "idle" } },
          turn: { id: "turn-" + msg.id, status: "inProgress", items: [] },
        };
      }
      ws.send(JSON.stringify(answer));
      if (deliveryId != null) {
        await take(params.toolOutput.output);
        if (agent === "answers") {
          const turn = { ...answer.result.turn, status: "completed" };
          ws.send(
            JSON.stringify({
              method: "turn/completed",
              params: { threadId: params.threadId, turn },
            }),
          );
        }
      }
    },
  },
});
`;

interface ContainerRun {
  readonly pageUrl: string;
  readonly revision: number | null;
  readonly exitStatus: Effect.Effect<ChildProcessSpawner.ExitStatus, unknown>;
  readonly isRunning: Effect.Effect<boolean>;
  readonly kill: (signal: "SIGTERM" | "SIGKILL") => Effect.Effect<void>;
  readonly records: (event: string) => ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly logText: () => string;
}

const makeContainers = Effect.fnUntraced(function* (options: {
  readonly store: FakePageStoreHandle;
  readonly codexDir: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const rootDir = yield* pluginRoot();
  const basePath = yield* Config.String("PATH");
  const tempRoot = yield* fs.realPath(
    yield* fs.makeTempDirectoryScoped({ prefix: "leaf-container-journey-" }),
  );
  const templatePage = pathService.join(tempRoot, "template-page");
  yield* initPageFixture(templatePage, BASIC_PAGE_HTML, { stamp: "v1" }).pipe(
    Effect.provide(
      makeIsolatedWebsiteLayer({ stateRoot: pathService.join(tempRoot, "init-state") }),
    ),
  );

  const mainEntry = pathService.join(rootDir, "worker", "server", "main.ts");
  const tsconfigOverride = pathService.join(
    rootDir,
    "server",
    "vendor",
    "tsconfig.json",
  );
  const leafBin = pathService.join(rootDir, "bin", "leaf");
  const bunDir = pathService.dirname(process.execPath);
  const leafBinDir = pathService.join(rootDir, "bin");
  let count = 0;

  const start = Effect.fnUntraced(function* (
    agent: string,
    extraEnv: Readonly<Record<string, string>> = {},
  ): Effect.fn.Return<ContainerRun, unknown, Scope.Scope> {
    count += 1;
    const containerRoot = pathService.join(tempRoot, `container-${count}`);
    const site = pathService.join(containerRoot, "site");
    const pageCopy = pathService.join(site, "page");
    yield* fs.makeDirectory(site, { recursive: true });
    yield* fs.copy(templatePage, pageCopy);
    yield* writeTestManifest(
      site,
      { "/example": { directory: "page", kind: "example" } },
      options.store.state.release,
    ).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, pathService),
    );

    const logLines: Array<string> = [];
    const env: Record<string, string> = {
      PATH: `${options.codexDir}:${leafBinDir}:${bunDir}:${basePath}`,
      HOME: pathService.join(containerRoot, "home"),
      XDG_STATE_HOME: pathService.join(containerRoot, "state"),
      XDG_CONFIG_HOME: pathService.join(containerRoot, "config"),
      AGENT: agent,
      LEAF_BIN: leafBin,
      LEAF_PAGE_STORE_URL: options.store.url,
      LEAF_SITE_ROOT: site,
      ...extraEnv,
    };

    const handle = yield* spawner.spawn(
      ChildProcess.make(
        process.execPath,
        [
          "--no-install",
          "--no-env-file",
          "--config=/dev/null",
          `--tsconfig-override=${tsconfigOverride}`,
          mainEntry,
          "serve",
          "--host",
          "127.0.0.1",
          "--port",
          "0",
        ],
        { env, stdin: "ignore", stdout: "pipe", stderr: "pipe" },
      ),
    );

    yield* handle.stdout.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.runForEach((line) => Effect.sync(() => void logLines.push(line))),
      Effect.forkScoped,
    );
    yield* handle.stderr.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.runForEach((line) => Effect.sync(() => void logLines.push(line))),
      Effect.forkScoped,
    );

    const records = (
      event: string,
    ): ReadonlyArray<Readonly<Record<string, unknown>>> => {
      const matched: Array<Readonly<Record<string, unknown>>> = [];
      for (const line of logLines) {
        if (!line.startsWith("{")) continue;
        try {
          const parsed = JSON.parse(line) as unknown;
          if (Predicate.isObject(parsed) && parsed["event"] === event) {
            matched.push(parsed as Readonly<Record<string, unknown>>);
          }
        } catch {
          // ignore partial or non-JSON line
        }
      }
      return matched;
    };

    const ready = yield* eventually(
      Effect.sync(() => records("container_http_ready")[0]),
    );
    const port = Number(ready["port"]);
    const pageUrl = `http://127.0.0.1:${port}/example`;

    // A container that dies on restore/takeUp may close before answering `/api/state`.
    const revision = yield* Effect.tryPromise(async () => {
      const stateRes = await fetch(`${pageUrl}/api/state`);
      if (!stateRes.ok) return null;
      const body = (await stateRes.json()) as {
        readonly active?: { readonly revision?: number };
      };
      return body.active?.revision ?? null;
    }).pipe(Effect.orElseSucceed(() => null));

    return {
      pageUrl,
      revision,
      exitStatus: handle.exitStatus,
      isRunning: handle.isRunning.pipe(Effect.orElseSucceed(() => false)),
      kill: (signal) =>
        Effect.sync(() => {
          process.kill(handle.pid, signal);
        }),
      records,
      logText: () => logLines.join("\n"),
    };
  });

  let comments = 0;
  const comment = Effect.fnUntraced(function* (run: ContainerRun) {
    const res = yield* Effect.promise(() =>
      fetch(`${run.pageUrl}/api/event`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "comment",
          revision: run.revision ?? 1,
          text: "What is this page for?",
          attempt: `visitor-comment-${(comments += 1)}`,
        }),
      }),
    );
    const rawText = yield* Effect.promise(() => res.text());
    assert.strictEqual(res.status, 200, rawText);
    const body = JSON.parse(rawText) as {
      readonly event: { readonly id: string };
    };
    const eventId = body.event.id;
    const startRes = yield* Effect.tryPromise(() =>
      fetch(`${run.pageUrl}${AGENT_START_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event: eventId }),
      }),
    ).pipe(Effect.orElseSucceed(() => undefined));
    if (startRes !== undefined) {
      const startText = yield* Effect.tryPromise(() => startRes.text()).pipe(
        Effect.orElseSucceed(() => ""),
      );
      assert.strictEqual(
        startRes.status,
        200,
        `agent start returned ${startRes.status}: ${startText}\n${run.logText()}`,
      );
    }
    return eventId;
  });

  const storedEvents = (): ReadonlyArray<EventRecord> => {
    const committed = options.store.state.committed.get("/example");
    const entry = committed?.record[EVENTS_FILE];
    if (entry === undefined) return [];
    const bytes = Bytes.concat(
      entry.chunks.map((digest) => options.store.state.blobs.get(digest)!),
    );
    return parseEvents(bytes);
  };

  const storedReplies = (): ReadonlyArray<EventRecord> =>
    storedEvents().filter((ev) => ev.kind === "reply");

  const savesNews = (): boolean =>
    options.store.state.publications.at(-1)?.responses["api/news"] !== undefined;

  return {
    tempRoot,
    start,
    comment,
    storedEvents,
    storedReplies,
    savesNews,
  };
});

/** Create a fake `codex` launcher + script in `dir`. */
const installFakeCodex = Effect.fnUntraced(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  yield* fs.makeDirectory(dir, { recursive: true });
  const scriptPath = pathService.join(dir, "fake-codex.ts");
  const binPath = pathService.join(dir, "codex");
  yield* fs.writeFileString(scriptPath, FAKE_CODEX_BODY);
  yield* fs.writeFileString(
    binPath,
    `#!/bin/sh\nexec ${shellQuote(process.execPath)} --no-install ${shellQuote(scriptPath)} "$@"\n`,
    { mode: 0o755 },
  );
  return dir;
});

/** Read all agent replies currently shown in the served thread on `pageUrl`. */
const shownAgentReplies = (pageUrl: string) =>
  Effect.promise(async () => {
    const res = await fetch(`${pageUrl}/api/state`);
    assert.strictEqual(res.status, 200);
    const state = (await res.json()) as {
      readonly browser: {
        readonly views: Readonly<
          Record<
            string,
            {
              readonly thread: {
                readonly threads: ReadonlyArray<{
                  readonly msgs: ReadonlyArray<{
                    readonly author: string;
                    readonly text: string;
                    readonly completed_by?: string | null;
                  }>;
                }>;
              };
            }
          >
        >;
      };
    };
    const [view] = Object.values(state.browser.views);
    const [thread] = view!.thread.threads;
    return thread!.msgs
      .filter((msg) => msg.author === "agent")
      .map((msg) => [msg.text, msg.completed_by ?? null] as const);
  });

/** Start a local fake OpenAI Responses API server for real `codex` turns. */
const startFakeOpenAiModel = Effect.fnUntraced(function* (options: {
  readonly refusals: number;
  readonly goPath?: string | undefined;
  readonly holdBeforeAnswer: boolean;
}) {
  const free = Promise.withResolvers<void>();
  if (!options.holdBeforeAnswer) {
    free.resolve();
  }
  let asked = 0;
  let closed = false;

  const message = (text: string, phase: string) => ({
    type: "message",
    id: `msg_${phase}`,
    role: "assistant",
    phase,
    content: [{ type: "output_text", text }],
  });

  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: async (req) => {
          const body = (await req.json()) as {
            readonly input: ReadonlyArray<Readonly<Record<string, unknown>>>;
          };
          const delivered = body.input
            .filter((item) => item["name"] === "leaf_delivery")
            .map((item) => String(item["output"] ?? ""));
          const ran = body.input.some(
            (item) => item["type"] === "custom_tool_call_output",
          );
          let items: ReadonlyArray<Readonly<Record<string, unknown>>> | null;
          if (ran || delivered.length === 0) {
            const text = options.goPath === undefined ? "Done." : ANSWER;
            // Codex marks some closing messages as commentary, as the second one here.
            items = [message(text, closed ? "commentary" : "final_answer")];
            closed = true;
          } else {
            asked += 1;
            if (asked <= options.refusals) {
              items = null;
            } else {
              await free.promise;
              const handed = inlineDelivery(delivered[0]!);
              assert.isDefined(handed);
              const batches = handed![0]["batches"] as ReadonlyArray<{
                readonly events: ReadonlyArray<{
                  readonly answer?: { readonly ref?: string };
                }>;
              }>;
              const refs = batches.flatMap((b) =>
                b.events
                  .map((ev) => ev.answer?.ref)
                  .filter((ref): ref is string => typeof ref === "string"),
              );
              assert.strictEqual(refs.length, 1);
              let command = `leaf thread reply ${refs[0]} --done --text '${ANSWER}'`;
              const announced: Array<Readonly<Record<string, unknown>>> = [];
              if (options.goPath !== undefined) {
                announced.push(message(ANNOUNCED, "commentary"));
                command = `until [ -e ${shellQuote(options.goPath)} ]; do sleep 0.05; done`;
              }
              const call = {
                type: "custom_tool_call",
                id: "ctc_1",
                call_id: "call_1",
                name: "exec",
                input: `await tools.exec_command(${JSON.stringify({ cmd: command })})`,
              };
              items = [...announced, call];
            }
          }

          if (items === null) {
            return new Response(null, {
              status: 429,
              headers: { "Retry-After": "1" },
            });
          }

          const response = { id: "resp_1", usage: null };
          const events = [
            { type: "response.created", response },
            ...items.map((item) => ({ type: "response.output_item.done", item })),
            { type: "response.completed", response },
          ];
          const sse = events
            .map((ev) => `event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`)
            .join("");
          return new Response(sse, {
            status: 200,
            headers: { "Content-Type": "text/event-stream" },
          });
        },
      }),
    ),
    (srv) =>
      Effect.sync(() => free.resolve()).pipe(
        Effect.andThen(Effect.promise(() => srv.stop(true))),
      ),
  );

  return {
    url: `http://127.0.0.1:${server.port}/v1`,
    asked: () => asked,
    release: Effect.sync(() => free.resolve()),
  };
});

describe("worker/server/container-journeys", () => {
  for (const progress of ["", "Reading the page."]) {
    it.live(
      `answers a comment cut off by a release upload in the next container (progress=${JSON.stringify(progress)})`,
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const store = yield* startFakePageStore();
          const fakeDir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-fake-codex-",
          });
          yield* installFakeCodex(pathService.join(fakeDir, "bin"));
          const containers = yield* makeContainers({
            store,
            codexDir: pathService.join(fakeDir, "bin"),
          });

          const old = yield* containers.start("works", { PROGRESS: progress });
          const commentId = yield* containers.comment(old);

          yield* eventually(
            Effect.sync(() => {
              const opened = containers
                .storedEvents()
                .some(
                  (ev) =>
                    ev.kind === "pickup" &&
                    ev.phase === "opened" &&
                    ev.events?.includes(commentId),
                );
              if (!opened) return undefined;
              if (progress && containers.storedReplies().length === 0) return undefined;
              return true;
            }),
          );

          store.state.release = UPLOADED_RELEASE;
          yield* old.kill("SIGTERM");
          assert.deepStrictEqual(yield* old.exitStatus, {
            _tag: "Exited",
            code: ChildProcessSpawner.ExitCode(0),
          });
          assert.isAbove(
            old.records("page_publication_failed").length,
            0,
            old.logText(),
          );
          assert.deepStrictEqual(
            containers.storedReplies().map((r) => r.text),
            progress ? [progress] : [],
          );

          yield* containers.start("answers");
          const answered = yield* eventually(
            Effect.sync(() =>
              containers.storedReplies().find((r) => r.ephemeral !== true),
            ),
          );
          assert.strictEqual(answered.responds, commentId);
          assert.strictEqual(answered.text, ANSWER);
          assert.isUndefined(answered.failure);
          yield* eventually(
            Effect.sync(() => (containers.savesNews() ? true : undefined)),
          );
        }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    );
  }

  for (const endsAt of ["thread/start", "turn/start"] as const) {
    it.live(
      `retries a comment that crashes its containers once and then writes startup_failed (endsAt=${endsAt})`,
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const store = yield* startFakePageStore();
          const fakeDir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-crash-codex-",
          });
          yield* installFakeCodex(pathService.join(fakeDir, "bin"));
          const containers = yield* makeContainers({
            store,
            codexDir: pathService.join(fakeDir, "bin"),
          });

          const first = yield* containers.start(endsAt);
          const commentId = yield* containers.comment(first);
          assert.deepStrictEqual(yield* first.exitStatus, {
            _tag: "Signaled",
            signal: "SIGUSR1",
          });
          assert.isFalse(containers.savesNews());

          const second = yield* containers.start(endsAt);
          assert.deepStrictEqual(yield* second.exitStatus, {
            _tag: "Signaled",
            signal: "SIGUSR1",
          });
          const started = second.records("container_start_received");
          assert.strictEqual(started.length, 1, second.logText());
          assert.strictEqual(started[0]!["eventId"], commentId);
          assert.deepStrictEqual(containers.storedReplies(), []);
          assert.isFalse(containers.savesNews());

          const third = yield* containers.start(endsAt);
          yield* eventually(
            Effect.sync(() => (containers.savesNews() ? true : undefined)),
          );
          assert.deepStrictEqual(third.records("container_start_received"), []);
          const replies = containers.storedReplies();
          assert.strictEqual(replies.length, 1);
          assert.strictEqual(replies[0]!.responds, commentId);
          assert.strictEqual(replies[0]!.failure, "startup_failed");
          assert.isTrue(yield* third.isRunning);
        }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    );
  }

  const startRealCodexContainer = Effect.fnUntraced(function* (options: {
    readonly refusals: number;
    readonly holdBeforeAnswer: boolean;
    readonly goPath?: string | undefined;
  }) {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const rootDir = yield* pluginRoot();
    const codexBin = pathService.join(rootDir, "node_modules", ".bin", "codex");
    assert.isTrue(
      yield* fs.exists(codexBin),
      `expected installed codex binary at ${codexBin}`,
    );

    const model = yield* startFakeOpenAiModel(options);
    const store = yield* startFakePageStore();
    const containers = yield* makeContainers({
      store,
      codexDir: pathService.dirname(codexBin),
    });

    const codexHome = pathService.join(containers.tempRoot, "codex-home");
    yield* fs.makeDirectory(codexHome, { recursive: true });
    const providerHeader = "[model_providers.leaf-http]\n";
    const baseConfig = yield* fs.readFileString(
      pathService.join(rootDir, "worker", "codex-config.toml"),
    );
    assert.include(baseConfig, providerHeader);
    yield* fs.writeFileString(
      pathService.join(codexHome, "config.toml"),
      baseConfig.replace(
        providerHeader,
        `${providerHeader}base_url = "${model.url}"\n`,
      ),
    );
    // The image installs Leaf as a plugin, which registers these.
    const hooks = yield* fs.readFileString(
      pathService.join(rootDir, "hooks/codex.json"),
    );
    yield* fs.writeFileString(
      pathService.join(codexHome, "hooks.json"),
      hooks.replaceAll("$PLUGIN_ROOT", rootDir),
    );

    const container = yield* containers.start("real", {
      CODEX_HOME: codexHome,
      OPENAI_API_KEY: "stand-in",
    });

    return { model, store, containers, container };
  });

  it.live(
    "shows a visitor that the demo is crowded while the rate limit holds up real Codex",
    () =>
      Effect.gen(function* () {
        const { model, containers, container } = yield* startRealCodexContainer({
          refusals: 2,
          holdBeforeAnswer: true,
        });
        const commentId = yield* containers.comment(container);

        const [progress] = yield* eventually(
          Effect.sync(() => {
            const replies = containers.storedReplies();
            return model.asked() === 3 && replies.length > 0 ? replies : undefined;
          }),
        );
        assert.strictEqual(progress!.parent, commentId);
        assert.deepStrictEqual(yield* shownAgentReplies(container.pageUrl), [
          [CROWDED, null],
        ]);

        yield* model.release;
        const replies = yield* eventually(
          Effect.sync(() => {
            const current = containers.storedReplies();
            return current.length === 3 ? current : undefined;
          }),
        );
        const answer = replies[1]!;
        assert.strictEqual(answer.responds, commentId);
        assert.deepStrictEqual(yield* shownAgentReplies(container.pageUrl), [
          [CROWDED, answer.id],
          [ANSWER, null],
          [DEMO_LINE, null],
        ]);
        yield* eventually(
          Effect.sync(() => (containers.savesNews() ? true : undefined)),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "shows a visitor what real Codex will change, then its final messages as the answers",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const gateDir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-commentary-gate-",
        });
        const goPath = pathService.join(gateDir, "go");

        const { containers, container } = yield* startRealCodexContainer({
          refusals: 0,
          holdBeforeAnswer: false,
          goPath,
        });
        const commentId = yield* containers.comment(container);

        const [progress] = yield* eventually(
          Effect.sync(() => {
            const replies = containers.storedReplies();
            return replies.length > 0 ? replies : undefined;
          }),
        );
        assert.strictEqual(progress!.parent, commentId);
        assert.deepStrictEqual(yield* shownAgentReplies(container.pageUrl), [
          [ANNOUNCED, null],
        ]);

        yield* fs.writeFileString(goPath, "");
        yield* eventually(
          Effect.sync(() =>
            container.records("turn_following_ended").length > 0 ? true : undefined,
          ),
        );
        const replies = yield* eventually(
          Effect.sync(() => {
            const current = containers.storedReplies();
            return current.length === 3 ? current : undefined;
          }),
        );
        const answer = replies[1]!;
        assert.strictEqual(answer.responds, commentId);
        assert.deepStrictEqual(yield* shownAgentReplies(container.pageUrl), [
          [ANNOUNCED, answer.id],
          [ANSWER, null],
          [DEMO_LINE, null],
        ]);

        const next = yield* containers.comment(container);
        yield* eventually(
          Effect.sync(() =>
            containers.storedReplies().some((r) => r.responds === next)
              ? true
              : undefined,
          ),
        );
        yield* eventually(
          Effect.sync(() =>
            container.records("turn_following_ended").length > 1 ? true : undefined,
          ),
        );
        assert.deepStrictEqual(
          containers
            .storedReplies()
            .filter((r) => r.ephemeral !== true)
            .map((r) => [r.text, r.responds]),
          [
            [ANSWER, commentId],
            [DEMO_LINE, undefined],
            [ANSWER, next],
          ],
        );
        yield* eventually(
          Effect.sync(() => (containers.savesNews() ? true : undefined)),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
