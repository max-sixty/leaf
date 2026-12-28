/** A package's own thread widgets: their readings of the page's threads, and the replies,
 *  edits, resolutions and reactions they send through Leaf's `ThreadAction`. */
import type * as LeafCommands from "../../../in_page/leaf_commands.ts";
import type * as ThreadReading from "../../../in_page/thread_reading.ts";
import {
  openPanelThread,
  pageComment,
  PANEL_THREAD,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, roundTrip, sending } from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";
import { widgetFixture } from "../../harness/widget-fixture.ts";
import { BOX, FIELD_SEND } from "../drafts/helpers.ts";
import { boxOf, pageWidgets } from "../widgets/helpers.ts";
import {
  boundary,
  emptyWidget,
  galleryWidget,
  holdingNextEvent,
  PACKAGE_THEME_HEAD,
} from "./helpers.ts";

const commands = inPage<typeof LeafCommands>("tests/in_page/leaf_commands.js");
const threads = inPage<typeof ThreadReading>("tests/in_page/thread_reading.js");

interface ThreadFilter extends HTMLElement {
  readonly updates: number;
  readonly sameReading: boolean;
  readonly collection: {
    readonly threads: readonly {
      readonly id: string;
      readonly root: { readonly body: { readonly text: string } };
    }[];
  };
}

test("two package widgets filter one thread collection, each until it leaves", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Thread widget instances",
      "<h1>Thread widget instances</h1>" +
        '<lf-thread-filter id="first" filter="Alpine"></lf-thread-filter>' +
        '<lf-thread-filter id="second" filter="Bay"></lf-thread-filter>',
    ),
    {
      files: pageWidgets(
        { "lf-thread-filter": emptyWidget({ filter: { type: "string" } }) },
        { "lf-thread-filter.js": widgetFixture("package-thread-filter") },
      ),
      events: ["Alpine", "Bay"].map((text) => ({
        id: text.toLowerCase(),
        kind: "comment",
        author: "user" as const,
        revision: 1,
        text,
      })),
    },
  );
  await openPage(page, served.url);
  const first = page.locator("#first");
  const second = page.locator("#second");
  await expect(first.locator("li")).toHaveText("Alpine");
  await expect(second.locator("li")).toHaveText("Bay");
  const updates = (node: Element) => (node as ThreadFilter).updates;
  for (const widget of [first, second])
    expect(await widget.evaluate((node) => (node as ThreadFilter).sameReading)).toBe(
      true,
    );
  const comment = (text: string) =>
    sending(page, `the ${text} thread`, async () => {
      await writeField(await pageComment(page), text);
      await page.locator(FIELD_SEND).click();
    });

  await second.locator("input").fill("Cedar");
  const before = [await first.evaluate(updates), await second.evaluate(updates)];
  await comment("Cedar");
  await expect(second.locator("li")).toHaveText("Cedar");
  await expect(first.locator("li")).toHaveText("Alpine");
  for (const [i, widget] of [first, second].entries()) {
    expect(await widget.evaluate(updates)).toBeGreaterThan(before[i]!);
    expect(
      await widget.evaluate((node) =>
        (node as ThreadFilter).collection.threads.some(
          (thread) => thread.root.body.text.trim() === "Cedar",
        ),
      ),
    ).toBe(true);
  }

  // Clear the user's filter before the widget leaves. It stands last, so taking it out
  // moves nothing else.
  await second.locator("input").fill("");
  const removed = (await second.elementHandle())!;
  await second.evaluate((node) => node.remove());
  const stoppedAt = await removed.evaluate(updates);
  await first.locator("input").fill("Delta");
  const firstBefore = await first.evaluate(updates);
  await comment("Delta");
  await expect(first.locator("li")).toHaveText("Delta");
  expect(await first.evaluate(updates)).toBeGreaterThan(firstBefore);
  expect(await removed.evaluate(updates)).toBe(stoppedAt);

  const delta = await first.evaluate(
    (node) =>
      (node as ThreadFilter).collection.threads.find(
        (thread) => thread.root.body.text.trim() === "Delta",
      )!.id,
  );
  // The widget's route through core opens the thread's view in the panel.
  await first.locator("button", { hasText: "Delta" }).click();
  await expect(
    page.locator(`${PANEL_THREAD}[data-lf-thread="${delta}"]`),
  ).toBeVisible();
});

