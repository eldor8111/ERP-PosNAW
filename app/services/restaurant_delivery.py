"""R8.2: restoran yetkazish va olib ketish (Telegram Mini App).

Oqim: mijoz Mini App'da restoran menyusidan (qo'shimchalar, stop-list, rasm) buyurtma beradi -> `restaurant_orders`
ga `order_type = delivery | takeaway`, `source = 'telegram'`, `delivery_status = 'new'` bilan tushadi. Sozlama
`delivery_auto_send_kitchen` yoqiq bo'lsa darhol oshxonaga yuboriladi, aks holda operator "Qabul qilish" bosadi.
Keyin: tayyor -> kuryerga biriktirish (mavjud kuryer moduli va kuryer boti) -> yo'lda -> yetkazildi. To'lov mavjud
restoran to'lovi orqali (Sale, fiskal chek), yetkazish haqi alohida "Yetkazib berish" qatori.

Yetkazish narxi: filialda faol zonalar bo'lsa manzil nuqtasi zonaga tushishi shart (radius yoki poligon), narx,
eng kam buyurtma va "shu summadan bepul" zonadan olinadi. Zona yo'q bo'lsa korxonaning umumiy yetkazish narxi.
"""
import logging
import math
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from typing import Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models.branch import Branch
from app.models.product import Product, ProductStatus
from app.models.restaurant import RestaurantDeliveryZone
from app.models.restaurant_order import RestaurantOrder

log = logging.getLogger("restaurant.delivery")

ZERO = Decimal("0")
SOURCE = "telegram"
STATUSES = ("new", "accepted", "ready", "on_way", "delivered")
PAY_METHODS = ("cash", "card")
MAX_LINES = 50

STATUS_TEXT = {
    "new": "Buyurtmangiz qabul qilindi, tez orada tasdiqlanadi.",
    "accepted": "Buyurtmangiz tasdiqlandi va tayyorlanmoqda.",
    "ready_takeaway": "Buyurtmangiz tayyor, olib ketishingiz mumkin.",
    "ready": "Buyurtmangiz tayyor, kuryerga topshirilmoqda.",
    "on_way": "Buyurtmangiz yo'lda.",
    "delivered": "Buyurtmangiz yetkazildi. Yoqimli ishtaha!",
    "delivered_takeaway": "Buyurtmangiz berildi. Yoqimli ishtaha!",
    "cancelled": "Buyurtmangiz bekor qilindi.",
}


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _money(v) -> Decimal:
    return Decimal(str(v or 0)).quantize(Decimal("0.01"))


def _f(v) -> float:
    return float(v or 0)


class BotUser:
    """Foydalanuvchisiz (Telegram) kontekst uchun: chek va qatorlar `created_by`/`waiter_id` siz yoziladi."""
    role = None
    permissions = {}

    def __init__(self, company_id: int):
        self.id = None
        self.company_id = company_id
        self.name = "Telegram"
        self.branch_id = None


# ── geometriya ───────────────────────────────────────────────────

def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0088
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


def point_in_polygon(lat: float, lng: float, poly: list) -> bool:
    """Nur otish usuli; poly — [[lat, lng], ...] (kamida 3 nuqta)."""
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        yi, xi = float(poly[i][0]), float(poly[i][1])
        yj, xj = float(poly[j][0]), float(poly[j][1])
        if (yi > lat) != (yj > lat):
            x_cross = (xj - xi) * (lat - yi) / (yj - yi) + xi
            if lng < x_cross:
                inside = not inside
        j = i
    return inside


def zone_contains(z: RestaurantDeliveryZone, lat: float, lng: float) -> bool:
    if z.kind == "polygon":
        return bool(z.polygon) and len(z.polygon) >= 3 and point_in_polygon(lat, lng, z.polygon)
    if z.center_lat is None or z.center_lng is None or not z.radius_km:
        return False
    return haversine_km(float(z.center_lat), float(z.center_lng), lat, lng) <= float(z.radius_km)


# ── zonalar ──────────────────────────────────────────────────────

def zone_out(z: RestaurantDeliveryZone) -> dict:
    return {"id": z.id, "branch_id": z.branch_id, "name": z.name, "kind": z.kind,
            "center_lat": _f(z.center_lat) if z.center_lat is not None else None,
            "center_lng": _f(z.center_lng) if z.center_lng is not None else None,
            "radius_km": _f(z.radius_km) if z.radius_km is not None else None,
            "polygon": z.polygon or None, "fee": _f(z.fee), "min_order": _f(z.min_order),
            "free_from": _f(z.free_from) if z.free_from is not None else None, "eta_min": z.eta_min,
            "sort_order": z.sort_order, "is_active": bool(z.is_active)}


