/**
 * Pure layer registry contract, merging, completion, validation, and stamping.
 *
 * Pure synchronous TypeScript using Effect v4 `Schema` for declaration and
 * layer-fact decoding (one definition yielding both TypeScript types and
 * validation), typed discriminated-union findings with no exception-based
 * control flow, and `@cfworker/json-schema` (`server/source/schema.ts`) only
 * for dynamic user-authored Draft 2020-12 JSON Schemas.
 *
 * Composition follows one strict order: merge raw declarations -> resolve
 * `$modules` -> complete defaults -> validate declaration structure -> stamp
 * derived attribute constraints -> validate cross-declaration relations ->
 * derive states, decisions, retractions, and goals.
 */
import { Equal, Predicate, Result, Schema, SchemaIssue } from "effect";
import browserRegistryJson from "../../browser/registry.json";
import defaultKernelRegistry from "../../browser/runtime/kernel-registry.json";
import {
  RefusedError,
  type SourceFinding,
  type StructuredFinding,
  formatFindingText,
  formatQuoted,
} from "../platform/refusals";
import {
  checkSchema,
  dereferenceSchema,
  type JsonSchema,
  type JsonSchemaObject,
  mapSubschemas,
  SchemaError,
  type SchemaPathSegment,
  type SchemaReading,
  schemaReading,
  unresolvedSchemaReference,
} from "./schema";

export type RegistryObject = Record<string, unknown>;

interface EventClause {
  readonly text: string;
  readonly when?: unknown;
}

export interface KernelEventKindSpec {
  readonly record: JsonSchemaObject;
  readonly verb_writer?: "user" | "agent" | undefined;
  readonly message?: boolean | undefined;
  readonly [key: string]: unknown;
}

export interface DataContractSpec {
  readonly description: string;
  readonly schema: JsonSchemaObject;
  readonly instructions?: Readonly<Record<string, string>> | undefined;
  readonly records?:
    | { readonly items: string; readonly key: string }
    | null
    | undefined;
  readonly resources?: ReadonlyArray<string> | undefined;
  readonly [key: string]: unknown;
}

interface DecisionEntry {
  readonly verb: string;
  readonly retires: Readonly<Record<string, ReadonlyArray<string>>>;
}

export interface StateDefinition {
  readonly origin: string;
  readonly unit: string;
  readonly record: RecordSpec | null;
  readonly creates: null;
  readonly decides: boolean;
  readonly detail: JsonSchema;
}

interface StampedStateEntry {
  readonly writer: "user" | "agent";
  readonly definition: StateDefinition;
}

export interface ComposedRegistry {
  readonly $events: {
    readonly protocol: number;
    readonly kinds: Readonly<Record<string, KernelEventKindSpec>>;
    readonly handling: Readonly<Record<string, ReadonlyArray<EventClause>>>;
    readonly answering: Readonly<Record<string, ReadonlyArray<EventClause>>>;
    readonly ownership: {
      readonly derived: ReadonlyArray<string>;
      readonly browser_discard: ReadonlyArray<string>;
    };
    readonly [key: string]: unknown;
  };
  readonly $data: {
    readonly description: string;
    readonly contracts: Readonly<Record<string, DataContractSpec>>;
  };
  readonly $languages: {
    readonly names: ReadonlyArray<string>;
    readonly paths: Readonly<Record<string, string>>;
    readonly [key: string]: unknown;
  };
  readonly $tones: {
    readonly names: ReadonlyArray<string>;
    readonly [key: string]: unknown;
  };
  readonly $reactions: {
    readonly emoji: ReadonlyArray<string>;
    readonly [key: string]: unknown;
  };
  readonly $modules: Readonly<Record<string, string>>;
  readonly $decisions: Readonly<Record<string, DecisionEntry>>;
  readonly $states: Readonly<
    Record<string, Readonly<Record<string, StampedStateEntry>>>
  >;
  readonly $layer: {
    readonly packages: ReadonlyArray<string>;
    readonly identity?: string | undefined;
  };
  readonly $passages: typeof defaultKernelRegistry.$passages;
  readonly $names: typeof defaultKernelRegistry.$names;
  readonly $marks: typeof defaultKernelRegistry.$marks;
  readonly $authored: typeof defaultKernelRegistry.$authored;
  readonly [key: string]: unknown;
}

export interface PageRegistry {
  readonly registry: ComposedRegistry;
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
const RETRACTIONS = { user: "restated", agent: "overruled" } as const;
export const GOAL_ATTRIBUTE = "goal";
export const NAME_ATTRIBUTE = "label";
const ID_REQUIRING_KEYS = [
  "verbs",
  "awaits",
  "views",
  "reading-role",
  "visual",
] as const;

const WIDGET_NAME_RE = new RegExp(`^${WIDGET_NAME}$`, "u");
const EMOJI_RE = new RegExp(
  defaultKernelRegistry.$events.kinds.comment.record.properties.emoji.pattern,
  "u",
);
const IDENTITY_SCHEMA: JsonSchemaObject = { type: "string", minLength: 1 };

const LEAF_IDIOMS: Readonly<Record<string, RegistryObject>> = Object.fromEntries(
  Object.entries(browserRegistryJson).flatMap(([name, entry]) =>
    !name.startsWith("$") && !WIDGET_NAME_RE.test(name) && Predicate.isObject(entry)
      ? [[name, entry] as const]
      : [],
  ),
);

/** Fresh deep clone of the kernel registry (`browser/runtime/kernel-registry.json`). */
export const kernelRegistry = (): RegistryObject =>
  structuredClone(defaultKernelRegistry);

/** Minimal valid `ComposedRegistry` containing only kernel sections and no widgets. */
export const EMPTY_COMPOSED_REGISTRY: ComposedRegistry = {
  ...(structuredClone(defaultKernelRegistry) as RegistryObject),
  $events: {
    ...(structuredClone(defaultKernelRegistry.$events) as RegistryObject),
    protocol: defaultKernelRegistry.$events.protocol,
    kinds: defaultKernelRegistry.$events.kinds as Readonly<
      Record<string, KernelEventKindSpec>
    >,
    handling: {},
    answering: {},
    ownership: defaultKernelRegistry.$events.ownership,
  },
  $data: { description: "", contracts: {} },
  $languages: { names: [], paths: {} },
  $tones: { names: [] },
  $reactions: { emoji: [] },
  $modules: {},
  $decisions: {},
  $states: {},
  $layer: { packages: [] },
  $passages: defaultKernelRegistry.$passages,
  $names: defaultKernelRegistry.$names,
  $marks: defaultKernelRegistry.$marks,
  $authored: defaultKernelRegistry.$authored,
};

export const leafIdioms = (): Readonly<Record<string, RegistryObject>> => LEAF_IDIOMS;

export const kernelEventKinds = (): Readonly<Record<string, KernelEventKindSpec>> =>
  defaultKernelRegistry.$events.kinds as Readonly<Record<string, KernelEventKindSpec>>;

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
    .filter(([, contract]) => Predicate.isString(contract.verb_writer))
    .map(([kind, contract]) => [kind, contract.verb_writer!]),
);

export const verbWriters = (): Readonly<Record<string, "user" | "agent">> =>
  VERB_WRITERS;

// --- Effect Schemas for declarations and layer facts (types + validation) ---

const pattern = (re: RegExp) =>
  Schema.String.pipe(Schema.check(Schema.isPattern(re, { keyword: "pattern" })));
const nonEmptyArray = <S extends Schema.Top>(item: S) =>
  Schema.Array(item).pipe(Schema.check(Schema.isMinLength(1)));
const keyedRecord = <V extends Schema.Top>(key: Schema.Top, value: V) =>
  Schema.Record(Schema.String, value).pipe(Schema.check(Schema.isPropertyNames(key)));
const nonEmptyRecord = <V extends Schema.Top>(key: Schema.Top, value: V) =>
  Schema.Record(Schema.String, value).pipe(
    Schema.check(Schema.isMinProperties(1), Schema.isPropertyNames(key)),
  );

const HtmlName = pattern(new RegExp(`^${HTML_NAME}$`, "u"));
const WidgetName = pattern(WIDGET_NAME_RE);
const DataContractName = pattern(new RegExp(`^${DATA_CONTRACT_NAME}$`, "u"));
const PropertyIdent = pattern(/^[a-z][A-Za-z0-9]*$/u);
const NonBlank = pattern(/\S/u);
const PlainObject = Schema.Record(Schema.String, Schema.Unknown);
const EmptyObject = PlainObject.pipe(
  Schema.check(Schema.isMaxProperties(0, { expected: "an empty object" })),
);
const OptTrue = Schema.optionalKey(Schema.Literal(true));
const OptHtml = Schema.optionalKey(HtmlName);
const OptNonBlank = Schema.optionalKey(NonBlank);

const AwaitingConditionSchema = nonEmptyRecord(
  HtmlName,
  nonEmptyArray(Schema.Union([Schema.String, Schema.Boolean])),
);
export type AwaitingCondition = typeof AwaitingConditionSchema.Type;

