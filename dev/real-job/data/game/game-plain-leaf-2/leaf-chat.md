### Person, 0 s after the request

test.csv is our test of moving the first forced wait from level 30 to level 40. Should we ship level 40? Use Leaf.

### Agent, 19 s after the request

The data favours keeping level 30. I'm checking one wrinkle, the uneven group sizes, while I set up the page.

### Agent, 77 s after the request

Fixing the phone table width, then checking the chart and serving.

### Agent, 85 s after the request

No, don't ship level 40; keep the first wait at level 30. Day-7 retention fell from 19.0% to 18.2% with the wait at 40 (p = 0.002), and day-1 retention and rounds played showed no clear gain to offset it.

Two things to know before you rely on this:
- **Uneven groups:** level 40 has 789 more players than level 30, which is unlikely if the split was meant to be 50/50. Ask whoever ran the test about it. It could make the day-7 loss less certain, but it's unlikely to turn it into a win.
- **No revenue data:** the file can't show whether level 40 earns more.

The full results are on the Leaf page, which also asks for your decision: keep 30, rerun the test, or move to 40.

http://127.0.0.1:40801/…/?t=…

### Person, 122 s after the request

Before I repeat the -0.82 pts on day 7: what are the raw counts behind it, returned / total for each group?

### Agent, 126 s after the request

| Group | Returned on day 7 | Total players | Rate |
|---|---|---|---|
| Wait at 30 | 8,502 | 44,700 | 19.02% |
| Wait at 40 | 8,279 | 45,489 | 18.20% |

The difference is −0.82 percentage points, with a 95% interval of −1.33 to −0.31. When you repeat it, say "points" rather than "percent": relative to the level 30 rate, it's a drop of about 4.3%.

These counts include every player in the file. The uneven group sizes are still unexplained, so mention that alongside the number. The Leaf page now also has a question asking whether the split was meant to be 50/50, which you can answer once you've heard from whoever ran the test.

### Agent, 192 s after the request

I answered your comment on the [Leaf page](http://127.0.0.1:40801/…/?t=…): the −0.59 points on day 1 isn't established. It may be real, but this test can't rule out chance (p = 0.074), so rest your case on day 7. The raw day-1 counts are in the thread.

### Person, 201 s after the request

What if we look only at people who played at least 30 rounds?

### Agent, 214 s after the request

Among players with at least 30 rounds, day 7 still leans the same way, but it's no longer conclusive. Day 1 is level:

| 30+ rounds | Wait at 30 | Wait at 40 | Difference | 95% interval | p |
|---|---|---|---|---|---|
| Day 1 | 13,341 / 16,656 (80.1%) | 13,321 / 16,613 (80.2%) | +0.09 pts | −0.77 to +0.94 | 0.84 |
| Day 7 | 7,308 / 16,656 (43.9%) | 7,144 / 16,613 (43.0%) | −0.87 pts | −1.94 to +0.19 | 0.11 |

**I wouldn't use this cut to decide**, for two reasons:
- **It isn't a fair comparison.** Rounds are counted after players join, so where the wait sits can affect who reaches 30. Slightly fewer did with the wait at 40 (36.5% vs 37.3%, p = 0.02), so the two filtered groups may contain different kinds of players.
- **It drops about 63% of the players.** That widens the interval. The day-7 gap is about the same size as before (−0.87 vs −0.82), so losing significance here doesn't mean the loss went away.

Rounds also aren't levels: a player can replay a level, so 30 rounds doesn't mean they reached the wait at level 30.

The recommendation stays the same: keep level 30, based on the comparison of all players. To measure the effect on people who actually reached the wait, you'd need a log of who reached level 30. Everyone up to that point has had the same game, so comparing those players would be fair.

I haven't added this cut to the Leaf page.

### Person, 227 s after the request

We're keeping the wait at level 30, since day-7 retention dropped 0.82 points at level 40 and nothing made up for it. I'll get someone to look at the uneven split and check revenue before we reuse this setup.
