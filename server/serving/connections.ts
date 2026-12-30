/**
 * Host-granted authenticated HTTPS reads for page-authored integrations.
 *
 * Grants live under `<state-home>/http-connections/<page-key>.json` (`0600`),
 * outside page files, revisions, exports, and the event log. Allowance is
 * debited under a cross-process lock before I/O, redirects are refused,
 * responses are capped at 1 MiB, and a request ends once its upstream sends nothing for 15 seconds.
 */
import { BunHttpClient } from "@effect/platform-bun";
import {
  Bytes,
  Context,
  Data,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Path,
  type PlatformError,
  Result,
  Schema,
  Stream,
} from "effect";
import { HttpClient, HttpClientRequest, type HttpClientResponse } from "effect/http";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { readEnv } from "../platform/util";
import { decodeUtf8Strict } from "../source/urls";
import { canonicalPath } from "../storage/files";
import { defineRecord } from "../storage/records";
import type { RecordCorruptError } from "../platform/refusals";
import { pageKeyOfCanonical, stateHomeRoot } from "../storage/state-home";

const MAX_RESPONSE_BYTES = 1024 * 1024;
/** How long an upstream may send nothing; a slow answer that keeps arriving is read whole. */
const SILENCE_LIMIT = Duration.seconds(15);
const NAME_RE = /^[A-Za-z][A-Za-z0-9_-]*$/;
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const HEADER_NAME_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const FORBIDDEN_HEADERS: ReadonlySet<string> = new Set([
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
  "proxy-authorization",
]);
const ALLOWED_RESPONSE_HEADERS: ReadonlySet<string> = new Set([
  "content-type",
  "link",
  "etag",
  "last-modified",
  "retry-after",
]);

const ConnectionGrantSchema = Schema.Struct({
  origin: Schema.String,
  credential: Schema.String,
  header: Schema.String,
  prefix: Schema.String,
  remaining: Schema.Finite.check(Schema.isInt()).check(
    Schema.isGreaterThanOrEqualTo(0),
  ),
});

export type ConnectionGrant = typeof ConnectionGrantSchema.Type;

const ConnectionsRecordSchema = Schema.Struct({
  page: Schema.String,
  connections: Schema.Record(Schema.String, ConnectionGrantSchema),
});

type ConnectionsRecord = typeof ConnectionsRecordSchema.Type;

const CONNECTIONS_RECORD = defineRecord({
  kind: "http-connections",
  schema: ConnectionsRecordSchema,
  mode: 0o600,
});

export class ConnectionError extends Data.TaggedError("ConnectionError")<{
  readonly reason: string;
  readonly status: number;
}> {}

const hasControlOrNonAscii = (text: string): boolean => {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 32 || code > 126) return true;
  }
  return false;
};

const hasControlOrWhitespace = (text: string): boolean => {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 32 || /\s/.test(text[i]!)) return true;
  }
  return false;
};

const validateName = (name: string): Effect.Effect<void, ConnectionError> =>
  NAME_RE.test(name)
    ? Effect.void
    : Effect.fail(
        new ConnectionError({
          reason:
            "Connection names must start with a letter and use letters, digits, _ or -.",
          status: 400,
        }),
      );

const validateOrigin = (origin: string): Effect.Effect<string, ConnectionError> => {
  if (hasControlOrWhitespace(origin)) {
    return Effect.fail(
      new ConnectionError({
        reason: "Grant an HTTPS origin without credentials, path, query or fragment.",
        status: 400,
      }),
    );
  }
  const parsed = URL.parse(origin);
  const valid =
    parsed !== null &&
    parsed.protocol === "https:" &&
    parsed.hostname.length > 0 &&
    parsed.username === "" &&
    parsed.password === "" &&
    (parsed.pathname === "" || parsed.pathname === "/") &&
    parsed.search === "" &&
    parsed.hash === "" &&
    parsed.port !== "0";
  if (!valid || parsed === null) {
    return Effect.fail(
      new ConnectionError({
        reason: "Grant an HTTPS origin without credentials, path, query or fragment.",
        status: 400,
      }),
    );
  }
  return Effect.succeed(`https://${parsed.host}`);
};

const recordPaths = Effect.fnUntraced(function* (pageDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const canonicalDir = yield* canonicalPath(pageDir);
  const dir = pathService.join(yield* stateHomeRoot(), "http-connections");
  yield* fs.makeDirectory(dir, { recursive: true, mode: 0o700 });
  yield* fs.chmod(dir, 0o700).pipe(Effect.ignore);
  const key = pageKeyOfCanonical(canonicalDir);
  return {
    canonicalDir,
    recordPath: pathService.join(dir, `${key}.json`),
    lockPath: pathService.join(dir, `${key}.lock`),
  };
});

const readConnections = Effect.fnUntraced(function* (
  canonicalDir: string,
  recordPath: string,
): Effect.fn.Return<
  { page: string; connections: Record<string, ConnectionGrant> },
  RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const stored = yield* CONNECTIONS_RECORD.readStrict(recordPath);
  if (stored === undefined) {
    return { page: canonicalDir, connections: {} };
  }
  return { page: stored.page, connections: { ...stored.connections } };
});

