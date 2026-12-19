"""Onlayn do'kon katalogi va buyurtma yaratish — Telegram Mini App (`/shop`) va E-code Market
ilovasi (`/market`) uchun umumiy mantiq. Ikkala kanal ham shu funksiyalarni chaqiradi, shuning uchun
qoldiq, narx, o'lcham va filial qoidalari bir xil ishlaydi.
"""
import uuid
from decimal import Decimal
from typing import List, Optional

from fastapi import HTTPException  # type: ignore
from sqlalchemy.orm import Session  # type: ignore

from app.models.category import Category  # type: ignore
from app.models.inventory import StockLevel  # type: ignore
from app.models.order import Order, OrderStatus  # type: ignore
from app.models.product import Product, ProductStatus  # type: ignore
from app.models.warehouse import Warehouse  # type: ignore
from app.services.shop_branch import (  # type: ignore
    catalog_branch_id, pick_fulfillment_warehouse, resolve_order_branch, shop_warehouses,
)
from app.services.warehouse_scope import NON_SELLABLE_TYPES  # type: ignore
from app.utils.units import clean_qty, is_fractional_unit, qty_json  # type: ignore


def shop_warehouse_ids(db: Session, company_id: int, branch_id: Optional[int] = None) -> List[int]:
    """Mijozlarga ko'rsatiladigan omborlar (T3.13: mantiq `shop_branch.shop_warehouses` da;
    `branch_id` berilsa faqat shu filial omborlari)."""
    return [w.id for w in shop_warehouses(db, company_id, branch_id)]


def list_shop_products(
    db: Session,
    company,
    customer,
    branch_id: Optional[int] = None,
    q: Optional[str] = None,
    category_id: Optional[int] = None,
) -> List[dict]:
    """Do'kon katalogi: [{id, name, price, available, category, image_url, variants}].

    `customer` None bo'lishi mumkin (ilovada hali buyurtma bermagan foydalanuvchi) — unda filial
    so'ralgan filial yoki korxona standart filiali bo'yicha aniqlanadi."""
    # T3.13: qoldiq tanlangan filial (yoki mijoz/standart filial) omborlaridan; ikkalasi ham yo'q bo'lsa
    # eski xatti-harakat — barcha do'kon omborlari yig'indisi
    wh_ids = shop_warehouse_ids(db, company.id, catalog_branch_id(db, company, customer, branch_id))
    if not wh_ids:
        return []

    # Qoldiq: do'kon omborlari (faol, xom ashyosiz) bo'yicha yig'indi, NULL-ombor qatorlarisiz
    stock_query = db.query(StockLevel).join(
        Warehouse, Warehouse.id == StockLevel.warehouse_id,
    ).filter(
        StockLevel.warehouse_id.in_(wh_ids),
        Warehouse.is_active == True,  # noqa: E712
        Warehouse.type.notin_(NON_SELLABLE_TYPES),
    )
    stock_by_product = {}
    stock_by_variant = {}
    for stock in stock_query.all():
        stock_by_product[stock.product_id] = stock_by_product.get(stock.product_id, 0) + float(stock.quantity or 0)
        if stock.variant_id:
            key = (stock.product_id, stock.variant_id)
            stock_by_variant[key] = stock_by_variant.get(key, 0) + float(stock.quantity or 0)

    products_query = db.query(Product).filter(
        Product.company_id == company.id,
        Product.is_deleted == False,  # noqa: E712
        Product.status == ProductStatus.active,
    )
    if category_id:
        products_query = products_query.filter(Product.category_id == category_id)
    if q:
        products_query = products_query.filter(Product.name.ilike(f"%{q}%"))

    products = products_query.all()
    category_ids = {p.category_id for p in products if p.category_id}
    categories_by_id = {}
    if category_ids:
        for cat in db.query(Category).filter(Category.id.in_(category_ids)).all():
            categories_by_id[cat.id] = cat.name

    allow_out_of_stock = company.shop_allow_out_of_stock_orders is not False
    from app.services.shop_variants import shop_variants
    sizes_by_product = shop_variants(db, products, stock_by_variant)

    result = []
    for prod in products:
        sizes = sizes_by_product.get(prod.id)
        if sizes:
            # Qoldiq faqat o'lchamlar bo'yicha (o'lchamsiz yozilgan qoldiq sotilmaydi)
            if not allow_out_of_stock:
                sizes = [v for v in sizes if v["available"] > 0]
            available = sum(v["available"] for v in sizes)
            price = min((v["price"] for v in sizes), default=float(prod.sale_price or 0))
        else:
            # kg/metr tovarda qoldiq kasr (0,4 kg): butunga kesilsa tovar ko'rinmay qolardi
            available = max(0, round(stock_by_product.get(prod.id, 0), 3))
            price = float(prod.sale_price or 0)
        if available <= 0 and not allow_out_of_stock:
            continue
        result.append({
            "id": prod.id,
            "name": prod.name,
            "price": price,
            "available": available,
            "category": categories_by_id.get(prod.category_id),
            "image_url": getattr(prod, "image_url", None),
            "variants": sizes or None,
            "unit": prod.unit or "dona",
            "fractional": is_fractional_unit(prod.unit),
        })

    return result


