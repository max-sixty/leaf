/**
 * HTML source reader built on `parse5`, plus strict UTF-8 `index.html` reading.
 *
 * Extracts the document digest, title, `lf-*` element index, holder chains,
 * form-submission ownership (`sendsForm`), exhibit checks (`shownIn`, `quotedIn`),
 * lazy `authoring` content tree, inline/external scripts, stylesheets, inline
 * styles, resource references, `<template data-sample>` child documents, and
 * delivered stylesheet views.
 */
import { Effect, FileSystem, Path, type PlatformError, Result } from "effect";
import * as parse5 from "parse5";
import type { DefaultTreeAdapterTypes } from "parse5";
import kernelRegistry from "../../browser/runtime/kernel-registry.json";
import { holdsFor } from "../../browser/runtime/lib/declared-fact";
import { sortJsonValue } from "../platform/util";
import { isAbsentError } from "../storage/files";
import { sha256Hex } from "../storage/state-home";
import { buildLineIndex } from "./css";
import {
  type ComposedRegistry,
  type RegistryObject,
  elementDeclaration,
  leafIdioms,
} from "./registry";
import { MEDIA_DIR, decodeUtf8Strict, resourceReference } from "./urls";

export type HtmlElement = DefaultTreeAdapterTypes.Element;
type HtmlChildNode = DefaultTreeAdapterTypes.ChildNode;
type HtmlDocument = DefaultTreeAdapterTypes.Document;
type HtmlDocumentFragment = DefaultTreeAdapterTypes.DocumentFragment;
type HtmlTemplate = DefaultTreeAdapterTypes.Template;
type HtmlTextNode = DefaultTreeAdapterTypes.TextNode;
export type HtmlNode = DefaultTreeAdapterTypes.Node;

export const VOID_TAGS: ReadonlySet<string> = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const OPTIONAL_END: ReadonlySet<string> = new Set([
  "p",
  "li",
  "dd",
  "dt",
  "td",
  "th",
  "tr",
  "thead",
  "tbody",
  "tfoot",
  "option",
  "optgroup",
  "caption",
  "colgroup",
  "rp",
  "rt",
  "html",
  "head",
  "body",
]);

export const GLOBAL_ATTRIBUTES_RE = new RegExp(
  `^(?:${[
    "accesskey",
    "autocapitalize",
    "autocorrect",
    "autofocus",
    "class",
    "contenteditable",
    "customelementregistry",
    "dir",
    "draggable",
    "enterkeyhint",
    "headingoffset",
    "headingreset",
    "hidden",
    "id",
    "inert",
    "inputmode",
    "is",
    "itemid",
    "itemprop",
    "itemref",
    "itemscope",
    "itemtype",
    "lang",
    "nonce",
    "popover",
    "role",
    "slot",
    "spellcheck",
    "style",
    "tabindex",
    "title",
    "translate",
    "writingsuggestions",
    "aria-[a-z]+",
    "data-.+",
    "on[a-z]+",
  ].join("|")})$`,
);

const PAGE_ALLOCATIONS_MAP: Readonly<Record<string, ReadonlyArray<string>>> =
  kernelRegistry.$authored.allocations;

export const AUTHORED_ALLOCATIONS: Readonly<Record<string, ReadonlyArray<string>>> = {
  "data-width": ["wide", "available"],
  "data-bound": ["start", "end"],
  ...PAGE_ALLOCATIONS_MAP,
};

export const AUTHORED_CLASSES: ReadonlySet<string> = (() => {
  const classes = new Set<string>();
  for (const key of Object.keys(leafIdioms())) {
    for (const match of key.matchAll(/\.(lf-[\w-]+)/g)) {
      if (match[1] !== undefined) classes.add(match[1]);
    }
  }
  return classes;
})();

const JAVASCRIPT_TYPES: ReadonlySet<string> = new Set([
  "",
  "application/ecmascript",
  "application/javascript",
  "application/x-ecmascript",
  "application/x-javascript",
  "text/ecmascript",
  "text/javascript",
  "text/javascript1.0",
  "text/javascript1.1",
  "text/javascript1.2",
  "text/javascript1.3",
  "text/javascript1.4",
  "text/javascript1.5",
  "text/jscript",
  "text/livescript",
  "text/x-ecmascript",
  "text/x-javascript",
]);

const PAGE_ALLOCATIONS: ReadonlySet<string> = new Set(
  Object.keys(kernelRegistry.$authored.allocations),
);

const OPENS: ReadonlySet<string> = new Set([
  "a:href",
  "a:xlink:href",
  "area:href",
  "button:formaction",
  "form:action",
  "iframe:src",
  "input:formaction",
  "object:data",
]);

const textEncoder = new TextEncoder();

export const sha256Digest = (data: Uint8Array): string => `sha256:${sha256Hex(data)}`;

/** The files that the attributes of `element`, and of the elements in it, name. */
const namedFiles = (element: HtmlElement): ReadonlyArray<string> => [
  ...Object.entries(elementAttrs(element)).flatMap(([name, value]) =>
    attributeReferences(element.tagName, name, value).flatMap(
      (reference) => localResource(reference) ?? [],
    ),
  ),
  ...(isHtmlTemplate(element) ? element.content : element).childNodes
    .filter(isHtmlElement)
    .flatMap(namedFiles),
];

const PRESERVE_WHITESPACE_TAGS: ReadonlySet<string> = new Set([
  "pre",
  "textarea",
  "script",
  "style",
]);

const normalizeMarkupNode = (node: HtmlChildNode): HtmlChildNode | null => {
  if (isHtmlText(node)) {
    const collapsed = node.value.trim().replace(/\s+/g, " ");
    return collapsed.length === 0 ? null : { ...node, value: collapsed };
  }
  return isHtmlElement(node) ? normalizeMarkupElement(node) : node;
};

