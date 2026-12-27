/**
 * Compose the parts of the product documents (`docs/*.html`) that other sources own.
 *
 * Every page under `docs/` is a Leaf source, authored for what only it decides: its
 * prose, which examples the catalog shows and under which headings, and where each part
 * below sits. A part whose facts another source owns is authored as an empty slot, and
 * every builder of a product document fills it here from that owner directly in-process:
 *
 * - `nav.sitenav`: the site's routes (`SITE_NAV`), the page's own marked current;
 * - an `<img>` inside a link to `/examples/<name>/`: that example's catalog preview;
 * - a catalog link's (`a.example-link`) `id`, `example-<name>`, its `.example-description`,
 *   and its `.example-packages`;
 * - `table#all-verbs > tbody`: every verb (`verbs`) the kernel and bundled packages
 *   declare, in registry order;
 * - `nav.reference-index` and `div.reference-list`: the core layer's `$keys`
 *   (`browser/registry.json`);
 * - `div.schema-list`: each declared schema in the group its `data-schemas` names;
 * - `lf-text-document[data-prompt]`: the prompt its `data-prompt` names (`prompts.ts`).
 *
 * A slot that already holds content is refused, since a copy there would go stale
 * silently. Edits splice into the authored source at `parse5`'s own offsets so every
 * byte outside a slot is published as written.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Effect, Equal, type FileSystem, type Path, Predicate } from "effect";
import type { CliError } from "effect/cli";
import type { ChildProcessSpawner } from "effect/process";
import type { FileLock } from "../../../server/platform/file-lock.ts";
import { spliceText } from "../../../server/serving/delivery.ts";
import { mediaName } from "../../../server/serving/media.ts";
import {
  elementAttrs,
  escapeHtml,
  type HtmlElement,
  type HtmlNode,
  isHtmlElement,
  isHtmlTemplate,
  parseSourceDocument,
} from "../../../server/source/html.ts";
import {
  completeDeclarations,
  isElementName,
  kernelRegistry,
  type RegistryObject,
} from "../../../server/source/registry.ts";
import { MEDIA_DIR } from "../../../server/source/urls.ts";
import { tryAsync, tryUser, userError } from "./cli.ts";
import { assetsCheckout, pinnedAssets } from "./leaf-assets.ts";
import { type PromptName, promptReferences, renderPrompts } from "./prompts.ts";
import { REPO_ROOT } from "./repo.ts";

export const PRODUCT_DOCS = "docs";
export const WORKED_EXAMPLES = "examples";

const ASSETS_DIR = path.join(REPO_ROOT, "browser");
const KERNEL_REGISTRY_PATH = path.join(ASSETS_DIR, "runtime", "kernel-registry.json");
const SERVED_SCHEMA_SOURCE = path.join(
  REPO_ROOT,
  "server",
  "serving",
  "served-state.ts",
);
const INTERACTION_SCHEMA_PATH = path.join(
  REPO_ROOT,
  "server",
  "records",
  "interaction-batch.schema.json",
);
const SERVER_SCHEMAS_MODULE = path.join(
  REPO_ROOT,
  "build",
  "browser",
  "server-schemas.mjs",
);

const EVENTS_REFERENCE =
  "https://github.com/max-sixty/leaf/blob/main/server/records/events.md";

/** The site's route bar, the brand first. */
export const SITE_NAV: ReadonlyArray<readonly [href: string, label: string]> = [
  ["/", "leaf"],
  ["/examples/", "Examples"],
  ["/using/", "Using"],
  ["/how-it-works/", "How it works"],
  ["/extending/", "Extending"],
  ["https://github.com/max-sixty/leaf", "GitHub"],
];

/** A `$keys` entry longer than its first sentence by this many words keeps the rest behind a disclosure. */
const COLLAPSED_DETAIL_WORDS = 30;

/** The reference's sections, each by the key it opens on, in `$keys` order. */
const KEY_SECTIONS: Readonly<Record<string, readonly [title: string, intro: string]>> =
  {
    attributes: ["Element", "The element's attributes and what it holds."],
    verbs: ["State", "What the user can do with the element, and what it asks them."],
    owners: ["Structure", "Where the element may stand, and what it names."],
    verbatim: [
      "Words",
      "How the element's words and parts take comments, and whether it stands in a " +
        "line of text.",
    ],
    views: ["Paint", "How much room the element takes, and which of its views shows."],
    inputs: ["Data", "The values the element reads and publishes."],
    example: ["Authoring", "What an agent reads before it writes the element."],
  };

type JsonObject = Record<string, unknown>;

export const escapeHtmlFull = (value: string): string =>
  escapeHtml(value, true).replaceAll("'", "&#x27;");

const readJsonObject = (filePath: string): JsonObject =>
  JSON.parse(fs.readFileSync(filePath, "utf8")) as JsonObject;

/** Walk all HTML elements in document order beneath `root`. */
export const walkHtmlElements = (
  root: { readonly childNodes: ReadonlyArray<HtmlNode> },
  options?: { readonly enterTemplates?: boolean },
): Array<HtmlElement> => {
  const enterTemplates = options?.enterTemplates ?? false;
  const found: Array<HtmlElement> = [];
  const stack: Array<HtmlNode> = [...root.childNodes].reverse();
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (!isHtmlElement(node)) continue;
    found.push(node);
    const children =
      enterTemplates && isHtmlTemplate(node)
        ? node.content.childNodes
        : node.childNodes;
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push(children[i]!);
    }
  }
  return found;
};

