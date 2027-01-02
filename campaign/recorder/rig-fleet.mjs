// A Fleet as a person has it in a day's work: 24 sessions, three of them real Leaf pages
// served from this checkout and the rest rows alone, and the means to change any of it at a
// given moment of a press.
//
// The Fleet page, its log and its data are real, and so are its server and three of its
// pages. The list of the machine's pages reaches it through the page's own stream, in which
// `stream` puts this rig's listing in place of the server's `pages` events. The real pages'
// own rows come through it, under the titles and sessions given here.
import { execFile, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { promisify } from "node:util";
import { createIsolatedSession, LEAF } from "../../tests/e2e/harness/session.ts";

const exec = promisify(execFile);
const newAttempt = () => `rig-${crypto.randomUUID()}`;
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

/** In the page: stands between the page and its stream of news. */
export const stream = () => {
  if (window !== top) return;
  const wrapped = window.fetch.bind(window);
  const enc = new TextEncoder();
  const outs = new Set();
  let real = new Map();
  let given = null;
  let n = 0;
  const compose = () => {
    if (!given) return null;
    const pages = given.flatMap((p) => {
      if (!p.real) return [{ ...p, url: new URL(p.url, location.origin).href }];
      const own = real.get(p.real);
      return own ? [{ ...own, title: p.title, claim_session: p.claim_session, session_name: p.session_name, session_cwd: p.session_cwd, agent: p.agent, opened: true, activity: p.activity, ...(p.over ?? {}) }] : [];
    });
    return enc.encode(`event: pages\ndata: ${JSON.stringify({ reading: `rig-${++n}`, pages })}\n\n`);
  };
  const send = () => {
    const chunk = compose();
    if (chunk) for (const out of outs) out.enqueue(chunk);
  };
  window.rig = {
    list(pages) {
      given = pages;
      send();
      return performance.now();
    },
    get real() {
      return [...real.keys()];
    },
    raw: () => [...real.values()],
  };
  window.fetch = async (input, init) => {
    const url = String(input?.url ?? input);
    const answer = await wrapped(input, init);
    if (!url.includes("api/stream") || !url.includes("pages=1") || !answer.body) return answer;
    const reader = answer.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let out;
    const body = new ReadableStream({
      async start(c) {
        out = c;
        outs.add(c);
        for (;;) {
          const { value, done } = await reader.read().catch(() => ({ done: true }));
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const parts = buf.split("\n\n");
          buf = parts.pop();
          for (const part of parts)
            if (part.includes("event: pages")) {
              const data = JSON.parse(part.split("\n").find((l) => l.startsWith("data:")).slice(5));
              real = new Map(data.pages.map((p) => [new URL(p.url).port, p]));
              send();
            } else c.enqueue(enc.encode(`${part}\n\n`));
        }
        outs.delete(c);
        try {
          c.close();
        } catch {}
      },
      cancel: (why) => (outs.delete(out), reader.cancel(why)),
    });
    const made = new Response(body, { status: answer.status, headers: answer.headers });
    Object.defineProperty(made, "url", { value: answer.url });
    return made;
  };
};

const hex = (n) => n.toString(16).padStart(4, "0").repeat(16);
/** One page's row. `asks` are the titles of its questions and `unread` its unread threads. */
export const row = (n, title, { session, name = null, state = "idle", step = null, asks = [], unread = 0, agent = "Claude", at = 10 + n, repo = "aviary", opened = true, detail = "", real } = {}) => ({
  page_key: hex(n + 1),
  url: `/api/samples/${hex(n + 1).slice(0, 8)}/`,
  title,
  claim_session: session ?? `s-${n}`,
  session_name: name,
  session_cwd: `/home/me/code/${repo}.${(session ?? `w${n}`).slice(0, 8)}`,
  turn: null,
  agent,
  opened,
  activity: { presence: "here", state, reason: null, intervention: null, detail, step, counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 }, ts: ago(at), next_transition_at: null },
  questions: asks.map((title, i) => ({ id: `w:${n}-${i}-${title.length}`, kind: "widget", title, target: null, thread: null, offer: { reading: "listed", choices: ["Yes", "No", "Ask me later"].map((name, c) => ({ id: `c${c}`, name, recommended: c === 0 })) } })),
  threads: { open: unread, unread },
  unread_threads: Array.from({ length: unread }, (_, t) => ({ id: `t${n}-${t}`, title: `News ${t + 1} on ${title}`, last_unread: `m${n}-${t}` })),
  ...(real && { real }),
});
const working = (detail) => ({ state: "running", step: { kind: "working", since: ago(2) }, detail });

