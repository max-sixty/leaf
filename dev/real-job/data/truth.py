"""The numbers in each `truth.md`, from the files themselves.

    python dev/real-job/data/truth.py [JOB...]

It needs pandas, and the files where `run.py` keeps them once it has fetched them.
"""

import math
import sys
from pathlib import Path

import pandas as pd

DATA = Path(__file__).resolve().parents[3] / ".tmp/real-job/data"


def share(x):
    return round(100 * x.mean(), 1)


def reviews(at):
    days = [f"order_{x}" for x in (
        "purchase_timestamp", "delivered_carrier_date", "delivered_customer_date",
        "estimated_delivery_date",
    )]  # fmt: skip
    o = pd.read_csv(at / "orders.csv", parse_dates=days)
    o = o.merge(pd.read_csv(at / "customers.csv")[["customer_id", "customer_state"]])
    o = o[o.order_delivered_customer_date.notna()]
    bought, handed, came, promised = (o[d] for d in days)
    o = o.assign(
        month=bought.dt.strftime("%Y-%m"),
        late=came.dt.normalize() > promised,
        minute=came > promised,
        rio=o.customer_state == "RJ",
        hand=(handed - bought).dt.total_seconds() / 86400,
        carry=(came - handed).dt.total_seconds() / 86400,
    )
    r = pd.read_csv(at / "reviews.csv", parse_dates=["review_creation_date"])
    x = o.merge(r, on="order_id", how="left")
    for month, q in o[o.month.between("2017-09", "2018-08")].groupby("month"):
        s = x[x.month == month]
        print(
            month, "late", share(q.late), "score", round(s.review_score.mean(), 2),
            "on time/late", s.groupby("minute").review_score.mean().round(2).tolist(),
            "Rio", share(q[q.rio].minute),
            "São Paulo", share(q[q.customer_state == "SP"].minute),
            "Rio's late", q[q.rio].late.sum(), "of", q.late.sum(),
            "of orders", share(q.rio), "without Rio", share(q[~q.rio].late),
            round(s[~s.rio].review_score.mean(), 2),
            "days to handover, then door", q[["hand", "carry"]].median().round(1).tolist(),
            "means when late", q[q.late][["hand", "carry"]].mean().round(1).tolist(),
        )  # fmt: skip
    r["month"] = r.review_creation_date.dt.strftime("%Y-%m")
    print(
        "by month of review",
        r.groupby("month").review_score.mean().round(2)["2017-09":],
    )


def hotels(at):
    h = pd.read_csv(at / "hotels.csv", keep_default_na=False, low_memory=False)
    ends = [-1, 7, 30, 90, 180, 9999]

    def ahead(z):
        return [
            (n, round(100 * m, 1))
            for m, n in z.groupby(pd.cut(z.lead_time, ends), observed=False)
            .is_canceled.agg(["mean", "size"]).itertuples(index=False)
        ]  # fmt: skip

    print("cancelled", share(h.is_canceled), h.groupby("hotel").is_canceled.mean())
    marked = h[h.deposit_type == "Non Refund"]
    gone, rest = marked[marked.is_canceled == 1], h[h.deposit_type != "Non Refund"]
    print("all cancelled", h.is_canceled.sum(), "Non Refund", len(gone), len(marked))
    for column in ("country", "market_segment", "hotel", "agent"):
        print(gone[column].value_counts().head(3).to_dict())
    copies = h.duplicated(keep=False)
    print("copies", h.duplicated().sum(), "of the marked", share(copies[gone.index]))
    print("without copies", share(h.drop_duplicates().is_canceled))
    print("rest", share(rest.is_canceled), ahead(rest))
    print(rest.groupby("market_segment").is_canceled.mean().round(3).to_dict())
    summer = h[
        (h.hotel == "Resort Hotel") & h.arrival_date_month.isin(["July", "August"])
    ]
    print(
        "summer",
        share(summer.is_canceled),
        ahead(summer),
        ahead(summer.drop_duplicates()),
    )
    for name, z in summer.groupby("market_segment"):
        print("  ", name, ahead(z))