const normalizeMarkupElement = (element: HtmlElement): HtmlElement => {
  if (PRESERVE_WHITESPACE_TAGS.has(element.tagName)) return element;
  const normalizeChildren = (
    children: ReadonlyArray<HtmlChildNode>,
  ): Array<HtmlChildNode> => {
    const out: Array<HtmlChildNode> = [];
    for (const child of children) {
      const normalized = normalizeMarkupNode(child);
      if (normalized !== null) out.push(normalized);
    }
    return out;
  };
  const childNodes = normalizeChildren(element.childNodes);
  if (isHtmlTemplate(element)) {
    const normalized: HtmlTemplate = {
      ...element,
      childNodes,
      content: {
        ...element.content,
        childNodes: normalizeChildren(element.content.childNodes),
      },
    };
    return normalized;
  }
  return { ...element, childNodes };
};

/**
 * A digest of how the element under `identity` is written, wherever it stands, and of
 * the files it names, from the revision's `resources`; null where `document` writes
 * none. White space beside a tag, and how much stands anywhere, count for nothing but in
 * preformatted text, so an agent can lay its HTML out again.
 */
export const elementMarkup = (
  document: SourceDocument,
  resources: ReadonlyMap<string, { readonly digest: string }>,
  identity: string | null | undefined,
): string | null => {
  const element = document.elements.get(identity ?? "");
  if (element === undefined) return null;
  const written = parse5.serializeOuter(normalizeMarkupElement(element));
  const files = namedFiles(element).map((path) => resources.get(path)?.digest);
  return sha256Hex([written, ...files].join("\n")).slice(0, 16);
};

/**
 * Canonical compact ASCII JSON bytes with recursively sorted object keys and
 * `\uXXXX` non-ASCII escaping so revision digests stay byte-identical across
 * runtimes.
 */
