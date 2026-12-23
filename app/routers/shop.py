import hashlib
import hmac
import json
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional, List
from decimal import Decimal
from urllib.parse import parse_qsl

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Header  # type: ignore
from sqlalchemy import func  # type: ignore
from sqlalchemy.orm import Session  # type: ignore
from pydantic import BaseModel  # type: ignore

from app.database import get_db  # type: ignore
from app.models.company import Company  # type: ignore
from app.models.customer import Customer  # type: ignore
from app.models.product import Product, ProductStatus  # type: ignore
from app.models.category import Category  # type: ignore
from app.models.warehouse import Warehouse, WarehouseType  # type: ignore
from app.models.inventory import StockLevel  # type: ignore
from app.models.order import Order, OrderStatus  # type: ignore
from app.models.branch import Branch  # type: ignore
from app.services.shop_branch import (  # type: ignore
    catalog_branch_id, list_pickup_branches, pick_fulfillment_warehouse, resolve_order_branch, shop_warehouses,
)
from app.services.warehouse_scope import NON_SELLABLE_TYPES  # type: ignore
from app.models.sale import Sale, PaymentType  # type: ignore

router = APIRouter(prefix="/shop", tags=["shop"])


def _verify_init_data(init_data: str, bot_token: str) -> Optional[dict]:
    """Telegram WebApp initData'ni HMAC-SHA256 orqali tekshiradi."""
    try:
        parsed = dict(parse_qsl(init_data))
        received_hash = parsed.pop("hash", None)
        if not received_hash:
            return None

        data_check_string = "\n".join(f"{k}={v}" for k, v in sorted(parsed.items()))
        secret_key = hmac.new(b"WebAppData", bot_token.encode(), hashlib.sha256).digest()
        calculated_hash = hmac.new(secret_key, data_check_string.encode(), hashlib.sha256).hexdigest()

        if calculated_hash != received_hash:
            return None

        user_raw = parsed.get("user")
        if not user_raw:
            return None
        return json.loads(user_raw)
    except Exception:
        return None


def _generate_card_number_for_shop(db: Session, company_id: int) -> str:
    """13 xonali unique loyallik karta raqami (`29…`, telegram.py bilan bir xil yagona funksiya)."""
    from app.utils.loyalty_card import generate_card_number
    existing = [
        r[0] for r in db.query(Customer.card_number).filter(
            Customer.company_id == company_id,
            Customer.card_number.isnot(None),
        ).all()
    ]
    return generate_card_number(existing)


def _shop_warehouse_ids(db: Session, company_id: int, branch_id: Optional[int] = None) -> List[int]:
    """Mijozlarga ko'rsatiladigan omborlar (T3.13: mantiq `shop_branch.shop_warehouses` da;
    `branch_id` berilsa faqat shu filial omborlari)."""
    return [w.id for w in shop_warehouses(db, company_id, branch_id)]


def _verify_shop_token(chat_id: str, token: str, bot_token: str) -> bool:
    """Bot yaratgan shaxsiy havola imzosini tekshiradi (initData'ga muqobil)."""
    expected = hmac.new(bot_token.encode(), chat_id.encode(), hashlib.sha256).hexdigest()[:24]
    return hmac.compare_digest(expected, token or "")


def _resolve_shop_context(
    db: Session,
    company_id: int,
    x_init_data: Optional[str],
    u: Optional[str] = None,
    t: Optional[str] = None,
):
    """company va customer'ni initData yoki shaxsiy havola tokeni orqali aniqlaydi."""
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Do'kon topilmadi")
    if not company.tg_bot_token:
        raise HTTPException(status_code=404, detail="Bot ulanmagan")

    chat_id = None

    if x_init_data:
        tg_user = _verify_init_data(x_init_data, company.tg_bot_token)
        if tg_user:
            chat_id = str(tg_user.get("id"))

    if not chat_id and u and t:
        if _verify_shop_token(str(u), t, company.tg_bot_token):
            chat_id = str(u)

    if not chat_id:
        raise HTTPException(status_code=401, detail="Autentifikatsiya xato")

    customer = db.query(Customer).filter(
        Customer.company_id == company.id,
        Customer.tg_chat_id == chat_id,
        Customer.is_active.is_(True),  # T0.26: arxivlangan mijoz do'konga kira olmaydi
    ).first()
    if not customer:
        raise HTTPException(status_code=404, detail="Mijoz topilmadi. /start bosing.")

    return company, customer