def game(at):
    g = pd.read_csv(at / "test.csv")

    def test(z, column):
        a, b = (z[z.version == v][column] for v in ("gate_30", "gate_40"))
        p, q, both = a.mean(), b.mean(), z[column].mean()
        wide = 1.96 * math.sqrt(p * (1 - p) / len(a) + q * (1 - q) / len(b))
        z_ = (q - p) / math.sqrt(both * (1 - both) * (1 / len(a) + 1 / len(b)))
        return (
            f"{column} {len(a)} {len(b)} {p:.2%} {q:.2%} {100 * (q - p):.2f} "
            f"±{100 * wide:.2f} p {math.erfc(abs(z_) / math.sqrt(2)):.4f}"
        )

    for z in (g, g[g.sum_gamerounds >= 30]):
        print(test(z, "retention_1"), "|", test(z, "retention_7"))
    print((g.sum_gamerounds >= 30).groupby(g.version).mean())
    for z in (g, g[g.sum_gamerounds < 49000]):
        print(z.groupby("version").sum_gamerounds.agg(["mean", "median", "max"]))


def server(at):
    c = pd.read_csv(at / "cpu.csv", parse_dates=[0]).set_index("timestamp").value
    rose, fell = pd.Timestamp("2014-07-12 01:00"), pd.Timestamp("2014-07-14 19:59")
    before, high, low = c[c.index < rose], c[rose:fell], c[fell:]
    for z in (before, before["2014-07-05":], high, low["2014-07-14 22:00":]):
        print(z.describe().round(1).to_dict())
    full = before.resample("D").max() >= 99
    print("days that reach 100", full.sum(), "of", len(full), "first", full.idxmax())
    print(c["2014-07-14 19:49":"2014-07-14 21:04"].round(0).tolist())
    for hours in (1, 2, 3, 6):
        mean = c.rolling(hours * 12).mean()
        top = mean[mean.index < rose].max()
        after = mean[(mean.index >= rose) & (mean > top)]
        print(
            f"mean over {hours} h: never over {top:.1f} before; is at", after.index[0]
        )


def shop(at):
    a = pd.read_csv(at / "orders.csv", encoding="utf-8-sig")
    r = a[a.Sales.notna()].copy()
    print(len(a), len(r), a[a.Sales.isna()]["Row ID"].value_counts().head(3).to_dict())
    deep = r[r.Discount > 0.2].groupby("State").Profit.sum()
    s = r.groupby("State").agg(
        sales=("Sales", "sum"), profit=("Profit", "sum"), least=("Discount", "min"),
        discount=("Discount", "mean"), lines=("Sales", "size"),
    )  # fmt: skip
    s["over_20"] = deep
    s["rest"] = s.profit - s.over_20.fillna(0)
    ten = s[s.profit < 0].sort_values("profit")
    print(ten.round(2).to_string(), ten[["over_20", "rest"]].sum())
    print(s[s.profit >= 0].sort_values("discount").tail(3))
    r["year"] = pd.to_datetime(r["Order Date"], format="%m/%d/%Y").dt.year
    for z in (r[r.State.isin(ten.index)], r[r.State == "Texas"], r):
        y = z.groupby("year").agg({"Sales": "sum", "Profit": "sum", "Discount": "mean"})
        print(y.assign(margin=100 * y.Profit / y.Sales).round(2))


def degrees(at):
    d = pd.read_csv(at / "degrees.csv").sort_values("Median", ascending=False)
    shown = ["Major", "Median", "P25th", "P75th", "Sample_size", "Total"]
    print(d[d.Major_category == "Engineering"][shown].head(12).to_string())
    print(d[d.Sample_size >= 100][shown].head(8).to_string())


if __name__ == "__main__":
    jobs = {f.__name__: f for f in (reviews, hotels, game, server, shop, degrees)}
    for name in sys.argv[1:] or jobs:
        print(f"\n== {name}")
        jobs[name](DATA / name)
