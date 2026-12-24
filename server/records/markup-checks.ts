/**
 * Structural, authored-markup, and registry-declared instance validation rules,
 * plus message-HTML checks (`splitPreformatted`, `messageScriptBodies`).
 *
 * Pure functions over `SourceDocument` and `RegistryObject`; selectable package
 * discovery is passed in by callers via `loadSelectableWidgetPackages`.
 */
import {
  Effect,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Predicate,
} from "effect";
import { declaredDataBindings } from "../source/data";
import {
  AUTHORED_ALLOCATIONS,
  type AuthoringElement,
  GLOBAL_ATTRIBUTES_RE,
  type LfElementRecord,
  SECTION_TAGS,
  SECTIONING_TAGS,
  type SourceDocument,
  WHOLE_BLOCK_TAGS,
  elementPosition,
  isPlainTextScriptAttrs,
  linksWithRel,
  shownIn,
} from "../source/html";
import { selectablePackages } from "../source/layer";
import {
  JOINS_WORDS_TAGS,
  elementName,
  parseMarkdownInline,
} from "../source/passages";
import { asks, groupTags, widgetGroups } from "../source/reading";
import {
  GOAL_ATTRIBUTE,
  INPUT_BINDINGS,
  type RegistryObject,
  authoredInert,
  bodyIsData,
  isElementName,
  kernelMarks,
  parseRegistryDeclarations,
  retirementSlots,
  stateSpecs,
} from "../source/registry";
import {
  type JsonSchema,
  jsonValidationErrors,
  schemaReading,
} from "../source/schema";
import { isAbsentError } from "../storage/files";
import {
  type BlockRef,
  type CheckFinding,
  type CheckFindingCode,
  type CheckFindingValuesMap,
  conflictToCheckFinding,
  elementAt,
  makeCheckFinding,
} from "./check-findings";
import { getOrInsert } from "./events";
import { recordedOwner } from "./projection";

const DEFAULT_PACKAGE_NAME = "default";
const EXAMPLE_LIMIT = 280;

const LITERAL_TEXT_TAGS: ReadonlySet<string> = new Set([
  "code",
  "pre",
  "kbd",
  "samp",
  "script",
  "style",
  "textarea",
  "title",
  "option",
]);

const NATIVE_COMMANDS: ReadonlySet<string> = new Set([
  "close",
  "hide-popover",
  "request-close",
  "show-modal",
  "show-popover",
  "toggle-popover",
]);

const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";

type LineBearingCode = {
  [K in CheckFindingCode]: CheckFindingValuesMap[K] extends {
    readonly line: number;
  }
    ? K
    : never;
}[CheckFindingCode];

const foundAt = <K extends LineBearingCode>(
  code: K,
  rec: Readonly<{ readonly tag: string; readonly line: number }>,
  id = "",
  values: Omit<CheckFindingValuesMap[K], "line"> = {} as Omit<
    CheckFindingValuesMap[K],
    "line"
  >,
): CheckFinding =>
  makeCheckFinding(code, elementAt(rec.tag, id), {
    ...values,
    line: rec.line,
  } as unknown as CheckFindingValuesMap[K]);

// ============================================================================
// Structural & authored-markup checks
// ============================================================================

const reservedMarkerErrors = (
  document: SourceDocument,
): Array<CheckFinding> =>
  document.authoring.reservedMarkers.map(({ tag, line, markers }) =>
    makeCheckFinding("reserved-markers", elementAt(tag), { line, markers }),
  );

export const markdownAdvice = (
  document: SourceDocument,
): Array<CheckFinding> => {
  const formats = (text: string): boolean => {
    if (!text.includes("`") && !text.includes("**") && !text.includes("](")) {
      return false;
    }
    const inline = parseMarkdownInline(text);
    const children = inline[0]?.children ?? [];
    return children.some(
      (token) =>
        token.type === "code_inline" ||
        token.type === "strong_open" ||
        (token.type === "link_open" &&
          token.markup !== "linkify" &&
          token.markup !== "autolink"),
    );
  };

  const elements: Array<{ readonly tag: string; readonly line: number }> = [];
  const visit = (node: AuthoringElement): void => {
    if (LITERAL_TEXT_TAGS.has(node.tag)) return;
    if (node.content.some((child) => typeof child === "string" && formats(child))) {
      elements.push({ tag: node.tag, line: node.line });
    }
    for (const child of node.content) {
      if (typeof child !== "string") visit(child);
    }
  };

  for (const node of document.authoring.content) {
    if (typeof node !== "string") visit(node);
  }
  return elements.length > 0
    ? [makeCheckFinding("literal-markdown", "", { elements })]
    : [];
};

