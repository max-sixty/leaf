/**
 * Screenshot capture for `page check`, `page check --render`, and
 * `package check --render`, with atomic state-home directory swap
 * (`src/leaf/pages/render_check/screens.py`).
 */
import { Data, Effect, FileSystem, Path, type PlatformError } from "effect";
import type * as Playwright from "playwright-core";
import { canonicalPath, isAbsentError } from "../storage/files";
import { StateHome } from "../storage/state-home";
import {
  collectPageErrors,
  standInOtherPages,
  unreadyFinding,
} from "./console";
import {
  findingKey,
  readProbeFinding,
  type RenderFinding,
} from "./findings";
import { saysAgain } from "./page-code";
import {
  type ArrangementChange,
  finishAtTop,
  settleAt,
  SWEEP_WIDTHS,
} from "./readings";
import {
  askedAgain,
  evaluateProbe,
  openRenderContext,
  openRenderPage,
  PageNotReadyError,
  type PlaywrightOpError,
  type ProbeTimeoutError,
  RENDER_VIEWPORT,
  rendered,
  startNearWork,
  tryPlaywright,
  type Viewport,
  waitUntilReady,
} from "./probes";
import type { RenderReading } from "./version";

const PHONE: Viewport = { width: 390, height: 844 };
const MAX_SWEEP_WIDTH = SWEEP_WIDTHS[SWEEP_WIDTHS.length - 1] ?? 1920;
const WIDEST_MIN_HEIGHT = Math.round(
  (MAX_SWEEP_WIDTH * RENDER_VIEWPORT.height) / RENDER_VIEWPORT.width,
);
const MOST_SCREENS = 8;
const MOST_ARRANGEMENT_SCREENS = 3;
const OTHER_SCHEME: Readonly<Record<"light" | "dark", "light" | "dark">> = {
  light: "dark",
  dark: "light",
};

interface SavedScreen {
  readonly file: string;
  readonly label: string;
}

export interface SavedScreens {
  readonly directory: string;
  readonly files: ReadonlyArray<SavedScreen>;
}

interface ScreenViewJson {
  readonly shows: string;
  readonly files: ReadonlyArray<string>;
}

export interface ScreensJson {
  readonly directory: string;
  readonly views: ReadonlyArray<ScreenViewJson>;
}

export class ScreenFailedError extends Data.TaggedError("ScreenFailedError")<{
  readonly findings: ReadonlyArray<RenderFinding>;
}> {}

interface ScreenDomElement {
  readonly id: string;
  readonly dataset: Readonly<Record<string, string | undefined>>;
  readonly parentElement: ScreenDomElement | null;
  readonly shadowRoot: { readonly activeElement: ScreenDomElement | null } | null;
  readonly scrollHeight: number;
  closest(selector: string): ScreenDomElement | null;
  scrollIntoView(options?: { readonly block?: string }): void;
}

type ScreenBrowserGlobal = typeof globalThis & {
  readonly window: {
    scrollTo(x: number, y: number): void;
  };
  readonly document: {
    readonly documentElement: ScreenDomElement;
    readonly activeElement: ScreenDomElement | null;
    querySelector(selector: string): ScreenDomElement | null;
    querySelectorAll(selector: string): Iterable<ScreenDomElement>;
  };
  getComputedStyle(element: ScreenDomElement): { readonly colorScheme: string };
};

const currentQuestionFn = (): {
  readonly question: boolean;
  readonly id: string;
} | null => {
  const doc = (globalThis as ScreenBrowserGlobal).document;
  const item = [...doc.querySelectorAll("[data-lf-question]")].find(
    (el) => !el.parentElement?.closest("[data-lf-question]"),
  )?.id;
  if (item) return { question: true, id: item };
  let held = doc.activeElement;
  while (held?.shadowRoot?.activeElement) held = held.shadowRoot.activeElement;
  const thread = held?.closest?.(".lf-thread, .lf-page-thread");
  const id = thread?.dataset["id"] ?? thread?.dataset["lfThread"];
  if (id) return { question: false, id };
  const active = doc.activeElement;
  const widget = active?.closest?.(".lf-chrome")
    ? null
    : active?.closest?.("[id]");
  return widget ? { question: false, id: widget.id } : null;
};

