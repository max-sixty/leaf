/**
 * Browser-backed `page check [--render]`, the handoff render pass (`page _read`), and
 * `package check --render` wired onto `server/render/` and Wave 3's progress
 * loopback `PageServer`.
 */
import {
  Duration,
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Result,
  Schema,
} from "effect";
import { revisionWarnings, stoppedActions } from "../agents/warnings";
import { collectFindings } from "../platform/command-result";
import { launchBrowser } from "../platform/playwright";
import {
  RefusedError,
  type SourceFinding,
  SourceFindingSchema,
  elementAt,
  errorMessage,
  findingToJson,
  localNowIso,
  toSourceFinding,
} from "../platform/refusals";
import { readEnv, shellJoin } from "../platform/util";
import { prospectiveActivation } from "../records/activation";
import { readEvents } from "../records/events";
import { pageReading } from "../records/projection";
import { readReader } from "../records/reader";
import { type DrawnVisual, writeRenderReading } from "../records/render-reading";
import { makeCheckFinding } from "../records/findings";
import { checkSource } from "../records/source-checks";
import { buildThreads } from "../records/threads";
import { withPageTransaction } from "../records/transaction";
import { liveOtherPageOrigins, runBrowserPageCheck } from "../render/check";
import { dedupeFindings, makeFinding, type RenderFinding } from "../render/findings";
import { formatRenderFinding, threadPartFindings } from "../render/format-finding";
import { outputFindings } from "../render/output-findings";
import { RENDER_VIEWPORT, type Viewport } from "../render/probes";
import { formatScreensJson, type SavedScreens } from "../render/screens";
import { runWidgetQuality } from "../render/widget-quality";
import { DRAFTS_RECORD } from "../records/drafts-record";
import { type RenderPass, readAndTell } from "../serving/handoff";
import { startPageServer } from "../serving/page-server";
import {
  type ComposedRegistry,
  elementDeclaration,
  isElementName,
  parseRegistryDeclarations,
  type RegistryObject,
} from "../source/registry";
import { NOT_TEXT, grantedFiles, namedBindings } from "../source/file-bindings";
import {
  dataBindings,
  type DataSourceEntry,
  dataVersion,
  resourceUrls,
  valueRevision,
} from "../source/data";
import { dataContractsOf } from "../source/registry-types";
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
  readPackageBytes,
} from "../source/layer-sheets";
import { captureCandidateArtifact } from "../source/revisions";
import { MEDIA_DIR, SERVED_MEDIA_RE } from "../source/urls";
import { DRAFTS_FILE, canonicalPath, expandHome, statIfExists } from "../storage/files";
import {
  lintPagePackages,
  cmdPackageCheck,
  TYPE_FINDINGS,
  type PackageCheckResult,
} from "./packages";
import { type CapturedPageSnapshot, capturePageSnapshot } from "./snapshot";
import { cmdInit, refuseAsInit } from "./vendoring";

/** `fixed` holds a render check to its own desktop window, whatever the user's is. */
export const RENDER_VIEWPORT_VAR = "LEAF_RENDER_VIEWPORT";

interface DesktopReading {
  readonly width: number;
  readonly height: number;
  readonly from: string;
}

const isPinnedViewport: Effect.Effect<boolean, RefusedError> = readEnv(
  RENDER_VIEWPORT_VAR,
).pipe(
  Effect.flatMap((value) => {
    if (value === undefined) return Effect.succeed(false);
    if (value === "fixed") return Effect.succeed(true);
    return Effect.fail(
      new RefusedError({
        reason: `${RENDER_VIEWPORT_VAR} takes only 'fixed', not ${JSON.stringify(value)}`,
      }),
    );
  }),
);

export interface BrowserEnvironment {
  readonly desktop: DesktopReading;
  readonly engine: "chromium" | "firefox";
  readonly scheme: "light" | "dark";
}