def zones_for(db: Session, company_id: int, branch_id: Optional[int] = None, active_only: bool = False) -> list:
    q = db.query(RestaurantDeliveryZone).filter(RestaurantDeliveryZone.company_id == company_id)
    if branch_id is not None:
        q = q.filter(RestaurantDeliveryZone.branch_id == branch_id)
    if active_only:
        q = q.filter(RestaurantDeliveryZone.is_active == True)  # noqa: E712
    return q.order_by(RestaurantDeliveryZone.sort_order, RestaurantDeliveryZone.fee, RestaurantDeliveryZone.id).all()


def _num(v, label: str, lo: float, hi: float, allow_none: bool = False) -> Optional[Decimal]:
    if v is None or v == "":
        if allow_none:
            return None
        raise HTTPException(status_code=400, detail=f"{label} kiritilmagan")
    try:
        d = Decimal(str(v))
    except (InvalidOperation, ValueError):
        raise HTTPException(status_code=400, detail=f"{label}: son bo'lishi kerak")
    if not d.is_finite() or not lo <= float(d) <= hi:
        raise HTTPException(status_code=400, detail=f"{label}: {lo:g} dan {hi:g} gacha")
    return d


def save_zone(db: Session, company_id: int, z: Optional[RestaurantDeliveryZone], data: dict) -> RestaurantDeliveryZone:
    name = (data.get("name") if data.get("name") is not None else (z.name if z else "")).strip()
    if not name:
        raise HTTPException(status_code=400, detail="Zona nomini kiriting")
    branch_id = data.get("branch_id", z.branch_id if z else None)
    b = db.query(Branch).filter(Branch.id == branch_id, Branch.company_id == company_id).first() if branch_id else None
    if b is None:
        raise HTTPException(status_code=400, detail="Filial topilmadi")
    kind = data.get("kind", z.kind if z else "radius")
    if kind not in ("radius", "polygon"):
        raise HTTPException(status_code=400, detail="Zona turi: radius yoki polygon")
    merged = {k: data.get(k, getattr(z, k) if z else None) for k in
              ("center_lat", "center_lng", "radius_km", "polygon", "fee", "min_order", "free_from", "eta_min",
               "sort_order", "is_active")}
    center_lat = center_lng = radius = None
    polygon = None
    if kind == "radius":
        center_lat = _num(merged["center_lat"], "Markaz kengligi", -90, 90)
        center_lng = _num(merged["center_lng"], "Markaz uzunligi", -180, 180)
        radius = _num(merged["radius_km"], "Radius (km)", 0.1, 200)
    else:
        pts = merged["polygon"]
        if not isinstance(pts, list) or not 3 <= len(pts) <= 200:
            raise HTTPException(status_code=400, detail="Poligon 3 tadan 200 tagacha nuqtadan iborat bo'lsin")
        polygon = []
        for i, pt in enumerate(pts, start=1):
            if not isinstance(pt, (list, tuple)) or len(pt) != 2:
                raise HTTPException(status_code=400, detail=f"Poligon {i}-nuqta: [kenglik, uzunlik]")
            polygon.append([float(_num(pt[0], f"{i}-nuqta kengligi", -90, 90)),
                            float(_num(pt[1], f"{i}-nuqta uzunligi", -180, 180))])
    fee = _num(merged["fee"] if merged["fee"] is not None else 0, "Yetkazish narxi", 0, 10_000_000)
    min_order = _num(merged["min_order"] if merged["min_order"] is not None else 0, "Eng kam buyurtma", 0, 100_000_000)
    free_from = _num(merged["free_from"], "Bepul yetkazish summasi", 0, 100_000_000, allow_none=True)
    eta = _num(merged["eta_min"], "Yetkazish vaqti (daqiqa)", 0, 600, allow_none=True)
    if z is None:
        z = RestaurantDeliveryZone(company_id=company_id)
        db.add(z)
    z.name, z.branch_id, z.kind = name[:100], b.id, kind
    z.center_lat, z.center_lng, z.radius_km, z.polygon = center_lat, center_lng, radius, polygon
    z.fee, z.min_order, z.free_from = fee, min_order, (free_from if free_from and free_from > 0 else None)
    z.eta_min = int(eta) if eta is not None else None
    z.sort_order = int(merged["sort_order"] or 0)
    z.is_active = True if merged["is_active"] is None else bool(merged["is_active"])
    db.flush()
    return z


