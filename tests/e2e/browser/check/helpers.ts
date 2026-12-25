/** Leaf's render gate, as `leaf page check --render` runs it, and what these specs
 *  share of tables and scrollbars. */
import { execFile, spawn } from "node:child_process";
import path from "node:path";
import readline from "node:readline";
import { promisify } from "node:util";
import { expect, type Page, test } from "playwright/test";
import {
  addTestWidgetPackage,
  leafPage,
  type ServeFixture,
} from "../../harness/serve.ts";
import {
  type IsolatedSession,
  REPO_ROOT,
  SERVED_TIMEOUT_MS,
  VENV_PYTHON,
} from "../../harness/session.ts";
import { evaluateProbe, openPage } from "../../harness/waits.ts";

const execFileAsync = promisify(execFile);

export interface Finding {
  readonly code: string;
  readonly at: string;
  readonly values: Readonly<Record<string, unknown>>;
  readonly severity: "error" | "advice";
  /** Whether the finding says the browser could not read the page. */
  readonly unread: boolean;
  /** The words `leaf page check` prints. */
  readonly text: string;
}

interface GateResult {
  readonly page_code?: readonly object[] | null;
  readonly render?: {
    readonly findings: readonly object[];
    readonly complete: boolean;
  } | null;
  readonly no_browser?: string;
}

// A finding's words and severity are written once, in Python.
const WORD_FINDINGS = `
import json, sys
from leaf.base.findings import Finding
said = {}
for found in json.loads(sys.argv[1]):
    f = Finding.loads(found)
    said[f] = {"code": f.code, "at": f.at, "values": f.values,
               "severity": f.severity, "unread": f.unread, "text": str(f)}
print(json.dumps(list(said.values())))
`;

/** Findings as `leaf page check` words them, each once. */
export async function worded(
  found: readonly object[],
  env: NodeJS.ProcessEnv,
): Promise<Finding[]> {
  if (!found.length) return [];
  const { stdout } = await execFileAsync(
    VENV_PYTHON,
    ["-P", "-c", WORD_FINDINGS, JSON.stringify(found)],
    { cwd: REPO_ROOT, env, timeout: SERVED_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 },
  );
  return JSON.parse(stdout) as Finding[];
}

/** One answer from `leaf page _render-check` in the project's browser. Its stdin
 *  stays open until it answers, since closing it cancels the check. */
async function askGate(request: object, env: NodeJS.ProcessEnv): Promise<GateResult> {
  const engine = test.info().project.use.browserName ?? "chromium";
  const child = spawn(
    path.join(REPO_ROOT, "bin", "leaf"),
    ["page", "_render-check", "--engine", engine],
    { cwd: REPO_ROOT, env, stdio: ["pipe", "pipe", "pipe"] },
  );
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });
  const exited = new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", () => resolve());
  });
  const answered = new Promise<string | undefined>((resolve) => {
    const lines = readline.createInterface({ input: child.stdout });
    lines.once("line", resolve);
    lines.once("close", () => resolve(undefined));
  });
  child.stdin.write(`${JSON.stringify(request)}\n`);
  const line = await Promise.race([answered, exited.then(() => answered)]);
  child.stdin.end();
  await exited;
  if (line === undefined)
    throw new Error(`the render check gave no answer:\n${stderr}`);
  const result = JSON.parse(line) as GateResult;
  if (result.no_browser !== undefined) throw new Error(result.no_browser);
  return result;
}

interface GateOptions {
  readonly desktop?: { readonly width: number; readonly height: number };
  readonly servedTimeoutMs?: number;
}

function request(url: string, render: boolean, options: GateOptions): object {
  return {
    mode: "page",
    url,
    pageDir: "",
    render,
    screens: false,
    scheme: "light",
    desktop: { width: 1280, height: 720 },
    ...options,
  };
}

/** Every finding of the render gate on the page at `url`, its page-code run included,
 *  and whether the gate read the whole page. */
export async function renderRevision(
  url: string,
  env: NodeJS.ProcessEnv,
  options: GateOptions = {},
): Promise<{ readonly findings: Finding[]; readonly complete: boolean }> {
  const result = await askGate(request(url, true, options), env);
  return {
    findings: await worded(
      [...(result.page_code ?? []), ...(result.render?.findings ?? [])],
      env,
    ),
    complete: result.render?.complete ?? false,
  };
}

/** What the page's own scripts and console say as the page loads at `url`. */
export async function runPageCode(
  url: string,
  env: NodeJS.ProcessEnv,
): Promise<Finding[]> {
  const result = await askGate(request(url, false, {}), env);
  return worded(result.page_code ?? [], env);
}

