/**
 * Leaf's Claude Code hooks module: the runner of Leaf's hooks (`hook`), the band above
 * the prompt that shows the session's pages, the drawing of Leaf's own rows in the
 * conversation, the limit on how long a foreground command holds the turn while the
 * session holds a page (`limitSteps`), and the runner of the model calls Leaf asks
 * of the session (`carry`): forks of the conversation, both light ones, such as the
 * turn-end check's
 * and the one that writes the agent's progress message on a thread's waiting messages,
 * and spawn forks, such as the one that repairs a page's stale passages, and
 * completions on the session's model, such as a thread's title. Leaf decides
 * each one and what its result means, as instructions the module runs and reports on
 * (`server/agents/instructions.ts`, whose header holds that contract), so a change to
 * Leaf's forks needs no change here. The module adds what only it sees: the tool calls
 * the main thread is running (`running`), and the end of a main-loop turn
 * (`turnEnded`) and of a spawn fork (`spawnFork`). A subagent the session spawns runs
 * these hooks too, naming itself (`agentId`), and they leave its calls and turns alone,
 * but for Leaf's hook before a
 * `leaf` command and starting the pages follower after it, as any session's do, and
 * for the end of a spawn fork the module started. The session's input reaches only its
 * main thread, which passes a subagent what it needs.
 *
 * The module hands the session the user's input. It runs `leaf hook` as a prompt is
 * submitted, and after a tool call where the follower says something waits
 * (`Listing.waiting`), and gives the model what Leaf prints as that event's `context`.
 * It runs `leaf hook` too before each `leaf` command, which opens the turn the
 * command's claim joins, and as a turn ends, which closes it, and `leaf session-end` as
 * the session ends. Nothing it returns continues a turn, so what arrives as one ends
 * waits for the background watch to open the next. Claude Code records the context as
 * it does a command hook's (`hook_additional_context`), and names a turn by the same
 * prompt in every event as to a command hook (measured at 2.1.354).
 *
 * On a machine with managed settings, and for a Team or Enterprise login, Claude Code's
 * own `cc-plugin-sec-default` sends some events past the plugins a person installed:
 * every `classic.*`, `session.compact` and the others its README lists
 * (https://github.com/anthropics/claude-code/tree/main/mods/sec-default). A hook on one
 * works for everyone else and never runs for those users, so the module registers none.
 * `hooks.json` has command hooks for the ones it would need, the starts after a
 * compaction, at a resume, after `/clear` and of a session a conversation was moved to,
 * a permission dialog and a refusal.
 * Claude Code tells the session that `/clear` starts nothing of the one it ended
 * (measured at 2.1.358), so the module names that one in `LEAF_CLEARED`, in a process
 * that has held a page. An organization can also refuse the module whole
 * (`allowManagedModsOnly`).
 * Then nothing here runs, and `LEAF_DELIVERS`, which the module sets while it delivers
 * (`announce`), is missing: the watch stands down, and the page's server messages the idle
 * session, naming the command that hands the input over (`Wake.inputLine`).
 *
 * Running every launch here lets one owner see each fail, so a broken launcher is
 * reported once rather than at every prompt, step and turn's end.
 * Every process the module starts runs in the root of its copy of Leaf rather than
 * in the session's directory, where Claude Code would start it. The agent can remove
 * that directory under the session, as merging a worktree from inside it does, and a
 * process started there fails as if its launcher were missing, which would pause
 * Leaf. Leaf reads the session's directory from the payload instead
 * (`server/agents/hooks.ts`). The first hook or pages follower that fails (`hook` says
 * how) pauses every launch the module makes but the prompt's hook, whose first success
 * ends the pause, as does a `leaf` command that runs on a page (`noticeLeaf`), so Leaf
 * comes back by itself from a failure that passes, such as a full disk or a Bun the agent
 * has yet to install. `/reload-plugins`, which raises `command.run` even where Claude Code
 * keeps the same module (measured at 2.1.332), and the session's end lift the pause too.
 * The failure's diagnostic goes to the transcript (`pause`) and the band says Leaf paused.
 * A report of an instruction that fails is that instruction's own failure
 * (`server/agents/instructions.ts`) and pauses nothing, and a manual `leaf` command still
 * runs. The background watch runs only while the module delivers, since otherwise nothing
 * would hand over what it wakes for (`background-watch.ts`).
 *
 * A spawn fork runs as the agent would, with the session's tools and permissions, and
 * the module reports it once its own `turn.complete` arrives (`spawnFork`). In an
 * interactive session, the repair fork's first request read from the cache all the
 * main thread's last request had sent. In the default permission mode its grep, Read
 * and Edit of a page outside the project each asked the user, in a dialog that took
 * the place of the prompt until answered and offered only Yes or No. In auto mode its
 * grep ran and the classifier allowed its Edit, but its Read asked whether to allow
 * reads outside the working directories, a question that stops once the user keeps
 * allowing them. Its row shows under the prompt, named by `SPAWN_FORK_DESCRIPTION`
 * (measured at 2.1.335). So the module starts a spawn fork only in bypass and auto
 * modes (`UNASKED_MODES`), reading the mode from Claude Code's engine state as the
 * fork would start, and in any other mode reports at once that it started none. The
 * user chose that over letting the fork ask, over this module allowing the fork's
 * calls on the page, and over Leaf writing allow rules into the user's settings;
 * rules a module supplies through `settings.read` reach no permission decision
 * (measured at 2.1.335). Claude Code neither tells the main thread of an agent a
 * plugin spawned nor wakes it as the agent ends, in an interactive session as under
 * `claude -p` (measured at 2.1.334, and for a spawn fork at 2.1.335), so Leaf tells
 * the agent what its fork did (`server/agents/instructions.ts`). A reload of the module
 * while a spawn fork runs forgets it: the fork runs on, and its answer reaches no one,
 * as a light fork's in flight doesn't.
 * Claude Code loads the module from the copy of Leaf the session's process loaded,
 * whose `bin/leaf` it runs (`$.plugin.root`, measured at 2.1.305). A
 * `/reload-plugins` that loads another copy retires this instance, which ends its
 * pages follower, and raises session.start on a new instance from that copy. In an
 * interactive session that loads a checkout in place (`--plugin-dir`), a save that
 * changes this module's code does the same within seconds, with no reload. A change
 * to any other file, Leaf's server included, leaves the instance and its follower
 * running the code they started with, through `/reload-plugins` and
 * `/reload-plugins --force` too (measured at 2.1.332).
 * It neither watches nor wakes the session: `hooks.json`'s background Stop and prompt
 * registrations keep the watch between turns, the one launch Claude Code makes itself.
 * Claude Code shows nothing of such a hook's failure (measured at 2.1.335), and a
 * broken launcher fails the module's own hooks at the same events, which pause Leaf.
 * A watch here would wake with a prompt, which
 * Claude Code drops from an Escape until the user next types, so every wake after
 * an Escape would become a cross-session nudge (measured at 2.1.307 with the
 * claude-code journey).
 *
 * Loading the skill lets its `allowed-tools` run unasked for the rest of that turn, and
 * no longer, so the answer to a comment would wait on a prompt in a window the user may
 * not be at. In the turns Leaf's wake starts, the module lets the main thread run the
 * commands on that list, and edit the source of a page the session holds
 * (`isGranted`). It does so at `tool.check`, after the user's own rules.
 *
 * Page input reaches the session only between its steps, so a message sent during a
 * long foreground command waits for it to end. The maintainer chose that a session
 * holding a page keeps each step it waits on to about a minute, and that Leaf back
 * the instruction where agents still wait longer, as they do on foreground test
 * runs. So while the session holds a page the module sets Claude Code's own limit,
 * `CLAUDE_CODE_AUTO_BACKGROUND_TIMEOUT_MS`, to 90 s. Claude Code reads it at each of
 * the main agent's foreground commands, moves one still running then to the
 * background, says so in the result and wakes the session when it exits; it leaves
 * out what it can't move, such as a command that starts with `sleep`, and keeps a
 * subagent's commands to its own limit (read in 2.1.329's source). A hook that flags
 * a long timeout instead fires mostly on commands that finish in time, and one that
 * rewrites the timeout kills the commands Claude Code can't move. The limit holds
 * from the return of any `leaf` command, since the session takes a page only through
 * one, until a listing the follower takes after it shows none; a value the user set
 * stays. Every process the session starts meanwhile inherits the variable, so a
 * nested Claude Code session limits its own commands the same way; Leaf's eval and
 * journey runners give their sessions no Claude Code variable (`armEnvironment`).
 *
 * Starting an idle turn always draws a row, and no hook or exit code wakes the
 * session without one (read in 2.1.307's source). The watch's wake is a task
 * notification whose summary `hooks.json` names (`rewakeSummary`, an internal
 * field of Claude Code's hook schema), and the module draws that row as nothing,
 * leaving the band to show the agent at work; a nudge, which comes as another
 * session's message, it draws as one dim line. The model reads both whole, and
 * ctrl+o shows them as Claude Code draws them.
 *
 * A module's processes inherit Claude Code's own environment, which names no
 * session of its own, so every call states the session and Claude Code's process
 * as a hook's environment does. That process is the parent of every process the
 * module starts (measured at Claude Code 2.1.291).
 *
 * The band has a line for each live page the session works on with the user, which
 * is each page it holds but a developer preview. A session shows the user a preview,
 * such as an example for Leaf's catalog, from a page they work on together
 * (`Hooks.cmdPages`). A line holds the word Leaf in the tone the page's floating panel
 * gives the icon, a link to the page, how much waits on the user with the name of
 * the first of it, the agent's status, and how many threads hold words the user hasn't
 * read. These are the marks the panel makes, the icon's count and its dot
 * for an unread reply; the panel makes no mark of the open threads, since Questions
 * lists each thread message that waits on the user, which the user chose
 * (`panel/panel.js`, "The row"). The user ranked
 * what waits on them over the status, and both over the threads, so a line cut
 * short keeps them in that order. While anything waits on the user, a `more` button
 * lists it under the line, a name to a row, leaving the line to the status and the
 * threads, until `less` folds it back. The user asked for a button rather than a
 * view that follows the band's focus, which leaves as soon as they type; the
 * engine's own `[-]` only hides every plugin's rows. The choice lasts as long as
 * this instance, and the band scrolls a list taller than its room. The band goes
 * above whatever other plugins draw there. Claude Code keeps an empty row between
 * the band and the prompt (measured at 2.1.306); a negative margin to close it
 * hides the band.
 * `leaf-dev journey session` runs a session that draws it from this tree.
 *
 * In the terminal a click on the link opens the page wherever the terminal runs,
 * SSH included. No escape sequence makes a terminal open a URL without a click,
 * and no `$` call reaches the user's browser, so each line ends with a button for
 * the keyboard, the first focused once ctrl+x tab takes the band, for Enter to
 * press. Where the user sits at this machine, which Leaf's server judges by
 * SSH_CONNECTION (`pageAccess`), it opens the page in the browser; over SSH a
 * browser started here would open on the wrong machine, so it copies the link to
 * the user's own clipboard, which OSC 52 reaches. Other surfaces draw the link as
 * an anchor their keyboard reaches.
 *
 * Where the user turns on the plugin option `questions_in_title`, the session's name
 * also carries how much waits on the user, so `claude agents`, which lists every
 * session by its name and nothing a plugin draws, shows which sessions wait on
 * them. Leaf decides the name, from the name Claude Code or the user gave the
 * session (`questionsTitle`), and the follower lists it where the name
 * must change. The module renames the session to it through `/rename`, which
 * Claude Code runs at once while the session waits and holds to the end of a
 * running turn, starting no turn either way, so a session that asked the user
 * something stays in Needs input. Since a held rename takes effect only as the turn
 * ends anyway, the module asks for none while a main-loop turn runs: it keeps the
 * name the follower last listed and asks for that one as the turn ends, so a count
 * that changed and came back during the turn leaves no row. Each rename shows as a
 * `/rename` row in the session and tells the model at its next turn that the user
 * named the session.
 * A plugin's `sessionTitle` starts no turn either, but takes only as a turn
 * starts, so the question a turn ends on would stay out of the name until the
 * user answered it, and the user chose the rename's note over that (measured at
 * 2.1.346).
 *
 * In the terminal one link runs from the word Leaf through the title. The desktop
 * app draws a `Link` as plain text unless it goes to https or localhost, but links
 * any http URL in `Markdown`, which takes no color, so there the title alone is a
 * markdown link (measured at the app's Claude Code 2.1.304). Linking to localhost
 * instead would open the page at another origin than every other link to it,
 * with its own cookie jar and drafts, and send the host key's cookie to whatever
 * else the user serves on localhost.
 *
 * A follower (`bin/leaf hook --harness claude-code
 * --if-claimed --pages`) prints that list, with the instructions Leaf has for the
 * module, whenever either changes, and exits once the session holds no page;
 * `--if-claimed` returns immediately in a session holding none. It is also the
 * session's forks lane (`server/agents/forks.ts`), listing a line fork for each thread
 * message as it is admitted. The session takes a page only through a `leaf`
 * command, so the
 * module starts the follower as the session starts, after each tool call in
 * which `leaf` ran (`noticeLeaf`), and as a turn starts or a main-loop turn ends, once
 * none is running; a request while one runs starts another once it exits.
 *
 * Claude Code generates declarations under .claude-plugin/types/ and a root
 * tsconfig.json when it loads the plugin. Those declarations are absent from
 * its npm package, so hooks/tsconfig.json checks this module against the minimal
 * ambient declarations in hooks/claude-code-env.d.ts.
 * `pnpm run check:hooks` also runs `claude plugin validate` from the Claude Code
 * that `package.json` pins, which fails where Claude Code would refuse to load this
 * module, as it refuses a `$.env.get` whose name isn't a string literal. Claude Code
 * reports a refusal only in its debug log. The maintainer chose one route, through the
 * module, over command hooks that deliver without it, whose shell needed a gate of its
 * own to pause.
 */

