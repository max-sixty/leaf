/**
 * Draft 2020-12 JSON Schema validator trial over `@cfworker/json-schema` plus a Draft
 * 2020-12 meta-schema/subschema walker and Effect `Schema.toJsonSchemaDocument` normalizer.
 */
import {
  format as cfFormats,
  type OutputUnit,
  type Schema as CfSchema,
  Validator,
} from "@cfworker/json-schema";
import { Effect, Option, Predicate, Schema } from "effect";

export type JsonSchemaObject = Readonly<Record<string, unknown>>;
export type JsonSchema = JsonSchemaObject | boolean;

export const SUPPORTED_FORMATS = ["date-time", "regex", "uri"] as const;
const SUPPORTED_FORMAT_SET: ReadonlySet<string> = new Set(SUPPORTED_FORMATS);
const SIMPLE_TYPES: ReadonlySet<string> = new Set([
  "array",
  "boolean",
  "integer",
  "null",
  "number",
  "object",
  "string",
]);

export class SchemaCheckError extends Schema.TaggedError<
  SchemaCheckError,
  { readonly brand: unique symbol }
>()("SchemaCheckError", {
  keyword: Schema.String,
  message: Schema.String,
  path: Schema.String,
}) {}

export class SchemaValidationError extends Schema.TaggedError<
  SchemaValidationError,
  { readonly brand: unique symbol }
>()("SchemaValidationError", {
  field: Schema.String,
  rule: Schema.String,
  message: Schema.String,
}) {}

const RFC3339_RE =
  /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:([Zz])|([+-])(\d{2}):(\d{2}))$/;

/** Strict RFC 3339 timezone-aware instant check matching Python's `aware_instant`. */
export function isAwareDateTime(value: string): boolean {
  const m = RFC3339_RE.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const maxDay =
    month === 2
      ? leap
        ? 29
        : 28
      : month === 4 || month === 6 || month === 9 || month === 11
        ? 30
        : 31;
  if (month < 1 || month > 12 || day < 1 || day > maxDay) return false;
  if (Number(m[4]) > 23 || Number(m[5]) > 59 || Number(m[6]) > 59) return false;
  if (!m[7] && (Number(m[9]) > 23 || Number(m[10]) > 59)) return false;
  return true;
}

/** WHATWG absolute URL check matching `src/leaf/source/registry/schema.py:is_browser_url`. */
export function isBrowserUrl(value: string): boolean {
  return URL.canParse(value);
}

/** ECMAScript Unicode `RegExp` check matching `src/leaf/source/registry/schema.py:is_ecma_regex`. */
export function isEcmaRegex(value: string): boolean {
  try {
    new RegExp(value, "u");
    return true;
  } catch {
    return false;
  }
}

// Configure `@cfworker/json-schema` with Leaf's exact format checkers (its built-in
// `uri` follows RFC 3986 and accepts ports > 65535 that browser `new URL` rejects).
cfFormats["date-time"] = isAwareDateTime;
cfFormats.uri = isBrowserUrl;
cfFormats.regex = isEcmaRegex;

export interface KernelEventContract {
  readonly message?: boolean;
  readonly record: JsonSchemaObject & {
    readonly properties: Readonly<Record<string, unknown>>;
  };
}

