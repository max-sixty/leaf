/** Cross-port embed primitives: zero-reload `#thread=<id>` hash routing without stealing
 *  parent focus, host `hello` opt-in, Escape-at-floor `postMessage` return, `<lf-fleet>`
 *  focus-surface handoff, and a hidden frame's quiet news, across distinct localhost ports. */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  contentFrameOf,
  holdRoutes,
  openPage,
  PANEL,
  rendered,
  waitUntilReady,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { ticked, userComment } from "../../harness/actions.ts";

interface ParentWindow extends Window {
  __loads?: number;
  __messages?: Array<{ origin: string; data: unknown }>;
  sayHello?: () => void;
  openThread?: (id: string) => void;
}

interface ChildWindow extends Window {
  sameDocument?: boolean;
  __helloSeen?: boolean;
  __asked?: { stream: number; state: number };
}

/** Serve a cross-port parent dashboard framing `leafUrl`, closing the server on exit. */
async function withParentHostServer<T>(
  leafUrl: string,
  run: (port: number) => Promise<T>,
): Promise<T> {
  const parsed = new URL(leafUrl);
  const clean = new URL(leafUrl);
  clean.searchParams.delete("t");
  clean.hash = "";
  const body = Buffer.from(
    `<!doctype html><html><head><style>
  html, body { margin: 0; height: 100%; }
  body { display: flex; flex-direction: column; }
  #bar { padding: 8px; flex: none; }
  #leaf { flex: 1; width: 100%; border: 0; }
</style></head><body>
  <div id="bar"><button id="parent-btn" type="button">Parent control</button></div>
  <iframe id="leaf" src="${leafUrl}"></iframe>
  <script>
    window.__loads = 0;
    window.__messages = [];
    const frame = document.getElementById("leaf");
    const baseUrl = ${JSON.stringify(clean.href)};
    const leafOrigin = ${JSON.stringify(parsed.origin)};
    window.sayHello = () => frame.contentWindow.postMessage({ type: "leaf-embed", kind: "hello" }, leafOrigin);
    frame.addEventListener("load", () => { window.__loads += 1; });
    window.addEventListener("message", (event) => {
      if (event.data && event.data.type === "leaf-embed")
        window.__messages.push({ origin: event.origin, data: event.data });
    });
    window.openThread = (id) => { frame.src = baseUrl + "#thread=" + encodeURIComponent(id); };
  </script>
</body></html>`,
    "utf8",
  );
  const server = http.createServer((_req, res) => {
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Length": String(body.length),
    });
    res.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    return await run(port);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test("the panel's rest carries between pages in another site's frame", async ({
  browser,
  browserName,
  serve,
}) => {
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  for (const [title, stands] of [
    ["First", "row"],
    ["Second", "mark"],
  ] as const) {
    const served = await serve(
      leafPage(title, `<h1>${title}</h1><p>Body.</p>`, { layout: "column" }),
    );
    await withParentHostServer(served.url, async (port) => {
      const page = await context.newPage();
      await page.goto(`http://localhost:${port}/`);
      const framed = page.frameLocator("#leaf");
      await expect(framed.locator(PANEL)).toHaveAttribute("data-lf-rest", stands);
      if (stands === "row") {
        await framed.getByRole("heading", { name: title }).click();
        await page.keyboard.press(".");
        await expect(framed.locator(PANEL)).toHaveAttribute("data-lf-rest", "mark");
      }
      if (browserName === "firefox") {
        // Firefox logs each cookie it refuses, here the store's unmarked test as the
        // store writes it and then as it removes it.
        let refused = 0;
        while (refused < 2) {
          refused += (await consumeBrowserErrors(page, "Cookie “lf-cookie-kept-"))
            .length;
        }
      }
    });
  }
});

test(
  "cross-port embed hash routing and escape ladder",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const [t1, t2, r2] = ["e0000001", "e0000002", "e0000003"];
    const served = await serve(
      leafPage(
        "Embedded threads",
        '<h1>Embedded threads</h1><p id="p1">First paragraph with a thread to inspect.</p>' +
          '<p id="p2">Second paragraph with a reply to open.</p>',
      ),
      {
        events: [
          userComment(
            "First thread.",
            { element: "p1", quote: "First paragraph" },
            { id: t1 },
          ),
          userComment(
            "Second thread.",
            { element: "p2", quote: "Second paragraph" },
            { id: t2 },
          ),
          {
            id: r2,
            kind: "reply",
            author: "agent",
            agent: "Codex",
            parent: t2,
            revision: 1,
            text: "Follow-up reply for hash routing.",
          },
        ],
      },
    );
    const leafOrigin = new URL(served.url).origin;

    await withParentHostServer(served.url, async (port) => {
      const parentUrl = `http://127.0.0.1:${port}/`;
      expect(new URL(parentUrl).origin).not.toBe(leafOrigin);

      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.goto(parentUrl);
      await page.waitForFunction(() => (window as ParentWindow).__loads === 1);
      const frameLocator = page.frameLocator("#leaf");
      const child = await contentFrameOf(page.locator("#leaf"));
      await waitUntilReady(child);
      // A reload would lose it.
      await child.evaluate(() => {
        (window as ChildWindow).sameDocument = true;
      });

      const parentBtn = page.locator("#parent-btn");
      // A click on a button focuses nothing in Safari on macOS.
      await parentBtn.focus();
      await expect(parentBtn).toBeFocused();
      await child.waitForFunction(() => !document.hasFocus());

      // Hash routing opens `t1` without reloading the iframe or stealing parent focus.
      await page.evaluate((id: string) => (window as ParentWindow).openThread!(id), t1);
      await expect(
        frameLocator.locator(`.lf-margin-preview [data-lf-thread="${t1}"]`),
      ).toBeVisible();
      expect(await child.evaluate(() => (window as ChildWindow).sameDocument)).toBe(
        true,
      );
      expect(
        await child.evaluate(() => [
          location.search,
          location.hash,
          document.hasFocus(),
        ]),
      ).toEqual(["", `#thread=${t1}`, false]);
      await expect(parentBtn).toBeFocused();

      // Switching to reply `r2` on `t2` reuses the live document and keeps parent focus.
      await page.evaluate((id: string) => (window as ParentWindow).openThread!(id), r2);
      const t2Card = frameLocator.locator(
        `.lf-margin-preview [data-lf-thread="${t2}"]`,
      );
      await expect(t2Card).toBeVisible();
      await expect(t2Card.locator(`[data-lf-message="${r2}"]`)).toBeVisible();
      expect(await child.evaluate(() => (window as ChildWindow).sameDocument)).toBe(
        true,
      );
      expect(
        await child.evaluate(() => [
          location.search,
          location.hash,
          document.hasFocus(),
        ]),
      ).toEqual(["", `#thread=${r2}`, false]);
      await expect(parentBtn).toBeFocused();

      // Escape closes the card first, strips `#thread=`, and posts nothing before `hello`.
      await t2Card.click();
      await child.waitForFunction(() => document.hasFocus());
      await page.keyboard.press("Escape");
      await expect(t2Card).toHaveCount(0);
      await child.waitForFunction(() => document.activeElement === document.body);
      expect(await child.evaluate(() => [location.search, location.hash])).toEqual([
        "",
        "",
      ]);
      expect(await page.evaluate(() => (window as ParentWindow).__messages)).toEqual(
        [],
      );

      await page.keyboard.press("Escape");
      await page.keyboard.press("?");
      const ref = frameLocator.locator(".lf-command-reference");
      await expect(ref).toBeVisible();
      await expect(ref).not.toContainText("Return to containing page");
      await page.keyboard.press("Escape");
      await expect(ref).toBeHidden();
      await child.waitForFunction(() => document.activeElement === document.body);
      expect(await page.evaluate(() => (window as ParentWindow).__messages)).toEqual(
        [],
      );

      // Once the parent opts in with `hello`, `?` lists return and floor Escape posts `return`.
      await child.evaluate(() => {
        window.addEventListener("message", (event) => {
          if ((event.data as { kind?: unknown } | null)?.kind === "hello") {
            (window as ChildWindow).__helloSeen = true;
          }
        });
      });
      await page.evaluate(() => (window as ParentWindow).sayHello!());
      await child.waitForFunction(() => (window as ChildWindow).__helloSeen === true);
      await page.keyboard.press("?");
      await expect(ref).toBeVisible();
      await expect(ref).toContainText("Return to containing page");
      await page.keyboard.press("Escape");
      await expect(ref).toBeHidden();
      await child.waitForFunction(() => document.activeElement === document.body);
      expect(await page.evaluate(() => (window as ParentWindow).__messages)).toEqual(
        [],
      );

      await page.keyboard.press("Escape");
      await page.waitForFunction(
        () => ((window as ParentWindow).__messages?.length ?? 0) === 1,
      );
      expect(await page.evaluate(() => (window as ParentWindow).__messages)).toEqual([
        { origin: leafOrigin, data: { type: "leaf-embed", kind: "return" } },
      ]);
      expect(await child.evaluate(() => (window as ChildWindow).sameDocument)).toBe(
        true,
      );
    });
  },
);

