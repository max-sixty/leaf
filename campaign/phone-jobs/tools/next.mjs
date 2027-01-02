// node next.mjs RUNDIR: take the person's next update on any page of a run and print it, or
// say after 90 seconds that there is none. Prints "over" once RUNDIR/over exists.
// RUNDIR/bin/leaf-NAME is `leaf` as the session that holds page NAME.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const run = process.argv[2];
const pages = JSON.parse(fs.readFileSync(`${run}/pages.json`, "utf8"));
fs.mkdirSync(`${run}/bin`, { recursive: true });
fs.mkdirSync(`${run}/wait`, { recursive: true });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = Date.now() + 90_000;
for (;;) {
  if (fs.existsSync(`${run}/over`)) { console.log("over"); break; }
  for (const p of pages) {
    const leaf = `${run}/bin/leaf-${p.name}`, at = `${run}/wait/${p.name}`;
    if (!fs.existsSync(leaf)) fs.writeFileSync(leaf, `#!/bin/bash\nexport XDG_STATE_HOME='${run}/state' CLAUDECODE=1 CLAUDE_CODE_SESSION_ID=${p.session} CLAUDE_PID=${p.pid}\nexec '${root}/bin/leaf' "$@"\n`, { mode: 0o755 });
    const pid = fs.existsSync(`${at}.pid`) ? Number(fs.readFileSync(`${at}.pid`, "utf8")) : 0;
    if (pid && alive(pid)) continue;
    if (pid) {
      const text = fs.readFileSync(`${at}.json`, "utf8");
      fs.rmSync(`${at}.pid`);
      let got = {};
      try { got = JSON.parse(text); } catch {}
      if (got.id) {
        spawnSync(leaf, ["delivery", "ack", got.id]);
        delete got.ack; delete got.acknowledge;
        fs.appendFileSync(`${run}/updates.jsonl`, JSON.stringify({ at: new Date().toISOString(), name: p.name, got }) + "\n");
        console.log(`On page ${p.name} (answer with ${leaf}):\n${JSON.stringify(got, null, 1)}`);
        process.exit(0);
      }
      console.log(`${p.name}: leaf wait ended without an update: ${text.slice(0, 500)}`);
      await new Promise((r) => setTimeout(r, 2000));
    }
    const fd = fs.openSync(`${at}.json`, "w");
    const child = spawn(leaf, ["wait"], { detached: true, stdio: ["ignore", fd, fd] });
    child.unref();
    fs.writeFileSync(`${at}.pid`, String(child.pid));
  }
  if (Date.now() > until) { console.log("nothing yet"); break; }
  await new Promise((r) => setTimeout(r, 400));
}
process.exit(0);
