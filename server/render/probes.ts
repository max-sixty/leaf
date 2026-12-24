/**
 * Typed Playwright browser probe driver and readiness waits
 * (`src/leaf/source/render_probes.py`).
 *
 * Uses Effect `Clock`, `FileSystem`, `Path`, and `Data.TaggedError` with zero
 * monkey-patched properties on Playwright objects (`WeakMap` per-page state).
 */
import { Clock, Data, Effect, FileSystem, Path, Predicate } from "effect";
import type * as Playwright from "playwright-core";
import { pluginRoot } from "../storage/files";
import type { OutputReading } from "./findings";

export interface Viewport {
  readonly width: number;
  readonly height: number;
}

export const RENDER_VIEWPORT: Viewport = { width: 1280, height: 720 };
export const SERVED_TIMEOUT_MS = 120_000;
const HANDOVER_DEADLINE_MS = 240_000;
const PROBE_POLL_MS = 4;
const UNSHOWN_STALL_MS = 20_000;
const PROBE_ROUTE = "/probes/index.js";
const STAGE_READ_MS = 5_000;
const DOCUMENT_REPLACED = "Execution context was destroyed";

/** Structural view of browser globals inside serialized Playwright evaluate functions. */
interface RenderDriverGlobal {
  load(route: string): boolean;
  call(call: { readonly name: string; readonly args: ReadonlyArray<unknown> }): unknown;
  requestFrame(): number;
  framePresented(asked: number): boolean;
  renderingState(): Readonly<Record<string, boolean>>;
}

interface LeafEntryScript {
  readonly lfReadiness?: (
    held: { readonly reading: string; readonly taken: number } | null,
    through?: string,
  ) => string | null;
  readonly lfArrivalsOutstanding?: () => number;
  readonly lfPaintsAsked?: () => ReadonlyArray<{
    readonly localName: string;
    readonly id: string;
  }>;
  readonly lfPresentationStanding?: () => Readonly<Record<string, unknown>> | null;
}

type RenderBrowserGlobal = typeof globalThis & {
  readonly __leafRenderDriver?: RenderDriverGlobal;
  readonly __leafOutputsReported?: () => boolean;
  readonly window?: {
    readonly lfInputRenderingOpen?: () => boolean;
    readonly setTimeout?: (callback: () => void, ms?: number) => unknown;
    readonly requestAnimationFrame?: (callback: () => void) => unknown;
  };
  readonly document: {
    readonly documentElement: {
      readonly dataset: Readonly<Record<string, string | undefined>>;
      hasAttribute(name: string): boolean;
    };
    querySelector(selector: string): LeafEntryScript | null;
  };
};

interface BrowserScrollNode {
  readonly assignedSlot: BrowserScrollNode | null;
  readonly parentElement: BrowserScrollNode | null;
  readonly scrollLeft: number;
  readonly scrollTop: number;
  getRootNode(): { readonly host?: BrowserScrollNode | null };
  scrollTo(options: {
    readonly left: number;
    readonly top: number;
    readonly behavior: string;
  }): void;
}

interface BrowserFrameElement {
  checkVisibility(options?: { readonly visibilityProperty?: boolean }): boolean;
  hasAttribute(name: string): boolean;
}

interface ProbeCallArg {
  readonly name: string;
  readonly args: ReadonlyArray<unknown>;
}

interface ReadinessAskedArg {
  readonly held: { readonly reading: string; readonly taken: number } | null;
  readonly through: string | null;
}

interface StandingMovedArg {
  readonly asked: ReadinessAskedArg;
  readonly refusable: boolean;
  readonly last: unknown;
}

export class PageNotReadyError extends Data.TaggedError("PageNotReadyError")<{
  readonly stage: string;
  readonly message: string;
}> {}

export class ProbeTimeoutError extends Data.TaggedError("ProbeTimeoutError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class PlaywrightOpError extends Data.TaggedError("PlaywrightOpError")<{
  readonly message: string;
  readonly isTimeout: boolean;
  readonly cause?: unknown;
}> {}

export type ProbeTarget = Playwright.Page | Playwright.Frame;

export interface WindowErrorPayload {
  readonly text: string;
  readonly resizeLoop: boolean;
}

export interface HeldServerState {
  readonly reading: string;
  readonly taken: number;
}

const ownerPage = (target: ProbeTarget): Playwright.Page =>
  "mainFrame" in target ? target : target.page();

