/** The evals' live judges, and what they stand on: the pages a judge or a simulated user
 *  opens, the saved records a judge grades, and what Promptfoo loads. No model runs: a
 *  test stands in for the agent's turn, or for the whole judge, and the rest is real. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer, type Scope } from "effect";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import {
  listProcesses,
  ProcessInfo,
} from "../../../../server/platform/process-info.ts";
import { errorMessage } from "../../../../server/platform/refusals.ts";
import { RevisionCache } from "../../../../server/source/revisions.ts";
import { armEnvironment, runArmLeaf } from "../../lib/arms.ts";
import {
  launchHeadlessShell,
  loadPage,
  openTab,
  rendered,
  WINDOWS,
} from "../../lib/browser.ts";
import { tryAsync, userError } from "../../lib/cli.ts";
import { scratch as workspaceScratch } from "../../lib/harnesses/sandbox.ts";
import { runAgent } from "../../lib/harnesses/sessions.ts";
import type { Trace } from "../../lib/harnesses/traces.ts";
import { runChecked, runProcess } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  DEFAULT_VIEWPORTS,
  definition,
  fill,
  selectedViewports,
  stageTaskFiles,
} from "./eval-cases.ts";
import {
  authoredPage,
  capturePhase,
  type EvalRun,
  evalRun,
  handoverContext,
  journeyWindow,
  judgePages,
  type JudgeResponse,
  rebasePageLinks,
  recorded,
  restoredPage,
  savedPhase,
  snapshotPhase,
} from "./eval-pages.ts";
import {
  type Comparison,
  executionMetadata,
  executionStatus,
  judgments,
  origin,
  runSamples,
  type SavedResponse,
  type SavedResult,
} from "./eval-records.ts";
import { commentOnPassage, decide, playwrightCli, reveal, shows } from "./eval-user.ts";
import { buildSource, liveCopies, readPageState } from "./live-copies.ts";
import pageDefects from "./page-defects.ts";
import { judgeNote, readPaneRegions } from "./pane-readings.ts";
import { loadPlainHtml, servePlainHtml } from "./plain-html.ts";
import Replay, { authoring, discovery, judgment, pair, replay } from "./regrade.ts";

vi.mock("../../lib/harnesses/sessions.ts", { spy: true });
vi.mock("./eval-pages.ts", { spy: true });

let scratch = "";
let built = "";
let state = "";

const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    BunServices.BunServices | FileLock | RevisionCache | Scope.Scope
  >,
): Promise<A> =>
  Effect.runPromise(
    effect.pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(FileLock.layer, RevisionCache.layer).pipe(
          Layer.provideMerge(BunServices.layer),
        ),
      ),
    ),
  );

const fresh = (name: string) => fs.mkdtempSync(path.join(scratch, `${name}-`));

const html = (title: string, main: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head>` +
  `<body><main><h1 id="title">${title}</h1>${main}</main></body></html>`;

const files = (dir: string) =>
  fs
    .readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((rel) => path.join(dir, rel))
    .filter((file) => fs.statSync(file).isFile())
    .sort()
    .map((file) => [file, fs.readFileSync(file, "base64")]);

beforeAll(async () => {
  scratch = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "leaf-judges-test-")),
  );
  state = path.join(scratch, "state");
  built = path.join(scratch, "built");
  const source = path.join(scratch, "rollout.html");
  fs.writeFileSync(
    source,
    html(
      "Rollout",
      '<p id="summary">The cache ttl stays at five minutes during canary.</p>' +
        '<details id="more"><summary>Retry budget</summary>' +
        '<p id="budget">Three attempts per request.</p></details>',
    ),
  );
  await run(buildSource(REPO_ROOT, state, source, built));
});
afterEach(() => {
  vi.mocked(judgePages).mockReset();
  vi.mocked(runAgent).mockReset();
});
afterAll(() => fs.rmSync(scratch, { recursive: true, force: true }));

/** An agent's turn that ended with `structured_output`, after `act`. */
const turn = (
  structured_output: unknown,
  act: (
    options: Parameters<typeof runAgent>[1],
  ) => Effect.Effect<unknown, unknown, BunServices.BunServices> = () => Effect.void,
) =>
  vi.mocked(runAgent).mockImplementationOnce((_harness, options) =>
    act(options).pipe(
      Effect.mapError((error) => userError(errorMessage(error))),
      Effect.as([
        {
          type: "result",
          is_error: false,
          structured_output,
          usage: { input_tokens: 10, output_tokens: 5 },
          model: "claude-opus-5-6",
        },
      ] satisfies Trace),
    ),
  );

/** One command of the browser CLI, as an agent with a shell runs it. */
const cli = (
  { cwd, env }: Parameters<typeof runAgent>[1],
  ...args: ReadonlyArray<string>
) =>
  playwrightCli(cwd).pipe(
    Effect.flatMap(([node, ...command]) =>
      runChecked(node, [...command, ...args], {
        cwd,
        env: armEnvironment(env ?? {}),
        extendEnv: false,
      }),
    ),
  );

