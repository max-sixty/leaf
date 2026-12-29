/**
 * Leaf CLI runner wrapping Effect 4.2.2 `effect/cli` under Leaf's JSON stdout
 * and refusal contract.
 *
 * - Trims `CliConfig.builtIns` to `--help` (excluding `--version`, `--wizard`,
 *   `--completions`, `--log-level`).
 * - Captures implicit `HelpDoc` via `CliOutput.Presenter` without printing so
 *   invalid invocations emit one JSON refusal on stdout (never raw help text),
 *   while explicit `--help` and bare command groups emit plain text, colored where a
 *   person reads it at a terminal (`forPerson`).
 * - Routes `printsItself` refusals to stderr from one declaration on the command
 *   (`printsItself`): `Command.annotate` flows into `HelpDoc.annotations` for
 *   usage errors, and `Command.provideEffectDiscard` marks active execution for
 *   any domain `RefusedError` raised by shared helpers.
 */
import { BunServices } from "@effect/platform-bun";
import {
  Cause,
  Clock,
  Console,
  Context,
  Effect,
  Exit,
  type FileSystem,
  Layer,
  Option,
  type Path,
  PlatformError,
  Ref,
  References,
} from "effect";
import {
  CliConfig,
  CliError,
  CliOutput,
  Command,
  CommandSpec,
  Flag,
  GlobalFlag,
  type HelpDoc,
  TerminalCapabilities,
} from "effect/cli";
import {
  CommandFlush,
  type CommandObservationState,
  CommandObserver,
  CommandPath,
  jsonlLine,
  recordCommandFindingCodes,
  resultHelp,
  ResultWriter,
} from "./command-result";
import { stdoutIsTty, writeFdLineQuiet } from "./fs-ops";
import { FileLockError } from "./file-lock";
import { ServerChangingError } from "./leases";
import {
  ExitStatusError,
  RefusedError,
  type RefusalJson,
  detectStderrApart,
  toRefusalJson,
  errorMessage,
} from "./refusals";
import { type SignalExit, runMain } from "./run-main";
import { RecordCorruptError } from "../storage/records";
import { sandboxRefusal } from "./sandbox";

export interface CliRunResult {
  readonly exitCode: number;
  readonly refusal?: RefusalJson | undefined;
}

export interface CommandObservationSummary {
  readonly command: string;
  readonly pages: ReadonlyArray<string>;
  readonly startedMs: number;
  readonly endedMs: number;
  readonly exitCode?: number | undefined;
  readonly printsItself: boolean;
  readonly stdoutBytes: number;
  readonly findingCodes: ReadonlyArray<string>;
  readonly refused?: string | undefined;
  readonly exception?: string | undefined;
}

export interface RunLeafCommandOptions {
  /** When true, refusals also print a human line to stderr. */
  readonly stderrApart?: boolean | undefined;
  /**
   * Whether a person reads the output at a terminal, rather than an agent or a program:
   * help is colored, a result's JSON indented, and a refusal in words alone.
   */
  readonly forPerson?: boolean | undefined;
  readonly writeStdout?: ((line: string) => Effect.Effect<void>) | undefined;
  readonly writeStderr?: ((line: string) => Effect.Effect<void>) | undefined;
  /** Optional observer called with the completed command summary (`leaf_command`). */
  readonly onFinish?:
    | ((summary: CommandObservationSummary) => Effect.Effect<void>)
    | undefined;
}

const PrintsItselfAnnotation = Context.Reference<boolean>(
  "leaf/server/platform/PrintsItselfAnnotation",
  { defaultValue: () => false },
);

const PassthroughArgsAnnotation = Context.Reference<boolean>(
  "leaf/server/platform/PassthroughArgsAnnotation",
  { defaultValue: () => false },
);