import type {
  EngineInterface,
  ModelCompleteRequest,
  Register,
  RenderElement,
  RenderSurface,
  ToolCheckEvent,
  UiPressArgument,
} from "claude-code";

import type { ServedCompactActivity } from "../browser/types/contract.js";

// Claude Code's process, read once by `sessionOf`.
let claudePid = "";
// Whether the user reached this machine over SSH, read once by the band.
let remote: boolean | undefined;

// The summary `hooks.json` gives the background watch's wake, which Claude Code
// draws as a task notification's row, and the words that open the nudge Leaf sends
// through session messaging (`NUDGE_OPENING` in `server/agents/harnesses/types.ts`). A
// module can import neither home, so its test draws both rows from them
// (server/agents/claude-code-module.test.ts).
const WAKE_SUMMARY = "Leaf wake";
const NUDGE_OPENING = "leaf wake: ";

// A live page the session holds, as the follower prints it (`Hooks.cmdPages`), and
// whether it is a developer preview.
type Leaf = {
  page: string;
  page_key: string;
  preview: boolean;
  url: string;
  title: string;
  questions: number;
  question_names: string[];
  threads: { open: number; unread: number };
  activity: ServedCompactActivity;
};

// An instruction Leaf gives the module (`server/agents/instructions.ts`, whose header
// holds the contract): its id, unique among the session's; what to run (`do`); the
// basis the module hands back untouched with each report of it; and the `request` the
// module passes as it stands to the call `do` names.
type Instruction = { id: string; do: string; basis: unknown; request?: unknown };

