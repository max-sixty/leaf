/**
 * Document composition, immutable/page file resolution, and HTTP 206 Range
 * asset delivery for `PageServer`.
 */
import { Cause, Effect, Exit, FileSystem, Path, PlatformError } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { MEDIA_DIR, MEDIA_TYPES, leafType, resourceType } from "../source/urls";
import {
  canonicalPath,
  isAbsentError,
  isWithinDir,
  statIfExists,
} from "../storage/files";
import {
  PageRequest,
  type PageRequestContext,
  browserFault,
  catchRefused,
  notFound,
} from "./context";
import {
  composeDocument,
  deliverResource,
  deliveredResource,
  deliveryAddress,
  pageDelivery,
  runtimeElement,
} from "./delivery";
import { jsonScript } from "./document-markers";
import { IMMUTABLE_CACHE_CONTROL, parseByteRange } from "./http-policy";
import type { PageSourceError } from "./page-source";
import type { ServingResource } from "./runtime";
import { REVISION_DOC_RE, VERSION_DOC_RE, revisionPath } from "../source/page-paths";
import type { ServedState } from "./served-state";

const mediaPolicyHeaders = (
  logicalPath: string,
  mime: string,
): Readonly<Record<string, string>> =>
  logicalPath.startsWith(`/${MEDIA_DIR}/`)
    ? {
        "Cache-Control": IMMUTABLE_CACHE_CONTROL,
        ...(mime === MEDIA_TYPES[".svg"]
          ? { "Content-Security-Policy": "sandbox" }
          : {}),
      }
    : {};

const formatContentType = (mime: string): string =>
  mime === "application/javascript" || mime.startsWith("text/")
    ? `${mime}; charset=utf-8`
    : mime;

/** Answer with `total` bytes, or the range of them asked for, from `read(start, end)`. */
const bytesResponse = Effect.fnUntraced(function* <E, R>(
  total: number,
  read: (start: number, end: number) => Effect.Effect<Uint8Array, E, R>,
  mime: string,
  extraHeaders?: Readonly<Record<string, string>>,
): Effect.fn.Return<
  HttpServerResponse.HttpServerResponse,
  E,
  R | HttpServerRequest.HttpServerRequest
> {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const range =
    request.headers["if-range"] !== undefined
      ? undefined
      : parseByteRange(request.headers["range"], total);
  if (range === "unsatisfiable") {
    return HttpServerResponse.empty({
      status: 416,
      headers: { "Content-Range": `bytes */${total}` },
    });
  }
  const { start, end } = range ?? { start: 0, end: total };
  return HttpServerResponse.uint8Array(yield* read(start, end), {
    status: range === undefined ? 200 : 206,
    contentType: formatContentType(mime),
    headers: {
      "Accept-Ranges": "bytes",
      ...(range === undefined
        ? {}
        : { "Content-Range": `bytes ${start}-${end - 1}/${total}` }),
      ...extraHeaders,
    },
  });
});

export const resourceResponse = (
  resource: ServingResource,
  extraHeaders?: Readonly<Record<string, string>>,
) =>
  bytesResponse(
    resource.data.byteLength,
    (start, end) => Effect.succeed(resource.data.subarray(start, end)),
    resource.mime,
    extraHeaders,
  );

const readDiskRange = (diskPath: string, start: number, end: number) =>
  Effect.tryPromise({
    try: () => Bun.file(diskPath).slice(start, end).bytes(),
    catch: (cause) =>
      PlatformError.systemError({
        _tag: "Unknown",
        module: "FileSystem",
        method: "readRange",
        pathOrDescriptor: diskPath,
        cause,
      }),
  });

