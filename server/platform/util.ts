/**
 * Pure platform-agnostic utilities and Effect/Bun helpers (zero `node:*` imports):
 * environment lookups (`Config`), Web Crypto random tokens (`Hex`, `Base64Url`),
 * IP/loopback classifiers (`effect/net`), constant-time string equality, POSIX
 * shell quoting, exponential backoff (capped at 30 s), `Bun.which`, and
 * `Stdio`-backed stdin readers.
 */
import {
  Clock,
  Config,
  Effect,
  Option,
  type PlatformError,
  Result,
  Stdio,
  Stream,
} from "effect";
import { Base64Url, Hex } from "effect/encoding";
import { NetAddress } from "effect/net";

const textEncoder = new TextEncoder();

/** Whole milliseconds elapsed since a `Clock.currentTimeMillis` reading. */
export const elapsedMs = (startedMs: number): Effect.Effect<number> =>
  Clock.currentTimeMillis.pipe(
    Effect.map((now) => Math.max(0, Math.round(now - startedMs))),
  );

/** Read a non-empty environment variable via Effect `Config`, or `undefined`. */
export const readEnv = (name: string): Effect.Effect<string | undefined> =>
  Config.option(Config.String(name)).pipe(
    Effect.map((opt) =>
      Option.isSome(opt) && opt.value.length > 0 ? opt.value : undefined,
    ),
    Effect.orElseSucceed(() => undefined),
  );

/** Cryptographically random lowercase hex string of `byteLength` bytes. */
export const randomHex = (byteLength: number): string =>
  Hex.encode(crypto.getRandomValues(new Uint8Array(byteLength)));

/** Cryptographically random base64url string (unpadded) of `byteLength` bytes. */
export const randomBase64Url = (byteLength: number): string =>
  Base64Url.encode(crypto.getRandomValues(new Uint8Array(byteLength)));

/** Whether `value` is an IPv4 or IPv6 literal address. */
export const isIpAddress = (value: string): boolean =>
  Result.isSuccess(NetAddress.ipFromString(value));

/**
 * Whether `host` is a numeric loopback IP address (`127.0.0.0/8`, `::1`, or
 * IPv4-mapped `::ffff:127.0.0.0/8`). Hostnames such as `"localhost"` return `false`.
 */
export const isLoopbackIp = (host: string): boolean => {
  const parsed = NetAddress.ipFromString(host);
  return Result.isSuccess(parsed)
    ? NetAddress.isLoopback(NetAddress.toCanonical(parsed.success))
    : false;
};

/** Constant-time UTF-8 string comparison for bearer/bridge/key verification. */
export const timingSafeEqualString = (left: string, right: string): boolean => {
  const leftBuf = textEncoder.encode(left);
  const rightBuf = textEncoder.encode(right);
  let diff = leftBuf.byteLength ^ rightBuf.byteLength;
  const maxLen = Math.max(leftBuf.byteLength, rightBuf.byteLength);
  for (let i = 0; i < maxLen; i++) {
    diff |= (leftBuf[i] ?? 0) ^ (rightBuf[i] ?? 0);
  }
  return diff === 0;
};

/** POSIX single-quote shell escaping matching Python's `shlex.quote`. */
export const shellQuote = (value: string): string => {
  if (value.length === 0) return "''";
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) return value;
  return `'${value.replaceAll("'", "'\"'\"'")}'`;
};

/** Exponential backoff ladder: 1s, 2s, 4s, 8s, 16s, capped at 30s. */
export const retryDelaySeconds = (attempt: number): number =>
  Math.min(30, 2 ** Math.max(0, attempt - 1));

/** Locate an executable on `pathEnv` using `Bun.which`. */
export const findOnPath = (
  command: string,
  pathEnv: string | undefined,
): Effect.Effect<string | undefined> =>
  Effect.sync(() => {
    if (!pathEnv) return undefined;
    return Bun.which(command, { PATH: pathEnv }) ?? undefined;
  });

/** Locate an executable on the ambient `PATH` using `Bun.which`. */
export const findExecutable = (command: string): Effect.Effect<string | undefined> =>
  readEnv("PATH").pipe(Effect.flatMap((pathEnv) => findOnPath(command, pathEnv)));

/** Read every byte of Effect's `Stdio.stdin`. */
export const readStdinBytes: Effect.Effect<
  Uint8Array,
  PlatformError.PlatformError,
  Stdio.Stdio
> = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;
  return Buffer.concat(yield* Stream.runCollect(stdio.stdin));
});

/** Read all UTF-8 text from Effect's `Stdio.stdin`. */
export const readStdin: Effect.Effect<
  string,
  PlatformError.PlatformError,
  Stdio.Stdio
> = Effect.map(readStdinBytes, (bytes) => new TextDecoder().decode(bytes));

export const STDIN_PIPED_ENV = "LEAF_STDIN_PIPED";

/** Recursively sort object keys so serialized JSON is byte-identical across runtimes. */
export const sortJsonValue = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(sortJsonValue);
  }
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortJsonValue((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
};

/** Guidance appended when a command requires a text or JSON body that was omitted. */
export const NO_BODY =
  "pass --text, --file PATH or a pipe on stdin; --file - reads any stdin";
