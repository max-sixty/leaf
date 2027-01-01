/** The tab's interaction log: what it records of a gesture, and what it leaves out. Its
 *  bounded backlog is `tests/runtime/interaction-log.test.mjs`. */
import {
  openPanelThread,
  pageComment,
  panelField,
  reviseSource,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import {
  interactionLogged,
  type Observation,
  readObservations,
  setFullTrace,
} from "../../harness/interaction-log.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  openPage,
  panelSettled,
  rendered,
  sending,
  told,
} from "../../harness/waits.ts";
import { drainBrowserErrors } from "../../harness/watches.ts";
import { pagePath } from "../startup/helpers.ts";
import { LOCAL_FILES, preparation } from "./helpers.ts";

const aims = (row: Observation, part: string) =>
  Boolean(row.target?.some((node) => node.includes(part)));

for (const full of [false, true]) {
  test(`the trace ${full ? "keeps the user's words under full_trace" : "says what was used and when, without the user's words"}`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    if (full) setFullTrace(isolatedSession.env);
    const served = await serve(
      leafPage(
        "Trace words",
        '<h1 id="trace-end">Trace words</h1><p id="trace-read">selectedwords</p>' +
          '<input id="trace-entry" aria-label="labelwords">' +
          '<textarea id="trace-note" aria-label="Note"></textarea>',
      ),
    );
    await openPage(page, served.url);
    const note = page.locator("#trace-note");
    await page.locator("#trace-entry").pressSequentially("typedwords");
    await note.evaluate((node: HTMLTextAreaElement) => {
      node.value = "pastedwords";
    });
    await note.press("ControlOrMeta+a");
    await note.press("ControlOrMeta+x");
    await note.press("ControlOrMeta+v");
    await expect(note).toHaveValue("pastedwords");
    await page.locator("#trace-read").selectText();
    const files = await page.evaluateHandle(() => {
      const carried = new DataTransfer();
      carried.items.add(new File(["body"], "droppedwords.txt"));
      return carried;
    });
    await note.dispatchEvent("drop", { dataTransfer: files });
    await Promise.all([
      interactionLogged(page, "click"),
      page.locator("#trace-end").click(),
    ]);

    const rows = readObservations(served.pageDir);
    const trace = JSON.stringify(rows);
    const pressed = rows.filter((row) => row.type === "keydown");
    const letters = pressed
      .map((row) => row.key ?? "")
      .filter((key) => key.length === 1)
      .join("");
    const words = [
      "typedwords",
      "pastedwords",
      "selectedwords",
      "droppedwords",
      "labelwords",
      "trace-entry",
    ];
    expect(words.filter((word) => trace.includes(word))).toEqual(full ? words : []);
    expect(letters.includes("typedwords")).toBe(full);
    expect(pressed.length).toBeGreaterThanOrEqual("typedwords".length);
    if (full) return;
    expect(rows.filter((row) => row.code)).toEqual([]);
    expect(
      rows.filter((row) => row.type === "input").map((row) => row.control),
    ).toEqual(expect.arrayContaining(["input", "textarea"]));
    expect(rows.map((row) => row.type)).toEqual(
      expect.arrayContaining(["paste", "drop", "selectionchange"]),
    );
  });
}

