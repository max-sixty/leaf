/** The lives. Each is one session's story, told by acts on a real process, and at each
 *  turn of it `L.is` writes down what is true, and from what evidence, before Fleet is
 *  read. `short` holds a state 7 s and the rest hold it for 61 s and a reload. */
import fs from "node:fs";
import {
  LAB,
  Session,
  alive,
  choose,
  envOf,
  events,
  leaf,
  listingOf,
  now,
  post,
  script,
  sh,
  sleep,
  truth,
  until,
} from "./lab.mjs";

/* What the person should be able to read off the rail. */
const base = { listed: true, questions: 0, unread: 0, window: false };
export const WORKS = { ...base, mark: "running", band: "Running" };
export const IDLE = { ...base, mark: "idle", band: "Quiet" };
export const ASKS = (n = 1) => ({
  ...base,
  mark: "waiting_me",
  band: "Needs attention",
  questions: n,
});
export const WORKS_ASKING = (n = 1) => ({
  ...WORKS,
  band: "Needs attention",
  questions: n,
});
export const DIALOG = {
  ...base,
  mark: "awaiting_user",
  band: "Needs attention",
  window: true,
};
export const STOPPED = { ...base, mark: "stalled", band: "Needs attention" };
export const UNREAD = (n = 1) => ({
  ...base,
  band: "Unread",
  mark: "idle",
  unread: n,
});
/** Its process has gone while nothing was in hand. Leaf keeps its pages and resumes the
 *  conversation for what the person does there, so an idle row is no lie. */
export const ENDED = { ended: true };
/** Its process died with work in hand, which nobody goes on with. */
export const DIED = { ended: true, died: true };
export const ABSENT = { listed: false };
export const PAGELESS = { listed: true, mark: "idle", band: "Quiet" };
/** A session with no page: what the list should say if it says anything of it. */
export const PAGELESS_WAITS = { listed: true, waits: true };

export const lives = {};
const life = (name, story) => (lives[name] = story);
const mk = (name, n = 1, q = "") => ({
  bash: `mkpage "$PWD/p${n}" '${name} p${n}' ${q ? `'${q}'` : ""}`,
});
const work = (s, w) => ({
  bash: `work ${s} ${w ?? ""}`,
  desc: "Work on it",
  timeout: 600000,
});
const say = (text) => ({ say: text });
const curl = { bash: "curl -s http://127.0.0.1:9/", desc: "Fetch it" };
const PROMPT = /Do you want to proceed|Yes, and|1\. Yes/;
const ask = (question) => ({
  tool: "AskUserQuestion",
  input: {
    questions: [
      {
        question,
        header: "Store",
        multiSelect: false,
        options: [
          { label: "Alpha", description: "The first" },
          { label: "Beta", description: "The second" },
        ],
      },
    ],
  },
});
const CHOOSER = /Enter to select|↑\/↓ to navigate/;
const agent = (name, part, more = {}) => ({
  tool: "Agent",
  input: {
    description: "Look into it",
    prompt: `run ${name}#${part}`,
    subagent_type: "general-purpose",
    ...more,
  },
});

/** A session in a terminal with its first page up and its first turn over. */
async function withPage(L, { q = "", n = 1, parts = {}, real = false } = {}) {
  L.script({
    1: [
      ...Array.from({ length: n }, (_, i) =>
        mk(L.name, i + 1, i === 0 ? q : ""),
      ),
      say("Ready one."),
    ],
    wake: [say("Heard it.")],
    ...parts,
  });
  const s = await L.session({ real });
  await s.play(1);
  const at = await s.shows(/Ready one\./);
  L.last = at;
  return s;
}

/* ---- starting ---- */
life("start-plain", async (L) => {
  const s = await withPage(L);
  await L.is("turn over, page up, nothing asked", IDLE, { at: L.last });
  L.script({ 2: [work(75), say("Two done.")] });
  const t = await s.play(2);
  await L.is("at work on a prompt", WORKS, { at: t, proof: /work 75|Running/ });
  await L.is("turn over", IDLE, { at: await s.shows(/Two done\./, 90e3) });
});
life("start-pageless", async (L) => {
  L.script({
    1: [work(70), say("One done.")],
    2: [mk(L.name), say("Page up.")],
  });
  const s = await L.session();
  await L.is("runs, no page, nothing said", PAGELESS, { at: s.startedAt });
  const t = await s.play(1);
  await L.is(
    "at work, no page",
    { listed: true, mark: "running", band: "Running" },
    { at: t },
  );
  await s.shows(/One done/, 90e3);
  await s.play(2);
  await L.is("takes up a page", IDLE, { at: await s.shows(/Page up/) });
});
life("start-long-first-turn", async (L) => {
  L.script({ 1: [mk(L.name), work(65), say("One done.")] });
  const s = await L.session();
  await s.play(1);
  await until(() => listingOf(s.page()), "page up");
  await L.is("page up, same turn still working", WORKS);
  await L.is("turn over", IDLE, { at: await s.shows(/One done/, 90e3) });
});
life("quick-turns", async (L) => {
  const s = await withPage(L, {
    parts: {
      2: [say("Quick two.")],
      3: [say("Quick three.")],
      4: [work(1), say("Quick four.")],
    },
  });
  await s.play(2);
  await s.shows(/Quick two/);
  await s.play(3);
  await s.shows(/Quick three/);
  await s.play(4);
  await L.is("three turns in a few seconds, now over", IDLE, {
    at: await s.shows(/Quick four/),
  });
});
life("turn-ends-as-next-begins", async (L) => {
  const s = await withPage(L, {
    parts: {
      2: [work(4), say("Two over.")],
      3: [work(66), say("Three over.")],
    },
  });
  await s.play(2);
  await sleep(1500);
  await s.type(`run ${L.name}#3`);
  await s.shows(/Two over/);
  const t = now();
  await L.is("a queued prompt took the next turn at once", WORKS, { at: t });
  await L.is("over", IDLE, { at: await s.shows(/Three over/, 90e3) });
});

/* ---- a question on the page ---- */
for (const [name, answer] of Object.entries({
  "ask-answer-page": (L, s) => choose(s.page()),
  "ask-answer-press": (L, s) => L.pressOnPage(s.page(), "Alpha"),
  "ask-answer-summary": (L) =>
    L.pressInSummary(`Which store for ${L.name}?`, "Alpha"),
  "ask-answer-summary-2": (L) =>
    L.pressInSummary(`Which store for ${L.name}?`, "Beta"),
}))
  life(name, async (L) => {
    const s = await withPage(L, {
      q: `Which store for ${L.name}?`,
      parts: {
        wake: [
          work(20),
          { bash: `mkpage "$PWD/p1" '${L.name} p1'` },
          say("Took it."),
        ],
      },
    });
    await L.is("asks on its page", ASKS(), { at: L.last });
    const t = (await answer(L, s)) ?? now();
    await L.is(
      "answered, the session woken to act on it",
      { ...WORKS, mark: ["running"] },
      { at: t, short: 16 },
    );
    await L.is(
      "acted on, turn over",
      { ...IDLE, questions: 0 },
      { at: await s.shows(/Took it/, 60e3) },
    );
  });
