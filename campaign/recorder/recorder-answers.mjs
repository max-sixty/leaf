// Uses the controls of a page's answering widgets and reports the small faults a person
// meets in them. Run with Bun from a checkout that has run `leaf-dev setup`:
//
//   bun campaign/recorder/recorder-answers.mjs PAGE --browser=firefox --route=mouse \
//     --out=DIR [--only=PATTERN] [--acts=off,press,double,reply,revise] [--per=2] [--max=24]
//
// PAGE is a name under examples/. --route is mouse, keys or touch. It serves the page
// itself, so that it can act as the page's agent while a button is down. `--plant=words`
// and `--plant=move` put a fault in the page by hand, to show that the recorder sees it.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import * as pw from "playwright-core";
import { install } from "./in_page-answers.mjs";
import { differ, judge, SAYS } from "./judge-answers.mjs";
import { authenticatedUrl, open } from "./serve-answers.mjs";

const args = process.argv.slice(2);
const opt = (name, other) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? other;
const PAGE = args.find((a) => !a.startsWith("--"));
const ENGINE = opt("browser", "chromium");
const ROUTE = opt("route", "mouse");
const OUT = path.resolve(opt("out", ".tmp/answers"));
const ONLY = opt("only") && new RegExp(opt("only"), "i");
const PER = Number(opt("per", 2));
const MAX = Number(opt("max", 24));
const BUDGET = Number(opt("minutes", 6)) * 60_000;
const PLANT = opt("plant");
const HOLD = Number(opt("hold", 650));
const ACTS = opt("acts")?.split(",") ?? { mouse: ["off", "press", "double", "reply", "revise"], keys: ["press", "enter", "reply", "revise"], touch: ["off", "press", "double", "reply", "revise"] }[ROUTE];
const VIEW = ROUTE === "touch" ? { width: 390, height: 844 } : { width: 1440, height: 900 };
const DRAFTS = args.includes("--drafts") ? "drafts-" : "";
const TAG = `${DRAFTS}${PAGE.replace("/", "-")}.${ENGINE}.${ROUTE}${PLANT ? `.plant-${PLANT}` : ""}${opt("tag") ? `.${opt("tag")}` : ""}`;
mkdirSync(OUT, { recursive: true });

// A widget that is a whole page has no sentence of its own above it, so its data changes.
const DATA = {
  "flat-hunt": ["hunt", (d, s) => (d.changes[0].text = s)],
  letters: ["post", (d, s) => (d.letters[0].now = s)],
  medicines: ["medicines", (d, s) => (d.patient.daily[0].detail = s)],
  rehearsal: ["choir", (d, s) => (d.pieces[0].by = s)],
};

