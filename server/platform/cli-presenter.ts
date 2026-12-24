/**
 * Leaf CLI presenter and boundary built on Effect 4.2.1 `effect/cli`.
 *
 * Preserves Leaf's JSON stdout contract (`src/leaf/commands/cli.py`):
 * - Trims `CliConfig.builtIns` to `[GlobalFlag.Help, GlobalFlag.Version]` so
 *   `--wizard`, `--completions`, and `--log-level` are never silently accepted.
 * - Uses `Command.runWith({ renderErrors: false })` paired with a custom
 *   `CliOutput.Presenter` so invalid invocations NEVER print raw help text to
 *   stdout — instead they emit one JSON refusal `{"error", "findings", "usage"}`
 *   on stdout (and a human line on stderr when stderr is separate from stdout).
 * - Supports `printsItself` commands whose stdout carries raw output/streams,
 *   routing their refusals to stderr only.
 * - Supports `Command.unlisted` hidden commands.
 * - Handles raw passthrough flags (like `leaf package run <pkg> <script> -n 5`)
 *   via `insertPassthroughDelimiter` before `Command.runWith`.
 *
 * Observed Gate 0B `effect/cli` findings:
 * 1. `Command.runWith({ renderErrors: false })` still invokes
 *    `CliOutput.Presenter` with `{ _tag: "Help", reason: "Implicit", helpDoc }`
 *    before re-failing with `CliError.ShowHelp`. Capturing `helpDoc` in the
 *    presenter (without printing) lets the outer `ShowHelp` boundary decide
 *    between bare-group help (`errors.length === 0`) and JSON refusal with
 *    `usage` (`errors.length > 0`).
 * 2. `effect/cli` has no Click-style `ignore_unknown_options: true` mode;
 *    unknown flags after fixed positional args require a `--` delimiter, which
 *    `insertPassthroughDelimiter` supplies declaratively per command path.
 */
import { Console, Effect, Layer, Option, Ref, Runtime, Schema } from "effect";
import {
  CliConfig,
  CliError,
  CliOutput,
  Command,
  GlobalFlag,
  type HelpDoc,
} from "effect/cli";
import * as fs from "node:fs";

export const STDERR_APART_ENV = "LEAF_STDERR_APART";

export interface PassthroughRule {
  /** Subcommand path under the root command, e.g. `["package", "run"]`. */
  readonly path: ReadonlyArray<string>;
  /** Number of fixed positional arguments before passthrough args begin. */
  readonly fixedArgs: number;
}

export class RefusedError extends Schema.TaggedError<
  RefusedError,
  { readonly brand: unique symbol }
>()("RefusedError", {
  reason: Schema.String,
  findings: Schema.optionalKey(Schema.Array(Schema.Unknown)),
  exitCode: Schema.optionalKey(Schema.Int),
}) {
  override readonly [Runtime.errorReported] = false;
  override get [Runtime.errorExitCode]() {
    return this.exitCode ?? 1;
  }
  override get message() {
    return this.reason;
  }
}

export interface JsonRefusal {
  readonly error: string;
  readonly findings: ReadonlyArray<unknown>;
  readonly usage?: string | undefined;
}

export interface CliRunResult {
  readonly exitCode: number;
  readonly refusal?: JsonRefusal | undefined;
}

/**
 * Trimmed built-in flags matching Leaf's CLI surface (`--help` and `--version`
 * only; removes Effect CLI's `--wizard`, `--completions`, and `--log-level`).
 */
export const LeafCliConfigLayer: Layer.Layer<never> = CliConfig.layer({
  builtIns: [GlobalFlag.Help, GlobalFlag.Version],
});

/**
 * Whether stderr goes somewhere stdout does not (`output_streams.py:stderr_apart`).
 */
export const detectStderrApart = (
  env: Readonly<Record<string, string | undefined>>,
): boolean => {
  const relayed = env[STDERR_APART_ENV];
  if (relayed !== undefined) {
    return relayed === "1";
  }
  try {
    const outStat = fs.fstatSync(1, { bigint: true });
    const errStat = fs.fstatSync(2, { bigint: true });
    return outStat.dev !== errStat.dev || outStat.ino !== errStat.ino;
  } catch {
    return false;
  }
};