export const readBrowserEnvironment = Effect.fn("pageCheck.readBrowserEnvironment")(
  function* (
    pageDir: string,
  ): Effect.fn.Return<
    BrowserEnvironment,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    if (yield* isPinnedViewport) {
      return {
        desktop: {
          width: RENDER_VIEWPORT.width,
          height: RENDER_VIEWPORT.height,
          from: `fixed, pinned by ${RENDER_VIEWPORT_VAR}`,
        },
        engine: "chromium",
        scheme: "light",
      };
    }
    const reader = yield* readReader(pageDir);
    if (reader === null) {
      return {
        desktop: {
          width: RENDER_VIEWPORT.width,
          height: RENDER_VIEWPORT.height,
          from:
            "fixed, since no browser has shown the page yet; once the user" +
            " opens it, the check reads their window",
        },
        engine: "chromium",
        scheme: "light",
      };
    }
    return {
      desktop: {
        width: Math.round(reader.viewport.width),
        height: Math.round(reader.viewport.height),
        from: "the user's window",
      },
      engine:
        reader.user_agent.includes("Gecko/") && reader.user_agent.includes("Firefox/")
          ? "firefox"
          : "chromium",
      scheme: reader.color_scheme,
    };
  },
);

const unreadableDrafts = Effect.fn("pageCheck.unreadableDrafts")(function* (
  pageDir: string,
): Effect.fn.Return<
  ReadonlyArray<SourceFinding>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const file = pathService.join(pageDir, DRAFTS_FILE);
  return yield* DRAFTS_RECORD.readStrict(file).pipe(
    Effect.as([] as ReadonlyArray<SourceFinding>),
    Effect.catchTag("RecordCorruptError", () =>
      Effect.succeed([
        {
          code: "unreadable-drafts",
          severity: "error" as const,
          values: { page: pageDir, file },
          text:
            `${pageDir} keeps unsent drafts in ${file} that this Leaf can't read:` +
            " tell the user where they are rather than reading them, and remove the file when they say",
        },
      ]),
    ),
  );
});

export const PageCheckCommandResultSchema = Schema.Struct({
  status: Schema.Int.annotateKey({
    description: "0 when valid, 1 when refused or failed by an error finding.",
  }),
  findings: Schema.Array(SourceFindingSchema).annotateKey({
    description: "Error and warning findings from static and browser checks.",
  }),
  browser: Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown)).annotateKey({
    description:
      "Browser check summary (`asked`, `ran`, `browser`, `desktop`, and optional `screenshots`), or null when source checks prevented drawing.",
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
    readonly visuals: Readonly<Record<string, DrawnVisual>>;
  } | null;
  readonly screens: SavedScreens | null;
}

export const summarizeBrowserCheck = (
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
      ? 'before handoff, follow page-checkpoints.md, "Pre-handoff review"'
      : "look at them as the page's reader would before you serve the page";
    json["screenshots"] = formatScreensJson(run.screens, pathService, next);
  }
  return {
    status: formatted.some((f) => f.refuses) ? 1 : 0,
    formatted,
    unread: formatted.some((f) => f.unread),
    json,
  };
};

interface BrowserCheckOptions {
  readonly render: boolean;
  readonly screens: boolean;
  /** When to give the browser up, `CHECK_LIMIT` by default. */
  readonly limit?: Duration.Duration | undefined;
}

/** Many times what a check of a large page takes, and longer than each wait in it. */
const CHECK_LIMIT = Duration.minutes(10);

/** The findings that say a limit ended the check. */
const CUT_SHORT: ReadonlySet<string> = new Set(["reading-overran", "slow-resize"]);

const overranFinding = (deadline: Duration.Input) =>
  makeFinding("reading-overran", {
    values: { seconds: Duration.toSeconds(deadline) },
  });