const probeTimeoutByPage = new WeakMap<Playwright.Page, number>();
const driverInstalledPages = new WeakSet<Playwright.Page>();
const outputsByPage = new WeakMap<Playwright.Page, Array<OutputReading>>();
const windowErrorListenersByPage = new WeakMap<
  Playwright.Page,
  Array<(error: WindowErrorPayload) => void>
>();

export const setPageProbeTimeout = (
  page: Playwright.Page,
  timeoutMs: number,
): void => {
  probeTimeoutByPage.set(page, timeoutMs);
};

const pageProbeTimeout = (
  target: ProbeTarget,
  override?: number,
): number => override ?? probeTimeoutByPage.get(ownerPage(target)) ?? SERVED_TIMEOUT_MS;

const isPlaywrightTimeout = (error: unknown): boolean => {
  if (!(error instanceof Error)) return false;
  return error.name === "TimeoutError" || error.message.includes("Timeout");
};

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message.trim() : String(error).trim();

export const firstLine = (error: unknown): string => {
  const text = errorText(error);
  return text.split(/\r?\n/, 1)[0] ?? text;
};

export const tryPlaywright = <A>(
  run: () => Promise<A>,
): Effect.Effect<A, PlaywrightOpError> =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      new PlaywrightOpError({
        message: errorText(cause),
        isTimeout: isPlaywrightTimeout(cause),
        cause,
      }),
  });

const probeAssetPath = (fileName: string) =>
  Effect.gen(function* () {
    const root = yield* pluginRoot();
    const pathService = yield* Path.Path;
    return pathService.join(root, "src", "leaf", "source", "render-probes", fileName);
  }).pipe(
    Effect.mapError(
      (cause) =>
        new PlaywrightOpError({
          message: `Cannot locate render probe ${fileName}: ${String(cause)}`,
          isTimeout: false,
          cause,
        }),
    ),
  );

const readProbeAsset = (fileName: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const filePath = yield* probeAssetPath(fileName);
    const contents = yield* fs.readFileString(filePath).pipe(
      Effect.mapError(
        (cause) =>
          new PlaywrightOpError({
            message: `Cannot read render probe ${fileName}: ${String(cause)}`,
            isTimeout: false,
            cause,
          }),
      ),
    );
    return { filePath, contents };
  });

/** `url` marked with `_leaf-recovered` so a fixed-server check does not reload. */
export const askedAgain = (url: string): string =>
  `${url}${url.includes("?") ? "&" : "?"}_leaf-recovered`;

export const openRenderContext = (
  browser: Playwright.Browser,
  options?: Playwright.BrowserContextOptions,
): Effect.Effect<Playwright.BrowserContext, PlaywrightOpError> =>
  tryPlaywright(async () => {
    const context = await browser.newContext(options);
    context.setDefaultTimeout(SERVED_TIMEOUT_MS);
    return context;
  });

export const openRenderPage = (
  opener: Playwright.Browser | Playwright.BrowserContext,
  options?: Playwright.BrowserContextOptions,
): Effect.Effect<Playwright.Page, PlaywrightOpError> =>
  tryPlaywright(async () => {
    const page =
      "newContext" in opener
        ? await opener.newPage(options)
        : await opener.newPage();
    page.context().setDefaultTimeout(SERVED_TIMEOUT_MS);
    return page;
  });

export const closeRenderPage = (page: Playwright.Page): Effect.Effect<void> =>
  Effect.promise(async () => {
    await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => undefined);
    if (!page.isClosed()) {
      await page.close().catch(() => undefined);
    }
  });

export const installDriver = (target: ProbeTarget) =>
  Effect.gen(function* () {
    const page = ownerPage(target);
    if (driverInstalledPages.has(page)) return;
    const { filePath } = yield* probeAssetPath("driver.js").pipe(
      Effect.map((p) => ({ filePath: p })),
    );
    yield* tryPlaywright(() => page.addInitScript({ path: filePath }));
    driverInstalledPages.add(page);
  });

const ensureDriver = (target: ProbeTarget) =>
  Effect.gen(function* () {
    yield* installDriver(target);
    const present = yield* tryPlaywright(() =>
      target.evaluate(() =>
        Boolean((globalThis as RenderBrowserGlobal).__leafRenderDriver),
      ),
    );
    if (!present) {
      const { contents } = yield* readProbeAsset("driver.js");
      yield* tryPlaywright(() => target.evaluate(contents));
    }
  });

