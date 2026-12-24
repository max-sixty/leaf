/** A drawing in a thread that is shorter beside a scrollbar comes to rest, in a margin
 *  card and in the panel. */
import type { Frame } from "playwright/test";
import { openPanelThread, postUserEvent } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, runLeaf } from "../../harness/serve.ts";
import { LINUX_FONTCONFIG } from "../../harness/session.ts";
import { openPage, rendered, resized } from "../../harness/waits.ts";

function linuxLaunchEnv(): Record<string, string> | undefined {
  if (process.platform !== "linux") return undefined;
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  env["FONTCONFIG_FILE"] = LINUX_FONTCONFIG;
  return env;
}

const launchEnv = linuxLaunchEnv();

// Classic scrollbars require Chromium without `--hide-scrollbars` and `::-webkit-scrollbar`.
test.skip(
  ({ browserName }) => browserName !== "chromium",
  "classic scrollbar gutter requires Chromium without --hide-scrollbars and ::-webkit-scrollbar",
);

// The test sizes the scroller itself, which moves what stands in it.
test.use({
  watchShifts: false,
  launchOptions: {
    ignoreDefaultArgs: ["--hide-scrollbars"],
    ...(launchEnv ? { env: launchEnv } : {}),
  },
});

// Classic scrollbars take width on Linux/Windows and on macOS with a mouse; styling
// `::-webkit-scrollbar` forces a classic bar on every host under Chromium without
// `--hide-scrollbars`.
const THREAD_BARS_TAKE_ROOM = `(() => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(\`
    .lf-margin-thread .lf-thread-transcript:not(a),
    .lf-fp-view:not(a) {
      scrollbar-width: auto;
      scrollbar-color: auto;
    }
    .lf-margin-thread .lf-thread-transcript::-webkit-scrollbar,
    .lf-fp-view::-webkit-scrollbar { width: 11px; }\`);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
})()`;

const DRAWINGS = [
  {
    name: "diagram",
    markup: `<lf-diagram id="drawn">
<pre>
flowchart TD
  a[Read every page] --&gt; b[Compare it with the last]
  a --&gt; c[Say which pages differ]
</pre>
</lf-diagram>`,
  },
  {
    name: "sample",
    markup: `<lf-sample id="drawn" label="a picture"><template id="picture" data-sample>
  <h1>Picture</h1>
  <svg viewBox="0 0 2 1" style="display: block; width: 100%; height: auto">
    <rect width="2" height="1" fill="tan"></rect></svg>
</template></lf-sample>`,
  },
  {
    name: "picture",
    markup: `<img id="drawn" alt="A tan field" width="2000" height="1000"
  src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 2 1'%3E%3C/svg%3E">`,
  },
] as const;

const PLACES = ["card", "panel"] as const;

for (const drawing of DRAWINGS) {
  for (const place of PLACES) {
    test(`a ${drawing.name} a scrollbar would shorten comes to rest (${place})`, async ({
      isolatedSession,
      page,
      serve,
    }) => {
      const served = await serve(
        leafPage("Room", '<h1>Room</h1><p id="work">The work.</p>'),
      );
      const root = await postUserEvent(served.baseUrl, {
        kind: "comment",
        revision: 1,
        text: "Draw it.",
        anchor: { element: "work" },
      });
      await runLeaf(
        [
          "thread",
          "reply",
          served.pageDir,
          root.id,
          "--text",
          `Here.\n\n${drawing.markup}`,
        ],
        isolatedSession.env,
      );

      await page.addInitScript(THREAD_BARS_TAKE_ROOM);
      await openPage(page, served.url);
      await resized(page, 1440, 900);

      let thread;
      if (place === "card") {
        await page.locator('[data-lf-margin-for="work"] .lf-margin-marker').click();
        thread = page.locator(".lf-margin-preview .lf-thread-transcript");
      } else {
        await openPanelThread(page, root.id);
        thread = page.locator('.lf-fp-view[data-lf-route="thread"]');
      }

      const iframe = thread.locator("lf-sample iframe");
      await expect(
        thread.locator("lf-diagram svg, lf-sample iframe, img#drawn"),
      ).toBeVisible();
      if ((await iframe.count()) > 0) {
        await expect(iframe).toHaveAttribute("style", /height/);
      }

      let width = "auto";
      const heightIn = async (style: string): Promise<number> => {
        await thread.evaluate((box: HTMLElement, css: string) => {
          box.style.cssText = css;
        }, `box-sizing: border-box; max-height: none; width: ${width}; ${style}`);
        await rendered(page);
        if ((await iframe.count()) > 0) {
          // In Chromium a frame scrolled out of view hears of no change to its width.
          await iframe.scrollIntoViewIfNeeded();
          const handle = await iframe.elementHandle();
          let frame: Frame | null = null;
          try {
            frame = await handle.contentFrame();
          } finally {
            await handle.dispose();
          }
          if (!frame) throw new Error("sample iframe has no contentFrame");
          const clientWidth = await iframe.evaluate((el) => el.clientWidth);
          await frame.waitForFunction(
            (expected: number) => innerWidth === expected,
            clientWidth,
          );
          while (true) {
            const bodyHeight = await frame.evaluate(() =>
              Math.ceil(document.body.getBoundingClientRect().height),
            );
            const frameHeight = await iframe.evaluate(
              (el) => getComputedStyle(el).height,
            );
            if (frameHeight === `${bodyHeight}px`) break;
            await rendered(page);
          }
        }
        return thread.evaluate((box) => box.scrollHeight);
      };

      const bare = "height: 200px; scrollbar-gutter: auto; overflow-y:";
      await heightIn(`${bare} hidden`);
      width = await thread.evaluate((box: HTMLElement) => {
        const host = box.querySelector<HTMLElement>("#drawn");
        if (!host) throw new Error("missing #drawn");
        const inner = host.querySelector(".pele, iframe") ?? host;
        const rect = inner.getBoundingClientRect();
        return `${box.offsetWidth - host.clientWidth + rect.width + 5}px`;
      });
      const alone = await heightIn(`${bare} hidden`);
      const beside = await heightIn(`${bare} scroll`);
      expect(beside).toBeGreaterThan(200);
      expect(beside).toBeLessThan(alone - 1);
      const between = Math.floor((alone + beside) / 2);
      expect(await heightIn(`height: ${between}px`)).toBe(between);
    });
  }
}
