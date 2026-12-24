/**
 * Full packaging trial entrypoint: exercises the entire pure-JS parser/schema/Effect
 * stack PLUS `playwright` launching system Chrome (matching
 * `src/leaf/pages/render_check/browser.py` on macOS).
 */
import { BunRuntime, BunServices } from "@effect/platform-bun";
import { parse as parseJs } from "acorn";
import { Console, Effect, Schema } from "effect";
import MarkdownIt from "markdown-it";
import { parse as parseHtml } from "parse5";
import { chromium } from "playwright";
import { rewriteCssUrls } from "./css-trial.ts";
import { validateInstance } from "./schema-trial.ts";
import { parseSettings } from "./toml-trial.ts";

class BrowserProbeError extends Schema.TaggedError<
  BrowserProbeError,
  { readonly brand: unique symbol }
>()("BrowserProbeError", {
  message: Schema.String,
}) {}

const launchChromeProbe = Effect.fn("bundleEntryFull.launchChromeProbe")(function* (
  executablePath: string | undefined,
) {
  return yield* Effect.tryPromise({
    try: async () => {
      const launchOptions =
        executablePath !== undefined
          ? { executablePath, headless: true }
          : { channel: "chrome", headless: true };
      const browser = await chromium.launch(launchOptions);
      try {
        const context = await browser.newContext({
          viewport: { width: 800, height: 600 },
        });
        const page = await context.newPage();
        await page.route("https://leaf.invalid/**", (route) =>
          route.fulfill({
            status: 200,
            contentType: "text/html",
            body: "<!doctype html><html><body><h1 id='title'>Leaf Chrome OK</h1></body></html>",
          }),
        );
        await page.goto("https://leaf.invalid/");
        const heading = await page.locator("#title").textContent();
        const evaluated = await page.evaluate(
          () =>
            (globalThis as { document?: { title?: string } }).document !== undefined,
        );
        const cdp = await browser.newBrowserCDPSession();
        const sysInfo = (await cdp.send("SystemInfo.getInfo")) as {
          readonly commandLine?: string;
        };
        const screenshot = await page.screenshot();
        return {
          mode: executablePath !== undefined ? "executablePath" : "channel:chrome",
          heading,
          evaluated,
          screenshotBytes: screenshot.length,
          hasCommandLine: typeof sysInfo.commandLine === "string",
        };
      } finally {
        await browser.close();
      }
    },
    catch: (cause) =>
      new BrowserProbeError({
        message: cause instanceof Error ? cause.message : String(cause),
      }),
  });
});

const program = Effect.gen(function* () {
  const args = Bun.argv.slice(2);
  const shouldLaunch = args.includes("--launch-chrome");
  const execFlagIdx = args.indexOf("--executable-path");
  const executablePath = execFlagIdx >= 0 ? args[execFlagIdx + 1] : undefined;

  const htmlNode = parseHtml("<p>ok</p>").nodeName;
  const jsType = parseJs("export const x = 1;", {
    ecmaVersion: "latest",
    sourceType: "module",
  }).type;
  const css = rewriteCssUrls("p { background: u\\72l(a.png) }", (u) => `/r/${u}`);
  const md = new MarkdownIt().render("# ok").trim();
  yield* validateInstance({ type: "string", format: "uri" }, "https://leaf.page/");
  const settings = yield* parseSettings('host = "127.0.0.1"', "config.toml");

  const chrome = shouldLaunch ? yield* launchChromeProbe(executablePath) : null;

  yield* Console.log(
    JSON.stringify({
      bunVersion: Bun.version,
      htmlNode,
      jsType,
      css,
      md,
      settings,
      chrome,
    }),
  );
}).pipe(Effect.provide(BunServices.layer));

BunRuntime.runMain(program);
