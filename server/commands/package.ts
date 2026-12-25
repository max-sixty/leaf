/**
 * `leaf package {list, init, check, install, run}` CLI subcommands.
 */
import { Effect, Layer } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import {
  cmdPackageCheck,
  cmdPackageInit,
  cmdPackageInstall,
  cmdPackageList,
  cmdPackageRun,
  PackageCheckResultSchema,
  PackageInitResultSchema,
  PackageInstallResultSchema,
  PackageListResultSchema,
} from "../pages/packages";
import { passthroughArgs, printsItself } from "../platform/cli-presenter";
import { resultCommand } from "../platform/command-result";
import { FileLock } from "../platform/file-lock";
import { RefusedError } from "../platform/refusals";
import { StateHome } from "../storage/state-home";

const packageListCommand = resultCommand("list", {}, PackageListResultSchema, () =>
  cmdPackageList(),
).pipe(
  Command.withDescription(
    "Print each package this machine can select, bundled or installed: when to select " +
      "it, the elements it adds (`entries`) and its data contracts. Every page has " +
      "`default` (`always: true`).",
  ),
  Command.withShortDescription("List bundled and installed packages."),
);

const packageInitCommand = resultCommand(
  "init",
  {
    packagePath: Argument.String("package").pipe(
      Argument.withDescription("Package directory to create or extend."),
    ),
    widgets: Flag.String("widget").pipe(
      Flag.withMetavar("TAG"),
      Flag.atLeast(0),
      Flag.withDescription("add a starter widget under this tag; repeat for more"),
    ),
  },
  PackageInitResultSchema,
  ({ packagePath, widgets }) =>
    cmdPackageInit(packagePath, widgets).pipe(
      Effect.provide(FileLock.layer),
      Effect.catchTag("PosixError", Effect.die),
    ),
).pipe(
  Command.withDescription(
    "Create a package's registry.json and defaults.css, keeping any file that exists. " +
      "--widget adds a working yes-or-no choice under each TAG to change into your own: " +
      "its declaration in registry.json, its module in widgets/ and its rule in defaults.css.",
  ),
  Command.withShortDescription("Create a package directory."),
);

const packageCheckCommand = resultCommand(
  "check",
  {
    packagePath: Argument.String("package").pipe(
      Argument.withDescription("Package directory to check."),
    ),
    render: Flag.Boolean("render").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "also draw the package's worked examples in a browser and press their controls",
      ),
    ),
  },
  PackageCheckResultSchema,
  ({ packagePath, render }) =>
    Effect.gen(function* () {
      if (render) {
        return yield* new RefusedError({
          reason: "run `leaf package check --render` through `bin/leaf`",
        });
      }
      return yield* cmdPackageCheck(packagePath);
    }),
  { exitCode: (report) => report.status },
).pipe(
  Command.withDescription(
    "Check a package on the layer a page would compose it into. " +
      "Prints what `leaf page check` prints and exits 1 on an error. With --render, " +
      "a finding is advice for the widgets' author unless a widget fails, as where a " +
      "press throws, and `browser.screens` names the screens saved of each widget.",
  ),
  Command.withShortDescription("Check a package as one unit."),
);

const packageInstallCommand = resultCommand(
  "install",
  {
    source: Argument.String("source").pipe(
      Argument.withDescription("Source package directory to validate and install."),
    ),
  },
  PackageInstallResultSchema,
  ({ source }) =>
    cmdPackageInstall(source).pipe(
      Effect.provide(Layer.merge(FileLock.layer, StateHome.layer)),
      Effect.catchTag("PosixError", Effect.die),
    ),
).pipe(
  Command.withDescription(
    "Check the package at SOURCE and install a copy for this user, replacing any " +
      "installed under the same name. `leaf page init --package NAME` then selects it " +
      "by its directory's name. A later edit to SOURCE needs another install.",
  ),
  Command.withShortDescription("Install a package for selection by name."),
);

const packageRunCommand = Command.make(
  "run",
  {
    name: Argument.String("package").pipe(
      Argument.withDescription("Bundled or installed package name."),
    ),
    script: Argument.String("script").pipe(
      Argument.withDescription(
        "Script filename under the package's scripts/ directory.",
      ),
    ),
    args: Argument.String("args").pipe(
      Argument.variadic(),
      Argument.withDescription("Arguments passed through to the script."),
    ),
  },
  ({ args, name, script }) => cmdPackageRun(name, script, args),
).pipe(
  printsItself,
  passthroughArgs,
  Command.withDescription(
    "Run SCRIPT from PACKAGE's scripts/ with ARGS. PACKAGE is a bundled or installed " +
      "package's name. The script has this command's stdin, stdout and exit status, and " +
      "LEAF_BIN in its environment is this Leaf's launcher.",
  ),
  Command.withShortDescription("Run one of a package's scripts."),
);

export const packageCommand = Command.make("package").pipe(
  Command.withDescription("Create, check, install, and run packages."),
  Command.withSubcommands([
    packageCheckCommand,
    packageInitCommand,
    packageInstallCommand,
    packageListCommand,
    packageRunCommand,
  ]),
);
