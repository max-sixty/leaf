### Person, 0 s after the request

orders.csv is four years of our sales. Which states do we lose money in, and why?

### Agent, 4 s after the request

The file has a second table appended: 800 "Yes" rows that look like returns. I'll look at that along with the losses.

### Agent, 30 s after the request

You lose money in 10 states, and the cause is discounting. Together they lost **$98,247** on $705,684 of sales over 2015–2018. The other 39 states made $384,644.

| State | Sales | Loss | Margin | Average discount* |
|---|---|---|---|---|
| Texas | $170,188 | −$25,729 | −15% | 39% |
| Ohio | $78,258 | −$16,971 | −22% | 42% |
| Pennsylvania | $116,512 | −$15,560 | −13% | 38% |
| Illinois | $80,166 | −$12,608 | −16% | 40% |
| North Carolina | $55,603 | −$7,491 | −13% | 37% |
| Colorado | $32,108 | −$6,528 | −20% | 39% |
| Tennessee | $30,662 | −$5,342 | −17% | 41% |
| Arizona | $35,282 | −$3,428 | −10% | 36% |
| Florida | $89,474 | −$3,399 | −4% | 37% |
| Oregon | $17,431 | −$1,190 | −7% | 30% |

*Share of full list value given away.

## Why
- **Discounts exceed your margin.** At full price you'd make about 30% in both groups of states. The losing states give away 39% of list value on average, and the others about 7%. Unit costs and list prices are the same everywhere.
- **Every sale in these states is discounted, by at least 20%.** The rate appears to be set by state and product type, not deal by deal. For example, binders are always 80% off in Texas and Illinois, and 70% off in the other eight.
- **The damage comes from discounts above 20%.** In these states:
  - Items at 20% off **made** $31,408.
  - Items above 20% off **lost** $129,655, on about a third of the order lines.
- **Four product types account for most of that loss:** binders (−$38,510), machines (−$29,555), tables (−$24,977) and bookcases (−$11,098).

It isn't a few bad orders: every one of these states still loses money without its single worst line. A few large machine sales do matter, though. One 3D printer sale in Ohio lost $6,600, over a third of that state's loss.

## What to do
Cap discounts at 20% in these states, starting with binders, machines and tables. On the same sales, that would have turned the $98,247 loss into a profit of about $115,000, with all 10 states profitable.

That's a best case, because some customers would buy less at higher prices. Bigger discounts didn't come with noticeably bigger orders (3.9 units per line versus 3.7), but the file can't show how many sales you'd lose. Find out why these rates were set, then test the cap in one or two states.

## About the data
- **Returns:** the file also lists 296 returned orders. I left those sales in because it doesn't say what was refunded. They don't explain the pattern: non-returned orders in these states still lost $88,980.
- **Wyoming:** it shows a $100 profit, but on a single order line, so don't read anything into it.

I can put this on a Leaf page, where you could comment on each state and proposed discount cap.
