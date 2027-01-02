/**
 * Offline & static single-file HTML export.
 *
 * Exports the saved source, or a stamped version, without conversation history
 * (`pageLog`, `pageData`), either as a self-contained gzipped runtime bundle
 * (`--runtime`, `exportDocument`) or as a script-free browser-rendered HTML snapshot
 * (`staticDocument`).
 *
 * People open a copy and edit its words, so every copy ends in a digest of itself
 * (`sealOf`), and an export replaces only a file that still matches its own.
 */
import {
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Result,
} from "effect";
import { Base64 } from "effect/encoding";
import { BOUND_FILE_RE } from "../../browser/runtime/shared/bound-file";
import { isExecutableScript } from "../../browser/runtime/shared/script-kind";
import type { FileLock, FileLockError, LockTimeoutError } from "../platform/file-lock";
import { noteFindings } from "../platform/command-result";
import { documentEntries } from "../platform/document-entries";
import { launchBrowser } from "../platform/playwright";
import { RefusedError, type StructuredFinding } from "../platform/refusals";
import { activateSource } from "../records/activation";
import type { EventRecord } from "../records/events";
import { withPageTransaction } from "../records/transaction";
import {
  RENDER_VIEWPORT,
  scopedRenderPage,
  startNearWork,
  tryPlaywright,
  waitUntilReady,
} from "../render/probes";
import {
  type Address,
  composeDocument,
  deliveredResource,
  deliveryAddress,
  rebaseCss,
  runtimeElement,
  runtimeSettings,
  spliceText,
} from "../serving/delivery";
import {
  UNSCRIPTED_LOCK,
  UNSTARTED_CSS,
  jsonScript,
} from "../serving/document-markers";
import { parseByteRange } from "../serving/http-policy";
import {
  type ExecutingArtifact,
  ServingRuntime,
  type ServingResource,
} from "../serving/runtime";
import { randomHex } from "../platform/util";
import { agentFindings } from "../agents/page-ops";
import { Presence } from "../agents/presence";
import type { ServedState } from "../serving/served-state";
import { type StoredData, dataBindings, dataOf, readData } from "../source/data";
import {
  type HtmlElement,
  type HtmlNode,
  type SourceDocument,
  annotationMode,
  elementAttrs,
  isHtmlElement,
  isHtmlTemplate,
  parseSourceDocument,
  sha256Digest,
} from "../source/html";
import { isShippedPackage, resolvePackages } from "../source/layer";
import type { ComposedRegistry } from "../source/registry";
import { RevisionCache, loadRevision, versionRevisions } from "../source/revisions";
import { writesFormula } from "../source/passages";
import { extractJsImportSpans } from "../source/scripts";
import {
  decodeUtf8Strict,
  dependencyReference,
  posixNormPath,
  quotePath,
  safeUnquote,
} from "../source/urls";
import { canonicalPath, pluginRoot, statIfExists } from "../storage/files";
import { capturePageSnapshot } from "./snapshot";

const textEncoder = new TextEncoder();

// Chrome connects to an address as it navigates there, before `page.route` answers, so
// this names the machine itself: any other name goes to the DNS server or the proxy.
const DRAWING_ORIGIN = "http://leaf.localhost";
const DRAWING_EMBEDDED = `${DRAWING_ORIGIN}/embedded/`;

