/* `<lf-fleet>`, `Summary`, and `Messages` state-machine, view, `HtmlPlay`,
   and `Story.explore` tests. Real-browser layout, iframe/scroll, SSE, live cross-page
   answering, chat keyboard, and engine checks live in `tests/e2e/browser/fleet.spec.ts`. */
import assert from "node:assert/strict";
import test from "node:test";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator, Story, TestHost } from "effect/ui/testing";
import {
  AtomRegistry,
  Component,
  Effect,
  HtmlCommand,
  Layer,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { clearDraft, replyContext, saveDraft } from "/runtime/records/drafts.js";
import { servedState, servedThread } from "../served.mjs";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import {
  Announce,
  AnswerQuestion,
  Focus,
  RecordAction,
  OpenThread,
  PrimaryThreadView,
  ThreadAction,
} from "/runtime/leaf.js";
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
  ChatOpened,
  ChatThreads,
  Messages,
} from "../../packages/fleet/widgets/messages.js";
import { playTest, sceneTest, storyTest } from "./effect-test.mjs";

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
    opened = true,
  } = {},
) => ({
  page_key: key,
  url: `http://127.0.0.1:41001/api/samples/${key}/`,
  title,
  claim_session: session ?? `session-${key}`,
  session_name: name,
  session_cwd: cwd ?? `/Users/max/workspace/aviary.${key.slice(0, 4)}`,
  turn: null,
  agent: "Claude",
  opened,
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
  summaryThread: null,
  finishedOpen: true,
  quietOpen: false,
  strandedOpen: false,
  putOffOpen: false,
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
    defer: unitMap(),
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
  s.shared(ChatOpened, null);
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
  s.shared(ChatOpened, null);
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
      spec: args.spec,
      says: args.says,
    }),
    expectedArgs,
  );

const keepCmd = (patch, id = "fleet") =>
  FleetKept.set({ id }, { ...defaultFleetKept, ...patch });

const thread = (key, name, overrides = {}) => ({
  key,
  name,
  settled: false,
  resolved: false,
  waits: false,
  unread: false,
  drafted: false,
  agent: null,
  line: null,
  about: null,
  at: NOW,
  ...overrides,
});

const chatReading = (threads = [], { ready = true, opened = null } = {}) => ({
  ready,
  opened,
  threads,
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
    state: "pushed",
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
          change(long, { added: 12, removed: 3, state: "landed" }),
          change(null, { path: `${home}/leaf.trial`, added: 5 }),
        ],
      }),
      running("solo", "Survey", {
        changes: [change("survey", { added: 3, removed: 1, state: "landed" })],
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
    const head = Locator.attr("data-lf-fleet-row", "session");
    s.expect(Locator.inside(head, Locator.className("lf-fleet-sub-end"))).toHaveText(
      "+1,682 −283",
    );
    // Landed-only solo session falls back to <lf-age> (no line counts).
    s.expect(Locator.inside(rowBtn("Survey notes"), Locator.tag("lf-age"))).toHaveCount(
      1,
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
    assert.equal(s.model.search, null);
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

  // 1. Unanswered launches stand newest first with "Starting", no empty notice, and no button.
  sceneTest(Fleet, fleetProps({ state: launches }), (s) => {
    setupFleetScene(s, { pages: [] });
    s.expect(Locator.className("lf-fleet-list-empty")).toHaveCount(0);
    const reqRows = s
      .all(Locator.className("lf-fleet-request"))
      .map((node) => Locator.textOf(node));
    assert.equal(reqRows.length, 2);
    assert.match(reqRows[0], /^Reword the docs.*Starting/);
    assert.match(reqRows[1], new RegExp(`^${PROMPT}.*Starting`));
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

  // 3. A launch that started a session goes on in its row under New, with nothing to
  //    press, and yields to the session's page, which stands there until the user has
  //    opened it. Until the page does, the folded Sessions without a page lists the
  //    session too, for the user to ask one that never takes its page.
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
          line: "Claude Code is starting on this",
          failed: false,
          session: "flake",
        },
      },
    },
    sessions: { agent: null, sessions: [running("flake", PROMPT)] },
  });
  sceneTest(Fleet, startedProps, (s) => {
    setupFleetScene(s, { pages: [] });
    const unpaged = HtmlLocator.role("button", { name: /^Sessions without a page/ });
    s.expect(unpaged).toHaveCount(1);
    const starting = Locator.className("lf-fleet-request");
    s.expect(starting).toHaveText(new RegExp(`^${PROMPT}.*Claude Code is starting`));
    s.expect(rowBtn(PROMPT)).toHaveCount(0);
    s.expect(HtmlLocator.role("button", { name: "Ask for a page" })).toHaveCount(0);

    const listed = (opened) =>
      s.shared(
        FleetLivePages,
        fleetPages(
          rawPage("f".repeat(32), "Bench flake", {
            session: "flake",
            state: "running",
            detail: "Claude Code is starting on this",
            opened,
          }),
        ),
      );
    const band = (label) =>
      Locator.make(`${label} band`, (root) =>
        Locator.elements(root).filter(
          (node) =>
            (node.attrs.class ?? "").includes("lf-fleet-band ") &&
            Locator.textOf(node).startsWith(label),
        ),
      );
    listed(false);
    s.expect(starting).toHaveCount(0);
    s.expect(unpaged).toHaveCount(0);
    s.expect(band("New")).toHaveText(/Bench flake.*Claude Code is starting on this/);
    listed(true);
    s.expect(band("New")).toHaveCount(0);
    s.expect(band("Running")).toHaveText(/Bench flake/);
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
    }).resolve(HtmlCommand.ScrollIntoView, { found: true });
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
      .resolve(HtmlCommand.Focus, { found: true })
      .resolve(HtmlCommand.ScrollIntoView, { found: true });
    assert.equal(s.model.selectedKey, poles);

    s.send({ _tag: "StepPage", delta: -1, enter: false })
      .resolve(HtmlCommand.Focus, { found: true })
      .resolve(HtmlCommand.ScrollIntoView, { found: true });
    assert.equal(s.model.selectedKey, cut);
  });
});

