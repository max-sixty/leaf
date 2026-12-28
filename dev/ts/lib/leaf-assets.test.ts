/** Asset publication keeps authored consumers on the selected immutable bytes. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { BunServices } from "@effect/platform-bun";
import { Cause, Effect, Exit, Fiber, Layer } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileLock } from "../../../server/platform/file-lock.ts";
import {
  ASSETS_LOCK,
  cloneAssets,
  pinnedAssets,
  publishAssets,
  rawPrefix,
  stageAssets,
} from "./leaf-assets.ts";
import { runChecked } from "./process.ts";

const TestLayer = Layer.merge(BunServices.layer, FileLock.layer);
const encoder = new TextEncoder();
const tempDirs: Array<string> = [];

const makeTempDir = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "leaf-assets-test-"));
  tempDirs.push(dir);
  return dir;
};

/** Have git read `remote` for `repository` on GitHub, under any other `settings`. */
const setGitRedirect = (
  remote: string,
  repository: string,
  settings: Readonly<Record<string, string>> = {},
) => {
  const entries = Object.entries({
    ...settings,
    [`url.${pathToFileURL(remote).href}.insteadOf`]: `https://github.com/${repository}.git`,
  });
  vi.stubEnv("GIT_CONFIG_COUNT", String(entries.length));
  for (const [index, [key, value]] of entries.entries()) {
    vi.stubEnv(`GIT_CONFIG_KEY_${index}`, key);
    vi.stubEnv(`GIT_CONFIG_VALUE_${index}`, value);
  }
};

