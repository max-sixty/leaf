/** Real-browser smokes for pressing Send while a pasted clipboard image is uploading:
 *  clipboard paste, real scroll/focus preservation, `<leaf-text>` undo/redo stack,
 *  error cover Enter-dismiss, and Escape cancel. Pure upload-queue and draft-change
 *  state-machine cases live in `tests/runtime/comment-field.test.mjs`. */
import type { Locator, Page, Route } from "playwright/test";
import {
  panelField,
  pastePngFromClipboard,
  pressKeys,
  storedDrafts,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { LONG_PAGE, type ServedPage, type ServeFixture } from "../../harness/serve.ts";
import {
  compose,
  holdFetches,
  openPage,
  rendered,
  roundTrip,
  sending,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";
import { BOX } from "./helpers.ts";

interface UploadWindow extends Window {
  readingAt?: [Element | null, number];
}
type BoxKind = "comment" | "page";

const WORDS = "The heading wraps here";

async function openBox(page: Page, serve: ServeFixture, kind: BoxKind) {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  let field: Locator;
  if (kind === "comment") {
    await compose(page, "#p3");
    field = page.locator(BOX);
  } else {
    field = panelField(page);
    await field.click();
  }
  return { served, field };
}

async function startUpload(page: Page, box: Locator, words: string | null = WORDS) {
  if (words !== null) {
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(words);
    await expect(box).toHaveJSProperty("value", words);
  }
  const caught = Promise.withResolvers<Route>();
  const routeHandle = await page.route("**/api/media", (r) => caught.resolve(r));
  await pastePngFromClipboard(page, 40, 30);
  await caught.promise;
  await expect(box).toHaveAttribute("aria-busy", "true");
  return {
    send: box.locator("xpath=..").locator(".lf-compose-submit"),
    route: () => caught.promise,
    async land() {
      const done = page.waitForResponse((r) => r.url().endsWith("/api/media"));
      await (await caught.promise).continue();
      await done;
      await routeHandle.dispose();
    },
    unroute: () => routeHandle.dispose(),
  };
}

const userMessages = async (served: ServedPage) =>
  (await served.readEvents())
    .filter(
      (e) => (e.kind === "comment" || e.kind === "reply") && e["author"] === "user",
    )
    .map((e) => String(e["text"]));

async function expectAddedWithPicture(
  served: ServedPage,
  beforeCount: number,
  prefix = `${WORDS}\n\n`,
) {
  const added = (await userMessages(served)).slice(beforeCount);
  expect(added).toHaveLength(1);
  expect(added[0]!.startsWith(`${prefix}![Attached image](/media/`)).toBe(true);
}

const sendSideEffects = (p: { readonly code: string }) =>
  p.code === "words-left-screen" || p.code === "moved-without-input";

test("send pressed while picture uploads goes once (comment via key)", async ({
  page,
  serve,
}) => {
  const { served, field } = await openBox(page, serve, "comment");
  const before = await userMessages(served);
  const upload = await startUpload(page, field);
  await expect(upload.send).toHaveAttribute("aria-disabled", "false");
  for (let i = 0; i < 2; i += 1) {
    await page.keyboard.press("Enter");
    await expect(upload.send).toHaveAttribute("aria-busy", "true");
    await expect(field).toBeFocused();
  }
  await expect(field).toHaveJSProperty("value", WORDS);
  expect(await userMessages(served)).toEqual(before);

  await sending(page, "the message", () => upload.land());
  await expectAddedWithPicture(served, before.length);
  await expect(page.locator(".lf-compose-media-item")).toHaveCount(0);
  expect(Object.values(await storedDrafts(page)).some((d) => d?.text)).toBe(false);
  await consumeBrowserErrors(page, sendSideEffects);
});

for (const [box, act] of [
  ["comment", "scroll"],
  ["page", "escape"],
] as const) {
  test(`send goes while user reads on beside box (${box} + ${act})`, async ({
    page,
    serve,
  }) => {
    const { served, field } = await openBox(page, serve, box);
    const before = await userMessages(served);
    const upload = await startUpload(page, field);
    await page.keyboard.press("Enter");
    await expect(upload.send).toHaveAttribute("aria-busy", "true");
    if (act === "escape") {
      await page.keyboard.press("Escape");
      await expect(field).not.toBeFocused();
    } else {
      await page.mouse.move(8, 300);
      await page.mouse.wheel(0, 900);
      await page.waitForFunction(() => scrollY > 0);
    }
    await expect(upload.send).toHaveAttribute("aria-busy", "true");
    await page.evaluate(() => {
      (window as UploadWindow).readingAt = [document.activeElement, scrollY];
    });
    const views = await page.locator(".lf-fp-view").count();

    await sending(page, "the message", () => upload.land());
    await rendered(page);
    await expectAddedWithPicture(served, before.length);
    const now = await page.evaluate(() => {
      const [active, was] = (window as UploadWindow).readingAt!;
      return { sameFocus: document.activeElement === active, was, scroll: scrollY };
    });
    expect(now.scroll).toBe(now.was);
    expect(now.sameFocus || (box === "comment" && act === "scroll")).toBe(true);
    await expect(page.locator(".lf-fp-view")).toHaveCount(views);
    await consumeBrowserErrors(page, sendSideEffects);
  });
}

test("undo while a picture uploads takes back the send before the words", async ({
  page,
  serve,
}) => {
  const { served, field } = await openBox(page, serve, "comment");
  const upload = await startUpload(page, field);
  const pictures = page.locator(".lf-compose-media-item");
  await expect(pictures).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(upload.send).toHaveAttribute("aria-busy", "true");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(upload.send).not.toHaveAttribute("aria-busy", "true");
  await expect(pictures).toHaveCount(1);

  await page.keyboard.press("ControlOrMeta+z");
  await expect(pictures).toHaveCount(0);
  await expect(field).toHaveJSProperty("value", WORDS);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(field).toHaveJSProperty("value", "");
  await upload.land();
  await roundTrip(page);
  await expect(pictures).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect(field).toHaveJSProperty("value", WORDS);
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect(pictures).toHaveCount(1);
  await expect(pictures.locator("img")).toHaveAttribute("src", /\/media\//);
  await roundTrip(page);
  expect(await userMessages(served)).toEqual([]);
});

test("failed upload keeps words, reports error, and allows resending alone", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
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
  expect(await userMessages(served)).toEqual([]);
  await page.keyboard.press("Enter");
  await expect(cover).toBeHidden();
  await sending(page, "the words alone", () => page.keyboard.press("Enter"));
  expect(await userMessages(served)).toEqual([WORDS]);
  await consumeBrowserErrors(page, httpErrorConsole(500));
});

test("comment put away by escape cancels pending send", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  await compose(page, "#p3");
  const field = page.locator(BOX);
  await page.keyboard.type(WORDS);
  const send = field.locator("xpath=..").locator(".lf-compose-submit");
  let landed: Promise<unknown> | undefined;
  await holdFetches(page, "/api/media", async (held) => {
    await pastePngFromClipboard(page, 40, 30);
    await held;
    await page.keyboard.press("Enter");
    await expect(send).toHaveAttribute("aria-busy", "true");
    await page.keyboard.press("Escape");
    await expect(field).toHaveCount(0);
    await pressKeys(page, "g", "i");
    await expect(field).toBeFocused();
    await expect(send).not.toHaveAttribute("aria-busy", "true");
    landed = page.waitForResponse((r) => r.url().endsWith("/api/media"));
  });
  await landed;
  await rendered(page);
  await roundTrip(page);
  expect(await userMessages(served)).toEqual([]);
  const texts = Object.values(await storedDrafts(page)).map((d) => d?.text ?? "");
  expect(texts).toHaveLength(1);
  expect(texts[0]!.startsWith(`${WORDS}\n\n![Attached image](/media/`)).toBe(true);
  expect(texts[0]!.split("![").length - 1).toBe(1);
});
