/** What the user does on another device or tab, in answers. The undo columns then press
 *  the undo keys on this one. */
import { expect, type ElementHandle } from "playwright/test";
import { told } from "../../harness/waits.ts";
import {
  type Act,
  type Arrival,
  type Block,
  goThere,
  type Rig,
  type Subject,
} from "../matrix.ts";
import { device } from "./on.ts";

const still = (id: string, html: string): Block => ({ id, html, reworded: html });

const ASIDE = still(
  "aside-ask",
  '<lf-group id="aside-ask" label="Who drives?"><h2 id="aside-h">Who drives?</h2><lf-options id="aside">' +
    '<lf-option id="ann">Ann</lf-option><lf-option id="bo">Bo</lf-option></lf-options></lf-group>',
);
const BOARD = still(
  "jobs",
  '<lf-board id="jobs"><lf-column id="to-do" label="To do"><lf-card id="pack" label="Pack the tents"><strong>Pack the tents</strong></lf-card>' +
    '<lf-card id="fuel" label="Fill the tank"><strong>Fill the tank</strong></lf-card></lf-column><lf-column id="did" label="Done"></lf-column></lf-board>',
);
const CHANGE = still(
  "route",
  '<div id="route"><lf-suggestion id="route-change"><lf-old><p id="route-old">Take the coast road.</p></lf-old>' +
    `<lf-new><p>${"Take the hill road, which is shorter but has no shop. ".repeat(5)}</p></lf-new></lf-suggestion></div>`,
);

const choice = (widget: string, value: readonly string[]) => ({
  kind: "action",
  widget,
  verb: "choose",
  detail: { value },
  answered: true,
});

const answerOf = ({ acts, question }: Subject): Act | undefined =>
  acts?.answer ??
  (question && {
    event: choice(question.widget, [question.option]),
    sets: [question.widget],
  });
const wordsOf = ({ acts, question }: Subject): Act | undefined =>
  acts?.words ??
  (question && {
    event: {
      ...choice(question.widget, []),
      detail: { value: [], words: ["Whenever Sam is free"] },
    },
    sets: [question.widget],
  });

/** A column whose act the place names. */
const act = (name: string, read: (subject: Subject) => Act | undefined): Arrival => ({
  name,
  from: "device",
  fits: (_, subject) => read(subject) !== undefined,
  sets: (subject) => read(subject)!.sets,
  land: (rig) => device(rig, read(rig.subject)!.event),
});

const takeBack = (rig: Rig, undoes: string) =>
  device(rig, {
    kind: "undo",
    undoes,
    ...("answered" in answerOf(rig.subject)!.event && { answered: false }),
  });

/** The newest act in the place's own widget that still stands. */
async function standing({ served, subject }: Rig): Promise<string | undefined> {
  const events = await served.readEvents();
  const undone = new Set(events.map((event) => event["undoes"]));
  const held = events.findLast(
    ({ id, kind, widget }) =>
      kind === "action" &&
      widget === answerOf(subject)?.event["widget"] &&
      !undone.has(id),
  );
  return held && String(held["id"]);
}

/** The person has answered a question elsewhere on the page, and goes to the place. */
async function answerAside({ page, served }: Rig): Promise<void> {
  await page.locator("#ann").click();
  await expect
    .poll(async () =>
      (await served.readEvents()).some(({ widget }) => widget === "aside"),
    )
    .toBe(true);
  await told(page);
  // Left on the option, `c` would comment on it and `/` search the page.
  await page.keyboard.press("Escape");
}

/** What another device does before the undo columns press the keys: an answer in the
 *  place's own question, or else a card moved elsewhere. */
const answersThere = async (rig: Rig) => {
  const mine = answerOf(rig.subject) ?? rig.subject.acts?.part;
  return device(rig, mine?.event ?? MOVED);
};
const MOVED = {
  kind: "action",
  widget: "jobs",
  verb: "move",
  detail: { unit: "pack", value: "did", rank: "i" },
};

const HELD = `(() => { let at = document.activeElement; while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; return at; })()`;

