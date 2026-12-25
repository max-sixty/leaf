"""Picks the eight requests whose visits are searched for causes; the other eight only check them. Committed before any page or visit."""
import random
ALL = sorted("van-choice refund-pr kitchen-dates bike-notes cabin-split friday-outage pickup-board dads-train deposit night-jobs recipe-issues retry-path v1-switchoff cubs-trip dog-pills raised-beds".split())
SEARCH = sorted(random.Random(20261225).sample(ALL, 8))
CHECK = [name for name in ALL if name not in SEARCH]
if __name__ == "__main__":
    print("search:", *SEARCH, "\ncheck: ", *CHECK)
