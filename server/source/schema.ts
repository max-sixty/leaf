/**
 * Offline Draft 2020-12 JSON Schema validation shared by registry, markup, data
 * contracts, and event admission.
 *
 * Pure synchronous TypeScript backed by `@cfworker/json-schema` (zero `node:*`
 * imports, no Effect wrappers, no `eval`/`new Function`). Every dynamic schema
 * is cloned with `structuredClone` before dereferencing so callers cannot mutate
 * internal lookup state and `@cfworker`'s non-enumerable dereference properties
 * never leak across calls.
 */

import {
  dereference,
  format as cfFormat,
  type OutputUnit,
  type Schema as CfSchema,
  schemaArrayKeyword,
  schemaKeyword,
  schemaMapKeyword,
  validate as cfValidate,
  Validator as CfValidator,
} from "@cfworker/json-schema";
import { Predicate } from "effect";
import defaultKernelRegistry from "../../browser/runtime/kernel-registry.json";
import draft202012Meta from "./draft2020-12-meta.json";

export type JsonSchemaObject = Record<string, unknown>;
export type JsonSchema = JsonSchemaObject | boolean;
export type SchemaPathSegment = string | number;

export interface SchemaValidationError {
  readonly keyword: string;
  readonly path: ReadonlyArray<SchemaPathSegment>;
  readonly message: string;
}

export interface SchemaReading {
  readonly keyword: string;
  readonly path: ReadonlyArray<SchemaPathSegment>;
  readonly reason: string;
}

export type JsonSchemaValidator = (instance: unknown) => SchemaValidationError | null;

export interface DereferencedSchema {
  readonly root: JsonSchema;
  readonly validateSubschema: (
    subschema: JsonSchema,
    instance: unknown,
  ) => SchemaValidationError | null;
}

/**
 * Schema-level failure raised by `checkSchema` or `dereferenceSchema` when a
 * schema breaks Draft 2020-12, has a bad `$id`/`$ref`, or names an unenforced
 * `format`.
 */
export class SchemaError extends Error {
  readonly keyword: string;
  readonly path: ReadonlyArray<SchemaPathSegment>;

  constructor(options: {
    readonly keyword: string;
    readonly path: ReadonlyArray<SchemaPathSegment>;
    readonly message: string;
  }) {
    super(options.message);
    this.name = "SchemaError";
    this.keyword = options.keyword;
    this.path = options.path;
  }
}

/**
 * Raised when validating an instance enters an unproductive `$ref` /
 * `$dynamicRef` cycle that never consumes child structure.
 */
export class SchemaRecursionError extends Error {
  constructor(message = "a recursive reference did not terminate") {
    super(message);
    this.name = "SchemaRecursionError";
  }
}

// --- Leaf format overrides (configured once at load) ---

const LEAF_FORMAT_LIST: ReadonlyArray<string> = [
  "date",
  "date-time",
  "email",
  "ipv4",
  "ipv6",
  "regex",
  "time",
  "uri",
  "uuid",
];

/** The `format` names Leaf enforces at ingress and admits in registry schemas. */
const LEAF_FORMATS: ReadonlySet<string> = new Set(LEAF_FORMAT_LIST);

const cfDate = cfFormat["date"]!;
const cfTime = cfFormat["time"]!;
const STRICT_IPV4 =
  /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

/** Leaf's strict `date-time` format: RFC 3339 date + `T`/`t` + aware time (no leap second 60). */
function isAwareDateTime(value: string): boolean {
  const match = /^([^Tt]+)[Tt](\d{2}:\d{2}:(\d{2}).*)$/.exec(value);
  return (
    match !== null && Number(match[3]) <= 59 && cfDate(match[1]!) && cfTime(match[2]!)
  );
}

/** An absolute URL parsed by the WHATWG URL parser (matching the browser's `new URL`). */
function isBrowserUrl(value: string): boolean {
  return URL.canParse(value);
}

/** An ECMAScript Unicode regular expression (`new RegExp(v, "u")`). */
function isEcmaRegex(value: string): boolean {
  try {
    new RegExp(value, "u");
    return true;
  } catch {
    return false;
  }
}

