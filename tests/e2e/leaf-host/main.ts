/**
 * One Bun process per Playwright worker that serves its tests' pages and runs the page
 * commands the harness itself needs, through the modules `bin/leaf` runs. A `leaf`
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
  Path,
  Scope,
} from "effect";
import { Command } from "effect/cli";
import type { HostAnswer, HostRequest, HostSessionEnv } from "./messages.ts";
import { Claims } from "../../../server/agents/claims.ts";
import { Delivery, presented } from "../../../server/agents/delivery.ts";
import { Sessions } from "../../../server/agents/sessions.ts";
import { Thread } from "../../../server/agents/thread.ts";
import { dataCommand } from "../../../server/commands/data.ts";
import { pageCommand } from "../../../server/commands/page-events.ts";
import { taskCommand } from "../../../server/commands/task.ts";
import { LiveLayer } from "../../../server/live-layer.ts";
import { startTemporaryPageServer } from "../../../server/pages/hosting.ts";
import { renewForCommand } from "../../../server/pages/renewal.ts";
import { runLeafCommand } from "../../../server/platform/cli-presenter.ts";
import { Leases } from "../../../server/platform/leases.ts";
import { SignalExit } from "../../../server/platform/run-main.ts";
import { randomHex, shellQuote } from "../../../server/platform/util.ts";
import { initialTailState, readTail } from "../../../server/records/events.ts";
import { readObservations } from "../../../server/records/observations.ts";
import { withPageTransaction } from "../../../server/records/transaction.ts";
import { ServingRuntime } from "../../../server/serving/runtime.ts";
import { WakeNotifier } from "../../../server/serving/services.ts";
import { canonicalPath } from "../../../server/storage/files.ts";
import { LoadedCopyLayer } from "../../../server/storage/loaded-copy.ts";
import { StateHome } from "../../../server/storage/state-home.ts";

const leafCommand = Command.make("leaf").pipe(
  Command.withSubcommands([pageCommand, dataCommand, taskCommand]),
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
const heldClaims = new Map<
  string,
  { readonly scope: Scope.Closeable; readonly env: HostSessionEnv }
>();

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
    case "observations":
      return inSession(request.env, readObservations(request.pageDir)).pipe(
        Effect.map((records) => JSON.stringify(records)),
      );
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
    case "stop":
      return Scope.close(servers.get(request.url)!, Exit.void).pipe(Effect.as(""));
    case "postReply":
      return withLive(
        request.env,
        Effect.gen(function* () {
          const thread = yield* Thread;
          const record = yield* thread.postReply(request.pageDir, request.address, {
            ...request.options,
            text: request.text,
          });
          return JSON.stringify({ id: record.id, ts: record.ts });
        }),
      );
    case "failAnswer":
      return withLive(
        request.env,
        Effect.gen(function* () {
          const thread = yield* Thread;
          const record = yield* thread.failAnswer(
            request.pageDir,
            request.responds,
            request.failure,
            request.text,
            { attempt: request.attempt },
          );
          if (record === null) {
            return yield* Effect.fail("failAnswer recorded no receipt");
          }
          return JSON.stringify({ id: record.id, ts: record.ts });
        }),
      );
    case "freezeEvent":
      return withLive(
        request.env,
        Effect.gen(function* () {
          const delivery = yield* Delivery;
          const canonical = yield* canonicalPath(request.pageDir);
          const batch = yield* withPageTransaction(canonical, {}, (txn) =>
            Effect.gen(function* () {
              const ev = txn.events.find((e) => e.id === request.eventId);
              if (ev === undefined) {
                return yield* Effect.fail(`unknown event ${request.eventId}`);
              }
              return yield* delivery.batchData(canonical, txn, [ev]);
            }),
          );
          const payload = yield* delivery.recordDelivery([batch]);
          const ack =
            `Before any other work, run \`leaf delivery ack ${payload.id}\` to acknowledge ` +
            `it. Once the batch is handled, run \`leaf wait ${shellQuote(canonical)}\`.`;
          return JSON.stringify(
            presented(
              { id: payload.id, batches: payload.batches.map((b) => ({ ...b })) },
              ack,
            ),
          );
        }),
      );
    case "claimCodex": {
      const scope = Scope.makeUnsafe();
      const acquire = Effect.gen(function* () {
        const sessions = yield* Sessions;
        const claims = yield* Claims;
        const leases = yield* Leases;
        const home = yield* StateHome;
        const pathService = yield* Path.Path;
        const session = yield* sessions.ensure("codex-thread", {
          kind: "pid",
          pid: process.pid,
        });
        yield* sessions.promptTurn("codex-thread", "turn-1");
        const canonical = yield* canonicalPath(request.pageDir);
        yield* claims.publish(request.pageDir, {
          page: canonical,
          id: "codex-thread",
          harness: "codex",
          agent: "Codex",
          cwd: pathService.resolve("."),
          ts: yield* DateTime.now,
          generation: session.generation,
          acquisition: randomHex(16),
        });
        const lease = yield* leases.takeLease(
          home.sessionLeasePath("codex-thread", "wait"),
        );
        if (Option.isNone(lease)) {
          return yield* Effect.fail("codex-thread wait lease already held");
        }
        yield* withPageTransaction(canonical, {}, (txn) =>
          txn.appendAdmitted(
            { kind: "handover", author: "agent" },
            { voice: { agent: "Codex", session: "codex-thread" } },
          ),
        );
        const token = randomHex(8);
        heldClaims.set(token, { scope, env: request.env });
        return token;
      });
      return Layer.buildWithScope(LiveLayer, scope).pipe(
        Effect.flatMap((services) => Effect.provideContext(acquire, services)),
        Scope.provide(scope),
        (claiming) => inSession(request.env, claiming),
      );
    }
    case "releaseClaim": {
      const entry = heldClaims.get(request.token);
      if (entry === undefined) return Effect.succeed("");
      heldClaims.delete(request.token);
      return withLive(
        entry.env,
        Sessions.use((sessions) => sessions.endSession("codex-thread")),
      ).pipe(
        Effect.ignore,
        Effect.andThen(Scope.close(entry.scope, Exit.void)),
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
