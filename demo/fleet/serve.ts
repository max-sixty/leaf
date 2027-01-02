/**
 * Serve a checkout's Fleet with about 30 made-up sessions, to use rather than to look at.
 *
 *     bun demo/fleet/serve.ts <checkout> [--port N] [--host NAME]
 *
 * Every page runs on that checkout's own Leaf, so a question can be answered, and a session
 * ended, reopened or started. It prints one JSON line with Fleet's `url` once all stand.
 * `--host NAME` puts that name in the links and listens on every network.
 *
 * Claude Code is the one thing made up: a `claude` on the demo's PATH (`claude.ts`) asks
 * this process, which plays the sessions (`cast.ts`). Each has a sleeping process, a record
 * in Claude Code's registry and a socket that takes a message. An agent takes up what the
 * user sends it, says so and goes back to rest. Some come to ask something as the demo
 * runs. No model answers, and nothing plays the user.
 *
 * Its home, state and repositories are in a temporary folder, which goes with the process.
 */
import { $, type Subprocess } from "bun";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  ENDED,
  GOALS,
  type Page,
  type Question,
  type Session,
  SESSIONS,
  type Work,
} from "./cast.ts";

const USAGE = "usage: bun demo/fleet/serve.ts <checkout> [--port N] [--host NAME]";
const { values: flags, positionals } = parseArgs({
  options: { port: { type: "string" }, host: { type: "string" } },
  allowPositionals: true,
});
const checkout = resolve(positionals[0] ?? "");
const leafBin = join(checkout, "bin", "leaf");
if (positionals.length !== 1 || !existsSync(leafBin)) {
  console.error(USAGE);
  process.exit(2);
}

// Short, since a Unix socket's path may hold about 100 bytes, and macOS's own temporary
// folder takes half of them.
const root = realpathSync(mkdtempSync(join(tmpdir(), "fleet-")));
const home = join(root, "home");
const config = join(home, ".claude");
const registry = join(config, "sessions");
const pages = join(root, "state", "leaf", "pages");
const socket = join(root, "s");
for (const folder of [
  registry,
  join(config, "jobs"),
  join(config, "projects", "demo"),
  pages,
  join(root, "bin"),
  join(home, ".config", "leaf"),
])
  mkdirSync(folder, { recursive: true });
writeFileSync(join(config, "settings.json"), "{}");
if (flags.host)
  writeFileSync(
    join(home, ".config", "leaf", "config.toml"),
    `host = ${JSON.stringify(flags.host)}\n`,
  );
writeFileSync(
  join(root, "bin", "claude"),
  `#!/bin/sh\nexec '${process.execPath}' '${join(import.meta.dir, "claude.ts")}' "$@"\n`,
  { mode: 0o755 },
);

const control = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: answerClaude });
const env: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(process.env as Record<string, string>).filter(
      ([name]) =>
        !/^(CLAUDE|CODEX|LEAF|ANTIGRAVITY|T3|AI_AGENT|ANTHROPIC|GIT_)/.test(name),
    ),
  ),
  HOME: home,
  XDG_STATE_HOME: join(root, "state"),
  XDG_CONFIG_HOME: join(home, ".config"),
  // Leaf keeps what it compiles of itself here, which the next run can use.
  XDG_CACHE_HOME: process.env["XDG_CACHE_HOME"] ?? join(process.env["HOME"]!, ".cache"),
  CLAUDE_CONFIG_DIR: config,
  DEMO_CONTROL: `http://127.0.0.1:${control.port}/`,
  PATH: [join(root, "bin"), dirname(process.execPath), process.env["PATH"]].join(":"),
  GIT_CONFIG_GLOBAL: "/dev/null",
  ...Object.fromEntries(
    ["AUTHOR", "COMMITTER"].flatMap((who) => [
      [`GIT_${who}_NAME`, "Demo"],
      [`GIT_${who}_EMAIL`, "demo@example.com"],
    ]),
  ),
};

/* ---- Running things ---- */

const children = new Set<Subprocess>();
let closing = false;

/** Run a program to its end and return what it printed. `stdin` goes through a file, since
 *  Bun hands a buffer over as a socket on macOS, which `leaf` refuses. */
