/**
 * Revision-binding contracts for `publishPage`: multi-revision `v1`/`v2`
 * capture, nested JS/CSS/SVG URL rewriting, page-local widget override +
 * re-export stub, ignoring broken unactivated candidates, a page at the site's root and
 * one beneath it, browser `registry.json` & import map, and absence of mutable root files.
 */
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { Workspace } from "../../server/agents/test-helpers";
import { cmdInit } from "../../server/pages/vendoring";
import { launchBrowser } from "../../server/platform/playwright";
import { activateSource } from "../../server/records/activation";
import { readEvents } from "../../server/records/events";
import { withPageTransaction } from "../../server/records/transaction";
import { tryPlaywright, waitUntilReady } from "../../server/render/probes";
import { jsonScript } from "../../server/serving/document-markers";
import {
  BROWSER_DIRS,
  RENDER_PROBES_DIR,
  ServingRuntime,
} from "../../server/serving/runtime";
import { REPO_ROOT, readWidgetFixture } from "../../server/source/journey-test-helpers";
import { loadRevision } from "../../server/source/revisions";
import { resourceType } from "../../server/source/urls";
import { startWebsiteServer } from "./http";
import { noscriptFallback, publishPage } from "./live-shell";
import { PAGE_ROUTES } from "./manifest";
import { releaseAssetRoute } from "./protocol";
import { BASIC_PAGE_HTML, WebsiteTestLayer, initPageFixture } from "./test-fixtures";

const textDecoder = new TextDecoder();

const expectedImportMap = (root: string) => ({
  imports: Object.fromEntries(
    [...BROWSER_DIRS, RENDER_PROBES_DIR].map((dir) => [`/${dir}/`, `${root}/${dir}/`]),
  ),
});

/** What the site build says of a page it publishes. */
const CARD = {
  directory: "page",
  kind: "example",
  title: "Study",
  description: "What a user does here.",
  image: "/media/card.png",
} as const;

const withWebsite = it.layer(WebsiteTestLayer, {
  excludeTestServices: true,
  buildPerTest: true,
});

