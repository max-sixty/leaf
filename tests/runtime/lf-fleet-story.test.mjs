/* `<lf-fleet>`, `Summary`, and `Messages` state-machine, view, `HtmlPlay`/`TestClock`,
   and `Story.explore` tests. Real-browser layout, iframe/scroll, SSE, live cross-page
   answering, chat keyboard, and engine checks live in `tests/e2e/browser/fleet.spec.ts`. */
import assert from "node:assert/strict";
import test from "node:test";
import * as TestClock from "effect/testing/TestClock";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator, Story, TestHost } from "effect/ui/testing";
import { AtomRegistry, Component, Context, Effect, Layer } from "/vendor/effect-ui.js";
import "./boot.mjs";
import { documentContextFor } from "/runtime/base/document-context.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import {
  Announce,
  AnswerQuestion,
  Focus,
  RecordAction,
  ScrollIntoView,
} from "/runtime/effect-widget.js";
import { Notifications } from "/runtime/transport/notifications.js";
import { EditorSessions } from "/runtime/records/editor-sessions.js";
import { ThreadActions } from "/runtime/records/thread/actions.js";
import { OpenThread, ThreadAction } from "/runtime/threads.js";
import { Errors } from "/runtime/transport/errors.js";
import { normalizePages, SUMMARY } from "../../packages/fleet/widgets/model.js";
import {
  Fleet,
  FleetKept,
  LivePages as FleetLivePages,
  Threads as FleetThreads,
} from "../../packages/fleet/widgets/lf-fleet.js";
import { Summary } from "../../packages/fleet/widgets/summary.js";
import {
  ChatNews,
  HasNewThreadDraft,
  LIST,
  Messages,
  Talks,
} from "../../packages/fleet/widgets/messages.js";
import {
  playTest,
  provideDocumentTestLayer,
  sceneTest,
  storyTest,
} from "./effect-test.mjs";

const NOW = "2026-12-30T19:00:00.000Z";
const FOUR_MIN_AGO = "2026-12-30T18:56:00.000Z";
const PROMPT = "Fix the flaky bench test";

const rawPage = (
  key,
  title,
  {
    questions = [],
    unread = 0,
    session,
    name = null,
    cwd,
    state = "waiting",
    step = null,
    detail = "",
    ts = FOUR_MIN_AGO,
    presence = "here",
  } = {},
) => ({
  page_key: key,
  url: `http://127.0.0.1:41001/api/samples/${key}/`,
  title,
  claim_session: session ?? `session-${key}`,
  session_name: name,
  session_cwd: cwd ?? `/Users/max/workspace/aviary.${key.slice(0, 4)}`,
  agent: "Claude",
  activity: {
    presence,
    state,
    reason: null,
    intervention: null,
    detail,
    step,
    counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
    ts,
    next_transition_at: null,
  },
  questions: questions.map((q) =>
    typeof q === "string"
      ? { id: `widget:${q}`, kind: "widget", title: q, target: q, thread: null }
      : q,
  ),
  threads: { open: unread, unread },
  unread_threads: Array.from({ length: unread }, (_, t) => ({
    id: `t${t}`,
    title: null,
    last_unread: `m${t}`,
  })),
});

const fleetPages = (...raw) =>
  normalizePages(raw, { protocol: "http:", hostname: "127.0.0.1" });

const running = (session, name, extra = {}) => ({
  harness: "claude-code",
  session,
  name,
  cwd: "/Users/max/workspace/aviary",
  changes: [],
  ...extra,
});

const emptyChatNews = { count: 0, userTurn: false };

const unitMap = (records = {}) => ({
  available: true,
  units: Object.fromEntries(
    Object.entries(records).map(([key, detail]) => [key, { detail }]),
  ),
});

const defaultFleetKept = {
  railHidden: false,
  railGroup: null,
  summaryShows: "both",
  quietOpen: false,
  strandedOpen: false,
  parkedOpen: false,
  sessionsOpen: false,
};

const fleetProps = ({
  id = "fleet",
  state = {},
  order,
  answers,
  sessions,
  readonly = false,
} = {}) => ({
  id,
  attrs: { id },
  readonly,
  state: {
    park: unitMap(),
    launch: unitMap(),
    end: unitMap(),
    close: unitMap(),
    ask: unitMap(),
    ...state,
  },
  ...(order !== undefined
    ? { order: { value: order, origin: { source: "fleet-order" } } }
    : {}),
  ...(answers !== undefined ? { answers: { value: answers, origin: null } } : {}),
  ...(sessions !== undefined ? { sessions: { value: sessions, origin: null } } : {}),
});

const ackMounts = (s) => {
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (node.mount) {
      s.expectMount(
        Locator.make(node.mount.name, () => [node]),
        node.mount,
      );
    }
    if (Array.isArray(node.children)) node.children.forEach(walk);
  };
  walk(s.view);
};

const rowBtn = (text) =>
  Locator.make(`fleet row(${text})`, (root) =>
    Locator.elements(root).filter(
      (node) =>
        node.tag === "button" &&
        (node.attrs.class ?? "").includes("lf-fleet-row") &&
        Locator.textOf(node).includes(text),
    ),
  );

const popoverFor = (title) =>
  Locator.and(
    Locator.className("lf-fleet-popover"),
    Locator.attr("aria-label", `Details and actions for ${title}`),
  );

const popAct = (title, name) =>
  Locator.inside(
    popoverFor(title),
    Locator.make(`popover action(${name})`, (root) =>
      Locator.elements(root).filter(
        (node) =>
          node.tag === "button" &&
          (node.attrs.class ?? "").includes("lf-fleet-pop-act") &&
          Locator.textOf(node).trim() === name,
      ),
    ),
  );

const setupFleet = (
  s,
  { pages = [], threads = {}, chatNews = emptyChatNews, kept = {} } = {},
) => {
  s.shared(FleetKept, { ...defaultFleetKept, ...kept });
  s.shared(FleetThreads, threads);
  s.shared(ChatNews, chatNews);
  s.shared(FleetLivePages, null);
  s.shared(FleetLivePages, pages);
  return s;
};

const setupFleetScene = (
  s,
  { pages = [], threads = {}, chatNews = emptyChatNews, kept = {} } = {},
) => {
  s.shared(ScopeBindings, {});
  s.shared(AdvertisesKeys, true);
  s.shared(FleetKept, { ...defaultFleetKept, ...kept });
  s.shared(FleetThreads, threads);
  s.shared(ChatNews, chatNews);
  s.shared(FleetLivePages, null);
  ackMounts(s);
  s.shared(FleetLivePages, pages);
  ackMounts(s);
  return s;
};

const resolveCmd = (s, name, result = Component.noop, expectedArgs) => {
  const entry = s.pending.find(({ command }) => command.name === name);
  assert.ok(entry, `expected pending command ${name}`);
  if (expectedArgs !== undefined) {
    assert.deepEqual(entry.command.args, expectedArgs);
  }
  const resolved = typeof result === "function" ? result(entry.command.args) : result;
  return s.resolve(entry.command, resolved);
};

const resolveDateRequest = (s, expectedArgs) =>
  resolveCmd(
    s,
    "Fleet.dateRequest",
    (args) => ({
      _tag: "RequestReady",
      request: `${args.subject}@${NOW}`,
      asked: NOW,
      verb: args.verb,
      detail: args.detail,
      says: args.says,
    }),
    expectedArgs,
  );

const keepCmd = (patch, id = "fleet") =>
  FleetKept.set({ id }, { ...defaultFleetKept, ...patch });

const talk = (key, name, overrides = {}) => ({
  key,
  id: key,
  name,
  open: true,
  unread: false,
  turn: null,
  standing: null,
  doing: null,
  drafted: false,
  about: null,
  finished: false,
  closed: null,
  latest: name,
  mine: true,
  alone: true,
  at: NOW,
  written: 1,
  said: "v1",
  ...overrides,
});

const talksReading = (talks = [], { ready = true, opened = null, main } = {}) => ({
  ready,
  opened,
  main: main ?? talks.findLast(({ about }) => about?.item === "chat:main"),
  talks,
});

// ---------- 1. Fleet Scene: row menu standing & git changes ----------

test("a row's menu says how its session or page stands, each only of itself", () => {
  const step = { kind: "working", since: NOW };
  const survey = { session: "survey", name: "Campaign: survey", step };
  const pages = fleetPages(
    rawPage("a".repeat(32), "Cut the film", { questions: ["q1"], step }),
    rawPage("b".repeat(32), "Fit the baffles", { unread: 1 }),
    rawPage("c".repeat(32), "Count the nests", {
      ...survey,
      state: "running",
      detail: "counting the last boxes",
    }),
    rawPage("d".repeat(32), "Map the feeders", { ...survey, state: "idle" }),
  );
  sceneTest(Fleet, fleetProps(), (s) => {
    setupFleetScene(s, { pages });
    const standingIn = (title) =>
      s
        .all(
          Locator.inside(popoverFor(title), Locator.className("lf-fleet-pop-status")),
        )
        .map((node) => Locator.textOf(node).trim());

    assert.deepEqual(standingIn("Cut the film"), ["Working"]);
    assert.deepEqual(standingIn("Fit the baffles"), ["Idle"]);
    assert.deepEqual(standingIn("Campaign: survey"), ["counting the last boxes"]);
    assert.deepEqual(standingIn("Count the nests"), ["counting the last boxes"]);
    // Its session works, but on the other page.
    assert.deepEqual(standingIn("Map the feeders"), []);
  });
});