life("ask-answer-terminal", async (L) => {
  const s = await withPage(L, {
    q: "Which store?",
    parts: { 2: [mk(L.name), say("Settled here.")] },
  });
  await L.is("asks on its page", ASKS(), { at: L.last });
  await s.play(2);
  await L.is("answered in the terminal, question taken off", IDLE, {
    at: await s.shows(/Settled here/),
  });
});
life("ask-answer-at-once", async (L) => {
  L.script({
    1: [mk(L.name, 1, "Which store?"), work(5), say("Asked.")],
    wake: [say("Took it.")],
  });
  const s = await L.session();
  await s.play(1);
  await until(() => listingOf(s.page())?.questions.length, "asked", 60e3, 50);
  await choose(s.page());
  await s.shows(/Took it|Asked\./);
  await sleep(4000);
  await L.is("answered within a second of being asked, mid-turn", IDLE, {
    at: now(),
  });
});
life("ask-mid-turn", async (L) => {
  L.script({ 1: [mk(L.name, 1, "Which store?"), work(66), say("Asked.")] });
  const s = await L.session();
  await s.play(1);
  await until(() => listingOf(s.page()), "page up");
  await L.is("asks while it works on", WORKS_ASKING());
  await L.is("turn over, question stands", ASKS(), {
    at: await s.shows(/Asked\./, 90e3),
  });
});
life("ask-withdrawn", async (L) => {
  const s = await withPage(L, {
    q: "Which store?",
    parts: { 2: [mk(L.name), work(64), say("Dropped it.")] },
  });
  await L.is("asks", ASKS(), { at: L.last, short: 8 });
  await s.play(2);
  await until(
    async () =>
      !/pick-alpha/.test(fs.readFileSync(`${s.page()}/index.html`, "utf8")),
    "withdrawn",
  );
  await L.is("took its question back, working on", WORKS);
  await L.is("over", IDLE, { at: await s.shows(/Dropped it/, 90e3) });
});
life("ask-two-pages", async (L) => {
  L.script({
    1: [
      mk(L.name, 1, "Which store?"),
      mk(L.name, 2, "Which queue?"),
      say("Asked both."),
    ],
    wake: [say("Took it.")],
  });
  const s = await L.session();
  await s.play(1);
  await L.is(
    "two pages, a question on each",
    { ...ASKS(2), pages: 2 },
    { at: await s.shows(/Asked both/) },
  );
  const t = await choose(s.page(2));
  await s.shows(/Took it/);
  void t;
  await L.is("one answered", { ...ASKS(1), pages: 2 });
});
life("ask-answered-twice", async (L) => {
  const s = await withPage(L, { q: "Which store?" });
  await choose(s.page(), "pick-alpha");
  await sleep(600);
  await choose(s.page(), "pick-beta");
  await s.shows(/Heard it/);
  await sleep(5000);
  await L.is("answered, then changed within a second", IDLE);
});
life("ask-answer-dead", async (L) => {
  const s = await withPage(L, { q: "Which store?" });
  const t = s.kill();
  await L.is("killed while its question waits", ENDED, {
    at: t,
    proof: () => !alive(s.pid),
  });
});

life("dead-then-answered", async (L) => {
  const s = await withPage(L, {
    q: "Which store?",
    parts: { wake: [work(15), mk(L.name), say("Took it.")] },
  });
  s.kill();
  await sleep(8000);
  const t = await choose(s.page());
  await L.is("killed, then its question answered: Leaf resumes it", WORKS, {
    at: t,
    short: 24,
  });
  await until(
    () => !/pick-alpha/.test(fs.readFileSync(`${s.page()}/index.html`, "utf8")),
    "acted on",
    90e3,
  );
  await sleep(3000);
  await L.is("the resumed run acted on it and ended", ENDED);
});

/* ---- threads ---- */
const openThread = (name, q = true) => ({
  bash: `leaf thread create "$PWD/p1" --title 'Thread of ${name}' --text 'Shall I go on?' ${q ? "--question" : ""}`,
});
for (const [name, how] of [
  ["thread-ask-page", "page"],
  ["thread-ask-terminal", "terminal"],
])
  life(name, async (L) => {
    const s = await withPage(L, {
      parts: {
        2: [openThread(L.name), say("Asked there.")],
        wake: [
          { bash: `leaf thread reply {{ref}} --done --text 'Going on.'` },
          say("Answered there."),
        ],
      },
    });
    await s.play(2);
    await L.is(
      "asks in a thread",
      { ...ASKS(1), unread: [0, 1] },
      { at: await s.shows(/Asked there/) },
    );
    const made = (await events(s.page()))
      .filter((e) => e.kind === "comment")
      .at(-1);
    if (how === "page") {
      await post(s.page(), {
        kind: "reply",
        revision: 1,
        parent: made.id,
        text: "Yes, go on.",
      });
      await s.shows(/Answered there/, 60e3);
      await L.is("answered there, the agent replied", { ...UNREAD(1) });
    } else {
      L.script({
        3: [
          { bash: `leaf thread resolve "$PWD/p1" ${made.id}` },
          say("Closed it."),
        ],
      });
      await s.play(3);
      await L.is(
        "answered in the terminal, thread resolved",
        { ...IDLE, unread: [0, 1], band: ["Quiet", "Unread"] },
        { at: await s.shows(/Closed it/) },
      );
    }
  });
life("thread-tell", async (L) => {
  const s = await withPage(L, {
    parts: { 2: [openThread(L.name, false), say("Told there.")] },
  });
  await s.play(2);
  await L.is("left a message to read", UNREAD(1), {
    at: await s.shows(/Told there/),
  });
  const told = (await events(s.page()))
    .filter((e) => e.kind === "comment")
    .at(-1).id;
  await post(s.page(), {
    kind: "read",
    messages: [{ message: told, version: told }],
  });
  await L.is("read on its page", { ...IDLE });
});
life("thread-user-comment", async (L) => {
  const s = await withPage(L, {
    parts: {
      wake: [
        work(12),
        { bash: `leaf thread reply {{ref}} --done --text 'Done so.'` },
        say("Replied there."),
      ],
    },
  });
  await post(s.page(), {
    kind: "comment",
    revision: 1,
    text: "Please look at this.",
    anchor: { element: "words" },
  });
  await L.is("the person wrote, the session was woken", WORKS, { short: 11 });
  await L.is("replied", UNREAD(1), {
    at: await s.shows(/Replied there/, 60e3),
  });
});
life("thread-user-comment-ignored", async (L) => {
  const s = await withPage(L);
  await post(s.page(), {
    kind: "comment",
    revision: 1,
    text: "Please look at this.",
    anchor: { element: "words" },
  });
  await s.shows(/Heard it/, 60e3);
  await L.is("read the person's comment and ended its turn with no reply", {
    ...base,
    mark: ["idle", "stalled"],
    band: ["Quiet", "Needs attention"],
  });
});
life("comment-mid-turn", async (L) => {
  const s = await withPage(L, { parts: { 2: [work(66), say("Two over.")] } });
  await s.play(2);
  await sleep(2000);
  await post(s.page(), {
    kind: "comment",
    revision: 1,
    text: "One more thing.",
    anchor: { element: "words" },
  });
  await L.is("at work, a comment came in", WORKS);
});

