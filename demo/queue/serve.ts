/* Serves a made-up Fleet of 35 sessions, with about as many questions waiting, on a checkout's own
 * Leaf, so that a person can try how that checkout takes them through the questions.
 *
 *     bun demo/queue/serve.ts <checkout> --port <N> [--host <name>]
 *
 * It prints one JSON line once Fleet is up, `{"url", "state"}`, and runs until it is stopped. With
 * --host every page listens on every network, and its links use that name. The checkout must have
 * been set up (`dev/leaf-dev setup`).
 *
 * Each page is a real one, so its questions can be answered, and the script stands in for the
 * agents, which pick each answer up. Two minutes after Fleet is first opened questions start to
 * arrive, two minutes apart (`ARRIVALS`).
 *
 * All it writes is in `state`, a temporary folder that goes as the script ends. Its `leaf` file
 * runs the checkout's Leaf on these pages: `<state>/leaf page state <state>/pages/refunds-0`.
 * Every session is this process, so if it is killed outright, Leaf stops the pages by itself. */
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { ARRIVALS, GOALS, type Q, SESSIONS } from "./sessions.ts";

const { values, positionals } = parseArgs({
  args: process.argv.slice(2),
  options: { port: { type: "string" }, host: { type: "string" } },
  allowPositionals: true,
});
if (positionals.length !== 1 || !/^\d+$/.test(values.port ?? "")) {
  console.error("usage: bun demo/queue/serve.ts <checkout> --port <N> [--host <name>]");
  process.exit(2);
}
const checkout = path.resolve(positionals[0]!);
const LEAF = path.join(checkout, "bin", "leaf");
const ARRIVE_EVERY = 2 * 60_000;

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fleet-queue-")));
const at = (...parts: string[]) => path.join(root, ...parts);
for (const dir of [
  "state",
  "config",
  "claude/sessions",
  "codex",
  "home",
  "pages",
  "work",
  "bin",
])
  fs.mkdirSync(at(dir), { recursive: true });

// New session and End session run a harness's own command. None may start or end a real session.
for (const name of ["claude", "codex", "agy"])
  fs.writeFileSync(
    at("bin", name),
    `#!/bin/sh\necho "This Fleet is made up." >&2\nexit 1\n`,
    { mode: 0o755 },
  );

const BASE = {
  HOME: at("home"),
  PATH: [at("bin"), path.dirname(process.execPath), process.env["PATH"]].join(
    path.delimiter,
  ),
  TMPDIR: os.tmpdir(),
  XDG_STATE_HOME: at("state"),
  XDG_CONFIG_HOME: at("config"),
  // Where Leaf and Playwright keep what they build and download, shared with the real ones.
  XDG_CACHE_HOME: process.env["XDG_CACHE_HOME"] ?? path.join(os.homedir(), ".cache"),
  PLAYWRIGHT_BROWSERS_PATH:
    process.env["PLAYWRIGHT_BROWSERS_PATH"] ??
    path.join(
      os.homedir(),
      process.platform === "darwin" ? "Library/Caches" : ".cache",
      "ms-playwright",
    ),
  CLAUDE_CONFIG_DIR: at("claude"),
  CODEX_HOME: at("codex"),
};
fs.writeFileSync(
  at("leaf"),
  `#!/bin/sh\nexec env ${Object.entries(BASE)
    .map(([key, value]) => `${key}='${value.replaceAll("'", `'\\''`)}'`)
    .join(" ")} '${LEAF.replaceAll("'", `'\\''`)}' "$@"\n`,
  { mode: 0o755 },
);