/** Strict RFC 3986 dotted-quad IPv4 without octal-style leading zeros. */
function isStrictIpv4(value: string): boolean {
  return STRICT_IPV4.test(value);
}

cfFormat["date-time"] = isAwareDateTime;
cfFormat["uri"] = isBrowserUrl;
cfFormat["regex"] = isEcmaRegex;
cfFormat["ipv4"] = isStrictIpv4;

// --- Shared Draft 2020-12 subschema traversal ---

const SINGLE_SUBSCHEMA_KEYWORDS: Readonly<Record<string, boolean>> = {
  ...schemaKeyword,
  contentSchema: true,
};

/**
 * Single Draft 2020-12 subschema traversal (including `contentSchema`, skipping
 * literal data keywords like `const`/`enum`/`default`). Rebuilds nodes when
 * `transform` returns an object; performs a zero-copy read-only walk when it
 * returns `undefined`.
 */
export function mapSubschemas(
  schema: unknown,
  transform: (node: JsonSchemaObject) => JsonSchemaObject | undefined,
): unknown {
  if (!Predicate.isObject(schema)) {
    return schema;
  }
  let copy: JsonSchemaObject | undefined;
  const setMapped = (key: string, next: unknown): void => {
    copy ??= { ...schema };
    copy[key] = next;
  };
  for (const [key, value] of Object.entries(schema)) {
    if (Array.isArray(value) && schemaArrayKeyword[key]) {
      let changed = false;
      const next = value.map((child) => {
        const mapped = mapSubschemas(child, transform);
        if (mapped !== child) changed = true;
        return mapped;
      });
      if (changed) setMapped(key, next);
    } else if (schemaMapKeyword[key] && Predicate.isObject(value)) {
      let changed = false;
      const next: JsonSchemaObject = {};
      for (const [name, child] of Object.entries(value)) {
        const mapped = mapSubschemas(child, transform);
        if (mapped !== child) changed = true;
        next[name] = mapped;
      }
      if (changed) setMapped(key, next);
    } else if (SINGLE_SUBSCHEMA_KEYWORDS[key]) {
      const mapped = mapSubschemas(value, transform);
      if (mapped !== value) setMapped(key, mapped);
    }
  }
  return transform(copy ?? schema) ?? copy ?? schema;
}

// --- Fixed `leaf:` resources (built once from kernel-registry.json) ---

function buildVerbSchema(htmlName: string, widgetName: string): JsonSchemaObject {
  const recordAttribute: JsonSchemaObject = {
    type: "object",
    properties: {
      kind: { const: "attribute" },
      attr: { type: "string", pattern: `^${htmlName}$` },
    },
    required: ["kind", "attr"],
    additionalProperties: false,
  };
  const recordPosition: JsonSchemaObject = {
    type: "object",
    properties: {
      kind: { const: "position" },
      within: { type: "string", pattern: `^${widgetName}$` },
    },
    required: ["kind", "within"],
    additionalProperties: false,
  };
  const recordBody: JsonSchemaObject = {
    type: "object",
    properties: { kind: { const: "body" } },
    required: ["kind"],
    additionalProperties: false,
  };
  const recordValue: JsonSchemaObject = {
    type: "object",
    properties: {
      kind: { const: "value" },
      attr: { type: "string", pattern: `^${htmlName}$` },
    },
    required: ["kind", "attr"],
    additionalProperties: false,
  };
  return {
    type: "object",
    properties: {
      detail: {
        type: "object",
        properties: {
          type: { const: "object" },
          properties: {},
          required: {},
          additionalProperties: { const: false },
        },
        required: ["type", "additionalProperties"],
        additionalProperties: false,
      },
      unit: { type: "string", minLength: 1 },
      record: {
        oneOf: [recordAttribute, recordPosition, recordBody, recordValue],
      },
      writer: { const: "agent" },
      attention: { const: true },
      unsent: { const: true },
      decides: { const: true },
      withdraws: { type: "string", pattern: `^${htmlName}$` },
      contract: {
        type: "object",
        properties: {
          field: { type: "string", minLength: 1 },
          attribute: { type: "string", pattern: `^${htmlName}$` },
        },
        required: ["field", "attribute"],
        additionalProperties: false,
      },
      text: { const: true },
      words: { const: true },
    },
    required: ["unit"],
    dependentRequired: { withdraws: ["decides"], words: ["record"] },
    allOf: [
      {
        if: { required: ["record"] },
        then: { properties: { detail: false, contract: false, decides: false } },
        else: { required: ["detail"] },
      },
      { not: { required: ["attention", "unsent"] } },
    ],
    additionalProperties: false,
    if: { required: ["writer"] },
    then: {
      required: ["record"],
      properties: {
        record: { properties: { kind: { enum: ["attribute", "value"] } } },
        words: false,
      },
    },
    else: { properties: { text: false } },
  };
}

