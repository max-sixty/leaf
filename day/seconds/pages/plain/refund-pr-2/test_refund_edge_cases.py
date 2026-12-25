"""Cases the partial refunds PR gets wrong. Put this in tests/ and run pytest."""
import pytest

from shop.gateway import Gateway, GatewayTimeout
from shop.orders import Order
from shop.refunds import RefundError, refund
from shop.report import takings
from shop.support import refund_form


class LostAnswers(Gateway):
    """Makes the refund, but the first `lost` answers never reach us."""

    def __init__(self, lost):
        super().__init__()
        self.lost = lost

    def refund(self, charge_id, pence, key):
        answer = super().refund(charge_id, pence, key)
        if self.lost:
            self.lost -= 1
            raise GatewayTimeout
        return answer


def order():
    return Order("1001", "ch_1", 5000)


@pytest.mark.parametrize("amount, pence", [(None, 5000), (2000, 2000)])
def test_timeout_does_not_pay_twice(amount, pence):
    gateway = LostAnswers(1)
    refund(order(), gateway, amount)
    assert gateway.sent("ch_1") == pence


def test_pressing_refund_again_after_timeouts_does_not_pay_twice():
    gateway, o = LostAnswers(3), order()
    with pytest.raises(RefundError):
        refund(o, gateway, 2000)
    refund(o, gateway, 2000)
    assert gateway.sent("ch_1") == 2000


def test_two_equal_partial_refunds_are_both_sent():
    gateway, o = Gateway(), order()
    refund(o, gateway, 2000)
    refund(o, gateway, 2000)
    assert gateway.sent("ch_1") == o.refunded == 4000


def test_partial_refunds_cannot_add_up_to_more_than_the_order():
    gateway, o = Gateway(), order()
    refund(o, gateway, 3000)
    with pytest.raises(RefundError):
        refund(o, gateway, 3000)
    assert gateway.sent("ch_1") == 3000


def test_report_keeps_the_part_not_refunded():
    gateway, o = Gateway(), order()
    refund(o, gateway, 2000)
    assert takings([o]) == 3000


def test_form_sends_the_exact_pence():
    gateway = Gateway()
    refund_form(order(), gateway, {"amount": "19.99"})
    assert gateway.sent("ch_1") == 1999


@pytest.mark.parametrize("typed", ["0", "-5", "abc"])
def test_form_refuses_amounts_that_make_no_sense(typed):
    gateway, o = Gateway(), order()
    message = refund_form(o, gateway, {"amount": typed})
    assert not message.startswith("Refunded")
    assert gateway.refunds == {} and o.status == "paid"