const scrollToSelectorFn = (selector: string): boolean => {
  const found = (globalThis as ScreenBrowserGlobal).document.querySelector(
    selector,
  );
  found?.scrollIntoView({ block: "start" });
  return Boolean(found);
};

const scrollHeightFn = (): number =>
  (globalThis as ScreenBrowserGlobal).document.documentElement.scrollHeight;

const scrollToTopFn = (top: number): void => {
  (globalThis as ScreenBrowserGlobal).window.scrollTo(0, top);
};

const colorSchemesFn = (): ReadonlyArray<string> => {
  const g = globalThis as ScreenBrowserGlobal;
  return g
    .getComputedStyle(g.document.documentElement)
    .colorScheme.split(/\s+/);
};

/** Resolve the state-home directory of `kind` files for one page or package. */
export const pageFilesDir = Effect.fn("render.pageFilesDir")(function* (
  kind: string,
  pageDir: string,
): Effect.fn.Return<
  string,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | StateHome
> {
  const pathService = yield* Path.Path;
  const home = yield* StateHome;
  const canonical = yield* canonicalPath(pageDir);
  return home.pageFiles(kind, pathService.basename(pageDir), canonical);
});

const screensDir = (pageDir: string) => pageFilesDir("screens", pageDir);

/**
 * Group adjacent saved screens sharing a view label, matching
 * `command.py:_screens_json`.
 */
export const screensJson = (screens: SavedScreens): ScreensJson => {
  const views: Array<{ readonly shows: string; readonly files: Array<string> }> = [];
  for (const item of screens.files) {
    const fileName = item.file.slice(item.file.lastIndexOf("/") + 1);
    const last = views[views.length - 1];
    if (last !== undefined && last.shows === item.label) {
      last.files.push(fileName);
    } else {
      views.push({ shows: item.label, files: [fileName] });
    }
  }
  return { directory: screens.directory, views };
};

const roundHalfToEven = (value: number): number => {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (diff < 0.5) return floor;
  if (diff > 0.5) return floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
};

/** Select at most `MOST_ARRANGEMENT_SCREENS` breakpoints spread widest to narrowest. */
export const selectedArrangements = (
  changes: ReadonlyArray<ArrangementChange>,
): Array<ArrangementChange> => {
  if (changes.length <= MOST_ARRANGEMENT_SCREENS) return [...changes];
  const out: Array<ArrangementChange> = [];
  for (let i = 0; i < MOST_ARRANGEMENT_SCREENS; i++) {
    const idx = roundHalfToEven(
      (i * (changes.length - 1)) / (MOST_ARRANGEMENT_SCREENS - 1),
    );
    out.push(changes[idx]!);
  }
  return out;
};

/**
 * Write screens into a sibling temp directory and swap it into `finalDir`
 * atomically on success, deleting the temp directory on failure without
 * disturbing an existing `finalDir`.
 */
export const withFreshScreens = <A, E, R>(
  finalDir: string,
  use: (into: string) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const parent = pathService.dirname(finalDir);
    const name = pathService.basename(finalDir);
    yield* fs.makeDirectory(parent, { recursive: true });
    const fresh = yield* fs.makeTempDirectory({
      directory: parent,
      prefix: `.${name}-`,
    });
    let swapped = false;
    return yield* use(fresh).pipe(
      Effect.tap(() =>
        Effect.gen(function* () {
          yield* fs
            .remove(finalDir, { recursive: true, force: true })
            .pipe(Effect.catchIf(isAbsentError, () => Effect.void));
          yield* fs.rename(fresh, finalDir);
          swapped = true;
        }),
      ),
      Effect.ensuring(
        swapped
          ? Effect.void
          : fs.remove(fresh, { recursive: true, force: true }).pipe(Effect.ignore),
      ),
    );
  });

