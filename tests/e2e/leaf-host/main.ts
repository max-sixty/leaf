/**
 * One Bun process per Playwright or Python test worker that serves its tests' pages,
 * runs the page, data and thread commands the harness needs, and drives the server-only
 * thread, delivery, and Codex-claim calls that have no CLI flag, through the modules
 * `bin/leaf` runs. A `leaf` process compiles Leaf's source and reads all it ships again each time
 * it starts, which took longer than most tests' own steps.
 *
 * Tests share only what no test can change: the loaded copy of Leaf and the serving
 * runtime prepared from it. Every service that holds a page, log, session or state home
 * is built anew for each request, from the environment the request brings
 * (`harness-isolation.spec.ts`). A program that Leaf starts from here has the worker's
 * environment instead, so a test of one gives its page a persistent lifetime, whose
 * server is a process of its own.
 *
 * `tests/e2e/harness/leaf-host.ts` is the TypeScript end (Node IPC channel), and
 * `tests/render_harness.py` is the Python end (NDJSON on stdin + `--reply-fd`). The
 * process ends when its channel or stdin closes.
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { BunServices } from "@effect/platform-bun";
import {
  Cause,
  Clock,
  ConfigProvider,
  DateTime,
  Effect,
  Exit,
  Layer,
  Option,
  Scope,
} from "effect";
import { Command } from "effect/cli";
import type {
  HostAnswer,
  HostComposedDoc,
  HostRequest,
  HostSessionEnv,
} from "./messages.ts";
import { composeProductDoc, mediaUrl } from "../../../dev/ts/lib/docs.ts";
import { pinnedAssets } from "../../../dev/ts/lib/leaf-assets.ts";
import {
  type LeafRunner,
  namedSource,
  preparePage,
  readFixture,
} from "../../../dev/ts/lib/page-fixtures.ts";
import { runChecked } from "../../../dev/ts/lib/process.ts";
import { Claims } from "../../../server/agents/claims.ts";
import { Delivery } from "../../../server/agents/delivery.ts";
import { Sessions } from "../../../server/agents/sessions.ts";
import { Thread } from "../../../server/agents/thread.ts";
import { dataCommand } from "../../../server/commands/data.ts";
import { pageCommand } from "../../../server/commands/page-events.ts";
import { threadCommand } from "../../../server/commands/thread.ts";
import { LiveLayer } from "../../../server/live-layer.ts";
import { startTemporaryPageServer } from "../../../server/pages/hosting.ts";
import { renewForCommand } from "../../../server/pages/renewal.ts";
import { runLeafCommand } from "../../../server/platform/cli-presenter.ts";
import { writeRawFd } from "../../../server/platform/fs-ops.ts";
import { Leases, WAITER_LOCK } from "../../../server/platform/leases.ts";
import { SignalExit } from "../../../server/platform/run-main.ts";
import { randomHex } from "../../../server/platform/util.ts";
import { initialTailState, readTail } from "../../../server/records/events.ts";
import { withPageTransaction } from "../../../server/records/transaction.ts";
import { outputFindings } from "../../../server/render/output-findings.ts";
import { ServingRuntime } from "../../../server/serving/runtime.ts";
import { WakeNotifier } from "../../../server/serving/services.ts";
import type { ComposedRegistry } from "../../../server/source/registry.ts";
import { LoadedCopyLayer } from "../../../server/storage/loaded-copy.ts";
import { StateHome } from "../../../server/storage/state-home.ts";

const leafCommand = Command.make("leaf").pipe(
  Command.withSubcommands([pageCommand, dataCommand, threadCommand]),
);

const PageLayer = WakeNotifier.liveLayer.pipe(Layer.provideMerge(LiveLayer));

const shared = await Effect.runPromise(
  Layer.buildWithScope(
    ServingRuntime.layer.pipe(
      Layer.provideMerge(LoadedCopyLayer),
      Layer.provideMerge(BunServices.layer),
    ),
    Scope.makeUnsafe(),
  ),
);

const liveClock = Clock.Clock.defaultValue();
let fixedClockMs: number | null = null;
const hostClock: Clock.Clock = Object.assign(Object.create(liveClock) as Clock.Clock, {
  currentTimeMillisUnsafe: () => fixedClockMs ?? liveClock.currentTimeMillisUnsafe(),
  currentTimeMillis: Effect.sync(
    () => fixedClockMs ?? liveClock.currentTimeMillisUnsafe(),
  ),
});

/** Runs `effect` as a `leaf` process with `env` would, over the shared copy of Leaf. */
const inSession = <A, E, R>(env: HostSessionEnv, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    // Otherwise a layer that the shared runtime was built from, such as the revision
    // cache, would come from there.
    Effect.provideService(Layer.CurrentMemoMap, Layer.makeMemoMapUnsafe()),
    Effect.provideService(
      ConfigProvider.ConfigProvider,
      ConfigProvider.fromEnvRecord(env),
    ),
    Effect.provideService(Clock.Clock, hostClock),
    Effect.provideContext(shared),
  );

