/** Offline export journeys: authored audio/video range serving + offline blob
 *  playback, and playground offline interaction mode without a live server. */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import zlib from "node:zlib";
import type { Response } from "playwright/test";
import { readExample } from "../harness/examples.ts";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage, runLeaf } from "../harness/serve.ts";
import { exampleMediaDir, REPO_ROOT } from "../harness/session.ts";
import { openPage, sending, waitUntilReady } from "../harness/waits.ts";

test.use({ watchShifts: false });

const SCOPED_MEDIA_SOURCE = fs.readFileSync(
  path.join(REPO_ROOT, "tests", "fixtures", "widgets", "scoped-media-source.js"),
  "utf8",
);

const mediaBytes = (name: string): Buffer =>
  fs.readFileSync(path.join(exampleMediaDir(), name));

function exportBundle(exportedHtml: string): Record<string, unknown> {
  const match =
    /<script type="application\/gzip" data-lf-export>([^<]*)<\/script>/.exec(
      exportedHtml,
    );
  expect(match?.[1]).toBeTruthy();
  return JSON.parse(
    zlib.gunzipSync(Buffer.from(match![1]!, "base64")).toString("utf8"),
  ) as Record<string, unknown>;
}

test("authored video and audio play, seek, and export offline", async ({
  browser,
  isolatedSession: session,
  serve,
}) => {
  const content = leafPage(
    "Recorded media",
    `
      <h1>Recorded media</h1>
      <video id="video" controls playsinline width="320" height="180"
        aria-label="Test pattern" poster="/media/d7cf2b4e22c063dd.png"
        src="/media/2930ad3df7819c50.mp4"></video>
      <audio id="audio" controls aria-label="Test tone">
        <source src="/media/b5eb956d4548b3b0.mp3" type="audio/mpeg">
      </audio>
      <video id="repeated" controls preload="none" aria-label="Repeated recording"
        src="/media/2930ad3df7819c50.mp4?ignored=1#t=2"></video>
      <video id="from-api" controls preload="none" aria-label="API recording"></video>
    `,
    { head: '<script type="module" src="/page/media.js"></script>' },
  );

  const served = await serve(content, {
    files: {
      "page/media.js": SCOPED_MEDIA_SOURCE,
      "media/d7cf2b4e22c063dd.png": mediaBytes("d7cf2b4e22c063dd.png"),
      "media/2930ad3df7819c50.mp4": mediaBytes("2930ad3df7819c50.mp4"),
      "media/b5eb956d4548b3b0.mp3": mediaBytes("b5eb956d4548b3b0.mp3"),
    },
  });

  // Heard from the first load: Firefox plays a later load of the same recording from
  // its media cache, which asks the server nothing.
  const context = await browser.newContext();
  const mediaResponses: Response[] = [];
  context.on("response", (response) => {
    if (response.url().endsWith(".mp4") || response.url().endsWith(".mp3")) {
      mediaResponses.push(response);
    }
  });
  const page = await openPage(await context.newPage(), served.url);

  const exported = path.join(session.dir, "recordings.html");
  await runLeaf(
    ["page", "export", served.pageDir, "--out", exported, "--runtime"],
    session.env,
  );
  const exportedSource = JSON.stringify(
    exportBundle(fs.readFileSync(exported, "utf8")),
  );
  for (const filename of ["2930ad3df7819c50.mp4", "b5eb956d4548b3b0.mp3"]) {
    const encoded = fs
      .readFileSync(path.join(served.pageDir, "media", filename))
      .toString("base64");
    expect(exportedSource.split(encoded).length - 1).toBe(1);
  }

  for (const location of [served.url, pathToFileURL(exported).href]) {
    await page.goto(location, { waitUntil: "load" });
    await waitUntilReady(page);
    for (const selector of ["#video", "#audio"] as const) {
      const player = page.locator(selector);
      await page.waitForFunction(
        (sel: string) =>
          (document.querySelector(sel) as HTMLMediaElement | null) !== null &&
          (document.querySelector(sel) as HTMLMediaElement).readyState >= 2,
        selector,
      );
      const duration = await player.evaluate((el: HTMLMediaElement) => el.duration);
      expect(Math.abs(duration - 8)).toBeLessThanOrEqual(0.2);

      // Reach the browser's player controls through ordinary sequential focus.
      for (let i = 0; i < 20; i += 1) {
        await page.keyboard.press("Tab");
        if (await player.evaluate((el) => document.activeElement === el)) break;
      }
      expect(await player.evaluate((el) => document.activeElement === el)).toBe(true);

      await page.keyboard.press("Space");
      await page.waitForFunction(
        (sel: string) =>
          ((document.querySelector(sel) as HTMLMediaElement | null)?.currentTime ?? 0) >
          0,
        selector,
      );
      await page.keyboard.press("Space");
      expect(await player.evaluate((el: HTMLMediaElement) => el.paused)).toBe(true);

      await player.evaluate((el: HTMLMediaElement) => {
        el.pause();
        el.currentTime = 6;
      });
      await page.waitForFunction((sel: string) => {
        const el = document.querySelector(sel) as HTMLMediaElement | null;
        return el !== null && !el.seeking && Math.abs(el.currentTime - 6) < 0.1;
      }, selector);
      expect(await player.evaluate((el: HTMLMediaElement) => el.error)).toBeNull();
    }

    const touch = await browser.newPage({
      hasTouch: true,
      viewport: { width: 390, height: 844 },
    });
    try {
      await touch.goto(location, { waitUntil: "load" });
      await waitUntilReady(touch);
      for (const selector of ["#video", "#audio"] as const) {
        const player = touch.locator(selector);
        const bounds = await player.boundingBox();
        expect(bounds).not.toBeNull();
        // A finger plays each by its player's own play button.
        const spot = {
          x: 24,
          y: selector === "#video" ? bounds!.height - 48 : 27,
        };
        await player.tap({ position: spot });
        await touch.waitForFunction((sel: string) => {
          const el = document.querySelector(sel) as HTMLMediaElement | null;
          return el !== null && !el.paused;
        }, selector);
        await player.tap({ position: spot });
        expect(await player.evaluate((el: HTMLMediaElement) => el.paused)).toBe(true);
      }
    } finally {
      await touch.close();
    }
  }

  expect(mediaResponses.length).toBeGreaterThan(0);
  expect(mediaResponses.every((response) => response.status() === 206)).toBe(true);
  expect(
    mediaResponses.every((response) => response.headers()["accept-ranges"] === "bytes"),
  ).toBe(true);

  const videoUrl = await page.locator("#video").getAttribute("src");
  expect(videoUrl).toBeTruthy();
  expect(videoUrl!.startsWith("blob:")).toBe(true);
  expect(await page.locator("#repeated").getAttribute("src")).toBe(`${videoUrl}#t=2`);
  expect(await page.locator("#from-api").getAttribute("src")).toBe(videoUrl);
  const audioSrc = await page.locator("#audio source").getAttribute("src");
  expect(audioSrc?.startsWith("blob:")).toBe(true);
});

