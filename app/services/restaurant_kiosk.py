"""Fast-food: o'zi buyurtma berish kiosk va buyurtma raqami ekrani.

Kiosk (`/kiosk?t=<token>`, qurilma turi 'kiosk'): mijoz "shu yerda" yoki "olib ketish"ni tanlaydi, menyudan
(stop-list, qo'shimchalar, vaqt davri narxi) savat yig'adi va buyurtma beradi. Chek `source = 'kiosk'`, stolsiz,
buyurtma raqami (`daily_no`) ekranda ko'rsatiladi; to'lov kassada (mavjud to'lov va fiskal chek). Oshxonaga:
sozlama `kiosk_kitchen_on` — 'paid' (to'langach, sukut) yoki 'order' (darhol).

Raqam ekrani (`/board?t=<token>`, qurilma turi 'board'): bugungi stolsiz cheklar — "Tayyorlanmoqda" (oshxonaga
yuborilgan, hammasi tayyor emas) va "Tayyor" (hamma taom tayyor). Kassir "Berildi" bosganda taomlar berilgan
hisoblanadi va raqam ekrandan ketadi.
"""
import time as _time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models.restaurant_order import RestaurantOrder

BOARD_HOURS = 8
ORDER_LIMIT = 30          # bitta kioskdan 10 daqiqada
ORDER_WINDOW = 600
MAX_LINES = 40
_hits = defaultdict(deque)


def _f(v) -> float:
    return float(v or 0)


def device(db: Session, token: Optional[str], kind: str):
    from app.routers.restaurant_terminal import _terminal
    from app.services.restaurant_tariff import feature_on
    t = _terminal(db, token, kinds=(kind,))
    if not feature_on(db, t.company_id, "kiosk"):
        raise HTTPException(status_code=403, detail="Kiosk tarifingizga kirmaydi")
    t.last_used_at = datetime.now(timezone.utc)
    return t


def _rate(terminal_id: int) -> None:
    q = _hits[terminal_id]
    now = _time.monotonic()
    while q and now - q[0] > ORDER_WINDOW:
        q.popleft()
    if len(q) >= ORDER_LIMIT:
        raise HTTPException(status_code=429, detail="Buyurtmalar juda ko'p, birozdan keyin urinib ko'ring")
    q.append(now)


def place_order(db: Session, t, settings: dict, data: dict) -> RestaurantOrder:
    from app.services import restaurant_orders as svc
    from app.services.restaurant_delivery import BotUser
    order_type = data.get("order_type") or "takeaway"
    if order_type not in ("dine_in", "takeaway"):
        raise HTTPException(status_code=400, detail="Buyurtma turi: shu yerda yoki olib ketish")
    if order_type == "dine_in" and not settings.get("kiosk_dine_in", True):
        raise HTTPException(status_code=400, detail="Shu yerda ovqatlanish kioskda yoqilmagan")
    if order_type == "takeaway" and not settings.get("kiosk_takeaway", True):
        raise HTTPException(status_code=400, detail="Olib ketish kioskda yoqilmagan")
    rows = data.get("items") or []
    if not rows:
        raise HTTPException(status_code=400, detail="Savat bo'sh")
    if len(rows) > MAX_LINES:
        raise HTTPException(status_code=400, detail=f"Bir buyurtmada {MAX_LINES} tagacha qator")
    clean = []
    for i, r in enumerate(rows, start=1):
        try:
            qty = int(r.get("quantity") or 0)
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail=f"{i}-qator: miqdor noto'g'ri")
        if not 1 <= qty <= 30:
            raise HTTPException(status_code=400, detail=f"{i}-qator: miqdor 1 dan 30 gacha")
        clean.append({"product_id": r.get("product_id"), "quantity": qty, "modifiers": r.get("modifiers") or [],
                      "comment": (r.get("comment") or "").strip()[:300] or None})
    _rate(t.id)
    bot = BotUser(t.company_id)
    # stolsiz: avval 'takeaway' bilan ochiladi (stol talab qilinmaydi), keyin tur qo'yiladi
    o = svc.open_order(db, bot, settings, branch_id=t.branch_id, order_type="takeaway", table_id=None, guests=1,
                       comment=(data.get("comment") or None))
    o.order_type = order_type
    o.source = "kiosk"
    svc.add_items(db, bot, o, settings, clean)
    if settings.get("kiosk_kitchen_on") == "order":
        from app.services.sale_delivery_service import acting_user
        actor = acting_user(db, t.company_id)
        if actor is not None:
            svc.send_to_kitchen(db, actor, o, settings, None)
    svc.recalc(db, o, settings)
    from app.core.audit import log_action
    log_action(db=db, action="REST_KIOSK_ORDER", entity_type="restaurant_order", entity_id=o.id, user_id=None,
               company_id=t.company_id, branch_id=t.branch_id,
               new_values={"terminal_id": t.id, "order_type": order_type, "total": float(o.total or 0)})
    return o


