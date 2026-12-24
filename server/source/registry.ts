/**
 * Pure layer registry contract, merging, completion, validation, and stamping
 * (`src/leaf/source/registry/{contract,kernel,layer,page,state,validation,widgets}.py`).
 *
 * Pure synchronous TypeScript backed by `@cfworker/json-schema@4.2.0`
 * (`server/source/schema.ts`), with zero filesystem I/O and zero `node:*` imports.
 * Composition follows one strict order: merge raw declarations -> resolve
 * `$modules` -> complete defaults -> validate declaration structure -> stamp
 * derived attribute constraints (`stampWords`, `stampGrammars`) -> validate
 * cross-declaration relations -> derive states, decisions, retractions, and
 * goals.
 */
import { Equal, Predicate } from "effect";
import browserRegistryJson from "../../browser/registry.json";
import defaultKernelRegistry from "../../browser/runtime/kernel-registry.json";
import {
  RefusedError,
  type StructuredFinding,
  formatFindingText,
  formatQuoted,
} from "../platform/refusals";
import {
  checkSchema,
  dereferenceSchema,
  type JsonSchema,
  type JsonSchemaObject,
  type JsonSchemaValidator,
  jsonValidator,
  leafResources,
  mapSubschemas,
  SchemaError,
  schemaReading,
  unresolvedSchemaReference,
  withLeafResources,
} from "./schema";

export type RegistryObject = Record<string, unknown>;

export interface PageRegistry {
  readonly registry: RegistryObject;
  readonly declarations: RegistryObject;
}

// --- Kernel facts & shared vocabulary constants ---

export const KERNEL_PROTOCOL: number = defaultKernelRegistry.$events.protocol;
export const HTML_NAME: string = defaultKernelRegistry.$names.html;
export const WIDGET_NAME: string = defaultKernelRegistry.$names.widget;
export const ELEMENT_ID = "[A-Za-z0-9][A-Za-z0-9_-]*";
export const DATA_SOURCE_NAME = HTML_NAME;
export const DATA_CONTRACT_NAME = "[a-z0-9][a-z0-9-]*(?:/[a-z0-9][a-z0-9-]*)*";
export const RANK = "[0-9a-z]*[1-9a-z]";
export const NAME_ATTRIBUTE = "label";
export const GOAL_ATTRIBUTE = "goal";

export const MODULES = "$modules";
export const INPUT_BINDINGS = ["source", "reference"] as const;
const LAYER_OWNED_EVENTS = ["handling", "answering"] as const;
const LAYER_OWNED_EVENTS_SET: ReadonlySet<string> = new Set(LAYER_OWNED_EVENTS);
const KERNEL_FACTS: ReadonlySet<string> = new Set([
  "$passages",
  "$names",
  "$marks",
  "$authored",
]);
const DECLARED_WORDS = [["tone", "$tones"]] as const;
const RETRACTIONS: Readonly<Record<string, string>> = {
  user: "restated",
  agent: "overruled",
};
const ID_REQUIRING_KEYS = [
  "verbs",
  "awaits",
  "views",
  "reading-role",
  "visual",
] as const;

const WIDGET_NAME_RE = new RegExp(`^${WIDGET_NAME}$`);
const IDENTITY_SCHEMA: JsonSchemaObject = { type: "string", minLength: 1 };

const KERNEL_MARKS: ReadonlyArray<string> = Object.keys(
  defaultKernelRegistry.$marks,
).filter((key) => key !== "description");

const LEAF_IDIOMS: Readonly<Record<string, RegistryObject>> = Object.fromEntries(
  Object.entries(browserRegistryJson as RegistryObject).filter(
    ([name, entry]) =>
      !name.startsWith("$") && !WIDGET_NAME_RE.test(name) && Predicate.isObject(entry),
  ) as ReadonlyArray<readonly [string, RegistryObject]>,
);

/** Fresh deep clone of the kernel registry (`browser/runtime/kernel-registry.json`). */
export const kernelMarks = (): Readonly<
  Record<string, Readonly<Record<string, unknown>>>
> =>
  (
    defaultKernelRegistry as unknown as {
      readonly $marks: Record<string, Record<string, unknown>>;
    }
  ).$marks;

export const kernelRegistry = (): RegistryObject =>
  structuredClone(defaultKernelRegistry) as RegistryObject;

/** Leaf's fixed selector idioms from `browser/registry.json`. */
export const leafIdioms = (): Readonly<Record<string, RegistryObject>> => LEAF_IDIOMS;

// --- Fixed kernel facts (`src/leaf/source/registry/kernel.py`) ---

export const kernelEventKinds = (): Readonly<Record<string, RegistryObject>> =>
  defaultKernelRegistry.$events.kinds as unknown as Readonly<
    Record<string, RegistryObject>
  >;

export const kernelEventOwnership = (): {
  readonly derived: ReadonlyArray<string>;
  readonly browser_discard: ReadonlyArray<string>;
} => defaultKernelRegistry.$events.ownership;

const KINDS_BY_FLAG: ReadonlyMap<string, ReadonlySet<string>> = (() => {
  const map = new Map<string, Set<string>>();
  for (const [kind, contract] of Object.entries(kernelEventKinds())) {
    for (const [key, value] of Object.entries(contract)) {
      if (value === true) {
        let set = map.get(key);
        if (set === undefined) {
          set = new Set();
          map.set(key, set);
        }
        set.add(kind);
      }
    }
  }
  return map;
})();

const EMPTY_STRING_SET: ReadonlySet<string> = new Set();

export const kindsDeclaring = (flag: string): ReadonlySet<string> =>
  KINDS_BY_FLAG.get(flag) ?? EMPTY_STRING_SET;

const VERB_WRITERS: Readonly<Record<string, "user" | "agent">> = Object.fromEntries(
  Object.entries(kernelEventKinds())
    .filter(([, contract]) => Predicate.isString(contract["verb_writer"]))
    .map(([kind, contract]) => [kind, contract["verb_writer"] as "user" | "agent"]),
);

export const verbWriters = (): Readonly<Record<string, "user" | "agent">> =>
  VERB_WRITERS;

// --- Typed shapes for declarations admitted by DECLARATION_SCHEMA ---

export interface RecordSpec {
  readonly kind: "attribute" | "position" | "body" | "value";
  readonly attr?: string;
  readonly within?: string;
}

interface VerbDetailSpec {
  readonly type: "object";
  readonly properties?: Record<string, unknown>;
  readonly required?: ReadonlyArray<string>;
  readonly additionalProperties: false;
}

export interface VerbSpec {
  readonly unit: string;
  readonly detail?: VerbDetailSpec;
  readonly record?: RecordSpec;
  readonly writer?: "agent";
  readonly attention?: true;
  readonly unsent?: true;
  readonly decides?: true;
  readonly withdraws?: string;
  readonly contract?: { readonly field: string; readonly attribute: string };
  readonly text?: true;
  readonly words?: true;
}

interface AwaitsSpec {
  readonly when?: Record<string, ReadonlyArray<string | boolean>>;
  readonly value: string;
  readonly all?: string;
}

interface InputSpec {
  readonly contract: string;
  readonly source?: string;
  readonly reference?: string;
  readonly property?: string;
}

interface AttributesSchema extends JsonSchemaObject {
  properties?: Record<string, unknown>;
  required?: ReadonlyArray<string>;
}

interface ElementDeclaration extends RegistryObject {
  readonly description: string;
  readonly attributes: AttributesSchema;
  readonly content: "markup" | "members" | "data" | "markdown" | "empty";
  readonly verbs?: Record<string, VerbSpec>;
  readonly awaits?: AwaitsSpec;
  readonly "retired-when"?: string;
  readonly owners?: ReadonlyArray<string>;
  readonly refers?: Record<string, Record<string, never>>;
  readonly "reading-role"?: "pane" | "group";
  readonly verbatim?: true;
  readonly shadow?: true;
  readonly inputs?: Record<string, InputSpec>;
}

// --- Declaration and layer-fact JSON Schemas (compiled once at load) ---

const ATTRIBUTE_NAME_SCHEMA: JsonSchemaObject = {
  type: "string",
  pattern: `^${HTML_NAME}$`,
};

const AWAITING_CONDITION_SCHEMA: JsonSchemaObject = {
  type: "object",
  minProperties: 1,
  propertyNames: { pattern: `^${HTML_NAME}$` },
  additionalProperties: {
    type: "array",
    items: { type: ["string", "boolean"] },
    minItems: 1,
  },
};