# ── narx ─────────────────────────────────────────────────────────

def quote(db: Session, company, settings: dict, branch_id: int, order_type: str, lat, lng, subtotal) -> dict:
    """Yetkazish narxi. ok=False bo'lsa `reason` mijozga ko'rsatiladi."""
    subtotal = _money(subtotal)
    if order_type == "takeaway":
        if not settings.get("takeaway_enabled", True):
            return {"ok": False, "reason": "Olib ketish hozir qabul qilinmaydi", "fee": 0.0}
        return {"ok": True, "fee": 0.0, "zone_id": None, "zone_name": None, "min_order": 0.0, "eta_min": None}
    if order_type != "delivery":
        raise HTTPException(status_code=400, detail="Buyurtma turi: delivery yoki takeaway")
    if not settings.get("delivery_enabled", True):
        return {"ok": False, "reason": "Yetkazib berish hozir qabul qilinmaydi", "fee": 0.0}
    zones = zones_for(db, company.id, branch_id, active_only=True)
    if not zones:
        return {"ok": True, "fee": _f(_money(getattr(company, "delivery_fee", 0) or 0)), "zone_id": None,
                "zone_name": None, "min_order": 0.0, "eta_min": None}
    if lat is None or lng is None:
        return {"ok": False, "reason": "Manzilni xaritada belgilang (joylashuvni yuboring)", "fee": 0.0,
                "need_location": True}
    try:
        lat, lng = float(lat), float(lng)
    except (TypeError, ValueError):
        return {"ok": False, "reason": "Joylashuv noto'g'ri", "fee": 0.0, "need_location": True}
    zone = next((z for z in zones if zone_contains(z, lat, lng)), None)
    if zone is None:
        return {"ok": False, "reason": "Bu manzil yetkazish hududidan tashqarida", "fee": 0.0, "outside": True}
    fee = _money(zone.fee)
    if zone.free_from is not None and subtotal >= _money(zone.free_from):
        fee = ZERO
    out = {"ok": True, "fee": _f(fee), "zone_id": zone.id, "zone_name": zone.name, "min_order": _f(zone.min_order),
           "free_from": _f(zone.free_from) if zone.free_from is not None else None, "eta_min": zone.eta_min}
    if subtotal < _money(zone.min_order):
        out.update({"ok": False, "reason": f"Bu hududga eng kam buyurtma {int(zone.min_order):,} so'm".replace(",", " ")})
    return out


# ── Mini App menyusi ─────────────────────────────────────────────

def online_branches(db: Session, company_id: int) -> list:
    return (db.query(Branch).filter(Branch.company_id == company_id, Branch.is_active == True)  # noqa: E712
            .order_by(Branch.id).all())


def resolve_branch(db: Session, company, customer, branch_id: Optional[int]) -> int:
    branches = online_branches(db, company.id)
    ids = [b.id for b in branches]
    if not ids:
        raise HTTPException(status_code=400, detail="Faol filial yo'q")
    if branch_id is not None:
        if int(branch_id) not in ids:
            raise HTTPException(status_code=400, detail="Filial topilmadi")
        return int(branch_id)
    for cand in (getattr(customer, "branch_id", None) if customer else None,
                 getattr(company, "shop_default_branch_id", None)):
        if cand in ids:
            return cand
    return ids[0]