const PUT_LIVE_FIELDS: ReadonlySet<string> = new Set([
  "id",
  "seq",
  "ts",
  "attention",
  "revision",
  "activation",
  "replaced",
  "invalidated",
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

/** What `static-export.js` puts on the page it copies. */
declare const __leafStaticExport: {
  unfold(): Promise<number>;
  refold(): Promise<void>;
  document(): Promise<string>;
};

/** What a request the drawn page makes is answered with, or null for no such file. */
type DrawnRoute = (
  url: string,
  rangeHeader: string | undefined,
) => {
  readonly status: number;
  readonly contentType: string;
  readonly body: Uint8Array;
  readonly headers?: Record<string, string>;
} | null;

/** Draw the page `route` answers in a browser and copy it as it then stands. */
const drawStatic = Effect.fn("exporting.drawStatic")(
  function* (route: DrawnRoute) {
    const pathService = yield* Path.Path;
    const scriptPath = pathService.join(
      yield* pluginRoot(),
      "server",
      "pages",
      "static-export.js",
    );
    const { browser } = yield* launchBrowser({ engine: "chromium" }).pipe(
      Effect.mapError(
        (err) =>
          new RefusedError({
            reason:
              `An export draws the page in a browser, and ${err.message} ` +
              "`--runtime` exports the page with Leaf's runtime, which needs none.",
          }),
      ),
    );
    const page = yield* scopedRenderPage(browser, { viewport: RENDER_VIEWPORT });
    const ready = waitUntilReady(page, null, { fixedServer: true });
    yield* tryPlaywright(() => page.addInitScript({ path: scriptPath }));
    yield* tryPlaywright(() =>
      page.route(`${DRAWING_ORIGIN}/**`, async (asked) => {
        const request = asked.request();
        const answer = route(
          request.url().split("#", 1)[0]!,
          request.headers()["range"],
        );
        if (answer === null) await asked.abort("namenotresolved");
        else await asked.fulfill({ ...answer, body: Buffer.from(answer.body) });
      }),
    );
    yield* tryPlaywright(() => page.goto(`${DRAWING_ORIGIN}/`, { waitUntil: "load" }));
    yield* ready;
    // No script is left in the file to finish what waits for the reader to come near.
    yield* startNearWork(page, null, { fixedServer: true });
    while (
      (yield* tryPlaywright(() => page.evaluate(() => __leafStaticExport.unfold()))) > 0
    ) {
      yield* ready;
    }
    yield* tryPlaywright(() => page.evaluate(() => __leafStaticExport.refold()));
    yield* ready;
    return yield* tryPlaywright(() =>
      page.evaluate(() => __leafStaticExport.document()),
    );
  },
  Effect.scoped,
  Effect.catchTag(
    ["PageNotReadyError", "PlaywrightOpError", "ProbeTimeoutError"],
    (err) =>
      Effect.fail(new RefusedError({ reason: `The page didn't draw: ${err.message}` })),
  ),
);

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

abstract class ExportAssets {
  readonly resource: ResourceReader;

  constructor(resource: ResourceReader) {
    this.resource = resource;
  }

  abstract embed(resource: ServingResource, identity?: string): string | undefined;

  address = (reference: string): string | undefined =>
    BOUND_FILE_RE.test(reference)
      ? this.boundFile(reference)
      : this.embedReference(reference, []);

  /** A bound file stays with the page's server, and `shutFileLinks`
   *  (`shared/copied-controls.ts`) finds the links to it by this address. */
  boundFile(reference: string): string | undefined {
    return reference;
  }

  stylesheet = (logicalPath: string): string => this.css(logicalPath, []);

  /** The stylesheet at `path`, with what it names embedded. `importers` are the sheets
   *  it is imported through, and one that imports any of them again gets it empty. */
  private css(path: string, importers: ReadonlyArray<string>): string {
    const { data, mime } = this.resource(path);
    if (mime !== "text/css") {
      throw new Error(`export stylesheet has MIME ${mime}: ${path}`);
    }
    const text = Result.getOrElse(decodeUtf8Strict(data), () => "");
    return rebaseCss(text, path, (reference) =>
      this.embedReference(reference, [...importers, path]),
    );
  }

  private embedReference(
    reference: string,
    importers: ReadonlyArray<string>,
  ): string | undefined {
    const path = splitPathFromRef(reference);
    const resource = this.resource(path);
    if (resource.mime !== "text/css") {
      return withFragment(this.embed(resource), reference);
    }
    const css = importers.includes(path) ? "" : this.css(path, importers);
    return withFragment(
      this.embed({ data: textEncoder.encode(css), mime: "text/css" }),
      reference,
    );
  }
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
  override boundFile(): undefined {
    return undefined;
  }

  embed(resource: ServingResource): string | undefined {
    return resource.mime === "text/css" ? dataUrlOf(resource) : undefined;
  }
}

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
  readonly remote: ReadonlyArray<string>;
} => {
  const decoded = decodeUtf8Strict(data);
  if (Result.isFailure(decoded)) return { data, targets: [], remote: [] };
  const source = decoded.success;
  const spans = extractJsImportSpans(source);
  const targets: Array<string> = [];
  const remote: Array<string> = [];
  const edits: Array<readonly [number, number, string]> = [];
  for (const [start, end] of spans) {
    const rawSpec = source.slice(start + 1, end - 1);
    const resolved = resolveModuleSpecifier(rawSpec, base);
    if (resolved === null) {
      const reference = dependencyReference(rawSpec, base, { module: true });
      if (Result.isSuccess(reference) && reference.success === null) {
        remote.push(rawSpec);
      }
      continue;
    }
    targets.push(resolved);
    const nextSpec = rewrite(resolved);
    edits.push([start, end, JSON.stringify(nextSpec)]);
  }
  if (edits.length === 0) return { data, targets, remote };
  return { data: textEncoder.encode(spliceText(source, edits)), targets, remote };
};

const moduleUrls = (
  executing: ExecutingArtifact,
  document: SourceDocument,
  inliner: AssetInliner,
): {
  readonly urls: Record<string, string>;
  readonly remote: ReadonlyArray<StructuredFinding>;
} => {
  const required = new Set<string>(
    document.lfElements.map((rec) => `/widgets/${rec.tag}.js`),
  );
  const aliases: Record<string, string> = {};
  for (const [alias, target] of Object.entries(executing.widgetAliases)) {
    if (required.has(alias)) aliases[alias] = target;
  }
  const pending: Array<string> = [
    ...documentEntries(annotationMode(document)).map((path) => `/${path}`),
    ...Object.values(aliases),
  ];

  const enqueue = (logical: string): void => {
    const resolved = executing.widgetAliases[logical] ?? logical;
    if (executing.resources.has(resolved)) {
      if (resolved !== logical) aliases[logical] = resolved;
      pending.push(resolved);
    }
  };

  // Include page-authored script module dependencies.
  for (const script of document.externalScripts) {
    const resolved = Result.getOrNull(
      dependencyReference(script.attrs["src"] ?? "", "/index.html", { module: true }),
    );
    if (resolved !== null) enqueue(resolved);
  }
  for (const script of document.inlineScripts) {
    if (!isExecutableScript(script.attrs)) continue;
    for (const [start, end] of extractJsImportSpans(script.body)) {
      const resolved = resolveModuleSpecifier(
        script.body.slice(start + 1, end - 1),
        "/index.html",
      );
      if (resolved !== null) enqueue(resolved);
    }
  }

  const urls: Record<string, string> = {};
  const remote: Array<StructuredFinding> = [];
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
    if (!logical.startsWith("/page/")) {
      for (const specifier of bound.remote) {
        remote.push(agentFindings.layerImportRemote(logical, specifier));
      }
    }
    urls[logical] = inliner.embed({ data: bound.data, mime: resource.mime }, logical);
  }
  for (const [alias, target] of Object.entries(aliases)) {
    if (target in urls) urls[alias] = urls[target]!;
  }
  return { urls, remote };
};

