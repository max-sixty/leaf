/**
 * Widget quality browser checks (`package check --render`): control-press
 * fault sweep, raw output collection, and worked-example screen capture.
 */
import { Data, Effect, FileSystem, Path } from "effect";
import type * as Playwright from "playwright-core";
import { elementAt } from "../platform/refusals";
import { StateHome } from "../storage/state-home";
import { answerPresses, collectPageErrors, servedJson } from "./console";
import {
  formatConsoleFinding,
  makeFinding,
  type OutputReading,
  readProbeFinding,
  type RenderFinding,
} from "./findings";
import { attachPageCode, type PageCodeCollector } from "./page-code";
import {
  askedAgain,
  evaluateProbe,
  installDriver,
  observeOutputs,
  outputValues,
  RENDER_VIEWPORT,
  rendered,
  scopedRenderPage,
  tryPlaywright,
  waitForProbe,
  waitUntilReady,
} from "./probes";
import { type HeldServerState } from "./readiness";
import { elementDeclarations } from "./readings";
import {
  type SavedScreens,
  saveExampleScreens,
  type ServedExampleUrl,
} from "./screens";

class UnreadablePageError extends Data.TaggedError("UnreadablePageError")<{
  readonly message: string;
}> {}

interface PressTarget {
  readonly owner: string;
  readonly tag: string;
  readonly id: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly words: string | null;
}

interface ThrownPress extends PressTarget {
  readonly text: string;
}

const pressControls = (
  page: Playwright.Page,
  tags: ReadonlyArray<string>,
  code: PageCodeCollector,
) =>
  Effect.gen(function* () {
    yield* answerPresses(page);
    const threw: Array<ThrownPress> = [];
    const pressed: Array<readonly [string, string]> = [];

    while (true) {
      const control = yield* evaluateProbe<PressTarget | null>(
        page,
        "nextPress",
        tags,
        pressed,
      );
      if (control === null) break;
      pressed.push([control.owner, control.name]);
      const heard = code.reports.length;
      yield* tryPlaywright(() => page.mouse.click(control.x, control.y));
      if (control.words !== null) {
        const words = control.words;
        yield* tryPlaywright(async () => {
          await page.keyboard.type(words);
          await page.keyboard.press("Enter");
        });
      }
      yield* rendered(page);
      yield* waitForProbe(page, "sendsAcked");
      yield* rendered(page);
      for (const report of code.reports.slice(heard)) {
        const text =
          typeof report.values?.["text"] === "string" ? report.values["text"] : "";
        threw.push({ ...control, text });
      }
    }
    return threw;
  });

const readExamplePage = (
  browser: Playwright.Browser,
  url: string,
  tags: ReadonlyArray<string>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const page = yield* scopedRenderPage(browser, {
        viewport: RENDER_VIEWPORT,
      });
      yield* installDriver(page);
      const errors: Array<RenderFinding> = [];
      collectPageErrors(page, errors, false);
      const code = attachPageCode(page);
      yield* observeOutputs(page);
      yield* tryPlaywright(() => page.goto(askedAgain(url)));
      const state = yield* servedJson<HeldServerState>(page, url, "/api/state");
      yield* waitUntilReady(page, state, { fixedServer: true });
      yield* waitForProbe(page, "pageSettled").pipe(
        Effect.catchTag("ProbeTimeoutError", () =>
          Effect.fail(
            new UnreadablePageError({
              message:
                "an example never finished drawing: a widget kept its aria-busy, or" +
                " an animation or a scroll never ended",
            }),
          ),
        ),
      );
      if (errors.length > 0) {
        return yield* new UnreadablePageError({
          message: errors.map(formatConsoleFinding).join("; "),
        });
      }
      const outputs = [...(yield* outputValues(page))];
      const registry = yield* servedJson<Readonly<Record<string, unknown>>>(
        page,
        url,
        "/registry.json",
      );
      const parts = yield* evaluateProbe<
        ReadonlyArray<Readonly<Record<string, unknown>>>
      >(page, "invalidVisualProviders", elementDeclarations(registry));
      const threw = yield* pressControls(page, tags, code);
      return { outputs, parts, threw };
    }).pipe(
      Effect.catchTags({
        PageNotReadyError: (err) =>
          Effect.fail(new UnreadablePageError({ message: err.message })),
        ProbeTimeoutError: (err) =>
          Effect.fail(new UnreadablePageError({ message: err.message })),
        PlaywrightOpError: (err) =>
          err.isTimeout
            ? Effect.fail(new UnreadablePageError({ message: err.message }))
            : Effect.fail(err),
      }),
    ),
  );

