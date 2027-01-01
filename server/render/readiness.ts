/**
 * Leaf's one readiness driver: how a Playwright page is asked for a rendering update,
 * for a browser probe's reading, and for each stage between its load and being ready.
 *
 * Plain promises, so the render check (`probes.ts`, which makes each wait an Effect),
 * `leaf-dev` (`dev/ts/lib/browser.ts`) and the Playwright suite
 * (`tests/e2e/harness/waits.ts`) wait on one page in one way and report a stall in one
 * set of words. A wait whose time runs out rejects with `PageNotReadyError` or
 * `ProbeTimeoutError`, and any other failure with Playwright's own error.
 */
import type * as Playwright from "playwright-core";
import { readRenderProbe, within } from "../platform/render-host";

export const SERVED_TIMEOUT_MS = 120_000;
/** How long a page may make no progress towards ready. */
export const HANDOVER_DEADLINE_MS = 240_000;
/** How long a page that is otherwise ready may keep drawing before the render check takes
 *  its motion for the page's own. Leaf's rendering settles within a few frames. */
const MOTION_MS = 5_000;
export const PROBE_POLL_MS = 4;
// Playwright waits without end on an `evaluate` in a page whose script never returns.
// This is longer than every limit the calls below give Playwright themselves.
export const PLAYWRIGHT_CALL_LIMIT_MS = 300_000;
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
  readonly lfRenderingState?: () => Readonly<Record<string, boolean>>;
  readonly lfRenderReadiness?: () => Readonly<Record<string, unknown>> | null;
}

export interface RenderBrowserGlobal {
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

export class PageNotReadyError extends Error {
  readonly _tag = "PageNotReadyError";
  override readonly name = "PageNotReadyError";
  readonly stage: string;

  constructor(options: { readonly stage: string; readonly message: string }) {
    super(options.message);
    this.stage = options.stage;
  }
}

export class ProbeTimeoutError extends Error {
  readonly _tag = "ProbeTimeoutError";
  override readonly name = "ProbeTimeoutError";

  constructor(options: { readonly message: string; readonly cause?: unknown }) {
    super(options.message, { cause: options.cause });
  }
}

export type ProbeTarget = Playwright.Page | Playwright.Frame;

export interface HeldServerState {
  readonly reading: string;
  readonly taken: number;
}

export interface ReadinessOptions {
  readonly through?: string | undefined;
  readonly timeoutMs?: number | undefined;
  /** Whether the page's server stays the same, so a refused start is final. */
  readonly fixedServer?: boolean | undefined;
  /** Whether a page that only goes on drawing is ready. A script that restyles something
   *  each frame has Leaf lay its margin out each frame, for as long as the script runs. */
  readonly admitsMotion?: boolean | undefined;
}

export const ownerPage = (target: ProbeTarget): Playwright.Page =>
  "mainFrame" in target ? target : target.page();

const probeTimeoutByPage = new WeakMap<Playwright.Page, number>();
const driverInstalledPages = new WeakSet<Playwright.Page>();
/** Those a wait found in endless motion (`admitsMotion`), whose updates never settle. */
const moving = new WeakSet<ProbeTarget>();

export const setPageProbeTimeout = (page: Playwright.Page, timeoutMs: number): void => {
  probeTimeoutByPage.set(page, timeoutMs);
};

const pageProbeTimeout = (target: ProbeTarget, override?: number): number =>
  override ?? probeTimeoutByPage.get(ownerPage(target)) ?? SERVED_TIMEOUT_MS;

export const isPlaywrightTimeout = (error: unknown): boolean =>
  error instanceof Error && error.name === "TimeoutError";

const answered = <A>(call: () => Promise<A>): Promise<A> =>
  within(PLAYWRIGHT_CALL_LIMIT_MS, call, () =>
    Object.assign(new Error("the page stopped answering"), { name: "TimeoutError" }),
  );

// Every function below runs serialized inside the browser via Playwright
// `evaluate` / `waitForFunction` (`typeof fn === "function"`), so each must be
// completely self-contained with zero references to outer module bindings.
const loadProbesFn = (route: string): boolean | null =>
  (globalThis as unknown as RenderBrowserGlobal).__leafRenderDriver?.load(route) ??
  null;

const probesSettledFn = (route: string): boolean | null => {
  try {
    return (
      (globalThis as unknown as RenderBrowserGlobal).__leafRenderDriver?.load(route) ??
      null
    );
  } catch {
    return true;
  }
};

const probeFn = (call: ProbeCallArg): unknown =>
  (globalThis as unknown as RenderBrowserGlobal).__leafRenderDriver!.call(call);

const requestFrameFn = (): number | null =>
  (globalThis as unknown as RenderBrowserGlobal).__leafRenderDriver?.requestFrame() ??
  null;

const framePresentedFn = (asked: number): boolean =>
  (globalThis as unknown as RenderBrowserGlobal).__leafRenderDriver!.framePresented(
    asked,
  );

// In an array, so that a wait on either answer ends.
const framePresentedReadingFn = (asked: number): ReadonlyArray<boolean> => [
  Boolean(
    (globalThis as unknown as RenderBrowserGlobal).__leafRenderDriver?.framePresented(
      asked,
    ),
  ),
];

const frameAndSettledFn = ({
  asked,
  facts,
}: {
  readonly asked: number;
  readonly facts: ReadonlyArray<string> | null;
}): boolean => {
  const g = globalThis as unknown as RenderBrowserGlobal;
  if (!g.__leafRenderDriver!.framePresented(asked)) return false;
  const state = g.__leafRenderDriver!.renderingState();
  return (
    (facts ?? Object.keys(state)).every((fact) => Boolean(state[fact])) &&
    (!g.window?.lfInputRenderingOpen || !g.window.lfInputRenderingOpen())
  );
};

export const refusedFn = (): string | null => {
  const root = (globalThis as unknown as RenderBrowserGlobal).document.documentElement;
  return root.hasAttribute("data-lf-startup-error") &&
    !root.hasAttribute("data-lf-interactive")
    ? (root.dataset["lfStartupError"] ?? "")
    : null;
};

const probeOrRefusedFn = (call: ProbeCallArg): unknown => {
  const g = globalThis as unknown as RenderBrowserGlobal;
  const answer = g.__leafRenderDriver!.call(call);
  if (answer) return answer;
  const root = g.document.documentElement;
  return (
    root.hasAttribute("data-lf-startup-error") &&
    !root.hasAttribute("data-lf-interactive")
  );
};

export const readinessChangedFn = ({
  asked,
  refusable,
  last,
}: StandingMovedArg): unknown => {
  const g = globalThis as unknown as RenderBrowserGlobal;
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
      now = stage === null ? "ready" : [stage, entry.lfArrivalsOutstanding?.() ?? 0];
    }
  }
  return JSON.stringify(now) !== JSON.stringify(last) && now;
};