test("a session shows summed unlanded git changes and lists worktrees in its menu", () => {
  const home = "/Users/max/workspace";
  const change = (branch, extra = {}) => ({
    path: null,
    repository: "leaf",
    branch,
    added: 0,
    removed: 0,
    landed: false,
    ...extra,
  });
  const long = "launch/uncut-film-at-every-size-the-page-can-take";
  const sessions = {
    agent: null,
    sessions: [
      running("launch", "Campaign: launch", {
        changes: [
          change("launch/thread-place", {
            path: `${home}/leaf.thread-place`,
            added: 1677,
            removed: 283,
          }),
          change("launch/untouched", { path: `${home}/leaf` }),
          change(long, { added: 12, removed: 3, landed: true }),
          change(null, { path: `${home}/leaf.trial`, added: 5 }),
        ],
      }),
      running("solo", "Survey", {
        changes: [change("survey", { added: 3, removed: 1, landed: true })],
      }),
      running("bare", "Count", {
        changes: [
          change("one", { added: 1 }),
          change("two", { removed: 2, repository: "site" }),
        ],
      }),
    ],
  };
  const held = { session: "launch", name: "Campaign: launch" };
  const pages = fleetPages(
    rawPage("b".repeat(32), "Draw the place", { questions: ["q1"], ...held }),
    rawPage("d".repeat(32), "Cut the film", held),
    rawPage("c".repeat(32), "Survey notes", { session: "solo", state: "running" }),
  );
  sceneTest(Fleet, fleetProps({ sessions }), (s) => {
    setupFleetScene(s, { pages, kept: { sessionsOpen: true } });

    // Session head sums only unlanded changes: 1677 + 5 = 1,682 added, 283 removed.
    const head = Locator.attr("data-lf-row", "session");
    s.expect(Locator.inside(head, Locator.className("lf-fleet-sub-end"))).toHaveText(
      "+1,682 −283",
    );
    // Landed-only solo session falls back to <lf-age> (no line counts), while unpaged Count sums "+1 −2".
    s.expect(Locator.inside(rowBtn("Survey notes"), Locator.tag("lf-age"))).toHaveCount(
      1,
    );
    const bareRow = Locator.make("unpaged row(Count)", (root) =>
      Locator.elements(root).filter(
        (node) =>
          (node.attrs.class ?? "").includes("lf-fleet-row-shell") &&
          Locator.textOf(node).includes("Count"),
      ),
    );
    s.expect(Locator.inside(bareRow, Locator.className("lf-fleet-sub-end"))).toHaveText(
      "+1 −2",
    );
    const surveyMenu = popoverFor("Survey notes");
    const headMenu = popoverFor("Campaign: launch");
    const beneathMenu = popoverFor("Cut the film");

    const itemsIn = (menu) =>
      s
        .all(Locator.inside(menu, Locator.attr("role", "listitem")))
        .map((node) => Locator.textOf(node).trim());

    assert.deepEqual(itemsIn(headMenu), [
      "launch/thread-place+1,677 −283",
      `${long}landed`,
      "leaf.trial+5",
    ]);
    // Beneath page row carries Close page and no session changes list.
    assert.deepEqual(itemsIn(beneathMenu), []);
    s.expect(popAct("Cut the film", "Close page")).toExist();
    assert.deepEqual(itemsIn(surveyMenu), ["surveylanded"]);
  });
});

// ---------- 2. Fleet Story & Scene: New session composer, launch, refusal, unrecorded, answers ----------

test("New session guards unavailable launch, records launch on send, reopens on refusal, and stays closed on unrecorded", () => {
  // Unavailable launch leaves dialog open and issues nothing.
  storyTest(
    Fleet,
    fleetProps({ state: { launch: { available: false, units: {} } } }),
    (s) => {
      setupFleet(s);
      s.send({ _tag: "OpenComposer" }).expectNone();
      assert.equal(s.model.composerOpen, true);
      s.send({ _tag: "SendLaunch", prompt: PROMPT, attempt: "a1" }).expectNone();
      assert.equal(s.model.composerOpen, true);
    },
  );

  // Available launch dates the request, closes dialog, clears search, records launch,
  // reopens on `"refused"`, and stays closed on `"unrecorded"` / `"admitted"`.
  storyTest(Fleet, fleetProps(), (s) => {
    setupFleet(s);
    s.send({ _tag: "SetSearch", query: "no such page" }).expectNone();
    s.send({ _tag: "OpenComposer" }).expectNone();
    s.send({ _tag: "SendLaunch", prompt: PROMPT, attempt: "req-1" });
    resolveCmd(s, "Fleet.dateLaunch", {
      _tag: "LaunchReady",
      attempt: "req-1",
      asked: NOW,
      prompt: PROMPT,
    });
    assert.equal(s.model.composerOpen, false);
    assert.equal(s.model.search, "");
    assert.equal(s.model.revealed, "req-1");
    s.expectExact(
      RecordAction.make({
        verb: "launch",
        detail: { request: "req-1", asked: NOW, prompt: PROMPT },
        summary: "Asked for a new session",
        attempt: "req-1",
      }),
    ).resolve(RecordAction, "refused");
    // Refusal reopens composer on the user's draft words and clears revealed.
    assert.equal(s.model.composerOpen, true);
    assert.equal(s.model.revealed, null);

    // Resend where server returns "unrecorded" (e.g. undone before server refusal): stays closed.
    s.send({ _tag: "SendLaunch", prompt: PROMPT, attempt: "req-2" });
    resolveCmd(s, "Fleet.dateLaunch", {
      _tag: "LaunchReady",
      attempt: "req-2",
      asked: NOW,
      prompt: PROMPT,
    });
    s.resolve(RecordAction, "unrecorded");
    assert.equal(s.model.composerOpen, false);
    s.send({ _tag: "RequestShown" }).expectNone();
    assert.equal(s.model.revealed, null);
  });

  // Closing the composer unmounts WidgetField so pending media uploads are cancelled.
  sceneTest(Fleet, fleetProps(), (s) => {
    setupFleetScene(s, { pages: [] });
    const dialog = Locator.tag("dialog");
    assert.equal(s.all(dialog)[0].children.length, 0);
    s.click(HtmlLocator.role("button", { name: "New session" }));
    assert.equal(s.all(dialog)[0].children.length, 1);
    s.fire(dialog, "close");
    assert.equal(s.all(dialog)[0].children.length, 0);
  });
});

test("launch requests stand until answered/resolved, and stand for their session until its live page arrives", () => {
  const launches = {
    launch: unitMap({
      "r-1": { request: "r-1", asked: "2026-12-30T18:55:00.000Z", prompt: PROMPT },
      "r-2": {
        request: "r-2",
        asked: "2026-12-30T18:58:00.000Z",
        prompt: "Reword the docs",
      },
    }),
  };

  // 1. Unanswered launches stand newest first with "Requested", no empty notice, and no button.
  sceneTest(Fleet, fleetProps({ state: launches }), (s) => {
    setupFleetScene(s, { pages: [] });
    s.expect(Locator.className("lf-fleet-list-empty")).toHaveCount(0);
    const reqRows = s
      .all(Locator.className("lf-fleet-request"))
      .map((node) => Locator.textOf(node));
    assert.equal(reqRows.length, 2);
    assert.match(reqRows[0], /^Reword the docs.*Requested/);
    assert.match(reqRows[1], new RegExp(`^${PROMPT}.*Requested`));
    s.expect(HtmlLocator.role("button", { name: new RegExp(PROMPT) })).toHaveCount(0);

    // 2. Agent answers r-1 as failed with a user-turn question thread -> moves to Needs attention
    //    and opens the thread on click; resolving removes it.
    const line = "Couldn’t start: ~/work isn’t trusted";
    s.props(
      fleetProps({
        state: launches,
        answers: {
          answers: {
            "r-1": { thread: "t-fail", line, failed: true },
          },
        },
      }),
    );
    s.shared(FleetThreads, {
      "t-fail": { resolved: false, userTurn: true, unread: true },
    });
    const attention = Locator.make("Needs attention band", (root) =>
      Locator.elements(root).filter(
        (n) =>
          (n.attrs.class ?? "").includes("lf-fleet-band") &&
          Locator.textOf(n).includes("Needs attention"),
      ),
    );
    s.expect(Locator.inside(attention, Locator.className("lf-fleet-row"))).toHaveText(
      new RegExp(`${PROMPT}.*${line}`),
    );
    s.click(HtmlLocator.role("button", { name: new RegExp(PROMPT) }))
      .expectExact(OpenThread.make({ thread: "t-fail" }))
      .resolve(OpenThread, Component.noop);

    // Resolving t-fail drops r-1 from the list.
    s.shared(FleetThreads, {
      "t-fail": { resolved: true, userTurn: false, unread: false },
    });
    s.expect(HtmlLocator.role("button", { name: new RegExp(PROMPT) })).toHaveCount(0);
  });

  // 3. Answered launch naming a running session stands as that session's row (hiding
  //    "Sessions without a page"), shows "Ask for a page" on it, opens its thread,
  //    and yields once the session's live page arrives.
  const startedState = {
    launch: unitMap({
      "r-flake": { request: "r-flake", asked: NOW, prompt: PROMPT },
    }),
  };
  const startedProps = fleetProps({
    state: startedState,
    answers: {
      answers: {
        "r-flake": {
          thread: "t-ok",
          line: "Started · Claude Code",
          failed: false,
          session: "flake",
        },
      },
    },
    sessions: { agent: null, sessions: [running("flake", PROMPT)] },
  });
  sceneTest(Fleet, startedProps, (s) => {
    setupFleetScene(s, {
      pages: [],
      threads: { "t-ok": { resolved: true, userTurn: false, unread: false } },
    });
    s.expect(Locator.text("Sessions without a page", { exact: false })).toHaveCount(0);
    const launchBtn = rowBtn(PROMPT);
    s.expect(launchBtn).toHaveText(/Started · Claude Code/);
    s.expect(HtmlLocator.role("button", { name: "Ask for a page" })).toExist();
    s.click(launchBtn)
      .expectExact(OpenThread.make({ thread: "t-ok" }))
      .resolve(OpenThread, Component.noop);

    // Once the session opens a live page, the launch row disappears and the page stands.
    s.shared(
      FleetLivePages,
      fleetPages(
        rawPage("f".repeat(32), "Bench flake", { session: "flake", name: PROMPT }),
      ),
    );
    s.expect(rowBtn(PROMPT)).toHaveCount(0);
    s.expect(rowBtn("Bench flake")).toExist();
  });
});

