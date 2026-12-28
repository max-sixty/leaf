/**
 * Structural, authored-markup, and registry-declared instance validation rules,
 * plus message-HTML checks (`splitPreformatted`, `messageScriptBodies`).
 *
 * Pure functions over `SourceDocument` and `ComposedRegistry`; selectable package
 * discovery is passed in by callers via `loadSelectableWidgetPackages`.
 */
import {
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Result,
} from "effect";
import type * as parse5 from "parse5";
import { holdsFor } from "../../browser/runtime/lib/declared-fact";
import { HEADING_TAGS, SECTION_TAGS } from "../../browser/runtime/lib/element-title";
import { elementAt, formatQuoted } from "../platform/refusals";
import { declaredDataBindings } from "../source/data";
import {
  AUTHORED_ALLOCATIONS,
  type AuthoringNode,
  GLOBAL_ATTRIBUTES_RE,
  type HtmlElement,
  type HtmlNode,
  type LfElementRecord,
  type SourceDocument,
  elementAttrs,
  isHtmlElement,
  isHtmlText,
  isPlainTextScriptAttrs,
  linksWithRel,
  shownIn,
} from "../source/html";
import { selectablePackages } from "../source/layer";
import { JOINS_WORDS_TAGS, elementName, parseInlineMarkdown } from "../source/passages";
import { asks, groupTags, widgetGroups } from "../source/reading";
import {
  type ComposedRegistry,
  type ElementDeclaration,
  GOAL_ATTRIBUTE,
  INPUT_BINDINGS,
  bodyIsData,
  composedElements,
  elementDeclaration,
  isElementName,
  parseRegistryDeclarations,
  retirementSlots,
  stateSpecs,
} from "../source/registry";
import {
  type JsonSchema,
  type SchemaReading,
  jsonValidationErrors,
  schemaReading,
} from "../source/schema";
import { isAbsentError } from "../storage/files";
import {
  type CheckFinding,
  conflictToCheckFinding,
  makeCheckFinding,
} from "./findings";
import { getOrInsert } from "./events";
import { recordedOwner } from "./projection";

const DEFAULT_PACKAGE_NAME = "default";
const EXAMPLE_LIMIT = 280;

const NATIVE_COMMANDS: ReadonlySet<string> = new Set([
  "close",
  "hide-popover",
  "request-close",
  "show-modal",
  "show-popover",
  "toggle-popover",
]);

const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";

// ============================================================================
// Structural & authored-markup checks
// ============================================================================

const reservedMarkerErrors = (document: SourceDocument): Array<CheckFinding> =>
  document.authoring.reservedMarkers.map(({ tag, line, markers }) =>
    makeCheckFinding("reserved-markers", elementAt(tag), { line, markers }),
  );

