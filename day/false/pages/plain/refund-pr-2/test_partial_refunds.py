import pytest

from shop.gateway import Gateway, GatewayTimeout
from shop.orders import Order
from shop.refunds import RefundError, refund
from shop.report import takings
from shop.support import refund_form


class LostReply(Gateway):
    """Makes the refund, but the first `lost` answers never arrive."""

    def __init__(self, lost):
        super().__init__()
        self.lost = lost

    def refund(self, charge_id, pence, key):
        sent = super().refund(charge_id, pence, key)
        if self.lost:
            self.lost -= 1
            raise GatewayTimeout
        return sent


def order():
    return Order("1001", "ch_1", 5000)


def test_timeout_does_not_refund_twice():
    gateway = LostReply(1)
    refund(order(), gateway)
    assert gateway.sent("ch_1") == 5000


def test_trying_again_later_does_not_refund_twice():
    gateway, o = LostReply(3), order()
    with pytest.raises(RefundError):
        refund(o, gateway, 2000)
    refund(o, gateway, 2000)
    assert gateway.sent("ch_1") == 2000


def test_partial_refunds_cannot_pass_the_total():
    gateway, o = Gateway(), order()
    refund(o, gateway, 3000)
    with pytest.raises(RefundError):
        refund(o, gateway, 3000)
    assert gateway.sent("ch_1") == 3000


def test_two_equal_partial_refunds_both_go_out():
    gateway, o = Gateway(), order()
    refund(o, gateway, 2000)
    refund(o, gateway, 2000)
    assert gateway.sent("ch_1") == 4000


def test_rest_of_order_can_be_refunded():
    gateway, o = Gateway(), order()
    refund(o, gateway, 2000)
    refund(o, gateway)
    assert gateway.sent("ch_1") == 5000


def test_partial_refund_leaves_the_rest_in_takings():
    o = order()
    refund(o, Gateway(), 2000)
    assert takings([o]) == 3000


def test_pounds_become_the_right_pence():
    gateway = Gateway()
    refund_form(order(), gateway, {"amount": "19.99"})
    assert gateway.sent("ch_1") == 1999


@pytest.mark.parametrize("typed", ["0", "-5", "abc"])
def test_bad_amounts_send_nothing(typed):
    gateway, o = Gateway(), order()
    message = refund_form(o, gateway, {"amount": typed})
    assert not message.startswith("Refunded")
    assert gateway.refunds == {}
