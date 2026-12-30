/** A press of Send made while a pasted picture is still uploading: the box says it is
 *  sending, the message goes once with the picture as the upload lands, and what the
 *  user does in between can take the press back. */
import type { Locator, Page, Route } from "playwright/test";
import type * as LayoutPasses from "../../../../dev/in_page/layout_passes.ts";
import {
  panelField,
  pastePngFromClipboard,
  pressKeys,
  storedDrafts,
  textField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { QUESTION_PAGE } from "../../harness/pages.ts";
import { LONG_PAGE, type ServedPage, type ServeFixture } from "../../harness/serve.ts";
import { SERVED_TIMEOUT_MS } from "../../harness/session.ts";
import {
  compose,
  holdFetches,
  openPage,
  rendered,
  resized,
  roundTrip,
  sending,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";
import { BOX, composeWith } from "./helpers.ts";

interface UploadWindow extends Window {
  readingAt?: [Element | null, number];
}
type BoxKind = "comment" | "card" | "panel" | "page";

const layoutPasses = inPage<typeof LayoutPasses>("dev/in_page/layout_passes.js");
const WORDS = "The heading wraps here";

async function serveQuestion(serve: ServeFixture) {
  const served = await serve(QUESTION_PAGE);
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "jobs",
    verb: "choose",
    detail: { value: ["job-mounts"] },
  });
  await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "Check whether these jobs can share one visit.",
    anchor: { element: "jobs" },
  });
  return served;
}

async function openBox(page: Page, serve: ServeFixture, kind: BoxKind) {
  const served =
    kind === "comment" || kind === "page"
      ? await serve(LONG_PAGE)
      : await serveQuestion(serve);
  await openPage(page, served.url);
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
      await layoutPasses.waitFor("passesCounted", page, { timeout: SERVED_TIMEOUT_MS });
      await expect(card).toBeHidden();
      field = panelField(page);
    }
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

