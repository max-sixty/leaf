#!/usr/bin/env bash
# The setup script of a Claude Code cloud environment whose sessions serve Leaf pages to
# their user over Tailscale (`../references/serving-pages.md`, "Claude cloud sessions").
# It runs before Claude Code starts, and later sessions start from the files it leaves. A
# process isn't kept, and the key isn't set yet, so a hook joins Tailscale as each
# session starts.
set -euo pipefail

npm install -g bun
claude plugin marketplace add max-sixty/leaf@release
claude plugin install leaf@leaf
# Leaf otherwise joins its browser files in the background once a session first runs it.
bun ~/.claude/plugins/cache/leaf/leaf/*/server/platform/build.ts

stable=https://pkgs.tailscale.com/stable
build=$(curl -fsSL "$stable/?mode=json" | jq -r ".Tarballs.$(dpkg --print-architecture)")
curl -fsSL "$stable/$build" | tar -xz -C /usr/local/bin --strip-components=1 \
  "${build%.tgz}/tailscale" "${build%.tgz}/tailscaled"

cat >/usr/local/bin/leaf-join-tailscale <<'JOIN'
#!/usr/bin/env bash
# Joins Tailscale, and has Leaf put this machine's name there in its pages' links. What it
# prints reaches the agent.
stop() {
  echo "The user can't open a Leaf page served here, since this machine couldn't join Tailscale: $1"
  exit
}
[ -n "${TS_AUTHKEY:-}" ] || stop "the environment sets no TS_AUTHKEY."
if ! pgrep -x tailscaled >/dev/null; then
  setsid tailscaled --tun=userspace-networking >/var/log/tailscaled.log 2>&1 </dev/null &
fi
timeout 15 sh -c 'until tailscale status --json; do sleep 0.2; done' >/dev/null 2>&1 ||
  stop "tailscaled doesn't answer. See /var/log/tailscaled.log."
# Tailscale forgets a machine about an hour after it stops, and frees its name. A name
# from the session's id is the same when the session resumes, so its pages' links still work.
said=$(tailscale up --auth-key="$TS_AUTHKEY" --advertise-tags=tag:leaf \
  --hostname="leaf-${CLAUDE_CODE_REMOTE_SESSION_ID: -8}" --timeout=30s 2>&1) || stop "$said"
mkdir -p ~/.config/leaf
cat >~/.config/leaf/config.toml <<TOML
host = "$(tailscale status --json | jq -r '.Self.DNSName | rtrimstr(".")')"
instructions = """
This cloud machine stops about five minutes after your turn ends, and your pages with it, \
unless a command you started with run_in_background is still running. While the user may \
come back to a page, keep one going: \`sleep 7000\` with a timeout of 7200000, started \
again when it ends."""
TOML
JOIN
chmod +x /usr/local/bin/leaf-join-tailscale

settings=~/.claude/settings.json
hook='{"hooks": [{"type": "command", "command": "leaf-join-tailscale", "timeout": 60}]}'
jq --argjson hook "$hook" '.hooks.SessionStart += [$hook]' "$settings" >"$settings.new"
mv "$settings.new" "$settings"
