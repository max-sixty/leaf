/** Shared fixtures, panel/motion probes, and CLI/session helpers for
 *  `tests/e2e/browser/floating-panel/` specs. */
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { promisify } from "node:util";
import type {
  Browser,
  BrowserContextOptions,
  CDPSession,
  Locator,
  Page,
} from "playwright/test";
import type * as RaisedErrors from "../../../../dev/leaf_dev/in_page/raised_errors.ts";
import type * as ThreadsInPanel from "../../../../dev/leaf_dev/in_page/threads_in_panel.ts";
import type * as CommandsRan from "../../../in_page/commands_ran.ts";
import type * as RenderFloatingPanel from "../../../in_page/render_floating_panel.ts";
import type * as ShownWindow from "../../../in_page/shown_window.ts";
import type * as ThreadReading from "../../../in_page/thread_reading.ts";
import type * as WalkWords from "../../../in_page/walk_words.ts";
import type * as WidgetPreparation from "../../../in_page/widget_preparation.ts";
import {
  expandResolvedThreads,
  openDevtools,
  panelField,
} from "../../harness/actions.ts";
import { expect } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, LONG_PAGE, runLeaf, type ServedPage } from "../../harness/serve.ts";
import { REPO_ROOT, SERVED_TIMEOUT_MS, VENV_PYTHON } from "../../harness/session.ts";
import {
  evaluateProbe,
  openPage,
  panelMenu,
  panelSettled,
  panelView,
  pressVisible,
  rendered,
  told,
} from "../../harness/waits.ts";
import { appendComment } from "../threads/support.ts";
import { HOLD_MOTION, widgetFixture } from "../widgets/helpers.ts";

const execFileAsync = promisify(execFile);
const PANEL_SEL = ".lf-floating-panel";

export const renderFloatingPanel = inPage<typeof RenderFloatingPanel>(
  "tests/in_page/render_floating_panel.js",
);
export const commandsRan = inPage<typeof CommandsRan>("tests/in_page/commands_ran.js");
export const shownWindow = inPage<typeof ShownWindow>("tests/in_page/shown_window.js");
export const threadReading = inPage<typeof ThreadReading>(
  "tests/in_page/thread_reading.js",
);
export const walkWords = inPage<typeof WalkWords>("tests/in_page/walk_words.js");
export const widgetPreparation = inPage<typeof WidgetPreparation>(
  "tests/in_page/widget_preparation.js",
);
export const raisedErrors = inPage<typeof RaisedErrors>(
  "dev/leaf_dev/in_page/raised_errors.js",
);
export const threadsInPanel = inPage<typeof ThreadsInPanel>(
  "dev/leaf_dev/in_page/threads_in_panel.js",
);

export const EDITOR_ROOTS =
  "window.editorRoots=new Map();const _a=Element.prototype.attachShadow;Element.prototype.attachShadow=function(o){const r=_a.call(this,o);if(this.localName==='leaf-text')window.editorRoots.set(this,r);return r;};";

export const FAKE_RECOGNITION =
  "window.lfRecognizers=[];window.SpeechRecognition=class{constructor(){this.aborted=false;window.lfRecognizers.push(this);}start(){setTimeout(()=>this.onstart?.());}stop(){setTimeout(()=>this.onend?.());}abort(){this.aborted=true;}};";

const FRAMES_SCRIPT = fs.readFileSync(
  path.join(REPO_ROOT, "dev", "leaf_dev", "frames.js"),
  "utf8",
);

export const QUESTION_PAGE = leafPage(
  "question",
  `<h1 id="t">Ask</h1><lf-group id="schema-decision" label="How should the schema migrate?"><h3 id="schema-decision-h">How should the schema migrate?</h3><lf-options id="schema"><lf-option id="shim" label="Shim the old schema"><strong>Shim the old schema</strong> Fastest to ship.</lf-option><lf-option id="stage" label="Migrate in stages"><strong>Migrate in stages</strong> Table by table.</lf-option></lf-options></lf-group><lf-group id="queue-decision" label="Which queue takes the retries?"><h3 id="queue-decision-h">Which queue takes the retries?</h3><lf-options id="queues"><lf-option id="fast" label="The fast queue"><strong>The fast queue</strong> Shared.</lf-option><lf-option id="slow" label="The slow queue"><strong>The slow queue</strong> Its own.</lf-option></lf-options></lf-group>`,
);

