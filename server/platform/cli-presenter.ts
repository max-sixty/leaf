/**
 * Leaf CLI runner wrapping Effect 4.2.1 `effect/cli` under Leaf's JSON stdout
 * and refusal contract.
 *
 * - Trims `CliConfig.builtIns` to `--help` and `--version` (excluding
 *   `--wizard`, `--completions`, `--log-level`).
 * - Captures implicit `HelpDoc` via `CliOutput.Presenter` without printing so
 *   invalid invocations emit one JSON refusal on stdout (never raw help text),
 *   while explicit `--help`, `--version`, and bare command groups emit plain text.
 * - Routes `printsItself` refusals to stderr from one declaration on the command
 *   (`printsItself`): `Command.annotate` flows into `HelpDoc.annotations` for
 *   usage errors, and `Command.provideEffectDiscard` marks active execution for
 *   any domain `RefusedError` raised by shared helpers.
 */
import {
  Console,
  Context,
  Effect,
  type FileSystem,
  Layer,
  Option,
  type Path,
  Ref,
} from "effect";
import {
  CliConfig,
  CliError,
  CliOutput,
  Command,
  GlobalFlag,
  type HelpDoc,
} from "effect/cli";
import { CommandPath, jsonlLine, resultHelp, ResultWriter } from "./command-result";
import { ServerChangingError } from "./leases";
import {
  ExitStatusError,
  RefusedError,
  type RefusalJson,
  toRefusalJson,
} from "./refusals";
import { sandboxRefusal } from "./sandbox";

export interface CliRunResult {
  readonly exitCode: number;
  readonly refusal?: RefusalJson | undefined;
}

export interface RunLeafCommandOptions {
  readonly version: string;
  /** When true, refusals also print a human line to stderr. */
  readonly stderrApart?: boolean | undefined;
  /** When true, `resultCommand` indents its JSON object by two spaces for a person at a terminal. */
  readonly prettyJson?: boolean | undefined;
  readonly writeStdout?: ((line: string) => Effect.Effect<void>) | undefined;
  readonly writeStderr?: ((line: string) => Effect.Effect<void>) | undefined;
}

const PrintsItselfAnnotation = Context.Reference<boolean>(
  "leaf/server/platform/PrintsItselfAnnotation",
  { defaultValue: () => false },
);

const PassthroughArgsAnnotation = Context.Reference<boolean>(
  "leaf/server/platform/PassthroughArgsAnnotation",
  { defaultValue: () => false },
);

const OptionalValueFlagsAnnotation = Context.Reference<ReadonlyArray<string>>(
  "leaf/server/platform/OptionalValueFlagsAnnotation",
  { defaultValue: () => [] },
);

const UsageExitCodeAnnotation = Context.Reference<number>(
  "leaf/server/platform/UsageExitCodeAnnotation",
  { defaultValue: () => 2 },
);

const PrintsItselfTracker = Context.Reference<Option.Option<Ref.Ref<boolean>>>(
  "leaf/server/platform/PrintsItselfTracker",
  { defaultValue: () => Option.none() },
);

/**
 * Marks a command that owns stdout directly (such as a hook, MCP server, or
 * event stream) so both usage refusals and domain `RefusedError` failures route
 * to stderr.
 */
export const printsItself = <const Name extends string, Input, E, R, ContextInput>(
  command: Command.Command<Name, Input, ContextInput, E, R>,
): Command.Command<Name, Input, ContextInput, E, R> =>
  command.pipe(
    Command.annotate(PrintsItselfAnnotation, true),
    Command.provideEffectDiscard(
      Effect.gen(function* () {
        const tracker = yield* PrintsItselfTracker;
        if (Option.isSome(tracker)) {
          yield* Ref.set(tracker.value, true);
        }
      }),
    ),
  );

/**
 * Passes every argument after the command's name through unparsed, except a
 * leading `--help` or `-h`, for a command that hands them to another program.
 */
