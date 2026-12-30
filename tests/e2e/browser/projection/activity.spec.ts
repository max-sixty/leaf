/** The activity feed: how it holds arrivals until the reader reveals them,
 *  tracks live document targets, and prints its complete history. */
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  holdRoutes,
  openPage,
  roundTrip,
  told,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";

test.use({ watchShifts: false });

interface DetachedFeedWindow extends Window {
  detachedFeed?: HTMLElement | null;
  activityFrames?: { readonly line: number; readonly open: string | null }[];
  activityTargetFrames?: {
    readonly href: string | null;
    readonly label: string | null;
    readonly parsed: boolean;
  }[];
}

test("activity prints complete history even when closed or held", async ({
  browserName,
  page,
  serve,
}) => {
  // This follows Chromium's printing, which passes the live document through print media
  // and back. Firefox prints a static copy of the document, and the print emulation that
  // stands in for it drops the live page's focus as it starts.
  test.skip(
    browserName !== "chromium",
    "Firefox print emulation drops live document focus",
  );

  const served = await serve(
    leafPage(
      "History",
      '<h1>History</h1><lf-activity id="feed"></lf-activity>',
      // Keep the outer boxes fixed so only the feed changes size at each media
      // transition; a shallower resize masks observer re-registration.
      {
        head: "<style>body { block-size: 900px !important; padding: 0 !important; }</style>",
      },
    ),
  );
  await openPage(page, served.url);

  const control = page.locator("#feed .lf-activity-toggle");
  const news = page.locator("#feed .lf-activity-news");
  await expect(control).toHaveAttribute("aria-expanded", "false");

  // A feed reconnected after the media changed reads its current print mode.
  await page.evaluate(() => {
    const win = window as DetachedFeedWindow;
    win.detachedFeed = document.getElementById("feed");
    win.detachedFeed?.remove();
  });
  await page.emulateMedia({ media: "print" });
  await page.evaluate(() => {
    const feed = (window as DetachedFeedWindow).detachedFeed;
    if (!feed) throw new Error("missing detachedFeed");
    document.querySelector("main")?.append(feed);
  });
  await expect(page.locator("#feed .lf-activity-row")).toHaveCount(1);
  await expect(page.locator("#feed .lf-activity-row")).toBeVisible();
  await expect(control).toBeHidden();

  await page.emulateMedia({ media: "screen" });
  await expect(control).toBeVisible();
  await expect(control).toHaveAttribute("aria-expanded", "false");

  await control.click();
  const comment = await served.postEvent({
    revision: 1,
    kind: "comment",
    text: "A held record for paper.",
  });
  await told(page);
  await expect(news).toHaveText("Show 1 new");
  await expect(page.locator("#feed .lf-activity-row")).toHaveCount(1);

  await page.emulateMedia({ media: "print" });
  await expect(page.locator("#feed .lf-activity-row")).toHaveCount(2);
  await expect(page.locator("#feed .lf-activity-row").first()).toContainText(
    "A held record for paper.",
  );

  await page.emulateMedia({ media: "screen" });
  await expect(news).toHaveText("Show 1 new");
  await expect(page.locator("#feed .lf-activity-row")).toHaveCount(1);

  await news.click();
  const resolution = await served.postEvent({
    kind: "resolve",
    thread: comment.id,
  });
  await told(page);
  await news.click();

  const target = page.locator("#feed .lf-activity-row").first().locator("button");
  await control.press("Tab");
  await expect(target).toBeFocused();

  await served.postEvent({
    kind: "undo",
    undoes: resolution.id,
  });
  await told(page);
  await expect(news).toHaveText("Refresh");

  await page.emulateMedia({ media: "print" });
  await expect(page.locator("#feed .lf-activity-row").first()).toHaveAttribute(
    "data-lf-withdrawn",
    "",
  );

  await page.emulateMedia({ media: "screen" });
  await expect(news).toHaveText("Refresh");
  await expect(target).toBeFocused();
});

