life 5: mended in 163875eae8
codex 8: mended in a1e7ce2f81
claude 7: mended in 43459de350
codex 9: mended in 8ef7e3ad19
codex 9 is mended on claude/bun-mend-threads too (`startEvent` in server/agents/page-ops.ts, e493c0befa): on a conflict take that one, and keep the test here ("work a reply starts waits on a dialog open in the terminal").
Left: a background watch whose copy of Leaf is deleted exits with a stack trace once the page's server also dies, since it cannot start another. Today's does the same under Claude Code. Where another copy takes the same path, it revives the server and wakes the session.
