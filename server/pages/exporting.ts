/**
 * Offline & static single-file HTML export.
 *
 * Exports either a stamped version or `--draft` saved source without
 * conversation history (`pageLog`, `pageData`), either as a self-contained
 * gzipped runtime bundle (`--runtime`, `exportDocument`) or as a script-free
 * browser-rendered HTML snapshot (`staticDocument`) through the pluggable
 * `StaticExportBrowser` Effect `Context.Service` (a headless browser layer
 * plugs in when static snapshot rendering is enabled).
 * Playwright driver).
 */
import {
  Context,
  Data,
  Effect,
  FileSystem,
  Layer,
  Path,
  type PlatformError,
  Predicate,
  Result,
} from "effect";
import { Base64 } from "effect/encoding";
import type { ServedState } from "../../browser/types/contract";
import type { FileLock, FileLockError, LockTimeoutError } from "../platform/file-lock";
import { launchBrowser } from "../platform/playwright";
import { RefusedError } from "../platform/refusals";
import { activateSource } from "../records/activation";
import type { EventRecord } from "../records/events";
import { withPageTransaction } from "../records/transaction";
import {
  RENDER_VIEWPORT,
  scopedRenderPage,
  tryPlaywright,
  waitUntilReady,
} from "../render/probes";
import {
  type Address,
  composeDocument,
  deliveredResource,
  deliveryAddress,
  jsonScript,
  rebaseCss,
  runtimeElement,
  runtimeSettings,
  spliceText,
} from "../serving/delivery";
import {
  type ExecutingArtifact,
  ServingRuntime,
  type ServingResource,
} from "../serving/runtime";
import { randomHex } from "../platform/util";
import { Presence } from "../agents/presence";
import { type StoredData, dataBindings, dataOf, readData } from "../source/data";
import {
  type HtmlElement,
  type HtmlNode,
  type SourceDocument,
  elementAttrs,
  isHtmlElement,
  isHtmlTemplate,
  parseSourceDocument,
} from "../source/html";
import { type ComposedRegistry, verbWriters } from "../source/registry";
import { RevisionCache, loadRevision, versionRevisions } from "../source/revisions";
import { extractJsImportSpans } from "../source/scripts";
import {
  decodeUtf8Strict,
  posixNormPath,
  quotePath,
  safeUnquote,
} from "../source/urls";
import { canonicalPath, pluginRoot } from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import { capturePageSnapshot } from "./snapshot";

const textEncoder = new TextEncoder();

const DRAWING_ORIGIN = "https://leaf.invalid";
const DRAWING_EMBEDDED = `${DRAWING_ORIGIN}/embedded/`;

const PUT_LIVE_FIELDS: ReadonlySet<string> = new Set([
  "id",
  "seq",
  "ts",
  "attention",
  "revision",
  "activation",
  "replaced",
  "restated",
]);

const HEADING_TAGS: ReadonlySet<string> = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hgroup",
]);

// ============================================================================
// Pluggable StaticExportBrowser service (Playwright browser layer attaches here)
// ============================================================================

export class StaticExportBrowserError extends Data.TaggedError(
  "StaticExportBrowserError",
)<{
  readonly kind: "no-browser" | "not-ready";
  readonly message: string;
}> {}

export interface StaticExportRenderRequest {
  readonly origin: string;
  readonly composedHtml: string;
  readonly scriptPath: string;
  readonly resolveRoute: (
    url: string,
    rangeHeader: string | undefined,
  ) => {
    readonly status: number;
    readonly contentType: string;
    readonly body: Uint8Array;
    readonly headers?: Readonly<Record<string, string>> | undefined;
  } | null;
}

export interface StaticExportBrowserService {
  readonly renderStaticDocument: (
    request: StaticExportRenderRequest,
  ) => Effect.Effect<string, StaticExportBrowserError>;
}

type StaticExportBrowserGlobal = typeof globalThis & {
  readonly __leafStaticExport?: {
    unfold(): boolean;
    refold(): void;
    document(): string;
  };
};

const staticExportUnfoldFn = (): boolean =>
  Boolean((globalThis as StaticExportBrowserGlobal).__leafStaticExport?.unfold());

const staticExportRefoldFn = (): void => {
  (globalThis as StaticExportBrowserGlobal).__leafStaticExport?.refold();
};

const staticExportDocumentFn = (): string => {
  const api = (globalThis as StaticExportBrowserGlobal).__leafStaticExport;
  if (api === undefined) {
    throw new Error("static-export.js did not initialize");
  }
  return api.document();
};