test("gestures that change no page state are recorded beside the server's requests", async ({
  isolatedSession,
  page,
  serve,
}) => {
  setFullTrace(isolatedSession.env);
  const served = await serve(
    leafPage(
      "Interaction trace",
      '<h1>Interaction trace</h1><input id="trace-input" aria-label="Entry">' +
        '<button id="trace-button">Continue</button>' +
        '<textarea id="trace-note" aria-label="Note"></textarea>',
    ),
  );
  await openPage(page, served.url);
  const recorded = (type: string, act: () => Promise<unknown>) =>
    Promise.all([interactionLogged(page, type), act()]);
  const oversized = "é".repeat(25_000);
  await recorded("input", () => page.locator("#trace-input").fill("hello"));
  await recorded("click", () => page.locator("#trace-button").click());
  await recorded("focusin", () => page.locator("#trace-note").focus());
  await page.locator("h1").click();
  await recorded("command", () => page.keyboard.press("?"));
  await recorded("interaction_omitted", () =>
    page.locator("#trace-input").fill(oversized),
  );

  const rows = readObservations(served.pageDir);
  const ofType = (type: string) => rows.filter((row) => row.type === type);
  const [inputs, clicks, commands] = ["input", "click", "command"].map(ofType) as [
    Observation[],
    Observation[],
    Observation[],
  ];
  expect(
    inputs.some((row) => row.value === "hello" && aims(row, "input#trace-input")),
  ).toBe(true);
  expect(clicks.some((row) => aims(row, "button#trace-button"))).toBe(true);
  // leaf.page's Worker starts the visitor's container on a text box's focus.
  const focused = new Map(
    ofType("focusin").map((row) => [row.control, row.textBox] as const),
  );
  expect(focused.get("textarea#trace-note")).toBe(true);
  expect(focused.has("input#trace-input")).toBe(true);
  expect(focused.get("input#trace-input")).toBeUndefined();
  expect(commands.find((row) => row["id"] === "command.reference.open")).toEqual(
    expect.objectContaining({
      title: expect.stringMatching(/./),
      description: expect.anything(),
      binding: "?",
    }),
  );
  expect(new Set([...inputs, ...clicks, ...commands].map((row) => row.tab)).size).toBe(
    1,
  );

  // Every record the fill made over the limit is omitted: its input in either engine,
  // and in Firefox, whose driver types as an input method, the composition's end too.
  const omitted = ofType("interaction_omitted");
  expect(omitted.map((row) => row["originalType"])).toContain("input");
  for (const row of omitted) {
    expect(row).toMatchObject({
      reason: "record_exceeds_limit",
      visibility: "visible",
      observed_at: expect.stringMatching(/./),
    });
    expect(row["bytes"]).toBeGreaterThan(40_000);
    expect(row.monotonic_ms).toBeGreaterThanOrEqual(0);
  }
  expect(JSON.stringify(rows)).not.toContain(oversized);

  // The page's own document is a request its server answered, beside the gestures.
  const answered = rows.filter((row) => row.source === "server");
  expect(answered).toContainEqual(
    expect.objectContaining({ method: "GET", path: pagePath(page.url()), status: 200 }),
  );
  const housekeeping = ["/api/stream", "/api/reader"];
  expect(
    answered.filter(
      (row) =>
        ["/api/interaction", ...housekeeping].includes(row.path!) && row.status! < 400,
    ),
  ).toEqual([]);
  expect(
    rows.filter(
      (row) =>
        row.source === "client" &&
        row.type === "resource" &&
        housekeeping.includes(row.path!),
    ),
  ).toEqual([]);
});

// One browser clock spans the user's send and the reply's words on screen. A reply behind
// the closed panel has no visible words.
test("the trace times a reply once, when the panel first shows its words", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Timing feedback",
      '<h1>Timing feedback</h1><lf-local id="timing-local" choice="idle"></lf-local>',
    ),
    { files: LOCAL_FILES },
  );
  await openPage(page, served.url);
  await writeField(await pageComment(page), "Which job comes first?");
  await sending(page, "the timing question", () => page.locator(".lf-fp-send").click());
  // The send opens the new thread's view; put it away, so the reply arrives unseen.
  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);
  const question = (await served.readEvents()).find(
    (event) => event.kind === "comment" && event.author === "user",
  )!;
  const asked = String(question.id);
  const answer = await served.appendEvent({
    kind: "reply",
    author: "agent",
    revision: 1,
    parent: asked,
    responds: asked,
    text: "The roof comes first.",
  });
  await told(page);
  // This gesture's record follows any the reply's arrival queued, so once the server has
  // it, the file would hold them.
  await Promise.all([interactionLogged(page, "click"), page.locator("h1").click()]);
  const shown = () =>
    readObservations(served.pageDir).filter((row) => row.type === "reply_visible");
  expect(shown()).toEqual([]);

  // Unrelated preparation keeps the page from counting as presented, while the reply's
  // own words are already visible, so the record doesn't wait on it.
  await preparation.call("prepare", page.locator("#timing-local button"), "timing");
  const [, thread] = await Promise.all([
    interactionLogged(page, "reply_visible"),
    openPanelThread(page, asked),
  ]);
  await expect(thread.locator(".lf-msg[data-lf-author=agent] .lf-msg-text")).toHaveText(
    "The roof comes first.",
  );
  expect(
    await preparation.call("drawingsPending", page, "timing-local"),
  ).toBeGreaterThan(0);
  await preparation.call("finish", page, "timing");
  await rendered(page);

  const submitted = readObservations(served.pageDir).find(
    (row) => row.type === "event_submit" && row.attempt === question["attempt"],
  )!;
  expect(shown()).toEqual([
    expect.objectContaining({
      reply_id: answer.id,
      presentation_kind: "message_words",
      reply_kind: "answer",
      tab: submitted.tab,
      visibility: "visible",
    }),
  ]);
  const [visible] = shown();
  expect(submitted.visibility).toBe("visible");
  expect(visible!.monotonic_ms).toBeGreaterThanOrEqual(submitted.monotonic_ms!);
  expect(visible).not.toHaveProperty("text");
  expect(submitted).not.toHaveProperty("text");
});