export const passthroughArgs = <const Name extends string, Input, E, R, ContextInput>(
  command: Command.Command<Name, Input, ContextInput, E, R>,
): Command.Command<Name, Input, ContextInput, E, R> =>
  command.pipe(Command.annotate(PassthroughArgsAnnotation, true));

/**
 * Allows space-separated `--flag value` syntax for `Flag.withOptionalValue`
 * flags (e.g. `leaf thread reply <ref> --question <id>`), matching Click's
 * `is_flag=False, flag_value=""`: when the token immediately after `--flag`
 * does not begin with `-`, binds `--flag=value`.
 */
export const optionalValueFlags =
  (...flags: ReadonlyArray<string>) =>
  <const Name extends string, Input, E, R, ContextInput>(
    command: Command.Command<Name, Input, ContextInput, E, R>,
  ): Command.Command<Name, Input, ContextInput, E, R> =>
    command.pipe(Command.annotate(OptionalValueFlagsAnnotation, flags));

/** Override the exit status for CLI usage errors on this command (e.g. `1` on `hook` so Claude Code never reads usage errors as exit-2 rewake). */
export const usageExitCode =
  (code: number) =>
  <const Name extends string, Input, E, R, ContextInput>(
    command: Command.Command<Name, Input, ContextInput, E, R>,
  ): Command.Command<Name, Input, ContextInput, E, R> =>
    command.pipe(Command.annotate(UsageExitCodeAnnotation, code));

/** Normalize passthrough commands and space-separated optional-value flags. */
const preprocessCommandArgs = (
  command: Command.Command.Any,
  args: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const [first, ...rest] = args;
  if (first === undefined) return args;
  if (Context.get(command.annotations, PassthroughArgsAnnotation)) {
    return ["--", "--help", "-h"].includes(first) ? args : ["--", ...args];
  }
  const optFlags = Context.get(command.annotations, OptionalValueFlagsAnnotation);
  if (optFlags.length > 0) {
    const flagSet = new Set(optFlags);
    const rewritten: Array<string> = [];
    for (let i = 0; i < args.length; i += 1) {
      const token = args[i]!;
      if (token === "--") {
        rewritten.push(...args.slice(i));
        break;
      }
      if (flagSet.has(token)) {
        const next = args[i + 1];
        if (next !== undefined && !next.startsWith("-")) {
          rewritten.push(`${token}=${next}`);
          i += 1;
          continue;
        }
      }
      rewritten.push(token);
    }
    return rewritten;
  }
  const sub = command.subcommands
    .flatMap((group) => group.commands)
    .find(({ alias, name }) => name === first || alias === first);
  return sub === undefined ? args : [first, ...preprocessCommandArgs(sub, rest)];
};

/** Walk resolved subcommand names (excluding the root `leaf` name) for `CommandPath`. */
const resolveCommandPath = (
  command: Command.Command.Any,
  args: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const [first, ...rest] = args;
  if (first === undefined) return [];
  const sub = command.subcommands
    .flatMap((group) => group.commands)
    .find(({ alias, name }) => name === first || alias === first);
  return sub === undefined ? [] : [sub.name, ...resolveCommandPath(sub, rest)];
};

const LeafCliConfigLayer: Layer.Layer<never> = CliConfig.layer({
  builtIns: [GlobalFlag.Help, GlobalFlag.Version],
});

export const runLeafCommand = <const Name extends string, Input, E, R, ContextInput>(
  command: Command.Command<Name, Input, ContextInput, E, R>,
  args: ReadonlyArray<string>,
  options: RunLeafCommandOptions,
): Effect.Effect<
  CliRunResult,
  Exclude<E, RefusedError | ServerChangingError | ExitStatusError>,
  R | Command.Environment
