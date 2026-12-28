/**
 * Prepare development dependencies from either a background hook or `wt setup`.
 *
 * Worktrunk owns background execution and its logs; this command owns the setup
 * pipeline and its success. Each run asks every installer to bring its part up to date,
 * and one that finds nothing to do returns quickly, so no readiness record exists to
 * invalidate. The browsers come last, since most work needs none and a network may refuse
 * their hosts.
 *
 * It runs before `node_modules` exists, so `dev/leaf-dev` gives it the dependencies that
 * `server/vendor/` bundles, and this module and what it imports use no others.
 *
 * pnpm locks its store and `pinnedAssets` its cache. Setup takes a lock of its own for
 * each of the other things two setups can both write:
 *
 * - **The machine's Bun runtime.** Two setups installing Bun at once would race on the
 *   same binary, so `ensureBun` serializes updates behind `bun.lock`, as `dev/leaf-dev`
 *   does the first install, and returns at once without locking when `bin/leaf` accepts
 *   the host's Bun.
 * - **The machine's browsers and system packages.** Playwright and apt each keep a second
 *   run out, but Playwright's fails after waiting several minutes, which a download can
 *   outlast, and apt's fails at once. Behind this lock a setup waits until the one before
 *   it has finished with them.
 * - **One checkout's `node_modules`.** pnpm lets two installs write it at once. Behind
 *   this lock a setup waits for any install already writing this checkout's
 *   `node_modules`, so a foreground setup returns with a complete install whichever of
 *   the two went first. Other checkouts' installs run beside it.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Console, Effect, Layer } from "effect";
import { Command } from "effect/cli";
import { FileLock } from "../../../server/platform/file-lock.ts";
import { errorMessage } from "../../../server/platform/refusals.ts";
import { shellQuote } from "../../../server/platform/util.ts";
import { StateHome } from "../../../server/storage/state-home.ts";
import { asUserError, tryAsync, tryUser, userError } from "../lib/errors.ts";
import { pinnedAssets } from "../lib/leaf-assets.ts";
import { runChecked, runInherited, runProcess } from "../lib/process.ts";
import { REPO_ROOT } from "../lib/repo.ts";

const BROWSERS = ["chromium", "webkit", "firefox"] as const;
const PLAYWRIGHT = ["exec", "playwright"] as const;
const SYSTEM_PACKAGES = ["fonts-dejavu", "bubblewrap"] as const;
const IMAGE = "https://mcr.microsoft.com/v2/playwright";

/** Run `command` where the user sees it and its output, returning its exit status. */
const status = Effect.fn("setup.status")(function* (
  command: string,
  ...args: ReadonlyArray<string>
) {
  yield* Console.log(`$ ${[command, ...args].map(shellQuote).join(" ")}`);
  return yield* runInherited(command, args).pipe(
    Effect.as(0),
    Effect.catchTag("ExitStatusError", ({ exitCode }) => Effect.succeed(exitCode)),
  );
});

/** `status`, failing setup on any but 0. */
const run = Effect.fn("setup.run")(function* (
  command: string,
  ...args: ReadonlyArray<string>
) {
  const code = yield* status(command, ...args);
  if (code !== 0)
    return yield* userError(
      `${[command, ...args].map(shellQuote).join(" ")} exited with status ${code}`,
    );
});

/** Run `use` holding `lock`, saying so first where another setup makes it wait. */
const locked = <A, E, R>(lock: string, use: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fileLock = yield* FileLock;
    if (yield* fileLock.probeHeld(lock))
      yield* Console.log(`Waiting for the setup that holds ${lock}`);
    return yield* fileLock.withLock(lock, () => use);
  });

