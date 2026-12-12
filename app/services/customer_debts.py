"""Mijozning qarzlari: mijoz boti ("💰 Qarzlarim") va Mini App ("Qarzlarim") uchun yagona hisob.

Qarz to'lovi `customer_ledger._apply_fifo` bilan sotuvlarga FIFO taqsimlanadi, shuning uchun bu yerdagi filtr
va birliklar o'sha bilan bir xil: `total_amount` — UZS, `paid_amount` — sotuv valyutasida (kursga bo'lingan).
Savdoga bog'lanmagan qism (mijoz qo'shilganda kiritilgan boshlang'ich yoki qo'lda kiritilgan qarz) =
umumiy qarz - to'lanmagan sotuvlar qoldig'i.
"""
from sqlalchemy import func, not_
from sqlalchemy.orm import Session

from app.models.sale import Sale, SaleStatus
from app.utils.report_utils import is_return_doc, sale_rate


def _open_debt_filter(customer):
    return (
        Sale.customer_id == customer.id,
        Sale.company_id == customer.company_id,
        Sale.status.in_((SaleStatus.completed, SaleStatus.partial_refund)),
        not_(is_return_doc()),
        func.coalesce(Sale.total_amount, 0) - func.coalesce(Sale.paid_amount, 0) * sale_rate() > 0.01,
    )


def open_debt_sales(db: Session, customer, limit: int = 15):
    """To'lanmagan qarzli sotuvlar (yangilari avval): [(sotuv, {valyuta: qoldiq})] — har bir valyuta alohida
    (USD tovar qarzi USD da, so'mlik tovar qarzi so'mda; app/services/sale_currency.py),
    va BARCHA shunday sotuvlar qoldig'ining UZS dagi yig'indisi."""
    from app.services.sale_currency import breakdowns
    flt = _open_debt_filter(customer)
    rows = db.query(Sale).filter(*flt).order_by(Sale.created_at.desc()).limit(limit).all()
    parts = breakdowns(db, rows)
    out = []
    for s in rows:
        debts = parts[s.id]["debt"]
        if not debts:
            exr = float(s.exchange_rate or 1) or 1.0
            code = (s.currency.code if getattr(s, "currency", None) else "UZS") or "UZS"
            rest_uzs = float(s.total_amount or 0) - float(s.paid_amount or 0) * exr
            debts = {code: round(rest_uzs if code == "UZS" else rest_uzs / exr, 2)}
        out.append((s, debts))
    total_uzs = db.query(func.coalesce(func.sum(
        func.coalesce(Sale.total_amount, 0) - func.coalesce(Sale.paid_amount, 0) * sale_rate()), 0)).filter(*flt).scalar()
    return out, float(total_uzs or 0)


def debt_summary(db: Session, customer, limit: int = 15) -> dict:
    total = float(customer.debt_balance or 0)
    by_cur = {k: float(v or 0) for k, v in (customer.debt_balances or {}).items() if abs(float(v or 0)) > 0.01}
    has_debt = total > 0.01 or any(v > 0.01 for v in by_cur.values())
    sales, sales_uzs = open_debt_sales(db, customer, limit) if has_debt else ([], 0.0)
    uzs_only = not by_cur or set(by_cur) == {"UZS"}
    unlinked = total - sales_uzs if uzs_only else 0.0
    return {
        "has_debt": has_debt,
        "total": total,
        "by_currency": by_cur if not uzs_only else {},
        "debt_limit": float(customer.debt_limit or 0),
        "unlinked": unlinked if unlinked > 1 else 0.0,
        "sales": sales,
    }
