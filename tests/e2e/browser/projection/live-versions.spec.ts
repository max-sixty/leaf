/** How the live page adopts, stamps, reloads, or refuses an arriving version, and
 *  which URL follows which version. */
import fs from "node:fs";
import path from "node:path";
import type { Route } from "playwright/test";
import type * as Focus from "../../../in_page/focus.ts";
import {
  openPanelThread,
  openThreads,
  pageComment,
  PANEL_THREAD,
  panelField,
  reviseSource,
  saveSource,
  selectWords,
  ticked,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import { HANDOVER_DEADLINE_MS } from "../../harness/session.ts";
import { changeBars } from "../../harness/change-bars.ts";
import {
  compareWith,
  expectPanelSays,
  holdMatching,
  holdRoutes,
  openPage,
  panelControl,
  panelVersions,
  panelView,
  refuse,
  rendered,
  sending,
  told,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { OVERLAID_KEYBOARD } from "../on-screen-keyboard.ts";
import {
  executableRevision,
  latestPress,
  LIVE_READING,
  LIVE_V1,
  LIVE_V2,
  LIVE_V3,
} from "./helpers.ts";

test.use({ watchShifts: false });

const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");

interface LiveProbeWindow extends Window {
  __leafPanelSaid?: Set<string>;
  __leafDocument?: string;
  __leafMain?: HTMLElement | null;
  __leafRevisionMark?: string;
  drawnAtFirstFrame?: boolean;
  __cover?: (height: number) => void;
  retainedComment?: Element | null;
  heldReply?: Element | null;
}

test("the live page adopts a revision and stamps it without replacing main", async ({
  page,
  serve,
}) => {
  const first = LIVE_V1.replace("<body>", '<body tabindex="0">');
  const served = await serve(first);
  await openPage(page, served.baseUrl);
  expect(page.url()).not.toContain("/versions/");

  await page.locator("#live-reading").scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const reading = document.getElementById("live-reading")!;
    document.scrollingElement!.scrollBy({
      top: reading.getBoundingClientRect().top - 140,
      behavior: "instant",
    });
    const win = window as LiveProbeWindow;
    win.__leafDocument = "the same runtime";
    win.__leafMain = document.querySelector("main");
  });
  const originalDocument = await page.evaluate(() => performance.timeOrigin);
  const before = await page
    .locator("#live-reading")
    .evaluate((el) => el.getBoundingClientRect().top);
  await openThreads(page);

  await saveSource(served, page, LIVE_V2);
  await expect(page).toHaveTitle("Live second");

  expect(await page.evaluate(() => performance.timeOrigin)).toBe(originalDocument);
  expect(await page.evaluate(() => (window as LiveProbeWindow).__leafDocument)).toBe(
    "the same runtime",
  );
  expect(
    await page.evaluate(
      () => (window as LiveProbeWindow).__leafMain === document.querySelector("main"),
    ),
  ).toBe(true);
  expect(page.url()).not.toContain("/versions/");
  await expect(page.locator(".lf-floating-panel")).toHaveAttribute(
    "data-lf-open",
    "threads",
  );
  const after = await page
    .locator("#live-reading")
    .evaluate((el) => el.getBoundingClientRect().top);
  expect(Math.abs(after - before)).toBeLessThanOrEqual(4);

  await expect(
    (await panelControl(page, "versions")).locator(".lf-fp-value"),
  ).toHaveText("Current");
  const versions = await panelVersions(page);
  await expect(versions.locator(".lf-fp-version[data-lf-current]")).toContainText(
    "Current · edited since v1",
  );
  await page.keyboard.press("Escape");

  expect(await page.locator('meta[name="description"]').getAttribute("content")).toBe(
    "second",
  );
  expect(await page.locator("html").getAttribute("lang")).toBe("fr");
  expect(await page.locator("html").getAttribute("data-live-root")).toBe("second");
  await expect(page.locator("html")).toHaveAttribute("data-lf-live", "");
  await expect(page.locator("html")).toHaveAttribute("data-lf-interactive", "");
  await expect(page.locator("body")).toHaveClass(/\blive-second\b/);
  expect(await page.locator("body").getAttribute("data-live-body")).toBe("second");
  expect(
    await page
      .locator("body")
      .evaluate((el) => el.style.getPropertyValue("--live-body").trim()),
  ).toBe("2");
  expect(
    await page
      .locator("#live-reading")
      .evaluate((el) => getComputedStyle(el).getPropertyValue("--live-cut").trim()),
  ).toBe("2");

  await page.locator("#live-reading").evaluate((el) => {
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
  });
  await focusInPage.call("releaseFocus", page);
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
    true,
  );

  await page.evaluate(() => {
    (window as LiveProbeWindow).__leafMain = document.querySelector("main");
  });
  await served.run(["page", "publish", served.pageDir, "--text", "new findings"]);
  await told(page);
  await expect(
    (await panelControl(page, "versions")).locator(".lf-fp-value"),
  ).toHaveText("v2");
  await page.keyboard.press("Escape");
  expect(
    await page.evaluate(
      () => (window as LiveProbeWindow).__leafMain === document.querySelector("main"),
    ),
  ).toBe(true);

  await writeField(await pageComment(page), "This comment belongs to the live draft.");
  await sending(page, "the comment on the live draft", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  expect((await served.readEvents()).at(-1)?.["revision"]).toBe(2);
});

