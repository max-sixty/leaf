/**
 * File-side anchor capture, thread transitions, logged-id diagnostics, visual
 * parts, revision relocations, restatements, decisions, edits, and message HTML
 * admission tests for `server/agents/thread.ts` and `server/agents/page-ops.ts`.
 */
import { BunServices } from "@effect/platform-bun";
import {
  ConfigProvider,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Ref,
  type Scope,
} from "effect";
import { describe, expect, it, vi } from "vitest";
import {
  type ThreadPageState,
  type WholePageState,
  cmdPageState,
} from "../commands/page-state";
import { cmdPageCheck } from "../pages/page-check";
import { AdviceCollector } from "../platform/command-result";
import * as playwrightMod from "../platform/playwright";
import { BrowserLaunchError } from "../platform/playwright";
import {
  RefusedError,
  type SourceFinding,
  type StructuredFinding,
} from "../platform/refusals";
import { activateSource } from "../records/activation";
import { type EventRecord, type ServedAnchor, readEvents } from "../records/events";
import { type DrawnVisual, writeRenderReading } from "../records/render-reading";
import { checkSource } from "../records/source-checks";
import { cmdStamp } from "../records/stamping";
import {
  buildThreads,
  loggedFragment,
  threadMemberships,
  threadNames,
  threadStructure,
  threadWidgets,
} from "../records/threads";
import { answerRef } from "../records/tasks";
import { withPageTransaction } from "../records/transaction";
import { ServingRuntime } from "../serving/runtime";
import { NoopWakeLayer } from "../serving/serving-test-helpers";
import { readData } from "../source/data";
import { KERNEL_PROTOCOL } from "../source/registry";
import { latestRevision, loadRevision, versionRevisions } from "../source/revisions";
import { canonicalPath, pluginRoot } from "../storage/files";
import { LiveAgentsLayer } from "./live-layer";
import { Presence } from "./presence";
import { Thread } from "./thread";

const PAGE = `<!doctype html>
<html lang="en">
<head>
<title>t</title>
</head>
<body>
<main>
<lf-group id="plan-questions" label="Open questions"><section id="plan">
  <h2>Plan</h2>
  <p>The cutoff lives in <a href="https://example.test/jobs/backfill.py#L88"><code>jobs/backfill.py:88</code></a>.</p>
  <lf-group id="plan-choice-decision" label="Which plan should lead?">
    <h3 id="plan-choice-question">Which plan should lead?</h3>
    <lf-options id="plan-choice" settled>
      <lf-option id="flag-first" label="Flag first"><small class="lf-tag">effort: low</small><small class="lf-tag">risk: med</small> <strong>Flag first</strong>
        Ship dark.
      </lf-option>
      <lf-option id="backfill-first" label="Backfill first"><small class="lf-tag">effort: med</small><small class="lf-tag">risk: low</small> <strong>Backfill first</strong>
        Verify, then flip. <em>My take: do this first.</em>
      </lf-option>
    </lf-options>
  </lf-group>
</section></lf-group>
</main>
</body>
</html>
`;

const FLOW_PAGE = PAGE.replace(
  "</section>",
  `  <lf-diagram id="flow"><pre>\ngraph LR\n  A --> B\n  </pre></lf-diagram>\n</section>`,
);

const DRAFTED = PAGE.replace(
  "<h2>Plan</h2>",
  '<h2>Plan</h2>\n  <lf-draft id="note"><pre>\nAdds --dry-run to every mutating command.\n  </pre></lf-draft>',
);

const RESTATED = DRAFTED.replace(
  '<lf-draft id="note"><pre>\nAdds --dry-run to every mutating command.',
  '<lf-draft id="note" invalidated><pre>\nOnly purge gets a dry-run; the rest apply live.',
);

const beforeChoice = (page: string, markup: string): string =>
  page.replace(
    '<lf-group id="plan-choice-decision" label="Which plan should lead?">',
    markup + '<lf-group id="plan-choice-decision" label="Which plan should lead?">',
  );

const SUGGESTED = beforeChoice(
  PAGE,
  `<lf-suggestion id="sug-refill">\n` +
    `  <lf-old><p id="refill-rule">Refill every feeder each morning.</p></lf-old>\n` +
    `  <lf-new><p id="refill-camera">Refill when the camera shows it half-empty.</p></lf-new>\n` +
    `</lf-suggestion>\n`,
);

const BOX_A = { id: "node:A", label: "A" } as const;
const BOX_B = { id: "node:B", label: "B" } as const;

const undelivered = (pageDir: string, inputId: string): string =>
  "`leaf thread reply <answer.ref>` with the `answer.ref` that " +
  `\`leaf wait ${pageDir}\` delivers for ${inputId} (\`leaf page claim ` +
  `${pageDir}\` first, since this session does not hold the page)`;

const movedThreads = (events: ReadonlyArray<EventRecord>) =>
  events.flatMap((event) =>
    event.moved !== undefined
      ? Object.entries(event.moved).map(([thread, anchor]) => ({
          thread,
          anchor,
          revision: event.revision,
        }))
      : [],
  );

const unplacedCount = (findings: ReadonlyArray<StructuredFinding>): number | null => {
  const found = findings.find((f) => f.code === "unplaced-quote");
  return found !== undefined ? Number(found.values["found"]) : null;
};

const failureFindings = (
  err: unknown,
): ReadonlyArray<SourceFinding | StructuredFinding> =>
  err instanceof RefusedError ? (err.findings ?? []) : [];

const failureText = (err: unknown): string =>
  err instanceof RefusedError
    ? err.reason
    : err instanceof Error
      ? err.message
      : String(err);

interface TestPageOptions {
  readonly html?: string;
  readonly stamped?: boolean;
  readonly env?: Readonly<Record<string, string>>;
}

type CommentOpts = {
  readonly quote?: string | undefined;
  readonly element?: string | undefined;
  readonly part?: string | undefined;
};

/** What `effect` returns, with the findings it notes beside it. */
const noting = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const advice = yield* Ref.make<{
      readonly notes: ReadonlyArray<StructuredFinding>;
    }>({
      notes: [],
    });
    const value = yield* effect.pipe(
      Effect.provideService(AdviceCollector, Option.some(advice)),
    );
    return [value, (yield* Ref.get(advice)).notes] as const;
  });

