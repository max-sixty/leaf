/**
 * The harness as the user of an agent's page, in a browser.
 *
 * An authored-task eval plays its user on whatever page the agent built, so nothing here
 * knows the page's structure. Two moves cover what the user does there:
 *
 * - A comment on a passage (`commentOnPassage`), made as a reader makes one on a Leaf
 *   page: select the passage's rendered words, press the selection's comment action, type
 *   and send. The words are found in the text the browser draws, so a passage a script
 *   renders anchors as well as authored markup. Where none of the candidate words is
 *   drawn, a click on the `target` text opens what holds them, as a reader opens a
 *   ticket. Where that fails, the comment goes on the page whole.
 * - A decision (`decide`), which no fixed script can make on a page it has never seen. A
 *   user agent (`USER_MODELS`) makes it through the page's own controls with
 *   `playwright-cli`, attached to a tab this module opened, and reports what the page
 *   offered to copy. The tab records every clipboard write and copy, so what a copy
 *   button put on the clipboard is read exactly rather than from the agent.
 *
 * Both moves use the pointer the window declares: in a touch window the comment's presses
 * are taps, and the decision's `click` reaches the page as a touch. A tap is Playwright's
 * touch emulation, so it shows neither a selection handle dragged to the passage, which
 * the script replaces by selecting the range directly, nor the soft keyboard's effect on
 * the layout.
 *
 * The simulated user's prompt lives in `evals/workflows/eval_user.yaml`.
 */
import fs from "node:fs";
import path from "node:path";
import { Duration, Effect, FileSystem } from "effect";
import type { ElementHandle, Locator, Page } from "playwright-core";
import { shellQuote } from "../../../../server/platform/util.ts";
import type * as DrawnQuotesMod from "../../../in_page/drawn_quotes.ts";
import { armEnvironment, MODELS } from "../../lib/arms.ts";
import {
  inPage,
  launchHeadlessShell,
  loadPage,
  openTab,
  PANEL,
  settle,
  unfoldRow,
  type ViewportWindow,
} from "../../lib/browser.ts";
import { asUserError, tryAsync, tryUser, userError } from "../../lib/cli.ts";
import { asRecord, type JsonRecord } from "../../lib/harnesses/child.ts";
import type { EvalHarness } from "../../lib/harnesses/models.ts";
import { scratch } from "../../lib/harnesses/sandbox.ts";
import { runAgent } from "../../lib/harnesses/sessions.ts";
import { traceResult, traceSummary } from "../../lib/harnesses/traces.ts";
import { makePageClient, sentGesture } from "../../lib/page-client.ts";
import { freePort, runProcess } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import { definition, fill } from "./eval-cases.ts";

const drawnQuotes = inPage<typeof DrawnQuotesMod>("dev/in_page/drawn_quotes.js");

/** A decision can leave the page through Copy. User and judge browsers accept that
 *  permission alike; the headless shell otherwise refuses a normal clicked write. */
export const CLIPBOARD_PERMISSIONS = ["clipboard-read", "clipboard-write"];

// Elements a reader clicks to open what a list or a disclosure holds.
const OPENERS =
  "a, button, summary, label, li, tr, [role=button], [role=tab], [role=option], " +
  "[role=link], [role=row], [role=treeitem], [tabindex]";

/** Whether the page draws words matching `pattern`, outside Leaf's chrome. */
export const shows = (page: Page, pattern: string): Promise<boolean> =>
  page.evaluate(
    (words) =>
      new RegExp(words).test(
        Array.from(document.body.children)
          .filter((el) => !el.matches(".lf-chrome") && el.checkVisibility())
          .map((el) => (el as HTMLElement).innerText)
          .join("\n"),
      ),
    pattern,
  );

/** Whether an opener already says its item is open or selected, as ARIA and a
 *  disclosure's own state report it, so clicking it again would close it. */