test("stamped live draft and its unstamped view keep distinct menu rows", async ({
  page,
  serve,
}) => {
  const served = await serve(LIVE_V1);
  await openPage(page, served.baseUrl);

  await saveSource(served, page, LIVE_V2);
  await served.run(["page", "publish", served.pageDir, "--text", "second"]);
  await told(page);

  await page.locator("#live-reading").click({ clickCount: 3 });
  await page.locator(".lf-response-control").click();
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "Keep reading this revision.",
  );
  fs.writeFileSync(
    path.join(served.pageDir, "index.html"),
    LIVE_V3.replace(LIVE_READING, LIVE_READING.replace("halfway", "most of the way")),
    "utf8",
  );
  await told(page);
  await expect(page).toHaveTitle("Live second");

  await page.locator(".lf-fp-icon").focus();
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+V");
  await expect(page.locator(".lf-floating-panel")).toHaveAttribute(
    "data-lf-open",
    "versions",
  );
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();

  const rows = page.locator(panelView("versions")).locator(".lf-fp-version");
  await expect(rows).toHaveCount(4);
  const latest = rows
    .filter({ hasText: "Current · edited since v2" })
    .locator(".lf-fp-item");
  const stampedRow = rows.filter({ hasText: /^\s*v2\b/ }).locator(".lf-fp-item");
  const draftRow = rows.filter({ hasText: "This view · v2" }).locator(".lf-fp-item");
  await expect(stampedRow).toHaveCount(1);
  await expect(draftRow).toHaveCount(1);

  await latest.press("Enter");
  await expect(page).toHaveTitle("Live third");
  await panelVersions(page);
  await expect(rows).toHaveCount(3);
  await expect(stampedRow).toHaveCount(1);
  await expect(draftRow).toHaveCount(0);

  await stampedRow.click();
  await page.waitForURL(/\/versions\/v2\.html\?pin=$/);
});

test("a page beneath a reverse-proxy prefix opens its revisions and versions there", async ({
  browser,
  serve,
}) => {
  const served = await serve(LIVE_V1);
  const parsed = new URL(served.baseUrl);
  const origin = parsed.origin;
  const own = parsed.pathname.replace(/\/$/, "");
  const token = parsed.searchParams.get("t") ?? "";
  expect(own.startsWith("/") && own.length > 1).toBe(true);

  const page = await browser.newPage();
  const asked: string[] = [];

  await page.route(`${origin}/**`, refuse);
  await page.route(`${origin}/triage/**`, async (route) => {
    asked.push(new URL(route.request().url()).pathname);
    const upstreamUrl = route
      .request()
      .url()
      .replace(`${origin}/triage/`, `${origin}/`);
    const headers = {
      ...route.request().headers(),
      "X-Forwarded-Prefix": "/triage",
    };
    if (route.request().isNavigationRequest()) {
      await route.fulfill({
        response: await route.fetch({ url: upstreamUrl, headers }),
      });
    } else {
      await route.continue({ url: upstreamUrl, headers });
    }
  });

  await page.goto(`${origin}/triage${own}/?t=${token}`);
  await waitUntilReady(page);
  await served.publish(2, LIVE_V2, "second");
  await waitForRevision(page, 2);
  await expect(page).toHaveTitle("Live second");
  expect(asked.some((p) => p.startsWith(`/triage${own}/revisions/r2-`))).toBe(true);

  await compareWith(page, 1);
  await expect(changeBars(page)).not.toHaveCount(0);
  expect(asked).toContain(`/triage${own}/versions/v1.html`);

  await (
    await panelVersions(page)
  )
    .locator(".lf-fp-version:not([data-lf-current]) > .lf-fp-item")
    .click();
  await page.waitForURL(new RegExp(`/triage${own}/versions/v1\\.html\\?pin=$`));
  await waitUntilReady(page);
  await expect(page).toHaveTitle("Live first");
});

test("an older version holds the panel open to say so, and leaves the fold as chosen", async ({
  page,
  serve,
}) => {
  const served = await serve(LIVE_V1);
  await openPage(page, served.baseUrl);
  await served.publish(2, LIVE_V2, "second");
  await waitForRevision(page, 2);
  const panel = page.locator(".lf-floating-panel");
  for (const chosen of ["mark", "row"]) {
    await page.keyboard.press(".");
    await expect(panel).toHaveAttribute("data-lf-rest", chosen);

    await (
      await panelVersions(page)
    )
      .locator(".lf-fp-version:not([data-lf-current]) > .lf-fp-item")
      .click();
    await page.waitForURL(/versions\/v1\.html/);
    await waitUntilReady(page);
    await expect(panel).toHaveAttribute("data-lf-rest", "row");
    await expectPanelSays(page, "v1 of 2");
    await page.keyboard.press(".");
    await expect(panel).toHaveAttribute("data-lf-rest", "row");

    await latestPress(page).click();
    await waitUntilReady(page);
    await expect(page).toHaveTitle("Live second");
    await expect(panel).toHaveAttribute("data-lf-rest", chosen);
  }
});

test("a live revision with new authored code reloads the document", async ({
  page,
  serve,
}) => {
  const module = `<script type="module">
customElements.define('page-counter', class extends HTMLElement {
  connectedCallback() {
    let count = 0;
    const button = document.createElement('button');
    const label = () => { button.textContent = \`Count \${count}\`; };
    button.addEventListener('click', () => { count += 1; label(); });
    label();
    this.append(button);
  }
});
document.querySelector('#counter').append(document.createElement('page-counter'));
</script>`;
  const first = LIVE_V1.replace("</head>", `${module}</head>`).replace(
    "</main>",
    '<div id="counter"></div></main>',
  );
  const second = LIVE_V2.replace(
    "</head>",
    `${module.replace("count += 1", "count += 10")}</head>`,
  ).replace("</main>", '<div id="counter"></div></main>');

  const served = await serve(first);
  await openPage(page, served.baseUrl);
  await page.getByRole("button", { name: "Count 0", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Count 1", exact: true }),
  ).toBeVisible();
  const originalDocument = await page.evaluate(() => performance.timeOrigin);
  await page.evaluate(() => {
    Reflect.set(document, "startViewTransition", undefined);
  });

  await saveSource(served, page, second);

  await expect(page).toHaveTitle("Live second");
  await page.getByRole("button", { name: "Count 0", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Count 10", exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => performance.timeOrigin)).not.toBe(originalDocument);
  expect(page.url()).not.toContain("/versions/");
  expect(page.url()).not.toContain("_leaf-reload");
});

test(
  "a page Leaf reloads is drawn before the browser paints it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    await page.addInitScript(() => {
      requestAnimationFrame(() => {
        (window as LiveProbeWindow).drawnAtFirstFrame = Boolean(
          document.querySelector("body > main"),
        );
      });
    });
    const served = await serve(executableRevision(LIVE_V1, "one"));
    await openPage(page, `${served.baseUrl}#live-reading`);

    await saveSource(served, page, executableRevision(LIVE_V2, "two"));

    await expect(page).toHaveTitle("Live second");
    expect(
      await page.evaluate(() => (window as LiveProbeWindow).drawnAtFirstFrame),
    ).toBe(true);
  },
);

