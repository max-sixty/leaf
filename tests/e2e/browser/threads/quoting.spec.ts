/** Words selected in a thread's messages, which a reply quotes as the user enters it. */
import type { Locator } from "playwright/test";
import {
  appendAgentReply,
  appendComment,
  openPanelThread,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, select, wordBox } from "../../harness/waits.ts";

const FIGURES = [
  "Here is the month:",
  "",
  "- Berths let: 41,210",
  "- Fuel sold: 8,655",
  "- Moorings: 12,904",
  "",
  "| Pier | Boats |",
  "| --- | --- |",
  "| North | 318 |",
  "",
  "A backtick goes in as ``a`b`` does.",
  "",
  "Set it with `__rate__` in $`h x + c_0`$:",
  "",
  "```",
  "rate = 4",
  "fare = rate * 2",
  "```",
].join("\n");

async function selectFrom(from: Locator, first: string, to = from, last = first) {
  const start = await wordBox(from, first);
  const end = await wordBox(to, last);
  await select(
    from.page(),
    [start.x + 1, start.y + start.height / 2],
    [end.right, end.y + end.height / 2],
  );
}

for (const surface of ["card", "panel"] as const)
  test(
    `a reply quotes the words selected in its thread's messages (${surface})`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(
        leafPage(
          "Harbour",
          '<h1>Harbour</h1><p id="p">The harbour had a good month.</p>',
        ),
      );
      const id = await appendComment(served, "How did it go?", {
        ...(surface === "card" && {
          anchor: { element: "p", quote: "good month" },
        }),
      });
      const figures = await appendAgentReply(served, id, FIGURES);
      const later = await appendAgentReply(served, id, "Fuel was the surprise.");
      await openPage(page, served.url);
      if (surface === "card") await page.keyboard.press("t");
      else await openPanelThread(page, id);
      const body = (event: { id: string }) =>
        page.locator(`.lf-msg[data-lf-event="${event.id}"] .lf-msg-body:visible`);
      const answer = body(figures);
      const box = page.locator(".lf-thread-reply leaf-text:visible");
      const holds = async (words: string) => {
        await expect(box).toBeFocused();
        await expect(box).toHaveJSProperty("value", words);
      };

      await selectFrom(answer, "fare", body(later), "Fuel");
      await page.keyboard.press("c");
      await holds("> ```\n> fare = rate * 2\n> ```\n> \n> Fuel\n\n");
      await page.keyboard.press("ControlOrMeta+z");
      await holds("");
      await page.keyboard.press("Escape");
      await selectFrom(answer, "8,655");
      await box.click();
      await holds("");

      let written = "";
      for (const [within, from, to, quote] of [
        [answer, "8,655", "8,655", "> 8,655"],
        [answer, "North", "318", "> North\t318"],
        [answer, "a`b", "a`b", "> `` a`b ``"],
        [answer, "__rate__", "__rate__", "> `__rate__`"],
        [answer.locator("math").first(), "h", "h", "> h"],
        [answer, "Set", "__rate__", "> Set it with `__rate__`"],
        [answer, "rate = 4", "rate * 2", "> ```\n> rate = 4\n> fare = rate * 2\n> ```"],
      ] as const)
        await test.step(`${quote}, after the words already written`, async () => {
          await selectFrom(within, from, within, to);
          await page.keyboard.press("c");
          written += `${written && "\n\n"}${quote}\n\n`;
          await holds(written);
          await page.keyboard.type("why? ");
          written += "why? ";
        });

      await page.keyboard.press("Escape");
      await page.keyboard.press("c");
      await holds(written);
      await page.keyboard.press("Enter");
      await expect
        .poll(async () => (await served.readEvents()).at(-1))
        .toMatchObject({ kind: "reply", parent: id, text: written });
    },
  );
