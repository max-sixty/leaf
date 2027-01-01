/**
 * `leaf package {list, init, check, install, run}` CLI subcommands.
 */
import { Effect, Layer } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { LiveServingLayer } from "../serving-layer";
import { cmdPackageCheckRender } from "../pages/page-check";
import {
  cmdPackageCheck,
  cmdPackageInit,
  cmdPackageInstall,
  cmdPackageList,
  cmdPackageRun,
  cmdPackageTypes,
  PackageCheckResultSchema,
  PackageInitResultSchema,
  PackageInstallResultSchema,
  PackageListResultSchema,
  PackageTypesResultSchema,
} from "../pages/packages";
import { passthroughArgs, printsItself } from "../platform/cli-presenter";
import { resultCommand } from "../platform/command-result";
import { FileLock } from "../platform/file-lock";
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
    cmdPackageInit(packagePath, widgets).pipe(Effect.provide(FileLock.layer)),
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
    render
      ? cmdPackageCheckRender(packagePath).pipe(Effect.provide(LiveServingLayer))
      : cmdPackageCheck(packagePath),
  { exitCode: (report) => report.status },
).pipe(
  Command.withDescription(
    "Check a package on the layer a page would compose it into, and the types of its " +
      "TypeScript widgets. Prints what `leaf page check` prints and exits 1 on an error. " +
      "What --render adds is a warning for the widgets' author unless a widget fails, as " +
      "where a press throws, and `browser.screenshots` names the screenshots saved of each " +
      "widget.",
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
      "package's name. A .ts script runs on Leaf's own Bun, and a .py one needs uv. The " +
      "script has this command's stdin, stdout and exit status, and " +
      "LEAF_BIN in its environment is this Leaf's launcher.",
  ),
  Command.withShortDescription("Run one of a package's scripts."),
);

const packageTypesCommand = resultCommand(
  "types",
  {
    packagePath: Argument.String("package").pipe(
      Argument.withDescription("Package directory to generate registry.d.ts for."),
    ),
    suppliers: Flag.String("with").pipe(
      Flag.withMetavar("PACKAGE"),
      Flag.atLeast(0),
      Flag.withDescription(
        "copy the type of each data contract that this package's widgets use and PACKAGE " +
          "declares; a name from `leaf package list`, or a path written ./dir or ~/dir; " +
          "repeat for more. A copy stays as it is until PACKAGE is named again",
      ),
    ),
  },
  PackageTypesResultSchema,
  ({ packagePath, suppliers }) =>
    cmdPackageTypes(packagePath, suppliers).pipe(Effect.provide(FileLock.layer)),
).pipe(
  Command.withDescription(
    "Generate registry.d.ts from a package's registry.json declarations so its TypeScript " +
      "widgets type-check state, RecordAction, and data contracts.",
  ),
  Command.withShortDescription("Generate TypeScript contracts from registry.json."),
);

export const packageCommand = Command.make("package").pipe(
  Command.withDescription("Create, check, install, and run packages."),
  Command.withSubcommands([
    packageCheckCommand,
    packageInitCommand,
    packageInstallCommand,
    packageListCommand,
    packageRunCommand,
    packageTypesCommand,
  ]),
);
