/** Regression tests for `--log` event admission and arm-scoped `server/` isolation. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { readEvents } from "../../../server/records/events.ts";
import { armMissingMedia, armRecords } from "./arm-records.ts";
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

const createSyntheticArm = (scratch: string, markerPath: string): string => {
  const fakeArm = path.join(scratch, "base-arm");
  const serverDir = path.join(fakeArm, "server");
  const vendorDir = path.join(serverDir, "vendor");
  mkdirSync(path.join(serverDir, "platform"), { recursive: true });
  mkdirSync(path.join(serverDir, "source"), { recursive: true });
  mkdirSync(path.join(serverDir, "records"), { recursive: true });
  mkdirSync(vendorDir, { recursive: true });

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
    path.join(serverDir, "source", "urls.ts"),
    'export const MEDIA_DIR = "media";\n',
    "utf8",
  );
  writeFileSync(
    path.join(serverDir, "source", "html.ts"),
    "export const parseSourceDocument = (html) => ({ html });\n",
    "utf8",
  );
  writeFileSync(
    path.join(serverDir, "source", "layer.ts"),
    'import { Effect } from "effect";\nexport const readPageCandidate = () => Effect.succeed({ protocol: 94 });\n',
    "utf8",
  );
  writeFileSync(
    path.join(serverDir, "source", "revisions.ts"),
    `import { Effect, Layer } from "effect";
export const RevisionCache = { layer: Layer.empty };
export const latestRevision = (events) =>
  events.findLast((e) => e.kind === "revision")?.revision ?? null;
export const captureCandidateArtifact = (_pageDir, doc) =>
  doc.html.includes("/media/base-only.png")
    ? Effect.fail({
        _tag: "RefusedError",
        findings: [{ code: "missing-media", values: { ref: "/media/base-only.png" } }],
      })
    : Effect.succeed({});
`,
    "utf8",
  );
  writeFileSync(
    path.join(serverDir, "records", "observations.ts"),
    `import fs from "node:fs";
import { Effect } from "effect";
export const appendObservations = (pageDir, observations) =>
  Effect.sync(() => {
    const data = fs.existsSync(${JSON.stringify(markerPath)})
      ? JSON.parse(fs.readFileSync(${JSON.stringify(markerPath)}, "utf8"))
      : {};
    data.observations = [...(data.observations ?? []), ...observations];
    data.obsPageDir = pageDir;
    fs.writeFileSync(${JSON.stringify(markerPath)}, JSON.stringify(data));
  });
`,
    "utf8",
  );
  writeFileSync(
    path.join(serverDir, "records", "transaction.ts"),
    `import fs from "node:fs";
import { Effect } from "effect";
export const withPageTransaction = (pageDir, _opts, fn) =>
  Effect.gen(function* () {
    const events = [{ kind: "revision", revision: 1, seq: 1 }];
    const seen = [];
    const tx = {
      events,
      cursor: 0,
      appendAdmitted: (event) =>
        Effect.sync(() => {
          seen.push(event);
          events.push({ ...event, seq: events.length + 1 });
          return { record: event };
        }),
    };
    const result = yield* fn(tx);
    const data = fs.existsSync(${JSON.stringify(markerPath)})
      ? JSON.parse(fs.readFileSync(${JSON.stringify(markerPath)}, "utf8"))
      : {};
    data.pageDir = pageDir;
    data.seen = [...(data.seen ?? []), ...seen];
    fs.writeFileSync(${JSON.stringify(markerPath)}, JSON.stringify(data));
    return result;
  });
`,
    "utf8",
  );
  return fakeArm;
};

describe("admitLogEvents & arm-scoped server helpers", () => {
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

  it("runs seed admission (stamped + ack), observations, --log, and missing-media via armDir's own server/", async () => {
    const scratch = makeTemp();
    const markerPath = path.join(scratch, "admitted-by-base-arm.json");
    const fakeArm = createSyntheticArm(scratch, markerPath);
    const pageDir = path.join(scratch, "page");
    mkdirSync(pageDir, { recursive: true });

    // 1. Candidate media check uses armDir's server/source/layer.ts + revisions.ts.
    const missing = await run(
      armMissingMedia({
        armDir: fakeArm,
        pageDir,
        documents: ['<img src="/media/base-only.png">'],
      }),
    );
    expect(missing).toEqual(["base-only.png"]);

    // 2. Stamped seed admission stops before revision 2 and returns the admitted count.
    const admittedV1 = await run(
      armRecords({
        armDir: fakeArm,
        pageDir,
        events: [
          { kind: "comment", author: "user", revision: 1, id: "c1", text: "v1" },
          { kind: "comment", author: "user", revision: 2, id: "c2", text: "v2" },
        ],
        logPath: "seed.jsonl",
        stamped: true,
        acknowledge: false,
      }),
    );
    expect(admittedV1).toBe(1);

    // 3. Final seed pass acknowledges through the newest seq and records observations.
    const admittedFinal = await run(
      armRecords({
        armDir: fakeArm,
        pageDir,
        observations: [{ source: "developer", type: "run_context" }],
        events: [{ kind: "resolve", author: "user", thread: "c1" }],
        logPath: "seed.jsonl",
        stamped: false,
        acknowledge: true,
      }),
    );
    expect(admittedFinal).toBe(1);

    const recorded = JSON.parse(readFileSync(markerPath, "utf8")) as {
      readonly pageDir: string;
      readonly obsPageDir: string;
      readonly observations: ReadonlyArray<Record<string, unknown>>;
      readonly seen: ReadonlyArray<Record<string, unknown>>;
    };
    expect(recorded.pageDir).toBe(pageDir);
    expect(recorded.obsPageDir).toBe(pageDir);
    expect(recorded.observations).toEqual([
      { source: "developer", type: "run_context" },
    ]);
    expect(recorded.seen).toEqual([
      { kind: "comment", author: "user", revision: 1, id: "c1", text: "v1" },
      { kind: "resolve", author: "user", thread: "c1" },
      { kind: "ack", author: "page", through: 2 },
    ]);
  });
});
