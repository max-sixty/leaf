/**
 * Serve an example or developer fixture as a live page, beside a base's with
 * `--base`, or export it as one file.
 *
 * An example is authored content, not a page directory; opened from disk it is a dead
 * page, since Chrome refuses ES modules from file://. This builds the page directory
 * and serves it until stopped. `--export` instead writes one HTML file that opens
 * offline.
 *
 * A plain preview takes no claim: its comments settle in the page's log and nowhere
 * else, so a session can drive it. `--user` serves the page from its durable service,
 * claiming it for the session whose environment started it so presses arrive through
 * the harness's feedback path, or serving it unclaimed from a bare shell. Ending the
 * preview stops its service and withdraws its acquisition.
 *
 * A preview runs in the foreground; SIGTERM takes the same cleanup path as Ctrl-C.
 * User previews resume the page in their slot, preserving its feedback and authored
 * revisions. Plain previews build fresh from the fixture. A start into a slot another
 * preview is serving is refused. The slot is a page directory under
 * `LEAF_PREVIEWS_ROOT` (default `.tmp/previews/`), marked by its `preview.json`, with
 * its lease at `<slot>.lock` beside it. While a plain preview of an example runs, its
 * slot is the page directory to `leaf page check`: it holds the example's `.page/`
 * companion and the packages it selects, which a bare `page init` and a copy of the
 * `.html` miss.
 *
 * While it runs, a native watch reports edits. Initialization decides whether the
 * layer actually changed; identical saves leave the browser and server alone. A source
 * or `.page/` companion edit is stamped into the live page at the same URL. A package
 * or runtime edit restarts the server, which composes the layer afresh, and a changed
 * selection goes through `page init`, whose new revision the browser follows into a
 * fresh document. Changes to the watcher's TypeScript, schemas or dependencies need an
 * explicit restart; the current preview stays served until then.
 *
 * `--base` serves a base runtime's preview beside this working tree's: the merge base,
 * or the commit it names. `--devtools` attaches the Effect UI DevTools overlay and
 * local MCP server to a plain preview (`--devtools-port`, default 4774). `--trace`
 * records server Effect spans as Chrome Trace Event JSON (default `<slot>.trace.json`).
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { Effect, Option, Path, Schema } from "effect";
import { Argument, type CliError, Command, Flag } from "effect/cli";
import type { ChildProcessSpawner } from "effect/process";
import { ExitStatusError } from "../../../server/platform/refusals.ts";
import { readEnv } from "../../../server/platform/util.ts";
import { expandHome } from "../../../server/storage/files.ts";
import { authoredFlag, optionalBaseFlag } from "../lib/arms.ts";
import { userError } from "../lib/cli.ts";
import { isFile, namedSource } from "../lib/page-fixtures.ts";
import { resolvePath } from "../lib/paths.ts";
import { ISOLATED_BUN_FLAGS, runInherited } from "../lib/process.ts";
import { REPO_ROOT } from "../lib/repo.ts";
import { DEFAULT_DEVTOOLS_PORT } from "./_preview/devtools.ts";
import {
  exportPreview,
  previewDirectory,
  PreviewLiveLayer,
  runPreview,
  serveVersions,
} from "./_preview/service.ts";

const SLOT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const DEVTOOLS_PORT_SCHEMA = Schema.Int.pipe(
  Schema.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
);

const DESCRIPTION = `Serve an example as a live page, or export it as one file.

EXAMPLE is a public example or developer fixture, triage-board by default.`;

const resolveCheckout = (
  rawRuntime: string,
): Effect.Effect<
  readonly [runtime: string, launcher: string],
  CliError.UserError,
  Path.Path
> =>
  Effect.gen(function* () {
    const pathService = yield* Path.Path;
    const runtime = resolvePath(expandHome(rawRuntime, pathService));
    const launcher = path.join(runtime, "bin", "leaf");
    if (!isFile(launcher)) {
      return yield* userError(`${runtime} has no bin/leaf launcher`);
    }
    return [runtime, launcher] as const;
  });

const resolveSource = (
  example: string | undefined,
  source: string | undefined,
): Effect.Effect<
  string,
  CliError.UserError,
  ChildProcessSpawner.ChildProcessSpawner | Path.Path
> =>
  Effect.gen(function* () {
    if (source !== undefined) {
      const pathService = yield* Path.Path;
      const selected = resolvePath(expandHome(source, pathService));
      if (!isFile(selected)) {
        return yield* userError(`no authored source at ${selected}`);
      }
      return selected;
    }
    return yield* namedSource(example ?? "triage-board");
  });

/**
 * Run the preview in a foreign checkout (`runtime !== REPO_ROOT`) so the watcher
 * and `bin/leaf` share that checkout's serving and protocol contracts.
 */
