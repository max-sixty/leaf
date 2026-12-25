def takings(orders) -> int:
    """Pence kept, for the monthly report to finance."""
    return sum(order.total for order in orders if order.status == "paid")