// ---------- 3. Fleet Story & Scene: stepping after answer, popover persistence, close vs end ----------

test("after a page's last answer leaves Needs attention, StepPage steps from where its row stood", () => {
  const cut = "a".repeat(32);
  const baffles = "b".repeat(32);
  const poles = "c".repeat(32);
  const initial = fleetPages(
    rawPage(cut, "Cut the film", { questions: ["q1"], session: "s0" }),
    rawPage(baffles, "Fit the baffles", { questions: ["q1"], session: "s1" }),
    rawPage(poles, "Mount the poles", { questions: ["q1"], session: "s2" }),
  );
  storyTest(Fleet, fleetProps(), (s) => {
    setupFleet(s, { pages: initial });
    s.send({
      _tag: "SelectPage",
      pageKey: baffles,
      target: null,
      thread: null,
    }).resolve(ScrollIntoView, Component.noop);
    s.send({ _tag: "FocusChanged", surface: "page" }).expectNone();
    assert.deepEqual(s.model.entered, [cut, baffles, poles]);

    // Fit the baffles loses its question and moves into closed Quiet.
    const afterAnswer = fleetPages(
      rawPage(cut, "Cut the film", { questions: ["q1"], session: "s0" }),
      rawPage(baffles, "Fit the baffles", { questions: [], session: "s1" }),
      rawPage(poles, "Mount the poles", { questions: ["q1"], session: "s2" }),
    );
    s.shared(FleetLivePages, afterAnswer);

    // Stepping forward (`j`) lands on Mount the poles; stepping back (`k`) lands on Cut the film.
    s.send({ _tag: "StepPage", delta: 1, enter: false })
      .resolve(Focus, Component.noop)
      .resolve(ScrollIntoView, Component.noop);
    assert.equal(s.model.selectedKey, poles);

    s.send({ _tag: "StepPage", delta: -1, enter: false })
      .resolve(Focus, Component.noop)
      .resolve(ScrollIntoView, Component.noop);
    assert.equal(s.model.selectedKey, cut);
  });
});

test("a row keeps its popover open as its session gains and loses a page, switching Close page <-> End session", () => {
  const poles = "d".repeat(32);
  const baffles = "b".repeat(32);
  const survey = "c".repeat(32);
  const prose = { session: "prose", name: "Campaign: prose" };
  const onePage = fleetPages(
    rawPage(poles, "Mount the poles", { questions: ["q1"], ...prose }),
    rawPage(survey, "Survey notes", { state: "running" }),
  );
  const twoPages = fleetPages(
    rawPage(poles, "Mount the poles", { questions: ["q1"], ...prose }),
    rawPage(baffles, "Fit the baffles", prose),
    rawPage(survey, "Survey notes", { state: "running" }),
  );

  sceneTest(Fleet, fleetProps(), (s) => {
    setupFleetScene(s, { pages: onePage });
    const pop = popoverFor("Mount the poles");
    s.fire(pop, "toggle", { open: true });
    s.expect(Locator.attr("data-lf-popover-open", "1")).toHaveCount(1);
    s.expect(popAct("Mount the poles", "End session")).toExist();

    // Second page joins the session -> session head appears, popover stays open, action becomes Close page.
    s.shared(FleetLivePages, twoPages);
    s.expect(Locator.attr("data-lf-row", "session")).toHaveText(/Campaign: prose/);
    s.expect(Locator.attr("data-lf-popover-open", "1")).toHaveCount(1);
    s.expect(popAct("Mount the poles", "Close page")).toExist();

    // Second page leaves -> session head goes, popover stays open, action returns to End session.
    s.shared(FleetLivePages, onePage);
    s.expect(Locator.attr("data-lf-row", "session")).toHaveCount(0);
    s.expect(Locator.attr("data-lf-popover-open", "1")).toHaveCount(1);
    s.expect(popAct("Mount the poles", "End session")).toExist();

    // Closing popover clears open flag.
    s.fire(pop, "toggle", { open: false });
    s.expect(Locator.attr("data-lf-popover-open", "1")).toHaveCount(0);
  });
});

test("multi-page session ends whole session, beneath page closes alone, and solo page keeps Close requested while offering End session", () => {
  const baffles = "b".repeat(32);
  const poles = "d".repeat(32);
  const survey = "c".repeat(32);
  const prose = { session: "prose", name: "Campaign: prose", state: "running" };
  const pages = fleetPages(
    rawPage(poles, "Mount the poles", prose),
    rawPage(baffles, "Fit the baffles", { questions: ["q1"], ...prose }),
    rawPage(survey, "Survey notes", { state: "running" }),
  );

  // Story: EndSession on multi-page session names first (question-bearing) page; ClosePage names poles.
  storyTest(Fleet, fleetProps(), (s) => {
    setupFleet(s, { pages });
    s.send({ _tag: "EndSession", key: "prose" });
    resolveDateRequest(s, {
      subject: "prose",
      verb: "end",
      detail: { page_key: baffles, title: "Campaign: prose" },
      says: "Asked to end Campaign: prose and its 2 pages",
    });
    s.expectExact(
      RecordAction.make({
        verb: "end",
        detail: {
          request: `prose@${NOW}`,
          asked: NOW,
          page_key: baffles,
          title: "Campaign: prose",
        },
        summary: "Asked to end Campaign: prose and its 2 pages",
      }),
    ).resolve(RecordAction, Component.noop);

    s.send({ _tag: "ClosePage", pageKey: poles });
    resolveDateRequest(s, {
      subject: poles,
      verb: "close",
      detail: { page_key: poles, title: "Mount the poles" },
      says: "Asked to close Mount the poles",
    });
    s.expectExact(
      RecordAction.make({
        verb: "close",
        detail: {
          request: `${poles}@${NOW}`,
          asked: NOW,
          page_key: poles,
          title: "Mount the poles",
        },
        summary: "Asked to close Mount the poles",
      }),
    ).resolve(RecordAction, Component.noop);
  });

  // Scene: last page left after ClosePage shows "Close requested" and still allows End session.
  const closeState = {
    close: unitMap({
      [`${poles}@${NOW}`]: {
        request: `${poles}@${NOW}`,
        asked: NOW,
        page_key: poles,
        title: "Mount the poles",
      },
    }),
  };
  sceneTest(Fleet, fleetProps({ state: closeState }), (s) => {
    setupFleetScene(s, {
      pages: fleetPages(rawPage(poles, "Mount the poles", prose)),
    });
    s.expect(Locator.attr("data-lf-row", "session")).toHaveCount(0);
    s.expect(rowBtn("Mount the poles")).toHaveText(/Close requested/);
    const endBtn = popAct("Mount the poles", "End session");
    s.expect(endBtn).toHaveAttribute("aria-disabled", false);
    s.click(endBtn);
    resolveDateRequest(s, {
      subject: "prose",
      verb: "end",
      detail: { page_key: poles, title: "Mount the poles" },
      says: "Asked to end Mount the poles",
    });
    s.resolve(RecordAction, Component.noop);

    // Once end is recorded, row shows "End requested" and keeps it after leaving sidebar.
    s.props(
      fleetProps({
        state: {
          ...closeState,
          end: unitMap({
            [`prose@${NOW}`]: {
              request: `prose@${NOW}`,
              asked: NOW,
              page_key: poles,
              title: "Mount the poles",
            },
          }),
        },
      }),
    );
    s.expect(rowBtn("Mount the poles")).toHaveText(/End requested/);
  });
});

// ---------- 4. Fleet Scene & Story: held rail/drawer order, folded Quiet wake-up, parks, Sweep, unpaged sessions ----------