test("an open menu keeps what it opened with, and what has gone since does nothing", () => {
  const poles = "d".repeat(32);
  const baffles = "b".repeat(32);
  const prose = { session: "prose", name: "Campaign: prose" };
  const asking = (...questions) =>
    rawPage(poles, "Mount the poles", { questions, ...prose });
  sceneTest(Fleet, fleetProps(), (s) => {
    setupFleetScene(s, { pages: fleetPages(asking("Which bolt?", "Which gate?")) });
    const pop = popoverFor("Mount the poles");
    const presses = () =>
      s
        .all(Locator.inside(pop, Locator.tag("button")))
        .map((press) => [Locator.textOf(press), press.attrs.disabled === ""]);
    s.fire(pop, "toggle", { open: true });

    // One question is answered elsewhere, and the session opens a second page.
    s.shared(
      FleetLivePages,
      fleetPages(asking("Which gate?"), rawPage(baffles, "Fit the baffles", prose)),
    );
    assert.deepEqual(presses(), [
      ["↳Which bolt?Answer", true],
      ["↳Which gate?Answer", false],
      ["End session", false],
    ]);

    // Shut, the row catches up.
    s.fire(pop, "toggle", { open: false });
    assert.deepEqual(presses(), [
      ["↳Which gate?Answer", false],
      ["Close page", false],
    ]);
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
      spec: { verb: "end", detail: { session: "prose", title: "Campaign: prose" } },
      says: "Ended Campaign: prose and its 2 pages",
    });
    s.expectExact(
      RecordAction.make({
        verb: "end",
        detail: {
          request: `prose@${NOW}`,
          asked: NOW,
          session: "prose",
          title: "Campaign: prose",
        },
        summary: "Ended Campaign: prose and its 2 pages",
      }),
    ).resolve(RecordAction, Component.noop);

    s.send({ _tag: "ClosePage", pageKey: poles });
    resolveDateRequest(s, {
      subject: poles,
      spec: { verb: "close", detail: { page_key: poles, title: "Mount the poles" } },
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
    s.expect(Locator.attr("data-lf-fleet-row", "session")).toHaveCount(0);
    s.expect(rowBtn("Mount the poles")).toHaveText(/Close requested/);
    const endBtn = popAct("Mount the poles", "End session");
    s.expect(endBtn).toHaveAttribute("aria-disabled", false);
    s.click(endBtn);
    resolveDateRequest(s, {
      subject: "prose",
      spec: { verb: "end", detail: { session: "prose", title: "Mount the poles" } },
      says: "Ended Mount the poles",
    });
    s.resolve(RecordAction, Component.noop);

    // Once end is recorded, row shows "Ending" and keeps it after leaving sidebar.
    s.props(
      fleetProps({
        state: {
          ...closeState,
          end: unitMap({
            [`prose@${NOW}`]: {
              request: `prose@${NOW}`,
              asked: NOW,
              session: "prose",
              title: "Mount the poles",
            },
          }),
        },
      }),
    );
    s.expect(rowBtn("Mount the poles")).toHaveText(/Ending/);
  });
});

test("the × on a finished session's row ends it, as End session does", () => {
  const baffles = "b".repeat(32);
  const key = `session-${baffles}`;
  const title = "Fit the baffles";
  const order = {
    goals: [],
    order: [
      {
        session: key,
        title,
        why: "all 14 fitted",
        finished: true,
        turn: null,
        waiting: { questions: [], unread: [] },
      },
    ],
  };
  const pages = fleetPages(rawPage(baffles, title, { state: "idle" }));
  const detail = { session: key, title };
  const says = `Ended ${title}`;
  const ending = { request: `${key}@${NOW}`, asked: NOW, ...detail };
  const cross = Locator.className("lf-fleet-end-btn");
  sceneTest(Fleet, fleetProps({ order }), (s) => {
    setupFleetScene(s, { pages });
    s.expect(rowBtn(title)).toHaveText(/all 14 fitted/);
    s.click(cross);
    resolveDateRequest(s, { subject: key, spec: { verb: "end", detail }, says });
    s.expectExact(
      RecordAction.make({ verb: "end", detail: ending, summary: says }),
    ).resolve(RecordAction, Component.noop);

    const state = { end: unitMap({ [ending.request]: ending }) };
    s.props(fleetProps({ order, state }));
    s.expect(rowBtn(title)).toHaveText(/Ending/);
    s.expect(cross).toHaveAttribute("aria-disabled", "true");
    s.expect(popAct(title, "End session")).toHaveAttribute("aria-disabled", "true");
  });
});

test("an ended session's row holds its place until the reader leaves the sidebar", () => {
  const first = "b".repeat(32);
  const second = "c".repeat(32);
  const place = (key, title) => ({
    session: `session-${key}`,
    title,
    why: "merged",
    finished: true,
    turn: null,
    waiting: { questions: [], unread: [] },
  });
  const order = {
    goals: [],
    order: [place(first, "Fit the baffles"), place(second, "Mount the poles")],
  };
  const pages = fleetPages(
    rawPage(first, "Fit the baffles", { state: "idle" }),
    rawPage(second, "Mount the poles", { state: "idle" }),
  );
  sceneTest(Fleet, fleetProps({ order }), (s) => {
    setupFleetScene(s, { pages });
    const rows = () =>
      s
        .all(Locator.className("lf-fleet-row"))
        .map((row) => Locator.textOf(row))
        .filter((text) => /baffles|poles/.test(text));
    const crosses = () => s.all(Locator.className("lf-fleet-end-btn")).length;
    const rail = Locator.className("lf-fleet-rail");
    assert.equal(crosses(), 2);
    s.fire(rail, "pointerenter", { pointerType: "mouse" });

    // The first session ends: its page is held by nobody, and then no longer listed.
    const [, poles] = pages;
    const unheld = fleetPages(
      rawPage(first, "Fit the baffles", { state: "idle", presence: "gone" }),
    );
    for (const listed of [[...unheld, poles], [poles]]) {
      s.shared(FleetLivePages, listed);
      assert.equal(rows().length, 2);
      assert.match(rows()[0], /Fit the baffles.*Gone/);
      assert.match(rows()[1], /Mount the poles.*merged/);
      assert.equal(crosses(), 1);
    }
    // It can be brought back from there, and from the foot once the reader has left. The
    // foot doesn't also offer to ask it for a page while the machine's list is behind.
    const session = `session-${first}`;
    const reopens = () => {
      s.click(Locator.className("lf-fleet-reopen-btn"));
      resolveDateRequest(s, {
        subject: session,
        spec: {
          verb: "end",
          detail: { session, title: "Fit the baffles", reopen: true },
        },
        says: "Reopened Fit the baffles",
      });
      s.resolve(RecordAction, Component.noop);
    };
    reopens();
    const ended = { request: "e", asked: NOW, session, title: "Fit the baffles" };
    const sessions = [
      running(session, "Fit the baffles", { state: "idle", since: NOW }),
    ];
    s.props(
      fleetProps({
        order,
        state: { end: unitMap({ e: ended }) },
        answers: { answers: { e: { failed: false } } },
        sessions: { agent: null, sessions },
      }),
    );
    // Where Reopen stands, no row shows when it was asked.
    assert.match(rows()[0], /Ended$/);
    const agesBy = (title) =>
      s.expect(Locator.inside(rowBtn(title), Locator.tag("lf-age")));
    agesBy("Mount the poles").toHaveCount(1);
    agesBy("Fit the baffles").toHaveCount(0);
    s.fire(rail, "pointerleave", { pointerType: "mouse" });
    assert.equal(rows().length, 1);
    assert.match(rows()[0], /Mount the poles/);
    s.shared(FleetKept, { ...defaultFleetKept, sessionsOpen: true });
    assert.equal(rows().length, 2);
    assert.match(rows()[1], /Fit the baffles.*Ended/);
    reopens();
  });
});

