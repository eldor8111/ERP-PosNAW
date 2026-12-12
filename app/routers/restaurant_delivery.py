"""Restoran yetkazish va olib ketish paneli (R8.2).

GET    /restaurant/delivery?branch_id[&done=1]      — onlayn buyurtmalar (faol yoki bugun yopilganlar) va kuryerlar
POST   /restaurant/delivery/{id}/accept             — qabul qilish (taomlar oshxonaga yuboriladi)
POST   /restaurant/delivery/{id}/status             — {status: ready | on_way | delivered}
POST   /restaurant/delivery/{id}/courier            — {courier_id | null}
GET    /restaurant/delivery/zones?branch_id         — yetkazish zonalari
POST   /restaurant/delivery/zones                   — yangi zona
PUT    /restaurant/delivery/zones/{id}              — o'zgartirish
DELETE /restaurant/delivery/zones/{id}              — o'chirish
POST   /restaurant/delivery/quote                   — narxni tekshirish {branch_id, lat, lng, subtotal}

Panel: cheklar ruxsati (`orders`). Zonalar: admin, direktor, menejer.
"""
from typing import List, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.audit import log_action
from app.core.branch_context import BranchContext, get_branch_context
from app.core.dependencies import get_current_user, require_roles
from app.core.features import require_restaurant, require_restaurant_feature
from app.database import get_db
from app.models.restaurant import RestaurantDeliveryZone
from app.models.user import User, UserRole
from app.routers.restaurant_orders import _ctx_order, _order_out
from app.services import restaurant_delivery as dlv
from app.services import restaurant_orders as svc

router = APIRouter(prefix="/restaurant/delivery", tags=["Restoran: yetkazish"],
                   dependencies=[Depends(require_restaurant), Depends(require_restaurant_feature("delivery"))])

EDIT_ROLES = (UserRole.super_admin, UserRole.admin, UserRole.director, UserRole.manager)


class StatusIn(BaseModel):
    status: str


class CourierIn(BaseModel):
    courier_id: Optional[int] = None


class ZoneIn(BaseModel):
    branch_id: Optional[int] = None
    name: Optional[str] = None
    kind: Optional[str] = None
    center_lat: Optional[float] = None
    center_lng: Optional[float] = None
    radius_km: Optional[float] = None
    polygon: Optional[List[List[float]]] = None
    fee: Optional[float] = None
    min_order: Optional[float] = None
    free_from: Optional[float] = None
    eta_min: Optional[int] = None
    sort_order: Optional[int] = None
    is_active: Optional[bool] = None


class QuoteIn(BaseModel):
    branch_id: Optional[int] = None
    lat: Optional[float] = None
    lng: Optional[float] = None
    subtotal: float = 0


def _perms(db: Session, user: User):
    settings = svc.settings_for(db, user.company_id)
    if not svc.rest_perms(user, settings).get("orders"):
        raise HTTPException(status_code=403, detail="Buyurtmalar bilan ishlashga ruxsat yo'q")
    return settings


def _online(db: Session, user: User, ctx: BranchContext, order_id: int):
    _perms(db, user)
    o, settings = _ctx_order(db, user, ctx, order_id)
    dlv.ensure_online(o)
    return o, settings


def _couriers(db: Session, company_id: int, branch_id: int) -> list:
    from sqlalchemy import or_
    from app.models.courier import Courier
    rows = (db.query(Courier).filter(Courier.company_id == company_id, Courier.is_active == True,  # noqa: E712
                                     or_(Courier.branch_id.is_(None), Courier.branch_id == branch_id))
            .order_by(Courier.name).all())
    return [{"id": c.id, "name": c.name, "phone": c.phone, "transport": c.transport,
             "bot_linked": bool(c.tg_chat_id)} for c in rows]


@router.get("")
def board(branch_id: Optional[int] = None, done: bool = False, db: Session = Depends(get_db),
          user: User = Depends(get_current_user), ctx: BranchContext = Depends(get_branch_context)):
    settings = _perms(db, user)
    bid = svc.branch_for(db, user, ctx, branch_id)
    from app.models.company import Company
    company = db.get(Company, user.company_id)
    rows = dlv.board(db, user.company_id, bid, done=done)
    return {
        "branch_id": bid,
        "orders": [_order_out(db, o, settings) for o in rows],
        "couriers": _couriers(db, user.company_id, bid),
        "settings": {k: settings.get(k) for k in ("delivery_enabled", "takeaway_enabled", "delivery_auto_send_kitchen")},
        "flat_fee": float(getattr(company, "delivery_fee", 0) or 0),
        "bot_connected": bool(getattr(company, "tg_bot_token", None)),
        "courier_bot_connected": bool(getattr(company, "courier_bot_token", None)),
        "zones": len(dlv.zones_for(db, user.company_id, bid, active_only=True)),
    }


@router.post("/{order_id}/accept")
def accept(order_id: int, bg: BackgroundTasks, db: Session = Depends(get_db), user: User = Depends(get_current_user),
           ctx: BranchContext = Depends(get_branch_context)):
    o, settings = _online(db, user, ctx, order_id)
    dlv.accept(db, user, o, settings)
    log_action(db=db, action="REST_ONLINE_ACCEPT", entity_type="restaurant_order", entity_id=o.id, user_id=user.id)
    db.commit()
    bg.add_task(dlv.notify_customer, db, o.id, "accepted")
    db.refresh(o)
    return _order_out(db, o, settings)


