# Serving and handoff

## Serve and claim

Serve a page with `leaf server start <page>`: it activates saved source, connects
delivery for this session, prints JSON with the keyed `url`, the On lists' counts
(`on_user`, `on_agent`) and `source_error`, and returns. Do not run `leaf server run` in an
agent turn, as it blocks ending the turn. Run `leaf page claim <page>` to hold a page this
session did not serve. See `serving-pages.md` for unreachable URLs, `--host`, keys, and
lifetimes.

## Hand over the page

Before handing over, check `source_error`, `on_user`, and `on_agent` from
`leaf server start` or `leaf page claim` (fix a non-null `source_error` before trusting
the counts; `--lifetime persistent` omits them). Reconcile both On lists
(`conversation-loop.md`, "The On lists") when either count differs from what you expect,
when `on_agent` is nonzero, when the page asks for something no widget records, or when
handing over a review with proposals. Page availability puts nothing on On Me.

Tell the user what they can do on the page. From the first handoff on, every turn's final
response includes the exact page URL (progress messages omit it; exports give their file
URL; harnesses with an embedded panel use their handoff link).

Once the page is handed over, end your turn and do not run `leaf wait`: your harness
watches every page this session holds and delivers input mid-turn or by waking an idle
session. The one time to run it is when serving or claiming the page noted
`hooks-silent`, which says how. When finished with the page, call `leaf page close <page>`
(`page-checkpoints.md`, "Ending").

## Harness steps

Antigravity and Pi use the shared steps above with no extra handoff tool call.

### Claude Code

At first handoff, when Claude Desktop offers its built-in Browser pane (`preview_start`
with `url`, or `browser_repl`), open the keyed URL in a tab beside the chat. Still include
the URL in the final chat reply above, and if the pane is unavailable or the user declines
access, move on with the chat link rather than retrying.

**Session list (`claude agents`)** files a session by the last line of its final chat
message (`needs input:` under Needs input, `result:` under Completed; prose like "the page
will pick up comments" reads as in progress). When On Me holds anything, end with
`needs input: <what you want back>` naming those items; end with `result: <what you
delivered>` only when nothing waits on the user or running work (≤200 chars, own line,
outside a code block).

### Codex

Applies to desktop, IDE, terminal, and hosted Codex. When Codex offers `open_in_codex`,
open the keyed URL as a browser target beside the task (still send the final chat reply
above; a host starting the task on the page has already handed it over).
`leaf server start` connects delivery even when already running and restarts a stopped
adapter; follow any refusal before handing over.
