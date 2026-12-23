"""Telegram AI reklama kampaniyalari va AI savdo qoralamalari API (/api/tg-marketing/*)."""
from datetime import datetime, timedelta, timezone
from typing import List, Literal, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query  # type: ignore
from pydantic import BaseModel, Field  # type: ignore
from sqlalchemy.orm import Session  # type: ignore

from app.core.dependencies import get_current_user, require_roles  # type: ignore
from app.database import get_db  # type: ignore
from app.models.company import Company  # type: ignore
from app.models.customer import Customer  # type: ignore
from app.models.product import Product  # type: ignore
from app.models.tg_marketing import TgCampaign, TgCampaignDelivery, TgOrderDraft  # type: ignore
from app.models.user import User, UserRole  # type: ignore
from app.services import tg_campaign_service as svc

router = APIRouter(prefix="/tg-marketing", tags=["Telegram Marketing"])

MANAGE_ROLES = (UserRole.admin, UserRole.director, UserRole.manager, UserRole.super_admin)


class GenerateCopyIn(BaseModel):
    campaign_type: Literal["new_product", "high_demand", "promo"] = "new_product"
    product_ids: List[int] = Field(default_factory=list)
    custom_note: Optional[str] = Field(None, max_length=300)


class CampaignCreateIn(BaseModel):
    campaign_type: Literal["new_product", "high_demand", "promo"] = "new_product"
    title: str = Field(..., min_length=1, max_length=200)
    message_text: str = Field(..., min_length=1, max_length=4000)
    image_url: Optional[str] = Field(None, max_length=500)
    product_ids: List[int] = Field(default_factory=list)
    segment: str = Field("all", max_length=50)
    target_customer_ids: Optional[List[int]] = None
    cta_mode: Literal["order_and_shop", "order_only", "shop_only", "none"] = "order_and_shop"
    scheduled_at: Optional[str] = None
    send_sms_unlinked: bool = False
    sms_text: Optional[str] = Field(None, max_length=320)
    send_now: bool = True


class TestCampaignIn(BaseModel):
    title: str = Field("Test reklama", max_length=200)
    message_text: str = Field(..., min_length=1, max_length=4000)
    image_url: Optional[str] = Field(None, max_length=500)
    product_ids: List[int] = Field(default_factory=list)
    cta_mode: Literal["order_and_shop", "order_only", "shop_only", "none"] = "order_and_shop"
    target_customer_id: Optional[int] = None


def _parse_scheduled_utc(raw: Optional[str]) -> Optional[datetime]:
    if not raw or not str(raw).strip():
        return None
    s = str(raw).strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(s)
    except ValueError:
        raise HTTPException(status_code=400, detail="Rejalashtirish vaqti formati noto'g'ri")
    if dt.tzinfo is None:
        # Lokal O'zbekiston vaqti (UTC+5) deb qabul qilamiz
        dt = dt.replace(tzinfo=timezone(timedelta(hours=5)))
    return dt.astimezone(timezone.utc).replace(tzinfo=None)


def _load_company_products(db: Session, company_id: int, product_ids: List[int]) -> List[Product]:
    if not product_ids:
        return []
    return (
        db.query(Product)
        .filter(
            Product.id.in_(product_ids),
            Product.company_id == company_id,
            Product.is_deleted == False,  # noqa: E712
        )
        .all()
    )


def _campaign_out(c: TgCampaign, orders_count: int = 0, orders_revenue: float = 0.0) -> dict:
    return {
        "id": c.id,
        "campaign_type": c.campaign_type,
        "title": c.title,
        "message_text": c.message_text,
        "image_url": getattr(c, "image_url", None),
        "product_ids": list(c.product_ids or []),
        "segment": getattr(c, "segment", "all") or "all",
        "target_customer_ids": list(getattr(c, "target_customer_ids", None) or []),
        "cta_mode": getattr(c, "cta_mode", "order_and_shop") or "order_and_shop",
        "scheduled_at": c.scheduled_at.isoformat() if getattr(c, "scheduled_at", None) else None,
        "send_sms_unlinked": bool(c.send_sms_unlinked),
        "sms_text": c.sms_text,
        "status": c.status,
        "total_tg_targets": c.total_tg_targets,
        "sent_tg_count": c.sent_tg_count,
        "failed_tg_count": c.failed_tg_count,
        "total_sms_targets": c.total_sms_targets,
        "sent_sms_count": c.sent_sms_count,
        "failed_sms_count": c.failed_sms_count,
        "clicks_count": int(getattr(c, "clicks_count", 0) or 0),
        "orders_count": int(orders_count or 0),
        "orders_revenue": float(orders_revenue or 0.0),
        "created_at": c.created_at.isoformat() if c.created_at else None,
        "sent_at": c.sent_at.isoformat() if c.sent_at else None,
    }


