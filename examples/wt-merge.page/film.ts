// The wt merge film's simulation. A frame is a pure function of the run and time.
//
// compile(flags, scenario) walks worktrunk's merge pipeline once and emits scenes. Each
// holds the world before and after it (commits, edges, refs, worktrees, hook chips, and
// the callouts that explain the step in place), the terminal lines it prints, and a
// caption saying what the step did in this run. frame(film, t) finds the scene and eases
// between its two worlds. Both compositions and the step list read that frame.

export const MAIN_Y = 170;
export const FEAT_Y = 300;
export const GRAPH_X = 70;
export const STEP_X = 104;

type Point = { x: number; y: number };
type Opacity = { o: number };
export type Commit = Point &
  Opacity & {
    r: number;
    tone: string;
    hash: string;
    info: string;
    wip?: number | undefined;
    merge?: number | undefined;
    msg?: string;
  };
export type Edge = Opacity & { a: string; b: string; dash: number; tone?: string };
type Ref = Opacity & {
  at: string;
  tone: string;
  side: number;
  label: string;
  info: string;
};
export type Tree = Opacity & {
  i: number;
  path: string;
  branch: string;
  dirty: number;
  note: string;
  info: string;
  here?: number | undefined;
  gone?: number | undefined;
};
type Chip = Point & Opacity & { p: number; state: string; label: string; info: string };
type Note = Opacity & {
  at: string | Point;
  from?: string | undefined;
  text: string;
  side: "up" | "right" | "down-left";
  tone: string;
  keep?: number;
  below?: boolean;
};

type World = {
  nodes: Record<string, Commit>;
  edges: Record<string, Edge>;
  refs: Record<string, Ref>;
  trees: Record<string, Tree>;
  chips: Record<string, Chip>;
  notes: Record<string, Note>;
};

type Snapshot = World & { flash: Opacity };
type TerminalText = { text: string; tone: string; kind: string };
export type TerminalLine = TerminalText & { shown: number; at: number; seekAt: number };
type CaptionTone = "ink" | "ok" | "bad";
type StepStatus = "run" | "skip" | "fail" | "unreached";
type Scene = {
  chapter: string;
  dur: number;
  from: Snapshot;
  to: Snapshot;
  lines: TerminalText[];
  caption: string;
  captionTone: CaptionTone;
  ease: "inOut" | "out";
};
export type MergeFrame = {
  world: Omit<World, "refs"> & { refs: Record<string, Ref & Point> };
  lines: TerminalLine[];
  flash: number;
  caption: string;
  captionTone: CaptionTone;
  chapter: string;
  t: number;
};
type Hook = { name: string; command: string; output?: string };
type ScenarioCommit = { hash: string; subject: string };
type Scenario = {
  repo: string;
  worktree: string;
  branch: string;
  target: string;
  base: ScenarioCommit[];
  ahead: ScenarioCommit[];
  commits: ScenarioCommit[];
  dirty: number;
  files: number;
  insertions: number;
  message: string;
  hooks?: Record<string, Hook[]>;
};

const CHAPTERS = [
  "commit",
  "squash",
  "rebase",
  "premerge",
  "merge",
  "preremove",
  "cleanup",
  "postmerge",
];

export const DEFAULT_FLAGS = {
  moved: true,
  squash: true,
  rebase: true,
  ff: true,
  remove: true,
  hookFails: false,
  conflict: false,
};

export type MergeFlags = typeof DEFAULT_FLAGS;

const clone = (v: Snapshot) => structuredClone(v);
const easeInOut = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2);
const easeOut = (p: number) => 1 - (1 - p) ** 3;
export const lerp = (a: number, b: number, p: number) => a + (b - a) * p;
const clamp01 = (p: number) => Math.max(0, Math.min(1, p));
const x = (i: number) => GRAPH_X + i * STEP_X;

function commandLine(f: MergeFlags) {
  const parts = ["wt merge"];
  if (!f.squash) parts.push("--no-squash");
  if (!f.rebase) parts.push("--no-rebase");
  if (!f.ff) parts.push("--no-ff");
  if (!f.remove) parts.push("--no-remove");
  return parts.join(" ");
}

// ---------------------------------------------------------------------------------
// Compile: flags → scenes

