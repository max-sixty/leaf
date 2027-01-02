// Stands in for Claude Code around Leaf's hooks module (`hooks/claude-code.ts`):
// the `$` calls it makes, over real processes, driven one event at a time from
// stdin.
//
// Arguments: the session id, then the driver's options as JSON: `pluginRoot`, the
// plugin's directory in place of this tree; `throwSpawn`, which makes every
// `$.process.spawn` throw; `forkAnswer`, the text `$.model.fork` answers with, or
// that text by the first line of the fork's prompt;
// `forkRejects`, which makes every fork reject; `completeReply`, the same for
// `$.model.complete`, after `completeRefusals` completions of one
// prompt it answers as a provider's 429; `stepFails`, the fields of a `leaf hook --fork`
// payload whose step then fails without running, as Leaf's process can, each equal
// to the payload's, or `true` for a field it has and `null` for one it lacks; and
// `env`, Claude Code's environment, all that `$.env` reads and what the module's
// processes inherit over the driver's own, which each `$.env.set` changes and prints
// as `{"environ": {<name>: <value or null>}}`; `mode`, the permission mode the
// engine's state holds, `default` where it isn't given; and `promptId`, the prompt
// `$.session.info` says the session is on, none where it isn't given; and
// `old`, for a Claude Code without that call or `$.fs.remove`;
// and `pluginOptions`, the values of the plugin's `userConfig` fields that
// `register` takes, none where it isn't given; and `cwd`, the session's directory,
// where each `$.process.run` and `$.process.spawn` starts unless it names its own,
// as Claude Code's do, the driver's own where it isn't given. Each
// `leaf hook --fork` the module runs prints its payload as `{"report"}`, and each
// `$.command.run` its input as `{"command": <input>}`. Each stdin line is `{"emit": <event>, "e": <input>}`:
// the driver runs that event's hooks over `e`, the bottom of the chain answering
// with the input it reached, and prints `{"event", "result"}` once they resolve. An
// `e` that is a list runs the event for each side by side, as Claude Code runs the
// calls of one response, and `result` lists theirs; one with `after`, a path, starts once
// that file exists. A Bash call with `runs` runs its command in a shell before the
// bottom answers, in the environment Claude Code gives a tool's. With `behind`, a prompt's id, the session goes on to that prompt as
// soon as the event's hooks have begun, and `prompt.submit` runs beside them, as Claude
// Code submits a prompt queued behind a turn that ends. A
// line `{"flush": true}` prints `{"flushed": true}` once the module has done what
// it does without waiting on anything outside. A line `{"cancel": true}`, read even
// while an event runs, cancels the events running, as Escape cancels a prompt's
// hooks: each `next.signal` aborts, and each `$.process.run` still running stops its
// child and rejects, as Claude Code's does. A line `{"elapse": <ms>}`, read as early,
// moves the clock `$.clock.now` reads on by that much and stops each `$.process.run`
// whose timeout it passes in the same way; time alone stops none, so no result rests on
// how fast a process started. Only it fires what `$.clock.after` holds, once due. Each
// `$.agent.spawn` prints its request as `{"spawned": <request>}` and starts an agent
// whose id is `agent-<n>`, counting from 1; a line emitting that agent's `turn.complete` ends it. A hook
// registered with a `.catch` handler answers, where it throws, with that handler's
// answer over the same input. Each redraw the
// module asks for prints `{"band": {terminal, desktop}}`, the band above
// the prompt as its render hook draws it for each surface, each element `{tag,
// props, children}`; a render hook of another component is raised as the event
// `ui.render:<component>`. The
// first line printed is `{"pid"}`, the process the module's processes see as
// their parent. A line `{"press": <key>}` presses the Button of that key in the
// terminal's band last drawn; what a press copies prints as `{"copied": <text>}`,
// and a toast as `{"toast": <text>}`.
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as readline from "node:readline";
import { fileURLToPath } from "node:url";
import { register } from "../hooks/claude-code.ts";

