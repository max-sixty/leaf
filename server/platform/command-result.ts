/**
 * What a command prints, declared once as an Effect `Schema`. `resultCommand` builds the
 * command from it: the handler returns the schema's type, that value is the one JSON
 * line on stdout, and `--help` ends with the schema's fields (`resultHelp`), which is
 * what an agent reads to write a `jq` filter. A field's words are its `description`
 * (`Schema.annotateKey`), and a schema with an `identifier` shows its fields once.
 */
import { Console, Context, Effect, type JsonSchema, Schema } from "effect";
import { Command } from "effect/cli";
import { jsonlLine } from "../records/events";

type ResultSchema = Schema.Codec<Readonly<Record<string, unknown>>>;

const Result = Context.Reference<ResultSchema | undefined>(
  "leaf/server/platform/CommandResult",
  { defaultValue: () => undefined },
);

export const resultCommand = <
  const Name extends string,
  const Config extends Command.Command.Config,
  S extends ResultSchema,
  E,
  R,
>(
  name: Name,
  config: Config,
  result: S,
  handler: (
    input: Command.Command.Config.Infer<Config>,
  ) => Effect.Effect<S["Type"], E, R>,
) =>
  Command.make(name, config, (input) =>
    Effect.flatMap(handler(input), (value) => Console.log(jsonlLine(value))),
  ).pipe(Command.annotate(Result, result));

type Json = JsonSchema.JsonSchema;

const wordsOf = (schema: Json): string | undefined =>
  [schema, ...((schema.allOf as ReadonlyArray<Json> | undefined) ?? [])]
    .map((each) => each.description as string | undefined)
    .find((words) => words !== undefined);

const typeOf = (schema: Json): string => {
  if (typeof schema.$ref === "string") return schema.$ref.split("/").at(-1)!;
  if (Array.isArray(schema.anyOf)) return schema.anyOf.map(typeOf).join(" | ");
  if (Array.isArray(schema.enum))
    return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
  if (schema.type === "array") {
    const items = typeOf((schema.items as Json | undefined) ?? {});
    return items.includes(" | ") ? `(${items})[]` : `${items}[]`;
  }
  if (
    schema.properties === undefined &&
    typeof schema.additionalProperties === "object"
  )
    return `{[key]: ${typeOf(schema.additionalProperties as Json)}}`;
  return (schema.type as string | undefined) ?? "any";
};

/** Each field of the objects `schema` holds, a line each, theirs indented below. */
const fieldLines = (schema: Json, indent: string): ReadonlyArray<string> => {
  const held = [
    ...((schema.anyOf as ReadonlyArray<Json> | undefined) ?? []),
    ...[schema.items, schema.additionalProperties].filter(
      (each): each is Json => typeof each === "object" && each !== null,
    ),
  ];
  const required = (schema.required as ReadonlyArray<string> | undefined) ?? [];
  return [
    ...Object.entries(
      (schema.properties as Record<string, Json> | undefined) ?? {},
    ).flatMap(([name, field]) => {
      const words = wordsOf(field);
      return [
        `${indent}${name}${required.includes(name) ? "" : "?"}: ${typeOf(field)}${words === undefined ? "" : ` — ${words}`}`,
        ...fieldLines(field, `${indent}  `),
      ];
    }),
    ...held.flatMap((each) => fieldLines(each, indent)),
  ];
};

/** The end of a command's help: the fields of what it prints, and "" for a command that
 * declares no result. */
export const resultHelp = (annotations: Context.Context<never>): string => {
  const result = Context.get(annotations, Result);
  if (result === undefined) return "";
  const { definitions, schema } = Schema.toJsonSchemaDocument(result);
  return [
    "\n\nRESULT",
    ...fieldLines(schema, "  "),
    ...Object.entries(definitions).flatMap(([name, named]) => [
      `  ${name}:`,
      ...fieldLines(named, "    "),
    ]),
  ].join("\n");
};
