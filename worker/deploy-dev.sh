#!/usr/bin/env bash
# Deploy and verify the one persistent Cloudflare development environment.
#
# Publishes the current checkout, working tree included, to `leaf-website-dev`,
# verifies the release, and benchmarks its workers.dev origin. It always selects the
# `dev` Wrangler environment; production deploys only through
# .github/workflows/publish-site.yaml.

set -euo pipefail

repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
worker_root="$repo_root/worker"
origin=https://leaf-website-dev.maxsixty.workers.dev
wrangler="$repo_root/node_modules/.bin/wrangler"
secret_file=
release_index=

cleanup() {
  if [[ -n "$secret_file" ]]; then
    rm -f -- "$secret_file"
  fi
  if [[ -n "$release_index" ]]; then
    rm -f -- "$release_index"
  fi
}
trap cleanup EXIT

if [[ -z ${CLOUDFLARE_API_TOKEN:-} ]]; then
  echo "CLOUDFLARE_API_TOKEN is required" >&2
  exit 2
fi
if [[ ! -x "$wrangler" ]]; then
  echo "website dependencies are missing; run pnpm install --frozen-lockfile in $repo_root" >&2
  exit 2
fi

deploy_arguments=(--env dev)
if ! (
  cd "$worker_root"
  "$wrangler" secret list --env dev 2>/dev/null
) | jq -e '.[] | select(.name == "OPENAI_API_KEY")' >/dev/null; then
  if [[ -z ${OPENAI_API_KEY:-} ]]; then
    echo "OPENAI_API_KEY is required for the dev Worker's first deployment" >&2
    exit 2
  fi
  secret_file=$(mktemp "${TMPDIR:-/tmp}/leaf-dev-secrets.XXXXXX")
  chmod 600 "$secret_file"
  printf 'OPENAI_API_KEY=%s\n' "$OPENAI_API_KEY" >"$secret_file"
  deploy_arguments+=(--secrets-file "$secret_file")
fi
unset OPENAI_API_KEY

release_index=$(mktemp "${TMPDIR:-/tmp}/leaf-dev-index.XXXXXX")
rm -f -- "$release_index"
GIT_INDEX_FILE="$release_index" git -C "$repo_root" read-tree HEAD
GIT_INDEX_FILE="$release_index" git -C "$repo_root" add -A
working_tree=$(GIT_INDEX_FILE="$release_index" git -C "$repo_root" write-tree)
head_commit=$(git -C "$repo_root" rev-parse HEAD)
release=$(
  printf '%s:%s' "$head_commit" "$working_tree" | git -C "$repo_root" hash-object --stdin
)
LEAF_SITE_RELEASE="$release" uv run --project "$repo_root" leaf-dev site build

# Carry the live release's files, as publish-site does, where this checkout deployed it.
saved="$repo_root/.tmp/site-releases"
live=$(curl --fail --silent --show-error --head "$origin/" |
  tr -d '\r' | sed -n 's/^leaf-release: //p') || live=
mkdir -p "$saved"
tar -cf "$saved/$release.tar" -C "$repo_root/.tmp/site-assets" .
if [[ "$live" != "$release" && -f "$saved/$live.tar" ]]; then
  carried=$(mktemp -d "$repo_root/.tmp/live-release.XXXXXX")
  tar -xf "$saved/$live.tar" -C "$carried"
  uv run --project "$repo_root" leaf-dev site carry --tree "$carried"
fi

"$worker_root/wrangler-deploy.sh" "${deploy_arguments[@]}"

uv run --project "$repo_root" leaf-dev site verify "$origin" \
  --release "$release" --wait 900
uv run --project "$repo_root" leaf-dev journey run "$origin" \
  --release "$release"