/** The day as it stands at the start. */
export const day = (ports) => [
  row(0, "Ship the importer release", { session: "importer", name: "Importer release", real: ports.release }),
  row(1, "Importer schema", { session: "importer", name: "Importer release", ...working("Reading the schema") }),
  row(2, "Nest box camera", { real: ports.camera }),
  row(3, "Feeder survey notes", { real: ports.notes }),
  row(4, "Fit the squirrel baffles", { asks: ["Which bracket for the thick poles?"] }),
  row(5, "Count the winter visitors", { asks: ["Count by hour or by day?"], repo: "census" }),
  row(6, "Reword the field guide", { unread: 2 }),
  row(7, "Seed order for spring", { unread: 1, repo: "stores" }),
  row(8, "Docs sweep", { ...working("Rewording the install page"), agent: "Codex" }),
  row(9, "Migrate the photo store", { ...working("Copying last year's photos"), repo: "photos" }),
  row(10, "Photo store: index", { session: "s-9", ...working("Building the index"), repo: "photos" }),
  row(11, "Flaky bench test", { ...working("Running it 40 times") }),
  row(12, "Thumbnail cache", { ...working("Measuring"), repo: "photos" }),
  row(13, "Members' newsletter", { ...working("Drafting"), repo: "stores" }),
  row(14, "Ring numbers import", { ...working("Checking"), repo: "census" }),
  row(15, "Gate code rotation", { ...working("Waiting on tests"), repo: "ops" }),
  row(16, "Number the nest boxes"),
  row(17, "Tidy the README"),
  row(18, "Old weather data", { repo: "census" }),
  row(19, "Heron webcam", { repo: "photos" }),
  row(20, "Pond depth chart", { repo: "census" }),
  row(21, "Path lights", { repo: "ops" }),
  row(22, "Volunteer rota", { repo: "stores" }),
];
const GOALS = [
  { id: "survey", title: "Publish the winter survey", says: "The importer reads the new files, and the notes are written." },
  { id: "baffles", title: "Keep squirrels off the feeders", says: "Eleven of 14 poles have their baffles." },
  { id: "guide", title: "Keep the field guide current", says: "The winter pages are reworded." },
  { id: "photos", title: "Move the photos to the new store", says: "Last year's are being copied." },
];
const GOAL_OF = { importer: "survey", "s-2": "photos", "s-3": "survey", "s-4": "baffles", "s-5": "survey", "s-6": "guide", "s-7": "baffles", "s-8": "guide", "s-9": "photos", "s-11": "guide", "s-12": "photos", "s-13": "guide", "s-14": "survey", "s-15": "photos", "s-16": "survey", "s-17": "guide" };
/** The agent's order: `front` first, and the rest as they stand. */
export const orderOf = (pages, { front = [], finished = ["s-16", "s-17"], goals = GOALS } = {}) => {
  const sessions = [...new Set([...front, ...pages.map((p) => p.claim_session)])];
  return {
    goals,
    order: sessions.flatMap((session) => {
      const own = pages.filter((p) => p.claim_session === session);
      if (!own.length) return [];
      return [{ session, title: own[0].session_name ?? own[0].title, why: `Why ${own[0].title.toLowerCase()} is here`, ...(GOAL_OF[session] && { goal: GOAL_OF[session] }), ...(finished.includes(session) && { finished: { turn: null } }), waiting: { questions: own.flatMap((p) => p.questions.map((q) => `${p.page_key}:${q.id}`)), unread: own.flatMap((p) => p.unread_threads.map((t) => `${p.page_key}:${t.last_unread}`)) } }];
    }),
  };
};
export const running = (names) => ({
  agent: null,
  sessions: [
    { harness: "claude-code", session: "importer", name: "Importer release", cwd: "/home/me/code/aviary.importer", changes: [{ path: "/home/me/code/aviary.importer", repository: "aviary", branch: "importer/names", added: 677, removed: 283, landed: false }] },
    ...names.map((name, i) => ({ harness: i % 3 ? "claude-code" : "codex", session: `loose-${name.replace(/\W/g, "")}`, name, cwd: "/home/me/code/aviary", changes: [] })),
  ],
  models: { "claude-code": [{ id: "opus", name: "Opus" }, { id: "haiku", name: "Haiku" }], codex: [{ id: "astra", name: "Astra" }], antigravity: [{ id: "neon", name: "Neon" }] },
});
export const LOOSE = ["restart-nudge-sessions", "Squirrel-proof the poles", "Sort the ladders", "Bird bath heater"];

