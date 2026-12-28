/** A widget's controller across the page's boundary: its readiness, its actions before and
 *  after the server answers, its lifetime in the document, and its preparation. */
import { expectOpenThreads, openPanelThread } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  holdMatching,
  openPage,
  rendered,
  roundTrip,
  told,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { widgetFixture } from "../../harness/widget-fixture.ts";
import { expectQuestionsAnswered, LIVE_V1 } from "../projection/helpers.ts";
import { pageWidgets } from "../widgets/helpers.ts";
import {
  boundary,
  emptyWidget,
  holdingNextEvent,
  LOCAL_DECLARATION,
  LOCAL_FILES,
  preparation,
  refuseEvent,
} from "./helpers.ts";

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

test("a press answers its question before the log admits it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "questions wait for admission",
      `<lf-group id="release-decision" label="Ship this release?"><h1 id="release-decision-h">Ship this release?</h1>
  <lf-options id="release-options">
    <lf-option id="release-ship">Ship it</lf-option>
    <lf-option id="release-hold">Hold it</lf-option>
  </lf-options>
</lf-group>`,
    ),
  );
  await openPage(page, served.url);
  await expectQuestionsAnswered(page, "0/1");
  const ship = page.locator("#release-ship .lf-pick");
  await holdingNextEvent(
    page,
    () => ship.click(),
    async () => {
      await expect(ship).toHaveAttribute("aria-checked", "true");
      await expectQuestionsAnswered(page, "1/1");
    },
  );
  await expectQuestionsAnswered(page, "1/1");
});

