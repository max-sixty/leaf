import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Equal, FileSystem, Path, Result } from "effect";
import browserRegistryJson from "../../browser/registry.json";
import examplePackages from "../../examples/layer.json";
import defaultPackageRegistryJson from "../../packages/default/registry.json";
import stateDefinitionCases from "../../tests/state_definition_cases.json";
import { findingToJson } from "../platform/refusals";
import { markupFindings } from "../records/markup-checks";
import { pluginRoot } from "../storage/files";
import {
  type HtmlElement,
  type SourceDocument,
  isHtmlElement,
  parseSourceDocument,
} from "./html";
import { composePageFromSnapshots, readLayerPackages } from "./layer";
import {
  composeRegistry,
  DATA_SOURCE_NAME,
  declarationFindings,
  detailSchema,
  ELEMENT_ID,
  elementDeclaration,
  formatFindingsMessage,
  isElementName,
  KERNEL_PROTOCOL,
  kernelRegistry,
  mergeLayerDeclarations,
  MODULES,
  parseRegistryDeclarations,
  type RegistryFinding,
  type RegistryFindingCode,
  type RegistryFindingOf,
  type RegistryObject,
  registryFinding,
  stateDefinition,
  validateRegistry,
  WIDGET_NAME,
} from "./registry";
import { stripRegistryOrigin } from "./registry-test-helpers";
import { dereferenceSchema, type JsonSchema } from "./schema";

const validateWith = (schema: JsonSchema) => {
  const deref = dereferenceSchema(schema);
  return (instance: unknown) => deref.validateSubschema(deref.root, instance);
};

const DEFAULT_WIDGET_MODULES: ReadonlyArray<string> = [
  "widgets/lf-suggestion.js",
  "widgets/lf-activity.js",
  "widgets/lf-board.js",
  "widgets/lf-card.js",
  "widgets/lf-chart.js",
  "widgets/lf-code.js",
  "widgets/lf-draft.js",
  "widgets/lf-filter.js",
  "widgets/lf-gloss.js",
  "widgets/lf-group.js",
  "widgets/lf-options.js",
  "widgets/lf-sample.js",
  "widgets/lf-shot.js",
  "widgets/lf-tabs.js",
  "widgets/lf-tally.js",
  "widgets/lf-text-document.js",
  "widgets/lf-toc.js",
];

const BASE_LAYER_DECLARATIONS: ReadonlyArray<RegistryObject> = [
  browserRegistryJson as RegistryObject,
  defaultPackageRegistryJson as RegistryObject,
];

function expectOk<T>(result: Result.Result<T, ReadonlyArray<RegistryFinding>>): T {
  if (Result.isFailure(result)) {
    assert.fail(`Expected success, got:\n${formatFindingsMessage(result.failure)}`);
  }
  return result.success;
}

function makeBaseLayer(): RegistryObject {
  return expectOk(
    composeRegistry({
      layerDeclarations: BASE_LAYER_DECLARATIONS,
      packageNames: [],
      widgetPaths: DEFAULT_WIDGET_MODULES,
      source: "layer.json",
    }),
  ).registry;
}

function makeElementDeclaration(
  tag: string,
  options?: { readonly upgrade?: boolean },
): RegistryObject {
  const decl: RegistryObject = {
    description: `Test declaration for ${tag}.`,
    attributes: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  };
  if (options?.upgrade) {
    decl["verbatim"] = true;
  }
  return decl;
}

function expectFindings(
  outcome:
    | Result.Result<unknown, ReadonlyArray<RegistryFinding>>
    | ReadonlyArray<RegistryFinding>,
): ReadonlyArray<RegistryFinding> {
  if (!Result.isResult(outcome)) {
    assert.isAbove(outcome.length, 0, "Expected at least one finding");
    return outcome;
  }
  if (Result.isSuccess(outcome)) {
    assert.fail("Expected registry failure findings");
  }
  assert.isAbove(outcome.failure.length, 0, "Expected at least one finding");
  return outcome.failure;
}

function expectSingleFinding(
  outcome:
    | Result.Result<unknown, ReadonlyArray<RegistryFinding>>
    | ReadonlyArray<RegistryFinding>,
): RegistryFinding {
  const findings = expectFindings(outcome);
  assert.strictEqual(findings.length, 1);
  return findings[0]!;
}

function expectFindingCode<C extends RegistryFindingCode>(
  outcome:
    | Result.Result<unknown, ReadonlyArray<RegistryFinding>>
    | ReadonlyArray<RegistryFinding>,
  code: C,
): RegistryFindingOf<C> {
  const finding = expectSingleFinding(outcome);
  assert.strictEqual(finding.code, code);
  return finding as RegistryFindingOf<C>;
}