const lines = (n, of) => Array.from({ length: n }, (_, i) => `<p id="p${i}">${of} ${i + 1}. The camera wakes on movement and keeps ten seconds before it, which fills a card in nine days at the oak and in four at the barn.</p>`).join("\n");
const options = (id, ask, ...names) => `<lf-group id="${id}-g"><h2 id="${id}-h">${ask}</h2><lf-options id="${id}">${names.map((name, i) => `<lf-option id="${id}-${i}" label="${name}"><strong>${name}</strong></lf-option>`).join("")}</lf-options></lf-group>`;
const PAGE = {
  release: (words = "The count takes two hours.") => `<h1 id="t">Ship the importer release</h1><p id="lede">${words}</p>${options("ship", "Ship it today, with the slow count?", "Ship it and mend the count", "Hold it until the count is quick", "Ship it without the count")}${lines(30, "Release note")}`,
  camera: (words = "Two boxes have a camera's view.") => `<h1 id="t">Nest box camera</h1><p id="lede">${words}</p>${options("box", "Which box should it watch first?", "The oak by the gate", "The barn")}${lines(6, "Camera")}`,
  notes: (words = "The survey ran for six weeks.") => `<h1 id="t">Feeder survey notes</h1><p id="lede">${words}</p>${lines(30, "Note")}`,
};
const html = (body) => `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>Page</title></head><body><main>${body}</main></body></html>`;
const FLEET = (words = "Fleet") => `<!doctype html>
<html lang="en" class="fleet-page"><head><meta charset="utf-8" /><title>${words}</title>
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>main.layout-workspace { --lf-full-height: 1; display: flex; flex-direction: column; block-size: 100dvh; padding: 0; overflow: hidden; }</style></head>
<body><main class="layout-workspace"><lf-fleet id="fleet" source="fleet-order" answers="fleet-answers" sessions="fleet-sessions"><lf-icon id="fleet-icon"></lf-icon></lf-fleet></main></body></html>`;

