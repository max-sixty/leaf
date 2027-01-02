/**
 * Per-request immutable context, early HTTP rejection helpers, query parameter
 * parsers, and JSON request/response helpers shared by `server/serving/` and
 * `worker/server/`.
 */
import {
  Context,
  type Deferred,
  Effect,
  type PlatformError,
  Predicate,
  Result,
  Schema,
  type SchemaAST,
  type Scope,
  Stream,
} from "effect";
import { type Headers, HttpServerRequest, HttpServerResponse } from "effect/http";
import { homeDir } from "../platform/fs-ops";
import { RefusedError, errorMessage } from "../platform/refusals";
import type { ScriptRun } from "../source/registry";
import type { PageSource, PageSourceError } from "./page-source";
import type { ServingRuntimeService } from "./runtime";
import type { SampleRegistry } from "./samples";
import { BODY_TOO_LARGE, READ_ONLY_MESSAGE, requireJsonContentType } from "./security";
import { type ServedFoundPage, ServedRefusal } from "./served-state";

/** Start the script of the package declaring `run.tag` for the logged event `id`. */
export type RunScript = (run: ScriptRun, id: string) => Effect.Effect<void>;

/** Looks through this machine's pages for one, and opens one whose server has ended. */
export interface PageFinder {
  readonly find: (
    query: string,
  ) => Effect.Effect<ReadonlyArray<ServedFoundPage>, PlatformError.PlatformError>;
  /** The address the page named `key` is served at. */
  readonly open: (key: string) => Effect.Effect<string, RefusedError | PageSourceError>;
}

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
  /** Given where `runScript` is, since a copy of a page stands apart from the machine. */
  readonly finder?: PageFinder | undefined;
  /** Says that a browser is still there, for a response that outlasts its request. */
  readonly noteRequest?: Effect.Effect<void> | undefined;
  /** Holds `viewer.lock` for its scope, on a request from a tab to this machine's server. */
  readonly holdViewer?: Effect.Effect<void, never, Scope.Scope> | undefined;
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

/** Whether a browser opening a tab, or a frame, sent the request. */
export const requestOpensTab = ({
  method,
  headers,
}: HttpServerRequest.HttpServerRequest): boolean =>
  (method === "GET" || method === "HEAD") &&
  (headers["accept"] ?? "").includes("text/html");

// --- JSON response & early-rejection helpers ---

export const jsonOk = (
  body: unknown,
  status = 200,
  headers?: Readonly<Record<string, string>>,
) => HttpServerResponse.jsonUnsafe(body, { status, ...(headers ? { headers } : {}) });

/**
 * Compile-time-checked JSON response builder for `schema` with zero runtime
 * encoding overhead. Response shape drift fails TypeScript compilation.
 */
export const jsonFor = <S extends Schema.Top>(
  _schema: S,
  body: S["Type"],
  status = 200,
  headers?: Readonly<Record<string, string>>,
): HttpServerResponse.HttpServerResponse => jsonOk(body, status, headers);

export const jsonError = (
  error: string,
  status: number,
  close = false,
): Effect.Effect<HttpServerResponse.HttpServerResponse> =>
  Effect.succeed(
    jsonFor(
      ServedRefusal,
      { error },
      status,
      close ? { Connection: "close" } : undefined,
    ),
  );

/** Fail a route handler early with a `{ error }` JSON `HttpServerResponse`. */
export const httpError = (
  message: string,
  status: number,
): Effect.Effect<never, HttpServerResponse.HttpServerResponse> =>
  Effect.fail(jsonFor(ServedRefusal, { error: message }, status));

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

const JsonObjectSchema = Schema.Record(Schema.String, Schema.Unknown);

export interface JsonBodyFailure {
  readonly status: 400 | 413 | 415;
  readonly message: string;
}

const readJsonSchema = <S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
  invalidMessage: string | ((error: Schema.SchemaError) => string),
  options?: SchemaAST.ParseOptions,
): Effect.Effect<S["Type"], JsonBodyFailure, HttpServerRequest.HttpServerRequest> =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const ct = requireJsonContentType(request.headers["content-type"]);
    if (Result.isFailure(ct)) {
      return yield* Effect.fail<JsonBodyFailure>({ status: 415, message: ct.failure });
    }
    return yield* HttpServerRequest.schemaBodyJson(schema, options).pipe(
      Effect.catch((error): Effect.Effect<never, JsonBodyFailure> => {
        if (error._tag === "SchemaError") {
          return Effect.fail({
            status: 400,
            message:
              typeof invalidMessage === "function"
                ? invalidMessage(error)
                : invalidMessage,
          });
        }
        if (
          error.reason._tag === "RequestParseError" &&
          error.reason.reason === "BodyTooLarge"
        ) {
          // Effect refuses `Content-Length` > `MaxBodySize` without reading the body,
          // which can stall browsers (observed in WebKit) waiting to finish sending.
          return Stream.runDrain(request.stream).pipe(
            Effect.ignore,
            Effect.andThen(
              Effect.fail<JsonBodyFailure>({ status: 413, message: BODY_TOO_LARGE }),
            ),
          );
        }
        return Effect.fail({ status: 400, message: "invalid JSON" });
      }),
    );
  });

/**
 * Decode a JSON object POST body under `requireJsonContentType` and
 * `HttpServerRequest.MaxBodySize`, returning structured `{ status, message }`
 * failures so `/api/event` can emit final refusals.
 */
export const readJsonObject: Effect.Effect<
  Record<string, unknown>,
  JsonBodyFailure,
  HttpServerRequest.HttpServerRequest
> = readJsonSchema(JsonObjectSchema, "request body must be a JSON object");

/**
 * Enforce `application/json`, bound body size via `HttpServerRequest.MaxBodySize`,
 * and Schema-validate a JSON POST body, failing with `415`/`413`/`400` JSON.
 */
export const decodeJsonSchema = <
  S extends Schema.Top & { readonly DecodingServices: never },
>(
  schema: S,
  invalidMessage: string | ((error: Schema.SchemaError) => string),
  options?: SchemaAST.ParseOptions,
): Effect.Effect<
  S["Type"],
  HttpServerResponse.HttpServerResponse,
  HttpServerRequest.HttpServerRequest
> =>
  readJsonSchema(schema, invalidMessage, options).pipe(
    Effect.mapError(({ status, message }) =>
      jsonFor(
        ServedRefusal,
        { error: message },
        status,
        status === 413 ? { Connection: "close" } : undefined,
      ),
    ),
  );