/**
 * Inserts `"--"` after the fixed positional arguments of any matching
 * passthrough command (such as `package run <pkg> <script> <args...>`) when no
 * `"--"` delimiter is already present and no `--help`/`-h` appeared earlier.
 */
export const insertPassthroughDelimiter = (
  argv: ReadonlyArray<string>,
  rules: ReadonlyArray<PassthroughRule>,
): ReadonlyArray<string> => {
  if (rules.length === 0) return argv;

  for (const rule of rules) {
    if (argv.length < rule.path.length + rule.fixedArgs) continue;
    let matches = true;
    for (let i = 0; i < rule.path.length; i++) {
      if (argv[i] !== rule.path[i]) {
        matches = false;
        break;
      }
    }
    if (!matches) continue;

    const passthroughStart = rule.path.length + rule.fixedArgs;
    const prefix = argv.slice(0, passthroughStart);
    // Preserve `--help` / `-h` / `--` when passed before passthrough args start.
    if (
      prefix.some(
        (token) =>
          token === "--" ||
          token === "--help" ||
          token === "-h" ||
          token.startsWith("-"),
      )
    ) {
      return argv;
    }

    const tail = argv.slice(passthroughStart);
    if (tail.length === 0 || tail[0] === "--") {
      return argv;
    }
    return [...prefix, "--", ...tail];
  }

  return argv;
};

export interface RunLeafCommandOptions {
  readonly version: string;
  readonly passthrough?: ReadonlyArray<PassthroughRule> | undefined;
  /** Subcommand paths (space-joined, excluding root name) that own stdout (`PrintsItself`). */
  readonly printsItself?: ReadonlySet<string> | undefined;
  /** Override `stderrApart` detection (useful in tests and relayed callers). */
  readonly stderrApart?: boolean | undefined;
  /** Custom stdout/stderr writers (default to `Console.log` / `Console.error`). */
  readonly writeStdout?: ((line: string) => Effect.Effect<void>) | undefined;
  readonly writeStderr?: ((line: string) => Effect.Effect<void>) | undefined;
}

const resolveMatchedCommandPath = (
  root: Command.Command.Any,
  args: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const matched: Array<string> = [root.name];
  let current = root;
  for (const token of args) {
    if (token === "--") break;
    if (token.startsWith("-")) continue;
    let found: Command.Command.Any | undefined;
    for (const group of current.subcommands) {
      for (const sub of group.commands) {
        if (sub.name === token || sub.alias === token) {
          found = sub;
          break;
        }
      }
      if (found !== undefined) break;
    }
    if (found === undefined) break;
    matched.push(found.name);
    current = found;
  }
  return matched;
};

const isPrintsItselfPath = (
  commandPath: ReadonlyArray<string>,
  printsItself: ReadonlySet<string> | undefined,
): boolean => {
  if (printsItself === undefined || printsItself.size === 0) return false;
  const subPath = commandPath.slice(1).join(" ");
  return printsItself.has(subPath);
};

/**
 * Run a `Command` under Leaf's JSON refusal and presenter contract.
 *
 * - Explicit `--help` and `--version` write plain text to stdout via `CliOutput.Presenter`.
 * - Bare command groups (`ShowHelp` with zero errors) write plain help to stdout.
 * - Invalid invocations (`ShowHelp` with errors) emit one JSON refusal object
 *   to stdout (never raw help text) and return exit code `2`.
 * - Domain `RefusedError` failures emit one JSON refusal object to stdout and
 *   return `error.exitCode` (default `1`).
 * - When `stderrApart` is `true`, refusals also print `leaf: <error>` to stderr.
 * - When the matched command is listed in `printsItself`, refusals go to stderr only.
 */
