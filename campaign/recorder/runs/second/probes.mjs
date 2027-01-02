// One moment of a job again and again, for each fault the jobs pointed to, and its count.
// bun probes.mjs ENGINE OUT --only=REGEX [--n=3] [--touch]
import { mkdirSync, writeFileSync } from "node:fs";
import { house, nap, sit } from "./person.mjs";
import * as P from "./probe-list.mjs";
const args = process.argv.slice(2), opt = (n, d) => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d;
const [engine, out] = args, only = new RegExp(opt("only", ".")), touch = args.includes("--touch"); mkdirSync(out, { recursive: true });
const h = await house(engine), rows = [];
for (const [name, { page, play, ...more }] of Object.entries(P.PROBES)) for (let i = 0; i < Number(opt("n", 3)); i++) {
  if (!only.test(name)) continue;
  const x = await sit(h, { page, out, touch, title: `${name}.${engine}${touch ? ".touch" : ""}.${i}`, ...more });
  const refused = []; x.me.p.on("response", async (r) => { if (/api\/event/.test(r.url()) && r.status() >= 400) refused.push(`${r.status()} ${(await r.text().catch(() => "")).slice(0, 400)}`); });
  let row; try { const [bad, says] = await play(x.me, x.me.agent); await x.me.look("end"); row = { name, bad, says, refused }; } catch (e) { await x.me.look("lost"); row = { name, lost: String(e.message).split("\n")[0].slice(0, 200), refused }; }
  await x.end().catch(() => {}); rows.push(row); console.log(engine, touch ? "touch" : "", name, i, row.lost ? `LOST ${row.lost}` : row.bad ? "BAD" : "held", "|", row.says ?? "", ...refused);
}
writeFileSync(`${out}/probes.${engine}${touch ? ".touch" : ""}.${opt("only", "all").replace(/\W/g, "")}.json`, JSON.stringify(rows, null, 1));
await h.close(); process.exit(0);