test("open drawer, pointer, and focus hold rows still until released, then settle and surface requests", () => {
  const cut = "a".repeat(32);
  const draft = "d".repeat(32);
  const survey = "c".repeat(32);

  // 1. Folded Quiet page that gains a question appears at end while pointer/focus holds rail,
  //    then moves above Draft once focus/pointer leaves.
  for (const mode of ["pointer", "focus"]) {
    sceneTest(Fleet, fleetProps(), (s) => {
      const initial = fleetPages(
        rawPage(cut, "Cut the importer over", { questions: ["q1"], session: "s1" }),
        rawPage(survey, "Survey notes", { state: "idle", session: "s2" }),
        rawPage(draft, "Draft the minutes", {
          state: "running",
          detail: "writing",
          session: "s3",
        }),
      );
      setupFleetScene(s, { pages: initial });
      const titles = () =>
        s
          .all(Locator.className("lf-fleet-row-title"))
          .map((n) => Locator.textOf(n))
          .filter((t) => t !== "Summary");
      assert.deepEqual(titles(), ["Cut the importer over", "Draft the minutes"]);

      const rail = Locator.className("lf-fleet-rail");
      if (mode === "pointer") s.fire(rail, "pointerenter", { pointerType: "mouse" });
      else s.fire(rail, "focusin", { within: false });

      // Survey notes wakes up with a question -> appended at end while held.
      const updated = fleetPages(
        rawPage(cut, "Cut the importer over", { questions: ["q1"], session: "s1" }),
        rawPage(survey, "Survey notes", { questions: ["q9"], session: "s2" }),
        rawPage(draft, "Draft the minutes", {
          state: "running",
          detail: "writing",
          session: "s3",
        }),
      );
      s.shared(FleetLivePages, updated);
      assert.deepEqual(titles(), [
        "Cut the importer over",
        "Draft the minutes",
        "Survey notes",
      ]);

      // Clicking Draft while pointer stays in rail keeps the held order!
      if (mode === "pointer") {
        s.click(rowBtn("Draft the minutes")).resolve(ScrollIntoView, Component.noop);
        assert.deepEqual(titles(), [
          "Cut the importer over",
          "Draft the minutes",
          "Survey notes",
        ]);
        s.fire(rail, "pointerleave", { pointerType: "mouse" });
      } else {
        s.fire(rail, "focusout", { within: false });
      }
      assert.deepEqual(titles(), [
        "Cut the importer over",
        "Survey notes",
        "Draft the minutes",
      ]);
    });
  }

  // 2. Open mobile drawer holds answered row and inline end answer until drawer closes.
  sceneTest(Fleet, fleetProps(), (s) => {
    const pages = fleetPages(
      rawPage(cut, "Cut the film", { questions: ["q1"], session: "s0" }),
      rawPage(draft, "Fit the baffles", { questions: ["q1"], session: "s1" }),
      rawPage(survey, "Mount the poles", { questions: ["q1"], session: "s2" }),
    );
    setupFleetScene(s, { pages });
    s.click(Locator.className("lf-fleet-ribbon-trigger"));
    s.expect(Locator.attr("data-lf-rail-overlay", "1")).toExist();

    // First page loses questions -> stays held in place.
    s.shared(
      FleetLivePages,
      fleetPages(
        rawPage(cut, "Cut the film", { questions: [], session: "s0" }),
        rawPage(draft, "Fit the baffles", { questions: ["q1"], session: "s1" }),
        rawPage(survey, "Mount the poles", { questions: ["q1"], session: "s2" }),
      ),
    );
    const bandTitles = () =>
      s
        .all(
          Locator.inside(
            Locator.className("lf-fleet-band"),
            Locator.className("lf-fleet-row-title"),
          ),
        )
        .map((n) => Locator.textOf(n));
    assert.deepEqual(bandTitles(), [
      "Cut the film",
      "Fit the baffles",
      "Mount the poles",
    ]);

    // End request + agent answer with user-turn question stay inline on Mount the poles while drawer is open.
    const line = "End it? Unpushed commits";
    s.props(
      fleetProps({
        state: {
          end: unitMap({
            "end-1": {
              request: "end-1",
              asked: NOW,
              page_key: survey,
              title: "Mount the poles",
            },
          }),
        },
        answers: {
          answers: { "end-1": { thread: "t-end", line, failed: false } },
        },
      }),
    );
    s.shared(FleetThreads, {
      "t-end": { resolved: false, userTurn: true, unread: true },
    });
    s.expect(rowBtn("Mount the poles")).toHaveText(
      new RegExp(line.replace("?", "\\?")),
    );
    s.expect(Locator.className("lf-fleet-request")).toHaveCount(0);
    // Open answer button in menu opens the thread.
    s.click(popAct("Mount the poles", "Open answer"))
      .expectExact(OpenThread.make({ thread: "t-end" }))
      .resolve(OpenThread, Component.noop);

    // Selecting Fit the baffles closes drawer -> request surfaces as its own row and Cut the film leaves.
    s.click(rowBtn("Fit the baffles")).resolve(ScrollIntoView, Component.noop);
    s.expect(Locator.className("lf-fleet-request")).toHaveText(
      new RegExp(line.replace("?", "\\?")),
    );
    assert.equal(bandTitles().includes("Cut the film"), false);
  });
});

test("per-unit Park/Unpark handles concurrent parked entries, moves to pageAfterPark, and announces resurfacing", () => {
  const film = "a".repeat(32);
  const poles = "b".repeat(32);
  const pages = fleetPages(
    rawPage(film, "Cut the film", { questions: ["q1"] }),
    rawPage(poles, "Mount the poles", { questions: ["q2"] }),
  );
  storyTest(Fleet, fleetProps(), (s) => {
    setupFleet(s, { pages });
    assert.equal(s.model.selectedKey, film);

    // Parking shown entry records per-entry park and advances selection + focus to Mount the poles.
    s.send({ _tag: "TogglePark", key: `session-${film}` });
    const record = s.pending.find(({ command }) => command.name === RecordAction.key);
    assert.ok(record);
    assert.equal(record.command.args.verb, "park");
    assert.equal(record.command.args.detail.entry, `session-${film}`);
    const sigFilm = record.command.args.detail.as;
    assert.ok(typeof sigFilm === "string" && sigFilm.length > 0);
    s.resolve(RecordAction, Component.noop)
      .resolve(Focus, Component.noop)
      .resolve(ScrollIntoView, Component.noop);
    assert.equal(s.model.selectedKey, poles);

    // Resurfacing: when parked film's standing changes in LivePages, Fleet announces it!
    s.props(
      fleetProps({
        state: {
          park: unitMap({
            [`session-${film}`]: {
              entry: `session-${film}`,
              as: sigFilm,
            },
          }),
        },
      }),
    );
    s.shared(
      FleetLivePages,
      fleetPages(
        rawPage(film, "Cut the film", { questions: ["q1", "q-new"] }),
        rawPage(poles, "Mount the poles", { questions: ["q2"] }),
      ),
    );
    s.expectExact(
      Announce.make({ words: "“Cut the film” changed — resurfaced", shown: true }),
    ).resolve(Announce, Component.noop);
  });
});

test("addressed arrival, Sweep stepping + Escape, and sessions without a page ask for one", () => {
  const importer = "a".repeat(32);
  const baffles = "b".repeat(32);
  const survey = "c".repeat(32);
  const pages = fleetPages(
    rawPage(importer, "Cut the importer over", { questions: ["q1", "q2"] }),
    rawPage(baffles, "Fit the baffles", {
      step: { kind: "awaiting_user", since: null },
    }),
    rawPage(survey, "Survey notes", { state: "running", detail: "counting" }),
  );

  // 1. Addressed page & Sweep stepping.
  storyTest(Fleet, fleetProps(), (s) => {
    s.given({ ...s.model, addressed: survey.slice(0, 12) });
    setupFleet(s, { pages });
    assert.equal(s.model.selectedKey, survey);

    // ToggleSweep opens most urgent stop first (terminal wait on Fit the baffles).
    s.send({ _tag: "ToggleSweep" }).resolve(ScrollIntoView, Component.noop);
    assert.equal(s.model.sweep?.stops.length, 3);
    assert.equal(s.model.sweep?.index, 0);
    assert.equal(s.model.selectedKey, baffles);

    // StepSweep(+1) advances to Cut the importer over · q1 with target="q1".
    s.send({ _tag: "StepSweep", delta: 1 }).resolve(ScrollIntoView, Component.noop);
    assert.equal(s.model.sweep?.index, 1);
    assert.equal(s.model.selectedKey, importer);
    assert.equal(s.model.target, "q1");

    // DismissOverlayOrSearch ends Sweep cleanly.
    s.send({ _tag: "DismissOverlayOrSearch" }).expectNone();
    assert.equal(s.model.sweep, null);
  });

  // 2. Sessions without a page: folded band, search filter, and AskForPage, which keeps
  //    the search and takes its button away until the request is settled.
  const sessions = {
    agent: null,
    sessions: [
      running("cc-1", "restart-nudge-sessions"),
      running("chat-1", "Count the visitors", {
        harness: "codex",
        cwd: "/Users/max/workspace/aviary.census",
      }),
      running(`session-${importer}`, "Importer"),
    ],
  };
  sceneTest(Fleet, fleetProps({ sessions }), (s) => {
    setupFleetScene(s, { pages: [pages[0]] });
    const bandBtn = HtmlLocator.role("button", { name: /^Sessions without a page/ });
    s.expect(bandBtn).toHaveAttribute("aria-expanded", "false");
    s.expect(
      Locator.inside(bandBtn, Locator.className("lf-fleet-band-count")),
    ).toHaveText("2");

    // Expand band -> persists FleetKept(sessionsOpen: true) and shows Codex session.
    s.click(bandBtn)
      .expectExact(keepCmd({ sessionsOpen: true }))
      .resolve(keepCmd({ sessionsOpen: true }), Component.noop);
    s.shared(FleetKept, { ...defaultFleetKept, sessionsOpen: true });
    s.expect(Locator.text("Codex · aviary · census", { exact: false })).toExist();

    // Filter matches unpaged session by harness name.
    const search = HtmlLocator.role("searchbox", { name: "Find a page" });
    s.type(search, "Claude Code");
    s.expect(Locator.text("restart-nudge-sessions", { exact: false })).toExist();
    s.expect(Locator.text("Count the visitors", { exact: false })).toHaveCount(0);

    // Filter "count" stays intact when AskForPage runs, and focus stays on the row.
    s.type(search, "count");
    const askBtn = HtmlLocator.role("button", { name: "Ask for a page" });
    s.click(askBtn).resolve(Focus, Component.noop);
    resolveDateRequest(s, {
      subject: "codex:chat-1",
      verb: "ask",
      detail: { harness: "codex", session: "chat-1", name: "Count the visitors" },
      says: "Asked Count the visitors for a page",
    });
    s.expectExact(
      RecordAction.make({
        verb: "ask",
        detail: {
          request: `codex:chat-1@${NOW}`,
          asked: NOW,
          harness: "codex",
          session: "chat-1",
          name: "Count the visitors",
        },
        summary: "Asked Count the visitors for a page",
      }),
    ).resolve(RecordAction, Component.noop);
    s.expect(search).toHaveValue("count");

    // With the ask in state, the row says "Page requested" and loses its button.
    const request = `codex:chat-1@${NOW}`;
    const asked = {
      sessions,
      state: {
        ask: unitMap({
          [request]: {
            request,
            asked: NOW,
            harness: "codex",
            session: "chat-1",
            name: "Count the visitors",
          },
        }),
      },
    };
    s.props(fleetProps(asked));
    s.expect(Locator.text("Page requested", { exact: false })).toExist();
    s.expect(askBtn).toHaveCount(0);

    // Once the agent answers, the row says its words and a press opens the answer.
    const line = "Asked it for a page";
    const answers = {
      answers: { [request]: { thread: "t-ask", line, failed: false } },
    };
    s.props(fleetProps({ ...asked, answers }));
    s.shared(FleetThreads, {
      "t-ask": { resolved: false, userTurn: false, unread: false },
    });
    s.click(rowBtn(line))
      .expectExact(OpenThread.make({ thread: "t-ask" }))
      .resolve(OpenThread, Component.noop);
  });
});

