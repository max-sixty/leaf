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
 * derive states, retractions, and goals.
 */
import { Equal, Predicate, Result, Schema, SchemaIssue } from "effect";
import { bodyIsData } from "../../browser/runtime/shared/declared-fact";
import { givesAnswer, isQuiet } from "../../browser/runtime/shared/question";
import browserRegistryJson from "../../browser/registry.json";
import defaultKernelRegistry from "../../browser/runtime/kernel-registry.json";
import { KERNEL_PROTOCOL, protocolOrder } from "../platform/leases";
import {
  RefusedError,
  type SourceFinding,
  type StructuredFinding,
  formatFindingText,
  formatQuoted,
} from "../platform/refusals";
import { getOrInsert, shellJoin } from "../platform/util";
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

export interface StateDefinition {
  readonly origin: string;
  readonly unit: string;
  readonly record: RecordSpec | null;
  readonly detail: JsonSchema;
}

export interface ComposedRegistry {
  readonly $events: {
    readonly protocol: string;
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
  readonly $states: Readonly<Record<string, Readonly<Record<string, StateDefinition>>>>;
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

export { KERNEL_PROTOCOL, protocolOrder };
export const HTML_NAME: string = defaultKernelRegistry.$names.html;
export const HTML_NAME_RE = new RegExp(`^${HTML_NAME}$`);
export const WIDGET_NAME: string = defaultKernelRegistry.$names.widget;
export const ELEMENT_ID = "[A-Za-z0-9][A-Za-z0-9_-]*";
export const DATA_SOURCE_NAME = HTML_NAME;
export const DATA_CONTRACT_NAME = "[a-z0-9][a-z0-9-]*(?:/[a-z0-9][a-z0-9-]*)*";
export const RANK = "[0-9a-z]*[1-9a-z]";

export const MODULES = "$modules";

/** Where each declared widget's module stands, by the `/widgets/` address it has. */
export const widgetAliases = (
  registry: Pick<ComposedRegistry, "$modules">,
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(registry.$modules).map(([tag, path]) => [
      `/widgets/${tag}.js`,
      `/${path}`,
    ]),
  );
export const INPUT_BINDINGS = ["source", "reference"] as const;
const LAYER_OWNED_EVENTS = ["handling", "answering"] as const;
const LAYER_OWNED_EVENTS_SET: ReadonlySet<string> = new Set(LAYER_OWNED_EVENTS);
const KERNEL_FACTS: ReadonlySet<string> = new Set([
  "$passages",
  "$names",
  "$marks",
  "$authored",
]);
const INVALIDATED_ATTRIBUTE = "invalidated";
export const GOAL_ATTRIBUTE = "goal";
export const NAME_ATTRIBUTE = "label";
const ID_REQUIRING_KEYS = [
  "verbs",
  "question",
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
    protocol: KERNEL_PROTOCOL,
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
        getOrInsert(map, key, () => new Set()).add(kind);
      }
    }
  }
  return map;
})();

const EMPTY_STRING_SET: ReadonlySet<string> = new Set();

export const kindsDeclaring = (flag: string): ReadonlySet<string> =>
  KINDS_BY_FLAG.get(flag) ?? EMPTY_STRING_SET;

// --- Effect Schemas for declarations and layer facts (types + validation) ---

const pattern = (re: RegExp) => Schema.String.pipe(Schema.check(Schema.isPattern(re)));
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