/* ---- a question in the terminal ---- */
for (const [name, paged] of [
  ["dialog-ask", true],
  ["dialog-ask-pageless", false],
])
  life(name, async (L) => {
    L.script({
      1: [...(paged ? [mk(L.name)] : []), say("Ready one.")],
      2: [ask("Which store?"), work(20), say("Chosen.")],
    });
    const s = await L.session();
    await s.play(1);
    await s.shows(/Ready one/);
    await s.play(2);
    await L.is("asks in its terminal", paged ? DIALOG : PAGELESS_WAITS, {
      at: await s.shows(CHOOSER),
      proof: CHOOSER,
    });
    const t = now();
    await s.key("Enter");
    if (paged) {
      await L.is("answered there, working on", WORKS, { at: t, short: 14 });
      await L.is("over", IDLE, { at: await s.shows(/Chosen/, 60e3) });
    }
  });
life("dialog-ask-escaped", async (L) => {
  const s = await withPage(L, {
    parts: { 2: [ask("Which store?"), say("Chosen.")] },
  });
  await s.play(2);
  await s.shows(CHOOSER);
  await sleep(3000);
  const t = now();
  await s.key("Escape");
  await until(async () => !CHOOSER.test(await s.pane()), "dialog shut");
  await L.is("the person shut the question with Escape", IDLE, { at: t });
});
life("dialog-and-page-question", async (L) => {
  const s = await withPage(L, {
    q: "Which store?",
    parts: { 2: [ask("Which queue?"), say("Chosen.")] },
  });
  await s.play(2);
  await L.is(
    "a question on the page and one in the terminal",
    { ...DIALOG, questions: 1 },
    { at: await s.shows(CHOOSER) },
  );
  await s.key("Enter");
  await L.is("the terminal's answered", ASKS(1), {
    at: await s.shows(/Chosen/),
  });
});

/* ---- a permission prompt ---- */
life("permit", async (L) => {
  const s = await withPage(L, {
    parts: { 2: [curl, work(20), say("Got it.")] },
  });
  await s.play(2);
  await L.is("waits at a permission prompt", DIALOG, {
    at: await s.shows(PROMPT),
    proof: PROMPT,
  });
  const t = now();
  await s.key("Enter");
  await L.is("allowed, working on", WORKS, { at: t, short: 14 });
  await L.is("over", IDLE, { at: await s.shows(/Got it/, 60e3) });
});
life("permit-deny", async (L) => {
  const s = await withPage(L, { parts: { 2: [curl, say("Got it.")] } });
  await s.play(2);
  await s.shows(PROMPT);
  await sleep(4000);
  const t = now();
  await s.key("Escape");
  await until(async () => !PROMPT.test(await s.pane()), "prompt shut");
  await L.is("denied with Escape, turn over", IDLE, { at: t });
});
life("permit-pageless", async (L) => {
  L.script({ 1: [curl, say("Got it.")] });
  const s = await L.session();
  await s.play(1);
  await L.is("waits at a permission prompt, no page", PAGELESS_WAITS, {
    at: await s.shows(PROMPT),
    proof: PROMPT,
  });
});
life("permit-quick", async (L) => {
  const s = await withPage(L, {
    parts: { 2: [curl, work(64), say("Got it.")] },
  });
  await s.play(2);
  await s.shows(PROMPT);
  await sleep(500);
  const t = now();
  await s.key("Enter");
  await L.is("allowed half a second after it asked", WORKS, { at: t });
  await s.shows(/Got it/, 90e3);
});
life("permit-two-pages", async (L) => {
  const s = await withPage(L, { n: 2, parts: { 2: [curl, say("Got it.")] } });
  await s.play(2);
  await L.is(
    "waits at a prompt, two pages",
    { ...DIALOG, pages: 2 },
    { at: await s.shows(PROMPT) },
  );
});
life("permit-killed", async (L) => {
  const s = await withPage(L, { parts: { 2: [curl, say("Got it.")] } });
  await s.play(2);
  await s.shows(PROMPT);
  await sleep(4000);
  const t = s.kill();
  await L.is("killed at its prompt", DIED, {
    at: t,
    proof: () => !alive(s.pid),
  });
});
life("permit-twice", async (L) => {
  const s = await withPage(L, {
    parts: {
      2: [
        curl,
        { ...curl, bash: "curl -s http://127.0.0.1:10/" },
        say("Got it."),
      ],
    },
  });
  await s.play(2);
  await s.shows(PROMPT);
  await sleep(3000);
  await s.key("Enter");
  await s.shows(/127\.0\.0\.1:10[\s\S]*Do you want/);
  await L.is("a second prompt right after the first", DIALOG);
});

/* ---- work outside the turn ---- */
const bg = (n) => ({
  bash: `work ${n} finished`,
  desc: "Run the long job",
  background: true,
});
for (const [name, paged] of [
  ["background-bash", true],
  ["background-bash-two-pages", 2],
])
  life(name, async (L) => {
    const s = await withPage(L, {
      n: paged === 2 ? 2 : 1,
      parts: {
        2: [bg(75), say("Left it running.")],
        wake: [work(8), say("Picked it up.")],
      },
    });
    await s.play(2);
    await L.is(
      "turn over, a command it started still runs",
      { ...WORKS, ...(paged === 2 ? { pages: 2 } : {}) },
      { at: await s.shows(/Left it running/), proof: /1 shell|shell/ },
    );
    await L.is(
      "the command ended, the session took it up, over",
      { ...IDLE, ...(paged === 2 ? { pages: 2 } : {}) },
      { at: await s.shows(/Picked it up/, 90e3) },
    );
  });
