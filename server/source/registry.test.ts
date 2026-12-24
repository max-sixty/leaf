import { assert, describe, it } from "@effect/vitest";
import browserRegistryJson from "../../browser/registry.json";
import defaultPackageRegistryJson from "../../packages/default/registry.json";
import stateDefinitionCases from "../../tests/state_definition_cases.json";
import {
  browserRegistry,
  checkLayerFacts,
  completeDeclarations,
  composePageRegistry,
  DATA_CONTRACT_NAME,
  DATA_SOURCE_NAME,
  detailSchema,
  ELEMENT_ID,
  elementDeclarations,
  eventClauses,
  findingToJson,
  formatFindingRefusal,
  formatFindingSaid,
  isElementName,
  KERNEL_PROTOCOL,
  kernelRegistry,
  leafIdioms,
  mergeLayerDeclarations,
  MODULES,
  modulePaths,
  parseRegistryDeclarations,
  RegistryError,
  type RegistryFinding,
  type RegistryObject,
  registryFinding,
  sameStateDefinition,
  stampComposition,
  stateDefinition,
  validateLayerDeclarations,
  validateModules,
  validateRegistry,
  validateWidgetSchemas,
  WIDGET_NAME,
} from "./registry";
import { schemaError } from "./schema";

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

function makeBaseLayer(): RegistryObject {
  const merged = kernelRegistry();
  mergeLayerDeclarations(merged, structuredClone(browserRegistryJson) as RegistryObject);
  mergeLayerDeclarations(
    merged,
    structuredClone(defaultPackageRegistryJson) as RegistryObject,
  );
  merged[MODULES] = modulePaths(merged, new Set(DEFAULT_WIDGET_MODULES), ["widgets"]);
  completeDeclarations(merged);
  stampComposition(merged);
  return { ...merged, $layer: { packages: [] } };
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

function makeStatefulDeclaration(): RegistryObject {
  return {
    description: "A stateful page widget.",
    attributes: {
      type: "object",
      properties: { value: { type: "string" } },
      additionalProperties: false,
    },
    verbs: {
      first: {
        unit: "widget",
        record: { kind: "value", attr: "value" },
      },
    },
  };
}

function expectRegistryError(fn: () => unknown): RegistryError {
  try {
    fn();
  } catch (error) {
    assert.instanceOf(error, RegistryError);
    return error as RegistryError;
  }
  assert.fail("Expected RegistryError to be thrown");
}

function expectSingleFinding(fn: () => unknown): RegistryFinding {
  const err = expectRegistryError(fn);
  assert.strictEqual(err.findings.length, 1);
  return err.findings[0]!;
}

describe("source/registry (pure layer composition, stamping, and validation)", () => {
  describe("kernel facts, browser projection, and merge-patch semantics", () => {
    it("exports valid kernel constants and selector idioms", () => {
      assert.isAbove(KERNEL_PROTOCOL, 0);
      assert.isTrue(isElementName("lf-options"));
      assert.isTrue(isElementName("lf-merge-film"));
      assert.isFalse(isElementName("LF-options"));
      assert.isFalse(isElementName("lf_options"));
      assert.isFalse(isElementName(".lf-lede"));
      assert.isTrue(new RegExp(`^${WIDGET_NAME}$`).test("lf-a1"));

      const idioms = leafIdioms();
      assert.isDefined(idioms[".lf-lede"]);
      for (const [selector, entry] of Object.entries(idioms)) {
        assert.isString(entry["description"], selector);
        assert.isString(entry["example"], selector);
        for (const key of Object.keys(entry)) {
          assert.include(["description", "example", "instructions"], key);
        }
      }
    });

    it("browserRegistry keeps browser facts and strips agent words without dropping attribute schemas named description", () => {
      const whole = makeBaseLayer();
      whole["$layer"] = { identity: "one", packages: [] };
      whole["lf-local"] = {
        ...makeElementDeclaration("lf-local"),
        instructions: "Agent instructions.",
        example: "<lf-local></lf-local>",
        attributes: {
          properties: {
            description: { type: "string", description: "What it shows." },
          },
          required: ["description"],
        },
      };

      const served = browserRegistry(whole);
      for (const fact of [
        "$decisions",
        "$languages",
        "$layer",
        "$modules",
        "$reactions",
        "$states",
      ]) {
        assert.isDefined(served[fact]);
      }
      assert.isUndefined(served["$events"]);
      assert.isUndefined(served["$data"]);
      assert.isUndefined(served["$keys"]);

      const local = served["lf-local"] as RegistryObject;
      assert.isUndefined(local["description"]);
      assert.isUndefined(local["instructions"]);
      assert.isUndefined(local["example"]);
      assert.deepStrictEqual(local["attributes"], {
        properties: { description: { type: "string" } },
        required: ["description"],
      });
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
          protocol: 9999,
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

    it("composes page declarations and widget implementations independently without mutating inputs", () => {
      const layer = makeBaseLayer();
      const pkgWidget = makeElementDeclaration("lf-local", { upgrade: true });
      (
        (pkgWidget["attributes"] as RegistryObject)["properties"] as RegistryObject
      )["package-only"] = { type: "string" };
      layer["lf-local"] = pkgWidget;

      const pageWidget = makeElementDeclaration("lf-local", { upgrade: true });
      (
        (pageWidget["attributes"] as RegistryObject)["properties"] as RegistryObject
      )["page-only"] = { type: "string" };
      const declarations: RegistryObject = {
        "lf-local": pageWidget,
        "lf-page-only": makeElementDeclaration("lf-page-only", { upgrade: true }),
        $languages: { paths: { leaf: "javascript", py: null } },
      };

      const layerBefore = structuredClone(layer);
      const pageBefore = structuredClone(declarations);
      const widgetPaths = [
        ...DEFAULT_WIDGET_MODULES,
        "widgets/lf-local.js",
        "page/widgets/lf-page-only.js",
        "page/widgets/lf-tabs.js",
      ];

      const composed = composePageRegistry(layer, declarations, widgetPaths);

      const localProps = (
        (composed.registry["lf-local"] as RegistryObject)["attributes"] as RegistryObject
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
      assert.deepStrictEqual(layer, layerBefore);
      assert.deepStrictEqual(declarations, pageBefore);
    });
  });

  describe("defaults completion and composition stamps", () => {
    it("stamps $decisions across layer and page declarations in either order", () => {
      const layer = makeBaseLayer();
      assert.deepStrictEqual(layer["$decisions"], {
        "lf-suggestion": {
          verb: "decide",
          retires: { accept: ["lf-old"], reject: ["lf-new"] },
        },
      });

      const member = structuredClone(layer["lf-old"]) as RegistryObject;
      member["retired-when"] = "reject";
      const composed = composePageRegistry(
        layer,
        { "lf-gone": member },
        DEFAULT_WIDGET_MODULES,
      );
      assert.deepStrictEqual(
        (composed.registry["$decisions"] as RegistryObject)["lf-suggestion"],
        {
          verb: "decide",
          retires: { accept: ["lf-old"], reject: ["lf-new", "lf-gone"] },
        },
      );

      for (const order of [
        ["lf-moved", "lf-struck"],
        ["lf-struck", "lf-moved"],
      ] as const) {
        const outcome: Record<string, string> = {
          "lf-moved": "accept",
          "lf-struck": "reject",
        };
        const reg = makeBaseLayer();
        for (const tag of order) {
          const added = structuredClone(reg["lf-old"]) as RegistryObject;
          added["retired-when"] = outcome[tag];
          mergeLayerDeclarations(reg, { [tag]: added });
        }
        validateRegistry(reg, "two layers");
        stampComposition(reg);
        assert.deepStrictEqual(
          ((reg["$decisions"] as RegistryObject)["lf-suggestion"] as RegistryObject)[
            "retires"
          ],
          {
            accept: ["lf-old", "lf-moved"],
            reject: ["lf-new", "lf-struck"],
          },
        );
      }
    });

    it("stamps $tones enum onto boolean and object tone schemas", () => {
      const layer = makeBaseLayer();
      const tones = (layer["$tones"] as RegistryObject)["names"] as ReadonlyArray<string>;

      for (const [schema, expected] of [
        [true, { enum: tones }],
        [false, false],
      ] as const) {
        const decl = makeElementDeclaration("lf-local");
        ((decl["attributes"] as RegistryObject)["properties"] as RegistryObject)[
          "tone"
        ] = schema;
        const composed = composePageRegistry(
          layer,
          { "lf-local": decl },
          DEFAULT_WIDGET_MODULES,
        ).registry;
        const toneProp = (
          (composed["lf-local"] as RegistryObject)["attributes"] as RegistryObject
        )["properties"] as RegistryObject;
        assert.deepStrictEqual(toneProp["tone"], expected);
      }
    });

    it("stamps $states, retractions (restated/overruled), goals, and lookup grammars", () => {
      const layer = makeBaseLayer();
      const named = makeElementDeclaration("lf-named", { upgrade: true });
      const props = (named["attributes"] as RegistryObject)["properties"] as RegistryObject;
      props["about"] = { type: "string" };
      props["source"] = { type: "string" };
      props["shape"] = { type: "string" };
      props["reading"] = { type: "string" };
      props["restated"] = false;
      named["refers"] = { about: {} };
      named["inputs"] = { feed: { contract: "text-document", source: "source" } };
      named["awaits"] = { value: "submit" };
      named["verbs"] = {
        submit: {
          unit: "widget",
          contract: { field: "values", attribute: "shape" },
          detail: {
            properties: { values: { type: "object" } },
            required: ["values"],
          },
        },
        measure: {
          unit: "widget",
          writer: "agent",
          record: { kind: "value", attr: "reading" },
        },
      };

      const composed = composePageRegistry(
        layer,
        { "lf-named": named },
        [...DEFAULT_WIDGET_MODULES, "page/widgets/lf-named.js"],
      ).registry;

      const composedNamed = composed["lf-named"] as RegistryObject;
      const stampedProps = (composedNamed["attributes"] as RegistryObject)[
        "properties"
      ] as Record<string, RegistryObject>;

      // id is stamped first with ELEMENT_ID grammar
      assert.strictEqual(Object.keys(stampedProps)[0], "id");
      assert.deepStrictEqual(stampedProps["id"], {
        type: "string",
        pattern: `^${ELEMENT_ID}$`,
      });
      assert.strictEqual(stampedProps["about"]?.["pattern"], undefined);
      assert.strictEqual(stampedProps["source"]?.["pattern"], `^${DATA_SOURCE_NAME}$`);
      assert.strictEqual(stampedProps["shape"]?.["pattern"], `^${DATA_CONTRACT_NAME}$`);
      // Retractions and goal attribute stamped
      assert.deepStrictEqual(stampedProps["restated"], { type: "boolean" });
      assert.deepStrictEqual(stampedProps["overruled"], { type: "boolean" });
      assert.deepStrictEqual(stampedProps["goal"], { type: "string" });

      // Member-unit widget (lf-board) receives neither restated nor overruled
      const boardProps = (
        (composed["lf-board"] as RegistryObject)["attributes"] as RegistryObject
      )["properties"] as RegistryObject;
      assert.isFalse("restated" in boardProps);
      assert.isFalse("overruled" in boardProps);

      // $states carries both user and agent verbs
      const states = (composed["$states"] as RegistryObject)["lf-named"] as RegistryObject;
      assert.strictEqual((states["submit"] as RegistryObject)["writer"], "user");
      assert.strictEqual((states["measure"] as RegistryObject)["writer"], "agent");
    });

    it("closes omitted attributes and verb detail schemas and preserves explicit additionalProperties: true", () => {
      const layer = makeBaseLayer();
      const named = { properties: { tone: { type: "string" } } };
      const written = { type: "object", ...named, additionalProperties: false };

      const composed = composePageRegistry(
        layer,
        {
          "lf-unsaid": { description: "A block.", attributes: named },
          "lf-typed": { description: "A block.", attributes: { type: "object", ...named } },
          "lf-written": { description: "A block.", attributes: written },
          "lf-open": {
            description: "A block.",
            attributes: { ...named, additionalProperties: true },
          },
          "lf-bare": { description: "A block." },
        },
        DEFAULT_WIDGET_MODULES,
      ).registry;

      for (const tag of ["lf-unsaid", "lf-typed"]) {
        assert.deepStrictEqual(
          (composed[tag] as RegistryObject)["attributes"],
          (composed["lf-written"] as RegistryObject)["attributes"],
        );
        assert.deepStrictEqual(
          Object.keys((composed[tag] as RegistryObject)["attributes"] as RegistryObject),
          Object.keys(written),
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
      assert.deepStrictEqual(
        Object.keys(bareAttrs["properties"] as RegistryObject),
        ["id"],
      );
    });
  });

  describe("validation refusals and multi-unit finding gathering", () => {
    it("refuses malformed registry JSON, non-object declarations, and $layer overrides", () => {
      assert.strictEqual(
        expectSingleFinding(() => parseRegistryDeclarations("{broken", "p/r.json")).code,
        "registry-json",
      );
      assert.strictEqual(
        expectSingleFinding(() => parseRegistryDeclarations("[]", "p/r.json")).code,
        "registry-json",
      );
      const nonObj = expectSingleFinding(() =>
        parseRegistryDeclarations('{"lf-local": null}', "p/r.json"),
      );
      assert.strictEqual(nonObj.code, "declaration-not-object");
      assert.deepStrictEqual(nonObj.values["names"], ["lf-local"]);
      assert.strictEqual(nonObj.values["registry"], "p/r.json");

      const pageLayer = expectSingleFinding(() =>
        composePageRegistry(
          makeBaseLayer(),
          { $layer: { packages: [] } },
          DEFAULT_WIDGET_MODULES,
          { source: "page/registry.json" },
        ),
      );
      assert.strictEqual(pageLayer.code, "page-layer");
      assert.include(formatFindingRefusal(pageLayer), "$layer belongs to the selected layer");
    });

    it("enforces module presence even when reusing an already-validated composition", () => {
      const layer = makeBaseLayer();
      const declarations = { "lf-local": makeStatefulDeclaration() };

      const held = composePageRegistry(layer, declarations, [
        ...DEFAULT_WIDGET_MODULES,
        "page/widgets/lf-local.js",
      ]);
      assert.strictEqual(
        (held.registry[MODULES] as Record<string, string>)["lf-local"],
        "page/widgets/lf-local.js",
      );

      const finding = expectSingleFinding(() =>
        composePageRegistry(layer, declarations, DEFAULT_WIDGET_MODULES, {
          validated: [layer, declarations],
        }),
      );
      assert.strictEqual(finding.code, "needs-module");
      assert.strictEqual(finding.at, "<lf-local>");

      // validateModules directly catches missing module too
      const reg = structuredClone(held.registry);
      delete (reg[MODULES] as Record<string, string>)["lf-local"];
      assert.strictEqual(
        expectSingleFinding(() => validateModules(reg, "direct")).code,
        "needs-module",
      );
    });

    it("refuses unknown idioms, restated Leaf idioms, missing/bad layer facts, and invalid contract schemas/refs", () => {
      // Idioms
      for (const selector of [".hazard", ".lf-lede"]) {
        const reg = makeBaseLayer();
        reg[selector] = {
          description: "Custom idiom.",
          example: '<aside class="x">hi</aside>',
        };
        const f = expectSingleFinding(() =>
          validateLayerDeclarations(reg, "registry.json"),
        );
        const restates = selector in leafIdioms();
        assert.strictEqual(f.code, "layer-idiom");
        assert.strictEqual(f.values["selector"], selector);
        assert.strictEqual(f.values["restates"], restates);
        assert.strictEqual(
          formatFindingSaid(f).includes("one of Leaf's idioms"),
          restates,
        );
      }

      // Missing layer facts reported independently
      const missingFacts = makeBaseLayer();
      delete missingFacts["$languages"];
      delete missingFacts["$tones"];
      const missingErr = expectRegistryError(() =>
        checkLayerFacts(missingFacts, "kernel"),
      );
      assert.strictEqual(missingErr.findings.length, 2);
      assert.include(String(missingErr.findings[0]!.values["reason"]), "$languages");
      assert.include(String(missingErr.findings[1]!.values["reason"]), "$tones");

      // Contract with records: null is valid; bad contract name / bad emoji rejected
      const okNull = makeBaseLayer();
      ((okNull["$data"] as RegistryObject)["contracts"] as RegistryObject)["builds"] = {
        description: "Build facts.",
        schema: {},
        records: null,
      };
      checkLayerFacts(okNull, "kernel");

      const badDataAndReaction = makeBaseLayer();
      badDataAndReaction["$data"] = {
        contracts: { "a\n": { description: "x", schema: {} } },
      };
      badDataAndReaction["$reactions"] = { emoji: ["not-an-emoji"] };
      const multiErr = expectRegistryError(() =>
        checkLayerFacts(badDataAndReaction, "kernel"),
      );
      assert.strictEqual(multiErr.findings.length, 2);
      assert.strictEqual(multiErr.findings[0]!.code, "layer-facts");
      assert.strictEqual(multiErr.findings[1]!.code, "layer-facts");

      // Invalid $events when schema
      const badWhen = makeBaseLayer();
      ((badWhen["$events"] as RegistryObject)["handling"] as RegistryObject)["comment"] = [
        { text: "Reply.", when: { type: 5 } },
      ];
      assert.strictEqual(
        expectSingleFinding(() => validateLayerDeclarations(badWhen, "r.json")).code,
        "invalid-when",
      );

      // Invalid $data contract schema & unresolved $ref
      const badContract = makeBaseLayer();
      ((badContract["$data"] as RegistryObject)["contracts"] as RegistryObject)["bad"] = {
        description: "Bad.",
        schema: { type: 3 },
      };
      assert.strictEqual(
        expectSingleFinding(() => validateLayerDeclarations(badContract, "r.json")).code,
        "contract-schema",
      );

      const badRef = makeBaseLayer();
      ((badRef["$data"] as RegistryObject)["contracts"] as RegistryObject)["ext"] = {
        description: "External ref.",
        schema: { $ref: "https://schemas.example/build.json" },
      };
      const refFinding = expectSingleFinding(() =>
        validateLayerDeclarations(badRef, "r.json"),
      );
      assert.strictEqual(refFinding.code, "contract-reference");
      assert.strictEqual(
        refFinding.values["reference"],
        "https://schemas.example/build.json",
      );
    });

    it("refuses disallowed formats, non-ECMAScript regexes, open verb details, and invalid widget relations", () => {
      // Disallowed format in attributes & verb detail
      const badFmt = makeBaseLayer();
      const optionProps = (
        (badFmt["lf-option"] as RegistryObject)["attributes"] as RegistryObject
      )["properties"] as RegistryObject;
      (optionProps["label"] as RegistryObject)["format"] = "hostname";
      const attrFmt = expectSingleFinding(() =>
        validateWidgetSchemas(elementDeclarations(badFmt), "r.json"),
      );
      assert.strictEqual(attrFmt.code, "attributes-schema");
      assert.strictEqual(attrFmt.at, "<lf-option>");
      assert.strictEqual(attrFmt.values["keyword"], "format");

      // Non-ECMAScript Python regex in pattern
      const badRegex = makeBaseLayer();
      (
        (
          (badRegex["lf-option"] as RegistryObject)["attributes"] as RegistryObject
        )["properties"] as RegistryObject
      )["label"] = { type: "string", pattern: "^(?P<id>[a-z]+)$" };
      const regexFinding = expectSingleFinding(() =>
        validateWidgetSchemas(elementDeclarations(badRegex), "r.json"),
      );
      assert.strictEqual(regexFinding.code, "attributes-schema");
      assert.strictEqual(regexFinding.values["keyword"], "format");

      // Open verb detail schema
      const openDetail = makeBaseLayer();
      (
        (
          ((openDetail["lf-suggestion"] as RegistryObject)["verbs"] as RegistryObject)[
            "decide"
          ] as RegistryObject
        )["detail"] as RegistryObject
      )["additionalProperties"] = true;
      const openFinding = expectSingleFinding(() =>
        validateRegistry(openDetail, "r.json"),
      );
      assert.strictEqual(openFinding.code, "invalid-declaration");
      assert.strictEqual(openFinding.at, "<lf-suggestion>");
      assert.strictEqual(openFinding.values["keyword"], "const");
      assert.deepStrictEqual(openFinding.values["path"], [
        "verbs",
        "decide",
        "detail",
        "additionalProperties",
      ]);

      // Invalid `bound` reports exact JSON path in finding message
      const badBound = makeBaseLayer();
      (badBound["lf-activity"] as RegistryObject)["bound"] = "top";
      const boundFinding = expectSingleFinding(() =>
        validateRegistry(badBound, "r.json"),
      );
      assert.include(formatFindingSaid(boundFinding), "at `bound`");

      // Retired-when without owners -> dependentRequired; unknown outcome -> retired-when
      const missingOwners = makeBaseLayer();
      delete (missingOwners["lf-old"] as RegistryObject)["owners"];
      assert.strictEqual(
        expectSingleFinding(() => validateRegistry(missingOwners, "r.json")).values[
          "keyword"
        ],
        "dependentRequired",
      );

      const badOutcome = makeBaseLayer();
      (badOutcome["lf-old"] as RegistryObject)["retired-when"] = "approve";
      const outcomeFinding = expectSingleFinding(() =>
        validateRegistry(badOutcome, "r.json"),
      );
      assert.strictEqual(outcomeFinding.code, "retired-when");
      assert.strictEqual(outcomeFinding.values["owner"], "lf-suggestion");

      // Predicates: undeclared attr & schema mismatch (boolean presence admitted)
      const badPred = makeBaseLayer();
      (badPred["lf-options"] as RegistryObject)["exhibit"] = {
        when: { id: ["not:valid"] },
      };
      const predFinding = expectSingleFinding(() => validateRegistry(badPred, "r.json"));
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
      const multiFound = expectRegistryError(() => validateRegistry(multi, "r.json"));
      assert.deepStrictEqual(
        multiFound.findings.map((f) => [f.code, f.at]),
        [
          ["undeclared-attributes", "<lf-beta>"],
          ["reading-role-attr", "<lf-eps>"],
          ["needs-module", "<lf-delta>"],
        ],
      );

      // Picture with visual prefixes needs no module
      const visualOnly = composePageRegistry(
        makeBaseLayer(),
        { "lf-bare": { description: "x", visual: { prefixes: ["cell:"] } } },
        DEFAULT_WIDGET_MODULES,
      );
      assert.isDefined(visualOnly.registry["lf-bare"]);

      // data-input conflicts (inputs, words, state)
      const twoValueInputs = makeBaseLayer();
      const textDocInputs = (twoValueInputs["lf-text-document"] as RegistryObject)[
        "inputs"
      ] as RegistryObject;
      textDocInputs["notes"] = {
        ...(textDocInputs["document"] as RegistryObject),
        source: "notes-source",
      };
      assert.strictEqual(
        expectSingleFinding(() =>
          validateWidgetSchemas(elementDeclarations(twoValueInputs), "r.json"),
        ).values["reason"],
        "inputs",
      );

      const mdInput = makeBaseLayer();
      (mdInput["lf-draft"] as RegistryObject)["inputs"] = {
        text: { contract: "text-document", source: "source", property: "value" },
      };
      assert.strictEqual(
        expectSingleFinding(() =>
          validateWidgetSchemas(elementDeclarations(mdInput), "r.json"),
        ).values["reason"],
        "words",
      );

      // Boolean label schema on pane refused beside a layer idiom fault
      const paneAndIdiom = makeBaseLayer();
      (
        (
          (paneAndIdiom["lf-pane"] as RegistryObject)["attributes"] as RegistryObject
        )["properties"] as RegistryObject
      )["label"] = true;
      paneAndIdiom[".callout"] = { description: "A callout." };
      const bothErr = expectRegistryError(() => validateRegistry(paneAndIdiom, "r.json"));
      assert.deepStrictEqual(
        bothErr.findings.map((f) => [f.code, f.at]),
        [
          ["layer-idiom", ""],
          ["reading-role-attr", "<lf-pane>"],
        ],
      );

      // Finding JSON serialization omits text when requested (Refused.json contract)
      const sample = registryFinding("no-layer", undefined, "", { page: "/tmp/p" });
      assert.isDefined(findingToJson(sample).text);
      assert.isUndefined(findingToJson(sample, { text: false }).text);
    });
  });

  describe("detailSchema, stateDefinition identity, and eventClauses", () => {
    it("enforces non-empty custom unit while keeping #/properties/... refs and body/contract schemas", () => {
      const spec: RegistryObject = {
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
      const schema = detailSchema({}, spec);
      assert.isNull(schemaError(schema, { item: "a", also: "b" }));
      assert.isNotNull(schemaError(schema, { item: "" }));
      // Does not mutate caller's spec
      assert.deepStrictEqual(
        ((spec["detail"] as RegistryObject)["properties"] as RegistryObject)["item"],
        { type: "string" },
      );

      const bodySchema = detailSchema({}, { record: { kind: "body" } });
      assert.isNull(schemaError(bodySchema, { value: "" }));
      assert.isNotNull(schemaError(bodySchema, {}));

      // Instance contract binding
      const layer = makeBaseLayer();
      ((layer["$data"] as RegistryObject)["contracts"] as RegistryObject)["my-form"] = {
        description: "Form.",
        schema: {
          type: "object",
          properties: { count: { type: "integer" } },
          required: ["count"],
        },
      };
      const boundSpec: RegistryObject = {
        unit: "widget",
        contract: { field: "values", attribute: "shape" },
        detail: {
          type: "object",
          properties: { values: { type: "object" } },
          required: ["values"],
          additionalProperties: false,
        },
      };
      const boundSchema = detailSchema({}, boundSpec, {
        attrs: { shape: "my-form" },
        registry: layer,
      });
      assert.isNull(schemaError(boundSchema, { values: { count: 3 } }));
      assert.isNotNull(schemaError(boundSchema, { values: { count: "three" } }));

      const unknownContractSchema = detailSchema({}, boundSpec, {
        attrs: { shape: "no-such-contract" },
        registry: layer,
      });
      assert.isNotNull(schemaError(unknownContractSchema, { values: { count: 3 } }));
    });

    it("matches every case in tests/state_definition_cases.json", () => {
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
          sameStateDefinition(before, after),
          testCase.same,
          `case ${testCase.id}`,
        );
      }
    });

    it("evaluates kernel $events.handling and $events.answering clauses via Draft 2020-12", () => {
      const layer = makeBaseLayer();
      const commentClauses = eventClauses(
        { kind: "comment", thread: { title: null }, answer: { kind: "reply" } },
        layer,
      );
      assert.isAbove(commentClauses.length, 0);
      assert.isTrue(
        commentClauses.some((c) => String(c["text"]).includes("leaf thread reply")),
      );

      const emojiClauses = eventClauses(
        { kind: "comment", emoji: "👍", answer: { kind: "reply" } },
        layer,
      );
      assert.isTrue(
        emojiClauses.some((c) => String(c["text"]).includes("emoji")),
      );
      assert.isFalse(
        commentClauses.some((c) => String(c["text"]).includes("emoji")),
      );
    });
  });
});
