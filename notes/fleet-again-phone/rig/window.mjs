/** One window kept open between commands, as a phone with a keyboard or as a laptop.
 *
 *      node window.mjs <phone|laptop|…> <port> <webkit|chromium> [device]   serves; then
 *      curl -d '{"do":"tap","x":1,"y":2}' localhost:<port>
 *
 * On a phone the bottom 336px is covered while a text field has focus, in any frame: the
 * top window's visualViewport says so, the picture is painted over there, and a touch there
 * is refused. Each tap logs what it landed on. */
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { appendFileSync, readFileSync } from "node:fs";
const require = createRequire(process.env.LEAF + "/package.json");
const { chromium, webkit, devices } = require("playwright");
const [name, port, engine, device] = process.argv.slice(2);
const KEYBOARD = 336;
const phone = Boolean(device);
const context = await { chromium, webkit }[engine].launchPersistentContext(`/root/day/profile-${name}-${engine}`, {
  headless: true,
  ...(phone ? devices[device] : { viewport: { width: 1280, height: 800 } }),
});
await context.addInitScript({ path: process.env.LEAF + "/dev/scripts/person.js" });
if (phone)
  await context.addInitScript(`if (top === window) {
    const { get } = Object.getOwnPropertyDescriptor(VisualViewport.prototype, "height");
    let covered = 0;
    Object.defineProperty(VisualViewport.prototype, "height", { get() { return get.call(this) - covered; } });
    window.__cover = (height) => { if (height === covered) return; covered = height; visualViewport.dispatchEvent(new Event("resize")); };
  }`);
let up = false;
const settle = async (page) => {
  if (!phone) return;
  let now = false;
  for (const frame of page.frames())
    now ||= await frame.evaluate(() => {
      if (!document.hasFocus()) return false;
      let at = document.activeElement;
      while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
      return Boolean(at && at.tagName !== "IFRAME" && (at.isContentEditable || at.tagName === "TEXTAREA" || (at.tagName === "INPUT" && !/^(button|checkbox|radio|range|submit|file)$/.test(at.type))));
    }).catch(() => false);
  if (now !== up) {
    up = now;
    await page.evaluate((h) => window.__cover?.(h), up ? KEYBOARD : 0).catch(() => {});
    await page.waitForTimeout(350);
  }
};
context.pages()[0] ?? (await context.newPage());
const current = () => context.pages().at(-1);
const landed = async (page, x, y) => {
  let frame = page.mainFrame(), at = [x, y], said = "";
  for (let depth = 0; depth < 3; depth++) {
    const handle = await frame.evaluateHandle(([x, y]) => { let e = document.elementFromPoint(x, y); while (e?.shadowRoot) { const i = e.shadowRoot.elementFromPoint(x, y); if (!i || i === e) break; e = i; } return e; }, at).catch(() => null);
    const el = handle?.asElement();
    if (!el) break;
    said = await el.evaluate((e) => { const b = e.closest("button,a,[role],input,leaf-text,lf-option,summary") ?? e; return `${b.tagName.toLowerCase()} “${(b.getAttribute("aria-label") || b.textContent || "").trim().replace(/\s+/g, " ").slice(0, 70)}”`; });
    const inner = await el.contentFrame().catch(() => null);
    if (!inner) break;
    const box = await el.boundingBox();
    at = [x - box.x, y - box.y]; frame = inner;
  }
  return said;
};
const acts = {
  open: async (page, { url }) => void (await page.goto(url)),
  tap: async (page, { x, y }) => {
    if (up && y > page.viewportSize().height - KEYBOARD) return "the keyboard is there";
    const on = await landed(page, x, y);
    await (phone ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
    return on;
  },
  type: (page, { text }) => page.keyboard.type(text, { delay: 25 }),
  press: (page, { key }) => page.keyboard.press(key),
  // The keyboard's own Done, which takes the focus out of the field.
  done: async (page) => { for (const f of page.frames()) await f.evaluate(() => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; if (a && a.tagName !== "IFRAME" && a !== document.body) a.blur(); }).catch(() => {}); },
  // A finger's drag, or the wheel at the laptop.
  drag: async (page, { x, y, dx = 0, dy }) => {
    if (!phone) { await page.mouse.move(x, y); await page.mouse.wheel(-dx, -dy); return; }
    if (engine === "chromium") {
      const cdp = await context.newCDPSession(page);
      const points = (i) => [{ x: x + (dx * i) / 20, y: y + (dy * i) / 20 }];
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(0) });
      for (let i = 1; i <= 20; i++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(i) }); await page.waitForTimeout(12); }
      await page.waitForTimeout(60);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      return cdp.detach().catch(() => {});
    }
    // WebKit under Playwright has no finger drag, so the wheel scrolls what is there.
    await page.mouse.move(x, y); await page.mouse.wheel(-dx, -dy);
  },
  hold: async (page, { x, y }) => {
    const cdp = await context.newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await page.waitForTimeout(700);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  },
  paste: async (page, { file }) => {
    const data = readFileSync(file).toString("base64");
    // The phone's own Paste hands the field a picture from the clipboard.
    for (const f of page.frames()) await f.evaluate((data) => {
      if (!document.hasFocus() || document.activeElement?.tagName === "IFRAME" || document.activeElement === document.body) return;
      let a = document.activeElement; while (a.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const given = new DataTransfer(); given.items.add(new File([bytes], "image.png", { type: "image/png" }));
      a.dispatchEvent(new ClipboardEvent("paste", { clipboardData: given, bubbles: true, cancelable: true, composed: true }));
    }, data);
  },
  back: (page) => page.goBack().then(() => undefined),
  wait: (page, { ms }) => page.waitForTimeout(ms),
  reload: (page) => page.reload().then(() => undefined),
  close: async (page) => { await page.close({ runBeforeUnload: true }); await context.newPage(); },
  closetab: (page) => page.close().then(() => undefined),
  look: () => undefined,
};
createServer(async (request, response) => {
  let said = ""; for await (const part of request) said += part;
  const asked = JSON.parse(said);
  const began = Date.now();
  const out = [];
  try {
    for (const act of Array.isArray(asked) ? asked : [asked]) {
      const page = current();
      const on = await acts[act.do](page, act);
      await settle(current());
      if (act.do === "tap" || act.do === "hold") { out.push(on); appendFileSync(`/root/day/taps-${name}.log`, `${new Date().toISOString().slice(11, 19)} ${act.x},${act.y} ${on}\n`); }
      if (!["look", "wait"].includes(act.do)) await page.waitForTimeout(act.after ?? 500);
    }
    await settle(current());
    const shot = asked.pic ?? asked.at?.(-1)?.pic;
    const path = `/root/day/pics/${shot ?? `${name}-last`}.jpg`;
    await current().screenshot({ path, type: "jpeg", quality: 80, scale: "css" });
    response.end(JSON.stringify({ on: out, keyboard: up, url: current().url().replace(/t=[^&#]+/, "t=…"), ms: Date.now() - began, path }) + "\n");
  } catch (error) { response.end(JSON.stringify({ error: String(error).slice(0, 400), on: out }) + "\n"); }
}).listen(Number(port), "127.0.0.1", () => console.log("up"));
