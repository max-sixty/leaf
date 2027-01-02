// bun play.mjs ENGINE OUT --only=REGEX [--n=1] [--touch] [--tag=NAME]: plays jobs and says what it found.
import { mkdirSync, writeFileSync } from "node:fs";
import { JOBS } from "./jobs.mjs";
import { house, jitter, show, sit } from "./person.mjs";
const args = process.argv.slice(2), opt = (n, d) => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d;
const [engine, out] = args, only = new RegExp(opt("only", ".")), touch = args.includes("--touch");
mkdirSync(out, { recursive: true });
const h = await house(engine);
for (const [name, job] of Object.entries(JOBS)) for (let i = 0; i < Number(opt("n", 1)); i++) {
  if (!only.test(name)) continue;
  jitter.seed = Number(opt("seed", 0)) && Number(opt("seed", 0)) * 7919 + i * 104729;
  const began = Date.now(), { me, end } = await sit(h, { page: job.page, touch, out, title: `${name}.${engine}${touch ? ".touch" : ""}.${opt("tag", "a")}${i}` });
  for (const [what, act, want] of (touch && job.touchSteps) || job.steps) await me.step(what, () => act(me, me.agent), want);
  const r = await end(); show(r); console.log(`  (${Math.round((Date.now() - began) / 1000)} s)`);
}
await h.close(); process.exit(0);
