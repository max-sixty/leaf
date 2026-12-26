/** Leaf's render gate, as `leaf page check --render` runs it, and what these specs
 *  share of tables and scrollbars. */
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { NodeServices } from "@effect/platform-node";
import { Effect } from "effect";
import { type Browser, expect, type Frame, type Page } from "playwright/test";
import type { LeafHost } from "../../harness/leaf-host.ts";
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
import { openPage } from "../../harness/waits.ts";

interface Finding {
  readonly code: string;
  readonly at: string;
  readonly values: Readonly<Record<string, unknown>>;
  readonly severity: "error" | "advice";
  readonly refuses: boolean;
  /** Whether the finding says the browser could not read the page. */
  readonly unread: boolean;
  readonly widths?: readonly [number, number];
  /** The words `leaf page check` prints. */
  readonly text: string;
}

interface DrawnVisualEntry {
  readonly parts?: readonly { readonly id: string; readonly label: string }[];
  readonly whole?: boolean;
}

export const EXPECTED_STALL_MS = 5_000;

interface RawFinding {
  readonly code: string;
  readonly at?: string;
  readonly values?: Readonly<Record<string, unknown>>;
  readonly widths?: readonly [number, number];
}

interface GateOptions {
  readonly desktop?: { readonly width: number; readonly height: number };
  readonly servedTimeoutMs?: number;
  readonly liveOrigins?: readonly string[];
  readonly includePageCode?: boolean;
  readonly leafHost?: LeafHost;
}

// The server compiles without the DOM's types, so its own types don't load here.
const SERVER_FINDINGS: string = "../../../../server/render/findings.ts";
const SERVER_FORMAT_FINDING: string = "../../../../server/render/format-finding.ts";
const SERVER_VERSION: string = "../../../../server/render/version.ts";
const SERVER_PAGE_CODE: string = "../../../../server/render/page-code.ts";
const SERVER_PROBES: string = "../../../../server/render/probes.ts";

interface ServerFindings {
  dedupeFindings(findings: readonly RawFinding[]): RawFinding[];
}

interface ServerFormatFinding {
  formatRenderFinding(finding: RawFinding): Omit<Finding, "at"> & {
    readonly at?: string;
  };
}

interface ServerVersion {
  renderRevision(
    browser: Browser,
    url: string,
    options?: {
      readonly desktop?: { readonly width: number; readonly height: number };
      readonly servedTimeoutMs?: number;
      readonly liveOrigins?: readonly string[];
      readonly pageCode?: RawFinding[];
    },
  ): Effect.Effect<
    {
      readonly findings: readonly RawFinding[];
      readonly complete: boolean;
      readonly visuals: Readonly<Record<string, DrawnVisualEntry>>;
      readonly outputs: readonly Readonly<Record<string, unknown>>[];
    },
    never,
    NodeServices.NodeServices
  >;
}

interface ServerPageCode {
  runPageCode(
    browser: Browser,
    url: string,
  ): Effect.Effect<readonly RawFinding[], never, NodeServices.NodeServices>;
}

interface ServerProbes {
  waitUntilReady(
    target: Page | Frame,
    state?: { readonly reading: string; readonly taken: number } | null,
    options?: {
      readonly through?: string;
      readonly timeoutMs?: number;
      readonly fixedServer?: boolean;
    },
  ): Effect.Effect<void, { readonly _tag: string; readonly stage?: string; readonly message: string }, NodeServices.NodeServices>;
  startNearWork(
    target: Page | Frame,
    state?: { readonly reading: string; readonly taken: number } | null,
    options?: { readonly timeoutMs?: number; readonly fixedServer?: boolean },
  ): Effect.Effect<void, Error, NodeServices.NodeServices>;
}

/** Findings as `leaf page check` (`server/render/format-finding.ts`) words them, each
 *  once. */
export async function worded(found: readonly RawFinding[]): Promise<Finding[]> {
  if (!found.length) return [];
  const [{ dedupeFindings }, { formatRenderFinding }] = (await Promise.all([
    import(SERVER_FINDINGS),
    import(SERVER_FORMAT_FINDING),
  ])) as [ServerFindings, ServerFormatFinding];
  return dedupeFindings(found).map((one) => {
    const formatted = formatRenderFinding(one);
    return { ...formatted, at: formatted.at ?? "" };
  });
}

