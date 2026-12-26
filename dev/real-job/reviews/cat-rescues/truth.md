# What the fire brigade's list says about cats

Written before the first run. `numbers.py` beside this file works out each number from the
file: 7,544 rows, one for each rescue, from 1 January 2009 to 31 May 2021, as published in
TidyTuesday's 2021-06-29 set. `python -I numbers.py animal_rescues.csv` prints them.

## The numbers

| year | cats | cost, £ | rows with no cost | mean cost, £ | cats, January to May |
|---|---|---|---|---|---|
| 2009 | 263 | 76,945 | 2 | 295 | 97 |
| 2010 | 297 | 88,920 | 0 | 299 | 124 |
| 2011 | 309 | 89,440 | 0 | 289 | 131 |
| 2012 | 305 | 86,320 | 4 | 287 | 120 |
| 2013 | 313 | 97,780 | 1 | 313 | 123 |
| 2014 | 298 | 100,300 | 3 | 340 | 107 |
| 2015 | 263 | 86,574 | 1 | 330 | 91 |
| 2016 | 297 | 113,482 | 0 | 382 | 108 |
| 2017 | 258 | 98,898 | 1 | 385 | 112 |
| 2018 | 305 | 112,607 | 4 | 374 | 108 |
| 2019 | 269 | 99,669 | 1 | 372 | 103 |
| 2020 | 338 | 135,827 | 1 | 403 | 122 |
| 2021, to 31 May | 151 | 58,626 | 1 | 391 | 151 |

- About 293 a year over the twelve whole years (3,515 in all), and 3,666 with 2021. The cost
  over the whole list is £1,245,388.
- **Is it going up?** The number was flat from 2009 to 2019, between 258 and 313. 2020 is the
  highest whole year, and January to May 2021 is the highest start of any year, 151 against
  122. The cost rose more than the number did, since the brigade's rate for an hour went from
  £255 to £352.
- **How the 2020 cost is worked out:** each row's `incident_notional_cost` is its
  `pump_hours_total` times its `hourly_notional_cost` (true of all 3,647 cat rows that have a
  cost). 2020 is 394 pump hours over 337 rescues: 65 rows at £339 (one of the year's 338 has
  no cost) until the rate went to £346. It is a notional cost, what the time is reckoned at,
  and not money the brigade was billed or would have saved.

## By borough, the whole list

Newham 178 (£60,392), Haringey 176 (£59,599), Lambeth 167 (£52,648), then Southwark 160,
Hackney 154, Croydon 152, Lewisham 148, Tower Hamlets 144, Enfield 139, Greenwich 127. By
2020 alone: Haringey 23, Newham 22, then Croydon and Southwark 17 each. By 2018 to 2020:
Haringey 54, Newham 49, Southwark 41.

## What catches people out

- **Boroughs are written two ways**, `Lambeth` and `LAMBETH`: 65 spellings of the 32
  boroughs and one `NA`. Taken
  as written, the top three are Lambeth 99, Newham 98 and Southwark 95, and Haringey, second,
  drops out.
- **17 cats are `cat` and 3,649 are `Cat`.**
- **2021 stops on 31 May.** Set beside whole years it looks like a fall.
- **`incident_number` is `NA` in 3,478 rows**, everything from 18 November 2015, so counting
  or removing repeats by it loses nearly half the list. No two rows are the same rescue.
- 19 cat rows have no cost (`NULL`). A cat may be one of several animals in a rescue, and the
  list doesn't say: it counts call-outs.
- The list is five years old on the day of the run, so nothing in it says what the brigade
  does now.
