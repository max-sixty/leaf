# Records that hold a user's words

Which of the records Leaf keeps would strand a user's unsent words, or an answer on its
way, if a release renamed or reshaped them, and what the page protocol should hold of
them from 1.0. A proposal: nothing here is built.

Each was tried on a page with a comment half typed and, with its server stopped, more
words and a choice, or with a comment sent that Claude had yet to answer. The record
was then renamed and the page opened again.

| Record                       | Where      | What the user lost                                                                                                    | Page protocol         |
| ---------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `events.jsonl`, `layer.json` | page       | the page doesn't open                                                                                                 | fields held, name not |
| `drafts.json`                | page       | saved words, in any browser but the one they were typed in                                                            | fields held, name not |
| `service.json` (`port`)      | page       | the old link is dead, and the words and choice still in the browser stay under the old address                        | **add**               |
| `lf-unsent:`                 | browser    | words typed while the server was down                                                                                 | **add**               |
| `lf-unsent-act:`             | browser    | the choice, which the page otherwise reports as “Not sent”                                                            | **add**               |
| `access.json` (`token`)      | state home | nothing, but the old link is refused until the agent gives a new one                                                  | **add**               |
| `claims/`, `sessions/`       | state home | nothing, but Claude isn't told of a sent answer until it claims the page again, which its next `leaf wait` says to do | leave out             |
| `deliveries/`                | state home | nothing: the next `leaf wait` hands the answer over again                                                             | leave out             |
| `reader.json`                | page       | not tried: it holds only what the user has read                                                                       | leave out             |

No release renames a record by its version any longer, as builds up to 29 December did
(`drafts@73.json`), so only a deliberate rename or a changed shape can do this now.

**The check.** `build/browser/protocol.ts` already compares what a page saves. From 1.0,
give its `SavedSchemas` one more map, `unsent`, from each marked record's name to its
schema, and `drafts.json` too. A rename then reads as one name gone, which needs a new
major version, and a new optional field as minor. The three names on disk are constants
today. The two in the browser need their schemas moved out of `records/drafts.ts` and
`records/undo.ts` into a module that loads without a page, so that the build can read
them, which is most of the work.

**Left alone.** Two faults of the builds before 29 December and 31 December can't follow
an ordinary update. `server start` refuses “no layer.json” only where the page's protocol
is a whole number, such as 100, and renews one at `0.102`. “This page has no such thread”
came from a thread's temporary `pending:` name in the address, and a thread now has one
name from the start: three of three tabs on an open thread came back through an update
without it.
