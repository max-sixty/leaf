// The recorder's hands outside a playground: Fleet's controls, and change arriving while one
// of them is pressed.
//
// `in_page.mjs` and `judge.mjs` are used as they stand. `readerFor` points the first at
// `<lf-fleet>` in place of a playground and adds `keyOf`, so an act can name any element, and
// `took`, which says what each press began on, and what the click that followed went to.
// `press` makes one act of a mouse, a key or a finger, with `during` landing at given moments
// of it, and gives back the record, its findings, what was aimed at and what was taken.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium, firefox, webkit } from "playwright-core";
import { at as at_, judge, says } from "./judge.mjs";

const swap = (text, from, to) => {
  if (!text.includes(from)) throw new Error(`in_page.mjs no longer holds: ${from}`);
  return text.replace(from, () => to);
};
/** `in_page.mjs`'s reader for the controls of `host`, as source to evaluate in a page. */
export const readerFor = (host) => {
  // Its text rather than the function's, which Bun writes anew.
  let t = readFileSync(new URL("./in_page.mjs", import.meta.url), "utf8").split("export const install = ")[1].trim().replace(/;$/, "");
  t = swap(t, `const HOST = "lf-playground"`, `const HOST = ${JSON.stringify(host)}`);
  // Every part but a tooltip is the page's own, read for its words, paint and place.
  t = swap(t, `e.closest(FLOATS) || e.closest("[popover]") ? "float" : inForm(e) && (layoutOf(e) || e.closest(SETTING)) ? "form" : "preview"`, `e.closest(".lf-tooltip, .lf-preview, [role=tooltip]") ? "float" : "form"`);
  t = swap(t, `&& !e.closest("[popover]")`, `&& (!e.closest("[popover]") || e.closest(":popover-open"))`);
  t = swap(t, `if (!p.matches("form, [data-lf-scroll]")) continue;`, `if (!/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowY)) continue;`);
  t = swap(t, `window.faults = {`, `const where = (e) => {
      if (!e?.closest) return null;
      const c = controlAt(e) ?? e.closest("a");
      const row = e.closest("[data-lf-glide]");
      const k = c && !c.contains(row) ? c : null;
      return { control: k ? nameOf(k) : null, row: row ? tidy(row.querySelector(".lf-fleet-row-title, .lf-row-main, .lf-fleet-asks-open, h2")?.textContent ?? row.innerText) : null, key: row?.dataset.lfGlide ?? null, in: e.closest("[popover]") ? "menu" : e.closest("dialog") ? "dialog" : e.localName === "iframe" ? "frame" : null };
    };
    const took = [];
    for (const type of ["pointerdown", "pointerup", "click", "contextmenu"])
      addEventListener(type, (event) => took.push({ type, t: Math.round(clock()), ...where(event.target) }), { capture: true, passive: true });
    window.faults = {
      took: () => took.splice(0),
      whereAt: (x, y) => where(document.elementFromPoint(x, y)),
      keyOf(e) {
        const c = controlAt(e) ?? e;
        const key = keys.get(c) ?? pathOf(c);
        keys.set(c, key);
        known.set(key, c);
        return { ...facts(c, key), row: where(c)?.row };
      },`);
  return `(${t})()`;
};

export const ENGINES = { chromium, firefox, webkit };
export const DESK = { width: 1440, height: 900 };
export const PHONE = { width: 390, height: 844 };
export const contextFor = (browser, phone) => browser.newContext(phone ? { viewport: PHONE, hasTouch: true, ...(browser.browserType().name() !== "firefox" && { isMobile: true }), deviceScaleFactor: 1 } : { viewport: DESK });

export const call = (page, name, ...args) => page.evaluate(([name, args]) => window.faults[name](...args), [name, args]);

/** Put the reader in a page and its camera on it. */
export async function watch(page, host = "lf-fleet") {
  await page.evaluate(readerFor(host));
  let frames = [];
  await page.screencast.start({ onFrame: ({ data, timestamp }) => void frames.push({ at: timestamp, data }), size: page.viewportSize(), quality: 70, fps: 60 });
  await call(page, "begin", null, { order: [] });
  await page.waitForTimeout(700);
  await call(page, "end");
  return { cut: () => (frames = frames.slice(-1)), frames: () => frames, stop: () => page.screencast.stop().catch(() => {}) };
}

