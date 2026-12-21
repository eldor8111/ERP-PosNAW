"""E-code Market — barcha ulangan do'konlar uchun umumiy mijoz ilovasi API (`/market`).

- Kirish: telefon + SMS kod (Eskiz), token turi "market" — xodim API'lariga yaroqsiz.
- Do'konlar ro'yxati va katalog ochiq (kirmasdan ko'rish mumkin), buyurtma uchun kirish shart.
- Katalog va buyurtma mantig'i Telegram Mini App bilan umumiy (`app/services/shop_catalog.py`).
- Do'konda ilova foydalanuvchisi oddiy `Customer` bo'lib ko'rinadi (telefon bo'yicha bog'lanadi),
  buyurtmalar mavjud `orders` jadvaliga tushadi — sayt/Do'kon ilovasidagi Buyurtmalar bo'limida ko'rinadi.
"""
import html
import os
from datetime import datetime, timedelta, timezone
from typing import List, Optional
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request  # type: ignore
from fastapi.responses import HTMLResponse  # type: ignore
from fastapi.security import HTTPAuthorizationCredentials  # type: ignore
from pydantic import BaseModel, Field  # type: ignore
from sqlalchemy import or_  # type: ignore
from sqlalchemy.orm import Session  # type: ignore

from app.core.dependencies import optional_bearer  # type: ignore
from app.core.limiter import limiter  # type: ignore
from app.core.security import create_access_token, decode_token  # type: ignore
from app.database import get_db  # type: ignore
from app.models.branch import Branch  # type: ignore
from app.models.category import Category  # type: ignore
from app.models.company import Company  # type: ignore
from app.models.customer import Customer  # type: ignore
from app.models.market import MarketDevice, MarketUser  # type: ignore
from app.models.order import Order, OrderStatus  # type: ignore
from app.models.product import Product  # type: ignore
from app.services.shop_branch import default_branch_for_new_customer, list_pickup_branches  # type: ignore
from app.services.shop_catalog import create_shop_order, list_shop_products  # type: ignore
from app.utils.units import qty_json

router = APIRouter(prefix="/market", tags=["E-code Market"])

TOKEN_TTL_DAYS = 90
OTP_PURPOSE = "market"
OTP_RESEND_SECONDS = 60


# ─── Yordamchilar ───────────────────────────────────────────────────────────

def normalize_phone(raw: Optional[str]) -> Optional[str]:
    """O'zbekiston raqami -> '998XXXXXXXXX'; noto'g'ri bo'lsa None."""
    digits = "".join(ch for ch in str(raw or "") if ch.isdigit())
    if len(digits) == 9:
        digits = "998" + digits
    if len(digits) == 12 and digits.startswith("998"):
        return digits
    return None


def _review_login() -> tuple:
    """Play Market tekshiruvchilari uchun sinov kirishi (SMS yuborilmaydi). Ikkalasi ham .env da
    berilgandagina ishlaydi: MARKET_TEST_PHONE=998XXXXXXXXX, MARKET_TEST_OTP=1234."""
    return normalize_phone(os.getenv("MARKET_TEST_PHONE")), (os.getenv("MARKET_TEST_OTP") or "").strip()


def _market_companies(db: Session):
    return db.query(Company).filter(
        Company.market_enabled.is_(True),
        Company.is_active.is_(True),
        Company.business_type == "retail",
    )


def _reachable_companies(db: Session):
    """Ilova orqali ochiladigan do'konlar: umumiy ro'yxatdagilar va o'z brendli ilovasi borlar
    (`market_app_name`, masalan OZOD MARKET -> "ASILBEK MARKET"; ular umumiy ro'yxatda ko'rinmaydi)."""
    return db.query(Company).filter(
        or_(Company.market_enabled.is_(True), Company.market_app_name.isnot(None)),
        Company.is_active.is_(True),
        Company.business_type == "retail",
    )


def _get_shop(db: Session, company_id: int) -> Company:
    company = _reachable_companies(db).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Do'kon topilmadi")
    return company


def _user_from_credentials(db: Session, creds: Optional[HTTPAuthorizationCredentials]) -> Optional[MarketUser]:
    if not creds or not creds.credentials:
        return None
    payload = decode_token(creds.credentials)
    if not payload or payload.get("type") != "market":
        return None
    try:
        user_id = int(payload.get("sub"))
    except (TypeError, ValueError):
        return None
    return db.query(MarketUser).filter(MarketUser.id == user_id, MarketUser.is_active.is_(True)).first()