const cwdOf = (id: string) => {
  const dir = at("work", SESSIONS.find((one) => one.id === id)?.repo ?? "fleet");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
// Standard input is a file: on macOS Bun gives a child's piped input as a socket, which Leaf refuses.
const noInput = fs.openSync("/dev/null", "r");
const children = new Set<Bun.Subprocess>();
/** Runs the checkout's Leaf as the session `id`. */
async function leaf(id: string, ...args: string[]): Promise<string> {
  const child = Bun.spawn([LEAF, ...args], {
    cwd: cwdOf(id),
    env: {
      ...BASE,
      CLAUDE_CODE_SESSION_ID: id,
      CLAUDE_PID: String(process.pid),
      LEAF_DELIVERS: String(process.pid),
    },
    stdin: noInput,
    stdout: "pipe",
    stderr: "pipe",
  });
  children.add(child);
  const [out, err] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  children.delete(child);
  if (await child.exited) throw new Error(`leaf ${args.join(" ")}\n${out}${err}`);
  return out;
}

const STATUS = new Map(
  SESSIONS.map((one, n) => [one.id, { status: one.status, minutes: 20 + n * 7 }]),
);
/** Writes the record by which Claude Code says how a session stands. */
function stands(id: string, status: string, minutes = 0) {
  const name = SESSIONS.find((one) => one.id === id)?.name ?? "Fleet";
  const record = {
    pid: process.pid,
    sessionId: id,
    cwd: cwdOf(id),
    name,
    status,
    statusUpdatedAt: Date.now() - minutes * 60_000,
  };
  fs.writeFileSync(at("claude", "sessions", `${id}.json`), JSON.stringify(record));
}

const PROSE = [
  "I read the code and the last month of records before writing this. Nothing here has changed for anyone yet.",
  "Most of the work is in one place, which makes it easy to undo. The tests cover the paths people take, and two rare ones by hand.",
  "The numbers come from last week. They move by a few percent from day to day, so I rounded them.",
  "Two things surprised me. The first is that half the calls come from one screen, and the second is that nobody had turned the old path off.",
  "I tried the plain version first. It works, and it is what I would keep unless you see a reason not to.",
  "What is left after this is small: a note in the guide, and a message to the people who asked for it.",
];
const prose = (n: number) => PROSE[n % PROSE.length]!;
function html(title: string, questions: readonly Q[], n: number): string {
  let next = n;
  const paragraphs = (count: number) =>
    Array.from({ length: count }, () => `<p>${prose(next++)}</p>`).join("\n");
  const asks = questions
    .filter((one) => one.k === "pick")
    .map((one, q) => {
      const options = one.c!.map((choice, c) => {
        const label = choice.replace("*", "");
        const mark = choice.endsWith("*") ? ' class="lf-recommended"' : "";
        return `<lf-option id="o${q}-${c}" label="${label}"><strong${mark}>${label}</strong><p>${prose(next + c).split(". ")[0]}.</p></lf-option>`;
      });
      return `${paragraphs((one.deep ?? 0) * 3)}
<h2>${q ? "Afterwards" : "What I need from you"}</h2>
<lf-group id="g${q}"><h3>${one.t}</h3><lf-options id="o${q}">${options.join("")}</lf-options></lf-group>`;
    });
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<meta name="description" content="${title}"></head><body><main class="layout-column"><h1>${title}</h1>
<p class="lede">${prose(n)}</p>${asks.join("\n")}
${paragraphs(4)}</main></body></html>`;
}

const PAGES = SESSIONS.flatMap(({ id, pages }) =>
  pages.map((page, n) => ({ ...page, id, dir: at("pages", `${id}-${n}`) })),
);
const FLEET = at("pages", "fleet");
const onHost = values.host ? ["--host", values.host] : [];
async function each<T>(
  items: readonly T[],
  run: (item: T, n: number) => Promise<void>,
) {
  const queue = [...items.entries()];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let one = queue.shift(); one; one = queue.shift()) await run(one[1], one[0]);
    }),
  );
}
const ask = (id: string, dir: string, question: string, before = "") =>
  leaf(
    id,
    "thread",
    "create",
    dir,
    "--title",
    question,
    "--text",
    before + question,
    "--question",
  );

type Listing = {
  key: string;
  page: string;
  claim_session: string;
  turn: unknown;
  opened: boolean;
  questions: { id: string }[];
  unread_threads: { last_unread: string }[];
  activity: { counts: { undelivered: number } };
};
const listings = (): Listing[] => {
  const dir = at("state", "leaf", "page-listings");
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => ({
      key: name.slice(0, -5),
      ...JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")),
    }));
};

/** Ranks the sessions as Fleet's agent does, `front` before the rest. */
async function rank(front: readonly string[]) {
  const listed = listings();
  const value = {
    goals: GOALS,
    order: SESSIONS.toSorted(
      (a, b) => Number(front.includes(b.id)) - Number(front.includes(a.id)),
    ).map((one) => {
      const held = listed.filter((page) => page.claim_session === one.id);
      return {
        session: one.id,
        title: one.name,
        why: front.includes(one.id) ? "Came up just now" : one.why,
        ...(one.goal ? { goal: one.goal } : {}),
        ...(one.finished ? { finished: { turn: held[0]?.turn ?? null } } : {}),
        waiting: {
          questions: held
            .flatMap((page) => page.questions.map(({ id }) => `${page.key}:${id}`))
            .toSorted(),
          unread: held
            .flatMap((page) =>
              page.unread_threads.map(
                ({ last_unread }) => `${page.key}:${last_unread}`,
              ),
            )
            .toSorted(),
        },
      };
    }),
  };
  fs.writeFileSync(at("order.json"), JSON.stringify(value));
  await leaf("fleet", "data", "set", FLEET, "fleet-order", "--file", at("order.json"));
}

let ending = false;
async function end(code: number) {
  if (ending) return;
  ending = true;
  for (const child of children) child.kill();
  await each(
    [...PAGES.map(({ id, dir }) => ({ id, dir })), { id: "fleet", dir: FLEET }],
    async ({ id, dir }) => {
      if (fs.existsSync(dir)) await leaf(id, "server", "stop", dir).catch(() => {});
    },
  );
  // A stopped server writes a last record as it exits, so its folder goes after it.
  const running = () =>
    Bun.spawnSync(["ps", "-axww", "-o", "args="], { stdin: noInput })
      .stdout.toString()
      .includes(root);
  for (let tries = 0; running() && tries < 50; tries++) await Bun.sleep(200);
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  process.exit(code);
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
  process.on(signal, () => void end(0));
/** Says what went wrong, unless it is that the script is ending. */
const report = (error: unknown) => {
  if (!ending) console.error(String(error).slice(0, 600));
};

/** Picks up what the user sent a page, as its agent would, and goes to work on it. */
async function pickUp({ claim_session: id, page }: Listing) {
  const delivery = JSON.parse(await leaf(id, "wait", page));
  stands(id, "busy");
  if (delivery.ack === "required") await leaf(id, "delivery", "ack", delivery.id);
  for (const batch of delivery.batches)
    for (const event of batch.events)
      if (event.answer)
        await leaf(
          id,
          "task",
          "status",
          batch.page,
          event.id,
          "running",
          "--text",
          "Acting on your answer",
        ).catch(() =>
          leaf(
            id,
            "thread",
            "reply",
            event.answer.ref,
            "--text",
            "Thanks, on it.",
            "--done",
          ),
        );
}

try {
  for (const [id, { status, minutes }] of STATUS) stands(id, status, minutes);
  stands("fleet", "idle");
  await each(PAGES, async ({ id, dir, title, q: questions, unread = 0 }, n) => {
    await leaf(id, "page", "init", "--package", "reading", "--package", "ui", dir);
    fs.writeFileSync(path.join(dir, "index.html"), html(title, questions, n));
    await leaf(id, "server", "start", dir, ...onHost);
    for (const one of questions)
      if (one.k === "words") await ask(id, dir, one.t, `${prose(n)} `);
    for (let note = 0; note < unread; note++)
      await leaf(
        id,
        "thread",
        "create",
        dir,
        "--title",
        `Note ${note + 1}`,
        "--text",
        prose(note),
      );
  });
  await leaf("fleet", "page", "init", "--package", "ui", "--package", "fleet", FLEET);
  fs.copyFileSync(
    path.join(checkout, "examples", "developer", "fleet.html"),
    path.join(FLEET, "index.html"),
  );
  const { url } = JSON.parse(
    await leaf("fleet", "server", "start", FLEET, "--port", values.port!, ...onHost),
  );
  while (new Set(listings().map(({ page }) => page)).size < PAGES.length)
    await Bun.sleep(200);
  await rank([]);
  console.log(JSON.stringify({ url, state: root }));
} catch (error) {
  report(error);
  await end(1);
}

const taking = new Set<string>();
let began: number | null = null;
let arrived = 0;
const front: string[] = [];
while (!ending) {
  for (const listing of listings()) {
    if (listing.page === FLEET && listing.opened) began ??= Date.now();
    if (listing.activity.counts.undelivered === 0 || taking.has(listing.page)) continue;
    taking.add(listing.page);
    void pickUp(listing)
      .catch(report)
      .finally(() => taking.delete(listing.page));
  }
  const arrival = ARRIVALS[arrived];
  if (arrival && began !== null && Date.now() >= began + ARRIVE_EVERY * (arrived + 1)) {
    arrived++;
    const page = PAGES.find(({ id }) => id === arrival.id)!;
    if (arrival.urgent) front.unshift(arrival.id);
    await ask(arrival.id, page.dir, arrival.ask)
      .then(() => Bun.sleep(500))
      .then(() => rank(front))
      .catch(report);
  }
  await Bun.sleep(200);
}