async function run(
  argv: readonly string[],
  {
    as,
    cwd = home,
    stdin,
    timeout,
  }: { as?: Player; cwd?: string; stdin?: string; timeout?: number } = {},
): Promise<string> {
  const given = stdin === undefined ? undefined : join(root, `in-${randomUUID()}`);
  if (given) writeFileSync(given, stdin!);
  const child = Bun.spawn([...argv], {
    cwd,
    env: { ...env, ...as?.identity() },
    stdin: given ? Bun.file(given) : "ignore",
    stdout: "pipe",
    stderr: "pipe",
    ...(timeout && { timeout }),
  });
  children.add(child);
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  children.delete(child);
  if (given) rmSync(given, { force: true });
  if (code !== 0 && !closing)
    throw new Error(`${argv.join(" ").slice(0, 160)}: ${err || out}`);
  return out;
}
const leaf = (args: readonly string[], options?: Parameters<typeof run>[1]) =>
  run([leafBin, ...args], options);

/** Do `work` for each of `items`, a few at once. */
async function each<A>(items: readonly A[], work: (item: A) => Promise<unknown>) {
  const left = [...items];
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let item = left.shift(); item !== undefined; item = left.shift())
        await work(item);
    }),
  );
}

/** Say what went wrong without ending the demo. */
const quietly = (work: Promise<unknown>) =>
  void work.catch((error) => closing || console.error(String(error).slice(0, 600)));

/* ---- Repositories ---- */

const WORK_TREES = join(home, "work");

/** A repository with a default branch on `origin`, and a worktree for each session in it. */
async function repository(name: string, trees: readonly (readonly [string, Work])[]) {
  const main = join(WORK_TREES, name);
  const git = (cwd: string, ...args: string[]) => run(["git", "-C", cwd, ...args]);
  mkdirSync(main, { recursive: true });
  await run(["git", "init", "-q", "--bare", "-b", "main", join(root, `${name}.git`)]);
  await git(main, "init", "-q", "-b", "main");
  writeFileSync(join(main, "README.md"), `# ${name}\n`);
  await git(main, "add", "-A");
  await git(main, "commit", "-qm", "Start");
  await git(main, "remote", "add", "origin", join(root, `${name}.git`));
  await git(main, "push", "-q", "origin", "main");
  const landing: string[] = [];
  for (const [index, [branch, state]] of trees.entries()) {
    const tree = `${main}.${branch}`;
    await git(main, "worktree", "add", "-q", "-b", branch, tree);
    if (state === "unchanged") continue;
    writeFileSync(
      join(tree, `${branch}.ts`),
      "export const line = 1;\n".repeat(20 + index * 37),
    );
    if (state === "uncommitted") continue;
    await git(tree, "add", "-A");
    await git(tree, "commit", "-qm", branch);
    if (state === "pushed") await git(tree, "push", "-q", "origin", branch);
    if (state === "landed") landing.push(branch);
  }
  for (const branch of landing) {
    await git(main, "merge", "-q", "--squash", branch);
    await git(main, "commit", "-qm", branch);
  }
  await git(main, "push", "-q", "origin", "main");
  await git(main, "remote", "set-head", "origin", "main");
}

/* ---- Sessions ---- */

/** A made-up Claude Code session: a sleeping process, and its record in the registry. */
class Player {
  readonly session = randomUUID();
  readonly job = randomUUID().slice(0, 8);
  process: Subprocess | undefined;
  status: Session["status"];
  at: number;
  readonly pages: string[] = [];
  working: Promise<unknown> = Promise.resolve();
  constructor(
    readonly name: string,
    readonly cwd: string,
    { status, since, terminal = false }: Pick<Session, "status" | "since" | "terminal">,
  ) {
    this.status = status;
    this.at = Date.now() - since * 60_000;
    this.terminal = terminal;
    players.push(this);
  }
  readonly terminal: boolean;

  get folder() {
    return join(config, "jobs", this.job);
  }
  get pid() {
    return this.process?.pid;
  }

