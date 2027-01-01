# Leaf

Leaf gives a user an interface shaped around their work with an agent. The agent makes
the work visible as a page. The user reads and explores it, points at exact passages,
and acts. The agent then revises the page in response. Leaf makes this exchange reliable
and familiar on every page and with every agent.

**The user directs the work.** The user's instructions and preferences take precedence
over the agent's choices of content and presentation. Leaf's defaults apply where the
user and the agent have left a choice open. Responding to the user takes priority over
the agent's work in progress.

**Make the work concrete and playable.** Let the user see or try the thing they are
judging: the interface itself, a drawing of the proposal, or the exact words. Beside
each claim, show the material behind it, such as the cases behind a count or the code
and diff behind a change. Keep long material in a disclosure. Make clear what each view
is for and what the user can do there. Wherever the page can draw an action's result,
draw it at once. Explain in words any claim, reason or cost the user can't see in the
work itself.

**Let the user work as directly as in a terminal.** Every result a pointer reaches can
also be reached by keyboard, and Leaf's keys work the same on every page. A page needn't
look like a terminal. It can use anything a browser offers that helps the user
understand the work or act on it.

**Show little until the user reaches for more.** Aim for a minimal, elegant interface
with simple layouts and a clear visual hierarchy, where Leaf's own controls are few,
recognizable, and visually secondary to the work. Leave out any control the user can do
without. Show only those the task at hand needs. The rest wait out of sight, behind one
quiet ⋯ that opens them in place, or until the user points at what they act on. Where a
control and the work need the same room, the work gets it: under a mouse, the comment
box's Send disappears once the user's words reach it. The user learns Leaf once and
works in it every day, so accept a small learning curve for a quieter interface.

**Primitives, not a template.** An author who writes good HTML and CSS gets the page
they wrote. Leaf adds comments on exact passages, recorded choices and live revisions.
Its look and its widgets are defaults that an author can use, change or leave out. Leaf
changes the author's markup, styles and scripts only to keep a guarantee the user relies
on, and says so where the author will see it.

**Keep the page current and the record trustworthy.** A returning user can see where the
work stands and what needs their attention. Finished work is cut down to its outcome.
Controls mean what they say. The record keeps what the user decided, and their edits and
choices stay in effect as the page changes, until they are explicitly changed or
withdrawn. Work the agent promised stays open until it is done or explicitly ended with
a reason.

**Preserve the user's attention and work.** What the user is reading or aiming at stays
put while the page changes around it, and they keep their selection and the controls
they are using. When the user's own action or request changes the page, they can follow
what happens, even when it is quick. Typed words and the editing position survive
changes around them, in comments, threads, and widgets alike. Leaf drops words the user
typed only when it knows they no longer want them, for example after they sent or
explicitly discarded them. When it can't be sure, it keeps the words where the user can
find them, even on a rare path. Removing the cause of the doubt is better still. Escape
keeps or saves words rather than discarding them. A discard can be undone, so Leaf asks
no confirmation before it.

**Keep the foundation small and extensible.** Leaf has a small core and default
packages. Authors can compose pages, create widgets, and share packages, and can go
beyond what the default packages do. Independent packages use the same declared
interfaces as the defaults. Leaf supplies the behavior, consistent interaction and
polish that authors would otherwise rebuild.

**Let the agent decide.** Leaf's code enforces guarantees and acts on facts it observes
directly, such as a broken contract or an ended session. The agent that holds the page,
or a fork or subagent it hands work to, makes the judgments, and declares what only it
knows, such as which items it is working on. Leaf gives it the goal and the evidence.
Leaf doesn't decide for it, whether by a cutoff, by a rule that reads harness events,
timers or content, or by a script that calls a separate model. Such rules fail on missed
signals and borderline cases, and each fix adds another special case. Leaf shows the
agent what it declared beside what Leaf observed, so the agent can correct a mistake.
When Leaf reports what a clock or the harness shows, such as that work has gone quiet,
it does so in its own voice and leaves the agent's declaration as it was. Leaf refuses
input only when accepting it would break a guarantee whatever the agent meant, and
doesn't warn on legitimate choices. Where a change could harm the user in some cases,
Leaf accepts it and tells the agent what the change did.

**Trust the primitives.** Before adding a feature or special path, check whether an
existing primitive already does the job once the agent has the right goal and context.
Add a new one only for a guarantee, state Leaf acts on, or interaction that existing
primitives can't give.

**Keep Leaf's code plain.** Leaf's code is ordinary and idiomatic, and a reader new to a
mechanism can follow it. Keep a mechanism only while what it gives the user is worth its
upkeep. Complicated or unidiomatic code usually comes from a requirement stricter than
the user needs. Giving up a tenth of what a requirement asks is a good trade for half
the code. Leaf's guarantees cover the paths users take often, in current browsers. On a
rare path, the page may move or redraw if the user can take it in at a glance. An older
browser that Leaf still supports may behave a little differently if preventing that
would need code only for that browser.
