/**
 * The render check's Effect boundary over Playwright: the readiness driver's waits
 * (`readiness.ts`) as Effects, a page's published outputs and errors, its off-screen
 * samples, and scoped page and context lifecycles.
 */
import { Data, Effect, Predicate, type Scope } from "effect";
import type * as Playwright from "playwright-core";
import { renderProbePath } from "../platform/render-host";
import type { OutputReading } from "./findings";
import * as readiness from "./readiness";
import {
  type HeldServerState,
  isPlaywrightTimeout,
  ownerPage,
  PageNotReadyError,
  PLAYWRIGHT_CALL_LIMIT_MS,
  ProbeTimeoutError,
  type ProbeTarget,
  type ReadinessOptions,
  type RenderBrowserGlobal,
  SERVED_TIMEOUT_MS,
} from "./readiness";

export interface Viewport {
  readonly width: number;
  readonly height: number;
}

export const RENDER_VIEWPORT: Viewport = { width: 1280, height: 720 };
const UNSHOWN_STALL_MS = 20_000;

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

export class PlaywrightOpError extends Data.TaggedError("PlaywrightOpError")<{
  readonly message: string;
  readonly isTimeout: boolean;
  readonly cause?: unknown;
}> {}

export interface WindowErrorPayload {
  readonly text: string;
  readonly resizeLoop: boolean;
}

const outputsByPage = new WeakMap<Playwright.Page, Array<OutputReading>>();

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message.trim() : String(error).trim();

export const firstLine = (error: unknown): string => {
  const text = errorText(error);
  return text.split(/\r?\n/, 1)[0] ?? text;
};

const playwrightError = (cause: unknown): PlaywrightOpError =>
  new PlaywrightOpError({
    message: errorText(cause),
    isTimeout: isPlaywrightTimeout(cause),
    cause,
  });

export const tryPlaywright = <A>(
  run: () => Promise<A>,
): Effect.Effect<A, PlaywrightOpError> =>
  Effect.tryPromise({ try: run, catch: playwrightError }).pipe(
    Effect.timeoutOrElse({
      duration: PLAYWRIGHT_CALL_LIMIT_MS,
      orElse: () =>
        Effect.fail(
          new PlaywrightOpError({
            message: "the page stopped answering",
            isTimeout: true,
          }),
        ),
    }),
  );

/** A call of the readiness driver, which keeps the limit above itself, as an Effect that
 *  can also fail with each error class in `expected`. */
const driven =
  <
    Args extends ReadonlyArray<unknown>,
    A,
    E extends PageNotReadyError | ProbeTimeoutError = never,
  >(
    run: (...args: Args) => Promise<A>,
    ...expected: ReadonlyArray<abstract new (...args: never) => E>
  ) =>
  (...args: Args): Effect.Effect<A, E | PlaywrightOpError> =>
    Effect.tryPromise({
      try: () => run(...args),
      catch: (cause) =>
        expected.some((kind) => cause instanceof kind)
          ? (cause as E)
          : playwrightError(cause),
    });

const waitForDriver = driven(readiness.waitForDriver, ProbeTimeoutError);
export const installDriver = driven(readiness.installDriver);
export const oneFrame = driven(readiness.oneFrame, ProbeTimeoutError);
export const rendered = driven(readiness.rendered, ProbeTimeoutError);
export const waitUntilReady = driven(readiness.waitUntilReady, PageNotReadyError);
export const waitForProbe = driven<
  Parameters<typeof readiness.waitForProbe>,
  void,
  PageNotReadyError | ProbeTimeoutError
>(readiness.waitForProbe, PageNotReadyError, ProbeTimeoutError);
export const evaluateProbe = <A = unknown>(
  target: ProbeTarget,
  name: string,
  ...args: ReadonlyArray<unknown>
): Effect.Effect<A, PlaywrightOpError> =>
  driven(readiness.evaluateProbe<A>)(target, name, ...args);

/** `url` marked with `_leaf-recovered` so a fixed-server check does not reload. */
export const askedAgain = (url: string): string =>
  `${url}${url.includes("?") ? "&" : "?"}_leaf-recovered`;

/** Close a page or context, giving up on a browser that no longer answers, whose own
 *  end (`endBrowser`) takes what it holds. */
