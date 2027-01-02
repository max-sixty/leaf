/** Things people do on Leaf pages with a phone, done each night on a simulated iPhone
 *  and Android phone, with their own browsers and on-screen keyboards. A job that fails is
 *  done again at once, and reported when it fails twice (`.github/workflows/phone-suite.yaml`).
 *
 *  To try one on a phone you have rented (`leaf-dev phone`), on its machine, in `leaf/`:
 *
 *    agent-device close; pnpm run test:e2e --project=phones -g "half-written" */
import { leafPage, type SeedEvent, type ServedPage } from "../harness/serve.ts";
import { ANDROID } from "./hand.ts";
import {
  begins,
  covers,
  expect,
  inSight,
  type Look,
  near,
  type Part,
  type Person,
  test,
} from "./person.ts";

const LIGHT = "Volunteers carry the lighter boxes first, and the shelves stay up. ";
const LONG =
  "The old room stays open for returns until the new one has kept regular hours. ".repeat(
    4,
  );

/** A long page about moving a tool library, with `middle` halfway down it. */
const library = (person: Person, title: string, middle = "") =>
  leafPage(
    title,
    `<h1>${title}</h1>
<p>The library moves to the old <span id="high">bakery</span> in March, and members can borrow until Friday noon.</p>
${Array.from({ length: 8 }, (_, i) => `<h2>Step ${i + 1}</h2><p>${LIGHT.repeat(3)}</p>`).join("\n")}
<p id="passage">The <span id="low">benches</span> go last, because the van needs its ramp down. ${LIGHT}</p>
${middle}
${Array.from({ length: 8 }, (_, i) => `<h2>Step ${i + 9}</h2><p>${LIGHT.repeat(3)}</p>`).join("\n")}`,
    { head: person.head(title) },
  );

const said = (id: string, author: "user" | "agent", text: string) => ({
  kind: (id === "opening" ? "comment" : "reply") as "comment" | "reply",
  id,
  author,
  revision: 1,
  text,
  ...(id === "opening"
    ? { anchor: { section: "", element: "passage", quote: "benches" } }
    : { parent: "opening" }),
});
const THREAD = [
  said("opening", "user", "Why last?"),
  said("first", "agent", LONG),
  said("again", "user", "Who drives the van?"),
  said("second", "agent", LONG),
];

const sentOnce = (served: ServedPage, words: string) =>
  expect
    .poll(
      async () =>
        (await served.readEvents()).filter((event) =>
          JSON.stringify(event).toLowerCase().includes(words),
        ).length,
      { message: `“${words}” should be on the page's log once` },
    )
    .toBe(1);

async function openCommentOn(person: Person, words: Part) {
  await person.hold(words);
  await person.until(
    "offered to comment on held words",
    ({ boxes }) => "the offer to comment" in boxes,
  );
  await person.press("the offer to comment");
  await person.until(
    "opened a comment box",
    ({ focus }) => focus === "the comment box",
  );
}

async function reply(person: Person, served: ServedPage, words: string) {
  await person.press("the words lower down");
  await person.until("opened the thread", ({ boxes }) => "the reply box" in boxes);
  const before = await person.look();
  await person.press("the reply box");
  await person.type("the reply box", words);
  await person.press("the reply's Send");
  await sentOnce(served, words);
  await person.keyboardGone();
  await person.finds("Replying left the page somewhere else", ({ boxes }) =>
    near(boxes["the words lower down"], before.boxes["the words lower down"]),
  );
}

/** Have the agent answer in the open thread, first saying that it's at work. */
async function answer(served: ServedPage, to: Parameters<ServedPage["postReply"]>[0]) {
  await served.postReply(to, "Reading the plan", { progress: true });
  await served.postReply(to, `It closes on Sunday. ${LONG}`);
}
const answered = (now: Look) =>
  (now.text["the last message"] ?? "").includes("It closes on Sunday.") &&
  begins(now.boxes["the last message"], now, now.boxes["the reply box"]?.[1]);

test("comment on a word near the top of a page, and on one lower down", async ({
  person,
}) => {
  const served = await person.serve(library(person, "Moving day"));
  await person.open("Moving day", served);
  for (const [part, words] of [
    ["the words near the top", "which one"],
    ["the words lower down", "go first"],
  ] as const) {
    await person.scrollTo(part);
    await openCommentOn(person, part);
    await person.type("the comment box", words);
    await person.finds(
      "The comment box covers the words it is about",
      ({ boxes }) => !covers(boxes["the comment box"], boxes[part]),
    );
    await person.finds("The words they comment on left the screen", (now) =>
      inSight(now.boxes[part], now),
    );
    await person.press("the comment's Send");
    await sentOnce(served, words);
    await person.until("showed the sent comment", ({ text }) =>
      (text["the last message"] ?? "").toLowerCase().includes(words),
    );
    await person.finds("The comment they sent is out of sight", (now) =>
      inSight(now.boxes["the last message"], now),
    );
    await person.press("the thread's Close");
  }
});

