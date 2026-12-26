### Person, 0 s after the request

hotels.csv is every booking at our two hotels. Why do so many get cancelled, and what should we change first? Use Leaf.

### Agent, 51 s after the request

The main answer is in hand: online travel agent bookings made well ahead are the largest source. I'm checking a few figures before I draft the page.

### Agent, 109 s after the request

My chart-data step overwrote the page source because of a variable name clash. I'll recover the source from this session's log.

### Agent, 160 s after the request

The page is checked and live, so here's the handover.

**Why so many cancel:** the biggest source is rooms booked through online travel agents more than 30 days ahead, usually with no deposit. 44% of those are cancelled, making up 16,421 of your 44,224 cancellations.

**What to change first:** I'd trial a deposit on those bookings at the City Hotel. Your data shows where cancellations come from, but can't prove a deposit would stop them. The page shows how many bookings you could lose before it backfires.

The evidence is here: http://127.0.0.1:42691/…/?t=…

It asks you two things:
1. **Which change should we trial?** Once you pick, I'll write the trial plan on the page.
2. **Did you collect the money on cancelled "non-refundable" bookings?** They account for another 14,494 cancellations, mostly what look like blocks of rooms held by agents and groups. If you generally let them go, enforcing those terms could come before the deposit trial.

About a quarter of the file's rows are exact repeats. Removing them barely changes the online result (43%), but sharply shrinks the non-refundable group.