/** Build Leaf's `leaf:` resource schemas matching `registry.schema.leaf_resources`. */
export function buildLeafResources(
  eventKinds: Readonly<Record<string, KernelEventContract>>,
  verbSchema: JsonSchemaObject,
): Readonly<Record<string, JsonSchemaObject>> {
  const events: Record<string, JsonSchemaObject> = {};
  const messages: Record<string, JsonSchemaObject> = {};

  for (const [kind, contract] of Object.entries(eventKinds)) {
    const { additionalProperties: _omit, ...openRecord } = contract.record;
    const eventId = `leaf:event/${kind}`;
    events[eventId] = { $id: eventId, ...openRecord };
    if (contract.message) {
      const messageId = `leaf:message/${kind}`;
      messages[messageId] = {
        ...events[eventId],
        $id: messageId,
        properties: { ...contract.record.properties, text: { type: "string" } },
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
        .map((id) => ({ $ref: id })),
    },
    "leaf:verb": { $id: "leaf:verb", ...verbSchema },
  };
}

// Draft 2020-12 keywords whose values are subschemas (never `const`, `enum`, `default`).
const DIRECT_SUBSCHEMA_KEYS = [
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
] as const;
const ARRAY_SUBSCHEMA_KEYS = ["allOf", "anyOf", "oneOf", "prefixItems"] as const;
const MAP_SUBSCHEMA_KEYS = [
  "$defs",
  "definitions",
  "dependentSchemas",
  "patternProperties",
  "properties",
] as const;
const NON_NEGATIVE_INT_KEYS = [
  "minLength",
  "maxLength",
  "minItems",
  "maxItems",
  "minProperties",
  "maxProperties",
  "minContains",
  "maxContains",
] as const;
const NUMBER_BOUND_KEYS = [
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
] as const;
const STRING_KEYWORDS = [
  "$id",
  "$schema",
  "$ref",
  "$dynamicRef",
  "$anchor",
  "$dynamicAnchor",
  "format",
  "pattern",
] as const;

const escapeSeg = (s: string) => s.replaceAll("~", "~0").replaceAll("/", "~1");
const unescapeSeg = (s: string) => s.replaceAll("~1", "/").replaceAll("~0", "~");
const isSchemaLike = (v: unknown): v is JsonSchema =>
  Predicate.isBoolean(v) || Predicate.isObject(v);

function isUniqueStringArray(v: unknown): boolean {
  if (!Array.isArray(v)) return false;
  const seen = new Set<string>();
  for (const item of v) {
    if (!Predicate.isString(item) || seen.has(item)) return false;
    seen.add(item);
  }
  return true;
}

/** Visit every direct object child subschema of a Draft 2020-12 schema object. */
function forEachChildSubschema(
  node: JsonSchemaObject,
  fn: (child: JsonSchemaObject, pathSegment: string) => boolean | void,
): void {
  for (const key of DIRECT_SUBSCHEMA_KEYS) {
    const child = node[key];
    if (Predicate.isObject(child) && fn(child, `/${escapeSeg(key)}`) === false) return;
  }
  for (const key of ARRAY_SUBSCHEMA_KEYS) {
    const list = node[key];
    if (Array.isArray(list)) {
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (Predicate.isObject(item) && fn(item, `/${escapeSeg(key)}/${i}`) === false)
          return;
      }
    }
  }
  for (const key of MAP_SUBSCHEMA_KEYS) {
    const map = node[key];
    if (Predicate.isObject(map)) {
      for (const [name, child] of Object.entries(map)) {
        if (
          Predicate.isObject(child) &&
          fn(child, `/${escapeSeg(key)}/${escapeSeg(name)}`) === false
        ) {
          return;
        }
      }
    }
  }
}

/** Walk every Draft 2020-12 subschema position, skipping `const`, `enum`, `default`, `examples`. */
export function walkSubschemas(
  root: unknown,
  visitor: (schema: JsonSchemaObject, pointer: string) => void,
  pointer = "",
): void {
  if (!Predicate.isObject(root)) return;
  visitor(root, pointer);
  forEachChildSubschema(root, (child, seg) => {
    walkSubschemas(child, visitor, `${pointer}${seg}`);
  });
}

