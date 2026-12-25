/** Start a simulated iPhone that an agent can look at and touch. */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Console, Effect } from "effect";
import { Argument, CliError, Command } from "effect/cli";
import { REPO_ROOT } from "../lib/repo.ts";

const REPO = "max-sixty/leaf";
const DOOR = path.join(REPO_ROOT, ".tmp", "phone");
const SSH = path.join(DOOR, "ssh");

const HELP = `Start a simulated iPhone that an agent can look at and touch.

    dev/leaf-dev phone [27.2]
    ssh -F .tmp/phone/ssh iphone 'agent-device open https://leaf.page/'

Playwright's phone viewport has no on-screen keyboard, no touch scrolling and none of
Safari's own bars, so use this for a fault that needs one of them. The phone runs on one
of a few Macs that GitHub rents out (\`.github/workflows/phone.yaml\`), so start one when
you have something to try, and end it when you are done. It takes some 25 minutes to
start, and ends by itself five minutes after your last command, or after an hour.

From iOS 27.3, which this starts, Safari shortens the page's window for its keyboard.
Before that it draws the keyboard over the page. So try a change that the keyboard
bears on in 27.2 too.

Every command runs on that Mac over the SSH file this writes:

- **The phone**: \`agent-device open URL\`, then \`wait text "…"\`, \`find "…"\`, which taps
  the part whose label holds those words, \`type "…"\` and \`screenshot x.png\`.
  \`snapshot -i\` lists what is on screen. Scroll with a finger, as in \`gesture pan 200
  300 0 -180 300\`. To paste a picture, hold one on a page (\`press X Y --hold-ms 1200\`),
  \`find Copy\`, then \`press X Y --double-tap\` a word in the text box and \`find Paste
  --first\`. \`agent-device help workflow\` says the rest. Each command takes some seconds,
  so join several with \`;\` in one SSH command.
- **Leaf**: a clone of \`main\` in \`leaf/\`, so start with \`cd leaf\`. For a pushed branch,
  \`git fetch origin BRANCH && git checkout FETCH_HEAD\`. \`(trap "" HUP; exec uv run
  leaf-dev preview EXAMPLE) > ~/preview 2>&1 < /dev/null &\` serves an example, or an
  \`.html\` file with \`--source\`, past the end of the SSH command. Open the address it
  prints on the phone.
- **Files**: \`scp -F .tmp/phone/ssh iphone:x.png .\`

The Mac is a stranger's machine. Put only examples and pages made for the trial on it,
never a page of the user's, a transcript or an address that lets someone into one.`;

const sshConfig = (host: string): string =>
  `Host iphone
  HostName ${host}
  User runner
  IdentityFile ${DOOR}/key
  IdentitiesOnly yes
  IdentityAgent none
  UserKnownHostsFile ${DOOR}/known_hosts
  GlobalKnownHostsFile /dev/null
  StrictHostKeyChecking yes
  ServerAliveInterval 15
  ProxyCommand cloudflared access tcp --hostname %h
`;

const run = (command: string, ...args: ReadonlyArray<string>): string =>
  execFileSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
const attempt = (command: string, ...args: ReadonlyArray<string>) =>
  spawnSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

export default Command.make(
  "phone",
  {
    ios: Argument.Literals("ios", ["27.2", "27.3"]).pipe(Argument.withDefault("27.3")),
  },
  Effect.fn(function* ({ ios }) {
    if (!Bun.which("cloudflared"))
      return yield* new CliError.UserError({
        cause: undefined,
        userMessage: "needs cloudflared: brew install cloudflared",
      });
    rmSync(DOOR, { recursive: true, force: true });
    mkdirSync(DOOR, { recursive: true });
    run("ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "", "-f", `${DOOR}/key`);
    const { workflow_run_id: id, html_url: url } = JSON.parse(
      run(
        "gh",
        "api",
        `repos/${REPO}/actions/workflows/phone.yaml/dispatches`,
        "--raw-field=ref=main",
        `--raw-field=inputs[key]=${readFileSync(`${DOOR}/key.pub`, "utf8").trim()}`,
        `--raw-field=inputs[ios]=${ios}`,
        "--field=return_run_details=true",
      ),
    );
    yield* Console.log(`starting: ${url}\nto end it: gh run cancel ${id} -R ${REPO}`);
    const about = [String(id), "-R", REPO];
    // A Mac can be an hour coming, and every session here shares one hourly allowance of
    // GitHub requests. So ask once a minute, and go on waiting where GitHub gives no answer.
    while (attempt("ssh", "-F", SSH, "iphone", "true").status !== 0) {
      yield* Effect.sleep("1 minute");
      const { stdout } = attempt(
        "gh",
        "run",
        "view",
        ...about,
        "--json=status",
        "--jq=.status",
      );
      if (stdout.trim() === "completed")
        return yield* new CliError.UserError({
          cause: undefined,
          userMessage: `the run ended first: ${url}`,
        });
      if (
        attempt("gh", "run", "download", ...about, "-n", "door", "-D", DOOR).status ===
        0
      )
        writeFileSync(
          SSH,
          sshConfig(readFileSync(`${DOOR}/known_hosts`, "utf8").split(/\s/)[0]!),
        );
    }
    yield* Console.log(`ready: ssh -F ${SSH} iphone 'agent-device help workflow'`);
  }),
).pipe(Command.withDescription(HELP));
