/** A press of Send made while a pasted picture is still uploading: the box says it is
 *  sending, the message goes once with the picture as the upload lands, and what the
 *  user does in between can take the press back. */
import type { Browser, Locator, Page, Route } from "playwright/test";
import type * as LayoutPasses from "../../../../dev/leaf_dev/in_page/layout_passes.ts";
import {
  panelField,
  pastePngFromClipboard,
  storedDrafts,
  textField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, LONG_PAGE, type ServeFixture } from "../../harness/serve.ts";
import { SERVED_TIMEOUT_MS } from "../../harness/session.ts";
import { compose, rendered, resized, roundTrip, sending } from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";
import { BOX, composeWith, press, withPage } from "./helpers.ts";

interface UploadWindow extends Window {
  readingAt?: [Element | null, number];
}
type Served = Awaited<ReturnType<ServeFixture>>;
type BoxKind = "comment" | "card" | "panel" | "page";

const layoutPasses = inPage<typeof LayoutPasses>(
  "dev/leaf_dev/in_page/layout_passes.js",
);
const WORDS = "The heading wraps here";

const QUESTION_PAGE = leafPage(
  "question",
  '<h1 id="h">Three jobs</h1>' +
    '<lf-group id="jobs-decision" label="Which jobs are worth starting?"><h2 id="jobs-decision-h">Which jobs are worth starting?</h2>' +
    '<lf-options id="jobs" multiple><lf-option id="job-mounts" for="sec-mounts">Replace the <code>M8</code> mounts</lf-option>' +
    '<lf-option id="job-heater" for="sec-heater"><small class="lf-tag ok">reversible</small>Heat the bird bath</lf-option>' +
    '<lf-option id="job-camera">Neither — the camera first</lf-option></lf-options></lf-group>' +
    '<section id="sec-mounts"><h2>The mounts</h2><p id="mounts-p">Plastic, and one came down in January.</p></section>' +
    '<section id="sec-heater"><h2>The bird bath</h2><p id="heater-p">Frozen eleven mornings last winter.</p></section>' +
    '<lf-group id="bracket-decision" label="Which bracket should we use?"><h2 id="bracket-decision-h">Which bracket should we use?</h2>' +
    '<lf-options id="bracket"><lf-option id="br-steel" label="Steel"><strong>Steel</strong> Galvanised, drop-in.</lf-option>' +
    '<lf-option id="br-cedar" label="Cedar"><strong>Cedar</strong> Cheap; needs sealing.</lf-option></lf-options></lf-group>' +
    '<lf-group id="tools-decision" label="Which tools should we bring?"><h2 id="tools-decision-h">Which tools should we bring?</h2>' +
    '<lf-options id="tools" multiple><lf-option id="tl-clamp" label="Bar clamp"><strong>Bar clamp</strong> Holds the rail while it sets.</lf-option>' +
    '<lf-option id="tl-torque" label="Torque wrench"><strong>Torque wrench</strong> The mounts are rated.</lf-option></lf-options></lf-group>',
);

async function serveQuestion(serve: ServeFixture) {
  const served = await serve(QUESTION_PAGE);
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "jobs",
    verb: "choose",
    detail: { value: ["job-mounts"] },
    answered: true,
  });
  await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "Check whether these jobs can share one visit.",
    anchor: { element: "jobs" },
  });
  return served;
}

async function startUpload(page: Page, box: Locator, words: string | null = WORDS) {
  if (words !== null) {
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(words);
    await expect(box).toHaveJSProperty("value", words);
  }
  const caught = Promise.withResolvers<Route>();
  let held: Route | null = null;
  const routeHandle = await page.route("**/api/media", (r) => {
    held = r;
    caught.resolve(r);
  });
  await pastePngFromClipboard(page, 40, 30);
  await caught.promise;
  await expect(box).toHaveAttribute("aria-busy", "true");
  return {
    send: box.locator("xpath=..").locator(".lf-compose-submit"),
    route: () => caught.promise,
    async land() {
      const done = page.waitForResponse((r) => r.url().endsWith("/api/media"));
      if (held) {
        const next = held;
        held = null;
        await next.continue();
      }
      await done;
      await routeHandle.dispose();
    },
    unroute: () => routeHandle.dispose(),
  };
}

