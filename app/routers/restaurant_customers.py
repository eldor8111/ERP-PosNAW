"""Restoranda mijozlar va sodiqlik (R8.4).

GET  /restaurant/customers/lookup?q=              — telefon, karta yoki ism bo'yicha (keshbek, ball, tashriflar,
                                                    o'rtacha chek, tug'ilgan kun)
POST /restaurant/customers                        — tez qo'shish {name, phone, birth_date}
PUT  /restaurant/orders/{id}/customer             — chekka biriktirish {customer_id | null}
POST /restaurant/orders/{id}/birthday-discount    — tug'ilgan kun chegirmasi
GET  /restaurant/reports/customers?date_from&date_to — mijozlar hisoboti

Cheklar ruxsati (`orders`). Hisobot: hisobot rollari va filial doirasi.
"""
from datetime import date, timedelta
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.branch_context import BranchContext, get_branch_context
from app.core.dependencies import get_current_user
from app.core.features import require_restaurant
from app.core.report_scope import ReportScope, report_scope_dep
from app.database import get_db
from app.models.user import User
from app.routers.restaurant_orders import _ctx_order, _done
from app.services import restaurant_loyalty as loy
from app.services import restaurant_orders as svc

router = APIRouter(prefix="/restaurant", tags=["Restoran: mijozlar"], dependencies=[Depends(require_restaurant)])


class CustomerQuickIn(BaseModel):
    name: str
    phone: Optional[str] = None
    birth_date: Optional[date] = None
    address: Optional[str] = None


class OrderCustomerIn(BaseModel):
    customer_id: Optional[int] = None


def _perm(db: Session, user: User) -> dict:
    settings = svc.settings_for(db, user.company_id)
    if not svc.rest_perms(user, settings).get("orders"):
        raise HTTPException(status_code=403, detail="Cheklar bilan ishlashga ruxsat yo'q")
    return settings


@router.get("/customers/lookup")
def lookup(q: str = Query("", max_length=60), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    settings = _perm(db, user)
    return loy.lookup(db, user.company_id, q, settings)


@router.post("/customers", status_code=201)
def quick_create(payload: CustomerQuickIn, db: Session = Depends(get_db), user: User = Depends(get_current_user),
                 ctx: BranchContext = Depends(get_branch_context)):
    settings = _perm(db, user)
    c = loy.quick_create(db, user.company_id, payload.name, payload.phone, payload.birth_date,
                         ctx.branch_id or getattr(user, "branch_id", None), address=payload.address)
    from app.core.audit import log_action
    log_action(db=db, action="CUSTOMER_CREATE", entity_type="customer", entity_id=c.id, user_id=user.id,
               new_values={"name": c.name, "phone": c.phone, "source": "restaurant"})
    db.commit()
    return loy.customer_card(db, c, settings, {})


@router.put("/orders/{order_id}/customer")
def set_customer(order_id: int, payload: OrderCustomerIn, version: Optional[int] = None, db: Session = Depends(get_db),
                 user: User = Depends(get_current_user), ctx: BranchContext = Depends(get_branch_context)):
    _perm(db, user)
    o, settings = _ctx_order(db, user, ctx, order_id, version)
    c = loy.get_customer(db, user.company_id, payload.customer_id) if payload.customer_id else None
    loy.attach(db, user, o, settings, c)
    return _done(db, o, settings)


@router.post("/orders/{order_id}/birthday-discount")
def birthday_discount(order_id: int, version: Optional[int] = None, db: Session = Depends(get_db),
                      user: User = Depends(get_current_user), ctx: BranchContext = Depends(get_branch_context)):
    _perm(db, user)
    o, settings = _ctx_order(db, user, ctx, order_id, version)
    loy.apply_birthday(db, user, o, settings)
    return _done(db, o, settings)


@router.get("/reports/customers")
def customers_report(date_from: Optional[date] = None, date_to: Optional[date] = None,
                     scope: ReportScope = Depends(report_scope_dep), db: Session = Depends(get_db),
                     user: User = Depends(get_current_user)):
    from app.services.document_numbers import tashkent_today
    from app.services.restaurant_reports import _check_period, _utc_bounds
    d_to = date_to or tashkent_today()
    d_from = date_from or (d_to - timedelta(days=29))
    _check_period(d_from, d_to)
    start, end = _utc_bounds(d_from, d_to)
    out = loy.report(db, user.company_id, scope.branch_id, start, end, svc.settings_for(db, user.company_id))
    out["period"] = {"from": d_from.isoformat(), "to": d_to.isoformat(), "branch_id": scope.branch_id}
    return out