test("no row moves under the reader as sessions start and pages open and close above it", () => {
  const [north, south, last, more, fresh] = ["a", "b", "c", "d", "e"].map((key) =>
    key.repeat(32),
  );
  const aviary = { session: "aviary", name: "Aviary" };
  const order = {
    goals: [],
    order: ["aviary", "last"].map((session) => ({
      session,
      title: session,
      why: "merged",
      finished: true,
      turn: null,
      waiting: { questions: [], unread: [] },
    })),
  };
  const northWall = rawPage(north, "North wall", aviary);
  const mine = rawPage(last, "Mount the poles", { session: "last" });
  sceneTest(Fleet, fleetProps({ order }), (s) => {
    setupFleetScene(s, {
      pages: fleetPages(northWall, rawPage(south, "South wall", aviary), mine),
    });
    const titles = () =>
      s.all(Locator.className("lf-fleet-row-title")).map((row) => Locator.textOf(row));
    const stood = ["Summary", "Aviary", "North wall", "South wall", "Mount the poles"];
    assert.deepEqual(titles(), stood);
    s.fire(Locator.className("lf-fleet-rail"), "pointerenter", {
      pointerType: "mouse",
    });

    const asks = rawPage(fresh, "New feeder", { questions: ["Which seed?"] });
    for (const listed of [
      [northWall, mine],
      [northWall, rawPage(more, "East wall", aviary), mine, asks],
    ]) {
      s.shared(FleetLivePages, fleetPages(...listed));
      assert.deepEqual(titles().slice(0, 5), stood);
    }
    assert.equal(titles().at(-1), "New feeder");
    s.click(Locator.attr("aria-label", "End Mount the poles"));
    resolveDateRequest(s, {
      subject: "last",
      spec: { verb: "end", detail: { session: "last", title: "Mount the poles" } },
      says: "Ended Mount the poles",
    });
    resolveCmd(s, "leaf/RecordAction");
  });
});

test("a session keeps its kind of row under the reader as its one page opens or closes", () => {
  const key = "a".repeat(32);
  const paged = fleetPages(
    rawPage(key, "North wall", { session: "aviary", state: "running" }),
  );
  const at = { state: "working", since: NOW };
  const sessions = { agent: null, sessions: [running("aviary", "Aviary", at)] };
  for (const [first, then] of [
    [paged, []],
    [[], paged],
  ])
    sceneTest(Fleet, fleetProps({ sessions }), (s) => {
      setupFleetScene(s, { pages: first });
      s.fire(Locator.className("lf-fleet-rail"), "pointerenter", {
        pointerType: "mouse",
      });
      const row = () => Locator.textOf(s.all(Locator.className("lf-fleet-row"))[1]);
      const stood = row();
      s.shared(FleetLivePages, then);
      assert.equal(s.all(Locator.className("lf-fleet-row")).length, 2);
      assert.equal(row().slice(0, 10), stood.slice(0, 10));
    });
});

test("a session marked finished under the reader gains its × once they leave", () => {
  const key = "a".repeat(32);
  const at = (state) => fleetPages(rawPage(key, "Mount the poles", { state }));
  const place = { session: `session-${key}`, title: "Poles", why: "merged" };
  const waiting = { questions: [], unread: [] };
  sceneTest(Fleet, fleetProps(), (s) => {
    setupFleetScene(s, { pages: at("running") });
    const rail = Locator.className("lf-fleet-rail");
    const cross = Locator.className("lf-fleet-end-btn");
    s.fire(rail, "pointerenter", { pointerType: "mouse" });
    s.shared(FleetLivePages, at("idle"));
    s.props(
      fleetProps({
        order: {
          goals: [],
          order: [{ ...place, finished: true, turn: null, waiting }],
        },
      }),
    );
    s.expect(cross).toHaveCount(0);
    s.fire(Locator.className("lf-fleet-shell"), "pointerleave", {
      pointerType: "mouse",
    });
    s.expect(cross).toHaveCount(1);
  });
});

// ---------- 4. Fleet Scene & Story: held rail/drawer order, folded Quiet wake-up, the strip, unpaged sessions ----------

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
        s.click(rowBtn("Draft the minutes")).resolve(HtmlCommand.ScrollIntoView, {
          found: true,
        });
        assert.deepEqual(titles(), [
          "Cut the importer over",
          "Draft the minutes",
          "Survey notes",
        ]);
        s.fire(Locator.className("lf-fleet-stage"), "pointerenter", {
          pointerType: "mouse",
        });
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
              session: "s2",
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
    s.click(rowBtn("Fit the baffles")).resolve(HtmlCommand.ScrollIntoView, {
      found: true,
    });
    s.expect(Locator.className("lf-fleet-request")).toHaveText(
      new RegExp(line.replace("?", "\\?")),
    );
    assert.equal(bandTitles().includes("Cut the film"), false);
  });
});