// A scenario is the repository state the film merges: main's history up to the fork,
// what landed on main since, the branch's commits and uncommitted files, and the hooks
// .config/wt.toml configures. EXAMPLE is the built-in story; a page can bind a captured
// scenario instead (the `merge-scenario` data contract) to animate a real branch.
export const EXAMPLE: Scenario = {
  repo: "~/repo",
  worktree: "~/repo.feature",
  branch: "feature",
  target: "main",
  base: [
    { hash: "3e1f0c2", subject: "History main and feature share." },
    { hash: "8a4d7b1", subject: "Where feature forked off main." },
  ],
  ahead: [
    {
      hash: "e90b4f6",
      subject: "Another agent's change, landed on main after feature forked.",
    },
  ],
  commits: [
    { hash: "b72c9e4", subject: "wip" },
    { hash: "51e0d3a", subject: "fix" },
  ],
  dirty: 3,
  files: 3,
  insertions: 84,
  message: "feat: add merge animation",
  hooks: {
    "pre-merge": [
      {
        name: "test",
        command: "cargo test",
        output: "test result: ok. 214 passed; 0 failed",
      },
    ],
    "pre-remove": [{ name: "snapshot", command: "" }],
    "post-merge": [{ name: "install", command: "" }],
  },
};

// Commits the film invents (squash, rebased copies, merge commit) get stable fake
// hashes derived from what they stand for, so a scenario always draws the same film.
function fakeHash(seed: string) {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 0).toString(16).padStart(8, "0").slice(0, 7);
}

const MAX_FEATURE_NODES = 3;