const markupAdvice = (document: SourceDocument): Array<CheckFinding> =>
  markdownAdvice(document);

const idErrors = (document: SourceDocument): Array<CheckFinding> => {
  const errors: Array<CheckFinding> = [];
  if (document.duplicateIds.length > 0) {
    errors.push(
      makeCheckFinding("duplicate-ids", "", { ids: document.duplicateIds }),
    );
  }
  if (document.reservedIds.length > 0) {
    errors.push(
      makeCheckFinding("reserved-ids", "", { ids: document.reservedIds }),
    );
  }
  errors.push(...reservedMarkerErrors(document));
  return errors;
};

export const unpointableBlocks = (
  document: SourceDocument,
): Array<CheckFinding> => {
  const blocks = document.authoring.bareBlocks.filter((block) => !block.holds);
  const aims = new Map<string, number>();
  for (const block of blocks) {
    if (block.under !== null && WHOLE_BLOCK_TAGS.has(block.tag)) {
      const key = `${block.under.tag}\0${block.under.id}`;
      aims.set(key, (aims.get(key) ?? 0) + 1);
    }
  }
  const found = new Map<
    "unpointable-section" | "unpointable" | "unpointable-wide",
    Array<BlockRef>
  >();
  for (const block of blocks) {
    const under = block.under;
    let code: "unpointable-section" | "unpointable" | "unpointable-wide";
    let enclosing: string | undefined;
    if (SECTION_TAGS.has(block.tag)) {
      code = "unpointable-section";
    } else if (under === null) {
      code = "unpointable";
    } else if (
      SECTIONING_TAGS.has(under.tag) ||
      (aims.get(`${under.tag}\0${under.id}`) ?? 0) > 1
    ) {
      code = "unpointable-wide";
      enclosing = under.id;
    } else {
      continue;
    }
    getOrInsert(found, code, () => []).push({
      tag: block.tag,
      line: block.line,
      ...(enclosing !== undefined ? { enclosing } : {}),
    });
  }
  return [...found.entries()].map(([code, elements]) =>
    makeCheckFinding(code, "", { elements }),
  );
};

const repairErrors = (document: SourceDocument): Array<CheckFinding> => {
  const errors: Array<CheckFinding> = document.authoring.selfClosing.map(
    ({ tag, line }) => makeCheckFinding("self-closing", `<${tag}>`, { line }),
  );
  if (document.authoring.unclosed.length > 0) {
    errors.push(
      makeCheckFinding("unclosed", "", {
        elements: document.authoring.unclosed.map(({ tag, line }) => ({
          tag,
          line,
        })),
      }),
    );
  }
  return errors;
};

const structureErrors = (
  document: SourceDocument,
): Array<CheckFinding> => [
  ...document.authoring.errors.map((err) =>
    makeCheckFinding(err.code, "", { line: err.line }),
  ),
  ...repairErrors(document),
];

const documentDeclarationErrors = (
  document: SourceDocument,
): Array<CheckFinding> =>
  document.authoring.documentDeclarations.map((item) =>
    foundAt("document-declaration", item),
  );

export const pageBoundaryErrors = (
  document: SourceDocument,
): Array<CheckFinding> => {
  const errors: Array<CheckFinding> = [];
  const directHeads = document.authoring.headElements
    .filter((head) => head.direct)
    .map((head) => head.line);
  if (
    document.authoring.headLines.length !== 1 ||
    document.authoring.headElements.length !== 1 ||
    directHeads.length !== 1
  ) {
    errors.push(
      makeCheckFinding("head-count", "", {
        tags: document.authoring.headLines.length,
        parsed: document.authoring.headElements.length,
        direct: directHeads.length,
      }),
    );
  }
  if (document.authoring.bodyLines.length !== 1) {
    errors.push(
      makeCheckFinding("body-count", "", {
        tags: document.authoring.bodyLines.length,
      }),
    );
  }
  return errors;
};