export const AGENDA_PAGE = leafPage(
  "agenda",
  `<h1 id="t">Workshop</h1><p id="agenda">The sample agenda has room for one more topic.</p><p id="lunch">The schedule leaves an hour at noon for lunch.</p>`,
);

export const PAGE_ANNOTATED = LONG_PAGE.replace(
  "<body>",
  '<body data-annotations="page">',
);

export const STRAY_LETTERS_PAGE = leafPage(
  "stray letters",
  `<h1 id="t">Notes</h1><p id="lede">Your agent gives every plan, review and design an interface of its own, which you explore, question and decide on.</p><p><a id="on" href="#later">Read on</a></p><h2 id="later">Later</h2><p>The rest of the notes.</p>`,
);

export const UNDO_PAGE = leafPage(
  "undo",
  `<h1 id="h">Undo</h1><lf-draft id="note-cli"><pre>First line of the note.\n\nSecond paragraph of the note.</pre></lf-draft><lf-group id="picks-decision" label="Should we keep the mounts?"><h2 id="picks-decision-h">Should we keep the mounts?</h2><lf-options id="picks"><lf-option id="opt-a">Keep the mounts</lf-option><lf-option id="opt-b" selected>Replace the mounts</lf-option></lf-options></lf-group>`,
);

export const LOCAL_WIDGET_FILES: Readonly<Record<string, string>> = {
  "page/registry.json": JSON.stringify({
    "lf-local": {
      description: "A page-owned local widget.",
      attributes: { properties: { choice: { type: "string" } }, required: ["id"] },
      content: "empty",
      verbs: { choose: { unit: "widget", record: { kind: "value", attr: "choice" } } },
      example: '<lf-local id="local-example" choice="idle"></lf-local>',
    },
  }),
  "page/widgets/lf-local.js": widgetFixture("local-widget.js"),
};

export interface EditorRootsWindow extends Window {
  editorRoots?: Map<Element, ShadowRoot>;
  lfRecognizers?: Array<{
    aborted: boolean;
    onresult?: (e: { results: [[{ transcript: string }]] }) => void;
  }>;
  lfFrames?: {
    begin(read: () => unknown): void;
    inputs(): number;
    end(): Array<{ at: number; inputs: number; read: unknown }>;
  };
  __lfHeld?: Animation[];
  __lfAnimate?: typeof Element.prototype.animate;
}

export const panel = (page: Page) => page.locator(PANEL_SEL);
export const leafBtn = (page: Page) => page.locator(".lf-fp-leaf");
export const viewOf = (page: Page, route: string) => page.locator(panelView(route));
export const field = (page: Page) => panelField(page);
export const lead = (page: Page) =>
  page.locator(".lf-fp-field .lf-compose-placeholder-lead");
export const opening = (page: Page) =>
  page.locator(`${panelView("thread")} .lf-msg-text`).first();
export const tabBtn = (page: Page, name: string) =>
  page.locator(".lf-fp-controls .lf-fp-filters button", { hasText: name });

export const expectRest = (page: Page, rest: "mark" | "row", msg?: string) =>
  expect(panel(page), msg).toHaveAttribute("data-lf-rest", rest);
export const expectPlaceholder = (page: Page, val: string | RegExp) =>
  expect(field(page)).toHaveAttribute("placeholder", val);
export const expectSays = (page: Page, says: string) =>
  expect(field(page)).toHaveAttribute("data-lf-says", says);
export const expectValue = (page: Page, val: string) =>
  expect(field(page)).toHaveJSProperty("value", val);
export const expectSelected = (loc: Locator) =>
  expect(loc).toHaveAttribute("aria-selected", "true");
export const headOf = (page: Page, sel: string) => page.locator(`.lf-fp-head ${sel}`);
export const inField = (page: Page, sel: string) => page.locator(`.lf-fp-field ${sel}`);
export const selectionText = (page: Page) =>
  page.evaluate(() => getSelection()?.toString() ?? "");
export const rects = (page: Page, ...sels: readonly string[]) =>
  page.evaluate(
    (ss: readonly string[]) =>
      ss.map(
        (s) =>
          document.querySelector(s)!.getBoundingClientRect().toJSON() as Record<
            "x" | "y" | "left" | "top" | "right" | "bottom" | "width" | "height",
            number
          >,
      ),
    sels,
  );

export async function press(page: Page, ...keys: readonly string[]): Promise<void> {
  for (const key of keys) await page.keyboard.press(key);
}

export async function fromBody(page: Page, ...keys: readonly string[]): Promise<void> {
  await page.locator("body").focus();
  await press(page, ...keys);
}

