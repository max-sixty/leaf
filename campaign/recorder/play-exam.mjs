// Keeps one page open in one browser and runs the code it is sent, so an agent can use the
// page a step at a time: LEAF=CHECKOUT PORT=4801 SHOTS=DIR bun play-exam.mjs PAGE.html [--browser=] [--phone]
//   curl --data-binary @step.js localhost:4801     // has page, served, shot(name), revise, answer, log
import { readFileSync } from "node:fs";
import path from "node:path";
const pw = await import(path.resolve(process.env.LEAF, "node_modules/playwright-core/index.mjs"));
import { open } from "./serve-answers.mjs";
const args = process.argv.slice(2);
const opt = (n, o) => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? o;
const house = open();
const served = await house.serve.authored(path.resolve(args.find((a) => !a.startsWith("--"))));
const engine = opt("browser", "chromium");
const phone = args.includes("--phone");
const browser = await pw[engine].launch(engine === "firefox" ? { firefoxUserPrefs: { "ui.prefersReducedMotion": 0 } } : {});
const context = await browser.newContext({ viewport: phone ? { width: 402, height: 626 } : { width: 1440, height: 900 }, ...(phone && { hasTouch: true, ...(engine !== "firefox" && { isMobile: true }) }) });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
await page.goto(served.baseUrl);
await page.waitForTimeout(2000);
let version = 1;
const source = () => readFileSync(path.join(served.pageDir, "index.html"), "utf8");
const revise = async (change) => served.publish(++version, change(source()), "Revised");
const log = async (from = 0) => (await served.readEvents()).slice(from);
const answer = async (text) => {
  try {
    const last = (await log()).findLast((e) => e.kind === "action" && e.author === "user");
    if (last) await served.pickUp([last.id]);
    const id = source().match(/<lf-playground[^>]*?\bid="([^"]+)"/)[1];
    return await served.run(["thread", "create", served.pageDir, "--element", id, "--title", "Your version", "--text", text]);
  } catch (e) {
    return `answer failed: ${e.message.slice(0, 400)}`;
  }
};
process.on("unhandledRejection", (e) => console.log("unhandled", String(e).slice(0, 300)));
const shot = async (name, more = {}) => (await page.screenshot({ path: path.join(process.env.SHOTS ?? ".", `${name}.png`), ...more }), name);
const state = {};
const Async = (async () => {}).constructor;
Bun.serve({
  port: Number(process.env.PORT ?? 4801),
  idleTimeout: 120,
  async fetch(request) {
    try {
      const out = await new Async("page", "served", "shot", "revise", "answer", "log", "state", "errors", "context", await request.text())(page, served, shot, revise, answer, log, state, errors, context);
      return new Response(`${typeof out === "string" ? out : JSON.stringify(out, null, 1)}\n`);
    } catch (e) {
      return new Response(`FAILED ${e.stack}\n`);
    }
  },
});
console.log("ready");
process.on("SIGTERM", async () => { await browser.close(); await house.close(); process.exit(0); });