export const authoredAllocationErrors = (
  document: SourceDocument,
): Array<CheckFinding> => {
  const errors: Array<CheckFinding> = [];
  for (const item of document.authoring.authoredAllocations) {
    const allowed = AUTHORED_ALLOCATIONS[item.attr];
    if (allowed !== undefined && !allowed.includes(item.value)) {
      errors.push(
        foundAt("allocation-value", item, "", {
          attr: item.attr,
          value: item.value,
          allowed: [...allowed],
        }),
      );
    }
  }
  return errors;
};

export const fragmentStyleErrors = (
  document: SourceDocument,
): Array<CheckFinding> => {
  const errors: Array<CheckFinding> = [];
  if (document.styleBlocks.some((sheet) => sheet.css.trim().length > 0)) {
    errors.push(makeCheckFinding("message-style", "<style>", {}));
  }
  if (linksWithRel(document.links, "stylesheet").length > 0) {
    errors.push(makeCheckFinding("message-stylesheet", "<link>", {}));
  }
  errors.push(...authoredAllocationErrors(document));
  return errors;
};

// ============================================================================
// Message-HTML AST checks (`split_preformatted`, `message_script_bodies`)
// ============================================================================

interface Parse5LikeNode {
  readonly nodeName: string;
  readonly tagName?: string;
  readonly namespaceURI?: string;
  readonly attrs?: ReadonlyArray<{ readonly name: string; readonly value: string }>;
  readonly childNodes?: ReadonlyArray<Parse5LikeNode>;
  readonly parentNode?: Parse5LikeNode | null;
}

const walkParse5Elements = (
  root: Parse5LikeNode,
  visit: (el: Parse5LikeNode) => void,
): void => {
  const stack: Array<Parse5LikeNode> = [...(root.childNodes ?? [])].reverse();
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.tagName !== undefined) {
      visit(node);
    }
    const children = node.childNodes;
    if (children !== undefined && children.length > 0) {
      for (let i = children.length - 1; i >= 0; i--) {
        stack.push(children[i]!);
      }
    }
  }
};

export const splitPreformatted = (frag: SourceDocument): Array<CheckFinding> => {
  const findings: Array<CheckFinding> = [];
  walkParse5Elements(frag.tree as unknown as Parse5LikeNode, (pre) => {
    if (pre.tagName !== "pre") return;
    let foundBlock: Parse5LikeNode | null = null;
    walkParse5Elements(pre, (inner) => {
      if (foundBlock !== null) return;
      const tag = inner.tagName!;
      if (
        inner.namespaceURI === HTML_NAMESPACE &&
        !JOINS_WORDS_TAGS.has(tag) &&
        !tag.includes("-")
      ) {
        foundBlock = inner;
      }
    });
    if (foundBlock !== null) {
      const { line } = elementPosition(foundBlock as never);
      findings.push(
        makeCheckFinding("split-pre", "<pre>", {
          line,
          block: (foundBlock as Parse5LikeNode).tagName!,
        }),
      );
    }
  });
  return findings;
};

export const messageScriptBodies = (
  frag: SourceDocument,
  registry: RegistryObject,
): Array<CheckFinding> => {
  const findings: Array<CheckFinding> = [];
  walkParse5Elements(frag.tree as unknown as Parse5LikeNode, (el) => {
    if (el.tagName !== "script") return;
    const attrs: Record<string, string> = {};
    for (const a of el.attrs ?? []) attrs[a.name] = a.value;
    if (!isPlainTextScriptAttrs(attrs)) return;
    const parent = el.parentNode;
    if (parent === null || parent === undefined || parent.tagName === undefined) {
      return;
    }
    const entry = registry[parent.tagName];
    if (Predicate.isObject(entry) && bodyIsData(entry as RegistryObject)) {
      const { line } = elementPosition(el as never);
      findings.push(
        makeCheckFinding("message-script-body", `<${parent.tagName}>`, { line }),
      );
    }
  });
  return findings;
};

// ============================================================================
// Registry-declared instance checks
// ============================================================================

const outsideSchema = (name: string): boolean =>
  GLOBAL_ATTRIBUTES_RE.test(name) &&
  name !== "hidden" &&
  name !== "inert" &&
  !name.startsWith("data-lf-");

/**
 * Map each widget tag declared by a selectable package (excluding `default`)
 * to the names of the packages declaring it (`_selectable_widget_packages`).
 */
