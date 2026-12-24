/**
 * Per-request service context, query parameter parsers, and typed JSON
 * request/response Schema codecs shared by `server/serving/{routes,assets,sse,page-server}.ts`.
 */
import {
  Context,
  type Deferred,
  Effect,
  type FileSystem,
  type Path,
  type PlatformError,
  type Ref,
  Result,
  Schema,
} from "effect";
import {
  type Headers,
  type HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { RefusedError } from "../platform/refusals";
import { eventRejection } from "./event-endpoint";
import type { PageSource, SnapshotSourceInput } from "./page-source";
import type { ServingRuntimeService } from "./runtime";
import type { SampleRegistry } from "./samples";
import { parsePostedJson, readBoundedBody } from "./security";

export type PageServerMode = "live" | "preview" | "publication";

export interface RequestMeta {
  responseLayer: string;
  housekeeping: boolean;
  bodyUnread: boolean;
  eventRefusalCodes: ReadonlyArray<string> | undefined;
  speaksEvents: boolean;
  postedAttempt: Readonly<Record<string, unknown>>;
}

export interface SnapshotSampleNode {
  readonly source: PageSource;
  readonly snapshotSamples: Map<string, SnapshotSampleNode>;
}

export interface PageRequestContext {
  readonly source: PageSource;
  readonly ownerSource: PageSource;
  readonly liveSamples: SampleRegistry;
  readonly snapshotSamples: Map<string, SnapshotSampleNode>;
  readonly sampleSources: Ref.Ref<Map<string, PageSource>>;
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
  readonly onAdmitted: Effect.Effect<void> | undefined;
  readonly createSnapshotSample:
    | ((req: {
        readonly revision: number;
        readonly template?: string | undefined;
        readonly source?: string | undefined;
        readonly message?: string | undefined;
      }) => Effect.Effect<
        SnapshotSourceInput,
        RefusedError | PlatformError.PlatformError,
        FileSystem.FileSystem | Path.Path
      >)
    | undefined;
  readonly meta: RequestMeta;
  readonly dispatch: (
    ctx: PageRequestContext,
    request: HttpServerRequest.HttpServerRequest,
  ) => Effect.Effect<HttpServerResponse.HttpServerResponse>;
  readonly makeChildLiveSource: (
    childDir: string,
  ) => Effect.Effect<PageSource, RefusedError | PlatformError.PlatformError>;
}

export class PageRequest extends Context.Service<
  PageRequest,
  PageRequestContext
>()("leaf/server/serving/PageRequest") {}

// --- Typed JSON response & request Schemas ---

const ErrorResponseSchema = Schema.Struct({
  error: Schema.String,
});

export const HealthResponseSchema = Schema.Struct({
  ok: Schema.Literal(true),
  mode: Schema.Literals(["live", "preview", "publication"]),
  server_id: Schema.String,
  runtime: Schema.String,
});

export const NudgeResponseSchema = Schema.Struct({
  ok: Schema.Literal(true),
});

export const StopResponseSchema = Schema.Struct({
  stopping: Schema.Literal(true),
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
    message: Schema.optional(
      Schema.NullOr(Schema.String.check(Schema.isNonEmpty())),
    ),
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

export const jsonOk = (body: unknown, status = 200) =>
  HttpServerResponse.jsonUnsafe(body, { status });

export const jsonError = (
  error: string,
  status: number,
  close = false,
): Effect.Effect<HttpServerResponse.HttpServerResponse> =>
  encodeErrorResponse(
    { error },
    { status, ...(close ? { headers: { Connection: "close" } } : {}) },
  );

export const notFound: Effect.Effect<HttpServerResponse.HttpServerResponse> =
  jsonError("not found", 404);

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

export const refuseForContext = (
  ctx: PageRequestContext,
  error: string,
  status = 400,
): Effect.Effect<HttpServerResponse.HttpServerResponse> => {
  if (ctx.meta.speaksEvents) {
    const [st, body] = eventRejection(
      ctx.meta.postedAttempt,
      new RefusedError({ reason: error }),
      status,
    );
    ctx.meta.eventRefusalCodes = body.findings.map((f) => f.code);
    return Effect.succeed(jsonOk(body, st));
  }
  return jsonError(error, status);
};

export const readJsonPost = Effect.fnUntraced(function* (
  ctx: PageRequestContext,
  request: HttpServerRequest.HttpServerRequest,
): Effect.fn.Return<
  Result.Result<Record<string, unknown>, HttpServerResponse.HttpServerResponse>
> {
  const raw = yield* readBoundedBody(request);
  const parsed = parsePostedJson(raw, request.headers["content-type"] ?? "");
  if (Result.isFailure(parsed)) {
    return Result.fail(yield* refuseForContext(ctx, parsed.failure, 400));
  }
  ctx.meta.postedAttempt = parsed.success;
  return Result.succeed(parsed.success);
});