const WHEN_FORM_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: { when: AWAITING_CONDITION_SCHEMA },
  required: ["when"],
  additionalProperties: false,
};

const conditional = (schema: JsonSchemaObject): JsonSchemaObject => ({
  oneOf: [schema, WHEN_FORM_SCHEMA],
});

const DECLARATION_VALIDATOR: JsonSchemaValidator = jsonValidator({
  type: "object",
  $defs: { "leaf:verb": leafResources()["leaf:verb"]! },
  properties: {
    description: { type: "string", pattern: "\\S" },
    attributes: {
      type: "object",
      properties: {
        properties: { type: "object" },
        required: { type: "array", items: { type: "string" } },
        additionalProperties: {},
      },
    },
    content: { enum: ["markup", "members", "data", "markdown", "empty"] },
    verbs: {
      type: "object",
      minProperties: 1,
      propertyNames: { pattern: `^${HTML_NAME}$` },
      additionalProperties: { $ref: "leaf:verb" },
    },
    awaits: {
      type: "object",
      properties: {
        when: AWAITING_CONDITION_SCHEMA,
        submits: { const: true },
        value: ATTRIBUTE_NAME_SCHEMA,
        all: ATTRIBUTE_NAME_SCHEMA,
        receipt: { const: true },
      },
      required: ["value"],
      additionalProperties: false,
    },
    "retired-when": ATTRIBUTE_NAME_SCHEMA,
    exhibit: conditional({ const: true }),
    owners: {
      type: "array",
      items: { type: "string", pattern: `^${WIDGET_NAME}$` },
      minItems: 1,
    },
    refers: {
      type: "object",
      minProperties: 1,
      propertyNames: { pattern: `^${HTML_NAME}$` },
      additionalProperties: { type: "object", additionalProperties: false },
    },
    "reading-role": { enum: ["pane", "group"] },
    verbatim: { const: true },
    shadow: { const: true },
    inline: { const: true },
    visual: {
      oneOf: [
        { const: "whole" },
        {
          type: "object",
          properties: {
            prefixes: {
              type: "array",
              items: { type: "string", pattern: "^\\S+$" },
              minItems: 1,
              uniqueItems: true,
            },
          },
          required: ["prefixes"],
          additionalProperties: false,
        },
      ],
    },
    views: {
      type: "object",
      properties: { members: { type: "string", minLength: 1 } },
      required: ["members"],
      additionalProperties: false,
    },
    space: { enum: ["content", "wide", "available"] },
    bound: { enum: ["start", "end"] },
    flow: conditional({ const: true }),
    inputs: {
      type: "object",
      minProperties: 1,
      propertyNames: { pattern: `^${HTML_NAME}$` },
      additionalProperties: {
        type: "object",
        properties: {
          contract: { type: "string", pattern: `^${DATA_CONTRACT_NAME}$` },
          source: ATTRIBUTE_NAME_SCHEMA,
          reference: ATTRIBUTE_NAME_SCHEMA,
          property: {
            type: "string",
            pattern: "^[a-z][A-Za-z0-9]*$",
            not: { const: "state" },
          },
        },
        required: ["contract"],
        anyOf: [{ required: ["source"] }, { required: ["reference"] }],
        additionalProperties: false,
      },
    },
    outputs: {
      type: "object",
      minProperties: 1,
      propertyNames: { pattern: "^[a-z][A-Za-z0-9]*$" },
      additionalProperties: {
        type: "object",
        properties: {
          contract: { type: "string", pattern: `^${DATA_CONTRACT_NAME}$` },
        },
        required: ["contract"],
        additionalProperties: false,
      },
    },
    example: { type: "string", pattern: "\\S" },
    instructions: { type: "string", pattern: "\\S" },
  },
  required: ["description", "attributes"],
  dependentRequired: { "retired-when": ["owners"] },
  additionalProperties: false,
});

const NONEMPTY_STRING: JsonSchemaObject = { type: "string", minLength: 1 };
const UNIQUE_NAMES: JsonSchemaObject = {
  type: "array",
  items: { type: "string" },
  uniqueItems: true,
};
const CLAUSES_SCHEMA: JsonSchemaObject = {
  type: "array",
  minItems: 1,
  items: {
    type: "object",
    properties: { text: { type: "string", pattern: "\\S" }, when: {} },
    required: ["text"],
    additionalProperties: false,
  },
};

const LAYER_FACT_VALIDATORS: ReadonlyArray<JsonSchemaValidator> = (
  [
    [
      "$events",
      {
        type: "object",
        properties: {
          kinds: { type: "object" },
          handling: { type: "object", additionalProperties: CLAUSES_SCHEMA },
          answering: { type: "object", additionalProperties: CLAUSES_SCHEMA },
        },
        required: ["kinds", "handling", "answering"],
      },
    ],
    [
      "$languages",
      {
        type: "object",
        properties: {
          names: UNIQUE_NAMES,
          paths: { type: "object", additionalProperties: { type: "string" } },
        },
        required: ["names", "paths"],
      },
    ],
    [
      "$tones",
      {
        type: "object",
        properties: { names: UNIQUE_NAMES },
        required: ["names"],
      },
    ],
    [
      "$data",
      {
        type: "object",
        properties: {
          description: NONEMPTY_STRING,
          contracts: {
            type: "object",
            propertyNames: { pattern: `^(?:${DATA_CONTRACT_NAME})$` },
            additionalProperties: {
              type: "object",
              properties: {
                description: NONEMPTY_STRING,
                schema: { type: "object" },
                instructions: {
                  type: "object",
                  propertyNames: { pattern: `^${HTML_NAME}$` },
                  additionalProperties: { type: "string", pattern: "\\S" },
                },
                records: {
                  type: ["object", "null"],
                  properties: { items: NONEMPTY_STRING, key: NONEMPTY_STRING },
                  required: ["items", "key"],
                  additionalProperties: false,
                },
                resources: { type: "array", items: NONEMPTY_STRING },
              },
              required: ["description", "schema"],
              additionalProperties: false,
            },
          },
        },
        required: ["description", "contracts"],
        additionalProperties: false,
      },
    ],
    [
      "$reactions",
      {
        type: "object",
        properties: {
          emoji: {
            type: "array",
            items: { $ref: "leaf:event/comment#/properties/emoji" },
            uniqueItems: true,
          },
        },
        required: ["emoji"],
      },
    ],
  ] as const
).map(([fact, schema]) => {
  const base: JsonSchemaObject = { properties: { [fact]: schema }, required: [fact] };
  return jsonValidator(fact === "$reactions" ? withLeafResources(base) : base);
});

// --- Structured findings & RegistryError ---

const GUARANTEES = {
  declared: "each widget's declaration means one thing to every part of Leaf",
  selected: "the page draws with the packages it selected",
  shows: "the user sees what the agent wrote",
  readAsWritten: "the user's recorded decisions are read as they were written",
} as const;

const quotePy = formatQuoted;

const formatJsonPath = (path: ReadonlyArray<string | number>): string => {
  let out = "";
  for (const step of path) {
    out += typeof step === "number" ? `[${step}]` : `.${step}`;
  }
  return out.startsWith(".") ? out.slice(1) : out || "registry";
};

interface FindingTemplate {
  readonly keeps: string;
  readonly say: (at: string, v: Readonly<Record<string, unknown>>) => string;
}

const declaredTemplate = (
  words: (v: Readonly<Record<string, unknown>>) => string,
  keeps: string = GUARANTEES.declared,
): FindingTemplate => ({
  keeps,
  say: (at, v) => {
    const body = at.length > 0 ? `${at} ${words(v)}` : words(v);
    return Predicate.isString(v["registry"]) ? `${v["registry"]}: ${body}` : body;
  },
});

