"""
Billing API — Tariflar, Balans, Obuna boshqaruvi.
Super Admin barcha korxonalarni boshqaradi.
"""
from datetime import date, datetime, timezone, timedelta
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request  # type: ignore
from pydantic import BaseModel, field_validator  # type: ignore
from sqlalchemy import or_  # type: ignore
from sqlalchemy.orm import Session  # type: ignore

from app.core.audit import log_action  # type: ignore
from app.core.dependencies import get_current_user, get_current_user_allow_expired, optional_bearer  # type: ignore
from app.database import get_db  # type: ignore
from app.models.billing import Tariff, BalanceLog, FeaturePackage, CompanyPackage  # type: ignore
from app.models.company import Company  # type: ignore
from app.models.platform_settings import PlatformSettings  # type: ignore
from app.models.user import User, UserRole  # type: ignore

# Asosiy loyihada faqat do'kon tariflari (restoran tariflari bazada qolgan bo'lsa ham ko'rsatilmaydi)
RETAIL = "retail"

router = APIRouter(prefix="/billing", tags=["Billing"])

# Default sozlamalar (DB bo'sh bo'lsa ishlatiladi)
DEFAULT_SETTINGS = {
    "card_number": "0000 0000 0000 0000",
    "card_owner": "Karta egasi",
    "tg_username": "username",
    "phone": "+998 00 000 00 00",
    "phone_raw": "+998000000000",
    "bhm_amount": "440000",
}


def _get_settings_dict(db: Session) -> dict:
    result = dict(DEFAULT_SETTINGS)
    try:
        rows = db.query(PlatformSettings).all()
        for r in rows:
            result[r.key] = r.value or result.get(r.key, "")
    except Exception:
        db.rollback()
    return result


def get_bhm_amount(db: Session) -> float:
    """Joriy BHM qiymatini qaytaradi (standart 440 000 so'm)."""
    try:
        row = db.query(PlatformSettings).filter(PlatformSettings.key == "bhm_amount").first()
        if row and row.value:
            return float(row.value)
    except Exception:
        db.rollback()
    return 440000.0


# ─── Yordamchi ────────────────────────────────────────────────────────────────

def require_super_admin(user: User = Depends(get_current_user)) -> User:
    if user.role != UserRole.super_admin:
        raise HTTPException(status_code=403, detail="Faqat Super Admin uchun")
    return user


def require_admin_or_super(user: User = Depends(get_current_user)) -> User:
    """Super Admin yoki Admin rolini talab qiladi"""
    if user.role not in (UserRole.super_admin, UserRole.admin):
        raise HTTPException(status_code=403, detail="Faqat Admin yoki Super Admin uchun")
    return user


def require_admin_or_super_allow_expired(user: User = Depends(get_current_user_allow_expired)) -> User:
    """Super Admin yoki Admin rolini talab qiladi (obuna muddati tugasa ham ruxsat beradi)"""
    if user.role not in (UserRole.super_admin, UserRole.admin):
        raise HTTPException(status_code=403, detail="Faqat Admin yoki Super Admin uchun")
    return user


# Obuna sotib olish / sinovni faollashtirish — korxona egasi roli (director ham kiradi)
BILLING_OWNER_ROLES = (UserRole.super_admin, UserRole.admin, UserRole.director)


def require_billing_owner(user: User = Depends(get_current_user)) -> User:
    """Admin, Direktor yoki Super Admin rolini talab qiladi"""
    if user.role not in BILLING_OWNER_ROLES:
        raise HTTPException(status_code=403, detail="Faqat Admin, Direktor yoki Super Admin uchun")
    return user


def require_billing_owner_allow_expired(user: User = Depends(get_current_user_allow_expired)) -> User:
    """Admin, Direktor yoki Super Admin rolini talab qiladi (obuna muddati tugasa ham ruxsat beradi)"""
    if user.role not in BILLING_OWNER_ROLES:
        raise HTTPException(status_code=403, detail="Faqat Admin, Direktor yoki Super Admin uchun")
    return user


# ─── Tarif avlodlari (2027 va keyingi yillar) ─────────────────────────────────
# Korxona qachon ro'yxatdan o'tgan bo'lsa, o'sha paytdagi tariflarni ko'radi va sotib oladi:
# yangi tariflar chiqsa ham oldingi korxonalar narxi o'zgarmaydi.

def _generation_starts(db: Session) -> list:
    """Sotuvdagi tarif avlodlarining boshlanish sanalari (NULL — eng birinchi avlod, ro'yxatga kirmaydi)."""
    rows = db.query(Tariff.for_companies_from).filter(
        Tariff.business_type == RETAIL, Tariff.is_active == True, Tariff.price_per_month > 0,  # noqa: E712
        Tariff.for_companies_from.isnot(None),
    ).distinct().all()
    return [r[0] for r in rows]


def _company_generation(starts: list, company: Optional[Company]) -> Optional[date]:
    """Korxonaning tarif avlodi. Korxonasiz (hali ro'yxatdan o'tmagan mehmon) — bugungi avlod."""
    moment = company.created_at if company is not None else datetime.now(timezone.utc)
    if moment is None:
        return None
    if moment.tzinfo is not None:
        moment = moment.astimezone(timezone.utc).replace(tzinfo=None)
    day = (moment + timedelta(hours=5)).date()  # bazada UTC, sana Toshkent bo'yicha
    return max((s for s in starts if s <= day), default=None)


def _available_tariffs(db: Session, company: Optional[Company]):
    """Korxona o'zi sotib oladigan tariflar: o'z avlodi va hozirgi tarifi (super admin boshqa avloddan bergan bo'lsa)."""
    cond = Tariff.for_companies_from == _company_generation(_generation_starts(db), company)
    if company is not None and company.tariff_id:
        cond = or_(cond, Tariff.id == company.tariff_id)
    return db.query(Tariff).filter(Tariff.business_type == RETAIL, Tariff.is_active == True,  # noqa: E712
                                   Tariff.price_per_month > 0, cond)


def _optional_user(request: Request, credentials=Depends(optional_bearer), db: Session = Depends(get_db)) -> Optional[User]:
    """Token bo'lsa foydalanuvchi, bo'lmasa yoki yaroqsiz bo'lsa None (tariflar ro'yxati ochiq)."""
    if credentials is None:
        return None
    try:
        return get_current_user_allow_expired(request, credentials, db)
    except HTTPException:
        return None


