/** `leaf-dev eval report` on retained runs. Only the runs are made up, since no model may
 *  run: their saved pages, screenshots, exports and the report's own page are real. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { BunServices } from "@effect/platform-bun";
import { Effect } from "effect";
import { Command } from "effect/cli";
import { Window } from "happy-dom";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { runArmLeaf } from "../../lib/arms.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import type {
  AssertionResult,
  Comparison,
  ProviderRecord,
  ResponseMetadata,
  SavedResponse,
  SavedResult,
} from "./eval-records.ts";
import { buildReport, evalReportCommand } from "./report.ts";

let scratch = "";
/** A saved Leaf page. */
let leafPage = "";

const run = <A, E>(effect: Effect.Effect<A, E, BunServices.BunServices>): Promise<A> =>
  Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)));

const leaf = (...args: ReadonlyArray<string>) => run(runArmLeaf(REPO_ROOT, null, args));

const fresh = (name: string) => fs.mkdtempSync(path.join(scratch, `${name}-`));

beforeAll(async () => {
  scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "leaf-report-")));
  leafPage = path.join(scratch, "leaf-page");
  await leaf("page", "init", leafPage, "--package", "ui");
  fs.writeFileSync(
    path.join(leafPage, "index.html"),
    '<!doctype html><html lang="en"><head><title>Saved</title></head><body><main>' +
      '<h1 id="title">Saved Leaf page</h1></main></body></html>',
  );
});
afterAll(() => fs.rmSync(scratch, { recursive: true, force: true }));

const png = (width: number, height: number): Buffer => {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(Buffer.alloc((width + 1) * height))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};

const LEAF = "claude/leaf";
const HTML = "claude/html";
const PROVIDERS: ReadonlyArray<ProviderRecord> = [
  [LEAF, "leaf"] as const,
  [HTML, "html"] as const,
].map(([label, condition]) => ({
  label,
  config: {
    harness: "claude-code",
    model: "author-model",
    condition,
    viewports: ["phone", "desktop"],
  },
}));

const saveRun = (
  directory: string,
  results: ReadonlyArray<SavedResult>,
  providers = PROVIDERS,
): string => {
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(
    path.join(directory, "results.json"),
    JSON.stringify({ config: { providers }, results: { results } }),
  );
  return directory;
};

interface OutputOptions {
  readonly column?: string;
  readonly subject?: string;
  readonly phases?: ReadonlyArray<string>;
  readonly comparison?: Partial<Comparison>;
  readonly cost?: number | null;
  readonly completed?: boolean;
  /** Screens per phase and window. */
  readonly screens?: number;
  /** The page each phase saved, copied in place of a plain one. */
  readonly page?: string;
  readonly grades?: ReadonlyArray<AssertionResult>;
}

/** One authored result of `directory`, with the pages and screenshots it saved. Its record
 *  and its sample go by `name`. */
const output = (
  directory: string,
  name: string,
  {
    column = LEAF,
    comparison,
    completed = true,
    cost = 0.25,
    grades,
    page,
    phases = ["1"],
    screens = 1,
    subject = "queue",
  }: OutputOptions = {},
): SavedResult => {
  const work = path.join(directory, "samples", name);
  const widths = comparison?.widths ?? { phone: [390, 844], desktop: [1280, 800] };
  const shots = path.join(directory, "screenshots", name);
  fs.mkdirSync(shots, { recursive: true });
  const saved = phases.map((phase) => {
    const to = path.join(work, `page-${phase}`);
    fs.mkdirSync(to, { recursive: true });
    if (page) fs.cpSync(page, to, { recursive: true });
    else fs.writeFileSync(path.join(to, "index.html"), `<p>${name} at ${phase}</p>`);
    for (const [index, window] of Object.keys(widths).entries()) {
      for (let screen = 1; screen <= screens; screen++) {
        const file = path.join(shots, `p${phase}-${window}-${screen}.png`);
        fs.writeFileSync(file, png(20 + 10 * index, 10 * Number(phase) + screen));
      }
    }
    const trace = {
      completed,
      cost_usd: cost,
      minutes: 1.25,
      input_tokens: 12_000,
      cache_read_input_tokens: 9000,
      output_tokens: 1500,
    };
    return [phase, { page: to, trace }] as const;
  });
  fs.writeFileSync(path.join(work, "stream.jsonl"), "{}\n");
  const metadata: ResponseMetadata = {
    work,
    checks: { completed, "page-valid": true, unasserted: false },
    diagnostics: {
      subject,
      condition: column === HTML ? "html" : "leaf",
      payload: REPO_ROOT,
      comparison: {
        brief: "Show the <queue> & its owners",
        decision_task: null,
        phases: { "": phases.at(-1)! },
        author_phases: phases.map(Number),
        widths,
        ...comparison,
      },
      phases: Object.fromEntries(saved),
    },
  };
  return authored(name, column, { output: `${name} said`, metadata }, subject, grades);
};