test("a page's host puts the user on a question as the page loads, then opens a thread", async ({
  page,
  serve,
}) => {
  const thread = "e0000004";
  const served = await serve(
    leafPage(
      "Hosted requests",
      '<h1>Hosted requests</h1><p id="notes">A paragraph with a thread.</p>' +
        '<lf-group id="which-ask"><h2>Which pole?</h2><lf-options id="which">' +
        '<lf-option id="which-1"><h3 id="which-1-t">One</h3></lf-option>' +
        '<lf-option id="which-2"><h3 id="which-2-t">Two</h3></lf-option>' +
        "</lf-options></lf-group>",
    ),
    {
      events: [
        userComment("Why poles?", { element: "notes", quote: "" }, { id: thread }),
      ],
    },
  );
  await withParentHostServer(`${served.url}#which-ask`, async (port) => {
    const framed = page.frameLocator("#leaf");
    const ask = (target: string) =>
      page.locator("#leaf").evaluate((frame: HTMLIFrameElement, target) => {
        frame.focus();
        const asked = { type: "leaf-embed", kind: "focus", target, expanded: true };
        frame.contentWindow!.postMessage({ ...asked, land: true }, "*");
        // As the host repeats it when the frame's fragment changes (lib/embed-stage.ts).
        frame.contentWindow!.postMessage({ ...asked, land: false }, "*");
      }, target);

    await holdRoutes(page, "**/widgets/lf-options.js", async (held) => {
      await page.goto(`http://127.0.0.1:${port}/`);
      await held;
      await page.waitForFunction(() => (window as ParentWindow).__loads === 1);
      await page.evaluate(() => (window as ParentWindow).sayHello!());
      await ask("which-ask");
    });
    await expect(framed.locator("#which-ask")).toBeFocused();
    await page.keyboard.press("1");
    await expect(framed.locator('#which-1 [aria-checked="true"]')).toBeVisible();

    await ask(`thread:${thread}`);
    await expect(
      framed.locator(`.lf-margin-preview [data-lf-thread="${thread}"]`),
    ).toBeVisible();
  });
});

