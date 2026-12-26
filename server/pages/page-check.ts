/**
 * Browser-backed `page check [--render]`, isolated `HandoverRunnerLiveLayer`
 * (delegating to `leaf page _read`), `InProcessHandoverRunnerLayer`, and
 * `package check --render` wired onto `server/render/` and Wave 3's ephemeral
 * loopback `PageServer`.
 */
import {
  Bytes,
  Config,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Result,
  Schema,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { revisionAdvice } from "../agents/advice";
import { SCRUBBED_IDENTITY_OVERLAY } from "../agents/harnesses/index";
import { Inference } from "../agents/inference/index";
import { Presence } from "../agents/presence";
import { leafServerSpawnSpec } from "../platform/detached";
import { FileLock } from "../platform/file-lock";
import { launchBrowser } from "../platform/playwright";
import {
  RefusedError,
  type SourceFinding,
  SourceFindingSchema,
  type StructuredFinding,
  errorMessage,
} from "../platform/refusals";
import { prospectiveActivation } from "../records/activation";
import { readEvents } from "../records/events";
import { readReader } from "../records/reader";
import { type DrawnVisual, writeRenderReading } from "../records/render-reading";
import { checkSource } from "../records/source-checks";
import { buildThreads } from "../records/threads";
import { withPageTransaction } from "../records/transaction";
import { liveOtherPageOrigins, runBrowserPageCheck } from "../render/check";
import { dedupeFindings, makeFinding, type RenderFinding } from "../render/findings";
import {
  formatRenderFinding,
  formatScreensJson,
  normalizeDrawnVisuals,
  renderFindingToJson,
  renderFindingToSource,
  undrawnThreadFindings,
} from "../render/format-finding";
import { outputFindings } from "../render/output-findings";
import { RENDER_VIEWPORT, type Viewport } from "../render/probes";
import { runWidgetQuality } from "../render/widget-quality";
import { DRAFTS_RECORD } from "../serving/drafts";
import { startPageServer } from "../serving/page-server";
import { ServingRuntime } from "../serving/runtime";
import { PageServices } from "../serving/service-record";
import {
  HandoverRunner,
  type HandoverRunnerService,
  WakeNotifier,
} from "../serving/services";
import {
  type ComposedRegistry,
  isElementName,
  parseRegistryDeclarations,
  type RegistryObject,
} from "../source/registry";
import { parseSourceDocument, type SourceDocument } from "../source/html";
import {
  orLayerUnavailable,
  readLayerPackages,
  readLayerRecord,
  readPageCandidate,
} from "../source/layer";
import {
  checkLayer,
  checkPackageLayer,
  composeLayerFiles,
  readPackageBytes,
  readPublicModules,
} from "../source/layer-sheets";
import {
  captureCandidateArtifact,
  latestRevision,
  RevisionCache,
} from "../source/revisions";
import { MEDIA_DIR, SERVED_MEDIA_RE } from "../source/urls";
import { canonicalPath, expandHome, pluginRoot, statIfExists } from "../storage/files";
import { StateHome } from "../storage/state-home";
import {
  cmdLintPagePackages,
  cmdPackageCheck,
  type PackageCheckResult,
} from "./packages";
import { type CapturedPageSnapshot, capturePageSnapshot } from "./snapshot";
import { cmdInit, refuseAsInit } from "./vendoring";

const PIN_VARIABLE = "LEAF_RENDER_VIEWPORT";

interface DesktopReading {
  readonly width: number;
  readonly height: number;
  readonly from: string;
}

const isPinnedViewport: Effect.Effect<boolean> = Config.option(
  Config.String(PIN_VARIABLE),
).pipe(
  Effect.orElseSucceed(() => Option.none<string>()),
  Effect.map((opt) => Option.isSome(opt) && opt.value === "fixed"),
);

export const desktopViewport = Effect.fn("pageCheck.desktopViewport")(function* (
  pageDir: string,
): Effect.fn.Return<
  DesktopReading,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  if (yield* isPinnedViewport) {
    return {
      width: RENDER_VIEWPORT.width,
      height: RENDER_VIEWPORT.height,
      from: `fixed, pinned by ${PIN_VARIABLE}`,
    };
  }
  const reader = yield* readReader(pageDir);
  if (reader === null) {
    return {
      width: RENDER_VIEWPORT.width,
      height: RENDER_VIEWPORT.height,
      from:
        "fixed, since no browser has shown the page yet; once the user" +
        " opens it, the check reads their window",
    };
  }
  return {
    width: Math.round(reader.viewport.width),
    height: Math.round(reader.viewport.height),
    from: "the user's window",
  };
});

