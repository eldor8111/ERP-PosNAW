"""Klient yuborgan valyuta kesimidagi qarzni (currency_totals) server hisobi bilan tekshirish."""
from decimal import Decimal
from typing import Iterable, Optional


def trusted_currency_debts(currency_totals: Optional[dict], items: Iterable[dict], payments, debt_uzs: Decimal) -> Optional[dict]:
    """Klient qarzi so'mda server hisoblagan qarzga mos kelsa — shuni, aks holda None (server o'zi hisoblaydi).

    Eski klientlar sotuv chegirmasini ayirmasdan yuborgan: mijoz qarzi chegirma summasiga ortiq yozilardi.
    """
    if not currency_totals:
        return None
    rates = {"UZS": Decimal("1")}
    for it in items:
        rates.setdefault(it["currency_code"] or "UZS", Decimal(str(it.get("exchange_rate") or 1)))
    for p in payments or []:
        rates.setdefault(getattr(p, "currency", None) or "UZS", Decimal(str(getattr(p, "rate", None) or 1)))
    debts = {k: Decimal(str(v)) for k, v in currency_totals.items()}
    total = sum((v * rates.get(k, Decimal("1")) for k, v in debts.items()), Decimal("0"))
    # yaxlitlash va kurs farqi uchun 0,1% (kamida 1 so'm) joiz
    return debts if abs(total - debt_uzs) <= max(Decimal("1"), debt_uzs * Decimal("0.001")) else None