export interface BindConnectionOptions {
  readonly credentialEnv: string;
  readonly header?: string | undefined;
  readonly prefix?: string | undefined;
  readonly maxRequests?: number | undefined;
}

export interface BoundConnectionSummary {
  readonly name: string;
  readonly origin: string;
  readonly header: string;
  readonly prefix: string;
  readonly remaining: number;
}

/** Grant authenticated GET access and renew this connection's allowance. */
export const bindConnection = Effect.fn("connections.bindConnection")(function* (
  pageDir: string,
  name: string,
  originInput: string,
  options: BindConnectionOptions,
): Effect.fn.Return<
  BoundConnectionSummary,
  | ConnectionError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  yield* validateName(name);
  const origin = yield* validateOrigin(originInput);
  const header = options.header ?? "Authorization";
  const prefix = options.prefix ?? "Bearer ";
  const maxRequests = options.maxRequests ?? 200;

  if (!ENV_NAME_RE.test(options.credentialEnv)) {
    return yield* new ConnectionError({
      reason: "--credential-env takes the variable's name, not its value.",
      status: 400,
    });
  }
  if (!HEADER_NAME_RE.test(header) || FORBIDDEN_HEADERS.has(header.toLowerCase())) {
    return yield* new ConnectionError({
      reason:
        "--header takes one header's name, such as X-API-Key, and none that HTTP itself uses, such as Host.",
      status: 400,
    });
  }
  if (hasControlOrNonAscii(prefix)) {
    return yield* new ConnectionError({
      reason: "Credential prefix must contain printable ASCII only.",
      status: 400,
    });
  }
  if (!Number.isInteger(maxRequests) || maxRequests < 1) {
    return yield* new ConnectionError({
      reason: "Request allowance must be positive.",
      status: 400,
    });
  }
  const credential = (yield* readEnv(options.credentialEnv)) ?? "";
  if (credential.length === 0) {
    return yield* new ConnectionError({
      reason:
        "The variable --credential-env names is unset or empty where this command runs.",
      status: 400,
    });
  }
  if (hasControlOrNonAscii(credential)) {
    return yield* new ConnectionError({
      reason: "The credential is not a valid header value.",
      status: 400,
    });
  }

  const grant: ConnectionGrant = {
    origin,
    credential,
    header,
    prefix,
    remaining: maxRequests,
  };
  const { canonicalDir, recordPath, lockPath } = yield* recordPaths(pageDir);
  const fileLock = yield* FileLock;
  yield* fileLock.withLock(lockPath, () =>
    Effect.gen(function* () {
      const stored = yield* readConnections(canonicalDir, recordPath);
      stored.connections[name] = grant;
      yield* CONNECTIONS_RECORD.write(recordPath, stored);
    }),
  );
  return { name, origin, header, prefix, remaining: maxRequests };
});

/** Withdraw a grant. */
export const unbindConnection = Effect.fn("connections.unbindConnection")(function* (
  pageDir: string,
  name: string,
): Effect.fn.Return<
  { readonly name: string; readonly bound: false },
  | ConnectionError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  yield* validateName(name);
  const fileLock = yield* FileLock;
  const { canonicalDir, recordPath, lockPath } = yield* recordPaths(pageDir);
  yield* fileLock.withLock(lockPath, () =>
    Effect.gen(function* () {
      const stored = yield* readConnections(canonicalDir, recordPath);
      delete stored.connections[name];
      yield* CONNECTIONS_RECORD.write(recordPath, stored);
    }),
  );
  return { name, bound: false };
});

/** Remove every stored connection grant for `pageDir`. */
export const clearConnections = Effect.fn("connections.clearConnections")(function* (
  pageDir: string,
): Effect.fn.Return<
  void,
  FileLockError | LockTimeoutError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const fileLock = yield* FileLock;
  const { recordPath, lockPath } = yield* recordPaths(pageDir);
  yield* fileLock.withLock(lockPath, () => CONNECTIONS_RECORD.remove(recordPath));
});

