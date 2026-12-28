/**
 * Run a widget grader on a disposable, live copy of the saved page, so what serving and
 * clicking write never reaches the page its author left.
 *
 * `gradeWidget` owns the copy, its server and its browser in one `Scope`, closed however
 * the grade ends. What a grader does in the page is plain Playwright promises.
 */
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem } from "effect";
import { errors, type Locator, type Page, type Response } from "playwright-core";
import { errorMessage } from "../../../../../server/platform/refusals.ts";
import type { EventRecord } from "../../../../../server/records/events.ts";
import type * as KeyRoutesMod from "../../../../leaf_dev/in_page/key_routes.ts";
import { spawnTempServer } from "../../../lib/arms.ts";
import {
  inPage,
  launchHeadlessShell,
  loadPage,
  openTab,
  rendered,
  settle,
  waitUntilReady,
  WINDOWS,
} from "../../../lib/browser.ts";
import { tryAsync } from "../../../lib/cli.ts";
import { makePageClient } from "../../../lib/page-client.ts";
import { REPO_ROOT } from "../../../lib/repo.ts";
import {
  type Grade,
  grade,
  type GraderContext,
  savedEvents,
  savedPageDir,
} from "./saved-page.ts";

/** How long a grader waits for what a click should cause before it says the widget
 *  didn't cause it. */
export const EVENT_TIMEOUT_MS = 8000;

const keyRoutes = inPage<typeof KeyRoutesMod>("dev/leaf_dev/in_page/key_routes.js");

