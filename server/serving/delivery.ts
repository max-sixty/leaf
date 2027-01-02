/**
 * Pure document composition, URL rebasing, CSS/JS re-addressing, and layer
 * sheet packaging.
 *
 * Reuses the canonical HTML, CSS, JS, and URL parsers in `server/source/` with
 * zero `node:*` imports and a single HTML parse per document. Shared by live
 * serving, preview serving, and offline/static export (`server/pages/exporting.ts`).
 */
import { Predicate, Result } from "effect";
import { BOUND_FILE_RE } from "../../browser/runtime/shared/bound-file";
import { bodyIsData } from "../../browser/runtime/shared/declared-fact";
import { layoutNames } from "../../browser/runtime/shared/layout-names";
import { isExecutableScript } from "../../browser/runtime/shared/script-kind";
import { documentEntries, FIRST_PAINT } from "../platform/document-entries";
import { extractCssUrlSpans } from "../source/css";
import {
  OPENS,
  attributeReferenceSpans,
  dataBodyText,
  elementAttrs,
  escapeHtml,
  type HtmlElement,
  type HtmlNode,
  isHtmlElement,
  isHtmlTemplate,
  isPlainTextScriptAttrs,
  relTokens,
  type SourceDocument,
} from "../source/html";
import { DOCUMENT_LAYER_ORDER } from "../source/layer-sheets";
import {
  MODULES,
  type RegistryObject,
  elementDeclaration,
  upgraded,
} from "../source/registry";
import { LATEST_DIR } from "../source/page-paths";
import { extractJsImportSpans } from "../source/scripts";
import {
  decodeUtf8Strict,
  MEDIA_DIR,
  posixNormPath,
  quotePath,
  safeUnquote,
} from "../source/urls";
import {
  INITIAL_STATE_OPEN,
  SOURCE_TEMPLATE_CLOSE,
  SOURCE_TEMPLATE_OPEN,
  jsonScript,
} from "./document-markers";
import {
  BROWSER_DIRS,
  type ExecutingArtifact,
  LAYER_TOP_FILES,
  RENDER_PROBES_DIR,
  type ServingResource,
} from "./runtime";

export type Address = (pathWithSuffix: string) => string | undefined;

const textEncoder = new TextEncoder();

const PAGE_PATH_RE = new RegExp(
  `^/(?:(?:page|${MEDIA_DIR}|${BROWSER_DIRS.join("|")})/.+|${LAYER_TOP_FILES.map(RegExp.escape).join("|")})$`,
);

type TextEdit = readonly [start: number, end: number, replacement: string];

export const spliceText = (source: string, edits: ReadonlyArray<TextEdit>): string => {
  if (edits.length === 0) return source;
  const ordered = [...edits].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const pieces: Array<string> = [];
  let cursor = 0;
  for (const [start, end, replacement] of ordered) {
    pieces.push(source.slice(cursor, start), replacement);
    cursor = end;
  }
  pieces.push(source.slice(cursor));
  return pieces.join("");
};

const pagePath = (
  reference: string,
  base: string,
): readonly [path: string, suffix: string] | null => {
  if (!reference) return null;
  const trimmed = reference.trim();
  const scheme = trimmed.toLowerCase().startsWith("http:") ? "http" : "https";
  const origin = `${scheme}://page.invalid`;
  const url = URL.parse(reference, origin + quotePath(base));
  if (
    url === null ||
    url.protocol === "data:" ||
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.origin !== origin ||
    trimmed.startsWith("#")
  ) {
    return null;
  }
  const decoded = safeUnquote(url.pathname);
  if (decoded.includes("\0")) return null;
  const resolved = posixNormPath(decoded);
  if (
    resolved.startsWith("//") ||
    !resolved.startsWith("/") ||
    !(PAGE_PATH_RE.test(resolved) || BOUND_FILE_RE.test(resolved))
  ) {
    return null;
  }
  return [resolved, (url.search || "") + (url.hash || "")];
};

const rebaseReference = (
  reference: string,
  base: string,
  address: Address,
): string | undefined => {
  const located = pagePath(reference, base);
  if (located === null) return reference;
  return address(quotePath(located[0]) + located[1]);
};

const formatAttributes = (
  attributes: Readonly<Record<string, string | true | undefined | null>>,
): string => {
  let out = "";
  for (const [name, value] of Object.entries(attributes)) {
    if (value === undefined || value === null) continue;
    out += value === true ? ` ${name}` : ` ${name}="${escapeHtml(value, true)}"`;
  }
  return out;
};

const rawText = (tag: string, text: string): string =>
  text.replace(new RegExp(`</${tag}`, "gi"), `<\\/${tag}`);

