/**
 * Where a save of a letter puts what the agent changed in it meanwhile.
 *
 *     ~/.bun/bin/bun dev/history_fuzz/bun/merge.ts [LF-DRAFT.TS]
 *
 * Takes `mergeEdits` out of `lf-draft.ts` as it stands, or out of another copy, and gives
 * it three letters by hand. Then it makes up letters in which the user changes one to three
 * paragraphs and the agent adds a sentence to one that the user left alone or took out,
 * and counts the saves that put the agent's sentence in another paragraph.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";

const root = path.resolve(import.meta.dirname, "../../..");
const file = process.argv[2] ?? `${root}/packages/default/widgets/lf-draft.ts`;
const source = readFileSync(file, "utf8");
const name = /export function (merge\w+)\(was/.exec(source)![1]!;
const cut = source.slice(
  source.indexOf(`export function ${name}`),
  source.indexOf("// The words the open editor saves"),
);
const vendored = "packages/default/vendor/array-diff.esm.js";
const made = path.join(tmpdir(), `leaf-merge-${process.pid}.ts`);
writeFileSync(
  made,
  `import { diffArrays } from ${JSON.stringify(path.join(root, vendored))};
const sentenceUnits = new Intl.Segmenter("en", { granularity: "sentence" });
const textUnits = new Intl.Segmenter("en", { granularity: "word" });
${cut}
export const merge = ${name};`,
);
const { merge } = await import(made);
await Bun.file(made).delete();

const letter = (...paragraphs: string[]) => paragraphs.join("\n\n");
const [nine, elm, coat] = [
  "We open at nine.",
  "The door is on Elm Street.",
  "Bring a coat.",
];
const byHand = {
  "The user takes the first paragraph out, and changes the others": [
    letter(`${elm} It is green.`, `${coat} Wear boots.`),
    letter(`${nine} Ring twice.`, elm, coat),
  ],
  "The user adds a paragraph, and changes the two after it": [
    letter(nine, "Parking is free.", `${elm} It is green.`, `${coat} Wear boots.`),
    letter(nine, `${elm} Ring twice.`, coat),
  ],
  "The user puts a paragraph first, and changes the next": [
    letter("Parking is free.", `${nine} Do come.`, elm, coat),
    letter(`${nine} Ring twice.`, elm, coat),
  ],
};
for (const [what, [own, now]] of Object.entries(byHand))
  console.log(`${what}:\n\n${merge(letter(nine, elm, coat), own, now)}\n`);

let seed = 130000000;
const below = (n: number) => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return (seed >>> 8) % n;
};
const count = { saves: 0, "in another paragraph": 0, "left out": 0 };
for (let i = 0; i < 20000; i++) {
  const was = Array.from({ length: 3 + below(3) }, (_, k) => `Topic${k} is here.`);
  const own: (string | null)[] = [...was];
  for (let k = 0; k <= below(3); k++) {
    const at = below(own.length);
    const act = below(3);
    if (act === 0) own.splice(at, 0, `Extra${k} is mine.`);
    else if (act === 1) own.splice(at, 1);
    else if (own[at] !== undefined) own[at] += ` More${k} from me.`;
    if (!own.length) break;
  }
  const at = below(was.length);
  const now = was.map((text, k) => (k === at ? `${text} Agent says.` : text));
  const saved: string = merge(letter(...was), own.join("\n\n"), letter(...now));
  count.saves++;
  const holds = saved.split("\n\n").find((text) => text.includes("Agent says."));
  if (!holds) count["left out"]++;
  else if (!holds.includes(`Topic${at} `)) count["in another paragraph"]++;
}
console.log(JSON.stringify(count));