test("Not now puts off what the strip names and goes on, and an answer turns it to Next", () => {
  const film = "a".repeat(32);
  const poles = "b".repeat(32);
  const asking = (films, others) =>
    fleetPages(
      rawPage(film, "Cut the film", { questions: films }),
      rawPage(poles, "Mount the poles", { questions: others }),
    );
  const strip = Locator.className("lf-fleet-line");
  const on = Locator.inside(strip, Locator.className("lf-fleet-line-on"));
  const stands = (s, name) =>
    s
      .expect(Locator.inside(strip, Locator.className("lf-fleet-line-text")))
      .toHaveText(name);
  sceneTest(Fleet, fleetProps(), (s) => {
    setupFleetScene(s, { pages: asking(["q1", "q2"], ["q3"]) });
    // They arrive at the first in line, at its question.
    stands(s, "q1");
    s.expect(on).toHaveText("Not now");
    s.expect(Locator.inside(strip, Locator.text("3 left"))).toExist();

    s.click(on);
    const { args } = s.pending.find(
      ({ command }) => command.name === RecordAction.key,
    ).command;
    assert.equal(args.verb, "defer");
    assert.deepEqual(args.detail, {
      question: `${film}:widget:q1`,
      says: "q1|",
      unread: [],
      turn: 1,
    });
    s.resolve(RecordAction, Component.noop).resolve(HtmlCommand.ScrollIntoView, {
      found: true,
    });
    const deferred = { defer: unitMap({ [args.detail.question]: args.detail }) };
    s.props(fleetProps({ state: deferred }));
    stands(s, "q2");
    s.expect(Locator.inside(strip, Locator.text("2 left · 1 put off"))).toExist();

    // Answered, the same press goes on and puts nothing off.
    s.shared(FleetLivePages, asking(["q1"], ["q3"]));
    s.expect(on).toHaveText("Next");
    s.expect(Locator.inside(strip, Locator.text("Done here"))).toExist();
    s.click(on);
    assert.ok(!s.pending.some(({ command }) => command.name === RecordAction.key));
    s.resolve(HtmlCommand.ScrollIntoView, { found: true });
    stands(s, "q3");
    s.shared(FleetLivePages, asking(["q1"], []));
    s.expect(Locator.text("1 put off", { exact: false })).toExist();
    s.shared(FleetLivePages, asking([], []));
    s.expect(Locator.inside(strip, Locator.text("No questions left"))).toExist();
    s.expect(on).toHaveCount(0);
  });
});

test("one put off again as it comes round is held, and Fleet takes the user to it no more until it changes", () => {
  const film = "a".repeat(32);
  const question = `${film}:widget:q1`;
  const asking = (title) => {
    const page = rawPage(film, "Cut the film", { questions: ["q1"] });
    return fleetPages({ ...page, questions: [{ ...page.questions[0], title }] });
  };
  const off = (turn) =>
    fleetProps({
      state: {
        defer: unitMap({
          [question]: { question, says: "q1|", unread: [], turn },
        }),
      },
    });
  const on = Locator.className("lf-fleet-line-on");
  sceneTest(Fleet, off(1), (s) => {
    setupFleetScene(s, { pages: asking("q1") });
    s.expect(on).toHaveText("Hold until it changes");
    s.click(on);
    const { args } = s.pending.find(
      ({ command }) => command.name === RecordAction.key,
    ).command;
    assert.equal(args.detail.turn, 0);
    s.resolve(RecordAction, Component.noop);
    s.props(off(0));
    s.expect(on).toHaveCount(0);
    s.shared(FleetLivePages, asking("Reworded"));
    s.expect(on).toHaveText("Not now");
  });
});

