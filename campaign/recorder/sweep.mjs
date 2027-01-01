// Runs the recorder over every shipped playground and the campaign's own, by each route,
// in each browser and at each size:
//
//   node campaign/recorder/sweep.mjs OUT [--at=3] [--only=PATTERN]
//
// From Leaf's repository, or with LEAF naming a checkout that has run `leaf-dev setup`.
// Each run writes OUT/<page>.<browser>.<route>.<size>.json. A run whose file stands is
// left alone, so a stopped sweep goes on where it was.
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const here = import.meta.dirname;
const LEAF = process.env.LEAF ?? process.cwd();
const args = process.argv.slice(2);
const option = (name, other) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? other;
const OUT = path.resolve(args.find((a) => !a.startsWith("--")) ?? "out");
const only = new RegExp(option("only", "."));
mkdirSync(path.join(OUT, "src"), { recursive: true });

const shipped = (dir) => readdirSync(path.join(LEAF, dir)).filter((f) => f.endsWith(".html") && readFileSync(path.join(LEAF, dir, f), "utf8").includes("<lf-playground")).map((f) => [f.replace(".html", ""), path.join(LEAF, dir, f)]);
// An author's page as `leaf-dev probe` takes one: its markup, packages and files by one name.
const made = readdirSync(path.join(here, "../made")).map((name) => {
  const from = path.join(here, "../made", name);
  const to = path.join(OUT, "src", name);
  cpSync(path.join(from, "index.html"), `${to}.html`);
  writeFileSync(`${to}.layer.json`, JSON.stringify(JSON.parse(readFileSync(path.join(from, "layer.json"), "utf8")).packages));
  cpSync(path.join(from, "page"), `${to}.page`, { recursive: true });
  return [`made-${name}`, `${to}.html`];
});
const pages = [...shipped("examples"), ...shipped("examples/developer").map(([n, f]) => [`developer-${n}`, f]), ...made];
const SIZES = { desktop: "1440x900", phone: "390x844" };
// The likeliest to differ first, so that a sweep stopped early has covered the most.
const ORDER = [
  "firefox mouse desktop", "firefox touch phone", "chromium mouse desktop", "chromium touch phone", "firefox keys desktop",
  "webkit mouse desktop", "webkit touch phone", "chromium keys desktop", "webkit keys desktop",
  "chromium mouse phone", "chromium keys phone", "firefox mouse phone", "firefox keys phone", "webkit mouse phone", "webkit keys phone",
  "chromium touch desktop", "firefox touch desktop", "webkit touch desktop",
].map((one) => one.split(" "));
const runs = ORDER.flatMap(([browser, route, size]) => pages.map(([name, file]) => ({ tag: `${name}.${browser}.${route}.${size}`, file, browser, route, size })));

const todo = runs.filter(({ tag }) => only.test(tag) && !existsSync(path.join(OUT, `${tag}.json`)));
console.log(`${todo.length} of ${runs.length} runs`);
const one = ({ tag, file, browser, route, size }) =>
  new Promise((done) => {
    const began = Date.now();
    const child = spawn(path.join(LEAF, "dev/leaf-dev"), ["probe", file, "--browser", browser, "--viewport", SIZES[size], ...(route === "touch" ? ["--touch"] : []), "--journey", path.join(here, "recorder.mjs")], { cwd: LEAF, env: { ...process.env, FAULTS_ROUTE: route, FAULTS_OUT: OUT, FAULTS_TAG: tag }, timeout: 900_000 });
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
