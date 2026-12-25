# Partial refunds

Support keep asking for this. Until now a refund was always the whole order.

- `refund()` takes an optional `amount`. Leave it out and you get the full refund as before.
- Amounts are in pence, checked against the order's total.
- Order is marked `refunded` once a refund goes through.
- The support form has an amount box, in pounds.

Tests pass. No migration needed.

Would love to get this out at 3, support are waiting.
