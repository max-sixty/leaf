/**
 * Native W3C WebDriver client for Safari on an iOS simulator (`safaridriver` +
 * `xcrun simctl`), used by `leaf-dev probe --browser ios` and `stills --browser ios`.
 */
import net from "node:net";
import { Clock, Duration, Effect, Scope } from "effect";
import type { CliError } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { askedAgain } from "../../../server/render/probes.ts";
import type { Scheme } from "./browser.ts";
import { asUserError, tryAsync, userError } from "./cli.ts";
import { runChecked } from "./process.ts";

const SCRIPT_TIMEOUT_MS = 120_000;
const HANDOVER_DEADLINE_MS = 240_000;

const UNREADY_MESSAGES: Readonly<Record<string, string>> = {
  answering: "the page stopped answering",
  started: "the runtime never started",
  upgraded: "the widget layer never finished upgrading",
  state: "the runtime never applied the state the server held",
  presented: "the runtime never presented the page after applying its current state",
  arrived: "work the page deferred past presentation never landed",
  rendering: "the page's rendering never settled",
};

const SETTLED_JS = `async () => {
  await document.fonts.ready;
  const finite = document.getAnimations()
    .filter(played => played.timeline === document.timeline
      && played.effect?.getComputedTiming().endTime !== Infinity);
  await Promise.all(finite.map(played => played.finished.catch(() => {})));
}`;

const STANDING_LEAF_JS = `() => {
  if (window.__leafProbeLeft) return ['started', 0];
  const root = document.documentElement;
  if (root.hasAttribute('data-lf-startup-error') && !root.hasAttribute('data-lf-interactive')) return 'refused';
  const entry = document.querySelector('script[data-lf-entry]');
  if (!entry?.lfReadiness) return ['started', 0];
  const stage = entry.lfReadiness(null, undefined);
  return stage === null ? 'ready' : [stage, entry.lfArrivalsOutstanding?.() ?? 0];
}`;

const STANDING_PLAIN_JS = `() => window.__leafProbeLeft ? ['started', 0] : (document.readyState === 'complete' ? 'ready' : ['started', 0])`;

const REFUSED_JS = `() => {
  const root = document.documentElement;
  return root.hasAttribute('data-lf-startup-error') && !root.hasAttribute('data-lf-interactive')
    ? (root.dataset.lfStartupError ?? '')
    : null;
}`;

export interface IosTab {
  readonly isIosTab: true;
  readonly evaluate: <A = unknown>(
    expression: string,
    arg?: unknown,
  ) => Effect.Effect<A, CliError.UserError>;
  readonly screenshot: Effect.Effect<Uint8Array, CliError.UserError>;
  readonly load: (
    address: string,
    leaf?: boolean,
  ) => Effect.Effect<void, CliError.UserError>;
}

export interface IosSafariSession {
  readonly isIosBrowser: true;
  readonly tab: IosTab;
}

const simctl = (args: ReadonlyArray<string>) =>
  runChecked("xcrun", ["simctl", ...args], { label: `xcrun simctl ${args.join(" ")}` });

const findIphone = Effect.gen(function* () {
  const raw = yield* simctl(["list", "devices", "available", "-j"]);
  const devices = (
    JSON.parse(raw) as {
      readonly devices: Readonly<
        Record<
          string,
          ReadonlyArray<{
            readonly state: string;
            readonly udid: string;
            readonly deviceTypeIdentifier: string;
          }>
        >
      >;
    }
  ).devices;

  interface Candidate {
    readonly version: ReadonlyArray<number>;
    readonly booted: boolean;
    readonly udid: string;
  }
  const phones: Array<Candidate> = [];
  for (const [runtime, listed] of Object.entries(devices)) {
    if (!runtime.includes(".iOS-")) continue;
    const version = (runtime.match(/\d+/g) ?? []).map((n) => Number.parseInt(n, 10));
    for (const device of listed) {
      if (device.deviceTypeIdentifier.includes("iPhone")) {
        phones.push({
          version,
          booted: device.state === "Booted",
          udid: device.udid,
        });
      }
    }
  }
  if (phones.length === 0) {
    return yield* userError(
      "no iPhone simulator; install an iOS runtime with `xcodebuild -downloadPlatform iOS`",
    );
  }
  phones.sort((a, b) => {
    const len = Math.max(a.version.length, b.version.length);
    for (let i = 0; i < len; i++) {
      const diff = (b.version[i] ?? 0) - (a.version[i] ?? 0);
      if (diff !== 0) return diff;
    }
    return Number(b.booted) - Number(a.booted);
  });
  return phones[0]!;
});

const freePort = (): Effect.Effect<number, CliError.UserError> =>
  tryAsync(
    () =>
      new Promise<number>((resolve, reject) => {
        const srv = net.createServer();
        srv.unref();
        srv.on("error", reject);
        srv.listen(0, "127.0.0.1", () => {
          const addr = srv.address();
          const port = typeof addr === "object" && addr !== null ? addr.port : 0;
          srv.close((err) => (err ? reject(err) : resolve(port)));
        });
      }),
  );

const wdRequest = <A = unknown>(
  baseUrl: string,
  method: "GET" | "POST" | "DELETE",
  endpoint: string,
  body?: unknown,
): Effect.Effect<A, CliError.UserError> =>
  tryAsync(async () => {
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method,
      ...(body !== undefined
        ? {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }
        : {}),
    });
    const parsed = (await res.json().catch(() => ({}))) as {
      readonly value?: A & { readonly error?: string; readonly message?: string };
    };
    if (!res.ok) {
      const msg =
        parsed.value?.message ?? parsed.value?.error ?? `WebDriver HTTP ${res.status}`;
      throw new Error(msg);
    }
    return parsed.value as A;
  });

