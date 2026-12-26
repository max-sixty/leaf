#!/bin/bash
# Runs a command with none of this session's variables but the network's, and a `claude` that publishes no artifact.
# bwrap hides /tmp from the agents and Leaf's tools drop a PATH entry in the checkout, so that `claude` lives in ~/.cache.
extra=()
bin=$HOME/.cache/seconds-bin; mkdir -p "$bin"
real=$(PATH=${PATH//$bin:/} command -v claude)
printf '#!/bin/bash\nCLAUDE_CODE_DISABLE_ARTIFACT=1 exec %q "$@"\n' "$real" > "$bin/claude.$$"; chmod +x "$bin/claude.$$"; mv "$bin/claude.$$" "$bin/claude"
[ -n "${SECONDS_OUT:-}" ] && extra=("SECONDS_OUT=$SECONDS_OUT")
[ -n "${SECONDS_WORDS:-}" ] && extra+=("SECONDS_WORDS=1")
[ -n "${SECONDS_WISHES:-}" ] && extra+=("SECONDS_WISHES=$SECONDS_WISHES")
keep=("${extra[@]}" HOME="$HOME" PATH="$bin:$PATH" TERM="${TERM:-xterm}" LANG="${LANG:-C.UTF-8}")
for v in HTTPS_PROXY HTTP_PROXY NO_PROXY https_proxy http_proxy no_proxy SSL_CERT_FILE SSL_CERT_DIR REQUESTS_CA_BUNDLE NODE_EXTRA_CA_CERTS CURL_CA_BUNDLE IS_SANDBOX PLAYWRIGHT_BROWSERS_PATH; do
  [ -n "${!v:-}" ] && keep+=("$v=${!v}")
done
exec env -i "${keep[@]}" "$@"
