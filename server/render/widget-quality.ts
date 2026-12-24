/**
 * Widget quality browser checks (`package check --render`): worked-example
 * assembly, output contract validation, control-press fault sweep, and example
 * screen capture (`src/leaf/pages/render_check/widget_quality.py`).
 */
import { Data, Effect, FileSystem, Path, Predicate } from "effect";
import * as parse5 from "parse5";
import type * as Playwright from "playwright-core";
import { elementAttrs, type HtmlNode, isHtmlElement } from "../source/html";
import { StateHome } from "../storage/state-home";
import { answerPresses, collectPageErrors, servedJson } from "./console";
import {
  elementAt,
  formatFindingSaid,
  makeFinding,
  outputFindings,
  type RenderFinding,
} from "./findings";
import { attachPageCode, type PageCodeCollector } from "./page-code";
import {
  askedAgain,
  closeRenderPage,
  evaluateProbe,
  type HeldServerState,
  installDriver,
  observeOutputs,
  openRenderPage,
  outputValues,
  RENDER_VIEWPORT,
  rendered,
  tryPlaywright,
  waitForProbe,
  waitUntilReady,
} from "./probes";
import { elementDeclarations } from "./readings";
import {
  type SavedScreens,
  saveExampleScreens,
  type ServedExampleUrl,
} from "./screens";

const WRAPPERS: Readonly<Record<string, readonly [string, string]>> = {
  column: ["<main class='layout-column'>", "</main>"],
  workspace: [
    "<main class='layout-workspace'><lf-pane id='worked-examples' label='Worked examples'><div>",
    "</div></lf-pane></main>",
  ],
};

class UnreadablePageError extends Data.TaggedError("UnreadablePageError")<{
  readonly message: string;
}> {}

/** The widget tags the package's own `registry.json` declares, in declaration order. */
export const ownTags = (
  packageDeclarations: Readonly<Record<string, unknown>>,
): Array<string> => Object.keys(elementDeclarations(packageDeclarations));

const collectFragmentIds = (fragmentHtml: string): Set<string> => {
  const fragment = parse5.parseFragment(fragmentHtml);
  const ids = new Set<string>();
  const walk = (node: HtmlNode): void => {
    if (isHtmlElement(node)) {
      const attrs = elementAttrs(node);
      if (attrs["id"]) ids.add(attrs["id"]);
      if (node.tagName === "template" && "content" in node) {
        walk(node.content);
      }
    }
    if ("childNodes" in node) {
      for (const child of node.childNodes) walk(child);
    }
  };
  walk(fragment);
  return ids;
};

/**
 * Gather worked examples of `tags` into as few HTML pages as non-colliding IDs
 * allow, wrapped once per layout of `WRAPPERS`.
 */