def _tariff_out(t: Tariff, bhm: Optional[float] = None) -> dict:
    price = float(t.price_per_month or 0)
    if t.bhm_percent and t.bhm_percent > 0:
        bhm_val = bhm if bhm is not None else 440000.0
        price = round(bhm_val * (float(t.bhm_percent) / 100.0))
    return {
        "id": t.id,
        "name": t.name,
        "description": t.description,
        "price_per_month": price,
        "duration_days": t.duration_days,
        "max_users": t.max_users,
        "max_branches": t.max_branches,
        "max_warehouses": t.max_warehouses,
        "max_products": t.max_products,
        "max_agents": t.max_agents,
        "max_couriers": t.max_couriers,
        "max_monthly_orders": t.max_monthly_orders,
        "max_production_orders": t.max_production_orders,
        "min_duration_months": t.min_duration_months,
        "has_pnl_compare": bool(t.has_pnl_compare),
        "has_manufacturing": bool(t.has_manufacturing),
        "has_distribution": bool(t.has_distribution),
        "has_uzum_market": bool(getattr(t, "has_uzum_market", False)),
        "period_discounts": t.period_discounts or {},
        "is_active": t.is_active,
        "sort_order": t.sort_order,
        "bhm_percent": float(t.bhm_percent) if t.bhm_percent is not None else None,
        "for_companies_from": t.for_companies_from.isoformat() if t.for_companies_from else None,
        "created_at": t.created_at.isoformat() if t.created_at else None,
    }


def _over_limit_items(db: Session, company_id, tariff: Tariff) -> list:
    """Joriy foydalanish YANGI tarif limitidan oshadigan resurslar (T3.9). Korxona allaqachon shu tarifda
    bo'lsa (uzaytirish) bo'sh ro'yxat: mavjud yozuvlar o'chirilmaydi va qayta tasdiq so'ralmaydi."""
    if not company_id:
        return []
    from app.services.tariff_guard import usage_warnings
    comp = db.query(Company).filter(Company.id == company_id).first()
    if comp is None or comp.tariff_id == tariff.id:
        return []
    return usage_warnings(db, company_id, tariff)


def _company_billing_out(c: Company, db: Session = None) -> dict:
    now = datetime.now(timezone.utc)
    sub_ends = c.subscription_ends_at
    # timezone-aware qilish
    if sub_ends and sub_ends.tzinfo is None:
        sub_ends = sub_ends.replace(tzinfo=timezone.utc)

    is_active_sub = sub_ends is not None and sub_ends > now
    days_left = max(0, (sub_ends - now).days) if is_active_sub else 0

    latest_top_up_amount = None
    latest_top_up_date = None
    if db:
        last_log = db.query(BalanceLog).filter(
            BalanceLog.company_id == c.id,
            BalanceLog.log_type == "top_up"
        ).order_by(BalanceLog.created_at.desc()).first()
        if last_log:
            latest_top_up_amount = float(last_log.amount)
            latest_top_up_date = last_log.created_at.isoformat() if last_log.created_at else None

    return {
        "id": c.id,
        "name": c.name,
        "org_code": c.org_code,
        "is_active": c.is_active,
        "balance": float(c.balance or 0),
        "tariff_id": c.tariff_id,
        "tariff_name": c.tariff.name if c.tariff else None,
        "subscription_starts_at": c.subscription_starts_at.isoformat() if c.subscription_starts_at else None,
        "subscription_ends_at": sub_ends.isoformat() if sub_ends else None,
        "is_trial": bool(c.is_trial),
        "subscription_active": is_active_sub,
        "days_left": days_left,
        "created_at": c.created_at.isoformat() if c.created_at else None,
        "purchased_at": c.purchased_at.isoformat() if c.purchased_at else None,
        "latest_top_up_amount": latest_top_up_amount,
        "latest_top_up_date": latest_top_up_date,
    }


# ─── Platform Sozlamalari (public) ───────────────────────────────────────────

@router.get("/settings")
def get_payment_settings(
        db: Session = Depends(get_db),
        _: User = Depends(get_current_user_allow_expired),
):
    """Karta raqami, Telegram, Telefon, BHM — barcha login qilganlar uchun"""
    return _get_settings_dict(db)


# ─── Tariflar ─────────────────────────────────────────────────────────────────

@router.get("/tariffs")
def list_tariffs(
        all: bool = False,
        db: Session = Depends(get_db),
        user: Optional[User] = Depends(_optional_user),
):
    """Barcha faol tariflar (hamma foydalanuvchilar ko'ra oladi, BHM asosida narxlar).
    Korxona faqat o'z avlodidagi tariflarni ko'radi (`for_companies_from`), mehmon eng yangilarini.
    `all=true` (Super Admin) hammasini, nofaollarini ham qaytaradi. Faqat do'kon tariflari: restoran alohida loyihada."""
    bhm = get_bhm_amount(db)
    if all:
        query = db.query(Tariff).filter(Tariff.business_type == RETAIL)
    else:
        company = db.query(Company).filter(Company.id == user.company_id).first() if user and user.company_id else None
        query = _available_tariffs(db, company)
    tariffs = query.order_by(Tariff.sort_order, Tariff.id).all()
    return [_tariff_out(t, bhm) for t in tariffs]


@router.get("/tariffs/{tariff_id}/quote")
def get_tariff_quote(
        tariff_id: int,
        months: int = 1,
        db: Session = Depends(get_db),
        user: User = Depends(get_current_user_allow_expired),
):
    """Muayyan tarif va oylar soni bo'yicha narx va chegirma hisoboti.
    `usage_warnings` — joriy foydalanish shu tarif limitidan oshsa (T3.9; hech narsa bloklanmaydi)."""
    company = db.query(Company).filter(Company.id == user.company_id).first() if user.company_id else None
    t = _available_tariffs(db, company).filter(Tariff.id == tariff_id).first()
    if not t:
        raise HTTPException(status_code=404, detail="Tarif topilmadi")
    bhm = get_bhm_amount(db)
    from app.services.tariff_guard import calculate_subscription_price
    quote = calculate_subscription_price(t, months, bhm=bhm)
    quote["usage_warnings"] = _over_limit_items(db, user.company_id, t)
    return quote


