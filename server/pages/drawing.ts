/**
 * Drawings a command takes on its way to something else: a thread message's widgets
 * before it posts, and the parts each visual of a revision drew. Both serve a
 * snapshot from a preview server, so `thread` commands import this module only when
 * they have a message to draw.
 */
import { Effect, Layer } from "effect";
import { refusedFromFindings } from "../agents/page-ops";
import { noteFindings } from "../platform/command-result";
import { launchBrowser } from "../platform/playwright";
import { toStructuredFinding } from "../platform/refusals";
import { readEvents } from "../records/events";
import {
  markupFindings,
  messageScriptBodies,
  splitPreformatted,
  walkParse5Elements,
} from "../records/markup-checks";
import { type DrawnVisual, writeVisuals } from "../records/render-reading";
import { liveOtherPageOrigins } from "../render/console";
import { readDrawnVisuals } from "../render/drawn-anchor";
import {
  type FormattedRenderFinding,
  formatRenderFinding,
  normalizeDrawnVisuals,
  renderFindingToSource,
} from "../render/format-finding";
import { startPageServer } from "../serving/page-server";
import { ServingRuntime } from "../serving/runtime";
import { WakeNotifier } from "../serving/services";
import {
  type SourceDocument,
  ancestorElements,
  elementAttrs,
  parseSourceDocument,
  scriptKind,
} from "../source/html";
import { readPageCandidate } from "../source/layer";
import { layerServedPaths, readPublicModules } from "../source/layer-sheets";
import { drawnMarkup } from "../source/passages";
import {
  type ComposedRegistry,
  bodyIsData,
  elementDeclaration,
} from "../source/registry";
import {
  captureCandidateArtifact,
  latestRevision,
  loadRevision,
} from "../source/revisions";
import { MEDIA_DIR } from "../source/urls";
import { canonicalPath } from "../storage/files";
import { desktopViewport, runInProcessBrowserCheck, userEngine } from "./page-check";
import { capturePageSnapshot } from "./snapshot";

const DrawingLayer = Layer.mergeAll(ServingRuntime.layer, WakeNotifier.liveLayer);

const NATIVE_CONTROLS = new Set(["input", "select", "textarea", "output"]);

/**
 * Whether `document` places a widget whose module reads what no static check has: a
 * page widget's own code, a data body such as a chart's or a diagram's, page media, or
 * native controls. Every other message posts without waiting on a browser.
 */
const placesJudgedWidget = (
  document: SourceDocument,
  registry: ComposedRegistry,
): boolean => {
  const modules = registry.$modules;
  let judged = document.lfElements.some(
    ({ attrs, tag }) =>
      Object.hasOwn(modules, tag) &&
      (modules[tag]!.startsWith("page/") ||
        bodyIsData(elementDeclaration(registry, tag)) ||
        Object.values(attrs).some((value) => value.startsWith(`/${MEDIA_DIR}/`))),
  );
  walkParse5Elements(document.tree, (element) => {
    judged ||=
      NATIVE_CONTROLS.has(element.tagName) &&
      ancestorElements(element).some(({ tagName }) => Object.hasOwn(modules, tagName));
  });
  return judged;
};

/** `markup` alone on a page, without the scripts that a thread never runs. */
const messagePage = (markup: string): SourceDocument => {
  let source =
    '<!doctype html><html lang="en"><head><title>Message</title>' +
    '<meta http-equiv="Content-Security-Policy"' +
    " content=\"script-src 'self' 'unsafe-eval'; frame-src 'self'\"></head>" +
    `<body><main class="layout-column">${markup}</main></body></html>`;
  const scripts: Array<readonly [number, number]> = [];
  walkParse5Elements(parseSourceDocument(source).tree, (element) => {
    const at = element.sourceCodeLocation;
    if (
      element.tagName === "script" &&
      at !== undefined &&
      at !== null &&
      scriptKind(elementAttrs(element)) !== "data"
    ) {
      scripts.push([at.startOffset, at.endOffset]);
    }
  });
  for (const [start, end] of scripts.reverse()) {
    source = source.slice(0, start) + source.slice(end);
  }
  return parseSourceDocument(source);
};

