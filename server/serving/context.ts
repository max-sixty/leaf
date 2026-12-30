/**
 * Per-request immutable context, early HTTP rejection helpers, query parameter
 * parsers, and JSON request/response helpers shared by `server/serving/` and
 * `worker/server/`.
 */
import { Context, type Deferred, Effect, Predicate, Result, Schema } from "effect";
import { type Headers, HttpServerRequest, HttpServerResponse } from "effect/http";
import { homeDir } from "../platform/fs-ops";
import { RefusedError, errorMessage } from "../platform/refusals";
import type { RunScript } from "./event-endpoint";
import type { PageSource, PageSourceError } from "./page-source";
import type { ServingRuntimeService } from "./runtime";
import type { SampleRegistry } from "./samples";
import { READ_ONLY_MESSAGE, parsePostedJson, readBoundedBody } from "./security";

export interface PageRequestContext {
  readonly source: PageSource;
  readonly ownerSource: PageSource;
  readonly liveSamples: SampleRegistry;
  readonly pageRoot: string;
  readonly ownerRoot: string;
  readonly pageScope: string;
  readonly isSample: boolean;
  readonly keyed: boolean;
  readonly release: string | null;
  readonly requestUrl: URL;
  readonly runtime: ServingRuntimeService;
  readonly serverId: string;
  readonly token: string;
  readonly shutdownSignal: Deferred.Deferred<void>;
  /** Runs the scripts of the page's packages, on the server of a page the user keeps. A
   *  preview, a sample, a copy and a hosted page have none, so a press there runs none. */
  readonly runScript?: RunScript | undefined;
  /** Says that a browser is still there, for a response that outlasts its request. */
  readonly noteRequest?: Effect.Effect<void> | undefined;
  readonly noteEventFindings: ((codes: ReadonlyArray<string>) => void) | undefined;
  readonly extraHead?: string | undefined;
  readonly assetRoot?:
    | ((revision: number) => Effect.Effect<string | null, PageSourceError>)
    | undefined;
  readonly onFault?: ((error: unknown) => Effect.Effect<void>) | undefined;
  readonly dispatch: (
    ctx: PageRequestContext,
    request: HttpServerRequest.HttpServerRequest,
  ) => Effect.Effect<HttpServerResponse.HttpServerResponse>;
}

export class PageRequest extends Context.Service<PageRequest, PageRequestContext>()(
  "leaf/server/serving/PageRequest",
) {}

// --- JSON response & early-rejection helpers ---

export const jsonOk = (
  body: unknown,
  status = 200,
  headers?: Readonly<Record<string, string>>,
) => HttpServerResponse.jsonUnsafe(body, { status, ...(headers ? { headers } : {}) });

export const jsonError = (
  error: string,
  status: number,
  close = false,
): Effect.Effect<HttpServerResponse.HttpServerResponse> =>
  Effect.succeed(
    jsonOk({ error }, status, close ? { Connection: "close" } : undefined),
  );

/** Fail a route handler early with a `{ error }` JSON `HttpServerResponse`. */
export const httpError = (
  message: string,
  status: number,
): Effect.Effect<never, HttpServerResponse.HttpServerResponse> =>
  Effect.fail(jsonOk({ error: message }, status));

export const fromValidation = <A>(
  result: Result.Result<A, string>,
): Effect.Effect<A, HttpServerResponse.HttpServerResponse> =>
  Result.isSuccess(result)
    ? Effect.succeed(result.success)
    : httpError(result.failure, 400);

export const notFound: Effect.Effect<HttpServerResponse.HttpServerResponse> = jsonError(
  "not found",
  404,
);

export const emptyPlain204 = HttpServerResponse.empty({
  status: 204,
  headers: { "Content-Type": "text/plain" },
});

/** An error's words as a browser reads them, naming the page by its folder's own name. */
export const browserWords = (text: string, pageDir: string): string =>
  text
    .replaceAll(`${pageDir}/`, "")
    .replaceAll(pageDir, pageDir.slice(pageDir.lastIndexOf("/") + 1))
    .replaceAll(`${homeDir()}/`, "~/");