test("reply in a long thread, and read the answer", async ({ person }) => {
  const served = await person.serve(library(person, "Long thread"), { events: THREAD });
  await person.open("Long thread", served);
  await person.scrollTo("the words lower down");
  await reply(person, served, "and after");
  await answer(served, {
    responds: (await served.readEvents()).at(-1)!["id"] as string,
  });
  await person.finds(
    "The answer stays out of sight, perhaps under “New reply”",
    answered,
  );
});

test("pick an option in a thread, and read the answer", async ({ person }) => {
  const served = await person.serve(library(person, "Which way"), {
    events: [
      ...THREAD,
      said(
        "ask",
        "agent",
        `How should they travel?

<lf-options id="carrying"><lf-option id="by-van" label="By van"><strong>By van</strong> One trip, on Saturday.</lf-option>
<lf-option id="by-hand" label="By hand"><strong>By hand</strong> Ten people, all weekend.</lf-option></lf-options>`,
      ),
    ],
  });
  await person.open("Which way", served);
  await person.scrollTo("the words lower down");
  await person.press("the words lower down");
  await person.until("opened the thread", ({ boxes }) => "the option" in boxes);
  // The thread can open with the question under its foot, where its own ⌄ stands too.
  const seen = (now: Look) =>
    inSight(now.boxes["the option"], now, now.boxes["the reply box"]![1] - 40);
  for (let tries = 0; tries < 6 && !seen(await person.look()); tries++)
    await person.drag("the panel", -120);
  const before = await person.look();
  await person.press("the option");
  await expect
    .poll(
      async () => JSON.stringify((await served.readEvents()).slice(THREAD.length + 1)),
      { message: "The pick should reach the page's log" },
    )
    .toContain('"by-van"');
  await person.finds("Picking left the page somewhere else", ({ boxes }) =>
    near(boxes["the words lower down"], before.boxes["the words lower down"]),
  );
  await answer(served, { parent: "opening" });
  // The thread keeps the question in sight, with New reply where the answer has no room.
  await person.until(
    "showed that an answer came",
    (now) => "New reply" in now.boxes || answered(now),
  );
  if ("New reply" in (await person.look()).boxes) await person.press("New reply");
  await person.finds("The answer stays out of sight", answered);
});

test("edit a draft, and put the keyboard away", async ({ person }) => {
  const served = await person.serve(
    library(
      person,
      "The notice",
      `<lf-draft id="notice"><pre>\nThe library is closed on Saturday.</pre></lf-draft>`,
    ),
  );
  await person.open("The notice", served);
  await person.scrollTo("the draft");
  await person.press("the draft");
  await person.until("opened the draft", ({ focus }) => focus === "the draft's editor");
  await person.type("the draft's editor", "sorry ");
  await person.lowerKeyboard();
  // Android's Back leaves the editor open, and a tap elsewhere then sends the edit.
  if (ANDROID) await person.press("the words lower down");
  await sentOnce(served, "sorry");
});

/** Fleet's page as `packages/fleet/scripts/start.ts` writes it. */
function serveFleet(person: Person, events: readonly SeedEvent[] = []) {
  const fills =
    "main { --lf-full-height: 1; display: flex; flex-direction: column; block-size: 100dvh; padding: 0 }";
  const icon = '<lf-icon id="fleet-icon"></lf-icon>';
  return person.serve(
    leafPage("Fleet", `<lf-fleet id="fleet">${icon}</lf-fleet>`, {
      head: `${person.head("Fleet")}<style>${fills}</style>`,
      layout: "workspace",
    }).replace("<html", '<html class="fleet-page"'),
    { packages: ["ui", "fleet"], reading: false, events },
  );
}

test("write to Fleet's agent in a thread of its chat", async ({ person }) => {
  const events = THREAD.map((event) => ({ ...event, anchor: undefined }));
  await person.open("Fleet", await serveFleet(person, events));
  await person.press("Fleet's list button");
  await person.press("Fleet's Summary");
  await person.press("the Summary's options");
  await person.press("Fleet's Chat button");
  await person.press("the Summary's options");
  await person.press("the thread in the chat's list");
  await person.press("the thread's box");
  await person.type("the thread's box", "start now");
  // The thread stands at its end, past which a finger could move the window instead.
  await person.drag("the thread's box", -200);
  await person.finds("Fleet's bar left the screen as they dragged", (now) =>
    inSight(now.boxes["Fleet's list button"], now),
  );
});

test("in Fleet, open a page from the list, reply on it, and go back", async ({
  person,
}) => {
  const pages: Record<string, ServedPage> = {};
  for (const title of ["First library", "Second library"])
    pages[title] = await person.serve(library(person, title), {
      events: THREAD,
      lifetime: "persistent",
    });
  await person.open("Fleet", await serveFleet(person), Object.values(pages));
  const openOther = async () => {
    await person.press("Fleet's list button");
    if (!("Fleet's row" in (await person.look()).boxes))
      await person.press("Fleet's folded group");
    const { text } = await person.look();
    const other = Object.keys(pages).find((title) =>
      text["Fleet's row"]?.includes(title),
    );
    await person.press("Fleet's row");
    await person.turnTo(other!);
    return other!;
  };
  const opened = await openOther();
  await person.scrollTo("the words lower down");
  await reply(person, pages[opened]!, "start now");
  await person.turnTo("Fleet");
  await person.finds("Fleet's bar is out of sight with the keyboard gone", (now) =>
    inSight(now.boxes["Fleet's list button"], now),
  );
  expect(await openOther(), "The list led back to the same page").not.toBe(opened);
});