const LEAF_RESOURCES: Readonly<Record<string, JsonSchemaObject>> = (() => {
  const events: Record<string, JsonSchemaObject> = {};
  const messages: Record<string, JsonSchemaObject> = {};
  for (const [kind, contract] of Object.entries(defaultKernelRegistry.$events.kinds)) {
    const openRecord: JsonSchemaObject = { $id: `leaf:event/${kind}` };
    for (const [key, value] of Object.entries(contract.record)) {
      if (key !== "additionalProperties") {
        openRecord[key] = value;
      }
    }
    events[`leaf:event/${kind}`] = openRecord;
    if ("message" in contract && contract.message) {
      messages[`leaf:message/${kind}`] = {
        ...openRecord,
        $id: `leaf:message/${kind}`,
        properties: {
          ...contract.record.properties,
          text: { type: "string" },
        },
      };
    }
  }
  return {
    ...events,
    ...messages,
    "leaf:event": {
      $id: "leaf:event",
      anyOf: Object.keys(events)
        .sort()
        .map((identity) => ({ $ref: identity })),
    },
    "leaf:verb": {
      $id: "leaf:verb",
      ...buildVerbSchema(
        defaultKernelRegistry.$names.html,
        defaultKernelRegistry.$names.widget,
      ),
    },
  };
})();

/** The `leaf:` schemas built from `browser/runtime/kernel-registry.json`. */
export const leafResources = (): Readonly<Record<string, JsonSchemaObject>> =>
  LEAF_RESOURCES;

/** Return `schema` with every `leaf:` reference resolvable under `$defs`. */
export function withLeafResources(schema: JsonSchemaObject): JsonSchemaObject {
  const existingDefs = Predicate.isObject(schema["$defs"]) ? schema["$defs"] : {};
  return {
    ...schema,
    $defs: { ...existingDefs, ...LEAF_RESOURCES },
  };
}

// --- Pointer decoding & error normalization ---

function decodeInstancePath(
  instanceLocation: string,
  instance: unknown,
): ReadonlyArray<SchemaPathSegment> {
  if (instanceLocation === "#" || instanceLocation === "") {
    return [];
  }
  const withoutHash = instanceLocation.startsWith("#")
    ? instanceLocation.slice(1)
    : instanceLocation;
  const rawSegments = withoutHash.startsWith("/")
    ? withoutHash.slice(1).split("/")
    : withoutHash.split("/");
  const path: Array<SchemaPathSegment> = [];
  let cursor: unknown = instance;
  for (const raw of rawSegments) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      decoded = raw;
    }
    const key = decoded.replace(/~1/g, "/").replace(/~0/g, "~");
    if (Array.isArray(cursor) && /^(?:0|[1-9][0-9]*)$/.test(key)) {
      const idx = Number(key);
      path.push(idx);
      cursor = cursor[idx];
    } else {
      path.push(key);
      cursor =
        cursor !== null && typeof cursor === "object"
          ? (cursor as Record<string, unknown>)[key]
          : undefined;
    }
  }
  return path;
}

const CLOSING_KEYWORDS: ReadonlySet<string> = new Set([
  "additionalProperties",
  "unevaluatedProperties",
  "items",
  "additionalItems",
  "unevaluatedItems",
]);

const WRAPPER_KEYWORDS: ReadonlySet<string> = new Set([
  "$ref",
  "$dynamicRef",
  "$recursiveRef",
  "allOf",
  "if",
  "dependentSchemas",
  "properties",
  "patternProperties",
  "prefixItems",
]);