export async function startRig() {
  const { startServer } = await import("../../tests/e2e/harness/serve.ts");
  const session = createIsolatedSession();
  const { env } = session;
  const dir = (name) => `${session.dir}/${name}`;
  const leaf = async (...args) => (await exec(LEAF, args, { env, maxBuffer: 1e8 })).stdout;
  const agentLeaf = leaf;
  const servers = {};
  for (const name of ["fleet", "release", "camera", "notes"]) {
    mkdirSync(dir(name), { recursive: true });
    await leaf("page", "init", ...(name === "fleet" ? ["--package", "ui", "--package", "fleet"] : []), dir(name));
    writeFileSync(`${dir(name)}/index.html`, name === "fleet" ? FLEET() : html(PAGE[name]()));
    await leaf("page", "publish", dir(name), "--text", "first");
  }
  await Promise.all(["release", "camera", "notes", "fleet"].map(async (name) => (servers[name] = await startServer(dir(name), env, "persistent"))));
  // Fleet's agent, which waits on its page, and waits again once it has heard.
  let waiting = null;
  const wait = () => {
    let heard = "";
    waiting = spawn(LEAF, ["wait", dir("fleet")], { env, stdio: ["ignore", "pipe", "ignore"] });
    waiting.stdout.on("data", (d) => (heard += d));
    waiting.once("close", async () => {
      if (!waiting) return;
      const { id, ack } = (() => { try { return JSON.parse(heard); } catch { return {}; } })();
      if (id && ack === "required") await leaf("delivery", "ack", id).catch(() => {});
      setTimeout(() => waiting && wait(), 1500);
    });
  };
  const ports = Object.fromEntries(["release", "camera", "notes"].map((n) => [n, new URL(servers[n].baseUrl).port]));
  const url = servers.fleet.baseUrl;
  const post = async (event, to = url) => {
    const at = new URL("/api/event", to);
    at.searchParams.set("t", new URL(to).searchParams.get("t"));
    const r = await fetch(at, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(event.kind === "resolve" ? event : { revision: 1, ...event }) });
    const body = await r.json();
    if (!body.ok) throw new Error(`post: ${JSON.stringify(body)}`);
    return body.event;
  };
  const held = new Map();
  /** Writes a source, where that changes it. */
  const data = async (source, value) => {
    const text = JSON.stringify(value);
    if (held.get(source) === text) return;
    held.set(source, text);
    await leaf("data", "set", dir("fleet"), source, "--text", text);
  };
  const reply = (to, text, ...more) => agentLeaf("thread", "reply", dir("fleet"), to, "--text", text, ...more);
  const pages = day(ports);
  await data("fleet-order", orderOf(pages));
  await data("fleet-sessions", running(LOOSE));
  // The chat: two that wait on the user, one at work, one settled.
  const ask = async (text) => (await post({ kind: "comment", attempt: newAttempt(), text })).id;
  const threads = {};
  threads.seed = await ask("how much seed is left?");
  await reply(threads.seed, "Two bags, enough for a fortnight.", "--done");
  await post({ kind: "resolve", attempt: newAttempt(), thread: threads.seed });
  threads.slow = await ask("why is the count so slow?");
  await reply(threads.slow, "It counts every photo twice. ".repeat(12), "--done");
  await post({ kind: "reply", attempt: newAttempt(), parent: threads.slow, text: "still slow. what's the rest of it?" });
  await reply(threads.slow, "Opening each photo to find its date. ".repeat(8), "--task", "Read each photo's date", "--running", "timing it on last night's photos");
  threads.merged = await ask("did anything get merged without a review?");
  await reply(threads.merged, "One was: the new column names. Shall I ask the schema review?", "--question");
  threads.bracket = await ask("which bracket fits the thick poles?");
  await reply(threads.bracket, "The 60 mm one. Shall I order three?", "--question");
  await leaf("page", "claim", dir("fleet"));
  wait();
  const events = (name = "fleet") => readFileSync(`${dir(name)}/events.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  return {
    url, ports, pages, threads, servers, leaf, post, reply, data, dir, events,
    revise: (name, words) => writeFileSync(`${dir(name)}/index.html`, name === "fleet" ? FLEET(words) : html(PAGE[name](words))),
    async open(context, { summary = false } = {}) {
      const page = await context.newPage();
      page.on("pageerror", (e) => (page.faults ??= []).push(String(e)));
      await page.addInitScript(stream);
      await page.route("**/api/samples/**", (route) => route.fulfill({ body: '<!doctype html><meta charset="utf-8"><style>body{font:16px sans-serif;margin:2rem}</style><p>A page of no consequence.<p><textarea></textarea>', contentType: "text/html" }));
      const at = new URL(url);
      if (summary) at.searchParams.set("page", "summary");
      await page.goto(at.href);
      await page.waitForFunction(() => window.rig && document.querySelector("lf-fleet .lf-fleet-rail"));
      await page.evaluate((pages) => window.rig.list(pages), pages);
      await page.waitForFunction(() => document.querySelectorAll("lf-fleet .lf-fleet-row").length > 8);
      await page.waitForTimeout(700);
      return page;
    },
    async quit() {
      const last = waiting;
      waiting = null;
      last?.kill();
    },
    async stop() {
      const last = waiting;
      waiting = null;
      last?.kill();
      for (const s of Object.values(servers)) await s.stop();
      session.cleanup();
    },
  };
}
