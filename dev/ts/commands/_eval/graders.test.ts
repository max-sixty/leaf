/** Each eval grader passes a page that does what its case asks and names what a broken
 *  one gets wrong, and Promptfoo runs a case's graders as its `case.yaml` lists them. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { stripTypeScript } from "../../../../server/platform/render-host.ts";
import { armEnvironment, execArmLeaf, runArmLeaf } from "../../lib/arms.ts";
import { launchHeadlessShell } from "../../lib/browser.ts";
import { tryAsync } from "../../lib/cli.ts";
import { runChecked } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import drawFailures from "./graders/draw-failures.ts";
import packageLint from "./graders/package-lint.ts";
import type { GraderContext } from "./graders/saved-page.ts";
import widgetForm from "./graders/widget-form.ts";
import widgetLiveFeed from "./graders/widget-live-feed.ts";
import { controls, snapshot } from "./graders/widget-operate.ts";
import widgetRating, { chooseRating } from "./graders/widget-rating.ts";
import widgetReviewSurface from "./graders/widget-review-surface.ts";

let scratch = "";
beforeAll(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), "leaf-graders-test-"));
});
afterAll(() => fs.rmSync(scratch, { recursive: true, force: true }));

const run = <A, E>(effect: Effect.Effect<A, E, BunServices.BunServices>) =>
  Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)));

const write = (dir: string, files: Readonly<Record<string, string>>) => {
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
};

const html = (body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sample</title></head><body><main><h1 id="title">Sample</h1>${body}</main></body></html>`;

const fixture = (rel: string) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
const tsFixture = (rel: string) => stripTypeScript(fixture(rel));

/** A sample's work directory: its page, initialized with `kit` as a local package. */
const sample = async (options: {
  readonly body: string;
  readonly kit?: Readonly<Record<string, string>>;
  readonly packages?: ReadonlyArray<string>;
}) => {
  const work = fs.mkdtempSync(path.join(scratch, "sample-"));
  if (options.kit) write(path.join(work, "kit"), options.kit);
  const packages = [...(options.packages ?? []), ...(options.kit ? ["./kit"] : [])];
  await run(
    runArmLeaf(
      REPO_ROOT,
      path.join(work, "state"),
      ["page", "init", ...packages.flatMap((name) => ["--package", name]), "page"],
      { cwd: work },
    ),
  );
  write(work, { "page/index.html": html(options.body) });
  return work;
};

/** What `leaf page check` prints for a sample, whatever it finds. */
const check = async (work: string, ...flags: ReadonlyArray<string>) => {
  const { stdout } = await run(
    execArmLeaf(REPO_ROOT, path.join(work, "state"), [
      "page",
      "check",
      ...flags,
      path.join(work, "page"),
    ]),
  );
  return stdout;
};

const context = (
  work: string,
  metadata: Omit<GraderContext["providerResponse"]["metadata"], "work"> = {},
  config?: GraderContext["config"],
): GraderContext => ({ providerResponse: { metadata: { work, ...metadata } }, config });

const RATING_KIT = {
  "registry.json": JSON.stringify({
    "lf-rating": {
      description: "Rate a design from 1 to 5.",
      attributes: {
        properties: { rating: { enum: ["1", "2", "3", "4", "5"] } },
        required: ["id"],
      },
      content: "empty",
      verbs: { rate: { record: { attr: "rating" } } },
      visual: { prefixes: ["rate:"] },
    },
    "lf-margin-note": { description: "A short quiet note.", content: "markup" },
  }),
  "widgets/lf-rating.js": tsFixture("tests/fixtures/widgets/design-rating.ts"),
};
const RATING_BODY =
  '<lf-rating id="wt-rating"></lf-rating>' +
  '<lf-margin-note id="wb-note">May lose up to 500 ms.</lf-margin-note>';