test("a page's own registry and widget go through the captured controller", async ({
  page,
  serve,
}) => {
  const served = await serve(
    LIVE_V1.replace(
      LIVE_TITLE,
      `${LIVE_TITLE}<lf-group id="package-ask" label="Package choice"><h2 id="package-ask-h">Package choice</h2>` +
        '<lf-options id="package-options"><lf-option id="package-a">A</lf-option>' +
        '<lf-option id="package-b">B</lf-option></lf-options></lf-group>',
    ).replace("</main>", `${LOCAL}</main>`),
    { files: LOCAL_FILES },
  );
  await openPage(page, served.baseUrl);
  // By its tag, since one step changes its id.
  const local = page.locator("lf-local");
  const said = local.getByRole("status");
  const choose = local.getByRole("button", { name: "Choose" });

  await expect(local).toHaveAttribute("data-page-widget", "ready");
  await expect(page.locator("#package-options .lf-pick")).toHaveCount(2);

  await test.step("a refused action goes back to the value before it", async () => {
    const held = await holdMatching(page, () => true);
    await choose.click();
    await expect(said).toHaveText("chosen");
    await expect(local).toHaveAttribute("data-delivery", "pending");
    await refuseEvent(await held.next(), "refused before append");
    await expect(said).toHaveText("idle");
    await expect(local).toHaveAttribute("data-delivery", "refused");
    expect(held.pending).toBe(0);
    await held.release();
  });

  await test.step("a verb the widget does not declare throws", async () => {
    expect(await boundary.call("undo", local, "not-a-candidate", "choose", 1)).toEqual([
      { sent: false, value: null },
    ]);
    expect(await boundary.call("actionRefusal", local, "chose")).toContain(
      'cannot dispatch "chose"',
    );
  });

  await test.step("an admitted action stands, and a drifted id reads nothing", async () => {
    await choose.click();
    await roundTrip(page);
    await expect(local).toHaveAttribute("data-delivery", "accepted");
    await expect(said).toHaveText("chosen");
    const rename = (id: string) =>
      local.evaluate((node, next) => {
        node.id = next;
      }, id);
    await rename("drifted-local");
    expect(await boundary.call("readingRefusal", local)).toContain(
      "has no captured widget descriptor",
    );
    await rename("page-local");
  });

  await test.step("an undo draws in its own task, sends once, and a refusal restores", async () => {
    const held = await holdMatching(page, () => true);
    const [target] = await boundary.call("undoTargets", local, "choose");
    // The reading Leaf answers the undo with draws it already, and the same undo again
    // in the same task sends nothing, as it stands taken back.
    expect(await boundary.call("undo", local, target!, "choose", 2)).toEqual([
      { sent: true, value: "idle" },
      { sent: false, value: null },
    ]);
    await refuseEvent(await held.next(), "undo refused before append");
    await expect(said).toHaveText("chosen");
    expect(held.pending).toBe(0);
    await held.release();
  });

  await test.step("another widget's action draws nothing here", async () => {
    const readings = (await local.getAttribute("data-readings"))!;
    await page.locator("#package-a").click();
    await roundTrip(page);
    await rendered(page);
    await expect(page.locator("#package-a .lf-pick")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(await local.getAttribute("data-readings")).toBe(readings);
    await expect(said).toHaveText("chosen");
  });
});

interface LifetimeWindow extends Window {
  pageLocal: HTMLElement;
  lifetimeOwner: Element;
  lifetimeParent: ParentNode;
  __failLocalRender?: boolean;
  __failedLocalRenders?: number;
}

for (const lifetime of ["light", "shadow-child", "shadow-host"] as const) {
  test(`a widget owns its presentation while it leaves and returns (${lifetime})`, async ({
    page,
    serve,
  }) => {
    const staged = lifetime !== "light";
    // The owner is removed and put back by script below. Keep it after the page's
    // content, so that neither moves text the user did not ask to move.
    const widget = staged
      ? `<lf-controller-stage id="controller-stage">${LOCAL}</lf-controller-stage>`
      : LOCAL;
    const served = await serve(LIVE_V1.replace("</main>", `${widget}</main>`), {
      files: staged
        ? pageWidgets(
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
          )
        : LOCAL_FILES,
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

test("failed preparation is reported while the widget's other work still holds the page", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Preparation", `<h1>Preparation</h1>${LOCAL}`), {
    files: LOCAL_FILES,
  });
  await openPage(page, served.url);
  const local = page.locator("#page-local");
  const button = local.locator("button");
  await preparation.call("prepare", button, "failing");
  await page.getByRole("button", { name: "Choose", exact: true }).click();
  await expect(local.getByRole("status")).toHaveText("chosen");
  await preparation.call("prepare", button, "sibling");
  await preparation.call("fail", page, "failing", "deliberate preparation failure");
  // The page retires the failed work before it reports it.
  await consumeBrowserErrors(page, "deliberate preparation failure");
  expect(await preparation.call("preparationsSettled", page)).toBe(false);
  await preparation.call("finish", page, "sibling");
  await rendered(page);
  await expect(local.getByRole("status")).toHaveText("chosen");
});

test("a thread presents once its own widgets have, whatever the page still prepares", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Preparation", `<h1>Preparation</h1>${LOCAL}`), {
    files: LOCAL_FILES,
    events: ["one", "two"].map((id) => ({
      id,
      kind: "comment",
      author: "user" as const,
      revision: 1,
      text: `Show widget ${id}.`,
    })),
  });
  await openPage(page, served.url);
  await preparation.call(
    "prepare",
    page.locator("#page-local").locator("button"),
    "page",
  );
  // A held preparation keeps the page from being told, so what the log adds shows
  // through the panel's own drawing.
  const answers = async (thread: string, widget: string) => {
    await preparation.call("prepareOnMount", page, widget, widget);
    await openPanelThread(page, thread);
    served.appendEvent({
      id: `answer-${thread}`,
      kind: "reply",
      author: "agent",
      revision: 1,
      parent: thread,
      text: `Here it is.\n\n<lf-local id="${widget}" choice="idle"></lf-local>`,
    });
    const drawn = page.locator(`.lf-floating-panel #${widget}`);
    await expect(drawn).toHaveCount(1);
    await preparation.waitFor("drawingsPending", page, [widget]);
    await preparation.call("watchPresented", page, `widget:${widget}:render`);
    return drawn;
  };

  await answers("one", "prepares");
  await preparation.call("watchPresented", page, null);
  expect(await preparation.call("presentedSince", page, "widget:prepares:render")).toBe(
    false,
  );
  await preparation.call("finish", page, "prepares");
  await preparation.waitFor("presentedSince", page, ["widget:prepares:render"]);
  expect(await preparation.call("presentedSince", page, null)).toBe(false);
  expect(await preparation.call("drawingsPending", page, "page-local")).toBeGreaterThan(
    0,
  );
  await preparation.call("finish", page, "page");
  await preparation.waitFor("presentedSince", page, [null]);

  await test.step("a widget that fails settles alone", async () => {
    const failing = await answers("two", "fails");
    await preparation.call("fail", page, "fails", "thread descendant failure");
    await preparation.waitFor("presentedSince", page, ["widget:fails:render"]);
    await expect(failing).toHaveCount(1);
    await expectOpenThreads(page, 2);
    await consumeBrowserErrors(
      page,
      'leaf: <lf-local id="fails"> failed: thread descendant failure',
    );
  });
});
