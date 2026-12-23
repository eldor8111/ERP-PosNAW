"""Do'kon / Mini App / Bot Prays-list uchun yagona katalog, narx, aksiya va PDF xizmati."""
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from fpdf import FPDF
from sqlalchemy import func  # type: ignore
from sqlalchemy.orm import Session  # type: ignore

from app.models.category import Category
from app.models.customer_prices import CustomerPrice
from app.models.inventory import StockLevel
from app.models.product import Product, ProductStatus
from app.models.product_units import ProductUnit
from app.models.promotion import Promotion
from app.models.purchase_order import POItem, POStatus, PurchaseOrder
from app.models.sale import Sale, SaleItem
from app.models.warehouse import Warehouse
from app.services.shop_branch import catalog_branch_id, shop_warehouses
from app.services.shop_variants import shop_variants
from app.services.warehouse_scope import NON_SELLABLE_TYPES
from app.utils.report_utils import local_today
from app.utils.sale_pdf import _FONT_BOLD_CANDIDATES, _FONT_REGULAR_CANDIDATES, _first_existing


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
            available = max(0, int(stock_by_product.get(prod.id, 0)))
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
        })

    return result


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
