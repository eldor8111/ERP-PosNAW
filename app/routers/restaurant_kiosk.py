"""Fast-food kiosk va buyurtma raqami ekrani.

Qurilma (X-Terminal-Token, `Restoran > Planshetlar` da 'kiosk' yoki 'board' turida ulanadi):
GET  /restaurant/kiosk/menu      — kiosk: restoran, menyu, sozlamalar
POST /restaurant/kiosk/order     — kiosk: buyurtma {order_type, items:[{product_id, quantity, modifiers, comment}]}
GET  /restaurant/kiosk/board     — raqam ekrani: tayyorlanmoqda va tayyor raqamlar

Xodimlar (cheklar ruxsati):
GET  /restaurant/board?branch_id           — shu ma'lumot va chek id'lari
POST /restaurant/board/{order_id}/handed   — mijozga berildi
"""
from typing import List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.branch_context import BranchContext, get_branch_context
from app.core.dependencies import get_current_user
from app.core.features import require_restaurant
from app.core.limiter import limiter
from app.database import get_db
from app.models.user import User
from app.services import restaurant_kiosk as kiosk
from app.services import restaurant_orders as svc

public = APIRouter(prefix="/restaurant/kiosk", tags=["Restoran: kiosk (qurilma)"])
router = APIRouter(prefix="/restaurant/board", tags=["Restoran: raqam ekrani"], dependencies=[Depends(require_restaurant)])


class KioskItemIn(BaseModel):
    product_id: int
    quantity: int = 1
    modifiers: Optional[List[int]] = None
    comment: Optional[str] = None


class KioskOrderIn(BaseModel):
    order_type: str = "takeaway"
    items: List[KioskItemIn]
    comment: Optional[str] = None


@public.get("/menu")
@limiter.limit("120/minute")
def kiosk_menu(request: Request, x_terminal_token: Optional[str] = Header(None), db: Session = Depends(get_db)):
    from app.models.branch import Branch
    from app.models.company import Company
    from app.services.restaurant_delivery import public_menu
    t = kiosk.device(db, x_terminal_token, "kiosk")
    settings = svc.settings_for(db, t.company_id)
    company = db.get(Company, t.company_id)
    branch = db.get(Branch, t.branch_id)
    db.commit()
    return {"company": {"name": company.name if company else None}, "branch": {"name": branch.name if branch else None},
            "terminal": t.name,
            "options": {"dine_in": bool(settings.get("kiosk_dine_in", True)),
                        "takeaway": bool(settings.get("kiosk_takeaway", True)),
                        "kitchen_on": settings.get("kiosk_kitchen_on", "paid")},
            "menu": public_menu(db, company, t.branch_id, settings)}


@public.post("/order", status_code=201)
@limiter.limit("60/minute")
def kiosk_order(request: Request, payload: KioskOrderIn, x_terminal_token: Optional[str] = Header(None),
                db: Session = Depends(get_db)):
    t = kiosk.device(db, x_terminal_token, "kiosk")
    settings = svc.settings_for(db, t.company_id)
    data = payload.model_dump()
    o = kiosk.place_order(db, t, settings, data)
    db.commit()
    db.refresh(o)
    return kiosk.kiosk_order_out(o)


@public.get("/board")
@limiter.limit("120/minute")
def kiosk_board(request: Request, x_terminal_token: Optional[str] = Header(None), db: Session = Depends(get_db)):
    from app.models.company import Company
    t = kiosk.device(db, x_terminal_token, "board")
    out = kiosk.board(db, t.company_id, t.branch_id)
    company = db.get(Company, t.company_id)
    db.commit()
    return {"company": company.name if company else None,
            "preparing": [x["daily_no"] for x in out["preparing"]], "ready": [x["daily_no"] for x in out["ready"]]}


@router.get("")
def staff_board(branch_id: Optional[int] = None, db: Session = Depends(get_db), user: User = Depends(get_current_user),
                ctx: BranchContext = Depends(get_branch_context)):
    settings = svc.settings_for(db, user.company_id)
    if not svc.rest_perms(user, settings).get("orders"):
        raise HTTPException(status_code=403, detail="Cheklar bilan ishlashga ruxsat yo'q")
    bid = svc.branch_for(db, user, ctx, branch_id)
    return kiosk.board(db, user.company_id, bid)


@router.post("/{order_id}/handed")
def handed(order_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user),
           ctx: BranchContext = Depends(get_branch_context)):
    from app.routers.restaurant_orders import _ctx_order, _done
    o, settings = _ctx_order(db, user, ctx, order_id)
    if not svc.rest_perms(user, settings).get("orders"):
        raise HTTPException(status_code=403, detail="Cheklar bilan ishlashga ruxsat yo'q")
    kiosk.hand_over(db, user, o)
    return _done(db, o, settings)
