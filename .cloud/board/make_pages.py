"""Write the two invented pages: 30 cards to sort, and cards that stand for questions."""

import pathlib

HERE = pathlib.Path(__file__).parent
TOPICS = """Seed shelf labels|Half the jars lost their labels in the damp. Reprint them on the plastic stock and note the year.
Hose reel bracket|The bracket by the south tap has two screws left. It holds while nobody pulls hard.
Compost thermometer|The dial sticks at forty. A new one costs less than the time spent tapping it.
Cold frame hinge|The lid slams in wind. A stay on each side would hold it at three heights.
Bird netting|The net over the currants has a hole by the post, and the blackbirds have found it.
Path edging|The bricks along the north path have lifted over the winter, and the barrow catches on them.
Water butt tap|It drips a litre an hour, which empties the butt in a dry week.
Tool sharpening|The hoes and both loppers are blunt. The mobile sharpener comes on the second Thursday.
Greenhouse glass|Two panes on the west side are cracked but still whole. Order them cut to size.
Bean poles|We are nine short for the second sowing. Hazel from the wood is free if someone cuts it.
Shed roof felt|The felt has split over the workbench. A patch would last this year and no longer.
Rhubarb crowns|Divide the oldest two while they are dormant, and give the spare crowns to plot nine.
Slug traps|The ferric pellets ran out in May. Decide whether to buy more or go back to beer.
Wheelbarrow tyre|It goes flat overnight. A solid tyre fits the same axle and costs eighteen pounds.
Noticeboard|The door has swollen shut. The rota inside is from August, and nobody can change it.
Strawberry runners|Pot up the strongest thirty before the first frost and bin the rest.
Gate latch|It opens by itself in an east wind, and the deer have been in twice.
Lawn edge|The half-moon edger is missing. Plot four may have borrowed it in the spring.
Potato store|The sacks touch the wall and draw damp. Lift them onto the old pallets.
Pond pump|It hums and moves nothing. The filter is clear, so the impeller is the likely fault.
Apple grafts|Three of the five took. Mark them now, while the leaves still show which is which.
Kettle|The one in the hut trips the breaker. Until it goes, nobody can run the heater too.
Fleece rolls|Mice have nested in the wide roll. Keep the good half in a lidded bin.
Onion sets|The red ones sold out last year by February, so order in the first week of January.
Tap signs|New members can't tell the drinking tap from the pond feed. Two signs would do.
Leaf mould bays|The third bay is full and the first is ready to use. Empty it onto the rose bed.
Key safe|The code has not changed in four years, and at least a dozen former members know it.
First aid box|The eyewash went out of date in June, and there are no plasters left.
Raised bed boards|The boards on bed six have rotted through at the corners and lean outward.
Bee hotel|It faces north, which is why nothing lives in it. Move it to the shed's sunny side."""
CARDS = [line.split("|") for line in TOPICS.splitlines()]
assert len(CARDS) == 30


def page(title: str, body: str) -> str:
    return f"""<!doctype html>
<html lang="en">
  <head>
    <title>{title}</title>
    <meta name="description" content="An invented page for trying a board." />
  </head>
  <body>
    <main>
{body}
    </main>
  </body>
</html>
"""


def card(number: int, extra: str = "") -> str:
    title, text = CARDS[number]
    return (
        f'<lf-card id="c{number + 1}" label="{title}"{extra}>'
        f"<strong>{title}</strong> {text}</lf-card>"
    )


columns = [("now", "This week"), ("next", "This season"), ("later", "Another year")]
board = "\n".join(
    f'<lf-column id="col-{key}" label="{label}">\n'
    + "\n".join(card(number) for number in range(place * 10, place * 10 + 10))
    + "\n</lf-column>"
    for place, (key, label) in enumerate(columns)
)
(HERE / "sort.html").write_text(
    page(
        "Allotment jobs",
        f"""<h1>Allotment jobs</h1>
<p id="lede">Thirty jobs came out of the walk round on Sunday. Put each where you think it belongs.
See <a id="before" href="#after-board">what happens next</a>.</p>
<section id="jobs"><h2>The jobs</h2>
<lf-board id="board">
{board}
</lf-board>
</section>
<section id="after-board"><h2>What happens next</h2>
<p>The first column goes on the rota on Friday. <a id="after" href="#lede">Back to the top</a>.</p>
<p>{"The rota has six slots on a Saturday and four on a Sunday. " * 14}</p>
<p>{"Anything that needs money goes to the committee first. " * 14}</p>
</section>""",
    )
)

