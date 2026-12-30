import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  BACKGROUND_CONTEXT as context,
  type FolderPath,
  SIGN_IN_STORAGE,
  until,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { ShownThings } from "@earendil-works/pi-roam/v1/harness";
import type { ModelId } from "@earendil-works/pi-roam/v1/providers";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  builtInPlugin,
  callAnswer,
  owner,
  TEST_MODEL_PROVIDER,
  testHarness,
  testModelProvider,
  testServer,
} from "@earendil-works/pi-roam/v1/testing";
import {
  fauxAssistantMessage as answer,
  type FauxResponseFactory,
  fauxToolCall,
  InboxDoc,
  WorkerBusy,
} from "@earendil-works/pi-roam/v1/worker";
import { chromium, webkit } from "playwright";
import { LEAF_PANE_PART, LeafPages } from "../plugin.ts";

const bash = (command: string) =>
  answer(fauxToolCall("bash", { command }), { stopReason: "toolUse" });

async function setupFixture(
  t: test.TestContext,
  options?: {
    readonly extraPlugins?: readonly string[];
    readonly leaveOut?: readonly string[];
  },
) {
  const prevHome = process.env.HOME;
  const prevState = process.env.XDG_STATE_HOME;
  t.after(() => {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevState === undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME = prevState;
  });
  const dir = await realpath(await mkdtemp(join(tmpdir(), "leaf-roam-")));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // As installed: the running Roam's API lives outside the plugin's own tree.
  const plugin = join(dir, "roam");
  await cp(resolve("."), plugin, {
    recursive: true,
    filter: (p) => !p.endsWith("node_modules"),
  });
  await cp(resolve("../examples/ideas-to-implement.html"), join(dir, "source.html"));
  process.env.XDG_STATE_HOME = dir;
  const server = await testServer(
    {
      plugins: [plugin, TEST_MODEL_PROVIDER, ...(options?.extraPlugins ?? [])],
      ...(options?.leaveOut ? { leaveOut: options.leaveOut } : {}),
    },
    context,
  );
  t.after(() => server.close(context));
  const skills = join(server.home, ".config/pi/skills");
  await mkdir(skills, { recursive: true });
  await symlink(resolve("../skills/leaf"), join(skills, "leaf"));
  process.env.HOME = server.home;
  const machine = (await server.host.root(async (ctx) => {
    const one = await ctx.get(OneThing, { kind: ThisDevice.name });
    return until(one.thing, (thing) => thing !== "", ctx);
  }, context)) as MachineId;
  return { dir, plugin, server, machine };
}

test("the main agent gets choices while idle and comments while working, even across Stop", async (t) => {
  const { dir, plugin, server, machine } = await setupFixture(t);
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
      location: { machine, folder: dir as FolderPath },
      settings: "agent thing",
    },
    context,
  );
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const shownParts: Array<{ part: string; value: string }> = [];
    const shownReady = Promise.withResolvers<void>();
    const stopShown = Promise.withResolvers<void>();
    const shownSub = h.host.root(async (ctx) => {
      const ref = await ctx.get(ShownThings, { session: h.session });
      await ref.shownPart!.on(({ value }) => {
        shownParts.push(value);
        if (value.part === LEAF_PANE_PART) shownReady.resolve();
      }, ctx);
      await stopShown.promise;
    }, context);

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

    // The pages follower publishes the live page and opens the Leaf side pane.
    const livePages = await h.host.root(async (ctx) => {
      const ref = await ctx.get(LeafPages, { session: h.session });
      return until(ref.pages!, (rows) => rows.length === 1, ctx);
    }, context);
    assert.equal(livePages[0]?.url, url);
    assert.equal(livePages[0]?.title, "Choose what to build next");
    await shownReady.promise;
    stopShown.resolve();
    await shownSub;
    assert.ok(
      shownParts.some(
        (p) => p.part === LEAF_PANE_PART && p.value === livePages[0]?.pageKey,
      ),
    );

    const page = await browser.newPage();
    await page.goto(url);

    await h.restart(context);
    const open = await h.harness(context);
    await open.ready(context);
    const root = await open.durable.root(context);
    const busy = await h.host.registry(WorkerBusy, context);
    await until(busy, (count) => count > 0, context);
    await h.host.root(async (ctx) => {
      const ref = await ctx.get(LeafPages, { session: h.session });
      return until(ref.pages!, (rows) => rows.length === 1, ctx);
    }, context);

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
        choice.resolve(event.detail.value);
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
    await h.host.root(async (ctx) => {
      const ref = await ctx.get(LeafPages, { session: h.session });
      return until(ref.pages!, (rows) => rows.length === 0, ctx);
    }, context);
    await until(busy, (count) => count === 0, context);
    assert.deepEqual(h.errors, []);
  } finally {
    await browser.close();
    await h.close(context);
  }
});