/** Every finding of the render gate on the page at `url`, using the test worker's
 *  browser in-process, and whether the gate read the whole page. */
export async function renderRevision(
  browser: Browser,
  url: string,
  options: GateOptions = {},
): Promise<{
  readonly findings: Finding[];
  readonly failures: Finding[];
  readonly advice: Finding[];
  readonly complete: boolean;
  readonly visuals: Readonly<Record<string, DrawnVisualEntry>>;
}> {
  const server = (await import(SERVER_VERSION)) as ServerVersion;
  const pageCode: RawFinding[] | undefined = options.includePageCode ? [] : undefined;
  const reading = await Effect.runPromise(
    server
      .renderRevision(browser, url, {
        ...(options.desktop !== undefined ? { desktop: options.desktop } : {}),
        ...(options.servedTimeoutMs !== undefined
          ? { servedTimeoutMs: options.servedTimeoutMs }
          : {}),
        ...(options.liveOrigins !== undefined
          ? { liveOrigins: options.liveOrigins }
          : {}),
        ...(pageCode !== undefined ? { pageCode } : {}),
      })
      .pipe(Effect.provide(NodeServices.layer)),
  );
  let outputRaw: readonly RawFinding[] = [];
  if (options.leafHost && reading.outputs.length > 0) {
    const parsed = new URL(url);
    const regUrl = new URL("/registry.json", parsed.origin);
    regUrl.search = parsed.search;
    const response = await fetch(regUrl);
    if (!response.ok) {
      throw new Error(`GET /registry.json failed (${response.status})`);
    }
    const registry = (await response.json()) as Readonly<Record<string, unknown>>;
    outputRaw = await options.leafHost.outputFindings(reading.outputs, registry);
  }
  const combined = [
    ...(pageCode ?? []),
    ...reading.findings,
    ...outputRaw,
  ];
  const findings = await worded(combined);
  return {
    findings,
    failures: findings.filter((f) => f.refuses),
    advice: findings.filter((f) => !f.refuses),
    complete: reading.complete,
    visuals: reading.visuals,
  };
}

/** Run the shipped server readiness wait (`server/render/probes.ts:waitUntilReady`). */
export async function waitUntilReadyProbe(
  target: Page | Frame,
  options?: { readonly timeoutMs?: number; readonly through?: string },
): Promise<void> {
  const probes = (await import(SERVER_PROBES)) as ServerProbes;
  const exit = await Effect.runPromiseExit(
    probes
      .waitUntilReady(target, undefined, options)
      .pipe(Effect.provide(NodeServices.layer)),
  );
  if (exit._tag === "Failure") {
    const first = exit.cause.reasons.find((r) => r._tag === "Fail");
    if (first && first._tag === "Fail") {
      const err = first.error as {
        readonly _tag?: string;
        readonly stage?: string;
        readonly message?: string;
      };
      if (err._tag === "PageNotReadyError") {
        throw Object.assign(new Error(err.message ?? "page not ready"), {
          stage: err.stage ?? "",
        });
      }
    }
    throw new Error(String(exit.cause));
  }
}

/** Start near work (such as off-screen live samples) via `server/render/probes.ts`. */
export async function startNearWorkProbe(target: Page | Frame): Promise<void> {
  const probes = (await import(SERVER_PROBES)) as ServerProbes;
  await Effect.runPromise(
    probes.startNearWork(target).pipe(Effect.provide(NodeServices.layer)),
  );
}

/** Whether `finding` names an element whose name holds one of `words`, either in `at`
 *  or in any string value. */
export function names(
  finding: { readonly at: string; readonly values: Readonly<Record<string, unknown>> },
  ...words: readonly string[]
): boolean {
  const fields = [
    finding.at,
    ...Object.values(finding.values).filter((v): v is string => typeof v === "string"),
  ];
  return words.some((word) => fields.some((field) => field.includes(word)));
}

const AUTHORED_SOURCE_DIRS = [
  "examples",
  path.join("examples", "developer"),
  path.join("tests", "fixtures", "pages"),
] as const;

