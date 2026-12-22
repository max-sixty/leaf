# Lay out the Leaf this branch started from in $1, for LEAF_TREE.
set -e
mkdir -p "$1"
git archive "$(git merge-base HEAD 153ce60ece)" src browser packages skills pyproject.toml bin hooks package.json | tar -x -C "$1"