function isChildLocation(parent: string, child: string): boolean {
  return parent === "#" ? child.startsWith("#/") : child.startsWith(`${parent}/`);
}

function isSameOrChildLocation(parent: string, child: string): boolean {
  return child === parent || isChildLocation(parent, child);
}

function isFalseSentinel(unit: OutputUnit): boolean {
  return unit.keyword === "false" && unit.keywordLocation === unit.instanceLocation;
}

/**
 * Pick the first substantive validation unit from `@cfworker/json-schema`'s
 * trace: unwrap container keywords, collapse closing `false` sentinels, keep
 * `minContains` ahead of its non-matching `contains` items, and descend into a
 * `oneOf`/`anyOf` only when a single branch matches the instance's type.
 */
function selectErrorUnit(units: ReadonlyArray<OutputUnit>): OutputUnit | null {
  for (let i = 0; i < units.length; i++) {
    const unit = units[i]!;
    const next = units[i + 1];

    if (CLOSING_KEYWORDS.has(unit.keyword)) {
      if (
        next !== undefined &&
        isFalseSentinel(next) &&
        isChildLocation(unit.instanceLocation, next.instanceLocation)
      ) {
        return unit;
      }
      continue;
    }

    if (
      WRAPPER_KEYWORDS.has(unit.keyword) &&
      !(
        (unit.keyword === "$ref" || unit.keyword === "$dynamicRef") &&
        unit.error !== "A subschema had errors."
      )
    ) {
      continue;
    }

    if (unit.keywordLocation.includes("/contains/")) {
      const base = unit.keywordLocation.slice(
        0,
        unit.keywordLocation.lastIndexOf("/contains/"),
      );
      const summary =
        units.find(
          (other, j) =>
            j > i &&
            other.keyword === "minContains" &&
            other.keywordLocation === `${base}/minContains`,
        ) ??
        units.find(
          (other, j) =>
            j > i &&
            other.keyword === "contains" &&
            other.keywordLocation === `${base}/contains`,
        );
      if (summary !== undefined) {
        return summary;
      }
    }

    if (unit.keyword === "propertyNames") {
      const prefix = `${unit.keywordLocation}/`;
      const children: Array<OutputUnit> = [];
      for (let j = i + 1; j < units.length; j++) {
        const peek = units[j]!;
        if (
          !peek.keywordLocation.startsWith(prefix) &&
          !(
            isFalseSentinel(peek) &&
            isChildLocation(unit.instanceLocation, peek.instanceLocation)
          )
        ) {
          break;
        }
        children.push(peek);
      }
      const child = selectErrorUnit(children);
      if (child === null) {
        return unit;
      }
      const keyMatch = /^Property name "([\s\S]*)" does not match schema\.$/.exec(
        unit.error,
      );
      const badKey = keyMatch?.[1];
      return {
        ...child,
        instanceLocation: unit.instanceLocation,
        error:
          badKey !== undefined && child.keyword !== "anyOf" && child.keyword !== "oneOf"
            ? `Property name ${JSON.stringify(badKey)}: ${child.error}`
            : child.error,
      };
    }

    if (unit.keyword === "anyOf" || unit.keyword === "oneOf") {
      if (unit.keyword === "oneOf" && !unit.error.endsWith("(0 matches).")) {
        return unit;
      }
      const prefix = `${unit.keywordLocation}/`;
      const branches = new Map<number, Array<OutputUnit>>();
      let nextOrphan = 0;
      let lastBranch: Array<OutputUnit> | undefined;
      for (let j = i + 1; j < units.length; j++) {
        const peek = units[j]!;
        if (!isSameOrChildLocation(unit.instanceLocation, peek.instanceLocation)) {
          break;
        }
        if (peek.keywordLocation.startsWith(prefix)) {
          const seg = peek.keywordLocation.slice(prefix.length).split("/", 1)[0] ?? "";
          const idx = /^\d+$/.test(seg) ? Number(seg) : nextOrphan++;
          if (idx >= nextOrphan) nextOrphan = idx + 1;
          let list = branches.get(idx);
          if (list === undefined) {
            list = [];
            branches.set(idx, list);
          }
          list.push(peek);
          lastBranch = list;
        } else if (isFalseSentinel(peek)) {
          if (
            lastBranch !== undefined &&
            peek.instanceLocation !== unit.instanceLocation
          ) {
            lastBranch.push(peek);
          } else {
            const list = [peek];
            branches.set(nextOrphan++, list);
            lastBranch = list;
          }
        } else {
          break;
        }
      }
      const typeMatched = [...branches.values()].filter(
        (branch) =>
          !branch.some(
            (entry) =>
              entry.keyword === "type" &&
              entry.instanceLocation === unit.instanceLocation,
          ),
      );
      if (typeMatched.length === 1) {
        const inner = selectErrorUnit(typeMatched[0]!);
        if (inner !== null) {
          return inner;
        }
      }
      return unit;
    }

    return unit;
  }
  return null;
}

