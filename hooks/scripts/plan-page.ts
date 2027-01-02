/**
 * Prototype A (`notes/plan-mode/README.md`): when Claude asks to leave plan mode, show
 * its plan as a page whose answer approves it or sends it back.
 *
 * Claude Code runs this PermissionRequest hook beside its own dialog, and the first
 * answer wins. It prints a decision only for a choice the user made on the question that
 * stands under this exact plan, whose id carries the plan's hash and the call's own
 * nonce. Anything else, a failure included, prints nothing, and the dialog decides.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import MarkdownIt from "../../server/vendor/markdown-it.js";

const call = JSON.parse(readFileSync(0, "utf8"));
const plan: unknown = call.tool_input?.plan;
if (typeof plan !== "string" || plan.trim() === "") process.exit(0);

const leaf = join(import.meta.dirname, "../../bin/leaf");
const env = { ...process.env, CLAUDE_CODE_SESSION_ID: call.session_id };
const state = process.env.XDG_STATE_HOME || join(homedir(), ".local/state");
const page = join(state, "leaf/pages", `plan-${call.session_id.slice(0, 8)}`);
const run = (...args: string[]) => {
  const ran = spawnSync(leaf, args, { env, encoding: "utf8" });
  if (ran.status !== 0) {
    process.stderr.write(ran.stderr);
    process.exit(0);
  }
  return ran.stdout;
};

const text = (words: string) => words.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const body = new MarkdownIt({ html: false }).render(plan);
const title = text(/^#\s+(.+)$/m.exec(plan)?.[1]?.replace(/`/g, "") ?? "Plan");
const hash = createHash("sha256").update(plan).digest("hex").slice(0, 8);
const ask = `plan-${hash}-${randomBytes(3).toString("hex")}`;

if (!existsSync(join(page, "layer.json"))) run("page", "init", page);
const log = join(page, "events.jsonl");
const events = () =>
  existsSync(log)
    ? readFileSync(log, "utf8")
        .split("\n")
        .flatMap((line) => {
          try {
            return [JSON.parse(line)];
          } catch {
            return [];
          }
        })
    : [];
const before = events().length;
writeFileSync(
  join(page, "index.html"),
  `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${title}</title>
<style>
  :root { color-scheme: light dark; }
  body { background: var(--lf-paper); color: var(--lf-ink); font: 16px/1.55 var(--lf-sans); }
  h1 { font-size: 1.5rem; }
  h2 { font-size: 1.15rem; margin-top: 2rem; }
  code, pre { font-family: var(--lf-mono); font-size: 0.9em; }
  pre { overflow-x: auto; }
</style></head>
<body><main class="layout-column">
${body}
<lf-group id="g-${ask}" label="Go ahead with this plan?">
<h2>Go ahead with this plan?</h2>
<p>Claude is waiting, and has changed nothing. Comment on any words first, and it gets your comments with your answer.</p>
<lf-options id="${ask}" no-other>
<lf-option id="${ask}-yes" label="Approve the plan"><strong>Approve the plan</strong><p>Claude leaves plan mode and starts on it, in manual mode.</p></lf-option>
<lf-option id="${ask}-no" label="Send it back"><strong>Send it back</strong><p>Claude changes the plan as you commented, and asks again here.</p></lf-option>
</lf-options>
</lf-group>
</main></body></html>
`,
);
const url = JSON.parse(run("server", "start", page)).url;
spawn(process.platform === "darwin" ? "open" : "xdg-open", [url], {
  stdio: "ignore",
  detached: true,
})
  .on("error", () => {})
  .unref();

const decide = (decision: object) => {
  const hookSpecificOutput = { hookEventName: "PermissionRequest", decision };
  process.stdout.write(JSON.stringify({ hookSpecificOutput }), () => process.exit(0));
};
setInterval(() => {
  const since = events().slice(before);
  const picked = since.findLast(
    (event) =>
      event.author === "user" && event.kind === "action" && event.widget === ask,
  )?.detail?.value;
  // Claude Code leaves its dialog up after an `allow` with no `updatedInput` (2.1.358).
  if (picked?.[0] === `${ask}-yes`)
    decide({ behavior: "allow", updatedInput: call.tool_input });
  if (picked?.[0] === `${ask}-no`) {
    const said = since
      .filter((event) => event.author === "user" && event.kind === "comment")
      .map((event) => {
        const on = event.anchor?.quote ?? event.anchor?.exact;
        return `- ${on ? `On “${on}”: ` : ""}${event.text}`;
      });
    decide({
      behavior: "deny",
      message:
        "The user read the plan on its Leaf page and sent it back" +
        (said.length ? `, with these comments:\n${said.join("\n")}\n` : ". ") +
        "Change the plan, then call ExitPlanMode again, which puts the new plan on the " +
        "same page. Don't edit the page yourself.",
    });
  }
}, 300);
