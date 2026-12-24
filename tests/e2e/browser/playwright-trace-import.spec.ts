/** A native browser trace remains truthful when turned into commentable Leaf evidence. */
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage, runLeaf } from "../harness/serve.ts";
import { REPO_ROOT, VENV_PYTHON } from "../harness/session.ts";

// The spec starts its own tracing session on a clean context to capture a native archive.
test.use({ trace: "off", watchShifts: false });

interface ImportedAction {
  id: string;
  stream: string;
  callId: string;
  pageId: string | null;
  method: string;
  title: string;
  startTime: number;
  endTime: number;
  error: string | null;
  input: {
    selector: string | null;
    key: string | null;
    point: { x: number; y: number } | null;
    viewport: { width: number; height: number } | null;
  } | null;
  phases: Record<
    string,
    {
      imageId: string | null;
      tree: {
        timestamp: number;
        nodes: Array<{
          path: string;
          role: string | null;
          name: string | null;
          box: unknown;
        }>;
      } | null;
    }
  >;
}

interface ImportedTrace {
  archive: { sha256: string; format: number };
  streams: Array<{ id: string; origin: string }>;
  pages: Array<{ id: string }>;
  actions: ImportedAction[];
  images: Array<{ id: string; kind: string; url: string; timestamp: number }>;
}

const runPy = (code: string, ...args: string[]) =>
  execFileSync(VENV_PYTHON, ["-c", code, ...args], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });

const sha256 = (data: Buffer) => crypto.createHash("sha256").update(data).digest("hex");

async function importTrace(tracePath: string, pageDir: string, env: NodeJS.ProcessEnv) {
  const args = [
    "package",
    "run",
    "playwright",
    "import_trace.py",
    tracePath,
    "--page",
    pageDir,
    "--leaf",
    path.join(REPO_ROOT, "bin", "leaf"),
    "--viewer-url",
    "http://127.0.0.1:63819/",
  ];
  return JSON.parse(await runLeaf(args, env)) as ImportedTrace;
}

