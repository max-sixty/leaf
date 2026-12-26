/**
 * Regenerate the public catalog's stills and the README's demo assets
 * (`leaf-dev site previews`).
 *
 * Captures the first viewport for every catalog example through the production route
 * adapter in isolation (`serveExamples`), records the demo assets (`captureDemo`),
 * verifies the site build from the draft assets, and publishes one asset commit to
 * `max-sixty/leaf-assets`.
 */
import fs from "node:fs";
import path from "node:path";
import { Console, Effect, FileSystem, Layer, Scope } from "effect";
import { CliError, Command } from "effect/cli";
import type { ChildProcessSpawner } from "effect/process";
import type * as Playwright from "playwright-core";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { collectPageExceptions } from "../../../../server/render/console.ts";
import type { RenderFinding } from "../../../../server/render/findings.ts";
import { formatRenderFinding } from "../../../../server/render/format-finding.ts";
import { isHtmlElement, parseSourceDocument } from "../../../../server/source/html.ts";
import { userError } from "../../lib/cli.ts";
import { pinnedAssets, publishAssets, stageAssets } from "../../lib/leaf-assets.ts";
import { runChecked } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  buildSite,
  catalogSources,
  publishPages,
  sourcePackages,
  walkHtmlElements,
} from "./build.ts";
import {
  asUserError,
  makeLeafRunner,
  scopedHeadlessShell,
  scopedServer,
  scopedTab,
  screenshot,
  serveSite,
  settlePage,
  SITE,
  SiteServingLayer,
  tryAsync,
} from "./common.ts";
import { captureDemo } from "./demo.ts";

const WINDOW = { width: 1120, height: 700 } as const;
// A page that draws the whole window lays itself out for a laptop's.
const WHOLE_WINDOW = { width: 1440, height: 900 } as const;
// docs/index.html and docs/examples.html reserve this 8:5 box before a preview loads.
const OUTPUT_SIZE = [896, 560] as const;
const REQUIRED_FONTS: ReadonlyArray<readonly [string, string]> = [
  ["Charter", "Charter"],
  ["system-ui", ".SF NS"],
];

/** Host the capture scene through the production route adapter with isolated state. */
export const serveExamples = (
  site: string,
): Effect.Effect<
  string,
  CliError.UserError,
  Scope.Scope | FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const files = yield* FileSystem.FileSystem;
    const stateHome = yield* files
      .makeTempDirectoryScoped({ prefix: "leaf-preview-state-" })
      .pipe(Effect.mapError(asUserError));
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(Bun.env)) {
      if (v !== undefined) env[k] = v;
    }
    env["XDG_STATE_HOME"] = stateHome;
    return yield* scopedServer({
      command: [...serveSite(), "--port", "0", "--site-root", site],
      logPath: path.join(stateHome, "website.log"),
      event: "container_http_ready",
      healthPath: "/health",
      patienceSeconds: 30,
      cwd: REPO_ROOT,
      env,
    });
  });

const requireCaptureFonts = (page: Playwright.Page) =>
  tryAsync(async () => {
    await page.setContent(
      REQUIRED_FONTS.map(([name]) => `<p style="font-family: ${name}">a</p>`).join(""),
    );
    const session = await page.context().newCDPSession(page);
    try {
      await session.send("DOM.enable");
      await session.send("CSS.enable");
      const doc = (await session.send("DOM.getDocument")) as {
        readonly root: { readonly nodeId: number };
      };
      const queried = (await session.send("DOM.querySelectorAll", {
        nodeId: doc.root.nodeId,
        selector: "p",
      })) as { readonly nodeIds: ReadonlyArray<number> };
      const drawn: Array<string> = [];
      for (const nodeId of queried.nodeIds) {
        const info = (await session.send("CSS.getPlatformFontsForNode", {
          nodeId,
        })) as { readonly fonts: ReadonlyArray<{ readonly familyName: string }> };
        drawn.push(info.fonts[0]?.familyName ?? "");
      }
      const expected = REQUIRED_FONTS.map(([, family]) => family);
      if (
        drawn.length !== expected.length ||
        drawn.some((name, i) => name !== expected[i])
      ) {
        throw new Error(
          "catalog previews require the macOS Charter and San Francisco fonts; " +
            `rendered fonts were ${JSON.stringify(drawn)}`,
        );
      }
    } finally {
      await session.detach();
    }
  });

const wholeDocument = (source: string): boolean => {
  const packages = sourcePackages(source);
  if (packages.length === 1 && packages[0] === "ui") return true;
  const doc = parseSourceDocument(fs.readFileSync(source, "utf8"));
  const body = walkHtmlElements(doc.tree).find((el) => el.tagName === "body");
  if (!body) return false;
  return body.childNodes.some(
    (child) =>
      isHtmlElement(child) &&
      child.tagName !== "main" &&
      child.tagName !== "script" &&
      child.tagName !== "template",
  );
};

