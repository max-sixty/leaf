// Draws the six screens at 390 × 844, twice the pixels:  node build.mjs OUTDIR
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(path.join(here, "../../../../package.json"))("playwright");
const out = process.argv[2];
const icons = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20c1-4 4-6 7.5-6s6.500 2 7.5 6"/>',
  calendar: '<rect x="4" y="5.500" width="16" height="14.500" rx="2"/><path d="M4 10.500h16M8.500 3v4M15.500 3v4"/>',
  clock: '<circle cx="12" cy="12" r="8.500"/><path d="M12 7.5V12l3 2"/>',
  pin: '<path d="M12 21c4.500-5 7-8 7-11.300A7 7 0 0 0 5 9.700C5 13 7.5 16 12 21z"/><circle cx="12" cy="10" r="2.500"/>',
  phone: '<path d="M6 3.500h3l1.500 4.500-2 1.500c1 2.500 3 4.500 5.500 5.500l1.500-2 4.500 1.500v3c0 1.500-1 2.500-2.500 2.500C10.500 19.500 4 13 3.500 6 3.500 4.500 4.500 3.500 6 3.500z"/>',
  pill: '<rect x="3" y="8" width="18" height="8" rx="4" transform="rotate(-45 12 12)"/><path d="M9.200 9.200l5.600 5.600"/>',
  home: '<path d="M4 11l8-7 8 7v9h-5.500v-5.500h-5V20H4z"/>',
  chat: '<path d="M4 5h16v11H10l-4.500 4v-4H4z"/>',
  info: '<circle cx="12" cy="12" r="8.500"/><path d="M12 11v5M12 8v.01"/>',
  signal: '<path d="M4 19v-3M9 19v-6M14 19V9M19 19V5" stroke-width="3"/>',
  battery: '<rect x="2" y="7" width="18" height="10" rx="3"/><path d="M5 10.500h10v3H5z" fill="currentColor"/><path d="M22.500 11v2"/>',
};
const page = (look, title, body) => `<!doctype html><html lang="en-GB"><meta charset="utf-8"><title>${title}</title>
<link rel="stylesheet" href="base.css"><link rel="stylesheet" href="${look}.css">
<body><div class="status"><span>9:41</span><span><i data-i="signal"></i><i data-i="battery"></i></span></div>
<nav><i data-i="back"></i><b>${title}</b></nav>
${body}
<div class="tabs"><div><i data-i="home"></i>Home</div><div class="on"><i data-i="calendar"></i>Appointments</div><div><i data-i="chat"></i>Messages</div><div><i data-i="person"></i>Profile</div></div>
</body></html>`.replace(/<i data-i="(\w+)"><\/i>/g, (_, n) => `<svg viewBox="0 0 24 24">${icons[n]}</svg>`);
const row = (cls, icon, words) => `<div class="row ${cls}"><i data-i="${icon}"></i><div class="grow">${words}</div></div>`;
const days = [["Mon", 11], ["Tue", 12], ["Wed", 13], ["Thu", 14], ["Fri", 15]]
  .map(([d, n]) => `<div class="${n === 14 ? "on" : ""}"><small>${d}</small><b>${n}</b></div>`).join("");
const times = Array.from({ length: 16 }, (_, i) => `${String(9 + (i >> 1)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`)
  .map((t) => `<div class="${t === "14:30" ? "on" : ""}">${t}</div>`).join("");
const WHEN = "Thursday 14 January 2027";
const screens = {
  "appointment-live": page("live", "Your appointment", `<main class="snug">
<div class="card row"><div class="avatar"><i data-i="person"></i></div><div><h1>Dr Shah</h1></div></div>
<div class="card"><h2>When</h2>${row("cell", "calendar", WHEN)}${row("cell", "clock", "14:30")}</div>
<div class="card"><h2>Where</h2>${row("cell", "pin", "Bristol Harbour Clinic<div class=sub>12 Quay Street</div>")}${row("cell", "phone", "0117 496 0172")}</div>
<div class="card"><h2>Before you come</h2>${row("cell", "clock", "Arrive 10 minutes early")}${row("cell", "pill", "Bring a list of your medicines")}</div>
<div class="foot" style="grid-template-columns:1fr 1.6fr"><div class="btn main">Change</div><div class="btn danger">Cancel appointment</div></div></main>`),
  "appointment-redesign": page("redesign", "Your appointment", `<main>
<div class="row"><div class="avatar"><i data-i="person"></i></div><h1>Dr Shah</h1></div>
<h2 style="margin:26px 0 6px">When</h2><div style="font-size:20px;font-weight:600;line-height:1.5">${WHEN}<br>14:30</div>
<h2 style="margin:28px 0 14px">Where</h2><div class="list">${row("", "phone", "0117 496 0127")}${row("top", "pin", "Bristol Harbour Clinic<div class=sub>12 Quay Street</div>")}</div>
<h2 style="margin:28px 0 14px">Before you come</h2><div class="list">${row("", "clock", "Arrive 10 minutes early")}</div>
<div class="foot"><div class="btn main">Change</div><div class="btn danger">Cancel appointment</div></div></main>`),
  "time-live": page("live", "Pick a time", `<main>
<div class="card"><h2>January 2027</h2><div class="days">${days}</div></div>
<div class="card"><h2>${WHEN}</h2><div class="times">${times}</div></div>
<div class="foot"><div class="btn main">Book 14:30</div></div></main>`),
  "time-redesign": page("redesign", "Pick a time", `<main>
<h2 style="margin-bottom:8px">January 2027</h2><div class="days" style="margin:0 -6px">${days}</div>
<h1 style="margin:34px 0 18px;font-size:20px">${WHEN}</h1><div class="times">${times}</div>
<div class="foot"><div class="btn main">Book 2:00</div></div></main>`),
  "cancel-live": page("live", "Your appointment", `<main>
<div class="card"><h1>Cancel this appointment?</h1></div>
<div class="card">${row("cell", "person", "Dr Shah")}${row("cell", "calendar", WHEN)}${row("cell", "clock", "14:30")}</div>
<div class="card row top"><i data-i="info"></i><div class="grow">You can book again at any time. Cancelling less than 24 hours before costs £15.</div></div>
<div class="foot"><div class="btn main">Keep appointment</div><div class="btn danger">Cancel appointment</div></div></main>`),
  "cancel-redesign": page("redesign", "Your appointment", `<main>
<h1 style="margin:8px 0 28px">Cancel this appointment?</h1>
<div class="list">${row("", "person", "Dr Shah")}${row("", "calendar", WHEN)}${row("", "clock", "14:30")}</div>
<p style="margin-top:36px">You can book again at any time. <span class="pale">Cancelling less than 24 hours before costs £15.</span></p>
<div class="foot" style="grid-template-columns:1fr 1fr;gap:12px"><div class="btn main">OK</div><div class="btn">Cancel</div></div></main>`),
};
const browser = await chromium.launch();
const tab = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
for (const [name, html] of Object.entries(screens)) {
  fs.writeFileSync(path.join(here, `${name}.html`), html);
  await tab.goto(`file://${here}/${name}.html`);
  await tab.evaluate(() => document.fonts.ready);
  const spill = await tab.evaluate(() => { const m = document.querySelector("main"); return m.scrollHeight - m.clientHeight; });
  if (spill > 0) console.log(name, "overflows by", spill);
  await tab.screenshot({ path: path.join(out, `${name}.png`) });
}
await browser.close();