const closeWithin = (close: () => Promise<unknown>): Effect.Effect<void> =>
  Effect.promise(() =>
    Promise.resolve()
      .then(close)
      .catch(() => undefined),
  ).pipe(Effect.timeout("10 seconds"), Effect.ignore);

const closeRenderPage = (page: Playwright.Page): Effect.Effect<void> =>
  closeWithin(async () => {
    await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => undefined);
    await page.close();
  });

export const scopedRenderContext = (
  browser: Playwright.Browser,
  options?: Playwright.BrowserContextOptions,
): Effect.Effect<Playwright.BrowserContext, PlaywrightOpError, Scope.Scope> =>
  Effect.acquireRelease(
    tryPlaywright(async () => {
      const context = await browser.newContext(options);
      context.setDefaultTimeout(SERVED_TIMEOUT_MS);
      return context;
    }),
    (context) => closeWithin(() => context.close()),
  );

export const scopedRenderPage = (
  opener: Playwright.Browser | Playwright.BrowserContext,
  options?: Playwright.BrowserContextOptions,
): Effect.Effect<Playwright.Page, PlaywrightOpError, Scope.Scope> =>
  Effect.acquireRelease(
    tryPlaywright(async () => {
      const page =
        "newContext" in opener ? await opener.newPage(options) : await opener.newPage();
      page.context().setDefaultTimeout(SERVED_TIMEOUT_MS);
      return page;
    }),
    closeRenderPage,
  );

export const observeOutputs = (page: Playwright.Page) =>
  Effect.gen(function* () {
    const collected: Array<OutputReading> = [];
    outputsByPage.set(page, collected);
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
      await page.addInitScript({ path: renderProbePath("outputs.js") });
    });
  });

// Each `…Fn` below runs serialized in the browser, so it names no module binding.
const outputsReportedFn = (): boolean =>
  (globalThis as unknown as RenderBrowserGlobal).__leafOutputsReported?.() ?? true;

export const outputValues = (
  page: Playwright.Page,
): Effect.Effect<ReadonlyArray<OutputReading>, ProbeTimeoutError | PlaywrightOpError> =>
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

const holdersFn = (rawFrame: unknown) => {
  const frame = rawFrame as BrowserScrollNode;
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

const showsFn = (frame: unknown): boolean =>
  (frame as BrowserFrameElement).checkVisibility({ visibilityProperty: true });

const unseenFn = (frame: unknown): boolean =>
  (frame as BrowserFrameElement).hasAttribute("data-lf-unseen");

const seenFn = (frame: unknown): boolean =>
  !(frame as BrowserFrameElement).hasAttribute("data-lf-unseen");

const renderedFrameFn = (): Promise<boolean> =>
  new Promise((settle) => {
    const win = (globalThis as unknown as RenderBrowserGlobal).window!;
    win.setTimeout!(() => settle(false), 5000);
    win.requestAnimationFrame!(() =>
      win.requestAnimationFrame!(() => win.setTimeout!(() => settle(true))),
    );
  });

const isLeafFrameFn = (): boolean =>
  Boolean(
    (globalThis as unknown as RenderBrowserGlobal).document.querySelector(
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
  readyOptions: ReadinessOptions,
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
        tryPlaywright(async () => {
          for (const boxes of held) {
            await boxes.evaluate(putBackFn).catch(() => undefined);
            await boxes.dispose().catch(() => undefined);
          }
          for (const el of elements) {
            await el.dispose().catch(() => undefined);
          }
        }).pipe(Effect.ignore),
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
        yield* waitForDriver(
          owner,
          (opts) => owner.waitForFunction(seenFn, element, opts),
          "the sample's host never heard it arrive",
        );
      }
    }).pipe(
      Effect.ensuring(Effect.promise(() => element.dispose().catch(() => undefined))),
    );
  });

export const startNearWork = (
  target: ProbeTarget,
  state?: HeldServerState | null,
  options?: ReadinessOptions,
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
          const unseen = yield* tryPlaywright(() => frameEl.evaluate(unseenFn)).pipe(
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
    yield* tryPlaywright(async () => {
      await page.exposeBinding("__leafWindowError", (_source, raw: unknown) => {
        if (!Predicate.isObject(raw)) return;
        heard({
          text:
            typeof raw["text"] === "string" ? raw["text"] : String(raw["text"] ?? ""),
          resizeLoop: Boolean(raw["resizeLoop"]),
        });
      });
      await page.addInitScript({ path: renderProbePath("init.js") });
    });
  });