afterEach(() => {
  vi.unstubAllEnvs();
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const git = (args: ReadonlyArray<string>, cwd: string) =>
  runChecked("git", args, { cwd }).pipe(Effect.map((s) => s.trim()));

const setPublisherIdentity = (clone: string) =>
  Effect.gen(function* () {
    yield* git(["config", "user.name", "Leaf test"], clone);
    yield* git(["config", "user.email", "leaf@example.test"], clone);
  });

const readPublishedTree = (remote: string, revision: string) =>
  Effect.gen(function* () {
    const listed = yield* git(["ls-tree", "-r", "--name-only", revision], remote);
    const out: Record<string, string> = {};
    for (const file of listed.split(/\s+/).filter(Boolean)) {
      out[file] = yield* git(["show", `${revision}:${file}`], remote);
    }
    return out;
  });

describe("leaf-assets download", () => {
  it("shares one complete download of each pin between checkouts", async () => {
    const dir = makeTempDir();
    const repository = "fixture/assets";
    const cache = path.join(dir, "cache", "leaf-dev", "leaf-assets");
    vi.stubEnv("XDG_CACHE_HOME", path.join(dir, "cache"));
    const checkout = (name: string, revision: string): string => {
      const root = path.join(dir, name);
      fs.mkdirSync(path.join(root, ".config"), { recursive: true });
      fs.writeFileSync(
        path.join(root, ASSETS_LOCK),
        JSON.stringify({ repository, revision }),
      );
      return root;
    };

    await Effect.runPromise(
      Effect.gen(function* () {
        const remote = path.join(dir, "remote");
        yield* git(["init", "--initial-branch=main", remote], dir);
        yield* setPublisherIdentity(remote);
        const image = path.join(remote, "example.png");
        const pinnedImage = Buffer.from("pinned image\0\xff", "latin1");
        const caption = '{"caption":"pinned"}\n';
        fs.writeFileSync(image, pinnedImage);
        fs.writeFileSync(path.join(remote, "caption.json"), caption);
        fs.writeFileSync(
          path.join(remote, ".gitattributes"),
          "*.png filter=unavailable\n",
        );
        yield* git(["add", "-A"], remote);
        yield* git(["commit", "-m", "Pinned image"], remote);
        const pin = yield* git(["rev-parse", "HEAD"], remote);
        fs.writeFileSync(image, "later image");
        yield* git(["commit", "-am", "Move the head"], remote);
        const head = yield* git(["rev-parse", "HEAD"], remote);

        // A person's own git settings change no byte of the assets.
        const attributes = path.join(dir, "global-attributes");
        fs.writeFileSync(attributes, "*.png filter=unavailable\n");
        setGitRedirect(remote, repository, {
          "core.attributesFile": attributes,
          "core.autocrlf": "true",
          "filter.unavailable.required": "true",
          "filter.unavailable.smudge": "missing-asset-filter",
        });

        const source = checkout("source", pin);
        const sibling = checkout("sibling", pin);

        // Interrupt a download once it has unpacked one file and holds the rest.
        const bin = path.join(dir, "bin");
        const unpacking = path.join(dir, "unpacking");
        fs.mkdirSync(bin);
        fs.writeFileSync(
          path.join(bin, "tar"),
          `#!/bin/sh\necho partial >"$4/example.png"\n: >"${unpacking}"\nexec sleep 600\n`,
          { mode: 0o755 },
        );
        const ownPath = Bun.env["PATH"];
        vi.stubEnv("PATH", `${bin}${path.delimiter}${ownPath}`);
        const interrupted = yield* Effect.forkChild(pinnedAssets(source));
        while (!fs.existsSync(unpacking)) {
          const ended = interrupted.pollUnsafe();
          if (ended !== undefined) return expect(ended).toBe("still downloading");
          yield* Effect.sleep("20 millis");
        }
        yield* Fiber.interrupt(interrupted);
        vi.stubEnv("PATH", ownPath);
        expect(fs.readdirSync(cache)).toEqual([`${pin}.lock`]);

        const trace = path.join(dir, "git-trace");
        vi.stubEnv("GIT_TRACE", trace);
        const [first, second] = yield* Effect.all(
          [pinnedAssets(source), pinnedAssets(sibling)],
          { concurrency: "unbounded" },
        );
        expect([first, second]).toEqual([path.join(cache, pin), path.join(cache, pin)]);
        const fetches = fs
          .readFileSync(trace, "utf8")
          .split("\n")
          .filter((line) => line.includes("built-in: git fetch "));
        expect(fetches).toHaveLength(1);
        expect(fetches[0]).toContain(pin);
        expect(fs.readdirSync(first).sort()).toEqual([
          ".gitattributes",
          "caption.json",
          "example.png",
        ]);
        expect(fs.readFileSync(path.join(first, "example.png"))).toEqual(pinnedImage);
        expect(fs.readFileSync(path.join(first, "caption.json"), "utf8")).toBe(caption);

        const ahead = yield* pinnedAssets(checkout("ahead", head));
        expect(fs.readFileSync(path.join(ahead, "example.png"), "utf8")).toBe(
          "later image",
        );
        expect(fs.readFileSync(path.join(first, "example.png"))).toEqual(pinnedImage);

        const missing = "0".repeat(40);
        const refused = yield* Effect.flip(pinnedAssets(checkout("missing", missing)));
        expect(refused.message).toMatch(new RegExp(`could not fetch .* at ${missing}`));
        expect(fs.existsSync(path.join(cache, missing))).toBe(false);
      }).pipe(Effect.provide(TestLayer)),
    );
  });
});

describe("leaf-assets publication", () => {
  it("keeps what others published since its pin and retries rejected pushes", async () => {
    const dir = makeTempDir();
    const repository = "max-sixty/leaf-assets";
    await Effect.runPromise(
      Effect.gen(function* () {
        const remote = path.join(dir, "remote.git");
        yield* git(["init", "--bare", "--initial-branch=main", remote], dir);
        const seed = path.join(dir, "seed");
        yield* git(["clone", remote, seed], dir);
        fs.mkdirSync(path.join(seed, "examples"), { recursive: true });
        fs.writeFileSync(
          path.join(seed, "examples", "example-decision.jpg"),
          "decision preview",
        );
        fs.mkdirSync(path.join(seed, "threads"), { recursive: true });
        for (const name of ["kept", "shared", "edited", "dropped"]) {
          fs.writeFileSync(path.join(seed, "threads", `${name}.png`), "the pin's");
        }
        yield* setPublisherIdentity(seed);
        yield* git(["add", "-A"], seed);
        yield* git(["commit", "-m", "Initial assets"], seed);
        yield* git(["push"], seed);
        const pin = yield* git(["rev-parse", "HEAD"], seed);

        setGitRedirect(remote, repository);

        const staged = (
          name: string,
          directory: string,
          files: Readonly<Record<string, string>>,
        ) =>
          Effect.gen(function* () {
            const source = path.join(dir, name);
            fs.mkdirSync(path.join(source, ".config"), { recursive: true });
            fs.writeFileSync(path.join(source, "README.md"), "No images.\n");
            fs.writeFileSync(
              path.join(source, ASSETS_LOCK),
              JSON.stringify({ repository, revision: pin }),
            );
            const staging = path.join(dir, `staging-${name}`);
            fs.mkdirSync(staging, { recursive: true });
            const encoded = Object.fromEntries(
              Object.entries(files).map(([k, v]) => [k, encoder.encode(v)]),
            );
            const checkout = yield* stageAssets(
              { [directory]: encoded },
              staging,
              source,
            );
            yield* setPublisherIdentity(checkout);
            return { checkout, source };
          });

        const first = yield* staged("first", "threads", {
          "kept.png": "the pin's",
          "added.png": "first's",
          "shared.png": "first's",
          "dropped.png": "first's",
        });
        yield* publishAssets(
          first.checkout,
          "Publish the first branch's threads",
          first.source,
        );

        const second = yield* staged("second", "threads", {
          "kept.png": "the pin's",
          "own.png": "second's",
          "shared.png": "second's",
          "edited.png": "second's",
        });
        const revision = yield* publishAssets(
          second.checkout,
          "Publish the second branch's threads",
          second.source,
        );
        expect(yield* git(["rev-parse", "HEAD"], remote)).toBe(revision);
        expect(yield* readPublishedTree(remote, revision)).toEqual({
          "examples/example-decision.jpg": "decision preview",
          "threads/kept.png": "the pin's",
          "threads/added.png": "first's",
          "threads/own.png": "second's",
          "threads/shared.png": "second's",
          "threads/edited.png": "second's",
        });

        const third = yield* staged("third", "media", { "third.png": "third's" });
        const rejection = path.join(remote, "hooks", "pre-receive");
        fs.writeFileSync(rejection, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
        const failed = yield* Effect.exit(
          publishAssets(
            third.checkout,
            "Publish the third branch's media",
            third.source,
          ),
        );
        expect(Exit.isFailure(failed)).toBe(true);
        if (Exit.isFailure(failed)) {
          expect(String(Cause.squash(failed.cause))).toContain(
            "pre-receive hook declined",
          );
        }
        fs.unlinkSync(rejection);

        yield* git(["pull", "-q"], seed);
        fs.writeFileSync(path.join(seed, "late.png"), "late");
        yield* git(["add", "-A"], seed);
        yield* git(["commit", "-m", "Publish meanwhile"], seed);
        yield* git(["push"], seed);

        const retried = yield* publishAssets(
          third.checkout,
          "Publish the third branch's media",
          third.source,
        );
        expect(yield* git(["rev-parse", "HEAD"], remote)).toBe(retried);
        expect(yield* readPublishedTree(remote, retried)).toEqual({
          ...(yield* readPublishedTree(remote, revision)),
          "late.png": "late",
          "media/third.png": "third's",
        });
        expect(
          JSON.parse(fs.readFileSync(path.join(third.source, ASSETS_LOCK), "utf8")),
        ).toEqual({ repository, revision: retried });
      }).pipe(Effect.provide(TestLayer)),
    );
  });

  it("adopts independent publications on clone/publish and keeps pin intact on rejection", async () => {
    const dir = makeTempDir();
    const repository = "max-sixty/leaf-assets";
    await Effect.runPromise(
      Effect.gen(function* () {
        const remote = path.join(dir, "remote.git");
        yield* git(["init", "--bare", "--initial-branch=main", remote], dir);
        const seed = path.join(dir, "seed");
        yield* git(["clone", remote, seed], dir);
        yield* setPublisherIdentity(seed);
        fs.mkdirSync(path.join(seed, "examples", "media"), { recursive: true });
        fs.mkdirSync(path.join(seed, "demo"), { recursive: true });
        fs.writeFileSync(
          path.join(seed, "examples", "example-decision.jpg"),
          "old decision preview",
        );
        fs.writeFileSync(
          path.join(seed, "examples", "example-retained.jpg"),
          "old decision preview",
        );
        fs.writeFileSync(path.join(seed, "demo", "session-card.png"), "old demo card");
        fs.writeFileSync(
          path.join(seed, "examples", "media", "retained.png"),
          "authored example media",
        );
        yield* git(["add", "-A"], seed);
        yield* git(["commit", "-m", "Initial assets"], seed);
        yield* git(["push"], seed);
        const oldRevision = yield* git(["rev-parse", "HEAD"], seed);

        const source = path.join(dir, "source");
        fs.mkdirSync(path.join(source, ".config"), { recursive: true });
        const lockFile = path.join(source, ASSETS_LOCK);
        fs.writeFileSync(
          lockFile,
          JSON.stringify({ repository, revision: oldRevision }),
        );
        const prefix = rawPrefix(repository);
        const readme = path.join(source, "README.md");
        fs.writeFileSync(
          readme,
          `![Demo](${prefix}${oldRevision}/demo/session-card.png)\n`,
        );

        setGitRedirect(remote, repository);

        fs.writeFileSync(
          path.join(seed, "examples", "example-decision.jpg"),
          "another publisher's changed decision preview",
        );
        fs.writeFileSync(
          path.join(seed, "examples", "example-unused.jpg"),
          "not in the catalog",
        );
        yield* git(["add", "-A"], seed);
        yield* git(["commit", "-m", "Refresh the preview independently"], seed);
        yield* git(["push"], seed);

        const staging = path.join(dir, "staging");
        fs.mkdirSync(staging, { recursive: true });
        const checkout = yield* cloneAssets(staging, source);
        yield* setPublisherIdentity(checkout);
        fs.writeFileSync(
          path.join(checkout, "demo", "session-card.png"),
          "reviewed new demo card",
        );

        const revision = yield* publishAssets(
          checkout,
          "Publish the reviewed demo",
          source,
        );
        expect(
          yield* git(["show", `${revision}:examples/example-decision.jpg`], remote),
        ).toBe("another publisher's changed decision preview");
        expect(JSON.parse(fs.readFileSync(lockFile, "utf8"))).toEqual({
          repository,
          revision,
        });
        expect(fs.readFileSync(readme, "utf8")).toBe(
          `![Demo](${prefix}${revision}/demo/session-card.png)\n`,
        );
        expect(yield* git(["rev-parse", "HEAD"], remote)).toBe(revision);
        expect(yield* publishAssets(checkout, "Already published", source)).toBe(
          revision,
        );

        const draftDir = path.join(dir, "draft");
        fs.mkdirSync(draftDir, { recursive: true });
        const ordinaryLock = fs.readFileSync(lockFile, "utf8");
        const ordinaryReadme = fs.readFileSync(readme, "utf8");
        const draft = yield* stageAssets(
          {
            examples: {
              "example-decision.jpg": encoder.encode("next decision preview"),
              "example-retained.jpg": encoder.encode("old decision preview"),
            },
          },
          draftDir,
          source,
        );
        expect(
          fs.readFileSync(
            path.join(draft, "examples", "media", "retained.png"),
            "utf8",
          ),
        ).toBe("authored example media");
        expect(fs.readFileSync(lockFile, "utf8")).toBe(ordinaryLock);
        expect(fs.readFileSync(readme, "utf8")).toBe(ordinaryReadme);

        const rejection = path.join(remote, "hooks", "pre-receive");
        fs.writeFileSync(rejection, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
        yield* setPublisherIdentity(draft);
        for (const msg of ["A rejected draft", "Retry the rejected draft"]) {
          const exit = yield* Effect.exit(publishAssets(draft, msg, source));
          expect(Exit.isFailure(exit)).toBe(true);
          if (Exit.isFailure(exit)) {
            expect(String(Cause.squash(exit.cause))).toContain(
              "pre-receive hook declined",
            );
          }
        }
        expect(yield* git(["status", "--porcelain"], draft)).toBe("");
        expect(yield* git(["rev-parse", "HEAD"], draft)).not.toBe(revision);
        expect(fs.readFileSync(lockFile, "utf8")).toBe(ordinaryLock);
        expect(fs.readFileSync(readme, "utf8")).toBe(ordinaryReadme);
        expect(yield* git(["rev-parse", "HEAD"], remote)).toBe(revision);
      }).pipe(Effect.provide(TestLayer)),
    );
  });
});
