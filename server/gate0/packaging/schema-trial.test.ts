import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Option, Path, Schema } from "effect";
import { protocolBreaks } from "../../../build/browser/protocol.mjs";
import {
  buildLeafResources,
  checkSchema,
  compileValidator,
  isAwareDateTime,
  isBrowserUrl,
  isEcmaRegex,
  type JsonSchemaObject,
  type KernelEventContract,
  normalizeEffectJsonSchema,
  unresolvedSchemaReference,
  validateInstance,
} from "./schema-trial.ts";

const REPO_ROOT_SEGMENTS = ["..", "..", ".."] as const;

const MINIMAL_VERB_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    unit: { type: "string", minLength: 1 },
    detail: { type: "object" },
    record: { type: "object" },
    writer: { const: "agent" },
    attention: { const: true },
    unsent: { const: true },
    decides: { const: true },
  },
  required: ["unit"],
  additionalProperties: false,
};

const loadRepoSchemas = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.resolve(import.meta.dirname, ...REPO_ROOT_SEGMENTS);
  const kernelText = yield* fs.readFileString(
    path.join(root, "browser", "runtime", "kernel-registry.json"),
  );
  const stateText = yield* fs.readFileString(
    path.join(root, "src", "leaf", "serving", "served_state", "state.schema.json"),
  );
  const baselineText = yield* fs.readFileString(
    path.join(root, "build", "browser", "protocol-baseline.json"),
  );
  const kernel = JSON.parse(kernelText) as {
    readonly $events: {
      readonly kinds: Readonly<Record<string, KernelEventContract>>;
    };
  };
  const servedState = JSON.parse(stateText) as JsonSchemaObject;
  const baseline = JSON.parse(baselineText) as {
    readonly protocol: number;
    readonly events: {
      readonly ownership: unknown;
      readonly kinds: Record<string, unknown>;
    };
    readonly records: Record<
      string,
      { readonly since: number; readonly schema: unknown }
    >;
  };
  const resources = buildLeafResources(kernel.$events.kinds, MINIMAL_VERB_SCHEMA);
  return { servedState, resources, baseline };
});

