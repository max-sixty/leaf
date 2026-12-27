"""The arms an A/B command runs are copies taken as it starts (`leaf_dev.arms`)."""

import subprocess

from leaf_dev import arms


def test_the_head_is_the_working_tree_as_the_run_starts(tmp_path, monkeypatch):
    """A long `bench` or `stills` serves one version of the working tree's Leaf, its
    uncommitted and untracked files included, however the tree is edited meanwhile."""
    tree = tmp_path / "tree"
    (tree / "server").mkdir(parents=True)
    (tree / ".gitignore").write_text("ignored.ts\n")
    (tree / "server" / "edited.ts").write_text("export const COMMITTED = true;\n")

    def git(*args):
        subprocess.run(["git", "-C", tree, *args], check=True, capture_output=True)

    git("init", "-q")
    git("add", ".")
    git(
        *("-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"),
        *("commit", "-q", "--no-verify", "-m", "base"),
    )
    (tree / "server" / "edited.ts").write_text("export const EDITED = true;\n")
    (tree / "server" / "untracked.ts").write_text("export const UNTRACKED = true;\n")
    (tree / "server" / "ignored.ts").write_text("export const IGNORED = true;\n")
    monkeypatch.setattr(arms, "ROOT", tree)
    # The tree holds no launcher or TypeScript; the copy is what's under test.
    monkeypatch.setattr(arms, "run_leaf", lambda *args, **kwargs: None)
    monkeypatch.setattr(arms, "ensure_typescript", lambda root: None)

    head = arms.choose_arms(None, tmp_path / "scratch")["head"]
    (tree / "server" / "edited.ts").write_text("export const AFTER = true;\n")
    (tree / "server" / "untracked.ts").unlink()

    copy = head.directory / "server"
    assert head.directory != tree
    assert (copy / "edited.ts").read_text() == "export const EDITED = true;\n"
    assert (copy / "untracked.ts").read_text() == "export const UNTRACKED = true;\n"
    assert not (copy / "ignored.ts").exists()


def test_a_committed_arm_holds_what_an_install_leaves_out(tmp_path):
    arms.copy_committed(["dev/leaf_dev", "tests/AGENTS.md"], tmp_path, "HEAD")

    assert (tmp_path / "dev/leaf_dev/arms.py").is_file()
    assert (tmp_path / "tests/AGENTS.md").is_file()
