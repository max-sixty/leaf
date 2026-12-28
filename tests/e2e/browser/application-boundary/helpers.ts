/** The pages, packages and in-page modules that the application-boundary specs share. */
import fs from "node:fs";
import path from "node:path";
import type { Page, Route } from "playwright/test";
import type * as Boundary from "../../../in_page/render_application_boundary.ts";
import type * as WidgetPreparation from "../../../in_page/widget_preparation.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, type ServedPage, type ServeFixture } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import { holdMatching, roundTrip } from "../../harness/waits.ts";
import { widgetFixture } from "../../harness/widget-fixture.ts";
import { pageWidgets } from "../widgets/helpers.ts";

export const boundary = inPage<typeof Boundary>(
  "tests/in_page/render_application_boundary.js",
);
export const preparation = inPage<typeof WidgetPreparation>(
  "tests/in_page/widget_preparation.js",
);

const COMPANION = path.join(REPO_ROOT, "examples/developer/feature-gallery.page");
export const PACKAGE_THEME_HEAD = '<style>@import url("/page/theme.css");</style>';

/** The feature gallery's own widget `tag`, as a page's package, with its theme. */
export function galleryWidget(
  tag: string,
  edit: (module: string) => string = (module) => module,
): Record<string, string> {
  const read = (file: string) => fs.readFileSync(path.join(COMPANION, file), "utf8");
  const registry = JSON.parse(read("registry.json")) as Record<string, unknown>;
  return {
    ...pageWidgets(
      { [tag]: registry[tag] },
      { [`${tag}.js`]: edit(read(`widgets/${tag}.js`)) },
    ),
    "page/theme.css": read("theme.css"),
  };
}

export const workspacePage = (body: string): string =>
  leafPage("Package reader", `<h1>Package reader</h1>${body}`, {
    head: PACKAGE_THEME_HEAD,
  });

/** Serve the shipped package reader over a question and an answered thread. `editModule`
 *  changes its module's source, and `reader: false` leaves the threads to Leaf's own
 *  readers. */
export function packageWorkspace(
  serve: ServeFixture,
  options: {
    readonly beforeReader?: string;
    readonly reader?: boolean;
    readonly editModule?: (module: string) => string;
  } = {},
): Promise<ServedPage> {
  return serve(
    workspacePage(
      `<p id="notes">Announcement notes</p>${options.beforeReader ?? ""}${options.reader === false ? "" : '<lf-conversation-workspace id="workspace"></lf-conversation-workspace>'}`,
    ),
    {
      files: galleryWidget("lf-conversation-workspace", options.editModule),
      events: [
        {
          id: "channel-question",
          kind: "comment",
          author: "agent",
          revision: 1,
          text:
            "Which channel?\n\n" +
            '<lf-group id="channel-ask" label="Channel">\n<h3 id="channel-ask-h">Channel</h3><lf-options id="channel-options"><lf-option id="email">Email</lf-option><lf-option id="chat">Chat</lf-option></lf-options></lf-group>',
        },
        {
          id: "opening",
          kind: "comment",
          author: "user",
          revision: 1,
          text: "Keep it concise.",
        },
        {
          id: "answer",
          kind: "reply",
          author: "agent",
          revision: 1,
          parent: "opening",
          text: "One paragraph.",
        },
      ],
    },
  );
}

/** A package widget with an id and no content of its own. */
export const emptyWidget = (properties: Readonly<Record<string, unknown>> = {}) => ({
  description: "A test package's widget.",
  attributes: { properties, required: ["id"] },
  content: "empty",
});

export const LOCAL_DECLARATION = {
  "lf-local": {
    ...emptyWidget({ choice: { type: "string" } }),
    verbs: {
      choose: { unit: "widget", record: { kind: "value", attr: "choice" } },
    },
  },
};
/** `lf-local`, whose drawing, delivery and preparation a test controls apart. */
export const LOCAL_FILES = pageWidgets(LOCAL_DECLARATION, {
  "lf-local.js": widgetFixture("local-widget"),
});

/** Answer a held event as a server that refused it before its append. */
export function refuseEvent(route: Route, error: string): Promise<void> {
  const { attempt } = route.request().postDataJSON() as { attempt: string };
  return route.fulfill({
    status: 200,
    json: { ok: false, attempt, error, final: true },
  });
}

/** Hold the next event the page sends while `act` runs and `whileHeld` looks at what the
 *  page drew of it, then let the server admit it. Returns what `whileHeld` read. */
export async function holdingNextEvent<T>(
  page: Page,
  act: () => Promise<unknown>,
  whileHeld: () => Promise<T>,
): Promise<T> {
  const held = await holdMatching(page, () => true);
  await act();
  const route = await held.next();
  const seen = await whileHeld();
  await route.continue();
  await held.release();
  await roundTrip(page);
  return seen;
}
