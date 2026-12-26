### Person, 0 s after the request

test.csv is our test of moving the first forced wait from level 30 to level 40. Should we ship level 40? Use Leaf.

### Agent, 20 s after the request

The result is clear: day-7 retention falls. There is also an arm-size imbalance, so I'll test the answer against it and look up the widgets for the page.

### Agent, 97 s after the request

No, I'd keep the first wait at level 30. With level 40, day-7 retention fell from 19.02% to 18.20%, about 8 fewer returning players per 1,000 installs, and that's unlikely to be chance (p = 0.002). Day-1 retention and rounds played didn't improve either.

The evidence and the decision are on this page: http://127.0.0.1:42325/…/?t=…

Before you rely on it:
- **Uneven groups:** level 40 has 789 more players than level 30. If you meant a 50/50 split, that's unlikely to be chance, so check how players were assigned. Even if I assume the extra 789 were stray records who never came back, level 40 still trails, though the loss becomes borderline (p = 0.06).
- **No revenue data:** the file can't show whether level 40 earned more.

Pick on the page whether to keep level 30, move to level 40, or keep level 30 and test again. If you choose a new test, I'll write the plan there.

### Agent, 204 s after the request

I answered your day-1 question in its thread: the data can't settle whether that drop is real, so I wouldn't weigh it either way. I also added a line on how sensitive day 1 is to the uneven groups.

My advice to keep level 30 rests on day 7 and hasn't changed. The decision is still open for you on the page: http://127.0.0.1:42325/…/?t=…

### Person, 212 s after the request

What if we look only at people who played at least 30 rounds?

### Agent, 222 s after the request

Checking this group, and whether the filter itself is fair, since the wait could affect who gets to 30 rounds.

### Agent, 254 s after the request

Level 40 still trails on day 7, but the evidence is weaker. Among players with 30 or more rounds, day-7 retention was 43.88% with level 30 and 43.00% with level 40. That 0.87-point drop could be chance (p = 0.11, 95% interval −1.94 to +0.19). Day 1 shows no difference.

- **It's a sensible filter:** if each level takes at least one round, players under 30 rounds never got far enough for the versions to differ. A cutoff of 40 or 50 makes the loss look bigger, but isn't fair because the level-30 wait has already affected who keeps playing.
- **It narrows down the uneven groups:** with 30 or more rounds, the groups are nearly equal (16,656 and 16,613). All the extra level-40 players are below 30 rounds, where the wait shouldn't matter. That points to an assignment or logging problem, so it's worth checking.

I'd still keep level 30, because nothing here shows a gain from moving. But I'd now say the evidence leans against level 40 rather than settling it. If revenue could change your mind, a clean retest is more worthwhile than I first suggested.

I've added this comparison to the page and softened the recommendation there. The decision is still open: http://127.0.0.1:42325/…/?t=…

### Person, 284 s after the request

I'm keeping the first wait at level 30 and telling the team today we won't ship level 40. Before anyone reruns it I'll have someone check how players were assigned, and any retest has to include revenue.

### Agent, 321 s after the request

The page now opens with your decision: the first wait stays at level 30, and level 40 won't ship. Your two conditions for any retest are right below it: check how players were assigned first, and include revenue. Nothing on the page is waiting on you: http://127.0.0.1:42325/…/?t=…

- **For the team:** say the evidence leans against level 40, not that the test proved it worse. Day-7 retention was 0.82 points lower across all players, but the uneven groups make the exact size uncertain.
- **For whoever checks assignment:** start with players under 30 rounds. Level 40 has 832 more of them than level 30, a gap the wait shouldn't cause. The page says no one is named for this yet.

The link only opens on this computer. If you want to send the page to the team, I can export it as a single file.