test(
  "fleet focus surface tracks clicks and keys across engines",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, serve }) => {
    await serve(
      leafPage(
        "Framed child",
        "<h1>Framed child</h1><p id='child-copy'>Click target inside the frame.</p>",
      ),
      { lifetime: "persistent" },
    );
    const fleetServed = await serve(
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fleet Focus</title></head><body>' +
        '<main class="layout-full"><p id="outside">Outside fleet copy</p>' +
        '<lf-fleet id="f"><lf-icon id="t"></lf-icon></lf-fleet></main></body></html>',
      { packages: ["ui", "fleet"], reading: false, lifetime: "persistent" },
    );

    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await openPage(page, fleetServed.url);

    const fleet = page.locator("lf-fleet");
    const iconBtn = page.locator(".lf-fp-icon");
    const outside = page.locator("#outside");
    const frameEl = page.locator("lf-fleet iframe:not([inert])");
    await expect(frameEl).toBeVisible();
    const child = await contentFrameOf(frameEl);
    await waitUntilReady(child);

    const frameBox = (await frameEl.boundingBox())!;
    const headBox = (await page.locator("lf-fleet .lf-fleet-total").boundingBox())!;

    // A press on the page's own words leaves the user at nothing, so Fleet takes them back.
    await expect(fleet).toBeFocused();
    await outside.click();
    await rendered(page);
    await expect(fleet).toBeFocused();
    await page.mouse.click(frameBox.x + 200, frameBox.y + 200);
    await expect(fleet).toHaveAttribute("data-lf-focus-surface", "page");
    await expect(iconBtn).toHaveAttribute("data-lf-unfocused", "");

    // Clicking back onto the page's words returns the user to Fleet.
    await outside.click();
    await expect(fleet).toHaveAttribute("data-lf-focus-surface", "hub");
    await expect(iconBtn).not.toHaveAttribute("data-lf-unfocused", "");
    await expect(fleet).toBeFocused();

    // Hub rail -> click into framed page shifts focus surface and icon.
    await page.mouse.click(headBox.x + 4, headBox.y + 4);
    await expect(fleet).toHaveAttribute("data-lf-focus-surface", "hub");
    await expect(iconBtn).not.toHaveAttribute("data-lf-unfocused", "");
    await page.mouse.click(frameBox.x + 200, frameBox.y + 200);
    await expect(fleet).toHaveAttribute("data-lf-focus-surface", "page");
    await expect(iconBtn).toHaveAttribute("data-lf-unfocused", "");

    // Hub rail -> Enter moves real focus into the iframe; floor Escape returns to hub.
    await page.mouse.click(headBox.x + 4, headBox.y + 4);
    await expect(fleet).toHaveAttribute("data-lf-focus-surface", "hub");
    await page.keyboard.press("Enter");
    await expect(fleet).toHaveAttribute("data-lf-focus-surface", "page");
    await expect(iconBtn).toHaveAttribute("data-lf-unfocused", "");
    await page.waitForFunction(() => document.activeElement?.localName === "iframe");

    await child.waitForFunction(() => document.hasFocus());
    await page.keyboard.press("Escape");
    await expect(fleet).toHaveAttribute("data-lf-focus-surface", "hub");
    await expect(iconBtn).not.toHaveAttribute("data-lf-unfocused", "");
  },
);