const MultiValueFlagsAnnotation = Context.Reference<Readonly<Record<string, number>>>(
  "leaf/server/platform/MultiValueFlagsAnnotation",
  { defaultValue: () => ({}) },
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
 * leading `--help`, for a command that hands them to another program.
 */
export const passthroughArgs = <const Name extends string, Input, E, R, ContextInput>(
  command: Command.Command<Name, Input, ContextInput, E, R>,
): Command.Command<Name, Input, ContextInput, E, R> =>
  command.pipe(Command.annotate(PassthroughArgsAnnotation, true));

/**
 * Allows fixed-arity multi-value flags (`--replace DIR DIGEST` or
 * `--replace=DIR DIGEST`) to consume `arity` consecutive tokens into repeated
 * `--flag=val` tokens.
 */
export const multiValueFlags =
  (specs: Readonly<Record<string, number>>) =>
  <const Name extends string, Input, E, R, ContextInput>(
    command: Command.Command<Name, Input, ContextInput, E, R>,
  ): Command.Command<Name, Input, ContextInput, E, R> =>
    command.pipe(Command.annotate(MultiValueFlagsAnnotation, specs));

/** Shared `--starter ANSWER_FD LOCK_FD` CLI flag for detached child processes. */
export const starterFlag = Flag.String("starter").pipe(
  Flag.atLeast(2),
  Flag.withDescription("Detached starter file descriptors: ANSWER_FD LOCK_FD."),
);

/** Parse `--starter ANSWER_FD LOCK_FD` values into integer file descriptors. */
export const parseStarterFds = (
  starter: ReadonlyArray<string>,
): Effect.Effect<readonly [answerFd: number, lockFd: number], RefusedError> => {
  const answerFd = Number(starter[0]);
  const lockFd = Number(starter[1]);
  if (!Number.isInteger(answerFd) || !Number.isInteger(lockFd)) {
    return Effect.fail(
      new RefusedError({
        reason: "--starter expects two integer file descriptors",
        exitCode: 2,
      }),
    );
  }
  return Effect.succeed([answerFd, lockFd] as const);
};

/** Override the exit status for CLI usage errors on this command (e.g. `1` on `hook` so Claude Code never reads usage errors as exit-2 rewake). */
export const usageExitCode =
  (code: number) =>
  <const Name extends string, Input, E, R, ContextInput>(
    command: Command.Command<Name, Input, ContextInput, E, R>,
  ): Command.Command<Name, Input, ContextInput, E, R> =>
    command.pipe(Command.annotate(UsageExitCodeAnnotation, code));

type AnsweredError =
  | RefusedError
  | ServerChangingError
  | ExitStatusError
  | FileLockError
  | RecordCorruptError
  | PlatformError.PlatformError;

/**
 * Effect's own `--help` without its `-h`. Effect reads an unknown `-abc` as three flags,
 * so an `h` in a mistyped flag or a path would print help and exit 0, with nothing done.
 */
const LEAF_BUILTINS = [
  GlobalFlag.Action({
    ...GlobalFlag.Help,
    flag: Flag.Boolean("help").pipe(
      Flag.withDescription("Show help information"),
      Flag.withDefault(false),
    ),
  }),
] as const;

const flagToken = (name: string): string =>
  name.length === 1 ? `-${name}` : `--${name}`;

const rewriteLeafCommandArgs = (
  root: Command.Command.Any,
  command: Command.Command.Any,
  path: ReadonlyArray<string>,
  args: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const specOpt = CommandSpec.resolve(root, path, { builtIns: LEAF_BUILTINS });
  const flags = Option.isSome(specOpt) ? specOpt.value.flags : [];
  const multiFlags = Context.get(command.annotations, MultiValueFlagsAnnotation);

  const allFlagTokens = new Set<string>();
  const optionalValueTokens = new Set<string>();
  const valueTokens = new Set<string>();

  for (const flag of flags) {
    const names = [flagToken(flag.name), ...flag.aliases.map(flagToken)];
    for (const tok of names) {
      allFlagTokens.add(tok);
      if (flag.optionalValue !== undefined) {
        optionalValueTokens.add(tok);
      } else if (flag.type._tag !== "Boolean") {
        valueTokens.add(tok);
      }
    }
    if (flag.negation !== undefined) {
      allFlagTokens.add(flagToken(flag.negation));
    }
  }

  const isKnownFlag = (tok: string): boolean => {
    if (allFlagTokens.has(tok)) return true;
    const eq = tok.indexOf("=");
    return eq > 0 && allFlagTokens.has(tok.slice(0, eq));
  };

  const rewritten: Array<string> = [];
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i]!;
    if (token === "--") {
      rewritten.push(...args.slice(i));
      break;
    }

    const eq = token.indexOf("=");
    const flagPart = eq > 0 ? token.slice(0, eq) : token;
    const arity = Object.hasOwn(multiFlags, flagPart)
      ? multiFlags[flagPart]
      : undefined;
    if (arity !== undefined && arity > 0) {
      let remaining = arity;
      if (eq > 0) {
        rewritten.push(token);
        remaining -= 1;
      }
      let taken = 0;
      while (taken < remaining) {
        const next = args[i + 1 + taken];
        if (next === undefined || next === "--" || isKnownFlag(next)) break;
        rewritten.push(`${flagPart}=${next}`);
        taken += 1;
      }
      if (eq <= 0 && taken === 0) {
        rewritten.push(token);
      } else {
        i += taken;
      }
      continue;
    }

    if (optionalValueTokens.has(token)) {
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith("-")) {
        rewritten.push(`${token}=${next}`);
        i += 1;
        continue;
      }
      rewritten.push(token);
      continue;
    }

    if (valueTokens.has(token)) {
      const next = args[i + 1];
      if (next !== undefined) {
        rewritten.push(`${token}=${next}`);
        i += 1;
        continue;
      }
      rewritten.push(token);
      continue;
    }

    rewritten.push(token);
  }
  return rewritten;
};

