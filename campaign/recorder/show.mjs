// Prints a report: node show.mjs FILE... [--sure]
import { readFileSync } from "node:fs";
const sure = process.argv.includes("--sure");
for (const file of process.argv.slice(2).filter((a) => !a.startsWith("--"))) {
  const r = JSON.parse(readFileSync(file, "utf8"));
  console.log(`== ${r.page} · ${r.engine} · ${r.route} · ${r.size.width}: ${r.controls} controls, ${r.perControl} ms each`);
  for (const a of r.acts) {
    if (a.error) console.log(`  ! ${a.name}: ${a.error.slice(0, 160)}`);
    for (const f of a.found) {
      if (sure && !f.sure) continue;
      const { kind, sure: s, phase, says, picture, where, box, ...rest } = f;
      console.log(`  ${s ? "●" : "○"} ${a.kind || a.type || a.tag} «${a.name}» ${kind} [${phase}] ${JSON.stringify(rest).slice(0, 330)} ${picture ?? ""}`);
    }
  }
}