const authored = (
  id: string,
  label: string,
  response: SavedResponse,
  subject: string,
  grades: ReadonlyArray<AssertionResult> = [],
): SavedResult => ({
  id,
  provider: { label },
  testCase: {
    description: `${subject} task`,
    assert: [{ metric: "completed" }, { metric: "page-valid" }],
    metadata: { case: subject, authoring: true },
  },
  response,
  gradingResult: { componentResults: grades },
});

interface Judged {
  readonly pair?: number;
  readonly persona?: string;
  readonly subject?: string;
  /** The judge's verdict in each order, by the column it prefers; `null` for none. */
  readonly orders: ReadonlyArray<readonly [string, string, string?] | null>;
}

/** The two tests that judge the outputs `[leaf, html]` of `from` as a pair. */
const judge = (
  from: string,
  [leafOutput, htmlOutput]: readonly [string, string],
  { orders, pair = 1, persona = "skeptic", subject = "queue" }: Judged,
): ReadonlyArray<SavedResult> =>
  orders.map((verdict, index) => {
    const refs = [
      { run: from, result: leafOutput, sample: leafOutput, column: LEAF },
      { run: from, result: htmlOutput, sample: htmlOutput, column: HTML },
    ];
    const saved = index === 0 ? refs : refs.toReversed();
    const id = [subject, pair, persona, leafOutput, htmlOutput, index].join();
    const metadata = {
      judgment: "pair",
      subject,
      pair,
      persona,
      order: index + 1,
      saved,
    };
    const base = { id, provider: { label: "replay" }, testCase: { metadata } };
    if (verdict === null) return base;
    const [prefers, margin, status = "complete"] = verdict;
    const at = saved.findIndex(({ column }) => column === prefers);
    const judged = {
      status,
      overall: ["A", "B"][at] ?? "tie",
      margin,
      reason: `Order ${index + 1} <reason>`,
      defects_A: [`cut in ${saved[0]!.column}`],
      defects_B: [],
    };
    return {
      ...base,
      gradingResult: {
        componentResults: [
          { metadata: { judge: { output: judged, metadata: { model: "judge-1" } } } },
        ],
      },
    };
  });

const parser = new new Window().DOMParser();
type ReportOptions = Partial<Parameters<typeof buildReport>[0]>;

const report = async (runs: ReadonlyArray<string>, options: ReportOptions = {}) => {
  const page = options.page ?? path.join(fresh("report"), "page");
  const index = await run(buildReport({ page, runs, ...options }));
  const source = fs.readFileSync(index, "utf8");
  const doc = parser.parseFromString(source, "text/html");
  const one = (selector: string) => {
    const element = doc.querySelector(selector);
    if (element === null) throw new Error(`the report has no ${selector}`);
    return element;
  };
  const words = (selector: string) =>
    one(selector).textContent.replace(/\s+/g, " ").trim();
  const all = (selector: string) =>
    [...doc.querySelectorAll(selector)].map((element) =>
      element.textContent.replace(/\s+/g, " ").trim(),
    );
  return { page, source, doc, one, words, all };
};

const review = (markup: string): string => {
  const file = path.join(fresh("review"), "review.html");
  fs.writeFileSync(file, markup);
  return file;
};

/** The section each output's row of the index opens, by its run and output name. */
const outputId = (source: string, name: string): string => {
  const sections = source.split('<section id="sample-').slice(1);
  const own = sections.find((section) => section.includes(`<dd>${name}</dd>`));
  if (own === undefined) throw new Error(`the report shows no output ${name}`);
  return `sample-${own.slice(0, 12)}`;
};

const packages = (page: string): unknown =>
  JSON.parse(fs.readFileSync(path.join(page, "layer.json"), "utf8")).packages;

