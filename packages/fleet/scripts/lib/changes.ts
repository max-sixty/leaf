/**
 * Where each session works, and what Git says its worktrees and branches have changed,
 * for `sessions.ts watch` and `end-asked.ts`.
 *
 * A place is a worktree's root, or a repository's Git directory with the name of a branch
 * on `origin`. Its reading is an entry of a session's `changes` in the `fleet-sessions`
 * contract. A place that Git can't read, such as a deleted worktree, a branch not fetched
 * or a repository with no `origin/HEAD`, has none.
 *
 * It never fetches. Each pass reads the `origin` refs of each repository once, and a place
 * again only where its session has acted or the refs it is read against have moved.
 */
import {
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  type PathLike,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import type { DataFleetSessions } from "../../registry.js";
import { canonical, isDirectory } from "./command.ts";
import { leaf } from "./harnesses.ts";

export type Place = Readonly<{ directory: string; branch: string | null }>;
export type Change = DataFleetSessions["sessions"][number]["changes"][number];

export const placeKey = ({ directory, branch }: Place): string =>
  `${directory}\0${branch ?? ""}`;

/** What a session's agent named with `leaf session set`, as `leaf session list` prints
 *  it. */
export type Named = Readonly<{
  session: string;
  worktrees: readonly string[];
  branches: readonly Readonly<{ repository: string; branch: string }>[];
}>;

/** What each session's agent named, by the session's id. */
export const namedPlaces = (): ReadonlyMap<string, Named> => {
  const listed: readonly Named[] = JSON.parse(leaf(["session", "list"])).sessions;
  return new Map(listed.map((entry) => [entry.session, entry]));
};

/** Where to read what a session working in `cwd` has changed, given what its agent
 *  named. */
export function placesOf(
  cwd: string | null,
  named: Named | undefined,
): readonly Place[] {
  if (named)
    return [
      ...named.worktrees.map((directory) => ({ directory, branch: null })),
      ...named.branches.map(({ repository, branch }) => ({
        directory: repository,
        branch,
      })),
    ];
  // A directory that has gone isn't in the repository around it.
  if (!cwd || !isDirectory(cwd)) return [];
  for (let at = canonical(cwd); ; at = dirname(at)) {
    if (existsSync(join(at, ".git"))) return [{ directory: at, branch: null }];
    if (at === dirname(at)) return [];
  }
}

/** Whether files that ending a session could lose stand where Git can't read them: in a
 *  worktree of its `places`, or in a `cwd` outside every repository. */
export const unreadable = (
  cwd: string | null,
  places: readonly Place[],
  found: ReadonlyMap<string, Change>,
  named: Named | undefined,
): boolean =>
  places.some(
    (place) =>
      !place.branch && isDirectory(place.directory) && !found.has(placeKey(place)),
  ) ||
  (!named && places.length === 0 && cwd !== null && isDirectory(cwd));

/** A Git command that failed, or Git missing, where `status` is undefined. */
class GitError extends Error {
  readonly status: number | null | undefined;
  constructor(status?: number | null) {
    super("git failed");
    this.status = status;
  }
}

function gitBytes(directory: string, args: readonly string[]): Buffer {
  let ran;
  try {
    // Reading a worktree writes nothing there and starts no daemon.
    ran = Bun.spawnSync(
      [
        ...["git", "--no-optional-locks", "-c", "core.fsmonitor=false"],
        ...["-C", directory, ...args],
      ],
      { stdin: "ignore", stderr: "ignore", env: process.env },
    );
  } catch {
    throw new GitError();
  }
  if (ran.exitCode !== 0) throw new GitError(ran.exitCode);
  return ran.stdout;
}

const git = (directory: string, ...args: readonly string[]): string =>
  gitBytes(directory, args).toString();

const gitLines = (directory: string, ...args: readonly string[]): string[] =>
  git(directory, ...args)
    .split("\n")
    .slice(0, -1);

/** The lines Git would count as added were the untracked file at `path` committed. */
function linesIn(path: PathLike): number {
  try {
    if (lstatSync(path).isSymbolicLink()) return 1;
    const file = openSync(path, "r");
    try {
      const head = Buffer.alloc(8000);
      if (head.subarray(0, readSync(file, head)).includes(0)) return 0;
    } finally {
      closeSync(file);
    }
    const bytes = readFileSync(path);
    let lines = bytes.length && bytes.at(-1) !== 10 ? 1 : 0;
    for (let at = bytes.indexOf(10); at >= 0; at = bytes.indexOf(10, at + 1)) lines++;
    return lines;
  } catch {
    return 0;
  }
}

/** Whether merging `head` into `base` would change nothing. */
function landsNothing(directory: string, base: string, head: string): boolean {
  let merged: string;
  try {
    merged = git(directory, "merge-tree", "--write-tree", base, head);
  } catch (error) {
    // A conflict.
    if (error instanceof GitError && error.status === 1) return false;
    throw error;
  }
  return merged === git(directory, "rev-parse", `${base}^{tree}`);
}

/** Whether `head` has landed on `trunk` since it left at `base`: merging it changes
 *  nothing, either now or at a commit there that changes every file it does, as its
 *  squash merge does. Once later work has changed the same lines, merging it now would
 *  conflict. */
function hasLanded(
  directory: string,
  base: string,
  trunk: string,
  head: string,
): boolean {
  if (landsNothing(directory, trunk, head)) return true;
  const names = ["--no-ext-diff", "--no-renames", "--name-only"];
  const files = gitLines(directory, "diff", ...names, base, head);
  return git(
    directory,
    ...["log", "--first-parent", ...names, "--format=%x00%H", `${base}..${trunk}`],
  )
    .split("\0")
    .slice(1)
    .some((entry) => {
      const [commit, ...changed] = entry.split("\n") as [string, ...string[]];
      const among = new Set(changed);
      return (
        files.every((file) => among.has(file)) && landsNothing(directory, commit, head)
      );
    });
}

/** The lines `head`, and the files of the worktree at `path` where there is one, add and
 *  remove since `head` left `trunk`, and how far they have got. */
function measured(
  path: string | null,
  directory: string,
  trunk: string,
  head: string,
): Pick<Change, "added" | "removed" | "state"> {
  const base = git(directory, "merge-base", trunk, head).trim();
  let added = 0;
  let removed = 0;
  // Without a second commit, Git compares the worktree's files.
  for (const line of gitLines(
    path ?? directory,
    ...["diff", "--no-ext-diff", "--no-textconv", "--numstat", base],
    ...(path ? [] : [head]),
  )) {
    const [plus, minus] = line.split("\t");
    // Git gives a binary file no counts.
    if (plus === "-") continue;
    added += Number(plus);
    removed += Number(minus);
  }
  let uncommitted = false;
  if (path) {
    // Latin-1 keeps each byte of a name that isn't UTF-8.
    const entries = gitBytes(path, [
      ...["status", "--porcelain", "-z", "--no-renames", "--untracked-files=all"],
    ]).toString("latin1");
    for (const entry of entries.split("\0")) {
      // An entry ending in a slash is another repository inside this one, such as a
      // worktree.
      if (!entry || entry.endsWith("/")) continue;
      uncommitted = true;
      if (entry.startsWith("?? "))
        added += linesIn(
          Buffer.concat([
            Buffer.from(`${path}/`),
            Buffer.from(entry.slice(3), "latin1"),
          ]),
        );
    }
  }
  const state = uncommitted
    ? "uncommitted"
    : head === base
      ? "unchanged"
      : hasLanded(directory, base, trunk, head)
        ? "landed"
        : git(directory, "rev-list", "-n1", head, "--not", "--remotes=origin")
          ? "unpushed"
          : "pushed";
  return { added, removed, state };
}

/** The commits of the default branch and of a place's own branch on `origin`. */
type Refs = readonly [trunk: string | undefined, branch: string | undefined];
type Reading = Readonly<{
  repository: string | null;
  refs: Refs;
  change: Change | null;
}>;

export class Changes {
  private readings: ReadonlyMap<string, Reading> = new Map();
  private origins = new Map<string, ReadonlyMap<string, string>>();

  /** The change at each of `places` that has one, by `placeKey`, where `acted` holds the
   *  keys of the places of the sessions that have acted since the last call. */
  read(
    places: Iterable<Place>,
    acted: ReadonlySet<string>,
  ): ReadonlyMap<string, Change> {
    this.origins = new Map();
    const kept = new Map<string, Reading>();
    for (const place of places) {
      const key = placeKey(place);
      if (kept.has(key) || !isDirectory(place.directory)) continue;
      const last = this.readings.get(key);
      kept.set(
        key,
        // A branch's reading rests on its refs alone, and a push moves a worktree's.
        last && (place.branch || !acted.has(key)) && this.stands(last, place)
          ? last
          : this.reading(place),
      );
    }
    this.readings = kept;
    return new Map(
      [...kept].flatMap(([key, { change }]) => (change ? [[key, change]] : [])),
    );
  }

  /** The Git directory the worktree at `place` shares, where the last `read` found one. */
  repositoryOf = (place: Place): string | null =>
    this.readings.get(placeKey(place))?.repository ?? null;

  private stands({ repository, refs, change }: Reading, { branch }: Place): boolean {
    const [trunk, own] = this.refs(repository, branch ?? change?.branch ?? null);
    return trunk === refs[0] && own === refs[1];
  }

  private refs(repository: string | null, branch: string | null): Refs {
    if (repository === null) return [undefined, undefined];
    let origin = this.origins.get(repository);
    if (!origin) {
      let listed: string[] = [];
      try {
        const form = "--format=%(refname) %(objectname)";
        listed = gitLines(repository, "for-each-ref", form, "refs/remotes/origin");
      } catch (error) {
        if (!(error instanceof GitError)) throw error;
      }
      origin = new Map(listed.map((line) => line.split(" ") as [string, string]));
      this.origins.set(repository, origin);
    }
    return [
      origin.get("refs/remotes/origin/HEAD"),
      branch ? origin.get(`refs/remotes/origin/${branch}`) : undefined,
    ];
  }

  private reading({ directory, branch }: Place): Reading {
    let repository: string | null = null;
    let refs: Refs = [undefined, undefined];
    let head: string | undefined;
    let change: Change | null = null;
    try {
      let path: string | null = null;
      let name = branch;
      if (branch) {
        repository = directory;
        refs = this.refs(repository, branch);
        head = refs[1];
      } else {
        const [root, shared, commit, ref] = gitLines(
          directory,
          ...["rev-parse", "--path-format=absolute", "--show-toplevel"],
          ...["--git-common-dir", "HEAD", "--symbolic-full-name", "HEAD"],
        ) as [string, string, string, string];
        path = root;
        repository = shared;
        head = commit;
        name = ref === "HEAD" ? null : ref.replace(/^refs\/heads\//, "");
        refs = this.refs(repository, name);
      }
      const [trunk] = refs;
      if (trunk && head) {
        change = {
          path,
          repository: basename(repository).startsWith(".")
            ? basename(dirname(repository))
            : basename(repository, ".git"),
          branch: name,
          ...measured(path, directory, trunk, head),
        };
      }
    } catch (error) {
      if (!(error instanceof GitError)) throw error;
    }
    return { repository, refs, change };
  }
}
