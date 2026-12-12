"""R8.3: stol QR menyusi.

Stol ustidagi QR (`/m/{token}`) ochiq havola: mehmon menyuni ko'radi (stop-list, qo'shimchalar, rasm), sozlama yoqiq
bo'lsa o'zi buyurtma beradi va ofitsiantni yoki hisobni chaqiradi. Buyurtma shu stolning ochiq chekiga qatorlar
bo'lib tushadi (chek bo'lmasa ochiladi). Sukut bo'yicha qatorlar qoralama: ofitsiant ko'rib oshxonaga yuboradi
(`qr_auto_send_kitchen` yoqilsa darhol oshxonaga). Har buyurtma va chaqiruv zalda `restaurant_table_calls` yozuvi
bo'lib ko'rinadi, ofitsiant "bajarildi" qiladi.

Himoya: token tasodifiy (192 bit), stol nofaol bo'lsa yoki QR menyu o'chiq bo'lsa 404; buyurtma soni stol bo'yicha
cheklangan; bir xil chaqiruv bajarilmaguncha qayta yaratilmaydi.
"""
import secrets
import time
from collections import defaultdict, deque
from datetime import datetime, timezone
from decimal import Decimal
from typing import Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models.restaurant import Hall, RestaurantTable, RestaurantTableCall
from app.models.restaurant_order import RestaurantOrder

CALL_KINDS = ("waiter", "bill", "order")
ORDER_LIMIT = 6              # stol bo'yicha 10 daqiqada eng ko'p buyurtma
ORDER_WINDOW = 600
MAX_LINES = 30
_order_hits = defaultdict(deque)


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _f(v) -> float:
    return float(v or 0)


def new_token() -> str:
    return secrets.token_urlsafe(24)


def ensure_tokens(db: Session, tables) -> None:
    for t in tables:
        if not t.qr_token:
            t.qr_token = new_token()
    db.flush()


def branch_tables(db: Session, company_id: int, branch_id: int) -> list:
    return (db.query(RestaurantTable, Hall).join(Hall, Hall.id == RestaurantTable.hall_id)
            .filter(Hall.company_id == company_id, Hall.branch_id == branch_id, Hall.is_active == True,  # noqa: E712
                    RestaurantTable.is_active == True)  # noqa: E712
            .order_by(Hall.sort_order, Hall.id, RestaurantTable.id).all())


def resolve(db: Session, token: str):
    """Token -> (stol, zal, korxona, sozlamalar). QR menyu ishlamasa 404 (sababini oshkor qilmaydi)."""
    from app.models.company import Company
    from app.services.restaurant import is_restaurant_company, restaurant_settings_of
    from app.services.restaurant_tariff import feature_on
    if not token or len(token) > 40:
        raise HTTPException(status_code=404, detail="Menyu topilmadi")
    t = db.query(RestaurantTable).filter(RestaurantTable.qr_token == token, RestaurantTable.is_active == True).first()  # noqa: E712
    hall = db.get(Hall, t.hall_id) if t is not None else None
    company = db.get(Company, t.company_id) if t is not None else None
    if t is None or hall is None or not hall.is_active or company is None or not is_restaurant_company(company):
        raise HTTPException(status_code=404, detail="Menyu topilmadi")
    if not feature_on(db, company.id, "qr_menu"):
        raise HTTPException(status_code=404, detail="Menyu topilmadi")
    settings = restaurant_settings_of(company)
    if not settings.get("qr_menu_enabled", True):
        raise HTTPException(status_code=404, detail="Menyu hozir yopiq")
    return t, hall, company, settings


def table_order(db: Session, table: RestaurantTable) -> Optional[RestaurantOrder]:
    return (db.query(RestaurantOrder).filter(RestaurantOrder.company_id == table.company_id,
                                             RestaurantOrder.table_id == table.id,
                                             RestaurantOrder.status.in_(("open", "prechecked")))
            .order_by(RestaurantOrder.id.desc()).first())


GUEST_STATUS = {"draft": "waiting", "sent": "cooking", "cooking": "cooking", "ready": "ready", "served": "served"}


def guest_order_out(o: Optional[RestaurantOrder]) -> Optional[dict]:
    if o is None:
        return None
    return {"daily_no": o.daily_no, "status": o.status, "subtotal": _f(o.subtotal),
            "service_amount": _f(o.service_amount), "service_pct": _f(o.service_pct),
            "discount_amount": _f(o.discount_amount), "total": _f(o.total),
            "items": [{"name": it.name, "quantity": float(it.quantity),
                       "modifiers": [m.get("name") for m in (it.modifiers or [])],
                       "status": GUEST_STATUS.get(it.status, it.status),
                       "amount": _f(Decimal(str(it.quantity)) * (Decimal(str(it.unit_price))
                                                                + Decimal(str(it.modifiers_total or 0))))}
                      for it in o.items if it.status != "cancelled"]}