export const loadSelectableWidgetPackages = Effect.fn(
  "markupChecks.loadSelectableWidgetPackages",
)(function* (): Effect.fn.Return<
  ReadonlyMap<string, ReadonlyArray<string>>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const available = yield* selectablePackages();
  const providers = new Map<string, Array<string>>();

  for (const [name, root] of available) {
    if (name === DEFAULT_PACKAGE_NAME) continue;
    const registryPath = pathService.join(root, "registry.json");
    const raw = yield* fs
      .readFileString(registryPath)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
    if (raw === undefined) continue;
    const parsed = yield* Effect.try(() =>
      parseRegistryDeclarations(raw, registryPath),
    ).pipe(Effect.option);
    if (Option.isNone(parsed)) continue;
    for (const key of Object.keys(parsed.value)) {
      if (isElementName(key)) {
        getOrInsert(providers, key, () => []).push(name);
      }
    }
  }
  return providers;
});

const wrapOpening = (
  tag: string,
  entry: RegistryObject,
  opening: string,
): string => {
  if (entry["content"] === "empty") return `${opening}</${tag}>`;
  if (bodyIsData(entry)) return `${opening}<pre>\u2026</pre></${tag}>`;
  return `${opening}\u2026</${tag}>`;
};

const escapeRegex = (s: string): string =>
  s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const conciseExample = (
  tag: string,
  entry: RegistryObject,
  registry: RegistryObject,
): string | null => {
  const pattern = new RegExp(`<${escapeRegex(tag)}\\b[^>]*>`, "s");
  if (Predicate.isString(entry["example"]) && entry["example"].trim().length > 0) {
    const snippet = entry["example"].trim();
    if (snippet.length <= EXAMPLE_LIMIT) return snippet;
    const match = pattern.exec(snippet);
    return match !== null ? wrapOpening(tag, entry, match[0]) : null;
  }
  const owners = Array.isArray(entry["owners"])
    ? (entry["owners"] as ReadonlyArray<string>)
    : [];
  for (const owner of owners) {
    const ownerEntry = registry[owner];
    if (
      Predicate.isObject(ownerEntry) &&
      Predicate.isString(ownerEntry["example"])
    ) {
      const match = pattern.exec(ownerEntry["example"]);
      if (match !== null) return wrapOpening(tag, entry, match[0]);
    }
  }
  return null;
};

const attributeSlotErrors = (
  elements: ReadonlyArray<LfElementRecord>,
  byId: ReadonlyMap<string, LfElementRecord>,
  registry: RegistryObject,
  holders?: ReadonlyMap<string, LfElementRecord>,
): Array<CheckFinding> => {
  const errors: Array<CheckFinding> = [];
  for (const rec of elements) {
    const identity = rec.attrs.id;
    if (identity === undefined) continue;
    const entry = registry[rec.tag];
    if (!Predicate.isObject(entry)) continue;
    for (const [verb, spec] of stateSpecs(entry as RegistryObject)) {
      const record = spec.record;
      if (record?.kind !== "value" || record.attr === undefined) continue;
      const attribute = { kind: "attribute", attr: record.attr };
      const owner = recordedOwner(identity, attribute, byId, registry, holders);
      if (owner === null) continue;
      const ownerEntry = registry[byId.get(owner)!.tag] as RegistryObject;
      const ownerSpec = stateSpecs(ownerEntry).find(
        ([, s]) =>
          s.record?.kind === "attribute" && s.record.attr === record.attr,
      );
      if (ownerSpec === undefined) continue;
      errors.push(
        foundAt("member-record-slot", rec, identity, {
          attr: record.attr,
          value_verb: verb,
          owner,
          owner_verb: ownerSpec[0],
        }),
      );
    }
  }
  return errors;
};

