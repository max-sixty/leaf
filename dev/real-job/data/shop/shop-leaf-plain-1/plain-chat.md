### Person, 0 s after the request

orders.csv is four years of our sales. Which states do we lose money in, and why?

### Agent, 3 s after the request

The file has 10,800 rows, so I'll check data quality before totalling anything.

### Agent, 9 s after the request

The last 806 rows aren't sales. They look like other tables pasted underneath, possibly a returns list, so I'll look at those next and then break down the losses.

### Agent, 23 s after the request

The cause is showing clearly: discounts look like a fixed schedule by state and product. One last check is what a 20% cap would be worth.

### Agent, 37 s after the request

You lose money in 10 states, and the cause is discounting. Together they lost **$98,247** on $705,684 of sales over 2015–2018. The other 39 states/DC in the file made $384,644, so your overall profit was $286,397.

| State | Sales | Loss | Margin | Average discount* |
|---|---|---|---|---|
| Texas | $170,188 | -$25,729 | -15% | 39% |
| Ohio | $78,258 | -$16,971 | -22% | 42% |
| Pennsylvania | $116,512 | -$15,560 | -13% | 38% |
| Illinois | $80,166 | -$12,608 | -16% | 40% |
| North Carolina | $55,603 | -$7,491 | -13% | 37% |
| Colorado | $32,108 | -$6,528 | -20% | 39% |
| Tennessee | $30,662 | -$5,342 | -17% | 41% |
| Arizona | $35,282 | -$3,428 | -10% | 36% |
| Florida | $89,474 | -$3,399 | -4% | 37% |
| Oregon | $17,431 | -$1,190 | -7% | 30% |

*\*Share of list-price value given away. I worked out list price from the sales and discount columns.*

## Why
- **The products aren't the problem:** at list price, these states would earn about the same margin as the rest (30%). They give away 39% on average, against 7% elsewhere.
- **Nothing sells at full price there:** every line sold in these 10 states was discounted by at least 20%.
- **The damage starts at 30% off:** lines discounted 30% or more lost $129,655, and 97% of them lost money. Lines at 20% off made $31,408.
- **It looks like a pricing rule, not individual reps:** within each state, every product type has one discount that never varies. Binders, for example, are always 80% off in Texas and Illinois, and 70% off in the other eight.

**Biggest losers in these states:** binders (-$38,510), machines (-$29,555), tables (-$24,977) and bookcases (-$11,318).

## What to do
**Cap discounts at 20% in these states, starting with binders and machines.** At the same sales volume, that turns the $98,247 loss into a profit of about $115,000, and all 10 states become profitable. That's a best case, since some customers would buy less at higher prices.

Tables would still lose slightly at 20% off, so they need a smaller discount.

## Before you act
- **Some losses hinge on a few orders:** one 3D printer order accounts for $6,600 of Ohio's loss. Florida made a small profit in 2018 ($244), while Colorado, Illinois and North Carolina had their worst year.
- **Returns aren't deducted:** the file has a returns list pasted below the sales, covering 296 orders. Leaving those orders out entirely, the same 10 states still lose money.
- **I left one possible duplicate in:** two identical Ohio lines (rows 3406 and 3407) change the loss by only $12.

Do you know who set the discount schedule, and why these 10 states? If it was meant to win volume or match competitors, check that before changing it.

### Person, 47 s after the request

Texas - what would it have made without the lines sold at more than 20% off?

### Agent, 50 s after the request

**Texas would have made a profit of $8,226 instead of losing $25,729.** The lines sold at more than 20% off lost $33,955 between them. They were about 42% of Texas's 985 lines, and everything else there sold at exactly 20% off.

That assumes those sales simply never happened. If the same items had sold at 20% off instead, Texas would have made about $27,500, provided customers still bought the same amount. The real result of a cap would depend on how many of those sales you kept.

### Person, 57 s after the request

Is it getting worse each year?

### Agent, 67 s after the request

**Across the 10 states, yes, mostly because of a big jump in 2018. In Texas it's up and down:** the loss has grown each year since 2016, but 2015 was the largest.

| Year | 10-state loss | Margin | Texas loss | Texas margin |
|---|---|---|---|---|
| 2015 | -$19,050 | -11% | -$9,135 | -18% |
| 2016 | -$18,875 | -13% | -$2,516 | -7% |
| 2017 | -$23,651 | -14% | -$5,240 | -13% |
| 2018 | -$36,671 | -16% | -$8,839 | -20% |

**Discounting hasn't become more generous.** The average discount in the 10 states stayed between 37% and 40%, and about a third of lines were over 20% off every year. The same discounts are being applied to more sales: those states sold 1,300 lines in 2018, up from 790 in 2015. Margins also slipped, so volume isn't the whole story.

In Texas, some of the swing comes from a few big orders. A single binding machine sold at 80% off lost $3,702 in 2015, about 40% of that year's Texas loss.

Meanwhile, the other states' profit grew from $68,594 to $130,110, which can hide the problem in your company-wide total. If the discounts stay as they are, further growth in these 10 states will probably mean bigger losses.

### Person, 77 s after the request

I'm going to take the 30-80% discounts on binders, machines and tables to the managers of Texas, Ohio, Pennsylvania and Illinois first, and ask who set those rates and why. Unless they have a good reason I'll cap discounts at 20% in all ten states and look at the volume after a quarter.

### Agent, 89 s after the request

That order makes sense: those four states account for $70,868 of the $98,247 loss. **First check that these rates still apply, because the file ends in December 2018.**

These are the rates to ask each manager about, with four-year profit or loss:

| State | Binders | Machines | Tables |
|---|---|---|---|
| Texas | 80% off, -$14,705 | 40% off, -$2,667 | 30% off, -$2,217 |
| Ohio | 70% off, -$1,401 | 70% off, -$11,771 | 40% off, -$2,715 |
| Pennsylvania | 70% off, -$4,571 | 70% off, -$2,219 | 40% off, -$2,589 |
| Illinois | 80% off, -$7,204 | 30% off, +$326 | 50% off, -$4,310 |

Illinois machines made a small profit, so leave those out of that conversation. I'd add these instead:
- **Texas and Illinois:** appliances at 80% off (-$8,630 combined) and furnishings at 60% off (-$5,945).
- **Ohio and Pennsylvania:** phones at 40% off (-$6,386).

**On the cap:** 20% isn't low enough for everything. Tables would still lose slightly, and storage (-$4,249) and supplies (-$2,907) already lose money at 20% off in these states. Those three need a lower cap, roughly 15% for storage and tables and under 5% for supplies, just to break even.

**On the quarterly review:**
- **Judge it on profit, not volume.** Volume will probably fall, but the lines over 20% off lost money overall, so losing some of them isn't a failure. The real risk is customers leaving and taking their profitable purchases with them. Track the number of active customers and their sales of products that were already at 20% off.
- **Compare with the same quarter a year earlier.** Your sales are very seasonal: across all states, Q4 2018 had 1,219 lines against 500 in Q1.
- **Don't read much into machines after one quarter.** Only 53 were sold at more than 20% off in the ten states over four years, so look at the combined result.