test("a press made while Leaf reloads the page works what the user saw there", async ({
  page,
  serve,
}) => {
  const option = (id: string) =>
    `<lf-option id="${id}" label="${id}">${id}</lf-option>`;
  const asking = (script: string, ...ids: string[]) =>
    executableRevision(
      leafPage(
        "Where notes live",
        `<main><h1 id="top">Where notes live</h1><lf-group id="where-q"><h2>Where?</h2>` +
          `<lf-options id="where">${ids.map(option).join("")}</lf-options></lf-group></main>`,
      ),
      script,
    );
  const served = await serve(asking("one", "plan", "beside"));
  await openPage(page, served.baseUrl);
  const picks = async () =>
    (await served.readEvents()).flatMap((event) =>
      event.kind === "action" ? [event.detail] : [],
    );
  const pressAsItReloads = async (id: string, next: string) => {
    const box = (await page.locator(`#${id}`).boundingBox())!;
    await holdRoutes(page, "**/leaf.js", async (held) => {
      await reviseSource(served, next);
      await held;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    });
    await waitUntilReady(page);
  };

  // The new revision puts another option where the one they press stood.
  await pressAsItReloads("plan", asking("two", "home", "plan", "beside"));
  await expect(page.locator("#where > [selected]")).toHaveId("plan");
  expect(await picks()).toEqual([{ value: ["plan"] }]);

  // It drops the one they press, so nothing stands for it.
  await pressAsItReloads("beside", asking("three", "home", "plan", "folder"));
  await expect(page.locator("#where > [selected]")).toHaveId("plan");
  expect(await picks()).toEqual([{ value: ["plan"] }]);
});

test("executable revision reload defers while typing and reloads on blur", async ({
  page,
  serve,
}) => {
  const form =
    '<p><label>Note <input id="note" autocomplete="off"></label> ' +
    '<label><input id="done" type="checkbox"> Done</label></p>';
  const first = executableRevision(LIVE_V1.replace("</main>", `${form}</main>`), "one");
  const second = executableRevision(
    LIVE_V2.replace("</main>", `${form}</main>`),
    "two",
  );
  const third = executableRevision(
    LIVE_V3.replace("</main>", `${form}</main>`),
    "three",
  );

  const served = await serve(first);
  await openPage(page, served.baseUrl);
  const general = await pageComment(page);
  await expect(general).toBeFocused();
  const firstDocument = await page.evaluate(() => performance.timeOrigin);

  await saveSource(served, page, second);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(firstDocument);
  await expect(page).toHaveTitle("Live first");
  await page.keyboard.type("Keep these words");
  await expect(general).toHaveJSProperty("value", "Keep these words");

  const reloaded = page.waitForEvent("load");
  await page.keyboard.press("Escape");
  await reloaded;
  await waitUntilReady(page);
  expect(await page.evaluate(() => performance.timeOrigin)).not.toBe(firstDocument);
  await expect(page).toHaveTitle("Live second");
  await expect(general).toHaveJSProperty("value", "Keep these words");

  const note = page.locator("#note");
  await note.click();
  await page.keyboard.type("Author ");
  const secondDocument = await page.evaluate(() => performance.timeOrigin);
  await saveSource(served, page, third);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(secondDocument);
  await expect(page).toHaveTitle("Live second");
  await page.keyboard.type("note");
  await expect(note).toHaveValue("Author note");

  const done = page.locator("#done");
  await done.hover();
  await page.mouse.down();
  await expect(done).toBeFocused();
  served.nudge();
  await told(page);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(secondDocument);

  const reloadedThird = page.waitForEvent("load");
  await page.mouse.up();
  await reloadedThird;
  await waitUntilReady(page);
  expect(await page.evaluate(() => performance.timeOrigin)).not.toBe(secondDocument);
  await expect(page).toHaveTitle("Live third");
  await expect(note).toHaveValue("Author note");
  await expect(done).toBeChecked();
  await expect(done).toBeFocused();
  await expect(general).toHaveJSProperty("value", "Keep these words");
});

// The user leaves the caret in a tool's box and goes to another window, as to ask for the
// change there. No key can reach the page meanwhile, so the new version has nothing to wait
// for but a comment they have yet to send.
test(
  "a tool changed while the user is in another window is the new one as they return",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const version = (rate: number) =>
      leafPage(
        "Quote",
        `<h1>Quote</h1><p><label>Hours <input id="hours" type="number" value="1"></label></p>
<p><button id="copy" type="button">Copy email</button> <output id="copied"></output></p>
<script type="module">
document.querySelector("#copy").addEventListener("click", () => {
  document.querySelector("#copied").textContent =
    "$" + document.querySelector("#hours").value * ${rate};
});
</script>`,
      );
    await page.addInitScript(() => {
      document.hasFocus = () => sessionStorage.getItem("test-away") === null;
    });
    const goAway = () =>
      page.evaluate(() => {
        sessionStorage.setItem("test-away", "");
        window.dispatchEvent(new Event("blur"));
      });
    const comeBack = () =>
      page.evaluate(() => {
        sessionStorage.removeItem("test-away");
        window.dispatchEvent(new Event("focus"));
      });
    const served = await serve(version(50));
    await openPage(page, served.baseUrl);
    const hours = page.locator("#hours");
    await hours.click();
    await page.keyboard.press("End");
    await page.keyboard.type("2");

    // While they are still in this window the version waits under their caret.
    await saveSource(served, page, version(70));
    await expectPanelSays(page, "A newer page is ready");
    await goAway();
    await waitForRevision(page, 2);
    await waitUntilReady(page);
    await comeBack();
    await expect(hours).toBeFocused();
    await page.keyboard.type("5");
    await expect(hours).toHaveValue("125");
    await page.locator("#copy").click();
    await expect(page.locator("#copied")).toHaveText("$8750");

    const comment = await pageComment(page);
    await page.keyboard.type("Round it");
    await goAway();
    await saveSource(served, page, version(90));
    await expectPanelSays(page, "A newer page is ready");
    await expect(comment).toHaveJSProperty("value", "Round it");
  },
);