/**
 * Normalize passthrough commands, fixed-arity multi-value flags, optional-value
 * flags, and dash-prefixed values following value-taking flags.
 */
export const preprocessCommandArgs = (
  root: Command.Command.Any,
  command: Command.Command.Any,
  path: ReadonlyArray<string>,
  args: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const [first, ...rest] = args;
  if (first === undefined) return args;
  if (Context.get(command.annotations, PassthroughArgsAnnotation)) {
    return ["--", "--help"].includes(first) ? args : ["--", ...args];
  }
  const sub = command.subcommands
    .flatMap((group) => group.commands)
    .find(({ alias, name }) => name === first || alias === first);
  if (sub !== undefined) {
    return [first, ...preprocessCommandArgs(root, sub, [...path, sub.name], rest)];
  }
  return rewriteLeafCommandArgs(root, command, path, args);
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
  builtIns: [...LEAF_BUILTINS],
});

const utf8Encoder = new TextEncoder();

/** What the OS said of a file a command couldn't use, after the file's path. */
const fileErrorReason = (error: unknown): string | undefined =>
  error instanceof FileLockError ||
  error instanceof RecordCorruptError ||
  PlatformError.isPlatformError(error)
    ? errorMessage(error)
    : undefined;

export const runLeafCommand = <const Name extends string, Input, E, R, ContextInput>(
  command: Command.Command<Name, Input, ContextInput, E, R>,
  args: ReadonlyArray<string>,
  options: RunLeafCommandOptions,
): Effect.Effect<CliRunResult, Exclude<E, AnsweredError>, R | Command.Environment> =>
  Effect.gen(function* () {
    const startedMs = yield* Clock.currentTimeMillis;
    const rawWriteStdout = options.writeStdout ?? ((line: string) => Console.log(line));
    const writeStderr = options.writeStderr ?? ((line: string) => Console.error(line));
    const sayApart = options.stderrApart ?? false;
    const forPerson = options.forPerson ?? false;
    const { canColor } = yield* TerminalCapabilities.TerminalCapabilities;
    const colors = forPerson && canColor;
    const formatter = CliOutput.defaultFormatter({ colors, globalFlags: "none" });
    const formatHelp = (doc: HelpDoc.HelpDoc) =>
      formatter
        .formatHelpDoc({
          ...doc,
          description: doc.description.replaceAll("\n", "\n  "),
        })
        .trimEnd() + resultHelp(doc.annotations, colors);
    const capturedHelpRef = yield* Ref.make<Option.Option<HelpDoc.HelpDoc>>(
      Option.none(),
    );
    const activePrintsItselfRef = yield* Ref.make(false);
    const observerRef = yield* Ref.make<CommandObservationState>({
      pages: new Set<string>(),
      stdoutBytes: 0,
      findingCodes: [],
    });

    const writeStdout = (line: string): Effect.Effect<void> =>
      Effect.gen(function* () {
        yield* Ref.update(observerRef, (prev) => ({
          ...prev,
          stdoutBytes: prev.stdoutBytes + utf8Encoder.encode(line).byteLength + 1,
        }));
        yield* rawWriteStdout(line);
      });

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
        }
      }),
    };

    const emitRefusal = Effect.fnUntraced(function* (
      refusal: RefusalJson,
      toStderr: boolean,
    ) {
      const usageLine = refusal.usage !== undefined ? `\nusage: ${refusal.usage}` : "";
      const words = `leaf: ${refusal.error}${usageLine}`;
      if (forPerson) {
        yield* writeStderr(words);
        return;
      }
      const jsonLine = jsonlLine(refusal);
      if (toStderr) {
        yield* writeStderr(jsonLine);
        return;
      }
      if (sayApart) yield* writeStderr(words);
      yield* writeStdout(jsonLine);
    });

    const resolvedPath = resolveCommandPath(command, args).join(" ");

    const flushObservation = (extra: {
      readonly commandOverride?: string | undefined;
      readonly exitCode?: number | undefined;
      readonly refused?: string | undefined;
      readonly exception?: string | undefined;
    }): Effect.Effect<void> => {
      if (options.onFinish === undefined) return Effect.void;
      const onFinish = options.onFinish;
      return Effect.gen(function* () {
        const snapshot = yield* Ref.getAndUpdate(observerRef, (prev) => ({
          ...prev,
          pages: new Set<string>(),
        }));
        if (snapshot.pages.size === 0) return;
        const endedMs = yield* Clock.currentTimeMillis;
        const isPrintsItself = yield* Ref.get(activePrintsItselfRef);
        yield* onFinish({
          command: extra.commandOverride ?? resolvedPath,
          pages: [...snapshot.pages],
          startedMs,
          endedMs,
          exitCode: extra.exitCode,
          printsItself: isPrintsItself,
          stdoutBytes: snapshot.stdoutBytes,
          findingCodes: snapshot.findingCodes,
          refused: extra.refused,
          exception: extra.exception,
        }).pipe(Effect.ignore);
      });
    };

    const runLayer = Layer.mergeAll(
      LeafCliConfigLayer,
      CliOutput.layer(formatter),
      CliOutput.layerPresenter(presenter),
      Layer.succeed(CommandPath, resolvedPath),
      Layer.succeed(CommandObserver, Option.some(observerRef)),
      Layer.succeed(
        CommandFlush,
        Option.some((commandOverride?: string) =>
          flushObservation({ commandOverride }),
        ),
      ),
      Layer.succeed(PrintsItselfTracker, Option.some(activePrintsItselfRef)),
      Layer.succeed(ResultWriter, (value) =>
        writeStdout(forPerson ? JSON.stringify(value, null, 2) : jsonlLine(value)),
      ),
    );

    return yield* Command.runWith(command, {
      version: "",
      renderErrors: false,
    })(preprocessCommandArgs(command, command, [command.name], args)).pipe(
      Effect.provide(runLayer),
      Effect.as<CliRunResult>({ exitCode: 0 }),
      Effect.catch(
        (
          error,
        ): Effect.Effect<
          CliRunResult,
          Exclude<E, AnsweredError>,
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
              if (toStderr) {
                yield* Ref.set(activePrintsItselfRef, true);
              }
              const exitCode = Option.isSome(captured)
                ? Context.get(captured.value.annotations, UsageExitCodeAnnotation)
                : 2;
              const refusal: RefusalJson = {
                error: [
                  ...error.errors.map((e) => e.message),
                  `see \`${error.commandPath.join(" ")} --help\``,
                ].join("; "),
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
              yield* recordCommandFindingCodes(refusal.findings).pipe(
                Effect.provideService(CommandObserver, Option.some(observerRef)),
              );
              yield* emitRefusal(refusal, toStderr);
              return { exitCode: refused.exitCode ?? 1, refusal };
            });
          }

          return Effect.gen(function* () {
            const reason = (yield* sandboxRefusal(error)) ?? fileErrorReason(error);
            if (reason !== undefined) {
              const toStderr = yield* Ref.get(activePrintsItselfRef);
              const refusal: RefusalJson = { error: reason, findings: [] };
              yield* emitRefusal(refusal, toStderr);
              return { exitCode: 1, refusal };
            }
            return yield* Effect.fail(error as Exclude<E, AnsweredError>);
          });
        },
      ),
      Effect.onExit((exit) =>
        Exit.isSuccess(exit)
          ? flushObservation({
              exitCode: exit.value.exitCode,
              refused: exit.value.refusal?.error,
            })
          : flushObservation({
              exception: Cause.hasInterruptsOnly(exit.cause)
                ? "Interrupted"
                : String(Cause.squash(exit.cause)?.constructor?.name ?? "Error"),
            }),
      ),
    );
  });

