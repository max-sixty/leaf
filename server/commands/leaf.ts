/** The `leaf` command `server/main.ts` runs, with what it does as a command ends. */
import { BunServices } from "@effect/platform-bun";
import { Config, Effect, FileSystem, Layer, Option } from "effect";
import { Command, Flag } from "effect/cli";
import type { CommandObservationSummary } from "../platform/cli-presenter";
import { HARNESS_SESSION_ENV_VARS } from "../platform/env";
import { stdoutIsTty } from "../platform/fs-ops";
import { readEnv } from "../platform/util";
import { subcommandLoaders } from "./loaders";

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

const options = {
  forPerson: Effect.gen(function* () {
    return (yield* stdoutIsTty) && !(yield* inHarnessSession);
  }),
  onFinish: (summary: CommandObservationSummary) =>
    summary.pages.length === 0
      ? Effect.void
      : Effect.promise(() =>
          Promise.all([import("../agents/live-layer"), import("../agents/page-ops")]),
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
};

/** `leaf` with the one subcommand `first` names, or with them all where it names none. */
export const leafCli = async (first: string | undefined) => {
  const loaders =
    first !== undefined && Object.hasOwn(subcommandLoaders, first)
      ? [subcommandLoaders[first as keyof typeof subcommandLoaders]]
      : Object.values(subcommandLoaders);
  const command = Command.make("leaf", {
    // Listed for `leaf --help`: `main.ts` answers both before a command loads.
    version: Flag.Boolean("version").pipe(
      Flag.withDescription("Print the commit this leaf runs from."),
      Flag.withDefault(false),
    ),
    root: Flag.Boolean("root").pipe(
      Flag.withDescription("Print the payload directory this leaf runs from."),
      Flag.withDefault(false),
    ),
  }).pipe(
    Command.withDescription(
      "Build and run interactive pages a session shares with its user.\n\n" +
        "PAGE is a page's directory; `leaf page list` prints each one served or claimed. Most commands print one JSON object on stdout; one that is refused prints `error` there and exits non-zero.\n\n" +
        "The Leaf skill says when to use each command and what makes a good page. It is skills/leaf/SKILL.md in the directory `leaf --root` prints, with its references/ beside it.",
    ),
    Command.withSubcommands(await Promise.all(loaders.map((load) => load()))),
  );
  return { command, options };
};