export const VerbSpecSchema = Schema.Struct({
  unit: Schema.NonEmptyString,
  detail: Schema.optionalKey(VerbDetailSpecSchema),
  record: Schema.optionalKey(RecordSpecSchema),
  task: OptTrue,
  runs: Schema.optionalKey(pattern(/^[^/]+\.(?:py|ts)$/u)),
  words: OptTrue,
}).pipe(
  Schema.annotate({
    description:
      "One verb a widget declares under `verbs`. Extending Leaf says what its fields mean.",
  }),
  Schema.check(
    Schema.makeFilter((v) => {
      if (v.words && v.record === undefined) return "`words` requires `record`";
      if (v.record !== undefined) {
        if (v.detail !== undefined) {
          return "recorded verb cannot declare `detail`";
        }
      } else if (v.detail === undefined) {
        return "verb must declare `detail` or `record`";
      }
      if (v.task && v.runs) {
        return "verb cannot declare both `task` and `runs`: the agent or the script does what the press asks";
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

export const ElementDeclarationSchema = Schema.Struct({
  description: NonBlank,
  attributes: AttributesSchemaDef,
  content: Schema.optionalKey(
    Schema.Literals(["markup", "members", "data", "markdown", "empty"]),
  ),
  verbs: Schema.optionalKey(nonEmptyRecord(HtmlName, VerbSpecSchema)),
  question: Schema.optionalKey(HtmlName),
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
  scrollable: Schema.optionalKey(Schema.Literals(["start", "end"])),
  flow: Schema.optionalKey(ConditionalTrue),
  inputs: Schema.optionalKey(nonEmptyRecord(HtmlName, InputSpecSchema)),
  outputs: Schema.optionalKey(
    nonEmptyRecord(PropertyIdent, Schema.Struct({ contract: DataContractName })),
  ),
  example: OptNonBlank,
  instructions: OptNonBlank,
});
export type ElementDeclaration = typeof ElementDeclarationSchema.Type;

const ClausesSchema = nonEmptyArray(
  Schema.Struct({ text: NonBlank, when: Schema.optionalKey(Schema.Unknown) }),
);

const LayerOwnedEvents = {
  handling: Schema.Record(Schema.String, ClausesSchema),
  answering: Schema.Record(Schema.String, ClausesSchema),
};
const DataFactsSchema = Schema.Struct({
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
});
const LayerFactsSchema = Schema.StructWithRest(
  Schema.Struct({
    $events: Schema.StructWithRest(
      Schema.Struct({ kinds: PlainObject, ...LayerOwnedEvents }),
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
    $data: DataFactsSchema,
    $reactions: Schema.StructWithRest(
      Schema.Struct({ emoji: Schema.UniqueArray(pattern(EMOJI_RE)) }),
      [PlainObject],
    ),
  }),
  [PlainObject],
);
type LayerFacts = typeof LayerFactsSchema.Type;

// What one package or page may say of the facts it adds to, each a part of the merged
// fact `LayerFactsSchema` reads.
const OwnFactsSchema = Schema.StructWithRest(
  Schema.Struct({
    $events: Schema.optionalKey(Schema.Struct(LayerOwnedEvents)),
    $data: Schema.optionalKey(DataFactsSchema),
  }),
  [PlainObject],
);

// Composing leaves out a name this Leaf doesn't know, as decoding does a key, instead of
// refusing it, so a page whose own control was written for another Leaf still opens.
// `unknownKeys` names each to the author.
const knownEntries = (declarations: RegistryObject): RegistryObject =>
  Object.fromEntries(
    Object.entries(declarations).filter(
      ([name, entry]) =>
        name.startsWith("$") ||
        isElementName(name) ||
        (LEAF_IDIOMS[name] !== undefined && Equal.equals(LEAF_IDIOMS[name], entry)),
    ),
  );
const decodeElementDeclaration = Schema.decodeUnknownResult(ElementDeclarationSchema);
const decodeLayerFacts = Schema.decodeUnknownResult(LayerFactsSchema, {
  errors: "all",
});
const EVERY_KEY = { errors: "all", onExcessProperty: "error" } as const;
const readOwnElement = Schema.decodeUnknownResult(ElementDeclarationSchema, EVERY_KEY);
const readOwnFacts = Schema.decodeUnknownResult(OwnFactsSchema, EVERY_KEY);

const UNKNOWN_KEY = "is a key this Leaf doesn't know";
const formatSchemaIssue = SchemaIssue.makeFormatterStandardSchemaV1({
  leafHook: (issue) =>
    issue._tag === "UnexpectedKey" ? UNKNOWN_KEY : SchemaIssue.defaultLeafHook(issue),
});

type DeclarationIssue = {
  readonly path: ReadonlyArray<SchemaPathSegment>;
  readonly reason: string;
};

const schemaIssueReadings = (
  issue: SchemaIssue.Issue,
): ReadonlyArray<DeclarationIssue> =>
  formatSchemaIssue(issue).issues.map((entry) => ({
    path: (entry.path ?? []).map((seg) => {
      const key =
        typeof seg === "object" && seg !== null && "key" in seg ? seg.key : seg;
      return typeof key === "number" ? key : String(key);
    }),
    reason: entry.message,
  }));

// --- Typed discriminated-union findings (single definition for types + messages) ---

export const GUARANTEES = {
  declared: "each widget's declaration means one thing to every part of Leaf",
  selected: "the page draws with the packages it selected",
  shows: "the user sees what the agent wrote",
  readAsWritten: "the user's recorded decisions are read as they were written",
  captured: "each revision draws every file it names, the same wherever it is shown",
  runs: "the user keeps a working page until the agent saves one whose code loads",
  confined: "no file from outside the page enters a revision or its export",
  lasting: "a package keeps working as Leaf updates",
} as const;

const MOVE_UNDER_PAGE =
  "move the file into page/ beside index.html and name it by that path, such as /page/style.css or /page/app.js";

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
    () =>
      "dependency escapes its source directory through a symlink; put the file itself there",
    GUARANTEES.confined,
  ),
  "dependency-unreadable": capture(
    (v: { readonly error: string }) => `cannot capture dependency: ${v.error}`,
  ),
  "module-missing": capture(
    () =>
      "neither the package nor Leaf's public modules have this file. To import another package's module, name it from the root, as in `/widgets/<tag>.js`",
  ),
  "module-private": capture(
    (v: { readonly specifier: string }) =>
      v.specifier.endsWith("vendor/effect.js")
        ? "this file is private to Leaf. Import Effect's names from `/vendor/effect-ui.js`"
        : "this file is private to Leaf. Of Leaf's files, a package imports only those that `$public-modules` in browser/runtime/kernel-registry.json lists",
    GUARANTEES.lasting,
  ),
  "import-unserved": capture(
    () =>
      "the page serves no module by this name. Its code imports its own files under page/, a public module such as /runtime/leaf.js, a module under /widgets/ of a package the page selects, or an http(s) URL",
    GUARANTEES.runs,
  ),
  "import-name": capture(
    (v: { readonly name: string }) =>
      v.name === "default"
        ? "has no default export; a widget's module exports its component with `export default`"
        : `exports no \`${v.name}\``,
    GUARANTEES.runs,
  ),
  "module-type": capture((v: { readonly specifier?: string }) =>
    v.specifier !== undefined && /\.[cm]?tsx?$/i.test(v.specifier)
      ? "a module dependency must be JavaScript or JSON. A `.ts` file works only under widgets/, imported by its `.js` path"
      : v.specifier?.endsWith(".json")
        ? 'a browser reads JSON as a module only where the import says so: `import data from "./data.json" with { type: "json" }`'
        : "a module dependency must be JavaScript or JSON",
  ),
  "json-syntax": capture(
    (v: { readonly error: string }) =>
      `a script imports this file, and it isn't JSON: ${v.error}`,
    GUARANTEES.runs,
  ),
  "module-outside-page": capture(
    () =>
      `a module the page imports is a public entry point such as /runtime/leaf.js, a declared layer widget module under /widgets/, an http(s) URL, or the page's own file under page/; ${MOVE_UNDER_PAGE}`,
  ),
  "script-not-utf8": capture(() => "JavaScript is not UTF-8"),
  "stylesheet-type": capture(() => "a stylesheet dependency must be a .css file"),
  "css-not-utf8": capture(() => "CSS is not UTF-8"),
  "unserved-media": plain(
    (v: { readonly ref: string }) =>
      `${v.ref} isn't a name \`leaf page media\` gives, so the page never serves it; run \`leaf page media <page> <file>\` and write the \`path\` it prints`,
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
    () =>
      "Leaf writes $layer when it selects the page's packages; leave it out of this registry",
    GUARANTEES.selected,
  ),
  "page-runs": declared(
    (v: { readonly verb: string }) =>
      `verb \`${v.verb}\` (\`verbs\`) \`runs\` a script, which only a package has; declare the widget in one (\`leaf package init\`)`,
  ),
  "no-layer": plain(
    (v: { readonly page: string }) =>
      `${v.page} has no layer.json this Leaf can read; run \`${shellJoin("leaf", "page", "init", v.page)}\` first`,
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
  "older-protocol": plain(
    (v: {
      readonly page: string;
      readonly leaf: string;
      readonly protocol: string;
      readonly recorded: string;
    }) =>
      `${v.page} was initialized by a Leaf at page protocol ${v.recorded},` +
      ` and this Leaf (${v.leaf}) speaks protocol ${v.protocol},` +
      ` so it cannot serve the page or write its log. Update the page's Leaf runtime` +
      ` with \`${shellJoin("leaf", "page", "init", v.page)}\`.`,
    GUARANTEES.readAsWritten,
  ),
  "newer-protocol": plain(
    (v: {
      readonly page: string;
      readonly leaf: string;
      readonly protocol: string;
      readonly recorded: string;
    }) =>
      `a newer Leaf wrote ${v.page}, at page protocol ${v.recorded}, and this one` +
      ` (${v.leaf}) opens pages up to ${v.protocol}, so it can't open this one.` +
      " Use a newer Leaf: in Claude Code, run `claude plugin update" +
      " leaf@leaf`, then /reload-plugins in each session left open.",
    GUARANTEES.readAsWritten,
  ),
  "layer-facts": declared(
    (v: DeclarationIssue) => `${formatJsonPath(v.path)}: ${v.reason}`,
  ),
  "invalid-when": declared(
    (v: SchemaReading & { readonly key: string; readonly kind: string }) =>
      `$events.${v.key}.${v.kind} clause \`when\` is not a valid JSON Schema: ${v.reason}`,
  ),
  "contract-schema": declared(
    (v: SchemaReading & { readonly contract: string }) =>
      `$data contract ${formatQuoted(v.contract)} has an invalid JSON Schema: ${v.reason}`,
  ),
  "contract-reference": declared(
    (v: { readonly contract: string; readonly reference: string }) =>
      `$data contract ${formatQuoted(v.contract)} schema reference ${formatQuoted(v.reference)}` +
      " names nothing in the contract's own `schema`, where every reference must resolve",
  ),
  "invalid-declaration": declared((v: DeclarationIssue) => {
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
      " declare each tag in this registry, or drop `lf-` from a helper module's name",
    GUARANTEES.shows,
  ),
  "needs-module": declared(
    (v: { readonly keys: ReadonlyArray<string>; readonly module: string }) =>
      `declares ${v.keys.join(", ")}, which a module provides, and has none at ${v.module} beside this registry`,
  ),
  "undeclared-attributes": declared(
    (v: { readonly key: string; readonly names: ReadonlyArray<string> }) =>
      `\`${v.key}\` names undeclared attributes ${JSON.stringify(v.names)}`,
  ),
  "reading-role-attr": declared(
    (v: { readonly role: "pane" | "group"; readonly attr: string }) =>
      `\`reading-role\` ${v.role} needs \`${v.attr}\` declared a string in \`attributes.properties\`` +
      (v.role === "pane" ? " and listed in `attributes.required`" : ""),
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
      `\`inputs\` binds by ${JSON.stringify(v.attrs)}, which the author writes, and a verb's \`record\` writes the same attribute; record the value in another`,
  ),
  "question-answer": declared(
    () =>
      "`question` must name a verb (`verbs`) that keeps one state for the widget and that `runs` no script",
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
      ` already decides (${formatQuoted(v.unit)}); leave \`unit\` out, or, to keep a state for each member, declare a \`detail\` that names it in place of \`record\``,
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
      " data or markdown",
  ),
  "record-type": declared(
    (v: { readonly verb: string; readonly attr: string }) =>
      `verb \`${v.verb}\` (\`verbs\`) record attribute \`${v.attr}\` must be` +
      " declared a string or string enum; HTML attributes cannot restore another JSON type",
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

export const formatFindingsMessage = (findings: ReadonlyArray<SourceFinding>): string =>
  findings.map((f) => f.text).join("\n");

export const findingsToRefusedError = (
  findings: ReadonlyArray<RegistryFinding>,
): RefusedError =>
  new RefusedError({
    reason: formatFindingsMessage(findings),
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
export const completeDeclarations = (registry: RegistryObject): RegistryObject => {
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

export const stateSpecs = (
  entry: Pick<ElementDeclaration, "verbs"> | undefined,
): Array<readonly [string, VerbSpec]> => Object.entries(entry?.verbs ?? {});

const detailProperties = (detail: VerbDetailSpec | undefined): RegistryObject =>
  Predicate.isObject(detail?.properties) ? detail.properties : {};

const detailRequired = (detail: VerbDetailSpec | undefined): ReadonlyArray<string> =>
  Array.isArray(detail?.required) ? detail.required.filter(Predicate.isString) : [];

/** A logged event's verb as its widget's tag declares it, or null for any other event. */
const loggedVerb = (
  registry: ComposedRegistry | null,
  event: Readonly<{
    readonly verb?: unknown;
    readonly meaning?: unknown;
  }>,
): { readonly tag: string; readonly spec: VerbSpec } | null => {
  const { meaning } = event;
  const state = Predicate.isObject(meaning) ? meaning["state"] : undefined;
  const tag = Predicate.isObject(state) ? state["origin"] : undefined;
  if (
    registry === null ||
    !Predicate.isString(tag) ||
    !Predicate.isString(event.verb)
  ) {
    return null;
  }
  const spec = elementDeclaration(registry, tag)?.verbs?.[event.verb] ?? null;
  return spec === null ? null : { tag, spec };
};

export const asksAgent = (
  ...[registry, event]: Parameters<typeof loggedVerb>
): boolean => loggedVerb(registry, event)?.spec.task === true;

/** The package script an act runs (`$verbs.runs`), with the tag whose package holds it. */
export interface ScriptRun {
  readonly tag: string;
  readonly script: string;
}

export const scriptRun = (
  ...[registry, event]: Parameters<typeof loggedVerb>
): ScriptRun | null => {
  const verb = loggedVerb(registry, event);
  return verb?.spec.runs === undefined
    ? null
    : { tag: verb.tag, script: verb.spec.runs };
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
  readonly verbs?: Readonly<Record<string, DetailSpec>> | undefined;
  readonly attributes?: AttributesSchema | undefined;
}

interface DetailSpec {
  readonly unit?: string | undefined;
  readonly detail?: JsonSchemaObject | undefined;
  readonly record?: RecordSpec | undefined;
  readonly words?: boolean | undefined;
}

/** Whether `{ value: null }` clears what `verb` records: an attribute's value, which then
 *  reads as an element without the attribute does, or the answer to the widget's question. */
export const clearable = (
  entry: Pick<ElementDeclaration, "question" | "verbs">,
  verb: string,
): boolean => verb === entry.question || entry.verbs?.[verb]?.record?.kind === "value";

/** Whether an act clears what its verb records. What that means is Leaf's to say, so the
 *  attribute's or the verb's own schema has no part in it. */
export const clears = (
  entry: Pick<ElementDeclaration, "question" | "verbs">,
  { verb, detail }: { verb: string; detail: Readonly<Record<string, unknown>> },
): boolean =>
  clearable(entry, verb) && !givesAnswer(detail) && Object.keys(detail).length === 1;

/** Derive the event payload schema for a widget verb (recorded effect or custom detail). */
export const detailSchema = (
  entry: DetailEntry,
  spec: DetailSpec,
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
  const required = Object.keys(properties);
  // What the agent changed in the words that the user's save leaves out.
  if (record.kind === "body") {
    const text = { type: "string" };
    properties["unmerged"] = {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        properties: { was: text, now: text },
        required: ["was", "now"],
        additionalProperties: false,
      },
    };
  }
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
): StateDefinition =>
  structuredClone({
    origin,
    unit: spec.unit ?? "widget",
    record: spec.record ?? null,
    detail: semanticSchema(detailSchema(entry, spec)) as JsonSchema,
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

/** Format the visual-part prefixes a widget admits for error prose. */
export const admittedParts = (prefixes: ReadonlyArray<string>): string =>
  prefixes.length > 0
    ? `ids starting with ${prefixes.map(formatQuoted).join(" or ")}`
    : "no visual parts";

// --- Composition stamps (run strictly AFTER validation) ---

const namedAttributes = (
  decl: ElementDeclaration,
): Array<readonly [string, string]> => {
  const found: Array<readonly [string, string]> = [["id", ELEMENT_ID]];
  for (const spec of Object.values(decl.inputs ?? {})) {
    if (spec.source !== undefined) found.push([spec.source, DATA_SOURCE_NAME]);
  }
  return found;
};

const stampAttributeConstraints = (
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
    stamped[tag] = { ...decl, attributes: { ...decl.attributes, properties } };
  }
  return stamped;
};

const stampDerivedStates = (
  registry: RegistryObject,
): Readonly<Record<string, RegistryObject>> => {
  const states: Record<string, RegistryObject> = {};
  for (const tag of Object.keys(elementDeclarations(registry))) {
    const decl = elementDeclaration(registry, tag)!;
    const properties = decl.attributes.properties as RegistryObject;
    if (decl.verbs !== undefined) {
      const specs = stateSpecs(decl);
      const byVerb: RegistryObject = {};
      for (const [name, spec] of specs) {
        byVerb[name] = stateDefinition(tag, decl, spec);
      }
      states[tag] = byVerb;
      if (specs.some(([, spec]) => spec.unit === "widget")) {
        properties[INVALIDATED_ATTRIBUTE] = { type: "boolean" };
      }
    }
    if (decl.question !== undefined) {
      properties[GOAL_ATTRIBUTE] = { type: "string" };
      properties["settled"] = { type: "boolean" };
    }
  }
  return states;
};

// --- Validation (returns typed findings, never throws for control flow) ---

const isJsonSchema = (value: unknown): value is JsonSchema =>
  Predicate.isBoolean(value) || Predicate.isObject(value);

export const upgraded = (
  registry: Readonly<Record<string, unknown>>,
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
    return schemaIssueReadings(error.issue).map((reading) =>
      fail("layer-facts", reading),
    );
  });

const validateLayerDeclarations = (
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
      fail("invalid-declaration", schemaIssueReadings(decoded.failure.issue)[0]!),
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
  if (Predicate.isObject(decl.flow)) conditions.push(["flow", decl.flow.when]);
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
  const answerVerb =
    decl.question !== undefined ? decl.verbs?.[decl.question] : undefined;
  if (
    decl.question !== undefined &&
    (answerVerb === undefined ||
      answerVerb.unit !== "widget" ||
      answerVerb.runs !== undefined)
  ) {
    return fail("question-answer", {});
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
  const slots = new Map<string, Array<string>>();
  for (const [verb, spec] of stateSpecs(decl)) {
    if (spec.record === undefined) continue;
    const attr =
      spec.record.kind === "value" || spec.record.kind === "attribute"
        ? spec.record.attr
        : null;
    const slotKey = `${spec.unit}\0${spec.record.kind}\0${attr ?? ""}`;
    const held = slots.get(slotKey) ?? [];
    // A widget can keep the user's marks where their answer will stand, and answers with
    // them once the user sends it.
    const clash = held.find(
      (other) =>
        !(verb === decl.question && isQuiet(decl, other)) &&
        !(other === decl.question && isQuiet(decl, verb)),
    );
    if (clash !== undefined) {
      return fail("shared-slot", {
        verbs: [verb, clash],
        unit: spec.unit,
        kind: spec.record.kind,
        attr,
      });
    }
    slots.set(slotKey, [...held, verb]);
  }

  // Record & custom detail contracts
  for (const [verb, spec] of stateSpecs(decl)) {
    if (spec.record === undefined) {
      const detailProps = detailProperties(spec.detail);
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

  return null;
};

/**
 * Validate one complete vocabulary in order: layer facts -> declaration structure ->
 * derived attribute constraints -> cross-declaration relations, refusing with the
 * first problem per independent unit. Returns the vocabulary as decoded, which every
 * reader takes, so a key the schemas don't know has no effect anywhere.
 */
export const validateRegistry = (
  registry: RegistryObject,
  source: string,
): Result.Result<RegistryObject, ReadonlyArray<RegistryFinding>> => {
  const facts = checkLayerFacts(registry, source);
  if (Result.isFailure(facts)) return Result.fail(facts.failure);

  const findings: Array<RegistryFinding> = [
    ...validateLayerDeclarations(facts.success, source),
  ];

  const { declarations, findings: schemaFindings } = decodeWidgetSchemas(
    elementDeclarations(registry),
    source,
  );
  if (schemaFindings.length > 0) {
    findings.push(...schemaFindings);
    return Result.fail(findings);
  }

  const stamped = stampAttributeConstraints(declarations, facts.success.$tones.names);
  const decoded: RegistryObject = { ...facts.success, ...stamped };
  for (const [tag, decl] of Object.entries(stamped)) {
    const problem = validateWidgetRelationsEntry(tag, decl, decoded, source);
    if (problem !== null) findings.push(problem);
  }

  return findings.length > 0 ? Result.fail(findings) : Result.succeed(decoded);
};

/**
 * Canonical single-pass vocabulary composition:
 * merge raw layer + page declarations -> resolve `$modules` -> complete defaults
 * -> validate structure -> stamp derived attribute constraints -> validate
 * relations -> derive states, retractions, and goals -> attach `$layer`.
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
    mergeLayerDeclarations(merged, structuredClone(knownEntries(decls)));
  }
  const layerKeys = new Set(Object.keys(merged));
  mergeLayerDeclarations(merged, structuredClone(knownEntries(pageDeclarations)));
  merged[MODULES] = modulePaths(merged, new Set(options.widgetPaths), [
    "page/widgets",
    "widgets",
  ]);
  completeDeclarations(merged);
  const validated = validateRegistry(merged, options.source);
  if (Result.isFailure(validated)) return Result.fail(validated.failure);
  const decoded = validated.success;
  for (const tag of Object.keys(pageDeclarations)) {
    const verbs = stateSpecs(elementDeclaration(decoded, tag));
    const running = verbs.find(([, spec]) => spec.runs !== undefined);
    if (running !== undefined) {
      const values = { registry: options.source, verb: running[0] };
      return Result.fail([registryFinding("page-runs", values, tag)]);
    }
  }

  const ordered: RegistryObject = {};
  for (const key of layerKeys) ordered[key] = decoded[key];
  ordered[MODULES] = decoded[MODULES];
  ordered["$states"] = stampDerivedStates(decoded);
  ordered["$layer"] = { packages: [...options.packageNames] };
  for (const key of Object.keys(merged)) {
    if (!Object.hasOwn(ordered, key)) ordered[key] = decoded[key];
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
        severity: "warning",
        values: { key, kind, declared: [...allowed], registry: path },
        text:
          `${path}: $events.${key} names ${quoteSingle(kind)}, which is none of ` +
          `${allowed.join(", ")}, so no delivery carries its clauses`,
      });
    }
  }
  return found;
};

export const elementMembers = (
  registry: ComposedRegistry | RegistryObject,
): Map<string, Set<string>> => {
  const members = new Map<string, Set<string>>();
  for (const [name, entry] of Object.entries(elementDeclarations(registry))) {
    if (!Predicate.isObject(entry)) continue;
    const owners = entry["owners"];
    if (!Array.isArray(owners)) continue;
    for (const owner of owners) {
      if (!Predicate.isString(owner)) continue;
      getOrInsert(members, owner, () => new Set<string>()).add(name);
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
      const specs = stateSpecs(elementDeclaration(registry, member));
      if (specs.some(([, spec]) => spec.record?.kind === "position")) {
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
  const members = elementMembers(registry);
  const found: Array<SourceFinding> = [];
  for (const [verb, spec] of stateSpecs(elementDeclaration(registry, tag))) {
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
      severity: "warning",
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
 * What one package's or page's own declarations say that composing them leaves out, read
 * by the schemas that leave it out, before another package's declaration replaces any. It
 * is an error, since an author who misspelled `question` would have an answer that no one
 * hears. `checkSource` says where it only advises.
 */
const unknownKeys = (
  declarations: RegistryObject,
  path: string,
): Array<SourceFinding> => {
  const known = completeDeclarations(structuredClone(knownEntries(declarations)));
  const names = Object.keys(declarations).filter((name) => !Object.hasOwn(known, name));
  const unknownIn = (read: Result.Result<unknown, Schema.SchemaError>) =>
    Result.isFailure(read)
      ? schemaIssueReadings(read.failure.issue)
          .filter(({ reason }) => reason === UNKNOWN_KEY)
          .map(({ path }) => path)
      : [];
  const keys = [
    ...names.map((name) => [name]),
    ...unknownIn(readOwnFacts(known)),
    ...Object.entries(elementDeclarations(known)).flatMap(([tag, entry]) =>
      unknownIn(readOwnElement(entry)).map((rest) => [tag, ...rest]),
    ),
  ];
  return keys.map((key) => ({
    code: "unknown-key",
    severity: "error",
    values: { path: key, registry: path },
    text:
      `${path}: take out \`${formatJsonPath(key)}\`, or correct its spelling: it ` +
      `${UNKNOWN_KEY}, so it has no effect. A data contract goes under ` +
      "$data.contracts, and a package describes its own classes in " +
      "`instructions/author.md`",
  }));
};

/**
 * What one package's or page's own registry declarations say that has no effect in the
 * composed vocabulary, or not the one they ask for.
 */
export const declarationFindings = (
  declarations: RegistryObject,
  registry: RegistryObject,
  path: string,
): Array<SourceFinding> => {
  const found = [
    ...unknownKeys(declarations, path),
    ...eventClauseAdvice(declarations, registry, path),
  ];
  for (const tag of Object.keys(declarations)) {
    if (isElementName(tag) && Object.hasOwn(registry, tag)) {
      found.push(...widgetAdvice(tag, registry, path));
    }
  }
  return found;
};
