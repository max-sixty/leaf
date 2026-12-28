/**
 * What a command prints, declared once as an Effect `Schema`: of its one JSON object
 * (`resultCommand`), or of each line where it prints several (`linesCommand`). The
 * handler returns values of the schema's type, the command prints them, and `--help`
 * ends with the schema's fields (`resultHelp`), which is what an agent reads to write a
 * `jq` filter. It names the `findings` that `resultCommand` adds itself, since a filter
 * written without them would drop what Leaf noted.
 *
 * A field's words are its `description` (`annotateKey`). A schema with an `identifier`
 * shows by that name where a field holds it, and its fields once, below. Give each
 * object of a union one, since the fields of two unnamed objects run together.
 */
import {
  Console,
  Context,
  Effect,
  type JsonSchema,
  Option,
  Ref,
  Schema,
  Stream,
} from "effect";
import { Command } from "effect/cli";
import { styleText } from "node:util";
import { writeFdLine } from "./fs-ops";
import {
  ExitStatusError,
  RefusedError,
  findingToJson,
  type StructuredFinding,
} from "./refusals";

const LINE_BREAK_ESCAPE_RE = /[\u2028\u2029\u0085]/g;
const LINE_BREAK_ESCAPES: Readonly<Record<string, string>> = {
  "\u2028": "\\u2028",
  "\u2029": "\\u2029",
  "\u0085": "\\u0085",
};

/**
 * Serialize one JSON object as one physical JSONL line, escaping raw U+2028,
 * U+2029, and U+0085 so line-splitting readers never split a field across lines.
 */
export const jsonlLine = (value: object): string =>
  JSON.stringify(value).replaceAll(
    LINE_BREAK_ESCAPE_RE,
    (ch) => LINE_BREAK_ESCAPES[ch] ?? ch,
  );

type ResultSchema = Schema.Codec<Readonly<Record<string, unknown>>>;

interface Declared {
  readonly heading: "RESULT" | "EACH LINE";
  readonly schema: ResultSchema;
}

const Result = Context.Reference<Declared | undefined>(
  "leaf/server/platform/CommandResult",
  { defaultValue: () => undefined },
);

/** Prints a command's JSON object; `runLeafCommand` binds it to `writeStdout`. */
export const ResultWriter = Context.Reference<
  (value: Readonly<Record<string, unknown>>) => Effect.Effect<void>
>("leaf/server/platform/ResultWriter", {
  defaultValue: () => (value) => Console.log(jsonlLine(value)),
});

/** Resolved subcommand path (e.g. `"thread create"`) bound by `runLeafCommand`. */
export const CommandPath = Context.Reference<string>(
  "leaf/server/platform/CommandPath",
  { defaultValue: () => "" },
);

export interface CommandObservationState {
  readonly pages: ReadonlySet<string>;
  readonly stdoutBytes: number;
  readonly findingCodes: ReadonlyArray<string>;
}

/** Per-invocation collector of acted-on pages, stdout bytes, and finding codes. */
export const CommandObserver = Context.Reference<
  Option.Option<Ref.Ref<CommandObservationState>>
>("leaf/server/platform/CommandObserver", {
  defaultValue: () => Option.none(),
});

/** Early flush hook for long-lived commands like `leaf wait`. */
export const CommandFlush = Context.Reference<
  Option.Option<(commandOverride?: string) => Effect.Effect<void>>
>("leaf/server/platform/CommandFlush", {
  defaultValue: () => Option.none(),
});

/**
 * Note that the running CLI command acted on `pageDir`.
 * No-op outside `runLeafCommand` (e.g. inside `PageServer` requests).
 */
export const actingOn = (pageDir: string): Effect.Effect<void> =>
  Effect.gen(function* () {
    const observer = yield* CommandObserver;
    if (Option.isSome(observer)) {
      yield* Ref.update(observer.value, (prev) => {
        if (prev.pages.has(pageDir)) return prev;
        const pages = new Set(prev.pages);
        pages.add(pageDir);
        return { ...prev, pages };
      });
    }
  });

/** Record finding codes emitted by a command result or refusal (deduplicated). */
export const recordCommandFindingCodes = (
  findings: ReadonlyArray<unknown>,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const observer = yield* CommandObserver;
    if (Option.isNone(observer)) return;
    const codes: Array<string> = [];
    for (const item of findings) {
      if (typeof item === "object" && item !== null && "code" in item) {
        const code = (item as { readonly code?: unknown }).code;
        if (typeof code === "string" && code.length > 0) {
          codes.push(code);
        }
      }
    }
    if (codes.length === 0) return;
    yield* Ref.update(observer.value, (prev) => {
      const seen = new Set(prev.findingCodes);
      const next = [...prev.findingCodes];
      for (const code of codes) {
        if (!seen.has(code)) {
          seen.add(code);
          next.push(code);
        }
      }
      return { ...prev, findingCodes: next };
    });
  });

/** Flush the current command's `leaf_command` observation early (e.g. before `wait` blocks). */
export const flushCommandObservation = (
  commandOverride?: string,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const flush = yield* CommandFlush;
    if (Option.isSome(flush)) {
      yield* flush.value(commandOverride);
    }
  });