interface ThreadReader extends HTMLElement {
  readonly sameReading: boolean;
  readonly topic: unknown;
  readonly collection: {
    readonly threads: readonly {
      readonly id: string;
      readonly key: string;
      readonly root: { readonly key: string; readonly pending: unknown };
      readonly msgs: readonly {
        readonly text: string;
        readonly body: {
          readonly text: string;
          readonly kind?: string;
          readonly document?: unknown;
          readonly units: readonly {
            readonly id: string;
            readonly state: { readonly choose: { readonly value: unknown } };
          }[];
        };
      }[];
    }[];
  };
}

test("a package reads frozen threads, with their widgets' state and a key that outlives sending", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Shared Threads",
      '<h1>Shared Threads</h1><lf-thread-reader id="reader"></lf-thread-reader>',
    ),
    {
      files: pageWidgets(
        { "lf-thread-reader": emptyWidget() },
        { "lf-thread-reader.js": widgetFixture("package-thread-reader") },
      ),
      events: [
        {
          id: "question",
          kind: "comment",
          author: "user",
          revision: 1,
          text: "**Decision**",
        },
        {
          id: "answer",
          kind: "reply",
          author: "agent",
          revision: 1,
          parent: "question",
          text: 'Choose a direction.\n\n<lf-options id="direction"><lf-option id="north">North</lf-option><lf-option id="south">South</lf-option></lf-options>',
        },
      ],
    },
  );
  await openPage(page, served.url);
  const reader = page.locator("#reader");
  await expect(reader).toContainText("Decision");
  const read = await reader.evaluate((node) => {
    const { collection, sameReading, topic } = node as ThreadReader;
    const frozen = (value: unknown): boolean =>
      !value ||
      typeof value !== "object" ||
      (Object.isFrozen(value) && Object.values(value).every(frozen));
    return {
      msgs: structuredClone(collection.threads[0]!.msgs),
      frozen: frozen(collection),
      sameReading,
      topic,
    };
  });
  expect(read).toMatchObject({
    frozen: true,
    sameReading: true,
    topic: [{ tag: "strong", children: ["Decision"] }],
    msgs: [
      { text: "**Decision**" },
      {
        body: {
          kind: "authored",
          document: { thread: "question", message: "answer" },
        },
      },
    ],
  });
  expect(read.msgs.map(({ body }) => body.text.trim())).toEqual([
    "Decision",
    expect.stringContaining("North"),
  ]);
  expect(JSON.stringify(read)).not.toContain('"html"');

  await openPanelThread(page, "question");
  await sending(page, "the choice", () => page.locator("#north .lf-pick").click());
  expect(
    await reader.evaluate(
      (node) =>
        (node as ThreadReader).collection.threads[0]!.msgs[1]!.body.units.find(
          ({ id }) => id === "direction",
        )!.state.choose.value,
    ),
  ).toEqual(["north"]);

  await writeField(await pageComment(page), "Pending **words**");
  const pending = await holdingNextEvent(
    page,
    () => page.locator(FIELD_SEND).click(),
    async () => {
      await expect(reader).toContainText("Pending words");
      return reader.evaluate((node) => {
        const { id, key, root } = (node as ThreadReader).collection.threads.find(
          (thread) => thread.root.pending,
        )!;
        return { id, key, root: root.key };
      });
    },
  );
  const admitted = await reader.evaluate((node, key) => {
    const { id, root } = (node as ThreadReader).collection.threads.find(
      (thread) => thread.key === key,
    )!;
    return { id, root: root.key };
  }, pending.key);
  expect(admitted.root).toBe(pending.root);
  expect(admitted.id).not.toBe(pending.id);
  await expect(
    page.locator(`${PANEL_THREAD}[data-lf-thread="${admitted.id}"]`),
  ).toBeVisible();
});