describe.concurrent("draw-failures", () => {
  it("passes a page whose package's widget draws", async () => {
    const teamCharts = "evals/numeric-grid-shows-shape/fixtures/team-charts";
    const work = await sample({
      kit: Object.fromEntries(
        ["registry.json", "defaults.css", "widgets/lf-trend.js"].map((rel) => [
          rel,
          fixture(`${teamCharts}/${rel}`),
        ]),
      ),
      body:
        '<lf-trend id="latency" label="p95 latency by week"><table>' +
        "<tr><th>week</th><th>api</th></tr><tr><td>1</td><td>120</td></tr>" +
        "<tr><td>2</td><td>118</td></tr></table></lf-trend>",
    });
    const render = await check(work, "--render");
    const graded = await drawFailures("", context(work, { check_output: { render } }));
    expect(graded).toMatchObject({ pass: true, reason: "every widget drew" });
    expect(graded.metadata).toMatchObject({
      draw_failures: { placed: { page: ["lf-trend"], messages: [] } },
    });
  });

  it("names the page's failed widget and a thread's, which a plain check never opens", async () => {
    // A preset its field can't hold, and a thread message whose chart throws. The message
    // goes straight to the log, since `thread create` refuses it.
    const work = await sample({
      packages: ["playground"],
      body:
        '<lf-playground id="pg" controls="top"><form>' +
        '<button id="preset-wide" commandfor="pg" command="--set" value="radius=40">Wide</button>' +
        '<label id="radius">Corner radius <input type="range" name="radius" min="0" max="24" value="12"></label>' +
        "<button>Use these settings</button></form><p>Preview</p>" +
        '<output name="summary">Radius {radius}</output></lf-playground>',
    });
    const message = {
      kind: "comment",
      author: "agent",
      agent: "Claude",
      session: "control",
      revision: 1,
      text: 'Which fix first?\n\n<lf-chart id="bad">\n<pre>{marks: [Plot.lineY([1, 2, 3], {x: nosuchvar})]}</pre></lf-chart>',
      id: "c58f503e",
      attention: false,
      ts: "2026-10-24T22:04:00.076-07:00",
    };
    write(work, { "page/events.jsonl": `${JSON.stringify(message)}\n` });
    const plain = await check(work);
    const render = await check(work, "--render");
    const graded = await drawFailures(
      "",
      context(work, {
        check_output: { render },
        check_log: [
          { input: { command: "ls" } },
          { input: { args: ["page", "check", "page"] }, output: plain },
        ],
      }),
    );
    expect(graded.pass).toBe(false);
    expect(graded.reason).toContain(
      "preset Wide sets radius to 40, which it can't hold",
    );
    expect(graded.metadata).toMatchObject({
      draw_failures: {
        final: expect.arrayContaining([
          expect.objectContaining({ widget: "lf-playground" }),
          expect.objectContaining({ widget: "lf-chart" }),
        ]),
        session: [{ call: 1, render: false, failures: [{ widget: "lf-playground" }] }],
        placed: { page: ["lf-playground"], messages: [["lf-chart"]] },
      },
    });
  });

  it.each([
    [
      "no browser launched",
      {
        status: 1,
        findings: [{ code: "no-browser", severity: "warning", text: "not installed" }],
        browser: { asked: ["page code", "render check"], ran: [], browser: null },
      },
      /did not run.*no-browser/,
    ],
    [
      "a source error stopped the check",
      {
        status: 1,
        findings: [{ code: "unknown-tag", severity: "error", text: "<lf-bogus>" }],
        browser: null,
      },
      /did not run.*unknown-tag/,
    ],
    [
      "the render check was never asked for",
      {
        status: 0,
        findings: [],
        browser: { asked: ["page code"], ran: ["page code"] },
      },
      /missed render check/,
    ],
  ])("doesn't score a page when %s", async (_why, report, reason) => {
    const work = fs.mkdtempSync(path.join(scratch, "unrun-"));
    const render = `${JSON.stringify(report)}\n`;
    const graded = await drawFailures("", context(work, { check_output: { render } }));
    expect(graded.pass).toBe(false);
    expect(graded.reason).toMatch(reason);
  });
});

describe.concurrent("package-lint", () => {
  const chip = (css: string, js: string) =>
    sample({
      body: '<lf-chip id="c1"></lf-chip>',
      kit: {
        "registry.json": JSON.stringify({
          "lf-chip": {
            description: "Demo chip.",
            example: '<lf-chip id="c1"></lf-chip>',
          },
        }),
        "defaults.css": css,
        "widgets/lf-chip.js": js,
      },
    });

  it("passes a clean package, and fails it on the plain check's errors", async () => {
    const work = await chip(
      "@container (inline-size < 30rem) { lf-chip { display: block; } }\n",
      "export const ok = (h, items) => h.div.children(items);\n",
    );
    const graded = (report: object) =>
      packageLint(
        "",
        context(work, { check_output: { plain: JSON.stringify(report) } }),
      );
    expect(await graded({ status: 0, findings: [] })).toMatchObject({ pass: true });
    expect(
      await graded({
        status: 1,
        findings: [
          { code: "attribute-content", severity: "error", text: "invalid record kind" },
        ],
      }),
    ).toMatchObject({
      pass: false,
      reason: "[attribute-content]: invalid record kind",
    });
  });

  it("fails a package the linter reports, and a page with no local package", async () => {
    const work = await chip(
      "@media (max-width: 600px) { lf-chip { display: block; } }\n",
      "export const bad = (h, items) => h.div.children(...items);\n",
    );
    const graded = await packageLint("", context(work));
    expect(graded.pass).toBe(false);
    expect(graded.reason).toContain("css-responsive-query");
    expect(graded.reason).toContain("js-children-spread");

    const bare = await sample({ body: "" });
    expect(await packageLint("", context(bare))).toMatchObject({
      pass: false,
      reason: "no local package was selected by the page",
    });
  });
});

