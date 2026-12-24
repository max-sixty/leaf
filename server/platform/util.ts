/**
 * Pure platform-agnostic utilities and Effect/Bun helpers (zero `node:*` imports):
 * environment lookups (`Config`), Web Crypto random tokens, byte helpers,
 * IP/loopback classifiers (`effect/net`), constant-time string equality, POSIX
 * shell quoting, exponential backoff (capped at 30 s), `Bun.which`, and
 * `Stdio`-backed stdin readers.
 */
import {
  Config,
  Effect,
  Option,
  type PlatformError,
  Result,
  Stdio,
  Stream,
} from "effect";
import { NetAddress } from "effect/net";

const textEncoder = new TextEncoder();

/** Read a non-empty environment variable via Effect `Config`, or `undefined`. */
export const readEnv = (name: string): Effect.Effect<string | undefined> =>
  Config.option(Config.String(name)).pipe(
    Effect.map((opt) =>
      Option.isSome(opt) && opt.value.length > 0 ? opt.value : undefined,
    ),
    Effect.orElseSucceed(() => undefined),
  );

/** Cryptographically random lowercase hex string of `byteLength` bytes. */
export const randomHex = (byteLength: number): string => {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
};

/** Cryptographically random base64url string (unpadded) of `byteLength` bytes. */
export const randomBase64Url = (byteLength: number): string => {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
};

/** Concatenate a sequence of byte chunks into one contiguous `Uint8Array`. */
export const concatBytes = (chunks: ReadonlyArray<Uint8Array>): Uint8Array => {
  let total = 0;
  for (const chunk of chunks) total += chunk.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
};

/** Exact byte-for-byte equality between two `Uint8Array` buffers. */
export const bytesEqual = (left: Uint8Array, right: Uint8Array): boolean => {
  if (left.byteLength !== right.byteLength) return false;
  for (let i = 0; i < left.byteLength; i++) {
    if (left[i] !== right[i]) return false;
  }
  return true;
};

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

/** Read all UTF-8 text from Effect's `Stdio.stdin`. */
export const readStdin: Effect.Effect<
  string,
  PlatformError.PlatformError,
  Stdio.Stdio
> = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;
  return yield* Stream.mkString(Stream.decodeText(stdio.stdin));
});

const STDIN_PIPED_ENV = "LEAF_STDIN_PIPED";

/** Guidance appended when a command requires a text or JSON body that was omitted. */
export const NO_BODY =
  "pass --text, --file PATH or a pipe on stdin; --file - reads any stdin";

/**
 * Read piped stdin when stdin is not a TTY (or when `LEAF_STDIN_PIPED`
 * explicitly states `"1"`/`"0"`); returns `undefined` on empty or terminal
 * stdin.
 */
export const readPipedStdin: Effect.Effect<
  string | undefined,
  PlatformError.PlatformError,
  Stdio.Stdio
> = Effect.gen(function* () {
  const relayed = yield* readEnv(STDIN_PIPED_ENV);
  if (relayed !== undefined) {
    if (relayed !== "1") return undefined;
    const text = yield* readStdin;
    return text.length > 0 ? text : undefined;
  }
  const stdio = yield* Stdio.Stdio;
  if (yield* stdio.stdinIsTerminal) return undefined;
  const text = yield* Stream.mkString(Stream.decodeText(stdio.stdin));
  return text.length > 0 ? text : undefined;
});