for (const where of ["page", "reply", "passage"] as const) {
  test(
    `version ready while writing in panel waits beside Open latest (${where})`,
    where === "page" ? { tag: "@webkit" } : {},
    async ({ page, serve }) => {
      const version = (source: string, mark: string) =>
        executableRevision(
          where === "passage"
            ? source.replace("<body", '<body data-annotations="page"')
            : source,
          mark,
        );

      const served = await serve(version(LIVE_V1, "one"));
      const { id: rootId } = await served.leafJson<{ id: string }>([
        "thread",
        "create",
        served.pageDir,
        "--title",
        "Day",
        "--text",
        "Which day?",
        "--question",
      ]);

      await openPage(page, served.baseUrl);
      if (where === "reply") {
        await openPanelThread(page, rootId);
        await panelField(page).click();
      } else if (where === "passage") {
        await selectWords(page, "#live-reading");
        await page.keyboard.press("c");
      } else {
        await pageComment(page);
      }

      const box =
        where === "passage"
          ? page.locator(".lf-fp-response leaf-text")
          : panelField(page);
      await expect(box).toBeFocused();
      await page.keyboard.type("For the lesson I also want");
      for (let i = 0; i < 4; i += 1) {
        await page.keyboard.press("ArrowLeft");
      }
      const held = where === "reply" ? [box, page.locator(PANEL_THREAD)] : [box];
      const stands = await Promise.all(held.map((part) => part.boundingBox()));
      const ready = page.locator('.lf-fp-peek[data-lf-shown][data-lf-kind="ready"]');
      await expect(ready).toHaveCount(0);

      await page.clock.install();
      await saveSource(served, page, version(LIVE_V2, "two"));
      // Stays quiet during quick comments, then peeks once held past NOTICE_MS (4 s).
      await expect(ready).toHaveCount(0);
      await page.clock.fastForward(4000);
      await expect(ready).toContainText("A newer page is ready");
      const pill = await ready.elementHandle();

      await saveSource(served, page, version(LIVE_V3, "three"));
      expect(await pill!.evaluate((node) => node.isConnected)).toBe(true);
      expect(await Promise.all(held.map((part) => part.boundingBox()))).toEqual(stands);
      expect(
        await page.evaluate(() => (window as LiveProbeWindow).__leafRevisionMark),
      ).toBe("one");

      const reloaded = page.waitForEvent("load");
      await latestPress(page).click();
      await reloaded;
      await waitUntilReady(page);
      expect(
        await page.evaluate(() => (window as LiveProbeWindow).__leafRevisionMark),
      ).toBe("three");
      await expect(ready).toHaveCount(0);
      await expect(box).toBeFocused();
      await expect(box).toHaveJSProperty("value", "For the lesson I also want");
      await expect(box).toHaveJSProperty("selectionStart", 22);
    },
  );
}

test("version ready while searching in a list peeks after 4 s and reloads on Open latest", async ({
  page,
  serve,
}) => {
  const version = (source: string, mark: string) => executableRevision(source, mark);
  const served = await serve(version(LIVE_V1, "one"));
  await openPage(page, served.baseUrl);
  await openThreads(page);
  await page.keyboard.press("/");
  const search = page.locator("input.lf-fp-search");
  await expect(search).toBeFocused();
  await page.keyboard.type("day");

  const ready = page.locator('.lf-fp-peek[data-lf-shown][data-lf-kind="ready"]');
  await page.clock.install();
  await saveSource(served, page, version(LIVE_V2, "two"));
  await expect(ready).toHaveCount(0);
  await page.clock.fastForward(4000);
  await expect(ready).toContainText("A newer page is ready");

  const reloaded = page.waitForEvent("load");
  await latestPress(page).click();
  await reloaded;
  await waitUntilReady(page);
  expect(
    await page.evaluate(() => (window as LiveProbeWindow).__leafRevisionMark),
  ).toBe("two");
  await expect(ready).toHaveCount(0);
});

test(
  "a newer page is offered over the panel while its field says an error",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(executableRevision(LIVE_V1, "one"));
    const gone = new URL(served.baseUrl);
    gone.searchParams.set("thread", "missing1");
    await openPage(page, gone.href);
    await expectPanelSays(page, "This page has no such thread");

    await selectWords(page, "#live-reading");
    await page.keyboard.press("c");
    const box = page.locator(".lf-anchored-comment-box-draft leaf-text");
    await expect(box).toBeFocused();
    await page.keyboard.type("Is this still so");
    await page.clock.install();
    await saveSource(served, page, executableRevision(LIVE_V2, "two"));
    await page.clock.fastForward(4000);
    await expect(
      page.locator('.lf-fp-peek[data-lf-shown][data-lf-kind="ready"]'),
    ).toContainText("A newer page is ready");
    await expect(panelField(page)).toHaveAttribute("placeholder", /no such thread/);
    await expect(box).toBeFocused();

    const reloaded = page.waitForEvent("load");
    await latestPress(page).click();
    await reloaded;
    await waitUntilReady(page);
    expect(
      await page.evaluate(() => (window as LiveProbeWindow).__leafRevisionMark),
    ).toBe("two");
    await expect(box).toHaveJSProperty("value", "Is this still so");
  },
);

test(
  "a failed save dots the icon while a comment box stands in the panel's row",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const source = LIVE_V1.replace("<body", '<body data-annotations="page"');
    const served = await serve(source);
    await openPage(page, served.baseUrl);
    await selectWords(page, "#live-reading");
    await page.keyboard.press("c");
    const box = page.locator(".lf-fp-response leaf-text");
    await expect(box).toBeFocused();
    await page.keyboard.type("Is this needed");
    const dot = page.locator(".lf-fp-icon .lf-fp-error-dot");
    await expect(dot).toBeHidden();

    fs.writeFileSync(
      path.join(served.pageDir, "index.html"),
      source.replace("</main>", ""),
      "utf8",
    );
    await told(page);
    await expect(dot).toBeVisible();
  },
);