describe("source/registry (pure layer composition, stamping, and validation)", () => {
  describe("kernel facts, idioms, and merge-patch semantics", () => {
    it("exports valid kernel constants", () => {
      assert.match(KERNEL_PROTOCOL, /^\d+\.\d+$/);
      assert.isTrue(isElementName("lf-options"));
      assert.isTrue(isElementName("lf-merge-film"));
      assert.isFalse(isElementName("LF-options"));
      assert.isFalse(isElementName("lf_options"));
      assert.isFalse(isElementName(".lf-lede"));
      assert.isTrue(new RegExp(`^${WIDGET_NAME}$`).test("lf-a1"));
    });

    it("mergeLayerDeclarations replaces elements whole, merge-patches $ maps with null removal, and protects KERNEL_FACTS & $events", () => {
      const merged = kernelRegistry();
      const originalPassages = structuredClone(merged["$passages"]);
      const originalProtocol = (merged["$events"] as RegistryObject)["protocol"];
      const originalResolve = (
        (merged["$events"] as RegistryObject)["handling"] as RegistryObject
      )["resolve"];

      mergeLayerDeclarations(merged, {
        $passages: { context: 999 },
        $events: {
          protocol: "9999.0",
          kinds: {},
          handling: {
            comment: [{ text: "Reply in French." }],
            reply: null,
          },
        },
      });

      assert.deepStrictEqual(merged["$passages"], originalPassages);
      const events = merged["$events"] as RegistryObject;
      assert.strictEqual(events["protocol"], originalProtocol);
      assert.isTrue(Object.keys(events["kinds"] as RegistryObject).length > 0);
      const handling = events["handling"] as RegistryObject;
      assert.deepStrictEqual(handling["comment"], [{ text: "Reply in French." }]);
      assert.isFalse("reply" in handling);
      assert.deepStrictEqual(handling["resolve"], originalResolve);
    });

    it("composes layer and page declarations independently without mutating inputs", () => {
      const pkgWidget = makeElementDeclaration("lf-local", { upgrade: true });
      ((pkgWidget["attributes"] as RegistryObject)["properties"] as RegistryObject)[
        "package-only"
      ] = { type: "string" };
      const extraPackage: RegistryObject = { "lf-local": pkgWidget };

      const pageWidget = makeElementDeclaration("lf-local", { upgrade: true });
      ((pageWidget["attributes"] as RegistryObject)["properties"] as RegistryObject)[
        "page-only"
      ] = { type: "string" };
      const pageDeclarations: RegistryObject = {
        "lf-local": pageWidget,
        "lf-page-only": makeElementDeclaration("lf-page-only", { upgrade: true }),
        $languages: { paths: { leaf: "javascript", py: null } },
      };

      const pkgBefore = structuredClone(extraPackage);
      const pageBefore = structuredClone(pageDeclarations);
      const widgetPaths = [
        ...DEFAULT_WIDGET_MODULES,
        "widgets/lf-local.js",
        "page/widgets/lf-page-only.js",
        "page/widgets/lf-tabs.js",
      ];

      const composed = expectOk(
        composeRegistry({
          layerDeclarations: [...BASE_LAYER_DECLARATIONS, extraPackage],
          pageDeclarations,
          packageNames: ["demo"],
          widgetPaths,
          source: "page/registry.json",
        }),
      );

      const localProps = (
        (composed.registry["lf-local"] as RegistryObject)[
          "attributes"
        ] as RegistryObject
      )["properties"] as RegistryObject;
      assert.deepStrictEqual(Object.keys(localProps), ["id", "page-only"]);

      const modules = composed.registry[MODULES] as Record<string, string>;
      assert.strictEqual(modules["lf-local"], "widgets/lf-local.js");
      assert.strictEqual(modules["lf-tabs"], "page/widgets/lf-tabs.js");
      assert.strictEqual(modules["lf-page-only"], "page/widgets/lf-page-only.js");

      const paths = (composed.registry["$languages"] as RegistryObject)[
        "paths"
      ] as Record<string, string>;
      assert.strictEqual(paths["leaf"], "javascript");
      assert.isUndefined(paths["py"]);
      assert.deepStrictEqual(extraPackage, pkgBefore);
      assert.deepStrictEqual(pageDeclarations, pageBefore);
    });
  });

  describe("defaults completion and composition stamps", () => {
    it("stamps $tones enum onto boolean and object tone schemas", () => {
      const base = makeBaseLayer();
      const tones = (base["$tones"] as RegistryObject)[
        "names"
      ] as ReadonlyArray<string>;

      for (const [schema, expected] of [
        [true, { enum: tones }],
        [false, false],
      ] as const) {
        const decl = makeElementDeclaration("lf-local");
        ((decl["attributes"] as RegistryObject)["properties"] as RegistryObject)[
          "tone"
        ] = schema;
        const composed = expectOk(
          composeRegistry({
            layerDeclarations: BASE_LAYER_DECLARATIONS,
            pageDeclarations: { "lf-local": decl },
            packageNames: [],
            widgetPaths: DEFAULT_WIDGET_MODULES,
            source: "page/registry.json",
          }),
        ).registry;
        const toneProp = (
          (composed["lf-local"] as RegistryObject)["attributes"] as RegistryObject
        )["properties"] as RegistryObject;
        assert.deepStrictEqual(toneProp["tone"], expected);
      }
    });

    it("stamps $states, retractions (invalidated), goals, and lookup grammars", () => {
      const named = makeElementDeclaration("lf-named", { upgrade: true });
      const props = (named["attributes"] as RegistryObject)[
        "properties"
      ] as RegistryObject;
      props["about"] = { type: "string" };
      props["source"] = { type: "string" };
      props["reading"] = { type: "string" };
      props["invalidated"] = false;
      named["refers"] = { about: {} };
      named["inputs"] = { feed: { contract: "text-document", source: "source" } };
      named["question"] = "submit";
      named["verbs"] = {
        submit: {
          unit: "widget",
          detail: {
            properties: { values: { type: "object" } },
            required: ["values"],
          },
        },
        measure: {
          unit: "widget",
          record: { kind: "value", attr: "reading" },
        },
      };

      const composed = expectOk(
        composeRegistry({
          layerDeclarations: BASE_LAYER_DECLARATIONS,
          pageDeclarations: { "lf-named": named },
          packageNames: [],
          widgetPaths: [...DEFAULT_WIDGET_MODULES, "page/widgets/lf-named.js"],
          source: "page/registry.json",
        }),
      ).registry;

      const composedNamed = composed["lf-named"] as RegistryObject;
      const stampedProps = (composedNamed["attributes"] as RegistryObject)[
        "properties"
      ] as Record<string, RegistryObject>;

      assert.strictEqual(Object.keys(stampedProps)[0], "id");
      assert.deepStrictEqual(stampedProps["id"], {
        type: "string",
        pattern: `^${ELEMENT_ID}$`,
      });
      assert.strictEqual(stampedProps["about"]?.["pattern"], undefined);
      assert.strictEqual(stampedProps["source"]?.["pattern"], `^${DATA_SOURCE_NAME}$`);
      assert.deepStrictEqual(stampedProps["invalidated"], { type: "boolean" });
      assert.deepStrictEqual(stampedProps["goal"], { type: "string" });
      assert.deepStrictEqual(stampedProps["settled"], { type: "boolean" });

      const boardProps = (
        (composed["lf-board"] as RegistryObject)["attributes"] as RegistryObject
      )["properties"] as RegistryObject;
      assert.isFalse("invalidated" in boardProps);

      const states = (composed["$states"] as RegistryObject)[
        "lf-named"
      ] as RegistryObject;
      assert.strictEqual((states["submit"] as RegistryObject)["origin"], "lf-named");
      assert.strictEqual((states["measure"] as RegistryObject)["origin"], "lf-named");
    });

    it("closes omitted attributes and verb detail schemas and preserves explicit additionalProperties: true", () => {
      const named = { properties: { tone: { type: "string" } } };
      const written = { type: "object", ...named, additionalProperties: false };

      const composed = expectOk(
        composeRegistry({
          layerDeclarations: BASE_LAYER_DECLARATIONS,
          pageDeclarations: {
            "lf-unsaid": { description: "A block.", attributes: named },
            "lf-typed": {
              description: "A block.",
              attributes: { type: "object", ...named },
            },
            "lf-written": { description: "A block.", attributes: written },
            "lf-open": {
              description: "A block.",
              attributes: { ...named, additionalProperties: true },
            },
            "lf-bare": { description: "A block." },
          },
          packageNames: [],
          widgetPaths: DEFAULT_WIDGET_MODULES,
          source: "page/registry.json",
        }),
      ).registry;

      for (const tag of ["lf-unsaid", "lf-typed"]) {
        assert.deepStrictEqual(
          (composed[tag] as RegistryObject)["attributes"],
          (composed["lf-written"] as RegistryObject)["attributes"],
        );
      }
      assert.strictEqual(
        ((composed["lf-open"] as RegistryObject)["attributes"] as RegistryObject)[
          "additionalProperties"
        ],
        true,
      );
      const bareAttrs = (composed["lf-bare"] as RegistryObject)[
        "attributes"
      ] as RegistryObject;
      assert.strictEqual(bareAttrs["type"], "object");
      assert.strictEqual(bareAttrs["additionalProperties"], false);
      assert.deepStrictEqual(Object.keys(bareAttrs["properties"] as RegistryObject), [
        "id",
      ]);
    });
  });

  it("composes without the keys it doesn't know, and names each in the declaration that says it", () => {
    const own: RegistryObject = {
      "lf-local": {
        description: "A count.",
        attributes: { properties: { count: { type: "string" } } },
        verbs: {
          tell: { detail: { properties: { note: { type: "string" } }, allOf: 3 } },
          set: { record: { attr: "count", rank: "custom" }, late: true },
        },
        retired: null,
      },
      $events: { handling: { comment: [{ text: "Reply.", tone: "warm" }] }, odd: {} },
      $data: { contracts: { parts: null }, retired: {} },
      ".retired": { description: "An idiom." },
    };
    // A later package may replace the tag with a declaration that says less.
    const later: RegistryObject = { "lf-local": { description: "Another." } };
    const compose = (...layer: ReadonlyArray<RegistryObject>) =>
      expectOk(
        composeRegistry({
          layerDeclarations: [...BASE_LAYER_DECLARATIONS, ...layer],
          packageNames: [],
          widgetPaths: [...DEFAULT_WIDGET_MODULES, "widgets/lf-local.js"],
          source: "registry.json",
        }),
      ).registry;
    const { verbs } = elementDeclaration(compose(own), "lf-local")!;
    assert.deepStrictEqual(verbs, {
      tell: {
        unit: "widget",
        detail: {
          type: "object",
          properties: { note: { type: "string" } },
          additionalProperties: false,
        },
      },
      set: { unit: "widget", record: { kind: "value", attr: "count" } },
    });
    for (const registry of [compose(own), compose(own, later)]) {
      assert.deepStrictEqual(
        declarationFindings(own, registry, "registry.json")
          .filter(({ code }) => code === "unknown-key")
          .map(({ values }) => (values["path"] as ReadonlyArray<string>).join("."))
          .sort(),
        [
          "$data.retired",
          "$events.handling.comment.0.tone",
          "$events.odd",
          ".retired",
          "lf-local.retired",
          "lf-local.verbs.set.late",
          "lf-local.verbs.set.record.rank",
          "lf-local.verbs.tell.detail.allOf",
        ],
      );
    }
  });

  describe("validation refusals, attribute $refs, and package/page parity", () => {
    it("refuses malformed registry JSON, non-object declarations, and $layer overrides", () => {
      assert.strictEqual(
        expectSingleFinding(parseRegistryDeclarations("{broken", "p/r.json")).code,
        "registry-json",
      );
      assert.strictEqual(
        expectSingleFinding(parseRegistryDeclarations("[]", "p/r.json")).code,
        "registry-json",
      );
      const nonObj = expectFindingCode(
        parseRegistryDeclarations('{"lf-local": null}', "p/r.json"),
        "declaration-not-object",
      );
      assert.deepStrictEqual(nonObj.values?.names, ["lf-local"]);
      assert.strictEqual(nonObj.values?.registry, "p/r.json");

      const pageLayer = expectSingleFinding(
        composeRegistry({
          layerDeclarations: BASE_LAYER_DECLARATIONS,
          pageDeclarations: { $layer: { packages: [] } },
          packageNames: [],
          widgetPaths: DEFAULT_WIDGET_MODULES,
          source: "page/registry.json",
        }),
      );
      assert.strictEqual(pageLayer.code, "page-layer");
      assert.include(pageLayer.text, "leave it out of this registry");
    });

    it("resolves valid attribute $refs in flow.when predicates and refuses invalid values or non-schema $refs cleanly", () => {
      const makeRefWidget = (whenMode: string): RegistryObject => ({
        description: "Widget using $defs in attributes.",
        attributes: {
          $defs: { mode: { enum: ["ok", "warn"] } },
          properties: { mode: { $ref: "#/$defs/mode" } },
        },
        flow: { when: { mode: [whenMode] } },
      });

      // Accepted value ("ok") succeeds in both a package and page/registry.json
      for (const inPackage of [true, false]) {
        const composed = expectOk(
          composeRegistry({
            layerDeclarations: inPackage
              ? [...BASE_LAYER_DECLARATIONS, { "lf-ref-widget": makeRefWidget("ok") }]
              : BASE_LAYER_DECLARATIONS,
            pageDeclarations: inPackage ? {} : { "lf-ref-widget": makeRefWidget("ok") },
            packageNames: [],
            widgetPaths: DEFAULT_WIDGET_MODULES,
            source: inPackage ? "layer.json" : "page/registry.json",
          }),
        );
        assert.isDefined(composed.registry["lf-ref-widget"]);
      }

      // Rejected value ("bad") produces identical structured predicate-schema findings in both
      const pkgFinding = expectFindingCode(
        composeRegistry({
          layerDeclarations: [
            ...BASE_LAYER_DECLARATIONS,
            { "lf-ref-widget": makeRefWidget("bad") },
          ],
          packageNames: [],
          widgetPaths: DEFAULT_WIDGET_MODULES,
          source: "layer.json",
        }),
        "predicate-schema",
      );
      const pageFinding = expectFindingCode(
        composeRegistry({
          layerDeclarations: BASE_LAYER_DECLARATIONS,
          pageDeclarations: { "lf-ref-widget": makeRefWidget("bad") },
          packageNames: [],
          widgetPaths: DEFAULT_WIDGET_MODULES,
          source: "page/registry.json",
        }),
        "predicate-schema",
      );
      assert.strictEqual(pkgFinding.at, "<lf-ref-widget>");
      assert.strictEqual(pkgFinding.values?.attr, "mode");
      assert.strictEqual(pkgFinding.values?.value, "bad");
      assert.strictEqual(pkgFinding.values?.keyword, "enum");
      assert.deepStrictEqual(
        stripRegistryOrigin(pkgFinding),
        stripRegistryOrigin(pageFinding),
      );

      // Non-schema $ref target in attributes refuses cleanly without uncaught exception
      const nonSchemaWidget: RegistryObject = {
        description: "Widget with non-schema $ref.",
        attributes: {
          description: "text",
          properties: { mode: { $ref: "#/description" } },
        },
        flow: { when: { mode: ["ok"] } },
      };
      const nonSchemaFinding = expectFindingCode(
        composeRegistry({
          layerDeclarations: BASE_LAYER_DECLARATIONS,
          pageDeclarations: { "lf-bad-ref": nonSchemaWidget },
          packageNames: [],
          widgetPaths: DEFAULT_WIDGET_MODULES,
          source: "page/registry.json",
        }),
        "predicate-schema",
      );
      assert.strictEqual(nonSchemaFinding.at, "<lf-bad-ref>");
      assert.strictEqual(nonSchemaFinding.values?.keyword, "$ref");
    });

    it("stamps derived tone/grammar constraints before relation validation and state derivation", () => {
      const baseTones = (
        (makeBaseLayer()["$tones"] as RegistryObject)["names"] as ReadonlyArray<string>
      ).slice();

      // (a) Recording `tone` declared as `true` or `{}` succeeds and carries the tone enum in `$states`
      for (const toneSchema of [true, {}] as const) {
        const toneRecorder: RegistryObject = {
          description: "Records a tone.",
          attributes: { properties: { tone: toneSchema } },
          verbs: { set: { record: { attr: "tone" } } },
        };
        for (const inPackage of [true, false]) {
          const composed = expectOk(
            composeRegistry({
              layerDeclarations: inPackage
                ? [...BASE_LAYER_DECLARATIONS, { "lf-tone-rec": toneRecorder }]
                : BASE_LAYER_DECLARATIONS,
              pageDeclarations: inPackage ? {} : { "lf-tone-rec": toneRecorder },
              packageNames: [],
              widgetPaths: [
                ...DEFAULT_WIDGET_MODULES,
                "widgets/lf-tone-rec.js",
                "page/widgets/lf-tone-rec.js",
              ],
              source: inPackage ? "layer.json" : "page/registry.json",
            }),
          ).registry;

          const stateValueSchema = (
            (
              (
                (composed["$states"] as RegistryObject)["lf-tone-rec"] as RegistryObject
              )["set"] as RegistryObject
            )["detail"] as RegistryObject
          )["properties"] as RegistryObject;
          assert.deepStrictEqual(stateValueSchema["value"], { enum: baseTones });
        }
      }

      // (b) Predicates testing impossible tones or invalid source names are refused in both packages and pages
      const impossibleToneWidget: RegistryObject = {
        description: "Tests impossible tone.",
        attributes: { properties: { tone: true } },
        flow: { when: { tone: ["not-a-tone"] } },
      };
      const invalidSourceWidget: RegistryObject = {
        description: "Tests invalid source grammar.",
        inputs: { feed: { contract: "text-document", source: "source" } },
        flow: { when: { source: ["bad source!"] } },
      };

      for (const [tag, decl, expectedAttr, expectedKeyword] of [
        ["lf-bad-tone-pred", impossibleToneWidget, "tone", "enum"],
        ["lf-bad-src-pred", invalidSourceWidget, "source", "pattern"],
      ] as const) {
        const pkgFinding = expectFindingCode(
          composeRegistry({
            layerDeclarations: [...BASE_LAYER_DECLARATIONS, { [tag]: decl }],
            packageNames: ["pkg"],
            widgetPaths: DEFAULT_WIDGET_MODULES,
            source: "layer.json",
          }),
          "predicate-schema",
        );
        const pageFinding = expectFindingCode(
          composeRegistry({
            layerDeclarations: BASE_LAYER_DECLARATIONS,
            pageDeclarations: { [tag]: decl },
            packageNames: [],
            widgetPaths: DEFAULT_WIDGET_MODULES,
            source: "page/registry.json",
          }),
          "predicate-schema",
        );
        assert.strictEqual(pkgFinding.at, `<${tag}>`);
        assert.strictEqual(pkgFinding.values?.attr, expectedAttr);
        assert.strictEqual(pkgFinding.values?.keyword, expectedKeyword);
        assert.deepStrictEqual(
          stripRegistryOrigin(pkgFinding),
          stripRegistryOrigin(pageFinding),
        );
      }
    });

    it("produces identical structured findings for invalid declarations whether in a package or page/registry.json", () => {
      const brokenCases: ReadonlyArray<{
        readonly label: string;
        readonly declaration: RegistryObject;
        readonly expectedCode: string;
      }> = [
        {
          label: "verb missing detail and record",
          declaration: {
            description: "Missing detail/record.",
            verbs: { ping: {} },
          },
          expectedCode: "invalid-declaration",
        },
        {
          label: "undeclared fold unit",
          declaration: {
            description: "Undeclared fold unit.",
            verbs: {
              choose: {
                unit: "item",
                detail: { properties: {}, required: [] },
              },
            },
          },
          expectedCode: "unit-undeclared",
        },
        {
          label: "undeclared value record attr",
          declaration: {
            description: "Undeclared record attr.",
            verbs: { set: { record: { attr: "missing" } } },
          },
          expectedCode: "record-type",
        },
        {
          label: "attributes.properties is an array instead of object",
          declaration: {
            description: "Array properties.",
            attributes: { properties: [] },
          },
          expectedCode: "invalid-declaration",
        },
      ];

      const widgetsWithBroken = [
        ...DEFAULT_WIDGET_MODULES,
        "widgets/lf-broken.js",
        "page/widgets/lf-broken.js",
      ];

      for (const testCase of brokenCases) {
        const pkgFinding = expectSingleFinding(
          composeRegistry({
            layerDeclarations: [
              ...BASE_LAYER_DECLARATIONS,
              { "lf-broken": testCase.declaration },
            ],
            packageNames: ["broken-pkg"],
            widgetPaths: widgetsWithBroken,
            source: "layer.json",
          }),
        );
        const pageFinding = expectSingleFinding(
          composeRegistry({
            layerDeclarations: BASE_LAYER_DECLARATIONS,
            pageDeclarations: { "lf-broken": testCase.declaration },
            packageNames: [],
            widgetPaths: widgetsWithBroken,
            source: "page/registry.json",
          }),
        );
        assert.strictEqual(pkgFinding.code, testCase.expectedCode, testCase.label);
        assert.strictEqual(pkgFinding.at, "<lf-broken>", testCase.label);
        assert.deepStrictEqual(
          stripRegistryOrigin(pkgFinding),
          stripRegistryOrigin(pageFinding),
          testCase.label,
        );
      }
    });

    it("refuses missing/bad layer facts, and invalid contract schemas/refs", () => {
      const missingFacts = makeBaseLayer();
      delete missingFacts["$languages"];
      delete missingFacts["$tones"];
      const missingFindings = expectFindings(validateRegistry(missingFacts, "kernel"));
      assert.strictEqual(missingFindings.length, 2);
      assert.strictEqual(missingFindings[0]!.code, "layer-facts");
      assert.strictEqual(missingFindings[1]!.code, "layer-facts");
      assert.deepStrictEqual(missingFindings[0]!.values?.path, ["$languages"]);
      assert.include(missingFindings[0]!.text, "$languages");
      assert.deepStrictEqual(missingFindings[1]!.values?.path, ["$tones"]);
      assert.include(missingFindings[1]!.text, "$tones");

      const okNull = makeBaseLayer();
      ((okNull["$data"] as RegistryObject)["contracts"] as RegistryObject)["builds"] = {
        description: "Build facts.",
        schema: {},
        records: null,
      };
      expectOk(validateRegistry(okNull, "kernel"));

      const badDataAndReaction = makeBaseLayer();
      badDataAndReaction["$data"] = {
        contracts: { "a\n": { description: "x", schema: {} } },
      };
      badDataAndReaction["$reactions"] = { emoji: ["not-an-emoji"] };
      const multiFindings = expectFindings(
        validateRegistry(badDataAndReaction, "kernel"),
      );
      assert.isAtLeast(multiFindings.length, 2);
      assert.isTrue(multiFindings.every((f) => f.code === "layer-facts"));
      assert.isTrue(multiFindings.some((f) => f.text.includes("$data")));
      assert.isTrue(multiFindings.some((f) => f.text.includes("$reactions")));

      const badWhen = makeBaseLayer();
      ((badWhen["$events"] as RegistryObject)["handling"] as RegistryObject)[
        "comment"
      ] = [{ text: "Reply.", when: { type: 5 } }];
      assert.strictEqual(
        expectSingleFinding(validateRegistry(badWhen, "r.json")).code,
        "invalid-when",
      );

      const badContract = makeBaseLayer();
      ((badContract["$data"] as RegistryObject)["contracts"] as RegistryObject)["bad"] =
        {
          description: "Bad.",
          schema: { type: 3 },
        };
      assert.strictEqual(
        expectSingleFinding(validateRegistry(badContract, "r.json")).code,
        "contract-schema",
      );

      const badRef = makeBaseLayer();
      ((badRef["$data"] as RegistryObject)["contracts"] as RegistryObject)["ext"] = {
        description: "External ref.",
        schema: { $ref: "https://schemas.example/build.json" },
      };
      const refFinding = expectFindingCode(
        validateRegistry(badRef, "r.json"),
        "contract-reference",
      );
      assert.strictEqual(
        refFinding.values?.reference,
        "https://schemas.example/build.json",
      );
    });

    it("refuses disallowed formats, non-ECMAScript regexes, open verb details, and invalid widget relations", () => {
      const badFmt = makeBaseLayer();
      const optionProps = (
        (badFmt["lf-option"] as RegistryObject)["attributes"] as RegistryObject
      )["properties"] as RegistryObject;
      (optionProps["label"] as RegistryObject)["format"] = "hostname";
      const attrFmt = expectFindingCode(
        validateRegistry(badFmt, "r.json"),
        "attributes-schema",
      );
      assert.strictEqual(attrFmt.at, "<lf-option>");
      assert.strictEqual(attrFmt.values?.keyword, "format");

      const badRegex = makeBaseLayer();
      (
        ((badRegex["lf-option"] as RegistryObject)["attributes"] as RegistryObject)[
          "properties"
        ] as RegistryObject
      )["label"] = { type: "string", pattern: "^(?P<id>[a-z]+)$" };
      const regexFinding = expectFindingCode(
        validateRegistry(badRegex, "r.json"),
        "attributes-schema",
      );
      assert.strictEqual(regexFinding.values?.keyword, "format");

      const openDetail = makeBaseLayer();
      (
        (
          ((openDetail["lf-suggestion"] as RegistryObject)["verbs"] as RegistryObject)[
            "decide"
          ] as RegistryObject
        )["detail"] as RegistryObject
      )["additionalProperties"] = true;
      const openFinding = expectFindingCode(
        validateRegistry(openDetail, "r.json"),
        "invalid-declaration",
      );
      assert.strictEqual(openFinding.at, "<lf-suggestion>");
      assert.deepStrictEqual(openFinding.values?.path, [
        "verbs",
        "decide",
        "detail",
        "additionalProperties",
      ]);
      assert.include(openFinding.text, "false");

      const badBound = makeBaseLayer();
      (badBound["lf-activity"] as RegistryObject)["scrollable"] = "top";
      const boundFinding = expectSingleFinding(validateRegistry(badBound, "r.json"));
      assert.include(boundFinding.text, "at `scrollable`");

      // Predicates check `id` against ELEMENT_ID grammar even when raw attributes omit `id`
      const badPred = makeBaseLayer();
      (badPred["lf-options"] as RegistryObject)["flow"] = {
        when: { id: ["not:valid"] },
      };
      const predFinding = expectSingleFinding(validateRegistry(badPred, "r.json"));
      assert.strictEqual(predFinding.code, "predicate-schema");
      assert.strictEqual(predFinding.at, "<lf-options>");

      // Multiple independent faults collected in one check
      const multi = makeBaseLayer();
      multi["lf-beta"] = {
        ...makeElementDeclaration("lf-beta"),
        refers: { label: {} },
      };
      multi["lf-eps"] = {
        ...makeElementDeclaration("lf-eps"),
        "reading-role": "pane",
      };
      multi["lf-delta"] = makeElementDeclaration("lf-delta", { upgrade: true });
      const multiFound = expectFindings(validateRegistry(multi, "r.json"));
      assert.deepStrictEqual(
        multiFound.map((f) => [f.code, f.at]),
        [
          ["undeclared-attributes", "<lf-beta>"],
          ["reading-role-attr", "<lf-eps>"],
          ["needs-module", "<lf-delta>"],
        ],
      );

      // Picture with visual prefixes needs no module
      const visualOnly = expectOk(
        composeRegistry({
          layerDeclarations: BASE_LAYER_DECLARATIONS,
          pageDeclarations: {
            "lf-bare": { description: "x", visual: { prefixes: ["cell:"] } },
          },
          packageNames: [],
          widgetPaths: DEFAULT_WIDGET_MODULES,
          source: "page/registry.json",
        }),
      );
      assert.isDefined(visualOnly.registry["lf-bare"]);

      // data-input conflicts (inputs, words)
      const twoValueInputs = makeBaseLayer();
      const textDocInputs = (twoValueInputs["lf-text-document"] as RegistryObject)[
        "inputs"
      ] as RegistryObject;
      textDocInputs["notes"] = {
        ...(textDocInputs["document"] as RegistryObject),
        source: "notes-source",
      };
      assert.strictEqual(
        expectFindingCode(validateRegistry(twoValueInputs, "r.json"), "data-input")
          .values?.reason,
        "inputs",
      );

      const mdInput = makeBaseLayer();
      (mdInput["lf-draft"] as RegistryObject)["inputs"] = {
        text: { contract: "text-document", source: "source", property: "value" },
      };
      assert.strictEqual(
        expectFindingCode(validateRegistry(mdInput, "r.json"), "data-input").values
          ?.reason,
        "words",
      );

      // Boolean label schema on pane refused beside a data contract fault
      for (const labelSchema of [true, false]) {
        const paneAndContract = makeBaseLayer();
        (
          (
            (paneAndContract["lf-pane"] as RegistryObject)[
              "attributes"
            ] as RegistryObject
          )["properties"] as RegistryObject
        )["label"] = labelSchema;
        (paneAndContract["$data"] as RegistryObject)["contracts"] = {
          bad: { description: "Bad.", schema: { type: 3 } },
        };
        const bothFindings = expectFindings(
          validateRegistry(paneAndContract, "r.json"),
        );
        assert.deepStrictEqual(
          bothFindings.map((f) => [f.code, f.at]),
          [
            ["contract-schema", undefined],
            ["reading-role-attr", "<lf-pane>"],
          ],
        );
      }

      // Structured finding omits empty `at` / `values` in CLI JSON while carrying full `text`
      const bareFinding = registryFinding("question-answer", {}, "lf-x");
      assert.deepStrictEqual(findingToJson(bareFinding), {
        code: "question-answer",
        severity: "error",
        at: "<lf-x>",
      });
      assert.include(bareFinding.text, "`question`");
    });

    it("refuses non-empty or non-object refers entries, invalid record keys, and routes bad detail keywords to verb-detail-schema", () => {
      // `refers` values must be empty objects `{}` (never primitives or objects with keys).
      for (const [badRefers, expectedReason] of [
        [{ for: "lf-card" }, "Expected object"],
        [{ for: true }, "Expected object"],
        [{ for: { tag: "lf-card" } }, "Expected an empty object"],
      ] as const) {
        const reg = makeBaseLayer();
        reg["lf-ref-bad"] = {
          description: "Bad refers.",
          attributes: {
            type: "object",
            properties: { for: { type: "string" } },
            additionalProperties: false,
          },
          refers: badRefers,
        };
        const finding = expectFindingCode(
          validateRegistry(reg, "r.json"),
          "invalid-declaration",
        );
        assert.strictEqual(finding.at, "<lf-ref-bad>");
        assert.deepStrictEqual(finding.values?.path, ["refers", "for"]);
        assert.include(finding.values?.reason ?? "", expectedReason);
      }

      // Bad `record.kind` names the allowed record kinds rather than dumping TS union syntax.
      const badRecordKind = makeBaseLayer();
      badRecordKind["lf-bad-record"] = {
        description: "Bad record kind.",
        attributes: {
          type: "object",
          properties: {},
          required: ["id"],
          additionalProperties: false,
        },
        verbs: {
          act: {
            unit: "widget",
            record: { kind: "bogus" },
          },
        },
      };
      const recordKindFinding = expectFindingCode(
        validateRegistry(badRecordKind, "r.json"),
        "invalid-declaration",
      );
      assert.deepStrictEqual(recordKindFinding.values?.path, [
        "verbs",
        "act",
        "record",
      ]);
      assert.strictEqual(
        recordKindFinding.values?.reason,
        'Expected a record spec with kind "attribute", "position", "body", or "value"',
      );

      // Misspelled record keys fail schema validation at the offending key path.
      const badVerbKey = makeBaseLayer();
      badVerbKey["lf-bad-verb"] = {
        description: "Misspelled verb name.",
        attributes: {
          type: "object",
          properties: {},
          required: ["id"],
          additionalProperties: false,
        },
        verbs: {
          pickOne: {
            unit: "widget",
            detail: { type: "object", additionalProperties: false },
          },
        },
      };
      const verbKeyFinding = expectFindingCode(
        validateRegistry(badVerbKey, "r.json"),
        "invalid-declaration",
      );
      assert.deepStrictEqual(verbKeyFinding.values?.path, ["verbs", "pickOne"]);
      assert.include(verbKeyFinding.values?.reason ?? "", "RegExp");
      assert.notInclude(verbKeyFinding.values?.reason ?? "", "excess property");

      const badOutputKey = makeBaseLayer();
      badOutputKey["lf-bad-out"] = {
        description: "Misspelled output name.",
        attributes: { type: "object", properties: {}, additionalProperties: false },
        outputs: { "picked-row": { contract: "text-document" } },
      };
      const outKeyFinding = expectFindingCode(
        validateRegistry(badOutputKey, "r.json"),
        "invalid-declaration",
      );
      assert.deepStrictEqual(outKeyFinding.values?.path, ["outputs", "picked-row"]);
      assert.include(outKeyFinding.values?.reason ?? "", "RegExp");

      const badContractKey = makeBaseLayer();
      ((badContractKey["$data"] as RegistryObject)["contracts"] as RegistryObject)[
        "BadContract"
      ] = { description: "Bad contract key.", schema: {} };
      const contractKeyFinding = expectFindingCode(
        validateRegistry(badContractKey, "r.json"),
        "layer-facts",
      );
      assert.deepStrictEqual(contractKeyFinding.values?.path, [
        "$data",
        "contracts",
        "BadContract",
      ]);
      assert.include(contractKeyFinding.values?.reason ?? "", "RegExp");

      const badInstrKey = makeBaseLayer();
      ((badInstrKey["$data"] as RegistryObject)["contracts"] as RegistryObject)[
        "good-contract"
      ] = {
        description: "Bad instruction key.",
        schema: {},
        instructions: { BadAttr: "Use wisely." },
      };
      const instrKeyFinding = expectFindingCode(
        validateRegistry(badInstrKey, "r.json"),
        "layer-facts",
      );
      assert.deepStrictEqual(instrKeyFinding.values?.path, [
        "$data",
        "contracts",
        "good-contract",
        "instructions",
        "BadAttr",
      ]);
      assert.include(instrKeyFinding.values?.reason ?? "", "RegExp");

      // Wrong-type pattern-checked field reports "Expected string", not "Expected pattern".
      const badInstrType = makeBaseLayer();
      badInstrType["lf-bad-instr"] = {
        description: "Bad instructions type.",
        attributes: { type: "object", properties: {}, additionalProperties: false },
        instructions: ["Use it"],
      };
      const instrTypeFinding = expectFindingCode(
        validateRegistry(badInstrType, "r.json"),
        "invalid-declaration",
      );
      assert.deepStrictEqual(instrTypeFinding.values?.path, ["instructions"]);
      assert.strictEqual(instrTypeFinding.values?.reason, "Expected string");

      // Built-in cardinality/uniqueness filters refuse empty verb maps and duplicate tones.
      const emptyVerbs = makeBaseLayer();
      emptyVerbs["lf-empty-verbs"] = {
        description: "Empty verbs map.",
        attributes: {
          type: "object",
          properties: {},
          required: ["id"],
          additionalProperties: false,
        },
        verbs: {},
      };
      const emptyVerbsFinding = expectFindingCode(
        validateRegistry(emptyVerbs, "r.json"),
        "invalid-declaration",
      );
      assert.deepStrictEqual(emptyVerbsFinding.values?.path, ["verbs"]);

      const dupTones = makeBaseLayer();
      (dupTones["$tones"] as RegistryObject)["names"] = ["warm", "warm"];
      const dupTonesFinding = expectFindingCode(
        validateRegistry(dupTones, "r.json"),
        "layer-facts",
      );
      assert.deepStrictEqual(dupTonesFinding.values?.path, ["$tones", "names"]);

      // Wrong-type `detail.properties` or `detail.required` reaches Draft 2020-12
      // checkSchema and reports `verb-detail-schema`.
      for (const badDetail of [
        { type: "object", properties: 123, additionalProperties: false },
        { type: "object", required: "outcome", additionalProperties: false },
      ] as const) {
        const reg = makeBaseLayer();
        (
          ((reg["lf-suggestion"] as RegistryObject)["verbs"] as RegistryObject)[
            "decide"
          ] as RegistryObject
        )["detail"] = badDetail;
        const f = expectFindingCode(
          validateRegistry(reg, "r.json"),
          "verb-detail-schema",
        );
        assert.strictEqual(f.at, "<lf-suggestion>");
        assert.strictEqual(f.values?.verb, "decide");
      }
    });
  });

  describe("detailSchema and stateDefinition identity", () => {
    it("enforces non-empty custom unit while keeping #/properties/... refs and body schemas", () => {
      const spec = {
        unit: "item",
        detail: {
          type: "object",
          properties: {
            item: { type: "string" },
            also: { $ref: "#/properties/item" },
          },
          required: ["item"],
          additionalProperties: false,
        },
      };
      const validateDetail = validateWith(detailSchema({}, spec));
      assert.isNull(validateDetail({ item: "a", also: "b" }));
      assert.isNotNull(validateDetail({ item: "" }));
      assert.deepStrictEqual(spec.detail.properties.item, { type: "string" });

      const validateBody = validateWith(detailSchema({}, { record: { kind: "body" } }));
      assert.isNull(validateBody({ value: "" }));
      assert.isNotNull(validateBody({}));
    });

    it("matches every case in tests/state_definition_cases.json via Equal.equals", () => {
      assert.isAtLeast(stateDefinitionCases.length, 5);
      for (const testCase of stateDefinitionCases) {
        const before = stateDefinition(
          "lf-local",
          {},
          { unit: "widget", detail: testCase.before },
        );
        const after = stateDefinition(
          "lf-local",
          {},
          { unit: "widget", detail: testCase.after },
        );
        assert.strictEqual(
          Equal.equals(before, after),
          testCase.same,
          `case ${testCase.id}`,
        );
      }
    });

    it("builds every verb $states definition before stamping retraction attributes onto properties", () => {
      const verbA = {
        unit: "widget",
        detail: { type: "object", additionalProperties: false },
      };
      const verbB = {
        unit: "widget",
        record: { kind: "value", attr: "invalidated" },
      };
      for (const verbs of [
        { a: verbA, b: verbB },
        { b: verbB, a: verbA },
      ] as const) {
        const composed = expectOk(
          composeRegistry({
            layerDeclarations: BASE_LAYER_DECLARATIONS,
            pageDeclarations: {
              "lf-x": {
                description: "Widget with an author attribute named invalidated.",
                attributes: {
                  type: "object",
                  properties: { invalidated: { type: "string" } },
                  required: ["id"],
                  additionalProperties: false,
                },
                verbs,
              },
            },
            packageNames: ["default"],
            widgetPaths: [...DEFAULT_WIDGET_MODULES, "page/widgets/lf-x.js"],
            source: "page/registry.json",
          }),
        );
        const states = composed.registry["$states"] as RegistryObject;
        const bDef = (states["lf-x"] as RegistryObject)["b"] as RegistryObject;
        const bDetailProps = (bDef["detail"] as RegistryObject)[
          "properties"
        ] as RegistryObject;
        assert.deepStrictEqual(bDetailProps["value"], { type: "string" });
        const stampedProps = (
          (composed.registry["lf-x"] as RegistryObject)["attributes"] as RegistryObject
        )["properties"] as RegistryObject;
        assert.deepStrictEqual(stampedProps["invalidated"], { type: "boolean" });
      }
    });

    it("stamps every DECLARED_WORDS attribute enum on real composed widgets and validates widget instructions", () => {
      const composed = expectOk(
        composeRegistry({
          layerDeclarations: BASE_LAYER_DECLARATIONS,
          packageNames: ["default"],
          widgetPaths: DEFAULT_WIDGET_MODULES,
          source: "registry.json",
        }),
      );
      const declaredWords = [["tone", "$tones"]] as const;
      const checked = new Set<string>();
      for (const [attr, fact] of declaredWords) {
        const expectedNames = (composed.registry[fact] as RegistryObject)["names"];
        for (const [name, entry] of Object.entries(composed.registry)) {
          if (!name.startsWith("lf-") || typeof entry !== "object" || entry === null) {
            continue;
          }
          const props = (
            (entry as RegistryObject)["attributes"] as RegistryObject | undefined
          )?.["properties"] as RegistryObject | undefined;
          if (props === undefined || !(attr in props)) continue;
          assert.deepStrictEqual(
            (props[attr] as RegistryObject)["enum"],
            expectedNames,
            `${name}.${attr}`,
          );
          checked.add(attr);
        }
      }
      assert.deepStrictEqual(checked, new Set(declaredWords.map(([attr]) => attr)));

      const baseDecl = {
        description: "Instruction test.",
        attributes: { properties: {} },
        content: "empty",
      };
      for (const [key, value] of [
        ["instructions", ""],
        ["instructions", " \n\t"],
        ["instructions", { author: "Use this." }],
      ] as const) {
        const res = composeRegistry({
          layerDeclarations: BASE_LAYER_DECLARATIONS,
          pageDeclarations: { "lf-instruction-test": { ...baseDecl, [key]: value } },
          packageNames: ["default"],
          widgetPaths: DEFAULT_WIDGET_MODULES,
          source: "registry.json",
        });
        assert.isTrue(Result.isFailure(res), `${key}=${JSON.stringify(value)}`);
        if (Result.isFailure(res)) {
          assert.strictEqual(res.failure[0]?.code, "invalid-declaration");
          assert.strictEqual(res.failure[0]?.at, "<lf-instruction-test>");
        }
      }
      expectOk(
        composeRegistry({
          layerDeclarations: BASE_LAYER_DECLARATIONS,
          pageDeclarations: {
            "lf-instruction-test": { ...baseDecl, instructions: "Use this." },
          },
          packageNames: ["default"],
          widgetPaths: DEFAULT_WIDGET_MODULES,
          source: "registry.json",
        }),
      );
    });

    it("stamps enum: [] when a layer names no tones rather than leaving tone unconstrained", () => {
      const noTonesOverlay: RegistryObject = {
        $tones: { names: [] },
        "lf-column": {
          description: "A column with tone.",
          attributes: {
            properties: { label: { type: "string" }, tone: true },
            required: ["id", "label"],
          },
          content: "members",
        },
      };
      const composed = expectOk(
        composeRegistry({
          layerDeclarations: [...BASE_LAYER_DECLARATIONS, noTonesOverlay],
          packageNames: ["default"],
          widgetPaths: DEFAULT_WIDGET_MODULES,
          source: "layer.json",
        }),
      );
      const colProps = (
        (composed.registry["lf-column"] as RegistryObject)[
          "attributes"
        ] as RegistryObject
      )["properties"] as RegistryObject;
      assert.deepStrictEqual(colProps["tone"], { enum: [] });
      const doc = parseSourceDocument(
        '<!doctype html><html lang="en"><head><title>T</title></head><body><main>' +
          '<lf-column id="c1" label="Backlog" tone="muted"></lf-column></main></body></html>',
      );
      const findings = markupFindings(doc, composed.registry);
      assert.isTrue(
        findings.some(
          (f) =>
            f.code === "attribute-schema" &&
            Array.isArray(f.values["path"]) &&
            f.values["path"][0] === "tone",
        ),
        JSON.stringify(findings),
      );
    });

    it.live(
      "verifies every declared widget attribute and enum value stands in at least one corpus example",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* pluginRoot();

          const packages = yield* readLayerPackages(
            { packages: examplePackages },
            root,
          );
          const { registry } = yield* composePageFromSnapshots({
            packages,
            packageNames: examplePackages,
            pageWidgets: [],
            layerPath: "examples/layer.json",
            pageRegistryPath: "examples/page/registry.json",
          });

          const readDirHtml = (dir: string) =>
            fs.readDirectoryEntries(dir).pipe(
              Effect.map((entries) =>
                entries
                  .filter(
                    (e) =>
                      e.type === "File" &&
                      e.name.endsWith(".html") &&
                      !(
                        dir === pathService.join(root, "examples") &&
                        e.name === "corpus.html"
                      ),
                  )
                  .map((e) => pathService.join(dir, e.name))
                  .sort(),
              ),
            );

          const allCandidates = [
            ...(yield* readDirHtml(pathService.join(root, "examples"))),
            ...(yield* readDirHtml(pathService.join(root, "examples", "developer"))),
            ...(yield* readDirHtml(
              pathService.join(root, "tests", "fixtures", "pages"),
            )),
          ];

          const used = new Map<string, Map<string, Set<string>>>();
          const recordDoc = (doc: SourceDocument) => {
            for (const rec of doc.lfElements) {
              let attrs = used.get(rec.tag);
              if (attrs === undefined) {
                attrs = new Map();
                used.set(rec.tag, attrs);
              }
              for (const [attr, val] of Object.entries(rec.attrs)) {
                let vals = attrs.get(attr);
                if (vals === undefined) {
                  vals = new Set();
                  attrs.set(attr, vals);
                }
                vals.add(val);
              }
            }
            for (const sample of doc.samples) recordDoc(sample.document);
          };

          const bodyChildrenTags = (doc: SourceDocument): ReadonlyArray<string> => {
            const htmlEl = doc.tree.childNodes.find(
              (n): n is HtmlElement => isHtmlElement(n) && n.tagName === "html",
            );
            const body = htmlEl?.childNodes.find(
              (n): n is HtmlElement => isHtmlElement(n) && n.tagName === "body",
            );
            return (body?.childNodes ?? [])
              .filter(isHtmlElement)
              .map((el) => el.tagName);
          };

          for (const p of allCandidates) {
            const html = yield* fs.readFileString(p);
            const doc = parseSourceDocument(html);
            const pageLayerPath = `${p.slice(0, -".html".length)}.page/layer.json`;
            const rawLayer = yield* fs
              .readFileString(pageLayerPath)
              .pipe(Effect.orElseSucceed(() => ""));
            const uiAlone =
              rawLayer.length > 0 &&
              JSON.stringify(
                (JSON.parse(rawLayer) as { packages?: unknown }).packages,
              ) === '["ui"]';
            const wholeDoc =
              uiAlone ||
              bodyChildrenTags(doc).some(
                (t) => t !== "main" && t !== "script" && t !== "template",
              );
            if (!wholeDoc) recordDoc(doc);
          }

          const exempt = new Set(["id", "invalidated", "resolves", "goal", "settled"]);
          const declaredWords = new Set(["tone"]);
          const missing: Array<string> = [];
          for (const tag of Object.keys(registry).sort()) {
            if (!tag.startsWith("lf-")) continue;
            const entry = registry[tag] as {
              attributes?: {
                properties?: Record<string, { enum?: ReadonlyArray<string> }>;
              };
            };
            const props = entry.attributes?.properties ?? {};
            for (const [attr, spec] of Object.entries(props)) {
              if (exempt.has(attr)) continue;
              const seen = used.get(tag)?.get(attr);
              if (seen === undefined) {
                missing.push(`${tag}[${attr}]`);
              } else if (!declaredWords.has(attr)) {
                for (const val of spec?.enum ?? []) {
                  if (!seen.has(val)) missing.push(`${tag}[${attr}="${val}"]`);
                }
              }
            }
          }
          assert.deepStrictEqual(missing, []);
        }).pipe(Effect.provide(BunServices.layer)),
    );

    it("maps every $languages.paths extension to a language in $languages.names", () => {
      const reg = makeBaseLayer();
      const languages = reg["$languages"] as RegistryObject;
      const names = new Set(languages["names"] as ReadonlyArray<string>);
      const paths = languages["paths"] as Record<string, string>;
      const values = Object.values(paths);
      assert.isAbove(values.length, 0);
      const missing = [...new Set(values)].filter((lang) => !names.has(lang)).sort();
      assert.deepStrictEqual(missing, [], `no bundle for ${missing.join(", ")}`);
    });
  });
});
