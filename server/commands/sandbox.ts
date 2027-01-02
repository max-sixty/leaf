/** `leaf sandbox {allow, disallow}`: the user's yes to the bridge (`../agents/bridge.ts`). */
import { Console, Effect, FileSystem, Path } from "effect";
import { Command } from "effect/cli";
import { helperAllowedPath } from "../agents/bridge";
import { StateHome } from "../storage/state-home";

const allowCommand = Command.make("allow", {}, () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = yield* helperAllowedPath;
    // The hook that starts the helper runs only where there is a state home (`bin/leaf`),
    // and a first page may be made in the sandbox, which can't make one.
    yield* StateHome.pipe(Effect.provide(StateHome.layer));
    yield* fs.makeDirectory((yield* Path.Path).dirname(file), { recursive: true });
    yield* fs.writeFileString(
      file,
      "While this file is here, Leaf runs outside Claude Code's sandbox with your own access.\n",
    );
    yield* Console.log(
      "Leaf now runs outside Claude's sandbox, in every project on this machine.\n" +
        'Claude Code may ask, in each project, to allow 127.0.0.1, which is how Claude\'s commands reach Leaf. Choose "always": it opens nothing more than you have just allowed.\n' +
        "To take this back, type: ! leaf sandbox disallow\n\n" +
        "Claude: run the `leaf` command again and go on with the work.",
    );
  }),
).pipe(
  Command.withDescription(
    "Let Leaf run outside Claude Code's sandbox, with the user's own access, in every project on this machine.\n\n" +
      "Only the user runs this, by typing `! leaf sandbox allow` in Claude Code. Leaf can then keep their pages and open them. Any command Claude runs in the sandbox could use the same way out.",
  ),
  Command.withShortDescription(
    "For the user alone: let Leaf run outside Claude Code's sandbox.",
  ),
);

const disallowCommand = Command.make("disallow", {}, () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.remove(yield* helperAllowedPath, { force: true });
    yield* Console.log(
      "Leaf no longer runs outside Claude's sandbox.\n" +
        "A `leaf` command still running there ends within 15 seconds. Pages already open stay up until their sessions end.",
    );
  }),
).pipe(
  Command.withDescription(
    "Take back `leaf sandbox allow`. Claude Code's sandboxed `leaf` commands stop running at once, and what ran them ends within 15 seconds.",
  ),
  Command.withShortDescription("Take back `leaf sandbox allow`."),
);

export const sandboxCommand = Command.make("sandbox").pipe(
  Command.withDescription("Say whether Leaf may run outside Claude Code's sandbox."),
  Command.withShortDescription(
    "Say whether Leaf may run outside Claude Code's sandbox.",
  ),
  Command.withSubcommands([allowCommand, disallowCommand]),
);
