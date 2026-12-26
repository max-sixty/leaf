### Person, 0 s after the request

test.csv is our test of moving the first forced wait from level 30 to level 40. Should we ship level 40?

### Agent, 19 s after the request

**No, keep the gate at level 30.** Moving it to 40 lowered 7-day retention, and nothing else in the file improved enough to offset that.

| | Gate 30 (n=44,700) | Gate 40 (n=45,489) | Difference (95% CI) | p |
|---|---|---|---|---|
| 7-day retention | 19.02% | 18.20% | **−0.82 pts** (−1.33 to −0.31) | 0.002 |
| 1-day retention | 44.82% | 44.23% | −0.59 pts (−1.24 to +0.06) | 0.07 |
| Mean rounds played* | 51.3 | 51.3 | about 0 | not tested |
| Median rounds played | 17 | 16 | −1 | not tested |

*\*Excludes one gate 30 player with 49,854 rounds, which looks like a bot or logging error. Including them raises gate 30's mean to 52.5, but barely changes retention.*

The 7-day loss is about 8 fewer retained players per 1,000 installs, or roughly 4% of those you'd otherwise keep. The 1-day drop is suggestive but not conclusive.

**Check the assignment first:** the groups are more uneven than a 50/50 split should produce (789 more players in gate 40, p ≈ 0.009). If you intended 50/50, some players may have been misassigned or dropped from the logs, which could bias the results.

As a stress test, I added 789 gate 30 players and assumed none of them came back. Gate 30 still led by about 0.5 pts, though that is only borderline significant (p ≈ 0.06). So the imbalance could weaken the case against level 40, but correcting it this way doesn't produce a case for shipping.

**What the file can't tell you:**
- **Revenue:** there is no purchase or ad data. If the gate earns money, compare revenue per install, since level 40 would need a gain there to justify the retention loss.
- **Long-term effects:** nothing is measured past day 7.
- **Why it happened:** the data shows the drop, but not its cause.

I'd keep level 30, have someone check the assignment logs, and pull revenue by group if it's available.

I can also put this on a Leaf page, where your team could comment on each result and on the ship decision.
