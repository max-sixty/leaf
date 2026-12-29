/** Proof that tests sharing a worker's Leaf host (`leaf-host/main.ts`) share no page,
 *  log, key, address, state home or settings: two sessions as two tests get them, side
 *  by side on one host. And that a page's own background work goes on there once its
 *  server has started, as it does in a `leaf` process. */
import fs from "node:fs";
import path from "node:path";
import { expect, test as base } from "../harness/fixtures.ts";
import {
  createServeFixture,
  leafPage,
  runLeaf,
  type ServedPage,
} from "../harness/serve.ts";
import { createIsolatedSession, type IsolatedSession } from "../harness/session.ts";
import { claimPage } from "./margin/helpers.ts";

interface OtherTest {
  readonly session: IsolatedSession;
  readonly served: ServedPage;
}

const test = base.extend<{ openAs: (name: string) => Promise<OtherTest> }>({
  openAs: async ({ pageTemplates, leafHost }, use) => {
    const ends: Array<() => Promise<void>> = [];
    await use(async (name) => {
      const session = createIsolatedSession();
      const serve = createServeFixture(
        session.dir,
        session.env,
        pageTemplates,
        leafHost,
      );
      ends.push(async () => {
        await serve.stopAll();
        session.cleanup();
      });
      const served = await serve(
        leafPage(name, `<h1 id="h">${name}</h1><p id="p">Only in ${name}.</p>`),
      );
      return { session, served };
    });
    for (const end of ends) await end();
  },
});

const comment = (text: string) => ({ kind: "comment", revision: 1, text });

test("tests on one Leaf host share no page, log, key or state home", async ({
  leafHost,
  openAs,
}) => {
  const first = await openAs("first");
  await first.served.postEvent(comment("said in first"));

  const second = await openAs("second");
  await second.served.postEvent(comment("said in second"));

  // Each claims its page in its own state home, which lists no other's.
  const listed = async ({ session, served }: OtherTest) => {
    await leafHost.run(["page", "claim", served.pageDir], session.env);
    const list = await leafHost.run(["page", "list"], session.env);
    return (JSON.parse(list) as { pages: { page: string }[] }).pages.map(
      ({ page }) => page,
    );
  };
  expect(await listed(first)).toEqual([first.served.pageDir]);
  expect(await listed(second)).toEqual([second.served.pageDir]);

  const said = async ({ served }: OtherTest) =>
    (await served.readEvents()).flatMap((event) => event["text"] ?? []);
  expect(await said(first)).toContain("said in first");
  expect(await said(first)).not.toContain("said in second");
  expect(await said(second)).toContain("said in second");
  expect(await said(second)).not.toContain("said in first");

  // Neither page answers at the other's address, or for the other's key.
  const one = new URL(first.served.url);
  const two = new URL(second.served.url);
  expect(two.origin).not.toBe(one.origin);
  expect(await (await fetch(two)).text()).toContain("Only in second.");
  expect((await fetch(new URL(one.pathname + one.search, two))).ok).toBe(false);
  const wrongKey = new URL(two);
  wrongKey.search = one.search;
  expect((await fetch(wrongKey)).ok).toBe(false);

  // One test's end leaves the other's page up.
  await first.served.stop();
  await expect(fetch(one)).rejects.toThrow();
  expect((await fetch(two)).ok).toBe(true);
});

test("Leaf names a thread by itself on a page the host serves", async ({ openAs }) => {
  const { session, served } = await openAs("named");
  await claimPage(served, session.env);
  const said = await served.postEvent(comment("Which feeder is empty?"));

  // Leaf's server asks the session for a title in a file in the state home. Nothing
  // follows that here, so the test answers as the session would.
  const sessions = path.join(session.env["XDG_STATE_HOME"]!, "leaf", "sessions");
  const asked = () =>
    fs
      .readdirSync(sessions)
      .flatMap((name) => /\.completion@\d+\.(\w+)$/.exec(name)?.[1] ?? []);
  await expect.poll(asked).toHaveLength(1);
  await runLeaf(["hook", "--harness", "claude-code", "--fork"], session.env, {
    input: JSON.stringify({
      session_id: session.env["CLAUDE_CODE_SESSION_ID"],
      basis: { kind: "completion", completion: asked()[0] },
      text: JSON.stringify({ title: "Empty feeder" }),
    }),
  });

  const titles = async () =>
    (await served.readEvents())
      .filter(({ kind }) => kind === "thread_title")
      .map(({ thread, title }) => [thread, title]);
  await expect.poll(titles).toEqual([[said.id, "Empty feeder"]]);
});

test("warm host commands and locked log appends stay isolated across sessions", async ({
  openAs,
}) => {
  const first = await openAs("alpha");
  const second = await openAs("beta");

  const appended = await first.served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: "Appended in alpha",
  });
  expect(
    (await first.served.readEvents()).some((event) => event.id === appended.id),
  ).toBe(true);
  expect(
    (await second.served.readEvents()).some((event) => event.id === appended.id),
  ).toBe(false);

  const task = await first.served.leafJson<{ readonly id: string }>([
    "task",
    "create",
    first.served.pageDir,
    "page",
    "--title",
    "Alpha task",
  ]);
  await first.served.run([
    "task",
    "status",
    first.served.pageDir,
    task.id,
    "running",
    "--text",
    "Working in alpha",
  ]);

  const bound = path.join(first.session.dir, "notes.md");
  fs.writeFileSync(bound, "Alpha notes\n", "utf8");
  await first.served.run(["file", "bind", first.served.pageDir, "notes", bound]);
  await first.served.run(
    [
      "data",
      "set",
      first.served.pageDir,
      "piped",
      "--contract",
      "text-document",
      "--file",
      "-",
    ],
    {
      input: JSON.stringify("Piped in alpha"),
    },
  );

  await first.served.run(["page", "claim", first.served.pageDir]);
  const waited = JSON.parse(
    await runLeaf(["wait", first.served.pageDir], first.session.env),
  ) as { readonly id: string };
  await first.served.run(["delivery", "ack", waited.id]);
  await expect(second.served.run(["delivery", "ack", waited.id])).rejects.toThrow();

  await first.served.run([
    "session",
    "end",
    first.session.env["CLAUDE_CODE_SESSION_ID"]!,
  ]);

  const firstEvents = await first.served.readEvents();
  expect(firstEvents.some((event) => event.kind === "task")).toBe(true);
  expect(
    firstEvents.some(
      (event) => event.kind === "task_status" && event.state === "running",
    ),
  ).toBe(true);
  expect(firstEvents.some((event) => event.kind === "ack")).toBe(true);
  expect((await second.served.readEvents()).map((event) => event.kind)).toEqual([
    "version",
  ]);
});
