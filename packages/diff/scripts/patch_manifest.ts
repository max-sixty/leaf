/**
 * Build the `unified-diff` contract's file manifest from a Git patch.
 *
 * Given `git diff`'s own arguments, runs it in the current directory; given none, reads a
 * patch made elsewhere on stdin. Writes manifest JSON on stdout, ready for `leaf data set`:
 *
 *     leaf package run diff patch_manifest.ts main... | leaf data set PAGE SOURCE --contract unified-diff
 *     gh pr diff 123 | leaf package run diff patch_manifest.ts | leaf data set PAGE SOURCE --contract unified-diff
 *
 * To show what a round of work changed, keep the working tree as it stands before the
 * round, and compare with it after. `snapshot` says what one holds.
 *
 *     leaf package run diff patch_manifest.ts --snapshot
 *     leaf package run diff patch_manifest.ts --since ID | leaf data set PAGE SOURCE --contract unified-diff
 *
 * It runs Git itself because a user's settings change what `git diff` prints, a pipe
 * included: `diff.external` (difftastic) prints no patch, `color.ui=always` colors its
 * headers, and `diff.mnemonicPrefix` and `diff.noprefix` write paths `lf-diff` can't read.
 * `GIT_DIFF` pins each of those.
 *
 * Each record keys a file's raw Git evidence by its destination path. When run inside the
 * Git repository that produced the patch, each modified textual file whose preimage blob
 * is in the object store and within `MAX_BEFORE_BYTES` (and the manifest's cumulative
 * `MAX_TOTAL_BEFORE_BYTES` budget) also carries `before`, so `lf-diff` can expand lines
 * outside its hunks. The browser alone derives and validates display metadata. Textual
 * hunks render when opened; compressed binary payloads are omitted after their Git marker.
 * Sections sharing a path travel together, including a native delete/add file-type
 * replacement.
 *
 * The patterns match `\n` itself, because the `m` flag and `.` also break a line at a
 * carriage return, U+2028 and U+2029, which a patched file may hold within one. Each
 * header they read follows a section's `diff --git` line.
 */
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MAX_BEFORE_BYTES = 256 * 1024;
const MAX_TOTAL_BEFORE_BYTES = 4 * 1024 * 1024;
const SECTION = /(?<=\n)(?=diff --git )/;
const MOVED = /\n(?:rename|copy) to ([^\n]+)/;
const PLUS_HEADER = /\n\+\+\+ ([^\n]+)/;
const INDEX = /\nindex ([0-9a-f]+)\.\.[0-9a-f]+/;
const BINARY = /\n(?:Binary files [^\n]+ differ|GIT binary patch)(?:\n|$)/;
const BINARY_PAYLOAD = /(?<=\nGIT binary patch)(?:\n|$)[^]*/;
const ONE_SIDED = /\n(?:new|deleted) file mode /;
const GIT_DIFF = [
  "git",
  "diff",
  "--no-ext-diff",
  "--no-color",
  "--src-prefix=a/",
  "--dst-prefix=b/",
  "--submodule=short",
];
const ESCAPES: Readonly<Record<string, number>> = {
  a: 7,
  b: 8,
  t: 9,
  n: 10,
  v: 11,
  f: 12,
  r: 13,
};

/** Bytes as the text they hold, a byte order mark included. Throws on any other bytes. */
const utf8 = (bytes: Uint8Array) =>
  new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);

/** One path as Git writes it, with its C-style quoting decoded. */
function gitPath(token: string): string {
  if (!token.startsWith('"')) return token;
  // Git escapes bytes, several of which may spell one character.
  const bytes = Buffer.from(token.slice(1, -1)).toString("latin1");
  const unescaped = bytes.replace(
    /\\(?:([0-7]{3})|([^]))/g,
    (_, octal: string | undefined, letter: string) =>
      octal !== undefined
        ? String.fromCharCode(Number.parseInt(octal, 8))
        : letter in ESCAPES
          ? String.fromCharCode(ESCAPES[letter]!)
          : letter,
  );
  return utf8(Buffer.from(unescaped, "latin1"));
}

/** The preimage blob id of a single-section textual change, or undefined. */
function preimageOid(patch: string): string | undefined {
  const hunk = patch.indexOf("\n@@ ");
  if (hunk < 0 || patch.includes("\ndiff --git ")) return undefined;
  const header = patch.slice(0, hunk);
  if (BINARY.test(header) || ONE_SIDED.test(header)) return undefined;
  const oid = INDEX.exec(header)?.[1];
  return oid && /[^0]/.test(oid) ? oid : undefined;
}