/**
 * Filter `events` down to only page-state mutations, versions, and activations,
 * stripping all messages, threads, sessions, and version notes.
 */
export const pageLog = (
  events: ReadonlyArray<EventRecord>,
): ReadonlyArray<EventRecord> => {
  const widgetStateIds = new Set<string>();
  for (const ev of events) {
    const meaning = ev.meaning;
    if (
      ev.kind === "action" &&
      Predicate.isObject(meaning) &&
      meaning["scope"] === "page"
    ) {
      widgetStateIds.add(ev.id);
    }
  }

  const putLiveFieldSet = new Set<string>(PUT_LIVE_FIELDS);
  const out: Array<EventRecord> = [];
  for (const raw of events) {
    let next: Record<string, unknown>;
    if (raw.kind === "version") {
      next = { ...raw, text: " " };
    } else if (raw.activation !== undefined) {
      next = { author: "page", kind: "activation" };
      for (const [key, value] of Object.entries(raw)) {
        if (putLiveFieldSet.has(key)) next[key] = value;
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

/** The maths font Leaf ships for a computer with none (`browser/runtime/shared/formulas.ts`). */
const MATH_FONT = "/vendor/stix-two-math.woff2";

/** Whether the page may draw a formula. What its author's own script or package draws
 *  can't be read, so a page with either may. */
const mayDrawFormula = Effect.fn("exporting.mayDrawFormula")(function* (
  executing: ExecutingArtifact,
  document: SourceDocument,
  state: ServedState,
) {
  const scripts = [...document.inlineScripts, ...document.externalScripts];
  if (scripts.some(({ attrs }) => isExecutableScript(attrs))) return true;
  const roots = yield* resolvePackages(executing.artifact.packages, executing.pageDir);
  const shipped = yield* Effect.forEach(roots, isShippedPackage);
  return shipped.includes(false) || writesFormula(document, executing.registry, state);
});

const composeOffline = (options: {
  readonly executing: ExecutingArtifact;
  readonly document: SourceDocument;
  readonly state: ServedState;
  readonly revision: number;
  readonly version: number | null;
  readonly resources: ReadonlyMap<string, ServingResource>;
  readonly inliner: AssetInliner;
  readonly modules: Readonly<Record<string, string>>;
}): string => {
  const { executing, document, state, revision, version, resources, inliner, modules } =
    options;
  const embeddedResources: Record<string, string> = {};
  for (const [path, resource] of resources) {
    if (resource.mime !== "application/javascript" && resource.mime !== "text/css") {
      embeddedResources[path] = inliner.embed(resource);
    }
  }
  const shadowAddr = inliner.address("/shadow.css");
  if (shadowAddr !== undefined) embeddedResources["/shadow.css"] = shadowAddr;
  const registryAddr = inliner.address("/registry.json");
  if (registryAddr !== undefined) embeddedResources["/registry.json"] = registryAddr;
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
    reloadDigest: executing.reloadDigest,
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
 * (`--runtime`, `exportDocument`).
 */
const exportDocument = Effect.fn("exporting.exportDocument")(function* (options: {
  readonly executing: ExecutingArtifact;
  readonly document: SourceDocument;
  readonly state: ServedState;
  readonly revision: number;
  readonly version: number | null;
  readonly dataResources: ReadonlyMap<string, ServingResource>;
}) {
  const { executing, document, state, revision, version, dataResources } = options;
  const resources = new Map<string, ServingResource>([
    ...executing.resources,
    ...dataResources,
  ]);
  if (!(yield* mayDrawFormula(executing, document, state))) resources.delete(MATH_FONT);
  const readResource: ResourceReader = (logical) => {
    const res = resources.get(logical);
    if (res === undefined) {
      throw new Error(`missing export resource: ${logical}`);
    }
    return res;
  };
  const inliner = new AssetInliner(readResource);
  const mods = moduleUrls(executing, document, inliner);
  yield* noteFindings(...mods.remote);
  const composed = composeOffline({
    executing,
    document,
    state,
    revision,
    version,
    resources,
    inliner,
    modules: mods.urls,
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
    reloadDigest: executing.reloadDigest,
    resources,
    registry: executing.registry,
    delivery: {
      address: readable.address,
      inlineStylesheet: readable.stylesheet,
      htmlAttributes: { "data-lf-export-pending": "" },
      head:
        "<style>[data-lf-export-pending] body {visibility:hidden}</style>" +
        "<noscript><style>[data-lf-export-pending] body {visibility:visible}</style></noscript>" +
        `<script type="application/gzip" data-lf-export>${packed}</script>`,
    },
  });

  const parsedFallback = parseSourceDocument(fallback);
  const bodyInsertAt = parsedFallback.authoring.wrapperTags.body?.[1] ?? -1;

  const note =
    '<noscript><p role="note">This file needs JavaScript to display embedded ' +
    "images, fonts, and recordings, and its controls are off without it. The captured " +
    `text is shown below.</p>${UNSCRIPTED_LOCK}</noscript>`;
  // The line's wait starts here, past the bundle, which can take longer to arrive.
  const start = `<style data-lf-unstarted>${UNSTARTED_CSS}</style><script>${bootstrap}</script>`;
  if (bodyInsertAt < 0) {
    return `${fallback}${note}${start}`;
  }
  return fallback.slice(0, bodyInsertAt) + note + start + fallback.slice(bodyInsertAt);
});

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
 * Render a script-free static HTML file.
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
  FileSystem.FileSystem | Path.Path
> {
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
    resources,
    inliner,
    modules,
  });

  return yield* drawStatic((url, rangeHeader) => {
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
    const size = resource.data.byteLength;
    const range = parseByteRange(rangeHeader, size);
    if (typeof range === "object") {
      return {
        status: 206,
        contentType: kind,
        body: resource.data.subarray(range.start, range.end),
        headers: { "Content-Range": `bytes ${range.start}-${range.end - 1}/${size}` },
      };
    }
    return { status: 200, contentType: kind, body: resource.data };
  });
});

const SEALED = "<!--leaf-export ";

/** The digest a copy ends in, of its text before it. An editor's ordinary save keeps the
 *  digest, since it may change the line endings or drop the byte order mark. */
const sealOf = (html: string): string => {
  const text = html.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
  return `${SEALED}${sha256Digest(textEncoder.encode(text))}-->`;
};

/** Why an export may not replace `file`, or null where it's a copy as Leaf wrote it. */
const whyKept = (path: string, file: Uint8Array): string | null => {
  if (file.length === 0) return null;
  const text = Result.getOrElse(decodeUtf8Strict(file), () => "");
  const at = text.lastIndexOf(SEALED);
  if (at < 0)
    return `${path} isn't a copy Leaf made, and an export would replace it. Name another file, or move that one away first.`;
  const html = text.slice(0, at);
  if (text.slice(at).trimEnd() === sealOf(html)) return null;
  const revision = /<meta name="lf-revision" content="(\d+)"/.exec(html)?.[1];
  return (
    `${path} was edited after Leaf exported it${revision ? ` from revision ${revision}` : ""}, and an export would lose that. ` +
    "Find what the edit changed in the file's <body>, bring it into the page's source, rename the edited file beside itself, and export again."
  );
};

export interface ExportResult {
  readonly file: string;
  readonly version: number | null;
  readonly revision: number;
  readonly bytes: number;
}

/**
 * Export the saved source, or the stamped `version`, to `outPath`.
 */
export const cmdExport = Effect.fn("exporting.cmdExport")(function* (
  pageDir: string,
  outPath: string,
  options?: {
    readonly version?: number | undefined;
    readonly runtime?: boolean | undefined;
  },
): Effect.fn.Return<
  ExportResult,
  RefusedError | FileLockError | LockTimeoutError | PlatformError.PlatformError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | RevisionCache
  | ServingRuntime
  | Presence
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const runtime = yield* ServingRuntime;
  const canonicalDir = yield* canonicalPath(pageDir);
  const asked = options?.version;

  const there = yield* statIfExists(outPath);
  if (there?.type === "Directory") {
    return yield* new RefusedError({
      reason: `${outPath} is a directory; name the file to write`,
      exitCode: 2,
    });
  }

  // The saved source goes live first, so the file holds what the page then shows.
  let active: number | null = null;
  if (asked === undefined) {
    const activated = yield* activateSource(canonicalDir);
    if (activated.error !== null) {
      return yield* new RefusedError({ reason: activated.error });
    }
    active = activated.revision;
  }
  const rawEvents: ReadonlyArray<EventRecord> = yield* withPageTransaction(
    canonicalDir,
    {},
    (tx) => Effect.succeed(tx.events),
  );
  const stamped = [...versionRevisions(rawEvents)].sort(([a], [b]) => a - b);
  const revision =
    asked === undefined ? active : stamped.find(([version]) => version === asked)?.[1];
  if (revision === undefined || revision === null) {
    const list = stamped.map(([version]) => `v${version}`).join(", ") || "none";
    return yield* new RefusedError({
      reason: `v${asked} is not published — published: ${list}`,
    });
  }
  const version = asked ?? stamped.findLast(([, at]) => at === revision)?.[0] ?? null;
  const kept =
    there?.type === "File" ? whyKept(outPath, yield* fs.readFile(outPath)) : null;
  if (kept !== null) return yield* new RefusedError({ reason: kept });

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
    executing,
    process: false,
    log: filteredLog,
    data: filteredData,
    events: rawEvents,
  });

  const html =
    options?.runtime === true
      ? yield* exportDocument({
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
  const bodyBytes = textEncoder.encode(html + sealOf(html));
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