export function compile(f: MergeFlags, sc = EXAMPLE) {
  const world: Snapshot = {
    nodes: {},
    edges: {},
    refs: {},
    trees: {},
    chips: {},
    notes: {},
    flash: { o: 0 },
  };
  const scenes: (Scene & { start: number })[] = [];
  const status: Record<string, StepStatus> = {};
  let chapter = "setup";
  let noted = chapter;
  let captionTone: CaptionTone = "ink";
  let caption = "";
  const removal = f.remove
    ? "Removed in step 7 if the run reaches it."
    : "Kept (--no-remove).";
  const T = sc.target;
  const B = sc.branch;

  // Each step explains itself with callouts on the elements it changes; a new step
  // clears the last one's, except where a failure's marker must stay to the end.
  const scene = (
    dur: number,
    mutate: ((world: Snapshot) => void) | null,
    lines: TerminalText[] = [],
    opts: { caption?: string; ease?: Scene["ease"] } = {},
  ) => {
    const from = clone(world);
    if (chapter !== noted) {
      noted = chapter;
      for (const n of Object.values(world.notes)) if (!n.keep) n.o = 0;
    }
    mutate?.(world);
    scenes.push({
      chapter,
      dur,
      start: 0,
      from,
      to: clone(world),
      lines,
      caption: opts.caption ?? caption,
      captionTone,
      ease: opts.ease ?? "inOut",
    });
  };
  // A callout: `at` is a node id, ref id (`ref:main`), chip id (`chip:pre`), tree id
  // (`tree:feature`) or {x, y}; `from` makes it an arrow from one anchor to another.
  const note = (id: string, props: Omit<Note, "o" | "tone" | "side"> & Partial<Note>) =>
    (world.notes[id] = { o: 1, tone: "ink", side: "up", ...props });
  const begin = (key: string, state: StepStatus, words: string) => {
    chapter = key;
    status[key] = state;
    caption = words;
  };
  const node = (id: string, props: Omit<Commit, "o" | "r"> & Partial<Commit>) =>
    (world.nodes[id] = { o: 1, r: 13, ...props });
  const edge = (a: string, b: string, props: Partial<Edge> = {}) =>
    (world.edges[`${a}>${b}`] = { a, b, o: 1, dash: 0, ...props });
  const ref = (id: string, props: Omit<Ref, "o">) =>
    (world.refs[id] = { o: 1, ...props });
  const out = (text: string, tone = "ink", kind = "line"): TerminalText => ({
    text,
    tone,
    kind,
  });
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

  const ahead = f.moved ? sc.ahead : [];
  const moved = ahead.length > 0;
  const hooks = (kind: string) => sc.hooks?.[kind] ?? [];
  // The feature lane holds at most three nodes; older commits fold into the first.
  const room = MAX_FEATURE_NODES - (sc.dirty ? 1 : 0);
  const shown = sc.commits.slice(-room);
  const folded = sc.commits.length - shown.length;

  // Setup: the target's history, the branch, its uncommitted edits, and what landed since.
  const pieces = [
    sc.commits.length && plural(sc.commits.length, "commit"),
    sc.dirty && `${plural(sc.dirty, "uncommitted file")}`,
  ].filter(Boolean);
  caption =
    `${B}: ${pieces.join(", ")}` +
    (moved ? ` — and ${T} has moved on.` : `, on top of ${T}.`);
  scene(1.4, (w) => {
    sc.base.slice(-2).forEach((c, i, arr) => {
      node(`m${i + 1}`, {
        x: x(i),
        y: MAIN_Y,
        tone: "main",
        hash: c.hash,
        info:
          i === arr.length - 1
            ? `${c.subject} — where ${B} forked off ${T}.`
            : c.subject,
      });
      if (i) edge(`m${i}`, `m${i + 1}`, { tone: "main" });
    });
    ref("main", {
      at: `m${Math.min(2, sc.base.length)}`,
      tone: "main",
      side: -1,
      label: T,
      info: `The branch wt merge lands on. It moves only in step 5.`,
    });
    w.trees.repo = {
      o: 1,
      i: 0,
      path: sc.repo,
      branch: T,
      dirty: 0,
      note: "",
      info: `The primary worktree, on ${T}. The merge ends here.`,
    };
  });
  const forkId = `m${Math.min(2, sc.base.length)}`;
  const featIds: string[] = [];
  scene(1.8, (w) => {
    let prev = forkId;
    shown.forEach((c, i) => {
      const id = `f${i}`;
      const more =
        i === 0 && folded ? ` (+${plural(folded, "earlier commit")} before it)` : "";
      node(id, {
        x: x(2 + i),
        y: FEAT_Y,
        tone: "feat",
        hash: c.hash,
        info: `${c.subject}${more}`,
      });
      edge(prev, id, { tone: "feat" });
      featIds.push(id);
      prev = id;
    });
    if (sc.dirty) {
      node("wt", {
        x: x(2 + shown.length),
        y: FEAT_Y,
        tone: "feat",
        wip: 1,
        hash: `+${plural(sc.dirty, "file")}`,
        info: `Uncommitted edits in ${sc.worktree} — ${plural(sc.dirty, "file")}, not yet a commit.`,
      });
      edge(prev, "wt", { tone: "feat", dash: 1 });
      featIds.push("wt");
      note("dirty", {
        at: "wt",
        text: "not committed yet",
        side: "right",
        tone: "warn",
      });
    }
    note("fork", {
      at: forkId,
      text: `${B} forked here`,
      side: "down-left",
      tone: "feat",
    });
    ref("feature", {
      at: required(featIds.at(-1), "feature tip"),
      tone: "feat",
      side: 1,
      label: B,
      info: `The branch being merged. ${removal}`,
    });
    w.trees.feature = {
      o: 1,
      i: 1,
      path: sc.worktree,
      branch: B,
      dirty: sc.dirty,
      note: "",
      info: `The worktree wt merge runs in. ${removal}`,
    };
  });
  if (moved) {
    const last = required(ahead.at(-1), "new main tip");
    scene(1.3, (w) => {
      node("m3", {
        x: x(2),
        y: MAIN_Y,
        tone: "main",
        hash: ahead.length > 1 ? `+${ahead.length - 1} · ${last.hash}` : last.hash,
        info:
          ahead.length > 1
            ? `${plural(ahead.length, "commit")} landed on ${T} after the fork; the newest is "${last.subject}".`
            : `"${last.subject}" — landed on ${T} after ${B} forked.`,
      });
      edge(forkId, "m3", { tone: "main" });
      existing(w.refs, "main").at = "m3";
      note("ahead", {
        at: "m3",
        text:
          ahead.length > 1
            ? `${ahead.length} commits landed since`
            : "landed since the fork",
        side: "right",
        tone: "main",
      });
    });
  }
  const mainTip = moved ? "m3" : forkId;
  scene(1.0, null, [out(commandLine(f), "ink", "cmd")]);

  // 1 · Commit. Squash stages the edits itself, so the default run skips this step.
  let lane = [...featIds];
  if (f.squash || !sc.dirty) {
    begin(
      "commit",
      "skip",
      sc.dirty
        ? "1 · Commit — skipped: squashing will stage the uncommitted edits itself."
        : "1 · Commit — skipped: nothing uncommitted.",
    );
    scene(1.3, null);
  } else {
    const hash = fakeHash(`commit ${sc.worktree}`);
    begin(
      "commit",
      "run",
      "1 · Commit — the uncommitted edits become a commit of their own.",
    );
    scene(
      2.2,
      (w) => {
        Object.assign(existing(w.nodes, "wt"), {
          wip: 0,
          hash,
          info: "The uncommitted edits, committed by step 1.",
        });
        existing(w.edges, `${featIds.at(-2) ?? forkId}>wt`).dash = 0;
        existing(w.trees, "feature").dirty = 0;
      },
      [out("◎ Committing changes...", "muted"), out(`✓ Committed @ ${hash}`, "ok")],
    );
  }

  // 2 · Squash: every commit since the target plus swept-in edits become one.
  // wt squashes whenever there is more than one commit or anything uncommitted to sweep in.
  const squashable = sc.commits.length > 1 || sc.dirty > 0;
  if (f.squash && squashable) {
    const hash = fakeHash(`squash ${sc.commits.map((c) => c.hash).join()}`);
    const backup = fakeHash(`backup ${sc.worktree}`);
    begin(
      "squash",
      "run",
      `2 · Squash — ${lane.length > 2 ? "everything since the fork" : "both pieces of work"} becomes one commit.` +
        (sc.dirty ? " The old tip is backed up first." : ""),
    );
    scene(
      1.6,
      (w) => {
        if (sc.dirty) {
          ref("backup", {
            at: required(featIds.at(-1), "feature tip"),
            tone: "warn",
            side: 2,
            label: `refs/wt-backup/${B}`,
            info: "The pre-squash tip plus the uncommitted edits, saved so the squash can be undone.",
          });
        }
        existing(w.refs, "feature").o = 0;
        note("sweep", {
          at: required(featIds.at(-1), "feature tip"),
          text: "all of this becomes one commit",
          side: "right",
          tone: "squash",
        });
      },
      [
        out(
          `◎ Squashing ${plural(sc.commits.length, "commit")}${sc.dirty ? " & working tree changes" : ""}`,
          "muted",
        ),
        out(
          `  into a single commit (${plural(sc.files, "file")}, +${sc.insertions})...`,
          "muted",
        ),
        ...(sc.dirty ? [out(`↳ Backup created @ ${backup}`, "muted")] : []),
      ],
    );
    scene(
      2.2,
      (w) => {
        for (const id of featIds)
          Object.assign(existing(w.nodes, id), { x: x(2), o: 0 });
        let prev = forkId;
        for (const id of featIds) {
          existing(w.edges, `${prev}>${id}`).o = 0;
          prev = id;
        }
        node("sq", {
          x: x(2),
          y: FEAT_Y,
          tone: "squash",
          hash,
          r: 17,
          msg: `${sc.commits.length + (sc.dirty ? 1 : 0)}→1`,
          info: `One commit holding ${[
            ...sc.commits.map((c) => c.hash),
            ...(sc.dirty ? [`the ${plural(sc.dirty, "uncommitted file")}`] : []),
          ].join(", ")}.`,
        });
        edge(forkId, "sq", { tone: "squash" });
        note("squash", {
          at: "sq",
          text: `${featIds.length} pieces → 1 commit`,
          side: "down-left",
          tone: "squash",
        });
        if (w.refs.backup) w.refs.backup.o = 0;
        Object.assign(existing(w.refs, "feature"), { at: "sq", o: 1 });
        existing(w.trees, "feature").dirty = 0;
      },
      [out(`  ${sc.message}`, "ink"), out(`✓ Squashed @ ${hash}`, "ok")],
    );
    lane = ["sq"];
  } else {
    begin(
      "squash",
      "skip",
      f.squash
        ? "2 · Squash — skipped: there is only one commit."
        : "2 · Squash — skipped (--no-squash): each commit is kept.",
    );
    scene(1.3, null);
  }

  // 3 · Rebase onto the target. Nothing to replay when it hasn't moved.
  const first = required(lane[0], "branch tip");
  const hashOf = (w: World, id: string) => existing(w.nodes, id).hash;
  let failed: "conflict" | "rebase" | "premerge" | null = null;
  if (!moved) {
    begin("rebase", "skip", `3 · Rebase — skipped: ${B} already sits on ${T}'s tip.`);
    scene(1.3, null, [out("◎ No rebase needed", "muted")]);
  } else if (f.rebase && f.conflict) {
    begin(
      "rebase",
      "fail",
      `3 · Rebase — stops on a conflict: ${T} changed the same lines. The rebase is left open to resolve.`,
    );
    scene(0.8, null, [out(`◎ Rebasing onto ${T}...`, "muted")]);
    scene(
      2.8,
      (w) => {
        const n = existing(w.nodes, first);
        node(`${first}~`, {
          ...n,
          tone: "ghost",
          o: 0.55,
          msg: "",
          info: `The original ${n.hash}, still where it was.`,
        });
        Object.assign(n, {
          x: x(3),
          tone: "bad",
          hash: "conflict",
          info: `${n.hash} half-applied onto ${hashOf(w, "m3")}: a file has conflict markers.`,
        });
        lane
          .slice(1)
          .forEach((id, i) =>
            Object.assign(existing(w.nodes, id), { o: 0.35, x: x(4 + i) }),
          );
        existing(w.edges, `${forkId}>${first}`).o = 0;
        edge("m3", first, { tone: "bad", dash: 1 });
        existing(w.trees, "feature").note = "rebase in progress";
        note("stop", {
          at: first,
          text: "✗ stops here: conflict",
          side: "right",
          tone: "bad",
          keep: 1,
        });
        w.flash.o = 1;
      },
      [
        out(`✗ Rebase onto ${T} incomplete`, "bad"),
        out(`  Rebasing (1/${lane.length})`, "muted"),
        out("  CONFLICT (content): Merge conflict", "bad"),
      ],
    );
    failed = "conflict";
  } else if (f.rebase) {
    begin(
      "rebase",
      "run",
      `3 · Rebase — the work is replayed on top of ${T}'s new tip, as new commits.`,
    );
    scene(0.8, null, [out(`◎ Rebasing onto ${T}...`, "muted")]);
    scene(
      2.4,
      (w) => {
        // Rebased commits are new commits: fresh hashes, one step right of the target's
        // tip, with a fading ghost left where the originals stood.
        lane.forEach((id, i) => {
          const n = existing(w.nodes, id);
          node(`${id}~`, {
            ...n,
            tone: "ghost",
            o: 0.55,
            msg: "",
            info: `The original ${n.hash}, left behind by the rebase.`,
          });
          Object.assign(n, {
            x: x(3 + i),
            hash: fakeHash(`rebased ${n.hash}`),
            info: `${n.hash} replayed onto ${hashOf(w, "m3")}: same change, new parent, so a new hash.`,
          });
        });
        existing(w.edges, `${forkId}>${first}`).o = 0;
        edge("m3", first, { tone: lane.length > 1 ? "feat" : "squash" });
        note("replay", {
          from: `${lane.at(-1)}~`,
          at: required(lane.at(-1), "feature tip"),
          text: "replayed on the new tip: new hash",
          tone: "ink",
        });
      },
      [out(`✓ Rebased onto ${T}`, "ok")],
    );
    scene(0.9, (w) => {
      for (const id of lane) existing(w.nodes, `${id}~`).o = 0;
    });
  } else {
    begin(
      "rebase",
      "fail",
      `3 · Rebase — refused (--no-rebase): ${T} can't fast-forward to a branch that isn't on top of it.`,
    );
    scene(
      2.6,
      (w) => {
        w.flash.o = 1;
        Object.assign(existing(w.refs, "main"), { tone: "bad" });
        note("stop", {
          at: first,
          text: `✗ stops here: not on top of ${T}`,
          side: "right",
          tone: "bad",
          keep: 1,
        });
      },
      [out(`✗ Branch not rebased onto ${T}`, "bad")],
    );
    failed = "rebase";
  }

  // 4 · Pre-merge hooks run against the exact tree that will land.
  const pre = hooks("pre-merge");
  if (!failed && !pre.length) {
    begin(
      "premerge",
      "skip",
      "4 · Pre-merge hooks — none configured in .config/wt.toml, so nothing runs.",
    );
    scene(1.3, null);
  } else if (!failed) {
    const chipAt = { x: GRAPH_X - 20, y: 420 };
    const names = pre.map((h) => h.name).join(", ");
    const label = `pre-merge · ${(pre.length === 1 && pre[0]?.command) || names}`;
    begin(
      "premerge",
      f.hookFails ? "fail" : "run",
      f.hookFails
        ? `4 · Pre-merge hooks — a hook fails, so nothing lands. ${T} is untouched.`
        : `4 · Pre-merge hooks — local CI: they run on the rebased result, before ${T} moves.`,
    );
    scene(
      0.6,
      (w) => {
        note("tested", {
          at: required(lane.at(-1), "feature tip"),
          text: "this exact commit is what gets tested",
          side: "right",
          tone: "warn",
        });
        w.chips.pre = {
          ...chipAt,
          o: 1,
          p: 0,
          state: "run",
          label,
          info: `[pre-merge] ${pre.map((h) => (h.command ? `${h.name} = "${h.command}"` : h.name)).join("; ")} in .config/wt.toml. Runs on the rebased tree, the exact one that lands; a failure aborts the merge.`,
        };
      },
      pre.flatMap((h) => [
        out(`◎ Running pre-merge project:${h.name}`, "muted"),
        ...(h.command ? [out(`  ${h.command}`, "ink")] : []),
      ]),
    );
    if (f.hookFails) {
      const h = required(pre[0], "pre-merge hook");
      scene(1.8, (w) => (existing(w.chips, "pre").p = 0.72), [
        out("  ... FAILED", "bad"),
      ]);
      scene(
        2.4,
        (w) => {
          existing(w.chips, "pre").state = "fail";
          existing(w.chips, "pre").label = `${label} failed`;
          note("stop", {
            at: "ref:main",
            text: `✗ stops here: ${T} never moves`,
            side: "right",
            tone: "bad",
            keep: 1,
          });
          w.flash.o = 1;
        },
        [
          out(`✗ pre-merge project:${h.name} failed`, "bad"),
          ...(status.squash === "run"
            ? [out("↳ The branch stays squashed.", "muted")]
            : []),
        ],
      );
      failed = "premerge";
    } else {
      scene(
        1.9,
        (w) => (existing(w.chips, "pre").p = 1),
        pre.filter((h) => h.output).map((h) => out(`  ${h.output}`, "ok")),
      );
      scene(0.6, (w) => {
        existing(w.chips, "pre").state = "ok";
        existing(w.chips, "pre").label = `${label} ✓`;
      });
    }
  }

  // 5 · Merge: move the target to the branch tip, or record a merge commit with --no-ff.
  if (!failed) {
    const tipId = required(lane.at(-1), "feature tip");
    const count = lane.length;
    begin(
      "merge",
      "run",
      f.ff
        ? `5 · Merge — a fast-forward: ${T} simply moves to the branch tip. History stays linear.`
        : "5 · Merge — --no-ff records a merge commit, keeping the branch visible in history.",
    );
    const stats = `${plural(count, "commit")}, ${plural(sc.files, "file")}, +${sc.insertions}`;
    scene(
      0.8,
      (w) => {
        if (w.chips.pre) w.chips.pre.o = 0;
      },
      [
        out(
          `◎ Merging ${plural(count, "commit")} to ${T}${f.ff ? "" : " (--no-ff)"}`,
          "muted",
        ),
      ],
    );
    if (f.ff) {
      scene(
        2.4,
        (w) => {
          for (const id of lane)
            Object.assign(existing(w.nodes, id), { y: MAIN_Y, tone: "main" });
          existing(w.refs, "main").at = tipId;
          note("ff", { from: mainTip, at: tipId, text: "", tone: "main" });
          note("ffto", {
            at: tipId,
            text: `${T} moved here: a fast-forward`,
            side: "right",
            tone: "main",
          });
          for (const e of Object.values(w.edges))
            if (lane.includes(e.b) && e.o > 0) e.tone = "main";
        },
        [out(`✓ Merged to ${T} (${stats})`, "ok")],
      );
    } else {
      scene(
        2.6,
        (w) => {
          const hash = fakeHash(`merge ${hashOf(w, tipId)}`);
          node("mm", {
            x: existing(w.nodes, tipId).x + STEP_X,
            y: MAIN_Y,
            tone: "main",
            hash,
            r: 15,
            merge: 1,
            info: `Merge commit from --no-ff: parents ${hashOf(w, mainTip)} and ${hashOf(w, tipId)}.`,
          });
          edge(mainTip, "mm", { tone: "main" });
          edge(tipId, "mm", { tone: "main" });
          existing(w.refs, "main").at = "mm";
          note("mm", {
            at: "mm",
            text: "merge commit: two parents",
            side: "right",
            tone: "main",
          });
        },
        [out(`✓ Merged to ${T} (${stats}, --no-ff)`, "ok")],
      );
    }
  }

  // 6 · Pre-remove hooks, then 7 · cleanup of the worktree and branch.
  if (!failed) {
    const rm = hooks("pre-remove");
    if (f.remove) {
      if (rm.length) {
        begin(
          "preremove",
          "run",
          "6 · Pre-remove hooks — a last chance to act before the worktree goes.",
        );
        scene(
          1.6,
          (w) => {
            w.chips.rm = {
              x: GRAPH_X + 380,
              y: 440,
              o: 1,
              p: 1,
              state: "ok",
              label: "pre-remove ✓",
              info: "[pre-remove] hooks run before the worktree is deleted; a failure keeps it.",
            };
          },
          rm.map((h) => out(`◎ Running pre-remove project:${h.name}`, "muted")),
        );
      } else {
        begin(
          "preremove",
          "skip",
          "6 · Pre-remove hooks — none configured, so nothing runs.",
        );
        scene(1.1, null);
      }
      begin(
        "cleanup",
        "run",
        `7 · Cleanup — the worktree and branch are removed in the background; you land in ${T}.`,
      );
      scene(
        2.2,
        (w) => {
          if (w.chips.rm) w.chips.rm.o = 0;
          Object.assign(existing(w.trees, "feature"), { o: 0, gone: 1 });
          existing(w.refs, "feature").o = 0;
          existing(w.trees, "repo").here = 1;
          note("gone", {
            at: "tree:feature",
            text: "worktree and branch removed",
            side: "up",
            tone: "muted",
          });
        },
        [
          out(`◎ Removing ${B} worktree & branch`, "muted"),
          out(`  in background (same commit as ${T})`, "muted"),
          out(`○ Switched to worktree for ${T} @ ${sc.repo}`, "ink"),
        ],
      );
    } else {
      begin(
        "preremove",
        "skip",
        "6 · Pre-remove hooks — skipped: nothing is being removed.",
      );
      scene(1.1, null);
      begin(
        "cleanup",
        "skip",
        "7 · Cleanup — skipped (--no-remove): the worktree stays for more work.",
      );
      scene(1.6, null, [out("○ Worktree preserved (--no-remove)", "ink")]);
    }
    const post = hooks("post-merge");
    if (post.length) {
      begin(
        "postmerge",
        "run",
        `8 · Post-merge hooks — run in the background from ${T}, after you already have your prompt back.`,
      );
      scene(
        2.6,
        (w) => {
          w.chips.post = {
            x: GRAPH_X - 20,
            y: 420,
            o: 1,
            p: 1,
            state: "bg",
            label: `post-merge · ${post.map((h) => h.name).join(", ")} (background)`,
            info: `[post-merge] hooks run in the background from ${sc.repo}, after the prompt returns.`,
          };
          note("bg", {
            at: "chip:post",
            text: "runs after your prompt is back",
            side: "right",
            tone: "muted",
          });
        },
        [
          ...post.map((h) =>
            out(`◎ Running post-merge: ${h.name} @ ${sc.repo}`, "muted"),
          ),
          out("$ ▍", "ink"),
        ],
      );
    } else {
      begin("postmerge", "skip", "8 · Post-merge hooks — none configured.");
      scene(1.3, null, [out("$ ▍", "ink")]);
    }
  }

  // End card.
  chapter = "end";
  const verbs: Record<string, string> = {
    commit: "committed",
    squash: "squashed",
    rebase: "rebased",
    premerge: "tested",
    merge: "merged",
    cleanup: "cleaned up",
  };
  const ran = Object.entries(verbs)
    .filter(([k]) => status[k] === "run")
    .map(([, verb]) => verb);
  const kept = ran.filter((v) => v === "squashed" || v === "rebased");
  const endTitle = failed
    ? {
        rebase: "Rebase refused.",
        conflict: "Stopped mid-rebase.",
        premerge: `A hook failed. ${T} never moved.`,
      }[failed]
    : "Landed.";
  const endSub = failed
    ? {
        rebase: `--no-rebase requires ${T} to be an ancestor of the resulting branch.`,
        conflict: `Resolve the conflict in ${sc.worktree}, then run wt merge again. ${T} is untouched.`,
        premerge: `Fix it and run wt merge again${kept.length ? ` — it's already ${kept.join(" and ")}` : ""}.`,
      }[failed]
    : `One command: ${ran.join(", ")}.` + (f.remove ? "" : " The worktree stays.");
  caption = `${endTitle} ${endSub}`;
  captionTone = failed ? "bad" : "ok";
  scene(
    1.6,
    (w) => {
      w.flash.o = 0;
      if (!failed)
        note("landed", {
          at: "ref:main",
          text: `✓ ${T} is here now`,
          side: "right",
          tone: "ok",
        });
    },
    [],
    { ease: "out" },
  );
  scene(3.4, null);

  for (const key of CHAPTERS) status[key] ??= "unreached";
  let t = 0;
  for (const s of scenes) {
    s.start = t;
    t += s.dur;
  }
  const starts: Record<string, number> = {};
  for (const s of scenes) starts[s.chapter] ??= s.start;
  const maxCommitX = Math.max(
    ...scenes.flatMap((scene) => Object.values(scene.to.nodes).map((node) => node.x)),
  );
  return { scenes, total: t, status, starts, failed, scenario: sc, maxCommitX };
}

