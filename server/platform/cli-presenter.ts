/**
 * Leaf CLI runner wrapping Effect 4.2.1 `effect/cli` under Leaf's JSON stdout
 * and refusal contract (`src/leaf/commands/cli.py`).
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
import {
  RefusedError,
  type RefusalJson,
  sandboxRefusal,
  toRefusalJson,
} from "./refusals";

export interface CliRunResult {
  readonly exitCode: number;
  readonly refusal?: RefusalJson | undefined;
}

export interface RunLeafCommandOptions {
  readonly version: string;
  /** When true, refusals also print a human line to stderr. */
  readonly stderrApart?: boolean | undefined;
  /** Lazy path to `skills/leaf/references/harnesses.md` for sandbox refusal wording. */
  readonly sandboxDocs?:
    | Effect.Effect<string, never, FileSystem.FileSystem | Path.Path>
    | undefined;
  readonly writeStdout?: ((line: string) => Effect.Effect<void>) | undefined;
  readonly writeStderr?: ((line: string) => Effect.Effect<void>) | undefined;
}

const PrintsItselfAnnotation = Context.Reference<boolean>(
  "leaf/server/platform/PrintsItselfAnnotation",
  { defaultValue: () => false },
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

const LeafCliConfigLayer: Layer.Layer<never> = CliConfig.layer({
  builtIns: [GlobalFlag.Help, GlobalFlag.Version],
});

export const runLeafCommand = <const Name extends string, Input, E, R, ContextInput>(
  command: Command.Command<Name, Input, ContextInput, E, R>,
  args: ReadonlyArray<string>,
  options: RunLeafCommandOptions,
): Effect.Effect<
  CliRunResult,
  Exclude<E, RefusedError | CliError.ShowHelp>,
  R | Command.Environment
> =>
  Effect.gen(function* () {
    const writeStdout = options.writeStdout ?? ((line: string) => Console.log(line));
    const writeStderr = options.writeStderr ?? ((line: string) => Console.error(line));
    const sayApart = options.stderrApart ?? false;
    const formatter = CliOutput.defaultFormatter({ colors: false });
    const capturedHelpRef = yield* Ref.make<Option.Option<HelpDoc.HelpDoc>>(
      Option.none(),
    );
    const activePrintsItselfRef = yield* Ref.make(false);

    const presenter: CliOutput.Presenter = {
      present: Effect.fnUntraced(function* (event) {
        switch (event._tag) {
          case "Help": {
            if (event.reason === "Requested") {
              yield* writeStdout(formatter.formatHelpDoc(event.helpDoc));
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

    const runLayer = Layer.mergeAll(
      LeafCliConfigLayer,
      CliOutput.layer(formatter),
      CliOutput.layerPresenter(presenter),
      Layer.succeed(PrintsItselfTracker, Option.some(activePrintsItselfRef)),
    );

    return yield* Command.runWith(command, {
      version: options.version,
      renderErrors: false,
    })(args).pipe(
      Effect.provide(runLayer),
      Effect.as<CliRunResult>({ exitCode: 0 }),
      Effect.catch(
        (
          error,
        ): Effect.Effect<
          CliRunResult,
          Exclude<E, RefusedError | CliError.ShowHelp>,
          FileSystem.FileSystem | Path.Path
        > => {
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
              const toStderr =
                Option.isSome(captured) &&
                Context.get(captured.value.annotations, PrintsItselfAnnotation);
              const refusal: RefusalJson = {
                error: error.errors.map((e) => e.message).join("; "),
                findings: [],
                ...(usage !== undefined ? { usage } : {}),
              };
              yield* emitRefusal(refusal, toStderr);
              return { exitCode: 2, refusal };
            });
          }

          if (error instanceof RefusedError) {
            return Effect.gen(function* () {
              const toStderr = yield* Ref.get(activePrintsItselfRef);
              const refusal = toRefusalJson(error);
              yield* emitRefusal(refusal, toStderr);
              return { exitCode: error.exitCode ?? 1, refusal };
            });
          }

          return Effect.gen(function* () {
            const sandboxReason =
              options.sandboxDocs !== undefined
                ? yield* sandboxRefusal(error, options.sandboxDocs)
                : undefined;
            if (sandboxReason !== undefined) {
              const toStderr = yield* Ref.get(activePrintsItselfRef);
              const refusal: RefusalJson = { error: sandboxReason, findings: [] };
              yield* emitRefusal(refusal, toStderr);
              return { exitCode: 1, refusal };
            }
            return yield* Effect.fail(
              error as Exclude<E, RefusedError | CliError.ShowHelp>,
            );
          });
        },
      ),
    );
  });