def kiosk_order_out(o: RestaurantOrder) -> dict:
    return {"id": o.id, "daily_no": o.daily_no, "order_type": o.order_type, "status": o.status,
            "subtotal": _f(o.subtotal), "service_amount": _f(o.service_amount), "total": _f(o.total),
            "sent": any(it.status != "draft" for it in o.items if it.status != "cancelled"),
            "items": [{"name": it.name, "quantity": float(it.quantity),
                       "modifiers": [m.get("name") for m in (it.modifiers or [])],
                       "amount": _f(Decimal(str(it.quantity)) * (Decimal(str(it.unit_price))
                                                               + Decimal(str(it.modifiers_total or 0))))}
                      for it in o.items if it.status != "cancelled"]}


def board(db: Session, company_id: int, branch_id: int) -> dict:
    since = (datetime.now(timezone.utc) - timedelta(hours=BOARD_HOURS)).replace(tzinfo=None)
    rows = (db.query(RestaurantOrder).filter(RestaurantOrder.company_id == company_id,
                                             RestaurantOrder.branch_id == branch_id,
                                             RestaurantOrder.table_id.is_(None),
                                             RestaurantOrder.order_type.in_(("dine_in", "takeaway")),
                                             RestaurantOrder.status.in_(("open", "prechecked", "paid")),
                                             RestaurantOrder.opened_at >= since)
            .order_by(RestaurantOrder.daily_no).all())
    preparing, ready = [], []
    for o in rows:
        live = [it for it in o.items if it.status != "cancelled"]
        if not live or any(it.status == "draft" for it in live):
            continue                                     # hali oshxonaga yuborilmagan (masalan, kiosk, to'lov kutilmoqda)
        if all(it.status == "served" for it in live):
            continue
        rec = {"id": o.id, "daily_no": o.daily_no, "order_type": o.order_type, "paid": o.status == "paid",
               "source": o.source}
        if all(it.status in ("ready", "served") for it in live):
            last = max((it.ready_at for it in live if it.ready_at), default=None)
            rec["ready_at"] = last.replace(tzinfo=timezone.utc).isoformat() if last else None
            ready.append(rec)
        else:
            preparing.append(rec)
    return {"preparing": preparing, "ready": ready}


def hand_over(db: Session, user, order: RestaurantOrder) -> None:
    """Kassir buyurtmani mijozga berdi: tayyor taomlar 'berildi' bo'ladi (raqam ekrandan ketadi)."""
    from app.services import restaurant_orders as svc
    live = [it for it in order.items if it.status != "cancelled"]
    if not live or not all(it.status in ("ready", "served") for it in live):
        raise HTTPException(status_code=409, detail="Buyurtma hali to'liq tayyor emas")
    now = datetime.now(timezone.utc)
    for it in live:
        if it.status == "ready":
            it.status = "served"
            it.served_at = now
    svc.bump(order)
    from app.core.audit import log_action
    log_action(db=db, action="REST_ORDER_HANDED", entity_type="restaurant_order", entity_id=order.id, user_id=user.id)