/** Rewrite host paths in every string leaf of a structured JSON value. */
export const browserWordsValue = <A>(value: A, pageDir: string): A => {
  if (typeof value === "string") return browserWords(value, pageDir) as A;
  if (Array.isArray(value)) {
    return value.map((item) => browserWordsValue(item, pageDir)) as A;
  }
  if (Predicate.isObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = browserWordsValue(item, pageDir);
    }
    return out as A;
  }
  return value;
};

/** What failed, as a browser reads it. */
export const browserFault = (error: unknown, pageDir: string): string =>
  browserWords(errorMessage(error), pageDir);

export const catchRefused =
  (status = 400) =>
  <E, R>(effect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
    Effect.catchIf(
      effect,
      (err): err is Extract<E, RefusedError> => err instanceof RefusedError,
      (err) =>
        PageRequest.use(({ source }) =>
          jsonError(browserWords(err.reason, source.pageDir), status),
        ),
      (other) => Effect.fail(other),
    );

export const parseQueryInt = (
  raw: string,
  name: string,
  minimum: number,
): Result.Result<number, string> => {
  const bound = minimum === 1 ? "positive" : "non-negative";
  if (!/^-?[0-9]+$/.test(raw)) {
    return Result.fail(`${name} must be a ${bound} integer`);
  }
  const value = Number.parseInt(raw, 10);
  return Number.isSafeInteger(value) && value >= minimum
    ? Result.succeed(value)
    : Result.fail(`${name} must be a ${bound} integer`);
};

export const requestedViewRevision = (
  searchParams: URLSearchParams,
  headers: Headers.Headers,
): Result.Result<number | undefined, string> => {
  const raw =
    searchParams.getAll("revision").at(-1) || headers["leaf-view-revision"] || "";
  return raw ? parseQueryInt(raw, "view revision", 1) : Result.succeed(undefined);
};

export const decodeViewRevision = Effect.gen(function* () {
  const ctx = yield* PageRequest;
  const request = yield* HttpServerRequest.HttpServerRequest;
  return yield* fromValidation(
    requestedViewRevision(ctx.requestUrl.searchParams, request.headers),
  );
});

export const requireViewRevision = Effect.filterOrFail(
  decodeViewRevision,
  (rev): rev is number => rev !== undefined,
  () => jsonOk({ error: "view revision is required" }, 400),
);

export const requireWritable = PageRequest.use((ctx) =>
  ctx.source.writable ? Effect.succeed(ctx) : httpError(READ_ONLY_MESSAGE, 403),
);

export const requireLivePage = (message: string) =>
  PageRequest.use((ctx) =>
    !ctx.isSample && ctx.source.writable
      ? Effect.succeed(ctx)
      : httpError(message, 403),
  );

export const readJsonBody = Effect.fnUntraced(function* (
  request: HttpServerRequest.HttpServerRequest,
): Effect.fn.Return<Result.Result<Record<string, unknown>, string>> {
  const raw = yield* readBoundedBody(request);
  return parsePostedJson(raw, request.headers["content-type"] ?? "");
});

/** Decode a bounded JSON object POST body, failing with a 400 response on error. */
export const decodeJsonObject = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  return yield* fromValidation(yield* readJsonBody(request));
});

/** Decode and Schema-validate a bounded JSON object POST body, failing with a 400 response. */
export const decodeJsonSchema = <A, I>(
  schema: Schema.Codec<A, I>,
  invalidMessage: string,
): Effect.Effect<
  A,
  HttpServerResponse.HttpServerResponse,
  HttpServerRequest.HttpServerRequest
> =>
  Effect.flatMap(decodeJsonObject, (parsed) => {
    const decoded = Schema.decodeUnknownResult(schema)(parsed);
    return Result.isSuccess(decoded)
      ? Effect.succeed(decoded.success)
      : httpError(invalidMessage, 400);
  });
