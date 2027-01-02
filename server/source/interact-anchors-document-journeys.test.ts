/**
 * Anchor, thread-projection, bound-file quote, reload-digest, board-order,
 * data-source reuse, aim advice, revision-bundle read cost,
 * and plain-text script body journey tests.
 */
import { Effect, FileSystem, Layer, Result } from "effect";
import { describe, expect, it } from "vitest";
import { TEST_PAGE, TEST_PAGE_GROUP, appendRawRecord } from "../records/test-helpers";
import { Thread } from "../agents/thread";
import { cmdPageState, type WholePageState } from "../commands/page-state";
import { cmdInit } from "../pages/vendoring";
import { activateSource } from "../records/activation";
import {
  admitEvent,
  createMemoryPageView,
  eventRecordError,
} from "../records/admission";
import { makeServingTestLayer } from "../records/contract-test-helpers";
import { type EventRecord, toEventRecord } from "../records/events";
import { cmdDataClear, cmdDataSet } from "../records/page-data";
import { buildThreads, sampleEvents } from "../records/threads";
import { readData, sourceFilePath } from "../source/data";
import { bindFile } from "../source/file-bindings";
import { parseSourceDocument } from "../source/html";
import { enclosingIds, messageMarkup } from "../source/passages";
import {
  RevisionCache,
  listRevisions,
  loadRevision,
  revisionEvents,
} from "../source/revisions";
import { REVISIONS_DIR } from "../storage/files";
import * as J from "./journey-test-helpers";

const FLOW_PAGE = TEST_PAGE.replace(
  "</section>",
  '  <lf-diagram id="flow"><pre>\ngraph LR\n  A --> B\n  </pre></lf-diagram>\n</section>',
);
const SUG =
  '<lf-suggestion id="sug-refill"><lf-old><p id="refill-rule">Refill every feeder each morning.</p></lf-old><lf-new><p id="refill-camera">Refill when the camera shows it half-empty.</p></lf-new></lf-suggestion>\n';
const beforeChoice = (m: string) =>
  TEST_PAGE.replace(
    '<lf-group id="plan-choice-decision"',
    `${m}<lf-group id="plan-choice-decision"`,
  );
const SUGGESTED = beforeChoice(SUG);
const NOW = "2026-09-19T12:00:00+00:00";

const movedOf = (evs: ReadonlyArray<EventRecord>) =>
  evs.flatMap((e) =>
    e.moved ? Object.entries(e.moved).map(([t, a]) => ({ t, a, rev: e.revision })) : [],
  );

const stateOf = (p: string, includeFinished = false) =>
  Effect.map(
    cmdPageState(p, undefined, { includeFinished }),
    (s) => s as WholePageState,
  );

const card = (k: string) =>
  `<lf-card id="${k}" label="${k.toUpperCase()}"><strong>${k.toUpperCase()}</strong></lf-card>`;
const boardHtml = (todo: string, done = "") =>
  J.inMain(
    `<lf-board id="b1"><lf-column id="c-todo" label="Todo">${[...todo].map(card).join("")}</lf-column><lf-column id="c-done" label="Done">${[...done].map(card).join("")}</lf-column></lf-board>`,
  );

const todoOrder = (p: string) =>
  Effect.map(stateOf(p), (s) => {
    const el = s.elements.find((e) => e.id === "b1" && e.thread === null);
    return el?.order?.["move"]?.["c-todo"] ?? [];
  });

type CmtOpts = { element?: string; part?: string; quote?: string; title?: string };
const cmt = (c: J.JourneyPageCtx, text: string, opts: CmtOpts = {}) =>
  Thread.pipe(
    Effect.flatMap((t) => t.cmdComment(c.pageDir, text, { title: "T", ...opts })),
  );

const commentAnchor = (event: EventRecord | undefined) =>
  event?.kind === "comment" ? event.anchor : undefined;

const okCheck = (c: J.JourneyPageCtx, h?: string) =>
  Effect.map(h !== undefined ? c.chk(h) : c.check(), (r) => expect(r.status).toBe(0));

const expectRefusedReply = (
  c: J.JourneyPageCtx,
  r: { exitCode: number; stdout: string; stderr: string },
  ...needles: string[]
) =>
  Effect.gen(function* () {
    const out = `${r.stdout}${r.stderr}`;
    expect(r.exitCode).not.toBe(0);
    for (const n of needles) expect(out).toContain(n);
    expect(yield* c.latestRev()).toBe(1);
    expect((yield* c.events()).every((e) => e.kind !== "reply")).toBe(true);
  });

const threadRow = (id: string, anchor: unknown, unread: string[]) => ({
  id,
  anchor,
  title: "T",
  resolved: null,
  unread,
  leading: null,
});

const MOVE_V1 = FLOW_PAGE.replace(
  '<lf-diagram id="flow">',
  '<p id="old-wording">The retry starts here.</p><lf-diagram id="flow">',
);
const MOVE_V2 = MOVE_V1.replace('<p id="old-wording">The retry starts here.</p>', "");
const diagReply = (id: string) =>
  `No.\n\n<lf-diagram id="${id}">\n<pre>graph LR\n  A --> B</pre></lf-diagram>`;
const TAKEN_MSG = "ids already taken by the page or an earlier message";

const declOtherData = (c: J.JourneyPageCtx, type: string) =>
  c.patchReg((r) => ({
    $data: {
      contracts: { "other-rows": { description: "Other.", schema: { type } } },
    },
    "lf-other-data": {
      ...r["lf-test-data"],
      description: "Other.",
      inputs: { data: { contract: "other-rows", source: "source" } },
    },
  }));

