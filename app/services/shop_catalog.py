"""Onlayn do'kon katalogi, narx, aksiya, buyurtma yaratish va prays-list PDF — Telegram Mini App (`/shop`),
bot prays-listi va E-code Market ilovasi (`/market`) uchun umumiy mantiq. Hamma kanal shu funksiyalarni
chaqiradi, shuning uchun qoldiq, narx (mijoz narxi, ulgurji, aksiya), o'lcham va filial qoidalari bir xil ishlaydi.
"""
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, Dict, List, Optional, Tuple

from fastapi import HTTPException  # type: ignore
from fpdf import FPDF
from sqlalchemy import func  # type: ignore
from sqlalchemy.orm import Session  # type: ignore

from app.models.category import Category
from app.models.customer_prices import CustomerPrice
from app.models.inventory import StockLevel
from app.models.order import Order, OrderStatus
from app.models.product import Product, ProductStatus
from app.models.product_units import ProductUnit
from app.models.promotion import Promotion
from app.models.purchase_order import POItem, POStatus, PurchaseOrder
from app.models.sale import Sale, SaleItem
from app.models.warehouse import Warehouse
from app.services.shop_branch import catalog_branch_id, pick_fulfillment_warehouse, resolve_order_branch, shop_warehouses
from app.services.shop_variants import shop_variants
from app.services.warehouse_scope import NON_SELLABLE_TYPES
from app.utils.report_utils import local_today
from app.utils.sale_pdf import _FONT_BOLD_CANDIDATES, _FONT_REGULAR_CANDIDATES, _first_existing
from app.utils.units import clean_qty, is_fractional_unit, qty_json


def _money_str(v: Any) -> str:
    return f"{float(v or 0):,.0f}".replace(",", " ")


def shop_catalog_signals(db: Session, company_id: int, branch_id: Optional[int]) -> Tuple[dict, set, set, list, dict]:
    """Xadavoy (30 kunlik top), yangi kelgan (14 kun) va faol aksiya ma'lumotlarini batch so'rovda oladi."""
    now = datetime.now(timezone.utc)
    since_30 = now - timedelta(days=30)
    since_14 = now - timedelta(days=14)

    sold_rows = (
        db.query(SaleItem.product_id, func.coalesce(func.sum(SaleItem.quantity), 0))
        .join(Sale, Sale.id == SaleItem.sale_id)
        .filter(Sale.company_id == company_id, Sale.created_at >= since_30)
        .group_by(SaleItem.product_id)
        .order_by(func.sum(SaleItem.quantity).desc())
        .all()
    )
    sold_map = {pid: float(qty or 0) for pid, qty in sold_rows if float(qty or 0) > 0}
    hit_ids = set(list(sold_map.keys())[:12])

    po_prod_rows = (
        db.query(POItem.product_id)
        .join(PurchaseOrder, PurchaseOrder.id == POItem.po_id)
        .filter(
            PurchaseOrder.company_id == company_id,
            PurchaseOrder.status != POStatus.cancelled,
            PurchaseOrder.created_at >= since_14,
        )
        .distinct()
        .all()
    )
    recent_po_ids = {pid for (pid,) in po_prod_rows}

    promos = (
        db.query(Promotion)
        .filter(Promotion.company_id == company_id, Promotion.is_active == True)  # noqa: E712
        .all()
    )
    global_promos = []
    prod_promos: Dict[int, list] = {}
    for pr in promos:
        sd = pr.start_date
        ed = pr.end_date
        if sd and sd.tzinfo is None:
            sd = sd.replace(tzinfo=timezone.utc)
        if ed and ed.tzinfo is None:
            ed = ed.replace(tzinfo=timezone.utc)
        if sd and now < sd:
            continue
        if ed and now > ed:
            continue
        br_ids = getattr(pr, "branch_ids", None)
        if br_ids and branch_id is not None and branch_id not in br_ids:
            continue
        if (pr.applies_to or "all") == "all":
            global_promos.append(pr)
        else:
            for pp in (pr.products or []):
                prod_promos.setdefault(pp.product_id, []).append(pr)

    return sold_map, hit_ids, recent_po_ids, global_promos, prod_promos


