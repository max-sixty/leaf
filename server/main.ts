/**
 * Bun + Effect v4 CLI entrypoint for Leaf (`bun server/main.ts ...`).
 *
 * Answers `--root` before importing `effect`, then dynamically imports only the
 * invoked top-level subcommand module so hooks and lightweight CLI calls avoid loading
 * unrelated serving, browser, and command graphs.
 */
import { handleFastMainFlags } from "./platform/fast-entry";

const rawArgs = process.argv.slice(2);

// Bun compiles a bundle to bytecode only where no module awaits at its top level
// (`server/platform/build.ts`).
const main = async () => {
  if (handleFastMainFlags(rawArgs)) return;
  // A command ends before the code that Bun would optimize pays for its compiling.
  if (rawArgs[1] !== "_serve" && rawArgs[1] !== "_session") Bun.unsafe.setJITPolicy(8);

  const first = rawArgs[0];

  if (first === "--version") {
    const [
      { BunServices },
      { Effect },
      { writeFdLineQuiet },
      { installProvenance, provenanceLabel },
    ] = await Promise.all([
      import("@effect/platform-bun"),
      import("effect"),
      import("./platform/fs-ops"),
      import("./source/layer"),
    ]);
    await Effect.runPromise(
      installProvenance().pipe(
        Effect.flatMap((prov) => writeFdLineQuiet(1, `leaf ${provenanceLabel(prov)}`)),
        Effect.orDie,
        Effect.provide(BunServices.layer),
      ),
    );
  } else if (first === "_bridge-run" || first === "_bridge-serve") {
    const [
      { BunServices },
      { Cause, Effect, References },
      { refuseUnallowed, runBridgeClient, runBridgeServe },
      { LiveBridgeLayer },
      { runMain },
    ] = await Promise.all([
      import("@effect/platform-bun"),
      import("effect"),
      import("./agents/bridge"),
      import("./agents/live-layer"),
      import("./platform/run-main"),
    ]);

    const args = rawArgs.slice(1);
    runMain(
      Effect.gen(function* () {
        // Before the layer, which makes the state home and so fails in a sandbox without one.
        if (first === "_bridge-run" && (yield* refuseUnallowed)) {
          process.exitCode = 1;
          return;
        }
        yield* Effect.gen(function* () {
          if (first === "_bridge-serve") return yield* runBridgeServe(args);
          const exitCode = yield* runBridgeClient(args);
          if (exitCode !== 0) process.exitCode = exitCode;
        }).pipe(Effect.provide(LiveBridgeLayer));
      }).pipe(
        Effect.tapCause((cause) =>
          Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError(cause),
        ),
        Effect.provideService(References.LogToStderr, true),
        Effect.provide(BunServices.layer),
      ),
      { disableErrorReporting: true },
    );
  } else {
    const [{ leafCli }, { runLeafCliMain }] = await Promise.all([
      import("./commands/leaf"),
      import("./platform/cli-presenter"),
    ]);
    const { command, options } = await leafCli(first);
    runLeafCliMain(command, rawArgs, options);
  }
};

void main();
