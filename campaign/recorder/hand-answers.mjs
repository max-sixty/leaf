// Serves a page and hands it to a journey: bun hand-answers.mjs PAGE JOURNEY.mjs [--browser=] [--touch]
// The journey exports run({ page, served, agent, wait, film, log, active }).
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import * as pw from "playwright-core";
import { authenticatedUrl, open } from "./serve-answers.mjs";
const args = process.argv.slice(2);
const opt = (n, o) => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? o;
const [PAGE, JOURNEY] = args.filter((a) => !a.startsWith("--"));
const { run } = await import(path.resolve(JOURNEY));
const house = open();
for (const ENGINE of opt("browser", "chromium").split(",")) {
  const served = await house.serve.authored(`examples/${PAGE}.html`);
  const browser = await pw[ENGINE].launch(ENGINE === "firefox" ? { firefoxUserPrefs: { "ui.prefersReducedMotion": 0 } } : {});
  const touch = args.includes("--touch");
  const context = await browser.newContext({ viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 900 }, ...(touch && { hasTouch: true, ...(ENGINE !== "firefox" && { isMobile: true }) }) });
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log("  pageerror", e.message.slice(0, 200)));
  const source = path.join(served.pageDir, "index.html");
  const agent = {
    html: () => readFileSync(source, "utf8"),
    revise: async (html) => {
      writeFileSync(source, html);
      const r = await (await fetch(authenticatedUrl(served.baseUrl, "api/state"))).json();
      if (r.source_error) throw new Error(r.source_error);
    },
  };
  await page.goto(served.url);
  await page.waitForTimeout(1500);
  const active = () => page.evaluate(() => { const a = document.activeElement; return !a || a === document.body ? "body" : `${a.localName}#${a.id} «${(a.getAttribute("aria-label") || a.innerText || "").replace(/\s+/g, " ").slice(0, 50)}»`; });
  const log = async (from = 0) => (await served.readEvents()).slice(from).map((e) => `${e.kind}${e.action ? `:${e.action}` : ""}${e.verb ? `:${e.verb}` : ""}`);
  console.log(`== ${PAGE} ${ENGINE}`);
  try {
    await run({ page, served, agent, active, log, engine: ENGINE, touch, wait: (ms) => page.waitForTimeout(ms) });
  } catch (e) {
    console.log("  failed:", String(e).slice(0, 500));
  }
  await browser.close();
}
await house.close();
process.exit(0);