export class StaticExportBrowser extends Context.Service<
  StaticExportBrowser,
  StaticExportBrowserService
>()("leaf/server/pages/StaticExportBrowser") {
  /**
   * Live Playwright static exporter launching a host browser lazily only when
   * `renderStaticDocument` is called (unfold -> refold -> `static-export.js`).
   */
  static readonly liveLayer: Layer.Layer<
    StaticExportBrowser,
    never,
    FileSystem.FileSystem | Path.Path
  > = Layer.effect(
    StaticExportBrowser,
    Effect.gen(function* () {
      const deps = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
      const provideDeps = Effect.provideContext(deps);

      return StaticExportBrowser.of({
        renderStaticDocument: (request) =>
          Effect.scoped(
            Effect.gen(function* () {
              const { browser } = yield* launchBrowser({ engine: "chromium" }).pipe(
                Effect.mapError(
                  (err) =>
                    new StaticExportBrowserError({
                      kind: "no-browser",
                      message: err.message,
                    }),
                ),
              );
              const page = yield* scopedRenderPage(browser, {
                viewport: RENDER_VIEWPORT,
              });
              yield* tryPlaywright(() =>
                page.addInitScript({ path: request.scriptPath }),
              );
              yield* tryPlaywright(() =>
                page.route(`${request.origin}/**`, async (route) => {
                  const req = route.request();
                  const url = req.url().split("#", 1)[0]!;
                  const resolved = request.resolveRoute(url, req.headers()["range"]);
                  if (resolved === null) {
                    await route.abort("namenotresolved");
                    return;
                  }
                  await route.fulfill({
                    status: resolved.status,
                    contentType: resolved.contentType,
                    body: Buffer.from(resolved.body),
                    ...(resolved.headers !== undefined
                      ? { headers: resolved.headers }
                      : {}),
                  });
                }),
              );
              yield* tryPlaywright(() =>
                page.goto(`${request.origin}/`, { waitUntil: "load" }),
              );
              yield* waitUntilReady(page, null, { fixedServer: true });
              while (
                yield* tryPlaywright(() => page.evaluate(staticExportUnfoldFn))
              ) {
                yield* waitUntilReady(page, null, { fixedServer: true });
              }
              yield* tryPlaywright(() => page.evaluate(staticExportRefoldFn));
              yield* waitUntilReady(page, null, { fixedServer: true });
              return yield* tryPlaywright(() =>
                page.evaluate(staticExportDocumentFn),
              );
            }).pipe(
              Effect.catchTags({
                PageNotReadyError: (err) =>
                  Effect.fail(
                    new StaticExportBrowserError({
                      kind: "not-ready",
                      message: err.message,
                    }),
                  ),
                PlaywrightOpError: (err) =>
                  Effect.fail(
                    new StaticExportBrowserError({
                      kind: "not-ready",
                      message: err.message,
                    }),
                  ),
              }),
            ),
          ).pipe(provideDeps),
      });
    }),
  );

  /** Test-only stub returning `StaticExportBrowserError("no-browser")`. */
  static readonly unavailableLayer: Layer.Layer<StaticExportBrowser> = Layer.succeed(
    StaticExportBrowser,
    {
      renderStaticDocument: () =>
        Effect.fail(
          new StaticExportBrowserError({
            kind: "no-browser",
            message: "no headless browser is configured in this runtime.",
          }),
        ),
    },
  );
}

// ============================================================================
// Asset inlining & CSS graph traversal (`AssetInliner`, `ReadableAssets`)
// ============================================================================

type ResourceReader = (logicalPath: string) => ServingResource;

const dataUrlOf = (resource: ServingResource): string =>
  `data:${resource.mime};base64,${Base64.encode(resource.data)}`;

const embeddedType = (resource: ServingResource): string => {
  const standalone = resource.mime.startsWith("text/") && resource.mime !== "text/css";
  return standalone ? `${resource.mime};charset=utf-8` : resource.mime;
};

const encodeBundleBody = (
  data: Uint8Array,
): { readonly text: string } | { readonly base64: string } => {
  const decoded = decodeUtf8Strict(data);
  if (Result.isSuccess(decoded)) return { text: decoded.success };
  return { base64: Base64.encode(data) };
};

const withFragment = (
  address: string | undefined,
  reference: string,
): string | undefined => {
  if (address === undefined) return undefined;
  const hashAt = reference.indexOf("#");
  return hashAt >= 0 ? `${address}${reference.slice(hashAt)}` : address;
};

