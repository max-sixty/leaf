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
  if (rawArgs[1] !== "_serve") Bun.unsafe.setJITPolicy(8);

  const first = rawArgs[0];

  if (first === "--version") {
    const [
      { BunServices },
      { Effect },
      { writeFdLine },
      { payloadProvenance, provenanceLabel },
    ] = await Promise.all([
      import("@effect/platform-bun"),
      import("effect"),
      import("./platform/fs-ops"),
      import("./source/layer"),
    ]);
    await Effect.runPromise(
      payloadProvenance().pipe(
        Effect.flatMap((prov) =>
          writeFdLine(1, `leaf ${provenanceLabel(prov)}`).pipe(
            Effect.catchTag("BrokenPipeError", () => Effect.void),
          ),
        ),
        Effect.orDie,
        Effect.provide(BunServices.layer),
      ),
    );
  } else if (first === "_bridge-run" || first === "_bridge-serve") {
    const [
      { BunServices },
      { Cause, Effect, Layer, References },
      { runBridgeClient, runBridgeServe },
      { LiveAgentsLayer, LiveBridgeClientLayer },
      { runMain },
    ] = await Promise.all([
      import("@effect/platform-bun"),
      import("effect"),
      import("./agents/bridge"),
      import("./agents/live-layer"),
      import("./platform/run-main"),
    ]);

    if (first === "_bridge-run") {
      const bridgeClientLayer = LiveBridgeClientLayer.pipe(
        Layer.provideMerge(BunServices.layer),
      );
      runMain(
        runBridgeClient(rawArgs.slice(1)).pipe(
          Effect.tap((exitCode) =>
            Effect.sync(() => {
              if (exitCode !== 0) process.exitCode = exitCode;
            }),
          ),
          Effect.asVoid,
          Effect.tapCause((cause) =>
            Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError(cause),
          ),
          Effect.provideService(References.LogToStderr, true),
          Effect.provide(bridgeClientLayer),
        ),
        { disableErrorReporting: true },
      );
    } else {
      const bridgeServerLayer = LiveAgentsLayer.pipe(
        Layer.provideMerge(BunServices.layer),
      );
      runMain(
        runBridgeServe(rawArgs.slice(1)).pipe(
          Effect.tapCause((cause) =>
            Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError(cause),
          ),
          Effect.provideService(References.LogToStderr, true),
          Effect.provide(bridgeServerLayer),
        ),
        { disableErrorReporting: true },
      );
    }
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