const FINDING_TEMPLATES = {
  "registry-json": declaredTemplate(
    (v) => `must be a JSON object: ${String(v["error"])}`,
  ),
  "declaration-not-object": declaredTemplate(
    (v) => `registry declarations must be objects: ${JSON.stringify(v["names"])}`,
  ),
  "page-layer": declaredTemplate(
    () => "$layer belongs to the selected layer",
    GUARANTEES.selected,
  ),
  "layer-unavailable": {
    keeps: GUARANTEES.selected,
    say: (_at, v) =>
      `this Leaf cannot compose the page's layer: ${String(v["error"])}; repair the` +
      " package at its source, then select the page's packages again with `leaf" +
      " page init --package`, or run `leaf package install` for one selected by" +
      " name. Where the source is gone, the page's versions so far still need a" +
      " package of that name: make a directory whose registry.json is `{}`, or" +
      " declares each element that page/registry.json names from the package",
  },
  "foreign-layer": {
    keeps: GUARANTEES.readAsWritten,
    say: (_at, v) =>
      `${String(v["page"])} was initialized by a Leaf at page protocol ${String(v["recorded"])},` +
      ` and this Leaf (${String(v["leaf"])}) speaks protocol ${String(v["protocol"])},` +
      ` so it cannot serve the page or write its log. Update the page's Leaf runtime` +
      ` with \`leaf page init ${String(v["page"])}\`.`,
  },
  "newer-layer": {
    keeps: GUARANTEES.readAsWritten,
    say: (_at, v) =>
      `${String(v["page"])} was initialized by a Leaf newer than this one (${String(v["leaf"])},` +
      ` at page protocol ${String(v["protocol"])}), so this Leaf can neither serve nor` +
      " write the page. Use a newer Leaf; in Claude Code, /reload-plugins loads" +
      " the installed copy.",
  },
  "layer-facts": declaredTemplate(
    (v) =>
      `${formatJsonPath(v["path"] as ReadonlyArray<string | number>)}: ${String(v["reason"])}`,
  ),
  "invalid-when": declaredTemplate(
    (v) =>
      `$events.${String(v["key"])}.${String(v["kind"])} clause \`when\` is not a valid JSON` +
      ` Schema: ${String(v["reason"])}`,
  ),
  "layer-idiom": declaredTemplate((v) =>
    v["restates"] === true
      ? `${quotePy(String(v["selector"]))} is one of Leaf's idioms, which only Leaf declares: leave it out of this registry`
      : `${quotePy(String(v["selector"]))} names no widget (\`lf-\` and lowercase words), and only Leaf declares a selector idiom: describe a package's own classes in its \`instructions/author.md\``,
  ),
  "contract-schema": declaredTemplate(
    (v) =>
      `$data contract ${quotePy(String(v["contract"]))} has an invalid JSON Schema: ${String(v["reason"])}`,
  ),
  "contract-reference": declaredTemplate(
    (v) =>
      `$data contract ${quotePy(String(v["contract"]))} schema reference ${quotePy(String(v["reference"]))}` +
      " does not resolve within the package; data contracts must be self-contained",
  ),
  "invalid-declaration": declaredTemplate((v) => {
    const path = v["path"] as ReadonlyArray<string | number> | undefined;
    const loc =
      path !== undefined && path.length > 0 ? ` at \`${formatJsonPath(path)}\`` : "";
    return `is not a valid declaration ($keys)${loc}: ${String(v["reason"])}`;
  }),
  "attributes-schema": declaredTemplate(
    (v) => `attributes are not a valid JSON Schema: ${String(v["reason"])}`,
  ),
  "data-input": declaredTemplate((v) => {
    const reasons: Readonly<Record<string, string>> = {
      inputs:
        "its body is the text of its `value` input when the markup binds none, so content: data takes at most one `value` input",
      words: "content: markdown takes no `value` input, since its body is its words",
      state:
        "its body is the text of its `value` input when the markup binds none, so content: data takes no `value` input with a body record, whose body is its state",
    };
    return reasons[String(v["reason"])] ?? String(v["reason"]);
  }),
  "unnamed-module": declaredTemplate(
    (v) =>
      `no declared tag has the name of ${(v["modules"] as ReadonlyArray<string>).join(", ")};` +
      " a page widget's module is page/widgets/<tag>.js, and a helper module stands elsewhere under page/",
    GUARANTEES.shows,
  ),
  "needs-module": declaredTemplate(
    (v) =>
      `declares ${(v["keys"] as ReadonlyArray<string>).join(", ")}, which a module provides, and has none at ${String(v["module"])}`,
  ),
  "undeclared-attributes": declaredTemplate(
    (v) =>
      `\`${String(v["key"])}\` names undeclared attributes ${JSON.stringify(v["names"])}`,
  ),
  "reading-role-attr": declaredTemplate(
    (v) =>
      `\`reading-role\` ${String(v["role"])} instances require a string ${String(v["attr"])}`,
  ),
  "predicate-schema": declaredTemplate(
    (v) =>
      `\`${String(v["key"])}\` tests \`${String(v["attr"])}\` at ${JSON.stringify(v["value"])},` +
      ` which its own schema does not admit: ${String(v["reason"])}`,
  ),
  "binding-written": declaredTemplate(
    (v) =>
      `\`inputs\` binding attributes are authored, but ${JSON.stringify(v["attrs"])} are written by value records`,
  ),
  "awaits-value": declaredTemplate(
    () => "`awaits` value must name a user-written verb (`verbs`)",
  ),
  "awaits-blanket": declaredTemplate(
    (v) =>
      `\`awaits\` blanket answer \`${String(v["outcome"])}\` is not an outcome of a deciding verb that answers its question`,
  ),
  "verb-detail-schema": declaredTemplate(
    (v) =>
      `verb \`${String(v["verb"])}\` (\`verbs\`) has an invalid detail schema: ${String(v["reason"])}`,
  ),
  "shared-slot": declaredTemplate((v) => {
    const verbs = v["verbs"] as ReadonlyArray<string>;
    const attrPart = Predicate.isString(v["attr"]) ? ` \`${v["attr"]}\`` : "";
    return (
      `\`verbs\` \`${verbs[0]}\` and \`${verbs[1]}\` claim the same physical record slot` +
      ` (unit \`${String(v["unit"])}\`, ${String(v["kind"])}${attrPart}); distinct verbs must record independently`
    );
  }),
  "unit-undeclared": declaredTemplate(
    (v) =>
      `verb \`${String(v["verb"])}\` (\`verbs\`) must declare and require its fold unit \`${String(v["unit"])}\` in detail`,
  ),
  "unit-type": declaredTemplate(
    (v) =>
      `verb \`${String(v["verb"])}\` (\`verbs\`) fold unit \`${String(v["unit"])}\` must be a string`,
  ),
  "record-unit": declaredTemplate(
    (v) =>
      `verb \`${String(v["verb"])}\` (\`verbs\`) names a \`unit\` its \`${String(v["kind"])}\` record` +
      ` already decides (${quotePy(String(v["unit"]))}); leave \`unit\` out`,
  ),
  "attribute-content": declaredTemplate(
    (v) =>
      `verb \`${String(v["verb"])}\` (\`verbs\`) uses \`record.kind: "attribute"\`, which` +
      ` records an array of member ids carrying \`${String(v["attr"])}\`, on an` +
      ` element whose \`content\` is \`${String(v["content"])}\`; omit \`kind\` (use` +
      ` \`{"attr": "${String(v["attr"])}"}\`) to record a scalar attribute on the element itself`,
  ),
  "body-content": declaredTemplate(
    (v) =>
      `verb \`${String(v["verb"])}\` (\`verbs\`) records its body, so content must be` +
      " data or markdown; projection states text rather than a prose subtree",
  ),
  "record-type": declaredTemplate(
    (v) =>
      `verb \`${String(v["verb"])}\` (\`verbs\`) record attribute \`${String(v["attr"])}\` must be` +
      " declared a string or string enum; HTML attributes cannot restore another JSON type",
  ),
  "deciding-verbs": declaredTemplate(
    (v) =>
      `\`verbs\` ${JSON.stringify(v["verbs"])} all declare \`decides: true\`; only one verb may decide which members retire`,
  ),
  "deciding-verb": declaredTemplate(
    (v) =>
      `verb \`${String(v["verb"])}\` (\`verbs\`) declares \`decides: true\`:` +
      " the deciding verb folds by widget, is written by the user," +
      " and requires `outcome` as a string enum",
  ),
  "verb-contract": declaredTemplate(
    (v) =>
      `verb \`${String(v["verb"])}\` (\`verbs\`) binds detail field \`${String(v["field"])}\` to` +
      ` attribute \`${String(v["attribute"])}\`: the field must be declared and the attribute declared a string`,
  ),
  "withdraws-outcome": declaredTemplate(
    (v) =>
      `verb \`${String(v["verb"])}\` (\`verbs\`) declares \`withdraws: ${String(v["outcome"])}\`,` +
      " which is not a value of its `outcome` field",
  ),
  "retired-when": declaredTemplate(
    (v) =>
      `\`retired-when\` \`${String(v["outcome"])}\` is invalid: <${String(v["owner"])}>` +
      " declares no deciding verb (`verbs`) with that outcome",
  ),
} satisfies Record<string, FindingTemplate>;

export type RegistryFindingCode = keyof typeof FINDING_TEMPLATES;