@router.get("/audience")
def get_audience(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(*MANAGE_ROLES)),
):
    if not current_user.company_id:
        raise HTTPException(status_code=400, detail="Kompaniya biriktirilmagan")
    return svc.get_audience_stats(db, current_user.company_id)


@router.get("/audience-preview")
def get_audience_preview(
    segment: str = Query("all"),
    target_ids: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(*MANAGE_ROLES)),
):
    if not current_user.company_id:
        raise HTTPException(status_code=400, detail="Kompaniya biriktirilmagan")
    parsed_ids: Optional[List[int]] = None
    if target_ids:
        parsed_ids = [int(x) for x in target_ids.split(",") if x.strip().isdigit()]
    return svc.resolve_segment_audience(db, current_user.company_id, segment=segment, target_customer_ids=parsed_ids)


@router.get("/customers")
def search_tg_customers(
    q: Optional[str] = Query(None),
    limit: int = Query(30, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(*MANAGE_ROLES)),
):
    if not current_user.company_id:
        raise HTTPException(status_code=400, detail="Kompaniya biriktirilmagan")
    qry = db.query(Customer).filter(
        Customer.company_id == current_user.company_id,
        Customer.is_active == True,  # noqa: E712
        Customer.tg_chat_id.isnot(None),
        Customer.tg_chat_id != "",
        Customer.tg_promo_opt_out == False,  # noqa: E712
    )
    if q and q.strip():
        like = f"%{q.strip()}%"
        qry = qry.filter((Customer.name.ilike(like)) | (Customer.phone.ilike(like)))
    rows = qry.order_by(Customer.id.desc()).limit(limit).all()
    return [
        {
            "id": c.id,
            "name": c.name,
            "phone": c.phone,
            "branch_id": c.branch_id,
            "debt_balance": float(c.debt_balance or 0),
        }
        for c in rows
    ]


@router.get("/high-demand-products")
def get_high_demand_products(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(*MANAGE_ROLES)),
):
    if not current_user.company_id:
        raise HTTPException(status_code=400, detail="Kompaniya biriktirilmagan")
    return svc.suggest_high_demand_products(db, current_user.company_id)


@router.post("/generate-copy")
def generate_copy(
    data: GenerateCopyIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(*MANAGE_ROLES)),
):
    company = db.query(Company).filter(Company.id == current_user.company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Kompaniya topilmadi")
    products = _load_company_products(db, company.id, data.product_ids)
    title, msg, sms = svc.generate_campaign_copy(
        db, company, data.campaign_type, products, data.custom_note
    )
    return {"title": title, "message_text": msg, "sms_text": sms}


@router.get("/campaigns")
def list_campaigns(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(*MANAGE_ROLES)),
):
    from sqlalchemy import func  # type: ignore
    from app.models.order import Order, OrderStatus  # type: ignore

    rows = (
        db.query(TgCampaign)
        .filter(TgCampaign.company_id == current_user.company_id)
        .order_by(TgCampaign.id.desc())
        .limit(50)
        .all()
    )
    camp_ids = [r.id for r in rows]
    roi_map = {}
    if camp_ids:
        agg = (
            db.query(
                Order.campaign_id,
                func.count(func.distinct(func.coalesce(Order.order_group_id, func.cast(Order.id, Order.order_group_id.type)))),
                func.coalesce(func.sum(Order.total_amount), 0),
            )
            .filter(
                Order.company_id == current_user.company_id,
                Order.campaign_id.in_(camp_ids),
                Order.status != OrderStatus.cancelled,
            )
            .group_by(Order.campaign_id)
            .all()
        )
        roi_map = {cid: (int(cnt or 0), float(rev or 0.0)) for cid, cnt, rev in agg}
    return [
        _campaign_out(r, *roi_map.get(r.id, (0, 0.0)))
        for r in rows
    ]