@router.post("/{order_id}/status")
def set_status(order_id: int, payload: StatusIn, bg: BackgroundTasks, db: Session = Depends(get_db),
               user: User = Depends(get_current_user), ctx: BranchContext = Depends(get_branch_context)):
    o, settings = _online(db, user, ctx, order_id)
    dlv.set_status(db, user, o, payload.status)
    log_action(db=db, action="REST_ONLINE_STATUS", entity_type="restaurant_order", entity_id=o.id, user_id=user.id,
               new_values={"delivery_status": payload.status})
    db.commit()
    bg.add_task(dlv.notify_customer, db, o.id, payload.status)
    db.refresh(o)
    return _order_out(db, o, settings)


@router.post("/{order_id}/courier")
def set_courier(order_id: int, payload: CourierIn, bg: BackgroundTasks, db: Session = Depends(get_db),
                user: User = Depends(get_current_user), ctx: BranchContext = Depends(get_branch_context)):
    o, settings = _online(db, user, ctx, order_id)
    c = dlv.assign_courier(db, o, payload.courier_id)
    log_action(db=db, action="REST_ONLINE_COURIER", entity_type="restaurant_order", entity_id=o.id, user_id=user.id,
               new_values={"courier_id": payload.courier_id})
    db.commit()
    if c is not None:
        bg.add_task(dlv.notify_courier, db, o.id)
    db.refresh(o)
    return _order_out(db, o, settings)


@router.post("/quote")
def check_quote(payload: QuoteIn, db: Session = Depends(get_db), user: User = Depends(get_current_user),
                ctx: BranchContext = Depends(get_branch_context)):
    settings = _perms(db, user)
    bid = svc.branch_for(db, user, ctx, payload.branch_id)
    from app.models.company import Company
    return dlv.quote(db, db.get(Company, user.company_id), settings, bid, "delivery", payload.lat, payload.lng,
                     payload.subtotal)


# ── zonalar ──────────────────────────────────────────────────────

def _zone(db: Session, user: User, ctx: BranchContext, zone_id: int) -> RestaurantDeliveryZone:
    z = db.query(RestaurantDeliveryZone).filter(RestaurantDeliveryZone.id == zone_id,
                                                RestaurantDeliveryZone.company_id == user.company_id).first()
    if z is None:
        raise HTTPException(status_code=404, detail="Zona topilmadi")
    if ctx.allowed_branch_ids is not None and z.branch_id not in ctx.allowed_branch_ids:
        raise HTTPException(status_code=403, detail="Bu filialga ruxsat yo'q")
    return z


@router.get("/zones")
def list_zones(branch_id: Optional[int] = None, db: Session = Depends(get_db),
               user: User = Depends(get_current_user), ctx: BranchContext = Depends(get_branch_context)):
    _perms(db, user)
    bid = svc.branch_for(db, user, ctx, branch_id)
    return [dlv.zone_out(z) for z in dlv.zones_for(db, user.company_id, bid)]


@router.post("/zones", status_code=201)
def create_zone(payload: ZoneIn, db: Session = Depends(get_db), user: User = Depends(require_roles(*EDIT_ROLES)),
                ctx: BranchContext = Depends(get_branch_context)):
    data = payload.model_dump(exclude_unset=True)
    data["branch_id"] = svc.branch_for(db, user, ctx, payload.branch_id)
    z = dlv.save_zone(db, user.company_id, None, data)
    log_action(db=db, action="REST_ZONE_CREATE", entity_type="delivery_zone", entity_id=z.id, user_id=user.id,
               new_values=dlv.zone_out(z))
    db.commit()
    return dlv.zone_out(z)


@router.put("/zones/{zone_id}")
def update_zone(zone_id: int, payload: ZoneIn, db: Session = Depends(get_db),
                user: User = Depends(require_roles(*EDIT_ROLES)), ctx: BranchContext = Depends(get_branch_context)):
    z = _zone(db, user, ctx, zone_id)
    data = payload.model_dump(exclude_unset=True)
    if "branch_id" in data:
        data["branch_id"] = svc.branch_for(db, user, ctx, data["branch_id"])
    old = dlv.zone_out(z)
    dlv.save_zone(db, user.company_id, z, data)
    log_action(db=db, action="REST_ZONE_UPDATE", entity_type="delivery_zone", entity_id=z.id, user_id=user.id,
               old_values=old, new_values=dlv.zone_out(z))
    db.commit()
    return dlv.zone_out(z)


@router.delete("/zones/{zone_id}")
def delete_zone(zone_id: int, db: Session = Depends(get_db), user: User = Depends(require_roles(*EDIT_ROLES)),
                ctx: BranchContext = Depends(get_branch_context)):
    z = _zone(db, user, ctx, zone_id)
    old = dlv.zone_out(z)
    db.delete(z)
    log_action(db=db, action="REST_ZONE_DELETE", entity_type="delivery_zone", entity_id=zone_id, user_id=user.id,
               old_values=old)
    db.commit()
    return {"ok": True}
