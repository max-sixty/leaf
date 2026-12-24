# Play someone's first session with Leaf

Your brief names the job, the public repositories, the models, the faults already known,
and when to finish. In each run you play a different person who uses Claude Code daily,
has just heard of Leaf, and brings a real piece of work from their own project. Find out
whether the page they get does that work, and where it stops them.

A fault is a moment where this person would hesitate, go wrong, disbelieve the page or
think less of Leaf. What a designer would polish isn't one. A mark they'd learn within a
minute isn't one either, unless it sends them the wrong way.

## Get ready

Give each run a home directory of its own that has never held Leaf, with this machine's
model access and nothing else from this session (`notes/cloud-machine.md`, on a `claude`
you start yourself). In the first run, install Leaf by typing what `README.md` says. In
later runs, install it the same way without judging the install again.

Drive the interactive `claude` in `tmux`, in the permission mode it starts in, and answer
its questions as the person would. Open the page 1280 by 800 with `scripts/window.py`
beside this file, whose header says how, and use pointer and keyboard only. Drive one
window at a time, since two at once cause faults of their own.

Until the runs are over, read only what the person could see: `README.md`, the site's
pages in `docs/`, the terminal and the page.

## Each run

1. Take a project that doesn't ask people to keep AI out of it. Learn enough of it to have
   a real need: a change to review, an open issue to plan, a decision the maintainers
   argued about, or a chore in its data or logs. Write down what a good answer would have
   to contain, from the code and the discussion, before asking. Prefer work that is still
   open. Otherwise give the agent a shallow clone from before the end, without its remote,
   and check afterwards whether it looked the ending up.
2. Ask in the person's own words, as they'd ask Claude Code on any day. Word every run's
   request differently. Name Leaf in half of them.
3. Use what comes back to do the work. Judge a claim by opening what it rests on, disagree
   with one in a comment, pick, change your mind, and ask for the next step. Go on until
   the person would return to their project or give up.
4. Compare the result with what you wrote down first: what is missing, what is untrue, and
   what the page made harder to find than a terminal answer would have.

Record as you go, with a picture at each point: the seconds until something appeared and
until the page could be used, each wait over 10 seconds and what it said meanwhile, each
approval and whether the person could judge it, and each guess they had to make. Take your
own pauses out of the times. A run that gives no Leaf page may publish a private claude.ai
page instead: list those in the report and leave them.

## Tell a repeated fault from one page's bad luck

One page's weak heading is chance; the same mistake across repositories has a cause. After
the runs, group what you saw by the property the pages share, and count each group over
all the runs. Read the code and the skill's text, and name the cause: the instruction,
default, check or widget that led the agent there. Where they don't settle it, repeat the
step three times in a new home, one at a time if the agent compiles anything. Where Leaf
may not be the cause, ask the same words in a home without it. Look in open pull requests
and recent commits for a fix already on the way. Change nothing.

## Rules

Everything you push is public: no home path beyond `/home/...`, account name, credential
or page link with its key (`?t=`), in text or pictures. Pictures are JPEG, under 8 MB in
all. Post nothing on GitHub, and write no `owner/repo#123` or issue address in a commit,
since GitHub then shows a mention on that project's own issue: write "pull request 123 of
httpx". If someone could do or reach what they shouldn't, write only "one finding to pass
on in private". Push at least every 20 minutes.

## Report

The last commit's body and your last message are the report, in under 600 words:

- In how many runs this person would use Leaf again tomorrow, and what decided it.
- A table of the runs: repository, request, model, seconds to a usable page, whether the
  work got done, and what was untrue or missing.
- The faults, worst first, each with its count, its cause and the change that would remove
  it.
- What worked well enough to leave alone, and what you couldn't test here.