const splitPathFromRef = (reference: string): string => {
  const hashAt = reference.indexOf("#");
  const withoutHash = hashAt >= 0 ? reference.slice(0, hashAt) : reference;
  const queryAt = withoutHash.indexOf("?");
  const rawPath = queryAt >= 0 ? withoutHash.slice(0, queryAt) : withoutHash;
  return safeUnquote(rawPath);
};

interface CssFrame {
  readonly cssText: string;
  readonly base: string;
  readonly references: ReadonlyArray<string>;
  cursor: number;
  readonly addresses: Map<string, string>;
  readonly parentReference: string | undefined;
}

const makeCssFrame = (
  cssText: string,
  base: string,
  parentReference?: string,
): CssFrame => {
  const refs: Array<string> = [];
  const seen = new Set<string>();
  rebaseCss(cssText, base, (pathWithSuffix) => {
    if (!seen.has(pathWithSuffix)) {
      seen.add(pathWithSuffix);
      refs.push(pathWithSuffix);
    }
    return pathWithSuffix;
  });
  return {
    cssText,
    base,
    references: refs,
    cursor: 0,
    addresses: new Map(),
    parentReference,
  };
};

abstract class ExportAssets {
  readonly cache = new Map<string, ServingResource>();
  readonly reader: ResourceReader;

  constructor(reader: ResourceReader) {
    this.reader = reader;
  }

  abstract embed(resource: ServingResource, identity?: string): string | undefined;

  resource(logicalPath: string): ServingResource {
    let cached = this.cache.get(logicalPath);
    if (cached === undefined) {
      cached = this.reader(logicalPath);
      this.cache.set(logicalPath, cached);
    }
    return cached;
  }

  address = (reference: string): string => {
    const logical = splitPathFromRef(reference);
    let res = this.resource(logical);
    if (res.mime === "text/css") {
      res = {
        data: textEncoder.encode(this.stylesheet(logical)),
        mime: "text/css",
      };
    }
    return withFragment(this.embed(res), reference) ?? "";
  };

  css(cssText: string, base: string): string {
    const stack: Array<CssFrame> = [makeCssFrame(cssText, base)];
    const active = new Set<string>([base]);

    while (true) {
      const frame = stack[stack.length - 1]!;
      if (frame.cursor < frame.references.length) {
        const ref = frame.references[frame.cursor++]!;
        const logical = splitPathFromRef(ref);
        let res = this.resource(logical);
        if (res.mime === "text/css") {
          if (!active.has(logical)) {
            active.add(logical);
            const nestedText = Result.getOrElse(decodeUtf8Strict(res.data), () => "");
            stack.push(makeCssFrame(nestedText, logical, ref));
            continue;
          }
          res = { data: new Uint8Array(0), mime: "text/css" };
        }
        const embedded = withFragment(this.embed(res), ref);
        if (embedded !== undefined) frame.addresses.set(ref, embedded);
        continue;
      }

      const rewritten = rebaseCss(
        frame.cssText,
        frame.base,
        (ref) => frame.addresses.get(ref) ?? "",
      );
      stack.pop();
      active.delete(frame.base);
      if (stack.length === 0) return rewritten;
      const parentRef = frame.parentReference!;
      const parentEmbedded = withFragment(
        this.embed({
          data: textEncoder.encode(rewritten),
          mime: "text/css",
        }),
        parentRef,
      );
      if (parentEmbedded !== undefined) {
        stack[stack.length - 1]!.addresses.set(parentRef, parentEmbedded);
      }
    }
  }

  stylesheet = (logicalPath: string): string => {
    const res = this.resource(logicalPath);
    if (res.mime !== "text/css") {
      throw new Error(`export stylesheet has MIME ${res.mime}: ${logicalPath}`);
    }
    const text = Result.getOrElse(decodeUtf8Strict(res.data), () => "");
    return this.css(text, logicalPath);
  };
}

class AssetInliner extends ExportAssets {
  readonly embedded = new Map<string, ServingResource>();
  readonly prefix: string;

  constructor(reader: ResourceReader, prefix?: string) {
    super(reader);
    this.prefix = prefix ?? `urn:leaf-resource:${randomHex(16)}:`;
  }

