/**
 * State driver for the Decision Inbox (`examples/developer/inbox.html`).
 */
import type * as Playwright from "playwright-core";
import { settle } from "../browser.ts";
import type { DriveContext } from "../visits.ts";
import { fleetRow, serveListing } from "./fleet.ts";

/** A queue of questions with one of them snoozed, and the snoozed group open. */
export async function inboxSnoozed(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const origin = await page.evaluate<string>("location.origin");
  const camera = fleetRow(origin, "camera", "Nest box camera", "Claude", 1, 0);
  camera.questions[0]!.title = "Which box should it watch first?";
  const baffles = fleetRow(
    origin,
    "baffles",
    "Fit the squirrel baffles",
    "Claude",
    2,
    0,
  );
  baffles.questions[0]!.title = "Which poles need one?";
  baffles.questions[1]!.title = "Steel or polycarbonate?";
  await serveListing(page, [camera, baffles]);
  const inbox = page.locator("#inbox");
  await inbox.getByRole("button", { name: /^Which box/ }).click();
  await inbox.getByRole("button", { name: "Snooze" }).click();
  await inbox.getByRole("button", { name: "Queue" }).click();
  await inbox.getByRole("button", { name: /^Snoozed/ }).click();
  await ctx.expect(inbox.getByRole("button", { name: /^Which box/ })).toBeVisible();
  await page.mouse.move(0, 0);
  await settle(page);
}