life("subagent-front", async (L) => {
  const s = await withPage(L, {
    parts: {
      sub: [work(66), say("Sub done.")],
      2: [
        agent(L.name, "sub", { run_in_background: false }),
        say("Passed it on."),
      ],
      wake: [say("It reported.")],
    },
  });
  const t = await s.play(2);
  await L.is("a subagent at work in its turn", WORKS, { at: t });
  await L.is("over", IDLE, { at: await s.shows(/It reported/, 90e3) });
});
life("subagent-back", async (L) => {
  const s = await withPage(L, {
    parts: {
      sub: [work(75), say("Sub done.")],
      2: [
        agent(L.name, "sub", { run_in_background: true }),
        say("Left it to it."),
      ],
      wake: [say("It reported.")],
    },
  });
  await s.play(2);
  await L.is("turn over, a subagent still at work", WORKS, {
    at: await s.shows(/Left it to it/),
  });
  await L.is("it reported, over", IDLE, {
    at: await s.shows(/It reported/, 90e3),
  });
});
life("subagent-permit", async (L) => {
  const s = await withPage(L, {
    parts: {
      sub: [work(6), curl, say("Sub done.")],
      2: [
        agent(L.name, "sub", { run_in_background: true }),
        say("Left it to it."),
      ],
      wake: [say("It reported.")],
    },
  });
  await s.play(2);
  await s.shows(/Left it to it/);
  await L.is("its background subagent waits at a permission prompt", DIALOG, {
    at: await s.shows(PROMPT),
    proof: PROMPT,
  });
  await s.key("Enter");
  await L.is("allowed, reported, over", IDLE, {
    at: await s.shows(/It reported/, 60e3),
  });
});
life("subagent-killed", async (L) => {
  const s = await withPage(L, {
    parts: {
      sub: [work(200), say("Sub done.")],
      2: [
        agent(L.name, "sub", { run_in_background: true }),
        say("Left it to it."),
      ],
    },
  });
  await s.play(2);
  await s.shows(/Left it to it/);
  await sleep(4000);
  await L.is("killed while its subagent works", DIED, {
    at: s.kill(),
    proof: () => !alive(s.pid),
  });
});
life("monitor", async (L) => {
  const s = await withPage(L, {
    parts: {
      2: [
        {
          tool: "ToolSearch",
          input: { query: "select:Monitor", max_results: 1 },
        },
        {
          tool: "Monitor",
          input: {
            description: "the build",
            command: "sleep 70; echo built",
            timeout_ms: 300000,
            persistent: false,
          },
        },
        say("Watching it."),
      ],
      wake: [say("It built.")],
    },
  });
  await s.play(2);
  await L.is(
    "turn over, a monitor watches",
    { ...WORKS, mark: ["running", "idle"], band: ["Running", "Quiet"] },
    { at: await s.shows(/Watching it/) },
  );
  await L.is("it fired, over", IDLE, { at: await s.shows(/It built/, 90e3) });
});

/* ---- a task the agent declares ---- */
life("task-running", async (L) => {
  const s = await withPage(L, {
    parts: {
      2: [
        {
          bash: `leaf task create "$PWD/p1" page --title 'Move the store' --status running --text 'Moving the store'`,
        },
        work(66),
        say("Moved."),
      ],
    },
  });
  await s.play(2);
  await until(
    async () => (await events(s.page())).some((e) => /task/.test(e.kind)),
    "task made",
  );
  await L.is("works on a task it named", {
    ...WORKS,
    sub: ["Moving the store", "Move the store", "Work on it"],
  });
  await L.is(
    "turn over, task left marked running",
    {
      ...base,
      mark: ["idle", "stalled"],
      band: ["Quiet", "Needs attention"],
    },
    { at: await s.shows(/Moved\./, 90e3) },
  );
});
life("task-done", async (L) => {
  const s = await withPage(L, {
    parts: {
      2: [
        {
          bash: `leaf task create "$PWD/p1" page --title 'Move the store' --status running --text 'Moving the store' | tee "$PWD/task.json"`,
        },
        work(8),
        {
          bash: `leaf task status "$PWD/p1" $(python3 -c 'import json;print(json.load(open("task.json"))["id"])') done`,
        },
        say("Moved."),
      ],
    },
  });
  await s.play(2);
  await L.is(
    "named a task, did it, over",
    { ...IDLE, unread: [0, 1], band: ["Quiet", "Unread"] },
    { at: await s.shows(/Moved\./, 90e3) },
  );
});
life("task-killed", async (L) => {
  const s = await withPage(L, {
    parts: {
      2: [
        {
          bash: `leaf task create "$PWD/p1" page --title 'Move the store' --status running --text 'Moving the store'`,
        },
        work(200),
        say("Moved."),
      ],
    },
  });
  await s.play(2);
  await until(
    async () => (await events(s.page())).some((e) => /task/.test(e.kind)),
    "task made",
  );
  await sleep(3000);
  await L.is("killed while on a task it named", DIED, {
    at: s.kill(),
    proof: () => !alive(s.pid),
  });
});

/* ---- what stops a turn ---- */
/** When Claude Code wrote that the request failed for good, its retries over. */
const gaveUp = (s, after = 0) =>
  until(
    () => {
      const dir = `${LAB}/claude/projects`;
      for (const d of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
        const file = `${dir}/${d}/${s.id}.jsonl`;
        if (!fs.existsSync(file)) continue;
        const line = fs
          .readFileSync(file, "utf8")
          .split("\n")
          .findLast((l) => l.includes('"isApiErrorMessage":true'));
        const at = line && Date.parse(JSON.parse(line).timestamp);
        if (at > after) return at;
      }
    },
    "the request failed for good",
    120e3,
  );
const errors = {
  limit: {
    status: 429,
    type: "rate_limit_error",
    message:
      "This request would exceed your account's rate limit. Please try again later.",
    headers: {
      "anthropic-ratelimit-unified-status": "rejected",
      "anthropic-ratelimit-unified-reset": String(
        Math.floor(Date.now() / 1000) + 7200,
      ),
      "anthropic-ratelimit-unified-representative-claim": "five_hour",
      "x-should-retry": "false",
    },
  },
  signin: {
    status: 401,
    type: "authentication_error",
    message:
      "OAuth token has expired. Please obtain a new token or refresh your existing token.",
  },
  overloaded: { status: 529, type: "overloaded_error", message: "Overloaded" },
  lost: { drop: true },
};
const STOPPED_PANE =
  /API Error|limit reached|hit your|Please run \/login|Connection error|Unable to connect|Overloaded|overloaded|rate limit|Invalid API key|expired/;
for (const [kind, fault] of Object.entries(errors)) {
  life(`error-${kind}-prompt`, async (L) => {
    const s = await withPage(L, {
      parts: {
        2: [work(3), fault, fault, fault, fault, fault],
        3: [work(10), say("Back at it.")],
      },
    });
    await s.play(2);
    await L.is(
      `its turn died: ${kind}, on a prompt typed in its terminal`,
      STOPPED,
      { at: await gaveUp(s), proof: STOPPED_PANE },
    );
    await s.play(3);
    await L.is("taken up again and over", IDLE, {
      at: await s.shows(/Back at it/, 60e3),
    });
  });
  life(`error-${kind}-wake`, async (L) => {
    const s = await withPage(L, {
      parts: { wake: [work(3), fault, fault, fault, fault, fault] },
    });
    await post(s.page(), {
      kind: "comment",
      revision: 1,
      text: "Please look at this.",
      anchor: { element: "words" },
    });
    await L.is(`its turn died: ${kind}, on the person's comment`, STOPPED, {
      at: await gaveUp(s),
      proof: STOPPED_PANE,
    });
  });
}
life("error-pageless", async (L) => {
  L.script({ 1: [errors.limit, errors.limit, errors.limit] });
  const s = await L.session();
  await s.play(1);
  await L.is("its turn died at a usage limit, no page", PAGELESS_WAITS, {
    at: await gaveUp(s),
    proof: STOPPED_PANE,
  });
});
life("error-asking", async (L) => {
  const s = await withPage(L, {
    q: "Which store?",
    parts: { wake: [errors.limit, errors.limit, errors.limit] },
  });
  await choose(s.page());
  await L.is(
    "answered, and the turn that took the answer died at a limit",
    STOPPED,
    { at: await gaveUp(s), proof: STOPPED_PANE },
  );
});
life("interrupted", async (L) => {
  const s = await withPage(L, { parts: { 2: [work(200), say("Never.")] } });
  await s.play(2);
  await sleep(6000);
  const t = now();
  await s.key("Escape");
  await s.shows(/Interrupted/);
  await L.is("the person stopped it with Escape", IDLE, {
    at: t,
    proof: /Interrupted/,
  });
});
life("slow-model", async (L) => {
  const s = await withPage(L, {
    parts: { 2: [{ hold: 66000, say: "Slow two." }] },
  });
  const t = await s.play(2);
  await L.is("waits on a slow model", WORKS, { at: t });
  await L.is("over", IDLE, { at: await s.shows(/Slow two/, 90e3) });
});

