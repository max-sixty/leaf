#!/usr/bin/env node
// Opens a page to try the panel's candidates on, with threads, a question and a task
// already on it, and answers what is said there after a few seconds, as an agent would.
//   node notes/panel-life/open.mjs [chart|prose|work] [--out DIR] [--delay SECONDS]
// Press Enter here for the next day: the page changes and a new question arrives.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const LEAF = path.join(here, "../../bin/leaf");
const args = process.argv.slice(2);
const option = (name, or) =>
  args.includes(name) ? args[args.indexOf(name) + 1] : or;
const name =
  ["prose", "work", "chart"].find((page) => args.includes(page)) ?? "chart";
const dir = option(
  "--out",
  fs.mkdtempSync(path.join(os.tmpdir(), "panel-life-")),
);
const delay = Number(option("--delay", "12")) * 1000;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const env = {
  ...process.env,
  CLAUDE_CODE_SESSION_ID: `panel-life-${process.pid}`,
  CLAUDE_PID: String(process.pid),
  LEAF_DELIVERS: String(process.pid),
  CLAUDECODE: "1",
  CLAUDE_CONFIG_DIR: path.join(dir, "claude"),
};
const leaf = (...words) =>
  new Promise((done, fail) =>
    execFile(
      LEAF,
      words,
      { env, cwd: dir, maxBuffer: 1e8 },
      (error, out, said) =>
        error
          ? fail(new Error(`${words.slice(0, 2).join(" ")}: ${out}${said}`))
          : done(out),
    ),
  );

// What Claude Code would tell Leaf of a turn: whether it is busy, a hook as it opens and as it ends, and in its
// transcript the command it runs, whose description the panel's row shows.
const transcript = path.join(dir, "transcript.jsonl");
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(transcript, "");
const hook = (event, more = {}) =>
  new Promise((done) => {
    const run = execFile(
      LEAF,
      ["hook", "--harness", "claude-code"],
      { env, cwd: dir },
      (error, out, said) => {
        if (error) console.error(event, out, said);
        done();
      },
    );
    run.stdin.end(
      JSON.stringify({
        hook_event_name: event,
        session_id: env.CLAUDE_CODE_SESSION_ID,
        transcript_path: transcript,
        cwd: dir,
        ...more,
      }),
    );
  });
const sessions = path.join(env.CLAUDE_CONFIG_DIR, "sessions");
fs.mkdirSync(sessions, { recursive: true });
const is = (status) => {
  const record = {
    sessionId: env.CLAUDE_CODE_SESSION_ID,
    pid: process.pid,
    cwd: dir,
    status,
    statusUpdatedAt: Date.now(),
  };
  fs.writeFileSync(path.join(sessions, "next"), JSON.stringify(record));
  fs.renameSync(
    path.join(sessions, "next"),
    path.join(sessions, `${process.pid}.json`),
  );
};
let calls = 0;
const runs = async (description) => {
  const id = `call-${++calls}`;
  const entry = { type: "assistant" };
  is("busy");
  await hook("UserPromptSubmit", {
    prompt: "Go on",
    prompt_id: `turn-${calls}`,
  });
  await hook("PreToolUse", {
    prompt_id: `turn-${calls}`,
    tool_name: "Bash",
    tool_use_id: id,
    tool_input: { command: "leaf page list" },
  });
  entry.timestamp = new Date().toISOString();
  entry.message = {
    id,
    content: [
      {
        type: "tool_use",
        id,
        name: "Bash",
        input: { command: "node check.mjs", description },
      },
    ],
  };
  fs.appendFileSync(transcript, `${JSON.stringify(entry)}\n`);
};
const stops = () => {
  is("idle");
  return hook("Stop", { prompt_id: `turn-${calls}`, stop_hook_active: false });
};