/** Launch a scoped W3C WebDriver session on an iPhone simulator's Safari in `scheme`. */
export const launchIosSafari = Effect.fn("iosSafari.launch")(function* (
  scheme: Scheme = "light",
): Effect.fn.Return<
  IosSafariSession,
  CliError.UserError,
  Scope.Scope | ChildProcessSpawner.ChildProcessSpawner
> {
  const { udid, booted } = yield* findIphone;
  if (!booted) {
    yield* Effect.addFinalizer(() => simctl(["shutdown", udid]).pipe(Effect.ignore));
  }
  yield* simctl(["bootstatus", udid, "-b"]);
  yield* simctl(["ui", udid, "appearance", scheme]);

  const port = yield* freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  yield* spawner
    .spawn(
      ChildProcess.make("safaridriver", ["-p", String(port)], {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
        forceKillAfter: Duration.seconds(5),
      }),
    )
    .pipe(Effect.mapError(asUserError));

  const readyDeadline = (yield* Clock.currentTimeMillis) + 30_000;
  while (true) {
    const ok = yield* Effect.tryPromise(() =>
      fetch(`${baseUrl}/status`).then((r) => r.ok),
    ).pipe(Effect.orElseSucceed(() => false));
    if (ok) break;
    if ((yield* Clock.currentTimeMillis) >= readyDeadline) {
      return yield* userError("safaridriver did not start in time");
    }
    yield* Effect.sleep("100 millis");
  }

  const created = yield* wdRequest<{ readonly sessionId: string }>(
    baseUrl,
    "POST",
    "/session",
    {
      capabilities: {
        alwaysMatch: {
          platformName: "iOS",
          "safari:useSimulator": true,
          "safari:deviceUDID": udid,
          pageLoadStrategy: "none",
        },
      },
    },
  );
  const sessionId = created.sessionId;
  yield* Effect.addFinalizer(() =>
    wdRequest(baseUrl, "DELETE", `/session/${sessionId}`).pipe(Effect.ignore),
  );
  yield* wdRequest(baseUrl, "POST", `/session/${sessionId}/timeouts`, {
    script: SCRIPT_TIMEOUT_MS,
  });

  const evaluate = <A = unknown>(
    expression: string,
    arg: unknown = null,
  ): Effect.Effect<A, CliError.UserError> =>
    Effect.gen(function* () {
      const cleaned = expression.trim().replace(/;$/, "");
      const script =
        "const [arg, done] = arguments;" +
        `Promise.resolve().then(() => { const v = (${cleaned}\n);` +
        " return typeof v === 'function' ? v(arg) : v; })" +
        ".then(value => done({value: value ?? null})," +
        " error => done({error: String(error?.stack ?? error)}));";
      const answer = yield* wdRequest<{
        readonly value?: A;
        readonly error?: string;
      }>(baseUrl, "POST", `/session/${sessionId}/execute/async`, {
        script,
        args: [arg],
      });
      if (answer.error !== undefined) {
        return yield* userError(answer.error);
      }
      return answer.value as A;
    });

  const screenshot: Effect.Effect<Uint8Array, CliError.UserError> = wdRequest<string>(
    baseUrl,
    "GET",
    `/session/${sessionId}/screenshot`,
  ).pipe(Effect.map((b64) => new Uint8Array(Buffer.from(b64, "base64"))));

  const load = Effect.fn("iosSafari.load")(function* (address: string, leaf = true) {
    yield* wdRequest(baseUrl, "POST", `/session/${sessionId}/execute/sync`, {
      script: "window.__leafProbeLeft = true;",
      args: [],
    });
    yield* wdRequest(baseUrl, "POST", `/session/${sessionId}/url`, {
      url: leaf ? askedAgain(address) : address,
    });
    const fewest = new Map<string, number>();
    let stallsAt = (yield* Clock.currentTimeMillis) + HANDOVER_DEADLINE_MS;
    const standingExpr = leaf ? STANDING_LEAF_JS : STANDING_PLAIN_JS;
    while (true) {
      const reached = yield* evaluate<string | readonly [string, number]>(standingExpr);
      if (reached === "ready" || reached === "refused") break;
      const [stage, left] = Array.isArray(reached)
        ? [String(reached[0]), Number(reached[1])]
        : ["started", 0];
      const prev = fewest.get(stage);
      const now = yield* Clock.currentTimeMillis;
      if (prev === undefined || left < prev) {
        fewest.set(stage, left);
        stallsAt = now + HANDOVER_DEADLINE_MS;
      } else if (now > stallsAt) {
        const words = leaf
          ? (UNREADY_MESSAGES[stage] ?? `page unready at stage ${stage}`)
          : "the page never loaded";
        return yield* userError(
          `${words}: no progress in ${HANDOVER_DEADLINE_MS}ms`,
        );
      }
      yield* Effect.sleep("100 millis");
    }
    if (leaf) {
      const refused = yield* evaluate<string | null>(REFUSED_JS);
      if (refused !== null) {
        return yield* userError(`the runtime could not start: ${refused}`);
      }
      yield* evaluate(SETTLED_JS);
    }
  });

  return {
    isIosBrowser: true,
    tab: { isIosTab: true, evaluate, screenshot, load },
  };
});
