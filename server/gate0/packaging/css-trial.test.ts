import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  cssDropErrors,
  cssSyntaxErrors,
  extractCssUrls,
  parseBlocksContents,
  parseDeclarationList,
  parseRuleList,
  parseStylesheet,
  readCss,
  rewriteCssUrls,
  sanitizeCssSurrogates,
} from "./css-trial.ts";

describe("CSS Syntax L3 trial (@csstools/css-tokenizer + css-parser-algorithms)", () => {
  it.effect(
    "supports parseStylesheet, parseRuleList, parseDeclarationList, parseBlocksContents with 1-based locations",
    () =>
      Effect.sync(() => {
        const sheet =
          "a {\n  color: red !important;\n}\r\n@media screen {\n  main { --x: { a: 1 }; a:hover { color: blue; } }\n}";
        const rules = parseStylesheet(sheet, {
          skipWhitespace: true,
          skipComments: true,
        });
        assert.strictEqual(rules.length, 2);
        assert.strictEqual(rules[0]?.type, "qualified-rule");
        assert.deepStrictEqual(rules[0]?.location, { line: 1, column: 1 });
        assert.strictEqual(rules[1]?.type, "at-rule");
        assert.deepStrictEqual(rules[1]?.location, { line: 4, column: 1 });

        // `parseRuleList` keeps CDO/CDC as qualified-rule prelude tokens rather than skipping them like top-level stylesheet.
        const ruleList = parseRuleList("main { color: green; } @import 'a.css';", {
          skipWhitespace: true,
        });
        assert.strictEqual(ruleList.length, 2);
        assert.strictEqual(ruleList[0]?.type, "qualified-rule");
        assert.strictEqual(ruleList[1]?.type, "at-rule");

        // `parseBlocksContents` parses both declarations, custom properties containing `{}`, and nested qualified rules.
        const media = rules[1];
        assert.isTrue(media?.type === "at-rule" && media.content !== null);
        if (media?.type === "at-rule" && media.content !== null) {
          const innerRules = parseRuleList(media.content, { skipWhitespace: true });
          assert.strictEqual(innerRules[0]?.type, "qualified-rule");
          if (innerRules[0]?.type === "qualified-rule") {
            const contents = parseBlocksContents(innerRules[0].content, {
              skipWhitespace: true,
              skipComments: true,
            });
            assert.deepStrictEqual(
              contents.map((n) => n.type),
              ["declaration", "qualified-rule"],
            );
            if (contents[0]?.type === "declaration") {
              assert.strictEqual(contents[0].name, "--x");
            }
          }
        }

        // `parseDeclarationList` parses `!important` declarations and preserves 1-based location.
        const decls = parseDeclarationList("  color: red !important;\n  margin: 0;", {
          skipWhitespace: true,
        });
        assert.strictEqual(decls.length, 2);
        assert.isTrue(decls[0]?.type === "declaration" && decls[0].important);
        assert.deepStrictEqual(decls[0]?.location, { line: 1, column: 3 });
        assert.deepStrictEqual(decls[1]?.location, { line: 2, column: 3 });
      }),
  );

  it.effect(
    "contract 1: decodes and rewrites escaped u\\72l(img.png) and escaped @import / image-set",
    () =>
      Effect.sync(() => {
        const cases = [
          String.raw`p { background: u\72l(img.png) }`,
          String.raw`p { background: u\72l("img.png") }`,
          String.raw`p { background: image\-set('img.png' 1x) }`,
          String.raw`@\69mport 'img.png.css';`,
        ];
        for (const sheet of cases) {
          const reading = readCss(sheet);
          assert.isFalse(reading.broken);
          assert.strictEqual(reading.references.length, 1);
          const expectedUrl = sheet.includes(".css") ? "img.png.css" : "img.png";
          assert.strictEqual(reading.references[0]?.value, expectedUrl);

          const rewritten = rewriteCssUrls(sheet, () => "/v1/a.png");
          assert.include(rewritten, '"/v1/a.png"');
        }
      }),
  );

  it.effect(
    'contract 2: handles url("img.png" cross-origin(anonymous)) modifier syntax',
    () =>
      Effect.sync(() => {
        const sheet = 'p { background: url("img.png" cross-origin(anonymous)); }';
        const reading = readCss(sheet);
        assert.isFalse(reading.broken);
        assert.deepStrictEqual(
          reading.references.map((ref) => ref.value),
          ["img.png"],
        );
        const rewritten = rewriteCssUrls(sheet, (url) =>
          url === "img.png" ? "/rev/img.png" : url,
        );
        assert.strictEqual(
          rewritten,
          'p { background: url("/rev/img.png" cross-origin(anonymous)); }',
        );
      }),
  );

  it.effect(
    'contract 3: rejects style="& { color: red; }" as a syntax error in declaration list',
    () =>
      Effect.sync(() => {
        const styleAttr = "& { color: red; }";
        const declNodes = parseDeclarationList(styleAttr, { skipWhitespace: true });
        assert.strictEqual(declNodes[0]?.type, "error");
        assert.deepStrictEqual(declNodes[0]?.location, { line: 1, column: 1 });

        const syntax = cssSyntaxErrors(styleAttr, true);
        assert.strictEqual(syntax.length, 1);
        assert.deepStrictEqual(syntax[0]?.location, { line: 1, column: 1 });
        assert.isTrue(readCss(styleAttr, true).broken);

        // Contrast: inside a style block (`parseBlocksContents`), `& { color: red; }` is valid CSS Nesting.
        const nested = parseBlocksContents(styleAttr, { skipWhitespace: true });
        assert.strictEqual(nested.length, 1);
        assert.strictEqual(nested[0]?.type, "qualified-rule");
      }),
  );

  it.effect(
    "contract 4: unfinished rule before trailing comment reports line 2 (main), not line 4",
    () =>
      Effect.sync(() => {
        const sheet = "a { color: red }\nmain\n\n/* a comment */";
        const drops = cssDropErrors(sheet);
        assert.strictEqual(drops.length, 1);
        assert.strictEqual(drops[0]?.location.line, 2);

        const syntax = cssSyntaxErrors(sheet);
        assert.strictEqual(syntax.length, 1);
        assert.strictEqual(syntax[0]?.location.line, 2);

        // Even when comments are retained in `parseStylesheet`, the unfinished rule still anchors on line 2.
        const nodes = parseStylesheet(sheet);
        const errNode = nodes.find((n) => n.type === "error");
        assert.isDefined(errNode);
        assert.strictEqual(errNode?.location.line, 2);
      }),
  );

  it.effect(
    "contract 5: preserves comments and whitespace byte-for-byte on URL rewrite and handles lone surrogates",
    () =>
      Effect.sync(() => {
        const sheet =
          "/* url(../not-an-asset.png) */\r\n" +
          '@import "./theme.css" layer(palette);\r\n' +
          '@supports (display: grid) { @import "./ignored.css"; @import url(./ignored.css); }\r\n' +
          "main {\r\n" +
          "  /* keep-comment-9317 */\r\n" +
          "  background: url(./a-9317.png);\r\n" +
          '  content: "url(../not-an-asset.png)";\r\n' +
          '  background-image: image-set(url(../1x.png) 1x, "../2x.png" 2x);\r\n' +
          "}\r\n";

        const rewritten = rewriteCssUrls(
          sheet,
          (url) => `/rev/${url.replace(/^\.+\//, "")}`,
        );
        assert.strictEqual(
          rewritten,
          "/* url(../not-an-asset.png) */\r\n" +
            '@import "/rev/theme.css" layer(palette);\r\n' +
            '@supports (display: grid) { @import "./ignored.css"; @import url(./ignored.css); }\r\n' +
            "main {\r\n" +
            "  /* keep-comment-9317 */\r\n" +
            '  background: url("/rev/a-9317.png");\r\n' +
            '  content: "url(../not-an-asset.png)";\r\n' +
            '  background-image: image-set(url("/rev/1x.png") 1x, "/rev/2x.png" 2x);\r\n' +
            "}\r\n",
        );

        // Omitting an unavailable URL drops its declaration while keeping siblings intact.
        const omitted = rewriteCssUrls(
          'main { broken; background: url("x.png"); color: red }',
          () => null,
        );
        assert.include(omitted, "color: red");
        assert.notInclude(omitted, "x.png");

        // CSS surrogate escapes (`\d800`, `\dfff`) decode to U+FFFD and preserve valid astral pairs (`é🍂`).
        const withEscapes = String.raw`:root { --kept: "é🍂"; content: "\d800"; } .\dfff { background: url(\d800.svg); }`;
        const parsedEscapes = parseStylesheet(withEscapes);
        const urls = extractCssUrls(parsedEscapes);
        assert.deepStrictEqual(
          urls.map((u) => u.value),
          ["\ufffd.svg"],
        );
        const sanitized = sanitizeCssSurrogates(withEscapes);
        assert.include(sanitized, "é🍂");
        assert.include(sanitized, "\ufffd");
        assert.isTrue(sanitized.isWellFormed());

        // Raw lone UTF-16 surrogates in JS strings never survive into rewritten UTF-8 output.
        const withRawSurrogate =
          '/* keep */ p { content: "\ud800é🍂"; background: url(./a.png); }';
        const rewrittenSurrogate = rewriteCssUrls(withRawSurrogate, () => "/r/a.png");
        assert.isTrue(rewrittenSurrogate.isWellFormed());
        assert.include(rewrittenSurrogate, "/* keep */");
        assert.include(rewrittenSurrogate, "\ufffdé🍂");
        assert.include(rewrittenSurrogate, 'url("/r/a.png")');
      }),
  );

  it.effect(
    "separates top-level css_syntax errors from in-block css_drops errors",
    () =>
      Effect.sync(() => {
        // Unclosed string, bad URL, and unmatched `)` are top-level `css_syntax` failures.
        assert.isAtLeast(cssSyntaxErrors('a { content: "unclosed').length, 1);
        assert.isAtLeast(cssSyntaxErrors("a { background: url(a b); }").length, 1);
        assert.isAtLeast(cssSyntaxErrors("a { color: red; ) }").length, 1);

        // An unclosed comment at EOF is recovered cleanly without a `css_syntax` error.
        assert.strictEqual(cssSyntaxErrors("a { color: red } /* unclosed").length, 0);

        // A malformed declaration inside a rule block is `css_drops` advice, not `css_syntax`.
        const brokenDecl = "main { broken; color: red }";
        assert.strictEqual(cssSyntaxErrors(brokenDecl).length, 0);
        assert.strictEqual(cssDropErrors(brokenDecl).length, 1);
      }),
  );
});