export const userEngine = Effect.fn("pageCheck.userEngine")(function* (
  pageDir: string,
): Effect.fn.Return<
  "chromium" | "firefox",
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  if (yield* isPinnedViewport) return "chromium";
  const reader = yield* readReader(pageDir);
  if (reader === null) return "chromium";
  return reader.user_agent.includes("Gecko/") && reader.user_agent.includes("Firefox/")
    ? "firefox"
    : "chromium";
});

const userScheme = Effect.fn("pageCheck.userScheme")(function* (
  pageDir: string,
): Effect.fn.Return<
  "light" | "dark",
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  if (yield* isPinnedViewport) return "light";
  const reader = yield* readReader(pageDir);
  return reader === null ? "light" : reader.color_scheme;
});

const otherVersionDrafts = Effect.fn("pageCheck.otherVersionDrafts")(function* (
  pageDir: string,
): Effect.fn.Return<
  ReadonlyArray<SourceFinding>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const others = yield* DRAFTS_RECORD.others(pathService.join(pageDir, "drafts.json"));
  return others.map((file) => ({
    code: "other-version-drafts",
    severity: "advice" as const,
    values: { page: pageDir, file },
    text:
      `${pageDir} keeps unsent drafts another Leaf version wrote, in ${file},` +
      " which this Leaf doesn't read: tell the user where they are rather than" +
      " reading them, and remove the file when they say",
  }));
});

export const PageCheckCommandResultSchema = Schema.Struct({
  status: Schema.Int.annotateKey({
    description: "0 when valid, 1 when refused or failed by an error finding.",
  }),
  findings: Schema.Array(SourceFindingSchema).annotateKey({
    description: "Error and advice findings from static and browser checks.",
  }),
  browser: Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown)).annotateKey({
    description:
      "Browser check summary (`asked`, `ran`, `browser`, `desktop`, and optional `screens`), or null when source checks prevented drawing.",
  }),
});
type PageCheckCommandResult = typeof PageCheckCommandResultSchema.Type;

interface BrowserRunSummary {
  readonly gates: ReadonlyArray<string>;
  readonly desktop: DesktopReading;
  readonly browser: string | null;
  readonly pageCode: ReadonlyArray<RenderFinding>;
  readonly render: {
    readonly findings: ReadonlyArray<RenderFinding>;
    readonly complete: boolean;
    readonly visuals: Record<string, DrawnVisual>;
  } | null;
  readonly screens: {
    readonly directory: string;
    readonly files: ReadonlyArray<readonly [string, string]>;
  } | null;
}

const summarizeBrowserCheck = (
  run: BrowserRunSummary,
  pathService: Path.Path,
): {
  readonly status: number;
  readonly formatted: ReadonlyArray<ReturnType<typeof formatRenderFinding>>;
  readonly unread: boolean;
  readonly json: Record<string, unknown>;
} => {
  const combinedRaw = dedupeFindings([
    ...run.pageCode,
    ...(run.render?.findings ?? []),
  ]);
  const formatted = combinedRaw.map(formatRenderFinding);
  const pageCodeFormatted = run.pageCode.map(formatRenderFinding);
  const renderFormatted = run.render?.findings.map(formatRenderFinding);
  const ran: Array<string> = [];
  if (!pageCodeFormatted.some((f) => f.unread)) {
    ran.push("page code");
  }
  if (renderFormatted !== undefined && !renderFormatted.some((f) => f.unread)) {
    ran.push("render check");
  }
  const json: Record<string, unknown> = {
    asked: [...run.gates],
    ran,
    browser: run.browser,
    desktop: {
      width: run.desktop.width,
      height: run.desktop.height,
      from: run.desktop.from,
    },
  };
  if (run.screens !== null) {
    const next = run.gates.includes("render check")
      ? 'before handover, follow page-checkpoints.md, "Pre-handover review"'
      : "look at it as the page's reader would before you serve the page";
    json["screens"] = formatScreensJson(run.screens, pathService, next);
  }
  return {
    status: formatted.some((f) => f.refuses) ? 1 : 0,
    formatted,
    unread: formatted.some((f) => f.unread),
    json,
  };
};

