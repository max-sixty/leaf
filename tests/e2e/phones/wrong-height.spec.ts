/** Writing on a simulated iPhone whose Safari gives the wrong height above its keyboard. A
 *  second after the keyboard rises, iOS 27.2 can count the bar Safari draws over the page as
 *  room (`browser/runtime/dom/on-screen-keyboard.ts`). Only some rises do it, so each page
 *  here does it to every one, over the height Safari really gives.
 *
 *  What is in sight is read against the keyboard and bar the phone draws, never against the
 *  height the page is given. */
import fs from "node:fs";
import path from "node:path";
import { leafPage, type ServedPage } from "../harness/serve.ts";
import type { Box } from "./eye.ts";
import { ANDROID, hand } from "./hand.ts";
import { expect, inSight, type Look, type Part, type Person, test } from "./person.ts";

test.skip(ANDROID, "Only an iPhone's Safari gives this height");

/** What these jobs look for besides `person.ts`'s parts. The last two are empty
 *  marks in the page that answer for what no selector finds (`mark`). */
const PARTS = {
  "the message's Edit": '.lf-fp-view[data-lf-route="thread"] .lf-msg-edit',
  "the edit's box": ".lf-msg-editor leaf-text",
  "the edit's Save": ".lf-msg-edit-save",
  "the notice": ".lf-fp-peek[data-lf-shown]",
  "the line being typed": "#typed-line",
  "what the notice holds": "#held-notice",
} as const;
type Seen = Part | keyof typeof PARTS;
const boxOf = (look: Look, part: Seen) =>
  (look.boxes as Partial<Record<Seen, Box>>)[part];
const textOf = (look: Look, part: Seen) => look.text[part] ?? "";
// The person finds any part the page reports, though they are typed for their own.
const press = (person: Person, part: Seen) => person.press(part as Part);

/** How much of Safari's bar the wrong height counts as room: iOS 27.2 gave 484 for 384. */
const OVER = 100;

function misreport(over: number): void {
  const viewport = visualViewport!;
  const { get } = Object.getOwnPropertyDescriptor(VisualViewport.prototype, "height")!;
  const real = () => get!.call(viewport) as number;
  const keyboardUp = () => real() < document.documentElement.clientHeight * 0.75;
  let least = Infinity;
  let due = 0;
  let wrong = false;
  // Where Safari makes the mistake itself, nothing is added to it.
  Object.defineProperty(VisualViewport.prototype, "height", {
    get: () => (wrong && keyboardUp() ? Math.max(real(), least + over) : real()),
  });
  viewport.addEventListener("resize", () => {
    if (keyboardUp()) {
      least = Math.min(least, real());
      due ||= window.setTimeout(() => {
        wrong = true;
        viewport.dispatchEvent(new Event("resize"));
      }, 1_000);
      return;
    }
    clearTimeout(due);
    due = 0;
    wrong = false;
    least = Infinity;
  });
}

function mark(): void {
  // Leaf draws the page's nodes afresh as it starts, so a mark is told on each of them.
  const tell = (id: string, name: string, told: PropertyDescriptor) => {
    const node = document.getElementById(id);
    if (node && !Object.hasOwn(node, name)) Object.defineProperty(node, name, told);
  };
  const lineBox = () => {
    const field = document.querySelector("leaf-text:focus") as
      | (Element & { caretBox: DOMRect })
      | null;
    if (!field) return new DOMRect();
    const { left, top, bottom } = field.caretBox;
    return new DOMRect(left, top, 1, bottom - top);
  };
  const notice = () =>
    document.querySelector(".lf-fp-peek[data-lf-shown]")?.getAttribute("data-lf-kind");
  setInterval(() => {
    tell("typed-line", "getBoundingClientRect", { value: lineBox });
    tell("held-notice", "value", { get: notice });
  }, 100);
}

const LIGHT = "Volunteers carry the lighter boxes first, and the shelves stay up. ";
const steps = (from: number) =>
  Array.from(
    { length: 8 },
    (_, at) => `<h2>Step ${from + at}</h2><p>${LIGHT.repeat(3)}</p>`,
  ).join("\n");
const library = (person: Person, title: string, version = 1) => {
  const parts = JSON.stringify(PARTS).slice(1, -1);
  const head = person
    .head(title)
    .replace("}})</script>", () => `,${parts}}})</script>`);
  return leafPage(
    title,
    `<h1>${title}</h1>${steps(1)}
<p id="passage">The <span id="low">benches</span> go last, because the van needs its ramp down. ${LIGHT}<i id="typed-line"></i><i id="held-notice"></i></p>
${steps(9)}`,
    {
      head: `<script>(${misreport})(${OVER});(${mark})()</script>${head}
<script type="module">window.version = ${version}</script>`,
    },
  );
};

const OPENING = {
  kind: "comment",
  id: "opening",
  author: "user",
  revision: 1,
  text: "Why last?",
  anchor: { section: "", element: "passage", quote: "benches" },
} as const;
const ANSWER =
  "The old room stays open for returns until the new one has kept regular hours. ";
const THREAD = [
  OPENING,
  ...["first", "second"].map((id) => ({
    kind: "reply",
    id,
    author: "agent" as const,
    revision: 1,
    text: ANSWER.repeat(4),
    parent: "opening",
  })),
];