// The text an option answers `prompt` with: its own, or the one under the first
// line, or under "" for any other first line.
const answerTo = (answers, prompt) =>
  typeof answers === "object"
    ? (answers[prompt.split("\n")[0]] ?? answers[""])
    : answers;

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const [session, options] = [process.argv[2], JSON.parse(process.argv[3])];
const print = (line) => process.stdout.write(`${JSON.stringify(line)}\n`);
let band = { terminal: null, desktop: null };
// How many times each prompt's completion has answered as a provider's 429.
const refused = new Map();
// Claude Code's environment as the module has set it.
// Its temporary directory is its own, since another run may drive a session of its name.
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "leaf-driver-"));
process.on("exit", () => rmSync(temporary, { recursive: true, force: true }));
const environ = { TMPDIR: temporary, ...options.env };
// What cancels the events running (`{"cancel": true}`).
let cancelling = new AbortController();
// How far the driver's clock is ahead of the wall's, and each `$.process.run` still
// running, by when it is due (`{"elapse": <ms>}`).
let ahead = 0;
const now = () => Date.now() + ahead;
const running = new Set();
const timers = new Set();
// How many agents the module has spawned.
let agents = 0;

/** Whether `options.stepFails` picks out the `leaf hook --fork` payload `payload`. */
const fails = (payload) =>
  options.stepFails !== undefined &&
  Object.entries(options.stepFails).every(([field, value]) =>
    value === true
      ? field in payload
      : value === null
        ? !(field in payload)
        : payload[field] === value,
  );

function start(argv, env, input, cwd) {
  const child = spawn(argv[0], argv.slice(1), {
    cwd: cwd ?? options.cwd,
    env: { ...process.env, ...environ, ...env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stdin.on("error", () => {});
  child.stdin.end(input ?? "");
  return child;
}

/** `$.process.spawn`: the child's output as it arrives, then how it ended. As in
 * Claude Code, `return()` ends the read at once and terminates the child, even
 * while a read waits on it. */
function stream(request) {
  if (options.throwSpawn) throw new Error("host cannot spawn");
  const child = start(request.argv, request.env, request.input, request.cwd);
  let output = "";
  let errors = "";
  let arrived;
  const arrival = () => new Promise((resolve) => (arrived = resolve));
  let arriving = arrival();
  const append = (add) => (text) => {
    add(text);
    arrived();
    arriving = arrival();
  };
  child.stdout.on(
    "data",
    append((text) => (output += text)),
  );
  child.stderr.on(
    "data",
    append((text) => (errors += text)),
  );
  const ended = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code, signal) => resolve({ code, signal }));
  });
  let stop;
  const stopped = new Promise((resolve) => (stop = resolve));
  let finished = false;
  return {
    result: ended,
    [Symbol.asyncIterator]() {
      return this;
    },
    async next() {
      if (!output && !errors && !finished)
        await Promise.race([ended, stopped, arriving]);
      const how = await Promise.race([ended, stopped, Promise.resolve(null)]);
      if (finished || how === undefined) return { done: true, value: how };
      if (output) {
        const text = output;
        output = "";
        return { done: false, value: { stream: "stdout", text } };
      }
      if (errors) {
        const text = errors;
        errors = "";
        return { done: false, value: { stream: "stderr", text } };
      }
      finished = true;
      return { done: true, value: how };
    },
    async return() {
      finished = true;
      child.kill("SIGTERM");
      stop();
      return { done: true, value: undefined };
    },
  };
}

