/**
 * Offline Draft 2020-12 JSON Schema validation shared by registry, markup, data
 * contracts, and event admission.
 *
 * Pure synchronous TypeScript backed by `@cfworker/json-schema` (zero `node:*`
 * imports, no Effect wrappers, no `eval`/`new Function`). Every validator owns
 * a self-contained offline resource graph cloned from its canonical JSON form
 * so callers cannot mutate cached schemas and `@cfworker`'s in-place
 * dereference metadata never leaks across calls.
 *
 * Leaf enforces ECMAScript Unicode regular expressions (`new RegExp(p, "u")`),
 * timezone-aware RFC 3339 `date-time` instants (`T`/`t` separator only), and
 * WHATWG `URL.canParse` for `uri`. `checkSchema` validates schemas against the
 * bundled Draft 2020-12 meta-schema documents and refuses any `format` outside
 * `LEAF_FORMATS`.
 */

import {
  format as cfFormat,
  type OutputUnit,
  type Schema as CfSchema,
  type SchemaDraft,
  Validator as CfValidator,
} from "@cfworker/json-schema";
import defaultKernelRegistry from "../../browser/runtime/kernel-registry.json";
import draft202012Meta from "./draft2020-12-meta.json";

export type { SchemaDraft };

export type JsonSchemaObject = Record<string, unknown>;
export type JsonSchema = JsonSchemaObject | boolean;
export type SchemaPathSegment = string | number;

export interface SchemaValidationError {
  readonly keyword: string;
  readonly path: ReadonlyArray<SchemaPathSegment>;
  readonly jsonPath: string;
  readonly field: string;
  readonly message: string;
}

export interface SchemaComplaint {
  readonly field: string;
  readonly rule: string;
  readonly error: string;
}

export interface SchemaReading {
  readonly keyword: string;
  readonly path: ReadonlyArray<SchemaPathSegment>;
  readonly reason: string;
}

export interface JsonSchemaValidator {
  isValid(instance: unknown): boolean;
  errors(instance: unknown): ReadonlyArray<SchemaValidationError>;
  bestMatch(instance: unknown): SchemaValidationError | null;
  complaint(instance: unknown): SchemaComplaint | null;
  error(instance: unknown): string | null;
}

interface KernelEventKindContract {
  readonly message?: boolean;
  readonly record: JsonSchemaObject & {
    readonly properties: Record<string, unknown>;
  };
}

export interface KernelRegistrySource {
  readonly $names: {
    readonly html: string;
    readonly widget: string;
  };
  readonly $events: {
    readonly kinds: Record<string, KernelEventKindContract>;
  };
}

/**
 * Schema-level failure raised by `checkSchema` when a schema breaks the Draft
 * 2020-12 meta-schema or names a `format` Leaf does not enforce.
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
export const LEAF_FORMATS: ReadonlySet<string> = new Set(LEAF_FORMAT_LIST);

const RFC3339_DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:([Zz])|([+-])(\d{2}):(\d{2}))$/;
const DAYS_IN_MONTH: ReadonlyArray<number> = [
  0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31,
];

const isLeapYear = (year: number): boolean =>
  year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);

/** Leaf's self-contained `date-time` format: one absolute, timezone-aware RFC 3339 instant. */
export function isAwareDateTime(value: unknown): boolean {
  if (typeof value !== "string") {
    return true;
  }
  const match = RFC3339_DATE_TIME.exec(value);
  if (match === null) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (month < 1 || month > 12) {
    return false;
  }
  const maxDay = month === 2 && isLeapYear(year) ? 29 : (DAYS_IN_MONTH[month] ?? 0);
  if (day < 1 || day > maxDay || hour > 23 || minute > 59 || second > 59) {
    return false;
  }
  if (match[7] === undefined) {
    const offsetHour = Number(match[9]);
    const offsetMinute = Number(match[10]);
    if (offsetHour > 23 || offsetMinute > 59) {
      return false;
    }
  }
  return true;
}

/** An absolute URL parsed by the WHATWG URL parser (matching the browser's `new URL`). */
export function isBrowserUrl(value: unknown): boolean {
  if (typeof value !== "string") {
    return true;
  }
  return URL.canParse(value);
}

/** An ECMAScript Unicode regular expression (`new RegExp(v, "u")`). */
export function isEcmaRegex(value: unknown): boolean {
  if (typeof value !== "string") {
    return true;
  }
  try {
    new RegExp(value, "u");
    return true;
  } catch {
    return false;
  }
}

