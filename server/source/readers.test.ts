import { assert, describe, it } from "@effect/vitest";
import { Result } from "effect";
import * as parse5 from "parse5";
import markdownBodyCases from "../../tests/markdown_body_cases.json";
import {
  type AuthoringNode,
  canonicalJsonBytes,
  elementAttrs,
  elementMarkup,
  type HtmlElement,
  type HtmlNode,
  isHtmlElement,
  isHtmlText,
  parseSourceDocument,
} from "./html";
import {
  countPageWords,
  drawnMarkup,
  pagePassages,
  renderMarkdownBody,
} from "./passages";
import { createSourceReading } from "./reading";
import { EMPTY_COMPOSED_REGISTRY } from "./registry";
import { attributeMarks, markupValue } from "../records/projection";
import { extractJsImports } from "./scripts";
import {
  authoredImports,
  decodeUtf8Strict,
  resolveDependency,
  resourceReference,
} from "./urls";

describe("source/scripts (acorn)", () => {
  it("extracts file and http(s) import/export/import() literals and leaves bare/node/escaped names to the browser", () => {
    const src = [
      'import "./a.js";',
      'import data from "./data.json" with { type: "json" };',
      'export { x } from "./b.js";',
      'export * from "./c.js";',
      'const p = import("./d.js");',
      "const dyn = import(someVar);",
      'import "lodash";',
      'const fs = import("node:fs");',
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

  it("leaves bare/node/escaped imports to the browser, refuses non-UTF-8 modules, and preserves UTF-8 BOM", () => {
    const bare = authoredImports(
      new TextEncoder().encode(
        'import "lodash"; import("node:fs"); import "\\u002e/secret.js";',
      ),
      "/page/app.js",
      publicModules,
    );
    assert.deepStrictEqual(bare.findings, []);
    assert.deepStrictEqual(bare.imports, []);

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

  it("titles a page by its first HTML <title>, passing over templates and SVG", () => {
    const { title } = parseSourceDocument(
      "<!doctype html><html><head>" +
        "<template><title>Template Title</title></template>" +
        "<svg><title>SVG Title</title></svg>" +
        "<title>  Hello\n\t\f\r  World  </title><title>Second Title</title>" +
        "</head><body></body></html>",
    );
    assert.strictEqual(title, "Hello World");
  });

  it("names an element's own line below a line that ends in a bare ampersand", () => {
    const html =
      "<p title='c &\n d'>a &\r\nb</p>\n<style>i { color: red }</style>\n<p style='x: y'>";
    const doc = parseSourceDocument(html);
    assert.strictEqual(doc.styleBlocks[0]!.line, 4);
    assert.strictEqual(doc.inlineStyles[0]!.line, 5);
    assert.deepStrictEqual(
      doc.deliveredSheets().map(({ sheet }) => sheet),
      ["page <style> (line 4)", "<p style> (line 5)"],
    );
    const left = parseSourceDocument("<p>a &\nb &\nc</p>\n<div>\n<b id='x'>d</b>");
    assert.deepStrictEqual(left.authoring.unclosed, [{ tag: "div", line: 4 }]);
    assert.deepStrictEqual(left.positionOf(left.elements.get("x")!), {
      line: 5,
      column: 1,
    });
  });

  it("extracts HTML title as browsers read it, follows tree recovery, retains fragments, and distinguishes structural errors", () => {
    // Title extraction (entities including &nbsp;, ignoring <svg>/<template>)
    for (const [html, expected] of [
      ["<title>Launch\n  &amp;&nbsp;learn </title><p>Text.", "Launch &\u00a0learn"],
      ["<svg><title>Drawing</title></svg><title>Page</title>", "Page"],
      ["<template><title>Sample</title></template><title>Page</title>", "Page"],
      ["<svg><title>Drawing</title></svg>", ""],
    ] as const) {
      assert.strictEqual(parseSourceDocument(html).title, expected, html);
    }

    // Browser foster-parenting recovery and passages/enclosing
    const recovered = parseSourceDocument(
      '<main id="page"><table id="grid"><p id="lead">Lead' +
        '<tr><td>Cell</table><p id="tail">Tail</main>',
    );
    assert.strictEqual(recovered.authoring.content.length, 1);
    const main = recovered.authoring.content[0]! as Exclude<AuthoringNode, string>;
    const childTags = (node: Exclude<AuthoringNode, string>) =>
      node.content
        .filter((c): c is Exclude<AuthoringNode, string> => typeof c !== "string")
        .map((c) => c.tag);
    assert.deepStrictEqual(childTags(main), ["p", "table", "p"]);
    const tableNode = main.content.find(
      (c): c is Exclude<AuthoringNode, string> =>
        typeof c !== "string" && c.tag === "table",
    )!;
    assert.deepStrictEqual(childTags(tableNode), ["tr"]);
    const recPassages = pagePassages(recovered, {});
    assert.strictEqual(recPassages.text, "Lead Cell Tail");
    assert.deepStrictEqual(recPassages.enclosing.get("lead"), ["page", "lead"]);
    assert.deepStrictEqual(recPassages.enclosing.get("grid"), ["page", "grid"]);

    // Context-sensitive fragment parsing retains <tr>/<td> and <option>/<optgroup>
    const collectWritten = (
      nodes: ReadonlyArray<HtmlNode>,
      out: Array<string> = [],
    ) => {
      for (const n of nodes) {
        if (!isHtmlElement(n)) continue;
        if (n.sourceCodeLocation !== undefined && n.sourceCodeLocation !== null) {
          out.push(n.tagName);
        }
        collectWritten(n.childNodes, out);
      }
      return out;
    };
    for (const [fragment, tags, ids] of [
      ['<tr id="row"><td id="number">12</td></tr>', ["tr", "td"], ["number", "row"]],
      [
        '<option id="first">First</option><optgroup id="group">' +
          '<option id="second">Second</option></optgroup>',
        ["option", "optgroup", "option"],
        ["first", "group", "second"],
      ],
    ] as const) {
      const parsed = parseSourceDocument(fragment, { fragment: true });
      assert.deepStrictEqual(collectWritten(parsed.tree.childNodes), [...tags]);
      assert.deepStrictEqual([...parsed.ids].sort(), [...ids]);
      assert.deepStrictEqual(parsed.authoring.errors, []);
      assert.deepStrictEqual(parsed.authoring.unclosed, []);
    }

    // Structural errors distinguish optional end tags from ambiguous unclosed tags
    const optional = parseSourceDocument("<main><p>First<div>Second</div></main>");
    assert.deepStrictEqual(optional.authoring.errors, []);
    assert.deepStrictEqual(optional.authoring.unclosed, []);

    const unclosed = parseSourceDocument("<main><section>Text</main>");
    assert.deepStrictEqual(unclosed.authoring.unclosed, [{ tag: "section", line: 1 }]);

    const caption = parseSourceDocument(
      "<main><table><caption>Title<tbody><tr><td>Cell</table></main>",
    );
    assert.deepStrictEqual(caption.authoring.unclosed, []);

    const svg = parseSourceDocument(
      '<main><svg id="plot"><circle cx="5" cy="5" r="4"/></main>',
    );
    assert.deepStrictEqual(svg.authoring.unclosed, [{ tag: "svg", line: 1 }]);

    const duplicateBody = parseSourceDocument(
      "<body><main>Text</main></body><body></body>",
    );
    assert.deepStrictEqual(duplicateBody.authoring.bodyLines, [1, 1]);
  });

  it("elementMarkup stays stable across re-indented text, attributes, and comments while preserving <style> and <pre> comments", () => {
    const empty = new Map<string, { readonly digest: string }>();
    const digestOf = (html: string) =>
      elementMarkup(parseSourceDocument(html), empty, "target");

    // Reformatting inter-tag and ordinary text whitespace yields the same digest.
    assert.strictEqual(
      digestOf('<div id="target"><p>hello world</p></div>'),
      digestOf('<div id="target">\n  <p>\n    hello   world\n  </p>\n</div>'),
    );

    // Re-indenting multi-line attribute values (SVG paths, wrapped styles) and comments stays stable.
    assert.strictEqual(
      digestOf('<svg id="target"><path d="M 0 0\n  L 10 10\n  Z"/></svg>'),
      digestOf('<svg id="target"><path d="M 0 0\n    L 10 10\n    Z"/></svg>'),
    );
    assert.strictEqual(
      digestOf(
        '<div id="target" style="\n  color: red;\n  padding: 4px;\n"><!--\n  note line 1\n  note line 2\n--><p>ok</p></div>',
      ),
      digestOf(
        '  <div id="target" style="\n    color: red;\n    padding: 4px;\n  "><!--\n      note line 1\n      note line 2\n    --><p>ok</p></div>',
      ),
    );

    // Raw <style> string literals keep their exact whitespace.
    assert.notStrictEqual(
      digestOf(
        '<div id="target"><style>.a::before { content: "1   2"; }</style></div>',
      ),
      digestOf('<div id="target"><style>.a::before { content: "1 2"; }</style></div>'),
    );

    // A `</pre>` inside an HTML comment must not end <pre> whitespace preservation early.
    assert.notStrictEqual(
      digestOf('<div id="target"><pre><!-- </pre> -->   keep   me</pre></div>'),
      digestOf('<div id="target"><pre><!-- </pre> --> keep me</pre></div>'),
    );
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

    const result = countPageWords(parseSourceDocument(html), {});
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
      parseSourceDocument(
        `<!doctype html><html><body><p>A short term<span popover>${words(12, "e")}</span></p></body></html>`,
      ),
      {},
    );
    assert.deepStrictEqual(
      [longPopover.shown, longPopover.collapsed, longPopover.scanned],
      [0, 12, 3],
    );

    const shortPopover = countPageWords(
      parseSourceDocument(
        `<!doctype html><html><body><p>${words(10, "l")}<span popover>x0 x1 x2</span></p></body></html>`,
      ),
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
    const result = countPageWords(parseSourceDocument(html), {
      "lf-md": { content: "markdown", verbatim: true },
    });
    assert.strictEqual(result.shown, 14);
    assert.strictEqual(result.scanned, 1);

    // Unsafe link destinations drop their URL/title while keeping the visible label;
    // a trailing backslash before a newline stays a literal word (`line_backslash`).
    const unsafeLinkHtml =
      "<!doctype html><html><body>" +
      `<lf-draft id="d"><pre>${words(13, "w")} [x](javascript:y "a b c d e")</pre></lf-draft>` +
      "</body></html>";
    const unsafeResult = countPageWords(parseSourceDocument(unsafeLinkHtml), {
      "lf-draft": { content: "markdown", verbatim: true },
    });
    assert.strictEqual(unsafeResult.shown, 14);

    const trailingBackslashHtml =
      "<!doctype html><html><body>" +
      `<lf-draft id="d"><pre>${words(14, "w")} a \\\nb</pre></lf-draft>` +
      "</body></html>";
    const backslashResult = countPageWords(parseSourceDocument(trailingBackslashHtml), {
      "lf-draft": { content: "markdown", verbatim: true },
    });
    assert.strictEqual(backslashResult.shown, 17);
  });

  it("matches every case in tests/markdown_body_cases.json through the shared dialect", () => {
    const readText = (nodes: ReadonlyArray<HtmlNode>): string =>
      nodes
        .map((n) =>
          isHtmlText(n)
            ? n.value
            : isHtmlElement(n)
              ? n.tagName === "br"
                ? " "
                : readText(n.childNodes)
              : "",
        )
        .join("");

    const collectElements = (
      nodes: ReadonlyArray<HtmlNode>,
      out: Array<HtmlElement> = [],
    ): Array<HtmlElement> => {
      for (const n of nodes) {
        if (!isHtmlElement(n)) continue;
        out.push(n);
        collectElements(n.childNodes, out);
      }
      return out;
    };

    for (const testCase of markdownBodyCases) {
      const rendered = renderMarkdownBody(testCase.source);
      const fragment = parse5.parseFragment(rendered);
      const topBlocks = fragment.childNodes.filter(isHtmlElement);

      assert.strictEqual(
        readText(fragment.childNodes).replace(/\s+/g, " ").trim(),
        testCase.words,
        `words mismatch for ${JSON.stringify(testCase.source)}`,
      );
      assert.deepStrictEqual(
        topBlocks.map((b) => b.tagName),
        testCase.blocks,
        `blocks mismatch for ${JSON.stringify(testCase.source)}`,
      );

      const allElements = collectElements(fragment.childNodes);
      const actualLinks = allElements
        .filter((el) => el.tagName === "a")
        .map((el) => ({
          text: readText(el.childNodes),
          href: elementAttrs(el).href ?? "",
        }));
      assert.deepStrictEqual(
        actualLinks,
        testCase.links,
        `links mismatch for ${JSON.stringify(testCase.source)}`,
      );

      if ("gaps" in testCase && testCase.gaps !== undefined) {
        const actualGaps = allElements
          .filter((el) => elementAttrs(el)["data-lf-gap"] !== undefined)
          .map((el) => {
            const attrs = elementAttrs(el);
            const trail = attrs["data-lf-trail"];
            return `${el.tagName}:${attrs["data-lf-gap"]}${trail !== undefined ? `/${trail}` : ""}`;
          })
          .join(" ");
        assert.strictEqual(
          actualGaps,
          testCase.gaps,
          `gaps mismatch for ${JSON.stringify(testCase.source)}`,
        );
      }
    }
  });

  it("drawnMarkup renders raw HTML in agent messages without stamping runtime data-lf-gap/trail markers", () => {
    assert.strictEqual(drawnMarkup("Plain markdown without raw HTML."), "");
    const html = drawnMarkup(
      'Pick one:\n\n<lf-options id="q1"><lf-option id="a" label="A"></lf-option></lf-options>\n',
    );
    assert.isTrue(html.includes("<p>Pick one:</p>"));
    assert.isTrue(html.includes('<lf-options id="q1">'));
    assert.isFalse(html.includes("data-lf-gap"));
    assert.isFalse(html.includes("data-lf-trail"));
  });

  it("preserves Markdown body source state, handles bare Markdown elements without <pre>, and matches decidedPassages", () => {
    const mdReg = {
      ...EMPTY_COMPOSED_REGISTRY,
      "lf-draft": { content: "markdown" as const, verbatim: true },
      "lf-memo": { content: "markdown" as const, verbatim: true },
    };
    const source = "**Keep** `--dry-run`.\n\n- First\n- [Second](https://example.com)";
    const doc = parseSourceDocument(
      `<main><lf-draft id="note"><pre>${source}</pre></lf-draft></main>`,
    );
    const reading = createSourceReading(doc, mdReg);
    assert.strictEqual(
      reading.spoken.get("note")?.words,
      "Keep --dry-run. First Second",
    );
    assert.strictEqual(
      markupValue(
        "note",
        { unit: "widget", record: { kind: "body" } },
        doc.byId,
        attributeMarks(doc.byId, reading.spoken, mdReg),
      ),
      source,
    );
    const edited =
      "**Changed** `--dry-run`.\n\n- First\n- [Second](https://example.com)";
    assert.strictEqual(
      pagePassages(doc, mdReg, { rewrites: new Map([["note", ["edit", edited]]]) })
        .text,
      "Changed --dry-run. First Second",
    );

    const loose = parseSourceDocument(
      '<main><p>Before.</p><lf-memo id="memo">Loose <em>words</em>.</lf-memo><p>After.</p></main>',
    );
    assert.strictEqual(pagePassages(loose, mdReg).text, "Before. Loose words. After.");

    const sugReg = {
      ...EMPTY_COMPOSED_REGISTRY,
    };
    const sugDoc = parseSourceDocument(
      '<main><lf-suggestion id="edit"><lf-old><p>Old words.</p></lf-old>' +
        "<lf-new><p>New words.</p></lf-new></lf-suggestion>" +
        '<lf-suggestion id="cut"><lf-old><p>Cut words.</p></lf-old></lf-suggestion>' +
        '<p id="after">After.</p></main>',
    );
    const sugReading = createSourceReading(sugDoc, sugReg);
    const stripSaid = ({ said: _said, ...fields }: ReturnType<typeof pagePassages>) =>
      fields;
    const elsewhere = new Map([["not-here", "accept"]]);
    assert.strictEqual(sugReading.decidedPassages(elsewhere), sugReading.passages);
    assert.deepStrictEqual(
      stripSaid(sugReading.passages),
      stripSaid(pagePassages(sugDoc, sugReg, { decided: elsewhere })),
    );
    const decided = new Map([
      ["edit", "accept"],
      ["cut", "accept"],
      ["not-here", "reject"],
    ]);
    const retired = sugReading.decidedPassages(decided);
    assert.deepStrictEqual(
      stripSaid(retired),
      stripSaid(pagePassages(sugDoc, sugReg, { decided })),
    );
    assert.strictEqual(retired.text, "New words. After.");
    assert.deepStrictEqual(Object.fromEntries(retired.gone), { cut: "accept" });
  });
});
