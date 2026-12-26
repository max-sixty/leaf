/**
 * One Bun process per Playwright worker that serves its tests' pages, runs the page and
 * data commands the harness needs, and drives the server-only thread, delivery, and
 * Codex-claim calls that have no CLI flag, through the modules `bin/leaf` runs. A `leaf`
 * process compiles Leaf's source and reads all it ships again each time it starts, which
 * took longer than most tests' own steps.
 *
 * Tests share only what no test can change: the loaded copy of Leaf and the serving
 * runtime prepared from it. Every service that holds a page, log, session or state home
 * is built anew for each request, from the environment the request brings
 * (`harness-isolation.spec.ts`). A program that Leaf starts from here has the worker's
 * environment instead, so a test of one gives its page a persistent lifetime, whose
 * server is a process of its own.
 *
 * `tests/e2e/harness/leaf-host.ts` is the other end. Requests and answers are messages
 * on Node's IPC channel, and the process ends when the channel closes.
 */
import { BunServices } from "@effect/platform-bun";
import {
  Cause,
  ConfigProvider,
  DateTime,
  Effect,
  Exit,
  Layer,
  Option,
  Scope,
} from "effect";
import { Command } from "effect/cli";
import type { HostAnswer, HostRequest, HostSessionEnv } from "./messages.ts";
import { Claims } from "../../../server/agents/claims.ts";
import { Delivery } from "../../../server/agents/delivery.ts";
import { Sessions } from "../../../server/agents/sessions.ts";
import { Thread } from "../../../server/agents/thread.ts";
import { dataCommand } from "../../../server/commands/data.ts";
import { pageCommand } from "../../../server/commands/page-events.ts";
import { LiveLayer } from "../../../server/live-layer.ts";
import { startTemporaryPageServer } from "../../../server/pages/hosting.ts";
import { renewForCommand } from "../../../server/pages/renewal.ts";
import { capturePageSnapshot } from "../../../server/pages/snapshot.ts";
import { runLeafCommand } from "../../../server/platform/cli-presenter.ts";
import { Leases } from "../../../server/platform/leases.ts";
import { SignalExit } from "../../../server/platform/run-main.ts";
import { randomHex } from "../../../server/platform/util.ts";
import {
  initialTailState,
  readEvents,
  readTail,
} from "../../../server/records/events.ts";
import { withPageTransaction } from "../../../server/records/transaction.ts";
import { liveOtherPageOrigins } from "../../../server/render/check.ts";
import type { OutputReading } from "../../../server/render/findings.ts";
import { outputFindings } from "../../../server/render/output-findings.ts";
import { startPageServer } from "../../../server/serving/page-server.ts";
import { ServingRuntime } from "../../../server/serving/runtime.ts";
import { WakeNotifier } from "../../../server/serving/services.ts";
import type { ComposedRegistry } from "../../../server/source/registry.ts";
import { latestRevision, loadRevision } from "../../../server/source/revisions.ts";
import { LoadedCopyLayer } from "../../../server/storage/loaded-copy.ts";
import { StateHome } from "../../../server/storage/state-home.ts";

const leafCommand = Command.make("leaf").pipe(
  Command.withSubcommands([pageCommand, dataCommand]),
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
    Effect.provideContext(shared),
  );

const withLive = <A, E, R>(env: HostSessionEnv, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provide(LiveLayer), (provided) => inSession(env, provided));

const servers = new Map<string, Scope.Closeable>();

const answer = (request: HostRequest): Effect.Effect<string, unknown> => {
  switch (request.op) {
    case "run": {
      const out: Array<string> = [];
      const say = (line: string) => Effect.sync(() => void out.push(line));
      return runLeafCommand(leafCommand, request.args, {
        version: "e2e",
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
        Effect.andThen(startTemporaryPageServer(request.pageDir)),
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
    case "preview": {
      const scope = Scope.makeUnsafe();
      const start = Effect.gen(function* () {
        const events = yield* readEvents(request.pageDir);
        const revision = latestRevision(events);
        if (revision === null) {
          return yield* Effect.fail(`no revision in ${request.pageDir}`);
        }
        const loaded = yield* loadRevision(request.pageDir, revision, events);
        const snapshot = yield* capturePageSnapshot(
          request.pageDir,
          loaded.reading.document,
          revision,
          { url: "/", artifact: loaded.artifact, events },
        );
        return yield* startPageServer({
          mode: "preview",
          snapshot: snapshot.sourceInput,
          host: "127.0.0.1",
          port: 0,
        });
      });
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
    case "liveOrigins":
      return withLive(request.env, liveOtherPageOrigins()).pipe(
        Effect.map((origins) => JSON.stringify(origins)),
      );
    case "outputFindings":
      return Effect.succeed(
        JSON.stringify(
          outputFindings(
            request.outputs as readonly OutputReading[],
            request.registry as ComposedRegistry,
          ),
        ),
      );
    case "stop":
      return Scope.close(servers.get(request.url)!, Exit.void).pipe(Effect.as(""));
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

process.on("disconnect", () => process.exit());
process.on("message", (request: HostRequest) => {
  void Effect.runPromiseExit(answer(request)).then((exit) =>
    process.send!(
      (Exit.isSuccess(exit)
        ? { id: request.id, value: exit.value }
        : { id: request.id, error: Cause.pretty(exit.cause) }) satisfies HostAnswer,
    ),
  );
});
