#!/usr/bin/env node
// One picture of each candidate at each stage of the panel's life, on the chart page.
//   node notes/panel-life/stills.mjs OUT [today|beside|move|layout]
// The movable panel is dragged to the top right after it has first been seen at rest.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const [out, only] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const SWITCHES = {
  today: "none",
  beside: "home,tall,edge,line",
  move: "move,line",
  layout: "room,move,tall,edge,line",
};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const browser = await chromium.launch();

async function live(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `life-${name}-`));
  const open = spawn("node", [
    path.join(here, "open.mjs"),
    "chart",
    "--out",
    dir,
    "--delay",
    "8",
  ]);
  while (!fs.existsSync(path.join(dir, "url.txt"))) await sleep(200);
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });
  await context.addInitScript({
    path: path.join(here, "../../dev/scripts/person.js"),
  });
  await context.addInitScript((on) => {
    try {
      localStorage.setItem("lf-candidate", on);
    } catch {}
  }, SWITCHES[name]);
  const visit = async () => {
    const page = await context.newPage();
    await page.goto(fs.readFileSync(path.join(dir, "url.txt"), "utf8"));
    await sleep(2000);
    return page;
  };
  let page = await visit();
  const shot = async (stage) => {
    await sleep(900);
    await page.screenshot({ path: path.join(out, `${stage}-${name}.png`) });
  };
  const keys = async (...names) => {
    for (const key of names) await page.keyboard.press(key);
  };
  const to = (id, top) =>
    page.evaluate(
      ([at, y]) =>
        scrollTo({
          top:
            scrollY +
            document.getElementById(at).getBoundingClientRect().top -
            y,
          behavior: "instant",
        }),
      [id, top],
    );
  const away = () => page.mouse.move(2, 400);
  const answered = (words) =>
    page.getByText(words).first().waitFor({ state: "visible", timeout: 30000 });
  const scroll = (y) =>
    page.evaluate((top) => scrollTo({ top, behavior: "instant" }), y);

  await to("empty-1", 330);
  await shot("01-at-rest-reading");
  if (name === "move") {
    const icon = await page.locator(".lf-fp-icon").boundingBox();
    await page.mouse.move(icon.x + 16, icon.y + 16);
    await page.mouse.down();
    await page.mouse.move(1000, 400, { steps: 6 });
    await page.mouse.move(1150, 130, { steps: 6 });
    await shot("01b-being-dragged");
    await page.mouse.up();
    await sleep(600);
  }
  await away();
  await scroll(99999);
  await shot("02-at-rest-last-line");

  await to("empty-1", 330);
  const words = await page.locator("#empty-1").boundingBox();
  await page.mouse.move(words.x + 2, words.y + 14);
  await page.mouse.down();
  await page.mouse.move(words.x + 300, words.y + 14, { steps: 5 });
  await page.mouse.up();
  await sleep(500);
  await keys("c");
  await page.keyboard.type("Why does it matter how close they are?");
  await away();
  await shot("05-comment-on-words");
  await keys("Control+a", "Backspace", "Escape", "Escape", "Escape");

  await to("dock-chart", 120);
  const chart = await page.locator("#dock-chart").boundingBox();
  const bar = [chart.x + 620, chart.y + 131];
  await page.mouse.move(bar[0] - 3, bar[1]);
  await page.keyboard.down("Alt");
  await sleep(300);
  await page.mouse.click(...bar);
  await page.keyboard.up("Alt");
  await sleep(500);
  await page.keyboard.type(
    "Why is Station so often empty outside the morning?",
  );
  await away();
  await shot("06-comment-on-the-chart");
  await keys("Enter");
  await answered("Station is the only dock");
  await shot("07-answer-on-the-chart");
  await keys("Escape", "Escape");

  await keys("g", "Shift+C");
  await page.keyboard.type("How good are the counts behind this page?");
  await shot("08-comment-on-the-page");
  await keys("Enter");
  await sleep(1200);
  await page.mouse.move(400, 300);
  await page.mouse.wheel(0, 420);
  await shot("09-waiting-while-scrolling-on");
  await answered("All of it rests on three counts");
  await shot("10-answer-lands");
  await to("dock-chart", 120);
  await shot("11-long-answer-beside-the-chart");
  await keys("c");
  await page.keyboard.type(
    "Use 58%, then. The chart puts Quayside, Mill Bridge and Lock Street first.",
  );
  await shot("12-replying");
  await keys("Enter");
  await sleep(1500);
  await keys("Escape", "Escape", "Escape");
  await sleep(600);
  await shot("03-at-rest-while-claude-works");
  await keys(".");
  await shot("04-folded-while-claude-works");
  await keys(".");
  await sleep(4500);
  await keys("q");
  await sleep(1000);
  await shot("13-next-question-with-q");
  await keys("Escape", "Escape");
  await to("dock-chart", 120);
  await keys("g", "Shift+T");
  await shot("14-threads");
  await keys("Escape", "g", "Shift+A");
  await shot("15-tasks");
  await keys("Escape", "g", "Shift+Q");
  await shot("16-questions");
  await keys("Escape", "g", "Shift+T");
  await sleep(500);
  await keys("/");
  await page.keyboard.type("average");
  await shot("17-search");
  await keys("Escape", "Escape", "Escape", "g", "Shift+Q");
  await sleep(500);
  await keys("ArrowLeft");
  await shot("18-menu");
  await keys("Escape", "Escape", "Escape");
  await shot("19-closed");
  await page.close();
  fs.writeFileSync(path.join(dir, "next-day"), "");
  await sleep(4000);
  page = await visit();
  await scroll(0);
  await shot("20-next-day");
  await context.close();
  open.kill("SIGINT");
  console.log(name, "done");
}
for (const name of only ? [only] : Object.keys(SWITCHES))
  await live(name).catch((error) =>
    console.log(name, String(error).slice(0, 400)),
  );
await browser.close();
process.exit();