const withOverflowing = (page: Playwright.Page, label: string) =>
  Effect.gen(function* () {
    const regions = yield* evaluateProbe<
      ReadonlyArray<{ readonly at: string; readonly over: number }>
    >(page, "overflowingRegions");
    if (!Array.isArray(regions) || regions.length === 0) return label;
    return (
      label +
      regions
        .map((region) => `; ${region.at} scrolls ${region.over}px past what it shows`)
        .join("")
    );
  });

const downThePage = (
  page: Playwright.Page,
  into: string,
  name: string,
  most = MOST_SCREENS,
) =>
  Effect.gen(function* () {
    const pathService = yield* Path.Path;
    const size = page.viewportSize() ?? RENDER_VIEWPORT;
    const height = size.height;
    const tall = yield* tryPlaywright(() => page.evaluate(scrollHeightFn));
    const step = Math.trunc(height * 0.85);
    const total = 1 + Math.floor(Math.max(0, tall - height + step - 1) / step);
    const shots: Array<string> = [];
    for (let k = 0; k < Math.min(most, total); k++) {
      const top = k * step;
      yield* tryPlaywright(() => page.evaluate(scrollToTopFn, top));
      yield* rendered(page);
      const shot = pathService.join(into, `${name}-${size.width}px-${k + 1}.png`);
      yield* tryPlaywright(() => page.screenshot({ path: shot }));
      shots.push(shot);
    }
    let label = name;
    if (total > shots.length) {
      const first = shots.length === 1 ? "first" : `first ${shots.length}`;
      label = `${label}, the ${first} of the page's ${total} screens`;
    }
    label = yield* withOverflowing(page, label);
    return shots.map((file): SavedScreen => ({ file, label }));
  });

const questionsInTurn = (page: Playwright.Page, into: string) =>
  Effect.gen(function* () {
    const pathService = yield* Path.Path;
    const shots: Array<string> = [];
    const seen = new Set<string>();
    const width = page.viewportSize()?.width ?? RENDER_VIEWPORT.width;
    while (true) {
      yield* tryPlaywright(() => page.keyboard.press("q"));
      yield* rendered(page);
      const here = yield* tryPlaywright(() => page.evaluate(currentQuestionFn));
      if (here === null) return { shots, more: false };
      const key = `${here.question ? "1" : "0"}:${here.id}`;
      if (seen.has(key)) return { shots, more: false };
      seen.add(key);
      if (!here.question) continue;
      if (shots.length === MOST_SCREENS) return { shots, more: true };
      const shot = pathService.join(
        into,
        `${width}px-question-${shots.length + 1}.png`,
      );
      yield* tryPlaywright(() => page.screenshot({ path: shot }));
      shots.push(shot);
    }
  });