def open_calls(db: Session, table_id: int) -> list:
    return (db.query(RestaurantTableCall).filter(RestaurantTableCall.table_id == table_id,
                                                 RestaurantTableCall.resolved_at.is_(None)).all())


def add_call(db: Session, table: RestaurantTable, hall: Hall, kind: str, order_id: Optional[int] = None):
    """Bajarilmagan bir xil chaqiruv bo'lsa yangisi yaratilmaydi (qayta bosish xavfsiz)."""
    if kind not in CALL_KINDS:
        raise HTTPException(status_code=400, detail="Chaqiruv turi noto'g'ri")
    ex = next((c for c in open_calls(db, table.id) if c.kind == kind), None)
    if ex is not None:
        if order_id and not ex.order_id:
            ex.order_id = order_id
        return ex, False
    c = RestaurantTableCall(company_id=table.company_id, branch_id=hall.branch_id, table_id=table.id,
                            order_id=order_id, kind=kind, created_at=_now())
    db.add(c)
    db.flush()
    return c, True


def _rate_limit(table_id: int) -> None:
    q = _order_hits[table_id]
    now = time.monotonic()
    while q and now - q[0] > ORDER_WINDOW:
        q.popleft()
    if len(q) >= ORDER_LIMIT:
        raise HTTPException(status_code=429, detail="Buyurtmalar juda ko'p. Ofitsiantni chaqiring.")
    q.append(now)


def place_order(db: Session, table: RestaurantTable, hall: Hall, company, settings: dict, rows: list,
                comment: Optional[str] = None) -> RestaurantOrder:
    from app.services import restaurant_orders as svc
    from app.services.restaurant_delivery import BotUser
    if not settings.get("qr_order_enabled"):
        raise HTTPException(status_code=403, detail="QR orqali buyurtma yoqilmagan. Ofitsiantni chaqiring.")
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
        if not 1 <= qty <= 20:
            raise HTTPException(status_code=400, detail=f"{i}-qator: miqdor 1 dan 20 gacha")
        clean.append({"product_id": r.get("product_id"), "quantity": qty, "modifiers": r.get("modifiers") or [],
                      "comment": (r.get("comment") or "").strip()[:300] or None})
    o = table_order(db, table)
    if o is not None and o.status == "prechecked":
        raise HTTPException(status_code=409, detail="Hisob chiqarilgan. Yangi buyurtma uchun ofitsiantni chaqiring.")
    _rate_limit(table.id)
    bot = BotUser(company.id)
    if o is None:
        o = svc.open_order(db, bot, settings, branch_id=hall.branch_id, order_type="dine_in", table_id=table.id,
                           guests=1, comment=None)
        o.source = "qr"
    else:
        o = svc.get_order(db, company.id, o.id, lock=True)
    svc.add_items(db, bot, o, settings, clean)
    note = (comment or "").strip()[:200]
    if note:
        o.comment = ((o.comment + "; ") if o.comment else "")[:290] + note
        o.comment = o.comment[:500]
    if settings.get("qr_auto_send_kitchen"):
        from app.services.sale_delivery_service import acting_user
        actor = acting_user(db, company.id)
        if actor is not None:
            svc.send_to_kitchen(db, actor, o, settings, None)
    add_call(db, table, hall, "order", o.id)
    from app.core.audit import log_action
    log_action(db=db, action="REST_QR_ORDER", entity_type="restaurant_order", entity_id=o.id, user_id=None,
               company_id=company.id, branch_id=hall.branch_id,
               new_values={"table_id": table.id, "lines": len(clean), "total": float(o.total or 0)})
    return o


def calls_for_branch(db: Session, company_id: int, branch_id: int) -> list:
    rows = (db.query(RestaurantTableCall, RestaurantTable.name)
            .join(RestaurantTable, RestaurantTable.id == RestaurantTableCall.table_id)
            .filter(RestaurantTableCall.company_id == company_id, RestaurantTableCall.branch_id == branch_id,
                    RestaurantTableCall.resolved_at.is_(None))
            .order_by(RestaurantTableCall.created_at).all())
    return [call_out(c, name) for c, name in rows]


def call_out(c: RestaurantTableCall, table_name: Optional[str] = None) -> dict:
    return {"id": c.id, "table_id": c.table_id, "table_name": table_name, "kind": c.kind, "order_id": c.order_id,
            "created_at": c.created_at.replace(tzinfo=timezone.utc).isoformat() if c.created_at else None}
