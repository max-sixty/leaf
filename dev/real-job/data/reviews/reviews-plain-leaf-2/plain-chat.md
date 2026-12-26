### Person, 0 s after the request

These are our shop's orders, and the reviews customers left. Scores dipped early in 2018. What happened, and is it over?

### Agent, 49 s after the request

**Deliveries slowed down and many orders missed their promised date. That episode is over:** by April 2018, scores were back to about where they were before, and they stayed there through August, when the usable data ends.

| Orders placed in | Average score | Delivered late | Avg. days with carrier |
|---|---|---|---|
| Jun–Oct 2017 | 4.17 | 3% | 8–9 |
| Jan 2018 | 4.04 | 6% | 10.5 |
| Feb 2018 | 3.83 | 14% | 13.4 |
| Mar 2018 | 3.75 | 19% | 13.0 |
| Apr 2018 | 4.16 | 5% | 8.7 |
| May–Aug 2018 | 4.19–4.28 | 1–7% | 5–9 |

"Late" means delivered after the date promised to the customer. The worst stretch was orders placed in the week ending March 4, when 26% arrived late and scores averaged 3.52.

**Why I think it was delivery**
- **Late orders score far lower:** in Feb–Mar, late orders averaged 2.0 and on-time ones 4.2. On-time scores barely moved from January.
- **It accounts for most of the drop:** having more late orders explains about 90% of the fall from January. Against summer 2017, it's about 60%, with the rest mostly slightly lower scores on on-time orders.
- **The delay was with the carrier:** sellers handed parcels over in about 3.5 days, much the same as in January. Time in transit is what grew.
- **Complaints match:** low-score comments about orders not arriving or arriving late rose. Complaints about product quality didn't.

**Where it hit:** most large states got worse, but Rio de Janeiro was hit hardest. About 34% of its orders were late, and its average score fell to 3.2. Rio had 13% of the reviewed orders but 26% of the late ones. It was back to 5% late and a score of 4.03 in April.

There was also an earlier, smaller dip around Black Friday 2017: November orders were 12% late and scored 3.91. Scores had only partly recovered before the February slide, so this could happen again when volume peaks.

**What to watch:** late deliveries crept up to 8–9% for orders placed in the first half of August, even though deliveries were faster than ever. The likely reason is that promised delivery times were cut from about 28 days in June to 15 in August, leaving less slack. Scores held at about 4.15–4.18 in those weeks.

**What the data can't tell me**
- **Why the carriers slowed down:** there's no carrier information in these files. A few customers mention a strike, but too few to prove anything. Your carrier or logistics contact for Rio would be the person to ask.
- **Anything after August 2018:** orders thin out in late August, and only 20 are from September and October. Those few score very low, but none has a recorded delivery, so I wouldn't read them as a new dip.

### Person, 59 s after the request

I'd be repeating the 19% late for March. Can you show me how you got it - counts, what's in and out - so I can check it?

### Agent, 74 s after the request

The 19% holds: **1,328 of the 7,003 delivered orders placed in March 2018 arrived late, or 18.96%.** I recounted it from `orders.csv` with a separate script and got the same figure.

**Counts**

| | Orders |
|---|---|
| Placed March 1–31, 2018 | 7,211 |
| Left out: no delivery date | 208 |
| **Counted: delivered** | **7,003** |
| Arrived before the promised date | 5,507 |
| Arrived on the promised date (counted as on time) | 168 |
| **Arrived after the promised date (late)** | **1,328** |

The 208 left out are 133 shipped, 26 canceled, 23 invoiced, 17 unavailable and 9 processing. Whether each order has a review doesn't matter here.

**The rule:** an order is late if the calendar date in `order_delivered_customer_date` is after the one in `order_estimated_delivery_date`. For example, order `66e4624ae69e7dc89bd50222b59f581f` was promised for April 2 and arrived April 3, so it's late.

**How other definitions change it**

| If you instead... | Late |
|---|---|
| Compare exact timestamps, so same-day arrivals count as late | 21.4% |
| Divide by all 7,211 orders placed | 18.4% |
| Also count the 165 undelivered orders that weren't canceled or unavailable as late | 20.8% |
| Group by month **delivered**, not month placed | 13.2% (898 of 6,825) |

The two most likely to trip you up are the first and last. The promised date is stored as midnight, so a simple timestamp comparison in a spreadsheet gives 21.4%. Someone counting deliveries made in March will get 13.2%.

**To check it in a spreadsheet:** filter `order_purchase_timestamp` to March 2018, drop rows with a blank delivery date, then count rows where `INT(delivered) > INT(estimated)`. Make sure both columns are read as dates.

**Safe wording to repeat:** "Of the orders placed in March 2018 that were delivered, 19% arrived after the promised date."

### Person, 82 s after the request

March 2018 - how much of that month is Rio alone?

### Agent, 98 s after the request

**Rio de Janeiro state accounts for 22% of March's late orders (298 of 1,328), from 12% of its deliveries.** That's a large share for its size, but most of the problem was elsewhere: without Rio, March is still 17% late.

| Orders placed in March 2018 | Delivered | Late | % late | Avg. score |
|---|---|---|---|---|
| Rio de Janeiro state | 864 | 298 | 34.5% | 3.18 |
| All other states | 6,139 | 1,030 | 16.8% | 3.83 |
| **Total** | **7,003** | **1,328** | **19.0%** | **3.75** |