const widgetErrors = (
  lfElements: ReadonlyArray<LfElementRecord>,
  registry: RegistryObject,
  selectableProviders?: ReadonlyMap<string, ReadonlyArray<string>>,
): Array<CheckFinding> => {
  const errors: Array<CheckFinding> = [];
  const membersOf = new Map<string, Set<string>>();
  for (const [tag, entry] of Object.entries(registry)) {
    if (!isElementName(tag) || !Predicate.isObject(entry)) continue;
    const owners = Array.isArray(entry["owners"])
      ? (entry["owners"] as ReadonlyArray<string>)
      : [];
    for (const owner of owners) {
      getOrInsert(membersOf, owner, () => new Set()).add(tag);
    }
  }

  const dataContracts =
    Predicate.isObject(registry["$data"]) &&
    Predicate.isObject(registry["$data"]["contracts"])
      ? (registry["$data"]["contracts"] as Readonly<Record<string, unknown>>)
      : {};

  for (const rec of lfElements) {
    const tag = rec.tag;
    const rawEntry = registry[tag];
    if (!Predicate.isObject(rawEntry)) {
      const packages = selectableProviders?.get(tag);
      errors.push(
        packages !== undefined && packages.length > 0
          ? foundAt("unknown-widget", rec, "", { packages: [...packages] })
          : foundAt("unknown-widget", rec),
      );
      continue;
    }
    const entry = rawEntry as RegistryObject;
    const attributes = entry["attributes"] as JsonSchema & {
      readonly properties?: Readonly<Record<string, unknown>>;
      readonly required?: ReadonlyArray<string>;
    };
    const props = Predicate.isObject(attributes["properties"])
      ? (attributes["properties"] as Readonly<Record<string, unknown>>)
      : {};
    const required = Array.isArray(attributes["required"])
      ? [...(attributes["required"] as ReadonlyArray<string>)]
      : [];
    const example = conciseExample(tag, entry, registry);

    const instance: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(rec.attrs)) {
      if (
        Object.hasOwn(AUTHORED_ALLOCATIONS, name) ||
        (!Object.hasOwn(props, name) && outsideSchema(name))
      ) {
        continue;
      }
      const prop = props[name];
      const isFlag = Predicate.isObject(prop) && prop["type"] === "boolean";
      instance[name] = value === "" && isFlag ? true : value;
    }

    const schemaErrs = jsonValidationErrors(attributes, instance);
    for (const err of schemaErrs) {
      const reading = schemaReading(err);
      errors.push(
        foundAt("attribute-schema", rec, "", {
          ...reading,
          reason: String(reading["reason"]),
          ...(required.length > 0 ? { required } : {}),
          ...(err.keyword === "additionalProperties" &&
          Object.keys(props).length > 0
            ? { allowed: Object.keys(props) }
            : {}),
          ...(example !== null ? { example } : {}),
        }),
      );
    }

    for (const [verb, spec] of stateSpecs(entry)) {
      const binding = (spec as unknown as Readonly<Record<string, unknown>>)[
        "contract"
      ];
      if (!Predicate.isObject(binding)) continue;
      const attr = String(binding["attribute"]);
      const contractName = rec.attrs[attr];
      if (contractName === undefined || contractName.length === 0) continue;
      if (!Object.hasOwn(dataContracts, contractName)) {
        errors.push(
          foundAt("instance-contract", rec, "", {
            verb,
            contract: contractName,
            attribute: attr,
            field: String(binding["field"]),
          }),
        );
      }
    }

    const wantOwners = Array.isArray(entry["owners"])
      ? (entry["owners"] as ReadonlyArray<string>)
      : [];
    if (wantOwners.length > 0 && !wantOwners.includes(rec.parent ?? "")) {
      errors.push(
        foundAt("not-member", rec, "", {
          owners: [...wantOwners],
          parent: rec.parent,
          ...(example !== null ? { example } : {}),
        }),
      );
    }

    const content = entry["content"];
    const allowed = membersOf.get(tag) ?? new Set<string>();
    const stray = [...new Set(rec.children.filter((c) => !allowed.has(c)))].sort();
    const specs = Predicate.isObject(entry["inputs"])
      ? (Object.values(entry["inputs"]) as ReadonlyArray<
          Readonly<Record<string, unknown>>
        >)
      : [];
    const binds = specs.map((spec) =>
      INPUT_BINDINGS.some((key) => {
        const attr = spec[key];
        return Predicate.isString(attr) && Boolean(rec.attrs[attr]);
      }),
    );
    const texts = specs.map((spec) => spec["property"] === "value");
    const bound = binds.some((on, idx) => on && texts[idx]);
    const anyTexts = texts.some(Boolean);
    const anyBinds = binds.some(Boolean);
    const bodiesTaken = bound
      ? new Set([0])
      : anyTexts && anyBinds
        ? new Set([0, 1])
        : new Set([1]);

    if (content === "empty" && (rec.children.length > 0 || rec.text)) {
      errors.push(
        foundAt(
          "content-empty",
          rec,
          "",
          example !== null ? { example } : {},
        ),
      );
    } else if (bodyIsData(entry)) {
      const others = [
        ...new Set(rec.nonBodyChildren.filter((c) => !allowed.has(c))),
      ].sort();
      if (!bodiesTaken.has(rec.dataBodies) || others.length > 0) {
        errors.push(
          foundAt("data-body", rec, "", {
            children: [...rec.children],
            bound,
            ...(example !== null ? { example } : {}),
          }),
        );
      }
      if (rec.text) {
        errors.push(foundAt("text-outside-pre", rec));
      }
    } else if (content === "members") {
      if (stray.length > 0) {
        errors.push(
          foundAt("stray-members", rec, "", {
            admits: [...allowed].sort(),
            found: stray,
          }),
        );
      }
      if (rec.text) {
        errors.push(foundAt("loose-text", rec));
      }
    }
  }

  const byId = new Map<string, LfElementRecord>();
  for (const rec of lfElements) {
    if (rec.attrs.id) byId.set(rec.attrs.id, rec);
  }
  errors.push(...attributeSlotErrors(lfElements, byId, registry));
  return errors;
};