const makeTestPage = (options: TestPageOptions = {}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const root = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "leaf-thread-test-" }),
    );
    const pageDir = yield* canonicalPath(pathService.join(root, "page"));
    const stateHome = pathService.join(root, "state");
    yield* fs.makeDirectory(pageDir, { recursive: true });
    yield* fs.makeDirectory(stateHome, { recursive: true });

    const pkgs = [
      "reading",
      "diagram",
      pathService.relative(
        pageDir,
        pathService.join(yield* pluginRoot(), "tests/fixtures/packages/work"),
      ),
    ];
    yield* fs.writeFileString(
      pathService.join(pageDir, "layer.json"),
      JSON.stringify({ format: `leaf-layer/${KERNEL_PROTOCOL}`, packages: pkgs }),
    );
    yield* fs.writeFileString(pathService.join(pageDir, "events.jsonl"), "");
    yield* fs.writeFileString(
      pathService.join(pageDir, "index.html"),
      options.html ?? PAGE,
    );

    const envRecord = {
      XDG_STATE_HOME: stateHome,
      ...(options.env ?? { CLAUDE_CODE_SESSION_ID: "test-session" }),
    };
    const layer = LiveAgentsLayer.pipe(
      Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(envRecord))),
      Layer.provideMerge(BunServices.layer),
    );
    const provide = Effect.provide(layer);

    const writeHtml = (html: string) =>
      fs.writeFileString(pathService.join(pageDir, "index.html"), html);
    const stamp = (text = "first") => cmdStamp(pageDir, text).pipe(provide);
    const comment = (body: string, opts?: CommentOpts) =>
      Thread.use((t) =>
        noting(t.cmdComment(pageDir, body, { title: "Agent thread", ...opts })),
      ).pipe(provide);
    const unplaced = (quote: string, element?: string) =>
      comment("x", { quote, element }).pipe(Effect.map(([, f]) => unplacedCount(f)));
    const reply = (
      parent: string,
      opts: Parameters<typeof Thread.Service.postReply>[2],
    ) =>
      Thread.use((t) => noting(t.postReply(pageDir, { parent }, opts))).pipe(provide);
    const answer = (
      ref: string,
      opts: Parameters<typeof Thread.Service.postAnswer>[1],
    ) => Thread.use((t) => noting(t.postAnswer(ref, opts))).pipe(provide);
    const resolve = (name: string) =>
      Thread.use((t) => t.cmdResolve(pageDir, name)).pipe(provide);
    const reopen = (name: string) =>
      Thread.use((t) => t.cmdReopen(pageDir, name)).pipe(provide);
    const retitle = (message: string, title: string) =>
      Thread.use((t) => t.cmdEdit(pageDir, message, undefined, { title })).pipe(
        provide,
      );

    const user = (event: Readonly<Record<string, unknown>>) =>
      withPageTransaction(pageDir, {}, (tx) =>
        tx.appendAdmitted({ author: "user", ...event }),
      ).pipe(
        Effect.map(({ record }) => record),
        provide,
      );

    const responseRef = (id: string) => answerRef(pageDir, id, null);

    const readLog = () => readEvents(pageDir).pipe(provide);
    const state = (opts?: { readonly includeFinished?: boolean }) =>
      cmdPageState(pageDir, undefined, opts).pipe(
        Effect.map((s) => s as WholePageState),
        provide,
      );
    const threadState = (id: string) =>
      cmdPageState(pageDir, id).pipe(
        Effect.map((s) => s as ThreadPageState),
        provide,
      );
    const activate = () => activateSource(pageDir).pipe(provide);
    const owedAnswers = () =>
      Effect.gen(function* () {
        const events = yield* readEvents(pageDir);
        return (yield* (yield* Presence).readWork(pageDir, events)).work.answers;
      }).pipe(provide);

    const editDraft = (text: string, widget = "note", version = 1) =>
      Effect.gen(function* () {
        const events = yield* readLog();
        return yield* user({
          kind: "action",
          revision: versionRevisions(events).get(version) ?? latestRevision(events),
          widget,
          verb: "edit",
          detail: { value: text },
        });
      });

    const tellAgent = ({ id }: EventRecord) =>
      user({
        kind: "delivery",
        author: "page",
        events: [id],
        phase: "opened",
        session: null,
        turn: null,
      });

    const decide = (outcome: string, widget = "sug-refill") =>
      Effect.gen(function* () {
        return yield* user({
          kind: "action",
          revision: latestRevision(yield* readLog()),
          widget,
          verb: "decide",
          detail: { outcome },
        });
      });

    const leaveDrawing = (visuals: Readonly<Record<string, DrawnVisual>>) =>
      Effect.gen(function* () {
        const events = yield* readEvents(pageDir);
        const rev = latestRevision(events)!;
        const loaded = yield* loadRevision(pageDir, rev, events);
        const data = yield* readData(pageDir, loaded.reading.registry);
        yield* writeRenderReading(
          pageDir,
          loaded.artifact.digest,
          data.version,
          [],
          visuals,
        );
      }).pipe(provide);

    const checkRelocated = () =>
      Effect.suspend(() => {
        const spy = vi
          .spyOn(playwrightMod, "launchBrowser")
          .mockImplementation(() =>
            Effect.fail(
              new BrowserLaunchError({ message: "skipped in unit test", hint: "" }),
            ),
          );
        return cmdPageCheck(pageDir).pipe(
          Effect.map((report) =>
            report.findings
              .filter((f) => f.code === "relocated-anchor")
              .map((f) => f.values),
          ),
          Effect.ensuring(Effect.sync(() => spy.mockRestore())),
        );
      }).pipe(
        Effect.provide(
          Layer.mergeAll(ServingRuntime.layer, NoopWakeLayer).pipe(
            Layer.provideMerge(layer),
          ),
        ),
      );

    if (options.stamped !== false) yield* stamp("first");

    return {
      pageDir,
      provide,
      writeHtml,
      stamp,
      comment,
      unplaced,
      reply,
      answer,
      resolve,
      reopen,
      retitle,
      user,
      responseRef,
      readLog,
      state,
      threadState,
      activate,
      owedAnswers,
      editDraft,
      tellAgent,
      decide,
      leaveDrawing,
      checkRelocated,
    };
  });

type PageEnv = FileSystem.FileSystem | Path.Path | Scope.Scope;

const runPage = <A, E>(effect: Effect.Effect<A, E, PageEnv>) =>
  Effect.runPromise(Effect.scoped(effect).pipe(Effect.provide(BunServices.layer)));

const pageTest = (
  name: string,
  body: () => Generator<Effect.Effect<unknown, unknown, PageEnv>, void, never>,
) => it(name, () => runPage(Effect.gen(body)));

const asked = (s: WholePageState) =>
  s.work_lists.questions.map(({ id, kind, thread }) => [id, kind, thread]);

describe("agents/thread: capture & quoting", () => {
  pageTest(
    "refuses a whitespace quote instead of searching forever and appends nothing",
    function* () {
      const p = yield* makeTestPage();
      const err = yield* Effect.flip(p.comment("Which passage?", { quote: " \t\n " }));
      expect(failureFindings(err)[0]?.code).toBe("unanchorable");
      expect((yield* p.readLog()).some((e) => e.kind === "comment")).toBe(false);
    },
  );

  pageTest(
    "keeps a detached capture detached when an identical copy survives and preserves unique neighbors",
    function* () {
      const repeated = "<p>Repeated passed text.</p>";
      const unique = "<p>Unique passed text.</p>";
      const original = PAGE.replace(
        "<h2>Plan</h2>",
        `<h2>Plan</h2><section id="runs">${repeated}${repeated}${unique}</section>`,
      );
      const p = yield* makeTestPage({ html: original });

      const which = p.comment("Which?", { element: "runs", quote: "passed" });
      const refused = String(yield* which.pipe(Effect.flip));
      expect(refused).toContain("3 times on the page, in #runs; quote more");
      expect(refused).not.toContain("--element");

      const detachedAnchor: ServedAnchor = {
        element: "runs",
        quote: "passed",
        prefix: "Repeated",
        suffix: "text.",
        detached: true,
      };
      const detached = yield* p.user({
        kind: "comment",
        revision: 1,
        anchor: detachedAnchor,
        text: "The selected second occurrence.",
      });

      const [exact, exactFindings] = yield* p.comment("Unique.", {
        element: "runs",
        quote: "Unique passed text.",
      });
      expect(exact.anchor).toEqual({
        element: "runs",
        quote: "Unique passed text.",
        prefix: "t. Repeated passed text.",
        suffix: "The cutoff lives in jobs",
      });
      expect(exactFindings).toEqual([]);

      yield* p.writeHtml(
        original.replace(`${repeated}${repeated}${unique}`, `${repeated}${unique}`),
      );
      yield* p.stamp("second");
      const threads = buildThreads(yield* p.readLog(), { within: new Map() });
      expect(threads.get(detached.id)?.anchor).toEqual(detachedAnchor);
      expect(threads.get(exact.id)?.anchor).toEqual(exact.anchor);
    },
  );

  pageTest(
    "anchors a comment on a quote and posts as agent with no voice fields when sessionless",
    function* () {
      const p = yield* makeTestPage({ env: {} });
      const [event] = yield* p.comment("dark for how long?", { quote: "Ship dark" });
      expect([event.kind, event.author, event.revision]).toEqual([
        "comment",
        "agent",
        1,
      ]);
      expect("agent" in event).toBe(false);
      expect("session" in event).toBe(false);
      expect([event.anchor?.quote, event.anchor?.element, event.text]).toEqual([
        "Ship dark",
        "flag-first",
        "dark for how long?",
      ]);
    },
  );

  pageTest(
    "quotes the whole passage beyond 400 characters with the next passage as suffix",
    function* () {
      const passage =
        "The cutoff moves whenever the backfill runs, and the guard reads a column " +
        "the writer never fills, so the batch replays from the top on each release, " +
        "and the counters disagree with the log and with each other, and the retry " +
        "budget is spent long before anyone looks at it, and the operator reads the " +
        "dashboard at noon and files the incident against the wrong service, and " +
        "the runbook it links still names a host that was retired last spring.";
      expect(passage.length).toBeGreaterThan(400);
      const p = yield* makeTestPage({
        html: PAGE.replace(
          "</section>",
          `  <p>${passage}</p>\n  <p>Deploys pause overnight.</p>\n</section>`,
        ),
      });
      const [event] = yield* p.comment("x", { quote: passage });
      expect(event.anchor?.quote).toBe(passage);
      expect(event.anchor?.suffix).toBe("Deploys pause overnight.");
    },
  );

  pageTest(
    "stores fenced neighbors around a quote and next section words across a section boundary",
    function* () {
      const p = yield* makeTestPage();
      const [event] = yield* p.comment("ok", { quote: "Verify, then flip" });
      expect(event.anchor?.prefix).toBe("risk: low Backfill first");
      expect(event.anchor?.suffix).toBe(". My take: do this first");

      const two = PAGE.replace(
        "</section>",
        "  <p>Deploys pause overnight.</p>\n</section>",
      ).replace(
        "</main>",
        '<section id="rollout">\n  <p>The rollout resumes.</p>\n</section>\n</main>',
      );
      const p2 = yield* makeTestPage({ html: two });
      const [closing] = yield* p2.comment("x", { quote: "Deploys pause overnight." });
      expect([closing.anchor?.element, closing.anchor?.suffix]).toEqual([
        "plan",
        "The rollout resumes.",
      ]);
    },
  );

  pageTest(
    "notes quotes missing or repeated in files, and scopes quotes by element",
    function* () {
      const p = yield* makeTestPage();
      const [missingEv, missingFindings] = yield* p.comment("x", {
        quote: "ship it on Friday",
      });
      expect(unplacedCount(missingFindings)).toBe(0);
      expect(missingEv.anchor).toEqual({ element: null, quote: "ship it on Friday" });
      expect(missingFindings[0]?.text).toContain("in Threads");

      const [elsewhere, elsewhereFindings] = yield* p.comment("x", {
        quote: "Verify, then flip",
        element: "flag-first",
      });
      expect(unplacedCount(elsewhereFindings)).toBe(0);
      expect(elsewhereFindings[0]?.text).toContain("in #flag-first");
      expect(elsewhere.anchor?.element).toBe("flag-first");

      const [held, heldFindings] = yield* p.comment("x", {
        quote: "Verify, then flip",
        element: "backfill-first",
      });
      expect(unplacedCount(heldFindings)).toBeNull();
      expect(held.anchor?.element).toBe("backfill-first");

      const p2 = yield* makeTestPage({
        html: PAGE.replace("<h2>Plan</h2>", "<h2>Plan</h2>\n  <p>Ship dark.</p>"),
      });
      // Refused before it opens, so no thread stands where it isn't about.
      const dup = yield* p2.comment("x", { quote: "Ship dark" }).pipe(Effect.flip);
      expect(String(dup)).toContain("2 times on the page, in #plan, #flag-first");
      expect(String(dup)).toContain("--element");

      const [scoped, scopedFindings] = yield* p2.comment("x", {
        quote: "Ship dark",
        element: "flag-first",
      });
      expect(unplacedCount(scopedFindings)).toBeNull();
      expect(scoped.anchor).toEqual({
        element: "flag-first",
        quote: "Ship dark",
        prefix: "low risk: med Flag first",
        suffix: ".",
      });
    },
  );

  pageTest(
    "withholds diagram data bodies from quoting, fences across widgets, and quotes verbatim bodies, chips, and across popovers",
    function* () {
      const pFlow = yield* makeTestPage({ html: FLOW_PAGE });
      const [, bodyFindings] = yield* pFlow.comment("x", { quote: "graph LR" });
      expect(unplacedCount(bodyFindings)).toBe(0);
      expect(bodyFindings[0]?.text).toContain("in Threads");
      expect(
        (yield* pFlow.comment("the retry edge is missing", { element: "flow" }))[0]
          .anchor,
      ).toEqual({ element: "flow" });

      const pFenced = yield* makeTestPage({
        html: FLOW_PAGE.replace(
          '  <lf-diagram id="flow"><pre>\ngraph LR\n  A --> B\n  </pre></lf-diagram>',
          "  <p>Before the diagram.</p>\n" +
            '  <lf-diagram id="flow"><pre>\ngraph LR\n  A --> B\n  </pre></lf-diagram>\n' +
            "  <p>After the diagram.</p>",
        ),
      });
      expect(yield* pFenced.unplaced("Before the diagram. After the diagram.")).toBe(0);
      expect(yield* pFenced.unplaced("Before the diagram.")).toBeNull();

      const pDraft = yield* makeTestPage({ html: DRAFTED });
      const [draftEv, draftFindings] = yield* pDraft.comment("which ones?", {
        quote: "every mutating command",
      });
      expect(draftFindings).toEqual([]);
      expect(draftEv.anchor?.element).toBe("note");

      const pTitled = yield* makeTestPage({
        html: PAGE.replace("<title>t</title>", "<title>Backfill cutover plan</title>"),
      });
      expect(
        (yield* pTitled.comment("x", { quote: "risk: low Backfill first" }))[0].anchor
          ?.element,
      ).toBe("backfill-first");
      const [acrossOptions] = yield* pTitled.comment("x", {
        quote: "Ship dark. effort: med",
      });
      expect(acrossOptions.anchor).toEqual({
        element: "plan-choice",
        quote: "Ship dark. effort: med",
        prefix: "low risk: med Flag first",
        suffix: "risk: low Backfill first",
      });
      expect(yield* pTitled.unplaced("Backfill cutover plan")).toBe(0);

      const pPopover = yield* makeTestPage({
        html: PAGE.replace(
          "</section>",
          '  <p id="traffic">Watch <lf-gloss>traffic<span popover><em id="visits">' +
            "312 daily visits</em></span></lf-gloss> each week.</p>\n</section>",
        ),
      });
      const [acrossPop, acrossPopFindings] = yield* pPopover.comment("x", {
        quote: "Watch traffic each week.",
      });
      expect(unplacedCount(acrossPopFindings)).toBeNull();
      expect(acrossPop.anchor?.element).toBe("traffic");
      expect(yield* pPopover.unplaced("312 daily visits")).toBe(0);
      expect((yield* pPopover.comment("x", { element: "visits" }))[0].anchor).toEqual({
        element: "visits",
      });
    },
  );

  pageTest(
    "supports unstamped live revisions, anchorless comments, and quiet agent comments",
    function* () {
      const p = yield* makeTestPage({ stamped: false });
      expect((yield* p.comment("x", { quote: "Ship dark" }))[0].revision).toBe(1);

      const [whole] = yield* p.comment("just a thought");
      expect([whole.kind, whole.author, "anchor" in whole]).toEqual([
        "comment",
        "agent",
        false,
      ]);

      const events = yield* p.readLog();
      const present = yield* Presence.use((pr) => pr.presence(p.pageDir, events)).pipe(
        p.provide,
      );
      expect(present.user_unacknowledged).toBe(0);
    },
  );
});

