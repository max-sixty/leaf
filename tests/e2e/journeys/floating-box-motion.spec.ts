/** A seeded fuzzer of how a floating box moves as the user edits its words. Several rules
 *  place these boxes at once: their placement against the window's edges, their growth with
 *  the words, and their motion. Jerks hide where those rules meet, as in a box whose foot is
 *  a line from the window's, or a key that lands while the last one's motion runs, so the
 *  cases are drawn rather than listed.
 *
 *  The seed is fixed, so a run's verdict is the code's. `LEAF_FUZZ_SEED` draws other cases
 *  and `LEAF_FUZZ_DRAFTS` more of them. */
import type { Browser } from "playwright/test";
import { random } from "../../runtime/seeded.mjs";
import {
  boxAtRest,
  expectOneWay,
  expectWordsLandAtOnce,
  type FloatingBox,
  openFloatingBox,
  openRecorded,
  recordMotion,
  standFoot,
} from "../browser/floating-panel/motion.ts";
import { LONG_THREAD_ROOT, LOW_PASSAGE_PAGE } from "../browser/margin/helpers.ts";
import { writeField } from "../harness/actions.ts";
import { test } from "../harness/fixtures.ts";
import type { ServeFixture } from "../harness/serve.ts";
import { rendered } from "../harness/waits.ts";

test.use({ watchShifts: false });

const SEED = Number.parseInt(process.env["LEAF_FUZZ_SEED"] ?? "1", 10);
const DRAWN = Number.parseInt(process.env["LEAF_FUZZ_DRAFTS"] ?? "7", 10);
const WORDS =
  "the card holds a reply while its words wrap past the corner where Send waits".split(
    " ",
  );

type Edit =
  | { readonly key: "Shift+Enter" | "Backspace" }
  | { readonly type: string }
  | { readonly paste: string };

interface Case {
  /** Where the box's foot stands above the window's (`standFoot`). */
  readonly gap: number;
  readonly draft: string;
  readonly edits: readonly Edit[];
  /** Whether each key lands while the last one's motion runs. */
  readonly quick: boolean;
}

/** Cases that have drawn a jerk: a margin card held at the window's foot by a line that
 *  then goes, and a comment box scrolled to that foot as a line goes. */
const FIXED: Readonly<Record<FloatingBox, readonly Case[]>> = {
  card: [
    {
      gap: 10,
      draft: "A first line.",
      edits: [{ key: "Shift+Enter" }, { key: "Backspace" }],
      quick: false,
    },
  ],
  comment: [
    {
      gap: 0,
      draft: "A first line.\n",
      edits: [{ key: "Backspace" }],
      quick: false,
    },
  ],
  panel: [],
};

function drawCase(next: () => number): Case {
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  const words = (min: number, max: number) =>
    Array.from({ length: int(min, max) }, () => WORDS[int(0, WORDS.length - 1)]!).join(
      " ",
    );
  const edit = (): Edit[] => {
    switch (int(0, 3)) {
      case 0:
        return [{ key: "Shift+Enter" }];
      case 1:
        return Array.from({ length: int(1, 3) }, () => ({ key: "Backspace" }));
      case 2:
        return [{ type: ` ${words(1, 8)}` }];
      default: {
        const line = words(1, 4);
        return [{ paste: Array.from({ length: int(2, 4) }, () => line).join("\n") }];
      }
    }
  };
  return {
    gap: int(-40, 120),
    draft: Array.from({ length: int(0, 3) }, () => words(0, 12)).join("\n"),
    edits: Array.from({ length: int(1, 4) }, edit).flat(),
    quick: next() < 0.5,
  };
}

/** Each case serves its own page, since the server keeps a field's words as its draft. */
async function movesOneWay(
  browser: Browser,
  serve: ServeFixture,
  name: FloatingBox,
  { gap, draft, edits, quick }: Case,
): Promise<void> {
  const served = await serve(LOW_PASSAGE_PAGE, { events: [LONG_THREAD_ROOT] });
  const page = await openRecorded(browser, served.url);
  const field = await openFloatingBox(page, name);
  await writeField(field, draft);
  await boxAtRest(page, name);
  await standFoot(page, name, gap);
  await field.focus();
  const { frames, marks } = await recordMotion(page, name, async (mark) => {
    for (const edit of edits) {
      await mark();
      if ("key" in edit) await page.keyboard.press(edit.key);
      else if ("type" in edit) await page.keyboard.type(edit.type);
      else await page.keyboard.insertText(edit.paste);
      if (quick) await rendered(page);
      else await boxAtRest(page, name);
    }
  });
  await page.close();
  expectOneWay(frames, marks);
  expectWordsLandAtOnce(frames, marks);
}

for (const [index, name] of (["card", "comment", "panel"] as const).entries()) {
  test(`every part of the ${name} moves one way per input, and its words land at once`, async ({
    browser,
    serve,
  }) => {
    const next = random(SEED * 3 + index);
    const cases = [
      ...FIXED[name],
      ...Array.from({ length: DRAWN }, () => drawCase(next)),
    ];
    for (const each of cases)
      await test.step(JSON.stringify(each), () =>
        movesOneWay(browser, serve, name, each),
      );
  });
}