  embed(resource: ServingResource, identity?: string): string {
    const hasher = new Bun.CryptoHasher("sha256");
    if (identity !== undefined) {
      hasher.update(textEncoder.encode(`${identity}\0`));
    }
    hasher.update(textEncoder.encode(`${resource.mime}\0`));
    hasher.update(resource.data);
    const token = `${this.prefix}${hasher.digest("hex")}`;
    this.embedded.set(token, resource);
    return token;
  }
}

class ReadableAssets extends ExportAssets {
  embed(resource: ServingResource): string | undefined {
    return resource.mime === "text/css" ? dataUrlOf(resource) : undefined;
  }
}

// ============================================================================
// Module graph extraction & rebasing to `leaf:<path>`
// ============================================================================

const resolveModuleSpecifier = (specifier: string, base: string): string | null => {
  if (
    !specifier.startsWith("/") &&
    !specifier.startsWith("./") &&
    !specifier.startsWith("../")
  ) {
    return null;
  }
  const url = URL.parse(specifier, `https://page.invalid${quotePath(base)}`);
  if (url === null || url.origin !== "https://page.invalid") return null;
  const decoded = safeUnquote(url.pathname);
  return posixNormPath(decoded);
};

const bindModuleImports = (
  data: Uint8Array,
  base: string,
  rewrite: (logicalTarget: string) => string,
): {
  readonly data: Uint8Array;
  readonly targets: ReadonlyArray<string>;
} => {
  const decoded = decodeUtf8Strict(data);
  if (Result.isFailure(decoded)) return { data, targets: [] };
  const source = decoded.success;
  const spans = extractJsImportSpans(source);
  const targets: Array<string> = [];
  const edits: Array<readonly [number, number, string]> = [];
  for (const [start, end] of spans) {
    const rawSpec = source.slice(start + 1, end - 1);
    const resolved = resolveModuleSpecifier(rawSpec, base);
    if (resolved === null) continue;
    targets.push(resolved);
    const nextSpec = rewrite(resolved);
    edits.push([start, end, JSON.stringify(nextSpec)]);
  }
  if (edits.length === 0) return { data, targets };
  return { data: textEncoder.encode(spliceText(source, edits)), targets };
};

const moduleUrls = (
  executing: ExecutingArtifact,
  document: SourceDocument,
  inliner: AssetInliner,
): Record<string, string> => {
  const required = new Set<string>(
    document.lfElements.map((rec) => `/widgets/${rec.tag}.js`),
  );
  const aliases: Record<string, string> = {};
  for (const [alias, target] of Object.entries(executing.widgetAliases)) {
    if (required.has(alias)) aliases[alias] = target;
  }
  const pending: Array<string> = ["/leaf.js", ...Object.values(aliases)];

  const enqueue = (logical: string): void => {
    const resolved = executing.widgetAliases[logical] ?? logical;
    if (executing.resources.has(resolved)) {
      if (resolved !== logical) aliases[logical] = resolved;
      pending.push(resolved);
    }
  };

  // Include page-authored script module dependencies.
  for (const script of document.externalScripts) {
    const src = script.attrs["src"];
    if (src !== undefined) {
      const resolved = resolveModuleSpecifier(src, "/index.html");
      if (
        resolved !== null &&
        executing.resources.get(resolved)?.mime === "application/javascript"
      ) {
        enqueue(resolved);
      }
    }
  }
  for (const script of document.inlineScripts) {
    for (const [start, end] of extractJsImportSpans(script.body)) {
      const resolved = resolveModuleSpecifier(
        script.body.slice(start + 1, end - 1),
        "/index.html",
      );
      if (
        resolved !== null &&
        executing.resources.get(resolved)?.mime === "application/javascript"
      ) {
        enqueue(resolved);
      }
    }
  }

  const urls: Record<string, string> = {};
  while (pending.length > 0) {
    const logical = pending.pop()!;
    if (logical in urls) continue;
    const resource = executing.resources.get(logical);
    if (resource === undefined) continue;
    const bound = bindModuleImports(
      resource.data,
      logical,
      (target) => `leaf:${target}`,
    );
    for (const target of bound.targets) enqueue(target);
    urls[logical] = inliner.embed({ data: bound.data, mime: resource.mime }, logical);
  }
  for (const [alias, target] of Object.entries(aliases)) {
    if (target in urls) urls[alias] = urls[target]!;
  }
  return urls;
};

// ============================================================================
// Privacy-preserving conversation stripping (`pageLog`, `pageData`)
// ============================================================================

/**
 * Filter `events` down to only page-state mutations, versions, and activations,
 * stripping all messages, threads, sessions, and version notes.
 */