- **Other states also got much worse:** outside Rio, late deliveries went from 4.7% in January to 16.8% in March, then back to 4.5% in April. Rio went from 13.1% to 34.5% to 4.8%.
- **Rio explains little of the score drop:** the overall score fell from 4.04 in January to 3.75 in March. Without Rio, it still fell from 4.08 to 3.83.
- **São Paulo state had nearly as many late orders:** it had 280, but from 2,971 deliveries, so only 9% were late.

**"Rio" here means the state, not the city**, as it did in my first answer. In March, the city wasn't the worst part:

| Within Rio state | Delivered | Late | % late |
|---|---|---|---|
| Rio de Janeiro city | 408 | 81 | 19.9% |
| Rest of the state | 456 | 217 | 47.6% |

So if you ask your carrier about March, ask about the state outside the capital, where nearly half of orders were late. The location is the customer's, and "late" is defined as before.

**Safe wording to repeat:** "Rio de Janeiro state was about an eighth of March's deliveries but more than a fifth of the late ones. Even without it, 17% were late."

### Person, 105 s after the request

Was it the sellers handing parcels over late, or the carrier?

### Agent, 130 s after the request

**It was the carrier, not the sellers. But I missed a second cause earlier: customers were also promised faster delivery in March than in January.**

| Delivered orders, by month placed | Jan 2018 | Mar 2018 | Apr 2018 |
|---|---|---|---|
| Order placed to handed to carrier (avg. days) | 3.6 | 3.3 | 2.8 |
| Carrier to customer (avg. days) | 10.5 | 13.0 | 8.7 |
| With the carrier more than 20 days | 11% | 21% | 8% |
| Delivery time promised (avg. days) | 26.3 | 22.0 | 23.7 |
| **Late** | **5.7%** | **19.0%** | **4.5%** |

**Why not the sellers**
- **They were slightly faster in March:** if they had handed over at January's pace, I estimate about 20% would have been late instead of 19%.
- **Quick handovers were late too:** of orders handed over within two days, 16% arrived late in March, against 4% in January.
- **Few late orders come down to handover:** late orders averaged 4.2 days to handover and on-time ones 3.1. With the carrier, it was 29 days against 9. Only 168 of the 1,328 late orders had a handover slow enough, compared with January's typical 2.4 days, to account for the whole delay.

**How much each cause mattered:** these are what-if estimates, and because the two causes compound, they don't add up neatly.

| March, if... | Late |
|---|---|
| As it happened | 19.0% |
| Carrier times had matched January's | about 10% |
| Promised times had been 4.3 days longer, as in January | about 13% |

So slower carrier delivery was the larger cause, and the shorter promises made it worse. That also strengthens the August warning, when promises were cut to about 15 days.

**What this can't show**
- **Whether sellers met their own deadlines:** these files don't include a ship-by date, so I can only compare how long they took.
- **Where the time was lost:** "with the carrier" is everything between the recorded handover and delivery, including failed delivery attempts or wrong addresses. The files don't say which carrier it was, or why it slowed down.

**Safe wording to repeat:** "Sellers shipped as quickly as usual in March. Parcels spent longer with the carrier, just as we were promising customers faster delivery."

### Person, 138 s after the request

Monday I'll tell the owners the dip was slow carrier delivery on top of tighter promised dates, not sellers, and it was over by April 2018, with the caveat that data stops in August. I'd press the carrier on Rio state outside the capital, and put slack back into the promised dates before the next peak.

### Agent, 158 s after the request

**Your main message holds, but change the Rio point: press the carrier on the whole state, capital included.** I told you to focus outside the capital, and that was wrong. I had only looked at March's late rates, not at carrier times or promised dates by area.

| Rio state, by month placed | Late | Avg. days with carrier | Avg. days promised |
|---|---|---|---|
| **Capital**, Jan | 16% | 14.9 | 27.1 |
| **Capital**, Feb | 35% | 20.1 | 23.5 |
| **Capital**, Mar | 20% | 19.1 | **33.6** |
| **Rest of state**, Jan | 9% | 14.6 | 29.3 |
| **Rest of state**, Feb | 32% | 20.4 | 25.9 |
| **Rest of state**, Mar | 48% | 22.9 | 22.9 |

The carrier was nearly as slow in the capital. Its late rate fell in March mainly because customers there were promised about 10 more days, while the rest of the state was promised less.

**That supports your plan for more slack**, with two refinements:
- **Aim it where it's needed:** by August, São Paulo state's promise was down to 10.7 days, from 22.2 in June. It had 285 of that month's 393 late orders, at 9% late. Rio's capital was cut from 41.8 days to 16.2 over the same period, and was 8% late.
- **Expect a tradeoff:** longer promised dates might cost some sales, and these files can't show that. Adding slack just for the peak and the slowest areas limits the risk. Black Friday 2017 is the case for it: 12% of November's orders were late, and about 26% in Rio state.

**The rest is fine to say:**
- **"Not sellers":** yes. Their handover times didn't slow down.
- **"Over by April":** yes for the month as a whole, at 4.5% late and a 4.16 score. Late rates were still coming down in the first week or so.
- **"Data stops in August":** yes. Say August 2018 explicitly, so nobody takes this as the current position.

If the owners ask whether Rio was the whole story, it wasn't: the rest of the country was 17% late in March.

**A version for Monday:** "The early-2018 dip came from slow carrier delivery, made worse by tighter promised dates. Sellers weren't the cause. It was over by April 2018, though our data stops in August 2018. I want to press the carrier on Rio state, and build slack back into promised dates before the next peak, starting where we've cut them most."