for (const layout of ["expanded", "bottom-seat", "top-seat"] as const) {
  test(
    `waiting revision peek stays inside the viewport and clear of the head on a tall thread (${layout})`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const seatBar =
        layout === "expanded"
          ? ""
          : `<div id="seat-bar" style="position:fixed;${layout === "top-seat" ? "top:8px" : "bottom:8px"};inset-inline:0;display:flex;justify-content:flex-end;padding-inline:12px"><lf-icon id="icon-seat"></lf-icon></div>`;
      const version = (source: string, mark: string) =>
        executableRevision(source.replace("<body>", `<body>${seatBar}`), mark);

      const served = await serve(version(LIVE_V1, "one"));
      const root = await served.appendEvent({
        kind: "comment",
        author: "user",
        revision: 1,
        text: "Long thread opening for tall-panel headroom check.",
      });
      for (let i = 1; i <= 20; i += 1) {
        await served.appendEvent({
          kind: "reply",
          author: i % 2 === 1 ? "agent" : "user",
          ...(i % 2 === 1 ? { agent: "Codex" } : {}),
          parent: root.id,
          text: `Turn ${i}. ${LIVE_READING} ${LIVE_READING}`,
        });
      }

      const viewport = { width: 1200, height: layout === "expanded" ? 900 : 800 };
      await page.setViewportSize(viewport);
      await openPage(page, served.baseUrl);
      await openPanelThread(page, root.id);
      if (layout === "expanded") {
        await page.locator(".lf-fp-head-expand").click();
        await expect(page.locator(".lf-floating-panel")).toHaveAttribute(
          "data-lf-expanded",
          "",
        );
      } else if (layout === "top-seat") {
        await expect(page.locator(".lf-floating-panel")).toHaveAttribute(
          "data-lf-flipped",
          "",
        );
      }

      await panelField(page).click();
      await page.keyboard.type("Keep open while rev 2 arrives");
      await page.clock.install();
      await saveSource(served, page, version(LIVE_V2, "two"));
      await page.clock.fastForward(4000);

      const ready = page.locator('.lf-fp-peek[data-lf-shown][data-lf-kind="ready"]');
      await expect(ready).toContainText("A newer page is ready");
      await rendered(page);

      const peek = await ready.boundingBox();
      const card = await page.locator(".lf-fp-card").boundingBox();
      const head = await page.locator(".lf-fp-head").boundingBox();
      expect(peek).not.toBeNull();
      expect(card).not.toBeNull();
      expect(head).not.toBeNull();
      expect(peek!.y).toBeGreaterThanOrEqual(0);
      expect(peek!.y + peek!.height).toBeLessThanOrEqual(viewport.height);
      expect(peek!.x).toBeGreaterThanOrEqual(0);
      expect(peek!.x + peek!.width).toBeLessThanOrEqual(viewport.width);
      if (layout === "top-seat") {
        expect(peek!.y).toBeGreaterThanOrEqual(card!.y + card!.height - 0.5);
      } else {
        expect(peek!.y + peek!.height).toBeLessThanOrEqual(head!.y + 0.5);
      }
    },
  );
}

test(
  "a newer page is said once a phone's keyboard has gone, and moves nothing meanwhile",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(executableRevision(LIVE_V1, "one"));
    const root = await served.appendEvent({
      kind: "comment",
      author: "user",
      revision: 1,
      text: `${LIVE_READING} `.repeat(30),
    });
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    await page.addInitScript(OVERLAID_KEYBOARD);
    await openPage(page, served.baseUrl);
    const cover = async (height: number) => {
      await page.evaluate((by) => (window as LiveProbeWindow).__cover!(by), height);
      await rendered(page);
    };
    await openPanelThread(page, root.id);
    await panelField(page).tap();
    await cover(340);
    await page.keyboard.type("Half a reply");
    const parts = [".lf-fp-card", ".lf-fp-head", ".lf-fp-field"];
    const standing = () =>
      Promise.all(parts.map((part) => page.locator(part).boundingBox()));
    const typing = await standing();
    expect(typing[0]).toMatchObject({ y: 14, height: 844 - 340 - 28 });

    await page.clock.install();
    await saveSource(served, page, executableRevision(LIVE_V2, "two"));
    await page.clock.fastForward(4000);
    const ready = page.locator('.lf-fp-peek[data-lf-shown][data-lf-kind="ready"]');
    await expect(ready).toHaveCount(1);
    await expect(ready).toBeHidden();
    expect(await standing()).toEqual(typing);

    // Android's Back puts the keyboard away with the caret still in the reply.
    await cover(0);
    await expect(ready).toBeInViewport({ ratio: 1 });
    await expect(ready).toContainText("A newer page is ready");
    const pill = (await ready.boundingBox())!;
    expect(pill.y + pill.height).toBeLessThanOrEqual((await standing())[0]!.y);
    await cover(340);
    await expect(ready).toBeHidden();
    expect(await standing()).toEqual(typing);
  },
);

test("Open latest takes the reload a new Leaf owes while the user writes", async ({
  page,
  serve,
}) => {
  const served = await serve(LIVE_V1);
  await openPage(page, served.baseUrl);
  const box = await pageComment(page);
  await page.keyboard.type("For the lesson I also want");
  const firstDocument = await page.evaluate(() => performance.timeOrigin);

  const anotherLeaf = async (route: Route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "Leaf-Runtime": "0123456789abcdef" },
    });
  };

  await page.clock.install();
  await page.route("**/api/**", anotherLeaf);
  await page.route("**/registry.json", anotherLeaf);
  try {
    await served.postEvent({ kind: "comment", revision: 1, text: "Wake." });
    await page.clock.fastForward(4000);
    await expect(
      page.locator('.lf-fp-peek[data-lf-shown][data-lf-kind="ready"]'),
    ).toContainText("Leaf updated");
  } finally {
    await page.unroute("**/api/**", anotherLeaf);
    await page.unroute("**/registry.json", anotherLeaf);
  }

  const reloaded = page.waitForEvent("load");
  await latestPress(page).click();
  await reloaded;
  await waitUntilReady(page);
  expect(await page.evaluate(() => performance.timeOrigin)).not.toBe(firstDocument);
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty("value", "For the lesson I also want");
});