export const hasClass = (
  attrs: Readonly<Record<string, string>>,
  cls: string,
): boolean => (attrs["class"] ?? "").split(/\s+/).includes(cls);

const stemOf = (filePath: string): string =>
  path.basename(filePath, path.extname(filePath));

/** The site's index is `/`; every other document uses `/<stem>/`. */
export const productRoute = (source: string): string => {
  const stem = stemOf(source);
  return stem === "index" ? "/" : `/${stem}/`;
};

/** The page path an image takes once `leaf page media` has stored it. */
export const mediaUrl = (source: string): string =>
  `/${MEDIA_DIR}/${mediaName(fs.readFileSync(source), path.extname(source))}`;

/** Where an asset tree holds one example's catalog preview. */
export const catalogPreview = (assets: string, name: string): string =>
  path.join(assets, "examples", `example-${name}.jpg`);

const EXAMPLE_HREF_RE = /^\/examples\/([^/]+)\/$/;

/** The example a link opens, or `null` for any other destination. */
export const exampleName = (attrs: Readonly<Record<string, string>>): string | null => {
  const match = EXAMPLE_HREF_RE.exec(attrs["href"] ?? "");
  return match?.[1] ?? null;
};

/** Catalog examples in the order `docs/examples.html` presents them. */
export const catalogSources = (root: string = REPO_ROOT): Array<string> => {
  const catalogPath = path.join(root, PRODUCT_DOCS, "examples.html");
  const doc = parseSourceDocument(fs.readFileSync(catalogPath, "utf8"));
  const sources: Array<string> = [];
  for (const el of walkHtmlElements(doc.tree)) {
    if (el.tagName !== "a") continue;
    const attrs = elementAttrs(el);
    if (!hasClass(attrs, "example-link") || !attrs["href"]) continue;
    const stem = attrs["href"].replace(/^\/examples\//, "").replace(/^\/+|\/+$/g, "");
    sources.push(path.join(root, WORKED_EXAMPLES, `${stem}.html`));
  }
  return sources;
};

const readDocumentMetadata = (
  sourcePath: string,
): readonly [title: string, description: string] => {
  const doc = parseSourceDocument(fs.readFileSync(sourcePath, "utf8"));
  let description = "";
  for (const el of walkHtmlElements(doc.tree)) {
    if (el.tagName !== "meta") continue;
    const attrs = elementAttrs(el);
    if (attrs["name"]?.toLowerCase() === "description") {
      description = (attrs["content"] ?? "").trim();
      break;
    }
  }
  if (!doc.title || !description) {
    throw userError(
      `${sourcePath}: a published page needs a <title> and a description`,
    );
  }
  return [doc.title, description];
};

/** Extract `<title>` and `<meta name="description">` from a published page. */
export const documentMetadata = (
  sourcePath: string,
): Effect.Effect<readonly [title: string, description: string], CliError.UserError> =>
  tryUser(() => readDocumentMetadata(sourcePath));

const siteNav = (current: string): Array<string> =>
  SITE_NAV.map(([href, label], index) => {
    let attrs = index === 0 ? ' class="brand"' : "";
    attrs += ` href="${href}"`;
    if (href === current) attrs += ' aria-current="page"';
    return `<a${attrs}>${label}</a>`;
  });

const markupRecord = (verbState: JsonObject): string => {
  const shape = verbState["record"] as JsonObject | null | undefined;
  if (!shape) return "none";
  const kind = shape["kind"];
  if (kind === "position")
    return `position in an <code>${String(shape["within"])}</code>`;
  if (kind === "body") return "body";
  const written = verbState["writer"] === "agent" ? ", written by the agent" : "";
  return `<code>${String(shape["attr"])}</code> attribute${written}`;
};

/** The core layer's registry, then each bundled package's, in package order. */
const registries = (): Array<string> => {
  const pkgsDir = path.join(REPO_ROOT, "packages");
  const pkgRegs = fs
    .readdirSync(pkgsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((name) => path.join(pkgsDir, name, "registry.json"))
    .filter((regPath) => fs.existsSync(regPath));
  return [path.join(ASSETS_DIR, "registry.json"), ...pkgRegs];
};

const verbRows = (): Array<string> => {
  const rows: Array<string> = [];
  for (const regPath of registries()) {
    const completed = completeDeclarations(
      structuredClone(readJsonObject(regPath)) as RegistryObject,
    );
    for (const [tag, rawElement] of Object.entries(completed)) {
      if (!isElementName(tag) || !Predicate.isObject(rawElement)) continue;
      const verbs = (rawElement as JsonObject)["verbs"];
      if (!Predicate.isObject(verbs)) continue;
      for (const [verb, rawState] of Object.entries(verbs as JsonObject)) {
        if (!Predicate.isObject(rawState)) continue;
        const verbState = rawState as JsonObject;
        const unit = String(verbState["unit"]);
        const cells = [
          `<code>${tag}</code>`,
          `<code>${verb}</code>`,
          unit === "widget" ? "the widget" : `<code>detail.${unit}</code>`,
          markupRecord(verbState),
        ];
        rows.push(`<tr>${cells.map((cell) => `<td>${cell}</td>`).join("")}</tr>`);
      }
    }
  }
  return rows;
};

const examplePackages = (source: string): string => {
  const doc = parseSourceDocument(fs.readFileSync(source, "utf8"));
  const presentTags = new Set(
    walkHtmlElements(doc.tree, { enterTemplates: true }).map((el) => el.tagName),
  );
  const used: Array<string> = [];
  for (const regPath of registries().slice(1)) {
    const raw = readJsonObject(regPath);
    const tags = Object.keys(raw).filter(isElementName);
    if (tags.some((tag) => presentTags.has(tag))) {
      used.push(path.basename(path.dirname(regPath)));
    }
  }
  return used.join(" · ");
};

const registryKeys = (): Array<readonly [key: string, text: string]> => {
  const raw = readJsonObject(path.join(ASSETS_DIR, "registry.json"))["$keys"] as Record<
    string,
    string
  >;
  return Object.entries(raw).filter(([key]) => key !== "description");
};

const keyProse = (text: string): string =>
  escapeHtml(text, false).replace(/`([^`]+)`/g, "<code>$1</code>");

const keySummary = (text: string): readonly [lead: string, detail: string] => {
  const sep = text.indexOf(". ");
  if (sep === -1) return [text, ""];
  const first = text.slice(0, sep);
  const detail = text.slice(sep + 2);
  const wordCount = detail.trim().split(/\s+/).filter(Boolean).length;
  if (wordCount < COLLAPSED_DETAIL_WORDS) return [text, ""];
  return [`${first}.`, detail];
};

const keyIndex = (): Array<string> =>
  registryKeys().map(([key]) => `<a href="#${key}"><code>${key}</code></a>`);

const keyEntry = (
  entryId: string,
  heading: string,
  text: string,
  label: string,
): string => {
  const [lead, detail] = keySummary(text);
  const contract = detail
    ? '<details class="reference-more">' +
      `<summary aria-label="Full ${label} contract">Full contract</summary>` +
      `<p>${keyProse(detail)}</p>` +
      "</details>"
    : "";
  return (
    `<section class="reference-entry" id="${entryId}">` +
    `<h4>${heading}</h4>` +
    `<div class="reference-copy"><p>${keyProse(lead)}</p>${contract}</div>` +
    "</section>"
  );
};

const keyEntries = (): Array<string> => {
  const keys = registryKeys();
  const keySet = new Set(keys.map(([key]) => key));
  const unknown = Object.keys(KEY_SECTIONS)
    .filter((key) => !keySet.has(key))
    .sort();
  if (unknown.length > 0) {
    throw userError(
      `KEY_SECTIONS opens on keys $keys doesn't document: ${JSON.stringify(unknown)}`,
    );
  }
  const entries: Array<string> = [];
  for (const [key, text] of keys) {
    const section = KEY_SECTIONS[key];
    if (section !== undefined) {
      const [title, intro] = section;
      entries.push(
        `<h3 class="reference-section" id="keys-${title.toLowerCase()}">${title}</h3>` +
          `<p class="reference-section-intro">${keyProse(intro)}</p>`,
      );
    }
    entries.push(keyEntry(key, `<code>${key}</code>`, text, key));
  }
  return entries;
};