/** The desktop window these specs open their own pages in. */
export const WINDOW = { width: 1200, height: 900 };

/** The deadline of a wait expected to expire, on a page refused on purpose: long enough
 *  for the page to reach the stall on a busy machine, and well short of the suite's. */
export const EXPECTED_STALL_MS = 5_000;

export const REPLAY_THROWS_PAGE = leafPage(
  "Replay throws",
  '<lf-replay-throws id="w" state="idle"></lf-replay-throws>',
);

/** The package whose widget throws when its state is set again. */
export function replayThrowsPackages(session: IsolatedSession): string[] {
  const pkg = path.join(session.dir, "replay-package");
  addTestWidgetPackage(pkg, "lf-replay-throws", {
    moduleFixture: "replay-throws.js",
    declaration: {
      verbatim: undefined,
      example: undefined,
      attributes: {
        properties: { state: { enum: ["idle", "working"] } },
        required: ["id", "state"],
      },
      content: "empty",
      verbs: {
        state: {
          writer: "agent",
          unit: "widget",
          text: true,
          record: { kind: "value", attr: "state" },
        },
      },
    },
  });
  return [pkg];
}

/** The boxes whose sideways scrollbar would cover the content above it. */
export const scrollbarClearance = (page: Page) =>
  evaluateProbe<{ at: string; clear: number; required: number }[]>(
    page,
    "scrollbarClearance",
  );

/** Expect a diagram too wide for its box to scroll with its drawing clear of a scrollbar
 *  `track` px tall (0 for an overlay one). The drawing's own blank bottom padding holds
 *  up to 15px of track, and a wider one grows the box by the rest. Paper has no
 *  scrollbar, so the box there is the drawing's height. */
export async function expectDiagramClearOfTrack(
  page: Page,
  serve: ServeFixture,
  track: number,
): Promise<void> {
  const served = await serve(
    leafPage(
      "Fan out",
      `<h1>Fan out</h1><lf-diagram id="flow"><pre>
flowchart TD
  Gate[handle_request] --> A[read_session_cookie] &amp; B[check_request_origin] &amp; C[verify_signed_token]
  Gate --> D[load_session_record] &amp; E[apply_rate_limit] &amp; F[write_audit_entry]
</pre></lf-diagram>`,
      track
        ? {
            head: `<style>.lf-diagram-drawing::-webkit-scrollbar { height:${track}px }</style>`,
          }
        : {},
    ),
  );
  await page.setViewportSize({ width: 678, height: 900 });
  await openPage(page, served.url);
  const diagram = page.locator("#flow");
  await expect(diagram.locator("svg")).toBeVisible();
  const read = () =>
    diagram.evaluate((box) => {
      const svg = box.querySelector("svg")!;
      const scroller = box.querySelector<HTMLElement>(".lf-diagram-drawing")!;
      const ink = svg.getBBox({ stroke: true });
      const bottom = new DOMPoint(ink.x, ink.y + ink.height).matrixTransform(
        svg.getScreenCTM()!,
      ).y;
      const bounds = box.getBoundingClientRect();
      return {
        height: bounds.height,
        svg: svg.getBoundingClientRect().height,
        track: scroller.offsetHeight - scroller.clientHeight,
        scrolls: scroller.scrollWidth > scroller.clientWidth,
        clear: bounds.bottom - bottom,
      };
    });
  const drawn = await read();
  expect(drawn).toMatchObject({
    scrolls: true,
    track,
    height: drawn.svg + Math.max(0, track - 15),
  });
  expect(drawn.clear).toBeGreaterThanOrEqual(Math.max(15, track + 1));
  await page.emulateMedia({ media: "print" });
  const printed = await read();
  expect(printed.height).toBe(printed.svg);
}

/** A table wider than the column, every cell one word that can't break. */
export const WIDE_TABLE_PAGE = leafPage(
  "wide",
  `
<h1 id="t">Sessions</h1>
<p id="p">One row, and more of it than the measure holds.</p>
<table id="sessions">
<thead><tr>${Array.from({ length: 8 }, (_, i) => `<th>heading_number_${i}</th>`).join("")}</tr></thead>
<tbody><tr>${Array.from({ length: 8 }, (_, i) => `<td>value_number_${i}</td>`).join("")}</tr></tbody>
</table>
`,
);

/** One thing a browser probe found, before it is worded. */
export interface ProbeFinding {
  readonly code: string;
  readonly at: string;
  readonly [value: string]: unknown;
}

/** A probe's finding as the gate hands it on, its measurements under `values`. */
export const asFinding = ({ code, at, ...values }: ProbeFinding) => ({
  code,
  at,
  values,
});