@router.post("/campaigns")
def create_campaign(
    data: CampaignCreateIn,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(*MANAGE_ROLES)),
):
    company = db.query(Company).filter(Company.id == current_user.company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Kompaniya topilmadi")

    products = _load_company_products(db, company.id, data.product_ids)
    valid_ids = [p.id for p in products]

    if data.send_now and not company.tg_bot_token and not data.send_sms_unlinked:
        raise HTTPException(status_code=400, detail="Telegram boti ulanmagan (Sozlamalarda token kiriting)")

    sched_utc = _parse_scheduled_utc(data.scheduled_at) if not data.send_now else None
    if sched_utc is not None and not company.tg_bot_token and not data.send_sms_unlinked:
        raise HTTPException(status_code=400, detail="Rejalashtirish uchun Telegram boti ulangan bo'lishi kerak")

    camp_status = "sending" if data.send_now else ("scheduled" if sched_utc is not None else "draft")

    camp = TgCampaign(
        company_id=company.id,
        created_by=current_user.id,
        campaign_type=data.campaign_type,
        title=data.title.strip(),
        message_text=data.message_text.strip(),
        image_url=(data.image_url or "").strip() or None,
        product_ids=valid_ids,
        segment=(data.segment or "all").strip()[:50],
        target_customer_ids=data.target_customer_ids or None,
        cta_mode=data.cta_mode,
        scheduled_at=sched_utc,
        send_sms_unlinked=bool(data.send_sms_unlinked),
        sms_text=(data.sms_text or "").strip() or None,
        status=camp_status,
    )
    db.add(camp)
    db.commit()
    db.refresh(camp)

    if data.send_now:
        background_tasks.add_task(svc.send_campaign_async, camp.id)

    return _campaign_out(camp)


@router.post("/campaigns/test")
async def test_campaign_preview(
    data: TestCampaignIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(*MANAGE_ROLES)),
):
    company = db.query(Company).filter(Company.id == current_user.company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Kompaniya topilmadi")
    products = _load_company_products(db, company.id, data.product_ids)
    res = await svc.send_test_campaign_message(
        db,
        company,
        title=data.title.strip() or "Test reklama",
        message_text=data.message_text,
        image_url=(data.image_url or "").strip() or None,
        product_ids=[p.id for p in products],
        cta_mode=data.cta_mode,
        target_customer_id=data.target_customer_id,
    )
    if not res.get("ok"):
        raise HTTPException(status_code=400, detail=res.get("error") or "Test xabar yuborilmadi")
    return res


@router.get("/campaigns/{campaign_id}")
def get_campaign_detail(
    campaign_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(*MANAGE_ROLES)),
):
    from sqlalchemy import func  # type: ignore
    from app.models.order import Order, OrderStatus  # type: ignore

    camp = db.query(TgCampaign).filter(
        TgCampaign.id == campaign_id,
        TgCampaign.company_id == current_user.company_id,
    ).first()
    if not camp:
        raise HTTPException(status_code=404, detail="Kampaniya topilmadi")

    orders_agg = (
        db.query(
            func.count(func.distinct(func.coalesce(Order.order_group_id, func.cast(Order.id, Order.order_group_id.type)))),
            func.coalesce(func.sum(Order.total_amount), 0),
        )
        .filter(
            Order.company_id == current_user.company_id,
            Order.campaign_id == camp.id,
            Order.status != OrderStatus.cancelled,
        )
        .first()
    )
    ord_cnt, ord_rev = (int(orders_agg[0] or 0), float(orders_agg[1] or 0.0)) if orders_agg else (0, 0.0)

    failed_rows = (
        db.query(TgCampaignDelivery, Customer.name, Customer.phone)
        .join(Customer, Customer.id == TgCampaignDelivery.customer_id)
        .filter(
            TgCampaignDelivery.campaign_id == camp.id,
            TgCampaignDelivery.status == "failed",
        )
        .order_by(TgCampaignDelivery.id.desc())
        .limit(50)
        .all()
    )
    recent_orders = (
        db.query(Order, Customer.name)
        .join(Customer, Customer.id == Order.customer_id)
        .filter(
            Order.company_id == current_user.company_id,
            Order.campaign_id == camp.id,
        )
        .order_by(Order.id.desc())
        .limit(30)
        .all()
    )
    out = _campaign_out(camp, ord_cnt, ord_rev)
    out["failed_deliveries"] = [
        {
            "customer_id": d.customer_id,
            "customer_name": cname,
            "customer_phone": cphone,
            "channel": d.channel,
            "error": d.error,
        }
        for d, cname, cphone in failed_rows
    ]
    out["recent_orders"] = [
        {
            "id": o.id,
            "customer_name": cname,
            "total_amount": float(o.total_amount or 0),
            "status": o.status.value if hasattr(o.status, "value") else str(o.status),
            "created_at": o.created_at.isoformat() if o.created_at else None,
        }
        for o, cname in recent_orders
    ]
    return out