const openScreenPage = (
  browser: Playwright.Browser,
  url: string,
  viewport: Viewport,
  scheme: "light" | "dark",
  which: string,
  options?: {
    readonly phone?: boolean | undefined;
    readonly known?: ReadonlyArray<RenderFinding> | undefined;
    readonly liveOrigins?: ReadonlyArray<string> | undefined;
  },
) =>
  Effect.gen(function* () {
    const phone = options?.phone ?? false;
    const known = options?.known ?? [];
    const knownKeys = new Set(known.map(findingKey));
    const context = yield* openRenderContext(browser, {
      viewport,
      colorScheme: scheme,
      isMobile: phone,
      hasTouch: phone,
      reducedMotion: "reduce",
    });
    const closeCtx = () =>
      Effect.promise(() => context.close().catch(() => undefined));

    const opened = yield* Effect.gen(function* () {
      const page = yield* openRenderPage(context);
      yield* standInOtherPages(page, options?.liveOrigins ?? []);
      const errors: Array<RenderFinding> = [];
      collectPageErrors(page, errors, false);
      yield* tryPlaywright(() => page.goto(askedAgain(url)));
      const readyOutcome = yield* Effect.gen(function* () {
        yield* waitUntilReady(page, undefined, { fixedServer: true });
        yield* startNearWork(page, undefined, { fixedServer: true });
      }).pipe(Effect.result);

      if (readyOutcome._tag === "Failure") {
        if (readyOutcome.failure._tag === "PageNotReadyError") {
          const err = readyOutcome.failure;
          return yield* new ScreenFailedError({
            findings: [
              unreadyFinding(
                new PageNotReadyError({
                  stage: err.stage,
                  message: `opened for the ${which}, ${err.message}`,
                }),
              ),
            ],
          });
        }
        return yield* readyOutcome.failure;
      }

      const freshErrors = errors.filter(
        (error) => !knownKeys.has(findingKey(error)) && !saysAgain(error, known),
      );
      if (freshErrors.length > 0) {
        return yield* new ScreenFailedError({
          findings: freshErrors.map((found) => ({
            ...found,
            values: {
              ...found.values,
              text: `opened for the ${which}, ${String(found.values?.["text"] ?? "")}`,
            },
          })),
        });
      }
      yield* rendered(page);
      return { context, page };
    }).pipe(Effect.tapError(closeCtx), Effect.onInterrupt(closeCtx));

    return opened;
  });

/** Save the single opening desktop screen for plain `page check`. */
export const saveOpening = (page: Playwright.Page, pageDir: string) =>
  Effect.gen(function* () {
    const pathService = yield* Path.Path;
    const finalDir = yield* screensDir(pageDir);
    const saved = yield* withFreshScreens(finalDir, (into) =>
      Effect.gen(function* () {
        yield* finishAtTop(page);
        return yield* downThePage(page, into, "desktop", 1);
      }),
    );
    return {
      directory: finalDir,
      files: saved.map((s) => ({
        file: pathService.join(finalDir, pathService.basename(s.file)),
        label: s.label,
      })),
    } satisfies SavedScreens;
  });

/** Narrow the loaded page to a phone width and return `outOfReach` findings. */
export const outOfReachOnAPhone = (page: Playwright.Page) =>
  Effect.gen(function* () {
    const width = PHONE.width;
    const height = page.viewportSize()?.height ?? RENDER_VIEWPORT.height;
    yield* settleAt(page, width, height);
    const records = yield* evaluateProbe<
      ReadonlyArray<Readonly<Record<string, unknown>>>
    >(page, "outOfReach");
    return records.map((record) =>
      readProbeFinding(record, { widths: [width, width] }),
    );
  });

export interface SaveScreensHooks {
  readonly open?: typeof openScreenPage | undefined;
  readonly questions?: typeof questionsInTurn | undefined;
}

/**
 * Save desktop, question-walk, widest-window, arrangement-breakpoint,
 * alternate-scheme, and phone screens (`screens.py:save_screens`).
 */
export const saveScreens = (
  browser: Playwright.Browser,
  url: string,
  reading: Pick<RenderReading, "arrangement" | "hasQuestions">,
  pageDir: string,
  desktop: Viewport,
  scheme: "light" | "dark",
  options?: {
    readonly known?: ReadonlyArray<RenderFinding> | undefined;
    readonly liveOrigins?: ReadonlyArray<string> | undefined;
    readonly hooks?: SaveScreensHooks | undefined;
  },
): Effect.Effect<
  SavedScreens,
  | ScreenFailedError
  | PlaywrightOpError
  | ProbeTimeoutError
  | PageNotReadyError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | StateHome