def get_market_user(
    creds: Optional[HTTPAuthorizationCredentials] = Depends(optional_bearer),
    db: Session = Depends(get_db),
) -> MarketUser:
    user = _user_from_credentials(db, creds)
    if not user:
        raise HTTPException(status_code=401, detail="Kirish talab qilinadi")
    return user


def get_optional_market_user(
    creds: Optional[HTTPAuthorizationCredentials] = Depends(optional_bearer),
    db: Session = Depends(get_db),
) -> Optional[MarketUser]:
    return _user_from_credentials(db, creds)


def _linked_customer(db: Session, company: Company, user: MarketUser) -> Optional[Customer]:
    """Shu do'kondagi bog'langan faol mijoz (yaratmaydi)."""
    return db.query(Customer).filter(
        Customer.company_id == company.id,
        Customer.market_user_id == user.id,
        Customer.is_active.is_(True),
    ).order_by(Customer.id).first()


def customer_for(db: Session, company: Company, user: MarketUser) -> Customer:
    """Ilova foydalanuvchisining shu do'kondagi mijozi: bog'langan -> telefon bo'yicha (bot mijozi ham)
    -> yangi. Bot mijozi bilan bir xil telefon bo'lsa — bitta mijoz (qarz, bonus, buyurtmalar umumiy)."""
    customer = _linked_customer(db, company, user)
    if customer:
        return customer

    from app.routers.telegram import _find_customer_by_phone_tail, _generate_card_number  # type: ignore
    customer = _find_customer_by_phone_tail(db, company.id, user.phone)
    if customer:
        customer.market_user_id = user.id
        if not customer.card_number:
            customer.card_number = _generate_card_number(db, company.id)
        db.commit()
        return customer

    customer = Customer(
        name=(user.name or "").strip() or f"+{user.phone}",
        phone=user.phone,
        company_id=company.id,
        market_user_id=user.id,
        card_number=_generate_card_number(db, company.id),
        branch_id=default_branch_for_new_customer(db, company),
    )
    db.add(customer)
    db.commit()
    db.refresh(customer)
    return customer


def _status_value(s) -> str:
    return s.value if hasattr(s, "value") else str(s)


# ─── Kirish ─────────────────────────────────────────────────────────────────

class SendOtpIn(BaseModel):
    phone: str


class VerifyOtpIn(BaseModel):
    phone: str
    otp: str
    otp_session: Optional[str] = None
    name: Optional[str] = Field(None, max_length=100)


def _user_out(user: MarketUser) -> dict:
    return {"id": user.id, "phone": user.phone, "name": user.name}


@router.post("/auth/send-otp")
@limiter.limit("3/minute")
async def market_send_otp(request: Request, data: SendOtpIn, db: Session = Depends(get_db)):
    """Telefon raqamga SMS kod yuboradi. Javob: {sent, otp_session}."""
    phone = normalize_phone(data.phone)
    if not phone:
        raise HTTPException(status_code=400, detail="Telefon raqam noto'g'ri. Masalan: +998 90 123 45 67")

    from app.routers.auth import _create_otp_session, _generate_otp  # type: ignore

    test_phone, test_otp = _review_login()
    if test_phone and test_otp and phone == test_phone:
        return {"sent": True, "otp_session": _create_otp_session(phone, test_otp, OTP_PURPOSE)}

    # Bir raqamga daqiqasiga bittadan ko'p SMS yo'q (IP almashtirib SMS "bombardimon" qilishga qarshi)
    from app.models.otp_session import OtpSession  # type: ignore
    from app.routers.auth import OTP_SESSION_TTL_MINUTES  # type: ignore
    fresh_after = datetime.now(timezone.utc) + timedelta(minutes=OTP_SESSION_TTL_MINUTES) \
        - timedelta(seconds=OTP_RESEND_SECONDS)
    recent = db.query(OtpSession.id).filter(
        OtpSession.phone == phone,
        OtpSession.purpose == OTP_PURPOSE,
        OtpSession.expires_at > fresh_after,
    ).first()
    if recent:
        raise HTTPException(status_code=429, detail="Kod yaqinda yuborildi. Bir daqiqadan keyin qayta urinib ko'ring.")

    otp = _generate_otp()
    from app.services.eskiz_service import eskiz_service  # type: ignore
    # Eskiz faqat tasdiqlangan shablonni yuboradi: sayt kirishi bilan bir xil matn (yangi matn moderatsiyadan o'tmagan)
    res = await eskiz_service.send_sms(phone, f"E-Code.uz saytiga kirish uchun tasdiqlash kodi: {otp}. Kodni hech kimga bermang.")
    if not res.get("success"):
        raise HTTPException(status_code=502, detail="SMS yuborib bo'lmadi. Birozdan keyin qayta urinib ko'ring.")
    return {"sent": True, "otp_session": _create_otp_session(phone, otp, OTP_PURPOSE)}


