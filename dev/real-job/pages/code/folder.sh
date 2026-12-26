#!/usr/bin/env bash
# Makes the `code` folder at $1: zoxide's v0.11.0, as its authors left it, without `.git`.
set -euo pipefail
git init -q "$1"
git -C "$1" fetch -q --depth 1 https://github.com/ajeetdsouza/zoxide \
  155acd3c836306a662b02983e4b77bcfe3a5e9dd
git -C "$1" -c advice.detachedHead=false checkout -q FETCH_HEAD
rm -r "$1/.git"
