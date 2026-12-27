/** Tests for `dev/ts/lib/docs.ts`, `prompts.ts`, and `corpus.ts`. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Cause, ConfigProvider, Effect, Exit, Layer } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { FileLock } from "../../../server/platform/file-lock.ts";
import {
  elementAttrs,
  isHtmlElement,
  isHtmlText,
  parseSourceDocument,
  type HtmlElement,
  type HtmlNode,
} from "../../../server/source/html.ts";
import { kernelRegistry } from "../../../server/source/registry.ts";
import { RevisionCache } from "../../../server/source/revisions.ts";
import { publishedSources } from "../commands/_site/build.ts";
import {
  buildCorpus,
  buildCorpusData,
  buildCorpusEvents,
  buildCorpusFiles,
  buildCorpusPage,
  corpusSourceRoot,
  corpusSources,
  scopedStyle,
} from "./corpus.ts";
import {
  catalogSources,
  composeProductDoc,
  declaredRecordSchemas,
  documentMetadata,
  exampleName,
  hasClass,
  mediaUrl,
  productDocInputs,
  SERVED_SCHEMA_PATH,
  walkHtmlElements,
} from "./docs.ts";
import { ASSETS_LOCK } from "./leaf-assets.ts";
import {
  authoredMarkup,
  authoredSources,
  compositionInputs,
  CORPUS,
  mediaSource,
  namedSource,
  pageFiles,
  SOURCE_DIRS,
} from "./page-fixtures.ts";
import { PROMPT_NAMES, renderPrompts } from "./prompts.ts";
import { REPO_ROOT } from "./repo.ts";

const TestLayer = Layer.mergeAll(
  BunServices.layer,
  FileLock.layer,
  RevisionCache.layer,
);

const runEffect = <A, E>(
  eff: Effect.Effect<A, E, Layer.Success<typeof TestLayer>>,
): Promise<A> => Effect.runPromise(eff.pipe(Effect.provide(TestLayer)));

const tempDirs: Array<string> = [];

const makeTempDir = (prefix = "leaf-docs-test-"): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const textContent = (node: HtmlNode): string => {
  if (isHtmlText(node)) return node.value;
  if ("childNodes" in node) {
    return node.childNodes.map(textContent).join("");
  }
  return "";
};

const findOne = (
  root: { readonly childNodes: ReadonlyArray<HtmlNode> },
  pred: (el: HtmlElement) => boolean,
): HtmlElement | undefined => walkHtmlElements(root).find(pred);

const headInlineScripts = (source: string): Array<string> => {
  const head = findOne(parseSourceDocument(source).tree, (el) => el.tagName === "head");
  if (!head) return [];
  return head.childNodes
    .filter(
      (child): child is HtmlElement =>
        isHtmlElement(child) &&
        child.tagName === "script" &&
        !Object.hasOwn(elementAttrs(child), "src"),
    )
    .map((script) => textContent(script));
};

const styleBlocks = (
  source: string,
): Array<readonly [attrs: Record<string, string>, css: string]> => {
  const blocks: Array<readonly [Record<string, string>, string]> = [];
  const visit = (node: { readonly childNodes?: ReadonlyArray<HtmlNode> }): void => {
    for (const child of node.childNodes ?? []) {
      if (!isHtmlElement(child)) continue;
      if (child.tagName === "svg" || child.tagName === "template") continue;
      if (child.tagName === "style") {
        blocks.push([elementAttrs(child), textContent(child)]);
        continue;
      }
      visit(child);
    }
  };
  visit(parseSourceDocument(source).tree);
  return blocks;
};

describe("product document composition (docs.ts)", () => {
  it("names the bundled packages each catalog card's example uses", async () => {
    const tmp = makeTempDir();
    const source = await runEffect(namedSource("examples"));
    for (const example of catalogSources()) {
      fs.copyFileSync(example, path.join(tmp, path.basename(example)));
    }
    fs.writeFileSync(
      path.join(tmp, "review-a-plan.html"),
      "<!doctype html><title>Plan</title><meta name=description content=Plan>" +
        '<main><lf-diff id="d"></lf-diff><lf-timeline id="t"></lf-timeline></main>',
      "utf8",
    );

    const composed = await runEffect(
      composeProductDoc(source, fs.readFileSync(source, "utf8"), {
        examplesDir: tmp,
      }),
    );
    const tree = parseSourceDocument(composed).tree;
    const link = findOne(
      tree,
      (el) =>
        el.tagName === "a" &&
        hasClass(elementAttrs(el), "example-link") &&
        elementAttrs(el)["href"] === "/examples/review-a-plan/",
    );
    expect(link).toBeDefined();
    const packages = findOne(link!, (el) =>
      hasClass(elementAttrs(el), "example-packages"),
    );
    expect(packages).toBeDefined();
    expect(textContent(packages!)).toBe("diff · timeline");
  });

  it("updates catalog descriptions from example metadata with text escaping", async () => {
    const tmp = makeTempDir();
    const source = await runEffect(namedSource("examples"));
    const catalog = fs.readFileSync(source, "utf8");
    const rawLinks = walkHtmlElements(parseSourceDocument(catalog).tree).filter(
      (el) => el.tagName === "a" && hasClass(elementAttrs(el), "example-link"),
    );
    for (const example of catalogSources()) {
      fs.copyFileSync(example, path.join(tmp, path.basename(example)));
    }

    const changed = path.join(tmp, "review-a-plan.html");
    const [, oldDesc] = await runEffect(documentMetadata(changed));
    const description = 'Review a plan & choose <the next step> with "clear evidence".';
    const escapeAttr = (s: string) =>
      s
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");
    fs.writeFileSync(
      changed,
      fs
        .readFileSync(changed, "utf8")
        .replace(escapeAttr(oldDesc), escapeAttr(description)),
      "utf8",
    );

    const composed = await runEffect(
      composeProductDoc(source, catalog, { examplesDir: tmp }),
    );
    const composedTree = parseSourceDocument(composed).tree;
    const composedLinks = walkHtmlElements(composedTree).filter(
      (el) => el.tagName === "a" && hasClass(elementAttrs(el), "example-link"),
    );
    expect(composedLinks.map((el) => elementAttrs(el)["href"])).toEqual(
      rawLinks.map((el) => elementAttrs(el)["href"]),
    );

    for (const link of composedLinks) {
      const name = exampleName(elementAttrs(link));
      expect(name).not.toBeNull();
      const [, expected] = await runEffect(
        documentMetadata(path.join(tmp, `${name!}.html`)),
      );
      const caption = findOne(link, (el) =>
        hasClass(elementAttrs(el), "example-description"),
      );
      expect(caption).toBeDefined();
      expect(textContent(caption!)).toBe(expected);
    }

    const updatedLink = findOne(
      composedTree,
      (el) =>
        el.tagName === "a" && elementAttrs(el)["href"] === "/examples/review-a-plan/",
    );
    const updatedCaption = findOne(updatedLink!, (el) =>
      hasClass(elementAttrs(el), "example-description"),
    );
    expect(textContent(updatedCaption!)).toBe(description);
  });

  it("refuses authored copies in composed slots and preview img src as typed failures", async () => {
    const source = await runEffect(namedSource("index"));
    const authored = fs.readFileSync(source, "utf8");
    const cases: ReadonlyArray<readonly [string, string]> = [
      [
        '<nav class="sitenav" aria-label="Site"></nav>',
        '<nav class="sitenav" aria-label="Site"><a href="/">leaf</a></nav>',
      ],
      ['loading="lazy"', 'src="/media/0000000000000000.jpg" loading="lazy"'],
    ];

    for (const [slot, copy] of cases) {
      expect(authored).toContain(slot);
      const exit = await Effect.runPromiseExit(
        composeProductDoc(source, authored.replace(slot, copy)).pipe(
          Effect.provide(TestLayer),
        ),
      );
      expect(Exit.isFailure(exit)).toBe(true);
      if (Exit.isFailure(exit)) {
        expect(Cause.hasDies(exit.cause)).toBe(false);
        const err = Cause.squash(exit.cause) as { readonly message?: string };
        expect(err.message).toContain("composed from its owner");
      }
    }
  });

  it("surfaces missing example or docs files as typed failures rather than defects", async () => {
    const tmp = makeTempDir();
    const source = await runEffect(namedSource("examples"));
    const missingExampleExit = await Effect.runPromiseExit(
      composeProductDoc(source, fs.readFileSync(source, "utf8"), {
        examplesDir: tmp,
      }).pipe(Effect.provide(TestLayer)),
    );
    expect(Exit.isFailure(missingExampleExit)).toBe(true);
    if (Exit.isFailure(missingExampleExit)) {
      expect(Cause.hasDies(missingExampleExit.cause)).toBe(false);
    }

    const missingDocExit = await Effect.runPromiseExit(
      compositionInputs(path.join(REPO_ROOT, "docs", "missing-transient.html")).pipe(
        Effect.provide(TestLayer),
      ),
    );
    expect(Exit.isFailure(missingDocExit)).toBe(true);
    if (Exit.isFailure(missingDocExit)) {
      expect(Cause.hasDies(missingDocExit.cause)).toBe(false);
    }
  });

  it("shows each prompt on internals.html exactly as renderPrompts writes it", async () => {
    const source = await runEffect(namedSource("internals"));
    const composed = await runEffect(
      composeProductDoc(source, fs.readFileSync(source, "utf8")),
    );
    const tree = parseSourceDocument(composed).tree;
    const shown: Record<string, string> = {};
    for (const el of walkHtmlElements(tree)) {
      if (el.tagName !== "lf-text-document") continue;
      const attrs = elementAttrs(el);
      if (!Object.hasOwn(attrs, "data-prompt")) continue;
      const pre = findOne(el, (child) => child.tagName === "pre");
      expect(pre).toBeDefined();
      shown[attrs["data-prompt"]!] = textContent(pre!);
    }
    const rendered = await runEffect(renderPrompts);
    expect(Object.keys(shown).sort()).toEqual([...PROMPT_NAMES].sort());
    expect(shown).toEqual(rendered);
  });

  it("orders kernel handling clauses before events in the delivery prompt", async () => {
    const rendered = (await runEffect(renderPrompts)).delivery;
    const match = /```json\n([\s\S]*?)\n```/.exec(rendered);
    expect(match).not.toBeNull();
    const payload = JSON.parse(match![1]!) as {
      readonly batches: ReadonlyArray<Record<string, unknown>>;
    };
    expect(payload.batches).toHaveLength(1);
    const batch = payload.batches[0]!;
    const handling = batch["handling"] as Record<string, unknown>;
    expect(typeof handling).toBe("object");
    expect(handling).toHaveProperty("h1");
    const events = batch["events"] as ReadonlyArray<Record<string, unknown>>;
    expect(events.length).toBeGreaterThan(0);
    for (const event of events) {
      const refs = (event["handling"] as ReadonlyArray<string> | undefined) ?? [];
      expect(refs.length).toBeGreaterThan(0);
      for (const ref of refs) expect(handling).toHaveProperty(ref);
    }
    const keys = Object.keys(batch);
    expect(keys.indexOf("handling")).toBeLessThan(keys.indexOf("events"));
  });

  it("lists every declared schema on data-structures.html with valid internal links", async () => {
    const source = await runEffect(namedSource("data-structures"));
    const composed = await runEffect(
      composeProductDoc(source, fs.readFileSync(source, "utf8")),
    );
    const tree = parseSourceDocument(composed).tree;
    const entries = new Set(
      walkHtmlElements(tree)
        .filter(
          (el) =>
            el.tagName === "section" && hasClass(elementAttrs(el), "schema-entry"),
        )
        .map((el) => elementAttrs(el)["id"]!),
    );

    const servedDefs = Object.keys(
      (
        JSON.parse(fs.readFileSync(SERVED_SCHEMA_PATH, "utf8")) as {
          readonly $defs: Record<string, unknown>;
        }
      ).$defs,
    );
    const eventKinds = Object.keys(
      (kernelRegistry()["$events"] as { readonly kinds: Record<string, unknown> })
        .kinds,
    );
    const records = await runEffect(declaredRecordSchemas);
    const expected = new Set([
      "served-state",
      "event-envelope",
      "interaction-batch",
      "record-draft",
      ...servedDefs.map((name) => `served-${name}`),
      ...eventKinds.map((kind) => `event-${kind}`),
      ...[...records.keys()].map((kind) => `record-${kind}`),
    ]);
    expect(entries).toEqual(expected);

    const targets = new Set(
      walkHtmlElements(tree)
        .filter(
          (el) =>
            el.tagName === "a" && (elementAttrs(el)["href"] ?? "").startsWith("#"),
        )
        .map((el) => elementAttrs(el)["href"]!.slice(1)),
    );
    for (const target of targets) {
      if (!entries.has(target)) {
        expect(target).toBe("events");
      }
    }
  });

  it("reports composition inputs for product documents", () => {
    const internalsInputs = productDocInputs(
      path.join(REPO_ROOT, "docs", "internals.html"),
    );
    expect(
      internalsInputs.some((p) => p.endsWith("server/agents/turn-end-check.md")),
    ).toBe(true);
    expect(internalsInputs.some((p) => p.endsWith("browser/registry.json"))).toBe(true);
  });

  it("composes a base arm's copy of a product document from its own asset pin", async () => {
    const tmp = makeTempDir();
    const xdgCache = path.join(tmp, "xdg-cache");
    const pinned = path.join(xdgCache, "leaf-dev", "leaf-assets", "base-revision");
    fs.mkdirSync(path.join(pinned, "examples", "media"), { recursive: true });
    const catalogPreview = path.join(pinned, "examples", "example-comparison.jpg");
    fs.writeFileSync(catalogPreview, "the base's preview");

    const checkout = path.join(tmp, "base");
    const lockPath = path.join(checkout, ASSETS_LOCK);
    fs.mkdirSync(path.dirname(lockPath), { recursive: true });
    fs.writeFileSync(
      lockPath,
      JSON.stringify({
        repository: "max-sixty/leaf-assets",
        revision: "base-revision",
      }),
    );
    const fixture = path.join(checkout, "tests", "fixtures", "pages", "fixture.html");
    fs.mkdirSync(path.dirname(fixture), { recursive: true });
    fs.writeFileSync(fixture, "");
    const document = path.join(checkout, "docs", "using.html");
    fs.mkdirSync(path.dirname(document), { recursive: true });
    fs.writeFileSync(
      document,
      '<nav class="sitenav"></nav>' +
        '<a href="/examples/comparison/"><img alt="Comparison"></a>' +
        '<table id="all-verbs"><tbody></tbody></table>',
    );

    const cacheLayer = ConfigProvider.layer(
      ConfigProvider.fromEnvRecord({ XDG_CACHE_HOME: xdgCache }),
    );
    const { resolvedMedia, composed, inputs } = await Effect.runPromise(
      Effect.gen(function* () {
        const resolved = yield* mediaSource(fixture);
        const markup = yield* authoredMarkup(document);
        const compInputs = yield* compositionInputs(document);
        return { resolvedMedia: resolved, composed: markup, inputs: compInputs };
      }).pipe(Effect.provide(Layer.merge(TestLayer, cacheLayer))),
    );

    expect(resolvedMedia).toBe(path.join(pinned, "examples", "media"));
    const tree = parseSourceDocument(composed).tree;
    const nav = findOne(
      tree,
      (el) => el.tagName === "nav" && hasClass(elementAttrs(el), "sitenav"),
    );
    expect(nav).toBeDefined();
    expect(
      findOne(
        nav!,
        (el) => el.tagName === "a" && elementAttrs(el)["aria-current"] === "page",
      ),
    ).toBeDefined();
    const verbsTable = findOne(
      tree,
      (el) => el.tagName === "table" && elementAttrs(el)["id"] === "all-verbs",
    );
    expect(verbsTable).toBeDefined();
    expect(findOne(verbsTable!, (el) => el.tagName === "tr")).toBeDefined();
    const images = walkHtmlElements(tree).filter((el) => el.tagName === "img");
    expect(images).toHaveLength(1);
    expect(elementAttrs(images[0]!)["src"]).toBe(mediaUrl(catalogPreview));
    expect(inputs[1]).toEqual([]);
    expect(inputs[0].some((p) => p.endsWith("browser/registry.json"))).toBe(true);
    expect(inputs[0].some((p) => p.includes("/packages/"))).toBe(true);
  });
});

describe("corpus composition (corpus.ts)", () => {
  it("composes every example with disjoint ids, page files, data, bindings, toc outlines, contracts, and sample events", async () => {
    const inputs = await runEffect(corpusSources());
    expect(inputs.length).toBeGreaterThan(10);
    const html = buildCorpus(inputs);
    expect(html).toContain('<lf-tabs id="corpus">');

    const tocIds = (markup: string): Set<string> =>
      new Set(
        walkHtmlElements(parseSourceDocument(markup).tree, { enterTemplates: true })
          .filter((el) => el.tagName === "lf-toc")
          .map((el) => elementAttrs(el)["id"]!),
      );
    const expectedTocs = new Set<string>();
    for (const source of inputs) {
      for (const id of tocIds(fs.readFileSync(source, "utf8"))) {
        expectedTocs.add(id);
      }
    }
    expect(expectedTocs.size).toBeGreaterThan(0);
    expect(tocIds(html)).toEqual(expectedTocs);

    const pageFilesMap = buildCorpusPage(inputs);
    expect(pageFilesMap.has("registry.json")).toBe(true);
    expect(pageFilesMap.has("widgets/lf-conversation-workspace.js")).toBe(true);
    const mergedRegistry = JSON.parse(
      new TextDecoder().decode(pageFilesMap.get("registry.json")!),
    ) as {
      readonly $data?: { readonly contracts?: Record<string, unknown> };
      readonly [key: string]: unknown;
    };
    expect(mergedRegistry).toHaveProperty("lf-conversation-workspace");
    for (const example of inputs) {
      const declPath = path.join(pageFiles(example), "registry.json");
      if (!fs.existsSync(declPath)) continue;
      const decl = JSON.parse(fs.readFileSync(declPath, "utf8")) as {
        readonly $data?: { readonly contracts?: Record<string, unknown> };
      };
      for (const [name, contract] of Object.entries(decl.$data?.contracts ?? {})) {
        expect(mergedRegistry.$data?.contracts?.[name]).toEqual(contract);
      }
    }

    const examplesDir = path.join(REPO_ROOT, "examples");
    const data = buildCorpusData(inputs, examplesDir);
    const captures = data["$captures"] as Record<string, { readonly file?: string }>;
    expect(Object.keys(captures).length).toBeGreaterThan(0);
    expect(captures["gallery-source"]?.file).toBeDefined();
    expect(
      fs.existsSync(path.join(examplesDir, captures["gallery-source"]!.file!)),
    ).toBe(true);

    const [bindings, boundFiles] = buildCorpusFiles(inputs);
    expect(Object.keys(bindings).length).toBeGreaterThan(0);
    for (const relPath of Object.values(bindings)) {
      expect(boundFiles.has(relPath)).toBe(true);
    }

    const sampleEventsJsonl = await runEffect(
      buildCorpusEvents([
        path.join(REPO_ROOT, "examples", "developer", "thread-panel-gallery.html"),
      ]),
    );
    const parsedEvents = sampleEventsJsonl
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(parsedEvents.length).toBeGreaterThan(0);
    expect(parsedEvents.every((ev) => !("seq" in ev))).toBe(true);
  });

  it("carries every example's head inline scripts and preserves stylesheet attributes and @import ordering", async () => {
    const inputs = await runEffect(corpusSources());
    const composedHtml = buildCorpus(inputs);
    const composedScripts = new Set(headInlineScripts(composedHtml));
    let carriedScripts = 0;
    for (const source of inputs) {
      for (const body of headInlineScripts(fs.readFileSync(source, "utf8"))) {
        expect(composedScripts.has(body), path.basename(source)).toBe(true);
        carriedScripts += 1;
      }
    }
    expect(
      carriedScripts,
      "no example has a head script, so nothing was checked",
    ).toBeGreaterThan(0);

    const composedStyles = styleBlocks(composedHtml);
    let checkedStyles = 0;
    for (const source of inputs) {
      const stem = path.basename(source, ".html");
      for (const [attrs, css] of styleBlocks(fs.readFileSync(source, "utf8"))) {
        checkedStyles += 1;
        const lines = css.trim().split("\n");
        const imports = lines
          .map((line) => line.trim())
          .filter((line) => line.startsWith("@import"));
        const rules = lines
          .filter((line) => !line.trim().startsWith("@import"))
          .join("\n")
          .trim();
        const attrKey = JSON.stringify(Object.entries(attrs).sort());
        const carrying = composedStyles
          .filter(
            ([itemAttrs]) =>
              JSON.stringify(Object.entries(itemAttrs).sort()) === attrKey,
          )
          .map(([, itemCss]) => itemCss);
        expect(
          carrying.some(
            (itemCss) =>
              itemCss.trim().startsWith(`@scope (#corpus-${stem})`) &&
              itemCss.includes(rules),
          ),
          path.basename(source),
        ).toBe(true);
        for (const statement of imports) {
          expect(
            carrying.some(
              (itemCss) => itemCss.includes(statement) && !itemCss.includes("@scope"),
            ),
            `${path.basename(source)}: ${statement}`,
          ).toBe(true);
        }
      }
    }
    expect(checkedStyles).toBeGreaterThan(0);
  });

  it("rebuilds sources, stays idempotent on unchanged runs, scopes head styles, and drops retired page files", async () => {
    const tmp = makeTempDir();
    const examples = path.join(tmp, "examples");
    fs.mkdirSync(examples, { recursive: true });
    const source = path.join(examples, "sample.html");
    fs.writeFileSync(
      source,
      "<html><head><title>Sample</title><style>\n" +
        '  @import url("/page/theme.css");\n' +
        "  main { display: grid; grid-template-columns: 20rem 1fr; }\n" +
        "</style></head><body><main><p>Before</p></main></body></html>",
    );
    const files = pageFiles(source);
    fs.mkdirSync(files, { recursive: true });
    fs.writeFileSync(path.join(files, "sample.js"), "// sample\n");
    const docsDir = path.join(tmp, "docs");
    fs.mkdirSync(docsDir, { recursive: true });
    fs.writeFileSync(
      path.join(docsDir, "examples.html"),
      '<a class="example-link" href="/examples/sample/">Sample</a>',
    );

    const output = await runEffect(namedSource("corpus", tmp));
    const initialHtml = fs.readFileSync(output, "utf8");
    expect(initialHtml).toContain("Before");
    expect(fs.existsSync(path.join(pageFiles(output), "sample.js"))).toBe(true);
    const styles = styleBlocks(initialHtml).map(([, css]) => css.trim());
    expect(styles).toEqual([
      '@import url("/page/theme.css");',
      "@scope (#corpus-sample) {\n\n" +
        "  main { display: grid; grid-template-columns: 20rem 1fr; }\n\n}",
    ]);

    // Repeated requests leave an unchanged snapshot alone, including its preview watcher.
    const modified = fs.statSync(output, { bigint: true }).mtimeNs;
    expect(await runEffect(namedSource("corpus", tmp))).toBe(output);
    expect(fs.statSync(output, { bigint: true }).mtimeNs).toBe(modified);

    fs.writeFileSync(
      source,
      fs.readFileSync(source, "utf8").replace("Before", "After"),
    );
    fs.unlinkSync(path.join(files, "sample.js"));
    expect(await runEffect(namedSource("corpus", tmp))).toBe(output);
    expect(fs.readFileSync(output, "utf8")).toContain("After");
    expect(fs.existsSync(path.join(pageFiles(output), "sample.js"))).toBe(false);
  });

  it("treats only the generated corpus as non-authored and refuses a colliding page name", async () => {
    const tmp = makeTempDir();
    const pages = {
      notes: path.join(tmp, "examples", "corpus-notes.html"),
      gallery: path.join(tmp, "examples", "developer", "gallery.html"),
      fixture: path.join(tmp, "tests", "fixtures", "pages", "fixture.html"),
    };
    for (const [name, page] of Object.entries(pages)) {
      fs.mkdirSync(path.dirname(page), { recursive: true });
      fs.writeFileSync(
        page,
        `<html><head><title>${name}</title></head>` +
          `<body><main><p id="${name}">${name}</p></main></body></html>`,
      );
    }
    fs.mkdirSync(path.join(tmp, "docs"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "docs", "examples.html"), "");

    const generated = await runEffect(namedSource("corpus", tmp));
    expect(generated).toBe(path.join(tmp, CORPUS));
    expect(corpusSourceRoot(generated)).toBe(path.resolve(tmp));
    expect(fs.readFileSync(generated, "utf8")).toContain('id="corpus-corpus-notes"');
    expect(authoredSources(tmp, SOURCE_DIRS)).toEqual(Object.values(pages));
    expect(publishedSources(tmp)).toEqual([pages.notes, pages.gallery]);
    expect(await runEffect(namedSource("corpus-notes", tmp))).toBe(pages.notes);
    expect(corpusSourceRoot(pages.notes)).toBeNull();

    // A page that shares the corpus's name is authored, so the name picks two sources.
    const shadow = path.join(tmp, "examples", "developer", "corpus.html");
    fs.writeFileSync(
      shadow,
      fs.readFileSync(pages.gallery, "utf8").replaceAll("gallery", "shadow"),
    );
    expect(publishedSources(tmp)).toContain(shadow);
    const exit = await Effect.runPromiseExit(
      namedSource("corpus", tmp).pipe(Effect.provide(TestLayer)),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      const err = Cause.squash(exit.cause) as { readonly message?: string };
      expect(err.message).toContain("corpus names more than one source");
    }
  });

  it("keeps <template id=...> in allIds while excluding template descendants", () => {
    const doc = parseSourceDocument(
      '<!doctype html><html id="root"><body id="body">' +
        '<lf-sample id="sample">' +
        '<template data-sample id="sample-content">' +
        '<p id="inside">Inner</p><template id="nested"><span id="deep"></span></template>' +
        "</template></lf-sample>" +
        "</body></html>",
    );
    expect(doc.allIds).toEqual(["root", "body", "sample", "sample-content"]);
  });

  it("keeps @import ahead of @scope in scopedStyle and rejects duplicate ids", () => {
    const styled = scopedStyle(
      '<style>\n  @import "/page/base.css";\n  main { color: red; }\n</style>',
      "demo",
    );
    expect(styled).toBe(
      '<style>\n@import "/page/base.css";\n</style>\n' +
        "<style>\n@scope (#corpus-demo) {\n\n  main { color: red; }\n\n}\n</style>",
    );

    const tmp = makeTempDir();
    const a = path.join(tmp, "a.html");
    const b = path.join(tmp, "b.html");
    fs.writeFileSync(
      a,
      '<!doctype html><title>A</title><main><p id="dup">A</p></main>',
    );
    fs.writeFileSync(
      b,
      '<!doctype html><title>B</title><main><p id="dup">B</p></main>',
    );
    expect(() => buildCorpus([a, b])).toThrow("id 'dup' is in both a.html and b.html");
  });
});
