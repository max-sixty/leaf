// The last check's sweep: the pages held back, and those newly made, by each route, with a
// press of 620 ms, and again with the press let go off the control.
//
//   LEAF=CHECKOUT node exam.mjs OUT PAGES_DIR [--at=3] [--only=PATTERN]
//
// PAGES_DIR holds a folder for each page, as `held/` does. A run whose file stands is skipped.
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
const here = import.meta.dirname;
const LEAF = process.env.LEAF ?? process.cwd();
const args = process.argv.slice(2);
const option = (name, other) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? other;
const [OUT, PAGES] = args.filter((a) => !a.startsWith("--")).map((p) => path.resolve(p));
const only = new RegExp(option("only", "."));
mkdirSync(path.join(OUT, "src"), { recursive: true });
const pages = readdirSync(PAGES).map((name) => {
  const from = path.join(PAGES, name);
  const to = path.join(OUT, "src", name);
  cpSync(path.join(from, "index.html"), `${to}.html`);
  writeFileSync(`${to}.layer.json`, JSON.stringify(JSON.parse(readFileSync(path.join(from, "layer.json"), "utf8")).packages));
  if (existsSync(path.join(from, "page"))) cpSync(path.join(from, "page"), `${to}.page`, { recursive: true });
  return [name, `${to}.html`];
});
const ROUTES = [
  ["mouse", "desktop", ["firefox", "chromium", "webkit"]], ["touch", "phone", ["chromium", "webkit"]], ["keys", "desktop", ["firefox", "chromium", "webkit"]],
  ["off", "desktop", ["firefox", "chromium", "webkit"]], ["offtouch", "phone", ["chromium"]],
  // Chromium takes a finger held past 500 ms for a long press, which picks nothing.
  ["tap", "phone", ["chromium"]],
];
const todo = ROUTES.flatMap(([route, size, browsers]) => browsers.flatMap((browser) => pages.map(([name, file]) => ({ tag: `${name}.${browser}.${route}.${size}`, file, browser, route, size }))))
  .filter(({ tag }) => only.test(tag) && !existsSync(path.join(OUT, `${tag}.json`)));
console.log(`${todo.length} runs`);
const one = ({ tag, file, browser, route, size }) =>
  new Promise((done) => {
    const began = Date.now();
    const touch = /touch|tap/.test(route);
    const env = { ...process.env, FAULTS_ROUTE: touch ? "touch" : route === "keys" ? "keys" : "mouse", FAULTS_OFF: /^off/.test(route) ? "1" : "", FAULTS_HOLD: route === "tap" ? "160" : "620", FAULTS_OUT: OUT, FAULTS_TAG: tag };
    const child = spawn(path.join(LEAF, "dev/leaf-dev"), ["probe", file, "--browser", browser, "--viewport", size === "phone" ? "402x626" : "1440x900", ...(touch ? ["--touch"] : []), "--journey", path.join(here, "recorder.mjs")], { cwd: LEAF, env, timeout: 1500_000 });
    let said = "";
    child.stdout.on("data", (d) => (said += d));
    child.stderr.on("data", (d) => (said += d));
    child.on("close", () => {
      const result = said.match(/"result":(\{[^}]*\})/)?.[1];
      if (!result) writeFileSync(path.join(OUT, `${tag}.log`), said);
      console.log(`${Math.round((Date.now() - began) / 1000)}s ${tag} ${result ?? `FAILED ${said.match(/"failed":"[^"]*/)?.[0].slice(0, 200) ?? said.slice(-200)}`}`);
      done();
    });
  });
await Promise.all(Array.from({ length: Number(option("at", 3)) }, async () => {
  for (let next = todo.shift(); next; next = todo.shift()) await one(next);
}));