export const runtimeElement = (
  tag: string,
  attributes: Readonly<Record<string, string | true | undefined | null>>,
  body = "",
): string => {
  const opening = `<${tag}${formatAttributes({ ...attributes, "data-lf-runtime": true })}>`;
  if (tag === "meta" || tag === "link") return opening;
  return `${opening}${rawText(tag, body)}</${tag}>`;
};

export const runtimeSettings = (
  code: string,
  options: {
    readonly layer?: string | undefined;
    readonly pageRoot?: string | undefined;
    readonly entry?: string | undefined;
    readonly probe?: string | undefined;
    readonly declared?: Readonly<Record<string, string | undefined | null>> | undefined;
  } = {},
): string =>
  runtimeElement(
    "script",
    {
      ...(options.declared ?? {}),
      "data-lf-layer": options.layer,
      "data-lf-page-root": options.pageRoot,
      "data-lf-entry": options.entry,
      "data-lf-probe": options.probe,
    },
    code,
  );

export const deliveryAddress = (
  pageRoot: string,
  assetRoot: string,
  marks: Readonly<Record<string, string>> = {},
): ((pathWithSuffix: string) => string) => {
  const cleanPageRoot = pageRoot.replace(/\/+$/, "");
  const cleanAssetRoot = assetRoot.replace(/\/+$/, "");
  return (pathWithSuffix: string): string => {
    const hashAt = pathWithSuffix.indexOf("#");
    const withoutHash = hashAt >= 0 ? pathWithSuffix.slice(0, hashAt) : pathWithSuffix;
    const fragment = hashAt >= 0 ? pathWithSuffix.slice(hashAt + 1) : "";
    const queryAt = withoutHash.indexOf("?");
    const rawPath = queryAt >= 0 ? withoutHash.slice(0, queryAt) : withoutHash;
    const rawQuery = queryAt >= 0 ? withoutHash.slice(queryAt + 1) : "";

    const ofPage = rawPath.startsWith(`/${MEDIA_DIR}/`) || BOUND_FILE_RE.test(rawPath);
    const root = ofPage ? cleanPageRoot : cleanAssetRoot;
    const decodedFile = safeUnquote(rawPath);
    const mark = marks[decodedFile];
    const queryParts = [rawQuery, mark].filter(
      (part): part is string => typeof part === "string" && part.length > 0,
    );
    const suffix =
      (queryParts.length > 0 ? `?${queryParts.join("&")}` : "") +
      (fragment ? `#${fragment}` : "");
    return root + quotePath(decodedFile) + suffix;
  };
};

const layerImportMap = (
  assetRoot: string,
): { readonly imports: Readonly<Record<string, string>> } => {
  const cleanRoot = assetRoot.replace(/\/+$/, "");
  const imports: Record<string, string> = {};
  for (const dir of [...BROWSER_DIRS, RENDER_PROBES_DIR]) {
    imports[`/${dir}/`] = `${cleanRoot}/${dir}/`;
  }
  return { imports };
};

// --- CSS & JS rebasing over canonical server/source spans ---

const serializeCssString = (value: string): string => {
  let out = '"';
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!;
    const code = value.charCodeAt(i);
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (code === 0) out += "\ufffd";
    else if (code <= 0x1f || code === 0x7f) out += `\\${code.toString(16)} `;
    else out += ch;
  }
  return `${out}"`;
};

export const rebaseCss = (
  css: string,
  base: string,
  address: Address,
  declarations = false,
  spans = extractCssUrlSpans(css, declarations),
): string => {
  if (spans.length === 0) return css;
  const omitted = new Map<string, readonly [number, number]>();
  const replacements: Array<{
    readonly start: number;
    readonly end: number;
    readonly text: string;
    readonly omitKey?: string | undefined;
  }> = [];
  for (const span of spans) {
    const target = rebaseReference(span.value, base, address);
    const omitKey =
      span.omitSpan !== undefined
        ? `${span.omitSpan[0]}:${span.omitSpan[1]}`
        : undefined;
    if (target === undefined) {
      if (span.omitSpan !== undefined && omitKey !== undefined) {
        omitted.set(omitKey, span.omitSpan);
      }
      continue;
    }
    if (target !== span.value) {
      const quoted = serializeCssString(target);
      replacements.push({
        start: span.start,
        end: span.end + 1,
        text: span.isUrlToken ? `url(${quoted})` : quoted,
        omitKey,
      });
    }
  }
  const edits: Array<TextEdit> = [];
  for (const [start, end] of omitted.values()) {
    edits.push([start, end + 1, ""]);
  }
  for (const repl of replacements) {
    if (repl.omitKey !== undefined && omitted.has(repl.omitKey)) continue;
    edits.push([repl.start, repl.end, repl.text]);
  }
  return spliceText(css, edits);
};