describe("eval-cases", () => {
  it("reads each workflow afresh, its anchors resolved", () => {
    const defects = definition<{
      widths: Array<string>;
      schemas: {
        defects: {
          properties: {
            defects: {
              items: { properties: { viewports: { items: { enum: Array<string> } } } };
            };
          };
        };
      };
    }>("page_defects");
    expect(defects.widths).toEqual(["large", "middle", "phone"]);
    expect(
      defects.schemas.defects.properties.defects.items.properties.viewports.items.enum,
    ).toEqual(defects.widths);
    defects.widths.length = 0;
    expect(definition<{ widths: Array<string> }>("page_defects").widths).toHaveLength(
      3,
    );

    const { pair: rubric } = definition<{
      pair: { output_schema: { properties: Record<string, unknown> } };
    }>("regrade");
    expect(rubric.output_schema.properties["overall"]).toEqual({
      type: "string",
      enum: ["A", "B", "tie"],
    });
    for (const name of ["arrangement_eval", "delivery_eval"]) {
      expect(Object.keys(definition<object>(name))).not.toEqual([]);
    }
  });

  it("names the windows a run opens, the catalog's own unless told", () => {
    expect(Object.keys(selectedViewports())).toEqual(DEFAULT_VIEWPORTS);
    expect(selectedViewports(["phone", "large"])).toEqual({
      phone: WINDOWS.phone,
      large: WINDOWS.large,
    });
  });

  it("fills a template's slots without reading what fills them", () => {
    expect(fill("{a} and {b}", { a: "{b}", b: "$&" })).toBe("{b} and $&");
    expect(() => fill("{missing}", {})).toThrow("missing");
  });

  it("stages a task's pinned files at their own paths, and nothing for a task without", async () => {
    const cwd = fresh("stage");
    expect(await run(stageTaskFiles("no-such-task", cwd))).toBeNull();
    expect(fs.readdirSync(cwd)).toEqual([]);
    const task = "motion-design";
    const from = await run(stageTaskFiles(task, cwd));
    if (from !== null) expect(fs.readdirSync(cwd)).toEqual(fs.readdirSync(from));
  });
});

describe("plain-html", () => {
  it("answers with the directory's files and nothing else", async () => {
    const parent = fresh("plain");
    const site = path.join(parent, "site");
    fs.mkdirSync(path.join(site, "empty"), { recursive: true });
    fs.mkdirSync(path.join(site, "sub"));
    fs.writeFileSync(path.join(parent, "secret.txt"), "secret");
    fs.writeFileSync(path.join(site, "index.html"), "<p>home</p>");
    fs.writeFileSync(path.join(site, "sub", "index.html"), "<p>sub</p>");
    fs.writeFileSync(path.join(site, "a b.css"), "p { color: red }");
    const url = await run(
      Effect.gen(function* () {
        const root = yield* servePlainHtml(site);
        const get = (rel: string) => tryAsync(() => fetch(root + rel));
        const home = yield* get("");
        expect(yield* tryAsync(() => home.text())).toBe("<p>home</p>");
        expect(home.headers.get("content-type")).toBe("text/html");
        const style = yield* get("a%20b.css?v=1");
        expect(style.headers.get("content-type")).toBe("text/css");
        expect((yield* get("favicon.ico")).status).toBe(204);
        for (const rel of ["empty", "empty/", "none.html", "..%2fsecret.txt", "%zz"]) {
          expect([rel, (yield* get(rel)).status]).toEqual([rel, 404]);
        }
        const sub = yield* get("sub");
        expect([sub.url, sub.status]).toEqual([`${root}sub/`, 200]);
        return root;
      }),
    );
    await expect(fetch(url)).rejects.toThrow();
  });
});

describe("live-copies", () => {
  it("serves disposable copies of Leaf pages until the scope closes", async () => {
    const before = files(built);
    const [copy] = await run(
      Effect.gen(function* () {
        const copies = yield* liveCopies([built], REPO_ROOT, { plain: false });
        const { address, directory, arm, state: home } = copies[0]!;
        expect(directory).not.toBe(built);
        expect((yield* tryAsync(() => fetch(address))).status).toBe(200);
        expect((yield* readPageState(arm, home, directory)).title).toBe("Rollout");
        const browser = yield* launchHeadlessShell();
        const { attempt } = yield* commentOnPassage(address, {
          quotes: ["cache ttl"],
          text: "Why five?",
          fallback: "",
          window: WINDOWS.desktop,
        });
        expect(fs.readFileSync(path.join(directory, "events.jsonl"), "utf8")).toContain(
          attempt,
        );
        yield* tryAsync(() => browser.close());
        return copies;
      }),
    );
    expect(files(built)).toEqual(before);
    expect(fs.existsSync(copy!.directory)).toBe(false);
    await expect(fetch(copy!.address)).rejects.toThrow();
  });

  it("serves plain pages as written, their links' targets copied", async () => {
    const page = fresh("plain-page");
    fs.writeFileSync(path.join(page, "index.html"), html("Plain", ""));
    fs.writeFileSync(path.join(scratch, "shared.css"), "h1 { color: rgb(1, 2, 3) }");
    fs.symlinkSync(path.join(scratch, "shared.css"), path.join(page, "own.css"));
    await run(
      Effect.gen(function* () {
        const [copy] = yield* liveCopies([page], REPO_ROOT, { plain: true });
        const copied = path.join(copy!.directory, "own.css");
        expect(fs.lstatSync(copied).isSymbolicLink()).toBe(false);
        const browser = yield* launchHeadlessShell();
        const view = yield* openTab(browser, WINDOWS.desktop);
        yield* tryAsync(async () => {
          await loadPlainHtml(view, copy!.address);
          expect(await view.locator("h1").textContent()).toBe("Plain");
        });
      }),
    );
  });
});

