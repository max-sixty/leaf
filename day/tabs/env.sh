# the person's own machine: one home, leaf installed as a plugin, git's github is a clone here. NOBUN=1: a machine without Bun
D=/srv/day; H=${H:-$D/home}
pe(){ local P=$H/bun/node_modules/.bin:/root/.local/bin:/opt/node22/bin:/usr/local/bin:/usr/bin:/bin; [ -n "$NOBUN" ] && P=$H/.local/bin:$D/nobun/bin:/opt/node22/bin:/usr/bin:/bin; env -i HOME=$H LANG=C.UTF-8 SHELL=/bin/bash USER=root TERM=xterm-256color PATH=$P CLAUDE_CODE_DISABLE_ARTIFACT=1 PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers $(env | grep -E '^(HTTPS_PROXY|https_proxy|NO_PROXY|no_proxy|SSL_CERT_FILE|NODE_EXTRA_CA_CERTS|UV_[A-Z_]*)=') "$@"; }
cl(){ local n=$1 d=$2; shift 2; mkdir -p "$H/$d"; ( cd "$H/$d"; tmux new-session -d -s $n -x 170 -y 50 "bash -c 'H=$H NOBUN=$NOBUN; . $D/bin/env.sh; pe claude --model opus $*; exec bash'" ); }
say(){ local n=$1; shift; tmux send-keys -t "=$n:" -l "$*"; sleep .6; tmux send-keys -t "=$n:" Enter; }
scr(){ tmux capture-pane -p -t "=$1:" | grep -v '^\s*$' | tail -${2:-25}; }
