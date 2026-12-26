/**
 * The prompts Leaf sends a model in Claude Code, for the site's internals page
 * (`docs/internals.html`) to show beside the prose that describes each
 * (`dev/ts/lib/docs.ts`, `lf-text-document[data-prompt]`).
 *
 * Each entry calls the `server/agents/*` function that writes its prompt
 * directly in-process, so the page shows Leaf's text and the references it
 * quotes as the code has them now. This module supplies only the values a
 * prompt is written around.
 */
import fs from "node:fs";
import path from "node:path";
import { Effect, type FileSystem, type Path } from "effect";
import type { CliError } from "effect/cli";
import {
  applyHandlingClauses,
  type DeliveryBatch,
  inlineContext,
} from "../../../server/agents/delivery.ts";
import { linePrompt, threadJson } from "../../../server/agents/forks.ts";
import { answering } from "../../../server/agents/inference/types.ts";
import {
  type RepairFindingItem,
  repairPrompt,
} from "../../../server/agents/page-repair.ts";
import { summaryPrompt } from "../../../server/agents/summary-fork.ts";
import {
  TITLE_INSTRUCTIONS,
  TITLE_OUTPUT_SCHEMA,
  titleText,
} from "../../../server/agents/thread-titles.ts";
import {
  forkPrompt,
  type PageFacts,
  writerInstruction,
} from "../../../server/agents/turn-end-check.ts";
import {
  type ComposedRegistry,
  EMPTY_COMPOSED_REGISTRY,
  kernelRegistry,
} from "../../../server/source/registry.ts";
import forkJourney from "../../leaf_dev/fork-journey.json";
import { userError } from "./cli.ts";
import { REPO_ROOT } from "./repo.ts";

export const PROMPT_NAMES = [
  "line",
  "delivery",
  "summary",
  "turn-end",
  "turn-end-writer-system",
  "turn-end-writer-request",
  "repair",
  "title-system",
  "title-request",
] as const;

export type PromptName = (typeof PROMPT_NAMES)[number];

interface JourneyData {
  readonly line: {
    readonly batch: DeliveryBatch;
    readonly running: ReadonlyArray<Readonly<Record<string, unknown>>>;
  };
  readonly delivery: {
    readonly id: string;
    readonly batch: DeliveryBatch;
  };
}

const JOURNEY = forkJourney as unknown as JourneyData;

const PAGE = "/home/you/.local/state/leaf/pages/importer-review";
const THREAD = "9d3c8e8c";

interface ThreadMessage {
  readonly id: string;
  readonly seq: number;
  readonly ts: string;
  readonly author: string;
  readonly agent?: string;
  readonly text: string;
  readonly ephemeral?: boolean;
}

const message = (
  seq: number,
  identity: string,
  author: string,
  text: string,
  more?: { readonly ephemeral?: boolean },
): ThreadMessage => ({
  id: identity,
  seq,
  ts: `2026-11-18T09:${String(seq).padStart(2, "0")}:00.000-08:00`,
  author,
  ...(author === "agent" ? { agent: "Claude" } : {}),
  text,
  ...more,
});

const SAID: ReadonlyArray<ThreadMessage> = [
  message(1, THREAD, "user", "Why does the importer poll every 2 seconds?"),
  message(
    2,
    "5129dca6",
    "agent",
    "It matches the lease's renewal interval, so a worker that dies is noticed " +
      "within one poll.",
  ),
  message(
    3,
    "6dfe00c2",
    "user",
    "Could it poll less often? Check what the lease allows.",
  ),
  message(4, "515ced89", "agent", "checking what the lease allows", {
    ephemeral: true,
  }),
  message(
    5,
    "a41f09d2",
    "agent",
    "The lease allows 10 s between renewals, so a 5 s poll still notices a dead " +
      "worker within one renewal.",
  ),
  message(6, "e2b85c17", "user", "What happens to a worker that renews late?"),
  message(7, "70c4b9e3", "agent", "checking how a late renewal is handled", {
    ephemeral: true,
  }),
];

const LONG: ReadonlyArray<ThreadMessage> = [
  ...SAID,
  message(
    8,
    "c90d4e61",
    "agent",
    "Its lease lapses and another worker takes its batch; the late worker's " +
      "writes are refused.",
  ),
  message(9, "3b72f0a8", "user", "Then 5 s it is. Does the backfill job poll too?"),
  message(10, "d58e1c36", "agent", "Yes, every 2 s, from the same setting."),
  message(11, "f6a39b25", "user", "Move both to 5 s and show the load on the page."),
];

const makeBatch = (
  earlier: ReadonlyArray<ThreadMessage>,
  newest: ThreadMessage,
): DeliveryBatch => ({
  page: PAGE,
  threads: [
    {
      id: THREAD,
      title: "Poll interval",
      anchor: null,
      resolved: null,
      elided: { messages: 0, actions: 0 },
      messages: earlier,
      summaries: [],
      actions: [],
    },
  ],
  handling: {},
  events: [
    {
      attention: true,
      kind: "reply",
      parent: THREAD,
      author: "user",
      text: newest.text,
      id: newest.id,
      ts: newest.ts,
      seq: newest.seq,
      subject: { kind: "thread", id: THREAD },
      threads: [THREAD],
      answer: {
        kind: "reply",
        parent: newest.id,
        responds: newest.id,
      },
    },
  ],
});

