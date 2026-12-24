import { assert, describe, it } from "@effect/vitest";
import kernelRegistry from "../../browser/runtime/kernel-registry.json";
import dataExplorerRegistry from "../../examples/data-explorer.page/registry.json";
import servedStateSchema from "../../src/leaf/serving/served_state/state.schema.json";
import {
  checkSchema,
  dereferenceSchema,
  isAwareDateTime,
  isBrowserUrl,
  isEcmaRegex,
  isStrictIpv4,
  type JsonSchema,
  type JsonSchemaObject,
  type JsonSchemaValidator,
  jsonValidator,
  LEAF_FORMATS,
  leafResources,
  mapSubschemas,
  SchemaError,
  type SchemaPathSegment,
  type SchemaReading,
  SchemaRecursionError,
  type SchemaValidationError,
  schemaReading,
  subschemasOf,
  unresolvedSchemaReference,
  withLeafResources,
} from "./schema";

const WIDGET_TAG = new RegExp(`^${kernelRegistry.$names.widget}$`);

function buildRealisticServedState(): Record<string, unknown> {
  const commentMessage = {
    attention: true,
    id: "evt-comment-1",
    ts: "2026-08-21T08:00:00Z",
    author: "user",
    kind: "comment",
    seq: 2,
    revision: 1,
    text: "Should we pick option A?",
    anchor: {
      element: "plan",
      quote: "option A",
    },
    content_version: "evt-comment-1",
  };

  const replyMessage = {
    attention: false,
    id: "evt-reply-1",
    ts: "2026-08-21T08:01:00Z",
    author: "agent",
    agent: "Claude",
    kind: "reply",
    seq: 3,
    parent: "evt-comment-1",
    text: "Yes, option A is simpler.",
    content_version: "evt-reply-1",
  };

  const pickAction = {
    attention: false,
    id: "evt-action-1",
    ts: "2026-08-21T08:02:00Z",
    author: "user",
    kind: "action",
    seq: 4,
    revision: 1,
    widget: "g1",
    verb: "choose",
    detail: { value: ["opt-a"] },
    answered: true,
    meaning: {
      scope: "page",
      unit: "widget",
      depends: ["g1", "opt-a"],
      state: {
        origin: "lf-options",
        unit: "widget",
        record: { kind: "attribute", attr: "selected" },
        creates: null,
        decides: false,
        detail: {
          type: "object",
          properties: {
            value: {
              type: "array",
              items: { type: "string", minLength: 1 },
              uniqueItems: true,
            },
          },
          required: ["value"],
          additionalProperties: false,
        },
      },
    },
  };

  const resolveEvent = {
    attention: false,
    id: "evt-resolve-1",
    ts: "2026-08-21T08:03:00Z",
    author: "agent",
    agent: "Claude",
    kind: "resolve",
    seq: 5,
    thread: "evt-comment-1",
  };

  const revision = {
    revision: 1,
    version: 1,
    url: "/revisions/r1-0123456789abcdef.html",
    label: "v1",
    executable: "0123456789abcdef",
    activated_at: "2026-08-21T07:59:00Z",
  };

  return {
    layer: {
      identity: "layer-abc123",
      packages: ["default"],
      producer: {
        path: "/repo/leaf",
        commit: "dea798b",
        dirty: false,
        committed: "2026-08-21T07:00:00Z",
      },
    },
    reading: "reading-token-1",
    now: "2026-08-21T08:04:00Z",
    taken: 1787300000000,
    active: revision,
    versions: [{ version: 1, revision: 1, url: "/versions/v1.html" }],
    revision_labels: { "1": "v1" },
    seen: revision,
    last_visit: null,
    source_error: null,
    data: { version: "data-v1", sources: {} },
    files: {},
    handover: { ts: "2026-08-21T07:59:30Z" },
    listening: true,
    unanswered_wake: null,
    session_alive: true,
    live_turn: { state: "idle", since: "2026-08-21T08:03:00Z" },
    cursor: 5,
    user_unacknowledged: 0,
    agent: "Claude",
    claim_session: "sess-1",
    session_name: "main",
    turn: null,
    turn_closed: "2026-08-21T08:03:00Z",
    turn_opened: "2026-08-21T08:00:30Z",
    session_began: "2026-08-21T07:55:00Z",
    claimed_at: "2026-08-21T07:55:00Z",
    turn_takes_input: true,
    input_wakes: true,
    session_cwd: "/tmp/work",
    activity: {
      presence: "here",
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
    browser: {
      basis: { through_seq: 5, key: "basis-key-1" },
      history: [
        {
          id: "evt-comment-1",
          ts: "2026-08-21T08:00:00Z",
          kind: "comment",
          author: "user",
          agent: null,
          withdrawn: false,
          anchor: { element: "plan", quote: "option A" },
          about: null,
        },
        {
          id: "evt-action-1",
          ts: "2026-08-21T08:02:00Z",
          kind: "action",
          author: "user",
          agent: null,
          withdrawn: false,
          widget: "g1",
          action: { form: "choice", chosen: ["opt-a"] },
        },
      ],
      views: {
        "1": {
          basis: { revision: 1, through_seq: 5 },
          document: {
            revision: 1,
            projection: {
              entries: [
                {
                  event: pickAction,
                  coordinate: ["g1", "choose", "widget"],
                  spec: {
                    unit: "widget",
                    record: { kind: "attribute", attr: "selected" },
                  },
                  value: ["opt-a"],
                  scope: "page",
                  restated: [],
                  rank: null,
                  in_force: true,
                },
              ],
              actions: ["evt-action-1"],
              desired: ["evt-action-1"],
            },
          },
          thread: {
            projection: { entries: [], actions: [], desired: [] },
            threads: [
              {
                id: "evt-comment-1",
                title: "Option A",
                anchor: { element: "plan", quote: "option A" },
                gone_element: null,
                msgs: [commentMessage, replyMessage],
                resolved: resolveEvent,
                outlet: null,
                summaries: [],
                unread: {},
                leading: null,
              },
            ],
          },
          questions: [],
          tasks: [],
          undo: [
            {
              event: pickAction,
              coordinate: ["g1", "choose", "widget"],
              newest: true,
              action: { form: "choice", chosen: ["opt-a"] },
            },
          ],
          on_lists: { on_user: [], on_agent: [], done: [] },
        },
      },
      thread_memberships: { "evt-comment-1": ["evt-comment-1"] },
      version_notes: { "1": "Initial draft" },
    },
    events: [pickAction],
  };
}

describe("Draft 2020-12 JSON Schema engine (server/source/schema.ts)", () => {
  describe("1. state.schema.json + withLeafResources + unevaluatedProperties", () => {
    it("passes checkSchema and offline reference checks on state.schema.json with leaf: resources", () => {
      const resources = leafResources();
      assert.isDefined(resources["leaf:event"]);
      assert.isDefined(resources["leaf:verb"]);
      assert.isDefined(resources["leaf:event/comment"]);
      assert.isDefined(resources["leaf:event/reply"]);
      assert.isDefined(resources["leaf:message/comment"]);
      assert.isDefined(resources["leaf:message/reply"]);
      assert.notProperty(resources["leaf:event/comment"]!, "additionalProperties");

      const stateWithResources = withLeafResources(
        servedStateSchema as JsonSchemaObject,
      );
      checkSchema(stateWithResources);
      assert.isNull(unresolvedSchemaReference(stateWithResources));
    });

    it("validates complete served-state payloads and rejects extra properties", () => {
      const stateWithResources = withLeafResources(
        servedStateSchema as JsonSchemaObject,
      );
      const validator: JsonSchemaValidator = jsonValidator(stateWithResources);
      const payload = buildRealisticServedState();

      assert.isNull(validator.bestMatch(payload));
      assert.isTrue(validator.isValid(payload));

      // Root unevaluatedProperties: false rejects unknown top-level field
      const rootErr = validator.bestMatch({ ...payload, stray_field: "nope" });
      assert.isNotNull(rootErr);
      assert.strictEqual(rootErr!.keyword, "unevaluatedProperties");
      assert.include(rootErr!.message, "stray_field");

      // Activity unevaluatedProperties: false under $ref CompactActivity + anyOf
      const badActivity = structuredClone(payload);
      (badActivity["activity"] as Record<string, unknown>)["unexpected_metric"] = 99;
      const activityErr = validator.bestMatch(badActivity);
      assert.isNotNull(activityErr);
      assert.deepStrictEqual(activityErr!.path, ["activity"]);
      assert.strictEqual(activityErr!.keyword, "unevaluatedProperties");

      // Message unevaluatedProperties: false under anyOf(leaf:message/comment, leaf:message/reply)
      const badMessage = structuredClone(payload);
      const threads = (
        (
          (badMessage["browser"] as Record<string, unknown>)["views"] as Record<
            string,
            Record<string, unknown>
          >
        )["1"]!["thread"] as Record<string, unknown>
      )["threads"] as Array<Record<string, unknown>>;
      const msgs = threads[0]!["msgs"] as Array<Record<string, unknown>>;
      msgs[0]!["bogus_msg_field"] = true;
      const msgErr = validator.bestMatch(badMessage);
      assert.isNotNull(msgErr);
      assert.strictEqual(msgErr!.keyword, "unevaluatedProperties");
      assert.include(msgErr!.message, "bogus_msg_field");

      // DraftsResponse and Task status payloads via #/$defs references
      const draftsSchema: JsonSchemaObject = {
        $ref: `${servedStateSchema.$id}#/$defs/DraftsResponse`,
        $defs: { served: stateWithResources },
      };
      const validDrafts = {
        store: "store-1",
        version: 2,
        drafts: {
          "comment:new": {
            attempt: "att-1",
            text: "Working note",
            payload: { format: "leaf-draft/54" },
            version: 2,
          },
        },
      };
      assert.isTrue(jsonValidator(draftsSchema).isValid(validDrafts));
      assert.isFalse(
        jsonValidator(draftsSchema).isValid({
          ...validDrafts,
          drafts: {
            "comment:new": {
              ...validDrafts.drafts["comment:new"],
              extra: "forbidden",
            },
          },
        }),
      );

      // Event with task_status following + unevaluatedProperties: false
      const eventSchema: JsonSchemaObject = {
        $ref: `${servedStateSchema.$id}#/$defs/Event`,
        $defs: { served: stateWithResources },
      };
      const validTaskStatus = {
        attention: false,
        id: "evt-status-1",
        ts: "2026-08-21T08:05:00Z",
        author: "agent",
        kind: "task_status",
        seq: 6,
        item: "evt-task-1",
        state: "done",
        detail: "Finished.",
      };
      assert.isTrue(jsonValidator(eventSchema).isValid(validTaskStatus));
      assert.isFalse(
        jsonValidator(eventSchema).isValid({
          ...validTaskStatus,
          stray: 1,
        }),
      );
    });

    it("enforces unevaluatedProperties: false across dependentSchemas and anyOf", () => {
      const schema: JsonSchemaObject = {
        type: "object",
        properties: { kind: { type: "string" } },
        required: ["kind"],
        dependentSchemas: {
          mode: {
            properties: { mode: { enum: ["fast", "safe"] } },
            anyOf: [
              {
                properties: {
                  mode: { const: "fast" },
                  budget: { type: "integer" },
                },
                required: ["budget"],
              },
              {
                properties: {
                  mode: { const: "safe" },
                  retries: { type: "integer" },
                },
                required: ["retries"],
              },
            ],
          },
        },
        unevaluatedProperties: false,
      };
      checkSchema(schema);
      const validator = jsonValidator(schema);
      assert.isTrue(validator.isValid({ kind: "run" }));
      assert.isTrue(validator.isValid({ kind: "run", mode: "fast", budget: 10 }));
      assert.isTrue(validator.isValid({ kind: "run", mode: "safe", retries: 3 }));
      assert.isFalse(
        validator.isValid({ kind: "run", mode: "fast", budget: 10, retries: 3 }),
      );
      assert.isFalse(validator.isValid({ kind: "run", unknown: true }));
    });
  });

  describe("2. Recursive $dynamicRef and $dynamicAnchor", () => {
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

      const validator = jsonValidator(treeSchema);
      assert.isTrue(
        validator.isValid({
          data: "root",
          next: { data: "child", next: { data: "leaf" } },
        }),
      );
      const badNext = validator.bestMatch({ data: "root", next: 42 });
      assert.isNotNull(badNext);
      assert.deepStrictEqual(badNext!.path, ["next"]);
      assert.strictEqual(badNext!.keyword, "type");

      const badDeep = validator.bestMatch({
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

      const validator = jsonValidator(extendedTree);
      assert.isTrue(validator.isValid({ data: "a", next: { data: "b" } }));
      const rejected = validator.bestMatch({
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

    it("rejects formats outside LEAF_FORMATS (including inside contentSchema) while ignoring literal data", () => {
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

      // Shared subschema traversal walks contentSchema and skips literal keywords
      const schemaWithContent: JsonSchemaObject = {
        properties: { a: { type: "string", title: "drop" } },
        contentSchema: { type: "object", description: "drop" },
        const: { title: "keep" },
      };
      assert.strictEqual([...subschemasOf(schemaWithContent)].length, 2);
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

      for (const [kind, contract] of Object.entries(kernelRegistry.$events.kinds)) {
        const recordSchema = (contract as Record<string, unknown>)[
          "record"
        ] as JsonSchemaObject;
        checkSchema(recordSchema);
        assert.isNull(
          unresolvedSchemaReference(withLeafResources(recordSchema)),
          `kernel $events.kinds.${kind}.record`,
        );
        checkedKernelEvents++;

        const browserSchema = (contract as Record<string, unknown>)["browser"] as
          | JsonSchemaObject
          | undefined;
        if (browserSchema !== undefined) {
          checkSchema(browserSchema);
          assert.isNull(
            unresolvedSchemaReference(withLeafResources(browserSchema)),
            `kernel $events.kinds.${kind}.browser`,
          );
          checkedKernelEvents++;
        }
      }
      checkSchema(kernelRegistry.$events.draft.schema);
      assert.isNull(
        unresolvedSchemaReference(
          withLeafResources(kernelRegistry.$events.draft.schema as JsonSchemaObject),
        ),
      );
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
      const filtersValidator = jsonValidator(filtersSchema);
      assert.isTrue(filtersValidator.isValid("all"));
      assert.isTrue(
        filtersValidator.isValid("size=0.8..1.25&star=red,orange&found=2020.."),
      );
      assert.isTrue(filtersValidator.isValid("name=TRAPPIST-1"));
      assert.isFalse(filtersValidator.isValid("&star=red"));
      assert.isFalse(filtersValidator.isValid("star=purple"));
      assert.isFalse(filtersValidator.isValid("all\n"));

      const catalogueSchema =
        dataExplorerRegistry.$data.contracts["planet-catalogue"].schema;
      const catalogueValidator = jsonValidator(catalogueSchema);
      assert.isTrue(
        catalogueValidator.isValid({
          read: "2026-08-21",
          known: 5500,
          planets: [["Earth", 1, 0, 1, 0, 365, 0, 2, 4]],
        }),
      );
      assert.isFalse(
        catalogueValidator.isValid({
          read: "2026-02-29",
          known: 5500,
          planets: [],
        }),
      );

      const emojiSchema = kernelRegistry.$events.kinds.comment.record.properties.emoji;
      assert.include(emojiSchema.pattern, "\\p{Extended_Pictographic}");
      const emojiValidator = jsonValidator(emojiSchema);
      assert.isTrue(emojiValidator.isValid("👍"));
      assert.isTrue(emojiValidator.isValid("🎉"));
      assert.isTrue(emojiValidator.isValid("🇺🇸"));
      assert.isFalse(emojiValidator.isValid("not-an-emoji"));
      assert.isFalse(emojiValidator.isValid("👍\n"));
    });
  });

  describe("5. Format parity (including strict IPv4) and ECMAScript regex semantics", () => {
    it("checks every format in LEAF_FORMATS and rejects leading zeros in IPv4", () => {
      assert.deepStrictEqual([...LEAF_FORMATS].sort(), [
        "date",
        "date-time",
        "email",
        "ipv4",
        "ipv6",
        "regex",
        "time",
        "uri",
        "uuid",
      ]);

      assert.isTrue(isAwareDateTime("2026-08-21T08:00:00Z"));
      assert.isFalse(isAwareDateTime("2026-08-21T08:00:60Z"));
      assert.isTrue(isBrowserUrl("https://example.org/"));
      assert.isTrue(isEcmaRegex("^\\p{L}+$"));
      assert.isTrue(isStrictIpv4("0.0.0.0"));
      assert.isFalse(isStrictIpv4("127.00.0.1"));
      assert.isFalse(isStrictIpv4("010.020.030.040"));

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
        const validator = jsonValidator(schema);
        for (const value of validValues) {
          assert.isTrue(
            validator.isValid(value),
            `expected format "${fmt}" to accept ${JSON.stringify(value)}`,
          );
        }
        for (const value of invalidValues) {
          assert.isFalse(
            validator.isValid(value),
            `expected format "${fmt}" to reject ${JSON.stringify(value)}`,
          );
        }
      }
    });

    it("enforces ECMAScript Unicode regex semantics across pattern, patternProperties, additionalProperties, and unevaluatedProperties", () => {
      const nameValidator = jsonValidator({ type: "string", pattern: "^[a-z]+$" });
      assert.isNull(nameValidator.bestMatch("keep"));
      assert.isNotNull(nameValidator.bestMatch("keep\n"));

      for (const closed of ["additionalProperties", "unevaluatedProperties"] as const) {
        const keyed = jsonValidator({
          patternProperties: { "^[a-z]+$": {} },
          [closed]: false,
        });
        assert.isNull(keyed.bestMatch({ keep: 1 }));
        assert.isNotNull(keyed.bestMatch({ "keep\n": 1 }));
      }

      const unicodeLetters: JsonSchemaObject = {
        type: "string",
        pattern: "^\\p{L}+$",
      };
      checkSchema(unicodeLetters);
      const unicodeValidator = jsonValidator(unicodeLetters);
      assert.isNull(unicodeValidator.bestMatch("héllo"));
      assert.isNotNull(unicodeValidator.bestMatch("123"));
    });
  });

  describe("6. bestMatch nearest-branch descent, normalization, cloning, and dereferenceSchema", () => {
    it("descends into the nearest oneOf/anyOf branch and stops cleanly on ties or multi-matches", () => {
      const stepOrNote = jsonValidator({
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

      const badState = stepOrNote.bestMatch({ kind: "step", state: "bogus" });
      assert.isNotNull(badState);
      assert.deepStrictEqual(badState!.path, ["state"]);
      assert.strictEqual(badState!.keyword, "enum");

      const extraField = stepOrNote.bestMatch({
        kind: "step",
        state: "open",
        extra: 1,
      });
      assert.isNotNull(extraField);
      assert.deepStrictEqual(extraField!.path, []);
      assert.strictEqual(extraField!.keyword, "additionalProperties");
      assert.include(extraField!.message, "extra");

      const missingState = stepOrNote.bestMatch({ kind: "step" });
      assert.isNotNull(missingState);
      assert.deepStrictEqual(missingState!.path, []);
      assert.strictEqual(missingState!.keyword, "required");
      assert.include(missingState!.message, "state");

      const tied = stepOrNote.bestMatch({ unrelated: 1 });
      assert.isNotNull(tied);
      assert.deepStrictEqual(tied!.path, []);
      assert.strictEqual(tied!.keyword, "oneOf");

      const multiMatch = jsonValidator({
        oneOf: [{ type: "number" }, { minimum: 0 }, { type: "string" }],
      }).bestMatch(5);
      assert.isNotNull(multiMatch);
      assert.strictEqual(multiMatch!.keyword, "oneOf");
      assert.include(multiMatch!.message, "2 matches");

      const nullableObject = jsonValidator({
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
      const badObj = nullableObject.bestMatch({ id: "x" });
      assert.isNotNull(badObj);
      assert.strictEqual(badObj!.keyword, "required");
      assert.include(badObj!.message, "count");

      const badPrimitive = nullableObject.bestMatch(42);
      assert.isNotNull(badPrimitive);
      assert.strictEqual(badPrimitive!.keyword, "anyOf");
    });

    it("handles dependentSchemas, false property schemas, propertyNames, and contains/minContains", () => {
      const depValidator = jsonValidator({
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
      assert.isNull(depValidator.bestMatch({ a: "x", b: 1 }));
      assert.strictEqual(depValidator.bestMatch({ a: "x" })?.keyword, "required");
      const badB = depValidator.bestMatch({ a: "x", b: "nope" });
      assert.deepStrictEqual(
        { path: badB?.path, keyword: badB?.keyword },
        { path: ["b"], keyword: "type" },
      );
      assert.strictEqual(
        depValidator.bestMatch({ a: "x", b: 1, c: 2 })?.keyword,
        "unevaluatedProperties",
      );

      const falseErr = jsonValidator({
        type: "object",
        properties: { text: false },
      }).bestMatch({ text: "forbidden" });
      assert.isNotNull(falseErr);
      assert.deepStrictEqual(falseErr!.path, ["text"]);
      assert.strictEqual(falseErr!.keyword, "false");

      const keyErrors: ReadonlyArray<SchemaValidationError> = jsonValidator({
        type: "object",
        properties: {
          contracts: {
            type: "object",
            propertyNames: { pattern: "^[a-z-]+$" },
          },
        },
      }).errors({ contracts: { "Bad Name": {} } });
      assert.strictEqual(keyErrors.length, 1);
      assert.strictEqual(keyErrors[0]!.keyword, "pattern");
      const expectedPath: ReadonlyArray<SchemaPathSegment> = ["contracts"];
      assert.deepStrictEqual(keyErrors[0]!.path, expectedPath);
      assert.include(keyErrors[0]!.message, "Bad Name");

      const minContainsErrors = jsonValidator({
        type: "array",
        contains: { type: "integer" },
        minContains: 2,
      }).errors([1, "a", "b"]);
      assert.strictEqual(minContainsErrors.length, 1);
      assert.strictEqual(minContainsErrors[0]!.keyword, "minContains");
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
      const validator = jsonValidator(callerSchema);
      assert.isUndefined(
        Object.getOwnPropertyDescriptor(callerSchema, "__absolute_uri__"),
      );
      (callerSchema["required"] as Array<string>).push("injected");
      assert.isTrue(validator.isValid({ name: "ok" }));

      // dereferenceSchema retains enclosing $defs when validating a property subschema
      const deref = dereferenceSchema(callerSchema);
      const modeSchema = (
        (deref.root as JsonSchemaObject)["properties"] as Record<string, JsonSchema>
      )["mode"]!;
      assert.isNull(deref.validateSubschema(modeSchema, "ok"));
      const modeErr = deref.validateSubschema(modeSchema, "bad");
      assert.isNotNull(modeErr);
      assert.strictEqual(modeErr!.keyword, "enum");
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
      const nonSchemaValidator = jsonValidator(nonSchemaRef);
      assert.isFalse(nonSchemaValidator.isValid("anything"));
      const err = nonSchemaValidator.bestMatch("anything");
      assert.isNotNull(err);
      assert.strictEqual(err!.keyword, "$ref");
      assert.include(err!.message, "#/description");
      assert.strictEqual(nonSchemaValidator.errors("anything").length, 1);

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

  describe("8. Unproductive recursive $ref cycles (SchemaRecursionError)", () => {
    it("catches direct and mutual recursive $ref cycles cleanly without crashing Bun", () => {
      const directLoop: JsonSchemaObject = {
        $id: "https://example.invalid/loop",
        $ref: "https://example.invalid/loop",
      };
      checkSchema(directLoop);
      assert.isNull(unresolvedSchemaReference(directLoop));

      const loopValidator = jsonValidator(directLoop);
      assert.throws(
        () => loopValidator.errors({}),
        SchemaRecursionError,
        "a recursive reference did not terminate",
      );
      assert.throws(
        () => loopValidator.bestMatch({}),
        SchemaRecursionError,
        "a recursive reference did not terminate",
      );

      const mutualLoop: JsonSchemaObject = {
        $defs: {
          a: { $ref: "#/$defs/b" },
          b: { $ref: "#/$defs/a" },
        },
        $ref: "#/$defs/a",
      };
      checkSchema(mutualLoop);
      assert.isNull(unresolvedSchemaReference(mutualLoop));
      assert.throws(
        () => jsonValidator(mutualLoop).isValid({}),
        SchemaRecursionError,
        "a recursive reference did not terminate",
      );

      assert.isTrue(jsonValidator({ type: "object" }).isValid({}));
    });
  });
});