export const pageLog = (
  events: ReadonlyArray<EventRecord>,
): ReadonlyArray<EventRecord> => {
  const writers = new Set(Object.keys(verbWriters()));
  const widgetStateIds = new Set<string>();
  for (const ev of events) {
    const meaning = ev.meaning;
    if (
      writers.has(ev.kind) &&
      Predicate.isObject(meaning) &&
      meaning["scope"] === "page"
    ) {
      widgetStateIds.add(ev.id);
    }
  }

  const out: Array<EventRecord> = [];
  for (const raw of events) {
    let next: Record<string, unknown>;
    if (raw.kind === "version") {
      next = { ...raw, text: " " };
    } else if (raw.activation !== undefined) {
      next = { author: "page", kind: "activation" };
      for (const key of PUT_LIVE_FIELDS) {
        if (key in raw) next[key] = raw[key];
      }
    } else if (
      widgetStateIds.has(raw.id) ||
      (typeof raw.undoes === "string" && widgetStateIds.has(raw.undoes))
    ) {
      next = { ...raw };
    } else {
      continue;
    }
    delete next["session"];
    delete next["moved"];
    out.push(next as EventRecord);
  }
  return out;
};

/**
 * Filter stored page data down to only sources bound by `document`.
 */
const pageData = Effect.fn("exporting.pageData")(function* (
  pageDir: string,
  document: SourceDocument,
  registry: ComposedRegistry,
): Effect.fn.Return<
  StoredData,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const bound = new Set<string>();
  for (const binding of dataBindings(document.lfElements, registry)) {
    bound.add(binding.source);
  }
  const all = yield* readData(pageDir, registry);
  return dataOf(all, bound);
});

// ============================================================================
// Offline document composition, runtime bundle, and static HTML export
// ============================================================================

const pageFileFetchScript = (resources: Readonly<Record<string, string>>): string => {
  const files: Record<string, string> = {};
  for (const [path, url] of Object.entries(resources)) {
    if (path.startsWith("/page/")) files[path] = url;
  }
  return runtimeElement(
    "script",
    {},
    `{
  const files = ${jsonScript(files)};
  const { fetch } = window;
  window.fetch = (input, init) => {
    const page = typeof input === "string" && input.startsWith("/page/");
    const path = page && decodeURIComponent(
      new URL(input, "https://page.invalid").pathname);
    return fetch(files[path] ?? input, init);
  };
}`,
  );
};

const composeOffline = (options: {
  readonly executing: ExecutingArtifact;
  readonly document: SourceDocument;
  readonly state: ServedState;
  readonly revision: number;
  readonly version: number | null;
  readonly dataResources: ReadonlyMap<string, ServingResource>;
  readonly inliner: AssetInliner;
  readonly modules: Readonly<Record<string, string>>;
}): string => {
  const {
    executing,
    document,
    state,
    revision,
    version,
    dataResources,
    inliner,
    modules,
  } = options;
  const resources = new Map<string, ServingResource>([
    ...executing.resources,
    ...dataResources,
  ]);
  const embeddedResources: Record<string, string> = {};
  for (const [path, resource] of resources) {
    if (resource.mime !== "application/javascript" && resource.mime !== "text/css") {
      embeddedResources[path] = inliner.address(path);
    }
  }
  embeddedResources["/shadow.css"] = inliner.address("/shadow.css");
  embeddedResources["/registry.json"] = inliner.address("/registry.json");
  const payload = jsonScript({ state, resources: embeddedResources });

  const address: Address = (ref) => {
    const logical = splitPathFromRef(ref);
    return logical in modules ? modules[logical]! : inliner.address(ref);
  };

  const imports: Record<string, string> = {};
  for (const [path, url] of Object.entries(modules).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    imports[`leaf:${path}`] = url;
  }

  return composeDocument({
    document,
    revision,
    version,
    executable: executing.executable,
    resources,
    registry: executing.registry,
    delivery: {
      address,
      inlineStylesheet: inliner.stylesheet,
      head: pageFileFetchScript(embeddedResources),
      importMap: { imports },
      runtime: runtimeSettings(payload, {
        layer: executing.layerIdentity,
        pageRoot: "",
        entry: "leaf:/leaf.js",
        probe: "",
        declared: { type: "application/json", "data-lf-offline": "" },
      }),
    },
  });
};

/**
 * Bundle one captured revision as a standalone interactive offline HTML file
 * (`--runtime`, `exporting.export_document`).
 */