@router.post("/auth/verify")
@limiter.limit("10/minute")
def market_verify_otp(request: Request, data: VerifyOtpIn, db: Session = Depends(get_db)):
    """SMS kodni tekshiradi; foydalanuvchi yo'q bo'lsa yaratadi. Javob: {access_token, user, is_new}."""
    phone = normalize_phone(data.phone)
    if not phone:
        raise HTTPException(status_code=400, detail="Telefon raqam noto'g'ri")

    from app.routers.auth import _verify_otp_session  # type: ignore
    _verify_otp_session(data.otp_session, phone, (data.otp or "").strip(), required_purpose=OTP_PURPOSE)

    user = db.query(MarketUser).filter(MarketUser.phone == phone).first()
    is_new = user is None
    if is_new:
        user = MarketUser(phone=phone)
        db.add(user)
    elif not user.is_active:
        raise HTTPException(status_code=403, detail="Hisobingiz bloklangan")
    name = (data.name or "").strip()
    if name:
        user.name = name[:100]
    user.last_login_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(user)

    token = create_access_token({"sub": str(user.id), "type": "market"}, timedelta(days=TOKEN_TTL_DAYS))
    return {"access_token": token, "token_type": "bearer", "user": _user_out(user), "is_new": is_new}


class MeIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)


@router.get("/me")
def market_me(user: MarketUser = Depends(get_market_user)):
    return _user_out(user)


@router.put("/me")
def market_update_me(data: MeIn, user: MarketUser = Depends(get_market_user), db: Session = Depends(get_db)):
    user.name = data.name.strip()[:100]
    db.commit()
    return _user_out(user)


@router.delete("/me")
def market_delete_me(user: MarketUser = Depends(get_market_user), db: Session = Depends(get_db)):
    """Hisobni o'chirish (Google Play talabi). Ilova hisobi va qurilmalar o'chadi; do'konlardagi mijoz
    yozuvlari (xaridlar, qarz) do'kon hisobotida qoladi, faqat ilova bilan bog'lanish uziladi."""
    db.query(Customer).filter(Customer.market_user_id == user.id).update(
        {Customer.market_user_id: None}, synchronize_session=False)
    db.query(MarketDevice).filter(MarketDevice.market_user_id == user.id).delete(synchronize_session=False)
    db.delete(user)
    db.commit()
    return {"ok": True}


class DeviceIn(BaseModel):
    device_id: str = Field(..., min_length=1, max_length=100)
    fcm_token: Optional[str] = Field(None, max_length=300)
    platform: Optional[str] = Field(None, max_length=20)
    app_version: Optional[str] = Field(None, max_length=20)


@router.post("/devices")
def market_register_device(data: DeviceIn, user: MarketUser = Depends(get_market_user), db: Session = Depends(get_db)):
    """Push bildirishnoma uchun qurilmani saqlaydi (har kirishda va token yangilanganda)."""
    dev = db.query(MarketDevice).filter(
        MarketDevice.market_user_id == user.id, MarketDevice.device_id == data.device_id,
    ).first()
    if not dev:
        dev = MarketDevice(market_user_id=user.id, device_id=data.device_id)
        db.add(dev)
    dev.fcm_token = data.fcm_token
    dev.platform = data.platform
    dev.app_version = data.app_version
    dev.updated_at = datetime.now(timezone.utc)
    db.commit()
    return {"ok": True}