let formatsConfigured = false;
function configureLeafFormats(): void {
  if (formatsConfigured) {
    return;
  }
  cfFormat["date-time"] = isAwareDateTime;
  cfFormat["uri"] = isBrowserUrl;
  cfFormat["regex"] = isEcmaRegex;
  formatsConfigured = true;
}

// Draft 2020-12 subschema-bearing keywords (`referencing.jsonschema.DRAFT202012`),
// avoiding literal data under `const`, `enum`, `default`, and `examples`.
const SUBSCHEMA_VALUE_KEYWORDS: ReadonlyArray<string> = [
  "additionalProperties",
  "contains",
  "contentSchema",
  "else",
  "if",
  "items",
  "not",
  "propertyNames",
  "then",
  "unevaluatedItems",
  "unevaluatedProperties",
];
const SUBSCHEMA_ARRAY_KEYWORDS: ReadonlyArray<string> = [
  "allOf",
  "anyOf",
  "oneOf",
  "prefixItems",
];
const SUBSCHEMA_MAP_KEYWORDS: ReadonlyArray<string> = [
  "$defs",
  "definitions",
  "dependentSchemas",
  "patternProperties",
  "properties",
];

function isPlainObject(value: unknown): value is JsonSchemaObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function* subschemasOf(schema: unknown): Generator<unknown> {
  if (!isPlainObject(schema)) {
    return;
  }
  for (const key of SUBSCHEMA_VALUE_KEYWORDS) {
    if (Object.hasOwn(schema, key)) {
      yield schema[key];
    }
  }
  for (const key of SUBSCHEMA_ARRAY_KEYWORDS) {
    const value = schema[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        yield item;
      }
    }
  }
  for (const key of SUBSCHEMA_MAP_KEYWORDS) {
    const value = schema[key];
    if (isPlainObject(value)) {
      for (const child of Object.values(value)) {
        yield child;
      }
    }
  }
}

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
  const verbDetailSchema: JsonSchemaObject = {
    type: "object",
    properties: {
      type: { const: "object" },
      properties: {},
      required: {},
      additionalProperties: { const: false },
    },
    required: ["type", "additionalProperties"],
    additionalProperties: false,
  };
  return {
    type: "object",
    properties: {
      detail: verbDetailSchema,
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
        then: {
          properties: {
            detail: false,
            contract: false,
            decides: false,
          },
        },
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

const leafResourcesCache = new WeakMap<
  KernelRegistrySource,
  Record<string, JsonSchemaObject>
>();

/**
 * The `leaf:` schemas built from `kernel` (`browser/runtime/kernel-registry.json`
 * by default): `leaf:event/<kind>`, `leaf:message/<kind>`, `leaf:event`, and
 * `leaf:verb`. Each event record omits `additionalProperties` so enclosing
 * schemas can add fields and close them again with `unevaluatedProperties`.
 */
export function leafResources(
  kernel: KernelRegistrySource = defaultKernelRegistry as KernelRegistrySource,
): Record<string, JsonSchemaObject> {
  const cached = leafResourcesCache.get(kernel);
  if (cached !== undefined) {
    return cached;
  }
  const events: Record<string, JsonSchemaObject> = {};
  const messages: Record<string, JsonSchemaObject> = {};
  for (const [kind, contract] of Object.entries(kernel.$events.kinds)) {
    const openRecord: JsonSchemaObject = { $id: `leaf:event/${kind}` };
    for (const [key, value] of Object.entries(contract.record)) {
      if (key !== "additionalProperties") {
        openRecord[key] = value;
      }
    }
    events[`leaf:event/${kind}`] = openRecord;
    if (contract.message) {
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
  const sortedEventIds = Object.keys(events).sort();
  const built: Record<string, JsonSchemaObject> = {
    ...events,
    ...messages,
    "leaf:event": {
      $id: "leaf:event",
      anyOf: sortedEventIds.map((identity) => ({ $ref: identity })),
    },
    "leaf:verb": {
      $id: "leaf:verb",
      ...buildVerbSchema(kernel.$names.html, kernel.$names.widget),
    },
  };
  leafResourcesCache.set(kernel, built);
  return built;
}

/** Return `schema` with every `leaf:` reference resolvable under `$defs`. */
export function withLeafResources(
  schema: JsonSchemaObject,
  kernel: KernelRegistrySource = defaultKernelRegistry as KernelRegistrySource,
): JsonSchemaObject {
  const existingDefs = isPlainObject(schema["$defs"]) ? schema["$defs"] : {};
  return {
    ...schema,
    $defs: {
      ...existingDefs,
      ...leafResources(kernel),
    },
  };
}

// --- Canonical JSON & validator cache ---

function canonicalJson(value: unknown): string {
  if (value === undefined) {
    return "null";
  }
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const parts: Array<string> = [];
  for (const key of keys) {
    const entry = record[key];
    if (entry !== undefined) {
      parts.push(`${JSON.stringify(key)}:${canonicalJson(entry)}`);
    }
  }
  return `{${parts.join(",")}}`;
}

// --- Pointer decoding & formatting ---

function decodeInstanceLocation(
  instanceLocation: string,
  instance: unknown,
): {
  readonly path: ReadonlyArray<SchemaPathSegment>;
  readonly field: string;
  readonly jsonPath: string;
} {
  if (instanceLocation === "#" || instanceLocation === "") {
    return { path: [], field: "", jsonPath: "$" };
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
  const field = path
    .map((part) => `/${String(part).replace(/~/g, "~0").replace(/\//g, "~1")}`)
    .join("");
  let jsonPath = "$";
  for (const part of path) {
    if (typeof part === "number") {
      jsonPath += `[${part}]`;
    } else if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(part)) {
      jsonPath += `.${part}`;
    } else {
      jsonPath += `[${JSON.stringify(part)}]`;
    }
  }
  return { path, field, jsonPath };
}

// --- Error normalization & nearest-branch descent (`bestMatch`) ---

interface NormalizedUnit {
  readonly keyword: string;
  readonly keywordLocation: string;
  readonly instanceLocation: string;
  readonly error: string;
  readonly combinatorMatches?: number;
}

interface ErrorTreeNode {
  readonly unit: NormalizedUnit;
  readonly error: SchemaValidationError;
  readonly branches: Map<number, Array<ErrorTreeNode>>;
}

const FALSE_CLOSING_KEYWORDS: ReadonlySet<string> = new Set([
  "additionalProperties",
  "unevaluatedProperties",
  "items",
  "additionalItems",
  "unevaluatedItems",
]);

const TRANSPARENT_WRAPPERS: ReadonlySet<string> = new Set([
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

const WEAK_KEYWORDS: ReadonlySet<string> = new Set(["anyOf", "oneOf"]);

function isChildInstanceLocation(parent: string, child: string): boolean {
  return parent === "#" ? child.startsWith("#/") : child.startsWith(`${parent}/`);
}

function isSameOrChildInstance(parent: string, child: string): boolean {
  return child === parent || isChildInstanceLocation(parent, child);
}

function isFalseSchemaBugUnit(unit: OutputUnit): boolean {
  return unit.keyword === "false" && unit.keywordLocation === unit.instanceLocation;
}

function normalizeUnits(rawErrors: ReadonlyArray<OutputUnit>): Array<NormalizedUnit> {
  const cleaned: Array<NormalizedUnit> = [];

  for (let i = 0; i < rawErrors.length; i++) {
    const curr = rawErrors[i]!;
    const next = rawErrors[i + 1];

    // `additionalProperties: false`, `unevaluatedProperties: false`, `items: false`,
    // `additionalItems: false`, `unevaluatedItems: false`: keep the container keyword
    // and discard the redundant `False boolean schema.` child. Otherwise the container
    // is a wrapper around a real subschema error and can be dropped.
    if (FALSE_CLOSING_KEYWORDS.has(curr.keyword)) {
      if (
        next !== undefined &&
        isFalseSchemaBugUnit(next) &&
        isChildInstanceLocation(curr.instanceLocation, next.instanceLocation)
      ) {
        cleaned.push(curr);
        i++;
      }
      continue;
    }

    // `contains` emits every non-matching element's error right after itself.
    if (curr.keyword === "contains") {
      cleaned.push(curr);
      const childPrefix = `${curr.keywordLocation}/`;
      while (i + 1 < rawErrors.length) {
        const peek = rawErrors[i + 1]!;
        if (
          peek.keywordLocation.startsWith(childPrefix) ||
          (isFalseSchemaBugUnit(peek) &&
            isChildInstanceLocation(curr.instanceLocation, peek.instanceLocation))
        ) {
          i++;
        } else {
          break;
        }
      }
      continue;
    }

    // `minContains` in `@cfworker/json-schema` is pushed AFTER the non-matching
    // `contains` element errors; prune those element errors so `minContains` stands alone.
    if (curr.keyword === "minContains") {
      const containsBase = curr.keywordLocation.endsWith("/minContains")
        ? `${curr.keywordLocation.slice(0, -"/minContains".length)}/contains`
        : null;
      if (containsBase !== null) {
        const containsPrefix = `${containsBase}/`;
        while (cleaned.length > 0) {
          const prev = cleaned[cleaned.length - 1]!;
          if (
            isChildInstanceLocation(curr.instanceLocation, prev.instanceLocation) &&
            (prev.keywordLocation === containsBase ||
              prev.keywordLocation.startsWith(containsPrefix) ||
              (prev.keyword === "false" &&
                prev.keywordLocation === prev.instanceLocation))
          ) {
            cleaned.pop();
          } else {
            break;
          }
        }
      }
      cleaned.push(curr);
      continue;
    }

    // `propertyNames` reports the failing key at the parent object's path (matching
    // Python `jsonschema`), preserving the offending key name in the message.
    if (curr.keyword === "propertyNames") {
      const keyMatch = /^Property name "([\s\S]*)" does not match schema\.$/.exec(
        curr.error,
      );
      const badKey = keyMatch?.[1];
      const childPrefix = `${curr.keywordLocation}/`;
      const childSlice: Array<OutputUnit> = [];
      while (i + 1 < rawErrors.length) {
        const peek = rawErrors[i + 1]!;
        const isDirectFalse =
          isFalseSchemaBugUnit(peek) &&
          isChildInstanceLocation(curr.instanceLocation, peek.instanceLocation);
        if (!peek.keywordLocation.startsWith(childPrefix) && !isDirectFalse) {
          break;
        }
        i++;
        childSlice.push(
          isDirectFalse
            ? { ...peek, keywordLocation: `${curr.keywordLocation}/false` }
            : peek,
        );
      }
      const normalizedChildren = normalizeUnits(childSlice);
      if (normalizedChildren.length === 0) {
        cleaned.push(curr);
      } else {
        for (const child of normalizedChildren) {
          const message =
            badKey !== undefined && !WEAK_KEYWORDS.has(child.keyword)
              ? `Property name ${JSON.stringify(badKey)}: ${child.error}`
              : child.error;
          cleaned.push({
            ...child,
            instanceLocation: curr.instanceLocation,
            error: message,
          });
        }
      }
      continue;
    }

    // Draft 7 `dependencies` in schema form is a transparent wrapper; array form is a leaf.
    const isSchemaDependency =
      curr.keyword === "dependencies" && curr.error.includes("does not match");

    if (TRANSPARENT_WRAPPERS.has(curr.keyword) || isSchemaDependency) {
      if (
        next !== undefined &&
        isFalseSchemaBugUnit(next) &&
        isSameOrChildInstance(curr.instanceLocation, next.instanceLocation)
      ) {
        const suffix =
          next.instanceLocation.length > curr.instanceLocation.length
            ? next.instanceLocation.slice(curr.instanceLocation.length)
            : "";
        cleaned.push({
          keyword: next.keyword,
          keywordLocation: `${curr.keywordLocation}${suffix}/false`,
          instanceLocation: next.instanceLocation,
          error: next.error,
        });
        i++;
      }
      continue;
    }

    if (curr.keyword === "oneOf") {
      const matchCount = /\((\d+) matches\)\.$/.exec(curr.error);
      const matches = matchCount !== null ? Number(matchCount[1]) : 0;
      if (matches !== 0) {
        // Matched >= 2 subschemas: discard errors from the non-matching branches.
        cleaned.push({ ...curr, combinatorMatches: matches });
        const branchPrefix = `${curr.keywordLocation}/`;
        while (i + 1 < rawErrors.length) {
          const peek = rawErrors[i + 1]!;
          if (
            peek.keywordLocation.startsWith(branchPrefix) ||
            (isFalseSchemaBugUnit(peek) &&
              isSameOrChildInstance(curr.instanceLocation, peek.instanceLocation))
          ) {
            i++;
          } else {
            break;
          }
        }
        continue;
      }
      cleaned.push({ ...curr, combinatorMatches: 0 });
      continue;
    }

    cleaned.push(curr);
  }

  return cleaned;
}

function pruneUnevaluatedCascades(nodes: Array<ErrorTreeNode>): Array<ErrorTreeNode> {
  // In Draft 2020-12, a failed subschema (`properties`, `dependentSchemas`, `$ref`,
  // etc.) drops its annotations, causing a sibling `unevaluatedProperties: false` to
  // emit a secondary cascade error at the parent path for the very property that
  // already failed at a deeper path. Prune those cascades so the real cause wins.
  const prunedBranches = nodes.map((node): ErrorTreeNode => {
    if (node.branches.size === 0) {
      return node;
    }
    const nextBranches = new Map<number, Array<ErrorTreeNode>>();
    for (const [idx, branch] of node.branches) {
      nextBranches.set(idx, pruneUnevaluatedCascades(branch));
    }
    return { ...node, branches: nextBranches };
  });

  if (prunedBranches.length <= 1) {
    return prunedBranches;
  }

  return prunedBranches.filter((node) => {
    if (node.error.keyword !== "unevaluatedProperties") {
      return true;
    }
    const propMatch =
      /^Property "([\s\S]*)" does not match unevaluated properties schema\.$/.exec(
        node.error.message,
      );
    const propName = propMatch?.[1];
    if (propName === undefined) {
      return true;
    }
    const parentLen = node.error.path.length;
    const hasDeeperCause = prunedBranches.some((other) => {
      if (other === node || other.error.path.length <= parentLen) {
        return false;
      }
      for (let i = 0; i < parentLen; i++) {
        if (other.error.path[i] !== node.error.path[i]) {
          return false;
        }
      }
      return other.error.path[parentLen] === propName;
    });
    return !hasDeeperCause;
  });
}

function buildErrorTree(
  rawErrors: ReadonlyArray<OutputUnit>,
  instance: unknown,
): Array<ErrorTreeNode> {
  const normalized = normalizeUnits(rawErrors);
  const roots: Array<ErrorTreeNode> = [];
  const stack: Array<{
    readonly node: ErrorTreeNode;
    readonly prefix: string;
    nextOrphanBranch: number;
  }> = [];

  for (const unit of normalized) {
    while (stack.length > 0) {
      const top = stack[stack.length - 1]!;
      const sameScope = isSameOrChildInstance(
        top.node.unit.instanceLocation,
        unit.instanceLocation,
      );
      const underPrefix = unit.keywordLocation.startsWith(top.prefix);
      const isDirectOrphanFalse =
        unit.keyword === "false" &&
        unit.keywordLocation === unit.instanceLocation &&
        unit.instanceLocation === top.node.unit.instanceLocation;
      if (sameScope && (underPrefix || isDirectOrphanFalse)) {
        break;
      }
      stack.pop();
    }

    const decoded = decodeInstanceLocation(unit.instanceLocation, instance);
    const node: ErrorTreeNode = {
      unit,
      error: {
        keyword: unit.keyword,
        path: decoded.path,
        jsonPath: decoded.jsonPath,
        field: decoded.field,
        message: unit.error,
      },
      branches: new Map(),
    };

    if (stack.length === 0) {
      roots.push(node);
    } else {
      const top = stack[stack.length - 1]!;
      let branchIndex: number;
      if (unit.keywordLocation.startsWith(top.prefix)) {
        const rest = unit.keywordLocation.slice(top.prefix.length);
        const firstSeg = rest.split("/", 1)[0] ?? "";
        const parsed = /^\d+$/.test(firstSeg) ? Number(firstSeg) : top.nextOrphanBranch;
        branchIndex = parsed;
        if (parsed >= top.nextOrphanBranch) {
          top.nextOrphanBranch = parsed + 1;
        }
      } else {
        branchIndex = top.nextOrphanBranch++;
      }
      const list = top.node.branches.get(branchIndex);
      if (list !== undefined) {
        list.push(node);
      } else {
        top.node.branches.set(branchIndex, [node]);
      }
    }

    const canDescend =
      unit.keyword === "anyOf" ||
      (unit.keyword === "oneOf" && (unit.combinatorMatches ?? 0) === 0);
    if (canDescend) {
      stack.push({
        node,
        prefix: `${unit.keywordLocation}/`,
        nextOrphanBranch: 0,
      });
    }
  }

  return pruneUnevaluatedCascades(roots);
}

function comparePaths(
  a: ReadonlyArray<SchemaPathSegment>,
  b: ReadonlyArray<SchemaPathSegment>,
): number {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const sa = String(a[i]);
    const sb = String(b[i]);
    if (sa !== sb) {
      return sa < sb ? -1 : 1;
    }
  }
  return a.length - b.length;
}

function compareTopLevelPriority(a: ErrorTreeNode, b: ErrorTreeNode): number {
  // Higher score wins (positive means `a` is better than `b`):
  // 1. Shallower instance path wins (fewer segments = broader structural error).
  if (a.error.path.length !== b.error.path.length) {
    return b.error.path.length - a.error.path.length;
  }
  // 2. Non-combinator keywords beat `anyOf`/`oneOf`.
  const aNonWeak = WEAK_KEYWORDS.has(a.error.keyword) ? 0 : 1;
  const bNonWeak = WEAK_KEYWORDS.has(b.error.keyword) ? 0 : 1;
  if (aNonWeak !== bNonWeak) {
    return aNonWeak - bNonWeak;
  }
  // 3. Direct `type` mismatch beats sibling keywords at the same path.
  const aType = a.error.keyword === "type" ? 1 : 0;
  const bType = b.error.keyword === "type" ? 1 : 0;
  if (aType !== bType) {
    return aType - bType;
  }
  // 4. Deterministic tie-break on path, keyword, message.
  const pathCmp = comparePaths(a.error.path, b.error.path);
  if (pathCmp !== 0) {
    return -pathCmp;
  }
  if (a.error.keyword !== b.error.keyword) {
    return a.error.keyword < b.error.keyword ? 1 : -1;
  }
  if (a.error.message !== b.error.message) {
    return a.error.message < b.error.message ? 1 : -1;
  }
  return 0;
}

function maxErrorDepth(nodes: ReadonlyArray<ErrorTreeNode>): number {
  let maxDepth = 0;
  for (const node of nodes) {
    if (node.error.path.length > maxDepth) {
      maxDepth = node.error.path.length;
    }
    for (const branch of node.branches.values()) {
      const childDepth = maxErrorDepth(branch);
      if (childDepth > maxDepth) {
        maxDepth = childDepth;
      }
    }
  }
  return maxDepth;
}

function selectBestNode(nodes: ReadonlyArray<ErrorTreeNode>): ErrorTreeNode | null {
  if (nodes.length === 0) {
    return null;
  }
  let best = nodes[0]!;
  for (let i = 1; i < nodes.length; i++) {
    const candidate = nodes[i]!;
    if (compareTopLevelPriority(candidate, best) > 0) {
      best = candidate;
    }
  }

  // Descend into `oneOf`/`anyOf` nearest branch:
  // 1. Prefer branches whose type matched at the combinator's location (so
  //    `anyOf: [ObjectSchema, null]` never picks `Expected "null"` for an object).
  // 2. Pick the unique branch with the fewest errors (nearest match).
  // 3. Break an error-count tie by the unique deepest failing branch.
  // 4. If still tied, stay on the combinator itself.
  while (WEAK_KEYWORDS.has(best.error.keyword) && best.branches.size > 0) {
    const allBranches = Array.from(best.branches.values());
    const combLoc = best.unit.instanceLocation;
    const typeMatched = allBranches.filter(
      (branch) =>
        !branch.some(
          (entry) =>
            entry.error.keyword === "type" && entry.unit.instanceLocation === combLoc,
        ),
    );
    const pool = typeMatched.length > 0 ? typeMatched : allBranches;
    if (pool.length === 1) {
      const inner = selectBestNode(pool[0]!);
      if (inner === null) {
        break;
      }
      best = inner;
      continue;
    }

    const scored = pool.map((branch) => ({
      branch,
      count: branch.length,
      depth: maxErrorDepth(branch),
    }));
    scored.sort((a, b) => a.count - b.count || b.depth - a.depth);
    const first = scored[0]!;
    const second = scored[1]!;
    if (first.count === second.count && first.depth === second.depth) {
      break;
    }
    const inner = selectBestNode(first.branch);
    if (inner === null) {
      break;
    }
    best = inner;
  }

  return best;
}

// --- Validator wrapper & cache ---

const VALIDATOR_CACHE_LIMIT = 1024;
const validatorCache = new Map<string, JsonSchemaValidator>();

function runCfValidate(
  validator: CfValidator,
  instance: unknown,
): ReadonlyArray<OutputUnit> {
  try {
    const result = validator.validate(instance);
    return result.valid ? [] : result.errors;
  } catch (error) {
    if (error instanceof RangeError) {
      throw new SchemaRecursionError();
    }
    throw error;
  }
}

function makeValidator(cfValidator: CfValidator): JsonSchemaValidator {
  return {
    isValid(instance: unknown): boolean {
      return runCfValidate(cfValidator, instance).length === 0;
    },
    errors(instance: unknown): ReadonlyArray<SchemaValidationError> {
      const raw = runCfValidate(cfValidator, instance);
      if (raw.length === 0) {
        return [];
      }
      return buildErrorTree(raw, instance).map((node) => node.error);
    },
    bestMatch(instance: unknown): SchemaValidationError | null {
      const raw = runCfValidate(cfValidator, instance);
      if (raw.length === 0) {
        return null;
      }
      const tree = buildErrorTree(raw, instance);
      return selectBestNode(tree)?.error ?? null;
    },
    complaint(instance: unknown): SchemaComplaint | null {
      const match = this.bestMatch(instance);
      if (match === null) {
        return null;
      }
      return {
        field: match.field,
        rule: match.keyword,
        error: match.message,
      };
    },
    error(instance: unknown): string | null {
      return this.complaint(instance)?.error ?? null;
    },
  };
}

/**
 * Offline JSON Schema validator cached by canonical schema content and draft
 * (default `"2020-12"`, also supporting `"7"` for Codex App Server schemas).
 * Always runs with `shortCircuit = false` on a fresh clone of the schema.
 */
export function jsonValidator(
  schema: JsonSchema,
  draft: SchemaDraft = "2020-12",
): JsonSchemaValidator {
  configureLeafFormats();
  const canonical = canonicalJson(schema);
  const cacheKey = `${draft}:${canonical}`;
  const cached = validatorCache.get(cacheKey);
  if (cached !== undefined) {
    validatorCache.delete(cacheKey);
    validatorCache.set(cacheKey, cached);
    return cached;
  }
  const cloned = JSON.parse(canonical) as CfSchema | boolean;
  const cfValidator = new CfValidator(cloned, draft, false);
  const wrapped = makeValidator(cfValidator);
  validatorCache.set(cacheKey, wrapped);
  if (validatorCache.size > VALIDATOR_CACHE_LIMIT) {
    const oldest = validatorCache.keys().next().value;
    if (oldest !== undefined) {
      validatorCache.delete(oldest);
    }
  }
  return wrapped;
}

/**
 * Return `{ field, rule, error }` for the best-matching complaint against
 * `schema`, descending through `oneOf`/`anyOf` to the nearest branch, or
 * `null` when `instance` is valid.
 */
export function schemaComplaint(
  schema: JsonSchema,
  instance: unknown,
  draft: SchemaDraft = "2020-12",
): SchemaComplaint | null {
  return jsonValidator(schema, draft).complaint(instance);
}

/** The first deterministic complaint message about `instance`, or `null` if valid. */
export function schemaError(
  schema: JsonSchema,
  instance: unknown,
  draft: SchemaDraft = "2020-12",
): string | null {
  return jsonValidator(schema, draft).error(instance);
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
let metaValidatorInstance: JsonSchemaValidator | null = null;

function getMetaValidator(): JsonSchemaValidator {
  if (metaValidatorInstance !== null) {
    return metaValidatorInstance;
  }
  configureLeafFormats();
  const docs = draft202012Meta as Record<string, CfSchema>;
  const rootMeta = docs[DRAFT_2020_12_META_URI];
  if (rootMeta === undefined) {
    throw new Error(`Missing Draft 2020-12 root meta-schema ${DRAFT_2020_12_META_URI}`);
  }
  const cf = new CfValidator(structuredClone(rootMeta), "2020-12", false);
  for (const [uri, doc] of Object.entries(docs)) {
    if (uri !== DRAFT_2020_12_META_URI) {
      cf.addSchema(structuredClone(doc));
    }
  }
  metaValidatorInstance = makeValidator(cf);
  return metaValidatorInstance;
}

/**
 * Validate `schema` against Draft 2020-12's meta-schema (including ECMAScript
 * regex checks on `pattern` and `patternProperties`) and refuse any `format`
 * outside `LEAF_FORMATS` across all Draft 2020-12 subschemas.
 *
 * Throws `SchemaError` on failure.
 */
export function checkSchema(schema: unknown): void {
  if (schema === null || (typeof schema !== "boolean" && !isPlainObject(schema))) {
    throw new SchemaError({
      keyword: "type",
      path: [],
      message: "Schema must be an object or boolean.",
    });
  }

  const metaError = getMetaValidator().bestMatch(schema);
  if (metaError !== null) {
    throw new SchemaError({
      keyword: metaError.keyword,
      path: metaError.path,
      message: metaError.message,
    });
  }

  const visitFormats = (current: unknown): void => {
    if (isPlainObject(current)) {
      const named = current["format"];
      if (typeof named === "string" && !LEAF_FORMATS.has(named)) {
        throw new SchemaError({
          keyword: "format",
          path: [],
          message: `format '${named}' is not one Leaf checks; it checks ${JSON.stringify(LEAF_FORMAT_LIST)}`,
        });
      }
    }
    for (const sub of subschemasOf(current)) {
      visitFormats(sub);
    }
  };

  visitFormats(schema);
}

// --- Offline reference resolution (`unresolvedSchemaReference`) ---

const ROOT_SENTINEL_BASE = "https://leaf.invalid/";

function tryResolveUrl(reference: string, baseUri: string): URL | null {
  try {
    return new URL(reference, baseUri);
  } catch {
    return null;
  }
}

function stripFragment(url: URL): string {
  const copy = new URL(url.href);
  copy.hash = "";
  return copy.href;
}

function resolveResourceBase(schema: unknown, parentBase: string): string {
  if (!isPlainObject(schema) || typeof schema["$id"] !== "string") {
    return parentBase;
  }
  const resolved = tryResolveUrl(schema["$id"], parentBase);
  if (resolved === null || resolved.hash.length > 1) {
    return parentBase;
  }
  return stripFragment(resolved);
}

function resolveJsonPointer(document: unknown, pointer: string): boolean {
  if (pointer === "") {
    return true;
  }
  if (!pointer.startsWith("/")) {
    return false;
  }
  const segments = pointer.slice(1).split("/");
  let current: unknown = document;
  for (const raw of segments) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      decoded = raw;
    }
    const key = decoded.replace(/~1/g, "/").replace(/~0/g, "~");
    if (Array.isArray(current)) {
      if (!/^(?:0|[1-9][0-9]*)$/.test(key)) {
        return false;
      }
      const index = Number(key);
      if (index >= current.length) {
        return false;
      }
      current = current[index];
    } else if (isPlainObject(current)) {
      if (!Object.hasOwn(current, key)) {
        return false;
      }
      current = current[key];
    } else {
      return false;
    }
  }
  return true;
}

/**
 * Return the first operative `$ref` or `$dynamicRef` not supplied by `schema`'s
 * own offline resource graph (including any `$defs` resources added by
 * `withLeafResources`), or `null` when every reference resolves offline.
 *
 * Walks Draft 2020-12 subschemas only, skipping literal data under `const`,
 * `enum`, and `default`, and tracking `$id` scoping across embedded resources.
 */
export function unresolvedSchemaReference(schema: JsonSchema): string | null {
  const resources = new Map<string, unknown>();
  const anchors = new Map<string, Set<string>>();

  const registerAnchor = (baseUri: string, anchor: string): void => {
    let set = anchors.get(baseUri);
    if (set === undefined) {
      set = new Set();
      anchors.set(baseUri, set);
    }
    set.add(anchor);
  };

  const indexResources = (
    current: unknown,
    parentBase: string,
    isRoot: boolean,
  ): void => {
    const base = resolveResourceBase(current, parentBase);
    const definesResource =
      isRoot ||
      (isPlainObject(current) &&
        typeof current["$id"] === "string" &&
        (() => {
          const resolved = tryResolveUrl(current["$id"], parentBase);
          return resolved !== null && resolved.hash.length <= 1;
        })());
    if (definesResource) {
      resources.set(base, current);
    }
    if (isPlainObject(current)) {
      if (typeof current["$anchor"] === "string") {
        registerAnchor(base, current["$anchor"]);
      }
      if (typeof current["$dynamicAnchor"] === "string") {
        registerAnchor(base, current["$dynamicAnchor"]);
      }
    }
    for (const sub of subschemasOf(current)) {
      indexResources(sub, base, false);
    }
  };

  indexResources(schema, ROOT_SENTINEL_BASE, true);

  const findUnresolved = (current: unknown, parentBase: string): string | null => {
    const base = resolveResourceBase(current, parentBase);
    if (isPlainObject(current)) {
      for (const keyword of ["$ref", "$dynamicRef"] as const) {
        const reference = current[keyword];
        if (typeof reference !== "string") {
          continue;
        }
        const resolved = tryResolveUrl(reference, base);
        if (resolved === null) {
          return reference;
        }
        const docUri = stripFragment(resolved);
        const target = resources.get(docUri);
        if (target === undefined) {
          return reference;
        }
        const fragment = resolved.hash.startsWith("#")
          ? resolved.hash.slice(1)
          : resolved.hash;
        if (fragment === "") {
          continue;
        }
        if (fragment.startsWith("/")) {
          if (!resolveJsonPointer(target, fragment)) {
            return reference;
          }
        } else if (!anchors.get(docUri)?.has(fragment)) {
          return reference;
        }
      }
    }
    for (const sub of subschemasOf(current)) {
      const missing = findUnresolved(sub, base);
      if (missing !== null) {
        return missing;
      }
    }
    return null;
  };

  return findUnresolved(schema, ROOT_SENTINEL_BASE);
}