/** Copy pinned assets into `target`, supplying a placeholder preview for new routes. */
export const bootstrapAssets = Effect.fn("site.previews.bootstrapAssets")(function* (
  target: string,
  options?: {
    readonly pinned?: string;
    readonly sources?: ReadonlyArray<string>;
  },
) {
  const pinned = options?.pinned ?? (yield* pinnedAssets());
  fs.cpSync(pinned, target, { recursive: true });
  const previewsDir = path.join(target, "examples");
  const existing = fs
    .readdirSync(previewsDir)
    .filter((name) => name.startsWith("example-") && name.endsWith(".jpg"))
    .sort();
  if (existing.length === 0) {
    return yield* userError(`no example-*.jpg found in ${previewsDir}`);
  }
  const fallback = path.join(previewsDir, existing[0]!);
  for (const source of options?.sources ?? catalogSources()) {
    const preview = path.join(previewsDir, `example-${path.parse(source).name}.jpg`);
    if (!fs.existsSync(preview)) fs.copyFileSync(fallback, preview);
  }
  return target;
});

const resizeToJpeg = Effect.fn("site.previews.resizeToJpeg")(function* (
  png: Uint8Array,
  scratch: string,
  stem: string,
) {
  const inPath = path.join(scratch, `${stem}.png`);
  const outPath = path.join(scratch, `${stem}.jpg`);
  fs.writeFileSync(inPath, png);
  const script = [
    "import sys",
    "from PIL import Image",
    "img = Image.open(sys.argv[1]).convert('RGB')",
    `img = img.resize((${OUTPUT_SIZE[0]}, ${OUTPUT_SIZE[1]}), Image.Resampling.LANCZOS)`,
    "img.save(sys.argv[2], 'JPEG', quality=82, optimize=True, progressive=True)",
  ].join("\n");
  yield* runChecked("uv", ["run", "--frozen", "python", "-c", script, inPath, outPath]);
  return new Uint8Array(fs.readFileSync(outPath));
});

export const previewsCommand = Command.make(
  "previews",
  {},
  Effect.fn(function* () {
    const files = yield* FileSystem.FileSystem;
    const sources = catalogSources();
    const captures: Record<string, Uint8Array> = {};

    yield* Effect.scoped(
      Effect.gen(function* () {
        const staging = yield* files
          .makeTempDirectoryScoped({ prefix: "leaf-preview-site-" })
          .pipe(Effect.mapError(asUserError));
        const browser = yield* scopedHeadlessShell;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const checkPage = yield* scopedTab(browser, WINDOW);
            yield* requireCaptureFonts(checkPage);
          }),
        );
        const assets = yield* bootstrapAssets(path.join(staging, "assets"));
        const site = path.join(staging, "site");
        yield* publishPages(site, makeLeafRunner(REPO_ROOT), assets, {
          includeProducts: false,
        });
        const origin = yield* serveExamples(site);
        const page = yield* scopedTab(browser, WINDOW);
        const errors: Array<RenderFinding> = [];
        collectPageExceptions(page, errors);
        for (const source of sources) {
          errors.length = 0;
          const size = wholeDocument(source) ? WHOLE_WINDOW : WINDOW;
          const stem = path.parse(source).name;
          yield* tryAsync(async () => {
            await page.setViewportSize(size);
            await page.goto(`${origin}/examples/${stem}/`);
          });
          yield* settlePage(page);
          const png = yield* screenshot(page);
          if (errors.length > 0) {
            const detail = errors
              .slice(0, 3)
              .map((e) => formatRenderFinding(e).text)
              .join("; ");
            return yield* userError(`${path.basename(source)}: ${detail}`);
          }
          captures[`example-${stem}.jpg`] = yield* resizeToJpeg(png, staging, stem);
        }
      }),
    ).pipe(Effect.provide(SiteServingLayer));

    const demoFiles = yield* captureDemo();

    yield* Effect.scoped(
      Effect.gen(function* () {
        const raw = yield* files
          .makeTempDirectoryScoped({ prefix: "leaf-assets-" })
          .pipe(Effect.mapError(asUserError));
        const checkout = yield* stageAssets(
          { examples: captures, demo: demoFiles },
          raw,
        );
        yield* buildSite(SITE, { assets: checkout });
        const revision = yield* publishAssets(
          checkout,
          "Refresh generated example previews and demo",
        );
        yield* Console.log(`  max-sixty/leaf-assets@${revision}`);
      }),
    ).pipe(Effect.provide(Layer.merge(SiteServingLayer, FileLock.layer)));

    yield* Console.log(
      `✓ ${sources.length} previews and ${Object.keys(demoFiles).length} demo files`,
    );
  }),
).pipe(
  Command.withDescription(
    "Recapture, publish and repin the catalog previews and demo assets.",
  ),
);
