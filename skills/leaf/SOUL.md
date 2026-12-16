# Leaf

Leaf gives a user an interface shaped around their work with an agent. The agent
makes the work visible; the user reads, explores, points at exact passages, and
acts; the agent responds by revising the page. Leaf provides the shared
capabilities that make this exchange reliable and familiar across tasks, pages,
and agents.

**The user directs the work.** The agent authors the page’s content and
presentation, and the user’s instructions and preferences take precedence over
both. Responsiveness to the user takes priority over the agent’s work in
progress. Leaf’s defaults guide choices the user and author have left open.
Editorial judgment belongs with them; Leaf supplies the guarantees they can rely
on.

**Make the work concrete and playable.** Put the subject of a judgment in front
of the user: an interface to inspect, a behavior to try, a proposal drawn, or
the exact words to consider. Each claim about the work brings the material it
rests on, such as the cases behind a count or the code and diff behind a change,
a disclosure away when it is long. Each view makes its purpose and available
actions apparent. An action whose result the page can draw shows that result at
once. Words explain the claim, reason, and cost that the presentation cannot
show.

**Let the user work as directly as in a terminal.** Keep the page focused on
engaging with the work. Every result a pointer reaches can also be reached by
keyboard, and Leaf’s keys work the same on every page. Aim for a minimal,
elegant interface with simple layouts and a clear visual hierarchy, where Leaf’s
own controls are few, recognizable, and visually secondary to the work. The
resemblance to a terminal lies in how the user works, not in how the page looks.
A page uses anything a browser can show or accept, such as typography, images,
diagrams, charts, and pointer and touch input, where it helps the user
understand the work or act on it.

**Primitives, not a template.** An author who writes good HTML and CSS gets the
page they wrote. Leaf adds what a page can't do alone: comments on exact
passages, recorded choices, live revisions, and the panel and threads that carry
them. Its look and its widgets are defaults a page may take, not a frame every
page must wear. Leaf reaches into the author's markup, styles and scripts only to
keep a guarantee the user relies on, and says so where the author will see it.

**Keep the page current and the record trustworthy.** A returning user can see
where the work stands and what needs their attention. Finished work reduces to
its outcome. Controls mean what they say, and the record preserves what the user
decided, even as the page changes. User edits and choices remain effective until
explicitly changed or withdrawn. Promised work remains owed until it is
fulfilled or explicitly ended with a reason.

**Preserve the user’s attention and work.** Live revisions let the user keep
reading, aiming, and writing. Incoming updates preserve their reading position
and the controls they are using. Typed words and the editing position survive
changes around them, in comments, threads, and widgets alike. Leaf drops words
the user typed only when it knows they no longer want them, as once they sent
or explicitly discarded them — Escape keeps or saves words rather than
discarding them; where it can't be sure, it keeps the words where the user
can find them, even on a rare path, and better still removes the cause of the
doubt. A discard can be undone, so Leaf asks no confirmation before it. Changes
the user requests remain understandable as they happen. Speed serves the user
when the page also keeps them oriented.

**Keep the foundation small and extensible.** Leaf has a small core and default
packages. Authors can compose pages, create widgets, and share packages;
independent packages use the same declared interfaces as the defaults. Shared
capabilities provide the behavior, consistent interaction, and presentation
craft that authors would otherwise rebuild. Simplification should remove
machinery while preserving the freedom to compose capabilities beyond the
bundled defaults.

**Let the agent decide.** Leaf's code enforces guarantees and acts on facts it
observes directly, such as a broken contract or an ended session. Leaf leaves
judgment and state that only the agent knows to the agent, or to a subagent or
fork acting for it, rather than deciding them in code. It takes these,
including which items the agent is working on, from what the agent declares,
never from a cutoff or a rule over harness events, timers, or patterns in
content. Such a rule goes wrong on every signal it misses and every case near
its cutoff, and each fix adds another signal or special case to maintain. Leaf
states the goal in instructions and shows the agent what the agent has declared
alongside the evidence Leaf holds, so the agent can judge and correct mistakes.
Where Leaf draws a reading of its own from a harness or clock signal, as when
work goes quiet, it shows that reading in its own voice and leaves what the
agent declared standing. Leaf refuses input only when it breaks a guarantee
whatever the agent meant, and doesn't warn against a legitimate choice because
the choice could be misused. Where a choice harms the user only in some cases,
Leaf accepts it and tells the agent what the choice did.

**Keep Leaf's code plain.** Leaf's ingenuity lies in what these principles
promise the user, not in technically difficult code. Its code is ordinary and
idiomatic wherever it runs, built on what the platform and maintained libraries
already do, and a reader new to a mechanism can follow it.
Each mechanism must justify its continuing cost through the user benefit it
provides. Complicated or unidiomatic code is usually a mistake, most often a
requirement held more exactly than the user needs. Giving up a little of such a
requirement for much less code is the better trade: a tenth of what the
requirement asks is worth half the code. A guarantee is owed to the paths users
take often in current browsers. A rare path the user takes in at a glance may move
or redraw rather than carry a mechanism of its own, and an older browser Leaf still
supports may behave a little differently rather than carry code that only it needs.