// --- Schema table rendering ---

const schemaReference = (ref: string): string => {
  const hash = ref.indexOf("#");
  const uri = hash === -1 ? ref : ref.slice(0, hash);
  const pointer = hash === -1 ? "" : ref.slice(hash + 1);
  if (!uri) {
    const name = pointer.startsWith("/$defs/")
      ? pointer.slice("/$defs/".length)
      : pointer;
    const slash = name.indexOf("/");
    const target = slash === -1 ? name : name.slice(0, slash);
    const propMarker = "/properties/";
    const propIdx = name.indexOf(propMarker);
    const label =
      propIdx !== -1
        ? `${name.slice(0, propIdx)}'s <code>${name.slice(propIdx + propMarker.length)}</code>`
        : name || "served state";
    return `<a href="#served-${target || "state"}">${label}</a>`;
  }
  if (uri === "leaf:verb") {
    return '<a href="/extending/#verbs">verb (<code>verbs</code>)</a>';
  }
  if (uri === "leaf:event") {
    return '<a href="#events">event</a>';
  }
  let kind = uri.startsWith("leaf:event/") ? uri.slice("leaf:event/".length) : uri;
  if (kind.startsWith("leaf:message/")) kind = kind.slice("leaf:message/".length);
  const field = pointer.startsWith("/properties/")
    ? pointer.slice("/properties/".length)
    : pointer;
  const named = field
    ? `<code>${kind}</code>'s <code>${field}</code>`
    : `<code>${kind}</code>`;
  return `<a href="#event-${kind}">${named}</a>`;
};

const kindLabel = (schema: JsonObject, kind: string): string => {
  const values = schema["additionalProperties"];
  if (kind === "array" && Array.isArray(schema["prefixItems"])) {
    return `[${schema["prefixItems"].map(typeLabel).join(", ")}]`;
  }
  if (kind === "array") {
    const items = Object.hasOwn(schema, "items") ? schema["items"] : true;
    return `array of ${typeLabel(items)}`;
  }
  if (
    kind === "object" &&
    Predicate.isObject(values) &&
    (!Predicate.isObject(schema["properties"]) ||
      Object.keys(schema["properties"] as JsonObject).length === 0)
  ) {
    return `map of ${typeLabel(values)}`;
  }
  if (kind === "string" && typeof schema["format"] === "string") {
    return `string (${schema["format"]})`;
  }
  return kind;
};

