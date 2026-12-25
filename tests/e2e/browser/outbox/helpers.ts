/** Pages, seeded gestures, refusals and board readings the outbox specs share. */
import type { Page, Route } from "playwright/test";
import type * as Keyboard from "../../../in_page/keyboard.ts";
import type * as RenderOutbox from "../../../in_page/render_outbox.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";
import { roundTrip } from "../../harness/waits.ts";
import type { takeBrowserErrors } from "../../harness/watches.ts";

export const outbox = inPage<typeof RenderOutbox>("tests/in_page/render_outbox.js");
const keyboard = inPage<typeof Keyboard>("tests/in_page/keyboard.js");

const MOUNTS_QUESTION = `
<lf-group id="picks-decision" label="Should we keep the mounts?"><h2 id="picks-decision-h">Should we keep the mounts?</h2>
<lf-options id="picks">
  <lf-option id="opt-a">Keep the mounts</lf-option>
  <lf-option id="opt-b" selected>Replace the mounts</lf-option>
</lf-options></lf-group>
`;

export const UNDO_PAGE = leafPage(
  "undo",
  `
<h1 id="h">Undo</h1>
<lf-draft id="note-cli"><pre>
First line of the note.

Second paragraph of the note.
</pre></lf-draft>${MOUNTS_QUESTION}`,
);

const filler = (id: string, count: number, words: number) =>
  Array.from(
    { length: count },
    (_, i) => `<p id='${id}${i}'>Paragraph ${i}. ${"Filler. ".repeat(words)}</p>`,
  ).join("\n");

export const FAR_CHOICE_PAGE = leafPage(
  "undo-far",
  `<h1 id="h">Far</h1>${filler("p", 40, 20)}${MOUNTS_QUESTION}`,
);
export const NEAR_CHOICE_PAGE = leafPage(
  "undo-near",
  `<h1 id="h">Near</h1>${filler("p", 3, 40)}${MOUNTS_QUESTION}${filler("q", 30, 40)}`,
);

/** Wait until ⌘Z would, or with `offered` false wouldn't, run Undo where the user is. */
export const undoOffered = (page: Page, offered = true) =>
  keyboard.waitFor("undoOffered", page, [offered]);

export const actions = async (served: ServedPage) =>
  (await served.readEvents()).filter((event) => event.kind === "action");
export const undone = async (served: ServedPage) =>
  (await served.readEvents())
    .filter((event) => event.kind === "undo")
    .map((event) => event["undoes"]);
export const movedUnits = async (served: ServedPage) =>
  (await actions(served)).map((event) => (event["detail"] as { unit: string }).unit);
export const outcomes = async (served: ServedPage) =>
  (await actions(served)).map((event) => [
    event["widget"],
    (event["detail"] as { outcome?: string }).outcome,
  ]);

/** Admit an action the user took in another tab. */
export const act = (
  served: ServedPage,
  widget: string,
  verb: string,
  detail: Readonly<Record<string, unknown>>,
) =>
  served.postEvent({
    kind: "action",
    revision: 1,
    widget,
    verb,
    detail,
    ...(verb === "move" ? {} : { answered: true }),
  });
export const choose = (served: ServedPage, option = "opt-a") =>
  act(served, "picks", "choose", { value: [option] });
export const moveElsewhere = (
  served: ServedPage,
  unit: string,
  value = "col-done",
  rank = "0i",
) => act(served, "sprint", "move", { unit, value, rank });

/** Lift `card` by its grip, press `arrow`, and drop it. */
export async function moveCard(page: Page, card: string, arrow: string) {
  await page.locator(`#${card} .lf-grip`).focus();
  for (const key of ["Enter", arrow, "Enter"]) await page.keyboard.press(key);
}

/** The ids of the cards in `column`, in order. */
export const cardsIn = (page: Page, column: string) =>
  page
    .locator(`#${column} > lf-card`)
    .evaluateAll((cards) => cards.map((card) => card.id));

interface Sent {
  readonly attempt: string;
  readonly kind: string;
  readonly widget?: string;
  readonly undoes?: string;
  readonly detail?: Readonly<Record<string, unknown>>;
}
export const sentBy = (route: Route) => route.request().postDataJSON() as Sent;

/** Answer a held gesture as a server that refused it before the log took it. */
export const refuseGesture = (route: Route) =>
  route.fulfill({
    status: 400,
    json: {
      ok: false,
      attempt: sentBy(route).attempt,
      error: "refused before append",
      final: true,
    },
  });

/** Refuse a held gesture and wait until the page has taken the refusal in. */
export async function refuseAndSettle(page: Page, route: Route) {
  const answered = page.waitForResponse("**/api/event");
  await refuseGesture(route);
  await answered;
  await roundTrip(page);
}

/** Fail one required reading stamp after its accepted state has been published.
 *
 *  A widget's explicit fail-soft view is valid presentation; this required commit has no
 *  such fallback. Match the reading so unrelated responses can't spend the fault, and
 *  restore the native method before throwing so a later read can recover. */
export const failReadingCommit = (page: Page, reading: string, fault: string) =>
  page.evaluate(
    ([expected, message]) => {
      const { body } = document;
      const { setAttribute } = body;
      body.setAttribute = function (name, value) {
        if (name === "data-lf-reading" && value === expected) {
          body.setAttribute = setAttribute;
          throw new Error(message);
        }
        return setAttribute.call(this, name, value);
      };
    },
    [reading, fault] as const,
  );

/** The problems among `errors` that came of an injected fault. */
export const injected = (errors: ReturnType<typeof takeBrowserErrors>) =>
  errors.filter((error) => JSON.stringify(error).includes("injected "));