describe("agents/thread: element lookup & loggedId diagnostics", () => {
  pageTest("refuses a typo'd element id that the revision does not hold", function* () {
    const p = yield* makeTestPage();
    const err = yield* Effect.flip(p.comment("x", { element: "backfil-first" }));
    expect(failureText(err)).toContain("no element id 'backfil-first'");
  });

  pageTest(
    "routes --element given a user comment, agent comment, owed thread, or resolve to the right writer",
    function* () {
      const p = yield* makeTestPage();

      const root = yield* p.user({ kind: "comment", revision: 1, text: "how long?" });
      const mistakenRoot = yield* Effect.flip(
        p.comment("answering the comment I was handed", { element: root.id }),
      );
      expect(failureText(mistakenRoot)).toContain(`no element id '${root.id}'`);
      expect(failureText(mistakenRoot)).toContain(
        `${root.id} is a comment in this page's log \u2014 ${undelivered(p.pageDir, root.id)} answers it`,
      );
      expect((yield* p.readLog()).every((e) => e.kind !== "reply")).toBe(true);

      const resolvedEv = yield* p.resolve(root.id);
      expect(resolvedEv.kind).toBe("resolve");
      const mistakenResolve = yield* Effect.flip(
        p.comment("hi", { element: resolvedEv.id }),
      );
      expect(failureText(mistakenResolve)).toContain(
        `${resolvedEv.id} is a resolve in this page's log, and nothing is owed for it`,
      );
      expect(failureText(mistakenResolve)).not.toContain("--for");

      const [own] = yield* p.comment("note", { quote: "Ship dark" });
      const mistakenOwn = yield* Effect.flip(p.comment("more", { element: own.id }));
      expect(failureText(mistakenOwn)).toContain(
        `${own.id} is a comment in this page's log, and nothing is owed for it \u2014 \`leaf thread reply ${p.pageDir} ${own.id}\` replies to it`,
      );
      yield* p.reply(own.id, { text: "more" });

      const asked = yield* p.user({
        kind: "reply",
        parent: own.id,
        revision: 1,
        text: "how long?",
      });
      const mistakenOwed = yield* Effect.flip(p.comment("more", { element: own.id }));
      expect(failureText(mistakenOwed)).toContain(
        `${own.id} is a comment in this page's log, and its thread is owed a reply \u2014 ${undelivered(p.pageDir, asked.id)} answers it`,
      );
      const [, owedFindings] = yield* p.reply(own.id, { text: "more" });
      expect(owedFindings).toHaveLength(1);
      expect(owedFindings[0]?.text).toContain(
        `${undelivered(p.pageDir, asked.id)} answers it`,
      );
      const [answered] = yield* p.answer(p.responseRef(asked.id), {
        done: true,
        text: "a week",
      });
      expect(answered.responds).toBe(asked.id);
    },
  );

  pageTest(
    "names the agent's resolution when misplacing a message after resolve, while answer ref still lands",
    function* () {
      const p = yield* makeTestPage();
      const root = yield* p.user({
        kind: "comment",
        revision: 1,
        text: "Can you check this?",
      });
      const ref = p.responseRef(root.id);
      const resolution = yield* p.resolve(root.id);

      const misplaced = yield* Effect.flip(
        p.comment("I checked it.", { element: root.id }),
      );
      expect(failureText(misplaced)).toContain("the agent resolved the thread");
      expect(failureText(misplaced)).toContain(resolution.ts);
      expect(failureText(misplaced)).not.toContain("leaf thread reply");

      yield* p.user({ kind: "resolve", thread: root.id });
      const again = yield* Effect.flip(
        p.comment("I checked it.", { element: root.id }),
      );
      expect(failureText(again)).toContain("the agent resolved the thread");
      expect((yield* p.readLog()).some((e) => e.kind === "reply")).toBe(false);

      const [replied] = yield* p.answer(ref, { done: true, text: "Done." });
      expect(replied.responds).toBe(root.id);
    },
  );

  pageTest(
    "names the delivery answer route when --element is handed a delivered widget action id",
    function* () {
      const p = yield* makeTestPage();
      yield* p.user({ kind: "comment", id: "c1", revision: 1, text: "Choose?" });
      const ask =
        '<lf-group id="thread-ask" label="Choose one">\n<h2 id="thread-ask-h">Choose one</h2>' +
        '<lf-options id="thread-picks"><lf-option id="thread-option">' +
        "Thread option</lf-option></lf-options></lf-group>";
      yield* p.answer(p.responseRef("c1"), {
        done: true,
        text: `Which?\n\n${ask}`,
      });
      const pressed = yield* p.user({
        kind: "action",
        revision: 1,
        widget: "thread-picks",
        verb: "choose",
        detail: { value: ["thread-option"] },
      });
      const events = yield* p.readLog();
      const { work } = yield* Presence.use((pr) => pr.readWork(p.pageDir, events)).pipe(
        p.provide,
      );
      expect(work.answerByInput.get(pressed.id)).toMatchObject({
        kind: "reply",
        responds: pressed.id,
      });

      const mistaken = yield* Effect.flip(
        p.answer(p.responseRef(pressed.id), {
          done: true,
          element: pressed.id,
          text: "answering the press I was handed",
        }),
      );
      expect(failureText(mistaken)).toContain(
        `${pressed.id} is an action in this page's log \u2014 ${undelivered(p.pageDir, pressed.id)} answers it`,
      );
      expect(failureText(mistaken)).not.toContain("`leaf thread reply <page> <id>`");
    },
  );
});