const ANNOTATION_KEYS = new Set([
  "description",
  "title",
  "default",
  "examples",
  "readOnly",
  "writeOnly",
]);

/**
 * Flatten Effect's `allOf` annotation wrapper (`{ allOf: [{ $ref }, { description }] }`
 * or `{ type, allOf: [{ description }] }`) so `typeLabel` and `fieldRows` see the
 * underlying schema and its field description directly.
 */
const flattenAnnotations = (obj: JsonObject): JsonObject => {
  if (!Array.isArray(obj["allOf"])) return obj;
  const out: JsonObject = { ...obj };
  const remaining: Array<unknown> = [];
  for (const part of obj["allOf"]) {
    if (!Predicate.isObject(part)) {
      remaining.push(part);
      continue;
    }
    const keys = Object.keys(part);
    if (keys.length > 0 && keys.every((key) => ANNOTATION_KEYS.has(key))) {
      for (const [key, value] of Object.entries(part)) {
        if (!Object.hasOwn(out, key)) out[key] = value;
      }
    } else {
      remaining.push(part);
    }
  }
  if (remaining.length === 0) {
    delete out["allOf"];
    return out;
  }
  if (
    remaining.length === 1 &&
    Predicate.isObject(remaining[0]) &&
    !Object.hasOwn(out, "$ref") &&
    !Object.hasOwn(out, "type") &&
    !Object.hasOwn(out, "anyOf") &&
    !Object.hasOwn(out, "oneOf") &&
    !Object.hasOwn(out, "properties")
  ) {
    delete out["allOf"];
    return { ...(remaining[0] as JsonObject), ...out };
  }
  out["allOf"] = remaining;
  return out;
};

const typeLabel = (schema: unknown): string => {
  if (
    schema === true ||
    (Predicate.isObject(schema) && Object.keys(schema).length === 0)
  ) {
    return "any";
  }
  if (schema === false) return "nothing";
  if (!Predicate.isObject(schema)) return "any";
  const obj = flattenAnnotations(schema as JsonObject);
  if (typeof obj["$ref"] === "string") return schemaReference(obj["$ref"]);
  if (Object.hasOwn(obj, "const")) {
    return `<code>${escapeHtmlFull(JSON.stringify(obj["const"]))}</code>`;
  }
  if (Array.isArray(obj["enum"])) {
    return obj["enum"]
      .map((value) => `<code>${escapeHtmlFull(JSON.stringify(value))}</code>`)
      .join(" | ");
  }
  const union = (obj["anyOf"] ?? obj["oneOf"]) as ReadonlyArray<unknown> | undefined;
  if (Array.isArray(union) && union.length > 0 && !Object.hasOwn(obj, "type")) {
    return [...new Set(union.map(typeLabel))].join(" or ");
  }
  const kinds = obj["type"] ?? (Object.hasOwn(obj, "properties") ? "object" : "any");
  const list = typeof kinds === "string" ? [kinds] : (kinds as ReadonlyArray<string>);
  return list.map((kind) => kindLabel(obj, kind)).join(" or ");
};

const variantLabel = (branch: JsonObject): string => {
  const props = branch["properties"];
  if (!Predicate.isObject(props)) return "";
  const held: Array<string> = [];
  for (const [name, field] of Object.entries(props as JsonObject)) {
    if (
      Predicate.isObject(field) &&
      (Object.hasOwn(field, "const") || Object.hasOwn(field, "enum"))
    ) {
      held.push(`<code>${name}</code> is ${typeLabel(field)}`);
    }
  }
  return held.join(" and ");
};

const when = (label: string): string => (label ? `when ${label}` : "");

const codeList = (names: ReadonlyArray<string>): string =>
  names.map((name) => `<code>${name}</code>`).join(", ");

const requirement = (clause: unknown): string => {
  if (!Predicate.isObject(clause)) return "";
  const obj = clause as JsonObject;
  const parts: Array<string> = [];
  if (Array.isArray(obj["required"]) && obj["required"].length > 0) {
    parts.push(`requires ${codeList(obj["required"] as ReadonlyArray<string>)}`);
  }
  const excluded = Predicate.isObject(obj["not"]) ? (obj["not"] as JsonObject) : {};
  const excludedAnyOf = Array.isArray(excluded["anyOf"])
    ? (excluded["anyOf"] as ReadonlyArray<JsonObject>)
    : [];
  const forbidden: Array<string> = [];
  for (const group of [excluded, ...excludedAnyOf]) {
    if (
      Predicate.isObject(group) &&
      Array.isArray(group["required"]) &&
      group["required"].length === 1
    ) {
      forbidden.push(String(group["required"][0]));
    }
  }
  if (forbidden.length > 0) {
    parts.push(`forbids ${codeList(forbidden)}`);
  }
  return parts.join(" and ");
};

type FieldRow =
  | readonly [note: string]
  | readonly [fieldPath: string, type: string, required: boolean, description: string];

