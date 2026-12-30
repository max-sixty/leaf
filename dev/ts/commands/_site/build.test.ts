/**
 * Built-site and edge-shell contracts over one shared `buildSite(..., { checkout: true })`:
 * package selection, immutable asset tree & hard-link deduplication, crawler metadata &
 * social cards, canonical per-example page records, and byte-exact parity between
 * materialized edge shells and the live website HTTP server (`worker/server/http.ts`).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Effect, Equal, Layer, Schema } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { readEvents } from "../../../../server/records/events.ts";
import {
  elementAttrs,
  htmlElements,
  parseSourceDocument,
} from "../../../../server/source/html.ts";
import { LAYER_FILE, readLayerPackagesRaw } from "../../../../server/source/layer.ts";
import { KERNEL_PROTOCOL } from "../../../../server/source/registry.ts";
import {
  latestRevision,
  listRevisions,
  loadRevision,
  revisionEvents,
  versionRevisions,
} from "../../../../server/source/revisions.ts";
import { LiveServingLayer } from "../../../../server/serving-layer.ts";
import { startWebsiteServer } from "../../../../worker/server/http.ts";
import { SITE_MANIFEST, SITE_ORIGIN } from "../../../../worker/server/constants.ts";
import { catalogSources, mediaUrl, SITE_NAV } from "../../lib/docs.ts";
import { pinnedAssets } from "../../lib/leaf-assets.ts";
import {
  authoredMarkup,
  authoredSources,
  dataOperations,
  exampleVersions,
  isDir,
  isFile,
  namedSource,
  PRODUCT_DOCS,
  readEventLines,
  sourcePackages,
} from "../../lib/page-fixtures.ts";
import { armLeafRunner } from "../../lib/arms.ts";
import { fileStem } from "../../lib/paths.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import { assetSite, HOSTED_PACKAGE } from "../../lib/website.ts";
import { buildSite, productPage, publishedSources } from "./build.ts";
import { SiteServingLayer, SOCIAL_CARD } from "./common.ts";

const FEATURE_GALLERY = path.join(
  REPO_ROOT,
  "examples",
  "developer",
  "feature-gallery.html",
);

const FIRST_ANSWER_RE =
  /(<script[^>]*data-lf-initial-state[^>]*>)([\s\S]*?)(<\/script>)/;
const NOSCRIPT_TAIL_RE =
  /(?<=<\/template>)<noscript data-lf-runtime>[\s\S]*<\/noscript>$/;

const PublishedPageSchema = Schema.Struct({
  directory: Schema.String,
  assets: Schema.String,
  kind: Schema.Literals(["product", "example"]),
  layer: Schema.String,
  state: Schema.String,
  states: Schema.Record(Schema.String, Schema.String),
  revisions: Schema.Array(Schema.String),
  title: Schema.String,
  description: Schema.String,
  image: Schema.String,
});

const PublishedManifestSchema = Schema.Struct({
  release: Schema.String,
  scope: Schema.String,
  pages: Schema.Record(Schema.String, PublishedPageSchema),
});

const PublishedStateSchema = Schema.Struct({
  release: Schema.String,
  browser: Schema.Struct({
    views: Schema.Record(Schema.String, Schema.Unknown),
  }),
});

const DataFileSchema = Schema.Struct({
  value: Schema.Unknown,
});

const OwedAnswersSchema = Schema.fromJsonString(
  Schema.Struct({
    activity: Schema.Struct({ answers: Schema.Array(Schema.Unknown) }),
  }),
);

const TestLayer = Layer.mergeAll(
  SiteServingLayer,
  FileLock.layer.pipe(Layer.provideMerge(BunServices.layer)),
);

const runEffect = <A, E>(
  eff: Effect.Effect<A, E, Layer.Success<typeof TestLayer>>,
): Promise<A> => Effect.runPromise(eff.pipe(Effect.provide(TestLayer)));

const siteNav = (name: string): string => {
  const [home, leaf] = SITE_NAV[0]!;
  const [gallery, examples] = SITE_NAV[1]!;
  return (
    '<nav class="example-nav" aria-label="Site">' +
    `<a class="brand" href="${home}">${leaf}</a>` +
    `<a href="${gallery}#example-${name}">${examples}</a></nav>`
  );
};

const readPngDimensions = (
  filePath: string,
): readonly [width: number, height: number] => {
  const bytes = fs.readFileSync(filePath);
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
};

const stripFirstAnswer = (document: string, label: string): string => {
  const match = FIRST_ANSWER_RE.exec(document);
  expect(match, `${label}: document carries no state answer`).not.toBeNull();
  return (
    document.slice(0, match!.index + match![1]!.length) +
    document.slice(match!.index + match![1]!.length + match![2]!.length)
  );
};

const activeRevisionDir = (
  pageDir: string,
): Effect.Effect<string, unknown, Layer.Success<typeof TestLayer>> =>
  Effect.gen(function* () {
    const events = yield* readEvents(pageDir);
    const active = latestRevision(events);
    expect(active, `${pageDir} has no published revision`).not.toBeNull();
    const activation = revisionEvents(events).get(active!)?.["activation"];
    expect(typeof activation).toBe("string");
    return `revisions/${String(activation)}`;
  });

const recordContains = (
  candidate: Readonly<Record<string, unknown>>,
  seeded: Readonly<Record<string, unknown>>,
): boolean =>
  Object.entries(seeded).every(
    ([key, value]) =>
      Object.hasOwn(candidate, key) && Equal.equals(candidate[key], value),
  );

describe("built site and edge shells", () => {
  let tmpRoot = "";
  let site = "";
  let assets = "";
  let manifest: typeof PublishedManifestSchema.Type;
  let pages: Array<string> = [];

  beforeAll(async () => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "leaf-built-site-test-"));
    site = path.join(tmpRoot, "site");
    await runEffect(buildSite(site, { checkout: true }));
    assets = assetSite(site);
    manifest = Schema.decodeUnknownSync(PublishedManifestSchema)(
      JSON.parse(fs.readFileSync(path.join(assets, SITE_MANIFEST), "utf8")),
    );
    pages = publishedSources();
    expect(pages).toContain(FEATURE_GALLERY);
  }, 2_000_000);

  afterAll(() => {
    if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
  }, 30_000);

  it("product pages and examples select only their source packages plus hosted-agent", async () => {
    const productDocs = authoredSources(REPO_ROOT, [PRODUCT_DOCS]);
    const targets: Array<readonly [source: string, target: string]> = [
      ...productDocs.map(
        (doc) => [doc, productPage(site, path.basename(doc))] as const,
      ),
      ...pages.map(
        (page) => [page, path.join(site, "examples", fileStem(page))] as const,
      ),
    ];

    await runEffect(
      Effect.forEach(targets, ([source, target]) =>
        Effect.gen(function* () {
          expect(fs.readFileSync(source, "utf8"), path.basename(source)).not.toContain(
            'href="/theme.css"',
          );
          const recorded = (yield* readLayerPackagesRaw(target)) ?? [];
          const expected = [...(yield* sourcePackages(source)), HOSTED_PACKAGE];
          expect(
            recorded.map((name) => path.basename(name)),
            path.basename(source),
          ).toEqual(expected.map((name) => path.basename(name)));
        }),
      ),
    );
  });

  it("the asset site is the live immutable half of each page", async () => {
    const {
      pinned,
      frontPage,
      triageRev,
      explorerRev,
      indexRev,
      galleryRevisions,
      galleryRevNames,
      galleryLatest,
    } = await runEffect(
      Effect.gen(function* () {
        const pinnedDir = yield* pinnedAssets();
        const indexSource = yield* namedSource("index");
        const front = yield* authoredMarkup(indexSource);
        const tRev = yield* activeRevisionDir(
          path.join(site, "examples", "triage-board"),
        );
        const eRev = yield* activeRevisionDir(
          path.join(site, "examples", "data-explorer"),
        );
        const iRev = yield* activeRevisionDir(productPage(site, "index.html"));
        const galleryDir = path.join(site, "examples", "feature-gallery");
        const galleryEvents = yield* readEvents(galleryDir);
        const revList = listRevisions(galleryEvents);
        const revMap = revisionEvents(galleryEvents);
        return {
          pinned: pinnedDir,
          frontPage: front,
          triageRev: tRev,
          explorerRev: eRev,
          indexRev: iRev,
          galleryRevisions: revList,
          galleryRevNames: revList.map((r) =>
            String(revMap.get(r)?.["activation"] ?? ""),
          ),
          galleryLatest: latestRevision(galleryEvents),
        };
      }),
    );

    const socialCard = path.join(pinned, SOCIAL_CARD);
    const productMedia = new Map<string, string>();
    for (const source of [
      socialCard,
      ...catalogSources().map((page) =>
        path.join(pinned, "examples", `example-${fileStem(page)}.jpg`),
      ),
    ]) {
      const url = mediaUrl(source);
      if (source === socialCard || frontPage.includes(url)) {
        productMedia.set(path.basename(url), source);
      }
    }
    expect(new Set(fs.readdirSync(path.join(assets, "media")))).toEqual(
      new Set(productMedia.keys()),
    );
    for (const [name, source] of productMedia) {
      expect(fs.readFileSync(path.join(assets, "media", name))).toEqual(
        fs.readFileSync(source),
      );
    }

    const exampleRoot = path.join(assets, "examples", "triage-board");
    const document = fs.readFileSync(path.join(exampleRoot, "index.html"), "utf8");
    const release = manifest.release;
    const assetRoot = manifest.pages["/examples/triage-board"]!.assets;
    const exampleLayer = path.join(exampleRoot, triageRev);
    expect(document).toContain('data-lf-server="published"');
    expect(document).toContain(`data-lf-release="${release}"`);
    expect(document).toContain(`src="${assetRoot}/${triageRev}/leaf.js"`);
    expect(document).not.toContain("sitenote.js");
    expect(isFile(path.join(exampleLayer, "runtime", "check-api.js"))).toBe(true);
    expect(isFile(path.join(exampleLayer, "registry.json"))).toBe(true);
    expect(
      fs
        .readdirSync(path.join(exampleRoot, "versions"))
        .filter((f) => /^v.*\.html$/.test(f)).length,
    ).toBeGreaterThan(0);
    expect(
      fs
        .readdirSync(path.join(exampleRoot, "revisions"))
        .filter((f) => /^r.*\.html$/.test(f)).length,
    ).toBeGreaterThan(0);
    for (const privatePath of ["data", "events.jsonl"]) {
      expect(fs.existsSync(path.join(exampleRoot, privatePath))).toBe(false);
    }

    // Captured page widget's public runtime import is bound to the page's release address.
    const explorerRoot = path.join(assets, "examples", "data-explorer");
    const explorer = manifest.pages["/examples/data-explorer"]!;
    const explorerWidget = fs.readFileSync(
      path.join(explorerRoot, explorerRev, "page", "widgets", "lf-planet-explorer.js"),
      "utf8",
    );
    expect(explorerWidget).toContain(
      `from "${explorer.assets}/${explorerRev}/runtime/effect-widget.js"`,
    );

    // Repeated immutable payload bytes share one inode across pages.
    const firstCopy = path.join(assets, indexRev, "runtime", "widget-api.js");
    const secondCopy = path.join(exampleLayer, "runtime", "widget-api.js");
    expect(fs.readFileSync(firstCopy)).toEqual(fs.readFileSync(secondCopy));
    expect(fs.statSync(firstCopy, { bigint: true }).ino).toBe(
      fs.statSync(secondCopy, { bigint: true }).ino,
    );

    const gallery = manifest.pages["/examples/feature-gallery"]!;
    expect(new Set(Object.keys(gallery.states))).toEqual(
      new Set(galleryRevisions.map(String)),
    );
    expect(gallery.revisions).toEqual(galleryRevNames);
    for (const name of gallery.revisions) {
      expect(
        isDir(path.join(assets, "examples", "feature-gallery", "revisions", name)),
      ).toBe(true);
    }
    expect(manifest.scope.startsWith(`${KERNEL_PROTOCOL}.`)).toBe(true);
    expect(gallery.state).toBe(gallery.states[String(galleryLatest)]);
    for (const [revision, statePath] of Object.entries(gallery.states)) {
      const state = Schema.decodeUnknownSync(PublishedStateSchema)(
        JSON.parse(
          fs.readFileSync(path.join(assets, statePath.replace(/^\/+/, "")), "utf8"),
        ),
      );
      expect(Object.hasOwn(state.browser.views, revision)).toBe(true);
      expect(state.release).toBe(release);
    }
  });

  it("a crawler is given one canonical page per route with 1200x630 product cards", () => {
    const sitemap = fs.readFileSync(path.join(assets, "sitemap.xml"), "utf8");
    const robots = fs.readFileSync(path.join(assets, "robots.txt"), "utf8");

    expect(robots).toContain(`Sitemap: ${SITE_ORIGIN}/sitemap.xml`);
    expect(robots).toContain("Content-Signal: search=yes, ai-input=yes, ai-train=yes");
    expect(robots).not.toContain("Disallow");

    const listed = new Set(
      [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]!),
    );
    const expectedRoutes = new Set(
      Object.keys(manifest.pages).map(
        (route) => `${SITE_ORIGIN}${route === "/" ? "" : route}/`,
      ),
    );
    expect(listed).toEqual(expectedRoutes);

    for (const [route, page] of Object.entries(manifest.pages)) {
      const pageRoot = route === "/" ? "" : route;
      const destination = path.join(assets, pageRoot.replace(/^\/+/, ""));
      const htmlIn = (sub: string) =>
        fs
          .readdirSync(path.join(destination, sub))
          .filter((name) => name.endsWith(".html"))
          .sort()
          .map((name) => path.join(destination, sub, name));
      const documents = [
        path.join(destination, "index.html"),
        ...htmlIn("versions"),
        ...htmlIn("revisions"),
      ];
      expect(documents.length, route).toBeGreaterThan(1);

      const canonical = `<link rel="canonical" href="${pageRoot}/" data-lf-runtime>`;
      for (const documentPath of documents) {
        const html = fs.readFileSync(documentPath, "utf8");
        const headEnd = html.indexOf("</head>");
        expect(headEnd, `${documentPath}: missing </head>`).toBeGreaterThan(-1);
        const head = html.slice(0, headEnd);
        expect(head, documentPath).toContain(canonical);
        expect(head, documentPath).toContain(`content="${SITE_ORIGIN}${page.image}"`);
        const parsed = parseSourceDocument(html);
        const headEl = [...htmlElements(parsed.tree)].find(
          (el) => el.tagName === "head",
        );
        expect(headEl, `${documentPath}: missing <head>`).toBeDefined();
        const ogTitle = [...htmlElements(headEl!)].find((el) => {
          if (el.tagName !== "meta") return false;
          const attrs = elementAttrs(el);
          return attrs["property"] === "og:title";
        });
        expect(ogTitle, documentPath).toBeDefined();
        expect(elementAttrs(ogTitle!)["content"], documentPath).toBe(page.title);
      }

      if (page.kind === "product") {
        expect(
          readPngDimensions(path.join(assets, page.image.replace(/^\/+/, ""))),
          route,
        ).toEqual([1200, 630]);
      }
    }
  });

  it("every published page keeps its canonical page record", async () => {
    const runLeaf = armLeafRunner(REPO_ROOT);
    const decoder = new TextDecoder();

    await runEffect(
      Effect.forEach(pages, (source) =>
        Effect.gen(function* () {
          const stem = fileStem(source);
          const pageDir = path.join(site, "examples", stem);
          const versions = exampleVersions(source);
          const events = yield* readEvents(pageDir);
          const mappings = versionRevisions(events);
          const operations = yield* dataOperations(source, runLeaf);
          const nav = siteNav(stem);

          expect([...mappings.keys()], stem).toEqual(
            Array.from({ length: versions.length }, (_, i) => i + 1),
          );

          let lastPublished = "";
          const navPattern = new RegExp(`<body\\b[^>]*>${RegExp.escape(nav)}`);
          for (let i = 0; i < versions.length; i++) {
            const authored = versions[i]!;
            const revision = mappings.get(i + 1)!;
            const loaded = yield* loadRevision(pageDir, revision, events);
            const published = decoder.decode(loaded.artifact.html);
            expect(published, authored).toMatch(navPattern);
            expect(
              published.replace(nav, ""),
              `${path.basename(authored)} changed otherwise than by the site's routes`,
            ).toBe(fs.readFileSync(authored, "utf8"));
            lastPublished = published;
          }
          expect(fs.readFileSync(path.join(pageDir, "index.html"), "utf8"), stem).toBe(
            lastPublished,
          );

          const seed = path.join(path.dirname(source), `${stem}.jsonl`);
          const acks = events.filter((event) => event["kind"] === "ack");
          if (isFile(seed)) {
            let cursor = 0;
            for (const seeded of readEventLines(seed)) {
              let found = false;
              while (cursor < events.length) {
                const candidate = events[cursor]!;
                cursor += 1;
                if (recordContains(candidate, seeded)) {
                  found = true;
                  break;
                }
              }
              expect(found, `${path.basename(seed)} is not in the published log`).toBe(
                true,
              );
            }
            expect(acks, stem).toHaveLength(1);
            expect(acks[0]!["through"], stem).toBe(Number(acks[0]!["seq"]) - 1);
            // A visitor's first input hands the demo agent every answer the page owes, so
            // one left open in the page's own history is worked on at each visit.
            const { activity } = yield* Schema.decodeEffect(OwedAnswersSchema)(
              yield* runLeaf(["page", "state", pageDir]),
            );
            expect(
              activity.answers,
              `${path.basename(seed)} owes these: add the task_status that ended each`,
            ).toEqual([]);
          } else {
            expect(acks, stem).toEqual([]);
          }

          const dataDir = path.join(pageDir, "data");
          const storedData = isDir(dataDir)
            ? Object.fromEntries(
                fs
                  .readdirSync(dataDir)
                  .filter((name) => name.endsWith(".json"))
                  .map((name) => {
                    const parsed = Schema.decodeUnknownSync(DataFileSchema)(
                      JSON.parse(fs.readFileSync(path.join(dataDir, name), "utf8")),
                    );
                    return [name.slice(0, -".json".length), parsed.value] as const;
                  }),
              )
            : {};
          const expectedData = Object.fromEntries(
            operations.map((op) => [op.source, op.value] as const),
          );
          expect(storedData, stem).toEqual(expectedData);

          for (const required of ["events.jsonl", LAYER_FILE]) {
            expect(
              isFile(path.join(pageDir, required)),
              `${path.basename(source)}: no ${required}`,
            ).toBe(true);
          }
          for (const sub of ["media", "revisions"]) {
            expect(
              fs.readdirSync(path.join(pageDir, sub)).length,
              `${path.basename(source)}: ${sub}/ is empty`,
            ).toBeGreaterThan(0);
          }
          const topEntries = fs.readdirSync(pageDir);
          expect(
            topEntries.filter(
              (name) =>
                (name.startsWith("service") || name.startsWith("preview")) &&
                name.endsWith(".json"),
            ),
            stem,
          ).toEqual([]);
          expect(fs.existsSync(path.join(pageDir, "versions")), stem).toBe(false);
        }),
      ),
    );
  });

  it("the edge shell matches the document and runtime the live website server serves", async () => {
    const sessionRoot = fs.mkdtempSync(path.join(tmpRoot, "edge-parity-"));
    const sessionSite = path.join(sessionRoot, "site");
    const stateRoot = path.join(sessionRoot, "state");
    fs.cpSync(site, sessionSite, { recursive: true });

    const assetRoot = manifest.pages["/examples/triage-board"]!.assets;
    const board = path.join(assets, "examples", "triage-board");
    const historical: Array<string> = [];
    for (const dir of ["versions", "revisions"]) {
      for (const name of fs
        .readdirSync(path.join(board, dir))
        .filter((f) => f.endsWith(".html"))
        .sort()) {
        historical.push(`examples/triage-board/${dir}/${name}`);
      }
    }
    expect(
      historical.length,
      "the example publishes no version or revision documents",
    ).toBeGreaterThan(0);

    const revision = await runEffect(
      activeRevisionDir(path.join(site, "examples", "triage-board")),
    );
    const routes: Array<readonly [route: string, relative: string]> = [
      ["/", "index.html"],
      ["/examples/triage-board/", "examples/triage-board/index.html"],
      [
        `${assetRoot}/${revision}/runtime/check-api.js`,
        `examples/triage-board/${revision}/runtime/check-api.js`,
      ],
      ...historical.map((rel) => [`/${rel}`, rel] as const),
    ];

    const configLayer = ConfigProvider.layer(
      ConfigProvider.fromEnv({
        env: {
          XDG_STATE_HOME: stateRoot,
          XDG_CONFIG_HOME: path.join(stateRoot, "config"),
        },
      }),
    );
    const serverLayer = LiveServingLayer.pipe(
      Layer.provideMerge(configLayer),
      Layer.provideMerge(BunServices.layer),
    );
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const server = yield* startWebsiteServer({
            siteRoot: sessionSite,
            host: "127.0.0.1",
            port: 0,
          });
          yield* Effect.promise(async () => {
            for (const [route, relative] of routes) {
              const response = await fetch(`${server.origin}${route}`);
              expect(response.status, `${route}: HTTP ${response.status}`).toBe(200);
              const servedBytes = Buffer.from(await response.arrayBuffer());
              const materializedBytes = fs.readFileSync(path.join(assets, relative));
              if (relative.endsWith(".html")) {
                const served = stripFirstAnswer(
                  servedBytes
                    .toString("utf8")
                    .replace(/data-lf-server="[^"]+"/, 'data-lf-server="published"'),
                  `served ${route}`,
                );
                const rawMaterialized = materializedBytes.toString("utf8");
                expect(
                  NOSCRIPT_TAIL_RE.test(rawMaterialized),
                  `${route}: missing <noscript> fallback`,
                ).toBe(true);
                const materialized = stripFirstAnswer(
                  rawMaterialized.replace(NOSCRIPT_TAIL_RE, ""),
                  `materialized ${route}`,
                );
                expect(materialized, route).toBe(served);
              } else {
                expect(materializedBytes.equals(servedBytes), route).toBe(true);
              }
            }
          });
        }),
      ).pipe(Effect.provide(serverLayer)),
    );
  });
});
