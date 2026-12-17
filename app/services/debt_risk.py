"""Qarz toifalari: mijoz qarzini qancha vaqtdan beri to'lamayotganiga qarab yashil / sariq / qizil.

Qarz yoshi — to'lanmagan eng eski qismning sanasi. To'lovlar eng eski sotuvlarga ketma-ket (FIFO) yoziladi,
shuning uchun ochiq qarzli sotuvlar yangisidan eskisiga qarab joriy qarz yopilguncha yig'iladi: shu nuqtadagi
sotuv sanasi — qarz boshlangan kun. Eskidan qolib ketgan (to'lov yozilmagan) sotuvlar hisobga kirmaydi.
Sotuvlar qarzni to'liq qoplamasa (boshlang'ich/qo'lda kiritilgan qarz) — mijoz jurnalidagi eng eski qarz
yozuvi, u ham bo'lmasa mijoz qo'shilgan kun.

Toifa (standart): 7 kungacha — yashil, 8-30 kun — sariq, 30 kundan ko'p — qizil.
Faqat qarzi `min_amount` dan katta mijozlar toifalanadi; qolganlarida toifa yo'q (None).
"""
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import func, not_
from sqlalchemy.orm import Session

from app.models.customer import Customer
from app.models.customer_debt_log import CustomerDebtLog
from app.models.debt_risk_settings import DebtRiskSettings
from app.models.sale import Sale, SaleStatus
from app.utils.report_utils import is_return_doc, local_today, sale_rate

DEFAULTS = {
    "min_amount": 0.0, "yellow_days": 7, "red_days": 30,
    "notify_admin": True, "notify_customer": False, "customer_every_days": 7,
}
EPS = 0.01
_CHUNK = 2000


def get_settings(db: Session, company_id: int) -> dict:
    row = db.get(DebtRiskSettings, company_id)
    if row is None:
        return dict(DEFAULTS)
    return {
        "min_amount": float(row.min_amount or 0), "yellow_days": int(row.yellow_days),
        "red_days": int(row.red_days), "notify_admin": bool(row.notify_admin),
        "notify_customer": bool(row.notify_customer), "customer_every_days": int(row.customer_every_days),
    }


def save_settings(db: Session, company_id: int, data: dict) -> dict:
    row = db.get(DebtRiskSettings, company_id)
    if row is None:
        row = DebtRiskSettings(company_id=company_id, **{k: v for k, v in DEFAULTS.items()})
        db.add(row)
    for k in DEFAULTS:
        if k in data and data[k] is not None:
            setattr(row, k, Decimal(str(data[k])) if k == "min_amount" else data[k])
    db.flush()
    return get_settings(db, company_id)


def category(days: int, settings: dict) -> str:
    if days > settings["red_days"]:
        return "red"
    if days > settings["yellow_days"]:
        return "yellow"
    return "green"


def _as_date(v) -> date:
    return v.date() if isinstance(v, datetime) else v


def debt_since(db: Session, company_id: int, debts: dict) -> dict:
    """{customer_id: joriy qarz (so'm)} -> {customer_id: qarz boshlangan sana}."""
    ids = [cid for cid, d in debts.items() if d > EPS]
    out, acc = {}, {cid: 0.0 for cid in ids}
    for i in range(0, len(ids), _CHUNK):
        part = ids[i:i + _CHUNK]
        rows = (
            db.query(Sale.customer_id, Sale.created_at, Sale.total_amount, Sale.paid_amount, Sale.exchange_rate)
            .filter(Sale.company_id == company_id, Sale.customer_id.in_(part),
                    Sale.status.in_((SaleStatus.completed, SaleStatus.partial_refund)),
                    not_(is_return_doc()),
                    Sale.total_amount - Sale.paid_amount * sale_rate() > EPS)
            .order_by(Sale.customer_id, Sale.created_at.desc(), Sale.id.desc())
        )
        for cid, created, total, paid, rate in rows:
            if acc[cid] >= debts[cid] - EPS:
                continue                       # qarz yangiroq sotuvlar bilan yopildi — eskisi hisobga kirmaydi
            r = float(rate or 0) or 1.0
            acc[cid] += float(total or 0) - float(paid or 0) * r
            if created is not None:
                out[cid] = _as_date(created)
    uncovered = [cid for cid in ids if acc[cid] < debts[cid] - EPS]
    for i in range(0, len(uncovered), _CHUNK):
        part = uncovered[i:i + _CHUNK]
        first = dict(
            db.query(CustomerDebtLog.customer_id, func.min(CustomerDebtLog.created_at))
            .filter(CustomerDebtLog.customer_id.in_(part), CustomerDebtLog.delta_uzs > 0)
            .group_by(CustomerDebtLog.customer_id)
        )
        joined = dict(db.query(Customer.id, Customer.created_at).filter(Customer.id.in_(part)))
        for cid in part:
            older = first.get(cid) or joined.get(cid)
            if older is not None:
                d = _as_date(older)
                out[cid] = min(d, out[cid]) if cid in out else d
    return out


def classify(db: Session, company_id: int, customers, settings: dict = None, today: date = None) -> dict:
    """customers: Customer obyektlari (id, debt_balance). -> {customer_id: (toifa, kun, qarz)}."""
    settings = settings or get_settings(db, company_id)
    today = today or local_today()
    floor = max(float(settings["min_amount"] or 0), EPS)
    debts = {c.id: float(c.debt_balance or 0) for c in customers if float(c.debt_balance or 0) > floor}
    since = debt_since(db, company_id, debts)
    out = {}
    for cid, debt in debts.items():
        d = since.get(cid)
        days = max(0, (today - d).days) if d else 0
        out[cid] = (category(days, settings), days, debt)
    return out


def attach(db: Session, company_id: int, customers) -> None:
    """Ro'yxat javobi uchun: har bir mijozga `_debt_risk` va `_debt_days` (CustomerOut shu maydonlarni o'qiydi)."""
    customers = list(customers)
    if not customers:
        return
    res = classify(db, company_id, customers)
    for c in customers:
        r = res.get(c.id)
        c._debt_risk = r[0] if r else None
        c._debt_days = r[1] if r else None


def company_debtors(db: Session, company_id: int, settings: dict = None) -> list:
    """Korxonaning toifalangan qarzdorlari: [(Customer, toifa, kun, qarz)], eng ko'p qarzdan boshlab."""
    settings = settings or get_settings(db, company_id)
    floor = max(float(settings["min_amount"] or 0), EPS)
    custs = db.query(Customer).filter(
        Customer.company_id == company_id, Customer.is_active.is_(True), Customer.debt_balance > floor,
    ).all()
    res = classify(db, company_id, custs, settings)
    rows = [(c, *res[c.id]) for c in custs if c.id in res]
    rows.sort(key=lambda r: -r[3])
    return rows
