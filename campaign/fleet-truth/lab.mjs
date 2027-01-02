/** The lab: one machine's worth of state in a folder of its own, a Fleet serving it, real
 *  `claude` processes in tmux, and an observer that writes down all a Fleet tab says each
 *  time it changes. Lives (`lives.mjs`) act on it; `judge.mjs` compares. */
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { promisify } from "node:util";

const require = createRequire(import.meta.url);
const run = promisify(execFile);
const HERE = import.meta.dirname;
export const LAB = process.env.LAB ?? "/root/ft/lab";
export const TREE = process.env.LEAF_TREE ?? "/root/ft/leaf";
const PORT = Number(process.env.MODEL_PORT ?? 8801);
const TMUX = process.env.LAB_TMUX ?? "ftlab";
const REAL_CLAUDE = process.env.REAL_CLAUDE ?? "/opt/node22/bin/claude";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const now = () => Date.now();
const append = (file, o) =>
  fs.appendFileSync(`${LAB}/${file}`, JSON.stringify(o) + "\n");
export const note = (life, what, more = {}) =>
  append("notes.jsonl", { t: now(), life, what, ...more });

/** `real` leaves out the stand-in, so the session talks to the model itself. */
export const envOf = (real = false) => ({
  HOME: `${LAB}/home`,
  CLAUDE_CONFIG_DIR: `${LAB}/claude`,
  XDG_STATE_HOME: `${LAB}/state`,
  PATH: `${HERE}/bin:${TREE}/bin:${process.env.PATH}`,
  TERM: "tmux-256color",
  LANG: "C.UTF-8",
  REAL_CLAUDE,
  LEAF_TREE: TREE,
  CLAUDE_CODE_MAX_RETRIES: "1",
  DISABLE_AUTOUPDATER: "1",
  ...(real
    ? Object.fromEntries(
        Object.entries(process.env).filter(([k]) =>
          /^(HTTPS?_PROXY|NO_PROXY|https?_proxy|no_proxy|SSL_CERT_FILE|NODE_EXTRA_CA_CERTS)$/.test(
            k,
          ),
        ),
      )
    : {
        ANTHROPIC_BASE_URL: `http://127.0.0.1:${PORT}`,
        ANTHROPIC_API_KEY: "lab",
      }),
});

/** Run a command as the person at a terminal of the lab's machine. */
export async function sh(
  argv,
  { cwd = `${LAB}/home`, input, ok = false } = {},
) {
  const p = run(argv[0], argv.slice(1), { cwd, env: envOf(), maxBuffer: 64e6 });
  if (input !== undefined) p.child.stdin.end(input);
  try {
    return (await p).stdout.trim();
  } catch (e) {
    if (ok) return null;
    throw new Error(
      `${argv.join(" ").slice(0, 200)}: ${e.stderr || e.stdout || e.message}`,
    );
  }
}
export const leaf = (...args) => sh(["leaf", ...args]);
const tmux = (...args) =>
  run("tmux", ["-L", TMUX, ...args]).then((r) => r.stdout);

// Scripts for the stand-in model. Written whole each time: one runner at a time.
const scripts = {};
export function script(life, parts) {
  scripts[life] = { ...scripts[life], ...parts };
  fs.writeFileSync(`${LAB}/scripts.json.new`, JSON.stringify(scripts));
  fs.renameSync(`${LAB}/scripts.json.new`, `${LAB}/scripts.json`);
}

export const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return !/^State:\s+Z/m.test(fs.readFileSync(`/proc/${pid}/status`, "utf8"));
  } catch {
    return false;
  }
};
export const registry = () =>
  fs
    .readdirSync(`${LAB}/claude/sessions`)
    .filter((f) => f.endsWith(".json"))
    .flatMap((f) => {
      try {
        return [
          JSON.parse(fs.readFileSync(`${LAB}/claude/sessions/${f}`, "utf8")),
        ];
      } catch {
        return [];
      }
    });

export async function until(test, what, timeout = 60_000, every = 100) {
  for (const end = now() + timeout; ;) {
    const got = await test();
    if (got) return got;
    if (now() > end) throw new Error(`never: ${what}`);
    await sleep(every);
  }
}