const sheetSpans = new WeakMap<Uint8Array, ReturnType<typeof extractCssUrlSpans>>();

/** Rebase a served stylesheet, whose URLs are found once for as long as it is held. */
const rebaseSheet = (
  { data }: ServingResource,
  base: string,
  address: Address,
): string | undefined => {
  const css = Result.getOrUndefined(decodeUtf8Strict(data));
  if (css === undefined) return undefined;
  let spans = sheetSpans.get(data);
  if (spans === undefined) {
    spans = extractCssUrlSpans(css);
    sheetSpans.set(data, spans);
  }
  return rebaseCss(css, base, address, false, spans);
};

const rebaseModule = (data: Uint8Array, base: string, address: Address): Uint8Array => {
  const decoded = decodeUtf8Strict(data);
  if (Result.isFailure(decoded)) return data;
  const source = decoded.success;
  const edits: Array<TextEdit> = [];
  for (const [start, end] of extractJsImportSpans(source)) {
    const rawSpecifier = source.slice(start + 1, end - 1);
    if (
      !rawSpecifier.startsWith("/") &&
      !rawSpecifier.startsWith("./") &&
      !rawSpecifier.startsWith("../")
    ) {
      continue;
    }
    const target = rebaseReference(rawSpecifier, base, address);
    if (target !== undefined && target !== rawSpecifier) {
      edits.push([start, end, JSON.stringify(target)]);
    }
  }
  return edits.length === 0 ? data : textEncoder.encode(spliceText(source, edits));
};

// --- The page Layouts repeated on the root for its first paint ---

const shownElementChildren = (parent: HtmlElement): ReadonlyArray<HtmlElement> =>
  parent.childNodes.filter(
    (child): child is HtmlElement =>
      isHtmlElement(child) && !("hidden" in elementAttrs(child)),
  );

const elementLayoutNames = (element: HtmlElement): ReadonlyArray<string> =>
  layoutNames(elementAttrs(element).class);

/** The Layouts of `main`, or of its children and what a `views` holder shows one at a time. */
const computePageLayout = (
  body: HtmlElement | undefined,
  registry: RegistryObject,
): string | undefined => {
  if (body === undefined) return undefined;
  const main = body.childNodes.find(
    (child): child is HtmlElement => isHtmlElement(child) && child.tagName === "main",
  );
  if (main === undefined) return undefined;

  let boxes: Array<HtmlElement>;
  if (elementLayoutNames(main).length > 0) {
    boxes = [main];
  } else {
    boxes = shownElementChildren(main).filter(
      (child) => elementLayoutNames(child).length > 0,
    );
    for (const holder of shownElementChildren(main)) {
      const entry = registry[holder.tagName];
      if (!Predicate.isObject(entry) || !Predicate.isObject(entry["views"])) continue;
      for (const view of shownElementChildren(holder)) {
        for (const box of shownElementChildren(view)) {
          if (elementLayoutNames(box).length > 0) boxes.push(box);
        }
      }
    }
  }

  const names: Array<string> = [];
  for (const box of boxes) {
    for (const name of elementLayoutNames(box)) {
      if (!names.includes(name)) names.push(name);
    }
  }
  return names.length > 0 ? names.join(" ") : undefined;
};

// --- Single-pass HTML rebase & composition ---

const rewriteAttributeReferences = (
  tag: string,
  name: string,
  value: string,
  rebase: (ref: string) => string | undefined,
): string | undefined => {
  const spans = attributeReferenceSpans(tag, name, value);
  // A link to a bound file (`/files/ID`) names nothing that a revision captures, so the
  // references a capture follows leave it out.
  if (spans.length === 0)
    return OPENS.has(`${tag}:${name}`) && BOUND_FILE_RE.test(value)
      ? rebase(value)
      : value;
  const edits: Array<TextEdit> = [];
  for (const [start, end] of spans) {
    const original = value.slice(start, end);
    const replacement = rebase(original);
    if (replacement === undefined) return undefined;
    if (replacement !== original) edits.push([start, end, replacement]);
  }
  return spliceText(value, edits);
};

interface DocumentScan {
  readonly edits: Array<TextEdit>;
  readonly movedHeadScripts: Array<readonly [start: number, end: number]>;
  readonly htmlTag: readonly [number, number] | undefined;
  readonly headTag: readonly [number, number] | undefined;
  readonly bodyTag: readonly [number, number] | undefined;
  readonly bodyElement: HtmlElement | undefined;
  readonly bodyTags: ReadonlySet<string>;
  readonly annotationMode: string;
  readonly hasViewportMeta: boolean;
}

// A link leaves for a tab of its own, which the user may reload, bookmark or come back to
// after the page's next revision. What the page itself loads has to match the revision
// that names it.
const LINKS: ReadonlySet<string> = new Set(["a", "area"]);