/**
 * When an Effect `Schema.Union` of structs has no top-level `properties`, factor
 * fields with identical schema and requiredness across every branch to the top
 * so each variant lists only what differs.
 */
const factorUnionBranches = (obj: JsonObject): JsonObject => {
  if (Object.hasOwn(obj, "properties")) return obj;
  const key = Array.isArray(obj["anyOf"])
    ? "anyOf"
    : Array.isArray(obj["oneOf"])
      ? "oneOf"
      : null;
  if (key === null) return obj;
  const branches = obj[key] as ReadonlyArray<unknown>;
  if (
    branches.length < 2 ||
    !branches.every(
      (b) =>
        Predicate.isObject(b) && Predicate.isObject((b as JsonObject)["properties"]),
    )
  ) {
    return obj;
  }
  const typed = branches as ReadonlyArray<JsonObject>;
  const reqSets = typed.map(
    (b) =>
      new Set(
        Array.isArray(b["required"]) ? (b["required"] as ReadonlyArray<string>) : [],
      ),
  );
  const firstProps = typed[0]!["properties"] as JsonObject;
  const sharedProps: JsonObject = {};
  const sharedReq: Array<string> = [];
  for (const [name, field] of Object.entries(firstProps)) {
    const isReq = reqSets[0]!.has(name);
    if (
      typed.every(
        (b, i) =>
          Equal.equals((b["properties"] as JsonObject)[name], field) &&
          reqSets[i]!.has(name) === isReq,
      )
    ) {
      sharedProps[name] = field;
      if (isReq) sharedReq.push(name);
    }
  }
  if (Object.keys(sharedProps).length === 0) return obj;
  return {
    ...obj,
    properties: sharedProps,
    ...(sharedReq.length > 0 ? { required: sharedReq } : {}),
    [key]: typed.map((b) => {
      const props = Object.fromEntries(
        Object.entries(b["properties"] as JsonObject).filter(
          ([name]) => !Object.hasOwn(sharedProps, name),
        ),
      );
      const req = (
        Array.isArray(b["required"]) ? (b["required"] as ReadonlyArray<string>) : []
      ).filter((name) => !Object.hasOwn(sharedProps, name));
      return { ...b, properties: props, required: req };
    }),
  };
};

const fieldRows = (
  schema: unknown,
  fieldPath = "",
  skip: ReadonlySet<string> = new Set(),
): Array<FieldRow> => {
  if (!Predicate.isObject(schema)) return [];
  const obj = factorUnionBranches(flattenAnnotations(schema as JsonObject));
  const rows: Array<FieldRow> = [];
  const required = new Set(
    Array.isArray(obj["required"]) ? (obj["required"] as ReadonlyArray<string>) : [],
  );
  const props = obj["properties"];
  if (Predicate.isObject(props)) {
    for (const [name, rawField] of Object.entries(props as JsonObject)) {
      if (skip.has(name)) continue;
      const field = Predicate.isObject(rawField)
        ? flattenAnnotations(rawField as JsonObject)
        : rawField;
      const at = fieldPath ? `${fieldPath}.${name}` : name;
      const description =
        Predicate.isObject(field) &&
        typeof (field as JsonObject)["description"] === "string"
          ? String((field as JsonObject)["description"])
          : "";
      rows.push([at, typeLabel(field), required.has(name), description]);
      rows.push(...fieldRows(field, at));
    }
  }
  const values = obj["additionalProperties"];
  if (Predicate.isObject(values)) {
    rows.push(...fieldRows(values, fieldPath ? `${fieldPath}.*` : "*"));
  }
  const items = obj["items"];
  if (Predicate.isObject(items)) {
    rows.push(...fieldRows(items, `${fieldPath}[]`));
  }

  const where = fieldPath ? `<code>${fieldPath}</code> ` : "";
  const declared = new Set(rows.map((row) => row[0]));

  const clauses: Array<
    readonly [branch: JsonObject, condition: string, alternative: boolean]
  > = [];
  for (const key of ["anyOf", "oneOf"] as const) {
    const branches = obj[key];
    if (Array.isArray(branches)) {
      for (const branch of branches) {
        if (Predicate.isObject(branch)) {
          clauses.push([
            branch as JsonObject,
            when(variantLabel(branch as JsonObject)),
            true,
          ]);
        }
      }
    }
  }
  const allOf = Array.isArray(obj["allOf"])
    ? (obj["allOf"] as ReadonlyArray<JsonObject>)
    : [];
  for (const clause of [obj, ...allOf]) {
    if (!Predicate.isObject(clause)) continue;
    if (Predicate.isObject(clause["if"])) {
      const condition = when(variantLabel(clause["if"] as JsonObject));
      clauses.push([
        Predicate.isObject(clause["then"]) ? (clause["then"] as JsonObject) : {},
        condition,
        false,
      ]);
      if (Predicate.isObject(clause["else"])) {
        clauses.push([clause["else"] as JsonObject, "otherwise", false]);
      }
    } else if (clause !== obj) {
      clauses.push([clause, "", false]);
    }
  }

  const adding = clauses.map(([branch]) =>
    fieldRows(branch, fieldPath).filter((row) => !declared.has(row[0])),
  );
  const nonEmptyAdding = adding.filter((nested) => nested.length > 0).length;
  const alternatives: Array<string> = [];

  for (let i = 0; i < clauses.length; i++) {
    const [branch, condition, alternative] = clauses[i]!;
    const nested = adding[i]!;
    if (nested.length > 0) {
      const label = condition || `variant ${i + 1}`;
      const description = keyProse(
        typeof branch["description"] === "string" ? branch["description"] : "",
      );
      if (condition || description || nonEmptyAdding > 1) {
        rows.push([`${where}${label}. ${description}`.trim()]);
      }
      rows.push(...nested);
    } else {
      const rule = requirement(branch);
      if (rule) {
        if (condition) {
          rows.push([`${where}${condition}, ${rule}.`]);
        } else if (alternative) {
          alternatives.push(rule);
        } else {
          rows.push([`${where}${rule}.`]);
        }
      }
    }
  }
  if (alternatives.length > 0) {
    rows.push([`${where}one of: ${alternatives.join("; ")}.`]);
  }
  return rows;
};