async function expectCancelledDraft(
  page: Page,
  served: ServedPage,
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

for (const [box, keyOrClick] of [
  ["comment", "key"],
  ["card", "button"],
  ["panel", "key"],
  ["page", "button"],
] as const) {
  test(`send pressed while picture uploads goes once (${box} via ${keyOrClick})`, async ({
    page,
    serve,
  }) => {
    const { served, field } = await openBox(page, serve, box);
    const before = await userMessages(served);
    const upload = await startUpload(page, field);
    await expect(upload.send).toHaveAttribute("aria-disabled", "false");
    for (let i = 0; i < 2; i += 1) {
      await (keyOrClick === "key" ? page.keyboard.press("Enter") : upload.send.click());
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
  test(`send goes while user reads on beside box (${box} + ${act})`, async ({
    page,
    serve,
  }) => {
    const { served, field } = await openBox(page, serve, box);
    const before = await userMessages(served);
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

test("picture alone sends as upload lands", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  await compose(page, "#p3");
  const upload = await startUpload(page, page.locator(BOX), null);
  await upload.send.click();
  await expect(upload.send).toHaveAttribute("aria-busy", "true");
  await sending(page, "the picture", () => upload.land());
  await expectAddedWithPicture(served, 0, "");
});

for (const [box, words] of [
  ["comment", null],
  ["comment", WORDS],
  ["page", null],
] as const) {
  test(`words typed after a paste go with its picture (${box}, ${words ? "after words" : "empty"})`, async ({
    page,
    serve,
  }) => {
    const { served, field } = await openBox(page, serve, box);
    const upload = await startUpload(page, field, words);
    await page.keyboard.type(" and wraps again");
    await page.keyboard.press("Enter");
    await sending(page, "the message", () => upload.land());
    await expectAddedWithPicture(served, 0, `${words ?? ""} and wraps again\n\n`);
    await consumeBrowserErrors(page, sendSideEffects);
  });
}

for (const words of [null, WORDS]) {
  test(`words typed after a pending send wait for the next press (${words ? "after words" : "empty"})`, async ({
    page,
    serve,
  }) => {
    const { served, field } = await openBox(page, serve, "comment");
    const upload = await startUpload(page, field, words);
    await page.keyboard.press("Enter");
    await expect(upload.send).toHaveAttribute("aria-busy", "true");
    await page.keyboard.type(" and wraps again");
    await expect(upload.send).not.toHaveAttribute("aria-busy", "true");
    await upload.land();
    await expect(page.locator(".lf-compose-media-item")).toHaveCount(1);
    await expect(field).toHaveJSProperty("value", `${words ?? ""} and wraps again`);
    await expect(field).not.toHaveAttribute("aria-busy", "true");
    await roundTrip(page);
    expect(await userMessages(served)).toEqual([]);
    await sending(page, "the message", () => page.keyboard.press("Enter"));
    await expectAddedWithPicture(served, 0, `${words ?? ""} and wraps again\n\n`);
  });
}

for (const send of [false, true]) {
  test(`undo while a picture uploads takes back the ${send ? "send" : "picture"} before the words`, async ({
    page,
    serve,
  }) => {
    const { served, field } = await openBox(page, serve, "comment");
    const upload = await startUpload(page, field);
    const pictures = page.locator(".lf-compose-media-item");
    await expect(pictures).toHaveCount(1);
    if (send) {
      await page.keyboard.press("Enter");
      await expect(upload.send).toHaveAttribute("aria-busy", "true");
      await page.keyboard.press("ControlOrMeta+z");
      await expect(upload.send).not.toHaveAttribute("aria-busy", "true");
      await expect(pictures).toHaveCount(1);
    }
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
}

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

test("next passage sends while earlier upload is in flight", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  await compose(page, "#p3");
  const upload = await startUpload(page, page.locator(BOX));
  const picture = page.locator(".lf-compose-media-item");
  await expect(picture).toHaveCount(1);
  await composeWith(page, "#p1", "The other passage");
  await expect(picture).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect.poll(() => userMessages(served)).toEqual(["The other passage"]);
  await upload.land();
  await roundTrip(page);
  expect(await userMessages(served)).toEqual(["The other passage"]);
});

test("reopening a passage sends with its still-uploading picture", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  await compose(page, "#p7");
  const upload = await startUpload(page, page.locator(BOX));
  await page.keyboard.press("Escape");
  await compose(page, "#p1");
  await compose(page, "#p7");
  await expect(page.locator(".lf-compose-media-item")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(upload.send).toHaveAttribute("aria-busy", "true");
  expect(await userMessages(served)).toEqual([]);
  await sending(page, "the comment", () => upload.land());
  await expectAddedWithPicture(served, 0);
});

for (const act of ["escape", "press away", "remove"] as const) {
  test(`comment put away or changed cancels pending send (${act})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE);
    await openPage(page, served.url);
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
    const send = field.locator("xpath=..").locator(".lf-compose-submit");
    let landed: Promise<unknown> | undefined;
    await holdFetches(page, "/api/media", async (held) => {
      await pastePngFromClipboard(page, 40, 30);
      await held;
      await page.keyboard.press("Enter");
      await expect(send).toHaveAttribute("aria-busy", "true");
      if (act === "remove") {
        await page.getByRole("button", { name: "Remove image, 1 of 2" }).click();
      } else {
        await (act === "escape"
          ? page.keyboard.press("Escape")
          : page.locator("h1").click());
        await expect(field).toHaveCount(0);
        await pressKeys(page, "g", "i");
        await expect(field).toBeFocused();
      }
      await expect(send).not.toHaveAttribute("aria-busy", "true");
      landed = page.waitForResponse((r) => r.url().endsWith("/api/media"));
    });
    await landed;
    await expectCancelledDraft(page, served, []);
  });
}

for (const box of ["card", "panel"] as const) {
  test(`reply thread closed by press away cancels pending send (${box})`, async ({
    page,
    serve,
  }) => {
    const { served, field } = await openBox(page, serve, box);
    const thread = page.getByText("Check whether these jobs can share one visit.");
    await expect(thread).toBeVisible();
    const before = await userMessages(served);
    const upload = await startUpload(page, field);
    await page.keyboard.press("Enter");
    // At 390px the heading's center sits on the copy-link button; click its words.
    await page.locator("h1").click({ position: { x: 10, y: 10 } });
    await expect(thread).toBeHidden();
    await upload.land();
    await expectCancelledDraft(page, served, before);
  });
}

test("send pressed while two pasted pictures upload goes once with both", async ({
  page,
  serve,
}) => {
  const { served, field } = await openBox(page, serve, "comment");
  const before = await userMessages(served);
  const first = await startUpload(page, field);
  const caught = Promise.withResolvers<Route>();
  const second = await page.route("**/api/media", (r) => caught.resolve(r));
  await pastePngFromClipboard(page, 30, 40);
  await caught.promise;
  await expect(page.locator(".lf-compose-media-item")).toHaveCount(2);
  await page.keyboard.press("Enter");
  await expect(first.send).toHaveAttribute("aria-busy", "true");

  await first.land();
  await expect(page.locator(".lf-compose-media-item")).toHaveCount(2);
  await expect(first.send).toHaveAttribute("aria-busy", "true");

  await sending(page, "the message", async () => {
    const done = page.waitForResponse((r) => r.url().endsWith("/api/media"));
    await (await caught.promise).continue();
    await done;
  });
  await second.dispose();
  const added = (await userMessages(served)).slice(before.length);
  expect(added).toHaveLength(1);
  expect(added[0]!.split("![Attached image](/media/").length - 1).toBe(2);
  await consumeBrowserErrors(page, sendSideEffects);
});

test("an edit that restores a landed picture's draft still takes back the send", async ({
  page,
  serve,
}) => {
  const { served, field } = await openBox(page, serve, "comment");
  const first = await startUpload(page, field);
  await first.land();
  await expect(page.getByRole("button", { name: "Remove image" })).toHaveCount(1);
  await page.keyboard.type("x");
  await expect(field).toHaveJSProperty("value", `${WORDS}x`);

  const second = await startUpload(page, field, null);
  await page.keyboard.press("Enter");
  await expect(second.send).toHaveAttribute("aria-busy", "true");
  await page.keyboard.press("Backspace");
  await expect(field).toHaveJSProperty("value", WORDS);
  await expect(second.send).not.toHaveAttribute("aria-busy", "true");

  await second.land();
  await expect(page.locator(".lf-compose-media-item")).toHaveCount(2);
  await roundTrip(page);
  expect(await userMessages(served)).toEqual([]);
});