const scanDocument = (
  doc: SourceDocument,
  address: Address,
  linkAddress: Address,
  registry: RegistryObject | undefined,
  inlineStylesheet?: ((path: string) => string | undefined) | undefined,
  hasRuntime = true,
): DocumentScan => {
  const source = doc.html;
  const edits: Array<TextEdit> = [];
  const movedHeadScripts: Array<readonly [start: number, end: number]> = [];
  const bodyTags = new Set<string>();
  // Prefer raw tokenizer start-tag offsets so stray text or flow elements in
  // `<head>` (which cause parse5 to imply `<body>` early) still find the
  // explicit `<html>`, `<head>`, and `<body>` tags the author wrote.
  let htmlTag: readonly [number, number] | undefined = doc.authoring.wrapperTags.html;
  let headTag: readonly [number, number] | undefined = doc.authoring.wrapperTags.head;
  let bodyTag: readonly [number, number] | undefined = doc.authoring.wrapperTags.body;
  let bodyElement: HtmlElement | undefined;
  let mode = "overlay";
  let hasViewportMeta = false;

  const rebase = (reference: string): string | undefined =>
    rebaseReference(reference, "/index.html", address);
  const rebaseLink = (reference: string): string | undefined =>
    rebaseReference(reference, "/index.html", linkAddress);

  const walk = (
    nodes: ReadonlyArray<HtmlNode>,
    parentTag: string | undefined,
    inHead: boolean,
    inBody: boolean,
    inTemplate: boolean,
    inHtml: boolean,
  ): void => {
    for (const node of nodes) {
      if (!isHtmlElement(node)) continue;
      const loc = node.sourceCodeLocation;
      const tag = node.tagName;
      const attrs = elementAttrs(node);
      const nextInHead = inHead || tag === "head";
      const nextInBody = inBody || tag === "body";
      const nextInHtml = inHtml || tag === "html";
      const nextInTemplate = inTemplate || tag === "template";

      if (tag === "body" && bodyElement === undefined) {
        bodyElement = node;
        mode = attrs["data-annotations"] ?? "overlay";
      } else if (inBody && !inTemplate) {
        bodyTags.add(tag);
      }
      if (tag === "meta" && (attrs.name ?? "").toLowerCase() === "viewport") {
        hasViewportMeta = true;
      }

      if (loc?.startTag !== undefined) {
        if (tag === "html" && htmlTag === undefined) {
          htmlTag = [loc.startTag.startOffset, loc.startTag.endOffset];
        } else if (tag === "head" && headTag === undefined) {
          headTag = [loc.startTag.startOffset, loc.startTag.endOffset];
        } else if (tag === "body" && bodyTag === undefined) {
          bodyTag = [loc.startTag.startOffset, loc.startTag.endOffset];
        }

        if (
          tag === "script" &&
          registry !== undefined &&
          loc.endTag !== undefined &&
          isPlainTextScriptAttrs(attrs) &&
          parentTag !== undefined &&
          bodyIsData(elementDeclaration(registry, parentTag)) &&
          !inTemplate &&
          inHtml
        ) {
          const text = escapeHtml(dataBodyText(node), false);
          edits.push([
            loc.startTag.startOffset,
            loc.endTag.endOffset,
            `<pre>\n${text}</pre>`,
          ]);
          continue;
        }

        if (tag === "script" && !hasRuntime) {
          edits.push([
            loc.startTag.startOffset,
            (loc.endTag ?? loc.startTag).endOffset,
            "",
          ]);
          continue;
        }

        if (
          tag === "link" &&
          relTokens(attrs).has("stylesheet") &&
          inlineStylesheet !== undefined
        ) {
          const located = pagePath(attrs.href ?? "", "/index.html");
          if (located !== null) {
            const inlined = inlineStylesheet(located[0]);
            if (inlined !== undefined) {
              const styleAttrs: Record<string, string | undefined> = {};
              for (const [attrName, attrVal] of Object.entries(attrs)) {
                if (
                  attrName !== "rel" &&
                  attrName !== "href" &&
                  attrName !== "crossorigin" &&
                  attrName !== "integrity"
                ) {
                  styleAttrs[attrName] = attrVal;
                }
              }
              edits.push([
                loc.startTag.startOffset,
                (loc.endTag ?? loc.startTag).endOffset,
                `<style${formatAttributes(styleAttrs)}>${rawText("style", inlined)}</style>`,
              ]);
              continue;
            }
          }
        }

        if (
          tag === "link" &&
          relTokens(attrs).has("stylesheet") &&
          !("crossorigin" in attrs) &&
          pagePath(attrs.href ?? "", "/index.html") !== null
        ) {
          const at = loc.startTag.startOffset + 1 + tag.length;
          edits.push([at, at, ' crossorigin="anonymous"']);
        }

        if (
          tag === "source" &&
          (["src", "srcset"] as const).some(
            (attrName) =>
              attrName in attrs &&
              rewriteAttributeReferences(tag, attrName, attrs[attrName]!, rebase) ===
                undefined,
          )
        ) {
          edits.push([loc.startTag.startOffset, loc.startTag.endOffset, ""]);
          continue;
        }

        const attrLocs = loc.attrs ?? {};
        for (const [name, value] of Object.entries(attrs)) {
          let delivered: string | undefined;
          if (name === "style") {
            delivered = rebaseCss(value, "/index.html", address, true);
          } else if (tag === "script" && name === "src") {
            delivered = rebase(value);
          } else if (tag === "template" && name === "shadowrootmode") {
            const lower = value.toLowerCase();
            delivered = lower === "open" || lower === "closed" ? "open" : value;
          } else {
            const target = LINKS.has(tag) ? rebaseLink : rebase;
            delivered = rewriteAttributeReferences(tag, name, value, target);
          }
          if (delivered !== value) {
            const attrSpan = attrLocs[name.toLowerCase()] ?? attrLocs[name];
            if (attrSpan !== undefined) {
              edits.push([
                attrSpan.startOffset,
                attrSpan.endOffset,
                delivered !== undefined
                  ? `${name}="${escapeHtml(delivered, true)}"`
                  : "",
              ]);
            }
          }
        }

        if ((tag === "script" || tag === "style") && loc.endTag !== undefined) {
          const start = loc.startTag.endOffset;
          const end = loc.endTag.startOffset;
          const body = source.slice(start, end);
          let delivered: string | undefined;
          if (tag === "style") {
            delivered = rebaseCss(body, "/index.html", address, false);
          } else if (isExecutableScript(attrs) && !attrs.src) {
            const decoded = decodeUtf8Strict(
              rebaseModule(textEncoder.encode(body), "/index.html", address),
            );
            if (Result.isSuccess(decoded)) delivered = decoded.success;
          }
          if (delivered !== undefined && delivered !== body) {
            edits.push([start, end, delivered]);
          }
        }

        if (
          hasRuntime &&
          tag === "script" &&
          inHead &&
          !inTemplate &&
          isExecutableScript(attrs)
        ) {
          movedHeadScripts.push([
            loc.startTag.startOffset,
            (loc.endTag ?? loc.startTag).endOffset,
          ]);
        }
      }

      walk(node.childNodes, tag, nextInHead, nextInBody, nextInTemplate, nextInHtml);
      if (isHtmlTemplate(node)) {
        walk(node.content.childNodes, tag, nextInHead, nextInBody, true, nextInHtml);
      }
    }
  };

  walk(doc.tree.childNodes, undefined, false, false, false, false);
  return {
    edits,
    movedHeadScripts,
    htmlTag,
    headTag,
    bodyTag,
    bodyElement,
    bodyTags,
    annotationMode: mode,
    hasViewportMeta,
  };
};

