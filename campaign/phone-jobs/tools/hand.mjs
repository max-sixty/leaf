// One person's window, kept open between commands, moved only as a hand could.
//   node hand.mjs open NAME phone|desk URL DIR   (stays running; start it in the background)
//   node hand.mjs NAME COMMAND ...               (one act; prints the picture that follows it)
// Positions are pixels of the latest picture. DIR gets NNN.jpg and log.jsonl.
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const require = createRequire(path.join(root, "package.json"));
const PORTS = process.env.HAND_PORTS ?? "/tmp/hand";
const KEYBOARD = 336; // CSS px at the foot of the phone's window
const SCALE = { phone: 2, desk: 1 };
const argv = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (argv[0] !== "open") {
  const [name, ...rest] = argv;
  const port = fs.readFileSync(`${PORTS}/${name}`, "utf8");
  const req = http.request(
    { host: "127.0.0.1", port, method: "POST" },
    (res) => res.pipe(process.stdout),
  );
  req.on("error", (e) => console.log("the window is closed:", e.message));
  req.end(JSON.stringify(rest));
} else {
  const [, name, kind, url, dir] = argv;
  const { chromium, devices } = require("playwright");
  const sharp = createRequire(
    path.join(root, "node_modules/.pnpm/sharp@0.35.5_@types+node@26.6.12/node_modules/sharp/package.json"),
  )("sharp");
  const phone = kind === "phone";
  const S = SCALE[kind];
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(PORTS, { recursive: true });
  const browser = await chromium.launch();
  const context = await browser.newContext(
    phone
      ? { ...devices["iPhone 15"], deviceScaleFactor: 2, permissions: ["clipboard-read", "clipboard-write"] }
      : { viewport: { width: 1440, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] },
  );
  await context.addInitScript({ path: path.join(root, "dev/scripts/person.js") });
  // Keeps every shadow root, closed ones too, so the keyboard knows what has focus.
  await context.addInitScript(`(() => {
    const roots = new WeakMap(), attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init) { const r = attach.call(this, init); roots.set(this, r); return r; };
    window.__deep = () => {
      let at = document.activeElement;
      while (at) { const r = roots.get(at) ?? at.shadowRoot; if (r?.activeElement) at = r.activeElement; else break; }
      return at;
    };
    window.__types = () => {
      const at = window.__deep();
      if (!at) return false;
      if (at.isContentEditable || at.matches("textarea")) return true;
      return at.matches("input") && !/^(button|checkbox|radio|range|submit|reset|file|color|image)$/.test(at.type);
    };
    const caret = () => {
      const at = window.__deep();
      if (!at || !window.__types()) return null;
      if (at.matches("input, textarea")) return { text: at.value, o: at.selectionStart, flat: at.selectionStart === at.selectionEnd, set: (a, b) => at.setSelectionRange(a, b) };
      const s = at.getRootNode().getSelection?.() ?? getSelection();
      const n = s?.anchorNode;
      if (n?.nodeType !== 3) return null;
      return { text: n.data, o: s.anchorOffset, flat: s.isCollapsed, set: (a, b) => s.setBaseAndExtent(n, a, n, b) };
    };
    const ends = (c) => { let a = c.o, b = c.o; while (a > 0 && /[\\p{L}\\p{N}’']/u.test(c.text[a - 1])) a--; while (b < c.text.length && /[\\p{L}\\p{N}’']/u.test(c.text[b])) b++; return [a, b]; };
    window.__snap = () => { const c = caret(); if (!c?.flat) return; const [a, b] = ends(c); const to = c.o - a < b - c.o ? a : b; if (to !== c.o) c.set(to, to); };
    // The handles of a selection inside a text being edited, which may stand in a shadow root.
    window.__drag = (end, x, y) => {
      const at = window.__deep();
      if (!at || !window.__types() || at.matches("input, textarea")) return false;
      const root = at.getRootNode(), s = root.getSelection?.() ?? getSelection();
      const to = document.caretPositionFromPoint(x, y, root.host ? { shadowRoots: [root] } : undefined);
      if (!s || s.isCollapsed || !to) return false;
      const a = [s.anchorNode, s.anchorOffset], f = [s.focusNode, s.focusOffset];
      const back = (a[0].compareDocumentPosition(f[0]) & 2) || (a[0] === f[0] && a[1] > f[1]);
      const [from, till] = back ? [f, a] : [a, f];
      s.setBaseAndExtent(...(end === "start" ? till : from), to.offsetNode, to.offset);
      return true;
    };
    window.__paragraph = () => { const c = caret(); if (!c) return; let a = c.o, b = c.o; while (a > 0 && c.text[a - 1] !== "\\n") a--; while (b < c.text.length && c.text[b] !== "\\n") b++; c.set(a, b); };
    window.__word = () => { const c = caret(); if (!c) return; const [a, b] = ends(c); c.set(a, b); };
    // As an iPhone does: the words being typed stand above the keyboard, if the page scrolls.
    window.__reveal = (room) => {
      const at = window.__deep();
      if (!at) return;
      for (let e = at; e; e = e.assignedSlot ?? e.parentElement ?? e.getRootNode().host)
        if (getComputedStyle(e).position === "fixed") return;
      const s = at.getRootNode().getSelection?.() ?? getSelection();
      let b = at.getBoundingClientRect();
      if (at.isContentEditable && s?.rangeCount) { const r = s.getRangeAt(0).getBoundingClientRect(); if (!r.height) return; b = r; }
      if (b.bottom > room || b.top < 0) scrollBy({ top: (b.top + Math.min(b.height, 40) / 2) - room / 2, behavior: "instant" });
    };
  })()`);
  if (phone) {
    const { OVERLAID_KEYBOARD } = await import(path.join(root, "tests/e2e/browser/on-screen-keyboard.ts")).catch(() => ({}));
    const src = OVERLAID_KEYBOARD ??
      /OVERLAID_KEYBOARD = `([\s\S]*?)`;/.exec(fs.readFileSync(path.join(root, "tests/e2e/browser/on-screen-keyboard.ts"), "utf8"))[1];
    await context.addInitScript(src);
  }
  let page = await context.newPage();
  context.on("page", (p) => { page = p; });
  const problems = [];
  context.on("weberror", (e) => problems.push(String(e.error())));
  const log = (row) => fs.appendFileSync(`${dir}/log.jsonl`, JSON.stringify(row) + "\n");
  const began = Date.now();
  let shots = 0;
  let up = false;
  let held = null; // the finger's CDP session
  const cdpOf = async () => {
    if (held?.page !== page) held = { page, cdp: await context.newCDPSession(page) };
    return held.cdp;
  };
  const inFrames = async (code) => {
    for (const f of page.frames()) {
      const v = await f.evaluate(code).catch(() => null);
      if (v) return f;
    }
    return null;
  };
  const keyboard = async (typed) => {
    if (!phone) return;
    const at = await inFrames("window.__types?.()");
    const rose = Boolean(at) && !up;
    if (Boolean(at) !== up) {
      up = Boolean(at);
      await page.evaluate((h) => window.__cover?.(h), up ? KEYBOARD : 0).catch(() => {});
      await sleep(350);
    }
    // The phone brings the caret into sight as the keyboard rises and as words are typed,
    // and lets a finger scroll it away.
    if (rose || (up && typed)) await at.evaluate((room) => window.__reveal(room), 659 - KEYBOARD).catch(() => {});
  };
  let keys = null;
  const drawn = async () => {
    if (keys) return keys;
    const w = 393 * S, h = KEYBOARD * S;
    const rows = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#d1d4da"/><text x="${w - 90}" y="56" font-size="30" font-family="sans-serif" fill="#0a60ff">Done</text>`;
    rows.forEach((r, i) => [...r].forEach((c, j) => {
      const cw = w / 10, x = j * cw + (10 - r.length) * cw / 2, y = 90 + i * 108;
      svg += `<rect x="${x + 5}" y="${y}" width="${cw - 10}" height="88" rx="10" fill="#fff"/><text x="${x + cw / 2}" y="${y + 58}" font-size="40" text-anchor="middle" font-family="sans-serif">${c}</text>`;
    }));
    svg += `<rect x="200" y="414" width="${w - 400}" height="88" rx="10" fill="#fff"/><rect x="${w - 190}" y="414" width="180" height="88" rx="10" fill="#b3b7bf"/><text x="${w - 100}" y="470" font-size="32" text-anchor="middle" font-family="sans-serif">return</text></svg>`;
    return (keys = await sharp(Buffer.from(svg)).png().toBuffer());
  };
  const look = async (typed) => {
    await keyboard(typed);
    shots += 1;
    const file = `${dir}/${String(shots).padStart(3, "0")}.jpg`;
    let shot = await page.screenshot({ type: "png", scale: phone ? "device" : "css", caret: "initial", timeout: 20000 });
    let image = sharp(shot);
    if (up) image = image.composite([{ input: await drawn(), left: 0, top: (659 - KEYBOARD) * S }]);
    await image.jpeg({ quality: 72 }).toFile(file);
    return file;
  };
  const P = (a, b) => [Number(a) / S, Number(b) / S];
  const frameAt = async ([x, y]) => {
    for (const frame of page.frames().slice(1)) {
      const box = await (await frame.frameElement().catch(() => null))?.boundingBox();
      if (box && x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height && (await (await frame.frameElement()).isVisible()))
        return { frame, dx: box.x, dy: box.y };
    }
    return { frame: page.mainFrame(), dx: 0, dy: 0 };
  };
  const covered = (y) => phone && up && y > 659 - KEYBOARD;
  const swipe = async ([x1, y1], [x2, y2], flick) => {
    const cdp = await cdpOf();
    const t0 = Date.now() / 1000;
    const touch = (type, pts, t) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y]) => ({ x, y })), timestamp: t });
    await touch("touchStart", [[x1, y1]], t0);
    const n = 10;
    for (let i = 1; i <= n; i++) { await touch("touchMove", [[x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n]], t0 + i * 0.016); await sleep(12); }
    await touch("touchEnd", [], t0 + (flick ? 0.17 : 1.2));
    await sleep(flick ? 1100 : 250);
  };
  const acts = {
    look: async () => {},
    wait: async (s) => sleep(Math.min(Number(s) || 5, 60) * 1000),
    type: async (...t) => phone && !up ? "no keyboard is up: tap a field first" : page.keyboard.type(t.join(" "), { delay: 8 }),
    back: async () => { await page.goBack({ timeout: 8000 }).catch(() => {}); },
    reload: async () => { await page.reload(); await sleep(1500); },
    ...(phone
      ? {
          tap: async (x, y) => {
            const at = P(x, y);
            if (covered(at[1])) {
              if (at[1] < 659 - KEYBOARD + 40 && at[0] > 330) return acts.done();
              return "that is the keyboard: use type, return, backspace or done";
            }
            const was = await inFrames("window.__types?.()");
            await page.touchscreen.tap(...at);
            // An iPhone puts the caret at the nearer end of the word touched.
            await sleep(60);
            await (was ?? (await inFrames("window.__types?.()")))?.evaluate("window.__snap()").catch(() => {});
          },
          tripletap: async (x, y) => {
            const said = await acts.doubletap(x, y);
            if (said) return said;
            await (await inFrames("window.__types?.()"))?.evaluate("window.__paragraph()").catch(() => {});
          },
          doubletap: async (x, y) => {
            const at = P(x, y);
            if (covered(at[1])) return "that is the keyboard";
            const field = await inFrames("window.__types?.()");
            await page.touchscreen.tap(...at);
            await sleep(90);
            if (field) await field.evaluate("window.__word()").catch(() => {});
            else await page.touchscreen.tap(...at);
          },
          swipe: async (a, b, c, d) => {
            if (covered(P(a, b)[1])) return "your finger is on the keyboard";
            await swipe(P(a, b), P(c, d), false);
          },
          flick: async (way = "up") => {
            const foot = up ? 260 : 440, head = up ? 110 : 250;
            if (way === "up") await swipe([200, foot], [200, head], true);
            else await swipe([200, head], [200, foot], true);
          },
          // A long press picks a word, as the phone does; the rest of a drag is the phone's
          // own selection, which emulation leaves out, so it is set to whole words here.
          hold: async (x1, y1, x2, y2) => {
            let a = P(x1, y1);
            if (covered(a[1])) return "that is the keyboard";
            const { frame, dx, dy } = await frameAt(a);
            const nudge = await frame.evaluate(([x, y]) => {
              const at = (x) => { const r = document.caretRangeFromPoint(x, y), t = r?.startContainer; return t?.nodeType === 3 ? t.data[r.startOffset] : undefined; };
              if (at(x) === undefined || /\S/.test(at(x))) return 0;
              for (const d of [5, -5, 9, -9]) if (/\S/.test(at(x + d) ?? " ")) return d;
              return 0;
            }, [a[0] - dx, a[1] - dy]).catch(() => 0);
            a = [a[0] + nudge, a[1]];
            const field = await inFrames("window.__types?.()");
            const cdp = await cdpOf();
            await cdp.send("Emulation.setEmitTouchEventsForMouse", { enabled: true, configuration: "mobile" });
            const send = (type, [x, y]) => cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: 1, clickCount: 1 }).catch(() => {});
            void send("mousePressed", a);
            await sleep(900);
            void send("mouseReleased", a);
            await sleep(300);
            await cdp.send("Emulation.setEmitTouchEventsForMouse", { enabled: false });
            if (field && (await inFrames("window.__types?.()"))) await field.evaluate("window.__word()").catch(() => {});
            if (x2 !== undefined) return acts.handle("end", x2, y2);
          },
          handle: async (end, x, y) => {
            const at = P(x, y);
            const { frame, dx, dy } = await frameAt(at);
            if (await frame.evaluate((a) => window.__drag(...a), [end, at[0] - dx, at[1] - dy]).catch(() => false)) return;
            const ok = await frame.evaluate(([end, x, y]) => {
              const s = getSelection(), to = document.caretRangeFromPoint(x, y);
              if (!s.rangeCount || s.isCollapsed || !to) return false;
              const r = s.getRangeAt(0), node = to.startContainer;
              let o = to.startOffset;
              if (node.nodeType === 3) {
                if (end === "start") while (o > 0 && /\S/.test(node.data[o - 1])) o--;
                else while (o < node.data.length && /\S/.test(node.data[o])) o++;
              }
              if (end === "start") s.setBaseAndExtent(r.endContainer, r.endOffset, node, o);
              else {
                const back = document.createRange(); back.setStart(node, o);
                if (back.compareBoundaryPoints(Range.START_TO_START, r) < 0) s.setBaseAndExtent(r.endContainer, r.endOffset, node, o);
                else s.setBaseAndExtent(r.startContainer, r.startOffset, node, o);
              }
              return true;
            }, [end, at[0] - dx, at[1] - dy]).catch(() => false);
            if (!ok) return "nothing was selected there, so there is no handle to drag";
          },
          return: async () => up ? page.keyboard.press("Enter") : "no keyboard is up",
          backspace: async (n = 1) => { if (!up) return "no keyboard is up"; for (let i = 0; i < n; i++) await page.keyboard.press("Backspace"); },
          done: async () => { await (await inFrames("window.__types?.()"))?.evaluate("window.__deep().blur()"); },
        }
      : {
          click: async (x, y) => page.mouse.click(...P(x, y)),
          dblclick: async (x, y) => page.mouse.dblclick(...P(x, y)),
          move: async (x, y) => page.mouse.move(...P(x, y), { steps: 6 }),
          drag: async (a, b, c, d) => { await page.mouse.move(...P(a, b), { steps: 4 }); await page.mouse.down(); await page.mouse.move(...P(c, d), { steps: 12 }); await page.mouse.up(); },
          altdrag: async (a, b, c, d) => { await page.keyboard.down("Alt"); await acts.drag(a, b, c ?? a, d ?? b); await page.keyboard.up("Alt"); },
          wheel: async (dy) => { await page.mouse.wheel(0, Number(dy)); await sleep(300); },
          press: async (key, n = 1) => { for (let i = 0; i < n; i++) await page.keyboard.press(key); },
        }),
  };
  const HELP = phone
    ? "look | tap X Y | doubletap X Y (in a text being edited, selects the word) | tripletap X Y (selects the paragraph) | flick up|down (moves the page about a screen) | swipe X1 Y1 X2 Y2 (slow drag) | hold X Y [X2 Y2] (long press selects a word, then drag on to select more; also in a text being edited) | handle start|end X Y (drag an end of the selection) | type WORDS | return | backspace [N] | done (puts the keyboard away) | back | reload | wait SECONDS"
    : "look | click X Y | dblclick X Y | move X Y | drag X1 Y1 X2 Y2 | altdrag X1 Y1 [X2 Y2] | wheel DY | press KEY [N] (Enter, Escape, Control+z, PageDown, c, q …) | type WORDS | back | reload | wait SECONDS";
  const run = async ([act, ...args]) => {
    const t = Date.now();
    if (!acts[act] || act === "help") return `commands: ${HELP}`;
    let said;
    try { said = await acts[act](...args); } catch (e) { said = `it didn't work: ${String(e.message).split("\n")[0]}`; }
    if (act !== "look" && act !== "wait") await sleep(600);
    let file;
    try { file = await look(["type", "return", "backspace"].includes(act)); } catch (e) { file = `no picture: ${e.message.split("\n")[0]}`; }
    const state = await page.evaluate(() => ({ y: Math.round(scrollY), h: document.documentElement.scrollHeight })).catch(() => ({}));
    log({ n: shots, at: Math.round((t - began) / 1000), act, args, said, keyboard: up, ...state, problems: problems.splice(0) });
    return `${said && typeof said === "string" ? said + "\n" : ""}${file}   (${new Date().toTimeString().slice(0, 8)})`;
  };
  await page.goto(url);
  await sleep(2500);
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    const cmd = JSON.parse(body);
    if (cmd[0] === "close") { res.end("closed\n"); await browser.close(); process.exit(0); }
    res.end((await run(cmd)) + "\n");
  });
  server.listen(0, "127.0.0.1", () => { fs.writeFileSync(`${PORTS}/${name}`, String(server.address().port)); console.log("open"); });
}
