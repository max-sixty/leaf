import { talk, onWords } from "./talk.mjs";
export const board = { example: "triage-board", async go(p) {
  const col = async (card, name) => { const b = p.page.locator(`#${card}`).getByRole("button", { name }); if (await b.isVisible()) return p.tap(b, `move ${card} ${name}`);
    await p.act(`carry ${card} ${name}`, async (page) => { const g = page.locator(`#${card} .lf-grip`); await g.tap(); }); };
  await col("card-tz", "Defer from 2.4"); await col("card-tz", "Needs a repro");
  await p.act("undo", async (q) => { await q.keyboard.press("ControlOrMeta+z"); }, 1000);
  await talk(p, onWords("#card-export"), (n) => (h) => h.replace(">Release triage<", ">Release triage, revised<").replace(/Seven bugs/, n > 1 ? "Seven real bugs" : "Seven bugs"));
}};