export const runInProcessBrowserCheck = Effect.fn("pageCheck.runInProcessBrowserCheck")(
  function* (
    pageDir: string,
    snapshot: CapturedPageSnapshot,
    options: { readonly render: boolean; readonly screens: boolean },
  ) {
    const gates = options.render ? ["page code", "render check"] : ["page code"];
    const desktop = yield* desktopViewport(pageDir);
    const engine = yield* userEngine(pageDir);
    const scheme = yield* userScheme(pageDir);
    const desktopVp: Viewport = { width: desktop.width, height: desktop.height };

    return yield* Effect.scoped(
      Effect.gen(function* () {
        const preview = yield* startPageServer({
          mode: "preview",
          snapshot: snapshot.sourceInput,
          host: "127.0.0.1",
          port: 0,
        });
        const [launched, liveOrigins] = yield* Effect.all(
          [launchBrowser({ engine }).pipe(Effect.result), liveOtherPageOrigins()],
          { concurrency: "unbounded" },
        );
        if (launched._tag === "Failure") {
          const missed = [
            makeFinding("no-browser", {
              values: { error: launched.failure.message },
            }),
          ];
          return {
            gates,
            desktop,
            browser: null,
            pageCode: missed,
            render: options.render
              ? { findings: missed, complete: false, visuals: {} }
              : null,
            screens: null,
          } satisfies BrowserRunSummary;
        }
        const { browser, name } = launched.success;
        const raw = yield* runBrowserPageCheck(
          browser,
          name,
          {
            mode: "page",
            url: preview.url,
            pageDir,
            render: options.render,
            screens: options.screens,
            desktop: desktopVp,
            scheme,
          },
          liveOrigins,
        );
        const render =
          raw.render === null
            ? null
            : {
                findings: dedupeFindings([
                  ...raw.render.findings,
                  ...outputFindings(raw.render.outputs, snapshot.candidate.registry),
                ]),
                complete: raw.render.complete,
                visuals: normalizeDrawnVisuals(raw.render.visuals),
              };
        return {
          gates,
          desktop,
          browser: raw.browser,
          pageCode: raw.page_code,
          render,
          screens: raw.screens,
        } satisfies BrowserRunSummary;
      }),
    );
  },
);

interface PageCheckOutcome {
  readonly report: PageCheckCommandResult;
  readonly read: {
    readonly digest: string;
    readonly dataVersion: string;
    readonly unread: boolean;
    readonly findings: ReadonlyArray<Record<string, unknown>>;
    readonly findingCodes: ReadonlyArray<string>;
    readonly visuals: Record<string, DrawnVisual>;
  } | null;
}

const toSourceFinding = (f: SourceFinding | StructuredFinding): SourceFinding => ({
  code: f.code,
  severity: f.severity,
  ...(f.at !== undefined && f.at.length > 0 ? { at: f.at } : {}),
  ...("widths" in f && f.widths !== undefined ? { widths: f.widths } : {}),
  ...(f.samples !== undefined && f.samples.length > 0 ? { samples: f.samples } : {}),
  values: f.values,
  text: f.text,
});

const shortCircuitFromRefusal = (err: RefusedError): PageCheckCommandResult => {
  const findings = (err.findings ?? []).map(toSourceFinding);
  return {
    status: 1,
    findings:
      findings.length > 0
        ? findings
        : [
            {
              code: "layer-unavailable",
              severity: "error",
              values: {},
              text: err.reason,
            },
          ],
    browser: null,
  };
};

