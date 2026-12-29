/**
 * Tests for `leaf-dev logs` (`response-times`, `timeline`, `usage`) and its reply-phase
 * / page-timing engine (`dev/ts/commands/logs.ts`, `dev/ts/commands/_logs/`).
 */
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PAGE_CLAIM } from "../../../server/agents/schemas.ts";
import { PREVIEW } from "../../../server/serving/service-record.ts";
import { pageKeyOfCanonical } from "../../../server/storage/state-home.ts";
import { REPO_ROOT } from "../lib/repo.ts";

const LAUNCHER = path.join(REPO_ROOT, "dev/leaf-dev");
const tempDirs: Array<string> = [];

const makeTempDir = (prefix = "leaf-logs-test-"): string => {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

const runLogs = (args: ReadonlyArray<string>, env?: Record<string, string>) =>
  spawnSync(LAUNCHER, ["logs", ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: {
      ...process.env,
      CLAUDE_CONFIG_DIR: path.join(os.tmpdir(), "leaf-logs-test-empty-claude"),
      ...env,
    },
  });

const writeJsonl = (filePath: string, rows: ReadonlyArray<Record<string, unknown>>) => {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, rows.map((r) => `${JSON.stringify(r)}\n`).join(""));
};

const activation = (revision: number, ts: string) => ({
  kind: "activation",
  id: `act-${revision}`,
  author: "page",
  revision,
  activation: `r${revision}-${revision.toString(16).padStart(16, "0")}`,
  ts,
});

const clientRecords = (
  tab: string,
  page: string,
  entries: ReadonlyArray<Record<string, unknown>>,
) =>
  entries.map(({ ts, ...rest }) => ({
    ts: ts ?? "2026-10-14T12:00:20Z",
    ...rest,
    source: "client",
    tab,
    page,
  }));