type AdviceDeliverer = (
  command: string,
  record: Readonly<Record<string, unknown>>,
  findings: ReadonlyArray<StructuredFinding>,
) => Effect.Effect<boolean>;

interface AdviceCollectorState {
  readonly notes: ReadonlyArray<StructuredFinding>;
  readonly deliver?: AdviceDeliverer | undefined;
}

/** Advice findings collected during a `resultCommand` execution. */
export const AdviceCollector = Context.Reference<
  Option.Option<Ref.Ref<AdviceCollectorState>>
>("leaf/server/platform/AdviceCollector", {
  defaultValue: () => Option.none(),
});

/**
 * Register an agent step-queue deliverer (`tellAgent`) for the enclosing
 * `resultCommand`. When the command succeeds (`exitCode === 0`) with notes,
 * returning `true` queues them for the agent's next hook step and omits them
 * from the printed JSON object.
 */
export const registerAdviceQueue = (deliver: AdviceDeliverer): Effect.Effect<void> =>
  Effect.gen(function* () {
    const collector = yield* AdviceCollector;
    if (Option.isSome(collector)) {
      yield* Ref.update(collector.value, (prev) => ({ ...prev, deliver }));
    }
  });

/** Run `effect` with a fresh advisory findings collector, returning its result and notes. */
export const collectFindings = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<
  { readonly value: A; readonly findings: ReadonlyArray<StructuredFinding> },
  E,
  R
> =>
  Effect.gen(function* () {
    const adviceRef = yield* Ref.make<AdviceCollectorState>({ notes: [] });
    const value = yield* effect.pipe(
      Effect.provideService(AdviceCollector, Option.some(adviceRef)),
    );
    const { notes } = yield* Ref.get(adviceRef);
    return { value, findings: notes };
  });

/**
 * Record advisory findings beside a `resultCommand`'s printed JSON object (in
 * its `findings` array), or emit each as a JSON line on stderr when outside a
 * `resultCommand`. Deduplicates identical findings.
 */
export const noteFindings = (
  ...findings: ReadonlyArray<StructuredFinding>
): Effect.Effect<void> =>
  findings.length === 0
    ? Effect.void
    : Effect.gen(function* () {
        const collector = yield* AdviceCollector;
        if (Option.isSome(collector)) {
          yield* Ref.update(collector.value, (prev) => {
            const seen = new Set(
              prev.notes.map((f) => JSON.stringify(findingToJson(f))),
            );
            const next = [...prev.notes];
            for (const f of findings) {
              const key = JSON.stringify(findingToJson(f));
              if (!seen.has(key)) {
                seen.add(key);
                next.push(f);
              }
            }
            return { ...prev, notes: next };
          });
          return;
        }
        for (const f of findings) {
          yield* writeFdLine(2, jsonlLine(findingToJson(f))).pipe(Effect.ignore);
        }
      });

export const resultCommand = <
  const Name extends string,
  const Config extends Command.Command.Config,
  S extends ResultSchema,
  E,
  R,
>(
  name: Name,
  config: Config,
  schema: S,
  handler: (
    input: Command.Command.Config.Infer<Config>,
  ) => Effect.Effect<S["Type"], E, R>,
  options?: { readonly exitCode?: (value: S["Type"]) => number },
) =>
  Command.make(name, config, (input) =>
    Effect.gen(function* () {
      const adviceRef = yield* Ref.make<AdviceCollectorState>({ notes: [] });
      const value = yield* handler(input).pipe(
        Effect.provideService(AdviceCollector, Option.some(adviceRef)),
        Effect.catch((error) =>
          Ref.get(adviceRef).pipe(
            Effect.flatMap(({ notes }) =>
              Effect.fail(
                error instanceof RefusedError && notes.length > 0
                  ? new RefusedError({
                      // A refusal's findings print without their words, so it says them.
                      reason: [error.reason, ...notes.map((f) => f.text)].join("\n"),
                      exitCode: error.exitCode,
                      cause: error.cause,
                      findings: [...(error.findings ?? []), ...notes],
                    })
                  : error,
              ),
            ),
          ),
        ),
      );
      const { deliver, notes } = yield* Ref.get(adviceRef);
      const exitCode = options?.exitCode?.(value) ?? 0;
      const commandPath = (yield* CommandPath) || name;
      const queued =
        notes.length > 0 && exitCode === 0 && deliver !== undefined
          ? yield* deliver(commandPath, value, notes)
          : false;
      const emitted =
        notes.length > 0 && !queued
          ? {
              ...value,
              findings: [
                ...(Array.isArray(value["findings"]) ? value["findings"] : []),
                ...notes.map((f) => findingToJson(f, { text: true })),
              ],
            }
          : value;
      if (Array.isArray(emitted["findings"])) {
        yield* recordCommandFindingCodes(emitted["findings"]);
      }
      const write = yield* ResultWriter;
      yield* write(emitted);
      if (exitCode !== 0) {
        return yield* new ExitStatusError({ exitCode });
      }
    }),
  ).pipe(Command.annotate(Result, { heading: "RESULT", schema }));