// --- Validators (`jsonValidator` & `dereferenceSchema`) ---

function isResolutionError(error: unknown): error is Error {
  return (
    error instanceof Error &&
    (error.message.startsWith("Unresolved $ref") ||
      error.message.startsWith("Unresolved $dynamicRef") ||
      error.message.startsWith("Duplicate schema URI"))
  );
}

function runValidate(
  run: () => { readonly valid: boolean; readonly errors: ReadonlyArray<OutputUnit> },
): ReadonlyArray<OutputUnit> {
  try {
    const result = run();
    return result.valid ? [] : result.errors;
  } catch (error) {
    if (error instanceof RangeError) {
      throw new SchemaRecursionError();
    }
    if (isResolutionError(error)) {
      const keyword = error.message.startsWith("Unresolved $dynamicRef")
        ? "$dynamicRef"
        : "$ref";
      return [
        {
          keyword,
          keywordLocation: `#/${keyword}`,
          instanceLocation: "#",
          error: error.message.split("\n", 1)[0]!,
        },
      ];
    }
    throw error;
  }
}

function firstValidationError(
  raw: ReadonlyArray<OutputUnit>,
  instance: unknown,
): SchemaValidationError | null {
  const chosen = selectErrorUnit(raw);
  return chosen === null
    ? null
    : {
        keyword: chosen.keyword,
        path: decodeInstancePath(chosen.instanceLocation, instance),
        message: chosen.error,
      };
}

/**
 * Build an offline Draft 2020-12 JSON Schema validator over a cloned copy of
 * `schema`, catching dereference/resolution errors cleanly at the schema boundary.
 */
export function jsonValidator(schema: JsonSchema): JsonSchemaValidator {
  const cloned = structuredClone(schema) as CfSchema | boolean;
  let cfValidator: CfValidator;
  try {
    cfValidator = new CfValidator(cloned, "2020-12", false);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return () => ({ keyword: "$ref", path: [], message });
  }
  return (instance) =>
    firstValidationError(
      runValidate(() => cfValidator.validate(instance)),
      instance,
    );
}

/**
 * Dereference `schema` once so subschemas (such as `attributes.properties[attr]`)
 * can be validated while retaining the enclosing schema's `$defs` / `$id` lookup.
 */
export function dereferenceSchema(schema: JsonSchema): DereferencedSchema {
  const cloned = structuredClone(schema) as CfSchema | boolean;
  let lookup: Record<string, CfSchema | boolean>;
  try {
    lookup = dereference(cloned);
  } catch (error) {
    throw new SchemaError({
      keyword: "$ref",
      path: [],
      message: error instanceof Error ? error.message : String(error),
    });
  }
  return {
    root: cloned as JsonSchema,
    validateSubschema: (subschema, instance) =>
      firstValidationError(
        runValidate(() =>
          cfValidate(
            instance,
            subschema as CfSchema | boolean,
            "2020-12",
            lookup,
            false,
          ),
        ),
        instance,
      ),
  };
}

/** Format a validation or meta-schema error into Leaf's finding fields. */
export function schemaReading(
  error: SchemaValidationError | SchemaError,
): SchemaReading {
  return {
    keyword: error.keyword,
    path: [...error.path],
    reason: error.message,
  };
}