answers = [("now", "This week"), ("next", "This season"), ("later", "Another year")]
questions = "\n".join(
    f"""<lf-group id="q{number + 1}"><h3>{title}: when?</h3><p>{text}</p>
<lf-options id="when{number + 1}">
"""
    + "\n".join(
        f'<lf-option id="when{number + 1}-{key}" value="{key}">{label}</lf-option>'
        for key, label in answers
    )
    + "\n</lf-options></lf-group>"
    for number, (title, text) in enumerate(CARDS[:12])
)
shown = "\n".join(card(number, f' for="when{number + 1}"') for number in range(12))
(HERE / "answers.html").write_text(
    page(
        "When to do each job",
        f"""<h1>When to do each job</h1>
<p id="lede">Twelve jobs need a date. Answer each below, or sort them all on <a id="to-plan" href="#plan">the board</a>.</p>
<section id="questions"><h2>The questions</h2>
{questions}
</section>
<section id="plan-part"><h2>The plan</h2>
<lf-board id="plan">
<lf-column id="plan-open" label="Undecided">
{shown}
</lf-column>
"""
        + "\n".join(
            f'<lf-column id="plan-{key}" label="{label}" value="{key}"></lf-column>'
            for key, label in answers
        )
        + f"""
</lf-board>
</section>
<section id="after-board"><h2>What happens next</h2>
<p>The first column goes on the rota on Friday. <a id="after" href="#lede">Back to the top</a>.</p>
<p>{"The rota has six slots on a Saturday and four on a Sunday. " * 14}</p>
</section>""",
    )
)

# A short board with a field beside it, everything in one window, for what comes straight after a drop.
short = "\n".join(
    f'<lf-column id="col-{key}" label="{label}">\n'
    + "\n".join(card(place * 10 + n) for n in range(3))
    + "\n</lf-column>"
    for place, (key, label) in enumerate(columns)
)
(HERE / "race.html").write_text(
    page(
        "Allotment jobs, short",
        f"""<h1>Allotment jobs</h1>
<p><label>A note to the committee <input id="notes" size="40"></label> <a id="before" href="#after-board">what happens next</a></p>
<lf-board id="board">
{short}
</lf-board>
<section id="after-board"><h2>What happens next</h2><p>The first column goes on the rota on Friday. <a id="after" href="#board">Back</a>.</p></section>""",
    )
)

# A board that mixes cards standing for questions with plain ones, to judge the linked title beside plain bold.
mixed_questions = "\n".join(
    f"""<lf-group id="q{number + 1}"><h3>{CARDS[number][0]}: when?</h3><p>{CARDS[number][1]}</p>
<lf-options id="when{number + 1}">
"""
    + "\n".join(f'<lf-option id="when{number + 1}-{key}" value="{key}">{label}</lf-option>' for key, label in answers)
    + "\n</lf-options></lf-group>"
    for number in (0, 2, 5)
)
mixed_cards = "\n".join(card(n, f' for="when{n + 1}"' if n in (0, 2, 5) else "") for n in range(7))
(HERE / "mixed.html").write_text(
    page(
        "Jobs and open questions",
        f"""<h1>Jobs and open questions</h1>
<section id="plan-part"><h2>The plan</h2>
<lf-board id="plan">
<lf-column id="plan-open" label="Undecided">
{mixed_cards}
</lf-column>
"""
        + "\n".join(
            f'<lf-column id="plan-{key}" label="{label}" value="{key}">'
            + (card(20 + i) + card(23 + i))
            + "</lf-column>"
            for i, (key, label) in enumerate(answers)
        )
        + f"""
</lf-board></section>
<section id="questions"><h2>The questions</h2>
{mixed_questions}
</section>""",
    )
)

# One long column beside four empty ones, as a backlog not yet sorted.
(HERE / "long.html").write_text(
    page(
        "A backlog to sort",
        "<h1>A backlog to sort</h1><lf-board id=\"board\">\n<lf-column id=\"col-0\" label=\"Backlog\">\n"
        + "\n".join(card(n) for n in range(30))
        + "</lf-column>\n"
        + "\n".join(f'<lf-column id="col-{n}" label="{label}"></lf-column>' for n, label in enumerate(("Now", "Next", "Later", "Never"), 1))
        + "</lf-board>",
    )
)
