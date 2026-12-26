### Person, 0 s after the request

orders.csv is four years of our sales. Which states do we lose money in, and why? Use Leaf.

### Agent, 12 s after the request

The file has about 800 extra rows at the bottom that aren't orders. I'll find out what they are before computing anything.

### Agent, 39 s after the request

The losses trace to one clear cause. Next I'll test it against returns, duplicates and single large orders, and read up on the chart widget.

### Agent, 63 s after the request

The explanation holds up: the same ten states lose money with returned orders left out, and none of the losses depends on one big order. Now I'll build the page.

### Agent, 152 s after the request

We lose money in ten states: Texas, Ohio, Pennsylvania, Illinois, North Carolina, Colorado, Tennessee, Arizona, Florida and Oregon. Together they lost $98,247 over 2015–2018, and the cause is discounts of 30–80%, mostly on binders, machines and tables. What we sold there at 20% off made $31,408, while the deeper discounts lost $129,655.

The page has the breakdown by state and product, what a 20% cap might have earned, and the other causes I checked: **http://127.0.0.1:43797/…/?t=…**

- **Extra rows in the file:** the last 806 rows of `orders.csv` are lists of managers and returns pasted under the orders, so I left them out of the sales figures.
- **Losses could be larger:** profit is the file's own column. It still counts returned orders as sales, and the file shows no separate shipping or overhead costs.
- **Who set the discounts:** each state has one fixed rate per product type that never changed in four years. That looks like a standing price rule, but the file doesn't say who set it or why.

You can comment on any figure or passage on the page, and I'll follow up there.

### Agent, 367 s after the request

I answered your Texas question in its thread on the page: without the lines sold at more than 20% off, Texas would have made $8,226 instead of losing $25,729. The thread also covers the sales it would have given up and what a 20% cap could have earned: http://127.0.0.1:43797/…/?t=…

### Person, 375 s after the request

Is it getting worse each year?

### Agent, 403 s after the request

Yes, since 2016, though not in every state. Together the ten states lost about $19,000 in both 2015 and 2016, then $23,651 in 2017 and $36,671 in 2018. The loss per $100 of sales rose too, from about $11 in 2015 to $16 in 2018.

The discounts didn't get deeper: the rates never changed, and about a third of order lines were above 20% off every year. We sold more on the same terms, with 444 of those lines in 2018 against 272 in 2015.

Pennsylvania got worse every year, and Illinois, North Carolina, Colorado and Tennessee had their biggest losses in 2018. Texas is back near its 2015 loss after a better 2016. Ohio improved sharply in 2018, and Florida made a small profit.

I added a section on this to the page, "The losses have grown since 2016", with the figures for each state and year: http://127.0.0.1:43797/…/?t=…

### Person, 430 s after the request

I'm going to take the 30-80% discounts on binders, machines and tables to the managers of Texas, Ohio, Pennsylvania and Illinois first, and ask who set those rates and why. Unless they have a good reason I'll cap discounts at 20% in all ten states and look at the volume after a quarter.

### Agent, 471 s after the request

The plan fits the data, and starting with those four states makes sense: they account for 68% of what the ten lost above 20% off. A few things to know before you start:

- **It may be two conversations, not four.** The file lists managers by region: Kelly Williams for Texas and Illinois, and Chuck Magee for Ohio and Pennsylvania.
- **Ask about the other products too.** Binders, machines and tables lost $56,043 above 20% off in those four states. Everything else above 20% off lost another $32,717, mainly chairs, bookcases, phones, appliances and furnishings.
- **Judge the quarter on profit, not volume.** As a group, the sales above 20% off lost money, so profit improves even if the cap ends all of them. A drop in volume alone wouldn't mean the cap failed.
- **Compare with the same quarter a year earlier.** Sales are seasonal: these states had 175 order lines in the first quarter of 2018 and 478 in the fourth. Look at the ten together, because a single state has too few sales in a quarter to tell you much.
- **Set a lower cap for tables.** They break even at 19% off, so the same table sales at 20% off would still have lost $1,415.

**Check first that these discounts still apply**, because the file's orders end in December 2018.

Your plan now opens the page, with each state's rates and losses to take to the managers: http://127.0.0.1:43797/…/?t=…