class ProductOut(BaseModel):
    id: int
    name: str
    unit: Optional[str] = "dona"
    barcode: Optional[str] = None
    price: float
    original_price: Optional[float] = None
    promo_discount_label: Optional[str] = None
    promo_name: Optional[str] = None
    is_hit: bool = False
    sold_qty_30d: float = 0.0
    is_new: bool = False
    is_promo: bool = False
    available: int
    category: Optional[str] = None
    image_url: Optional[str] = None
    # O'lchamli tovar: [{id, name, price, available, image_url}]; `price` — eng arzon o'lcham, `available` — yig'indi
    variants: Optional[List[dict]] = None
    units: Optional[List[dict]] = None


class CartItemIn(BaseModel):
    product_id: int
    quantity: int
    variant_id: Optional[int] = None   # o'lchamli tovarda majburiy


class SendFileIn(BaseModel):
    filename: str
    content_base64: str


class OrderIn(BaseModel):
    items: List[CartItemIn]
    payment_type: Optional[str] = "cash"
    notes: Optional[str] = None
    # Yetkazib berish: 'pickup' (olib ketish) yoki 'delivery' (yetkazish)
    delivery_type: Optional[str] = "pickup"
    delivery_address: Optional[str] = None
    contact_phone: Optional[str] = None
    delivery_lat: Optional[float] = None
    delivery_lng: Optional[float] = None
    # T3.13: olib ketish filiali (ixtiyoriy; yuborilmasa server zanjiri: mijoz -> standart -> birinchi filial)
    branch_id: Optional[int] = None
    campaign_id: Optional[int] = None


@router.get("/{company_id}/info")
def shop_info(company_id: int, db: Session = Depends(get_db)):
    """Do'kon nomi va ma'lumotlarini ochiq (auth'siz) qaytaradi — UI sarlavhasi uchun."""
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Do'kon topilmadi")
    # T3.13: olib ketish filiallari (faol, do'kon omborli) — Mini App filial tanlovi uchun
    pickup = list_pickup_branches(db, company.id)
    pickup_ids = [b.id for b in pickup]
    if company.shop_default_branch_id in pickup_ids:
        default_branch_id = company.shop_default_branch_id
    else:
        default_branch_id = pickup_ids[0] if pickup_ids else None
    return {
        "id": company.id,
        "name": company.name,
        "delivery_fee": float(getattr(company, "delivery_fee", 0) or 0),
        "branches": [
            {"id": b.id, "name": b.name, "address": b.address, "phone": b.phone} for b in pickup
        ],
        "default_branch_id": default_branch_id,
        # Qoldiqsiz mahsulotlarga buyurtma ruxsati (CRM sozlamasi) —
        # frontend savat cheklovini shu bayroqqa qarab qo'llaydi.
        "allow_out_of_stock": company.shop_allow_out_of_stock_orders is not False,
        "orders_enabled": getattr(company, "tg_orders_enabled", True) is not False,
        "wholesale_mode": bool(getattr(company, "wholesale_mode_enabled", False)),
        # R8.2: restoran korxonasida Mini App restoran menyusini ko'rsatadi
        **_restaurant_info(db, company),
    }


def _restaurant_info(db: Session, company) -> dict:
    from app.services.restaurant import is_restaurant_company, restaurant_settings_of
    from app.services.restaurant_tariff import feature_on
    if not is_restaurant_company(company) or not feature_on(db, company.id, "delivery"):
        return {"restaurant": False}
    st = restaurant_settings_of(company)
    from app.services.restaurant_delivery import online_branches
    return {
        "restaurant": True,
        "delivery_enabled": bool(st.get("delivery_enabled", True)),
        "takeaway_enabled": bool(st.get("takeaway_enabled", True)),
        "restaurant_branches": [{"id": b.id, "name": b.name, "address": b.address, "phone": b.phone}
                                for b in online_branches(db, company.id)],
    }


def _shop_catalog_signals(db: Session, company_id: int, branch_id: Optional[int]):
    from app.services.shop_catalog import shop_catalog_signals
    return shop_catalog_signals(db, company_id, branch_id)


def _apply_promo_price(base_price: float, promos: list) -> tuple[float, Optional[float], Optional[str], Optional[str]]:
    from app.services.shop_catalog import apply_promo_price
    return apply_promo_price(base_price, promos)