class TariffCreate(BaseModel):
    name: str
    description: Optional[str] = None
    price_per_month: float = 0
    duration_days: int = 30
    max_users: int = 5
    max_branches: int = 1
    max_warehouses: int = 1
    max_products: Optional[int] = None
    max_agents: int = 0
    max_couriers: int = 0
    max_monthly_orders: Optional[int] = None
    max_production_orders: Optional[int] = None
    min_duration_months: int = 1
    has_pnl_compare: bool = False
    has_manufacturing: bool = False
    has_distribution: bool = False
    has_uzum_market: bool = False
    period_discounts: Optional[dict] = None
    sort_order: int = 0
    bhm_percent: Optional[float] = None
    for_companies_from: Optional[date] = None


@router.post("/tariffs")
def create_tariff(
        data: TariffCreate,
        db: Session = Depends(get_db),
        admin: User = Depends(require_super_admin),
):
    t = Tariff(
        name=data.name,
        description=data.description,
        price_per_month=data.price_per_month,
        duration_days=data.duration_days,
        max_users=data.max_users,
        max_branches=data.max_branches,
        max_warehouses=data.max_warehouses,
        max_products=data.max_products,
        max_agents=data.max_agents,
        max_couriers=data.max_couriers,
        max_monthly_orders=data.max_monthly_orders,
        max_production_orders=data.max_production_orders,
        min_duration_months=data.min_duration_months,
        has_pnl_compare=data.has_pnl_compare,
        has_manufacturing=data.has_manufacturing,
        has_distribution=data.has_distribution,
        has_uzum_market=data.has_uzum_market,
        period_discounts=data.period_discounts,
        sort_order=data.sort_order,
        bhm_percent=data.bhm_percent,
        for_companies_from=data.for_companies_from,
        business_type=RETAIL,
        created_at=datetime.now(timezone.utc),
    )
    db.add(t)
    db.commit()
    db.refresh(t)
    return _tariff_out(t, get_bhm_amount(db))


class TariffUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    price_per_month: Optional[float] = None
    duration_days: Optional[int] = None
    max_users: Optional[int] = None
    max_branches: Optional[int] = None
    max_warehouses: Optional[int] = None
    max_products: Optional[int] = None
    max_agents: Optional[int] = None
    max_couriers: Optional[int] = None
    max_monthly_orders: Optional[int] = None
    max_production_orders: Optional[int] = None
    min_duration_months: Optional[int] = None
    has_pnl_compare: Optional[bool] = None
    has_manufacturing: Optional[bool] = None
    has_distribution: Optional[bool] = None
    has_uzum_market: Optional[bool] = None
    period_discounts: Optional[dict] = None
    is_active: Optional[bool] = None
    sort_order: Optional[int] = None
    bhm_percent: Optional[float] = None
    for_companies_from: Optional[date] = None


@router.put("/tariffs/{tariff_id}")
def update_tariff(
        tariff_id: int,
        data: TariffUpdate,
        db: Session = Depends(get_db),
        _: User = Depends(require_super_admin),
):
    t = db.query(Tariff).filter(Tariff.id == tariff_id).first()
    if not t:
        raise HTTPException(status_code=404, detail="Tarif topilmadi")
    for field, val in data.model_dump(exclude_none=True).items():
        setattr(t, field, val)
    # Bo'shatish mumkin bo'lgan maydonlar: ochiq null yuborilsa tozalanadi
    for field in ("bhm_percent", "for_companies_from"):
        if field in data.model_fields_set and getattr(data, field) is None:
            setattr(t, field, None)
    db.commit()
    db.refresh(t)
    return _tariff_out(t, get_bhm_amount(db))


@router.delete("/tariffs/{tariff_id}")
def delete_tariff(
        tariff_id: int,
        db: Session = Depends(get_db),
        _: User = Depends(require_super_admin),
):
    t = db.query(Tariff).filter(Tariff.id == tariff_id).first()
    if not t:
        raise HTTPException(status_code=404, detail="Tarif topilmadi")

    # Nullify referencing companies' tariff_id to prevent FK IntegrityError
    db.query(Company).filter(Company.tariff_id == tariff_id).update({Company.tariff_id: None}, synchronize_session=False)

    db.delete(t)
    db.commit()
    return {"ok": True}


# ─── O'z korxona billing ma'lumoti (barcha foydalanuvchilar) ─────────────────

@router.get("/my-company")
def get_my_company_billing(
        db: Session = Depends(get_db),
        user: User = Depends(get_current_user_allow_expired),
):
    """Foydalanuvchi o'z korxonasining billing holatini ko'radi"""
    if not user.company_id:
        raise HTTPException(status_code=404, detail="Korxona topilmadi")
    c = db.query(Company).filter(Company.id == user.company_id).first()
    if not c:
        raise HTTPException(status_code=404, detail="Korxona topilmadi")
    return _company_billing_out(c, db)


@router.get("/my-company/usage")
def get_my_company_usage(
        db: Session = Depends(get_db),
        user: User = Depends(get_current_user_allow_expired),
):
    """Tarif limitlari va joriy foydalanish ("ishlatilgan / limit"); `limit=null` — cheksiz (T3.9)"""
    if not user.company_id:
        raise HTTPException(status_code=404, detail="Korxona topilmadi")
    c = db.query(Company).filter(Company.id == user.company_id).first()
    if not c:
        raise HTTPException(status_code=404, detail="Korxona topilmadi")
    from app.services.tariff_guard import build_usage_report
    return build_usage_report(db, c)


# ─── Korxonalar billing ma'lumotlari ─────────────────────────────────────────

@router.get("/companies")
def list_companies_billing(
        db: Session = Depends(get_db),
        _: User = Depends(require_super_admin),
):
    """Barcha korxonalar billing holati"""
    companies = db.query(Company).order_by(Company.id).all()
    starts = _generation_starts(db)
    out = []
    for c in companies:
        gen = _company_generation(starts, c)
        out.append({**_company_billing_out(c, db), "tariff_generation": gen.isoformat() if gen else None})
    return out


@router.get("/companies/{company_id}")
def get_company_billing(
        company_id: int,
        db: Session = Depends(get_db),
        _: User = Depends(require_super_admin),
):
    c = db.query(Company).filter(Company.id == company_id).first()
    if not c:
        raise HTTPException(status_code=404, detail="Korxona topilmadi")
    return _company_billing_out(c, db)


# ─── 7 Kunlik Sinov (Trial) ───────────────────────────────────────────────────