const exportDocument = (options: {
  readonly executing: ExecutingArtifact;
  readonly document: SourceDocument;
  readonly state: ServedState;
  readonly revision: number;
  readonly version: number | null;
  readonly dataResources: ReadonlyMap<string, ServingResource>;
}): string => {
  const { executing, document, state, revision, version, dataResources } = options;
  const resources = new Map<string, ServingResource>([
    ...executing.resources,
    ...dataResources,
  ]);
  const readResource: ResourceReader = (logical) => {
    const res = resources.get(logical);
    if (res === undefined) {
      throw new Error(`missing export resource: ${logical}`);
    }
    return res;
  };
  const inliner = new AssetInliner(readResource);
  const mods = moduleUrls(executing, document, inliner);
  const composed = composeOffline({
    executing,
    document,
    state,
    revision,
    version,
    dataResources,
    inliner,
    modules: mods,
  });

  const bundleResources: Record<
    string,
    { readonly mime: string; readonly text?: string; readonly base64?: string }
  > = {};
  for (const [token, res] of inliner.embedded) {
    bundleResources[token] = {
      mime: embeddedType(res),
      ...encodeBundleBody(res.data),
    };
  }
  const bundleJson = JSON.stringify({
    document: composed,
    prefix: inliner.prefix,
    resources: bundleResources,
  });
  const compressed = Bun.gzipSync(
    textEncoder.encode(bundleJson) as Uint8Array<ArrayBuffer>,
    { level: 6 },
  );
  const packed = Base64.encode(compressed);

  const readable = new ReadableAssets((logical) => inliner.resource(logical));
  const offlineBootstrapRes = executing.resources.get(
    "/runtime/base/offline-delivery.js",
  );
  const bootstrap =
    offlineBootstrapRes !== undefined
      ? Result.getOrElse(decodeUtf8Strict(offlineBootstrapRes.data), () => "")
      : "";

  const fallback = composeDocument({
    document,
    revision,
    version,
    executable: executing.executable,
    resources,
    registry: executing.registry,
    delivery: {
      address: readable.address,
      inlineStylesheet: readable.stylesheet,
      includeModuleEntry: false,
      runtime: "",
      htmlAttributes: { "data-lf-export-pending": "" },
      head:
        "<style>[data-lf-export-pending] body {visibility:hidden}</style>" +
        "<noscript><style>[data-lf-export-pending] body {visibility:visible}</style></noscript>" +
        `<script type="application/gzip" data-lf-export>${packed}</script>`,
    },
  });

  const parsedFallback = parseSourceDocument(fallback);
  let bodyInsertAt = -1;
  const findBody = (nodes: ReadonlyArray<HtmlNode>): void => {
    for (const node of nodes) {
      if (!isHtmlElement(node)) continue;
      if (node.tagName === "body" && node.sourceCodeLocation?.startTag !== undefined) {
        bodyInsertAt = node.sourceCodeLocation.startTag.endOffset;
        return;
      }
      findBody(node.childNodes);
      if (bodyInsertAt >= 0) return;
    }
  };
  findBody(parsedFallback.tree.childNodes);

  const note =
    '<noscript><p role="note">This file needs JavaScript to display embedded ' +
    "images, fonts, and recordings. The captured text is shown below.</p></noscript>";
  if (bodyInsertAt < 0) {
    return `${fallback}${note}<script>${bootstrap}</script>`;
  }
  return (
    fallback.slice(0, bodyInsertAt) +
    note +
    `<script>${bootstrap}</script>` +
    fallback.slice(bodyInsertAt)
  );
};

/**
 * Add deterministic `id="heading-N"` attributes to unaddressed headings outside
 * `<template>` so script-free static exports preserve TOC links.
 */
export const addressedHtml = (document: SourceDocument): string => {
  const taken = new Set<string>(document.allIds);
  let nextNum = 1;
  const allocateId = (): string => {
    while (taken.has(`heading-${nextNum}`)) nextNum += 1;
    const allocated = `heading-${nextNum++}`;
    taken.add(allocated);
    return allocated;
  };

  const edits: Array<readonly [number, number, string]> = [];
  const walk = (nodes: ReadonlyArray<HtmlNode>, inTemplate: boolean): void => {
    for (const node of nodes) {
      if (!isHtmlElement(node)) continue;
      const elem: HtmlElement = node;
      const isTpl = inTemplate || isHtmlTemplate(elem);
      if (
        !isTpl &&
        HEADING_TAGS.has(elem.tagName) &&
        !(elementAttrs(elem)["id"] ?? "") &&
        elem.sourceCodeLocation?.startTag !== undefined
      ) {
        const at =
          elem.sourceCodeLocation.startTag.startOffset + 1 + elem.tagName.length;
        edits.push([at, at, ` id="${allocateId()}"`]);
      }
      walk(elem.childNodes, isTpl);
    }
  };
  walk(document.tree.childNodes, false);
  return spliceText(document.html, edits);
};

