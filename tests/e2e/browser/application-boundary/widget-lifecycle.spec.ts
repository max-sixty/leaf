/** A widget's controller across the page's boundary: its readiness on load and its
 *  shadow-host lifetime in the document. Pure controller, refusal, undo, and preparation
 *  semantics live in `tests/runtime/effect-widget.test.mjs` and `pending-tasks.test.mjs`. */
import { expect, test } from "../../harness/fixtures.ts";
import {
  holdMatching,
  openPage,
  rendered,
  roundTrip,
  told,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { pageWidgets, widgetFixture } from "../../harness/widget-fixture.ts";
import { LIVE_V1 } from "../projection/helpers.ts";
import { emptyWidget, LOCAL_DECLARATION, LOCAL_FILES, preparation } from "./helpers.ts";

const LOCAL = '<lf-local id="page-local" choice="idle"></lf-local>';
const LIVE_TITLE = '<h1 id="live-title">Live first</h1>';

test("a page counts as ready once a page widget can take its first gesture", async ({
  page,
  serve,
}) => {
  const served = await serve(LIVE_V1.replace(LIVE_TITLE, LIVE_TITLE + LOCAL), {
    files: LOCAL_FILES,
  });
  await openPage(page, served.baseUrl);
  const local = page.locator("#page-local");
  expect(
    await local.evaluate((owner: HTMLElement) => {
      owner.querySelector("button")!.click();
      return {
        rendered: owner.hasAttribute("data-lf-rendered"),
        connected: owner.dataset["pageWidget"],
        gestures: owner.dataset["gestures"],
      };
    }),
  ).toEqual({ rendered: true, connected: "ready", gestures: "1" });
  await expect(local.getByRole("status")).toHaveText("chosen");
  await expect(local).toHaveAttribute("data-rendered-choice", "chosen");
  await roundTrip(page);
  await expect(local).toHaveAttribute("data-delivery", "accepted");
  await expect(local).toHaveAttribute("data-rendered-choice", "chosen");
});

interface LifetimeWindow extends Window {
  pageLocal: HTMLElement;
  lifetimeOwner: Element;
  lifetimeParent: ParentNode;
  __failLocalRender?: boolean;
  __failedLocalRenders?: number;
}

for (const lifetime of ["shadow-child", "shadow-host"] as const) {
  test(`a widget owns its presentation while it leaves and returns (${lifetime})`, async ({
    page,
    serve,
  }) => {
    // The owner is removed and put back by script below. Keep it after the page's
    // content, so that neither moves text the user did not ask to move.
    const widget = `<lf-controller-stage id="controller-stage">${LOCAL}</lf-controller-stage>`;
    const served = await serve(LIVE_V1.replace("</main>", `${widget}</main>`), {
      files: pageWidgets(
        {
          ...LOCAL_DECLARATION,
          "lf-controller-stage": {
            ...emptyWidget(),
            content: "markup",
            shadow: true,
          },
        },
        {
          "lf-local.js": widgetFixture("local-widget"),
          "lf-controller-stage.js": widgetFixture("controller-stage"),
        },
      ),
    });
    await openPage(page, served.baseUrl);
    const local = page.locator("#page-local");
    const said = local.getByRole("status");
    const button = local.locator("button");
    const pending = () => preparation.call("presentationPending", page);

    await test.step("work said from inside the widget joins its region", async () => {
      await preparation.call("prepare", button, "first");
      await preparation.call("prepare", button, "second");
      await preparation.call("watchPresented", page, null);
      expect(await pending()).toEqual(["widget:page-local:render:task"]);
      await preparation.call("finish", page, "first");
      expect(await preparation.call("presentedSince", page, null)).toBe(false);
      await preparation.call("finish", page, "second");
      await preparation.waitFor("presentedSince", page, [null]);
    });

    await test.step("a widget that leaves gives up its work and draws what it missed on its return", async () => {
      // Leave the widget by a real gesture before probing its lifetime: removing a
      // focused control would also change shortcut context without user input.
      await page.locator("#live-title").click();
      await rendered(page);
      await local.evaluate((node: HTMLElement, host) => {
        const win = window as unknown as LifetimeWindow;
        win.pageLocal = node;
        win.lifetimeOwner = host ? document.querySelector("#controller-stage")! : node;
        win.lifetimeParent = win.lifetimeOwner.parentNode!;
      }, lifetime === "shadow-host");
      await preparation.call("prepare", button, "reconnected");
      await preparation.call("watchPresented", page, null);
      const readings = () =>
        page.evaluate(() =>
          Number((window as unknown as LifetimeWindow).pageLocal.dataset["readings"]),
        );
      const before = await readings();
      await page.evaluate(() =>
        (window as unknown as LifetimeWindow).lifetimeOwner.remove(),
      );
      await preparation.waitFor("presentedSince", page, [null]);
      await rendered(page);
      expect(await readings()).toBe(before);
      expect(await pending()).toEqual([]);

      const edit = await served.postEvent({
        kind: "action",
        revision: 1,
        widget: "page-local",
        verb: "choose",
        detail: { value: "chosen" },
      });
      await told(page);
      await page.evaluate(() => {
        const win = window as unknown as LifetimeWindow;
        win.lifetimeParent.append(win.lifetimeOwner);
      });
      await expect(said).toHaveText("chosen");
      await rendered(page);
      expect(await pending()).toEqual([]);
      await preparation.call("finish", page, "reconnected");
      await served.postEvent({ kind: "undo", undoes: edit.id });
      await told(page);
      await expect(said).toHaveText("idle");
    });

    await test.step("a return that changed nothing draws nothing", async () => {
      expect(
        await page.evaluate(async () => {
          const win = window as unknown as LifetimeWindow;
          const settle = () => new Promise((resolve) => setTimeout(resolve));
          const readings = Number(win.pageLocal.dataset["readings"]);
          win.lifetimeOwner.remove();
          await settle();
          win.lifetimeParent.append(win.lifetimeOwner);
          await settle();
          return {
            drawn: Number(win.pageLocal.dataset["readings"]) - readings,
            failed: win.__failedLocalRenders ?? 0,
          };
        }),
      ).toEqual({ drawn: 0, failed: 0 });
      expect(await pending()).toEqual([]);
    });

    await test.step("a failed render is reported once, shows its error and settles", async () => {
      const held = await holdMatching(page, () => true);
      await page.evaluate(() => {
        (window as unknown as LifetimeWindow).__failLocalRender = true;
      });
      await local.getByRole("button", { name: "Choose" }).click();
      await held.next();
      await expect(local.locator(".lf-error-head")).toHaveText("<lf-local> failed");
      await expect(local.locator(".lf-error-reason")).toHaveText(
        "deliberate render failure",
      );
      await preparation.waitFor("applicationPresented", page);
      expect(
        await page.evaluate(
          () => (window as unknown as LifetimeWindow).__failedLocalRenders,
        ),
      ).toBe(1);
      expect(
        await consumeBrowserErrors(
          page,
          'leaf: <lf-local id="page-local"> failed: deliberate render failure',
        ),
      ).toHaveLength(1);
    });
  });
}
