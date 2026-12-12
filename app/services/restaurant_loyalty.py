"""R8.4: restoranda mijozlar va sodiqlik.

Mavjud mijozlar va `loyalty` (keshbek, ball, daraja) ustiga:
* chekka mijoz biriktirish (telefon, karta yoki ism bo'yicha qidiruv, tez qo'shish);
* mijozning shaxsiy chegirmasi biriktirilganda o'zi qo'llanadi (sozlama `customer_discount_auto`);
* tug'ilgan kun chegirmasi: tug'ilgan kundan +-N kun ichida, yiliga bir marta (`birthday_discount_pct`,
  `birthday_window_days`);
* tashriflar soni, jami va o'rtacha chek, oxirgi tashrif — restoranda to'langan cheklardan;
* bonus (keshbek) bilan to'lov — to'lov turi `cashback`, mavjud `create_sale` tekshiradi va yechadi.
Keshbek va ball yig'ish o'zgarmagan: `create_sale` mijozli sotuvda bajaradi.
"""
import re
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
from typing import Optional

from fastapi import HTTPException
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.models.customer import Customer
from app.models.restaurant_order import RestaurantOrder

ZERO = Decimal("0")
BIRTHDAY_REASON = "Tug'ilgan kun"
CUSTOMER_REASON = "Mijoz chegirmasi"


def _f(v) -> float:
    return float(v or 0)


def _today() -> date:
    from app.services.document_numbers import tashkent_today
    return tashkent_today()


# ── statistika ───────────────────────────────────────────────────

def stats(db: Session, company_id: int, customer_ids) -> dict:
    """{customer_id: {visits, spent, avg_check, last_visit}} — restoranda to'langan cheklar bo'yicha."""
    ids = [i for i in set(customer_ids or []) if i]
    if not ids:
        return {}
    rows = (db.query(RestaurantOrder.customer_id, func.count(RestaurantOrder.id),
                     func.coalesce(func.sum(RestaurantOrder.total), 0), func.max(RestaurantOrder.closed_at))
            .filter(RestaurantOrder.company_id == company_id, RestaurantOrder.status == "paid",
                    RestaurantOrder.customer_id.in_(ids))
            .group_by(RestaurantOrder.customer_id).all())
    out = {}
    for cid, n, total, last in rows:
        total = Decimal(str(total or 0))
        out[cid] = {"visits": int(n), "spent": _f(total), "avg_check": _f((total / n).quantize(Decimal("1"))) if n else 0.0,
                    "last_visit": last.replace(tzinfo=timezone.utc).isoformat() if last else None}
    return out


# ── tug'ilgan kun ────────────────────────────────────────────────

def birthday_delta(bd: Optional[date], today: date) -> Optional[int]:
    """Bugundan eng yaqin tug'ilgan kungacha kunlar (manfiy — o'tib ketgan). Yil chegarasi hisobga olinadi."""
    if bd is None:
        return None
    best = None
    for year in (today.year - 1, today.year, today.year + 1):
        try:
            d = bd.replace(year=year)
        except ValueError:
            d = date(year, 2, 28)
        delta = (d - today).days
        if best is None or abs(delta) < abs(best):
            best = delta
    return best


def birthday_used(db: Session, company_id: int, customer_id: int, today: date, exclude_order_id: Optional[int] = None) -> bool:
    """So'nggi 300 kun ichida tug'ilgan kun chegirmasi ishlatilganmi (bekor qilingan cheklar hisobga olinmaydi)."""
    since = datetime.combine(today - timedelta(days=300), time.min)
    q = db.query(RestaurantOrder.id).filter(RestaurantOrder.company_id == company_id,
                                            RestaurantOrder.customer_id == customer_id,
                                            RestaurantOrder.discount_reason == BIRTHDAY_REASON,
                                            RestaurantOrder.status != "cancelled",
                                            RestaurantOrder.opened_at >= since)
    if exclude_order_id:
        q = q.filter(RestaurantOrder.id != exclude_order_id)
    return q.first() is not None