describe("logs response-times", () => {
  it("keeps input identity, edits, session context, forks, and missing observations", () => {
    const dir = makeTempDir();
    const sessionCtx = {
      harness: "claude-code",
      turn: "turn-one",
      provider: false,
      cwd: "/workspace/leaf",
      transcript_path: "/logs/claude-session.jsonl",
    };
    const successorCtx = {
      harness: "codex",
      turn: "native-codex-turn",
      provider: true,
      cwd: null,
      transcript_path: null,
    };
    const ev = (
      kind: string,
      id: string,
      s: number,
      f: Record<string, unknown> = {},
    ) => ({
      kind,
      id,
      ts: `2026-10-14T12:00:${String(s).padStart(2, "0")}+00:00`,
      author: "agent",
      attention: false,
      ...f,
    });

    writeJsonl(path.join(dir, "events.jsonl"), [
      ev("comment", "first", 0, {
        author: "user",
        attention: true,
        text: "Measure it.",
      }),
      ev("reply", "answer1", 2, { parent: "first", responds: "first" }),
      ev("reply", "second", 3, {
        author: "user",
        attention: true,
        parent: "answer1",
        text: "Again.",
      }),
      ev("edit", "edited", 4, {
        author: "user",
        attention: true,
        message: "second",
        base: "second",
        text: "New version.",
      }),
      ev("pickup", "queued", 5, {
        events: ["edited"],
        phase: "queued",
        session: "session",
        context: sessionCtx,
      }),
      ev("pickup", "opened", 7, {
        events: ["edited"],
        phase: "opened",
        session: "session",
        turn: "earlier-turn",
        context: sessionCtx,
      }),
      ev("reply", "progress", 9, {
        parent: "first",
        ephemeral: true,
        start: { item: "edited" },
        turn: "turn-one",
        agent: "Claude",
        session: "session",
        context: sessionCtx,
      }),
      ev("reply", "unlinked", 10, { parent: "first", text: "Other news." }),
      ev("comment", "third", 11, {
        author: "user",
        attention: true,
        text: "One more.",
      }),
      ev("reply", "failed", 12, {
        parent: "third",
        responds: "third",
        failure: "startup_failed",
      }),
      ev("comment", "reaction", 13, { author: "user", emoji: "👍" }),
      ev("pickup", "delivery-failed", 14, {
        events: ["second"],
        phase: "failed",
        session: "failed-session",
        failure: "startup_failed",
      }),
      ev("reply", "answer2", 20, {
        parent: "first",
        responds: "edited",
        session: "successor",
        turn: "native-codex-turn",
        context: successorCtx,
      }),
      ev("edit", "quiet-edit", 21, {
        author: "user",
        message: "first",
        base: "first",
        text: "Reworded.",
      }),
      ev("reply", "outside", 40, { parent: "third", responds: "third" }),
    ]);
    writeJsonl(path.join(dir, "observations.jsonl"), [
      {
        ts: "2026-10-14T12:00:06+00:00",
        source: "cli",
        type: "fork_outcome",
        session: "session",
        thread: "first",
        inputs: ["second"],
        outcome: "posted",
        text: "Measuring it again.",
        line: "fork-line",
        elapsedMs: 2100.0,
      },
    ]);

    const baseArgs = [
      "response-times",
      dir,
      "--since",
      "2026-10-14T12:00:00Z",
      "--until",
      "2026-10-14T12:00:30Z",
    ];
    const jsonRes = runLogs([...baseArgs, "--json"]);
    expect(jsonRes.status, jsonRes.stderr).toBe(0);
    const report = JSON.parse(jsonRes.stdout);
    const rows = Object.fromEntries(report.samples.map((r: any) => [r.input_id, r]));

    expect(rows["edited"].fork).toEqual({
      outcome: "posted",
      elapsed_s: 2.1,
      why: null,
    });
    expect(rows["first"].fork).toBeNull();
    expect(report.summary.forked.inputs).toBe(2);
    expect(report.summary.forked.p50_s).toBe(11);
    expect(report.summary.delivered.p50_s).toBe(2);
    expect(new Set(Object.keys(rows))).toEqual(
      new Set(["first", "second", "edited", "third"]),
    );
    expect(rows["first"].superseded_by_edit).toBe("quiet-edit");
    expect(rows["second"].superseded_by_edit).toBe("edited");
    expect(new Set(Object.keys(rows["second"].milestones))).toEqual(
      new Set(["failure", "answered", "first_reply"]),
    );
    expect(rows["second"].milestones.failure.elapsed_s).toBe(11);
    expect(rows["second"].milestones.answered.elapsed_s).toBe(17);
    expect(report.summary.failure.observed).toBe(2);
    expect(rows["edited"].message_id).toBe("second");
    expect(
      Object.fromEntries(
        Object.entries(rows["edited"].milestones).map(([k, v]: [string, any]) => [
          k,
          v.elapsed_s,
        ]),
      ),
    ).toEqual({
      queued: 1,
      opened: 3,
      started: 5,
      progress: 5,
      first_reply: 5,
      answered: 16,
    });
    expect(rows["edited"].first_reply_kind).toBe("progress");

    const agents = rows["edited"].agent_sessions;
    expect(new Set(Object.keys(agents))).toEqual(
      new Set(["queued", "opened", "progress", "answer2"]),
    );
    expect(agents["queued"]).toEqual({
      session: "session",
      turn: null,
      harness: "claude-code",
      turn_provider: null,
      cwd: "/workspace/leaf",
      transcript_path: "/logs/claude-session.jsonl",
    });
    expect(rows["second"].agent_sessions["delivery-failed"].harness).toBeNull();
    expect(agents["progress"]).toEqual({
      ...agents["queued"],
      turn: "turn-one",
      turn_provider: "leaf",
    });
    expect(agents["opened"]).toEqual({
      ...agents["progress"],
      turn: "earlier-turn",
      turn_provider: null,
    });
    expect(agents["answer2"]).toEqual({
      session: "successor",
      turn: "native-codex-turn",
      harness: "codex",
      turn_provider: "native",
      cwd: null,
      transcript_path: null,
    });
    expect(rows["edited"].milestones.progress.turn).toBe("turn-one");
    expect(rows["edited"].milestones.answered.turn).toBe("native-codex-turn");
    expect(rows["edited"].milestones.first_reply.turn_provider).toBe("leaf");
    expect(rows["third"].milestones.failure.elapsed_s).toBe(1);
    expect(rows["third"].milestones.first_reply).toBeUndefined();
    expect(rows["third"].observed_for_s).toBe(19);
    expect(report.pages[0].unlinked_agent_replies).toEqual(["unlinked"]);
    expect(report.summary.first_reply).toEqual({
      inputs: 4,
      observed: 3,
      missing: 1,
      clock_errors: 0,
      p50_s: 5,
      p90_s: 14.6,
      p95_s: 15.8,
      max_s: 17,
      total_s: 24,
    });

    const human = runLogs(baseArgs);
    expect(human.status, human.stderr).toBe(0);
    expect(human.stdout).toContain("4 user message versions");
    expect(human.stdout).toContain("Unlinked agent replies: 1");
  });

  it("reports clock errors and requires timezone-qualified timestamps", () => {
    const dir = makeTempDir();
    writeJsonl(path.join(dir, "events.jsonl"), [
      {
        id: "input",
        kind: "comment",
        author: "user",
        attention: true,
        ts: "2026-10-14T12:00:05Z",
        attempt: "send-input",
      },
      {
        id: "reply",
        kind: "reply",
        author: "agent",
        parent: "input",
        responds: "input",
        ts: "2026-10-14T12:00:04Z",
      },
    ]);
    writeJsonl(
      path.join(dir, "observations.jsonl"),
      clientRecords("origin", "/", [
        {
          ts: "2026-10-14T12:00:06Z",
          visibility: "visible",
          observed_at: "2026-10-14T12:00:06Z",
          type: "event_submit",
          sequence: 1,
          monotonic_ms: 10,
          attempt: "send-input",
        },
        {
          ts: "2026-10-14T12:00:06Z",
          visibility: "visible",
          observed_at: "2026-10-14T12:00:06Z",
          type: "reply_visible",
          sequence: 2,
          monotonic_ms: 5,
          reply_id: "reply",
          presentation_kind: "message_words",
          reply_kind: "answer",
          surface: "panel",
        },
      ]),
    );

    const res = runLogs([
      "response-times",
      dir,
      "--until",
      "2026-10-14T12:00:30Z",
      "--json",
    ]);
    expect(res.status, res.stderr).toBe(0);
    const { summary } = JSON.parse(res.stdout);
    expect(summary.send_to_visible).toEqual(summary.first_reply);
    expect(summary.first_reply).toEqual({
      inputs: 1,
      observed: 0,
      missing: 0,
      clock_errors: 1,
      p50_s: null,
      p90_s: null,
      p95_s: null,
      max_s: null,
      total_s: 0,
    });

    const invalid = runLogs(["response-times", dir, "--since", "2026-10-14T12:00:00"]);
    expect(invalid.status).not.toBe(0);
    expect(invalid.stdout + invalid.stderr).toContain("timezone");

    const noSeconds = runLogs([
      "response-times",
      dir,
      "--since",
      "2026-10-14T12:00+00:00",
      "--until",
      "2026-10-14T12:01Z",
      "--json",
    ]);
    expect(noSeconds.status, noSeconds.stderr).toBe(0);
    expect(JSON.parse(noSeconds.stdout).summary.first_reply.inputs).toBe(1);
  });

  it("joins one browser clock and filters declared run purposes", () => {
    const dir = makeTempDir();
    const at = (s: number) => `2026-10-14T12:00:${String(s).padStart(2, "0")}Z`;
    writeJsonl(path.join(dir, "events.jsonl"), [
      {
        id: "one",
        kind: "comment",
        author: "user",
        attention: true,
        ts: at(1),
        attempt: "send-one",
      },
      {
        id: "two",
        kind: "comment",
        author: "user",
        attention: true,
        ts: at(5),
        attempt: "send-two",
      },
      { id: "three", kind: "comment", author: "user", attention: true, ts: at(15) },
      {
        id: "progress",
        kind: "reply",
        author: "agent",
        ephemeral: true,
        parent: "one",
        start: { item: "one" },
        ts: at(9),
      },
      {
        id: "answer",
        kind: "reply",
        author: "agent",
        parent: "one",
        responds: "one",
        attempt: "answer-attempt",
        ts: at(25),
      },
    ]);

    const row = (
      sequence: number,
      type: string,
      monotonic_ms: number,
      f: Record<string, unknown> = {},
    ) => ({
      type,
      sequence,
      monotonic_ms,
      visibility: "visible",
      observed_at: "2099-01-01T00:00:00Z",
      ...f,
    });
    const visible = {
      presentation_kind: "message_words",
      reply_kind: "progress",
      surface: "panel",
    };
    const records = [
      row(1, "event_submit", 1000, { attempt: "send-one" }),
      row(2, "event_submit", 1100, { attempt: "send-two" }),
      row(3, "reply_visible", 1300, {
        input_id: "two",
        reply_id: null,
        presentation_kind: "status_words",
        reply_kind: "work",
        surface: "panel",
      }),
      row(4, "reply_visible", 1400, {
        reply_id: "progress",
        ...visible,
        visibility: "hidden",
      }),
      row(5, "reply_visible", 1500, {
        reply_id: "answer",
        presentation_kind: "message_words",
        reply_kind: "answer",
        surface: "panel",
      }),
      row(6, "reply_visible", 1600, { reply_id: "progress", ...visible }),
      row(7, "event_submit", 1700, { attempt: "send-one" }),
      row(8, "reply_visible", 2000, {
        input_id: "two",
        reply_id: null,
        presentation_kind: "working_words",
        reply_kind: "work",
        surface: "panel",
      }),
    ];

    writeJsonl(path.join(dir, "observations.jsonl"), [
      {
        source: "developer",
        type: "run_context",
        ts: at(2),
        purpose: "user-review",
        run: "preview-before-test",
      },
      {
        source: "developer",
        type: "run_context",
        ts: at(2),
        purpose: "test",
        run: "test-run",
      },
      {
        source: "developer",
        type: "run_context",
        ts: at(10),
        purpose: "user-review",
        run: "review-run",
      },
      ...clientRecords("origin", "/", records.slice(4)),
      ...clientRecords("origin", "/", records.slice(0, 4)),
      ...clientRecords("origin", "/", records.slice(4, 5)),
      ...clientRecords("viewer", "/", [
        row(1, "reply_visible", 10, { reply_id: "progress", ...visible }),
      ]),
      ...clientRecords("origin", "/api/samples/child", [
        row(9, "reply_visible", 1200, { reply_id: "progress", ...visible }),
      ]),
    ]);

    const args = ["response-times", dir, "--until", at(30), "--json"];
    const report = JSON.parse(runLogs(args).stdout);
    const rows = Object.fromEntries(report.samples.map((r: any) => [r.input_id, r]));
    expect(rows["one"].provenance).toBeNull();
    expect(rows["two"].provenance.purpose).toBe("test");
    expect(rows["three"].provenance.purpose).toBe("user-review");
    expect(rows["one"].milestones.send_to_visible.elapsed_s).toBe(0.5);
    expect(rows["two"].milestones.send_to_visible.elapsed_s).toBe(0.2);
    expect(rows["two"].milestones.send_to_visible.surface).toBe("panel");
    expect(rows["three"].milestones.send_to_visible).toBeUndefined();
    expect(report.summary.send_to_visible.missing).toBe(1);

    const filtered = JSON.parse(runLogs([...args, "--exclude-purpose", "test"]).stdout);
    expect(new Set(filtered.samples.map((r: any) => r.input_id))).toEqual(
      new Set(["one", "three"]),
    );
    expect(filtered.selection.excluded_inputs).toBe(1);
  });

  it("times titles, activations, thread batch settlements, undos, and post-action pickups", () => {
    const dir = makeTempDir();
    const at = (s: number) =>
      `2026-10-14T12:${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}Z`;
    const user = (
      kind: string,
      id: string,
      s: number,
      f: Record<string, unknown> = {},
    ) => ({
      kind,
      id,
      author: "user",
      attention: true,
      ts: at(s),
      revision: 1,
      ...f,
    });
    const agent = (
      kind: string,
      id: string,
      s: number,
      f: Record<string, unknown> = {},
    ) => ({
      kind,
      id,
      author: "agent",
      ts: at(s),
      ...f,
    });

    writeJsonl(path.join(dir, "events.jsonl"), [
      activation(1, "2026-10-14T11:59:00Z"),
      user("comment", "first", 0, { text: "First question.", attempt: "send-first" }),
      agent("thread_title", "named", 2, { thread: "first", title: "Release record" }),
      user("reply", "second", 3, {
        parent: "first",
        text: "Follow-up.",
        attempt: "send-second",
      }),
      activation(2, at(8)),
      agent("reply", "batch_answer", 10, {
        parent: "first",
        responds: "second",
        revision: 2,
        text: "Answered both.",
      }),
      agent("pickup", "late_pickup", 11, { phase: "opened", events: ["first"] }),
      user("reply", "thumbs", 12, { parent: "batch_answer", emoji: "👍" }),
      agent("reply", "quiet_ack", 14, {
        parent: "batch_answer",
        responds: "thumbs",
        no_reply: true,
      }),
      user("reply", "undone_rx", 15, { parent: "batch_answer", emoji: "👍" }),
      user("undo", "undo_rx", 16, { undoes: "undone_rx" }),
      user("comment", "undone_root", 17, { text: "Mistake." }),
      user("undo", "undo_root", 18, { undoes: "undone_root" }),
      user("comment", "fail_a", 20, { text: "Try this." }),
      user("reply", "fail_b", 22, { parent: "fail_a", text: "And this." }),
      agent("reply", "fail_answer", 25, {
        parent: "fail_a",
        responds: "fail_b",
        failure: "startup_failed",
      }),
      user("comment", "still_open", 26, { text: "Anyone there?" }),
      agent("comment", "ask_pick", 27, {
        text: 'Pick one:\n\n<lf-options id="pick-1"><lf-option id="opt-a">A</lf-option></lf-options>',
      }),
      user("reply", "before_pick", 28, { parent: "ask_pick", text: "Leaning A." }),
      {
        kind: "action",
        id: "pick_action",
        author: "user",
        attention: true,
        ts: at(29),
        revision: 1,
        widget: "pick-1",
        facts: {},
        verb: "select",
        detail: { value: ["opt-a"] },
        meaning: {
          scope: "thread",
          unit: "pick-1",
          depends: ["pick-1", "opt-a"],
          state: { record: { kind: "attribute" } },
        },
      },
      agent("reply", "pick_answer", 30, {
        parent: "ask_pick",
        responds: "pick_action",
        title: "Board pick",
        text: "Noted A.",
      }),
    ]);

    writeJsonl(
      path.join(dir, "observations.jsonl"),
      clientRecords("origin", "/", [
        {
          type: "event_submit",
          sequence: 1,
          monotonic_ms: 1000,
          visibility: "visible",
          observed_at: at(0),
          attempt: "send-first",
        },
        {
          type: "event_submit",
          sequence: 2,
          monotonic_ms: 4000,
          visibility: "visible",
          observed_at: at(3),
          attempt: "send-second",
        },
        {
          type: "reply_visible",
          sequence: 3,
          monotonic_ms: 10500,
          visibility: "visible",
          observed_at: at(10),
          reply_id: "batch_answer",
          presentation_kind: "message_words",
          reply_kind: "answer",
          surface: "panel",
        },
      ]),
    );

    const res = runLogs(["response-times", dir, "--until", at(35), "--json"]);
    expect(res.status, res.stderr).toBe(0);
    const rows = Object.fromEntries(
      JSON.parse(res.stdout).samples.map((r: any) => [r.input_id, r]),
    );

    expect(rows["first"].owed).toBe(false);
    expect(rows["second"].owed).toBe(false);
    expect(rows["first"].milestones.titled.elapsed_s).toBe(2);
    expect(rows["second"].milestones.titled).toBeUndefined();
    expect(rows["first"].milestones.opened).toBeUndefined();
    expect(rows["first"].milestones.answered.elapsed_s).toBe(10);
    expect(rows["first"].milestones.activated.elapsed_s).toBe(8);
    expect(rows["first"].milestones.send_to_visible.elapsed_s).toBe(9.5);
    expect(rows["second"].milestones.answered.elapsed_s).toBe(7);
    expect(rows["second"].milestones.activated.elapsed_s).toBe(5);
    expect(rows["second"].milestones.send_to_visible.elapsed_s).toBe(6.5);
    expect(rows["thumbs"].owed).toBe(false);
    expect(rows["thumbs"].milestones.answered.elapsed_s).toBe(2);
    expect(rows["undone_rx"].owed).toBe(false);
    expect(rows["undone_root"].owed).toBe(false);
    expect(rows["fail_a"].owed).toBe(false);
    expect(rows["fail_b"].owed).toBe(false);
    expect(rows["fail_a"].milestones.failure.elapsed_s).toBe(5);
    expect(rows["fail_b"].milestones.failure.elapsed_s).toBe(3);
    expect(rows["still_open"].owed).toBe(true);
    expect(rows["still_open"].milestones.answered).toBeUndefined();
    expect(rows["pick_action"]).toBeUndefined();
    expect(rows["before_pick"].owed).toBe(false);
    expect(rows["before_pick"].milestones.answered.elapsed_s).toBe(2);
    expect(rows["before_pick"].milestones.titled.elapsed_s).toBe(2);
  });
});

