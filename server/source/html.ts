/**
 * Pure-JS HTML source reader built on `parse5` (`src/leaf/source/structure.py`).
 *
 * Extracts the document digest, inline and external scripts, stylesheets, inline
 * styles, resource references, `<template data-sample>` child documents, and
 * delivered stylesheet views in a single pure pass.
 */
import { Result } from "effect";
import * as parse5 from "parse5";
import type { DefaultTreeAdapterTypes } from "parse5";
import kernelRegistry from "../../browser/runtime/kernel-registry.json";
import { MEDIA_DIR, resourceReference } from "./urls";

export type HtmlElement = DefaultTreeAdapterTypes.Element;
type HtmlTemplate = DefaultTreeAdapterTypes.Template;
type HtmlTextNode = DefaultTreeAdapterTypes.TextNode;
export type HtmlNode = DefaultTreeAdapterTypes.Node;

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

export const sha256Hex = (data: Uint8Array): string =>
  new Bun.CryptoHasher("sha256").update(data).digest("hex");

export const sha256Digest = (data: Uint8Array): string => `sha256:${sha256Hex(data)}`;

const sortJsonValue = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(sortJsonValue);
  }
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortJsonValue((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
};

/**
 * Canonical compact ASCII JSON bytes with recursively sorted object keys
 * (`json.dumps(value, sort_keys=True, separators=(",", ":")).encode("utf-8")`),
 * escaping non-ASCII code units as `\uXXXX` to match Python's `ensure_ascii=True`.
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

const isHtmlTemplate = (node: HtmlElement): node is HtmlTemplate =>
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

const elementText = (element: HtmlElement): string => {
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

const isDataBodyElement = (node: HtmlNode): node is HtmlElement => {
  if (!isHtmlElement(node)) return false;
  if (node.tagName === "pre") return true;
  if (node.tagName !== "script") return false;
  const attrs = elementAttrs(node);
  return !("src" in attrs) && (attrs.type ?? "").trim().toLowerCase() === "text/plain";
};

const dataBodyText = (element: HtmlElement): string => {
  const text = elementText(element);
  return element.tagName === "script" && text.startsWith("\n") ? text.slice(1) : text;
};

export const preBody = (element: HtmlElement): string | undefined => {
  for (const child of element.childNodes) {
    if (isDataBodyElement(child)) {
      return dataBodyText(child);
    }
  }
  return undefined;
};

const relTokens = (attrs: Readonly<Record<string, string>>): ReadonlySet<string> =>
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

const srcsetUrls = (value: string): Array<string> => {
  const urls: Array<string> = [];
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
      urls.push(value.slice(start, end));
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
  return urls;
};

const localResource = (value: string): string | null => {
  const ref = resourceReference(value, "/index.html");
  return Result.isSuccess(ref) ? ref.success : null;
};

/**
 * Resource URLs carried by one HTML/SVG attribute (`structure.attribute_references`).
 */
const attributeReferences = (
  tag: string,
  name: string,
  value: string,
): ReadonlyArray<string> => {
  const normalizedTag = tag.toLowerCase();
  if (name === "srcset") {
    return normalizedTag === "img" || normalizedTag === "source"
      ? srcsetUrls(value)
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
    return [value];
  }
  if (/[\\/%]/.test(value)) {
    const resolved = localResource(value);
    if (
      resolved !== null &&
      (resolved.startsWith(`/${MEDIA_DIR}/`) ||
        (OPENS.has(`${normalizedTag}:${name}`) && resolved.startsWith("/page/")))
    ) {
      return [value];
    }
  }
  return [];
};

const escapeHtmlAttr = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

interface InlineScriptRecord {
  readonly attrs: Readonly<Record<string, string>>;
  readonly body: string;
  readonly line: number;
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

export interface SourceDocument {
  readonly data: Uint8Array;
  readonly digest: string;
  readonly inlineScripts: ReadonlyArray<InlineScriptRecord>;
  readonly externalScripts: ReadonlyArray<AttrRecord>;
  readonly links: ReadonlyArray<AttrRecord>;
  readonly styleBlocks: ReadonlyArray<StyleBlockRecord>;
  readonly inlineStyles: ReadonlyArray<InlineStyleRecord>;
  readonly resourceRefs: ReadonlySet<string>;
  readonly samples: ReadonlyArray<SampleDocumentRecord>;
  readonly deliveredSheets: () => ReadonlyArray<DeliveredSheet>;
}

const elementStartLine = (element: HtmlElement): number =>
  element.sourceCodeLocation?.startTag?.startLine ??
  element.sourceCodeLocation?.startLine ??
  1;

/**
 * Parse one authored HTML document into a `SourceDocument` with exact line
 * numbers, scripts, stylesheets, inline styles, resource references, and
 * `<template data-sample>` child documents.
 */
export const parseSourceDocument = (source: string): SourceDocument => {
  const data = textEncoder.encode(source);
  const digest = sha256Digest(data);
  const tree = parse5.parse(source, {
    sourceCodeLocationInfo: true,
    scriptingEnabled: true,
  });

  const inlineScripts: Array<InlineScriptRecord> = [];
  const externalScripts: Array<AttrRecord> = [];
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
    const linePad = "\n".repeat(Math.max(0, loc.startTag.endLine - 1));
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

  const visit = (element: HtmlElement, inSvg: boolean): void => {
    const located = element.sourceCodeLocation?.startTag !== undefined;
    const tag = element.tagName;
    const attrs = elementAttrs(element);
    const line = elementStartLine(element);
    const isSvg = located && tag === "svg";

    if (located) {
      if (tag === "script") {
        if (attrs.src) {
          externalScripts.push({ attrs });
        } else {
          inlineScripts.push({ attrs, body: elementText(element), line });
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

    if (tag === "template" && "data-sample" in attrs && !inSvg) {
      readSample(element, attrs);
    }

    for (const child of element.childNodes) {
      if (isHtmlElement(child)) {
        visit(child, inSvg || isSvg);
      }
    }

    if (!inSvg && !isSvg && tag === "style") {
      styleBlocks.push({ css: elementText(element), line });
    }
  };

  for (const child of tree.childNodes) {
    if (isHtmlElement(child)) {
      visit(child, false);
    }
  }

  const deliveredSheets = (): ReadonlyArray<DeliveredSheet> => {
    const sheets: Array<DeliveredSheet> = [];
    const walkDelivered = (nodes: ReadonlyArray<HtmlNode>): void => {
      for (const node of nodes) {
        if (!isHtmlElement(node)) continue;
        const loc = node.sourceCodeLocation;
        if (loc?.startTag) {
          const line = loc.startTag.startLine;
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

  return {
    data,
    digest,
    inlineScripts,
    externalScripts,
    links,
    styleBlocks,
    inlineStyles,
    resourceRefs,
    samples,
    deliveredSheets,
  };
};