/** While the keyboard is up and the height wrong: what they write in, its line and what
 *  sends it are in sight, and stand still. */
async function stands(person: Person, field: Seen, sends: Seen) {
  await expect
    .poll(async () => (await hand.keyboard()) !== null, {
      message: "The keyboard went away as they wrote",
    })
    .toBe(true);
  const { top } = (await hand.keyboard())!;
  await person.until(
    "was given the wrong height",
    ({ window }) => window[3] > top + OVER / 2,
  );
  const parts = [field, "the line being typed", sends] as const;
  // What the thread scrolled away stands under its head line.
  const clear = (now: Look, box: Box | undefined) =>
    inSight(box, now, top) &&
    box![1] >= (boxOf(now, "the thread's Close")?.[3] ?? -Infinity) - 1;
  for (const part of parts)
    await person.finds(`${part} is out of sight or behind the keyboard`, (now) =>
      clear(now, boxOf(now, part)),
    );
  const first = await person.look();
  const later = await person.look(first.at + 1_000);
  const places = (look: Look) => [
    Math.round(look.scrolled),
    ...[...parts, "the words lower down" as const].map((part) =>
      boxOf(look, part)?.map(Math.round),
    ),
  ];
  expect(places(later), "The page moved by itself").toEqual(places(first));
}

/** Write `words` in `field`, `meanwhile` coming between the first and the second. */
async function write(
  person: Person,
  field: Seen,
  sends: Seen,
  [first, second]: readonly [string, string],
  meanwhile?: () => Promise<unknown>,
) {
  await person.type(field as Part, first);
  await stands(person, field, sends);
  await meanwhile?.();
  await person.type(field as Part, second);
  await stands(person, field, sends);
}

async function send(person: Person, served: ServedPage, sends: Seen, words: string) {
  await press(person, sends);
  await expect
    .poll(
      async () =>
        (await served.readEvents()).filter((event) =>
          JSON.stringify(event).toLowerCase().includes(words),
        ).length,
      { message: `“${words}” should be on the page's log once` },
    )
    .toBe(1);
  await person.keyboardGone();
}

async function openThread(person: Person) {
  await person.scrollTo("the words lower down", 0.4);
  await press(person, "the words lower down");
  await person.until("opened the thread", ({ boxes }) => "the reply box" in boxes);
}

test("comment on a word low on the page", async ({ person }) => {
  const served = await person.serve(library(person, "Moving day"));
  await person.open("Moving day", served);
  await person.scrollTo("the words lower down", 0.4);
  await person.hold("the words lower down");
  await person.until(
    "offered to comment on held words",
    ({ boxes }) => "the offer to comment" in boxes,
  );
  await press(person, "the offer to comment");
  await person.until(
    "opened a comment box",
    ({ focus }) => focus === "the comment box",
  );
  await write(person, "the comment box", "the comment's Send", [
    "could they go on the ",
    "first van with the shelves",
  ]);
  await send(person, served, "the comment's Send", "first van with the shelves");
});

test("reply in a thread about words low on the page", async ({ person }) => {
  const served = await person.serve(library(person, "Long thread"), { events: THREAD });
  await person.open("Long thread", served);
  await openThread(person);
  await press(person, "the reply box");
  await write(person, "the reply box", "the reply's Send", [
    "then we need the room ",
    "for one more week in march",
  ]);
  await send(person, served, "the reply's Send", "for one more week in march");
});

test("edit a sent comment as an answer arrives", async ({ person }) => {
  const served = await person.serve(library(person, "Second thoughts"), {
    events: [OPENING],
  });
  await person.open("Second thoughts", served);
  await openThread(person);
  await press(person, "the message's Edit");
  await person.until("opened the edit", ({ focus }) => focus === "the edit's box");
  await write(
    person,
    "the edit's box",
    "the edit's Save",
    [" and who has ", "the key to the van"],
    async () => {
      await served.postReply({ parent: "opening" }, ANSWER.repeat(4));
      await person.until("showed the answer", (now) =>
        textOf(now, "the panel").includes("regular hours"),
      );
      await stands(person, "the edit's box", "the edit's Save");
    },
  );
  await send(person, served, "the edit's Save", "the key to the van");
});

test("a newer page is said once the keyboard has gone", async ({ person }) => {
  const served = await person.serve(library(person, "News"), { events: THREAD });
  // The live page, since one at a version's own address stays at that version.
  await person.open("News", { ...served, url: served.baseUrl });
  await openThread(person);
  await press(person, "the reply box");
  await write(
    person,
    "the reply box",
    "the reply's Send",
    ["then we need ", "the room"],
    async () => {
      fs.writeFileSync(
        path.join(served.pageDir, "index.html"),
        library(person, "News", 2),
      );
      await person.until(
        "held the newer page's notice",
        (now) => textOf(now, "what the notice holds") === "ready",
      );
    },
  );
  const typing = await person.look();
  expect(textOf(typing, "what the notice holds")).toBe("ready");
  expect(typing.boxes, "A notice shows over the keyboard").not.toHaveProperty([
    "the notice",
  ]);
  await person.lowerKeyboard();
  await person.finds("No notice says that a newer page is ready", (now) =>
    inSight(boxOf(now, "the notice"), now),
  );
});