@router.delete("/devices/{device_id}")
def market_remove_device(device_id: str, user: MarketUser = Depends(get_market_user), db: Session = Depends(get_db)):
    """Chiqishda: shu qurilmaga push yuborilmasin."""
    db.query(MarketDevice).filter(
        MarketDevice.market_user_id == user.id, MarketDevice.device_id == device_id,
    ).delete(synchronize_session=False)
    db.commit()
    return {"ok": True}


# ─── Do'konlar va katalog ───────────────────────────────────────────────────

def _shop_card(c: Company) -> dict:
    return {
        "id": c.id,
        "name": c.name,
        "region": c.region,
        "district": c.district,
        "address": c.address,
        "phone": c.phone,
        "delivery_fee": float(c.delivery_fee or 0),
        "app_name": c.market_app_name,
    }


@router.get("/shops")
def market_shops(
    q: Optional[str] = None,
    region: Optional[str] = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(30, ge=1, le=100),
    db: Session = Depends(get_db),
):
    """Ilovaga ulangan do'konlar (sozlamada "E-code Market'da ko'rinsin" yoqilgan, faol, do'kon turi)."""
    query = _market_companies(db)
    if q and q.strip():
        like = f"%{q.strip()}%"
        query = query.filter(or_(Company.name.ilike(like), Company.address.ilike(like),
                                 Company.district.ilike(like)))
    if region:
        query = query.filter(Company.region == region)
    total = query.count()
    rows = query.order_by(Company.name, Company.id).offset(skip).limit(limit).all()
    return {"total": total, "items": [_shop_card(c) for c in rows]}


@router.get("/shops/{company_id}")
def market_shop_info(
    company_id: int,
    db: Session = Depends(get_db),
    user: Optional[MarketUser] = Depends(get_optional_market_user),
):
    company = _get_shop(db, company_id)
    pickup = list_pickup_branches(db, company.id)
    pickup_ids = [b.id for b in pickup]
    customer = _linked_customer(db, company, user) if user else None
    default_branch_id = None
    for candidate in (getattr(customer, "branch_id", None), company.shop_default_branch_id):
        if candidate in pickup_ids:
            default_branch_id = candidate
            break
    if default_branch_id is None and pickup_ids:
        default_branch_id = pickup_ids[0]
    return {
        **_shop_card(company),
        "branches": [{"id": b.id, "name": b.name, "address": b.address, "phone": b.phone} for b in pickup],
        "default_branch_id": default_branch_id,
        "allow_out_of_stock": company.shop_allow_out_of_stock_orders is not False,
        "telegram_bot": company.tg_bot_username,
    }


@router.get("/shops/{company_id}/categories")
def market_shop_categories(company_id: int, db: Session = Depends(get_db)):
    company = _get_shop(db, company_id)
    cats = db.query(Category).filter(Category.company_id == company.id).order_by(Category.name).all()
    return [{"id": c.id, "name": c.name} for c in cats]


@router.get("/shops/{company_id}/products")
def market_shop_products(
    company_id: int,
    q: Optional[str] = None,
    category_id: Optional[int] = None,
    branch_id: Optional[int] = None,
    db: Session = Depends(get_db),
    user: Optional[MarketUser] = Depends(get_optional_market_user),
):
    """Katalog (Mini App bilan bir xil qoidalar: faol tovar, filial qoldig'i, o'lchamlar)."""
    company = _get_shop(db, company_id)
    customer = _linked_customer(db, company, user) if user else None
    return list_shop_products(db, company, customer, branch_id, q, category_id)


@router.get("/shops/{company_id}/catalog")
def market_shop_catalog(
    company_id: int,
    q: Optional[str] = Query(None, max_length=100),
    category_id: Optional[int] = None,
    branch_id: Optional[int] = None,
    ids: Optional[str] = Query(None, max_length=2000, description="Vergul bilan: sevimlilar, savat"),
    sort: str = Query("default"),
    skip: int = Query(0, ge=0),
    limit: int = Query(30, ge=1, le=60),
    db: Session = Depends(get_db),
    user: Optional[MarketUser] = Depends(get_optional_market_user),
):
    """Sahifali katalog: qidiruv (nom so'zlari yoki shtrix-kod), kategoriya, saralash
    (default — rasmlilar oldin, popular, new, price_asc, price_desc). Javob: {total, items}."""
    from app.services.market_catalog import SORTS, page_products  # type: ignore
    company = _get_shop(db, company_id)
    customer = _linked_customer(db, company, user) if user else None
    id_list = None
    if ids is not None:
        id_list = [int(x) for x in ids.split(",") if x.strip().isdigit()][:100]
    return page_products(
        db, company, customer, branch_id=branch_id, q=q, category_id=category_id, ids=id_list,
        sort=sort if sort in SORTS else "default", skip=skip, limit=limit,
    )