describe("agents/thread: closed, resolved, and reopened threads", () => {
  pageTest(
    "answers a user-resolved request, reopens on replies, and stays closed on progress, --no-reply, or --resolve",
    function* () {
      const p = yield* makeTestPage();
      const root = yield* p.user({
        kind: "comment",
        revision: 1,
        text: "Can you check this?",
      });
      const ref = p.responseRef(root.id);
      yield* p.user({ kind: "resolve", thread: root.id });
      expect((yield* p.owedAnswers()).map((a) => a.input)).toEqual([root.id]);

      const misplaced = yield* Effect.flip(
        p.comment("I checked it.", { element: root.id }),
      );
      expect(failureText(misplaced)).toContain("answers it");
      expect(failureText(misplaced)).not.toContain("resolved the thread");

      // Progress stays inside the resolved thread without reopening or settling it.
      yield* p.answer(ref, { progress: true, text: "Checking now." });
      expect((yield* p.state({ includeFinished: true })).threads[0]?.resolved).toBe(
        "user",
      );
      expect((yield* p.owedAnswers()).map((a) => a.input)).toEqual([root.id]);

      // A substantive reply settles the owed request and reopens the thread.
      const [answered, answeredFindings] = yield* p.answer(ref, {
        done: true,
        text: "I checked it.",
      });
      expect(answered.responds).toBe(root.id);
      expect(answeredFindings).toEqual([]);
      expect(yield* p.owedAnswers()).toEqual([]);
      expect((yield* p.state()).threads[0]).toMatchObject({
        resolved: null,
        unread: [answered.id],
      });

      const says = (
        opts: {
          readonly question?: boolean;
          readonly resolve?: boolean;
          readonly emoji?: string;
        } = {},
      ) =>
        Effect.gen(function* () {
          const [posted, findings] = yield* p.reply(root.id, {
            ...(opts.emoji !== undefined ? {} : { text: "More." }),
            ...opts,
          });
          const [thread] = (yield* p.state({ includeFinished: true })).threads;
          return {
            resolved: thread?.resolved,
            id: posted.id,
            findings,
          };
        });

      // Replying reopens a user-resolved thread (words and agent emoji).
      yield* p.user({ kind: "resolve", thread: root.id });
      expect(yield* says()).toMatchObject({ resolved: null, findings: [] });
      yield* p.user({ kind: "resolve", thread: root.id });
      expect(yield* says({ emoji: "👍" })).toMatchObject({
        resolved: null,
        findings: [],
      });

      // --resolve keeps the thread closed; explicit reopen brings it back with unread content.
      yield* p.user({ kind: "resolve", thread: root.id });
      const closed = yield* says({ resolve: true });
      expect(closed).toMatchObject({ resolved: "agent", findings: [] });

      yield* p.reopen(closed.id);
      const [reopened] = (yield* p.state()).threads;
      expect([reopened?.resolved, reopened?.unread]).toEqual([null, [closed.id]]);

      // --no-reply settles a user-resolved request quietly without reopening.
      const quietRoot = yield* p.user({
        kind: "comment",
        revision: 1,
        text: "Thanks!",
      });
      yield* p.user({ kind: "resolve", thread: quietRoot.id });
      const [settled] = yield* p.answer(p.responseRef(quietRoot.id), {
        noReply: true,
      });
      expect([settled.no_reply, settled.responds]).toEqual([true, quietRoot.id]);
      const quietThread = (yield* p.state({ includeFinished: true })).threads.find(
        (t) => t.id === quietRoot.id,
      );
      expect([quietThread?.resolved, quietThread?.unread]).toEqual(["user", []]);
    },
  );

  pageTest(
    "reopens a user-resolved thread on an own-task reply and closes on a --resolve completion",
    function* () {
      const p = yield* makeTestPage();
      const root = yield* p.user({
        kind: "comment",
        revision: 1,
        text: "Can you check this?",
      });
      const ref = p.responseRef(root.id);
      yield* p.user({ kind: "resolve", thread: root.id });

      yield* p.answer(ref, { text: "On it.", task: { title: "Check it" } });
      expect((yield* p.state({ includeFinished: true })).threads[0]?.resolved).toBe(
        null,
      );

      yield* p.user({ kind: "resolve", thread: root.id });
      const [checked] = yield* p.answer(ref, {
        text: "Checked.",
        done: true,
        resolve: true,
      });
      expect((yield* p.state({ includeFinished: true })).threads[0]?.resolved).toBe(
        "agent",
      );
      expect("responds" in checked).toBe(false);
    },
  );

  pageTest(
    "resolves via any message with voice, refuses unknown ids, and reopens in agent readings",
    function* () {
      const p = yield* makeTestPage({
        env: { CLAUDE_CODE_SESSION_ID: "s-7", LEAF_AGENT: "Indexer" },
      });
      const root = yield* p.user({
        kind: "comment",
        revision: 1,
        text: "cameras are flaky",
      });
      const [answer] = yield* p.answer(p.responseRef(root.id), {
        done: true,
        text: "fixed in v2",
      });

      const resolved = yield* p.resolve(answer.id);
      expect(resolved).toMatchObject({
        kind: "resolve",
        author: "agent",
        thread: root.id,
        agent: "Indexer",
        session: "s-7",
      });
      expect(
        (yield* p.state({ includeFinished: true })).threads.map((t) => t.resolved),
      ).toEqual(["agent"]);

      const unknownErr = yield* Effect.flip(p.resolve("c9"));
      expect(failureFindings(unknownErr)[0]?.values["name"]).toBe("c9");

      const p2 = yield* makeTestPage();
      const r2 = yield* p2.user({
        kind: "comment",
        revision: 1,
        text: "Still relevant?",
      });
      const res2 = yield* p2.user({ kind: "resolve", thread: r2.id });
      const reo2 = yield* p2.user({ kind: "reopen", thread: r2.id });
      expect((yield* p2.state()).threads[0]?.resolved).toBeNull();
      const evs = yield* p2.readLog();
      const loaded = yield* loadRevision(p2.pageDir, 1, evs).pipe(p2.provide);
      const names = threadNames(evs);
      const memberships = threadMemberships(
        evs,
        names,
        threadWidgets(threadStructure(evs), names),
        loaded.reading.within,
      );
      expect(
        evs
          .filter((e) => (memberships.get(e.id) ?? []).includes(r2.id))
          .map((e) => e.id),
      ).toEqual([r2.id, res2.id, reo2.id]);
    },
  );
});