export async function floating(page: Page, url: string): Promise<Page> {
  await openPage(page, url);
  await expect(panel(page)).toBeVisible();
  return page;
}

export async function withPage<T>(
  pagePromise: Promise<Page>,
  fn: (page: Page) => Promise<T>,
): Promise<T> {
  const page = await pagePromise;
  try {
    return await fn(page);
  } finally {
    await page.context().close();
  }
}

export async function openWithScript(
  browser: Browser,
  url: string,
  initScript: string,
  options?: BrowserContextOptions,
): Promise<Page> {
  const page = await browser.newPage(options);
  await page.addInitScript(initScript);
  return floating(page, url);
}

export const openTouchPage = async (
  browser: Browser,
  url: string,
  opts?: { width?: number; height?: number; isMobile?: boolean },
): Promise<Page> =>
  floating(
    await browser.newPage({
      viewport: { width: opts?.width ?? 390, height: opts?.height ?? 844 },
      hasTouch: true,
      ...(opts?.isMobile ? { isMobile: true } : {}),
    }),
    url,
  );

export async function settled(page: Page): Promise<void> {
  await rendered(page);
  await expect
    .poll(() => evaluateProbe<boolean>(page, "restingIn", PANEL_SEL))
    .toBe(true);
}

type Fields = Readonly<Record<string, unknown>>;
const replyEvent = (
  served: ServedPage,
  author: "agent" | "user",
  parent: string,
  text: string,
  fields?: Fields,
) =>
  served.appendEvent({
    kind: "reply",
    author,
    ...(author === "agent" ? { agent: "Claude" } : {}),
    parent,
    revision: 1,
    text,
    ...fields,
  }).id;

export const agentSaid = (
  served: ServedPage,
  parent: string,
  text: string,
  fields?: Fields,
) => replyEvent(served, "agent", parent, text, fields);

export const userSaid = (
  served: ServedPage,
  parent: string,
  text: string,
  fields?: Fields,
) => replyEvent(served, "user", parent, text, fields);

export function agendaThreads(served: ServedPage): void {
  appendComment(served, "Is lunch provided?", {
    anchor: { element: "lunch", quote: "schedule leaves" },
  });
  appendComment(served, "Who signs off?");
  appendComment(served, "Kickoff length", {
    anchor: { element: "agenda", quote: "one more topic" },
  });
}

export async function panelMenuAt(
  page: Page,
  at?: "navigate" | "annotate" | "versions",
  options?: { readonly touch?: boolean },
): Promise<Locator> {
  const touch = options?.touch ?? false;
  let menu: Locator;
  if (!touch) {
    menu = await panelMenu(page);
  } else {
    const host = panel(page);
    const tap = async (c: Locator) => {
      if ((await host.getAttribute("data-lf-open")) !== null) {
        await panelSettled(page);
        await c.scrollIntoViewIfNeeded();
      }
      await pressVisible(page, c, { touch: true });
    };
    const open = await host.getAttribute("data-lf-open");
    if (open !== "menu") {
      const back = page
        .locator(".lf-fp-head")
        .getByRole("button", { name: "Back to Menu", exact: true });
      if ((await back.count()) > 0) await tap(back);
      else {
        if (open !== "work-list" && open !== "threads") {
          await tap(leafBtn(page));
          if ((await host.getAttribute("data-lf-open")) === null)
            await tap(leafBtn(page));
        }
        await tap(tabBtn(page, "Menu"));
      }
    }
    await panelSettled(page, true, "menu");
    menu = viewOf(page, "menu");
  }
  if (!at) return menu;
  const route = at === "versions" ? "versions" : "group";
  const door = at === "versions" ? "versions" : `group:${at}`;
  await pressVisible(page, menu.locator(`.lf-fp-item[data-lf-row="${door}"]`), {
    touch,
  });
  await panelSettled(page, true, route);
  return viewOf(page, route);
}

export async function showDone(page: Page): Promise<Locator> {
  const view = viewOf(page, "work-list");
  const done = '[data-lf-walk-key^="group:done:"]';
  const heading = view.locator(done);
  if ((await heading.getAttribute("aria-expanded")) !== "true") await heading.click();
  await panelSettled(page, true, "work-list");
  return view.locator(`.lf-rows-head:has(> ${done}) ~ .lf-fp-work-item`);
}

export async function showResolved(page: Page): Promise<Locator> {
  if ((await panel(page).getAttribute("data-lf-open")) !== "threads") {
    await leafBtn(page).click();
    await panelSettled(page, true, "threads");
  }
  await expandResolvedThreads(page);
  await panelSettled(page, true, "threads");
  return viewOf(page, "threads").locator(".lf-fp-thread[data-lf-resolved]");
}