interface ThreadActionsWidget extends HTMLElement {
  readonly thread: {
    readonly resolved: unknown;
    readonly msgs: readonly {
      readonly author: string;
      readonly key: string;
      readonly reactions: {
        readonly choices: readonly { emoji: string; inForce: unknown }[];
      };
    }[];
  };
}

test("a package's thread controls take Leaf's own paths, and send nothing already so", async ({
  page,
  serve,
}) => {
  const root = "thread-action-root";
  const served = await serve(
    leafPage(
      "Thread actions",
      '<h1>Thread actions</h1><lf-thread-actions id="actions"></lf-thread-actions>',
    ),
    {
      files: pageWidgets(
        { "lf-thread-actions": emptyWidget() },
        { "lf-thread-actions.js": widgetFixture("package-thread-actions") },
      ),
      events: [
        {
          id: root,
          kind: "comment",
          author: "user",
          revision: 1,
          text: "Choose an approach.",
        },
        {
          id: "thread-action-agent",
          kind: "reply",
          author: "agent",
          revision: 1,
          parent: root,
          text: "I propose one.",
        },
      ],
    },
  );
  await openPage(page, served.url);
  const actions = page.locator("#actions");
  const press = (name: string) => actions.getByRole("button", { name }).click();
  const sendsBy = async (name: string, resolved: boolean) => {
    await sending(page, `the package's ${name}`, () => press(name));
    await expect(actions).toHaveAttribute("data-delivery", "admitted");
    await expect(actions).toHaveAttribute("data-lf-resolved", String(resolved));
  };
  const lastEvent = async () => (await served.readEvents()).at(-1)!;

  await test.step("replies carry their thread and their draft's attempt", async () => {
    await expect(actions).toHaveAttribute("data-lf-resolved", "false");
    await actions
      .getByRole("textbox", { name: "Package reply" })
      .fill("Package answer");
    await sendsBy("Reply", false);
    expect((await lastEvent())["parent"]).toBe(root);
    // Words to send are owed to reply, and an open thread has nothing to reopen.
    expect(await commands.call("reply", page, root, "")).toBe("unrecorded");
    expect(await commands.call("resolveThread", page, root, false)).toBe("unrecorded");
    expect(
      await sending(page, "a package reply with its draft's attempt", () =>
        commands.call("reply", page, root, "Drafted", "drafted-reply-attempt"),
      ),
    ).toBe("admitted");
    expect((await lastEvent())["attempt"]).toBe("drafted-reply-attempt");
    await expect(await openPanelThread(page, root)).toContainText("Package answer");
  });

  await test.step("resolve, reopen, and a reply that reopens", async () => {
    await sendsBy("Resolve", true);
    await sendsBy("Reopen", false);
    await sendsBy("Resolve", true);
    await sendsBy("Reply", false);
  });

  await test.step("a reaction shows in the thread, and its withdrawal before the log answers", async () => {
    await sendsBy("React", false);
    await expect(actions).toHaveAttribute("data-reacted", "true");
    const agent = await actions.evaluate((node) => {
      const { thread } = node as ThreadActionsWidget;
      const message = thread.msgs.find(({ author }) => author === "agent")!;
      const choice = message.reactions.choices.find(({ emoji }) => emoji === "👍")!;
      return {
        key: message.key,
        resolved: Boolean(thread.resolved),
        inForce: Boolean(choice.inForce),
        frozen: Object.isFrozen(choice),
      };
    });
    expect(agent).toMatchObject({ resolved: false, inForce: true, frozen: true });
    expect(await commands.call("react", page, root, agent.key, "👍", true)).toBe(
      "unrecorded",
    );
    // The package's resolve moved the panel on from the thread; the user reads its
    // reaction back in the thread's view.
    const view = await openPanelThread(page, root);
    const pressed = view.locator('.lf-react[aria-pressed="true"]');
    await expect(pressed).toHaveCount(1);
    await holdingNextEvent(
      page,
      () => press("React"),
      async () => {
        await expect(actions).toHaveAttribute("data-reacted", "false");
        await expect(pressed).toHaveCount(0);
      },
    );
    await expect(actions).toHaveAttribute("data-delivery", "admitted");
    await expect(pressed).toHaveCount(0);
    expect(
      (await served.readEvents())
        .filter((event) => event["author"] === "user" && event.kind !== "comment")
        .map((event) => event.kind),
    ).toEqual([
      "reply",
      "reply",
      "resolve",
      "reopen",
      "resolve",
      "reply",
      "reply",
      "undo",
    ]);
  });

  await test.step("readings share the threads and hold what a caller could move", async () => {
    expect(await boundary.call("threadsHeldOnce", page)).toBe(true);
    expect(await boundary.call("composeOn", actions)).toBe(true);
    await expect(page.locator(BOX)).toBeFocused();
    expect(await boundary.call("readingsHeldApart", page)).toEqual({
      emptyPlacesApart: true,
      anchorFrozen: true,
      anchoredTo: "actions",
    });
    await page.keyboard.press("Escape");
  });

  await test.step("an edit over a stale version is refused and keeps the newer words", async () => {
    const base = await threads.call("rootVersion", page, root);
    const edit = (text: string) =>
      commands.call("editMessage", page, root, root, text, base);
    expect(await sending(page, "a fresh edit", () => edit("Updated approach."))).toBe(
      "admitted",
    );
    await roundTrip(page);
    expect(await edit("Stale overwrite.")).toBe("refused");
    await consumeBrowserErrors(page, httpErrorConsole(400));
    expect(await threads.call("rootWords", page, root)).toBe("Updated approach.");
  });
});

