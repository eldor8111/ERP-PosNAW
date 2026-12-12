"""Vaqtga bog'liq menyu va narx (R1.6).

GET    /restaurant/menu-periods[?branch_id]   — davrlar va qoidalar, hozir amaldagilari
POST   /restaurant/menu-periods               — yangi davr {name, start_time, end_time, weekdays, branch_id, rules}
PUT    /restaurant/menu-periods/{id}          — o'zgartirish (rules berilsa ro'yxat to'liq almashtiriladi)
DELETE /restaurant/menu-periods/{id}
GET    /restaurant/menu-periods/preview?branch_id&at=YYYY-MM-DDTHH:MM — shu vaqtdagi narx va mavjudlik

Ko'rish: menyu rollari; o'zgartirish: admin, direktor, menejer.
"""
from datetime import datetime
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.audit import log_action
from app.core.dependencies import require_roles
from app.core.features import require_restaurant
from app.database import get_db
from app.models.product import Product, ProductStatus
from app.models.restaurant import RestaurantMenuPeriod
from app.models.user import User
from app.routers.restaurant_menu import EDIT_ROLES, READ_ROLES
from app.services import restaurant_pricing as pricing

router = APIRouter(prefix="/restaurant/menu-periods", tags=["Restoran: vaqtga bog'liq menyu"],
                   dependencies=[Depends(require_restaurant)])


class RuleIn(BaseModel):
    product_id: Optional[int] = None
    category_id: Optional[int] = None
    mode: str
    price: Optional[float] = None
    pct: Optional[float] = None


class PeriodIn(BaseModel):
    name: Optional[str] = None
    branch_id: Optional[int] = None
    weekdays: Optional[List[int]] = None
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    is_active: Optional[bool] = None
    sort_order: Optional[int] = None
    rules: Optional[List[RuleIn]] = None


def _get(db: Session, user: User, pid: int) -> RestaurantMenuPeriod:
    p = db.query(RestaurantMenuPeriod).filter(RestaurantMenuPeriod.id == pid,
                                              RestaurantMenuPeriod.company_id == user.company_id).first()
    if p is None:
        raise HTTPException(status_code=404, detail="Davr topilmadi")
    return p


@router.get("")
def list_periods(branch_id: Optional[int] = None, db: Session = Depends(get_db),
                 user: User = Depends(require_roles(*READ_ROLES))):
    q = db.query(RestaurantMenuPeriod).filter(RestaurantMenuPeriod.company_id == user.company_id)
    if branch_id is not None:
        q = q.filter((RestaurantMenuPeriod.branch_id.is_(None)) | (RestaurantMenuPeriod.branch_id == branch_id))
    now = pricing.local_now()
    return {"now": now.strftime("%Y-%m-%dT%H:%M"),
            "periods": [pricing.period_out(p, now) for p in
                        q.order_by(RestaurantMenuPeriod.sort_order, RestaurantMenuPeriod.start_time, RestaurantMenuPeriod.id)]}


@router.post("", status_code=201)
def create_period(payload: PeriodIn, db: Session = Depends(get_db), user: User = Depends(require_roles(*EDIT_ROLES))):
    data = payload.model_dump(exclude_unset=True)
    if data.get("rules") is not None:
        data["rules"] = [r.model_dump() for r in payload.rules]
    p = pricing.save_period(db, user.company_id, None, data)
    log_action(db=db, action="REST_MENU_PERIOD_CREATE", entity_type="menu_period", entity_id=p.id, user_id=user.id,
               new_values=pricing.period_out(p))
    db.commit()
    db.refresh(p)
    return pricing.period_out(p)


@router.put("/{period_id}")
def update_period(period_id: int, payload: PeriodIn, db: Session = Depends(get_db),
                  user: User = Depends(require_roles(*EDIT_ROLES))):
    p = _get(db, user, period_id)
    old = pricing.period_out(p)
    data = payload.model_dump(exclude_unset=True)
    if data.get("rules") is not None:
        data["rules"] = [r.model_dump() for r in payload.rules]
    pricing.save_period(db, user.company_id, p, data)
    log_action(db=db, action="REST_MENU_PERIOD_UPDATE", entity_type="menu_period", entity_id=p.id, user_id=user.id,
               old_values=old, new_values=pricing.period_out(p))
    db.commit()
    db.refresh(p)
    return pricing.period_out(p)


@router.delete("/{period_id}")
def delete_period(period_id: int, db: Session = Depends(get_db), user: User = Depends(require_roles(*EDIT_ROLES))):
    p = _get(db, user, period_id)
    old = pricing.period_out(p)
    db.delete(p)
    log_action(db=db, action="REST_MENU_PERIOD_DELETE", entity_type="menu_period", entity_id=period_id,
               user_id=user.id, old_values=old)
    db.commit()
    return {"ok": True}


@router.get("/preview")
def preview(branch_id: Optional[int] = None, at: Optional[str] = None, db: Session = Depends(get_db),
            user: User = Depends(require_roles(*READ_ROLES))):
    """Tanlangan vaqtda qaysi taom qancha turadi va sotiladimi (sozlashni tekshirish uchun)."""
    try:
        when = datetime.strptime(at, "%Y-%m-%dT%H:%M") if at else pricing.local_now()
    except ValueError:
        raise HTTPException(status_code=400, detail="Vaqt: YYYY-MM-DDTHH:MM")
    book = pricing.PriceBook(db, user.company_id, branch_id, now=when)
    items = (db.query(Product).filter(Product.company_id == user.company_id, Product.is_deleted == False,  # noqa: E712
                                      Product.status == ProductStatus.active,
                                      Product.item_kind.in_(("dish", "goods"))).order_by(Product.name).all())
    rows = []
    for p in items:
        price, label = book.price_info(p)
        ok, why = book.availability(p)
        base = book.base_price(p)
        if label or not ok or base != pricing._money(p.sale_price):
            rows.append({"product_id": p.id, "name": p.name, "base": float(pricing._money(p.sale_price)),
                         "branch_price": float(base) if base != pricing._money(p.sale_price) else None,
                         "price": float(price), "period": label, "available": ok, "reason": why})
    return {"at": when.strftime("%Y-%m-%dT%H:%M"), "active_periods": [p.name for p in book.active], "items": rows}
