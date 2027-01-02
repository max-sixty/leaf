# The home page's first screen

Three versions for the maintainer to pick from, each a whole `docs/index.html`, from the
smallest change to the boldest. To see one as the site draws it:

```bash
cp notes/home-page/c.html docs/index.html && dev/leaf-dev preview index
```

To take one, copy it over `docs/index.html` and delete this folder. The README's tagline
is the same line as today's headline, so it changes with the pick.

| Version | First screen                                                                                                        | Words above "Ask the agent to edit this page" | Markup and CSS beside today's                                            |
| ------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------ |
| Today   | Tagline, lede, two links, one question in a terminal and on a page                                                  | 65                                            |                                                                          |
| `a`     | A headline that says what Leaf does, in place of the tagline and lede. Platforms and the time a first page takes    | 62                                            | One rule for the line's color                                            |
| `b`     | `a`, with an answer on both sides of the comparison and no heading over it                                          | 64                                            | One more rule, for the answer's margin                                   |
| `c`     | A plan written, commented on and revised, in three pictures, then the install command. The sign-ups comparison goes | 63                                            | The comparison's CSS and chart go; a three-column list takes their place |

All three say beside Claude Code's install command that it asks you to trust Leaf, what
Leaf's commands may do, and that there is no account or telemetry. The link to how one
essay was written moves from the first screen to the end of the examples.

## What first-time visitors made of them

Claude Sonnet played eight visitors a version, in the same eight roles: a bank's
engineer, a product manager, a web designer, a data analyst, an engineering manager, a
student, an open-source maintainer and a founder, the last two on a phone. Each saw a
picture of the first screen alone and said what it is, who it is for and what they would
do next. All 32 said what Leaf is and who it
is for, and none would have closed it at once. They differ in the rest:

| Version | Would try the demo or install | Misread most                                                         |
| ------- | ----------------------------- | -------------------------------------------------------------------- |
| Today   | 3 of 8                        | 6: the comparison has no answer. 5: "living page"                    |
| `a`     | 6 of 8                        | 6: the comparison has no answer                                      |
| `b`     | 7 of 8                        | 5: both sides give the same answer, so what does the page add?       |
| `c`     | 4 of 8                        | 5: what a "page" is, or where it lives. 2: expected comments on code |

Eight visitors can't separate 4 from 7, and what they misread is the better evidence.
Five in `c`, and six each in `a` and `b`, asked what a page is or where it lives. Every picture
shows "No agent" in Leaf's bar, since a local preview has none, and nearly every visitor
took it for a fault.

## Recommendation

`c`. Nobody stumbled on its example, three said it explained Leaf fast, and it has the
least markup. All six laptop visitors stumbled on the comparison in today's page and in `a`,
and answering it in `b` made five ask what the page adds to the terminal. Its weakest point
is its headline, which never says that the work is a plan, a review or a design on a web
page. Fewest of its visitors after today's would have tried it, and a Codex user took it
for a Claude Code tool.
