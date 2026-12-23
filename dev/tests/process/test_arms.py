"""The arms an A/B command runs are copies taken as it starts (`leaf_dev.arms`)."""

import subprocess
import sys

from leaf_dev import arms


def test_the_head_is_the_working_tree_as_the_run_starts(tmp_path, monkeypatch):
    """A long `bench` or `stills` serves one version of the working tree's Leaf, its
    uncommitted and untracked files included, however the tree is edited meanwhile."""
    tree = tmp_path / "tree"
    (tree / "src").mkdir(parents=True)
    (tree / ".gitignore").write_text("ignored.py\n")
    (tree / "src" / "edited.py").write_text("COMMITTED = True\n")

    def git(*args):
        subprocess.run(["git", "-C", tree, *args], check=True, capture_output=True)

    git("init", "-q")
    git("add", ".")
    git(
        *("-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"),
        *("commit", "-q", "--no-verify", "-m", "base"),
    )
    (tree / "src" / "edited.py").write_text("EDITED = True\n")
    (tree / "src" / "untracked.py").write_text("UNTRACKED = True\n")
    (tree / "src" / "ignored.py").write_text("IGNORED = True\n")
    monkeypatch.setattr(arms, "ROOT", tree)
    # The tree holds no launcher or TypeScript; the copy is what's under test.
    monkeypatch.setattr(arms, "run_leaf", lambda *args, **kwargs: None)
    monkeypatch.setattr(arms, "arm_python", lambda arm: [sys.executable, "-I"])
    monkeypatch.setattr(arms, "ensure_typescript", lambda root: None)

    head = arms.choose_arms(None, tmp_path / "scratch")["head"]
    (tree / "src" / "edited.py").write_text("AFTER = True\n")
    (tree / "src" / "untracked.py").unlink()

    copy = head.directory / "src"
    assert head.directory != tree
    assert (copy / "edited.py").read_text() == "EDITED = True\n"
    assert (copy / "untracked.py").read_text() == "UNTRACKED = True\n"
    assert not (copy / "ignored.py").exists()


def test_a_committed_arm_holds_what_an_install_leaves_out(tmp_path):
    arms.copy_committed(["dev/leaf_dev", "tests/AGENTS.md"], tmp_path, "HEAD")

    assert (tmp_path / "dev/leaf_dev/arms.py").is_file()
    assert (tmp_path / "tests/AGENTS.md").is_file()
