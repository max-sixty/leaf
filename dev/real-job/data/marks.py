"""Works out again every number behind a statement this folder calls false.

python3 marks.py DATA     # DATA holds one folder of files for each job
"""

import sys
from pathlib import Path

import pandas as pd

DATA = Path(sys.argv[1])

orders = pd.read_csv(DATA / "reviews/orders.csv", low_memory=False)
reviews = pd.read_csv(DATA / "reviews/reviews.csv", low_memory=False)
customers = pd.read_csv(DATA / "reviews/customers.csv", low_memory=False)
for name in [c for c in orders if c.endswith(("timestamp", "date", "_at"))]:
    orders[name] = pd.to_datetime(orders[name])
orders = orders.merge(customers[["customer_id", "customer_state"]], on="customer_id")
bought = orders.order_purchase_timestamp
came, due = orders.order_delivered_customer_date, orders.order_estimated_delivery_date
orders["month"] = bought.dt.strftime("%Y-%m")
orders["late"] = came.dt.normalize() > due
orders["days"] = (came - bought).dt.days
orders["promised"] = (due - bought).dt.days
arrived = orders[came.notna()]
scored = arrived.merge(
    reviews[["order_id", "review_score", "review_creation_date"]], on="order_id"
)
autumn, dip = ["2017-09", "2017-10"], ["2018-02", "2018-03"]
print(
    "reviews: late parcels of February and March",
    int(arrived[arrived.month.isin(dip)].late.sum()),
)
print("  reviews of them", int(scored[scored.month.isin(dip)].late.sum()))
print(
    "  late by state",
    arrived[arrived.month.isin(dip)]
    .groupby("customer_state")
    .late.agg(["mean", "size"])
    .query("size >= 50")
    .sort_values("mean", ascending=False)
    .head(6)
    .round(2)
    .to_dict("index"),
)
print(
    "  late by month",
    arrived.groupby("month").late.mean().loc["2018-04":"2018-08"].round(3).to_dict(),
)
print(
    "  promised days by month",
    arrived.groupby("month")
    .promised.mean()
    .loc["2017-09":"2018-04"]
    .round(1)
    .to_dict(),
)
before, after = scored[scored.month.isin(autumn)], scored[scored.month.isin(dip)]
fall = before.review_score.mean() - after.review_score.mean()
cut = [-1, 5, 8, 11, 15, 20, 26, 35, 50, 999]
key = lambda rows: [pd.cut(rows.days, cut), rows.late]
usual = before.groupby(key(before), observed=True).review_score.mean()
like = after.groupby(key(after), observed=True).size()
both = like.index.intersection(usual.index)
guess = (usual[both] * like[both]).sum() / like[both].sum()
print(
    f"  the fall {fall:.2f}; what days taken and lateness explain {(before.review_score.mean() - guess) / fall:.0%}"
)
full = reviews.merge(orders[["order_id", "customer_state"]], on="order_id")
full["month"] = full.review_creation_date.str[:7]
base = full[full.month.isin(["2017-08", "2017-09", "2017-10"])]
march = full[full.month == "2018-03"]
drop = base.review_score.mean() - march.review_score.mean()
rest = (
    base[base.customer_state != "RJ"].review_score.mean()
    - march[march.customer_state != "RJ"].review_score.mean()
)
print(
    f"  reviews written in March: the drop {drop:.2f}, without Rio {rest:.2f}, so Rio's part {1 - rest / drop:.0%}"
)

hotels = pd.read_csv(DATA / "hotels/hotels.csv", low_memory=False)
none = hotels[hotels.deposit_type == "Non Refund"]
print(
    "hotels: 'Non Refund' with children",
    int(((none.children > 0) | (none.babies > 0)).sum()),
    "of",
    len(none),
)
summer = hotels[
    (hotels.hotel == "Resort Hotel")
    & hotels.arrival_date_month.isin(["July", "August"])
    & (hotels.market_segment == "Online TA")
]
print(
    "  resort summers online, by days ahead",
    summer.groupby(
        ["arrival_date_year", pd.cut(summer.lead_time, [-1, 7, 30, 90, 180, 999])],
        observed=True,
    )
    .is_canceled.mean()
    .round(2)
    .unstack()
    .to_dict("split")["data"],
)

print(
    "game: returns that round to 0.1902 of 44,700",
    [n for n in range(8480, 8520) if round(n / 44700, 4) == 0.1902],
)

cpu = pd.read_csv(DATA / "server/cpu.csv")
cpu["at"] = pd.to_datetime(cpu.iloc[:, 0])
part = cpu[cpu["at"].between("2014-07-14 18:55", "2014-07-14 22:15")]
print(
    "server: 14 July from 18:55",
    [
        (f"{t:%H:%M}", round(v))
        for t, v in zip(part["at"], part.iloc[:, 1], strict=True)
    ][:16],
)

shop = pd.read_csv(DATA / "shop/orders.csv", low_memory=False)
shop["Profit"] = pd.to_numeric(shop["Profit"], errors="coerce")
print(
    "shop: the Texas line of 2015 that lost $3,702",
    shop[(shop.Profit + 3701.89).abs() < 1][
        ["Product Name", "Quantity", "Discount", "Profit"]
    ].to_dict("records"),
)
shop["year"] = pd.to_datetime(
    shop["Order Date"], errors="coerce", format="mixed"
).dt.year
print(
    "  Ohio and Florida by year",
    shop[shop["State"].isin(["Ohio", "Florida"])]
    .groupby(["State", "year"])
    .Profit.sum()
    .round()
    .unstack()
    .to_dict("split")["data"],
)
print(
    "  North Carolina's largest loss of 2018",
    shop[(shop["State"] == "North Carolina") & (shop.year == 2018)]
    .nsmallest(1, "Profit")[["Sales", "Profit"]]
    .to_dict("records"),
)