interface ThreadSeats {
  readonly name: [number, number];
  readonly back: [number, number, number, number] | null;
  readonly on: [number, number, number, number] | null;
  readonly settle: [number, number, number, number] | null;
  readonly close: [number, number, number, number] | null;
}

const SEAT_FN = `() => {
  const s = (sel) => { const b = document.querySelector(sel)?.getBoundingClientRect(); return b ? [b.left, b.top, b.right, b.bottom] : null; };
  const t = s(".lf-fp-head .lf-fp-title");
  return { name: [t[0], t[1]], back: s(".lf-fp-head .lf-fp-back"), on: s(".lf-fp-head .lf-fp-work-page"), settle: s(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)"), close: s(".lf-fp-head .lf-fp-close") };
}`;

export const readSeats = (page: Page): Promise<ThreadSeats> =>
  page.evaluate(`(${SEAT_FN})()`) as Promise<ThreadSeats>;

export async function pressOn(
  page: Page,
  selector: string,
  by: "pointer" | "key",
): Promise<void> {
  if (by === "key") {
    await page.locator(selector).focus();
    await page.keyboard.press("Enter");
  } else {
    await page.locator(selector).click();
  }
}

export async function withHeadHeld(
  page: Page,
  pressSelector: string,
  body: () => Promise<void>,
): Promise<void> {
  await page.evaluate(FRAMES_SCRIPT);
  const [inputs, stood] = await page.evaluate(
    ([pressSel, seatSrc]: readonly [string, string]) => {
      const f = (window as EditorRootsWindow).lfFrames!;
      const seatFn = (0, eval)(`(${seatSrc})`) as () => ThreadSeats;
      const read = () => {
        const el = document.querySelector<HTMLElement>(pressSel);
        return {
          seats: seatFn(),
          press: el?.checkVisibility() ? el.getBoundingClientRect().top : null,
        };
      };
      const before = f.inputs();
      f.begin(read);
      return [before, read()] as const;
    },
    [pressSelector, SEAT_FN] as const,
  );
  await body();
  await settled(page);
  const frames = (await page.evaluate(() =>
    (window as EditorRootsWindow).lfFrames!.end(),
  )) as Array<{ inputs: number; read: { seats: unknown; press: number | null } }>;
  expect(
    frames.some((f) => f.inputs > inputs),
    "no frame drew the press",
  ).toBe(true);
  const carried = frames
    .map((f) => f.read)
    .filter(
      (r) =>
        JSON.stringify(r.seats) !== JSON.stringify(stood.seats) ||
        (r.press !== null && r.press !== stood.press),
    );
  expect(carried, JSON.stringify({ stood, carried: carried.slice(0, 3) })).toEqual([]);
}

const HAS_HEIGHT_ANIM = `() => document.querySelector(".lf-fp-card").getAnimations().some(a => a.effect?.getKeyframes?.().some(k => "height" in k))`;

export const hasCssHeightTransition = (page: Page): Promise<boolean> =>
  page.evaluate(`(${HAS_HEIGHT_ANIM})()`) as Promise<boolean>;

export const holdPanelHeight = (page: Page): Promise<void> =>
  page.evaluate((src: string) => {
    const win = window as EditorRootsWindow;
    if (!win.__lfAnimate) win.__lfAnimate = Element.prototype.animate;
    (0, eval)(src);
  }, HOLD_MOTION);

export async function pausePanelTransitions(page: Page): Promise<void> {
  await page.waitForFunction(`(${HAS_HEIGHT_ANIM})()`);
  await page.evaluate(() =>
    document
      .querySelector(".lf-floating-panel")!
      .getAnimations({ subtree: true })
      .forEach((a) => {
        a.pause();
        a.currentTime = 0;
      }),
  );
}

export async function finishPanelTransitions(page: Page): Promise<void> {
  await page.evaluate(() => {
    const win = window as EditorRootsWindow;
    if (win.__lfAnimate) {
      Element.prototype.animate = win.__lfAnimate;
      delete win.__lfAnimate;
    }
    (win.__lfHeld ?? []).splice(0).forEach((a) => {
      if (a.playState !== "idle") a.finish();
    });
    document
      .querySelector(".lf-floating-panel")
      ?.getAnimations({ subtree: true })
      .forEach((a) => a.finish());
  });
  await settled(page);
}

