"""Run with the project's own Python, anywhere."""
import subprocess, sys, tempfile
from pathlib import Path

BAD, GOOD = "* one\n* two\n", "- one\n- two\n"

def tree(toml=None):
    root = Path(tempfile.mkdtemp())
    for name in ("a.md", "b.md", "vendor/x.md", "vendor/deep/er/y.md", "docs/a.md"):
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        (root / name).write_text(BAD)
    if toml:
        (root / ".mdformat.toml").write_text(toml)
    return root

def run(root, *args, cwd=None):
    return subprocess.run([sys.executable, "-m", "mdformat", *args], cwd=cwd or root, capture_output=True, text=True)

def left(root):
    return {str(p.relative_to(root)) for p in root.rglob("*.md") if p.read_text() == BAD}

def say(name, ok):
    print("ok    " if ok else "MISSED", name)

V = {"vendor/x.md", "vendor/deep/er/y.md"}
r = tree(); run(r, "--exclude", "a.md", "."); got = left(r)
say("--exclude leaves a file alone", got in ({"a.md"}, {"a.md", "docs/a.md"}))
r = tree(); run(r, "--exclude", "a.md", "--exclude", "b.md", ".")
say("--exclude can be repeated", {"a.md", "b.md"} <= left(r) and "vendor/x.md" not in left(r))
r = tree('exclude = ["b.md"]\n'); run(r, ".")
say("exclude in the toml leaves a file alone", left(r) == {"b.md"})
r = tree(); run(r, "--exclude", "vendor/**", ".")
say("vendor/** reaches files at any depth", left(r) == V)
r = tree('exclude = ["vendor/**"]\n'); run(r, "--exclude", "b.md", ".")
say("command line and toml add up", left(r) == V | {"b.md"})
r = tree('exclude = ["vendor/**"]\n'); run(r, str(r), cwd=r / "docs"); one = left(r) == V
r = tree('exclude = ["vendor/**"]\n'); run(r, ".", cwd=r / "vendor")
say("toml patterns are relative to the toml's folder, from another folder", one and left(r) >= V)
r = tree('exclude = ["vendor/**"]\n'); run(r, "vendor/x.md", "a.md"); one = "vendor/x.md" in left(r) and "a.md" not in left(r)
r = tree(); run(r, "--exclude", "vendor/**", "vendor/x.md")
say("a file named outright stays excluded, by toml and by --exclude", one and "vendor/x.md" in left(r))
r = tree('exclude = ["**/*.md", "*.md"]\n')
say("--check passes over an excluded file", run(r, "--check", ".").returncode == 0)
r = tree('exclude = ["vendor/**"]\n'); run(r, ".")
say("a file no pattern covers is still formatted", (r / "a.md").read_text() == GOOD and (r / "docs/a.md").read_text() == GOOD)