/**
 * Draw a message's HTML once where it places a widget that only a browser can judge,
 * refusing what doesn't draw. Markup that the message's own checks refuse is left to
 * them, since the write runs them next.
 */
export const checkMessageDraws = Effect.fn("drawing.checkMessageDraws")(function* (
  pageDir: string,
  kind: string,
  body: string,
) {
  const markup = drawnMarkup(body);
  if (markup === "") return;
  const canonicalDir = yield* canonicalPath(pageDir);
  const layer = yield* readPageCandidate(canonicalDir).pipe(
    Effect.catchTag("RefusedError", () => Effect.succeed(null)),
  );
  if (layer === null) return;
  const { registry } = layer;
  const fragment = parseSourceDocument(markup, { fragment: true });
  const refused = [
    ...splitPreformatted(fragment),
    ...messageScriptBodies(fragment, registry),
    ...markupFindings(fragment, registry),
  ].some((finding) => finding.refuses);
  const document = messagePage(markup);
  if (refused || !placesJudgedWidget(document, registry)) return;

  const artifact = yield* captureCandidateArtifact(
    canonicalDir,
    document,
    registry,
    yield* layerServedPaths(layer.packages),
    yield* readPublicModules(),
  ).pipe(Effect.catchTag("RefusedError", () => Effect.succeed(null)));
  if (artifact === null) return;
  const events = yield* readEvents(canonicalDir);
  const snapshot = yield* capturePageSnapshot(
    canonicalDir,
    document,
    (latestRevision(events) ?? 0) + 1,
    { url: "/", artifact, log: [] },
  );
  const { pageCode } = yield* runInProcessBrowserCheck(canonicalDir, snapshot, {
    render: false,
    screens: false,
  });
  const found = pageCode.map(formatRenderFinding);
  const toFinding = (finding: FormattedRenderFinding) =>
    toStructuredFinding(renderFindingToSource(finding));
  const failed = found.filter((finding) => finding.refuses);
  if (failed.length > 0) {
    return yield* refusedFromFindings(
      failed.map(toFinding),
      `the HTML in the ${kind} doesn't draw`,
    );
  }
  yield* noteFindings(...found.map(toFinding));
}, Effect.provide(DrawingLayer));

/** What each visual of `revision` draws, kept for later readings of the same page. */
export const drawVisuals = Effect.fn("drawing.drawVisuals")(function* (
  pageDir: string,
  revision: number,
) {
  const canonicalDir = yield* canonicalPath(pageDir);
  const events = yield* readEvents(canonicalDir);
  const { reading } = yield* loadRevision(canonicalDir, revision, events);
  const snapshot = yield* capturePageSnapshot(
    canonicalDir,
    reading.document,
    revision,
    { url: "/" },
  );
  const raw = yield* Effect.scoped(
    Effect.gen(function* () {
      const preview = yield* startPageServer({
        mode: "preview",
        snapshot: snapshot.sourceInput,
        host: "127.0.0.1",
        port: 0,
      });
      const launched = yield* launchBrowser({
        engine: yield* userEngine(canonicalDir),
      }).pipe(Effect.orElseSucceed(() => null));
      if (launched === null) return undefined;
      return yield* readDrawnVisuals(launched.browser, preview.url, {
        viewport: yield* desktopViewport(canonicalDir),
        liveOrigins: yield* liveOtherPageOrigins(),
      });
    }),
  );
  if (raw === undefined) return {};
  const visuals: Readonly<Record<string, DrawnVisual>> = normalizeDrawnVisuals(raw);
  yield* writeVisuals(
    canonicalDir,
    snapshot.candidate.artifact.digest,
    snapshot.sourceInput.data.version,
    visuals,
  );
  return visuals;
}, Effect.provide(DrawingLayer));
