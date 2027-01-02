// A `leaf-dev probe --journey` module that uses every control of a page's playgrounds and
// reports the small faults a person meets while using them (README.md).
//
//   FAULTS_ROUTE  mouse, keys or touch
//   FAULTS_OUT    the folder for the report and its pictures
//   FAULTS_TAG    the report's name
//   FAULTS_ONLY   a pattern: use only the controls whose name it matches
//   FAULTS_LIMIT  the most controls to use
//   FAULTS_HOLD   how long a press lasts, in ms (160)
//   FAULTS_OFF    1: press, move off the control, and let go there
//
// It reads the page after each frame it draws (`in_page.mjs`), films the window at the
// same time, and judges the two together (`judge.mjs`), so a fault of one frame is found
// and its picture is taken without stopping the page for a screenshot.
import { mkdirSync, writeFileSync } from "node:fs";
import { install } from "./in_page.mjs";
import { judge, says } from "./judge.mjs";

const env = (name, other) => process.env[`FAULTS_${name}`] ?? other;
const ROUTE = env("ROUTE", "mouse");
const OUT = env("OUT", ".tmp/faults");
const TAG = env("TAG", "page");
const LIMIT = Number(env("LIMIT", 400));
const ONLY = env("ONLY", "") ? new RegExp(env("ONLY", ""), "i") : null;
// How often one fault is drawn in a run. The rest name the picture of the first.
const DRAWN = Number(env("DRAWN", 1));

const HOLD = Number(env("HOLD", 160)); // ms a press lasts
const OFF = env("OFF", "") === "1";
const TIP = 720; // ms before Leaf's and most pages' tooltips open

const engineOf = (page) => page.context().browser().browserType().name();

/** Presses a finger down and up. Playwright has only a tap, whose two ends come in one
 *  task, so this asks the browser itself. WebKit's has no finger that stays down. */
async function finger(page) {
  const engine = engineOf(page);
  const point = (x, y) => [{ x: Math.round(x), y: Math.round(y) }];
  if (engine === "chromium") {
    const cdp = await page.context().newCDPSession(page);
    const send = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
    return { holds: true, down: (x, y) => send("touchStart", point(x, y)), move: (x, y) => send("touchMove", point(x, y)), up: () => send("touchEnd", []) };
  }
  const session = engine === "firefox" ? page._connection?.toImpl?.(page)?.delegate?._session : null;
  if (session) {
    let at;
    const send = (type) => session.send("Page.dispatchTouchEvent", { type, touchPoints: at, modifiers: 0 });
    return { holds: true, down: (x, y) => ((at = point(x, y)), send("touchStart")), move: (x, y) => ((at = point(x, y)), send("touchMove")), up: () => send("touchEnd") };
  }
  let at;
  return { holds: false, down: (x, y) => void (at = [x, y]), move: async () => {}, up: () => page.touchscreen.tap(...at) };
}

/** The window's picture at any moment of an act. */
async function film(page) {
  let frames = [];
  await page.screencast.start({ onFrame: ({ data, timestamp }) => void frames.push({ at: timestamp, data }), size: page.viewportSize(), quality: 70, fps: 60 });
  return {
    /** Forget what came before, but for the picture that still stands. */
    cut: () => (frames = frames.slice(-1)),
    frames: () => frames,
    stop: () => page.screencast.stop(),
  };
}

// A reading is made once its frame has drawn, so the film has the frame a little before it.
const LAG = 20;
const moments = (f, rec, frames) => {
  const go = rec.epoch + (rec.marks.find(([, m]) => m === "go")?.[0] ?? 0);
  const [from, until] = [go + f.from, f.until === null ? null : go + f.until];
  const upTo = (t) => frames.findLast((one) => one.at <= t) ?? null;
  // What lasts is drawn as it stands just before the pointer goes.
  const left = rec.marks.find(([, m]) => m === "leave")?.[0];
  const stands = upTo(rec.epoch + (f.kind === "stays" || left === undefined ? rec.ended : left));
  const during = until === null ? null : (frames.findLast((one) => one.at >= from - LAG && one.at < until - LAG) ?? null);
  const out = [
    { says: "before", ms: f.from - 20, frame: upTo(from - LAG - 1) ?? frames[0] },
    until === null ? { says: "and stays", ms: null, frame: stands } : { says: f.phase === "held" ? "while held" : "during", ms: f.from, frame: during },
  ];
  if (until !== null) out.push({ says: "then", ms: f.until, frame: frames.find((one) => one.at >= until - LAG) ?? frames.at(-1) });
  return out;
};