// A show-password toggle made one field a text field before the user first pressed in it,
// and the other after they typed there. Tabbing back into a field selects what it holds.
test("a full trace records typing in a password field, and none of what was typed", async ({
  isolatedSession,
  page,
  serve,
}) => {
  setFullTrace(isolatedSession.env);
  const served = await serve(
    leafPage(
      "Password trace",
      "<h1>Password trace</h1>" +
        '<input id="trace-secret" type="password" aria-label="Secret">' +
        '<input id="trace-shown" type="password" aria-label="Shown">' +
        '<input id="trace-entry" aria-label="Entry">',
    ),
  );
  await openPage(page, served.url);
  const secret = page.locator("#trace-secret");
  const shown = page.locator("#trace-shown");
  const entry = page.locator("#trace-entry");
  const show = (field: typeof secret) =>
    field.evaluate((node: HTMLInputElement) => {
      node.type = "text";
    });
  await show(shown);
  await shown.pressSequentially("hunter3");
  await secret.pressSequentially("hunter2");
  await show(secret);
  await secret.pressSequentially("x");
  // Once it is a text field, Chromium fires selectionchange at the field itself.
  await secret.selectText();
  // A script selects in it while the user is elsewhere, and tabbing back selects too,
  // which Firefox says at the document.
  await entry.focus();
  await secret.evaluate((node: HTMLInputElement) => node.setSelectionRange(0, 7));
  await rendered(page);
  await page.keyboard.press("Shift+Tab");
  await Promise.all([
    interactionLogged(page, (row) => row.value === "visible"),
    entry.pressSequentially("visible"),
  ]);

  const rows = readObservations(served.pageDir);
  const kinds = ["keydown", "beforeinput", "input", "selectionchange"];
  const typed = rows.filter(
    (row) =>
      kinds.includes(row.type ?? "") &&
      (aims(row, "input#trace-secret") || aims(row, "input#trace-shown")),
  );
  expect(typed.some((row) => aims(row, "input#trace-shown"))).toBe(true);
  expect(new Set(typed.map((row) => row.type))).toEqual(new Set(kinds));
  for (const row of typed)
    for (const field of ["key", "code", "data", "value", "selection"])
      expect(row).not.toHaveProperty(field);
  expect(rows.filter((row) => JSON.stringify(row).includes("hunter"))).toEqual([]);
});

// Leaf first asks of the field as the user types in it, once it is a text field.
test("a password in a field a script made and showed stays out of the trace and the carry", async ({
  isolatedSession,
  page,
  serve,
}) => {
  setFullTrace(isolatedSession.env);
  const form =
    '<h1>Sign in</h1><p id="form"></p><button type="button" id="show">Show</button><script>' +
    'const made = Object.assign(document.createElement("input"), { id: "made", type: "password", ariaLabel: "Made" });' +
    'document.querySelector("#form").append(made);' +
    'document.querySelector("#show").onclick = () => { made.type = "text"; };</script>';
  const served = await serve(leafPage("Sign in", form));
  await openPage(page, served.baseUrl);
  await page.getByRole("button", { name: "Show" }).click();
  await page.locator("#made").pressSequentially("hunter2");
  await Promise.all([
    interactionLogged(page, (row) => row.type === "click" && aims(row, "h1")),
    page.getByRole("heading", { name: "Sign in" }).click(),
  ]);

  const typed = readObservations(served.pageDir)
    .filter((row) => row.type === "input" && aims(row, "input#made"))
    .map((row) => row.value ?? null);
  expect.soft(typed).toEqual(Array.from("hunter2", () => null));

  // Words in a field that a new version takes away join the page's draft.
  await reviseSource(served, leafPage("Sign in", "<h1>Signed in</h1>"));
  await expect(page.getByRole("heading", { name: "Signed in" })).toBeVisible();
  await rendered(page);
  await expect.soft(panelField(page)).toHaveJSProperty("value", "");
  drainBrowserErrors(page, { code: "words-left-screen" });
});

// Firefox on a desktop without a touch screen, and Safari on a Mac, expose no
// `TouchEvent` interface. Chromium and Playwright's WebKit always do, so the page removes
// it before any module evaluates.
test("the trace reads a tap's touch points where TouchEvent is not exposed", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  setFullTrace(isolatedSession.env);
  const served = await serve(
    leafPage("Trace desktop", '<h1 id="trace-target">Trace desktop</h1>'),
  );
  const page = await browser.newPage({
    viewport: { width: 1200, height: 900 },
    hasTouch: true,
  });
  await page.addInitScript("delete window.TouchEvent");
  await openPage(page, served.url);
  await Promise.all([
    interactionLogged(page, "click"),
    page.locator("#trace-target").tap(),
  ]);
  expect(readObservations(served.pageDir)).toContainEqual(
    expect.objectContaining({ type: "touchstart", touches: [expect.anything()] }),
  );
});