const withLive = <A, E, R>(env: HostSessionEnv, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provide(LiveLayer), (provided) => inSession(env, provided));

const servers = new Map<string, Scope.Closeable>();
const waitLeases = new Map<string, Scope.Closeable>();

const closing = (scopes: Map<string, Scope.Closeable>, key: string) => {
  const scope = scopes.get(key);
  scopes.delete(key);
  return scope === undefined
    ? Effect.succeed("")
    : Scope.close(scope, Exit.void).pipe(Effect.as(""));
};

const answer = (request: HostRequest): Effect.Effect<string, unknown> => {
  switch (request.op) {
    case "run": {
      const out: Array<string> = [];
      const say = (line: string) => Effect.sync(() => void out.push(line));
      return runLeafCommand(leafCommand, request.args, {
        writeStdout: say,
        writeStderr: say,
      }).pipe(
        Effect.provideService(
          SignalExit,
          SignalExit.of({
            setExitCode: () => Effect.void,
            receivedSignal: Effect.undefined,
          }),
        ),
        (command) => inSession(request.env, command),
        Effect.flatMap(({ exitCode }) =>
          exitCode === 0
            ? Effect.succeed(out.join("\n"))
            : Effect.fail(`exit code ${exitCode}\n${out.join("\n")}`),
        ),
      );
    }
    case "events":
      return inSession(
        request.env,
        readTail(`${request.pageDir}/events.jsonl`, initialTailState(), 0),
      ).pipe(Effect.map(({ events }) => JSON.stringify(events)));
    case "serve": {
      const scope = Scope.makeUnsafe();
      const start = renewForCommand(request.pageDir).pipe(
        Effect.andThen(
          startTemporaryPageServer(request.pageDir, {
            token: request.token,
            port: request.port,
            publication: request.publication,
          }),
        ),
      );
      // The page's services live in its server's scope, since a running page works on in
      // theirs, as when Leaf names a thread.
      return Layer.buildWithScope(PageLayer, scope).pipe(
        Effect.flatMap((services) => Effect.provideContext(start, services)),
        Scope.provide(scope),
        (serving) => inSession(request.env, serving),
        Effect.map(({ url }) => {
          servers.set(url, scope);
          return url;
        }),
      );
    }
    case "outputFindings":
      return Effect.succeed(
        JSON.stringify(
          outputFindings(request.outputs, request.registry as ComposedRegistry),
        ),
      );
    case "stop":
      return closing(servers, request.url);
    case "setClock":
      return Effect.sync(() => {
        fixedClockMs = request.timeMs;
        return "";
      });
    case "postReply":
      return withLive(
        request.env,
        Thread.use((t) =>
          t.postReply(request.pageDir, request.address, request.options),
        ),
      ).pipe(Effect.map((record) => JSON.stringify(record)));
    case "failAnswer":
      return withLive(
        request.env,
        Thread.use((t) =>
          t.failAnswer(
            request.pageDir,
            request.responds,
            "turn_failed",
            "The agent's turn ended without an answer to this message. Send it again to retry.",
            { attempt: "the-failed-attempt" },
          ),
        ),
      ).pipe(Effect.map((record) => JSON.stringify(record)));
    case "freezeEvent":
      return withLive(
        request.env,
        Delivery.use((delivery) =>
          withPageTransaction(request.pageDir, {}, (txn) =>
            delivery.batchData(request.pageDir, txn, [
              txn.events.find((e) => e.id === request.eventId)!,
            ]),
          ),
        ),
      ).pipe(Effect.map((batch) => JSON.stringify(batch)));
    case "pickUp":
      return withLive(
        request.env,
        Delivery.use((delivery) =>
          withPageTransaction(request.pageDir, {}, (txn) =>
            delivery.recordPickup(
              txn,
              request.eventIds.map((id) => txn.events.find((e) => e.id === id)!),
            ),
          ),
        ),
      ).pipe(Effect.as(""));
    case "prepareAuthored": {
      const runLeaf: LeafRunner = (args, stdin) =>
        runChecked(path.resolve("bin/leaf"), args, {
          env: request.env,
          label: `leaf ${args.join(" ")}`,
          ...(stdin === undefined ? {} : { stdin }),
        });
      return withLive(
        request.env,
        Effect.gen(function* () {
          const source = fs.existsSync(request.source)
            ? request.source
            : yield* namedSource(request.source);
          const fixture = yield* readFixture(source, { runLeaf });
          const { versions } = yield* preparePage(request.pageDir, fixture, runLeaf, {
            currentNote: "t",
          });
          return String(versions);
        }),
      );
    }
    case "composeDoc":
      return withLive(
        request.env,
        Effect.gen(function* () {
          const markup = fs.readFileSync(request.source, "utf8");
          const html = yield* composeProductDoc(request.source, markup);
          const media = fs
            .globSync(path.join(yield* pinnedAssets(), "examples", "example-*.jpg"))
            .map((file) => [mediaUrl(file), file] as const)
            .filter(([url]) => html.includes(url));
          const composed: HostComposedDoc = { html, media: Object.fromEntries(media) };
          return JSON.stringify(composed);
        }),
      );
    case "takeWaitLease": {
      const scope = Scope.makeUnsafe();
      return withLive(
        request.env,
        Leases.use((leases) =>
          leases.takeLease(path.join(request.pageDir, WAITER_LOCK)),
        ),
      ).pipe(
        Scope.provide(scope),
        Effect.flatMap(Effect.fromOption),
        Effect.map(() => {
          waitLeases.set(request.pageDir, scope);
          return "";
        }),
      );
    }
    case "releaseWaitLease":
      return closing(waitLeases, request.pageDir);
    case "claimCodex": {
      const scope = servers.get(request.url)!;
      const acquire = Effect.gen(function* () {
        const sessions = yield* Sessions;
        const claims = yield* Claims;
        const leases = yield* Leases;
        const home = yield* StateHome;
        const session = yield* sessions.ensure("codex-thread", {
          kind: "pid",
          pid: process.pid,
        });
        yield* claims.publish(request.pageDir, {
          page: request.pageDir,
          id: "codex-thread",
          harness: "codex",
          agent: "Codex",
          cwd: process.cwd(),
          ts: yield* DateTime.now,
          generation: session.generation,
          acquisition: randomHex(16),
        });
        Option.getOrThrow(
          yield* leases.takeLease(home.sessionLeasePath("codex-thread", "wait")),
        );
        yield* withPageTransaction(request.pageDir, {}, (txn) =>
          txn.appendAdmitted(
            { kind: "handover", author: "agent" },
            { voice: { agent: "Codex", session: "codex-thread" } },
          ),
        );
      });
      return Layer.buildWithScope(LiveLayer, scope).pipe(
        Effect.flatMap((services) => Effect.provideContext(acquire, services)),
        Scope.provide(scope),
        (claiming) => inSession(request.env, claiming),
        Effect.as(""),
      );
    }
  }
};

const toAnswer = (id: number, exit: Exit.Exit<string, unknown>): HostAnswer =>
  Exit.isSuccess(exit)
    ? { id, value: exit.value }
    : { id, error: Cause.pretty(exit.cause) };

if (typeof process.send === "function") {
  process.on("disconnect", () => process.exit());
  process.on("message", (request: HostRequest) => {
    void Effect.runPromiseExit(answer(request)).then((exit) =>
      process.send!(toAnswer(request.id, exit)),
    );
  });
} else {
  const replyFd = Number(process.argv[process.argv.indexOf("--reply-fd") + 1]);
  const encoder = new TextEncoder();
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    const request = JSON.parse(line) as HostRequest;
    void Effect.runPromise(
      Effect.exit(answer(request)).pipe(
        Effect.flatMap((exit) =>
          writeRawFd(
            replyFd,
            encoder.encode(`${JSON.stringify(toAnswer(request.id, exit))}\n`),
          ),
        ),
        Effect.ignore,
      ),
    );
  });
  rl.on("close", () => process.exit());
}
