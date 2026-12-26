import { assert, describe, it } from "@effect/vitest";
import kernelRegistry from "../../browser/runtime/kernel-registry.json";
import dataExplorerRegistry from "../../examples/data-explorer.page/registry.json";
import {
  checkSchema,
  dereferenceSchema,
  type JsonSchema,
  type JsonSchemaObject,
  jsonValidationErrors,
  jsonValidator,
  mapSubschemas,
  SchemaError,
  type SchemaPathSegment,
  type SchemaReading,
  type SchemaValidationError,
  schemaReading,
  unresolvedSchemaReference,
} from "./schema";

const validateWith = (schema: JsonSchema) => {
  const deref = dereferenceSchema(schema);
  return (instance: unknown) => deref.validateSubschema(deref.root, instance);
};

const WIDGET_TAG = new RegExp(`^${kernelRegistry.$names.widget}$`);

describe("Draft 2020-12 JSON Schema engine (server/source/schema.ts)", () => {
  describe("1. Recursive $dynamicRef and $dynamicAnchor", () => {
    it("evaluates recursive $dynamicRef trees and catches nested invalid nodes", () => {
      const treeSchema: JsonSchemaObject = {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        $id: "https://example.test/tree",
        $dynamicAnchor: "node",
        type: "object",
        properties: {
          data: { type: "string" },
          next: { $dynamicRef: "#node" },
        },
        required: ["data"],
        additionalProperties: false,
      };
      checkSchema(treeSchema);
      assert.isNull(unresolvedSchemaReference(treeSchema));

      const validate = validateWith(treeSchema);
      assert.isNull(
        validate({
          data: "root",
          next: { data: "child", next: { data: "leaf" } },
        }),
      );
      const badNext = validate({ data: "root", next: 42 });
      assert.isNotNull(badNext);
      assert.deepStrictEqual(badNext!.path, ["next"]);
      assert.strictEqual(badNext!.keyword, "type");

      const badDeep = validate({
        data: "root",
        next: { data: "child", next: { data: 99 } },
      });
      assert.isNotNull(badDeep);
      assert.deepStrictEqual(badDeep!.path, ["next", "next", "data"]);
      assert.strictEqual(badDeep!.keyword, "type");
    });

    it("resolves outermost $dynamicAnchor override across nested resources", () => {
      const extendedTree: JsonSchemaObject = {
        $id: "https://example.test/strict-tree",
        $dynamicAnchor: "node",
        $ref: "https://example.test/base-tree",
        unevaluatedProperties: false,
        $defs: {
          base: {
            $id: "https://example.test/base-tree",
            $dynamicAnchor: "node",
            type: "object",
            properties: {
              data: { type: "string" },
              next: { $dynamicRef: "#node" },
            },
          },
        },
      };
      checkSchema(extendedTree);
      assert.isNull(unresolvedSchemaReference(extendedTree));

      const validate = validateWith(extendedTree);
      assert.isNull(validate({ data: "a", next: { data: "b" } }));
      const rejected = validate({
        data: "a",
        next: { data: "b", stray: 1 },
      });
      assert.isNotNull(rejected);
      assert.deepStrictEqual(rejected!.path, ["next"]);
      assert.strictEqual(rejected!.keyword, "unevaluatedProperties");
    });
  });

  describe("3. Draft 2020-12 meta-schema validation (checkSchema)", () => {
    const expectSchemaError = (schema: unknown): SchemaError => {
      try {
        checkSchema(schema);
      } catch (err) {
        assert.instanceOf(err, SchemaError);
        return err as SchemaError;
      }
      assert.fail(`Expected checkSchema to reject ${JSON.stringify(schema)}`);
    };

    it("rejects invalid Draft 2020-12 meta-schema constructs and nested subschemas", () => {
      const titleErr = expectSchemaError({ title: 42 });
      assert.strictEqual(titleErr.keyword, "type");
      assert.deepStrictEqual(titleErr.path, ["title"]);

      const nestedTitleErr = expectSchemaError({
        properties: { a: { title: 42 } },
      });
      assert.strictEqual(nestedTitleErr.keyword, "type");
      assert.deepStrictEqual(nestedTitleErr.path, ["properties", "a", "title"]);

      const bogusTypeErr = expectSchemaError({ type: "bogus" });
      assert.deepStrictEqual(bogusTypeErr.path, ["type"]);
      assert.include(["enum", "anyOf"], bogusTypeErr.keyword);

      const propsErr = expectSchemaError({ properties: 123 });
      assert.strictEqual(propsErr.keyword, "type");
      assert.deepStrictEqual(propsErr.path, ["properties"]);

      const nullErr = expectSchemaError(null);
      assert.strictEqual(nullErr.keyword, "type");
      assert.deepStrictEqual(nullErr.path, []);

      const reading: SchemaReading = schemaReading(titleErr);
      assert.strictEqual(reading.keyword, "type");
      assert.deepStrictEqual(reading.path, ["title"]);
      assert.isString(reading.reason);
    });

    it("rejects non-ECMAScript regexes in pattern and patternProperties with keyword 'format'", () => {
      const patternErr = expectSchemaError({
        type: "string",
        pattern: "^(?P<id>[a-z]+)$",
      });
      assert.strictEqual(patternErr.keyword, "format");
      assert.deepStrictEqual(patternErr.path, ["pattern"]);

      const patternPropsErr = expectSchemaError({
        patternProperties: { "^(?P<id>[a-z]+)$": {} },
      });
      assert.strictEqual(patternPropsErr.keyword, "format");
      assert.deepStrictEqual(patternPropsErr.path, ["patternProperties"]);

      const vocabErr = expectSchemaError({
        $vocabulary: { "not a valid uri": true },
      });
      assert.strictEqual(vocabErr.keyword, "format");
      assert.deepStrictEqual(vocabErr.path, ["$vocabulary"]);
    });

    it("rejects disallowed formats (including inside contentSchema) while ignoring literal data", () => {
      for (const bad of ["hostname", "not-a-format", "uri-reference", "url"]) {
        const err = expectSchemaError({
          properties: { label: { type: "string", format: bad } },
        });
        assert.strictEqual(err.keyword, "format");
        assert.isTrue(
          err.message.startsWith(`format '${bad}'`),
          `unexpected message: ${err.message}`,
        );
      }

      const contentErr = expectSchemaError({
        contentSchema: { type: "string", format: "hostname" },
      });
      assert.strictEqual(contentErr.keyword, "format");

      // Literal instance values under const/enum/default are not subschemas
      checkSchema({ const: { format: "hostname" } });
      checkSchema({ enum: [{ format: "not-a-format" }] });
      checkSchema({ default: { format: "hostname" } });
      checkSchema(true);
      checkSchema(false);

      // Single mapSubschemas traversal walks contentSchema and skips literal keywords
      const schemaWithContent: JsonSchemaObject = {
        properties: { a: { type: "string", title: "drop" } },
        contentSchema: { type: "object", description: "drop" },
        const: { title: "keep" },
      };
      const visited: Array<JsonSchemaObject> = [];
      const untouched = mapSubschemas(schemaWithContent, (node) => {
        visited.push(node);
        return undefined;
      });
      assert.strictEqual(untouched, schemaWithContent);
      assert.strictEqual(visited.length, 3);

      const stripped = mapSubschemas(schemaWithContent, (node) => {
        const out: JsonSchemaObject = {};
        for (const [k, v] of Object.entries(node)) {
          if (k !== "title" && k !== "description") out[k] = v;
        }
        return out;
      }) as JsonSchemaObject;
      assert.deepStrictEqual(stripped, {
        properties: { a: { type: "string" } },
        contentSchema: { type: "object" },
        const: { title: "keep" },
      });
    });
  });

  it("says what each form of a `oneOf`, and each `not`, refused", () => {
    const complaint = (schema: JsonSchema, instance: unknown) =>
      jsonValidator(schema)(instance)?.message;
    const form = (kind: string, needs: string) => ({
      type: "object",
      properties: { kind: { const: kind }, [needs]: { type: "string" } },
      required: ["kind", needs],
      additionalProperties: false,
    });
    const forms = { items: { oneOf: [form("a", "x"), form("b", "y")] } };
    assert.strictEqual(
      complaint(forms, [{ kind: "a" }]),
      'None of the allowed forms fits: /0 Instance does not have required property "x"; or /0/kind "a" does not match "b".',
    );
    assert.strictEqual(
      complaint(forms, [{ kind: "c" }]),
      'None of the allowed forms fits: /0/kind "c" does not match "a"; or /0/kind "c" does not match "b".',
    );
    const requires = [{ required: ["text"] }, { required: ["emoji"] }];
    assert.strictEqual(
      complaint({ oneOf: requires }, { text: "x", emoji: "y" }),
      `Instance does not match exactly one subschema (2 matches): ${JSON.stringify(requires)}`,
    );
    assert.strictEqual(
      complaint({ not: requires[0]! }, { text: "x" }),
      'Instance matched "not" schema: {"required":["text"]}',
    );
    assert.strictEqual(
      complaint({ properties: { text: false } }, { text: "x" }),
      "This field is not allowed here.",
    );
  });

  describe("4. Full real Leaf repository corpus (0 false rejections)", () => {
    it("validates every package, browser, example, and kernel schema in the repository", async () => {
      const registryFiles: Array<string> = ["browser/registry.json"];
      for (const pattern of [
        "packages/*/registry.json",
        "examples/*.page/registry.json",
      ]) {
        const glob = new Bun.Glob(pattern);
        for await (const match of glob.scan(".")) {
          registryFiles.push(match);
        }
      }
      registryFiles.sort();
      assert.isAtLeast(registryFiles.length, 22);

      let checkedWidgetAttributes = 0;
      let checkedVerbDetails = 0;
      let checkedDataContracts = 0;
      let checkedClauses = 0;
      let checkedKernelEvents = 0;

      for (const file of registryFiles) {
        const registry = (await Bun.file(file).json()) as Record<string, unknown>;
        for (const [key, entry] of Object.entries(registry)) {
          if (WIDGET_TAG.test(key) && typeof entry === "object" && entry !== null) {
            const decl = entry as Record<string, unknown>;
            if (decl["attributes"] !== undefined) {
              checkSchema(decl["attributes"]);
              assert.isNull(
                unresolvedSchemaReference(decl["attributes"] as JsonSchema),
                `${file} ${key}.attributes`,
              );
              checkedWidgetAttributes++;
            }
            const verbs = decl["verbs"];
            if (typeof verbs === "object" && verbs !== null) {
              for (const [verb, spec] of Object.entries(
                verbs as Record<string, Record<string, unknown>>,
              )) {
                if (spec["detail"] !== undefined) {
                  checkSchema(spec["detail"]);
                  assert.isNull(
                    unresolvedSchemaReference(spec["detail"] as JsonSchema),
                    `${file} ${key}.verbs.${verb}.detail`,
                  );
                  checkedVerbDetails++;
                }
              }
            }
          }
        }

        const dataSection = registry["$data"] as
          | { contracts?: Record<string, { schema?: JsonSchema }> }
          | undefined;
        if (dataSection?.contracts) {
          for (const [name, contract] of Object.entries(dataSection.contracts)) {
            if (contract.schema !== undefined) {
              checkSchema(contract.schema);
              assert.isNull(
                unresolvedSchemaReference(contract.schema),
                `${file} $data.contracts.${name}`,
              );
              checkedDataContracts++;
            }
          }
        }

        const eventsSection = registry["$events"] as
          | Record<string, Record<string, Array<{ when?: JsonSchema }>>>
          | undefined;
        if (eventsSection) {
          for (const section of ["handling", "answering"] as const) {
            const byKind = eventsSection[section];
            if (!byKind) continue;
            for (const [kind, clauses] of Object.entries(byKind)) {
              for (const clause of clauses) {
                if (clause.when !== undefined) {
                  checkSchema(clause.when);
                  assert.isNull(
                    unresolvedSchemaReference(clause.when),
                    `${file} $events.${section}.${kind}.when`,
                  );
                  checkedClauses++;
                }
              }
            }
          }
        }
      }

      for (const contract of Object.values(kernelRegistry.$events.kinds)) {
        const recordSchema = (contract as Record<string, unknown>)[
          "record"
        ] as JsonSchemaObject;
        checkSchema(recordSchema);
        checkedKernelEvents++;

        const browserSchema = (contract as Record<string, unknown>)["browser"] as
          | JsonSchemaObject
          | undefined;
        if (browserSchema !== undefined) {
          checkSchema(browserSchema);
          checkedKernelEvents++;
        }
      }
      checkSchema(kernelRegistry.$events.draft.schema);
      for (const section of ["handling", "answering"] as const) {
        const byKind = kernelRegistry.$events[section] as Record<
          string,
          Array<{ when?: JsonSchema }>
        >;
        for (const [kind, clauses] of Object.entries(byKind)) {
          for (const clause of clauses) {
            if (clause.when !== undefined) {
              checkSchema(clause.when);
              assert.isNull(
                unresolvedSchemaReference(clause.when),
                `kernel $events.${section}.${kind}.when`,
              );
              checkedClauses++;
            }
          }
        }
      }

      assert.isAtLeast(checkedWidgetAttributes, 40);
      assert.isAtLeast(checkedVerbDetails, 5);
      assert.isAtLeast(checkedDataContracts, 15);
      assert.isAtLeast(checkedClauses, 20);
      assert.isAtLeast(checkedKernelEvents, 20);
    });

    it("executes data-explorer 270-char regex, date format, and kernel emoji Unicode regex accurately", () => {
      const filtersSchema =
        dataExplorerRegistry["lf-planet-explorer"].attributes.properties.filters;
      assert.isAtLeast(filtersSchema.pattern.length, 250);
      const validateFilters = validateWith(filtersSchema);
      assert.isNull(validateFilters("all"));
      assert.isNull(validateFilters("size=0.8..1.25&star=red,orange&found=2020.."));
      assert.isNull(validateFilters("name=TRAPPIST-1"));
      assert.isNotNull(validateFilters("&star=red"));
      assert.isNotNull(validateFilters("star=purple"));
      assert.isNotNull(validateFilters("all\n"));

      const validateCatalogue = validateWith(
        dataExplorerRegistry.$data.contracts["planet-catalogue"].schema,
      );
      assert.isNull(
        validateCatalogue({
          read: "2026-08-21",
          known: 5500,
          planets: [["Earth", 1, 0, 1, 0, 365, 0, 2, 4]],
        }),
      );
      assert.isNotNull(
        validateCatalogue({
          read: "2026-02-29",
          known: 5500,
          planets: [],
        }),
      );

      const emojiSchema = kernelRegistry.$events.kinds.comment.record.properties.emoji;
      assert.include(emojiSchema.pattern, "\\p{Extended_Pictographic}");
      const validateEmoji = validateWith(emojiSchema);
      assert.isNull(validateEmoji("👍"));
      assert.isNull(validateEmoji("🎉"));
      assert.isNull(validateEmoji("🇺🇸"));
      assert.isNotNull(validateEmoji("not-an-emoji"));
      assert.isNotNull(validateEmoji("👍\n"));
    });
  });

  describe("5. Format parity (including strict IPv4) and ECMAScript regex semantics", () => {
    it("checks every admitted format and rejects leading zeros in IPv4 through the production validator", () => {
      const formatCases: ReadonlyArray<
        readonly [string, ReadonlyArray<string>, ReadonlyArray<string>]
      > = [
        [
          "date-time",
          [
            "2026-08-21T08:00:00Z",
            "2026-08-21t08:00:00z",
            "2026-08-21T08:00:00+01:30",
            "2024-02-29T23:59:59.5-07:00",
          ],
          [
            "2026-08-21T08:00:00",
            "2026-08-21 08:00:00+00:00",
            "2026-02-29T08:00:00Z",
            "2026-08-21T24:00:00Z",
            "2026-08-21T08:00:60Z",
            "2026-08-21T08:00:00+25:00",
            "2026-08-21T08:00:00+00:60",
          ],
        ],
        [
          "uri",
          [
            "https://example.org/path?q=1#section",
            "https:example.org",
            "https://Bücher.example/",
            "mailto:reader@example.org",
          ],
          [
            "relative/path",
            "http://a.test:99999/",
            "http://256.0.0.1/",
            "http://exa%mple.org/",
          ],
        ],
        [
          "regex",
          ["^\\p{L}+$", "^[a-z]+$", "\\\\Z"],
          ["(?P<id>a)", "[unclosed", "a\\Z"],
        ],
        [
          "date",
          ["2026-08-21", "2024-02-29"],
          ["2026-02-29", "2026-13-01", "not-a-date"],
        ],
        [
          "time",
          ["08:30:00Z", "08:30:00+01:30", "08:30:00.25z"],
          ["08:30:00", "25:00:00Z", "08:60:00Z"],
        ],
        [
          "email",
          ["user@example.org", "a@b.com", "a@b"],
          ["not-an-email", "@example.org", "bad..dot@example.org"],
        ],
        [
          "ipv4",
          ["0.0.0.0", "127.0.0.1", "255.255.255.255"],
          ["127.00.0.1", "010.020.030.040", "00.0.0.0", "256.0.0.1", "::1", "1.2.3"],
        ],
        ["ipv6", ["::1", "2001:db8::1"], ["fe80::1%eth0", "127.0.0.1", "not-ipv6"]],
        [
          "uuid",
          ["550e8400-e29b-41d4-a716-446655440000"],
          ["550e8400e29b41d4a716446655440000", "not-a-uuid"],
        ],
      ];

      for (const [fmt, validValues, invalidValues] of formatCases) {
        const schema: JsonSchemaObject = { type: "string", format: fmt };
        checkSchema(schema);
        const validate = validateWith(schema);
        for (const value of validValues) {
          assert.isNull(
            validate(value),
            `expected format "${fmt}" to accept ${JSON.stringify(value)}`,
          );
        }
        for (const value of invalidValues) {
          const err = validate(value);
          assert.isNotNull(
            err,
            `expected format "${fmt}" to reject ${JSON.stringify(value)}`,
          );
          assert.strictEqual(err!.keyword, "format");
        }
      }
    });

    it("enforces ECMAScript Unicode regex semantics across pattern, patternProperties, additionalProperties, and unevaluatedProperties", () => {
      const validateName = validateWith({ type: "string", pattern: "^[a-z]+$" });
      assert.isNull(validateName("keep"));
      assert.isNotNull(validateName("keep\n"));

      for (const closed of ["additionalProperties", "unevaluatedProperties"] as const) {
        const validateKeyed = validateWith({
          patternProperties: { "^[a-z]+$": {} },
          [closed]: false,
        });
        assert.isNull(validateKeyed({ keep: 1 }));
        assert.isNotNull(validateKeyed({ "keep\n": 1 }));
      }

      const unicodeLetters: JsonSchemaObject = {
        type: "string",
        pattern: "^\\p{L}+$",
      };
      checkSchema(unicodeLetters);
      const validateUnicode = validateWith(unicodeLetters);
      assert.isNull(validateUnicode("héllo"));
      assert.isNotNull(validateUnicode("123"));
    });
  });

  describe("6. Type-matched oneOf/anyOf descent, normalization, cloning, and dereferenceSchema", () => {
    it("descends into a single type-matched oneOf/anyOf branch and reports standard errors on same-type unions or multi-matches", () => {
      const stepOrNote = validateWith({
        oneOf: [
          {
            type: "object",
            properties: {
              kind: { const: "step" },
              state: { enum: ["open", "done"] },
            },
            required: ["kind", "state"],
            additionalProperties: false,
          },
          {
            type: "object",
            properties: {
              kind: { const: "note" },
              body: { type: "string" },
            },
            required: ["kind", "body"],
            additionalProperties: false,
          },
        ],
      });

      // Same-type multi-branch unions report the validator's standard `oneOf` error
      // rather than running heuristic branch-ranking tie-breaks.
      for (const bad of [
        { kind: "step", state: "bogus" },
        { kind: "step", state: "open", extra: 1 },
        { kind: "step" },
        { unrelated: 1 },
      ]) {
        const err = stepOrNote(bad);
        assert.isNotNull(err);
        assert.deepStrictEqual(err!.path, []);
        assert.strictEqual(err!.keyword, "oneOf");
      }

      const multiMatch = validateWith({
        oneOf: [{ type: "number" }, { minimum: 0 }, { type: "string" }],
      })(5);
      assert.isNotNull(multiMatch);
      assert.strictEqual(multiMatch!.keyword, "oneOf");
      assert.include(multiMatch!.message, "2 matches");

      const nullableObject = validateWith({
        anyOf: [
          {
            type: "object",
            properties: { id: { type: "string" }, count: { type: "integer" } },
            required: ["id", "count"],
            additionalProperties: false,
          },
          { type: "null" },
        ],
      });
      const badObj = nullableObject({ id: "x" });
      assert.isNotNull(badObj);
      assert.strictEqual(badObj!.keyword, "required");
      assert.include(badObj!.message, "count");

      const badPrimitive = nullableObject(42);
      assert.isNotNull(badPrimitive);
      assert.strictEqual(badPrimitive!.keyword, "anyOf");
    });

    it("handles dependentSchemas, false property schemas, propertyNames, and contains/minContains", () => {
      const validateDep = validateWith({
        type: "object",
        properties: { a: { type: "string" } },
        dependentSchemas: {
          a: {
            properties: { b: { type: "integer" } },
            required: ["b"],
          },
        },
        unevaluatedProperties: false,
      });
      assert.isNull(validateDep({ a: "x", b: 1 }));
      assert.strictEqual(validateDep({ a: "x" })?.keyword, "required");
      const badB = validateDep({ a: "x", b: "nope" });
      assert.deepStrictEqual(
        { path: badB?.path, keyword: badB?.keyword },
        { path: ["b"], keyword: "type" },
      );
      assert.strictEqual(
        validateDep({ a: "x", b: 1, c: 2 })?.keyword,
        "unevaluatedProperties",
      );

      const falseErr = validateWith({
        type: "object",
        properties: { text: false },
      })({ text: "forbidden" });
      assert.isNotNull(falseErr);
      assert.deepStrictEqual(falseErr!.path, ["text"]);
      assert.strictEqual(falseErr!.keyword, "false");

      const keyErr: SchemaValidationError | null = validateWith({
        type: "object",
        properties: {
          contracts: {
            type: "object",
            propertyNames: { pattern: "^[a-z-]+$" },
          },
        },
      })({ contracts: { "Bad Name": {} } });
      assert.isNotNull(keyErr);
      assert.strictEqual(keyErr!.keyword, "pattern");
      const expectedPath: ReadonlyArray<SchemaPathSegment> = ["contracts"];
      assert.deepStrictEqual(keyErr!.path, expectedPath);
      assert.include(keyErr!.message, "Bad Name");

      const minContainsErr = validateWith({
        type: "array",
        contains: { type: "integer" },
        minContains: 2,
      })([1, "a", "b"]);
      assert.isNotNull(minContainsErr);
      assert.strictEqual(minContainsErr!.keyword, "minContains");
    });

    it("clones schemas without mutating caller objects and validates subschemas with dereferenceSchema", () => {
      const callerSchema: JsonSchemaObject = {
        $defs: { mode: { enum: ["ok", "warn"] } },
        type: "object",
        properties: {
          name: { type: "string", minLength: 1 },
          mode: { $ref: "#/$defs/mode" },
        },
        required: ["name"],
      };
      const validate = validateWith(callerSchema);
      assert.isUndefined(
        Object.getOwnPropertyDescriptor(callerSchema, "__absolute_uri__"),
      );
      (callerSchema["required"] as Array<string>).push("injected");
      assert.isNull(validate({ name: "ok" }));

      const deref = dereferenceSchema(callerSchema);
      const modeSchema = (
        (deref.root as JsonSchemaObject)["properties"] as Record<string, JsonSchema>
      )["mode"]!;
      assert.isNull(deref.validateSubschema(modeSchema, "ok"));
      const modeErr = deref.validateSubschema(modeSchema, "bad");
      assert.isNotNull(modeErr);
      assert.strictEqual(modeErr!.keyword, "enum");
      assert.strictEqual(modeErr!.message, '"bad" is not one of ["ok", "warn"]');

      // Enum failures at nested paths name the offending value in both single and multi-error paths.
      const nestedEnumSchema: JsonSchemaObject = {
        type: "object",
        properties: {
          mode: { enum: ["slider", "pixels"] },
        },
        required: ["mode"],
      };
      const singleEnumErr = jsonValidator(nestedEnumSchema)({ mode: "pair" });
      assert.isNotNull(singleEnumErr);
      assert.strictEqual(singleEnumErr!.keyword, "enum");
      assert.deepStrictEqual(singleEnumErr!.path, ["mode"]);
      assert.strictEqual(
        singleEnumErr!.message,
        '"pair" is not one of ["slider", "pixels"]',
      );

      const attributes: JsonSchemaObject = {
        type: "object",
        properties: {
          "data-height": { type: "string", pattern: "^[1-9][0-9]*$" },
          multiple: { type: "boolean" },
        },
      };
      assert.deepStrictEqual(
        jsonValidationErrors(attributes, {
          "data-height": "220px",
          multiple: "false",
        }).map(({ message }) => message),
        ['"220px" does not match ^[1-9][0-9]*$', '"false" is not of type "boolean"'],
      );

      const multiEnumErrs = jsonValidationErrors(nestedEnumSchema, { mode: "pair" });
      assert.strictEqual(multiEnumErrs.length, 1);
      assert.strictEqual(
        multiEnumErrs[0]!.message,
        '"pair" is not one of ["slider", "pixels"]',
      );
    });
  });

  describe("7. Offline unresolvedSchemaReference and non-schema $ref refusal", () => {
    it("detects external, missing local, non-schema, out-of-scope $id, and unparsable refs cleanly", () => {
      assert.strictEqual(
        unresolvedSchemaReference({
          $ref: "https://schemas.example/build.json",
        }),
        "https://schemas.example/build.json",
      );
      assert.strictEqual(
        unresolvedSchemaReference({ $defs: {}, $ref: "#/$defs/missing" }),
        "#/$defs/missing",
      );
      assert.strictEqual(
        unresolvedSchemaReference({
          $id: "https://example.test/tree",
          properties: { next: { $dynamicRef: "#missing" } },
        }),
        "#missing",
      );
      assert.strictEqual(
        unresolvedSchemaReference({
          $id: "https://example.test/root.json",
          $defs: {
            onlyInRoot: { type: "string" },
            child: {
              $id: "child.json",
              properties: { x: { $ref: "#/$defs/onlyInRoot" } },
            },
          },
        }),
        "#/$defs/onlyInRoot",
      );
      assert.strictEqual(
        unresolvedSchemaReference({ $id: "leaf:foo", $ref: "relative-bar" }),
        "relative-bar",
      );
      assert.strictEqual(
        unresolvedSchemaReference({
          $defs: {
            ok: { $ref: "#/$defs/ok" },
            bad: { $id: "leaf:foo", $ref: "relative-bar" },
          },
        }),
        "relative-bar",
      );

      // Non-schema $ref targets refuse cleanly at every schema boundary without throwing
      const nonSchemaRef: JsonSchemaObject = {
        $ref: "#/description",
        description: "text",
      };
      assert.strictEqual(unresolvedSchemaReference(nonSchemaRef), "#/description");
      const err = validateWith(nonSchemaRef)("anything");
      assert.isNotNull(err);
      assert.strictEqual(err!.keyword, "$ref");
      assert.include(err!.message, "#/description");

      const nestedNonSchemaRef: JsonSchemaObject = {
        description: "text",
        properties: { mode: { $ref: "#/description" } },
      };
      const deref = dereferenceSchema(nestedNonSchemaRef);
      const subErr = deref.validateSubschema(
        ((deref.root as JsonSchemaObject)["properties"] as Record<string, JsonSchema>)[
          "mode"
        ]!,
        "ok",
      );
      assert.isNotNull(subErr);
      assert.strictEqual(subErr!.keyword, "$ref");
    });

    it("resolves local pointers, relative $id subresources, anchors, and skips const/enum/default", () => {
      assert.isNull(
        unresolvedSchemaReference({
          $id: "https://example.test/root.json",
          $defs: {
            sub: {
              $id: "sub.json",
              $defs: { leaf: { type: "string" } },
              properties: { a: { $ref: "#/$defs/leaf" } },
            },
          },
          properties: {
            b: { $ref: "sub.json#/$defs/leaf" },
          },
        }),
      );
      assert.isNull(
        unresolvedSchemaReference({
          const: { $ref: "https://schemas.example/not-a-ref.json" },
          enum: [{ $dynamicRef: "#not-an-anchor" }],
          default: { $ref: "#/$defs/not-here" },
        }),
      );
    });
  });
});