/** A `claude` in a terminal of its own. */
export class Session {
  constructor(
    name,
    { cwd = `${LAB}/w/${name}`, id = randomUUID(), real = false } = {},
  ) {
    Object.assign(this, {
      name,
      cwd,
      id,
      real,
      win: `${name}-${id.slice(0, 4)}-${randomUUID().slice(0, 3)}`,
    });
  }
  async start({ resume = false, args = [] } = {}) {
    fs.mkdirSync(this.cwd, { recursive: true });
    const env = Object.entries(envOf(this.real)).map(([k, v]) => `${k}=${v}`);
    await tmux(
      "new-session",
      "-d",
      "-s",
      this.win,
      "-x",
      "150",
      "-y",
      "50",
      "-c",
      this.cwd,
      "env",
      "-i",
      ...env,
      REAL_CLAUDE,
      "--model",
      "haiku",
      "--plugin-dir",
      TREE,
      ...(resume ? ["--resume", this.id] : ["--session-id", this.id]),
      ...args,
    );
    await tmux("set-option", "-t", this.win, "remain-on-exit", "on").catch(
      () => {},
    );
    this.pid = Number(
      await tmux("display-message", "-p", "-t", this.win, "#{pane_pid}"),
    );
    await until(
      async () =>
        registry().some((r) => r.pid === this.pid) &&
        /❯/.test(await this.pane()),
      `${this.name} ready`,
      90_000,
    );
    await sleep(700);
    return this;
  }
  pane() {
    return tmux("capture-pane", "-p", "-t", this.win).catch(() => "");
  }
  async type(text) {
    await tmux("send-keys", "-t", this.win, "-l", text);
    await sleep(400);
    await this.key("Enter");
  }
  key(...keys) {
    return tmux("send-keys", "-t", this.win, ...keys);
  }
  async play(part) {
    const t = now();
    await this.type(`run ${this.name}#${part}`);
    return t;
  }
  get record() {
    return registry().find((r) => r.pid === this.pid);
  }
  /** Wait for a turn the model ended, by the model's own log, not the registry. */
  async shows(re, timeout) {
    await until(
      async () => re.test(await this.pane()),
      `${this.name} shows ${re}`,
      timeout,
    );
    return now();
  }
  kill(signal = "SIGKILL") {
    process.kill(this.pid, signal);
    return now();
  }
  closeTerminal() {
    const t = now();
    return tmux("kill-session", "-t", this.win).then(() => t);
  }
  async stop() {
    if (this.pid && alive(this.pid)) {
      try {
        process.kill(this.pid, "SIGCONT");
        process.kill(this.pid, "SIGKILL");
      } catch {}
    }
    await tmux("kill-session", "-t", this.win).catch(() => {});
  }
  page(n = 1) {
    return `${this.cwd}/p${n}`;
  }
}

/** Truth, written down before Fleet is read. `who` finds the row: {title} a page's title,
 *  or {cwd} for a session with no page. `says` is what each claim should be. */
export function truth(
  life,
  label,
  who,
  says,
  { at = now(), proof = null, until: to = null } = {},
) {
  const row = { life, label, who, says, t: at, written: now(), proof };
  append("truth.jsonl", row);
  return row;
}
export const endOf = (life) =>
  append("truth.jsonl", { life, label: "end", t: now(), end: true });

/* ---- what a Fleet tab says ---- */
/* eslint-disable no-undef */
const readFleet = () => {
  const words = (el) => el?.textContent.replace(/\s+/g, " ").trim() ?? null;
  const out = {
    title: document.title,
    total: words(document.querySelector(".lf-fleet-total")),
    bands: [],
  };
  const sum = document.querySelector(".lf-fleet-summary-count");
  out.summary = sum ? words(sum) : null;
  out.ribbon = [
    words(document.querySelector(".lf-fleet-ribbon-name")),
    words(document.querySelector(".lf-fleet-ribbon .lf-badge-count")),
  ];
  for (const band of document.querySelectorAll(
    ".lf-rows-head:has(.lf-fleet-band-label), .lf-fleet-row-shell:not(.lf-fleet-summary-row)",
  )) {
    if (band.matches(".lf-rows-head")) {
      out.bands.push({
        label: words(band.querySelector(".lf-fleet-band-label")),
        count: words(band.querySelector(".lf-fleet-band-count")),
        rows: [],
      });
      continue;
    }
    if (!out.bands.length)
      out.bands.push({ label: "?", count: null, rows: [] });
    const row = band;
    const q = (s) => row.querySelector(s);
    const press = q(".lf-fleet-row") ?? row;
    const r = {
      key: row.dataset.lfGlide,
      place:
        row.dataset.lfFleetRow ??
        (row.matches(".lf-fleet-unpaged") ? "unpaged" : "one"),
      title: words(press.querySelector(".lf-fleet-row-title")),
      mark: press.querySelector(".lf-fleet-mark")?.dataset.lfMarkKind ?? null,
      sub:
        words(press.querySelector(".lf-fleet-sub-text"))?.replace(
          / (\d+\s?\w+( ago)?|now|just now)$/,
          " …",
        ) ?? null,
      unread: Number(
        /\d+/.exec(
          press.querySelector(".lf-fleet-unread")?.getAttribute("aria-label") ??
            "",
        )?.[0] ?? 0,
      ),
      questions: Number(
        words(
          press.querySelector(
            '.lf-fleet-count[data-lf-count-kind="questions"]',
          ),
        ) ?? 0,
      ),
      window: !!press.querySelector(
        '.lf-fleet-count[data-lf-count-kind="awaiting_user"]',
      ),
    };
    out.bands.at(-1).rows.push(r);
  }
  out.asks = [
    ...document.querySelectorAll(
      ".lf-fleet-asks [data-lf-glide], .lf-fleet-goal [data-lf-glide]",
    ),
  ].map((e) => words(e)?.slice(0, 80));
  return out;
};
/* eslint-enable no-undef */

