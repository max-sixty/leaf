/** One keyboard journey from end to end: a reply box in a thread open in the panel,
 *  the thread itself, the command reference opened from it, widget/chrome precedence,
 *  and Escape's layering across engines. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as CommandsRan from "../../../in_page/commands_ran.ts";
import type * as LeafCommands from "../../../in_page/leaf_commands.ts";
import type * as NavigationKeyboardJourney from "../../../in_page/navigation_keyboard_journey.ts";
import { openPanelThread, panelField, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, runLeaf, type ServeFixture } from "../../harness/serve.ts";
import {
  backGesture,
  goToVersions,
  openPage,
  panelSettled,
  rendered,
  sending,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { INLINE_PAGE, userComment, withDeckKeys } from "./helpers.ts";

test.use({ watchShifts: false });

const commandsRan = inPage<typeof CommandsRan>("tests/in_page/commands_ran.js");
const leafCommands = inPage<typeof LeafCommands>("tests/in_page/leaf_commands.js");
const navigationKeyboardJourney = inPage<typeof NavigationKeyboardJourney>(
  "tests/in_page/navigation_keyboard_journey.js",
);

const REFERENCE = ".lf-command-reference";

interface JourneyWindow extends Window {
  taskEnds?: unknown[];
  readAtTaskEnd?: (reading: () => unknown) => void;
  popup?: boolean;
  deckHeard?: string[];
  bodyHeard?: string[];
}

const MANY_TABS = leafPage(
  "Many tab strips",
  "<h1>Many tab strips</h1>" +
    Array.from(
      { length: 40 },
      (_, n) =>
        `<lf-tabs id="tabs-${n}">${[0, 1, 2].map((p) => `<lf-tab id="s${n}-${p}" label="Part ${p}"><p id="p${n}-${p}">Strip ${n}, part ${p}.</p></lf-tab>`).join("")}</lf-tabs>`,
    ).join(""),
);

const ESCAPE_PAGE = leafPage(
  "Escape's order",
  `<h1 id="top">Escape's order</h1><p id="p">A paragraph to select, with <strong>a few words</strong> in it.</p>
<p><button id="control" type="button">A control of the page's</button><input id="find" type="search" aria-label="Find on this page"></p>`,
);

interface WhereState {
  panel: string | null;
  reference: boolean;
  hint: boolean;
  on: string | undefined;
  words: string | null;
}

const readWhere = (page: Page): Promise<WhereState> =>
  page.evaluate(() => {
    const on = document.activeElement;
    return {
      panel:
        document.querySelector<HTMLElement>(".lf-floating-panel")?.dataset["lfOpen"] ??
        null,
      reference: Boolean(
        document.querySelector<HTMLDialogElement>(".lf-command-reference")?.open,
      ),
      hint:
        document.querySelectorAll(".lf-command-reference .lf-preview:popover-open")
          .length > 0,
      on: on?.closest(".lf-command-reference")
        ? "reference"
        : on?.closest(".lf-fp-field")
          ? "reply"
          : on?.matches(".lf-fp-view")
            ? "thread"
            : on === document.body
              ? "page"
              : on?.className,
      words:
        document.querySelector<HTMLInputElement>(".lf-fp-field leaf-text")?.value ??
        null,
    };
  });

interface StandingState {
  panel: string | null;
  draw: boolean;
  selected: boolean;
  on: string | undefined;
  words: string;
}

const readStanding = (page: Page): Promise<StandingState> =>
  page.evaluate(() => ({
    panel:
      document.querySelector<HTMLElement>(".lf-floating-panel")?.dataset["lfOpen"] ??
      null,
    draw: document.documentElement.hasAttribute("data-lf-draw-mode"),
    selected: !(getSelection()?.isCollapsed ?? true),
    on:
      document.activeElement === document.body
        ? "page"
        : document.activeElement?.id || document.activeElement?.className,
    words: (document.getElementById("find") as HTMLInputElement).value,
  }));

async function openEscapePage(page: Page, serve: ServeFixture): Promise<void> {
  await openPage(page, (await serve(ESCAPE_PAGE)).url);
  await commandsRan.call("record", page);
}

async function openThreadsByKeys(page: Page): Promise<void> {
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+t");
  await panelSettled(page, true, "threads");
}

async function pressEscapeUntilChanged(
  page: Page,
  was: StandingState,
): Promise<StandingState> {
  await page.keyboard.press("Escape");
  let next = was;
  await expect
    .poll(async () => {
      next = await readStanding(page);
      return JSON.stringify(next) !== JSON.stringify(was);
    })
    .toBe(true);
  return next;
}

const installPopup = (page: Page) =>
  page.evaluate(() => {
    const win = window as JourneyWindow;
    win.popup = true;
    window.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || !win.popup) return;
      event.preventDefault();
      win.popup = false;
    });
  });

async function openJourney(
  page: Page,
  serve: ServeFixture,
  options?: {
    readonly answer?: string;
    readonly source?: string;
    readonly direct?: boolean;
  },
): Promise<{
  readonly served: Awaited<ReturnType<ServeFixture>>;
  readonly view: Locator;
  readonly roots: readonly [string, string];
  readonly resolutions: () => Promise<Array<readonly [string, string]>>;
}> {
  const [first, second] = ["c1000001", "c1000002"];
  const served = await serve(options?.source ?? INLINE_PAGE, {
    events: [
      userComment(
        "First note.",
        options?.direct ? undefined : { element: "p", quote: "bold text" },
        { id: first },
      ),
      userComment(
        "Second note.",
        { element: "p2", quote: "neighbouring block" },
        { id: second },
      ),
      {
        kind: "reply",
        author: "agent",
        agent: "Claude",
        parent: first,
        revision: 1,
        text: options?.answer ?? "The replica is the cost.",
      },
    ],
  });
  if (options?.direct) {
    const direct = new URL(served.url);
    direct.searchParams.set("thread", first);
    await openPage(page, direct.href);
  } else {
    await openPage(page, served.url);
  }
  const view = options?.direct
    ? page.locator(`.lf-fp-view[data-lf-thread="${first}"]`)
    : await openPanelThread(page, first);
  await expect(view).toBeVisible();
  await view.focus();
  await expect(view).toBeFocused();
  const resolutions = async () =>
    (await served.readEvents())
      .filter((e) => e.kind === "resolve" || e.kind === "reopen")
      .map((e) => [e.kind, String(e["thread"])] as const);
  return { served, view, roots: [first, second], resolutions };
}

test(
  "a reply leaves for its thread, whose keys then run",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const { view, resolutions } = await openJourney(page, serve);
    const field = panelField(page);
    const resolve = page.locator(".lf-fp-head .lf-resolve");
    await commandsRan.call("record", page);
    await expect(resolve).toHaveAttribute("aria-keyshortcuts", "Enter Space r");

    await page.keyboard.press("Enter");
    await expect(field).toBeFocused();
    expect(await commandsRan.call("said", page)).toEqual([["thread.primary", "Enter"]]);
    await expect(resolve).toHaveAttribute("aria-keyshortcuts", "Enter Space");
    await page.keyboard.type("r is for rollback, g?");
    await expect(field).toHaveJSProperty("value", "r is for rollback, g?");
    expect(await commandsRan.call("said", page)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(view).toBeFocused();
    await expect(resolve).toHaveAttribute("aria-keyshortcuts", "Enter Space r");
    await expect(field).toHaveJSProperty("value", "r is for rollback, g?");
    await panelSettled(page, true, "thread");
    expect(await commandsRan.call("said", page)).toEqual([["text.leave", "Escape"]]);

    await page.keyboard.press("t");
    await expect(view).toHaveCount(0);
    await page.keyboard.press("Shift+t");
    await expect(view).toBeFocused();
    expect(await commandsRan.call("said", page)).toEqual([
      ["thread.next", "t"],
      ["thread.previous", "Shift+t"],
    ]);

    await sending(page, "the resolve", () => page.keyboard.press("r"));
    expect((await commandsRan.call("said", page))[0]).toEqual([
      "thread.resolution.resolve",
      "r",
    ]);
    expect((await resolutions()).map(([kind]) => kind)).toEqual(["resolve"]);
  },
);

test(
  "the reference lists the thread first and resolves it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const { roots, resolutions } = await openJourney(page, serve);
    await page.keyboard.press("?");
    const reference = page.locator(REFERENCE);
    await expect(reference).toBeVisible();
    await expect(reference.locator("h3").first()).toHaveText("In a thread");
    const headingId = (await reference
      .locator("h3")
      .filter({ hasText: /^In a thread$/ })
      .getAttribute("id"))!;
    const thread = page.locator(`[role=group][aria-labelledby="${headingId}"]`);
    const listed = await thread
      .locator("[data-lf-command]")
      .evaluateAll((rows) =>
        rows.map((row) => (row as HTMLElement).dataset["lfCommand"] ?? ""),
      );
    expect(listed.slice(0, 2)).toEqual(["thread.primary", "thread.resolution.resolve"]);
    expect(listed).toEqual(
      expect.arrayContaining(["thread.move", "message.copy", "message.link"]),
    );
    await sending(page, "the resolve", () =>
      thread.locator('[data-lf-command="thread.resolution.resolve"]').click(),
    );
    await expect(reference).toHaveCount(0);
    expect(await resolutions()).toEqual([["resolve", roots[0]]]);
  },
);

test(
  "a pick runs nothing on a thread that changed under it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const { served, roots, resolutions } = await openJourney(page, serve);
    const reference = page.locator(REFERENCE);
    const resolve = reference.locator('[data-lf-command="thread.resolution.resolve"]');

    const pickRunsNothing = async () => {
      await commandsRan.call("record", page);
      await resolve.click();
      await expect(reference).toContainText("That command is no longer available");
      await expect(resolve).toHaveCount(0);
      expect(await commandsRan.call("said", page)).toEqual([]);
    };

    await page.keyboard.press("?");
    await expect(reference).toBeVisible();
    await leafCommands.call("resolveThread", page, roots[0], true);
    await expect(page.locator(".lf-fp-head .lf-reopen")).toHaveCount(1);
    await pickRunsNothing();
    await page.keyboard.press("Escape");
    await expect(reference).toHaveCount(0);

    await page.keyboard.press("t");
    const gone = page.locator(`.lf-fp-view[data-lf-thread="${roots[1]}"]`);
    await expect(gone).toBeFocused();
    await page.keyboard.press("?");
    await expect(resolve).toBeVisible();
    served.appendEvent({ kind: "undo", author: "user", undoes: roots[1] });
    await expect(gone).toHaveCount(0);
    await pickRunsNothing();
    expect(await resolutions()).toEqual([["resolve", roots[0]]]);
  },
);

for (const by of ["Escape", "a close request"] as const) {
  test(
    `Escape and a close request take the same steps (by=${by})`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      // A close request on a thread opened over Threads traverses back to Threads; a
      // direct thread has no list behind it, so both Escape and a close request close it.
      const { view } = await openJourney(page, serve, {
        direct: by === "a close request",
      });
      await page.keyboard.press("Enter");
      await writeField(panelField(page), "Half a thought");
      const step = () =>
        by === "Escape" ? page.keyboard.press("Escape") : backGesture(page);

      await step();
      await expect(view).toBeFocused();
      expect(await readWhere(page)).toEqual({
        panel: "thread",
        reference: false,
        hint: false,
        on: "thread",
        words: "Half a thought",
      });
      await page.keyboard.press("?");
      await expect(page.locator(REFERENCE)).toBeVisible();
      await page.getByRole("button", { name: "Close Keyboard shortcuts" }).hover();
      await page.waitForFunction(
        () =>
          document.querySelectorAll(".lf-command-reference .lf-preview:popover-open")
            .length > 0,
      );
      const seen: WhereState[] = [await readWhere(page)];
      for (let i = 0; i < 3; i += 1) {
        if (i === 2) await commandsRan.call("record", page);
        await step();
        let now = seen.at(-1)!;
        await expect
          .poll(async () => {
            now = await readWhere(page);
            const was = seen.at(-1)!;
            return (
              now.hint !== was.hint ||
              now.reference !== was.reference ||
              now.panel !== was.panel
            );
          })
          .toBe(true);
        seen.push(now);
      }
      await panelSettled(page, false);
      expect(seen.map((s) => [s.hint, s.reference, s.panel])).toEqual([
        [true, true, "thread"],
        [false, true, "thread"],
        [false, false, "thread"],
        [false, false, null],
      ]);
      expect(seen[2]!.on).toBe("thread");
      expect(seen[2]!.words).toBe("Half a thought");
      expect(await commandsRan.call("said", page)).toEqual([
        ["panel.view.close", by === "Escape" ? "Escape" : null],
      ]);
    },
  );
}

test(
  "a press draws its result in its own task",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const { view } = await openJourney(page, serve);
    await page.evaluate(() => {
      const win = window as JourneyWindow;
      win.taskEnds = [];
      const ch = new MessageChannel();
      let read: () => unknown = () => null;
      ch.port1.onmessage = () => win.taskEnds!.push(read());
      win.readAtTaskEnd = (fn) => {
        read = fn;
      };
      window.addEventListener("keydown", () => ch.port2.postMessage(null), {
        capture: true,
      });
    });

    const after = async (key: string, expr: string) => {
      await page.evaluate((src: string) => {
        const win = window as JourneyWindow;
        win.taskEnds = [];
        win.readAtTaskEnd!(new Function(`return (${src})();`) as () => unknown);
      }, expr);
      await page.keyboard.press(key);
      await page.waitForFunction(
        () => ((window as JourneyWindow).taskEnds?.length ?? 0) > 0,
      );
      return page.evaluate(() => (window as JourneyWindow).taskEnds![0]);
    };

    expect(
      await after(
        "Enter",
        "() => document.activeElement?.closest('.lf-fp-field') !== null",
      ),
    ).toBe(true);
    expect(
      await after(
        "Escape",
        "() => document.activeElement?.matches('.lf-fp-view') === true",
      ),
    ).toBe(true);
    expect(
      await after(
        "?",
        "() => Boolean(document.querySelector('.lf-command-reference')?.open)",
      ),
    ).toBe(true);
    expect(
      await after(
        "Escape",
        "() => !document.querySelector('.lf-command-reference')?.open",
      ),
    ).toBe(true);
    await expect(view).toBeFocused();
    const id = await view.getAttribute("data-lf-thread");
    expect(
      await after(
        "r",
        `() => document.querySelector('.lf-fp-view')?.dataset.lfThread !== ${JSON.stringify(id)}`,
      ),
    ).toBe(true);
  },
);

test(
  "held repeated, unavailable, and page-handled keys",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const { view, resolutions } = await openJourney(page, serve);
    await commandsRan.call("record", page);
    const dispatchKey = (key: string, repeat: boolean, shiftKey = false) =>
      page.evaluate(
        ([k, r, s]: readonly [string, boolean, boolean]) =>
          !document.activeElement!.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: k,
              repeat: r,
              shiftKey: s,
              bubbles: true,
              composed: true,
              cancelable: true,
            }),
          ),
        [key, repeat, shiftKey] as const,
      );

    expect(await dispatchKey(".", true)).toBe(true);
    expect(await commandsRan.call("said", page)).toEqual([]);
    const first = (await view.getAttribute("data-lf-thread"))!;
    expect(await dispatchKey("t", true)).toBe(true);
    await expect(page.locator(".lf-fp-view")).not.toHaveAttribute(
      "data-lf-thread",
      first,
    );
    expect(await commandsRan.call("said", page)).toEqual([["thread.next", "t"]]);
    await page.keyboard.press("Shift+t");
    await expect(view).toBeFocused();
    await commandsRan.call("said", page);

    expect(await dispatchKey("r", false, true)).toBe(false);
    expect(await commandsRan.call("said", page)).toEqual([]);

    await page.evaluate(() => {
      document.activeElement!.addEventListener(
        "keydown",
        (e) => {
          if ((e as KeyboardEvent).key === "r") e.preventDefault();
        },
        { once: true },
      );
    });
    await page.keyboard.press("r");
    expect(await commandsRan.call("said", page)).toEqual([]);
    expect(await resolutions()).toEqual([]);
  },
);

for (const watchers of [true, false] as const) {
  test(
    `a widget's keys run beside the page's where the user is in it (${watchers ? "watchers" : "no watchers"})`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(MANY_TABS);
      if (!watchers) await page.addInitScript("delete window.CloseWatcher;");
      await openPage(page, served.url);
      if (!watchers) await installPopup(page);
      await commandsRan.call("record", page);
      const strip = page.locator("#tabs-0");
      const tabs = strip.getByRole("tab");
      await tabs.first().click();
      await page.keyboard.press("ArrowRight");
      await expect(tabs.nth(1)).toBeFocused();
      await expect(strip.locator("#p0-1")).toBeVisible();
      await page.keyboard.press("t");
      expect(await commandsRan.call("said", page)).toEqual([
        ["tab.next", "ArrowRight"],
        ["thread.next", "t"],
      ]);
      await expect(strip.getByRole("tablist")).toHaveAttribute(
        "aria-keyshortcuts",
        "ArrowLeft ArrowRight Home End",
      );
      await expect(page.locator("#tabs-1").getByRole("tablist")).not.toHaveAttribute(
        "aria-keyshortcuts",
        /./,
      );

      if (watchers) await installPopup(page);
      await page.keyboard.press("Escape");
      await expect(tabs.nth(1)).toBeFocused();
      expect(await page.evaluate(() => (window as JourneyWindow).popup)).toBe(false);
      await page.keyboard.press("Escape");
      await expect(tabs.nth(1)).not.toBeFocused();
      expect(await commandsRan.call("said", page)).toEqual([["navigation.page", null]]);
    },
  );
}

test(
  "a widget in a thread message answers there before the thread and page",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const { view, resolutions } = await openJourney(page, serve, {
      answer:
        '<lf-tabs id="said">\n<lf-tab id="said-a" label="Cost">A replica.</lf-tab>\n<lf-tab id="said-b" label="Gain">Revocation.</lf-tab>\n</lf-tabs>',
    });
    await commandsRan.call("record", page);
    const tabs = view.getByRole("tab");
    await tabs.first().click();
    await page.keyboard.press("ArrowRight");
    await expect(tabs.nth(1)).toBeFocused();
    expect(await commandsRan.call("said", page)).toEqual([["tab.next", "ArrowRight"]]);
    await page.keyboard.press("?");
    const sections = page.locator(`${REFERENCE} h3`);
    await expect(sections.first()).toHaveText("On a tab");
    expect((await sections.allTextContents()).slice(0, 3)).toEqual([
      "On a tab",
      "In a thread",
      "On this page",
    ]);
    await page.keyboard.press("Escape");
    await expect(tabs.nth(1)).toBeFocused();
    await sending(page, "the resolve", () => page.keyboard.press("r"));
    expect((await resolutions()).map(([kind]) => kind)).toEqual(["resolve"]);
  },
);

test(
  "p on the panel's thread shows it on the page",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    await openJourney(page, serve);
    await commandsRan.call("record", page);
    await page.keyboard.press("p");
    expect(await commandsRan.call("said", page)).toEqual([["thread.move", "p"]]);
    await expect(page.locator(".lf-margin-preview")).toBeVisible();
  },
);

test(
  "a question's digits answer it from its thread",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const { view } = await openJourney(page, serve, {
      answer:
        '<lf-group id="ask" label="Use this answer?">\n<h3 id="ask-h">Use this answer?</h3>' +
        '<lf-options id="choice"><lf-option id="now">Now</lf-option><lf-option id="later">Later</lf-option></lf-options></lf-group>',
    });
    await commandsRan.call("record", page);
    await page.keyboard.press("2");
    await expect(view.locator("#later")).toHaveAttribute("selected", "");
    expect(
      (await commandsRan.call("said", page)).map(([, binding]) => binding),
    ).toEqual(["2"]);
  },
);

test("a file tree's keys stand while the user is on a row", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const yamlPath = path.join(isolatedSession.dir, "values.yaml");
  fs.writeFileSync(yamlPath, "replicas: 3\n", "utf8");
  const served = await serve(
    leafPage(
      "Files",
      '<h1>Files</h1><lf-file-tree id="files" for="config"></lf-file-tree><lf-file-editor id="config" source="values"></lf-file-editor>',
    ),
    { packages: ["file-editor", "file-tree"] },
  );
  await runLeaf(
    ["file", "bind", served.pageDir, "values", yamlPath],
    isolatedSession.env,
  );
  await openPage(page, served.baseUrl);
  const tree = page.locator("lf-file-tree");
  await tree.getByRole("treeitem", { name: "values.yaml" }).focus();
  await navigationKeyboardJourney.waitFor("lists", page, ["files.open"]);
  await navigationKeyboardJourney.waitFor("lists", page, ["files.walk"]);
  expect(await navigationKeyboardJourney.call("picksRun", page, "files.")).toEqual([
    false,
    false,
  ]);
  await page.keyboard.press("v");
  await expect(tree.locator("input")).toBeFocused();
  await navigationKeyboardJourney.waitFor("listsNone", page, ["files."]);
});

test(
  "a key in Leaf's chrome is Leaf's before a page listener",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const { view } = await openJourney(page, serve, {
      source: withDeckKeys(INLINE_PAGE),
    });
    await commandsRan.call("record", page);
    await page.evaluate(() => {
      const win = window as JourneyWindow;
      win.deckHeard = [];
      win.bodyHeard = [];
      document.body.addEventListener("keydown", (e) => {
        win.bodyHeard!.push(e.key);
        e.preventDefault();
      });
    });
    const first = (await view.getAttribute("data-lf-thread"))!;
    await page.keyboard.press("t");
    await expect(page.locator(".lf-fp-view")).not.toHaveAttribute(
      "data-lf-thread",
      first,
    );
    expect(await commandsRan.call("said", page)).toEqual([["thread.next", "t"]]);
    expect(
      await page.evaluate(() => [
        (window as JourneyWindow).bodyHeard,
        (window as JourneyWindow).deckHeard,
      ]),
    ).toEqual([[], []]);

    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("t");
    await rendered(page);
    expect(
      await page.evaluate(() => [
        (window as JourneyWindow).bodyHeard,
        (window as JourneyWindow).deckHeard,
      ]),
    ).toEqual([["t"], ["t"]]);
    expect(await commandsRan.call("said", page)).toEqual([]);
  },
);

test(
  "Escape closes the panel and any page popup before letting go of a page control",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    await openEscapePage(page, serve);
    await openThreadsByKeys(page);
    await page.locator("#control").focus();
    let was = await readStanding(page);
    expect([was.panel, was.on]).toEqual(["threads", "control"]);

    was = await pressEscapeUntilChanged(page, was);
    expect([was.panel, was.on]).toEqual([null, "control"]);
    expect((await commandsRan.call("said", page)).map(([cmd]) => cmd)).toEqual([
      "navigation.go-to.open",
      "navigation.panel.threads",
      "panel.view.close",
    ]);

    await installPopup(page);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => (window as JourneyWindow).popup === false);
    expect((await readStanding(page)).on).toBe("control");
    expect(await commandsRan.call("said", page)).toEqual([]);

    was = await pressEscapeUntilChanged(page, await readStanding(page));
    expect([was.panel, was.on]).toEqual([null, "page"]);
    expect(await commandsRan.call("said", page)).toEqual([
      ["navigation.release", null],
    ]);
  },
);

test(
  "Escape in a page search box takes one step a press",
  { tag: ["@firefox", "@webkit"] },
  async ({ browserName, page, serve }) => {
    await openEscapePage(page, serve);
    await page.locator("#find").focus();
    await page.keyboard.type("words");
    let was = await readStanding(page);
    expect([was.on, was.words]).toEqual(["find", "words"]);
    was = await pressEscapeUntilChanged(page, was);
    if (browserName === "webkit") {
      expect([was.on, was.words]).toEqual(["page", "words"]);
    } else {
      expect([was.on, was.words]).toEqual(["find", ""]);
      if (browserName === "chromium") {
        await consumeBrowserErrors(page, { code: "words-left-screen", words: "words" });
      }
      was = await pressEscapeUntilChanged(page, was);
      expect([was.on, was.words]).toEqual(["page", ""]);
    }
    expect(await commandsRan.call("said", page)).toEqual([
      ["navigation.release", null],
    ]);
  },
);

test(
  "Escape clears a selection before the panel beside it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    await openEscapePage(page, serve);
    await openThreadsByKeys(page);
    await page.evaluate(async () => {
      (document.activeElement as HTMLElement | null)?.blur();
      const heard = new Promise<void>((r) =>
        document.addEventListener("selectionchange", () => r(), { once: true }),
      );
      getSelection()!.selectAllChildren(document.getElementById("p")!);
      await heard;
    });
    let was = await readStanding(page);
    expect([was.panel, was.selected]).toEqual(["threads", true]);
    was = await pressEscapeUntilChanged(page, was);
    expect([was.panel, was.selected]).toEqual(["threads", false]);
    was = await pressEscapeUntilChanged(page, was);
    expect([was.panel, was.selected]).toEqual([null, false]);
  },
);

test(
  "Escape closes the panel before draw mode",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    await openEscapePage(page, serve);
    await page.keyboard.press("w");
    await page.waitForFunction(() =>
      document.documentElement.hasAttribute("data-lf-draw-mode"),
    );
    await goToVersions(page);
    let was = await readStanding(page);
    expect(was.draw && was.panel === "versions").toBe(true);
    was = await pressEscapeUntilChanged(page, was);
    expect(was.draw && was.panel === "menu").toBe(true);
    was = await pressEscapeUntilChanged(page, was);
    expect(was.draw && was.panel === null).toBe(true);
    was = await pressEscapeUntilChanged(page, was);
    expect(!was.draw && was.panel === null).toBe(true);
  },
);

test(
  "Tab goes on from the words a search found",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await openPage(
      page,
      (
        await serve(
          leafPage(
            "Search then Tab",
            '<h1 id="t">Notes</h1><p id="top"><button id="first">First</button></p><div style="height: 3000px"></div>' +
              '<p id="found">The follow-ups are here.</p><p id="end"><button id="next">Next</button></p>',
          ),
        )
      ).url,
    );
    for (const leave of [[], ["Escape"]] as const) {
      await page.keyboard.press("/");
      await page.keyboard.type("follow-ups");
      for (const key of ["Enter", ...leave, "Tab"]) await page.keyboard.press(key);
      await expect(page.locator("#next")).toBeFocused();
    }
  },
);