export interface ConnectionFetchResult {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

const readFailed = () =>
  new ConnectionError({ reason: "The upstream HTTPS read failed.", status: 502 });

const ConnectionRequestSchema = Schema.Struct({
  path: Schema.Unknown,
});
const decodeConnectionRequest = Schema.decodeUnknownResult(ConnectionRequestSchema, {
  onExcessProperty: "error",
});

const ConnectionPathSchema = Schema.String.check(
  Schema.makeFilter(
    (relative) =>
      relative.startsWith("/") &&
      !relative.startsWith("//") &&
      !relative.includes("\\") &&
      !relative.includes("#") &&
      !hasControlOrWhitespace(relative),
  ),
);
const decodeConnectionPath = Schema.decodeUnknownResult(ConnectionPathSchema);

/** The body's bytes, failing past the size limit or once the upstream goes silent. */
const readBody = (
  response: HttpClientResponse.HttpClientResponse,
): Effect.Effect<Uint8Array, ConnectionError> =>
  response.stream.pipe(
    Stream.catchIf(
      (err) => err.reason._tag === "EmptyBodyError",
      () => Stream.empty,
    ),
    Stream.mapError(readFailed),
    Stream.timeoutOrElse({
      duration: SILENCE_LIMIT,
      orElse: () => Stream.fail(readFailed()),
    }),
    Stream.runFoldEffect(
      () => ({ chunks: [] as Array<Uint8Array>, total: 0 }),
      (read, chunk) => {
        read.total += chunk.byteLength;
        if (read.total > MAX_RESPONSE_BYTES) {
          return Effect.fail(
            new ConnectionError({
              reason: "The upstream response exceeds 1 MiB.",
              status: 502,
            }),
          );
        }
        read.chunks.push(chunk);
        return Effect.succeed(read);
      },
    ),
    Effect.map(({ chunks }) => Bytes.concat(chunks)),
  );

/** Outgoing `HttpClient` for page-authored HTTPS connections (`redirect: "manual"`). */
export class ConnectionHttpClient extends Context.Service<
  ConnectionHttpClient,
  HttpClient.HttpClient
>()("leaf/server/serving/ConnectionHttpClient") {
  static readonly layer: Layer.Layer<ConnectionHttpClient> = Layer.effect(
    ConnectionHttpClient,
    Effect.map(HttpClient.HttpClient, (client) => client),
  ).pipe(Layer.provide(BunHttpClient.layerOptions({ redirect: "manual" })));
}

/**
 * Perform one granted authenticated HTTPS GET.
 * Debits the connection allowance before I/O and never leaks credentials in
 * transport errors.
 */
export const fetchConnection = Effect.fn("connections.fetchConnection")(function* (
  pageDir: string,
  name: string,
  posted: Readonly<Record<string, unknown>>,
): Effect.fn.Return<
  ConnectionFetchResult,
  | ConnectionError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | ConnectionHttpClient
> {
  yield* validateName(name);
  const parsed = decodeConnectionRequest(posted);
  if (Result.isFailure(parsed)) {
    return yield* new ConnectionError({
      reason: "Connection requests accept only path.",
      status: 400,
    });
  }
  const relative = decodeConnectionPath(parsed.success.path);
  if (Result.isFailure(relative)) {
    return yield* new ConnectionError({
      reason: "Request path must start with / and stay on the granted origin.",
      status: 400,
    });
  }

  const fileLock = yield* FileLock;
  const { canonicalDir, recordPath, lockPath } = yield* recordPaths(pageDir);
  const grant = yield* fileLock.withLock(lockPath, () =>
    Effect.gen(function* () {
      const stored = yield* readConnections(canonicalDir, recordPath);
      const entry = stored.connections[name];
      if (entry === undefined) {
        return yield* new ConnectionError({
          reason: "This page has no connection with that name.",
          status: 403,
        });
      }
      if (entry.remaining === 0) {
        return yield* new ConnectionError({
          reason: "Connection request allowance exhausted; bind it again to renew.",
          status: 429,
        });
      }
      stored.connections[name] = { ...entry, remaining: entry.remaining - 1 };
      yield* CONNECTIONS_RECORD.write(recordPath, stored as ConnectionsRecord);
      return entry;
    }),
  );

  const request = HttpClientRequest.get(`${grant.origin}${relative.success}`).pipe(
    HttpClientRequest.setHeaders({
      [grant.header]: `${grant.prefix}${grant.credential}`,
      Accept: "application/json",
    }),
  );

  return yield* Effect.scoped(
    Effect.gen(function* () {
      const client = (yield* ConnectionHttpClient).pipe(HttpClient.withScope);
      const upstream = yield* client.execute(request).pipe(
        Effect.provideService(HttpClient.TracerPropagationEnabled, false),
        Effect.mapError(readFailed),
        Effect.timeoutOrElse({
          duration: SILENCE_LIMIT,
          orElse: () => Effect.fail(readFailed()),
        }),
      );

      if (upstream.status >= 300 && upstream.status < 400) {
        return yield* new ConnectionError({
          reason: "The upstream response redirects; redirects are not allowed.",
          status: 502,
        });
      }

      const bodyBytes = yield* readBody(upstream);
      const decoded = decodeUtf8Strict(bodyBytes);
      if (Result.isFailure(decoded)) return yield* readFailed();

      const headers: Record<string, string> = {};
      for (const [key, value] of Object.entries(upstream.headers)) {
        if (
          ALLOWED_RESPONSE_HEADERS.has(key) ||
          key.startsWith("x-ratelimit-") ||
          key.startsWith("ratelimit")
        ) {
          headers[key] = value;
        }
      }

      return {
        status: upstream.status,
        headers,
        body: decoded.success,
      };
    }),
  );
});
