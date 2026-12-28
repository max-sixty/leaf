/** What arm-scoped admission and media discovery do with a real page's log and layer. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readEvents } from "../../../server/records/events.ts";
import { armMissingMedia, armRecords } from "./arm-records.ts";
import { copyWorkingTree, runArmLeaf } from "./arms.ts";
import { runChecked } from "./process.ts";
import { REPO_ROOT } from "./repo.ts";

let scratch: string;
let pageDir: string;
beforeEach(() => {
  scratch = mkdtempSync(path.join(os.tmpdir(), "leaf-arm-records-"));
  pageDir = path.join(scratch, "page");
});
afterEach(() => rmSync(scratch, { recursive: true, force: true }));

const leaf = (...args: ReadonlyArray<string>) =>
  Effect.runPromise(
    runArmLeaf(REPO_ROOT, scratch, args).pipe(Effect.provide(BunServices.layer)),
  );
const events = () =>
  Effect.runPromise(readEvents(pageDir).pipe(Effect.provide(BunServices.layer)));

const comment = {
  kind: "comment",
  author: "user",
  revision: 1,
  id: "c",
  text: "Why?",
  anchor: { element: "p" },
};
const stray = { kind: "resolve", author: "user", id: "bad", thread: "absent" };

describe("armRecords", () => {
  beforeEach(async () => {
    await leaf("page", "init", "--no-packages", pageDir);
    writeFileSync(
      path.join(pageDir, "index.html"),
      "<!doctype html><html><head><title>Log</title></head><body><main><p id='p'>Body.</p></main></body></html>",
    );
    await leaf("page", "stamp", pageDir, "--text", "Draft");
  });

  it("acknowledges the newest event when asked", async () => {
    const request = { armDir: REPO_ROOT, pageDir };
    expect(await armRecords({ ...request, events: [comment] })).toBe(1);
    const newest = (await events()).at(-1)!;
    expect(newest).toMatchObject({ kind: "comment", id: "c" });
    expect(await armRecords({ ...request, acknowledge: true })).toBe(0);
    expect((await events()).at(-1)).toMatchObject({
      kind: "ack",
      author: "page",
      through: newest.seq,
    });
  });

  it("names the refused event, and the log it came from where there is one", async () => {
    const request = { armDir: REPO_ROOT, pageDir, events: [stray] };
    await expect(armRecords(request)).rejects.toThrow(/^event "bad" refused: /);
    await expect(armRecords({ ...request, logPath: "seed.jsonl" })).rejects.toThrow(
      /^admitting seed\.jsonl: event "bad" refused: /,
    );
  });
});

describe("armMissingMedia", () => {
  it("refuses a page without a layer rather than reporting nothing missing", async () => {
    await expect(
      armMissingMedia({
        armDir: REPO_ROOT,
        pageDir,
        documents: ["<p>Words</p>"],
      }),
    ).rejects.toThrow(
      `no layer.json in ${pageDir}; run \`leaf page init ${pageDir}\` first`,
    );
  });
});

describe("loadArm", () => {
  it("loads an arm outside the checkout with the packages it ships", async () => {
    const arm = path.join(scratch, "arm");
    const load =
      `const { loadArm } = await import(${JSON.stringify(path.join(REPO_ROOT, "dev/ts/lib/arm-records.ts"))});` +
      `const { LiveAgentsLayer } = await loadArm(${JSON.stringify(arm)}, "agents/live-layer.ts");` +
      `console.log(typeof LiveAgentsLayer);`;
    // As `eval run` starts Promptfoo, but for `--no-install`: Bun would otherwise hide
    // an unresolved package by downloading one.
    const said = await Effect.runPromise(
      copyWorkingTree(arm, ["server", "browser"]).pipe(
        Effect.andThen(
          runChecked(process.execPath, ["--bun", "--no-install", "-e", load]),
        ),
        Effect.provide(BunServices.layer),
      ),
    );
    expect(said.trim()).toBe("object");
  });
});