export const runInProcessBrowserCheck = Effect.fn("pageCheck.runInProcessBrowserCheck")(
  function* (
    pageDir: string,
    snapshot: CapturedPageSnapshot,
    options: BrowserCheckOptions,
  ) {
    const limit = options.limit ?? CHECK_LIMIT;
    const gates = options.render ? ["page code", "render check"] : ["page code"];
    const { desktop, engine, scheme } = yield* readBrowserEnvironment(pageDir);
    const desktopVp: Viewport = { width: desktop.width, height: desktop.height };

    return yield* Effect.scoped(
      Effect.gen(function* () {
        const preview = yield* startPageServer({
          snapshot: snapshot.source,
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
          {
            url: preview.url,
            pageDir,
            render: options.render,
            screens: options.screens,
            desktop: desktopVp,
            scheme,
          },
          liveOrigins,
        ).pipe(
          Effect.timeoutOrElse({
            duration: limit,
            orElse: () =>
              Effect.succeed({
                pageCode: [overranFinding(limit)],
                render: null,
                screens: null,
              }),
          }),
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
                visuals: raw.render.visuals,
              };
        return {
          gates,
          desktop,
          browser: name,
          pageCode: raw.pageCode,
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
    /** Whether a limit ended the reading before it had read the whole page. */
    readonly cutShort: boolean;
    readonly findings: ReadonlyArray<Record<string, unknown>>;
    readonly findingCodes: ReadonlyArray<string>;
    readonly visuals: Readonly<Record<string, DrawnVisual>>;
  } | null;
}

const shortCircuitFromError = (err: unknown): PageCheckCommandResult => {
  const findings =
    err instanceof RefusedError ? (err.findings ?? []).map(toSourceFinding) : [];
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
              text: err instanceof RefusedError ? err.reason : errorMessage(err),
            },
          ],
    browser: null,
  };
};

const prepareStaticCheck = Effect.fn("pageCheck.prepareStaticCheck")(function* (
  canonicalDir: string,
) {
  const layerRec = yield* readLayerRecord(canonicalDir).pipe(
    refuseAsInit(canonicalDir),
    Effect.result,
  );
  if (layerRec._tag === "Failure") {
    return { shortCircuit: shortCircuitFromError(layerRec.failure) } as const;
  }
  if (layerRec.success !== null) {
    const pkgCheck = yield* readLayerPackages(layerRec.success, canonicalDir).pipe(
      Effect.flatMap((packages) => checkLayer(packages, []).pipe(orLayerUnavailable)),
      Effect.result,
    );
    if (pkgCheck._tag === "Failure") {
      return { shortCircuit: shortCircuitFromError(pkgCheck.failure) } as const;
    }
  }

  const events = yield* readEvents(canonicalDir);
  const result = yield* checkSource(canonicalDir, events);
  // A capture names a page's file by its address, and the linter by its place on disk.
  const fileFault = ({ code, values }: Pick<SourceFinding, "code" | "values">) =>
    `${code}\0${String(values["file"] ?? "").replace(canonicalDir, "")}`;
  const errorFiles = new Set(result.errors.map(fileFault));
  const linted =
    result.registry !== null
      ? (yield* lintPagePackages(canonicalDir)).filter(
          (f) => !errorFiles.has(fileFault(f)),
        )
      : [];
  const badDrafts = yield* unreadableDrafts(canonicalDir);
  const read =
    result.registry === null
      ? []
      : dataBindings(result.reading.document.lfElements, result.registry);
  const files = yield* namedBindings(canonicalDir);
  const unsupplied = [...Map.groupBy(read, ({ source }) => source)].flatMap(
    ([source, [first]]) => {
      if (result.supplied.has(source)) return [];
      const at = elementAt(first!.record.tag, first!.record.attrs.id ?? "");
      const file = files.get(source);
      if (file?.granted === true && !file.text) {
        const again = shellJoin("leaf", "file", "bind", "PAGE", source, file.path);
        return makeCheckFinding("unreadable-data", at, {
          source,
          error: `${NOT_TEXT} Once it is, \`${again}\` lets the page show it`,
        });
      }
      return makeCheckFinding("no-data", at, { line: first!.record.line, source });
    },
  );
  const activation = yield* prospectiveActivation(canonicalDir, events, result).pipe(
    Effect.orElseSucceed(() => null),
  );
  const advice = yield* revisionWarnings(canonicalDir, result, {
    events,
    activation,
    after: result.revision.candidate - 1,
  });
  const staticFindings: Array<SourceFinding> = [
    ...result.errors.map(toSourceFinding),
    ...advice.map(toSourceFinding),
    ...unsupplied.map(toSourceFinding),
    ...stoppedActions(
      pageReading(
        result.reading,
        activation === null ? events : [...events, activation],
        result.revision.candidate,
      ),
    ).map(toSourceFinding),
    ...linted,
    ...badDrafts,
  ];
  return {
    shortCircuit: null,
    events,
    result,
    activation,
    badDrafts: badDrafts.length > 0,
    staticFindings,
  } as const;
});

/** Run the static half of `leaf page check` (layer, source, packages, drafts, advice). */
export const checkPageStatic = Effect.fn("pageCheck.checkPageStatic")(function* (
  pageDir: string,
) {
  const canonicalDir = yield* canonicalPath(pageDir);
  return yield* Effect.map(prepareStaticCheck(canonicalDir), (checked) =>
    checked.shortCircuit !== null
      ? checked.shortCircuit
      : ({
          status: checked.result.errors.length > 0 || checked.badDrafts ? 1 : 0,
          findings: checked.staticFindings,
          browser: null,
        } satisfies PageCheckCommandResult),
  );
});

/**
 * Run static source checks plus in-process Playwright browser checks on `pageDir`.
 */
const checkPage = Effect.fn("pageCheck.checkPage")(function* (
  pageDir: string,
  options: BrowserCheckOptions,
) {
  const pathService = yield* Path.Path;
  const canonicalDir = yield* canonicalPath(pageDir);

  const prepared = yield* Effect.gen(function* () {
    const checked = yield* prepareStaticCheck(canonicalDir);
    if (checked.shortCircuit !== null) {
      return { shortCircuit: checked.shortCircuit } as const;
    }
    const { events, result, activation, badDrafts, staticFindings } = checked;

    const { body } = result.reading.document.authoring.wrapperTags;
    const undrawable = result.errors.some(
      ({ code }) =>
        code === "head-count" || (code === "body-count" && body === undefined),
    );
    if (
      result.artifact === null ||
      undrawable ||
      badDrafts ||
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
        artifact: result.artifact,
        log,
        files: yield* grantedFiles(canonicalDir),
        readsFiles: true,
      },
    );
    return {
      shortCircuit: null,
      events,
      result,
      staticFindings,
      snapshot,
    } as const;
  });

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
    const threads = [...buildThreads(events, result.reading).values()];
    const parts = threadPartFindings(threads, browserRun.render.visuals);
    if (parts.length > 0) {
      browserRun = {
        ...browserRun,
        render: {
          ...browserRun.render,
          findings: dedupeFindings([...browserRun.render.findings, ...parts]),
        },
      };
    }
  }

  const summary = summarizeBrowserCheck(browserRun, pathService);
  const browserFindingEntries = summary.formatted.map((f) =>
    findingToJson(f, { text: true }),
  );
  const status = result.errors.length > 0 ? 1 : summary.status;
  const report: PageCheckCommandResult = {
    status,
    findings: [...staticFindings, ...summary.formatted.map(toSourceFinding)],
    browser: summary.json,
  };

  const read =
    options.render && result.errors.length === 0 && result.artifact !== null
      ? {
          digest: result.artifact.digest,
          dataVersion: snapshot.data.version,
          unread: summary.unread,
          cutShort: summary.formatted.some((f) => CUT_SHORT.has(f.code)),
          findings: browserFindingEntries,
          findingCodes: summary.formatted.map((f) => f.code),
          visuals: browserRun.render?.visuals ?? {},
        }
      : null;

  return { report, read } satisfies PageCheckOutcome;
});