const $ = {
  plugin: { name: "leaf", root: options.pluginRoot ?? ROOT },
  session: {
    id: async () => session,
    cwd: async () => options.cwd ?? process.cwd(),
    info: options.old
      ? undefined
      : async () => ({
          transcriptPath: "",
          ...(options.promptId === undefined ? {} : { promptId: options.promptId }),
        }),
  },
  command: {
    run: async (input) => {
      print({ command: input });
      return {};
    },
  },
  env: {
    get: async (name) => environ[name],
    set: async (name, value) => {
      if (value === undefined) delete environ[name];
      else environ[name] = value;
      print({ environ: { [name]: value ?? null } });
      return {};
    },
  },
  clock: {
    now: async () => now(),
    after: (ms, fn) => {
      const timer = { due: now() + ms, fn };
      timers.add(timer);
      return { cancel: () => timers.delete(timer) };
    },
  },
  ui: {
    // A line for Claude Code's debug log prints as `{"debug": <text>}`.
    log: (text, options) =>
      print(options?.to === "debug" ? { debug: text } : { diagnostic: text }),
    // Each element is its name, which `h` records with its props and children.
    resolve: () => ({
      Box: "Box",
      Text: "Text",
      Link: "Link",
      Markdown: "Markdown",
      Button: "Button",
    }),
    copy: async ({ text }) => {
      print({ copied: text });
      return { isCopied: true };
    },
    toast: (text) => print({ toast: text }),
    // A redraw of the band, printed as `{"band": {<surface>: <its tree, or null>}}`.
    invalidate: () => setImmediate(drawBand),
  },
  // A fork answers with `options.forkAnswer`, printing the prompt and effort it was
  // asked for as `{"forked": <prompt>, "effort": <effort>}`, and reports that effort
  // as the one it sent, as Claude Code does; with none it has nothing to fork, as
  // before a turn's end.
  model: {
    // A completion prints the request it was given as `{"completed": <request>}`.
    complete: async (request) => {
      print({ completed: request });
      const usage = {
        input_tokens: 300,
        output_tokens: 12,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      };
      const refusals = refused.get(request.prompt) ?? 0;
      if (refusals < (options.completeRefusals ?? 0)) {
        refused.set(request.prompt, refusals + 1);
        return {
          isAnswered: false,
          reason: "api-error",
          status: 429,
          error: "rate_limit",
          usage,
        };
      }
      return {
        isAnswered: true,
        text: answerTo(options.completeReply, request.prompt),
        usage,
      };
    },
    fork: async ({ prompt, effort }) => {
      print({ forked: prompt, effort });
      if (options.forkRejects) throw new Error("the model refused the request");
      const answer = answerTo(options.forkAnswer, prompt);
      const usage = {
        input_tokens: 10,
        output_tokens: 20,
        cache_read_input_tokens: 1000,
        cache_creation_input_tokens: 0,
      };
      return answer === undefined
        ? { isAnswered: false, reason: "nothing-to-fork" }
        : {
            isAnswered: true,
            text: answer,
            usage,
            ...(effort === undefined ? {} : { effort }),
          };
    },
  },
  fs: {
    read: (file) => fs.readFile(file, "utf8"),
    // `$.fs.stat` over the real file system, `realPath` as `realpath` answers it.
    stat: async (target, options) => {
      const [link, info] = await Promise.all([fs.lstat(target), fs.stat(target)]);
      const kind = info.isFile() ? "file" : info.isDirectory() ? "dir" : "other";
      return {
        kind,
        size: info.size,
        mtimeMs: info.mtimeMs,
        isLink: link.isSymbolicLink(),
        ...(options?.resolve ? { realPath: await fs.realpath(target) } : {}),
      };
    },
    remove: options.old ? undefined : (file) => fs.unlink(file),
  },
  state: {
    get: async ({ plugin, key }) =>
      plugin === "engine" && key === "mode"
        ? { value: options.mode ?? "default", version: 1 }
        : { value: undefined, version: 0 },
  },
  agent: {
    spawn: async (request) => {
      print({ spawned: request });
      agents += 1;
      return { model: "claude-opus-5-5", agentId: `agent-${agents}` };
    },
  },
  process: {
    run: (argv, init = {}) =>
      new Promise((resolve, reject) => {
        if (argv.includes("--fork")) {
          const payload = JSON.parse(init.stdin);
          print({ report: payload });
          if (fails(payload))
            return resolve({ exitCode: 1, stdout: "", stderr: "Leaf failed" });
        }
        const child = start(argv, init.env, init.stdin, init.cwd);
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (text) => (stdout += text));
        child.stderr.on("data", (text) => (stderr += text));
        child.on("error", reject);
        const stop = (why) => {
          child.kill("SIGTERM");
          reject(new Error(`$.process.run(${argv[0]}) ${why}`));
        };
        cancelling.signal.addEventListener("abort", () => stop("aborted"));
        const run = { due: now() + (init.timeoutMs ?? 30_000), stop };
        running.add(run);
        child.on("close", (code) => {
          running.delete(run);
          resolve({ exitCode: code ?? 1, stdout, stderr });
        });
      }),
    spawn: stream,
  },
};