const CORPUS_PATH = path.join(REPO_ROOT, "examples", "corpus.html");

/** Every authored page in `examples/`, `examples/developer/`, and
 *  `tests/fixtures/pages/`, matching `dev/leaf_dev/example_data.py:authored_sources`. */
export function authoredSources(): string[] {
  const sources: string[] = [];
  for (const dir of AUTHORED_SOURCE_DIRS) {
    const full = path.join(REPO_ROOT, dir);
    const entries = fs
      .readdirSync(full)
      .filter((name) => name.endsWith(".html"))
      .sort()
      .map((name) => path.join(full, name))
      .filter((file) => file !== CORPUS_PATH);
    sources.push(...entries);
  }
  return sources;
}

interface ServedAuthoredFixture {
  readonly url: string;
  readonly baseUrl: string;
  readonly pageDir: string;
  stop(): Promise<void>;
}

const PREPARE_FIXTURE_SCRIPT = `
import json, sys
from datetime import UTC, datetime
from pathlib import Path
from leaf_dev.example_data import named_source
from leaf_dev.page_fixtures import leaf_in_process, prepare_page, read_fixture

source_arg, target_arg = sys.argv[1], sys.argv[2]
source = Path(source_arg) if Path(source_arg).is_file() else named_source(source_arg)
target = Path(target_arg)
fixture = read_fixture(source)
prepare_page(target, fixture, leaf_in_process, current_note="t", earlier_note="t")
log = target / "events.jsonl"
lines = log.read_text(encoding="utf-8").splitlines()
for index in range(len(lines) - 1, -1, -1):
    event = json.loads(lines[index])
    if event["kind"] == "version":
        event["ts"] = datetime.now(UTC).isoformat(timespec="seconds")
        lines[index] = json.dumps(event, separators=(",", ":"))
        log.write_text("\\n".join(lines) + "\\n", encoding="utf-8")
        break
print(json.dumps({"versions": len(fixture.versions)}))
`;

let nextFixtureIndex = 0;

/** Prepare one authored example or generated `corpus` through `dev/leaf_dev/page_fixtures.py`
 *  and serve it via the worker's `leafHost`, registered with `serve` so it stops after
 *  watched pages close. */
export async function serveAuthoredFixture(
  sourceOrName: string,
  session: IsolatedSession,
  leafHost: LeafHost,
  serve: ServeFixture,
): Promise<ServedAuthoredFixture> {
  const pageDir = path.join(session.dir, `fixture-${nextFixtureIndex++}`);
  const stdout = await new Promise<string>((resolve, reject) => {
    execFile(
      VENV_PYTHON,
      ["-c", PREPARE_FIXTURE_SCRIPT, sourceOrName, pageDir],
      {
        cwd: REPO_ROOT,
        env: session.env,
        timeout: SERVED_TIMEOUT_MS,
        maxBuffer: 16 * 1024 * 1024,
      },
      (err, out, stderr) => {
        if (err) {
          reject(
            new Error(
              `preparing fixture ${sourceOrName} failed: ${stderr.trim() || err.message}`,
            ),
          );
          return;
        }
        resolve(out);
      },
    );
  });
  const { versions } = JSON.parse(stdout.trim()) as { versions: number };
  const running = await leafHost.serve(pageDir, session.env);
  const parsed = new URL(running.baseUrl);
  const token = parsed.searchParams.get("t");
  const versionUrl = new URL(`versions/v${versions}.html`, parsed);
  if (token !== null) versionUrl.searchParams.set("t", token);
  const served: ServedAuthoredFixture = {
    url: versionUrl.href,
    baseUrl: running.baseUrl,
    pageDir,
    stop: running.stop,
  };
  serve.track(served);
  return served;
}

/** What the page's own scripts and console report as the page loads at `url`. */
export async function runPageCode(
  browser: Browser,
  url: string,
): Promise<readonly RawFinding[]> {
  const server = (await import(SERVER_PAGE_CODE)) as ServerPageCode;
  return Effect.runPromise(
    server.runPageCode(browser, url).pipe(Effect.provide(NodeServices.layer)),
  );
}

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
