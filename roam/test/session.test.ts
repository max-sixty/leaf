import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  BACKGROUND_CONTEXT as context,
  type FolderPath,
  until,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import {
  builtInPlugin,
  testHarness,
  testServer,
  TEST_MODEL_PROVIDER,
} from "@earendil-works/pi-roam/v1/testing";
import {
  fauxAssistantMessage as answer,
  fauxToolCall,
  type FauxResponseFactory,
  InboxDoc,
  WorkerBusy,
} from "@earendil-works/pi-roam/v1/worker";
import { chromium } from "playwright";

const bash = (command: string) =>
  answer(fauxToolCall("bash", { command }), { stopReason: "toolUse" });

test("the main agent gets choices while idle and comments while working, even across Stop", async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "leaf-roam-")));
  t.after(() => rm(dir, { recursive: true, force: true }));

  // As installed: the running Roam's API lives outside the plugin's own tree.
  const plugin = join(dir, "roam");
  await cp(resolve("."), plugin, {
    recursive: true,
    filter: (p) => !p.endsWith("node_modules"),
  });
  await cp(resolve("../examples/ideas-to-implement.html"), join(dir, "source.html"));
  const server = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context);
  const skills = join(server.home, ".config/pi/skills");
  await mkdir(skills, { recursive: true });
  await symlink(resolve("../skills/leaf"), join(skills, "leaf"));
  process.env.HOME = server.home;
  process.env.XDG_STATE_HOME = dir;
  const machine = await server.host.root(async (ctx) => {
    const one = await ctx.get(OneThing, { kind: ThisDevice.name });
    return until(one.thing, (thing) => thing !== "", ctx);
  }, context);
  const h = await testHarness(
    server,
    {
      plugins: [
        plugin,
        builtInPlugin("tools"),
        builtInPlugin("environments"),
        builtInPlugin("prompt"),
        builtInPlugin("mentions"),
      ],
      location: { machine: machine as MachineId, folder: dir as FolderPath },
      settings: "agent thing",
    },
    context,
  );
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    h.respond([
      bash(
        "leaf page init ideas >/dev/null && cp source.html ideas/index.html && leaf server start ideas",
      ),
      answer("Ready"),
    ]);
    await h.ask("Make a page", context);
    assert.match(h.sections().get("skills") ?? "", /<name>leaf<\/name>/);
    const started = h.results()[0]!;
    assert.equal(started.isError, false, started.text);
    const { url } = JSON.parse(started.text);
    const page = await browser.newPage();
    await page.goto(url);

    await h.restart(context);
    const open = await h.harness(context);
    await open.ready(context);
    const root = await open.durable.root(context);
    const busy = await h.host.registry(WorkerBusy, context);
    await until(busy, (count) => count > 0, context);

    let deliveries = 0;
    const read: FauxResponseFactory = ({ messages }) => {
      const input = JSON.stringify(messages.at(-1));
      deliveries += 1;
      assert.equal(
        messages.filter(
          (m) => m.role === "user" && JSON.stringify(m).includes("leaf delivery read"),
        ).length,
        deliveries,
      );
      const command = input.match(/leaf delivery read [0-9a-f]+/)?.[0];
      assert.match(input, /leaf\.page/);
      assert.ok(command, input);
      return bash(command);
    };
    const update = () => {
      const result = h.results().at(-1)!;
      assert.equal(result.isError, false, result.text);
      const delivery = JSON.parse(result.text);
      assert.equal(delivery.ack, "confirmed");
      return delivery.batches[0].events.at(-1);
    };
    const choice = Promise.withResolvers<string[]>();
    h.respond([
      read,
      () => {
        const event = update();
        choice.resolve(event.picked);
        return bash(
          `perl -pi -e 's/Four ideas/Selected ideas/' ideas/index.html && leaf task status ideas ${event.id} done`,
        );
      },
      answer("Revised"),
    ]);
    await page.locator("#idea-shared-filters strong").click();
    await page.getByRole("button", { name: "Done", exact: true }).click();
    assert.deepEqual(await choice.promise, ["idea-shared-filters"]);
    await root.waitForIdle(context);
    await page
      .getByRole("heading", { name: "Selected ideas for the reports page" })
      .waitFor();

    for (const interrupt of [false, true]) {
      const comment = interrupt ? "Keep this after Stop" : "How many reports?";
      const received = Promise.withResolvers<string>();
      const working = Promise.withResolvers<void>();
      const finish = Promise.withResolvers<void>();
      h.respond([
        async (_input, options) => {
          working.resolve();
          options?.signal?.addEventListener("abort", () => finish.resolve(), {
            once: true,
          });
          await finish.promise;
          return bash("leaf --version");
        },
        read,
        () => {
          const event = update();
          received.resolve(JSON.stringify(event));
          return bash(
            `leaf thread reply '${event.answer.ref}' --done --resolve --text 'Noted.'`,
          );
        },
        answer("Answered"),
      ]);
      const run = h.ask("Work for a moment", context);
      await working.promise;
      // Stop while the pointer is still queued, before the agent can read it.
      const queued = Promise.withResolvers<void>();
      const inbox = await root.watch(context);
      inbox.start(async (change) => {
        if (
          change.kind === "value" &&
          JSON.stringify(change.value.docs[InboxDoc.definition.kind])?.includes(
            "delivery read",
          )
        )
          queued.resolve();
      });
      await page.locator("#ideas-premise").click({ clickCount: 3 });
      await page.keyboard.press("c");
      await page.keyboard.type(comment);
      await page.keyboard.press("Enter");
      await queued.promise;
      await inbox.stop();
      if (interrupt) await root.abort(context);
      finish.resolve();
      assert.equal((await run).status, interrupt ? "unanswered" : "done");
      assert.ok((await received.promise).includes(comment));
      await root.waitForIdle(context);
      assert.equal(h.results().at(-1)?.isError, false, h.results().at(-1)?.text);
    }

    h.respond([bash("leaf page close ideas"), answer("Closed")]);
    await h.ask("Close the page", context);
    assert.equal(h.results().at(-1)?.isError, false, h.results().at(-1)?.text);
    await until(busy, (count) => count === 0, context);
    assert.deepEqual(h.errors, []);
  } finally {
    await browser.close();
    await h.close(context);
    await server.close(context);
  }
});
