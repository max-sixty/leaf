/**
 * Document composition, immutable/page file resolution, and HTTP 206 Range
 * asset delivery for `PageServer`.
 */
import { Effect, FileSystem, Path, PlatformError } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { MEDIA_DIR, MEDIA_TYPES, resourceType } from "../source/urls";
import {
  canonicalPath,
  isAbsentError,
  isWithinDir,
  statIfExists,
} from "../storage/files";
import {
  PageRequest,
  type PageRequestContext,
  jsonError,
  notFound,
} from "./context";
import {
  IMMUTABLE_CACHE_CONTROL,
  composeDocument,
  deliverResource,
  deliveredResource,
  deliveryAddress,
  jsonScript,
  pageDelivery,
  runtimeElement,
} from "./delivery";
import type { ServingResource } from "./runtime";

export const REVISION_DOC_RE = /^r([1-9][0-9]*)-[a-f0-9]{16}\.html$/;
export const VERSION_DOC_RE = /^v([1-9][0-9]*)\.html$/;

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

export const resourceResponse = (
  resource: ServingResource,
  extraHeaders?: Readonly<Record<string, string>>,
): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.uint8Array(resource.data, {
    status: 200,
    contentType: formatContentType(resource.mime),
    headers: extraHeaders,
  });

/**
 * Serve one regular disk file with optional single-range HTTP 206 support
 * (`Range: bytes=start-end`) via async `Bun.file().slice()` without loading
 * the entire file.
 */
const serveDiskFileWithRange = Effect.fn("assets.serveDiskFileWithRange")(
  function* (
    diskPath: string,
    mime: string,
    rangeHeader: string | undefined,
    extraHeaders?: Readonly<Record<string, string>>,
  ): Effect.fn.Return<
    HttpServerResponse.HttpServerResponse,
    PlatformError.PlatformError,
    FileSystem.FileSystem
  > {
    const fs = yield* FileSystem.FileSystem;
    const info = yield* statIfExists(diskPath);
    if (info?.type !== "File") return yield* notFound;
    const total = Number(info.size);

    if (rangeHeader !== undefined && total > 0) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (match !== null) {
        const rawStart = match[1] ?? "";
        const rawEnd = match[2] ?? "";
        let start: number;
        let end: number;
        if (rawStart === "" && rawEnd !== "") {
          const suffix = Number.parseInt(rawEnd, 10);
          start = Math.max(0, total - suffix);
          end = total - 1;
        } else {
          start = rawStart !== "" ? Number.parseInt(rawStart, 10) : 0;
          end =
            rawEnd !== ""
              ? Math.min(total - 1, Number.parseInt(rawEnd, 10))
              : total - 1;
        }
        if (
          !Number.isFinite(start) ||
          !Number.isFinite(end) ||
          start < 0 ||
          start >= total ||
          start > end
        ) {
          return HttpServerResponse.empty({
            status: 416,
            headers: { "Content-Range": `bytes */${total}` },
          });
        }
        const slice = yield* Effect.tryPromise({
          try: () => Bun.file(diskPath).slice(start, end + 1).bytes(),
          catch: (cause) =>
            PlatformError.systemError({
              _tag: "Unknown",
              module: "FileSystem",
              method: "readRange",
              pathOrDescriptor: diskPath,
              cause,
            }),
        });
        return HttpServerResponse.uint8Array(slice, {
          status: 206,
          contentType: formatContentType(mime),
          headers: {
            "Accept-Ranges": "bytes",
            "Content-Range": `bytes ${start}-${end}/${total}`,
            ...(extraHeaders ?? {}),
          },
        });
      }
    }

    const bytes = yield* fs.readFile(diskPath);
    return HttpServerResponse.uint8Array(bytes, {
      status: 200,
      contentType: formatContentType(mime),
      headers: {
        "Accept-Ranges": "bytes",
        ...(extraHeaders ?? {}),
      },
    });
  },
);