def public_menu(db: Session, company, branch_id: int, settings: dict) -> dict:
    from app.models.category import Category
    from app.services import restaurant_modifiers as mod_svc
    from app.services import restaurant_stops as stops
    cid = company.id
    items = (db.query(Product).filter(Product.company_id == cid, Product.is_deleted == False,  # noqa: E712
                                      Product.status == ProductStatus.active,
                                      Product.item_kind.in_(("dish", "goods")))
             .order_by(Product.name).all())
    mods = mod_svc.groups_by_product(db, cid, [p.id for p in items if p.item_kind == "dish"])
    st = stops.status(db, cid, branch_id, settings)
    unavailable = set(st["unavailable"])
    used_cats = {p.category_id for p in items if p.category_id}
    cats = (db.query(Category).filter(Category.company_id == cid, Category.id.in_(used_cats or {0}),
                                      Category.is_deleted == False).all())  # noqa: E712
    used_groups = {g for gl in mods.values() for g in gl}
    groups = [g for g in mod_svc.list_groups(db, cid, include_inactive=False) if g["id"] in used_groups]
    for g in groups:
        g.pop("product_ids", None)
        g["modifiers"] = [{"id": m["id"], "name": m["name"], "price": m["price"]}
                          for m in g["modifiers"] if m["is_active"]]
    return {
        "branch_id": branch_id,
        "categories": [{"id": c.id, "name": c.name} for c in sorted(cats, key=lambda c: c.name.lower())],
        "items": [{"id": p.id, "name": p.name, "category_id": p.category_id,
                   "price": st["prices"].get(str(p.id), _f(_money(p.sale_price))),      # R1.6
                   "period": st["price_labels"].get(str(p.id)),
                   "image_url": getattr(p, "image_url", None), "unit": p.unit, "kind": p.item_kind,
                   "description": (getattr(p, "description", None) or None),
                   "modifier_group_ids": mods.get(p.id, []),
                   "available": p.id not in unavailable,
                   "remaining": st["remaining"].get(str(p.id))} for p in items],
        "modifier_groups": groups,
    }


# ── buyurtma ─────────────────────────────────────────────────────

def create_online_order(db: Session, company, customer, settings: dict, data: dict) -> RestaurantOrder:
    from app.services import restaurant_orders as svc
    order_type = (data.get("order_type") or "delivery").strip().lower()
    if order_type not in ("delivery", "takeaway"):
        raise HTTPException(status_code=400, detail="Buyurtma turi: yetkazish yoki olib ketish")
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
        if not 1 <= qty <= 50:
            raise HTTPException(status_code=400, detail=f"{i}-qator: miqdor 1 dan 50 gacha")
        clean.append({"product_id": r.get("product_id"), "quantity": qty, "modifiers": r.get("modifiers") or [],
                      "comment": (r.get("comment") or "").strip()[:300] or None})
    pay_method = (data.get("pay_method") or "cash").strip().lower()
    if pay_method not in PAY_METHODS:
        raise HTTPException(status_code=400, detail="To'lov usuli: naqd yoki karta")
    address = (data.get("address") or "").strip()[:500] or None
    phone = (data.get("phone") or "").strip()[:32] or (customer.phone if customer else None)
    if order_type == "delivery" and not address:
        raise HTTPException(status_code=400, detail="Yetkazish manzilini kiriting")
    if not phone:
        raise HTTPException(status_code=400, detail="Telefon raqamini kiriting")
    branch_id = resolve_branch(db, company, customer, data.get("branch_id"))
    lat, lng = data.get("lat"), data.get("lng")
    for v, lo, hi in ((lat, -90, 90), (lng, -180, 180)):
        if v is not None:
            try:
                ok = lo <= float(v) <= hi
            except (TypeError, ValueError):
                ok = False
            if not ok:
                raise HTTPException(status_code=400, detail="Joylashuv noto'g'ri")

    bot = BotUser(company.id)
    o = svc.open_order(db, bot, settings, branch_id=branch_id, order_type=order_type, table_id=None, guests=1,
                       comment=data.get("comment"), customer_id=customer.id if customer else None)
    svc.add_items(db, bot, o, settings, clean)
    q = quote(db, company, settings, branch_id, order_type, lat, lng, o.subtotal)
    if not q["ok"]:
        raise HTTPException(status_code=400, detail={"code": "DELIVERY_QUOTE", "message": q["reason"], **q})
    o.source = SOURCE
    o.delivery_status = "new"
    o.pay_method = pay_method
    o.contact_phone = phone
    if order_type == "delivery":
        o.delivery_address = address
        o.delivery_lat = Decimal(str(lat)) if lat is not None else None
        o.delivery_lng = Decimal(str(lng)) if lng is not None else None
        o.delivery_fee = _money(q["fee"])
        o.zone_id = q.get("zone_id")
    svc.recalc(db, o, settings)
    db.flush()
    if settings.get("delivery_auto_send_kitchen"):
        from app.services.sale_delivery_service import acting_user
        actor = acting_user(db, company.id)
        if actor is not None:
            accept(db, actor, o, settings)
    from app.core.audit import log_action
    log_action(db=db, action="REST_ONLINE_ORDER", entity_type="restaurant_order", entity_id=o.id, user_id=None,
               company_id=company.id, branch_id=branch_id,
               new_values={"order_type": order_type, "total": float(o.total), "fee": float(o.delivery_fee or 0),
                           "customer_id": customer.id if customer else None})
    return o