function checkSubschemaKeywords(
  sub: JsonSchemaObject,
  pointer: string,
): SchemaCheckError | undefined {
  const fail = (keyword: string, message: string, suffix = keyword) =>
    new SchemaCheckError({ keyword, message, path: `${pointer}/${escapeSeg(suffix)}` });

  if (Object.hasOwn(sub, "type")) {
    const t = sub.type;
    if (Predicate.isString(t)) {
      if (!SIMPLE_TYPES.has(t))
        return fail("type", `invalid Draft 2020-12 type '${t}'`);
    } else if (Array.isArray(t) && t.length > 0) {
      const seen = new Set<string>();
      for (const item of t) {
        if (!Predicate.isString(item) || !SIMPLE_TYPES.has(item) || seen.has(item)) {
          return fail("type", `invalid type entry ${JSON.stringify(item)}`);
        }
        seen.add(item);
      }
    } else {
      return fail(
        "type",
        "type must be a valid JSON Schema type string or non-empty array",
      );
    }
  }
  if (Object.hasOwn(sub, "required") && !isUniqueStringArray(sub.required)) {
    return fail("required", "required must be an array of unique strings");
  }
  if (Object.hasOwn(sub, "enum") && !Array.isArray(sub.enum)) {
    return fail("enum", "enum must be an array");
  }
  if (Object.hasOwn(sub, "uniqueItems") && !Predicate.isBoolean(sub.uniqueItems)) {
    return fail("uniqueItems", "uniqueItems must be a boolean");
  }
  if (Object.hasOwn(sub, "multipleOf")) {
    const v = sub.multipleOf;
    if (!Predicate.isNumber(v) || !Number.isFinite(v) || v <= 0) {
      return fail("multipleOf", "multipleOf must be a finite number > 0");
    }
  }
  for (const key of NUMBER_BOUND_KEYS) {
    if (
      Object.hasOwn(sub, key) &&
      (!Predicate.isNumber(sub[key]) || !Number.isFinite(sub[key]))
    ) {
      return fail(key, `${key} must be a finite number`);
    }
  }
  for (const key of NON_NEGATIVE_INT_KEYS) {
    const v = sub[key];
    if (
      Object.hasOwn(sub, key) &&
      (!Predicate.isNumber(v) || !Number.isInteger(v) || v < 0)
    ) {
      return fail(key, `${key} must be a non-negative integer`);
    }
  }
  for (const key of STRING_KEYWORDS) {
    if (Object.hasOwn(sub, key) && !Predicate.isString(sub[key])) {
      return fail(key, `${key} must be a string`);
    }
  }
  for (const key of DIRECT_SUBSCHEMA_KEYS) {
    if (Object.hasOwn(sub, key) && !isSchemaLike(sub[key])) {
      return fail(key, `${key} must be a JSON Schema object or boolean`);
    }
  }
  for (const key of ARRAY_SUBSCHEMA_KEYS) {
    if (Object.hasOwn(sub, key)) {
      const list = sub[key];
      if (!Array.isArray(list) || list.length === 0 || !list.every(isSchemaLike)) {
        return fail(key, `${key} must be a non-empty array of JSON Schemas`);
      }
    }
  }
  for (const key of MAP_SUBSCHEMA_KEYS) {
    if (Object.hasOwn(sub, key)) {
      const map = sub[key];
      if (!Predicate.isObject(map) || !Object.values(map).every(isSchemaLike)) {
        return fail(key, `${key} must be an object mapping names to JSON Schemas`);
      }
    }
  }
  if (Object.hasOwn(sub, "dependentRequired")) {
    const dep = sub.dependentRequired;
    if (!Predicate.isObject(dep) || !Object.values(dep).every(isUniqueStringArray)) {
      return fail(
        "dependentRequired",
        "dependentRequired values must be arrays of unique strings",
      );
    }
  }
  if (Predicate.isString(sub.format) && !SUPPORTED_FORMAT_SET.has(sub.format)) {
    return fail(
      "format",
      `format '${sub.format}' is not one Leaf checks; it checks ${JSON.stringify(SUPPORTED_FORMATS)}`,
    );
  }
  if (Predicate.isString(sub.pattern) && !isEcmaRegex(sub.pattern)) {
    return fail(
      "format",
      `invalid ECMAScript Unicode regular expression: ${sub.pattern}`,
      "pattern",
    );
  }
  if (Predicate.isObject(sub.patternProperties)) {
    for (const patternKey of Object.keys(sub.patternProperties)) {
      if (!isEcmaRegex(patternKey)) {
        return new SchemaCheckError({
          keyword: "format",
          message: `invalid ECMAScript Unicode patternProperties key: ${patternKey}`,
          path: `${pointer}/patternProperties/${escapeSeg(patternKey)}`,
        });
      }
    }
  }
  return undefined;
}

