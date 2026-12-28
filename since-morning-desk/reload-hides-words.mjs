// A page whose bar rests folded: write a comment on the page, Tab back into the page, reload. Where do the words stand?
// node reload-hides-words.mjs VERSION [PAGE] [TIMES]
import { Side, sleep, reload } from "./lib.mjs";
const [v, page = "triage-board", times = 3] = process.argv.slice(2);
for (let i = 1; i <= times; i++) { const s = new Side(v); await s.open(page); const k = s.page.keyboard;
const see = async () => s.page.evaluate(() => { const b = document.querySelector(".lf-floating-panel").getBoundingClientRect(); const f = [...document.querySelectorAll(".lf-fp-field leaf-text")].find((e) => e.checkVisibility()); return `bar ${Math.round(b.width)}x${Math.round(b.height)}, words in view: ${f ? JSON.stringify(f.value) : "none"}`; });
await k.press("c"); await k.type("Please keep the Tuesday one", { delay: 15 }); await k.press("Shift+Tab"); await sleep(900); const a = await see(); await reload(s); await sleep(1500); console.log(`${v} try ${i}: tabbed away: ${a} | reloaded: ${await see()}`); if (process.env.SHOT) await s.page.screenshot({ path: `${process.env.SHOT}-${v}-reloaded.png` }); await s.close(); }