/** Install or update Bun when `bin/leaf` refuses the host's Bun. */
const ensureBun = Effect.fn("setup.ensureBun")(function* (stateHome: string) {
  const leaf = path.join(REPO_ROOT, "bin", "leaf");
  // `bin/leaf _bun` exits 127 when it finds no Bun new enough.
  const accepted = Effect.gen(function* () {
    const { exitCode, stderr } = yield* runProcess(leaf, ["_bun"]);
    if (exitCode === 0) return { ok: true } as const;
    const why = stderr.trim() || `bin/leaf _bun exited with status ${exitCode}`;
    return exitCode === 127 ? ({ ok: false, why } as const) : yield* userError(why);
  });
  if ((yield* accepted).ok) return;
  yield* locked(
    path.join(stateHome, "bun.lock"),
    Effect.gen(function* () {
      if ((yield* accepted).ok) return;
      yield* run("sh", "-c", "curl -fsSL https://bun.sh/install | bash");
      const now = yield* accepted;
      if (!now.ok) return yield* userError(now.why);
    }),
  );
});

const installSystemPackages = Effect.gen(function* () {
  // Installing Playwright's packages refreshes every apt package list first, which needs
  // sudo and the network, so setup installs them only where one is missing. The dry run
  // asks apt without either.
  const deps = [...PLAYWRIGHT, "install-deps"];
  if ((yield* status("pnpm", ...deps, "--dry-run", ...BROWSERS)) !== 0)
    yield* run("pnpm", ...deps, ...BROWSERS);
  // Playwright installs browser libraries, but not the complete DejaVu faces the suite's
  // fixed fontconfig requires, or the sandbox eval authors run in
  // (`dev/ts/lib/harnesses/sandbox.ts`, `linuxSandbox`). Skip `apt-get` when both are
  // already installed, so non-root Linux checkouts don't stall on `sudo`.
  const installed = yield* runProcess("dpkg-query", [
    "-W",
    "-f=${Status}\n",
    ...SYSTEM_PACKAGES,
  ]).pipe(Effect.orElseSucceed(() => ({ exitCode: 1, stdout: "", stderr: "" })));
  const statuses = installed.stdout.trim().split("\n");
  const allInstalled =
    installed.exitCode === 0 &&
    statuses.length === SYSTEM_PACKAGES.length &&
    statuses.every((line) => line === "install ok installed");
  if (!allInstalled) {
    const [command, ...args] = [
      ...(process.geteuid?.() === 0 ? [] : ["sudo"]),
      "apt-get",
      "install",
      "-y",
      ...SYSTEM_PACKAGES,
    ];
    yield* run(command!, ...args);
  }
});

const fetchImage = (what: string) =>
  tryAsync(async () => {
    const answer = await fetch(`${IMAGE}/${what}`, {
      headers: { Accept: "application/vnd.oci.image.manifest.v1+json" },
    });
    if (!answer.ok) throw new Error(`${answer.url} answered ${answer.status}`);
    return new Uint8Array(await answer.arrayBuffer());
  });

/**
 * Put the browsers of Playwright's own container image where Playwright looks for them. A
 * network that refuses Playwright's download host may allow Microsoft's container
 * registry.
 */