describe("agents/thread: visual parts", () => {
  pageTest(
    "puts a thread on a data item by the anchor the page drew, and refuses a key it didn't",
    function* () {
      const p = yield* makeTestPage({
        html: DRAFTED.replace(
          "</lf-draft>",
          '</lf-draft><lf-text-document id="sent" for="note" label="As sent"></lf-text-document>',
        ),
      });
      const on = (part: string) => p.comment("x", { element: "sent", part });
      const refused = (part: string) =>
        on(part).pipe(Effect.flip, Effect.map(failureText));
      expect(yield* refused("line:2")).toContain(
        `\`leaf page check ${p.pageDir} --render\` draws it`,
      );

      const anchor = { element: "sent", item: "line:2", identity: "second" };
      yield* p.leaveDrawing({
        sent: { parts: [], whole: false, items: [{ id: "line:2", label: "", anchor }] },
      });
      const [placed, notes] = yield* on("line:2");
      expect([placed.anchor, notes]).toEqual([anchor, []]);
      expect(yield* refused("line:99")).toContain(
        "#sent drew no part or item 'line:99' when the page was last drawn",
      );

      // A widget that binds no data draws items too, which only its drawing tells.
      const onNote = (part: string) => p.comment("x", { element: "note", part });
      expect(failureText(yield* Effect.flip(onNote("row")))).toContain(
        `nothing has drawn #note as the page now stands; \`leaf page check ${p.pageDir} --render\` draws it`,
      );
      const row = { element: "note", item: "row" };
      const items = [{ id: "row", label: "", anchor: row }];
      yield* p.leaveDrawing({ note: { parts: [], whole: false, items } });
      expect((yield* onNote("row"))[0].anchor).toEqual(row);
      expect(failureText(yield* Effect.flip(onNote("rows")))).toContain(
        "#note drew no part or item 'rows' when the page was last drawn",
      );
    },
  );

  pageTest(
    "puts a thread on a part a whole visual didn't draw, and refuses one a visual with no parts can't show",
    function* () {
      const p = yield* makeTestPage({ html: FLOW_PAGE });
      const onC = p.comment("x", { element: "flow", part: "node:C" });
      const saidOfC = onC.pipe(Effect.map(([, notes]) => notes.map((f) => f.text)));
      yield* p.leaveDrawing({ flow: { parts: [BOX_A], whole: true } });
      expect(yield* saidOfC).toEqual([
        "#flow drew no part 'node:C' when the page was last drawn, so the" +
          " thread stands on the whole visual until the visual draws that part; it" +
          " drew node:A",
      ]);
      const edge = { id: "edge:A-B", label: "" };
      for (const parts of [[], [edge]]) {
        yield* p.leaveDrawing({ flow: { parts, whole: true } });
        expect(yield* saidOfC).toEqual([]);
      }
      yield* p.leaveDrawing({ flow: { parts: [], whole: false } });
      expect(failureText(yield* Effect.flip(onC))).toContain(
        "it drew no part at all. Leave out --part to put the thread on the whole visual",
      );
    },
  );

  pageTest(
    "checks --part against the cached drawing, notes unchecked parts, and rechecks against reply's published edit",
    function* () {
      const pUnchecked = yield* makeTestPage({ html: FLOW_PAGE });
      const [uncheckedEv, uncheckedNotes] = yield* pUnchecked.comment("x", {
        element: "flow",
        part: "node:C",
      });
      expect(uncheckedNotes).toHaveLength(1);
      expect(uncheckedNotes[0]?.text).toContain("Leaf didn't check part 'node:C'");
      expect(uncheckedNotes[0]?.text).toContain(
        `\`leaf page state ${pUnchecked.pageDir} flow\` draws it`,
      );
      expect(uncheckedEv.anchor).toEqual({ element: "flow", part: "node:C" });

      const p = yield* makeTestPage({ html: FLOW_PAGE });
      yield* p.leaveDrawing({ flow: { parts: [BOX_A, BOX_B], whole: false } });

      const [named, namedNotes] = yield* p.comment("this retry?", {
        element: "flow",
        part: "node:A",
      });
      expect(namedNotes).toEqual([]);
      expect(named.anchor).toEqual({ element: "flow", part: "node:A" });

      const undrawn = yield* Effect.flip(
        p.comment("x", { element: "flow", part: "node:C" }),
      );
      expect(failureText(undrawn)).toContain(
        "#flow drew no part 'node:C' when the page was last drawn; it drew node:A," +
          " node:B. Name one of those, or leave out --part to put the thread on the whole" +
          " visual",
      );

      const unseated = yield* Effect.flip(p.comment("x", { part: "node:A" }));
      expect(failureText(unseated)).toContain("--part needs --element");

      const root = yield* p.user({ kind: "comment", revision: 1, text: "Move to C?" });
      const ref = p.responseRef(root.id);
      const before = yield* p.readLog();
      const refusedReply = yield* Effect.flip(
        p.answer(ref, { done: true, element: "flow", part: "node:C", text: "Moved." }),
      );
      expect(failureText(refusedReply)).toContain("drew no part 'node:C'");
      expect(yield* p.readLog()).toEqual(before);

      yield* p.writeHtml(FLOW_PAGE.replace("A --> B", "A --> C"));
      const [movedReply, movedNotes] = yield* p.answer(ref, {
        done: true,
        element: "flow",
        part: "node:C",
        text: "Moved.",
      });
      expect(movedNotes.map((f) => f.text).join(" ")).toContain(
        "Leaf didn't check part 'node:C'",
      );
      expect(movedReply.anchor).toEqual({ element: "flow", part: "node:C" });
      expect(latestRevision(yield* p.readLog())).toBe(2);
    },
  );
});