export const observeOutputs = (page: Playwright.Page) =>
  Effect.gen(function* () {
    const collected: Array<OutputReading> = [];
    outputsByPage.set(page, collected);
    const { filePath } = yield* probeAssetPath("outputs.js").pipe(
      Effect.map((p) => ({ filePath: p })),
    );
    yield* tryPlaywright(async () => {
      await page.exposeBinding("__leafOutputValue", (source, rawValue: unknown) => {
        if (!Predicate.isObject(rawValue)) return;
        const entry: OutputReading = {
          tag: typeof rawValue["tag"] === "string" ? rawValue["tag"] : "",
          id: typeof rawValue["id"] === "string" ? rawValue["id"] : "",
          output: typeof rawValue["output"] === "string" ? rawValue["output"] : "",
          contract:
            typeof rawValue["contract"] === "string" ? rawValue["contract"] : "",
          value: rawValue["value"],
          ...(source.frame !== page.mainFrame()
            ? { document: source.frame.url() }
            : {}),
        };
        collected.push(entry);
      });
      await page.addInitScript({ path: filePath });
    });
  });

// Every function below runs serialized inside the browser via Playwright
// `evaluate` / `waitForFunction` (`typeof fn === "function"`), so each must be
// completely self-contained with zero references to outer module bindings.
const outputsReportedFn = (): boolean =>
  (globalThis as RenderBrowserGlobal).__leafOutputsReported?.() ?? true;

const loadProbesFn = (route: string): boolean | null =>
  (globalThis as RenderBrowserGlobal).__leafRenderDriver?.load(route) ?? null;

const probesSettledFn = (route: string): boolean | null => {
  try {
    return (globalThis as RenderBrowserGlobal).__leafRenderDriver?.load(route) ?? null;
  } catch {
    return true;
  }
};

const probeFn = (call: ProbeCallArg): unknown =>
  (globalThis as RenderBrowserGlobal).__leafRenderDriver!.call(call);

const requestFrameFn = (): number | null =>
  (globalThis as RenderBrowserGlobal).__leafRenderDriver?.requestFrame() ?? null;

const framePresentedFn = (asked: number): boolean =>
  (globalThis as RenderBrowserGlobal).__leafRenderDriver!.framePresented(asked);

const frameAndSettledFn = ({
  asked,
  facts,
}: {
  readonly asked: number;
  readonly facts: ReadonlyArray<string> | null;
}): boolean => {
  const g = globalThis as RenderBrowserGlobal;
  if (!g.__leafRenderDriver!.framePresented(asked)) return false;
  const state = g.__leafRenderDriver!.renderingState();
  return (
    (facts ?? Object.keys(state)).every((fact) => Boolean(state[fact])) &&
    (!g.window?.lfInputRenderingOpen || !g.window.lfInputRenderingOpen())
  );
};

const refusedFn = (): string | null => {
  const root = (globalThis as RenderBrowserGlobal).document.documentElement;
  return root.hasAttribute("data-lf-startup-error") &&
    !root.hasAttribute("data-lf-interactive")
    ? (root.dataset["lfStartupError"] ?? "")
    : null;
};

const probeOrRefusedFn = (call: ProbeCallArg): unknown => {
  const g = globalThis as RenderBrowserGlobal;
  const answer = g.__leafRenderDriver!.call(call);
  if (answer) return answer;
  const root = g.document.documentElement;
  return (
    root.hasAttribute("data-lf-startup-error") &&
    !root.hasAttribute("data-lf-interactive")
  );
};

const standingMovedFn = ({
  asked,
  refusable,
  last,
}: StandingMovedArg): unknown => {
  const g = globalThis as RenderBrowserGlobal;
  const root = g.document.documentElement;
  const refused =
    refusable &&
    root.hasAttribute("data-lf-startup-error") &&
    !root.hasAttribute("data-lf-interactive");
  let now: unknown;
  if (refused) {
    now = "refused";
  } else {
    const entry = g.document.querySelector("script[data-lf-entry]");
    if (!entry?.lfReadiness) {
      now = ["started", 0];
    } else {
      const stage = entry.lfReadiness(asked.held, asked.through ?? undefined);
      now =
        stage === null
          ? "ready"
          : [stage, entry.lfArrivalsOutstanding?.() ?? 0];
    }
  }
  return JSON.stringify(now) !== JSON.stringify(last) && now;
};