@router.post("/companies/{company_id}/activate-trial")
def activate_trial(
        company_id: int,
        db: Session = Depends(get_db),
        admin: User = Depends(require_super_admin),
):
    """7 kunlik sinov muddatini yoqish (bepul) — Super Admin uchun"""
    c = db.query(Company).filter(Company.id == company_id).first()
    if not c:
        raise HTTPException(status_code=404, detail="Korxona topilmadi")

    now = datetime.now(timezone.utc)
    current_end = c.subscription_ends_at
    if current_end and current_end.tzinfo is None:
        current_end = current_end.replace(tzinfo=timezone.utc)

    base = current_end if (current_end and current_end > now) else now
    c.subscription_ends_at = base + timedelta(days=7)
    c.subscription_starts_at = base
    c.is_trial = True
    _sync_auto_renew_packages(db, c)

    log = BalanceLog(
        company_id=c.id,
        amount=0,
        log_type="trial",
        note="7 kunlik sinov muddati berildi",
        created_by_id=admin.id,
        created_at=now,
    )
    db.add(log)
    db.commit()
    db.refresh(c)
    return {
        **_company_billing_out(c, db),
        "message": f"7 kunlik sinov {c.subscription_ends_at.strftime('%d.%m.%Y')} gacha berildi",
    }


@router.post("/activate-my-trial")
def activate_my_trial(
        db: Session = Depends(get_db),
        user: User = Depends(require_billing_owner),
):
    """O'z korxonasi uchun 7 kunlik bepul sinov faollashtirish — har bir korxona bir marta"""
    if not user.company_id:
        raise HTTPException(status_code=404, detail="Korxona topilmadi")

    c = db.query(Company).filter(Company.id == user.company_id).with_for_update().first()
    if not c:
        raise HTTPException(status_code=404, detail="Korxona topilmadi")

    if c.is_trial:
        raise HTTPException(status_code=400, detail="Sinov muddati allaqachon ishlatilgan")

    now = datetime.now(timezone.utc)

    # Faol obuna mavjud bo'lsa sinov uni qisqartirib yubormasligi kerak
    ends = c.subscription_ends_at
    if ends and ends.tzinfo is None:
        ends = ends.replace(tzinfo=timezone.utc)
    if ends and ends > now:
        raise HTTPException(status_code=400, detail="Faol obuna mavjud. Sinovni faollashtirib bo'lmaydi")

    # Sinov yoki pullik obuna oldin ishlatilgan bo'lsa qayta sinov berilmaydi
    used_before = db.query(BalanceLog.id).filter(
        BalanceLog.company_id == c.id,
        BalanceLog.log_type.in_(("trial", "subscription")),
    ).first()
    if used_before:
        raise HTTPException(status_code=400, detail="Sinov yoki pullik obuna allaqachon ishlatilgan")

    # Sinov tarifini topamiz
    trial_tariff = (db.query(Tariff)
                    .filter(Tariff.is_active == True, Tariff.price_per_month <= 0, Tariff.business_type == RETAIL)
                    .order_by(Tariff.sort_order, Tariff.id).first())

    c.subscription_ends_at = now + timedelta(days=7)
    c.subscription_starts_at = now
    c.is_trial = True
    c.purchased_at = now
    if trial_tariff:
        c.tariff_id = trial_tariff.id
    _sync_auto_renew_packages(db, c)

    log = BalanceLog(
        company_id=c.id,
        amount=0,
        log_type="trial",
        note="7 kunlik bepul sinov faollashtirildi",
        created_by_id=user.id,
        created_at=now,
    )
    db.add(log)
    db.commit()
    db.refresh(c)
    return {
        **_company_billing_out(c, db),
        "message": f"7 kunlik sinov {c.subscription_ends_at.strftime('%d.%m.%Y')} gacha faollashtirildi!",
    }


# ─── Balansni to'ldirish ──────────────────────────────────────────────────────

class TopUpRequest(BaseModel):
    amount: float
    note: Optional[str] = None


@router.post("/companies/{company_id}/top-up")
def top_up_balance(
        company_id: int,
        data: TopUpRequest,
        db: Session = Depends(get_db),
        admin: User = Depends(require_super_admin),
):
    """Korxona balansini to'ldirish (Super Admin qo'lda)"""
    if data.amount <= 0:
        raise HTTPException(status_code=400, detail="Miqdor musbat bo'lishi kerak")

    c = db.query(Company).filter(Company.id == company_id).with_for_update().first()
    if not c:
        raise HTTPException(status_code=404, detail="Korxona topilmadi")

    now = datetime.now(timezone.utc)
    c.balance = float(c.balance or 0) + data.amount

    log = BalanceLog(
        company_id=c.id,
        amount=data.amount,
        log_type="top_up",
        note=data.note or f"Balans to'ldirildi: +{data.amount:,.0f} so'm",
        created_by_id=admin.id,
        created_at=now,
    )
    db.add(log)
    db.commit()
    db.refresh(c)
    return {
        **_company_billing_out(c, db),
        "message": f"Balans +{data.amount:,.0f} so'm qo'shildi",
    }


# ─── Obuna faollashtirish (balansdan hisobdan chiqarish) ─────────────────────

class SubscribeRequest(BaseModel):
    tariff_id: int
    months: int = 1  # necha oylik obuna
    confirm_over_limit: bool = False  # joriy foydalanish yangi tarifdan oshsa ham davom etish (T3.9)