export const questionErrors = (
  document: SourceDocument,
  registry: RegistryObject,
): Array<CheckFinding> => {
  const errors: Array<CheckFinding> = [];
  for (const [rec, group] of widgetGroups(document, registry)) {
    const entry = registry[rec.tag] as RegistryObject;
    if (
      Boolean(entry["inline"]) ||
      !asks(rec, registry) ||
      shownIn(rec, registry)
    ) {
      continue;
    }
    const owner = group ?? rec;
    const node = document.authoring.nodeOf(owner) ?? owner;
    if (elementName(node, registry).length > 0) continue;
    errors.push(
      makeCheckFinding("unnamed-question", elementAt(rec.tag, rec.attrs.id ?? ""), {
        line: rec.line,
        groups: [...groupTags(registry)],
        ...(group !== null
          ? { group: elementAt(group.tag, group.attrs.id ?? "") }
          : {}),
      }),
    );
  }
  return errors;
};

export const referenceErrors = (
  lfElements: ReadonlyArray<LfElementRecord>,
  registry: RegistryObject,
  ids: ReadonlySet<string>,
  byId: ReadonlyMap<string, LfElementRecord>,
  options: {
    readonly threadIds: ReadonlySet<string>;
    readonly taskIds: ReadonlySet<string>;
  },
): Array<CheckFinding> => {
  const errors: Array<CheckFinding> = [];
  for (const rec of lfElements) {
    const rawEntry = registry[rec.tag];
    if (!Predicate.isObject(rawEntry)) continue;
    const entry = rawEntry as RegistryObject;
    const attrProps =
      Predicate.isObject(entry["attributes"]) &&
      Predicate.isObject(entry["attributes"]["properties"])
        ? (entry["attributes"]["properties"] as Readonly<Record<string, unknown>>)
        : {};
    const resolves = rec.attrs["resolves"];
    if (
      Object.hasOwn(attrProps, "resolves") &&
      resolves !== undefined &&
      resolves.length > 0 &&
      !options.threadIds.has(resolves)
    ) {
      errors.push(
        foundAt("unknown-thread", rec, rec.attrs.id ?? "", { resolves }),
      );
    }
    const goal = rec.attrs[GOAL_ATTRIBUTE];
    if (
      Object.hasOwn(entry, "awaits") &&
      goal !== undefined &&
      !options.taskIds.has(goal)
    ) {
      errors.push(foundAt("unknown-goal", rec, rec.attrs.id ?? "", { goal }));
    }
    const refers = Predicate.isObject(entry["refers"])
      ? (entry["refers"] as Readonly<Record<string, unknown>>)
      : {};
    for (const attr of Object.keys(refers)) {
      const target = rec.attrs[attr];
      if (target === undefined || target.length === 0) continue;
      if (!ids.has(target)) {
        errors.push(foundAt("unknown-reference", rec, "", { attr, target }));
      }
    }
    const inputs = Predicate.isObject(entry["inputs"])
      ? (entry["inputs"] as Readonly<Record<string, unknown>>)
      : {};
    for (const [inputName, rawSpec] of Object.entries(inputs)) {
      if (!Predicate.isObject(rawSpec)) continue;
      const refAttr = rawSpec["reference"];
      if (!Predicate.isString(refAttr)) continue;
      const target = rec.attrs[refAttr];
      if (target === undefined || target.length === 0 || !ids.has(target)) {
        continue;
      }
      const producerRec = byId.get(target);
      const producerEntry =
        producerRec !== undefined && Predicate.isObject(registry[producerRec.tag])
          ? (registry[producerRec.tag] as RegistryObject)
          : {};
      const outputs = Predicate.isObject(producerEntry["outputs"])
        ? (producerEntry["outputs"] as Readonly<Record<string, unknown>>)
        : {};
      const matching = Object.entries(outputs)
        .filter(
          ([, output]) =>
            Predicate.isObject(output) &&
            output["contract"] === rawSpec["contract"],
        )
        .map(([name]) => name);
      if (matching.length !== 1) {
        errors.push(
          foundAt("output-contract", rec, "", {
            input: inputName,
            target,
            outputs: matching,
            contract: String(rawSpec["contract"]),
          }),
        );
      }
    }
  }
  return errors;
};