const tableRow = (row: FieldRow): string => {
  if (row.length === 1) {
    return `<tr class="schema-variant"><td colspan="4">${row[0]}</td></tr>`;
  }
  const [fieldPath, label, required, description] = row;
  const shown = fieldPath.replaceAll(".", ".<wbr>");
  const cells = [
    `<code>${shown}</code>`,
    label,
    required ? "yes" : "",
    keyProse(description),
  ];
  return `<tr>${cells.map((cell) => `<td>${cell}</td>`).join("")}</tr>`;
};

const schemaEntry = (
  entryId: string,
  heading: string,
  schema: JsonObject,
  notes: ReadonlyArray<string> = [],
  options?: {
    readonly skip?: ReadonlySet<string>;
    readonly collapsed?: boolean;
    readonly gist?: boolean;
  },
): string => {
  const collapsed = options?.collapsed ?? true;
  const gist = options?.gist ?? false;
  const parts: Array<string> = [`<h2>${heading}</h2>`];
  if (typeof schema["description"] === "string" && schema["description"]) {
    parts.push(`<p>${keyProse(schema["description"])}</p>`);
  }
  const label = typeLabel(schema);
  const allNotes = label !== "object" ? [`Type: ${label}.`, ...notes] : [...notes];
  if (allNotes.length > 0) {
    parts.push(`<p class="schema-notes">${allNotes.join(" ")}</p>`);
  }
  const rows = fieldRows(schema, "", options?.skip);
  if (rows.length > 0) {
    const table =
      '<table class="schema-fields"><thead><tr><th>Field</th><th>Type</th>' +
      "<th>Required</th><th>Description</th></tr></thead>" +
      `<tbody>${rows.map(tableRow).join("")}</tbody></table>`;
    if (collapsed) {
      const count = new Set(rows.filter((row) => row.length > 1).map((row) => row[0]))
        .size;
      const summary =
        count === 0 ? "Rules" : `${count} ${count === 1 ? "field" : "fields"}`;
      parts.push(
        `<details class="schema-fields-more"><summary>${summary}</summary>${table}</details>`,
      );
    } else {
      parts.push(table);
    }
  }
  const classes = gist ? "schema-entry gist" : "schema-entry";
  return `<section class="${classes}" id="${entryId}">${parts.join("")}</section>`;
};

interface ServerSchemasModule {
  readonly readServerSchemas: () => Promise<{
    readonly served: JsonObject;
    readonly records: Readonly<
      Record<string, { readonly since: number; readonly schema: JsonObject }>
    >;
  }>;
}

const loadServerSchemas = tryAsync(async () => {
  const mod = (await import(
    pathToFileURL(SERVER_SCHEMAS_MODULE).href
  )) as ServerSchemasModule;
  return mod.readServerSchemas();
});

/** Every numbered `@<since>` record declared across `server/`, from `build/browser/server-schemas.mjs`. */
export const declaredRecordSchemas: Effect.Effect<
  ReadonlyMap<string, { readonly since: number; readonly schema: JsonObject }>,
  CliError.UserError
> = Effect.map(loadServerSchemas, ({ records }) => new Map(Object.entries(records)));

/** The served-state JSON Schema compiled from `server/serving/served-state.ts`. */
export const servedStateSchema: Effect.Effect<JsonObject, CliError.UserError> =
  Effect.map(loadServerSchemas, ({ served }) => served);

const servedEntries: Effect.Effect<Array<string>, CliError.UserError> = Effect.map(
  servedStateSchema,
  (raw) => {
    const schema = structuredClone(raw);
    const definitions = schema["$defs"] as Record<string, JsonObject>;
    delete schema["$defs"];
    delete schema["$schema"];
    return [
      schemaEntry("served-state", "<code>GET /api/state</code>", schema, [], {
        collapsed: false,
        gist: true,
      }),
      ...Object.entries(definitions).map(([name, definition]) =>
        schemaEntry(`served-${name}`, `<code>${name}</code>`, definition),
      ),
    ];
  },
);

