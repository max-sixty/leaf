/**
 * The Leaf page a session starts with. It shows the user's words until the session writes
 * more, so Fleet lists the session by a page of its own from the press, and a comment the
 * user makes there reaches the session as it works.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { stateHome } from "./command.ts";
import { HARNESS_NAMES, launchEnvironment, run, succeeded } from "./harnesses.ts";

const PASTED_IMAGE = /\]\(\/media\/([0-9a-f]{16}\.[a-z0-9]+)\)/g;

/** What tells `leaf` which session a command is for, as each harness's own commands do. */
const IDENTITY: Readonly<Record<string, (id: string) => Record<string, string>>> = {
  "claude-code": (id) => ({
    CLAUDE_CODE_SESSION_ID: id,
    CLAUDE_JOB_DIR: join(homedir(), ".claude", "jobs", id.slice(0, 8)),
  }),
  codex: (id) => ({ CODEX_THREAD_ID: id }),
  antigravity: (id) => ({ ANTIGRAVITY_CONVERSATION_ID: id }),
};

const escaped = (words: string) =>
  words.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

const slug = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40)
    .replace(/-[^-]*$/, "") || "session";

/** Write a page holding `prompt`, sent from the Fleet page at `fleet`, and return its
 *  directory. */
export function writeFirstPage(
  request: Readonly<{ title: string; prompt: string; action: string; fleet: string }>,
): string {
  const { title, prompt, action, fleet } = request;
  const page = join(stateHome(), "pages", `${slug(title)}-${action}`);
  const leaf = (...args: readonly string[]) =>
    succeeded(
      `leaf ${args[0]} ${args[1]}`,
      run([process.env["LEAF_BIN"]!, ...args], process.env),
    );
  leaf("page", "init", "--package", "ui", page);
  mkdirSync(page, { recursive: true });
  const images = [...prompt.matchAll(PASTED_IMAGE)].map(([, name]) =>
    join(fleet, "media", name!),
  );
  if (images.length > 0) leaf("page", "media", page, ...images);
  const body = Bun.markdown.html(escaped(prompt));
  writeFileSync(
    join(page, "index.html"),
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${escaped(title)}</title>
    <meta name="description" content="A session started from Fleet." />
    <style>
      h1 { font-size: 1rem; color: var(--lf-muted); }
      #request { font-size: 1.25rem; }
      #request img { max-inline-size: 100%; }
    </style>
  </head>
  <body>
    <main class="layout-column">
      <h1>You asked</h1>
      <section id="request">
${body}
      </section>
    </main>
  </body>
</html>
`,
  );
  return page;
}

/** Have the session `id` of `harness` hold `page`, serve it, and open a task there for the
 *  whole request. Returns the task's id. */
export function holdFirstPage(
  page: string,
  title: string,
  harness: string,
  id: string,
): string {
  const env = { ...launchEnvironment(), ...IDENTITY[harness]!(id) };
  const leaf = (...args: readonly string[]) =>
    succeeded(
      `leaf ${args[0]} ${args[1]}`,
      run([process.env["LEAF_BIN"]!, ...args], env),
    ).stdout;
  leaf("server", "start", page, "--lifetime", "session");
  const opened = leaf(
    ...["task", "create", page, "page", "--title", title, "--status", "running"],
    ...["--text", `${HARNESS_NAMES[harness]} is starting on this`],
  );
  return JSON.parse(opened).id;
}
