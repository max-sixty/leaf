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
      { runBridgeClient, runBridgeServe },
      { LiveBridgeLayer },
      { writeFdLineQuiet },
      { runMain },
      { sandboxRefusal },
    ] = await Promise.all([
      import("@effect/platform-bun"),
      import("effect"),
      import("./agents/bridge"),
      import("./agents/live-layer"),
      import("./platform/fs-ops"),
      import("./platform/run-main"),
      import("./platform/sandbox"),
    ]);

    const args = rawArgs.slice(1);
    runMain(
      Effect.gen(function* () {
        if (first === "_bridge-serve") return yield* runBridgeServe(args);
        const exitCode = yield* runBridgeClient(args);
        if (exitCode !== 0) process.exitCode = exitCode;
      }).pipe(
        // Ahead of the report, since making the state home can fail too.
        Effect.provide(LiveBridgeLayer),
        Effect.tapCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : sandboxRefusal(Cause.squash(cause)).pipe(
                Effect.flatMap((refusal) =>
                  refusal === undefined
                    ? Effect.logError(cause)
                    : writeFdLineQuiet(2, `leaf: ${refusal}`),
                ),
              ),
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
