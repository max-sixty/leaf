/** Do the acts, and write what each cost.
 *
 *    bun campaign/phone-acts/run.ts [--browser webkit] [--device phone] [--jobs 4] [ACT…]
 *
 *  Pictures of each step, sheets of them and `results.json` go under `.tmp/phone-acts/`. */
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs, promisify } from "node:util";
import pw from "playwright/test";
import { startLeafHost } from "../../tests/e2e/harness/leaf-host.ts";
import {
  createPageTemplateCache,
  createServeFixture,
  execLeaf,
  startServer,
} from "../../tests/e2e/harness/serve.ts";
import { createIsolatedSession } from "../../tests/e2e/harness/session.ts";
import { controls } from "./controls.ts";
import { type Act, ACTS, type Beside } from "./acts.ts";
import { type Device, type Hand, openHand, type Step } from "./hand.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    browser: { type: "string", default: "chromium" },
    device: { type: "string" },
    jobs: { type: "string", default: "4" },
  },
});
const engine = values.browser as "chromium" | "webkit";
const out = path.resolve(
  ".tmp/phone-acts",
  process.env.PROPOSED ? `proposed-${process.env.PROPOSED}` : engine,
);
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
// Read afresh at each write, so that two runs of different acts can share it.
const kept = (): Record<string, Result> =>
  fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};

const session = createIsolatedSession();
const host = startLeafHost(session.env);
const templates = createPageTemplateCache(host, session);
// A wait an act gave up on can still refuse after its page has gone.
process.on("unhandledRejection", () => {});
const browser = await pw[engine].launch();
const draw = promisify(execFile);

async function one(act: Act, device: Device) {
  const key = `${act.id}/${device}`;
  const dir = path.join(out, act.id);
  fs.mkdirSync(dir, { recursive: true });
  for (const old of fs.readdirSync(dir))
    if (old.startsWith(device)) fs.rmSync(path.join(dir, old));
  const result: Result = { act: act.id, device, notes: [], steps: [] };
  // A machine of its own, so that Fleet lists this act's pages and no other's.
  const own = createIsolatedSession();
  const serve = createServeFixture(own.dir, own.env, templates, host);
  const servers: { stop(): Promise<void> }[] = [];
  const beside: Beside = async (source, holder) => {
    const pageDir = path.join(own.dir, `beside-${servers.length}`);
    await host.prepareAuthored(source, pageDir, own.env);
    const env = { ...own.env, CLAUDE_CODE_SESSION_ID: holder };
    const server = await startServer(pageDir, env, "persistent");
    servers.push(server);
    const claimed = await execLeaf(["page", "claim", pageDir], env);
    if (claimed.exitCode) throw new Error(claimed.stderr + claimed.stdout);
    return { pageDir, baseUrl: server.baseUrl, env };
  };
  let served = await serve.authored(act.page);
  let hand: Hand | undefined;
  try {
    if (act.agent !== false) await served.claimForCodex().catch(() => {});
    const at = await act.before?.(served, beside);
    if (typeof at === "string") served = { ...served, baseUrl: at };
    hand = await openHand(browser, engine, device, served, dir, act.at);
    await act.setting?.(hand);
    hand.steps = [];
    const cannot = await act[device](hand);
    if (typeof cannot === "string") result.cannot = cannot;
    await hand.end();
    fs.writeFileSync(
      path.join(dir, `${device}-controls.txt`),
      await controls(hand.page),
    );
  } catch (error) {
    result.failed = String((error as Error).message).slice(0, 700);
    await hand?.end("failed here").catch(() => {});
    if (hand)
      fs.writeFileSync(
        path.join(dir, `${device}-controls.txt`),
        await controls(hand.page),
      );
  }
  if (hand) {
    result.steps = hand.steps;
    result.notes = hand.notes;
    await hand.page.context().close();
  }
  for (const server of servers) await server.stop();
  await serve.stopAll();
  own.cleanup();
  fs.writeFileSync(file, JSON.stringify({ ...kept(), [key]: result }, null, 1));
  await draw("python3", [
    "campaign/phone-acts/sheet.py",
    file,
    key,
    path.join(out, `${act.id}-${device}.png`),
  ]);
  const keys = result.steps
    .filter((s) => s.kind === "key")
    .flatMap((s) => s.what.replace(" (held)", "").split(" ")).length;
  const n = (...kinds: string[]) =>
    result.steps.filter((s) => kinds.includes(s.kind)).length;
  console.log(
    `${key}: ${n("press", "hold", "drag")} touches, ${keys} keys, ${n("scroll")} scrolls` +
      (result.cannot ? ` CANNOT ${result.cannot}` : "") +
      (result.failed ? ` FAILED ${result.failed}` : ""),
  );
}

const jobs = ACTS.filter(
  ({ id }) => !positionals.length || positionals.includes(id),
).flatMap((act) =>
  (["desk", "phone"] as const)
    .filter((device) => !values.device || values.device === device)
    .map((device) => () => one(act, device)),
);
try {
  const hands = Array.from({ length: Number(values.jobs) }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) await job();
  });
  await Promise.all(hands);
} finally {
  await browser.close();
  host.dispose();
  session.cleanup();
}