/** A finger that stays down. WebKit's has only a tap, so what should land while it is down
 *  lands just before. */
export async function finger(page) {
  const engine = page.context().browser().browserType().name();
  if (engine !== "chromium") return { holds: false, down: async (x, y) => void (page.tapAt = [x, y]), move: async () => {}, up: () => page.touchscreen.tap(...page.tapAt) };
  const cdp = (page.cdp ??= await page.context().newCDPSession(page));
  const send = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  const at = (x, y) => [{ x: Math.round(x), y: Math.round(y) }];
  return { holds: true, down: (x, y) => send("touchStart", at(x, y)), move: (x, y) => send("touchMove", at(x, y)), up: () => send("touchEnd", []) };
}

const wait = (ms) => new Promise((done) => setTimeout(done, Math.max(0, ms)));

/** One act on `aim`, a locator. `style` is hold, off or twice; `lead` is how long the pointer
 *  rests on the control before the press; `before` runs `early` ms before the press and
 *  `during` at `at` ms into it. */
export async function press(page, camera, aim, { route = "mouse", style = "hold", hold = 700, lead = 760, key = "Enter", before = null, early = 200, during = null, at = 200, spot = null, after = 600 } = {}) {
  const started = Date.now();
  const handle = await aim.elementHandle({ timeout: 4000 });
  if (route !== "keys") await handle.scrollIntoViewIfNeeded();
  const ctl = await page.evaluate((e) => window.faults.keyOf(e), handle);
  const b = await handle.boundingBox();
  ctl.box = [b.x, b.y, b.width, b.height];
  const [x, y] = spot ? [b.x + spot[0], b.y + spot[1]] : [b.x + Math.min(b.width / 2, 90), b.y + b.height / 2];
  const engine = page.context().browser().browserType().name();
  const stood = { holds: await call(page, "holds"), name: (await call(page, "focused"))?.name };
  await call(page, "took");
  camera.cut();
  const touch = route === "touch" ? await finger(page) : null;
  const keys = route === "keys";
  await call(page, "begin", ctl.key, { order: style === "twice" ? ["down", "up", "down2"] : ["down", "up"], touch: Boolean(touch), keys });
  await page.waitForTimeout(60);
  await call(page, "mark", "go");
  const way = touch ? { down: () => touch.down(x, y), up: () => touch.up() } : keys ? { down: () => page.keyboard.down(key), up: () => page.keyboard.up(key) } : { down: () => page.mouse.down(), up: () => page.mouse.up() };
  if (!touch && !keys) {
    await page.mouse.move(x - 2, y);
    await page.mouse.move(x, y);
  }
  await wait(touch || keys ? 80 : lead);
  const aimed = keys ? null : await call(page, "whereAt", x, y);
  if (before) {
    const t = Date.now();
    await before();
    await wait(early - (Date.now() - t));
  }
  const presses = style === "twice" ? 2 : 1;
  for (let n = 0; n < presses; n++) {
    await way.down();
    const t = Date.now();
    if (style !== "twice") {
      if (during) {
        await wait(at);
        await during();
      }
      if (!touch || touch.holds) await wait(hold - (Date.now() - t));
    } else await wait(40);
    if (style === "off") {
      const [ox, oy] = [x, y + 130 < page.viewportSize().height ? y + 130 : y - 130];
      if (touch) await touch.move(ox, oy);
      else await page.mouse.move(ox, oy, { steps: 4 });
      await wait(160);
    }
    await way.up();
    if (presses > 1) await wait(70);
  }
  await wait(80);
  await call(page, "quiet", 250, after + 900).catch(() => {});
  const gone = await page.evaluate(() => !window.faults).catch(() => true);
  if (gone) return { ctl, gone: true, found: [] };
  const now = await call(page, "focused");
  const ended = { holds: await call(page, "holds"), at: now, name: now?.name };
  const rec = await call(page, "end");
  const events = await call(page, "took");
  let found = judge(rec, ctl, { route, engine, before: stood, after: style === "off" ? null : ended });
  // The act itself took the pointer off the control, and on to what it then points at.
  if (style === "off") found = found.filter((f) => !["aim-lost", "taken-away", "stays", "covers", "covers-aim"].includes(f.kind));
  // A hover's button, which has no words, comes and goes with the pointer.
  found = found.filter((f) => !(f.kind === "words" && ![...f.was, ...f.became].length));
  // A press that puts its control away, as a pick does in a phone's drawer, hides where it
  // stood at the end, so this asks of the press itself.
  const markAt = (m) => rec.marks.find(([, n]) => n === m)?.[0];
  const boxAt = (t) => at_(rec.facts.target, t)?.split(",").map(Number) ?? [];
  const slid = (a, b) => [0, 1].map((i) => Math.round(boxAt(b)[i] - boxAt(a)[i]) || 0);
  const [go, down, up] = ["go", "down", "up"].map(markAt);
  const slides = { aiming: slid(go, down - 1), held: slid(down - 1, up - 1) };
  const far = (d) => Math.max(...d.map(Math.abs)) >= 2;
  if (far(slides.held) && !found.some((f) => f.kind === "aim-moves" || f.kind === "aim-lost")) found.push({ kind: "aim-moves", sure: true, phase: "held", by: slides.held, from: down - go, until: null });
  for (const f of found) f.says = says(f.kind);
  const clicks = events.filter((e) => e.type === "click");
  return { ctl, style, route, aimed: aimed ?? { control: ctl.name, row: ctl.row }, down: events.find((e) => e.type === "pointerdown") ?? null, clicks, slides, focus: [stood.holds, ended.holds], found, rec, ms: Date.now() - started, frames: camera.frames(), point: keys ? null : [x, y] };
}