/** Draft 2020-12 schema check narrowed to Leaf's formats and ECMAScript regexes. */
export const checkSchema = Effect.fn("schemaTrial.checkSchema")(function* (
  schema: unknown,
): Effect.fn.Return<void, SchemaCheckError> {
  if (!isSchemaLike(schema)) {
    return yield* new SchemaCheckError({
      keyword: "schema",
      message: "schema must be an object or boolean",
      path: "",
    });
  }
  if (Predicate.isBoolean(schema)) return;
  let failure: SchemaCheckError | undefined;
  walkSubschemas(schema, (sub, pointer) => {
    if (!failure) failure = checkSubschemaKeywords(sub, pointer);
  });
  if (failure) return yield* failure;
});

interface IndexedResource {
  readonly schema: JsonSchemaObject;
  readonly anchors: Set<string>;
  readonly dynamicAnchors: Set<string>;
}

const stripFragment = (uri: string) => {
  const hash = uri.indexOf("#");
  return hash === -1 ? uri : uri.slice(0, hash);
};

function resolveBaseUri(ref: string, base: string): string {
  if (!base) return ref;
  try {
    return new URL(ref, base).href;
  } catch {
    return ref;
  }
}

function indexResourceGraph(
  root: JsonSchemaObject,
  external?: Readonly<Record<string, JsonSchemaObject>>,
): Map<string, IndexedResource> {
  const graph = new Map<string, IndexedResource>();
  const register = (doc: JsonSchemaObject, defaultUri: string): void => {
    const collect = (
      node: JsonSchemaObject,
      uri: string,
      res: IndexedResource,
    ): void => {
      let curUri = uri;
      let curRes = res;
      if (Predicate.isString(node.$id) && node.$id.length > 0) {
        const nextUri = stripFragment(resolveBaseUri(node.$id, uri));
        if (nextUri !== uri) {
          curUri = nextUri;
          curRes = { schema: node, anchors: new Set(), dynamicAnchors: new Set() };
          graph.set(curUri, curRes);
        }
      }
      if (Predicate.isString(node.$anchor)) curRes.anchors.add(node.$anchor);
      if (Predicate.isString(node.$dynamicAnchor)) {
        curRes.dynamicAnchors.add(node.$dynamicAnchor);
        curRes.anchors.add(node.$dynamicAnchor);
      }
      forEachChildSubschema(node, (child) => {
        collect(child, curUri, curRes);
      });
    };

    const declaredId = Predicate.isString(doc.$id)
      ? stripFragment(doc.$id)
      : defaultUri;
    const entry: IndexedResource = {
      schema: doc,
      anchors: new Set(),
      dynamicAnchors: new Set(),
    };
    graph.set(defaultUri, entry);
    if (declaredId) graph.set(declaredId, entry);
    collect(doc, declaredId, entry);
  };

  register(root, "");
  if (external) {
    for (const [uri, res] of Object.entries(external))
      register(res, stripFragment(uri));
  }
  return graph;
}

function lookupJsonPointer(target: unknown, pointer: string): boolean {
  if (pointer === "") return true;
  if (!pointer.startsWith("/")) return false;
  let current: unknown = target;
  for (const rawPart of pointer.slice(1).split("/")) {
    const part = unescapeSeg(decodeURIComponent(rawPart));
    if (Array.isArray(current)) {
      const idx = Number(part);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) return false;
      current = current[idx];
    } else if (Predicate.isObject(current) && Object.hasOwn(current, part)) {
      current = current[part];
    } else {
      return false;
    }
  }
  return true;
}