export const examplePages = (
  registry: Readonly<Record<string, unknown>>,
  tags: ReadonlyArray<string>,
): Array<readonly [layout: string, html: string]> => {
  const pages: Array<Array<string>> = [];
  let ids = new Set<string>();

  for (const tag of tags) {
    const entry = registry[tag];
    if (!Predicate.isObject(entry) || typeof entry["example"] !== "string") {
      continue;
    }
    const example = entry["example"];
    const own = collectFragmentIds(example);
    let overlaps = false;
    for (const id of own) {
      if (ids.has(id)) {
        overlaps = true;
        break;
      }
    }
    if (pages.length === 0 || overlaps) {
      pages.push([]);
      ids = new Set<string>();
    }
    pages[pages.length - 1]!.push(example);
    for (const id of own) ids.add(id);
  }

  const out: Array<readonly [string, string]> = [];
  for (const examples of pages) {
    for (const [layout, [opening, closing]] of Object.entries(WRAPPERS)) {
      out.push([
        layout,
        "<!doctype html>\n<html lang='en'>\n<head><title>Worked examples</title>" +
          `</head>\n<body>\n${opening}\n` +
          examples.join("\n") +
          `\n${closing}\n</body>\n</html>\n`,
      ]);
    }
  }
  return out;
};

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
          typeof report.values?.["text"] === "string"
            ? report.values["text"]
            : "";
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
  Effect.gen(function* () {
    const page = yield* openRenderPage(browser, { viewport: RENDER_VIEWPORT });
    return yield* Effect.gen(function* () {
      yield* installDriver(page);
      const errors: Array<RenderFinding> = [];
      collectPageErrors(page, errors, false);
      const code = attachPageCode(page);
      yield* observeOutputs(page);
      yield* tryPlaywright(() => page.goto(askedAgain(url)));
      const state = yield* servedJson<HeldServerState>(page, url, "/api/state");
      yield* waitUntilReady(page, state, { fixedServer: true });
      yield* waitForProbe(page, "pageSettled");
      if (errors.length > 0) {
        return yield* new UnreadablePageError({
          message: errors.map(formatFindingSaid).join("; "),
        });
      }
      const outputs = [...(yield* outputValues(page))];
      const threw = yield* pressControls(page, tags, code);
      return { outputs, threw };
    }).pipe(
      Effect.catchTags({
        PageNotReadyError: (err) =>
          Effect.fail(
            new UnreadablePageError({
              message: err.message,
            }),
          ),
        ProbeTimeoutError: (err) =>
          Effect.fail(
            new UnreadablePageError({
              message: err.message,
            }),
          ),
        PlaywrightOpError: (err) =>
          err.isTimeout
            ? Effect.fail(new UnreadablePageError({ message: err.message }))
            : Effect.fail(err),
      }),
      Effect.ensuring(closeRenderPage(page)),
    );
  });

interface ServedWidgetExample extends ServedExampleUrl {
  readonly registry: Readonly<Record<string, unknown>>;
}

export interface WidgetQualityOptions {
  readonly packageRoot: string;
  readonly tags: ReadonlyArray<string>;
  readonly missingExampleTags?: ReadonlyArray<string> | undefined;
  readonly examples: ReadonlyArray<ServedWidgetExample>;
  readonly liveOrigins?: ReadonlyArray<string> | undefined;
  readonly saveScreens?: boolean | undefined;
}

export interface WidgetQualityResult {
  readonly findings: ReadonlyArray<RenderFinding>;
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

/**
 * Evaluate widget quality checks over served example URLs (`widget_quality.py:widget_findings`).
 */
const widgetFindings = (
  browser: Playwright.Browser,
  options: Omit<WidgetQualityOptions, "saveScreens">,
) =>
  Effect.gen(function* () {
    const findings: Array<RenderFinding> = (options.missingExampleTags ?? []).map(
      (tag) => widgetFinding("example", tag),
    );
    const columnExamples = options.examples.filter((ex) => ex.layout === "column");
    for (const example of columnExamples) {
      const { outputs, threw } = yield* readExamplePage(
        browser,
        example.url,
        options.tags,
      );
      findings.push(...outputFindings(outputs, example.registry));
      for (const press of threw) {
        findings.push(
          widgetFinding("press-threw", press.tag, press.id, {
            control: press.name,
            text: press.text,
          }),
        );
      }
    }
    return findings;
  });

/**
 * Run `widgetFindings` and optional `saveExampleScreens` with exact refusal/unread
 * error mapping (`command.py:widget_quality`).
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
    const findingsOutcome = yield* widgetFindings(browser, options).pipe(
      Effect.result,
    );
    if (findingsOutcome._tag === "Failure") {
      const err = findingsOutcome.failure;
      if (err._tag === "UnreadablePageError") {
        return {
          findings: [
            makeFinding("unreadable-examples", { values: { error: err.message } }),
          ],
          screens: undefined,
        };
      }
      return {
        findings: [
          makeFinding("browser-error", { values: { error: err.message } }),
        ],
        screens: undefined,
      };
    }

    const found = findingsOutcome.success;
    if (options.saveScreens === false || options.examples.length === 0) {
      return { findings: found, screens: undefined };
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
          screens: undefined,
        };
      }
      const message = "message" in err ? String(err.message) : String(err);
      return {
        findings: [
          makeFinding("browser-error", { values: { error: message } }),
        ],
        screens: undefined,
      };
    }

    return { findings: found, screens: screensOutcome.success };
  });