describe("agents/thread: revision moves, rewritten-anchor, and stamping restatements", () => {
  pageTest(
    "places the replied thread before falling back other threads on the same revision",
    function* () {
      const original = PAGE.replace(
        "<h2>Plan</h2>",
        '<h2>Plan</h2><p id="wording">Alpha and Gamma</p>',
      );
      const p = yield* makeTestPage({ html: original });
      const [r0] = yield* p.comment("Alpha", { quote: "Alpha" });
      const [r1] = yield* p.comment("Gamma", { quote: "Gamma" });

      yield* p.writeHtml(original.replace("Alpha and Gamma", "Beta and Delta"));
      const [rep, findings] = yield* p.reply(r0.id, {
        quote: "Beta",
        text: "Revised this.",
      });
      expect(rep.anchor?.quote).toBe("Beta");
      expect(findings.map((f) => [f.code, f.values])).toEqual([
        ["relocated-anchor", { thread: r1.id, element: "wording" }],
      ]);

      const threads = new Map((yield* p.state()).threads.map((t) => [t.id, t]));
      expect(threads.get(r0.id)?.anchor).toEqual(rep.anchor);
      expect(threads.get(r1.id)?.anchor).toEqual({ element: "wording" });
      expect(movedThreads(yield* p.readLog()).map((m) => m.thread)).toEqual([r1.id]);
    },
  );

  pageTest(
    "keeps a comment on a table's figure on its cell, and answers it there without placing it",
    function* () {
      const figures = (eating: string, kids: string) =>
        PAGE.replace(
          "<h2>Plan</h2>",
          `<h2>Plan</h2><table id="costs"><tr><th>Category</th><th>Over</th></tr>` +
            `<tr><td>Eating out</td><td>£${eating}</td></tr>` +
            `<tr><td>Kids</td><td>£${kids}</td></tr></table>`,
        );
      const p = yield* makeTestPage({ html: figures("680", "382") });
      const quoted = { element: "costs", quote: "680" };
      const sides = { prefix: "gory Over Eating out £", suffix: "Kids £382" };
      const cell = { element: "costs", quote: "£761" };
      const said = (kind: string, anchor: object) =>
        p.user({ kind, revision: 1, text: "So much?", anchor });
      const asked = yield* said("comment", { ...quoted, ...sides });

      // Kids now has the old figure.
      yield* p.writeHtml(figures("761", "680"));
      expect(yield* p.checkRelocated()).toEqual([{ thread: asked.id, ...cell }]);
      expect((yield* p.activate()).created).toBe(true);
      const [rep] = yield* p.reply(asked.id, { done: true, text: "Yes, 47% over." });
      expect(rep.anchor).toBeUndefined();

      // The user was still typing on the first revision as the second went live.
      const late = yield* said("comment", { ...quoted, ...sides });
      const threads = buildThreads(yield* p.readLog(), { within: new Map() });
      for (const { id } of [asked, late]) {
        expect(threads.get(id)?.anchor).toMatchObject(cell);
        expect(threads.get(id)?.root.anchor).toMatchObject(quoted);
      }
      expect(yield* p.checkRelocated()).toContainEqual({ thread: late.id, ...cell });

      // A figure that stays is no news, whatever changes beside it.
      yield* p.reply(asked.id, { done: true, text: "Checked.", quote: "£761" });
      yield* p.reply(late.id, { done: true, text: "Checked.", quote: "£761" });
      yield* p.writeHtml(figures("761", "90"));
      expect(yield* p.checkRelocated()).toEqual([]);
    },
  );

  pageTest(
    "moves a formatted-label quote to its section, leaves decision-hidden threads untouched, and names moved sections in about",
    function* () {
      const labels =
        '<div id="labels"><small>MARK</small><strong><em>one</em></strong>' +
        " <small>MARK</small><strong><em>two</em></strong></div>";
      const original = PAGE.replace("<h2>Plan</h2>", `<h2>Plan</h2>${labels}`);
      const p = yield* makeTestPage({ html: original });
      const root = yield* p.user({
        kind: "comment",
        revision: 1,
        anchor: {
          element: "labels",
          quote: "MARK",
          prefix: "Plan",
          suffix: "one MARK two",
        },
        text: "Rename this one.",
      });
      yield* p.writeHtml(original.replaceAll("MARK", "TERM"));
      expect((yield* p.activate()).created).toBe(true);
      expect(
        buildThreads(yield* p.readLog(), { within: new Map() }).get(root.id)?.anchor,
      ).toEqual({
        element: "labels",
      });

      const pSug = yield* makeTestPage({ html: SUGGESTED });
      const [sugRoot] = yield* pSug.comment("Why daily?", {
        quote: "every feeder each morning",
      });
      expect(sugRoot.anchor?.element).toBe("refill-rule");
      const accepted = yield* pSug.decide("accept");
      yield* pSug.writeHtml(
        SUGGESTED.replace("<h2>Plan</h2>", "<h2>Plan</h2><p>Feeders run dry.</p>"),
      );
      expect((yield* pSug.activate()).created).toBe(true);
      yield* pSug.user({ kind: "undo", undoes: accepted.id });
      const sugEvents = yield* pSug.readLog();
      expect(movedThreads(sugEvents)).toEqual([]);
      expect(
        buildThreads(sugEvents, { within: new Map() }).get(sugRoot.id)?.anchor,
      ).toEqual(sugRoot.anchor);

      const pAbout = yield* makeTestPage();
      const aboutRoot = yield* pAbout.user({
        kind: "comment",
        revision: 1,
        anchor: { element: "flag-first", quote: "Ship dark." },
        text: "Why dark?",
      });
      yield* pAbout.writeHtml(PAGE.replace("Ship dark.", "Ship lit."));
      expect((yield* pAbout.activate()).created).toBe(true);
      expect((yield* pAbout.threadState(aboutRoot.id)).thread.about?.["name"]).toBe(
        "Flag first",
      );
    },
  );

  pageTest(
    "names threads a prior save already moved, once per thread at its newest placement, and omits withdrawn reactions",
    function* () {
      const original = PAGE.replace(
        "<h2>Plan</h2>",
        '<h2>Plan</h2><p id="wording">Alpha and Gamma</p>',
      );
      const p = yield* makeTestPage({ html: original });
      const [r0] = yield* p.comment("Alpha", { quote: "Alpha" });
      const [r1] = yield* p.comment("Gamma", { quote: "Gamma" });

      yield* p.writeHtml(original.replace("Alpha and Gamma", "Beta and Delta"));
      expect((yield* p.activate()).created).toBe(true);
      expect(yield* p.checkRelocated()).toEqual([
        { thread: r0.id, element: "wording" },
        { thread: r1.id, element: "wording" },
      ]);

      const [, movedFindings] = yield* p.reply(r0.id, {
        quote: "Beta",
        text: "Revised this.",
      });
      expect(movedFindings.map((f) => [f.code, f.values])).toEqual([
        ["relocated-anchor", { thread: r1.id, element: "wording" }],
      ]);
      expect((yield* p.reply(r0.id, { text: "And checked it." }))[1]).toEqual([]);
      expect(yield* p.checkRelocated()).toEqual([
        { thread: r1.id, element: "wording" },
      ]);

      yield* p.writeHtml(original.replace("Alpha and Gamma", "Beta and Epsilon"));
      expect((yield* p.activate()).created).toBe(true);
      yield* p.writeHtml(original.replace('<p id="wording">Alpha and Gamma</p>', ""));
      expect((yield* p.activate()).created).toBe(true);
      expect(
        (yield* p.reply(r0.id, { text: "Removed the wording." }))[1].map(
          (f) => f.values,
        ),
      ).toEqual([
        { thread: r0.id, element: null },
        { thread: r1.id, element: null },
      ]);

      const pRxn = yield* makeTestPage({ html: original });
      const rxn = yield* pRxn.user({
        kind: "comment",
        revision: 1,
        emoji: "✂️",
        anchor: { element: "wording" },
      });
      yield* pRxn.writeHtml(
        original.replace('<p id="wording">Alpha and Gamma</p>', ""),
      );
      expect((yield* pRxn.activate()).created).toBe(true);
      expect(movedThreads(yield* pRxn.readLog()).map((m) => m.thread)).toEqual([
        rxn.id,
      ]);
      yield* pRxn.user({ kind: "undo", undoes: rxn.id });
      expect(yield* pRxn.checkRelocated()).toEqual([]);
    },
  );

  pageTest(
    "moves a thread onto words outside every element id and enforces rewritten-anchor placement",
    function* () {
      const outsideHtml = PAGE.replace(
        "<main>",
        '<main><h1 id="plan-head">Plan</h1><p>Ships on Friday.</p>',
      );
      const pOut = yield* makeTestPage({ html: outsideHtml });
      const [outRoot] = yield* pOut.comment("When?", { element: "plan-head" });
      yield* pOut.writeHtml(outsideHtml.replace("Friday", "Monday"));
      expect(
        (yield* pOut.reply(outRoot.id, {
          quote: "Ships on Monday.",
          text: "Monday.",
        }))[1],
      ).toEqual([]);
      const outThread = buildThreads(yield* pOut.readLog(), { within: new Map() }).get(
        outRoot.id,
      );
      expect([outThread?.anchor?.element, outThread?.anchor?.quote]).toEqual([
        null,
        "Ships on Monday.",
      ]);

      const original = PAGE.replace(
        "<h2>Plan</h2>",
        '<h2>Plan</h2><p id="wording">Alpha and Gamma</p>',
      );
      const p = yield* makeTestPage({ html: original });
      const [r0] = yield* p.comment("Alpha", { quote: "Alpha" });
      const r1 = yield* p.user({
        kind: "comment",
        revision: 1,
        anchor: { element: "wording", quote: "Gamma", prefix: "and" },
        text: "Gamma?",
      });

      yield* p.writeHtml(original.replace("Alpha and Gamma", "Beta and Gamma"));
      expect((yield* p.activate()).created).toBe(true);

      const before = yield* p.readLog();
      const refused0 = yield* Effect.flip(p.reply(r0.id, { text: "Renamed it." }));
      expect(
        failureFindings(refused0).map((f) => [f.code, f.severity, f.values]),
      ).toEqual([["rewritten-anchor", "error", { thread: r0.id, element: "wording" }]]);
      expect(yield* p.readLog()).toEqual(before);

      expect((yield* p.reply(r0.id, { progress: true, text: "Checking." }))[1]).toEqual(
        [],
      );
      expect((yield* p.reply(r0.id, { emoji: "👍" }))[0].emoji).toBe("👍");

      expect((yield* p.reply(r0.id, { element: "wording", text: "Here." }))[1]).toEqual(
        [],
      );
      expect((yield* p.reply(r0.id, { text: "And checked it." }))[1]).toEqual([]);

      yield* p.writeHtml(original.replace("Alpha and Gamma", "Beta and Delta"));
      const refused1 = yield* Effect.flip(
        p.reply(r1.id, { text: "Renamed it.", done: true }),
      );
      expect(failureFindings(refused1).map((f) => [f.code, f.values])).toEqual([
        ["rewritten-anchor", { thread: r1.id, element: "wording" }],
      ]);

      const [, placed1] = yield* p.reply(r1.id, {
        quote: "Delta",
        text: "Done.",
        done: true,
      });
      expect(placed1).toEqual([]);
      const threads = buildThreads(yield* p.readLog(), { within: new Map() });
      expect(threads.get(r1.id)?.anchor?.quote).toBe("Delta");
      expect(threads.get(r0.id)?.anchor).toEqual({ element: "wording" });

      // Words that stand more than once are placed where the thread stood only if it
      // holds them once.
      const beside = '<p id="first">Delta Zeta</p><p id="second">Delta Zeta</p></main>';
      const moved = original.replace("Alpha and Gamma", "Beta and Delta");
      yield* p.writeHtml(moved.replace("</main>", beside));
      const stood = yield* p.reply(r1.id, { quote: "Delta", text: "Still here." });
      expect(stood[0].anchor).toMatchObject({ element: "wording", quote: "Delta" });
      const log = yield* p.readLog();
      const elsewhere = yield* Effect.flip(
        p.reply(r1.id, { quote: "Zeta", text: "Moved." }),
      );
      expect(String(elsewhere)).toContain("2 times on the page, in #first, #second");
      expect(yield* p.readLog()).toEqual(log);

      yield* p.writeHtml(original);
      yield* p.reply(r0.id, { quote: "Alpha", text: "Restored it." });
      expect(
        buildThreads(yield* p.readLog(), { within: new Map() }).get(r0.id)?.anchor
          ?.quote,
      ).toBe("Alpha");
    },
  );

  pageTest(
    "preserves/detaches reopened threads on restatement, reads invalidated draft bodies, and skips fallbacks on refused stamps",
    function* () {
      const restateReopened = (html: string, expectedAnchor: ServedAnchor | null) =>
        Effect.gen(function* () {
          const p = yield* makeTestPage({ html });
          const [r] = yield* p.comment("Discuss this.", { quote: "Alpha" });
          const anchored = html.replace(
            '<lf-suggestion id="sug-refill">',
            `<lf-suggestion id="sug-refill" resolves="${r.id}">`,
          );
          yield* p.writeHtml(anchored);
          yield* p.stamp("Proposal");
          yield* p.decide("accept");
          expect(
            buildThreads(yield* p.readLog(), { within: new Map() }).get(r.id)?.resolved,
          ).not.toBeNull();
          const before = yield* p.readLog();
          yield* p.writeHtml(
            anchored
              .replace("Alpha", "Beta")
              .replace(
                '<lf-suggestion id="sug-refill"',
                '<lf-suggestion invalidated id="sug-refill"',
              )
              .replace(
                "Refill when the camera shows it half-empty.",
                "Refill every afternoon.",
              ),
          );
          yield* p.stamp("Revised the proposal");
          const ev = yield* p.readLog();
          expect(latestRevision(ev)).toBe(3);
          expect(ev.slice(0, before.length)).toEqual(before);
          const t = buildThreads(ev, { within: new Map() }).get(r.id);
          expect([t?.resolved, t?.anchor]).toEqual([null, expectedAnchor]);
          expect(ev.at(-1)?.moved).toBeTruthy();
          expect(ev.at(-1)?.revision).toBe(3);
        });

      yield* restateReopened(
        SUGGESTED.replace("<h2>Plan</h2>", '<h2>Plan</h2><p id="wording">Alpha</p>'),
        { element: "wording" },
      );
      yield* restateReopened(SUGGESTED.replace("</main>", "<p>Alpha</p></main>"), null);

      const p3 = yield* makeTestPage({ html: DRAFTED });
      yield* p3.tellAgent(yield* p3.editDraft("Alpha"));
      const [r3] = yield* p3.comment("Discuss this.", {
        element: "note",
        quote: "Alpha",
      });
      yield* p3.writeHtml(
        DRAFTED.replace(
          '<lf-draft id="note">',
          '<lf-draft id="note" invalidated>',
        ).replace("Adds --dry-run to every mutating command.", "Beta"),
      );
      yield* p3.stamp("Invalidated the draft");
      const read3 = yield* p3.threadState(r3.id);
      expect(read3.thread.anchor).toEqual({ element: "note" });
      expect(
        (read3.content[0]?.["anchor"] as { readonly quote?: string } | undefined)
          ?.quote,
      ).toBe("Alpha");

      const p4Html = PAGE.replace(
        "<h2>Plan</h2>",
        '<h2>Plan</h2><p id="wording">Alpha</p>',
      );
      const p4 = yield* makeTestPage({ html: p4Html });
      const [r4] = yield* p4.comment("Keep this", { quote: "Alpha" });
      const before4 = yield* p4.readLog();
      yield* p4.writeHtml(
        p4Html
          .replace("Alpha", "Beta")
          .replace("</section>", "<lf-unknown></lf-unknown></section>"),
      );
      expect(failureText(yield* Effect.flip(p4.stamp("Revised")))).toContain(
        "refusing to publish",
      );
      expect(latestRevision(yield* p4.readLog())).toBe(1);
      expect(yield* p4.readLog()).toEqual(before4);

      yield* p4.writeHtml(p4Html.replace("Alpha", "Beta"));
      yield* p4.stamp("Revised");
      const ev4 = yield* p4.readLog();
      expect([ev4.at(-1)?.kind, ev4.at(-1)?.revision]).toEqual(["version", 2]);
      expect(Object.keys(ev4.at(-1)?.moved ?? {})).toEqual([r4.id]);
    },
  );

  pageTest(
    "refuses replies/edits on withdrawn reactions, refuses retargeting held anchors, and allows detach after activation already detached",
    function* () {
      const pRxn = yield* makeTestPage({ html: FLOW_PAGE });
      const rxn = yield* pRxn.user({
        kind: "comment",
        revision: 1,
        emoji: "✂️",
        anchor: { element: "flow" },
      });
      yield* pRxn.user({ kind: "undo", undoes: rxn.id });

      expect(
        failureFindings(
          yield* Effect.flip(pRxn.reply(rxn.id, { detach: true, text: "No subject." })),
        )[0]?.code,
      ).toBe("withdrawn-parent");
      expect(
        failureFindings(
          yield* Effect.flip(pRxn.reply(rxn.id, { element: "plan", text: "Move." })),
        )[0]?.code,
      ).toBe("withdrawn-parent");
      expect(
        failureFindings(yield* Effect.flip(pRxn.retitle(rxn.id, "Shorter flow")))[0]
          ?.code,
      ).toBe("missing-thread");

      const pHeld = yield* makeTestPage({
        html: PAGE.replace(
          "</section>",
          '<lf-test-tasks id="work"><lf-test-task id="held-goal" status="active" talk>' +
            "<strong>Held goal</strong></lf-test-task></lf-test-tasks></section>",
        ),
      });
      const heldRoot = yield* pHeld.user({
        kind: "comment",
        revision: 1,
        text: "Pause here.",
        anchor: { element: "held-goal" },
        holds: "held-goal",
      });
      const heldRef = pHeld.responseRef(heldRoot.id);
      for (const opts of [
        { done: true, element: "backfill-first", text: "Move this hold." },
        { done: true, detach: true, text: "Detach this hold." },
      ]) {
        expect(
          failureFindings(yield* Effect.flip(pHeld.answer(heldRef, opts)))[0]?.code,
        ).toBe("held-anchor");
      }

      const origHtml = PAGE.replace(
        "<h2>Plan</h2>",
        '<h2>Plan</h2><p id="wording">Alpha</p>',
      );
      const pDet = yield* makeTestPage({ html: origHtml });
      const [placed] = yield* pDet.comment("Placed here", { quote: "Alpha" });
      const userRoot = yield* pDet.user({
        kind: "comment",
        revision: 1,
        text: "Drop this?",
        anchor: placed.anchor,
      });
      yield* pDet.writeHtml(origHtml.replace('<p id="wording">Alpha</p>', ""));
      yield* pDet.activate();
      expect(
        buildThreads(yield* pDet.readLog(), { within: new Map() }).get(userRoot.id)
          ?.anchor,
      ).toBeNull();
      yield* pDet.answer(pDet.responseRef(userRoot.id), {
        done: true,
        detach: true,
        text: "Removed this.",
      });
      expect(
        buildThreads(yield* pDet.readLog(), { within: new Map() }).get(userRoot.id)
          ?.anchor,
      ).toBeNull();
    },
  );
});