test("activity holds arrivals until the reader reveals them", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "History",
    '<h1>History</h1><section id="recent"><h2>Recent</h2>' +
      '<lf-activity id="feed"></lf-activity></section><section id="policy">' +
      '<h2>Policy</h2><p id="reading">Keep this visible line where it stands.</p></section>',
  );
  const served = await serve(html);
  await openPage(page, served.baseUrl);
  const control = page.locator("#feed .lf-activity-toggle");
  const news = page.locator("#feed .lf-activity-news");
  const line = page.locator("#reading");
  await expect(control).toHaveText("Activity");
  await expect(news).toHaveCount(0);
  const closed = (await control.boundingBox())!;
  const expectLineSteady = async (baselineY: number) => {
    const current = (await line.boundingBox())!;
    expect(Math.abs(current.y - baselineY)).toBeLessThanOrEqual(0.5);
  };

  let beforeY = (await line.boundingBox())!.y;
  const first = await served.postEvent({
    revision: 1,
    kind: "comment",
    author: "user",
    anchor: { element: "policy" },
    text: "First incoming update",
  });
  await told(page);
  await expect(news).toHaveText("Show 1 new");
  expect(await control.boundingBox()).toEqual(closed);
  await expect(page.locator("#feed .lf-activity-row")).toHaveCount(1);
  await expectLineSteady(beforeY);
  await expect(page.locator(".lf-margin-marker")).toBeVisible();

  // Pressing what announces the arrival opens the feed onto it, and hands focus to the
  // fold as the press goes.
  await control.focus();
  await page.keyboard.press("Tab");
  await expect(news).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#feed .lf-activity-row")).toHaveCount(2);
  await expect(control).toHaveAttribute("aria-expanded", "true");
  await expect(control).toHaveText("Activity");
  await expect(news).toHaveCount(0);
  await expect(control).toBeFocused();

  const focusedRow = page
    .locator("#feed .lf-activity-row")
    .first()
    .locator(".lf-activity-target");
  await page.keyboard.press("Tab");
  await expect(focusedRow).toBeFocused();
  beforeY = (await line.boundingBox())!.y;
  const trigger = (await control.boundingBox())!;

  await served.appendEvent({
    revision: 1,
    kind: "reply",
    author: "agent",
    parent: first.id,
    text: "A second arrival with enough words to visibly grow the feed.",
  });
  await told(page);
  await expect(news).toHaveText("Show 1 new");
  await expect(page.locator("#feed .lf-activity-row")).toHaveCount(2);
  await expectLineSteady(beforeY);
  expect(await control.boundingBox()).toEqual(trigger);
  await expect(focusedRow).toBeFocused();

  await page.keyboard.press("Shift+Tab");
  await expect(news).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.locator("#feed .lf-activity-row")).toHaveCount(3);
  await expect(page.locator("#feed .lf-activity-row").first()).toContainText(
    "A second arrival",
  );
  expect(await control.boundingBox()).toEqual(trigger);
  await expect(control).toBeFocused();

  // An existing row changing shape is news too, even with no newly added row.
  const resolution = await served.postEvent({
    kind: "resolve",
    author: "user",
    thread: first.id,
  });
  await told(page);
  await news.click();
  beforeY = (await line.boundingBox())!.y;
  await served.postEvent({
    kind: "undo",
    author: "user",
    undoes: resolution.id,
  });
  await told(page);
  await expect(news).toHaveText("Refresh");
  await expectLineSteady(beforeY);
  await news.click();
  await expect(
    page.locator("#feed .lf-activity-row", { hasText: "Me resolved" }),
  ).toHaveAttribute("data-lf-withdrawn", "");
  expect(await control.boundingBox()).toEqual(trigger);

  const beforeRevisionY = (await line.boundingBox())!.y;
  await served.publish(
    2,
    html.replace("Keep this visible", "Still keep this visible"),
    "Revise the policy",
  );
  await waitForRevision(page, 2);
  await expect(control).toHaveAttribute("aria-expanded", "true");
  await expect(news).toHaveText("Show 1 new");
  await expectLineSteady(beforeRevisionY);

  // Changing executable inputs replaces the document rather than patching it.
  await page.addInitScript(() => {
    const win = window as DetachedFeedWindow;
    win.activityFrames = [];
    let remaining = 180;
    function readFrame() {
      const reading = document.getElementById("reading");
      const toggle = document.querySelector("#feed .lf-activity-toggle");
      if (reading && toggle) {
        win.activityFrames!.push({
          line: reading.getBoundingClientRect().y,
          open: toggle.getAttribute("aria-expanded"),
        });
      }
      if (--remaining) requestAnimationFrame(readFrame);
    }
    requestAnimationFrame(readFrame);
  });
  const beforeReplacementY = (await line.boundingBox())!.y;
  const originalDocument = await page.evaluate(() => performance.timeOrigin);
  await expect(control).toBeFocused();
  const fresh = html
    .replace("Keep this visible", "Still keep this visible")
    .replace("</head>", '<script type="module">void 0;</script></head>');
  await served.publish(3, fresh, "Replace executable inputs");
  await waitForRevision(page, 3);
  await waitUntilReady(page);
  await expect(control).toHaveAttribute("aria-expanded", "true");
  expect(await page.evaluate(() => performance.timeOrigin)).not.toBe(originalDocument);
  await expectLineSteady(beforeReplacementY);
  await expect(control).toBeFocused();
  const frames = await page.evaluate(
    () => (window as DetachedFeedWindow).activityFrames ?? [],
  );
  expect(frames.length).toBeGreaterThan(0);
  for (const frame of frames) {
    expect(frame.open).toBe("true");
    expect(Math.abs(frame.line - beforeReplacementY)).toBeLessThanOrEqual(0.5);
  }

  // Generated row targets use the same keyed handoff as the toggle.
  const target = page
    .locator("#feed .lf-activity-row button.lf-activity-target")
    .first();
  await news.press("Tab");
  await expect(target).toBeFocused();
  await served.publish(4, fresh.replace("void 0", "void 1"), "Replace again");
  await waitForRevision(page, 4);
  await waitUntilReady(page);
  await expect(target).toBeFocused();
  await expectLineSteady(beforeReplacementY);
});