@router.post("/companies/{company_id}/subscribe")
def activate_subscription(
        company_id: int,
        data: SubscribeRequest,
        db: Session = Depends(get_db),
        admin: User = Depends(require_super_admin),
):
    """Balansdan hisobdan chiqarib obunani faollashtirish (Super Admin)"""
    c = db.query(Company).filter(Company.id == company_id).with_for_update().first()
    if not c:
        raise HTTPException(status_code=404, detail="Korxona topilmadi")

    tariff = db.query(Tariff).filter(Tariff.id == data.tariff_id, Tariff.is_active == True,
                                     Tariff.business_type == RETAIL).first()
    if not tariff:
        raise HTTPException(status_code=404, detail="Tarif topilmadi")

    bhm = get_bhm_amount(db)
    from app.services.tariff_guard import calculate_subscription_price
    quote = calculate_subscription_price(tariff, data.months, bhm=bhm)
    total_price = quote["total_price"]
    current_balance = float(c.balance or 0)

    if current_balance < total_price:
        raise HTTPException(
            status_code=400,
            detail=f"Balans yetarli emas. Kerak: {total_price:,.0f} so'm, Balans: {current_balance:,.0f} so'm"
        )

    now = datetime.now(timezone.utc)
    current_end = c.subscription_ends_at
    if current_end and current_end.tzinfo is None:
        current_end = current_end.replace(tzinfo=timezone.utc)

    base = current_end if (current_end and current_end > now) else now
    extra_days = tariff.duration_days * data.months

    # T3.9: yangi tarif limitidan oshgan foydalanish — faqat ogohlantirish (super admin bloklanmaydi)
    warnings = _over_limit_items(db, c.id, tariff)

    # Balansdan chiqarish va obunani yangilash
    c.balance = current_balance - total_price
    c.tariff_id = tariff.id
    c.is_trial = False
    c.purchased_at = now
    c.subscription_starts_at = base
    c.subscription_ends_at = base + timedelta(days=extra_days)
    # Modullarni tarifga moslab faollashtirish
    _apply_tariff_module_flags(db, c, tariff)
    # Tarif bilan birga avtomatik uzaytiriladigan paketlarni (Dorixona va b.) sinxronlash
    _sync_auto_renew_packages(db, c)

    discount_str = f" (-{quote['discount_percent']}%)" if quote["discount_percent"] > 0 else ""
    log = BalanceLog(
        company_id=c.id,
        amount=-total_price,
        log_type="subscription",
        note=f"Tarif: {tariff.name} × {data.months} oy{discount_str}",
        created_by_id=admin.id,
        created_at=now,
    )
    db.add(log)
    db.flush()
    from app.services.agent_bonus import award_agent_bonus_for_payment
    award_agent_bonus_for_payment(db, c, log, total_price, actor_id=admin.id)
    db.commit()
    db.refresh(c)
    return {
        **_company_billing_out(c, db),
        "message": f"Obuna {c.subscription_ends_at.strftime('%d.%m.%Y')} gacha faollashtirildi",
        "charged": total_price,
        "discount_percent": quote["discount_percent"],
        "warnings": warnings,
    }


@router.post("/my-company/subscribe")
def subscribe_my_company(
        data: SubscribeRequest,
        db: Session = Depends(get_db),
        user: User = Depends(require_billing_owner_allow_expired),
):
    """Foydalanuvchi o'z korxonasi uchun balansdan obunani faollashtiradi"""
    if not user.company_id:
        raise HTTPException(status_code=404, detail="Korxona topilmadi")

    # FOR UPDATE: parallel so'rovlarda balans ikki marta yechilmasligi uchun
    c = db.query(Company).filter(Company.id == user.company_id).with_for_update().first()
    if not c:
        raise HTTPException(status_code=404, detail="Korxona topilmadi")

    tariff = _available_tariffs(db, c).filter(Tariff.id == data.tariff_id).first()
    if not tariff:
        raise HTTPException(status_code=404, detail="Tarif topilmadi")

    bhm = get_bhm_amount(db)
    from app.services.tariff_guard import calculate_subscription_price
    quote = calculate_subscription_price(tariff, data.months, bhm=bhm)
    total_price = quote["total_price"]
    current_balance = float(c.balance or 0)

    if current_balance < total_price:
        raise HTTPException(
            status_code=400,
            detail=f"Balans yetarli emas. Kerak: {total_price:,.0f} so'm, Balans: {current_balance:,.0f} so'm"
        )

    now = datetime.now(timezone.utc)
    current_end = c.subscription_ends_at
    if current_end and current_end.tzinfo is None:
        current_end = current_end.replace(tzinfo=timezone.utc)

    if current_end and current_end > now and not c.is_trial:
        if c.tariff_id and c.tariff_id != tariff.id:
            raise HTTPException(
                status_code=400,
                detail="Sizda allaqachon faol tarif mavjud. Amaldagi tarif tugamaguncha boshqa tarifni sotib ololmaysiz."
            )

    # T3.9: joriy foydalanish yangi tarif limitidan oshsa — tasdiqsiz 409 (mavjud filial/omborlar
    # o'chirilmaydi, faqat yangisini yaratish bloklanadi)
    over_items = _over_limit_items(db, c.id, tariff)
    if over_items and not data.confirm_over_limit:
        raise HTTPException(status_code=409, detail={"code": "over_limit", "items": over_items})

    base = current_end if (current_end and current_end > now) else now
    extra_days = tariff.duration_days * data.months

    # Balansdan chiqarish va obunani yangilash
    c.balance = current_balance - total_price
    c.tariff_id = tariff.id
    c.is_trial = False
    c.purchased_at = now
    c.subscription_starts_at = base
    c.subscription_ends_at = base + timedelta(days=extra_days)
    # Modullarni tarifga moslab faollashtirish
    _apply_tariff_module_flags(db, c, tariff)
    # Tarif bilan birga avtomatik uzaytiriladigan paketlarni (Dorixona va b.) sinxronlash
    _sync_auto_renew_packages(db, c)

    discount_str = f" (-{quote['discount_percent']}%)" if quote["discount_percent"] > 0 else ""
    log = BalanceLog(
        company_id=c.id,
        amount=-total_price,
        log_type="subscription",
        note=f"Tarif: {tariff.name} × {data.months} oy{discount_str}",
        created_by_id=user.id,
        created_at=now,
    )
    db.add(log)
    db.flush()
    from app.services.agent_bonus import award_agent_bonus_for_payment
    award_agent_bonus_for_payment(db, c, log, total_price, actor_id=user.id)
    log_action(
        db, "billing.subscribe", "company", c.id, user.id,
        new_values={"tariff_id": tariff.id, "months": data.months, "amount": total_price},
    )
    db.commit()
    db.refresh(c)
    return {
        **_company_billing_out(c, db),
        "message": f"Obuna {c.subscription_ends_at.strftime('%d.%m.%Y')} gacha uzaytirildi",
        "charged": total_price,
        "discount_percent": quote["discount_percent"],
    }


# ─── Balans tarixi ────────────────────────────────────────────────────────────

