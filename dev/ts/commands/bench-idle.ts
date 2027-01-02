/**
 * What Fleet costs a phone while nobody touches it (`leaf-dev bench-idle`).
 *
 *     dev/leaf-dev bench-idle [--base [REF]] [--rounds N]
 *
 * Opens Fleet in a phone-sized WebKit, the engine of every browser on an iPhone, and goes
 * through `PAGES` pages, so that Fleet keeps them all loaded, with an agent at work on
 * `WORKING` of them, the one in view included. Then it reads the processor time and energy
 * of all the browser's processes while the page stands:
 *
 * - `standing`: the agents are at work and say nothing new.
 * - `stepping`: every `STEP_MS` one of them starts another step, as 30 sessions do on a busy
 *   day, which changes its page and Fleet's list.
 * - `nothing moving`: `standing` with every animation switched off, the least the page could
 *   cost. What `standing` costs over it is motion.
 *
 * `another page` is what resting the pages out of sight could cost the user: the time Fleet
 * takes to show another of the pages it has loaded.
 *
 * Load on the host only adds to a reading, so each is the lowest of its rounds, whose order
 * alternates between the two versions. The energy is that of the Mac's own cores, and leaves
 * out the screen and the graphics processor, so read it as a ratio, not as a phone's draw.
 * macOS only, since the energy is the macOS kernel's count.
 */
import fs from "node:fs";
import path from "node:path";
import { median } from "d3";
import { Console, Effect, FileSystem, Option } from "effect";
import { Command, Flag } from "effect/cli";
import type * as Playwright from "playwright-core";
import {
  armCommit,
  armEntries,
  armLeafRunner,
  type ArmName,
  chooseArms,
  describeArms,
  optionalBaseFlag,
  spawnTempServer,
} from "../lib/arms.ts";
import { launchEngine, openTab, waitUntilReady, WINDOWS } from "../lib/browser.ts";
import { asUserError, evidenceDirectory, tryAsync, userError } from "../lib/cli.ts";
import { accountableProcess, processUsage } from "../lib/process-usage.ts";
import { runChecked } from "../lib/process.ts";
import { REPO_ROOT } from "../lib/repo.ts";

const PAGES = 12;
const WORKING = 6;
const STEP_MS = 2000;
const WINDOW_MS = 5000;
const SETTLE_MS = 2000;
// A page's own time to load before Fleet goes on to the next.
const LOAD_MS = 400;

const READINGS = ["standing", "stepping", "nothing moving"] as const;
type Reading = (typeof READINGS)[number];
interface Cost {
  /** Share of one core, in percent. */
  readonly core: number;
  readonly milliwatts: number;
}
interface Round extends Readonly<Record<Reading, Cost>> {
  readonly switchMs: number;
}

/** The processes of each WebKit that Playwright launched in this session. macOS starts all
 *  but the first for it, so they are told by their program and by whom they answer to, and
 *  not by their parent. */
const webkitProcesses = Effect.map(runChecked("ps", ["-axo", "pid=,comm="]), (listed) =>
  listed.split("\n").flatMap((line) => {
    const [, pid, program] =
      /^\s*(\d+)\s+(.*ms-playwright\/webkit-.*)$/.exec(line) ?? [];
    return pid &&
      program &&
      accountableProcess(Number(pid)) === accountableProcess(process.pid)
      ? [{ pid: Number(pid), name: path.basename(program) }]
      : [];
  }),
);

