"""The card provider. In tests and locally this fake stands in for it."""


class GatewayTimeout(Exception):
    """No answer in time. The provider may or may not have done it."""


class Gateway:
    def __init__(self):
        self.refunds = {}  # key -> (charge, pence)

    def refund(self, charge_id: str, pence: int, key: str) -> str:
        """Send `pence` back. A key the provider has seen before does nothing new."""
        self.refunds.setdefault(key, (charge_id, pence))
        return key

    def sent(self, charge_id: str) -> int:
        return sum(pence for charge, pence in self.refunds.values() if charge == charge_id)
