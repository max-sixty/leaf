import { Effect, FileSystem, Path } from "effect";
import { Argument, Command } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { LiveAgentsLayer } from "../../server/agents/live-layer";
import { Presence } from "../../server/agents/presence";
import { runLeafCliMain } from "../../server/platform/cli-presenter";
import {
  ExitStatusError,
  RefusedError,
  formatQuoted,
} from "../../server/platform/refusals";
import {
  type EventMap,
  type EventRecord,
  readEvents,
} from "../../server/records/events";
import { requests } from "../../server/records/tasks-workflows";
import { withdrawnIds } from "../../server/records/threads";
import { spliceText } from "../../server/serving/delivery";
import {
  type HtmlElement,
  type HtmlNode,
  ancestorElements,
  elementAttrs,
  escapeHtml,
  isHtmlElement,
  parseSourceDocument,
} from "../../server/source/html";
import { atomicReplaceFiles, resolvePageDir } from "../../server/storage/files";

/**
 * The most characters both arguments take together. A playground keeps five lines after
 * its button on screen on a phone (`packages/playground/defaults.css`), and the words
 * around the arguments fill about half of them.
 */
const LONGEST = 110;

/**
 * What the site says to a press its agent gave no words for. They are true whether the
 * turn failed, did nothing, or changed the page.
 */
const SITES_WORDS =
  "Your choice is saved on this page. In your own project, an agent would act on it " +
  "there. To ask the demo agent about it, comment here.";

const written = (
  control: string,
  press: EventRecord,
  said: string,
  after: boolean,
): string => {
  const words =
    `${escapeHtml(said, false)} ` +
    '<a href="https://leaf.page/#install">Get Leaf for your own agent</a>.';
  const answers = `data-control="${control}" data-press="${press.id}"`;
  if (!after) return `<p class="demo-choice" ${answers}>${words}</p>`;
  const name = `answer-${press.id}`;
  return (
    `<dialog open id="${name}" class="demo-choice demo-choice-after" ` +
    `${answers}><p>${words}</p>` +
    `<button command="close" commandfor="${name}">Close</button></dialog>`
  );
};

const elementsIn = (node: HtmlNode): ReadonlyArray<HtmlElement> =>
  "childNodes" in node
    ? node.childNodes.flatMap((child) =>
        isHtmlElement(child) ? [child, ...elementsIn(child)] : [],
      )
    : [];

const deckOf = (control: HtmlElement): HtmlElement | undefined =>
  ancestorElements(control).find(({ tagName }) => tagName === "lf-deck");

/**
 * A deck turns to its next card once one is answered, and is often as tall as the window,
 * so a control in a deck has its answer above the deck, which shows one answer at a time.
 * A control may fill the window too, so an answer right after one stays in view until the
 * visitor closes it (`worker/hosted-agent/overrides.css`), and is named for its press, so
 * that the next press's answer opens again.
 */
const withAnswer = (
  source: string,
  control: string,
  press: EventRecord,
  said: string,
): string => {
  const page = elementsIn(parseSourceDocument(source).tree);
  const pressed = page.find((element) => elementAttrs(element)["id"] === control)!;
  const deck = deckOf(pressed);
  const inside = elementsIn(pressed);
  const button = inside.findLast(
    (element) =>
      element.tagName === "button" &&
      ancestorElements(element).some(({ tagName }) => tagName === "form"),
  );
  const values = [(press["detail"] as { readonly value?: unknown }).value].flat();
  const picked = inside.findLast(
    (element) =>
      element.tagName === "lf-option" && values.includes(elementAttrs(element)["id"]),
  );
  const inPlace =
    deck?.sourceCodeLocation!.startOffset ??
    button?.sourceCodeLocation!.endOffset ??
    picked?.sourceCodeLocation!.endTag!.startOffset;
  const at = inPlace ?? pressed.sourceCodeLocation!.endOffset;
  const answered = (deck === undefined ? [pressed] : elementsIn(deck)).map(
    (element) => elementAttrs(element)["id"],
  );
  const earlier = page.filter((element) => {
    const { class: classes = "", "data-control": of } = elementAttrs(element);
    return (
      classes.split(/\s+/).includes("demo-choice") &&
      of !== undefined &&
      answered.includes(of)
    );
  });
  return spliceText(source, [
    [at, at, `\n${written(control, press, said, inPlace === undefined)}`],
    ...earlier.map(({ sourceCodeLocation }) => {
      const { startOffset, endOffset } = sourceCodeLocation!;
      return [startOffset, endOffset, ""] as const;
    }),
  ]);
};

const writeIndex = (index: string, source: string) =>
  atomicReplaceFiles([{ path: index, data: new TextEncoder().encode(source) }]);