  start() {
    const child = Bun.spawn(["sleep", "1000000"], {
      stdio: ["ignore", "ignore", "ignore"],
    });
    this.process = child;
    void child.exited.then(() => {
      for (const end of ["json", "demo.key"])
        rmSync(join(registry, `${child.pid}.${end}`), { force: true });
      if (this.process === child) this.process = undefined;
    });
    if (!this.terminal) {
      mkdirSync(this.folder, { recursive: true });
      writeFileSync(
        join(this.folder, "state.json"),
        JSON.stringify({ sessionId: this.session, name: this.name }),
      );
    }
    writeFileSync(
      join(registry, `${child.pid}.demo.key`),
      JSON.stringify({ peerToken: "demo" }),
    );
    this.record();
    return this;
  }

  /** Write what Claude Code would record of the session. */
  record(status = this.status, at = this.at) {
    Object.assign(this, { status, at });
    if (!this.pid) return;
    const record = {
      pid: this.pid,
      sessionId: this.session,
      cwd: this.cwd,
      name: this.name,
      status,
      statusUpdatedAt: at,
      startedAt: at - 60_000,
      promptedAt: at - 60_000,
      kind: this.terminal ? "interactive" : "bg",
      entrypoint: "cli",
      messagingSocketPath: socket,
    };
    writeFileSync(join(registry, `${this.pid}.json`), JSON.stringify(record));
  }

  identity(): Record<string, string> {
    return {
      CLAUDE_CODE_SESSION_ID: this.session,
      CLAUDE_PID: String(this.pid ?? process.pid),
      ...(!this.terminal && { CLAUDE_JOB_DIR: this.folder }),
    };
  }

  stop() {
    this.process?.kill();
  }

  /** What `claude agents --json` says of it. */
  listed() {
    return {
      sessionId: this.session,
      name: this.name,
      cwd: this.cwd,
      pid: this.pid,
      status: this.status,
      ...(this.terminal
        ? { kind: "interactive" }
        : { kind: "background", id: this.job }),
    };
  }

  /** Tell Leaf of a turn as Claude Code's hooks do. Each has an id of its own, by which
   *  Fleet knows that what its agent said of the session is of an earlier one. */
  async turn(event: "UserPromptSubmit" | "Stop", more = {}) {
    if (event === "UserPromptSubmit") this.prompt = randomUUID();
    const payload = {
      hook_event_name: event,
      session_id: this.session,
      prompt_id: this.prompt,
      transcript_path: this.transcript,
      cwd: this.cwd,
      ...more,
    };
    await leaf(["hook", "--harness", "claude-code", "--if-claimed"], {
      as: this,
      stdin: JSON.stringify(payload),
    });
  }
  private prompt = "";
  /** Whether it has taken up something the user sent, which its first reason is out of date by. */
  answered = false;
  get transcript() {
    return join(config, "projects", "demo", `${this.session}.jsonl`);
  }

  /** Say the session's last request failed, where Claude Code and its hooks would. */
  async fail() {
    writeFileSync(
      this.transcript,
      '{"type":"assistant","isApiErrorMessage":true,"error":"rate_limit"}\n',
    );
    await this.turn("UserPromptSubmit");
    await this.turn("Stop", { turn_cut: true });
  }

  async serve(page: string) {
    if (!this.pages.includes(page)) this.pages.push(page);
    return JSON.parse(
      await leaf(["server", "start", page, "--lifetime", "session"], {
        as: this,
        cwd: this.cwd,
      }),
    );
  }
}
const players: Player[] = [];

/* ---- Pages ---- */

const question = ({ id, asks, why, choices }: Question) => `
      <lf-group id="${id}">
        <h2>${asks}</h2>${why ? `\n        <p>${why}</p>` : ""}
        <lf-options id="${id}-pick">${choices
          .map(
            (choice, at) => `
          <lf-option id="${id}-${at}" label="${choice}"><strong${at === 0 ? ' class="lf-recommended"' : ""}>${choice}</strong></lf-option>`,
          )
          .join("")}
        </lf-options>
      </lf-group>`;

function html(title: string, says: string, questions: readonly Question[] = []) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <meta name="description" content="A page of a made-up session." />
  </head>
  <body>
    <main class="layout-column">
      <h1 id="title">${title}</h1>
      <p id="says">${says}</p>${questions.map(question).join("")}
    </main>
  </body>