interface WidgetQualityOptions {
  readonly packageRoot: string;
  readonly tags: ReadonlyArray<string>;
  readonly missingExampleTags?: ReadonlyArray<string> | undefined;
  readonly examples: ReadonlyArray<ServedExampleUrl>;
  readonly liveOrigins?: ReadonlyArray<string> | undefined;
  readonly saveScreens?: boolean | undefined;
}

export interface WidgetQualityResult {
  readonly findings: ReadonlyArray<RenderFinding>;
  readonly exampleOutputs: ReadonlyArray<{
    readonly index: number;
    readonly readings: ReadonlyArray<OutputReading>;
  }>;
  readonly screens: SavedScreens | undefined;
}

const widgetFinding = (
  check: string,
  tag: string,
  id = "",
  values: Readonly<Record<string, unknown>> = {},
): RenderFinding =>
  makeFinding(check, {
    at: elementAt(tag, id),
    values: { tag, ...values },
  });

const evaluateExamples = (
  browser: Playwright.Browser,
  options: Omit<WidgetQualityOptions, "saveScreens">,
) =>
  Effect.gen(function* () {
    const findings: Array<RenderFinding> = (options.missingExampleTags ?? []).map(
      (tag) => widgetFinding("example", tag),
    );
    const exampleOutputs: Array<{
      readonly index: number;
      readonly readings: ReadonlyArray<OutputReading>;
    }> = [];
    for (let index = 0; index < options.examples.length; index++) {
      const example = options.examples[index]!;
      if (example.layout !== "column") continue;
      const { outputs, parts, threw } = yield* readExamplePage(
        browser,
        example.url,
        options.tags,
      );
      if (outputs.length > 0) {
        exampleOutputs.push({ index, readings: outputs });
      }
      findings.push(...parts.map((part) => readProbeFinding(part)));
      for (const press of threw) {
        findings.push(
          widgetFinding("press-threw", press.tag, press.id, {
            control: press.name,
            text: press.text,
          }),
        );
      }
    }
    return { findings, exampleOutputs };
  });

/**
 * Evaluate worked-example controls, collect raw widget outputs for
 * contract validation, and optionally save example screens.
 */
export const runWidgetQuality = (
  browser: Playwright.Browser,
  options: WidgetQualityOptions,
): Effect.Effect<
  WidgetQualityResult,
  never,
  FileSystem.FileSystem | Path.Path | StateHome
> =>
  Effect.gen(function* () {
    const findingsOutcome = yield* evaluateExamples(browser, options).pipe(
      Effect.result,
    );
    if (findingsOutcome._tag === "Failure") {
      const err = findingsOutcome.failure;
      return {
        findings: [
          makeFinding(
            err._tag === "UnreadablePageError"
              ? "unreadable-examples"
              : "browser-error",
            { values: { error: err.message } },
          ),
        ],
        exampleOutputs: [],
        screens: undefined,
      };
    }

    const { findings: found, exampleOutputs } = findingsOutcome.success;
    if (options.saveScreens === false || options.examples.length === 0) {
      return { findings: found, exampleOutputs, screens: undefined };
    }

    const screensOutcome = yield* saveExampleScreens(
      browser,
      options.packageRoot,
      options.tags,
      options.examples,
      options.liveOrigins ?? [],
    ).pipe(Effect.result);

    if (screensOutcome._tag === "Failure") {
      const err = screensOutcome.failure;
      if (err._tag === "ScreenFailedError") {
        return {
          findings: [...found, ...err.findings],
          exampleOutputs,
          screens: undefined,
        };
      }
      const message = "message" in err ? String(err.message) : String(err);
      return {
        findings: [makeFinding("browser-error", { values: { error: message } })],
        exampleOutputs,
        screens: undefined,
      };
    }

    return {
      findings: found,
      exampleOutputs,
      screens: screensOutcome.success,
    };
  });