describe("an unreviewed report", () => {
  it("shows every attempt, whatever its arm, repetition or ending", async () => {
    const first = path.join(fresh("runs"), "first");
    const grades: ReadonlyArray<AssertionResult> = [
      {
        metadata: {
          authoring_grade: { status: "defect" },
          judge: { metadata: { model: "judge-1" } },
        },
        reason: "Clipped",
      },
      { metadata: { page_defects: { status: "defect", defects: [1, 2] } } },
      {
        pass: true,
        assertion: {
          type: "not-llm-rubric",
          metric: "no-jargon",
          value: "Uses <jargon>",
        },
      },
      { pass: false, assertion: { type: "javascript" }, reason: "not a review" },
    ];
    const leaf1 = output(first, "leaf-1", { column: HTML, cost: 0.004, grades });
    const results = [
      leaf1,
      output(first, "leaf-2", { column: HTML, cost: 1.5 }),
      output(first, "other", { column: LEAF, cost: null }),
      output(first, "unfinished", {
        column: HTML,
        subject: "half-done",
        completed: false,
        grades,
      }),
      authored("crashed", HTML, { error: "The <author> died" }, "crash"),
    ];
    saveRun(first, results);
    const copy = saveRun(path.join(path.dirname(first), "copy"), [leaf1]);

    const { all, one, source, words } = await report([first, copy]);
    expect(words("h1")).toBe("Authoring comparisons");
    expect(words("#scores > .report-meta")).toBe("3 cases · 5 saved result records");
    const cells = [...one("#overview tbody").querySelectorAll("tr")].map((row) =>
      [...row.querySelectorAll("td")].map((cell) => cell.textContent),
    );
    expect(cells).toEqual([
      [
        "Crash task",
        "Plain HTMLOutput 1 · firstauthor-model",
        "Execution unavailable",
        "No quality assessment — execution unavailable",
        "—",
        "View output",
      ],
      [
        "Half-done task",
        "Plain HTMLOutput 1 · firstauthor-model",
        "Author did not finish",
        "No quality assessment — author did not finish",
        "$0.25",
        "View output",
      ],
      [
        "Queue task",
        "Plain HTMLOutput 1 · first · copyauthor-model",
        "2 checks passed",
        "Live task review · judge-1: defect found; Visual review: 2 defects found; No jargon: passed",
        "$0.004",
        "View output",
      ],
      [
        "Queue task",
        "Plain HTMLOutput 2 · firstauthor-model",
        "2 checks passed",
        "No individual assessment",
        "$1.50",
        "View output",
      ],
      [
        "Queue task",
        "LeafOutput 1 · firstauthor-model",
        "2 checks passed",
        "No individual assessment",
        "—",
        "View output",
      ],
    ]);

    const graded = `#${outputId(source, "leaf-1")}`;
    expect(words(`${graded}-review-0`)).toBe(
      "Live task review · judge-1 — Defect foundClipped",
    );
    expect(words(`${graded}-review-2`)).toContain(
      "Criterion (expects rejection): Uses <jargon>",
    );
    expect(all(`${graded} .result-list dt`)).toEqual([
      "Author finished",
      "Page validation",
    ]);
    expect(words(`${graded} .report-metadata dl`)).toContain(
      "Cost$0.004Author time1.3 minutesTokens3,000 uncached · 9,000 cached · 1,500 output",
    );
    expect(words(`${graded}-request`)).toBe("Show the <queue> & its owners");
    expect(words(`#${outputId(source, "unfinished")}-p1 h3`)).toBe(
      "Saved output · author turn incomplete · phase 1",
    );
    expect(source).toContain("The &lt;author&gt; died");
    // The arm with one output needs no tabs of its own.
    expect(all("[id$='-outputs'] > lf-tab").length).toBe(2);
    expect(words("[id$='-compare']")).toContain("Unmatched samples remain");
    for (const absent of ["#judge-preferences", "#observations", "#all-results"]) {
      expect(source).not.toContain(absent.slice(1) + '"');
    }
  });

  it("keeps each saved phase, with its role, screens and native record", async () => {
    const dir = path.join(fresh("runs"), "phases");
    const evidence = fresh("evidence");
    fs.writeFileSync(path.join(evidence, "seen.png"), png(33, 44));
    fs.writeFileSync(path.join(evidence, "prompt.txt"), "Judge it.");
    const phased = {
      phases: ["1", "2", "10"],
      comparison: { phases: { "": "10", _before_decision: "2" } },
      screens: 11,
    };
    const metadata = { judge: { metadata: { evidence } } };
    saveRun(dir, [
      output(dir, "leaf", { ...phased, grades: [{ metadata }] }),
      output(dir, "html", { ...phased, column: HTML }),
    ]);
    const { all, one, page, source, words } = await report([dir], {
      outputUrl: "http://host:1/evidence//",
    });
    const id = `#${outputId(source, "leaf")}`;
    expect(words(`${id}-p10 > h3`)).toBe("Final output · phase 10");
    expect(all(`${id}-phases > details > summary`)).toEqual([
      "Phase 1 · initial output",
      "Phase 2 · before decision",
    ]);
    // The eleventh screen follows the tenth rather than the first.
    const shots = [...one(`${id}-p10-phone`).querySelectorAll("img")];
    expect(shots.map((img) => img.getAttribute("height"))).toEqual(
      Array.from({ length: 11 }, (_, index) => String(101 + index)),
    );
    expect(shots[0]!.getAttribute("style")).toBe("aspect-ratio: 20 / 101");
    for (const shot of shots) {
      expect(fs.existsSync(path.join(page, shot.getAttribute("src")!))).toBe(true);
    }
    expect(words("[id$='-pair-1'] h3")).toBe("Pair 1: Compare the outputs");
    expect(words("[id$='-pair-1']")).toContain(
      "Before the decision: controls at 390 × 844",
    );
    expect(words(`${id}-judge-0-record`)).toContain("Screenshot evidence (1)seen.png");

    const link = (text: string) =>
      [...one(id).querySelectorAll("a")]
        .find((a) => a.textContent === text)!
        .getAttribute("href")!;
    expect(link("Judge prompt.txt")).toMatch(
      /^http:\/\/host:1\/evidence\/raw\/\w+-prompt\.txt$/,
    );
    const served = (text: string) =>
      path.join(page, link(text).replace("http://host:1/", ""));
    expect(fs.readFileSync(served("Judge prompt.txt"), "utf8")).toBe("Judge it.");
    // A page's source is evidence to read, not a page to open.
    expect(link("View HTML source")).toMatch(/index\.html\.txt$/);
    expect(words(id)).toContain("Judge stream.jsonl unavailable");
  });

  it("exports each saved page, and says why where it can't", async () => {
    const dir = path.join(fresh("runs"), "exports");
    saveRun(dir, [
      output(dir, "real", { page: leafPage }),
      // A Leaf sample whose page is no Leaf page.
      output(dir, "broken"),
      output(dir, "plain", { column: HTML }),
      output(dir, "gone", { column: HTML }),
    ]);
    fs.rmSync(path.join(dir, "samples", "gone", "page-1"), { recursive: true });
    const saved = fs.readdirSync(path.join(dir, "samples", "real", "page-1")).sort();

    const { page, source, words } = await report([dir]);
    const slot = (name: string) => `${outputId(source, name)}-p1`;
    const exported = (name: string, file = "index.html") =>
      fs.readFileSync(path.join(page, "evidence", slot(name), file), "utf8");
    const said = (name: string) => words(`#${slot(name)} .sample-links`);

    expect(exported("real")).toContain("Saved Leaf page");
    expect(exported("real")).toContain("<script");
    expect(fs.readdirSync(path.join(dir, "samples", "real", "page-1")).sort()).toEqual(
      saved,
    );
    expect(exported("plain")).toBe("<p>plain at 1</p>");
    expect(said("plain")).toBe(
      `Output not served: ${path.join(page, "evidence", slot("plain"), "index.html")}`,
    );
    expect(said("broken")).toContain(
      "Saved-page export unavailable · Export diagnostic",
    );
    expect(exported("broken", "export-error.txt")).toMatch(
      /page export .*--runtime[^]*is not an initialized page/,
    );
    expect(said("gone")).toBe("Saved output is missing.");

    const checked = JSON.parse(await leaf("page", "check", page)) as {
      readonly findings: ReadonlyArray<{ readonly severity: string }>;
    };
    expect(checked.findings.filter(({ severity }) => severity !== "warning")).toEqual(
      [],
    );
  });
});