def birthday_info(db: Session, c: Customer, settings: dict, exclude_order_id: Optional[int] = None) -> Optional[dict]:
    bd = getattr(c, "birth_date", None)
    if bd is None:
        return None
    today = _today()
    delta = birthday_delta(bd, today)
    pct = Decimal(str(settings.get("birthday_discount_pct") or 0))
    window = int(settings.get("birthday_window_days") or 0)
    in_window = delta is not None and abs(delta) <= window
    used = in_window and birthday_used(db, c.company_id, c.id, today, exclude_order_id)
    return {"date": bd.isoformat(), "days": delta, "in_window": in_window, "today": delta == 0,
            "discount_pct": float(pct), "available": bool(in_window and pct > 0 and not used), "used": bool(used)}


# ── chiqish ──────────────────────────────────────────────────────

def customer_card(db: Session, c: Customer, settings: dict, st: Optional[dict] = None,
                  exclude_order_id: Optional[int] = None) -> dict:
    from app.services.loyalty_service import get_loyalty_rules, tier_for
    rules = get_loyalty_rules(db, c.company_id)
    s = st if st is not None else stats(db, c.company_id, [c.id]).get(c.id)
    return {"id": c.id, "name": c.name, "phone": c.phone, "card_number": c.card_number, "address": c.address,
            "debt_balance": _f(c.debt_balance or 0),
            "bonus_balance": _f(c.bonus_balance), "loyalty_points": int(c.loyalty_points or 0),
            "points_value": _f(Decimal(str(c.loyalty_points or 0)) * rules.point_value),
            "tier": tier_for(c.loyalty_points, rules), "cashback_percent": _f(c.cashback_percent),
            "discount_percent": _f(c.discount_percent), "loyalty_enabled": rules.enabled,
            "visits": (s or {}).get("visits", 0), "spent": (s or {}).get("spent", 0.0),
            "avg_check": (s or {}).get("avg_check", 0.0), "last_visit": (s or {}).get("last_visit"),
            "birthday": birthday_info(db, c, settings, exclude_order_id)}


def lookup(db: Session, company_id: int, q: str, settings: dict, limit: int = 10) -> list:
    q = (q or "").strip()
    if len(q) < 2:
        return []
    digits = re.sub(r"\D", "", q)
    conds = [Customer.name.ilike(f"%{q}%")]
    if len(digits) >= 3:
        conds.append(func.replace(func.replace(func.replace(Customer.phone, "+", ""), " ", ""), "-", "").like(f"%{digits}%"))
        conds.append(Customer.card_number == digits)
    rows = (db.query(Customer).filter(Customer.company_id == company_id, Customer.is_active == True,  # noqa: E712
                                      or_(*conds))
            .order_by(Customer.name).limit(limit).all())
    st = stats(db, company_id, [c.id for c in rows])
    return [customer_card(db, c, settings, st.get(c.id, {})) for c in rows]


def get_customer(db: Session, company_id: int, customer_id: int) -> Customer:
    c = db.query(Customer).filter(Customer.id == customer_id, Customer.company_id == company_id).first()
    if c is None:
        raise HTTPException(status_code=404, detail="Mijoz topilmadi")
    if c.is_active is False:
        raise HTTPException(status_code=400, detail="Mijoz arxivlangan")
    return c