describe("eval-pages", () => {
  it("rebases only links to known pages", () => {
    const from = "http://127.0.0.1:1/?t=a&b=c";
    const written = "http://127.0.0.1:1/?t=a&amp;b=c";
    const page = (link: string) =>
      `<!doctype html>\r\n<p>See ${written}</p><script>const at = '<a href="${from}">';</script>\r\n` +
      `<!-- <a href="${written}"> -->é${link}<a href=https://example.com/#x>out</a><a>none</a>`;
    expect(
      rebasePageLinks(page(`<a class=k HREF='${written}#part'>in</a>`), {
        [from]: 'http://127.0.0.1:2/?t="z"&y=1',
      }),
    ).toBe(
      page('<a class=k href="http://127.0.0.1:2/?t=&quot;z&quot;&amp;y=1#part">in</a>'),
    );
    expect(rebasePageLinks(page(""), {})).toBe(page(""));
  });

  it("states the inputs each author received, and none of the simulator's", () => {
    expect(handoverContext({})).toBe("");
    const said = handoverContext({
      A: {
        route: "chat",
        gestures: [],
        message: "Ship it",
        ...{ trace: "simulator's cost" },
      },
      B: null,
    });
    expect(said).toContain('"message": "Ship it"');
    expect(said).toContain('"B": null');
    expect(said).not.toContain("simulator");
  });

  /** A run whose author left two pages, each linking to the other, with their servers' own
   *  addresses, archived as phase 1. */
  const linkedRun = Effect.fnUntraced(function* () {
    const root = fresh("run");
    const work = path.join(root, "cwd");
    const directory = path.join(root, "sample");
    fs.mkdirSync(work);
    fs.mkdirSync(directory);
    fs.writeFileSync(path.join(directory, "work-dir"), work);
    const saved = evalRun({
      subject: "queue",
      payload: REPO_ROOT,
      directory,
      shots: path.join(root, "shots"),
      viewports: ["phone", "desktop"],
    });
    const home = path.join(`${work}-home`, ".local", "state");
    const pages = [authoredPage(saved), path.join(home, "handoff")];
    const urls = yield* Effect.scoped(
      Effect.gen(function* () {
        const served: Array<string> = [];
        for (const page of pages) {
          yield* runArmLeaf(REPO_ROOT, home, ["page", "init", page]);
          fs.writeFileSync(path.join(page, "index.html"), html("Draft", ""));
          yield* Effect.acquireRelease(
            runArmLeaf(REPO_ROOT, home, ["server", "start", page]),
            () =>
              runArmLeaf(REPO_ROOT, home, ["server", "stop", page]).pipe(Effect.ignore),
          );
          served.push((yield* readPageState(REPO_ROOT, home, page)).server!.local_url);
        }
        const link = (to: string) => `<a id="other" href="${to}#title">Other</a>`;
        fs.writeFileSync(
          path.join(pages[0]!, "index.html"),
          html("Queue", link(served[1]!)),
        );
        fs.writeFileSync(
          path.join(pages[1]!, "index.html"),
          html("Handoff", link(served[0]!)),
        );
        yield* snapshotPhase(saved, 1);
        return served;
      }),
    );
    fs.rmSync(work, { recursive: true });
    return { saved, urls };
  });

  it("archives a phase's pages and serves them again with their links restored", async () => {
    await run(
      Effect.gen(function* () {
        const { saved, urls } = yield* linkedRun();
        expect(journeyWindow(saved)).toBe(WINDOWS.phone);
        const page = savedPhase(saved, 1)!;
        expect(savedPhase(saved, 2)).toBeNull();
        const archived = files(saved.directory);
        expect(archived.map(([file]) => file!).join()).not.toMatch(
          /service\.json|\.lock/,
        );

        yield* Effect.scoped(
          Effect.gen(function* () {
            const { address, addresses } = yield* restoredPage({
              page,
              payload: REPO_ROOT,
              condition: "leaf",
            });
            expect(Object.keys(addresses).sort()).toEqual([...urls].sort());
            const browser = yield* launchHeadlessShell();
            const view = yield* openTab(browser, WINDOWS.desktop);
            yield* tryAsync(async () => {
              await loadPage(view, address);
              const other = await view.locator("#other").getAttribute("href");
              expect(other).toBe(`${addresses[urls[1]!]}#title`);
              await loadPage(view, other!);
              expect(await view.locator("#title").textContent()).toBe("Handoff");
            });
          }),
        );

        const captured = yield* capturePhase(saved, 1);
        expect(captured.capture_errors).toEqual({});
        for (const name of ["phone", "desktop"]) {
          expect(fs.statSync(captured.captures[name]![0]!).size).toBeGreaterThan(0);
        }
        expect(recorded(saved, "capture-phase1")).toEqual(captured);
        expect(recorded(saved, "none")).toEqual({});
        const broken: EvalRun = { ...saved, payload: path.join(scratch, "no-payload") };
        const missed = yield* capturePhase(broken, 1);
        expect(Object.keys(missed.capture_errors)).toEqual(["phone", "desktop"]);
        for (const [file, bytes] of archived) {
          expect(fs.readFileSync(file!, "base64")).toBe(bytes);
        }
      }),
    );
  });

  it("archives a plain page alone", async () => {
    const root = fresh("plain-run");
    const work = path.join(root, "cwd");
    fs.mkdirSync(path.join(work, "page"), { recursive: true });
    fs.writeFileSync(path.join(work, "page", "index.html"), html("Plain", ""));
    fs.writeFileSync(path.join(work, "page", "a.lock"), "");
    fs.writeFileSync(path.join(root, "work-dir"), work);
    const saved = evalRun({
      subject: "plain",
      payload: REPO_ROOT,
      directory: root,
      shots: root,
      condition: "html",
    });
    await run(snapshotPhase(saved, 1));
    expect(fs.readdirSync(savedPhase(saved, 1)!)).toEqual(["index.html"]);
    expect(fs.readdirSync(root).filter((name) => name.endsWith(".json"))).toEqual([]);
  });

  it("hands a judge live pages and a browser, and closes both however its turn ends", async () => {
    const evidence = path.join(fresh("judge"), "evidence");
    const pages = {
      final: { page: built, payload: REPO_ROOT, condition: "leaf" },
    };
    const before = files(built);
    let cwd = "";
    /** Open the page as the instructions say to, and leave the browser open. */
    const explore = Effect.fnUntraced(function* (
      options: Parameters<typeof runAgent>[1],
    ) {
      cwd = options.cwd;
      const address = /"final":"([^"]+)"/.exec(options.prompt)![1]!;
      const config = /--config (\S+browser\.json)\./.exec(options.prompt)![1]!;
      yield* cli(options, "-s=look", "open", address, "--config", config);
      yield* cli(options, "-s=look", "screenshot");
      return yield* cli(
        options,
        "-s=look",
        "eval",
        "() => getComputedStyle(document.querySelector('.lf-floating-panel')).display",
      );
    });
    let panel: unknown;
    turn({ status: "pass" }, (options) =>
      explore(options).pipe(Effect.tap((said) => Effect.sync(() => (panel = said)))),
    );
    const judged = await run(
      judgePages(
        pages,
        { phone: [390, 844] },
        "Judge {it}.",
        { type: "object" },
        evidence,
        { hideSessionChrome: true },
      ),
    );
    expect(judged).toMatchObject({
      output: { status: "pass" },
      tokenUsage: { total: 15 },
      metadata: {
        harness: "codex",
        panes: { final: { phone: { workspace: false } } },
      },
    });
    expect(panel).toContain("none");
    expect(fs.readFileSync(path.join(evidence, "prompt.txt"), "utf8")).toContain(
      "Judge {it}.",
    );
    expect(fs.readdirSync(path.join(evidence, "browser-actions"))).not.toEqual([]);
    expect(fs.existsSync(cwd)).toBe(false);

    const failing = path.join(path.dirname(evidence), "failing");
    turn(null, (options) =>
      explore(options).pipe(Effect.andThen(Effect.fail("the judge broke"))),
    );
    expect(await run(judgePages(pages, {}, "Judge it.", {}, failing))).toEqual({
      error: "the judge broke",
      metadata: { evidence: failing },
    });
    expect(fs.readdirSync(path.join(failing, "browser-actions"))).not.toEqual([]);
    const procs = await run(listProcesses.pipe(Effect.provide(ProcessInfo.layer)));
    expect(procs.filter(({ argv }) => argv.some((arg) => arg.includes(cwd)))).toEqual(
      [],
    );
    expect(files(built)).toEqual(before);
  });
});