describe("Draft 2020-12 JSON Schema trial (@cfworker/json-schema + subschema walker)", () => {
  it.effect(
    "validates state.schema.json and resolves all leaf: resources including property pointers",
    () =>
      Effect.gen(function* () {
        const { servedState, resources } = yield* loadRepoSchemas;

        yield* checkSchema(servedState);
        assert.isTrue(Option.isNone(unresolvedSchemaReference(servedState, resources)));

        // Direct validation through `leaf:event/comment#/properties/anchor`, `leaf:event`, `leaf:verb`.
        const anchorRefSchema: JsonSchemaObject = {
          $ref: "leaf:event/comment#/properties/anchor",
        };
        yield* validateInstance(anchorRefSchema, { element: "sec-1" }, resources);
        const badAnchor = yield* Effect.flip(
          validateInstance(
            anchorRefSchema,
            { element: "sec-1", bogus: true },
            resources,
          ),
        );
        assert.strictEqual(badAnchor._tag, "SchemaValidationError");

        const verbRefSchema: JsonSchemaObject = { $ref: "leaf:verb" };
        yield* validateInstance(verbRefSchema, { unit: "widget" }, resources);

        // Compile full `state.schema.json` and validate a realistic served state document,
        // including `Event` (`$ref: "leaf:event"` + `unevaluatedProperties: false`) on a
        // normal comment event (which broke Ajv 8.20.0's `mergeValidEvaluated`).
        const validator = yield* compileValidator(servedState, resources);
        const minimalServedState = {
          layer: { identity: "layer-1", packages: ["default"] },
          reading: "reading-1",
          now: "2026-04-20T12:00:00Z",
          taken: 1776686400,
          active: null,
          versions: [],
          revision_labels: {},
          seen: null,
          last_visit: null,
          source_error: null,
          data: { version: "d0", sources: {} },
          files: {},
          handover: {},
          listening: false,
          unanswered_wake: null,
          session_alive: null,
          live_turn: null,
          cursor: 0,
          user_unacknowledged: 0,
          agent: "Agent",
          claim_session: null,
          session_name: null,
          turn: null,
          turn_closed: null,
          turn_opened: null,
          session_began: null,
          claimed_at: null,
          turn_takes_input: false,
          input_wakes: false,
          session_cwd: null,
          activity: {
            presence: "gone",
            state: "idle",
            reason: null,
            intervention: null,
            detail: "",
            observed: "",
            observed_kind: null,
            counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
            ts: null,
            next_transition_at: null,
            detail_source: null,
            answers: [],
          },
          workflows: [],
          browser: null,
          events: [
            {
              attention: true,
              id: "e1",
              ts: "2026-04-20T12:00:00Z",
              author: "user",
              kind: "comment",
              seq: 1,
              revision: 1,
              text: "Ship it",
              anchor: { element: "intro" },
            },
          ],
        };
        const validResult = validator.validate(minimalServedState);
        assert.isTrue(validResult.valid, JSON.stringify(validResult.errors));

        // Top-level `unevaluatedProperties: false` across `$ref: "#/$defs/Reading"` rejects unknown fields.
        assert.isFalse(
          validator.validate({ ...minimalServedState, stray: true }).valid,
        );

        // Nested `Event` (`$ref: "leaf:event"`, `unevaluatedProperties: false`) rejects stray event fields.
        assert.isFalse(
          validator.validate({
            ...minimalServedState,
            events: [{ ...minimalServedState.events[0], stray: true }],
          }).valid,
        );
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.effect(
    "enforces unevaluatedProperties: false across $ref and anyOf on every branch",
    () =>
      Effect.gen(function* () {
        const schema: JsonSchemaObject = {
          $defs: {
            Base: {
              type: "object",
              properties: { id: { type: "string" } },
              required: ["id"],
            },
          },
          $ref: "#/$defs/Base",
          anyOf: [
            {
              properties: { kind: { const: "a" }, aVal: { type: "number" } },
              required: ["kind", "aVal"],
            },
            {
              properties: { kind: { const: "b" }, bVal: { type: "string" } },
              required: ["kind", "bVal"],
            },
          ],
          unevaluatedProperties: false,
        };

        yield* validateInstance(schema, { id: "1", kind: "a", aVal: 42 });
        yield* validateInstance(schema, { id: "2", kind: "b", bVal: "ok" });

        const extraErr = yield* Effect.flip(
          validateInstance(schema, { id: "1", kind: "a", aVal: 42, extra: true }),
        );
        assert.strictEqual(extraErr._tag, "SchemaValidationError");
        if (extraErr._tag === "SchemaValidationError") {
          assert.strictEqual(extraErr.rule, "unevaluatedProperties");
        }

        const crossBranchErr = yield* Effect.flip(
          validateInstance(schema, { id: "1", kind: "a", aVal: 42, bVal: "wrong" }),
        );
        assert.strictEqual(crossBranchErr._tag, "SchemaValidationError");
        if (crossBranchErr._tag === "SchemaValidationError") {
          assert.strictEqual(crossBranchErr.rule, "unevaluatedProperties");
        }
      }),
  );

  it.effect(
    "rejects invalid Draft 2020-12 meta-schema keyword shapes in checkSchema",
    () =>
      Effect.gen(function* () {
        const badCases: ReadonlyArray<readonly [unknown, string]> = [
          [{ type: 123 }, "type"],
          [{ type: "not-a-schema-type" }, "type"],
          [{ type: ["string", "string"] }, "type"],
          [{ required: "foo" }, "required"],
          [{ properties: [] }, "properties"],
          [{ anyOf: [] }, "anyOf"],
          [{ items: "string" }, "items"],
          [{ minItems: -1 }, "minItems"],
          [{ multipleOf: 0 }, "multipleOf"],
          [{ uniqueItems: "yes" }, "uniqueItems"],
          [{ dependentRequired: { a: "b" } }, "dependentRequired"],
        ];

        for (const [badSchema, expectedKeyword] of badCases) {
          const err = yield* Effect.flip(checkSchema(badSchema));
          assert.strictEqual(err._tag, "SchemaCheckError");
          assert.strictEqual(err.keyword, expectedKeyword);
        }
      }),
  );

  it.effect(
    "enforces custom date-time, WHATWG uri, and regex formats and rejects unknown formats",
    () =>
      Effect.gen(function* () {
        // date-time: strict RFC 3339 timezone-aware instants with calendar checks.
        assert.isTrue(isAwareDateTime("2026-04-20T12:34:56Z"));
        assert.isTrue(isAwareDateTime("2026-04-20T12:34:56.789+02:00"));
        assert.isTrue(isAwareDateTime("2024-02-29T00:00:00Z"));
        assert.isFalse(isAwareDateTime("2026-04-20T12:34:56")); // naive
        assert.isFalse(isAwareDateTime("2026-02-29T00:00:00Z")); // non-leap year
        assert.isFalse(isAwareDateTime("2026-04-31T00:00:00Z")); // April has 30 days
        assert.isFalse(isAwareDateTime("2026-04-20T24:00:00Z")); // hour 24
        assert.isFalse(isAwareDateTime("2026-04-20T12:34:56+25:00")); // invalid offset

        // WHATWG uri: matches browser `URL.canParse` (rejects port > 65535 and relative URLs).
        assert.isTrue(isBrowserUrl("https://leaf.page/p/1"));
        assert.isTrue(isBrowserUrl("mailto:user@example.com"));
        assert.isFalse(isBrowserUrl("/relative/path"));
        assert.isFalse(isBrowserUrl("http://example.com:99999/"));

        const uriSchema: JsonSchemaObject = { type: "string", format: "uri" };
        yield* validateInstance(uriSchema, "https://leaf.page/p/1");
        const badPortErr = yield* Effect.flip(
          validateInstance(uriSchema, "http://example.com:99999/"),
        );
        assert.strictEqual(badPortErr._tag, "SchemaValidationError");
        if (badPortErr._tag === "SchemaValidationError") {
          assert.strictEqual(badPortErr.rule, "format");
        }

        // date-time through validator
        const dtSchema: JsonSchemaObject = { type: "string", format: "date-time" };
        yield* validateInstance(dtSchema, "2026-04-20T12:34:56Z");
        const naiveErr = yield* Effect.flip(
          validateInstance(dtSchema, "2026-04-20T12:34:56"),
        );
        assert.strictEqual(naiveErr._tag, "SchemaValidationError");

        // regex: native ECMAScript Unicode regex.
        assert.isTrue(isEcmaRegex(String.raw`^\p{L}+$`));
        assert.isFalse(isEcmaRegex("^(?P<id>[a-z]+)$"));

        // Unknown format is refused in `checkSchema`.
        const unknownFormat = yield* Effect.flip(
          checkSchema({
            type: "object",
            properties: { host: { type: "string", format: "hostname" } },
          }),
        );
        assert.strictEqual(unknownFormat.keyword, "format");
        assert.include(unknownFormat.message, "hostname");

        // Literal data under `const`, `enum`, and `default` is skipped.
        yield* checkSchema({
          type: "object",
          const: { format: "hostname", $ref: "#/$defs/DoesNotExist" },
          enum: [{ format: "email" }],
          default: { format: "ipv4", $dynamicRef: "#missing" },
        });
      }),
  );

  it.effect(
    "uses native JS ECMAScript Unicode RegExp semantics across pattern and patternProperties",
    () =>
      Effect.gen(function* () {
        const keepSchema: JsonSchemaObject = { type: "string", pattern: "^keep$" };
        yield* validateInstance(keepSchema, "keep");
        const nlErr = yield* Effect.flip(validateInstance(keepSchema, "keep\n"));
        assert.strictEqual(nlErr._tag, "SchemaValidationError");
        if (nlErr._tag === "SchemaValidationError") {
          assert.strictEqual(nlErr.rule, "pattern");
        }

        const patternPropsSchema: JsonSchemaObject = {
          type: "object",
          patternProperties: { "^[a-z]+$": { type: "number" } },
          unevaluatedProperties: false,
        };
        yield* validateInstance(patternPropsSchema, { keep: 1 });
        const nlPropErr = yield* Effect.flip(
          validateInstance(patternPropsSchema, { "keep\n": 1 }),
        );
        assert.strictEqual(nlPropErr._tag, "SchemaValidationError");
        if (nlPropErr._tag === "SchemaValidationError") {
          assert.strictEqual(nlPropErr.rule, "unevaluatedProperties");
        }

        const unicodeSchema: JsonSchemaObject = {
          type: "string",
          pattern: String.raw`^\p{L}+$`,
        };
        yield* validateInstance(unicodeSchema, "héllo");
        const nonLetter = yield* Effect.flip(validateInstance(unicodeSchema, "123"));
        assert.strictEqual(nonLetter._tag, "SchemaValidationError");
        if (nonLetter._tag === "SchemaValidationError") {
          assert.strictEqual(nonLetter.rule, "pattern");
        }

        const pythonPattern = yield* Effect.flip(
          checkSchema({ type: "string", pattern: "^(?P<id>[a-z]+)$" }),
        );
        assert.strictEqual(pythonPattern.keyword, "format");

        const formatRegexSchema: JsonSchemaObject = { type: "string", format: "regex" };
        yield* validateInstance(formatRegexSchema, String.raw`^\p{L}+$`);
        const badRegexVal = yield* Effect.flip(
          validateInstance(formatRegexSchema, "(?P<id>a)"),
        );
        assert.strictEqual(badRegexVal._tag, "SchemaValidationError");
        if (badRegexVal._tag === "SchemaValidationError") {
          assert.strictEqual(badRegexVal.rule, "format");
        }
      }),
  );

  it.effect(
    "detects unresolved $ref and $dynamicRef while skipping const/enum/default",
    () =>
      Effect.gen(function* () {
        const { resources } = yield* loadRepoSchemas;

        // Missing local pointer inside an unreferenced `$defs` entry.
        const unusedDefMissing = unresolvedSchemaReference({
          type: "object",
          $defs: { Unused: { $ref: "#/$defs/Missing" } },
        });
        assert.deepStrictEqual(unusedDefMissing, Option.some("#/$defs/Missing"));

        // Missing `leaf:` resource and missing property pointer inside a valid `leaf:` resource.
        assert.deepStrictEqual(
          unresolvedSchemaReference({ $ref: "leaf:event/nonexistent" }, resources),
          Option.some("leaf:event/nonexistent"),
        );
        assert.deepStrictEqual(
          unresolvedSchemaReference(
            { $ref: "leaf:event/comment#/properties/no_such_field" },
            resources,
          ),
          Option.some("leaf:event/comment#/properties/no_such_field"),
        );

        // Unresolved `$dynamicRef` is caught, while matching `$dynamicAnchor` resolves.
        assert.deepStrictEqual(
          unresolvedSchemaReference({ type: "object", $dynamicRef: "#missingDyn" }),
          Option.some("#missingDyn"),
        );
        assert.isTrue(
          Option.isNone(
            unresolvedSchemaReference({
              $id: "https://leaf.page/test/tree",
              $defs: {
                node: {
                  $dynamicAnchor: "node",
                  type: "object",
                  properties: { next: { $dynamicRef: "#node" } },
                },
              },
              $ref: "#/$defs/node",
            }),
          ),
        );

        // Literal `$ref` / `$dynamicRef` inside `const`, `enum`, `default` are ignored.
        assert.isTrue(
          Option.isNone(
            unresolvedSchemaReference({
              type: "object",
              const: { $ref: "#/$defs/Missing" },
              enum: [{ $dynamicRef: "#missing" }],
              default: { $ref: "leaf:nope" },
            }),
          ),
        );
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.effect(
    "proves Schema.toJsonSchemaDocument excess-property modes and normalizes to match protocol.mjs without bumping since",
    () =>
      Effect.gen(function* () {
        const { baseline } = yield* loadRepoSchemas;

        const AccessRecord = Schema.Struct({
          token: Schema.String,
        }).annotate({ description: "Access token record" });

        // Default decode silently strips excess properties and emits `additionalProperties: true`.
        const stripped = yield* Schema.decodeUnknownEffect(AccessRecord)({
          token: "secret",
          extra: 123,
        });
        assert.deepStrictEqual(stripped, { token: "secret" });
        const openDoc = Schema.toJsonSchemaDocument(AccessRecord);
        assert.strictEqual(openDoc.schema.additionalProperties, true);

        // `onExcessProperty: "error"` rejects excess properties and emits `additionalProperties: false`.
        const excessErr = yield* Effect.flip(
          Schema.decodeUnknownEffect(AccessRecord)(
            { token: "secret", extra: 123 },
            { onExcessProperty: "error" },
          ),
        );
        assert.strictEqual(excessErr._tag, "SchemaError");
        const closedDoc = Schema.toJsonSchemaDocument(AccessRecord, {
          onExcessProperty: "error",
        });
        assert.strictEqual(closedDoc.schema.additionalProperties, false);

        // Model real baseline records with Effect `Schema` and verify `protocolBreaks` reports ZERO breaks.
        const AgentQueueRecord = Schema.Struct({
          lines: Schema.Array(Schema.String),
        });
        const BridgeRecord = Schema.Struct({
          port: Schema.Int,
          token: Schema.String,
          pid: Schema.Int,
        });
        const PreviewRecord = Schema.Struct({
          example: Schema.String,
          checkout: Schema.String,
          interaction: Schema.Literals(["user", "author"]),
          started: Schema.String,
          input: Schema.Struct({
            source: Schema.String,
            authored: Schema.String,
          }),
        });
        const ReaderRecord = Schema.Struct({
          viewport: Schema.Struct({
            width: Schema.Finite.check(Schema.isGreaterThan(0)),
            height: Schema.Finite.check(Schema.isGreaterThan(0)),
          }),
          color_scheme: Schema.Literals(["light", "dark"]),
          user_agent: Schema.String,
          viewed: Schema.Finite,
        });

        const currentRecords = {
          ...baseline.records,
          access: {
            since: baseline.records.access!.since,
            schema: normalizeEffectJsonSchema(AccessRecord),
          },
          agent_queue: {
            since: baseline.records.agent_queue!.since,
            schema: normalizeEffectJsonSchema(AgentQueueRecord),
          },
          bridge: {
            since: baseline.records.bridge!.since,
            schema: normalizeEffectJsonSchema(BridgeRecord),
          },
          preview: {
            since: baseline.records.preview!.since,
            schema: normalizeEffectJsonSchema(PreviewRecord, {
              onExcessProperty: "error",
            }),
          },
          // Reader has an open top-level object with a closed nested `viewport` struct.
          reader: {
            since: baseline.records.reader!.since,
            schema: {
              ...normalizeEffectJsonSchema(ReaderRecord),
              properties: {
                ...(normalizeEffectJsonSchema(ReaderRecord).properties as Record<
                  string,
                  unknown
                >),
                viewport: normalizeEffectJsonSchema(ReaderRecord.fields.viewport, {
                  onExcessProperty: "error",
                }),
              },
            },
          },
        };

        const breaks = protocolBreaks(baseline, {
          protocol: baseline.protocol,
          events: baseline.events,
          records: currentRecords,
        });
        assert.deepStrictEqual(breaks, []);
      }).pipe(Effect.provide(BunServices.layer)),
  );
});