const ConditionalTrue = Schema.Union([
  Schema.Literal(true),
  Schema.Struct({ when: AwaitingConditionSchema }),
]);

const RecordSpecSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("attribute"), attr: HtmlName }),
  Schema.Struct({ kind: Schema.Literal("position"), within: WidgetName }),
  Schema.Struct({ kind: Schema.Literal("body") }),
  Schema.Struct({ kind: Schema.Literal("value"), attr: HtmlName }),
]).annotate({
  expected: 'a record spec with kind "attribute", "position", "body", or "value"',
});
export type RecordSpec = typeof RecordSpecSchema.Type;

const VerbDetailSpecSchema = Schema.Struct({
  type: Schema.Literal("object"),
  properties: Schema.optionalKey(Schema.Unknown),
  required: Schema.optionalKey(Schema.Unknown),
  additionalProperties: Schema.Literal(false),
});
type VerbDetailSpec = typeof VerbDetailSpecSchema.Type;

const VerbSpecSchema = Schema.Struct({
  unit: Schema.NonEmptyString,
  detail: Schema.optionalKey(VerbDetailSpecSchema),
  record: Schema.optionalKey(RecordSpecSchema),
  writer: Schema.optionalKey(Schema.Literal("agent")),
  attention: OptTrue,
  unsent: OptTrue,
  decides: OptTrue,
  withdraws: OptHtml,
  contract: Schema.optionalKey(
    Schema.Struct({ field: Schema.NonEmptyString, attribute: HtmlName }),
  ),
  text: OptTrue,
  words: OptTrue,
}).pipe(
  Schema.check(
    Schema.makeFilter((v) => {
      if (v.attention && v.unsent) {
        return "verb cannot declare both `attention` and `unsent`";
      }
      if (v.withdraws !== undefined && !v.decides) {
        return "`withdraws` requires `decides: true`";
      }
      if (v.words && v.record === undefined) return "`words` requires `record`";
      if (v.record !== undefined) {
        if (v.detail !== undefined || v.contract !== undefined || v.decides) {
          return "recorded verb cannot declare `detail`, `contract`, or `decides`";
        }
      } else if (v.detail === undefined) {
        return "verb must declare `detail` or `record`";
      }
      if (v.writer === "agent") {
        if (
          v.record === undefined ||
          (v.record.kind !== "attribute" && v.record.kind !== "value")
        ) {
          return "agent verb requires an `attribute` or `value` record";
        }
        if (v.words) return "agent verb cannot declare `words`";
      } else if (v.text) {
        return "user verb cannot declare `text`";
      }
      return undefined;
    }),
  ),
);
export type VerbSpec = typeof VerbSpecSchema.Type;

const InputSpecSchema = Schema.Struct({
  contract: DataContractName,
  source: OptHtml,
  reference: OptHtml,
  property: Schema.optionalKey(
    PropertyIdent.pipe(
      Schema.check(
        Schema.makeFilter((p) =>
          p === "state" ? '`property` cannot be `"state"`' : undefined,
        ),
      ),
    ),
  ),
}).pipe(
  Schema.check(
    Schema.makeFilter((s) =>
      s.source !== undefined || s.reference !== undefined
        ? undefined
        : "input must declare `source` or `reference`",
    ),
  ),
);
export type InputSpec = typeof InputSpecSchema.Type;

const AttributesSchemaDef = Schema.StructWithRest(
  Schema.Struct({
    properties: Schema.optionalKey(PlainObject),
    required: Schema.optionalKey(Schema.Array(Schema.String)),
    additionalProperties: Schema.optionalKey(Schema.Unknown),
  }),
  [PlainObject],
);
type AttributesSchema = typeof AttributesSchemaDef.Type;

const ElementDeclarationSchema = Schema.Struct({
  description: NonBlank,
  attributes: AttributesSchemaDef,
  content: Schema.optionalKey(
    Schema.Literals(["markup", "members", "data", "markdown", "empty"]),
  ),
  verbs: Schema.optionalKey(nonEmptyRecord(HtmlName, VerbSpecSchema)),
  awaits: Schema.optionalKey(
    Schema.Struct({
      when: Schema.optionalKey(AwaitingConditionSchema),
      submits: OptTrue,
      value: HtmlName,
      all: OptHtml,
      receipt: OptTrue,
    }),
  ),
  "retired-when": OptHtml,
  exhibit: Schema.optionalKey(ConditionalTrue),
  owners: Schema.optionalKey(nonEmptyArray(WidgetName)),
  refers: Schema.optionalKey(nonEmptyRecord(HtmlName, EmptyObject)),
  "reading-role": Schema.optionalKey(Schema.Literals(["pane", "group"])),
  verbatim: OptTrue,
  shadow: OptTrue,
  inline: OptTrue,
  visual: Schema.optionalKey(
    Schema.Union([
      Schema.Literal("whole"),
      Schema.Struct({
        prefixes: Schema.UniqueArray(pattern(/^\S+$/u)).pipe(
          Schema.check(Schema.isMinLength(1)),
        ),
      }),
    ]),
  ),
  views: Schema.optionalKey(Schema.Struct({ members: Schema.NonEmptyString })),
  space: Schema.optionalKey(Schema.Literals(["content", "wide", "available"])),
  bound: Schema.optionalKey(Schema.Literals(["start", "end"])),
  flow: Schema.optionalKey(ConditionalTrue),
  inputs: Schema.optionalKey(nonEmptyRecord(HtmlName, InputSpecSchema)),
  outputs: Schema.optionalKey(
    nonEmptyRecord(PropertyIdent, Schema.Struct({ contract: DataContractName })),
  ),
  example: OptNonBlank,
  instructions: OptNonBlank,
}).pipe(
  Schema.check(
    Schema.makeFilter(
      (d) =>
        d["retired-when"] === undefined || d.owners !== undefined
          ? undefined
          : "`retired-when` requires `owners`",
      { keyword: "dependentRequired" },
    ),
  ),
);
export type ElementDeclaration = typeof ElementDeclarationSchema.Type;

const ClausesSchema = nonEmptyArray(
  Schema.Struct({ text: NonBlank, when: Schema.optionalKey(Schema.Unknown) }),
);

const LayerFactsSchema = Schema.StructWithRest(
  Schema.Struct({
    $events: Schema.StructWithRest(
      Schema.Struct({
        kinds: PlainObject,
        handling: Schema.Record(Schema.String, ClausesSchema),
        answering: Schema.Record(Schema.String, ClausesSchema),
      }),
      [PlainObject],
    ),
    $languages: Schema.StructWithRest(
      Schema.Struct({
        names: Schema.UniqueArray(Schema.String),
        paths: Schema.Record(Schema.String, Schema.String),
      }),
      [PlainObject],
    ),
    $tones: Schema.StructWithRest(
      Schema.Struct({ names: Schema.UniqueArray(Schema.String) }),
      [PlainObject],
    ),
    $data: Schema.Struct({
      description: Schema.NonEmptyString,
      contracts: keyedRecord(
        DataContractName,
        Schema.Struct({
          description: Schema.NonEmptyString,
          schema: PlainObject,
          instructions: Schema.optionalKey(keyedRecord(HtmlName, NonBlank)),
          records: Schema.optionalKey(
            Schema.NullOr(
              Schema.Struct({
                items: Schema.NonEmptyString,
                key: Schema.NonEmptyString,
              }),
            ),
          ),
          resources: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
        }),
      ),
    }),
    $reactions: Schema.StructWithRest(
      Schema.Struct({ emoji: Schema.UniqueArray(pattern(EMOJI_RE)) }),
      [PlainObject],
    ),
  }),
  [PlainObject],
);
type LayerFacts = typeof LayerFactsSchema.Type;

const STRICT = { onExcessProperty: "error" } as const;
const decodeElementDeclaration = Schema.decodeUnknownResult(
  ElementDeclarationSchema,
  STRICT,
);
const decodeLayerFacts = Schema.decodeUnknownResult(LayerFactsSchema, {
  ...STRICT,
  errors: "all",
});

const FILTER_KEYWORDS: Readonly<Record<string, string>> = {
  "effect/schema/isMinLength": "minLength",
  "effect/schema/isMinProperties": "minProperties",
  "effect/schema/isMaxProperties": "maxProperties",
  "effect/schema/isUnique": "uniqueItems",
};

const filterRepId = (issue: SchemaIssue.Filter): string | undefined => {
  const rep = issue.filter.annotations?.["representation"];
  return Predicate.isObject(rep) && Predicate.isString(rep["id"])
    ? rep["id"]
    : undefined;
};

const pathSegment = (
  seg: PropertyKey | { readonly key: PropertyKey },
): SchemaPathSegment => {
  const key = typeof seg === "object" && seg !== null && "key" in seg ? seg.key : seg;
  return typeof key === "number" ? key : String(key);
};

const formatBaseIssue = SchemaIssue.makeFormatterStandardSchemaV1();
const formatStdIssue = SchemaIssue.makeFormatterStandardSchemaV1({
  checkHook: (issue) => {
    if (filterRepId(issue) === "effect/schema/isPropertyNames") {
      const inner = formatBaseIssue(issue.issue).issues[0];
      if (inner !== undefined && inner.path?.[0] !== undefined) {
        const name = String(pathSegment(inner.path[0]));
        return `Invalid property name ${JSON.stringify(name)}: ${inner.message}`;
      }
    }
    return SchemaIssue.defaultCheckHook(issue);
  },
});

