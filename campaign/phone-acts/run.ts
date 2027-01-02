/** Do the acts, and write what each cost.
 *
*    bun campaign/phone-acts/run.ts [--browser webkit] [--device phone] [ACT…]
 *
 *  Pictures of each step, sheets of them and `results.json` go under `.tmp/phone-acts/`. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import pw from "playwright/test";
import { startLeafHost } from "../../tests/e2e/harness/leaf-host.ts";
import { createPageTemplateCache, createServeFixture } from "../../tests/e2e/harness/serve.ts";
import { createIsolatedSession } from "../../tests/e2e/harness/session.ts";
import { ACTS } from "./acts.ts";
import { type Device, openHand, type Step } from "./hand.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { browser: { type: "string", default: "chromium" }, device: { type: "string" } },
});
const engine = values.browser as "chromium" | "webkit";
const out = path.resolve(".tmp/phone-acts", engine);
fs.mkdirSync(out, { recursive: true });
const file = path.join(out, "results.json");
export interface Result {
  act: string;
  device: Device;
  failed?: string;
  cannot?: string;
  notes: string[];
  steps: Step[];
}
const results: Record<string, Result> = fs.existsSync(file)
  ? JSON.parse(fs.readFileSync(file, "utf8"))
  : {};

const session = createIsolatedSession();
const host = startLeafHost(session.env);
const serve = createServeFixture(
  session.dir,
  session.env,
  createPageTemplateCache(host, session),
  host,
);
const browser = await pw[engine].launch();
try {
  for (const act of ACTS) {
    if (positionals.length && !positionals.includes(act.id)) continue;
    for (const device of ["desk", "phone"] as const) {
      if (values.device && values.device !== device) continue;
      const dir = path.join(out, act.id);
      fs.mkdirSync(dir, { recursive: true });
      for (const old of fs.readdirSync(dir))
        if (old.startsWith(device)) fs.rmSync(path.join(dir, old));
      const result: Result = { act: act.id, device, notes: [], steps: [] };
      const way = act[device];
      const served = await serve.authored(act.page);
      let hand;
      try {
        if (act.agent !== false) await served.claimForCodex().catch(() => {});
        await act.before?.(served);
        hand = await openHand(browser, engine, device, served, dir, act.at);
        await act.setting?.(hand);
        hand.steps = [];
        const cannot = await way(hand);
        if (typeof cannot === "string") result.cannot = cannot;
        await hand.end();
      } catch (error) {
        result.failed = String((error as Error).message).slice(0, 600);
        await hand?.end("failed here").catch(() => {});
      }
      if (hand) {
        result.steps = hand.steps;
        result.notes = hand.notes;
        await hand.page.context().close();
      }
      await served.stop();
      results[`${act.id}/${device}`] = result;
      fs.writeFileSync(file, JSON.stringify(results, null, 1));
      const at = path.join(out, `${act.id}-${device}.png`);
      execFileSync("python3", ["campaign/phone-acts/sheet.py", file, `${act.id}/${device}`, at]);
      const n = (kinds: string[]) => result.steps.filter((s) => kinds.includes(s.kind)).length;
      console.log(
        `${act.id} ${device}: ${n(["press", "hold", "drag"])} touches, ${n(["key"])} keys, ${n(["scroll"])} scrolls${result.cannot ? ` CANNOT ${result.cannot}` : ""}${result.failed ? ` FAILED ${result.failed}` : ""}`,
      );
    }
  }
} finally {
  await browser.close();
  await serve.stopAll();
  host.dispose();
  session.cleanup();
}