for (const stem of [
  "notification-playground",
  "release-query",
  "code-comparison",
] as const) {
  test(`playground examples keep their offline interaction mode (${stem})`, async ({
    browser,
    isolatedSession: session,
    serve,
  }) => {
    const { html, options } = readExample(
      stem === "release-query" ? "../tests/fixtures/pages/release-query" : stem,
    );
    const served = await serve(html, options);
    const live = await openPage(await browser.newPage(), served.url);
    const playground = live.locator("lf-playground");

    let submit;
    if (stem === "notification-playground") {
      await playground.getByRole("button", { name: "Needs attention" }).click();
      submit = playground.getByRole("button", { name: "Create notification" });
    } else if (stem === "release-query") {
      await live.locator('.query-row[data-filter-id="filter-2"] input').fill("80");
      submit = playground.getByRole("button", { name: "Build query" });
    } else {
      const width = playground.getByRole("slider", { name: "Width, px" });
      for (let i = 0; i < 5; i += 1) {
        await width.press("ArrowLeft");
      }
      await playground.getByRole("radio", { name: "B", exact: true }).click();
      submit = playground.getByRole("button", { name: "Apply treatment" });
    }
    await sending(live, `the ${stem} configuration`, () => submit.click());
    await live.close();

    const interactivePath = path.join(session.dir, `${stem}-interactive.html`);
    await runLeaf(
      ["page", "export", served.pageDir, "--out", interactivePath, "--runtime"],
      {
        ...session.env,
        LEAF_BROWSER_EXECUTABLE: path.join(session.dir, "missing-browser"),
      },
    );

    const offline = await browser.newPage({ viewport: { width: 900, height: 700 } });
    const external: string[] = [];
    const documentUrl = pathToFileURL(interactivePath).href;
    offline.on("request", (request) => {
      const url = request.url();
      if (url !== documentUrl && !url.startsWith("data:") && !url.startsWith("blob:")) {
        external.push(url);
      }
    });

    await offline.goto(documentUrl, { waitUntil: "load" });
    await expect(offline.locator("body")).toHaveAttribute("data-lf-presented", "1");
    await expect(offline.locator(".lf-floating-panel")).toBeHidden();
    await expect(offline.locator("[data-lf-playground-submit]")).toBeDisabled();
    await expect(offline.locator("[data-lf-playground-submit]")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    if (stem === "notification-playground") {
      const pressure = offline.getByRole("slider", {
        name: "Concurrent release events",
      });
      await pressure.press("Home");
      await pressure.press("ArrowRight");
      await expect(offline.locator(".notification-demo-card-banner")).toHaveCount(2);
    } else if (stem === "release-query") {
      await offline.getByRole("button", { name: "Add filter" }).click();
      await expect(offline.locator(".query-row")).toHaveCount(3);
    } else {
      const width = offline.getByRole("slider", { name: "Width, px" });
      await width.press("Home");
      for (let i = 0; i < 7; i += 1) {
        await width.press("ArrowRight");
      }
      await expect(offline.locator("lf-playground")).toHaveAttribute(
        "data-lf-playground-field-width",
        "420",
      );
    }
    expect(external).toEqual([]);
  });
}