/** The undo that the keys made, which takes the user's newest act, on whichever device
 *  they made it (`server/records/events.md`, "Undo"). */
async function undone({ served }: Rig): Promise<string[]> {
  const events = await served.readEvents();
  const undo = events.findLast(({ kind }) => kind === "undo");
  const earlier = events.slice(0, undo && events.indexOf(undo));
  const gone = new Set(earlier.map((event) => event["undoes"]));
  const newest = earlier.findLast(
    ({ id, author, kind }) =>
      author === "user" && !["undo", "read", "seen"].includes(kind) && !gone.has(id),
  );
  if (!undo) throw new Error("the undo keys took nothing back");
  return undo["undoes"] === newest?.["id"] ? [String(undo["id"])] : [];
}

const undoing = {
  from: "device",
  brings: [ASIDE, BOARD],
  first: answerAside,
  land: answersThere,
  sets: (subject: Subject) => (answerOf(subject) ?? subject.acts?.part)?.sets ?? [],
} as const satisfies Partial<Arrival>;

export const DEVICE_ANSWERS: readonly Arrival[] = [
  act("answers the question", answerOf),
  act("makes the same pick", ({ acts }) => acts?.same),
  act("presses Done", ({ acts }) => acts?.done),
  act("answers in words", wordsOf),
  {
    name: "takes the answer back",
    from: "device",
    fits: (_, subject) => answerOf(subject) !== undefined,
    sets: (subject) => [String(answerOf(subject)!.event["widget"])],
    async land(rig) {
      const stood = await standing(rig);
      if (stood) return takeBack(rig, stood);
      const [id] = await device(rig, answerOf(rig.subject)!.event);
      return [id!, ...(await takeBack(rig, id!))];
    },
  },
  act("sets another part", ({ acts }) => acts?.part),
  {
    ...act("sets another part unread", ({ acts }) => acts?.late),
    land: (rig) => device(rig, rig.subject.acts!.late!.event, 0),
  },
  {
    name: "answers elsewhere",
    from: "device",
    brings: [ASIDE],
    land: (rig) => device(rig, choice("aside", ["bo"])),
  },
  {
    name: "moves a card",
    from: "device",
    brings: [BOARD],
    land: (rig) => device(rig, MOVED),
  },
  ...(["accept", "reject"] as const).map((outcome): Arrival => ({
    name: `${outcome}s a suggestion`,
    from: "device",
    brings: [CHANGE],
    land: (rig) =>
      device(rig, {
        kind: "action",
        widget: rig.subject.suggestion ?? "route-change",
        verb: "decide",
        detail: { outcome },
        answered: true,
      }),
  })),
  {
    ...undoing,
    name: "answers, then undo here in the box",
    fits: ({ types, type }) => types !== false && !type,
    async next(rig) {
      await rig.page.keyboard.press("ControlOrMeta+z");
      await rig.page.waitForTimeout(300);
      // A keyboard with Shift down sends "Z"; "z" there is an undo on Linux.
      await rig.page.keyboard.press("ControlOrMeta+Shift+Z");
      await rig.page.waitForTimeout(300);
      return [];
    },
  },
  {
    ...undoing,
    name: "answers, then undo here out of the box",
    // It comes back to the box at its end, which in a file isn't where they were.
    fits: ({ types, type, settles }, { file }) =>
      types !== false && !type && !settles && !file,
    async next(rig) {
      const { page, place } = rig;
      const box = (await page.evaluateHandle(HELD)) as ElementHandle<HTMLElement>;
      await page.locator("#above-9").click({ position: { x: 4, y: 8 } });
      await page.keyboard.press("ControlOrMeta+z");
      await told(page);
      await page.waitForTimeout(300);
      await box.click({ timeout: 1500 }).catch(async () => {
        // The page never settles while an upload is held.
        await place.landed?.(rig);
        // Undo scrolled to what it took back.
        await goThere(page, place);
        await place.enter(rig);
      });
      await page.keyboard.press("ControlOrMeta+End");
      return undone(rig);
    },
  },
];