export interface RegistryFinding extends StructuredFinding {
  readonly code: RegistryFindingCode;
  readonly severity: "error";
  readonly refuses: true;
  readonly keeps: string;
}

export const formatFindingRefusal = (finding: RegistryFinding): string => finding.text;

export const registryFinding = (
  code: RegistryFindingCode,
  registry?: string,
  tag = "",
  values: Record<string, unknown> = {},
): RegistryFinding => {
  const allValues = registry !== undefined ? { ...values, registry } : { ...values };
  const at = tag.length > 0 ? `<${tag}>` : "";
  const template = FINDING_TEMPLATES[code];
  const said = template.say(at, allValues);
  return {
    code,
    severity: "error",
    refuses: true,
    ...(at.length > 0 ? { at } : {}),
    ...(Object.keys(allValues).length > 0 ? { values: allValues } : {}),
    said,
    keeps: template.keeps,
    text: formatFindingText(said, template.keeps),
  };
};

export class RegistryError extends Error {
  readonly findings: ReadonlyArray<RegistryFinding>;

  constructor(findings: ReadonlyArray<RegistryFinding>) {
    super(findings.map(formatFindingRefusal).join("\n"));
    this.name = "RegistryError";
    this.findings = findings;
  }

  toRefusedError(): RefusedError {
    return new RefusedError({
      reason: this.message,
      findings: this.findings,
    });
  }
}

export const registryError = (
  code: RegistryFindingCode,
  registry?: string,
  tag = "",
  values: Record<string, unknown> = {},
): RegistryError => new RegistryError([registryFinding(code, registry, tag, values)]);

const gatherFindings = (
  units: ReadonlyArray<() => void>,
): ReadonlyArray<RegistryFinding> => {
  const found: Array<RegistryFinding> = [];
  for (const run of units) {
    try {
      run();
    } catch (error) {
      if (error instanceof RegistryError) {
        found.push(...error.findings);
      } else {
        throw error;
      }
    }
  }
  return found;
};

// --- Element, declaration, and merge helpers ---

/** Whether a vocabulary key names one Leaf custom element (`lf-…`). */
export const isElementName = (name: string): boolean => WIDGET_NAME_RE.test(name);

/** All element declarations from one registry's authored vocabulary. */
export const elementDeclarations = (
  registry: RegistryObject,
): Record<string, RegistryObject> => {
  const result: Record<string, RegistryObject> = {};
  for (const [name, entry] of Object.entries(registry)) {
    if (isElementName(name)) {
      result[name] = entry as RegistryObject;
    }
  }
  return result;
};

/** Parse raw JSON text of a `registry.json` file into top-level object declarations. */
export const parseRegistryDeclarations = (
  text: string,
  source: string,
): RegistryObject => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw registryError("registry-json", source, "", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  if (!Predicate.isObject(parsed)) {
    throw registryError("registry-json", source, "", { error: "not an object" });
  }
  const nonObjects = Object.entries(parsed)
    .filter(([, entry]) => !Predicate.isObject(entry))
    .map(([name]) => name);
  if (nonObjects.length > 0) {
    throw registryError("declaration-not-object", source, "", { names: nonObjects });
  }
  return parsed as RegistryObject;
};

/**
 * Fold one package's or page's top-level registry declarations into `merged`.
 *
 * Non-`$` entries replace whole. `$` entries merge member-by-member (JSON merge-patch
 * for nested maps, removing `null` keys), except `KERNEL_FACTS` (ignored) and `$events`
 * (only `handling` and `answering` merge).
 */
export const mergeLayerDeclarations = (
  merged: RegistryObject,
  declarations: RegistryObject,
): void => {
  for (const [name, rawEntry] of Object.entries(declarations)) {
    const earlier = merged[name];
    if (
      !(
        name.startsWith("$") &&
        Predicate.isObject(earlier) &&
        Predicate.isObject(rawEntry)
      )
    ) {
      merged[name] = rawEntry;
      continue;
    }
    if (KERNEL_FACTS.has(name)) {
      continue;
    }
    const entry: RegistryObject =
      name === "$events"
        ? Object.fromEntries(
            Object.entries(rawEntry).filter(([key]) => LAYER_OWNED_EVENTS_SET.has(key)),
          )
        : rawEntry;
    const combined: RegistryObject = { ...earlier, ...entry };
    for (const [key, value] of Object.entries(entry)) {
      const prev = earlier[key];
      if (Predicate.isObject(value) && Predicate.isObject(prev)) {
        const patched: RegistryObject = {};
        for (const [k, v] of Object.entries({ ...prev, ...value })) {
          if (v !== null) {
            patched[k] = v;
          }
        }
        combined[key] = patched;
      }
    }
    const cleaned: RegistryObject = {};
    for (const [k, v] of Object.entries(combined)) {
      if (v !== null) {
        cleaned[k] = v;
      }
    }
    merged[name] = cleaned;
  }
};

/** Resolve `$modules`: each declared element whose `<tag>.js` stands in `available`. */
export const modulePaths = (
  registry: RegistryObject,
  available: ReadonlySet<string>,
  directories: ReadonlyArray<string>,
): Record<string, string> => {
  const resolved: Record<string, string> = {};
  for (const tag of Object.keys(registry)) {
    if (!isElementName(tag)) {
      continue;
    }
    for (const directory of directories) {
      const candidate = `${directory}/${tag}.js`;
      if (available.has(candidate)) {
        resolved[tag] = candidate;
        break;
      }
    }
  }
  return resolved;
};

const closedByDefault = (schema: RegistryObject): RegistryObject => {
  const closed: RegistryObject = { type: "object", ...schema };
  if (!Object.hasOwn(closed, "additionalProperties")) {
    closed["additionalProperties"] = false;
  }
  return closed;
};

const recordUnit = (record: unknown): string =>
  Predicate.isObject(record) && record["kind"] === "position" ? "unit" : "widget";

const requiresElementId = (entry: RegistryObject): boolean =>
  ID_REQUIRING_KEYS.some(
    (key) =>
      Object.hasOwn(entry, key) && entry[key] !== undefined && entry[key] !== null,
  );

/**
 * Write omitted declaration defaults into a merged vocabulary in place so every
 * reader sees complete entries before validation and stamping.
 */
export const completeDeclarations = (registry: RegistryObject): RegistryObject => {
  for (const entry of Object.values(elementDeclarations(registry))) {
    if (!Predicate.isObject(entry)) {
      continue;
    }
    if (!Object.hasOwn(entry, "attributes")) {
      entry["attributes"] = {};
    }
    const rawAttributes = entry["attributes"];
    if (Predicate.isObject(rawAttributes)) {
      let attributes: RegistryObject = rawAttributes;
      if (requiresElementId(entry)) {
        const required = attributes["required"];
        if (required === undefined || required === null) {
          attributes = { ...attributes, required: ["id"] };
        } else if (Array.isArray(required) && !required.includes("id")) {
          attributes = { ...attributes, required: ["id", ...required] };
        }
      }
      entry["attributes"] = closedByDefault(attributes);
    }
    if (!Object.hasOwn(entry, "content")) {
      entry["content"] = "markup";
    }
    const verbs = entry["verbs"];
    if (Predicate.isObject(verbs)) {
      for (const [verb, spec] of Object.entries(verbs)) {
        if (!Predicate.isObject(spec)) {
          continue;
        }
        if (Predicate.isObject(spec["detail"])) {
          spec["detail"] = closedByDefault(spec["detail"]);
        }
        if (Predicate.isObject(spec["record"])) {
          spec["record"] = { kind: "value", ...spec["record"] };
        }
        verbs[verb] = { unit: recordUnit(spec["record"]), ...spec };
      }
    }
    const inputs = entry["inputs"];
    if (Predicate.isObject(inputs)) {
      for (const spec of Object.values(inputs)) {
        if (!Predicate.isObject(spec)) {
          continue;
        }
        for (const key of INPUT_BINDINGS) {
          const attribute = spec[key];
          if (!Predicate.isString(attribute)) {
            continue;
          }
          const entryAttrs = entry["attributes"];
          if (Predicate.isObject(entryAttrs)) {
            if (!Object.hasOwn(entryAttrs, "properties")) {
              entryAttrs["properties"] = {};
            }
            const props = entryAttrs["properties"];
            if (Predicate.isObject(props) && !Object.hasOwn(props, attribute)) {
              props[attribute] = { type: "string" };
            }
          }
          if (key === "reference") {
            if (!Object.hasOwn(entry, "refers")) {
              entry["refers"] = {};
            }
            const refers = entry["refers"];
            if (Predicate.isObject(refers) && !Object.hasOwn(refers, attribute)) {
              refers[attribute] = {};
            }
          }
        }
      }
    }
  }
  return registry;
};

