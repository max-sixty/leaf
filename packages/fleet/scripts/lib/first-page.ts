/**
 * The Leaf page a session from New session starts with. It shows the user's words until
 * the session writes more, so Fleet lists the session by a page of its own within seconds
 * of the press, and what the user says there reaches the session as it works.
 *
 * Only a session's own process can take a page in Codex and Antigravity. Claude Code names
 * its session to its commands in their environment alone, so Fleet can give one a page
 * from outside; a session elsewhere is told to take its page (`shownOn`).
 */
import { $ } from "bun";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Asked, PASTED_IMAGE, requestTitle, startingLine } from "./answers.ts";
import { isFile, stateHome } from "./command.ts";
import { claudeHome, launchEnvironment, leaf } from "./harnesses.ts";

/** Whether Fleet can give a session of `harness` its page, rather than have it take one. */
export const givesPage = (harness: string): boolean => harness === "claude-code";

const jobFolder = (job: string) => join(claudeHome(), "jobs", job);

/** The session Claude Code's background job `job` runs. Its record says so at once, where
 *  `claude agents` takes seconds on a busy machine, which the user would wait through. */
export const jobSession = (job: string): string =>
  JSON.parse(readFileSync(join(jobFolder(job), "state.json"), "utf8")).sessionId;

/** The title's first words, as a folder's name. */
const slug = (title: string) =>
  title
    .toLowerCase()
    .match(/[a-z0-9]+/g)
    ?.slice(0, 6)
    .join("-") ?? "session";

/** The page a session starts with, and its task there for the whole request. */
type FirstPage = Readonly<{ page: string; task: string }>;

/** Write the page that holds the words of the launch `asked` of the Fleet page at `fleet`. */
function writePage(page: string, fleet: string, asked: Asked): void {
  const title = requestTitle(asked);
  const prompt = String(asked.detail["prompt"]);
  leaf(["page", "init", "--package", "ui", page]);
  const images = [...prompt.matchAll(PASTED_IMAGE)].map(([, name]) =>
    join(fleet, "media", name!),
  );
  if (images.length > 0) leaf(["page", "media", page, ...images]);
  writeFileSync(
    join(page, "index.html"),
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
}

/** The page for a session that answers the launch `asked` of the Fleet page at `fleet`, and
 *  its task, which waits there before the session takes its first step. An earlier session
 *  for the same words leaves it theirs. */
export function firstPage(fleet: string, asked: Asked): FirstPage {
  const title = requestTitle(asked);
  const page = join(stateHome(), "pages", `${slug(title)}-${asked.id}`);
  let tasks: readonly { id: string; subject: { kind: string } }[] = [];
  if (isFile(join(page, "index.html")))
    ({ tasks } = JSON.parse(leaf(["page", "state", page])).work_lists);
  else writePage(page, fleet, asked);
  // What the user has said there is listed among the tasks, as a thread's.
  const open = tasks.find(({ subject }) => subject.kind === "page");
  if (open) leaf(["task", "status", page, open.id, "waiting"]);
  const { id } =
    open ?? JSON.parse(leaf(["task", "create", page, "page", "--title", title]));
  return { page, task: id };
}

/** What a session of `harness` started on `page` is told of it. */
export const shownOn = (page: string, harness: string): string => `\
The user follows this session in Leaf's Fleet, on a Leaf page made for it: \`${page}\`.
It holds their words, and a task of yours for the whole request, whose id
\`leaf page state\` gives. What they say there reaches you as you work.

Load the leaf skill before anything else. ${
  givesPage(harness)
    ? "The page is yours and open to them."
    : `Then make the page yours and open it to them,
with \`leaf page claim ${$.escape(page)}\` and \`leaf server start ${$.escape(page)}\`.`
} Say
on that task what you are doing. Once you have something to show or to ask, write it in that
page's \`index.html\`, in place of their words, rather than making another page. What you say
only in this conversation doesn't show in Fleet, and neither does a developer preview.`;

/** Have the session of Claude Code's background job `job`, which works in `cwd`, hold its
 *  first page and serve it. Its task runs from then, since one that ran before the session
 *  held the page would read as stopped, and the page is listed last, so that its row opens
 *  on those words. */
export function holdFirstPage(
  { page, task }: FirstPage,
  { job, session, cwd }: Readonly<{ job: string; session: string; cwd: string }>,
): void {
  const env = {
    ...launchEnvironment(),
    CLAUDE_CODE_SESSION_ID: session,
    CLAUDE_JOB_DIR: jobFolder(job),
  };
  const says = ["--text", startingLine("claude-code")];
  leaf(["page", "claim", page], { env, cwd });
  leaf(["task", "status", page, task, "running", ...says], { env, cwd });
  leaf(["server", "start", page, "--lifetime", "session"], { env, cwd });
}