/**
 * Answer each control's latest press among `inputs`, or each deck's, that still stands
 * and is over with no words on the page: its task was ended, its turn failed or never
 * started, or it owed no answer. Return those controls.
 */
export const answerWordless = Effect.fn("answerChoice.answerWordless")(function* (
  pageDir: string,
  inputs: ReadonlySet<string>,
) {
  const events = yield* readEvents(pageDir);
  const { work } = yield* (yield* Presence).readWork(pageDir, events);
  const over = new Set(requests(work.durable).map(({ id }) => id));
  for (const event of events) {
    if (event.kind === "task_status" && event.state === "done") over.add(event.item);
    if (event.kind === "pickup" && event.phase === "failed") {
      for (const id of event.events) over.add(id);
    }
  }
  const withdrawn = withdrawnIds(events);
  const index = (yield* Path.Path).join(pageDir, "index.html");
  const source = yield* (yield* FileSystem.FileSystem).readFileString(index);
  const page = elementsIn(parseSourceDocument(source).tree);
  const latest = new Map<HtmlElement, EventMap["action"]>();
  for (const event of events) {
    if (
      event.kind === "action" &&
      over.has(event.id) &&
      inputs.has(event.id) &&
      !withdrawn.has(event.id) &&
      event.verb !== "decide" &&
      event.meaning.scope === "page"
    ) {
      const pressed = page.find(
        (element) => elementAttrs(element)["id"] === event.widget,
      );
      if (pressed !== undefined) latest.set(deckOf(pressed) ?? pressed, event);
    }
  }
  const wordless = [...latest.values()].filter(
    ({ id }) => !page.some((element) => elementAttrs(element)["data-press"] === id),
  );
  if (wordless.length > 0) {
    yield* writeIndex(
      index,
      wordless.reduce(
        (answered, press) => withAnswer(answered, press.widget, press, SITES_WORDS),
        source,
      ),
    );
  }
  return wordless.map(({ widget }) => widget);
});

const answerChoice = Command.make(
  "answer-choice",
  {
    control: Argument.String("control"),
    chose: Argument.String("chose"),
    would: Argument.String("would"),
  },
  ({ control, chose, would }) =>
    Effect.gen(function* () {
      const length = [...chose, ...would].length;
      if (length > LONGEST) {
        return yield* new RefusedError({
          reason: `both together take at most ${LONGEST} characters, and these are ${length}`,
        });
      }
      const pageDir = yield* resolvePageDir(".");
      const events = yield* readEvents(pageDir);
      const { work } = yield* (yield* Presence).readWork(pageDir, events);
      const byId = new Map(events.map((event) => [event.id, event]));
      const owed = new Map(
        work.answers
          .filter(({ answer }) => answer.kind === "status")
          .map(({ input }) => byId.get(input)!)
          .map((event) => [event["widget"] as string, event]),
      );
      const asking = new Map(
        requests(work.durable)
          .filter(({ meaning }) => meaning.scope === "page")
          .toSorted((a, b) => a.seq - b.seq)
          .map((event) => [event.widget, event]),
      );
      const presses = new Map<string, EventRecord>([...asking, ...owed]);
      const press = presses.get(control);
      if (press === undefined) {
        const waiting = [...presses.keys()].join(", ") || "none";
        return yield* new RefusedError({
          reason: `no press on ${formatQuoted(control)} waits for an answer; controls whose press does: ${waiting}`,
        });
      }
      const fs = yield* FileSystem.FileSystem;
      const index = (yield* Path.Path).join(pageDir, "index.html");
      const [choice, step] = [chose, would].map((words) =>
        words.trim().replace(/\.+$/, ""),
      );
      const said =
        `You chose ${choice}. In your own project, the agent would ${step}. ` +
        "This is a demo, so nothing else changes here.";
      yield* writeIndex(
        index,
        withAnswer(yield* fs.readFileString(index), control, press, said),
      );
      if (!owed.has(control)) return;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const exitCode = yield* spawner.exitCode(
        ChildProcess.make("leaf", ["task", "status", pageDir, press.id, "done"], {
          stdin: "inherit",
          stdout: "inherit",
          stderr: "inherit",
        }),
      );
      if (exitCode !== 0) return yield* new ExitStatusError({ exitCode });
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withDescription(
    "Answer the visitor's press on CONTROL, the event's `widget`, and end any task it opened: " +
      '"You chose CHOSE. In your own project, the agent would WOULD."',
  ),
);

if (import.meta.main) {
  runLeafCliMain(answerChoice, process.argv.slice(2), { version: "leaf-website" });
}