/** Each line is written as its value arrives, until the values end or stdout closes. */
export const linesCommand = <
  const Name extends string,
  const Config extends Command.Command.Config,
  S extends ResultSchema,
  E,
  R,
>(
  name: Name,
  config: Config,
  schema: S,
  handler: (
    input: Command.Command.Config.Infer<Config>,
  ) => Stream.Stream<S["Type"], E, R>,
) =>
  Command.make(name, config, (input) =>
    handler(input).pipe(
      Stream.runForEach((value) => writeFdLine(1, jsonlLine(value))),
      Effect.catchTag("BrokenPipeError", () => Effect.void),
    ),
  ).pipe(Command.annotate(Result, { heading: "EACH LINE", schema }));

type Json = JsonSchema.JsonSchema;

const listOf = (value: unknown) => (value as ReadonlyArray<Json> | undefined) ?? [];
const isSchema = (value: unknown): value is Json =>
  typeof value === "object" && value !== null;

const typeOf = (schema: Json): string => {
  if (typeof schema.$ref === "string") return schema.$ref.split("/").at(-1)!;
  if (Array.isArray(schema.anyOf)) return schema.anyOf.map(typeOf).join(" | ");
  if (Array.isArray(schema.enum))
    return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
  if (schema.type === "array") {
    const items = typeOf((schema.items as Json | undefined) ?? {});
    return items.includes(" | ") ? `(${items})[]` : `${items}[]`;
  }
  if (schema.properties === undefined && isSchema(schema.additionalProperties))
    return `{[key]: ${typeOf(schema.additionalProperties)}}`;
  return (schema.type as string | undefined) ?? "any";
};

type Style = (as: "bold" | "green" | "dim", text: string) => string;

/** Each field of the objects `schema` holds, a line each, theirs indented below. */
const fieldLines = (
  schema: Json,
  indent: string,
  style: Style,
): ReadonlyArray<string> => {
  const required = (schema.required as ReadonlyArray<string> | undefined) ?? [];
  const fields = Object.entries((schema.properties ?? {}) as Record<string, Json>);
  return [
    ...fields.flatMap(([name, field]) => {
      const words = [field, ...listOf(field.allOf)].find((each) => each.description);
      return [
        `${indent}${style("green", name)}${required.includes(name) ? "" : "?"}: ` +
          style("dim", typeOf(field)) +
          (words === undefined ? "" : ` — ${words.description}`),
        ...fieldLines(field, `${indent}  `, style),
      ];
    }),
    // `StructWithRest`: what an open object may hold besides its declared fields.
    ...listOf(schema.allOf).flatMap(({ additionalProperties: rest }) =>
      isSchema(rest) ? [`${indent}[key]: ${style("dim", typeOf(rest))}`] : [],
    ),
    ...[...listOf(schema.anyOf), schema.items, schema.additionalProperties].flatMap(
      (held) => (isSchema(held) ? fieldLines(held, indent, style) : []),
    ),
  ];
};

const NOTED: Json = {
  type: "array",
  items: { type: "object" },
  description: "what Leaf noted, each with its `severity` and `text`",
};

/** `schema` with the `findings` that `resultCommand` may add, unless it declares its own. */
const withNoted = (schema: Json): Json => {
  const fields = (schema.properties ?? {}) as Record<string, Json>;
  return {
    ...schema,
    properties: { ...fields, findings: fields["findings"] ?? NOTED },
  };
};

/**
 * The end of a command's help, "" for a command that declares no result. Its colors are
 * those `CliOutput.defaultFormatter` gives a heading, a flag's name and its type.
 */
export const resultHelp = (
  annotations: Context.Context<never>,
  colors: boolean,
): string => {
  const declared = Context.get(annotations, Result);
  if (declared === undefined) return "";
  const style: Style = (as, text) =>
    colors ? styleText(as, text, { validateStream: false }) : text;
  const { definitions, schema } = Schema.toJsonSchemaDocument(declared.schema);
  const names = Object.keys(definitions);
  // The objects the command prints: this one, or those it names under TYPES.
  const printed =
    declared.heading === "RESULT" ? [schema, ...listOf(schema.anyOf)] : [];
  const noted = new Set(printed.filter(({ $ref }) => $ref !== undefined).map(typeOf));
  return [
    "",
    style("bold", declared.heading),
    ...(schema.properties === undefined
      ? [`  ${style("dim", typeOf(schema))}`]
      : fieldLines(printed.length > 0 ? withNoted(schema) : schema, "  ", style)),
    ...(names.length === 0 ? [] : ["", style("bold", "TYPES")]),
    ...fieldLines(
      {
        properties: Object.fromEntries(
          Object.entries(definitions).map(([name, each]) => [
            name,
            noted.has(name) ? withNoted(each) : each,
          ]),
        ),
        required: names,
      },
      "  ",
      style,
    ),
  ]
    .map((line) => `\n${line}`)
    .join("");
};