const idErrors = (document: SourceDocument): Array<CheckFinding> => {
  const errors: Array<CheckFinding> = [];
  if (document.duplicateIds.length > 0) {
    errors.push(makeCheckFinding("duplicate-ids", "", { ids: document.duplicateIds }));
  }
  if (document.reservedIds.length > 0) {
    errors.push(makeCheckFinding("reserved-ids", "", { ids: document.reservedIds }));
  }
  errors.push(...reservedMarkerErrors(document));
  return errors;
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

const structureErrors = (document: SourceDocument): Array<CheckFinding> => [
  ...document.authoring.errors.map((err) =>
    makeCheckFinding(err.code, elementAt("template"), { line: err.line }),
  ),
  ...repairErrors(document),
];

const documentDeclarationErrors = (document: SourceDocument): Array<CheckFinding> =>
  document.authoring.documentDeclarations.map((item) =>
    makeCheckFinding("document-declaration", elementAt(item.tag), {
      line: item.line,
    }),
  );

export const pageBoundaryErrors = (document: SourceDocument): Array<CheckFinding> => {
  const errors: Array<CheckFinding> = [];
  const directHeads = document.authoring.headElements.filter((head) => head.direct);
  if (
    document.authoring.headLines.length !== 1 ||
    document.authoring.headElements.length !== 1 ||
    directHeads.length !== 1
  ) {
    errors.push(
      makeCheckFinding("head-count", "", {
        lines: document.authoring.headLines,
      }),
    );
  }
  if (document.authoring.bodyLines.length !== 1) {
    errors.push(
      makeCheckFinding("body-count", "", {
        lines: document.authoring.bodyLines,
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
        makeCheckFinding("allocation-value", elementAt(item.tag), {
          line: item.line,
          attr: item.attr,
          value: item.value,
          allowed: [...allowed],
        }),
      );
    }
  }
  return errors;
};

/**
 * Allocations that mean nothing where they stand, which the runtime leaves
 * unpainted (`browser/runtime/readings/declared-marks.ts`).
 */
export const inertAllocationAdvice = (
  document: SourceDocument,
  registry: ComposedRegistry,
): Array<CheckFinding> =>
  document.authoring.authoredAllocations.flatMap((item) => {
    const { tag, id, line, attr, value, attrs, inTemplate, content } = item;
    const { space, bound } = registry.$marks;
    if (inTemplate || (attr !== space.authored && attr !== bound.authored)) return [];
    const flows =
      attr === space.authored &&
      holdsFor(attrs, elementDeclaration(registry, tag)?.flow);
    if (content && !flows) return [];
    const holds = flows ? "flow" : "content";
    return [
      makeCheckFinding("inert-allocation", elementAt(tag, id), {
        line,
        attr,
        value,
        holds,
      }),
    ];
  });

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

/**
 * Elements whose own text Leaf's Markdown would format as a code span, bold or a
 * link, and HTML shows as typed. `*` and `_` emphasis is left out, since paths
 * and globs use those marks. This guesses from words, which root `AGENTS.md`
 * ("Read what the page states") otherwise rules out: it only advises, and no
 * fact Leaf holds rests on it.
 */
const literalMarkdown = (document: SourceDocument): Array<CheckFinding> => {
  const formats = (text: string): boolean =>
    /`|\*\*|\]\(/.test(text) &&
    parseInlineMarkdown(text).some(
      ({ type, markup }) =>
        type === "code_inline" ||
        type === "strong_open" ||
        (type === "link_open" && markup !== "linkify" && markup !== "autolink"),
    );
  const elements: Array<{ readonly tag: string; readonly line: number }> = [];
  const visit = (node: AuthoringNode): void => {
    if (Predicate.isString(node) || LITERAL_TEXT_TAGS.has(node.tag)) return;
    if (node.content.some((child) => Predicate.isString(child) && formats(child))) {
      elements.push({ tag: node.tag, line: node.line });
    }
    node.content.forEach(visit);
  };
  document.authoring.content.forEach(visit);
  return elements.length > 0
    ? [makeCheckFinding("literal-markdown", "", { elements })]
    : [];
};

const WHOLE_BLOCK_TAGS: ReadonlySet<string> = new Set([
  "aside",
  "pre",
  "table",
  "figure",
  "img",
  "svg",
  "video",
  "canvas",
]);
// Naming one of these names most of the page.
const SECTIONING_TAGS: ReadonlySet<string> = new Set([...SECTION_TAGS, "main", "body"]);
const NAMING_TAGS: ReadonlySet<string> = new Set([
  ...HEADING_TAGS,
  "hgroup",
  "figcaption",
]);
const UNDRAWN_TAGS: ReadonlySet<string> = new Set([
  "script",
  "source",
  "style",
  "template",
]);

const holdsOnly = (parent: HtmlElement, child: HtmlNode | null): boolean =>
  parent.childNodes.every(
    (node) =>
      node === child ||
      (isHtmlElement(node)
        ? NAMING_TAGS.has(node.tagName) ||
          UNDRAWN_TAGS.has(node.tagName) ||
          (node.tagName === "header" && holdsOnly(node, null))
        : !isHtmlText(node) || node.value.trim().length === 0),
  );

/**
 * Sections and whole blocks a reader has no single target for. An enclosing id
 * serves unless it names an entire section or several blocks share it, and any
 * id does where it encloses nothing else but a heading or caption. Only the
 * innermost blocks count, and a drawing marked as decoration doesn't.
 */
export const unpointableBlocks = (document: SourceDocument): Array<CheckFinding> => {
  interface Bare {
    readonly tag: string;
    readonly line: number;
    readonly under: HtmlElement | undefined;
    holds: boolean;
  }
  const idOf = (element: HtmlElement) => elementAttrs(element)["id"];
  const bare = new Map<HtmlElement, Bare>();
  const note = (element: HtmlElement, ancestors: ReadonlyArray<HtmlElement>): void => {
    const tag = element.tagName;
    const attrs = elementAttrs(element);
    const whole = WHOLE_BLOCK_TAGS.has(tag);
    const section = SECTION_TAGS.has(tag);
    const named = Boolean(attrs["id"]);
    if (!named && !whole && !section) return;
    if (whole && !named && (attrs["aria-hidden"] === "true" || attrs["alt"] === "")) {
      return;
    }
    // A heading that opens a section carries its link, which then needs an id.
    const opens = element.childNodes.find(isHtmlElement);
    let lone = !(
      section &&
      opens !== undefined &&
      (HEADING_TAGS.has(opens.tagName) || opens.tagName === "hgroup") &&
      !idOf(opens)
    );
    let inside = element;
    let under: HtmlElement | undefined;
    for (const ancestor of ancestors) {
      lone &&= holdsOnly(ancestor, inside);
      inside = ancestor;
      if (idOf(ancestor)) {
        under = ancestor;
        break;
      }
      const holder = bare.get(ancestor);
      if (
        (whole || named) &&
        holder !== undefined &&
        WHOLE_BLOCK_TAGS.has(holder.tag)
      ) {
        holder.holds = true;
      }
    }
    if (named || (under !== undefined && lone)) return;
    bare.set(element, {
      tag,
      line: document.positionOf(element).line,
      under,
      holds: false,
    });
  };
  const visit = (node: HtmlNode, ancestors: ReadonlyArray<HtmlElement>): void => {
    if (!isHtmlElement(node)) return;
    note(node, ancestors);
    if (node.tagName === "svg") return;
    for (const child of node.childNodes) visit(child, [node, ...ancestors]);
  };
  for (const node of document.tree.childNodes) visit(node, []);

  const blocks = [...bare.values()].filter((block) => !block.holds);
  const aims = Map.groupBy(
    blocks.filter(({ tag }) => WHOLE_BLOCK_TAGS.has(tag)),
    ({ under }) => under,
  );
  const found = Map.groupBy(blocks, ({ tag, under }) => {
    if (SECTION_TAGS.has(tag)) return "unpointable-section";
    if (under === undefined) return "unpointable";
    return SECTIONING_TAGS.has(under.tagName) || aims.get(under)!.length > 1
      ? "unpointable-wide"
      : null;
  });
  return [...found].flatMap(([code, elements]) =>
    code === null
      ? []
      : [
          makeCheckFinding(code, "", {
            elements: elements.map(({ tag, line, under }) => ({
              tag,
              line,
              ...(code === "unpointable-wide" ? { enclosing: idOf(under!)! } : {}),
            })),
          }),
        ],
  );
};

export const fragmentStyleErrors = (document: SourceDocument): Array<CheckFinding> => {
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

export const walkParse5Elements = (
  root: parse5.DefaultTreeAdapterTypes.ParentNode,
  visit: (el: parse5.DefaultTreeAdapterTypes.Element) => void,
): void => {
  const stack: Array<parse5.DefaultTreeAdapterTypes.ChildNode> = [
    ...root.childNodes,
  ].reverse();
  while (stack.length > 0) {
    const node = stack.pop()!;
    if ("tagName" in node) {
      visit(node);
    }
    if ("childNodes" in node && node.childNodes.length > 0) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) {
        stack.push(node.childNodes[i]!);
      }
    }
  }
};

export const splitPreformatted = (frag: SourceDocument): Array<CheckFinding> => {
  const findings: Array<CheckFinding> = [];
  walkParse5Elements(frag.tree, (pre) => {
    if (pre.tagName !== "pre") return;
    let foundBlock: parse5.DefaultTreeAdapterTypes.Element | null = null;
    walkParse5Elements(pre, (inner) => {
      if (foundBlock !== null) return;
      const tag = inner.tagName;
      if (
        inner.namespaceURI === HTML_NAMESPACE &&
        !JOINS_WORDS_TAGS.has(tag) &&
        !tag.includes("-")
      ) {
        foundBlock = inner;
      }
    });
    if (foundBlock !== null) {
      const blockEl: parse5.DefaultTreeAdapterTypes.Element = foundBlock;
      const { line } = frag.positionOf(blockEl);
      findings.push(
        makeCheckFinding("split-pre", "<pre>", {
          line,
          block: blockEl.tagName,
        }),
      );
    }
  });
  return findings;
};

export const messageScriptBodies = (
  frag: SourceDocument,
  registry: ComposedRegistry,
): Array<CheckFinding> => {
  const findings: Array<CheckFinding> = [];
  walkParse5Elements(frag.tree, (el) => {
    if (el.tagName !== "script") return;
    const attrs: Record<string, string> = {};
    for (const a of el.attrs) attrs[a.name] = a.value;
    if (!isPlainTextScriptAttrs(attrs)) return;
    const parent = el.parentNode;
    if (parent === null || !("tagName" in parent)) {
      return;
    }
    if (bodyIsData(elementDeclaration(registry, parent.tagName))) {
      const { line } = frag.positionOf(el);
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

  for (const { name, root } of available) {
    if (name === DEFAULT_PACKAGE_NAME) continue;
    const registryPath = pathService.join(root, "registry.json");
    const raw = yield* fs
      .readFileString(registryPath)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
    if (raw === undefined) continue;
    const parsed = parseRegistryDeclarations(raw, registryPath);
    if (Result.isFailure(parsed)) continue;
    for (const key of Object.keys(parsed.success)) {
      if (isElementName(key)) {
        getOrInsert(providers, key, () => []).push(name);
      }
    }
  }
  return providers;
});

const wrapOpening = (
  tag: string,
  entry: ElementDeclaration,
  opening: string,
): string => {
  if (entry.content === "empty") return `${opening}</${tag}>`;
  if (bodyIsData(entry)) return `${opening}<pre>\u2026</pre></${tag}>`;
  return `${opening}\u2026</${tag}>`;
};

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const conciseExample = (
  tag: string,
  entry: ElementDeclaration,
  registry: ComposedRegistry,
): string | null => {
  const pattern = new RegExp(`<${escapeRegex(tag)}\\b[^>]*>`, "s");
  if (entry.example !== undefined && entry.example.trim().length > 0) {
    const snippet = entry.example.trim();
    if (snippet.length <= EXAMPLE_LIMIT) return snippet;
    const match = pattern.exec(snippet);
    return match !== null ? wrapOpening(tag, entry, match[0]) : null;
  }
  for (const owner of entry.owners ?? []) {
    const ownerExample = elementDeclaration(registry, owner)?.example;
    if (ownerExample !== undefined) {
      const match = pattern.exec(ownerExample);
      if (match !== null) return wrapOpening(tag, entry, match[0]);
    }
  }
  return null;
};

export const attributeSlotErrors = (
  elements: Iterable<LfElementRecord>,
  byId: ReadonlyMap<string, LfElementRecord>,
  registry: ComposedRegistry,
  holders?: ReadonlyMap<string, LfElementRecord>,
): Array<CheckFinding> => {
  const errors: Array<CheckFinding> = [];
  for (const rec of elements) {
    const identity = rec.attrs.id;
    if (identity === undefined) continue;
    const entry = elementDeclaration(registry, rec.tag);
    if (entry === undefined) continue;
    for (const [verb, spec] of stateSpecs(entry)) {
      const record = spec.record;
      if (record?.kind !== "value") continue;
      const attribute = { kind: "attribute", attr: record.attr };
      const owner = recordedOwner(identity, attribute, byId, registry, holders);
      if (owner === null) continue;
      const ownerEntry = elementDeclaration(registry, byId.get(owner)!.tag);
      const ownerSpec = stateSpecs(ownerEntry).find(
        ([, s]) => s.record?.kind === "attribute" && s.record.attr === record.attr,
      );
      if (ownerSpec === undefined) continue;
      errors.push(
        makeCheckFinding("member-record-slot", elementAt(rec.tag, identity), {
          line: rec.line,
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

const isFlag = (prop: unknown): boolean =>
  Predicate.isObject(prop) && prop["type"] === "boolean";

const attributeReason = (
  { keyword, path, reason }: SchemaReading,
  props: Readonly<Record<string, unknown>>,
): string => {
  if (keyword === "additionalProperties" || keyword === "required") {
    // The validator gives the attribute's name only in its sentence, in quotes.
    const name = formatQuoted(/"([\s\S]*)"/.exec(reason)![1]!);
    return keyword === "required"
      ? `needs the attribute ${name}`
      : `unknown attribute ${name}`;
  }
  if (path.length === 0) return reason;
  const attr = String(path[0]);
  return keyword === "type" && isFlag(props[attr])
    ? `${formatQuoted(attr)} takes no value: write it alone to turn it on, or leave it off`
    : `${formatQuoted(attr)}: ${reason}`;
};

const widgetErrors = (
  lfElements: ReadonlyArray<LfElementRecord>,
  registry: ComposedRegistry,
): Array<CheckFinding> => {
  const errors: Array<CheckFinding> = [];
  const membersOf = new Map<string, Set<string>>();
  for (const [tag, entry] of composedElements(registry)) {
    for (const owner of entry.owners ?? []) {
      getOrInsert(membersOf, owner, () => new Set()).add(tag);
    }
  }

  const dataContracts = registry.$data.contracts;

  for (const rec of lfElements) {
    const tag = rec.tag;
    const entry = elementDeclaration(registry, tag);
    if (entry === undefined) {
      errors.push(
        makeCheckFinding("unknown-widget", elementAt(rec.tag), { line: rec.line }),
      );
      continue;
    }
    const attributes = entry.attributes as JsonSchema;
    const props = entry.attributes.properties ?? {};
    const example = conciseExample(tag, entry, registry);

    const instance: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(rec.attrs)) {
      if (
        Object.hasOwn(AUTHORED_ALLOCATIONS, name) ||
        (!Object.hasOwn(props, name) && outsideSchema(name))
      ) {
        continue;
      }
      instance[name] = value === "" && isFlag(props[name]) ? true : value;
    }

    const schemaErrs = jsonValidationErrors(attributes, instance);
    for (const err of schemaErrs) {
      const reading = schemaReading(err);
      const reason = attributeReason(reading, props);
      errors.push(
        makeCheckFinding("attribute-schema", elementAt(rec.tag), {
          line: rec.line,
          ...reading,
          reason,
          ...(err.keyword === "additionalProperties" && Object.keys(props).length > 0
            ? { allowed: Object.keys(props) }
            : {}),
          ...(example !== null ? { example } : {}),
        }),
      );
    }

    for (const [verb, spec] of stateSpecs(entry)) {
      const binding = spec.contract;
      if (binding === undefined) continue;
      const contractName = rec.attrs[binding.attribute];
      if (contractName === undefined || contractName.length === 0) continue;
      if (!Object.hasOwn(dataContracts, contractName)) {
        errors.push(
          makeCheckFinding("instance-contract", elementAt(rec.tag), {
            line: rec.line,
            verb,
            contract: contractName,
            attribute: binding.attribute,
            field: binding.field,
          }),
        );
      }
    }

    const wantOwners = entry.owners ?? [];
    if (wantOwners.length > 0 && !wantOwners.includes(rec.parent ?? "")) {
      errors.push(
        makeCheckFinding("not-member", elementAt(rec.tag), {
          line: rec.line,
          owners: [...wantOwners],
          parent: rec.parent,
          ...(example !== null ? { example } : {}),
        }),
      );
    }

    const content = entry.content;
    const allowed = membersOf.get(tag) ?? new Set<string>();
    const stray = [...new Set(rec.children.filter((c) => !allowed.has(c)))].sort();
    const specs = Object.values(entry.inputs ?? {});
    const binds = specs.map((spec) =>
      INPUT_BINDINGS.some((key) => {
        const attr = spec[key];
        return attr !== undefined && Boolean(rec.attrs[attr]);
      }),
    );
    const texts = specs.map((spec) => spec.property === "value");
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
        makeCheckFinding("content-empty", elementAt(rec.tag), {
          line: rec.line,
          ...(example !== null ? { example } : {}),
        }),
      );
    } else if (bodyIsData(entry)) {
      const others = [
        ...new Set(rec.nonBodyChildren.filter((c) => !allowed.has(c))),
      ].sort();
      if (!bodiesTaken.has(rec.dataBodies) || others.length > 0) {
        errors.push(
          makeCheckFinding("data-body", elementAt(rec.tag), {
            line: rec.line,
            children: [...rec.children],
            bound,
            ...(example !== null ? { example } : {}),
          }),
        );
      }
      if (rec.text) {
        errors.push(
          makeCheckFinding("text-outside-pre", elementAt(rec.tag), {
            line: rec.line,
          }),
        );
      }
    } else if (content === "members") {
      if (stray.length > 0) {
        errors.push(
          makeCheckFinding("stray-members", elementAt(rec.tag), {
            line: rec.line,
            admits: [...allowed].sort(),
            found: stray,
          }),
        );
      }
      if (rec.text) {
        errors.push(
          makeCheckFinding("loose-text", elementAt(rec.tag), { line: rec.line }),
        );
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
  registry: ComposedRegistry,
): Array<CheckFinding> => {
  const errors: Array<CheckFinding> = [];
  for (const [rec, group] of widgetGroups(document, registry)) {
    const entry = elementDeclaration(registry, rec.tag);
    if (entry?.inline === true || !asks(rec, registry) || shownIn(rec, registry)) {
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
  registry: ComposedRegistry,
  ids: ReadonlySet<string>,
  byId: ReadonlyMap<string, LfElementRecord>,
  options: {
    readonly threadIds: ReadonlySet<string>;
    readonly taskIds: ReadonlySet<string>;
  },
): Array<CheckFinding> => {
  const errors: Array<CheckFinding> = [];
  for (const rec of lfElements) {
    const entry = elementDeclaration(registry, rec.tag);
    if (entry === undefined) continue;
    const attrProps = entry.attributes.properties ?? {};
    const resolves = rec.attrs["resolves"];
    if (
      Object.hasOwn(attrProps, "resolves") &&
      resolves !== undefined &&
      resolves.length > 0 &&
      !options.threadIds.has(resolves)
    ) {
      errors.push(
        makeCheckFinding("unknown-thread", elementAt(rec.tag, rec.attrs.id ?? ""), {
          line: rec.line,
          resolves,
        }),
      );
    }
    const goal = rec.attrs[GOAL_ATTRIBUTE];
    if (
      entry.question !== undefined &&
      goal !== undefined &&
      !options.taskIds.has(goal)
    ) {
      errors.push(
        makeCheckFinding("unknown-goal", elementAt(rec.tag, rec.attrs.id ?? ""), {
          line: rec.line,
          goal,
        }),
      );
    }
    for (const attr of Object.keys(entry.refers ?? {})) {
      const target = rec.attrs[attr];
      if (target === undefined || target.length === 0) continue;
      if (!ids.has(target)) {
        errors.push(
          makeCheckFinding("unknown-reference", elementAt(rec.tag), {
            line: rec.line,
            attr,
            target,
          }),
        );
      }
    }
    for (const [inputName, spec] of Object.entries(entry.inputs ?? {})) {
      const refAttr = spec.reference;
      if (refAttr === undefined) continue;
      const target = rec.attrs[refAttr];
      if (target === undefined || target.length === 0 || !ids.has(target)) {
        continue;
      }
      const producerRec = byId.get(target);
      const outputs =
        producerRec !== undefined
          ? (elementDeclaration(registry, producerRec.tag)?.outputs ?? {})
          : {};
      const matching = Object.entries(outputs)
        .filter(([, output]) => output.contract === spec.contract)
        .map(([name]) => name);
      if (matching.length !== 1) {
        errors.push(
          makeCheckFinding("output-contract", elementAt(rec.tag), {
            line: rec.line,
            input: inputName,
            target,
            outputs: matching,
            contract: spec.contract,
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
        makeCheckFinding("unknown-reference", elementAt(rec.tag), {
          line: rec.line,
          attr: "commandfor",
          target: rec.target,
        }),
      );
    } else if (
      !rec.command.startsWith("--") &&
      !NATIVE_COMMANDS.has(rec.command.toLowerCase())
    ) {
      errors.push(
        makeCheckFinding("unknown-command", elementAt(rec.tag), {
          line: rec.line,
          command: rec.command,
        }),
      );
    }
  }
  return errors;
};

export const suggestionErrors = (
  lfElements: ReadonlyArray<LfElementRecord>,
  registry: ComposedRegistry,
): Array<CheckFinding> => {
  const slots = new Set<string>();
  const suggestionSlots = retirementSlots(registry)["lf-suggestion"] ?? {};
  for (const tags of Object.values(suggestionSlots)) {
    for (const tag of tags) slots.add(tag);
  }
  return lfElements
    .filter(
      (rec) => rec.tag === "lf-suggestion" && !rec.children.some((c) => slots.has(c)),
    )
    .map((rec) =>
      makeCheckFinding("empty-suggestion", elementAt(rec.tag, rec.attrs.id ?? ""), {
        line: rec.line,
      }),
    );
};

const instanceErrors = (
  document: SourceDocument,
  registry: ComposedRegistry,
): Array<CheckFinding> => {
  const { conflicts: dataConflicts } = declaredDataBindings(
    document.lfElements,
    registry,
  );
  return [
    ...widgetErrors(document.lfElements, registry),
    ...dataConflicts.map(conflictToCheckFinding),
  ];
};

export const markupFindings = (
  document: SourceDocument,
  registry: ComposedRegistry | null,
  own: () => ReadonlyArray<CheckFinding> = () => [],
): Array<CheckFinding> => {
  const structural = structureErrors(document);
  if (repairErrors(document).length > 0) return structural;
  return [
    ...structural,
    ...documentDeclarationErrors(document),
    ...idErrors(document),
    ...(registry !== null ? instanceErrors(document, registry) : []),
    ...literalMarkdown(document),
    ...own(),
  ];
};
