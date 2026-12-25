/**
 * Pure document composition, URL rebasing, CSS/JS re-addressing, and layer
 * sheet packaging.
 *
 * Reuses the canonical HTML, CSS, JS, and URL parsers in `server/source/` with
 * zero `node:*` imports and a single HTML parse per document. Shared by live
 * serving, preview serving, and offline/static export (`server/pages/exporting.ts`).
 */
import { Predicate, Result } from "effect";
import { Base64 } from "effect/encoding";
import { extractCssUrlSpans } from "../source/css";
import {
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
  scriptKind,
  type SourceDocument,
} from "../source/html";
import { DOCUMENT_LAYER_ORDER } from "../source/layer-sheets";
import type { RegistryObject } from "../source/registry";
import { extractJsImportSpans } from "../source/scripts";
import {
  decodeUtf8Strict,
  MEDIA_DIR,
  posixNormPath,
  quotePath,
  safeUnquote,
} from "../source/urls";
import {
  BROWSER_DIRS,
  escapeRegex,
  type ExecutingArtifact,
  LAYER_TOP_FILES,
  RENDER_PROBES_DIR,
  type ServingResource,
} from "./runtime";

export type Address = (pathWithSuffix: string) => string | undefined;

/**
 * Every answer a Leaf server gives, on this machine or on leaf.page, may be stored by
 * the user's own browser but is asked for again before each reuse, unless its address
 * names its bytes (`IMMUTABLE_CACHE_CONTROL`). Document and state answers carry no
 * validator, so a load asks again and shows the page as it is now. While Chrome loads a
 * document from its history, as on restoring tabs or on Back without the back/forward
 * cache, it reuses stored answers without asking, so the page takes no state from a
 * stored document and asks for it `no-store` (`browser/runtime/host/state-feed.ts`):
 * else it would show answers as they stood at an earlier read. A document that may be
 * stored lets Chrome and WebKit keep the whole page in their back/forward cache, so
 * Back restores it at once, focus, selection and open disclosures included, and the
 * runtime catches up from there. Chrome drops a page whose document says `no-store`
 * once an answer to a fetch also says so or an HttpOnly cookie changes, as acting on a
 * leaf.page page does.
 *
 * The stored copy outlives the visit in the browser's disk cache. Locally it holds what
 * the page directory already holds in plain files, for the same user. On leaf.page it
 * holds a visitor's images, drafts and compared versions, and Back shows the page to
 * whoever next uses that browser profile. Answering `no-store` on leaf.page would keep
 * them out; the maintainer chose an instant Back over that.
 */
export const CACHE_CONTROL = "private, no-cache";
export const IMMUTABLE_CACHE_CONTROL = "private, max-age=31536000, immutable";

const textEncoder = new TextEncoder();

const PAGE_PATH_RE = new RegExp(
  `^/(?:(?:page|${MEDIA_DIR}|${BROWSER_DIRS.join("|")})/.+|${LAYER_TOP_FILES.map(escapeRegex).join("|")})$`,
);
const LAYOUTS: ReadonlySet<string> = new Set(["column", "workspace"]);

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
    !PAGE_PATH_RE.test(resolved)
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

export const jsonScript = (value: unknown): string =>
  JSON.stringify(value).replaceAll("<", "\\u003c");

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

    const root = rawPath.startsWith(`/${MEDIA_DIR}/`) ? cleanPageRoot : cleanAssetRoot;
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

// --- Selector matching (respecting nested parentheses/brackets/quotes) ---

