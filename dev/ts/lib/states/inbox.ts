/**
 * State driver for the Decision Inbox (`examples/developer/inbox.html`).
 */
import type * as Playwright from "playwright-core";
import { settle } from "../browser.ts";
import type { DriveContext } from "../visits.ts";
import { fleetRow, serveListing } from "./fleet.ts";

const openInbox = async (page: Playwright.Page) => {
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
  await serveListing(page, [camera, baffles], 2);
  return page.locator("#inbox");
};

/** A queue of questions. */
export async function inboxQueue(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const inbox = await openInbox(page);
  await ctx.expect(inbox.getByRole("button", { name: /^Which box/ })).toBeVisible();
  await settle(page);
}

/** The inbox with the choices behind its ⋯ open. */
export async function inboxOptions(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await inboxQueue(page, ctx);
  await page.getByRole("button", { name: "Inbox options" }).click();
  await settle(page);
}

/** A queue of questions with one of them parked, and the parked group open. */
export async function inboxParked(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const inbox = await openInbox(page);
  await inbox.getByRole("button", { name: /^Which box/ }).click();
  await inbox.getByRole("button", { name: "Park" }).click();
  await inbox.getByRole("button", { name: "Queue" }).click();
  await inbox.getByRole("button", { name: /^Parked/ }).click();
  await ctx.expect(inbox.getByRole("button", { name: /^Which box/ })).toBeVisible();
  await page.mouse.move(0, 0);
  await settle(page);
}