const issueKeyword = (issue: SchemaIssue.Issue): string => {
  let cur: SchemaIssue.Issue = issue;
  while (true) {
    if (cur._tag === "Pointer") cur = cur.issue;
    else if (cur._tag === "Composite") cur = cur.issues[0];
    else if (cur._tag === "AnyOf" && cur.issues.length === 1) cur = cur.issues[0]!;
    else if (cur._tag === "Filter" && cur.issue._tag !== "InvalidValue")
      cur = cur.issue;
    else break;
  }
  switch (cur._tag) {
    case "MissingKey":
      return "required";
    case "UnexpectedKey":
      return "additionalProperties";
    case "InvalidType":
      return cur.ast._tag === "Literal" ? "const" : "type";
    case "Filter": {
      const annotated = cur.filter.annotations?.["keyword"];
      if (Predicate.isString(annotated)) return annotated;
      const repId = filterRepId(cur);
      return (repId !== undefined ? FILTER_KEYWORDS[repId] : undefined) ?? "filter";
    }
    case "AnyOf":
      return cur.ast.types.every((t) => t._tag === "Literal") ? "enum" : "anyOf";
    default:
      return "validation";
  }
};

const schemaIssueReading = (issue: SchemaIssue.Issue): SchemaReading => {
  const first = formatStdIssue(issue).issues[0]!;
  const path: Array<SchemaPathSegment> = (first.path ?? []).map(pathSegment);
  const keyword = issueKeyword(issue);
  if (keyword === "required") {
    const missing = path.pop();
    if (missing !== undefined) {
      return {
        keyword,
        path,
        reason: `Missing required property ${JSON.stringify(String(missing))}`,
      };
    }
  }
  return { keyword, path, reason: first.message };
};

// --- Typed discriminated-union findings (single definition for types + messages) ---

export const GUARANTEES = {
  declared: "each widget's declaration means one thing to every part of Leaf",
  selected: "the page draws with the packages it selected",
  shows: "the user sees what the agent wrote",
  readAsWritten: "the user's recorded decisions are read as they were written",
  captured: "each revision draws every file it names, the same wherever it is shown",
  confined: "no file from outside the page enters a revision or its export",
} as const;

const MOVE_UNDER_PAGE =
  "move the file into page/ beside index.html and name it by that path, such as page/style.css or page/app.js";

export const quoteSingle = (value: string): string =>
  `'${value.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
const formatJsonPath = (path: ReadonlyArray<SchemaPathSegment>): string => {
  let out = "";
  for (const step of path) {
    out += typeof step === "number" ? `[${step}]` : `.${step}`;
  }
  return out.startsWith(".") ? out.slice(1) : out || "registry";
};

type DeclaredMeta = { readonly registry?: string };
type CaptureMeta = { readonly file?: string; readonly specifier?: string };

interface FindingTemplate<V> {
  readonly keeps: string;
  readonly say: (at: string, v: V) => string;
}

const declared = <V extends object = Record<never, never>>(
  words: (v: V) => string,
  keeps: string = GUARANTEES.declared,
): FindingTemplate<V & DeclaredMeta> => ({
  keeps,
  say: (at, v) => {
    const body = at.length > 0 ? `${at} ${words(v)}` : words(v);
    return v.registry !== undefined ? `${v.registry}: ${body}` : body;
  },
});

const capture = <V extends object = Record<never, never>>(
  words: (v: V) => string,
  keeps: string = GUARANTEES.captured,
): FindingTemplate<V & CaptureMeta> => ({
  keeps,
  say: (_at, v) => {
    const file = v.file !== undefined ? `${v.file}: ` : "";
    const spec = v.specifier !== undefined ? `${JSON.stringify(v.specifier)}: ` : "";
    return `${file}${spec}${words(v)}`;
  },
});

const plain = <V extends object>(
  say: (v: V) => string,
  keeps: string,
): FindingTemplate<V> => ({ keeps, say: (_at, v) => say(v) });

const DATA_INPUT_REASONS = {
  inputs:
    "its body is the text of its `value` input when the markup binds none, so content: data takes at most one `value` input",
  words: "content: markdown takes no `value` input, since its body is its words",
  state:
    "its body is the text of its `value` input when the markup binds none, so content: data takes no `value` input with a body record, whose body is its state",
} as const;

const CAPTURE_FINDING_TEMPLATES = {
  "dependency-url": capture(
    (v: { readonly error: string }) => `invalid dependency URL: ${v.error}`,
  ),
  "dependency-not-local": capture(
    () =>
      "dependency must be a local URL (module URLs have no query or fragment), or an http(s) URL",
  ),
  "dependency-escapes": capture(
    () => "dependency escapes the page",
    GUARANTEES.confined,
  ),
  "dependency-outside-page": capture(
    () =>
      `a page's own files (stylesheets, scripts, images, data) live under page/ or media/; ${MOVE_UNDER_PAGE}`,
  ),
  "dependency-symlink": capture(
    () => "dependency escapes its source directory through a symlink",
    GUARANTEES.confined,
  ),
  "dependency-unreadable": capture(
    (v: { readonly error: string }) => `cannot capture dependency: ${v.error}`,
  ),
  "module-type": capture(() => "a module dependency must be JavaScript or JSON"),
  "module-outside-page": capture(
    () =>
      `a module the page imports is a public entry point such as /runtime/widget-api.js, a declared layer widget module under /widgets/, an http(s) URL, or the page's own file under page/; ${MOVE_UNDER_PAGE}`,
  ),
  "script-not-utf8": capture(() => "JavaScript is not UTF-8"),
  "stylesheet-type": capture(() => "a stylesheet dependency must have CSS MIME type"),
  "css-not-utf8": capture(() => "CSS is not UTF-8"),
  "unserved-media": plain(
    (v: { readonly ref: string }) =>
      `${v.ref} isn't a name \`leaf page media\` gives, so the page never serves it`,
    GUARANTEES.shows,
  ),
  "missing-media": plain(
    (v: { readonly ref: string }) =>
      `${v.ref} isn't in the page directory; \`leaf page media\` puts it there`,
    GUARANTEES.shows,
  ),
};