def apply_promo_price(base_price: float, promos: list) -> Tuple[float, Optional[float], Optional[str], Optional[str]]:
    """Eng katta chegirmali aksiyani tanlaydi: (yakuniy_narx, eski_narx, yorliq, aksiya_nomi)."""
    if base_price <= 0 or not promos:
        return base_price, None, None, None
    best_price = base_price
    best_label = None
    best_name = None
    for pr in promos:
        val = float(pr.discount_value or 0)
        if val <= 0:
            continue
        if pr.discount_type == "percent":
            candidate = max(0.0, round(base_price * (1.0 - min(val, 100.0) / 100.0), 2))
            lbl = f"-{int(val) if val == int(val) else val}%"
        else:
            candidate = max(0.0, round(base_price - val, 2))
            lbl = f"-{int(val):,}".replace(",", " ") + " so'm"
        if candidate < best_price:
            best_price = candidate
            best_label = lbl
            best_name = pr.name
    if best_price < base_price:
        return best_price, base_price, best_label, best_name
    return base_price, None, None, None


def build_customer_catalog(
    db: Session,
    company,
    customer,
    branch_id: Optional[int] = None,
    category_id: Optional[int] = None,
    q: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Mijoz uchun aktual qoldiq, ulgurji/shaxsiy narx, aksiya, o'lcham va birliklarni yig'adi."""
    eff_branch = catalog_branch_id(db, company, customer, branch_id)
    wh_ids = [w.id for w in shop_warehouses(db, company.id, eff_branch)]
    if not wh_ids:
        return []

    stock_query = db.query(StockLevel).join(
        Warehouse, Warehouse.id == StockLevel.warehouse_id,
    ).filter(
        StockLevel.warehouse_id.in_(wh_ids),
        Warehouse.is_active == True,  # noqa: E712
        Warehouse.type.notin_(NON_SELLABLE_TYPES),
    )
    stock_by_product: Dict[int, float] = {}
    stock_by_variant: Dict[tuple, float] = {}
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

    products = products_query.order_by(Product.name.asc()).all()
    if not products:
        return []

    category_ids = {p.category_id for p in products if p.category_id}
    categories_by_id = (
        {c.id: c.name for c in db.query(Category).filter(Category.id.in_(category_ids)).all()}
        if category_ids else {}
    )

    prod_ids = [p.id for p in products]
    # Mijozning shaxsiy narxlari
    cust_prices = (
        {
            cp.product_id: float(cp.price)
            for cp in db.query(CustomerPrice).filter(
                CustomerPrice.company_id == company.id,
                CustomerPrice.customer_id == customer.id,
                CustomerPrice.product_id.in_(prod_ids),
            ).all()
            if cp.price is not None
        }
        if customer else {}
    )

    # Sotuv birliklari (quti / blok / dona)
    units_by_product: Dict[int, list] = {}
    for pu in (
        db.query(ProductUnit)
        .filter(ProductUnit.company_id == company.id, ProductUnit.product_id.in_(prod_ids))
        .order_by(ProductUnit.sort_order, ProductUnit.id)
        .all()
    ):
        units_by_product.setdefault(pu.product_id, []).append(pu)

    allow_out_of_stock = company.shop_allow_out_of_stock_orders is not False
    sizes_by_product = shop_variants(db, products, stock_by_variant)
    sold_map, hit_ids, recent_po_ids, global_promos, prod_promos = shop_catalog_signals(db, company.id, eff_branch)
    since_14 = datetime.now(timezone.utc) - timedelta(days=14)
    is_wholesale = (
        getattr(customer, "price_type", "sale") == "wholesale"
        or getattr(customer, "customer_type", "retail") == "distributor"
        or bool(getattr(company, "wholesale_mode_enabled", False))
    )

    result = []
    for prod in products:
        sizes = sizes_by_product.get(prod.id)
        if sizes:
            if not allow_out_of_stock:
                sizes = [v for v in sizes if v["available"] > 0]
            available = sum(v["available"] for v in sizes)
            base_price = min((v["price"] for v in sizes), default=float(prod.sale_price or 0))
        else:
            # kg/metr tovarda qoldiq kasr (0,4 kg): butunga kesilsa tovar ko'rinmay qolardi
            available = max(0, round(stock_by_product.get(prod.id, 0), 3))
            if prod.id in cust_prices:
                base_price = cust_prices[prod.id]
            elif is_wholesale and getattr(prod, "wholesale_price", None) not in (None, 0):
                base_price = float(prod.wholesale_price or 0)
            else:
                base_price = float(prod.sale_price or 0)
        if available <= 0 and not allow_out_of_stock:
            continue

        applicable = list(prod_promos.get(prod.id, [])) + list(global_promos)
        final_price, orig_price, promo_label, promo_name = apply_promo_price(base_price, applicable)
        p_created = getattr(prod, "created_at", None)
        if p_created and p_created.tzinfo is None:
            p_created = p_created.replace(tzinfo=timezone.utc)
        is_new = (prod.id in recent_po_ids) or bool(p_created and p_created >= since_14)
        sold_qty = sold_map.get(prod.id, 0.0)

        unit_list = None
        if prod.id in units_by_product:
            unit_list = []
            for pu in units_by_product[prod.id]:
                ratio = float(pu.ratio or 1)
                up = float(pu.sale_price) if pu.sale_price not in (None, 0) else round(final_price * ratio, 2)
                unit_list.append({
                    "id": pu.id,
                    "name": pu.name,
                    "ratio": int(ratio) if ratio == int(ratio) else ratio,
                    "price": up,
                })

        result.append({
            "id": prod.id,
            "name": prod.name,
            "unit": prod.unit or "dona",
            "barcode": prod.barcode,
            "price": final_price,
            "original_price": orig_price,
            "promo_discount_label": promo_label,
            "promo_name": promo_name,
            "is_hit": prod.id in hit_ids,
            "sold_qty_30d": sold_qty,
            "is_new": is_new,
            "is_promo": orig_price is not None,
            "available": available,
            "category": categories_by_id.get(prod.category_id),
            "image_url": getattr(prod, "image_url", None),
            "variants": sizes or None,
            "units": unit_list,
            "fractional": is_fractional_unit(prod.unit),
        })

    return result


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
    """Do'kon katalogi (`build_customer_catalog`). `customer` None bo'lishi mumkin (ilovada hali buyurtma
    bermagan foydalanuvchi) — unda filial so'ralgan filial yoki korxona standart filiali bo'yicha aniqlanadi."""
    return build_customer_catalog(db, company, customer, branch_id=branch_id, category_id=category_id, q=q)


def _order_unit_price(db: Session, company, customer, product, variant, promos: list) -> Decimal:
    """Buyurtma narxi katalogdagi bilan bir xil: o'lcham narxi; aks holda mijoz shaxsiy narxi > ulgurji
    (ulgurji mijoz yoki ulgurji rejim) > chakana; so'ng eng katta chegirmali faol aksiya."""
    if variant is not None and variant.sale_price is not None:
        base = float(variant.sale_price)
    else:
        cp = db.query(CustomerPrice.price).filter(
            CustomerPrice.company_id == company.id, CustomerPrice.customer_id == customer.id,
            CustomerPrice.product_id == product.id,
        ).scalar() if customer is not None else None
        is_wholesale = (
            getattr(customer, "price_type", "sale") == "wholesale"
            or getattr(customer, "customer_type", "retail") == "distributor"
            or bool(getattr(company, "wholesale_mode_enabled", False))
        )
        if cp is not None:
            base = float(cp)
        elif is_wholesale and getattr(product, "wholesale_price", None) not in (None, 0):
            base = float(product.wholesale_price or 0)
        else:
            base = float(product.sale_price or 0)
    final, _, _, _ = apply_promo_price(base, promos)
    return Decimal(str(final))


def create_shop_order(db: Session, company, customer, data, campaign_id: Optional[int] = None) -> List[Order]:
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
    _, _, _, global_promos, prod_promos = shop_catalog_signals(db, company.id, default_branch_id)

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
        unit_price = _order_unit_price(db, company, customer, product, variant,
                                       list(prod_promos.get(product.id, [])) + list(global_promos))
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
            campaign_id=campaign_id,   # Telegram reklama kampaniyasi (ROI)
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


def build_price_list_pdf(db: Session, company, customer) -> bytes:
    """Mijoz uchun shaxsiy aktual narxlar va qoldiqlar PDF Prays-listini tuzadi."""
    items = build_customer_catalog(db, company, customer)
    today_s = local_today().strftime("%d.%m.%Y")

    pdf = FPDF()
    pdf.set_auto_page_break(auto=True, margin=14)
    pdf.add_page()

    reg = _first_existing(_FONT_REGULAR_CANDIDATES)
    bold = _first_existing(_FONT_BOLD_CANDIDATES)
    fam = "DejaVu" if reg else "Helvetica"
    if reg:
        pdf.add_font("DejaVu", "", reg)
        pdf.add_font("DejaVu", "B", bold or reg)

    def _safe(txt: Any) -> str:
        s = str(txt or "")
        return s if reg else s.encode("latin-1", "replace").decode("latin-1")

    pdf.set_font(fam, "B", 15)
    pdf.cell(0, 8, _safe(f"{company.name} — PRAYS-LIST"), new_x="LMARGIN", new_y="NEXT")

    pdf.set_font(fam, "", 9.5)
    tier_label = (
        "Ulgurji narxlar"
        if getattr(customer, "price_type", "sale") == "wholesale" or getattr(company, "wholesale_mode_enabled", False)
        else "Standart narxlar"
    )
    pdf.set_text_color(90, 98, 110)
    cust_name = getattr(customer, "name", "Mijoz")
    pdf.cell(0, 6, _safe(f"Mijoz: {cust_name}   |   Tarif: {tier_label}   |   Sana: {today_s}"), new_x="LMARGIN", new_y="NEXT")
    pdf.ln(3)

    # Jadval sarlavhasi
    widths = [10, 78, 36, 26, 40]
    headers = ["#", "Mahsulot nomi", "Kategoriya", "Qoldiq", "Narxi (so'm)"]
    pdf.set_fill_color(241, 245, 249)
    pdf.set_text_color(30, 41, 59)
    pdf.set_font(fam, "B", 8.5)
    for w, h in zip(widths, headers):
        pdf.cell(w, 7, _safe(h), border=1, fill=True, align="R" if h in ("Qoldiq", "Narxi (so'm)") else "L")
    pdf.ln()

    pdf.set_font(fam, "", 8.5)
    for idx, it in enumerate(items[:400], 1):
        name = it["name"]
        if it.get("promo_discount_label"):
            name = f"{name} ({it['promo_discount_label']})"
        if len(name) > 44:
            name = name[:42] + "..."
        cat = (it.get("category") or "—")[:18]
        avail = f"{int(it['available'])} {it.get('unit') or 'dona'}"
        price_txt = _money_str(it["price"])
        if it.get("original_price"):
            price_txt += f" (avval {_money_str(it['original_price'])})"

        if idx % 2 == 0:
            pdf.set_fill_color(248, 250, 252)
            fill = True
        else:
            fill = False

        pdf.cell(widths[0], 6.5, str(idx), border="B", fill=fill)
        pdf.cell(widths[1], 6.5, _safe(name), border="B", fill=fill)
        pdf.cell(widths[2], 6.5, _safe(cat), border="B", fill=fill)
        pdf.cell(widths[3], 6.5, _safe(avail), border="B", align="R", fill=fill)
        pdf.cell(widths[4], 6.5, _safe(price_txt), border="B", align="R", fill=fill)
        pdf.ln()

    if not items:
        pdf.cell(0, 10, _safe("Hozircha katalogda faol mahsulotlar mavjud emas."), new_x="LMARGIN", new_y="NEXT")

    return bytes(pdf.output())
