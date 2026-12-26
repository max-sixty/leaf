/** Regression tests for `--log` event admission and arm-scoped `server/` isolation. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { readEvents } from "../../../server/records/events.ts";
import { runArmLeaf } from "./arms.ts";
import { REPO_ROOT } from "./repo.ts";
import { admitLogEvents, VisitsLayer, type VisitsServices } from "./visits.ts";

const tempDirs: Array<string> = [];
const makeTemp = () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "leaf-visits-test-"));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

const TestLayer = VisitsLayer.pipe(Layer.provideMerge(BunServices.layer));
const run = <A, E>(eff: Effect.Effect<A, E, VisitsServices>) =>
  Effect.runPromise(eff.pipe(Effect.provide(TestLayer)));

describe("admitLogEvents", () => {
  it("admits comment, reply, and resolve without injecting revision into resolve", async () => {
    const scratch = makeTemp();
    const pageDir = path.join(scratch, "page");
    await run(runArmLeaf(REPO_ROOT, scratch, ["page", "init", pageDir]));
    writeFileSync(
      path.join(pageDir, "index.html"),
      '<!doctype html><html><head><title>Log test</title></head><body><main><p id="gutters">Clear the gutters.</p></main></body></html>\n',
      "utf8",
    );
    await run(
      runArmLeaf(REPO_ROOT, scratch, [
        "page",
        "stamp",
        pageDir,
        "--text",
        "Initial draft",
      ]),
    );

    const logPath = path.join(scratch, "events.jsonl");
    writeFileSync(
      logPath,
      [
        JSON.stringify({
          kind: "comment",
          author: "user",
          revision: 1,
          id: "q",
          text: "Can the gutters wait?",
          anchor: { element: "gutters" },
        }),
        JSON.stringify({
          kind: "reply",
          author: "agent",
          agent: "Codex",
          parent: "q",
          revision: 1,
          text: "Until spring, yes.",
        }),
        JSON.stringify({
          kind: "resolve",
          author: "user",
          thread: "q",
        }),
      ].join("\n") + "\n",
      "utf8",
    );

    await run(admitLogEvents(REPO_ROOT, pageDir, logPath));
    const events = await run(readEvents(pageDir));
    const kinds = events.map((ev) => ev.kind);
    expect(kinds).toContain("comment");
    expect(kinds).toContain("reply");
    expect(kinds).toContain("resolve");
    const resolved = events.find((ev) => ev.kind === "resolve") as Record<
      string,
      unknown
    >;
    expect(resolved["thread"]).toBe("q");
    expect("revision" in resolved).toBe(false);
  });

  it("executes armDir's own server/ modules when admitting against a non-checkout arm", async () => {
    const scratch = makeTemp();
    const fakeArm = path.join(scratch, "base-arm");
    const serverDir = path.join(fakeArm, "server");
    const vendorDir = path.join(serverDir, "vendor");
    mkdirSync(path.join(serverDir, "platform"), { recursive: true });
    mkdirSync(path.join(serverDir, "source"), { recursive: true });
    mkdirSync(path.join(serverDir, "records"), { recursive: true });
    mkdirSync(vendorDir, { recursive: true });

    // Point the synthetic arm's vendor tsconfig at this checkout's vendored Effect bundle.
    const realEffect = path.join(REPO_ROOT, "server", "vendor", "effect.js");
    writeFileSync(
      path.join(vendorDir, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          paths: {
            effect: [realEffect],
            "@effect/platform-bun": [realEffect],
          },
        },
      }),
      "utf8",
    );

    writeFileSync(
      path.join(serverDir, "platform", "file-lock.ts"),
      'import { Layer } from "effect";\nexport const FileLock = { layer: Layer.empty };\n',
      "utf8",
    );
    writeFileSync(
      path.join(serverDir, "source", "revisions.ts"),
      'import { Layer } from "effect";\nexport const RevisionCache = { layer: Layer.empty };\nexport const latestRevision = () => 1;\n',
      "utf8",
    );
    const markerPath = path.join(scratch, "admitted-by-base-arm.json");
    writeFileSync(
      path.join(serverDir, "records", "transaction.ts"),
      `import fs from "node:fs";
import { Effect } from "effect";
export const withPageTransaction = (pageDir, _opts, fn) =>
  Effect.gen(function* () {
    const seen = [];
    const tx = {
      events: [{ kind: "revision", revision: 1 }],
      appendAdmitted: (event) =>
        Effect.sync(() => {
          seen.push(event);
          return { record: event };
        }),
    };
    yield* fn(tx);
    fs.writeFileSync(${JSON.stringify(markerPath)}, JSON.stringify({ pageDir, seen }));
  });
`,
      "utf8",
    );

    const pageDir = path.join(scratch, "page");
    mkdirSync(pageDir, { recursive: true });
    const logPath = path.join(scratch, "log.jsonl");
    writeFileSync(
      logPath,
      `${JSON.stringify({ kind: "resolve", author: "user", thread: "q" })}\n`,
      "utf8",
    );

    await run(admitLogEvents(fakeArm, pageDir, logPath));
    const recorded = JSON.parse(readFileSync(markerPath, "utf8")) as {
      readonly pageDir: string;
      readonly seen: ReadonlyArray<Record<string, unknown>>;
    };
    expect(recorded.pageDir).toBe(pageDir);
    expect(recorded.seen).toEqual([
      { kind: "resolve", author: "user", thread: "q" },
    ]);
  });
});