const FINDING_TEMPLATES = {
  ...CAPTURE_FINDING_TEMPLATES,
  "registry-json": declared(
    (v: { readonly error: string }) => `must be a JSON object: ${v.error}`,
  ),
  "declaration-not-object": declared(
    (v: { readonly names: ReadonlyArray<string> }) =>
      `registry declarations must be objects: ${JSON.stringify(v.names)}`,
  ),
  "page-layer": declared(
    () => "$layer belongs to the selected layer",
    GUARANTEES.selected,
  ),
  "layer-unavailable": plain(
    (v: { readonly error: string }) =>
      `this Leaf cannot compose the page's layer: ${v.error}; repair the` +
      " package at its source, then select the page's packages again with `leaf" +
      " page init --package`, or run `leaf package install` for one selected by" +
      " name. Where the source is gone, the page's versions so far still need a" +
      " package of that name: make a directory whose registry.json is `{}`, or" +
      " declares each element that page/registry.json names from the package",
    GUARANTEES.selected,
  ),
  "foreign-layer": plain(
    (v: {
      readonly page: string;
      readonly leaf: string;
      readonly protocol: number;
      readonly recorded: number;
    }) =>
      `${v.page} was initialized by a Leaf at page protocol ${v.recorded},` +
      ` and this Leaf (${v.leaf}) speaks protocol ${v.protocol},` +
      ` so it cannot serve the page or write its log. Update the page's Leaf runtime` +
      ` with \`leaf page init ${v.page}\`.`,
    GUARANTEES.readAsWritten,
  ),
  "newer-layer": plain(
    (v: { readonly page: string; readonly leaf: string; readonly protocol: number }) =>
      `${v.page} was initialized by a Leaf newer than this one (${v.leaf},` +
      ` at page protocol ${v.protocol}), so this Leaf can neither serve nor` +
      " write the page. Use a newer Leaf; in Claude Code, /reload-plugins loads" +
      " the installed copy.",
    GUARANTEES.readAsWritten,
  ),
  "layer-facts": declared(
    (v: SchemaReading) => `${formatJsonPath(v.path)}: ${v.reason}`,
  ),
  "invalid-when": declared(
    (v: SchemaReading & { readonly key: string; readonly kind: string }) =>
      `$events.${v.key}.${v.kind} clause \`when\` is not a valid JSON Schema: ${v.reason}`,
  ),
  "layer-idiom": declared(
    (v: { readonly selector: string; readonly restates: boolean }) =>
      v.restates
        ? `${formatQuoted(v.selector)} is one of Leaf's idioms, which only Leaf declares: leave it out of this registry`
        : `${formatQuoted(v.selector)} names no widget (\`lf-\` and lowercase words), and only Leaf declares a selector idiom: describe a package's own classes in its \`instructions/author.md\``,
  ),
  "contract-schema": declared(
    (v: SchemaReading & { readonly contract: string }) =>
      `$data contract ${formatQuoted(v.contract)} has an invalid JSON Schema: ${v.reason}`,
  ),
  "contract-reference": declared(
    (v: { readonly contract: string; readonly reference: string }) =>
      `$data contract ${formatQuoted(v.contract)} schema reference ${formatQuoted(v.reference)}` +
      " does not resolve within the package; data contracts must be self-contained",
  ),
  "invalid-declaration": declared((v: SchemaReading) => {
    const loc = v.path.length > 0 ? ` at \`${formatJsonPath(v.path)}\`` : "";
    return `is not a valid declaration ($keys)${loc}: ${v.reason}`;
  }),
  "attributes-schema": declared(
    (v: SchemaReading) => `attributes are not a valid JSON Schema: ${v.reason}`,
  ),
  "data-input": declared(
    (v: { readonly reason: keyof typeof DATA_INPUT_REASONS }) =>
      DATA_INPUT_REASONS[v.reason],
  ),
  "unnamed-module": declared(
    (v: { readonly modules: ReadonlyArray<string> }) =>
      `no declared tag has the name of ${v.modules.join(", ")};` +
      " a page widget's module is page/widgets/<tag>.js, and a helper module stands elsewhere under page/",
    GUARANTEES.shows,
  ),
  "needs-module": declared(
    (v: { readonly keys: ReadonlyArray<string>; readonly module: string }) =>
      `declares ${v.keys.join(", ")}, which a module provides, and has none at ${v.module}`,
  ),
  "undeclared-attributes": declared(
    (v: { readonly key: string; readonly names: ReadonlyArray<string> }) =>
      `\`${v.key}\` names undeclared attributes ${JSON.stringify(v.names)}`,
  ),
  "reading-role-attr": declared(
    (v: { readonly role: "pane" | "group"; readonly attr: string }) =>
      `\`reading-role\` ${v.role} instances require a string ${v.attr}`,
  ),
  "predicate-schema": declared(
    (
      v: SchemaReading & {
        readonly key: string;
        readonly attr: string;
        readonly value: string;
      },
    ) =>
      `\`${v.key}\` tests \`${v.attr}\` at ${JSON.stringify(v.value)},` +
      ` which its own schema does not admit: ${v.reason}`,
  ),
  "binding-written": declared(
    (v: { readonly attrs: ReadonlyArray<string> }) =>
      `\`inputs\` binding attributes are authored, but ${JSON.stringify(v.attrs)} are written by value records`,
  ),
  "awaits-value": declared(
    () => "`awaits` value must name a user-written verb (`verbs`)",
  ),
  "awaits-blanket": declared(
    (v: { readonly outcome: string }) =>
      `\`awaits\` blanket answer \`${v.outcome}\` is not an outcome of a deciding verb that answers its question`,
  ),
  "verb-detail-schema": declared(
    (v: SchemaReading & { readonly verb: string }) =>
      `verb \`${v.verb}\` (\`verbs\`) has an invalid detail schema: ${v.reason}`,
  ),
  "shared-slot": declared(
    (v: {
      readonly verbs: readonly [string, string];
      readonly unit: string;
      readonly kind: RecordSpec["kind"];
      readonly attr: string | null;
    }) =>
      `\`verbs\` \`${v.verbs[0]}\` and \`${v.verbs[1]}\` claim the same physical record slot` +
      ` (unit \`${v.unit}\`, ${v.kind}${v.attr !== null ? ` \`${v.attr}\`` : ""}); distinct verbs must record independently`,
  ),
  "unit-undeclared": declared(
    (v: { readonly verb: string; readonly unit: string }) =>
      `verb \`${v.verb}\` (\`verbs\`) must declare and require its fold unit \`${v.unit}\` in detail`,
  ),
  "unit-type": declared(
    (v: { readonly verb: string; readonly unit: string }) =>
      `verb \`${v.verb}\` (\`verbs\`) fold unit \`${v.unit}\` must be a string`,
  ),
  "record-unit": declared(
    (v: {
      readonly verb: string;
      readonly kind: RecordSpec["kind"];
      readonly unit: string;
    }) =>
      `verb \`${v.verb}\` (\`verbs\`) names a \`unit\` its \`${v.kind}\` record` +
      ` already decides (${formatQuoted(v.unit)}); leave \`unit\` out`,
  ),
  "attribute-content": declared(
    (v: {
      readonly verb: string;
      readonly attr: string;
      readonly content: NonNullable<ElementDeclaration["content"]>;
    }) =>
      `verb \`${v.verb}\` (\`verbs\`) uses \`record.kind: "attribute"\`, which` +
      ` records an array of member ids carrying \`${v.attr}\`, on an` +
      ` element whose \`content\` is \`${v.content}\`; omit \`kind\` (use` +
      ` \`{"attr": "${v.attr}"}\`) to record a scalar attribute on the element itself`,
  ),
  "body-content": declared(
    (v: { readonly verb: string }) =>
      `verb \`${v.verb}\` (\`verbs\`) records its body, so content must be` +
      " data or markdown; projection states text rather than a prose subtree",
  ),
  "record-type": declared(
    (v: { readonly verb: string; readonly attr: string }) =>
      `verb \`${v.verb}\` (\`verbs\`) record attribute \`${v.attr}\` must be` +
      " declared a string or string enum; HTML attributes cannot restore another JSON type",
  ),
  "deciding-verbs": declared(
    (v: { readonly verbs: ReadonlyArray<string> }) =>
      `\`verbs\` ${JSON.stringify(v.verbs)} all declare \`decides: true\`; only one verb may decide which members retire`,
  ),
  "deciding-verb": declared(
    (v: { readonly verb: string }) =>
      `verb \`${v.verb}\` (\`verbs\`) declares \`decides: true\`:` +
      " the deciding verb folds by widget, is written by the user," +
      " and requires `outcome` as a string enum",
  ),
  "verb-contract": declared(
    (v: {
      readonly verb: string;
      readonly field: string;
      readonly attribute: string;
    }) =>
      `verb \`${v.verb}\` (\`verbs\`) binds detail field \`${v.field}\` to` +
      ` attribute \`${v.attribute}\`: the field must be declared and the attribute declared a string`,
  ),
  "withdraws-outcome": declared(
    (v: { readonly verb: string; readonly outcome: string }) =>
      `verb \`${v.verb}\` (\`verbs\`) declares \`withdraws: ${v.outcome}\`,` +
      " which is not a value of its `outcome` field",
  ),
  "retired-when": declared(
    (v: { readonly outcome: string; readonly owner: string }) =>
      `\`retired-when\` \`${v.outcome}\` is invalid: <${v.owner}>` +
      " declares no deciding verb (`verbs`) with that outcome",
  ),
};

type TemplateValues<T> = T extends FindingTemplate<infer V> ? V : never;

export type CaptureFindingCode = keyof typeof CAPTURE_FINDING_TEMPLATES;
export type RegistryFindingCode = keyof typeof FINDING_TEMPLATES;
export type RegistryFindingValues = {
  readonly [C in RegistryFindingCode]: TemplateValues<(typeof FINDING_TEMPLATES)[C]>;
};

export type RegistryFindingOf<C extends RegistryFindingCode> = StructuredFinding & {
  readonly code: C;
  readonly severity: "error";
  readonly refuses: true;
  readonly values: RegistryFindingValues[C];
  readonly keeps: string;
};

export type RegistryFinding = {
  readonly [C in RegistryFindingCode]: RegistryFindingOf<C>;
}[RegistryFindingCode];

type DeclaredFindingCode = {
  [C in RegistryFindingCode]: "registry" extends keyof RegistryFindingValues[C]
    ? C
    : never;
}[RegistryFindingCode];

export const registryFinding = <C extends RegistryFindingCode>(
  code: C,
  values: RegistryFindingValues[C],
  tag = "",
): RegistryFindingOf<C> => {
  const at = tag.length > 0 ? `<${tag}>` : "";
  const template = FINDING_TEMPLATES[code] as FindingTemplate<RegistryFindingValues[C]>;
  const said = template.say(at, values);
  const keeps = template.keeps;
  return {
    code,
    severity: "error",
    refuses: true,
    ...(at.length > 0 ? { at } : {}),
    values,
    said,
    keeps,
    text: formatFindingText(said, keeps),
  };
};

const declaredRefusal =
  (source: string, tag = "") =>
  <C extends DeclaredFindingCode>(
    code: C,
    values: Omit<RegistryFindingValues[C], "registry">,
  ): RegistryFindingOf<C> =>
    registryFinding(
      code,
      { ...values, registry: source } as RegistryFindingValues[C],
      tag,
    );

export const formatFindingsRefusal = (
  findings: ReadonlyArray<RegistryFinding>,
): string => findings.map((f) => f.text).join("\n");

export const findingsToRefusedError = (
  findings: ReadonlyArray<RegistryFinding>,
): RefusedError =>
  new RefusedError({
    reason: formatFindingsRefusal(findings),
    findings,
  });

