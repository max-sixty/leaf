import { assert, describe, it } from "@effect/vitest";
import { Result } from "effect";
import { canonicalJsonBytes, parseSourceDocument } from "./html";
import { countPageWords } from "./passages";
import { extractJsImports } from "./scripts";
import {
  authoredImports,
  decodeUtf8Strict,
  resolveDependency,
  resourceReference,
} from "./urls";

describe("source/scripts (acorn)", () => {
  it("extracts local and http(s) static import/export/import() literals in order, skipping bare names and other schemes", () => {
    const src = [
      'import "./a.js";',
      'import data from "./data.json" with { type: "json" };',
      'export { x } from "./b.js";',
      'export * from "./c.js";',
      'const p = import("./d.js");',
      "const dyn = import(someVar);",
      'import "lodash";',
      'import("node:fs");',
      'import "\\u002e/escaped.js";',
      'import "https://esm.sh/lit";',
    ].join("\n");

    assert.deepStrictEqual(extractJsImports(src), [
      "./a.js",
      "./data.json",
      "./b.js",
      "./c.js",
      "./d.js",
      "https://esm.sh/lit",
    ]);
  });

  it("handles classic non-strict scripts and tolerates broken JS syntax without throwing", () => {
    assert.deepStrictEqual(
      extractJsImports('with (obj) { import("./classic-dyn.js"); }'),
      ["./classic-dyn.js"],
    );
    assert.deepStrictEqual(extractJsImports("function ( { broken"), []);
  });
});

describe("source/urls", () => {
  const publicModules = new Set(["/runtime/widget-api.js"]);

  it("resolves local URLs, skips external/data/fragments, and enforces module rules", () => {
    assert.deepStrictEqual(
      resourceReference("page/style.css", "/index.html"),
      Result.succeed("/page/style.css"),
    );
    assert.deepStrictEqual(
      resourceReference("https://cdn.example/a.js", "/index.html"),
      Result.succeed(null),
    );
    assert.deepStrictEqual(
      resourceReference("data:image/png;base64,AA==", "/index.html"),
      Result.succeed(null),
    );
    assert.deepStrictEqual(
      resourceReference("#section", "/index.html"),
      Result.succeed(null),
    );

    const queryMod = resolveDependency(
      "/page/app.js?v=1",
      "/index.html",
      publicModules,
      { module: true },
    );
    assert.isTrue(Result.isFailure(queryMod));
    if (Result.isFailure(queryMod)) {
      assert.strictEqual(queryMod.failure.code, "dependency-not-local");
    }

    const badExt = resolveDependency("/page/style.css", "/index.html", publicModules, {
      module: true,
    });
    assert.isTrue(Result.isFailure(badExt));
    if (Result.isFailure(badExt)) {
      assert.strictEqual(badExt.failure.code, "module-type");
    }

    assert.deepStrictEqual(
      resolveDependency("/runtime/widget-api.js", "/page/a.js", publicModules, {
        module: true,
      }),
      Result.succeed("/runtime/widget-api.js"),
    );
    assert.deepStrictEqual(
      resolveDependency("/widgets/lf-tabs.js", "/page/a.js", publicModules, {
        module: true,
      }),
      Result.succeed("/widgets/lf-tabs.js"),
    );
  });

  it("leaves bare imports, non-HTTP schemes, and escaped specifiers to the browser, refuses non-UTF-8 modules, and preserves UTF-8 BOM", () => {
    const bare = authoredImports(
      new TextEncoder().encode('import "lodash"; import("node:fs");'),
      "/page/app.js",
      publicModules,
    );
    assert.deepStrictEqual(bare, { imports: [], findings: [] });

    const escaped = authoredImports(
      new TextEncoder().encode('import "\\u002e/secret.js";'),
      "/page/app.js",
      publicModules,
    );
    assert.deepStrictEqual(escaped, { imports: [], findings: [] });

    const nonUtf8 = authoredImports(
      new Uint8Array([0xff, 0xfe]),
      "/page/bad.js",
      publicModules,
    );
    assert.strictEqual(nonUtf8.findings.length, 1);
    assert.strictEqual(nonUtf8.findings[0]!.code, "script-not-utf8");

    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69]);
    assert.deepStrictEqual(decodeUtf8Strict(withBom), Result.succeed("\ufeffhi"));
  });
});

