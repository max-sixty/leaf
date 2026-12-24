/**
 * Pure-JS packaging trial entrypoint: imports the entire Leaf server parser/schema/Effect
 * stack (without Playwright) to verify zero-`node_modules` execution under `bun --no-install`
 * and standalone `bun build --compile`.
 */
import { BunRuntime, BunServices } from "@effect/platform-bun";
import { parse as parseJs } from "acorn";
import { Console, Effect, FileSystem } from "effect";
import MarkdownIt from "markdown-it";
import { parse as parseHtml } from "parse5";
import { cssDropErrors, rewriteCssUrls } from "./css-trial.ts";
import { validateInstance } from "./schema-trial.ts";
import { parseSettings } from "./toml-trial.ts";

const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const htmlDoc = parseHtml("<!doctype html><html><body><p>Leaf</p></body></html>");
  const jsAst = parseJs("export const leaf = 42;", {
    ecmaVersion: "latest",
    sourceType: "module",
  });
  const rewrittenCss = rewriteCssUrls(
    '/* keep */ p { background: u\\72l(img.png); mask: url("m.png" cross-origin(anonymous)); }',
    (url) => `/v1/${url}`,
  );
  const cssDrops = cssDropErrors("a { color: red }\nmain\n\n/* comment */");
  const markdownHtml = new MarkdownIt().render("# Leaf\n\nReady.").trim();
  yield* validateInstance(
    {
      type: "object",
      properties: {
        ts: { type: "string", format: "date-time" },
        url: { type: "string", format: "uri" },
        tag: { type: "string", pattern: String.raw`^\p{L}+$` },
      },
      required: ["ts", "url", "tag"],
      unevaluatedProperties: false,
    },
    { ts: "2026-04-20T12:00:00Z", url: "https://leaf.page/p/1", tag: "héllo" },
  );
  const settings = yield* parseSettings(
    'host = "127.0.0.1"\nfull_trace = true\nfuture = [1, 2]\n',
    "config.toml",
  );
  const cwdExists = yield* fs.exists(".");

  yield* Console.log(
    JSON.stringify({
      bunVersion: Bun.version,
      htmlNode: htmlDoc.nodeName,
      jsType: jsAst.type,
      rewrittenCss,
      cssDropLine: cssDrops[0]?.location.line ?? null,
      markdownHtml,
      schemaValid: true,
      settings,
      cwdExists,
    }),
  );
}).pipe(Effect.provide(BunServices.layer));

BunRuntime.runMain(program);
