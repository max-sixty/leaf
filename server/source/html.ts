/**
 * Pure-JS HTML source reader built on `parse5` (`src/leaf/source/structure.py`).
 *
 * Extracts the document digest, title, `lf-*` element index, holder chains,
 * form-submission ownership (`sendsForm`), exhibit checks (`shownIn`, `quotedIn`),
 * lazy `authoring` content tree, inline/external scripts, stylesheets, inline
 * styles, resource references, `<template data-sample>` child documents, and
 * delivered stylesheet views.
 */
import { Predicate, Result } from "effect";
import * as parse5 from "parse5";
import type { DefaultTreeAdapterTypes } from "parse5";
import kernelRegistry from "../../browser/runtime/kernel-registry.json";
import { exhibits, type RegistryObject } from "./registry";
import { MEDIA_DIR, resourceReference } from "./urls";

export type HtmlElement = DefaultTreeAdapterTypes.Element;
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

export const HEADINGS: ReadonlySet<string> = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
]);

export const SECTION_TAGS: ReadonlySet<string> = new Set(["section", "article"]);

const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";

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

const isDataBodyElement = (node: HtmlElement): boolean => {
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
    if (isHtmlElement(child) && isDataBodyElement(child)) {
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
  readonly column: number;
  readonly content: ReadonlyArray<AuthoringNode>;
  readonly markup?: string;
}

export type AuthoringNode = AuthoringElement | string;

interface DocumentAuthoring {
  readonly content: ReadonlyArray<AuthoringNode>;
  readonly nodeOf: (record: LfElementRecord) => AuthoringElement | undefined;
}

export interface SourceDocument {
  readonly html: string;
  readonly data: Uint8Array;
  readonly digest: string;
  readonly tree: HtmlDocument | HtmlDocumentFragment;
  readonly title: string;
  readonly allIds: ReadonlyArray<string>;
  readonly ids: ReadonlySet<string>;
  readonly restated: ReadonlySet<string>;
  readonly overruled: ReadonlySet<string>;
  readonly lfElements: ReadonlyArray<LfElementRecord>;
  readonly byId: Readonly<Record<string, LfElementRecord>>;
  readonly holders: Readonly<Record<string, LfElementRecord | null>>;
  readonly authoring: DocumentAuthoring;
  readonly inlineScripts: ReadonlyArray<InlineScriptRecord>;
  readonly externalScripts: ReadonlyArray<AttrRecord>;
  readonly links: ReadonlyArray<AttrRecord>;
  readonly styleBlocks: ReadonlyArray<StyleBlockRecord>;
  readonly inlineStyles: ReadonlyArray<InlineStyleRecord>;
  readonly resourceRefs: ReadonlySet<string>;
  readonly samples: ReadonlyArray<SampleDocumentRecord>;
  readonly deliveredSheets: () => ReadonlyArray<DeliveredSheet>;
}

const elementPosition = (element: HtmlElement): readonly [number, number] => {
  let current: HtmlNode | null = element;
  while (current !== null) {
    if (isHtmlElement(current)) {
      const loc = current.sourceCodeLocation;
      if (loc?.startTag !== undefined) {
        return [loc.startTag.startLine, loc.startTag.startCol];
      }
      if (loc !== undefined && loc !== null) {
        return [loc.startLine, loc.startCol];
      }
    }
    current = "parentNode" in current ? (current.parentNode ?? null) : null;
  }
  return [1, 1];
};

const isSourceElement = (element: HtmlElement): boolean =>
  element.sourceCodeLocation?.startTag !== undefined;

const ancestorElements = (element: HtmlElement): Array<HtmlElement> => {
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

/** The `lf-*` elements standing around `rec`, innermost first (`structure.enclosing_widgets`). */
export const enclosingWidgets = (
  rec: LfElementRecord,
): ReadonlyArray<LfElementRecord> => holderChain(rec.holder);

/**
 * Inside an element whose tag declares `exhibit`, a widget is shown rather than
 * asked, whether or not the condition holds (`structure.shown_in`).
 */
export const shownIn = (rec: LfElementRecord, registry: RegistryObject): boolean =>
  enclosingWidgets(rec).some((node) => {
    const entry = registry[node.tag];
    return Predicate.isObject(entry) && Boolean(entry["exhibit"]);
  });

/**
 * Inside an element whose `exhibit` declaration holds for its attributes, a
 * widget is quoted (`structure.quoted_in`).
 */
export const quotedIn = (rec: LfElementRecord, registry: RegistryObject): boolean =>
  enclosingWidgets(rec).some((node) => {
    const entry = registry[node.tag];
    return exhibits(
      node.attrs,
      Predicate.isObject(entry) ? (entry as RegistryObject) : undefined,
    );
  });

/**
 * Whether the user can send a form from inside `rec` by its own submit button
 * (`structure.sends_form`).
 */
export const sendsForm = (rec: LfElementRecord, registry: RegistryObject): boolean => {
  const owns = (holder: LfElementRecord): boolean => {
    let cur: LfElementRecord | null = holder;
    while (cur !== null && cur !== rec) {
      const entry = registry[cur.tag];
      if (
        cur.tag === rec.tag ||
        (Predicate.isObject(entry) && Boolean(entry["exhibit"]))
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
      if (node.tagName === "title" && node.namespaceURI === HTML_NAMESPACE) {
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

const TEMPLATE_CONTEXT = parse5.defaultTreeAdapter.createElement(
  "template",
  HTML_NAMESPACE as unknown as parse5.html.NS,
  [],
);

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
  const tree: HtmlDocument | HtmlDocumentFragment = options?.fragment
    ? parse5.parseFragment(TEMPLATE_CONTEXT, source, {
        sourceCodeLocationInfo: true,
        scriptingEnabled: true,
      })
    : parse5.parse(source, {
        sourceCodeLocationInfo: true,
        scriptingEnabled: true,
      });

  const allIds: Array<string> = [];
  const restated = new Set<string>();
  const overruled = new Set<string>();
  const lfElements: Array<MutableLfElementRecord> = [];
  const byId: Record<string, LfElementRecord> = {};
  const holders: Record<string, LfElementRecord | null> = {};
  const recordByElement = new Map<HtmlElement, MutableLfElementRecord>();
  const controls: Array<HtmlElement> = [];
  const forms = new Map<string, HtmlElement>();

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
  ): void => {
    const located = isSourceElement(element);
    const tag = element.tagName;
    const attrs = elementAttrs(element);
    const [line] = elementPosition(element);
    const isSvg = located && tag === "svg";
    let record: MutableLfElementRecord | null = null;

    if (located) {
      const identity = attrs.id;
      if (tag.startsWith("lf-") || (identity !== undefined && identity.length > 0)) {
        if (identity !== undefined && identity.length > 0) {
          allIds.push(identity);
          holders[identity] = holder;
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
            holders[identity] = record;
            byId[identity] = record;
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

    if (inSvg || isSvg) {
      for (const child of element.childNodes) {
        if (isHtmlElement(child)) {
          visit(child, holder, true);
        }
      }
      return;
    }

    if (record !== null) {
      recordDirectContents(record, element);
    }

    for (const child of element.childNodes) {
      if (isHtmlElement(child)) {
        visit(child, record ?? holder, false);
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
      visit(child, null, false);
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

    const walkAuthoring = (
      element: HtmlElement,
      output: Array<AuthoringNode>,
      inSvg: boolean,
    ): void => {
      const located = isSourceElement(element);
      const record = located ? recordByElement.get(element) : undefined;
      const attrs = record !== undefined ? record.attrs : elementAttrs(element);
      const [line, column] = elementPosition(element);
      const svg = located && element.tagName === "svg";
      let nextOutput = output;

      if (located && !inSvg) {
        const children: Array<AuthoringNode> = [];
        const loc = element.sourceCodeLocation!;
        const node: AuthoringElement = svg
          ? {
              tag: element.tagName,
              attrs,
              line,
              column,
              content: children,
              markup: source.slice(
                loc.startTag!.startOffset,
                (loc.endTag ?? loc.startTag!).endOffset,
              ),
            }
          : {
              tag: element.tagName,
              attrs,
              line,
              column,
              content: children,
            };
        output.push(node);
        nextOutput = children;
        if (record !== undefined) {
          nodesOf.set(record, node);
        }
      }

      const childInSvg = inSvg || svg;
      for (const child of element.childNodes) {
        if (isHtmlElement(child)) {
          walkAuthoring(child, nextOutput, childInSvg);
        } else if (isHtmlText(child) && !childInSvg) {
          nextOutput.push(child.value);
        }
      }
    };

    for (const child of tree.childNodes) {
      if (isHtmlElement(child)) {
        walkAuthoring(child, content, false);
      }
    }

    cachedAuthoring = {
      content,
      nodeOf: (record) => nodesOf.get(record),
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

  const ids = new Set(allIds);
  const title = extractDocumentTitle(tree);

  return {
    html: source,
    data,
    digest,
    tree,
    title,
    allIds,
    ids,
    restated,
    overruled,
    lfElements,
    byId,
    holders,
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
  };
};