/**
 * Render a script-free static HTML file through the `StaticExportBrowser`
 * service.
 */
const staticDocument = Effect.fn("exporting.staticDocument")(function* (options: {
  readonly executing: ExecutingArtifact;
  readonly document: SourceDocument;
  readonly state: ServedState;
  readonly revision: number;
  readonly version: number | null;
  readonly dataResources: ReadonlyMap<string, ServingResource>;
}): Effect.fn.Return<
  string,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | StaticExportBrowser
> {
  const pathService = yield* Path.Path;
  const browser = yield* StaticExportBrowser;
  const root = yield* pluginRoot();
  const scriptPath = pathService.join(root, "src", "leaf", "pages", "static-export.js");

  const { executing, document, state, revision, version, dataResources } = options;
  const resources = new Map<string, ServingResource>([
    ...executing.resources,
    ...dataResources,
  ]);
  const inliner = new AssetInliner((logical) => {
    const res = resources.get(logical);
    if (res === undefined) throw new Error(`missing export resource: ${logical}`);
    return res;
  }, DRAWING_EMBEDDED);

  const at = (logical: string): string => {
    const base = DRAWING_ORIGIN + (logical.startsWith("/page/") ? "/embedded" : "");
    return deliveryAddress(base, base)(logical);
  };

  const modules: Record<string, string> = {};
  for (const [path, resource] of executing.resources) {
    if (resource.mime === "application/javascript") {
      modules[path] = at(quotePath(path));
    }
  }
  for (const alias of Object.keys(executing.widgetAliases)) {
    modules[alias] = at(quotePath(alias));
  }

  const addressedDoc = parseSourceDocument(addressedHtml(document));
  const composedHtml = composeOffline({
    executing,
    document: addressedDoc,
    state,
    revision,
    version,
    dataResources,
    inliner,
    modules,
  });

  const resolveRoute: StaticExportRenderRequest["resolveRoute"] = (
    rawUrl,
    rangeHeader,
  ) => {
    const url = rawUrl.split("#", 1)[0]!;
    const parsed = URL.parse(url);
    if (parsed === null) return null;
    const rawPath = safeUnquote(parsed.pathname);
    const logical = rawPath.startsWith("/embedded")
      ? rawPath.slice("/embedded".length) || "/"
      : rawPath;
    if (logical === "/") {
      return {
        status: 200,
        contentType: "text/html",
        body: textEncoder.encode(composedHtml),
      };
    }
    let resource = inliner.embedded.get(url);
    if (resource === undefined && url === at(quotePath(logical))) {
      resource = deliveredResource(
        executing,
        logical,
        (named) => `leaf:${safeUnquote(named)}`,
      );
    }
    if (resource === undefined) return null;
    const kind = embeddedType(resource);
    const rangeMatch =
      rangeHeader !== undefined ? /^bytes=(\d+)-$/.exec(rangeHeader.trim()) : null;
    if (rangeMatch !== null) {
      const start = Number.parseInt(rangeMatch[1]!, 10);
      const size = resource.data.byteLength;
      return {
        status: 206,
        contentType: kind,
        body: resource.data.subarray(start),
        headers: { "Content-Range": `bytes ${start}-${size - 1}/${size}` },
      };
    }
    return { status: 200, contentType: kind, body: resource.data };
  };

  return yield* browser
    .renderStaticDocument({
      origin: DRAWING_ORIGIN,
      composedHtml,
      scriptPath,
      resolveRoute,
    })
    .pipe(
      Effect.mapError((err) =>
        err.kind === "no-browser"
          ? new RefusedError({
              reason:
                `An export draws the page in a browser, and ${err.message} ` +
                "`--runtime` exports the page with Leaf's runtime, which needs none.",
            })
          : new RefusedError({ reason: `The page didn't draw: ${err.message}` }),
      ),
    );
});

