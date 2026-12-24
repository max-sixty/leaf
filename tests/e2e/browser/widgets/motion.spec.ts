/** Motion studies share an inspectable clock across authored views and release it
 *  when detached. Playback and seeking remain local presentation state. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  openPage,
  resized,
  roundTrip,
  scrollSettled,
  sending,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import {
  boxOf,
  elementDeclaration,
  exampleMediaDir,
  widgetFixture,
} from "./helpers.ts";

interface MotionWindow extends Window {
  detachedStudy?: Element;
  firstPlay?: Record<string, string | null>;
  __read?: Element;
}

const CLIP_NAME = "2930ad3df7819c50.mp4";
const DOT_SKETCH = widgetFixture("motion-dot-sketch.js");

const sketchFiles = (
  tag: string,
  moduleSource: string,
  extra?: Readonly<Record<string, string | Uint8Array>>,
) => ({
  "page/registry.json": JSON.stringify({ [tag]: elementDeclaration(tag) }),
  [`page/widgets/${tag}.js`]: moduleSource,
  ...extra,
});

const timeSlider = (scope: Page | Locator) =>
  scope.getByRole("slider", { name: "Time", exact: true });

async function consumeExactErrors(
  page: Page,
  expected: string,
  count: number,
): Promise<void> {
  let seen = 0;
  while (seen < count) seen += (await consumeBrowserErrors(page, expected)).length;
  expect(seen).toBe(count);
}

const FIRST_PAINT_PLAY = `
window.firstPlay = {};
(() => {
  const seen = () => {
    const studies = [...document.querySelectorAll('lf-motion[data-lf-rendered]')];
    if (studies.length < 2) return false;
    requestAnimationFrame(() => {
      for (const study of studies)
        window.firstPlay[study.id] =
          study.querySelector('.lf-motion-play')?.getAttribute('aria-disabled') ?? null;
    });
    return true;
  };
  const observer = new MutationObserver(() => { if (seen()) observer.disconnect(); });
  observer.observe(document, {
    childList: true, subtree: true, attributes: true, attributeFilter: ['data-lf-rendered'],
  });
})();`;

function revisedStudy(added: string = ""): string {
  const notes = Array.from(
    { length: 40 },
    (_, n) => `<p id="note-${n}">Note ${n} on the travel sketch.</p>`,
  ).join("");
  return leafPage(
    "Motion revision",
    `<h1>Motion revision</h1>
<lf-motion id="study" duration="1000" label="A travel sketch">
  <p>The sketch, introduced.</p>${added}
  <svg viewBox="0 0 300 80" role="img" aria-label="Travel"><circle cx="20" cy="40" r="10" /></svg>
  ${notes}
</lf-motion><div style="height: 1200px"></div>`,
  );
}

test("motion views seek together and play only while requested", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Motion comparison",
      `<h1>Motion comparison</h1>
<div id="holder" style="min-height: 400px">
  <lf-motion id="study" duration="1000" label="Two travel sketches">
    <lf-travel-sketch id="travel-sketch">
      <svg viewBox="0 0 300 80" role="img" aria-label="Forward travel"><circle id="forward" cx="20" cy="40" r="10" /></svg>
      <svg viewBox="0 0 300 80" role="img" aria-label="Return travel"><circle id="backward" cx="280" cy="40" r="10" /></svg>
    </lf-travel-sketch>
  </lf-motion>
</div>`,
    ),
    {
      packages: ["motion"],
      files: sketchFiles("lf-travel-sketch", widgetFixture("motion-travel-sketch.js")),
    },
  );
  await openPage(page, served.url);

  const play = page.locator(".lf-motion-play");
  const time = timeSlider(page);
  const forward = page.locator("#forward");
  const backward = page.locator("#backward");
  await expect(play).toHaveAccessibleName("Play");
  await expect(play).toHaveText("");
  await expect(page.locator(".lf-motion-controls button")).toHaveCount(1);

  await time.press("End");
  await expect(forward).toHaveAttribute("cx", "280");
  await expect(backward).toHaveAttribute("cx", "20");
  await time.press("ArrowLeft");
  await expect(time).toHaveValue("999");
  expect(Number(await forward.getAttribute("cx"))).toBeCloseTo(279.74, 2);
  expect(Number(await backward.getAttribute("cx"))).toBeCloseTo(20.26, 2);

  // Reloading restores time and speed without starting playback.
  const speed = page.getByRole("combobox", { name: "Speed" });
  await speed.selectOption("0.25");
  await page.reload();
  await waitUntilReady(page);
  await expect(time).toHaveValue("999");
  await expect(speed).toHaveValue("0.25");
  await expect(play).toHaveAccessibleName("Play");
  expect(Number(await forward.getAttribute("cx"))).toBeCloseTo(279.74, 2);
  expect(Number(await backward.getAttribute("cx"))).toBeCloseTo(20.26, 2);
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1);
  await page.clock.runFor(160);
  await expect(time).toHaveValue("999");

  await time.press("Home");
  await expect(forward).toHaveAttribute("cx", "20");
  await expect(backward).toHaveAttribute("cx", "280");

  await play.click();
  await expect(play).toHaveAccessibleName("Pause");
  await page.clock.runFor(160);
  let current = Number(await time.inputValue());
  expect(Math.abs(current - 40)).toBeLessThanOrEqual(4);
  // The slider steps by 1 ms (`step="1"`), while sketches draw at exact fractional time.
  const forwardCx = Number(await forward.getAttribute("cx"));
  const backwardCx = Number(await backward.getAttribute("cx"));
  expect(forwardCx + backwardCx).toBeCloseTo(300, 4);
  expect(Math.abs(forwardCx - (20 + (260 * current) / 1000))).toBeLessThanOrEqual(0.15);
  expect(Math.abs(backwardCx - (280 - (260 * current) / 1000))).toBeLessThanOrEqual(
    0.15,
  );
  await play.click();
  await page.clock.runFor(160);
  expect(Number(await time.inputValue())).toBe(current);

  await time.press("End");
  await play.click();
  await page.clock.runFor(160);
  expect(Math.abs(Number(await time.inputValue()) - 40)).toBeLessThanOrEqual(4);
  await play.click();
  current = Number(await time.inputValue());

  // Detaching stops the clock within a frame; reattaching keeps it paused where it stopped.
  await play.click();
  await page.evaluate(() => {
    const study = document.getElementById("study")!;
    (window as MotionWindow).detachedStudy = study;
    study.remove();
  });
  await page.clock.runFor(160);
  const stopped = await page.evaluate(() =>
    Number(
      (window as MotionWindow).detachedStudy!.querySelector<HTMLInputElement>(
        "input[type=range]",
      )!.value,
    ),
  );
  expect(Math.abs(stopped - current)).toBeLessThanOrEqual(4);
  await page.evaluate(() => {
    document.getElementById("holder")!.append((window as MotionWindow).detachedStudy!);
  });
  await page.clock.runFor(160);
  await expect(play).toHaveAccessibleName("Play");
  expect(Number(await time.inputValue())).toBe(stopped);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(play).toHaveAccessibleName("Show end");
  await play.click();
  await expect(time).toHaveValue("1000");
  await expect(forward).toHaveAttribute("cx", "280");
  await expect(backward).toHaveAttribute("cx", "20");
  await time.press("Home");
  await expect(forward).toHaveAttribute("cx", "20");
  await expect(backward).toHaveAttribute("cx", "280");
});

test("a motion failure shows beside the study and reaches the agent", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Motion failures",
      `<h1>Motion failures</h1>
<lf-motion id="sketch" duration="1000" label="A sketch that breaks past its start">
  <lf-breaking-sketch id="breaking">
    <figure id="sketch-study"><svg viewBox="0 0 300 80" role="img" aria-label="Travel">
      <circle id="dot" cx="20" cy="40" r="10" /></svg></figure>
  </lf-breaking-sketch>
</lf-motion>
<lf-motion id="recording" duration="1000" label="A recording that cannot play">
  <figure><video muted playsinline width="160" height="90" aria-label="Clip"></video></figure>
</lf-motion>`,
    ),
    {
      packages: ["motion"],
      files: sketchFiles(
        "lf-breaking-sketch",
        widgetFixture("motion-breaking-sketch.js"),
      ),
    },
  );
  await openPage(page, served.url);

  await page.evaluate(() => {
    HTMLMediaElement.prototype.play = () =>
      Promise.reject(new DOMException("no source to play", "NotSupportedError"));
  });
  const recording = page.locator("#recording");
  await recording.locator(".lf-motion-play").click();
  await expect(recording.locator(".lf-motion-clock")).toHaveText("Failed");
  await expect(recording.locator(".lf-motion-play")).toHaveAccessibleName("Play");
  await consumeExactErrors(page, "Playback failed: no source to play", 1);

  const sketch = page.locator("#sketch");
  await expect(sketch.locator(".lf-motion-play")).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
  const time = timeSlider(sketch);
  await time.press("End");
  const box = sketch.locator(".lf-error");
  await expect(box.locator(".lf-error-head")).toHaveText("<lf-motion> failed");
  await expect(box.locator(".lf-error-reason")).toHaveText("the frame broke");
  await time.press("ArrowLeft");
  await sketch.locator(".lf-motion-play").click();
  await expect(box).toHaveCount(1);
  await expect(sketch.locator(".lf-motion-controls")).toBeVisible();
  await expect(page.locator("#sketch-study #dot")).toBeVisible();
  await expect(sketch.locator(".lf-motion-play")).toHaveAccessibleName("Play");
  await consumeExactErrors(page, "the frame broke", 3);

  await time.press("Home");
  await expect(box).toHaveCount(0);
});

test("a long study's time stays on one line on a phone", async ({ browser, serve }) => {
  const served = await serve(
    leafPage(
      "Soak",
      '<h1>Soak</h1><div dir="rtl"><lf-motion id="soak" duration="98765432" label="A day of traffic"><p>Traffic</p></lf-motion></div>',
    ),
    { packages: ["motion"] },
  );
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await openPage(page, served.url);

  const time = timeSlider(page);
  await time.press("End");
  const clock = page.locator(".lf-motion-clock");
  await expect(clock).toHaveText("98765432 ms");
  const atEnd = await boxOf(clock);
  const slider = await boxOf(time);
  expect(atEnd.x + atEnd.width).toBeLessThanOrEqual(390);
  expect(slider.x + slider.width).toBeLessThanOrEqual(atEnd.x);
  expect(
    await clock.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getClientRects().length;
    }),
  ).toBe(1);
});

test("Play arrives available only where there is something to play", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Play availability",
      `<h1>Play availability</h1>
<lf-motion id="recording" duration="1000" label="A recording">
  <figure><video muted playsinline width="160" height="90" aria-label="Clip"></video></figure>
</lf-motion>
<lf-motion id="sketch" duration="1000" label="A sketch nothing draws">
  <figure><svg viewBox="0 0 300 80" role="img" aria-label="Travel"></svg></figure>
</lf-motion>`,
    ),
    { packages: ["motion"] },
  );
  const context = await browser.newContext();
  await context.addInitScript(FIRST_PAINT_PLAY);
  const page = await context.newPage();
  await openPage(page, served.url);

  await page.waitForFunction(
    () => Object.keys((window as MotionWindow).firstPlay ?? {}).length === 2,
  );
  expect(await page.evaluate(() => (window as MotionWindow).firstPlay)).toEqual({
    recording: null,
    sketch: "true",
  });
  const recording = page.locator("#recording .lf-motion-play");
  const sketch = page.locator("#sketch .lf-motion-play");
  await expect(recording).not.toHaveAttribute("aria-disabled", "true");
  await expect(sketch).toHaveAttribute("aria-disabled", "true");
  await sketch.click({ force: true });
  await expect(sketch).toHaveAccessibleName("Play");
});

test("playing a study in a form leaves the form's answer alone", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Timing",
      `<h1>Timing</h1>
<lf-playground id="timing" label="Which timing?"><form>
  <lf-motion id="study" duration="1000" label="Two timings">
    <label>Crisp <input type="radio" name="timing" value="crisp"></label>
    <label>Calm <input type="radio" name="timing" value="calm" checked></label>
  </lf-motion>
  <button>Use it</button> <button type="reset">Reset</button>
</form></lf-playground>`,
    ),
    { packages: ["motion", "playground"] },
  );
  await openPage(page, served.url);

  const time = timeSlider(page);
  await time.press("End");
  await page.getByLabel("Crisp").check();
  await sending(page, "the answer", () =>
    page.getByRole("button", { name: "Use it" }).click(),
  );
  const action = (await served.readEvents()).filter((e) => e.kind === "action").at(-1);
  expect((action?.["detail"] as Record<string, unknown>)["values"]).toEqual({
    timing: "crisp",
  });

  await time.press("ArrowLeft");
  await page.getByRole("combobox", { name: "Speed" }).selectOption("0.5");
  await roundTrip(page);
  await expect(page.getByRole("button", { name: "Use it" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await page.getByRole("button", { name: "Reset" }).click();
  await expect(page.getByLabel("Calm")).toBeChecked();
  await expect(time).toHaveValue("999");
  await page
    .getByRole("button", { name: "Undo" })
    .and(page.locator("[type=reset]"))
    .click();
  await expect(page.getByLabel("Crisp")).toBeChecked();
});

test(
  "a revision inside a study keeps the paragraph read where it stood",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(revisedStudy(), { packages: ["motion"] });
    await openPage(page, served.baseUrl);
    await resized(page, 900, 600);

    const read = page.locator("#note-20");
    await read.evaluate((el) => {
      (window as MotionWindow).__read = el;
      scrollBy({ top: el.getBoundingClientRect().top - 300, behavior: "instant" });
    });
    await scrollSettled(page);
    const before = await read.evaluate((el) => el.getBoundingClientRect().top);
    expect(
      await page
        .locator("#study p")
        .first()
        .evaluate((el) => el.getBoundingClientRect().bottom),
    ).toBeLessThan(0);

    const added = Array.from(
      { length: 5 },
      (_, n) => `<p>Context ${n} the revision adds.</p>`,
    ).join("");
    await served.publish(2, revisedStudy(added), "add context to the study");
    await waitForRevision(page, 2);
    await expect(page.locator("#study p", { hasText: "Context 4" })).toHaveCount(1);
    expect(
      await page.evaluate(
        () => (window as MotionWindow).__read === document.getElementById("note-20"),
      ),
    ).toBe(true);
    expect(
      Math.abs((await read.evaluate((el) => el.getBoundingClientRect().top)) - before),
    ).toBeLessThanOrEqual(1);
    await expect(page.locator("#study .lf-motion-controls")).toHaveCount(1);
  },
);

test("recordings a revision adds join the study's clock", async ({ page, serve }) => {
  const study = (added: string = "") =>
    leafPage(
      "Recording revision",
      `<h1>Recording revision</h1><lf-motion id="study" duration="8000" label="Two recordings"><p>The recordings follow.</p>${added}</lf-motion>`,
    );
  const served = await serve(study(), { packages: ["motion"] });
  await openPage(page, served.baseUrl);

  const play = page.locator("#study .lf-motion-play");
  await expect(play).toHaveAttribute("aria-disabled", "true");
  await timeSlider(page).evaluate((el) => {
    const input = el as HTMLInputElement;
    input.value = "2000";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

  const mediaDir = path.join(served.pageDir, "media");
  fs.mkdirSync(mediaDir, { recursive: true });
  fs.copyFileSync(
    path.join(exampleMediaDir(), CLIP_NAME),
    path.join(mediaDir, CLIP_NAME),
  );
  const recordings = ["Current", "Candidate"]
    .map(
      (label) =>
        `<video muted playsinline width="320" height="180" aria-label="${label}" src="/media/${CLIP_NAME}"></video>`,
    )
    .join("");
  await served.publish(2, study(recordings), "add the recordings");
  await waitForRevision(page, 2);
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll<HTMLVideoElement>("#study video")]
        .map((v) => v.currentTime)
        .join() === "2,2",
  );
  await expect(play).not.toHaveAttribute("aria-disabled", "true");
});

test("a nested study keeps its recordings to its own clock", async ({
  page,
  serve,
}) => {
  const recording = (label: string) =>
    `<video muted playsinline width="320" height="180" aria-label="${label}" src="/media/${CLIP_NAME}"></video>`;
  const served = await serve(
    leafPage(
      "Nested studies",
      `<h1>Nested studies</h1>
<lf-motion id="outer" duration="8000" label="The outer study">${recording("Outer")}
  <lf-motion id="inner" duration="8000" label="The nested study">${recording("Inner")}</lf-motion>
</lf-motion>`,
    ),
    {
      packages: ["motion"],
      files: {
        [`media/${CLIP_NAME}`]: fs.readFileSync(
          path.join(exampleMediaDir(), CLIP_NAME),
        ),
      },
    },
  );
  await openPage(page, served.baseUrl);

  await page.waitForFunction(() =>
    [...document.querySelectorAll<HTMLVideoElement>("video")].every(
      (v) => v.readyState >= 1,
    ),
  );
  await timeSlider(page.locator("#outer > .lf-motion-controls")).evaluate((el) => {
    const input = el as HTMLInputElement;
    input.value = "2000";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const readTimes = () =>
    page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll<HTMLVideoElement>("video")].map((v) => [
          v.getAttribute("aria-label") ?? "",
          v.currentTime,
        ]),
      ),
    );
  await expect.poll(async () => (await readTimes())["Outer"]).toBe(2);
  expect((await readTimes())["Inner"]).toBe(0);
});

test("scrolling over motion previews keeps playback running", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Motion scroll",
      `<h1>Motion scroll</h1>
<lf-motion id="study" duration="1000" label="Scrollable travel sketch">
  <lf-dot-sketch id="dot-sketch">
    <div id="preview-box" style="height: 900px; padding: 12px">
      <button type="button" id="preview-action">Inspect frame</button>
      <svg viewBox="0 0 300 80" role="img" aria-label="Travel"><circle id="dot" cx="20" cy="40" r="10" /></svg>
    </div>
  </lf-dot-sketch>
</lf-motion><div style="height: 1200px"></div>`,
    ),
    { packages: ["motion"], files: sketchFiles("lf-dot-sketch", DOT_SKETCH) },
  );
  await openPage(page, served.url);
  await resized(page, 900, 600);

  const play = page.locator("#study .lf-motion-play");
  const time = timeSlider(page);
  const preview = page.locator("#preview-box");
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1);
  await play.click();
  await expect(play).toHaveAccessibleName("Pause");

  await preview.hover();
  await page.mouse.wheel(0, 200);
  await page.clock.runFor(120);
  await expect(play).toHaveAccessibleName("Pause");
  expect(Number(await time.inputValue())).toBeGreaterThan(80);

  await preview.evaluate((el) => {
    el.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }),
    );
    el.dispatchEvent(
      new PointerEvent("pointercancel", { bubbles: true, pointerType: "touch" }),
    );
  });
  await page.clock.runFor(80);
  await expect(play).toHaveAccessibleName("Pause");

  await page.locator("#preview-action").evaluate((el) => {
    el.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }),
    );
    (el as HTMLElement).click();
  });
  await expect(play).toHaveAccessibleName("Play");

  await play.click();
  await expect(play).toHaveAccessibleName("Pause");
  await page.locator("#preview-action").click();
  await expect(play).toHaveAccessibleName("Play");
});

test("motion infers video duration and drives declared sketch", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Inferred motion",
      `<h1>Inferred motion</h1>
<lf-motion id="inferred" label="Inferred clip">
  <figure><video muted playsinline width="320" height="180" aria-label="Clip" src="/media/${CLIP_NAME}"></video></figure>
</lf-motion>
<lf-motion id="explicit" duration="500" label="Explicit clip">
  <figure><video muted playsinline width="320" height="180" aria-label="Clip" src="/media/${CLIP_NAME}"></video></figure>
</lf-motion>
<lf-motion id="sketch" duration="1000" label="Declared sketch">
  <lf-dot-sketch id="dot-sketch">
    <svg viewBox="0 0 300 80" role="img" aria-label="Travel"><circle id="dot" cx="0" cy="40" r="10" /></svg>
  </lf-dot-sketch>
</lf-motion>`,
    ),
    {
      packages: ["motion"],
      files: sketchFiles("lf-dot-sketch", DOT_SKETCH, {
        [`media/${CLIP_NAME}`]: fs.readFileSync(
          path.join(exampleMediaDir(), CLIP_NAME),
        ),
      }),
    },
  );
  await openPage(page, served.url);

  const videoMs = await page.locator("#inferred video").evaluate(
    (v: HTMLVideoElement) =>
      new Promise<number>((resolve) => {
        const read = () => resolve(Math.round(v.duration * 1000));
        if (Number.isFinite(v.duration) && v.duration > 0) read();
        else v.addEventListener("loadedmetadata", read, { once: true });
      }),
  );
  expect(videoMs).toBeGreaterThan(500);
  await expect(timeSlider(page.locator("#inferred"))).toHaveAttribute(
    "max",
    String(videoMs),
  );
  await expect(timeSlider(page.locator("#explicit"))).toHaveAttribute("max", "500");

  await expect(page.locator("#dot")).toHaveAttribute("cx", "20");
  await timeSlider(page.locator("#sketch")).press("End");
  await expect(page.locator("#dot")).toHaveAttribute("cx", "280");
});

test("enlarge opens the recording where only a video can fill the screen", async ({
  page,
  serve,
}) => {
  const examplesDir = path.join(REPO_ROOT, "examples");
  const html = fs.readFileSync(
    path.join(examplesDir, "motion-playground.html"),
    "utf8",
  );
  const packages = JSON.parse(
    fs.readFileSync(path.join(examplesDir, "motion-playground.layer.json"), "utf8"),
  ) as string[];
  const mediaDir = exampleMediaDir();
  const files: Record<string, Uint8Array> = {};
  for (const match of html.matchAll(/\/media\/([\w.-]+)/g)) {
    const name = match[1]!;
    files[`media/${name}`] = fs.readFileSync(path.join(mediaDir, name));
  }
  const served = await serve(html, {
    packages,
    reading: packages.includes("reading"),
    files,
  });

  await page.addInitScript(() => {
    delete (Element.prototype as { requestFullscreen?: unknown }).requestFullscreen;
    (
      HTMLVideoElement.prototype as HTMLVideoElement & {
        webkitEnterFullscreen?: () => void;
      }
    ).webkitEnterFullscreen = function () {
      document.body.dataset["enlarged"] = this.getAttribute("aria-label") ?? "";
    };
  });
  await openPage(page, served.url);
  await page.getByRole("button", { name: "Enlarge crisp recording" }).click();
  await expect(page.locator("body")).toHaveAttribute(
    "data-enlarged",
    "Crisp panel animation",
  );
});