> =>
  Effect.gen(function* () {
    const pathService = yield* Path.Path;
    const finalDir = yield* screensDir(pageDir);
    const other = OTHER_SCHEME[scheme];
    const open = options?.hooks?.open ?? openScreenPage;
    const walkQuestions = options?.hooks?.questions ?? questionsInTurn;
    const known = options?.known ?? [];
    const liveOrigins = options?.liveOrigins ?? [];

    const saved = yield* withFreshScreens(finalDir, (into) =>
      Effect.gen(function* () {
        const shots: Array<SavedScreen> = [];
        const { context: desktopCtx, page } = yield* open(
          browser,
          url,
          desktop,
          scheme,
          "desktop screens",
          { known, liveOrigins },
        );
        let otherShot: SavedScreen | undefined;
        let bothSchemes = false;
        const otherLabel =
          `desktop, preferring the ${other} scheme;` +
          ` every other screen prefers ${scheme}`;

        yield* Effect.gen(function* () {
          const schemes = yield* tryPlaywright(() =>
            page.evaluate(colorSchemesFn),
          );
          const schemeSet = new Set(schemes);
          bothSchemes = schemeSet.has("light") && schemeSet.has("dark");

          if (bothSchemes && browser.browserType().name() === "chromium") {
            yield* tryPlaywright(() => page.emulateMedia({ colorScheme: other }));
            yield* rendered(page);
            yield* finishAtTop(page);
            const shot = pathService.join(into, `${other}-${desktop.width}px.png`);
            yield* tryPlaywright(() => page.screenshot({ path: shot }));
            otherShot = { file: shot, label: otherLabel };
            yield* tryPlaywright(() => page.emulateMedia({ colorScheme: scheme }));
            yield* rendered(page);
            yield* finishAtTop(page);
          }

          shots.push(...(yield* downThePage(page, into, "desktop")));
          const afterDesktop = shots.length;

          if (desktop.width < MAX_SWEEP_WIDTH) {
            const width = MAX_SWEEP_WIDTH;
            yield* settleAt(
              page,
              width,
              Math.max(desktop.height, WIDEST_MIN_HEIGHT),
            );
            const shot = pathService.join(into, `widest-${width}px.png`);
            yield* tryPlaywright(() => page.screenshot({ path: shot }));
            const widestLabel = yield* withOverflowing(
              page,
              "resized desktop, the widest window",
            );
            shots.push({ file: shot, label: widestLabel });
          }

          for (const [width, selector, said] of selectedArrangements(
            reading.arrangement,
          )) {
            yield* settleAt(page, width, desktop.height);
            yield* tryPlaywright(() =>
              page.evaluate(scrollToSelectorFn, selector),
            );
            yield* rendered(page);
            const shot = pathService.join(into, `${width}px-arrangement.png`);
            yield* tryPlaywright(() => page.screenshot({ path: shot }));
            shots.push({
              file: shot,
              label: `resized desktop, the tightest before ${said}`,
            });
          }

          if (reading.hasQuestions) {
            const current = page.viewportSize();
            if (
              current?.width !== desktop.width ||
              current?.height !== desktop.height
            ) {
              yield* settleAt(page, desktop.width, desktop.height);
            } else {
              yield* finishAtTop(page);
            }
            const { shots: questionShots, more } = yield* walkQuestions(page, into);
            let questionLabel =
              "desktop, each press of `q` from the top, at the next open question";
            if (more) {
              questionLabel =
                `${questionLabel}, the first ${questionShots.length}` +
                " of the page's open questions";
            }
            const inserted = questionShots.map(
              (file): SavedScreen => ({ file, label: questionLabel }),
            );
            shots.splice(afterDesktop, 0, ...inserted);
          }
        }).pipe(
          Effect.ensuring(
            Effect.promise(() => desktopCtx.close().catch(() => undefined)),
          ),
        );

        if (otherShot !== undefined) {
          shots.push(otherShot);
        } else if (bothSchemes) {
          const { context: otherCtx, page: otherPage } = yield* open(
            browser,
            url,
            desktop,
            other,
            `${other} desktop screen`,
            { known, liveOrigins },
          );
          yield* Effect.gen(function* () {
            const shot = pathService.join(into, `${other}-${desktop.width}px.png`);
            yield* tryPlaywright(() => otherPage.screenshot({ path: shot }));
            shots.push({ file: shot, label: otherLabel });
          }).pipe(
            Effect.ensuring(
              Effect.promise(() => otherCtx.close().catch(() => undefined)),
            ),
          );
        }

        const { context: phoneCtx, page: phonePage } = yield* open(
          browser,
          url,
          PHONE,
          scheme,
          "phone screens",
          { phone: true, known, liveOrigins },
        );
        yield* Effect.gen(function* () {
          shots.push(...(yield* downThePage(phonePage, into, "phone")));
        }).pipe(
          Effect.ensuring(
            Effect.promise(() => phoneCtx.close().catch(() => undefined)),
          ),
        );

        return shots;
      }),
    );

    return {
      directory: finalDir,
      files: saved.map((s) => ({
        file: pathService.join(finalDir, pathService.basename(s.file)),
        label: s.label,
      })),
    } satisfies SavedScreens;
  });

