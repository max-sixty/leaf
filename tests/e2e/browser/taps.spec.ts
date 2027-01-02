/** A finger's tap on things that aren't buttons, whose click an iPhone may hold back or
 *  drop. */
import { openPanelThread } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { interactionLogged } from "../harness/interaction-log.ts";
import { leafPage, postUserEvent, runLeaf } from "../harness/serve.ts";
import {
  allowClipboard,
  copiedText,
  openTouchPage,
  rendered,
} from "../harness/waits.ts";
import { openShots, shotOf, shotPage } from "./shot-and-commands/helpers.ts";

test.skip(
  ({ browserName }) => browserName === "firefox",
  "Playwright's Firefox emulates no phone",
);

// Notes each timer of 400 ms or less that begins while the page hears a finger land or the
// mouse move that follows its lift. WebKit on an iPhone holds the tap's click until those
// have run, and no engine a test can drive does.
const WATCH_TIMERS = `(() => {
  window.__lfShortTimers = [];
  let hearing = null;
  const heard = new MessageChannel();
  const over = () => { hearing = null; };
  heard.port1.onmessage = over;
  for (const type of ["pointerup", "mousedown"]) addEventListener(type, over, true);
  for (const type of ["pointerover", "pointerdown", "touchstart", "mouseover", "mousemove"])
    addEventListener(type, () => { hearing = type; heard.port2.postMessage(null); }, true);
  const start = window.setTimeout.bind(window);
  window.setTimeout = (act, ms = 0, ...args) => {
    if (hearing && ms > 0 && ms <= 400)
      window.__lfShortTimers.push(hearing + ": " + ms + " ms" + new Error().stack);
    return start(act, ms, ...args);
  };
})()`;

test("a tap starts no timer that would hold its click on an iPhone", async ({
  browser,
  serve,
}) => {
  const { page } = await openShots(
    browser,
    serve,
    shotPage(
      "Taps",
      `<p>The <a id="link" href="#after">rail</a> moved.</p>
${shotOf("shot", undefined, 'view="slider"')}
<h2 id="after">After</h2>
<details id="fold"><summary>How it was made</summary><p>By hand.</p></details>
<pre id="code">rail = 48</pre>
<lf-group id="ask" label="Keep the new rail?"><lf-options id="pick">
<lf-option id="keep">Keep it</lf-option><lf-option id="drop">Drop it</lf-option>
</lf-options></lf-group>`,
    ),
    undefined,
    { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } },
  );
  await page.addInitScript(WATCH_TIMERS);
  await page.reload();
  await rendered(page);
  for (const place of [
    "#shot .lf-shotcomparison",
    "#link",
    "#fold summary",
    "#code",
    "#keep",
  ]) {
    const logged = interactionLogged(page, "click");
    await page.locator(place).tap();
    await logged;
  }
  expect(
    await page.evaluate(
      () => (window as unknown as { __lfShortTimers: string[] }).__lfShortTimers,
    ),
  ).toEqual([]);
});

// Safari on an iPhone sends a tap no click where a control comes into view before it, and
// `mousedown` is the last the page hears before the click.
test("a tap in a message with code shows Copy only for the code", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const served = await serve(leafPage("Tides", '<p id="ferry">The ferry waits.</p>'));
  const { id } = await postUserEvent(served.baseUrl, {
    kind: "comment",
    revision: 1,
    text: "How long does it wait?",
    anchor: { element: "ferry" },
  });
  const reply =
    "```\ntides --at dover\n```\n\n<details><summary>How it reads them</summary><p>From the harbour.</p></details>";
  await runLeaf(
    ["thread", "reply", served.pageDir, id, "--done", "--text", reply],
    isolatedSession.env,
  );
  const page = await openTouchPage(browser, served.baseUrl, { isMobile: true });
  await allowClipboard(page.context());
  const message = (await openPanelThread(page, id)).locator(".lf-msg-body", {
    has: page.locator("details"),
  });
  const copy = message.locator(".lf-code-copy");
  await expect(copy).toHaveCount(1);
  await expect(copy).toBeHidden();
  await copy.evaluate((button) =>
    addEventListener(
      "mousedown",
      () => {
        button.dataset["shownAtPress"] = String(button.checkVisibility());
      },
      { capture: true, once: true },
    ),
  );
  await message.locator("summary").tap();
  await expect(copy).toHaveAttribute("data-shown-at-press", "false");
  await expect(message.locator("details")).toHaveAttribute("open");

  await message.locator("pre").tap();
  await expect(copy).toBeVisible();
  expect(await copiedText(copy, () => copy.tap())).toBe("tides --at dover\n");
  await expect(copy).toHaveAccessibleName("Code copied");
  await expect(copy).toBeVisible();
});