export const canonicalJsonBytes = (value: unknown): Uint8Array =>
  textEncoder.encode(
    JSON.stringify(sortJsonValue(value)).replace(
      /[^\x00-\x7f]/g,
      (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`,
    ),
  );

export const isHtmlElement = (node: HtmlNode): node is HtmlElement => "tagName" in node;

export const isHtmlText = (node: HtmlNode): node is HtmlTextNode =>
  node.nodeName === "#text";

export const isHtmlTemplate = (node: HtmlElement): node is HtmlTemplate =>
  node.tagName === "template" && "content" in node;

export const elementAttrs = (
  element: HtmlElement,
): Readonly<Record<string, string>> => {
  const attrs: Record<string, string> = {};
  for (const attr of element.attrs) {
    const name = attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name;
    attrs[name] = attr.value;
  }
  return attrs;
};

/** Yield every descendant element under `root` in document (pre-order) order. */
export function* htmlElements(
  root: HtmlNode,
  options?: { readonly enterTemplates?: boolean },
): Generator<HtmlElement> {
  if (!("childNodes" in root)) return;
  for (const child of root.childNodes) {
    if (isHtmlElement(child)) {
      yield child;
      if (options?.enterTemplates && isHtmlTemplate(child)) {
        yield* htmlElements(child.content, options);
        continue;
      }
    }
    yield* htmlElements(child, options);
  }
}

export const elementText = (element: HtmlElement): string => {
  const parts: Array<string> = [];
  const walk = (node: HtmlNode): void => {
    if (isHtmlText(node)) {
      parts.push(node.value);
      return;
    }
    if ("childNodes" in node) {
      for (const child of node.childNodes) {
        if (isHtmlElement(child) && child.tagName === "template") continue;
        walk(child);
      }
    }
  };
  walk(element);
  return parts.join("");
};

export const scriptKind = (
  attrs: Readonly<Record<string, string>>,
): "module" | "classic" | "importmap" | "speculationrules" | "data" => {
  const kind = (attrs.type ?? "").trim().toLowerCase();
  if (kind === "module" || kind === "importmap" || kind === "speculationrules") {
    return kind;
  }
  return JAVASCRIPT_TYPES.has(kind) ? "classic" : "data";
};

export const isPlainTextScriptAttrs = (
  attrs: Readonly<Record<string, string>>,
): boolean =>
  !("src" in attrs) && (attrs.type ?? "").trim().toLowerCase() === "text/plain";

const isDataBodyElement = (node: HtmlElement): boolean => {
  if (node.tagName === "pre") return true;
  if (node.tagName !== "script") return false;
  return isPlainTextScriptAttrs(elementAttrs(node));
};

export const dataBodyText = (element: HtmlElement): string => {
  const text = elementText(element);
  return element.tagName === "script" && text.startsWith("\n") ? text.slice(1) : text;
};

export const preBody = (element: HtmlElement): string | undefined => {
  for (const child of element.childNodes) {
    if (isHtmlElement(child) && isDataBodyElement(child)) {
      return dataBodyText(child);
    }
  }
  return undefined;
};

export const relTokens = (
  attrs: Readonly<Record<string, string>>,
): ReadonlySet<string> =>
  new Set(
    (attrs.rel ?? "")
      .split(/\s+/)
      .filter((token) => token.length > 0)
      .map((token) => token.toLowerCase()),
  );

export const linksWithRel = <
  T extends { readonly attrs: Readonly<Record<string, string>> },
>(
  links: ReadonlyArray<T>,
  rel: string,
): ReadonlyArray<T> => {
  const needle = rel.toLowerCase();
  return links.filter((link) => relTokens(link.attrs).has(needle));
};

const srcsetUrlSpans = (value: string): ReadonlyArray<readonly [number, number]> => {
  const spans: Array<readonly [number, number]> = [];
  let cursor = 0;
  const len = value.length;
  while (cursor < len) {
    while (cursor < len && (/\s/.test(value[cursor]!) || value[cursor] === ",")) {
      cursor++;
    }
    const start = cursor;
    while (cursor < len && !/\s/.test(value[cursor]!)) {
      cursor++;
    }
    let end = cursor;
    while (end > start && value[end - 1] === ",") {
      end--;
    }
    if (end > start) {
      spans.push([start, end]);
    }
    if (end !== cursor) continue;
    let depth = 0;
    while (cursor < len) {
      const ch = value[cursor]!;
      if (ch === "(") depth++;
      else if (ch === ")" && depth > 0) depth--;
      else if (ch === "," && depth === 0) {
        cursor++;
        break;
      }
      cursor++;
    }
  }
  return spans;
};

const localResource = (value: string): string | null => {
  const ref = resourceReference(value, "/index.html");
  return Result.isSuccess(ref) ? ref.success : null;
};

/** Character spans of resource URLs carried by one HTML/SVG attribute. */
export const attributeReferenceSpans = (
  tag: string,
  name: string,
  value: string,
): ReadonlyArray<readonly [number, number]> => {
  const normalizedTag = tag.toLowerCase();
  if (name === "srcset") {
    return normalizedTag === "img" || normalizedTag === "source"
      ? srcsetUrlSpans(value)
      : [];
  }
  if (
    ((name === "src" || name === "poster") &&
      normalizedTag !== "script" &&
      normalizedTag !== "iframe") ||
    (name === "href" && normalizedTag === "link") ||
    ((name === "href" || name === "xlink:href") &&
      (normalizedTag === "feimage" ||
        normalizedTag === "image" ||
        normalizedTag === "use"))
  ) {
    return [[0, value.length]];
  }
  if (/[\\/%]/.test(value)) {
    const resolved = localResource(value);
    if (
      resolved !== null &&
      (resolved.startsWith(`/${MEDIA_DIR}/`) ||
        (OPENS.has(`${normalizedTag}:${name}`) && resolved.startsWith("/page/")))
    ) {
      return [[0, value.length]];
    }
  }
  return [];
};

const attributeReferences = (
  tag: string,
  name: string,
  value: string,
): ReadonlyArray<string> =>
  attributeReferenceSpans(tag, name, value).map(([start, end]) =>
    value.slice(start, end),
  );

export const escapeHtml = (value: string, escapeQuotes = true): string => {
  let out = value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  if (escapeQuotes) {
    out = out.replaceAll('"', "&quot;");
  }
  return out;
};

const escapeHtmlAttr = (value: string): string => escapeHtml(value, true);

interface SourcePosition {
  readonly line: number;
  readonly column: number;
}

interface ScriptRecord {
  readonly attrs: Readonly<Record<string, string>>;
  readonly parent: string | null;
  readonly patchRegion: "head" | "body";
  readonly position: SourcePosition;
  readonly line: number;
}

interface InlineScriptRecord extends ScriptRecord {
  readonly body: string;
}

interface AttrRecord {
  readonly attrs: Readonly<Record<string, string>>;
}

interface StyleBlockRecord {
  readonly css: string;
  readonly line: number;
}

interface InlineStyleRecord {
  readonly line: number;
  readonly style: string;
}

interface SampleDocumentRecord {
  readonly attrs: Readonly<Record<string, string>>;
  readonly document: SourceDocument;
}

interface DeliveredSheet {
  readonly css: string;
  readonly sheet: string;
  readonly declarations: boolean;
}

export interface LfElementRecord {
  readonly tag: string;
  readonly line: number;
  readonly attrs: Readonly<Record<string, string>>;
  readonly parent: string | null;
  readonly children: ReadonlyArray<string>;
  readonly dataBodies: number;
  readonly nonBodyChildren: ReadonlyArray<string>;
  readonly text: boolean;
  readonly body: string;
  readonly holder: LfElementRecord | null;
  readonly sends: ReadonlyArray<readonly [LfElementRecord, LfElementRecord]>;
}

interface MutableLfElementRecord {
  readonly tag: string;
  readonly line: number;
  readonly attrs: Readonly<Record<string, string>>;
  readonly parent: string | null;
  readonly children: Array<string>;
  dataBodies: number;
  readonly nonBodyChildren: Array<string>;
  text: boolean;
  body: string;
  readonly holder: LfElementRecord | null;
  readonly sends: Array<readonly [LfElementRecord, LfElementRecord]>;
}

export interface AuthoringElement {
  readonly tag: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly line: number;
  readonly content: ReadonlyArray<AuthoringNode>;
}

export type AuthoringNode = AuthoringElement | string;

interface DocumentDeclarationRecord {
  readonly tag: string;
  readonly line: number;
}

interface InvokerRecord {
  readonly tag: string;
  readonly line: number;
  readonly target: string;
  readonly command: string;
}

interface AuthoredAllocationRecord {
  readonly tag: string;
  readonly id: string;
  readonly line: number;
  readonly attr: string;
  readonly value: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly inTemplate: boolean;
  readonly content: boolean;
}

interface UnclosedTagRecord {
  readonly tag: string;
  readonly line: number;
}

interface HeadElementRecord {
  readonly line: number;
  readonly direct: boolean;
}

interface ReservedMarkersRecord {
  readonly tag: string;
  readonly line: number;
  readonly markers: ReadonlyArray<string>;
}

interface WrapperTags {
  readonly html?: readonly [number, number] | undefined;
  readonly head?: readonly [number, number] | undefined;
  readonly body?: readonly [number, number] | undefined;
}

interface DocumentAuthoring {
  readonly content: ReadonlyArray<AuthoringNode>;
  readonly nodeOf: (record: LfElementRecord) => AuthoringElement | undefined;
  readonly errors: ReadonlyArray<{
    readonly code: "unnamed-sample";
    readonly line: number;
  }>;
  readonly selfClosing: ReadonlyArray<{ readonly tag: string; readonly line: number }>;
  readonly unclosed: ReadonlyArray<UnclosedTagRecord>;
  readonly documentDeclarations: ReadonlyArray<DocumentDeclarationRecord>;
  readonly headLines: ReadonlyArray<number>;
  readonly headElements: ReadonlyArray<HeadElementRecord>;
  readonly bodyLines: ReadonlyArray<number>;
  readonly wrapperTags: WrapperTags;
  readonly invokers: ReadonlyArray<InvokerRecord>;
  readonly authoredAllocations: ReadonlyArray<AuthoredAllocationRecord>;
  readonly reservedMarkers: ReadonlyArray<ReservedMarkersRecord>;
  readonly mediaRefs: ReadonlySet<string>;
}

export interface SourceDocument {
  readonly html: string;
  readonly data: Uint8Array;
  readonly digest: string;
  readonly tree: HtmlDocument | HtmlDocumentFragment;
  readonly title: string;
  readonly allIds: ReadonlyArray<string>;
  readonly ids: ReadonlySet<string>;
  readonly duplicateIds: ReadonlyArray<string>;
  readonly reservedIds: ReadonlyArray<string>;
  readonly restated: ReadonlySet<string>;
  readonly overruled: ReadonlySet<string>;
  readonly lfElements: ReadonlyArray<LfElementRecord>;
  readonly byId: ReadonlyMap<string, LfElementRecord>;
  readonly holders: ReadonlyMap<string, LfElementRecord | null>;
  /** The first element written under each id. */
  readonly elements: ReadonlyMap<string, HtmlElement>;
  readonly authoring: DocumentAuthoring;
  readonly inlineScripts: ReadonlyArray<InlineScriptRecord>;
  readonly externalScripts: ReadonlyArray<ScriptRecord>;
  readonly links: ReadonlyArray<AttrRecord>;
  readonly styleBlocks: ReadonlyArray<StyleBlockRecord>;
  readonly inlineStyles: ReadonlyArray<InlineStyleRecord>;
  readonly resourceRefs: ReadonlySet<string>;
  readonly samples: ReadonlyArray<SampleDocumentRecord>;
  readonly deliveredSheets: () => ReadonlyArray<DeliveredSheet>;
  /** Where `element` of `tree`, or its nearest authored ancestor, starts. */
  readonly positionOf: (element: HtmlElement) => SourcePosition;
}

const isSourceElement = (element: HtmlElement): boolean =>
  element.sourceCodeLocation?.startTag !== undefined;

export const ancestorElements = (element: HtmlElement): Array<HtmlElement> => {
  const out: Array<HtmlElement> = [];
  let current = element.parentNode ?? null;
  while (current !== null) {
    if (isHtmlElement(current)) {
      out.push(current);
    }
    current = "parentNode" in current ? (current.parentNode ?? null) : null;
  }
  return out;
};

const holderChain = (start: LfElementRecord | null): Array<LfElementRecord> => {
  const chain: Array<LfElementRecord> = [];
  let cur = start;
  while (cur !== null) {
    chain.push(cur);
    cur = cur.holder;
  }
  return chain;
};

/** The `lf-*` elements standing around `rec`, innermost first. */
export const enclosingWidgets = (
  rec: LfElementRecord,
): ReadonlyArray<LfElementRecord> => holderChain(rec.holder);

/**
 * Inside an element whose tag declares `exhibit`, a widget is shown rather than
 * asked, whether or not the condition holds.
 */
export const shownIn = (
  rec: LfElementRecord,
  registry: ComposedRegistry | RegistryObject,
): boolean =>
  enclosingWidgets(rec).some(
    (node) => elementDeclaration(registry, node.tag)?.exhibit !== undefined,
  );

/**
 * Inside an element whose `exhibit` declaration holds for its attributes, a
 * widget is quoted.
 */
export const quotedIn = (
  rec: LfElementRecord,
  registry: ComposedRegistry | RegistryObject,
): boolean =>
  enclosingWidgets(rec).some((node) =>
    holdsFor(node.attrs, elementDeclaration(registry, node.tag)?.exhibit),
  );

/**
 * Whether the user can send a form from inside `rec` by its own submit button.
 */
export const sendsForm = (
  rec: LfElementRecord,
  registry: ComposedRegistry | RegistryObject,
): boolean => {
  const owns = (holder: LfElementRecord): boolean => {
    let cur: LfElementRecord | null = holder;
    while (cur !== null && cur !== rec) {
      if (
        cur.tag === rec.tag ||
        elementDeclaration(registry, cur.tag)?.exhibit !== undefined
      ) {
        return false;
      }
      cur = cur.holder;
    }
    return cur === rec;
  };
  return rec.sends.some(
    ([formHolder, controlHolder]) => owns(formHolder) && owns(controlHolder),
  );
};

const extractDocumentTitle = (root: HtmlDocument | HtmlDocumentFragment): string => {
  const findTitle = (nodes: ReadonlyArray<HtmlNode>): HtmlElement | undefined => {
    for (const node of nodes) {
      if (!isHtmlElement(node)) continue;
      if (node.tagName === "template") continue;
      if (node.tagName === "title" && node.namespaceURI === parse5.html.NS.HTML) {
        return node;
      }
      const nested = findTitle(node.childNodes);
      if (nested !== undefined) return nested;
    }
    return undefined;
  };
  const titleEl = findTitle(root.childNodes);
  if (titleEl === undefined) return "";
  return elementText(titleEl)
    .split(/[\t\n\f\r ]+/)
    .filter((word) => word.length > 0)
    .join(" ");
};

export type IndexHtmlRead =
  | { readonly _tag: "ok"; readonly path: string; readonly html: string }
  | { readonly _tag: "missing"; readonly path: string }
  | { readonly _tag: "not-utf8"; readonly path: string; readonly error: string };

/** Read `<pageDir>/index.html` as strict UTF-8, stripping any leading BOM. */
export const readIndexHtml = Effect.fn("html.readIndexHtml")(function* (
  pageDir: string,
): Effect.fn.Return<
  IndexHtmlRead,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const indexPath = pathService.join(pageDir, "index.html");
  const bytes = yield* fs
    .readFile(indexPath)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
  if (bytes === undefined) return { _tag: "missing", path: indexPath };
  const decoded = decodeUtf8Strict(bytes);
  if (Result.isFailure(decoded)) {
    return { _tag: "not-utf8", path: indexPath, error: decoded.failure };
  }
  return {
    _tag: "ok",
    path: indexPath,
    html: decoded.success.replace(/^\ufeff/, ""),
  };
});

/** A page's title, for a reader that needs nothing else of its document. */
export const htmlTitle = (html: string): string =>
  extractDocumentTitle(parse5.parse(html));

const TEMPLATE_CONTEXT = parse5.defaultTreeAdapter.createElement(
  "template",
  parse5.html.NS.HTML,
  [],
);

const RAWTEXT_TAGS: ReadonlySet<string> = new Set([
  "style",
  "xmp",
  "iframe",
  "noembed",
  "noframes",
]);
const RCDATA_TAGS: ReadonlySet<string> = new Set(["textarea", "title"]);

const scanWrapperStarts = (
  source: string,
): {
  readonly headLines: Array<number>;
  readonly bodyLines: Array<number>;
  readonly wrapperTags: WrapperTags;
} => {
  const headLines: Array<number> = [];
  const bodyLines: Array<number> = [];
  let html: readonly [number, number] | undefined;
  let head: readonly [number, number] | undefined;
  let body: readonly [number, number] | undefined;
  let templateDepth = 0;
  const tok = new parse5.Tokenizer(
    { sourceCodeLocationInfo: true },
    {
      onStartTag(tag) {
        if (tag.tagName === "template") {
          templateDepth += 1;
        }
        const loc = tag.location;
        if (tag.tagName === "head") {
          headLines.push(loc?.startLine ?? 1);
          if (templateDepth === 0 && head === undefined && loc != null) {
            head = [loc.startOffset, loc.endOffset];
          }
        } else if (tag.tagName === "body") {
          bodyLines.push(loc?.startLine ?? 1);
          if (templateDepth === 0 && body === undefined && loc != null) {
            body = [loc.startOffset, loc.endOffset];
          }
        } else if (
          tag.tagName === "html" &&
          templateDepth === 0 &&
          html === undefined &&
          loc != null
        ) {
          html = [loc.startOffset, loc.endOffset];
        } else if (tag.tagName === "script") {
          tok.state = parse5.TokenizerMode.SCRIPT_DATA;
        } else if (RAWTEXT_TAGS.has(tag.tagName)) {
          tok.state = parse5.TokenizerMode.RAWTEXT;
        } else if (RCDATA_TAGS.has(tag.tagName)) {
          tok.state = parse5.TokenizerMode.RCDATA;
        }
      },
      onEndTag(tag) {
        if (tag.tagName === "template" && templateDepth > 0) {
          templateDepth -= 1;
        }
      },
      onCharacter() {},
      onNullCharacter() {},
      onWhitespaceCharacter() {},
      onComment() {},
      onDoctype() {},
      onEof() {},
    },
  );
  tok.write(source, true);
  return { headLines, bodyLines, wrapperTags: { html, head, body } };
};

/**
 * The document's selected annotation presentation,
 * defaulting to `"overlay"`.
 */
export const annotationMode = (document: SourceDocument): string => {
  const findBody = (nodes: ReadonlyArray<HtmlNode>): HtmlElement | undefined => {
    for (const node of nodes) {
      if (!isHtmlElement(node)) continue;
      if (node.tagName === "body") return node;
      const nested = findBody(node.childNodes);
      if (nested !== undefined) return nested;
    }
    return undefined;
  };
  const body = findBody(document.tree.childNodes);
  return body !== undefined
    ? (elementAttrs(body)["data-annotations"] ?? "overlay")
    : "overlay";
};

/**
 * Parse one authored HTML document (or template fragment when `fragment: true`)
 * into a `SourceDocument` with exact line numbers, element/holder indexes,
 * form ownership, lazy authoring tree, scripts, stylesheets, inline styles,
 * resource references, and `<template data-sample>` child documents.
 */
export const parseSourceDocument = (
  source: string,
  options?: { readonly fragment?: boolean },
): SourceDocument => {
  const data = textEncoder.encode(source);
  const digest = sha256Digest(data);
  // parse5's own line numbers count a line twice when it ends in a bare `&`.
  const position = buildLineIndex(source);
  const positionOf = (element: HtmlElement): SourcePosition => {
    let current: HtmlNode | null = element;
    while (current !== null) {
      if (isHtmlElement(current)) {
        const loc = current.sourceCodeLocation;
        if (loc?.startTag !== undefined) {
          const p = position(loc.startTag.startOffset);
          return { line: p.row, column: p.column };
        }
        if (loc !== undefined && loc !== null) {
          const p = position(loc.startOffset);
          return { line: p.row, column: p.column };
        }
      }
      current = "parentNode" in current ? (current.parentNode ?? null) : null;
    }
    return { line: 1, column: 1 };
  };
  const selfClosingRaw: Array<{ readonly tag: string; readonly line: number }> = [];
  const onParseError = (err: {
    readonly code: string;
    readonly startLine: number;
    readonly startOffset: number;
    readonly endOffset: number;
  }) => {
    if (err.code === "non-void-html-element-start-tag-with-trailing-solidus") {
      const slice = source.slice(err.startOffset, err.endOffset);
      const match = /^<([^\s/>]+)/.exec(slice);
      selfClosingRaw.push({
        tag: match !== null ? match[1]!.toLowerCase() : "element",
        line: position(err.startOffset).row,
      });
    }
  };
  const tree: HtmlDocument | HtmlDocumentFragment = options?.fragment
    ? parse5.parseFragment(TEMPLATE_CONTEXT, source, {
        sourceCodeLocationInfo: true,
        scriptingEnabled: true,
        onParseError,
      })
    : parse5.parse(source, {
        sourceCodeLocationInfo: true,
        scriptingEnabled: true,
        onParseError,
      });

  const allIds: Array<string> = [];
  const restated = new Set<string>();
  const overruled = new Set<string>();
  const lfElements: Array<MutableLfElementRecord> = [];
  const byId = new Map<string, LfElementRecord>();
  const holders = new Map<string, LfElementRecord | null>();
  const elements = new Map<string, HtmlElement>();
  const recordByElement = new Map<HtmlElement, MutableLfElementRecord>();
  const controls: Array<HtmlElement> = [];
  const forms = new Map<string, HtmlElement>();

  const inlineScripts: Array<InlineScriptRecord> = [];
  const externalScripts: Array<ScriptRecord> = [];
  const links: Array<AttrRecord> = [];
  const styleBlocks: Array<StyleBlockRecord> = [];
  const inlineStyles: Array<InlineStyleRecord> = [];
  const resourceRefs = new Set<string>();
  const samples: Array<SampleDocumentRecord> = [];

  const readSample = (
    template: HtmlElement,
    attrs: Readonly<Record<string, string>>,
  ): void => {
    const loc = template.sourceCodeLocation;
    if (!loc?.startTag) return;
    const contentStart = loc.startTag.endOffset;
    const contentEnd = loc.endTag ? loc.endTag.startOffset : source.length;
    let bodyAttrs = "";
    for (const [name, value] of Object.entries(attrs)) {
      if (PAGE_ALLOCATIONS.has(name)) {
        bodyAttrs += ` ${name}="${escapeHtmlAttr(value)}"`;
      }
    }
    const title = escapeHtmlAttr(attrs.id ?? "Sample");
    const mainClass = escapeHtmlAttr(attrs.class || "layout-column");
    const linePad = "\n".repeat(Math.max(0, position(contentStart).row - 1));
    const sampleSource =
      '<!doctype html><html lang="en"><head>' +
      '<meta name="viewport" content="width=device-width, initial-scale=1">' +
      `<title>${title}</title></head>` +
      `<body${bodyAttrs}><main class="${mainClass}">` +
      linePad +
      source.slice(contentStart, contentEnd) +
      "</main></body></html>";
    samples.push({
      attrs,
      document: parseSourceDocument(sampleSource),
    });
  };

  const recordDirectContents = (
    record: MutableLfElementRecord,
    element: HtmlElement,
  ): void => {
    for (const child of element.childNodes) {
      if (isHtmlElement(child)) {
        record.children.push(child.tagName);
        if (isDataBodyElement(child)) {
          record.dataBodies += 1;
        } else {
          record.nonBodyChildren.push(child.tagName);
        }
      } else if (isHtmlText(child) && child.value.trim().length > 0) {
        record.text = true;
      }
    }
    const body = preBody(element);
    if (body !== undefined) {
      record.body = body;
    }
  };

  const visit = (
    element: HtmlElement,
    holder: MutableLfElementRecord | null,
    inSvg: boolean,
    ancestors: ReadonlyArray<string>,
  ): void => {
    const located = isSourceElement(element);
    const tag = element.tagName;
    const attrs = elementAttrs(element);
    const { line, column } = positionOf(element);
    const isSvg = located && tag === "svg";
    let record: MutableLfElementRecord | null = null;

    if (located) {
      const identity = attrs.id;
      if (tag.startsWith("lf-") || (identity !== undefined && identity.length > 0)) {
        if (identity !== undefined && identity.length > 0) {
          allIds.push(identity);
          holders.set(identity, holder);
          if (!elements.has(identity)) elements.set(identity, element);
          if ("restated" in attrs) {
            restated.add(identity);
          }
        }
        if (tag.startsWith("lf-")) {
          const parentNode = element.parentNode;
          record = {
            tag,
            line,
            attrs,
            parent:
              parentNode !== null && isHtmlElement(parentNode)
                ? parentNode.tagName
                : null,
            children: [],
            dataBodies: 0,
            nonBodyChildren: [],
            text: false,
            body: "",
            holder,
            sends: [],
          };
          lfElements.push(record);
          recordByElement.set(element, record);
          if (identity !== undefined && identity.length > 0) {
            holders.set(identity, record);
            byId.set(identity, record);
            if ("overruled" in attrs) {
              overruled.add(identity);
            }
          }
        }
      }

      if (tag === "button" || tag === "input") {
        controls.push(element);
      }
      if (tag === "form" && attrs.id !== undefined && attrs.id.length > 0) {
        if (!forms.has(attrs.id)) {
          forms.set(attrs.id, element);
        }
      }

      if (tag === "script") {
        const scriptRec: ScriptRecord = {
          attrs,
          parent: ancestors.at(-1) ?? null,
          patchRegion: ancestors.includes("head") ? "head" : "body",
          position: { line, column },
          line,
        };
        if (attrs.src) {
          externalScripts.push(scriptRec);
        } else {
          inlineScripts.push({ ...scriptRec, body: elementText(element) });
        }
      }
      if (tag === "link") {
        links.push({ attrs });
      }
      if (attrs.style) {
        inlineStyles.push({ line, style: attrs.style });
      }
      for (const [name, value] of Object.entries(attrs)) {
        for (const ref of attributeReferences(tag, name, value)) {
          if (ref) resourceRefs.add(ref);
        }
      }
    }

    const nextAncestors = [...ancestors, tag];
    if (inSvg || isSvg) {
      for (const child of element.childNodes) {
        if (isHtmlElement(child)) {
          visit(child, holder, true, nextAncestors);
        }
      }
      return;
    }

    if (record !== null) {
      recordDirectContents(record, element);
    }

    for (const child of element.childNodes) {
      if (isHtmlElement(child)) {
        visit(child, record ?? holder, false, nextAncestors);
      }
    }

    if (tag === "template" && "data-sample" in attrs) {
      readSample(element, attrs);
    }

    if (tag === "style") {
      styleBlocks.push({ css: elementText(element), line });
    }
  };

  for (const child of tree.childNodes) {
    if (isHtmlElement(child)) {
      visit(child, null, false, []);
    }
  }

  // Link submit buttons to their enclosing lf-* holders (`SourceDocument._sends`).
  if (lfElements.length > 0) {
    for (const control of controls) {
      const attrs = elementAttrs(control);
      const kind = (attrs.type ?? "").toLowerCase();
      const invokes = "command" in attrs || "commandfor" in attrs;
      if (
        kind === "button" ||
        kind === "reset" ||
        (control.tagName === "input" && kind !== "submit") ||
        (kind !== "submit" && invokes)
      ) {
        continue;
      }
      const around = ancestorElements(control);
      const form =
        "form" in attrs
          ? forms.get(attrs.form ?? "")
          : around.find((at) => at.tagName === "form");
      if (form === undefined) continue;
      const formAttrs = elementAttrs(form);
      const method = (attrs.formmethod ?? formAttrs.method ?? "").toLowerCase();
      if (method === "dialog") continue;
      const within = ancestorElements(form);
      if (
        [...within, ...around].some(
          (at) => at.tagName === "template" && isSourceElement(at),
        )
      ) {
        continue;
      }
      const findHolder = (
        ancestors: ReadonlyArray<HtmlElement>,
      ): MutableLfElementRecord | undefined => {
        for (const at of ancestors) {
          if (!isSourceElement(at)) continue;
          const rec = recordByElement.get(at);
          if (rec !== undefined) return rec;
        }
        return undefined;
      };
      const formHolder = findHolder(within);
      const controlHolder = findHolder(around);
      if (formHolder === undefined || controlHolder === undefined) continue;
      const controlAncestors = new Set(holderChain(controlHolder));
      let cur: LfElementRecord | null = formHolder;
      while (cur !== null) {
        if (controlAncestors.has(cur)) {
          (cur as MutableLfElementRecord).sends.push([formHolder, controlHolder]);
        }
        cur = cur.holder;
      }
    }
  }

  let cachedAuthoring: DocumentAuthoring | undefined;
  const buildAuthoring = (): DocumentAuthoring => {
    if (cachedAuthoring !== undefined) return cachedAuthoring;
    const content: Array<AuthoringNode> = [];
    const nodesOf = new Map<LfElementRecord, AuthoringElement>();
    const errors: Array<{ readonly code: "unnamed-sample"; readonly line: number }> =
      [];
    const unclosed: Array<UnclosedTagRecord> = [];
    const documentDeclarations: Array<DocumentDeclarationRecord> = [];
    const headElements: Array<HeadElementRecord> = [];
    const invokers: Array<InvokerRecord> = [];
    const authoredAllocations: Array<AuthoredAllocationRecord> = [];
    const reservedMarkers: Array<ReservedMarkersRecord> = [];
    const mediaRefs = new Set<string>();

    const { headLines, bodyLines, wrapperTags } = scanWrapperStarts(source);

    const seenUnclosedStarts = new Set<number>();
    const walkUnclosed = (node: HtmlNode): void => {
      if (isHtmlElement(node)) {
        const loc = node.sourceCodeLocation;
        if (loc?.startTag !== undefined && loc.endTag === undefined) {
          const startSrc = source
            .slice(loc.startTag.startOffset, loc.startTag.endOffset)
            .trimEnd();
          if (
            !VOID_TAGS.has(node.tagName) &&
            !OPTIONAL_END.has(node.tagName) &&
            !startSrc.endsWith("/>") &&
            !seenUnclosedStarts.has(loc.startTag.startOffset)
          ) {
            seenUnclosedStarts.add(loc.startTag.startOffset);
            unclosed.push({ tag: node.tagName, line: positionOf(node).line });
          }
        }
        for (const child of node.childNodes) walkUnclosed(child);
        if (isHtmlTemplate(node)) walkUnclosed(node.content);
      } else if ("childNodes" in node) {
        for (const child of node.childNodes) walkUnclosed(child);
      }
    };
    walkUnclosed(tree);

    const recordAuthoredElement = (
      element: HtmlElement,
      attrs: Readonly<Record<string, string>>,
      line: number,
      ancestors: ReadonlyArray<string>,
    ): void => {
      const tag = element.tagName;
      if (
        tag === "base" ||
        (tag === "meta" && "http-equiv" in attrs) ||
        (tag === "script" && scriptKind(attrs) === "importmap")
      ) {
        documentDeclarations.push({ tag, line });
      }
      if ("commandfor" in attrs) {
        invokers.push({
          tag,
          line,
          target: attrs.commandfor!,
          command: attrs.command ?? "",
        });
      }
      for (const attr of Object.keys(AUTHORED_ALLOCATIONS)) {
        if (
          Object.hasOwn(attrs, attr) &&
          !(tag === "template" && "data-sample" in attrs && PAGE_ALLOCATIONS.has(attr))
        ) {
          authoredAllocations.push({
            tag,
            id: attrs.id ?? "",
            line,
            attr,
            value: attrs[attr]!,
            attrs,
            inTemplate: tag === "template" || ancestors.includes("template"),
            content:
              tag !== "html" &&
              tag !== "body" &&
              tag !== "main" &&
              ancestors.includes("body"),
          });
        }
      }
      const markers: Array<string> = Object.keys(attrs)
        .filter((name) => name.startsWith("data-lf-"))
        .sort();
      const classMarkers = (attrs.class ?? "")
        .split(/\s+/)
        .filter((name) => name.startsWith("lf-") && !AUTHORED_CLASSES.has(name))
        .sort();
      markers.push(...classMarkers);
      if (markers.length > 0) {
        reservedMarkers.push({ tag, line, markers });
      }
      for (const [name, value] of Object.entries(attrs)) {
        for (const ref of attributeReferences(tag, name, value)) {
          if (!ref) continue;
          const resolved = localResource(ref);
          if (resolved !== null && resolved.startsWith(`/${MEDIA_DIR}/`)) {
            mediaRefs.add(resolved);
          }
        }
      }
    };

    const walkAuthoring = (
      element: HtmlElement,
      output: Array<AuthoringNode>,
      inSvg: boolean,
      ancestors: ReadonlyArray<string>,
    ): void => {
      const located = isSourceElement(element);
      const record = located ? recordByElement.get(element) : undefined;
      const attrs = record !== undefined ? record.attrs : elementAttrs(element);
      const { line } = positionOf(element);
      const svg = located && element.tagName === "svg";
      let nextOutput = output;

      if (located) {
        recordAuthoredElement(element, attrs, line, ancestors);
      }

      if (located && !inSvg) {
        if (element.tagName === "head") {
          const parent = element.parentNode;
          const direct =
            parent !== null &&
            isHtmlElement(parent) &&
            parent.tagName === "html" &&
            isSourceElement(parent);
          headElements.push({ line, direct });
        }
        const children: Array<AuthoringNode> = [];
        const node: AuthoringElement = {
          tag: element.tagName,
          attrs,
          line,
          content: children,
        };
        output.push(node);
        nextOutput = children;
        if (record !== undefined) {
          nodesOf.set(record, node);
        }
      }

      const childInSvg = inSvg || svg;
      const nextAncestors = [...ancestors, element.tagName];
      for (const child of element.childNodes) {
        if (isHtmlElement(child)) {
          walkAuthoring(child, nextOutput, childInSvg, nextAncestors);
        } else if (isHtmlText(child) && !childInSvg) {
          nextOutput.push(child.value);
        }
      }

      if (
        !childInSvg &&
        element.tagName === "template" &&
        "data-sample" in attrs &&
        !attrs.id
      ) {
        errors.push({ code: "unnamed-sample", line });
      }
    };

    for (const child of tree.childNodes) {
      if (isHtmlElement(child)) {
        walkAuthoring(child, content, false, []);
      }
    }

    cachedAuthoring = {
      content,
      nodeOf: (record) => nodesOf.get(record),
      errors,
      selfClosing: selfClosingRaw,
      unclosed,
      documentDeclarations,
      headLines,
      headElements,
      bodyLines,
      wrapperTags,
      invokers,
      authoredAllocations,
      reservedMarkers,
      mediaRefs,
    };
    return cachedAuthoring;
  };

  const deliveredSheets = (): ReadonlyArray<DeliveredSheet> => {
    const sheets: Array<DeliveredSheet> = [];
    const walkDelivered = (nodes: ReadonlyArray<HtmlNode>): void => {
      for (const node of nodes) {
        if (!isHtmlElement(node)) continue;
        const loc = node.sourceCodeLocation;
        if (loc?.startTag) {
          const line = position(loc.startOffset).row;
          const attrs = elementAttrs(node);
          if ("style" in attrs) {
            sheets.push({
              css: attrs.style!,
              sheet: `<${node.tagName} style> (line ${line})`,
              declarations: true,
            });
          }
          if (node.tagName === "style" && loc.endTag) {
            sheets.push({
              css: source.slice(loc.startTag.endOffset, loc.endTag.startOffset),
              sheet: `page <style> (line ${line})`,
              declarations: false,
            });
          }
        }
        walkDelivered(node.childNodes);
        if (isHtmlTemplate(node)) {
          walkDelivered(node.content.childNodes);
        }
      }
    };
    walkDelivered(tree.childNodes);
    return sheets;
  };

  const ids = new Set(allIds);
  const seenIds = new Set<string>();
  const dupes = new Set<string>();
  const reserved = new Set<string>();
  for (const id of allIds) {
    if (seenIds.has(id)) dupes.add(id);
    else seenIds.add(id);
    if (id.startsWith("lf-")) reserved.add(id);
  }
  const duplicateIds = [...dupes].sort();
  const reservedIds = [...reserved].sort();
  const title = extractDocumentTitle(tree);

  return {
    html: source,
    data,
    digest,
    tree,
    title,
    allIds,
    ids,
    duplicateIds,
    reservedIds,
    restated,
    overruled,
    lfElements,
    byId,
    holders,
    elements,
    get authoring(): DocumentAuthoring {
      return buildAuthoring();
    },
    inlineScripts,
    externalScripts,
    links,
    styleBlocks,
    inlineStyles,
    resourceRefs,
    samples,
    deliveredSheets,
    positionOf,
  };
};