const isOpen = (opener: ElementHandle<Element>): Promise<boolean> =>
  opener.evaluate(
    (element) =>
      element.getAttribute("aria-expanded") === "true" ||
      element.getAttribute("aria-selected") === "true" ||
      (element.getAttribute("aria-current") ?? "false") !== "false" ||
      (element.matches("summary") &&
        (element.parentElement as HTMLDetailsElement | null)?.open === true),
  );

/**
 * Open the item `target` names, as a reader opens a ticket from a queue: click the first
 * drawn control naming it, the innermost where one holds another, as a reader presses the
 * button rather than its row, unless the control says its item is already open, and the
 * next ones until words matching `pattern` are drawn. The words may also be drawn
 * elsewhere, such as in a summary, so the item is opened whether or not they are. A click
 * that hides them is undone, since it closed an item that was open.
 */
export const reveal = async (
  page: Page,
  target: string,
  pattern: string,
): Promise<"opened" | "hidden"> => {
  const drawn = page.locator(OPENERS).filter({ hasText: target, visible: true });
  const innermost = drawn.filter({ hasNot: drawn }) as Locator;
  const handles = () =>
    innermost.elementHandles() as Promise<Array<ElementHandle<Element>>>;
  let pressed: Array<ElementHandle<Element>> = [];
  // A click can draw new controls, so each round reads them again and takes the first not
  // yet pressed.
  const nextOpener = async () => {
    for (const found of await handles()) {
      const known = await found.evaluate(
        (el, before) => (before as Array<unknown>).includes(el),
        pressed,
      );
      if (!known) return found;
    }
    return undefined;
  };
  for (let round = 0; round < 6; round += 1) {
    const opener = await nextOpener().catch(async () => {
      // A press navigated: the controls pressed belong to the last document.
      pressed = [];
      return (await handles())[0];
    });
    if (opener === undefined) break;
    pressed.push(opener);
    if (!(await isOpen(opener))) {
      const shown = await shows(page, pattern);
      await opener.click();
      await settle(page);
      if (shown && !(await shows(page, pattern))) {
        await opener.click();
        await settle(page);
        return "opened";
      }
    }
    if (await shows(page, pattern)) return "opened";
  }
  return (await shows(page, pattern)) ? "opened" : "hidden";
};

interface PassageComment {
  /** The words to comment on: the first of them the page draws. */
  readonly quotes: ReadonlyArray<string>;
  readonly text: string;
  /** What to say of the page whole, where none of `quotes` is drawn. */
  readonly fallback: string;
  /** What to open first, where none of `quotes` is drawn. */
  readonly target?: string;
  readonly window: ViewportWindow;
}

const commentIn = async (
  view: Page,
  url: string,
  { quotes, text, fallback, target, window }: PassageComment,
) => {
  const touch = window.touch === true;
  const press = (control: Locator) => (touch ? control.tap() : control.click());
  const select = () => drawnQuotes.call("select", view, [...quotes]);
  await loadPage(view, url);
  // Unfold before `reveal`, so that pressing the icon does not dismiss a popover it
  // opens, and again after it, since a click near the foot can fold the panel.
  await unfoldRow(view, press);
  let quote = await select();
  let revealed: Awaited<ReturnType<typeof reveal>> | null = null;
  if (quote === null && target) {
    revealed = await reveal(view, target, quotes.map(RegExp.escape).join("|"));
    if ((await view.locator(PANEL).getAttribute("data-lf-rest")) === "mark") {
      await unfoldRow(view, press);
    }
    quote = await select();
  }
  let box = view.locator(".lf-fp-field leaf-text");
  if (quote === null) {
    await press(box);
  } else {
    // A finger's selection is offered in the panel's field, which the next press takes. A
    // mouse's selection ends in a release first.
    if (!touch) await view.dispatchEvent("body", "mouseup");
    await press(view.locator('.lf-fp-field leaf-text[data-lf-says="selection"]'));
    box = view.locator(".lf-anchored-comment-box-draft leaf-text");
  }
  await box.focus();
  await view.keyboard.insertText(quote === null ? fallback : text);
  const {
    event: { attempt },
  } = await sentGesture(view, makePageClient(url).stateUrl, () =>
    touch
      ? press(view.locator(".lf-compose-submit:visible").first())
      : box.press("ControlOrMeta+Enter"),
  );
  return {
    route: quote === null ? ("page" as const) : ("selection" as const),
    quote,
    revealed,
    /** The key that finds the admitted comment in the log. */
    attempt,
  };
};