// --- State definitions & decisions ---

export const bodyIsData = (entry: Readonly<Record<string, unknown>>): boolean =>
  entry["content"] === "data" || entry["content"] === "markdown";

export const verbWriter = (spec: { readonly writer?: unknown }): "user" | "agent" =>
  spec.writer === "agent" ? "agent" : "user";

export const stateSpecs = (
  entry: Readonly<Record<string, unknown>>,
  writer?: "user" | "agent",
): Array<readonly [string, VerbSpec]> => {
  const verbs = entry["verbs"];
  if (!Predicate.isObject(verbs)) {
    return [];
  }
  return Object.entries(verbs)
    .filter(
      ([, spec]) =>
        Predicate.isObject(spec) &&
        (writer === undefined || verbWriter(spec) === writer),
    )
    .map(([verb, spec]) => [verb, spec as unknown as VerbSpec] as const);
};

export const recorded = (spec: Readonly<Record<string, unknown>>): RecordSpec | null =>
  Predicate.isObject(spec["record"]) ? (spec["record"] as unknown as RecordSpec) : null;

export const decides = (spec: Readonly<Record<string, unknown>>): boolean =>
  spec["decides"] === true;

const decidingVerbs = (entry: Readonly<Record<string, unknown>>): Array<string> =>
  stateSpecs(entry)
    .filter(([, spec]) => spec.decides === true)
    .map(([verb]) => verb);

export const decidingVerb = (entry: Readonly<Record<string, unknown>>): string | null =>
  decidingVerbs(entry)[0] ?? null;

const decidingOutcomes = (entry: Readonly<Record<string, unknown>>): Array<string> => {
  const verb = decidingVerb(entry);
  if (verb === null) {
    return [];
  }
  const verbs = entry["verbs"] as Record<string, VerbSpec> | undefined;
  const outcomeSchema = verbs?.[verb]?.detail?.properties?.["outcome"];
  return Predicate.isObject(outcomeSchema) && Array.isArray(outcomeSchema["enum"])
    ? [...(outcomeSchema["enum"] as ReadonlyArray<string>)]
    : [];
};

export const withdrawingOutcome = (
  entry: Readonly<Record<string, unknown>>,
): string | null => {
  const verb = decidingVerb(entry);
  if (verb === null) {
    return null;
  }
  const verbs = entry["verbs"] as Record<string, VerbSpec> | undefined;
  return verbs?.[verb]?.withdraws ?? null;
};

export const eventSpec = (
  entry: Readonly<Record<string, unknown>>,
  event: Readonly<Record<string, unknown>>,
): VerbSpec | null => {
  const verbs = entry["verbs"];
  const verb = event["verb"];
  const kind = event["kind"];
  if (
    !Predicate.isObject(verbs) ||
    !Predicate.isString(verb) ||
    !Predicate.isString(kind)
  ) {
    return null;
  }
  const spec = verbs[verb];
  if (!Predicate.isObject(spec) || verbWriter(spec) !== VERB_WRITERS[kind]) {
    return null;
  }
  return spec as unknown as VerbSpec;
};

/** Same fold destination and construction, independent of `detail` payload domain. */
export const sameStateOperation = (
  recordedValue: unknown,
  current: unknown,
): boolean => {
  if (!Predicate.isObject(recordedValue) || !Predicate.isObject(current)) {
    return false;
  }
  for (const [key, value] of Object.entries(current)) {
    if (key === "detail") continue;
    if (!Object.hasOwn(recordedValue, key)) return false;
    if (!Equal.equals(recordedValue[key], value)) return false;
  }
  return true;
};

/** Derive the event payload schema for a widget verb (recorded effect or custom detail). */
export const detailSchema = (
  entry: Readonly<Record<string, unknown>>,
  spec: Readonly<Record<string, unknown>>,
  options?: {
    readonly attrs?: Readonly<Record<string, string>> | undefined;
    readonly registry?: RegistryObject | undefined;
  },
): JsonSchemaObject => {
  const record = spec["record"] as RecordSpec | undefined;
  if (record === undefined) {
    const detail = spec["detail"] as VerbDetailSpec;
    const unit = spec["unit"] as string;
    const properties: RegistryObject = { ...(detail.properties ?? {}) };
    if (unit !== "widget") {
      const declared = properties[unit] as RegistryObject;
      const prevMin = Predicate.isNumber(declared["minLength"])
        ? declared["minLength"]
        : 0;
      properties[unit] = { ...declared, minLength: Math.max(prevMin, 1) };
    }
    const binding = spec["contract"] as
      | { readonly field: string; readonly attribute: string }
      | undefined;
    const contractName =
      binding !== undefined && options?.attrs !== undefined
        ? options.attrs[binding.attribute]
        : undefined;
    if (
      binding !== undefined &&
      contractName !== undefined &&
      contractName.length > 0
    ) {
      const dataSection = options?.registry?.["$data"];
      const contracts =
        Predicate.isObject(dataSection) && Predicate.isObject(dataSection["contracts"])
          ? (dataSection["contracts"] as Record<string, unknown>)
          : {};
      const contract = contracts[contractName];
      const selected: JsonSchema =
        Predicate.isObject(contract) && Predicate.isObject(contract["schema"])
          ? { $id: `leaf:contract/${contractName}`, ...contract["schema"] }
          : false;
      properties[binding.field] = {
        allOf: [properties[binding.field], selected],
      };
    }
    return { ...detail, properties };
  }

  let valueSchema: unknown;
  if (record.kind === "value") {
    valueSchema = (entry["attributes"] as AttributesSchema).properties?.[record.attr!];
  } else if (record.kind === "attribute") {
    valueSchema = { type: "array", items: IDENTITY_SCHEMA, uniqueItems: true };
  } else if (record.kind === "body") {
    valueSchema = { type: "string" };
  } else {
    valueSchema = IDENTITY_SCHEMA;
  }

  const properties: RegistryObject = { value: valueSchema };
  if (record.kind === "position") {
    properties["unit"] = IDENTITY_SCHEMA;
    properties["rank"] = { type: "string", pattern: `^(?:${RANK})$` };
  }
  if (spec["text"] === true) {
    properties["text"] = { type: "string", minLength: 1 };
  }
  const required = Object.keys(properties);
  if (spec["words"] === true) {
    properties["words"] = {
      type: "array",
      items: { type: "string", minLength: 1 },
      uniqueItems: true,
    };
  }
  return {
    type: "object",
    properties,
    required,
    additionalProperties: false,
  };
};

const SCHEMA_ANNOTATIONS: ReadonlySet<string> = new Set([
  "title",
  "description",
  "$comment",
  "default",
  "examples",
  "deprecated",
  "readOnly",
  "writeOnly",
]);

const semanticSchema = (schema: unknown): unknown =>
  mapSubschemas(schema, (node) => {
    const cleaned: JsonSchemaObject = {};
    for (const [key, value] of Object.entries(node)) {
      if (!SCHEMA_ANNOTATIONS.has(key)) {
        cleaned[key] = value;
      }
    }
    return cleaned;
  });

/** The admitted semantic definition and payload domain of one widget verb. */
export const stateDefinition = (
  origin: string,
  entry: Readonly<Record<string, unknown>>,
  spec: Readonly<Record<string, unknown>>,
  options?: {
    readonly attrs?: Readonly<Record<string, string>> | undefined;
    readonly registry?: RegistryObject | undefined;
  },
): RegistryObject =>
  structuredClone({
    origin,
    unit: spec["unit"],
    record: Predicate.isObject(spec["record"]) ? spec["record"] : null,
    creates: null,
    decides: spec["decides"] === true,
    detail: semanticSchema(detailSchema(entry, spec, options)),
  }) as RegistryObject;

export interface VisualParts {
  readonly prefixes: ReadonlyArray<string>;
  readonly has: (part: string) => boolean;
}

/** The visual-part ids one authored Leaf element admits (`contract.visual_parts`). */
export const visualParts = (
  record: Readonly<{ readonly tag?: string | undefined }>,
  registry: RegistryObject,
): VisualParts => {
  const entry =
    record.tag !== undefined && Predicate.isObject(registry[record.tag])
      ? (registry[record.tag] as RegistryObject)
      : {};
  const visual = entry["visual"];
  const prefixes =
    Predicate.isObject(visual) && Array.isArray(visual["prefixes"])
      ? (visual["prefixes"] as ReadonlyArray<string>)
      : [];
  return {
    prefixes,
    has: (part: string) => {
      const trimmed = part.trim();
      if (trimmed !== part || part.length === 0 || /\s/.test(part)) {
        return false;
      }
      return prefixes.some((prefix) => part.startsWith(prefix) && part !== prefix);
    },
  };
};