// ---------- 5. Fleet + Summary: goals, held questions, inline choice answering, narrow switch ----------

test("Fleet groups by goals, holds summary questions under pointer until Settle, and switches to Attention", () => {
  const POLES = "a".repeat(32);
  const CENSUS = "b".repeat(32);
  const SQUIRRELS = {
    id: "squirrels",
    title: "Keep squirrels off",
    says: "Eleven of 14 poles are fitted.",
  };
  const SURVEY = {
    id: "survey",
    title: "Publish the survey",
    says: "The photos are counted.",
  };
  const order = {
    goals: [SQUIRRELS, SURVEY],
    order: [
      {
        session: `session-${CENSUS}`,
        title: "Winter visitors",
        why: "One pick",
        goal: SURVEY.id,
        waiting: { questions: [`${CENSUS}:widget:Which feeder?`], unread: [] },
      },
      {
        session: `session-${POLES}`,
        title: "Fit the baffles",
        why: "One pick",
        goal: SQUIRRELS.id,
        waiting: { questions: [`${POLES}:widget:Which bracket?`], unread: [] },
      },
    ],
  };
  const pages1 = fleetPages(
    rawPage(POLES, "Fit the baffles", { questions: ["Which bracket?"] }),
    rawPage(CENSUS, "Winter visitors", { questions: ["Which feeder?"] }),
  );
  const pages2 = fleetPages(
    rawPage(POLES, "Fit the baffles", { questions: ["Which ladder?"] }),
    rawPage(CENSUS, "Winter visitors", { questions: ["Which feeder?"] }),
  );

  // 1. Sidebar groups by goals, and switching to Attention persists via Kept.
  sceneTest(Fleet, fleetProps({ order }), (s) => {
    setupFleetScene(s, { pages: pages1 });
    const labels = () =>
      s.all(Locator.className("lf-fleet-band-label")).map((n) => Locator.textOf(n));
    assert.deepEqual(labels(), [SQUIRRELS.title, SURVEY.title]);
  });
  sceneTest(Fleet, fleetProps({ order }), (s) => {
    setupFleetScene(s, { pages: pages1, kept: { railGroup: "attention" } });
    assert.deepEqual(
      s.all(Locator.className("lf-fleet-band-label")).map((n) => Locator.textOf(n)),
      ["Needs attention"],
    );
  });
  storyTest(Fleet, fleetProps({ order }), (s) => {
    setupFleet(s, { pages: pages1 });
    s.send({ _tag: "SetGroup", group: "attention" })
      .expectExact(keepCmd({ railGroup: "attention" }))
      .resolve(keepCmd({ railGroup: "attention" }), Component.noop);
  });

  // 2. While pointer is in Summary, replaced question stays under SQUIRRELS (`left: true`),
  //    new question joins under "Just asked", and Settle moves it under SQUIRRELS.
  storyTest(Fleet, fleetProps({ order }), (s) => {
    setupFleet(s, { pages: pages1 });
    s.send({ _tag: "ShowSummary" }).resolve(Focus, Component.noop);
    assert.equal(s.model.selectedKey, SUMMARY);
    s.send({ _tag: "InSummary", by: "pointer", inside: true }).expectNone();
    assert.equal(s.model.held?.asked?.length, 2);

    s.shared(FleetLivePages, pages2);
    const heldGoalIds = s.model.held?.asked?.map((g) => g.id);
    assert.deepEqual(heldGoalIds, ["squirrels", "survey", "_since"]);
    assert.equal(s.model.held?.asked?.[2].title, "Just asked");
    const squirrelQ = s.model.held?.asked?.[0].questions[0];
    assert.equal(squirrelQ?.label, "Which bracket?");
    assert.equal(squirrelQ?.left, true);
    assert.equal(s.model.held?.asked?.[2].questions[0].label, "Which ladder?");

    // Window blur (`Settle`) settles held goals so Which ladder? stands under squirrels.
    s.send({ _tag: "Settle", glide: true }).expectNone();
    assert.deepEqual(
      s.model.held?.asked?.map((g) => g.id),
      ["squirrels", "survey"],
    );
    assert.equal(s.model.held?.asked?.[0].questions[0].label, "Which ladder?");
  });
});

test("Summary answers choices inline, ignores double-click, toggles back, rolls back on error, and adapts when narrow", () => {
  const BOAT = "a".repeat(32);
  const goals = [
    {
      id: "trip",
      title: "Sunday’s boat",
      says: "Two choices.",
      questions: [
        {
          key: `${BOAT}:widget:sail`,
          pageKey: BOAT,
          pageTitle: "Sunday’s boat",
          item: "widget:sail",
          label: "Which boat home on Sunday?",
          target: "boat",
          thread: null,
          offer: {
            choices: [
              { id: "two", name: "The 2 pm", recommended: false },
              { id: "late", name: "The 5:30", recommended: true },
            ],
            reading: "r1",
          },
          left: false,
        },
        {
          key: `${BOAT}:widget:bag`,
          pageKey: BOAT,
          pageTitle: "Sunday’s boat",
          item: "widget:bag",
          label: "Which bags are coming?",
          target: "bags",
          thread: null,
          offer: null,
          left: false,
        },
      ],
    },
  ];
  const summaryProps = (overrides = {}) => ({
    widget: "fleet",
    source: "fleet-order",
    goals,
    shows: "both",
    thread: LIST,
    at: 0,
    held: true,
    glide: 0,
    ...overrides,
  });

  // 1. Scene: renders goal itemMarks, choices, double-click guard, toggle off, error rollback + Outdated,
  //    narrow drops "Both" and shows chat unread badge on "Chat" when showing Goals.
  sceneTest(Summary, summaryProps(), (s) => {
    s.shared(ScopeBindings, {});
    s.shared(AdvertisesKeys, true);
    s.shared(ChatNews, { count: 1, userTurn: true });
    ackMounts(s);

    s.expect(Locator.text("2 things to decide", { exact: false })).toExist();
    s.expect(Locator.attr("data-lf-item", "trip")).toExist();
    const lateBtn = HtmlLocator.role("button", { name: "The 5:30" });
    const twoBtn = HtmlLocator.role("button", { name: "The 2 pm" });

    // Double-click (clickCount: 2) does nothing.
    s.fire(lateBtn, "click", { clickCount: 2 }).expectIgnored();

    // Single click answers with "late", marks aria-pressed="true", drops count to 1.
    s.click(lateBtn)
      .expectExact(
        AnswerQuestion.make({
          page: BOAT,
          question: "widget:sail",
          choice: "late",
          reading: "r1",
        }),
      )
      .resolve(AnswerQuestion, Component.noop);
    s.expect(lateBtn).toHaveAttribute("aria-pressed", "true");
    s.expect(Locator.text("1 thing to decide", { exact: false })).toExist();

    // Second click on same choice takes answer back (`choice: null`) -> back to 2 things.
    s.click(lateBtn)
      .expectExact(
        AnswerQuestion.make({
          page: BOAT,
          question: "widget:sail",
          choice: null,
          reading: "r1",
        }),
      )
      .resolve(AnswerQuestion, Component.noop);
    s.expect(lateBtn).toHaveAttribute("aria-pressed", "false");
    s.expect(Locator.text("2 things to decide", { exact: false })).toExist();

    // Server error on AnswerQuestion reverts pressed state, announces reason, and emits Outdated.
    s.click(twoBtn).fail(AnswerQuestion, new Error("The question has changed"));
    s.emitted({ _tag: "Outdated" })
      .expectExact(
        Announce.make({
          words: "Not answered: The question has changed",
          shown: true,
        }),
      )
      .resolve(Announce, Component.noop);
    s.expect(twoBtn).toHaveAttribute("aria-pressed", "false");

    // Clicking page/question opens its page.
    s.click(HtmlLocator.role("button", { name: "Which bags are coming?" })).emitted({
      _tag: "Opened",
      pageKey: BOAT,
      target: "bags",
      thread: null,
    });

    // When showing Goals alone, Chat radio displays "1 thread for you" badge.
    s.props(summaryProps({ shows: "goals" }));
    s.expect(Locator.attr("aria-label", "1 thread for you")).toExist();

    // A held question whose `left: true` shows "Off your list" description and disables its choices.
    s.props(
      summaryProps({
        goals: [
          {
            ...goals[0],
            questions: [
              { ...goals[0].questions[0], left: true },
              goals[0].questions[1],
            ],
          },
        ],
      }),
    );
    s.expect(
      HtmlLocator.role("button", { name: "Which boat home on Sunday?" }),
    ).toHaveAttribute("aria-description", "Off your list");
    s.expect(lateBtn).toHaveAttribute("disabled", "");
    s.expect(twoBtn).toHaveAttribute("disabled", "");
  });

  // 2. Story: Narrowed hides "Both" (mapping both -> goals), Reached switches goals -> chat.
  storyTest(Summary, summaryProps({ shows: "both" }), (s) => {
    s.shared(ChatNews, emptyChatNews);
    s.send({ _tag: "Narrowed", narrow: true }).expectNone();
    assert.equal(s.model.narrow, true);
    s.send({ _tag: "Reached" }).emitted({ _tag: "Shows", shows: "chat" });
  });
});