const outstandingFn = (asked: ReadinessAskedArg): string => {
  const entry = (globalThis as RenderBrowserGlobal).document.querySelector(
    "script[data-lf-entry]",
  );
  if (!entry?.lfReadiness) return "started";
  const stage = entry.lfReadiness(asked.held, asked.through ?? undefined);
  return stage === null ? "ready" : stage;
};

const paintsAskedFn = (): ReadonlyArray<string> => {
  const asked = (globalThis as RenderBrowserGlobal).document
    .querySelector("script[data-lf-entry]")
    ?.lfPaintsAsked?.();
  return (asked ?? []).map(
    (el) => `<${el.localName}${el.id ? ` id=${el.id}` : ""}>`,
  );
};

const presentationStandingFn = (): Readonly<Record<string, unknown>> | null =>
  (globalThis as RenderBrowserGlobal).document
    .querySelector("script[data-lf-entry]")
    ?.lfPresentationStanding?.() ?? null;

const UNREADY_MESSAGES: Readonly<Record<string, string>> = {
  answering: "the page stopped answering",
  started: "the runtime never started",
  upgraded: "the widget layer never finished upgrading",
  state: "the runtime never applied the state the server held",
  presented: "the runtime never presented the page after applying its current state",
  arrived: "work the page deferred past presentation never landed",
  rendering: "the page's rendering never settled",
};

const waitForDriver = (
  target: ProbeTarget,
  wait: (options: { readonly timeout: number; readonly polling: number }) => Promise<Playwright.JSHandle>,
  missing: string,
  timeoutOverride?: number,
): Effect.Effect<void, ProbeTimeoutError | PlaywrightOpError> =>
  Effect.gen(function* () {
    const timeout = pageProbeTimeout(target, timeoutOverride);
    yield* tryPlaywright(async () => {
      const handle = await wait({ timeout, polling: PROBE_POLL_MS });
      await handle.dispose();
    }).pipe(
      Effect.catchIf(
        (err) => err.isTimeout,
        (err) =>
          Effect.fail(
            new ProbeTimeoutError({
              message: `${missing} within ${timeout}ms`,
              cause: err.cause,
            }),
          ),
      ),
    );
  });

export const outputValues = (
  page: Playwright.Page,
): Effect.Effect<
  ReadonlyArray<OutputReading>,
  ProbeTimeoutError | PlaywrightOpError
> =>
  Effect.gen(function* () {
    for (const frame of page.frames()) {
      yield* waitForDriver(
        frame,
        (opts) => frame.waitForFunction(outputsReportedFn, undefined, opts),
        "a published output never reached Leaf",
      ).pipe(
        Effect.catchTag("PlaywrightOpError", (err) =>
          frame.isDetached() ? Effect.void : Effect.fail(err),
        ),
      );
    }
    return outputsByPage.get(page) ?? [];
  });

const loadProbes = (target: ProbeTarget, timeoutMs: number) =>
  Effect.gen(function* () {
    let loaded = yield* tryPlaywright(() =>
      target.evaluate(loadProbesFn, PROBE_ROUTE),
    );
    if (loaded === null) {
      yield* ensureDriver(target);
      loaded = yield* tryPlaywright(() =>
        target.evaluate(loadProbesFn, PROBE_ROUTE),
      );
    }
    if (!loaded) {
      yield* tryPlaywright(async () => {
        const handle = await target.waitForFunction(probesSettledFn, PROBE_ROUTE, {
          timeout: timeoutMs,
          polling: PROBE_POLL_MS,
        });
        await handle.dispose();
      }).pipe(
        Effect.catchIf(
          (err) => err.isTimeout,
          (err) =>
            Effect.fail(
              new PlaywrightOpError({
                message: `Leaf browser probes did not load from ${PROBE_ROUTE} within ${timeoutMs}ms`,
                isTimeout: false,
                cause: err.cause,
              }),
            ),
        ),
      );
      yield* tryPlaywright(() => target.evaluate(loadProbesFn, PROBE_ROUTE));
    }
  });

export const evaluateProbe = <A = unknown>(
  target: ProbeTarget,
  name: string,
  ...args: ReadonlyArray<unknown>
) =>
  Effect.gen(function* () {
    yield* loadProbes(target, pageProbeTimeout(target));
    return (yield* tryPlaywright(() =>
      target.evaluate(probeFn, { name, args }),
    )) as A;
  });