@router.get("/shops/{company_id}/home")
def market_shop_home(
    company_id: int,
    branch_id: Optional[int] = None,
    db: Session = Depends(get_db),
    user: Optional[MarketUser] = Depends(get_optional_market_user),
):
    """Bosh sahifa bir so'rovda: kategoriyalar (soni, rasmi), ko'p sotilganlar, yangi tovarlar."""
    from app.services.market_catalog import category_tiles, page_products  # type: ignore
    company = _get_shop(db, company_id)
    customer = _linked_customer(db, company, user) if user else None
    popular = page_products(db, company, customer, branch_id=branch_id, sort="popular", limit=12)
    fresh = page_products(db, company, customer, branch_id=branch_id, sort="new", limit=12)
    return {
        "categories": category_tiles(db, company),
        "popular": popular["items"],
        "fresh": fresh["items"],
        "total": popular["total"],
    }


@router.get("/shops/{company_id}/card")
def market_shop_card(company_id: int, db: Session = Depends(get_db), user: MarketUser = Depends(get_market_user)):
    """Mijoz kartasi: shu do'kondagi mijoz (yo'q bo'lsa telefon bo'yicha bog'lanadi yoki yangi yaratiladi —
    ilovadan ro'yxatdan o'tish shu). Karta raqami (kassada skanerlanadi), bonus, qarz, xaridlar soni."""
    from sqlalchemy import func  # type: ignore
    from app.models.sale import Sale, SaleStatus  # type: ignore
    company = _get_shop(db, company_id)
    customer = customer_for(db, company, user)
    count, total = db.query(func.count(Sale.id), func.coalesce(func.sum(Sale.total_amount), 0)).filter(
        Sale.customer_id == customer.id,
        Sale.status.in_([SaleStatus.completed, SaleStatus.partial_refund]),
        Sale.original_sale_id.is_(None),
    ).one()
    return {
        "customer_id": customer.id,
        "name": customer.name,
        "phone": customer.phone,
        "card_number": customer.card_number,
        "bonus_balance": float(customer.bonus_balance or 0),
        "cashback_percent": float(customer.cashback_percent or 0),
        "debt_balance": float(customer.debt_balance or 0),
        "purchases_count": int(count or 0),
        "purchases_total": float(total or 0),
        "since": customer.created_at.isoformat() if customer.created_at else None,
    }


@router.get("/shops/{company_id}/purchases")
def market_shop_purchases(
    company_id: int,
    skip: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=50),
    db: Session = Depends(get_db),
    user: MarketUser = Depends(get_market_user),
):
    """Do'kondagi xaridlar (kassa cheklari) — yangisi tepada, tarkibi bilan. Faqat o'z mijoz yozuvi bo'yicha."""
    from app.models.sale import Sale, SaleItem, SaleStatus  # type: ignore
    company = _get_shop(db, company_id)
    customer = _linked_customer(db, company, user)
    if not customer:
        return []
    sales = db.query(Sale).filter(
        Sale.customer_id == customer.id,
        Sale.status.in_([SaleStatus.completed, SaleStatus.partial_refund, SaleStatus.refunded]),
        Sale.original_sale_id.is_(None),
        or_(Sale.note.is_(None), ~Sale.note.like("Vazvrat:%")),   # eski qaytarish hujjatlari
    ).order_by(Sale.created_at.desc(), Sale.id.desc()).offset(skip).limit(limit).all()
    if not sales:
        return []
    items = db.query(SaleItem).filter(SaleItem.sale_id.in_([x.id for x in sales])).order_by(SaleItem.id).all()
    pids = {i.product_id for i in items}
    names = {p.id: p.name for p in db.query(Product.id, Product.name).filter(Product.id.in_(pids)).all()} if pids else {}
    from app.services.sale_item_names import variant_labels, with_variant
    vlabels = variant_labels(db, items)
    by_sale: dict = {}
    for i in items:
        by_sale.setdefault(i.sale_id, []).append({
            "product_id": i.product_id,
            "name": with_variant(names.get(i.product_id, "—"), vlabels.get(i.variant_id)),
            "quantity": float(i.quantity or 0),
            "unit_price": float(i.unit_price or 0),
            "total": float(i.subtotal or 0),
            "returned": float(i.returned_quantity or 0),
        })
    return [{
        "id": x.id,
        "number": x.number,
        "created_at": x.created_at.isoformat() if x.created_at else None,
        "status": _status_value(x.status),
        "total": float(x.total_amount or 0),
        "discount": float(x.discount_amount or 0),
        "paid": float(x.paid_amount or 0),
        "cashback_earned": float(x.cashback_earned or 0),
        "paid_cashback": float(x.paid_cashback or 0),
        "payment_type": _status_value(x.payment_type),
        "items": by_sale.get(x.id, []),
    } for x in sales]


