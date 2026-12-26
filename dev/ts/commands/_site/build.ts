/**
 * Assemble the published site (https://leaf.page/) into `.tmp/site` (`leaf-dev site build`).
 *
 * Product pages (`docs/*.html`), worked examples (`examples/*.html`), and developer
 * galleries (`examples/developer/*.html`) become complete Leaf page directories via
 * `dev/ts/lib/page-fixtures.ts`. Each page's immutable edge live shell is materialized
 * into `.tmp/site-assets` alongside `robots.txt`, `sitemap.xml`, and `_leaf/site.json`,
 * then verified by `checkLinks`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Console, Effect } from "effect";
import { CliError, Command, Flag } from "effect/cli";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { ExitStatusError } from "../../../../server/platform/refusals.ts";
import { readEnv, sortJsonValue } from "../../../../server/platform/util.ts";
import { readEvents } from "../../../../server/records/events.ts";
import { DRAFTS_RECORD } from "../../../../server/serving/drafts.ts";
import { mediaName } from "../../../../server/serving/media.ts";
import {
  BROWSER_DIRS,
  LAYER_TOP_FILES,
  RENDER_PROBES_DIR,
} from "../../../../server/serving/runtime.ts";
import {
  elementAttrs,
  type HtmlElement,
  type HtmlNode,
  isHtmlElement,
  parseSourceDocument,
} from "../../../../server/source/html.ts";
import { KERNEL_PROTOCOL } from "../../../../server/source/registry.ts";
import { revisionEvents } from "../../../../server/source/revisions.ts";
import { extractJsImports } from "../../../../server/source/scripts.ts";
import { MEDIA_DIR } from "../../../../server/source/urls.ts";
import {
  DATA_DIR,
  PAGE_STATE_FILES,
  recordName,
} from "../../../../server/storage/files.ts";
import { sha256Hex } from "../../../../server/storage/state-home.ts";
import { initialState, writeLiveShell } from "../../../../worker/server/live-shell.ts";
import {
  pageRoutes,
  publishedPage,
  readSiteManifest,
  releasedPath,
  SITE_MANIFEST,
  SITE_ORIGIN,
  siteMetadata,
} from "../../../../worker/server/manifest.ts";
import { asUserError, userError } from "../../lib/cli.ts";
import { pinnedAssets } from "../../lib/leaf-assets.ts";
import {
  authoredSources,
  DEVELOPER_GALLERIES,
  fileStem,
  isDir,
  isFile,
  type LeafRunner,
  preparePage,
  PRODUCT_DOCS,
  readFixture,
  walkFiles,
  WORKED_EXAMPLES,
} from "../../lib/page-fixtures.ts";
import { runChecked } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  assetSite,
  FILM,
  HOSTED_PACKAGE,
  installTree,
  makeLeafRunner,
  SITE,
  siteLock,
  SiteServingLayer,
  SOCIAL_CARD,
} from "./common.ts";
import { prepareDistribution } from "./distribution.ts";

const BUNDLE_RUNTIME = path.join(REPO_ROOT, "worker", "bundle-runtime.mjs");
const STORE_FORMAT = path.join(REPO_ROOT, "worker", "src", "store-format.json");
const SESSION_ROUTE_DIRS = [
  MEDIA_DIR,
  "revisions",
  "versions",
  RENDER_PROBES_DIR,
] as const;
const MUTABLE_PAGE_NAMES = new Set(["index.html", DATA_DIR, ...PAGE_STATE_FILES]);

const toPosix = (p: string): string => p.split(path.sep).join("/");

const safeDecode = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

export const walkHtmlElements = (root: {
  readonly childNodes: ReadonlyArray<HtmlNode>;
}): Array<HtmlElement> => {
  const found: Array<HtmlElement> = [];
  const stack: Array<HtmlNode> = [...root.childNodes].reverse();
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (!isHtmlElement(node)) continue;
    found.push(node);
    for (let i = node.childNodes.length - 1; i >= 0; i--) {
      stack.push(node.childNodes[i]!);
    }
  }
  return found;
};

const hasClass = (attrs: Readonly<Record<string, string>>, cls: string): boolean =>
  (attrs["class"] ?? "").split(/\s+/).includes(cls);

const productSources = (): Array<string> => authoredSources(REPO_ROOT, [PRODUCT_DOCS]);

const productRoute = (source: string): string => {
  const stem = fileStem(source);
  return stem === "index" ? "/" : `/${stem}/`;
};

const productPage = (out: string, sourceName: string): string =>
  path.join(out, "_leaf", "pages", fileStem(sourceName));

const publishedSources = (root: string = REPO_ROOT): Array<string> =>
  authoredSources(root, [WORKED_EXAMPLES, DEVELOPER_GALLERIES]);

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

const mediaUrl = (source: string): string =>
  `/${MEDIA_DIR}/${mediaName(fs.readFileSync(source), path.extname(source))}`;

const catalogPreview = (assets: string, name: string): string =>
  path.join(assets, "examples", `example-${name}.jpg`);

/** Extract `<title>` and `<meta name="description">` from a published page. */
const documentMetadata = (
  sourcePath: string,
): Effect.Effect<readonly [string, string], CliError.UserError> =>
  Effect.gen(function* () {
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
      return yield* userError(
        `${sourcePath}: a published page needs a <title> and a description`,
      );
    }
    return [doc.title, description] as const;
  });