/**
 * Run static source checks plus in-process Playwright browser checks on `pageDir`.
 */
const checkPage = Effect.fn("pageCheck.checkPage")(function* (
  pageDir: string,
  options: { readonly render: boolean; readonly screens: boolean },
) {
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const canonicalDir = yield* canonicalPath(pageDir);

  const prepared = yield* fileLock.withLock(
    canonicalDir,
    () =>
      Effect.gen(function* () {
        const layerRec = yield* readLayerRecord(canonicalDir).pipe(
          refuseAsInit(canonicalDir),
          Effect.result,
        );
        if (layerRec._tag === "Failure") {
          return {
            shortCircuit:
              layerRec.failure._tag === "RefusedError"
                ? shortCircuitFromRefusal(layerRec.failure)
                : ({
                    status: 1,
                    findings: [
                      {
                        code: "layer-unavailable",
                        severity: "error",
                        values: {},
                        text: errorMessage(layerRec.failure),
                      },
                    ],
                    browser: null,
                  } satisfies PageCheckCommandResult),
          } as const;
        }
        if (layerRec.success !== null) {
          const pkgCheck = yield* readLayerPackages(
            layerRec.success,
            canonicalDir,
          ).pipe(
            Effect.flatMap((packages) =>
              checkLayer(packages, []).pipe(orLayerUnavailable),
            ),
            Effect.result,
          );
          if (pkgCheck._tag === "Failure") {
            return {
              shortCircuit:
                pkgCheck.failure._tag === "RefusedError"
                  ? shortCircuitFromRefusal(pkgCheck.failure)
                  : ({
                      status: 1,
                      findings: [
                        {
                          code: "layer-unavailable",
                          severity: "error",
                          values: {},
                          text: errorMessage(pkgCheck.failure),
                        },
                      ],
                      browser: null,
                    } satisfies PageCheckCommandResult),
            } as const;
          }
        }

        const events = yield* readEvents(canonicalDir);
        const result = yield* checkSource(canonicalDir, events);
        const linted =
          result.registry !== null
            ? (yield* cmdLintPagePackages(canonicalDir)).findings
            : [];
        const otherDrafts = yield* otherVersionDrafts(canonicalDir);
        const activation = yield* prospectiveActivation(
          canonicalDir,
          events,
          result,
        ).pipe(Effect.orElseSucceed(() => null));
        const advice = yield* revisionAdvice(canonicalDir, result, {
          events,
          activation,
          after: (latestRevision(events) ?? 0) - 1,
        });
        const staticFindings: Array<SourceFinding> = [
          ...result.errors.map(toSourceFinding),
          ...advice.map(toSourceFinding),
          ...linted,
          ...otherDrafts,
        ];

        const { body } = result.reading.document.authoring.wrapperTags;
        const undrawable = result.errors.some(
          ({ code }) =>
            code === "head-count" || (code === "body-count" && body === undefined),
        );
        if (
          result.artifact === null ||
          undrawable ||
          (result.errors.length > 0 && !options.screens)
        ) {
          return {
            shortCircuit: {
              status: 1,
              findings: staticFindings,
              browser: null,
            } satisfies PageCheckCommandResult,
          } as const;
        }

        const log = activation !== null ? [...events, activation] : events;
        const snapshot = yield* capturePageSnapshot(
          canonicalDir,
          result.reading.document,
          result.revision.candidate,
          {
            url: "/",
            artifact: result.artifact,
            log,
          },
        );
        return {
          shortCircuit: null,
          events,
          result,
          staticFindings,
          snapshot,
        } as const;
      }),
    { directory: true },
  );

  if (prepared.shortCircuit !== null) {
    return { report: prepared.shortCircuit, read: null } satisfies PageCheckOutcome;
  }

  const { events, result, snapshot, staticFindings } = prepared;
  let browserRun: BrowserRunSummary = yield* runInProcessBrowserCheck(
    canonicalDir,
    snapshot,
    options,
  );

  const readThrough = browserRun.render !== null && browserRun.render.complete;
  if (result.errors.length > 0 && browserRun.screens === null && !readThrough) {
    return {
      report: { status: 1, findings: staticFindings, browser: null },
      read: null,
    } satisfies PageCheckOutcome;
  }

  if (browserRun.render !== null && Object.keys(browserRun.render.visuals).length > 0) {
    const threads = [...buildThreads(events, new Map()).values()];
    const undrawn = undrawnThreadFindings(threads, browserRun.render.visuals);
    if (undrawn.length > 0) {
      browserRun = {
        ...browserRun,
        render: {
          ...browserRun.render,
          findings: dedupeFindings([...browserRun.render.findings, ...undrawn]),
        },
      };
    }
  }

  const summary = summarizeBrowserCheck(browserRun, pathService);
  const browserFindingEntries = summary.formatted.map(renderFindingToJson);
  const status = result.errors.length > 0 ? 1 : summary.status;
  const report: PageCheckCommandResult = {
    status,
    findings: [...staticFindings, ...summary.formatted.map(renderFindingToSource)],
    browser: summary.json,
  };

  const read =
    options.render && result.errors.length === 0 && result.artifact !== null
      ? {
          digest: result.artifact.digest,
          dataVersion: snapshot.sourceInput.data.version,
          unread: summary.unread,
          findings: browserFindingEntries,
          findingCodes: summary.formatted.map((f) => f.code),
          visuals: browserRun.render?.visuals ?? {},
        }
      : null;

  return { report, read } satisfies PageCheckOutcome;
});