/** Comment as the reader of the Leaf page at `url`: on the first drawn occurrence of the
 *  first of `quotes` the page draws, or otherwise on the page whole. */
export const commentOnPassage = Effect.fn("evalUser.commentOnPassage")(function* (
  url: string,
  comment: PassageComment,
) {
  const browser = yield* launchHeadlessShell();
  const view = yield* openTab(browser, comment.window);
  return yield* tryAsync(() => commentIn(view, url, comment));
}, Effect.scoped);

// A user who has not decided in this long is stuck, and one browser command that takes
// this long has hung. Either ends the round rather than the session.
const DECIDING_LIMIT = Duration.minutes(30);
const COMMAND_LIMIT = Duration.minutes(2);

/**
 * The browser CLI of Leaf's pinned Playwright, for an agent working in `cwd`. The CLI
 * prints its own location, and Node runs a linked script from the file the link names, so
 * the package is copied into `cwd` rather than linked: a path in the checkout would name
 * the branch.
 */
export const playwrightCli = Effect.fn("evalUser.playwrightCli")(function* (
  cwd: string,
) {
  const node = Bun.which("node");
  const pinned = path.join(REPO_ROOT, "node_modules", "playwright");
  if (node === null || !fs.existsSync(path.join(pinned, "cli.js"))) {
    return yield* userError(
      "Browser agents need Node and eval dependencies; run pnpm install --frozen-lockfile",
    );
  }
  const modules = path.join(cwd, "node_modules");
  if (!fs.existsSync(modules)) {
    // pnpm keeps a package beside the packages it depends on.
    yield* tryUser(() =>
      fs.cpSync(path.dirname(fs.realpathSync(pinned)), modules, {
        recursive: true,
        dereference: true,
      }),
    );
  }
  return [node, path.join(modules, "playwright", "cli.js"), "cli"] as const;
});

/** Where an agent's `playwright-cli` sessions keep their daemon and sockets: a directory
 *  whose path is short enough for a socket's, until the scope closes. */
export const cliSessions = Effect.fn("evalUser.cliSessions")(function* (cwd: string) {
  const files = yield* FileSystem.FileSystem;
  const sockets = yield* files
    .makeTempDirectoryScoped({ directory: "/tmp", prefix: "leaf-pw-" })
    .pipe(Effect.mapError(asUserError));
  const env = {
    PWTEST_SOCKETS_DIR: sockets,
    PWTEST_DAEMON_SESSION_DIR: path.join(cwd, "daemon"),
  };
  const [node, ...cli] = yield* playwrightCli(cwd);
  const run = (...args: ReadonlyArray<string>) =>
    runProcess(node, [...cli, ...args], {
      cwd,
      env: armEnvironment(env),
      extendEnv: false,
    }).pipe(
      Effect.timeoutOrElse({
        duration: COMMAND_LIMIT,
        orElse: () => Effect.fail(userError(`playwright-cli ${args.join(" ")} hung`)),
      }),
    );
  return { sockets, env, command: [node, ...cli], run };
});

/** Record every write the page makes to the clipboard, and every copy of a selection. */
const spyOnCopies = (): void => {
  const copies: Array<string> = [];
  Object.assign(globalThis, { __leafEvalCopies: copies });
  const clip = navigator.clipboard as Clipboard | undefined;
  if (clip) {
    const writeText = clip.writeText.bind(clip);
    clip.writeText = (text) => {
      copies.push(String(text));
      return writeText(text);
    };
    const write = clip.write.bind(clip);
    clip.write = async (items) => {
      for (const item of items) {
        if (item.types.includes("text/plain")) {
          copies.push(await (await item.getType("text/plain")).text());
        }
      }
      return write(items);
    };
  }
  const setData = Reflect.get(DataTransfer.prototype, "setData") as (
    this: DataTransfer,
    format: string,
    data: string,
  ) => void;
  DataTransfer.prototype.setData = function (format, data) {
    if (/^text(\/plain)?$/i.test(format)) copies.push(String(data));
    setData.call(this, format, data);
  };
  document.addEventListener(
    "copy",
    () => {
      const field = document.activeElement as Partial<HTMLInputElement> | null;
      const text =
        field?.selectionStart != null && field.value != null
          ? field.value.slice(field.selectionStart, field.selectionEnd ?? undefined)
          : String(getSelection() ?? "");
      if (text) copies.push(text);
    },
    true,
  );
};

