/** Leaf's render gate, as `leaf page check --render` runs it, and what these specs
 *  share of tables and scrollbars. */
import path from "node:path";
import { NodeServices } from "@effect/platform-node";
import { Effect } from "effect";
import { type Browser, expect, type Frame, type Page } from "playwright/test";
import type { LeafHost } from "../../harness/leaf-host.ts";
import type { HostOutputReading } from "../../leaf-host/messages.ts";
import {
  addTestWidgetPackage,
  leafPage,
  type ServeFixture,
} from "../../harness/serve.ts";
import type { IsolatedSession } from "../../harness/session.ts";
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
  readonly leafHost?: LeafHost;
}

// The server compiles without the DOM's types, so its own types don't load here.
const SERVER_FINDINGS: string = "../../../../server/render/findings.ts";
const SERVER_FORMAT_FINDING: string = "../../../../server/render/format-finding.ts";
const SERVER_VERSION: string = "../../../../server/render/version.ts";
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
      readonly desktop?:
        | { readonly width: number; readonly height: number }
        | undefined;
      readonly servedTimeoutMs?: number | undefined;
      readonly pageCode?: RawFinding[] | undefined;
    },
  ): Effect.Effect<
    {
      readonly findings: readonly RawFinding[];
      readonly complete: boolean;
      readonly visuals: Readonly<Record<string, DrawnVisualEntry>>;
      readonly outputs: readonly HostOutputReading[];
    },
    never,
    NodeServices.NodeServices
  >;
  renderPage(
    browser: Browser,
    url: string,
    options: {
      readonly pageCode: RawFinding[];
      readonly codeOnly: () => Effect.Effect<void>;
    },
  ): Effect.Effect<
    { readonly findings: readonly RawFinding[] },
    unknown,
    NodeServices.NodeServices
  >;
}

interface NotReadyError {
  readonly _tag: string;
  readonly stage: string;
  readonly message: string;
}

interface ServerProbes {
  waitUntilReady(
    target: Page | Frame,
    state?: { readonly reading: string; readonly taken: number } | null,
    options?: {
      readonly timeoutMs?: number;
      readonly fixedServer?: boolean;
    },
  ): Effect.Effect<void, NotReadyError, NodeServices.NodeServices>;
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

/** Every finding of the render gate (including page-code reports) on the page at `url`,
 *  using the test worker's browser in-process, and whether the gate read the whole page. */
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
  const pageCode: RawFinding[] = [];
  const reading = await Effect.runPromise(
    server
      .renderRevision(browser, url, {
        desktop: options.desktop,
        servedTimeoutMs: options.servedTimeoutMs,
        pageCode,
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
  const findings = await worded([...pageCode, ...reading.findings, ...outputRaw]);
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
  options?: { readonly timeoutMs?: number },
): Promise<void> {
  const probes = (await import(SERVER_PROBES)) as ServerProbes;
  await Effect.runPromise(
    probes
      .waitUntilReady(target, undefined, options)
      .pipe(Effect.provide(NodeServices.layer)),
  );
}

/** Expect `server/render/probes.ts:waitUntilReady` to fail with a `PageNotReadyError`
 *  and return its stage and diagnostic message. */
export async function expectNotReady(
  target: Page | Frame,
  timeoutMs: number,
): Promise<NotReadyError> {
  const probes = (await import(SERVER_PROBES)) as ServerProbes;
  return Effect.runPromise(
    probes
      .waitUntilReady(target, undefined, { timeoutMs })
      .pipe(Effect.flip, Effect.provide(NodeServices.layer)),
  );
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

/** What the page's own scripts and console report as the page loads at `url`. */
export async function runPageCode(
  browser: Browser,
  url: string,
): Promise<readonly RawFinding[]> {
  const server = (await import(SERVER_VERSION)) as ServerVersion;
  const pageCode: RawFinding[] = [];
  await Effect.runPromise(
    server
      .renderPage(browser, url, { pageCode, codeOnly: () => Effect.void })
      .pipe(Effect.provide(NodeServices.layer)),
  );
  return pageCode;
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
