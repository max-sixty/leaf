// Tab c "press Suggest" "type too late" shows the fault.
// Words chosen, c, then a list of steps (keys, "press Suggest", "field", "…", "wheel N", "type …"), printing where focus is after each.
// node suggest-loses-focus.mjs VERSION STEP…
import { Side, sleep, drag, press } from "./lib.mjs"; const [v, ...steps] = process.argv.slice(2); const s = new Side(v); await s.open("release-notes"); const k = s.page.keyboard; const L = [];
const see = async (w) => L.push(`${w} ⇒ ` + await s.page.evaluate(() => { let a = document.activeElement; while (a.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; const b = document.querySelector("#lf-comment-field"); return `${a.localName}[${(a.getAttribute("aria-label") || a.textContent || "").trim().split("\n")[0].slice(0, 14)}] ${b?.checkVisibility() ? `“${b.value}”` : "closed"}`; }));
await drag("#rn-api-why", "stops working")(s); await sleep(400); await k.press("c"); await sleep(600);
for (const x of steps) { if (x === "press Suggest") await press(s.page.getByRole("button", { name: "Suggest" }).first())(s); else if (x.startsWith("wheel")) { await s.page.mouse.move(700, 480); await s.page.mouse.wheel(0, +x.slice(6)); } else if (x.startsWith("type ")) await k.type(x.slice(5), { delay: 25 }); else if (x === "field") await press("#lf-comment-field")(s); else if (x === "…") await press("#lf-anchored-comment-box-draft [aria-label='Other responses'], #lf-anchored-comment-box-draft .lf-response-trigger")(s); else await k.press(x); await sleep(750); await see(x); }
console.log(`${v}: ${L.join(" | ")}`); await s.close();