// ---------------------------------------------------------------------------------
// Frame: (film, t) → an eased world plus the terminal and caption at that moment

export type MergeFilm = ReturnType<typeof compile>;

function required<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw new Error(`Merge film has no ${name}`);
  return value;
}

const existing = <T>(group: Record<string, T>, id: string) => required(group[id], id);

function mixGroup<T extends Opacity>(
  from: Record<string, T>,
  to: Record<string, T>,
  progress: number,
  geometry: (from: T, to: T, p: number) => Partial<T> = () => ({}),
): Record<string, T> {
  const out: Record<string, T> = {};
  for (const id of new Set([...Object.keys(from), ...Object.keys(to)])) {
    const left = from[id] ?? { ...existing(to, id), o: 0 };
    const right = to[id] ?? { ...left, o: 0 };
    out[id] = {
      ...left,
      ...right,
      ...(progress < 0.5 ? left : right),
      ...geometry(left, right, progress),
      o: lerp(left.o, right.o, progress),
    };
  }
  return out;
}

const between = (a: number | undefined, b: number | undefined, p: number) =>
  a === undefined || b === undefined ? (a ?? b) : lerp(a, b, p);

const filmTime = (film: MergeFilm, t: number) =>
  Math.max(0, Math.min(film.total - 1e-6, t));

