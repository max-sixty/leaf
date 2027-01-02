/**
 * Pure platform-agnostic utilities and Effect helpers (zero `node:*` or `Bun`
 * references): environment lookups (`Config`), Web Crypto random tokens (`Hex`,
 * `Base64Url`), IP/loopback classifiers (`effect/net`), constant-time string
 * equality, POSIX shell quoting, exponential backoff (capped at 30 s),
 * `Stdio`-backed stdin readers, shared integer schemas (`NonNegativeInt`,
 * `PositiveInt`), and plain-object JSON parsing (`parseJsonObject`).
 */
import {
  Bytes,
  Clock,
  Config,
  Context,
  Effect,
  Option,
  type PlatformError,
  Predicate,
  Result,
  Schema,
  Stdio,
  Stream,
} from "effect";
import { Base64Url, Hex } from "effect/encoding";
import { IpNetwork, NetAddress } from "effect/net";

const textEncoder = new TextEncoder();

/** Look up `key` in `map`, inserting and returning `create()` when absent. */
export const getOrInsert = <K, V>(
  map: { get(key: K): V | undefined; set(key: K, value: V): unknown },
  key: K,
  create: () => V,
): V => {
  const existing = map.get(key);
  if (existing !== undefined) return existing;
  const created = create();
  map.set(key, created);
  return created;
};

/** Capture only the named services from the current context as a reusable `Effect.provideContext` operator. */
export const providing = <const Keys extends ReadonlyArray<Context.Key<any, any>>>(
  ...keys: Keys
) =>
  Effect.map(Effect.context<Context.Service.Identifier<Keys[number]>>(), (context) =>
    Effect.provideContext(Context.pick(...keys)(context)),
  );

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

// Carrier-grade NAT's addresses, from which Tailscale numbers machines.
const SHARED = IpNetwork.fromStringUnsafe("100.64.0.0/10");

/** Whether `address` is an IP address that only machines on its own network can reach. */
export const isPrivateIp = (address: string): boolean => {
  const parsed = NetAddress.ipFromString(address);
  if (Result.isFailure(parsed)) return false;
  const ip = NetAddress.toCanonical(parsed.success);
  if (NetAddress.isLinkLocal(ip) || IpNetwork.contains(SHARED, ip)) return true;
  return NetAddress.isIpv4Address(ip)
    ? NetAddress.isPrivate(ip)
    : NetAddress.isUniqueLocal(ip);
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

/** POSIX single-quote shell escaping. */
export const shellQuote = (value: string): string => {
  if (value.length === 0) return "''";
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) return value;
  return `'${value.replaceAll("'", "'\"'\"'")}'`;
};

/** A command to run in a shell, from its words. */
export const shellJoin = (...words: ReadonlyArray<string>): string =>
  words.map(shellQuote).join(" ");

/** Exponential backoff ladder: 1s, 2s, 4s, 8s, 16s, capped at 30s. */
export const retryDelaySeconds = (attempt: number): number =>
  Math.min(30, 2 ** Math.max(0, attempt - 1));

/** Read every byte of Effect's `Stdio.stdin`. */
export const readStdinBytes: Effect.Effect<
  Uint8Array,
  PlatformError.PlatformError,
  Stdio.Stdio
> = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;
  return Bytes.concat(yield* Stream.runCollect(stdio.stdin));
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

export const NonNegativeInt = Schema.Int.pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(0)),
);

export const PositiveInt = Schema.Int.pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(1)),
);

/** Parse a JSON string only when its top-level value is a plain object. */
export const parseJsonObject = (
  raw: string,
): Option.Option<Readonly<Record<string, unknown>>> => {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Predicate.isObject(parsed) && !Array.isArray(parsed)
      ? Option.some(parsed as Readonly<Record<string, unknown>>)
      : Option.none();
  } catch {
    return Option.none();
  }
};

/** Guidance appended when a command requires a text or JSON body that was omitted. */
export const NO_BODY =
  "pass --text, --file PATH or a pipe on stdin; --file - reads any stdin";