/** What `git cat-file` answers for `oids`, or nothing where Git can't read them. */
function catFile(mode: string, oids: readonly string[]): Buffer {
  try {
    const ran = Bun.spawnSync(["git", "cat-file", mode], {
      stdin: Buffer.from(oids.map((oid) => `${oid}\n`).join("")),
      stderr: "ignore",
    });
    if (ran.exitCode === 0) return ran.stdout;
  } catch {
    // No `git` on this machine, which a patch made elsewhere needs only for `before`.
  }
  return Buffer.alloc(0);
}

/** Read small UTF-8 text blobs from the current Git repository in two batch calls. */
function readGitBlobs(oids: ReadonlySet<string>): ReadonlyMap<string, string> {
  const blobs = new Map<string, string>();
  if (!oids.size) return blobs;
  const unique = [...oids];
  const wanted: string[] = [];
  let total = 0;
  const checked = catFile("--batch-check", unique).toString("latin1").split("\n");
  for (const [index, oid] of unique.entries()) {
    const [, type, bytes] = checked[index]?.split(" ") ?? [];
    const size = Number(bytes);
    if (
      type === "blob" &&
      size <= MAX_BEFORE_BYTES &&
      total + size <= MAX_TOTAL_BEFORE_BYTES
    ) {
      wanted.push(oid);
      total += size;
    }
  }
  if (!wanted.length) return blobs;
  const contents = catFile("--batch", wanted);
  let at = 0;
  for (const oid of wanted) {
    // Each answer is `<oid> blob <size>`, a line feed, the bytes and another line feed,
    // or the one line `<oid> missing` for an object gone since the check.
    const start = contents.indexOf("\n", at) + 1;
    if (!start) break;
    const [, type, bytes] = contents.toString("latin1", at, start).split(" ");
    at = start;
    if (type !== "blob") continue;
    const end = start + Number(bytes);
    at = end + 1;
    try {
      blobs.set(oid, utf8(contents.subarray(start, end)));
    } catch {
      // Not UTF-8, so the browser gets no lines to expand.
    }
  }
  return blobs;
}

/** Scan one C-quoted Git path token starting at `start`, returning its end index. */
function scanQuotedTokenEnd(text: string, start: number): number {
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === "\\") {
      i++;
    } else if (text[i] === '"') {
      return i + 1;
    }
  }
  return text.length;
}