export interface ServedExampleUrl {
  readonly layout: string;
  readonly url: string;
}

const bytesEqual = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
};

/**
 * Save a screen of each widget drawn by a package's worked examples, in each
 * Layout, collapsing duplicate screens (`screens.py:save_example_screens`).
 */
export const saveExampleScreens = (
  browser: Playwright.Browser,
  packageRoot: string,
  tags: ReadonlyArray<string>,
  examples: ReadonlyArray<ServedExampleUrl>,
  liveOrigins: ReadonlyArray<string> = [],
): Effect.Effect<
  SavedScreens | undefined,
  | ScreenFailedError
  | PlaywrightOpError
  | ProbeTimeoutError
  | PageNotReadyError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | StateHome
> =>
  Effect.gen(function* () {
    if (examples.length === 0) return undefined;
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const finalDir = yield* pageFilesDir("screens", packageRoot);
    const taken = new Set<string>();

    const saved = yield* withFreshScreens(finalDir, (into) =>
      Effect.gen(function* () {
        const entries: Array<{
          readonly file: string;
          readonly shown: Array<string>;
          readonly layout: string;
        }> = [];
        for (const { layout, url } of examples) {
          const which = `screens of the worked examples in the ${layout} layout`;
          const { context, page } = yield* openScreenPage(
            browser,
            url,
            RENDER_VIEWPORT,
            "light",
            which,
            { liveOrigins },
          );
          yield* Effect.gen(function* () {
            let last: Uint8Array | undefined;
            for (const tag of tags) {
              const key = `${tag}\0${layout}`;
              if (taken.has(key)) continue;
              const scrolled = yield* tryPlaywright(() =>
                page.evaluate(scrollToSelectorFn, tag),
              );
              if (!scrolled) continue;
              taken.add(key);
              yield* rendered(page);
              const drawn = yield* tryPlaywright(() => page.screenshot());
              if (last !== undefined && bytesEqual(drawn, last)) {
                entries[entries.length - 1]!.shown.push(tag);
                continue;
              }
              last = drawn;
              const shot = pathService.join(into, `${tag}-${layout}.png`);
              yield* fs.writeFile(shot, drawn);
              entries.push({ file: shot, shown: [tag], layout });
            }
          }).pipe(
            Effect.ensuring(
              Effect.promise(() => context.close().catch(() => undefined)),
            ),
          );
        }
        return entries;
      }),
    );

    return {
      directory: finalDir,
      files: saved.map(({ file, shown, layout }) => ({
        file: pathService.join(finalDir, pathService.basename(file)),
        label:
          `the first ${shown.map((tag) => `<${tag}>`).join(", ")} the worked examples` +
          ` draw, in the ${layout} layout`,
      })),
    } satisfies SavedScreens;
  });