for (const [engine, host] of [
  ["chrome", "localhost"],
  ["webkit", "127.0.0.1"],
] as const) {
  test(`the Leaf side pane embeds live pages beside Chat in ${engine} (${host}), bridges Escape, and wakes on clicks inside the frame`, async (t) => {
    const { dir, server, machine } = await setupFixture(t);
    const by = await owner(server, context);
    const pi = await server.host.root(
      async (ctx) => (await ctx.get(Things, {})).pi({}, ctx),
      context,
    );
    const provider = await testModelProvider(
      server,
      {
        workspace: pi,
        by,
        script: [
          callAnswer("bash", {
            command:
              "leaf page init ideas >/dev/null && cp source.html ideas/index.html && leaf server start --host leaf.example.test ideas",
          }),
          "Page ready",
          // Woken from idle when the user picks an option inside the embedded Leaf iframe.
          callAnswer("bash", {
            command:
              'd=$(ls -t "${XDG_STATE_HOME:-$HOME/.local/state}"/leaf/deliveries/*.json | head -1) && eid=$(leaf delivery read "$(basename "$d" | sed "s/[@.].*//")" | jq -r ".batches[0].events[-1].id") && perl -pi -e \'s/Four ideas/Selected in pane/\' ideas/index.html && leaf task status ideas "$eid" done',
          }),
          "Revised in pane",
          // Open a second page to exercise the multi-page switcher bar.
          callAnswer("bash", {
            command:
              "leaf page init second >/dev/null && sed 's/Choose what to build next/Second page/' source.html > second/index.html && leaf server start --alongside second",
          }),
          "Second ready",
          // Close both pages so the pane returns to its empty state.
          callAnswer("bash", {
            command: "leaf page close ideas && leaf page close second",
          }),
          "Closed both",
        ],
      },
      context,
    );
    const { workspace } = await server.host.root(
      async (ctx) =>
        makeWorkspace(
          await ctx.get(Things, {}),
          SessionWorkspace,
          {
            workspace: pi,
            name: `Leaf pane test (${engine})`,
            input: {
              model: { provider, model: "faux-1" as ModelId, thinking: "off" },
              location: {
                kind: "folder",
                location: { machine, folder: dir as FolderPath },
              },
            },
            by: { kind: "person", person: by.person },
          },
          ctx,
        ),
      context,
    );
    const issued = await server.host.root(
      async (ctx) =>
        (await ctx.get(SignIns, {})).issue(
          {
            person: by.person,
            name: by.name,
            provider: "test",
            subject: by.person,
            label: `leaf pane test (${engine})`,
            kind: "browser",
          },
          ctx,
        ),
      context,
    );

    const browser =
      engine === "chrome"
        ? await chromium.launch({ channel: "chrome" })
        : await webkit.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      const pageErrors: string[] = [];
      page.on("pageerror", (err) => pageErrors.push(String(err)));

      const roamOrigin = `http://${host}:${server.port}`;
      await page.goto(`${roamOrigin}/_pi-roam/signed-in`);
      await page.evaluate(([k, v]) => localStorage.setItem(k, v), [
        SIGN_IN_STORAGE,
        issued.token,
      ] as const);
      await page.goto(`${roamOrigin}/at/w/${workspace}`);

      const composer = page.locator("[data-composer] textarea");
      await composer.waitFor();
      await composer.fill("Make a page");
      await composer.press("Enter");

      // Leaf opens its side pane automatically beside Chat and frames the live page
      // on the same loopback host as Pi Roam (so WebKit keeps the key cookie).
      const frameLocator = page.locator("iframe[data-leaf-frame]");
      await frameLocator.waitFor();
      assert.match(
        (await frameLocator.getAttribute("src")) ?? "",
        new RegExp(`^http://${host.replaceAll(".", "\\.")}:\\d+/`),
      );
      const leafFrame = page.frameLocator("iframe[data-leaf-frame]");
      await leafFrame
        .getByRole("heading", { name: "Four ideas for the reports page" })
        .waitFor();
      // Confirm Leaf's runtime booted inside the iframe (Done button upgraded, no 401 boot failure).
      await leafFrame.getByRole("button", { name: "Done", exact: true }).waitFor();
      await page.getByText("Page ready").waitFor();

      // Escape at the Leaf floor returns focus to the Pi Roam pane via `leaf-embed`.
      await leafFrame.locator("#ideas-premise").click();
      await page.keyboard.press("Escape");
      await page.waitForFunction(
        () => document.activeElement?.hasAttribute("data-leaf-pane") === true,
      );

      // Clicking an option inside the embedded iframe wakes the idle Roam worker.
      await leafFrame.locator("#idea-shared-filters strong").click();
      await leafFrame.getByRole("button", { name: "Done", exact: true }).click();
      await leafFrame
        .getByRole("heading", { name: "Selected in pane for the reports page" })
        .waitFor();
      await page.getByText("Revised in pane").waitFor();

      // A second page reveals the switcher bar and lets the user switch tabs.
      await composer.fill("Add second page");
      await composer.press("Enter");
      await page.getByText("Second ready").waitFor();
      await page
        .locator("[data-leaf-pane] [role=tab]", { hasText: "Second page" })
        .waitFor();
      await page
        .locator("[data-leaf-pane] [role=tab]", {
          hasText: "Choose what to build next",
        })
        .click();
      await leafFrame
        .getByRole("heading", { name: "Selected in pane for the reports page" })
        .waitFor();

      // Closing both pages shows the empty state.
      await composer.fill("Close pages");
      await composer.press("Enter");
      await page.getByText("Closed both").waitFor();
      await page.locator("[data-leaf-empty]").waitFor();

      assert.deepEqual(pageErrors, []);
      assert.deepEqual(server.pageErrors, []);
      assert.deepEqual(server.errors, []);
    } finally {
      await browser.close();
    }
  });
}

