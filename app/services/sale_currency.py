"""Sotuvlarni valyuta bo'yicha ajratish (mijoz sahifasi, mijozlar ro'yxati, mijoz boti uchun yagona hisob).

Birliklar: `SaleItem.subtotal` — qator valyutasida (`currency_code`), `Sale.total_amount` — UZS ekvivalenti,
`Sale.paid_amount` — sotuv valyutasida (`exchange_rate` ga bo'lingan; qarz to'lovi FIFO shu ustunni oshiradi),
`Sale.debt_amounts` — sotuv paytidagi qarz valyutalar bo'yicha (qaytarishda kamayadi, to'lovda o'zgarmaydi).

Bitta sotuv uchun:
  sold[c] — qaytarilgan miqdor ayirilgan qatorlar yig'indisi (sotuv chegirmasi UZS dan ayiriladi);
  debt[c] — hozirgi qoldiq: debt_amounts, keyingi to'lovlar bo'lsa UZS qoldig'iga mutanosib kamaytiriladi;
  paid[c] = sold[c] - debt[c].
"""
from decimal import Decimal

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.sale import Sale, SaleItem

ZERO = Decimal("0")
EPS = Decimal("0.005")


def _d(v) -> Decimal:
    try:
        return Decimal(str(v if v is not None else 0))
    except Exception:
        return ZERO


def _code(c) -> str:
    return (str(c or "UZS").strip().upper() or "UZS")


def _clean(m: dict) -> dict:
    return {k: float(round(v, 2)) for k, v in m.items() if abs(v) > EPS}


def add_into(acc: dict, part: dict):
    for k, v in (part or {}).items():
        acc[k] = acc.get(k, ZERO) + _d(v)
    return acc


def items_by_currency(db: Session, sale_ids, net_of_returns: bool = True, rates_out: dict | None = None) -> dict:
    """{sale_id: {valyuta: summa}} — qatorlar valyutasida, qaytarilgan miqdor ayirilgan (net_of_returns).
    rates_out berilsa {sale_id: {valyuta: kurs}} bilan to'ldiriladi."""
    ids = list({i for i in sale_ids if i})
    if not ids:
        return {}
    amount = SaleItem.subtotal
    if net_of_returns:
        amount = SaleItem.subtotal * (SaleItem.quantity - func.coalesce(SaleItem.returned_quantity, 0)) \
            / func.nullif(SaleItem.quantity, 0)
    out: dict = {}
    for start in range(0, len(ids), 1000):
        rows = db.query(SaleItem.sale_id, SaleItem.currency_code, func.coalesce(func.sum(amount), 0),
                        func.max(SaleItem.exchange_rate)) \
            .filter(SaleItem.sale_id.in_(ids[start:start + 1000])) \
            .group_by(SaleItem.sale_id, SaleItem.currency_code).all()
        for sid, code, amt, rate in rows:
            m = out.setdefault(sid, {})
            c = _code(code)
            m[c] = m.get(c, ZERO) + _d(amt)
            if rates_out is not None and rate:
                rates_out.setdefault(sid, {})[c] = _d(rate)
    return out


def sale_breakdown(sale, sold_items: dict, rates: dict | None = None) -> dict:
    """Bitta sotuv: {"sold": {...}, "paid": {...}, "debt": {...}} valyutalar bo'yicha (float)."""
    sold = {k: _d(v) for k, v in (sold_items or {}).items()}
    disc = _d(getattr(sale, "discount_amount", 0))
    if disc > EPS:
        sold["UZS"] = max(ZERO, sold.get("UZS", ZERO) - disc)
    if not sold:   # qatorsiz eski sotuv: jami sotuv valyutasida
        rate = _d(sale.exchange_rate) or Decimal("1")
        code = _code(sale.currency.code if getattr(sale, "currency", None) else "UZS")
        sold = {code: _d(sale.total_amount) / (rate if code != "UZS" else Decimal("1"))}

    rate = _d(sale.exchange_rate) or Decimal("1")
    rest_uzs = max(ZERO, _d(sale.total_amount) - _d(sale.paid_amount) * rate)
    debt0 = {_code(k): _d(v) for k, v in (getattr(sale, "debt_amounts", None) or {}).items() if _d(v) > EPS}
    debt: dict = {}
    if rest_uzs > Decimal("0.01"):
        if debt0:
            rates = rates or {}
            def r(c):
                if c == "UZS":
                    return Decimal("1")
                return _d(rates.get(c)) or (rate if rate > 1 else Decimal("1"))
            debt0_uzs = sum(v * r(c) for c, v in debt0.items())
            k = min(Decimal("1"), rest_uzs / debt0_uzs) if debt0_uzs > 0 else Decimal("1")
            debt = {c: v * k for c, v in debt0.items()}
        else:
            code = _code(sale.currency.code if getattr(sale, "currency", None) else "UZS")
            debt = {code: rest_uzs if code == "UZS" else rest_uzs / rate}
    paid = {c: max(ZERO, v - debt.get(c, ZERO)) for c, v in sold.items()}
    return {"sold": _clean(sold), "paid": _clean(paid), "debt": _clean(debt)}


def breakdowns(db: Session, sales: list, net_of_returns: bool = True) -> dict:
    """{sale_id: breakdown} — sahifadagi sotuvlar uchun bitta guruhlangan so'rov."""
    rates: dict = {}   # mutanosiblik uchun valyuta kursi: shu sotuv qatorlaridagi kurs
    items = items_by_currency(db, [s.id for s in sales], net_of_returns=net_of_returns, rates_out=rates)
    return {s.id: sale_breakdown(s, items.get(s.id, {}), rates.get(s.id)) for s in sales}