> =>
  Effect.gen(function* () {
    const writeStdout = options.writeStdout ?? ((line: string) => Console.log(line));
    const writeStderr = options.writeStderr ?? ((line: string) => Console.error(line));
    const sayApart = options.stderrApart ?? false;
    const formatter = CliOutput.defaultFormatter({ colors: false });
    const formatHelp = (doc: HelpDoc.HelpDoc) =>
      formatter.formatHelpDoc(doc).trimEnd() + resultHelp(doc.annotations);
    const capturedHelpRef = yield* Ref.make<Option.Option<HelpDoc.HelpDoc>>(
      Option.none(),
    );
    const activePrintsItselfRef = yield* Ref.make(false);

    const presenter: CliOutput.Presenter = {
      present: Effect.fnUntraced(function* (event) {
        switch (event._tag) {
          case "Help": {
            if (event.reason === "Requested") {
              yield* writeStdout(formatHelp(event.helpDoc));
              return;
            }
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
      refusal: RefusalJson,
      toStderr: boolean,
    ) {
      const jsonLine = JSON.stringify(refusal);
      if (toStderr) {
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

    const resolvedPath = resolveCommandPath(command, args).join(" ");

    const runLayer = Layer.mergeAll(
      LeafCliConfigLayer,
      CliOutput.layer(formatter),
      CliOutput.layerPresenter(presenter),
      Layer.succeed(CommandPath, resolvedPath),
      Layer.succeed(PrintsItselfTracker, Option.some(activePrintsItselfRef)),
      Layer.succeed(ResultWriter, (value) =>
        writeStdout(
          options.prettyJson ? JSON.stringify(value, null, 2) : jsonlLine(value),
        ),
      ),
    );

    return yield* Command.runWith(command, {
      version: options.version,
      renderErrors: false,
    })(preprocessCommandArgs(command, args)).pipe(
      Effect.provide(runLayer),
      Effect.as<CliRunResult>({ exitCode: 0 }),
      Effect.catch(
        (
          error,
        ): Effect.Effect<
          CliRunResult,
          Exclude<E, RefusedError | ServerChangingError | ExitStatusError>,
          FileSystem.FileSystem | Path.Path
        > => {
          if (CliError.isCliError(error) && error._tag === "ShowHelp") {
            return Effect.gen(function* () {
              const captured = yield* Ref.get(capturedHelpRef);
              if (error.errors.length === 0) {
                if (Option.isSome(captured)) {
                  yield* writeStdout(formatHelp(captured.value));
                }
                return { exitCode: 0 };
              }
              const usage = Option.isSome(captured) ? captured.value.usage : undefined;
              const toStderr =
                Option.isSome(captured) &&
                Context.get(captured.value.annotations, PrintsItselfAnnotation);
              const exitCode = Option.isSome(captured)
                ? Context.get(captured.value.annotations, UsageExitCodeAnnotation)
                : 2;
              const refusal: RefusalJson = {
                error: error.errors.map((e) => e.message).join("; "),
                findings: [],
                ...(usage !== undefined ? { usage } : {}),
              };
              yield* emitRefusal(refusal, toStderr);
              return { exitCode, refusal };
            });
          }

          if (error instanceof ExitStatusError) {
            return Effect.succeed({ exitCode: error.exitCode });
          }

          if (error instanceof RefusedError || error instanceof ServerChangingError) {
            return Effect.gen(function* () {
              const refused =
                error instanceof RefusedError
                  ? error
                  : new RefusedError({ reason: error.reason });
              const toStderr = yield* Ref.get(activePrintsItselfRef);
              const sandboxed = yield* sandboxRefusal(refused);
              const base = toRefusalJson(refused);
              const refusal =
                sandboxed !== undefined ? { ...base, error: sandboxed } : base;
              yield* emitRefusal(refusal, toStderr);
              return { exitCode: refused.exitCode ?? 1, refusal };
            });
          }

          return Effect.gen(function* () {
            const sandboxed = yield* sandboxRefusal(error);
            if (sandboxed !== undefined) {
              const toStderr = yield* Ref.get(activePrintsItselfRef);
              const refusal: RefusalJson = { error: sandboxed, findings: [] };
              yield* emitRefusal(refusal, toStderr);
              return { exitCode: 1, refusal };
            }
            return yield* Effect.fail(
              error as Exclude<E, RefusedError | ServerChangingError | ExitStatusError>,
            );
          });
        },
      ),
    );
  });