@router.post("/campaigns/{campaign_id}/cancel")
def cancel_scheduled_campaign(
    campaign_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(*MANAGE_ROLES)),
):
    camp = db.query(TgCampaign).filter(
        TgCampaign.id == campaign_id,
        TgCampaign.company_id == current_user.company_id,
    ).first()
    if not camp:
        raise HTTPException(status_code=404, detail="Kampaniya topilmadi")
    if camp.status not in ("scheduled", "draft"):
        raise HTTPException(status_code=400, detail="Faqat qoralama yoki rejalashtirilgan kampaniyani bekor qilish mumkin")
    camp.status = "cancelled"
    camp.scheduled_at = None
    db.commit()
    db.refresh(camp)
    return _campaign_out(camp)


@router.post("/campaigns/{campaign_id}/duplicate")
def duplicate_campaign(
    campaign_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(*MANAGE_ROLES)),
):
    src = db.query(TgCampaign).filter(
        TgCampaign.id == campaign_id,
        TgCampaign.company_id == current_user.company_id,
    ).first()
    if not src:
        raise HTTPException(status_code=404, detail="Kampaniya topilmadi")
    dup = TgCampaign(
        company_id=src.company_id,
        created_by=current_user.id,
        campaign_type=src.campaign_type,
        title=f"{src.title} (nusxa)"[:200],
        message_text=src.message_text,
        image_url=src.image_url,
        product_ids=list(src.product_ids or []),
        segment=getattr(src, "segment", "all") or "all",
        target_customer_ids=getattr(src, "target_customer_ids", None),
        cta_mode=getattr(src, "cta_mode", "order_and_shop") or "order_and_shop",
        send_sms_unlinked=bool(src.send_sms_unlinked),
        sms_text=src.sms_text,
        status="draft",
    )
    db.add(dup)
    db.commit()
    db.refresh(dup)
    return _campaign_out(dup)


@router.post("/campaigns/{campaign_id}/send")
def trigger_send_campaign(
    campaign_id: int,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(*MANAGE_ROLES)),
):
    camp = db.query(TgCampaign).filter(
        TgCampaign.id == campaign_id,
        TgCampaign.company_id == current_user.company_id,
    ).first()
    if not camp:
        raise HTTPException(status_code=404, detail="Kampaniya topilmadi")
    company = db.query(Company).filter(Company.id == current_user.company_id).first()
    if not company or (not company.tg_bot_token and not camp.send_sms_unlinked):
        raise HTTPException(status_code=400, detail="Telegram boti ulanmagan")
    camp.status = "sending"
    db.commit()
    background_tasks.add_task(svc.send_campaign_async, camp.id)
    return _campaign_out(camp)


@router.get("/drafts")
def list_ai_order_drafts(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if current_user.role not in MANAGE_ROLES:
        raise HTTPException(status_code=403, detail="Ruxsat yo'q")
    rows = (
        db.query(TgOrderDraft, Customer.name, Customer.phone)
        .join(Customer, Customer.id == TgOrderDraft.customer_id)
        .filter(TgOrderDraft.company_id == current_user.company_id)
        .order_by(TgOrderDraft.id.desc())
        .limit(30)
        .all()
    )
    return [
        {
            "id": d.id,
            "customer_id": d.customer_id,
            "customer_name": cust_name,
            "customer_phone": cust_phone,
            "items": list(d.items_json or []),
            "status": d.status,
            "order_group_id": d.order_group_id,
            "created_at": d.created_at.isoformat() if d.created_at else None,
        }
        for d, cust_name, cust_phone in rows
    ]