describe("agents/thread: edits, decisions, restatements, and undo in passage reading", () => {
  it.each([false, true])(
    "reads an edited draft as the user's words without fencing (formatted=%s)",
    (formatted) =>
      runPage(
        Effect.gen(function* () {
          const p = yield* makeTestPage({ html: DRAFTED });
          yield* p.editDraft(
            formatted
              ? "*Adds* `--dry-run` to **purge**\nand rebuild only."
              : "Adds --dry-run to purge\nand rebuild only.",
          );
          const [res, resNotes] = yield* p.comment("x", {
            quote: "purge and rebuild only",
          });
          expect([unplacedCount(resNotes), res.anchor?.element]).toEqual([
            null,
            "note",
          ]);
          expect(yield* p.unplaced("Plan Adds --dry-run to purge")).toBeNull();
        }),
      ),
  );

  pageTest(
    "notes words an edit replaced, carries unhonored edits across republish, and keeps historical unknown actions intact",
    function* () {
      const p = yield* makeTestPage({ html: DRAFTED });
      yield* p.editDraft("Adds --dry-run to purge and rebuild only.");
      expect(yield* p.unplaced("every mutating command")).toBe(0);
      expect(yield* p.unplaced("Plan Adds --dry-run to every")).toBe(0);

      yield* p.writeHtml(
        DRAFTED.replace("<title>t</title>", "<title>t · revised</title>"),
      );
      yield* p.stamp("changes elsewhere");
      expect(yield* p.unplaced("purge and rebuild only")).toBeNull();
      expect(yield* p.unplaced("every mutating command")).toBe(0);

      const pHist = yield* makeTestPage({ html: DRAFTED });
      const historical = {
        id: "unspoken",
        ts: "2026-06-01T12:00:00+00:00",
        attention: true,
        kind: "action",
        author: "user",
        revision: 1,
        widget: "note",
        verb: "scribble",
        meaning: { scope: "page", unit: "note", depends: ["note"] },
        detail: { text: "Words no layer speaks." },
      };
      const fs = yield* FileSystem.FileSystem;
      yield* fs.writeFileString(
        `${pHist.pageDir}/events.jsonl`,
        `${JSON.stringify(historical)}\n`,
        { flag: "a" },
      );
      yield* pHist.writeHtml(
        DRAFTED.replace("<title>t</title>", "<title>t · revised</title>"),
      );
      expect(yield* pHist.unplaced("every mutating command")).toBeNull();
      expect(latestRevision(yield* pHist.readLog())).toBe(2);
      expect(yield* pHist.unplaced("Words no layer speaks")).toBe(0);
      expect(
        (yield* pHist.readLog()).find((e) => e.id === historical.id),
      ).toMatchObject(historical);
    },
  );

  pageTest(
    "retracts an edit on invalidated draft via stamp, read activation, or reply activation",
    function* () {
      const pStamp = yield* makeTestPage({ html: DRAFTED });
      yield* pStamp.tellAgent(
        yield* pStamp.editDraft("Adds --dry-run to purge and rebuild only."),
      );
      yield* pStamp.writeHtml(RESTATED);
      yield* pStamp.stamp("took the pen back");
      expect(yield* pStamp.unplaced("the rest apply live")).toBeNull();
      expect(yield* pStamp.unplaced("purge and rebuild only")).toBe(0);
      yield* pStamp.editDraft("Fine, but default the flag on.", "note", 2);
      expect(yield* pStamp.unplaced("default the flag on")).toBeNull();

      for (const publisher of ["read", "reply"] as const) {
        const p = yield* makeTestPage({ html: DRAFTED });
        yield* p.tellAgent(
          yield* p.editDraft("Adds --dry-run to purge and rebuild only."),
        );
        const asked = yield* p.user({
          kind: "comment",
          revision: 1,
          text: "Typo in my edit?",
          anchor: { element: "note" },
        });
        yield* p.writeHtml(RESTATED);
        if (publisher === "read") {
          yield* p.activate();
        } else {
          yield* p.answer(p.responseRef(asked.id), {
            done: true,
            text: "Rewrote the draft.",
          });
        }
        expect(latestRevision(yield* p.readLog())).toBe(2);
        expect(yield* p.unplaced("purge and rebuild only")).toBe(0);
        expect(yield* p.unplaced("the rest apply live")).toBeNull();
      }
    },
  );

  pageTest(
    "tracks suggestion decisions, retired/emptied elements, disambiguation, restatement, and undo",
    function* () {
      const p = yield* makeTestPage({ html: SUGGESTED });
      yield* p.decide("accept");
      expect(yield* p.unplaced("Refill every feeder each morning.")).toBe(0);
      expect(yield* p.unplaced("camera shows it half-empty")).toBeNull();
      const retiredErr = yield* Effect.flip(p.comment("x", { element: "refill-rule" }));
      expect(failureText(retiredErr)).toContain("chose to accept");
      expect(failureText(retiredErr)).toContain("sug-refill");
      yield* p.comment("x", { element: "sug-refill" });

      // Direct re-decision over accept flips which slot is retired.
      yield* p.decide("reject");
      expect(yield* p.unplaced("camera shows it half-empty")).toBe(0);
      expect(yield* p.unplaced("Refill every feeder each morning.")).toBeNull();

      // Withdrawing an accept via undo hands the retired slot back.
      const pUndo = yield* makeTestPage({ html: SUGGESTED });
      const accepted = yield* pUndo.decide("accept");
      expect(yield* pUndo.unplaced("Refill every feeder each morning.")).toBe(0);
      yield* pUndo.user({ kind: "undo", undoes: accepted.id });
      expect(yield* pUndo.unplaced("Refill every feeder each morning.")).toBeNull();

      // Restatement hands a retired slot back.
      const pRestate = yield* makeTestPage({ html: SUGGESTED });
      yield* pRestate.decide("accept");
      yield* pRestate.writeHtml(
        SUGGESTED.replace(
          "Refill when the camera shows it half-empty.",
          "Refill when the camera shows it two-thirds empty.",
        ).replace(
          '<lf-suggestion id="sug-refill">',
          '<lf-suggestion id="sug-refill" invalidated>',
        ),
      );
      yield* pRestate.stamp("revised the proposal");
      expect(yield* pRestate.unplaced("Refill every feeder each morning.")).toBeNull();

      // Accepting a deletion or rejecting an insertion empties the wrapper.
      const pLone = yield* makeTestPage({
        html: beforeChoice(
          PAGE,
          '<lf-suggestion id="sug-drop"><lf-old><p>The manual sightings log.</p></lf-old></lf-suggestion>' +
            '<lf-suggestion id="sug-add"><lf-new><p>Switch the north feeder to thistle.</p></lf-new></lf-suggestion>',
        ),
      });
      for (const wid of ["sug-drop", "sug-add"])
        yield* pLone.comment("x", { element: wid });
      yield* pLone.decide("accept", "sug-drop");
      yield* pLone.decide("reject", "sug-add");
      for (const [wid, verb] of [
        ["sug-drop", "accept"],
        ["sug-add", "reject"],
      ] as const) {
        const goneErr = yield* Effect.flip(pLone.comment("x", { element: wid }));
        expect(failureText(goneErr)).toContain("settled to nothing");
        expect(failureText(goneErr)).toContain(`chose to ${verb}`);
      }

      // Decision disambiguates a duplicate quote across the page.
      const pDup = yield* makeTestPage({
        html: SUGGESTED.replace(
          "<h2>Plan</h2>",
          "<h2>Plan</h2>\n  <p>Refill every feeder each morning.</p>",
        ),
      });
      const twice = pDup.unplaced("Refill every feeder each morning.");
      expect(String(yield* twice.pipe(Effect.flip))).toContain("2 times on the page");
      yield* pDup.decide("accept");
      const [placed, placedNotes] = yield* pDup.comment("x", {
        quote: "Refill every feeder each morning.",
      });
      expect([unplacedCount(placedNotes), placed.anchor?.element]).toEqual([
        null,
        "plan",
      ]);
    },
  );
});

