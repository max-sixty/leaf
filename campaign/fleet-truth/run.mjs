/** node run.mjs [--at-once N] NAME...: live these lives (a name ending in `*` takes all it
 *  begins) against one Fleet. Everything lands in $LAB; `judge.mjs` reads it. */
import fs from "node:fs";
import {
  LAB,
  Lab,
  Session,
  endOf,
  leaf,
  listingOf,
  note,
  now,
  registry,
  script,
  sh,
  sleep,
  truth,
  until,
} from "./lab.mjs";
import { lives } from "./lives.mjs";

const argv = process.argv.slice(2);
const atOnce = argv[0] === "--at-once" ? Number(argv.splice(0, 2)[1]) : 8;
const asked = argv.map((a) => new RegExp(`^${a.replaceAll("*", ".*")}$`));
const names = Object.keys(lives).filter((n) => asked.some((a) => a.test(n)));
const lab = await new Lab([
  "fleet-agent",
  ...names,
  ...names.map((n) => `${n}-b`),
]).open();
const meeting = {};

class Life {
  sessions = [];
  steps = 0;
  constructor(name) {
    this.name = name;
  }
  lab = lab;
  script(parts) {
    script(this.name, parts);
  }
  async session({ suffix, id, resume = false, real = false } = {}) {
    const s = new Session(this.name, {
      ...(id ? { id } : {}),
      real,
      ...(suffix ? { cwd: `${LAB}/w/${this.name}-${suffix}` } : {}),
    });
    this.sessions.push(s);
    await s.start({ resume });
    s.startedAt = s.record?.startedAt ?? now();
    return s;
  }
  async is(label, says, { at = now(), proof, short, hold: long } = {}) {
    let shown = null;
    if (proof instanceof RegExp) {
      shown = proof.exec(await this.sessions[0].pane())?.[0] ?? null;
    } else if (proof) shown = proof();
    truth(this.name, label, null, says, {
      at,
      proof: proof ? { asked: String(proof), got: shown } : null,
    });
    const hold = (long ?? short ?? 61) * 1000 - (now() - at);
    if (hold > 0) await sleep(hold);
    const shot = `${this.name}-${++this.steps}`;
    await lab.desk
      .screenshot({
        path: `${LAB}/shots/${shot}.png`,
        clip: { x: 0, y: 0, width: 276, height: 2600 },
      })
      .catch(() => {});
    if (!short) await lab.reloaded();
    note(this.name, "held", { label, shot });
  }
  async pressInSummary(question, choice) {
    while (Life.pressing) await sleep(100);
    Life.pressing = true;
    try {
      return await this.pressing(question, choice);
    } finally {
      Life.pressing = false;
    }
  }
  async pressing(question, choice) {
    const at = lab.person
      .locator(".lf-fleet-asks")
      .filter({ hasText: question })
      .last();
    await at
      .getByText(choice, { exact: true })
      .first()
      .click({ timeout: 8000 });
    const t = now();
    await lab.person.mouse.move(1100, 2300);
    return t;
  }
  async onPage(dir, act) {
    const tab = await (await lab.browser.newContext()).newPage();
    await tab.goto(listingOf(dir).url);
    await sleep(2500);
    try {
      return await act(tab);
    } finally {
      await sleep(1200);
      await tab.context().close();
    }
  }
  pressOnPage(dir, choice) {
    return this.onPage(dir, async (tab) => {
      await tab
        .getByText(choice, { exact: true })
        .first()
        .click({ timeout: 8000 });
      return now();
    });
  }
  async newSession(prompt) {
    while (Life.composing) await sleep(200);
    Life.composing = true;
    try {
      const p = lab.person;
      await p
        .getByRole("button", { name: "New session" })
        .click({ timeout: 8000 });
      const dialog = p.getByRole("dialog", { name: "New session" });
      await sleep(500);
      await p.keyboard.type(prompt);
      await sleep(300);
      await p.keyboard.press("Enter");
      const t = now();
      await sleep(800);
      await p.mouse.move(1100, 2300);
      void dialog;
      return t;
    } finally {
      Life.composing = false;
    }
  }
  boxed() {
    return registry().find(
      (r) => r.kind === "bg" && r.name?.includes(this.name),
    );
  }
  get asks() {
    return fs
      .readFileSync(`${LAB}/model.jsonl`, "utf8")
      .split("\n")
      .filter((l) => l.includes(`"life":"${this.name}"`))
      .map((l) => JSON.parse(l));
  }
  /** The step and part the stand-in was last asked for. */
  modelAt() {
    return this.asks.at(-1)?.done ?? -1;
  }
  modelPart() {
    return this.asks.at(-1)?.part;
  }
  modelReached(n) {
    return until(
      () =>
        fs
          .readFileSync(`${LAB}/model.jsonl`, "utf8")
          .split("\n")
          .some(
            (l) =>
              l.includes(`"life":"${this.name}"`) && JSON.parse(l).done >= n,
          ),
      "the model got there",
      90e3,
    );
  }
  note(what, more) {
    note(this.name, what, more);
  }
  async together(key, n, timeout = 180e3) {
    meeting[key] = (meeting[key] ?? 0) + 1;
    await until(
      () => meeting[key] >= Math.min(n, names.length),
      "all there",
      timeout,
      30,
    );
  }
  /** Stop every process of the lab, as a closed lid does, for so many seconds. */
  sleepMachine(seconds) {
    return (Life.asleep ??= (async () => {
      await sleep(4000);
      const own = lab.pids();
      for (const pid of own)
        try {
          process.kill(pid, "SIGSTOP");
        } catch {}
      note(this.name, "machine asleep", { stopped: own.length });
      await sleep(seconds * 1000);
      for (const pid of own.reverse())
        try {
          process.kill(pid, "SIGCONT");
        } catch {}
      note(this.name, "machine awake");
      await sleep(1000);
    })());
  }
  async order(place) {
    while (Life.ordering) await sleep(200);
    Life.ordering = true;
    try {
      const rows = await sh([
        "leaf",
        "package",
        "run",
        "fleet",
        "order.ts",
        "rows",
        lab.fleetDir,
      ]);
      fs.writeFileSync(`${LAB}/order-rows.txt`, rows);
      const lines = rows.split("\n");
      // Every order is whole, so each life's place goes into all that follow.
      Life.places = { ...Life.places, [this.name]: place };
      const order = Object.entries(Life.places).flatMap(([name, its]) => {
        const at = lines.findIndex((l) => l.includes(`"${name} p1"`));
        const row = Number(
          lines
            .slice(0, at + 1)
            .reverse()
            .map((l) => /^\W*(\d+)[\].:)\s]/.exec(l)?.[1])
            .find(Boolean),
        );
        return at < 0 ? [] : [{ row, ...its }];
      });
      await sh(
        ["leaf", "package", "run", "fleet", "order.ts", "set", lab.fleetDir],
        { input: JSON.stringify({ goals: [], order }) },
      );
    } finally {
      Life.ordering = false;
    }
  }
}

