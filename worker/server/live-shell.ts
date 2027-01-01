/**
 * What a page of leaf.page's answers, captured from a frozen reading of it through the
 * routes that answer a visitor (`makeAnswerCapture`). The container saves a visitor's
 * page so, for the Worker to give while the container sleeps (`storage.ts`), and the site
 * build publishes each page so, for the edge to give everyone (`publishPage`).
 */
import { Deferred, Effect, FileSystem, Path } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import * as parse5 from "parse5";
import { capturePageSnapshot } from "../../server/pages/snapshot";
import { RefusedError } from "../../server/platform/refusals";
import { readEvents } from "../../server/records/events";
import { boundData } from "../../server/records/page-data";
import { deliveredResource, deliveryAddress } from "../../server/serving/delivery";
import {
  INITIAL_STATE_OPEN,
  SOURCE_TEMPLATE_CLOSE,
  SOURCE_TEMPLATE_OPEN,
  jsonScript,
} from "../../server/serving/document-markers";
import type { PageRequestContext } from "../../server/serving/context";
import {
  type PageRouteServices,
  makePageRouteDispatcher,
  stampStandardHeaders,
} from "../../server/serving/page-server";
import type { PageSource } from "../../server/serving/page-source";
import { PageRoutesLayer, exactRouter } from "../../server/serving/routes";
import { type ExecutingArtifact, ServingRuntime } from "../../server/serving/runtime";
import { makeSampleRegistry } from "../../server/serving/samples";
import { shouldCarryDeliveryHeaders } from "../../server/serving/security";
import { grantedFiles } from "../../server/source/file-bindings";
import {
  revisionDocument,
  revisionPath,
  versionDocument,
} from "../../server/source/page-paths";
import { latestRevision, loadRevision } from "../../server/source/revisions";
import { MEDIA_DIR, safeUnquote } from "../../server/source/urls";
import { canonicalPath, isAbsentError } from "../../server/storage/files";
import { SITE_ORIGIN } from "./constants";
import {
  type HostedPage,
  PUBLICATION,
  hostedPageRequest,
  serverIdOf,
} from "./manifest";
import type { SitePage } from "./protocol";

/** The path of each file that a revision's documents can load, beneath its root. */
export const resourcePaths = (exec: ExecutingArtifact): ReadonlySet<string> =>
  new Set([...exec.resources.keys(), ...Object.keys(exec.widgetAliases)]);

/** Make the capture of what `source` answers at each of its documents, each revision's
 * state, its media and `paths`, by address beneath the page's root. `assetRoot` says
 * where a revision's documents find its files, null where they ask the page's server. */
export const makeAnswerCapture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const runtime = yield* ServingRuntime;
  const dispatch = makePageRouteDispatcher(
    yield* exactRouter(PageRoutesLayer),
    yield* Effect.context<PageRouteServices>(),
  );

  return Effect.fn("liveShell.captureAnswers")(function* (
    source: PageSource,
    page: HostedPage,
    assetRoot: PageRequestContext["assetRoot"],
    paths: ReadonlyArray<string>,
  ) {
    const asked = new Set(["", ...paths]);
    for (const [rev, name] of yield* source.revisionNames) {
      asked.add(`api/state?revision=${rev}`);
      asked.add(revisionPath(name));
    }
    for (const version of (yield* source.versionRevisionsMap).keys()) {
      asked.add(versionDocument(version));
    }
    const media = yield* fs
      .readDirectoryEntries(pathService.join(source.pageDir, MEDIA_DIR))
      .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)));
    for (const entry of media) {
      if (entry.type === "File") asked.add(`${MEDIA_DIR}/${entry.name}`);
    }

    const shutdownSignal = yield* Deferred.make<void>();
    const liveSamples = yield* Effect.scoped(
      makeSampleRegistry(() => Effect.succeed(source)),
    );
    const pageRoot = page.root === "/" ? "" : page.root;
    return yield* Effect.forEach([...asked].sort(), (relPath) =>
      Effect.gen(function* () {
        const requestUrl = new URL(`${pageRoot}/${relPath}`, SITE_ORIGIN);
        const inside = `/${relPath.split("?", 1)[0]!}`;
        const response = yield* dispatch(
          hostedPageRequest(page, {
            assetRoot,
            source,
            liveSamples,
            requestUrl,
            runtime,
            shutdownSignal,
            dispatch,
            noteEventFindings: undefined,
            onFault: undefined,
          }),
          HttpServerRequest.fromWeb(new Request(requestUrl.toString())).modify({
            url: `${inside}${requestUrl.search}`,
          }),
        );
        if (response.status !== 200) {
          return yield* new RefusedError({
            reason: `cannot publish saved page response ${relPath}: ${response.status}`,
          });
        }
        const answer = HttpServerResponse.toClientResponse(
          stampStandardHeaders(response, {
            "Leaf-Session": "active",
            "Leaf-Release": page.release,
            ...(shouldCarryDeliveryHeaders(safeUnquote(inside))
              ? { "Leaf-Server": serverIdOf(page) }
              : {}),
          }),
        );
        const headers: Record<string, string> = { ...answer.headers };
        const body = new Uint8Array(yield* answer.arrayBuffer);
        return { path: relPath, headers, body };
      }),
    );
  });
});
export type AnswerCapture = Effect.Success<typeof makeAnswerCapture>;

const NOSCRIPT_STRIPPED = new Set(["script", "template"]);

