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
import { getOrInsert, readEnv, shellQuote } from "../platform/util";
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
import { formatRenderFinding, undrawnThreadFindings } from "../render/format-finding";
import { outputFindings } from "../render/output-findings";
import { RENDER_VIEWPORT, type Viewport } from "../render/probes";
import { formatScreensJson, type SavedScreens } from "../render/screens";
import { runWidgetQuality } from "../render/widget-quality";
import { DRAFTS_RECORD } from "../records/drafts-record";
import { type RenderPass, readAndTell } from "../serving/handoff";
import { startPageServer } from "../serving/page-server";
import {
  type ComposedRegistry,
  isElementName,
  parseRegistryDeclarations,
  type RegistryObject,
} from "../source/registry";
import { dataBindings, suppliedSources, writeData } from "../source/data";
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
import { captureCandidateArtifact, latestRevision } from "../source/revisions";
import { MEDIA_DIR, SERVED_MEDIA_RE } from "../source/urls";
import {
  DRAFTS_FILE,
  PACKAGES_DIR,
  canonicalPath,
  expandHome,
  statIfExists,
} from "../storage/files";
import {
  cmdLintPagePackages,
  cmdPackageCheck,
  exampleOf,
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

export const runInProcessBrowserCheck = Effect.fn("pageCheck.runInProcessBrowserCheck")(
  function* (
    pageDir: string,
    snapshot: CapturedPageSnapshot,
    options: { readonly render: boolean; readonly screens: boolean },
  ) {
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
  const errorFiles = new Set(
    result.errors.map((e) => `${e.code}\0${String(e.values["file"] ?? "")}`),
  );
  const linted =
    result.registry !== null
      ? (yield* cmdLintPagePackages(canonicalDir)).findings.filter(
          (f) => !errorFiles.has(`${f.code}\0${String(f.values["file"] ?? "")}`),
        )
      : [];
  const badDrafts = yield* unreadableDrafts(canonicalDir);
  // Each source is named once, by the first element that reads it.
  const supplied = new Set(yield* suppliedSources(canonicalDir));
  const unsupplied =
    result.registry === null
      ? []
      : dataBindings(result.reading.document.lfElements, result.registry)
          .filter(({ source }) => {
            if (supplied.has(source)) return false;
            supplied.add(source);
            return true;
          })
          .map(({ record, source }) =>
            makeCheckFinding("no-data", elementAt(record.tag, record.attrs.id ?? ""), {
              line: record.line,
              source,
            }),
          )
          .toArray();
  const activation = yield* prospectiveActivation(canonicalDir, events, result).pipe(
    Effect.orElseSucceed(() => null),
  );
  const advice = yield* revisionWarnings(canonicalDir, result, {
    events,
    activation,
    after: (latestRevision(events) ?? 0) - 1,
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
  options: { readonly render: boolean; readonly screens: boolean },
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
          findings: browserFindingEntries,
          findingCodes: summary.formatted.map((f) => f.code),
          visuals: browserRun.render?.visuals ?? {},
        }
      : null;

  return { report, read } satisfies PageCheckOutcome;
});

/** What an author who has just edited a package needs beside a finding: the page reads the
 *  copy it took, which doesn't say where it came from. */
const packageCopies = Effect.fn("pageCheck.packageCopies")(function* (pageDir: string) {
  const record = yield* readLayerRecord(pageDir).pipe(Effect.orElseSucceed(() => null));
  const selected = record?.packages ?? [];
  const copyOf = (name: string) => {
    const [, folder, copy] = name.split("/");
    return folder === PACKAGES_DIR ? copy : undefined;
  };
  const copies = selected.flatMap((name) => copyOf(name) ?? []);
  if (copies.length === 0) return [];
  const flags = selected.map((name) => {
    const copy = copyOf(name);
    return `--package ${copy === undefined ? shellQuote(name) : `PATH/TO/${copy}`}`;
  });
  const command = ["leaf page init", ...flags, shellQuote(pageDir)].join(" ");
  return [toSourceFinding(makeCheckFinding("package-copies", "", { copies, command }))];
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
  // A layer that can't be read says so, and how to take the packages again.
  if (report.findings.every((f) => f.code === "layer-unavailable")) return report;
  return {
    ...report,
    findings: [...report.findings, ...(yield* packageCopies(canonicalDir))],
  };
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
  const overran = makeFinding("reading-overran", {
    values: { seconds: Duration.toSeconds(deadline) },
  });
  return {
    ...unreadPass("timed-out", [overran.code]),
    findings: [findingToJson(formatRenderFinding(overran), { text: true })],
  };
};

/** Draw the page once for its handoff, giving up at `deadline`. */
const drawForHandover = (pageDir: string, deadline: Duration.Input) =>
  checkPage(pageDir, { render: true, screens: false }).pipe(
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
        : { ...read, outcome: "read" };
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

/** The sheets a theme is made of. */
const THEME_SHEETS = ["theme.css", "overrides.css", "chrome.css"];

/** What an author writes without a widget, for a picture of a theme. */
const THEME_PAGE = `<!doctype html>
<html lang="en">
<head><title>A page in this theme</title></head>
<body>
<main class="layout-column">
<h1>A page in this theme</h1>
<p>A paragraph with a <a href="#parts">link</a>, <strong>strong</strong> and <em>stressed</em> words, and some <code>code</code>.</p>
<h2 id="parts">A section</h2>
<ul><li>One item</li><li>Another item</li></ul>
<blockquote><p>A quotation.</p></blockquote>
<h3>A smaller section</h3>
<pre><code>const answer = 42;</code></pre>
<table><thead><tr><th>Room</th><th>Seats</th></tr></thead><tbody><tr><td>Attic</td><td>4</td></tr><tr><td>Barn</td><td>60</td></tr></tbody></table>
<p><button type="button">A button</button> <label>A field <input name="field" value="Words"></label></p>
<details open><summary>A disclosure</summary><p>What it holds.</p></details>
</main>
</body>
</html>
`;

const buildExamplePages = (
  registry: RegistryObject,
  tags: ReadonlyArray<string>,
): ReadonlyArray<readonly [layout: string, document: SourceDocument]> => {
  const groups: Array<Array<string>> = [];
  let usedIds = new Set<string>();
  for (const tag of tags) {
    const example = exampleOf(registry, tag);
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

/** Each source `document` binds, for a contract that gives an example value, with it. */
const exampleData = (
  document: SourceDocument,
  registry: ComposedRegistry,
  updated: string,
) =>
  Object.fromEntries(
    dataBindings(document.lfElements, registry).flatMap(({ source, spec }) => {
      const { contract } = spec;
      const declared = registry.$data.contracts[contract];
      return declared !== undefined && "example" in declared
        ? [[source, { contract, run: "example", updated, value: declared.example }]]
        : [];
    }),
  );

/** The package's widgets whose examples read contracts that give no example value. */
const undrawnData = (
  pages: ReadonlyArray<readonly [layout: string, document: SourceDocument]>,
  registry: ComposedRegistry,
  tags: ReadonlyArray<string>,
): ReadonlyArray<RenderFinding> => {
  const missing = new Map<string, Set<string>>();
  for (const [, document] of pages)
    for (const { record, spec } of dataBindings(document.lfElements, registry))
      if (
        tags.includes(record.tag) &&
        !("example" in (registry.$data.contracts[spec.contract] ?? {}))
      )
        getOrInsert(missing, record.tag, () => new Set<string>()).add(spec.contract);
  return [...missing].map(([tag, contracts]) =>
    makeFinding("example-without-data", {
      at: elementAt(tag, ""),
      values: { tag, contracts: [...contracts] },
    }),
  );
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
    const pages = [
      ...buildExamplePages(composed.registry, ownTags),
      ...(THEME_SHEETS.some((sheet) => pkg.bytes.has(sheet))
        ? [["theme", parseSourceDocument(THEME_PAGE)] as const]
        : []),
    ];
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
          yield* fs.makeDirectory(pathService.join(tmpPage, MEDIA_DIR), {
            recursive: true,
          });
          for (const [layout, doc] of pages) {
            for (const ref of [...doc.authoring.mediaRefs].sort()) {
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
            yield* writeData(
              tmpPage,
              exampleData(doc, candidate.registry, yield* localNowIso),
            );
            const artifact = yield* captureCandidateArtifact(tmpPage, doc, candidate);
            const snapshot = yield* capturePageSnapshot(tmpPage, doc, 1, {
              url: "/",
              artifact,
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
          ...quality.findings,
          ...undrawnData(pages, composed.registry, ownTags),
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