const COUNT_ASKS = `
window.__asked = { stream: 0, state: 0 };
const nativeFetch = window.fetch.bind(window);
window.fetch = (...args) => {
  const url = String(args[0] instanceof Request ? args[0].url : args[0]);
  const kind = ["stream", "state"].find((name) => url.includes(\`api/\${name}\`));
  if (kind) window.__asked[kind] += 1;
  return nativeFetch(...args);
};`;

test(
  "a page in a hidden frame asks nothing until its page changes",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(leafPage("Kept page", "<h1>Kept page</h1>"));
    await withParentHostServer(served.url, async (port) => {
      await page.addInitScript(COUNT_ASKS);
      await page.goto(served.url);
      await waitUntilReady(page);
      await page.goto(`http://127.0.0.1:${port}/`);
      const frame = page.locator("#leaf");
      const child = await contentFrameOf(frame);
      await waitUntilReady(child);
      await child.waitForFunction(() => (window as ChildWindow).__asked?.stream === 1);

      await frame.evaluate((el) => {
        (el as HTMLElement).style.display = "none";
      });
      const hidden = await child.evaluate(() => ({
        ...(window as ChildWindow).__asked!,
      }));
      await ticked(child);
      expect(await child.evaluate(() => document.visibilityState)).toBe("visible");
      expect(await child.evaluate(() => (window as ChildWindow).__asked)).toEqual(
        hidden,
      );

      await served.appendEvent(userComment("While away."));
      await child.waitForFunction(
        (before: { state: number }) =>
          ((window as ChildWindow).__asked?.state ?? 0) > before.state,
        hidden,
        { polling: 50 },
      );
      expect(await child.evaluate(() => (window as ChildWindow).__asked?.stream)).toBe(
        1,
      );
    });
  },
);
