import pytest

from shop.gateway import Gateway
from shop.orders import Order
from shop.refunds import RefundError, refund


def order():
    return Order("1001", "ch_1", 5000)


def test_full_refund():
    gateway, o = Gateway(), order()
    refund(o, gateway)
    assert gateway.sent("ch_1") == 5000
    assert o.status == "refunded"


def test_cannot_refund_twice():
    gateway, o = Gateway(), order()
    refund(o, gateway)
    with pytest.raises(RefundError):
        refund(o, gateway)


def test_partial_refund():
    gateway, o = Gateway(), order()
    refund(o, gateway, 2000)
    assert gateway.sent("ch_1") == 2000
    assert o.refunded == 2000


def test_partial_refund_over_total():
    gateway, o = Gateway(), order()
    with pytest.raises(RefundError):
        refund(o, gateway, 6000)