const userMessages = async (served: Served) =>
  (await served.readEvents())
    .filter(
      (e) => (e.kind === "comment" || e.kind === "reply") && e["author"] === "user",
    )
    .map((e) => String(e["text"]));

async function expectAddedWithPicture(
  served: Served,
  beforeCount: number,
  prefix = `${WORDS}\n\n`,
) {
  const added = (await userMessages(served)).slice(beforeCount);
  expect(added).toHaveLength(1);
  expect(added[0]!.startsWith(`${prefix}![Attached image](/media/`)).toBe(true);
}

const sendSideEffects = (p: { readonly code: string }) =>
  p.code === "words-left-screen" || p.code === "moved-without-input";

async function withBox(
  browser: Browser,
  kind: BoxKind,
  longUrl: string,
  questionUrl: string,
  fn: (page: Page, field: Locator) => Promise<void>,
) {
  await withPage(
    browser,
    kind === "comment" || kind === "page" ? longUrl : questionUrl,
    async (page) => {
      let field: Locator;
      if (kind === "comment") {
        await compose(page, "#p3");
        field = page.locator(BOX);
      } else if (kind === "page") {
        field = panelField(page);
        await field.click();
      } else {
        await resized(page, 1440, 900);
        await page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').click();
        const card = page.locator(".lf-margin-preview");
        await expect(card).toBeVisible();
        field = textField(card, { name: "Reply", exact: true });
        await field.click();
        if (kind === "panel") {
          await page.keyboard.type("x");
          await resized(page, 390, 760);
          await layoutPasses.call("layOut", page);
          await layoutPasses.waitFor("passesCounted", page, {
            timeout: SERVED_TIMEOUT_MS,
          });
          await expect(card).toBeHidden();
          field = panelField(page);
        }
      }
      await fn(page, field);
    },
  );
}

async function expectCancelledDraft(
  page: Page,
  served: Served,
  before: readonly string[],
) {
  await rendered(page);
  await roundTrip(page);
  expect(await userMessages(served)).toEqual(before);
  const texts = Object.values(await storedDrafts(page)).map((d) => d?.text ?? "");
  expect(texts).toHaveLength(1);
  expect(texts[0]!.startsWith(`${WORDS}\n\n![Attached image](/media/`)).toBe(true);
  expect(texts[0]!.split("![").length - 1).toBe(1);
}