const runForeignWorker = (options: {
  readonly source: string;
  readonly pageDir: string;
  readonly runtime: string;
  readonly user: boolean;
  readonly devtoolsPort: number | undefined;
  readonly traceFile: string | undefined;
}): Effect.Effect<
  void,
  CliError.UserError | ExitStatusError,
  ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const tsBuild =
      (yield* readEnv("LEAF_TYPESCRIPT_BUILD")) ||
      path.join(REPO_ROOT, "build", "typescript.mjs");
    const tsconfig = existsSync(path.join(options.runtime, "node_modules"))
      ? path.join(options.runtime, "dev", "tsconfig.json")
      : path.join(options.runtime, "server", "vendor", "tsconfig.json");
    return yield* runInherited(
      process.execPath,
      [
        ...ISOLATED_BUN_FLAGS,
        `--tsconfig-override=${tsconfig}`,
        path.join(options.runtime, "dev", "ts", "main.ts"),
        "preview",
        "--source",
        options.source,
        "--runtime",
        options.runtime,
        "--slot",
        path.basename(options.pageDir),
        ...(options.user ? ["--user"] : []),
        ...(options.devtoolsPort !== undefined
          ? ["--devtools-port", String(options.devtoolsPort)]
          : []),
        ...(options.traceFile !== undefined ? [`--trace=${options.traceFile}`] : []),
      ],
      {
        cwd: options.runtime,
        env: {
          LEAF_PREVIEWS_ROOT: path.dirname(options.pageDir),
          LEAF_TYPESCRIPT_BUILD: tsBuild,
        },
        extendEnv: true,
      },
    );
  });

