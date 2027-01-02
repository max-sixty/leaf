/** `leaf sandbox {allow, disallow}`: the user's yes to the bridge (`../agents/bridge.ts`). */
import { Console, Effect, FileSystem, Option, Path, Predicate, Schema } from "effect";
import { Command } from "effect/cli";
import { helperAllowedPath } from "../agents/bridge";
import { claudeCodeConfigDir } from "../agents/harnesses/claude-code";
import { atomicReplaceFiles, canonicalPath, isAbsentError } from "../storage/files";
import { StateHome } from "../storage/state-home";

const YesSchema = Schema.fromJsonString(
  Schema.Struct({
    about: Schema.String,
    /** The settings files that `allow` added the bridge's host to, for `disallow`. */
    addedTo: Schema.Array(Schema.String),
  }),
);
const decodeYes = Schema.decodeUnknownOption(YesSchema);

const BRIDGE_HOST = "127.0.0.1";
const SETTING = `{ "sandbox": { "network": { "allowedDomains": ["${BRIDGE_HOST}"] } } }`;

const decodeSettings = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Unknown),
);
const objectOrAbsent = (value: unknown): Record<string, unknown> | undefined =>
  value === undefined ? {} : Predicate.isObject(value) ? { ...value } : undefined;

/** `settings` with the hosts a sandboxed command may reach changed, or `undefined` where they aren't a list. */
const withHosts = (
  settings: unknown,
  change: (hosts: ReadonlyArray<unknown>) => ReadonlyArray<unknown>,
): Record<string, unknown> | undefined => {
  const root = objectOrAbsent(settings);
  const sandbox = objectOrAbsent(root?.["sandbox"]);
  const network = objectOrAbsent(sandbox?.["network"]);
  const hosts = network?.["allowedDomains"] ?? [];
  if (!root || !sandbox || !network || !Array.isArray(hosts)) return undefined;
  // Each key that ends up empty goes, so that taking the host back leaves none behind.
  const set = (into: Record<string, unknown>, key: string, value: object): void => {
    if (Object.keys(value).length > 0) into[key] = value;
    else delete into[key];
  };
  set(network, "allowedDomains", change(hosts));
  set(sandbox, "network", network);
  set(root, "sandbox", sandbox);
  return root;
};

/**
 * Change those hosts in one of the user's settings files, laid out as Claude Code lays it
 * out. A file that isn't strict JSON, that the user can't write, or that a link leads to
 * is left alone: a linked one is usually kept with the user's dotfiles, which may carry
 * it to other machines.
 */
const changeHosts = Effect.fn("sandbox.changeHosts")(
  function* (file: string, change: Parameters<typeof withHosts>[1]) {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const dir = pathService.dirname(file);
    const unlinked = pathService.join(
      yield* canonicalPath(pathService.dirname(dir)),
      pathService.basename(dir),
      pathService.basename(file),
    );
    if ((yield* canonicalPath(file)) !== unlinked) return "left" as const;
    const text = yield* fs
      .readFileString(file)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed("{}")));
    const settings = decodeSettings(text);
    if (Option.isNone(settings)) return "left" as const;
    const changed = withHosts(settings.value, change);
    if (changed === undefined) return "left" as const;
    if (JSON.stringify(changed) === JSON.stringify(settings.value))
      return "unchanged" as const;
    if (yield* fs.exists(file)) yield* fs.access(file, { writable: true });
    yield* fs.makeDirectory(dir, { recursive: true });
    yield* atomicReplaceFiles([
      {
        path: file,
        data: new TextEncoder().encode(`${JSON.stringify(changed, null, 2)}\n`),
      },
    ]);
    return "changed" as const;
  },
  Effect.orElseSucceed(() => "left" as const),
);

/** The settings files that the user's standing yes added the bridge's host to. */
const addedTo = Effect.gen(function* () {
  const text = yield* (yield* FileSystem.FileSystem)
    .readFileString(yield* helperAllowedPath)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
  return Option.match(decodeYes(text), {
    onNone: () => [],
    onSome: (yes) => yes.addedTo,
  });
});

const allowCommand = Command.make("allow", {}, () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const file = yield* helperAllowedPath;
    // The hook that starts the helper runs only where there is a state home (`bin/leaf`),
    // and a first page may be made in the sandbox, which can't make one.
    yield* StateHome.pipe(Effect.provide(StateHome.layer));
    const settings = pathService.join(yield* claudeCodeConfigDir, "settings.json");
    const before = yield* addedTo;
    const outcome = yield* changeHosts(settings, (hosts) =>
      hosts.includes(BRIDGE_HOST) ? hosts : [...hosts, BRIDGE_HOST],
    );
    const yes = yield* Schema.encodeEffect(YesSchema)({
      about:
        "While this file is here, Leaf runs outside Claude Code's sandbox with your own access.",
      addedTo:
        outcome === "changed" ? [...new Set([...before, settings])] : [...before],
    });
    yield* fs.makeDirectory(pathService.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, `${yes}\n`);
    yield* Console.log(
      "Leaf now runs outside Claude's sandbox, in every project on this machine.\n" +
        `Claude's commands reach it at ${BRIDGE_HOST}, this machine's own address. ` +
        (outcome === "left"
          ? `Leaf left ${settings} as it is, because it's a link, can't be changed or isn't plain JSON, so Claude Code may ask you to allow ${BRIDGE_HOST} in each project. Choose "always", or add this to your settings yourself: ${SETTING}\n`
          : `${settings} ${outcome === "changed" ? "now lets" : "already let"} sandboxed commands reach that address in every project, so Claude Code won't ask you about it.\n`) +
        "To take this back, type: ! leaf sandbox disallow\n\n" +
        "Claude: run the `leaf` command again and go on with the work.",
    );
  }),
).pipe(
  Command.withDescription(
    "Let Leaf run outside Claude Code's sandbox, with the user's own access, in every project on this machine.\n\n" +
      "Only the user runs this, by typing `! leaf sandbox allow` in Claude Code. It also adds 127.0.0.1, where the commands reach Leaf, to the hosts that the user's Claude Code settings allow. Leaf can then keep their pages and open them. Any command Claude runs in the sandbox could use the same way out.",
  ),
  Command.withShortDescription(
    "For the user alone: let Leaf run outside Claude Code's sandbox.",
  ),
);

const disallowCommand = Command.make("disallow", {}, () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const added = yield* addedTo;
    yield* fs.remove(yield* helperAllowedPath, { force: true });
    const left = yield* Effect.filter(added, (settings) =>
      changeHosts(settings, (hosts) =>
        hosts.filter((host) => host !== BRIDGE_HOST),
      ).pipe(Effect.map((outcome) => outcome === "left")),
    );
    yield* Console.log(
      "Leaf no longer runs outside Claude's sandbox.\n" +
        left
          .map(
            (settings) =>
              `Leaf couldn't change ${settings}. To stop Claude's commands reaching ${BRIDGE_HOST}, take it out of "allowedDomains" there.\n`,
          )
          .join("") +
        "A `leaf` command still running there ends within 15 seconds. Pages already open stay up until their sessions end.",
    );
  }),
).pipe(
  Command.withDescription(
    "Take back `leaf sandbox allow`, and take out of the user's Claude Code settings what it added. Claude Code's sandboxed `leaf` commands stop running at once, and what ran them ends within 15 seconds.",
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