export const serveDocument = Effect.fn("assets.serveDocument")(function* (
  revision: number,
  version: number | null,
  precomputedAnswer?: readonly [number, Readonly<Record<string, unknown>>],
): Effect.fn.Return<
  HttpServerResponse.HttpServerResponse,
  never,
  PageRequest | HttpServerRequest.HttpServerRequest
> {
  const ctx = yield* PageRequest;
  const request = yield* HttpServerRequest.HttpServerRequest;
  const execResult = yield* ctx.source.executingFor(revision).pipe(Effect.result);
  if (execResult._tag === "Failure") {
    const msg =
      execResult.failure instanceof Error
        ? execResult.failure.message
        : String(execResult.failure);
    return yield* jsonError(msg, 404);
  }
  const artifact = execResult.success;
  ctx.meta.responseLayer = artifact.layerIdentity;

  const assetRoot = `${ctx.pageRoot.replace(/\/+$/, "")}/revisions/${artifact.identity}`;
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
    marks: artifact.marks,
  });

  const drafts = yield* ctx.source.drafts.pipe(
    Effect.orElseSucceed(() => ({ store: "", version: 0, drafts: {} })),
  );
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
      const stateRes = yield* ctx.source.stateFor(revision).pipe(Effect.result);
      if (stateRes._tag === "Success") {
        status = 200;
        body = yield* ctx.source.formatStateDelivery(stateRes.success, {
          heldBasis: request.headers["leaf-held-basis"],
          heldDataVersion: request.headers["leaf-data-version"],
        });
      } else {
        status = 500;
        body = {
          error:
            stateRes.failure instanceof Error
              ? stateRes.failure.message
              : String(stateRes.failure),
        };
      }
    }
    answerBlock = {
      status,
      headers: {
        "Leaf-Layer": artifact.layerIdentity,
        "Leaf-Server": ctx.serverId,
        ...(ctx.release === null
          ? { "Leaf-Runtime": ctx.runtime.identity }
          : {}),
      },
      body,
    };
  }

  const html = composeDocument({
    document: artifact.document,
    revision,
    version,
    executable: artifact.executable,
    resources: artifact.resources,
    registry: artifact.registry,
    delivery: {
      ...baseDelivery,
      head: draftsTag,
      holdsPreviousPage: ctx.requestUrl.searchParams.has("_leaf-revision"),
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
});

const documentRevisionFromReferer = Effect.fnUntraced(function* (
  ctx: PageRequestContext,
  referer: string,
): Effect.fn.Return<number | null> {
  const activeRev = yield* ctx.source.activeRevision.pipe(
    Effect.orElseSucceed(() => null),
  );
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
      const revNames = yield* ctx.source.revisionNames.pipe(
        Effect.orElseSucceed(() => new Map<number, string>()),
      );
      if (revNames.get(rev) === revMatch[1]) return rev;
    }
  }
  const verMatch = /^\/versions\/(.+)$/.exec(stripped);
  if (verMatch !== null) {
    const vNumMatch = VERSION_DOC_RE.exec(verMatch[1]!);
    if (vNumMatch !== null) {
      const verMap = yield* ctx.source.versionRevisionsMap.pipe(
        Effect.orElseSucceed(() => new Map<number, number>()),
      );
      const mapped = verMap.get(Number.parseInt(vNumMatch[1]!, 10));
      if (mapped !== undefined) return mapped;
    }
  }
  return activeRev;
});

export const servePageFile = Effect.fn("assets.servePageFile")(function* (
  logicalPath: string,
): Effect.fn.Return<
  HttpServerResponse.HttpServerResponse,
  never,
  PageRequest | HttpServerRequest.HttpServerRequest
> {
  const ctx = yield* PageRequest;
  const request = yield* HttpServerRequest.HttpServerRequest;
  const revision = yield* documentRevisionFromReferer(
    ctx,
    request.headers["referer"] ?? "",
  );
  if (revision === null) return yield* notFound;
  const execResult = yield* ctx.source.executingFor(revision).pipe(Effect.result);
  if (execResult._tag === "Failure") return yield* notFound;
  const artifact = execResult.success;
  const assetRoot = `${ctx.pageRoot.replace(/\/+$/, "")}/revisions/${artifact.identity}`;
  const resource = deliveredResource(
    artifact,
    logicalPath,
    deliveryAddress(ctx.pageRoot, assetRoot),
  );
  if (resource === undefined) return yield* notFound;
  ctx.meta.responseLayer = artifact.layerIdentity;
  ctx.meta.housekeeping = true;
  return HttpServerResponse.setHeader(
    resourceResponse(resource),
    "Leaf-Layer",
    artifact.layerIdentity,
  );
});

export const serveMediaOrDiskPath = Effect.fn("assets.serveMediaOrDiskPath")(
  function* (
    pathName: string,
  ): Effect.fn.Return<
    HttpServerResponse.HttpServerResponse,
    PlatformError.PlatformError,
    | PageRequest
    | HttpServerRequest.HttpServerRequest
    | FileSystem.FileSystem
    | Path.Path
  > {
    const ctx = yield* PageRequest;
    const request = yield* HttpServerRequest.HttpServerRequest;

    const dataResource = ctx.source.dataResources.get(pathName);
    if (dataResource !== undefined) {
      ctx.meta.housekeeping = true;
      return resourceResponse(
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
        ctx.meta.housekeeping = true;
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
          return resourceResponse(delivered, policy);
        }
        return yield* serveDiskFileWithRange(
          resolved,
          mime,
          request.headers["range"],
          policy,
        );
      }
    }
    return yield* notFound;
  },
);
