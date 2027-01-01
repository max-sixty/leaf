/**
 * `leaf page check` in a real browser, on what only running the page can tell its
 * author: each widget's own refusal, the page's own code, what a phone can't reach, and
 * the screens the check saves.
 *
 * @module-tag integration
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { runMainCli } from "../commands/cli-test-helpers";
import { writeFiles } from "../platform/fs-test-helpers";
import { readWidgetFixture } from "../source/journey-test-helpers";
import { canonicalPath, KERNEL_PROTOCOL } from "../storage/files";
import { collectPageErrors } from "./console";
import type { RenderFinding } from "./findings";

interface PageCheckReport {
  readonly findings: ReadonlyArray<{
    readonly code: string;
    readonly severity: string;
    readonly text: string;
    readonly values: Readonly<Record<string, unknown>>;
    readonly widths?: readonly [number, number];
  }>;
  readonly browser: {
    readonly asked: ReadonlyArray<string>;
    readonly ran: ReadonlyArray<string>;
    readonly browser: string | null;
    readonly screenshots?: {
      readonly directory: string;
      readonly views: ReadonlyArray<{
        readonly shows: string;
        readonly files: ReadonlyArray<string>;
      }>;
    };
  } | null;
}

const chromiumExecutable = Effect.promise(() =>
  import("playwright-core").then((pw) => pw.chromium.executablePath()),
);

const htmlPage = (body: string) =>
  `<!doctype html><html lang="en"><head><title>Check</title></head><body><main class="layout-column"><h1 id="title">Check</h1>${body}</main></body></html>`;

const errorsIn = ({ findings }: PageCheckReport) =>
  findings.filter(({ severity }) => severity === "error");

/** A page directory, and the check an agent runs on it. */
const makePage = Effect.fn("test.makePage")(function* (
  packages: ReadonlyArray<string>,
  files: Readonly<Record<string, string>> = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const dir = yield* canonicalPath(
    yield* fs.makeTempDirectoryScoped({ prefix: "leaf-page-check-" }),
  );
  const pageDir = pathService.join(dir, "page");
  const stateHome = pathService.join(dir, "state");
  yield* writeFiles(pageDir, {
    "events.jsonl": "",
    "layer.json":
      JSON.stringify({ format: `leaf-layer/${KERNEL_PROTOCOL}`, packages }) + "\n",
    ...files,
  });
  const env = {
    XDG_STATE_HOME: stateHome,
    LEAF_RENDER_VIEWPORT: "fixed",
    LEAF_BROWSER_EXECUTABLE: yield* chromiumExecutable,
    CHROME_PATH: undefined,
    CHROME_BIN: undefined,
  };
  const check = Effect.fnUntraced(function* (
    html: string,
    options?: {
      readonly flags?: ReadonlyArray<string>;
      readonly env?: Readonly<Record<string, string | undefined>>;
    },
  ) {
    yield* writeFiles(pageDir, { "index.html": html });
    const ran = yield* runMainCli(
      ["page", "check", pageDir, ...(options?.flags ?? [])],
      {
        env: { ...env, ...options?.env },
      },
    );
    assert.notStrictEqual(ran.stdout, "", ran.stderr);
    const report = JSON.parse(ran.stdout) as PageCheckReport;
    assert.strictEqual(ran.exitCode, errorsIn(report).length > 0 ? 1 : 0, ran.stdout);
    return report;
  });
  return { check, env, pageDir, stateHome };
});

/** A page's own widget that takes nothing but an id. */
const ownWidget = (tag: string) => ({
  description: `A <${tag}> page widget.`,
  attributes: {
    type: "object",
    properties: {},
    required: ["id"],
    additionalProperties: false,
  },
  content: "empty",
  example: `<${tag} id="example"></${tag}>`,
});