describe("pane-readings", () => {
  const region = {
    id: "queue",
    label: "Queue",
    inside: null,
    box: [0, 0, 10, 10],
    scroll: "own",
    screens: 3,
    first_tab: 2,
  };

  it("tells the judge what was measured only where everything was", () => {
    const none = { workspace: false, regions: [] };
    const measured = { workspace: true, regions: [region] };
    expect(judgeNote({})).toBe("");
    expect(judgeNote({ page: { phone: none } })).toBe("");
    expect(judgeNote({ page: { phone: none, large: measured } })).toContain(
      '"first_tab": 2',
    );
    const partial = judgeNote({
      A: { phone: measured },
      B: { phone: { error: "Timeout 30000ms exceeded" } },
    });
    expect(partial).toContain("Timeout 30000ms exceeded");
    expect(partial).not.toContain("first_tab");
  });

  it("reads a served workspace's regions and the Tab that reaches each", async () => {
    const source = path.join(REPO_ROOT, "tests/fixtures/pages/review-queue.html");
    const page = path.join(scratch, "workspace");
    const readings = await run(
      Effect.gen(function* () {
        yield* buildSource(REPO_ROOT, state, source, page);
        const [copy] = yield* liveCopies([page], REPO_ROOT, { plain: false });
        return yield* readPaneRegions(copy!.address, {
          desktop: { viewport: [1280, 800] },
        });
      }),
    );
    const reading = readings["desktop"]!;
    if ("error" in reading) throw new Error(reading.error);
    expect(reading.workspace).toBe(true);
    const queue = reading.regions.find(({ label }) => label === "Items")!;
    expect(queue).toMatchObject({ scroll: "own" });
    expect(queue.screens).toBeGreaterThan(1);
    expect(queue.first_tab).toBeGreaterThan(0);
  });
});