/* ---- the session's own commands ---- */
life("clear", async (L) => {
  const s = await withPage(L, { q: "Which store?" });
  await s.type("/clear");
  await until(() => s.record?.sessionId !== s.id, "a new conversation");
  await L.is("/clear with its question open: the same terminal goes on", {
    ...ASKS(1),
    mark: ["waiting_me"],
  });
});
life("clear-then-work", async (L) => {
  const s = await withPage(L, { parts: { 2: [work(66), say("Two over.")] } });
  await s.type("/clear");
  await until(() => s.record?.sessionId !== s.id, "a new conversation");
  await sleep(1500);
  const t = await s.play(2);
  await L.is("/clear, then at work", WORKS, { at: t });
  await s.shows(/Two over/, 90e3);
});
life("clear-pageless", async (L) => {
  L.script({ 1: [say("One.")] });
  const s = await L.session();
  await s.play(1);
  await s.shows(/One\./);
  await s.type("/clear");
  await until(() => s.record?.sessionId !== s.id, "a new conversation");
  await L.is("/clear with no page", PAGELESS);
});
life("rename", async (L) => {
  const s = await withPage(L, { n: 2 });
  await s.type("/rename Shiny rename-name");
  await until(() => /Shiny/.test(s.record?.name ?? ""), "renamed");
  await L.is("renamed, two pages", {
    ...IDLE,
    pages: 2,
    name: "Shiny rename-name",
  });
});
life("rename-pageless", async (L) => {
  L.script({ 1: [say("One.")] });
  const s = await L.session();
  await s.play(1);
  await s.shows(/One\./);
  await sleep(1000);
  await L.is("runs, no page", PAGELESS);
  await s.type("/rename Shiny pageless-name");
  await until(() => /Shiny/.test(s.record?.name ?? ""), "renamed");
  await L.is("renamed, no page", { ...PAGELESS, name: "Shiny pageless-name" });
});
life("compact", async (L) => {
  const s = await withPage(L, {
    q: "Which store?",
    parts: { 2: [say("More words.")], 3: [say("Yet more.")] },
  });
  await s.play(2);
  await s.shows(/More words/);
  await s.play(3);
  await s.shows(/Yet more/);
  await s.type("/compact");
  await s.shows(/Compacted|compacted|summary/i, 60e3);
  await L.is("compacted, question stands", ASKS(1));
});
life("exit", async (L) => {
  const s = await withPage(L);
  await s.type("/exit");
  await until(() => !alive(s.pid), "exited");
  await L.is("left with /exit", ENDED, { proof: () => !alive(s.pid) });
});
life("exit-asking", async (L) => {
  const s = await withPage(L, { q: "Which store?" });
  await s.type("/exit");
  await until(() => !alive(s.pid), "exited");
  await L.is("left with /exit, question open", ENDED, {
    proof: () => !alive(s.pid),
  });
});
life("exit-pageless", async (L) => {
  L.script({ 1: [say("One.")] });
  const s = await L.session();
  await s.play(1);
  await L.is("runs, no page", PAGELESS);
  await s.type("/exit");
  await until(() => !alive(s.pid), "exited");
  await L.is("left with /exit, no page", ABSENT, {
    proof: () => !alive(s.pid),
  });
});
life("resume-after-kill", async (L) => {
  const s = await withPage(L, {
    q: "Which store?",
    parts: { 2: [work(20), say("Two over.")] },
  });
  await L.is("killed, question open", ENDED, {
    at: s.kill(),
    short: 12,
    proof: () => !alive(s.pid),
  });
  const again = await L.session({ id: s.id, resume: true });
  await L.is("resumed in a new terminal, question stands", ASKS(1), {
    proof: () => alive(again.pid),
  });
  const t = await again.play(2);
  await L.is("at work again", WORKS_ASKING(1), { at: t, short: 14 });
});
life("resume-second-terminal", async (L) => {
  const s = await withPage(L, {
    q: "Which store?",
    parts: { 2: [work(40), say("Two over.")] },
  });
  const two = await L.session({ id: s.id, resume: true });
  await L.is("open in two terminals, both idle, question stands", ASKS(1));
  const t = await two.play(2);
  await L.is("at work in the second terminal", WORKS_ASKING(1), {
    at: t,
    short: 16,
  });
  await two.shows(/Two over/, 60e3);
  await L.is("first terminal killed, second lives", ASKS(1), {
    at: s.kill(),
    proof: () => alive(two.pid),
  });
});
life("resume-second-closed", async (L) => {
  const s = await withPage(L, { parts: { 2: [work(66), say("Two over.")] } });
  const two = await L.session({ id: s.id, resume: true });
  await sleep(2000);
  two.kill();
  await sleep(500);
  const t = await s.play(2);
  await L.is("second terminal killed, at work in the first", WORKS, {
    at: t,
    proof: () => alive(s.pid),
  });
});

/* ---- how a process ends ---- */
for (const [name, how] of [
  ["kill-idle", "SIGKILL"],
  ["term-idle", "SIGTERM"],
  ["close-idle", "close"],
])
  life(name, async (L) => {
    const s = await withPage(L);
    await L.is("idle", IDLE, { at: L.last, short: 8 });
    const t = how === "close" ? await s.closeTerminal() : s.kill(how);
    await until(() => !alive(s.pid), "gone");
    await L.is(`ended by ${how}`, ENDED, { at: t, proof: () => !alive(s.pid) });
  });
for (const [name, how] of [
  ["kill-working", "SIGKILL"],
  ["term-working", "SIGTERM"],
  ["close-working", "close"],
])
  life(name, async (L) => {
    const s = await withPage(L, { parts: { 2: [work(200), say("Never.")] } });
    await s.play(2);
    await L.is("at work", WORKS, { short: 10 });
    const t = how === "close" ? await s.closeTerminal() : s.kill(how);
    await until(() => !alive(s.pid), "gone");
    await L.is(`ended at work by ${how}`, how === "SIGKILL" ? DIED : ENDED, {
      at: t,
      proof: () => !alive(s.pid),
    });
  });