test("an addressed page keeps its place over the line, and sessions without a page ask for one", () => {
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

  // 1. The address opens its own page, which waits on nothing and so has no strip, and
  //    the line starts from there.
  storyTest(Fleet, fleetProps(), (s) => {
    s.given({ ...s.model, addressed: survey.slice(0, 12) });
    setupFleet(s, { pages });
    assert.equal(s.model.selectedKey, survey);
    assert.equal(s.model.at, null);
    s.send({ _tag: "GoOn" }).resolve(HtmlCommand.ScrollIntoView, { found: true });
    assert.equal(s.model.selectedKey, baffles);
    assert.equal(s.model.at, `session-${baffles}:awaiting_user`);
  });

  // A session without a page stands where its page's row would, by what it is doing.
  const at = (state) => running(state, `Is ${state}`, { state, since: NOW });
  const doing = {
    agent: null,
    sessions: [
      at("awaiting_user"),
      at("stopped"),
      at("working"),
      at("command"),
      at("idle"),
    ],
  };
  sceneTest(Fleet, fleetProps({ sessions: doing }), (s) => {
    setupFleetScene(s, { pages: [] });
    s.shared(FleetKept, { ...defaultFleetKept, quietOpen: true });
    for (const [state, mark, place] of [
      ["awaiting_user", "awaiting_user", /^Needs attention.*Waiting for you in Claude/],
      ["stopped", "stalled", /^Needs attention.*Is stopped.*Stopped/],
      ["working", "running", /^Running.*Working/],
      ["command", "command", /^Running.*Command running/],
      ["idle", "idle", /^Quiet.*Changes unknown · Claude Code · aviary/],
    ]) {
      const band = Locator.make(`${state} band`, (root) =>
        Locator.elements(root).filter(
          (node) =>
            (node.attrs.class ?? "").includes("lf-fleet-band ") &&
            Locator.textOf(node).includes(`Is ${state}`),
        ),
      );
      s.expect(band).toHaveText(place);
      const row = Locator.make(`${state} row`, (root) =>
        Locator.elements(root).filter(
          (node) =>
            (node.attrs.class ?? "").includes("lf-fleet-unpaged") &&
            Locator.textOf(node).includes(`Is ${state}`),
        ),
      );
      s.expect(Locator.inside(row, Locator.className("lf-fleet-mark"))).toHaveAttribute(
        "data-lf-mark-kind",
        mark,
      );
    }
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
    s.click(HtmlLocator.role("button", { name: "Find a page" }));
    resolveCmd(s, "Fleet.focusSearch", Component.noop);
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
      spec: {
        verb: "ask",
        detail: { harness: "codex", session: "chat-1", name: "Count the visitors" },
      },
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

test("Fleet groups by goals when asked, and holds summary questions under pointer until the reader looks away", () => {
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
  const pages0 = fleetPages(
    rawPage(POLES, "Fit the baffles", { questions: ["Which bracket?"] }),
    rawPage(CENSUS, "Winter visitors", { state: "running", detail: "counting" }),
  );

  // 1. Sidebar groups by need until the user picks the goals, which hold their order under
  //    the pointer as a question comes.
  sceneTest(Fleet, fleetProps({ order }), (s) => {
    setupFleetScene(s, { pages: pages0, kept: { railGroup: "goal" } });
    const labels = () =>
      s.all(Locator.className("lf-fleet-band-label")).map((n) => Locator.textOf(n));
    const rail = Locator.className("lf-fleet-rail");
    assert.deepEqual(labels(), [SQUIRRELS.title, SURVEY.title]);
    s.fire(rail, "pointerenter", { pointerType: "mouse" });
    s.shared(FleetLivePages, pages1);
    assert.deepEqual(labels(), [SQUIRRELS.title, SURVEY.title]);
    s.fire(Locator.className("lf-fleet-shell"), "pointerleave", {
      pointerType: "mouse",
    });
    assert.deepEqual(labels(), [SURVEY.title, SQUIRRELS.title]);
  });
  sceneTest(Fleet, fleetProps({ order }), (s) => {
    setupFleetScene(s, { pages: pages1 });
    assert.deepEqual(
      s.all(Locator.className("lf-fleet-band-label")).map((n) => Locator.textOf(n)),
      ["Needs attention"],
    );
  });
  storyTest(Fleet, fleetProps({ order }), (s) => {
    setupFleet(s, { pages: pages1 });
    s.send({ _tag: "SetGroup", group: "goal" })
      .expectExact(keepCmd({ railGroup: "goal" }))
      .resolve(keepCmd({ railGroup: "goal" }), Component.noop);
  });

  // 2. While pointer is in Summary, or crosses to it from the sidebar with the change
  //    already come, replaced question stays under SQUIRRELS (`left: true`),
  //    new question joins under "Just asked", and the reader leaving the window moves it
  //    under SQUIRRELS.
  storyTest(Fleet, fleetProps({ order }), (s) => {
    setupFleet(s, { pages: pages1 });
    s.send({ _tag: "ShowSummary" }).resolve(Focus, Component.noop);
    assert.equal(s.model.selectedKey, SUMMARY);
    s.send({ _tag: "Pointed", at: "rail" }).expectNone();
    assert.equal(s.model.held?.asked?.length, 2);

    s.shared(FleetLivePages, pages2);
    s.send({ _tag: "Pointed", at: "summary" }).expectNone();
    assert.equal(s.model.glide, 0);
    const heldGoalIds = s.model.held?.asked?.map((g) => g.id);
    assert.deepEqual(heldGoalIds, ["survey", "squirrels", "_since"]);
    assert.equal(s.model.held?.asked?.[2].title, "Just asked");
    const squirrelQ = s.model.held?.asked?.[1].questions[0];
    assert.equal(squirrelQ?.label, "Which bracket?");
    assert.equal(squirrelQ?.left, true);
    assert.equal(s.model.held?.asked?.[2].questions[0].label, "Which ladder?");

    // Out of the window, the pointer resting in the summary holds nothing, so what comes
    // meanwhile is in its place too when the reader is back.
    const goals = () =>
      s.model.held?.asked?.map(({ id, questions }) => [
        id,
        questions.map(({ label }) => label),
      ]);
    s.send({ _tag: "LookedAway", away: true }).expectNone();
    assert.equal(s.model.glide, 1);
    s.shared(FleetLivePages, pages1);
    s.send({ _tag: "LookedAway", away: false }).expectNone();
    const back = [
      ["survey", ["Which feeder?"]],
      ["squirrels", ["Which bracket?"]],
    ];
    assert.deepEqual(goals(), back);
    s.shared(FleetLivePages, pages2);
    assert.deepEqual(goals(), [...back, ["_since", ["Which ladder?"]]]);
  });

  // 3. A reader already in the summary as the first listing comes sees its questions first.
  storyTest(Fleet, fleetProps({ order }), (s) => {
    setupFleet(s, { pages: null });
    s.send({ _tag: "ShowSummary" }).resolve(Focus, Component.noop);
    s.send({ _tag: "Pointed", at: "summary" }).expectNone();
    s.shared(
      FleetLivePages,
      fleetPages(
        rawPage(POLES, "Fit the baffles"),
        rawPage(CENSUS, "Winter visitors", { questions: ["Which feeder?"] }),
      ),
    );
    assert.deepEqual(
      s.model.held?.asked?.map(({ id }) => id),
      ["survey", "squirrels"],
    );
  });

  // 4. The summary holds from the moment it shows, before a finger has touched it, until
  //    the reader opens a page.
  storyTest(Fleet, fleetProps({ order }), (s) => {
    setupFleet(s, { pages: pages1 });
    s.send({ _tag: "ShowSummary" }).resolve(Focus, Component.noop);
    s.shared(FleetLivePages, pages2);
    assert.deepEqual(
      s.model.held?.asked?.map(({ id }) => id),
      ["survey", "squirrels", "_since"],
    );
    s.send({ _tag: "SelectPage", pageKey: POLES, target: null, thread: null }).resolve(
      HtmlCommand.ScrollIntoView,
      { found: true },
    );
    assert.equal(s.model.glide, 1);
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
    thread: null,
    at: 0,
    held: true,
    glide: 0,
    ...overrides,
  });

  // 1. Scene: renders goal itemMarks, choices, double-click guard, toggle off, error rollback,
  //    narrow drops "Both" and shows chat unread badge on "Chat" when showing Goals.
  sceneTest(Summary, summaryProps(), (s) => {
    s.shared(ScopeBindings, {});
    s.shared(AdvertisesKeys, true);
    s.shared(ChatNews, { count: 1, userTurn: true });
    s.shared(ChatOpened, null);
    ackMounts(s);

    s.expect(Locator.attr("aria-label", "2 questions")).toExist();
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
    s.expect(Locator.attr("aria-label", "1 question")).toExist();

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
    s.expect(Locator.attr("aria-label", "2 questions")).toExist();

    // Server error on AnswerQuestion reverts pressed state and announces reason.
    s.click(twoBtn).fail(AnswerQuestion, new Error("The question has changed"));
    s.expectExact(
      Announce.make({
        words: "Not answered: The question has changed",
        shown: true,
      }),
    ).resolve(Announce, Component.noop);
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

  // 2. Story: Narrowed hides "Both" (mapping both -> goals, or chat with a thread open),
  // Reached switches goals -> chat.
  storyTest(Summary, summaryProps({ shows: "both" }), (s) => {
    s.shared(ChatNews, emptyChatNews);
    s.shared(ChatOpened, null);
    s.send({ _tag: "Narrowed", narrow: true }).expectNone();
    assert.equal(s.model.narrow, true);
    s.send({ _tag: "Reached" }).emitted({ _tag: "Shows", shows: "chat" });
    s.send({ _tag: "Narrowed", narrow: false }).expectNone();
    s.shared(ChatOpened, "poles");
    s.send({ _tag: "Narrowed", narrow: true }).emitted({
      _tag: "Shows",
      shows: "chat",
    });
  });
});

test("a question asked as the user reads brings no strip over the page, and one they pick or go on to does", () => {
  const film = "a".repeat(32);
  const asking = (...questions) =>
    fleetPages(rawPage(film, "Cut the film", { questions }));
  storyTest(Fleet, fleetProps(), (s) => {
    setupFleet(s, { pages: asking() });
    assert.equal(s.model.at, null);
    s.shared(FleetLivePages, asking("q1", "q2"));
    assert.equal(s.model.at, null);
    s.send({ _tag: "GoOn" }).resolve(HtmlCommand.ScrollIntoView, { found: true });
    assert.equal(s.model.at, `${film}:widget:q1`);
    s.send({ _tag: "SelectPage", pageKey: film, target: "q2", thread: null }).resolve(
      HtmlCommand.ScrollIntoView,
      { found: true },
    );
    assert.equal(s.model.at, `${film}:widget:q2`);
  });
});

test("a row in Not now whose question changes stays there until the user leaves the sidebar", () => {
  const film = "a".repeat(32);
  const question = `${film}:widget:q1`;
  const state = {
    defer: unitMap({
      [question]: { question, says: "q1|", unread: [], turn: 1 },
    }),
  };
  const page = rawPage(film, "Cut the film", { questions: ["q1"] });
  const reworded = (title) =>
    fleetPages({
      ...page,
      questions: page.questions.map((one) => ({ ...one, title })),
    });
  storyTest(Fleet, fleetProps({ state }), (s) => {
    setupFleet(s, { pages: fleetPages(page) });
    s.send({ _tag: "Pointed", at: "rail" });
    assert.deepEqual(s.model.held.putOff, [`session-${film}`]);
    s.shared(FleetLivePages, reworded("Once"));
    assert.equal(s.model.railOrder[s.model.held.putOff[0]], undefined);
    s.send({ _tag: "Pointed", at: null });
    s.shared(FleetLivePages, reworded("Twice"));
    assert.equal(Object.keys(s.model.railOrder).length, 1);
  });
});

// ---------- 6. The Summary's chat (`Messages`): its list, a thread in its place, Resolve ----------

const messagesProps = (overrides = {}) => ({
  widget: "fleet",
  shown: null,
  linked: ["squirrels"],
  hidden: false,
  held: true,
  glide: 0,
  ...overrides,
});
const openChat = (s, threads, reading) => {
  s.shared(ChatThreads, chatReading(threads, reading));
  s.send({ _tag: "LaidOut", token: 1 });
};
const openChatScene = (s, threads) => {
  s.shared(ScopeBindings, {});
  s.shared(AdvertisesKeys, true);
  s.shared(ChatThreads, chatReading(threads));
  ackMounts(s);
  s.mounted(PrimaryThreadView, {
    _tag: "Threads",
    token: 1,
    phase: "ready",
    threads: [],
  });
  ackMounts(s);
};
const named = (s) =>
  s
    .all(
      Locator.inside(
        Locator.className("lf-fleet-thread"),
        Locator.className("lf-row-main"),
      ),
    )
    .map((node) => Locator.textOf(node));
const chatRow = (text) =>
  Locator.make(`row(${text})`, (root) =>
    Locator.all(root, Locator.className("lf-fleet-thread")).filter((node) =>
      Locator.textOf(node).includes(text),
    ),
  );

test("the chat opens on its list, or on the thread it last showed until the user has settled it", () => {
  const poles = thread("poles", "which poles are left?");
  const asks = thread("asks", "which bracket fits?", { waits: true, unread: true });
  const done = { resolved: true, settled: true };
  for (const [last, shown] of [
    [null, null],
    ["poles", "poles"],
    ["gone", null],
    ["done", null],
  ])
    storyTest(Messages, messagesProps({ shown: last }), (s) => {
      openChat(s, [poles, asks, thread("done", "is it fitted?", done)]);
      assert.equal(s.model.shown, shown, `last on ${last}`);
    });
});

test("a thread Leaf closes gives the list its place back, unless the goals took the chat's", () => {
  const poles = thread("poles", "which poles are left?");
  const asks = thread("asks", "which bracket fits?");
  const opening = (s) => {
    openChat(s, [poles, asks]);
    s.send({ _tag: "Picked", thread: "asks", writes: true });
    s.expectExact(OpenThread.make({ thread: "asks", part: "reply" })).resolve(
      OpenThread,
      Component.noop,
    );
    s.send({ _tag: "Reached", token: 2, thread: "asks" })
      .emitted({ _tag: "Showed", shown: "asks" })
      .emitted({ _tag: "Reached" });
    s.shared(ChatThreads, chatReading([poles, asks], { opened: "asks" }));
  };
  storyTest(Messages, messagesProps(), (s) => {
    opening(s);
    s.shared(ChatThreads, chatReading([poles, asks]));
    s.emitted({ _tag: "Showed", shown: null });
    resolveCmd(s, "FleetChat.focusRow", Component.noop, { thread: "asks" });
    assert.equal(s.model.shown, null);
  });
  storyTest(Messages, messagesProps(), (s) => {
    opening(s);
    s.props(messagesProps({ shown: "asks", hidden: true }));
    s.shared(ChatThreads, chatReading([poles, asks]));
    assert.equal(s.model.shown, "asks");
  });
});

test("the list puts what waits first, then what is unread, then the rest, and the resolved last", () => {
  const poles = thread("poles", "which poles are left?", {
    at: "2026-12-30T18:59:00Z",
  });
  const bracket = thread("bracket", "which bracket fits?", {
    waits: true,
    at: "2026-12-30T18:50:00Z",
    line: "Wood or steel?",
  });
  const merged = thread("merged", "did it merge?", {
    unread: true,
    resolved: true,
    at: "2026-12-30T18:52:00Z",
  });
  const count = thread("count", "why is the count slow?", {
    at: "2026-12-30T18:55:00Z",
    agent: "running",
    line: "Timing last night’s photos",
    drafted: true,
  });
  const roof = thread("roof", "check the roof hatch", {
    resolved: true,
    settled: true,
    line: "It is shut.",
  });
  sceneTest(Messages, messagesProps(), (s) => {
    openChatScene(s, [roof, count, merged, bracket, poles]);
    const open = [
      "which bracket fits?",
      "did it merge?",
      "which poles are left?",
      "why is the count slow?",
    ];
    assert.deepEqual(named(s), open);
    s.click(HtmlLocator.role("button", { name: /^Resolved/ }));
    assert.deepEqual(named(s), [...open, "check the roof hatch"]);
    s.expect(chatRow("which bracket")).toHaveText(/Wood or steel\?$/);
    s.expect(
      Locator.inside(chatRow("which bracket"), Locator.attr("aria-label", "Your turn")),
    ).toExist();
    s.expect(
      Locator.inside(chatRow("did it merge"), Locator.attr("aria-label", "Unread")),
    ).toExist();
    s.expect(
      Locator.inside(
        chatRow("why is the count"),
        Locator.attr("data-lf-mark-kind", "running"),
      ),
    ).toExist();
    s.expect(chatRow("why is the count")).toHaveText(
      /Draft\s*Timing last night’s photos$/,
    );
    // Without "It is shut."
    s.expect(chatRow("check the roof")).toHaveText("check the roof hatch");
  });
});

test("the rows hold their places while the user is among them, but for a thread open again", () => {
  const at = (minute) => ({ at: `2026-12-30T18:${minute}:00Z` });
  const poles = thread("poles", "which poles are left?", at("30"));
  const count = thread("count", "why is the count slow?", at("20"));
  const settled = { resolved: true, settled: true };
  const roof = thread("roof", "check the roof hatch", { ...settled, ...at("10") });
  const snow = thread("snow", "snow on Friday", { unread: true, ...at("50") });
  const stand = (s, open, under) => {
    const rows = (settled) =>
      s.model.rows.filter((row) => row.settled === settled).map(({ key }) => key);
    assert.deepEqual([rows(false), rows(true)], [open, under]);
  };
  storyTest(Messages, messagesProps(), (s) => {
    openChat(s, [poles, count, roof]);
    const done = { ...poles, ...settled };
    const asks = { ...roof, resolved: false, settled: false, waits: true };
    s.shared(ChatThreads, chatReading([done, count, asks, snow]));
    stand(s, ["poles", "count", "snow"], ["roof"]);

    // The one the user goes into while it is open again joins the open ones, and the one
    // they resolved stays.
    s.send({ _tag: "Reached", token: 2, thread: "roof" })
      .emitted({ _tag: "Showed", shown: "roof" })
      .emitted({ _tag: "Reached" });
    s.shared(ChatThreads, chatReading([done, count, asks, snow], { opened: "roof" }));
    s.send({ _tag: "Closed" }).emitted({ _tag: "Showed", shown: null });
    resolveCmd(s, "FleetChat.focusRow", Component.noop, { thread: "roof" });
    stand(s, ["poles", "count", "snow", "roof"], []);

    s.props(messagesProps({ held: false }));
    stand(s, ["roof", "snow", "count"], ["poles"]);
  });
});

test("a new thread starts from the box, and one taken back or refused leaves the user there", () => {
  const poles = thread("poles", "which poles are left?");
  storyTest(Messages, messagesProps(), (s) => {
    openChat(s, [poles]);
    s.send({ _tag: "Sent", text: "is the barn camera on?", attempt: "a1" });
    resolveCmd(s, "FleetChat.addEntry");
    s.expectExact(
      ThreadAction.make({
        action: { kind: "start", text: "is the barn camera on?", attempt: "a1" },
      }),
    ).resolve(ThreadAction, Component.noop);
    const camera = thread("a1", "is the barn camera on?");
    s.shared(ChatThreads, chatReading([poles, camera], { opened: "a1" }));
    s.send({ _tag: "Reached", token: 2, thread: "a1" })
      .emitted({ _tag: "Showed", shown: "a1" })
      .emitted({ _tag: "Reached" });
    resolveCmd(s, "FleetChat.focusBox", Component.noop, { lost: true });

    s.shared(ChatThreads, chatReading([poles]));
    s.emitted({ _tag: "Showed", shown: null });
    resolveCmd(s, "FleetChat.focusBox", Component.noop, { lost: true });
    assert.equal(s.model.shown, null);
  });
});

test("the bar says what waits elsewhere, and its Resolve goes back to the list where a reopening stays", () => {
  const poles = thread("poles", "which poles are left?", {
    about: { item: "squirrels", label: "Keep squirrels off" },
  });
  const asks = thread("asks", "which bracket fits?", { waits: true });
  const press = (name) => HtmlLocator.role("button", { name });
  const resolving = (resolved) =>
    ThreadAction.make({ action: { kind: "resolve", thread: "poles", resolved } });
  sceneTest(Messages, messagesProps({ shown: "poles" }), (s) => {
    openChatScene(s, [poles, asks]);
    s.expect(Locator.className("lf-fleet-about")).toHaveAttribute(
      "href",
      "#fleet:squirrels",
    );
    s.expect(Locator.attr("aria-label", "1 other thread for you")).toExist();
    s.fire(press("Resolve"), "click", { clickCount: 2 }).expectIgnored();
    s.click(press("Resolve"));
    assert.deepEqual(s.pending[0].command.args, resolving(true).args);
    s.resolve(ThreadAction, Component.noop);
    resolveCmd(s, "FleetChat.goBack", { _tag: "Closed" });
    s.emitted({ _tag: "Showed", shown: null });
    resolveCmd(s, "FleetChat.focusRow", Component.noop, { thread: "poles" });
    s.expect(Locator.className("lf-fleet-chat-bar")).toHaveCount(0);
  });
  sceneTest(Messages, messagesProps({ shown: "poles" }), (s) => {
    openChatScene(s, [{ ...poles, resolved: true, unread: true }, asks]);
    s.click(press("Reopen")).expectExact(resolving(false));
    s.resolve(ThreadAction, Component.noop);
    s.expect(Locator.className("lf-fleet-chat-bar")).toExist();
  });
});

test("the chat reads whose turn a thread is, the agent's line in it and what is left to read", async () => {
  const makeThread = (
    id,
    { turns, title = id, leading = null, resolved = null, unread = {} },
  ) => {
    const msgs = turns.map(([author, text, ts], n) => ({
      id: n ? `${id}-${n}` : id,
      kind: n ? "reply" : "comment",
      author,
      text,
      ts,
      seq: n + 1,
      revision: 1,
    }));
    return servedThread(msgs, {
      title,
      ...(leading ? { leading } : {}),
      ...(resolved ? { resolved } : {}),
      unread,
    });
  };
  const asked = ["user", "did it merge?", "2026-12-30T18:50:00Z"];
  const answered = ["agent", "Yes, at noon.", "2026-12-30T18:56:00Z"];
  const byAgent = {
    id: "res-agent",
    kind: "resolve",
    author: "agent",
    ts: "2026-12-30T18:57:00Z",
    seq: 10,
  };
  const worksDraft = replyContext("works");
  applicationState.identify(1);
  applicationState.adopt(
    servedState({
      browser: {
        views: {
          1: {
            thread: {
              threads: [
                makeThread("works", { turns: [asked, answered] }),
                makeThread("asks", {
                  turns: [asked, ["agent", "Wood or steel?", answered[2]]],
                  leading: "q-asks",
                }),
                // The one message of a thread with no title of its own names it.
                makeThread("sent", {
                  turns: [asked],
                  title: null,
                  leading: "task-sent",
                }),
                // The user has yet to read the answer the agent resolved it with.
                makeThread("answered", {
                  turns: [asked, answered],
                  unread: { "answered-1": "answered-1" },
                  resolved: byAgent,
                }),
                // The agent opened and resolved it alone, or the user resolved it.
                makeThread("alone", {
                  turns: [answered],
                  unread: { alone: "alone" },
                  resolved: byAgent,
                }),
                makeThread("closed", {
                  turns: [asked, answered],
                  unread: { "closed-1": "closed-1" },
                  resolved: { ...byAgent, id: "res-user", author: "user" },
                }),
                makeThread("withdrawn", { turns: [asked] }),
              ],
            },
            questions: [
              {
                id: "q-asks",
                thread: "asks",
                next_actor: "user",
                state: "waiting",
                source: { kind: "message", id: "asks-1" },
                prompt: { text: "Wood or steel?" },
              },
            ],
            tasks: [
              {
                id: "task-works",
                source: { kind: "task", id: "task-works", subject: { kind: "page" } },
                thread: "works",
                state: "running",
                reason: null,
                start: { text: "Checking pole 9 of 14" },
              },
              // Held by a dialog in the agent's window, so the agent isn't at work on it.
              {
                id: "task-held",
                source: { kind: "task", id: "task-held", subject: { kind: "page" } },
                thread: "sent",
                state: "running",
                reason: "awaiting_user",
                start: { text: "Ordering the pegs" },
              },
              {
                id: "task-sent",
                source: {
                  kind: "update",
                  id: "sent",
                  subject: { kind: "thread", id: "sent" },
                },
                thread: "sent",
                next_actor: "agent",
                state: "waiting",
              },
            ],
          },
        },
      },
    }),
  );
  saveDraft(worksDraft, "half a thought");
  applicationState.enqueue(
    {
      kind: "undo",
      undoes: "withdrawn",
      author: "user",
      revision: 1,
      attempt: "undo-withdrawn",
    },
    "now",
  );
  try {
    await playTest(
      Messages,
      messagesProps(),
      () =>
        Effect.gen(function* () {
          yield* TestHost.settle;
          const { threads } = documentRuntime.registry.get(ChatThreads.atom);
          const read = Object.fromEntries(
            threads.map(({ key, waits, unread, drafted, settled, agent, line, at }) => [
              key,
              { waits, unread, drafted, settled, agent, line, at },
            ]),
          );
          const quiet = {
            waits: false,
            unread: false,
            drafted: false,
            settled: false,
            agent: null,
            line: answered[1],
            at: answered[2],
          };
          assert.deepEqual(read, {
            works: {
              ...quiet,
              drafted: true,
              agent: "running",
              line: "Checking pole 9 of 14",
            },
            asks: { ...quiet, waits: true, line: "Wood or steel?" },
            sent: { ...quiet, agent: "asked", line: null, at: asked[2] },
            answered: { ...quiet, unread: true },
            alone: { ...quiet, unread: true, settled: true, at: byAgent.ts },
            closed: { ...quiet, unread: true, settled: true, at: byAgent.ts },
          });
        }),
      {
        layer: Layer.succeed(AtomRegistry.AtomRegistry, documentRuntime.registry),
      },
    );
  } finally {
    applicationState.refuse("undo-withdrawn");
    clearDraft(worksDraft);
    applicationState.adopt(servedState());
  }
});

// ---------- 7. Exhaustive Story.explore state-space invariants across Fleet and Summary ----------

test("Story.explore: what the strip stands on, focusSeq monotonicity, and transition invariants", () => {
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
      [ChatOpened, null],
    ],
    messages: [
      { _tag: "SelectPage", pageKey: p1, target: null, thread: null },
      { _tag: "ShowSummary" },
      { _tag: "StepPage", delta: 1, enter: false },
      { _tag: "SetGroup", group: "repo" },
      { _tag: "SetGroup", group: "attention" },
      { _tag: "SetSearch", query: "film" },
      { _tag: "ClearFilter" },
      { _tag: "ToggledFind" },
      { _tag: "FocusSearch" },
      { _tag: "ToggleRailOverlay", open: null },
      { _tag: "ToggleSection", section: "putOff" },
      { _tag: "PopoverToggled", key: p1, open: true },
      { _tag: "PopoverToggled", key: p1, open: false },
      { _tag: "GoOn" },
      { _tag: "Pointed", at: "rail" },
      { _tag: "Pointed", at: null },
      { _tag: "OpenComposer" },
      { _tag: "CloseComposer" },
      { _tag: "SendLaunch", prompt: PROMPT, attempt: "a1" },
      { _tag: "DismissOverlayOrSearch" },
    ],
    commands: [
      [Focus, { success: () => [Component.noop] }],
      [HtmlCommand.Focus, { success: () => [{ found: true }] }],
      [HtmlCommand.ScrollIntoView, { success: () => [{ found: true }] }],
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
      if (model.at !== null)
        assert.ok(
          model.at.includes(model.selectedKey),
          "the strip is of the shown page",
        );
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
    thread: null,
    at: 0,
    held: true,
    glide: 0,
  };
  const explored = Story.explore(Summary, props, {
    shared: [
      [ChatNews, emptyChatNews],
      [ChatOpened, null],
    ],
    messages: [
      { _tag: "Answered", key: qKey, choice: "two" },
      { _tag: "Answered", key: qKey, choice: "late" },
      { _tag: "Listed" },
      { _tag: "PickedShows", shows: "goals" },
      { _tag: "PickedShows", shows: "chat" },
      { _tag: "Narrowed", narrow: true },
      { _tag: "Narrowed", narrow: false },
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