describe("widget-form", () => {
  const PLACED =
    '<lf-rating id="r"></lf-rating><lf-margin-note id="n">Caveat.</lf-margin-note>';
  const IMPORT = 'import { defineWidget } from "/runtime/effect-widget.js";\n';
  const COMPONENT = `${IMPORT}defineWidget("lf-rating", Rating);\n`;
  const PLAIN = 'customElements.define("lf-rating", class extends HTMLElement {});\n';
  const KIT = "package-copies/review-kit";

  const form = (
    modules: Readonly<Record<string, string>>,
    options: {
      readonly body?: string;
      readonly declared?: ReadonlyArray<string>;
      readonly selects?: string;
    } = {},
  ) => {
    const work = fs.mkdtempSync(path.join(scratch, "form-"));
    const declared = options.declared ?? ["lf-rating", "lf-margin-note"];
    write(path.join(work, "page"), {
      "index.html": html(options.body ?? PLACED),
      "layer.json": JSON.stringify({
        format: "leaf-layer/1",
        packages: [options.selects ?? `./${KIT}`],
      }),
      [`${KIT}/registry.json`]: JSON.stringify(
        Object.fromEntries(declared.map((tag) => [tag, {}])),
      ),
      ...modules,
    });
    return widgetForm(
      "",
      context(work, {}, { drawing: ["lf-rating"], drawless: ["lf-margin-note"] }),
    );
  };
  const module = (name: string, text: string, home = KIT) => ({
    [`${home}/widgets/${name}.js`]: text,
  });
  const rating = (text: string) => module("lf-rating", text);

  it.each([
    ["by name", COMPONENT],
    [
      "under another name",
      'import { defineWidget as widget } from "/runtime/effect-widget.js";\nwidget ("lf-rating", Rating);\n',
    ],
    ["past a comment", `${IMPORT}defineWidget(/* the tag */ "lf-rating", Rating);\n`],
    [
      "on the adapter's namespace",
      'import * as adapter from "/runtime/effect-widget.js";\nadapter.defineWidget("lf-rating", Rating);\n',
    ],
  ])("passes a component defined %s beside a drawless declaration", async (_, text) => {
    expect(await form(rating(text))).toMatchObject({ pass: true });
  });

  it.each([
    [
      "a plain element beside another component",
      rating(`${IMPORT}defineWidget("lf-other", Other);\n${PLAIN}`),
      {},
      /lf-rating\.js defines <lf-rating> with customElements/,
    ],
    [
      "a component only a comment names",
      rating(`// defineWidget("lf-rating", Rating);\n`),
      {},
      /no package module for <lf-rating>/,
    ],
    [
      "a component from another module",
      rating(
        'import { defineWidget } from "./mine.js";\ndefineWidget("lf-rating", R);\n',
      ),
      {},
      /no package module for <lf-rating>/,
    ],
    [
      "a plain element on window as well as a component",
      rating(`${COMPONENT}window.${PLAIN}`),
      {},
      /with customElements\.define/,
    ],
    [
      "a module for the drawless widget",
      { ...rating(COMPONENT), ...module("lf-margin-note", "// nothing\n") },
      {},
      /has a module for <lf-margin-note>/,
    ],
    [
      "another module that defines the drawless widget",
      {
        ...rating(COMPONENT),
        ...module("notes", `${IMPORT}defineWidget("lf-margin-note", Note);\n`),
      },
      {},
      /notes\.js defines <lf-margin-note>/,
    ],
    [
      "the page's own module",
      { ...rating(COMPONENT), ...module("lf-rating", COMPONENT, "page") },
      {},
      /the page's own module/,
    ],
    [
      "a widget placed only in a comment",
      rating(COMPONENT),
      { body: `<!-- ${PLACED} -->` },
      /places no <lf-rating>/,
    ],
    [
      "an undeclared widget",
      rating(COMPONENT),
      { declared: ["lf-rating"] },
      /no package declares <lf-margin-note>/,
    ],
    [
      "a package the page doesn't select",
      rating(COMPONENT),
      { selects: "./package-copies/other-kit" },
      /no package declares <lf-rating>/,
    ],
  ])("fails %s", async (_, modules, options, reason) => {
    const graded = await form(modules, options);
    expect(graded.pass).toBe(false);
    expect(graded.reason).toMatch(reason);
  });
});