def quick_create(db: Session, company_id: int, name: str, phone: Optional[str], birth_date: Optional[date],
                 branch_id: Optional[int], address: Optional[str] = None) -> Customer:
    name = (name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Mijoz ismini kiriting")
    digits = re.sub(r"\D", "", phone or "")
    if len(digits) == 9:
        digits = "998" + digits
    if digits and not 9 <= len(digits) <= 15:
        raise HTTPException(status_code=400, detail="Telefon raqami noto'g'ri")
    if birth_date is not None and not (date(1900, 1, 1) <= birth_date <= _today()):
        raise HTTPException(status_code=400, detail="Tug'ilgan sana noto'g'ri")
    if digits:
        ex = (db.query(Customer).filter(Customer.company_id == company_id, Customer.is_active == True,  # noqa: E712
                                        func.replace(func.replace(func.replace(Customer.phone, "+", ""), " ", ""),
                                                     "-", "") == digits).first())
        if ex is not None:
            raise HTTPException(status_code=409, detail={"code": "CUSTOMER_EXISTS", "id": ex.id,
                                                         "message": f"Bu telefon bilan mijoz bor: {ex.name}"})
    from app.services.loyalty_service import get_loyalty_rules
    rules = get_loyalty_rules(db, company_id)
    c = Customer(company_id=company_id, name=name[:100], phone=digits or None, birth_date=birth_date,
                 branch_id=branch_id, cashback_percent=rules.default_cashback_percent, is_active=True,
                 address=(address or "").strip()[:500] or None)
    db.add(c)
    db.flush()
    return c


# ── chekka biriktirish va chegirmalar ────────────────────────────

def _rule_discount(order: RestaurantOrder) -> bool:
    return order.discount_reason in (BIRTHDAY_REASON, CUSTOMER_REASON)


def attach(db: Session, user, order: RestaurantOrder, settings: dict, customer: Optional[Customer]) -> None:
    from app.services import restaurant_orders as svc
    if order.status not in ("open", "prechecked"):
        raise HTTPException(status_code=409, detail="Chek yopilgan")
    svc.ensure_editable(order, settings)
    old = order.customer_id
    order.customer_id = customer.id if customer else None
    # avvalgi mijozning qoidaga ko'ra berilgan chegirmasi olib tashlanadi (qo'lda berilgani qoladi)
    if old != order.customer_id and _rule_discount(order):
        order.discount_pct, order.discount_amount, order.discount_reason = None, ZERO, None
    if customer is not None and settings.get("customer_discount_auto", True) and not order.discount_reason:
        pct = Decimal(str(customer.discount_percent or 0))
        if pct > 0 and (order.discount_pct is None and not (order.discount_amount or 0)):
            order.discount_pct, order.discount_amount, order.discount_reason = min(pct, Decimal("100")), ZERO, CUSTOMER_REASON
    svc.recalc(db, order, settings)
    svc.bump(order)
    from app.core.audit import log_action
    log_action(db=db, action="REST_ORDER_CUSTOMER", entity_type="restaurant_order", entity_id=order.id, user_id=user.id,
               old_values={"customer_id": old}, new_values={"customer_id": order.customer_id,
                                                            "discount_reason": order.discount_reason})


def apply_birthday(db: Session, user, order: RestaurantOrder, settings: dict) -> None:
    from app.services import restaurant_orders as svc
    svc.ensure_editable(order, settings)
    if not order.customer_id:
        raise HTTPException(status_code=400, detail="Avval mijozni biriktiring")
    c = get_customer(db, order.company_id, order.customer_id)
    info = birthday_info(db, c, settings, exclude_order_id=order.id)
    pct = Decimal(str(settings.get("birthday_discount_pct") or 0))
    if pct <= 0:
        raise HTTPException(status_code=400, detail="Tug'ilgan kun chegirmasi sozlanmagan")
    if info is None:
        raise HTTPException(status_code=400, detail="Mijozning tug'ilgan kuni kiritilmagan")
    if not info["in_window"]:
        raise HTTPException(status_code=409, detail="Tug'ilgan kun chegirmasi muddati emas")
    if info["used"]:
        raise HTTPException(status_code=409, detail="Tug'ilgan kun chegirmasi bu yil ishlatilgan")
    svc.recalc(db, order, settings)
    cur = Decimal(str(order.discount_pct)) if order.discount_pct is not None else (
        (Decimal(str(order.discount_amount or 0)) / Decimal(str(order.subtotal)) * 100) if order.subtotal else ZERO)
    if cur >= pct and order.discount_reason != BIRTHDAY_REASON and cur > 0:
        raise HTTPException(status_code=409, detail="Chekdagi chegirma kattaroq")
    order.discount_pct, order.discount_amount, order.discount_reason = pct, ZERO, BIRTHDAY_REASON
    svc.recalc(db, order, settings)
    svc.bump(order)
    from app.core.audit import log_action
    log_action(db=db, action="REST_BIRTHDAY_DISCOUNT", entity_type="restaurant_order", entity_id=order.id,
               user_id=user.id, new_values={"customer_id": c.id, "pct": float(pct)})


# ── hisobot ──────────────────────────────────────────────────────

def report(db: Session, company_id: int, branch_id: Optional[int], start: datetime, end: datetime, settings: dict,
           limit: int = 50) -> dict:
    from app.services.restaurant_reports import paid_orders
    paid = paid_orders(db, company_id, branch_id, start, end)
    total = sum((Decimal(str(o.total or 0)) for o in paid), ZERO)
    known = [o for o in paid if o.customer_id]
    by = {}
    for o in known:
        r = by.setdefault(o.customer_id, {"visits": 0, "spent": ZERO, "last": None})
        r["visits"] += 1
        r["spent"] += Decimal(str(o.total or 0))
        if o.closed_at and (r["last"] is None or o.closed_at > r["last"]):
            r["last"] = o.closed_at
    custs = {c.id: c for c in db.query(Customer).filter(Customer.id.in_(list(by) or [0]))}
    rows = sorted(by.items(), key=lambda kv: (-kv[1]["spent"], -kv[1]["visits"]))[:limit]
    known_total = sum((r["spent"] for r in by.values()), ZERO)
    # yaqin 7 kunda tug'ilgan kunlar (faol mijozlar, restoranda kamida bir marta bo'lgan)
    today = _today()
    visited = {cid for (cid,) in db.query(RestaurantOrder.customer_id).filter(
        RestaurantOrder.company_id == company_id, RestaurantOrder.status == "paid",
        RestaurantOrder.customer_id.isnot(None)).distinct()}
    upcoming = []
    if visited:
        for c in db.query(Customer).filter(Customer.id.in_(list(visited)), Customer.birth_date.isnot(None),
                                           Customer.is_active == True):  # noqa: E712
            d = birthday_delta(c.birth_date, today)
            if d is not None and 0 <= d <= 7:
                upcoming.append({"id": c.id, "name": c.name, "phone": c.phone, "date": c.birth_date.isoformat(), "days": d})
        upcoming.sort(key=lambda x: x["days"])
    birthday_orders = [o for o in paid if o.discount_reason == BIRTHDAY_REASON]
    return {
        "orders": len(paid), "revenue": _f(total),
        "identified_orders": len(known), "identified_revenue": _f(known_total),
        "identified_share": round(float(known_total / total * 100), 1) if total > 0 else 0.0,
        "customers": len(by),
        "avg_check_identified": _f((known_total / len(known)).quantize(Decimal("1"))) if known else 0.0,
        "avg_check_anonymous": _f(((total - known_total) / (len(paid) - len(known))).quantize(Decimal("1")))
        if len(paid) > len(known) else 0.0,
        "repeat_customers": sum(1 for r in by.values() if r["visits"] > 1),
        "birthday_discounts": len(birthday_orders),
        "birthday_discount_total": _f(sum((Decimal(str(o.discount_amount or 0)) for o in birthday_orders), ZERO)),
        "top": [{"id": cid, "name": custs[cid].name if cid in custs else "-",
                 "phone": custs[cid].phone if cid in custs else None, "visits": r["visits"], "spent": _f(r["spent"]),
                 "avg_check": _f((r["spent"] / r["visits"]).quantize(Decimal("1"))),
                 "bonus_balance": _f(custs[cid].bonus_balance) if cid in custs else 0.0,
                 "last_visit": r["last"].replace(tzinfo=timezone.utc).isoformat() if r["last"] else None}
                for cid, r in rows],
        "upcoming_birthdays": upcoming,
    }