// --- Composition stamps (run strictly AFTER validation) ---

const stampDecisions = (registry: RegistryObject): void => {
  const slots: Record<string, Record<string, Array<string>>> = {};
  for (const [tag, entry] of Object.entries(elementDeclarations(registry))) {
    const decl = entry as ElementDeclaration;
    if (decl["retired-when"] === undefined || decl.owners === undefined) {
      continue;
    }
    for (const owner of decl.owners) {
      const ownerSlots = (slots[owner] ??= {});
      const list = (ownerSlots[decl["retired-when"]] ??= []);
      list.push(tag);
    }
  }
  const decisions: RegistryObject = {};
  for (const [tag, entry] of Object.entries(elementDeclarations(registry))) {
    const verb = decidingVerbs(entry as ElementDeclaration)[0];
    if (verb !== undefined) {
      decisions[tag] = { verb, retires: slots[tag] ?? {} };
    }
  }
  registry["$decisions"] = decisions;
};

const stampStates = (registry: RegistryObject): void => {
  const states: RegistryObject = {};
  for (const [tag, entry] of Object.entries(elementDeclarations(registry))) {
    const decl = entry as ElementDeclaration;
    if (decl.verbs === undefined) {
      continue;
    }
    const byVerb: RegistryObject = {};
    for (const [verb, spec] of stateSpecs(decl)) {
      byVerb[verb] = {
        writer: verbWriter(spec),
        definition: stateDefinition(tag, decl, spec as unknown as RegistryObject),
      };
    }
    states[tag] = byVerb;
  }
  registry["$states"] = states;
};

const stampWords = (registry: RegistryObject): void => {
  for (const [attr, fact] of DECLARED_WORDS) {
    const factEntry = registry[fact];
    if (!Predicate.isObject(factEntry) || !Array.isArray(factEntry["names"])) {
      continue;
    }
    const names = factEntry["names"] as ReadonlyArray<string>;
    for (const entry of Object.values(elementDeclarations(registry))) {
      const properties = (entry as ElementDeclaration).attributes.properties;
      if (properties === undefined || !Object.hasOwn(properties, attr)) {
        continue;
      }
      if (properties[attr] === true) {
        properties[attr] = {};
      }
      if (Predicate.isObject(properties[attr])) {
        properties[attr]["enum"] = [...names];
      }
    }
  }
};

const namedAttributes = (
  decl: ElementDeclaration,
): Array<readonly [string, string]> => {
  const found: Array<readonly [string, string]> = [["id", ELEMENT_ID]];
  if (decl.inputs !== undefined) {
    for (const spec of Object.values(decl.inputs)) {
      if (spec.source !== undefined) {
        found.push([spec.source, DATA_SOURCE_NAME]);
      }
    }
  }
  for (const [, spec] of stateSpecs(decl)) {
    if (spec.contract !== undefined) {
      found.push([spec.contract.attribute, DATA_CONTRACT_NAME]);
    }
  }
  return found;
};

const stampGrammars = (registry: RegistryObject): void => {
  for (const entry of Object.values(elementDeclarations(registry))) {
    const decl = entry as ElementDeclaration;
    const existing = decl.attributes.properties ?? {};
    const properties: Record<string, unknown> = { id: { type: "string" } };
    for (const [attr, schema] of Object.entries(existing)) {
      if (attr !== "id") {
        properties[attr] = schema;
      }
    }
    decl.attributes.properties = properties;
    for (const [attr, grammar] of namedAttributes(decl)) {
      if (properties[attr] === true) {
        properties[attr] = {};
      }
      if (Predicate.isObject(properties[attr])) {
        properties[attr]["pattern"] = `^${grammar}$`;
      }
    }
  }
};

const stampRetractions = (registry: RegistryObject): void => {
  for (const entry of Object.values(elementDeclarations(registry))) {
    const decl = entry as ElementDeclaration;
    for (const [, spec] of stateSpecs(decl)) {
      if (spec.unit === "widget") {
        decl.attributes.properties ??= {};
        decl.attributes.properties[RETRACTIONS[verbWriter(spec)]!] = {
          type: "boolean",
        };
      }
    }
  }
};

const stampGoals = (registry: RegistryObject): void => {
  for (const entry of Object.values(elementDeclarations(registry))) {
    const decl = entry as ElementDeclaration;
    if (decl.awaits !== undefined) {
      decl.attributes.properties ??= {};
      decl.attributes.properties[GOAL_ATTRIBUTE] = { type: "string" };
    }
  }
};

const stampAttributeConstraints = (registry: RegistryObject): void => {
  stampWords(registry);
  stampGrammars(registry);
};

const stampDerivedStates = (registry: RegistryObject): void => {
  stampDecisions(registry);
  stampStates(registry);
  stampRetractions(registry);
  stampGoals(registry);
};

/** Write composition-derived constraints and states into a validated vocabulary in place. */
export const stampComposition = (registry: RegistryObject): RegistryObject => {
  stampAttributeConstraints(registry);
  stampDerivedStates(registry);
  return registry;
};

// --- Validation ---

export const upgraded = (registry: RegistryObject, tag: string): boolean => {
  const modules = registry[MODULES];
  return Predicate.isObject(modules) && Object.hasOwn(modules, tag);
};

const requireModule = (
  tag: string,
  decl: ElementDeclaration,
  registry: RegistryObject,
  source: string,
): void => {
  const needsModule: Array<string> = [];
  if (decl.verbs !== undefined) needsModule.push("verbs");
  if (decl.verbatim === true) needsModule.push("verbatim");
  if (decl.shadow === true) needsModule.push("shadow");
  if (
    decl.inputs !== undefined &&
    Object.values(decl.inputs).some((spec) => spec.property !== undefined)
  ) {
    needsModule.push("inputs");
  }
  if (
    needsModule.length > 0 &&
    Object.hasOwn(registry, MODULES) &&
    !upgraded(registry, tag)
  ) {
    throw registryError("needs-module", source, tag, {
      keys: needsModule,
      module: `widgets/${tag}.js`,
    });
  }
};

const declaresString = (fieldSchema: unknown): boolean => {
  if (!Predicate.isObject(fieldSchema)) {
    return false;
  }
  const declared = fieldSchema["type"];
  if (Predicate.isString(declared)) {
    return declared === "string";
  }
  if (Array.isArray(declared)) {
    const allowed = new Set(declared);
    return allowed.size === 1 && allowed.has("string");
  }
  return false;
};

const factCondition = (
  rule: unknown,
): Record<string, ReadonlyArray<string | boolean>> | undefined => {
  if (!Predicate.isObject(rule)) {
    return undefined;
  }
  const keys = Object.keys(rule);
  return keys.length === 1 && keys[0] === "when" && Predicate.isObject(rule["when"])
    ? (rule["when"] as Record<string, ReadonlyArray<string | boolean>>)
    : undefined;
};

/** Whether every attribute in `when` matches one of its allowed values (booleans test presence). */
export const matchesWhen = (
  attrs: Readonly<Record<string, string>>,
  when: Readonly<Record<string, ReadonlyArray<string | boolean>>> | undefined | null,
): boolean => {
  if (when === undefined || when === null) {
    return true;
  }
  for (const [attr, values] of Object.entries(when)) {
    const matched = values.some((value) =>
      typeof value === "boolean"
        ? Object.hasOwn(attrs, attr) === value
        : attrs[attr] === value,
    );
    if (!matched) {
      return false;
    }
  }
  return true;
};

/** A declared fact as it holds for one occurrence, given its authored attributes. */
const holdsFor = (attrs: Readonly<Record<string, string>>, rule: unknown): unknown => {
  const when = factCondition(rule);
  return when === undefined ? rule : matchesWhen(attrs, when);
};

/** Whether an occurrence's authored override of `key` means nothing on its element (`contract.authored_inert`). */
export const authoredInert = (
  key: string,
  declaration: Readonly<Record<string, unknown>>,
  attrs: Readonly<Record<string, string>>,
  content: boolean,
): "flow" | "content" | null => {
  if (key === "space" && Boolean(holdsFor(attrs, declaration["flow"]))) {
    return "flow";
  }
  return content ? null : "content";
};

