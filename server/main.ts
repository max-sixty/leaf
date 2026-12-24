/**
 * Bun + Effect v4 CLI entrypoint for Leaf (`bun server/main.ts ...`).
 *
 * Enforces the Bun version floor and answers `--root` / `--version` before
 * importing `effect`, then dynamically imports only the invoked top-level
 * subcommand module so hooks and lightweight CLI calls avoid loading unrelated
 * serving, browser, and command graphs.
 */
import kernelRegistry from "../browser/runtime/kernel-registry.json";
import { enforceBunFloor, handleFastMainFlags } from "./platform/fast-entry";

const rawArgs = process.argv.slice(2);
const protocol = kernelRegistry.$events.protocol;

if (!enforceBunFloor(rawArgs) && !handleFastMainFlags(rawArgs, protocol)) {
  const first = rawArgs[0];

  if (first === "_bridge-run" || first === "_bridge-serve") {
    const [
      { BunServices },
      { Cause, Effect, Layer, References },
      { runBridgeClient, runBridgeServe },
      { LiveAgentsLayer },
      { runMain },
    ] = await Promise.all([
      import("@effect/platform-bun"),
      import("effect"),
      import("./agents/bridge"),
      import("./agents/live-layer"),
      import("./platform/run-main"),
    ]);

    const bridgeRuntimeLayer = LiveAgentsLayer.pipe(
      Layer.provideMerge(BunServices.layer),
    );
    if (first === "_bridge-run") {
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
          Effect.provide(bridgeRuntimeLayer),
        ),
        { disableErrorReporting: true },
      );
    } else {
      runMain(
        runBridgeServe(rawArgs.slice(1)).pipe(
          Effect.tapCause((cause) =>
            Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError(cause),
          ),
          Effect.provideService(References.LogToStderr, true),
          Effect.provide(bridgeRuntimeLayer),
        ),
        { disableErrorReporting: true },
      );
    }
  } else {
    const [
      { BunServices },
      { Config, Effect, Option },
      { Command, Flag, GlobalFlag },
      { runLeafCliMain },
      { HARNESS_SESSION_ENV_VARS },
      { stdoutIsTty, writeFdLine },
      { pluginRoot },
    ] = await Promise.all([
      import("@effect/platform-bun"),
      import("effect"),
      import("effect/cli"),
      import("./platform/cli-presenter"),
      import("./platform/env"),
      import("./platform/fs-ops"),
      import("./storage/files"),
    ]);

    const loadSubcommand = async (name: string) => {
      switch (name) {
        case "server":
          return (await import("./commands/server")).serverCommand;
        case "page":
          return (await import("./commands/page-events")).pageCommand;
        case "package":
          return (await import("./commands/package")).packageCommand;
        case "data":
          return (await import("./commands/data")).dataCommand;
        case "file":
          return (await import("./commands/file")).fileCommand;
        case "connection":
          return (await import("./commands/page-export")).connectionCommand;
        case "session":
          return (await import("./commands/session")).sessionCommand;
        case "delivery":
          return (await import("./commands/delivery")).deliveryCommand;
        case "thread":
          return (await import("./commands/thread")).threadCommand;
        case "task":
          return (await import("./commands/task")).taskCommand;
        case "wait":
          return (await import("./commands/wait")).waitCommand;
        case "hook":
          return (await import("./commands/hook")).hookCommand;
        case "session-end":
          return (await import("./commands/hook")).sessionEndCommand;
        case "codex":
          return (await import("./commands/hook")).codexCommand;
        case "mcp":
          return (await import("./agents/mcp")).mcpCommand;
        default:
          return undefined;
      }
    };

    const loadAllSubcommands = async () => {
      const [
        { serverCommand },
        { pageCommand },
        { packageCommand },
        { dataCommand },
        { fileCommand },
        { connectionCommand },
        { sessionCommand },
        { deliveryCommand },
        { threadCommand },
        { taskCommand },
        { waitCommand },
        { hookCommand, sessionEndCommand, codexCommand },
        { mcpCommand },
      ] = await Promise.all([
        import("./commands/server"),
        import("./commands/page-events"),
        import("./commands/package"),
        import("./commands/data"),
        import("./commands/file"),
        import("./commands/page-export"),
        import("./commands/session"),
        import("./commands/delivery"),
        import("./commands/thread"),
        import("./commands/task"),
        import("./commands/wait"),
        import("./commands/hook"),
        import("./agents/mcp"),
      ]);
      return [
        serverCommand,
        pageCommand,
        packageCommand,
        dataCommand,
        fileCommand,
        connectionCommand,
        sessionCommand,
        deliveryCommand,
        threadCommand,
        taskCommand,
        waitCommand,
        hookCommand,
        sessionEndCommand,
        codexCommand,
        mcpCommand,
      ] as const;
    };

    const single = first !== undefined ? await loadSubcommand(first) : undefined;
    const subcommands = single !== undefined ? [single] : await loadAllSubcommands();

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
        "Build and run interactive pages a session shares with its user.",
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

    runLeafCliMain(leafCommand, rawArgs, {
      version: `effect-v4/protocol-${protocol}`,
      prettyJson: Effect.gen(function* () {
        return (yield* stdoutIsTty) && !(yield* inHarnessSession);
      }),
    });
  }
}