const staticImportPaths = new WeakMap<Uint8Array, ReadonlyArray<string>>();
const jsScanner = new Bun.Transpiler({ loader: "js" });

/** Static JS imports of a served module, resolved against its logical path and cached
 *  for as long as the resource bytes are held. */
const staticModuleImports = (
  { data, mime }: ServingResource,
  base: string,
): ReadonlyArray<string> => {
  if (mime !== "application/javascript") return [];
  let cached = staticImportPaths.get(data);
  if (cached === undefined) {
    const out: Array<string> = [];
    try {
      for (const imp of jsScanner.scanImports(data)) {
        if (imp.kind !== "import-statement") continue;
        const raw = imp.path;
        if (!raw.startsWith("/") && !raw.startsWith("./") && !raw.startsWith("../")) {
          continue;
        }
        const located = pagePath(raw, base);
        if (located !== null) out.push(located[0]);
      }
    } catch {
      // Unparsable JS gets no preload hints; the browser reports its syntax error.
    }
    cached = out;
    staticImportPaths.set(data, cached);
  }
  return cached;
};

/** What boot reads before it draws, for prepaint.js to fetch: each file's kind and address.
 *  A document Leaf reloads carries the files' own text instead. The browser would paint an
 *  empty page while boot waited for them (`entryModule`). */