const queue = [...names];
await Promise.all(
  Array.from({ length: Math.min(atOnce, names.length) }, async (_, i) => {
    await sleep(i * 700);
    for (let name; (name = queue.shift());) {
      const L = new Life(name);
      note(name, "begin");
      try {
        await lives[name](L);
        note(name, "lived");
        console.log("lived", name);
      } catch (e) {
        note(name, "broke", { error: String(e.message).slice(0, 400) });
        console.log("BROKE", name, e.message.slice(0, 300));
        for (const s of L.sessions)
          fs.writeFileSync(`${LAB}/shots/${name}.pane.txt`, await s.pane());
      }
      endOf(name);
      const boxed = L.boxed();
      if (boxed)
        await sh(
          [
            process.env.REAL_CLAUDE ?? "/opt/node22/bin/claude",
            "rm",
            boxed.jobId,
          ],
          { ok: true },
        );
      for (const s of L.sessions) await s.stop();
      for (const d of fs.existsSync(`${LAB}/w/${name}`)
        ? fs.readdirSync(`${LAB}/w/${name}`)
        : [])
        if (/^p\d$/.test(d))
          await leaf("server", "stop", `${LAB}/w/${name}/${d}`).catch(() => {});
    }
  }),
);
await lab.fleet.stop();
await lab.close();
process.exit(0);