/** Open an example's markup with the site's first two routes inside `<body>`. */
const withSiteNav = (name: string, markup: string): string => {
  const doc = parseSourceDocument(markup);
  const start = doc.authoring.wrapperTags.body?.[1];
  if (start === undefined) {
    throw new Error(`no <body> start tag in example ${name}`);
  }
  const nav =
    '<nav class="example-nav" aria-label="Site">' +
    '<a class="brand" href="/">leaf</a>' +
    `<a href="/examples/#example-${name}">Examples</a></nav>`;
  return markup.slice(0, start) + nav + markup.slice(start);
};

/** Compose all product documents through their canonical Python owner (`leaf_dev.docs`) once. */
const composeProductDocs = Effect.fn("site.build.composeProductDocs")(function* (
  sources: ReadonlyArray<string>,
  assets: string,
) {
  if (sources.length === 0) return new Map<string, string>();
  const script = [
    "import json, sys",
    "from pathlib import Path",
    "from leaf_dev import docs",
    "assets = Path(sys.argv[1])",
    "out = {}",
    "for raw in sys.argv[2:]:",
    "    p = Path(raw)",
    "    out[raw] = docs.compose(p, p.read_text(encoding='utf-8'), assets=assets)",
    "sys.stdout.write(json.dumps(out))",
  ].join("\n");
  const raw = yield* runChecked("uv", [
    "run",
    "--frozen",
    "python",
    "-c",
    script,
    assets,
    ...sources,
  ]);
  return new Map<string, string>(
    Object.entries(JSON.parse(raw) as Record<string, string>),
  );
});

const prepareSitePage = Effect.fn("site.build.prepareSitePage")(function* (options: {
  readonly source: string;
  readonly target: string;
  readonly run: LeafRunner;
  readonly assets: string;
  readonly composedProduct?: string;
}) {
  const { source, target, run, assets, composedProduct } = options;
  const fixture = yield* readFixture(source, {
    assets,
    extraPackages: [HOSTED_PACKAGE],
    runLeaf: run,
  });
  const stem = fileStem(source);
  yield* preparePage(target, fixture, run, {
    assets,
    currentNote: "As published",
    ...(composedProduct !== undefined
      ? { composedMarkup: composedProduct }
      : { dress: (raw) => withSiteNav(stem, raw) }),
  });
});

const socialImages = (
  assets: string,
  sources?: ReadonlyArray<string>,
): Readonly<Record<string, string>> => {
  const catalog = "/examples";
  const images: Record<string, string> = {
    "": mediaUrl(path.join(assets, SOCIAL_CARD)),
  };
  const catalogList = catalogSources();
  const selected =
    sources === undefined
      ? catalogList
      : (() => {
          const catalogSet = new Set(catalogList);
          return sources.filter((source) => catalogSet.has(source));
        })();
  for (const source of selected) {
    const stem = fileStem(source);
    images[`${catalog}/${stem}`] = catalog + mediaUrl(catalogPreview(assets, stem));
  }
  return images;
};

const writeCrawlerDirectives = (
  assets: string,
  routes: ReadonlyArray<string>,
): void => {
  fs.writeFileSync(
    path.join(assets, "robots.txt"),
    "User-agent: *\n" +
      "Content-Signal: search=yes, ai-input=yes, ai-train=yes\n" +
      "Allow: /\n" +
      `\nSitemap: ${SITE_ORIGIN}/sitemap.xml\n`,
    "utf8",
  );
  const locations = routes
    .map(
      (route) =>
        `  <url><loc>${SITE_ORIGIN}${route.replace(/\/+$/, "")}/</loc></url>\n`,
    )
    .join("");
  fs.writeFileSync(
    path.join(assets, "sitemap.xml"),
    '<?xml version="1.0" encoding="utf-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      `${locations}</urlset>\n`,
    "utf8",
  );
};

