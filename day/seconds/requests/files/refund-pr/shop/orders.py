from dataclasses import dataclass, field


@dataclass
class Order:
    id: str
    charge_id: str
    total: int  # pence
    status: str = "paid"
    refunds: list[int] = field(default_factory=list)  # pence, newest last

    @property
    def refunded(self) -> int:
        return sum(self.refunds)