/** Extract the destination path from one `diff --git` section. */
function sectionPath(section: string): string {
  const hunk = section.indexOf("\n@@ ");
  const metadata = hunk < 0 ? section : section.slice(0, hunk);
  const moved = MOVED.exec(metadata)?.[1];
  if (moved !== undefined) return gitPath(moved);

  const header = section.split("\n", 1)[0]!.slice("diff --git ".length);
  const stripDstPrefix = (value: string) => value.replace(/^b\//, "");

  if (header.startsWith('"')) {
    const firstEnd = scanQuotedTokenEnd(header, 0);
    if (header[firstEnd] === " ") {
      return stripDstPrefix(gitPath(header.slice(firstEnd + 1)));
    }
  }

  // Unquoted Git paths never contain `"`, so ` "` begins a quoted destination path.
  const quotedSecond = header.indexOf(' "');
  if (quotedSecond >= 0 && header.endsWith('"')) {
    return stripDstPrefix(gitPath(header.slice(quotedSecond + 1)));
  }

  // Identical unquoted paths (`a/<P> b/<P>`) preserve spaces and embedded `" b/"`.
  const mid = Math.floor((header.length - 1) / 2);
  if (header.length % 2 === 1 && header[mid] === " ") {
    const left = header.slice(0, mid);
    const right = header.slice(mid + 1);
    if (
      (left.startsWith("a/") &&
        right.startsWith("b/") &&
        left.slice(2) === right.slice(2)) ||
      left === right
    ) {
      return stripDstPrefix(right);
    }
  }

  // Unequal unquoted paths (e.g. `git diff --no-index`): confirm against `+++ ` first.
  const plus = PLUS_HEADER.exec(metadata)?.[1];
  if (plus !== undefined && plus !== "/dev/null") {
    const token = plus.startsWith('"') ? plus : plus.replace(/\t.*$/, "");
    if (header.endsWith(` ${token}`)) {
      return stripDstPrefix(gitPath(token));
    }
  }
  const split = header.indexOf(" b/");
  if (split >= 0) return stripDstPrefix(header.slice(split + 1));
  const space = header.indexOf(" ");
  return stripDstPrefix(space >= 0 ? header.slice(space + 1) : header);
}

/** Group native Git evidence by destination without interpreting its changes. */
function patchManifest(source: string) {
  const files = new Map<string, string>();
  for (const section of source.split(SECTION)) {
    if (!section.startsWith("diff --git ")) continue;
    const path = sectionPath(section);
    files.set(path, (files.get(path) ?? "") + section.replace(BINARY_PAYLOAD, "\n"));
  }
  const entries = [...files].map(([path, patch]) => ({
    path,
    patch,
    oid: preimageOid(patch),
  }));
  const blobs = readGitBlobs(new Set(entries.flatMap(({ oid }) => oid ?? [])));
  return {
    // JSON leaves out a `before` that is undefined.
    files: entries.map(({ path, patch, oid }) => ({
      path,
      patch,
      before: oid && blobs.get(oid),
    })),
  };
}

/**
 * The id of a Git tree of the whole working tree as it stands, new files included and
 * ignored ones left out, or undefined where Git refuses, which it says on stderr. It
 * stages into a copy of the index, so the user's own index and branch stay as they were.
 */
function snapshot(): string | undefined {
  const scratch = mkdtempSync(join(tmpdir(), "leaf-snapshot-"));
  const env = { ...process.env, GIT_INDEX_FILE: join(scratch, "index") };
  const git = (...args: string[]) => {
    const ran = Bun.spawnSync(["git", "-c", "advice.addEmbeddedRepo=false", ...args], {
      env,
      stderr: "inherit",
    });
    return ran.exitCode === 0 ? ran.stdout.toString().trim() : undefined;
  };
  try {
    const index = Bun.spawnSync(["git", "rev-parse", "--git-path", "index"], {
      stderr: "inherit",
    });
    if (index.exitCode !== 0) return undefined;
    // The copy keeps Git from reading every unchanged file again. It keeps the index's
    // time too, by which Git knows to reread a file changed just after the index was.
    const path = index.stdout.toString().trim();
    if (existsSync(path))
      cpSync(path, env.GIT_INDEX_FILE, { preserveTimestamps: true });
    return git("add", "--all") === undefined ? undefined : git("write-tree");
  } finally {
    rmSync(scratch, { recursive: true });
  }
}

async function main(given: readonly string[]): Promise<number> {
  let args = given;
  if (given[0] === "--snapshot" || given[0] === "--since") {
    if (given[0] === "--since" && !given[1]) {
      console.error("patch_manifest: --since needs the id that --snapshot printed");
      return 1;
    }
    const now = snapshot();
    if (now === undefined) return 1;
    if (given[0] === "--snapshot") {
      console.log(now);
      return 0;
    }
    args = [given[1]!, now];
  }
  let source: Uint8Array;
  if (args.length) {
    const ran = Bun.spawnSync([...GIT_DIFF, ...args], {
      stdin: "inherit",
      stderr: "inherit",
    });
    // `--no-index` and `--exit-code` exit 1 on differences, and print them. An exit of 1
    // with nothing printed is a failure, such as a path Git can't read.
    if (ran.exitCode !== 0 && !(ran.exitCode === 1 && ran.stdout.length))
      return ran.exitCode ?? 1;
    source = ran.stdout;
  } else {
    source = await Bun.stdin.bytes();
  }
  let manifest;
  try {
    manifest = patchManifest(utf8(source).replaceAll("\r\n", "\n"));
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    console.error("patch_manifest: the patch is not UTF-8");
    return 1;
  }
  // Git ran and found nothing to say: a comparison with no changes. Anything else that
  // holds no file, an empty pipe included, is a patch that failed to arrive.
  if (!manifest.files.length && (source.length || !args.length)) {
    console.error(
      "patch_manifest: no `diff --git` header in the input; give this script " +
        "`git diff`'s arguments and it runs Git itself",
    );
    return 1;
  }
  await Bun.write(Bun.stdout, `${JSON.stringify(manifest)}\n`);
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