// The widget registers no reader or seat of its own, so it draws every turn from the
// page's reading of its threads.
test("the gallery's headless inbox edits, replies, reacts, resolves, starts and jumps", async ({
  page,
  serve,
}) => {
  const opening =
    "Should we ship the **cache** [change](https://example.com)?\n\nBenchmarks attached.";
  const served = await serve(
    leafPage(
      "Headless inbox",
      '<h1>Headless inbox</h1><lf-thread-inbox id="inbox"></lf-thread-inbox>',
      { head: PACKAGE_THEME_HEAD },
    ),
    {
      files: galleryWidget("lf-thread-inbox"),
      events: [
        {
          id: "inbox-root",
          attempt: "inbox-root-key",
          kind: "comment",
          author: "user",
          revision: 1,
          text: opening,
        },
        {
          id: "inbox-agent",
          attempt: "inbox-agent-key",
          kind: "reply",
          author: "agent",
          revision: 1,
          parent: "inbox-root",
          text: "Benchmarks are flat.",
        },
      ],
    },
  );
  await openPage(page, served.url);
  const inbox = page.locator("#inbox");
  const turns = inbox.locator(".turn");
  const rootTurn = inbox.locator('.turn[data-turn="inbox-root-key"]');
  const agentTurn = inbox.locator('.turn[data-turn="inbox-agent-key"]');
  const words = rootTurn.locator(".turn-body");
  const field = rootTurn.getByRole("textbox", { name: "Edit message" });
  const edit = rootTurn.getByRole("button", { name: "Edit" });
  const save = rootTurn.getByRole("button", { name: "Save" });
  const jump = agentTurn.getByRole("button", { name: "Jump" });
  const showUpdates = inbox.getByRole("button", { name: "Show updates" });
  /** Rewrite the opening message as another tab does. */
  const editElsewhere = async (text: string) => {
    const base = await threads.call("rootVersion", page, "inbox-root");
    expect(
      await sending(page, `the edit to "${text}"`, () =>
        commands.call("editMessage", page, "inbox-root", "inbox-root-key", text, base),
      ),
    ).toBe("admitted");
    await roundTrip(page);
  };
  await expect(turns).toHaveCount(2);

  await test.step("Edit opens on the Markdown, and an unchanged Save sends nothing", async () => {
    await edit.focus();
    await page.keyboard.press("Enter");
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(opening);
    await save.click();
    await expect(edit).toBeFocused();
    await expect(rootTurn.getByRole("alert")).toHaveCount(0);
  });

  await test.step("an edit draws before the server answers", async () => {
    await edit.click();
    await field.fill("Ship the cache change today?");
    await holdingNextEvent(
      page,
      () => save.click(),
      () => expect(words).toHaveText("Ship the cache change today?"),
    );
    await expect(words).toHaveText("Ship the cache change today?");
  });

  await test.step("a stale edit is refused and the newer words stand", async () => {
    await edit.click();
    await editElsewhere("Newer words from another tab.");
    await field.fill("Stale overwrite");
    await save.click();
    await expect(rootTurn.getByRole("alert")).toContainText("message changed");
    await consumeBrowserErrors(page, httpErrorConsole(400));
    await expect(words).toHaveText("Newer words from another tab.");
  });

  await test.step("news waits while the user points at a turn below it", async () => {
    await jump.hover();
    const before = await boxOf(jump);
    await editElsewhere("Line 1\n\nLine 2\n\nLine 3\n\nLine 4");
    expect(Math.abs((await boxOf(jump)).y - before.y)).toBeLessThan(1);
    await expect(showUpdates).toBeVisible();
    await showUpdates.click();
    await expect(words).toContainText("Line 4");
  });

  await test.step("the user's reply draws at once, with the news it held", async () => {
    await jump.hover();
    await editElsewhere("Held edit before user reply");
    await expect(showUpdates).toBeVisible();
    await inbox
      .getByRole("textbox", { name: "Reply to thread" })
      .fill("Sounds good, shipping.");
    await holdingNextEvent(
      page,
      () => inbox.getByRole("button", { name: "Reply" }).click(),
      async () => {
        await expect(turns).toHaveCount(3);
        await expect(words).toHaveText("Held edit before user reply");
      },
    );
    await expect(turns).toHaveCount(3);
  });

  await test.step("react, resolve, reopen and start", async () => {
    const react = agentTurn.getByRole("button", { name: "React 👍" });
    await sending(page, "a headless reaction", () => react.click());
    await expect(react).toHaveAttribute("aria-pressed", "true");
    const resolve = inbox.getByRole("button", { name: "Resolve" });
    const reopen = inbox.getByRole("button", { name: "Reopen" });
    await sending(page, "a headless resolve", () => resolve.click());
    await expect(reopen).toBeVisible();
    await sending(page, "a headless reopen", () => reopen.click());
    await expect(resolve).toBeVisible();
    await inbox.getByRole("textbox", { name: "New inbox thread" }).fill("Second topic");
    await sending(page, "a headless start", () =>
      inbox.getByRole("button", { name: "Start" }).click(),
    );
    await expect(inbox.locator(".list li")).toHaveCount(2);
  });

  await test.step("an edit in progress survives picking another thread and back", async () => {
    const list = inbox.getByRole("list", { name: "Inbox threads" });
    await edit.click();
    await field.fill("Half-typed edit");
    await list.getByRole("button", { name: /Second topic/ }).click();
    await expect(field).toHaveCount(0);
    await list.getByRole("button", { name: /Held edit before user reply/ }).click();
    await expect(field).toHaveValue("Half-typed edit");
    await rootTurn.getByRole("button", { name: "Cancel" }).click();
    await expect(field).toHaveCount(0);
  });

  await test.step("Jump lands on the message itself, not the thread's reply", async () => {
    await jump.click();
    await expect(
      page.locator(
        `${PANEL_THREAD}[data-lf-thread="inbox-root"] .lf-msg[data-lf-event="inbox-agent"]`,
      ),
    ).toBeFocused();
  });
});