const stripNoscriptUnsafe = (
  nodes: Array<parse5.DefaultTreeAdapterTypes.ChildNode>,
): Array<parse5.DefaultTreeAdapterTypes.ChildNode> => {
  const kept: Array<parse5.DefaultTreeAdapterTypes.ChildNode> = [];
  for (const node of nodes) {
    if (node.nodeName === "#comment") continue;
    if ("tagName" in node) {
      const tag = node.tagName.toLowerCase();
      if (NOSCRIPT_STRIPPED.has(tag)) continue;
      if (tag === "noscript") {
        kept.push(...stripNoscriptUnsafe(node.childNodes));
        continue;
      }
      node.childNodes = stripNoscriptUnsafe(node.childNodes);
    }
    kept.push(node);
  }
  return kept;
};

/**
 * Derive a script-free `<noscript>` fallback from `composeDocument`'s rebased
 * `<template id="lf-source">` body so published pages remain readable without JS.
 * Unwraps author `<noscript>` elements to preserve their fallback HTML while
 * stripping `<script>`, `<template>`, and comments, and neutralizes `</noscript`
 * so the fallback doesn't end `<noscript>` early in scripting-enabled parsers.
 */
export const noscriptFallback = (composedHtml: string): string => {
  const start = composedHtml.indexOf(SOURCE_TEMPLATE_OPEN);
  const end = composedHtml.lastIndexOf(SOURCE_TEMPLATE_CLOSE);
  if (start < 0 || end <= start) return "";
  const inner = composedHtml.slice(start + SOURCE_TEMPLATE_OPEN.length, end);
  const fragment = parse5.parseFragment(inner, { scriptingEnabled: false });
  fragment.childNodes = stripNoscriptUnsafe(fragment.childNodes);
  const serialized = parse5
    .serialize(fragment)
    .replace(/<\/(noscript)/gi, "&lt;/$1")
    .trim();
  return serialized.length > 0
    ? `<noscript data-lf-runtime>${serialized}</noscript>`
    : "";
};

/** `html` with no headers on the answer it carries, which is no server's until one gives
 * it. The edge names itself there as it gives a visitor the page
 * (`deliverDocumentAnswer`, `worker/src/storage.ts`). Where it doesn't, the tab reads no
 * release there and asks for its state instead (`documentRead`,
 * `browser/runtime/host/state-feed.ts`). */
const withoutAnswerHeaders = (html: string): string => {
  const start = html.indexOf(INITIAL_STATE_OPEN) + INITIAL_STATE_OPEN.length;
  const end = html.indexOf("</script>", start);
  const answer = JSON.parse(html.slice(start, end)) as Readonly<
    Record<string, unknown>
  >;
  return (
    html.slice(0, start) + jsonScript({ ...answer, headers: {} }) + html.slice(end)
  );
};

/** Write what the edge serves of the page in `pageDir` beneath `assets`, and return the
 * page's entry in the site manifest. */
export const publishPage = Effect.fn("liveShell.publishPage")(function* (
  pageDir: string,
  assets: string,
  release: string,
  root: string,
  described: Omit<SitePage, "assets" | "layer" | "state" | "states" | "revisions">,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const canonicalDir = yield* canonicalPath(pageDir);
  const events = yield* readEvents(canonicalDir);
  const active = latestRevision(events);
  if (active === null) {
    return yield* new RefusedError({
      reason: `${canonicalDir} has no active revision`,
    });
  }
  const latest = yield* loadRevision(canonicalDir, active, events);
  const { source, state } = yield* capturePageSnapshot(
    canonicalDir,
    latest.reading.document,
    active,
    {
      url: `/${revisionDocument(latest.name)}`,
      process: false,
      data: yield* boundData(canonicalDir, latest.reading.registry, events),
      publication: PUBLICATION,
      files: yield* grantedFiles(canonicalDir),
    },
  );
  const revisions = [...(yield* source.revisionNames)].map(([revision, document]) => ({
    revision,
    name: document.replace(/\.html$/, ""),
  }));
  const key = root === "/" ? "root" : root.slice(1).replaceAll("/", "--");
  const states = Object.fromEntries(
    revisions.map(({ revision }) => [
      String(revision),
      `/_leaf/state/${key}--r${revision}.json`,
    ]),
  );
  const entry: SitePage = {
    ...described,
    assets: `/_leaf-release/${release}/${key}`,
    layer: state.layer.identity,
    state: states[String(active)]!,
    states,
    revisions: revisions.map(({ name }) => name),
  };

  const write = Effect.fnUntraced(function* (address: string, body: Uint8Array) {
    const target = pathService.join(assets, address);
    yield* fs.makeDirectory(pathService.dirname(target), { recursive: true });
    yield* fs.writeFile(target, body, { flag: "wx" });
  });
  const filesOf = new Map(
    revisions.map(({ revision, name }) => [
      revision,
      `${entry.assets}/${revisionPath(name)}`,
    ]),
  );
  const capture = yield* makeAnswerCapture;
  const answers = yield* capture(
    source,
    { release, root, entry },
    (revision) => Effect.succeed(filesOf.get(revision)!),
    [],
  );
  for (const { path, headers, body } of answers) {
    const revision = /^api\/state\?revision=(\d+)$/.exec(path)?.[1];
    if (revision !== undefined) {
      yield* write(states[revision]!, body);
    } else if (headers["content-type"]?.startsWith("text/html")) {
      const html = withoutAnswerHeaders(new TextDecoder().decode(body));
      yield* write(
        pathService.join(root, path || "index.html"),
        new TextEncoder().encode(html + noscriptFallback(html)),
      );
    } else {
      yield* write(pathService.join(root, path), body);
    }
  }
  for (const { revision, name } of revisions) {
    const exec = yield* source.executingFor(revision);
    const address = deliveryAddress(root === "/" ? "" : root, filesOf.get(revision)!);
    for (const logical of resourcePaths(exec)) {
      yield* write(
        pathService.join(root, revisionPath(name), logical),
        deliveredResource(exec, logical, address)!.data,
      );
    }
  }
  return entry;
}, Effect.scoped);