describe("logs timeline", () => {
  it("names line fork outcomes, pages follower, and per-message summary lines", () => {
    const dir = makeTempDir();
    const DROPPED = "the agent spoke in the thread, or a turn joined its round, first";
    const at = (m: number, s = 0) =>
      `2026-10-14T12:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}+00:00`;

    writeJsonl(path.join(dir, "events.jsonl"), [
      {
        kind: "comment",
        id: "c0",
        ts: at(0),
        author: "user",
        attention: true,
        text: "Message c0",
      },
      {
        kind: "comment",
        id: "c1",
        ts: at(1),
        author: "user",
        attention: true,
        text: "Message c1",
      },
      {
        kind: "reply",
        id: "line",
        ts: at(1, 2),
        author: "agent",
        parent: "c1",
        responds: "c1",
        ephemeral: true,
        session: "s1",
        turn: "t1",
        text: "checking the lease",
      },
      {
        kind: "comment",
        id: "c2",
        ts: at(2),
        author: "user",
        attention: true,
        text: "Message c2",
      },
    ]);
    writeJsonl(path.join(dir, "observations.jsonl"), [
      { ts: at(0, 30), source: "cli", type: "follower", session: "s1" },
      {
        ts: at(1),
        source: "cli",
        type: "fork_asked",
        session: "s1",
        thread: "c1",
        inputs: ["c1"],
        running: ["Bash"],
      },
      {
        ts: at(1, 2),
        source: "cli",
        type: "fork_outcome",
        session: "s1",
        thread: "c1",
        inputs: ["c1"],
        running: [],
        outcome: "posted",
        text: "checking the lease",
        line: "line",
        elapsedMs: 1500.0,
      },
      {
        ts: at(2),
        source: "cli",
        type: "fork_asked",
        session: "s1",
        thread: "c2",
        inputs: ["c2"],
        running: [],
      },
      {
        ts: at(2, 3),
        source: "cli",
        type: "fork_outcome",
        session: "s1",
        thread: "c2",
        inputs: ["c2"],
        running: [],
        outcome: "dropped",
        why: DROPPED,
        text: "renaming the lease",
        elapsedMs: 2500.0,
      },
    ]);

    const res = runLogs(["timeline", dir, "--until", "2026-10-14T13:00:00Z"]);
    expect(res.status, res.stderr).toBe(0);
    for (const expected of [
      "asked for c1 (session running Bash)",
      "posted in 1.5 s: line “checking the lease”",
      "fork's progress message in turn t1: “checking the lease”",
      "asked for c2 (session running nothing)",
      `dropped in 2.5 s: ${DROPPED}; line “renaming the lease”`,
      "pages follower lists line forks",
      "c0 comment  no fork · first words —",
      "c1 comment  fork posted 1.5s · first words 2.0s (progress)",
      "c2 comment  fork dropped 2.5s (the agent spoke in the thread",
    ]) {
      expect(res.stdout).toContain(expected);
    }

    const focused = runLogs(["timeline", dir, "--message", "c1", "--json"]);
    expect(focused.status, focused.stderr).toBe(0);
    const jsonEntries = focused.stdout
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(jsonEntries.some((e: any) => e.what.includes("c1"))).toBe(true);
    expect(jsonEntries.some((e: any) => e.thread === "c2")).toBe(false);
  });
});

