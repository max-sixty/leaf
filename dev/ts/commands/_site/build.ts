/**
 * Assemble the published site (https://leaf.page/) into `.tmp/site` (`leaf-dev site build`).
 *
 * Product pages (`docs/*.html`), worked examples (`examples/*.html`), and developer
 * galleries (`examples/developer/*.html`) become complete Leaf page directories with
 * their packages, versions, companion data/files/media, and admitted seed logs. Each
 * page's immutable edge live shell is materialized into `.tmp/site-assets` alongside
 * `robots.txt`, `sitemap.xml`, and `_leaf/site.json`, then verified by `checkLinks`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Console, Effect } from "effect";
import { CliError, Command, Flag } from "effect/cli";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { errorMessage } from "../../../../server/platform/refusals.ts";
import { readEnv, sortJsonValue } from "../../../../server/platform/util.ts";
import { readEvents } from "../../../../server/records/events.ts";
import { withPageTransaction } from "../../../../server/records/transaction.ts";
import { DRAFTS_RECORD } from "../../../../server/serving/drafts.ts";
import { mediaName } from "../../../../server/serving/media.ts";
import {
  BROWSER_DIRS,
  LAYER_TOP_FILES,
  RENDER_PROBES_DIR,
  ServingRuntime,
} from "../../../../server/serving/runtime.ts";
import {
  elementAttrs,
  type HtmlElement,
  type HtmlNode,
  isHtmlElement,
  parseSourceDocument,
} from "../../../../server/source/html.ts";
import { readPageCandidate } from "../../../../server/source/layer.ts";
import { KERNEL_PROTOCOL } from "../../../../server/source/registry.ts";
import {
  captureCandidateArtifact,
  listRevisions,
  revisionEvents,
} from "../../../../server/source/revisions.ts";
import { extractJsImports } from "../../../../server/source/scripts.ts";
import { MEDIA_DIR, MEDIA_TYPES } from "../../../../server/source/urls.ts";
import { recordName } from "../../../../server/storage/files.ts";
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
import { assetsCheckout, pinnedAssets, pinnedCopy } from "../../lib/leaf-assets.ts";
import { runChecked } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  assetSite,
  FILM,
  HOSTED_PACKAGE,
  installTree,
  type LeafRunner,
  makeLeafRunner,
  SITE,
  siteLock,
  SiteServingLayer,
  SOCIAL_CARD,
} from "./common.ts";
import { prepareDistribution } from "./distribution.ts";

const BUNDLE_RUNTIME = path.join(REPO_ROOT, "worker", "bundle-runtime.mjs");
const STORE_FORMAT = path.join(REPO_ROOT, "worker", "src", "store-format.json");
const WORKED_EXAMPLES = "examples";
const DEVELOPER_GALLERIES = path.join(WORKED_EXAMPLES, "developer");
const PRODUCT_DOCS = "docs";
const CORPUS = path.join(WORKED_EXAMPLES, "corpus.html");
const DEFAULT_PACKAGES = path.join(REPO_ROOT, WORKED_EXAMPLES, "layer.json");
const PAGE_FILES_DIR = "files";
const PRIOR_VERSION_RE = /\.v([1-9][0-9]*)$/;
const SESSION_ROUTE_DIRS = [
  MEDIA_DIR,
  "revisions",
  "versions",
  RENDER_PROBES_DIR,
] as const;
const MUTABLE_PAGE_NAMES = new Set([
  "index.html",
  "data",
  "layer.json",
  "events.jsonl",
  "observations.jsonl",
  "files.json",
  "drafts.json",
  "service.json",
  "reader.json",
  "preview.json",
]);

const toPosix = (p: string): string => p.split(path.sep).join("/");
const isFile = (p: string): boolean =>
  fs.statSync(p, { throwIfNoEntry: false })?.isFile() ?? false;
const isDir = (p: string): boolean =>
  fs.statSync(p, { throwIfNoEntry: false })?.isDirectory() ?? false;

const safeDecode = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const walkFiles = (root: string): Array<string> => {
  if (!isDir(root)) return [];
  return fs
    .readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort();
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

const productSources = (): Array<string> => {
  const dir = path.join(REPO_ROOT, PRODUCT_DOCS);
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".html"))
    .sort()
    .map((name) => path.join(dir, name));
};

const productRoute = (source: string): string => {
  const stem = path.parse(source).name;
  return stem === "index" ? "/" : `/${stem}/`;
};

const productPage = (out: string, sourceName: string): string =>
  path.join(out, "_leaf", "pages", path.parse(sourceName).name);

const publishedSources = (root: string = REPO_ROOT): Array<string> => {
  const examplesDir = path.join(root, WORKED_EXAMPLES);
  const devDir = path.join(root, DEVELOPER_GALLERIES);
  const corpus = path.join(root, CORPUS);
  const listHtml = (dir: string) =>
    isDir(dir)
      ? fs
          .readdirSync(dir)
          .filter((name) => name.endsWith(".html"))
          .sort()
          .map((name) => path.join(dir, name))
      : [];
  return [...listHtml(examplesDir), ...listHtml(devDir)].filter((p) => p !== corpus);
};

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

const layerManifest = (source: string, includeOwn: boolean): string | null => {
  const dir = path.dirname(source);
  const candidates = includeOwn
    ? [
        path.join(dir, `${path.parse(source).name}.layer.json`),
        path.join(dir, "layer.json"),
      ]
    : [path.join(dir, "layer.json")];
  if (toPosix(dir).endsWith(`/${DEVELOPER_GALLERIES}`)) {
    candidates.push(path.join(path.dirname(dir), "layer.json"));
  }
  return candidates.find(isFile) ?? null;
};

export const sourcePackages = (source: string): Array<string> =>
  JSON.parse(
    fs.readFileSync(layerManifest(source, true) ?? DEFAULT_PACKAGES, "utf8"),
  ) as Array<string>;

export const packageSelectionArgs = (packages: ReadonlyArray<string>): Array<string> =>
  packages.length > 0
    ? packages.flatMap((pkg) => ["--package", pkg])
    : ["--no-packages"];

const mediaSource = Effect.fn("site.build.mediaSource")(function* (source: string) {
  const own = path.join(path.dirname(source), MEDIA_DIR);
  if (isDir(own)) return own;
  let manifest = layerManifest(source, false);
  if (manifest === null) {
    const checkout = assetsCheckout(source);
    if (checkout !== null) {
      manifest = path.join(checkout, path.relative(REPO_ROOT, DEFAULT_PACKAGES));
    }
  }
  if (manifest === null) return own;
  const beside = path.join(path.dirname(manifest), MEDIA_DIR);
  if (isDir(beside)) return beside;
  return (yield* pinnedCopy(beside)) ?? own;
});

const exampleVersions = (
  source: string,
): Effect.Effect<Array<string>, CliError.UserError> =>
  Effect.gen(function* () {
    const dir = path.dirname(source);
    const stem = path.parse(source).name;
    const versionsDir = path.join(dir, "versions");
    const priors: Array<readonly [number, string]> = [];
    if (isDir(versionsDir)) {
      const prefix = `${stem}.v`;
      for (const name of fs.readdirSync(versionsDir)) {
        if (!name.startsWith(prefix) || !name.endsWith(".html")) continue;
        const match = PRIOR_VERSION_RE.exec(path.parse(name).name);
        if (match?.[1]) {
          priors.push([Number.parseInt(match[1], 10), path.join(versionsDir, name)]);
        }
      }
    }
    priors.sort((a, b) => a[0] - b[0]);
    const numbers = priors.map(([n]) => n);
    if (!numbers.every((n, i) => n === i + 1)) {
      return yield* userError(
        `${path.basename(source)}: prior versions must run v1 to v${numbers.length} without a gap, found [${numbers.join(", ")}]`,
      );
    }
    return [...priors.map(([, p]) => p), source];
  });

const fileBindingsFor = (
  source: string,
): Effect.Effect<Readonly<Record<string, string>>, CliError.UserError> =>
  Effect.gen(function* () {
    const parsed = path.parse(source);
    const companion = path.join(parsed.dir, `${parsed.name}.files.json`);
    if (!isFile(companion)) return {};
    const filesDir = path.join(parsed.dir, `${parsed.name}.files`);
    const bindings = JSON.parse(fs.readFileSync(companion, "utf8")) as Record<
      string,
      string
    >;
    for (const [binding, rel] of Object.entries(bindings)) {
      if (!isFile(path.join(filesDir, rel))) {
        return yield* userError(
          `${companion}: ${binding} names ${rel}, not in ${filesDir}`,
        );
      }
    }
    return bindings;
  });

const pageFileTrees = (source: string, assets: string): Array<string> => {
  const parsed = path.parse(source);
  const companion = path.join(parsed.dir, `${parsed.name}.page`);
  const checkout = assetsCheckout(companion);
  const stored =
    checkout !== null ? path.join(assets, path.relative(checkout, companion)) : null;
  return [stored, companion].filter(
    (tree): tree is string => tree !== null && isDir(tree),
  );
};

interface CaptureSpec {
  readonly file?: string;
  readonly asset?: string;
  readonly lines?: string;
  readonly format?: string;
}

const dataOperations = Effect.fn("site.build.dataOperations")(function* (
  source: string,
  run: LeafRunner,
) {
  const parsed = path.parse(source);
  const companion = path.join(parsed.dir, `${parsed.name}.data.json`);
  if (!isFile(companion)) {
    return [] as Array<{ readonly source: string; readonly value: unknown }>;
  }
  const raw = JSON.parse(fs.readFileSync(companion, "utf8")) as Record<string, unknown>;
  const captures = (raw["$captures"] ?? {}) as Record<string, CaptureSpec>;
  const ops: Array<{ readonly source: string; readonly value: unknown }> = [];

  for (const [name, spec] of Object.entries(captures)) {
    let target: string | null = null;
    if (spec.asset !== undefined) {
      target = yield* pinnedCopy(path.join(parsed.dir, spec.asset));
    } else if (spec.file !== undefined) {
      target = path.join(parsed.dir, spec.file);
    }
    if (target === null) {
      return yield* userError(`${companion}: capture ${name} has no file or asset`);
    }
    const text = fs.readFileSync(target, "utf8");
    let value: unknown;
    if (spec.format === "json") {
      value = JSON.parse(text);
    } else if (spec.format === "unified-diff") {
      if (spec.lines !== undefined) {
        return yield* userError(
          `${target}: a unified-diff capture takes the whole patch, not lines ${spec.lines}`,
        );
      }
      const scriptDir = path.join(REPO_ROOT, "packages", "diff", "scripts");
      const script = fs
        .readdirSync(scriptDir)
        .find((f) => f.startsWith("patch_manifest."));
      if (!script) {
        return yield* userError(`patch_manifest script not found in ${scriptDir}`);
      }
      value = JSON.parse(
        yield* run(["package", "run", "diff", script], { input: text }),
      );
    } else if (spec.lines !== undefined) {
      const [startStr, endStr] = spec.lines.split(":");
      const start = Number.parseInt(startStr!, 10);
      const end = Number.parseInt(endStr!, 10);
      const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
      const selected = lines.slice(start - 1, end);
      if (selected.length !== end - start + 1) {
        return yield* userError(
          `${target}: lines ${spec.lines} run past the file's end`,
        );
      }
      value = selected.join("");
    } else {
      value = text;
    }
    ops.push({ source: name, value });
  }

  for (const [name, value] of Object.entries(raw)) {
    if (name !== "$captures") ops.push({ source: name, value });
  }
  return ops;
});

/** Materialize missing `/media/<hash>.<ext>` refs from `assets` discovered by capture. */
const importReferencedMedia = Effect.fn("site.build.importReferencedMedia")(function* (
  pageDir: string,
  documents: ReadonlyArray<string>,
  run: LeafRunner,
  assets: string,
) {
  const candidate = yield* readPageCandidate(pageDir).pipe(
    Effect.mapError(asUserError),
  );
  if (candidate === null) return;
  const runtime = yield* ServingRuntime;
  const publicModules = new Set(runtime.source.keys());
  const missing = new Set<string>();

  for (const html of documents) {
    const result = yield* captureCandidateArtifact(
      pageDir,
      parseSourceDocument(html),
      candidate.registry,
      new Set(),
      publicModules,
    ).pipe(Effect.result);
    if (result._tag === "Failure" && result.failure._tag === "RefusedError") {
      for (const finding of result.failure.findings ?? []) {
        if (finding.code === "missing-media") {
          const ref = finding.values["ref"];
          if (typeof ref === "string" && ref.startsWith(`/${MEDIA_DIR}/`)) {
            missing.add(ref.slice(MEDIA_DIR.length + 2));
          }
        }
      }
    }
  }
  if (missing.size === 0) return;

  const index = new Map<string, string>();
  for (const candidateFile of walkFiles(assets)) {
    const ext = path.extname(candidateFile).toLowerCase();
    if (!Object.hasOwn(MEDIA_TYPES, ext)) continue;
    index.set(mediaName(fs.readFileSync(candidateFile), ext), candidateFile);
  }
  for (const name of missing) {
    const match = index.get(name);
    if (match !== undefined && !isFile(path.join(pageDir, MEDIA_DIR, name))) {
      yield* run(["page", "media", pageDir, match]);
    }
  }
});