@router.get("/{company_id}/products", response_model=List[ProductOut])
def shop_products(
    company_id: int,
    q: Optional[str] = None,
    category_id: Optional[int] = None,
    branch_id: Optional[int] = None,
    camp: Optional[int] = None,
    u: Optional[str] = None,
    t: Optional[str] = None,
    db: Session = Depends(get_db),
    x_init_data: Optional[str] = Header(None, alias="X-Init-Data"),
):
    from app.services.shop_catalog import build_customer_catalog
    company, customer = _resolve_shop_context(db, company_id, x_init_data, u, t)
    if camp and not q and not category_id:
        try:
            from app.models.tg_marketing import TgCampaign
            camp_row = db.query(TgCampaign).filter(
                TgCampaign.id == int(camp),
                TgCampaign.company_id == company.id,
            ).first()
            if camp_row:
                camp_row.clicks_count = int(getattr(camp_row, "clicks_count", 0) or 0) + 1
                db.commit()
        except Exception:
            db.rollback()
    rows = build_customer_catalog(
        db, company, customer, branch_id=branch_id, category_id=category_id, q=q
    )
    return [ProductOut(**r) for r in rows]


@router.get("/{company_id}/categories")
def shop_categories(
    company_id: int,
    u: Optional[str] = None,
    t: Optional[str] = None,
    db: Session = Depends(get_db),
    x_init_data: Optional[str] = Header(None, alias="X-Init-Data"),
):
    company, customer = _resolve_shop_context(db, company_id, x_init_data, u, t)
    cats = db.query(Category).filter(Category.company_id == company.id).all()
    return [{"id": c.id, "name": c.name} for c in cats]


@router.get("/{company_id}/my-orders")
def shop_my_orders(
    company_id: int,
    u: Optional[str] = None,
    t: Optional[str] = None,
    db: Session = Depends(get_db),
    x_init_data: Optional[str] = Header(None, alias="X-Init-Data"),
):
    company, customer = _resolve_shop_context(db, company_id, x_init_data, u, t)

    orders = db.query(Order).filter(
        Order.customer_id == customer.id,
    ).order_by(Order.created_at.desc()).limit(50).all()

    product_ids = {o.product_id for o in orders}
    product_names = {}
    if product_ids:
        for p in db.query(Product.id, Product.name).filter(Product.id.in_(product_ids)).all():
            product_names[p.id] = p.name
    from app.services.shop_variants import order_size_suffix
    size_of = order_size_suffix(db, orders)

    # T3.13: olib ketish filiali nomi/manzili (bitta so'rov)
    branch_ids = {o.branch_id for o in orders if o.branch_id}
    branches_by_id = {}
    if branch_ids:
        for b in db.query(Branch.id, Branch.name, Branch.address).filter(
            Branch.id.in_(branch_ids), Branch.company_id == company.id,
        ).all():
            branches_by_id[b.id] = b

    result = []
    for order in orders:
        order_branch = branches_by_id.get(order.branch_id)
        is_pickup = (getattr(order, "delivery_type", None) or "pickup") == "pickup"
        result.append({
            "id": order.id,
            "order_group_id": order.order_group_id,
            "product_id": order.product_id,
            "variant_id": getattr(order, "variant_id", None),
            "branch_name": order_branch.name if order_branch else None,
            "pickup_address": order_branch.address if (order_branch and is_pickup) else None,
            "product_name": product_names.get(order.product_id, "—") + size_of.get(order.id, ""),
            "quantity": order.quantity,
            "unit_price": float(order.unit_price),
            "total_amount": float(order.total_amount),
            "status": order.status.value if hasattr(order.status, "value") else str(order.status),
            "created_at": order.created_at.isoformat() if order.created_at else None,
            "confirmed_at": order.confirmed_at.isoformat() if order.confirmed_at else None,
            "delivery_type": getattr(order, "delivery_type", None) or "pickup",
            "delivery_address": getattr(order, "delivery_address", None),
            "delivery_fee": float(getattr(order, "delivery_fee", 0) or 0),
            "delivered_at": order.delivered_at.isoformat() if getattr(order, "delivered_at", None) else None,
        })

    return result