export const runLeafCommand = <const Name extends string, Input, E, R, ContextInput>(
  command: Command.Command<Name, Input, ContextInput, E, R>,
  args: ReadonlyArray<string>,
  options: RunLeafCommandOptions,
): Effect.Effect<CliRunResult, Exclude<E, RefusedError>, R | Command.Environment> =>
  Effect.gen(function* () {
    const writeStdout = options.writeStdout ?? ((line: string) => Console.log(line));
    const writeStderr = options.writeStderr ?? ((line: string) => Console.error(line));
    const sayApart = options.stderrApart ?? false;
    const formatter = CliOutput.defaultFormatter({ colors: false });
    const capturedHelpRef = yield* Ref.make<Option.Option<HelpDoc.HelpDoc>>(
      Option.none(),
    );

    const presenter: CliOutput.Presenter = {
      present: Effect.fnUntraced(function* (event) {
        switch (event._tag) {
          case "Help": {
            if (event.reason === "Requested") {
              yield* writeStdout(formatter.formatHelpDoc(event.helpDoc));
              return;
            }
            // Implicit help fires for both bare groups and invalid invocations
            // when `renderErrors: false`. Hold the HelpDoc without printing so
            // the outer `ShowHelp` handler decides between help and JSON refusal.
            yield* Ref.set(capturedHelpRef, Option.some(event.helpDoc));
            return;
          }
          case "InvalidInvocation": {
            yield* Ref.set(capturedHelpRef, Option.some(event.helpDoc));
            return;
          }
          case "Version": {
            yield* writeStdout(`${event.name} ${event.version}`);
            return;
          }
        }
      }),
    };

    const emitRefusal = Effect.fnUntraced(function* (
      refusal: JsonRefusal,
      printsItself: boolean,
    ) {
      const jsonLine = JSON.stringify(refusal);
      if (printsItself) {
        yield* writeStderr(jsonLine);
        return;
      }
      if (sayApart) {
        const usageLine =
          refusal.usage !== undefined ? `\nusage: ${refusal.usage}` : "";
        yield* writeStderr(`leaf: ${refusal.error}${usageLine}`);
      }
      yield* writeStdout(jsonLine);
    });

    const preparedArgs = insertPassthroughDelimiter(args, options.passthrough ?? []);

    const runLayer = Layer.mergeAll(
      LeafCliConfigLayer,
      CliOutput.layer(formatter),
      CliOutput.layerPresenter(presenter),
    );

    return yield* Command.runWith(command, {
      version: options.version,
      renderErrors: false,
    })(preparedArgs).pipe(
      Effect.provide(runLayer),
      Effect.as<CliRunResult>({ exitCode: 0 }),
      Effect.catch((error): Effect.Effect<CliRunResult, Exclude<E, RefusedError>> => {
        if (CliError.isCliError(error) && error._tag === "ShowHelp") {
          return Effect.gen(function* () {
            const captured = yield* Ref.get(capturedHelpRef);
            if (error.errors.length === 0) {
              if (Option.isSome(captured)) {
                yield* writeStdout(formatter.formatHelpDoc(captured.value));
              }
              return { exitCode: 0 };
            }
            const usage = Option.isSome(captured) ? captured.value.usage : undefined;
            const refusal: JsonRefusal = {
              error: error.errors.map((e) => e.message).join("; "),
              findings: [],
              ...(usage !== undefined ? { usage } : {}),
            };
            yield* emitRefusal(
              refusal,
              isPrintsItselfPath(error.commandPath, options.printsItself),
            );
            return { exitCode: 2, refusal };
          });
        }

        if (error instanceof RefusedError) {
          return Effect.gen(function* () {
            const refusal: JsonRefusal = {
              error: error.reason,
              findings: error.findings ?? [],
            };
            const commandPath = resolveMatchedCommandPath(command, preparedArgs);
            yield* emitRefusal(
              refusal,
              isPrintsItselfPath(commandPath, options.printsItself),
            );
            return { exitCode: error.exitCode ?? 1, refusal };
          });
        }

        return Effect.fail(error as Exclude<E, RefusedError>);
      }),
    );
  });