describe("agents/thread: thread questions, state projection, and message HTML gates", () => {
  pageTest(
    "asks each open thread's widget question until it is answered or its thread closes, and keeps the answer in state",
    function* () {
      const p = yield* makeTestPage();
      const ask = (id: string) =>
        p.comment(
          `Choose ${id}\n\n<lf-group id="${id}-decision" label="Choose ${id}">\n` +
            `<h3 id="${id}-h">Choose ${id}</h3><lf-options id="${id}">` +
            `<lf-option id="${id}-1" label="${id}">${id}</lf-option></lf-options></lf-group>`,
        );
      const [a] = yield* ask("a");
      const [b] = yield* ask("b");
      const onB = ["widget:b", "question", b.id];
      expect(asked(yield* p.state())).toEqual([["widget:a", "question", a.id], onB]);

      const detail = { value: ["a-1"] };
      yield* p.user({
        kind: "action",
        revision: 1,
        widget: "a",
        verb: "choose",
        detail,
      });
      const answered = yield* p.state();
      expect(asked(answered)).toEqual([onB]);
      expect(answered.state).toMatchObject([
        { widget: "a", verb: "choose", detail, thread: a.id },
      ]);

      yield* p.resolve(b.id);
      expect(asked(yield* p.state())).toEqual([]);
    },
  );

  pageTest(
    "shares native message HTML admission and ID ownership across comments, replies, answers, and page checks",
    function* () {
      const p = yield* makeTestPage();
      const table =
        '<table id="run-results"><caption>Deploy checks</caption>' +
        '<tr><th scope="col">Check</th><th scope="col">Result</th></tr>' +
        "<tr><td>Smoke test</td><td>Passed</td></tr></table>";
      const [root] = yield* p.comment(`Results:\n\n${table}`);
      const log =
        '<details id="deploy-log"><summary>Deploy log</summary><pre>Ready\nDone</pre></details>';
      yield* p.reply(root.id, { text: `Log:\n\n${log}` });
      const userMsg = yield* p.user({
        kind: "reply",
        parent: root.id,
        revision: 1,
        text: "And now?",
      });
      yield* p.answer(p.responseRef(userMsg.id), {
        done: true,
        text: 'Ready.\n\n<p id="deploy-status">All checks passed.</p>',
      });

      expect(
        (yield* p.readLog())
          .filter((e) => loggedFragment(e) !== null)
          .map((e) => e.text),
      ).toEqual([
        `Results:\n\n${table}`,
        `Log:\n\n${log}`,
        'Ready.\n\n<p id="deploy-status">All checks passed.</p>',
      ]);

      for (const identifier of ["run-results", "deploy-log", "deploy-status", "plan"]) {
        expect(
          failureText(
            yield* Effect.flip(
              p.comment(`Again:\n\n<p id="${identifier}">Duplicate</p>`),
            ),
          ),
        ).toContain("already taken");
      }

      yield* p.writeHtml(
        PAGE.replace("</main>", '<p id="run-results">New result</p></main>'),
      );
      const checked = yield* checkSource(p.pageDir, yield* p.readLog()).pipe(p.provide);
      expect(checked.errors).toContainEqual(
        expect.objectContaining({
          code: "ids-taken-by-messages",
          values: { ids: ["run-results"] },
        }),
      );
    },
  );

  it.each([false, true])(
    "refuses stylesheets and document declarations in message HTML (native=%s)",
    (native) =>
      runPage(
        Effect.gen(function* () {
          const p = yield* makeTestPage();
          const widget = native
            ? '<pre id="native-log">Ready</pre>'
            : '<lf-group id="d1-decision" label="Choose one">\n<h3 id="d1-decision-h">Choose one</h3><lf-options id="d1">' +
              '<lf-option id="d1-a">A</lf-option></lf-options></lf-group>';

          expect(
            failureText(
              yield* Effect.flip(
                p.comment(
                  `look:\n\n<style>main h1 { color: red }</style>\n\n${widget}`,
                ),
              ),
            ),
          ).toContain("<style>");
          expect(
            failureText(
              yield* Effect.flip(
                p.comment(
                  `look:\n\n<link rel="stylesheet" href="/theme.css">\n\n${widget}`,
                ),
              ),
            ),
          ).toContain("stylesheet");

          for (const declaration of [
            '<base href="https://outside.example/">',
            '<meta http-equiv="refresh" content="0;url=https://outside.example/">',
            '<script type="importmap">{"imports": {}}</script>',
          ]) {
            expect(
              failureFindings(
                yield* Effect.flip(p.comment(`look:\n\n${declaration}\n\n${widget}`)),
              ).some((f) => f.code === "document-declaration"),
              declaration,
            ).toBe(true);
          }

          yield* p.comment(`look:\n\n${widget}`);
        }),
      ),
  );
});
