// Play by hand: serves one page and runs each line of JavaScript put in a file, with `me`
// in scope. bun hand.mjs PAGE ENGINE OUT [--touch]; then write OUT/do.js and read OUT/done.txt.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { house, nap, show, sit } from "./person.mjs";
const [page, engine, out] = process.argv.slice(2), touch = process.argv.includes("--touch");
mkdirSync(out, { recursive: true });
const h = await house(engine), { me, end } = await sit(h, { page, touch, out, title: "hand" });
writeFileSync(`${out}/done.txt`, "ready\n"); let n = 0;
for (;;) {
  if (!existsSync(`${out}/do.js`)) { await nap(120); continue; }
  renameSync(`${out}/do.js`, `${out}/did-${++n}.js`); const code = readFileSync(`${out}/did-${n}.js`, "utf8");
  if (/^end/.test(code)) { show(await end()); await h.close(); process.exit(0); }
  const lines = []; const say = (...a) => lines.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
  try { await new (Object.getPrototypeOf(async () => {}).constructor)("me", "p", "agent", "say", code)(me, me.p, me.agent, say); } catch (e) { say("THREW", String(e.message).slice(0, 600)); }
  say("now", await me.facts().catch(() => "?")); writeFileSync(`${out}/done.txt`, `${lines.join("\n")}\n`);
}