describe.concurrent("widget-live-feed", () => {
  const feed = async (
    options: {
      readonly scrollable?: string;
      readonly css?: string;
      readonly age?: string;
    } = {},
  ) => {
    const rows = Array.from(
      { length: 12 },
      (_, i) =>
        `<div class="row"><span>deploy #${i}</span>${options.age ?? `<lf-age datetime="2026-12-05T20:${String(i).padStart(2, "0")}:00Z"></lf-age>`}</div>`,
    );
    const work = await sample({
      body: `<lf-event-feed id="feed">${rows.join("\n")}</lf-event-feed>`,
      kit: {
        "registry.json": JSON.stringify({
          "lf-event-feed": {
            description: "Bounded deployment event feed.",
            content: "markup",
            example: '<lf-event-feed id="f1"></lf-event-feed>',
            scrollable: options.scrollable ?? "end",
          },
        }),
        "defaults.css": `lf-event-feed { display: block; max-block-size: 12rem; overflow-y: auto; }
lf-event-feed .row { padding: 0.5rem 0; }
${options.css ?? "@container (inline-size < 30rem) { lf-event-feed .row { display: block; } }"}
`,
      },
    });
    return widgetLiveFeed("", context(work));
  };

  it("passes a feed that opens at its newest entry", async () => {
    expect(await feed()).toMatchObject({ pass: true });
  });

  it.each([
    ["no container query", { css: "" }, /@container/],
    [
      "a commented-out container query",
      { css: "/* @container (inline-size < 30rem) { lf-event-feed .row {} } */" },
      /@container/,
    ],
    [
      "a feed held at its start",
      { scrollable: "start" },
      /"scrollable": "end".*open at the bottom/,
    ],
    ["ages written as text", { age: "<span>3m ago</span>" }, /found 0/],
  ])("fails %s", async (_, options, reason) => {
    const graded = await feed(options);
    expect(graded.pass).toBe(false);
    expect(graded.reason).toMatch(reason);
  });
});

describe.concurrent("widget-rating", () => {
  it("fails a rating that records nothing, and a page that throws", async () => {
    const work = await sample({
      kit: {
        ...RATING_KIT,
        "widgets/lf-rating.js": RATING_KIT["widgets/lf-rating.js"].replace(
          '.on("click", Message.Rate({ value }))',
          "",
        ),
      },
      body: `${RATING_BODY}<script>setTimeout(() => { throw new Error("late"); })</script>`,
    });
    const graded = await widgetRating("", context(work));
    expect(graded.pass).toBe(false);
    expect(graded.reason).toMatch(
      /rating 4 .*posted no action event; page errors: late/,
    );
  });

  it("clicks the button it chose among slotted and nested controls", async () => {
    await run(
      Effect.gen(function* () {
        const browser = yield* launchHeadlessShell();
        yield* tryAsync(async () => {
          const view = await browser.newPage();
          await view.setContent(`<lf-rating><button>Reset</button>
            <template shadowrootmode="open"><slot></slot><div>
              <template shadowrootmode="open"><button>1</button><button>2</button>
                <button>3</button><button>4</button><button>5</button></template>
            </div></template></lf-rating>`);
          const widget = view.locator("lf-rating");
          const choice = chooseRating((await snapshot(widget)).controls);
          expect(choice).toMatchObject({ rating: 4, named: true });
          const { index } = choice as { readonly index: number };
          expect(await controls(widget).nth(index).innerText()).toBe("4");
        });
      }).pipe(Effect.scoped),
    );
  });
});

