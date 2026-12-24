/**
 * Canonical Leaf refusal contract and sandbox remedy detection
 * (`src/leaf/base/refusals.py`, `src/leaf/base/output_streams.py`,
 * `src/leaf/base/machine.py`).
 */
import { Config, Effect, Option, Predicate, Schema } from "effect";
import * as os from "node:os";
import { probeTcpConnect, stdoutStderrApart } from "./fs-ops";

export interface RefusalJson {
  readonly error: string;
  readonly findings: ReadonlyArray<unknown>;
  readonly usage?: string | undefined;
}

export class RefusedError extends Schema.TaggedError<
  RefusedError,
  { readonly brand: unique symbol }
>()("RefusedError", {
  reason: Schema.String,
  exitCode: Schema.optional(Schema.Int),
}) {
  override get message(): string {
    return this.reason;
  }
}

export const toRefusalJson = (refusal: RefusedError): RefusalJson => ({
  error: refusal.reason,
  findings: [],
});

/**
 * Env variable set by a relaying parent (bridge or MCP tool) to `"1"` or `"0"`:
 * whether the caller's stderr goes somewhere its stdout doesn't.
 */
export const STDERR_APART_ENV = "LEAF_STDERR_APART";

/** Read a non-empty environment variable via Effect `Config`, or `undefined`. */
export const readEnv = (name: string): Effect.Effect<string | undefined> =>
  Config.option(Config.String(name)).pipe(
    Effect.map((opt) =>
      Option.isSome(opt) && opt.value.length > 0 ? opt.value : undefined,
    ),
    Effect.orElseSucceed(() => undefined),
  );

/**
 * Determine whether this command's stderr goes somewhere its stdout doesn't
 * (`src/leaf/base/output_streams.py:stderr_apart`): checks `LEAF_STDERR_APART`
 * first via Effect `Config`, falling back to `fstat` `(dev, ino)` comparison of
 * fd 1 and fd 2.
 */
export const detectStderrApart: Effect.Effect<boolean> = Effect.gen(function* () {
  const relayed = yield* readEnv(STDERR_APART_ENV);
  if (relayed !== undefined) {
    return relayed === "1";
  }
  return yield* stdoutStderrApart;
});

const SANDBOX_CODES = new Set(["EPERM", "EROFS"]);
const SANDBOX_ERRNOS = new Set([os.constants.errno.EPERM, os.constants.errno.EROFS]);

const parseHostPort = (address: string): readonly [string, number] | undefined => {
  const i = address.lastIndexOf(":");
  if (i <= 0) return undefined;
  const port = Number(address.slice(i + 1));
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return undefined;
  const host = address.slice(0, i).replace(/^\[(.*)\]$/, "$1");
  return host.length > 0 ? [host, port] : undefined;
};

/**
 * Where an agent harness's sandbox confines this command, the clause explaining
 * how to run outside it, or `undefined` outside a sandbox (`machine.sandbox_remedy`).
 */
export const sandboxRemedy = Effect.fn("refusals.sandboxRemedy")(function* <R = never>(
  sandboxDocs: Effect.Effect<string, never, R>,
): Effect.fn.Return<string | undefined, never, R> {
  const sandboxVars = [
    "SANDBOX_RUNTIME",
    "CODEX_SANDBOX",
    "CODEX_SANDBOX_NETWORK_DISABLED",
  ] as const;
  for (const variable of sandboxVars) {
    const value = yield* readEnv(variable);
    if (value !== undefined) {
      const docs = yield* sandboxDocs;
      const remedy =
        variable === "SANDBOX_RUNTIME"
          ? `rerun it outside the sandbox; "Sandboxes" in ${docs} says how leaf runs from that sandbox without asking`
          : "rerun it with the `run` tool of the `leaf` MCP server, which runs leaf outside " +
            "the sandbox; if Codex refuses that call for want of approval, ask the user to " +
            `allow the tool ("Sandboxes" in ${docs})`;
      return `this command runs in an agent's sandbox (${variable}=${value}), so ${remedy}`;
    }
  }

  const agyAgent = yield* readEnv("ANTIGRAVITY_AGENT");
  const address = yield* readEnv("ANTIGRAVITY_LS_ADDRESS");
  if (agyAgent === undefined || address === undefined) return undefined;
  const target = parseHostPort(address);
  if (target === undefined) return undefined;
  const failure = yield* probeTcpConnect(target[0], target[1], 1000);
  if (failure === undefined) return undefined;
  const docs = yield* sandboxDocs;
  return (
    `cannot reach Antigravity at ${address} (${failure}) because this command ` +
    "runs in Antigravity's terminal sandbox, so rerun it with " +
    "`BypassSandbox: true` on `run_command`, which runs leaf outside the " +
    `terminal sandbox ("Sandboxes" in ${docs} says how to allow ` +
    "`leaf` without asking)"
  );
});

const isSandboxOsError = (error: unknown): boolean => {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && Predicate.isObject(current); depth++) {
    const record = current as Record<string, unknown>;
    if (typeof record["code"] === "string" && SANDBOX_CODES.has(record["code"])) {
      return true;
    }
    if (
      typeof record["errno"] === "number" &&
      Number.isInteger(record["errno"]) &&
      SANDBOX_ERRNOS.has(Math.abs(record["errno"]))
    ) {
      return true;
    }
    if (Predicate.isObject(record["reason"])) {
      current = record["reason"];
    } else if (record["cause"] !== undefined) {
      current = record["cause"];
    } else {
      break;
    }
  }
  return false;
};

/**
 * Word `error` with `sandboxRemedy` when it or its cause is an `EPERM` or
 * `EROFS` refusal from an agent sandbox (`machine.sandbox_refusal`).
 */
export const sandboxRefusal = Effect.fn("refusals.sandboxRefusal")(function* <
  R = never,
>(
  error: unknown,
  sandboxDocs: Effect.Effect<string, never, R>,
): Effect.fn.Return<string | undefined, never, R> {
  if (!isSandboxOsError(error)) return undefined;
  const remedy = yield* sandboxRemedy(sandboxDocs);
  if (remedy === undefined) return undefined;
  const text = error instanceof Error ? error.message : String(error);
  return `${text}: ${remedy}`;
});