describe("logs usage", () => {
  it("counts widgets, packages, people's commands, and leaf commands while tolerating non-tab rows", () => {
    const stateHome = makeTempDir("leaf-state-home-");
    const kept = path.join(stateHome, "leaf/pages/kept");
    const other = realpathSync(makeTempDir("leaf-claimed-page-"));
    const preview = path.join(stateHome, "leaf/pages/preview-page");
    for (const page of [kept, other, preview]) {
      mkdirSync(page, { recursive: true });
      writeFileSync(`${page}/index.html`, "<lf-options></lf-options>");
    }
    mkdirSync(path.join(stateHome, "leaf/claims"), { recursive: true });
    writeFileSync(
      path.join(
        stateHome,
        "leaf/claims",
        `${pageKeyOfCanonical(other)}@${PAGE_CLAIM.since}.json`,
      ),
      JSON.stringify({
        format: PAGE_CLAIM.format,
        page: other,
        ts: "2026-12-20T09:00:00Z",
        id: "sess-1",
        generation: "gen-1",
        acquisition: "acq-1",
        harness: "claude-code",
        agent: "Claude",
        cwd: other,
      }),
    );
    writeFileSync(
      path.join(kept, "layer.json"),
      JSON.stringify({ format: "leaf-layer/99", packages: ["default"] }),
    );
    writeFileSync(path.join(preview, `preview@${PREVIEW.since}.json`), "{}");

    const ran = (
      sequence: number,
      type = "command",
      f: Record<string, unknown> = {},
    ) => ({
      ts: "2026-12-20T10:00:00Z",
      observed_at: "2026-12-20T10:00:00.000Z",
      monotonic_ms: sequence,
      sequence,
      visibility: "visible",
      type,
      ...f,
    });

    writeJsonl(path.join(kept, "observations.jsonl"), [
      ...clientRecords("person", "/", [ran(1, "command", { id: "text.leave" })]),
      ...clientRecords("probe", "/", [
        ran(1, "tab_start", { userAgent: "HeadlessChrome" }),
        ran(2, "command", { id: "text.leave" }),
      ]),
      // Legacy client row without `tab` (live bug regression: must not crash or count as human).
      {
        ts: "2026-12-13T00:02:42Z",
        source: "client",
        session: "legacy-session",
        page: "/",
        type: "command",
        id: "page.down",
        sequence: 1,
        monotonic_ms: 100,
        visibility: "visible",
        observed_at: "2026-12-13T08:02:42Z",
      },
      {
        ts: "2026-10-20T11:00:00Z",
        source: "cli",
        type: "leaf_command",
        command: "page check",
        observation: "shared-obs-1",
      },
    ]);
    writeJsonl(path.join(other, "observations.jsonl"), [
      {
        ts: "2026-10-20T11:00:00Z",
        source: "cli",
        type: "leaf_command",
        command: "page check",
        observation: "shared-obs-1",
      },
    ]);

    const res = runLogs(["usage", "--json"], { XDG_STATE_HOME: stateHome });
    expect(res.status, res.stderr).toBe(0);
    const counted = JSON.parse(res.stdout);
    expect(counted.pages).toBe(2);
    expect(counted.pages_with_layer_record).toBe(1);
    expect(counted.packages).toEqual({ default: 1 });
    expect(counted.commands).toEqual([
      { id: "text.leave", runs: 1, tabs: 1, pages: 1 },
    ]);
    expect(counted.commands_from).toBe("2026-12-20T10:00:00Z");
    expect(counted.leaf_commands_from).toBe("2026-10-20T11:00:00Z");
    expect(counted.leaf_commands).toContainEqual({
      command: "page check",
      runs: 1,
      pages: 2,
    });
    expect(counted.leaf_commands.some((r: any) => r.command === "wait")).toBe(true);
    expect(counted.widgets.find((r: any) => r.tag === "lf-options")).toEqual({
      tag: "lf-options",
      package: "default",
      pages: 2,
      uses: 2,
    });

    const printed = runLogs(["usage"], { XDG_STATE_HOME: stateHome });
    expect(printed.status, printed.stderr).toBe(0);
    expect(printed.stdout).toContain(
      "Commands people ran, the first at 2026-12-20T10:00:00Z",
    );
  });
});