const PAGES = {
  prose: {
    change: ["about £31,000 a year", "about £27,800 a year"],
    asks: [
      "cost-2",
      "Heating",
      "Shall I use £3,000 for heating, or keep the higher £6,200 until the boiler's meter has been read?",
    ],
    asks2: [
      "risks-2",
      "The side door",
      "The quote for the side door runs out on 9 January. Shall I accept it now, before the committee meets?",
    ],
    note: [
      "who-2",
      "The pool's figures",
      "I rang the pool. The 900 is a count of tickets, so it leaves out people who only use its café.",
    ],
    task: "Ask Mill Lane to confirm the six Sundays in writing",
    page: "All four come from last year's accounts, but not in the same way.\n\n- **Staff:** £16,850 is three people for five hours on 52 Sundays, at £21.60 an hour. It leaves out holiday cover, which adds about £900.\n- **Heating and light:** £6,200 is a seventh of last year's bill. The boiler already runs on Sundays, so the true extra is probably nearer £3,000.\n- **Cleaning:** £4,750 is the contractor's written price.\n- **Security:** £3,200 is the pool's price for one guard, and we could do without one until dusk.\n\nSo the lowest I can defend is about £27,800, and the highest about £32,000. Staff and cleaning are firm. If you want one change before the 14th, have the boiler's meter read on two Sundays, which would settle the widest gap in the table.",
    drawn:
      "£4,750 is the contractor's price for 52 Sundays at two hours each, and it's firm until next December. If we close for the six quiet Sundays round Christmas and Easter, it falls to £4,200.",
    words:
      "Of the 61, 38 work on Saturdays and 15 care for someone. The other 8 gave no reason. I'll put those three figures in the sentence.",
  },
  chart: {
    change: [
      "about two thirds of the empty hours",
      "about 60% of the empty hours",
    ],
    asks: [
      "plan-1",
      "Which dock to empty",
      "University is the best source, but its students notice. Shall I take 20 bikes a day from there, or 30?",
    ],
    asks2: [
      "last",
      "When to start",
      "The depot can start on 26 January if we say so this week. Shall I move the trial a week earlier?",
    ],
    note: [
      "sure-1",
      "Lock Street's sensor",
      "The 19 days are all between 4 and 22 March. I filled them with the average for the month, which is why I call the figure low.",
    ],
    task: "Price the early shift with the van's second driver",
    page: "All of it rests on three counts, and they aren't equally good.\n\n- **Empty hours:** the docks report every ten minutes, so each figure is right to within about 2%, except at Lock Street.\n- **Bikes lost each day:** trips out less trips in, divided by 365. At Quayside that is 6,300 bikes, or 17 a day.\n- **Two thirds:** this is the weak one. It comes from 31 mornings when the van came early, all between June and August, when fewer people ride to work.\n\nIn winter the river docks empty about 25 minutes sooner, so the van would have less time. If I count only the 11 busiest of those mornings, the saving falls from two thirds to 58%. I'd still go ahead: at 58% the early shift saves £6,300 of its £11,400, and the six-week trial would tell us which figure is right.",
    drawn:
      "Station is the only dock that empties as often outside the morning: 318 hours on weekday mornings and 301 at other times, mostly from 18.15 to 19.40. People take a bike home from the train. A van at 05.30 does nothing for that, so Station would need a visit at about 17.30 instead.",
    words:
      "It's 400 metres on foot from Quayside to Lock Street, with Mill Bridge between them. Someone who finds one empty walks to the next, and that empties it sooner.",
  },
  work: {
    change: [
      "charges £312 for a Sunday early",
      "charges £328 for a Sunday early",
    ],
    asks: [
      "gap-2",
      "Sunday's early",
      "Shall I put Haddad on Sunday's early, or ask the agency?",
    ],
    asks2: [
      "gap-3",
      "Tuesday's late",
      "Ito has agreed to Tuesday's late. Shall I make the change?",
    ],
    note: [
      "gap-4",
      "Kowalski's rest",
      "I checked the times: the late ends at 21.30 on Monday and the night starts at 20.45 on Tuesday, so it's 23 hours.",
    ],
    task: "Ask the agency who is free on Sunday",
    page: "The rota meets every rule but two, and both are on the page.\n\n- **Rest:** everyone has at least eleven hours between shifts. The shortest is Dhillon's, 23 hours from Wednesday's late to Thursday's night.\n- **Hours:** nobody passes 48. Brandt, Castillo and Eriksen are highest, with five shifts each.\n- **Weekends:** six people work both days or a night, against a limit of seven.\n- **Skills:** every shift has someone who can give intravenous drugs, except Tuesday's late.\n\nThe two gaps are Sunday's early, which is one short, and Tuesday's late. Haddad on Sunday and Ito on Tuesday would close both, but Tuesday's early then drops to two. Kowalski can't fill that, because the night follows it. Adeyemi is already on it, so the agency would be needed for one shift either way, and Tuesday's is £40 cheaper than Sunday's.",
    drawn:
      "Three people are needed on each early. Friday has four because Kowalski asked for it, so one of them could move to Sunday: Eriksen is off that day, and it would be a sixth shift, which needs a yes from Eriksen.",
    words:
      "Haddad's four earlies are Monday, Wednesday, Thursday and Friday. A fifth on Sunday comes after a day off, so it's within the rules.",
  },
};
const page = PAGES[name];
const replies = [
  "Done. I've noted it, and I'll carry it into the next version.",
  "Agreed. I'll make that change and say so here.",
  "Thanks, that settles it. Nothing else here waits on you.",
];