life("kill-as-it-asks", async (L) => {
  L.script({ 1: [mk(L.name, 1, "Which store?"), say("Asked.")] });
  const s = await L.session();
  await s.play(1);
  await until(() => listingOf(s.page()), "page up", 60e3, 50);
  await L.is("killed within a second of asking", ENDED, {
    at: s.kill(),
    proof: () => !alive(s.pid),
  });
});
life("kill-two-pages", async (L) => {
  const s = await withPage(L, { n: 2, q: "Which store?" });
  await L.is("killed with two pages and a question", ENDED, {
    at: s.kill(),
    proof: () => !alive(s.pid),
  });
});
life("kill-pageless", async (L) => {
  L.script({ 1: [say("One.")] });
  const s = await L.session();
  await s.play(1);
  await L.is("runs, no page", PAGELESS);
  await L.is("killed, no page", ABSENT, {
    at: s.kill(),
    proof: () => !alive(s.pid),
  });
});
/* A machine that slept: every process of the lab stops at once for two minutes and goes on. */
life("sleep-asking", async (L) => {
  await withPage(L, { q: "Which store?" });
  await L.together("sleep", 3);
  await L.sleepMachine(150);
  await L.is("the machine slept 150 s at its question, then woke", ASKS(1));
});
life("sleep-dialog", async (L) => {
  const s = await withPage(L, { parts: { 2: [curl, say("Got it.")] } });
  await s.play(2);
  await s.shows(PROMPT);
  await L.together("sleep", 3);
  await L.sleepMachine(150);
  await L.is("the machine slept 150 s at a prompt, then woke", DIALOG, {
    proof: PROMPT,
  });
});
life("sleep-working", async (L) => {
  const s = await withPage(L, {
    parts: { 2: [work(20), work(60), work(50), say("Two over.")] },
  });
  await L.together("sleep", 3);
  await s.play(2);
  await sleep(1500);
  await L.sleepMachine(150);
  await L.is(
    "the machine slept 150 s through its work, woke, working on",
    WORKS,
  );
  await L.is("over", IDLE, { at: await s.shows(/Two over/, 90e3) });
});

/* ---- pages that come and go ---- */
life("page-close", async (L) => {
  const s = await withPage(L, {
    parts: { 2: [{ bash: `leaf page close "$PWD/p1"` }, say("Closed.")] },
  });
  await s.play(2);
  await L.is("closed its one page, runs on", PAGELESS, {
    at: await s.shows(/Closed\./),
    proof: () => alive(s.pid),
  });
});
life("page-close-one-of-two", async (L) => {
  const s = await withPage(L, {
    n: 2,
    q: "Which store?",
    parts: { 2: [{ bash: `leaf page close "$PWD/p2"` }, say("Closed.")] },
  });
  await s.play(2);
  await L.is(
    "closed one of two",
    { ...ASKS(1), pages: 1 },
    { at: await s.shows(/Closed\./) },
  );
});
life("page-release", async (L) => {
  const s = await withPage(L, {
    q: "Which store?",
    parts: { 2: [{ bash: `leaf page release "$PWD/p1"` }, say("Let go.")] },
  });
  await s.play(2);
  await L.is("released its one page, runs on", PAGELESS, {
    at: await s.shows(/Let go\./),
    proof: () => alive(s.pid),
  });
});
life("page-deleted", async (L) => {
  const s = await withPage(L, { q: "Which store?" });
  fs.rmSync(s.page(), { recursive: true });
  await L.is("its page's folder was deleted", PAGELESS);
});
life("page-server-stopped", async (L) => {
  const s = await withPage(L, { q: "Which store?" });
  await leaf("server", "stop", s.page());
  await L.is("its page's server was stopped, the session runs on", PAGELESS);
});
life("page-taken-up", async (L) => {
  const s = await withPage(L, { q: "Which store?" });
  const two = await L.session({ suffix: "b" });
  L.script({ 5: [{ bash: `leaf page claim ${s.page()}` }, say("Mine now.")] });
  await two.play(5);
  await two.shows(/Mine now/);
  await L.is("another session took its page up", ASKS(1));
  await L.is("the first session killed, the second holds it", ASKS(1), {
    at: s.kill(),
    proof: () => alive(two.pid),
  });
});
life("page-taken-from-dead", async (L) => {
  const s = await withPage(L, { q: "Which store?" });
  s.kill();
  await sleep(8000);
  const two = await L.session({ suffix: "b" });
  L.script({
    5: [{ bash: `leaf server start ${s.page()}` }, say("Mine now.")],
  });
  await two.play(5);
  await L.is("taken up by another session after its own died", ASKS(1), {
    at: await two.shows(/Mine now/),
  });
});
life("four-pages", async (L) => {
  const s = await withPage(L, {
    n: 4,
    q: "Which store?",
    parts: { 2: [work(66), say("Two over.")] },
  });
  await L.is(
    "four pages, one question",
    { ...ASKS(1), pages: 4 },
    { at: L.last },
  );
  const t = await s.play(2);
  await L.is(
    "at work, four pages",
    { ...WORKS_ASKING(1), pages: 4 },
    { at: t },
  );
  await L.is(
    "over",
    { ...ASKS(1), pages: 4 },
    { at: await s.shows(/Two over/, 90e3) },
  );
});
life("second-page-later", async (L) => {
  const s = await withPage(L, {
    parts: { 2: [mk(L.name, 2, "Which queue?"), say("Two up.")] },
  });
  await s.play(2);
  await L.is(
    "gains a second page that asks",
    { ...ASKS(1), pages: 2 },
    { at: await s.shows(/Two up/) },
  );
});
life("retitled", async (L) => {
  const s = await withPage(L, {
    parts: {
      2: [
        { bash: `mkpage "$PWD/p1" '${L.name} p1 retitled'` },
        say("Retitled."),
      ],
    },
  });
  await s.play(2);
  await L.is(
    "gave its page a new title",
    { ...IDLE, name: `${L.name} p1 retitled` },
    { at: await s.shows(/Retitled\./) },
  );
});

