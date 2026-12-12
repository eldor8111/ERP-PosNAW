"""Stol QR menyusi (R8.3).

Ochiq (avtorizatsiyasiz), mehmon telefoni uchun:
GET  /public/qr/{token}          — restoran, stol, menyu, stolning ochiq cheki, imkoniyatlar
POST /public/qr/{token}/order    — buyurtma {items:[{product_id, quantity, modifiers, comment}], comment}
POST /public/qr/{token}/call     — chaqiruv {kind: waiter | bill}

Xodimlar:
GET  /restaurant/qr/tables?branch_id           — stollar va QR tokenlari (yo'q bo'lsa yaratiladi)
POST /restaurant/qr/tables/{id}/regenerate     — yangi QR (eski QR ishlamay qoladi)
GET  /restaurant/calls?branch_id               — bajarilmagan chaqiruvlar
POST /restaurant/calls/{id}/resolve            — bajarildi
"""
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.audit import log_action
from app.core.branch_context import BranchContext, get_branch_context
from app.core.dependencies import get_current_user, require_roles
from app.core.features import require_restaurant, require_restaurant_feature
from app.database import get_db
from app.models.restaurant import RestaurantTable, RestaurantTableCall, Hall
from app.models.user import User, UserRole
from app.services import restaurant_orders as svc
from app.services import restaurant_qr as qr

public = APIRouter(prefix="/public/qr", tags=["Restoran: QR menyu (ochiq)"])
router = APIRouter(prefix="/restaurant", tags=["Restoran: QR menyu"],
                   dependencies=[Depends(require_restaurant), Depends(require_restaurant_feature("qr_menu"))])

EDIT_ROLES = (UserRole.super_admin, UserRole.admin, UserRole.director, UserRole.manager)


class QrItemIn(BaseModel):
    product_id: int
    quantity: int = 1
    modifiers: Optional[List[int]] = None
    comment: Optional[str] = None


class QrOrderIn(BaseModel):
    items: List[QrItemIn]
    comment: Optional[str] = None


class QrCallIn(BaseModel):
    kind: str = "waiter"


def _flags(settings: dict) -> dict:
    return {"order": bool(settings.get("qr_order_enabled")), "call": bool(settings.get("qr_call_enabled", True))}


@public.get("/{token}")
def qr_menu(token: str, db: Session = Depends(get_db)):
    from app.models.branch import Branch
    from app.services.restaurant_delivery import public_menu
    t, hall, company, settings = qr.resolve(db, token)
    branch = db.get(Branch, hall.branch_id)
    calls = qr.open_calls(db, t.id)
    return {
        "company": {"name": company.name},
        "branch": {"name": branch.name if branch else None, "address": getattr(branch, "address", None),
                   "phone": getattr(branch, "phone", None)},
        "table": {"name": t.name, "hall": hall.name},
        "features": _flags(settings),
        "service_pct": float(hall.service_pct if hall.service_pct is not None else settings.get("service_pct") or 0),
        "menu": public_menu(db, company, hall.branch_id, settings),
        "order": qr.guest_order_out(qr.table_order(db, t)),
        "pending_calls": sorted({c.kind for c in calls if c.kind in ("waiter", "bill")}),
    }


@public.post("/{token}/order", status_code=201)
def qr_order(token: str, payload: QrOrderIn, db: Session = Depends(get_db)):
    t, hall, company, settings = qr.resolve(db, token)
    o = qr.place_order(db, t, hall, company, settings, [i.model_dump() for i in payload.items], payload.comment)
    db.commit()
    db.refresh(o)
    return qr.guest_order_out(o)


@public.post("/{token}/call")
def qr_call(token: str, payload: QrCallIn, db: Session = Depends(get_db)):
    t, hall, company, settings = qr.resolve(db, token)
    if not settings.get("qr_call_enabled", True):
        raise HTTPException(status_code=403, detail="Chaqiruv yoqilmagan")
    if payload.kind not in ("waiter", "bill"):
        raise HTTPException(status_code=400, detail="Chaqiruv turi: waiter yoki bill")
    o = qr.table_order(db, t)
    c, created = qr.add_call(db, t, hall, payload.kind, o.id if o else None)
    db.commit()
    return {"ok": True, "kind": payload.kind, "created": created}


# ── xodimlar ─────────────────────────────────────────────────────

def _orders_perm(db: Session, user: User) -> dict:
    settings = svc.settings_for(db, user.company_id)
    if not svc.rest_perms(user, settings).get("orders"):
        raise HTTPException(status_code=403, detail="Cheklar bilan ishlashga ruxsat yo'q")
    return settings


@router.get("/qr/tables")
def qr_tables(branch_id: Optional[int] = None, db: Session = Depends(get_db),
              user: User = Depends(require_roles(*EDIT_ROLES)), ctx: BranchContext = Depends(get_branch_context)):
    bid = svc.branch_for(db, user, ctx, branch_id)
    rows = qr.branch_tables(db, user.company_id, bid)
    qr.ensure_tokens(db, [t for t, _ in rows])
    db.commit()
    settings = svc.settings_for(db, user.company_id)
    return {
        "branch_id": bid,
        "settings": {k: settings.get(k) for k in ("qr_menu_enabled", "qr_order_enabled", "qr_call_enabled",
                                                  "qr_auto_send_kitchen")},
        "tables": [{"table_id": t.id, "name": t.name, "hall_id": h.id, "hall": h.name, "token": t.qr_token}
                   for t, h in rows],
    }


@router.post("/qr/tables/{table_id}/regenerate")
def qr_regenerate(table_id: int, db: Session = Depends(get_db), user: User = Depends(require_roles(*EDIT_ROLES)),
                  ctx: BranchContext = Depends(get_branch_context)):
    t = db.query(RestaurantTable).filter(RestaurantTable.id == table_id,
                                         RestaurantTable.company_id == user.company_id).first()
    hall = db.get(Hall, t.hall_id) if t is not None else None
    if t is None or hall is None:
        raise HTTPException(status_code=404, detail="Stol topilmadi")
    if ctx.allowed_branch_ids is not None and hall.branch_id not in ctx.allowed_branch_ids:
        raise HTTPException(status_code=403, detail="Bu filialga ruxsat yo'q")
    t.qr_token = qr.new_token()
    log_action(db=db, action="REST_QR_REGENERATE", entity_type="restaurant_table", entity_id=t.id, user_id=user.id)
    db.commit()
    return {"table_id": t.id, "token": t.qr_token}


@router.get("/calls")
def list_calls(branch_id: Optional[int] = None, db: Session = Depends(get_db),
               user: User = Depends(get_current_user), ctx: BranchContext = Depends(get_branch_context)):
    _orders_perm(db, user)
    bid = svc.branch_for(db, user, ctx, branch_id)
    return qr.calls_for_branch(db, user.company_id, bid)


@router.post("/calls/{call_id}/resolve")
def resolve_call(call_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user),
                 ctx: BranchContext = Depends(get_branch_context)):
    _orders_perm(db, user)
    c = db.query(RestaurantTableCall).filter(RestaurantTableCall.id == call_id,
                                             RestaurantTableCall.company_id == user.company_id).first()
    if c is None:
        raise HTTPException(status_code=404, detail="Chaqiruv topilmadi")
    if ctx.allowed_branch_ids is not None and c.branch_id not in ctx.allowed_branch_ids:
        raise HTTPException(status_code=403, detail="Bu filialga ruxsat yo'q")
    if c.resolved_at is None:
        c.resolved_at = qr._now()
        c.resolved_by = user.id
        db.commit()
    return {"ok": True}