for (const fresh of [false, true]) {
  test(`activity held targets follow the current document (${fresh ? "fresh" : "patched"})`, async ({
    page,
    serve,
  }) => {
    const source = (destination: string, executable: string = "") =>
      leafPage(
        "Route",
        `<h1>Route history</h1><lf-activity id="feed"></lf-activity>${destination}`,
      ).replace("</head>", `${executable}</head>`);

    const route =
      '<lf-group id="route-ask" label="Which route?"><h2 id="route-ask-h">Which route?</h2>' +
      '<lf-options id="route">' +
      '<lf-option id="route-fast">Fast path</lf-option>' +
      '<lf-option id="route-slow">Slow path</lf-option>' +
      "</lf-options></lf-group>";
    const served = await serve(source(route));
    await openPage(page, served.baseUrl);
    await page.locator("#route-fast .lf-pick").click();
    await roundTrip(page);
    await page.locator("#feed .lf-activity-toggle").click();

    const row = page.locator("#feed .lf-activity-row", { hasText: "chose" });
    const target = row.locator(".lf-activity-target");
    await expect(target).toHaveAttribute("href", "#route");
    await page.keyboard.press("Tab");
    await expect(target).toBeFocused();
    const before = (await row.boundingBox())!;
    const what = (await row.locator(".lf-activity-what").textContent()) ?? "";
    const label = (await target.textContent()) ?? "";
    const fragment = await page.evaluate(() => location.hash);

    if (fresh) {
      await page.addInitScript(() => {
        const win = window as DetachedFeedWindow;
        win.activityTargetFrames = [];
        function readTarget() {
          const link = document.querySelector("#feed a.lf-activity-target");
          if (link) {
            win.activityTargetFrames!.push({
              href: link.getAttribute("href"),
              label: link.textContent,
              parsed: document.readyState !== "loading",
            });
          }
          requestAnimationFrame(readTarget);
        }
        requestAnimationFrame(readTarget);
      });
    }

    await served.publish(
      2,
      source("", fresh ? '<script type="module">void 0;</script>' : ""),
      "Remove the route",
    );
    await waitForRevision(page, 2);
    await waitUntilReady(page);
    await expect(row.locator(".lf-activity-what")).toHaveText(what);
    await expect(target).toHaveText(label);
    await expect(target).not.toHaveAttribute("href", "#route");
    await expect(row.getByRole("link")).toHaveCount(0);
    await expect(target).toBeFocused();
    expect(await row.boundingBox()).toEqual(before);
    await target.press("Enter");
    expect(await page.evaluate(() => location.hash)).toBe(fragment);
    await target.click();
    expect(await page.evaluate(() => location.hash)).toBe(fragment);
    if (fresh) {
      const frames = await page.evaluate(
        () => (window as DetachedFeedWindow).activityTargetFrames ?? [],
      );
      expect(frames.length).toBeGreaterThan(0);
      for (const frame of frames) {
        expect(frame.href).toBeNull();
        expect(frame.label).toBe(label);
      }
    }

    // A destination returning is current capability too; held labels stay historical.
    const restored = '<section id="route"><h2>A different route heading</h2></section>';
    const restoredExecutable = fresh ? '<script type="module">void 1;</script>' : "";
    if (fresh) {
      await holdRoutes(page, "**/leaf.js", async (held) => {
        await served.publish(
          3,
          source(restored, restoredExecutable),
          "Restore a destination",
        );
        await held;
        await page.waitForFunction(
          () =>
            document.readyState === "interactive" &&
            (
              document.querySelector("template#lf-source") as HTMLTemplateElement | null
            )?.content.getElementById("route") !== null,
        );
        expect(await page.locator("body").getAttribute("data-lf-presented")).toBeNull();
      });
    } else {
      await served.publish(
        3,
        source(restored, restoredExecutable),
        "Restore a destination",
      );
    }
    await waitForRevision(page, 3);
    await expect(target).toHaveAttribute("href", "#route");
    await expect(row.locator(".lf-activity-what")).toHaveText(what);
    await expect(target).toHaveText(label);
    await expect(target).toBeFocused();
    expect(await row.boundingBox()).toEqual(before);
    if (fresh) {
      const frames = await page.evaluate(() =>
        ((window as DetachedFeedWindow).activityTargetFrames ?? []).filter(
          (frame) => frame.parsed,
        ),
      );
      expect(frames.length).toBeGreaterThan(0);
      for (const frame of frames) {
        expect(frame.href).toBe("#route");
        expect(frame.label).toBe(label);
      }
    }
    await target.press("Enter");
    await expect(page).toHaveURL(/#route$/);
    await expect(page.locator("#route")).toBeInViewport();
  });
}