/** Serve one regular disk file, reading only the range asked for. */
const diskFileResponse = Effect.fn("assets.diskFileResponse")(function* (
  diskPath: string,
  mime: string,
  extraHeaders?: Readonly<Record<string, string>>,
): Effect.fn.Return<
  HttpServerResponse.HttpServerResponse,
  PlatformError.PlatformError,
  FileSystem.FileSystem | HttpServerRequest.HttpServerRequest
> {
  const info = yield* statIfExists(diskPath);
  if (info?.type !== "File") return yield* notFound;
  return yield* bytesResponse(
    Number(info.size),
    (start, end) => readDiskRange(diskPath, start, end),
    mime,
    extraHeaders,
  );
});

/** As much of a file as Git reads to tell text, which holds no NUL, from binary. */
const TEXT_SAMPLE_BYTES = 8000;

/**
 * Serve a file beside a bound file. Text whose ending isn't in Leaf's own table shows as
 * plain text rather than downloading, since type tables give source files such as `.ts`
 * and `.rs` to video and data formats, and know nothing of many others.
 */
export const relativeFileResponse = Effect.fn("assets.relativeFileResponse")(function* (
  diskPath: string,
) {
  const known = leafType(diskPath);
  const isText =
    known === undefined
      ? !(yield* readDiskRange(diskPath, 0, TEXT_SAMPLE_BYTES)).includes(0)
      : known.startsWith("text/");
  return yield* diskFileResponse(
    diskPath,
    isText ? "text/plain" : (known ?? resourceType(diskPath)),
    { "Content-Security-Policy": "sandbox" },
  );
});

/**
 * Read a document's embedded initial state answer, catching both typed
 * failures and unexpected runtime defects into `[500, { error }]` while
 * logging the fault so the authored document still opens.
 */
export const initialState = Effect.fn("assets.initialState")(function* (
  ctx: PageRequestContext,
  request: HttpServerRequest.HttpServerRequest,
  viewRevision: number | undefined,
): Effect.fn.Return<{
  readonly state: ServedState | null;
  readonly answer: readonly [number, Readonly<Record<string, unknown>>];
}> {
  const exit = yield* Effect.gen(function* () {
    const state = yield* ctx.source.stateFor(viewRevision);
    const body = yield* ctx.source.formatStateDelivery(state, {
      stateKey: request.headers["leaf-state-key"],
      heldDataVersion: request.headers["leaf-data-version"],
    });
    return { state, answer: [200, body] as const };
  }).pipe(Effect.exit);

  if (Exit.isSuccess(exit)) return exit.value;
  if (Cause.hasInterruptsOnly(exit.cause)) return yield* Effect.interrupt;
  const error = Cause.squash(exit.cause);
  if (ctx.onFault !== undefined) {
    yield* ctx.onFault(error);
  }
  return {
    state: null,
    answer: [500, { error: browserFault(error, ctx.source.pageDir) }] as const,
  };
});