// ---------- 6. Summary Chat (`Messages`): ordering, Main, New thread, Resolve + 8s TestClock, agent resolve, refusal/undo ----------

const messagesProps = (overrides = {}) => ({
  widget: "fleet",
  shown: LIST,
  asks: 0,
  held: false,
  glide: 0,
  linked: ["squirrels"],
  hidden: false,
  wide: false,
  ...overrides,
});

test("Messages orders Main -> your turn -> unread -> rest, steps with 'for you', starts Main/New thread, and shows Draft", () => {
  const tFour = talk("asked-3", "four?", {
    turn: "user",
    unread: true,
    at: "2026-12-30T18:59:00Z",
    latest: "Now or later?",
    mine: false,
    alone: false,
  });
  const tOne = talk("asked-0", "one?", {
    turn: "user",
    unread: true,
    at: "2026-12-30T18:56:00Z",
    latest: "Which way?",
    mine: false,
    alone: false,
  });
  const tTwo = talk("asked-1", "two?", {
    unread: true,
    at: "2026-12-30T18:57:00Z",
    latest: "Done.",
    mine: false,
    alone: false,
  });
  const tThree = talk("asked-2", "three?", {
    at: "2026-12-30T18:55:00Z",
  });
  const reading = talksReading([tOne, tTwo, tThree, tFour]);

  sceneTest(Messages, messagesProps(), (s) => {
    s.shared(ScopeBindings, {});
    s.shared(AdvertisesKeys, true);
    s.shared(Talks, talksReading([]));
    s.shared(HasNewThreadDraft, false);
    ackMounts(s);

    // Arriving threads populate standing order: Main, four?, one?, two?, three?.
    s.shared(Talks, reading);
    resolveCmd(s, "FleetMessages.atEnd");
    const names = () =>
      s
        .all(
          Locator.inside(
            Locator.className("lf-fleet-talk"),
            Locator.className("lf-row-main"),
          ),
        )
        .map((n) => Locator.textOf(n));
    assert.deepEqual(names(), ["Main", "four?", "one?", "two?", "three?"]);
    s.expect(Locator.text("Your turn", { exact: false })).toHaveCount(2);

    // "3 for you" button opens `four?` (first unread question).
    const forYou = HtmlLocator.role("button", { name: "3 for you" });
    s.click(forYou)
      .expectExact(OpenThread.make({ thread: "asked-3", part: "reply" }))
      .resolve(OpenThread, Component.noop);

    // New thread button toggles box and displays "Draft" badge when closed with unsent draft.
    s.click(HtmlLocator.role("button", { name: "New thread" }));
    resolveCmd(s, "FleetMessages.focusBox");
    s.expect(HtmlLocator.role("button", { name: "Close" })).toExist();
    s.shared(HasNewThreadDraft, true);
    s.click(HtmlLocator.role("button", { name: "Close" })).resolve(
      Focus,
      Component.noop,
    );
    s.expect(HtmlLocator.role("button", { name: /New thread.*Draft/ })).toExist();
  });

  // Story: Asked(starts: false) anchors to chat:main; Asked(starts: true) starts unanchored;
  //        WantedNext cycles four? -> one? -> two?.
  storyTest(Messages, messagesProps(), (s) => {
    s.shared(Talks, talksReading([]));
    s.shared(HasNewThreadDraft, false);
    s.shared(Talks, reading);
    resolveCmd(s, "FleetMessages.atEnd");

    s.send({ _tag: "Asked", starts: false, text: "what holds?", attempt: "m1" })
      .expectExact(
        ThreadAction.make({
          action: {
            kind: "start",
            text: "what holds?",
            attempt: "m1",
            item: "chat:main",
          },
        }),
      )
      .resolve(ThreadAction, Component.noop);

    s.send({ _tag: "Asked", starts: true, text: "barn camera?", attempt: "m2" })
      .expectExact(
        ThreadAction.make({
          action: { kind: "start", text: "barn camera?", attempt: "m2" },
        }),
      )
      .resolve(ThreadAction, Component.noop);

    // Opening `four?` and clicking `for you` advances to `one?`, then `two?`.
    s.send({ _tag: "Reached", token: 1, thread: "asked-3", named: false })
      .emitted({ _tag: "Showed", shown: "asked-3" })
      .emitted({ _tag: "Reached" });
    resolveCmd(s, "FleetMessages.showRow");
    resolveCmd(s, "FleetMessages.stayInBox");
    s.send({ _tag: "WantedNext", writes: true })
      .expectExact(OpenThread.make({ thread: "asked-0", part: "reply" }))
      .resolve(OpenThread, Component.noop);
  });
});