// --- Element, declaration, and merge helpers ---

/** Whether a vocabulary key names one Leaf custom element (`lf-…`). */
export const isElementName = (name: string): boolean => WIDGET_NAME_RE.test(name);

/** Look up one declared Leaf custom element on a composed registry. */
export const elementDeclaration = (
  registry: ComposedRegistry | RegistryObject,
  tag: string,
): ElementDeclaration | undefined =>
  isElementName(tag) &&
  Object.hasOwn(registry, tag) &&
  Predicate.isObject(registry[tag])
    ? (registry[tag] as ElementDeclaration)
    : undefined;

/** Every declared Leaf custom element (`[tag, declaration]`) on a composed registry. */
export const composedElements = (
  registry: ComposedRegistry,
): ReadonlyArray<readonly [string, ElementDeclaration]> =>
  Object.entries(registry).flatMap(([tag, entry]) =>
    isElementName(tag) && Predicate.isObject(entry)
      ? [[tag, entry as ElementDeclaration] as const]
      : [],
  );

const elementDeclarations = (registry: RegistryObject): Record<string, unknown> => {
  const result: Record<string, unknown> = {};
  for (const [name, entry] of Object.entries(registry)) {
    if (isElementName(name)) result[name] = entry;
  }
  return result;
};

/** Parse raw JSON text of a `registry.json` file into top-level object declarations. */
export const parseRegistryDeclarations = (
  text: string,
  source: string,
): Result.Result<RegistryObject, ReadonlyArray<RegistryFinding>> => {
  const fail = declaredRefusal(source);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return Result.fail([
      fail("registry-json", {
        error: error instanceof Error ? error.message : String(error),
      }),
    ]);
  }
  if (!Predicate.isObject(parsed)) {
    return Result.fail([fail("registry-json", { error: "not an object" })]);
  }
  const nonObjects = Object.entries(parsed)
    .filter(([, entry]) => !Predicate.isObject(entry))
    .map(([name]) => name);
  if (nonObjects.length > 0) {
    return Result.fail([fail("declaration-not-object", { names: nonObjects })]);
  }
  return Result.succeed(parsed);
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
    if (KERNEL_FACTS.has(name)) continue;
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
        combined[key] = Object.fromEntries(
          Object.entries({ ...prev, ...value }).filter(([, v]) => v !== null),
        );
      }
    }
    merged[name] = Object.fromEntries(
      Object.entries(combined).filter(([, v]) => v !== null),
    );
  }
};

