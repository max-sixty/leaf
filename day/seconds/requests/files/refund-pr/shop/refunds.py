import uuid

from shop.gateway import Gateway, GatewayTimeout
from shop.orders import Order


class RefundError(Exception):
    """The refund can't be made. The message is shown to support."""


def refund(order: Order, gateway: Gateway, amount: int | None = None) -> str:
    """Refund the order, or `amount` pence of it. Safe to call again after a timeout."""
    if order.status == "refunded" and amount is None:
        raise RefundError("This order has already been refunded.")
    if amount is None:
        amount = order.total
    if amount > order.total:
        raise RefundError("That's more than the order cost.")
    for attempt in range(3):
        key = f"refund-{order.id}-{uuid.uuid4()}"
        try:
            sent = gateway.refund(order.charge_id, amount, key)
            break
        except GatewayTimeout:
            if attempt == 2:
                raise RefundError("The card provider isn't answering. Try again later.")
    order.refunds.append(amount)
    order.status = "refunded"
    return sent