// --- Draft 2020-12 meta-schema validation (`checkSchema`) ---

const DRAFT_2020_12_META_URI = "https://json-schema.org/draft/2020-12/schema";

const META_VALIDATOR: JsonSchemaValidator = (() => {
  const docs = draft202012Meta as Record<string, CfSchema>;
  const rootMeta = docs[DRAFT_2020_12_META_URI]!;
  const cf = new CfValidator(structuredClone(rootMeta), "2020-12", false);
  for (const [uri, doc] of Object.entries(docs)) {
    if (uri !== DRAFT_2020_12_META_URI) {
      cf.addSchema(structuredClone(doc));
    }
  }
  return (instance) =>
    firstValidationError(
      runValidate(() => cf.validate(instance)),
      instance,
    );
})();

/**
 * Validate `schema` against Draft 2020-12's meta-schema (including ECMAScript
 * regex checks on `pattern` and `patternProperties`) and refuse any `format`
 * outside `LEAF_FORMATS` across all Draft 2020-12 subschemas.
 */
export function checkSchema(schema: unknown): void {
  if (
    schema === null ||
    (!Predicate.isBoolean(schema) && !Predicate.isObject(schema))
  ) {
    throw new SchemaError({
      keyword: "type",
      path: [],
      message: "Schema must be an object or boolean.",
    });
  }

  const metaError = META_VALIDATOR(schema);
  if (metaError !== null) {
    throw new SchemaError({
      keyword: metaError.keyword,
      path: metaError.path,
      message: metaError.message,
    });
  }

  mapSubschemas(schema, (node) => {
    const named = node["format"];
    if (Predicate.isString(named) && !LEAF_FORMATS.has(named)) {
      throw new SchemaError({
        keyword: "format",
        path: [],
        message: `format '${named}' is not one Leaf checks; it checks ${JSON.stringify(LEAF_FORMAT_LIST)}`,
      });
    }
    return undefined;
  });
}

// --- Offline reference resolution (`unresolvedSchemaReference`) ---

function firstRefString(schema: unknown): string | null {
  let found: string | null = null;
  mapSubschemas(schema, (node) => {
    if (found === null) {
      for (const key of ["$ref", "$dynamicRef"] as const) {
        const value = node[key];
        if (Predicate.isString(value) && value.length > 0) {
          found = value;
          break;
        }
      }
    }
    return undefined;
  });
  return found;
}

/**
 * Return the first operative `$ref` or `$dynamicRef` not supplied by `schema`'s
 * own offline resource graph (delegating `$id`, `$anchor`, `$dynamicAnchor`, and
 * subschema pointer indexing to `@cfworker/json-schema`'s `dereference`), or
 * `null` when every reference resolves to a subschema offline.
 */
export function unresolvedSchemaReference(schema: JsonSchema): string | null {
  const cloned = structuredClone(schema) as CfSchema | boolean;
  let lookup: Record<string, CfSchema | boolean>;
  try {
    lookup = dereference(cloned);
  } catch (error) {
    if (
      error instanceof Error &&
      "input" in error &&
      Predicate.isString((error as { readonly input?: unknown }).input)
    ) {
      return (error as { readonly input: string }).input;
    }
    const msg = error instanceof Error ? error.message : String(error);
    const unparsable = /^"([^"]+)" cannot be parsed as a URL/.exec(msg);
    return unparsable !== null ? unparsable[1]! : (firstRefString(schema) ?? msg);
  }

  let missing: string | null = null;
  mapSubschemas(cloned, (node) => {
    if (missing !== null) {
      return undefined;
    }
    const cfNode = node as CfSchema;
    if (Predicate.isString(cfNode.$ref)) {
      const abs = cfNode.__absolute_ref__;
      if (abs === undefined || lookup[abs] === undefined) {
        missing = cfNode.$ref;
        return undefined;
      }
    }
    if (Predicate.isString(cfNode.$dynamicRef)) {
      const abs = cfNode.__absolute_dynamic_ref__;
      if (abs === undefined || lookup[abs] === undefined) {
        missing = cfNode.$dynamicRef;
      }
    }
    return undefined;
  });
  return missing;
}
