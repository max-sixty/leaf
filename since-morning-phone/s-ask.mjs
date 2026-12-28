import { talk, onWords, byButton, grow, question, role } from "./talk.mjs";
const group = (id) => byButton(`#${id} button[aria-label="Comment"]`);
export const plan = { example: "review-a-plan", async go(p) { await question(p, "plan-shared-choice", "plan-hand-over", "plan-delete-shared"); await talk(p, group("plan-shared"), grow); } };
export const planoption = { example: "review-a-plan", async go(p) { await talk(p, onWords("#plan-delete-shared", 0, 8), grow); await p.tap(".lf-margin-marker", "open a mark"); } };
export const deck = { example: "catch-up", async go(p) {
  const d = (n) => role(p, "#cu-deck", "button", n);
  await p.tap(d("Next"), "next card"); await p.tap(d("Back"), "back"); await question(p, "cu-windows-choice", "cu-windows-open", "cu-windows-close");
  await p.tap(d("Summary"), "summary"); await p.tap(d(/^Card 1/), "card 1"); await talk(p, group("cu-windows"), grow); await p.tap(d("Next"), "next card at the end"); } };
export const deckdraft = { example: "catch-up", async go(p) {
  await p.tap(role(p, "#cu-windows-reply", "button", "Edit"), "edit the reply"); await p.type("Hello Rhea. "); await p.revise(grow(1)); await p.type("Sorry for the wait. "); await p.reload();
  await p.act("resume or go on", async () => { const e = role(p, "#cu-windows-reply", "button", /Resume|Edit/); if (await e.isVisible()) await e.tap(); }); await p.type("Thanks again. ");
  await p.tap(role(p, "#cu-windows-reply", "button", /^Save/), "save"); await p.key("ControlOrMeta+z", 1000); await p.tap(role(p, "#cu-deck", "button", "Next"), "next card"); } };
export const tabs = { example: "alert-review", async go(p) {
  await p.tap(role(p, "#ar-queue", "button", "Next tab"), "next tab"); await p.tap(role(p, "#ar-queue", "button", "Previous tab"), "previous tab");
  await question(p, "ar-canary-choice", "ar-canary-consecutive", "ar-canary-suppress");
  await p.tap("#ar-queue button[aria-haspopup], #ar-queue button", "open the list of tabs"); await p.key("Escape");
  await p.tap(role(p, "#ar-left", "button", "Next question"), "tally: next question", 1200); await talk(p, group("ar-latency-decision"), grow); } };
export const tabchart = { example: "alert-review", async go(p) { await p.tapAt(200, 390, "tap the chart"); await talk(p, onWords("#ar-canary-decision dd", 0, 8), grow); } };
export const shot = { example: "review-parts", async go(p) {
  for (const m of ["Slider", "Pixels", "Pair"]) await p.tap(role(p, "#parts-run-list-shot", "button", m), `shot ${m}`);
  await p.tap(role(p, "#parts-run-list-shot", "button", "Image options"), "image options"); await p.act("full frame", async () => { await p.page.getByText("Full frame", { exact: true }).filter({ visible: true }).last().tap({ timeout: 3000 }); }); await p.key("Escape");
  await talk(p, byButton('#parts-run-list-shot button[aria-label="Comment"]'), grow); await question(p, "parts-run-list-review", "parts-run-list-merge", "parts-run-list-change"); } };
