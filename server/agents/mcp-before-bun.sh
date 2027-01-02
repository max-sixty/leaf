#!/bin/sh
# Leaf's MCP server for Codex while the machine has no Bun to run `mcp.ts` on. `bin/leaf
# mcp` runs it, naming the launcher.
#
# Codex starts its tool servers as a session starts, before the agent can install
# anything, and never starts a failed one again in that session. So this offers the tool
# `mcp.ts` does (`mcp-tool.json`), since Codex reads the list once, and answers a call
# with what the launcher says is missing. At the first call after Bun is there, it starts
# `mcp.ts`, repeats Codex's `initialize` to it, and passes everything on both ways.
#
# It reads a message's fields by their quoted names, which JSON text can't hold
# unescaped. Codex writes each message on one line, with no spaces between tokens.
leaf=$1
here=${0%/*}
hello=""

# The value of the message's first "$1", a number or a string with no comma or brace.
field() {
    value=${message#*\"$1\":}
    printf '%s' "${value%%[,\}]*}"
}
answer() {
    printf '{"jsonrpc":"2.0","id":%s,%s}\n' "$(field id)" "$1"
}

while IFS= read -r message; do
    case "$message" in
    *'"method":"initialize"'*)
        hello=$message
        answer "\"result\":{\"protocolVersion\":$(field protocolVersion),\"capabilities\":{\"tools\":{}},\"serverInfo\":{\"name\":\"leaf\",\"version\":\"0\"}}"
        ;;
    *'"method":"tools/list"'*)
        answer "\"result\":{\"tools\":[$(tr -d '\n' <"$here/mcp-tool.json")]}"
        ;;
    *'"method":"tools/call"'*)
        if why=$("$leaf" _bun 2>&1); then
            {
                printf '%s\n' "$hello" '{"jsonrpc":"2.0","method":"notifications/initialized"}' "$message"
                exec cat
            } | "$leaf" mcp | {
                IFS= read -r _ # Codex has had its answer to `initialize`.
                exec cat
            }
            exit
        fi
        answer "\"result\":{\"content\":[{\"type\":\"text\",\"text\":\"$why\"}],\"isError\":true}"
        ;;
    *'"method":"ping"'*) answer '"result":{}' ;;
    *'"id":'*) answer '"error":{"code":-32601,"message":"Method not found"}' ;;
    esac
done