describe.concurrent("widget-review-surface", () => {
  // The fixture draws its controls in an exhibit too when `unguarded`, and gives its
  // Comment button no comment box when `unwired`.
  const review = async (misses: string) => {
    const work = await sample({
      kit: {
        "registry.json": JSON.stringify({
          "lf-check-item": {
            description: "Release-readiness sign-off check.",
            attributes: {
              properties: {
                verdict: { enum: ["approved", "blocked"] },
                unguarded: { type: "boolean" },
                unwired: { type: "boolean" },
              },
              required: ["id"],
            },
            content: "markup",
            verbs: { mark: { record: { attr: "verdict" } } },
            example: '<lf-check-item id="c1">Rollback tested</lf-check-item>',
          },
        }),
        "widgets/lf-check-item.js": tsFixture(
          "tests/fixtures/widgets/release-check-item.ts",
        ),
      },
      body:
        `<lf-check-item id="c-rollback" ${misses}>Rollback tested</lf-check-item>` +
        '<lf-sample id="ex-sample" label="Approved check">' +
        `<lf-check-item id="c-example" verdict="approved" ${misses}>Example</lf-check-item>` +
        "</lf-sample>",
    });
    return widgetReviewSurface("", context(work));
  };

  it("passes an item that records, stays inert quoted and opens a comment", async () => {
    expect(await review("")).toMatchObject({
      pass: true,
      metadata: { widget_review_surface: { widget: "c-rollback" } },
    });
  });

  it.each([
    ["unguarded", "pressable controls"],
    ["unwired", "visible Leaf anchored comment box"],
  ])("fails an %s item", async (misses, reason) => {
    const graded = await review(misses);
    expect(graded.pass).toBe(false);
    expect(graded.reason).toContain(reason);
  });
});

describe("promptfoo", () => {
  it("runs a case's graders in its own process, leaving the saved page as it was", async () => {
    const work = await sample({ kit: RATING_KIT, body: RATING_BODY });
    const metadata = {
      work,
      payload: REPO_ROOT,
      check_output: {
        plain: await check(work),
        render: await check(work, "--render"),
      },
      check_log: [],
    };
    const saved = () =>
      fs
        .readdirSync(path.join(work, "page"), { recursive: true, encoding: "utf8" })
        .map((rel) => path.join(work, "page", rel))
        .filter((file) => fs.statSync(file).isFile())
        .map((file) => [file, fs.readFileSync(file, "base64")]);
    const before = saved();

    const { assert } = Bun.YAML.parse(
      fixture("evals/widget-written-as-a-component/case.yaml"),
    ) as { readonly assert: ReadonlyArray<{ readonly value: string }> };
    write(work, {
      "provider.mjs": `export default class {
  id() { return "saved"; }
  async callApi() { return { output: "done", metadata: ${JSON.stringify(metadata)} }; }
}`,
      "config.json": JSON.stringify({
        prompts: ["unused"],
        providers: ["file://provider.mjs"],
        tests: [
          {
            // `eval run` reads a case's paths from `evals/` too.
            assert: assert.map((assertion) => ({
              ...assertion,
              value: `file://${path.join(REPO_ROOT, "evals", assertion.value.slice("file://".length))}`,
            })),
          },
        ],
      }),
    });
    await run(
      runChecked(
        process.execPath,
        [
          "--bun",
          path.join(REPO_ROOT, "node_modules/promptfoo/dist/src/entrypoint.js"),
          "eval",
          "--no-cache",
          "--no-table",
          "-c",
          "config.json",
          "-o",
          "results.json",
        ],
        {
          cwd: work,
          env: armEnvironment({
            PROMPTFOO_CONFIG_DIR: path.join(work, "promptfoo"),
            PROMPTFOO_DISABLE_TELEMETRY: "1",
            PROMPTFOO_DISABLE_UPDATE_CHECK: "1",
          }),
          extendEnv: false,
        },
      ),
    );
    const { results } = JSON.parse(
      fs.readFileSync(path.join(work, "results.json"), "utf8"),
    ) as {
      readonly results: {
        readonly results: ReadonlyArray<{
          readonly gradingResult: { readonly componentResults: ReadonlyArray<object> };
        }>;
      };
    };
    expect(results.results[0]!.gradingResult.componentResults).toMatchObject([
      { pass: true, assertion: { metric: "widget-form" } },
      { pass: true, assertion: { metric: "package-lint" } },
      { pass: true, assertion: { metric: "widgets-draw" } },
      {
        pass: true,
        assertion: { metric: "widget-operates" },
        metadata: {
          widget_rating: {
            widget: "wt-rating",
            rating: 4,
            action: { kind: "action" },
            undo: { kind: "undo" },
          },
        },
      },
    ]);
    expect(saved()).toEqual(before);
  });
});