const previewCommand = Command.make(
  "preview",
  {
    example: Argument.String("example").pipe(Argument.optional),
    // Use `Flag.String` instead of `Flag.Path` so `--source=~/...` reaches `expandHome`
    // before path resolution against the current working directory.
    source: Flag.String("source").pipe(
      Flag.withMetavar("PATH"),
      Flag.optional,
      Flag.withDescription("Authored HTML source to preview."),
    ),
    runtime: Flag.String("runtime").pipe(
      Flag.withMetavar("PATH"),
      Flag.withDefault(REPO_ROOT),
      Flag.withDescription(
        "Leaf checkout whose bin/leaf initializes and serves the page.",
      ),
    ),
    slot: Flag.String("slot").pipe(
      Flag.optional,
      Flag.withDescription(
        "Stable name for a preview that may coexist with other slots.",
      ),
    ),
    user: Flag.Boolean("user").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Hand this preview to a user: serve its page durably, claimed for the session whose environment started it.",
      ),
    ),
    exportFlag: Flag.Boolean("export").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Write an offline HTML file instead of serving the page."),
    ),
    authored: authoredFlag,
    devtools: Flag.Boolean("devtools").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Attach Effect UI DevTools (overlay and local MCP server) to the preview.",
      ),
    ),
    devtoolsPort: Flag.Int("devtools-port").pipe(
      Flag.withSchema(DEVTOOLS_PORT_SCHEMA),
      Flag.optional,
      Flag.withDescription(
        "Port for Effect UI DevTools (implies --devtools; default 4774).",
      ),
    ),
    trace: Flag.String("trace").pipe(
      Flag.withOptionalValue(""),
      Flag.optional,
      Flag.withMetavar("[PATH]"),
      Flag.withDescription(
        "Record server Effect spans as Chrome Trace Event JSON (default: <slot>.trace.json). Without PATH, put it after any arguments.",
      ),
    ),
    base: optionalBaseFlag,
  },
  Effect.fn(function* ({
    example,
    source,
    runtime,
    slot,
    user,
    exportFlag,
    authored,
    devtools,
    devtoolsPort,
    trace,
    base,
  }) {
    const exampleVal = Option.getOrUndefined(example);
    const sourceVal = Option.getOrUndefined(source);
    const slotVal = Option.getOrUndefined(slot);
    const traceVal = Option.getOrUndefined(trace);
    const baseVal = Option.getOrUndefined(base);
    const selectedDevtoolsPort = Option.isSome(devtoolsPort)
      ? devtoolsPort.value
      : devtools
        ? DEFAULT_DEVTOOLS_PORT
        : undefined;

    if (slotVal !== undefined && !SLOT_NAME_RE.test(slotVal)) {
      return yield* userError("use letters, digits, dots, underscores, or hyphens");
    }
    if (sourceVal !== undefined && exampleVal !== undefined) {
      return yield* userError("choose an example name or --source, not both");
    }
    if (user && exportFlag) {
      return yield* userError("--user serves a page; omit --export");
    }
    if (
      selectedDevtoolsPort !== undefined &&
      (user || exportFlag || baseVal !== undefined)
    ) {
      return yield* userError(
        "--devtools attaches to one plain preview; omit --user, --export and --base",
      );
    }
    if (traceVal !== undefined && (user || exportFlag || baseVal !== undefined)) {
      return yield* userError(
        "--trace attaches to one plain preview; omit --user, --export and --base",
      );
    }
    if (authored && baseVal === undefined) {
      return yield* userError("--authored builds the base's page; add --base");
    }
    if (baseVal !== undefined) {
      const pathService = yield* Path.Path;
      if (
        exportFlag ||
        slotVal !== undefined ||
        resolvePath(expandHome(runtime, pathService)) !== resolvePath(REPO_ROOT)
      ) {
        return yield* userError(
          "--base serves two previews; omit --export, --slot and --runtime",
        );
      }
      const chosen = yield* resolveSource(exampleVal, sourceVal);
      yield* serveVersions(chosen, baseVal, authored, user);
      return;
    }

    const [resolvedRuntime, launcher] = yield* resolveCheckout(runtime);
    const chosen = yield* resolveSource(exampleVal, sourceVal);

    if (exportFlag) {
      yield* exportPreview(resolvedRuntime, launcher, chosen, slotVal).pipe(
        Effect.provide(PreviewLiveLayer),
      );
      return;
    }

    const pageDir = yield* previewDirectory(chosen, slotVal, user);
    const pathService = yield* Path.Path;
    const traceFile =
      traceVal === undefined
        ? undefined
        : traceVal.length > 0
          ? resolvePath(expandHome(traceVal, pathService))
          : `${pageDir}.trace.json`;

    if (resolvedRuntime === resolvePath(REPO_ROOT)) {
      yield* runPreview(chosen, pageDir, launcher, resolvedRuntime, user, {
        devtoolsPort: selectedDevtoolsPort,
        traceFile,
      }).pipe(Effect.provide(PreviewLiveLayer));
      return;
    }

    yield* runForeignWorker({
      source: chosen,
      pageDir,
      runtime: resolvedRuntime,
      user,
      devtoolsPort: selectedDevtoolsPort,
      traceFile,
    });
  }),
).pipe(Command.withDescription(DESCRIPTION));

export default previewCommand;