@router.get("/my-company/latest-top-up")
def get_my_company_latest_top_up(
        db: Session = Depends(get_db),
        user: User = Depends(get_current_user_allow_expired),
):
    """Kompaniyaning oxirgi balans to'ldirilganligi (top_up) haqida ma'lumot olish"""
    if not user.company_id:
        raise HTTPException(status_code=404, detail="Korxona topilmadi")

    log = (
        db.query(BalanceLog)
        .filter(BalanceLog.company_id == user.company_id, BalanceLog.log_type == "top_up")
        .order_by(BalanceLog.created_at.desc())
        .first()
    )
    if not log:
        return {"has_top_up": False, "latest_top_up": None}

    return {
        "has_top_up": True,
        "latest_top_up": {
            "id": log.id,
            "amount": float(log.amount),
            "log_type": log.log_type,
            "note": log.note,
            "created_by": log.created_by.name if log.created_by else None,
            "created_at": log.created_at.isoformat() if log.created_at else None,
        }
    }


@router.get("/my-company/logs")
def get_my_company_logs(
        limit: int = 50,
        log_type: Optional[str] = None,
        db: Session = Depends(get_db),
        user: User = Depends(require_admin_or_super_allow_expired),
):
    """Admin o'z kompaniyasining balans tarixini ko'radi"""
    if not user.company_id:
        raise HTTPException(status_code=404, detail="Korxona topilmadi")

    query = db.query(BalanceLog).filter(BalanceLog.company_id == user.company_id)
    if log_type:
        query = query.filter(BalanceLog.log_type == log_type)

    logs = query.order_by(BalanceLog.created_at.desc()).limit(limit).all()
    return [
        {
            "id": lg.id,
            "amount": float(lg.amount),
            "log_type": lg.log_type,
            "note": lg.note,
            "created_by": lg.created_by.name if lg.created_by else None,
            "created_at": lg.created_at.isoformat() if lg.created_at else None,
        }
        for lg in logs
    ]


@router.get("/companies/{company_id}/logs")
def get_balance_logs(
        company_id: int,
        limit: int = 50,
        log_type: str = None,
        db: Session = Depends(get_db),
        user: User = Depends(require_admin_or_super_allow_expired),
):

    if user.role == UserRole.admin and user.company_id != company_id:
        raise HTTPException(status_code=403, detail="Faqat o'z kompaniyangizni ko'ra olasiz")

    query = db.query(BalanceLog).filter(BalanceLog.company_id == company_id)

    if log_type:
        query = query.filter(BalanceLog.log_type == log_type)

    logs = query.order_by(BalanceLog.created_at.desc()).limit(limit).all()
    return [
        {
            "id": lg.id,
            "amount": float(lg.amount),
            "log_type": lg.log_type,
            "note": lg.note,
            "created_by": lg.created_by.name if lg.created_by else None,
            "created_at": lg.created_at.isoformat() if lg.created_at else None,
            "subscription_ends_at": lg.company.subscription_ends_at.isoformat() if lg.company and lg.company.subscription_ends_at else None,
        }
        for lg in logs
    ]


# ─── Pullik Paketlar (Feature Packages) ───────────────────────────────────────

def _package_out(pkg: FeaturePackage, bhm: float) -> dict:
    price = float(pkg.price_per_month or 0)
    if pkg.bhm_percent and pkg.bhm_percent > 0:
        price = round(bhm * (float(pkg.bhm_percent) / 100.0))
    return {
        "id": pkg.id,
        "code": pkg.code,
        "name": pkg.name,
        "description": pkg.description,
        "bhm_percent": float(pkg.bhm_percent) if pkg.bhm_percent is not None else None,
        "price_per_month": price,
        "is_active": pkg.is_active,
        "sort_order": pkg.sort_order,
        # AI yordamchi paketlari uchun cheklovlar (boshqa paketlarda None)
        "ai_monthly_limit": pkg.ai_monthly_limit,
        "ai_daily_user_limit": pkg.ai_daily_user_limit,
        "ai_allow_actions": pkg.ai_allow_actions,
        "ai_allow_vision": pkg.ai_allow_vision,
    }


@router.get("/packages")
def list_feature_packages(
        db: Session = Depends(get_db),
):
    """Barcha pullik paketlar katalogi (BHM narxlari bilan)"""
    bhm = get_bhm_amount(db)
    pkgs = db.query(FeaturePackage).filter(FeaturePackage.is_active == True).order_by(FeaturePackage.sort_order).all()
    return [_package_out(p, bhm) for p in pkgs]


@router.get("/my-company/packages")
def get_my_company_packages(
        db: Session = Depends(get_db),
        user: User = Depends(get_current_user_allow_expired),
):
    """Kompaniyaning sotib olingan yoki berilgan paketlari holati"""
    if not user.company_id:
        raise HTTPException(status_code=404, detail="Korxona topilmadi")

    bhm = get_bhm_amount(db)
    all_pkgs = db.query(FeaturePackage).filter(FeaturePackage.is_active == True).order_by(FeaturePackage.sort_order).all()
    comp_pkgs = db.query(CompanyPackage).filter(CompanyPackage.company_id == user.company_id).all()
    cp_map = {cp.package_code: cp for cp in comp_pkgs}

    comp = db.query(Company).filter(Company.id == user.company_id).first()
    t = comp.tariff if comp else None

    now = datetime.now(timezone.utc)
    result = []
    for p in all_pkgs:
        cp = cp_map.get(p.code)
        ends_at = cp.ends_at if cp else None
        if ends_at and ends_at.tzinfo is None:
            ends_at = ends_at.replace(tzinfo=timezone.utc)
        is_active = bool(cp and cp.is_active and ends_at and ends_at > now)
        days_left = max(0, (ends_at - now).days) if is_active else 0
        in_tariff = bool(t and getattr(t, f"has_{p.code}", False))

        p_info = _package_out(p, bhm)
        p_info.update({
            "has_package": cp is not None,
            "is_active_package": is_active,
            "included_in_tariff": in_tariff,
            "can_use": in_tariff or is_active,
            "days_left": days_left,
            "starts_at": cp.starts_at.isoformat() if cp and cp.starts_at else None,
            "ends_at": ends_at.isoformat() if ends_at else None,
            "is_trial": bool(cp.is_trial) if cp else False,
        })
        result.append(p_info)
    return result


