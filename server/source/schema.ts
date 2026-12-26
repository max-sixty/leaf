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

export type SchemaReading = {
  readonly keyword: string;
  readonly path: ReadonlyArray<SchemaPathSegment>;
  readonly reason: string;
};

export interface SchemaComplaint {
  readonly field: string;
  readonly rule: string;
  readonly error: string;
}

export type JsonSchemaValidator = (instance: unknown) => SchemaValidationError | null;

export interface DereferencedSchema {
  readonly root: JsonSchema;
  readonly validateSubschema: (
    subschema: JsonSchema,
    instance: unknown,
  ) => SchemaValidationError | null;
}

/** Raised when a recursive JSON Schema reference overflows validation depth. */
export class SchemaRecursionError extends Error {
  constructor(message = "recursive schema reference did not terminate") {
    super(message);
    this.name = "SchemaRecursionError";
  }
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

/** Where a form of a `oneOf`/`anyOf` says which values name it, as `kind` does. */
const NAMING_KEYWORD = /^\d+(?:\/\$ref)?\/properties\/[^/]+\/(?:const|enum)$/;

/** A chosen unit; a failed `oneOf`/`anyOf` carries what each of its forms refused. */
type ChosenUnit = OutputUnit & { readonly forms?: ReadonlyArray<ChosenUnit> };

/**
 * Pick the first substantive validation unit from `@cfworker/json-schema`'s
 * trace: unwrap container keywords, collapse closing `false` sentinels, keep
 * `minContains` ahead of its non-matching `contains` items, and descend into a
 * `oneOf`/`anyOf`, taking the forms that match the instance's type before the rest.
 */
function selectErrorUnit(units: ReadonlyArray<OutputUnit>): ChosenUnit | null {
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
      const branches = new Map<string, Array<OutputUnit>>();
      let lastBranch: Array<OutputUnit> | undefined;
      for (let j = i + 1; j < units.length; j++) {
        const peek = units[j]!;
        if (!isSameOrChildLocation(unit.instanceLocation, peek.instanceLocation)) {
          break;
        }
        if (peek.keywordLocation.startsWith(prefix)) {
          const seg = peek.keywordLocation.slice(prefix.length).split("/", 1)[0] ?? "";
          let list = branches.get(seg);
          if (list === undefined) {
            list = [];
            branches.set(seg, list);
          }
          list.push(peek);
          lastBranch = list;
        } else if (isFalseSentinel(peek)) {
          if (lastBranch !== undefined) {
            lastBranch.push(peek);
          } else {
            branches.set(`false:${j}`, [peek]);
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
      const forms = (
        typeMatched.length > 0 ? typeMatched : [...branches.values()]
      ).flatMap(
        (branch) =>
          branch.find((entry) =>
            NAMING_KEYWORD.test(entry.keywordLocation.slice(prefix.length)),
          ) ??
          selectErrorUnit(branch) ??
          [],
      );
      return forms.length === 1 ? forms[0]! : { ...unit, forms };
    }

    return unit;
  }
  return null;
}

export const LEAF_RESOURCES: Readonly<Record<string, JsonSchemaObject>> = (() => {
  const events: Record<string, JsonSchemaObject> = {};
  for (const [kind, contract] of Object.entries(defaultKernelRegistry.$events.kinds)) {
    const openRecord: JsonSchemaObject = { $id: `leaf:event/${kind}` };
    for (const [key, value] of Object.entries(contract.record)) {
      if (key !== "additionalProperties") openRecord[key] = value;
    }
    events[`leaf:event/${kind}`] = openRecord;
  }
  return events;
})();

/** Return `schema` with every `leaf:event/<kind>` reference resolvable under `$defs`. */
export function withLeafResources(schema: JsonSchemaObject): JsonSchemaObject {
  const existingDefs = Predicate.isObject(schema["$defs"]) ? schema["$defs"] : {};
  return {
    ...schema,
    $defs: { ...existingDefs, ...LEAF_RESOURCES },
  };
}

// --- Validator (`jsonValidator`, `jsonValidationErrors`, `dereferenceSchema`) ---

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
      throw new SchemaRecursionError(error.message);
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

const ENUM_ERROR_PREFIX = "Instance does not match any of ";

function valueAtPath(
  instance: unknown,
  path: ReadonlyArray<SchemaPathSegment>,
): unknown {
  let cursor: unknown = instance;
  for (const seg of path) {
    if (cursor === null || typeof cursor !== "object") return undefined;
    cursor = Array.isArray(cursor)
      ? cursor[seg as number]
      : (cursor as Record<string, unknown>)[String(seg)];
  }
  return cursor;
}

function formatUnitMessage(
  unit: ChosenUnit,
  path: ReadonlyArray<SchemaPathSegment>,
  instance: unknown,
  schema: unknown,
): string {
  const value = valueAtPath(instance, path);
  const rendered = JSON.stringify(value) ?? String(value);
  if (
    unit.keyword === "enum" &&
    unit.error.startsWith(ENUM_ERROR_PREFIX) &&
    unit.error.endsWith(".")
  ) {
    const allowedRaw = unit.error.slice(ENUM_ERROR_PREFIX.length, -1);
    let allowed = allowedRaw;
    try {
      const parsed: unknown = JSON.parse(allowedRaw);
      if (Array.isArray(parsed)) {
        allowed = `[${parsed.map((item) => JSON.stringify(item)).join(", ")}]`;
      }
    } catch {
      // Keep raw list if @cfworker produced a non-JSON fragment.
    }
    return `${rendered} is not one of ${allowed}`;
  }
  if (unit.forms !== undefined && unit.forms.length > 0) {
    const refusals = unit.forms.map((form) => {
      const { field, error } = formatComplaint(
        toValidationError(form, instance, schema),
      );
      return `${field} ${error.replace(/\.$/, "")}`.trim();
    });
    return `None of the allowed forms fits: ${[...new Set(refusals)].join("; or ")}.`;
  }
  if (unit.keyword === "not" || unit.keyword === "oneOf") {
    const refused = valueAtPath(
      schema,
      decodeInstancePath(unit.keywordLocation, schema),
    );
    return refused === undefined
      ? unit.error
      : `${unit.error.slice(0, -1)}: ${JSON.stringify(refused)}`;
  }
  if (unit.keyword === "false") return "This field is not allowed here.";
  if (Predicate.isObject(value) || Array.isArray(value)) return unit.error;
  if (unit.keyword === "type") {
    const types = unit.error.slice(unit.error.indexOf("Expected ") + 9, -1);
    return `${rendered} is not of type ${types}`;
  }
  if (unit.keyword === "pattern") {
    const pattern = valueAtPath(
      schema,
      decodeInstancePath(unit.keywordLocation, schema),
    );
    return `${rendered} does not match ${pattern ?? "its pattern"}`;
  }
  return unit.error.replace(/^(?:Instance|String) /, `${rendered} `);
}

function toValidationError(
  unit: ChosenUnit,
  instance: unknown,
  schema: unknown,
): SchemaValidationError {
  const path = decodeInstancePath(unit.instanceLocation, instance);
  return {
    keyword: unit.keyword,
    path,
    message: formatUnitMessage(unit, path, instance, schema),
  };
}

function firstValidationError(
  raw: ReadonlyArray<OutputUnit>,
  instance: unknown,
  schema: unknown,
): SchemaValidationError | null {
  const chosen = selectErrorUnit(raw);
  return chosen === null ? null : toValidationError(chosen, instance, schema);
}

/**
 * Collect every independent validation failure of `instance` against `schema`
 * in deterministic message order (used for widget attribute diagnostics).
 */
export function jsonValidationErrors(
  schema: JsonSchema,
  instance: unknown,
): ReadonlyArray<SchemaValidationError> {
  const cloned = structuredClone(schema) as CfSchema | boolean;
  let cfValidator: CfValidator;
  try {
    cfValidator = new CfValidator(cloned, "2020-12", false);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return [{ keyword: "$ref", path: [], message }];
  }
  const raw = runValidate(() => cfValidator.validate(instance));
  if (raw.length === 0) return [];
  const chosen: Array<SchemaValidationError> = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const unit = raw[i]!;
    const next = raw[i + 1];
    if (CLOSING_KEYWORDS.has(unit.keyword)) {
      if (
        next !== undefined &&
        isFalseSentinel(next) &&
        isChildLocation(unit.instanceLocation, next.instanceLocation)
      ) {
        const err = toValidationError(unit, instance, schema);
        const key = `${err.keyword}\0${err.path.join("/")}\0${err.message}`;
        if (!seen.has(key)) {
          seen.add(key);
          chosen.push(err);
        }
        i++;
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
    if (unit.keyword === "anyOf" || unit.keyword === "oneOf") {
      const picked = selectErrorUnit(raw.slice(i));
      if (picked !== null) {
        const err = toValidationError(picked, instance, schema);
        const key = `${err.keyword}\0${err.path.join("/")}\0${err.message}`;
        if (!seen.has(key)) {
          seen.add(key);
          chosen.push(err);
        }
      }
      const prefix = `${unit.keywordLocation}/`;
      while (
        i + 1 < raw.length &&
        (raw[i + 1]!.keywordLocation.startsWith(prefix) ||
          (isFalseSentinel(raw[i + 1]!) &&
            isSameOrChildLocation(unit.instanceLocation, raw[i + 1]!.instanceLocation)))
      ) {
        i++;
      }
      continue;
    }
    const err = toValidationError(unit, instance, schema);
    const key = `${err.keyword}\0${err.path.join("/")}\0${err.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      chosen.push(err);
    }
  }
  return chosen.sort((a, b) =>
    a.message < b.message ? -1 : a.message > b.message ? 1 : 0,
  );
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
      schema,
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
        subschema,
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

export function formatComplaint(error: SchemaValidationError): SchemaComplaint {
  const field = error.path
    .map((part) => `/${String(part).replace(/~/g, "~0").replace(/\//g, "~1")}`)
    .join("");
  return {
    field,
    rule: error.keyword,
    error: error.message,
  };
}

/** First deterministic complaint for `instance` against `schema`, or `null` when valid. */
export function schemaComplaint(
  schema: JsonSchema,
  instance: unknown,
): SchemaComplaint | null {
  const error = jsonValidator(schema)(instance);
  return error === null ? null : formatComplaint(error);
}

/** First deterministic error string for `instance` against `schema`, or `null` when valid. */
export function schemaError(schema: JsonSchema, instance: unknown): string | null {
  return jsonValidator(schema)(instance)?.message ?? null;
}

// --- Draft 2020-12 meta-schema validation (`checkSchema`) ---

const DRAFT_2020_12_META_URI = "https://json-schema.org/draft/2020-12/schema";

const META_VALIDATOR = (() => {
  const docs = draft202012Meta as Record<string, CfSchema>;
  const rootMeta = docs[DRAFT_2020_12_META_URI]!;
  const cf = new CfValidator(structuredClone(rootMeta), "2020-12", false);
  for (const [uri, doc] of Object.entries(docs)) {
    if (uri !== DRAFT_2020_12_META_URI) {
      cf.addSchema(structuredClone(doc));
    }
  }
  return (instance: unknown): SchemaValidationError | null =>
    firstValidationError(
      runValidate(() => cf.validate(instance)),
      instance,
      rootMeta,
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
    return error instanceof Error ? error.message : String(error);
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
