import { assert, describe, it } from "@effect/vitest";
import { Result } from "effect";
import {
  analyzeCss,
  buildLineIndex,
  parsePackageImport,
  readPackageCss,
  restyleChromeCss,
  scopeThemeSelectors,
} from "./css";

describe("source/css", () => {
  it("maps LF, CRLF, and CR offsets to exact 1-based row and column", () => {
    const lf = buildLineIndex("a\nbc\ndef");
    assert.deepStrictEqual(lf(0), { row: 1, column: 1 });
    assert.deepStrictEqual(lf(2), { row: 2, column: 1 });
    assert.deepStrictEqual(lf(3), { row: 2, column: 2 });
    assert.deepStrictEqual(lf(5), { row: 3, column: 1 });

    const crlf = buildLineIndex("a\r\nbc\rdef");
    assert.deepStrictEqual(crlf(0), { row: 1, column: 1 });
    assert.deepStrictEqual(crlf(3), { row: 2, column: 1 });
    assert.deepStrictEqual(crlf(6), { row: 3, column: 1 });
  });

  it("counts nested rules, at-rules, declarations, custom properties, and !important in one pass", () => {
    const shared = "p { color: red !important; & strong { color: blue; } }";
    assert.deepStrictEqual(analyzeCss(shared, "s").counts, {
      bytes: new TextEncoder().encode(shared).byteLength,
      rules: 2,
      declarations: 2,
      inline_styles: 0,
      important: 1,
    });

    const sheet = '@import "./shared.css"; @media (width > 20em) { p { margin: 0; } }';
    assert.deepStrictEqual(analyzeCss(sheet, "s").counts, {
      bytes: new TextEncoder().encode(sheet).byteLength,
      rules: 3,
      declarations: 1,
      inline_styles: 0,
      important: 0,
    });

    const inline = '--label: "é"; color: green ! important;';
    assert.deepStrictEqual(analyzeCss(inline, "s", true).counts, {
      bytes: new TextEncoder().encode(inline).byteLength,
      rules: 0,
      declarations: 2,
      inline_styles: 1,
      important: 1,
    });

    const nestedPseudo = "p { a:hover { color: red; } button:not(.x) { gap: 1px; } }";
    assert.deepStrictEqual(analyzeCss(nestedPseudo, "s").counts, {
      bytes: new TextEncoder().encode(nestedPseudo).byteLength,
      rules: 3,
      declarations: 2,
      inline_styles: 0,
      important: 0,
    });
  });

  it("reports css-dropped for invalid declarations/rules and places trailing prelude before comments", () => {
    const dropped = analyzeCss(
      "p { color: red; broken; margin: 0; }",
      "index.html:4",
    ).drops;
    assert.strictEqual(dropped.length, 1);
    assert.strictEqual(dropped[0]!.code, "css-dropped");
    assert.strictEqual(dropped[0]!.severity, "warning");
    assert.strictEqual(dropped[0]!.values.sheet, "index.html:4");
    assert.strictEqual(dropped[0]!.values.row, 1);
    assert.include(dropped[0]!.text, "a declaration or rule a browser drops");

    const trailingComment = analyzeCss(
      "a { color: red }\nmain\n\n/* a comment */",
      "sheet.css",
    ).drops;
    assert.strictEqual(trailingComment.length, 1);
    assert.strictEqual(trailingComment[0]!.values.row, 2);
  });

  it("distinguishes css-syntax refusals from EOF-recovered comments and blocks", () => {
    // Unclosed comment and unclosed `{` / `(` EOF-recover silently.
    assert.deepStrictEqual(analyzeCss("/*", "s").syntaxErrors, []);
    assert.deepStrictEqual(analyzeCss("p { color: red; } /*", "s").syntaxErrors, []);
    assert.deepStrictEqual(analyzeCss("p { color: red;", "s").syntaxErrors, []);
    assert.deepStrictEqual(analyzeCss("p { color: rgb(1, 2", "s").syntaxErrors, []);

    // A stray backslash, which `leaf page check` lets through too.
    assert.deepStrictEqual(
      analyzeCss(".a,\\\n.b { color: red; }", "s").syntaxErrors,
      [],
    );

    // Unterminated string, newline in string, bad URL, EOF in URL, unmatched brackets refuse.
    assert.strictEqual(analyzeCss('p { content: "abc', "s").syntaxErrors.length, 1);
    assert.strictEqual(
      analyzeCss('p { content: "abc\n"; }', "s").syntaxErrors[0]!.values.message,
      "Unterminated string",
    );
    assert.strictEqual(
      analyzeCss("p { background: url(a b); }", "s").syntaxErrors[0]!.values.message,
      "Invalid url()",
    );
    assert.strictEqual(
      analyzeCss("p { background: url(/page/x.svg", "s").syntaxErrors.length,
      1,
    );
    assert.strictEqual(
      analyzeCss("p { ] }", "s").syntaxErrors[0]!.values.message,
      "Unmatched ]",
    );
    assert.strictEqual(analyzeCss("p { color: red; } }", "s").syntaxErrors.length, 1);

    // Inline style refuses nested rules and broken declarations.
    assert.strictEqual(
      analyzeCss("& { color: red; }", "<p style>", true).syntaxErrors.length,
      1,
    );
    assert.strictEqual(
      analyzeCss("color: red; } }", "<p style>", true).syntaxErrors.length,
      1,
    );
  });

  it("extracts stylesheet URL references while ignoring nested @import inside blocks", () => {
    const sheet = `
@import "./base.css";
@supports (display: grid) { @import "./ignored.css"; @import url(./ignored.css); }
main { background: image-set("./a.png" 1x, url(./b.png) 2x); }
@font-face { src: url(/page/f.woff2) format("woff2"); }
`;
    const result = analyzeCss(sheet, "style.css");
    assert.deepStrictEqual(result.syntaxErrors, []);
    assert.deepStrictEqual(result.references, [
      "./base.css",
      "./a.png",
      "./b.png",
      "/page/f.woff2",
    ]);
  });

  it("empties a package sheet's comments without joining the tokens round them, and ends what it leaves open", () => {
    const textOf = (css: string) => {
      const { syntaxErrors, parts } = readPackageCss(css, "s");
      assert.deepStrictEqual(syntaxErrors, []);
      return parts.join("");
    };
    assert.strictEqual(
      textOf("p{margin:1/* px */2px}@media/* wide */all{a{b:c}}"),
      "p{margin:1/**/2px}@media/**/all{a{b:c}}",
    );
    assert.strictEqual(
      textOf("a { b { c: rgb(1, 2 /* end"),
      "a { b { c: rgb(1, 2 /**/)}}",
    );
    assert.strictEqual(textOf("@layer one, two"), "@layer one, two;");
    assert.strictEqual(textOf("@layer one;\n"), "@layer one;\n");
  });

  it("parses package @import rules with optional layer() and restyles chrome.css", () => {
    const parsed = readPackageCss(
      '/* comment */\n@import "./tokens.css" layer(tokens);\np { color: red; }',
      "base.css",
    );
    assert.deepStrictEqual(parsed.syntaxErrors, []);
    const importRule = parsed.parts.find((p) => typeof p !== "string");
    assert.isDefined(importRule);
    assert.deepStrictEqual(
      parsePackageImport(importRule!, "base.css"),
      Result.succeed({ target: "./tokens.css", layer: "tokens" }),
    );

    const scoped = (rule: string) =>
      `@scope (.lf-chrome) { :scope:not(#\\#):not(#\\#) { ${rule} } }`;
    assert.deepStrictEqual(restyleChromeCss("", "chrome.css"), Result.succeed(""));
    const chromeInput = [
      '[part~="panel"] { animation: turn 1s; }',
      "@keyframes turn { to { rotate: 1turn; } }",
      "@layer one { .a { color: blue; } }",
      "@layer two, one;",
      '@media screen { @font-face { font-family: X; src: local(Y); } [part~="card"] { display: none; } }',
      '@media print { [part~="card"] { color: red }; }',
      "@supports (display: grid) { color: red; }",
      '@media screen { color: red; [part~="card"] { color: blue; } }',
      'a { color: red; }; [part~="card"] { color: blue; }',
      "",
    ].join("\n");
    const stripWs = (css: string) => css.replace(/\s+/g, "");
    const restyled = restyleChromeCss(chromeInput, "chrome.css");
    assert.isTrue(Result.isSuccess(restyled));
    if (Result.isSuccess(restyled)) {
      assert.strictEqual(
        stripWs(restyled.success),
        stripWs(
          [
            scoped('[part~="panel"] { animation: turn 1s; }'),
            "@keyframes turn { to { rotate: 1turn; } }",
            `@layer one { ${scoped(".a { color: blue; }")} }`,
            "@layer two, one;",
            `@media screen { @font-face { font-family: X; src: local(Y); } ${scoped('[part~="card"] { display: none; }')} }`,
            `@media print { ${scoped('[part~="card"] { color: red }')}}`,
            "@supports (display: grid) {}",
            "@media screen {}",
            scoped("a { color: red; }"),
          ].join(""),
        ),
      );
    }

    for (const badScope of [
      "@scope (body) { #outside { color: red; } }",
      "@media screen { @scope (body) { p { color: red; } } }",
      '[part~="card"] { @scope (&) { :scope > p { color: red; } } }',
    ]) {
      const refused = restyleChromeCss(badScope, "chrome.css");
      assert.isTrue(Result.isFailure(refused), badScope);
      if (Result.isFailure(refused)) {
        assert.match(refused.failure, /chrome\.css holds @scope/);
      }
    }
  });

  it("marks theme.css selectors for THEME_SCOPE across pseudo-elements, grouping rules, and nested @scope", () => {
    const themeInput = [
      ":root { --lf-paper: #faf9f5; }",
      "html.dark h2, body { color: var(--lf-ink); }",
      "a[data-lf-external]::after, p:before, ::selection { content: ''; }",
      "select::picker(select):popover-open { border: 1px solid; }",
      "ul>li::marker { padding: 0; }",
      "@keyframes fade { to { opacity: 1; } }",
      "@property --x { syntax: '<color>'; inherits: true; initial-value: red; }",
      "@layer lf-reading-face {",
      "  p { margin: 13px 0; }",
      "  @scope (.reading-prose, .reading-prose [data-lf-authored]:not(.lf-markdown-body)) {",
      "    pre { margin: 0; }",
      "  }",
      "  @scope (lf-playground[controls] > form) to (lf-playground) {",
      "    input { border: 0; }",
      "  }",
      "}",
      "@media screen { h1 { font-size: 2rem; } }",
      "",
    ].join("\n");

    const inScope = ":where(:scope, :scope *)";
    assert.strictEqual(
      scopeThemeSelectors(themeInput),
      [
        `:root${inScope} { --lf-paper: #faf9f5; }`,
        `html.dark h2${inScope}, body${inScope} { color: var(--lf-ink); }`,
        `a[data-lf-external]${inScope}::after, p${inScope}:before, ${inScope}::selection { content: ''; }`,
        `select${inScope}::picker(select):popover-open { border: 1px solid; }`,
        `ul>li${inScope}::marker { padding: 0; }`,
        "@keyframes fade { to { opacity: 1; } }",
        "@property --x { syntax: '<color>'; inherits: true; initial-value: red; }",
        "@layer lf-reading-face {",
        `  p${inScope} { margin: 13px 0; }`,
        `  @scope (.reading-prose${inScope}, .reading-prose [data-lf-authored]:not(.lf-markdown-body)${inScope}) {`,
        "    pre { margin: 0; }",
        "  }",
        `  @scope (lf-playground[controls] > form${inScope}) to (lf-playground) {`,
        "    input { border: 0; }",
        "  }",
        "}",
        `@media screen { h1${inScope} { font-size: 2rem; } }`,
        "",
      ].join("\n"),
    );
  });
});