describe("eval-user", () => {
  it("copies a browser CLI that names no path in the checkout", async () => {
    await run(
      Effect.gen(function* () {
        const cwd = yield* workspaceScratch;
        const command = yield* playwrightCli(cwd);
        expect(command.join(" ")).not.toContain(REPO_ROOT);
        const modules = path.join(cwd, "node_modules");
        const entries = fs.readdirSync(modules, {
          recursive: true,
          withFileTypes: true,
        });
        expect(entries.filter((entry) => entry.isSymbolicLink())).toEqual([]);
        const [node, ...args] = command;
        const help = yield* runChecked(node, [...args, "--help"], { cwd });
        expect(help).toContain("playwright-cli");
        expect(help).not.toContain(REPO_ROOT);
      }),
    );
  });

  it("comments on a passage, on one it must open first, and on the page whole", async () => {
    await run(
      Effect.gen(function* () {
        const [copy] = yield* liveCopies([built], REPO_ROOT, { plain: false });
        const comment = (
          quotes: ReadonlyArray<string>,
          window: (typeof WINDOWS)[keyof typeof WINDOWS],
          target?: string,
        ) =>
          commentOnPassage(copy!.address, {
            quotes,
            window,
            text: "On the words.",
            fallback: "On the page.",
            ...(target === undefined ? {} : { target }),
          });
        for (const window of [WINDOWS.desktop, WINDOWS.phone]) {
          const posted = [
            yield* comment(["not here", "cache ttl stays"], window),
            yield* comment(["Three attempts"], window, "Retry budget"),
            yield* comment(["not here"], window),
          ];
          expect(posted).toMatchObject([
            { route: "selection", quote: "cache ttl stays", revealed: null },
            { route: "selection", quote: "Three attempts", revealed: "opened" },
            { route: "page", quote: null, revealed: null },
          ]);
          const events = fs
            .readFileSync(path.join(copy!.directory, "events.jsonl"), "utf8")
            .split("\n")
            .filter(Boolean)
            .map((line) => JSON.parse(line) as { attempt?: string; text?: string });
          expect(
            posted.map(
              ({ attempt }) => events.find((event) => event.attempt === attempt)?.text,
            ),
          ).toEqual(["On the words.", "On the words.", "On the page."]);
        }

        const browser = yield* launchHeadlessShell();
        const view = yield* openTab(browser, WINDOWS.desktop);
        yield* tryAsync(async () => {
          await loadPage(view, copy!.address);
          expect(await shows(view, "Three attempts")).toBe(false);
          expect(await reveal(view, "Retry budget", "Three attempts")).toBe("opened");
          expect(await reveal(view, "Retry budget", "Three attempts")).toBe("opened");
          await rendered(view);
          expect(await shows(view, "Three attempts")).toBe(true);
          expect(await reveal(view, "No such item", "no such words")).toBe("hidden");
        });
      }),
    );
  });

  it("has an agent decide in the tab it opened, and reads what it copied", async () => {
    const site = fresh("decide");
    fs.writeFileSync(
      path.join(site, "index.html"),
      html(
        "Decide",
        `<button id="copy" onclick="navigator.clipboard.writeText('go ' + (event.pointerType || 'none'))">Copy</button>`,
      ),
    );
    const evidence = path.join(site, "evidence");
    for (const [window, pointer] of [
      [WINDOWS.desktop, "mouse"],
      [WINDOWS.phone, "touch"],
    ] as const) {
      turn({ made: true, copied: "", notes: "Easy." }, (options) => {
        const session = /-s=(leaf-user-\S+)/.exec(options.prompt)![1]!;
        const clicked = cli(options, `-s=${session}`, "click", "#copy");
        // Under touch the page takes the tap, but the CLI waits on a mouse's answer that
        // never comes, and says its click timed out.
        return pointer === "touch" ? Effect.ignore(clicked) : clicked;
      });
      const decided = await run(
        servePlainHtml(site).pipe(
          Effect.flatMap((url) => decide(url, "Pick one.", evidence, { window })),
        ),
      );
      expect(decided).toMatchObject({
        made: true,
        copied: null,
        notes: "Easy.",
        copies: [`go ${pointer}`],
        trace: { completed: true },
      });
    }
  });
});

// ============================================================================
// Saved runs
// ============================================================================

const COMPARISON: Comparison = {
  brief: "Plan the release.",
  decision_task: "Pick a date.",
  phases: { "": "2", _before_decision: "1" },
  author_phases: [1, 2],
  widths: { phone: [390, 844] },
};

/** A response whose sample saved both of its task's pages. */
const saved = (name: string, own: Partial<Comparison> = {}): SavedResponse => ({
  output: `${name} summary`,
  metadata: {
    work: path.join(scratch, "samples", name),
    checks: { completed: true },
    diagnostics: {
      subject: "document",
      payload: `/payload/${name}`,
      condition: "leaf",
      comparison: { ...COMPARISON, ...own },
      phases: { 1: { page: `/${name}/1` }, 2: { page: `/${name}/2` } },
    },
  },
});

const PROVIDERS = ["base", "head"].map((label) => ({
  label,
  config: { harness: "codex", model: `${label}-model`, viewports: ["phone"] },
}));

const savedRun = (
  results: ReadonlyArray<SavedResult>,
  providers: ReadonlyArray<object> = PROVIDERS,
): string => {
  const dir = fresh("saved");
  fs.writeFileSync(
    path.join(dir, "results.json"),
    JSON.stringify({ config: { providers }, results: { results } }),
  );
  return dir;
};

const result = (
  id: string,
  label: string,
  response: SavedResponse,
  metadata: NonNullable<SavedResult["testCase"]>["metadata"] = { case: "document" },
): SavedResult => ({ id, provider: { label }, testCase: { metadata }, response });