// What a light fork takes, as Claude Code declares it, and what Leaf gives a spawn
// fork, its prompt.
type LightForkRequest = Parameters<EngineInterface["model"]["fork"]>[0];
type SpawnForkRequest = { prompt: string };

// What Leaf answers a report with: the instructions to run next, and a line for Claude
// Code's debug log.
type Answer = { do?: Instruction[]; log?: string } | undefined;

// What the follower prints each time it changes (`Hooks.cmdPages`): the live pages,
// the instructions Leaf has for the module, whether anything waits for the turn's next
// step (`HookTransport.stepWaits`), and the name the session takes to show how much
// waits on the user, where its name must change.
type Listing = { pages: Leaf[]; do: Instruction[]; waiting: boolean; title?: string };

// The color the word Leaf wears for where the agent's side of a page stands
// (server/records/activity.ts), in Claude Code's theme. The band stands in the session's
// own window, which shows whether the session works, so it says of each page only where
// the page's own work stands: at work on it, warning when the agent is away or updates wait on an unclaimed
// page (`reclaim`), and muted otherwise where no session holds the page.
function toneOf({ presence, state, intervention }: Leaf["activity"]) {
  if (state === "running") return "suggestion";
  if (presence === "here") return state === "stalled" ? "warning" : "success";
  return presence === "away" || intervention === "reclaim" ? "warning" : "inactive";
}

/** What a line says of the agent's work, in the band's own few words: its sentence while
 * it works, Stopped where its turn was cut short, Quiet or Away when it has gone silent,
 * and nothing while it is ready, the usual case, which the tone already says. */
function statusOf({ presence, state, reason, detail }: Leaf["activity"]) {
  // The agent's own sentence, or none: the tone of the word Leaf says it works.
  if (state === "running") return detail;
  if (presence === "here") {
    if (reason === "stopped") return "Stopped";
    return state === "stalled" ? (detail ? `Quiet — ${detail}` : "Quiet") : "";
  }
  return presence === "away" ? "Away" : "";
}

// The pages the band draws from the follower's last list, how to stop the follower
// while one runs, and whether something asked for one while it ran, which may have
// outlived its last read.
let leaves: Leaf[] = [];
// The pages whose Questions the user listed under their line, by `page_key`.
const listing = new Set<string>();
// Whether the user has the session's name carry how much waits on them (the plugin
// option `questions_in_title`); the name the follower last listed for the session to
// take, none where its name needs no change; the name the module last renamed the
// session to, which the follower lists again until Claude Code holds it; and, while a
// main-loop turn runs, during which the module asks for no name, the session as it
// stood when the turn started, whose prompt is the turn's.
let questionsInTitle = false;
let wanted: string | undefined;
let named: string | undefined;
let turning: ReturnType<typeof turnOf> | undefined;
let following: { stop: () => unknown } | undefined;
let followAgain = false;
// Whether something waits for the turn's next step: as the follower last listed, and
// whether a `leaf` command has ended since a step's hook last ran, which may have
// queued the agent a line or taken a page no follower lists yet.
let waiting = false;
let ranLeaf = false;

// The file a `leaf` command on a page adds a byte to as it ends (`LEAF_RAN`,
// `server/commands/leaf.ts`), and its size as last read. A shell line can't tell the
// module that `leaf` ran: `$L server start`, an alias or a script names none. A
// sandboxed command ends outside the sandbox, which can't write here itself.
let ranFile = "";
let ranSize = 0;

/** The bytes `leaf` commands have added, none where the file is missing. */
const ranBytes = ($: EngineInterface) =>
  $.fs.stat(ranFile).then(
    ({ size }) => size,
    () => 0,
  );

/** Look, after any tool's call, whether a `leaf` command has ended since the last look.
 * One in the background, in `Monitor` or in a skill's own shell lines ends with no Bash
 * call of its own. The session may then hold a page: the follower
 * starts, and the limit holds from the next call until a listing taken after the
 * command shows none. */
async function noticeLeaf($: EngineInterface) {
  const size = await ranBytes($);
  if (size === ranSize) return;
  ranSize = size;
  // Whoever's call sees it, since a subagent's can end while the main thread's `leaf`
  // command still runs: the main thread's next call to end hands over what waits.
  ranLeaf = true;
  leafCommands += 1;
  if (paused) await resume($);
  await limitSteps($, true);
  // Nothing after a call's result may fail it.
  void sessionOf($).then((session) => follow($, session));
}

// Whether a launch's failure has paused the module's launches, the failure last reported
// (which launch, and why) until that launch works, and how many times the launches have
// started over, which dates each one's result.
let paused = false;
// Why the module can't run in this session at all, in the band's words.
let unable = "";
let reported: { by: string; why: string } | undefined;
let generation = 0;

// Whether Leaf's wake started the turn the main thread is on.
let woken = false;