/** Owner tag -> outcome -> member tags retired by that outcome (`contract.retirement_slots`). */
export const retirementSlots = (
  registry: RegistryObject,
): Record<string, Record<string, Array<string>>> => {
  const slots: Record<string, Record<string, Array<string>>> = {};
  for (const [tag, entry] of Object.entries(registry)) {
    if (!isElementName(tag) || !Predicate.isObject(entry)) continue;
    const outcome = entry["retired-when"];
    if (!Predicate.isString(outcome) || outcome.length === 0) continue;
    const owners = Array.isArray(entry["owners"])
      ? (entry["owners"] as ReadonlyArray<string>)
      : [];
    for (const owner of owners) {
      const byOutcome = (slots[owner] ??= {});
      (byOutcome[outcome] ??= []).push(tag);
    }
  }
  return slots;
};

/** Whether this occurrence quotes its descendants (`contract.exhibits`). */
export const exhibits = (
  attrs: Readonly<Record<string, string>>,
  entry: Readonly<Record<string, unknown>> | undefined,
): boolean => Boolean(holdsFor(attrs, entry?.["exhibit"]));

const isTypedAttr = (
  properties: Record<string, unknown>,
  attr: string,
  kind: string,
): boolean => {
  const schema = properties[attr];
  return Predicate.isObject(schema) && schema["type"] === kind;
};

const checkSchemaOrRefuse = (
  schema: unknown,
  code: RegistryFindingCode,
  source: string,
  tag = "",
  extra: Record<string, unknown> = {},
): void => {
  try {
    checkSchema(schema);
  } catch (error) {
    if (error instanceof SchemaError) {
      throw registryError(code, source, tag, { ...extra, ...schemaReading(error) });
    }
    throw error;
  }
};

/** Check each required layer fact (`$events`, `$languages`, `$tones`, `$data`, `$reactions`). */
export const checkLayerFacts = (registry: RegistryObject, source: string): void => {
  const findings: Array<RegistryFinding> = [];
  for (const reader of LAYER_FACT_VALIDATORS) {
    const error = reader(registry);
    if (error !== null) {
      findings.push(
        registryFinding("layer-facts", source, "", { ...schemaReading(error) }),
      );
    }
  }
  if (findings.length > 0) {
    throw new RegistryError(findings);
  }
};

/** Validate `$events` clause schemas, selector idioms, and `$data.contracts` schemas/refs. */
export const validateLayerDeclarations = (
  registry: RegistryObject,
  source: string,
): void => {
  const events = registry["$events"] as RegistryObject;
  const contracts = (registry["$data"] as RegistryObject)["contracts"] as Record<
    string,
    RegistryObject
  >;
  const units: Array<() => void> = [];

  for (const key of LAYER_OWNED_EVENTS) {
    const byKind = events[key] as Record<string, ReadonlyArray<RegistryObject>>;
    for (const [kind, clauses] of Object.entries(byKind)) {
      units.push(() => {
        for (const clause of clauses) {
          if (Object.hasOwn(clause, "when")) {
            checkSchemaOrRefuse(clause["when"], "invalid-when", source, "", {
              key,
              kind,
            });
          }
        }
      });
    }
  }

  for (const [selector, entry] of Object.entries(registry)) {
    if (selector.startsWith("$") || isElementName(selector)) {
      continue;
    }
    units.push(() => {
      const canonical = LEAF_IDIOMS[selector];
      if (canonical === undefined || !Equal.equals(canonical, entry)) {
        throw registryError("layer-idiom", source, "", {
          selector,
          restates: canonical !== undefined,
        });
      }
    });
  }

  for (const [contract, declaration] of Object.entries(contracts)) {
    units.push(() => {
      const schema = declaration["schema"];
      checkSchemaOrRefuse(schema, "contract-schema", source, "", { contract });
      const unresolved = unresolvedSchemaReference(schema as JsonSchema);
      if (unresolved !== null) {
        throw registryError("contract-reference", source, "", {
          contract,
          reference: unresolved,
        });
      }
    });
  }

  const findings = gatherFindings(units);
  if (findings.length > 0) {
    throw new RegistryError(findings);
  }
};

const validateWidgetSchema = (
  tag: string,
  entry: RegistryObject,
  source: string,
): void => {
  const declError = DECLARATION_VALIDATOR(entry);
  if (declError !== null) {
    throw registryError("invalid-declaration", source, tag, {
      ...schemaReading(declError),
    });
  }
  const decl = entry as ElementDeclaration;
  checkSchemaOrRefuse(decl.attributes, "attributes-schema", source, tag);

  const valueInputs = Object.values(decl.inputs ?? {}).filter(
    (spec) => spec.property === "value",
  );
  if (bodyIsData(decl) && valueInputs.length > 0) {
    if (decl.content === "markdown") {
      throw registryError("data-input", source, tag, { reason: "words" });
    }
    if (valueInputs.length > 1) {
      throw registryError("data-input", source, tag, { reason: "inputs" });
    }
    if (stateSpecs(decl).some(([, spec]) => spec.record?.kind === "body")) {
      throw registryError("data-input", source, tag, { reason: "state" });
    }
  }

  for (const [verb, spec] of stateSpecs(decl)) {
    if (spec.record === undefined) {
      checkSchemaOrRefuse(spec.detail, "verb-detail-schema", source, tag, { verb });
    }
  }
};

/** Hold each element declaration on its own to `DECLARATION_SCHEMA` and Draft 2020-12. */
export const validateWidgetSchemas = (
  declarations: Record<string, RegistryObject>,
  source: string,
): void => {
  const findings = gatherFindings(
    Object.entries(declarations).map(
      ([tag, entry]) =>
        () =>
          validateWidgetSchema(tag, entry, source),
    ),
  );
  if (findings.length > 0) {
    throw new RegistryError(findings);
  }
};

