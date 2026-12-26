/** Tests for `dev/ts/lib/docs.ts`, `prompts.ts`, and `corpus.ts`. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Cause, Effect, Exit, Layer } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { FileLock } from "../../../server/platform/file-lock.ts";
import {
  elementAttrs,
  isHtmlText,
  parseSourceDocument,
  type HtmlElement,
  type HtmlNode,
} from "../../../server/source/html.ts";
import { kernelRegistry } from "../../../server/source/registry.ts";
import { RevisionCache } from "../../../server/source/revisions.ts";
import {
  buildCorpus,
  buildCorpusData,
  buildCorpusEvents,
  buildCorpusFiles,
  buildCorpusPage,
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
  productDocInputs,
  SERVED_SCHEMA_PATH,
  walkHtmlElements,
} from "./docs.ts";
import { compositionInputs, namedSource } from "./page-fixtures.ts";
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
    const description =
      'Review a plan & choose <the next step> with "clear evidence".';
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
        el.tagName === "a" &&
        elementAttrs(el)["href"] === "/examples/review-a-plan/",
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
            el.tagName === "section" &&
            hasClass(elementAttrs(el), "schema-entry"),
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
    expect(internalsInputs.some((p) => p.endsWith("browser/registry.json"))).toBe(
      true,
    );
  });
});

describe("corpus composition (corpus.ts)", () => {
  it("composes every example with disjoint ids, page files, data, bindings, and sample events", async () => {
    const inputs = await runEffect(corpusSources());
    expect(inputs.length).toBeGreaterThan(10);
    const html = buildCorpus(inputs);
    expect(html).toContain('<lf-tabs id="corpus">');
    const pageFilesMap = buildCorpusPage(inputs);
    expect(pageFilesMap.has("registry.json")).toBe(true);
    const data = buildCorpusData(inputs, path.join(REPO_ROOT, "examples"));
    expect(Object.keys(data["$captures"] as Record<string, unknown>).length).toBeGreaterThan(
      0,
    );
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
    fs.writeFileSync(a, '<!doctype html><title>A</title><main><p id="dup">A</p></main>');
    fs.writeFileSync(b, '<!doctype html><title>B</title><main><p id="dup">B</p></main>');
    expect(() => buildCorpus([a, b])).toThrow("id 'dup' is in both a.html and b.html");
  });
});