def ensure_online(o: RestaurantOrder) -> None:
    if o.delivery_status is None:
        raise HTTPException(status_code=400, detail="Bu chek onlayn buyurtma emas")
    if o.status == "cancelled":
        raise HTTPException(status_code=409, detail="Buyurtma bekor qilingan")


def accept(db: Session, user, o: RestaurantOrder, settings: dict) -> None:
    """Operator tasdig'i: taomlar oshxonaga yuboriladi."""
    from app.services import restaurant_orders as svc
    ensure_online(o)
    if o.delivery_status != "new":
        raise HTTPException(status_code=409, detail="Buyurtma allaqachon qabul qilingan")
    if any(it.status == "draft" for it in o.items):
        svc.send_to_kitchen(db, user, o, settings, None)
    o.delivery_status = "accepted"
    o.accepted_at = _now()
    svc.bump(o)


NEXT = {
    "ready": ("accepted",),
    "on_way": ("accepted", "ready"),
    "delivered": ("accepted", "ready", "on_way"),
}


def set_status(db: Session, user, o: RestaurantOrder, status: str) -> None:
    from app.services import restaurant_orders as svc
    ensure_online(o)
    if status not in NEXT:
        raise HTTPException(status_code=400, detail="Holat: ready, on_way yoki delivered")
    if status == "on_way" and o.order_type != "delivery":
        raise HTTPException(status_code=400, detail="Olib ketish buyurtmasi yo'lga chiqmaydi")
    if o.delivery_status not in NEXT[status]:
        raise HTTPException(status_code=409, detail="Bu holatga o'tib bo'lmaydi")
    now = _now()
    o.delivery_status = status
    if status == "ready":
        o.ready_at = now
    elif status == "on_way":
        o.on_way_at = now
    else:
        o.delivered_at = now
    svc.bump(o)


def assign_courier(db: Session, o: RestaurantOrder, courier_id: Optional[int]):
    from app.models.courier import Courier
    from app.services import restaurant_orders as svc
    ensure_online(o)
    if o.order_type != "delivery":
        raise HTTPException(status_code=400, detail="Kuryer faqat yetkazish buyurtmasiga biriktiriladi")
    if o.delivery_status in ("delivered",):
        raise HTTPException(status_code=409, detail="Buyurtma yetkazilgan")
    if courier_id is None:
        o.courier_id = None
        svc.bump(o)
        return None
    c = db.query(Courier).filter(Courier.id == courier_id, Courier.company_id == o.company_id,
                                 Courier.is_active == True).first()  # noqa: E712
    if c is None:
        raise HTTPException(status_code=404, detail="Faol kuryer topilmadi")
    if c.branch_id is not None and c.branch_id != o.branch_id:
        raise HTTPException(status_code=400, detail="Kuryer boshqa filialga biriktirilgan")
    o.courier_id = c.id
    svc.bump(o)
    return c


def board(db: Session, company_id: int, branch_id: Optional[int], done: bool = False) -> list:
    q = db.query(RestaurantOrder).filter(RestaurantOrder.company_id == company_id,
                                         RestaurantOrder.delivery_status.isnot(None))
    if branch_id is not None:
        q = q.filter(RestaurantOrder.branch_id == branch_id)
    if done:
        from app.services.document_numbers import tashkent_today
        from datetime import time, timedelta
        start = datetime.combine(tashkent_today(), time.min) - timedelta(hours=5)
        q = q.filter(RestaurantOrder.status.in_(("paid", "cancelled")), RestaurantOrder.opened_at >= start)
        return q.order_by(RestaurantOrder.id.desc()).limit(200).all()
    from sqlalchemy import and_, or_
    # to'langan, lekin hali yetkazilmagan buyurtma ham faol ro'yxatda qoladi
    q = q.filter(or_(RestaurantOrder.status.in_(("open", "prechecked")),
                     and_(RestaurantOrder.status == "paid", RestaurantOrder.delivery_status != "delivered")))
    return q.order_by(RestaurantOrder.id).all()


def customer_orders(db: Session, company_id: int, customer_id: int, limit: int = 20) -> list:
    return (db.query(RestaurantOrder).filter(RestaurantOrder.company_id == company_id,
                                             RestaurantOrder.customer_id == customer_id,
                                             RestaurantOrder.source == SOURCE)
            .order_by(RestaurantOrder.id.desc()).limit(limit).all())


