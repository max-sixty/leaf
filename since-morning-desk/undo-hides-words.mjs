// A page whose bar rests folded: send a comment on the page, press Ctrl+Z. Where do the words stand?
// node undo-hides-words.mjs VERSION [PAGE]
import { Side, sleep } from "./lib.mjs";
const [v, page = "alert-review"] = process.argv.slice(2); const s = new Side(v); await s.open(page); const k = s.page.keyboard;
const see = async (w) => { const r = await s.page.evaluate(() => { const p = document.querySelector(".lf-floating-panel"); const f = [...document.querySelectorAll(".lf-fp-field leaf-text")].find((e) => e.checkVisibility()); const b = p.getBoundingClientRect(); return `bar ${Math.round(b.width)}x${Math.round(b.height)}, words in a box in view: ${f ? JSON.stringify(f.value) : "none"}`; }); console.log(`${v} ${w.padEnd(28)} ${r}`); if (process.env.SHOT) await s.page.screenshot({ path: `${process.env.SHOT}-${v}-${w.replace(/\W+/g, "-")}.png` }); };
await see("opened"); await k.press("c"); await k.type("Please keep the 14:00 one", { delay: 15 }); await see("typed"); await k.press("Enter"); await sleep(1200);
if (process.env.ESC) { await k.press("Escape"); await sleep(800); await see("closed the thread"); }
await k.press("Control+z"); await sleep(1500); await see("undone"); await sleep(5000); await see("six seconds on"); await k.press("c"); await sleep(800); await see("pressed c"); await s.close();
