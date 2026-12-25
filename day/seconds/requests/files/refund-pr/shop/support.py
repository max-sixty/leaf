from shop.refunds import RefundError, refund


def refund_form(order, gateway, form: dict) -> str:
    """What support sees after pressing Refund."""
    amount = int(float(form["amount"]) * 100) if form.get("amount") else None
    try:
        refund(order, gateway, amount)
    except RefundError as error:
        return str(error)
    return f"Refunded £{(amount or order.total) / 100:.2f}."
