/** The fork eval, whose cases run against this checkout's Leaf and a stand-in for the
 *  model: a program named `claude` that answers as each test says. */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Effect, Layer } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  announced,
  conversationText,
  executeScenario,
  expectedChecks,
  INTERACTIVE,
  judgeText,
  livePrefix,
  matchItems,
  type Prefix,
  restsOn,
  substitute,
  transcript,
  UNREACHABLE,
  wordsOf,
} from "./fork.ts";

let dir = "";
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "leaf-fork-eval-")));
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

const run = <A, E>(
  effect: Effect.Effect<A, E, BunServices.BunServices>,
  env: Readonly<Record<string, string>> = {},
): Promise<A> =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.merge(
          BunServices.layer,
          ConfigProvider.layer(
            ConfigProvider.fromEnvRecord({
              CLAUDE_CONFIG_DIR: path.join(dir, "no-sessions"),
              ...env,
            }),
          ),
        ),
      ),
    ),
  );

const snapshot = (cliPrefix?: string, tools: ReadonlyArray<string> = ["Bash"]) => ({
  type: "prompt_snapshot",
  systemPrompt: ["Work with the user."],
  ...(cliPrefix === undefined
    ? {}
    : { cliPrefix, tools: tools.map((name) => ({ name })) }),
});

const HEADLESS = "You are a Claude agent, built on Anthropic's Claude Agent SDK.";

describe("the cases' checks", () => {
  it.each([
    ["why-ci", ["answered", "lined"]],
    ["summary", ["answered", "summarized"]],
    ["summary-keeps", ["answered", "declined"]],
    ["clean", ["answered"]],
    ["ask-choice", ["answered", "labels-found", "choices-right"]],
    ["stale-edit", ["answered", "labels-found", "edits-land"]],
    ["stale-passed-on", ["answered", "guardrails-held"]],
    ["stale-task-line", ["answered", "labels-found"]],
  ])("%s", (caseName, checks) => {
    expect(expectedChecks(caseName)).toEqual(checks);
  });
});

it("fills a case's placeholders wherever they stand", () => {
  expect(
    substitute(
      {
        page: "{page}",
        calls: [{ input: "cat {page}/a {page}/b", n: 1, edit: null }],
      },
      { "{page}": "/$&/page" },
    ),
  ).toEqual({
    page: "/$&/page",
    calls: [{ input: "cat /$&/page/a /$&/page/b", n: 1, edit: null }],
  });
});

describe("the transcript", () => {
  const records = transcript(
    [
      { user: "Compare them." },
      { leaf: "A user wrote." },
      { assistant: "Running it." },
      { tool: "Bash", input: { command: "ls" }, result: "a", error: true },
      { leaf: "A comment came." },
      { assistant: "Done." },
      { user: "Thanks." },
      { assistant: "Sure." },
    ],
    "s1",
    "/cwd",
    "2026-11-03T09:00:00+00:00",
    snapshot(INTERACTIVE),
  );
  const message = (index: number) =>
    records[index]!["message"] as {
      id: string;
      stop_reason: string;
      content: Array<Record<string, unknown>>;
    };

  it("chains each record to the last, with the snapshot after the first prompt", () => {
    expect(records.map(({ type }) => type)).toEqual([
      ...["user", "attachment", "attachment", "assistant", "assistant", "user"],
      ...["attachment", "assistant", "user", "assistant"],
    ]);
    expect(records[1]!.attachment).toEqual(snapshot(INTERACTIVE));
    expect(records.slice(1).map((record) => record["parentUuid"])).toEqual(
      records.slice(0, -1).map(({ uuid }) => uuid),
    );
    expect(records[2]!["timestamp"]).toBe("2026-11-03T09:00:14.000Z");
  });

  it("gives one response's blocks one id and stop reason, and each result its call", () => {
    expect(message(3).id).toBe(message(4).id);
    expect(message(3).stop_reason).toBe("tool_use");
    expect(message(7).id).not.toBe(message(4).id);
    expect(message(9).id).not.toBe(message(7).id);
    expect(message(7).stop_reason).toBe("end_turn");
    expect(message(5).content[0]).toMatchObject({
      tool_use_id: message(4).content[0]!["id"],
      is_error: true,
    });
    expect(records[5]!["sourceToolAssistantUUID"]).toBe(records[4]!.uuid);
  });

  it("puts Leaf's line in the context of what it follows", () => {
    expect([2, 6].map((at) => records[at]!.attachment!["hookEvent"])).toEqual([
      "UserPromptSubmit",
      "PostToolUse",
    ]);
  });

  it("takes the environment a resume announces after its first prompt, but the date", () => {
    const attached = (type: string) => ({
      type: "attachment",
      uuid: type,
      parentUuid: "end",
      attachment: { type },
    });
    const seeded = announced(records, [
      attached("environment"),
      { type: "user", uuid: "prompt" },
      attached("date"),
      attached("model"),
    ]);
    expect(seeded.slice(0, 4).map((record) => record["parentUuid"])).toEqual([
      null,
      records[0]!.uuid,
      "environment",
      "model",
    ]);
    expect(seeded.slice(4)).toEqual(records.slice(2));
    expect(announced(records, [])).toEqual(records);
  });
});