</html>
`;
}

async function write(page: string, text: string) {
  if (!existsSync(join(page, "layer.json")))
    await leaf(["page", "init", "--package", "ui", page]);
  writeFileSync(join(page, "index.html"), text);
}

/** Put a session's page up, with what its agent says there. */
async function open(player: Player, page: Page) {
  const folder = join(pages, page.slug);
  await write(folder, html(page.title, page.says, page.questions));
  await player.serve(folder);
  if (page.doing) await work(player, folder, page.doing);
  if (page.news)
    await leaf(
      [
        "thread",
        "create",
        folder,
        "--element",
        "says",
        "--title",
        page.news.split(/[.,]/)[0]!,
      ],
      {
        as: player,
        stdin: page.news,
      },
    );
}

/** Take a task in hand there, which stays so until the returned call ends it. */
async function work(player: Player, page: string, line: string) {
  const { id } = JSON.parse(
    await leaf(
      [
        "task",
        "create",
        page,
        "page",
        "--title",
        line,
        "--status",
        "running",
        "--text",
        line,
      ],
      { as: player },
    ),
  );
  return () =>
    leaf(["task", "status", page, id, "done", "--text", "Done"], { as: player });
}

/* ---- What an agent does with what reaches it ---- */

const REPLY =
  "Thanks, I have it and will go on from here. (This session is made up, so nobody does the work.)";
const NO_MODEL =
  "This demo has no model behind it, so nobody can look that up here. In a Fleet of your own, its agent reads your sessions and answers with the page that holds the work.";

/** Take up what waits on the session's pages, and answer it. */
async function takeUp(player: Player) {
  player.record("busy", Date.now());
  const printed = await leaf(["wait"], {
    as: player,
    cwd: player.cwd,
    timeout: 15_000,
  }).catch(() => "");
  if (!printed) return player.record("idle", Date.now());
  const delivery = JSON.parse(printed);
  if (delivery.ack === "required")
    await leaf(["delivery", "ack", delivery.id], { as: player });
  await player.turn("UserPromptSubmit");
  player.answered = true;
  for (const { page, events } of delivery.batches ?? [])
    for (const event of events) quietly(answer(player, page, event));
  await Bun.sleep(6000);
  await player.turn("Stop");
  player.record("idle", Date.now());
}

async function answer(player: Player, page: string, event: any) {
  if (player === fleetAgent && event.kind === "action") return request(event);
  await Bun.sleep(2500);
  const ref = event.answer?.ref;
  if (ref && event.kind !== "action")
    await leaf(["thread", "reply", ref, "--done"], {
      as: player,
      stdin: player === fleetAgent ? NO_MODEL : REPLY,
    });
  else if (event.answer || event.kind === "action") {
    const end = await work(player, page, "Going on with your answer");
    await Bun.sleep(15_000);
    await end();
  }
}

/** Carry out what Fleet asks its agent to do about a page or a session. */
async function request({ id, verb, detail }: any) {
  const says = (line: string, text: string) =>
    leaf(
      [
        "package",
        "run",
        "fleet",
        "answer.ts",
        fleet,
        id,
        line,
        "--title",
        line,
        "--text",
        text,
      ],
      { as: fleetAgent },
    );
  if (verb === "close") {
    await says("Asked it to close", `I asked the session to close ${detail.title}.`);
    const { pages: listed } = JSON.parse(await leaf(["page", "list"]));
    const { page, claim_session } = listed.find(
      (one: any) => one.page_key === detail.page_key,
    );
    await Bun.sleep(5000);
    await leaf(["page", "close", page], {
      as: players.find(({ session }) => session === claim_session)!,
    });
  } else if (verb === "ask") {
    await says(
      "Asked it for a page",
      `I asked ${detail.name} to show its work on a page.`,
    );
    await Bun.sleep(6000);
    const player = players.find(({ session }) => session === detail.session)!;
    await open(player, {
      slug: player.job,
      title: player.name,
      says: "Here is where my work stands.",
    });
  }
}

// Each message names the session it is for, so one socket serves them all.
const inbox = createServer((client) => {
  let text = "";
  client.on("data", (data) => (text += data));
  client.on("error", () => {});
  client.on("end", () => {
    for (const line of text.split("\n").filter(Boolean)) {
      const { type, session_id } = JSON.parse(line);
      const player = players.find(({ session }) => session === session_id);
      if (type === "user" && player)
        player.working = player.working.then(() => takeUp(player)).catch(quietlyFail);
    }
  });
});
const quietlyFail = (error: unknown) => quietly(Promise.reject(error));

/* ---- Claude Code ---- */

/** Answer a call of `claude` as Claude Code would. */
async function answerClaude(call: Request): Promise<Response> {
  const { argv, cwd } = (await call.json()) as { argv: string[]; cwd: string };
  const reply = (stdout = "", code = 0, stderr = "") =>
    Response.json({ stdout, stderr, code });
  const [command, second] = argv;
  const player = players.find(({ job }) => job === second);
  if (command === "--version") return reply("2.1.358 (Claude Code)\n");
  if (command === "agents")
    return reply(
      JSON.stringify(players.filter(({ pid }) => pid).map((one) => one.listed())),
    );
  if ((command === "rm" || command === "stop") && player) {
    // As Claude Code does, keep the worktree of work that is nowhere else.
    const kept = SESSIONS.find(({ name }) => name === player.name)?.work?.[2];
    if (command === "rm" && (kept === "unpushed" || kept === "uncommitted"))
      return reply("", 1, "its worktree holds unpushed work\n");
    player.stop();
    await player.process?.exited;
    if (command === "rm") rmSync(player.folder, { recursive: true, force: true });
    return reply("Done\n");
  }
  if (command === "--bg" && second === "--resume") {
    const back = players.find(({ session }) => session === argv[2]);
    if (!back) return reply("", 1, "No conversation found\n");
    if (!back.pid) {
      back.start().record("idle", Date.now());
      quietly(each(back.pages, (page) => back.serve(page)));
    }
    if (argv[3])
      back.working = back.working.then(() => takeUp(back)).catch(quietlyFail);
    return reply(`claude attach ${back.job}\n`);
  }
  if (command === "--bg") {
    const prompt = argv[argv.indexOf("--") + 1] ?? "";
    const name = prompt.split("\n")[0]!.slice(0, 60);
    const fresh = new Player(name, cwd, { status: "busy", since: 0 }).start();
    quietly(begin(fresh, name));
    return reply(`claude attach ${fresh.job}\n`);
  }
  return reply(
    "",
    1,
    `The demo's claude doesn't take ${argv.join(" ").slice(0, 80)}\n`,
  );
}

/** A session started from New session reads for a while, and then asks something. */
async function begin(player: Player, title: string) {
  await Bun.sleep(40_000);
  const { pages: listed } = JSON.parse(await leaf(["page", "list"]));
  const own = listed.find((one: any) => one.claim_session === player.session)?.page;
  if (own) {
    player.pages.push(own);
    const { work_lists } = JSON.parse(await leaf(["page", "state", own]));
    await write(
      own,
      html(Bun.escapeHTML(title), "I've read your words and looked around.", [
        {
          id: "how",
          asks: "How far should I take it?",
          choices: ["A first version to look at", "All the way"],
        },
      ]),
    );
    await player.serve(own);
    for (const { id } of work_lists.tasks ?? [])
      await leaf(["task", "status", own, id, "on_hold", "--text", "your answer"], {
        as: player,
      });
  }
  await player.turn("UserPromptSubmit");
  await player.turn("Stop");
  player.record("idle", Date.now());
}

/* ---- Fleet ---- */

const fleet = join(pages, "fleet");
const fleetAgent = new Player("Fleet", home, { status: "idle", since: 30 });

/** Have Fleet's agent write its order, as it does on each question. */
async function order() {
  const script = (...args: string[]) => [
    "package",
    "run",
    "fleet",
    "order.ts",
    ...args,
    fleet,
  ];
  await leaf(script("rows"), { as: fleetAgent });
  const [record] = [
    ...new Bun.Glob("fleet-order/*.json").scanSync(join(root, "state", "leaf")),
  ];
  const { listed } = await Bun.file(join(root, "state", "leaf", record!)).json();
  const cast = new Map(SESSIONS.map((one, rank) => [one.name, { ...one, rank }]));
  const rows = (listed as { session: string }[])
    .map(({ session }, index) => {
      const played = players.find((one) => one.session === session);
      return { row: index + 1, played, said: cast.get(played?.name ?? "") };
    })
    .filter(({ played }) => played !== fleetAgent)
    .sort((a, b) => (a.said?.rank ?? -1) - (b.said?.rank ?? -1))
    .map(({ row, said, played }) => ({
      row,
      why: played?.answered ? "has your answer" : said?.why || "just started",
      goal: said?.goal ?? null,
      ...(said?.finished && { finished: true }),
    }));
  await leaf(script("set"), {
    as: fleetAgent,
    stdin: JSON.stringify({ goals: GOALS, order: rows }),
  });
}

async function shutDown(code: number) {
  if (closing) return;
  closing = true;
  await Promise.all([...children].map((child) => (child.kill(), child.exited)));
  const { pages: up } = JSON.parse(
    await leaf(["page", "list"]).catch(() => '{"pages":[]}'),
  );
  await each(up, ({ page }: any) => leaf(["server", "stop", page]).catch(() => {}));
  for (const player of players) player.stop();
  rmSync(root, { recursive: true, force: true });
  // What is still ending can write there once more.
  const late = ["sh", "-c", `sleep 10; rm -rf '${root}'`] as const;
  Bun.spawn([...late], {
    stdio: ["ignore", "ignore", "ignore"],
    detached: true,
  }).unref();
  process.exit(code);
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
  process.on(signal, () => void shutDown(0));

try {
  console.error("Starting about 30 sessions, which takes a minute or so…");
  await new Promise<void>((ready) => inbox.listen(socket, ready));
  const trees = Map.groupBy(
    SESSIONS.flatMap(({ work }) => (work ? [work] : [])),
    ([name]) => name,
  );
  await each([...trees], ([name, works]) =>
    repository(
      name,
      works.map(([, branch, state]) => [branch, state] as const),
    ),
  );
  // The first run builds what every later one reads.
  await leaf(["page", "list"]);

  fleetAgent.start();
  const made = Bun.file(join(checkout, "packages", "fleet", "scripts", "start.ts"));
  const stub = /const STUB_HTML = `\\\n([\s\S]*?)`;/.exec(await made.text())![1]!;
  await leaf(["page", "init", "--package", "ui", "--package", "fleet", fleet]);
  writeFileSync(join(fleet, "index.html"), stub);
  const ports = flags.port ? ["--port", flags.port] : [];
  const { url } = JSON.parse(
    await leaf(["server", "start", fleet, "--lifetime", "persistent", ...ports], {
      as: fleetAgent,
    }),
  );
  await leaf(["page", "claim", fleet], { as: fleetAgent });
  await fleetAgent.turn("UserPromptSubmit");
  await fleetAgent.turn("Stop");

  await each(ENDED, async ({ slug, titles, says }) => {
    const folder = join(pages, slug);
    for (const title of titles) {
      await write(folder, html(title, says));
      await leaf(["server", "start", folder, "--lifetime", "persistent"]);
    }
    await leaf(["server", "stop", folder]);
  });

  const opening = SESSIONS.map((said) => ({
    said,
    player: new Player(
      said.name,
      said.work ? join(WORK_TREES, `${said.work[0]}.${said.work[1]}`) : home,
      said,
    ).start(),
  }));
  await each(opening, async ({ said, player }) => {
    for (const page of said.pages) await open(player, page);
    // Leaf wakes a session whose turn it heard end.
    if (said.stopped) await player.fail();
    else {
      await player.turn("UserPromptSubmit");
      if (said.status !== "busy") await player.turn("Stop");
    }
  });
  await order();

  const watcher = Bun.spawn(
    [leafBin, "package", "run", "fleet", "sessions.ts", "watch", fleet],
    {
      cwd: home,
      env: { ...env, ...fleetAgent.identity() },
      stdio: ["ignore", "ignore", "inherit"],
    },
  );
  children.add(watcher);

  for (const { said, player } of opening)
    for (const { slug, title, says, questions = [], later } of said.pages)
      if (later)
        setTimeout(
          () =>
            quietly(
              (async () => {
                if (!player.pid) return;
                const folder = join(pages, slug);
                await write(folder, html(title, says, [...questions, later]));
                await player.serve(folder);
                player.record("idle", Date.now());
                await order();
              })(),
            ),
          later.at * 1000,
        );
  // New sessions, and those that ask of their own accord, get a place in the order too.
  setInterval(() => quietly(order()), 90_000);
  console.log(JSON.stringify({ url, checkout, state: root }));
} catch (error) {
  console.error(String(error));
  await shutDown(1);
}