const deliveryPreloadUrls = (
  resources: ReadonlyMap<string, ServingResource>,
  address: Address,
  mode: string,
  registry: boolean,
  reloads: boolean,
): string => {
  const textDecoder = new TextDecoder();
  const entries: Array<readonly [kind: string, href: string, text?: string]> = [];
  const add = (kind: string, logicalPath: string) => {
    const resource = resources.get(logicalPath);
    if (resource === undefined || resource.data.byteLength === 0) return;
    const href = address(logicalPath);
    if (href === undefined) return;
    entries.push(
      reloads ? [kind, href, textDecoder.decode(resource.data)] : [kind, href],
    );
  };
  add("chrome", "/runtime/chrome.css");
  add("chrome", "/chrome.css");
  add("marks", "/runtime/marks.css");
  if (mode === "overlay") {
    add("annotations", "/runtime/annotations/annotation-overlay/annotation-chrome.css");
  }
  if (registry) add("registry", "/registry.json");
  return runtimeElement(
    "script",
    { type: "application/json", "data-lf-preload-urls": true },
    jsonScript(entries),
  );
};

/** The document's entry, which hands boot what draws the page's annotations, if Leaf does.
 *  Where Leaf reloads a page (browser/runtime/transport/server-client.ts, `reloadDocument`),
 *  the browser keeps the old page on screen until the entry has run. Whatever boot then
 *  waits for lets the browser paint an empty page, so the entry imports the overlay itself,
 *  and the document carries the registry and stylesheets (`deliveryPreloadUrls`). */
const entryModule = (address: Address, mode: string, reloads: boolean): string => {
  const [leaf, overlay] = documentEntries(mode).map((path) =>
    JSON.stringify(address(`/${path}`)),
  );
  return runtimeElement(
    "script",
    { type: "module", blocking: reloads ? "render" : undefined },
    `import { boot } from ${leaf};\n` +
      (overlay === undefined
        ? "boot(null);"
        : `import * as overlay from ${overlay};\nboot(overlay);`),
  );
};

const deliveryModulePreloads = (
  resources: ReadonlyMap<string, ServingResource>,
  registry: RegistryObject,
  bodyTags: ReadonlySet<string>,
  address: Address,
  mode: string,
): string => {
  const logical = new Set<string>();
  const follow = (queue: Array<string>) => {
    while (queue.length > 0) {
      const path = queue.shift()!;
      if (logical.has(path) || path.startsWith("/widgets/")) continue;
      const resource = resources.get(path);
      if (resource?.mime !== "application/javascript") continue;
      logical.add(path);
      for (const next of staticModuleImports(resource, path)) {
        if (!logical.has(next)) queue.push(next);
      }
    }
  };
  // What shows the page's words comes ahead of what draws the page.
  follow([`/${FIRST_PAINT}`]);
  const first = new Set(logical);
  follow(documentEntries(mode).map((path) => `/${path}`));
  const modules = registry[MODULES] as Readonly<Record<string, string>>;
  for (const tag of bodyTags) {
    if (upgraded(registry, tag)) logical.add(`/${modules[tag]}`);
  }
  let out = "";
  for (const path of logical) {
    const href = address(path);
    if (href !== undefined) {
      out += runtimeElement("link", {
        rel: "modulepreload",
        href,
        fetchpriority: first.has(path) ? "high" : "low",
      });
    }
  }
  return out;
};

export interface Delivery {
  readonly address: Address;
  /** What a link to one of the page's files names, where that isn't `address`. */
  readonly linkAddress?: Address | undefined;
  readonly importMap?:
    | { readonly imports: Readonly<Record<string, string>> }
    | undefined;
  /** Runtime settings script; omit for script-free fallback documents. */
  readonly runtime?: string | undefined;
  readonly head?: string | undefined;
  readonly answer?:
    | {
        readonly status: number;
        readonly headers: Readonly<Record<string, string>>;
        readonly body: unknown;
      }
    | undefined;
  readonly pageRoot?: string | undefined;
  readonly reloads?: boolean | undefined;
  readonly htmlAttributes?: Readonly<Record<string, string>> | undefined;
  readonly inlineStylesheet?: ((path: string) => string | undefined) | undefined;
  readonly preloadModules?: boolean | undefined;
}