test("send pressed while a picture uploads goes once and completes while reading on", async ({
  browser,
  serve,
}) => {
  const longServed = await serve(LONG_PAGE);
  const questionServed = await serveQuestion(serve);
  const targetFor = (box: BoxKind) =>
    box === "comment" || box === "page" ? longServed : questionServed;

  for (const [box, keyOrClick] of [
    ["comment", "key"],
    ["card", "button"],
    ["panel", "key"],
    ["page", "button"],
  ] as const) {
    await test.step(`goes once (${box} via ${keyOrClick})`, () =>
      withBox(browser, box, longServed.url, questionServed.url, async (page, field) => {
        const target = targetFor(box);
        const before = await userMessages(target);
        const upload = await startUpload(page, field);
        await expect(upload.send).toHaveAttribute("aria-disabled", "false");
        for (let i = 0; i < 2; i += 1) {
          await (keyOrClick === "key"
            ? page.keyboard.press("Enter")
            : upload.send.click());
          await expect(upload.send).toHaveAttribute("aria-busy", "true");
          await expect(field).toBeFocused();
        }
        await expect(field).toHaveJSProperty("value", WORDS);
        expect(await userMessages(target)).toEqual(before);

        await sending(page, "the message", () => upload.land());
        await expectAddedWithPicture(target, before.length);
        await expect(page.locator(".lf-compose-media-item")).toHaveCount(0);
        expect(Object.values(await storedDrafts(page)).some((d) => d?.text)).toBe(
          false,
        );
        await consumeBrowserErrors(page, sendSideEffects);
      }));
  }

  for (const [box, act] of [
    ["comment", "tab back"],
    ["card", "escape"],
    ["panel", "escape"],
    ["page", "escape"],
    ["page", "press away"],
    ["comment", "scroll"],
    ["card", "scroll"],
    ["page", "scroll"],
  ] as const) {
    await test.step(`reads on (${box} + ${act})`, () =>
      withBox(browser, box, longServed.url, questionServed.url, async (page, field) => {
        const target = targetFor(box);
        const before = await userMessages(target);
        const upload = await startUpload(page, field);
        await page.keyboard.press("Enter");
        await expect(upload.send).toHaveAttribute("aria-busy", "true");
        if (act === "escape") await page.keyboard.press("Escape");
        else if (act === "tab back") await page.keyboard.press("Shift+Tab");
        else if (act === "scroll") {
          await page.mouse.move(8, 300);
          await page.mouse.wheel(0, 900);
          await page.waitForFunction(() => scrollY > 0);
        } else {
          await page.locator("h1").first().click();
        }
        if (act !== "scroll") await expect(field).not.toBeFocused();
        await expect(upload.send).toHaveAttribute("aria-busy", "true");
        await page.evaluate(() => {
          (window as UploadWindow).readingAt = [document.activeElement, scrollY];
        });
        const views = await page.locator(".lf-fp-view").count();

        await sending(page, "the message", () => upload.land());
        await rendered(page);
        await expectAddedWithPicture(target, before.length);
        const now = await page.evaluate(() => {
          const [active, was] = (window as UploadWindow).readingAt!;
          return { sameFocus: document.activeElement === active, was, scroll: scrollY };
        });
        expect(now.scroll).toBe(now.was);
        expect(now.sameFocus || (box === "comment" && act === "scroll")).toBe(true);
        await expect(page.locator(".lf-fp-view")).toHaveCount(views);
        await consumeBrowserErrors(page, sendSideEffects);
      }));
  }
});