const refuseUnstarted = (
  target: ProbeTarget,
): Effect.Effect<void, PageNotReadyError | PlaywrightOpError> =>
  Effect.gen(function* () {
    const reason = yield* tryPlaywright(() => target.evaluate(refusedFn));
    if (reason !== null) {
      return yield* new PageNotReadyError({
        stage: "refused",
        message: `the runtime could not start: ${reason}`,
      });
    }
  });

export const waitForProbe = (
  target: ProbeTarget,
  name: string,
  args: ReadonlyArray<unknown> = [],
  options?: {
    readonly timeoutMs?: number | undefined;
    readonly fixedServer?: boolean | undefined;
  },
) =>
  Effect.gen(function* () {
    const timeout = pageProbeTimeout(target, options?.timeoutMs);
    const fixedServer = options?.fixedServer ?? false;
    yield* loadProbes(target, timeout);
    yield* tryPlaywright(async () => {
      const handle = await target.waitForFunction(
        fixedServer ? probeOrRefusedFn : probeFn,
        { name, args },
        { timeout, polling: PROBE_POLL_MS },
      );
      await handle.dispose();
    }).pipe(
      Effect.catchIf(
        (err) => err.isTimeout,
        (err) =>
          Effect.fail(
            new ProbeTimeoutError({
              message: `Leaf wait probe ${name} did not become true within ${timeout}ms`,
              cause: err.cause,
            }),
          ),
      ),
    );
    if (fixedServer) {
      yield* refuseUnstarted(target);
    }
  });

const requestFrame = (target: ProbeTarget) =>
  Effect.gen(function* () {
    let requested = yield* tryPlaywright(() => target.evaluate(requestFrameFn));
    if (requested === null) {
      yield* ensureDriver(target);
      requested = yield* tryPlaywright(() => target.evaluate(requestFrameFn));
    }
    if (requested === null) {
      return yield* new PlaywrightOpError({
        message: "render-probe driver failed to install",
        isTimeout: false,
      });
    }
    return requested;
  });

const boundedRead = <A>(
  read: (options: { readonly timeout: number }) => Promise<Playwright.JSHandle<A>>,
): Effect.Effect<A | undefined, PlaywrightOpError> =>
  tryPlaywright(async () => {
    const handle = await read({ timeout: STAGE_READ_MS });
    const value = await handle.jsonValue();
    await handle.dispose();
    return value;
  }).pipe(
    Effect.catchIf(
      (err) => err.isTimeout,
      () => Effect.undefined,
    ),
  );

export const oneFrame = (target: ProbeTarget, timeoutMs?: number) =>
  Effect.gen(function* () {
    const asked = yield* requestFrame(target);
    yield* waitForDriver(
      target,
      (opts) => target.waitForFunction(framePresentedFn, asked, opts),
      "no rendering update arrived",
      timeoutMs,
    );
  });

export const rendered = (
  target: ProbeTarget,
  options?: {
    readonly facts?: ReadonlyArray<string> | undefined;
    readonly timeoutMs?: number | undefined;
  },
) =>
  Effect.gen(function* () {
    const requested = yield* requestFrame(target);
    const timeout = pageProbeTimeout(target, options?.timeoutMs);
    yield* waitForDriver(
      target,
      (opts) =>
        target.waitForFunction(
          frameAndSettledFn,
          { asked: requested, facts: options?.facts ?? null },
          opts,
        ),
      "the page's rendering never settled",
      timeout,
    ).pipe(
      Effect.catchTag("ProbeTimeoutError", (timeoutErr) =>
        Effect.gen(function* () {
          const presented = yield* boundedRead((opts) =>
            target.waitForFunction(
              (frame: number) => [
                Boolean(
                  (
                    globalThis as RenderBrowserGlobal
                  ).__leafRenderDriver?.framePresented(frame),
                ),
              ],
              Math.trunc(requested),
              opts,
            ),
          );
          if (!Array.isArray(presented) || presented[0] !== true) {
            return yield* new ProbeTimeoutError({
              message: `no rendering update arrived within ${timeout}ms`,
              cause: timeoutErr.cause,
            });
          }
          return yield* timeoutErr;
        }),
      ),
    );
  });

class HandoverProgress {
  private readonly fewest = new Map<string, number>();

  moved(stage: string, left: number): boolean {
    const previous = this.fewest.get(stage);
    if (previous !== undefined && left >= previous) return false;
    this.fewest.set(stage, left);
    return true;
  }
}