/**
 * `leaf page check PAGE [--render]`: runs static + browser checks and remembers
 * completed `--render` readings for `page state` and the server's handover pass.
 */
export const cmdPageCheck = Effect.fn("pageCheck.cmdPageCheck")(function* (
  pageDir: string,
  options?: { readonly render?: boolean | undefined },
) {
  const canonicalDir = yield* canonicalPath(pageDir);
  const render = options?.render === true;
  const { report, read } = yield* checkPage(canonicalDir, { render, screens: true });
  if (read !== null && !read.unread) {
    yield* withPageTransaction(canonicalDir, {}, () =>
      writeRenderReading(
        canonicalDir,
        read.digest,
        read.dataVersion,
        read.findings,
        read.visuals,
      ),
    );
  }
  return report;
});

export const READ_DEADLINE_SECONDS = 1800;

/**
 * Map a child `leaf page _read` process exit status to a `HandoverRunOutcome`.
 * Exit 0 means the child already recorded findings + observation (`delegated`);
 * exit 142 (`128 + SIGALRM`) or `SIGALRM` means the page overran its deadline.
 */
export const handoverOutcomeFromExitStatus = (
  status: ChildProcessSpawner.ExitStatus,
  deadlineSeconds = READ_DEADLINE_SECONDS,
) => {
  if (status._tag === "Exited" && Number(status.code) === 0) {
    return {
      outcome: "delegated" as const,
      dataVersion: null,
      findings: [],
      visuals: {},
      findingCodes: [],
    };
  }
  const timedOut =
    (status._tag === "Exited" && Number(status.code) === 142) ||
    (status._tag === "Signaled" && status.signal === "SIGALRM");
  if (timedOut) {
    const overran = renderFindingToJson(
      formatRenderFinding(
        makeFinding("reading-overran", { values: { seconds: deadlineSeconds } }),
      ),
    );
    return {
      outcome: "timed-out" as const,
      dataVersion: null,
      findings: [overran],
      visuals: {},
      findingCodes: ["reading-overran"],
    };
  }
  return {
    outcome: "failed" as const,
    dataVersion: null,
    findings: [],
    visuals: {},
    findingCodes: [],
  };
};

/**
 * In-process `HandoverRunner` layer executing Playwright render passes via
 * `checkPage(pageDir, { render: true, screens: false })`, used inside the
 * low-priority `leaf page _read` child process.
 */