test("native trace import keeps pixels, pages, action errors, saved tree identity, and multi-stream identities", async ({
  isolatedSession,
  watchedBrowser,
}) => {
  const tracePath = path.join(isolatedSession.dir, "trace.zip");
  const mediaPage = path.join(isolatedSession.dir, "leaf-page");
  await runLeaf(
    ["page", "init", "--package", "playwright", mediaPage],
    isolatedSession.env,
  );
  fs.writeFileSync(
    path.join(mediaPage, "index.html"),
    leafPage(
      "Trace",
      '<h1 id="t">Trace</h1><lf-trace id="run" source="journey"></lf-trace>',
    ),
    "utf8",
  );

  const context = await watchedBrowser.unwatched.newContext({
    viewport: { width: 640, height: 480 },
  });
  try {
    await context.tracing.start({
      screenshots: true,
      snapshots: { dom: true, screen: true, aria: true },
    });
    await context.tracing.group("Review docs");
    const first = await context.newPage();
    await first.setContent(
      "<style>@keyframes move {to {transform:translateX(180px)}} #moving {animation:move 2s infinite alternate linear}</style>" +
        `<button onclick="this.textContent='Done'">Review</button><button>Review</button><button id="moving">Moving</button><input>`,
    );
    await context.tracing.group("Finish review");
    await first.getByRole("button", { name: "Review", exact: true }).first().click();
    await expect(first.getByRole("button", { name: "Done" })).toBeVisible();
    await context.tracing.groupEnd();
    await first.locator("input").fill("private-input-value");
    await first.locator("input").press("ArrowLeft");
    await first.keyboard.press("Tab");
    await context.tracing.groupEnd();

    const second = await context.newPage();
    await second.setContent("<button>Review</button><button>Review</button>");
    await second.getByRole("button", { name: "Review", exact: true }).nth(1).click();
    await expect(
      second.getByRole("button", { name: "Review", exact: true }).click(),
    ).rejects.toThrow(/strict mode violation/);
    await context.tracing.stop({ path: tracePath });
  } finally {
    await context.close();
  }

  await test.step("native trace import keeps pixels, pages, action errors, and saved tree identity", async () => {
    const original = fs.readFileSync(tracePath);
    const value = await importTrace(tracePath, mediaPage, isolatedSession.env);
    await runLeaf(
      ["data", "set", mediaPage, "journey", "--file", "-"],
      isolatedSession.env,
      {
        input: JSON.stringify(value),
      },
    );

    expect(fs.readFileSync(tracePath).equals(original)).toBe(true);
    expect(value.pages).toHaveLength(2);
    expect(value.actions.some((a) => a.title === "Review docs")).toBe(true);
    expect(
      [...value.actions, ...value.images].every((r) =>
        r.id.includes(value.archive.sha256),
      ),
    ).toBe(true);
    expect(new Set(value.images.map((i) => i.kind))).toEqual(
      new Set(["frame", "checkpoint"]),
    );

    const { imageDigests, nativeEvents, savedTrees } = JSON.parse(
      runPy(
        `import hashlib, json, sys
from zipfile import ZipFile
with ZipFile(sys.argv[1]) as z:
    events = [json.loads(l) for l in z.read("trace.trace").splitlines() if l.strip()]
    print(json.dumps({
        "imageDigests": [hashlib.sha256(z.read(n)).hexdigest() for n in z.namelist() if n.endswith((".jpeg", ".png"))],
        "nativeEvents": events,
        "savedTrees": {e["file"]: json.loads(z.read(e["file"])) for e in events if e.get("type") == "aria-snapshot"},
    }))`,
        tracePath,
      ),
    ) as {
      imageDigests: string[];
      nativeEvents: Record<string, unknown>[];
      savedTrees: Record<string, unknown>;
    };

    const originals = new Set(imageDigests);
    for (const img of value.images) {
      expect(
        originals.has(sha256(fs.readFileSync(path.join(mediaPage, img.url.slice(1))))),
      ).toBe(true);
    }
    expect(value.archive).toEqual({
      sha256: sha256(original),
      format: nativeEvents[0]!["version"],
    });

    const trees = nativeEvents.filter((e) => e["type"] === "aria-snapshot");
    const checkpoints = nativeEvents.filter((e) => e["type"] === "screenshot");
    const nativeCalls = new Map(
      nativeEvents
        .filter((e) => e["type"] === "before")
        .map((e) => [String(e["callId"]), e]),
    );
    const byCall = new Map(value.actions.map((a) => [a.callId, a]));
    const nativeInputs = new Map(
      nativeEvents
        .filter((e) => e["type"] === "input")
        .map((e) => [String(e["callId"]), e]),
    );
    const inputViewports = new Map<string, unknown>();
    for (const e of nativeEvents) {
      const snap =
        e["type"] === "frame-snapshot"
          ? (e["snapshot"] as Record<string, unknown>)
          : null;
      if (snap?.["isMainFrame"] && snap["phase"] === "action") {
        inputViewports.set(String(snap["callId"]), snap["viewport"]);
      }
    }

    expect(nativeInputs.size).toBeGreaterThan(0);
    const inputMethods = new Set(
      [...nativeInputs.keys()].map((id) => byCall.get(id)!.method),
    );
    for (const m of ["click", "fill", "press", "keyboardPress"])
      expect(inputMethods.has(m), m).toBe(true);

    for (const [callId, native] of nativeCalls) {
      const action = byCall.get(callId)!;
      expect(action.method).toBe(native["method"]);
      const nativeInput = nativeInputs.get(callId);
      if (!nativeInput) {
        expect(action.input).toBeNull();
      } else {
        const params = (native["params"] as Record<string, unknown> | undefined) ?? {};
        expect(action.input).toEqual({
          selector: params["selector"] ?? null,
          key: params["key"] ?? null,
          point: nativeInput["point"] ?? null,
          viewport: inputViewports.get(callId) ?? null,
        });
      }
    }

    expect(value.actions.some((a) => Boolean(a.input?.point))).toBe(true);
    const keyboard = value.actions.find((a) => a.method === "keyboardPress")!;
    expect(keyboard.input).toEqual({
      selector: null,
      key: "Tab",
      point: null,
      viewport: inputViewports.get(keyboard.callId) ?? null,
    });
    expect(
      JSON.stringify(value.actions.map((a) => [a.method, a.input, a.title])),
    ).not.toContain("private-input-value");

    const nestedGroup = [...nativeCalls.values()].find(
      (e) => e["title"] === "Finish review",
    )!;
    expect(byCall.get(String(nestedGroup["callId"]))!.title).toBe("Finish review");
    const nestedCalls = [...nativeCalls.values()].filter(
      (e) => e["parentId"] === nestedGroup["callId"],
    );
    expect(
      new Set(nestedCalls.map((e) => byCall.get(String(e["callId"]))!.title)),
    ).toEqual(
      new Set([
        "Review docs · Finish review · Frame.click",
        'Review docs · Finish review · Expect "toBeVisible"',
      ]),
    );
    expect(
      nestedCalls.every((e) => Boolean(byCall.get(String(e["callId"]))!.pageId)),
    ).toBe(true);
    expect(value.actions.some((a) => a.title === "Review docs · Frame.fill")).toBe(
      true,
    );

    const byImage = new Map(value.images.map((i) => [i.id, i]));
    for (const action of value.actions) {
      expect("params" in action).toBe(false);
      for (const [phaseName, phase] of Object.entries(action.phases)) {
        if (phase.tree) {
          const orig = trees.find(
            (e) => e["callId"] === action.callId && e["phase"] === phaseName,
          )!;
          expect(phase.tree.timestamp).toBe(orig["timestamp"]);
          for (const node of phase.tree.nodes) {
            let saved: unknown = savedTrees[String(orig["file"])];
            for (const part of node.path.split("/")) {
              saved = Array.isArray(saved)
                ? saved[Number(part)]
                : (saved as Record<string, unknown>)[part];
            }
            const box =
              saved && typeof saved === "object" && !Array.isArray(saved)
                ? ((saved as Record<string, unknown>)["box"] ?? null)
                : null;
            expect(node.box).toEqual(box);
          }
        }
        if (phase.imageId) {
          const orig = checkpoints.find(
            (e) => e["callId"] === action.callId && e["phase"] === phaseName,
          )!;
          expect(byImage.get(phase.imageId)!.timestamp).toBe(orig["timestamp"]);
        }
      }
    }

    const dupNodes = value.actions
      .flatMap((a) => Object.values(a.phases))
      .find(
        (p) =>
          p.tree &&
          p.tree.nodes.filter((n) => n.role === "button" && n.name === "Review")
            .length === 2,
      )!.tree!.nodes;
    const buttons = dupNodes.filter((n) => n.role === "button" && n.name === "Review");
    expect(buttons[0]!.path).not.toBe(buttons[1]!.path);
    expect(
      value.actions.some((a) =>
        Object.values(a.phases).some((p) =>
          p.tree?.nodes.some((n) => n.name === "Moving" && Boolean(n.box)),
        ),
      ),
    ).toBe(true);

    const failed = value.actions.find((a) => Boolean(a.error))!;
    expect(failed.error).toContain("strict mode violation");
    expect(failed.endTime).toBeGreaterThanOrEqual(failed.startTime);
  });

  await test.step("multiple native streams and complete action records keep distinct identities", async () => {
    const combinedPath = path.join(isolatedSession.dir, "combined.zip");
    runPy(
      `import json, sys
from zipfile import ZipFile
with ZipFile(sys.argv[1]) as src, ZipFile(sys.argv[2], "w") as out:
    for name in src.namelist(): out.writestr(name, src.read(name))
    events = [json.loads(l) for l in src.read("trace.trace").splitlines() if l.strip()]
    calls = {e["callId"]: dict(e) for e in events if e.get("type") == "before"}
    for e in events:
        if e.get("type") == "after": calls[e["callId"]] = {**calls[e["callId"]], **e, "type": "action"}
        elif e.get("type") == "input" and "point" in e: calls[e["callId"]]["point"] = e["point"]
    out.writestr("test.trace", "\\n".join(json.dumps(e) for e in [{**events[0], "origin": "testRunner"}, *calls.values()]))`,
      tracePath,
      combinedPath,
    );
    const value = await importTrace(combinedPath, mediaPage, isolatedSession.env);
    expect(new Set(value.streams.map((s) => s.origin))).toEqual(
      new Set(["library", "testRunner"]),
    );
    const runner = value.actions.filter((a) => a.stream === value.streams[0]!.id);
    const library = value.actions.filter((a) => a.stream === value.streams[1]!.id);
    expect(new Set(runner.map((a) => a.callId))).toEqual(
      new Set(library.map((a) => a.callId)),
    );
    const libIds = new Set(library.map((a) => a.id));
    expect(runner.every((a) => !libIds.has(a.id) && a.pageId === null)).toBe(true);
    expect(runner.some((a) => Boolean(a.error))).toBe(true);
    expect(runner.some((a) => a.title === "Review docs")).toBe(true);
    const libByCall = new Map(library.map((a) => [a.callId, a]));
    for (const action of runner)
      expect(action.method).toBe(libByCall.get(action.callId)!.method);
    const runnerClick = runner.find((a) => Boolean(a.input))!;
    const libraryClick = libByCall.get(runnerClick.callId)!;
    expect(runnerClick.input).toEqual({ ...libraryClick.input, viewport: null });
    expect(libraryClick.input!.viewport).toEqual({ width: 640, height: 480 });
  });
});