const USER_MODELS: Readonly<Record<EvalHarness, string>> = {
  "claude-code": MODELS["claude-code"],
  codex: MODELS.user,
  antigravity: MODELS["user-antigravity"],
};

const USER = definition<{
  readonly prompt: string;
  readonly output_schema: JsonRecord;
}>("eval_user");

/** Have the user agent make the decision `task` on the page at `url`. Returns what it
 *  reported (`made`, `copied`, `notes`), what the page put on the clipboard (`copies`),
 *  and what the agent spent (`trace`). */
export const decide = Effect.fn("evalUser.decide")(function* (
  url: string,
  task: string,
  evidence: string,
  {
    window,
    harness = "codex",
  }: { readonly window: ViewportWindow; readonly harness?: EvalHarness },
) {
  yield* tryUser(() => fs.mkdirSync(evidence, { recursive: true }));
  const port = yield* freePort;
  const browser = yield* launchHeadlessShell({
    args: [`--remote-debugging-port=${port}`],
  });
  const view = yield* openTab(browser, window, { motion: "no-preference" });
  yield* tryAsync(async () => {
    const context = view.context();
    await context.grantPermissions(CLIPBOARD_PERMISSIONS);
    if (window.touch) {
      // The CLI's `click` is a mouse click. While this session lives the browser turns it
      // into the touch a finger makes.
      const touchFromMouse = await context.newCDPSession(view);
      await touchFromMouse.send("Emulation.setEmitTouchEventsForMouse", {
        enabled: true,
        configuration: "mobile",
      });
    }
    await context.addInitScript(spyOnCopies);
    await view.goto(url, { waitUntil: "load" });
  });
  const cwd = yield* scratch;
  // The harness and its user attach through the same private daemon.
  const { sockets, env, command, run } = yield* cliSessions(cwd);
  const session = `leaf-user-${path.basename(path.dirname(cwd))}`;
  const attached = yield* run(
    `-s=${session}`,
    "attach",
    `--cdp=http://127.0.0.1:${port}`,
  );
  if (attached.exitCode !== 0) {
    return yield* userError(
      `playwright-cli could not attach: ${attached.stdout}${attached.stderr}`,
    );
  }
  yield* Effect.addFinalizer(() => run(`-s=${session}`, "detach").pipe(Effect.ignore));
  const prompt = fill(USER.prompt, {
    cli: command.map(shellQuote).join(" "),
    session,
    task,
  });
  yield* tryUser(() => fs.writeFileSync(path.join(evidence, "prompt.txt"), prompt));
  const trace = yield* runAgent(harness, {
    cwd,
    prompt,
    model: USER_MODELS[harness],
    tools: "Bash",
    schema: USER.output_schema,
    out: path.join(evidence, "stream.jsonl"),
    stderr: path.join(evidence, "err.txt"),
    env,
    dirs: [sockets],
    limit: DECIDING_LIMIT,
  });
  const copies = yield* tryAsync(() =>
    view.evaluate(
      () => (Reflect.get(globalThis, "__leafEvalCopies") ?? []) as Array<string>,
    ),
  );
  const reported = asRecord(traceResult(trace)?.structured_output);
  return {
    made: reported["made"] === true,
    copied: (reported["copied"] || null) as string | null,
    notes: (reported["notes"] || "") as string,
    copies,
    trace: traceSummary(trace),
  };
}, Effect.scoped);
