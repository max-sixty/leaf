/**
 * Per-request immutable context, query parameter parsers, and typed JSON
 * request/response Schema codecs shared by `server/serving/{routes,assets,sse,page-server}.ts`.
 */
import { Context, type Deferred, Effect, Result, Schema } from "effect";
import { type Headers, type HttpServerRequest, HttpServerResponse } from "effect/http";
import { homeDir } from "../platform/fs-ops";
import { RefusedError } from "../platform/refusals";
import type { PageSource, PageSourceError } from "./page-source";
import type { ServingRuntimeService } from "./runtime";
import type { SampleRegistry } from "./samples";
import { parsePostedJson, readBoundedBody } from "./security";

type PageServerMode = "live" | "preview" | "publication";

export interface PageRequestContext {
  readonly source: PageSource;
  readonly ownerSource: PageSource;
  readonly liveSamples: SampleRegistry;
  readonly mode: PageServerMode;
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
  readonly noteEventFindings: ((codes: ReadonlyArray<string>) => void) | undefined;
  readonly extraHead?: string | undefined;
  readonly extraDeliveryHeaders?: Readonly<Record<string, string>> | undefined;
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

// --- Typed JSON response & request Schemas ---

const ErrorResponseSchema = Schema.Struct({
  error: Schema.String,
});

export const MediaUploadResponseSchema = Schema.Struct({
  path: Schema.String,
});

export const SampleCreateResponseSchema = Schema.Struct({
  url: Schema.String,
  page: Schema.String,
});

export const SampleReleaseResponseSchema = Schema.Struct({
  released: Schema.Literal(true),
});

export const SamplePostSchema = Schema.Union([
  Schema.Struct({
    template: Schema.String.check(Schema.isNonEmpty()),
    message: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isNonEmpty()))),
    source: Schema.optional(Schema.Null),
  }),
  Schema.Struct({
    source: Schema.String.check(Schema.isNonEmpty()),
    template: Schema.optional(Schema.Null),
    message: Schema.optional(Schema.Null),
  }),
]);

export const schemaJsonResponse =
  <A, I>(schema: Schema.Codec<A, I>) =>
  (
    body: A,
    options?: {
      readonly status?: number;
      readonly headers?: Readonly<Record<string, string>>;
    },
  ): Effect.Effect<HttpServerResponse.HttpServerResponse> =>
    HttpServerResponse.schemaJson(schema)(body, options).pipe(Effect.orDie);

const encodeErrorResponse = schemaJsonResponse(ErrorResponseSchema);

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
  encodeErrorResponse(
    { error },
    { status, ...(close ? { headers: { Connection: "close" } } : {}) },
  );

export const notFound: Effect.Effect<HttpServerResponse.HttpServerResponse> = jsonError(
  "not found",
  404,
);

/** What failed, with the cause it wraps, such as the system's "no space left on device". */
export const errorMessage = (error: unknown): string => {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause === undefined ? "" : errorMessage(error.cause);
  return error.message.includes(cause) ? error.message : `${error.message}: ${cause}`;
};

/** An error's words as a browser reads them, which name no folder of the machine's. */
export const browserWords = (text: string, pageDir: string): string =>
  text
    .replaceAll(`${pageDir}/`, "")
    .replaceAll(pageDir, "this page")
    .replaceAll(`${homeDir()}/`, "~/");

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

export const requireViewRevision = (
  searchParams: URLSearchParams,
  headers: Headers.Headers,
): Result.Result<number, string> => {
  const parsed = requestedViewRevision(searchParams, headers);
  if (Result.isFailure(parsed)) return Result.fail(parsed.failure);
  return parsed.success !== undefined
    ? Result.succeed(parsed.success)
    : Result.fail("view revision is required");
};

export const readJsonBody = Effect.fnUntraced(function* (
  request: HttpServerRequest.HttpServerRequest,
): Effect.fn.Return<Result.Result<Record<string, unknown>, string>> {
  const raw = yield* readBoundedBody(request);
  return parsePostedJson(raw, request.headers["content-type"] ?? "");
});

export const readJsonPost = Effect.fnUntraced(function* (
  request: HttpServerRequest.HttpServerRequest,
): Effect.fn.Return<
  Result.Result<Record<string, unknown>, HttpServerResponse.HttpServerResponse>
> {
  const parsed = yield* readJsonBody(request);
  if (Result.isFailure(parsed)) {
    return Result.fail(yield* jsonError(parsed.failure, 400));
  }
  return Result.succeed(parsed.success);
});
