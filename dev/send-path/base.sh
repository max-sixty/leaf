# Lay out the Leaf at commit $2, `main` as this branch took it by default, in $1, for LEAF_TREE.
set -e
mkdir -p "$1"
git archive "${2:-249c5d9be6}" src browser packages skills pyproject.toml bin hooks package.json | tar -x -C "$1"