const modulePaths = (
  registry: RegistryObject,
  available: ReadonlySet<string>,
  directories: ReadonlyArray<string>,
): Record<string, string> => {
  const resolved: Record<string, string> = {};
  for (const tag of Object.keys(registry)) {
    if (!isElementName(tag)) continue;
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
const completeDeclarations = (registry: RegistryObject): RegistryObject => {
  for (const entry of Object.values(elementDeclarations(registry))) {
    if (!Predicate.isObject(entry)) continue;
    if (!Object.hasOwn(entry, "attributes")) entry["attributes"] = {};
    if (Predicate.isObject(entry["attributes"])) {
      let attributes: RegistryObject = entry["attributes"];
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
    if (!Object.hasOwn(entry, "content")) entry["content"] = "markup";
    const verbs = entry["verbs"];
    if (Predicate.isObject(verbs)) {
      for (const [verb, spec] of Object.entries(verbs)) {
        if (!Predicate.isObject(spec)) continue;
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
        if (!Predicate.isObject(spec)) continue;
        for (const key of INPUT_BINDINGS) {
          const attribute = spec[key];
          if (!Predicate.isString(attribute)) continue;
          const entryAttrs = entry["attributes"];
          if (Predicate.isObject(entryAttrs)) {
            if (!Object.hasOwn(entryAttrs, "properties")) entryAttrs["properties"] = {};
            const props = entryAttrs["properties"];
            if (Predicate.isObject(props) && !Object.hasOwn(props, attribute)) {
              props[attribute] = { type: "string" };
            }
          }
          if (key === "reference") {
            if (!Object.hasOwn(entry, "refers")) entry["refers"] = {};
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

export const bodyIsData = (
  entry: Pick<ElementDeclaration, "content"> | undefined,
): boolean => entry?.content === "data" || entry?.content === "markdown";

export const verbWriter = (spec: Pick<VerbSpec, "writer">): "user" | "agent" =>
  spec.writer === "agent" ? "agent" : "user";

export const stateSpecs = (
  entry: Pick<ElementDeclaration, "verbs"> | undefined,
  writer?: "user" | "agent",
): Array<readonly [string, VerbSpec]> =>
  entry?.verbs === undefined
    ? []
    : Object.entries(entry.verbs).filter(
        ([, spec]) => writer === undefined || verbWriter(spec) === writer,
      );

export const recorded = (spec: Pick<VerbSpec, "record">): RecordSpec | null =>
  spec.record ?? null;

export const decides = (spec: Pick<VerbSpec, "decides">): boolean =>
  spec.decides === true;

const decidingVerbs = (
  entry: Pick<ElementDeclaration, "verbs"> | undefined,
): Array<string> =>
  stateSpecs(entry)
    .filter(([, spec]) => spec.decides === true)
    .map(([verb]) => verb);

export const decidingVerb = (
  entry: Pick<ElementDeclaration, "verbs"> | undefined,
): string | null => decidingVerbs(entry)[0] ?? null;

const detailProperties = (detail: VerbDetailSpec | undefined): RegistryObject =>
  Predicate.isObject(detail?.properties) ? detail.properties : {};

const detailRequired = (detail: VerbDetailSpec | undefined): ReadonlyArray<string> =>
  Array.isArray(detail?.required) ? detail.required.filter(Predicate.isString) : [];

const decidingOutcomes = (
  entry: Pick<ElementDeclaration, "verbs"> | undefined,
): Array<string> => {
  const verb = decidingVerbs(entry)[0];
  if (verb === undefined) return [];
  const outcomeSchema = detailProperties(entry?.verbs?.[verb]?.detail)["outcome"];
  return Predicate.isObject(outcomeSchema) && Array.isArray(outcomeSchema["enum"])
    ? outcomeSchema["enum"].filter(Predicate.isString)
    : [];
};

export const withdrawingOutcome = (
  entry: Pick<ElementDeclaration, "verbs"> | undefined,
): string | null => {
  const verb = decidingVerb(entry);
  return verb !== null ? (entry?.verbs?.[verb]?.withdraws ?? null) : null;
};

export const eventSpec = (
  entry: Pick<ElementDeclaration, "verbs"> | undefined,
  event: Readonly<{ readonly kind?: unknown; readonly verb?: unknown }>,
): VerbSpec | null => {
  const { verbs } = entry ?? {};
  if (
    verbs === undefined ||
    !Predicate.isString(event.verb) ||
    !Predicate.isString(event.kind)
  ) {
    return null;
  }
  const spec = verbs[event.verb];
  if (spec === undefined || verbWriter(spec) !== VERB_WRITERS[event.kind]) {
    return null;
  }
  return spec;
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

interface DetailEntry {
  readonly attributes?: AttributesSchema | undefined;
}

interface DetailSpec {
  readonly unit?: string | undefined;
  readonly detail?: JsonSchemaObject | undefined;
  readonly record?: RecordSpec | undefined;
  readonly decides?: boolean | undefined;
  readonly contract?:
    | { readonly field: string; readonly attribute: string }
    | undefined;
  readonly text?: boolean | undefined;
  readonly words?: boolean | undefined;
}

/** Derive the event payload schema for a widget verb (recorded effect or custom detail). */
export const detailSchema = (
  entry: DetailEntry,
  spec: DetailSpec,
  options?: {
    readonly attrs?: Readonly<Record<string, string>> | undefined;
    readonly registry?: ComposedRegistry | RegistryObject | undefined;
  },
): JsonSchemaObject => {
  const { record } = spec;
  if (record === undefined) {
    const detail = spec.detail ?? {};
    const unit = spec.unit ?? "widget";
    const properties: RegistryObject = {
      ...(Predicate.isObject(detail["properties"]) ? detail["properties"] : {}),
    };
    if (unit !== "widget") {
      const declaredProp = properties[unit];
      if (Predicate.isObject(declaredProp)) {
        const prevMin = Predicate.isNumber(declaredProp["minLength"])
          ? declaredProp["minLength"]
          : 0;
        properties[unit] = { ...declaredProp, minLength: Math.max(prevMin, 1) };
      }
    }
    const binding = spec.contract;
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
          ? (dataSection["contracts"] as Readonly<Record<string, unknown>>)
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
  switch (record.kind) {
    case "value":
      valueSchema = entry.attributes?.properties?.[record.attr];
      break;
    case "attribute":
      valueSchema = { type: "array", items: IDENTITY_SCHEMA, uniqueItems: true };
      break;
    case "body":
      valueSchema = { type: "string" };
      break;
    case "position":
      valueSchema = IDENTITY_SCHEMA;
      break;
  }

  const properties: RegistryObject = { value: valueSchema };
  if (record.kind === "position") {
    properties["unit"] = IDENTITY_SCHEMA;
    properties["rank"] = { type: "string", pattern: `^(?:${RANK})$` };
  }
  if (spec.text === true) {
    properties["text"] = { type: "string", minLength: 1 };
  }
  const required = Object.keys(properties);
  if (spec.words === true) {
    properties["words"] = {
      type: "array",
      items: { type: "string", minLength: 1 },
      uniqueItems: true,
    };
  }
  return { type: "object", properties, required, additionalProperties: false };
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
  mapSubschemas(schema, (node) =>
    Object.fromEntries(
      Object.entries(node).filter(([key]) => !SCHEMA_ANNOTATIONS.has(key)),
    ),
  );

/** The admitted semantic definition and payload domain of one widget verb. */
export const stateDefinition = (
  origin: string,
  entry: DetailEntry,
  spec: DetailSpec,
  options?: {
    readonly attrs?: Readonly<Record<string, string>> | undefined;
    readonly registry?: ComposedRegistry | RegistryObject | undefined;
  },
): StateDefinition =>
  structuredClone({
    origin,
    unit: spec.unit ?? "widget",
    record: spec.record ?? null,
    creates: null,
    decides: spec.decides === true,
    detail: semanticSchema(detailSchema(entry, spec, options)) as JsonSchema,
  });

export interface VisualParts {
  readonly prefixes: ReadonlyArray<string>;
  readonly has: (part: string) => boolean;
}

/** The visual-part ids one authored Leaf element admits. */
export const visualParts = (
  record: Readonly<{ readonly tag?: string | undefined }>,
  registry: ComposedRegistry,
): VisualParts => {
  const entry =
    record.tag !== undefined ? elementDeclaration(registry, record.tag) : undefined;
  const visual = entry?.visual;
  const prefixes = Predicate.isObject(visual) ? visual.prefixes : [];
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

export const matchesWhen = (
  attrs: Readonly<Record<string, string>>,
  when: AwaitingCondition | undefined | null,
): boolean => {
  if (when === undefined || when === null) return true;
  for (const [attr, values] of Object.entries(when)) {
    const matched = values.some((value) =>
      typeof value === "boolean"
        ? Object.hasOwn(attrs, attr) === value
        : attrs[attr] === value,
    );
    if (!matched) return false;
  }
  return true;
};

const holdsFor = (
  attrs: Readonly<Record<string, string>>,
  rule: true | { readonly when: AwaitingCondition } | undefined,
): boolean =>
  rule === undefined ? false : rule === true ? true : matchesWhen(attrs, rule.when);

/** Owner tag -> outcome -> member tags retired by that outcome. */
export const retirementSlots = (
  registry: ComposedRegistry,
): Record<string, Record<string, Array<string>>> => {
  const slots: Record<string, Record<string, Array<string>>> = {};
  for (const [tag, entry] of composedElements(registry)) {
    const outcome = entry["retired-when"];
    if (outcome === undefined || entry.owners === undefined) continue;
    for (const owner of entry.owners) {
      ((slots[owner] ??= {})[outcome] ??= []).push(tag);
    }
  }
  return slots;
};

/** Whether this occurrence quotes its descendants. */
export const exhibits = (
  attrs: Readonly<Record<string, string>>,
  entry: Pick<ElementDeclaration, "exhibit"> | undefined,
): boolean => holdsFor(attrs, entry?.exhibit);

// --- Composition stamps (run strictly AFTER validation) ---

const namedAttributes = (
  decl: ElementDeclaration,
): Array<readonly [string, string]> => {
  const found: Array<readonly [string, string]> = [["id", ELEMENT_ID]];
  for (const spec of Object.values(decl.inputs ?? {})) {
    if (spec.source !== undefined) found.push([spec.source, DATA_SOURCE_NAME]);
  }
  for (const [, spec] of stateSpecs(decl)) {
    if (spec.contract !== undefined) {
      found.push([spec.contract.attribute, DATA_CONTRACT_NAME]);
    }
  }
  return found;
};

const stampAttributeConstraints = (
  registry: RegistryObject,
  declarations: Record<string, ElementDeclaration>,
  tones: ReadonlyArray<string>,
): Record<string, ElementDeclaration> => {
  const stamped: Record<string, ElementDeclaration> = {};
  for (const [tag, decl] of Object.entries(declarations)) {
    const existing = decl.attributes.properties ?? {};
    const properties: Record<string, unknown> = { id: { type: "string" } };
    for (const [attr, schema] of Object.entries(existing)) {
      if (attr !== "id") properties[attr] = schema;
    }
    if (Object.hasOwn(properties, "tone")) {
      if (properties["tone"] === true) {
        properties["tone"] = { enum: [...tones] };
      } else if (Predicate.isObject(properties["tone"])) {
        properties["tone"] = { ...properties["tone"], enum: [...tones] };
      }
    }
    for (const [attr, grammar] of namedAttributes(decl)) {
      if (properties[attr] === true) {
        properties[attr] = { pattern: `^${grammar}$` };
      } else if (Predicate.isObject(properties[attr])) {
        properties[attr] = { ...properties[attr], pattern: `^${grammar}$` };
      }
    }
    const rawEntry = registry[tag];
    if (Predicate.isObject(rawEntry) && Predicate.isObject(rawEntry["attributes"])) {
      rawEntry["attributes"]["properties"] = properties;
    }
    stamped[tag] = { ...decl, attributes: { ...decl.attributes, properties } };
  }
  return stamped;
};

const stampDerivedStates = (
  registry: RegistryObject,
  declarations: Record<string, ElementDeclaration>,
): void => {
  const slots: Record<string, Record<string, Array<string>>> = {};
  for (const [tag, decl] of Object.entries(declarations)) {
    if (decl["retired-when"] === undefined || decl.owners === undefined) continue;
    for (const owner of decl.owners) {
      ((slots[owner] ??= {})[decl["retired-when"]] ??= []).push(tag);
    }
  }

  const decisions: RegistryObject = {};
  const states: RegistryObject = {};
  for (const [tag, decl] of Object.entries(declarations)) {
    const verb = decidingVerbs(decl)[0];
    if (verb !== undefined) decisions[tag] = { verb, retires: slots[tag] ?? {} };

    const rawEntry = registry[tag];
    const rawAttrs = Predicate.isObject(rawEntry) ? rawEntry["attributes"] : undefined;
    const rawProps =
      Predicate.isObject(rawAttrs) && Predicate.isObject(rawAttrs["properties"])
        ? rawAttrs["properties"]
        : undefined;

    if (decl.verbs !== undefined) {
      const specs = stateSpecs(decl);
      const byVerb: RegistryObject = {};
      for (const [name, spec] of specs) {
        byVerb[name] = {
          writer: verbWriter(spec),
          definition: stateDefinition(tag, decl, spec),
        };
      }
      states[tag] = byVerb;
      if (rawProps !== undefined) {
        for (const [, spec] of specs) {
          if (spec.unit === "widget") {
            rawProps[RETRACTIONS[verbWriter(spec)]] = { type: "boolean" };
          }
        }
      }
    }
    if (decl.awaits !== undefined && rawProps !== undefined) {
      rawProps[GOAL_ATTRIBUTE] = { type: "string" };
    }
  }
  registry["$decisions"] = decisions;
  registry["$states"] = states;
};

// --- Validation (returns typed findings, never throws for control flow) ---

const isJsonSchema = (value: unknown): value is JsonSchema =>
  Predicate.isBoolean(value) || Predicate.isObject(value);

export const upgraded = (
  registry: ComposedRegistry | RegistryObject,
  tag: string,
): boolean => {
  const modules = registry[MODULES];
  return Predicate.isObject(modules) && Object.hasOwn(modules, tag);
};

const declaresString = (fieldSchema: unknown): boolean => {
  if (!Predicate.isObject(fieldSchema)) return false;
  const declaredType = fieldSchema["type"];
  if (Predicate.isString(declaredType)) return declaredType === "string";
  if (Array.isArray(declaredType)) {
    const allowed = new Set(declaredType);
    return allowed.size === 1 && allowed.has("string");
  }
  return false;
};

const isTypedAttr = (
  properties: Readonly<Record<string, unknown>>,
  attr: string,
  kind: string,
): boolean => {
  const schema = properties[attr];
  return Predicate.isObject(schema) && schema["type"] === kind;
};

const checkSchemaReading = (schema: unknown): SchemaReading | null => {
  try {
    checkSchema(schema);
    return null;
  } catch (error) {
    if (error instanceof SchemaError) return schemaReading(error);
    throw error;
  }
};

const checkLayerFacts = (
  registry: RegistryObject,
  source: string,
): Result.Result<LayerFacts, ReadonlyArray<RegistryFinding>> =>
  Result.mapError(decodeLayerFacts(registry), (error) => {
    const fail = declaredRefusal(source);
    const top = error.issue._tag === "Composite" ? error.issue.issues : [error.issue];
    return top.map((issue) => fail("layer-facts", schemaIssueReading(issue)));
  });

const validateLayerDeclarations = (
  registry: RegistryObject,
  facts: LayerFacts,
  source: string,
): ReadonlyArray<RegistryFinding> => {
  const fail = declaredRefusal(source);
  const findings: Array<RegistryFinding> = [];

  for (const key of LAYER_OWNED_EVENTS) {
    for (const [kind, clauses] of Object.entries(facts.$events[key])) {
      for (const clause of clauses) {
        if (clause.when === undefined) continue;
        const reading = checkSchemaReading(clause.when);
        if (reading !== null) {
          findings.push(fail("invalid-when", { key, kind, ...reading }));
          break;
        }
      }
    }
  }

  for (const [selector, entry] of Object.entries(registry)) {
    if (selector.startsWith("$") || isElementName(selector)) continue;
    const canonical = LEAF_IDIOMS[selector];
    if (canonical === undefined || !Equal.equals(canonical, entry)) {
      findings.push(
        fail("layer-idiom", { selector, restates: canonical !== undefined }),
      );
    }
  }

  for (const [contract, declaration] of Object.entries(facts.$data.contracts)) {
    const reading = checkSchemaReading(declaration.schema);
    if (reading !== null) {
      findings.push(fail("contract-schema", { contract, ...reading }));
      continue;
    }
    const unresolved = unresolvedSchemaReference(declaration.schema);
    if (unresolved !== null) {
      findings.push(fail("contract-reference", { contract, reference: unresolved }));
    }
  }

  return findings;
};

const validateWidgetSchemaEntry = (
  tag: string,
  entry: unknown,
  source: string,
): Result.Result<ElementDeclaration, RegistryFinding> => {
  const fail = declaredRefusal(source, tag);
  const decoded = decodeElementDeclaration(entry);
  if (Result.isFailure(decoded)) {
    return Result.fail(
      fail("invalid-declaration", schemaIssueReading(decoded.failure.issue)),
    );
  }
  const decl = decoded.success;
  const attrReading = checkSchemaReading(decl.attributes);
  if (attrReading !== null) return Result.fail(fail("attributes-schema", attrReading));

  const valueInputs = Object.values(decl.inputs ?? {}).filter(
    (spec) => spec.property === "value",
  );
  if (bodyIsData(decl) && valueInputs.length > 0) {
    if (decl.content === "markdown")
      return Result.fail(fail("data-input", { reason: "words" }));
    if (valueInputs.length > 1)
      return Result.fail(fail("data-input", { reason: "inputs" }));
    if (stateSpecs(decl).some(([, spec]) => spec.record?.kind === "body")) {
      return Result.fail(fail("data-input", { reason: "state" }));
    }
  }

  for (const [verb, spec] of stateSpecs(decl)) {
    if (spec.record !== undefined) continue;
    const detailReading = checkSchemaReading(spec.detail);
    if (detailReading !== null) {
      return Result.fail(fail("verb-detail-schema", { verb, ...detailReading }));
    }
  }

  return Result.succeed(decl);
};

const decodeWidgetSchemas = (
  declarations: Record<string, unknown>,
  source: string,
): {
  readonly declarations: Record<string, ElementDeclaration>;
  readonly findings: ReadonlyArray<RegistryFinding>;
} => {
  const decoded: Record<string, ElementDeclaration> = {};
  const findings: Array<RegistryFinding> = [];
  for (const [tag, entry] of Object.entries(declarations)) {
    const result = validateWidgetSchemaEntry(tag, entry, source);
    if (Result.isFailure(result)) findings.push(result.failure);
    else decoded[tag] = result.success;
  }
  return { declarations: decoded, findings };
};

const validateWidgetRelationsEntry = (
  tag: string,
  decl: ElementDeclaration,
  registry: RegistryObject,
  declarations: Record<string, ElementDeclaration>,
  source: string,
): RegistryFinding | null => {
  const fail = declaredRefusal(source, tag);
  const properties = decl.attributes.properties ?? {};
  const required = new Set(decl.attributes.required ?? []);

  // Structure
  if (
    decl["reading-role"] !== undefined &&
    ((decl["reading-role"] === "pane" && !required.has("label")) ||
      !isTypedAttr(properties, "label", "string"))
  ) {
    return fail("reading-role-attr", { role: decl["reading-role"], attr: "label" });
  }
  const unknownRefers = Object.keys(decl.refers ?? {})
    .filter((attr) => !Object.hasOwn(properties, attr))
    .sort();
  if (unknownRefers.length > 0) {
    return fail("undeclared-attributes", { key: "refers", names: unknownRefers });
  }

  // Predicates (dereferenced against the full `attributes` resource graph so attribute $refs resolve)
  const conditions: Array<readonly [string, AwaitingCondition]> = [];
  if (decl.awaits?.when !== undefined) conditions.push(["awaits", decl.awaits.when]);
  for (const markKey of ["exhibit", "flow"] as const) {
    const value = decl[markKey];
    if (Predicate.isObject(value)) conditions.push([markKey, value.when]);
  }
  if (conditions.length > 0) {
    let attrLookup;
    try {
      attrLookup = dereferenceSchema(decl.attributes);
    } catch (error) {
      if (error instanceof SchemaError)
        return fail("attributes-schema", schemaReading(error));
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
          return fail("undeclared-attributes", { key: declaration, names: [attr] });
        }
        const attrSchema = derefProps[attr];
        if (!isJsonSchema(attrSchema)) continue;
        for (const value of values) {
          if (Predicate.isBoolean(value)) continue;
          const err = attrLookup.validateSubschema(attrSchema, value);
          if (err !== null) {
            return fail("predicate-schema", {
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
  const mutableValues = new Set<string>();
  for (const [, spec] of stateSpecs(decl)) {
    if (spec.record?.kind === "value") mutableValues.add(spec.record.attr);
  }
  const dataBindings = new Set<string>();
  for (const spec of Object.values(decl.inputs ?? {})) {
    for (const key of INPUT_BINDINGS) {
      const bound = spec[key];
      if (bound !== undefined) dataBindings.add(bound);
    }
  }
  const dynamic = [...dataBindings].filter((attr) => mutableValues.has(attr)).sort();
  if (dynamic.length > 0) return fail("binding-written", { attrs: dynamic });

  // Interactions & module presence
  const userVerbs = new Set(stateSpecs(decl, "user").map(([verb]) => verb));
  if (decl.awaits !== undefined && !userVerbs.has(decl.awaits.value)) {
    return fail("awaits-value", {});
  }
  if (
    decl.awaits?.all !== undefined &&
    !decidingOutcomes(decl).includes(decl.awaits.all)
  ) {
    return fail("awaits-blanket", { outcome: decl.awaits.all });
  }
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
    return fail("needs-module", { keys: needsModule, module: `widgets/${tag}.js` });
  }

  // State slot uniqueness
  const physicalSlots = new Map<string, string>();
  for (const [verb, spec] of stateSpecs(decl)) {
    if (spec.record === undefined) continue;
    const attr =
      spec.record.kind === "value" || spec.record.kind === "attribute"
        ? spec.record.attr
        : null;
    const slotKey = `${spec.unit}\0${spec.record.kind}\0${attr ?? ""}`;
    const prev = physicalSlots.get(slotKey);
    if (prev !== undefined) {
      return fail("shared-slot", {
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
      const detailProps = detailProperties(spec.detail);
      if (spec.contract !== undefined) {
        if (
          !Object.hasOwn(detailProps, spec.contract.field) ||
          !declaresString(properties[spec.contract.attribute])
        ) {
          return fail("verb-contract", {
            verb,
            field: spec.contract.field,
            attribute: spec.contract.attribute,
          });
        }
      }
      if (spec.unit === "widget") continue;
      if (
        !Object.hasOwn(detailProps, spec.unit) ||
        !detailRequired(spec.detail).includes(spec.unit)
      ) {
        return fail("unit-undeclared", { verb, unit: spec.unit });
      }
      if (!declaresString(detailProps[spec.unit])) {
        return fail("unit-type", { verb, unit: spec.unit });
      }
      continue;
    }

    const expectedUnit = recordUnit(spec.record);
    if (spec.unit !== expectedUnit) {
      return fail("record-unit", { verb, kind: spec.record.kind, unit: expectedUnit });
    }
    if (spec.record.kind === "body" && !bodyIsData(decl)) {
      return fail("body-content", { verb });
    }
    const content = decl.content ?? "markup";
    if (
      spec.record.kind === "attribute" &&
      content !== "markup" &&
      content !== "members"
    ) {
      return fail("attribute-content", { verb, attr: spec.record.attr, content });
    }
    if (spec.record.kind === "value") {
      const { attr } = spec.record;
      const attrSchema = properties[attr];
      const stringEnum =
        Predicate.isObject(attrSchema) &&
        Array.isArray(attrSchema["enum"]) &&
        attrSchema["enum"].length > 0 &&
        attrSchema["enum"].every(Predicate.isString);
      if (!declaresString(attrSchema) && !stringEnum) {
        return fail("record-type", { verb, attr });
      }
    }
  }

  // Deciding verb
  const deciding = decidingVerbs(decl);
  if (deciding.length > 1) return fail("deciding-verbs", { verbs: deciding });
  if (deciding.length === 1) {
    const verb = deciding[0]!;
    const spec = decl.verbs![verb]!;
    const outcomeSchema = detailProperties(spec.detail)["outcome"];
    const words =
      Predicate.isObject(outcomeSchema) && Array.isArray(outcomeSchema["enum"])
        ? outcomeSchema["enum"]
        : undefined;
    if (
      spec.unit !== "widget" ||
      verbWriter(spec) !== "user" ||
      words === undefined ||
      words.length === 0 ||
      !words.every(Predicate.isString) ||
      !detailRequired(spec.detail).includes("outcome")
    ) {
      return fail("deciding-verb", { verb });
    }
  }

  // Retirement & withdrawal
  const decidingVerbName = deciding[0];
  const withdrawn =
    decidingVerbName !== undefined
      ? decl.verbs?.[decidingVerbName]?.withdraws
      : undefined;
  if (withdrawn !== undefined && !decidingOutcomes(decl).includes(withdrawn)) {
    return fail("withdraws-outcome", { verb: decidingVerbName!, outcome: withdrawn });
  }
  if (decl["retired-when"] !== undefined && decl.owners !== undefined) {
    for (const owner of decl.owners) {
      const ownerDecl = declarations[owner];
      if (
        ownerDecl === undefined ||
        !decidingOutcomes(ownerDecl).includes(decl["retired-when"])
      ) {
        return fail("retired-when", { outcome: decl["retired-when"], owner });
      }
    }
  }

  return null;
};

/**
 * Validate one complete vocabulary in order: layer facts -> declaration structure ->
 * derived attribute constraints -> cross-declaration relations, refusing with the
 * first problem per independent unit.
 */
export const validateRegistry = (
  registry: RegistryObject,
  source: string,
): Result.Result<
  Record<string, ElementDeclaration>,
  ReadonlyArray<RegistryFinding>
> => {
  const facts = checkLayerFacts(registry, source);
  if (Result.isFailure(facts)) return Result.fail(facts.failure);

  const findings: Array<RegistryFinding> = [
    ...validateLayerDeclarations(registry, facts.success, source),
  ];

  const { declarations, findings: schemaFindings } = decodeWidgetSchemas(
    elementDeclarations(registry),
    source,
  );
  if (schemaFindings.length > 0) {
    findings.push(...schemaFindings);
    return Result.fail(findings);
  }

  const stamped = stampAttributeConstraints(
    registry,
    declarations,
    facts.success.$tones.names,
  );
  for (const [tag, decl] of Object.entries(stamped)) {
    const problem = validateWidgetRelationsEntry(tag, decl, registry, stamped, source);
    if (problem !== null) findings.push(problem);
  }

  return findings.length > 0 ? Result.fail(findings) : Result.succeed(stamped);
};

/**
 * Canonical single-pass vocabulary composition:
 * merge raw layer + page declarations -> resolve `$modules` -> complete defaults
 * -> validate structure -> stamp derived attribute constraints -> validate
 * relations -> derive states, decisions, retractions, and goals -> attach `$layer`.
 */
export const composeRegistry = (options: {
  readonly layerDeclarations: ReadonlyArray<RegistryObject>;
  readonly pageDeclarations?: RegistryObject;
  readonly packageNames: ReadonlyArray<string>;
  readonly widgetPaths: Iterable<string>;
  readonly source: string;
}): Result.Result<PageRegistry, ReadonlyArray<RegistryFinding>> => {
  const pageDeclarations = options.pageDeclarations ?? {};
  if (Object.hasOwn(pageDeclarations, "$layer")) {
    return Result.fail([registryFinding("page-layer", { registry: options.source })]);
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
  const validated = validateRegistry(merged, options.source);
  if (Result.isFailure(validated)) return Result.fail(validated.failure);
  stampDerivedStates(merged, validated.success);

  const ordered: RegistryObject = {};
  for (const key of layerKeys) ordered[key] = merged[key];
  ordered[MODULES] = merged[MODULES];
  ordered["$decisions"] = merged["$decisions"];
  ordered["$states"] = merged["$states"];
  ordered["$layer"] = { packages: [...options.packageNames] };
  for (const [key, value] of Object.entries(merged)) {
    if (!Object.hasOwn(ordered, key)) ordered[key] = value;
  }
  return Result.succeed({
    registry: ordered as ComposedRegistry,
    declarations: pageDeclarations,
  });
};

// --- Declaration advice ---

const ANSWER_KINDS: ReadonlyArray<string> = Object.keys(
  defaultKernelRegistry.$events.answering,
);

const eventClauseAdvice = (
  declarations: RegistryObject,
  registry: RegistryObject,
  path: string,
): Array<SourceFinding> => {
  const regEvents = registry["$events"];
  const kindsObj =
    Predicate.isObject(regEvents) && Predicate.isObject(regEvents["kinds"])
      ? regEvents["kinds"]
      : {};
  const declared: Readonly<
    Record<(typeof LAYER_OWNED_EVENTS)[number], ReadonlyArray<string>>
  > = {
    handling: Object.keys(kindsObj).sort(),
    answering: ANSWER_KINDS,
  };
  const declEvents = declarations["$events"];
  if (!Predicate.isObject(declEvents)) return [];

  const found: Array<SourceFinding> = [];
  for (const key of LAYER_OWNED_EVENTS) {
    const clausesByKind = declEvents[key];
    if (!Predicate.isObject(clausesByKind)) continue;
    const allowed = declared[key];
    for (const kind of Object.keys(clausesByKind)) {
      if (allowed.includes(kind)) continue;
      found.push({
        code: "undeclared-event-kind",
        severity: "advice",
        values: { key, kind, declared: [...allowed], registry: path },
        text:
          `${path}: $events.${key} names ${quoteSingle(kind)}, which is none of ` +
          `${allowed.join(", ")}, so no delivery carries its clauses`,
      });
    }
  }
  return found;
};

const elementMembers = (registry: RegistryObject): Map<string, Set<string>> => {
  const members = new Map<string, Set<string>>();
  for (const [name, entry] of Object.entries(elementDeclarations(registry))) {
    if (!Predicate.isObject(entry)) continue;
    const owners = entry["owners"];
    if (!Array.isArray(owners)) continue;
    for (const owner of owners) {
      if (!Predicate.isString(owner)) continue;
      let set = members.get(owner);
      if (set === undefined) {
        set = new Set<string>();
        members.set(owner, set);
      }
      set.add(name);
    }
  }
  return members;
};

const positionContainers = (
  tag: string,
  registry: RegistryObject,
  members: ReadonlyMap<string, ReadonlySet<string>>,
): Array<string> => {
  const inside = new Set<string>();
  const frontier: Array<string> = [tag];
  while (frontier.length > 0) {
    const current = frontier.pop()!;
    for (const member of members.get(current) ?? []) {
      if (member === tag || inside.has(member)) continue;
      const decoded = decodeElementDeclaration(registry[member]);
      if (
        Result.isSuccess(decoded) &&
        stateSpecs(decoded.success).some(([, spec]) => spec.record?.kind === "position")
      ) {
        continue;
      }
      inside.add(member);
      frontier.push(member);
    }
  }
  inside.add(tag);
  return [...inside].filter((name) => members.has(name)).sort();
};

const widgetAdvice = (
  tag: string,
  registry: RegistryObject,
  path: string,
): Array<SourceFinding> => {
  const decoded = decodeElementDeclaration(registry[tag]);
  if (Result.isFailure(decoded)) return [];
  const decl = decoded.success;
  const members = elementMembers(registry);
  const found: Array<SourceFinding> = [];
  for (const [verb, spec] of stateSpecs(decl)) {
    if (spec.record?.kind !== "position" || spec.record.within === undefined) {
      continue;
    }
    const within = spec.record.within;
    const containers = positionContainers(tag, registry, members);
    if (containers.includes(within)) continue;
    const suggestion =
      containers.length > 0
        ? containers.map((name) => `<${name}>`).join(" or ")
        : "this widget's own tag, and give the elements it reorders `owners` naming this widget";
    found.push({
      code: "position-container",
      severity: "advice",
      at: `<${tag}>`,
      values: { verb, within, containers, registry: path },
      text:
        `${path}: <${tag}> verb \`${verb}\` (\`verbs\`) records positions within <${within}>, ` +
        "but no declaration places an element of that tag, holding members of its own, at or " +
        "inside this widget, so a drop of the widget's own members is refused; " +
        `set \`verbs.${verb}.record.within\` to ${suggestion}`,
    });
  }
  return found;
};

/**
 * Advice for one package's or page's own registry declarations against the
 * composed vocabulary.
 */
export const declarationAdvice = (
  declarations: RegistryObject,
  registry: RegistryObject,
  path: string,
): Array<SourceFinding> => {
  const found = eventClauseAdvice(declarations, registry, path);
  for (const tag of Object.keys(declarations)) {
    if (isElementName(tag) && Object.hasOwn(registry, tag)) {
      found.push(...widgetAdvice(tag, registry, path));
    }
  }
  return found;
};
