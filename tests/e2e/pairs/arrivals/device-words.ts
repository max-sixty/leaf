/** What the user does on another device or tab, in words. */
import crypto from "node:crypto";
import fs from "node:fs";
import { expect } from "playwright/test";
import { openPage, sending, told, waitUntilReady } from "../../harness/waits.ts";
import { type Arrival, type Draft, draftsOf, type Rig } from "../matrix.ts";
import { device, elsewhere, has } from "./on.ts";

/** A letter's words as another device saves them, with its last line changed. */
const LAST = "Yours, written on the phone.";
const savedThere = (words: string) => words.replace(/[^\n]*$/, LAST);

const LETTER = "widget:edit:";
const THERE = "And this from the phone.";

/** The draft they are writing, once its server holds what they typed. */
async function theirDraft({
  page,
  subject,
}: Rig): Promise<{ name: string; draft?: Draft } | null> {
  const drafts = Object.entries(await draftsOf(page)).filter(([, { text }]) => text);
  const name = subject.draft ?? (drafts.length === 1 ? drafts[0]![0] : undefined);
  if (!name) return null;
  const draft = drafts.find(([key]) => key === name)?.[1];
  return { name, ...(draft && { draft }) };
}

const edit = (rig: Rig) =>
  device(rig, {
    kind: "action",
    widget: rig.subject.letter!.id,
    verb: "edit",
    detail: { value: savedThere(rig.subject.letter!.words) },
    answered: true,
  });

/** Presses ⌘Z on another device, and returns the ids of what it logged. */
async function undoThere(rig: Rig): Promise<string[]> {
  const seen = (await rig.served.readEvents()).length;
  await elsewhere(rig, (there) =>
    sending(there, "the undo", () => there.keyboard.press("ControlOrMeta+z")),
  );
  return (await rig.served.readEvents())
    .slice(seen)
    .filter(({ kind }) => kind === "undo")
    .map((event) => String(event["id"]));
}

/** Takes a message back, by the undo keys where it is the user's newest act. */
async function deletes(rig: Rig, message: string): Promise<string[]> {
  const newest = (await rig.served.readEvents()).findLast(
    ({ author, kind }) => author === "user" && !["read", "seen", "undo"].includes(kind),
  );
  // A gesture under way may log an act of its own before the other device has opened.
  return newest?.["id"] === message && rig.place.types !== false
    ? undoThere(rig)
    : device(rig, { kind: "undo", undoes: message });
}

export const DEVICE_WORDS: readonly Arrival[] = [
  {
    name: "resolves the thread there",
    from: "device",
    fits: has("thread"),
    land: (rig) => device(rig, { kind: "resolve", thread: rig.subject.thread }),
  },
  {
    name: "reopens the thread there",
    from: "device",
    fits: has("thread"),
    async land(rig) {
      const { thread } = rig.subject;
      const closed = await device(rig, { kind: "resolve", thread });
      await told(rig.page);
      return [...closed, ...(await device(rig, { kind: "reopen", thread }))];
    },
  },
  {
    name: "replies in the thread there",
    from: "device",
    fits: has("thread"),
    land: (rig) =>
      device(rig, {
        kind: "reply",
        parent: rig.subject.thread,
        text: "Sent from the phone.",
      }),
  },
  {
    name: "edits the message there",
    from: "device",
    fits: has("message"),
    land: (rig) =>
      device(rig, {
        kind: "edit",
        message: rig.subject.message,
        base: rig.subject.message,
        text: "Reworded on the phone.",
      }),
  },
  {
    name: "deletes the thread's comment there",
    from: "device",
    fits: has("thread"),
    land: (rig) => deletes(rig, rig.subject.thread!),
  },
  {
    name: "deletes another comment there",
    from: "device",
    async land(rig) {
      const [comment] = await device(rig, {
        kind: "comment",
        text: "Is the kettle packed?",
        anchor: { element: "below-0" },
      });
      await told(rig.page);
      return [comment!, ...(await deletes(rig, comment!))];
    },
  },
  {
    name: "saves the letter there",
    from: "device",
    fits: has("letter"),
    land(rig) {
      rig.brought.push(LAST);
      return edit(rig);
    },
  },
  {
    name: "saves the letter there and undoes it",
    from: "device",
    joins: true,
    fits: has("letter"),
    async land(rig) {
      const saved = await edit(rig);
      await told(rig.page);
      return [...saved, ...(await undoThere(rig))];
    },
  },
  {
    name: "undoes their last edit there",
    from: "device",
    fits: (_, { letter }) => letter?.edit !== undefined,
    land: undoThere,
  },
  {
    name: "types in the same draft there",
    from: "device",
    async land(rig) {
      const theirs = await theirDraft(rig);
      if (!theirs) return null;
      const { name, draft } = theirs;
      const { letter } = rig.subject;
      const text = draft?.text ?? letter?.words ?? "";
      const payload =
        draft?.payload ?? (letter ? { over: letter.words, typed: true } : undefined);
      rig.brought.push(THERE);
      const answer = await rig.page.request.post(
        new URL("/api/draft", rig.served.baseUrl).href,
        {
          data: {
            context: name,
            expect: draft ? [draft.attempt] : [],
            record: {
              attempt: crypto.randomBytes(16).toString("hex"),
              text: text ? `${text} ${THERE}` : THERE,
              ...(payload && { payload }),
            },
          },
        },
      );
      const { written } = (await answer.json()) as { written?: boolean };
      if (!written) throw new Error("the server took no words from the other device");
    },
  },
  {
    name: "sends the same draft there",
    from: "device",
    async land(rig) {
      const theirs = await theirDraft(rig);
      if (!theirs?.draft) return null;
      const { name, draft } = theirs;
      const { text, attempt, payload } = draft;
      if (name === "general") return device(rig, { kind: "comment", text, attempt });
      if (name.startsWith("reply:"))
        return device(rig, { kind: "reply", parent: name.slice(6), text, attempt });
      if (name.startsWith(LETTER))
        return device(rig, {
          kind: "action",
          widget: name.slice(LETTER.length),
          verb: "edit",
          detail: { value: text },
          answered: true,
          attempt,
        });
      if (payload?.["anchor"])
        return device(rig, {
          kind: "comment",
          text,
          attempt,
          anchor: payload["anchor"],
        });
      return null;
    },
  },
  {
    name: "writes in the file there",
    from: "device",
    fits: has("file"),
    async land(rig) {
      const { file } = rig.subject;
      await elsewhere(rig, async (there) => {
        await there
          .locator(`#${rig.place.block.id}`)
          .getByRole("textbox", { name: "File contents" })
          .click();
        await there.keyboard.press("ControlOrMeta+End");
        await there.keyboard.type(THERE);
        await expect.poll(() => fs.readFileSync(file!, "utf8")).toContain(THERE);
      });
      rig.brought.push(THERE);
      // The editor reads its file again as its tab is shown.
      await rig.page.evaluate(() =>
        document.dispatchEvent(new Event("visibilitychange")),
      );
    },
  },
  {
    name: "another tab reloads",
    from: "device",
    async land({ page, served }) {
      const tab = await page.context().newPage();
      await openPage(tab, served.baseUrl);
      await tab.reload();
      await waitUntilReady(tab);
      await tab.close();
    },
  },
];