# ─── Buyurtmalar ────────────────────────────────────────────────────────────

class CartItemIn(BaseModel):
    product_id: int
    quantity: float = Field(..., gt=0, le=100000)   # kg/metr: kasr; donali: butun (serverda tekshiriladi)
    variant_id: Optional[int] = None


class MarketOrderIn(BaseModel):
    items: List[CartItemIn] = Field(..., min_length=1, max_length=200)
    payment_type: Optional[str] = "cash"
    notes: Optional[str] = Field(None, max_length=500)
    delivery_type: Optional[str] = "pickup"
    delivery_address: Optional[str] = Field(None, max_length=500)
    contact_phone: Optional[str] = Field(None, max_length=32)
    delivery_lat: Optional[float] = None
    delivery_lng: Optional[float] = None
    branch_id: Optional[int] = None


@router.post("/shops/{company_id}/orders", status_code=201)
def market_create_order(
    company_id: int,
    data: MarketOrderIn,
    db: Session = Depends(get_db),
    user: MarketUser = Depends(get_market_user),
):
    company = _get_shop(db, company_id)
    if data.payment_type not in ("cash", "card"):
        data.payment_type = "cash"
    customer = customer_for(db, company, user)
    orders = create_shop_order(db, company, customer, data)
    return {
        "message": "Buyurtma qabul qilindi",
        "group_id": orders[0].order_group_id,
        "orders_count": len(orders),
    }


def _user_customer_ids(db: Session, user: MarketUser) -> List[int]:
    return [cid for (cid,) in db.query(Customer.id).filter(Customer.market_user_id == user.id).all()]


@router.get("/orders")
def market_my_orders(
    limit: int = Query(30, ge=1, le=100),
    db: Session = Depends(get_db),
    user: MarketUser = Depends(get_market_user),
):
    """Barcha do'konlardagi buyurtmalar (checkout bo'yicha guruhlangan, yangisi tepada)."""
    cust_ids = _user_customer_ids(db, user)
    if not cust_ids:
        return []
    rows = db.query(Order).filter(Order.customer_id.in_(cust_ids)) \
        .order_by(Order.created_at.desc(), Order.id.desc()).limit(limit * 20).all()

    product_ids = {o.product_id for o in rows}
    prow = db.query(Product.id, Product.name, Product.unit).filter(Product.id.in_(product_ids)).all() if product_ids else []
    names = {p.id: p.name for p in prow}
    units = {p.id: p.unit or "dona" for p in prow}
    from app.services.shop_variants import order_size_suffix  # type: ignore
    size_of = order_size_suffix(db, rows)
    company_ids = {o.company_id for o in rows}
    shops = {c.id: c.name for c in db.query(Company.id, Company.name).filter(Company.id.in_(company_ids)).all()} \
        if company_ids else {}
    branch_ids = {o.branch_id for o in rows if o.branch_id}
    branches = {b.id: b for b in db.query(Branch.id, Branch.name, Branch.address).filter(Branch.id.in_(branch_ids)).all()} \
        if branch_ids else {}

    groups: dict = {}
    order_keys: list = []
    for o in rows:
        key = o.order_group_id or f"single-{o.id}"
        g = groups.get(key)
        if g is None:
            if len(order_keys) >= limit:
                continue
            br = branches.get(o.branch_id)
            g = groups[key] = {
                "group_id": key,
                "shop_id": o.company_id,
                "shop_name": shops.get(o.company_id),
                "branch_name": br.name if br else None,
                "branch_address": br.address if br else None,
                "status": _status_value(o.status),
                "created_at": o.created_at.isoformat() if o.created_at else None,
                "delivery_type": o.delivery_type or "pickup",
                "delivery_address": o.delivery_address,
                "delivery_fee": float(o.delivery_fee or 0),
                "payment_type": o.payment_type,
                "cancel_reason": o.cancel_reason,
                "items": [],
                "total": 0.0,
            }
            order_keys.append(key)
        g["items"].append({
            "product_id": o.product_id,
            "name": names.get(o.product_id, "—") + size_of.get(o.id, ""),
            "quantity": qty_json(o.quantity),
            "unit": units.get(o.product_id, "dona"),
            "unit_price": float(o.unit_price or 0),
            "total": float(o.total_amount or 0),
        })
        g["total"] += float(o.total_amount or 0)
    result = []
    for key in order_keys:
        g = groups[key]
        g["total"] = round(g["total"] + g["delivery_fee"], 2)
        result.append(g)
    return result