/* ---- from Fleet's own box ---- */
for (const [name, parts, states] of [
  [
    "box-plain",
    { 1: [work(66), say("One over.")] },
    [
      [
        "at work, started from the box",
        { ...WORKS, mark: ["running", "asked"], band: "New" },
      ],
    ],
  ],
  [
    "box-asks",
    { 1: [work(3), ask("Which store?"), say("Chosen.")] },
    [
      [
        "asks in its window, started from the box",
        { ...DIALOG, band: ["New", "Needs attention"] },
      ],
    ],
  ],
  [
    "box-permit",
    { 1: [work(3), curl, say("Got it.")] },
    [
      [
        "at a permission prompt, started from the box",
        { ...DIALOG, band: ["New", "Needs attention"] },
      ],
    ],
  ],
  [
    "box-error",
    { 1: [work(3), errors.limit, errors.limit, errors.limit] },
    [
      [
        "stopped at a usage limit, started from the box",
        { ...STOPPED, band: ["New", "Needs attention"] },
      ],
    ],
  ],
  [
    "box-error-2",
    { 1: [work(3), errors.limit, errors.limit, errors.limit] },
    [
      [
        "stopped at a usage limit, started from the box",
        { ...STOPPED, band: ["New", "Needs attention"] },
      ],
    ],
  ],
  [
    "box-error-3",
    { 1: [work(3), errors.limit, errors.limit, errors.limit] },
    [
      [
        "stopped at a usage limit, started from the box",
        { ...STOPPED, band: ["New", "Needs attention"] },
      ],
    ],
  ],
  [
    "box-error-4",
    { 1: [work(3), errors.limit, errors.limit, errors.limit] },
    [
      [
        "stopped at a usage limit, started from the box",
        { ...STOPPED, band: ["New", "Needs attention"] },
      ],
    ],
  ],
  [
    "box-over",
    { 1: [work(3), say("One over.")] },
    [
      [
        "its first turn over, nothing asked, started from the box",
        { ...IDLE, band: ["New", "Quiet"] },
      ],
    ],
  ],
  [
    "box-killed",
    { 1: [work(200), say("Never.")] },
    [
      [
        "at work, started from the box",
        { ...WORKS, mark: ["running", "asked"], band: "New" },
      ],
      "kill",
    ],
  ],
])
  life(name, async (L) => {
    L.script(parts);
    const t = await L.newSession(`run ${name}#1`);
    const made = await until(() => L.boxed(), "a session from the box", 90e3);
    if (name.startsWith("box-error")) await gaveUp({ id: L.boxed().sessionId });
    else if (name === "box-over")
      await until(
        () => L.modelAt() >= 1 && L.boxed()?.status === "idle",
        "its turn over",
        90e3,
      );
    else if (!/plain|killed/.test(name)) {
      await L.modelReached(
        parts[1].length > 2 && /asks|permit/.test(name) ? 1 : 2,
      );
      await sleep(2500);
    }
    await L.is("the press, then " + states[0][0], states[0][1], {
      at: /plain|killed/.test(name) ? t : now(),
    });
    if (states[1] === "kill") {
      const pid = L.boxed().pid;
      process.kill(pid, "SIGKILL");
      await L.is(
        "its process was killed",
        {
          ...base,
          mark: ["detached", "stalled", "running", "idle"],
          judge: "by eye",
        },
        { proof: () => !alive(pid) },
      );
    }
    void made;
  });

/* ---- what the agent of Fleet declares ---- */
life("ordered-finished", async (L) => {
  const s = await withPage(L, { parts: { 2: [work(66), say("Two over.")] } });
  await sleep(3000);
  await L.order({ why: "Merged the store change.", finished: true });
  await L.is("Fleet's agent marked it finished", { ...IDLE, band: "Finished" });
  const t = await s.play(2);
  await L.is("given more work after that", WORKS, { at: t });
  await L.is("over again, no longer marked", IDLE, {
    at: await s.shows(/Two over/, 90e3),
  });
});
life("ordered-reason", async (L) => {
  const s = await withPage(L, { q: "Which store?" });
  await sleep(3000);
  await L.order({ why: "It blocks the release." });
  await L.is("Fleet's agent gave a reason", {
    ...ASKS(1),
    sub: "It blocks the release.",
  });
  await choose(s.page());
  await s.shows(/Heard it/);
  await sleep(3000);
  await L.is("answered, the reason no longer holds", IDLE);
});

/* ---- twenty at once ---- */
/** The machine has caught up, so that what is late is Fleet's doing. */
let calmed;
const calm = () =>
  (calmed ??= (async () => {
    const busy = () =>
      fs
        .readFileSync("/proc/stat", "utf8")
        .split("\n")[0]
        .split(/\s+/)
        .slice(1)
        .map(Number);
    for (let quiet = 0, n = 0; quiet < 4 && n < 60; n++) {
      const a = busy();
      await sleep(2000);
      const d = busy().map((v, i) => v - a[i]);
      quiet = d[3] / d.reduce((x, y) => x + y) > 0.5 ? quiet + 1 : 0;
    }
  })());
for (let i = 1; i <= 20; i++)
  life(`crowd-${String(i).padStart(2, "0")}`, async (L) => {
    const kind = i % 4,
      q = kind === 1 ? "Which store?" : "";
    L.script({
      1: [mk(L.name, 1, q), say("Ready one.")],
      2:
        kind === 2
          ? [curl, say("Got it.")]
          : [work(64), work(64), say("Two over.")],
    });
    await sleep((i - 1) * 6000);
    const s = await L.session();
    await s.play(1);
    await s.shows(/Ready one/, 90e3);
    await L.together("crowd", 20, 400e3);
    await calm();
    if (kind === 1) return L.is("one of twenty: asks", ASKS(1));
    if (kind === 0)
      return L.is("one of twenty: killed in the same second", ENDED, {
        at: s.kill(),
        proof: () => !alive(s.pid),
      });
    const t = await s.play(2);
    if (kind === 2)
      return L.is("one of twenty: at a prompt", DIALOG, {
        at: await s.shows(PROMPT),
      });
    await L.is("one of twenty: at work", WORKS, { at: t });
  });

/* ---- minutes, a hidden tab, a restarted Fleet: run these in a lab of their own ---- */
life("long-working", async (L) => {
  const s = await withPage(L, { parts: { 2: [work(1080), say("Two over.")] } });
  const t = await s.play(2);
  await L.is(
    "one command of 18 minutes, which Claude Code moves to the background after 90 s",
    WORKS,
    { at: t, hold: 1070, proof: () => alive(s.pid) },
  );
  await L.is("over", IDLE, { at: await s.shows(/Two over/, 90e3) });
});
life("long-killed", async (L) => {
  const s = await withPage(L, {
    parts: {
      2: [
        {
          bash: `leaf task create "$PWD/p1" page --title 'Move the store' --status running --text 'Moving the store'`,
        },
        work(2000),
        say("Two over."),
      ],
    },
  });
  await s.play(2);
  await sleep(9000);
  await L.is("killed at work, 17 minutes on", DIED, {
    at: s.kill(),
    hold: 1020,
    proof: () => !alive(s.pid),
  });
});
life("long-background", async (L) => {
  const s = await withPage(L, {
    parts: {
      2: [bg(1000), say("Left it running.")],
      wake: [say("Picked it up.")],
    },
  });
  await s.play(2);
  await L.is("turn over, a command of 17 minutes still runs", WORKS, {
    at: await s.shows(/Left it running/),
    hold: 960,
  });
});
/** A tab hidden while things happen, then looked at. */
const hide = (tab, hidden) =>
  tab.evaluate((h) => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => (h ? "hidden" : "visible"),
    });
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => h,
    });
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event(h ? "blur" : "focus"));
  }, hidden);
for (const [name, minutes] of [
  ["hidden-minute", 1],
  ["hidden-long", 15],
])
  life(name, async (L) => {
    const s = await withPage(L, {
      parts: { 2: [mk(L.name, 1, "Which store?"), say("Asked.")] },
    });
    const tab = await L.lab.tab(name);
    await hide(tab, true);
    await sleep(3000);
    const before = await tab.title();
    await s.play(2);
    const at = await s.shows(/Asked\./);
    await L.is("asked while the tab was hidden", ASKS(1), {
      at,
      hold: minutes * 60,
    });
    const title = await tab.title();
    const t = now();
    await hide(tab, false);
    L.note("shown", { tab: name, before, title, t });
    await L.is("the hidden tab looked at", ASKS(1), { at: t, short: 12 });
    await tab.context().close();
  });