test("Messages handles Resolve/Undo/Reopen/Search, external resolve, agent-resolved visibility, goal link, and refusal/undo return", () => {
  const tMerge = talk("asked-0", "did it merge?", {
    about: { item: "squirrels", label: "Keep squirrels off" },
  });
  const tBracket = talk("asked-1", "which bracket fits?");

  // 1. Resolve returns to list with undo notice, Reopen/Undo restores it, resolved filter matches.
  sceneTest(Messages, messagesProps(), (s) => {
    s.shared(ScopeBindings, {});
    s.shared(AdvertisesKeys, true);
    s.shared(Talks, talksReading([]));
    s.shared(HasNewThreadDraft, false);
    ackMounts(s);

    s.shared(Talks, talksReading([tMerge, tBracket]));
    resolveCmd(s, "FleetMessages.atEnd");

    const resolveBtn = Locator.inside(
      Locator.className("lf-fleet-talk-offer"),
      HtmlLocator.role("button", { name: "Resolve" }),
    );
    const firstResolve = Locator.make("first resolve", (r) => {
      const found = Locator.all(r, resolveBtn);
      return found.length ? [found[0]] : [];
    });
    // Double-click guard ignores clickCount > 1.
    s.fire(firstResolve, "click", { clickCount: 2 }).expectIgnored();

    // Resolving first thread emits ThreadAction(resolve: true) + EndNotice + ShowRow and shows Undo status.
    s.click(firstResolve);
    s.resolve(ThreadAction, Component.noop);
    resolveCmd(s, "FleetMessages.showRow", Component.noop, {
      key: "asked-1",
      land: true,
    });
    s.keepPending(s.pending[0].command); // EndNotice
    s.expect(HtmlLocator.role("status")).toHaveText(/Resolved “did it merge\?”/);
    s.click(HtmlLocator.role("button", { name: "Undo" })).resolve(
      ThreadAction,
      Component.noop,
    );
    resolveCmd(s, "FleetMessages.showRow", Component.noop, {
      key: "asked-0",
      land: true,
    });
    s.expect(HtmlLocator.role("status")).toHaveCount(0);
    // Settle the kept EndNotice timer.
    resolveCmd(s, "FleetMessages.endNotice", { _tag: "EndedNotice", of: 1 });
  });

  // 2. Story: external resolve keeps open thread open; agent-resolved stays until read;
  //    agent-opened-and-resolved goes straight to Resolved; held thread waits for Settled;
  //    refused/undone first message returns to LIST + StayInBox (and starting: true for New thread).
  storyTest(Messages, messagesProps({ held: true }), (s) => {
    const agentClosed = talk("done-1", "Reloaded plugin 1", {
      open: false,
      unread: true,
      written: 0,
      finished: false,
      closed: NOW,
    });
    const agentResolvedRead = talk("asked-0", "did it merge?", {
      open: false,
      unread: true,
      written: 1,
      finished: false,
      closed: NOW,
    });
    const openFeeders = talk("feeders", "Two feeders are empty.", {
      open: true,
      unread: true,
      written: 0,
    });

    s.shared(Talks, talksReading([]));
    s.shared(HasNewThreadDraft, false);
    s.shared(
      Talks,
      talksReading([agentClosed, agentResolvedRead, openFeeders, tBracket]),
    );
    resolveCmd(s, "FleetMessages.atEnd");
    // Agent-opened-and-resolved (`written: 0`) is NOT in standing; agent-resolved with
    // unread user thread (`asked-0`) IS still in standing until read!
    assert.equal(s.model.standing.includes("done-1"), false);
    assert.equal(s.model.standing.includes("asked-0"), true);
    assert.equal(s.model.standing.includes("feeders"), true);

    // Once user reads `asked-0` (`unread: false`), and `feeders` is resolved while `held: true`:
    // `held` keeps both in standing until `Settled`!
    s.shared(
      Talks,
      talksReading([
        agentClosed,
        { ...agentResolvedRead, unread: false },
        { ...openFeeders, open: false, closed: NOW },
        tBracket,
      ]),
    );
    resolveCmd(s, "FleetMessages.atEnd");
    assert.equal(s.model.standing.includes("feeders"), true);
    s.send({ _tag: "Settled" }).expectNone();
    assert.deepEqual(s.model.standing, ["asked-1"]);

    // Open `asked-1`, then resolve it externally in another tab: `shown` stays `"asked-1"`.
    s.send({ _tag: "Reached", token: 1, thread: "asked-1", named: false })
      .emitted({ _tag: "Showed", shown: "asked-1" })
      .emitted({ _tag: "Reached" });
    resolveCmd(s, "FleetMessages.showRow");
    s.shared(
      Talks,
      talksReading([{ ...tBracket, open: false, finished: true, closed: NOW }]),
    );
    resolveCmd(s, "FleetMessages.atEnd");
    assert.equal(s.model.shown, "asked-1");

    // Refused/undone New thread (`asked-1` vanishes while `newThreadDraft: true`): returns to LIST,
    // sets `starting: true`, and issues StayInBox!
    s.shared(HasNewThreadDraft, true);
    s.shared(Talks, talksReading([]));
    s.emitted({ _tag: "Showed", shown: LIST });
    resolveCmd(s, "FleetMessages.atEnd");
    resolveCmd(s, "FleetMessages.stayInBox");
    assert.equal(s.model.shown, LIST);
    assert.equal(s.model.starting, true);
  });

  // 3. Scene: `.lf-fleet-about` links to goal when linked, and resolved toggle + search filters & reopens settled threads.
  sceneTest(
    Messages,
    messagesProps({ shown: "asked-0", linked: ["squirrels"] }),
    (s) => {
      s.shared(ScopeBindings, {});
      s.shared(AdvertisesKeys, true);
      s.shared(
        Talks,
        talksReading([tMerge, { ...tBracket, open: false, closed: NOW }]),
      );
      s.shared(HasNewThreadDraft, false);
      ackMounts(s);
      s.expect(Locator.className("lf-fleet-about")).toHaveText("Keep squirrels off");
      s.expect(Locator.className("lf-fleet-about")).toHaveAttribute(
        "href",
        "#fleet:squirrels",
      );
    },
  );

  sceneTest(Messages, messagesProps(), (s) => {
    s.shared(ScopeBindings, {});
    s.shared(AdvertisesKeys, true);
    s.shared(
      Talks,
      talksReading([
        tMerge,
        { ...tBracket, open: false, finished: true, closed: NOW },
        talk("done-2", "Check roof hatch", {
          open: false,
          finished: true,
          closed: NOW,
        }),
      ]),
    );
    s.shared(HasNewThreadDraft, false);
    ackMounts(s);

    // Toggle Resolved open, search by query, and confirm only the matched resolved thread remains.
    s.click(HtmlLocator.role("button", { name: /Resolved/ }));
    const resolvedFind = HtmlLocator.role("searchbox", {
      name: "Find a resolved thread",
    });
    s.expect(resolvedFind).toHaveCount(1);
    s.type(resolvedFind, "bracket");
    const resolvedRows = Locator.attr("data-lf-resolved", "");
    s.expect(resolvedRows).toHaveCount(1);
    s.expect(resolvedRows).toHaveText(/which bracket fits\?/);
  });

  // 4. Scene: open resolved thread exposes Reopen button and emits resolve: false.
  sceneTest(Messages, messagesProps({ shown: "asked-1" }), (s) => {
    s.shared(ScopeBindings, {});
    s.shared(AdvertisesKeys, true);
    s.shared(
      Talks,
      talksReading([tMerge, { ...tBracket, open: false, finished: true, closed: NOW }]),
    );
    s.shared(HasNewThreadDraft, false);
    ackMounts(s);

    s.click(HtmlLocator.role("button", { name: "Reopen" }));
    const reopen = s.pending.find(({ command }) => command.name === ThreadAction.key);
    assert.deepEqual(reopen?.command.args, {
      action: { kind: "resolve", thread: "asked-1", resolved: false },
    });
    s.resolve(ThreadAction, Component.noop);
    resolveCmd(s, "FleetMessages.showRow", Component.noop, {
      key: "asked-1",
      land: false,
    });
  });
});