describe("judgments", () => {
  it("keeps each order's preference and ranks the pairs", async () => {
    const root = fresh("runs");
    const dir = path.join(root, "authored");
    const subjects = ["a-leaf-wins", "b-split", "c-tie", "d-unscored", "e-html-wins"];
    const made = subjects.flatMap((subject) => [
      output(dir, `${subject}-leaf`, { subject, cost: 0.5 }),
      output(dir, `${subject}-html`, { subject, column: HTML, cost: 0.25 }),
    ]);
    saveRun(dir, [
      ...made,
      output(dir, "z-leaf", { subject: "z-unjudged", cost: null }),
      output(dir, "z-html", { subject: "z-unjudged", column: HTML }),
    ]);
    const verdicts: ReadonlyArray<Judged["orders"]> = [
      [
        [LEAF, "clear"],
        [LEAF, "slight"],
      ],
      [
        [LEAF, "slight"],
        [HTML, "slight"],
      ],
      [
        ["tie", "none"],
        ["tie", "none"],
      ],
      [[LEAF, "clear", "insufficient_evidence"], null],
      [
        [HTML, "clear"],
        [HTML, "clear"],
      ],
    ];
    const judging = saveRun(
      path.join(root, "judging"),
      subjects.flatMap((subject, index) =>
        judge(dir, [`${subject}-leaf`, `${subject}-html`], {
          subject,
          orders: verdicts[index]!,
        }),
      ),
    );
    // A regrade of one pair, authored once and so paid for once.
    const regrade = saveRun(
      path.join(root, "regrade"),
      made.slice(0, 2).map((result) => ({
        ...result,
        id: `again-${result.id}`,
        testCase: {
          ...result.testCase,
          metadata: {
            ...result.testCase!.metadata,
            saved: [{ run: dir, result: result.id }],
          },
        },
      })),
    );
    const { all, doc, one, words } = await report([dir, judging, regrade]);

    expect(all("#visual-pairs-table .visual-pair-title")).toEqual([
      "E-html-wins task",
      "B-split task",
      "C-tie task",
      "A-leaf-wins task",
      "D-unscored task",
      "A-leaf-wins task",
      "Z-unjudged task",
    ]);
    const rows = [...doc.querySelectorAll("#visual-pairs-table tbody tr")];
    const tags = rows.map((row) =>
      [...row.querySelectorAll(".lf-tag")].map((tag) => [
        tag.className,
        tag.textContent,
      ]),
    );
    const [leafTone, htmlTone] = ["lf-tag ok", "lf-tag danger"];
    expect(tags.slice(0, 5)).toEqual([
      [
        [htmlTone, "HTML clear"],
        [htmlTone, "HTML clear"],
      ],
      [
        [leafTone, "Leaf slight"],
        [htmlTone, "HTML slight"],
      ],
      [
        ["lf-tag", "Tie"],
        ["lf-tag", "Tie"],
      ],
      [
        [leafTone, "Leaf clear"],
        [leafTone, "Leaf slight"],
      ],
      [
        ["lf-tag", "insufficient evidence"],
        ["lf-tag", "No verdict"],
      ],
    ]);
    expect(tags.slice(5)).toEqual([[["lf-tag", "Unjudged"]], [["lf-tag", "Unjudged"]]]);
    // Desktop leads, though the runs list phone first.
    expect(rows[0]!.querySelector("img")!.getAttribute("width")).toBe("30");
    expect(words("#visual-pairs-overview > .report-meta")).toBe(
      "7 pairs · desktop (1280 × 800) · judge: judge-1 · " +
        "mean cost (5/6 pairs): Leaf $0.50 vs. Plain HTML $0.25 (2.00×) · " +
        "ordered: HTML, split or tie, Leaf, unscored, unjudged",
    );

    const chart = one("#format-preferences").textContent;
    expect(chart.match(/"category":"[^"]+"/g)).toHaveLength(8);
    expect(chart).toContain('{"task":"b-split","category":"HTML slight","order":2,');
    expect(() => new Function("Plot", "width", `return ${chart}`)).not.toThrow();
    expect(all("#preference-outcomes tbody tr th")).toEqual(subjects);

    const titles = all("[id$='-pair-1'] > h3");
    expect(titles).toEqual([
      "Pair 1 · skeptic: Leaf preferred in both orders",
      "Pair 1 · skeptic: Split: Leaf in one order, Plain HTML in the other",
      "Pair 1 · skeptic: Both orders judged the pages equal",
      "Pair 1 · skeptic: Comparison unscored",
      "Pair 1 · skeptic: Plain HTML preferred in both orders",
      "Pair 1: Compare the outputs",
    ]);
    const [split] = [...doc.querySelectorAll("lf-tab[label='B-split task']")];
    const said = split!.textContent;
    expect(said).toContain(
      "Plain HTML 0, Leaf 0, split 1, tie 0, insufficient evidence 0, unscored 0",
    );
    expect(said).toContain("Leaf: defects the judge namedOrder 1cut in claude/leaf");
    expect(said).toContain("Order 2: Order 2 <reason> (slight)");
  });

  it("marks a shared control, and outputs whose tasks differ", async () => {
    const root = fresh("runs");
    const dir = path.join(root, "authored");
    saveRun(dir, [
      output(dir, "leaf-1"),
      output(dir, "leaf-2"),
      output(dir, "leaf-3", { comparison: { brief: "Another task" } }),
      output(dir, "html-1", { column: HTML }),
    ]);
    const clear = {
      orders: [
        [LEAF, "clear"],
        [LEAF, "clear"],
      ],
    } as const;
    const judging = saveRun(path.join(root, "judging"), [
      ...judge(dir, ["leaf-1", "html-1"], clear),
      ...judge(dir, ["leaf-2", "html-1"], { ...clear, pair: 2 }),
      ...judge(dir, ["leaf-3", "html-1"], { ...clear, pair: 3 }),
      ...judge(dir, ["missing", "html-1"], { ...clear, pair: 4 }),
    ]);
    const { all, words } = await report([dir, judging]);
    expect(all("#preference-outcomes td:nth-child(3)")[0]).toBe(
      "Plain HTML: html-1 (reused control)Leaf: leaf-1",
    );
    expect(all(".visual-pair-title")).toHaveLength(2);
    const compare = words("[id$='-compare']");
    expect(compare).toContain(
      "Pair 3 · skeptic: Compared samples have different saved task inputs. The recorded judgment is retained",
    );
    expect(compare).toContain("Pair 4 · skeptic: saved samples unavailable");
    expect(words("#scores + lf-tab > section > p")).toBe(
      "Compared samples have different saved task inputs. Each output retains its own request and viewport.",
    );
  });

  it("shows what exploration saw, with the evidence it named", async () => {
    const root = fresh("runs");
    const dir = path.join(root, "authored");
    saveRun(dir, [output(dir, "leaf")]);
    const evidence = fresh("evidence");
    fs.writeFileSync(path.join(evidence, "cut.png"), png(33, 44));
    fs.writeFileSync(path.join(evidence, "log.txt"), "log");
    const found = {
      status: "complete",
      explored: "Every tab",
      observations: [
        {
          kind: "friction",
          summary: "Cut <off>",
          impact: "Unreadable",
          viewport: [390, 844],
          steps: ["Open it", "Scroll"],
          evidence: ["cut.png", "lost.png", path.join(evidence, "log.txt")],
          next: "Wrap it",
        },
      ],
      unverified: ["Dark mode"],
    };
    const attempt = (id: string, sample: string) => ({
      id,
      provider: { label: "replay" },
      testCase: {
        metadata: {
          judgment: "discovery",
          saved: [{ run: dir, result: "leaf", sample }],
        },
      },
    });
    const metadata = { judge: { output: found, metadata: { evidence } } };
    const exploring = saveRun(path.join(root, "exploring"), [
      {
        ...attempt("seen", "leaf"),
        gradingResult: { componentResults: [{ metadata }] },
      },
      { ...attempt("failed", "elsewhere"), error: "The judge stopped" },
    ]);
    const { all, one, source } = await report([dir, exploring]);
    const [seen, failed] = all("#discovery > details");
    expect(seen).toContain(
      "leaf: 390 × 844: Cut <off>View leafEvery tabFriction: Cut <off>",
    );
    expect(seen).toContain("Open itScrollScreenshot evidence (1)cut.png");
    expect(seen).toContain(`${path.join(evidence, "lost.png")}: File is missing.`);
    expect(seen).toContain("log.txt: Supplementary evidence; not an image.");
    expect(seen).toContain("Unverified:Dark mode");
    expect(one("#discovery img").getAttribute("width")).toBe("33");
    expect(one("#discovery details a").getAttribute("href")).toBe(
      `#${outputId(source, "leaf")}`,
    );
    expect(failed).toContain("elsewhere: unscored");
    expect(failed).toContain("The judge stopped");
  });
});

describe("a reviewed report", () => {
  const reviewed = () => {
    const dir = path.join(fresh("runs"), "campaign");
    const two = { phases: ["1", "2"], screens: 2 };
    saveRun(dir, [
      output(dir, "early", { subject: "a-first" }),
      output(dir, "leaf", { ...two, subject: "z-last" }),
      output(dir, "html", { ...two, subject: "z-last", column: HTML }),
    ]);
    return dir;
  };

  it("draws each citation in place, in the review's own order", async () => {
    const dir = reviewed();
    const files = fresh("files");
    const at = (name: string) => path.join(files, name);
    fs.writeFileSync(at("shot.png"), png(50, 60));
    fs.writeFileSync(at("notes.md"), "# Notes");
    fs.writeFileSync(at("drawn.svg"), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    const patch =
      "diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,3 +1,3 @@\n a <b>\n \n-c\n+d\n";
    fs.writeFileSync(at("change.diff"), patch);
    const source = review(
      `<h1 id="t">Which <em>won</em></h1>\r\n<p>Lede é <lf-eval-cite id="inline" output="campaign/leaf@1" links></lf-eval-cite></p>
<lf-tabs id="own"><lf-tab id="one" label="One">
<lf-eval-cite id="pair" before="campaign/leaf" after="campaign/html" after-label="Control"></lf-eval-cite>
<lf-eval-cite id="over" before="campaign/leaf@1" after="campaign/leaf" aligned></lf-eval-cite>
<lf-eval-cite output="campaign/leaf@1"> </lf-eval-cite>
<lf-eval-cite id="image" file="${at("shot.png")}" label="The shot"></lf-eval-cite>
<lf-eval-cite id="drawn" file="${at("drawn.svg")}"></lf-eval-cite>
<lf-eval-cite id="notes" file="${at("notes.md")}"></lf-eval-cite>
<lf-eval-cite id="patch" file="${at("change.diff")}"></lf-eval-cite>
</lf-tab></lf-tabs>
<p id="after">After</p>`,
    );
    const options = { review: source, outputUrl: "http://host:1" };
    const {
      all,
      doc,
      one,
      page,
      source: written,
      words,
    } = await report([dir], options);

    expect(doc.title).toBe("Which won");
    expect(words("main > header")).toMatch(
      /^Which won Lede é Leaf · Initial output: .*Initial output and details/,
    );
    const own = [...one("main > lf-tabs").children].map(({ id }) => id);
    expect(own).toEqual(["one", "all-results"]);
    expect(one("#all-results > lf-tabs").id).toBe("report-views");
    expect(one("main > lf-tabs + p").id).toBe("after");
    expect(written).not.toContain("lf-eval-cite");

    expect(all("#pair-desktop figcaption")).toEqual(["Leaf · Final output", "Control"]);
    expect(one("#pair-widths > section").id).toBe("pair-desktop");
    expect(words("#pair-desktop-2")).toContain(
      "Plain HTML · author-model · Final output",
    );
    // Two phases of one output go by their sides.
    expect(all("#over-desktop .comparison-output-links strong")).toEqual([
      "Before · Initial output",
      "After · Final output",
    ]);
    const [before, after] = ["before", "after"].map((side) =>
      one("#over-desktop lf-shot").getAttribute(side),
    );
    expect(before).not.toBe(after);
    expect(words("#over-desktop")).toContain("Later screens");
    const [settled] = [...doc.querySelectorAll("[id^='cite-']")].map(({ id }) => id);
    expect(all(`#${settled}-desktop figcaption`)).toEqual(["Leaf · Initial output"]);

    expect(words("#image figcaption")).toBe("The shot");
    expect(one("#image img").getAttribute("height")).toBe("60");
    expect(one("#drawn img").hasAttribute("width")).toBe(false);
    expect(one("#notes a").getAttribute("href")).toMatch(/raw\/\w+-notes\.md$/);
    expect(written).toContain("\n&#32;a &lt;b&gt;\n&#32;\n-c");
    expect(one("#patch pre").textContent).toBe(patch);

    // The cited task leads, though it is last by name, and links back to each citation.
    expect(all("#overview tbody td:first-child")).toEqual([
      "Z-last task",
      "Z-last task",
      "A-first task",
    ]);
    const cited = [...one(`#${outputId(written, "leaf")}`).querySelectorAll("li a")]
      .map((a) => a.getAttribute("href")!)
      .filter((href) => href.startsWith("#"));
    expect(cited).toEqual(["#pair", "#over", `#${settled}`]);

    // The author's packages outlast a second render, whose anchors stay put.
    expect(packages(page)).toEqual(["ui", "diff", "diagram"]);
    await leaf("page", "init", page, "--package", "reading", "--package", "table");
    const again = await report([dir], { ...options, page });
    expect(packages(page)).toEqual(["reading", "table", "diff", "diagram"]);
    expect(again.source).toBe(written);
  });

  it("puts the browser after a review with no tabs of its own", async () => {
    const nested = '<h1 id="t">Plain</h1><div><lf-tabs id="inner"></lf-tabs></div>';
    const { one } = await report([reviewed()], { review: review(nested) });
    expect([...one("main").children].map(({ id, tagName }) => id || tagName)).toEqual([
      "HEADER",
      "report-views",
    ]);
    expect(one("header > div > lf-tabs").id).toBe("inner");
  });

  it("stops at a review it can't resolve, before writing anything", async () => {
    const dir = reviewed();
    const page = path.join(fresh("unwritten"), "page");
    const refused = (markup: string) =>
      expect(report([dir], { page, review: review(markup) })).rejects;
    const cite = (attributes: string, content = "") =>
      refused(`<h1>R</h1><lf-eval-cite ${attributes}>${content}</lf-eval-cite>`);
    await refused("<h2>No title</h2>").toThrow(
      "The review needs an <h1>, the report's title.",
    );
    await cite('output="campaign/leaf"', "<b></b>").toThrow(
      "A citation takes no content; close it with </lf-eval-cite>: <lf-eval-cite output",
    );
    await refused(
      '<h1>R</h1><lf-eval-cite output="campaign/leaf"><p>Left open',
    ).toThrow("takes no content");
    await cite('output="other/leaf"').toThrow(
      "Citation names no saved output in the supplied runs: other/leaf",
    );
    await cite('before="campaign/leaf"').toThrow("names no saved output");
    await cite('output="campaign/leaf@3"').toThrow(
      "Citation names no saved phase: campaign/leaf@3. It has: @1 (Initial output), @2 (Final output)",
    );
    await cite('file="/no/such.png"').toThrow("Citation names no file: /no/such.png");
    expect(fs.existsSync(page)).toBe(false);
  });

  it("names a cited capture whose image header cannot be read", async () => {
    const dir = reviewed();
    const broken = path.join(fresh("broken"), "truncated.png");
    fs.writeFileSync(broken, Buffer.from("not-a-png"));
    await expect(
      report([dir], {
        review: review(
          `<h1 id="t">Broken</h1><lf-eval-cite file="${broken}"></lf-eval-cite>`,
        ),
      }),
    ).rejects.toThrow(broken);
  });
});

describe("the command", () => {
  const command = (...args: ReadonlyArray<string>) =>
    run(Command.runWith(evalReportCommand, { version: "" })(args));

  it("writes the page it is given and says where it is", async () => {
    const dir = path.join(fresh("runs"), "one");
    saveRun(dir, [output(dir, "html", { column: HTML })]);
    const other = saveRun(path.join(fresh("runs"), "two"), []);
    const page = path.join(fresh("command"), "page");
    const file = review('<h1 id="t">From the command</h1>');
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await command(
        page,
        dir,
        other,
        "--output-url",
        "http://host:1/",
        "--review",
        file,
      );
      expect(log.mock.calls.flat()).toEqual([
        path.join(page, "index.html"),
        `Saved outputs: ${path.join(page, "evidence")}`,
      ]);
    } finally {
      log.mockRestore();
    }
    const written = fs.readFileSync(path.join(page, "index.html"), "utf8");
    expect(written).toContain("<title>From the command</title>");
    expect(written).toMatch(/href="http:\/\/host:1\/sample-\w+-p1\/index\.html"/);
  });

  it("needs runs whose names tell them apart", async () => {
    const page = path.join(fresh("command"), "page");
    const same = [fresh("a"), fresh("b")].map((root) =>
      saveRun(path.join(root, "run"), []),
    );
    await expect(command(page, ...same)).rejects.toThrow(
      "Each run directory needs a distinct name to cite.",
    );
    const quiet = [vi.spyOn(console, "log"), vi.spyOn(console, "error")];
    for (const spy of quiet) spy.mockImplementation(() => {});
    try {
      await expect(command(page)).rejects.toThrow();
      await expect(command(page, path.join(page, "none"))).rejects.toThrow();
    } finally {
      for (const spy of quiet) spy.mockRestore();
    }
    expect(fs.existsSync(page)).toBe(false);
  });
});