test("privately forwards live Leaf pages through pi.ports, updates frame-src, and closes forwards on page close", async (t) => {
  const carrierDir = await realpath(await mkdtemp(join(tmpdir(), "leaf-carrier-")));
  t.after(() => rm(carrierDir, { recursive: true, force: true }));
  await writeFile(
    join(carrierDir, "plugin.json"),
    JSON.stringify({
      name: "test.carrier",
      version: "0.1.0",
      title: "Test carrier",
      description: "In-memory forward carrier and relay address for Leaf tests.",
      requires: ["pi.environments", "pi.ports"],
    }),
  );
  await writeFile(
    join(carrierDir, "server.ts"),
    `import { contribute, defineFacet, plugin } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { Forward, ForwardId, MachineForwards } from "@earendil-works/pi-roam/v1/ports";
import { PublicAddresses } from "@earendil-works/pi-roam/v1/server";
import { ForwardCarriers, type ForwardCarrier } from "@earendil-works/pi-roam/v1/server/ports";

const p = plugin("test.carrier");

export default defineFacet((host) => {
  contribute(host, p.id("carrier"), (self) => {
    const byPort = new Map<number, Forward>();
    const observers = new Set<(next: MachineForwards) => void>();
    const snapshot = (): MachineForwards => ({
      status: { kind: "ready" },
      forwards: [...byPort.values()],
    });
    const notify = () => {
      const snap = snapshot();
      for (const fn of observers) fn(snap);
    };
    const carrier: ForwardCarrier = {
      kind: ThisDevice.name,
      async follow(_machine, observer) {
        const push = (snap: MachineForwards) => observer.advance({ kind: "value", value: snap });
        observers.add(push);
        return { value: snapshot(), detach: () => { observers.delete(push); } };
      },
      async read() {
        return snapshot();
      },
      async open(_machine, req) {
        const id = (\`fwd\${req.port}\`) as ForwardId;
        const fwd: Forward = {
          forward: id,
          port: req.port,
          name: req.name ?? "",
          public: req.public ?? false,
          opened: req.opened,
          url: \`https://fwd--test--\${req.port}.relay.example\`,
          publicUrl: null,
        };
        byPort.set(req.port, fwd);
        notify();
        return fwd;
      },
      async setPublic(_machine, req) {
        for (const [port, fwd] of byPort) {
          if (fwd.forward === req.forward) {
            const next = { ...fwd, public: req.public };
            byPort.set(port, next);
            notify();
            return next;
          }
        }
        throw new Error("unknown forward");
      },
      async close(_machine, id) {
        for (const [port, fwd] of byPort) {
          if (fwd.forward === id) {
            byPort.delete(port);
            notify();
          }
        }
      },
    };
    self.contribute(ForwardCarriers, [carrier]);
    self.contribute(PublicAddresses, {
      kind: "relay",
      base: "https://my-pi.relay.example",
      joinUrl: "https://my-pi.relay.example/join",
    });
  });
});
`,
  );

  const { dir, plugin, server, machine } = await setupFixture(t, {
    extraPlugins: [carrierDir],
    leaveOut: ["radius"],
  });
  const h = await testHarness(
    server,
    {
      plugins: [
        plugin,
        builtInPlugin("tools"),
        builtInPlugin("environments"),
        builtInPlugin("ports"),
      ],
      location: { machine, folder: dir as FolderPath },
      settings: "agent thing",
    },
    context,
  );
  try {
    h.respond([
      bash(
        "leaf page init ideas >/dev/null && cp source.html ideas/index.html && leaf server start ideas",
      ),
      answer("Ready"),
    ]);
    await h.ask("Make a page", context);
    const started = h.results()[0]!;
    assert.equal(started.isError, false, started.text);
    const { url } = JSON.parse(started.text);
    const leafPort = new URL(url).port;
    const expectedOrigin = `https://fwd--test--${leafPort}.relay.example`;

    const pages = await h.host.root(async (ctx) => {
      const ref = await ctx.get(LeafPages, { session: h.session });
      return until(
        ref.pages!,
        (rows) => rows.length === 1 && rows[0]?.remoteUrl !== null,
        ctx,
      );
    }, context);
    assert.equal(pages[0]?.url, url);
    assert.equal(
      pages[0]?.remoteUrl,
      `${expectedOrigin}${new URL(url).pathname}${new URL(url).search}`,
    );

    const cspWhileOpen =
      (await fetch(`http://127.0.0.1:${server.port}/`)).headers.get(
        "content-security-policy",
      ) ?? "";
    assert.match(cspWhileOpen, /frame-src[^;]*https:\/\/\*\.relay\.example/);
    assert.match(
      cspWhileOpen,
      new RegExp(`frame-src[^;]*${expectedOrigin.replaceAll(".", "\\.")}`),
    );

    h.respond([bash("leaf page close ideas"), answer("Closed")]);
    await h.ask("Close the page", context);
    await h.host.root(async (ctx) => {
      const ref = await ctx.get(LeafPages, { session: h.session });
      return until(ref.pages!, (rows) => rows.length === 0, ctx);
    }, context);

    // Wait briefly for the router to recompose without the closed forward's origin.
    let cspAfterClose = "";
    for (let i = 0; i < 20; i += 1) {
      cspAfterClose =
        (await fetch(`http://127.0.0.1:${server.port}/`)).headers.get(
          "content-security-policy",
        ) ?? "";
      if (!cspAfterClose.includes(expectedOrigin)) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(
      !cspAfterClose.includes(expectedOrigin),
      `expected closed forward origin to leave frame-src: ${cspAfterClose}`,
    );
    assert.match(cspAfterClose, /frame-src[^;]*https:\/\/\*\.relay\.example/);
    assert.deepEqual(server.errors, []);
    assert.deepEqual(h.errors, []);
  } finally {
    await h.close(context);
  }
});