export const pageDelivery = (
  resources: ReadonlyMap<string, ServingResource>,
  options: {
    readonly serverId: string;
    readonly layerId: string;
    readonly releaseId?: string | undefined;
    readonly pageRoot: string;
    readonly assetRoot: string;
    readonly shareUrl?: string | undefined;
    readonly probe?: string | undefined;
    readonly runtimeIdentity?: string | undefined;
    readonly interactionLog?: boolean | undefined;
    readonly marks?: Readonly<Record<string, string>> | undefined;
    readonly preloadModules?: boolean | undefined;
  },
): Delivery => {
  const address = deliveryAddress(
    options.pageRoot,
    options.assetRoot,
    options.marks ?? {},
  );
  const bootstrapResource = resources.get("/runtime/bootstrap.js");
  const bootstrapCode =
    bootstrapResource !== undefined
      ? Result.getOrElse(decodeUtf8Strict(bootstrapResource.data), () => "")
      : "";
  const runtime = runtimeSettings(bootstrapCode, {
    layer: options.layerId,
    pageRoot: options.pageRoot,
    entry: address("/leaf.js"),
    probe: options.probe ?? address("/registry.json"),
    declared: {
      "data-lf-server": options.serverId,
      "data-lf-release": options.releaseId,
      "data-lf-share-url": options.shareUrl,
      "data-lf-runtime-identity": options.runtimeIdentity,
      "data-lf-interaction-log": options.interactionLog === false ? "off" : undefined,
    },
  });
  return {
    address,
    // A link names the file as the page's latest revision has it (`LATEST_DIR`), but on a
    // release, whose files are published only under their revision.
    linkAddress:
      options.releaseId === undefined
        ? deliveryAddress(
            options.pageRoot,
            `${options.pageRoot.replace(/\/+$/, "")}/${LATEST_DIR}`,
          )
        : undefined,
    importMap: layerImportMap(options.assetRoot),
    runtime,
    pageRoot: options.pageRoot,
    htmlAttributes: { "data-lf-live": "" },
    preloadModules: options.preloadModules,
  };
};

/**
 * Compose a served or offline HTML document in a single parse pass over `document`.
 */
