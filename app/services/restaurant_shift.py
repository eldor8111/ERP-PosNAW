"""R5.3: restoranda smena. Yopishdan oldin ochiq cheklar ro'yxati va smena hisobotining restoran qismi.

Ochiq cheklar smena filiali bo'yicha olinadi (cheklarni ofitsiantlar ochadi, kassir smenasiga bog'lanmagan).
Tushum, xizmat haqi, choy puli va chegirma smenadagi sotuvlarga bog'langan to'langan cheklardan olinadi;
bekor qilishlar smena vaqtida filialda bekor qilingan (oshxonaga yuborilgan) taomlar va cheklar.
"""
from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy.orm import Session, selectinload

from app.models.restaurant import Hall, RestaurantTable
from app.models.restaurant_order import RestaurantOrder, RestaurantOrderItem
from app.models.sale import Sale
from app.models.shift import Shift
from app.models.user import User

ZERO = Decimal("0")
OPEN_STATUSES = ("open", "prechecked")
OPEN_LIMIT = 200


def _f(v) -> float:
    return float(Decimal(str(v or 0)))


def _naive(dt):
    if dt is not None and dt.tzinfo is not None:
        return dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


def _window(shift: Shift):
    start = _naive(shift.opened_at)
    end = _naive(shift.closed_at) if shift.closed_at is not None else datetime.now(timezone.utc).replace(tzinfo=None)
    return start, end


def open_orders(db: Session, shift: Shift) -> list:
    """Smena filialidagi to'lanmagan cheklar (open, prechecked)."""
    q = db.query(RestaurantOrder).filter(
        RestaurantOrder.company_id == shift.company_id,
        RestaurantOrder.status.in_(OPEN_STATUSES),
    )
    if shift.branch_id is not None:
        q = q.filter(RestaurantOrder.branch_id == shift.branch_id)
    rows = q.order_by(RestaurantOrder.opened_at, RestaurantOrder.id).limit(OPEN_LIMIT).all()
    if not rows:
        return []
    table_ids = {o.table_id for o in rows if o.table_id}
    hall_ids = {o.hall_id for o in rows if o.hall_id}
    user_ids = {o.waiter_id for o in rows if o.waiter_id}
    tables = {t.id: t.name for t in db.query(RestaurantTable.id, RestaurantTable.name)
              .filter(RestaurantTable.id.in_(table_ids))} if table_ids else {}
    halls = {h.id: h.name for h in db.query(Hall.id, Hall.name).filter(Hall.id.in_(hall_ids))} if hall_ids else {}
    users = {u.id: u.name for u in db.query(User.id, User.name).filter(User.id.in_(user_ids))} if user_ids else {}
    return [{
        "id": o.id,
        "number": o.number,
        "daily_no": o.daily_no,
        "offline_no": o.offline_no,
        "status": o.status,
        "order_type": o.order_type,
        "table_name": tables.get(o.table_id),
        "hall_name": halls.get(o.hall_id),
        "waiter_name": users.get(o.waiter_id),
        "guests": o.guests,
        "total": _f(o.total),
        "opened_at": o.opened_at,
    } for o in rows]


def shift_summary(db: Session, shift: Shift, sale_filter) -> dict:
    """Smena hisobotining restoran qismi. `sale_filter` — smenaga tegishli sotuvlar sharti (shifts router)."""
    paid = db.query(RestaurantOrder).join(Sale, Sale.id == RestaurantOrder.sale_id).filter(
        RestaurantOrder.company_id == shift.company_id,
        RestaurantOrder.status == "paid",
        sale_filter,
        Sale.status != "cancelled",
    ).all()
    start, end = _window(shift)
    branch_cond = [RestaurantOrder.company_id == shift.company_id]
    if shift.branch_id is not None:
        branch_cond.append(RestaurantOrder.branch_id == shift.branch_id)

    cancelled_items = db.query(RestaurantOrderItem).join(
        RestaurantOrder, RestaurantOrder.id == RestaurantOrderItem.order_id,
    ).filter(
        *branch_cond,
        RestaurantOrderItem.status == "cancelled",
        RestaurantOrderItem.cancelled_at >= start,
        RestaurantOrderItem.cancelled_at <= end,
    ).all()
    items_sum = sum((Decimal(str(it.quantity)) * (Decimal(str(it.unit_price)) + Decimal(str(it.modifiers_total or 0)))
                     for it in cancelled_items), ZERO)
    written_off = sum(1 for it in cancelled_items if it.write_off)

    cancelled_orders = db.query(RestaurantOrder).filter(
        *branch_cond,
        RestaurantOrder.status == "cancelled",
        RestaurantOrder.merged_into_id.is_(None),
        RestaurantOrder.cancelled_at >= start,
        RestaurantOrder.cancelled_at <= end,
    ).count()

    open_rows = open_orders(db, shift) if shift.status == "open" else []
    return {
        "paid_orders": len(paid),
        "revenue": _f(sum((Decimal(str(o.total or 0)) for o in paid), ZERO)),
        "subtotal": _f(sum((Decimal(str(o.subtotal or 0)) for o in paid), ZERO)),
        "service_total": _f(sum((Decimal(str(o.service_amount or 0)) for o in paid), ZERO)),
        "tips_total": _f(sum((Decimal(str(o.tips_amount or 0)) for o in paid), ZERO)),
        "discount_total": _f(sum((Decimal(str(o.discount_amount or 0)) for o in paid), ZERO)),
        "discount_orders": sum(1 for o in paid if Decimal(str(o.discount_amount or 0)) > 0),
        "cancelled_items": len(cancelled_items),
        "cancelled_items_total": _f(items_sum),
        "cancelled_written_off": written_off,
        "cancelled_orders": cancelled_orders,
        "open_orders": open_rows,
        "open_total": round(sum(o["total"] for o in open_rows), 2),
    }