export const waitUntilReady = (
  target: ProbeTarget,
  state?: HeldServerState | null,
  options?: {
    readonly through?: string | undefined;
    readonly timeoutMs?: number | undefined;
    readonly fixedServer?: boolean | undefined;
  },
): Effect.Effect<void, PageNotReadyError | PlaywrightOpError> =>
  Effect.gen(function* () {
    const asked = {
      held:
        state == null ? null : { reading: state.reading, taken: state.taken },
      through: options?.through ?? null,
    };
    const timeoutMs = options?.timeoutMs ?? HANDOVER_DEADLINE_MS;
    const fixedServer = options?.fixedServer ?? false;
    const progress = new HandoverProgress();
    let standing: unknown = null;
    const startNow = yield* Clock.currentTimeMillis;
    let stallsAt = startNow + timeoutMs;
    let left = timeoutMs;

    while (left > 0) {
      const step = yield* tryPlaywright(async () => {
        const handle = await target.waitForFunction(
          standingMovedFn,
          { asked, refusable: fixedServer, last: standing },
          { timeout: left, polling: PROBE_POLL_MS },
        );
        const value: unknown = await handle.jsonValue();
        await handle.dispose();
        return value;
      }).pipe(Effect.result);

      if (step._tag === "Failure") {
        const err = step.failure;
        if (err.isTimeout) break;
        if (err.message.includes(DOCUMENT_REPLACED)) {
          standing = null;
          const now = yield* Clock.currentTimeMillis;
          left = Math.round(stallsAt - now);
          continue;
        }
        return yield* err;
      }

      standing = step.success;
      if (standing === "ready" || standing === "refused") {
        if (fixedServer) {
          yield* refuseUnstarted(target);
        }
        return;
      }
      if (
        Array.isArray(standing) &&
        typeof standing[0] === "string" &&
        typeof standing[1] === "number"
      ) {
        const now = yield* Clock.currentTimeMillis;
        if (progress.moved(standing[0], standing[1])) {
          stallsAt = now + timeoutMs;
          left = timeoutMs;
        } else {
          left = Math.round(stallsAt - now);
        }
      } else {
        const now = yield* Clock.currentTimeMillis;
        left = Math.round(stallsAt - now);
      }
    }

    const stage = yield* tryPlaywright(async () => {
      const handle = await target.waitForFunction(outstandingFn, asked, {
        timeout: STAGE_READ_MS,
      });
      const value = (await handle.jsonValue()) as string;
      await handle.dispose();
      return value;
    }).pipe(
      Effect.catchIf(
        (err) => err.isTimeout,
        () => Effect.succeed("answering"),
      ),
    );

    if (stage === "ready") return;
    const baseWords =
      stage === "state" && asked.held !== null
        ? `the runtime never applied the state the server held (reading ${asked.held.reading})`
        : (UNREADY_MESSAGES[stage] ?? `page unready at stage ${stage}`);
    let message = `${baseWords}: no progress in ${timeoutMs}ms`;
    if (stage === "rendering") {
      const painting =
        (yield* boundedRead((opts) =>
          target.waitForFunction(paintsAskedFn, undefined, opts),
        )) ?? [];
      if (painting.length > 0) {
        const were = painting.length === 1 ? "was" : "were";
        message += `, and ${painting.join(", ")} ${were} still asking for a paint`;
      }
    }
    if (stage === "upgraded" || stage === "presented") {
      const presenting = yield* boundedRead((opts) =>
        target.waitForFunction(presentationStandingFn, undefined, opts),
      );
      if (Predicate.isObject(presenting)) {
        const pending = Array.isArray(presenting["pending"])
          ? presenting["pending"].filter(
              (item): item is string => typeof item === "string",
            )
          : [];
        if (pending.length > 0) {
          message += `, and its presentation still waited on ${pending.join(", ")}`;
        } else {
          message += ", with its presentation complete";
        }
      }
    }
    return yield* new PageNotReadyError({ stage, message });
  });

const holdersFn = (frame: BrowserScrollNode) => {
  const held: Array<readonly [BrowserScrollNode, number, number]> = [];
  for (
    let node: BrowserScrollNode | null | undefined = frame;
    node;
    node = node.assignedSlot ?? node.parentElement ?? node.getRootNode().host
  ) {
    held.push([node, node.scrollLeft, node.scrollTop]);
  }
  return held;
};

