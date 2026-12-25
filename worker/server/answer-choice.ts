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
import { type EventRecord, readEvents } from "../../server/records/events";
import { requests } from "../../server/records/tasks-workflows";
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

const written = (
  control: string,
  press: EventRecord,
  chose: string,
  would: string,
  after: boolean,
): string => {
  const [choice, step] = [chose, would].map((words) =>
    escapeHtml(words.trim().replace(/\.+$/, ""), false),
  );
  const words =
    `You chose ${choice}. In your own project, the agent would ${step}. ` +
    "This is a demo, so nothing else changes here. " +
    '<a href="https://leaf.page/#install">Get Leaf for your own agent</a>.';
  if (!after) return `<p class="demo-choice" data-control="${control}">${words}</p>`;
  const name = `answer-${press.id}`;
  return (
    `<dialog open id="${name}" class="demo-choice demo-choice-after" ` +
    `data-control="${control}"><p>${words}</p>` +
    `<button command="close" commandfor="${name}">Close</button></dialog>`
  );
};

const elementsIn = (node: HtmlNode): ReadonlyArray<HtmlElement> =>
  "childNodes" in node
    ? node.childNodes.flatMap((child) =>
        isHtmlElement(child) ? [child, ...elementsIn(child)] : [],
      )
    : [];

/**
 * A deck turns to its next card once one is answered, and is often as tall as the window,
 * so a control in a deck has its answer above the deck. A control may fill the window
 * too, so an answer right after one stays in view until the visitor closes it
 * (`worker/hosted-agent/overrides.css`), and is named for its press, so that the next
 * press's answer opens again.
 */
const withAnswer = (
  source: string,
  control: string,
  press: EventRecord,
  chose: string,
  would: string,
): string => {
  const page = elementsIn(parseSourceDocument(source).tree);
  const pressed = page.find((element) => elementAttrs(element)["id"] === control)!;
  const deck = ancestorElements(pressed).find(({ tagName }) => tagName === "lf-deck");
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
    [at, at, `\n${written(control, press, chose, would, inPlace === undefined)}`],
    ...earlier.map(({ sourceCodeLocation }) => {
      const { startOffset, endOffset } = sourceCodeLocation!;
      return [startOffset, endOffset, ""] as const;
    }),
  ]);
};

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
      const answered = withAnswer(
        yield* fs.readFileString(index),
        control,
        press,
        chose,
        would,
      );
      yield* atomicReplaceFiles([
        { path: index, data: new TextEncoder().encode(answered) },
      ]);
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

runLeafCliMain(answerChoice, process.argv.slice(2), { version: "leaf-website" });