/** Admit leading seed events in-process via `withPageTransaction` + `appendAdmitted`. */
const admitSeedEvents = Effect.fn("site.build.admitSeedEvents")(function* (
  pageDir: string,
  events: ReadonlyArray<Record<string, unknown>>,
  seedPath: string,
  options: { readonly stamped: boolean; readonly acknowledge: boolean },
) {
  return yield* withPageTransaction(pageDir, {}, (tx) =>
    Effect.gen(function* () {
      const newest = listRevisions(tx.events).at(-1) ?? 0;
      let admitted = 0;
      for (const event of events) {
        const rev = typeof event["revision"] === "number" ? event["revision"] : newest;
        if (options.stamped && rev > newest) break;
        yield* tx.appendAdmitted(event);
        admitted++;
      }
      if (options.acknowledge && tx.events.length > 0) {
        const through = tx.events.at(-1)!.seq;
        if (through > tx.cursor) {
          yield* tx.appendAdmitted({ kind: "ack", author: "page", through });
        }
      }
      return admitted;
    }),
  ).pipe(
    Effect.mapError((cause) =>
      userError(`admitting ${seedPath}: ${errorMessage(cause)}`, cause),
    ),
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
  const packages = [...sourcePackages(source), HOSTED_PACKAGE];
  yield* run(["page", "init", ...packageSelectionArgs(packages), target]);

  for (const tree of pageFileTrees(source, assets)) {
    fs.cpSync(tree, path.join(target, "page"), { recursive: true });
  }
  const parsed = path.parse(source);
  const boundDir = path.join(parsed.dir, `${parsed.name}.files`);
  if (isDir(boundDir)) {
    fs.cpSync(boundDir, path.join(target, PAGE_FILES_DIR), { recursive: true });
  }
  for (const [binding, rel] of Object.entries(yield* fileBindingsFor(source))) {
    yield* run([
      "file",
      "bind",
      target,
      binding,
      path.join(target, PAGE_FILES_DIR, rel),
    ]);
  }

  const versions = yield* exampleVersions(source);
  const markupByVersion = new Map<string, string>();
  for (const version of versions) {
    const raw =
      composedProduct !== undefined && version === source
        ? composedProduct
        : fs.readFileSync(version, "utf8");
    markupByVersion.set(
      version,
      composedProduct !== undefined ? raw : withSiteNav(parsed.name, raw),
    );
  }
  fs.writeFileSync(
    path.join(target, "index.html"),
    markupByVersion.get(source)!,
    "utf8",
  );
  const media = yield* mediaSource(source);
  if (isDir(media)) {
    fs.cpSync(media, path.join(target, MEDIA_DIR), { recursive: true });
  }
  yield* importReferencedMedia(target, [...markupByVersion.values()], run, assets);
  for (const op of yield* dataOperations(source, run)) {
    yield* run(["data", "set", target, op.source, "--file", "-"], {
      input: JSON.stringify(op.value),
    });
  }

  const seedPath = path.join(parsed.dir, `${parsed.name}.jsonl`);
  const hasSeed = isFile(seedPath);
  const pending: Array<Record<string, unknown>> = hasSeed
    ? fs
        .readFileSync(seedPath, "utf8")
        .split("\n")
        .filter((line) => line.trim().length > 0)
        .map((line) => JSON.parse(line) as Record<string, unknown>)
    : [];

  for (let i = 0; i < versions.length; i++) {
    const version = versions[i]!;
    const last = i === versions.length - 1;
    fs.writeFileSync(
      path.join(target, "index.html"),
      markupByVersion.get(version)!,
      "utf8",
    );
    yield* run([
      "page",
      "stamp",
      target,
      "--text",
      last ? "As published" : "Earlier draft",
    ]);
    if (hasSeed && (pending.length > 0 || last)) {
      const admitted = yield* admitSeedEvents(target, pending, seedPath, {
        stamped: !last,
        acknowledge: last,
      });
      pending.splice(0, admitted);
    }
  }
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
    const stem = path.parse(source).name;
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
      const stem = path.parse(source).name;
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
    .pipe(Effect.mapError(asUserError));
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