/** Write, serve and hold one page for each of `PAGES` sessions, and Fleet over them. */
const serveFleet = Effect.fn("benchIdle.serveFleet")(function* (
  arm: string,
  scratch: string,
) {
  const state = path.join(scratch, "state");
  const own = {
    XDG_CONFIG_HOME: path.join(scratch, "config"),
    CLAUDE_PID: String(process.pid),
  };
  const session = (i: number) => ({ ...own, CLAUDE_CODE_SESSION_ID: `bench-${i}` });
  const write = (name: string, html: string) => {
    const dir = path.join(scratch, "pages", name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "index.html"), html);
    return dir;
  };
  const page = (title: string, body: string, root = "") =>
    `<!doctype html><html lang="en"${root}><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;

  const fleet = write(
    "fleet",
    page(
      "Fleet",
      '<main class="layout-workspace"><lf-fleet id="fleet"><lf-icon id="icon"></lf-icon></lf-fleet></main>',
      ' class="fleet-page"',
    ),
  );
  yield* armLeafRunner(arm, state, { env: own })([
    ..."page init --package ui --package fleet".split(" "),
    fleet,
  ]);

  const hook = (i: number, event: Readonly<Record<string, unknown>>) =>
    armLeafRunner(arm, state, { env: session(i) })(
      ["hook", "--harness", "claude-code"],
      JSON.stringify({ session_id: `bench-${i}`, ...event }),
    );
  const text = "Each backup keeps a copy for 35 days, and the oldest goes first. ";
  const sections = Array.from(
    { length: 30 },
    (_, n) => `<h2>Section ${n + 1}</h2><p>${text.repeat(6)}</p>`,
  ).join("");
  yield* Effect.forEach(
    Array.from({ length: PAGES }, (_, i) => i),
    Effect.fn(function* (i) {
      const title = `Page ${i + 1}`;
      const dir = write(
        `page-${i + 1}`,
        page(title, `<main class="layout-column"><h1>${title}</h1>${sections}</main>`),
      );
      const leaf = armLeafRunner(arm, state, { env: session(i) });
      yield* leaf(["page", "init", dir]);
      yield* leaf(["page", "claim", dir]);
      if (i < WORKING) {
        yield* hook(i, { hook_event_name: "UserPromptSubmit", prompt: "Go on" });
        yield* leaf([
          ...["task", "create", dir, "page", "--title", "Check the backups"],
          ...["--status", "running", "--text", "Checking the backups"],
        ]);
      }
      yield* spawnTempServer(arm, state, dir, {
        lifetime: "persistent",
        env: session(i),
      });
    }),
    { concurrency: 6, discard: true },
  );
  const url = yield* spawnTempServer(arm, state, fleet, {
    lifetime: "persistent",
    env: own,
  });
  let steps = 0;
  const step = Effect.suspend(() => {
    steps += 1;
    return hook(steps % WORKING, {
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_use_id: `step-${steps}`,
      tool_input: { command: "true", description: `Check backup ${steps}` },
    });
  });
  // Fleet's address names a page by the start of its key, which its listing is filed under.
  const listings = path.join(state, "leaf", "page-listings");
  const ids = yield* tryAsync(async () => {
    while (
      fs.readdirSync(listings).filter((name) => /^[0-9a-f]+\.json$/.test(name))
        .length <= PAGES
    )
      await Bun.sleep(50);
    return fs
      .readdirSync(listings)
      .flatMap((name) => {
        const { title } = JSON.parse(
          fs.readFileSync(path.join(listings, name), "utf8"),
        ) as { readonly title: string };
        const nth = /^Page (\d+)$/.exec(title)?.[1];
        return nth ? [{ nth: Number(nth), id: name.slice(0, 12) }] : [];
      })
      .sort((a, b) => b.nth - a.nth)
      .map(({ id }) => id);
  });
  return { url, ids, step };
});

/** Have Fleet show the page its address would name by `id`, as Back does, and give the
 *  time until the frame that draws it. */
const show = (tab: Playwright.Page, id: string) =>
  tab.evaluate(async (id) => {
    const shown = () => document.querySelector("iframe.lf-fleet-frame:not([inert])");
    const before = shown();
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    const start = performance.now();
    const address = new URL(location.href);
    address.searchParams.set("page", id);
    history.pushState(null, "", address);
    dispatchEvent(new PopStateEvent("popstate"));
    while (shown() === before || shown() === null) await frame();
    await frame();
    return performance.now() - start;
  }, id);

const measureRound = Effect.fn("benchIdle.measureRound")(function* (
  served: Effect.Success<ReturnType<typeof serveFleet>>,
) {
  const earlier = new Set((yield* webkitProcesses).map(({ pid }) => pid));
  const browser = yield* launchEngine("webkit");
  const tab = yield* openTab(browser, WINDOWS.phone, {
    scheme: "light",
    motion: "no-preference",
    scale: 3,
  });
  yield* tryAsync(async () => {
    await tab.goto(served.url);
    await waitUntilReady(tab);
    await tab.locator("iframe.lf-fleet-frame:not([inert])").waitFor();
    // The last, and so the page the readings show, is one with an agent at work.
    for (const id of served.ids) {
      await show(tab, id);
      await tab.waitForTimeout(LOAD_MS);
    }
  });

  const pids = (yield* webkitProcesses).filter(({ pid }) => !earlier.has(pid));
  if (pids.filter(({ name }) => name === "Playwright").length !== 1)
    return yield* userError(
      "this session started another WebKit beside this one, so their processes can't be told apart; run this again",
    );
  const used = () =>
    pids.reduce(
      (total, { pid }) => {
        const usage = processUsage(pid);
        return {
          cpuMs: total.cpuMs + (usage?.cpuMs ?? 0),
          energyMj: total.energyMj + (usage?.energyMj ?? 0),
        };
      },
      { cpuMs: 0, energyMj: 0 },
    );
  const cost = Effect.gen(function* () {
    yield* Effect.sleep(SETTLE_MS);
    const before = used();
    const start = performance.now();
    yield* Effect.sleep(WINDOW_MS);
    const after = used();
    const ms = performance.now() - start;
    return {
      core: (100 * (after.cpuMs - before.cpuMs)) / ms,
      milliwatts: (1000 * (after.energyMj - before.energyMj)) / ms,
    } satisfies Cost;
  });

  const switchMs = yield* tryAsync(async () => {
    const times: Array<number> = [];
    for (const id of served.ids) {
      times.push(await show(tab, id));
      await tab.waitForTimeout(150);
    }
    return median(times)!;
  });
  const standing = yield* cost;
  const stepping = yield* Effect.raceFirst(
    cost,
    served.step.pipe(Effect.andThen(Effect.sleep(STEP_MS)), Effect.forever),
  );
  yield* tryAsync(() =>
    Promise.all(
      tab.frames().map((frame) =>
        frame.addStyleTag({
          content: "*, *::before, *::after { animation: none !important; }",
        }),
      ),
    ),
  );
  return {
    standing,
    stepping,
    "nothing moving": yield* cost,
    switchMs,
  } satisfies Round;
});

const report = (rounds: Readonly<Partial<Record<ArmName, ReadonlyArray<Round>>>>) => {
  const arms = (["base", "head"] as const).filter((arm) => rounds[arm] !== undefined);
  const lowest = (arm: ArmName, read: (round: Round) => number) =>
    Math.min(...rounds[arm]!.map(read));
  const row = (name: string, cells: ReadonlyArray<string>) =>
    name.padEnd(16) + cells.map((cell) => cell.padStart(22)).join("");
  return [
    row("", arms),
    ...READINGS.map((reading) =>
      row(
        reading,
        arms.map(
          (arm) =>
            `${lowest(arm, (round) => round[reading].core).toFixed(1)}%  ` +
            `${lowest(arm, (round) => round[reading].milliwatts).toFixed(0)} mW`,
        ),
      ),
    ),
    row(
      "another page",
      arms.map((arm) => `${lowest(arm, (round) => round.switchMs).toFixed(0)} ms`),
    ),
  ];
};

export default Command.make(
  "bench-idle",
  {
    base: optionalBaseFlag,
    rounds: Flag.Int("rounds").pipe(
      Flag.withDefault(1),
      Flag.withDescription(
        "Measure each version this many times and report the lowest.",
      ),
    ),
  },
  Effect.fn(function* (args) {
    if (process.platform !== "darwin")
      return yield* userError(
        "the energy is the macOS kernel's count; run this on a Mac",
      );
    if (args.rounds < 1) return yield* userError("--rounds must be at least 1");
    const base = Option.getOrUndefined(args.base);
    if (base) yield* armCommit(base);
    const run = yield* evidenceDirectory(path.join(REPO_ROOT, ".tmp", "bench-idle"));
    const fileSystem = yield* FileSystem.FileSystem;
    yield* Effect.scoped(
      Effect.gen(function* () {
        const scratch = yield* fileSystem
          .makeTempDirectoryScoped({ prefix: "leaf-bench-idle-" })
          .pipe(Effect.mapError(asUserError));
        const arms = armEntries(yield* chooseArms(base, scratch));
        yield* Console.log(
          `${describeArms(Object.fromEntries(arms.map(([name, { commit }]) => [name, commit])))}: ` +
            `${PAGES} pages loaded, agents at work on ${WORKING}\n`,
        );
        const served = yield* Effect.forEach(
          arms,
          ([name, arm]) =>
            Effect.map(
              serveFleet(arm.directory, path.join(scratch, name)),
              (fleet) => [name, fleet] as const,
            ),
          { concurrency: "unbounded" },
        );
        const rounds: Partial<Record<ArmName, Array<Round>>> = {};
        for (let round = 0; round < args.rounds; round++)
          for (const [name, fleet] of round % 2 ? served.toReversed() : served)
            (rounds[name] ??= []).push(yield* Effect.scoped(measureRound(fleet)));
        fs.writeFileSync(
          path.join(run, "results.json"),
          JSON.stringify(rounds, null, 1),
        );
        for (const line of report(rounds)) yield* Console.log(line);
      }),
    );
  }),
).pipe(
  Command.withDescription(
    "Measure what Fleet costs a phone while nobody touches it.\n\n" +
      "Opens Fleet in a phone-sized WebKit with a dozen pages loaded and agents at work on half of them, and reads the browser's processor time and energy as the page stands, as the agents take steps, and with every animation off, and how long another page takes to show. About half a minute for each version and round. macOS only.",
  ),
);
