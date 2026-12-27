/** Fixture-builder corpus and companion-seed validation journeys through the real
 *  `dev/ts/lib/page-fixtures.ts` builder (`readFixture` + `preparePage`). */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage, runLeaf } from "../harness/serve.ts";
import { REPO_ROOT } from "../harness/session.ts";
import { discoverProductFixtures, prepareFixture } from "./fixtures-helper.ts";

test.use({ watchShifts: false });

const { authored: AUTHORED_SOURCES, notes: NOTE_FIXTURES } = discoverProductFixtures();
const PAGE_FIXTURES: readonly (string | "corpus")[] = [
  ...AUTHORED_SOURCES,
  ...NOTE_FIXTURES,
  "corpus",
];

// One case per fixture, named by its relative path since notes may each keep a
// `playground.html`, so every failing fixture is reported and cases spread across workers.
for (const target of PAGE_FIXTURES) {
  const label =
    target === "corpus"
      ? "corpus"
      : path
          .relative(REPO_ROOT, target)
          .replace(/\.html$/, "")
          .split(path.sep)
          .join("/");

  test(`page fixture passes leaf page check (${label})`, async ({
    browserName,
    isolatedSession: session,
  }) => {
    test.skip(
      browserName !== "chromium",
      "leaf page check launches its own Chromium via LEAF_BROWSER_EXECUTABLE",
    );
    prepareFixture(target, path.join(session.dir, "page"), session.env, {
      cwd: session.dir,
      checkEachVersion: true,
    });
  });
}

// Companion `.jsonl` seeds are hand-written and bypass `leaf thread reply` when
// admitted by fixture builders, so this gate drives them through the real CLI door
// rather than duplicating its markup checks (a copied list would miss new checks).
test("every seeded fragment passes the real thread reply door", async ({
  browserName,
  isolatedSession: session,
}) => {
  test.skip(
    browserName !== "chromium",
    "runs CLI validation across all seeded examples once on the Chromium project",
  );
  const seeded = AUTHORED_SOURCES.filter((source) =>
    fs.existsSync(source.replace(/\.html$/, ".jsonl")),
  );
  expect(
    seeded.length,
    "no example ships a log; this gate is reading nothing",
  ).toBeGreaterThan(0);

  let read = 0;
  for (const example of seeded) {
    const logPath = example.replace(/\.html$/, ".jsonl");
    const fragments = fs
      .readFileSync(logPath, "utf8")
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as { text?: string; question?: boolean })
      .filter((event) => /<[a-z]/.test(event.text ?? "") || Boolean(event.question));
    if (fragments.length === 0) continue;

    const pageDir = path.join(session.dir, `door-${path.basename(example, ".html")}`);
    prepareFixture(example, pageDir, session.env, {
      cwd: session.dir,
      seedLog: false,
    });

    const opened = JSON.parse(
      await runLeaf(
        [
          "thread",
          "create",
          pageDir,
          "--title",
          "Agent thread",
          "--text",
          "what a user would ask",
        ],
        session.env,
        { cwd: session.dir },
      ),
    ) as { id: string };

    for (const event of fragments) {
      read += 1;
      await runLeaf(
        [
          "thread",
          "reply",
          pageDir,
          opened.id,
          "--text",
          event.text ?? "",
          ...(event.question ? ["--question"] : []),
        ],
        session.env,
        { cwd: session.dir },
      );
    }
  }
  expect(
    read,
    "no seeded event carries HTML or a question — see examples/AGENTS.md on what a log is for",
  ).toBeGreaterThan(0);
});

test("a seed no writer could send stops the page it seeds", async ({
  browserName,
  isolatedSession: session,
}) => {
  test.skip(
    browserName !== "chromium",
    "runs CLI validation once on the Chromium project",
  );
  const sourcePath = path.join(session.dir, "seeded.html");
  const seedPath = path.join(session.dir, "seeded.jsonl");
  fs.writeFileSync(
    sourcePath,
    leafPage("Seeded", '<h1>Seeded</h1><p id="plan">Ship soon.</p>'),
    "utf8",
  );
  const stored: Record<string, unknown> = {
    kind: "comment",
    author: "user",
    revision: 1,
    text: "Why this plan?\u2028Spring is soon.",
    anchor: { element: "plan" },
    attention: true,
  };
  fs.writeFileSync(seedPath, `${JSON.stringify(stored)}\n`, "utf8");

  expect(() =>
    prepareFixture(sourcePath, path.join(session.dir, "page"), session.env, {
      cwd: session.dir,
    }),
  ).toThrow(/attention/);

  delete stored["attention"];
  fs.writeFileSync(seedPath, `${JSON.stringify(stored)}\n`, "utf8");
  const admittedDir = path.join(session.dir, "admitted");
  prepareFixture(sourcePath, admittedDir, session.env, {
    cwd: session.dir,
  });

  const comments = fs
    .readFileSync(path.join(admittedDir, "events.jsonl"), "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((event) => event["kind"] === "comment");
  expect(comments).toHaveLength(1);
  expect(comments[0]!["attention"]).toBe(true);
  expect(comments[0]!["text"]).toBe(stored["text"]);
});
