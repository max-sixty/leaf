// Prints reports of `recorder-answers.mjs`: node show-answers.mjs FILE... [--kind=RE]
import { readFileSync } from "node:fs";
const kind = new RegExp(process.argv.find((a) => a.startsWith("--kind="))?.slice(7) ?? ".");
for (const file of process.argv.slice(2).filter((a) => !a.startsWith("--"))) {
  const r = JSON.parse(readFileSync(file, "utf8"));
  console.log(`== ${r.page} · ${r.engine} · ${r.route}: ${r.controls} controls, ${r.acts.length} acts, ${r.seconds}s`);
  for (const a of r.acts) {
    if (a.error) console.log(`  ! ${a.name}: ${a.error.slice(0, 200)}`);
    for (const f of a.found) {
      if (!kind.test(f.kind)) continue;
      const { kind: k, says, sure, act, phase, picture, box, keys, press, ...rest } = f;
      console.log(`  ${sure ? "●" : "○"} ${act} «${a.name.slice(0, 32)}» ${k} [${phase}] ${JSON.stringify(rest).slice(0, 420)} ${picture ?? ""}`);
    }
  }
  if (r.reload?.length && kind.test("reload")) console.log("  reload:", JSON.stringify(r.reload).slice(0, 900));
}