test("picture-only send, failed upload, passage switching, and cancelling pending sends", async ({
  browser,
  serve,
}) => {
  const shared = await serve(LONG_PAGE);

  await test.step("picture alone sends as upload lands", async () => {
    const before = await userMessages(shared);
    await withPage(browser, shared.url, async (page) => {
      await compose(page, "#p3");
      const upload = await startUpload(page, page.locator(BOX), null);
      await upload.send.click();
      await expect(upload.send).toHaveAttribute("aria-busy", "true");
      await sending(page, "the picture", () => upload.land());
      await expectAddedWithPicture(shared, before.length, "");
    });
  });

  await test.step("failed upload keeps words, reports error, and allows resending alone", async () => {
    const before = await userMessages(shared);
    await withPage(browser, shared.url, async (page) => {
      await compose(page, "#p5");
      const field = page.locator(BOX);
      const upload = await startUpload(page, field);
      await page.keyboard.press("Enter");
      await expect(upload.send).toHaveAttribute("aria-busy", "true");
      const picture = page.locator(".lf-compose-media-item");
      await expect(picture).toHaveCount(1);
      await (await upload.route()).fulfill({ status: 500, body: "" });
      await upload.unroute();
      await expect(picture).toHaveCount(0);
      const cover = page.locator(".lf-anchored-comment-box .lf-compose-error");
      await expect(cover).toContainText("Image not added");
      await expect(upload.send).not.toHaveAttribute("aria-busy", "true");
      await expect(field).toHaveJSProperty("value", WORDS);
      await roundTrip(page);
      expect(await userMessages(shared)).toEqual(before);
      await page.keyboard.press("Enter");
      await expect(cover).toBeHidden();
      await sending(page, "the words alone", () => page.keyboard.press("Enter"));
      expect((await userMessages(shared)).slice(before.length)).toEqual([WORDS]);
      await consumeBrowserErrors(page, httpErrorConsole(500));
    });
  });

  await test.step("other passage sends immediately, and reopening sends with still-uploading picture", async () => {
    const b1 = await userMessages(shared);
    await withPage(browser, shared.url, async (page) => {
      await compose(page, "#p3");
      const upload = await startUpload(page, page.locator(BOX));
      const picture = page.locator(".lf-compose-media-item");
      await expect(picture).toHaveCount(1);
      await composeWith(page, "#p1", "The other passage");
      await expect(picture).toHaveCount(0);
      await page.keyboard.press("Enter");
      await expect
        .poll(async () => (await userMessages(shared)).slice(b1.length))
        .toEqual(["The other passage"]);
      await upload.land();
      await roundTrip(page);
      expect((await userMessages(shared)).slice(b1.length)).toEqual([
        "The other passage",
      ]);
    });

    const b2 = await userMessages(shared);
    await withPage(browser, shared.url, async (page) => {
      await compose(page, "#p7");
      const upload = await startUpload(page, page.locator(BOX));
      await page.keyboard.press("Escape");
      await compose(page, "#p1");
      await compose(page, "#p7");
      await expect(page.locator(".lf-compose-media-item")).toHaveCount(1);
      await page.keyboard.press("Enter");
      await expect(upload.send).toHaveAttribute("aria-busy", "true");
      expect(await userMessages(shared)).toEqual(b2);
      await sending(page, "the comment", () => upload.land());
      await expectAddedWithPicture(shared, b2.length);
    });
  });

  for (const act of ["escape", "press away", "remove"] as const) {
    await test.step(`comment cancel (${act})`, async () => {
      const served = await serve(LONG_PAGE);
      await withPage(browser, served.url, async (page) => {
        await compose(page, "#p3");
        const field = page.locator(BOX);
        await page.keyboard.type(WORDS);
        if (act === "remove") {
          const done = page.waitForResponse((r) => r.url().endsWith("/api/media"));
          await pastePngFromClipboard(page, 30, 40);
          await done;
          await expect(field).not.toHaveAttribute("aria-busy", "true");
          await expect(page.locator(".lf-compose-media-item")).toHaveCount(1);
        }
        const upload = await startUpload(page, field, null);
        await page.keyboard.press("Enter");
        await expect(upload.send).toHaveAttribute("aria-busy", "true");
        if (act === "remove") {
          await page.getByRole("button", { name: "Remove image, 1 of 2" }).click();
        } else {
          await (act === "escape"
            ? page.keyboard.press("Escape")
            : page.locator("h1").click());
          await expect(field).toHaveCount(0);
          await press(page, "g", "i");
          await expect(field).toBeFocused();
        }
        await expect(upload.send).not.toHaveAttribute("aria-busy", "true");
        await upload.land();
        await expectCancelledDraft(page, served, []);
      });
    });
  }

  for (const box of ["card", "panel"] as const) {
    await test.step(`reply cancel (${box})`, async () => {
      const served = await serveQuestion(serve);
      await withBox(browser, box, served.url, served.url, async (page, field) => {
        const thread = page.getByText("Check whether these jobs can share one visit.");
        await expect(thread).toBeVisible();
        const before = await userMessages(served);
        const upload = await startUpload(page, field);
        await page.keyboard.press("Enter");
        await page.locator("h1").click({ position: { x: 10, y: 10 } });
        await expect(thread).toBeHidden();
        await upload.land();
        await expectCancelledDraft(page, served, before);
      });
    });
  }
});