/** Hard-link identical build outputs without changing public paths. */
const deduplicateTree = (
  root: string,
  mutableNames: ReadonlySet<string> = new Set(),
): void => {
  const canonical = new Map<string, string>();
  for (const file of walkFiles(root)) {
    const base = path.basename(file);
    const parent = path.basename(path.dirname(file));
    if (mutableNames.has(recordName(base)) || mutableNames.has(parent)) continue;
    const body = fs.readFileSync(file);
    const key = `${body.byteLength}:${sha256Hex(body)}`;
    const existing = canonical.get(key);
    if (existing === undefined) {
      canonical.set(key, file);
      continue;
    }
    const a = fs.statSync(existing, { bigint: true });
    const b = fs.statSync(file, { bigint: true });
    if (a.dev === b.dev && a.ino === b.ino) continue;
    fs.unlinkSync(file);
    fs.linkSync(existing, file);
  }
};

const localTargets = (html: string): Array<string> => {
  const doc = parseSourceDocument(html);
  const found: Array<string> = [];
  for (const el of walkHtmlElements(doc.tree)) {
    const attrs = elementAttrs(el);
    for (const name of ["href", "src", "srcset"] as const) {
      const value = attrs[name];
      if (!value) continue;
      if (name === "srcset") {
        if (value.trimStart().startsWith("data:")) continue;
        for (const candidate of value.split(",")) {
          const url = candidate.trim().split(/\s+/)[0];
          if (url) found.push(url);
        }
      } else {
        found.push(value);
      }
    }
  }
  const targets: Array<string> = [];
  for (const link of found) {
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(link) || link.startsWith("//")) continue;
    const pathname = link.split("#", 1)[0]!.split("?", 1)[0]!;
    if (!pathname) continue;
    targets.push(safeDecode(pathname));
  }
  return targets;
};

/** Verify every local HTML href/src, release-addressed JS import, and og:image resolves. */
export const checkLinks = Effect.fn("site.build.checkLinks")(function* (out: string) {
  const assets = assetSite(out);
  const manifest = yield* readSiteManifest(out).pipe(Effect.mapError(asUserError));
  const routes = yield* pageRoutes(out, manifest.pages).pipe(
    Effect.mapError(asUserError),
  );

  const resolves = (rawUrl: string): boolean => {
    let urlPath = safeDecode(rawUrl.split("#", 1)[0]!.split("?", 1)[0]!);
    const mapped = releasedPath(manifest.pages, urlPath);
    if (mapped !== null) {
      const matched = publishedPage(routes, mapped);
      if (matched === null) return false;
      const [, , inside] = matched;
      if (inside === "/" || inside === "/api" || inside.startsWith("/api/"))
        return false;
      urlPath = mapped;
    }
    if (urlPath === "/_leaf" || urlPath.includes("/_leaf/")) return false;
    let target = path.join(assets, ...urlPath.replace(/^\/+/, "").split("/"));
    if (isDir(target)) target = path.join(target, "index.html");
    return isFile(target);
  };

  const dead: Array<string> = [];
  const allFiles = walkFiles(assets);

  for (const file of allFiles) {
    if (!file.endsWith(".html")) continue;
    const publicPage = `/${toPosix(path.relative(assets, file))}`;
    for (const target of localTargets(fs.readFileSync(file, "utf8"))) {
      const publicTarget = new URL(target, `https://leaf.invalid${publicPage}`)
        .pathname;
      if (!resolves(publicTarget)) dead.push(`${publicPage} → ${target}`);
    }
  }

  const releasePrefix = `/_leaf-release/${manifest.release}/`;
  const readInodes = new Set<string>();
  for (const file of allFiles) {
    if (!file.endsWith(".js")) continue;
    const st = fs.statSync(file, { bigint: true });
    const inodeKey = `${st.dev}:${st.ino}`;
    if (readInodes.has(inodeKey)) continue;
    readInodes.add(inodeKey);
    const publicModule = `/${toPosix(path.relative(assets, file))}`;
    const seenTargets = new Set<string>();
    for (const target of extractJsImports(fs.readFileSync(file, "utf8"))) {
      if (seenTargets.has(target)) continue;
      seenTargets.add(target);
      if (target.startsWith(releasePrefix) && !resolves(target)) {
        dead.push(`${publicModule} → ${target}`);
      }
    }
  }

  for (const route of Object.keys(manifest.pages).sort()) {
    const page = manifest.pages[route]!;
    if (!resolves(page.image)) dead.push(`${route} → ${page.image} (og:image)`);
  }

  if (dead.length > 0) {
    return yield* userError(
      `the site would publish links that reach nothing:\n  ${dead.join("\n  ")}`,
    );
  }
});

