/**
 * The Leaf page a session from New session starts with. It shows the user's words until
 * the session writes more, so Fleet lists the session by a page of its own within seconds
 * of the press, and what the user says there reaches the session as it works.
 *
 * Only a session's own process can take a page in Codex and Antigravity. Claude Code names
 * its session to its commands in their environment alone, so Fleet can give one a page
 * from outside; a session elsewhere is told to take its page (`shownOn`).
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Asked, PASTED_IMAGE, requestTitle, startingLine } from "./answers.ts";
import { isFile, stateHome } from "./command.ts";
import { claudeHome, type Environment, launchEnvironment, leaf } from "./harnesses.ts";

/** Whether Fleet can give a session of `harness` its page, rather than have it take one. */
export const givesPage = (harness: string): boolean => harness === "claude-code";

/** What tells `leaf` that Claude Code's session `id` runs it. */
const asClaudeCode = (id: string): Environment => ({
  ...launchEnvironment(),
  CLAUDE_CODE_SESSION_ID: id,
  CLAUDE_JOB_DIR: join(claudeHome(), "jobs", id.slice(0, 8)),
});

/** The title's first words, as a folder's name. */
const slug = (title: string) =>
  title
    .toLowerCase()
    .match(/[a-z0-9]+/g)
    ?.slice(0, 6)
    .join("-") ?? "session";

/** A session's first page, and the task open there for the whole request, if an earlier
 *  session left one. */
type FirstPage = Readonly<{ page: string; task: string | null }>;

/** The page that holds the words of the launch `asked` of the Fleet page at `fleet`,
 *  written if it isn't there. */
export function firstPage(fleet: string, asked: Asked): FirstPage {
  const title = requestTitle(asked);
  const page = join(stateHome(), "pages", `${slug(title)}-${asked.id}`);
  const source = join(page, "index.html");
  if (isFile(source)) {
    const { tasks } = JSON.parse(leaf(["page", "state", page])).work_lists;
    return { page, task: tasks[0]?.id ?? null };
  }
  const prompt = String(asked.detail["prompt"]);
  leaf(["page", "init", "--package", "ui", page]);
  const images = [...prompt.matchAll(PASTED_IMAGE)].map(([, name]) =>
    join(fleet, "media", name!),
  );
  if (images.length > 0) leaf(["page", "media", page, ...images]);
  writeFileSync(
    source,
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${Bun.escapeHTML(title)}</title>
    <meta name="description" content="A session started from Fleet." />
    <style>
      h1 { font-size: 1rem; color: var(--lf-muted); }
      #request { font-size: 1.25rem; }
      #request p { white-space: pre-line; }
      #request img { max-inline-size: 100%; }
    </style>
  </head>
  <body>
    <main class="layout-column">
      <h1>You asked</h1>
      <section id="request">
${Bun.markdown.html(prompt, { noHtmlBlocks: true, noHtmlSpans: true })}
      </section>
    </main>
  </body>
</html>
`,
  );
  return { page, task: null };
}

/** What a session of `harness` started on `page` is told of it. */
export const shownOn = (page: string, harness: string): string => `\
The user follows this session in Leaf's Fleet, on a Leaf page made for it: \`${page}\`.
It holds their words, and what they say there reaches you as you work.

Load the leaf skill before anything else. ${
  givesPage(harness)
    ? `The page is already yours and open to them, with a
running task of yours for the whole request (\`leaf page state\` gives its id).`
    : `Then make the page yours and open it to them,
with \`leaf page claim ${page}\` and \`leaf server start ${page}\`, and open a task there
for the whole request (\`leaf task create\`) unless one is open.`
} As you
begin, and whenever your phase changes, say on that task in a few words what you are doing.
Once you have something to show or to ask, write it in that page's \`index.html\`, in place
of their words, rather than making another page. What you say only in this conversation
doesn't show in Fleet, and neither does a developer preview. End the task when the request
is settled.`;

/** Have Claude Code's session `id` hold the page and serve it, with a task there that says
 *  the session is starting on the request. */
export function holdFirstPage({ page, task }: FirstPage, asked: Asked, id: string): void {
  const env = asClaudeCode(id);
  const says = ["--text", startingLine("claude-code")];
  leaf(["page", "claim", page], { env });
  leaf(
    task
      ? ["task", "status", page, task, "running", ...says]
      : [
          ...["task", "create", page, "page", "--title", requestTitle(asked)],
          ...["--status", "running", ...says],
        ],
    { env },
  );
  // Fleet lists the page once it is served, so that comes last.
  leaf(["server", "start", page, "--lifetime", "session"], { env });
}