const validateWidgetRelationsEntry = (
  tag: string,
  decl: ElementDeclaration,
  registry: RegistryObject,
  declarations: Record<string, ElementDeclaration>,
  source: string,
): void => {
  const properties = decl.attributes.properties ?? {};
  const required = new Set(decl.attributes.required ?? []);

  // Structure
  if (
    decl["reading-role"] !== undefined &&
    ((decl["reading-role"] === "pane" && !required.has("label")) ||
      !isTypedAttr(properties, "label", "string"))
  ) {
    throw registryError("reading-role-attr", source, tag, {
      role: decl["reading-role"],
      attr: "label",
    });
  }
  const unknownRefers = Object.keys(decl.refers ?? {})
    .filter((attr) => !Object.hasOwn(properties, attr))
    .sort();
  if (unknownRefers.length > 0) {
    throw registryError("undeclared-attributes", source, tag, {
      key: "refers",
      names: unknownRefers,
    });
  }

  // Predicates (dereferenced against the full `attributes` resource graph so attribute $refs resolve)
  const conditions: Array<
    readonly [string, Record<string, ReadonlyArray<string | boolean>>]
  > = [];
  if (decl.awaits?.when !== undefined) {
    conditions.push(["awaits", decl.awaits.when]);
  }
  for (const markKey of KERNEL_MARKS) {
    const when = factCondition(decl[markKey]);
    if (when !== undefined) {
      conditions.push([markKey, when]);
    }
  }
  if (conditions.length > 0) {
    let attrLookup;
    try {
      attrLookup = dereferenceSchema(decl.attributes);
    } catch (error) {
      if (error instanceof SchemaError) {
        throw registryError("attributes-schema", source, tag, {
          ...schemaReading(error),
        });
      }
      throw error;
    }
    const derefProps =
      Predicate.isObject(attrLookup.root) &&
      Predicate.isObject(attrLookup.root["properties"])
        ? attrLookup.root["properties"]
        : {};
    for (const [declaration, condition] of conditions) {
      for (const [attr, values] of Object.entries(condition)) {
        if (!Object.hasOwn(derefProps, attr)) {
          throw registryError("undeclared-attributes", source, tag, {
            key: declaration,
            names: [attr],
          });
        }
        const attrSchema = derefProps[attr] as JsonSchema;
        for (const value of values) {
          if (Predicate.isBoolean(value)) {
            continue;
          }
          const err = attrLookup.validateSubschema(attrSchema, value);
          if (err !== null) {
            throw registryError("predicate-schema", source, tag, {
              key: declaration,
              attr,
              value,
              ...schemaReading(err),
            });
          }
        }
      }
    }
  }

  // Input bindings cannot collide with value records
  const mutableValues = new Set(
    stateSpecs(decl)
      .filter(
        ([, spec]) => spec.record?.kind === "value" && spec.record.attr !== undefined,
      )
      .map(([, spec]) => spec.record!.attr!),
  );
  const dataBindings = new Set<string>();
  for (const spec of Object.values(decl.inputs ?? {})) {
    for (const key of INPUT_BINDINGS) {
      const bound = spec[key];
      if (bound !== undefined) {
        dataBindings.add(bound);
      }
    }
  }
  const dynamic = [...dataBindings].filter((attr) => mutableValues.has(attr)).sort();
  if (dynamic.length > 0) {
    throw registryError("binding-written", source, tag, { attrs: dynamic });
  }

  // Interactions & module presence
  const userVerbs = new Set(stateSpecs(decl, "user").map(([verb]) => verb));
  if (decl.awaits !== undefined && !userVerbs.has(decl.awaits.value)) {
    throw registryError("awaits-value", source, tag);
  }
  if (
    decl.awaits?.all !== undefined &&
    !decidingOutcomes(decl).includes(decl.awaits.all)
  ) {
    throw registryError("awaits-blanket", source, tag, { outcome: decl.awaits.all });
  }
  requireModule(tag, decl, registry, source);

  // State slot uniqueness
  const physicalSlots = new Map<string, string>();
  for (const [verb, spec] of stateSpecs(decl)) {
    if (spec.record === undefined) {
      continue;
    }
    const attr = spec.record.attr ?? null;
    const slotKey = `${spec.unit}\0${spec.record.kind}\0${attr ?? ""}`;
    const prev = physicalSlots.get(slotKey);
    if (prev !== undefined) {
      throw registryError("shared-slot", source, tag, {
        verbs: [verb, prev],
        unit: spec.unit,
        kind: spec.record.kind,
        attr,
      });
    }
    physicalSlots.set(slotKey, verb);
  }

  // Record & custom detail contracts
  for (const [verb, spec] of stateSpecs(decl)) {
    if (spec.record === undefined) {
      if (spec.contract !== undefined) {
        const fields = spec.detail?.properties ?? {};
        if (
          !Object.hasOwn(fields, spec.contract.field) ||
          !declaresString(properties[spec.contract.attribute])
        ) {
          throw registryError("verb-contract", source, tag, {
            verb,
            field: spec.contract.field,
            attribute: spec.contract.attribute,
          });
        }
      }
      if (spec.unit === "widget") {
        continue;
      }
      const detailProps = spec.detail?.properties ?? {};
      const detailReq = spec.detail?.required ?? [];
      if (!Object.hasOwn(detailProps, spec.unit) || !detailReq.includes(spec.unit)) {
        throw registryError("unit-undeclared", source, tag, { verb, unit: spec.unit });
      }
      if (!declaresString(detailProps[spec.unit])) {
        throw registryError("unit-type", source, tag, { verb, unit: spec.unit });
      }
      continue;
    }

    const expectedUnit = recordUnit(spec.record);
    if (spec.unit !== expectedUnit) {
      throw registryError("record-unit", source, tag, {
        verb,
        kind: spec.record.kind,
        unit: expectedUnit,
      });
    }
    if (spec.record.kind === "body" && !bodyIsData(decl)) {
      throw registryError("body-content", source, tag, { verb });
    }
    if (
      spec.record.kind === "attribute" &&
      decl.content !== "markup" &&
      decl.content !== "members"
    ) {
      throw registryError("attribute-content", source, tag, {
        verb,
        attr: spec.record.attr,
        content: decl.content,
      });
    }
    if (spec.record.kind === "value") {
      const attr = spec.record.attr!;
      const attrSchema = properties[attr];
      const stringEnum =
        Predicate.isObject(attrSchema) &&
        Array.isArray(attrSchema["enum"]) &&
        attrSchema["enum"].length > 0 &&
        attrSchema["enum"].every((val) => Predicate.isString(val));
      if (!declaresString(attrSchema) && !stringEnum) {
        throw registryError("record-type", source, tag, { verb, attr });
      }
    }
  }

  // Deciding verb
  const deciding = decidingVerbs(decl);
  if (deciding.length > 1) {
    throw registryError("deciding-verbs", source, tag, { verbs: deciding });
  }
  if (deciding.length === 1) {
    const verb = deciding[0]!;
    const spec = decl.verbs![verb]!;
    const outcomeSchema = spec.detail?.properties?.["outcome"];
    const words =
      Predicate.isObject(outcomeSchema) && Array.isArray(outcomeSchema["enum"])
        ? outcomeSchema["enum"]
        : undefined;
    if (
      spec.unit !== "widget" ||
      verbWriter(spec) !== "user" ||
      words === undefined ||
      words.length === 0 ||
      !words.every((w) => Predicate.isString(w)) ||
      !(spec.detail?.required ?? []).includes("outcome")
    ) {
      throw registryError("deciding-verb", source, tag, { verb });
    }
  }

  // Retirement & withdrawal
  const decidingVerbName = deciding[0];
  const withdrawn =
    decidingVerbName !== undefined
      ? decl.verbs?.[decidingVerbName]?.withdraws
      : undefined;
  if (withdrawn !== undefined && !decidingOutcomes(decl).includes(withdrawn)) {
    throw registryError("withdraws-outcome", source, tag, {
      verb: decidingVerbName,
      outcome: withdrawn,
    });
  }
  if (decl["retired-when"] !== undefined && decl.owners !== undefined) {
    for (const owner of decl.owners) {
      const ownerDecl = declarations[owner];
      if (
        ownerDecl === undefined ||
        !decidingOutcomes(ownerDecl).includes(decl["retired-when"])
      ) {
        throw registryError("retired-when", source, tag, {
          outcome: decl["retired-when"],
          owner,
        });
      }
    }
  }
};

/**
 * Validate one complete vocabulary in order: layer facts -> declaration structure ->
 * derived attribute constraints (`stampWords`, `stampGrammars`) -> cross-declaration
 * relations, refusing with the first problem per independent unit.
 */
export const validateRegistry = (
  registry: RegistryObject,
  source: string,
): RegistryObject => {
  checkLayerFacts(registry, source);
  const declarations = elementDeclarations(registry);
  const findings = gatherFindings([
    () => validateLayerDeclarations(registry, source),
    () => {
      validateWidgetSchemas(declarations, source);
      stampAttributeConstraints(registry);
      const typed = declarations as Record<string, ElementDeclaration>;
      const relationFindings = gatherFindings(
        Object.entries(typed).map(
          ([tag, decl]) =>
            () =>
              validateWidgetRelationsEntry(tag, decl, registry, typed, source),
        ),
      );
      if (relationFindings.length > 0) {
        throw new RegistryError(relationFindings);
      }
    },
  ]);
  if (findings.length > 0) {
    throw new RegistryError(findings);
  }
  return registry;
};

/**
 * Canonical single-pass vocabulary composition:
 * merge raw layer + page declarations -> resolve `$modules` -> complete defaults
 * -> validate structure -> stamp derived attribute constraints (`stampWords`,
 * `stampGrammars`) -> validate relations -> derive states, decisions,
 * retractions, and goals -> attach `$layer`.
 */
export const composeRegistry = (options: {
  readonly layerDeclarations: ReadonlyArray<RegistryObject>;
  readonly pageDeclarations?: RegistryObject;
  readonly packageNames: ReadonlyArray<string>;
  readonly widgetPaths: Iterable<string>;
  readonly source: string;
}): PageRegistry => {
  const pageDeclarations = options.pageDeclarations ?? {};
  if (Object.hasOwn(pageDeclarations, "$layer")) {
    throw registryError("page-layer", options.source);
  }
  const merged = kernelRegistry();
  for (const decls of options.layerDeclarations) {
    mergeLayerDeclarations(merged, structuredClone(decls));
  }
  const layerKeys = new Set(Object.keys(merged));
  mergeLayerDeclarations(merged, structuredClone(pageDeclarations));
  merged[MODULES] = modulePaths(merged, new Set(options.widgetPaths), [
    "page/widgets",
    "widgets",
  ]);
  completeDeclarations(merged);
  validateRegistry(merged, options.source);
  stampDerivedStates(merged);

  const ordered: RegistryObject = {};
  for (const key of layerKeys) {
    ordered[key] = merged[key];
  }
  ordered[MODULES] = merged[MODULES];
  ordered["$decisions"] = merged["$decisions"];
  ordered["$states"] = merged["$states"];
  ordered["$layer"] = { packages: [...options.packageNames] };
  for (const [key, value] of Object.entries(merged)) {
    if (!Object.hasOwn(ordered, key)) {
      ordered[key] = value;
    }
  }
  return { registry: ordered, declarations: pageDeclarations };
};