describe("Anchor & thread-projection journeys", () => {
  it("admits visual parts matching declared prefixes and relocates when prefixes drop a part", () =>
    J.withJourneyPage("leaf-visual-parts-", (c) =>
      Effect.gen(function* () {
        yield* c.writeHtml(FLOW_PAGE);
        yield* c.stamp("first");
        const root = yield* cmt(c, "and?", { element: "flow", part: "node:B" });
        expect(root.kind === "comment" && root.anchor).toEqual({
          element: "flow",
          part: "node:B",
        });
        const err = yield* cmt(c, "x", { element: "flow", part: "edge:B" }).pipe(
          Effect.flip,
        );
        expect(err.message).toContain("ids starting with 'node:'");

        const reg = yield* J.candidateReg(c.pageDir);
        const view = createMemoryPageView({
          document: parseSourceDocument(FLOW_PAGE),
          registry: reg,
        });
        const tryP = (part: string) => {
          const ev = {
            kind: "comment",
            author: "user",
            revision: 1,
            text: "x",
            anchor: { element: "flow", part },
          };
          return admitEvent(view, [], ev, { now: NOW });
        };
        const ref = tryP("edge:B");
        expect(Result.isFailure(ref)).toBe(true);
        if (Result.isFailure(ref)) {
          expect(ref.failure.findings?.[0]?.code).toBe("undeclared-part");
          expect(ref.failure.findings?.[0]?.values["prefixes"]).toEqual(["node:"]);
        }
        for (const bad of ["node:", "node:a b"])
          expect(Result.isFailure(tryP(bad)), bad).toBe(true);

        yield* c.patchReg((r) => {
          r["lf-diagram"].visual = { prefixes: ["edge:"] };
          return { "lf-diagram": r["lf-diagram"] };
        });
        const res = yield* c.check();
        const reloc = J.found(res.findings, "relocated-anchor", null, {
          thread: root.id,
          element: "flow",
        });
        expect(res.status).toBe(0);
        expect(reloc.length).toBeGreaterThan(0);
        yield* c.stamp("Changed parts");
        expect(
          buildThreads(yield* c.events(), { within: new Map() }).get(root.id)?.anchor,
        ).toEqual({ element: "flow" });
      }),
    ));

  it("lets an agent reply move a thread to a visual part while refusing unknown targets", () =>
    J.withJourneyPage("leaf-move-visual-", (c) =>
      Effect.gen(function* () {
        yield* c.writeHtml(MOVE_V1);
        yield* c.stamp("first");
        const root = yield* cmt(c, "Move?", { quote: "The retry starts here." });
        yield* c.writeHtml(MOVE_V2);
        const bad = yield* c.reply(root.id, "No.", "--element", "flowe");
        yield* expectRefusedReply(c, bad, "no element id 'flowe'");

        const mv = yield* c.replyJson(
          root.id,
          "Moved.",
          "--element",
          "flow",
          "--part",
          "node:A",
        );
        const cur = { element: "flow", part: "node:A" };
        expect([mv.revision, mv.anchor]).toEqual([2, cur]);
        const origAnchor = commentAnchor(
          (yield* c.events()).find((e) => e.id === root.id),
        );
        expect(origAnchor?.element).toBe("old-wording");
        expect(origAnchor?.quote).toBe("The retry starts here.");
        expect((yield* stateOf(c.pageDir)).threads).toEqual([
          threadRow(root.id, cur, [root.id, mv.id]),
        ]);
        yield* okCheck(c);
      }),
    ));

  it(
    "lets an agent reply detach and reattach a thread while refusing colliding ids",
    { tags: ["integration"] },
    () =>
      J.withJourneyPage("leaf-detach-", (c) =>
        Effect.gen(function* () {
          yield* c.writeHtml(MOVE_V1);
          yield* c.stamp("first");
          const root = yield* cmt(c, "Why?", { quote: "The retry starts here." });
          yield* c.writeHtml(MOVE_V2);
          yield* expectRefusedReply(
            c,
            yield* c.reply(root.id, diagReply("flow"), "--detach"),
            TAKEN_MSG,
            "flow",
          );

          const det = yield* c.replyJson(root.id, "Removed.", "--detach");
          expect([det.revision, det.anchor]).toEqual([2, null]);
          const evs = yield* c.events();
          expect(
            eventRecordError(
              "reply",
              evs.find((e) => e.id === det.id)!,
            ),
          ).toBeNull();
          expect((yield* stateOf(c.pageDir)).threads).toEqual([
            threadRow(root.id, null, [root.id, det.id]),
          ]);
          expect(commentAnchor(evs.find((e) => e.id === root.id))).toEqual(
            commentAnchor(root),
          );
          yield* okCheck(c);
          yield* c.replyOk(root.id, "Reattached.", "--element", "flow");
          expect((yield* stateOf(c.pageDir)).threads[0]?.anchor).toEqual({
            element: "flow",
          });
        }),
      ),
  );

  it(
    "refuses reply markup ids that collide with a prospective revision's new elements",
    { tags: ["integration"] },
    () =>
      J.withJourneyPage("leaf-prospective-", (c) =>
        Effect.gen(function* () {
          yield* c.stamp("first");
          const root = yield* cmt(c, "Move.", { element: "backfill-first" });
          yield* c.writeHtml(
            TEST_PAGE.replace("</section>", '<p id="answer">Revised.</p></section>'),
          );
          const mv = yield* c.reply(
            root.id,
            diagReply("answer"),
            "--element",
            "answer",
          );
          yield* expectRefusedReply(c, mv, TAKEN_MSG, "answer");
          yield* okCheck(c);
        }),
      ),
  );

  it("reparents open threads and reactions when sectioned quotes change", () =>
    J.withJourneyPage("leaf-reparent-", (c) =>
      Effect.gen(function* () {
        const p = c.pageDir;
        const orig = J.inPlan(
          '<table id="labels"><tr><th>Alpha</th><th>Gamma</th><th>Unchanged</th></tr></table>',
        );
        yield* c.writeHtml(orig);
        yield* c.stamp();
        const roots: Record<string, EventRecord> = {};
        for (const q of ["Alpha", "Gamma", "Unchanged"])
          roots[q] = yield* cmt(c, q, { quote: q });
        const closed = yield* cmt(c, "Settled", { quote: "Gamma" });
        yield* c.cmd({ kind: "resolve", author: "user", thread: closed.id });
        yield* c.cmd({
          kind: "reply",
          author: "user",
          parent: roots["Gamma"]!.id,
          text: "Revise too.",
        });
        const rAnchor = commentAnchor(roots["Alpha"]);
        const react = yield* c.cmd({
          kind: "comment",
          author: "user",
          revision: 1,
          anchor: rAnchor,
          emoji: "✂️",
        });
        const beforeAns = (yield* stateOf(p)).activity.answers;
        expect(beforeAns.length).toBeGreaterThan(0);
        const msgs = (yield* c.events()).filter(
          (e) => e.kind === "comment" || e.kind === "reply",
        );

        const rev = orig.replace("Alpha", "Beta").replace("Gamma", "Delta");
        const res = yield* c.chk(rev);
        const want = new Set([roots["Alpha"]!.id, roots["Gamma"]!.id, react.id]);
        const relocs = new Set(
          J.found(res.findings, "relocated-anchor").map((f) => f.values["thread"]),
        );
        expect(res.status).toBe(0);
        expect(relocs).toEqual(want);
        expect(movedOf(yield* c.events())).toEqual([]);

        const st = yield* stateOf(p, true);
        const byId = new Map(st.threads.map((t) => [t.id, t]));
        expect(byId.get(roots["Alpha"]!.id)?.anchor).toEqual({ element: "labels" });
        expect(byId.get(roots["Gamma"]!.id)?.anchor).toEqual({ element: "labels" });
        expect(byId.get(roots["Unchanged"]!.id)?.anchor).toEqual(
          commentAnchor(roots["Unchanged"]),
        );
        expect(byId.get(closed.id)?.anchor).toEqual(commentAnchor(closed));
        expect(st.activity.answers).toEqual(beforeAns);

        const evs = yield* c.events();
        const mvs = movedOf(evs);
        expect(new Set(mvs.map((m) => m.t))).toEqual(want);
        expect(new Set(mvs.map((m) => m.rev))).toEqual(new Set([2]));
        expect(
          evs.filter((e) => e.kind === "activation").some((e) => e.attention),
        ).toBe(false);
        expect(evs.filter((e) => e.kind === "comment" || e.kind === "reply")).toEqual(
          msgs,
        );
        for (const r of Object.values(roots)) {
          expect(commentAnchor(evs.find((e) => e.id === r.id))).toEqual(
            commentAnchor(r),
          );
        }
        yield* stateOf(p);
        expect(yield* c.events()).toEqual(evs);

        const doc = parseSourceDocument(rev);
        const sel = new Set([roots["Alpha"]!.id, roots["Gamma"]!.id]);
        const copied = sampleEvents(doc, evs, sel).map((e, i) =>
          toEventRecord(e, i + 1),
        );
        expect(new Set(copied.flatMap((e) => Object.keys(e.moved ?? {})))).toEqual(sel);
        const childT = buildThreads(copied, { within: enclosingIds(doc) });
        for (const id of sel)
          expect(childT.get(id)?.anchor).toEqual({ element: "labels" });
        expect(buildThreads(evs, { within: new Map() }).get(react.id)?.anchor).toEqual({
          element: "labels",
        });
        yield* c.replyOk(roots["Alpha"]!.id, "Now here.", "--element", "labels");
        const after = buildThreads(yield* c.events(), { within: new Map() });
        expect(after.get(roots["Alpha"]!.id)?.anchor).toEqual({ element: "labels" });
      }),
    ));

  it("stands an unsectioned quote on the block that took its block's place", () =>
    J.withJourneyPage("leaf-unsectioned-", (c) =>
      Effect.gen(function* () {
        const orig = J.inMain("<p>Alpha</p>");
        yield* c.writeHtml(orig);
        yield* c.stamp();
        const root = yield* cmt(c, "Keep.", { quote: "Alpha" });
        expect(root.kind === "comment" && root.anchor?.element).toBeNull();
        yield* okCheck(c, orig.replace("Alpha", "Beta"));
        yield* c.stamp("Revised");
        expect(
          buildThreads(yield* c.events(), { within: new Map() }).get(root.id)?.anchor,
        ).toMatchObject({ element: null, quote: "Beta" });
        const refused = yield* c.reply(root.id, "Updated.");
        expect(refused.exitCode).not.toBe(0);
        expect(`${refused.stdout}${refused.stderr}`).toContain("left it on the words");
        const mv = yield* c.replyJson(root.id, "Updated.", "--quote", "Beta");
        expect(mv.anchor.quote).toBe("Beta");
      }),
    ));

  it("follows a commented sentence through what an edit does to its block", () =>
    J.withJourneyPage("leaf-successor-", (c) =>
      Effect.gen(function* () {
        const lead = "<p>Boats follow the tide.</p>";
        const tail = "<p>Dogs travel free.</p>";
        const said = "<p>The ferry leaves at nine.</p>";
        const next = "Boats run hourly until dusk.";
        const cases: ReadonlyArray<readonly [string, string, string, unknown]> = [
          ["gains an id", said, `<p id="f">${next}</p>`, { element: "f" }],
          ["becomes a list", said, `<ul><li>${next}</li><li>Or not.</li></ul>`, next],
          [
            "both reworded",
            `<p>Fares rose.</p>${said}`,
            `<p>It is free.</p><p>${next}</p>`,
            next,
          ],
          [
            "two paragraphs renamed",
            `<p id="a">Fares rose.</p><p id="b">The ferry leaves at nine.</p>`,
            `<p id="c">It is free.</p><p id="d">${next}</p>`,
            { element: "d" },
          ],
          [
            "a repeated cell",
            "<table><tr><td>Nine</td><td>Nine</td></tr></table>",
            "<table><tr><td>Ten</td><td>Two</td></tr></table>",
            "Two",
          ],
          ["is cut", said, "", null],
          [
            "is cut beside an edit",
            `<p>Fares rose by a pound.</p>${said}`,
            "<p>Fares rose by two pounds.</p>",
            null,
          ],
        ];
        for (const [name, was, is, expected] of cases) {
          yield* c.writeHtml(J.inMain(`${lead}${was}${tail}`));
          yield* c.stamp(`before: ${name}`);
          const repeated = was.includes("Nine");
          const root = yield* c.cmd({
            kind: "comment",
            author: "user",
            revision: yield* c.latestRev(),
            text: name,
            anchor: repeated
              ? { element: null, quote: "Nine", prefix: "tide. Nine", suffix: "Dogs" }
              : { element: null, quote: "The ferry leaves at nine." },
          });
          yield* c.writeHtml(J.inMain(`${lead}${is}${tail}`));
          yield* c.stamp(`after: ${name}`);
          const anchor = buildThreads(yield* c.events(), { within: new Map() }).get(
            root.id,
          )?.anchor;
          if (typeof expected === "string")
            expect(anchor, name).toMatchObject({ element: null, quote: expected });
          else expect(anchor, name).toEqual(expected);
        }
      }),
    ));

  it("does not let undo veto an authored replacement", () =>
    J.withJourneyPage("leaf-undo-replace-", (c) =>
      Effect.gen(function* () {
        yield* c.writeHtml(SUGGESTED);
        yield* c.stamp("first");
        yield* c.act("sug-refill", "decide", { outcome: "accept" });
        const rep = SUGGESTED.replace(
          SUG,
          '<p id="refill-camera">Refill when the camera shows it half-empty.</p>\n',
        );
        yield* okCheck(c, rep);
        const acc = (yield* c.events()).find((e) => e.kind === "action")!;
        yield* appendRawRecord(c.pageDir, {
          kind: "undo",
          author: "user",
          attention: true,
          undoes: acc.id,
        });
        yield* okCheck(c);
        yield* c.stamp("Replaced");
        const base = ["thread", "create", c.pageDir, "--text", "x", "--title", "T"];
        yield* c.ok([...base, "--quote", "camera shows it half-empty"]);
        const gone = yield* c.json([
          ...base,
          "--quote",
          "Refill every feeder each morning",
        ]);
        expect([gone.findings[0]?.code, gone.findings[0]?.values?.found]).toEqual([
          "unplaced-quote",
          0,
        ]);
        expect((yield* c.events()).find((e) => e.id === acc.id)).toEqual(acc);
      }),
    ));

  it(
    "enforces message id-pool, split-pre, and inline-tag rules",
    { tags: ["integration"] },
    () =>
      J.withJourneyPage("leaf-msg-rules-", (c) =>
        Effect.gen(function* () {
          yield* c.stamp("first");
          const q =
            'Pick:\n\n<lf-group id="q1-decision" label="Pick">\n<h3 id="q1-h">Pick</h3>\n<lf-options id="q1"><lf-option id="q1-a" label="A"><strong>A</strong> <span id="thread-label">L</span></lf-option></lf-options>\n</lf-group>';
          yield* cmt(c, q, { quote: "Ship dark" });
          yield* appendRawRecord(c.pageDir, {
            kind: "comment",
            id: "c1",
            author: "user",
            revision: 1,
            attention: true,
            text: "hm",
          });
          const ref = yield* J.responseRef(c.pageDir, "c1");
          for (const id of ["q1", "thread-label"]) {
            const text = `See:\n\n<lf-diagram id="${id}">\n<pre>graph LR\n  A --> B</pre></lf-diagram>`;
            const cl = yield* c.cli(["thread", "reply", "--done", ref, "--text", text]);
            expect(cl.exitCode).not.toBe(0);
            expect(`${cl.stdout}${cl.stderr}`).toContain(id);
          }
          const code = "def a():\n    return 1\n\ndef b():\n    return 2";
          for (const sp of [code, "steps:\n\n- build\n- ship"]) {
            const body = `H:\n\n<lf-code id="split">\n<pre>${sp}</pre>\n</lf-code>`;
            const err = yield* cmt(c, body).pipe(Effect.flip);
            expect(
              err._tag === "RefusedError" &&
                err.findings?.some((f) => f.code === "split-pre"),
            ).toBe(true);
          }
          const validMsgs = [
            `<lf-code id="fenced">\n\n\`\`\`python\n${code}\n\`\`\`\n\n</lf-code>`,
            `<lf-code id="own-line">\n\n<pre>${code}</pre>\n\n</lf-code>`,
          ];
          for (const k of validMsgs) {
            expect(messageMarkup(k)).toContain(code);
            yield* cmt(c, `H:\n\n${k}`);
          }
          const inl = (s: string) =>
            `<lf-code id="snippet">${s}<pre><code class="language-python">print(1)</code></pre></lf-code>`;
          const unc = yield* cmt(c, `H:\n\n${inl("")}`).pipe(Effect.flip);
          expect(
            unc._tag === "RefusedError" && unc.findings?.map((f) => f.code),
          ).toEqual(["unclosed"]);
          yield* cmt(c, `H:\n\n${inl("\n")}`);
        }),
      ),
  );

  it("names each thread whose words a bound file dropped until a reply places or resolves it", () =>
    J.withJourneyPage("leaf-bound-file-drop-", (c) =>
      Effect.gen(function* () {
        const p = c.pageDir;
        const target = `${c.dir}/essay.md`;
        yield* c.fs.writeFileString(
          target,
          "Finished tasks *compact early*, while deep debugging can be cheaper to keep.\n",
        );
        yield* bindFile(p, "essay", target);
        const docTag =
          '<section id="essay"><h2>Essay</h2><lf-text-document id="essay-doc" source="essay" preview="markdown"></lf-text-document></section>';
        yield* c.writeHtml(J.inMain(docTag));
        yield* c.stamp();
        const drawn = (yield* readData(p, yield* J.candidateReg(p))).sources["essay"]!
          .revision;
        const baseA = {
          element: "essay-doc",
          item: "preview",
          source: "essay",
          source_revision: drawn,
          identity: "preview:essay",
        };
        const sel = (quote: string, prefix: string, suffix: string) =>
          c.cmd({
            kind: "comment",
            author: "user",
            revision: 1,
            text: "Right?",
            anchor: { ...baseA, quote, prefix, suffix },
          });
        const cheaper = yield* sel(
          "can be cheaper",
          "while deep debugging",
          "to keep.",
        );
        const early = yield* sel("tasks compact early", "Finished", ", while deep");
        const det = { element: "essay", quote: "no such words", detached: true };
        yield* c.cmd({
          kind: "comment",
          author: "user",
          revision: 1,
          text: "And?",
          anchor: det,
        });
        expect((yield* c.check()).findings).toEqual([]);

        yield* c.fs.writeFileString(
          target,
          "Finished tasks *compact early*, while deep debugging gets more done per dollar.\n",
        );
        const CODES = new Set(
          "dropped-quote relocated-anchor rewritten-anchor unplaced-quote".split(" "),
        );
        const named = (fs: ReadonlyArray<any>) =>
          fs
            .filter((f) => CODES.has(f.code))
            .map((f) => [f.code, f.values?.thread ?? null, f.values?.element]);
        const rNotes = (id: string, text: string, ...ex: string[]) =>
          Effect.map(c.replyJson(id, text, ...ex), (r) => named(r.findings ?? []));
        const dropC = [["dropped-quote", cheaper.id, "essay-doc"]];

        expect(named((yield* c.check()).findings)).toEqual(dropC);
        expect(yield* rNotes(early.id, "Kept.", "--done")).toEqual(dropC);
        expect(yield* rNotes(cheaper.id, "Reworded.", "--done")).toEqual(dropC);
        const mvFlags = ["--element", "essay", "--quote", "more done per dollar"];
        expect(yield* rNotes(cheaper.id, "Moved.", ...mvFlags)).toEqual([]);
        expect(named((yield* c.check()).findings)).toEqual([]);

        const crBase = ["thread", "create", p, "--element", "essay"];
        const cr = yield* c.json([
          ...crBase,
          "--quote",
          "words nowhere",
          "--title",
          "N",
          "--text",
          "Look.",
        ]);
        expect(named(cr.findings ?? [])).toEqual([["unplaced-quote", null, "essay"]]);
        expect(named((yield* c.check()).findings)).toEqual([]);

        yield* c.fs.writeFileString(
          target,
          "Finished tasks wrap up, while deep debugging gets more done per dollar.\n",
        );
        expect(named((yield* c.check()).findings)).toEqual([
          ["dropped-quote", early.id, "essay-doc"],
        ]);
        expect(yield* rNotes(early.id, "Dropped.", "--resolve")).toEqual([]);
        expect(named((yield* c.check()).findings)).toEqual([]);
      }),
    ));
});

