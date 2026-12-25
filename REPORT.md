**Yes, they'd use Leaf again tomorrow:** they argued with a sentence and the plan changed under it in 7 seconds. But their request reached Leaf in only 5 of 9 fresh homes.

The request was "Plan a search box… Put the plan on a page so I can comment on it before you build anything", in `serve-index`. I played one full run and three more builds. Lines are at the installed commit, `74c0866380`. No change below has been built.

## Minutes

| From the README's first line | Machine time | Approvals before it |
|---|---|---|
| Usable page | 2m45s, about 1m15s of it installing | 2, both for the install |
| First answer | 3m25s | no more |

Reading time excluded; default auto mode.

## Lost or untrue

**Lost:** nothing. I checked the full run's words and picks against the page's log. A half-typed reply survived answers, a revision and a reload.

**Untrue:** a finished job shown as running (2), "since your last visit" (5), "no questions left" (6) and a thread title (7).

## Where they stopped or guessed

1. **No Leaf page: 4 of 9 homes.** Claude Code's own plan sidebar opened, so they'd think the install failed. "Put it on a Leaf page" fixed it 2 of 2 times, and the README's own prompt, which names Leaf, worked 2 of 2. [Picture](pictures/1-no-leaf-page.jpg).
   *Change:* `skills/leaf/SKILL.md:3` should also claim requests for a plan "on a page" or "to comment on".

2. **The finished answer is held back.** The open thread still shimmers "Adding the comment…" beside a small "1 new", for the 20 to 60 seconds I watched. This happened in 4 of 4 threads where Claude first posted a promise: one build, and three where I asked for one. [Picture](pictures/2-answer-held-back.jpg).
   *Change:* `browser/runtime/records/thread/held-news.ts:359` counts an answer as owed only for `update` tasks. The promise ends that and opens a `task`; count those too.

3. **The answer closes before it's read: 2 of 2** approval threads Claude opened. Claude replies "Built…" and resolves in the same second, so the card vanishes. One reply reported a browser freeze it had fixed. [Picture](pictures/3-answer-closed-unseen.jpg).
   *Change:* `browser/runtime/records/thread/destination.ts:405` should keep a thread open when the agent, not the user, resolved it.

4. **The open card jumps mid-read: 3 of 4 builds.** When its passage is rewritten, it leaves the margin and covers the new text. Once it scrolled back to "Nothing in the repo has changed yet", by then false. [Picture](pictures/4-card-jumps-false-toast.jpg).
   *Change:* keep the card's place when its words go: `browser/runtime/annotations/annotation-overlay/margin-card.ts:692` falls back to the element, `destination.ts:335` to the panel.

5. **"14 changes since your last visit", though they never left: 2 of 4 builds.** Leaf had reloaded the page itself. Picture 4.
   *Change:* `browser/runtime/host/since-seen.ts:127` should not start as an arrival after Leaf's own reload.

6. **The terminal says "no questions left on the page" above "Questions 1": once, in the full run.** Leaf's turn-end check had made Claude's offer to push a question. [Picture](pictures/5-terminal-contradicts-page.jpg).
   *Change:* `src/leaf/agents/turn-end-check.md:24` should leave out optional offers of further work.

7. **A comment about `..` was titled "Ellipsis removal during search": once.**
   *Change:* `src/leaf/agents/thread_titles.py:108` should say to keep symbols and code as written.

## Leave alone

Overlapping comments, a changed pick and a reload all worked; every wait over 10 seconds showed progress.
The finished page was true for a colleague, with [real before/after pictures](pictures/6-real-before-after.jpg).

## This machine's fault

uv's and Bun's sites were refused, so I installed both from PyPI and npm, off the clock. "Auto-update failed" showed throughout. No browser opened by itself. The project's tests couldn't be rerun.
The stray "c" in pictures 3 and 4 is my tool's.