const FOLDED = makeBatch(LONG.slice(0, -1), LONG.at(-1)!);

const ASK = {
  title: "Say what happens to a late renewal",
  passage: "The importer polls every 2 s, matching the lease's renewal.",
  text:
    "Question: should the page say what happens to a worker that renews its " +
    "lease late?\nAnswers: add the agent's sentence after the poll line, which tells " +
    "readers why a 5 s poll is safe; or leave the page as it is.\nAdvice: the agent " +
    "said \"I'd add it, since it's the reason a 5 s poll is safe.\"\nThe sentence " +
    'the agent proposed, drafted: "A worker that renews late loses its ' +
    "lease: another worker takes its batch, and the late worker's writes are " +
    'refused."',
};

const TURN_END_PAGES: ReadonlyArray<PageFacts> = [
  {
    title: "Importer poll interval",
    path: PAGE,
    questions: [
      'a reply to the agent\'s message in "Poll interval": Keep the ' +
        "2 s poll, or move the importer and the backfill job to 5 s?",
    ],
    gated: [],
    asked: [
      'f0b6d913, in "Lease length", answered: Should the lease stay at 10 s?',
    ],
    started: [
      {
        item: "7d1e9a40",
        about: "the agent's task \"Measure the importer's load\"",
        line: "Running the load test at a 5 s poll",
      },
    ],
    owed: [],
    text:
      "Importer poll interval\n" +
      "The importer polls every 2 s, matching the lease's renewal.\n" +
      "Load at 2 s: 340 requests a minute.\n" +
      "Next: measure the load at 5 s.",
  },
];

const REPAIR_FINDINGS: ReadonlyArray<RepairFindingItem> = [
  {
    summary:
      'The page says "Next: measure the load at 5 s.", which the ' +
      "agent has since done.",
    quote: "At 5 s the load is 136 requests a minute.",
  },
];

const TITLE_PASSAGE = "The importer polls every 2 s, matching the lease's renewal.";
const TITLE_OPENING = SAID[0]!.text;

/** Render every prompt shown on `docs/internals.html` directly via `server/agents/*`. */
export const renderPrompts: Effect.Effect<
  Record<PromptName, string>,
  CliError.UserError,
  FileSystem.FileSystem | Path.Path
> = Effect.gen(function* () {
  const kernelEvents = kernelRegistry()["$events"] as Record<string, unknown>;
  const kernelComposed: ComposedRegistry = {
    ...EMPTY_COMPOSED_REGISTRY,
    $events: {
      ...EMPTY_COMPOSED_REGISTRY.$events,
      handling: (kernelEvents["handling"] ??
        {}) as ComposedRegistry["$events"]["handling"],
      answering: (kernelEvents["answering"] ??
        {}) as ComposedRegistry["$events"]["answering"],
    },
  };
  const deliveryBatch = JOURNEY.delivery.batch;
  const handled = applyHandlingClauses(deliveryBatch, kernelComposed, new Set());
  const presentedBatch: Record<string, unknown> = {
    page: deliveryBatch.page,
    ...(deliveryBatch.on_hold !== undefined
      ? { on_hold: deliveryBatch.on_hold }
      : {}),
    threads: deliveryBatch.threads,
    handling: handled.handling,
    events: handled.events,
  };

  const summary = yield* summaryPrompt(threadJson(FOLDED), {
    from: THREAD,
    through: LONG.at(-3)!.id,
  });
  const turnEnd = yield* forkPrompt(TURN_END_PAGES);
  const writer = yield* writerInstruction(
    {
      asks: [
        {
          page: PAGE,
          title: ASK.title,
          text: ASK.text,
          passage: ASK.passage,
          again: "",
          quote: "",
        },
      ],
      findings: [],
    },
    null,
    {},
  );
  if (writer.do !== "complete") {
    return yield* userError(`expected complete instruction, got ${writer.do}`);
  }
  const writerRequest = writer.request as {
    readonly system?: string;
    readonly prompt?: string;
  };

  return {
    line: linePrompt(
      threadJson(JOURNEY.line.batch),
      JOURNEY.line.running,
    ),
    delivery: inlineContext({
      id: JOURNEY.delivery.id,
      batches: [presentedBatch],
    }),
    summary,
    "turn-end": turnEnd,
    "turn-end-writer-system": writerRequest.system ?? "",
    "turn-end-writer-request": writerRequest.prompt ?? "",
    repair: repairPrompt(PAGE, REPAIR_FINDINGS),
    "title-system": answering(TITLE_INSTRUCTIONS, TITLE_OUTPUT_SCHEMA),
    "title-request": titleText(TITLE_PASSAGE, TITLE_OPENING),
  };
});

/** The shipped references the prompts quote, which a preview follows. */
export const promptReferences = (): Array<string> => {
  const refsDir = path.join(REPO_ROOT, "skills", "leaf", "references");
  const refs = fs
    .readdirSync(refsDir)
    .filter((name) => name.endsWith(".md"))
    .sort()
    .map((name) => path.join(refsDir, name));
  return [path.join(REPO_ROOT, "server", "agents", "turn-end-check.md"), ...refs];
};