export const serveDocument = Effect.fn("assets.serveDocument")(function* (
  revision: number,
  version: number | null,
  precomputedAnswer?: readonly [number, Readonly<Record<string, unknown>>],
): Effect.fn.Return<
  HttpServerResponse.HttpServerResponse,
  PageSourceError,
  PageRequest | HttpServerRequest.HttpServerRequest
> {
  const ctx = yield* PageRequest;
  const request = yield* HttpServerRequest.HttpServerRequest;

  return yield* Effect.gen(function* () {
    const artifact = yield* ctx.source.executingFor(revision);

    const customAssetRoot =
      ctx.assetRoot !== undefined ? yield* ctx.assetRoot(revision) : null;
    const assetRoot =
      customAssetRoot ??
      `${ctx.pageRoot.replace(/\/+$/, "")}/${revisionPath(artifact.identity)}`;
    const shareUrl =
      !ctx.isSample && ctx.token.length > 0
        ? `${ctx.requestUrl.origin}${ctx.pageRoot}/?t=${encodeURIComponent(ctx.token)}`
        : undefined;

    const baseDelivery = pageDelivery(artifact.resources, {
      serverId: ctx.serverId,
      layerId: artifact.layerIdentity,
      releaseId: ctx.release ?? undefined,
      pageRoot: ctx.pageRoot,
      assetRoot,
      shareUrl,
      probe:
        ctx.release === null
          ? `${ctx.pageRoot.replace(/\/+$/, "")}/registry.json`
          : undefined,
      runtimeIdentity: ctx.release === null ? ctx.runtime.identity : undefined,
      // Read-only local snapshots discard `/api/interaction` (`routes.ts`); hosted
      // captures still post to leaf.page's edge (`worker/src/index.ts`).
      interactionLog: ctx.ownerSource.writable || ctx.release !== null,
      marks: artifact.marks,
      // A custom asset root is a leaf.page release's, which holds the site build's own
      // runtime bundle rather than this server's files, so preloads walked from this
      // server's import graph would name files missing there. That build writes its
      // documents' preloads itself (`worker/bundle-runtime.mjs`).
      preloadModules: customAssetRoot === null,
    });

    const drafts = yield* ctx.source.drafts;
    const draftsTag =
      ctx.release === null
        ? runtimeElement(
            "script",
            { type: "application/json", id: "lf-drafts" },
            jsonScript(drafts),
          )
        : "";

    let answerBlock:
      | {
          readonly status: number;
          readonly headers: Readonly<Record<string, string>>;
          readonly body: unknown;
        }
      | undefined;
    if (request.headers["leaf-page"] === undefined) {
      let status: number;
      let body: Readonly<Record<string, unknown>>;
      if (precomputedAnswer !== undefined) {
        [status, body] = precomputedAnswer;
      } else {
        const first = yield* initialState(ctx, request, revision);
        [status, body] = first.answer;
      }
      answerBlock = {
        status,
        headers: {
          ...(ctx.release !== null
            ? { "Leaf-Session": "active", "Leaf-Release": ctx.release }
            : {}),
          "Leaf-Layer": artifact.layerIdentity,
          "Leaf-Server": ctx.serverId,
          ...(ctx.release === null ? { "Leaf-Runtime": ctx.runtime.identity } : {}),
        },
        body,
      };
    }

    const html = composeDocument({
      document: artifact.document,
      revision,
      version,
      reloadDigest: artifact.reloadDigest,
      resources: artifact.resources,
      registry: artifact.registry,
      delivery: {
        ...baseDelivery,
        head: `${draftsTag}${ctx.extraHead ?? ""}`,
        reloads: ctx.requestUrl.searchParams.has("_leaf-reload"),
        htmlAttributes: {
          ...(baseDelivery.htmlAttributes ?? {}),
          ...(ctx.release === null ? { "data-lf-page-scope": ctx.pageScope } : {}),
          ...(ctx.isSample ? { "data-lf-sample": "", inert: "" } : {}),
        },
        answer: answerBlock,
      },
    });

    return HttpServerResponse.text(html, {
      status: 200,
      contentType: "text/html; charset=utf-8",
      headers: {
        "Leaf-Document": String(revision),
        "Leaf-Layer": artifact.layerIdentity,
      },
    });
  }).pipe(catchRefused(404));
});

const documentRevisionFromReferer = Effect.fnUntraced(function* (
  ctx: PageRequestContext,
  referer: string,
): Effect.fn.Return<number | null, PageSourceError> {
  const activeRev = yield* ctx.source.activeRevision;
  if (!referer) return activeRev;
  const parsed = URL.parse(referer);
  if (parsed === null) return activeRev;
  const stripped = parsed.pathname.startsWith(ctx.pageRoot)
    ? parsed.pathname.slice(ctx.pageRoot.length)
    : parsed.pathname;

  const revMatch = /^\/revisions\/(.+)$/.exec(stripped);
  if (revMatch !== null) {
    const docMatch = REVISION_DOC_RE.exec(revMatch[1]!);
    if (docMatch !== null) {
      const rev = Number.parseInt(docMatch[1]!, 10);
      const revNames = yield* ctx.source.revisionNames;
      if (revNames.get(rev) === revMatch[1]) return rev;
    }
  }
  const verMatch = /^\/versions\/(.+)$/.exec(stripped);
  if (verMatch !== null) {
    const vNumMatch = VERSION_DOC_RE.exec(verMatch[1]!);
    if (vNumMatch !== null) {
      const verMap = yield* ctx.source.versionRevisionsMap;
      const mapped = verMap.get(Number.parseInt(vNumMatch[1]!, 10));
      if (mapped !== undefined) return mapped;
    }
  }
  return activeRev;
});

