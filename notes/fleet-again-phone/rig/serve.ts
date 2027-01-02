 /** Stand-in sessions beside real `claude` ones, for a day played in Fleet. Adapted from the
 *  made-up Fleet on `fleet-next-demo`. HOME is a home with the Leaf plugin installed and a
 *  signed-in `claude`; Fleet, its agent and the real sessions run there as they would for
 *  anyone. `POST /do` on the control port plays one step (`cast.ts`).
 *
 *      HOME=<home> bun serve.ts <leaf checkout or installed copy> */
import type { Subprocess } from "bun";
import { randomUUID } from "node:crypto";
import {
  cpSync,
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
  type Page,
  PHASES,
  type Question,
  type Session,
  SESSIONS,
  type Step,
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
const home = process.env["HOME"]!;
const config = join(home, ".claude");
const registry = join(config, "sessions");
const pages = join(home, ".local", "state", "leaf", "pages");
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
if (flags.host)
  writeFileSync(
    join(home, ".config", "leaf", "config.toml"),
    `host = ${JSON.stringify(flags.host)}\n`,
  );
const control = Bun.serve({ hostname: "127.0.0.1", port: Number(process.env["RIG_PORT"] ?? 7788), idleTimeout: 200, fetch: (call) => new URL(call.url).pathname === "/do" ? doStep(call) : answerClaude(call) });
const env: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(process.env as Record<string, string>).filter(
      ([name]) =>
        !/^(CLAUDE|CODEX|LEAF|ANTIGRAVITY|T3|AI_AGENT|ANTHROPIC|GIT_)/.test(name),
    ),
  ),
  HOME: home,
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
  cpSync(join(import.meta.dir, "seeds", name), main, { recursive: true });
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

type Live = { slug: string; title: string; says: string; questions: Question[]; after?: Page["after"] };
const live = new Map<string, Live>();
const show = (slug: string) => {
  const at = live.get(slug)!;
  return write(join(pages, slug), html(at.title, at.says, at.questions));
};
const ending = new Map<string, () => Promise<unknown>>();

async function tell(player: Player, slug: string, news: string) {
  await leaf(
    ["thread", "create", join(pages, slug), "--element", "says", "--title", news.split(/[.,]/)[0]!],
    { as: player, stdin: news },
  );
}

/** Put a session's page up, with what its agent says there. */
async function open(player: Player, page: Page) {
  const folder = join(pages, page.slug);
  const { slug, title, says, questions = [], after } = page;
  live.set(slug, { slug, title, says, questions: [...questions], ...(after && { after }) });
  await show(slug);
  await player.serve(folder);
  if (page.doing) ending.set(slug, await work(player, folder, page.doing));
  if (page.news) await tell(player, slug, page.news);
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

const REPLY = "Thanks, I have it and will go on from here.";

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
  await Bun.sleep(2500);
  const ref = event.answer?.ref;
  const slug = page.split("/").pop()!;
  const at = live.get(slug);
  console.error(`reached ${player.name}: ${JSON.stringify(event).slice(0, 400)}`);
  if (ref && event.kind !== "action")
    await leaf(["thread", "reply", ref, "--done"], { as: player, stdin: REPLY });
  else if (event.answer || event.kind === "action") {
    const end = await work(player, page, "Going on with your answer");
    await Bun.sleep(25_000);
    await end();
    if (at) {
      Object.assign(at, { questions: [], ...(at.after && { says: at.after.says, title: at.after.title ?? at.title }) });
      await show(slug);
    }
  }
}

/** Play one step of a phase. */
async function step({ do: what, id, ask, title, says }: Step) {
  const said = SESSIONS.find((one) => one.id === id)!;
  const player = players.find(({ name }) => name === said.name)!;
  const slug = said.pages[0]?.slug;
  const at = slug ? live.get(slug) : undefined;
  console.error(`step ${what} ${id}`);
  if (what === "die") return player.process?.kill("SIGKILL");
  if (!player.pid) return console.error(`${id} has ended, so nothing happens there`);
  if (what === "news") return tell(player, slug!, says!);
  if (what === "fail") return player.fail();
  if (what === "endpage") return leaf(["page", "close", join(pages, slug!)], { as: player });
  if (what === "busy") {
    player.record("busy", Date.now());
    await player.turn("UserPromptSubmit");
    ending.set(slug!, await work(player, join(pages, slug!), says!));
    return;
  }
  Object.assign(at!, { ...(title && { title }), ...(says && { says }), ...(what === "withdraw" && { questions: [] }), ...(ask && { questions: [...at!.questions, ask] }) });
  player.record("busy", Date.now());
  await player.turn("UserPromptSubmit");
  await show(slug!);
  if (ask) await ending.get(slug!)?.();
  // It goes on working where it only says something.
  if (what === "say" && said.status === "busy") return;
  await Bun.sleep(3000);
  await player.turn("Stop");
  player.record("idle", Date.now());
}
async function doStep(call: Request) {
  const body = (await call.json()) as { phase?: string; steps?: Step[] };
  const steps = body.steps ?? PHASES[body.phase!] ?? [];
  for (const one of steps) setTimeout(() => quietly(step(one)), one.at * 1000);
  return Response.json({ steps: steps.length });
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
    if (!back) return Response.json({ real: true });
    if (!back.pid) {
      back.start().record("idle", Date.now());
      quietly(each(back.pages, (page) => back.serve(page)));
    }
    if (argv[3])
      back.working = back.working.then(() => takeUp(back)).catch(quietlyFail);
    return reply(`claude attach ${back.job}\n`);
  }
  return Response.json({ real: true });
}

/* ---- Fleet ---- */

const fleet = join(pages, "fleet");

async function shutDown(code: number) {
  if (closing) return;
  closing = true;
  await Promise.all([...children].map((child) => (child.kill(), child.exited)));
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
  console.log(JSON.stringify({ control: control.port, root }));
} catch (error) {
  console.error(String(error));
  await shutDown(1);
}