test("stamped URL stays pinned while the live root follows a draft and surfaces invalid saves", async ({
  browser,
  serve,
}) => {
  const served = await serve(LIVE_V1);
  const pinned = await browser.newPage();
  const live = await browser.newPage();
  await openPage(pinned, served.url);
  await openPage(live, served.baseUrl);

  const indexFile = path.join(served.pageDir, "index.html");
  fs.writeFileSync(indexFile, LIVE_V2.replace("</main>", ""), "utf8");
  await told(live);
  await told(pinned);
  await expectPanelSays(live, "Latest edit not shown", true);
  await expectPanelSays(pinned, "Latest edit not shown", false);
  await expect(live).toHaveTitle("Live first");

  fs.writeFileSync(indexFile, LIVE_V2, "utf8");
  await told(live);
  await told(pinned);

  await expect(live).toHaveTitle("Live second");
  await expectPanelSays(live, "Latest edit not shown", false);
  await expect(
    (await panelControl(live, "versions")).locator(".lf-fp-value"),
  ).toHaveText("Current");
  await expect(
    (await panelVersions(live)).locator(".lf-fp-version[data-lf-current]"),
  ).toContainText("Current · edited since v1");
  await expect(pinned).toHaveTitle("Live first");
  await expect(pinned).toHaveURL(/\/versions\/v1\.html/);
  await expect(
    (await panelControl(pinned, "versions")).locator(".lf-fp-value"),
  ).toHaveText("v1");
});

test("live page retains page comment editor across revisions and clears retired body attributes", async ({
  page,
  serve,
}) => {
  const served = await serve(LIVE_V1);
  await openPage(page, served.baseUrl);
  const general = await pageComment(page);
  await writeField(general, "Do not replace the page under these words.");
  await general.evaluate((el) => {
    (window as LiveProbeWindow).retainedComment = el;
  });

  await saveSource(served, page, LIVE_V2);
  await expect(page).toHaveTitle("Live second");
  await expect(page.locator("body")).toHaveClass(/\blive-second\b/);
  await expect(page.locator("body")).toHaveAttribute("data-live-body", "second");
  expect(
    await general.evaluate((el) => el === (window as LiveProbeWindow).retainedComment),
  ).toBe(true);
  await expect(general).toBeFocused();
  await expect(general).toHaveJSProperty(
    "value",
    "Do not replace the page under these words.",
  );

  await page.keyboard.press("Escape");
  await expect(general).not.toBeFocused();
  expect(page.url()).not.toContain("/versions/");
  await expect(general).toHaveJSProperty(
    "value",
    "Do not replace the page under these words.",
  );

  await pageComment(page);
  await saveSource(served, page, LIVE_V3);
  await expect(page).toHaveTitle("Live third");
  await expect(general).toBeFocused();
  await expect(general).toHaveJSProperty(
    "value",
    "Do not replace the page under these words.",
  );

  await writeField(general, "");
  await page.locator("#live-reading").click();
  await told(page);
  await expect(page).toHaveTitle("Live third");
  expect(page.url()).not.toContain("/versions/");
  await expect(page.locator("body")).not.toHaveClass(/\blive-second\b/);
  expect(await page.locator("body").getAttribute("data-live-body")).toBeNull();
  expect(
    await page
      .locator("body")
      .evaluate((el) => el.style.getPropertyValue("--live-body").trim()),
  ).toBe("");
  expect(await page.locator('meta[name="description"]').getAttribute("content")).toBe(
    "third",
  );
});

test("folded panel announces a waiting revision and keeps words when clicked", async ({
  page,
  serve,
}) => {
  const served = await serve(executableRevision(LIVE_V1, "one"));
  await openPage(page, served.baseUrl);
  await page.keyboard.press(".");
  await expect(page.locator(".lf-floating-panel")).toHaveAttribute(
    "data-lf-rest",
    "mark",
  );

  await selectWords(page, "#live-reading");
  await page.keyboard.press("c");
  const words = page.locator(".lf-anchored-comment-box-draft leaf-text");
  await expect(words).toBeFocused();
  await page.keyboard.type("Is this still so");
  const waits = page.locator(".lf-fp-peek[data-lf-shown]");
  await expect(waits).toHaveCount(0);

  fs.writeFileSync(
    path.join(served.pageDir, "index.html"),
    executableRevision(LIVE_V2, "two"),
    "utf8",
  );
  await told(page);
  await expect(waits).toContainText("A newer page is ready");
  await expect(latestPress(page)).toBeVisible();
  await expect(words).toBeFocused();
  expect(
    await page.evaluate(() => (window as LiveProbeWindow).__leafRevisionMark),
  ).toBe("one");

  const reloaded = page.waitForEvent("load");
  await page.locator(".lf-fp-icon").click();
  await reloaded;
  await waitUntilReady(page);
  expect(
    await page.evaluate(() => (window as LiveProbeWindow).__leafRevisionMark),
  ).toBe("two");
  await expect(waits).toHaveCount(0);
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await expect(words).toHaveJSProperty("value", "Is this still so");
});

for (const hands of ["moving", "pressing"] as const) {
  // The version lands by itself as the hands rest, so the panel asks nothing of the user.
  test(`no notice of a version that waits only on hands ${hands}`, async ({
    page,
    serve,
  }) => {
    const served = await serve(LIVE_V1);
    await openPage(page, served.baseUrl);
    await page.mouse.move(100, 100);
    await page.evaluate(() => {
      const words = (node: Node): string =>
        node instanceof Text
          ? node.data
          : [...((node as Element).shadowRoot?.childNodes ?? []), ...node.childNodes]
              .map(words)
              .join(" ");
      const said = new Set<string>();
      (window as LiveProbeWindow).__leafPanelSaid = said;
      const read = () => {
        const panel = document.querySelector(".lf-floating-panel")!;
        for (const [notice] of words(panel).matchAll(/is ready|Open latest/g))
          said.add(notice);
        requestAnimationFrame(read);
      };
      read();
    });
    if (hands === "pressing") await page.mouse.down();
    await saveSource(served, page, LIVE_V2);
    for (let at = 0; at < 10; at += 1) {
      if (hands === "moving") await page.mouse.move(100 + at, 100);
      await rendered(page);
    }
    await expect(page).toHaveTitle("Live first");
    if (hands === "pressing") await page.mouse.up();
    await expect(page).toHaveTitle("Live second");
    expect(
      await page.evaluate(() => [...(window as LiveProbeWindow).__leafPanelSaid!]),
    ).toEqual([]);
  });
}