export const InProcessHandoverRunnerLayer = Layer.effect(
  HandoverRunner,
  Effect.gen(function* () {
    const deps = yield* Effect.context<
      | FileSystem.FileSystem
      | Path.Path
      | FileLock
      | StateHome
      | PageServices
      | ServingRuntime
      | RevisionCache
      | Presence
      | Inference
      | WakeNotifier
    >();
    const provideDeps = Effect.provideContext(deps);

    const service: HandoverRunnerService = {
      runRenderPass: (pageDir, _digest) =>
        checkPage(pageDir, { render: true, screens: false }).pipe(
          Effect.map(({ report, read }) => {
            if (read === null) {
              return {
                outcome: "source-refused" as const,
                dataVersion: null,
                findings: [],
                visuals: {},
                findingCodes: report.findings.map((f) => f.code),
              };
            }
            if (read.unread) {
              return {
                outcome: "unread" as const,
                dataVersion: read.dataVersion,
                findings: [],
                visuals: {},
                findingCodes: read.findingCodes,
              };
            }
            return {
              outcome: "read" as const,
              dataVersion: read.dataVersion,
              findings: read.findings,
              visuals: read.visuals,
              findingCodes: read.findingCodes,
            };
          }),
          Effect.orElseSucceed(() => ({
            outcome: "failed" as const,
            dataVersion: null,
            findings: [],
            visuals: {},
            findingCodes: [],
          })),
          provideDeps,
        ),
    };

    return HandoverRunner.of(service);
  }),
);

/**
 * Isolated `HandoverRunner` layer for live HTTP page servers: delegates each
 * handover render check to a low-priority `leaf page _read` child process so
 * browser work never shares the server's event loop, cancels cleanly with the
 * server scope, and maps deadline overrun (exit 142) to `reading-overran`.
 */
export const HandoverRunnerLiveLayer = Layer.effect(
  HandoverRunner,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const service: HandoverRunnerService = {
      runRenderPass: (pageDir, _digest) =>
        Effect.scoped(
          Effect.gen(function* () {
            const rootDir = yield* pluginRoot();
            const spec = leafServerSpawnSpec(rootDir, pathService, [
              "page",
              "_read",
              pageDir,
            ]);
            const child = yield* spawner.spawn(
              ChildProcess.make(spec.command, spec.args, {
                cwd: pageDir,
                env: SCRUBBED_IDENTITY_OVERLAY,
                extendEnv: true,
                stdin: "ignore",
                stdout: "ignore",
                stderr: "inherit",
                forceKillAfter: Duration.seconds(5),
              }),
            );
            const status = yield* child.exitStatus;
            return handoverOutcomeFromExitStatus(status);
          }),
        ).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
          Effect.orElseSucceed(() => ({
            outcome: "failed" as const,
            dataVersion: null,
            findings: [],
            visuals: {},
            findingCodes: [],
          })),
        ),
    };

    return HandoverRunner.of(service);
  }),
);

const EXAMPLE_WRAPPERS: ReadonlyArray<
  readonly [layout: string, opening: string, closing: string]
> = [
  ["column", "<main class='layout-column'>", "</main>"],
  [
    "workspace",
    "<main class='layout-workspace'><lf-pane id='worked-examples' label='Worked examples'><div>",
    "</div></lf-pane></main>",
  ],
];

const pngChunk = (kind: string, data: Uint8Array): Uint8Array => {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = kind.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(
    8 + data.length,
    Bun.hash.crc32(out.subarray(4, 8 + data.length)),
    false,
  );
  return out;
};

