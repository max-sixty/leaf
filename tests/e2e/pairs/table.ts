/** Prints the pairs a run played as a table, and then each fault:
 *  `node tests/e2e/pairs/table.ts [.tmp/pairs/chromium.jsonl …]`. */
import fs from "node:fs";
import path from "node:path";
import { faults, type Outcome, waited } from "./matrix.ts";

const files = process.argv.slice(2);
const dir = ".tmp/pairs";
const read = (
  files.length ? files : fs.readdirSync(dir).map((name) => path.join(dir, name))
)
  .flatMap((file) => fs.readFileSync(file, "utf8").trim().split("\n"))
  .map((line) => JSON.parse(line) as Outcome);
// The latest play of each pair stands.
const latest = new Map(
  read.map((o) => [[o.engine, o.place, o.arrival, o.words].join("|"), o]),
);
const outcomes = [...latest.values()];
const unique = (key: "place" | "arrival") => [...new Set(outcomes.map((o) => o[key]))];
const mark = (o: Outcome): string =>
  faults(o).length
    ? "✗"
    : o.joined
      ? "+"
      : o.verdict === "left"
        ? "○"
        : waited(o)
          ? "="
          : "·";

for (const engine of new Set(outcomes.map((o) => o.engine))) {
  const mine = outcomes.filter((o) => o.engine === engine);
  console.log(
    `\n${engine}: ${mine.length} pairs, ${mine.filter((o) => faults(o).length).length} with a fault, ${mine.filter((o) => mark(o) === "=").length} where the version waited\n`,
  );
  console.log(`| | ${unique("place").join(" | ")} |`);
  console.log(
    `|---|${unique("place")
      .map(() => "---")
      .join("|")}|`,
  );
  for (const arrival of unique("arrival")) {
    const cells = unique("place").map((place) =>
      mine
        .filter((o) => o.place === place && o.arrival === arrival)
        .sort((a, b) => b.words.localeCompare(a.words))
        .map(mark)
        .join(""),
    );
    console.log(`| ${arrival} | ${cells.join(" | ")} |`);
  }
}
console.log(
  "\n✗ a fault, ○ every letter kept but the box left them, = nothing lost since the version waited, + both devices' texts kept in one draft, as designed, · nothing lost. First mark: before the first letter; second: with words in it.\n",
);
/** The causes already traced, each with the pairs it accounts for. */
const CAUSES: Readonly<Record<string, (o: Outcome) => boolean>> = {
  "a deck deals its next card from an empty box or a page's own field, which it leaves on purpose":
    ({ place, arrival, ran, words }) =>
      /in a deck$/.test(place) &&
      /^(answers|takes)/.test(arrival) &&
      ran !== "" &&
      (words === "empty" || place.startsWith("page's")),
  "a press takes back the same answer, just given on another device": ({
    place,
    arrival,
  }) =>
    /^(picking|marking|press|click)/.test(place) && arrival === "makes the same pick",
  "another device's undo empties the box being typed in, whose words are the user's newest act":
    ({ place, arrival, verdict }) =>
      place === "text in a playground" &&
      arrival === "deletes another comment there" &&
      verdict === "split",
  "a rejected suggestion hides the passage, and its comment box goes to the window's corner":
    ({ place, arrival }) =>
      place === "comment on a suggestion" && arrival === "rejects a suggestion",
  "an accepted suggestion's old words go, and the comment box moves up with its passage":
    ({ place, arrival }) =>
      place === "comment on a suggestion" && arrival === "accepts a suggestion",
  "an emptied number field has no width in Firefox, so the page isn't held at it": ({
    place,
    arrival,
    words,
    engine,
  }) =>
    engine === "firefox" &&
    place === "filter's number" &&
    arrival === "moves the block" &&
    words === "empty",
  "a letter closes under the caret when its draft is saved on another device": ({
    place,
    arrival,
    verdict,
  }) =>
    /^(long )?letter/.test(place) &&
    arrival === "sends the same draft there" &&
    verdict === "lost",
  "an input method puts its unfinished word in again after another device's words replace it":
    ({ place, arrival, doubled }) =>
      place.includes("by an input method") &&
      arrival === "types in the same draft there" &&
      doubled.length > 0,
  "a comment box in a diff leaves it as new data replaces its line, with its words": ({
    place,
    arrival,
    verdict,
  }) =>
    place === "comment on a line of a diff" &&
    arrival === "new data" &&
    verdict === "kept",
  "a card that they only opened closes as another device resolves its thread": ({
    place,
    arrival,
    verdict,
  }) =>
    place.startsWith("reply in a card") &&
    /^(resolves|reopens) the thread there$/.test(arrival) &&
    verdict === "lost",
  "a thread that the agent hasn't answered goes as another device takes its comment back":
    ({ place, arrival, verdict }) =>
      place.endsWith("unanswered") &&
      arrival === "deletes the thread's comment there" &&
      verdict === "lost",
  "a reply in a diff goes with its thread into the panel or a card, with its words": ({
    place,
    arrival,
    verdict,
  }) =>
    place.startsWith("reply on a line of a diff") &&
    /^(removes the block|suggests|moves the thread|window)/.test(arrival) &&
    verdict === "kept",
  "a reply in a card goes into the panel, with its words, as what it is about leaves the page or the window has no room beside it":
    ({ place, arrival, verdict }) =>
      place.startsWith("reply in a card") &&
      /^(removes|suggests|window)/.test(arrival) &&
      verdict === "kept",
  "a card that gains a heading or a message moves its reply box down while that is empty":
    ({ place, verdict, moved }) =>
      place.startsWith("reply in a card") && verdict === "kept" && (moved ?? 0) > 0,
  "a picture whose upload fails isn't added, which a notice says": ({
    place,
    arrival,
    ran,
  }) =>
    place === "comment with a picture uploading" &&
    /^(server gone|key refused|they reload)/.test(arrival) &&
    ran === "",
  "their own reload leaves them out of what they were in, or puts it elsewhere on the screen":
    ({ arrival, verdict, moved, line }) =>
      arrival === "they reload" && (verdict !== "kept" || moved !== 0 || line !== 0),
  "a comment box's reactions close as the page reloads for a new Leaf": ({
    place,
    arrival,
  }) => place === "a comment box's reactions" && arrival === "Leaf updates",
  "a page opened afresh holds nothing of the fields its author wrote, or of a search":
    ({ place, arrival }) =>
      /^(own |page's|filter's|inbox search|(textarea|input) in)/.test(place) &&
      arrival === "key refused, opened again",
  "a capture needs the server, which is gone or refuses the page": ({
    place,
    arrival,
  }) => place === "capture an area" && /^(server gone|key refused)/.test(arrival),
  "a suggestion wraps the question they stand at, and the keyboard's place goes to the page":
    ({ place, arrival }) =>
      place.startsWith("walk the ") && arrival === "suggests a change to the block",
  "a question that settles folds away the option under a hand at rest": ({
    place,
    arrival,
  }) => place === "picking an option" && arrival === "settles the question",
  "both devices' texts kept in one draft, by design": ({ joined }) => joined,
};
const UNTRACED = "not traced";
const failed = Map.groupBy(
  outcomes.filter((each) => faults(each).length || each.joined),
  (o) => Object.keys(CAUSES).find((cause) => CAUSES[cause]!(o)) ?? UNTRACED,
);
for (const [cause, pairs] of failed) {
  const counts = [...Map.groupBy(pairs, ({ engine }) => engine)];
  console.log(
    `\n${cause}: ${counts.map(([engine, each]) => `${engine} ${each.length}`).join(", ")}\n`,
  );
  for (const o of pairs)
    console.log(
      `- ${o.engine}: ${o.place} × ${o.arrival} × ${o.words}: ${faults(o).join(", ") || "words both held stand twice"}`,
    );
}
