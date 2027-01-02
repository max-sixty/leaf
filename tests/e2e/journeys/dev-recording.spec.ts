/** `leaf-dev probe` records journeys on Leaf and ordinary pages, and `trace-server`
 *  hands a recording to its viewer. */
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { strFromU8, unzipSync } from "fflate";
import type { LeafDevProcess } from "../harness/leaf-dev.ts";
import { expect, test } from "./leaf-dev-helper.ts";

interface ProbeReading {
  readonly startup?: unknown;
  readonly console?: readonly unknown[];
  readonly result?: unknown;
  readonly failed?: string;
  readonly recording?: string;
  readonly animations?: readonly {
    readonly kind: string;
    readonly step: string;
    readonly pseudo?: string;
    readonly properties?: readonly string[];
    readonly inputs: number;
    readonly duration: number;
  }[];
}

async function reading(probe: LeafDevProcess, exits = 0): Promise<ProbeReading> {
  expect(await probe.exited, probe.log()).toBe(exits);
  return JSON.parse(probe.stdout().split("\n")[0]!) as ProbeReading;
}

/** The Playwright calls a recorded trace holds. */
function tracedCalls(directory: string): Set<string> {
  const archive = unzipSync(fs.readFileSync(path.join(directory, "trace.zip")));
  const records = Object.entries(archive)
    .filter(([name]) => name.endsWith(".trace"))
    .flatMap(([, bytes]) => strFromU8(bytes).split("\n").filter(Boolean))
    .map((line) => JSON.parse(line) as { type: string; method?: string });
  return new Set(
    records.flatMap(({ type, method }) =>
      type === "before" && method ? [method] : [],
    ),
  );
}

const JOURNEY = `export async function run(page, expect) {
  await page.getByRole("button", { name: "Start" }).click();
  await page.locator("input").fill("A saved journey");
  await expect(page.locator("input")).toHaveValue("A saved journey");
`;
const FAILS = 'throw Object.assign(new Error(), { name: "AssertionError" }); }';

test("a recorded web journey keeps its trace through a failure and a closed page, and opens in the viewer", async ({
  isolatedSession,
  leafDev,
  watchedBrowser,
}) => {
  const { dir } = isolatedSession;
  const server = http.createServer((_request, response) => {
    response.setHeader("content-type", "text/html");
    response.end("<button onclick=\"this.textContent='Done'\">Start</button><input>");
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const record = (name: string, end: string) => {
    const journey = path.join(dir, `${name}.ts`);
    fs.writeFileSync(journey, JOURNEY + end);
    // A name the viewer's address has to encode.
    const output = path.join(dir, `${name} # & é`);
    const args = ["probe", site, "--journey", journey, "--record", output];
    return { probe: leafDev(args), recorded: path.join(output, "head") };
  };
  const video = (directory: string) => path.join(directory, "video.webm");

  const passing = record("passing", 'return page.locator("input").inputValue(); }');
  expect(await reading(passing.probe)).toMatchObject({
    result: "A saved journey",
    recording: passing.recorded,
  });

  const failing = record("failing", FAILS);
  expect((await reading(failing.probe, 1)).failed).toBe("journey: AssertionError");

  // A page closed before it ends leaves no video, not even an earlier run's.
  const stale = path.join(dir, "closing # & é", "head");
  fs.mkdirSync(stale, { recursive: true });
  fs.writeFileSync(video(stale), "a video from the previous run");
  const closing = record("closing", `await page.close(); ${FAILS}`);
  expect((await reading(closing.probe, 1)).failed).toBe("journey: AssertionError");
  server.close();

  for (const { recorded } of [passing, failing, closing]) {
    expect(tracedCalls(recorded)).toContain("fill");
  }
  for (const { recorded } of [passing, failing]) {
    expect(fs.statSync(video(recorded)).size).toBeGreaterThan(1000);
  }
  expect(fs.existsSync(video(closing.recorded))).toBe(false);

  const trace = path.join(passing.recorded, "trace.zip");
  const [address] = await leafDev(["trace-server", trace]).said(/^http:\/\/\S+/m);
  // The viewer is Playwright's own page, which Leaf's watches don't judge.
  const context = await watchedBrowser.unwatched.newContext();
  try {
    const viewer = await context.newPage();
    await viewer.goto(address);
    await expect(viewer.getByText("Click", { exact: true }).first()).toBeVisible();
    const outside = path.join(dir, "passing.ts");
    const denied = await context.request.get(
      new URL(`file?path=${encodeURIComponent(outside)}`, viewer.url()).href,
    );
    expect(denied.status()).toBe(403);
  } finally {
    await context.close();
  }
});

test("a recorded Leaf page starts its trace at the first input, or at the load where it has none", async ({
  isolatedSession,
  leafDev,
}) => {
  const output = path.join(isolatedSession.dir, "stepped");
  const recorded = path.join(output, "head");
  fs.mkdirSync(recorded, { recursive: true });
  const notes = path.join(recorded, "notes.txt");
  fs.writeFileSync(notes, "Keep notes beside the capture");
  const motion = "matchMedia('(prefers-reduced-motion: reduce)').matches";
  const stepped = await reading(
    leafDev(
      ["probe", "review-a-plan", "--do", "press:Tab"].concat([
        "--record",
        output,
        "--js",
        motion,
      ]),
    ),
  );
  expect(stepped).toMatchObject({ console: [], result: false });
  expect(stepped.startup).toBeDefined();
  expect(tracedCalls(recorded)).not.toContain("goto");
  expect(fs.statSync(path.join(recorded, "video.webm")).size).toBeGreaterThan(1000);
  expect(fs.readFileSync(notes, "utf8")).toBe("Keep notes beside the capture");

  const loaded = path.join(isolatedSession.dir, "loaded");
  await reading(leafDev(["probe", "review-a-plan", "--record", loaded]));
  expect(tracedCalls(path.join(loaded, "head"))).toContain("goto");
});

test("probe --animations reports a shadow root's transitions and a page's web animations by step", async ({
  leafDev,
}) => {
  const animations = async (page: string, step: string) => {
    const read = await reading(leafDev(["probe", page, "--animations", "--do", step]));
    expect(read.console).toEqual([]);
    return read.animations!.filter((item) => item.step === step);
  };

  const folding = await animations("worktree-diffs", "click:.lf-diff-fold > summary");
  const turn = folding.find(
    (item) => item.kind === "transition" && item.pseudo === "::before",
  );
  expect(turn).toMatchObject({ properties: ["rotate"] });
  expect(turn!.inputs).toBeGreaterThan(0);
  expect(turn!.duration).toBeGreaterThan(0);

  // An in-page link's arrival tints its destination (dom/motion.ts, `backgroundFlash`).
  const arriving = await animations(
    "deploy-config",
    "click:a[href='#dc-editor:values-production:10']",
  );
  const tint = arriving.find((item) => item.kind === "web");
  expect(tint?.inputs).toBeGreaterThan(0);
  expect(tint?.duration).toBeGreaterThan(0);
});