const putBackFn = (
  held: ReadonlyArray<readonly [BrowserScrollNode, number, number]>,
) => {
  for (const [node, left, top] of held) {
    node.scrollTo({ left, top, behavior: "instant" });
  }
};

const showsFn = (frame: BrowserFrameElement): boolean =>
  frame.checkVisibility({ visibilityProperty: true });

const unseenFn = (frame: BrowserFrameElement): boolean =>
  frame.hasAttribute("data-lf-unseen");

const seenFn = (frame: BrowserFrameElement): boolean =>
  !frame.hasAttribute("data-lf-unseen");

const renderedFrameFn = (): Promise<boolean> =>
  new Promise((settle) => {
    const win = (globalThis as RenderBrowserGlobal).window!;
    win.setTimeout!(() => settle(false), 5000);
    win.requestAnimationFrame!(() =>
      win.requestAnimationFrame!(() => win.setTimeout!(() => settle(true))),
    );
  });

const isLeafFrameFn = (): boolean =>
  Boolean(
    (globalThis as RenderBrowserGlobal).document.querySelector(
      "script[data-lf-entry]",
    )?.lfReadiness,
  );

const leafFrame = (frame: Playwright.Frame) =>
  tryPlaywright(() => frame.evaluate(isLeafFrameFn));

const holdingFrames = (frame: Playwright.Frame) =>
  tryPlaywright(async () => {
    const elements: Array<Playwright.ElementHandle> = [];
    let current: Playwright.Frame | null = frame;
    while (current !== null && current.parentFrame() !== null) {
      elements.push(await current.frameElement());
      current = current.parentFrame();
    }
    return elements;
  });

const showFrame = (
  frame: Playwright.Frame,
  page: Playwright.Page,
  state: HeldServerState | null | undefined,
  readyOptions: {
    readonly through?: string | undefined;
    readonly timeoutMs?: number | undefined;
    readonly fixedServer?: boolean | undefined;
  },
) =>
  Effect.gen(function* () {
    const elements = yield* holdingFrames(frame);
    const allShown = yield* tryPlaywright(async () => {
      for (const el of elements) {
        if (!(await el.evaluate(showsFn))) return false;
      }
      return true;
    });
    if (!allShown) return;

    const held = yield* tryPlaywright(async () => {
      const list: Array<Playwright.JSHandle> = [];
      for (const el of elements) {
        list.push(await el.evaluateHandle(holdersFn));
      }
      return list;
    });

    const holder = yield* tryPlaywright(() => elements[0]!.ownerFrame());
    yield* Effect.gen(function* () {
      let scrolledAll = true;
      for (const el of [...elements].reverse()) {
        const owner = yield* tryPlaywright(() => el.ownerFrame());
        if (owner !== null && owner.parentFrame() !== null) {
          const renderedOk = yield* tryPlaywright(() =>
            owner.evaluate(renderedFrameFn),
          );
          if (!renderedOk) {
            scrolledAll = false;
            break;
          }
        }
        yield* tryPlaywright(() => el.scrollIntoViewIfNeeded());
      }
      if (scrolledAll && holder !== null) {
        yield* tryPlaywright(() => holder.evaluate(renderedFrameFn));
        const seen = yield* tryPlaywright(() => elements[0]!.evaluate(seenFn));
        if (seen) {
          if (holder.parentFrame() === null) {
            yield* waitUntilReady(page, state, readyOptions);
          } else {
            yield* waitUntilReady(holder, undefined, {
              timeoutMs: readyOptions.timeoutMs,
            });
          }
        }
      }
    }).pipe(
      Effect.catchIf(
        (err): err is PlaywrightOpError =>
          err._tag === "PlaywrightOpError" && err.isTimeout,
        () => Effect.void,
      ),
      Effect.ensuring(
        Effect.promise(async () => {
          for (const boxes of held) {
            await boxes.evaluate(putBackFn).catch(() => undefined);
            await boxes.dispose().catch(() => undefined);
          }
          for (const el of elements) {
            await el.dispose().catch(() => undefined);
          }
        }),
      ),
    );
  });

