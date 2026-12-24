/**
 * Pure layer registry contract, merging, completion, stamping, and validation
 * (`src/leaf/source/registry/{contract,kernel,layer,page,state,validation,widgets}.py`).
 *
 * All operations here are pure synchronous TypeScript functions operating on
 * registry values and `@cfworker/json-schema@4.2.0` (`server/source/schema.ts`),
 * with zero filesystem I/O and zero `node:*` imports.
 */
import { Predicate } from "effect";
import browserRegistryJson from "../../browser/registry.json";
import defaultKernelRegistry from "../../browser/runtime/kernel-registry.json";
import { RefusedError } from "../platform/refusals";
import {
  checkSchema,
  type JsonSchema,
  type JsonSchemaObject,
  type JsonSchemaValidator,
  jsonValidator,
  leafResources,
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

export type RegistryFindingCode =
  | "registry-json"
  | "declaration-not-object"
  | "page-layer"
  | "layer-unavailable"
  | "no-layer"
  | "foreign-layer"
  | "newer-layer"
  | "layer-facts"
  | "invalid-when"
  | "layer-idiom"
  | "contract-schema"
  | "contract-reference"
  | "invalid-declaration"
  | "attributes-schema"
  | "data-input"
  | "unnamed-module"
  | "needs-module"
  | "undeclared-attributes"
  | "reading-role-attr"
  | "predicate-schema"
  | "binding-written"
  | "awaits-value"
  | "awaits-blanket"
  | "verb-detail-schema"
  | "shared-slot"
  | "unit-undeclared"
  | "unit-type"
  | "record-unit"
  | "attribute-content"
  | "body-content"
  | "record-type"
  | "deciding-verbs"
  | "deciding-verb"
  | "verb-contract"
  | "withdraws-outcome"
  | "retired-when";

export interface RegistryFinding {
  readonly code: RegistryFindingCode;
  readonly severity: "error";
  readonly at: string;
  readonly values: Readonly<Record<string, unknown>>;
}

export interface FindingJson {
  readonly code: RegistryFindingCode;
  readonly severity: "error";
  readonly at?: string;
  readonly values?: Readonly<Record<string, unknown>>;
  readonly text?: string;
}

// --- Kernel facts & shared vocabulary constants ---

export const KERNEL_PROTOCOL: number = defaultKernelRegistry.$events.protocol;
export const HTML_NAME: string = defaultKernelRegistry.$names.html;
export const WIDGET_NAME: string = defaultKernelRegistry.$names.widget;
export const ELEMENT_ID = "[A-Za-z0-9][A-Za-z0-9_-]*";
export const DATA_SOURCE_NAME = HTML_NAME;
export const DATA_CONTRACT_NAME = "[a-z0-9][a-z0-9-]*(?:/[a-z0-9][a-z0-9-]*)*";
const RANK = "[0-9a-z]*[1-9a-z]";

export const MODULES = "$modules";
const INPUT_BINDINGS = ["source", "reference"] as const;
const LAYER_OWNED_EVENTS = ["handling", "answering"] as const;
const LAYER_OWNED_EVENTS_SET: ReadonlySet<string> = new Set(LAYER_OWNED_EVENTS);
const KERNEL_FACTS: ReadonlySet<string> = new Set([
  "$passages",
  "$names",
  "$marks",
  "$authored",
]);
const BROWSER_FACTS: ReadonlySet<string> = new Set([
  "$decisions",
  "$languages",
  "$layer",
  "$modules",
  "$reactions",
  "$states",
]);
const AGENT_WORDS: ReadonlySet<string> = new Set([
  "description",
  "example",
  "instructions",
]);
const DECLARED_WORDS = [["tone", "$tones"]] as const;
const RETRACTIONS: Readonly<Record<string, string>> = {
  user: "restated",
  agent: "overruled",
};
const GOAL_ATTRIBUTE = "goal";
const ID_REQUIRING_KEYS = [
  "verbs",
  "awaits",
  "views",
  "reading-role",
  "visual",
] as const;

const WIDGET_NAME_RE = new RegExp(`^${WIDGET_NAME}$`);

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
export const kernelRegistry = (): RegistryObject =>
  structuredClone(defaultKernelRegistry) as RegistryObject;

/** Leaf's fixed selector idioms from `browser/registry.json`. */
export const leafIdioms = (): Readonly<Record<string, RegistryObject>> => LEAF_IDIOMS;

// --- Declaration and layer-fact JSON Schemas ---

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

const DECLARATION_SCHEMA: JsonSchemaObject = {
  type: "object",
  $defs: {
    "leaf:verb": leafResources()["leaf:verb"]!,
  },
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
      properties: {
        members: { type: "string", minLength: 1 },
      },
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
};

let declarationValidatorCache: JsonSchemaValidator | null = null;
const getDeclarationValidator = (): JsonSchemaValidator => {
  if (declarationValidatorCache === null) {
    declarationValidatorCache = jsonValidator(DECLARATION_SCHEMA);
  }
  return declarationValidatorCache;
};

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
const INSTRUCTIONS_SCHEMA: JsonSchemaObject = {
  type: "object",
  propertyNames: { pattern: `^${HTML_NAME}$` },
  additionalProperties: { type: "string", pattern: "\\S" },
};

const LAYER_FACTS: Readonly<Record<string, JsonSchemaObject>> = {
  $events: {
    type: "object",
    properties: {
      kinds: { type: "object" },
      handling: { type: "object", additionalProperties: CLAUSES_SCHEMA },
      answering: { type: "object", additionalProperties: CLAUSES_SCHEMA },
    },
    required: ["kinds", "handling", "answering"],
  },
  $languages: {
    type: "object",
    properties: {
      names: UNIQUE_NAMES,
      paths: { type: "object", additionalProperties: { type: "string" } },
    },
    required: ["names", "paths"],
  },
  $tones: {
    type: "object",
    properties: { names: UNIQUE_NAMES },
    required: ["names"],
  },
  $data: {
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
            instructions: INSTRUCTIONS_SCHEMA,
            records: {
              type: ["object", "null"],
              properties: {
                items: NONEMPTY_STRING,
                key: NONEMPTY_STRING,
              },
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
  $reactions: {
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
};

// --- Structured findings & RegistryError ---

const GUARANTEES = {
  declared: "each widget's declaration means one thing to every part of Leaf",
  selected: "the page draws with the packages it selected",
  shows: "the user sees what the agent wrote",
  readAsWritten: "the user's recorded decisions are read as they were written",
} as const;

const quotePy = (value: string): string =>
  `'${value.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;

const formatJsonPath = (path: ReadonlyArray<string | number>): string => {
  let out = "";
  for (const step of path) {
    out += typeof step === "number" ? `[${step}]` : `.${step}`;
  }
  return out.startsWith(".") ? out.slice(1) : out || "registry";
};

const formatDeclared = (
  at: string,
  values: Readonly<Record<string, unknown>>,
  words: string,
): string => {
  const body = at.length > 0 ? `${at} ${words}` : words;
  return Predicate.isString(values["registry"])
    ? `${values["registry"]}: ${body}`
    : body;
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
  say: (at, v) => formatDeclared(at, v, words(v)),
});

const FINDING_TEMPLATES: Readonly<Record<RegistryFindingCode, FindingTemplate>> = {
  "registry-json": declaredTemplate((v) => `must be a JSON object: ${String(v["error"])}`),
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
  "no-layer": {
    keeps: GUARANTEES.selected,
    say: (_at, v) => `${String(v["page"])} has no layer.json; run \`leaf page init\` first`,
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
    (v) => `\`${String(v["key"])}\` names undeclared attributes ${JSON.stringify(v["names"])}`,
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
};

export const formatFindingSaid = (finding: RegistryFinding): string =>
  FINDING_TEMPLATES[finding.code].say(finding.at, finding.values);

export const formatFindingRefusal = (finding: RegistryFinding): string => {
  const template = FINDING_TEMPLATES[finding.code];
  return `${template.say(finding.at, finding.values)} (refused so that ${template.keeps})`;
};

export const findingToJson = (
  finding: RegistryFinding,
  options?: { readonly text?: boolean },
): FindingJson => {
  const includeText = options?.text ?? true;
  return {
    code: finding.code,
    severity: finding.severity,
    ...(finding.at.length > 0 ? { at: finding.at } : {}),
    ...(Object.keys(finding.values).length > 0 ? { values: finding.values } : {}),
    ...(includeText ? { text: formatFindingRefusal(finding) } : {}),
  };
};

export const registryFinding = (
  code: RegistryFindingCode,
  registry: string | undefined = undefined,
  tag = "",
  values: Record<string, unknown> = {},
): RegistryFinding => ({
  code,
  severity: "error",
  at: tag.length > 0 ? `<${tag}>` : "",
  values: registry !== undefined ? { ...values, registry } : { ...values },
});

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
      findings: this.findings.map((finding) => findingToJson(finding, { text: false })),
    });
  }
}