withWebsite("worker/server/live-shell revision binding", (it) => {
  it("omits <noscript> when the template body has no visible fallback nodes", () => {
    expect(
      noscriptFallback(
        '<!doctype html><html><head></head><body><template id="lf-source"><script>1</script></template>',
      ),
    ).toBe("");
  });

  it("unwraps author <noscript> fallback HTML while stripping scripts inside it", () => {
    const out = noscriptFallback(
      '<!doctype html><html><head></head><body><template id="lf-source">' +
        "<noscript><div><p>Enable JS for chart</p><script>bad()</script></div></noscript>" +
        "</template>",
    );
    expect(out).toBe(
      "<noscript data-lf-runtime><div><p>Enable JS for chart</p></div></noscript>",
    );
  });

  it.effect.each([
    { root: "/", key: "root" },
    { root: "/examples/study", key: "examples--study" },
  ])(
    "binds documents and resources to each captured revision (root=$root)",
    ({ root: publicRoot, key }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const { dir: root } = yield* Workspace;
        const pageDir = pathService.join(root, "page");
        const assets = pathService.join(root, "published");
        const destination = pathService.join(assets, publicRoot);

        const writePage = Effect.fnUntraced(function* (rel: string, text: string) {
          const target = pathService.join(pageDir, rel);
          yield* fs.makeDirectory(pathService.dirname(target), { recursive: true });
          yield* fs.writeFileString(target, text);
        });
        const readOut = (rel: string) =>
          fs.readFileString(pathService.join(destination, rel));

        const runtime = yield* ServingRuntime;
        yield* initPageFixture(pageDir, BASIC_PAGE_HTML);

        const seed = yield* loadRevision(pageDir, 1, yield* readEvents(pageDir));
        const seedExec = yield* runtime.executing(seed.artifact, pageDir);
        const optionsEntry = structuredClone(
          seedExec.registry["lf-options"] as Record<string, unknown>,
        );
        optionsEntry["space"] = "wide";

        const source = BASIC_PAGE_HTML.replace(
          "</head>",
          '<script type="module" src="./page/app.js"></script>' +
            '<script type="module">import "./page/nested/value.js";</script>' +
            '<link rel="stylesheet" href="./page/style.css"></head>',
        );
        for (const [rel, text] of [
          [
            "page/app.js",
            'import { value } from "./nested/value.js"; window.result = value;',
          ],
          ["page/nested/value.js", "export const value = 1;"],
          ["page/style.css", '@import "./nested/theme.css";'],
          [
            "page/nested/theme.css",
            'main { background-image: url("../image.svg#paint"); }',
          ],
          ["page/image.svg", '<svg xmlns="http://www.w3.org/2000/svg"/>'],
          ["page/registry.json", JSON.stringify({ "lf-options": optionsEntry })],
          ["index.html", source],
        ] as const) {
          yield* writePage(rel, text);
        }

        const publish = Effect.fnUntraced(function* (version: number) {
          const activation = yield* activateSource(pageDir);
          expect(activation.error).toBeNull();
          const rev = activation.revision!;
          yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "version",
              author: "agent",
              version,
              revision: rev,
              text: "Published",
            }),
          );
          return rev;
        });

        const first = yield* publish(1);

        // Version 2 updates nested JS, adds a page-local widget override, and changes registry + title.
        optionsEntry["space"] = "available";
        for (const [rel, text] of [
          ["page/nested/value.js", "export const value = 2;"],
          [
            "page/widgets/lf-options.js",
            'import { value } from "../nested/value.js"; window.widget = value;',
          ],
          ["page/registry.json", JSON.stringify({ "lf-options": optionsEntry })],
          ["index.html", source.replace("<title>Decision Plan", "<title>Second")],
        ] as const) {
          yield* writePage(rel, text);
        }
        const second = yield* publish(2);

        // Corrupt unactivated candidate files: publishing must ignore them completely.
        for (const rel of [
          "index.html",
          "page/nested/value.js",
          "page/widgets/lf-options.js",
          "page/registry.json",
        ]) {
          yield* writePage(rel, "invalid candidate");
        }

        const entry = yield* publishPage(pageDir, assets, "build", publicRoot, CARD);
        expect(entry.assets).toBe(`/_leaf-release/build/${key}`);

        const events = yield* readEvents(pageDir);

        for (const [version, revision] of [
          [1, first],
          [2, second],
        ] as const) {
          const loaded = yield* loadRevision(pageDir, revision, events);
          const exec = yield* runtime.executing(loaded.artifact, pageDir);
          const relative = `revisions/${loaded.name}`;
          const assetPrefix = `${entry.assets}/${relative}`;

          const doc = yield* readOut(`versions/v${version}.html`);
          expect(yield* readOut(`${relative}.html`)).toBe(doc);
          for (const snippet of [
            `name="lf-revision" content="${revision}" data-lf-runtime`,
            `name="lf-version" content="${version}" data-lf-runtime`,
            `data-lf-entry="${assetPrefix}/leaf.js"`,
            `src="${assetPrefix}/page/app.js"`,
            `href="${assetPrefix}/page/style.css"`,
            `data-lf-probe="${assetPrefix}/registry.json"`,
            `href="${publicRoot.replace(/\/$/, "")}/" data-lf-runtime`,
            textDecoder.decode(exec.resources.get("/runtime/bootstrap.js")!.data),
            jsonScript(expectedImportMap(assetPrefix)),
          ]) {
            expect(doc).toContain(snippet);
          }
          // The revision's own state, as the edge answers it, and as no server's yet.
          const state = yield* fs.readFileString(
            pathService.join(assets, entry.states[String(revision)]!),
          );
          expect(Object.keys(JSON.parse(state).browser.views)).toContain(
            String(revision),
          );
          expect(doc).toContain(
            jsonScript({ status: 200, headers: {}, body: JSON.parse(state) }),
          );

          // Revision-bound browser registry (agent words stripped, per-revision `space`).
          const publishedRegistry = JSON.parse(
            yield* readOut(`${relative}/registry.json`),
          ) as Record<string, Record<string, unknown>>;
          expect(publishedRegistry).toEqual(
            JSON.parse(textDecoder.decode(exec.resources.get("/registry.json")!.data)),
          );
          expect(publishedRegistry["lf-options"]?.["space"]).toBe(
            version === 1 ? "wide" : "available",
          );

          // Rewritten nested JS/CSS/SVG assets.
          expect(yield* readOut(`${relative}/page/nested/value.js`)).toBe(
            `export const value = ${version};`,
          );
          expect(yield* readOut(`${relative}/page/app.js`)).toBe(
            `import { value } from "${assetPrefix}/page/nested/value.js"; window.result = value;`,
          );
          expect(yield* readOut(`${relative}/page/style.css`)).toBe(
            `@import "${assetPrefix}/page/nested/theme.css";`,
          );
          expect(yield* readOut(`${relative}/page/nested/theme.css`)).toBe(
            `main { background-image: url("${assetPrefix}/page/image.svg#paint"); }`,
          );

          // Serving runtime assets live beside the revision (never captured in artifact.resources).
          expect(loaded.artifact.resources.has("/leaf.js")).toBe(false);
          expect(yield* readOut(`${relative}/leaf.js`)).toBe(
            textDecoder.decode(exec.resources.get("/leaf.js")!.data),
          );

          // Version 2 overrides `widgets/lf-options.js` with a re-export stub to `page/widgets/lf-options.js`.
          expect(yield* readOut(`${relative}/widgets/lf-options.js`)).toBe(
            version === 2
              ? `export * from "${assetPrefix}/page/widgets/lf-options.js";\n` +
                  `export { default } from "${assetPrefix}/page/widgets/lf-options.js";\n`
              : textDecoder.decode(exec.resources.get("/widgets/lf-options.js")!.data),
          );
          if (version === 2) {
            expect(yield* readOut(`${relative}/page/widgets/lf-options.js`)).toBe(
              `import { value } from "${assetPrefix}/page/nested/value.js"; window.widget = value;`,
            );
          }
        }

        expect(yield* readOut("index.html")).toBe(yield* readOut("versions/v2.html"));
        for (const mutable of [
          "leaf.js",
          "registry.json",
          "runtime",
          "widgets",
          "page",
          "events.jsonl",
          "data",
        ]) {
          expect(yield* fs.exists(pathService.join(destination, mutable))).toBe(false);
        }
      }),
  );

  it.effect("gives each version its own files, whatever its page's packages were", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const { dir: root } = yield* Workspace;
      const pageDir = pathService.join(root, "page");
      const assets = pathService.join(root, "published");
      const revise = (words: string) =>
        fs
          .writeFileString(
            pathService.join(pageDir, "index.html"),
            BASIC_PAGE_HTML.replace("Ship the", `${words} the`),
          )
          .pipe(Effect.andThen(activateSource(pageDir)));

      // The second revision runs what the first does, and the last another layer.
      yield* initPageFixture(pageDir, BASIC_PAGE_HTML);
      expect((yield* revise("Send")).error).toBeNull();
      yield* cmdInit(pageDir, { selected: ["default", "diagram"] });
      expect((yield* revise("Launch")).error).toBeNull();

      const entry = yield* publishPage(
        pageDir,
        assets,
        "build",
        "/examples/study",
        CARD,
      );
      expect(entry.revisions.length).toBeGreaterThan(2);
      for (const name of entry.revisions) {
        const own = pathService.join(assets, "examples/study/revisions", name);
        expect(yield* fs.readFileString(`${own}.html`)).toContain(
          `data-lf-entry="${entry.assets}/revisions/${name}/leaf.js"`,
        );
        expect(yield* fs.exists(pathService.join(own, "leaf.js"))).toBe(true);
      }
    }),
  );

  it.effect("appends a script-free <noscript> fallback after </template>", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const { dir: root } = yield* Workspace;
      const pageDir = pathService.join(root, "page");
      const destination = pathService.join(root, "published");

      const authored =
        '<!doctype html><html lang="en"><head><title>Readable</title>' +
        '<script type="module" src="./page/app.js"></script></head><body>' +
        '<main class="layout-column">' +
        '<style>.note::after { content: "</noscript></template>"; }</style>' +
        "<h1>Published Heading</h1>" +
        '<p title="</noscript></template>">Body prose with literal &lt;/noscript&gt;.</p>' +
        "<!-- </noscript></template> -->" +
        '<img src="./page/figure.svg" alt="Figure">' +
        "<noscript><p>Authored noscript</p><script>window.nested = true;</script></noscript>" +
        '<template id="sample"><p>Template child</p></template>' +
        "<script>window.ran = true;</script>" +
        "</main></body></html>";

      yield* fs.makeDirectory(pathService.join(pageDir, "page"), {
        recursive: true,
      });
      yield* fs.writeFileString(
        pathService.join(pageDir, "page/app.js"),
        "export const ok = true;",
      );
      yield* fs.writeFileString(
        pathService.join(pageDir, "page/figure.svg"),
        '<svg xmlns="http://www.w3.org/2000/svg"/>',
      );
      yield* initPageFixture(pageDir, authored);
      yield* publishPage(pageDir, destination, "build", "/docs/example", CARD);

      const doc = yield* fs.readFileString(
        pathService.join(destination, "docs/example/index.html"),
      );
      const marker = "<noscript data-lf-runtime>";
      const noscriptAt = doc.indexOf(marker);
      expect(noscriptAt).toBeGreaterThan(0);

      expect(doc.slice(0, noscriptAt)).toMatch(/<\/template>$/);

      const fallback = doc.slice(
        noscriptAt + marker.length,
        doc.lastIndexOf("</noscript>"),
      );
      expect(fallback).toContain("<h1>Published Heading</h1>");
      expect(fallback).toContain("Body prose with literal &lt;/noscript&gt;.");
      expect(fallback).toMatch(
        /src="\/_leaf-release\/build\/docs--example\/revisions\/r[^"]+\/page\/figure\.svg(?:\?[^"]+)?"/,
      );
      expect(fallback).not.toContain("<script");
      expect(fallback).not.toContain("<template");
      expect(fallback).toContain("<p>Authored noscript</p>");
      expect(fallback).not.toContain("<noscript");
      expect(fallback).not.toMatch(/<\/noscript/i);
    }),
  );

  it.effect.each([false, true])(
    "executes the published capture in a real browser with live /api/ routes (bundled=%s)",
    (bundled) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const { dir: root } = yield* Workspace;
        const pageDir = pathService.join(root, "page");
        const destination = pathService.join(root, "public");

        const selfAddressedWidget = yield* readWidgetFixture("self-addressed-options");

        const writePage = Effect.fnUntraced(function* (rel: string, text: string) {
          const target = pathService.join(pageDir, rel);
          yield* fs.makeDirectory(pathService.dirname(target), { recursive: true });
          yield* fs.writeFileString(target, text);
        });

        yield* initPageFixture(pageDir, BASIC_PAGE_HTML);
        yield* writePage("page/widgets/lf-options.js", selfAddressedWidget);
        yield* writePage(
          "page/app.js",
          'import { value } from "./nested/value.js"; ' +
            'import { moduleUrl, prose } from "./widgets/lf-options.js"; ' +
            "const say = (id, text) => { const out = document.getElementById(id); " +
            "if (out.textContent !== text) out.textContent = text; }; " +
            'document.querySelector("#read").addEventListener("click", () => { ' +
            'say("result", value); ' +
            'say("module", `${window.widgetLoads}: ${prose}: ${moduleUrl}`); });',
        );
        yield* writePage("page/nested/value.js", 'export const value = "Captured";');
        yield* writePage("page/style.css", '@import "./nested/theme.css";');
        yield* writePage("page/nested/theme.css", "#result { color: rgb(1, 2, 3); }");
        const source =
          '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
          "<title>Published module</title>" +
          '<script type="module" src="./page/app.js"></script>' +
          '<link rel="stylesheet" href="./page/style.css">' +
          '</head><body><main class="layout-column">' +
          '<lf-group id="study" label="Published module">' +
          '<h1 id="study-h">Published module</h1>' +
          '<button id="read" type="button">Read captured value</button>' +
          '<output id="result">Waiting</output><output id="module">Waiting</output>' +
          '<lf-options id="choice"><lf-option id="only">Only choice</lf-option>' +
          "</lf-options></lf-group></main></body></html>";
        yield* writePage("index.html", source);

        const activation = yield* activateSource(pageDir);
        expect(activation.error).toBeNull();
        const rev = activation.revision!;
        yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendAdmitted({
            kind: "version",
            author: "agent",
            version: 1,
            revision: rev,
            text: "Published",
          }),
        );

        const entry = yield* publishPage(pageDir, destination, "build", "/", CARD);
        const manifest = {
          release: "build",
          scope: "1.1",
          routes: PAGE_ROUTES,
          pages: { "/": entry },
        };
        const server = yield* startWebsiteServer({
          siteRoot: root,
          manifest,
          host: "127.0.0.1",
        });
        const { browser } = yield* launchBrowser();
        const context = yield* Effect.acquireRelease(
          tryPlaywright(() => browser.newContext()),
          (ctx) => Effect.promise(() => ctx.close()).pipe(Effect.ignore),
        );

        const inside = `revisions/${entry.revisions.at(-1)!}`;
        const revisionRoot = `${entry.assets}/${inside}`;

        if (bundled) {
          const bundler = pathService.join(REPO_ROOT, "worker/bundle-runtime.mjs");
          yield* Effect.promise(async () => {
            const { bundleLayer } = (await import(bundler)) as {
              readonly bundleLayer: (
                layerRoot: string,
                assetRoot: string,
              ) => Promise<unknown>;
            };
            await bundleLayer(pathService.join(destination, inside), revisionRoot);
          });
        }

        // Mutate live disk after publishing: browser must execute the captured copy.
        yield* writePage("page/nested/value.js", 'export const value = "Later";');

        const loadedPaths: Array<string> = [];
        const missingPaths: Array<string> = [];

        const page = yield* Effect.acquireRelease(
          tryPlaywright(async () => {
            await context.route(`${server.origin}/**`, async (route) => {
              const reqPath = new URL(route.request().url()).pathname;
              if (reqPath.startsWith("/api/")) return route.continue();
              loadedPaths.push(reqPath);
              const file = pathService.join(
                destination,
                releaseAssetRoute(reqPath, manifest)?.pathname ?? reqPath,
              );
              if (await Bun.file(file).exists())
                return route.fulfill({
                  path: file,
                  contentType: resourceType(reqPath),
                });
              missingPaths.push(reqPath);
              return route.fulfill({ status: 404, body: "missing" });
            });
            const p = await context.newPage();
            await p.goto(`${server.origin}/versions/v1.html`, {
              waitUntil: "domcontentloaded",
            });
            return p;
          }),
          (p) => Effect.promise(() => p.close()).pipe(Effect.ignore),
        );

        yield* waitUntilReady(page, undefined, { fixedServer: true });

        const checks = yield* tryPlaywright(async () => {
          const button = page.getByRole("button", {
            name: "Read captured value",
          });
          await button.click();
          const resultText = await page.locator("#result").textContent();
          const resultColor = await page.evaluate(
            'getComputedStyle(document.querySelector("#result")).color',
          );
          await page.keyboard.press("Tab");
          await page.keyboard.press("Shift+Tab");
          const focusedId = await page.evaluate("document.activeElement?.id");
          const moduleText = await page.locator("#module").textContent();
          // Written as text, so that the import map answers the rooted path.
          const sameWidgetApi = await page.evaluate(
            `Promise.all([import("/runtime/leaf.js"), import("${revisionRoot}/runtime/leaf.js")]).then(([a, b]) => a === b)`,
          );
          return {
            resultText,
            resultColor,
            focusedId,
            moduleText,
            sameWidgetApi,
          };
        });

        expect(missingPaths).toEqual([]);
        expect(checks.resultText).toBe("Captured");
        expect(checks.resultColor).toBe("rgb(1, 2, 3)");
        expect(checks.focusedId).toBe("read");
        expect(checks.moduleText).toBe(
          `1: import.meta.url: ${server.origin}${revisionRoot}/page/widgets/lf-options.js`,
        );
        expect(loadedPaths).toContain(`${revisionRoot}/page/widgets/lf-options.js`);
        expect(loadedPaths).toContain(`${revisionRoot}/page/nested/value.js`);
        expect(loadedPaths).toContain(`${revisionRoot}/page/nested/theme.css`);
        expect(checks.sameWidgetApi).toBe(true);
      }),
    { tags: ["integration"] },
  );
});
