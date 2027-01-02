// Uses the controls and marks of the pages people read and explore with, and records
// what each frame shows while they do (README-explore.md's "Reading pages").
//
//   <leaf>/bin/leaf _bun  → bun
//   LEAF=<checkout> bun campaign/recorder/recorder-explore.mjs OUT --browser=firefox
//     --route=mouse|keys|touch [--per=2] [--only=REGEX] [--acts=hold,off,twice,drag,agent,then] PAGE…
//
// It serves each page from the checkout with the test harness, so it is also the page's
// agent: a reply, or a revision of a sentence near the page's top, lands while the
// button is down. One process takes its pages in turn; run several for several pages.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { install } from "./in-page-explore.mjs";
import { judge } from "./judge-explore.mjs";

const LEAF = process.env.LEAF ?? process.cwd();
const args = process.argv.slice(2);
const opt = (n, d) => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d;
const [OUT, ...PAGES] = args.filter((a) => !a.startsWith("--"));
const ENGINE = opt("browser", "chromium");
const ROUTE = opt("route", "mouse");
const PER = Number(opt("per", 2));
// `--rest=DIR` presses only the kinds of control that DIR's run of the same page left for want of time.
const REST = opt("rest");
const ONLY = opt("only") ? new RegExp(opt("only"), "i") : null;
const ACTS = opt("acts")?.split(",");
const HOLD = Number(opt("hold", 650));
const BUDGET = Number(opt("budget", 1200)) * 1000; // the longest one page takes
const DRAWN = Number(opt("drawn", 2));
const size = ROUTE === "touch" ? { width: 390, height: 844 } : { width: 1440, height: 900 };
mkdirSync(OUT, { recursive: true });
const H = path.join(LEAF, "tests/e2e/harness");
const { createIsolatedSession, FIREFOX_PREFS, LINUX_FONTCONFIG } = await import(`${H}/session.ts`);
const { startLeafHost } = await import(`${H}/leaf-host.ts`);
const { createPageTemplateCache, createServeFixture } = await import(`${H}/serve.ts`);
const pw = await import(path.join(LEAF, "node_modules/playwright-core/index.js"));
const session = createIsolatedSession();
const host = startLeafHost(session.env);
const serve = createServeFixture(session.dir, session.env, createPageTemplateCache(host, session), host);
const browser = await pw[ENGINE].launch({ env: { ...process.env, FONTCONFIG_FILE: LINUX_FONTCONFIG }, ...(ENGINE === "firefox" && { firefoxUserPrefs: FIREFOX_PREFS }) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ADDED = " The agent added this sentence while you were at work, and it is long enough to take the paragraph onto at least one more line than it had before.";

const drawStrip = async ({ shots, box, point, size }) => {
  const [W, H] = [Math.min(size[0], Math.max(520, box[2] + 160)), Math.min(size[1], Math.max(320, box[3] + 160))];
  const clamp = (v, l, h) => Math.max(l, Math.min(v, h));
  const [X, Y] = [clamp(box[0] + box[2] / 2 - W / 2, 0, size[0] - W), clamp(box[1] + box[3] / 2 - H / 2, 0, size[1] - H)];
  const c = Object.assign(document.createElement("canvas"), { width: shots.length * (W + 10) + 10, height: H + 34 });
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  for (const [i, { says, data }] of shots.entries()) {
    const x = 10 + i * (W + 10);
    g.fillStyle = "#111";
    g.font = "600 14px sans-serif";
    g.fillText(says, x, 18);
    if (!data) continue;
    const img = new Image();
    img.src = `data:image/jpeg;base64,${data}`;
    await img.decode();
    const k = img.naturalWidth / size[0];
    g.drawImage(img, X * k, Y * k, W * k, H * k, x, 26, W, H);
    g.strokeRect(x + 0.5, 26.5, W - 1, H - 1);
    if (point) {
      g.strokeStyle = "#e0127c";
      g.beginPath();
      g.arc(x + point[0] - X, 26 + point[1] - Y, 7, 0, 7);
      g.stroke();
      g.strokeStyle = "#111";
    }
  }
  return c.toDataURL("image/jpeg", 0.8).split(",")[1];
};

for (const name of PAGES) {
  const began = Date.now();
  const tag = `${name}.${ENGINE}.${ROUTE}`;
  const report = { page: name, engine: ENGINE, route: ROUTE, size, controls: 0, presses: 0, acts: [], skipped: [] };
  const strips = [];
  try {
    await onePage(name, report, strips, tag);
  } catch (e) {
    report.error = String(e.stack ?? e).slice(0, 800);
  }
  report.seconds = Math.round((Date.now() - began) / 1000);
  writeFileSync(path.join(OUT, `${tag}.json`), `${JSON.stringify(report)}\n`);
  const kinds = {};
  for (const a of report.acts) for (const f of a.found) kinds[f.kind] = (kinds[f.kind] ?? 0) + 1;
  console.log(`${report.seconds}s ${tag} controls ${report.controls} presses ${report.presses} ${JSON.stringify(kinds)} ${report.error ?? ""}`);
}
await browser.close();
await serve.stopAll();
host.dispose();
session.cleanup();
process.exit(0);

async function onePage(name, report, strips, tag) {
  let served = await serve.authored(name);
  const context = await browser.newContext({ viewport: size, hasTouch: ROUTE === "touch", ...(ROUTE === "touch" && ENGINE !== "firefox" && { isMobile: true }), timezoneId: "UTC", locale: "en-US" });
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", (e) => problems.push(String(e).slice(0, 200)));
  await page.addInitScript(install);
  await page.addInitScript(() => void (window.print = () => {}));
  const call = (n, ...a) => page.evaluate(([n, a]) => window.faults[n](...a), [n, a]);
  let source = path.join(served.pageDir, "index.html");
  const original = readFileSync(source, "utf8");
  // The first paragraph, or else the title, of what the page shows.
  const body = original.indexOf("<main");
  const hit = /<p[ >][^]*?<\/p>/.exec(original.slice(body)) ?? /<h1[^]*?<\/h1>/.exec(original.slice(body));
  const cut = hit ? body + hit.index + hit[0].length - (hit[0].startsWith("<p") ? 4 : 5) : -1;
  const longer = cut < 0 ? null : original.slice(0, cut) + ADDED + original.slice(cut);
  let isLong = false;
  const anchorId = /id="([^"]+)"/.exec(hit?.[0] ?? "")?.[1];
  const ask = async () => served.postEvent({ kind: "comment", revision: (await served.leafJson(["page", "state", served.pageDir]).catch(() => ({}))).active?.revision ?? 1, text: "Is this still right?", ...(anchorId && { anchor: { element: anchorId } }) }).catch((e) => (problems.push(`seed: ${e}`), null));
  let question = await ask();
  let replies = 0;
  const agent = {
    async reply() {
      if (!question) return false;
      replies++;
      await served.postReply({ responds: question.id, thread: question.id }, `Yes, as of check ${replies}.`, { identity: { agent: "Claude", session: "recorder" } }).catch(() => served.appendEvent({ kind: "reply", author: "agent", agent: "Claude", parent: question.id, revision: 1, text: `Yes, as of check ${replies}.` }));
    },
    async revise() {
      if (!longer) return;
      isLong = !isLong;
      writeFileSync(source, isLong ? longer : original);
    },
  };
  const arrived = async (want, cap = 2500) => {
    const from = Date.now();
    while (Date.now() - from < cap) {
      if ((await page.evaluate((s) => document.body.textContent.includes(s), ADDED.trim())) === want) return Date.now() - from;
      await sleep(30);
    }
    return null;
  };
  let frames = [];
  await page.screencast.start({ onFrame: ({ data, timestamp }) => void frames.push({ at: timestamp, data }), size, quality: 60 });
  const load = async () => {
    await page.goto(served.baseUrl);
    await page.waitForFunction(() => window.faults && document.querySelector("main")?.checkVisibility());
    await sleep(700);
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await call("list");
    // What moves with nobody touching the page.
    await call("begin", null, { idle: true });
    await sleep(500);
    await call("end");
  };
  const touch = ROUTE === "touch" ? await finger(page) : null;
  const drawn = new Map();
  const act = async (ctl, kind, drive, { settle = 900 } = {}) => {
    frames = frames.slice(-1);
    await call("begin", ctl?.key ?? null, { keys: ROUTE === "keys" });
    await call("mark", "go");
    await drive();
    await sleep(60);
    await call("quiet", 220, settle);
    const focused = await call("focused");
    await call("mark", "leave");
    if (ROUTE === "mouse") {
      await page.mouse.move(size.width - 3, 3);
      await call("quiet", 150, 500);
    }
    const rec = await call("end");
    const { found, lasting } = judge(rec, ctl, kind, { revised: anchorId });
    report.presses += rec.marks.filter(([, m]) => m === "down").length;
    for (const f of found) {
      const sig = [f.kind, f.phase, ctl?.kind, kind].join("~");
      const n = drawn.get(sig) ?? 0;
      drawn.set(sig, n + 1);
      if (n < DRAWN) {
        const upTo = (t) => frames.findLast((x) => x.at <= rec.epoch + t);
        const mid = f.until ? (f.from + f.until) / 2 : rec.marks.find(([, m]) => m === "leave")[0];
        const shots = [
          { says: `before, ${Math.round(f.from - 30)} ms`, data: (upTo(f.from - 30) ?? frames[0])?.data },
          { says: f.until ? `during, ${Math.round(mid)} ms` : "and stays", data: upTo(mid)?.data },
          ...(f.until ? [{ says: `then, ${f.until} ms`, data: (upTo(f.until + 60) ?? frames.at(-1))?.data }] : []),
        ];
        const file = `${tag}-${String(strips.length).padStart(3, "0")}-${f.kind}.jpg`;
        const at = rec.changed && (f.box ?? ctl?.box ?? [0, 0, ...rec.size]);
        const b = ctl?.box && f.box ? [Math.min(at[0], ctl.box[0]), Math.min(at[1], ctl.box[1]), Math.max(at[0] + at[2], ctl.box[0] + ctl.box[2]) - Math.min(at[0], ctl.box[0]), Math.max(at[1] + at[3], ctl.box[1] + ctl.box[3]) - Math.min(at[1], ctl.box[1])] : at;
        strips.push({ file, shots, box: b, point: ROUTE === "keys" ? null : rec.point, size: rec.size });
        f.picture = file;
      }
    }
    report.acts.push({ act: kind, key: ctl?.key, kind: ctl?.kind, name: ctl?.name, found, lasting, marks: rec.marks, frames: rec.frames, worst: rec.worst, watched: rec.watched, focus: focused?.key ?? "body" });
    return { rec, found, lasting, focused };
  };

  await load();
  const ways = new Map();
  const queue = [];
  const per = new Map();
  const enlist = async (way) => {
    for (const c of await call("list")) {
      if (ways.has(c.key)) continue;
      ways.set(c.key, way);
      if (ONLY && !ONLY.test(`${c.kind} ${c.name}`)) continue;
      const n = per.get(c.kind) ?? 0;
      per.set(c.kind, n + 1);
      if (n < PER) queue.push(c);
    }
  };
  await enlist([]);
  const go = async (ctl) => {
    if (page.url().split("#")[0].split("?")[0] !== served.baseUrl.split("?")[0]) await load();
    else await load();
    for (const key of ways.get(ctl.key))
      if (!(await call("visible", ctl.key))) {
        const at = await call("reach", key);
        if (at.x === undefined) continue;
        if (touch) await touch.tap(at.x, at.y);
        else await page.mouse.click(at.x, at.y);
        await sleep(350);
        await call("list");
      }
    return aim(ctl);
  };
  // What a page keeps of earlier acts, such as the tab last read, may hide a control
  // that a first visit shows, so it is looked for again on a page nobody has used.
  const afresh = async (ctl) => {
    const old = served;
    served = await serve.authored(name);
    source = path.join(served.pageDir, "index.html");
    question = await ask();
    isLong = false;
    const at = await go(ctl);
    await old.stop();
    return at;
  };
  const aim = async (ctl) => {
    let at = await call("reach", ctl.key);
    await sleep(120);
    at = await call("reach", ctl.key);
    ctl.box = at.box;
    return at;
  };
  // Lands while the button is down.
  const lands = async (what) => {
    await sleep(150);
    await call("mark", `${what} sent`);
    await agent[what]();
    if (what === "revise") {
      const took = await arrived(isLong, 1800);
      await call("mark", took === null ? "revise waits" : "revise shown");
      await sleep(250);
    } else await sleep(450);
  };

  const before = REST && path.join(REST, `${name}.${ENGINE}.${ROUTE}.json`);
  const done = new Set(before && existsSync(before) ? JSON.parse(readFileSync(before, "utf8")).acts.map((a) => a.kind) : []);
  const from = Date.now();
  while (queue.length && Date.now() - from < BUDGET) {
    const ctl = queue.shift();
    if (done.has(ctl.kind) && !(ctl.opens && ways.get(ctl.key).length < 2)) continue;
    try {
      let at = await go(ctl);
      if (at.gone || at.x === undefined) at = await afresh(ctl);
      if (at.gone || at.x === undefined) {
        report.skipped.push({ key: ctl.key, kind: ctl.kind, name: ctl.name, ...at });
        continue;
      }
      if (!done.has(ctl.kind)) report.controls++;
      const first = report.acts.findIndex((a) => a.kind === ctl.kind) < 0;
      const away = ctl.href && !ctl.href.startsWith("#");
      if (done.has(ctl.kind)) void 0;
      else if (ROUTE === "keys") await byKeys(ctl, first, away);
      else await byPoint(ctl, at, first, away);
      if (ctl.opens && ways.get(ctl.key).length < 2) {
        await go(ctl);
        const spot = await aim(ctl);
        if (spot.x !== undefined) {
          if (touch) await touch.tap(spot.x, spot.y);
          else await page.mouse.click(spot.x, spot.y);
          await sleep(400);
          await enlist([...ways.get(ctl.key), ctl.key]);
        }
      }
    } catch (e) {
      report.acts.push({ act: "error", key: ctl.key, kind: ctl.kind, error: String(e).slice(0, 300), found: [] });
      await page.mouse.up().catch(() => {});
    }
  }
  report.left = queue.map((c) => c.kind);
  if (!ONLY && !REST) await onceEach().catch((e) => problems.push(`once: ${e}`));
  report.problems = [...new Set(problems)];
  await page.screencast.stop().catch(() => {});
  const desk = await context.newPage();
  for (const s of strips) writeFileSync(path.join(OUT, s.file), Buffer.from(await desk.evaluate(drawStrip, { ...s, shots: s.shots.map((x) => ({ ...x, data: x.data && Buffer.from(x.data).toString("base64") })) }), "base64"));
  await context.close();

  async function byPoint(ctl, at, first, away) {
    const drags = /slider|separator/.test(ctl.role) || ctl.type === "range" || /resize|grab|crosshair/.test(ctl.cursor) || /^(canvas|lf-chart)$/.test(ctl.tag) || /timeline|film|plot/i.test(ctl.kind);
    const wants = (a) => !ACTS || ACTS.includes(a);
    const press = touch ?? { down: async (x, y) => void (await page.mouse.down()), up: () => page.mouse.up(), move: (x, y) => page.mouse.move(x, y), holds: true };
    const arrive = async () => {
      if (touch) return;
      await page.mouse.move(at.x - 3, at.y);
      await page.mouse.move(at.x, at.y);
      await sleep(620);
    };
    const again = async () => {
      at = await aim(ctl);
      if (at.x === undefined) at = await go(ctl);
      return at.x !== undefined;
    };
    if (wants("hold"))
      await act(ctl, "hold", async () => {
        await arrive();
        await press.down(at.x, at.y);
        await sleep(HOLD);
        await press.up();
      });
    if (away || ctl.why === "mark") return;
    if (first && wants("off") && press.holds && (await again()))
      await act(ctl, "off", async () => {
        if (!touch) await page.mouse.move(at.x, at.y);
        await sleep(150);
        await press.down(at.x, at.y);
        await sleep(200);
        const to = [at.x > size.width / 2 ? at.x - 160 : at.x + 160, Math.min(size.height - 20, at.y + 90)];
        for (let i = 1; i <= 4; i++) {
          await press.move(at.x + ((to[0] - at.x) * i) / 4, at.y + ((to[1] - at.y) * i) / 4);
          await sleep(40);
        }
        await sleep(250);
        await press.up();
      });
    if (wants("twice") && (await again()))
      await act(ctl, "twice", async () => {
        if (!touch) await page.mouse.move(at.x, at.y);
        await sleep(200);
        if (touch) {
          await touch.tap(at.x, at.y);
          await sleep(70);
          await touch.tap(at.x, at.y);
        } else {
          await page.mouse.down();
          await sleep(40);
          await page.mouse.up();
          await sleep(70);
          await page.mouse.down({ clickCount: 2 });
          await sleep(40);
          await page.mouse.up({ clickCount: 2 });
        }
      });
    if (drags && press.holds && wants("drag") && (await again()))
      await act(ctl, "drag", async () => {
        if (!touch) await page.mouse.move(at.x, at.y);
        await sleep(150);
        await press.down(at.x, at.y);
        await sleep(120);
        const far = at.x > size.width * 0.7 ? -90 : 90;
        for (const k of [0.2, 0.4, 0.6, 0.8, 1, 1, 0.5, 0.2]) {
          await press.move(at.x + far * k, at.y + 2);
          await sleep(90);
        }
        await sleep(250);
        await press.up();
      });
    if (!first) return;
    if (press.holds && wants("agent") && (await again()))
      await act(ctl, "agent", async () => {
        if (!touch) await page.mouse.move(at.x, at.y);
        await sleep(150);
        await press.down(at.x, at.y);
        await lands("reply");
        await lands("revise");
        await press.up();
      }, { settle: 1500 });
    if (wants("then"))
      if (await again())
        await act(ctl, "then", async () => {
          if (touch) await touch.tap(at.x, at.y);
          else await page.mouse.click(at.x, at.y);
          await sleep(300);
          await call("mark", "up");
          await lands("reply");
          await lands("revise");
        }, { settle: 1500 });
  }

  async function byKeys(ctl, first, away) {
    const can = await page.evaluate((key) => {
      const e = window.faults.node(key);
      const to = e.localName === "label" ? e.control : e;
      if (to.tabIndex < 0) return false;
      to.focus({ preventScroll: true });
      return true;
    }, ctl.key);
    const on = can && (await call("focused"));
    if (!on) return void report.controls--;
    await page.keyboard.press("Shift");
    const text = /^(textarea|text|search|number)$/.test(ctl.type) || ctl.tag === "textarea";
    const key = text ? "a" : ctl.type === "range" || /slider|tab$|radio/.test(ctl.role) || ctl.type === "radio" ? "ArrowRight" : ctl.role === "treeitem" || ctl.tag === "select" ? "ArrowDown" : "Space";
    const refocus = () => page.evaluate((key) => {
      const e = window.faults.node(key);
      const to = e.localName === "label" ? e.control : e;
      to?.focus({ preventScroll: true });
      return Boolean(to?.isConnected);
    }, ctl.key);
    const keyed = async (kind, k, body = () => sleep(HOLD)) => {
      const { focused } = await act(ctl, kind, async () => {
        await sleep(120);
        await page.keyboard.down(k);
        await body();
        await page.keyboard.up(k);
      });
      return focused;
    };
    const where = async (kind) => {
      const held = await call("focused");
      await page.keyboard.press("Tab");
      await sleep(80);
      const next = await call("focused");
      report.acts.at(-1).next = next?.key ?? "body";
      // Document order says whether Tab went on from the control or started over.
      report.acts.at(-1).on = await page.evaluate(([a, b]) => {
        const [x, y] = [window.faults.node(a), window.faults.node(b)];
        return x?.isConnected && y ? (x.compareDocumentPosition(y) & 2 ? "back" : "on") : y ? "?" : "out";
      }, [ctl.key, next?.key]);
      if (!held && next === null) report.acts.at(-1).found.push({ kind: "tab-out", sure: false, act: kind });
    };
    await keyed("hold", key);
    await where("hold");
    if (!(await refocus())) return;
    if (!text && !away && ctl.tag !== "summary") {
      await keyed("enter", "Enter");
      await where("enter");
      if (page.url().split("#")[0].split("?")[0] !== served.baseUrl.split("?")[0]) return;
      if (!(await refocus())) return;
    }
    await keyed("escape", "Escape", () => sleep(80));
    if (!first || !(await refocus())) return;
    await keyed("agent", key, async () => {
      await lands("reply");
      await lands("revise");
    });
    if (text) {
      await refocus();
      const value = () => page.evaluate((k) => window.faults.node(k)?.value ?? window.faults.node(k)?.textContent, ctl.key);
      const from = await value();
      await act(ctl, "typing", async () => {
        await page.keyboard.type("one");
        await lands("reply");
        await page.keyboard.type("two");
        await lands("revise");
        await page.keyboard.type("six");
      }, { settle: 1500 });
      const to = await value();
      report.acts.at(-1).typed = [from, to];
      if (!to?.includes("onetwosix")) report.acts.at(-1).found.push({ kind: "words-lost", sure: true, act: "typing", from, to });
    }
  }

  // Words chosen on the page, in prose and in each widget, through a reply and a revision.
  async function onceEach() {
    await load();
    const spots = await page.evaluate(() => {
      const seen = new Set();
      const out = [];
      for (const e of document.querySelectorAll("main p, main li, main pre code, main td")) {
        const w = window.faults.list && (e.closest("[id]")?.closest("lf-code, lf-diff, lf-option, lf-draft, lf-prose-diff, section, article")?.localName ?? "main");
        const t = [...e.childNodes].find((n) => n.nodeType === 3 && n.data.trim().length > 24);
        if (!t || seen.has(w) || !e.checkVisibility()) continue;
        seen.add(w);
        e.setAttribute("data-rec-spot", w);
        out.push(w);
      }
      return out;
    });
    for (const w of spots.slice(0, 4)) {
      const box = await page.evaluate((w) => {
        const e = document.querySelector(`[data-rec-spot="${w}"]`);
        if (!e) return null;
        e.scrollIntoView({ block: "center", behavior: "instant" });
        const n = [...e.childNodes].find((n) => n.nodeType === 3 && n.data.trim().length > 24);
        const r = document.createRange();
        const s = n.data.search(/\S/);
        r.setStart(n, s);
        r.setEnd(n, s + 14);
        const b = r.getClientRects()[0];
        return b && [b.left, b.top + b.height / 2, b.right];
      }, w);
      if (!box || ROUTE === "touch" || ROUTE === "keys") continue;
      await act(null, `select ${w}`, async () => {
        await page.mouse.move(box[0] + 1, box[1]);
        await page.mouse.down();
        for (const k of [0.3, 0.6, 1]) { await page.mouse.move(box[0] + (box[2] - box[0]) * k, box[1]); await sleep(60); }
        await lands("reply");
        await lands("revise");
        await page.mouse.up();
        await lands("reply");
        await lands("revise");
      }, { settle: 1500 });
      const a = report.acts.at(-1);
      const sel = await page.evaluate(() => String(document.getSelection()));
      a.selected = sel;
      if (!sel) a.found.push({ kind: "selection-lost", sure: true, act: a.act });
    }
  }
}

async function finger(page) {
  if (ENGINE !== "chromium") {
    let at;
    return { holds: false, down: async (x, y) => void (at = [x, y]), move: async () => {}, up: () => page.touchscreen.tap(...at), tap: (x, y) => page.touchscreen.tap(x, y) };
  }
  const cdp = await page.context().newCDPSession(page);
  const send = (type, p) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: p });
  const pt = (x, y) => [{ x: Math.round(x), y: Math.round(y) }];
  const self = { holds: true, down: (x, y) => send("touchStart", pt(x, y)), move: (x, y) => send("touchMove", pt(x, y)), up: () => send("touchEnd", []), tap: async (x, y) => { await self.down(x, y); await sleep(60); await self.up(); } };
  return self;
}