const eventEntries = (): Array<string> => {
  const kinds = (kernelRegistry()["$events"] as JsonObject)["kinds"] as Record<
    string,
    JsonObject
  >;
  const kindEntries = Object.entries(kinds);
  const records = kindEntries.map(([, contract]) => contract["record"] as JsonObject);
  const firstProps = records[0]!["properties"] as Record<string, unknown>;
  const firstReq = new Set(records[0]!["required"] as ReadonlyArray<string>);
  const shared = Object.entries(firstProps)
    .filter(([name, field]) =>
      records.every((record) => {
        const props = record["properties"] as Record<string, unknown>;
        const req = new Set(record["required"] as ReadonlyArray<string>);
        return Equal.equals(props[name], field) && req.has(name) === firstReq.has(name);
      }),
    )
    .map(([name]) => name);
  const sharedSet = new Set(shared);
  const envelope: JsonObject = {
    type: "object",
    properties: Object.fromEntries(shared.map((name) => [name, firstProps[name]])),
    required: (records[0]!["required"] as ReadonlyArray<string>).filter((name) =>
      sharedSet.has(name),
    ),
  };
  const entries: Array<string> = [
    schemaEntry("event-envelope", "Every event", envelope, [], {
      collapsed: false,
      gist: true,
    }),
  ];
  for (const [kind, contract] of kindEntries) {
    const notes: Array<string> = [
      `<a href="${EVENTS_REFERENCE}#kind-${kind}">What it means</a>.`,
    ];
    if (Object.hasOwn(contract, "browser")) {
      notes.push("The browser may post it to <code>POST /api/event</code>.");
    }
    for (const member of ["message", "bookkeeping", "undoable"] as const) {
      if (contract[member]) {
        notes.push(`A <code>${member}</code> kind.`);
      }
    }
    if (typeof contract["verb_writer"] === "string" && contract["verb_writer"]) {
      notes.push(
        `Carries a verb (<code>verbs</code>) the ${contract["verb_writer"]} writes.`,
      );
    }
    entries.push(
      schemaEntry(
        `event-${kind}`,
        `<code>${kind}</code>`,
        contract["record"] as JsonObject,
        notes,
        { skip: sharedSet },
      ),
    );
  }
  return entries;
};

const recordEntries: Effect.Effect<Array<string>, CliError.UserError> = Effect.gen(
  function* () {
    const draft = (kernelRegistry()["$events"] as JsonObject)["draft"] as {
      readonly since: number;
      readonly description: string;
      readonly schema: JsonObject;
    };
    const records = new Map(yield* declaredRecordSchemas);
    records.set("draft", {
      since: draft.since,
      schema: { description: draft.description, ...draft.schema },
    });
    return [...records.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([kind, { since, schema }]) =>
        schemaEntry(`record-${kind}`, `<code>${kind}</code>`, schema, [
          `Stored with <code>format</code> <code>leaf-${kind}/${since}</code>.`,
        ]),
      );
  },
);

const interactionEntries = (): Array<string> => [
  schemaEntry(
    "interaction-batch",
    "<code>POST /api/interaction</code>",
    readJsonObject(INTERACTION_SCHEMA_PATH),
    [],
    { collapsed: false },
  ),
];

const renderSchemaList = (
  name: string,
): Effect.Effect<Array<string>, CliError.UserError> => {
  switch (name) {
    case "served":
      return servedEntries;
    case "events":
      return tryUser(eventEntries);
    case "records":
      return recordEntries;
    case "interactions":
      return tryUser(interactionEntries);
    default:
      return Effect.fail(userError(`unknown schema list: ${name}`));
  }
};

/** The files `composeProductDoc` reads for one product document, besides the asset pin. */
export const productDocInputs = (source: string): Array<string> => {
  const doc = parseSourceDocument(fs.readFileSync(source, "utf8"));
  const elements = walkHtmlElements(doc.tree);
  const examplesDir = path.join(REPO_ROOT, WORKED_EXAMPLES);
  const examples: Array<string> = [];
  let hasComposed = false;
  let hasSchemas = false;
  let hasPackaged = false;
  let hasQuoted = false;

  for (const el of elements) {
    const attrs = elementAttrs(el);
    if (el.tagName === "a" && hasClass(attrs, "example-link")) {
      const name = exampleName(attrs);
      if (name !== null) examples.push(path.join(examplesDir, `${name}.html`));
      if (
        walkHtmlElements(el).some((child) =>
          hasClass(elementAttrs(child), "example-packages"),
        )
      ) {
        hasPackaged = true;
      }
    }
    if (
      (el.tagName === "table" && attrs["id"] === "all-verbs") ||
      (el.tagName === "nav" && hasClass(attrs, "reference-index")) ||
      (el.tagName === "div" && hasClass(attrs, "reference-list"))
    ) {
      hasComposed = true;
    }
    if (el.tagName === "div" && hasClass(attrs, "schema-list")) {
      hasSchemas = true;
    }
    if (el.tagName === "lf-text-document" && Object.hasOwn(attrs, "data-prompt")) {
      hasQuoted = true;
    }
  }

  return [
    ...examples,
    ...(hasComposed || hasPackaged ? registries() : []),
    ...(hasSchemas
      ? [SERVED_SCHEMA_SOURCE, INTERACTION_SCHEMA_PATH, KERNEL_REGISTRY_PATH]
      : []),
    ...(hasQuoted ? promptReferences() : []),
  ];
};