/**
 * `leaf page check PAGE [--render]`: runs static + browser checks and remembers
 * completed `--render` readings for `page state` and the server's handoff pass.
 */
export const cmdPageCheck = Effect.fn("pageCheck.cmdPageCheck")(function* (
  pageDir: string,
  options?: { readonly render?: boolean | undefined },
) {
  const canonicalDir = yield* canonicalPath(pageDir);
  const render = options?.render === true;
  const { report, read } = yield* checkPage(canonicalDir, { render, screens: true });
  if (read !== null && !read.unread && !read.cutShort) {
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

export const READ_DEADLINE = Duration.minutes(30);

const unreadPass = (
  outcome: RenderPass["outcome"],
  findingCodes: ReadonlyArray<string> = [],
): RenderPass => ({
  outcome,
  dataVersion: null,
  findings: [],
  visuals: {},
  findingCodes,
});

/** What a drawing that was given up at `deadline` comes to. */
export const overranPass = (deadline: Duration.Input): RenderPass => {
  const overran = overranFinding(deadline);
  return {
    ...unreadPass("timed-out", [overran.code]),
    findings: [findingToJson(formatRenderFinding(overran), { text: true })],
  };
};

/** Draw the page once for its handoff, giving up at `deadline`. */
const drawForHandover = (pageDir: string, deadline: Duration.Input) =>
  checkPage(pageDir, { render: true, screens: false, limit: Duration.infinity }).pipe(
    Effect.map(({ report, read }): RenderPass => {
      if (read === null) {
        return unreadPass(
          "source-refused",
          report.findings.map((f) => f.code),
        );
      }
      const { dataVersion, findingCodes } = read;
      return read.unread
        ? { ...unreadPass("unread", findingCodes), dataVersion }
        : { ...read, outcome: read.cutShort ? "timed-out" : "read" };
    }),
    Effect.timeoutOrElse({
      duration: deadline,
      orElse: () => Effect.succeed(overranPass(deadline)),
    }),
    Effect.orElseSucceed(() => unreadPass("failed")),
  );

/** `leaf page _read`: the page's handoff render pass, in this process. */
export const cmdRead = Effect.fn("pageCheck.cmdRead")(function* (
  pageDir: string,
  deadline: Duration.Input = READ_DEADLINE,
) {
  yield* readAndTell(pageDir, drawForHandover(pageDir, deadline));
});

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

/** A 1200 by 750 PNG, all #ddd. */
const BLANK_PNG = Uint8Array.fromBase64(
  "iVBORw0KGgoAAAANSUhEUgAABLAAAALuAQMAAACEu30xAAAAA1BMVEXd3d3u346CAAAAhElEQVR4" +
    "2u3BAQEAAACCIP+vbkhAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
    "AAAAAAAAAAAAAMCjAbpxAAH3nhEVAAAAAElFTkSuQmCC",
);

const blankStandInImage = (suffix: string): Uint8Array =>
  suffix === ".svg"
    ? new TextEncoder().encode(
        '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="750"/>',
      )
    : BLANK_PNG;

const buildExamplePages = (
  registry: RegistryObject,
  tags: ReadonlyArray<string>,
): ReadonlyArray<readonly [layout: string, document: SourceDocument]> => {
  const groups: Array<Array<string>> = [];
  let usedIds = new Set<string>();
  for (const tag of tags) {
    const example = elementDeclaration(registry, tag)?.example;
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
    const drawable = staticReport.findings.every(
      (f) => f.severity !== "error" || TYPE_FINDINGS.has(f.code),
    );
    if (!drawable) return staticReport;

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
    const ownContracts = Result.isSuccess(parsedDecls)
      ? dataContractsOf(parsedDecls.success)
      : {};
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

        const undrawn: Array<RenderFinding> = [];
        // The package's widgets drawn with the example text of another package's
        // contract, which can't know what form of text they read.
        const madeUp = new Set<string>();
        const serveResult = yield* Effect.gen(function* () {
          if (pages.length === 0) return;
          const tmpPage = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-widgets-",
          });
          // The static check has said what `cmdInit` notes of the package.
          yield* collectFindings(
            cmdInit(tmpPage, {
              selected: [`./${pathService.relative(process.cwd(), root)}`],
            }),
          );
          const candidate = yield* readPageCandidate(tmpPage);
          if (candidate === null) {
            return yield* new RefusedError({
              reason: `could not read throwaway layer in ${tmpPage}`,
            });
          }
          yield* fs.makeDirectory(pathService.join(tmpPage, MEDIA_DIR), {
            recursive: true,
          });
          const { contracts } = candidate.registry.$data;
          const declared = dataContractsOf(candidate.registry);
          for (const [layout, doc] of pages) {
            const sources: Record<string, DataSourceEntry> = {};
            const media = new Set(doc.authoring.mediaRefs);
            for (const binding of dataBindings(doc.lfElements, candidate.registry)) {
              const { contract } = binding.spec;
              const { tag } = binding.record;
              const [value] = declared[contract]?.schema.examples ?? [];
              if (value === undefined) {
                if (ownTags.includes(tag))
                  undrawn.push(
                    makeFinding("example-without-data", {
                      at: elementAt(tag),
                      values: { tag, contract },
                    }),
                  );
                continue;
              }
              if (
                typeof value === "string" &&
                ownTags.includes(tag) &&
                !(contract in ownContracts)
              )
                madeUp.add(tag);
              const revision = valueRevision(value);
              const updated = yield* localNowIso;
              sources[binding.source] = { contract, revision, run: "", updated, value };
              for (const url of yield* Effect.fromResult(
                resourceUrls(value, contracts[contract]!),
              ))
                if (url.startsWith(`/${MEDIA_DIR}/`)) media.add(url);
            }
            for (const ref of [...media].sort()) {
              if (!SERVED_MEDIA_RE.test(ref)) {
                return yield* new RefusedError({
                  reason: `${ref} isn't a media name a page serves; write a path \`leaf page media\` prints, such as /media/0f2c91a4b7de3105.png`,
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
            const artifact = yield* captureCandidateArtifact(tmpPage, doc, candidate);
            const snapshot = yield* capturePageSnapshot(tmpPage, doc, 1, {
              artifact,
              data: { version: dataVersion(sources), sources },
            });
            const preview = yield* startPageServer({
              snapshot: snapshot.source,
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
            findings: [...staticReport.findings, toSourceFinding(unreadable)],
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
            status: staticReport.status,
            findings: [...staticReport.findings, toSourceFinding(noBrowser)],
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

        const allRaw: Array<RenderFinding> = [
          ...quality.findings.map((finding) => {
            if (finding.code !== "unreadable-examples") return finding;
            const error = String(finding.values?.["error"]);
            const refused = [...madeUp]
              .filter((tag) => error.includes(`<${tag} `) || error.includes(`<${tag}>`))
              .map((tag) => elementAt(tag));
            return refused.length === 0
              ? finding
              : { ...finding, values: { ...finding.values, made_up_text: refused } };
          }),
          ...undrawn,
        ];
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
          browserJson["screenshots"] = formatScreensJson(quality.screens, pathService);
        }

        return {
          status: formatted.some((f) => f.refuses) ? 1 : staticReport.status,
          findings: [...staticReport.findings, ...formatted.map(toSourceFinding)],
          browser: browserJson,
        } satisfies PackageCheckResult;
      }),
    );
  },
);