const installBrowsersFromImage = Effect.gen(function* () {
  const plan = yield* runChecked("pnpm", [
    ...PLAYWRIGHT,
    "install",
    "--dry-run",
    ...BROWSERS,
  ]);
  const location = /Install location: +(.+)/.exec(plan)?.[1];
  if (location === undefined)
    return yield* userError(`Playwright named no install location:\n${plan}`);
  const installed = path.dirname(location);
  // It prints `Version 1.66.0`.
  const version = (yield* runChecked("pnpm", [...PLAYWRIGHT, "--version"]))
    .trim()
    .split(/\s+/)
    .at(-1);
  const release = yield* tryUser(
    () =>
      /^VERSION_CODENAME=(.*)$/m.exec(fs.readFileSync("/etc/os-release", "utf8"))?.[1],
  );
  const machine = process.arch === "x64" ? "amd64" : process.arch;
  const tag = `v${version}-${release}-${machine}`;
  yield* Console.log(`Fetching the browsers from mcr.microsoft.com/playwright:${tag}`);
  const manifest = yield* fetchImage(`manifests/${tag}`);
  const { layers } = yield* tryUser(
    () =>
      JSON.parse(new TextDecoder().decode(manifest)) as {
        readonly layers: ReadonlyArray<{ readonly digest: string }>;
      },
  );
  yield* tryUser(() => fs.mkdirSync(installed, { recursive: true }));
  // The image's last layers hold one browser each.
  for (const { digest } of layers.slice(-BROWSERS.length)) {
    const blob = yield* fetchImage(`blobs/${digest}`);
    if (`sha256:${createHash("sha256").update(blob).digest("hex")}` !== digest)
      return yield* userError(`${digest} arrived with another checksum`);
    // A browser's completion marker unpacks before its files, so each moves into place
    // whole.
    yield* Effect.acquireUseRelease(
      tryUser(() => fs.mkdtempSync(path.join(installed, "image-"))),
      (raw) =>
        Effect.gen(function* () {
          const archive = path.join(raw, "layer.tar.gz");
          yield* tryUser(() => fs.writeFileSync(archive, blob));
          yield* runChecked("tar", ["-xzf", archive, "--no-same-owner", "-C", raw]);
          yield* tryUser(() => {
            const browsers = path.join(raw, "ms-playwright");
            for (const name of fs.globSync("*-*", { cwd: browsers })) {
              const target = path.join(installed, name);
              if (!fs.existsSync(target))
                fs.renameSync(path.join(browsers, name), target);
            }
          });
        }),
      (raw) => Effect.sync(() => fs.rmSync(raw, { recursive: true, force: true })),
    );
  }
});

/** Install the browsers Playwright drives, and return those it couldn't. */
const installBrowsers = Effect.gen(function* () {
  // Playwright stops at the first browser it can't install, so each takes a run of its
  // own.
  //
  // Unless told `--no-remove`, Playwright first reads every checkout's Playwright on the
  // machine to remove the browsers none of them uses, and every setup behind this one
  // would wait for that too. A plain `playwright install` reclaims that space.
  //
  // Where CI is set, Playwright reinstalls Chrome on every run, on Linux through apt.
  // Otherwise it installs Chrome only where the host has none.
  const install = ["CI=", "pnpm", ...PLAYWRIGHT, "install", "--no-remove"];
  const missing = Effect.filter([...BROWSERS, "chrome"], (browser) =>
    status("env", ...install, browser).pipe(Effect.map((code) => code !== 0)),
  );

  const refused = yield* missing;
  if (process.platform !== "linux" || !BROWSERS.some((b) => refused.includes(b)))
    return refused;
  return yield* installBrowsersFromImage.pipe(
    Effect.andThen(missing),
    Effect.catch((error) =>
      Console.log(
        `Playwright's container image didn't serve: ${errorMessage(error)}`,
      ).pipe(Effect.as(refused)),
    ),
  );
});

const setup = Effect.gen(function* () {
  const stateHome = (yield* StateHome).root;
  const checkoutState = path.join(REPO_ROOT, ".tmp");
  yield* tryUser(() => fs.mkdirSync(checkoutState, { recursive: true }));
  yield* locked(
    path.join(checkoutState, "node_modules.lock"),
    run("pnpm", "install", "--frozen-lockfile"),
  );
  yield* ensureBun(stateHome);
  yield* Console.log(`✓ ${yield* pinnedAssets()}`);
  const missing = yield* locked(
    path.join(stateHome, "browsers.lock"),
    process.platform === "linux"
      ? Effect.andThen(installSystemPackages, installBrowsers)
      : installBrowsers,
  );
  if (missing.length > 0)
    return yield* userError(
      `Playwright could not install ${missing.join(", ")}. Its output above names the ` +
        "host each download failed from. The rest of setup finished.",
    );
}).pipe(
  Effect.provide(Layer.merge(FileLock.layer, StateHome.layer)),
  Effect.mapError(asUserError),
);

export default Command.make("setup", {}, () => setup).pipe(
  Command.withDescription(
    "Install this checkout's assets, browsers and Node dependencies.\n\n" +
      "Worktrunk's post-start hook runs this in the background. Invoke `wt setup` " +
      "before testing to wait for any install under way and verify the checkout.",
  ),
);
