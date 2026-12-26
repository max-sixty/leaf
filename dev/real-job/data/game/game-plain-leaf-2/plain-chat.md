### Person, 0 s after the request

test.csv is our test of moving the first forced wait from level 30 to level 40. Should we ship level 40?

### Agent, 17 s after the request

**No, keep the first wait at level 30.** Day-7 retention was lower with the wait at level 40, and nothing else in the file improved enough to offset it.

| | Level 30 (44,700 players) | Level 40 (45,489 players) | Difference (95% CI) | p |
|---|---|---|---|---|
| **Day-7 retention** | 19.02% | 18.20% | **−0.82 pts** (−1.33 to −0.31) | 0.002 |
| Day-1 retention | 44.82% | 44.23% | −0.59 pts (−1.24 to +0.06) | 0.07 |
| Average rounds played* | 51.3 | 51.3 | −0.04 (−1.4 to +1.3) | not significant |

*Excludes one level 30 player with 49,854 rounds, which is almost certainly a bot or logging error. The next highest is 2,961.*

At these rates, level 40 would lose about 8 day-7 players per 1,000 installs, a relative drop of about 4%. Day-1 retention points the same way, but isn't conclusive on its own.

**Check the assignment split before treating the size of the loss as exact.** If this was meant to be a 50/50 split, level 40 has 789 more players than level 30. A gap that large would happen by chance only about 0.9% of the time, so there may be a problem with assignment or logging.

As a stress test, I assumed those 789 extra players were all people who didn't return on day 7, and removed them. Level 40 still trails by about 0.5 points, though that is only borderline significant (p ≈ 0.055). So the imbalance could shrink the loss, but this scenario doesn't turn it into a win for level 40.

**What the file can't tell you:**
- **Revenue:** there is no purchase or ad data. If the reason for moving the wait was monetization, check that separately. It would need to outweigh the retention loss.
- **Long-term effects:** nothing here goes past day 7.

I'd keep level 30 and have someone look into the uneven split, especially before reusing the same assignment setup for another test.

### Person, 30 s after the request

Before I repeat the -0.82 pts on day 7: what are the raw counts behind it, returned / total for each group?

### Agent, 34 s after the request

| Group | Returned on day 7 | Total players | Rate |
|---|---|---|---|
| Level 30 | 8,502 | 44,700 | 19.02% |
| Level 40 | 8,279 | 45,489 | 18.20% |

The difference is 18.20% − 19.02% = **−0.82 percentage points**. I got the returned counts by multiplying the four-decimal rates from my earlier run by the group totals, which is precise enough to pin down the exact whole number in each group.

When you repeat it, say "points", not "0.82%", because the relative drop is about 4.3%. It's also worth mentioning the uneven split (44,700 vs 45,489), since it makes the exact size of the loss less certain.

### Person, 43 s after the request

Day-1, -0.59 pts: is that one real?

### Agent, 45 s after the request

**Not established.** The day-1 drop could plausibly be chance: p = 0.07, and the 95% CI runs from −1.24 to +0.06 points, so it just includes zero. That doesn't show there's no effect either. The data fit anything from a drop of about 1.2 points to essentially no change.

The uneven split makes it shakier still, because a gap this small could easily be created or hidden by an assignment or logging problem.

If you're repeating it, I'd say: "Day-1 retention was also slightly lower, but the difference wasn't statistically significant." Rest the case for level 30 on day 7, where the evidence is much stronger.

### Person, 50 s after the request

What if we look only at people who played at least 30 rounds?

### Agent, 55 s after the request

That cut doesn't change the answer: level 40 still shows no advantage, and the day-7 gap is about the same size but no longer statistically significant.

| Players with 30+ rounds | Level 30 (16,656) | Level 40 (16,613) | Difference (95% CI) | p |
|---|---|---|---|---|
| Day-7 retention | 43.88% | 43.00% | −0.87 pts (−1.94 to +0.19) | 0.11 |
| Day-1 retention | 80.10% | 80.18% | +0.09 pts (−0.77 to +0.94) | 0.84 |

The day-7 result loses significance mainly because this group has only about a third of the players, so the uncertainty is roughly twice as wide. It isn't evidence that the drop went away.

I also wouldn't base the decision on this cut. The idea makes sense, since players who never get near level 30 can't be affected by the wait. But rounds played is counted after the test starts, so the wait itself can influence who gets to 30 rounds. In fact, 37.3% of the level 30 group got there versus 36.5% of the level 40 group, so the two filtered groups may no longer be comparable. Rounds played also isn't the same as level reached, since players can replay a level they failed.

A cleaner version would compare only players who **reached level 30**, counted from the moment they got there. Up to that point both groups have had the same experience, so the comparison stays fair. That needs level-progress data, which isn't in this file. Until then, the all-player result is the one to use: −0.82 points on day 7.

### Person, 62 s after the request

We're keeping the wait at level 30, since day-7 retention dropped 0.82 points at level 40 and nothing made up for it. I'll get someone to look at the uneven split and check revenue before we reuse this setup.

### Agent, 65 s after the request

That's the right call, and your summary matches the data. One wording tweak if you're sending it on: "nothing **in this data** made up for it", since revenue hasn't been checked yet.

For whoever looks at the split, these are the places I'd start:
- **Intended ratio:** confirm the test was actually set to 50/50. If it wasn't, the imbalance may not be a problem at all.
- **Missing players:** check whether level 30 players were dropped somewhere, such as by crashes, logging failures, or filtering before the export.
- **When it appears:** compare the split by install date, platform, and app version. A gap concentrated in one of them usually points to the cause.

For revenue, compare average revenue per player across **everyone assigned** to each group, not just those who paid or reached the wait. If it comes out clearly higher at level 40, it's worth reopening the decision.