const awaitUnshown = (frame: Playwright.Frame) =>
  Effect.gen(function* () {
    const element = yield* tryPlaywright(() => frame.frameElement());
    yield* Effect.gen(function* () {
      const seen = yield* tryPlaywright(() => element.evaluate(seenFn));
      if (seen) return;
      const ready = yield* waitUntilReady(frame, undefined, {
        timeoutMs: UNSHOWN_STALL_MS,
      }).pipe(Effect.result);
      if (ready._tag === "Failure") {
        if (ready.failure._tag === "PageNotReadyError") return;
        return yield* ready.failure;
      }
      const owner = yield* tryPlaywright(() => element.ownerFrame());
      if (owner !== null) {
        const timeout = pageProbeTimeout(owner);
        yield* tryPlaywright(async () => {
          const handle = await owner.waitForFunction(seenFn, element, {
            timeout,
            polling: PROBE_POLL_MS,
          });
          await handle.dispose();
        }).pipe(
          Effect.catchIf(
            (err) => err.isTimeout,
            (err) =>
              Effect.fail(
                new ProbeTimeoutError({
                  message: `the sample's host never heard it arrive within ${timeout}ms`,
                  cause: err.cause,
                }),
              ),
          ),
        );
      }
    }).pipe(
      Effect.ensuring(
        Effect.promise(() => element.dispose().catch(() => undefined)),
      ),
    );
  });

export const startNearWork = (
  target: ProbeTarget,
  state?: HeldServerState | null,
  options?: {
    readonly through?: string | undefined;
    readonly timeoutMs?: number | undefined;
    readonly fixedServer?: boolean | undefined;
  },
) =>
  Effect.gen(function* () {
    const readyOptions = options ?? {};
    yield* evaluateProbe(target, "startNearWork");
    yield* waitUntilReady(target, state, readyOptions);
    const page = ownerPage(target);
    let frames = page.frames();
    const tried = new Set<Playwright.Frame>(frames[0] ? [frames[0]] : []);
    while (true) {
      const untried = frames.filter((frame) => !tried.has(frame));
      if (untried.length === 0) break;
      for (const frame of untried) {
        tried.add(frame);
        yield* Effect.gen(function* () {
          const holder = frame.parentFrame();
          if (holder !== null && holder.parentFrame() !== null) {
            const holderEl = yield* tryPlaywright(() => holder.frameElement());
            const holderSeen = yield* tryPlaywright(() =>
              holderEl.evaluate(seenFn),
            ).pipe(
              Effect.ensuring(
                Effect.promise(() => holderEl.dispose().catch(() => undefined)),
              ),
            );
            if (holderSeen && (yield* leafFrame(holder))) {
              yield* waitUntilReady(holder, undefined, {
                timeoutMs: readyOptions.timeoutMs,
              });
            }
          }
          const frameEl = yield* tryPlaywright(() => frame.frameElement());
          const unseen = yield* tryPlaywright(() =>
            frameEl.evaluate(unseenFn),
          ).pipe(
            Effect.ensuring(
              Effect.promise(() => frameEl.dispose().catch(() => undefined)),
            ),
          );
          if (unseen) {
            yield* showFrame(frame, page, state, readyOptions);
            yield* awaitUnshown(frame);
          }
        }).pipe(
          Effect.catchTag("PlaywrightOpError", (err) =>
            frame.isDetached() ? Effect.void : Effect.fail(err),
          ),
        );
      }
      frames = page.frames();
    }
    if (tried.size > 1) {
      yield* rendered(target);
      yield* waitUntilReady(target, state, readyOptions);
    }
  });

export const installWindowErrors = (
  target: ProbeTarget,
  heard: (error: WindowErrorPayload) => void,
) =>
  Effect.gen(function* () {
    yield* installDriver(target);
    const page = ownerPage(target);
    let listeners = windowErrorListenersByPage.get(page);
    if (listeners === undefined) {
      listeners = [];
      windowErrorListenersByPage.set(page, listeners);
      const { filePath } = yield* probeAssetPath("init.js").pipe(
        Effect.map((p) => ({ filePath: p })),
      );
      const activeListeners = listeners;
      yield* tryPlaywright(async () => {
        await page.exposeBinding("__leafWindowError", (_source, raw: unknown) => {
          if (!Predicate.isObject(raw)) return;
          const payload: WindowErrorPayload = {
            text: typeof raw["text"] === "string" ? raw["text"] : String(raw["text"] ?? ""),
            resizeLoop: Boolean(raw["resizeLoop"]),
          };
          for (const listener of activeListeners) listener(payload);
        });
        await page.addInitScript({ path: filePath });
      });
    }
    listeners.push(heard);
  });