/** Return the first operative `$ref` or `$dynamicRef` missing from the schema graph. */
export function unresolvedSchemaReference(
  schema: JsonSchemaObject,
  resources?: Readonly<Record<string, JsonSchemaObject>>,
): Option.Option<string> {
  const graph = indexResourceGraph(schema, resources);
  const rootBase = Predicate.isString(schema.$id) ? stripFragment(schema.$id) : "";

  const canResolve = (
    ref: string,
    baseUri: string,
    isDynamic: boolean,
    dynamicScope: ReadonlySet<string>,
  ): boolean => {
    const hash = ref.indexOf("#");
    const rawUri = hash === -1 ? ref : ref.slice(0, hash);
    const fragment = hash === -1 ? "" : ref.slice(hash + 1);
    const resolvedUri =
      rawUri === "" ? baseUri : stripFragment(resolveBaseUri(rawUri, baseUri));
    const resource = graph.get(resolvedUri);
    if (!resource) return false;
    if (fragment === "") return true;
    if (fragment.startsWith("/")) return lookupJsonPointer(resource.schema, fragment);
    return isDynamic
      ? resource.dynamicAnchors.has(fragment) ||
          dynamicScope.has(fragment) ||
          resource.anchors.has(fragment)
      : resource.anchors.has(fragment);
  };

  let missing: string | undefined;
  const visit = (
    node: JsonSchemaObject,
    baseUri: string,
    dynamicScope: ReadonlySet<string>,
  ): void => {
    if (missing !== undefined) return;
    let nextBase = baseUri;
    let nextDynamic = dynamicScope;
    if (Predicate.isString(node.$id) && node.$id.length > 0) {
      nextBase = stripFragment(resolveBaseUri(node.$id, baseUri));
      const res = graph.get(nextBase);
      if (res && res.dynamicAnchors.size > 0) {
        nextDynamic = new Set([...dynamicScope, ...res.dynamicAnchors]);
      }
    }
    if (
      Predicate.isString(node.$ref) &&
      !canResolve(node.$ref, nextBase, false, nextDynamic)
    ) {
      missing = node.$ref;
      return;
    }
    if (
      Predicate.isString(node.$dynamicRef) &&
      !canResolve(node.$dynamicRef, nextBase, true, nextDynamic)
    ) {
      missing = node.$dynamicRef;
      return;
    }
    forEachChildSubschema(node, (child) => {
      visit(child, nextBase, nextDynamic);
      return missing === undefined;
    });
  };

  visit(schema, rootBase, graph.get(rootBase)?.dynamicAnchors ?? new Set());
  return missing === undefined ? Option.none() : Option.some(missing);
}

const validatorCache = new Map<string, Validator>();

function pickSpecificError(errors: ReadonlyArray<OutputUnit>): SchemaValidationError {
  let bestIdx = 0;
  for (let i = 0; i < errors.length; i++) {
    if (errors[i]!.instanceLocation.length >= errors[bestIdx]!.instanceLocation.length)
      bestIdx = i;
  }
  const best = errors[bestIdx];
  if (!best) {
    return new SchemaValidationError({
      field: "",
      rule: "validation",
      message: "instance failed validation",
    });
  }
  const prev = bestIdx > 0 ? errors[bestIdx - 1] : undefined;
  const field = best.instanceLocation.startsWith("#")
    ? best.instanceLocation.slice(1)
    : best.instanceLocation;
  const isClosedPropertyFalse =
    best.keyword === "false" &&
    prev !== undefined &&
    (prev.keyword === "unevaluatedProperties" ||
      prev.keyword === "additionalProperties");
  return new SchemaValidationError({
    field,
    rule: isClosedPropertyFalse ? prev.keyword : best.keyword,
    message: isClosedPropertyFalse ? prev.error : best.error,
  });
}