def customer_order_out(o: RestaurantOrder) -> dict:
    status = "cancelled" if o.status == "cancelled" else ("paid" if o.status == "paid" and o.delivery_status in
                                                          (None, "delivered") else o.delivery_status)
    return {"id": o.id, "daily_no": o.daily_no, "order_type": o.order_type, "status": status,
            "delivery_status": o.delivery_status, "paid": o.status == "paid",
            "subtotal": _f(o.subtotal), "delivery_fee": _f(o.delivery_fee), "total": _f(o.total),
            "address": o.delivery_address, "pay_method": o.pay_method,
            "created_at": o.opened_at.replace(tzinfo=timezone.utc).isoformat() if o.opened_at else None,
            "items": [{"name": it.name, "quantity": float(it.quantity),
                       "modifiers": [m.get("name") for m in (it.modifiers or [])],
                       "total": _f(Decimal(str(it.quantity)) * (Decimal(str(it.unit_price))
                                                               + Decimal(str(it.modifiers_total or 0))))}
                      for it in o.items if it.status != "cancelled"]}


# ── xabarnomalar ─────────────────────────────────────────────────

def _send(token: str, chat_id: str, text: str) -> None:
    """Telegram'ga yuborish (sinovlarda almashtiriladi)."""
    from app.services.sale_helpers import send_tg_sync
    send_tg_sync(token, chat_id, text)


def customer_message(o: RestaurantOrder, event: str) -> str:
    key = event
    if event in ("ready", "delivered") and o.order_type == "takeaway":
        key = f"{event}_takeaway"
    text = STATUS_TEXT.get(key, "")
    head = f"<b>Buyurtma #{o.daily_no}</b>"
    if event == "new":
        total = f"{int(Decimal(str(o.total or 0))):,}".replace(",", " ")
        return f"{head}\n{text}\nJami: {total} so'm"
    return f"{head}\n{text}"


def notify_customer(db: Session, order_id: int, event: str) -> None:
    """Fon vazifasi: mijozga korxona boti orqali holat xabari. Xato buyurtmaga ta'sir qilmaydi."""
    try:
        from app.models.company import Company
        from app.models.customer import Customer
        o = db.get(RestaurantOrder, order_id)
        if o is None or not o.customer_id:
            return
        company = db.get(Company, o.company_id)
        cust = db.get(Customer, o.customer_id)
        if not company or not company.tg_bot_token or not cust or not cust.tg_chat_id:
            return
        _send(company.tg_bot_token, cust.tg_chat_id, customer_message(o, event))
    except Exception as exc:  # pragma: no cover - tarmoq xatolari
        log.warning("R8.2 mijozga xabar yuborilmadi: %s", exc)


def courier_message(db: Session, o: RestaurantOrder) -> str:
    from app.models.customer import Customer
    cust = db.get(Customer, o.customer_id) if o.customer_id else None
    branch = db.get(Branch, o.branch_id)
    total = f"{int(Decimal(str(o.total or 0))):,}".replace(",", " ")
    lines = [f"<b>Yangi yetkazish: #{o.daily_no}</b>",
             f"Mijoz: {cust.name if cust else (o.contact_name or '-')}"]
    phone = o.contact_phone or (cust.phone if cust else None)
    if phone:
        lines.append(f"Tel: {phone}")
    if o.delivery_address:
        lines.append(f"Manzil: {o.delivery_address}")
    if branch:
        lines.append(f"Olib ketish: {branch.name}" + (f", {branch.address}" if branch.address else ""))
    pay = {"cash": "naqd", "card": "karta"}.get(o.pay_method or "", o.pay_method or "")
    lines.append(f"Summa: {total} so'm ({pay})")
    lines.append("Buyurtmalarim tugmasi orqali boshqaring.")
    return "\n".join(lines)


def notify_courier(db: Session, order_id: int) -> None:
    try:
        from app.models.company import Company
        from app.models.courier import Courier
        o = db.get(RestaurantOrder, order_id)
        if o is None or not o.courier_id:
            return
        c = db.get(Courier, o.courier_id)
        company = db.get(Company, o.company_id)
        if not c or not c.tg_chat_id or not company or not getattr(company, "courier_bot_token", None):
            return
        _send(company.courier_bot_token, c.tg_chat_id, courier_message(db, o))
    except Exception as exc:  # pragma: no cover
        log.warning("R8.2 kuryerga xabar yuborilmadi: %s", exc)
