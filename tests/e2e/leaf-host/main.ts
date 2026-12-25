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
import { Cause, ConfigProvider, Effect, Exit, Layer, Scope } from "effect";
import { Command } from "effect/cli";
import type { HostAnswer, HostRequest, HostSessionEnv } from "./messages.ts";
import { dataCommand } from "../../../server/commands/data.ts";
import { pageCommand } from "../../../server/commands/page-events.ts";
import { LiveLayer } from "../../../server/live-layer.ts";
import { startTemporaryPageServer } from "../../../server/pages/hosting.ts";
import { renewForCommand } from "../../../server/pages/renewal.ts";
import { runLeafCommand } from "../../../server/platform/cli-presenter.ts";
import { SignalExit } from "../../../server/platform/run-main.ts";
import { initialTailState, readTail } from "../../../server/records/events.ts";
import { ServingRuntime } from "../../../server/serving/runtime.ts";
import { WakeNotifier } from "../../../server/serving/services.ts";
import { LoadedCopyLayer } from "../../../server/storage/loaded-copy.ts";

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
    case "stop":
      return Scope.close(servers.get(request.url)!, Exit.void).pipe(Effect.as(""));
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