/** Build and cache a synchronous Draft 2020-12 validator for `schema`. */
export const compileValidator = Effect.fn("schemaTrial.compileValidator")(function* (
  schema: JsonSchema,
  resources?: Readonly<Record<string, JsonSchemaObject>>,
): Effect.fn.Return<Validator, SchemaCheckError> {
  const key = JSON.stringify([schema, resources ? Object.keys(resources).sort() : []]);
  const cached = validatorCache.get(key);
  if (cached) return cached;

  yield* checkSchema(schema);
  if (Predicate.isObject(schema)) {
    const missing = unresolvedSchemaReference(schema, resources);
    if (Option.isSome(missing)) {
      return yield* new SchemaCheckError({
        keyword: "$ref",
        message: `Unresolvable reference: ${missing.value}`,
        path: "",
      });
    }
  }

  return yield* Effect.try({
    try: () => {
      const validator = new Validator(schema as CfSchema | boolean, "2020-12", false);
      if (resources) {
        for (const [id, resource] of Object.entries(resources)) {
          validator.addSchema(resource as CfSchema, id);
        }
      }
      validatorCache.set(key, validator);
      return validator;
    },
    catch: (cause) =>
      new SchemaCheckError({
        keyword: "compile",
        message: cause instanceof Error ? cause.message : String(cause),
        path: "",
      }),
  });
});

/** Validate `instance` against `schema` using Leaf's Draft 2020-12 validator. */
export const validateInstance = Effect.fn("schemaTrial.validateInstance")(function* (
  schema: JsonSchema,
  instance: unknown,
  resources?: Readonly<Record<string, JsonSchemaObject>>,
): Effect.fn.Return<void, SchemaCheckError | SchemaValidationError> {
  const validator = yield* compileValidator(schema, resources);
  const result = validator.validate(instance);
  if (result.valid) return;
  return yield* pickSpecificError(result.errors);
});

function enumImpliesType(values: ReadonlyArray<unknown>, typeName: string): boolean {
  if (values.length === 0) return false;
  return values.every((item) =>
    typeName === "string"
      ? Predicate.isString(item)
      : typeName === "boolean"
        ? Predicate.isBoolean(item)
        : typeName === "number"
          ? Predicate.isNumber(item)
          : typeName === "integer"
            ? Predicate.isNumber(item) && Number.isInteger(item)
            : typeName === "null"
              ? Predicate.isNull(item)
              : false,
  );
}

function normalizeNode(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeNode);
  if (!Predicate.isObject(value)) return value;

  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (key === "additionalProperties" && raw === true) continue;
    if (
      key === "type" &&
      Predicate.isString(raw) &&
      Array.isArray(value.enum) &&
      enumImpliesType(value.enum, raw)
    ) {
      continue;
    }
    if (
      value.type === "integer" &&
      ((key === "minimum" && raw === Number.MIN_SAFE_INTEGER) ||
        (key === "maximum" && raw === Number.MAX_SAFE_INTEGER))
    ) {
      continue;
    }
    out[key] =
      key === "const" || key === "enum"
        ? raw
        : key === "properties" ||
            key === "$defs" ||
            key === "dependentSchemas" ||
            key === "patternProperties"
          ? Predicate.isObject(raw)
            ? Object.fromEntries(
                Object.entries(raw).map(([k, v]) => [k, normalizeNode(v)]),
              )
            : raw
          : normalizeNode(raw);
  }
  return out;
}

/**
 * Emit a flat Draft 2020-12 JSON Schema from an Effect `Schema` normalized to match
 * `build/browser/protocol.mjs` (`protocolBreaks`) without bumping a record's `since`.
 */
export function normalizeEffectJsonSchema(
  schema: Schema.Top,
  options?: Schema.ToJsonSchemaOptions,
): JsonSchemaObject {
  const doc = Schema.toJsonSchemaDocument(schema, options);
  const normalized = normalizeNode(doc.schema);
  const base: Record<string, unknown> = Predicate.isObject(normalized)
    ? { ...normalized }
    : {};
  const defEntries = Object.entries(doc.definitions);
  if (defEntries.length > 0) {
    base.$defs = Object.fromEntries(
      defEntries.map(([name, def]) => [name, normalizeNode(def)]),
    );
  }
  return base;
}