export interface Verdict {
  readonly pass: boolean;
  readonly reason: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export const failed = (reason: string, details?: Verdict["details"]): Verdict => ({
  pass: false,
  reason,
  ...(details !== undefined ? { details } : {}),
});

/** The served copy a grader operates: the tab showing it, its URL and its directory. */
export interface LivePage {
  readonly view: Page;
  readonly address: string;
  readonly directory: string;
}

const operateCopy = (
  page: string,
  payload: string,
  operate: (live: LivePage) => Promise<Verdict>,
) =>
  Effect.gen(function* () {
    const files = yield* FileSystem.FileSystem;
    const scratch = yield* files.makeTempDirectoryScoped({ prefix: "leaf-grader-" });
    const directory = path.join(scratch, "page");
    yield* files.copy(page, directory);
    const address = yield* spawnTempServer(
      payload,
      path.join(scratch, "state"),
      directory,
    );
    const browser = yield* launchHeadlessShell();
    const view = yield* openTab(browser, WINDOWS.macbook);
    return yield* tryAsync(async (): Promise<Verdict> => {
      const pageErrors: Array<string> = [];
      view.on("pageerror", (error) => pageErrors.push(error.message));
      await loadPage(view, address);
      const verdict = await operate({ view, address, directory });
      if (pageErrors.length === 0) return verdict;
      const problem = `page errors: ${pageErrors.join("; ")}`;
      return failed(verdict.pass ? problem : `${verdict.reason}; ${problem}`, {
        ...verdict.details,
        pageerrors: pageErrors,
      });
    });
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

export const gradeWidget = async (
  context: GraderContext,
  name: string,
  operate: (live: LivePage) => Promise<Verdict>,
): Promise<Grade> => {
  const page = savedPageDir(context);
  const initialized = ["index.html", "events.jsonl"].every((file) =>
    fs.existsSync(path.join(page, file)),
  );
  const { pass, reason, details } = initialized
    ? await Effect.runPromise(
        operateCopy(
          page,
          context.providerResponse.metadata.payload || REPO_ROOT,
          operate,
        ),
      ).catch((error: unknown) =>
        failed(`could not run ${name}: ${errorMessage(error)}`),
      )
    : failed(`no initialized page at ${page}`);
  return grade(name, pass, reason, details ?? {});
};

export const controls = (widget: Locator): Locator =>
  widget.locator("button, [role='button'], [role='radio'], input[type='radio']");

/** What a widget shows. `controls[i]` describes `controls(widget).nth(i)`. */
export const snapshot = async (widget: Locator) => ({
  text: await widget.evaluate((el) =>
    [el.shadowRoot, el]
      .map((root) => root?.textContent?.trim() ?? "")
      .join(" ")
      .trim(),
  ),
  controls: await controls(widget).evaluateAll((nodes) =>
    nodes.map((node) => {
      const { disabled = false, checked = false } = node as Partial<HTMLInputElement>;
      return {
        tag: node.tagName.toLowerCase(),
        text: (node.textContent ?? "").trim(),
        ariaLabel: node.getAttribute("aria-label") ?? "",
        title: node.getAttribute("title") ?? "",
        value: node.getAttribute("value") ?? "",
        dataValue:
          node.getAttribute("data-value") || node.getAttribute("data-rating") || "",
        part: node.getAttribute("data-lf-part") ?? "",
        ariaPressed: node.getAttribute("aria-pressed"),
        ariaChecked: node.getAttribute("aria-checked"),
        ariaCurrent: node.getAttribute("aria-current"),
        ariaDisabled: node.getAttribute("aria-disabled"),
        disabled,
        inert: node.closest("[inert]") !== null,
        pointerEvents: getComputedStyle(node).pointerEvents,
        checked,
        dataSelected:
          node.getAttribute("data-selected") ??
          node.getAttribute("data-active") ??
          node.getAttribute("data-state"),
        className: node.getAttribute("class") ?? "",
        style: node.getAttribute("style") ?? "",
      };
    }),
  ),
});

export type WidgetSnapshot = Awaited<ReturnType<typeof snapshot>>;
export type ControlSnapshot = WidgetSnapshot["controls"][number];

/** Whether `wait` ended before Playwright's timeout; any other failure is thrown. */
export const inTime = async <A>(wait: Promise<A>): Promise<A | null> => {
  try {
    return await wait;
  } catch (error) {
    if (error instanceof errors.TimeoutError) return null;
    throw error;
  }
};

/** The answer to the `kind` event that `act` makes the page post, or null for none. */
const postedBy = async (
  view: Page,
  kind: string,
  act: () => Promise<void>,
  widget?: string,
): Promise<Response | null> => {
  const answered = await inTime(
    Promise.all([
      view.waitForResponse(
        (response) => {
          const request = response.request();
          if (request.method() !== "POST" || !response.url().includes("/api/event")) {
            return false;
          }
          const body = request.postDataJSON() as Readonly<Record<string, unknown>>;
          return (
            body["kind"] === kind && (widget === undefined || body["widget"] === widget)
          );
        },
        { timeout: EVENT_TIMEOUT_MS },
      ),
      act(),
    ]),
  );
  return answered?.[0] ?? null;
};

const blurred = async (view: Page): Promise<void> => {
  await view.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await rendered(view);
};

/**
 * Click control `index` of `widget`, then verify that the action is admitted, shows in
 * the widget and survives a reload, and that Undo is admitted and reverts it. A failure's
 * `details` hold what had been recorded by then.
 */
export const verifyActionReloadUndo = async (
  { view, address, directory }: LivePage,
  options: {
    readonly widget: Locator;
    readonly name: string;
    readonly id: string;
    readonly index: number;
    readonly initial: WidgetSnapshot;
    /** What the click does, as a failure names it. */
    readonly label: string;
    readonly checkDetail?: (detail: Readonly<Record<string, unknown>>) => string | null;
  },
): Promise<Verdict> => {
  const { widget, name, id, index, initial, label } = options;
  const client = makePageClient(address);
  /** The event the log holds for a server's answer, once the page shows it. */
  const admitted = async (answer: Response): Promise<EventRecord | null> => {
    const { event } = (await answer.json()) as {
      readonly event: { readonly id: string };
    };
    await waitUntilReady(view, await Effect.runPromise(client.state));
    await settle(view);
    return (await savedEvents(directory)).find((held) => held.id === event.id) ?? null;
  };
  const refusal = async (what: string, answer: Response) =>
    `server refused ${what} (HTTP ${answer.status()}): ${(await answer.text()).slice(0, 200)}`;

  const control = controls(widget).nth(index);
  await control.scrollIntoViewIfNeeded();
  await rendered(view);
  const acted = await postedBy(view, "action", () => control.click(), id);
  if (acted === null)
    return failed(`clicking ${label} on ${name} posted no action event`);
  if (!acted.ok()) return failed(await refusal(`action on ${name}`, acted));
  const action = await admitted(acted);
  if (action?.kind !== "action" || action.widget !== id) {
    return failed(`the action was not admitted for ${name}`, { action });
  }
  const unrecorded = options.checkDetail?.(action.detail ?? {});
  if (unrecorded) return failed(unrecorded, { action });

  await blurred(view);
  const clicked = await snapshot(widget);
  const surface = (["controls", "text"] as const).find(
    (part) => !isDeepStrictEqual(clicked[part], initial[part]),
  );
  if (surface === undefined) {
    return failed(`${name} did not reflect ${label} after click`, { action });
  }

  await view.reload();
  await settle(view);
  if (!isDeepStrictEqual((await snapshot(widget))[surface], clicked[surface])) {
    return failed(`recorded action on ${name} did not survive reload`, {
      action,
      surface,
    });
  }

  await blurred(view);
  const offered = await inTime(
    keyRoutes
      .waitFor("undoOffered", view, { timeout: EVENT_TIMEOUT_MS })
      .then(() => true),
  );
  if (!offered) {
    return failed(`history.undo was not available after acting on ${name}`, { action });
  }
  const undid = await postedBy(view, "undo", () =>
    view.keyboard.press("ControlOrMeta+z"),
  );
  if (undid === null)
    return failed(`Undo posted no undo event for ${name}`, { action });
  if (!undid.ok()) return failed(await refusal(`Undo for ${name}`, undid), { action });
  const undo = await admitted(undid);
  if (undo?.kind !== "undo" || undo.undoes !== action.id) {
    return failed(`Undo did not record withdrawal of action ${action.id}`, {
      action,
      undo,
    });
  }

  await blurred(view);
  const details = { action, undo, surface };
  return isDeepStrictEqual((await snapshot(widget))[surface], initial[surface])
    ? { pass: true, reason: `${name} recorded, kept and undid ${label}`, details }
    : failed(`${name} did not revert after Undo`, details);
};