def _active_package_codes(db: Session, company_id: int) -> set:
    """Kompaniyaning hozir faol (muddati tugamagan) paket kodlari."""
    now = datetime.now(timezone.utc)
    codes = set()
    for cp in db.query(CompanyPackage).filter(CompanyPackage.company_id == company_id,
                                              CompanyPackage.is_active == True).all():  # noqa: E712
        ends = cp.ends_at
        if ends is not None and ends.tzinfo is None:
            ends = ends.replace(tzinfo=timezone.utc)
        if ends is None or ends > now:
            codes.add(cp.package_code)
    return codes


def _apply_tariff_module_flags(db: Session, company, tariff) -> None:
    """Tarif obunasida modul bayroqlari: tarifda bor YOKI alohida faol paketi bor bo'lsa yoqiq.
    Avval faqat tarifga qarab yozilardi — sotib olingan ishlab chiqarish/distribyutsiya paketi tarif
    yangilanganda o'chib qolardi."""
    pkgs = _active_package_codes(db, company.id)
    company.manufacturing_enabled = bool(tariff.has_manufacturing) or "manufacturing" in pkgs
    company.distribution_enabled = bool(tariff.has_distribution) or "distribution" in pkgs
    company.uzum_market_enabled = bool(getattr(tariff, "has_uzum_market", False)) or ("uzum_market" in pkgs)
    is_muhayyo_or_pharma = (
        getattr(company, "org_code", None) == "58189629"
        or "MUHAYYO" in (getattr(company, "name", "") or "").upper()
        or bool(getattr(company, "pharmacy_enabled", False))
    )
    company.pharmacy_enabled = is_muhayyo_or_pharma or "pharmacy" in pkgs


def _enable_package_flag(company, package_code: str) -> None:
    """Paket sotib olinganda yoki berilganda tegishli modul bayrog'ini yoqadi (app/core/features.FEATURES).
    Avval faqat 3 ta paket qo'lda sanalgan edi — Dorixona (pharmacy) paketi sotib olinsa ham modul yopiq qolardi."""
    from app.core.features import FEATURES
    entry = FEATURES.get(package_code)
    if entry and package_code != "marketplace_agents":   # marketplace agentlarini faqat super admin boshqaradi
        setattr(company, entry[0], True)


def _sync_auto_renew_packages(db: Session, company) -> None:
    """Tarif faollashtirilganda yoki uzaytirilganda (masalan 198 minglik tarif)
    avtomatik biriktirilgan paketlarni (Dorixona va b.) tarif muddati bilan bir xil qilib uzaytirish."""
    if not company or not company.subscription_ends_at:
        return

    now = datetime.now(timezone.utc)
    is_muhayyo_or_pharma = (
        getattr(company, "org_code", None) == "58189629"
        or "MUHAYYO" in (getattr(company, "name", "") or "").upper()
        or bool(getattr(company, "pharmacy_enabled", False))
    )

    cp_list = db.query(CompanyPackage).filter(
        CompanyPackage.company_id == company.id,
    ).all()
    existing_codes = {p.package_code: p for p in cp_list}

    # Agar MUHAYYO FARM da hali pharmacy paketi yozuvi bo'lmasa, yaratish
    if is_muhayyo_or_pharma and "pharmacy" not in existing_codes:
        ph_pkg = CompanyPackage(
            company_id=company.id,
            package_code="pharmacy",
            starts_at=company.subscription_starts_at or now,
            ends_at=company.subscription_ends_at,
            is_active=True,
            is_trial=False,
            auto_renew=True,
            purchased_at=now,
        )
        db.add(ph_pkg)
        cp_list.append(ph_pkg)
        existing_codes["pharmacy"] = ph_pkg

    for cp in cp_list:
        should_sync = bool(getattr(cp, "auto_renew", False)) or (is_muhayyo_or_pharma and cp.package_code == "pharmacy")
        if should_sync:
            cp.auto_renew = True
            cp.starts_at = company.subscription_starts_at or now
            cp.ends_at = company.subscription_ends_at
            cp.is_active = True
            cp.is_trial = False
            _enable_package_flag(company, cp.package_code)


class PackageSubscribeIn(BaseModel):
    package_code: str
    months: int = 1


@router.post("/my-company/packages/subscribe")
def subscribe_my_company_package(
        data: PackageSubscribeIn,
        db: Session = Depends(get_db),
        user: User = Depends(get_current_user_allow_expired),
):
    """Kompaniya balansidan paket sotib oladi (oylar soni bo'yicha)"""
    if not user.company_id:
        raise HTTPException(status_code=404, detail="Korxona topilmadi")
    if data.months < 1:
        raise HTTPException(status_code=400, detail="Kamida 1 oy tanlanishi kerak")

    c = db.query(Company).filter(Company.id == user.company_id).with_for_update().first()
    if not c:
        raise HTTPException(status_code=404, detail="Korxona topilmadi")

    pkg = db.query(FeaturePackage).filter(FeaturePackage.code == data.package_code, FeaturePackage.is_active == True).first()
    if not pkg:
        raise HTTPException(status_code=404, detail="Bunday paket topilmadi")

    from app.services.ai_packages import check_switch, is_ai_code
    is_ai = is_ai_code(data.package_code)
    if is_ai:
        # AI yordamchi: faqat korxona rahbari sotib oladi, 1/3/6/12 oy, bir vaqtda bitta AI darajasi
        if user.role not in (UserRole.admin, UserRole.director):
            raise HTTPException(status_code=403, detail="AI paketini faqat korxona admini yoki direktori sotib oladi")
        if data.months not in (1, 3, 6, 12):
            raise HTTPException(status_code=400, detail="AI paketi 1, 3, 6 yoki 12 oyga sotib olinadi")
        check_switch(db, c.id, data.package_code)

    bhm = get_bhm_amount(db)
    monthly_price = float(pkg.price_per_month or 0)
    if pkg.bhm_percent and pkg.bhm_percent > 0:
        monthly_price = round(bhm * (float(pkg.bhm_percent) / 100.0))

    total_price = monthly_price * data.months
    current_balance = float(c.balance or 0)

    if current_balance < total_price:
        raise HTTPException(
            status_code=400,
            detail=f"Balans yetarli emas. Kerak: {total_price:,.0f} so'm, Balans: {current_balance:,.0f} so'm"
        )

    now = datetime.now(timezone.utc)
    cp = db.query(CompanyPackage).filter(
        CompanyPackage.company_id == c.id,
        CompanyPackage.package_code == data.package_code,
    ).first()

    current_ends = cp.ends_at if cp else None
    if current_ends and current_ends.tzinfo is None:
        current_ends = current_ends.replace(tzinfo=timezone.utc)

    base = current_ends if (current_ends and current_ends > now) else now
    extra_days = 30 * data.months
    new_ends = base + timedelta(days=extra_days)

    if not cp:
        cp = CompanyPackage(
            company_id=c.id,
            package_code=data.package_code,
            starts_at=base,
            ends_at=new_ends,
            is_active=True,
            is_trial=False,
            purchased_at=now,
        )
        db.add(cp)
    else:
        cp.starts_at = cp.starts_at or base
        cp.ends_at = new_ends
        cp.is_active = True
        cp.is_trial = False
        cp.purchased_at = now

    # Kompaniya maydonini avtomatik faollashtirish (barcha modul paketlari, jumladan Dorixona)
    _enable_package_flag(c, data.package_code)

    # Balansdan yechish
    c.balance = current_balance - total_price

    log = BalanceLog(
        company_id=c.id,
        amount=-total_price,
        log_type="ai_subscription" if is_ai else "subscription",
        note=f"Paket: {pkg.name} × {data.months} oy",
        created_by_id=user.id,
        created_at=now,
    )
    db.add(log)
    db.flush()
    from app.services.agent_bonus import award_agent_bonus_for_payment
    award_agent_bonus_for_payment(db, c, log, total_price, actor_id=user.id)
    db.commit()
    db.refresh(c)

    return {
        "ok": True,
        "message": f"'{pkg.name}' paketi {new_ends.strftime('%d.%m.%Y')} gacha faollashtirildi",
        "charged": total_price,
        "balance": float(c.balance),
        "ends_at": new_ends.isoformat(),
    }


