/**
 * `leaf-dev preview` as a runner starts and stops it: what a signal leaves behind,
 * what runs beside it, and the two previews `--base` owns.
 */
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { ConfigProvider, Effect, Layer } from "effect";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Claims } from "../../../server/agents/claims.ts";
import { serverPidsFor } from "../../../server/agents/journeys-test-helpers.ts";
import { FileLock } from "../../../server/platform/file-lock.ts";
import { readEvents } from "../../../server/records/events.ts";
import { withPageTransaction } from "../../../server/records/transaction.ts";
import { StateHome } from "../../../server/storage/state-home.ts";
import {
  type LeafDevProcess,
  spawnLeafDev,
} from "../../../tests/e2e/harness/leaf-dev.ts";
import { runLeaf } from "../../../tests/e2e/harness/serve.ts";
import {
  createIsolatedSession,
  type IsolatedSession,
  SERVED_TIMEOUT_MS,
} from "../../../tests/e2e/harness/session.ts";
import { copyWorkingTree } from "../lib/arms.ts";
import { REPO_ROOT } from "../lib/repo.ts";
import { PreviewLiveLayer, type PreviewServices } from "./_preview/service.ts";

const STACK_FRAME = /^\s+at .+:\d+:\d+\)?$/m;
const SOURCE = `<!doctype html><html><head><title>Plan</title></head><body><main><p id="p">Initial source</p></main></body></html>`;

let session: IsolatedSession;
let started: Array<LeafDevProcess>;
beforeEach(() => {
  session = createIsolatedSession();
  session.env["LEAF_PREVIEWS_ROOT"] = path.join(session.dir, "previews");
  writeFileSync(path.join(session.dir, "layer.json"), "[]\n");
  writeFileSync(path.join(session.dir, "plan.html"), SOURCE);
  started = [];
});
afterEach(async () => {
  for (const run of started) await run.stop();
  session.cleanup();
});

const at = (...parts: ReadonlyArray<string>): string =>
  path.join(session.dir, ...parts);

const leafDev = (...args: ReadonlyArray<string>): LeafDevProcess => {
  const run = spawnLeafDev(args, session.env);
  started.push(run);
  return run;
};

const owner = (): string => session.env["CLAUDE_CODE_SESSION_ID"]!;
const leaf = (
  args: ReadonlyArray<string>,
  { env = session.env, input }: { env?: NodeJS.ProcessEnv; input?: string } = {},
): Promise<string> => runLeaf(args, env, input === undefined ? {} : { input });

const plan = (): ReadonlyArray<string> => ["preview", "--source", at("plan.html")];

/** A preview's URL, once it is watching. */
const serving = async (run: LeafDevProcess): Promise<string> =>
  (await run.said(/^(http:\/\/\S+)\n[^]*^Watching /m))[1]!;

const live = <A, E>(effect: Effect.Effect<A, E, PreviewServices>): Promise<A> =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        PreviewLiveLayer.pipe(
          Layer.provideMerge(
            ConfigProvider.layer(ConfigProvider.fromEnvRecord(session.env)),
          ),
        ),
      ),
    ),
  );

const claimant = (pageDir: string): Promise<string | undefined> =>
  live(Claims.use((c) => c.read(pageDir)).pipe(Effect.map((held) => held?.claim.id)));
const comments = async (pageDir: string) =>
  (await live(readEvents(pageDir))).flatMap((event) =>
    event.kind === "comment" ? [event.text] : [],
  );
const comment = (pageDir: string, words: string) =>
  live(
    withPageTransaction(pageDir, {}, (tx) =>
      tx.appendAdmitted({ kind: "comment", author: "user", revision: 1, text: words }),
    ),
  );
const serverPids = (pageDir: string) => live(serverPidsFor(pageDir));
/** What the preview's address answers, or null where nothing listens. */
const status = (url: string): Promise<number | null> =>
  fetch(url).then(
    (answer) => answer.status,
    () => null,
  );
const text = async (url: string): Promise<string> => (await fetch(url)).text();
/** The stylesheet a preview's page links, which holds the runtime's `base.css`. */
const theme = async (url: string): Promise<string> => {
  const [, href] = (await text(url)).match(/href="([^"]+\/theme\.css)"/)!;
  const sheet = new URL(href!, url);
  sheet.search = new URL(url).search;
  return text(sheet.href);
};
const within = { timeout: SERVED_TIMEOUT_MS };