@router.post("/orders/{group_id}/cancel")
def market_cancel_order(group_id: str, db: Session = Depends(get_db), user: MarketUser = Depends(get_market_user)):
    """Mijoz faqat do'kon hali tasdiqlamagan (pending) buyurtmani bekor qila oladi."""
    cust_ids = _user_customer_ids(db, user)
    q = db.query(Order).filter(Order.customer_id.in_(cust_ids or [-1]))
    if group_id.startswith("single-"):
        try:
            q = q.filter(Order.id == int(group_id.split("-", 1)[1]))
        except ValueError:
            raise HTTPException(status_code=404, detail="Buyurtma topilmadi")
    else:
        q = q.filter(Order.order_group_id == group_id)
    orders = q.all()
    if not orders:
        raise HTTPException(status_code=404, detail="Buyurtma topilmadi")
    if any(o.status != OrderStatus.pending for o in orders):
        raise HTTPException(status_code=400, detail="Do'kon buyurtmani qabul qilgan — bekor qilish uchun do'konga qo'ng'iroq qiling")
    for o in orders:
        o.status = OrderStatus.cancelled
        o.cancel_reason = "Mijoz ilovada bekor qildi"
    db.commit()
    return {"ok": True}


# ─── Ochiq sahifalar: QR havolasi va maxfiylik siyosati ─────────────────────

PLAY_URL = "https://play.google.com/store/apps/details?id=uz.ecode.market"

_PAGE = """<!doctype html><html lang="uz"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>{title}</title>
<style>body{{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f8fafc;color:#0f172a;margin:0;
padding:24px 16px;line-height:1.55}}main{{max-width:560px;margin:0 auto}}.card{{background:#fff;border:1px solid #e2e8f0;
border-radius:16px;padding:20px}}h1{{font-size:22px;margin:0 0 6px}}p{{color:#334155}}.muted{{color:#64748b}}
a.btn{{display:block;text-align:center;background:#2563eb;color:#fff;text-decoration:none;font-weight:700;padding:14px;
border-radius:12px;margin-top:12px}}a.alt{{background:#fff;color:#2563eb;border:1px solid #e2e8f0}}</style></head>
<body><main>{body}</main></body></html>"""