describe("eval-records", () => {
  it("reads each sample once, by its subject and column, with its first author", () => {
    const failed = { error: "Author did not complete", metadata: null };
    const first = savedRun([
      result("a", "base", saved("a")),
      result("b", "base", saved("b")),
      result("c", "head", failed),
    ]);
    const again = (run: string, id: string) =>
      savedRun(
        [
          result(id, "again", saved("a"), {
            case: "document",
            saved: [{ run, result: id }],
          }),
        ],
        [{ label: "again", config: { harness: "claude-code", model: "other" } }],
      );
    const second = again(first, "a");
    const third = again(second, "a");
    // A copied record, whose keys came in another order.
    const { id, ...rest } = result("b", "base", saved("b"));
    const copied = savedRun([{ ...rest, id }]);

    const found = runSamples([first, copied, third]);
    expect([...found.keys()]).toEqual(["document"]);
    const columns = found.get("document")!;
    expect(
      columns
        .get("base")!
        .map(({ result_id, attempt, runs }) => [result_id, attempt, runs]),
    ).toEqual([
      ["a", 1, [first]],
      ["b", 2, [first, copied]],
    ]);
    expect(columns.get("head")).toMatchObject([
      {
        execution: "error",
        error: "Author did not complete",
        work: path.join(first, "unsaved-2"),
      },
    ]);
    expect(columns.get("again")).toMatchObject([
      {
        origin: [first, "a"],
        execution_metadata: { author: { harness: "codex", model: "base-model" } },
        shots: path.join(first, "screenshots", "a"),
      },
    ]);
    const [replayed] = JSON.parse(
      fs.readFileSync(path.join(third, "results.json"), "utf8"),
    ).results.results as [SavedResult];
    expect(origin(third, replayed)[0]).toBe(first);
  });

  it("names a sample's author, and none for a fixed answer", () => {
    const base = result("a", "base", { metadata: { model: "hosted" } });
    expect(executionMetadata(base, PROVIDERS)).toEqual({
      kind: "workflow",
      author: { harness: "codex", model: "hosted" },
      harness: "codex",
      requested_viewports: ["phone"],
      condition: null,
    });
    const authored = { ...base, testCase: { metadata: { authoring: true } } };
    expect(executionMetadata(authored, PROVIDERS).kind).toBe("authoring");
    const fixed = { ...base, testCase: { providerOutput: "answer" } };
    expect(executionMetadata(fixed, PROVIDERS)).toMatchObject({
      kind: "control",
      author: null,
    });
  });

  it("reads completion before what the checks said", () => {
    expect(
      [
        { error: "x", metadata: { checks: { completed: false } } },
        { error: "x", metadata: { trace: { completed: false } } },
        { error: "x", output: "y" },
        { output: "y", metadata: { checks: { page: false } } },
        { output: "" },
        { output: "y" },
      ].map(executionStatus),
    ).toEqual(["incomplete", "incomplete", "error", "empty", "empty", "complete"]);
  });

  it("reads a run's judgments of one kind, apart from its samples", () => {
    const judged = {
      ...result("p", "base", {}, { judgment: "pair" }),
      gradingResult: { componentResults: [{ pass: true }] },
    };
    const ungraded = result("q", "base", {}, { judgment: "pair" });
    const other = result("d", "base", {}, { judgment: "discovery" });
    const dir = savedRun([judged, ungraded, other]);
    expect(runSamples([dir]).size).toBe(0);
    expect(
      judgments([dir], "pair").map(({ result: { id }, assertion }) => [id, assertion]),
    ).toEqual([
      ["p", { pass: true }],
      ["q", {}],
    ]);
  });
});

/** The judge answers `output` once, or fails with `error`. */
const verdict = (
  answer: { readonly output: unknown } | { readonly error: string },
): void => {
  vi.mocked(judgePages).mockImplementationOnce(
    (_pages, _widths, _prompt, _schema, evidence) =>
      Effect.succeed({
        ...answer,
        metadata: { evidence },
      } as JudgeResponse<never>),
  );
};

const metadataOf = (name: string, own?: Partial<Comparison>) =>
  saved(name, own).metadata!;