describe("a preview's process", () => {
  it.each([
    ["SIGINT", 130],
    ["SIGTERM", 143],
  ] as const)(
    "stops its claimed server and keeps its log on %s",
    async (signal, exits) => {
      const run = leafDev(...plan(), "--user");
      const url = await serving(run);
      const pageDir = at("previews", "plan-user");
      expect(await status(url)).toBe(200);
      expect(await serverPids(pageDir)).toHaveLength(1);

      expect(await run.stop(signal), run.log()).toBe(exits);
      expect(await status(url)).toBe(null);
      // The session's process outlasts its last page by a moment.
      await expect.poll(() => serverPids(pageDir), within).toEqual([]);
      expect(await claimant(pageDir)).toBeUndefined();
      expect(existsSync(path.join(pageDir, "events.jsonl"))).toBe(true);
      expect(run.log()).not.toMatch(STACK_FRAME);
    },
  );

  it("leaves no server when stopped while one starts", async () => {
    const run = leafDev(...plan(), "--user");
    const pageDir = at("previews", "plan-user");
    // The server runs in a session of its own, which the group's signal doesn't reach.
    await expect.poll(() => serverPids(pageDir), within).toHaveLength(1);
    await run.stop();
    await expect.poll(() => serverPids(pageDir), within).toEqual([]);
  });

  it("goes on serving, unchanged, while the same slot is exported", async () => {
    const run = leafDev(...plan(), "--slot", "held");
    const url = await serving(run);
    const files = () =>
      ["index.html", "events.jsonl"].map((name) =>
        readFileSync(at("previews", "held", name), "utf8"),
      );
    const before = files();

    const exporting = leafDev(...plan(), "--slot", "held", "--export");
    expect(await exporting.exited, exporting.log()).toBe(0);
    const exported = exporting.stdout().trimEnd().split("\n").at(-1)!;
    expect(path.basename(exported)).toBe("example-plan-held.html");
    expect(readFileSync(exported, "utf8")).toContain("Initial source");
    expect(await text(url)).toContain("Initial source");
    expect(files()).toEqual(before);
  });

  it("keeps a plain page's comments out of the session, and starts its slot afresh", async () => {
    const first = leafDev(...plan());
    await serving(first);
    const pageDir = at("previews", "plan");
    const prompted = () =>
      leaf(["hook", "--harness", "claude-code"], {
        input: JSON.stringify({
          hook_event_name: "UserPromptSubmit",
          session_id: owner(),
        }),
      });
    await comment(pageDir, "Only a probe");
    expect(await claimant(pageDir)).toBeUndefined();
    expect(await prompted()).toBe("");
    await leaf(["page", "claim", pageDir]);
    expect(await prompted()).toContain(pageDir);

    // A stopped preview's log stays to read until the next start.
    await first.stop();
    expect(await comments(pageDir)).toEqual(["Only a probe"]);
    await serving(leafDev(...plan()));
    expect(await comments(pageDir)).toEqual([]);
    expect(await claimant(pageDir)).toBeUndefined();
  });

  it("brings a dead --user server back at its address, and leaves the page to a session that takes it", async () => {
    const run = leafDev(...plan(), "--user");
    const url = await serving(run);
    const pageDir = at("previews", "plan-user");
    const [killed] = await serverPids(pageDir);
    process.kill(killed!, "SIGKILL");
    const replacements = async () =>
      (await serverPids(pageDir)).filter((pid) => pid !== killed);
    await expect.poll(replacements, within).toHaveLength(1);
    await expect.poll(() => status(url), within).toBe(200);

    await leaf(["page", "claim", pageDir], {
      env: { ...session.env, CLAUDE_CODE_SESSION_ID: "successor" },
    });
    try {
      expect(await run.exited, run.log()).toBe(0);
      expect(await claimant(pageDir)).toBe("successor");
      expect(await status(url)).toBe(200);
    } finally {
      await leaf(["server", "stop", pageDir]);
    }
  });

  it("ends a --user preview and its server when the session ends", async () => {
    const run = leafDev(...plan(), "--user");
    const url = await serving(run);
    await leaf(["session", "end", owner()]);
    expect(await run.exited, run.log()).toBe(0);
    expect(await status(url)).toBe(null);
    expect(await claimant(at("previews", "plan-user"))).toBeUndefined();
  });

  it("carries a --user page's claim, feedback and waiting session through runtime and server edits", async () => {
    const runtime = at("runtime");
    await live(copyWorkingTree(runtime));
    symlinkSync(
      path.join(REPO_ROOT, "node_modules"),
      path.join(runtime, "node_modules"),
    );
    // Leaf takes a copy outside Git for an install, whose code never changes.
    for (const args of [
      ["init", "--quiet"],
      ["add", "--all"],
      [
        ...["-c", "user.name=Leaf", "-c", "user.email=leaf@example.com"],
        ...["commit", "--quiet", "--no-verify", "--message", "Runtime"],
      ],
    ]) {
      execFileSync("git", ["-C", runtime, ...args]);
    }
    const args = [...plan(), "--user", "--runtime", runtime];
    const run = leafDev(...args);
    const url = await serving(run);
    const pageDir = at("previews", "plan-user");
    expect(await claimant(pageDir)).toBe(owner());

    // The session's hooks run the runtime's own Leaf, and so does its wait.
    const waiting = Bun.spawn([path.join(runtime, "bin", "leaf"), "wait"], {
      env: session.env,
    });
    try {
      const watching = () =>
        live(
          Effect.gen(function* () {
            const lease = (yield* StateHome).sessionLeasePath(owner(), "wait");
            return yield* (yield* FileLock).probeHeld(lease);
          }),
        );
      await expect.poll(watching, within).toBe(true);

      appendFileSync(
        path.join(runtime, "browser", "base.css"),
        "\nh1 { color: navy; }\n",
      );
      await run.said(/^Updated plan$/m);
      expect(await theme(url)).toMatch(/h1\s*\{\s*color:\s*navy/);
      expect(await status(url)).toBe(200);
      expect(await claimant(pageDir)).toBe(owner());
      expect(waiting.exitCode).toBeNull();

      await comment(pageDir, "still there?");
      expect(await new Response(waiting.stdout).text()).toContain("still there?");
      expect(await waiting.exited).toBe(0);
    } finally {
      waiting.kill();
      await waiting.exited;
    }

    // The watcher has loaded the server's code, so a change to it waits for a restart.
    appendFileSync(
      path.join(runtime, "server", "source", "revisions.ts"),
      "\n// Edited\n",
    );
    await run.said(/restart this preview/);
    expect(await status(url)).toBe(200);
    await run.stop();
    expect(await status(url)).toBe(null);

    const resumed = leafDev(...args);
    expect(await serving(resumed)).toBe(url);
    expect(await comments(pageDir)).toEqual(["still there?"]);
    writeFileSync(at("plan.html"), SOURCE.replace("Initial source", "Edited source"));
    await expect.poll(() => text(url), within).toContain("Edited source");

    // Ownership can end while a runtime edit waits for the page transaction.
    await live(
      FileLock.use((locks) =>
        locks.withLock(path.join(pageDir, "events.jsonl"), () =>
          Effect.promise(async () => {
            appendFileSync(
              path.join(runtime, "browser", "base.css"),
              "\nh1 { color: teal; }\n",
            );
            await leaf(["session", "end", owner()]);
          }),
        ),
      ),
    );
    expect(await resumed.exited, resumed.log()).toBe(0);
    await expect.poll(() => serverPids(pageDir), within).toEqual([]);
    expect(await claimant(pageDir)).toBeUndefined();
    expect(
      await live(
        FileLock.use((locks) => locks.probeHeld(at("previews", "plan-user.lock"))),
      ),
    ).toBe(false);
  });
});

describe("preview --base", () => {
  it.each([
    ["plain", []],
    ["user", ["--user"]],
  ])(
    "follows one source in both arms, and ends both together (%s)",
    async (_name, flags) => {
      const run = leafDev(...plan(), "--base", "HEAD", ...flags);
      const urls = [
        (await run.said(/^base: (http:\/\/\S+)$/m))[1]!,
        (await run.said(/^head: (http:\/\/\S+)$/m))[1]!,
      ];
      for (const url of urls) expect(await text(url)).toContain("Initial source");
      writeFileSync(at("plan.html"), SOURCE.replace("Initial source", "Shared edit"));
      for (const url of urls) {
        await expect.poll(() => text(url), within).toContain("Shared edit");
      }

      if (flags.length > 0) {
        // Only the head's page is the session's, and stopping one arm ends the other.
        const slots = readdirSync(at("previews")).filter(
          (name) => !name.endsWith(".lock"),
        );
        const [base, head] = ["-base", "-head"].map((arm) =>
          at(
            "previews",
            slots.find((name) => name.endsWith(arm))!,
          ),
        );
        expect(await claimant(base!)).toBeUndefined();
        expect(await claimant(head!)).toBe(owner());
        await leaf(["server", "stop", base!]);
        await run.exited;
      } else {
        await run.stop();
      }
      for (const url of urls) expect(await status(url)).toBe(null);
    },
  );
});