/** Run `work` across pages, one to a core: each page reads and writes only its own directory. */
const eachPage = <T, A, E, R>(
  pages: Iterable<T>,
  work: (page: T) => Effect.Effect<A, E, R>,
) => Effect.forEach(pages, work, { concurrency: os.availableParallelism() });

/** Materialize the public edge asset tree from the prepared private pages in `out`. */
const publishLiveShells = Effect.fn("site.build.publishLiveShells")(function* (
  out: string,
  pages: ReadonlyMap<string, string>,
  images: Readonly<Record<string, string>>,
) {
  const hasher = new Bun.CryptoHasher("sha256");
  for (const file of walkFiles(out)) {
    hasher.update(toPosix(path.relative(out, file)));
    hasher.update(new Uint8Array([0]));
    hasher.update(fs.readFileSync(file));
    hasher.update(new Uint8Array([0]));
  }
  const release = (yield* readEnv("LEAF_SITE_RELEASE")) ?? hasher.digest("hex");
  const assets = assetSite(out);
  fs.rmSync(assets, { recursive: true, force: true });
  fs.mkdirSync(path.join(assets, "_leaf", "state"), { recursive: true });

  const storeFormat = fs.readFileSync(STORE_FORMAT, "utf8").trim();
  const entries = yield* eachPage(pages.entries(), ([pageRoot, pageDir]) =>
    Effect.gen(function* () {
      const destination = path.join(
        assets,
        ...pageRoot.replace(/^\/+/, "").split("/").filter(Boolean),
      );
      const key =
        pageRoot === ""
          ? "root"
          : pageRoot.replace(/^\/+|\/+$/g, "").replaceAll("/", "--");
      const assetRoot = `/_leaf-release/${release}/${key}`;
      const kind = pageRoot.startsWith("/examples/") ? "example" : "product";

      const events = yield* readEvents(pageDir).pipe(Effect.mapError(asUserError));
      const revisions = [...revisionEvents(events).entries()];
      const states: Record<string, string> = {};
      const readings = new Map<number, unknown>();
      let lastStatePath = "";
      let lastLayerIdentity = "";

      for (const [revision] of revisions) {
        const statePath = `/_leaf/state/${key}--r${revision}.json`;
        const state = yield* initialState(pageDir, release, revision).pipe(
          Effect.mapError(asUserError),
        );
        readings.set(revision, state);
        const stateFile = path.join(
          assets,
          ...statePath.replace(/^\/+/, "").split("/"),
        );
        fs.writeFileSync(stateFile, JSON.stringify(state), "utf8");
        states[String(revision)] = statePath;
        lastStatePath = statePath;
        lastLayerIdentity = state.layer.identity;
      }

      const [title, description] = yield* documentMetadata(
        path.join(pageDir, "index.html"),
      );
      const image = images[pageRoot] ?? images[""]!;
      const entry = {
        directory: toPosix(path.relative(out, pageDir)),
        assets: assetRoot,
        kind,
        layer: lastLayerIdentity,
        state: lastStatePath,
        states,
        revisions: revisions.map(([, ev]) => String(ev["activation"] ?? "")),
        title,
        description,
        image,
      };
      yield* writeLiveShell({
        pageDir,
        destination,
        readings,
        pageRoot,
        releaseId: release,
        assetRoot,
        head: siteMetadata(pageRoot, { title, description, image }),
      }).pipe(Effect.mapError(asUserError));
      return [pageRoot || "/", entry] as const;
    }),
  );

  const manifestPages = Object.fromEntries(entries);
  const manifest = {
    release,
    scope: `${KERNEL_PROTOCOL}.${storeFormat}`,
    drafts_format: DRAFTS_RECORD.format,
    routes: {
      layer: [...BROWSER_DIRS],
      session: [...SESSION_ROUTE_DIRS],
      files: [...LAYER_TOP_FILES],
    },
    pages: manifestPages,
  };

  writeCrawlerDirectives(assets, Object.keys(manifestPages).sort());
  const manifestText = `${JSON.stringify(sortJsonValue(manifest), null, 2)}\n`;
  for (const tree of [out, assets]) {
    const manifestFile = path.join(tree, SITE_MANIFEST);
    fs.mkdirSync(path.dirname(manifestFile), { recursive: true });
    fs.writeFileSync(manifestFile, manifestText, "utf8");
  }
  deduplicateTree(assets);
  deduplicateTree(out, MUTABLE_PAGE_NAMES);
});