def create_shop_order(db: Session, company, customer, data) -> List[Order]:
    """Savatdan buyurtma guruhini yaratadi va saqlaydi (commit). `data` — `shop.OrderIn` shaklidagi obyekt:
    items[{product_id, quantity, variant_id}], payment_type, notes, delivery_type, delivery_address,
    contact_phone, delivery_lat, delivery_lng, branch_id. Xatolar — HTTPException (400/500)."""
    if not data.items:
        raise HTTPException(status_code=400, detail="Savat bo'sh")

    if not shop_warehouse_ids(db, company.id):
        raise HTTPException(status_code=400, detail="Do'konda sotuvga qo'yilgan ombor topilmadi")

    # T3.13: so'ralgan filial -> mijoz filiali -> korxona standart filiali -> yagona/eng kichik id li filial.
    # Boshqa korxona, nofaol yoki do'kon omborsiz filial 400 beradi.
    default_branch_id = resolve_order_branch(db, company, customer, data.branch_id)
    fulfillment_wh = pick_fulfillment_warehouse(db, company.id, default_branch_id)
    if not fulfillment_wh:
        raise HTTPException(status_code=400, detail="Tanlangan filial topilmadi yoki do'kon ombori yo'q")
    # Qoldiq tekshiruvi faqat tanlangan filialning do'kon omborlari bo'yicha
    wh_ids = shop_warehouse_ids(db, company.id, default_branch_id)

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

    created_orders = []
    for item in data.items:
        if not item.quantity or item.quantity <= 0:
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

        # kg/metr/litr tovar kasr miqdorda (0,5 kg), donali tovar faqat butun songa
        qty = clean_qty(item.quantity, product.unit)
        if qty is None:
            raise HTTPException(status_code=400, detail=f"{product.name}: miqdor butun son bo'lishi kerak")

        if not allow_out_of_stock:
            available = stock_by_product.get((product.id, variant.id) if variant else product.id, 0)
            if available < float(qty):
                raise HTTPException(
                    status_code=400,
                    detail=f"{product.name}: yetarli qoldiq yo'q ({qty_json(round(max(0, available), 3))} {product.unit if is_fractional_unit(product.unit) else 'ta'} bor)",
                )

        # Sozlama yoqilgan bo'lsa: qoldiq yetarli bo'lmasa ham qabul qilinadi,
        # do'kon xodimi keyinroq tasdiqlash/rad etish orqali hal qiladi.
        unit_price = Decimal(str(variant.sale_price if variant is not None and variant.sale_price is not None
                                 else (product.sale_price or 0)))
        total_amount = (unit_price * qty).quantize(Decimal("0.01"))

        order = Order(
            order_group_id=order_group_id,
            company_id=company.id,
            customer_id=customer.id,
            branch_id=default_branch_id,
            warehouse_id=fulfillment_wh.id,
            product_id=product.id,
            variant_id=variant.id if variant else None,
            quantity=qty,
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
    return created_orders