/** Draw a finding's moments side by side, cut round what it is about, as one JPEG. */
const drawStrip = async ({ shots, box, point, size }) => {
  const pad = 70;
  const [W, H] = [Math.min(size[0], Math.max(460, box[2] + 2 * pad)), Math.min(size[1], Math.max(300, box[3] + 2 * pad))];
  const clamp = (v, low, high) => Math.max(low, Math.min(v, high));
  const [X, Y] = [clamp(box[0] + box[2] / 2 - W / 2, 0, size[0] - W), clamp(box[1] + box[3] / 2 - H / 2, 0, size[1] - H)];
  const canvas = document.createElement("canvas");
  const gap = 10;
  canvas.width = shots.length * (W + gap) + gap;
  canvas.height = H + 34;
  const g = canvas.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, canvas.width, canvas.height);
  for (const [i, { says, data }] of shots.entries()) {
    const x = gap + i * (W + gap);
    g.fillStyle = "#111";
    g.font = "600 14px sans-serif";
    g.fillText(says, x, 18);
    if (!data) {
      g.fillText("(no picture caught it)", x + 20, H / 2);
      continue;
    }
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

/** How much a box of the window differs between a fault's moments, as the film shows them:
 *  a mean over its pixels' channels, before against during and before against after. */
const compare = async ({ shots, box, size }) => {
  const g = new OffscreenCanvas(box[2], box[3]).getContext("2d", { willReadFrequently: true });
  const all = [];
  for (const data of shots) {
    const img = new Image();
    img.src = `data:image/jpeg;base64,${data}`;
    await img.decode();
    const k = img.naturalWidth / size[0];
    g.drawImage(img, box[0] * k, box[1] * k, box[2] * k, box[3] * k, 0, 0, box[2], box[3]);
    all.push(g.getImageData(0, 0, box[2], box[3]).data);
  }
  const apart = (a, b) => a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / a.length;
  return [apart(all[0], all[1]), apart(all[0], all[2])].map((n) => Math.round(n * 100) / 100);
};
// Findings that say something left and came back, which the film can contradict: a browser
// may report a value in the middle of a transition, or a place before a stuck box is put
// back, that it never draws.
const RETURNS = new Set(["words", "fade", "jiggle", "paint", "preview-blink", "preview-plays", "preview-held"]);

export async function run(page) {
  mkdirSync(OUT, { recursive: true });
  const engine = engineOf(page);
  const view = page.viewportSize();
  const address = page.url();
  const touch = ROUTE === "touch" ? await finger(page) : null;
  // Firefox's print dialog opens even with no window, and stops the page until it closes.
  const quietly = () => void (window.print = () => {});
  await page.addInitScript(quietly);
  await page.evaluate(quietly);
  await page.evaluate(install);
  const call = (name, ...args) => page.evaluate(([name, args]) => window.faults[name](...args), [name, args]);
  const report = { page: TAG, route: ROUTE, engine, size: view, hold: HOLD, off: OFF, elements: await call("elements"), frames: await call("frames"), holds: touch ? touch.holds : true, controls: 0, acts: [] };
  const camera = await film(page);
  const strips = [];
  const checks = [];
  const drawn = new Map();

  const record = (ctl, rec, found, took) => {
    const frames = camera.frames();
    for (const f of found) {
      f.says = says(f.kind);
      const shots = moments(f, rec, frames);
      // What no picture caught may not have reached the screen.
      if (f.until !== null && f.until > f.from && !shots[1].frame) Object.assign(f, { unseen: true, sure: false });
      if (RETURNS.has(f.kind) && shots.every((s) => s.frame) && f.box) {
        const [l, t] = [Math.max(0, f.box[0] - 4), Math.max(0, f.box[1] - 4)].map(Math.round);
        const box = [l, t, Math.round(Math.min(f.box[2] + 8, rec.size[0] - l)), Math.round(Math.min(f.box[3] + 8, rec.size[1] - t))];
        if (box[2] > 2 && box[3] > 2) checks.push({ f, box, size: rec.size, shots: shots.map((s) => s.frame.data) });
      }
      // A move the film doesn't show is a place the browser reported and never drew.
      if (/^aim-(moves|lost)$/.test(f.kind) && f.until === null && ctl.box && shots.every((s) => s.frame)) {
        const box = [Math.max(0, Math.round(ctl.box[0])), Math.max(0, Math.round(ctl.box[1])), Math.round(ctl.box[2]), Math.round(ctl.box[3])];
        checks.push({ f, box, size: rec.size, shots: [shots[0].frame.data, shots[1].frame.data, shots[1].frame.data] });
      }
      const where = (f.where?.[0] ?? f.by ?? "").toString().replace(/:\d+|#[\w-]+/g, "");
      const sig = [f.kind, f.phase, where, ctl.kind || ctl.type || ctl.tag].join("|");
      const had = drawn.get(sig) ?? [];
      drawn.set(sig, had);
      if (had.length < DRAWN) {
        const name = `${TAG}-${String(strips.length).padStart(3, "0")}-${f.kind}.jpg`;
        const point = ROUTE === "keys" ? null : rec.point;
        const spots = [f.box, point && [...point, 1, 1], f.kind === "covers-preview" ? null : (ctl.box ?? null)].filter(Boolean);
        const [l, t] = [Math.min(...spots.map((b) => b[0])), Math.min(...spots.map((b) => b[1]))];
        const [r, b] = [Math.max(...spots.map((s) => s[0] + s[2])), Math.max(...spots.map((s) => s[1] + s[3]))];
        strips.push({ name, point, size: rec.size, box: spots.length ? [l, t, r - l, b - t] : [0, 0, ...rec.size], shots: shots.map(({ says, ms, frame }) => ({ says: ms === null ? says : `${says}, ${ms} ms`, data: frame?.data })) });
        had.push(name);
      }
      f.picture = had[0];
    }
    const { key, name, setting, tag, type, kind, layout } = ctl;
    report.acts.push({ key, name, setting, tag, type, kind, layout, ms: took, frames: rec.frames, watched: rec.watched, read: rec.ms, worst: rec.worst, found });
  };

  // A page that went elsewhere, or a dialog that won't close, starts again as it was.
  const again = async () => {
    await page.goto(address);
    await page.waitForFunction(() => document.querySelector("lf-playground")?.checkVisibility !== undefined);
    await page.waitForTimeout(1200);
    await page.evaluate(install);
    await page.waitForTimeout(200);
    await call("list");
  };
  /** Put away what an act opened, and say whether focus came back to it. */
  const putAway = async (ctl, stood) => {
    if (page.url().split("#")[0] !== address.split("#")[0]) return void (await again());
    const extra = async () => (await call("open")).filter((key) => !stood.includes(key));
    let open = await extra();
    if (!open.length) return;
    for (let tries = 0; open.length && tries < 2; tries++) {
      // A person's Escape leaves full screen; a scripted one doesn't.
      if (!(await page.evaluate(() => document.fullscreenElement && document.exitFullscreen().then(() => true)))) await page.keyboard.press("Escape");
      await page.waitForTimeout(260);
      open = await extra();
    }
    const back = await call("focused");
    const holds = await call("holds");
    if (open.length) await again();
    return { left: open, back: back?.key === ctl.key, holds };
  };

  /** What every form holds, and the words selected. */
  const settings = () =>
    page.evaluate(() => ({
      values: [...document.querySelectorAll("lf-playground form")].map((f) => new URLSearchParams([...new FormData(f)].map(([k, v]) => [k, String(v)])).toString()).join(" | "),
      picked: String(getSelection() ?? "").trim().slice(0, 80),
    }));
  const leaveBy = async (move, x, y, [X, Y]) => {
    for (let step = 1; step <= 4; step++) {
      await move(x + ((X - x) * step) / 4, y + ((Y - y) * step) / 4);
      await page.waitForTimeout(40);
    }
    await page.waitForTimeout(160);
  };
  const began = Date.now();
  // What moves by itself, such as a clock or a looping animation, is no answer to an act.
  await call("begin", null, { order: [] });
  await page.waitForTimeout(1300);
  await call("end");

  const used = new Set();
  if (ROUTE === "keys") await keys();
  else await points();

  async function points() {
    const away = [view.width - 3, 3];
    let pressed = 0;
    for (;;) {
      const all = (await call("list")).filter((c) => !ONLY || ONLY.test(c.name));
      // A form that isn't ready to send says so, which a full one never shows.
      const ctl = all.find((c) => !used.has(c.key));
      if (!ctl || used.size >= LIMIT) break;
      used.add(ctl.key);
      // A slider's press is its drag, and a field's or a list's does its work as it starts.
      if (OFF && (/^(range|text|number|search|url|email|tel|password|select-one|select-multiple)$/.test(ctl.type) || /^(textarea|select)$/.test(ctl.tag))) continue;
      if (["color", "file", "date", "time"].includes(ctl.type) && !OFF) {
        report.acts.push({ ...ctl, skip: "opens the browser's own picker", found: [] });
        continue;
      }
      const started = Date.now();
      try {
        // Leaf keeps a control where it was pressed for 300 ms, and would undo a scroll
        // that no wheel or finger asked for.
        let spot = await call("reach", ctl.key, { still: true });
        if (spot.far) {
          await page.waitForTimeout(Math.max(0, 420 - (Date.now() - pressed)));
          await call("reach", ctl.key);
          await page.waitForTimeout(60);
          spot = await call("reach", ctl.key);
        }
        if (spot.gone) continue;
        if (spot.hidden) {
          report.acts.push({ ...ctl, ms: Date.now() - started, found: [{ kind: "out-of-reach", sure: true, says: says("out-of-reach"), over: spot.over, box: spot.box }] });
          continue;
        }
        ctl.box = spot.box;
        let { x, y } = spot;
        const slide = async (move, x, y) => {
          const goal = spot.value > 0.5 ? left + wide * 0.25 : left + wide * 0.75;
          const real = spot.rtl ? left + wide - (goal - left) : goal;
          for (let step = 1; step <= 5; step++) {
            await move(x + ((real - x) * step) / 5, y);
            await page.waitForTimeout(40);
          }
          await page.waitForTimeout(100);
          return real;
        };
        const slider = ctl.type === "range";
        const thumb = 9;
        const [left, wide] = [spot.box[0] + thumb, spot.box[2] - 2 * thumb];
        if (slider) x = left + wide * (spot.rtl ? 1 - spot.value : spot.value);
        const stood = await call("open");
        const sat = OFF ? await settings() : null;
        // Just outside the control, and off it along the line a finger doesn't scroll.
        const away_ = [spot.box[0] + spot.box[2] + 14 < view.width ? spot.box[0] + spot.box[2] + 12 : Math.max(2, spot.box[0] - 12), y];
        const before = { holds: await call("holds"), name: (await call("focused"))?.name };
        camera.cut();
        await call("begin", ctl.key, { order: ["down", "up"], touch: Boolean(touch) });
        await call("quiet", 90, 400);
        await call("mark", "go");
        let goal = x;
        if (touch) {
          await touch.down(x, y);
          if (touch.holds) await page.waitForTimeout(HOLD);
          if (slider && touch.holds) goal = await slide(touch.move, x, y);
          if (OFF) await leaveBy(touch.move, x, y, away_);
          await touch.up();
        } else {
          await page.mouse.move(x - 2, y);
          await page.mouse.move(x, y);
          if (ctl.worded && !ctl.opens) await call("quiet", 160, 500);
          else {
            await page.waitForTimeout(TIP);
            await call("quiet", 120, 400);
          }
          await page.mouse.down();
          await page.waitForTimeout(HOLD);
          if (slider) goal = await slide((x, y) => page.mouse.move(x, y), x, y);
          if (OFF) await leaveBy((x, y) => page.mouse.move(x, y), x, y, away_);
          await page.mouse.up();
        }
        pressed = Date.now();
        await page.waitForTimeout(60);
        await call("quiet", 200, 1100);
        if (["text", "number", "textarea", "search", "url", "email", "tel", "password"].includes(ctl.type)) {
          for (const letter of ctl.type === "number" ? ["ArrowUp"] : "ab") await page.keyboard.press(letter);
          await call("quiet", 200, 900);
        }
        if (ctl.tag === "select") {
          // Chromium's list takes keys. The others' are out of reach, so the page hears of
          // the pick as Playwright makes it.
          if (engine === "chromium" && !touch) {
            await page.keyboard.press("ArrowDown");
            await page.keyboard.press("Enter");
          } else {
            const box = await page.evaluateHandle((key) => window.faults.node(key), ctl.key);
            const next = await box.evaluate((e) => (e.selectedIndex + 1) % e.options.length);
            await box.asElement().selectOption({ index: next });
          }
          await call("quiet", 200, 900);
        }
        const at = await call("focused");
        const after = { holds: await call("holds"), at, name: at?.name };
        if (!touch) {
          await call("mark", "leave");
          await page.mouse.move(...away);
          await page.waitForTimeout(120);
          await call("quiet", 120, 600);
        }
        const value = slider ? (await call("reach", ctl.key)).value : null;
        const rec = await call("end");
        const drag = slider && (!touch || touch.holds) ? { value, at: spot.rtl ? 1 - (goal - left) / wide : (goal - left) / wide, step: 0.05 } : slider ? { value: 0, at: 0, step: 1 } : null;
        const found = judge(rec, ctl, { route: ROUTE, engine, before, after, drag });
        if (OFF) {
          // The pointer left by itself, so what it is over now is no fault.
          for (let i = found.length - 1; i >= 0; i--) if (found[i].kind === "aim-lost") found.splice(i, 1);
          const now = await settings();
          const span = { phase: "after", from: HOLD, until: null, box: spot.box };
          if (now.values !== sat.values) found.push({ kind: "off-acts", sure: true, ...span, was: sat.values.slice(0, 300), became: now.values.slice(0, 300) });
          if (now.picked && !sat.picked) found.push({ kind: "off-selects", sure: false, ...span, became: now.picked });
          await page.evaluate(() => getSelection()?.removeAllRanges());
        }
        const took = Date.now() - started;
        const closed = await putAway(ctl, stood);
        if (closed?.holds === "body" && !touch && engine !== "webkit") found.push({ kind: "focus-back", sure: false, phase: "closed", from: 0, until: 0, had: ctl.name });
        record(ctl, rec, found, took);
      } catch (error) {
        report.acts.push({ ...ctl, error: String(error).slice(0, 300), found: [] });
        await page.mouse.up().catch(() => {});
        await again();
      }
    }
  }

  async function keys() {
    /** One key, or a Tab that arrives somewhere, and what came of it. */
    const press = async (key, { arrives = false, from = null } = {}) => {
      const started = Date.now();
      const stood = await call("open");
      const was = await call("focused");
      const before = { holds: await call("holds"), name: was?.name };
      camera.cut();
      await call("begin", arrives ? null : from.key, { keys: true, order: arrives ? [] : ["down", "up"] });
      await call("quiet", 60, 300);
      await call("mark", "go");
      if (arrives) await page.keyboard.press(key);
      else {
        await page.keyboard.down(key);
        await page.waitForTimeout(Math.max(120, HOLD));
        await page.keyboard.up(key);
      }
      await page.waitForTimeout(40);
      const now = await call("focused");
      const slow = now && (now.opens || !now.worded) && arrives;
      if (slow) await page.waitForTimeout(TIP);
      await call("quiet", 170, 1000);
      const at = await call("focused");
      const after = { holds: await call("holds"), at, name: at?.name };
      const rec = await call("end");
      return { rec, before, after, stood, took: Date.now() - started };
    };
    for (let playground = 0; await call("before", playground); playground++) {
      let dated = null;
      let last = null;
      for (let stops = 0; stops < LIMIT; stops++) {
        const { rec, after, stood, took } = await press("Tab", { arrives: true });
        const ctl = after.at;
        if (!ctl) {
          // WebKit's Tab can leave for the page's start with controls still to come, so the
          // walk goes on once from where it was.
          const again = last;
          last = null;
          if (again && (await call("resume", again, [...used]))) continue;
          break;
        }
        if (ctl.iframe) {
          // What a live sample holds is its own page's.
          report.acts.push({ key: ctl.key, tag: "iframe", skip: "a live sample's own page", found: [] });
          const passed = await call("before", playground + 1);
          if (!passed) break;
          playground++;
          continue;
        }
        if (used.has(`tab ${ctl.key}`)) {
          // A date or time takes a Tab for each of its parts.
          if (ctl.key === dated) continue;
          break;
        }
        dated = /^(date|time|datetime-local|month|week)$/.test(ctl.type) ? ctl.key : null;
        used.add(`tab ${ctl.key}`);
        ctl.box = ctl.place;
        const found = judge(rec, ctl, { route: "keys", engine, before: {}, after: null }).filter((f) => f.kind !== "others-move" && f.kind !== "aim-moves");
        const span = { phase: "arriving", from: 30, until: null, box: ctl.place };
        if (!ctl.clear || !ctl.inView) found.push({ kind: "focus-hidden", sure: true, ...span, inView: ctl.inView, over: ctl.over });
        const start = rec.start[ctl.key];
        const scrolls = rec.facts.scroll?.length > 1;
        if (start && scrolls && start[1] >= 60 && start[1] + start[3] <= view.height - 110 && ctl.clear && Math.abs(start[1] - ctl.place[1]) > 12)
          found.push({ kind: "scrolls", sure: false, ...span, by: start[1] - ctl.place[1] });
        if (!ONLY || ONLY.test(ctl.name)) record({ ...ctl, kind: ctl.kind || "", stop: true }, rec, found, took);
        const act = { radio: "ArrowDown", range: "ArrowRight", number: "ArrowUp", "select-one": "ArrowDown", text: "a", textarea: "a", search: "a" }[ctl.type] ?? (["BUTTON", "SUMMARY"].includes(ctl.tag.toUpperCase()) || ctl.type === "checkbox" ? "Space" : null);
        if (!act || (ONLY && !ONLY.test(ctl.name) && ctl.type !== "radio")) continue;
        // Arrows go round a radio group, one press for each option.
        let on = ctl;
        for (let turn = 0; turn < (ctl.type === "radio" ? 12 : 1); turn++) {
          const one = await press(act, { from: on });
          const lands = one.after.at;
          const moves = ctl.type === "radio";
          // WebKit's arrows stop at a group's last option, and there scroll the page.
          if (moves && lands?.key === on.key) break;
          const of = { ...(moves && lands ? lands : on), box: (moves && lands ? lands : on).place, moves };
          const marks = judge(one.rec, of, { route: "keys", engine, before: one.before, after: one.after });
          const closed = await putAway(on, one.stood);
          if (closed && !closed.back && on.kind !== "submit") marks.push({ kind: "focus-back", sure: true, phase: "closed", from: 0, until: 0, had: on.name, to: closed.holds });
          if (!ONLY || ONLY.test(of.name)) record(of, one.rec, marks, one.took);
          if (!moves || !lands || lands.key === ctl.key || used.has(`arrow ${lands.key}`)) break;
          used.add(`arrow ${lands.key}`);
          on = lands;
        }
        // A press that took the control away leaves nowhere to Tab on from.
        // A form sent unfinished takes focus back to a field the walk has passed.
        last = on.key;
        const holds = await call("holds");
        if (holds === "body" || (ctl.kind === "submit" && holds !== ctl.key)) await call("resume", ctl.key, [...used]);
      }
    }
  }

  report.seconds = Math.round((Date.now() - began) / 100) / 10;
  await camera.stop().catch(() => {});
  report.controls = new Set(report.acts.map((a) => a.key)).size;
  const spent = report.acts.filter((a) => a.ms);
  report.perControl = Math.round(spent.reduce((n, a) => n + a.ms, 0) / Math.max(1, spent.length));
  const desk = await page.context().newPage();
  for (const strip of strips)
    writeFileSync(`${OUT}/${strip.name}`, Buffer.from(await desk.evaluate(drawStrip, { ...strip, shots: strip.shots.map((s) => ({ ...s, data: s.data?.toString("base64") })) }), "base64"));
  for (const { f, shots, ...rest } of checks) {
    const [during, then] = await desk.evaluate(compare, { ...rest, shots: shots.map((d) => d.toString("base64")) });
    f.drew = [during, then];
    // Words may return beside something else that changed for good. The rest must go back.
    if (during < 0.3 || (/fade|jiggle|paint/.test(f.kind) && then >= during)) Object.assign(f, { unseen: true, sure: false });
  }
  await desk.close();
  // `probe` then waits for hover to catch up with the pointer, which WebKit's taps leave behind.
  await page.mouse.move(view.width - 3, 3);
  writeFileSync(`${OUT}/${TAG}.json`, `${JSON.stringify(report, null, 1)}\n`);
  const all = report.acts.flatMap((a) => a.found);
  return { controls: report.controls, acts: report.acts.length, seconds: report.seconds, perControl: report.perControl, sure: all.filter((f) => f.sure).length, unsure: all.filter((f) => !f.sure).length, errors: report.acts.filter((a) => a.error).length };
}