export const registryError = (
  code: RegistryFindingCode,
  registry: string | undefined = undefined,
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

// --- Helpers for Python-equivalent truthiness & deep equality ---

const isNonEmptyValue = (value: unknown): boolean => {
  if (value === null || value === undefined || value === false || value === "" || value === 0) {
    return false;
  }
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  if (Predicate.isObject(value)) {
    return Object.keys(value).length > 0;
  }
  return true;
};

/**
 * Exact JSON value equality (`same_state_definition`): `true !== 1`, `1.0 === 1`,
 * key-order-independent objects, order-sensitive arrays.
 */
export const sameStateDefinition = (left: unknown, right: unknown): boolean => {
  if (left === right) {
    return true;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length &&
      left.every((item, index) => sameStateDefinition(item, right[index]))
    );
  }
  if (Predicate.isObject(left) && Predicate.isObject(right)) {
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    if (leftKeys.length !== rightKeys.length) {
      return false;
    }
    return leftKeys.every(
      (key) =>
        Object.hasOwn(right, key) && sameStateDefinition(left[key], right[key]),
    );
  }
  return false;
};

// --- Element & declaration helpers ---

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

/** The part of a vocabulary served to the browser (`BROWSER_FACTS`, minus `AGENT_WORDS`). */
export const browserRegistry = (registry: RegistryObject): RegistryObject => {
  const withoutWords = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      return value.map(withoutWords);
    }
    if (!Predicate.isObject(value)) {
      return value;
    }
    const cleaned: RegistryObject = {};
    for (const [key, item] of Object.entries(value)) {
      if (AGENT_WORDS.has(key) && Predicate.isString(item)) {
        continue;
      }
      cleaned[key] = withoutWords(item);
    }
    return cleaned;
  };

  const served: RegistryObject = {};
  for (const [name, entry] of Object.entries(registry)) {
    if (!name.startsWith("$")) {
      served[name] = withoutWords(entry);
    } else if (BROWSER_FACTS.has(name)) {
      served[name] = entry;
    }
  }
  return served;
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
    if (!(name.startsWith("$") && Predicate.isObject(earlier) && Predicate.isObject(rawEntry))) {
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
      if (ID_REQUIRING_KEYS.some((key) => isNonEmptyValue(entry[key]))) {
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

// --- State definitions, decisions, and event clauses ---

const bodyIsData = (entry: RegistryObject): boolean =>
  entry["content"] === "data" || entry["content"] === "markdown";

const verbWriter = (spec: RegistryObject): string =>
  Predicate.isString(spec["writer"]) ? spec["writer"] : "user";

const stateSpecs = (
  entry: RegistryObject,
  writer?: string,
): Array<readonly [string, RegistryObject]> => {
  const verbs = entry["verbs"];
  if (!Predicate.isObject(verbs)) {
    return [];
  }
  const result: Array<readonly [string, RegistryObject]> = [];
  for (const [verb, spec] of Object.entries(verbs)) {
    if (!Predicate.isObject(spec)) {
      continue;
    }
    if (writer === undefined || verbWriter(spec) === writer) {
      result.push([verb, spec]);
    }
  }
  return result;
};

const decides = (spec: RegistryObject): boolean => spec["decides"] === true;

const decidingVerbs = (entry: RegistryObject): Array<string> =>
  stateSpecs(entry)
    .filter(([, spec]) => decides(spec))
    .map(([verb]) => verb);

const decidingVerb = (entry: RegistryObject): string | undefined =>
  decidingVerbs(entry)[0];

const decidingOutcomes = (entry: RegistryObject): Array<string> => {
  const verb = decidingVerb(entry);
  if (verb === undefined) {
    return [];
  }
  const verbs = entry["verbs"] as RegistryObject;
  const spec = verbs[verb] as RegistryObject;
  const detail = Predicate.isObject(spec["detail"]) ? spec["detail"] : {};
  const properties = Predicate.isObject(detail["properties"]) ? detail["properties"] : {};
  const outcomeSchema = properties["outcome"];
  if (Predicate.isObject(outcomeSchema) && Array.isArray(outcomeSchema["enum"])) {
    return [...(outcomeSchema["enum"] as ReadonlyArray<string>)];
  }
  return [];
};

const withdrawingOutcome = (entry: RegistryObject): string | undefined => {
  const verb = decidingVerb(entry);
  if (verb === undefined) {
    return undefined;
  }
  const verbs = entry["verbs"] as RegistryObject;
  const spec = verbs[verb] as RegistryObject;
  return Predicate.isString(spec["withdraws"]) ? spec["withdraws"] : undefined;
};

const IDENTITY_SCHEMA: JsonSchemaObject = { type: "string", minLength: 1 };

/**
 * Derive the event payload schema for a widget verb (recorded effect or custom detail),
 * optionally applying an authored instance data contract binding.
 */
export const detailSchema = (
  entry: RegistryObject,
  spec: RegistryObject,
  options?: {
    readonly attrs?: Readonly<Record<string, unknown>> | undefined;
    readonly registry?: RegistryObject | undefined;
  },
): JsonSchemaObject => {
  const record = spec["record"];
  if (!Predicate.isObject(record)) {
    const detail = spec["detail"] as JsonSchemaObject;
    const unit = spec["unit"] as string;
    const rawProperties = Predicate.isObject(detail["properties"])
      ? detail["properties"]
      : {};
    const properties: RegistryObject = { ...rawProperties };
    if (unit !== "widget") {
      const declared = properties[unit] as RegistryObject;
      const prevMin = Predicate.isNumber(declared["minLength"])
        ? declared["minLength"]
        : 0;
      properties[unit] = { ...declared, minLength: Math.max(prevMin, 1) };
    }
    const binding = spec["contract"];
    if (
      Predicate.isObject(binding) &&
      options?.attrs !== undefined &&
      Predicate.isString(binding["attribute"]) &&
      Predicate.isString(binding["field"])
    ) {
      const contractName = options.attrs[binding["attribute"]];
      if (Predicate.isString(contractName) && contractName.length > 0) {
        const dataSection = options.registry?.["$data"] as RegistryObject | undefined;
        const contracts = dataSection?.["contracts"] as
          | Record<string, RegistryObject>
          | undefined;
        const contract = contracts?.[contractName];
        const selected: JsonSchema =
          contract !== undefined
            ? {
                $id: `leaf:contract/${contractName}`,
                ...(contract["schema"] as JsonSchemaObject),
              }
            : false;
        const field = binding["field"];
        properties[field] = { allOf: [properties[field], selected] };
      }
    }
    return { ...detail, properties };
  }

  const kind = record["kind"] as string;
  let valueSchema: unknown;
  if (kind === "value") {
    const attributes = entry["attributes"] as RegistryObject;
    const attrProps = attributes["properties"] as RegistryObject;
    valueSchema = attrProps[record["attr"] as string];
  } else if (kind === "attribute") {
    valueSchema = { type: "array", items: IDENTITY_SCHEMA, uniqueItems: true };
  } else if (kind === "body") {
    valueSchema = { type: "string" };
  } else {
    valueSchema = IDENTITY_SCHEMA;
  }

  const properties: RegistryObject = { value: valueSchema };
  if (kind === "position") {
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
const SCHEMA_MAPS: ReadonlySet<string> = new Set([
  "properties",
  "patternProperties",
  "$defs",
  "definitions",
  "dependentSchemas",
]);
const SCHEMA_SINGLE: ReadonlySet<string> = new Set([
  "additionalProperties",
  "unevaluatedProperties",
  "propertyNames",
  "items",
  "additionalItems",
  "unevaluatedItems",
  "contains",
  "not",
  "if",
  "then",
  "else",
  "contentSchema",
]);
const SCHEMA_SEQUENCES: ReadonlySet<string> = new Set([
  "allOf",
  "anyOf",
  "oneOf",
  "prefixItems",
]);

const semanticSchema = (schema: unknown): unknown => {
  if (!Predicate.isObject(schema)) {
    return schema;
  }
  const result: RegistryObject = {};
  for (const [key, value] of Object.entries(schema)) {
    if (SCHEMA_ANNOTATIONS.has(key)) {
      continue;
    }
    if (key === "enum" || key === "const") {
      result[key] = value;
    } else if (SCHEMA_MAPS.has(key) && Predicate.isObject(value)) {
      const mapped: RegistryObject = {};
      for (const [name, child] of Object.entries(value)) {
        mapped[name] = semanticSchema(child);
      }
      result[key] = mapped;
    } else if (SCHEMA_SEQUENCES.has(key) && Array.isArray(value)) {
      result[key] = value.map(semanticSchema);
    } else if (SCHEMA_SINGLE.has(key)) {
      result[key] = semanticSchema(value);
    } else {
      result[key] = value;
    }
  }
  return result;
};

/** The admitted semantic definition and payload domain of one widget verb. */
export const stateDefinition = (
  origin: string,
  entry: RegistryObject,
  spec: RegistryObject,
  options?: {
    readonly attrs?: Readonly<Record<string, unknown>> | undefined;
    readonly registry?: RegistryObject | undefined;
  },
): RegistryObject =>
  structuredClone({
    origin,
    unit: spec["unit"],
    record: Predicate.isObject(spec["record"]) ? spec["record"] : null,
    creates: null,
    decides: decides(spec),
    detail: semanticSchema(detailSchema(entry, spec, options)),
  }) as RegistryObject;

/** Matching `$events.handling` and `$events.answering` clauses for one delivered event. */
export const eventClauses = (
  entry: Readonly<Record<string, unknown>>,
  registry: RegistryObject | null | undefined,
): Array<RegistryObject> => {
  const events = Predicate.isObject(registry?.["$events"])
    ? (registry["$events"] as RegistryObject)
    : {};
  const handling = Predicate.isObject(events["handling"])
    ? (events["handling"] as RegistryObject)
    : {};
  const answering = Predicate.isObject(events["answering"])
    ? (events["answering"] as RegistryObject)
    : {};
  const kind = entry["kind"];
  const clauses: Array<RegistryObject> = [];
  if (Predicate.isString(kind) && Array.isArray(handling[kind])) {
    clauses.push(...(handling[kind] as ReadonlyArray<RegistryObject>));
  }
  const answer = entry["answer"];
  if (Predicate.isObject(answer) && Predicate.isString(answer["kind"])) {
    const answerClauses = answering[answer["kind"]];
    if (Array.isArray(answerClauses)) {
      clauses.push(...(answerClauses as ReadonlyArray<RegistryObject>));
    }
  }
  return clauses.filter(
    (clause) =>
      !Object.hasOwn(clause, "when") ||
      jsonValidator(clause["when"] as JsonSchema).isValid(entry),
  );
};

// --- Composition stamps ---

const retirementSlots = (
  registry: RegistryObject,
): Record<string, Record<string, Array<string>>> => {
  const slots: Record<string, Record<string, Array<string>>> = {};
  for (const [tag, entry] of Object.entries(registry)) {
    if (!isElementName(tag) || !Predicate.isObject(entry)) {
      continue;
    }
    const outcome = entry["retired-when"];
    if (!Predicate.isString(outcome) || outcome.length === 0) {
      continue;
    }
    const owners = entry["owners"] as ReadonlyArray<string>;
    for (const owner of owners) {
      const ownerSlots = (slots[owner] ??= {});
      const list = (ownerSlots[outcome] ??= []);
      list.push(tag);
    }
  }
  return slots;
};

const stampDecisions = (registry: RegistryObject): void => {
  const slots = retirementSlots(registry);
  const decisions: RegistryObject = {};
  for (const [tag, entry] of Object.entries(registry)) {
    if (!isElementName(tag) || !Predicate.isObject(entry)) {
      continue;
    }
    const verb = decidingVerb(entry);
    if (verb !== undefined) {
      decisions[tag] = { verb, retires: slots[tag] ?? {} };
    }
  }
  registry["$decisions"] = decisions;
};

const stampStates = (registry: RegistryObject): void => {
  const states: RegistryObject = {};
  for (const [tag, entry] of Object.entries(registry)) {
    if (!isElementName(tag) || !Predicate.isObject(entry) || !isNonEmptyValue(entry["verbs"])) {
      continue;
    }
    const byVerb: RegistryObject = {};
    for (const [verb, spec] of stateSpecs(entry)) {
      byVerb[verb] = {
        writer: verbWriter(spec),
        definition: stateDefinition(tag, entry, spec),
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
      const attributes = entry["attributes"] as RegistryObject;
      const properties = attributes["properties"];
      if (!Predicate.isObject(properties) || !Object.hasOwn(properties, attr)) {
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

const namedAttributes = (entry: RegistryObject): Array<readonly [string, string]> => {
  const found: Array<readonly [string, string]> = [["id", ELEMENT_ID]];
  const inputs = entry["inputs"];
  if (Predicate.isObject(inputs)) {
    for (const spec of Object.values(inputs)) {
      if (Predicate.isObject(spec) && Predicate.isString(spec["source"]) && spec["source"].length > 0) {
        found.push([spec["source"], DATA_SOURCE_NAME]);
      }
    }
  }
  for (const [, spec] of stateSpecs(entry)) {
    const binding = spec["contract"];
    if (Predicate.isObject(binding) && Predicate.isString(binding["attribute"])) {
      found.push([binding["attribute"], DATA_CONTRACT_NAME]);
    }
  }
  return found;
};

const stampGrammars = (registry: RegistryObject): void => {
  for (const entry of Object.values(elementDeclarations(registry))) {
    const attributes = entry["attributes"] as RegistryObject;
    const existing = Predicate.isObject(attributes["properties"])
      ? attributes["properties"]
      : {};
    const properties: RegistryObject = { id: { type: "string" } };
    for (const [attr, schema] of Object.entries(existing)) {
      if (attr !== "id") {
        properties[attr] = schema;
      }
    }
    attributes["properties"] = properties;
    for (const [attr, grammar] of namedAttributes(entry)) {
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
    for (const [, spec] of stateSpecs(entry)) {
      if (spec["unit"] === "widget") {
        const attributes = entry["attributes"] as RegistryObject;
        if (!Predicate.isObject(attributes["properties"])) {
          attributes["properties"] = {};
        }
        const props = attributes["properties"] as RegistryObject;
        props[RETRACTIONS[verbWriter(spec)]!] = { type: "boolean" };
      }
    }
  }
};

const stampGoals = (registry: RegistryObject): void => {
  for (const entry of Object.values(elementDeclarations(registry))) {
    if (Object.hasOwn(entry, "awaits")) {
      const attributes = entry["attributes"] as RegistryObject;
      if (!Predicate.isObject(attributes["properties"])) {
        attributes["properties"] = {};
      }
      const props = attributes["properties"] as RegistryObject;
      props[GOAL_ATTRIBUTE] = { type: "string" };
    }
  }
};

/**
 * Write composition-derived facts (`$decisions`, `$states`, attribute words/grammars,
 * retraction and goal attributes) into a merged vocabulary in place.
 */
export const stampComposition = (registry: RegistryObject): RegistryObject => {
  stampDecisions(registry);
  stampStates(registry);
  stampWords(registry);
  stampGrammars(registry);
  stampRetractions(registry);
  stampGoals(registry);
  return registry;
};

// --- Validation ---

const upgraded = (registry: RegistryObject, tag: string): boolean => {
  const modules = registry[MODULES];
  return Predicate.isObject(modules) && Object.hasOwn(modules, tag);
};

const requireModule = (
  tag: string,
  entry: RegistryObject,
  registry: RegistryObject,
  source: string,
): void => {
  const needsModule: Array<string> = [];
  for (const key of ["verbs", "verbatim", "shadow"] as const) {
    if (isNonEmptyValue(entry[key])) {
      needsModule.push(key);
    }
  }
  const inputs = entry["inputs"];
  if (
    Predicate.isObject(inputs) &&
    Object.values(inputs).some(
      (spec) => Predicate.isObject(spec) && isNonEmptyValue(spec["property"]),
    )
  ) {
    needsModule.push("inputs");
  }
  if (needsModule.length > 0 && Object.hasOwn(registry, MODULES) && !upgraded(registry, tag)) {
    throw registryError("needs-module", source, tag, {
      keys: needsModule,
      module: `widgets/${tag}.js`,
    });
  }
};

/** Verify every declaration needing a browser module has one in `$modules`. */
export const validateModules = (registry: RegistryObject, source: string): void => {
  const findings = gatherFindings(
    Object.entries(elementDeclarations(registry)).map(
      ([tag, entry]) => () => requireModule(tag, entry, registry, source),
    ),
  );
  if (findings.length > 0) {
    throw new RegistryError(findings);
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

const factCondition = (rule: unknown): RegistryObject | undefined => {
  if (!Predicate.isObject(rule)) {
    return undefined;
  }
  const keys = Object.keys(rule);
  if (keys.length === 1 && keys[0] === "when" && Predicate.isObject(rule["when"])) {
    return rule["when"];
  }
  return undefined;
};

const isTypedAttr = (properties: RegistryObject, attr: string, kind: string): boolean => {
  const schema = properties[attr];
  return Predicate.isObject(schema) && schema["type"] === kind;
};

let layerFactValidatorsCache: ReadonlyArray<readonly [string, JsonSchemaValidator]> | null =
  null;
const getLayerFactValidators = (): ReadonlyArray<
  readonly [string, JsonSchemaValidator]
> => {
  if (layerFactValidatorsCache === null) {
    layerFactValidatorsCache = Object.entries(LAYER_FACTS).map(([fact, schema]) => {
      const base: JsonSchemaObject = {
        properties: { [fact]: schema },
        required: [fact],
      };
      const compiled = jsonValidator(
        fact === "$reactions" ? withLeafResources(base) : base,
      );
      return [fact, compiled] as const;
    });
  }
  return layerFactValidatorsCache;
};

/** Check each required layer fact (`$events`, `$languages`, `$tones`, `$data`, `$reactions`). */
export const checkLayerFacts = (registry: RegistryObject, source: string): void => {
  const findings: Array<RegistryFinding> = [];
  for (const [, reader] of getLayerFactValidators()) {
    const error = reader.bestMatch(registry);
    if (error !== null) {
      findings.push(registryFinding("layer-facts", source, "", { ...schemaReading(error) }));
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
  const dataSection = registry["$data"] as RegistryObject;
  const contracts = dataSection["contracts"] as Record<string, RegistryObject>;
  const units: Array<() => void> = [];

  for (const key of LAYER_OWNED_EVENTS) {
    const byKind = events[key] as Record<string, ReadonlyArray<RegistryObject>>;
    for (const [kind, clauses] of Object.entries(byKind)) {
      units.push(() => {
        for (const clause of clauses) {
          if (!Object.hasOwn(clause, "when")) {
            continue;
          }
          try {
            checkSchema(clause["when"]);
          } catch (error) {
            if (error instanceof SchemaError) {
              throw registryError("invalid-when", source, "", {
                key,
                kind,
                ...schemaReading(error),
              });
            }
            throw error;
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
      if (canonical === undefined || !sameStateDefinition(canonical, entry)) {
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
      try {
        checkSchema(schema);
      } catch (error) {
        if (error instanceof SchemaError) {
          throw registryError("contract-schema", source, "", {
            contract,
            ...schemaReading(error),
          });
        }
        throw error;
      }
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
  const declError = getDeclarationValidator().bestMatch(entry);
  if (declError !== null) {
    throw registryError("invalid-declaration", source, tag, {
      ...schemaReading(declError),
    });
  }
  try {
    checkSchema(entry["attributes"]);
  } catch (error) {
    if (error instanceof SchemaError) {
      throw registryError("attributes-schema", source, tag, {
        ...schemaReading(error),
      });
    }
    throw error;
  }

  const inputs = Predicate.isObject(entry["inputs"]) ? entry["inputs"] : {};
  const valueInputs = Object.values(inputs).filter(
    (spec) => Predicate.isObject(spec) && spec["property"] === "value",
  );
  if (bodyIsData(entry) && valueInputs.length > 0) {
    if (entry["content"] === "markdown") {
      throw registryError("data-input", source, tag, { reason: "words" });
    }
    if (valueInputs.length > 1) {
      throw registryError("data-input", source, tag, { reason: "inputs" });
    }
    if (
      stateSpecs(entry).some(
        ([, spec]) =>
          Predicate.isObject(spec["record"]) && spec["record"]["kind"] === "body",
      )
    ) {
      throw registryError("data-input", source, tag, { reason: "state" });
    }
  }

  for (const [verb, spec] of stateSpecs(entry)) {
    if (isNonEmptyValue(spec["record"])) {
      continue;
    }
    try {
      checkSchema(spec["detail"]);
    } catch (error) {
      if (error instanceof SchemaError) {
        throw registryError("verb-detail-schema", source, tag, {
          verb,
          ...schemaReading(error),
        });
      }
      throw error;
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
      ([tag, entry]) => () => validateWidgetSchema(tag, entry, source),
    ),
  );
  if (findings.length > 0) {
    throw new RegistryError(findings);
  }
};

const validateWidgetRelationsEntry = (
  tag: string,
  entry: RegistryObject,
  registry: RegistryObject,
  declarations: Record<string, RegistryObject>,
  source: string,
): void => {
  const attributes = entry["attributes"] as RegistryObject;
  const properties: RegistryObject = Predicate.isObject(attributes["properties"])
    ? attributes["properties"]
    : {};
  const required = new Set<string>(
    Array.isArray(attributes["required"])
      ? (attributes["required"] as ReadonlyArray<string>)
      : [],
  );

  // Structure
  const layout = entry["reading-role"];
  if (
    Predicate.isString(layout) &&
    ((layout === "pane" && !required.has("label")) ||
      !isTypedAttr(properties, "label", "string"))
  ) {
    throw registryError("reading-role-attr", source, tag, {
      role: layout,
      attr: "label",
    });
  }
  const refers = Predicate.isObject(entry["refers"]) ? entry["refers"] : {};
  const unknownRefers = Object.keys(refers)
    .filter((attr) => !Object.hasOwn(properties, attr))
    .sort();
  if (unknownRefers.length > 0) {
    throw registryError("undeclared-attributes", source, tag, {
      key: "refers",
      names: unknownRefers,
    });
  }

  // Predicates & input bindings
  const awaits = Predicate.isObject(entry["awaits"]) ? entry["awaits"] : undefined;
  const conditions: Array<readonly [string, RegistryObject]> = [];
  if (awaits !== undefined && Predicate.isObject(awaits["when"])) {
    conditions.push(["awaits", awaits["when"]]);
  }
  for (const markKey of KERNEL_MARKS) {
    const when = factCondition(entry[markKey]);
    if (when !== undefined) {
      conditions.push([markKey, when]);
    }
  }
  for (const [declaration, condition] of conditions) {
    for (const [attr, rawValues] of Object.entries(condition)) {
      if (!Object.hasOwn(properties, attr)) {
        throw registryError("undeclared-attributes", source, tag, {
          key: declaration,
          names: [attr],
        });
      }
      const attrSchema = properties[attr] as JsonSchema;
      const validator = jsonValidator(attrSchema);
      for (const value of rawValues as ReadonlyArray<unknown>) {
        if (Predicate.isBoolean(value)) {
          continue;
        }
        const err = validator.bestMatch(value);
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

  const mutableValues = new Set<string>();
  for (const [, spec] of stateSpecs(entry)) {
    const record = spec["record"];
    if (
      Predicate.isObject(record) &&
      record["kind"] === "value" &&
      Predicate.isString(record["attr"])
    ) {
      mutableValues.add(record["attr"]);
    }
  }
  const dataBindings = new Set<string>();
  const inputs = Predicate.isObject(entry["inputs"]) ? entry["inputs"] : {};
  for (const spec of Object.values(inputs)) {
    if (!Predicate.isObject(spec)) {
      continue;
    }
    for (const key of INPUT_BINDINGS) {
      const bound = spec[key];
      if (Predicate.isString(bound)) {
        dataBindings.add(bound);
      }
    }
  }
  const dynamic = [...dataBindings].filter((attr) => mutableValues.has(attr)).sort();
  if (dynamic.length > 0) {
    throw registryError("binding-written", source, tag, { attrs: dynamic });
  }

  // Interactions & module presence
  const userVerbs = new Set(stateSpecs(entry, "user").map(([verb]) => verb));
  if (awaits !== undefined && !userVerbs.has(String(awaits["value"]))) {
    throw registryError("awaits-value", source, tag);
  }
  if (
    awaits !== undefined &&
    Predicate.isString(awaits["all"]) &&
    !decidingOutcomes(entry).includes(awaits["all"])
  ) {
    throw registryError("awaits-blanket", source, tag, { outcome: awaits["all"] });
  }
  requireModule(tag, entry, registry, source);

  // State slot uniqueness
  const physicalSlots = new Map<string, string>();
  for (const [verb, spec] of stateSpecs(entry)) {
    const record = spec["record"];
    if (!Predicate.isObject(record)) {
      continue;
    }
    const kind = String(record["kind"]);
    const attr = Predicate.isString(record["attr"]) ? record["attr"] : null;
    const slotKey = `${String(spec["unit"])}\0${kind}\0${attr ?? ""}`;
    const prev = physicalSlots.get(slotKey);
    if (prev !== undefined) {
      throw registryError("shared-slot", source, tag, {
        verbs: [verb, prev],
        unit: spec["unit"],
        kind,
        attr,
      });
    }
    physicalSlots.set(slotKey, verb);
  }

  // Record & custom detail contracts
  for (const [verb, spec] of stateSpecs(entry)) {
    const unit = String(spec["unit"]);
    const record = spec["record"];
    if (!Predicate.isObject(record)) {
      const binding = spec["contract"];
      if (Predicate.isObject(binding)) {
        const detail = spec["detail"] as RegistryObject;
        const fields = Predicate.isObject(detail["properties"])
          ? detail["properties"]
          : {};
        const field = String(binding["field"]);
        const attribute = String(binding["attribute"]);
        if (!Object.hasOwn(fields, field) || !declaresString(properties[attribute])) {
          throw registryError("verb-contract", source, tag, {
            verb,
            field,
            attribute,
          });
        }
      }
      if (unit === "widget") {
        continue;
      }
      const detail = spec["detail"] as RegistryObject;
      const detailProps = Predicate.isObject(detail["properties"])
        ? detail["properties"]
        : {};
      const detailReq = Array.isArray(detail["required"])
        ? (detail["required"] as ReadonlyArray<unknown>)
        : [];
      if (!Object.hasOwn(detailProps, unit) || !detailReq.includes(unit)) {
        throw registryError("unit-undeclared", source, tag, { verb, unit });
      }
      if (!declaresString(detailProps[unit])) {
        throw registryError("unit-type", source, tag, { verb, unit });
      }
      continue;
    }

    const kind = String(record["kind"]);
    const expectedUnit = recordUnit(record);
    if (unit !== expectedUnit) {
      throw registryError("record-unit", source, tag, {
        verb,
        kind,
        unit: expectedUnit,
      });
    }
    if (kind === "body" && !bodyIsData(entry)) {
      throw registryError("body-content", source, tag, { verb });
    }
    if (
      kind === "attribute" &&
      entry["content"] !== "markup" &&
      entry["content"] !== "members"
    ) {
      throw registryError("attribute-content", source, tag, {
        verb,
        attr: record["attr"],
        content: entry["content"],
      });
    }
    if (kind === "value") {
      const attr = String(record["attr"]);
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
  const deciding = decidingVerbs(entry);
  if (deciding.length > 1) {
    throw registryError("deciding-verbs", source, tag, { verbs: deciding });
  }
  if (deciding.length === 1) {
    const verb = deciding[0]!;
    const verbs = entry["verbs"] as RegistryObject;
    const spec = verbs[verb] as RegistryObject;
    const detail = Predicate.isObject(spec["detail"]) ? spec["detail"] : {};
    const detailProps = Predicate.isObject(detail["properties"])
      ? detail["properties"]
      : {};
    const outcomeSchema = detailProps["outcome"];
    const words =
      Predicate.isObject(outcomeSchema) && Array.isArray(outcomeSchema["enum"])
        ? outcomeSchema["enum"]
        : undefined;
    const detailReq = Array.isArray(detail["required"])
      ? (detail["required"] as ReadonlyArray<unknown>)
      : [];
    if (
      spec["unit"] !== "widget" ||
      verbWriter(spec) !== "user" ||
      words === undefined ||
      words.length === 0 ||
      !words.every((w) => Predicate.isString(w)) ||
      !detailReq.includes("outcome")
    ) {
      throw registryError("deciding-verb", source, tag, { verb });
    }
  }

  // Retirement & withdrawal
  const withdrawn = withdrawingOutcome(entry);
  if (withdrawn !== undefined && !decidingOutcomes(entry).includes(withdrawn)) {
    throw registryError("withdraws-outcome", source, tag, {
      verb: decidingVerb(entry),
      outcome: withdrawn,
    });
  }
  const retired = entry["retired-when"];
  if (Predicate.isString(retired)) {
    const owners = entry["owners"] as ReadonlyArray<string>;
    for (const owner of owners) {
      const ownerDecl = declarations[owner] ?? {};
      if (!decidingOutcomes(ownerDecl).includes(retired)) {
        throw registryError("retired-when", source, tag, {
          outcome: retired,
          owner,
        });
      }
    }
  }
};

/** Validate one complete vocabulary, refusing with the first problem per independent unit. */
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
      const relationFindings = gatherFindings(
        Object.entries(declarations).map(
          ([tag, entry]) => () =>
            validateWidgetRelationsEntry(tag, entry, registry, declarations, source),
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
 * Compose a page's own declarations over a layer vocabulary, resolve widget
 * module paths (`page/widgets/` over `widgets/`), validate (unless matching an
 * already-validated pair), and stamp derived facts.
 */
export const composePageRegistry = (
  layerRegistry: RegistryObject,
  pageDeclarations: RegistryObject,
  widgetPaths: Iterable<string>,
  options?: {
    readonly source?: string | undefined;
    readonly validated?: readonly [RegistryObject, RegistryObject] | undefined;
  },
): PageRegistry => {
  const source = options?.source ?? "page/registry.json";
  if (Object.hasOwn(pageDeclarations, "$layer")) {
    throw registryError("page-layer", source);
  }
  const registry = structuredClone(layerRegistry);
  mergeLayerDeclarations(registry, structuredClone(pageDeclarations));
  registry[MODULES] = modulePaths(registry, new Set(widgetPaths), [
    "page/widgets",
    "widgets",
  ]);
  completeDeclarations(registry);
  const fresh =
    options?.validated === undefined ||
    !sameStateDefinition(layerRegistry, options.validated[0]) ||
    !sameStateDefinition(pageDeclarations, options.validated[1]);
  if (fresh) {
    validateRegistry(registry, source);
  } else {
    validateModules(registry, source);
  }
  if (fresh || Object.keys(pageDeclarations).length > 0) {
    stampComposition(registry);
  }
  return { registry, declarations: pageDeclarations };
};