const house = open();
const served = await house.serve.authored(`examples/${PAGE}.html`);
const browser = await pw[ENGINE].launch(ENGINE === "firefox" ? { firefoxUserPrefs: { "ui.prefersReducedMotion": 0, "dom.events.testing.asyncClipboard": true } } : {});
const context = await browser.newContext({ viewport: VIEW, ...(ROUTE === "touch" && { hasTouch: true, ...(ENGINE !== "firefox" && { isMobile: true }) }) });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror ${String(e.message ?? e).slice(0, 200)}`));
page.on("console", (m) => m.type() === "error" && errors.push(`console ${m.text().slice(0, 200)}`));
const wait = (ms) => page.waitForTimeout(ms);
const call = (name, ...rest) => page.evaluate(([n, r]) => window.ans[n](...r), [name, rest]);

// ---------- the agent ----------
const source = path.join(served.pageDir, "index.html");
const first = readFileSync(source, "utf8");
let turn = 0;
const WORDS = [
  "The agent has just rewritten this sentence, and the new one says rather more than the one it took the place of, so that it runs on to a second line and then, on a window of this width, on to a third line as well.",
  "The agent cut this down.",
];
let data = null;
let threads = [];
const agent = {
  async reply() {
    const parent = threads[turn++ % threads.length];
    await served.appendEvent({ kind: "reply", author: "agent", agent: "Claude", parent, revision: 1, text: `Reply ${turn}: I looked at this again and it still holds.` });
  },
  async revise() {
    const words = `${WORDS[turn++ % 2]} (${turn})`;
    if (DATA[PAGE]) {
      const [name, set] = DATA[PAGE];
      data ??= JSON.parse(readFileSync(`examples/${PAGE}.data.json`, "utf8"))[name];
      set(data, words);
      await served.setData(name, data);
    } else {
      let at = 0;
      const html = first.replace(/(<main[\s\S]*?<p\b[^>]*>)([\s\S]*?)(<\/p>)/, (_, a, _b, c) => (at++, `${a}${words}${c}`));
      if (!at) throw new Error("no sentence to revise");
      writeFileSync(source, html);
      const answer = await (await fetch(authenticatedUrl(served.baseUrl, "api/state"))).json();
      if (answer.source_error) throw new Error(`revision refused: ${answer.source_error}`);
    }
  },
};
const log = () => served.readEvents();
threads = (await log()).filter((e) => e.kind === "comment").map((e) => e.id);
if (!threads.length) {
  const main = first.match(/<(?:h1|h2|p|lf-group)\b[^>]*\bid="([^"]+)"/)?.[1];
  threads = [(await served.postEvent({ kind: "comment", revision: 1, text: "Is this still right?", ...(main && { anchor: { element: main } }) })).id];
}

// ---------- opening ----------
const plant = (which) => {
  const on = (type, run) => addEventListener(type, run, true);
  if (which === "words") {
    let was;
    const word = () => [...document.querySelectorAll("lf-option strong, lf-option, .lf-btn, h1")].find((e) => e.checkVisibility() && e.firstChild?.nodeType === 3 && e.firstChild.data.trim()).firstChild;
    on("pointerdown", () => ((was = word().data), (word().data = "Letting go will undo this")));
    on("pointerup", () => (word().data = was));
  } else {
    on("pointerdown", (e) => (e.target.closest("lf-option, button, [role=radio]") ?? e.target).style.setProperty("translate", `0 ${(window.planted = 20 - (window.planted ?? 0))}px`));
  }
};
const start = async () => {
  await page.goto(served.url);
  await page.waitForFunction(() => document.readyState === "complete" && document.querySelector("main")?.checkVisibility());
  await wait(1300);
  await page.evaluate(install);
  if (PLANT) await page.evaluate(plant, PLANT);
  await call("begin", null, { rest: true });
  await wait(PAGE === "queue" ? 3000 : 700);
  await call("end");
};

// ---------- the film ----------
let film = [];
await page.screencast?.start({ onFrame: ({ data, timestamp }) => void film.push({ at: timestamp, data }), size: VIEW, quality: 70, fps: 30 });
const upTo = (t) => film.findLast((f) => f.at <= t) ?? film[0];
const strips = [];
const drawn = new Map();
const keep = (f, rec, ctl) => {
  const sig = [f.kind, f.act, f.phase, f.where?.[0] ?? "", ctl.sign].join("|");
  const had = drawn.get(sig);
  if (had) return void (f.picture = had);
  const go = rec.epoch + (rec.marks.find(([, m]) => m === "go")?.[0] ?? 0);
  const shots = [
    { says: `before, ${f.from - 30} ms`, data: upTo(go + f.from - 30)?.data },
    f.until === null ? { says: "at the end", data: film.at(-1)?.data } : { says: `during, ${f.from} ms`, data: film.findLast((x) => x.at >= go + f.from - 20 && x.at < go + f.until - 10)?.data },
    ...(f.until === null ? [] : [{ says: `then, ${f.until} ms`, data: film.find((x) => x.at >= go + f.until)?.data ?? film.at(-1)?.data }]),
  ];
  if (f.until !== null && !shots[1].data) f.unseen = true;
  const name = `${TAG}-${String(strips.length).padStart(3, "0")}-${f.kind}.jpg`;
  const boxes = [f.box, ctl.box].filter(Boolean);
  const [l, t] = [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1]))];
  const [r, b] = [Math.max(...boxes.map((b) => b[0] + b[2])), Math.max(...boxes.map((b) => b[1] + b[3]))];
  strips.push({ name, shots, point: ROUTE === "keys" ? null : rec.point, size: rec.size, box: boxes.length ? [l, t, r - l, b - t] : [0, 0, ...rec.size] });
  drawn.set(sig, name);
  f.picture = name;
};
const drawStrip = async ({ shots, box, point, size }) => {
  const pad = 60;
  const clamp = (v, a, b) => Math.max(a, Math.min(v, b));
  const [W, H] = [Math.min(size[0], Math.max(420, box[2] + 2 * pad)), Math.min(size[1], Math.max(260, box[3] + 2 * pad))];
  const [X, Y] = [clamp(box[0] + box[2] / 2 - W / 2, 0, size[0] - W), clamp(box[1] + box[3] / 2 - H / 2, 0, size[1] - H)];
  const canvas = document.createElement("canvas");
  canvas.width = shots.length * (W + 10) + 10;
  canvas.height = H + 34;
  const g = canvas.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, canvas.width, canvas.height);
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
    g.strokeStyle = "#bbb";
    g.strokeRect(x + 0.5, 26.5, W - 1, H - 1);
    if (point) {
      g.strokeStyle = "#e0127c";
      g.lineWidth = 2;
      g.beginPath();
      g.arc(x + point[0] - X, 26 + point[1] - Y, 7, 0, 7);
      g.stroke();
      g.lineWidth = 1;
    }
  }
  return canvas.toDataURL("image/jpeg", 0.8).split(",")[1];
};
/** Where three pictures differ as before ≠ during and before = after: what only the press
 *  showed, which the page's own styles can't tell of a canvas, a drawing or a highlight. */
const onlyHeld = async ({ shots, size, not }) => {
  const [w, h] = [Math.round(size[0] / 3), Math.round(size[1] / 3)];
  const g = new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true });
  const all = [];
  for (const data of shots) {
    const img = new Image();
    img.src = `data:image/jpeg;base64,${data}`;
    await img.decode();
    g.drawImage(img, 0, 0, w, h);
    all.push(g.getImageData(0, 0, w, h).data);
  }
  let [l, t, r, b, n] = [1e9, 1e9, -1, -1, 0];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (x * 3 > not[0] - 14 && x * 3 < not[0] + not[2] + 14 && y * 3 > not[1] - 14 && y * 3 < not[1] + not[3] + 14) continue;
      const i = (y * w + x) * 4;
      const d = (a, c) => Math.max(Math.abs(a[i] - c[i]), Math.abs(a[i + 1] - c[i + 1]), Math.abs(a[i + 2] - c[i + 2]));
      if (d(all[0], all[1]) > 40 && d(all[0], all[2]) < 14) ([l, t, r, b] = [Math.min(l, x), Math.min(t, y), Math.max(r, x), Math.max(b, y)]), n++;
    }
  return n < 6 ? null : { box: [l * 3, t * 3, (r - l + 1) * 3, (b - t + 1) * 3], pixels: n * 9 };
};

// ---------- the finger ----------
const finger = await (async () => {
  if (ROUTE !== "touch") return null;
  if (ENGINE === "chromium") {
    const cdp = await context.newCDPSession(page);
    const send = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
    return { holds: true, down: (x, y) => send("touchStart", [{ x, y }]), move: (x, y) => send("touchMove", [{ x, y }]), up: () => send("touchEnd", []) };
  }
  let at;
  return { holds: false, down: async (x, y) => void (at = [x, y]), move: async () => {}, up: () => page.touchscreen.tap(...at) };
})();

const report = { page: PAGE, route: ROUTE, engine: ENGINE, view: VIEW, hold: HOLD, plant: PLANT, acts: [], errors };
const desk = await (await browser.newContext()).newPage();
const UNDO = "Control+z";
const typedIn = new Set();

/** One act on one control, recorded and judged. */
async function one(ctl, act) {
  const started = Date.now();
  // A draft shows its marks once the pointer has come to it.
  const draft = ROUTE === "mouse" && (await call("draftOf", ctl.key));
  if (draft) {
    await page.mouse.move(draft[0] - 9, draft[1]);
    await page.mouse.move(...draft);
    await wait(250);
  }
  const spot = await call("reach", ctl.key, { sign: ctl.sign, name: ctl.name });
  if (spot.gone) return { gone: true };
  const entry = { key: ctl.key, name: ctl.name, sign: ctl.sign, kind: ctl.kind, act, found: [] };
  if (spot.hidden) {
    entry.skip = "nothing of it can be reached";
    report.acts.push(entry);
    return entry;
  }
  ctl.box = spot.box;
  const { x, y } = spot;
  if (ROUTE === "mouse") await page.mouse.move(x - 1, y);
  if (ROUTE === "keys" && !(await call("focus", ctl.key))) entry.note = "focus went elsewhere";
  await wait(ROUTE === "mouse" ? 250 : 120);
  const events = (await log()).length;
  const stood = await call("settled");
  const before = { focus: await call("focused"), open: await call("open") };
  const faults = errors.length;
  film = film.slice(-1);
  await call("begin", ctl.key, { pointer: ROUTE === "mouse", expects: true });
  await wait(90);
  await call("mark", "go");
  if (ROUTE === "mouse") {
    await page.mouse.move(x, y);
    await wait(120);
  }
  const during = { reply: agent.reply, revise: agent.revise }[act];
  const agentActs = async () => {
    await call("mark", "agent");
    await during();
  };
  const hold = ROUTE === "touch" && act !== "off" ? (during ? 420 : 160) : HOLD;
  const key = act === "enter" ? "Enter" : ctl.kind === "slider" ? "ArrowRight" : ctl.type === "radio" && ctl.tag === "input" ? "ArrowDown" : ctl.tag.startsWith("a") ? "Enter" : "Space";
  const press = {
    down: async (clickCount = 1) => {
      if (ROUTE === "keys") await page.keyboard.down(key);
      else if (finger) await finger.down(x, y);
      else await page.mouse.down({ clickCount });
    },
    up: async (clickCount = 1) => {
      if (ROUTE === "keys") await page.keyboard.up(key);
      else if (finger) await finger.up();
      else await page.mouse.up({ clickCount });
    },
  };
  await press.down();
  if (act === "double") {
    await wait(50);
    await press.up();
    await wait(70);
    // Counted as the second of a double click, which a browser tells the page of and
    // Leaf reads (annotations/composing/pointer-claim.ts).
    await press.down(2);
    await wait(50);
    await press.up(2);
  } else {
    const until = Date.now() + hold;
    if (during) {
      await wait(120);
      await agentActs();
      await wait(Math.max(220, until - Date.now()));
    } else if (ROUTE === "keys") {
      // A key held down repeats, as a person's does after half a second.
      await wait(450);
      for (let n = 0; n < 5; n++) {
        await page.keyboard.down(key);
        await wait(40);
      }
    } else await wait(hold);
    if (act === "off") {
      await call("mark", "off");
      const [ax, ay] = [x < VIEW.width / 2 ? Math.min(VIEW.width - 4, x + 60) : x - 60, y < VIEW.height / 2 ? y + 170 : y - 170];
      for (let s = 1; s <= 6; s++) {
        if (finger) await finger.move(x + ((ax - x) * s) / 6, y + ((ay - y) * s) / 6);
        else await page.mouse.move(x + ((ax - x) * s) / 6, y + ((ay - y) * s) / 6);
        await wait(16);
      }
      await wait(200);
    }
    await press.up();
  }
  await wait(60);
  if (!(await page.evaluate(() => Boolean(window.ans)).catch(() => false))) {
    entry.left = page.url().split("?")[0];
    report.acts.push(entry);
    await start();
    return entry;
  }
  await call("quiet", 260, 1500);
  if (during) await wait(250);
  const after = { focus: await call("focused"), open: await call("open") };
  await call("mark", "leave");
  const rec = await call("end");
  const now = await call("settled");
  const posted = (await log()).slice(events).filter((e) => e.author === "user");
  entry.posted = posted.map((e) => `${e.kind}${e.verb ? ` ${e.verb}` : ""}${e.action ? ` ${e.action}` : ""}`);
  entry.marks = rec.marks;
  entry.click = rec.clicks[0]?.[1] ?? null;
  entry.frames = rec.frames;
  entry.worst = rec.worst;
  entry.focus = [before.focus?.key ?? "body", after.focus?.key ?? "body"];
  entry.opened = after.open.filter((o) => !before.open.includes(o));
  const diff = differ(stood, now);
  entry.changed = diff.length;
  if (ROUTE === "keys" && !after.focus) {
    await page.keyboard.press("Tab");
    await wait(80);
    after.next = { then: (await call("focused"))?.name ?? "body", at: await call("place", null) };
  }
  const found = judge(rec, ctl, { act, route: ROUTE, before, after });
  if (act === "off" && (posted.length || diff.length)) found.push({ kind: "left-took", sure: posted.length > 0, act, phase: "after", from: 0, until: null, posted: entry.posted, diff: diff.slice(0, 4), box: spot.box });
  for (const e of errors.slice(faults)) found.push({ kind: "page-error", sure: true, act, phase: "after", from: 0, until: null, error: e });
  const go = rec.epoch + (rec.marks.find(([, m]) => m === "go")?.[0] ?? 0);
  const at = (name) => rec.epoch + (rec.marks.find(([, m]) => m === name)?.[0] ?? 0);
  if (!during && act !== "double" && !entry.opened.length) {
    const shots = [upTo(at("down") - 10), upTo((act === "off" ? at("off") : at("up")) - 10), film.at(-1)].map((f) => f?.data);
    const [a, b] = [rec.facts.scroll?.[0]?.[1], rec.facts.scroll?.at(-1)?.[1]];
    if (shots.every(Boolean) && a === b) {
      const only = await desk.evaluate(onlyHeld, { shots: shots.map((d) => d.toString("base64")), size: rec.size, not: spot.box });
      if (only) found.push({ kind: "film-held", sure: false, act, phase: "held", from: at("down") - go, until: at("up") - go, ...only });
    }
  }
  for (const f of found) {
    f.says = SAYS[f.kind];
    keep(f, rec, ctl);
  }
  entry.found = found;
  entry.ms = Date.now() - started;
  report.acts.push(entry);
  // Put away what it opened, then take back what it recorded.
  if (entry.opened.length) {
    if (during === undefined && act === "press") await openStays(ctl, entry, after.open);
    for (let n = 0; n < 2 && (await call("open")).some((o) => !before.open.includes(o)); n++) {
      await page.keyboard.press("Escape");
      await wait(200);
    }
  }
  const undoable = posted.filter((e) => e.kind === "action" || e.kind === "undo");
  // A press that opened an editor is there for its words.
  if (act === "press" && !typedIn.has("drafts") && after.focus?.field && !before.focus?.field && !typedIn.has(ctl.sign)) {
    typedIn.add(ctl.sign);
    await field({ key: after.focus.key, name: `${ctl.name} → its editor`, sign: `${ctl.sign} → editor`, kind: "field", opened: ctl });
    return entry;
  }
  if (typedIn.has("drafts")) return entry;
  if (act === "press" || undoable.length % 2) await undo(ctl, entry, undoable.length, stood);
  return entry;
}

/** What the person opened stays open while the agent acts. */
async function openStays(ctl, entry, stood) {
  await agent.reply();
  await wait(300);
  await agent.revise();
  await wait(700);
  const now = await call("open");
  const shut = stood.filter((o) => !now.some((n) => n.split(" «")[0] === o.split(" «")[0]));
  entry.stayed = shut.length === 0;
  if (shut.length) entry.found.push({ kind: "opened-shut", says: SAYS["opened-shut"], sure: true, act: "open", phase: "after", from: 0, until: null, shut });
}

async function undo(ctl, entry, posts, stood) {
  if (!posts) return;
  const was = await call("focused");
  for (let n = 0; n < posts; n++) {
    await page.keyboard.press(UNDO);
    await wait(150);
  }
  await call("quiet", 200, 600);
  await wait(200);
  const now = await call("settled");
  const at = await call("focused");
  const diff = differ(stood, now).filter(([key]) => !/lf-age/.test(key));
  entry.undo = { differs: diff.length, focus: [was?.key ?? "body", at?.key ?? "body"] };
  if (diff.length) entry.found.push({ kind: "undo-differs", says: SAYS["undo-differs"], sure: false, act: "undo", phase: "after", from: 0, until: null, diff: diff.slice(0, 5) });
  if (was && !at) entry.found.push({ kind: "focus-lost", says: SAYS["focus-lost"], sure: true, act: "undo", phase: "after", from: 0, until: null, had: was.name });
}

/** Type, select, have the agent act, undo, leave and come back. */
async function field(ctl) {
  const started = Date.now();
  let spot = await call("reach", ctl.key, { sign: ctl.sign, name: ctl.name });
  if (spot.gone || spot.hidden) return;
  ctl.box = spot.box;
  const entry = { key: ctl.key, name: ctl.name, sign: ctl.sign, kind: "field", act: "field", found: [], steps: {} };
  const say = (kind, more) => entry.found.push({ kind, says: SAYS[kind], sure: true, act: "field", phase: "after", from: 0, until: null, ...more });
  if (ROUTE === "keys") await call("focus", ctl.key);
  else if (ROUTE === "touch") await page.touchscreen.tap(spot.x, spot.y);
  else await page.mouse.click(spot.x, spot.y);
  await wait(300);
  await page.keyboard.press("Control+End");
  const empty = await call("field", ctl.key);
  if (!empty?.focus) {
    entry.skip = `a press left focus on ${empty?.at}`;
    report.acts.push(entry);
    return;
  }
  film = film.slice(-1);
  await call("begin", ctl.key, { pointer: ROUTE === "mouse" });
  await wait(90);
  await call("mark", "go");
  for (const letter of " north wind blows") {
    await page.keyboard.press(letter === " " ? "Space" : letter);
    await wait(18);
  }
  await wait(250);
  const typed = await call("field", ctl.key);
  entry.steps.typed = typed;
  const check = async (step, had, { sel = false } = {}) => {
    const now = await call("field", ctl.key);
    entry.steps[step] = now;
    if (!now) return void say("words-lost", { step, was: had.value, became: null });
    if (now.value !== had.value) say("words-lost", { step, was: had.value.slice(-60), became: now.value.slice(-60) });
    if (!now.focus) say("field-left", { step, to: now.at });
    if (sel && now.selected !== had.selected) say("selection-lost", { step, was: had.selected, became: now.selected });
    return now;
  };
  if (!typed.value.includes("north wind blows")) say("words-lost", { step: "typing", was: "north wind blows", became: typed.value.slice(-60) });
  await call("mark", "agent");
  await agent.reply();
  await wait(500);
  await check("reply", typed);
  await agent.revise();
  await wait(700);
  await check("revise", typed);
  await page.keyboard.press("Control+Shift+ArrowLeft");
  await wait(80);
  const chosen = await call("field", ctl.key);
  entry.steps.chosen = chosen;
  await agent.reply();
  await wait(400);
  await agent.revise();
  await wait(700);
  await check("chosen+agent", chosen, { sel: true });
  await page.keyboard.press("Backspace");
  await wait(100);
  const cut = await call("field", ctl.key);
  if (chosen.selected && cut && cut.value.length >= chosen.value.length) say("selection-lost", { step: "delete the selection", was: chosen.selected, became: cut.value.slice(-60) });
  await page.keyboard.press(UNDO);
  await wait(200);
  const undone = await call("field", ctl.key);
  entry.steps.undone = undone;
  if (undone && undone.value !== chosen.value) say("undo-differs", { step: "undo the deletion", was: chosen.value.slice(-60), became: undone.value.slice(-60) });
  await call("mark", "leave");
  const rec = await call("end");
  for (const f of judge(rec, ctl, { act: "field", route: ROUTE })) {
    keep(f, rec, ctl);
    entry.found.push(f);
  }
  // Leave by Escape, then by pressing away, and come back after a reload.
  const kept = (await call("field", ctl.key))?.value ?? "";
  const posts = (await log()).length;
  await page.keyboard.press("Escape");
  await wait(350);
  const escaped = await call("field", ctl.key);
  entry.steps.escape = escaped;
  if (escaped && !escaped.value.includes("north wind")) say("words-lost", { step: "Escape", was: kept.slice(-60), became: escaped.value.slice(-60) });
  await page.evaluate(() => document.activeElement?.blur());
  await wait(500);
  entry.posted = (await log()).slice(posts).map((e) => e.kind);
  await start();
  const back = await call("settled");
  const again = await call("field", ctl.key);
  entry.steps.reload = again;
  entry.found_after_reload = Object.values(back).some((w) => w.includes("north wind")) || Boolean(again?.value.includes("north wind"));
  if (!entry.found_after_reload) say("words-lost", { step: "reload", was: kept.slice(-60), became: again?.value?.slice(-60) ?? null });
  entry.ms = Date.now() - started;
  report.acts.push(entry);
}

/** Drag a slider's thumb, or what a page lets a person drag, with a hold at the far end. */
async function drag(ctl, act, by = [90, 0]) {
  const spot = await call("reach", ctl.key, { sign: ctl.sign, name: ctl.name });
  if (spot.gone || spot.hidden) return;
  ctl.box = spot.box;
  const { y } = spot;
  const x = spot.thumb || spot.x;
  if (spot.thumb && spot.thumb > spot.box[0] + spot.box[2] / 2) by = [-by[0], by[1]];
  const entry = { key: ctl.key, name: ctl.name, sign: ctl.sign, kind: "drag", act, found: [] };
  const events = (await log()).length;
  const before = { focus: await call("focused") };
  film = film.slice(-1);
  const move = (x, y) => (finger ? finger.move(x, y) : page.mouse.move(x, y));
  if (!finger) await page.mouse.move(x, y);
  await wait(200);
  await call("begin", ctl.key, { expects: true });
  await wait(90);
  await call("mark", "go");
  await (finger ? finger.down(x, y) : page.mouse.down());
  for (let s = 1; s <= 8; s++) {
    await move(x + (by[0] * s) / 8, y + (by[1] * s) / 8);
    await wait(30);
  }
  if (act !== "drag") {
    await call("mark", "agent");
    await agent[act.replace("drag-", "")]();
  }
  await wait(HOLD);
  entry.held = await page.evaluate((k) => window.ans.reach && document.activeElement?.value, ctl.key);
  await (finger ? finger.up() : page.mouse.up());
  await wait(80);
  await call("quiet", 250, 1500);
  const after = { focus: await call("focused") };
  await call("mark", "leave");
  const rec = await call("end");
  entry.marks = rec.marks;
  entry.posted = (await log()).slice(events).filter((e) => e.author === "user").map((e) => `${e.kind} ${e.verb ?? ""}`);
  for (const f of judge(rec, ctl, { act: "drag", route: ROUTE, before, after })) {
    keep(f, rec, ctl);
    entry.found.push(f);
  }
  entry.end = after.focus?.key;
  report.acts.push(entry);
}

/** A draft's own round: open it, type, have the agent act as Save or Discard goes down, and
 *  take each back. */
async function drafts() {
  for (let at = 0; at < 2; at++)
    for (const [name, act] of [["Save", "press"], ["Save", "revise"], ["Discard", "press"], ["Discard", "reply"]]) {
      const edit = (await call("list")).filter((c) => c.kind === "press" && /^(Edit|Resume)/.test(c.name) && c.tag === "button")[at];
      if (!edit) return;
      await one({ ...edit, name: `${edit.name} (round ${at})` }, act);
      const opened = await call("focused");
      if (!opened?.field) {
        report.acts.push({ name: edit.name, act: "draft", skip: `no editor: focus on ${opened?.name}`, found: [] });
        continue;
      }
      await page.keyboard.press("Control+End");
      await page.keyboard.type(" north wind", { delay: 15 });
      await wait(200);
      const mark = (await call("list")).find((c) => c.kind === "press" && c.name.startsWith(name));
      if (!mark) {
        report.acts.push({ name, act: "draft", skip: "no such mark while it is edited", found: [] });
        continue;
      }
      await one(mark, act);
      await page.keyboard.press(UNDO);
      await wait(500);
      const now = await call("settled");
      const entry = report.acts.at(-1);
      entry.draft = { then: (await call("focused"))?.name ?? "body", holds: await page.evaluate(() => document.querySelector("main").innerText.includes("north wind")), field: (await call("focused"))?.field ?? false };
      await page.keyboard.press("Escape");
      await wait(300);
      await start();
    }
}

// ---------- the run ----------
const DRAGS = { queue: [["#plot", [120, 0]]], "flat-hunt": [["canvas", [120, 40]]], letters: [["[role=slider]", [-140, 0]]], medicines: [["[role=slider]", [90, 0]]], rehearsal: [[".block:not(.plain)", [0, 70]], [".block.on", [80, 0]], [".sheet", [120, 0]]], "catch-up": [["lf-group", [-160, 0]]], "developer/deck": [["lf-group", [-160, 0]]] };
const began = Date.now();
await start();
report.elements = await call("count");
const tried = new Map();
const done = new Set();
const order = (c) => (c.kind === "field" ? 2 : /tab|deck|lf-btn|hand-over|send/.test(c.sign) ? 1 : 0);
if (args.includes("--drafts")) {
  typedIn.add("drafts");
  await drafts().catch((error) => report.acts.push({ name: "drafts", error: String(error).slice(0, 400), found: [] }));
}
while (!args.includes("--drafts") && done.size < MAX && Date.now() - began < BUDGET) {
  const all = (await call("list")).filter((c) => !ONLY || ONLY.test(`${c.name} ${c.sign}`));
  const ctl = all.filter((c) => !done.has(c.key) && (tried.get(c.sign) ?? 0) < PER).sort((a, b) => (tried.get(a.sign) ?? 0) - (tried.get(b.sign) ?? 0) || order(a) - order(b))[0];
  if (!ctl) break;
  done.add(ctl.key);
  tried.set(ctl.sign, (tried.get(ctl.sign) ?? 0) + 1);
  try {
    if (ctl.kind === "field") await field(ctl);
    else if (ctl.kind === "select") {
      report.acts.push({ key: ctl.key, name: ctl.name, skip: "its list is the browser's own", found: [] });
    } else {
      if (ctl.kind === "slider" && ROUTE !== "keys" && !(finger && !finger.holds)) for (const act of ["drag", "drag-reply", "drag-revise"]) await drag(ctl, act);
      for (const act of ACTS) if ((await one(ctl, act)).gone) break;
    }
  } catch (error) {
    report.acts.push({ key: ctl.key, name: ctl.name, sign: ctl.sign, error: String(error).slice(0, 400), found: [] });
    await page.mouse.up().catch(() => {});
    await page.keyboard.press("Escape").catch(() => {});
    await start();
  }
}
if (!args.includes("--drafts") && ROUTE !== "keys" && !(finger && !finger.holds) && !ONLY && !PLANT)
  for (const [selector, by] of DRAGS[PAGE] ?? [])
    for (const act of ["drag", "drag-reply", "drag-revise"])
      try {
        const [it] = await call("rects", selector);
        if (it) await drag({ key: it.key, name: it.name, sign: selector, kind: "drag" }, act, by);
      } catch (error) {
        report.acts.push({ name: selector, act, error: String(error).slice(0, 300), found: [] });
      }
// What the page shows is what it recorded: a reload shows the same.
try {
  await page.keyboard.press("Escape");
  await page.mouse.move(2, 2);
  await wait(700);
  const shown = await call("settled");
  await start();
  const again = await call("settled");
  report.reload = differ(shown, again).slice(0, 40);
} catch (error) {
  report.reload = String(error).slice(0, 200);
}
report.controls = done.size;
report.seconds = Math.round((Date.now() - began) / 1000);
await page.screencast?.stop().catch(() => {});
for (const s of strips)
  await desk.evaluate(drawStrip, { ...s, shots: s.shots.map((x) => ({ ...x, data: x.data?.toString("base64") })) }).then((d) => writeFileSync(path.join(OUT, s.name), Buffer.from(d, "base64")), () => {});
writeFileSync(path.join(OUT, `${TAG}.json`), `${JSON.stringify(report, null, 1)}\n`);
const all = report.acts.flatMap((a) => a.found);
console.log(`${TAG}: ${done.size} controls, ${report.acts.length} acts, ${report.seconds}s, ${all.length} findings (${all.filter((f) => f.sure).length} sure), ${report.acts.filter((a) => a.error).length} errors`);
await browser.close();
await house.close();
process.exit(0);