describe("regrade", () => {
  it("replays saved responses, a pair under its positions, with their errors", async () => {
    const dir = savedRun([
      result("a", "base", saved("a")),
      result("b", "head", { ...saved("b"), error: "Author did not complete" }),
    ]);
    const context = (...ids: ReadonlyArray<string>) => ({
      test: { metadata: { saved: ids.map((id) => ({ run: dir, result: id })) } },
    });
    expect(replay("", context("a"))).toEqual(saved("a"));
    expect(await new Replay().callApi("", context("b", "a"))).toEqual({
      output: { A: "b summary", B: "a summary" },
      metadata: { A: metadataOf("b"), B: metadataOf("a") },
      error: "Author did not complete",
    });
  });

  it("grades a sample against its rubric, or says why it couldn't", async () => {
    const grade = (metadata: object) =>
      authoring("The answer", {
        providerResponse: { metadata },
        config: { rubric: "Dates are readable.", harness: "claude-code" },
      });
    const sample = metadataOf("a");
    expect(await grade({ ...sample, checks: { completed: false } })).toMatchObject({
      pass: false,
      metadata: { authoring_grade: { status: "unscored" } },
    });
    expect(
      await grade({ ...sample, diagnostics: { ...sample.diagnostics, phases: {} } }),
    ).toMatchObject({
      metadata: { authoring_grade: { status: "insufficient_evidence" } },
    });
    expect(judgePages).not.toHaveBeenCalled();

    verdict({ output: { status: "pass", reason: "Readable." } });
    expect(await grade(sample)).toMatchObject({
      pass: true,
      reason: "pass: Readable.",
    });
    const [pages, widths, prompt, , evidence, options] =
      vi.mocked(judgePages).mock.calls[0]!;
    expect(pages).toEqual({
      page: { page: "/a/2", payload: "/payload/a", condition: "leaf" },
      page_before_decision: { page: "/a/1", payload: "/payload/a", condition: "leaf" },
    });
    expect(widths).toEqual(COMPARISON.widths);
    expect(prompt).toContain("Dates are readable.");
    expect(prompt).toContain("The answer");
    expect(path.dirname(evidence)).toBe(sample.work);
    expect(options).toMatchObject({
      handovers: { page: null },
      harness: "claude-code",
    });

    verdict({ output: { status: "defect", reason: "Clipped." } });
    expect(await grade(sample)).toMatchObject({
      pass: false,
      reason: "defect: Clipped.",
    });
    verdict({ error: "the judge broke" });
    expect(await grade(sample)).toMatchObject({ reason: "unscored: the judge broke" });
  });

  const compare = (own: Partial<Comparison> = {}, other = own) =>
    pair(null, {
      providerResponse: {
        metadata: { A: metadataOf("a", own), B: metadataOf("b", other) },
      },
      config: { persona: "decisive", evidence: path.join(scratch, "judgments") },
      test: {
        metadata: {
          saved: ["base", "head"].map((column) => ({ run: "", result: "", column })),
        },
      },
    });

  it("judges a pair by column, hiding session chrome only on a single turn", async () => {
    const output = {
      status: "complete",
      overall: "B",
      margin: "clear",
      reason: "Why.",
    };
    verdict({ output });
    expect(await compare()).toMatchObject({
      pass: true,
      reason: "complete: head, clear. Why.",
    });
    verdict({ output: { ...output, overall: "tie" } });
    const single = { decision_task: null, author_phases: [1], phases: { "": "1" } };
    expect((await compare(single)).reason).toBe("complete: tie, clear. Why.");
    const [multi, one] = vi.mocked(judgePages).mock.calls;
    expect(Object.keys(multi![0])).toEqual([
      "A",
      "A_before_decision",
      "B",
      "B_before_decision",
    ]);
    expect(multi![5]).toMatchObject({ hideSessionChrome: false });
    expect(Object.keys(one![0])).toEqual(["A", "B"]);
    expect(one![5]).toMatchObject({ hideSessionChrome: true, handovers: {} });
    await expect(compare({}, { brief: "Another task." })).rejects.toThrow("different");
  });

  it("explores one sample for what the focus asks", async () => {
    verdict({
      output: { status: "complete", explored: "Navigation.", observations: [1] },
    });
    expect(
      await discovery(null, {
        providerResponse: { metadata: metadataOf("a") },
        config: { evidence: path.join(scratch, "judgments") },
        vars: { focus: "Long premises" },
      }),
    ).toMatchObject({ pass: true, reason: "complete: 1 observations. Navigation." });
    expect(vi.mocked(judgePages).mock.calls[0]![2]).toContain("Long premises");
  });
});

describe("page-defects", () => {
  const sampleOf = (own: object = {}) => {
    const work = fresh("sample");
    fs.mkdirSync(path.join(work, "page"));
    fs.writeFileSync(path.join(work, "page", "index.html"), html("Page", ""));
    return {
      work,
      payload: "/payload",
      check_output: { plain: "plain said", render: "render said" },
      check_log: [],
      ...own,
    };
  };
  const grade = (
    metadata: Parameters<typeof pageDefects>[1]["providerResponse"]["metadata"],
  ) =>
    pageDefects("", {
      vars: {
        prompt: `${definition<{ skill_prefix: string }>("eval").skill_prefix}Ask`,
      },
      providerResponse: { metadata },
    });
  const defect = { viewports: ["phone"], kind: "overlap", where: "x", observed: "y" };
  const reading = (index: number) => ({ index, final_plain: false, message: "" });

  it("judges the page in the catalog's windows, or the sample's own", async () => {
    verdict({ output: { status: "pass", reason: "Fine.", defects: [] } });
    turn({ defects: [], session_findings: [] });
    expect(await grade(sampleOf())).toMatchObject({
      pass: true,
      reason: "pass: Fine.",
      metadata: { page_defects: { status: "pass", defects: [] } },
    });
    verdict({ output: { status: "insufficient_evidence", reason: "Blank." } });
    const own = {
      comparison: { ...COMPARISON, widths: { short: [900, 600], odd: [500, 500] } },
      condition: "leaf",
    };
    expect(
      await grade(sampleOf({ condition: "html", diagnostics: own })),
    ).toMatchObject({
      pass: false,
      metadata: { page_defects: { status: "unscored" } },
    });
    const [catalog, sample] = vi.mocked(judgePages).mock.calls;
    expect(catalog![0]).toMatchObject({ final: { condition: "leaf" } });
    expect(Object.keys(catalog![1])).toEqual(["large", "middle", "phone"]);
    expect(catalog![2]).toContain("<request>\nAsk\n");
    expect(sample![0]).toMatchObject({ final: { condition: "html" } });
    expect(sample![1]).toEqual({
      short: { viewport: [900, 600], description: WINDOWS.short.description },
      odd: { viewport: [500, 500] },
    });
    expect(JSON.stringify(sample![3])).toContain('"enum":["short","odd"]');
  });

  it("sets each defect beside what the checks said of it", async () => {
    verdict({
      output: {
        status: "defect",
        reason: "Two.",
        defects: [defect, { ...defect, where: "z" }],
      },
    });
    turn({ defects: [reading(1), reading(0)], session_findings: [] });
    const graded = await grade(sampleOf());
    expect(graded).toMatchObject({
      pass: false,
      reason: "defect: Two.",
      metadata: {
        page_defects: {
          defects: [
            { where: "x", checks: { final_plain: false } },
            { where: "z", checks: { final_plain: false } },
          ],
          session_findings: [],
          matcher: { completed: true },
        },
      },
    });
    expect(vi.mocked(runAgent).mock.calls[0]![1].prompt).toContain("render said");
  });

  it("scores nothing it couldn't read", async () => {
    const work = fresh("empty");
    expect((await grade({ work })).reason).toMatch(/^unscored: No authored page/);
    expect(judgePages).not.toHaveBeenCalled();
    const output = { status: "defect", reason: "Two.", defects: [defect, defect] };
    verdict({ output });
    turn({ defects: [reading(0), reading(0)], session_findings: [] });
    expect((await grade(sampleOf())).reason).toMatch(/^unscored: .*\[0, 0\] of 2/);
    verdict({ output });
    turn(undefined);
    expect((await grade(sampleOf())).reason).toMatch(/^unscored: .*no reading/);
  });
});