fs.mkdirSync(dir, { recursive: true });
fs.copyFileSync(path.join(here, `${name}.html`), path.join(dir, "index.html"));
await leaf(
  "page",
  "init",
  dir,
  "--package",
  name === "work" ? "ui" : "reading",
);
await leaf("page", "claim", dir);
const url = (await leaf("server", "start", dir)).match(/http:\/\/[^\s"]+/)[0];
const open = ([element, title, text], ...more) =>
  leaf(
    "thread",
    "create",
    dir,
    "--element",
    element,
    "--title",
    title,
    "--text",
    text,
    ...more,
  );
await open(page.note);
await open(page.asks, "--question");
await leaf("task", "create", dir, "page", "--title", page.task).catch((e) =>
  console.error(e.message),
);
fs.writeFileSync(path.join(dir, "url.txt"), url);
console.log(
  `${url}\n\nIn that page's address, add one of these after a ? (or &):`,
);
for (const [what, switches] of [
  ["today's", "none"],
  ["beside the text, always", "home,tall,edge,line"],
  [
    "movable: drag the leaf or an open view's top line, or press >",
    "move,line",
  ],
  ["the layout chooses, then the person moves it", "room,move,tall,edge,line"],
])
  console.log(`  candidate=${switches}\t${what}`);

const nextDay = async () => {
  const file = path.join(dir, "index.html");
  const [was, now] = page.change;
  const words = new RegExp(was.split(" ").join("\\s+"));
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(words, now));
  await sleep(500);
  await open(page.asks2, "--question");
  console.log("next day");
};
process.stdin.on("data", nextDay);
process.stdin.unref?.();
// A script asks for the next day with a file of that name.
setInterval(() => {
  const asked = path.join(dir, "next-day");
  if (!fs.existsSync(asked)) return;
  fs.rmSync(asked);
  void nextDay();
}, 500);
const close = async () => {
  await leaf("server", "stop", dir).catch(() => {});
  process.exit();
};
process.on("SIGINT", close);
process.on("SIGTERM", close);

const answered = new Set();
let turn = 0;
const used = new Set();
// The whole-page comment gets the long answer, one on a drawing or table what it shows, and
// one on words a short one; later messages get a line.
const CHECKS = {
  prose: "Check the four costs against last year's accounts",
  chart: "Recount the empty hours at all fourteen docks",
  work: "Check every shift against the rest and hours rules",
};
const TITLES = {
  page: "How good the figures are",
  drawn: "A figure on the chart",
  words: "A question on the words",
};
const answerFor = async (event) => {
  const where = event.anchor;
  const kind = !where
    ? "page"
    : /chart|table|docks|rota/.test(JSON.stringify(where))
      ? "drawn"
      : "words";
  const opens =
    event.kind === "comment" &&
    !event.parent &&
    event.threads?.[0] === event.id;
  if (opens)
    await leaf("thread", "edit", dir, event.id, "--title", TITLES[kind]).catch(
      () => {},
    );
  if (!opens || used.has(kind)) return replies[turn++ % replies.length];
  used.add(kind);
  return page[kind];
};
for (;;) {
  const out = await new Promise((done) => {
    const wait = spawn(LEAF, ["wait", dir], { env, cwd: dir });
    let said = "";
    wait.stdout.on("data", (part) => (said += part));
    wait.on("exit", (code) => done(code === 0 ? said : ""));
  });
  if (!out) {
    await sleep(500);
    continue;
  }
  const delivery = JSON.parse(out.slice(out.indexOf("{")));
  await leaf("delivery", "ack", delivery.id).catch(() => {});
  fs.appendFileSync(
    path.join(dir, "deliveries.jsonl"),
    `${JSON.stringify(delivery)}\n`,
  );
  for (const event of delivery.batches.flatMap((batch) => batch.events ?? [])) {
    const ref = event.answer?.ref;
    if (!ref || answered.has(ref)) continue;
    answered.add(ref);
    const text = await answerFor(event);
    await runs(CHECKS[name]);
    setTimeout(
      () =>
        leaf("thread", "reply", ref, "--done", "--text", text)
          .then(stops)
          .catch((error) => console.error(error.message.slice(0, 300))),
      delay,
    );
  }
}