const preparedFn = (): boolean =>
  (globalThis as unknown as RenderBrowserGlobal).document
    .querySelector("script[data-lf-entry]")
    ?.lfRenderingState?.()["preparationsSettled"] === true;

const outstandingFn = (asked: ReadinessAskedArg): string => {
  const entry = (globalThis as unknown as RenderBrowserGlobal).document.querySelector(
    "script[data-lf-entry]",
  );
  if (!entry?.lfReadiness) return "started";
  const stage = entry.lfReadiness(asked.held, asked.through ?? undefined);
  return stage === null ? "ready" : stage;
};

const paintsAskedFn = (): ReadonlyArray<string> => {
  const asked = (globalThis as unknown as RenderBrowserGlobal).document
    .querySelector("script[data-lf-entry]")
    ?.lfPaintsAsked?.();
  return (asked ?? []).map((el) => `<${el.localName}${el.id ? ` id=${el.id}` : ""}>`);
};

const renderReadinessFn = (): Readonly<Record<string, unknown>> | null =>
  (globalThis as unknown as RenderBrowserGlobal).document
    .querySelector("script[data-lf-entry]")
    ?.lfRenderReadiness?.() ?? null;

export const UNREADY_MESSAGES: Readonly<Record<string, string>> = {
  answering:
    "the page stopped answering, as when a script of its own never stops running",
  started: "the runtime never started",
  upgraded: "the page's widgets and scripts never finished starting",
  state: "the runtime never applied the state the server held",
  presented: "the runtime never presented the page after applying its current state",
  arrived: "work the page deferred past presentation never landed",
  rendering: "the page's rendering never settled",
};

type Wait<A = unknown> = (options: {
  readonly timeout: number;
  readonly polling: number;
}) => Promise<Playwright.JSHandle<A>>;

const readWhen = <A>(wait: Wait<A>, timeout: number): Promise<A> =>
  answered(async () => {
    const handle = await wait({ timeout, polling: PROBE_POLL_MS });
    const value = await handle.jsonValue();
    await handle.dispose();
    return value;
  });