export const composeDocument = (options: {
  readonly document: SourceDocument;
  readonly revision: number;
  readonly version: number | null;
  readonly reloadDigest: string;
  /** What a live page compares to tell which data files a revision changed. */
  readonly dataDigests?: Readonly<Record<string, string>>;
  readonly resources: ReadonlyMap<string, ServingResource>;
  readonly registry: RegistryObject;
  readonly delivery: Delivery;
}): string => {
  const {
    document: doc,
    revision,
    version,
    reloadDigest,
    dataDigests = {},
    resources,
    registry,
    delivery,
  } = options;
  const hasRuntime = delivery.runtime !== undefined;
  const served = hasRuntime && delivery.pageRoot !== undefined;
  const scan = scanDocument(
    doc,
    delivery.address,
    delivery.linkAddress ?? delivery.address,
    registry,
    delivery.inlineStylesheet,
    hasRuntime,
  );
  if (scan.headTag === undefined) {
    throw new Error("document has no explicit <head>");
  }
  if (hasRuntime && scan.bodyTag === undefined) {
    throw new Error("document has no explicit <body>");
  }

  const layout = computePageLayout(scan.bodyElement, registry);
  const mode = scan.annotationMode;

  const movedStrings: Array<string> = [];
  const finalEdits: Array<TextEdit> = [];
  for (const [mStart, mEnd] of scan.movedHeadScripts) {
    const innerEdits: Array<TextEdit> = [];
    for (const [eStart, eEnd, repl] of scan.edits) {
      if (eStart >= mStart && eEnd <= mEnd) {
        innerEdits.push([eStart - mStart, eEnd - mStart, repl]);
      }
    }
    movedStrings.push(spliceText(doc.html.slice(mStart, mEnd), innerEdits));
    finalEdits.push([mStart, mEnd, ""]);
  }
  for (const edit of scan.edits) {
    const insideMoved = scan.movedHeadScripts.some(
      ([mStart, mEnd]) => edit[0] >= mStart && edit[1] <= mEnd,
    );
    if (!insideMoved) finalEdits.push(edit);
  }

  const inlinedTheme = delivery.inlineStylesheet?.("/theme.css");
  let theme =
    inlinedTheme !== undefined
      ? runtimeElement("style", {}, inlinedTheme)
      : runtimeElement("link", {
          rel: "stylesheet",
          href: delivery.address("/theme.css"),
          crossorigin: "anonymous",
          fetchpriority: hasRuntime ? "high" : undefined,
        });
  if (hasRuntime && mode === "overlay") {
    const annResource = resources.get(
      "/runtime/annotations/annotation-overlay/annotation-theme.css",
    );
    const annText =
      (annResource &&
        rebaseSheet(
          annResource,
          "/runtime/annotations/annotation-overlay/annotation-theme.css",
          delivery.address,
        )) ??
      "";
    theme =
      runtimeElement(
        "style",
        { "data-lf-annotation-theme": true },
        `${DOCUMENT_LAYER_ORDER}@layer lf-base {\n${annText}\n}`,
      ) + theme;
  }

  const identityMetas =
    runtimeElement("meta", { name: "lf-revision", content: String(revision) }) +
    runtimeElement("meta", { name: "lf-reload-digest", content: reloadDigest }) +
    (Object.keys(dataDigests).length > 0
      ? runtimeElement("meta", {
          name: "lf-data-digests",
          content: JSON.stringify(dataDigests),
        })
      : "") +
    (version !== null
      ? runtimeElement("meta", { name: "lf-version", content: String(version) })
      : "");
  const viewportMeta = scan.hasViewportMeta
    ? ""
    : runtimeElement("meta", {
        name: "viewport",
        content: "width=device-width, initial-scale=1, viewport-fit=cover",
      });
  const prepaintResource = hasRuntime
    ? resources.get("/runtime/prepaint.js")
    : undefined;
  const prepaintScript =
    prepaintResource !== undefined
      ? runtimeElement(
          "script",
          {},
          Result.getOrElse(decodeUtf8Strict(prepaintResource.data), () => ""),
        )
      : "";

  const head =
    runtimeElement("meta", { charset: "utf-8" }) +
    identityMetas +
    viewportMeta +
    // A browser otherwise looks up the host of each link as the page opens, which tells
    // the DNS server what the page links to.
    runtimeElement("meta", {
      "http-equiv": "x-dns-prefetch-control",
      content: "off",
    }) +
    (delivery.importMap !== undefined
      ? runtimeElement("script", { type: "importmap" }, jsonScript(delivery.importMap))
      : "") +
    (hasRuntime && delivery.preloadModules
      ? deliveryModulePreloads(
          resources,
          registry,
          scan.bodyTags,
          delivery.address,
          mode,
        )
      : "") +
    (delivery.pageRoot !== undefined
      ? runtimeElement("link", {
          rel: "canonical",
          href: `${delivery.pageRoot}/`,
        })
      : "") +
    (hasRuntime
      ? deliveryPreloadUrls(
          resources,
          delivery.address,
          mode,
          served,
          delivery.reloads === true,
        )
      : "") +
    prepaintScript +
    (delivery.runtime ?? "") +
    theme +
    (delivery.head ?? "") +
    (delivery.answer !== undefined
      ? `${INITIAL_STATE_OPEN}${jsonScript(delivery.answer)}</script>`
      : "") +
    (served
      ? runtimeElement("script", {
          type: "module",
          src: delivery.address(`/${FIRST_PAINT}`),
          "data-lf-first-paint": true,
          fetchpriority: "high",
        })
      : "") +
    (hasRuntime ? entryModule(delivery.address, mode, delivery.reloads === true) : "");

  const rootAttrs: Record<string, string> = {
    ...(delivery.htmlAttributes ?? {}),
    ...(hasRuntime ? { "data-eui": "lang dir" } : {}),
    ...(layout !== undefined ? { "data-lf-layout": layout } : {}),
  };
  const formattedRoot = formatAttributes(rootAttrs);
  if (formattedRoot.length > 0) {
    if (scan.htmlTag !== undefined) {
      finalEdits.push([scan.htmlTag[1] - 1, scan.htmlTag[1] - 1, formattedRoot]);
    } else {
      finalEdits.push([scan.headTag[0], scan.headTag[0], `<html${formattedRoot}>`]);
    }
  }
  finalEdits.push([scan.headTag[1], scan.headTag[1], head]);
  if (hasRuntime && scan.bodyTag !== undefined) {
    finalEdits.push([
      scan.bodyTag[1],
      scan.bodyTag[1],
      `${SOURCE_TEMPLATE_OPEN}${movedStrings.join("")}`,
    ]);
    return `${spliceText(doc.html, finalEdits)}${SOURCE_TEMPLATE_CLOSE}`;
  }

  return spliceText(doc.html, finalEdits);
};

export const deliverResource = (
  resource: ServingResource,
  logicalPath: string,
  address: Address,
): ServingResource => {
  if (resource.mime === "application/javascript" && logicalPath.startsWith("/page/")) {
    return {
      data: rebaseModule(resource.data, logicalPath, address),
      mime: resource.mime,
    };
  }
  if (resource.mime === "text/css") {
    const css = rebaseSheet(resource, logicalPath, address);
    if (css !== undefined)
      return { data: textEncoder.encode(css), mime: resource.mime };
  }
  return resource;
};

export const deliveredResource = (
  artifact: ExecutingArtifact,
  logicalPath: string,
  address: Address,
): ServingResource | undefined => {
  const aliased = artifact.widgetAliases[logicalPath] ?? logicalPath;
  if (aliased !== logicalPath) {
    const serialized = JSON.stringify(address(aliased));
    return {
      data: textEncoder.encode(
        `export * from ${serialized};\nexport { default } from ${serialized};\n`,
      ),
      mime: "application/javascript",
    };
  }
  const resource = artifact.resources.get(aliased);
  return resource !== undefined
    ? deliverResource(resource, aliased, address)
    : undefined;
};