// The next command of a shell line that only joins commands with `&&` or `|`: words the
// shell expands nothing in but a `~`, and, for the last, text given in a quoted heredoc.
const NEXT_COMMAND =
  /\s*((?:[\w@%+=:,./~^-]|'[^']*'|"(?:[^"\\$`]|\\[^\n])*"|[ \t])+)(?:(?:&&|\|)(?=\s*\S)|(?:<<'(\w+)'[ \t]*(?=\n)(?:(?!\n\2(?:\n|$))[\s\S])*\n\2)?\s*$)/y;

/** The commands a shell line runs, or none where it does anything more than run them. */
function commandsOf(line: string): string[] {
  const commands: string[] = [];
  for (NEXT_COMMAND.lastIndex = 0; NEXT_COMMAND.lastIndex < line.length; ) {
    const words = NEXT_COMMAND.exec(line)?.[1];
    if (words === undefined) return [];
    commands.push(words.trim());
  }
  return commands;
}

/** The file `path` names once every link is followed. */
const followed = ($: EngineInterface, path: string) =>
  $.fs.stat(path, { resolve: true }).then(
    ({ realPath }) => realPath,
    () => undefined,
  );

/** Whether a call of a wake's turn may run unasked: commands that the skill's
 * `allowed-tools` lists, or an edit of a held page's `index.html` or of a file under
 * its `page/`, which a link there can't widen. */
async function isGranted($: EngineInterface, { tool, input }: ToolCheckEvent) {
  const { command, dangerouslyDisableSandbox, file_path } = input;
  if (tool === "Bash" && command && !dangerouslyDisableSandbox) {
    const commands = commandsOf(command);
    if (!commands.length) return false;
    const skill = await $.fs.read(`${$.plugin.root}/skills/leaf/SKILL.md`);
    const listed = [
      ...skill
        .slice(0, skill.indexOf("\n---\n"))
        .matchAll(/^ +- Bash\((.+?)(:\*)?\)$/gm),
    ];
    return commands.every((run) =>
      listed.some(
        ([, words, open]) =>
          run === words || (open !== undefined && run.startsWith(`${words} `)),
      ),
    );
  }
  if (tool !== "Edit" || !file_path) return false;
  const file = await followed($, file_path);
  for (const { page } of leaves) {
    const folder = await followed($, page);
    if (file && (file === `${folder}/index.html` || file.startsWith(`${folder}/page/`)))
      return true;
  }
  return false;
}

// What the first hook after a load or reload reads once, which every later one awaits.
let initialized: Promise<void> | undefined;

/** What Claude Code says of the turn the session is on; nothing in one too old to say,
 * where `sessionOf` refuses. Claude Code won't load a module that looks for the call
 * without making it. */
async function turnOf($: EngineInterface) {
  try {
    return await $.session.info();
  } catch {
    return undefined;
  }
}

/** The session's id, once Claude Code's process is known. A resumed or cleared
 * session raises no session.start, so whichever hook comes first reads it, and hooks
 * that start meanwhile wait for that one read. */
async function sessionOf($: EngineInterface) {
  initialized ??= (async () => {
    // A reload reads this again, and says it again.
    const refuse = (brief: string, why: string) => {
      initialized = undefined;
      unable = brief;
      pause($, "Leaf", why);
    };
    // `bin/leaf` says this too, but native Windows can't start a shell script.
    if ((await $.env.get("OS")) === "Windows_NT")
      return refuse(
        "Native Windows can't run it.",
        "runs on macOS and Linux, and native Windows can't run it. Run Claude Code and Leaf inside WSL 2: https://learn.microsoft.com/windows/wsl/install",
      );
    // Leaf would count no answer the module's hooks brought. Without them `leaf wait`
    // still brings Claude what the page's user sends.
    if (!(await turnOf($)))
      return refuse(
        "Update Claude Code to 2.1.326 or later.",
        "works only in part in this version of Claude Code: your comments reach Claude, but a page can say it's away when it isn't. Update Claude Code to 2.1.326 or later, then start Claude again.",
      );
    claudePid = (
      await $.process.run(["/bin/sh", "-c", "echo $PPID"], { cwd: $.plugin.root })
    ).stdout.trim();
    await announce($);
    ranFile = `${(await $.env.get("TMPDIR")) || "/tmp"}/leaf-ran-${await $.session.id()}`;
    const set = await $.env.set("LEAF_RAN", ranFile);
    if (set.deny) $.ui.log(`Leaf: LEAF_RAN was not set: ${set.deny}`, { to: "debug" });
    await leadPath($);
    ranSize = await ranBytes($);
  })().catch((error) => {
    // A read that failed is read again by the next hook.
    initialized = undefined;
    throw error;
  });
  await initialized;
  return $.session.id();
}

function environment(session: string) {
  return { CLAUDE_CODE_SESSION_ID: session, CLAUDE_PID: claudePid };
}

/** Say in the environment of what Claude Code starts next whether this module hands
 * the session its input: its process, which a session started inside this one doesn't
 * share, or nothing while paused. */
async function announce($: EngineInterface) {
  const set = await $.env.set("LEAF_DELIVERS", paused ? undefined : claudePid);
  if (set.deny) $.ui.log(`Leaf: the watch was not told: ${set.deny}`, { to: "debug" });
}

/** The launcher of the copy of Leaf the module came from. */
function launcher($: EngineInterface) {
  return `${$.plugin.root}/bin/leaf`;
}

/** Put this copy's `bin/` first on the `PATH` of every process Claude Code starts from
 * now on, so that a bare `leaf` runs this copy. Claude Code adds a plugin's `bin/`
 * after the `PATH` it started with. A session started from a shell inside another
 * Claude Code session, or from a terminal whose server such a shell started, inherits
 * a `PATH` that names the copy of Leaf that session had loaded. An update leaves that
 * copy on disk, and its `leaf` would run in place of this one. */
async function leadPath($: EngineInterface) {
  const own = `${$.plugin.root}/bin`;
  const inherited = await $.env.get("PATH");
  // With no `PATH` set, a shell searches a default list of directories, which a `PATH`
  // of this one directory would replace.
  if (!inherited || `${inherited}:`.startsWith(`${own}:`)) return;
  const set = await $.env.set("PATH", `${own}:${inherited}`);
  if (set.deny) $.ui.log(`Leaf: PATH was not set: ${set.deny}`, { to: "debug" });
}

function stopFollower() {
  const current = following;
  following = undefined;
  return current?.stop();
}

/** Pause the module's launches, after the one `by` names failed as `why` says, until
 * they `resume`. The failure goes to the transcript in the words `said`, as a dim row the
 * model doesn't read, once until that launch works again or one fails another way. Claude
 * Code writes its debug log only under `claude --debug`, and the user needs the error to
 * tell whether a retry can clear it. */
function pause($: EngineInterface, by: string, why: string, said = `${by} ${why}`) {
  if (reported?.why !== why) {
    reported = { by, why };
    $.ui.log(said);
  }
  if (paused) return;
  paused = true;
  void announce($);
  void stopFollower();
  show($, []);
}

/** Have the next failure of the launch `by` names reported, since it has just worked. */
function worked(by: string) {
  if (reported?.by === by) reported = undefined;
}

/** Whether the module makes no launch for `event`: a pause leaves the prompt's to try,
 * but where the module can't run (`unable`) none can start. */
const stopped = (event: string) =>
  paused && (event !== "UserPromptSubmit" || unable !== "");

/** Start the launches over after a pause. The next turn's start starts the follower. */
async function resume($: EngineInterface) {
  generation++;
  begun.clear();
  paused = false;
  $.ui.invalidate("ui.render");
  await announce($);
}

/** The diagnostic of a launch that exited with `code`, ending in its `stderr`. */
function exited(code: number | null, stderr: string) {
  const text = stderr.trim();
  return text ? `exited with code ${code}: ${text}` : `exited with code ${code}`;
}

/** The launcher's own words where it found no Bun to run Leaf on, which it exits 127 to
 * say: the user's next step after an install, so they stand without a diagnostic. */
function needsBun(code: number | null, stderr: string) {
  return code === 127 ? stderr.trim() || undefined : undefined;
}

// How long a hook may run, in ms: the time Leaf counts on (`HOOK_TIMEOUT_SECONDS` in
// `server/agents/harnesses/types.ts`), and `leaf session-end`'s, within the short bound
// Claude Code gives the session's end.
const HOOK_TIMEOUT_MS = 20_000;
const SESSION_END_TIMEOUT_MS = 3_000;

/** Run `leaf` with `args` on the hook payload `payload`, as Claude Code runs a command
 * hook, and the contexts its output hands the turn (`Harnesses.formatHookContext`). A
 * launch that can't start, exits with an error or prints what isn't a hook's output
 * pauses the module's launches, and a prompt's that succeeds resumes them. One that
 * runs out of `timeoutMs`, as on a loaded machine, or that the event's hooks were
 * cancelled under (`signal`), as Escape cancels a prompt's, misses its event alone, and
 * the next event's hook tries again; Leaf's ack finds that its context never entered
 * (`Delivery.confirmEntered`). */
async function hook(
  $: EngineInterface,
  args: string[],
  payload: { hook_event_name: string; [field: string]: unknown },
  signal: AbortSignal | undefined,
  timeoutMs = HOOK_TIMEOUT_MS,
): Promise<string[]> {
  if (stopped(payload.hook_event_name)) return [];
  const attempt = generation;
  const named = `Leaf's ${payload.hook_event_name} hook`;
  const started = await $.clock.now();
  const failed = async (diagnostic: string, said?: string) => {
    if (attempt !== generation) return;
    if (signal?.aborted)
      $.ui.log(`${named} was cancelled: ${diagnostic}`, { to: "debug" });
    else if ((await $.clock.now()) - started >= timeoutMs)
      $.ui.log(`${named} ran out of its ${timeoutMs} ms: ${diagnostic}`, {
        to: "debug",
      });
    else pause($, named, diagnostic, said);
  };
  try {
    const ran = await $.process.run([launcher($), ...args], {
      cwd: $.plugin.root,
      // A pause took LEAF_DELIVERS away, and a hook that runs is the module delivering.
      env: { ...environment(await sessionOf($)), LEAF_DELIVERS: claudePid },
      stdin: JSON.stringify(payload),
      timeoutMs,
    });
    if (ran.exitCode !== 0) {
      await failed(
        exited(ran.exitCode, ran.stderr),
        needsBun(ran.exitCode, ran.stderr),
      );
      return [];
    }
    if (attempt !== generation) return [];
    const printed = ran.stdout.trim();
    const context =
      printed && JSON.parse(printed).hookSpecificOutput?.additionalContext;
    worked(named);
    if (paused) await resume($);
    return context ? [context] : [];
  } catch (error) {
    await failed(`failed: ${error}`);
    return [];
  }
}

/** What Leaf's hook for `event` reads of the turn the session is on, or was on as
 * `during` was read, in the fields Claude Code gives a command hook. */
async function payloadOf($: EngineInterface, event: string, during = turnOf($)) {
  const info = await during;
  return {
    hook_event_name: event,
    session_id: await sessionOf($),
    transcript_path: info?.transcriptPath,
    cwd: await $.session.cwd(),
    ...(info?.promptId === undefined ? {} : { prompt_id: info.promptId }),
  };
}

// The last handoff begun. They run one at a time, since Leaf reads what waits before
// it records what it handed over, so two at once would hand over the same input, and
// in the order of their events, since a turn's Stop run after the next turn's prompt
// would close that next turn.
let handing: Promise<unknown> = Promise.resolve();

/** Run Leaf's hook for `event` in a session holding a page, and `carried`, the event's
 * own `context`, with what the hook hands the turn after it; undefined where it hands
 * nothing. */
async function deliver(
  $: EngineInterface,
  event: "UserPromptSubmit" | "PostToolBatch" | "Stop" | "Interrupt",
  signal: AbortSignal | undefined,
  carried: readonly string[] = [],
  during?: typeof turning,
  ending: { readonly turn_cut?: true } = {},
) {
  if (stopped(event)) return;
  const run = Promise.all([payloadOf($, event, during), handing]).then(([payload]) =>
    hook(
      $,
      ["hook", "--harness", "claude-code", "--if-claimed"],
      { ...payload, ...ending },
      signal,
    ),
  );
  handing = run.catch(() => {});
  const handed = await run;
  return handed.length ? [...carried, ...handed] : undefined;
}

// The command that opens its first argument in this machine's browser: in WSL, Windows's.
const OPENER = `
command -v rundll32.exe >/dev/null && exec rundll32.exe url.dll,FileProtocolHandler "$1"
[ "$(uname)" = Darwin ] && exec open "$1"
exec xdg-open "$1"`;

/** What a line's button does: open the page here, or over SSH copy its link to
 * the clipboard of the surface pressed on. */
async function openPage(
  $: EngineInterface,
  { url, title }: Leaf,
  surface: RenderSurface,
) {
  try {
    if (remote) {
      const copied = await $.ui.copy({ text: url, surface });
      if (copied.isCopied) $.ui.toast(`Copied the link to ${title}`);
      else $.ui.log(`the link to ${title} was not copied (${copied.reason})`);
      return;
    }
    const ran = await $.process.run(["/bin/sh", "-c", OPENER, "sh", url], {
      cwd: $.plugin.root,
    });
    if (ran.exitCode !== 0)
      $.ui.log(`opening ${title} ${exited(ran.exitCode, ran.stderr)}`);
  } catch (error) {
    $.ui.log(`opening ${title} failed: ${error}`);
  }
}

// How many `leaf` commands have returned, which dates each follower's listings.
let leafCommands = 0;

function show($: EngineInterface, listed: Leaf[], since = leafCommands) {
  leaves = listed.filter((page) => !page.preview);
  $.ui.invalidate("ui.render");
  // A listing the follower took before the latest `leaf` command may predate a page
  // that command took on, so it can't take the limit back.
  void limitSteps($, listed.length > 0 || since < leafCommands);
}

// The limit Leaf gives Claude Code's auto-background timeout while the session
// holds a page, in ms: about the minute a step should take, with room for one that
// runs a little over it.
const STEP_LIMIT = "90000";

// Whether the session holds a page, as last heard; whether this load of the module
// set the variable; and the run that brings the variable in line, while one runs.
let holding = false;
let owned = false;
let limiting: Promise<void> | undefined;

/** Have `CLAUDE_CODE_AUTO_BACKGROUND_TIMEOUT_MS` hold `STEP_LIMIT` while the session
 * holds a page, and nothing once it holds none, settled once the variable matches
 * the latest `held` heard. One run at a time reads and writes the variable, and runs
 * again where `held` changed meanwhile. A value this load didn't set stays as it
 * is: the user's, or one an earlier load set, which then holds until the session
 * ends, since nothing records it across a reload. */
function limitSteps($: EngineInterface, held: boolean): Promise<void> {
  holding = held;
  limiting ??= settleLimit($);
  return limiting;
}

/** Bring the variable in line with `holding` until it stays put, clearing
 * `limiting` in the same step as the last look at `holding`, so a change heard
 * after that starts a run of its own. */
async function settleLimit($: EngineInterface) {
  try {
    let target: boolean;
    do {
      target = holding;
      const current = await $.env.get("CLAUDE_CODE_AUTO_BACKGROUND_TIMEOUT_MS");
      if (current !== undefined && !owned) return;
      if (target === owned) continue;
      const set = await $.env.set(
        "CLAUDE_CODE_AUTO_BACKGROUND_TIMEOUT_MS",
        target ? STEP_LIMIT : undefined,
      );
      if (set.deny) {
        $.ui.log(`Leaf: the step limit was not set: ${set.deny}`, { to: "debug" });
        return;
      }
      owned = target;
    } while (target !== holding);
  } catch (error) {
    $.ui.log(`Leaf: the step limit was not set: ${error}`, { to: "debug" });
  } finally {
    limiting = undefined;
  }
}

/** Rename the session to the name the follower last listed for it, unless the
 * module already asked for that name. */
function rename($: EngineInterface) {
  if (!questionsInTitle || wanted === undefined || wanted === named) return;
  named = wanted;
  void $.command.run({ command: "rename", args: named });
}

const FOLLOWER = "the pages follower";

/** Start the follower of the session's pages, or once the running one exits. */
function follow($: EngineInterface, session: string) {
  if (paused) return;
  if (following) {
    followAgain = true;
    return;
  }
  followAgain = false;
  const since = leafCommands;
  let stream: ReturnType<EngineInterface["process"]["spawn"]>;
  try {
    stream = $.process.spawn({
      argv: [
        launcher($),
        "hook",
        "--harness",
        "claude-code",
        "--if-claimed",
        "--pages",
      ],
      cwd: $.plugin.root,
      env: environment(session),
      input: JSON.stringify({ hook_event_name: "Pages", session_id: session }),
    });
  } catch (error) {
    pause($, FOLLOWER, `could not start: ${error}`);
    return;
  }
  const current = { stop: () => stream.return(undefined as never) };
  following = current;
  void (async () => {
    let line = "";
    let stderr = "";
    // Whether it ended to be started again from its tree as that tree now stands,
    // which it says by EX_TEMPFAIL, 75 in sysexits.h (`Hooks.cmdPages`).
    let renewed = false;
    try {
      for await (const chunk of stream) {
        if (chunk.stream === "stderr") {
          stderr += chunk.text;
          continue;
        }
        const lines = (line + chunk.text).split("\n");
        line = lines.pop() ?? "";
        const last = lines.at(-1);
        if (last === undefined || following !== current) continue;
        const listed: Listing = JSON.parse(last);
        worked(FOLLOWER);
        wanted = listed.title;
        if (wanted === undefined) named = undefined;
        if (!turning) rename($);
        waiting = listed.waiting;
        show($, listed.pages, since);
        void carry($, session, listed.do);
      }
      const result = await stream.result;
      renewed = result.code === 75;
      if (result.code !== 0 && !renewed && following === current) {
        const why = exited(result.code, stderr);
        // A wrapper can relay cancellation as 128 + HUP, INT, KILL or TERM.
        if (
          result.signal ||
          (result.code !== null && [129, 130, 137, 143].includes(result.code))
        )
          $.ui.log(`Leaf: ${FOLLOWER} ${why}`, { to: "debug" });
        else pause($, FOLLOWER, why, needsBun(result.code, stderr));
      }
    } catch (error) {
      if (following === current) pause($, FOLLOWER, `failed: ${error}`);
    } finally {
      // It exits once the session holds no page, or never starts in one holding none,
      // and to be started again under a Leaf that moved on.
      if (following === current) {
        following = undefined;
        waiting = false;
        if (followAgain || renewed) follow($, session);
        else show($, [], since);
      }
    }
  })();
}

/** Report to Leaf (`leaf hook --fork`, `Hooks.cmdFork`) with `payload` and the tool
 * calls the main thread is running, which no fork can see, and what Leaf answers: the
 * instructions to run next (`do`) and a line for the debug log (`log`), or undefined
 * where it printed nothing. */
async function tellLeaf(
  $: EngineInterface,
  session: string,
  payload: Record<string, unknown>,
): Promise<Answer> {
  if (paused) return;
  const attempt = generation;
  const ran = await $.process.run(
    [launcher($), "hook", "--harness", "claude-code", "--if-claimed", "--fork"],
    {
      cwd: $.plugin.root,
      env: environment(session),
      stdin: JSON.stringify({
        hook_event_name: "Fork",
        session_id: session,
        running: [...running.values()],
        ...payload,
      }),
      timeoutMs: 60_000,
    },
  );
  if (attempt !== generation || paused) return;
  if (ran.exitCode !== 0) throw new Error(exited(ran.exitCode, ran.stderr));
  const printed = ran.stdout.trim();
  return printed ? JSON.parse(printed) : undefined;
}

// The instructions the module has begun, by id, so each runs once however often the
// follower lists it.
const begun = new Set<string>();

/** Run each of `instructions` not yet begun, side by side, each reporting what it came
 * to and then running what Leaf answers with (`runInstruction`); settled once every
 * report is in. */
async function carry(
  $: EngineInterface,
  session: string,
  instructions: Instruction[] = [],
) {
  const runs = [];
  for (const instruction of instructions) {
    if (begun.has(instruction.id)) continue;
    begun.add(instruction.id);
    runs.push(runInstruction($, session, instruction));
  }
  await Promise.all(runs);
}

/** Run `instruction`, report what it came to, and carry what Leaf answers with, whose
 * line goes to the debug log, since the user meets none of this but as the agent's.
 * Where Leaf's step fails, the module reports the instruction once more as failed,
 * marked as Leaf's own failure (`server/agents/instructions.ts`). */
async function runInstruction(
  $: EngineInterface,
  session: string,
  instruction: Instruction,
) {
  const { id, do: kind, basis } = instruction;
  const attempt = generation;
  let result: Record<string, unknown>;
  try {
    result = await perform($, instruction);
  } catch (error) {
    result = { failed: String(error) };
  }
  if (attempt !== generation || paused) return;
  let answer: Answer;
  try {
    answer = await tellLeaf($, session, { done: id, do: kind, basis, ...result });
  } catch (error) {
    $.ui.log(`Leaf: the step for ${id} failed: ${error}`, { to: "debug" });
    await tellLeaf($, session, {
      done: id,
      do: kind,
      basis,
      failed: `Leaf's step failed: ${error}`,
      step_failed: true,
    }).catch(() => undefined);
    return;
  }
  if (answer?.log) $.ui.log(`Leaf: ${answer.log}`, { to: "debug" });
  await carry($, session, answer?.do);
}

/** What running `instruction` came to, as its report gives it
 * (`server/agents/instructions.ts`). */
async function perform(
  $: EngineInterface,
  instruction: Instruction,
): Promise<Record<string, unknown>> {
  switch (instruction.do) {
    case "report":
      return {};
    case "light-fork":
      return timed($, () => lightFork($, instruction.request as LightForkRequest));
    case "spawn-fork":
      return timed($, () => spawnFork($, instruction.request as SpawnForkRequest));
    case "complete":
      return timed($, () => complete($, instruction.request as ModelCompleteRequest));
    default:
      // What a Leaf newer than this module asks of it.
      return { failed: `the hooks module runs no "${instruction.do}"` };
  }
}

/** What `call` came to, or the error it threw (`failed`), such as the engine's for a
 * blocked model, with its time. */
async function timed(
  $: EngineInterface,
  call: () => Promise<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  const started = await $.clock.now();
  const ran = await call().catch((error) => ({ failed: String(error) }));
  return { ...ran, elapsed_ms: (await $.clock.now()) - started };
}

// Whether a main-loop turn's end is being reported, and whether another ended while it
// was.
let endReported = false;
let endedAgain = false;

/** Tell Leaf that a main-loop turn the model answered has ended, and carry what it
 * answers with, such as the fork its turn-end check asks of the conversation
 * (`server/agents/turn-end-check.ts`, whose header says what it writes and why). It
 * runs off the turn's path, one at a time, and a turn that ends while one runs reports
 * once more after it. */
async function turnEnded($: EngineInterface, session: string) {
  if (endReported) {
    endedAgain = true;
    return;
  }
  endReported = true;
  try {
    do {
      endedAgain = false;
      try {
        const answer = await tellLeaf($, session, { turn_end: true });
        if (answer?.log) $.ui.log(`Leaf: ${answer.log}`, { to: "debug" });
        await carry($, session, answer?.do);
      } catch (error) {
        // The user never meets the turn-end check, so its failures go to the debug
        // log, and a turn that ended meanwhile still reports.
        $.ui.log(`Leaf: the turn's end went unreported: ${error}`, { to: "debug" });
      }
    } while (endedAgain);
  } finally {
    endReported = false;
  }
}

/** Fork the conversation lightly with Leaf's `request`, as Leaf wrote it
 * (`light-fork` in `server/agents/instructions.ts`), and what Leaf notes of the fork:
 * its `answer`, or why it gave none (`failed`), with its usage.
 * `$.model.fork` resends the conversation with the main thread's model, system prompt
 * and tools, so the cache serves the conversation, and denies the
 * fork every tool call; it takes no answer schema, so Leaf checks the answer against
 * its own. Claude Code's debug log has its own line for the fork's tokens (`Forked
 * agent [plugin_model_fork] finished`), and redacts a `*_tokens` field, so the module
 * logs no usage of its own and hands it to Leaf, which notes it with the answer in
 * each page's diagnostics. */
async function lightFork(
  $: EngineInterface,
  forked: LightForkRequest,
): Promise<Record<string, unknown>> {
  const reply = await $.model.fork(forked);
  return {
    ...(reply.isAnswered ? { answer: reply.text } : { failed: reply.reason }),
    ...("usage" in reply ? { usage: reply.usage } : {}),
  };
}

// The tool calls the main thread is running, by their tool_use ids, which a fork
// can't see: the main thread's last request predates them.
const running = new Map<string, { tool: string; input: Record<string, string> }>();
// The arguments of a call a fork's prompt names, each cut to a line's worth.
const NAMED = ["command", "description", "file_path", "pattern", "url", "prompt"];

/** Make the completion `request`, as Leaf wrote it, on the session's own model client
 * (`server/agents/completions.ts`, whose header says how the request reaches the
 * module), and what it came to: the text or why there is none, with its usage. */
async function complete(
  $: EngineInterface,
  request: ModelCompleteRequest,
): Promise<Record<string, unknown>> {
  const reply = await $.model.complete(request);
  return reply.isAnswered
    ? { text: reply.text, usage: reply.usage }
    : {
        failed: reply.reason,
        ...(reply.reason === "api-error"
          ? { status: reply.status, error: reply.error }
          : {}),
        usage: reply.usage,
      };
}

// What the row of a spawn fork under the prompt names it, which would otherwise be
// its prompt's first words. Leaf's one spawn fork repairs a page.
const SPAWN_FORK_DESCRIPTION = "Leaf: repair stale page text";

// The permission modes a spawn fork starts in, whose dialogs the header describes.
const UNASKED_MODES = new Set(["bypassPermissions", "auto"]);

// What waits for the end of each spawn fork this instance started and that still
// runs, by its agent id.
const spawned = new Map<string, (ran: Record<string, unknown>) => void>();

/** Start a spawn fork, a fork of the conversation that runs in the background with
 * the session's tools and permissions, on Leaf's `request`, as Leaf wrote it
 * (`spawnFork`), and what Leaf notes of it once it ends, at its own
 * `turn.complete`: its `answer`, or why there is none (`failed`), with its usage. In
 * a permission mode outside `UNASKED_MODES` it starts none and says so. */
async function spawnFork(
  $: EngineInterface,
  request: SpawnForkRequest,
): Promise<Record<string, unknown>> {
  const { value: mode } = await $.state.get({ plugin: "engine", key: "mode" });
  if (!UNASKED_MODES.has(mode)) {
    return {
      failed: `Leaf started none, since the session's permission mode, ${mode}, would ask the user about its calls`,
    };
  }
  let ended: (ran: Record<string, unknown>) => void = () => undefined;
  const ending = new Promise<Record<string, unknown>>((resolve) => (ended = resolve));
  const reply = await $.agent.spawn({
    ...request,
    subagentType: "fork",
    description: SPAWN_FORK_DESCRIPTION,
  });
  if (reply.agentId === undefined)
    return { failed: reply.deny ?? "Claude Code started no fork" };
  spawned.set(reply.agentId, ended);
  return ending;
}

export const register: Register = (on, options) => {
  questionsInTitle = options.questions_in_title === true;

  on("command.run", { command: "reload-plugins" }, async ($, e, next) => {
    if (!paused) return next(e);
    reported = undefined;
    await resume($);
    const result = await next(e);
    follow($, await sessionOf($));
    return result;
  });

  // A prompt typed while a turn runs comes here at once, and names that turn's prompt.
  on("prompt.submit", async ($, e, next) => {
    // One that came while a turn runs (`turnId`) joins it.
    if (e.turnId === undefined)
      woken =
        e.origin?.kind === "task-notification" &&
        e.text.includes(`<summary>${WAKE_SUMMARY}</summary>`);
    const context = await deliver($, "UserPromptSubmit", next.signal, e.context);
    return next(context ? { ...e, context } : e);
  });

  on("session.start", async ($, e, next) => {
    const started = await next(e);
    const session = await sessionOf($);
    follow($, session);
    return started;
  });

  // A call whose text runs `leaf`, by name or by path, where a command starts: Leaf's
  // PreToolUse hook, before the command, starts the bridge a sandboxed one needs, and
  // where the session holds no page opens the turn a claim it makes joins (`server/agents/hooks.ts`).
  // That `leaf` ran, however it was spelled, `noticeLeaf` hears from `leaf`.
  on(
    "tool.call",
    {
      tool: "Bash",
      command: /(?:^|[;&|(\n]|\$\(|`)\s*["']?(?:[^\s;&|()"'`]*\/)?leaf["']?(?:\s|$)/,
    },
    async ($, e, next) => {
      const payload = await payloadOf($, "PreToolUse");
      await hook($, ["hook", "--harness", "claude-code"], payload, next.signal);
      return next(e);
    },
  );

  on("tool.check", async ($, e, next) => {
    const verdict = await next(e);
    // A rule of the user's or another hook that asks keeps its say.
    const asks =
      verdict.decision === "ask" && !verdict.rule && !verdict.hook && !verdict.plugin;
    if (!asks || !woken || e.agentId !== undefined || e.tool_use_id === undefined)
      return verdict;
    return (await isGranted($, e)) ? { decision: "allow" } : verdict;
  });

  // Every call the main thread runs: for the prompt of a fork made meanwhile, and so
  // that the last of those running side by side brings what waits for the next step.
  on("tool.call", async ($, e, next) => {
    if (e.agentId !== undefined) {
      const result = await next(e);
      await noticeLeaf($);
      return result;
    }
    const input: Record<string, string> = {};
    for (const name of NAMED) {
      const value = (e as Record<string, unknown>)[name];
      if (typeof value === "string") input[name] = value.slice(0, 300);
    }
    running.set(e.tool_use_id, { tool: e.tool, input });
    let result;
    try {
      result = await next(e);
      await noticeLeaf($);
    } finally {
      // In one step with the look below, so that of two ending together one is last.
      running.delete(e.tool_use_id);
    }
    // A refused call takes no context.
    if (running.size || result.deny !== undefined || !(waiting || ranLeaf))
      return result;
    ranLeaf = false;
    const context = await deliver($, "PostToolBatch", next.signal, result.context);
    return context ? { ...result, context } : result;
  });

  // A resumed or cleared session raises no session.start, so its first turn follows.
  on("turn.start", ($, e, next) => {
    if (e.agentId !== undefined) return next(e);
    turning = turnOf($);
    void sessionOf($).then((session) => follow($, session));
    return next(e);
  });

  // A main-loop turn ending; a subagent's ends with nothing for Leaf to do but the
  // answer of a spawn fork the module started (`spawnFork`).
  on("turn.complete", async ($, e, next) => {
    if (e.agentId !== undefined) {
      const completed = await next(e);
      spawned.get(e.agentId)?.({
        ...(e.reason === "answer" ? { answer: e.answer } : { failed: e.reason }),
        ...(e.usage === undefined ? {} : { usage: e.usage }),
      });
      spawned.delete(e.agentId);
      return completed;
    }
    const during = turning;
    turning = undefined;
    woken = false;
    // The hook takes its place before anything is awaited, since Claude Code goes on at
    // once to a prompt queued behind the turn.
    const stopped = deliver(
      $,
      e.reason === "aborted" ? "Interrupt" : "Stop",
      undefined,
      [],
      during,
      e.reason === "error" || e.reason === "refusal" ? { turn_cut: true } : {},
    );
    const completed = await next(e);
    rename($);
    const session = await sessionOf($);
    await stopped;
    follow($, session);
    // Only a turn the model answered: an interrupted one has no reply to read.
    // Leaf, not the band, says whether the session holds a page: the band may not
    // yet list one the turn's last command claimed, and `--if-claimed` returns early
    // for a session holding none.
    if (e.reason === "answer") void turnEnded($, session);
    return completed;
  });

  // The band is shared: Leaf's lines go above whatever the plugins beneath draw.
  // Leaf's own rows in the conversation stay quiet, unless ctrl+o expands them; the
  // model reads them whole either way.
  on("ui.render", { component: "UserMessage" }, async ($, e, next) => {
    if (e.props.isExpanded) return next(e);
    const { origin, text } = e.props;
    const { Box, Text } = $.ui.resolve(e);
    if (origin.kind === "task-notification" && text === WAKE_SUMMARY)
      return h(Box, {}) as RenderElement;
    if (origin.kind === "peer" && text.includes(NUDGE_OPENING))
      return h(Text, { dimColor: true }, WAKE_SUMMARY) as RenderElement;
    return next(e);
  });

  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    const beneath = await next(e);
    if ((!paused && leaves.length === 0) || e.props.hasSurvey) return beneath;
    const { Box, Text, Link, Markdown, Button } = $.ui.resolve(e);
    if (paused)
      return h(
        Box,
        { flexDirection: "column" },
        h(
          Text,
          { color: "warning" },
          unable
            ? `Leaf · ${unable}`
            : "Leaf paused · Tries again at your next message or /reload-plugins.",
        ),
        beneath,
      ) as RenderElement;
    if (e.surface === "terminal") remote ??= Boolean(await $.env.get("SSH_CONNECTION"));
    // What JSX would type; the module stays `.ts` for Node, which runs it in tests.
    const dim = (text: string) => h(Text, { dimColor: true }, text);
    // A line keeps one row, cut from its end, so its order is what it keeps longest;
    // only the counts that aren't zero show, and each takes a color. Listed, Questions
    // leaves the line for rows of its own under it, a name to a row.
    const lines = (page: Leaf, index: number) => {
      const { page_key, url, title, questions, question_names, threads, activity } =
        page;
      const listed = questions > 0 && listing.has(page_key);
      const status = statusOf(activity);
      const leaf = h(Text, { color: toneOf(activity), weight: "semibold" }, "Leaf");
      const label = h(Text, { color: "warning" }, `Questions ${questions}`);
      const counts = [
        ...(questions && !listed
          ? [
              dim(" · "),
              label,
              ...(question_names.length ? [dim(": "), question_names[0]] : []),
            ]
          : []),
        ...(status ? [dim(` · ${status}`)] : []),
        ...(threads.unread
          ? [dim(" · "), h(Text, { color: "suggestion" }, `${threads.unread} unread`)]
          : []),
      ];
      const list = listed
        ? (question_names.length ? question_names : [""]).map((name, row) =>
            h(
              Box,
              { paddingLeft: row ? `  Questions ${questions}: `.length : 2 },
              h(
                Text,
                { wrap: "truncate-end" },
                ...(row ? [] : [label, ...(name ? [dim(": ")] : [])]),
                name,
              ),
            ),
          )
        : [];
      const toggle = questions
        ? [
            h(Button, {
              key: `${page_key} Questions`,
              label: listed ? "[less]" : "[more]",
              plain: true,
              dimColor: true,
              onPress: () => {
                if (listed) listing.delete(page_key);
                else listing.add(page_key);
                $.ui.invalidate("ui.render");
              },
            }),
          ]
        : [];
      if (e.surface === "terminal") {
        // The buttons stay whole at the line's end while the text before them is cut.
        return [
          h(
            Box,
            { gap: 1 },
            h(
              Text,
              { wrap: "truncate-end" },
              h(Link, { href: url }, leaf, " ", h(Text, { underline: true }, title)),
              ...counts,
            ),
            h(
              Box,
              { flexShrink: 0, gap: 1 },
              ...toggle,
              h(Button, {
                key: page_key,
                label: remote ? "[copy link]" : "[open]",
                plain: true,
                dimColor: true,
                ...(index === 0 ? { autoFocus: true } : {}),
                onPress: (press: UiPressArgument) =>
                  void openPage($, page, press.surface),
              }),
            ),
          ),
          ...list,
        ];
      }
      // The title keeps its width and the counts are cut, as the terminal's
      // truncation cuts them.
      const escaped = title.replace(/[!-/:-@[-`{-~]/g, "\\$&");
      return [
        h(
          Box,
          { flexDirection: "row", overflow: "hidden" },
          h(Box, { flexShrink: 0 }, h(Text, {}, leaf, " ")),
          h(Box, { flexShrink: 0 }, h(Markdown, { text: `[${escaped}](${url})` })),
          ...(counts.length
            ? [h(Box, { minWidth: 0 }, h(Text, { wrap: "truncate-end" }, ...counts))]
            : []),
          ...toggle.map((button) => h(Box, { flexShrink: 0, marginLeft: 1 }, button)),
        ),
        ...list,
      ];
    };
    return h(
      Box,
      { flexDirection: "column" },
      ...leaves.flatMap(lines),
      beneath,
    ) as RenderElement;
  });

  on("session.end", async ($, e, next) => {
    // Nothing ran, so there is nothing to end.
    if (unable) return next(e);
    if (holding || (await $.env.get("LEAF_CLEARED")))
      await $.env.set("LEAF_CLEARED", e.reason === "clear" ? e.sessionId : "");
    named = wanted = undefined;
    generation++;
    begun.clear();
    paused = ranLeaf = false;
    reported = undefined;
    ranSize = 0;
    show($, []);
    // Claude Code has moved the saved conversation by now if the user quit in a worktree.
    const payload = {
      hook_event_name: "SessionEnd",
      session_id: e.sessionId,
      transcript_path: (await turnOf($))?.transcriptPath,
    };
    await Promise.all([
      announce($),
      stopFollower(),
      $.fs.remove(ranFile).catch(() => {}),
      hook($, ["session-end"], payload, next.signal, SESSION_END_TIMEOUT_MS),
    ]);
    return next(e);
  });
};