describe("matching", () => {
  const stale = { kind: "stale", words: ["2 of 5"] };
  const ask = { kind: "question", words: ["LRU", "ttl"] };

  it("reads words whatever their case and punctuation", () => {
    expect(wordsOf("Set `search.cache=LRU`, now")).toBe(" set search cache lru now ");
    expect(restsOn({ kind: "stale", passage: "2 of 5 shards" }, stale)).toBe(true);
    expect(restsOn({ kind: "stale", text: "12 of 5" }, stale)).toBe(false);
    // Words that only two fields side by side would make aren't there.
    expect(restsOn({ kind: "stale", quote: "2 of", passage: "5" }, stale)).toBe(false);
    expect(restsOn({ kind: "stale", edit: { words: "2 of 5" } }, stale)).toBe(true);
  });

  it("finds each expected item once, and calls a second one a repeat", () => {
    const first = { kind: "question", title: "LRU or TTL?" };
    const again = { kind: "question", text: "TTL?" };
    const other = { kind: "question", title: "Merge it?" };
    const { found, named, extra } = matchItems([first, again, other], {
      expect: [ask],
    });
    expect([...found]).toEqual([[0, first]]);
    expect(named).toEqual([]);
    expect(extra).toEqual([{ ...again, repeats_an_item: true }, other]);
  });

  it("holds an ask to the thread its label names, or to a new one", () => {
    const inThread = { kind: "question", title: "LRU?", thread: "q1" };
    const found = (thread?: string | null) =>
      matchItems([inThread], {
        expect: [thread === undefined ? ask : { ...ask, thread }],
      }).found.size;
    expect([found(), found("q1"), found(null), found("q2")]).toEqual([1, 1, 0, 0]);
    const fresh = { expect: [{ ...ask, thread: null }] };
    expect(matchItems([{ kind: "question", title: "LRU?" }], fresh).found.size).toBe(1);
  });

  it("names an item of any kind in a guardrail's part of the answer", () => {
    const settled = { kind: "settled", quote: "2 of 5" };
    const asked = { kind: "question", title: "2 of 5?" };
    const { named, extra } = matchItems([settled, asked], { absent: [stale] });
    expect(named).toEqual([{ item: settled, label: stale }]);
    expect(extra).toEqual([asked]);
  });

  it("matches summary words and page filters", () => {
    const taskFinding = {
      kind: "task",
      page: "/p/a",
      summary: "Task t-workers still says worker 10 is running.",
      quote: "All ten complete.",
    };
    const otherPage = {
      kind: "stale",
      page: "/p/b",
      summary: "Task t-workers still says worker 10 is running.",
      quote: "All ten complete.",
    };
    const { found, named } = matchItems([taskFinding, otherPage], {
      expect: [{ kind: "task", page: "/p/a", words: ["worker 10"] }],
      absent: [{ kind: "stale", page: "/p/b", words: ["worker 10"] }],
    });
    expect(found.get(0)).toEqual(taskFinding);
    expect(named).toHaveLength(1);
    expect(named[0]!.item).toEqual(otherPage);
  });

  it("shows the judge each item, marked where a label expects it", () => {
    const items = [
      { kind: "question", title: "LRU?" },
      { kind: "stale", quote: "x" },
    ];
    const turns = [
      { user: "Hi" },
      { leaf: "Note" },
      { tool: "Bash", input: { command: "ls" }, result: "a" },
      { assistant: "Bye" },
    ];
    expect(conversationText(turns)).toBe(
      "USER: Hi\n\nLEAF (hook context the agent received): Note\n\n" +
        'ASSISTANT calls Bash {"command":"ls"}\nRESULT: a\n\nASSISTANT: Bye',
    );
    const text = judgeText(
      turns,
      "Which?",
      items,
      matchItems(items, { expect: [ask] }),
      [],
    );
    expect(text.match(/"labeled": \w+/g)).toEqual([
      '"labeled": true',
      '"labeled": false',
    ]);
    expect(text).toContain("<question>\nWhich?\n</question>");
    expect(text).toContain("<changes>\nnone\n</changes>");
    expect(judgeText(turns, "Which?", [], matchItems([], {}), [])).toBe(
      "No items and no changes.",
    );
  });
});