export const waitForDriver = async (
  target: ProbeTarget,
  wait: Wait,
  missing: string,
  timeoutMs?: number,
): Promise<void> => {
  const timeout = pageProbeTimeout(target, timeoutMs);
  try {
    await answered(async () => {
      const handle = await wait({ timeout, polling: PROBE_POLL_MS });
      await handle.dispose();
    });
  } catch (cause) {
    if (!isPlaywrightTimeout(cause)) throw cause;
    throw new ProbeTimeoutError({ message: `${missing} within ${timeout}ms`, cause });
  }
};

const diagnosis = async <A>(wait: Wait<A>): Promise<A | undefined> => {
  try {
    return await readWhen(wait, STAGE_READ_MS);
  } catch (cause) {
    if (isPlaywrightTimeout(cause)) return undefined;
    throw cause;
  }
};

export const installDriver = async (target: ProbeTarget): Promise<void> => {
  const page = ownerPage(target);
  if (driverInstalledPages.has(page)) return;
  await answered(() => page.addInitScript(readRenderProbe("driver.ts")));
  driverInstalledPages.add(page);
};

/** `read`'s answer from the driver, which is put in a document that lacks it. */
const fromDriver = async <A>(
  target: ProbeTarget,
  read: () => Promise<A | null>,
): Promise<A> => {
  const first = await answered(read);
  if (first !== null) return first;
  await installDriver(target);
  await answered(() => target.evaluate(readRenderProbe("driver.ts")));
  const second = await answered(read);
  if (second === null) throw new Error("render-probe driver failed to install");
  return second;
};

const loadProbes = async (target: ProbeTarget, timeout: number): Promise<void> => {
  const load = () => target.evaluate(loadProbesFn, PROBE_ROUTE);
  if (await fromDriver(target, load)) return;
  await waitForDriver(
    target,
    (opts) => target.waitForFunction(probesSettledFn, PROBE_ROUTE, opts),
    `Leaf browser probes did not load from ${PROBE_ROUTE}`,
    timeout,
  ).catch((error: unknown) => {
    // A fault in what serves the probes rather than a page that is slow to answer one.
    throw error instanceof ProbeTimeoutError
      ? new Error(error.message, { cause: error.cause })
      : error;
  });
  // Throws what the module threw, where that ended the wait.
  await answered(load);
};

export const evaluateProbe = async <A = unknown>(
  target: ProbeTarget,
  name: string,
  ...args: ReadonlyArray<unknown>
): Promise<A> => {
  await loadProbes(target, pageProbeTimeout(target));
  return (await answered(() => target.evaluate(probeFn, { name, args }))) as A;
};

const refuseUnstarted = async (target: ProbeTarget): Promise<void> => {
  const reason = await answered(() => target.evaluate(refusedFn));
  if (reason !== null) {
    throw new PageNotReadyError({
      stage: "refused",
      message: `the runtime could not start: ${reason}`,
    });
  }
};

export const waitForProbe = async (
  target: ProbeTarget,
  name: string,
  args: ReadonlyArray<unknown> = [],
  options: Omit<ReadinessOptions, "through"> = {},
): Promise<void> => {
  const timeout = pageProbeTimeout(target, options.timeoutMs);
  await loadProbes(target, timeout);
  await waitForDriver(
    target,
    (opts) =>
      target.waitForFunction(
        options.fixedServer ? probeOrRefusedFn : probeFn,
        { name, args },
        opts,
      ),
    `Leaf wait probe ${name} did not become true`,
    timeout,
  );
  if (options.fixedServer) await refuseUnstarted(target);
};

const requestFrame = (target: ProbeTarget): Promise<number> =>
  fromDriver(target, () => target.evaluate(requestFrameFn));

/** Wait until one whole rendering update (layout, then its ResizeObserver and
 *  IntersectionObserver deliveries) has run since the call. */
export const oneFrame = async (
  target: ProbeTarget,
  timeoutMs?: number,
): Promise<void> => {
  const asked = await requestFrame(target);
  await waitForDriver(
    target,
    (opts) => target.waitForFunction(framePresentedFn, asked, opts),
    "no rendering update arrived",
    timeoutMs,
  );
};

/** Whether the page still draws frames, as one in motion does and a stopped one doesn't. */
const draws = (target: ProbeTarget): Promise<boolean> =>
  oneFrame(target, MOTION_MS).then(
    () => true,
    (error: unknown) => {
      if (error instanceof ProbeTimeoutError) return false;
      throw error;
    },
  );

/** Wait until the runtime has rendered every update queued by input so far. By default
 *  every fact of the page's rendering state must be settled; `facts` selects some, such
 *  as `["updatesSettled"]` while a preparation is held open. */