export const invokerErrors = (
  document: SourceDocument,
  ids: ReadonlySet<string>,
): Array<CheckFinding> => {
  const errors: Array<CheckFinding> = [];
  for (const rec of document.authoring.invokers) {
    if (!ids.has(rec.target)) {
      errors.push(
        foundAt("unknown-reference", rec, "", {
          attr: "commandfor",
          target: rec.target,
        }),
      );
    } else if (
      !rec.command.startsWith("--") &&
      !NATIVE_COMMANDS.has(rec.command.toLowerCase())
    ) {
      errors.push(
        foundAt("unknown-command", rec, "", { command: rec.command }),
      );
    }
  }
  return errors;
};

export const suggestionErrors = (
  lfElements: ReadonlyArray<LfElementRecord>,
  registry: RegistryObject,
): Array<CheckFinding> => {
  const slots = new Set<string>();
  const suggestionSlots = retirementSlots(registry)["lf-suggestion"] ?? {};
  for (const tags of Object.values(suggestionSlots)) {
    for (const tag of tags) slots.add(tag);
  }
  return lfElements
    .filter(
      (rec) =>
        rec.tag === "lf-suggestion" && !rec.children.some((c) => slots.has(c)),
    )
    .map((rec) => foundAt("empty-suggestion", rec, rec.attrs.id ?? ""));
};

export const inertAllocationAdvice = (
  document: SourceDocument,
  registry: RegistryObject,
): Array<CheckFinding> => {
  const marks = new Map<string, string>();
  for (const [key, mark] of Object.entries(kernelMarks())) {
    if (Predicate.isString(mark["authored"])) {
      marks.set(mark["authored"], key);
    }
  }
  const findings: Array<CheckFinding> = [];
  for (const item of document.authoring.authoredAllocations) {
    const key = marks.get(item.attr);
    if (key === undefined || item.inTemplate) continue;
    const decl = isElementName(item.tag)
      ? ((Predicate.isObject(registry[item.tag])
          ? registry[item.tag]
          : {}) as RegistryObject)
      : {};
    const holds = authoredInert(key, decl, item.attrs, item.content);
    if (holds !== null) {
      findings.push(
        makeCheckFinding("inert-allocation", elementAt(item.tag, item.id), {
          line: item.line,
          attr: item.attr,
          value: item.value,
          holds,
        }),
      );
    }
  }
  return findings;
};

const instanceErrors = (
  document: SourceDocument,
  registry: RegistryObject,
  selectableProviders?: ReadonlyMap<string, ReadonlyArray<string>>,
): Array<CheckFinding> => {
  const { conflicts: dataConflicts } = declaredDataBindings(
    document.lfElements,
    registry,
  );
  return [
    ...widgetErrors(document.lfElements, registry, selectableProviders),
    ...dataConflicts.map(conflictToCheckFinding),
  ];
};

export const markupFindings = (
  document: SourceDocument,
  registry: RegistryObject | null,
  own: () => ReadonlyArray<CheckFinding> = () => [],
  selectableProviders?: ReadonlyMap<string, ReadonlyArray<string>>,
): Array<CheckFinding> => {
  const structural = structureErrors(document);
  if (repairErrors(document).length > 0) return structural;
  return [
    ...structural,
    ...documentDeclarationErrors(document),
    ...idErrors(document),
    ...(registry !== null
      ? instanceErrors(document, registry, selectableProviders)
      : []),
    ...markupAdvice(document),
    ...own(),
  ];
};
