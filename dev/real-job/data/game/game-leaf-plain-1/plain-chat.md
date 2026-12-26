### Person, 0 s after the request

test.csv is our test of moving the first forced wait from level 30 to level 40. Should we ship level 40?

### Agent, 23 s after the request

**No, keep the wait at level 30.** Nothing in this test favours level 40, and day-7 retention came out worse. However, the test has a possible assignment problem, so I wouldn't treat the exact size of the loss as settled.

| | Level 30 (44,700 players) | Level 40 (45,489 players) | Difference (95% CI) | p |
|---|---|---|---|---|
| Day-1 retention | 44.82% | 44.23% | -0.59 pp (-1.24 to +0.06) | 0.074 |
| **Day-7 retention** | **19.02%** | **18.20%** | **-0.82 pp (-1.33 to -0.31)** | **0.002** |
| Average rounds played, capped at 500 per player | 49.2 | 48.9 | -0.3 (-1.4 to +0.8) | not significant |

At face value, level 40 loses about 8 day-7 players per 1,000 installs, a relative drop of about 4%. I capped rounds because one level-30 player logged 49,854, which distorts the raw average.

**Why the size of the loss is uncertain**
- **The groups are uneven:** level 40 has 789 more players. If you intended a 50/50 split, a gap that large would happen by chance only about 0.9% of the time.
- **They differ before the wait could matter:** 46.4% of the level-30 group played at least 20 rounds, against 45.5% for level 40 (p = 0.006). Nobody can reach level 30 in under 20 rounds, assuming each level takes at least one round. The wait itself shouldn't cause that gap, so level 40 may have received slightly less engaged players.
- **This could explain part of the loss:** if the 789 extra players were all people who never came back on day 7, removing them shrinks the loss to about 0.5 pp (p ≈ 0.06). That is a rough stress test, but level 40 still doesn't come out ahead.

**Before you rerun it or call level 40 harmful**
1. Check the intended split, and how players were assigned and logged. Look for lost level-30 records or duplicate or bot installs in level 40.
2. If you rerun, assign players when they reach level 30. Only about 37% of players logged 30 or more rounds, so most of this sample probably never saw a difference.
3. Bring in revenue data. This file has no purchases or ad views, so a revenue gain from level 40 is the one thing that could change the recommendation.

### Person, 32 s after the request

day-1 retention, -0.59 pp: is that one real?

### Agent, 39 s after the request

**Can't tell, and I wouldn't count it as evidence against level 40.** The 95% CI runs from -1.24 to +0.06 pp, so it includes zero (p = 0.074). A gap at least this big would turn up about 7% of the time even if the wait's position made no difference.

There are also signs that it may come from the uneven groups, not the wait:

- **No gap where the wait could matter:** among players with 30 or more rounds, day-1 retention was 80.10% for level 30 and 80.18% for level 40. This is only a rough check, because rounds are counted after assignment and aren't the same as levels.
- **It's sensitive to the assignment problem:** if level 40's 789 extra players were all people who didn't come back on day 1, removing them turns the gap into about +0.2 pp in level 40's favour. That's a worst-case assumption, but it shows the imbalance alone could account for the whole difference.

This doesn't prove there's no effect: a real drop of up to about 1.2 pp is still consistent with the data.

The recommendation to stay at level 30 doesn't change. It rests on the stronger day-7 result, with the same assignment caveat, and on the lack of any measured benefit from level 40.

### Person, 45 s after the request

What if we look only at people who played at least 30 rounds?

### Agent, 56 s after the request

**The day-7 loss is still there, but it's no longer statistically clear.**

| 30+ rounds | Level 30 (16,656 players) | Level 40 (16,613 players) | Difference (95% CI) | p |
|---|---|---|---|---|
| Day-1 retention | 80.10% | 80.18% | +0.09 pp (-0.77 to +0.94) | 0.84 |
| Day-7 retention | 43.88% | 43.00% | -0.87 pp (-1.94 to +0.19) | 0.11 |

**This weakens the case that level 40 does harm.** If the wait caused the full 0.82 pp day-7 loss, it should be concentrated in these players, at roughly -2.2 pp, because they're only 37% of the sample. We see -0.87 pp, which accounts for only about 0.3 pp of the overall loss. The rest comes from level 40 having fewer players who reached 30 rounds, and from lower retention among those who didn't. The wait shouldn't cause either of those, so they point to uneven groups or chance.

**How far to trust this cut**
- **The cutoff is reasonable:** if each level takes at least one round, players reach 30 rounds before or around when they meet the level-30 wait. The wait should therefore have little influence on who is included.
- **It's still imperfect:** rounds include replays, so some of these players never reached level 30, which dilutes any real effect. Filtering also doesn't fix a faulty assignment.
- **Don't raise the cutoff to 40:** that shows a bigger loss (-1.78 pp, p = 0.003), but the level-30 wait can affect who gets to 40 rounds, so the comparison is biased.

**I'd still keep level 30**, but because level 40 shows no benefit, not because it's proven harmful. I'd now put less weight on the overall day-7 result than I did at first. To settle it, rerun the test with players assigned when they actually reach level 30.

### Person, 65 s after the request

We're keeping the first wait at level 30 and I'll tell the team today that level 40 isn't shipping, because it shows no benefit rather than because it's proven harmful. I'll get someone to check the assignment, and any rerun will assign players when they reach level 30 and track revenue.

### Agent, 68 s after the request

That matches the evidence, and "no benefit shown, harm not proven" is the right way to put it to the team.

If someone asks about the 0.82 pp day-7 drop, you can say that level 40 did look worse overall, but the groups already differed before the wait could matter, so we can't say how much of the drop it caused.

For the rerun, work out the sample size before starting. Only players who reach level 30 will count, so it will fill more slowly than this test did. This test's 30+ round groups, about 16,600 players each, could only pin down day-7 retention to about ±1.1 pp. Halving that margin takes roughly four times as many players, and revenue is usually noisier than retention, so it may need more still.