export interface ExportResult {
  readonly file: string;
  readonly version: number | null;
  readonly revision: number;
  readonly bytes: number;
}

/**
 * Export one stamped version or `--draft` saved source to `outPath`.
 */
export const cmdExport = Effect.fn("exporting.cmdExport")(function* (
  pageDir: string,
  outPath: string,
  options?: {
    readonly version?: number | undefined;
    readonly draft?: boolean | undefined;
    readonly runtime?: boolean | undefined;
  },
): Effect.fn.Return<
  ExportResult,
  | RefusedError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | RevisionCache
  | ServingRuntime
  | Presence
  | StaticExportBrowser
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const runtime = yield* ServingRuntime;
  const canonicalDir = yield* canonicalPath(pageDir);
  const draft = options?.draft === true;
  let version: number | null = options?.version ?? null;

  if (draft && version !== null) {
    return yield* new RefusedError({
      reason: "--draft and --version cannot be used together",
    });
  }

  let revision: number;
  let url: string;
  let rawEvents: ReadonlyArray<EventRecord>;

  if (draft) {
    const activated = yield* activateSource(canonicalDir).pipe(
      Effect.catchTags({
        EventRefusedError: (err) =>
          Effect.fail(new RefusedError({ reason: err.message })),
        DuplicateEventIdError: (err) =>
          Effect.fail(new RefusedError({ reason: err.message })),
      }),
    );
    if (activated.error !== null) {
      return yield* new RefusedError({ reason: activated.error });
    }
    if (activated.revision === null) {
      return yield* new RefusedError({
        reason: `no active revision in ${canonicalDir}`,
      });
    }
    revision = activated.revision;
    url = "/";
    rawEvents = yield* withPageTransaction(canonicalDir, {}, (tx) =>
      Effect.succeed(tx.events),
    );
  } else {
    const selected = yield* withPageTransaction(canonicalDir, {}, (tx) =>
      Effect.gen(function* () {
        const stamped = versionRevisions(tx.events);
        if (stamped.size === 0) {
          return yield* new RefusedError({
            reason:
              `${canonicalDir} has no stamped version to export; ` +
              "use --draft for the saved source or run `leaf page stamp` first",
          });
        }
        const chosenVersion = version ?? Math.max(...stamped.keys());
        const chosenRev = stamped.get(chosenVersion);
        if (chosenRev === undefined) {
          const list = [...stamped.keys()]
            .sort((a, b) => a - b)
            .map((v) => `v${v}`)
            .join(", ");
          return yield* new RefusedError({
            reason: `v${chosenVersion} is not stamped — stamped: ${list}`,
          });
        }
        return {
          chosenVersion,
          chosenRev,
          events: tx.events,
        };
      }),
    );
    version = selected.chosenVersion;
    revision = selected.chosenRev;
    url = `/versions/v${version}.html`;
    rawEvents = selected.events;
  }

  const loaded = yield* loadRevision(canonicalDir, revision, rawEvents);
  const document = loaded.reading.document;
  if (document.samples.length > 0) {
    return yield* new RefusedError({
      reason:
        "Live samples need a server, so a page that declares one cannot be exported.",
    });
  }

  const executing = yield* runtime.executing(loaded.artifact, canonicalDir);
  const filteredLog = pageLog(rawEvents);
  const filteredData = yield* pageData(canonicalDir, document, executing.registry);

  const snapshot = yield* capturePageSnapshot(canonicalDir, document, revision, {
    url,
    executing,
    process: false,
    log: filteredLog,
    data: filteredData,
    events: rawEvents,
  });

  const html =
    options?.runtime === true
      ? exportDocument({
          executing,
          document,
          state: snapshot.state,
          revision,
          version,
          dataResources: snapshot.dataResources,
        })
      : yield* staticDocument({
          executing,
          document,
          state: snapshot.state,
          revision,
          version,
          dataResources: snapshot.dataResources,
        });

  yield* fs.makeDirectory(pathService.dirname(outPath), { recursive: true });
  // Prepend a UTF-8 BOM so local HTML files open with UTF-8 encoding.
  const bom = new Uint8Array([0xef, 0xbb, 0xbf]);
  const bodyBytes = textEncoder.encode(html);
  const full = new Uint8Array(bom.byteLength + bodyBytes.byteLength);
  full.set(bom, 0);
  full.set(bodyBytes, bom.byteLength);
  yield* fs.writeFile(outPath, full);

  return {
    file: outPath,
    version,
    revision,
    bytes: full.byteLength,
  };
});