@router.get("/open/{company_id}", response_class=HTMLResponse, include_in_schema=False)
def market_open_page(company_id: int, db: Session = Depends(get_db)):
    """Do'kon QR-kodi shu sahifaga olib keladi: ilova o'rnatilgan bo'lsa do'kon ochiladi, aks holda Play Market."""
    company = _market_companies(db).filter(Company.id == company_id).first()
    if not company:
        body = '<div class="card"><h1>Do\'kon topilmadi</h1><p class="muted">Bu do\'kon hozir E-code Market ilovasida emas.</p></div>'
        return HTMLResponse(_PAGE.format(title="E-code Market", body=body), status_code=404)
    name = html.escape(company.name or "")
    intent = (f"intent://open/shop/{company.id}#Intent;scheme=ecodemarket;package=uz.ecode.market;"
              f"S.browser_fallback_url={quote(PLAY_URL, safe='')};end")
    bot = (f'<a class="btn alt" href="https://t.me/{html.escape(company.tg_bot_username)}">Telegram bot orqali</a>'
           if company.tg_bot_username else "")
    body = (f'<div class="card"><p class="muted">E-code Market</p><h1>{name}</h1>'
            f'<p>Mahsulotlarni ko\'ring va buyurtma bering.</p>'
            f'<a class="btn" href="{intent}">Ilovada ochish</a>'
            f'<a class="btn alt" href="{PLAY_URL}">Ilovani yuklab olish (Google Play)</a>{bot}</div>')
    return HTMLResponse(_PAGE.format(title=f"{name} — E-code Market", body=body))


@router.get("/privacy", response_class=HTMLResponse, include_in_schema=False)
def market_privacy_page():
    body = """<div class="card"><h1>E-code Market — maxfiylik siyosati</h1>
<p class="muted">Kuchga kirgan sana: 2026-yil 14-dekabr</p>
<p><b>Qanday ma'lumot yig'iladi.</b> Telefon raqamingiz (kirish va do'kon bilan bog'lanish uchun), ismingiz,
buyurtmalaringiz tarkibi, yetkazib berish manzili va izohlar, qurilma identifikatori (bildirishnomalar uchun).</p>
<p><b>Nima uchun.</b> Buyurtmani siz tanlagan do'konga yetkazish, holatini ko'rsatish va buyurtma bo'yicha siz bilan
bog'lanish uchun. Ma'lumotlar reklama uchun ishlatilmaydi va sotilmaydi.</p>
<p><b>Kimga beriladi.</b> Faqat buyurtma bergan do'koningizga: ism, telefon, manzil va buyurtma tarkibi. Do'kon sizni
o'z mijozlar bazasida ko'radi; agar shu raqam bilan avval ham xarid qilgan bo'lsangiz, ilova o'sha mijoz kartangizga
bog'lanadi. SMS kod Eskiz.uz xizmati orqali yuboriladi.</p>
<p><b>Saqlash.</b> Ma'lumotlar E-code serverlarida himoyalangan holda saqlanadi.</p>
<p><b>Hisobni o'chirish.</b> Ilovada Profil → «Hisobni o'chirish» tugmasi bilan. Ilova hisobi va qurilmalar darhol
o'chiriladi; do'konlarning o'z hisobi (xaridlar, qarz) qonun talabiga ko'ra do'konda qoladi.</p>
<p><b>Aloqa.</b> Savollar bo'yicha: savdo.e-code.uz saytidagi aloqa ma'lumotlari orqali.</p></div>"""
    return HTMLResponse(_PAGE.format(title="Maxfiylik siyosati — E-code Market", body=body))


# ─── Push (orders._notify_customer_status chaqiradi) ────────────────────────

def push_order_status(db: Session, customer_id: int, text: str, group_id: Optional[str]) -> None:
    """Mijoz ilova foydalanuvchisi bo'lsa — barcha qurilmalariga push. Firebase sozlanmagan bo'lsa jim."""
    customer = db.query(Customer).filter(Customer.id == customer_id).first()
    if not customer or not customer.market_user_id:
        return
    tokens = [t for (t,) in db.query(MarketDevice.fcm_token).filter(
        MarketDevice.market_user_id == customer.market_user_id, MarketDevice.fcm_token.isnot(None),
    ).all() if t]
    if not tokens:
        return
    company = db.query(Company.name).filter(Company.id == customer.company_id).first()
    from app.services.fcm_service import send_multicast_notification  # type: ignore
    res = send_multicast_notification(
        tokens, company[0] if company else "E-code Market", text,
        {"type": "order_status", "group_id": group_id or ""},
    )
    failed = res.get("failed_tokens") or []
    if failed:
        # Yaroqsiz (o'chirilgan ilova) tokenlarni tozalash
        db.query(MarketDevice).filter(MarketDevice.fcm_token.in_(failed)).update(
            {MarketDevice.fcm_token: None}, synchronize_session=False)
        db.commit()

