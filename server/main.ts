/**
 * Bun + Effect v4 CLI entrypoint for Leaf (`bun server/main.ts ...`).
 *
 * Answers `--root` before importing `effect`, then dynamically imports only the
 * invoked top-level subcommand module so hooks and lightweight CLI calls avoid loading
 * unrelated serving, browser, and command graphs.
 */
import kernelRegistry from "../browser/runtime/kernel-registry.json";
import { handleFastMainFlags } from "./platform/fast-entry";

const rawArgs = process.argv.slice(2);
const protocol = kernelRegistry.$events.protocol;

// Bun compiles a bundle to bytecode only where no module awaits at its top level
// (`server/platform/build.ts`).
const main = async () => {
  if (handleFastMainFlags(rawArgs)) return;
  // A command ends before the code that Bun would optimize pays for its compiling.
  if (rawArgs[1] !== "_serve") Bun.unsafe.setJITPolicy(8);

  const first = rawArgs[0];

  if (rawArgs.length === 1 && first === "--version") {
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
    const [
      { BunServices },
      { Config, Effect, FileSystem, Layer, Option },
      { Command, Flag, GlobalFlag },
      { runLeafCliMain },
      { HARNESS_SESSION_ENV_VARS },
      { stdoutIsTty, writeFdLine },
      { pluginRoot },
      { readEnv },
    ] = await Promise.all([
      import("@effect/platform-bun"),
      import("effect"),
      import("effect/cli"),
      import("./platform/cli-presenter"),
      import("./platform/env"),
      import("./platform/fs-ops"),
      import("./storage/files"),
      import("./platform/util"),
    ]);

    const subcommandLoaders = {
      server: () => import("./commands/server").then((m) => m.serverCommand),
      page: () => import("./commands/page-events").then((m) => m.pageCommand),
      package: () => import("./commands/package").then((m) => m.packageCommand),
      data: () => import("./commands/data").then((m) => m.dataCommand),
      file: () => import("./commands/file").then((m) => m.fileCommand),
      connection: () =>
        import("./commands/page-export").then((m) => m.connectionCommand),
      session: () => import("./commands/session").then((m) => m.sessionCommand),
      delivery: () => import("./commands/delivery").then((m) => m.deliveryCommand),
      thread: () => import("./commands/thread").then((m) => m.threadCommand),
      task: () => import("./commands/task").then((m) => m.taskCommand),
      wait: () => import("./commands/wait").then((m) => m.waitCommand),
      hook: () => import("./commands/hook").then((m) => m.hookCommand),
      "session-end": () => import("./commands/hook").then((m) => m.sessionEndCommand),
      codex: () => import("./commands/hook").then((m) => m.codexCommand),
      mcp: () => import("./agents/mcp").then((m) => m.mcpCommand),
    };

    const singleLoader =
      first !== undefined && Object.hasOwn(subcommandLoaders, first)
        ? subcommandLoaders[first as keyof typeof subcommandLoaders]
        : undefined;
    const subcommands =
      singleLoader !== undefined
        ? [await singleLoader()]
        : await Promise.all(Object.values(subcommandLoaders).map((load) => load()));

    const rootFlag = GlobalFlag.Action({
      flag: Flag.Boolean("root").pipe(
        Flag.withDescription("Print the payload directory this leaf runs from."),
        Flag.withDefault(false),
      ),
      run: () =>
        pluginRoot().pipe(
          Effect.flatMap((dir) =>
            writeFdLine(1, dir).pipe(
              Effect.catchTag("BrokenPipeError", () => Effect.void),
            ),
          ),
          Effect.orDie,
          Effect.provide(BunServices.layer),
        ),
    });

    const leafCommand = Command.make("leaf").pipe(
      Command.withDescription(
        "Build and run interactive pages a session shares with its user.\n\n" +
          "PAGE is a page's directory; `leaf page list` prints each one served or claimed. Most commands print one JSON object on stdout; one that is refused prints `error` there and exits non-zero.\n\n" +
          "The Leaf skill says when to use each command and what makes a good page. It is skills/leaf/SKILL.md in the directory `leaf --root` prints, with its references/ beside it.",
      ),
      Command.withGlobalFlags([rootFlag]),
      Command.withSubcommands(subcommands),
    );

    const inHarnessSession = Effect.gen(function* () {
      for (const name of HARNESS_SESSION_ENV_VARS) {
        const value = yield* Config.option(Config.String(name)).pipe(
          Effect.orElseSucceed(() => Option.none<string>()),
        );
        if (Option.isSome(value) && value.value.length > 0) return true;
      }
      return false;
    });

    // Claude Code's module names this file (`hooks/claude-code.ts`, `noticeLeaf`) and
    // reads from its growth that the session ran `leaf` on a page, which these that Leaf
    // starts are not.
    const OWN_RUNS = new Set(["hook", "session-end", "server _serve", "page _read"]);
    const noteRan = (command: string) =>
      Effect.gen(function* () {
        const ran = yield* readEnv("LEAF_RAN");
        if (ran === undefined || OWN_RUNS.has(command)) return;
        const fs = yield* FileSystem.FileSystem;
        yield* fs.writeFileString(ran, ".", { flag: "a" });
      }).pipe(Effect.ignore, Effect.provide(BunServices.layer));

    runLeafCliMain(leafCommand, rawArgs, {
      version: `effect-v4/protocol-${protocol}`,
      prettyJson: Effect.gen(function* () {
        return (yield* stdoutIsTty) && !(yield* inHarnessSession);
      }),
      onFinish: (summary) =>
        summary.pages.length === 0
          ? Effect.void
          : Effect.promise(() =>
              Promise.all([import("./agents/live-layer"), import("./agents/page-ops")]),
            ).pipe(
              Effect.flatMap(([{ LiveAgentsLayer }, { recordCommandObservation }]) =>
                recordCommandObservation(summary).pipe(
                  Effect.provide(
                    LiveAgentsLayer.pipe(Layer.provideMerge(BunServices.layer)),
                  ),
                ),
              ),
              Effect.ignore,
              Effect.andThen(noteRan(summary.command)),
            ),
    });
  }
};

void main();
