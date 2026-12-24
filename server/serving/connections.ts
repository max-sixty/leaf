/**
 * Host-granted authenticated HTTPS reads for page-authored integrations
 *.
 *
 * Grants live under `<state-home>/http-connections/<page-key>@19.json` (`0600`),
 * outside page files, revisions, exports, and the event log. Allowance is
 * debited under a cross-process lock before I/O, redirects are refused,
 * responses are capped at 1 MiB, and requests time out after 15 seconds.
 */
import {
  Config,
  Data,
  Duration,
  Effect,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Result,
  Schema,
} from "effect";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { decodeUtf8Strict } from "../source/urls";
import { canonicalPath } from "../storage/files";
import { type RecordCorruptError, defineRecord } from "../storage/records";
import { pageKeyOfCanonical, stateHomeRoot } from "../storage/state-home";

const MAX_RESPONSE_BYTES = 1024 * 1024;
const REQUEST_TIMEOUT = Duration.seconds(15);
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
  since: 19,
  schema: ConnectionsRecordSchema,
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
        reason:
          "Grant an HTTPS origin without credentials, path, query or fragment.",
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
        reason:
          "Grant an HTTPS origin without credentials, path, query or fragment.",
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
  const stored = yield* CONNECTIONS_RECORD.read(recordPath);
  if (stored === undefined) {
    return { page: canonicalDir, connections: {} };
  }
  return { page: stored.page, connections: {...stored.connections } };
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
      reason: "Credential environment variable must be a variable name.",
      status: 400,
    });
  }
  if (!HEADER_NAME_RE.test(header) || FORBIDDEN_HEADERS.has(header.toLowerCase())) {
    return yield* new ConnectionError({
      reason: "Choose a credential header, not a transport header.",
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
  const credentialOpt = yield* Config.option(
    Config.String(options.credentialEnv),
  ).pipe(Effect.orElseSucceed(() => Option.none<string>()));
  const credential = Option.isSome(credentialOpt) ? credentialOpt.value : "";
  if (credential.length === 0) {
    return yield* new ConnectionError({
      reason: "The binding environment has no credential in that variable.",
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
      yield* CONNECTIONS_RECORD.write(recordPath, stored, { mode: 0o600 });
    }),
  );
  return { name, origin, header, prefix, remaining: maxRequests };
});

/** Withdraw a grant across all record shapes. */
export const unbindConnection = Effect.fn("connections.unbindConnection")(
  function* (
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
    const fs = yield* FileSystem.FileSystem;
    const fileLock = yield* FileLock;
    const { canonicalDir, recordPath, lockPath } = yield* recordPaths(pageDir);
    yield* fileLock.withLock(lockPath, () =>
      Effect.gen(function* () {
        const stored = yield* readConnections(canonicalDir, recordPath);
        delete stored.connections[name];
        yield* CONNECTIONS_RECORD.write(recordPath, stored, { mode: 0o600 });
        const others = yield* CONNECTIONS_RECORD.others(recordPath);
        for (const other of others) {
          yield* fs.remove(other, { force: true });
        }
      }),
    );
    return { name, bound: false };
  },
);

/** Remove every stored connection grant for `pageDir`. */
export const clearConnections = Effect.fn("connections.clearConnections")(
  function* (
    pageDir: string,
  ): Effect.fn.Return<
    void,
    FileLockError | LockTimeoutError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path | FileLock
  > {
    const fileLock = yield* FileLock;
    const { recordPath, lockPath } = yield* recordPaths(pageDir);
    yield* fileLock.withLock(lockPath, () =>
      CONNECTIONS_RECORD.removeAll(recordPath),
    );
  },
);

export interface ConnectionFetchResult {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

const readBoundedResponse = async (
  response: Response,
  limit: number,
): Promise<Uint8Array | null> => {
  if (response.body === null) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Array<Uint8Array> = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
};

/**
 * Perform one granted authenticated HTTPS GET.
 * Debits the connection allowance before I/O and never leaks credentials in
 * transport errors.
 */
export const fetchConnection = Effect.fn("connections.fetchConnection")(
  function* (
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
    FileSystem.FileSystem | Path.Path | FileLock
  > {
    yield* validateName(name);
    const keys = Object.keys(posted);
    if (keys.length !== 1 || keys[0] !== "path") {
      return yield* new ConnectionError({
        reason: "Connection requests accept only path.",
        status: 400,
      });
    }
    const relative = posted["path"];
    if (
      !Predicate.isString(relative) ||
      !relative.startsWith("/") ||
      relative.startsWith("//") ||
      relative.includes("\\") ||
      relative.includes("#") ||
      hasControlOrWhitespace(relative)
    ) {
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
            reason:
              "Connection request allowance exhausted; bind it again to renew.",
            status: 429,
          });
        }
        stored.connections[name] = {...entry, remaining: entry.remaining - 1 };
        yield* CONNECTIONS_RECORD.write(
          recordPath,
          stored as ConnectionsRecord,
          { mode: 0o600 },
        );
        return entry;
      }),
    );

    const upstream = yield* Effect.tryPromise({
      try: (signal) =>
        fetch(`${grant.origin}${relative}`, {
          method: "GET",
          redirect: "manual",
          headers: {
            [grant.header]: `${grant.prefix}${grant.credential}`,
            Accept: "application/json",
          },
          signal,
        }),
      catch: () =>
        new ConnectionError({
          reason: "The upstream HTTPS read failed.",
          status: 502,
        }),
    }).pipe(
      Effect.timeoutOption(REQUEST_TIMEOUT),
      Effect.flatMap(
        Option.match({
          onNone: () =>
            Effect.fail(
              new ConnectionError({
                reason: "The upstream HTTPS read failed.",
                status: 502,
              }),
            ),
          onSome: Effect.succeed,
        }),
      ),
    );

    if (upstream.status >= 300 && upstream.status < 400) {
      return yield* new ConnectionError({
        reason: "The upstream response redirects; redirects are not allowed.",
        status: 502,
      });
    }

    const bodyBytes = yield* Effect.tryPromise({
      try: () => readBoundedResponse(upstream, MAX_RESPONSE_BYTES),
      catch: () =>
        new ConnectionError({
          reason: "The upstream HTTPS read failed.",
          status: 502,
        }),
    });
    if (bodyBytes === null) {
      return yield* new ConnectionError({
        reason: "The upstream response exceeds 1 MiB.",
        status: 502,
      });
    }
    const decoded = decodeUtf8Strict(bodyBytes);
    if (Result.isFailure(decoded)) {
      return yield* new ConnectionError({
        reason: "The upstream HTTPS read failed.",
        status: 502,
      });
    }

    const headers: Record<string, string> = {};
    upstream.headers.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (
        ALLOWED_RESPONSE_HEADERS.has(lower) ||
        lower.startsWith("x-ratelimit-") ||
        lower.startsWith("ratelimit")
      ) {
        headers[lower] = value;
      }
    });

    return {
      status: upstream.status,
      headers,
      body: decoded.success,
    };
  },
);