describe("source/html (parse5)", () => {
  it("escapes non-ASCII in canonicalJsonBytes matching Python json.dumps(ensure_ascii=True)", () => {
    const json = new TextDecoder().decode(
      canonicalJsonBytes({ b: "🎉", a: "/page/café.css" }),
    );
    assert.strictEqual(json, '{"a":"/page/caf\\u00e9.css","b":"\\ud83c\\udf89"}');
  });

  it("indexes scripts, styles, inline styles, srcset, samples, and closed shadow templates", () => {
    const html = [
      "<!doctype html>",
      "<html><head>",
      "<style>h1 { color: red; }</style>",
      '<link rel="alternate stylesheet" href="page/a.css">',
      '<script type="module" src="page/main.js"></script>',
      '<script type="application/json">{"k":1}</script>',
      "</head><body>",
      '<p style="--x: &quot;é&quot;">Hi</p>',
      '<img srcset="page/a.png 1x, page/b.png 2x">',
      '<template id="child" data-sample>',
      "<style>p { padding: 1px; }</style>",
      "</template>",
      '<div><template shadowrootmode="closed"><style>i { color: blue; }</style></template></div>',
      "<svg><style>rect { fill: red; }</style></svg>",
      "</body></html>",
    ].join("\n");

    const doc = parseSourceDocument(html);
    assert.strictEqual(doc.styleBlocks.length, 1);
    assert.strictEqual(doc.styleBlocks[0]!.line, 3);
    assert.strictEqual(doc.inlineStyles.length, 1);
    assert.strictEqual(doc.inlineStyles[0]!.style, '--x: "é"');
    assert.strictEqual(doc.externalScripts.length, 1);
    assert.strictEqual(doc.inlineScripts.length, 1);
    assert.isTrue(doc.resourceRefs.has("page/a.png"));
    assert.isTrue(doc.resourceRefs.has("page/b.png"));
    assert.strictEqual(doc.samples.length, 1);
    assert.strictEqual(doc.samples[0]!.attrs.id, "child");
    assert.strictEqual(doc.samples[0]!.document.styleBlocks[0]!.line, 11);

    // deliveredSheets includes page <style>, inline style, sample <style>, closed shadow <style>, and <svg> <style>.
    const delivered = doc.deliveredSheets();
    assert.strictEqual(delivered.length, 5);
  });
});

describe("source/passages (words)", () => {
  const words = (n: number, prefix = "w") =>
    Array.from({ length: n }, (_, i) => `${prefix}${i}`).join(" ");

  it("splits prose shown, collapsed (<details>, hidden, popover), scanned, and excludes bare <pre>", () => {
    const html =
      "<!doctype html><html><head><title>Words</title></head><body>" +
      `<p id="p">${words(14)}</p>\n<p id="q">${words(12, "q")}</p>\n` +
      '<table id="t"><tr><th>Key</th><th>Meaning</th></tr>' +
      `<tr><td>gap</td><td>${words(13, "c")}</td></tr></table>\n` +
      `<pre>${words(20, "x")}</pre>\n` +
      `<p id="r">${words(12, "r")}</p>\n` +
      `<details id="source"><summary>The rule</summary>` +
      `<blockquote>${words(15, "s")}</blockquote></details>\n` +
      `<p id="later" hidden>${words(12, "h")}</p>\n` +
      `<p id="g">${words(12, "g")} <span popover>${words(12, "e")}</span></p>` +
      "</body></html>";

    const result = countPageWords(html, {});
    assert.deepStrictEqual(
      {
        shown: result.shown,
        collapsed: result.collapsed,
        scanned: result.scanned,
      },
      {
        shown: 14 + 12 + 13 + 12 + 12,
        collapsed: 15 + 12 + 12,
        scanned: "Key Meaning gap The rule".split(" ").length,
      },
    );
  });

  it("counts popover words apart from their surrounding sentence", () => {
    const longPopover = countPageWords(
      `<!doctype html><html><body><p>A short term<span popover>${words(12, "e")}</span></p></body></html>`,
      {},
    );
    assert.deepStrictEqual(
      [longPopover.shown, longPopover.collapsed, longPopover.scanned],
      [0, 12, 3],
    );

    const shortPopover = countPageWords(
      `<!doctype html><html><body><p>${words(10, "l")}<span popover>x0 x1 x2</span></p></body></html>`,
      {},
    );
    assert.deepStrictEqual(
      [shortPopover.shown, shortPopover.collapsed, shortPopover.scanned],
      [0, 0, 10],
    );
  });

  it("reads Markdown widget <pre> bodies when declared in the registry", () => {
    const html =
      "<!doctype html><html><body>" +
      `<lf-md id="m"><pre>\n${words(14, "md")}\n\n- [x] done\n</pre></lf-md>` +
      "</body></html>";
    const result = countPageWords(html, {
      "lf-md": { content: "markdown", verbatim: true },
    });
    assert.strictEqual(result.shown, 14);
    assert.strictEqual(result.scanned, 1);
  });
});