/** Fill the slots of one product document from their owners. */
export const composeProductDoc = Effect.fn("docs.compose")(function* (
  source: string,
  markup: string,
  options?: {
    readonly assets?: string | undefined;
    readonly examplesDir?: string | undefined;
  },
): Effect.fn.Return<
  string,
  CliError.UserError,
  FileLock | FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> {
  const doc = parseSourceDocument(markup);
  const elements = walkHtmlElements(doc.tree);
  const examplesDir = options?.examplesDir ?? path.join(REPO_ROOT, WORKED_EXAMPLES);
  const edits: Array<readonly [number, number, string]> = [];

  const fill = (
    element: HtmlElement,
    children: ReadonlyArray<string> | string,
  ): void => {
    const loc = element.sourceCodeLocation;
    if (!loc?.startTag || !loc.endTag) {
      throw userError(
        `${path.basename(source)}: <${element.tagName}> lacks source span`,
      );
    }
    const start = loc.startTag.endOffset;
    const end = loc.endTag.startOffset;
    if (markup.slice(start, end).trim().length > 0) {
      throw userError(
        `${path.basename(source)}:${loc.startTag.startLine}: ` +
          `<${element.tagName}> is composed from its owner (dev/ts/lib/docs.ts); ` +
          "leave it empty",
      );
    }
    if (typeof children === "string") {
      edits.push([start, end, children]);
      return;
    }
    const lineStart = start === 0 ? 0 : markup.lastIndexOf("\n", start - 1) + 1;
    const rest = markup.slice(lineStart);
    const indentLen = rest.length - rest.replace(/^[ \t]+/, "").length;
    const indent = rest.slice(0, indentLen);
    const inner = children.map((child) => `\n${indent}  ${child}`).join("");
    edits.push([start, end, `${inner}\n${indent}`]);
  };

  let previews = options?.assets;
  let cachedPrompts: Record<PromptName, string> | undefined;

  for (const el of elements) {
    const attrs = elementAttrs(el);
    if (el.tagName === "nav" && hasClass(attrs, "sitenav")) {
      yield* tryUser(() => fill(el, siteNav(productRoute(source))));
      continue;
    }
    if (el.tagName === "a" && Object.hasOwn(attrs, "href")) {
      const name = exampleName(attrs);
      if (name === null) continue;
      for (const child of walkHtmlElements(el)) {
        if (child.tagName !== "img") continue;
        const imgAttrs = elementAttrs(child);
        const imgLoc = child.sourceCodeLocation;
        if (Object.hasOwn(imgAttrs, "src")) {
          return yield* userError(
            `${path.basename(source)}:${imgLoc?.startTag?.startLine ?? 1}: ` +
              "an example link's image is its preview, composed from its owner " +
              "(dev/ts/lib/docs.ts); leave out its src",
          );
        }
        if (previews === undefined) {
          const checkout = assetsCheckout(source);
          if (checkout === null) {
            return yield* userError(`${source} is in no checkout`);
          }
          previews = yield* pinnedAssets(checkout);
        }
        const at = imgLoc!.startTag!.startOffset + "<img".length;
        const address = yield* tryUser(() => mediaUrl(catalogPreview(previews!, name)));
        edits.push([at, at, ` src="${address}"`]);
      }
      if (hasClass(attrs, "example-link")) {
        const at = el.sourceCodeLocation!.startTag!.startOffset + "<a".length;
        edits.push([at, at, ` id="example-${name}"`]);
        const exampleFile = path.join(examplesDir, `${name}.html`);
        yield* tryUser(() => {
          const [, description] = readDocumentMetadata(exampleFile);
          for (const child of walkHtmlElements(el)) {
            const childAttrs = elementAttrs(child);
            if (hasClass(childAttrs, "example-description")) {
              fill(child, escapeHtml(description, false));
            }
            if (hasClass(childAttrs, "example-packages")) {
              fill(child, examplePackages(exampleFile));
            }
          }
        });
      }
      continue;
    }
    if (el.tagName === "table" && attrs["id"] === "all-verbs") {
      yield* tryUser(() => {
        for (const child of el.childNodes) {
          if (isHtmlElement(child) && child.tagName === "tbody") {
            fill(child, verbRows());
          }
        }
      });
      continue;
    }
    if (el.tagName === "nav" && hasClass(attrs, "reference-index")) {
      yield* tryUser(() => fill(el, keyIndex()));
      continue;
    }
    if (el.tagName === "div" && hasClass(attrs, "reference-list")) {
      yield* tryUser(() => fill(el, keyEntries()));
      continue;
    }
    if (el.tagName === "div" && hasClass(attrs, "schema-list")) {
      const schemaName = attrs["data-schemas"];
      if (typeof schemaName !== "string") {
        return yield* userError(
          `${path.basename(source)}: div.schema-list missing data-schemas`,
        );
      }
      const entries = yield* renderSchemaList(schemaName);
      yield* tryUser(() => fill(el, entries));
      continue;
    }
    if (el.tagName === "lf-text-document" && Object.hasOwn(attrs, "data-prompt")) {
      const promptName = attrs["data-prompt"] as PromptName;
      cachedPrompts ??= yield* renderPrompts;
      if (!Object.hasOwn(cachedPrompts, promptName)) {
        return yield* userError(
          `${path.basename(source)}: unknown data-prompt ${promptName}`,
        );
      }
      const text = cachedPrompts[promptName];
      yield* tryUser(() => fill(el, `<pre>${escapeHtml(text, false)}</pre>`));
    }
  }

  return spliceText(markup, edits);
});
