#!/usr/bin/env bash
# Install the browsers' system packages and the browsers, then launch each once.
#
# Setup installs the browsers' system packages only where some are missing,
# so installing them here first puts apt under a deadline. Given no browser
# names, `install-deps` installs those of Playwright's default browsers, the
# set setup's `BROWSERS` names.
#
# apt fetches from the mirrors the image lists in /etc/apt/apt-mirrors.txt:
# its cloud's regional mirror where it has one, then archive.ubuntu.com and
# security.ubuntu.com (configure-apt-sources.sh in actions/runner-images). It
# moves to the next mirror only when a request fails, which can hold a job
# for an hour or more. A mirror apt can't reach costs 15 seconds or more on
# every file before apt moves on. A mirror that keeps a transfer alive,
# however slowly, never fails a request, and apt waits on it without output
# until the job is cancelled. So each attempt ranks a different mirror first
# and ends after 10 minutes, about ten times what the download usually takes.
# apt picks among mirrors of equal rank at random, so every line carries its
# rank. archive.ubuntu.com leads the first attempt, since it has served CI
# faster than the regional mirrors. Playwright runs as root here, so it calls
# apt-get without sudo and timeout's signal reaches apt-get.
#
# Playwright runs `apt-get update` and `apt-get install` as one command. A
# deadline that fires while dpkg unpacks leaves dpkg interrupted, and every
# later attempt then fails at once. So the attempts only download packages
# (`APT::Get::Download-Only`). apt keeps each file it finishes, and the next
# attempt fetches only the rest. After the first attempt that completes, the
# script runs `install-deps` once more to install from that cache. That run
# refreshes the package lists too, so it gets its own deadline.
#
# The packages come from Ubuntu's archive alone, so the script first drops
# every other apt source the image adds (packages.microsoft.com among them):
# an update that can't fetch one of them fails on every mirror alike.
set -euo pipefail

if [ "$(uname -s)" = Linux ]; then
  sudo find /etc/apt/sources.list.d -type f ! -name ubuntu.sources -delete
  mapfile -t others < <(cut -f1 /etc/apt/apt-mirrors.txt | grep -vx https://archive.ubuntu.com/ubuntu/)
  mirrors=(https://archive.ubuntu.com/ubuntu/ "${others[@]}")
  echo 'APT::Get::Download-Only "true";' >"$RUNNER_TEMP/download-only.conf"
  downloaded=
  for _ in "${mirrors[@]}"; do
    for rank in "${!mirrors[@]}"; do
      printf '%s\tpriority:%d\n' "${mirrors[rank]}" $((rank + 1))
    done | sudo tee /etc/apt/apt-mirrors.txt >/dev/null
    if sudo env "PATH=$PATH" APT_CONFIG="$RUNNER_TEMP/download-only.conf" timeout 10m pnpm exec playwright install-deps; then
      downloaded=1
      break
    else
      echo "::warning::Downloading through ${mirrors[0]} first exited with status $?"
    fi
    mirrors=("${mirrors[@]:1}" "${mirrors[0]}")
  done
  [ -n "$downloaded" ]
  sudo env "PATH=$PATH" timeout 10m pnpm exec playwright install-deps
fi

wt -y setup

node --input-type=module - <<'JS'
import { chromium, firefox, webkit } from "playwright-core";
for (const browser of [chromium, webkit, firefox]) {
  await (await browser.launch()).close();
}
JS
