/**
 * Instruction contract between Leaf and harness modules (`hooks/claude-code.ts`,
 * `hooks/pi.ts`).
 */
import {
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import { RefusedError } from "../platform/refusals";
import { dereferenceSchema, type JsonSchema } from "../source/schema";
import { pluginRoot } from "../storage/files";

/** JSON Schema fragment matching a non-blank string (`instructions.WORDS`). */
export const WORDS_SCHEMA = {
  type: "string",
  minLength: 1,
  pattern: "\\S",
} as const;

export type ForkInstruction =
  | {
      readonly id: string;
      readonly do: "report";
      readonly basis: Readonly<Record<string, unknown>>;
    }
  | {
      readonly id: string;
      readonly do: "light-fork";
      readonly request: Readonly<{ readonly prompt: string }>;
      readonly basis: Readonly<Record<string, unknown>>;
    }
  | {
      readonly id: string;
      readonly do: "spawn-fork";
      readonly request: Readonly<{ readonly prompt: string }>;
      readonly basis: Readonly<Record<string, unknown>>;
    }
  | {
      readonly id: string;
      readonly do: "complete";
      readonly request: Readonly<Record<string, unknown>>;
      readonly basis: Readonly<Record<string, unknown>>;
    };

export const lightFork = (
  id: string,
  prompt: string,
  basis: Readonly<Record<string, unknown>>,
): ForkInstruction => ({
  id,
  do: "light-fork",
  request: { prompt },
  basis,
});

export const completeInstruction = (
  id: string,
  request: Readonly<Record<string, unknown>>,
  basis: Readonly<Record<string, unknown>>,
): ForkInstruction => ({
  id,
  do: "complete",
  request,
  basis,
});

export const spawnFork = (
  id: string,
  prompt: string,
  basis: Readonly<Record<string, unknown>>,
): ForkInstruction => ({
  id,
  do: "spawn-fork",
  request: { prompt },
  basis,
});

/** Extract optional `{ usage, elapsedMs }` diagnostics from a module report payload. */
export const runFacts = (
  payload: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> => {
  const out: Record<string, unknown> = {};
  if (payload["usage"] !== undefined && payload["usage"] !== null) {
    out["usage"] = payload["usage"];
  }
  if (payload["elapsed_ms"] !== undefined && payload["elapsed_ms"] !== null) {
    out["elapsedMs"] = payload["elapsed_ms"];
  }
  return out;
};

/** Effect Schema matching a non-blank string (`instructions.WORDS`). */
export const WordsSchema = Schema.String.pipe(Schema.check(Schema.isPattern(/\S/)));

/**
 * Parse a JSON object out of a model's reply (extracting from the first `{` to
 * the last `}`) and decode it with an Effect `Schema`.
 */
export const readAnswerSchema = <A, I>(
  text: string,
  schema: Schema.Codec<A, I>,
): Effect.Effect<A, RefusedError> => {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) {
    return Effect.fail(new RefusedError({ reason: "the answer holds no JSON object" }));
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return Effect.fail(new RefusedError({ reason: `the answer is not JSON (${msg})` }));
  }
  return Schema.decodeUnknownEffect(schema)(parsed, {
    onExcessProperty: "error",
  }).pipe(
    Effect.mapError(
      (error) =>
        new RefusedError({
          reason: `the answer doesn't fit its schema: ${error.message}`,
        }),
    ),
  );
};

/**
 * Parse a JSON object out of a model's reply (extracting from the first `{` to
 * the last `}` so fenced or prefaced replies still parse) and validate it
 * against `schema` via Draft 2020-12 (`@cfworker/json-schema`).
 */
export const readAnswer = (
  text: string,
  schema: JsonSchema,
): Effect.Effect<Readonly<Record<string, unknown>>, RefusedError> => {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) {
    return Effect.fail(new RefusedError({ reason: "the answer holds no JSON object" }));
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return Effect.fail(new RefusedError({ reason: `the answer is not JSON (${msg})` }));
  }
  const deref = dereferenceSchema(schema);
  const validationError = deref.validateSubschema(deref.root, parsed);
  if (validationError !== null) {
    return Effect.fail(
      new RefusedError({
        reason: `the answer doesn't fit its schema: ${validationError.message}`,
      }),
    );
  }
  if (!Predicate.isObject(parsed) || Array.isArray(parsed)) {
    return Effect.fail(
      new RefusedError({ reason: "the answer must be a JSON object" }),
    );
  }
  return Effect.succeed(parsed);
};

/**
 * Extract one paragraph (plus any fenced code block immediately after it) from
 * `skills/leaf/references/<name>` opening with `opening`.
 */
export const referenceParagraph = Effect.fn("instructions.referenceParagraph")(
  function* (
    name: string,
    opening: string,
  ): Effect.fn.Return<
    string,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const root = yield* pluginRoot();
    const refPath = pathService.join(root, "skills", "leaf", "references", name);
    const text = yield* fs.readFileString(refPath);
    const needle = `\n\n${opening}`;
    const idx = text.indexOf(needle);
    if (idx < 0) {
      return yield* new RefusedError({
        reason: `${name} has no paragraph opening ${JSON.stringify(opening)}`,
      });
    }
    const start = idx + 2;
    let end = text.indexOf("\n\n", start);
    while (end >= 0 && text.startsWith("```", end + 2)) {
      const fenceLineEnd = text.indexOf("\n", end + 2);
      const closed = text.indexOf("\n```", fenceLineEnd);
      if (closed < 0) {
        end = -1;
        break;
      }
      end = text.indexOf("\n\n", closed + 4);
    }
    return end < 0 ? text.slice(start) : text.slice(start, end);
  },
);

/** Read several guidance paragraphs from `skills/leaf/references/`. */
export const guidance = (
  passages: ReadonlyArray<readonly [name: string, opening: string]>,
): Effect.Effect<
  ReadonlyArray<string>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> => Effect.forEach(passages, ([name, opening]) => referenceParagraph(name, opening));