describe("logs turn-end-budget", () => {
  it("deduplicates multi-page runs and sweeps closed-<details> budgets against stale edits", () => {
    const stateHome = makeTempDir("leaf-budget-home-");
    const pageA = path.join(stateHome, "leaf/pages/page-a");
    const pageB = path.join(stateHome, "leaf/pages/page-b");
    mkdirSync(pageA, { recursive: true });
    mkdirSync(pageB, { recursive: true });

    const leafBin = path.join(REPO_ROOT, "bin/leaf");
    const init = spawnSync(leafBin, ["page", "init", pageA], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      env: { ...process.env, XDG_STATE_HOME: stateHome },
    });
    expect(init.status, init.stderr).toBe(0);
    const stamp = (html: string, text: string) => {
      writeFileSync(path.join(pageA, "index.html"), html);
      const stamped = spawnSync(leafBin, ["page", "stamp", pageA, "--text", text], {
        cwd: REPO_ROOT,
        encoding: "utf8",
        env: { ...process.env, XDG_STATE_HOME: stateHome },
      });
      expect(stamped.status, stamped.stderr).toBe(0);
    };

    stamp(
      "<!doctype html><html><head><title>Init</title></head><body><main><h1>Init</h1></main></body></html>",
      "v1",
    );
    stamp(
      "<!doctype html><html><head><title>Status</title></head><body><main>" +
        '<h1>Status</h1><lf-draft id="d1"><pre>Original draft text.</pre></lf-draft>' +
        "<details><summary>Active</summary><p>Small closed stale note.</p></details>" +
        `<details><summary>Archive</summary><p>${"archived item ".repeat(1500)}Deep stale note.</p></details>` +
        "</main></body></html>",
      "v2",
    );

    const existingEvents = readFileSync(path.join(pageA, "events.jsonl"), "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { seq?: number; ts?: string });
    const nextSeq = Math.max(0, ...existingEvents.map((e) => e.seq ?? 0)) + 1;
    const rewriteTs = "2099-01-01T10:00:00Z";
    const checkTs = "2099-01-01T10:01:00Z";
    const repairTs = "2099-01-01T10:02:00Z";

    appendFileSync(
      path.join(pageA, "events.jsonl"),
      `${JSON.stringify({
        kind: "action",
        id: "act-rewrite",
        seq: nextSeq,
        author: "user",
        revision: 2,
        widget: "d1",
        verb: "edit",
        detail: { value: "Rewritten draft claim still wrong." },
        meaning: {
          scope: "page",
          unit: "d1",
          depends: [],
          state: { origin: "lf-draft", unit: "widget", record: { kind: "body" } },
        },
        ts: rewriteTs,
      })}\n`,
    );

    writeJsonl(path.join(pageA, "observations.jsonl"), [
      {
        type: "turn_end_check",
        run: "check:shared1",
        ts: checkTs,
        usage: { input_tokens: 1000, cache_read_input_tokens: 5000, output_tokens: 50 },
        findings: [
          { kind: "stale", edit: { words: "Rewritten draft claim still wrong." } },
          { kind: "stale", edit: { words: "Small closed stale note." } },
          { kind: "stale", edit: { words: "Deep stale note." } },
        ],
      },
      { type: "page_repair", ts: repairTs, outcome: "unchanged" },
    ]);
    writeJsonl(path.join(pageB, "observations.jsonl"), [
      {
        type: "turn_end_check",
        run: "check:shared1",
        ts: checkTs,
        usage: { input_tokens: 1000, cache_read_input_tokens: 5000, output_tokens: 50 },
        findings: [],
      },
    ]);

    const res = runLogs(["turn-end-budget", "--json"], { XDG_STATE_HOME: stateHome });
    expect(res.status, res.stdout + res.stderr).toBe(0);
    const out = JSON.parse(res.stdout);
    expect(out.unique_runs).toBe(1);
    expect(out.raw_page_runs).toBe(2);
    expect(out.tokens.input).toBe(1000);
    expect(out.repairs).toEqual({ changed: 0, unchanged: 1 });
    expect(out.located_stale_edits).toBe(3);
    const b0 = out.budgets.find((b: any) => b.details_budget === 0);
    const b15 = out.budgets.find((b: any) => b.details_budget === 15_000);
    expect(b0.stale_edits_kept).toBe(1);
    expect(b15.stale_edits_kept).toBe(2);
    expect(b15.saved_pct).toBeGreaterThan(80);
  });
});
