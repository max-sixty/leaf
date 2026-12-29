import assert from "node:assert/strict";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";

import {
  partitionPages,
  readSessionPages as readWithin,
  resolveStateHome,
  writeAppEndpoint,
} from "../../sidecars/leaf/state.mjs";

// The sidecar gives `leaf page list` a few seconds, which a busy machine can take to start
// these tests' launchers.
const readSessionPages = (conversation, options) =>
  readWithin(conversation, { timeout: 0, ...options });

const SIDECAR_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../sidecars/leaf",
);

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), "leaf-sidecar-test-"));
}

describe("Antigravity Leaf sidecar state reader and endpoint publisher", () => {
  it("writes canonical per-PID antigravity/<pid>@1.json with 0600 permissions, sidecar flag, and LS env fields", () => {
    const root = makeTempDir();
    try {
      const env = {
        XDG_STATE_HOME: join(root, "xdg"),
        ANTIGRAVITY_LS_ADDRESS: "127.0.0.1:51234",
        ANTIGRAVITY_CSRF_TOKEN: "sidecar-csrf-tok",
        ANTIGRAVITY_AGENTAPI_EXE: "/opt/antigravity/language_server",
        ANTIGRAVITY_APP_DATA_DIR: "/Users/test/.gemini/antigravity",
      };
      writeAppEndpoint(env, { pid: 4242 });
      const target = join(resolveStateHome(env), "antigravity", "4242@1.json");
      const mode = statSync(target).mode & 0o777;
      assert.equal(mode, 0o600);
      assert.deepEqual(JSON.parse(readFileSync(target, "utf-8")), {
        format: "leaf-antigravity-endpoint/1",
        pid: 4242,
        sidecar: true,
        address: "127.0.0.1:51234",
        token: "sidecar-csrf-tok",
        exe: "/opt/antigravity/language_server",
        appData: "/Users/test/.gemini/antigravity",
      });

      // Without ANTIGRAVITY_LS_ADDRESS, still writes pid + sidecar: true so sidecarUrl works.
      const minimalEnv = { XDG_STATE_HOME: join(root, "xdg") };
      writeAppEndpoint(minimalEnv, { pid: 4243 });
      const minimalTarget = join(
        resolveStateHome(minimalEnv),
        "antigravity",
        "4243@1.json",
      );
      assert.equal(statSync(minimalTarget).mode & 0o777, 0o600);
      assert.deepEqual(JSON.parse(readFileSync(minimalTarget, "utf-8")), {
        format: "leaf-antigravity-endpoint/1",
        pid: 4243,
        sidecar: true,
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("partitions live pages returned by `bin/leaf page list` and skips unserved entries", async () => {
    const root = makeTempDir();
    try {
      const fakeLauncher = join(root, "leaf");
      const sample = {
        pages: [
          {
            page: "/tmp/p1",
            title: "Design Review",
            url: "http://127.0.0.1:41001/?t=abc",
            questions: 2,
            threads: { open: 3, unread: 1 },
            harness: "antigravity",
            claim_session: "conv-1",
            session_name: "Review PR",
            session_alive: true,
          },
          {
            page: "/tmp/p2",
            title: "Other Plan",
            url: "http://127.0.0.1:41002/?t=abc",
            questions: 0,
            threads: { open: 1, unread: 0 },
            harness: "claude-code",
            claim_session: "conv-2",
            session_name: "Other task",
            session_alive: true,
          },
          {
            page: "/tmp/p3",
            title: "Stopped Page",
            url: null,
            questions: null,
            threads: null,
            harness: "antigravity",
            claim_session: "conv-1",
            session_name: null,
            session_alive: false,
          },
          {
            page: "/tmp/p5",
            title: "Restarting Page",
            url: "http://127.0.0.1:41005/?t=abc",
            questions: null,
            threads: null,
            restarting: true,
            harness: "antigravity",
            claim_session: "conv-1",
            session_name: "Review PR",
            session_alive: true,
          },
        ],
      };
      const envCheck = join(root, "env.txt");
      writeFileSync(
        fakeLauncher,
        `#!/bin/sh\nprintf '%s|%s' "$CLAUDE_CONFIG_DIR" "$CODEX_HOME" > "${envCheck}"\ncat <<'EOF'\n${JSON.stringify(sample)}\nEOF\n`,
      );
      chmodSync(fakeLauncher, 0o755);

      const result = await readSessionPages("conv-1", {
        launcher: fakeLauncher,
        env: {
          ...process.env,
          CLAUDE_CONFIG_DIR: "/custom/claude",
          CODEX_HOME: "/custom/codex",
        },
      });
      assert.equal(readFileSync(envCheck, "utf-8"), "/custom/claude|/custom/codex");
      assert.equal(result.conversationId, "conv-1");
      assert.equal(result.pages.length, 2);
      assert.equal(result.pages[0].title, "Design Review");
      assert.equal(result.pages[0].questions, 2);
      assert.equal(result.pages[0].restarting, false);
      assert.deepEqual(result.pages[0].threads, { open: 3, unread: 1 });
      assert.equal(result.pages[1].title, "Restarting Page");
      assert.equal(result.pages[1].restarting, true);
      assert.equal(result.pages[1].embed_url, "http://127.0.0.1:41005/?t=abc");
      assert.equal(result.otherPages.length, 1);
      assert.equal(result.otherPages[0].title, "Other Plan");
      assert.equal(result.otherPages[0].session_name, "Other task");

      // Stable ETag for unchanged state.
      assert.equal(partitionPages(sample.pages, "conv-1").etag, result.etag);

      // Transient launcher failure rejects so the UI preserves its last good state.
      const failingLauncher = join(root, "leaf-fail");
      writeFileSync(failingLauncher, "#!/bin/sh\nexit 1\n");
      chmodSync(failingLauncher, 0o755);
      await assert.rejects(() =>
        readSessionPages("conv-1", { launcher: failingLauncher }),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("coalesces concurrent polls and caches `bin/leaf page list` across conversations", async () => {
    const root = makeTempDir();
    try {
      const countFile = join(root, "count");
      const failFlag = join(root, "fail");
      const fakeLauncher = join(root, "leaf");
      const sample = {
        pages: [
          {
            page: "/tmp/p1",
            title: "First",
            url: "http://127.0.0.1:41001/?t=abc",
            questions: 1,
            threads: { open: 1, unread: 0 },
            harness: "antigravity",
            claim_session: "conv-1",
            session_name: "Conv 1",
            session_alive: true,
          },
          {
            page: "/tmp/p2",
            title: "Second",
            url: "http://127.0.0.1:41002/?t=abc",
            questions: 0,
            threads: { open: 0, unread: 0 },
            harness: "antigravity",
            claim_session: "conv-2",
            session_name: "Conv 2",
            session_alive: true,
          },
        ],
      };
      writeFileSync(
        fakeLauncher,
        `#!/bin/sh
echo x >> "${countFile}"
if [ -f "${failFlag}" ]; then exit 1; fi
cat <<'EOF'
${JSON.stringify(sample)}
EOF
`,
      );
      chmodSync(fakeLauncher, 0o755);

      let clock = 1000;
      const xdg = join(root, "xdg");
      const listingsDir = join(xdg, "leaf", "page-listings");
      const claimsDir = join(xdg, "leaf", "claims");
      mkdirSync(listingsDir, { recursive: true });
      mkdirSync(claimsDir, { recursive: true });
      const opts = {
        launcher: fakeLauncher,
        env: { ...process.env, XDG_STATE_HOME: xdg },
        cacheMs: 2000,
        quietCacheMs: 10_000,
        now: () => clock,
      };
      const invocations = () =>
        readFileSync(countFile, "utf-8").trim().split("\n").filter(Boolean).length;

      // Concurrent polls for different conversations share one subprocess.
      const [s1, s2] = await Promise.all([
        readSessionPages("conv-1", opts),
        readSessionPages("conv-2", opts),
      ]);
      assert.equal(invocations(), 1);
      assert.equal(s1.pages[0].title, "First");
      assert.equal(s2.pages[0].title, "Second");

      // While page-listings/ and claims/ stay quiet, polls reuse the snapshot up to
      // quietCacheMs.
      clock = 6_000;
      await readSessionPages("conv-1", opts);
      assert.equal(invocations(), 1);

      // Once a listing is written, the next poll past cacheMs refreshes.
      writeFileSync(join(listingsDir, "p1.json"), "{}");
      await readSessionPages("conv-1", opts);
      assert.equal(invocations(), 2);

      // Once quietCacheMs expires with no file writes, the liveness sweep refreshes;
      // a failure is never cached.
      clock = 20_000;
      writeFileSync(failFlag, "1");
      await assert.rejects(() => readSessionPages("conv-1", opts));
      assert.equal(invocations(), 3);

      rmSync(failFlag);
      const refreshed = await readSessionPages("conv-1", opts);
      assert.equal(invocations(), 4);
      assert.equal(refreshed.pages[0].title, "First");

      // A snapshot with a restarting page uses cacheMs instead of quietCacheMs so
      // restart completion or failure settles promptly even without a write under
      // page-listings/.
      const restartingLauncher = join(root, "leaf-restarting");
      const restartCountFile = join(root, "restart-count");
      writeFileSync(
        restartingLauncher,
        `#!/bin/sh
echo x >> "${restartCountFile}"
cat <<'EOF'
${JSON.stringify({
  pages: [
    {
      page: "/tmp/p1",
      title: "First",
      url: "http://127.0.0.1:41001/?t=abc",
      questions: null,
      threads: null,
      restarting: true,
      harness: "antigravity",
      claim_session: "conv-1",
      session_name: "Conv 1",
      session_alive: true,
    },
  ],
})}
EOF
`,
      );
      chmodSync(restartingLauncher, 0o755);
      const rOpts = { ...opts, launcher: restartingLauncher };
      clock = 30_000;
      const r1 = await readSessionPages("conv-1", rOpts);
      assert.equal(r1.pages[0].restarting, true);
      clock = 33_000; // past cacheMs (2000), still well inside quietCacheMs (10000)
      await readSessionPages("conv-1", rOpts);
      assert.equal(
        readFileSync(restartCountFile, "utf-8").trim().split("\n").filter(Boolean)
          .length,
        2,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("still runs `bin/leaf page list` after the sidecar's original cwd is unlinked", async () => {
    const root = makeTempDir();
    const vanished = makeTempDir();
    const originalCwd = process.cwd();
    try {
      const fakeLauncher = join(root, "leaf");
      writeFileSync(fakeLauncher, `#!/bin/sh\npwd >/dev/null\necho '{"pages":[]}'\n`);
      chmodSync(fakeLauncher, 0o755);

      process.chdir(vanished);
      rmSync(vanished, { recursive: true, force: true });

      const result = await readSessionPages("conv-1", { launcher: fakeLauncher });
      assert.deepEqual(result.pages, []);
      assert.deepEqual(result.otherPages, []);
    } finally {
      process.chdir(originalCwd);
      rmSync(root, { recursive: true, force: true });
      rmSync(vanished, { recursive: true, force: true });
    }
  });

  it("hides the top bar for a single session page or empty list, and shows tabs or a back bar only when switching", async () => {
    const html = readFileSync(join(SIDECAR_DIR, "index.html"), "utf-8").replace(
      /<script src="app\.js"><\/script>/,
      "",
    );
    const appSource = readFileSync(join(SIDECAR_DIR, "app.js"), "utf-8");
    const pageEntry = (
      id,
      title,
      { questions = 0, unread = 0, restarting = false } = {},
    ) => ({
      page: `/tmp/${id}`,
      title,
      url: `http://127.0.0.1:4100${id}/?t=abc`,
      embed_url: `http://127.0.0.1:4100${id}/?t=abc`,
      questions,
      threads: { open: unread, unread },
      restarting,
      harness: "antigravity",
      claim_session: "conv-1",
      session_name: "Review",
      session_alive: true,
    });

    const mount = async (snapOrFn) => {
      const win = new Window({ url: "http://sidecar.test/?conversationId=conv-1" });
      let resolvePoll;
      let nextPoll = null;
      const resetPolled = () =>
        new Promise((r) => {
          resolvePoll = r;
        });
      let polled = resetPolled();
      win.setTimeout = (fn) => {
        nextPoll = fn;
        resolvePoll();
        return 1;
      };
      win.clearTimeout = () => {};
      win.sidecar = {
        conversationId: "conv-1",
        fetch: async (url) => {
          const snap =
            typeof snapOrFn === "function" ? snapOrFn(url, win.sidecar) : snapOrFn;
          return { ok: true, status: 200, json: async () => snap };
        },
      };
      win.document.write(html);
      win.document.close();
      win.eval(appSource);
      await polled;
      const triggerPoll = async () => {
        polled = resetPolled();
        nextPoll();
        await polled;
      };
      return { win, triggerPoll };
    };

    // 1 live page in this conversation -> full-bleed iframe with clipboard-write, bar hidden.
    {
      const { win } = await mount({
        conversationId: "conv-1",
        pages: [pageEntry(1, "Design Review", { questions: 2, unread: 1 })],
        otherPages: [],
        etag: "e1",
      });
      try {
        const frame = win.document.getElementById("frame");
        assert.equal(win.document.getElementById("bar").hidden, true);
        assert.equal(frame.hidden, false);
        assert.equal(frame.getAttribute("allow"), "clipboard-write");
        assert.equal(frame.src, "http://127.0.0.1:41001/?t=abc");
      } finally {
        win.close();
      }
    }

    // 2 live pages in this conversation -> tab strip shown, ArrowRight switches active tab,
    // and switching conversations clears the pinned selection.
    {
      const conv1Pages = [pageEntry(1, "First Page"), pageEntry(2, "Second Page")];
      const conv2Page = pageEntry(4, "Next Conversation Page");
      const { win, triggerPoll } = await mount((_url, sidecar) =>
        sidecar.conversationId === "conv-1"
          ? {
              conversationId: "conv-1",
              pages: conv1Pages,
              otherPages: [conv2Page],
              etag: "e2-1",
            }
          : {
              conversationId: "conv-2",
              pages: [conv2Page],
              otherPages: conv1Pages,
              etag: "e2-2",
            },
      );
      try {
        assert.equal(win.document.getElementById("bar").hidden, false);
        assert.equal(win.document.getElementById("tabs").hidden, false);
        assert.equal(win.document.getElementById("back-bar").hidden, true);
        const tabs = [...win.document.querySelectorAll("#tabs [role='tab']")];
        assert.equal(tabs.length, 2);
        assert.equal(tabs[0].getAttribute("aria-selected"), "true");
        tabs[0].focus();
        tabs[0].dispatchEvent(
          new win.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
        );
        assert.equal(tabs[1].getAttribute("aria-selected"), "true");
        assert.equal(
          win.document.getElementById("frame").src,
          "http://127.0.0.1:41002/?t=abc",
        );

        // Switching conversations resets selection and hides the bar for a 1-page conv.
        win.sidecar.conversationId = "conv-2";
        await triggerPoll();
        assert.equal(win.document.getElementById("bar").hidden, true);
        assert.equal(
          win.document.getElementById("frame").src,
          "http://127.0.0.1:41004/?t=abc",
        );
      } finally {
        win.close();
      }
    }

    // 0 pages in this conversation -> list view with bar hidden; View shows back bar; Back unloads iframe.
    {
      const { win } = await mount({
        conversationId: "conv-1",
        pages: [],
        otherPages: [pageEntry(3, "Other Session Page", { questions: 1, unread: 2 })],
        etag: "e3",
      });
      try {
        assert.equal(win.document.getElementById("bar").hidden, true);
        assert.equal(win.document.getElementById("list-view").hidden, false);
        const viewBtn = win.document.querySelector("#other-list button");
        viewBtn.click();
        assert.equal(win.document.getElementById("bar").hidden, false);
        assert.equal(win.document.getElementById("back-bar").hidden, false);
        assert.equal(win.document.getElementById("back-btn").textContent, "← Pages");
        assert.equal(
          win.document.getElementById("title").textContent,
          "Other Session Page",
        );
        win.document.getElementById("back-btn").click();
        assert.equal(win.document.getElementById("bar").hidden, true);
        assert.equal(win.document.getElementById("list-view").hidden, false);
        assert.equal(win.document.getElementById("frame").src, "about:blank");
      } finally {
        win.close();
      }
    }

    // Already-open iframe stays mounted across a server restart, then unloads on explicit stop.
    {
      let snap = {
        conversationId: "conv-1",
        pages: [pageEntry(1, "Design Review", { questions: 1 })],
        otherPages: [],
        etag: "r1",
      };
      const { win, triggerPoll } = await mount(() => snap);
      try {
        const frame = win.document.getElementById("frame");
        const restartingView = win.document.getElementById("restarting-view");
        const listView = win.document.getElementById("list-view");
        assert.equal(frame.hidden, false);
        assert.equal(frame.src, "http://127.0.0.1:41001/?t=abc");

        // Server restarts on the same port: keep the live iframe untouched.
        snap = {
          conversationId: "conv-1",
          pages: [pageEntry(1, "Design Review", { restarting: true })],
          otherPages: [],
          etag: "r2",
        };
        await triggerPoll();
        assert.equal(frame.hidden, false);
        assert.equal(frame.src, "http://127.0.0.1:41001/?t=abc");
        assert.equal(restartingView.hidden, true);
        assert.equal(listView.hidden, true);

        // Server comes back live: iframe remains loaded without reloading src.
        snap = {
          conversationId: "conv-1",
          pages: [pageEntry(1, "Design Review", { questions: 1 })],
          otherPages: [],
          etag: "r3",
        };
        await triggerPoll();
        assert.equal(frame.hidden, false);
        assert.equal(frame.src, "http://127.0.0.1:41001/?t=abc");

        // Explicit stop removes the page: iframe unloads to about:blank and list view appears.
        snap = { conversationId: "conv-1", pages: [], otherPages: [], etag: "r4" };
        await triggerPoll();
        assert.equal(frame.hidden, true);
        assert.equal(frame.src, "about:blank");
        assert.equal(restartingView.hidden, true);
        assert.equal(listView.hidden, false);
      } finally {
        win.close();
      }
    }

    // Opening the sidecar mid-restart shows the restarting view and loads the iframe once ready.
    {
      let snap = {
        conversationId: "conv-1",
        pages: [pageEntry(1, "Design Review", { restarting: true })],
        otherPages: [],
        etag: "m1",
      };
      const { win, triggerPoll } = await mount(() => snap);
      try {
        const frame = win.document.getElementById("frame");
        const restartingView = win.document.getElementById("restarting-view");
        const listView = win.document.getElementById("list-view");
        assert.equal(restartingView.hidden, false);
        assert.equal(frame.hidden, true);
        assert.equal(frame.src, "");
        assert.equal(listView.hidden, true);

        snap = {
          conversationId: "conv-1",
          pages: [pageEntry(1, "Design Review", { questions: 0 })],
          otherPages: [],
          etag: "m2",
        };
        await triggerPoll();
        assert.equal(restartingView.hidden, true);
        assert.equal(frame.hidden, false);
        assert.equal(frame.src, "http://127.0.0.1:41001/?t=abc");
      } finally {
        win.close();
      }
    }
  });

  it("defaults to the page with questions over alphabetical-first settled pages, pins selection, and updates tab badges in place", async () => {
    const html = readFileSync(join(SIDECAR_DIR, "index.html"), "utf-8").replace(
      /<script src="app\.js"><\/script>/,
      "",
    );
    const appSource = readFileSync(join(SIDECAR_DIR, "app.js"), "utf-8");

    // Motivating case: "Should Leaf…" sorts alphabetically first with 0 questions while
    // "Simplifying Leaf's…" has Questions 2 at tab index 1.
    const raw = [
      {
        page: "/tmp/parts-vs-tabs",
        title: "Should Leaf have both parts and tabs?",
        url: "http://127.0.0.1:41011/?t=abc",
        questions: 0,
        threads: { open: 1, unread: 1 },
        harness: "antigravity",
        claim_session: "conv-1",
        session_name: "Parts vs tabs",
        session_alive: true,
      },
      {
        page: "/tmp/layouts-simplification",
        title: "Simplifying Leaf's layouts, CSS layers, and widgets",
        url: "http://127.0.0.1:41012/?t=abc",
        questions: 2,
        threads: { open: 0, unread: 0 },
        harness: "antigravity",
        claim_session: "conv-1",
        session_name: "Parts vs tabs",
        session_alive: true,
      },
    ];

    let snap = partitionPages(raw, "conv-1");
    assert.deepEqual(
      snap.pages.map((p) => p.page),
      ["/tmp/parts-vs-tabs", "/tmp/layouts-simplification"],
    );

    const win = new Window({ url: "http://sidecar.test/?conversationId=conv-1" });
    let resolvePoll;
    let nextPoll = null;
    const resetPolled = () =>
      new Promise((r) => {
        resolvePoll = r;
      });
    let polled = resetPolled();
    win.setTimeout = (fn) => {
      nextPoll = fn;
      resolvePoll();
      return 1;
    };
    win.clearTimeout = () => {};
    win.sidecar = {
      conversationId: "conv-1",
      fetch: async () => ({ ok: true, status: 200, json: async () => snap }),
    };
    win.document.write(html);
    win.document.close();
    win.eval(appSource);
    await polled;
    const triggerPoll = async () => {
      polled = resetPolled();
      nextPoll();
      await polled;
    };

    try {
      const frame = win.document.getElementById("frame");
      // Opens the Questions 2 page even though it is alphabetically second.
      assert.equal(frame.src, "http://127.0.0.1:41012/?t=abc");
      const tabs = [...win.document.querySelectorAll("#tabs [role='tab']")];
      assert.equal(tabs[0].getAttribute("aria-selected"), "false");
      assert.equal(tabs[1].getAttribute("aria-selected"), "true");
      assert.equal(tabs[0].querySelector(".tab-unread").textContent, "1 unread");
      assert.equal(tabs[0].querySelector(".tab-question").hidden, true);
      assert.equal(tabs[1].querySelector(".tab-question").textContent, "Questions 2");
      assert.match(tabs[1].getAttribute("aria-label"), /Questions 2/);

      // Focus the active tab, then drop its Questions count to 0: DOM nodes update
      // in place (preserving focus), tab order stays fixed, and the iframe stays put.
      tabs[1].focus();
      snap = partitionPages([raw[0], { ...raw[1], questions: 0 }], "conv-1");
      await triggerPoll();
      const tabsAfter = [...win.document.querySelectorAll("#tabs [role='tab']")];
      assert.strictEqual(tabsAfter[1], tabs[1]);
      assert.strictEqual(win.document.activeElement, tabs[1]);
      assert.equal(tabsAfter[1].querySelector(".tab-question").hidden, true);
      assert.equal(frame.src, "http://127.0.0.1:41012/?t=abc");

      // A newly arriving alphabetically-earlier page with Questions > 0 does not yank
      // the already-pinned iframe.
      snap = partitionPages(
        [
          ...raw,
          {
            page: "/tmp/aaa-new-page",
            title: "A Brand New Page",
            url: "http://127.0.0.1:41015/?t=abc",
            questions: 3,
            threads: { open: 0, unread: 0 },
            harness: "antigravity",
            claim_session: "conv-1",
            session_name: "Parts vs tabs",
            session_alive: true,
          },
        ],
        "conv-1",
      );
      await triggerPoll();
      assert.equal(frame.src, "http://127.0.0.1:41012/?t=abc");
      assert.equal(win.document.querySelectorAll("#tabs [role='tab']").length, 3);
    } finally {
      win.close();
    }
  });
});