describe("Static document, version, and page-state journeys", () => {
  it("accepts authored module scripts and separates code from content in the captured reload digest", () =>
    J.withJourneyPage("leaf-exec-digest-", (c) =>
      Effect.gen(function* () {
        const mod =
          '<script type="module">window.authoredModuleRan = true;</script></head>';
        yield* okCheck(c, TEST_PAGE.replace("</head>", mod));
        const files = {
          "page/app.js": "window.result = 1;",
          "page/style.css": "main { color: rebeccapurple; }",
          "page/widgets/lf-options.js": "export function upgrade() {}",
        };
        yield* J.writeFiles(c.pageDir, files);
        const head =
          '<script type="module" src="/page/app.js"></script><script type="module">window.inlineRan = 1;</script><link rel="stylesheet" href="/page/style.css"></head>';
        let doc = TEST_PAGE.replace("</head>", head);
        const act = () =>
          Effect.gen(function* () {
            yield* c.writeHtml(doc);
            const a = yield* activateSource(c.pageDir);
            expect([a.error, a.created]).toEqual([null, true]);
            return yield* loadRevision(c.pageDir, a.revision!, yield* c.events());
          });

        const base = yield* act();
        doc = doc.replace("<body>", '<body data-annotations="overlay">');
        const exp = yield* act();
        expect(exp.reloadDigest).toBe(base.reloadDigest);
        doc = doc.replace('data-annotations="overlay"', 'data-annotations="page"');
        expect((yield* act()).reloadDigest).not.toBe(exp.reloadDigest);
        doc = doc.replace(' data-annotations="page"', "");
        expect((yield* act()).reloadDigest).toBe(base.reloadDigest);

        doc = doc.replace("<h2>Plan</h2>", "<h2>The plan, restated</h2>");
        const reword = yield* act();
        expect(reword.artifact.digest).not.toBe(base.artifact.digest);
        expect(reword.reloadDigest).toBe(base.reloadDigest);
        yield* J.writeFiles(c.pageDir, {
          "page/style.css": "main { color: seagreen; }",
        });
        const restyle = yield* act();
        expect(restyle.artifact.digest).not.toBe(reword.artifact.digest);
        expect(restyle.reloadDigest).toBe(base.reloadDigest);

        let prev = restyle;
        const patches = [
          { "page/app.js": "window.result = 2;" },
          {
            "page/widgets/lf-options.js": "export function upgrade() { return true; }",
          },
        ];
        for (const patch of patches) {
          yield* J.writeFiles(c.pageDir, patch);
          const next = yield* act();
          expect(next.reloadDigest).not.toBe(prev.reloadDigest);
          prev = next;
        }
        const s5 = '<script defer src="https://esm.sh/chart.js@5"></script>';
        const reps = [
          ["window.inlineRan = 1;", "window.inlineRan = 2;"],
          [
            '<script type="module">window.inlineRan = 2;</script>',
            '<script type="text/plain">window.inlineRan = 2;</script>',
          ],
          ["</head>", '<script defer src="https://esm.sh/chart.js@4"></script></head>'],
          ["chart.js@4", "chart.js@5"],
        ] as const;
        for (const [a, b] of reps) {
          doc = doc.replace(a, b);
          const next = yield* act();
          expect(next.reloadDigest).not.toBe(prev.reloadDigest);
          prev = next;
        }
        doc = doc
          .replace(s5, "")
          .replace('<script type="text/plain">', `${s5}<script type="text/plain">`);
        expect((yield* act()).reloadDigest).not.toBe(prev.reloadDigest);

        yield* c.patchReg((r) => {
          r["lf-options"].description = "Options this page declares.";
          return { "lf-options": r["lf-options"] };
        });
        const redecl = yield* act();
        const extra = `${c.dir}/extra`;
        yield* J.writeFiles(extra, { "overrides.css": "/* another */\n" });
        const sel = [...J.pagePackages(), c.path.relative(process.cwd(), extra)];
        yield* cmdInit(c.pageDir, { selected: sel });
        const reissued = yield* loadRevision(
          c.pageDir,
          (yield* c.latestRev())!,
          yield* c.events(),
        );
        expect(reissued.artifact.digest).not.toBe(redecl.artifact.digest);
        expect(reissued.reloadDigest).not.toBe(redecl.reloadDigest);
      }),
    ));

  it("preserves board moves across prose edits", () =>
    J.withJourneyPage("leaf-board-prose-", (c) =>
      Effect.gen(function* () {
        yield* c.writeHtml(boardHtml("abc", "x"));
        yield* c.stamp();
        yield* c.act("b1", "move", { unit: "x", value: "c-todo", rank: "1i" });
        expect(yield* todoOrder(c.pageDir)).toEqual(["a", "x", "b", "c"]);
        const raw = yield* c.fs.readFileString(`${c.pageDir}/index.html`);
        yield* okCheck(c, raw.replace("<h2>Plan</h2>", "<h2>Plans</h2>"));
        yield* c.stamp();
        expect(yield* todoOrder(c.pageDir)).toEqual(["a", "x", "b", "c"]);
      }),
    ));

  it("preserves board order across authored transcription, undo, and repositioning", () =>
    J.withJourneyPage("leaf-board-transcribe-", (c) =>
      Effect.gen(function* () {
        yield* c.writeHtml(boardHtml("abc", "x"));
        yield* c.stamp();
        const mv = yield* c.act("b1", "move", {
          unit: "x",
          value: "c-todo",
          rank: "1i",
        });
        yield* okCheck(c, boardHtml("naxbc"));
        yield* c.stamp();
        expect(yield* todoOrder(c.pageDir)).toEqual(["n", "a", "x", "b", "c"]);
        yield* c.cmd({ kind: "undo", author: "user", undoes: mv.id });
        expect(yield* todoOrder(c.pageDir)).toEqual(["n", "a", "x", "b", "c"]);
        for (const next of ["naxcb", "nacxb"]) yield* okCheck(c, boardHtml(next));
        const rest = boardHtml("nacxb").replace(
          '<lf-card id="x"',
          '<lf-card id="x" invalidated',
        );
        yield* okCheck(c, rest);
      }),
    ));

  it("handles top-of-column board reorders", () =>
    J.withJourneyPage("leaf-board-top-", (c) =>
      Effect.gen(function* () {
        yield* c.writeHtml(boardHtml("abc"));
        yield* c.stamp();
        yield* c.act("b1", "move", { unit: "c", value: "c-todo", rank: "0i" });
        expect(yield* todoOrder(c.pageDir)).toEqual(["c", "a", "b"]);
        for (const next of ["abcn", "ncab"]) yield* okCheck(c, boardHtml(next));
      }),
    ));

  it("validates tones, multi-owner members, and boolean flags", () =>
    J.withJourneyPage("leaf-markup-contracts-", (c) =>
      Effect.gen(function* () {
        const badCol =
          '<lf-board id="board"><lf-column id="blocked" label="B" tone="dangre"></lf-column></lf-board></section>';
        const bt = yield* c.chk(TEST_PAGE.replace("</section>", badCol));
        expect(bt.status).toBe(1);
        expect(bt.findings.map((f) => [f.code, f.at, f.values["keyword"]])).toEqual([
          ["attribute-schema", "<lf-column>", "enum"],
        ]);
        expect(String(bt.findings[0]?.values["reason"])).toContain("danger");
        yield* c.patchReg((r) => ({
          $tones: { names: [...r.$tones.names, "dangre"] },
        }));
        yield* okCheck(c);

        const lbl = {
          description: "Shared.",
          attributes: { properties: {} },
          content: "markup",
          owners: ["lf-option", "lf-card"],
        };
        yield* c.patchReg(() => ({ "lf-label": lbl }));
        const brd =
          '<lf-board id="labels"><lf-column id="lc" label="I"><lf-card id="lk"><lf-label>c</lf-label>A</lf-card></lf-column></lf-board>';
        const labeled = TEST_PAGE.replace(
          TEST_PAGE_GROUP,
          `${brd}${TEST_PAGE_GROUP}`,
        ).replace(
          '<lf-option id="flag-first" label="Flag first">',
          '<lf-option id="flag-first" label="Flag first"><lf-label>s</lf-label>',
        );
        yield* okCheck(c, labeled);
        const stray = yield* c.chk(J.inPlan("<lf-label>stray</lf-label>"));
        expect(stray.status).toBe(1);
        expect(
          J.found(stray.findings, "not-member", "<lf-label>", {
            owners: ["lf-option", "lf-card"],
          }).length,
        ).toBe(1);

        yield* okCheck(
          c,
          TEST_PAGE.replace('id="backfill-first"', 'id="backfill-first" selected=""'),
        );
        const bf = yield* c.chk(
          TEST_PAGE.replace(
            'id="backfill-first"',
            'id="backfill-first" selected="yes"',
          ),
        );
        expect(bf.status).toBe(1);
        expect(
          J.found(bf.findings, "attribute-schema", "<lf-option>", {
            keyword: "type",
            path: ["selected"],
          }).length,
        ).toBe(1);
      }),
    ));

  it("retires suggestion slots cleanly on accept and reject", () =>
    J.withJourneyPage("leaf-sug-retire-", (c) =>
      Effect.gen(function* () {
        const th =
          '<lf-suggestion id="sug-thistle"><lf-new><p id="thistle-plan">Thistle.</p></lf-new></lf-suggestion>';
        yield* c.writeHtml(beforeChoice(th));
        yield* c.stamp();
        const kept = TEST_PAGE.replace(
          TEST_PAGE_GROUP,
          `<p id="thistle-plan">Thistle.</p>${TEST_PAGE_GROUP}`,
        );
        for (const h of [kept, TEST_PAGE]) yield* okCheck(c, h);
        const a1 = { revision: (yield* c.latestRev())! };
        yield* c.act("sug-thistle", "decide", { outcome: "accept" }, a1);
        yield* okCheck(c, kept);

        yield* c.writeHtml(SUGGESTED);
        yield* c.stamp();
        const keptRule = TEST_PAGE.replace(
          TEST_PAGE_GROUP,
          `<p id="refill-rule">Refill every feeder each morning.</p>${TEST_PAGE_GROUP}`,
        );
        yield* c.writeHtml(keptRule);
        yield* appendRawRecord(c.pageDir, {
          kind: "comment",
          id: "c1",
          author: "user",
          revision: 1,
          attention: true,
          anchor: { element: "refill-camera" },
          text: "unreliable",
        });
        yield* okCheck(c);
        const a2 = { revision: (yield* c.latestRev())! };
        yield* c.act("sug-refill", "decide", { outcome: "reject" }, a2);
        yield* okCheck(c);
        yield* okCheck(c, TEST_PAGE);
      }),
    ));

  it("enforces one simultaneous contract per shared page source", () =>
    J.withJourneyPage("leaf-shared-src-", (c) =>
      Effect.gen(function* () {
        const feed = "project-feed";
        yield* J.declareDataInput(
          c.pageDir,
          feed,
          { type: "array" },
          { contract: "rows" },
        );
        const raw = yield* c.fs.readFileString(`${c.pageDir}/index.html`);
        const h1 = J.inMain(
          `<lf-test-data id="td-2" source="${feed}"></lf-test-data>\n`,
          raw,
        );
        yield* c.writeHtml(h1);
        yield* cmdDataSet(c.pageDir, feed, []);
        yield* okCheck(c);
        yield* declOtherData(c, "array");
        const h2 = J.inMain(
          `<lf-other-data id="other-data" source="${feed}"></lf-other-data>\n`,
          h1,
        );
        const conf = yield* c.chk(h2);
        expect(conf.status).toBe(1);
        expect(conf.findings.map((f) => f.text).join("\n")).toContain(
          "bound to both contract 'rows'",
        );
        const st = yield* c.json<WholePageState>(["page", "state", c.pageDir]);
        expect([st.source.file, st.source.live, st.active?.revision]).toEqual([
          "index.html",
          false,
          1,
        ]);
        expect(st.source.error).toContain("bound to both contract 'rows'");
      }),
    ));

  it("allows later versions to reuse a source under a new contract", async () => {
    for (const clear of [false, true]) {
      await J.withJourneyPage(`leaf-reuse-${clear}-`, (c) =>
        Effect.gen(function* () {
          const p = c.pageDir;
          const feed = "project-feed";
          yield* J.declareDataInput(p, feed, { type: "array" }, { contract: "rows" });
          yield* c.stamp();
          yield* cmdDataSet(p, feed, []);
          if (clear) yield* cmdDataClear(p, feed);
          yield* declOtherData(c, "object");
          const nextHtml = (yield* c.fs.readFileString(`${p}/index.html`)).replaceAll(
            "lf-test-data",
            "lf-other-data",
          );
          yield* okCheck(c, nextHtml);
          const oldReg = (yield* loadRevision(p, 1, yield* c.events())).reading
            .registry;
          const badSet = yield* cmdDataSet(p, feed, []).pipe(Effect.flip);
          expect(badSet.message).toContain("value is invalid");
          expect(yield* J.readContracts(p)).toEqual(clear ? {} : { [feed]: "rows" });
          const stored = sourceFilePath(p, feed, c.path);
          if (clear) expect(yield* c.fs.exists(stored)).toBe(false);
          else expect(JSON.parse(yield* c.fs.readFileString(stored)).value).toEqual([]);
          yield* cmdDataSet(p, feed, { ready: true });
          expect(yield* J.readContracts(p)).toEqual({ [feed]: "other-rows" });
          const curReg = yield* J.candidateReg(p);
          expect((yield* readData(p, curReg)).sources[feed]?.value).toEqual({
            ready: true,
          });
          const hist = (yield* readData(p, oldReg)).sources[feed]!;
          expect("error" in hist && !("value" in hist)).toBe(true);
          yield* c.stamp();
          expect((yield* stateOf(p)).data_bindings?.[feed]?.contract).toBe(
            "other-rows",
          );
        }),
      );
    }
  });

  it("advises unpointable blocks and stays quiet when blocks carry ids", () =>
    J.withJourneyPage("leaf-unpointable-", (c) =>
      Effect.gen(function* () {
        const svg = (l: string) =>
          `<svg viewBox="0 0 8 8" role="img" aria-label="${l}"><rect width="8" height="8" /></svg>`;
        const blocks =
          `<pre><code>uv run backfill --check</code></pre><aside>Sep.</aside><figure id="fig"><table><tr><td>1</td></tr></table></figure>` +
          `<table id="shots"><tr><td>${svg("Before")}</td><td><figure>${svg("After")}<figcaption>A</figcaption></figure></td><td><figure><div id="named">N</div></figure></td><td><svg viewBox="0 0 8 8" aria-hidden="true"><rect width="8" height="8" /></svg><img alt="" /></td></tr></table>` +
          `<section id="shot"><figure>${svg("Now")}<figcaption>N</figcaption></figure></section><section id="alone"><h3>R</h3><table><tr><td>1</td></tr></table></section><div id="wrapped"><section><p>1.</p></section></div><figure id="art"><picture><source media="print" srcset="data:," /><img src="data:," alt="N" /></picture><figcaption>N</figcaption></figure>` +
          '<section id="run"><header><h3>R</h3></header><pre>make</pre></section><div id="titled"><section><h3>T</h3><p>W.</p></section></div><div id="linked"><section><h3 id="own">L</h3><p>W.</p></section></div><section id="lead"><header><h3>L</h3><p>P.</p></header><pre>x</pre></section><section id="twice"><div><article><p>2.</p></article></div></section>';
        const lead = TEST_PAGE.replace(
          "<main>",
          "<main><h1>Report</h1><p>Summary.</p>",
        );
        const res = yield* c.chk(
          J.inMain("<section><p>Unnamed.</p></section>\n", J.inPlan(blocks, lead)),
        );
        const fmt = (els: ReadonlyArray<any>) =>
          els.map((e) => `${e.tag}:${e.enclosing ?? "null"}`).join(",");
        const unp = res.findings
          .filter((f) => f.code.startsWith("unpointable"))
          .map((f) => [f.code, fmt(f.values["elements"] as any[])]);
        unp.sort((a, b) => a[0]!.localeCompare(b[0]!));
        expect(res.status).toBe(0);
        expect(unp).toEqual([
          ["unpointable-section", "section:null,section:null"],
          ["unpointable-wide", "pre:plan,aside:plan,svg:shots,svg:shots,pre:lead"],
        ]);
        const tidyHead = TEST_PAGE.replace(
          "<main>",
          '<main><h1 id="title">Report</h1><div id="summary"><p>Summary.</p></div>',
        );
        const tidyBlocks =
          '<pre id="cmd"><code>uv run backfill --check</code></pre><aside id="retry-note">Sep.</aside>';
        const clean = yield* c.chk(J.inPlan(tidyBlocks, tidyHead));
        expect(clean.status).toBe(0);
        expect(clean.findings.filter((f) => f.code.startsWith("unpointable"))).toEqual(
          [],
        );
      }),
    ));

  it("avoids materializing old revision bundles when reading page state", () =>
    J.withJourneyPage("leaf-no-bundle-", (c) =>
      Effect.gen(function* () {
        for (let i = 0; i < 12; i++) {
          yield* c.writeHtml(J.inMain(`<p>edit ${i}</p>`));
          expect((yield* activateSource(c.pageDir)).error).toBeNull();
        }
        const evs = yield* c.events();
        const revs = listRevisions(evs);
        expect(revs).toHaveLength(12);
        const latest = revs.at(-1)!;
        const act = revisionEvents(evs).get(latest)!.activation!;
        const manifest = `${act.slice(act.indexOf("-") + 1)}.json`;
        const reads = new Map<string, number>();
        const bump = (t: string) => {
          if (c.path.basename(c.path.dirname(t)) !== REVISIONS_DIR) return;
          const n = c.path.basename(t);
          reads.set(n, (reads.get(n) ?? 0) + 1);
        };
        const cfs = Layer.succeed(FileSystem.FileSystem, {
          ...c.fs,
          readFile: (t) => (bump(t), c.fs.readFile(t)),
          readFileString: (t, e) => (bump(t), c.fs.readFileString(t, e)),
          open: (t, o) => (bump(t), c.fs.open(t, o)),
        });
        const layer = Layer.mergeAll(
          makeServingTestLayer(c.stateHome),
          cfs,
          Layer.fresh(RevisionCache.layer),
        );
        const st = yield* stateOf(c.pageDir).pipe(Effect.provide(layer));
        expect([st.source.error, st.active?.revision]).toEqual([null, latest]);
        expect(reads).toEqual(new Map([[manifest, 1]]));
      }),
    ));

  it("supports text/plain script bodies and refuses malformed or bound data bodies", () =>
    J.withJourneyPage("leaf-plain-script-", (c) =>
      Effect.gen(function* () {
        const validTags =
          '<lf-code id="code-raw" class="language-python"><script type="text/plain">\nif x < 10 and y > 0:\n    return a & b\n</script></lf-code>' +
          '<lf-chart id="chart-raw"><script type="text/plain">\n{ ariaLabel: "A & B", marks: [Plot.ruleY([0])] }\n</script></lf-chart>' +
          '<lf-diagram id="diag-raw"><script type="text/plain">\nflowchart LR\n  A[x < 1] --> B[y > 0]\n</script></lf-diagram>' +
          '<lf-draft id="draft-raw"><script type="text/plain">\n**Bold** `a < b & c`</script></lf-draft>' +
          '<lf-text-document id="doc-raw" label="NOTES.md" preview="markdown"><script type="text/plain">\n# Heading\n\n`a < b & c`</script></lf-text-document>' +
          '<lf-diff id="diff-raw"><script type="text/plain">\ndiff --git a/a.py b/a.py\n--- a/a.py\n+++ a/a.py\n@@ -1 +1 @@\n-x < 1\n+x > 1\n</script></lf-diff>';
        const valid = J.inPlan(validTags);
        yield* okCheck(c, valid);
        const parsed = parseSourceDocument(valid);
        expect(parsed.byId.get("code-raw")?.body).toBe(
          "if x < 10 and y > 0:\n    return a & b\n",
        );
        expect(parsed.byId.get("draft-raw")?.body).toBe("**Bold** `a < b & c`");
        const dbl = parseSourceDocument(
          '<lf-draft id="d"><script type="text/plain">\n\nLine 2</script></lf-draft><lf-draft id="p"><pre>\n\nLine 2</pre></lf-draft>',
        );
        expect([dbl.byId.get("d")?.body, dbl.byId.get("p")?.body]).toEqual([
          "\nLine 2",
          "\nLine 2",
        ]);

        const badTag =
          '<lf-code id="j"><script>x = 1</script></lf-code><lf-code id="js"><script type="application/json">{}</script></lf-code><lf-code id="s"><script type="text/plain" src="/page/a.txt"></script></lf-code><lf-code id="b"><pre>a</pre><script type="text/plain">b</script></lf-code><lf-text-document id="br" source="notes"><script type="text/plain">u</script></lf-text-document><lf-draft id="lr">stray<script type="text/plain">ok</script></lf-draft>';
        const bad = yield* c.chk(J.inPlan(badTag));
        const bodies = J.found(bad.findings, "data-body")
          .map((f) => `${f.at}:${f.values["bound"]}`)
          .join(",");
        expect(bad.status).toBe(1);
        expect(bodies).toBe(
          "<lf-code>:false,<lf-code>:false,<lf-code>:false,<lf-code>:false,<lf-text-document>:true",
        );
        expect(J.found(bad.findings, "text-outside-pre").map((f) => f.at)).toEqual([
          "<lf-draft>",
        ]);
      }),
    ));
});