const splitTopLevelCommas = (selector: string): Array<string> => {
  const parts: Array<string> = [];
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i]!;
    if (quote !== null) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(") parenDepth++;
    else if (ch === ")" && parenDepth > 0) parenDepth--;
    else if (ch === "[") bracketDepth++;
    else if (ch === "]" && bracketDepth > 0) bracketDepth--;
    else if (ch === "," && parenDepth === 0 && bracketDepth === 0) {
      parts.push(selector.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(selector.slice(start).trim());
  return parts.filter((part) => part.length > 0);
};

const matchesCompoundSelector = (element: HtmlElement, selector: string): boolean => {
  const trimmed = selector.trim();
  if (!trimmed) return false;
  if (trimmed === "*") return true;

  const attrs = elementAttrs(element);
  let i = 0;
  while (i < trimmed.length) {
    const ch = trimmed[i]!;
    if (ch === ".") {
      let end = i + 1;
      while (end < trimmed.length && !/[.[:#]/.test(trimmed[end]!)) end++;
      const className = trimmed.slice(i + 1, end);
      if (!(attrs.class ?? "").split(/\s+/).includes(className)) return false;
      i = end;
    } else if (ch === "[") {
      const close = trimmed.indexOf("]", i + 1);
      if (close < 0) return false;
      const inner = trimmed.slice(i + 1, close).trim();
      const eq = inner.indexOf("=");
      if (eq < 0) {
        if (!(inner in attrs)) return false;
      } else {
        const attrName = inner.slice(0, eq).trim();
        const expected = inner
          .slice(eq + 1)
          .trim()
          .replace(/^["']|["']$/g, "");
        if (attrs[attrName] !== expected) return false;
      }
      i = close + 1;
    } else if (trimmed.startsWith(":not(", i)) {
      let depth = 1;
      let end = i + 5;
      while (end < trimmed.length && depth > 0) {
        if (trimmed[end] === "(") depth++;
        else if (trimmed[end] === ")") depth--;
        end++;
      }
      const inner = trimmed.slice(i + 5, end - 1);
      if (
        splitTopLevelCommas(inner).some((part) =>
          matchesCompoundSelector(element, part),
        )
      ) {
        return false;
      }
      i = end;
    } else {
      let end = i;
      while (end < trimmed.length && !/[.[:#]/.test(trimmed[end]!)) end++;
      const tag = trimmed.slice(i, end).toLowerCase();
      if (tag !== "*" && element.tagName !== tag) return false;
      i = end;
    }
  }
  return true;
};

const matchesSelectorList = (element: HtmlElement, selector: string): boolean =>
  splitTopLevelCommas(selector).some((part) => matchesCompoundSelector(element, part));

const shownElementChildren = (parent: HtmlElement): ReadonlyArray<HtmlElement> =>
  parent.childNodes.filter(
    (child): child is HtmlElement =>
      isHtmlElement(child) && !("hidden" in elementAttrs(child)),
  );

const layoutNames = (element: HtmlElement): ReadonlyArray<string> =>
  (elementAttrs(element).class ?? "")
    .split(/\s+/)
    .filter((token) => token.startsWith("layout-"))
    .map((token) => token.slice("layout-".length))
    .filter((name) => LAYOUTS.has(name));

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
  if (layoutNames(main).length > 0) {
    boxes = [main];
  } else {
    boxes = shownElementChildren(main).filter((child) => layoutNames(child).length > 0);
    for (const holder of shownElementChildren(main)) {
      const entry = registry[holder.tagName];
      const members =
        Predicate.isObject(entry) &&
        Predicate.isObject(entry.views) &&
        typeof entry.views.members === "string"
          ? entry.views.members
          : undefined;
      if (members === undefined) continue;
      for (const view of shownElementChildren(holder)) {
        if (!matchesSelectorList(view, members)) continue;
        for (const box of shownElementChildren(view)) {
          if (layoutNames(box).length > 0) boxes.push(box);
        }
      }
    }
  }

  const names: Array<string> = [];
  for (const box of boxes) {
    for (const name of layoutNames(box)) {
      if (!names.includes(name)) names.push(name);
    }
  }
  return names.length > 0 ? names.join(" ") : undefined;
};

// --- Single-pass HTML rebase & composition ---

const bodyIsData = (entry: unknown): boolean =>
  Predicate.isObject(entry) &&
  (entry.content === "data" || entry.content === "markdown");

const rewriteAttributeReferences = (
  tag: string,
  name: string,
  value: string,
  rebase: (ref: string) => string | undefined,
): string | undefined => {
  const spans = attributeReferenceSpans(tag, name, value);
  if (spans.length === 0) return value;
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
  readonly annotationMode: string;
  readonly hasViewportMeta: boolean;
}

const scanDocument = (
  doc: SourceDocument,
  address: Address,
  registry: RegistryObject | undefined,
  inlineStylesheet?: ((path: string) => string | undefined) | undefined,
  hasRuntime = true,
): DocumentScan => {
  const source = doc.html;
  const edits: Array<TextEdit> = [];
  const movedHeadScripts: Array<readonly [start: number, end: number]> = [];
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

  const walk = (
    nodes: ReadonlyArray<HtmlNode>,
    parentTag: string | undefined,
    inHead: boolean,
    inTemplate: boolean,
    inHtml: boolean,
  ): void => {
    for (const node of nodes) {
      if (!isHtmlElement(node)) continue;
      const loc = node.sourceCodeLocation;
      const tag = node.tagName;
      const attrs = elementAttrs(node);
      const nextInHead = inHead || tag === "head";
      const nextInHtml = inHtml || tag === "html";
      const nextInTemplate = inTemplate || tag === "template";

      if (tag === "body" && bodyElement === undefined) {
        bodyElement = node;
        mode = attrs["data-annotations"] ?? "overlay";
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
          bodyIsData(registry[parentTag]) &&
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
            delivered = rewriteAttributeReferences(tag, name, value, rebase);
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
          } else {
            const kind = scriptKind(attrs);
            if ((kind === "module" || kind === "classic") && !attrs.src) {
              const decoded = decodeUtf8Strict(
                rebaseModule(textEncoder.encode(body), "/index.html", address),
              );
              if (Result.isSuccess(decoded)) delivered = decoded.success;
            }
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
          !("data-lf-runtime" in attrs) &&
          !("nomodule" in attrs)
        ) {
          const kind = scriptKind(attrs);
          if (kind === "module" || kind === "classic") {
            movedHeadScripts.push([
              loc.startTag.startOffset,
              (loc.endTag ?? loc.startTag).endOffset,
            ]);
          }
        }
      }

      walk(node.childNodes, tag, nextInHead, nextInTemplate, nextInHtml);
      if (isHtmlTemplate(node)) {
        walk(node.content.childNodes, tag, nextInHead, true, nextInHtml);
      }
    }
  };

  walk(doc.tree.childNodes, undefined, false, false, false);
  return {
    edits,
    movedHeadScripts,
    htmlTag,
    headTag,
    bodyTag,
    bodyElement,
    annotationMode: mode,
    hasViewportMeta,
  };
};

const deliverySheets = (
  resources: ReadonlyMap<string, ServingResource>,
  address: Address,
  mode: string,
): string => {
  const readText = (logicalPath: string, addr: Address): string => {
    const resource = resources.get(logicalPath);
    return (resource && rebaseSheet(resource, logicalPath, addr)) ?? "";
  };

  const inlineDataUrl: Address = (logicalPath) => {
    const clean = safeUnquote(logicalPath.split(/[?#]/, 1)[0] ?? logicalPath);
    const resource = resources.get(clean);
    return resource !== undefined
      ? `data:${resource.mime};base64,${Base64.encode(resource.data)}`
      : logicalPath;
  };

  const sheets: Record<string, string> = {
    chrome:
      readText("/runtime/chrome.css", inlineDataUrl) + readText("/chrome.css", address),
    marks: readText("/runtime/marks.css", address),
  };
  if (mode === "overlay") {
    sheets.annotations = readText(
      "/runtime/annotations/annotation-overlay/annotation-chrome.css",
      address,
    );
  }
  return runtimeElement(
    "script",
    { type: "application/json", "data-lf-sheets": true },
    jsonScript(sheets),
  );
};

export interface Delivery {
  readonly address: Address;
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
  readonly holdsPreviousPage?: boolean | undefined;
  readonly htmlAttributes?: Readonly<Record<string, string>> | undefined;
  readonly inlineStylesheet?: ((path: string) => string | undefined) | undefined;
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
    readonly marks?: Readonly<Record<string, string>> | undefined;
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
    },
  });
  return {
    address,
    importMap: layerImportMap(options.assetRoot),
    runtime,
    pageRoot: options.pageRoot,
    htmlAttributes: { "data-lf-live": "" },
  };
};

/**
 * Compose a served or offline HTML document in a single parse pass over `document`.
 */
export const composeDocument = (options: {
  readonly document: SourceDocument;
  readonly revision: number;
  readonly version: number | null;
  readonly executable: string;
  readonly resources: ReadonlyMap<string, ServingResource>;
  readonly registry: RegistryObject;
  readonly delivery: Delivery;
}): string => {
  const {
    document: doc,
    revision,
    version,
    executable,
    resources,
    registry,
    delivery,
  } = options;
  const hasRuntime = delivery.runtime !== undefined;
  const scan = scanDocument(
    doc,
    delivery.address,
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
    runtimeElement("meta", { name: "lf-executable", content: executable }) +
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
    (delivery.importMap !== undefined
      ? runtimeElement("script", { type: "importmap" }, jsonScript(delivery.importMap))
      : "") +
    (delivery.pageRoot !== undefined
      ? runtimeElement("link", {
          rel: "canonical",
          href: `${delivery.pageRoot}/`,
        })
      : "") +
    prepaintScript +
    (delivery.runtime ?? "") +
    theme +
    (hasRuntime ? deliverySheets(resources, delivery.address, mode) : "") +
    (delivery.head ?? "") +
    (delivery.answer !== undefined
      ? runtimeElement(
          "script",
          { type: "application/json", "data-lf-first-answer": true },
          jsonScript(delivery.answer),
        )
      : "") +
    (hasRuntime
      ? runtimeElement("script", {
          type: "module",
          src: delivery.address("/leaf.js"),
          blocking: delivery.holdsPreviousPage ? "render" : undefined,
        })
      : "");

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
      `<template id="lf-source">${movedStrings.join("")}`,
    ]);
    return `${spliceText(doc.html, finalEdits)}</template>`;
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