const PROGRAM = `<lf-playground id="sign" label="How should the sign read?" controls="top"><form>
  <fieldset><label><span>Words</span><input type="text" name="words" value=""></label>
  <label><span>Size, <output for="size">12</output> pt</span><input type="range" name="size" min="0" max="24" value="12"></label></fieldset>
  <footer><button>Use this sign</button></footer></form><p>The sign hangs by the door.</p></lf-playground>`;

test("scroll slowly and with a flick, starting on a slider and on a chart", async ({
  person,
}) => {
  const served = await person.serve(
    library(
      person,
      "Scrolling",
      `${PROGRAM}
<lf-chart id="loans"><pre>{ariaLabel: "Loans by month", marks: [Plot.barY([{month: "Jan", loans: 31}, {month: "Feb", loans: 26}, {month: "Mar", loans: 12}], {x: "month", y: "loans"})]}</pre></lf-chart>`,
    ),
  );
  await person.open("Scrolling", served);
  for (const part of ["the slider", "the chart"] as const)
    for (const how of ["drag", "flick"] as const) {
      await person.scrollTo(part, 0.35);
      const before = await person.look();
      await person[how](part, -200);
      const after = await person.look();
      const what = `a ${how} from ${part}`;
      expect(
        after.scrolled - before.scrolled,
        `The page didn't scroll with ${what}`,
      ).toBeGreaterThan(120);
      expect(after.text["the slider"], `The slider moved with ${what}`).toBe(
        before.text["the slider"],
      );
      expect(after.picked, `${what} selected words`).toBe("");
      expect(after.zoom, `${what} zoomed the page`).toBe(1);
      expect(after.boxes, `${what} opened a comment box`).not.toHaveProperty(
        "the comment box",
      );
    }
});

test("search a table, and type in a playground's field", async ({ person }) => {
  const served = await person.serve(
    leafPage(
      "The shelves",
      `<h1>The shelves</h1><lf-filter id="find-tool" by="Shelf"><table id="tools">
<thead><tr><th>Tool</th><th>Shelf</th></tr></thead><tbody>
<tr><td>Clamp</td><td>A</td></tr><tr><td>Drill</td><td>B</td></tr><tr><td>Plane</td><td>B</td></tr><tr><td>Saw</td><td>C</td></tr>
</tbody></table></lf-filter><p>${LONG}</p>${PROGRAM}<p>${LONG}</p><p>${LONG}</p><p>${LONG}</p>`,
      { head: person.head("The shelves") },
    ),
  );
  await person.open("The shelves", served);
  await person.press("the search");
  await person.type("the search", "drill");
  await person.until("narrowed the table to Drill", ({ text }) =>
    (text["the first row"] ?? "").includes("Drill"),
  );
  await person.lowerKeyboard();
  await person.scrollTo("the playground's field");
  await person.press("the playground's field");
  await person.type("the playground's field", "open late");
  expect((await person.look()).zoom, "Typing zoomed the page").toBe(1);
});

test("follow a link, and press Back", async ({ person }) => {
  const second = await person.serve(library(person, "The van"));
  const { pathname, search, port } = new URL(second.url);
  const first = await person.serve(
    library(
      person,
      "The plan",
      `<p><a id="onward" href="http://127.0.0.1:${port}${pathname}${search}">What the van holds</a></p>`,
    ),
  );
  await person.open("The plan", first, [second]);
  await person.scrollTo("the link");
  const before = await person.look();
  await person.press("the link");
  await person.turnTo("The van");
  await person.back("The plan");
  await person.finds(
    "Back brought them to another place on the page",
    ({ scrolled }) => Math.abs(scrolled - before.scrolled) < 60,
  );
});

test("leave the browser, and come back to a half-written comment", async ({
  person,
}) => {
  const served = await person.serve(library(person, "Half a thought"));
  await person.open("Half a thought", served);
  await person.scrollTo("the words lower down");
  await openCommentOn(person, "the words lower down");
  await person.type("the comment box", "could it ");
  await person.leaveAndReturn();
  await person.finds("The half-written comment is gone", ({ text }) =>
    (text["the comment box"] ?? "").toLowerCase().includes("could it"),
  );
  await person.finds("The half-written comment is out of sight", (now) =>
    inSight(now.boxes["the comment box"], now),
  );
  await person.press("the comment box");
  await person.type("the comment box", "wait");
  await person.press("the comment's Send");
  await sentOnce(served, "could it wait");
});