const blankStandInImage = (suffix: string): Uint8Array => {
  const width = 1200;
  const height = 750;
  if (suffix === ".svg") {
    return new TextEncoder().encode(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`,
    );
  }
  const raw = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width + 1);
    raw[rowStart] = 0;
    raw.fill(0xdd, rowStart + 1, rowStart + 1 + width);
  }
  const deflated = Bun.deflateSync(raw);
  const zlibData = new Uint8Array(2 + deflated.length + 4);
  zlibData[0] = 0x78;
  zlibData[1] = 0x9c;
  zlibData.set(deflated, 2);
  new DataView(zlibData.buffer).setUint32(
    2 + deflated.length,
    Bun.hash.adler32(raw),
    false,
  );

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grayscale
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Bytes.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlibData),
    pngChunk("IEND", new Uint8Array(0)),
  ]);
};

const buildExamplePages = (
  registry: RegistryObject,
  tags: ReadonlyArray<string>,
): ReadonlyArray<readonly [layout: string, document: SourceDocument]> => {
  const groups: Array<Array<string>> = [];
  let usedIds = new Set<string>();
  for (const tag of tags) {
    const entry = registry[tag];
    const example =
      Predicate.isObject(entry) && Predicate.isString(entry["example"])
        ? entry["example"]
        : undefined;
    if (example === undefined) continue;
    const ownIds = parseSourceDocument(example, { fragment: true }).ids;
    let collides = false;
    for (const id of ownIds) {
      if (usedIds.has(id)) {
        collides = true;
        break;
      }
    }
    if (groups.length === 0 || collides) {
      groups.push([]);
      usedIds = new Set();
    }
    groups[groups.length - 1]!.push(example);
    for (const id of ownIds) usedIds.add(id);
  }
  const pages: Array<readonly [string, SourceDocument]> = [];
  for (const examples of groups) {
    for (const [layout, opening, closing] of EXAMPLE_WRAPPERS) {
      const html =
        "<!doctype html>\n<html lang='en'>\n<head><title>Worked examples</title>" +
        `</head>\n<body>\n${opening}\n${examples.join("\n")}\n${closing}\n</body>\n</html>\n`;
      pages.push([layout, parseSourceDocument(html)] as const);
    }
  }
  return pages;
};

/**
 * `leaf package check PACKAGE --render`: runs static checks, then serves worked
 * examples in-process over ephemeral preview `PageServer`s and runs Playwright
 * widget quality checks.
 */
export const cmdPackageCheckRender = Effect.fn("pageCheck.cmdPackageCheckRender")(
  function* (rawPath: string) {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const staticReport = yield* cmdPackageCheck(rawPath);
    if (staticReport.status !== 0) return staticReport;

    const root = yield* canonicalPath(expandHome(rawPath, pathService));
    if ((yield* statIfExists(root))?.type !== "Directory") return staticReport;

    const pkg = yield* readPackageBytes(root).pipe(
      Effect.catchTag("RefusedError", () => Effect.undefined),
    );
    if (pkg === undefined) return staticReport;
    const composed = yield* checkPackageLayer(pkg).pipe(
      Effect.catchTag("RefusedError", () => Effect.undefined),
    );
    if (composed === undefined) return staticReport;

    const rawReg = pkg.bytes.get("registry.json");
    const parsedDecls =
      rawReg !== undefined
        ? parseRegistryDeclarations(
            new TextDecoder().decode(rawReg),
            pathService.join(root, "registry.json"),
          )
        : Result.succeed<RegistryObject>({});
    const ownTags = Result.isSuccess(parsedDecls)
      ? Object.keys(parsedDecls.success).filter((k) => isElementName(k))
      : [];
    const pages = buildExamplePages(composed.registry, ownTags);
    const shown = new Set<string>();
    for (const [, doc] of pages) {
      for (const el of doc.lfElements) shown.add(el.tag);
    }
    const missing = ownTags.filter((tag) => !shown.has(tag));

    return yield* Effect.scoped(
      Effect.gen(function* () {
        const served: Array<{
          readonly layout: string;
          readonly url: string;
          readonly registry: ComposedRegistry;
        }> = [];

        const serveResult = yield* Effect.gen(function* () {
          if (pages.length === 0) return;
          const tmpPage = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-widgets-",
          });
          yield* cmdInit(tmpPage, {
            selected: [`./${pathService.relative(process.cwd(), root)}`],
          });
          const candidate = yield* readPageCandidate(tmpPage);
          if (candidate === null) {
            return yield* new RefusedError({
              reason: `could not read throwaway layer in ${tmpPage}`,
            });
          }
          const [layerFiles, publicModules] = yield* Effect.all(
            [composeLayerFiles(candidate.packages), readPublicModules()],
            { concurrency: "unbounded" },
          );
          yield* fs.makeDirectory(pathService.join(tmpPage, MEDIA_DIR), {
            recursive: true,
          });
          for (const [layout, doc] of pages) {
            for (const ref of [...doc.authoring.mediaRefs].sort()) {
              if (!SERVED_MEDIA_RE.test(ref)) {
                return yield* new RefusedError({
                  reason: `${ref} isn't a media name a page serves`,
                });
              }
              const target = pathService.join(tmpPage, ref.slice(1));
              yield* fs.makeDirectory(pathService.dirname(target), {
                recursive: true,
              });
              yield* fs.writeFile(
                target,
                blankStandInImage(pathService.extname(target)),
              );
            }
            const artifact = yield* captureCandidateArtifact(
              tmpPage,
              doc,
              candidate.registry,
              layerFiles,
              publicModules,
            );
            const snapshot = yield* capturePageSnapshot(tmpPage, doc, 1, {
              url: "/",
              artifact,
            });
            const preview = yield* startPageServer({
              mode: "preview",
              snapshot: snapshot.sourceInput,
              host: "127.0.0.1",
              port: 0,
            });
            served.push({
              layout,
              url: preview.url,
              registry: snapshot.candidate.registry,
            });
          }
        }).pipe(Effect.result);

        if (serveResult._tag === "Failure") {
          const errMsg =
            serveResult.failure instanceof RefusedError
              ? serveResult.failure.reason
              : String(serveResult.failure);
          const unreadable = formatRenderFinding(
            makeFinding("unreadable-examples", { values: { error: errMsg } }),
          );
          return {
            status: 1,
            findings: [...staticReport.findings, renderFindingToSource(unreadable)],
            browser: {
              asked: ["widget quality"],
              ran: ["widget quality"],
              browser: null,
            },
          } satisfies PackageCheckResult;
        }

        const [launched, liveOrigins] = yield* Effect.all(
          [
            launchBrowser({ engine: "chromium" }).pipe(Effect.result),
            liveOtherPageOrigins(),
          ],
          { concurrency: "unbounded" },
        );

        if (launched._tag === "Failure") {
          const noBrowser = formatRenderFinding(
            makeFinding("no-browser", {
              values: { error: launched.failure.message },
            }),
          );
          return {
            status: 0,
            findings: [...staticReport.findings, renderFindingToSource(noBrowser)],
            browser: {
              asked: ["widget quality"],
              ran: [],
              browser: null,
            },
          } satisfies PackageCheckResult;
        }

        const { browser, name } = launched.success;
        const quality = yield* runWidgetQuality(browser, {
          packageRoot: root,
          tags: ownTags,
          missingExampleTags: missing,
          examples: served.map(({ layout, url }) => ({ layout, url })),
          liveOrigins,
          saveScreens: true,
        });

        const allRaw: Array<RenderFinding> = [...quality.findings];
        for (const entry of quality.exampleOutputs) {
          const item = served[entry.index];
          if (item !== undefined) {
            allRaw.push(...outputFindings(entry.readings, item.registry));
          }
        }
        const formatted = dedupeFindings(allRaw).map(formatRenderFinding);
        const unread = formatted.some((f) => f.unread);
        const browserJson: Record<string, unknown> = {
          asked: ["widget quality"],
          ran: unread ? [] : ["widget quality"],
          browser: name,
        };
        if (quality.screens !== undefined) {
          browserJson["screens"] = formatScreensJson(
            {
              directory: quality.screens.directory,
              files: quality.screens.files.map((f) => [f.file, f.label] as const),
            },
            pathService,
          );
        }

        return {
          status: formatted.some((f) => f.refuses) ? 1 : 0,
          findings: [...staticReport.findings, ...formatted.map(renderFindingToSource)],
          browser: browserJson,
        } satisfies PackageCheckResult;
      }),
    );
  },
);