export const rendered = async (
  target: ProbeTarget,
  options: {
    readonly facts?: ReadonlyArray<string> | undefined;
    readonly timeoutMs?: number | undefined;
  } = {},
): Promise<void> => {
  const facts = options.facts ?? (moving.has(target) ? ["preparationsSettled"] : null);
  const asked = await requestFrame(target);
  try {
    await waitForDriver(
      target,
      (opts) => target.waitForFunction(frameAndSettledFn, { asked, facts }, opts),
      "the page's rendering never settled",
      options.timeoutMs,
    );
  } catch (error) {
    if (!(error instanceof ProbeTimeoutError)) throw error;
    const presented = await diagnosis((opts) =>
      target.waitForFunction(framePresentedReadingFn, asked, opts),
    );
    if (presented?.[0]) throw error;
    throw new ProbeTimeoutError({
      message: `no rendering update arrived within ${pageProbeTimeout(target, options.timeoutMs)}ms`,
      cause: error.cause,
    });
  }
};

class HandoverProgress {
  private readonly fewest = new Map<string, number>();

  moved(stage: string, left: number): boolean {
    const previous = this.fewest.get(stage);
    if (previous !== undefined && left >= previous) return false;
    this.fewest.set(stage, left);
    return true;
  }
}

const stalledOn = async (target: ProbeTarget, stage: string): Promise<string> => {
  if (stage === "rendering") {
    const painting = await diagnosis((opts) =>
      target.waitForFunction(paintsAskedFn, undefined, opts),
    );
    if (!painting?.length) return "";
    const were = painting.length === 1 ? "was" : "were";
    return `, and ${painting.join(", ")} ${were} still asking for a paint`;
  }
  if (stage === "upgraded" || stage === "presented") {
    const standing = await diagnosis((opts) =>
      target.waitForFunction(renderReadinessFn, undefined, opts),
    );
    if (!standing) return "";
    const pending = standing["pending"];
    return Array.isArray(pending) && pending.length > 0
      ? `, and its presentation still waited on ${pending.join(", ")}`
      : ", though its widgets are drawn, as when a script file it loads never arrives";
  }
  return "";
};

/** Wait until the page states every readiness stage, or those up to `through`, for as
 *  long as it goes on making progress. `state` is what the server held when asked. */
export const waitUntilReady = async (
  target: ProbeTarget,
  state?: HeldServerState | null,
  options: ReadinessOptions = {},
): Promise<void> => {
  const {
    timeoutMs = HANDOVER_DEADLINE_MS,
    fixedServer = false,
    admitsMotion = false,
  } = options;
  const asked: ReadinessAskedArg = {
    held: state ? { reading: state.reading, taken: state.taken } : null,
    through: options.through ?? (moving.has(target) ? "arrived" : null),
  };
  const progress = new HandoverProgress();
  let standing: unknown = null;
  let stallsAt = performance.now() + timeoutMs;
  for (
    let left = timeoutMs;
    left > 0;
    left = Math.round(stallsAt - performance.now())
  ) {
    const drawing =
      admitsMotion && Array.isArray(standing) && standing[0] === "rendering";
    const wait = drawing ? Math.min(left, MOTION_MS) : left;
    try {
      standing = await readWhen(
        (opts) =>
          target.waitForFunction(
            readinessChangedFn,
            { asked, refusable: fixedServer, last: standing },
            opts,
          ),
        wait,
      );
    } catch (error) {
      if (isPlaywrightTimeout(error)) {
        if (!drawing) break;
        if (!(await answered(() => target.evaluate(preparedFn)))) continue;
        if (!(await draws(target))) continue;
        moving.add(target);
        return;
      }
      if (!String(error).includes(DOCUMENT_REPLACED)) throw error;
      standing = null;
      continue;
    }
    if (!Array.isArray(standing)) {
      if (fixedServer) await refuseUnstarted(target);
      return;
    }
    const [stage, arrivals] = standing as [string, number];
    if (progress.moved(stage, arrivals)) stallsAt = performance.now() + timeoutMs;
  }

  const stage =
    (await diagnosis((opts) => target.waitForFunction(outstandingFn, asked, opts))) ??
    "answering";
  if (stage === "ready") return;
  const words =
    stage === "state" && state
      ? `${UNREADY_MESSAGES[stage]} (reading ${state.reading})`
      : (UNREADY_MESSAGES[stage] ?? `page unready at stage ${stage}`);
  throw new PageNotReadyError({
    stage,
    message: `${words}: no progress in ${timeoutMs}ms${await stalledOn(target, stage)}`,
  });
};