const hooks = new Map();
globalThis.h = (tag, props, ...children) => ({ tag, props, children });

/** The band above the prompt on each surface that draws one, as the module's
 * render hooks draw it over nothing. */
async function drawBand() {
  const chain = (hooks.get("ui.render:AbovePrompt") ?? []).reduceRight(
    (next, hook) => (input) => hook($, input, next),
    async () => null,
  );
  const draw = (surface) =>
    chain({ component: "AbovePrompt", surface, props: { hasSurvey: false } });
  band = { terminal: await draw("terminal"), desktop: await draw("desktop") };
  print({ band });
}

/** The element of the terminal's band last drawn whose key is `key`. */
function drawn(key, node = band.terminal) {
  if (node === null || typeof node !== "object") return undefined;
  if (node.props?.key === key) return node;
  for (const child of node.children) {
    const found = drawn(key, child);
    if (found) return found;
  }
}

// The driver files a render hook under its component, `ui.render:<component>`, and
// runs any other hook whose matcher, if it has one, matches the event's input as
// Claude Code matches it: each named field equal to its value, or matching its
// pattern.
const matches = (matcher, e) =>
  Object.entries(matcher).every(([field, value]) =>
    value instanceof RegExp ? value.test(e[field] ?? "") : e[field] === value,
  );
await register((event, ...rest) => {
  const key = event === "ui.render" ? `${event}:${rest[0].component}` : event;
  const hook = rest.at(-1);
  const matcher = event !== "ui.render" && rest.length > 1 ? rest[0] : undefined;
  const filed = matcher
    ? ($, e, next) => (matches(matcher, e) ? hook($, e, next) : next(e))
    : hook;
  let caught;
  hooks.set(key, [
    ...(hooks.get(key) ?? []),
    ($, e, next) =>
      caught === undefined
        ? filed($, e, next)
        : Promise.resolve()
            .then(() => filed($, e, next))
            .catch(() => caught($, e, next)),
  ]);
  return { catch: (handler) => (caught = handler) };
}, options.pluginOptions ?? {});
print({ pid: process.pid });

const lines = readline.createInterface({ input: process.stdin });
lines.on("line", (line) => {
  const { cancel, elapse } = JSON.parse(line);
  if (cancel) {
    cancelling.abort();
    cancelling = new AbortController();
  }
  if (elapse) {
    ahead += elapse;
    for (const run of running) if (run.due <= now()) run.stop("timed out");
    for (const timer of timers)
      if (timer.due <= now() && timers.delete(timer)) timer.fn();
  }
});
for await (const line of lines) {
  const { emit, e, behind, flush, press, cancel, elapse } = JSON.parse(line);
  if (cancel || elapse) continue;
  if (press !== undefined) {
    drawn(press).props.onPress({ element: press, surface: "terminal" });
    continue;
  }
  if (flush) {
    await new Promise(setImmediate);
    print({ flushed: true });
    continue;
  }
  const chainOf = (event) =>
    (hooks.get(event) ?? []).reduceRight(
      (next, hook) => (input) =>
        hook($, input, Object.assign(next, { signal: cancelling.signal })),
      async (input) => {
        if (input.runs) {
          const shell = ["/bin/sh", "-c", input.command];
          await stream({
            argv: shell,
            cwd: ROOT,
            env: { CLAUDE_CODE_SESSION_ID: session, CLAUDE_PID: String(process.pid) },
          }).result;
        }
        return input;
      },
    );
  const chain = chainOf(emit);
  const started = async ({ after, ...input }) => {
    while (
      after &&
      !(await fs.access(after).then(
        () => true,
        () => false,
      ))
    )
      await new Promise((resolve) => setTimeout(resolve, 10));
    return chain(input);
  };
  const result = Array.isArray(e) ? Promise.all(e.map(started)) : chain(e);
  if (behind) {
    options.promptId = behind;
    await chainOf("prompt.submit")({ text: "queued" });
  }
  print({ event: emit, result: (await result) ?? null });
}