test("a pending navigation prevents launching a second live activation", async ({
  page,
  serve,
}) => {
  const served = await serve(executableRevision(LIVE_V1, "one"));
  await openPage(page, served.baseUrl);

  const heldNav = Promise.withResolvers<Route>();
  let navCount = 0;
  await page.route("**/*", async (route) => {
    if (route.request().isNavigationRequest()) {
      navCount += 1;
      if (navCount === 1) {
        heldNav.resolve(route);
        return;
      }
    }
    await route.continue();
  });

  try {
    const indexFile = path.join(served.pageDir, "index.html");
    fs.writeFileSync(indexFile, executableRevision(LIVE_V2, "two"), "utf8");
    const route = await heldNav.promise;
    fs.writeFileSync(indexFile, executableRevision(LIVE_V3, "three"), "utf8");
    await route.continue();
    await told(page);
    await expect(page).toHaveTitle("Live third");
    expect(navCount).toBe(1);
  } finally {
    await page.unroute("**/*");
  }
});

test("refused revision fetches keep the beat beating until re-vendor reload", async ({
  page,
  serve,
}) => {
  const first = leafPage(
    "Beat first",
    '<h1 id="bt-title">Beat</h1>\n<p id="bt-line">The cutover has not started.</p>',
  );
  const second = first
    .replace("Beat first", "Beat second")
    .replace("The cutover has not started.", "The cutover finished.");
  const served = await serve(first);
  await openPage(page, served.baseUrl);

  const REFUSALS = 3;
  let asked = 0;
  const fourthAsked = Promise.withResolvers<void>();
  let probes = 0;

  await page.route("**/revisions/*", async (route) => {
    asked += 1;
    if (asked <= REFUSALS) {
      await refuse(route);
      return;
    }
    fourthAsked.resolve();
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "Leaf-Layer": "re-vendored" },
    });
  });

  await page.route("**/registry.json", async (route) => {
    probes += 1;
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers:
        probes === 1
          ? { ...response.headers(), "Leaf-Layer": "re-vendored" }
          : response.headers(),
    });
  });

  try {
    fs.writeFileSync(path.join(served.pageDir, "index.html"), second, "utf8");
    await fourthAsked.promise;
    await expect(page).toHaveTitle("Beat second", { timeout: HANDOVER_DEADLINE_MS });
    await waitUntilReady(page);
    const problems = await consumeBrowserErrors(page, "failed to load");
    expect(problems.length).toBeGreaterThanOrEqual(2);
  } finally {
    await page.unroute("**/revisions/*");
    await page.unroute("**/registry.json");
  }
});

test("Open latest press whose revision failed to load stays spent and waits for an open comment", async ({
  page,
  serve,
}) => {
  const first = leafPage(
    "Waiting first",
    '<h1>Waiting</h1>\n<p id="wt-line">The cutover has not started yet.</p>',
  );
  const served = await serve(first);
  await openPage(page, served.baseUrl);

  let failedCount = 0;
  let waitAfterPress: { target: number; resolve: () => void } | null = null;
  const failRoute = async (route: Route) => {
    failedCount += 1;
    if (waitAfterPress && failedCount >= waitAfterPress.target) {
      waitAfterPress.resolve();
      waitAfterPress = null;
    }
    await refuse(route);
  };

  await page.route("**/revisions/*", failRoute);
  const editor = page.locator(".lf-response-control");
  try {
    fs.writeFileSync(
      path.join(served.pageDir, "index.html"),
      first.replace("has not started yet", "finished on Tuesday"),
      "utf8",
    );
    const latest = latestPress(page);
    await expect(latest).toBeVisible();

    const pressDone = Promise.withResolvers<void>();
    waitAfterPress = { target: failedCount + 2, resolve: pressDone.resolve };
    await latest.click();
    await pressDone.promise;

    await selectWords(page, "#wt-line");
    await page.keyboard.press("c");
    await writeField(editor, "Hold the revision for this.");
  } finally {
    await page.unroute("**/revisions/*", failRoute);
  }

  const recovered = Promise.withResolvers<void>();
  const loadRoute = async (route: Route) => {
    recovered.resolve();
    await route.continue();
  };
  await page.route("**/revisions/*", loadRoute);
  try {
    await recovered.promise;
    await ticked(page);
    await ticked(page);
    await expect(page.locator("#wt-line")).toHaveText(
      "The cutover has not started yet.",
    );

    await latestPress(page).click();
    await waitForRevision(page, 2);
    await expect(page.locator("#wt-line")).toHaveText(
      "The cutover finished on Tuesday.",
    );
    await expect(editor).toHaveJSProperty("value", "Hold the revision for this.");
  } finally {
    await page.unroute("**/revisions/*", loadRoute);
  }
  await consumeBrowserErrors(page, "failed to load");
});