@router.post("/{company_id}/send-file")
def shop_send_file(
    company_id: int,
    data: SendFileIn,
    u: Optional[str] = None,
    t: Optional[str] = None,
    db: Session = Depends(get_db),
    x_init_data: Optional[str] = Header(None, alias="X-Init-Data"),
):
    """Mini App'da yaratilgan faylni (masalan Excel) mijozning bot chatiga
    hujjat sifatida yuboradi. Telegram webview (ayniqsa iOS) blob orqali
    yuklab olishni qo'llamaydi — shu sababli fayl bot chatiga jo'natiladi."""
    import base64
    import re as _re

    company, customer = _resolve_shop_context(db, company_id, x_init_data, u, t)
    if not customer.tg_chat_id:
        raise HTTPException(status_code=400, detail="Telegram chat topilmadi")

    # Fayl nomini xavfsizlash va hajmni cheklash (maks 2 MB)
    safe_name = _re.sub(r"[^A-Za-z0-9_.\-]", "_", data.filename or "fayl.xlsx")[:80] or "fayl.xlsx"
    try:
        content = base64.b64decode(data.content_base64 or "", validate=True)
    except Exception:
        raise HTTPException(status_code=400, detail="Fayl mazmuni noto'g'ri (base64)")
    if not content:
        raise HTTPException(status_code=400, detail="Fayl bo'sh")
    if len(content) > 2 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Fayl juda katta (maks 2 MB)")

    import httpx
    try:
        with httpx.Client(timeout=20) as client:
            r = client.post(
                f"https://api.telegram.org/bot{company.tg_bot_token}/sendDocument",
                data={"chat_id": customer.tg_chat_id, "caption": "📄 So'ralgan fayl"},
                files={"document": (safe_name, content,
                                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
            )
            resp = r.json()
            if not resp.get("ok"):
                raise HTTPException(status_code=502, detail="Telegram faylni qabul qilmadi")
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=502, detail="Faylni yuborishda xatolik")

    return {"ok": True, "message": "Fayl bot chatiga yuborildi"}


@router.get("/{company_id}/me")
def shop_me(
    company_id: int,
    u: Optional[str] = None,
    t: Optional[str] = None,
    db: Session = Depends(get_db),
    x_init_data: Optional[str] = Header(None, alias="X-Init-Data"),
):
    company, customer = _resolve_shop_context(db, company_id, x_init_data, u, t)

    if not customer.card_number:
        customer.card_number = _generate_card_number_for_shop(db, company.id)
        db.commit()
        db.refresh(customer)

    today = datetime.now(timezone.utc).date()
    debt_sales = (
        db.query(Sale)
        .filter(
            Sale.customer_id == customer.id,
            Sale.payment_type == PaymentType.debt,
            Sale.status == "completed",
            Sale.debt_due_date.isnot(None),
        )
        .order_by(Sale.debt_due_date)
        .limit(10)
        .all()
    )
    debt_schedule = []
    for s in debt_sales:
        delta = (s.debt_due_date - today).days
        debt_schedule.append({
            "due_date": s.debt_due_date.isoformat(),
            "days_left": delta,
            "amount": float(s.total_amount or 0),
        })

    return {
        "id": customer.id,
        "name": customer.name,
        "phone": customer.phone,
        "card_number": customer.card_number,
        "branch_id": customer.branch_id,  # T3.13: Mini App filial tanlovini oldindan belgilash uchun
        "loyalty_points": float(customer.loyalty_points or 0),
        "tier": customer.tier,
        "debt_balance": float(customer.debt_balance or 0),
        "debt_limit": float(customer.debt_limit or 0),
        "bonus_balance": float(customer.bonus_balance or 0),
        "discount_percent": float(customer.discount_percent or 0),
        "cashback_percent": float(customer.cashback_percent or 0),
        "debt_schedule": debt_schedule,
    }


@router.get("/{company_id}/debts")
def shop_debts(
    company_id: int,
    u: Optional[str] = None,
    t: Optional[str] = None,
    db: Session = Depends(get_db),
    x_init_data: Optional[str] = Header(None, alias="X-Init-Data"),
):
    """Mini App "Qarzlarim": bot dagi "💰 Qarzlarim" bilan bir xil hisob (app/services/customer_debts.py)."""
    from app.services.customer_debts import debt_summary
    _company, customer = _resolve_shop_context(db, company_id, x_init_data, u, t)
    sm = debt_summary(db, customer, limit=50)
    today = datetime.now(timezone.utc).date()
    return {
        "has_debt": sm["has_debt"],
        "total": sm["total"],
        "by_currency": sm["by_currency"],
        "debt_limit": sm["debt_limit"],
        "unlinked": sm["unlinked"],
        "sales": [
            {
                "id": s.id,
                "number": s.number,
                "created_at": s.created_at.isoformat() if s.created_at else None,
                "amount": round(rest, 2),
                "currency": code,
                "due_date": s.debt_due_date.isoformat() if s.debt_due_date else None,
                "days_left": (s.debt_due_date - today).days if s.debt_due_date else None,
            }
            for s, rest, code in sm["sales"]
        ],
    }


@router.get("/{company_id}/purchases")
def shop_purchases(
    company_id: int,
    u: Optional[str] = None,
    t: Optional[str] = None,
    db: Session = Depends(get_db),
    x_init_data: Optional[str] = Header(None, alias="X-Init-Data"),
):
    company, customer = _resolve_shop_context(db, company_id, x_init_data, u, t)

    sales = (
        db.query(Sale)
        .filter(Sale.customer_id == customer.id)
        .order_by(Sale.created_at.desc())
        .limit(30)
        .all()
    )
    result = []
    for s in sales:
        result.append({
            "id": s.id,
            "total_amount": float(s.total_amount or 0),
            "payment_type": s.payment_type.value if hasattr(s.payment_type, "value") else str(s.payment_type),
            "status": s.status.value if hasattr(s.status, "value") else str(s.status),
            "created_at": s.created_at.isoformat() if s.created_at else None,
            "debt_due_date": s.debt_due_date.isoformat() if getattr(s, "debt_due_date", None) else None,
        })
    return result


@router.post("/{company_id}/order")
def shop_create_order(
    company_id: int,
    data: OrderIn,
    bg: BackgroundTasks,
    u: Optional[str] = None,
    t: Optional[str] = None,
    db: Session = Depends(get_db),
    x_init_data: Optional[str] = Header(None, alias="X-Init-Data"),
):
    company, customer = _resolve_shop_context(db, company_id, x_init_data, u, t)

    if getattr(company, "tg_orders_enabled", True) is False:
        raise HTTPException(status_code=403, detail="Buyurtma qabul qilish vaqtincha to'xtatilgan")

    if not data.items:
        raise HTTPException(status_code=400, detail="Savat bo'sh")

    if not _shop_warehouse_ids(db, company.id):
        raise HTTPException(status_code=400, detail="Do'konda sotuvga qo'yilgan ombor topilmadi")

    # T3.13: so'ralgan filial -> mijoz filiali -> korxona standart filiali -> yagona/eng kichik id li filial.
    # Boshqa korxona, nofaol yoki do'kon omborsiz filial 400 beradi.
    default_branch_id = resolve_order_branch(db, company, customer, data.branch_id)
    fulfillment_wh = pick_fulfillment_warehouse(db, company.id, default_branch_id)
    if not fulfillment_wh:
        raise HTTPException(status_code=400, detail="Tanlangan filial topilmadi yoki do'kon ombori yo'q")
    # Qoldiq tekshiruvi faqat tanlangan filialning do'kon omborlari bo'yicha
    wh_ids = _shop_warehouse_ids(db, company.id, default_branch_id)

    valid_campaign_id = None
    if getattr(data, "campaign_id", None):
        from app.models.tg_marketing import TgCampaign
        c_row = db.query(TgCampaign).filter(
            TgCampaign.id == int(data.campaign_id),
            TgCampaign.company_id == company.id,
        ).first()
        if c_row:
            valid_campaign_id = c_row.id

    # Bitta checkout'dagi barcha mahsulotlarni bitta buyurtma sifatida
    # guruhlash uchun — CRM'da alohida qatorlarga bo'linib ketmasin.
    order_group_id = str(uuid.uuid4())

    # ── Yetkazib berish ma'lumotlari ─────────────────────────────────────
    delivery_type = (data.delivery_type or "pickup").strip().lower()
    if delivery_type not in ("pickup", "delivery"):
        delivery_type = "pickup"
    delivery_address = (data.delivery_address or "").strip() or None
    contact_phone = (data.contact_phone or "").strip() or (customer.phone or None)
    if delivery_type == "delivery" and not delivery_address:
        raise HTTPException(status_code=400, detail="Yetkazib berish uchun manzil kiritilishi shart")
    delivery_fee = Decimal(str(getattr(company, "delivery_fee", 0) or 0)) if delivery_type == "delivery" else Decimal("0")

    # CRM > Sozlamalar > Telegram bot orqali boshqariladi: agar False bo'lsa,
    # qoldig'i yetarli bo'lmagan mahsulotlarga buyurtma berish rad etiladi.
    allow_out_of_stock = company.shop_allow_out_of_stock_orders is not False
    stock_by_product = {}
    if not allow_out_of_stock:
        for stock in db.query(StockLevel).filter(StockLevel.warehouse_id.in_(wh_ids)).all():
            # o'lchamli tovar: (tovar, o'lcham) bo'yicha; oddiy tovar: tovar bo'yicha
            for key in ((stock.product_id, stock.variant_id), stock.product_id):
                stock_by_product[key] = stock_by_product.get(key, 0) + float(stock.quantity or 0)
    from app.models.product_variant import ProductVariant
    _, _, _, global_promos, prod_promos = _shop_catalog_signals(db, company.id, default_branch_id)
    is_wholesale = (
        getattr(customer, "price_type", "sale") == "wholesale"
        or getattr(customer, "customer_type", "retail") == "distributor"
        or bool(getattr(company, "wholesale_mode_enabled", False))
    )

    created_orders = []
    for item in data.items:
        if item.quantity <= 0:
            continue
        product = db.query(Product).filter(
            Product.id == item.product_id,
            Product.company_id == company.id,
        ).first()
        if not product:
            continue

        # O'lchamli tovar faqat o'lcham bilan; o'lcham narxi (bo'lmasa tovar narxi)
        variant = None
        has_sizes = db.query(ProductVariant.id).filter(ProductVariant.product_id == product.id).first() is not None
        if has_sizes:
            variant = db.query(ProductVariant).filter(
                ProductVariant.id == item.variant_id, ProductVariant.product_id == product.id,
            ).first() if item.variant_id else None
            if not variant:
                raise HTTPException(status_code=400, detail=f"{product.name}: o'lchamni tanlang")

        if not allow_out_of_stock:
            available = stock_by_product.get((product.id, variant.id) if variant else product.id, 0)
            if available < item.quantity:
                raise HTTPException(
                    status_code=400,
                    detail=f"{product.name}: yetarli qoldiq yo'q ({int(max(0, available))} ta bor)",
                )

        # Sozlama yoqilgan bo'lsa: qoldiq yetarli bo'lmasa ham qabul qilinadi,
        # do'kon xodimi keyinroq tasdiqlash/rad etish orqali hal qiladi.
        if variant is not None and variant.sale_price is not None:
            raw_price = float(variant.sale_price)
        elif is_wholesale and getattr(product, "wholesale_price", None) not in (None, 0):
            raw_price = float(product.wholesale_price or 0)
        else:
            raw_price = float(product.sale_price or 0)
        final_p, _, _, _ = _apply_promo_price(raw_price, list(prod_promos.get(product.id, [])) + list(global_promos))
        unit_price = Decimal(str(final_p))
        total_amount = unit_price * item.quantity

        order = Order(
            order_group_id=order_group_id,
            company_id=company.id,
            customer_id=customer.id,
            branch_id=default_branch_id,
            warehouse_id=fulfillment_wh.id,
            product_id=product.id,
            variant_id=variant.id if variant else None,
            quantity=item.quantity,
            unit_price=unit_price,
            total_amount=total_amount,
            status=OrderStatus.pending,
            payment_type=data.payment_type,
            notes=data.notes,
            delivery_type=delivery_type,
            delivery_address=delivery_address,
            delivery_lat=data.delivery_lat,
            delivery_lng=data.delivery_lng,
            contact_phone=contact_phone,
            delivery_fee=delivery_fee,
            campaign_id=valid_campaign_id,
        )
        db.add(order)
        created_orders.append(order)

    if not created_orders:
        raise HTTPException(status_code=400, detail="Savatdagi mahsulotlar topilmadi")

    # T3.13: mijozda filial bo'sh bo'lsa tanlangan filial unga yoziladi (keyingi buyurtmalar/katalog shu filialdan)
    if not customer.branch_id:
        customer.branch_id = default_branch_id

    try:
        db.commit()
    except Exception as ex:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Buyurtmani saqlashda xatolik: {ex}")

    for order in created_orders:
        db.refresh(order)

    from app.admin_tg_bot.notifications import notify_shop_order_group
    bg.add_task(notify_shop_order_group, order_group_id, "Yangi Mini App buyurtma")

    return {
        "message": "Buyurtma qabul qilindi",
        "orders_count": len(created_orders),
        "order_ids": [o.id for o in created_orders],
    }


# ── R8.2: restoran (Telegram Mini App) ───────────────────────────

class RestCartItemIn(BaseModel):
    product_id: int
    quantity: int
    modifiers: Optional[List[int]] = None
    comment: Optional[str] = None


class RestOrderIn(BaseModel):
    order_type: str = "delivery"          # delivery | takeaway
    branch_id: Optional[int] = None
    items: List[RestCartItemIn]
    address: Optional[str] = None
    lat: Optional[float] = None
    lng: Optional[float] = None
    phone: Optional[str] = None
    pay_method: Optional[str] = "cash"
    comment: Optional[str] = None


class RestQuoteIn(BaseModel):
    order_type: str = "delivery"
    branch_id: Optional[int] = None
    lat: Optional[float] = None
    lng: Optional[float] = None
    subtotal: float = 0


def _rest_ctx(db: Session, company_id: int, x_init_data, u, t):
    company, customer = _resolve_shop_context(db, company_id, x_init_data, u, t)
    if not _restaurant_info(db, company).get("restaurant"):
        raise HTTPException(status_code=404, detail="Restoran buyurtmasi yoqilmagan")
    from app.services.restaurant import restaurant_settings_of
    return company, customer, restaurant_settings_of(company)


@router.get("/{company_id}/restaurant/menu")
def shop_restaurant_menu(
    company_id: int,
    branch_id: Optional[int] = None,
    u: Optional[str] = None,
    t: Optional[str] = None,
    db: Session = Depends(get_db),
    x_init_data: Optional[str] = Header(None, alias="X-Init-Data"),
):
    from app.services import restaurant_delivery as dlv
    company, customer, settings = _rest_ctx(db, company_id, x_init_data, u, t)
    bid = dlv.resolve_branch(db, company, customer, branch_id)
    return dlv.public_menu(db, company, bid, settings)


@router.post("/{company_id}/restaurant/quote")
def shop_restaurant_quote(
    company_id: int,
    data: RestQuoteIn,
    u: Optional[str] = None,
    t: Optional[str] = None,
    db: Session = Depends(get_db),
    x_init_data: Optional[str] = Header(None, alias="X-Init-Data"),
):
    from app.services import restaurant_delivery as dlv
    company, customer, settings = _rest_ctx(db, company_id, x_init_data, u, t)
    bid = dlv.resolve_branch(db, company, customer, data.branch_id)
    return dlv.quote(db, company, settings, bid, data.order_type, data.lat, data.lng, data.subtotal)


@router.post("/{company_id}/restaurant/order", status_code=201)
def shop_restaurant_order(
    company_id: int,
    data: RestOrderIn,
    bg: BackgroundTasks,
    u: Optional[str] = None,
    t: Optional[str] = None,
    db: Session = Depends(get_db),
    x_init_data: Optional[str] = Header(None, alias="X-Init-Data"),
):
    from app.services import restaurant_delivery as dlv
    company, customer, settings = _rest_ctx(db, company_id, x_init_data, u, t)
    o = dlv.create_online_order(db, company, customer, settings, data.model_dump())
    db.commit()
    db.refresh(o)
    bg.add_task(dlv.notify_customer, db, o.id, "new" if o.delivery_status == "new" else "accepted")
    from app.admin_tg_bot.notifications import notify_online_order
    bg.add_task(notify_online_order, o.id)                  # admin botga: yangi onlayn buyurtma
    return dlv.customer_order_out(o)


@router.get("/{company_id}/restaurant/orders")
def shop_restaurant_orders(
    company_id: int,
    u: Optional[str] = None,
    t: Optional[str] = None,
    db: Session = Depends(get_db),
    x_init_data: Optional[str] = Header(None, alias="X-Init-Data"),
):
    from app.services import restaurant_delivery as dlv
    company, customer, _ = _rest_ctx(db, company_id, x_init_data, u, t)
    return [dlv.customer_order_out(o) for o in dlv.customer_orders(db, company.id, customer.id)]