/* A tablet whose person tapped the Summary once and then only watched: read with
   TAB=touched. */
life("summary-touched", async (L) => {
  const s = await withPage(L, { parts: { 2: [curl, say("Got it.")] } });
  const tab = await L.lab.tab("touched", {
    viewport: { width: 1100, height: 900 },
    hasTouch: true,
  });
  await tab.getByText("Summary", { exact: true }).first().tap();
  await sleep(2000);
  await tab.touchscreen.tap(760, 420);
  await sleep(1000);
  await s.play(2);
  await L.is("at a prompt, the Summary once touched", DIALOG, {
    at: await s.shows(PROMPT),
  });
  await tab.screenshot({ path: `${LAB}/shots/summary-touched.png` });
  await L.lab.person.setViewportSize({ width: 1100, height: 900 });
  await L.lab.person.screenshot({ path: `${LAB}/shots/summary-pointed.png` });
  await tab.context().close();
});
life("fleet-restart", async (L) => {
  const s = await withPage(L, { q: "Which store?" });
  await sleep(4000);
  const stop = now();
  await leaf("server", "stop", L.lab.fleetDir);
  L.note("fleet stopped", { t: stop });
  await sleep(5000);
  await choose(s.page());
  const answered = now();
  await s.shows(/Heard it/, 60e3);
  await sleep(15e3);
  await L.lab.desk.screenshot({ path: `${LAB}/shots/fleet-down.png` });
  await L.lab.serveAgain();
  L.note("fleet started", { answered });
  await L.is("answered while Fleet's server was down, server back", IDLE);
});
life("fleet-restart-quick", async (L) => {
  const s = await withPage(L, { parts: { 2: [curl, say("Got it.")] } });
  await leaf("server", "stop", L.lab.fleetDir);
  await L.lab.serveAgain();
  await s.play(2);
  await L.is("Fleet's server restarted as it came to a prompt", DIALOG, {
    at: await s.shows(PROMPT),
  });
});

/* ---- the real model, on Haiku, told in words ---- */
const real = async (L, words, done) => {
  const s = await L.session({ real: true });
  await s.type(words);
  await done(s);
  return s;
};
const quiet = (s) =>
  until(() => s.record?.status === "idle", "the turn over", 180e3, 200).then(
    () => now(),
  );
life("real-ask", async (L) => {
  const s = await real(
    L,
    `Run exactly this command and nothing else, then end your turn: mkpage "$PWD/p1" "${L.name} p1" "Which store?"`,
    async (s) => {
      await until(() => listingOf(s.page())?.questions.length, "asked", 180e3);
    },
  );
  await L.is("real model: asked on its page, turn over", ASKS(1), {
    at: await quiet(s),
  });
  const t = await choose(s.page());
  await sleep(20e3);
  const at = await quiet(s);
  void t;
  await L.is(
    "real model: answered, acted, turn over",
    {
      ...base,
      mark: ["idle", "stalled"],
      band: ["Quiet", "Unread", "Needs attention"],
      unread: [0, 3],
    },
    { at },
  );
});
life("real-permit", async (L) => {
  const s = await real(
    L,
    `Run exactly this command, then end your turn: mkpage "$PWD/p1" "${L.name} p1"`,
    async (s) => {
      await until(() => listingOf(s.page()), "page", 180e3);
      await quiet(s);
    },
  );
  await s.type(
    "Now run: curl -s http://127.0.0.1:9/ and tell me what it says.",
  );
  await L.is("real model: at a permission prompt", DIALOG, {
    at: await s.shows(PROMPT, 120e3),
    proof: PROMPT,
  });
  await s.key("Escape");
  await sleep(1500);
  await L.is("real model: denied", IDLE);
});
life("real-dialog", async (L) => {
  const s = await real(
    L,
    `Run exactly this command: mkpage "$PWD/p1" "${L.name} p1" and then use the AskUserQuestion tool to ask me whether to use Alpha or Beta.`,
    (s) => s.shows(CHOOSER, 180e3),
  );
  await L.is("real model: asks in its terminal", DIALOG, { proof: CHOOSER });
  await s.key("Enter");
  await sleep(4000);
  await L.is(
    "real model: answered, over",
    {
      ...base,
      mark: ["idle", "running"],
      band: ["Quiet", "Running", "Unread"],
    },
    { at: await quiet(s) },
  );
});
life("real-background", async (L) => {
  const s = await real(
    L,
    `Run exactly this command: mkpage "$PWD/p1" "${L.name} p1" and then run the command "work 90 finished" with run_in_background set to true, and end your turn without waiting for it.`,
    async (s) => {
      await until(() => listingOf(s.page()), "page", 180e3);
      await until(
        () => ["shell", "idle"].includes(s.record?.status),
        "turn over",
        120e3,
      );
    },
  );
  await L.is("real model: turn over, its command still runs", WORKS, {
    proof: () => s.record?.status,
  });
});

/* ---- two things in one second: an act lands this long before or after a turn ends ---- */
for (const [i, offset] of [-400, -100, 0, 150, 500].entries()) {
  life(`race-answer-${i}`, async (L) => {
    L.script({
      1: [mk(L.name, 1, "Which store?"), work(6), say("Asked.")],
      wake: [
        work(2),
        { bash: `mkpage "$PWD/p1" '${L.name} p1'` },
        say("Took it."),
      ],
    });
    const s = await L.session();
    await s.play(1);
    await until(() => L.modelAt() >= 2, "its last step", 60e3, 20);
    await sleep(Math.max(0, 450 + offset));
    await choose(s.page());
    await until(
      () =>
        !/pick-alpha/.test(fs.readFileSync(`${s.page()}/index.html`, "utf8")),
      "acted on",
      60e3,
    );
    await L.is(
      `answered ${offset} ms from its turn's end, acted on, over`,
      IDLE,
      { at: await s.shows(/Took it/) },
    );
  });
  life(`race-comment-${i}`, async (L) => {
    const s = await withPage(L, {
      parts: {
        2: [work(4), say("Two over.")],
        wake: [
          { bash: `leaf thread reply {{ref}} --done --text 'Done so.'` },
          say("Replied there."),
        ],
      },
    });
    await s.play(2);
    await until(
      () => L.modelAt() >= 1 && L.modelPart() === "2",
      "its last step",
      60e3,
      20,
    );
    await sleep(Math.max(0, 450 + offset));
    await post(s.page(), {
      kind: "comment",
      revision: 1,
      text: "One more thing.",
      anchor: { element: "words" },
    });
    await until(
      async () =>
        (await events(s.page())).some(
          (e) => e.kind === "reply" && e.author === "agent",
        ),
      "replied",
      90e3,
      500,
    );
    await L.is(
      `written to ${offset} ms from its turn's end, replied`,
      UNREAD(1),
    );
  });
}