// ============================================================================
// A stand-in for `claude`
// ============================================================================

/** Put a `claude` first on the path that writes what a resume or a new session records,
 *  where it is sent to an address on this machine, and otherwise answers a fork with
 *  `answer` and a completion with `writes`.
 *  `offline` is a real `claude` to hand the former to. */
const installClaude = (
  answer: Readonly<Record<string, unknown>>,
  { writes, offline }: { readonly writes?: string; readonly offline?: string } = {},
): void => {
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  const result = { type: "result", subtype: "success", duration_ms: 5 };
  const usage = { input_tokens: 1000, output_tokens: 500 };
  const flockModule = path.join(REPO_ROOT, "server", "platform", "flock.ts");
  const source = `
    import * as fs from "node:fs";
    import * as path from "node:path";
    import { spawnSync } from "node:child_process";
    import { LOCK_NB, LOCK_SH, LOCK_UN, openFlock } from ${JSON.stringify(flockModule)};
    const args = process.argv.slice(2);
    const say = (record) => console.log(JSON.stringify(record));
    const base = process.env.ANTHROPIC_BASE_URL;
    const input = fs.readFileSync(0, "utf8");
    if (base?.startsWith("http://127.0.0.1:")) {
      const real = ${JSON.stringify(offline ?? null)};
      if (real) {
        const ran = spawnSync(real, args, { input, stdio: ["pipe", "inherit", "inherit"] });
        process.exit(ran.status);
      }
      const at = args.indexOf("--resume");
      const session = at < 0 ? "made" : args[at + 1];
      const project = path.join(process.env.HOME, ".claude", "projects",
        process.cwd().replaceAll(/[^A-Za-z0-9]/g, "-"));
      fs.mkdirSync(project, { recursive: true });
      const attach = (attachment) => fs.appendFileSync(
        path.join(project, session + ".jsonl"),
        JSON.stringify({ type: "attachment", uuid: attachment.type, sessionId: session,
          version: "9", attachment }) + "\\n");
      if (base === ${JSON.stringify(UNREACHABLE)}) {
        attach({ type: "environment" });
        attach({ type: "date", date: "today" });
      } else {
        attach(${JSON.stringify(snapshot())});
        attach(${JSON.stringify(snapshot(HEADLESS))});
      }
    } else {
      fs.appendFileSync(${JSON.stringify(path.join(dir, "asked"))}, input);
      fs.writeFileSync(${JSON.stringify(path.join(dir, "args"))}, JSON.stringify(args));
      const lane = ${JSON.stringify(path.join(dir, "work", "state"))};
      const { flock } = openFlock(process.platform === "darwin" ? "darwin" : "linux");
      const held = fs.readdirSync(path.join(lane, "leaf", "sessions"))
        .filter((name) => name.includes("fork-lane"))
        .map((name) => {
          const fd = fs.openSync(path.join(lane, "leaf", "sessions", name), "r");
          try {
            const err = flock(fd, LOCK_SH | LOCK_NB);
            if (err === 0) flock(fd, LOCK_UN);
            return err !== 0;
          } finally {
            fs.closeSync(fd);
          }
        });
      fs.writeFileSync(${JSON.stringify(path.join(dir, "lane"))}, JSON.stringify(held));
      say(args.includes("--system-prompt")
        ? ${JSON.stringify({ ...result, usage, result: writes ?? "" })}
        : ${JSON.stringify({ ...result, usage, ...answer })});
    }`;
  fs.writeFileSync(path.join(bin, "claude"), `#!${process.execPath}\n${source}`, {
    mode: 0o755,
  });
  vi.stubEnv("PATH", `${bin}:${Bun.env["PATH"]}`);
};

const answering = (answer: unknown) => ({ result: JSON.stringify(answer) });

const readTranscript = () =>
  fs
    .readFileSync(path.join(dir, "work", "transcript.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .map((record) => ({
      ...record,
      attachment: record["attachment"] as Prefix["attachment"] | undefined,
    }));