export function sceneAt(film: MergeFilm, t: number) {
  const time = filmTime(film, t);
  return required(
    film.scenes.findLast((scene) => scene.start <= time),
    "scene",
  );
}

export function frame(film: MergeFilm, t: number): MergeFrame {
  t = filmTime(film, t);
  const s = sceneAt(film, t);
  const raw = clamp01((t - s.start) / s.dur);
  const p = s.ease === "out" ? easeOut(raw) : easeInOut(raw);
  const { from, to } = s;
  const nodes = mixGroup(from.nodes, to.nodes, p, (a, b) => ({
    x: lerp(a.x, b.x, p),
    y: lerp(a.y, b.y, p),
    r: lerp(a.r, b.r, p),
    wip: between(a.wip, b.wip, p),
    merge: between(a.merge, b.merge, p),
  }));
  const edges = mixGroup(from.edges, to.edges, p, (a, b) => ({
    dash: lerp(a.dash, b.dash, p),
  }));
  // Refs travel between nodes: interpolate between where each end node is now.
  const refs: MergeFrame["world"]["refs"] = {};
  for (const [id, ref] of Object.entries(mixGroup(from.refs, to.refs, p))) {
    const n0 = existing(nodes, from.refs[id]?.at ?? ref.at);
    const n1 = existing(nodes, to.refs[id]?.at ?? ref.at);
    refs[id] = { ...ref, x: lerp(n0.x, n1.x, p), y: lerp(n0.y, n1.y, p) };
  }
  const trees = mixGroup(from.trees, to.trees, p, (a, b) => ({
    dirty: lerp(a.dirty, b.dirty, p),
    here: between(a.here, b.here, p),
    gone: between(a.gone, b.gone, p),
  }));
  const chips = mixGroup(from.chips, to.chips, p, (a, b) => ({
    p: lerp(a.p, b.p, p),
  }));
  const notes = mixGroup(from.notes, to.notes, p);
  // A flash is an impulse: it peaks mid-scene and settles.
  const flash = to.flash.o > from.flash.o ? Math.sin(Math.PI * raw) : 0;
  const lines: TerminalLine[] = [];
  for (const sc of film.scenes) {
    if (sc.start > t) break;
    const n = sc.lines.length;
    sc.lines.forEach((l, k) => {
      const lead = n === 1 ? 0 : (k / n) * 0.7;
      const at = sc.start + lead * sc.dur;
      if (t < at) return;
      const shown =
        sc !== s ? 1 : clamp01((t - at) / (sc.dur * (l.kind === "cmd" ? 0.8 : 0.12)));
      // Appearance and seeking have different meanings: a line can enter during
      // motion, but selecting it holds the complete result of its scene.
      lines.push({ ...l, shown, at, seekAt: sc.start + sc.dur - 0.01 });
    });
  }
  return {
    world: { nodes, edges, refs, trees, chips, notes },
    lines,
    flash,
    caption: s.caption,
    captionTone: s.captionTone,
    chapter: s.chapter,
    t,
  };
}
