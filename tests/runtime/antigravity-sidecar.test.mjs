import assert from "node:assert/strict";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  partitionPages,
  readSessionPages,
  resolveStateHome,
  writeAppEndpoint,
} from "../../sidecars/leaf/state.mjs";

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), "leaf-sidecar-test-"));
}

describe("Antigravity Leaf sidecar state reader and endpoint publisher", () => {
  it("writes canonical antigravity-app@65.json with 0600 permissions, inferred app_data, and exact frame_ancestors", () => {
    const root = makeTempDir();
    try {
      const env = {
        XDG_STATE_HOME: join(root, "xdg"),
        ANTIGRAVITY_LS_ADDRESS: "127.0.0.1:58802",
        ANTIGRAVITY_CSRF_TOKEN: "secret-token",
        ANTIGRAVITY_AGENTAPI_EXE: "/opt/agy/agentapi",
        ANTIGRAVITY_EXECUTABLE_DATA_DIR: "/tmp/app_data/sidecar_data/leaf/leaf",
        ANTIGRAVITY_SIDECAR_WEB_PORT: "58912",
      };
      assert.equal(
        writeAppEndpoint(env, {
          pid: 4242,
          frameAncestors: [
            "vscode-file://vscode-app",
            "file://",
            "*",
            "null",
            "https://*.evil.test",
          ],
        }),
        true,
      );
      const target = join(resolveStateHome(env), "antigravity-app@65.json");
      const mode = statSync(target).mode & 0o777;
      assert.equal(mode, 0o600);
      assert.deepEqual(JSON.parse(readFileSync(target, "utf-8")), {
        format: "leaf-antigravity-app/65",
        address: "127.0.0.1:58802",
        token: "secret-token",
        pid: 4242,
        exe: "/opt/agy/agentapi",
        app_data: "/tmp/app_data",
        frame_ancestors: [
          "file:",
          "http://127.0.0.1:58912",
          "http://localhost:58912",
          "vscode-file://vscode-app",
        ],
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("skips publishing when LS address is missing and allows empty CSRF token", () => {
    const root = makeTempDir();
    try {
      assert.equal(writeAppEndpoint({ XDG_STATE_HOME: root }, { pid: 4242 }), false);
      assert.equal(
        writeAppEndpoint(
          { XDG_STATE_HOME: root, ANTIGRAVITY_LS_ADDRESS: "127.0.0.1:58802" },
          { pid: 4242 },
        ),
        true,
      );
      const target = join(
        resolveStateHome({ XDG_STATE_HOME: root }),
        "antigravity-app@65.json",
      );
      assert.equal(JSON.parse(readFileSync(target, "utf-8")).token, "");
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
            on_user: 2,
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
            on_user: 0,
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
            on_user: null,
            threads: null,
            harness: "antigravity",
            claim_session: "conv-1",
            session_name: null,
            session_alive: false,
          },
          {
            page: "/tmp/p4",
            title: "Closed Served Page",
            url: "http://127.0.0.1:41004/?t=abc",
            on_user: null,
            threads: null,
            harness: "antigravity",
            claim_session: "conv-1",
            session_name: null,
            session_alive: true,
          },
        ],
      };
      writeFileSync(
        fakeLauncher,
        `#!/bin/sh\ncat <<'EOF'\n${JSON.stringify(sample)}\nEOF\n`,
      );
      chmodSync(fakeLauncher, 0o755);

      const result = await readSessionPages("conv-1", { launcher: fakeLauncher });
      assert.equal(result.conversationId, "conv-1");
      assert.equal(result.pages.length, 1);
      assert.equal(result.pages[0].title, "Design Review");
      assert.equal(result.pages[0].on_user, 2);
      assert.deepEqual(result.pages[0].threads, { open: 3, unread: 1 });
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
});
