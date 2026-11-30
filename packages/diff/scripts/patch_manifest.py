#!/usr/bin/env -S uv run --script --quiet
# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""Build the `unified-diff` contract's file manifest from a Git patch.

Reads a UTF-8 patch on stdin and writes manifest JSON on stdout, ready for
`leaf data set`:

    git diff main... | leaf package run diff patch_manifest.py | leaf data set PAGE SOURCE

Each record keys a file's raw Git evidence by its destination path. When run inside the
Git repository that produced the patch, each modified textual file whose preimage blob
is in the object store and within `MAX_BEFORE_BYTES` (and the manifest's cumulative
`MAX_TOTAL_BEFORE_BYTES` budget) also carries `before`, so `lf-diff` can expand lines
outside its hunks. The browser alone derives and validates display
metadata. Textual hunks render when opened; compressed binary payloads are omitted after
their Git marker. Sections sharing a path travel together, including a native delete/add
file-type replacement.
"""

import codecs
import io
import json
import re
import subprocess
import sys

MAX_BEFORE_BYTES = 256 * 1024
MAX_TOTAL_BEFORE_BYTES = 4 * 1024 * 1024
_INDEX_RE = re.compile(r"^index ([0-9a-f]+)\.\.[0-9a-f]+", re.MULTILINE)
_BINARY_RE = re.compile(r"^(?:Binary files .+ differ|GIT binary patch)$", re.MULTILINE)
_ONE_SIDED_RE = re.compile(r"^(?:new|deleted) file mode ", re.MULTILINE)
_HUNK_RE = re.compile(r"^@@ ", re.MULTILINE)


def _git_path(token: str) -> str:
    """One path as Git writes it, with its C-style quoting decoded."""
    if token.startswith('"'):
        return codecs.escape_decode(token[1:-1].encode())[0].decode()
    return token


def _preimage_oid(patch: str) -> str | None:
    """The preimage blob id of a single-section textual change, or None."""
    if patch.count("\ndiff --git ") > 0 or not _HUNK_RE.search(patch):
        return None
    header = patch.partition("\n@@ ")[0]
    if _BINARY_RE.search(header) or _ONE_SIDED_RE.search(header):
        return None
    match = _INDEX_RE.search(header)
    if not match:
        return None
    oid = match.group(1)
    return None if set(oid) == {"0"} else oid


def _read_git_blobs(oids: list[str]) -> dict[str, str]:
    """Read small UTF-8 text blobs from the current Git repository in two batch calls."""
    if not oids:
        return {}
    unique = list(dict.fromkeys(oids))
    try:
        checked = subprocess.run(
            ["git", "cat-file", "--batch-check"],
            input="".join(f"{oid}\n" for oid in unique).encode("ascii"),
            capture_output=True,
            check=False,
        )
    except OSError:
        return {}
    if checked.returncode != 0:
        return {}
    wanted: list[str] = []
    total_bytes = 0
    for oid, line in zip(unique, checked.stdout.splitlines(), strict=False):
        parts = line.split(b" ")
        if len(parts) != 3 or parts[1] != b"blob":
            continue
        try:
            size = int(parts[2])
        except ValueError:
            continue
        if size <= MAX_BEFORE_BYTES and total_bytes + size <= MAX_TOTAL_BEFORE_BYTES:
            wanted.append(oid)
            total_bytes += size
    if not wanted:
        return {}
    try:
        proc = subprocess.run(
            ["git", "cat-file", "--batch"],
            input="".join(f"{oid}\n" for oid in wanted).encode("ascii"),
            capture_output=True,
            check=False,
        )
    except OSError:
        return {}
    if proc.returncode != 0:
        return {}
    stream = io.BytesIO(proc.stdout)
    blobs: dict[str, str] = {}
    for oid in wanted:
        header = stream.readline()
        if not header:
            break
        parts = header.rstrip(b"\r\n").split(b" ")
        if len(parts) != 3:
            continue
        try:
            size = int(parts[2])
        except ValueError:
            continue
        raw = stream.read(size)
        stream.read(1)  # trailing LF written by `git cat-file --batch`
        if parts[1] != b"blob" or len(raw) != size or size > MAX_BEFORE_BYTES:
            continue
        try:
            blobs[oid] = raw.decode("utf-8")
        except UnicodeDecodeError:
            continue
    return blobs


def patch_manifest(source: str) -> dict:
    """Group native Git evidence by destination without interpreting its changes."""
    files = {}
    for section in re.split(r"(?=^diff --git )", source, flags=re.MULTILINE):
        if not section.startswith("diff --git "):
            continue
        if moved := re.search(r"^(?:rename|copy) to (.+)$", section, re.MULTILINE):
            path = _git_path(moved.group(1))
        else:
            # Non-moving Git headers repeat the same path. Halving preserves
            # spaces and embedded " b/" without parsing the file's metadata.
            header = section.partition("\n")[0].removeprefix("diff --git ")
            path = _git_path(header[: (len(header) - 1) // 2]).removeprefix("a/")
        if marker := re.search(r"^GIT binary patch$", section, re.MULTILINE):
            section = section[: marker.end()] + "\n"
        files[path] = files.get(path, "") + section
    oids = {
        path: oid
        for path, patch in files.items()
        if (oid := _preimage_oid(patch)) is not None
    }
    blobs = _read_git_blobs(list(oids.values()))
    entries = []
    for path, patch in files.items():
        entry: dict[str, str] = {"path": path, "patch": patch}
        if (oid := oids.get(path)) is not None and (
            before := blobs.get(oid)
        ) is not None:
            entry["before"] = before
        entries.append(entry)
    return {"files": entries}


def main() -> int:
    assert isinstance(sys.stdin, io.TextIOWrapper)
    assert isinstance(sys.stdout, io.TextIOWrapper)
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        manifest = patch_manifest(sys.stdin.read())
    except UnicodeDecodeError as error:
        print(f"patch_manifest: {error}", file=sys.stderr)
        return 1
    json.dump(manifest, sys.stdout, ensure_ascii=False)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