/** Prepare private pages and materialize their edge shells into `out`. */
export const publishPages = Effect.fn("site.build.publishPages")(function* (
  out: string,
  run: LeafRunner,
  assets: string,
  options: {
    readonly includeProducts: boolean;
    readonly sources?: ReadonlyArray<string>;
  },
) {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });

  const products = options.includeProducts ? productSources() : [];
  const composed = yield* composeProductDocs(products, assets);
  const workItems: ReadonlyArray<{
    readonly source: string;
    readonly product: boolean;
  }> = [
    ...products.map((source) => ({ source, product: true })),
    ...(options.sources ?? publishedSources()).map((source) => ({
      source,
      product: false,
    })),
  ];

  const entries = yield* eachPage(workItems, ({ source, product }) =>
    Effect.gen(function* () {
      if (product) {
        const target = productPage(out, path.basename(source));
        const root = productRoute(source).replace(/\/+$/, "");
        yield* prepareSitePage({
          source,
          target,
          run,
          assets,
          composedProduct: composed.get(source)!,
        });
        yield* run(["page", "check", target]);
        return [root, target] as const;
      }
      const stem = fileStem(source);
      const target = path.join(out, "examples", stem);
      yield* prepareSitePage({ source, target, run, assets });
      yield* Console.log(`  ${stem}`);
      return [`/examples/${stem}`, target] as const;
    }),
  );

  const pages = new Map(entries);
  if (options.includeProducts) {
    // Only the site metadata names this image, so the fixture didn't import it.
    yield* run(["page", "media", pages.get("")!, path.join(assets, SOCIAL_CARD)]);
  }
  yield* publishLiveShells(out, pages, socialImages(assets, options.sources));
});

const bundlePublishedRuntime = Effect.fn("site.build.bundlePublishedRuntime")(
  function* (out: string) {
    const assets = assetSite(out);
    yield* runChecked("node", [BUNDLE_RUNTIME, assets], {
      label: "website runtime bundle",
    });
    deduplicateTree(assets);
  },
);

/** Build one site into `out` (with `checkout: true` using checkout's source runtime). */
export const buildSite = Effect.fn("site.build.buildSite")(function* (
  out: string,
  options?: { readonly assets?: string; readonly checkout?: boolean },
) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const fileLock = yield* FileLock;
  yield* fileLock
    .withLock(siteLock(out), () =>
      Effect.gen(function* () {
        const assets = options?.assets ?? (yield* pinnedAssets());
        let run: LeafRunner;
        if (options?.checkout) {
          run = makeLeafRunner(REPO_ROOT);
        } else {
          const install = installTree(out);
          fs.rmSync(install, { recursive: true, force: true });
          yield* prepareDistribution(install);
          run = makeLeafRunner(install);
        }
        yield* publishPages(out, run, assets, { includeProducts: true });
        const filmSrc = path.join(assets, FILM);
        const filmDest = path.join(assetSite(out), path.basename(FILM));
        fs.copyFileSync(filmSrc, filmDest);
        // The Worker sends the film in parts and can't ask the asset server for its size.
        fs.writeFileSync(
          path.join(assetSite(out), "_headers"),
          `/${path.basename(FILM)}\n  Leaf-File-Size: ${fs.statSync(filmDest).size}\n  Accept-Ranges: bytes\n`,
          "utf8",
        );
        yield* checkLinks(out);
        if (!options?.checkout) yield* bundlePublishedRuntime(out);
      }),
    )
    .pipe(
      Effect.mapError((err) =>
        err instanceof ExitStatusError ? err : asUserError(err),
      ),
    );
});

export const buildCommand = Command.make(
  "build",
  {
    output: Flag.String("output").pipe(
      Flag.withDescription("Build destination (default: .tmp/site)."),
      Flag.withDefault(SITE),
    ),
    checkout: Flag.Boolean("checkout").pipe(
      Flag.withDescription(
        "Build with this checkout's source runtime instead of a prepared installation.",
      ),
      Flag.withDefault(false),
    ),
  },
  Effect.fn(function* ({ output, checkout }) {
    const resolved = path.resolve(output);
    yield* buildSite(resolved, { checkout }).pipe(Effect.provide(SiteServingLayer));
    const pageCount = walkFiles(resolved).filter((f) => f.endsWith(".html")).length;
    yield* Console.log(`✓ ${pageCount} pages → ${resolved} and ${assetSite(resolved)}`);
  }),
).pipe(Command.withDescription("Build leaf.page and its edge assets."));