test("HtmlPlay exercises real talksAtom, DraftWords, and Messages EndNotice 8s TestClock timer", async () => {
  const makeThread = (
    id,
    { title, turns, anchor = null, leading = null, resolved = null, unread = [] },
  ) => {
    const msgs = turns.map(([turnId, author, text, ts]) => ({
      id: turnId,
      kind: turnId === id ? "comment" : "reply",
      author,
      text,
      ts,
    }));
    const fullTurns = turns.map(([turnId, author, text, ts], idx) => ({
      id: turnId,
      body: { text },
      author,
      ts,
      edited: null,
      withdrawing: false,
      content_version: `v${idx + 1}`,
    }));
    return {
      key: id,
      id,
      resolved,
      unread,
      title,
      anchor,
      leading,
      tasks: [],
      workflows: [],
      msgs,
      root: fullTurns[0],
      turns: fullTurns,
    };
  };

  // Six real-shaped threads covering every talksAtom rule:
  // - Main (chat:main anchor),
  // - User-turn question (`t-ask`, unread + leading.next_actor="user"),
  // - Unread thread with unsent draft words (`t-draft`, verified through real DraftWords atom),
  // - Agent-resolved unread thread the user wrote in (`t-agent-res`, stays open until read),
  // - Agent-opened-and-resolved (`t-agent-only`, written=0 -> goes straight to Resolved),
  // - User-resolved (`t-user-res`, goes straight to Resolved).
  const reading = {
    phase: "ready",
    threads: [
      makeThread("t-main", {
        title: "Main",
        anchor: { item: "chat:main", shown: { label: "Main" } },
        turns: [["t-main", "user", "what holds?", "2026-12-30T18:50:00Z"]],
      }),
      makeThread("t-draft", {
        title: "is the barn camera on?",
        unread: ["t-draft-r1"],
        turns: [
          ["t-draft", "user", "is the barn camera on?", "2026-12-30T18:51:00Z"],
          ["t-draft-r1", "agent", "Checking now.", "2026-12-30T18:54:00Z"],
        ],
      }),
      makeThread("t-ask", {
        title: "which bracket fits?",
        unread: ["t-ask-r1"],
        leading: { next_actor: "user", state: "waiting" },
        turns: [
          ["t-ask", "user", "which bracket fits?", "2026-12-30T18:52:00Z"],
          ["t-ask-r1", "agent", "Wood or steel?", "2026-12-30T18:55:00Z"],
        ],
      }),
      makeThread("t-agent-res", {
        title: "did it merge?",
        unread: ["t-agent-res-r1"],
        resolved: { author: "agent", ts: "2026-12-30T18:56:00Z" },
        turns: [
          ["t-agent-res", "user", "did it merge?", "2026-12-30T18:50:00Z"],
          ["t-agent-res-r1", "agent", "Yes, at noon.", "2026-12-30T18:56:00Z"],
        ],
      }),
      makeThread("t-agent-only", {
        title: "Reloaded plugin 1",
        unread: ["t-agent-only"],
        resolved: { author: "agent", ts: "2026-12-30T18:57:00Z" },
        turns: [["t-agent-only", "agent", "Reloaded plugin 1", "2026-12-30T18:57:00Z"]],
      }),
      makeThread("t-user-res", {
        title: "old note",
        unread: ["t-user-res-r1"],
        resolved: { author: "user", ts: "2026-12-30T18:58:00Z" },
        turns: [
          ["t-user-res", "user", "old note", "2026-12-30T18:49:00Z"],
          ["t-user-res-r1", "agent", "Noted.", "2026-12-30T18:57:30Z"],
        ],
      }),
    ],
    drafted: new Map([["t-draft", "and the oak's?"]]),
    open: null,
    composing: null,
    commentable: true,
  };
  const actions = [];
  const docServices = Context.pick(
    Errors,
    Notifications,
    EditorSessions,
  )(documentContextFor(document));
  const layer = Layer.mergeAll(
    Layer.succeed(AtomRegistry.AtomRegistry, documentRuntime.registry),
    Layer.succeedContext(docServices),
    Layer.effectDiscard(
      provideDocumentTestLayer(
        Layer.succeed(ThreadActions, { readThreads: () => reading }),
      ),
    ),
    ThreadAction.toLayer((args) => {
      actions.push(args);
      return Effect.succeed("admitted");
    }),
  );
  await playTest(
    Messages,
    messagesProps(),
    (play) =>
      Effect.gen(function* () {
        yield* TestHost.settle;
        // Real talksAtom orders Main -> Your turn -> unread newest-first (agent-resolved unread,
        // then unread with real DraftWords), and excludes agent-only-resolved + user-resolved into Resolved 2.
        play.root.send({ _tag: "Settled" });
        yield* TestHost.settle;
        assert.deepEqual(play.root.model().standing, [
          "t-ask",
          "t-agent-res",
          "t-draft",
        ]);
        yield* play.expect(Locator.className("lf-fleet-talk")).toHaveCount(4);
        yield* play
          .expect(Locator.attr("data-lf-key", "t-ask"))
          .toHaveText(/which bracket fits\?.*Your turn/);
        yield* play
          .expect(Locator.attr("data-lf-key", "t-draft"))
          .toHaveText(/is the barn camera on\?.*Draft.*and the oak's\?/);
        yield* play
          .expect(Locator.attr("data-lf-key", "t-agent-res"))
          .toHaveText(/did it merge\?/);
        yield* play.expect(Locator.attr("data-lf-band", "")).toHaveText("Resolved2");

        // Resolve `t-ask`: undo banner shows immediately, stays at 7s, clears at 8s.
        play.root.send({ _tag: "Resolved", thread: "t-ask", resolved: true });
        yield* TestHost.settle;
        assert.equal(play.root.model().undo?.thread, "t-ask");
        assert.equal(actions.length, 1);

        yield* TestClock.adjust("7 seconds");
        yield* TestHost.settle;
        assert.equal(play.root.model().undo?.thread, "t-ask");

        yield* TestClock.adjust("1 second");
        yield* TestHost.settle;
        assert.equal(play.root.model().undo, null);
      }),
    { layer },
  );
});

// ---------- 7. Exhaustive Story.explore state-space invariants across Fleet, Summary, and Messages ----------

test("Story.explore: Fleet Sweep bounds, focusSeq monotonicity, and transition invariants", () => {
  const p1 = "a".repeat(32);
  const p2 = "b".repeat(32);
  const pages = fleetPages(
    rawPage(p1, "Cut the film", { questions: ["q1"] }),
    rawPage(p2, "Mount the poles", {
      step: { kind: "awaiting_user", since: null },
    }),
  );
  const explored = Story.explore(Fleet, fleetProps(), {
    shared: [
      [FleetKept, defaultFleetKept],
      [FleetLivePages, pages],
      [FleetThreads, {}],
      [ChatNews, emptyChatNews],
    ],
    messages: [
      { _tag: "SelectPage", pageKey: p1, target: null, thread: null },
      { _tag: "ShowSummary" },
      { _tag: "StepPage", delta: 1, enter: false },
      { _tag: "SetGroup", group: "repo" },
      { _tag: "SetGroup", group: "attention" },
      { _tag: "SetSearch", query: "film" },
      { _tag: "ClearFilter" },
      { _tag: "ToggleRailOverlay", open: null },
      { _tag: "ToggleSection", section: "parked" },
      { _tag: "PopoverToggled", key: p1, open: true },
      { _tag: "PopoverToggled", key: p1, open: false },
      { _tag: "TogglePark", key: `session-${p1}` },
      { _tag: "ToggleSweep" },
      { _tag: "StepSweep", delta: 1 },
      { _tag: "PointerInRail", inside: true },
      { _tag: "PointerInRail", inside: false },
      { _tag: "OpenComposer" },
      { _tag: "CloseComposer" },
      { _tag: "SendLaunch", prompt: PROMPT, attempt: "a1" },
      { _tag: "DismissOverlayOrSearch" },
    ],
    commands: [
      [Focus, { success: () => [Component.noop] }],
      [ScrollIntoView, { success: () => [Component.noop] }],
      [RecordAction, { success: () => ["admitted", "refused", "unrecorded"] }],
      [{ name: "Fleet.focusSearch" }, { success: () => [Component.noop] }],
      [
        { name: "Fleet.dateLaunch" },
        {
          success: ({ attempt, prompt }) => [
            { _tag: "LaunchReady", attempt, asked: NOW, prompt },
          ],
        },
      ],
      [{ name: keepCmd({}).name }, { success: () => [Component.noop] }],
    ],
    transition: ({ before, after }) => {
      assert.ok(after.focusSeq >= before.focusSeq, "focusSeq must not decrease");
    },
    invariant: ({ model }) => {
      if (model.sweep !== null) {
        assert.ok(model.sweep.stops.length > 0);
        assert.ok(
          model.sweep.index >= 0 && model.sweep.index < model.sweep.stops.length,
          "sweep index stays within stops bounds",
        );
      }
    },
    depth: 3,
    states: 15_000,
  });
  assert.ok(explored.states > 200, `explored ${explored.states} Fleet states`);
});

test("Story.explore: Summary choice toggle, error rollback, and narrow-switch invariants", () => {
  const BOAT = "a".repeat(32);
  const qKey = `${BOAT}:widget:sail`;
  const props = {
    widget: "fleet",
    source: "fleet-order",
    goals: [
      {
        id: "trip",
        title: "Sunday’s boat",
        says: "Two choices.",
        questions: [
          {
            key: qKey,
            pageKey: BOAT,
            pageTitle: "Sunday’s boat",
            item: "widget:sail",
            label: "Which boat?",
            target: "boat",
            thread: null,
            offer: {
              choices: [
                { id: "two", name: "The 2 pm", recommended: false },
                { id: "late", name: "The 5:30", recommended: true },
              ],
              reading: "r1",
            },
            left: false,
          },
        ],
      },
    ],
    shows: "both",
    thread: LIST,
    at: 0,
    held: true,
    glide: 0,
  };
  const explored = Story.explore(Summary, props, {
    shared: [[ChatNews, emptyChatNews]],
    messages: [
      { _tag: "Answered", key: qKey, choice: "two" },
      { _tag: "Answered", key: qKey, choice: "late" },
      { _tag: "Listed" },
      { _tag: "PickedShows", shows: "goals" },
      { _tag: "PickedShows", shows: "chat" },
      { _tag: "Narrowed", narrow: true },
      { _tag: "Narrowed", narrow: false },
      { _tag: "WantedMain" },
      { _tag: "Reached" },
      { _tag: "OpenedQuestion", pageKey: BOAT, target: "boat", thread: null },
    ],
    commands: [
      [
        AnswerQuestion,
        {
          success: () => [Component.noop],
          error: () => [new Error("changed")],
        },
      ],
      [Announce, { success: () => [Component.noop] }],
    ],
    transition: ({ before, message, after }) => {
      if (message._tag === "NotAnswered") {
        assert.equal(after.given[message.key], undefined, "NotAnswered clears given");
      }
      if (
        message._tag === "Answered" &&
        before.given[qKey]?.choice === message.choice
      ) {
        assert.equal(after.given[qKey]?.choice, null, "repeat press clears choice");
      }
    },
    depth: 4,
    states: 15_000,
  });
  assert.ok(explored.states > 80, `explored ${explored.states} Summary states`);
});

test("Story.explore: Messages never resolves Main, clears query on toggle, and guards stale EndNotice", () => {
  const mainTalk = talk("t-main", "Main", {
    about: { item: "chat:main", label: "Main" },
  });
  const t1 = talk("t-1", "one?", { turn: "user", unread: true });
  const t2 = talk("t-2", "two?", { unread: true });
  const explored = Story.explore(Messages, messagesProps(), {
    shared: [
      [Talks, talksReading([mainTalk, t1, t2], { main: mainTalk })],
      [HasNewThreadDraft, false],
    ],
    messages: [
      { _tag: "Picked", shown: "t-1", writes: true },
      { _tag: "WantedNext", writes: true },
      { _tag: "WantedList" },
      { _tag: "WantedMain" },
      { _tag: "ToggledStarting" },
      { _tag: "Resolved", thread: "t-main", resolved: true },
      { _tag: "Resolved", thread: "t-1", resolved: true },
      { _tag: "Resolved", thread: "t-1", resolved: false },
      { _tag: "EndedNotice", of: 999 },
      { _tag: "ToggledResolved" },
      { _tag: "Sought", query: "one" },
      { _tag: "Settled" },
    ],
    commands: [
      [OpenThread, { success: () => [Component.noop] }],
      [ThreadAction, { success: () => [Component.noop] }],
      [Focus, { success: () => [Component.noop] }],
      [{ name: "FleetMessages.showRow" }, { success: () => [Component.noop] }],
      [{ name: "FleetMessages.focusBox" }, { success: () => [Component.noop] }],
      [
        { name: "FleetMessages.endNotice" },
        { success: ({ of }) => [{ _tag: "EndedNotice", of }] },
      ],
    ],
    transition: ({ before, message, after }) => {
      if (message._tag === "Resolved" && message.thread === "t-main") {
        assert.deepEqual(after, before, "Main thread can never be resolved");
      }
      if (message._tag === "ToggledResolved") {
        assert.equal(after.query, "", "ToggledResolved clears search query");
      }
      if (
        message._tag === "EndedNotice" &&
        before.undo &&
        before.undo.of !== message.of
      ) {
        assert.deepEqual(
          after.undo,
          before.undo,
          "stale EndNotice never clears a newer undo banner",
        );
      }
    },
    depth: 3,
    states: 15_000,
  });
  assert.ok(explored.states > 200, `explored ${explored.states} Messages states`);
});