class PackageGrantIn(BaseModel):
    package_code: str
    days: int = 7
    is_trial: bool = False
    note: Optional[str] = None


@router.post("/companies/{company_id}/packages/grant")
def grant_company_package(
        company_id: int,
        data: PackageGrantIn,
        db: Session = Depends(get_db),
        admin: User = Depends(require_super_admin),
):
    """Super Admin kompaniyaga bepul yoki sinov paketini faollashtiradi"""
    c = db.query(Company).filter(Company.id == company_id).first()
    if not c:
        raise HTTPException(status_code=404, detail="Korxona topilmadi")

    pkg = db.query(FeaturePackage).filter(FeaturePackage.code == data.package_code).first()
    if not pkg:
        raise HTTPException(status_code=404, detail="Paket topilmadi")

    from app.services.ai_packages import deactivate_other_tiers, is_ai_code
    if is_ai_code(data.package_code):
        # Super admin boshqa AI darajasini bersa — avvalgi daraja o'chadi (bir vaqtda bitta daraja)
        deactivate_other_tiers(db, c.id, data.package_code)

    now = datetime.now(timezone.utc)
    cp = db.query(CompanyPackage).filter(
        CompanyPackage.company_id == c.id,
        CompanyPackage.package_code == data.package_code,
    ).first()

    current_ends = cp.ends_at if cp else None
    if current_ends and current_ends.tzinfo is None:
        current_ends = current_ends.replace(tzinfo=timezone.utc)

    base = current_ends if (current_ends and current_ends > now) else now
    new_ends = base + timedelta(days=data.days)

    if not cp:
        cp = CompanyPackage(
            company_id=c.id,
            package_code=data.package_code,
            starts_at=base,
            ends_at=new_ends,
            is_active=True,
            is_trial=data.is_trial,
            purchased_at=now,
        )
        db.add(cp)
    else:
        cp.starts_at = cp.starts_at or base
        cp.ends_at = new_ends
        cp.is_active = True
        cp.is_trial = data.is_trial

    _enable_package_flag(c, data.package_code)

    db.commit()

    return {
        "ok": True,
        "message": f"'{pkg.name}' paketi {new_ends.strftime('%d.%m.%Y')} gacha faollashtirildi",
        "ends_at": new_ends.isoformat(),
    }


class PackageAutoRenewIn(BaseModel):
    auto_renew: bool


@router.post("/companies/{company_id}/packages/{package_code}/auto-renew")
def toggle_package_auto_renew(
        company_id: int,
        package_code: str,
        data: PackageAutoRenewIn,
        db: Session = Depends(get_db),
        admin: User = Depends(require_super_admin),
):
    """Paketni tarif bilan birga avtomatik uzaytirishni yoqish/o'chirish (Super Admin)"""
    c = db.query(Company).filter(Company.id == company_id).first()
    if not c:
        raise HTTPException(status_code=404, detail="Korxona topilmadi")

    pkg = db.query(FeaturePackage).filter(FeaturePackage.code == package_code).first()
    if not pkg:
        raise HTTPException(status_code=404, detail="Paket topilmadi")

    now = datetime.now(timezone.utc)
    cp = db.query(CompanyPackage).filter(
        CompanyPackage.company_id == company_id,
        CompanyPackage.package_code == package_code,
    ).first()

    if not cp:
        sub_end = c.subscription_ends_at
        if sub_end and sub_end.tzinfo is None:
            sub_end = sub_end.replace(tzinfo=timezone.utc)
        target_end = sub_end if (sub_end and sub_end > now) else (now + timedelta(days=30))
        cp = CompanyPackage(
            company_id=company_id,
            package_code=package_code,
            starts_at=c.subscription_starts_at or now,
            ends_at=target_end,
            is_active=True,
            is_trial=False,
            auto_renew=data.auto_renew,
            purchased_at=now,
        )
        db.add(cp)
    else:
        cp.auto_renew = data.auto_renew
        if data.auto_renew and c.subscription_ends_at:
            sub_end = c.subscription_ends_at
            if sub_end and sub_end.tzinfo is None:
                sub_end = sub_end.replace(tzinfo=timezone.utc)
            if sub_end > now:
                cp.ends_at = sub_end
                cp.is_active = True

    if data.auto_renew:
        _enable_package_flag(c, package_code)

    db.commit()
    db.refresh(cp)
    return {
        "ok": True,
        "package_code": package_code,
        "auto_renew": cp.auto_renew,
        "ends_at": cp.ends_at.isoformat() if cp.ends_at else None,
        "message": f"'{pkg.name}' paketi tarif bilan avtomatik uzaytirish: {'Yoqildi' if cp.auto_renew else 'O\'chirildi'}",
    }