/** One of the page's files: a request for what the page loads has the copy of the revision
 *  that asked, and the address a link opens (`latest`) the active revision's, where the
 *  page still has the file. A reload repeats the `Referer` of the page the link was
 *  pressed on, so it can't say which. */
export const servePageFile = Effect.fn("assets.servePageFile")(function* (
  logicalPath: string,
  { latest = false }: { readonly latest?: boolean } = {},
): Effect.fn.Return<
  HttpServerResponse.HttpServerResponse,
  PageSourceError,
  PageRequest | HttpServerRequest.HttpServerRequest
> {
  const ctx = yield* PageRequest;
  const request = yield* HttpServerRequest.HttpServerRequest;
  const asking = yield* documentRevisionFromReferer(
    ctx,
    request.headers["referer"] ?? "",
  );
  const active = latest ? yield* ctx.source.activeRevision : asking;
  return yield* Effect.gen(function* () {
    for (const revision of new Set([active, asking])) {
      if (revision === null) continue;
      const artifact = yield* ctx.source.executingFor(revision);
      const customAssetRoot =
        ctx.assetRoot !== undefined ? yield* ctx.assetRoot(revision) : null;
      const assetRoot =
        customAssetRoot ??
        `${ctx.pageRoot.replace(/\/+$/, "")}/${revisionPath(artifact.identity)}`;
      const address = deliveryAddress(ctx.pageRoot, assetRoot);
      const resource = deliveredResource(artifact, logicalPath, address);
      if (resource === undefined) continue;
      // The linking revision's own address, which the files this one loads are beside.
      if (revision !== active) {
        const { search } = new URL(request.url, "http://page");
        return HttpServerResponse.redirect(address(logicalPath) + search, {
          status: 302,
        });
      }
      return yield* resourceResponse(resource, {
        "Leaf-Layer": artifact.layerIdentity,
      });
    }
    return yield* notFound;
  }).pipe(catchRefused(404));
});

export const serveMediaOrDiskPath = Effect.fn("assets.serveMediaOrDiskPath")(function* (
  pathName: string,
): Effect.fn.Return<
  HttpServerResponse.HttpServerResponse,
  PlatformError.PlatformError,
  PageRequest | HttpServerRequest.HttpServerRequest | FileSystem.FileSystem | Path.Path
> {
  const ctx = yield* PageRequest;

  const dataResource = ctx.source.dataResources.get(pathName);
  if (dataResource !== undefined) {
    return yield* resourceResponse(
      dataResource,
      mediaPolicyHeaders(pathName, dataResource.mime),
    );
  }

  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const diskPath = pathService.join(ctx.source.pageDir, pathName.slice(1));
  const resolved = yield* canonicalPath(diskPath).pipe(
    Effect.catchIf(isAbsentError, () => Effect.undefined),
  );
  if (resolved !== undefined && isWithinDir(resolved, ctx.source.pageDir)) {
    const info = yield* statIfExists(resolved);
    if (info?.type === "File") {
      const mime = resourceType(pathName);
      const policy = mediaPolicyHeaders(pathName, mime);
      if (
        mime === "text/css" ||
        (mime === "application/javascript" && pathName.startsWith("/page/"))
      ) {
        const delivered = deliverResource(
          { data: yield* fs.readFile(resolved), mime },
          pathName,
          deliveryAddress(ctx.pageRoot, ctx.pageRoot),
        );
        return yield* resourceResponse(delivered, policy);
      }
      return yield* diskFileResponse(resolved, mime, policy);
    }
  }
  return yield* notFound;
});