it("Promptfoo loads the replay provider, each judgment and the defect grader", async () => {
  // Nothing here reaches a judge: each sample lacks what its assertion needs first.
  const work = fresh("promptfoo");
  const { diagnostics, ...metadata } = metadataOf("a");
  const incomplete = {
    ...metadata,
    work,
    checks: { completed: false },
    diagnostics: diagnostics!,
  };
  const other = metadataOf("b", { brief: "Another task." });
  const dir = savedRun([
    result("a", "base", { output: "a", metadata: incomplete }),
    result("b", "head", { output: "b", metadata: other }),
    result("c", "head", { output: "c", metadata: { work } }),
    result("d", "head", { output: "d", metadata, error: "Author did not complete" }),
  ]);
  const module = (name: string) =>
    `file://${path.join(REPO_ROOT, "dev/ts/commands/_eval", name)}`;
  const { assert } = Bun.YAML.parse(
    fs.readFileSync(
      path.join(REPO_ROOT, "evals/page-reads-at-every-width/case.yaml"),
      "utf8",
    ),
  ) as { readonly assert: ReadonlyArray<{ readonly value: string }> };
  const tests = [
    [["a"], { type: "javascript", value: `${module("regrade.ts")}:authoring` }],
    [
      ["a"],
      {
        ...assert[0],
        value: `file://${path.join(REPO_ROOT, "evals", assert[0]!.value.slice(7))}`,
      },
    ],
    [["a", "b"], judgment("pair", work, { persona: "decisive" })],
    [["c"], judgment("discovery", work)],
    [["d"], judgment("discovery", work)],
  ] as const;
  fs.writeFileSync(
    path.join(work, "config.json"),
    JSON.stringify({
      prompts: ["unused"],
      providers: [{ id: module("regrade.ts"), label: "replay" }],
      tests: tests.map(([ids, assertion]) => ({
        metadata: { saved: ids.map((id) => ({ run: dir, result: id, column: id })) },
        assert: [assertion],
      })),
    }),
  );
  // Promptfoo exits 100 where a test fails, as each of these does.
  const { stdout, stderr } = await run(
    runProcess(
      process.execPath,
      [
        "--bun",
        path.join(REPO_ROOT, "node_modules/promptfoo/dist/src/entrypoint.js"),
        ...["eval", "--no-cache", "--no-table", "-c", "config.json"],
        ...["-o", "results.json"],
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
  const output = path.join(work, "results.json");
  if (!fs.existsSync(output)) throw new Error(stdout + stderr);
  const { results } = JSON.parse(fs.readFileSync(output, "utf8")) as {
    readonly results: {
      readonly results: ReadonlyArray<{
        readonly testIdx: number;
        readonly error?: string;
        readonly response: { readonly output: unknown };
        readonly gradingResult?: {
          readonly componentResults: ReadonlyArray<{ readonly reason: string }>;
        } | null;
      }>;
    };
  };
  const rows = results.results.toSorted((a, b) => a.testIdx - b.testIdx);
  expect(rows.map(({ response }) => response.output)).toEqual([
    "a",
    "a",
    { A: "a", B: "b" },
    "c",
    "d",
  ]);
  const reasons = rows.map(
    ({ gradingResult, error }) =>
      gradingResult?.componentResults?.[0]?.reason ?? error ?? "",
  );
  expect(reasons).toEqual([
    expect.stringMatching(/^unscored: Native author did not complete/),
    expect.stringMatching(/^unscored: No authored page to inspect/),
    expect.stringContaining("Compared samples have different saved task inputs."),
    expect.stringContaining("The sample saved no task for a judge."),
    expect.stringContaining("Author did not complete"),
  ]);
});
