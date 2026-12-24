/**
 * What a command prints, declared once as an Effect `Schema`: of its one JSON object
 * (`resultCommand`), or of each line where it prints several (`linesCommand`). The
 * handler returns values of the schema's type, the command prints them, and `--help`
 * ends with the schema's fields (`resultHelp`), which is what an agent reads to write a
 * `jq` filter.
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
import { writeFdLine } from "./fs-ops";
import { ExitStatusError, findingToJson, type StructuredFinding } from "./refusals";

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
export const jsonlLine = (value: Readonly<Record<string, unknown>>): string =>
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

/** Output sink for `resultCommand`; `runLeafCommand` binds it to `writeStdout`. */
export const ResultWriter = Context.Reference<
  (value: Readonly<Record<string, unknown>>) => Effect.Effect<void>
>("leaf/server/platform/ResultWriter", {
  defaultValue: () => (value) => Console.log(jsonlLine(value)),
});

/** Advice findings collected during a `resultCommand` execution (`findings.note`). */
const AdviceCollector = Context.Reference<
  Option.Option<Ref.Ref<Array<StructuredFinding>>>
>("leaf/server/platform/AdviceCollector", {
  defaultValue: () => Option.none(),
});

/**
 * Record advisory findings beside a `resultCommand`'s printed JSON object (in
 * its `findings` array), or emit each as a JSON line on stderr when outside a
 * `resultCommand` (`findings.note`). Deduplicates identical findings.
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
            const seen = new Set(prev.map((f) => JSON.stringify(findingToJson(f))));
            const next = [...prev];
            for (const f of findings) {
              const key = JSON.stringify(findingToJson(f));
              if (!seen.has(key)) {
                seen.add(key);
                next.push(f);
              }
            }
            return next;
          });
          return;
        }
        for (const f of findings) {
          yield* writeFdLine(2, jsonlLine(findingToJson(f))).pipe(
            Effect.catchTag("BrokenPipeError", () => Effect.void),
            Effect.ignore,
          );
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
      const adviceRef = yield* Ref.make<Array<StructuredFinding>>([]);
      const value = yield* handler(input).pipe(
        Effect.provideService(AdviceCollector, Option.some(adviceRef)),
      );
      const noted = yield* Ref.get(adviceRef);
      const emitted =
        noted.length > 0
          ? {
              ...value,
              findings: [
                ...(Array.isArray(value["findings"]) ? value["findings"] : []),
                ...noted.map((f) => findingToJson(f, { text: true })),
              ],
            }
          : value;
      const write = yield* ResultWriter;
      yield* write(emitted);
      const exitCode = options?.exitCode?.(value) ?? 0;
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

/** Each field of the objects `schema` holds, a line each, theirs indented below. */
const fieldLines = (schema: Json, indent: string): ReadonlyArray<string> => {
  const required = (schema.required as ReadonlyArray<string> | undefined) ?? [];
  const fields = Object.entries((schema.properties ?? {}) as Record<string, Json>);
  return [
    ...fields.flatMap(([name, field]) => {
      const words = [field, ...listOf(field.allOf)].find((each) => each.description);
      return [
        `${indent}${name}${required.includes(name) ? "" : "?"}: ${typeOf(field)}` +
          (words === undefined ? "" : ` — ${words.description}`),
        ...fieldLines(field, `${indent}  `),
      ];
    }),
    // `StructWithRest`: what an open object may hold besides its declared fields.
    ...listOf(schema.allOf).flatMap(({ additionalProperties: rest }) =>
      isSchema(rest) ? [`${indent}[key]: ${typeOf(rest)}`] : [],
    ),
    ...[...listOf(schema.anyOf), schema.items, schema.additionalProperties].flatMap(
      (held) => (isSchema(held) ? fieldLines(held, indent) : []),
    ),
  ];
};

/** The end of a command's help, "" for a command that declares no result. */
export const resultHelp = (annotations: Context.Context<never>): string => {
  const declared = Context.get(annotations, Result);
  if (declared === undefined) return "";
  const { definitions, schema } = Schema.toJsonSchemaDocument(declared.schema);
  const names = Object.keys(definitions);
  return [
    "",
    declared.heading,
    ...(schema.properties === undefined
      ? [`  ${typeOf(schema)}`]
      : fieldLines(schema, "  ")),
    ...(names.length === 0 ? [] : ["", "TYPES"]),
    ...fieldLines({ properties: definitions, required: names }, "  "),
  ]
    .map((line) => `\n${line}`)
    .join("");
};