// The page has no stamped version, as while an agent works on it. Leaf, not the user,
// loads the document again to take in new code: once while the user reads it, and once
// while they are in another window.
test("Leaf's own reload counts changes only for a user who was away", async ({
  page,
  serve,
}) => {
  const said: string[] = [];
  await page.exposeFunction("leafSaid", (words: string) => said.push(words));
  await page.addInitScript(() => {
    document.hasFocus = () => sessionStorage.getItem("test-away") === null;
    const say = (window as Window & { leafSaid?: (words: string) => void }).leafSaid!;
    new MutationObserver(() => {
      const words = document.querySelector(".lf-live")?.textContent?.trim();
      if (words) say(words);
    }).observe(document, { childList: true, characterData: true, subtree: true });
  });
  const counts = () => [
    ...new Set(said.filter((words) => /changes? since/.test(words))),
  ];
  const goAway = () =>
    page.evaluate(() => {
      sessionStorage.setItem("test-away", "");
      window.dispatchEvent(new Event("blur"));
    });
  const comeBack = () =>
    page.evaluate(() => {
      sessionStorage.removeItem("test-away");
      window.dispatchEvent(new Event("focus"));
    });
  const opened = () => page.evaluate(() => performance.timeOrigin);

  const served = await serve(LIVE_V1);
  fs.writeFileSync(path.join(served.pageDir, "events.jsonl"), "", "utf8");
  await reviseSource(served, executableRevision(LIVE_V1, "one"));
  await openPage(page, served.baseUrl);
  await page.locator("#live-reading").click();
  const first = await opened();
  await saveSource(served, page, executableRevision(LIVE_V2, "two"));
  await expect(page).toHaveTitle("Live second");
  await waitForRevision(page, 2);
  const second = await opened();
  expect(second).not.toBe(first);

  // Leaving posts what the user saw, after anything the reload had to say.
  await goAway();
  await expect
    .poll(async () =>
      (await served.readEvents()).filter(({ kind }) => kind === "seen").at(-1),
    )
    .toMatchObject({ revision: 2 });
  // The page they left takes a revision in place before the one it reloads for, and both
  // changes are new to them.
  await saveSource(served, page, executableRevision(LIVE_V3, "two"));
  await expect(page).toHaveTitle("Live third");
  await waitForRevision(page, 3);
  expect(await opened()).toBe(second);
  await saveSource(
    served,
    page,
    executableRevision(LIVE_V3.replace("Tail 17.", "Tail 17, rewritten."), "three"),
  );
  await waitForRevision(page, 4);
  expect(await opened()).not.toBe(second);
  expect(counts()).toEqual([]);

  await comeBack();
  await expect
    .poll(counts)
    .toEqual([expect.stringContaining("2 changes since your last visit")]);
});

test("a live revision preserves a reply after native tab", async ({ page, serve }) => {
  const first = leafPage(
    "Reply continuity",
    '<h1 id="h">Review</h1><p id="subject">Work under discussion.</p>',
  );
  const question =
    '<lf-group id="question" label="Decision?"><h2 id="question-h">Decision?</h2><lf-options id="options">' +
    '<lf-option id="yes">Yes</lf-option></lf-options></lf-group>';
  const second = first.replace("</main>", `${question}</main>`);
  const served = await serve(first);
  const root = await served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: "Please review this.",
    anchor: { element: "subject" },
  });

  await openPage(page, served.baseUrl);
  await openPanelThread(page, root.id);
  const editor = panelField(page);
  const words = "Keep my reply while questions arrive.";
  await writeField(editor, words);
  await editor.evaluate((node) => {
    (window as LiveProbeWindow).heldReply = node;
    (
      node as HTMLElement & { setSelectionRange(start: number, end: number): void }
    ).setSelectionRange(5, 9);
  });
  await editor.press("Tab");
  const send = page.locator(".lf-fp-field .lf-compose-submit");
  await expect(send).toBeFocused();

  const indexFile = path.join(served.pageDir, "index.html");
  fs.writeFileSync(indexFile, second, "utf8");
  await expect(page.locator(".lf-fp-badge")).toHaveText("1");
  await expect(send).toBeFocused();

  const third = second.replace('<p id="subject">Work under discussion.</p>', "");
  fs.writeFileSync(indexFile, third, "utf8");
  await expect(page.locator("#subject")).toHaveCount(0);
  await expect(send).toBeFocused();
  expect(
    await editor.evaluate((node) => node === (window as LiveProbeWindow).heldReply),
  ).toBe(true);
  await expect(editor).toHaveJSProperty("value", words);
  expect(
    await editor.evaluate((node) => {
      const field = node as unknown as HTMLInputElement;
      return [field.selectionStart, field.selectionEnd];
    }),
  ).toEqual([5, 9]);

  // A fresh document cannot claim native retention and still waits for composition.
  fs.writeFileSync(indexFile, executableRevision(third, "reload"), "utf8");
  await told(page);
  served.nudge();
  await told(page);
  expect(
    await editor.evaluate((node) => node === (window as LiveProbeWindow).heldReply),
  ).toBe(true);
  await send.press("Shift+Tab");
  await expect(editor).toBeFocused();
  await editor.press("Escape");
  await page.waitForFunction(() => (window as LiveProbeWindow).heldReply === undefined);
  await expect(page.locator(".lf-fp-badge")).toHaveText("1");
});

test("an old document state request cannot update the new revision", async ({
  page,
  serve,
}) => {
  const served = await serve(executableRevision(LIVE_V1, "one"));
  await openPage(page, served.baseUrl);
  const general = await pageComment(page);
  await writeField(general, "Do not replace the page under these words.");

  const indexFile = path.join(served.pageDir, "index.html");
  fs.writeFileSync(indexFile, executableRevision(LIVE_V2, "two"), "utf8");
  await told(page);
  await expect(page).toHaveTitle("Live first");

  // The first read is held; Open latest makes one of its own, which passes.
  let asked = false;
  const reads = await holdMatching(
    page,
    () => !asked && (asked = true),
    "**/api/state*",
  );
  try {
    served.nudge();
    const held = await reads.next();

    const reloaded = page.waitForEvent("load");
    await latestPress(page).click();
    await reloaded;
    await waitUntilReady(page);
    await expect(page).toHaveTitle("Live second");
    await pageComment(page);
    fs.writeFileSync(indexFile, executableRevision(LIVE_V3, "three"), "utf8");

    expect(held.request().headers()["leaf-view-revision"]).toBe("1");
    await held.continue().catch(() => {});
    await told(page);
    await expect(page).toHaveTitle("Live second");
    expect((await served.readEvents()).filter((e) => e.kind === "error")).toEqual([]);

    await writeField(general, "");
    await page.locator("#live-reading").click();
    await told(page);
    await expect(page).toHaveTitle("Live third");
    expect(page.url()).not.toContain("/versions/");
  } finally {
    await reads.release();
  }
});