/** Standard Bun entrypoint runner shared by `server/main.ts` and `worker/server/main.ts`. */
export const runLeafCliMain = <
  const Name extends string,
  Input,
  E,
  ContextInput,
  R extends Command.Environment | SignalExit,
>(
  command: Command.Command<Name, Input, ContextInput, E, R>,
  args: ReadonlyArray<string>,
  options: {
    readonly forPerson?: Effect.Effect<boolean> | undefined;
    readonly onFinish?:
      | ((summary: CommandObservationSummary) => Effect.Effect<void>)
      | undefined;
  } = {},
): void => {
  const program = Effect.gen(function* () {
    const stderrApart = yield* detectStderrApart;
    const forPerson = yield* options.forPerson ?? stdoutIsTty;
    const result = yield* runLeafCommand(command, args, {
      stderrApart,
      forPerson,
      onFinish: options.onFinish,
      writeStdout: (line) => writeFdLineQuiet(1, line).pipe(Effect.orDie),
      writeStderr: (line) => writeFdLineQuiet(2, line).pipe(Effect.orDie),
    });
    if (result.exitCode !== 0) {
      process.exitCode = result.exitCode;
    }
  }).pipe(
    Effect.tapCause((cause) =>
      Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError(cause),
    ),
    Effect.provideService(References.LogToStderr, true),
    Effect.provide(BunServices.layer),
  );

  runMain(program, { disableErrorReporting: true });
};