/** A question a playground asks, whose Open preset sets `preset`. */
const playground = (
  id: string,
  preset: string | null,
  options?: { readonly slider?: string; readonly extra?: string },
) => `<lf-group id="${id}-ask" label="How far apart should ${id} lines stand?">
<h2>How far apart should ${id} lines stand?</h2>
<lf-playground id="${id}" controls="top"><form>
${preset === null ? "" : `<button id="${id}-open" commandfor="${id}" command="--set" value="${preset}">Open</button>`}
<label id="${id}-gap">Line height <input type="range" ${options?.slider ?? 'name="gap"'} min="1.2" max="2" step="0.2" value="1.6"></label>
${options?.extra ?? ""}<button>Use these settings</button></form>
<p>Two lines of the same paragraph.</p>
<output name="summary">Use line height <output for="${preset === null ? `${id}-gap` : "gap"}"></output>.</output>
</lf-playground></lf-group>`;

const solidSvg = (color: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300"><rect width="600" height="300" fill="${color}"/></svg>`;

const shot = (attrs = "") =>
  `<lf-shot id="shot-nav" alt="the navigation rail" before="/media/0123456789abcdef.svg" after="/media/fedcba9876543210.svg" ${attrs}></lf-shot>`;

describe("`leaf page check` in a real browser", () => {
  it.live(
    "names each source with no data, and says a page draws copies of a package",
    () =>
      Effect.gen(function* () {
        const { check, env, pageDir } = yield* makePage(
          ["monitoring", "./package-copies/kit"],
          { "package-copies/kit/registry.json": "{}" },
        );
        const html = htmlPage(
          '<p><lf-metric source="orders" key="a"></lf-metric>' +
            '<lf-metric source="orders" key="b"></lf-metric></p>',
        );
        const { findings } = yield* check(html);
        assert.deepStrictEqual(
          findings.map(({ code, severity, values }) => [
            code,
            severity,
            values["source"],
          ]),
          [
            ["no-data", "warning", "orders"],
            ["package-copies", "warning", undefined],
          ],
        );
        assert.strictEqual(
          findings[1]!.values["command"],
          `leaf page init --package monitoring --package PATH/TO/kit ${pageDir}`,
        );

        const stored = yield* runMainCli(
          ["data", "set", pageDir, "orders", "--text"].concat(
            JSON.stringify({ at: "2026-11-24T02:10:00Z", metrics: {} }),
          ),
          { env },
        );
        assert.strictEqual(stored.exitCode, 0, stored.stderr);
        assert.deepStrictEqual((yield* check(html)).findings, []);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  // Only the module that draws a widget knows whether its captures hold a focus, its
  // body parses or its slider can take a value, and one check has to name every refusal.
  it.live("one plain check hears every widget only its module can judge", () =>
    Effect.gen(function* () {
      const { check, env } = yield* makePage(
        ["reading", "ui", "diagram", "playground"],
        {
          "media/0123456789abcdef.svg": solidSvg("#d2dceb"),
          "media/fedcba9876543210.svg": solidSvg("#ebd7cd"),
        },
      );
      const tickBox = '<label><input type="checkbox" name="wide"> Wide</label>';
      const refused = yield* check(
        htmlPage(
          shot('focus="500 200 300 300"') +
            '<lf-diagram id="d-broken"><pre>\nleaf-unsupported\n  Ada,Review,3\n</pre></lf-diagram>' +
            playground("between", "gap=1.7") +
            playground("worded", "gap=wide") +
            playground("ticked", "wide=on", { extra: tickBox }) +
            playground("nameless", null, { slider: "" }),
        ),
      );
      assert.deepStrictEqual(refused.browser?.ran, ["page code"]);
      const errors = errorsIn(refused);
      const refusalOf = (id: string) => {
        const about = errors.filter(({ text }) => text.includes(`id="${id}"> failed:`));
        assert.lengthOf(about, 1, JSON.stringify(errors, null, 2));
        return about[0]!.text;
      };
      assert.include(
        refusalOf("shot-nav"),
        "failed: focus 500,200 300×300 CSS px falls outside",
      );
      const diagram = refusalOf("d-broken");
      assert.include(diagram, "No diagram type detected");
      assert.include(diagram, "/widgets/lf-diagram.js:");
      // The author's own body isn't quoted back in place of the reason.
      assert.notInclude(diagram, "Ada,Review,3");
      assert.include(
        refusalOf("between"),
        "preset Open sets gap to 1.7, which it can't hold; its min, max and step make that 1.8",
      );
      // A slider given words takes its middle value, which is no advice to offer.
      assert.include(
        refusalOf("worded"),
        "preset Open sets gap to wide, which it can't hold\n",
      );
      assert.include(
        refusalOf("ticked"),
        "preset Open sets wide to on, which it can't hold\n",
      );
      assert.include(
        refusalOf("nameless"),
        '<output for="nameless-gap"> names no field',
      );
      assert.lengthOf(errors, 6);

      const corrected = yield* check(
        htmlPage(
          shot() +
            playground("between", "gap=1.8") +
            playground("ticked", "wide=true", { extra: tickBox }),
        ),
      );
      assert.deepStrictEqual(errorsIn(corrected), []);
      assert.strictEqual(corrected.browser?.browser, env.LEAF_BROWSER_EXECUTABLE);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a plain check shows the page beside every fault it names", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const { check } = yield* makePage(["default", "diagram"]);
      const broken = yield* check(
        htmlPage(
          '<lf-options id="pick"><lf-option id="a">One</lf-option></lf-options>' +
            '<lf-diagram id="flow"><pre>not a diagram</pre></lf-diagram>' +
            '<p style="block-size: 3000px">Long.</p>',
        ),
      );
      assert.deepStrictEqual(
        errorsIn(broken).map(({ code }) => code),
        ["unnamed-question", "page-report"],
      );
      const { directory, views } = broken.browser!.screenshots!;
      assert.lengthOf(views, 2);
      assert.strictEqual(views[0]!.shows, "desktop, the whole page");
      assert.isTrue(views[1]!.shows.startsWith("phone, the whole page"));
      for (const [view, width] of [
        [views[0]!, 1280],
        [views[1]!, 390],
      ] as const) {
        const screens = yield* Effect.forEach(view.files, (file) =>
          fs.readFile(pathService.join(directory, file)),
        );
        assert.isAbove(screens.length, 1);
        const header = new DataView(screens[0]!.buffer, screens[0]!.byteOffset);
        assert.strictEqual(header.getUint32(16), width);
        assert.strictEqual(header.getUint32(20), 720);
        // The page's words stand on the first screen, and blank space alone on the second.
        assert.isAbove(screens[0]!.length, screens[1]!.length);
      }

      const clean = yield* check(htmlPage('<p id="words">Words.</p>'));
      assert.deepStrictEqual(
        [errorsIn(clean), clean.browser!.screenshots!.views.map(({ shows }) => shows)],
        [[], ["desktop, the whole page", "phone, the whole page"]],
      );
      const kept = yield* fs.readDirectory(clean.browser!.screenshots!.directory);
      assert.sameMembers(
        kept.filter((name) => name.endsWith(".png")),
        clean.browser!.screenshots!.views.flatMap(({ files }) => files),
      );

      // Markup that leaves nothing to draw is reported alone.
      const undrawn = yield* check("<title>No head</title><p>Words.</p>");
      assert.include(
        undrawn.findings.map(({ code }) => code),
        "head-count",
      );
      assert.isNull(undrawn.browser);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a plain check advises on what a phone can't reach", () =>
    Effect.gen(function* () {
      const { check } = yield* makePage(["default"]);
      const box = (id: string, width: number) =>
        `<p id="${id}" style="inline-size: ${width}px; text-align: end">Words.</p>`;
      const cut = yield* check(
        htmlPage(
          `${box("narrow", 300)}<div style="overflow: hidden">${box("cut", 600)}</div>`,
        ),
      );
      const scrolled = yield* check(htmlPage(box("narrow", 300) + box("wide", 600)));
      assert.deepStrictEqual(
        [cut, scrolled].map(({ findings }) =>
          findings.map(({ code, severity, text }) => [
            code,
            severity,
            /id=(narrow|cut|wide)/.exec(text)?.[1],
          ]),
        ),
        [[["clipped-out", "warning", "cut"]], [["page-scrolls", "warning", "wide"]]],
      );
      assert.deepStrictEqual(scrolled.findings[0]!.widths, [390, 390]);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a check runs the code a page authored and names the line that threw", () =>
    Effect.gen(function* () {
      const rejecting = yield* readWidgetFixture("rejecting-loader");
      const rejectedAt =
        rejecting
          .split("\n")
          .findIndex((line) => line.trimStart().startsWith("throw ")) + 1;
      const { check, env, pageDir, stateHome } = yield* makePage(["default"], {
        "page/registry.json": JSON.stringify({
          "lf-film": ownWidget("lf-film"),
          "lf-loader": ownWidget("lf-loader"),
        }),
        "page/film.js":
          "export const paint = (el, step) =>\n  (el.textContent = (step.cmp ?? []).map(String).join());\n",
        "page/widgets/lf-film.js": yield* readWidgetFixture("painted-film"),
        "page/widgets/lf-loader.js": rejecting,
      });
      const html = htmlPage(
        '<lf-film id="film"></lf-film><lf-loader id="loader"></lf-loader>',
      );
      const broken = yield* check(html);
      const errors = errorsIn(broken);
      assert.lengthOf(errors, 2, JSON.stringify(errors, null, 2));
      const said = errors.map(({ text }) => text).join("\n");
      // The painter's throw names the module that threw, not the widget that called it.
      assert.include(said, "map is not a function");
      assert.include(said, "at paint (");
      assert.include(said, "/page/film.js:2:");
      assert.include(said, "Error: the trace never loaded");
      assert.include(said, `/page/widgets/lf-loader.js:${rejectedAt}`);

      // The page got ready all the same, so the render check reads the rest of it and
      // says neither error again.
      const rendered = yield* check(html, { flags: ["--render"] });
      assert.deepStrictEqual(
        errorsIn(rendered).map(({ code }) => code),
        errors.map(({ code }) => code),
      );
      assert.deepStrictEqual(rendered.browser?.ran, ["page code", "render check"]);
      const shown = rendered.browser!.screenshots!.views.map(
        ({ shows }) => shows.split(",")[0],
      );
      assert.includeMembers(shown, ["desktop", "phone"]);

      // A host with no browser gets a note rather than a refusal, naming the one
      // variable that host set.
      const missing = `${stateHome}/not-a-browser`;
      const unrun = yield* check(html, {
        flags: ["--render"],
        env: { LEAF_BROWSER_EXECUTABLE: undefined, CHROME_PATH: missing },
      });
      assert.deepStrictEqual(
        [unrun.browser?.asked, unrun.browser?.ran, unrun.browser?.browser],
        [["page code", "render check"], [], null],
      );
      const why = unrun.findings.find(({ code }) => code === "no-browser")?.values[
        "error"
      ] as string;
      assert.isTrue(why.startsWith("no browser launched: "), why);
      assert.include(why, `CHROME_PATH named ${missing}`);
      assert.notInclude(why, "LEAF_BROWSER_EXECUTABLE");

      yield* writeFiles(pageDir, {
        "page/film.js": "export const paint = (el) => (el.textContent = 'painted');\n",
        "page/widgets/lf-loader.js": yield* readWidgetFixture("clean-loader"),
      });
      const clean = yield* check(html);
      assert.deepStrictEqual(errorsIn(clean), []);
      assert.strictEqual(clean.browser?.browser, env.LEAF_BROWSER_EXECUTABLE);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  // The names are joined as the page runs, where the static check can't read them.
  it.live(
    "a check reports a file the page's code needs, and each missing file once",
    () =>
      Effect.gen(function* () {
        const { check, pageDir } = yield* makePage(["default"], {
          "page/registry.json": JSON.stringify({ "lf-film": ownWidget("lf-film") }),
          "page/film.js":
            'const { label } = await import(["./helper", "js"].join("."));\nexport const paint = (el) => (el.textContent = label);\n',
          "page/widgets/lf-film.js": yield* readWidgetFixture("painted-film"),
        });
        const html = htmlPage(
          `<lf-film id="film"></lf-film><img id="pic" alt="A picture" width="20" height="20">
<script type="module">document.getElementById("pic").src = ["/page/missing-image", "png"].join(".");</script>`,
        );
        const plain = yield* check(html);
        const reports = errorsIn(plain);
        assert.deepStrictEqual(
          [...new Set(reports.map(({ code }) => code))],
          ["page-report"],
        );
        assert.isTrue(
          reports.some(
            ({ text }) => text.includes("<lf-film") && text.includes("TypeError"),
          ),
          JSON.stringify(reports, null, 2),
        );

        // The render check opens the page again for its screens, where the browser logs the
        // same missing files a second time.
        const rendered = yield* check(html, { flags: ["--render"] });
        const missing = errorsIn(rendered)
          .filter(({ code }) => code === "console-error")
          .map(({ values }) => String(values["url"]).split("/").at(-1));
        assert.sameMembers(missing, ["helper.js", "missing-image.png"]);
        assert.isNotEmpty(rendered.browser!.screenshots!.views);

        // The page's own code never needed the image, so a plain check leaves it alone.
        yield* writeFiles(pageDir, {
          "page/helper.js": 'export const label = "loaded";\n',
        });
        assert.deepStrictEqual(errorsIn(yield* check(html)), []);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a render check fails a page that fails only on its phone screens", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const touchOnly = yield* makePage(["default"], {
        "page/registry.json": JSON.stringify({
          "lf-touch-only": ownWidget("lf-touch-only"),
        }),
        "page/widgets/lf-touch-only.js": yield* readWidgetFixture("touch-refusing"),
      });
      const seat = '<lf-touch-only id="touch-only"></lf-touch-only>';
      for (const [script, before] of [
        ["", []],
        ["<script>throw Error('broken');</script>", ["page-report"]],
      ] as const) {
        const report = yield* touchOnly.check(htmlPage(seat + script), {
          flags: ["--render"],
        });
        const errors = errorsIn(report);
        assert.deepStrictEqual(
          errors.map(({ code }) => code),
          [...before, "console-error"],
        );
        const said = String(errors.at(-1)!.values["text"]);
        assert.isTrue(
          said.startsWith(
            'opened for the phone screens, leaf: <lf-touch-only id="touch-only"> failed: ',
          ),
          said,
        );
        assert.include(said, "This module refuses touch");
        assert.deepStrictEqual(report.browser?.ran, ["page code", "render check"]);
        // The desktop screens it had taken by then leave with the directory they were in.
        assert.isUndefined(report.browser?.screenshots);
        assert.deepStrictEqual(
          yield* fs.readDirectory(`${touchOnly.stateHome}/leaf/screenshots`),
          [],
        );
      }
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});

describe("errors a page throws", () => {
  it("keep their throw site in each document the page holds", async () => {
    const { chromium } = await import("playwright-core");
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const errors: Array<RenderFinding> = [];
      collectPageErrors(page, errors);
      await page.setContent('<iframe srcdoc="<p>Child</p>"></iframe>');
      for (const [frame, thrower] of [
        [page.mainFrame(), "readCamera"],
        [page.frames()[1]!, "readChildCamera"],
      ] as const) {
        const thrown = page.waitForEvent("pageerror");
        await frame.evaluate(
          `setTimeout(function ${thrower}() { throw Error("camera failed"); }, 0)`,
        );
        await thrown;
      }
      const texts = errors.map(({ values }) => String(values?.["text"]));
      assert.lengthOf(texts, 2);
      for (const text of texts) assert.include(text, "camera failed");
      assert.include(texts[0]!, "readCamera");
      assert.include(texts[1]!, "readChildCamera");
    } finally {
      await browser.close();
    }
  });
});