/** The moments of an act side by side, as one JPEG, cut to `box`. */
export async function strip(desk, name, shots, { box, point = null, size }) {
  const data = await desk.evaluate(
    async ({ shots, box: [X, Y, W, H], point, size }) => {
      const gap = 10;
      const c = document.createElement("canvas");
      c.width = shots.length * (W + gap) + gap;
      c.height = H + 34;
      const g = c.getContext("2d");
      g.fillStyle = "#fff";
      g.fillRect(0, 0, c.width, c.height);
      for (const [i, { says, data }] of shots.entries()) {
        const x = gap + i * (W + gap);
        g.fillStyle = "#111";
        g.font = "600 13px sans-serif";
        g.fillText(says, x, 18);
        const img = new Image();
        img.src = `data:image/jpeg;base64,${data}`;
        await img.decode();
        const k = img.naturalWidth / size[0];
        g.drawImage(img, X * k, Y * k, W * k, H * k, x, 26, W, H);
        g.strokeStyle = "#bbb";
        g.strokeRect(x + 0.5, 26.5, W - 1, H - 1);
        if (!point) continue;
        g.strokeStyle = "#e0127c";
        g.lineWidth = 2;
        g.beginPath();
        g.arc(x + point[0] - X, 26 + point[1] - Y, 7, 0, 7);
        g.stroke();
        g.lineWidth = 1;
      }
      return c.toDataURL("image/jpeg", 0.82).split(",")[1];
    },
    { shots: shots.filter((s) => s.data).map((s) => ({ says: s.says, data: Buffer.from(s.data).toString("base64") })), box, point, size: [size.width, size.height] },
  );
  writeFileSync(name, Buffer.from(data, "base64"));
}

/** The film at the press, just before its release, and at its end. */
export const momentsOf = (act) => {
  const { rec, frames } = act;
  const upTo = (t) => (frames.findLast((f) => f.at <= rec.epoch + t) ?? frames[0])?.data;
  const mark = (m) => rec.marks.find(([, n]) => n === m)?.[0];
  const [down, up] = [mark("down") ?? 0, mark("up") ?? 0];
  return [
    { says: "aiming", data: upTo(mark("go") + (down - mark("go") < 600 ? 20 : 150)) },
    { says: "press", data: upTo(down + 30) },
    { says: `held, ${up - down} ms`, data: upTo(up - 20) },
    { says: "after", data: upTo(rec.ended) },
  ];
};
export const slim = ({ rec, frames, ...act }) => ({ ...act, marks: rec?.marks, frames: rec?.frames, watched: rec?.watched, worst: rec?.worst, hit: rec?.facts?.hit });
export const outTo = (dir) => (mkdirSync(dir, { recursive: true }), dir);