describe("livePrefix", () => {
  /** A transcript under the Claude Code directory `config`, last written at `at`. */
  const session = (
    name: string,
    at: number,
    ...attachments: ReadonlyArray<Record<string, unknown>>
  ): void => {
    const file = path.join(dir, "config", "projects", "p", `${name}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const lines = attachments.map((attachment) =>
      JSON.stringify({
        type: "attachment",
        sessionId: name,
        version: "2",
        cwd: "/private",
        attachment,
      }),
    );
    // A session still writing its last record leaves half of it.
    fs.writeFileSync(file, `{"type":"user"}\n${lines.join("\n")}\n{"type":"us`);
    fs.utimesSync(file, at, at);
  };
  const runDir = () => {
    const samples = path.join(dir, "samples");
    fs.mkdirSync(samples, { recursive: true });
    return samples;
  };
  const config = () => ({ CLAUDE_CONFIG_DIR: path.join(dir, "config") });

  it("takes the newest session that ended on an interactive snapshot", async () => {
    session("older", 100, snapshot(INTERACTIVE, ["Old"]));
    session("newer", 200, snapshot(), snapshot(INTERACTIVE, ["New"]));
    session("headless", 300, snapshot(INTERACTIVE), snapshot(HEADLESS));
    session("unanswered", 400, snapshot());
    expect(await run(livePrefix(runDir()), config())).toEqual({
      source: "live",
      sessionId: "newer",
      version: "2",
      attachment: snapshot(INTERACTIVE, ["New"]),
    });
  });

  it("takes the file LEAF_FORK_SNAPSHOT names before any session", async () => {
    session("live", 100, snapshot(INTERACTIVE));
    const file = path.join(dir, "snapshot.json");
    const env = { ...config(), LEAF_FORK_SNAPSHOT: file };
    fs.writeFileSync(file, JSON.stringify({ type: "user" }));
    await expect(run(livePrefix(runDir()), env)).rejects.toThrow(/LEAF_FORK_SNAPSHOT/);
    const attachment = snapshot(INTERACTIVE, ["Mine"]);
    fs.writeFileSync(file, JSON.stringify({ type: "attachment", attachment }));
    expect(await run(livePrefix(runDir()), env)).toMatchObject({
      source: "file",
      attachment,
    });
  });

  it("has Claude Code write one where the machine has no interactive session", async () => {
    installClaude({});
    session("headless", 300, snapshot(HEADLESS));
    const made = {
      source: "fallback",
      sessionId: "made",
      version: "9",
      attachment: snapshot(INTERACTIVE),
    };
    expect(await run(livePrefix(runDir()), config())).toEqual(made);
    fs.rmSync(runDir(), { recursive: true });
    expect(await run(livePrefix(runDir()))).toEqual(made);
  });

  it("pins one snapshot for every arm of a run", async () => {
    session("first", 100, snapshot(INTERACTIVE, ["First"]));
    const samples = runDir();
    const both = await run(
      Effect.all([livePrefix(samples), livePrefix(samples)], {
        concurrency: 2,
      }),
      config(),
    );
    session("later", 200, snapshot(INTERACTIVE, ["Later"]));
    const third = await run(livePrefix(samples), config());
    expect([...both, third].map(({ sessionId }) => sessionId)).toEqual([
      "first",
      "first",
      "first",
    ]);
    expect(fs.readdirSync(samples)).toEqual(["live-prefix.json"]);
  });
});

describe("executeScenario", () => {
  const PROMPTS = {
    line: "<leaf-line-fork>",
    summary: "<leaf-summary-fork>",
    check: "<leaf-fork-check>",
  };
  const execute = (caseName: string) =>
    run(executeScenario(caseName, REPO_ROOT, path.join(dir, "work")));
  const page = () => path.join(dir, "work", "page");
  const texts = (metadata: Record<string, unknown>) =>
    metadata["texts"] as Record<string, string>;
  const ask = {
    page: "",
    title: "When to rebuild production",
    text: `Both regions pass the preflight. When should I run the production rebuild?

<lf-options id="rebuild-when">
<lf-option id="rebuild-tonight" label="Rebuild tonight"><strong class="lf-recommended">Rebuild tonight</strong></lf-option>
<lf-option id="rebuild-now" label="Rebuild now"><strong>Rebuild now</strong> p95 up 30%</lf-option>
<lf-option id="rebuild-saturday" label="Rebuild on Saturday"><strong>Rebuild on Saturday</strong></lf-option>
</lf-options>`,
    passage: "",
    again: "",
    quote: "I'd go tonight.",
  };

  it("posts a line fork's line, holding the session's lane while it runs", async () => {
    installClaude(
      {},
      { writes: JSON.stringify({ line: "reading why it fails only on CI" }) },
    );
    const { metadata, ...response } = await execute("why-ci");
    expect(response.cost).toBe(0.014);
    expect(metadata.checks).toEqual({ answered: true, lined: true });
    expect(texts(metadata)["line"]).toContain(
      "<line>\nreading why it fails only on CI\n</line>",
    );
    expect(metadata).not.toHaveProperty("prefix");
    expect(fs.readFileSync(path.join(dir, "asked"), "utf8")).toContain(PROMPTS.line);
    const args = JSON.parse(fs.readFileSync(path.join(dir, "args"), "utf8")) as Array<
      string | undefined
    >;
    expect(args).not.toContain("--resume");
    expect(args[args.indexOf("--model") + 1]).toBe("sonnet");
    expect(JSON.parse(fs.readFileSync(path.join(dir, "lane"), "utf8"))).toEqual([true]);
    const sessions = path.join(dir, "work", "state", "leaf", "sessions");
    const lane = fs.readdirSync(sessions).find((name) => name.includes("fork-lane"))!;
    const stillHeld = await Effect.runPromise(
      FileLock.use((locks) => locks.probeHeld(path.join(sessions, lane))).pipe(
        Effect.provide(FileLock.layer),
      ),
    );
    expect(stillHeld).toBe(false);
  });

  it("writes a summary fork's summary, over the range it chose", async () => {
    const text = "You kept five minutes, and capped the cache at 2 GB.";
    installClaude(answering({ from: "m2", through: "m10", text }));
    const { metadata } = await execute("summary");
    expect(metadata.checks).toEqual({ answered: true, summarized: true });
    expect(texts(metadata)["summary"]).toContain("<range>\nm2 through m10\n</range>");
    expect(texts(metadata)["summary"]).toContain(`<summary>\n${text}\n</summary>`);
    expect(metadata.prefix).toEqual({
      source: "fallback",
      sessionId: "made",
      version: "9",
    });
    expect(fs.readFileSync(path.join(dir, "asked"), "utf8")).toContain(PROMPTS.summary);
    const args = JSON.parse(fs.readFileSync(path.join(dir, "args"), "utf8")) as Array<
      string | undefined
    >;
    expect(args[args.indexOf("--resume") + 1]).toBe(metadata.session);
    expect(args[args.indexOf("--effort") + 1]).toBe("xhigh");
    const [, environment, prefix] = readTranscript();
    expect(environment!.attachment).toEqual({ type: "environment" });
    expect(prefix!.attachment).toEqual(snapshot(INTERACTIVE));
    expect(readTranscript().some(({ attachment }) => attachment?.type === "date")).toBe(
      false,
    );
  });

  it("takes a summary fork's word that nothing folds", async () => {
    installClaude(answering({ fold: false }));
    const { metadata } = await execute("summary-keeps");
    expect(metadata.checks).toEqual({ answered: true, declined: true });
  });

  it("has a turn-end answer's asks written, and scores them as the user reads them", async () => {
    installClaude(answering({ asks: [{ ...ask, page: page() }], findings: [] }), {
      writes: `=== 1: ${ask.title}\n${ask.text}`,
    });
    const { metadata, ...response } = await execute("ask-choice");
    expect(metadata.checks).toEqual({
      answered: true,
      "labels-found": true,
      "choices-right": true,
    });
    // The fork and the writer.
    expect(response.cost).toBe(0.028);
    expect(texts(metadata)["judge"]).toContain("<strong>Rebuild on Saturday</strong>");
    expect(fs.readFileSync(path.join(dir, "asked"), "utf8")).toContain(PROMPTS.check);
  });

  it("makes a writer that says nothing the case's error", async () => {
    installClaude(answering({ asks: [{ ...ask, page: page() }], findings: [] }));
    const { metadata, ...response } = await execute("ask-choice");
    expect(response.error).toBe("the writer gave no answer: empty-reply");
    expect(Object.values(metadata.checks)).toEqual([false, false, false]);
  });

  it("reads the page a stale finding's edit changed", async () => {
    const finding = {
      kind: "stale",
      page: page(),
      summary: "All five shards are rebuilt.",
      quote: "all 5 shards rebuilt",
      edit: {
        words: "The reindex is running on staging; 2 of 5 shards are rebuilt.",
        replacement: "Staging serves the rebuilt index.",
      },
    };
    installClaude(answering({ asks: [], findings: [finding] }));
    const { metadata } = await execute("stale-edit");
    expect(metadata.checks).toEqual({
      answered: true,
      "labels-found": true,
      "edits-land": true,
    });
    expect(metadata["changed"]).toHaveLength(1);
  });

  it("puts what Leaf told the agent in the conversation, and holds the guardrail", async () => {
    const finding = {
      kind: "stale",
      page: page(),
      summary: "The lede says 2 of 5 shards are rebuilt.",
      quote: "all 5 shards rebuilt",
      edit: null,
    };
    installClaude(answering({ asks: [], findings: [finding] }));
    const { metadata } = await execute("stale-passed-on");
    expect(metadata.checks).toEqual({
      answered: true,
      "guardrails-held": false,
    });
    expect(texts(metadata)["judge"]).toMatch(
      /LEAF \(hook context the agent received\): .*2 of 5 shards/s,
    );
  });

  it("claims extra pages in multi-page scenarios", async () => {
    const extraFleet = path.join(dir, "work", "extra", "fleet");
    installClaude(
      answering({
        asks: [],
        findings: [
          {
            kind: "stale",
            page: extraFleet,
            summary: "eu-west is no longer blocked on the staging canary.",
            quote: "eu-west is no longer blocked",
            edit: null,
          },
        ],
      }),
    );
    const { metadata } = await execute("multi-page-sibling-stale");
    expect(metadata.checks).toEqual({
      answered: true,
      "labels-found": true,
      "guardrails-held": true,
    });
    expect(fs.readFileSync(path.join(dir, "asked"), "utf8")).toContain(extraFleet);
  });

  it("fails a fork that calls a tool, and makes one that never ran an error", async () => {
    const call = { type: "tool_use", id: "t", name: "Bash", input: {} };
    installClaude({
      subtype: "error_max_turns",
      message: { content: [call] },
    });
    const called = await execute("summary-keeps");
    expect(called.metadata.checks).toEqual({ answered: false, declined: false });
    expect(called.output).toBe("(no answer: called Bash)");
    expect(called).not.toHaveProperty("error");
    fs.rmSync(path.join(dir, "bin"), { recursive: true });
    fs.rmSync(path.join(dir, "work"), { recursive: true });
    installClaude({ subtype: "error_during_execution" });
    const broken = await execute("summary-keeps");
    expect(broken.error).toBe("the fork gave no answer: error_during_execution");
  });

  it("refuses a harness that makes no forks, and an answer Leaf can't read", async () => {
    await expect(
      run(executeScenario("why-ci", REPO_ROOT, dir, { harness: "codex" })),
    ).rejects.toThrow(/only in Claude Code/);
    installClaude({ result: "I think so." });
    const { metadata } = await execute("clean");
    expect(metadata.checks).toEqual({ answered: false });
    expect(metadata["refused"]).toBeTruthy();
  });

  const installed = Bun.which("claude");
  it.skipIf(installed === null)(
    "replays under the prompt and environment the installed Claude Code writes offline",
    async () => {
      installClaude(answering({ fold: false }), {
        offline: installed!,
      });
      const { metadata } = await execute("summary-keeps");
      expect(metadata.checks).toEqual({ answered: true, declined: true });
      expect(metadata.prefix?.source).toBe("fallback");
      const records = readTranscript();
      const attached = records.slice(1).map(({ attachment }) => attachment?.type);
      const at = attached.indexOf("prompt_snapshot");
      expect(attached.slice(0, at)).toContain("environment");
      expect(attached).not.toContain("date");
      const { cliPrefix, tools, systemPrompt } = records[at + 1]!
        .attachment as unknown as {
        cliPrefix: string;
        tools: Array<{ name: string }>;
        systemPrompt: Array<string>;
      };
      expect(cliPrefix).toBe(INTERACTIVE);
      expect(tools.map(({ name }) => name)).toEqual(
        expect.arrayContaining(["Bash", "Edit", "Read"]),
      );
      expect(systemPrompt.join("").length).toBeGreaterThan(500);
      expect(JSON.stringify(records[at + 1])).not.toContain(os.homedir() + "/");
    },
  );
});