/** Open every folded band by script, which moves neither pointer nor focus. */
export const openFoldedBands = async (page) => {
  for (let i = 0; i < 6; i++) {
    const more = await page
      .evaluate(() => {
        const shut = document.querySelector(
          '.lf-fleet-band-toggle[aria-expanded="false"]',
        );
        shut?.click();
        return !!shut;
      })
      .catch(() => false);
    if (!more) return;
    await sleep(100);
  }
};

export class Lab {
  async open({ fleetSession = true } = {}) {
    fs.mkdirSync(`${LAB}/home`, { recursive: true });
    for (const d of ["claude/sessions", "state", "w", "shots"])
      fs.mkdirSync(`${LAB}/${d}`, { recursive: true });
    if (!fs.existsSync(`${LAB}/scripts.json`))
      fs.writeFileSync(`${LAB}/scripts.json`, "{}");
    fs.writeFileSync(
      `${LAB}/claude/settings.json`,
      JSON.stringify({
        permissions: {
          defaultMode: "default",
          allow: ["Bash", "Agent", "Skill", "Read", "Monitor"],
          ask: ["Bash(curl *)"],
        },
      }),
    );
    const conf = `${LAB}/claude/.claude.json`;
    const kept = fs.existsSync(conf)
      ? JSON.parse(fs.readFileSync(conf, "utf8"))
      : {};
    const trust = { hasTrustDialogAccepted: true };
    const projects = Object.fromEntries(
      [`${LAB}/home`, ...this.names.map((n) => `${LAB}/w/${n}`)].map((d) => {
        fs.mkdirSync(d, { recursive: true });
        return [d, trust];
      }),
    );
    fs.writeFileSync(
      conf,
      JSON.stringify({
        ...kept,
        hasCompletedOnboarding: true,
        theme: "dark",
        customApiKeyResponses: { approved: ["lab"], rejected: [] },
        projects: { ...kept.projects, ...projects },
      }),
    );
    process.on("exit", () => {
      this.model?.kill();
    });
    this.model = spawn("node", [`${HERE}/model.mjs`, String(PORT), LAB], {
      stdio: "ignore",
    });
    this.fleetDir = `${LAB}/fleet`;
    if (fleetSession) {
      if (!fs.existsSync(`${this.fleetDir}/index.html`)) {
        // `start.ts` writes the page and starts an agent; the stand-in can't read its
        // prompt, so a scripted session takes the page up as that agent would.
        const out = await sh(
          [
            "leaf",
            "package",
            "run",
            "fleet",
            "start.ts",
            "--page",
            this.fleetDir,
          ],
          { ok: true },
        );
        fs.writeFileSync(`${LAB}/fleet-start.json`, out ?? "");
      } else
        await sh([
          "leaf",
          "server",
          "start",
          "--lifetime",
          "persistent",
          this.fleetDir,
        ]);
      this.fleet = new Session("fleet-agent");
      script("fleet-agent", {
        1: [
          { bash: `leaf page claim ${this.fleetDir}` },
          { bash: `mkpage "$PWD/p1" 'lab desk'` },
          {
            bash: `leaf package run fleet sessions.ts watch ${this.fleetDir}`,
            background: true,
          },
          { say: "Fleet is mine." },
        ],
        2: [
          { bash: `leaf server start --lifetime persistent ${this.fleetDir}` },
          { say: "Serving it again." },
        ],
        wake: [{ say: "Seen." }],
      });
      await this.fleet.start();
      await this.fleet.play(1);
      await this.fleet.shows(/Fleet is mine/);
    }
    this.url = JSON.parse(
      await sh([
        "leaf",
        "server",
        "start",
        "--lifetime",
        "persistent",
        this.fleetDir,
      ]),
    ).url;
    const { chromium } = require("playwright");
    this.browser = await chromium.launch();
    this.desk = await this.tab("desk");
    this.phone = await this.tab("phone", {
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    this.person = await this.tab("person");
    this.opener = setInterval(() => openFoldedBands(this.desk), 3000);
    return this;
  }
  constructor(names) {
    this.names = names;
  }
  async tab(name, options = { viewport: { width: 1400, height: 2600 } }) {
    const context = await this.browser.newContext(options);
    const page = await context.newPage();
    await page.exposeBinding("said", (_, json) =>
      append("rail.jsonl", { t: now(), tab: name, ...JSON.parse(json) }),
    );
    await page.addInitScript(
      `window.top === window && (() => { const read = ${readFleet}; let last = ""; setInterval(() => { const json = JSON.stringify(read()); if (json !== last) { last = json; window.said(json); } }, 150); })()`,
    );
    await page.goto(this.url);
    await page
      .locator(".lf-rows-head")
      .first()
      .waitFor({ state: "attached", timeout: 30_000 });
    await sleep(800);
    if (name === "person") {
      await openFoldedBands(page);
      await page.locator(".lf-fleet-summary-row .lf-fleet-row").first().click();
      await page.mouse.move(1100, 2300);
    } else if (name !== "phone") await this.rest(page);
    return page;
  }
  /** Open every band and read a page of the lab's own, with the pointer over it: rows hold
   *  their places while the pointer or focus is in the rail or on the Summary. */
  async rest(page) {
    await openFoldedBands(page);
    await page
      .getByText("lab desk", { exact: true })
      .first()
      .click({ timeout: 5000 })
      .catch(() => note("lab", "no press on lab desk"));
    await page.mouse.move(900, 300);
    await page.mouse.move(920, 320);
  }
  /** What a tab loaded now says, one load shared by those who ask together. */
  reloaded() {
    return (this.reloading ??= (async () => {
      this.fresh ??= await this.tab("fresh");
      await this.fresh.reload();
      await this.fresh
        .locator(".lf-rows-head")
        .first()
        .waitFor({ timeout: 30_000 });
      await sleep(1500);
      await this.rest(this.fresh);
      await sleep(300);
      const said = await this.fresh.evaluate(readFleet);
      append("rail.jsonl", { t: now(), tab: "reload", ...said });
      return said;
    })()
      .catch((e) =>
        note("lab", "no reload", { error: String(e).slice(0, 200) }),
      )
      .finally(() => {
        this.reloading = null;
      }));
  }
  async shot(name, tab = this.desk) {
    await tab.screenshot({ path: `${LAB}/shots/${name}.png` });
  }
  async close() {
    clearInterval(this.opener);
    this.model?.kill();
    await this.browser?.close();
    // Whatever else was started in this lab, such as Claude Code's daemon and page servers.
    for (const pid of this.pids())
      try {
        process.kill(pid, "SIGKILL");
      } catch {}
  }
  /** Have Fleet's own session serve it again, and wait until it answers. */
  async serveAgain() {
    await this.fleet.play(2);
    await until(
      () =>
        fetch(this.url).then(
          (r) => r.ok,
          () => false,
        ),
      "Fleet served again",
      60e3,
    );
  }
  /** Every process of this lab, its tmux first, known by the state home it runs with. */
  pids() {
    const read = (pid, file) => {
      try {
        return fs.readFileSync(`/proc/${pid}/${file}`, "utf8");
      } catch {
        return "";
      }
    };
    const all = fs.readdirSync("/proc").filter((d) => /^\d+$/.test(d));
    return [
      ...all.filter((pid) =>
        read(pid, "cmdline").startsWith(`tmux\0-L\0${TMUX}\0`),
      ),
      ...all.filter((pid) =>
        read(pid, "environ").includes(`XDG_STATE_HOME=${LAB}/state\0`),
      ),
    ].map(Number);
  }
}

/* ---- the person ---- */
export const listingOf = (dir) => {
  for (const f of fs.readdirSync(`${LAB}/state/leaf/page-listings`)) {
    try {
      const o = JSON.parse(
        fs.readFileSync(`${LAB}/state/leaf/page-listings/${f}`, "utf8"),
      );
      if (o.page === dir) return o;
    } catch {}
  }
  return null;
};
/** Send what a page's browser sends for an act of the person's. */
export async function post(dir, event) {
  const at = new URL("api/event", listingOf(dir).url);
  at.searchParams.set("t", new URL(listingOf(dir).url).searchParams.get("t"));
  const res = await fetch(at, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(event),
  });
  const body = await res.json();
  if (!res.ok || !body.ok)
    throw new Error(
      `post ${event.kind}: ${JSON.stringify(body).slice(0, 300)}`,
    );
  return body.event;
}
export const choose = (dir, value = "pick-alpha", revision = 1) =>
  post(dir, {
    kind: "action",
    revision,
    widget: "pick",
    verb: "choose",
    detail: { value: [value] },
  }).then(() => now());
export const events = async (dir) =>
  (await leaf("page", "events", dir))
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