export async function holdPageMotion(page: Page): Promise<CDPSession> {
  const session = await openDevtools(page);
  await session.send("Animation.enable");
  await session.send("Animation.setPlaybackRate", { playbackRate: 0 });
  return session;
}

export const preferredRest = (page: Page): Promise<string | null> =>
  page.evaluate(() => {
    const c = document.cookie.split("; ").find((e) => e.startsWith("lf-chrome-rest="));
    return c ? (JSON.parse(decodeURIComponent(c.slice(15))) as string) : null;
  });

export async function leafJson<T = Record<string, unknown>>(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<T> {
  return JSON.parse((await runLeaf(args, env)).trim().split("\n").at(-1)!) as T;
}

export async function runPy<T = unknown>(
  code: string,
  env: NodeJS.ProcessEnv,
  args: readonly string[] = [],
): Promise<T> {
  const { stdout } = await execFileAsync(VENV_PYTHON, ["-P", "-c", code, ...args], {
    cwd: REPO_ROOT,
    env,
    timeout: SERVED_TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout.trim() ? (JSON.parse(stdout) as T) : (undefined as T);
}

const CLAIM_PY = `import json,os,secrets,sys; from pathlib import Path; from leaf.base import harness,service,sessions,state
p=json.loads(sys.argv[1]); page,fields=Path(p["d"]),p["f"]
obs=sessions.session_record(fields.get("id","s1")); obs=obs if obs and obs["provider"] else None
r={"page":str(page.resolve()),"id":"s1","harness":harness.HARNESSES["claude-code"].name,"pid":os.getpid(),"agent":"Claude","cwd":str(Path.cwd()),"ts":state.now_iso(),"turn":obs["turn"] if obs else "turn-1","turn_opened":obs["turn_opened"] if obs else state.now_iso(),"turn_closed":obs["turn_closed"] if obs else None,**fields}
s=sessions.write_session({**sessions.ensure_session(r["id"],{"pid":r["pid"]}),**{k:r[k] for k in ("turn","turn_opened","turn_closed")}})
c={k:v for k,v in r.items() if k not in ("pid","turn","turn_opened","turn_closed")}; c["generation"]=s["generation"]; c["acquisition"]=fields.get("acquisition",secrets.token_hex(16))
service.publish_claim(page,c); print(json.dumps(service.page_claim(page)))`;

export const recordClaim = (
  pageDir: string,
  env: NodeJS.ProcessEnv,
  fields?: Readonly<Record<string, unknown>>,
) =>
  runPy<Record<string, unknown>>(CLAIM_PY, env, [
    JSON.stringify({ d: pageDir, f: fields ?? {} }),
  ]);

const WORKING_PY = `import json,sys; from pathlib import Path; from click.testing import CliRunner
from leaf.log import event_log; from leaf.records.tasks import TaskReading; from leaf.commands import cli
d,line=Path(sys.argv[1]),sys.argv[2]; r=CliRunner()
t=next((x for x in TaskReading(event_log.read_events(d)).open_own_tasks if x["source"]["subject"]=={"kind":"page"}),None)
if t is None:
 res=r.invoke(cli.cli,["task","create",str(d),"page","--title",line[:80]]); assert res.exit_code==0,res.output; t=json.loads(res.output.splitlines()[-1])
res=r.invoke(cli.cli,["task","status",str(d),t["id"],"running","--text",line]); assert res.exit_code==0,res.output`;

export const working = (pageDir: string, line: string, env: NodeJS.ProcessEnv) =>
  runPy<void>(WORKING_PY, env, [pageDir, line]);

export const postReply = (
  pageDir: string,
  address: Readonly<Record<string, string>>,
  text: string,
  env: NodeJS.ProcessEnv,
  opts?: Readonly<Record<string, unknown>>,
) =>
  runPy<{ readonly id: string; readonly ts: string }>(
    `import json,sys; from pathlib import Path; from leaf.agents import thread; p=json.loads(sys.argv[1]); print(json.dumps(thread.post_reply(Path(p["d"]),p["a"],p["t"],**p["o"])))`,
    env,
    [JSON.stringify({ d: pageDir, a: address, t: text, o: opts ?? {} })],
  );

const CLAIM_CODEX_PY = `import os,secrets,sys; from pathlib import Path
from leaf.base import harness,leases,service,sessions,state; from leaf.records import transaction; from leaf.records.event_contracts import hand_over
d=Path(sys.argv[1]); s=sessions.write_session({**sessions.ensure_session("codex-thread",{"pid":os.getpid()}),"turn":"turn-1","turn_opened":state.now_iso(),"turn_closed":None})
service.publish_claim(d,{"page":str(d.resolve()),"id":"codex-thread","harness":harness.HARNESSES["codex"].name,"agent":"Codex","cwd":str(Path.cwd()),"ts":state.now_iso(),"generation":s["generation"],"acquisition":secrets.token_hex(16)})
lease=leases.take_wait_lease(leases.waiter_lease_path(d,service.page_claim(d)["id"])); assert lease
with transaction.PageTransaction(d) as tx: hand_over(tx)
print("ready",flush=True); sys.stdin.read()`;

export async function withCodexClaim(
  pageDir: string,
  env: NodeJS.ProcessEnv,
  body: () => Promise<void>,
): Promise<void> {
  const child = spawn(VENV_PYTHON, ["-P", "-c", CLAIM_CODEX_PY, pageDir], {
    cwd: REPO_ROOT,
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let err = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (c: string) => {
    err += c;
  });
  const exited = new Promise<number | null>((r) => child.once("exit", r));
  const lines = readline.createInterface({ input: child.stdout });
  await new Promise<void>((resolve, reject) => {
    lines.once("line", (l) =>
      l.trim() === "ready" ? resolve() : reject(new Error(l)),
    );
    child.once("error", reject);
    void exited.then((c) =>
      reject(new Error(`withCodexClaim (${String(c)}):\n${err}`)),
    );
  });
  lines.close();
  try {
    await body();
  } finally {
    child.stdin.end();
    await exited;
  }
}

export const decodePngRgba = (page: Page, png: Uint8Array) =>
  page.evaluate(async (encoded: string) => {
    const raw = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([raw], { type: "image/png" }));
    const canvas = Object.assign(document.createElement("canvas"), {
      width: bmp.width,
      height: bmp.height,
    });
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { width, height, data: [...data] };
  }, Buffer.from(png).toString("base64"));

export interface AxNode {
  readonly role: string;
  readonly name: string;
  readonly value: string;
  readonly children: readonly AxNode[];
}

export async function accessibleTree(locator: Locator): Promise<AxNode> {
  const cdp = await openDevtools(locator.page());
  try {
    await locator.evaluate((n) => {
      (window as Window & { __lfAx?: Element }).__lfAx = n;
    });
    const held = (await cdp.send("Runtime.evaluate", {
      expression:
        "(() => { const n = window.__lfAx; delete window.__lfAx; return n; })()",
    })) as { result: { objectId: string } };
    const partial = (await cdp.send("Accessibility.getPartialAXTree", {
      objectId: held.result.objectId,
      fetchRelatives: false,
    })) as { nodes: Array<{ nodeId: string }> };
    type RawAx = {
      nodeId: string;
      ignored?: boolean;
      role: { value: string };
      name?: { value: string };
      value?: { value: string };
      childIds?: string[];
    };
    const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as {
      nodes: RawAx[];
    };
    const byId = new Map(nodes.map((n) => [n.nodeId, n]));
    const read = (n: RawAx, keep = false): AxNode[] => {
      const children = (n.childIds ?? []).flatMap((id) =>
        byId.has(id) ? read(byId.get(id)!) : [],
      );
      return n.ignored && !keep
        ? children
        : [
            {
              role: n.role.value,
              name: n.name?.value ?? "",
              value: n.value?.value ?? "",
              children,
            },
          ];
    };
    return read(byId.get(partial.nodes[0]!.nodeId)!, true)[0]!;
  } finally {
    await cdp.detach();
  }
}

export const waitTwoFrames = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r())),
      ),
  );

export const pressAndHead = (page: Page, toggleSelector: string) =>
  page.evaluate(
    (toggle: string) =>
      new Promise<{ toggle: number; head: number; page: number }>((done) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() =>
            done({
              toggle: document.querySelector(toggle)!.getBoundingClientRect().top,
              head: document.querySelector(".lf-fp-head")!.getBoundingClientRect().top,
              page: scrollY,
            }),
          ),
        ),
      ),
    toggleSelector,
  );

export async function writeHandoverAndTell(served: ServedPage, page: Page) {
  served.appendEvent({ kind: "handover", author: "agent" });
  await told(page);
}

export async function latestRevision(pageDir: string, env: NodeJS.ProcessEnv) {
  const { active, source } = await leafJson<{
    active: { revision: number };
    source: { digest: string };
  }>(["page", "state", pageDir], env);
  return { revision: active.revision, digest: source.digest };
}
